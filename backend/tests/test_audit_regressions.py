"""Regression tests for bugs and security issues discovered during the end-to-end audit."""
import io
from datetime import timedelta
from pathlib import Path

from fastapi.testclient import TestClient

import models
from main import app
from rate_limiter import RateLimiter
from routers import smart_grid as smart_grid_router


def test_invitation_accept_workflow_end_to_end(auth_client, db_session):
    invitee_client = TestClient(app)
    # 1. Owner invites a new teammate
    inv_res = auth_client.post(
        "/api/v1/auth/invitations",
        json={"email": "new.manager@testcampus.ac.in", "role": "manager"},
    )
    assert inv_res.status_code == 201, inv_res.text
    token = inv_res.json()["token"]
    inv_id = inv_res.json()["id"]

    # 2. Invitee accepts invitation (previously crashed with 500 TypeError comparing naive/aware datetimes)
    accept_res = invitee_client.post(
        "/api/v1/auth/register-invitation",
        json={
            "token": token,
            "email": "new.manager@testcampus.ac.in",
            "full_name": "Campus Manager",
            "password": "ManagerPassword123!",
        },
    )
    assert accept_res.status_code == 201, accept_res.text
    body = accept_res.json()
    assert body["role"] == "manager"
    assert body["user"]["email"] == "new.manager@testcampus.ac.in"

    # 3. Replaying an already-accepted invitation fails cleanly with 400
    replay_res = invitee_client.post(
        "/api/v1/auth/register-invitation",
        json={
            "token": token,
            "email": "new.manager@testcampus.ac.in",
            "full_name": "Campus Manager",
            "password": "ManagerPassword123!",
        },
    )
    assert replay_res.status_code == 400

    # 4. Expired invitation fails cleanly with 400 (no 500 TypeError)
    inv_exp = auth_client.post(
        "/api/v1/auth/invitations",
        json={"email": "expired@testcampus.ac.in", "role": "staff"},
    )
    assert inv_exp.status_code == 201
    exp_row = db_session.query(models.Invitation).filter(models.Invitation.id == inv_exp.json()["id"]).first()
    exp_row.expires_at = models.utc_now() - timedelta(minutes=5)
    db_session.commit()

    exp_accept = invitee_client.post(
        "/api/v1/auth/register-invitation",
        json={
            "token": inv_exp.json()["token"],
            "email": "expired@testcampus.ac.in",
            "full_name": "Expired User",
            "password": "StaffPassword123!",
        },
    )
    assert exp_accept.status_code == 400
    assert db_session.query(models.Invitation).filter(models.Invitation.id == inv_id).first().accepted_at is not None


def test_audit_pdf_escapes_xml_markup_and_csv_sanitizes_leading_whitespace(auth_client, db_session, test_organization):
    test_organization.name = "R&D <para>Org & =CMD()"
    db_session.commit()

    slab_res = auth_client.post(
        "/api/v1/tariffs/slabs/",
        json={
            "slab_name": "  =Peak <font> & Surge",
            "start_hour": 17,
            "end_hour": 21,
            "rate_per_kwh": 14.0,
            "is_peak": True,
        },
    )
    assert slab_res.status_code == 201

    meter = auth_client.post(
        "/api/v1/meters/",
        json={"meter_code": "MTR-XML-01", "zone_name": "Main Lab", "meter_type": "hvac", "rated_capacity_kw": 40.0},
    ).json()
    auth_client.post(f"/api/v1/telemetry/simulate/{meter['id']}", json={"days": 3, "inject_anomalies": False})

    # Previously crashed with 500 SAXParseException on <para> and unescaped &
    pdf_res = auth_client.get(f"/api/v1/reports/audit.pdf?meter_id={meter['id']}")
    assert pdf_res.status_code == 200
    assert pdf_res.content.startswith(b"%PDF-")

    # CSV export should neutralize leading whitespace formulas
    from report_generator import _sanitize_csv_cell
    assert _sanitize_csv_cell("  =1+1").startswith("'")
    assert _sanitize_csv_cell("\t=1+1").startswith("'")
    assert _sanitize_csv_cell("Normal Org") == "Normal Org"


