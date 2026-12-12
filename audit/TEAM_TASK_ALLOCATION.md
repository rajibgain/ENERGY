# SyncSpace — Teammate Task Allocation

**Audit Date:** 2026-12-09  
**Priority Key:** `P0` = Critical / Immediate | `P1` = Essential for Completion | `P2` = Important Improvement | `P3` = Optional Enhancement

---

## Dependency & Execution Order

1. **First (P0 / Blocking):** Task 4 (DevOps & Security Ops — Production Env, Redis, Proxy Headers) & Task 1 (Frontend UX/A11y Polish & Modal Fixes).
2. **In Parallel (P1):** Task 2 (Backend Features & Non-Blocking SMTP), Task 3 (Database & Integration Parity), Task 5 (Automated Frontend & E2E Testing).
3. **After P1 Stabilization (P2/P3):** Dead code cleanup, bundle splitting, and optional TimescaleDB / MQTT enhancements.

---

### Task 1: Frontend Development (UX, Accessibility & Bundle Optimization)

- **Objective:** Fix remaining UI/UX defects identified in live browser QA, add missing Smart Meter / Site deletion controls, and reduce initial bundle payload.
- **Exact feature/module:** `SmartGridLab.jsx`, `EnergyWorkspace.jsx`, `PortfolioMap.jsx`, `AuthScreen.jsx`, `ErrorBoundary.jsx`, `App.jsx`, `experience.css`.
- **Current problem:**
  1. `SmartGridLab` modals (`Register Smart Meter`, `Resolve Anomaly`, `Add Tariff Slab`) do not close on `Escape`.
  2. Zone drawer inline equipment form clips `"+ Add"` button (`EnergyWorkspace.jsx:1339`); schedule import `<select>` shows double dropdown arrows (`EnergyWorkspace.jsx:1061`); sidebar mission card crowds `"Project method"` (`experience.css:222`); mobile (`390x844`) hero card clips right-edge labels.
  3. No UI delete button exists for Smart Meters (API already exists) or Sites (depends on Task 2).
  4. `App.jsx` eagerly bundles `EnergyWorkspace` and `recharts` (`436 kB` chunk) on `AuthScreen`.
  5. `ErrorBoundary.jsx` displays raw `error.message` in production and lacks a sign-in reset action.
- **Required implementation:**
  - Add `Escape` key listeners to `SmartGridLab.jsx` modals.
  - Reflow `.ss-room-drawer` equipment add form to 2 responsive rows and fix `.ss-room-select` arrow / mobile hero coordinate wrapping in `experience.css`.
  - Add a "Delete meter" confirmation action in `SmartGridLab.jsx` calling `deleteSmartMeter`.
  - Gate `this.state.error.message` behind `import.meta.env.DEV` in `ErrorBoundary.jsx` and add a button to clear session/navigate home.
  - Lazy-load `EnergyWorkspace` in `App.jsx` using `React.lazy` + `Suspense`.
- **Relevant files/folders:** `frontend/src/components/SmartGridLab.jsx`, `frontend/src/components/EnergyWorkspace.jsx`, `frontend/src/components/ErrorBoundary.jsx`, `frontend/src/App.jsx`, `frontend/src/experience.css`.
- **Dependencies:** Independent for UI fixes; Site delete UI depends on Task 2 (`DELETE /api/v1/sites/{site_id}/`).
- **Priority:** `P1`
- **Estimated difficulty:** Medium
- **Definition of Done:** All modals close on `Escape`; 0 layout clipping at `1280x900` and `390x844`; `SmartGridLab` deletes meters cleanly; `oxlint` reports 0 warnings/errors and `vite build` succeeds with reduced initial entry chunk.
- **Testing required:** Manual/Playwright check at `1280x900` and `390x844`, plus `npm test`, `npm run lint`, and `npm run build`.

---

### Task 2: Backend Development (Missing Endpoints, Async Email & Middleware Order)

