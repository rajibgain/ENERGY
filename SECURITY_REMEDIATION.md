# SyncSpace Security Remediation Record

**Assessment date:** 2026-11-27. All examples below describe local, controlled tests. No public system was attacked.

## 1. Password-reset replay and stale sessions — High — Fixed

**Cause:** Reset tokens were signed and expired but remained reusable until expiration. Password changes did not invalidate existing sessions.  
**Affected code:** `backend/auth_security.py`, `backend/routers/auth.py`, `backend/models.py`, Alembic session-version migration.  
**Safe reproduction:** Obtain one valid reset token; submit it once with a new password, then submit the same token again. Before remediation, the token could be accepted again. Also authenticate, reset the password in another client, and retry the original cookie against `/api/v1/auth/me`; previously it remained usable.  
**Fix:** Added `users.session_version` to signed session and reset claims. Reset uses an atomic update constrained by the token's version and increments the version; only one concurrent reset can succeed and old sessions fail auth. Logout increments the same version and invalidates every session for that account. Production uses the `__Host-` cookie name and clears the old cookie name at logout.  
**Evidence:** `tests/test_password_reset_and_alerts.py` checks replay rejection and prior-session rejection; `tests/test_security_hardening.py` checks session version semantics. Full backend suite passed.

**Operational consequence:** logout is account-wide. Selective per-device logout requires a future server-side session registry.

## 2. Authentication timing and automated guessing — Medium — Fixed, residual noted

**Cause:** A missing user could skip password-hash work, and multiple public auth/abuse operations lacked consistent limits.  
**Affected code:** `backend/routers/auth.py`, `backend/rate_limiter.py`, `backend/main.py`.  
**Safe reproduction:** Compare login processing for a nonexistent email and an existing email with a wrong password; repeatedly submit recovery, invitation, registration, upload, alert, or mutation requests from a controlled test client. Exercise denied limiter attempts repeatedly.  
**Fix:** Missing users use a precomputed dummy scrypt hash; login failures share a generic response. Added IP/account-pair login limits, IP limits for Google login, registration, recovery, reset, invitation acceptance/sending, uploads, alerts, and advisor requests, plus a global mutation/IP ceiling. Redis is required and fails closed in production. Redis checks now execute atomically and rejected attempts are not appended, keeping sorted-set cardinality bounded by the configured limit.  
**Evidence:** Recovery throttling regression and Redis limiter cardinality regression pass; backend suite passes. Redis itself was not available, so the Lua path was unit-exercised with a fake client and requires production Redis integration validation.  
**Residual:** Distributed credential stuffing across many IP addresses can evade per-IP and IP/account-pair quotas. Add risk-based account-wide controls before high-risk deployments.

## 3. HTML/header injection in transactional emails — Medium — Fixed

**Cause:** Organization, inviter, biller, room, and user fields were interpolated into HTML without escaping; user-controlled line breaks could reach mail headers. SMTP logs could include user data, and STARTTLS context was not explicit.  
**Affected code:** `backend/email_service.py`, `backend/routers/analytics.py`.  
**Safe reproduction:** Pass strings such as `<svg onload=alert(1)>` as a workspace or provider name and inspect the generated message. Pass CR/LF through a mail header field.  
**Fix:** Escape all user-controlled HTML substitutions, normalize header line breaks, use a verified default TLS context for STARTTLS, enforce TLS in production, and remove recipient/body values from delivery logs.  
**Evidence:** `tests/test_security_hardening.py::test_transactional_email_escapes_user_controlled_html` validates invitation and bill-alert content.

## 4. Oversized and chunked request bodies — Medium — Fixed

**Cause:** An initial content-length check could be bypassed by chunked transfer. Raising from the streaming receive callback was caught by body parsers and returned a misleading 400.  
**Affected code:** `backend/main.py`, `backend/routers/sync.py`.  
**Safe reproduction:** Post a body just over 1 MiB with a known `Content-Length`, then repeat with a generator/chunked client and no declared length.  
**Fix:** A bounded ASGI middleware buffers at most 1 MiB for ordinary mutating requests and at most 10 MiB plus multipart overhead for upload paths, then replays the body into FastAPI. It returns 413 before parsing when the cap is exceeded. Upload logic enforces per-file size and row-count limits.  
**Evidence:** `tests/test_security_hardening.py::test_api_security_headers_and_request_body_limit` checks declared-length and chunked over-limit requests both return 413. Do not disable the edge proxy's request-size, timeout, or concurrency limits.

## 5. CSV spreadsheet formula execution — Medium — Fixed

