import pytest
from datetime import date, timedelta
from auth_security import COOKIE_NAME, create_password_reset_token, decode_password_reset_token, verify_password
import models


def test_password_reset_flow(auth_client, db_session, test_user):
    client = auth_client
    # 1. Request password reset for existing user
    res = client.post("/api/v1/auth/forgot-password", json={"email": test_user.email})
    assert res.status_code == 200
    assert "instructions have been sent" in res.json()["message"]

    # 2. Request password reset for non-existent user (must return same generic message for security)
    res_unknown = client.post("/api/v1/auth/forgot-password", json={"email": "nonexistent@unknown.com"})
    assert res_unknown.status_code == 200
    assert "instructions have been sent" in res_unknown.json()["message"]

    # 3. Create a valid reset token
    token = create_password_reset_token(test_user.id, test_user.email, test_user.session_version)
    claims = decode_password_reset_token(token)
    assert claims["sub"] == str(test_user.id)
    assert claims["email"] == test_user.email
    assert claims["purpose"] == "password_reset"

    # 4. Attempt reset with an invalid/tampered token
    tampered_token = token + "xyz"
    bad_res = client.post("/api/v1/auth/reset-password", json={"token": tampered_token, "new_password": "NewStrongPass123!"})
    assert bad_res.status_code == 400

    # 5. Attempt reset with a weak password (fails validation)
    weak_res = client.post("/api/v1/auth/reset-password", json={"token": token, "new_password": "weak"})
    assert weak_res.status_code == 422

    # 6. Execute successful password reset
    new_pass = "BrandNewSecurePassword123!"
    success_res = client.post("/api/v1/auth/reset-password", json={"token": token, "new_password": new_pass})
    assert success_res.status_code == 200
    assert "successfully updated" in success_res.json()["message"]

    # Verify password in DB was changed and authenticates
    db_session.refresh(test_user)
    assert verify_password(new_pass, test_user.password_hash)
    assert test_user.session_version == 1
    assert client.get("/api/v1/auth/me").status_code == 401
    replay_res = client.post("/api/v1/auth/reset-password", json={"token": token, "new_password": "AnotherSecurePassword123!"})
    assert replay_res.status_code == 400


def test_logout_invalidates_copied_session_cookie(auth_client):
    copied_cookie = auth_client.cookies.get(COOKIE_NAME)
    assert copied_cookie
    assert auth_client.post("/api/v1/auth/logout").status_code == 204
    auth_client.cookies.set(COOKIE_NAME, copied_cookie)
    replay = auth_client.get("/api/v1/auth/me")
    assert replay.status_code == 401


def test_automated_alerts_dispatch(auth_client, db_session, test_organization, test_user):
    # 1. Seed a bill due in 3 days
    due_date = date.today() + timedelta(days=3)
    bill = models.BillRecord(
        organization_id=test_organization.id,
        biller="Adani Electricity",
        state="Maharashtra",
        site="Campus Site",
        reference="BILL-ALERT-1",
        amount=18500.0,
        due_date=due_date,
        status="due",
        created_by_id=test_user.id,
    )
    db_session.add(bill)

    # 2. Seed a room with high idle energy gap (waste > 50 kWh/day)
    # 10 kW total load, 0 operating hours = 8h empty * 10kW = 80 kWh/day waste
    high_waste_room = models.Room(
        name="Large Central Auditorium",
        block="Main Complex",
        zone_type="auditorium",
        area_sqm=500.0,
        organization_id=test_organization.id,
    )
    db_session.add(high_waste_room)
    db_session.flush()

    appliance = models.Appliance(
        name="Central Chiller Fan",
        power_watts=10000.0,
        load_factor=1.0,
        standby_watts=0.0,
        room_id=high_waste_room.id,
    )
    db_session.add(appliance)
    db_session.commit()

    # 3. Trigger alert dispatch endpoint (SMTP unconfigured)
    res = auth_client.post("/api/v1/analytics/alerts/dispatch/")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "completed"
    assert data["smtp_configured"] is False
    assert data["delivery_status"] == "smtp_not_configured"
    assert data["due_bills_found"] >= 1
    assert data["high_gap_rooms_found"] >= 1
    assert data["bill_alerts_sent"] == 0
    assert data["gap_alerts_sent"] == 0
    assert "not configured" in data["message"].lower()
    assert data["recipients_count"] >= 1


def test_automated_alerts_dispatch_outcomes(auth_client, db_session, test_organization, test_user, monkeypatch):
    from routers import analytics as analytics_router
    from rate_limiter import RateLimiter

    monkeypatch.setattr(analytics_router, "alert_limiter", RateLimiter(max_attempts=20, window_seconds=3600, prefix="test:alerts"))
    monkeypatch.setattr(analytics_router, "is_smtp_configured", lambda: True)

    # 1. Nothing due/wasted -> none_needed
    res_none = auth_client.post("/api/v1/analytics/alerts/dispatch/")
    assert res_none.status_code == 200
    assert res_none.json()["delivery_status"] == "none_needed"

    # Seed due bill
    db_session.add(models.BillRecord(
        organization_id=test_organization.id,
        biller="Tata Power",
        state="Maharashtra",
        site="Main",
        reference="REF-1",
        amount=12000.0,
        due_date=date.today() + timedelta(days=2),
        status="due",
        created_by_id=test_user.id,
    ))
    db_session.commit()

    # 2. SMTP configured & delivery succeeds -> sent
    monkeypatch.setattr(analytics_router, "send_bill_alert", lambda **kwargs: True)
    res_ok = auth_client.post("/api/v1/analytics/alerts/dispatch/")
    assert res_ok.status_code == 200
    assert res_ok.json()["delivery_status"] == "sent"
    assert res_ok.json()["bill_alerts_sent"] == 1
    assert res_ok.json()["failed_count"] == 0

    # 3. SMTP configured & delivery fails -> failed
    monkeypatch.setattr(analytics_router, "send_bill_alert", lambda **kwargs: False)
    res_fail = auth_client.post("/api/v1/analytics/alerts/dispatch/")
    assert res_fail.status_code == 200
    assert res_fail.json()["delivery_status"] == "failed"
    assert res_fail.json()["bill_alerts_sent"] == 0
    assert res_fail.json()["failed_count"] == 1