- **Objective:** Complete missing lifecycle endpoints, prevent SMTP blocking on invitations, and fix CORS/rate-limit middleware ordering.
- **Exact feature/module:** `routers/sync.py`, `routers/auth.py`, `routers/smart_grid.py`, `main.py`, `ml_engine.py`.
- **Current problem:**
  1. `DELETE /api/v1/sites/{site_id}/` does not exist.
  2. `create_invitation` (`routers/auth.py:549`) calls `send_invitation_email` synchronously instead of using `BackgroundTasks`.
  3. In `main.py:139-164`, `CORSMiddleware` runs inside `verify_browser_origin` and `limit_mutating_api_requests`, stripping CORS headers from 403/429 responses in cross-origin setups.
  4. No authenticated password-change endpoint (`/api/v1/auth/change-password`).
  5. `POST /api/v1/tariffs/slabs/` allows overlapping hour windows without warning/rejection.
- **Required implementation:**
  - Implement `DELETE /api/v1/sites/{site_id}/` (requires `owner`, `admin`, `manager`; nullifies `Room.site_id` before deleting).
  - Pass `BackgroundTasks` to `create_invitation` for `send_invitation_email`.
  - Move `CORSMiddleware` registration after `@app.middleware("http")` definitions in `main.py` so it is outermost.
  - Add `POST /api/v1/auth/change-password` verifying current password, validating strength, updating `password_hash`, and incrementing `session_version`.
  - Add overlap validation or explicit ordering in `create_tariff_slab`.
- **Relevant files/folders:** `backend/routers/sync.py`, `backend/routers/auth.py`, `backend/routers/smart_grid.py`, `backend/main.py`, `backend/schemas.py`.
- **Dependencies:** Independent.
- **Priority:** `P1`
- **Estimated difficulty:** Medium
- **Definition of Done:** New endpoints enforce organization isolation and RBAC, CORS headers appear on 429 responses, and all existing + new pytest tests pass.
- **Testing required:** Pytest integration tests for site deletion (including room decoupling), password change + session invalidation, overlapping tariff slabs, and CORS headers on 429 responses.

---

### Task 3: Database and Integration (External Services, Migrations & TimescaleDB Readiness)

- **Objective:** Provision and verify external integrations (PostgreSQL, Redis, SMTP, Google OAuth, OpenAI) and align TimescaleDB schema compatibility.
- **Exact feature/module:** `backend/.env`, `backend/database.py`, `backend/timescaledb_init.sql`, `backend/alembic/versions/`, `backend/routers/analytics.py`.
- **Current problem:**
  1. Local `.env` lacks `OPENAI_API_KEY`, `GOOGLE_CLIENT_ID`, `SMTP_*`, and `REDIS_URL`, leaving AI Advisor, Google Sign-In, transactional emails, and production Redis rate limiting unverified against live services.
  2. `timescaledb_init.sql` cannot convert `telemetry_readings` into a hypertable on a fresh Alembic DB because `telemetry_readings` has an `id`-only primary key instead of a composite `(id, recorded_at)` PK.
  3. Alert dispatch (`POST /api/v1/analytics/alerts/dispatch/`) has no automated background scheduler/cron trigger.
- **Required implementation:**
  - Configure staging `.env` with PostgreSQL, Redis, SMTP credentials, `GOOGLE_CLIENT_ID`, and `OPENAI_API_KEY`; run `alembic upgrade head` against PostgreSQL.
  - If using TimescaleDB, create an Alembic migration (or update `timescaledb_init.sql`) to include `recorded_at` in the primary key / unique constraints cleanly.
  - Add a scheduled CLI entrypoint or cron job (e.g., `python -m jobs.dispatch_alerts`) to run daily alert checks across active organizations.
- **Relevant files/folders:** `backend/alembic/`, `backend/timescaledb_init.sql`, `backend/.env.example`, `backend/routers/analytics.py`.
- **Dependencies:** Requires provisioned staging credentials/infrastructure from project owner.
- **Priority:** `P0` (for production deployment) / `P1` (for staging verification)
- **Estimated difficulty:** Medium
- **Definition of Done:** `alembic upgrade head` passes on PostgreSQL 16; `APP_ENV=production` boots cleanly with Redis; live Google OAuth, SMTP reset email, and OpenAI advisor round-trips succeed in staging.
- **Testing required:** Staging smoke tests against real PostgreSQL, Redis, SMTP sandbox (e.g., Mailtrap), Google OAuth test app, and OpenAI key.

