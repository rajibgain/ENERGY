"""End-to-end tests for SyncSpace Smart Grid Telemetry, Feature Engineering,
STLF Forecasting (XGBoost/MLP/Ridge), Hybrid Anomaly Detection, Synthetic Benchmark,
ToU Tariff Optimization, and PDF/CSV Audit Reports.
"""
from datetime import datetime, timedelta, timezone


def test_smart_meter_telemetry_stlf_anomaly_and_reports_lifecycle(auth_client):
    # 1. Register smart meter
    res = auth_client.post(
        "/api/v1/meters/",
        json={
            "meter_code": "MTR-LAB-01",
            "zone_name": "Engineering Labs",
            "meter_type": "lab_equipment",
            "rated_capacity_kw": 60.0,
            "location_tag": "Innovation Block",
        },
    )
    assert res.status_code == 201, res.text
    meter = res.json()
    meter_id = meter["id"]
    assert meter["meter_code"] == "MTR-LAB-01"

    # Duplicate meter code rejected
    dup = auth_client.post(
        "/api/v1/meters/",
        json={
            "meter_code": "MTR-LAB-01",
            "zone_name": "Duplicate",
            "meter_type": "main_incomer",
            "rated_capacity_kw": 40.0,
        },
    )
    assert dup.status_code == 409

    # 2. Simulate 7 days of hourly telemetry with mixed fault injections
    sim = auth_client.post(
        f"/api/v1/telemetry/simulate/{meter_id}",
        json={"days": 7, "inject_anomalies": True, "anomaly_profile": "mixed"},
    )
    assert sim.status_code == 200, sim.text
    sim_body = sim.json()
    assert sim_body["ingested_count"] == 168

    # 3. Inspect feature engineering matrix
    feat = auth_client.get(f"/api/v1/ml/features/{meter_id}?sample_size=6")
    assert feat.status_code == 200, feat.text
    feat_body = feat.json()
    assert feat_body["hourly_points"] == 168
    assert "hour_sin" in feat_body["feature_columns"]
    assert "lag_168h" in feat_body["feature_columns"]
    assert len(feat_body["samples"]) == 6

    # 4. Train & compare STLF models (RidgeRegression, XGBoost, MLPSequence) + 24h forecast
    train = auth_client.post(f"/api/v1/forecasts/train/{meter_id}?horizon_hours=24")
    assert train.status_code == 200, train.text
    fc_body = train.json()
    assert len(fc_body["models"]) == 3
    algos = {m["algorithm"] for m in fc_body["models"]}
    assert algos == {"RidgeRegression", "XGBoost", "MLPSequence"}
    assert fc_body["production_model"] is not None
    assert len(fc_body["forecast_series"]) == 24
    assert fc_body["total_projected_kwh"] > 0

    # Generate 168h (7-day) forecast & promote alternate model
    alt_model = next(m for m in fc_body["models"] if not m["is_production"])
    promote = auth_client.post(f"/api/v1/ml/models/{alt_model['id']}/promote")
    assert promote.status_code == 200
    assert promote.json()["is_production"] is True

    fc_168 = auth_client.post(f"/api/v1/forecasts/generate/{meter_id}?horizon_hours=168")
    assert fc_168.status_code == 200
    assert len(fc_168.json()["forecast_series"]) == 168

    # 5. Hybrid anomaly alerts & resolution workflow
    alerts = auth_client.get(f"/api/v1/anomalies/?meter_id={meter_id}")
    assert alerts.status_code == 200
    alert_list = alerts.json()
    assert len(alert_list) >= 1
    first_alert = alert_list[0]

    resolved = auth_client.patch(
        f"/api/v1/anomalies/{first_alert['id']}",
        json={"status": "resolved", "resolution_note": "Reset VFD drive and verified power factor."},
    )
    assert resolved.status_code == 200
    assert resolved.json()["status"] == "resolved"
    assert "Reset VFD drive" in resolved.json()["resolution_note"]

    # 6. Synthetic Anomaly Benchmark (Precision, Recall, F1, Latency)
    bench = auth_client.post(f"/api/v1/anomalies/benchmark/{meter_id}")
    assert bench.status_code == 200, bench.text
    bench_body = bench.json()
    assert bench_body["injected_anomalies"] == 4
    assert 0.0 <= bench_body["precision"] <= 1.0
    assert bench_body["recall"] >= 0.75
    assert bench_body["f1_score"] >= 0.75

    # 7. ToU Tariff Slabs & Peak-Shaving Optimization
    slab_res = auth_client.post(
        "/api/v1/tariffs/slabs/",
        json={
            "slab_name": "Super Peak Test",
            "start_hour": 18,
            "end_hour": 20,
            "rate_per_kwh": 14.5,
            "is_peak": True,
        },
    )
    assert slab_res.status_code == 201
    proj = auth_client.get(f"/api/v1/tariffs/projection/{meter_id}")
    assert proj.status_code == 200, proj.text
    proj_body = proj.json()
    assert proj_body["projected_daily_cost_inr"] > 0
    assert len(proj_body["slab_breakdown"]) >= 4

    # 8. Downloadable PDF & CSV Energy Audit Reports
    pdf_res = auth_client.get(f"/api/v1/reports/audit.pdf?meter_id={meter_id}")
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.content.startswith(b"%PDF-")

    csv_res = auth_client.get(f"/api/v1/reports/audit.csv?meter_id={meter_id}")
    assert csv_res.status_code == 200
    assert "text/csv" in csv_res.headers["content-type"]
    assert "MTR-LAB-01" in csv_res.text


