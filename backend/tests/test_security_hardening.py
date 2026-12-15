import email_service
import os
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

import rate_limiter as rate_limiter_module
from rate_limiter import RateLimiter
from routers import auth as auth_router


def test_api_security_headers_and_request_body_limit(client):
    root = client.get("/")
    assert root.status_code == 200
    assert root.headers["x-content-type-options"] == "nosniff"
    assert root.headers["x-frame-options"] == "DENY"
    assert "frame-ancestors 'none'" in root.headers["content-security-policy"]

    private_response = client.get("/api/v1/auth/me")
    assert private_response.status_code == 401
    assert private_response.headers["cache-control"] == "no-store"
    assert private_response.headers["referrer-policy"] == "no-referrer"

    too_large = client.post(
        "/api/v1/auth/register",
        content=b" " * (1024 * 1024 + 1),
        headers={"Content-Type": "application/json"},
    )
    assert too_large.status_code == 413
    assert too_large.headers["x-content-type-options"] == "nosniff"

    oversized_get = client.request("GET", "/", content=b" " * (1024 * 1024 + 1))
    assert oversized_get.status_code == 413

    chunked_too_large = client.post(
        "/api/v1/auth/register",
        content=(b"x" * (128 * 1024) for _ in range(9)),
        headers={"Content-Type": "application/json"},
    )
    assert chunked_too_large.status_code == 413, chunked_too_large.text

def test_transactional_email_escapes_user_controlled_html(monkeypatch):
    captured = {}

    def capture_email(**kwargs):
        captured.update(kwargs)
        return True

    monkeypatch.setattr(email_service, "send_email", capture_email)
    email_service.send_invitation_email(
        to="member@example.test",
        inviter_name='<img src=x onerror="alert(1)">',
        org_name="<svg onload=alert(1)>",
        invite_link="https://example.test/#invite=a&b",
    )
    assert "<img" not in captured["body_html"]
    assert "<svg" not in captured["body_html"]
    assert "&lt;img" in captured["body_html"]
    assert "&lt;svg" in captured["body_html"]
    assert "&amp;" in captured["body_html"]

    email_service.send_bill_alert(
        to="member@example.test",
        org_name="<b>Campus</b>",
        biller="<script>alert(1)</script>",
        amount=1200,
        due_date="2026-11-27",
    )
    assert "<script>" not in captured["body_html"]
    assert "&lt;script&gt;" in captured["body_html"]


def test_password_recovery_is_throttled_without_account_enumeration(monkeypatch, client):
    monkeypatch.setattr(
        auth_router,
        "password_reset_email_limiter",
        RateLimiter(max_attempts=2, window_seconds=3600, prefix="test:recovery"),
    )
    payload = {"email": "unknown-recovery@example.test"}
    first = client.post("/api/v1/auth/forgot-password", json=payload)
    second = client.post("/api/v1/auth/forgot-password", json=payload)
    limited = client.post("/api/v1/auth/forgot-password", json=payload)
    assert first.status_code == second.status_code == 200
    assert first.json() == second.json()
    assert limited.status_code == 429


def test_redis_rate_limiter_does_not_record_rejected_attempts(monkeypatch):
    class FakeRedis:
        def __init__(self):
            self.entries = {}

        def eval(self, script, key_count, key, cutoff, limit, now, member, ttl):
            assert key_count == 1
            assert "if count >= limit then" in script
            entries = self.entries.setdefault(key, {})
            self.entries[key] = {
                value: score for value, score in entries.items() if score > cutoff
            }
            entries = self.entries[key]
            if len(entries) >= int(limit):
                return 0
            entries[member] = float(now)
            return 1

    fake_redis = FakeRedis()
    monkeypatch.setattr(rate_limiter_module, "_redis_client", fake_redis)
    limiter = RateLimiter(max_attempts=2, window_seconds=60, prefix="test:bounded")

    limiter.check("client")
    limiter.check("client")
    for _ in range(20):
        with pytest.raises(HTTPException) as error:
            limiter.check("client")
        assert error.value.status_code == 429

    assert len(fake_redis.entries["test:bounded:client"]) == 2


def test_production_rejects_example_auth_secret():
    backend_dir = Path(__file__).resolve().parents[1]
    environment = os.environ.copy()
    environment.update({
        "APP_ENV": "production",
        "AUTH_SECRET_KEY": "replace-with-a-random-value-at-least-32-characters-long",
        "DATABASE_URL": "sqlite:///security-config-check.db",
    })
    result = subprocess.run(
        [sys.executable, "-c", "import auth_security"],
        cwd=backend_dir,
        env=environment,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode != 0
    assert "non-placeholder random secret" in result.stderr


def test_production_requires_explicit_database_url():
    backend_dir = Path(__file__).resolve().parents[1]
    environment = os.environ.copy()
    environment.update({"APP_ENV": "production", "DATABASE_URL": ""})
    result = subprocess.run(
        [sys.executable, "-c", "import database"],
        cwd=backend_dir,
        env=environment,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode != 0
    assert "DATABASE_URL must be configured in production" in result.stderr


def test_cors_headers_present_on_rate_limited_response(client, monkeypatch):
    import main as main_module

    monkeypatch.setattr(
        main_module,
        "mutation_limiter",
        RateLimiter(max_attempts=1, window_seconds=60, prefix="test:cors-rl"),
    )
    headers = {"Origin": "http://127.0.0.1:5173"}
    client.post("/api/v1/auth/forgot-password", json={"email": "a@example.com"}, headers=headers)
    limited = client.post("/api/v1/auth/forgot-password", json={"email": "a@example.com"}, headers=headers)
    assert limited.status_code == 429
    assert limited.headers.get("access-control-allow-origin") == "http://127.0.0.1:5173"