---

### Task 4: Security, DevOps & Deployment Hardening

- **Objective:** Ensure safe reverse-proxy deployment, account-level brute-force protection, and dead code removal.
- **Exact feature/module:** `backend/main.py`, `backend/routers/auth.py`, `SECURITY_DEPLOYMENT_GUIDE.md`, `frontend/package.json`.
- **Current problem:**
  1. Production behind a reverse proxy without `--proxy-headers` causes all users to share the proxy IP in rate limiters.
  2. `login` rate limiting is keyed by `client_ip:email_hash`; distributed credential stuffing across multiple IPs is not throttled per email account.
  3. `frontend/src/components/` retains 18 unused legacy component files, 1 unused hook, and unused `framer-motion` / `mp4box` npm dependencies.
- **Required implementation:**
  - Add deployment startup command / Procfile / Dockerfile specifying `uvicorn main:app --proxy-headers --forwarded-allow-ips=...` and document same-site HTTPS subdomain routing for `__Host-syncspace_session` cookie.
  - Add a per-email rate limiter in `auth.py:login` (with careful threshold, e.g., 25/hour per email hash, cleared on success) to mitigate distributed brute force.
  - Audit and remove dead legacy frontend components (`PremiumDashboard.jsx`, `ScrollVideoSection.jsx`, etc.) and unused npm packages after confirming zero references.
- **Relevant files/folders:** `backend/rate_limiter.py`, `backend/routers/auth.py`, `frontend/src/components/`, `frontend/package.json`, `SECURITY_DEPLOYMENT_GUIDE.md`.
- **Dependencies:** Independent.
- **Priority:** `P1` (Deployment/Auth hardening) / `P2` (Dead code cleanup)
- **Estimated difficulty:** Low–Medium
- **Definition of Done:** Production deployment artifact (`Dockerfile` or systemd/start script) verified; per-email login throttling tested; dead frontend files removed with `npm run build` & `oxlint` passing.
- **Testing required:** Pytest rate-limit tests, `bandit -ll`, `pip-audit`, `npm audit`, `npm run build`.

---

### Task 5: Testing and Documentation (Frontend Component Tests & Automated E2E)

- **Objective:** Close the automated testing gap on React components and end-to-end browser workflows in CI.
- **Exact feature/module:** `frontend/tests/`, `.github/workflows/test.yml`, `README.md`.
- **Current problem:**
  1. `frontend/tests/` only unit-tests 2 pure utility files (`csv.js`, `energyModel.js` — 6 tests total). Zero automated component or browser E2E tests run in CI.
  2. `ml_engine.py:621` reports a constant `12.0 min` latency in `evaluate_anomaly_benchmark` without clarifying in the UI/API docs that it is an hourly-bucket analytical approximation.
- **Required implementation:**
  - Add Vitest + React Testing Library tests for `AuthScreen`, `PortfolioMap` (including 0-site empty state), `TaskManager`, and `SmartGridLab`.
  - Add a Playwright smoke test job in `.github/workflows/test.yml` verifying register -> create site -> create zone -> simulate/train telemetry -> logout.
  - Clarify in `SmartGridLab.jsx` and `PROJECT_GUIDE.md` that benchmark detection latency reflects hourly-bucket aggregation assumptions.
- **Relevant files/folders:** `frontend/tests/`, `frontend/package.json`, `.github/workflows/test.yml`, `PROJECT_GUIDE.md`.
- **Dependencies:** Should run after Task 1 UI fixes.
- **Priority:** `P2`
- **Estimated difficulty:** Medium
- **Definition of Done:** CI executes backend pytest (44+ tests), frontend component tests, and Playwright E2E smoke test on every PR with zero skipped assertions.
- **Testing required:** `npm test`, `npx playwright test`, `pytest tests/ -v`.
