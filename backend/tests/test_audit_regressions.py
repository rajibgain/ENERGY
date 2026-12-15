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