def test_telemetry_csv_rejects_malformed_and_non_finite_values_cleanly(auth_client, monkeypatch):
    monkeypatch.setattr(smart_grid_router, "upload_limiter", RateLimiter(max_attempts=10, window_seconds=60, prefix="test:sg:up"))
    meter = auth_client.post(
        "/api/v1/meters/",
        json={"meter_code": "MTR-CSV-SAFE", "zone_name": "Safe Zone", "meter_type": "lighting", "rated_capacity_kw": 25.0},
    ).json()
    meter_id = meter["id"]

    # Non-numeric voltage, NaN temperature, Inf current, plus 1 valid row
    csv_payload = (
        "timestamp,active_power_kw,voltage_v,current_a,power_factor,ambient_temp_c\n"
        "2026-11-01T00:00:00Z,10.0,BAD_VOLT,45,0.95,25\n"
        "2026-11-01T01:00:00Z,11.0,230,inf,0.95,25\n"
        "2026-11-01T02:00:00Z,12.0,nan,50,0.95,25\n"
        "2026-11-01T03:00:00Z,13.0,230.0,58.0,0.95,26.0\n"
    ).encode("utf-8")
    res = auth_client.post(
        f"/api/v1/telemetry/upload-csv?meter_id={meter_id}",
        files={"file": ("mixed.csv", io.BytesIO(csv_payload), "text/csv")},
    )
    assert res.status_code == 200, res.text
    assert res.json()["ingested_count"] == 1

    # Purely malformed rows return 422 instead of 500
    bad_only = b"timestamp,active_power_kw,voltage_v\n2026-11-01T00:00:00Z,10.0,BAD\n"
    bad_res = auth_client.post(
        f"/api/v1/telemetry/upload-csv?meter_id={meter_id}",
        files={"file": ("bad.csv", io.BytesIO(bad_only), "text/csv")},
    )
    assert bad_res.status_code == 422


def test_input_validation_rejects_whitespace_negative_readings_and_bad_schedules(auth_client):
    # Whitespace-only room/block rejected with 422 (not 500)
    assert auth_client.post("/api/v1/rooms/", json={"name": "   ", "block": "  "}).status_code == 422

    # Whitespace-only site rejected with 422
    assert auth_client.post("/api/v1/sites/", json={"name": "   ", "state": "Maharashtra"}).status_code == 422

    # Empty or whitespace-only organization fields rejected with 422, valid trimmed names work
    assert auth_client.patch("/api/v1/auth/organization", json={"name": ""}).status_code == 422
    assert auth_client.patch("/api/v1/auth/organization", json={"name": "   "}).status_code == 422
    assert auth_client.patch("/api/v1/auth/organization", json={"name": " A "}).status_code == 422
    assert auth_client.patch("/api/v1/auth/organization", json={"state": "   "}).status_code == 422
    org_ok = auth_client.patch("/api/v1/auth/organization", json={"name": "  Northstar Campus  "})
    assert org_ok.status_code == 200
    assert org_ok.json()["name"] == "Northstar Campus"

    # Invalid payment portal URL rejected with 422
    assert auth_client.patch("/api/v1/auth/organization", json={"payment_portal_url": "https://"}).status_code == 422

    # Negative audit task readings rejected with 422
    task = auth_client.post("/api/v1/tasks/", json={"title": "Audit Lamp"}).json()
    assert auth_client.patch(
        f"/api/v1/tasks/{task['id']}",
        json={"before_reading_kwh": 100.0, "after_reading_kwh": -50.0},
    ).status_code == 422

    # Invalid day_of_week and zero-duration schedule rejected with 422
    room = auth_client.post("/api/v1/rooms/", json={"name": "Room Val", "block": "B1"}).json()
    assert auth_client.post(
        f"/api/v1/rooms/{room['id']}/schedules/",
        json={"day_of_week": "Funday", "start_time": "09:00", "end_time": "17:00"},
    ).status_code == 422
    assert auth_client.post(
        f"/api/v1/rooms/{room['id']}/schedules/",
        json={"day_of_week": "Monday", "start_time": "09:00", "end_time": "09:00"},
    ).status_code == 422


