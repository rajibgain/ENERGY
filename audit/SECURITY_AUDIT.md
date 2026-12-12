# SyncSpace — Defensive Application Security Audit

**Audit Date:** 2026-12-09  
**Scope:** Full-stack defensive security review (`backend/` FastAPI + SQLAlchemy + ML engine; `frontend/` React/Vite SPA; `.github/workflows/test.yml` CI pipeline).  
**Standard:** OWASP Top 10 & OWASP API Security Top 10.  
**Note on Existing Root Docs:** This file resides in `audit/SECURITY_AUDIT.md` and does not overwrite the pre-existing `SECURITY_AUDIT.md` at the repository root.

---

## 1. Confirmed Security Findings (Before & After Remediation)

| Finding | Severity | Evidence | Root Cause | Recommended Fix | Status |
|---|---|---|---|---|---|
| **S1. ReportLab XML/Markup Injection & 500 DoS in Audit PDF** | **HIGH** | `backend/report_generator.py:67,207`; probing `GET /api/v1/reports/audit.pdf` with `org.name = "Org <para>Broken & <"` returned `500 Internal Server Error` (`SAXParseException`). | User-controlled `organization.name`, `organization.organization_type`, `organization.state`, and `TariffSlab.slab_name` (`rec['title']`) were interpolated raw into ReportLab `Paragraph(...)` markup strings. | Escape all dynamic fields with `html.escape(..., quote=True)` before interpolating into `Paragraph(...)`. | **FIXED & VERIFIED** (`test_audit_pdf_escapes_xml_markup_and_csv_sanitizes_leading_whitespace`) |
| **S2. CSV Formula Injection Bypass via Leading Whitespace in Audit Export** | **MEDIUM** | `backend/report_generator.py:16-20`; `_sanitize_csv_cell("  =1+1")` returned `"  =1+1"` unescaped, whereas `frontend/src/utils/csv.js` strips leading whitespace before checking `=+-@`. | `_sanitize_csv_cell` only checked `text[0]`, failing to neutralize formulas preceded by spaces. | Updated `_sanitize_csv_cell` to check `text.lstrip()[0]` for `=+-@` as well as leading `\t`, `\r`, `\n`. | **FIXED & VERIFIED** |
| **S3. RBAC Inconsistency on Financial Bill Analytics Endpoints** | **MEDIUM** | `GET /api/v1/bill-records/` denied `staff` (`403`), and `EnergyWorkspace.jsx` hides the Bills section from `staff`, yet `GET /api/v1/analytics/bill-trends/` and `GET /api/v1/analytics/forecast/` returned `200` with organization bill totals to `staff`. | `analytics.py:208,263` included `"staff"` in `require_roles(...)`. | Restricted `get_bill_trends` and `get_bill_forecast` to `("owner", "admin", "manager")` and skipped those fetches for `staff` in `frontend/src/App.jsx`. | **FIXED & VERIFIED** (`test_staff_cannot_access_financial_bill_trends_or_forecast`) |
| **S4. Incomplete URL Validation on `OrganizationUpdate.payment_portal_url`** | **MEDIUM** | `backend/schemas.py:59-64`; `PATCH /api/v1/auth/organization` with `{"payment_portal_url": "https://"}` returned `200 OK` and saved an invalid portal link. | Validator only checked `value.startswith("https://")`. | Replaced prefix check with `urllib.parse.urlsplit` validation requiring `scheme == "https"`, valid `netloc`, and no embedded credentials. | **FIXED & VERIFIED** |
| **S5. Unbounded Non-Finite Floats (`NaN`/`Inf`) & Uncaught `ValueError` in Telemetry Ingestion** | **MEDIUM** | `backend/routers/smart_grid.py:432-436`; `POST /api/v1/telemetry/upload-csv` crashed (`500`) on non-numeric `voltage_v` and persisted `nan` into SQLite, which breaks JSON serialization and ML scaling. | Optional columns were parsed outside `try/except`, and neither CSV upload nor `TelemetryPacketIn` checked `math.isfinite`. | Moved all CSV numeric parsing inside `try/except`, added `math.isfinite` + physical range checks, and added finite validators to `TelemetryPacketIn`, `ApplianceBase`, `BillCreate`, `AuditTaskUpdate`, `SmartMeterCreate`, `TariffSlabCreate`. | **FIXED & VERIFIED** (`test_telemetry_csv_rejects_malformed_and_non_finite_values_cleanly`) |
| **S6. Incomplete CI Security Scan Scope (`bandit`)** | **LOW** | `.github/workflows/test.yml:41` explicitly listed 14 backend files and omitted `ml_engine.py`, `report_generator.py`, `telemetry_simulator.py`, and `routers/smart_grid.py`. | New Phase 4 Smart Grid files were not added to the CI `bandit` command. | Added all omitted backend modules to the `bandit -ll` invocation in `.github/workflows/test.yml`. | **FIXED & VERIFIED** |
| **S7. Proxy IP Spoofing / Shared IP Rate-Limiting Risk Behind Reverse Proxy** | **MEDIUM** | `backend/routers/auth.py:61-62` and `backend/main.py:159` read `request.client.host` directly without proxy-header middleware. | Behind Nginx/Render/Cloudflare without `--proxy-headers` and trusted proxy allowlists, all users share the proxy's IP for `login_ip_limiter` and `mutation_limiter` (180/min). | Documented for DevOps: configure Uvicorn `--proxy-headers --forwarded-allow-ips=<TRUSTED_PROXY_IPS>` in production deployment. | **OPEN (Deployment Config)** |
| **S8. Middleware Ordering Hides CORS Headers on 429/403 Middleware Rejections** | **LOW** | `backend/main.py:139-164`; `verify_browser_origin` and `limit_mutating_api_requests` are registered after `CORSMiddleware` (executing outside it in Starlette's LIFO stack). | In a cross-origin deployment, a 429 from `mutation_limiter` lacks `Access-Control-Allow-Origin`, causing browsers to report a generic CORS error instead of the 429 detail. | Register `CORSMiddleware` last in `main.py` (outermost) or move rate limiting into a dependency/inner middleware. | **OPEN (Architecture)** |
| **S9. No Brute-Force Lockout Across Distributed IPs & No Authenticated Password Change Endpoint** | **LOW** | `backend/routers/auth.py:372-396`; login rate limit key is `f"{client_ip}:{email_key}"` (per IP + email), and there is no `/auth/change-password` endpoint while signed in. | Distributed credential stuffing from rotating IPs is only bounded by per-IP limits; signed-in users must use email forgot-password flow. | Add a per-email soft cooldown / lockout and an authenticated password-change endpoint that verifies current password and bumps `session_version`. | **OPEN (Enhancement)** |
| **S10. ErrorBoundary Displays Raw JS `error.message` in Production** | **INFORMATIONAL** | `frontend/src/components/ErrorBoundary.jsx:63-77` renders `this.state.error.message` inside `<pre>`. | Helpful for debugging, minor information disclosure in production if an error message contains internal state. | Gate stack/message details behind `import.meta.env.DEV`. | **OPEN (Low Risk)** |

---

## 2. Security Controls Verified as Working

1. **Authentication & Session Management (`backend/auth_security.py`)**:
   - Passwords hashed with `hashlib.scrypt` (`n=16384, r=8, p=1, dklen=64`) + 16-byte cryptographic random salt; compared via `hmac.compare_digest`.
   - Constant-time user-missing mitigation via `_DUMMY_PASSWORD_HASH` in `POST /api/v1/auth/login`.
   - HS256-signed session tokens stored in `HttpOnly`, `SameSite=Lax` cookies (`__Host-syncspace_session` with `Secure=True` in production).
   - Atomic `session_version` increment on `POST /api/v1/auth/logout` and `POST /api/v1/auth/reset-password` invalidates stolen/copied cookies and prevents reset-token replay.
   - Production startup fails closed if `AUTH_SECRET_KEY` is missing, `<32` bytes, low entropy, or uses placeholder prefixes (`replace-with-`, `change-me-`, `your-secret-`).
2. **Multi-Tenant Isolation & RBAC (`backend/routers/*.py`)**:
   - Every tenant-scoped resource (`Site`, `Room`, `Appliance`, `Schedule`, `BillRecord`, `MeterReading`, `AuditTask`, `SmartMeter`, `TelemetryReading`, `MLModel`, `LoadForecast`, `AnomalyAlert`, `TariffSlab`) is filtered by `context.organization.id`.
   - Cross-tenant IDOR attempts return `404` (verified by `test_organization_data_isolation.py` and `test_smart_grid_rbac_and_org_isolation`).
   - Role hierarchy (`owner > admin > manager > staff`) enforced server-side via `require_roles(...)`.
3. **Upload & Deserialization Safety**:
   - Schematic uploads (`sync.py:27-49`) validate file extension, 10 MB cap (enforced at ASGI `RequestBodyLimitMiddleware` level + stream read), magic bytes (PNG/JPG/WEBP/PDF), ASCII-sanitized filename, and serve with `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`.
   - `ml_engine.py` constructs `joblib` artifact paths exclusively from integer `organization_id`/`meter_id` and fixed algorithm allowlist, verifying `ML_ARTIFACTS_DIR` parent containment before `joblib.load`.
4. **Security Headers & CSP**:
   - API sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cache-Control: no-store` on `/api/*`, and `Strict-Transport-Security` in production.
   - Frontend (`vite.config.js`) injects a strict CSP meta tag disallowing inline scripts and `object-src 'none'`.
5. **Dependency & Static Scans**:
   - `bandit -ll` across all 19 backend Python modules (6,022 LOC): **0 Medium/High issues** (4 Low `B311` findings in `telemetry_simulator.py` for non-cryptographic sensor simulation noise).
   - `pip-audit -r requirements.txt`: **No known vulnerabilities found**.
   - `npm audit --package-lock-only --audit-level=low`: **0 vulnerabilities**.
