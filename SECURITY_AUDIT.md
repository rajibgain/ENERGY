# SyncSpace Security Audit

**Assessment date:** 2026-11-27  
**Assessment type:** repository review, local regression testing, dependency/static scans, and local API smoke test  
**Overall status:** core application findings fixed; production deployment remains conditional on the operator actions below.

## Executive summary

The repository contains a React 19/Vite static application and a FastAPI service backed by SQLAlchemy and SQLite/PostgreSQL. The reviewed application stores organizational energy, facility, utility-bill, task, and interval-meter data. Authentication uses scrypt password hashes and signed 12-hour HMAC session cookies. Google Identity, SMTP, Redis, and the OpenAI Responses API are optional integrations; Redis is mandatory in production. GitHub Actions tests the backend and builds the frontend, while GitHub Pages publishes only the frontend.

The review confirmed and fixed weaknesses in password-reset/session revocation, abuse throttling, email HTML construction, request-size enforcement, CSV spreadsheet exports, production defaults, security headers, and clean-database migration. The scoped multi-tenant tests did not reproduce cross-organization access. No SQL/OS command injection or unsafe dynamic HTML execution sink was found in the reviewed paths.

No critical or high-severity exploitable issue remains confirmed in the repository. The main deployment risks are operational: the production API/database/Redis/SMTP/TLS edge are external and unavailable for inspection; GitHub Pages cannot supply all required response headers; cookie authentication requires a same-site frontend/API deployment; and the service still lacks email verification, MFA, a durable security audit trail, and general pagination/concurrency controls.

## Architecture and attack-surface map

| Component / entry point | Exposure and controls | Sensitive capability or data |
|---|---|---|
| React/Vite static SPA (`frontend/`) | Public GitHub Pages site; CSP meta policy, no browser-stored session token | Auth UI, organization dashboard, client-side energy estimates, CSV exports |
| `GET /` | Public status endpoint; API response headers | Service availability only |
| `/api/v1/auth/register`, `/google/register` | Public; Pydantic validation, password rules or verified Google identity, IP throttling | Account/workspace creation |
| `/api/v1/auth/login`, `/google/login` | Public; generic password failure, dummy scrypt work for missing users, IP/account throttles | Session issuance |
| `/api/v1/auth/forgot-password`, `/reset-password` | Public; generic recovery response, signed one-hour token, IP/email limits, session-version invalidation | Credential recovery |
| `/api/v1/auth/register-invitation` | Public; hashed high-entropy invite token, expiry, email binding, attempt limit | Workspace membership creation |
| `/api/v1/auth/logout`, `/me` | Cookie session; logout revokes all sessions for the user | Session lifecycle / current identity |
| `/api/v1/auth/organization`, `/members`, `/invitations` | Authenticated; owner/admin authorization and organization scoping | Workspace settings, roles, membership, invite lifecycle |
| `/api/v1/rooms`, `/sites`, `/appliance-templates` | Authenticated; role checks and organization-scoped queries | Facility/site/equipment information |
| `/api/v1/sites/{id}/schematic` | Authenticated; scoped lookup, 10 MiB file cap, type/signature validation | Private building-plan files stored in the database |
| Schedule and meter CSV upload routes | Authenticated manager+; request/file/row limits and numeric/date validation | Facility schedules and interval consumption |
| `/api/v1/bill-records` and payment/status actions | Authenticated manager+; organization-scoped records | Utility account references, amounts, reconciliation state |
| `/api/v1/tasks` | Authenticated; role checks and organization-scoped queries | Audit tasks and modeled savings |
| `/api/v1/analytics/*` | Authenticated; organization/room scoping; limited alert dispatch | Bill trends, forecasts, benchmarks, email alerts |
| `/api/v1/advisor/chat` | Authenticated; 10/minute/user throttle, bounded history/context, 5s connect / 40s read timeout | Sends prompt, recent chat, and capped organization summary to OpenAI with `store=false` |
| SMTP, Google, Redis, OpenAI | Outbound integrations configured by environment | Email delivery, identity verification, rate-limit state, user-provided advisor data |
| GitHub Actions / Pages | CI has read-only repository permission; static build receives public `VITE_*` values | Build and frontend publication; no backend secrets are intended here |

The complete route inventory is in `backend/routers/{auth,sync,analytics,advisor}.py` and `backend/main.py`. The application has no webhook receiver, payment processor callback, filesystem upload directory, Docker/Kubernetes manifest, or backend infrastructure definition in this repository.

## Confirmed findings and fixes

| Severity | Finding | Status / principal files |
|---|---|---|
| High | A signed reset token could be replayed during its validity window, and a reset did not revoke already-issued sessions. | **Fixed** — `backend/auth_security.py`, `backend/models.py`, auth router, migration, reset tests |
| Medium | Public auth, invite, upload, alert, advisor, and general mutation surfaces lacked consistent abuse throttling; Redis limiter denied attempts also grew sorted sets. | **Fixed** — `backend/rate_limiter.py`, router/middleware limits, atomic Redis Lua check, tests |
| Medium | User-controlled names were inserted into HTML emails without contextual escaping; mail delivery could expose values in logs and STARTTLS used default context behavior. | **Fixed** — `backend/email_service.py`, alert email helper, regression tests |
| Medium | Chunked requests bypassed `Content-Length` checks and oversized bodies became generic parse errors. | **Fixed** — bounded ASGI request-body middleware returns 413 before parsing; regression test covers chunked data |
| Medium | Spreadsheet formulas could be exported in user-controlled CSV cells, including when preceded by whitespace/control characters. | **Fixed** — shared CSV serializer and Node regression test |
| Medium | Production could use implicit SQLite, weak/example signing secrets, broad defaults, and dev schema initialization. | **Fixed in code** — production requires explicit DB, Redis, HTTPS origins/base URL, valid signing secret; production skips auto-create/seed |
| Medium | API responses lacked consistent browser-security/cache headers; static frontend had no CSP. | **API fixed; static hosting partial** — FastAPI headers and generated CSP meta policy; host must supply response headers for static site |
| Medium | A clean database could not run the initial Alembic migration because it assumed legacy core tables existed. | **Fixed** — empty DB bootstraps from ORM metadata; regression migration test |
| Low | Public API docs/schema were enabled in production. | **Fixed** — docs/OpenAPI disabled when `APP_ENV=production` |