def test_delete_smart_meter_cleans_up_ml_models_and_disk_artifacts(auth_client, db_session):
    meter = auth_client.post(
        "/api/v1/meters/",
        json={"meter_code": "MTR-DEL-01", "zone_name": "Cleanup Zone", "meter_type": "hvac", "rated_capacity_kw": 50.0},
    ).json()
    meter_id = meter["id"]

    assert auth_client.post(f"/api/v1/telemetry/simulate/{meter_id}", json={"days": 3}).status_code == 200
    assert auth_client.post(f"/api/v1/forecasts/train/{meter_id}?horizon_hours=24").status_code == 200

    ml_rows = db_session.query(models.MLModel).filter(models.MLModel.meter_id == meter_id).all()
    assert len(ml_rows) == 4
    artifact_paths = [Path(r.artifact_path) for r in ml_rows]
    assert all(p.exists() for p in artifact_paths)

    del_res = auth_client.delete(f"/api/v1/meters/{meter_id}")
    assert del_res.status_code == 204
    assert db_session.query(models.MLModel).filter(models.MLModel.meter_id == meter_id).count() == 0
    assert all(not p.exists() for p in artifact_paths)


def test_staff_cannot_access_financial_bill_trends_or_forecast(make_authenticated_client):
    staff_client, _, _ = make_authenticated_client("staff.bills@test.org", "Staff Org", role="staff")
    assert staff_client.get("/api/v1/bill-records/").status_code == 403
    assert staff_client.get("/api/v1/analytics/bill-trends/").status_code == 403
    assert staff_client.get("/api/v1/analytics/forecast/").status_code == 403


def test_campus_dashboard_does_not_truncate_over_100_rooms(auth_client, db_session, test_organization):
    # Insert 105 rooms directly for speed, each with 1 kW appliance and no schedule
    for idx in range(105):
        room = models.Room(organization_id=test_organization.id, name=f"Zone {idx}", block="Mega Block")
        db_session.add(room)
        db_session.flush()
        db_session.add(models.Appliance(room_id=room.id, name="Load", power_watts=1000.0, load_factor=1.0, standby_watts=0.0))
    db_session.commit()

    dash = auth_client.get("/api/v1/campus-dashboard/").json()
    assert dash["total_rooms_analyzed"] == 105
    # 105 rooms * 1 kW * 8 operating hours = 840.0 kWh
    assert dash["campus_wasted_energy_kwh"] == 840.0


def test_patch_explicit_null_returns_422_instead_of_500(auth_client):
    room = auth_client.post(
        "/api/v1/rooms/",
        json={"name": "Null Patch Room", "block": "Block A", "zone_type": "office"},
    ).json()
    assert auth_client.patch(f"/api/v1/rooms/{room['id']}/", json={"name": None}).status_code == 422

    task = auth_client.post("/api/v1/tasks/", json={"title": "Check AC filter"}).json()
    assert auth_client.patch(f"/api/v1/tasks/{task['id']}", json={"title": None}).status_code == 422

    meter = auth_client.post(
        "/api/v1/meters/",
        json={"meter_code": "MTR-NULL-01", "zone_name": "Block A", "meter_type": "main_incomer", "rated_capacity_kw": 25.0},
    ).json()
    assert auth_client.patch(f"/api/v1/meters/{meter['id']}", json={"zone_name": None}).status_code == 422


def test_schedule_case_normalization_and_list_invitations(auth_client):
    room = auth_client.post("/api/v1/rooms/", json={"name": "Case Room", "block": "Block B"}).json()
    first = auth_client.post(
        f"/api/v1/rooms/{room['id']}/schedules/",
        json={"day_of_week": "monday", "start_time": "09:00", "end_time": "11:00"},
    )
    assert first.status_code in (200, 201)
    assert first.json()["day_of_week"] == "Monday"

    dup = auth_client.post(
        f"/api/v1/rooms/{room['id']}/schedules/",
        json={"day_of_week": "Monday", "start_time": "09:00", "end_time": "11:00"},
    )
    assert dup.status_code in (200, 201)
    assert dup.json()["id"] == first.json()["id"]

    inv = auth_client.post("/api/v1/auth/invitations", json={"email": "invitee@example.test", "role": "staff"})
    assert inv.status_code == 201
    listed = auth_client.get("/api/v1/auth/invitations")
    assert listed.status_code == 200
    assert len(listed.json()) >= 1