def test_csv_telemetry_interpolation_and_live_ingest(auth_client):
    meter = auth_client.post(
        "/api/v1/meters/",
        json={
            "meter_code": "MTR-CSV-01",
            "zone_name": "Library",
            "meter_type": "lighting",
            "rated_capacity_kw": 30.0,
        },
    ).json()
    meter_id = meter["id"]

    # CSV with a 2-hour missing gap and timezone offset timestamps
    csv_payload = (
        "timestamp,active_power_kw,voltage_v,power_factor,ambient_temp_c\n"
        "2026-11-01T00:00:00+00:00,10.0,231.0,0.96,24.5\n"
        "2026-11-01T01:00:00+00:00,12.0,230.5,0.95,24.2\n"
        "2026-11-01T04:00:00+00:00,18.0,229.8,0.95,25.0\n"
    ).encode("utf-8")

    up = auth_client.post(
        f"/api/v1/telemetry/upload-csv?meter_id={meter_id}",
        files={"file": ("telemetry.csv", csv_payload, "text/csv")},
    )
    assert up.status_code == 200, up.text
    up_body = up.json()
    assert up_body["ingested_count"] == 5
    assert up_body["interpolated_count"] == 2

    # Live REST packet ingestion with voltage sag anomaly
    now_iso = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0).isoformat()
    pkt = auth_client.post(
        "/api/v1/telemetry/ingest",
        json={
            "meter_id": "MTR-CSV-01",
            "timestamp": now_iso,
            "active_power_kw": 22.5,
            "voltage_v": 191.0,
            "power_factor": 0.72,
            "ambient_temp_c": 29.0,
        },
    )
    assert pkt.status_code == 200, pkt.text
    assert pkt.json()["anomalies_detected"] >= 1


def test_smart_grid_rbac_and_org_isolation(make_authenticated_client):
    owner_a, _, _ = make_authenticated_client("owner_a@sg.org", "Org Alpha", role="owner")
    owner_b, _, _ = make_authenticated_client("owner_b@sg.org", "Org Beta", role="owner")
    staff_b, _, _ = make_authenticated_client("staff_b@sg.org", "Org Beta Staff", role="staff")

    # Owner A creates a meter
    m_res = owner_a.post(
        "/api/v1/meters/",
        json={
            "meter_code": "MTR-ALPHA-01",
            "zone_name": "Alpha Block",
            "meter_type": "main_incomer",
            "rated_capacity_kw": 50.0,
        },
    )
    assert m_res.status_code == 201
    meter_a_id = m_res.json()["id"]

    # Owner B cannot see or mutate Owner A's meter
    assert owner_b.get("/api/v1/meters/").json() == []
    assert owner_b.get(f"/api/v1/forecasts/{meter_a_id}").status_code == 404
    assert owner_b.post(f"/api/v1/telemetry/simulate/{meter_a_id}", json={"days": 3}).status_code == 404

    # Staff cannot create meters or train models, but can read
    assert staff_b.post(
        "/api/v1/meters/",
        json={
            "meter_code": "MTR-STAFF-01",
            "zone_name": "Denied",
            "meter_type": "hvac",
            "rated_capacity_kw": 20.0,
        },
    ).status_code == 403
    assert staff_b.get("/api/v1/meters/").status_code == 200