Details, causes, safe reproduction, code changes, and evidence are in [SECURITY_REMEDIATION.md](SECURITY_REMEDIATION.md).

## Authorization and tenant-isolation results

Protected routes resolve the cookie to an active membership, compare the signed organization claim against an active membership, validate the account session version, and apply role dependencies. Sensitive object lookups reviewed in the site, schematic, room, meter, bill, and task areas include the active organization in their query. Existing tests plus expanded tests exercise cross-organization access to sites, schematics, and meter data. The local suite passed. No cross-tenant read/write was reproduced during this audit.

This is repository-level verification with controlled test data; it is not exhaustive fuzzing of every object/method combination or a live multi-user staging exercise.

## Verification evidence

Commands were run locally on 2026-11-27:

- Backend: `python -m pytest -q` — **33 passed, 1 warning**. The warning is SQLAlchemy's `transaction already deassociated from connection` in the existing rollback fixture after password-reset bulk update behavior. Tests passed; the fixture was not switched to savepoints because that caused cross-test leakage with SQLite's shared in-memory pool.
- Fresh SQLite migration: `python -m pytest tests/test_migrations_compatibility.py::test_fresh_sqlite_database_can_upgrade_to_head -q` — **passed**, verifies `session_version` and revision `b9412eb49a4d`.
- Frontend regression: `npm test` — **1 passed** for CSV formula neutralization.
- Frontend production build: `npm run build` — **passed**.
- Frontend lint: `npm run lint` — completed with existing warnings in `TaskManager.jsx`, `ZoneBenchmarkingModal.jsx`, `BillAnalyticsView.jsx`, and `ModeledVsMeasuredChart.jsx`; no errors were reported.
- Bandit: `bandit -ll -r auth_security.py database.py email_service.py main.py rate_limiter.py routers` — **no issues identified**.
- pip-audit: `pip-audit -r requirements.txt` — **no known vulnerabilities found**.
- npm audit: `npm audit --audit-level=high` — **0 vulnerabilities**.
- Secret-pattern review of tracked source and repository history found no matching credential material. Scanner output was limited to filenames/categories; no values were printed.
- API security tests verified unauthenticated access, response headers, body-size rejection, throttling, reset replay/session revocation, email escaping, and cross-tenant scoping.

The local Uvicorn process was also started against an isolated temporary SQLite database: `/` returned 200, development `/docs` returned 200, unauthenticated `/api/v1/auth/me` returned 401, and security/cache headers were present. No destructive tests or tests against a public/third-party system were run.

## Remaining risks and required operator actions

1. **Email ownership and MFA:** password-based registration does not require email verification and the app has no MFA. A user can claim an unverified address; registration duplicate responses also reveal whether an email is already registered. Add verified-email enrollment and MFA if the deployment handles sensitive operational identity or uses email as a durable identifier.
2. **Session revocation scope:** logout increments one account-wide version, so it signs out all devices. There is no per-device session table or selective revocation.
3. **Deployment is not in this repository:** validate API host TLS termination, firewall, proxy/body/time/concurrency limits, database network exposure/TLS/least privilege, Redis ACL/TLS, SMTP policy, backups, alerting, and secret storage with the actual provider.
4. **Browser deployment:** use a custom same-site HTTPS frontend/API domain arrangement. `SameSite=Lax` cookies are not a workable assumption for a Pages frontend and unrelated API domain. Place the static site behind a CDN/proxy that can send `Strict-Transport-Security`, `X-Content-Type-Options`, `Referrer-Policy`, frame protection (`frame-ancestors` response header), and a tested CSP response header. The current HTML CSP is a meta policy and cannot replace all response headers.
5. **Client-IP throttling:** the app intentionally ignores arbitrary forwarded-IP headers. Behind a reverse proxy, application IP limits will see the proxy peer address. Apply edge per-client rate and concurrency limits, keep the backend reachable only through trusted proxies, and do not blindly trust `X-Forwarded-For`.
6. **Resource growth:** list endpoints do not consistently paginate, and the app has no explicit in-process concurrency ceiling or retention policy. Add pagination/retention and proxy worker/request limits before large deployments.
7. **Security monitoring:** current logs avoid passwords, tokens, email content, and raw user-controlled values, but there is no durable security audit trail for repeated authentication failures, role changes, or sensitive actions. Add privacy-aware structured audit events and alerting.
8. **Supply chain:** GitHub Actions are referenced by major-version tags rather than immutable commit SHAs. Pin reviewed action versions to full SHAs and update them through a controlled review process.
9. **Unverified runtime controls:** no production service, Postgres instance, Redis server, SMTP provider, DNS/TLS edge, or cloud account was available. Their runtime configuration and operational controls remain untested.

See [SECURITY_DEPLOYMENT_GUIDE.md](SECURITY_DEPLOYMENT_GUIDE.md) before enabling production sign-in.

## Scope notes

Review included backend/frontend source, schemas, Alembic history, dependency manifests/lockfiles, `.env.example`, GitHub Actions, and existing tests. No live production scan was authorized or available. The pre-existing edit to `frontend/src/components/ErrorBoundary.jsx` was present before audit changes and was left untouched.