def test_csv_edge_cases_and_subhourly_kwh_accuracy(make_authenticated_client):
    client, _, _ = make_authenticated_client("csv.edge@test.org", "CSV Edge Org", role="owner")
    # Short meter CSV row with blank interval column should not crash with 500
    meter_csv = "timestamp,kwh,room_name,interval_minutes\n2026-10-01 09:00,12.5,\n"
    up_meter = client.post(
        "/api/v1/meter-data/upload/",
        files={"file": ("short.csv", meter_csv.encode("utf-8"), "text/csv")},
    )
    assert up_meter.status_code == 200
    assert up_meter.json()["imported_count"] == 1

    sm = client.post(
        "/api/v1/meters/",
        json={"meter_code": "MTR-SUB-01", "zone_name": "Subhourly Zone", "meter_type": "hvac", "rated_capacity_kw": 30.0},
    ).json()

    # NUL byte in telemetry CSV returns 422 cleanly instead of 500
    bad_tel = b"timestamp,active_power_kw\n2026-10-01T00:00:00Z,\x0010.0\n"
    assert client.post(
        f"/api/v1/telemetry/upload-csv?meter_id={sm['id']}",
        files={"file": ("nul.csv", bad_tel, "text/csv")},
    ).status_code == 422

    # Span > 366 days is rejected with 422 instead of unbounded interpolation
    wide_csv = (
        "timestamp,active_power_kw\n"
        "2020-01-01T00:00:00Z,10.0\n"
        "2026-01-01T00:00:00Z,12.0\n"
    ).encode("utf-8")
    assert client.post(
        f"/api/v1/telemetry/upload-csv?meter_id={sm['id']}",
        files={"file": ("wide.csv", wide_csv, "text/csv")},
    ).status_code == 422

    # Four 15-min readings at 10 kW must aggregate to 10 kWh for that hour, not 40 kWh
    subhourly_csv = (
        "timestamp,active_power_kw\n"
        "2026-10-01T09:00:00Z,10.0\n"
        "2026-10-01T09:15:00Z,10.0\n"
        "2026-10-01T09:30:00Z,10.0\n"
        "2026-10-01T09:45:00Z,10.0\n"
    ).encode("utf-8")
    sub_res = client.post(
        f"/api/v1/telemetry/upload-csv?meter_id={sm['id']}",
        files={"file": ("sub.csv", subhourly_csv, "text/csv")},
    )
    assert sub_res.status_code == 200
    readings = client.get(f"/api/v1/telemetry/readings/{sm['id']}").json()
    assert len(readings) == 1
    assert readings[0]["active_power_kw"] == 10.0
    assert readings[0]["kwh_energy"] == 10.0

    # Explicit unknown meter_id in audit PDF and CSV returns 404
    assert client.get("/api/v1/reports/audit.pdf?meter_id=999999").status_code == 404
    assert client.get("/api/v1/reports/audit.csv?meter_id=999999").status_code == 404


def test_nonfinite_json_and_inverted_task_readings_return_422(make_authenticated_client):
    client_a, _, _ = make_authenticated_client("regress.a@test.org", "Regress A", role="owner")
    client_b, _, _ = make_authenticated_client("regress.b@test.org", "Regress B", role="owner")

    # Non-finite JSON floats must return 422 rather than crashing FastAPI validation encoder with 500
    assert (
        client_a.post(
            "/api/v1/sites/",
            content='{"name": "Pin", "latitude": NaN, "longitude": 77.0}',
            headers={"Content-Type": "application/json"},
        ).status_code
        == 422
    )
    assert (
        client_a.patch(
            "/api/v1/auth/organization",
            content='{"tariff_rate": Infinity}',
            headers={"Content-Type": "application/json"},
        ).status_code
        == 422
    )

    # Task verification rejects after_reading_kwh > before_reading_kwh (both together and sequentially)
    task = client_a.post("/api/v1/tasks/", json={"title": "Verify Pump"}).json()
    assert (
        client_a.patch(
            f"/api/v1/tasks/{task['id']}",
            json={"before_reading_kwh": 100.0, "after_reading_kwh": 140.0},
        ).status_code
        == 422
    )
    assert (
        client_a.patch(
            f"/api/v1/tasks/{task['id']}",
            json={"before_reading_kwh": 100.0, "after_reading_kwh": 60.0},
        ).status_code
        == 200
    )
    assert (
        client_a.patch(
            f"/api/v1/tasks/{task['id']}",
            json={"after_reading_kwh": 120.0},
        ).status_code
        == 422
    )

    # Cross-org audit.csv meter_id filter must return 404
    meter_res = client_b.post(
        "/api/v1/meters/",
        json={"meter_code": "MTR-ISO-CSV", "zone_name": "Zone Beta", "meter_type": "hvac", "rated_capacity_kw": 20.0},
    )
    assert meter_res.status_code == 201
    meter_b = meter_res.json()
    assert client_a.get(f"/api/v1/reports/audit.csv?meter_id={meter_b['id']}").status_code == 404
