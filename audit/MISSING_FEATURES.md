# SyncSpace — Missing & Incomplete Features Assessment

**Audit Date:** 2026-12-09  
**Purpose:** Evidence-based inventory of gaps required to reach full product completeness and production readiness.

---

## A. Essential Functionality Still Missing

1. **Live External Integrations Blocked / Unconfigured in Current Environment**:
   - **Google OAuth (`GOOGLE_CLIENT_ID` / `VITE_GOOGLE_CLIENT_ID`)**: Implemented in code (`auth.py:72-88`, `AuthScreen.jsx:65-140`), but credentials are absent in `.env` / `.env.local`, so Google Sign-In renders `"Google sign-in needs setup"` and cannot be live-tested.
   - **OpenAI Energy Advisor (`OPENAI_API_KEY`)**: Implemented (`routers/advisor.py`), but key is unset in `backend/.env`, returning `503` on live chat requests.
   - **Transactional SMTP Delivery (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`)**: Unconfigured in `backend/.env`; `forgot-password`, `invitations`, and `alerts/dispatch` silently skip actual email sending (`return False`).
   - **Production Redis (`REDIS_URL`)**: Unconfigured locally; falls back to in-memory sliding windows (which cannot share limits across multiple Uvicorn workers and causes `RuntimeError` if started in `APP_ENV=production` without Redis).
2. **Site Deletion Endpoint & UI (`DELETE /api/v1/sites/{site_id}/`)**:
   - Sites can be created and edited (`PortfolioMap.jsx`), and rooms can be moved between sites, but there is **no backend endpoint or UI action to delete an obsolete/mistyped site**.
3. **Smart Meter Deletion UI (`SmartGridLab.jsx`)**:
   - `DELETE /api/v1/meters/{meter_id}` exists on the backend (`smart_grid.py:314`) and `deleteSmartMeter` is exported in `frontend/src/services/api.js:136`, but `SmartGridLab.jsx` provides **no UI button** to delete a meter.
4. **Live BBPS Bill Fetching & Payment Gateway Integration**:
   - Currently manual ledger entry + external HTTPS portal redirect (`payment_portal_url`) + manual payment reference reconciliation. Automated bill fetching and webhook-verified payment status require commercial BBPOU onboarding (documented in `README.md`).
5. **Authenticated User Password Change & Multi-Organization Switching**:
   - Signed-in users have no in-app "Change password" or "Update profile" modal/endpoint; users who belong to multiple organizations are currently blocked on `register-invitation` (`409` if already active in another org).

---

## B. Important Security Improvements

1. **Trusted Proxy Header Configuration (`--proxy-headers`)**:
   - Configure Uvicorn trusted proxy forwarding (`ProxyHeadersMiddleware` or `--proxy-headers --forwarded-allow-ips`) for production deployments so rate limiters (`login_ip_limiter`, `mutation_limiter`) track real client IPs rather than sharing the reverse proxy's IP.
2. **Middleware Registration Order (`backend/main.py`)**:
   - Ensure `CORSMiddleware` wraps `verify_browser_origin` and `limit_mutating_api_requests` as the outermost layer so cross-origin `429` / `403` responses retain `Access-Control-Allow-Origin` headers.
3. **Production ErrorBoundary Hardening (`frontend/src/components/ErrorBoundary.jsx`)**:
   - Hide raw `this.state.error.message` stack/detail box when `import.meta.env.PROD` is true, and add the missing "Return to sign-in" action referenced in its copy.
4. **Per-Account Brute-Force Cooldown & Account Audit Log**:
   - Add per-email sliding lockout across IPs for `/auth/login` and persist security events (logins, role changes, invites, password resets) to an audit table.

---

## C. Important Technical Improvements

1. **Automated Background Scheduler for Alerts & Retraining**:
   - `POST /api/v1/analytics/alerts/dispatch/` only runs when manually triggered by an owner/admin via button click. Production deployments need a scheduled worker/cron job for daily bill-due and energy-gap alerts, plus scheduled STLF model retraining as new telemetry arrives.
2. **Authentic Anomaly Detection Latency Measurement (`backend/ml_engine.py:621`)**:
   - `evaluate_anomaly_benchmark` currently computes `latencies.append(max(5.0, best_diff + 12.0))`, which yields a hardcoded `12.0 min` whenever `det_ts == inj_ts` on hourly buckets. Sub-hourly evaluation or explicit documentation of the hourly-bucket assumption is needed for academic/technical accuracy.
3. **Non-Overlapping ToU Tariff Slab Validation**:
   - `POST /api/v1/tariffs/slabs/` allows creating overlapping hour windows; `_match_slab` returns the first match. Add overlap validation or priority ordering.
4. **Dead Code & Unused Dependency Cleanup (`frontend/`)**:
   - Remove the 18 unused legacy component files (`PremiumDashboard.jsx`, `ScrollVideoSection.jsx`, `Header.jsx`, `Sidebar.jsx`, `RoomsList.jsx`, `UploadPanel.jsx`, etc.), `hooks/useVideoScrub.js`, and unused `package.json` dependencies (`framer-motion`, `mp4box`) to reduce maintenance surface and `npm install` bloat.
5. **Bundle Splitting (`frontend/src/App.jsx`)**:
   - Lazy-load `EnergyWorkspace` (112 KB source) and `SmartGridLab` (65 KB source + `recharts` 436 KB chunk) so unauthenticated visitors on `AuthScreen` do not download the entire dashboard and charting library upfront.
6. **Non-Blocking Invitation Email Dispatch (`backend/routers/auth.py:549`)**:
   - Move `send_invitation_email` into FastAPI `BackgroundTasks` (matching `forgot_password`) so slow SMTP handshakes do not stall `POST /api/v1/auth/invitations`.
7. **Automated E2E Browser Test Suite in CI**:
   - Currently CI runs `pytest` + `node --test` (pure JS utility tests). There are no automated React component tests (Vitest / React Testing Library) or Playwright E2E tests in `.github/workflows/test.yml`.

---

## D. User Experience & Accessibility Improvements

1. **SmartGridLab Modal `Escape` Key Support**:
   - `Register Smart Meter`, `Resolve Anomaly Alert`, and `Add ToU Tariff Slab` modals in `SmartGridLab.jsx` still require clicking `Cancel` or `×` instead of closing on `Escape`.
2. **Zone Detail Drawer Equipment Form Width (`EnergyWorkspace.jsx:1339`)**:
   - At desktop width, the inline 5-column equipment form inside `.ss-room-drawer` causes horizontal scrolling and clips `"+ Add"` to `"+ Ad"`. Convert to a 2-row responsive grid.
3. **Schedule Import `<select>` Double Dropdown Arrow (`EnergyWorkspace.jsx:1061`, `experience.css:293`)**:
   - Native `<select>` arrow and custom `<ChevronDown>` SVG overlap visually; verify `appearance: none` applies cleanly under Tailwind v4 Preflight.
4. **Sidebar Mission Card Text Overlap (`EnergyWorkspace.jsx:869`)**:
   - `"One connected view, across every site."` slightly crowds `"Project method ->"` at `1280x900`. Add bottom margin/spacing.
5. **Mobile Hero Card Text Clipping (`390x844`)**:
   - `.ss-cinematic-coordinate` / `.ss-scene-caption` clip right-edge labels (`"MAHARASHTRA · I..."`, `"SCHEDULE MODE..."`) on narrow 390px screens.
6. **AuthScreen Tab Transition Visual Lag**:
   - Switching between `"Sign in"` and `"Create workspace"` tabs briefly leaves the previous tab's highlight behind `aria-selected`.

---

## E. Optional Future Enhancements

1. **PostgreSQL + TimescaleDB Production Verification**:
   - `timescaledb_init.sql` exists for PostgreSQL 16 + TimescaleDB hypertable conversion (`telemetry_readings`), but `telemetry_readings` currently has a single-column `id` primary key (`models.py:282`), which TimescaleDB rejects for `create_hypertable` unless the PK includes `recorded_at` (as noted in `timescaledb_init.sql:9-10`). Align schema if deploying TimescaleDB.
2. **Live MQTT / WebSocket Smart Meter Ingestion**:
   - Currently telemetry streams via REST (`POST /api/v1/telemetry/ingest`) and polling/refresh; adding WebSocket push or an MQTT bridge would enable true sub-minute live dashboards without manual packet triggers.
3. **Multi-Site PDF Portfolio Executive Summary**:
   - Include `AuditTask` verified savings (`verified_savings_kwh`, `verified_savings_inr`), `BillRecord` trends, and `Room` ECBC/BEE EPI compliance ratings inside `audit.pdf` alongside Smart Grid STLF metrics.