**Cause:** CSV quoting escaped delimiters/quotes but did not stop spreadsheet applications from evaluating formulas in user-controlled cells. The old check missed cells preceded by whitespace/control characters.  
**Affected code:** `frontend/src/components/EnergyWorkspace.jsx`, new `frontend/src/utils/csv.js`.  
**Safe reproduction:** Export a report containing an organization, zone, or building name beginning with `=`, `+`, `-`, or `@`; open the CSV in a spreadsheet. Repeat with leading spaces or a tab.  
**Fix:** Shared serializer prefixes formula-like/control-prefixed cells with an apostrophe before standard CSV quoting.  
**Evidence:** `frontend/tests/csv.test.js` runs with Node's built-in test runner and verifies markers, leading whitespace/tab, delimiter quoting, and embedded quotes. CI runs `npm test`.

## 6. Production/browser hardening gaps — Medium / Low — Fixed in API; static host partial

**Cause:** API security headers and response cache policy were inconsistent; documentation stayed open; frontend HTML lacked a CSP; production could use example secrets, implicit SQLite, broad origins, or development schema initialization.  
**Affected code:** `backend/main.py`, `backend/database.py`, `backend/auth_security.py`, `backend/.env.example`, `frontend/index.html`, `frontend/vite.config.js`, `.github/workflows/test.yml`.  
**Fix:** API adds HSTS in production, nosniff, frame deny, no-referrer, Permissions-Policy, no-store API responses, and a restrictive API CSP. Production disables docs/OpenAPI, requires a non-placeholder 32-byte signing secret, explicit database URL, exact HTTPS CORS origins, matching frontend base URL, and working Redis; production skips create-all/seeding. Build injects CSP based on the configured API origin and rejects non-HTTPS production API URLs. CI permissions are read-only.  
**Evidence:** API header/config tests, frontend production build, Bandit and dependency scans pass.  
**Limitation:** A static HTML meta CSP cannot set `frame-ancestors` or HSTS. Put the SPA behind a host/CDN that can emit response headers; see `SECURITY_DEPLOYMENT_GUIDE.md`.

## 7. Clean-database Alembic upgrade — Deployment blocker — Fixed

**Cause:** The oldest Alembic revision alters `appliances`, `rooms`, and `schedules` as if legacy tables already existed; a blank SQLite/PostgreSQL database had none of them.  
**Affected code:** `backend/alembic/versions/5d7c26b5329f_initial_schema_with_phase2_and_phase3.py`, session-version migration.  
**Safe reproduction:** Set `DATABASE_URL` to a disposable empty SQLite file and run `python -m alembic upgrade head`. Before remediation it failed with `NoSuchTableError: appliances`.  
**Fix:** On a truly empty schema, the initial revision bootstraps registered ORM metadata. The following migration checks for `session_version` before adding it, supporting both fresh bootstrap and legacy upgrades.  
**Evidence:** `tests/test_migrations_compatibility.py::test_fresh_sqlite_database_can_upgrade_to_head` creates an isolated temporary database and checks the final revision and column. No production database was touched.

## 8. Upload and CSV validation hardening — Fixed

**Cause:** Request size alone does not bound row-processing work or numeric edge cases.  
**Affected code:** `backend/routers/sync.py`, schemas and request-body middleware.  
**Fix:** Schematic extensions and file signatures are checked; stored filenames are server-controlled; schedule CSV is limited to 1,000 rows; meter CSV is limited to 20,000 rows; negative/non-finite consumption and invalid intervals are rejected; error responses do not echo arbitrary row contents. Downloads require authenticated organization-scoped lookups.  
**Evidence:** Existing and expanded data-isolation tests cover organization scoping for sites, schematic content, and meter readings; body-limit regression covers oversize requests.

## 9. Findings not closed by repository changes

- Password sign-up does not verify mailbox ownership and the product does not support MFA. Consider verified-email enrollment and MFA before storing high-impact operational data.
- Registration's duplicate-email response reveals account existence. Login and recovery responses are generic; the registration behavior is retained for current UX.
- Collection endpoints do not consistently paginate. Add bounded pagination and data-retention rules as organizations grow.
- The application has no durable security event audit trail or alerting for repeated login failures and role changes.
- Production proxy, firewall, TLS, Postgres permissions, Redis ACL/TLS, SMTP account policy, backups, and cloud secret manager were not available for testing.
- GitHub Actions are tagged by major version rather than pinned by immutable SHA.
- Production same-site cookie deployment, static-site response headers, and trusted-proxy rate limiting require operator configuration.

## Verification commands

From `backend/`: `python -m pytest -q`, `python -m bandit -ll -r auth_security.py database.py email_service.py main.py rate_limiter.py routers`, and `pip-audit -r requirements.txt`.  
From `frontend/`: `npm test`, `npm run lint`, `npm run build`, and `npm audit --audit-level=high`.

Observed results are summarized in `SECURITY_AUDIT.md`; rerun these checks after dependency, route, or deployment changes.
