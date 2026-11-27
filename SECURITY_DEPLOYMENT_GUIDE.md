# SyncSpace Secure Deployment Guide

This guide applies to the FastAPI backend and the static React/Vite frontend. The repository does not define the production API host, database, Redis service, reverse proxy, or CDN. Treat those as separate security components and verify them in the target provider before enabling real organization accounts.

## 1. Production topology

Use HTTPS for every public endpoint. Host the SPA and API on the same registrable site, for example `app.example.com` and `api.example.com`, with separate exact CORS origins. The production cookie is `__Host-syncspace_session`, `Secure`, `HttpOnly`, `Path=/`, and `SameSite=Lax`. A GitHub Pages frontend on `github.io` and an API on an unrelated domain are cross-site; browser cookie rules can block the session. Use a custom frontend domain and a same-site API hostname for cookie authentication.

Place the API behind a maintained reverse proxy or managed edge. Restrict direct access to the API service so requests arrive through trusted proxy infrastructure. The application does not trust arbitrary `X-Forwarded-For` values; behind a proxy its in-process IP limits see the proxy peer. Configure per-client rate, concurrency, connection, upload, and timeout controls at the edge. Do not enable proxy-header trust for arbitrary networks.

## 2. Required production configuration

Set these variables in the API provider's secret/configuration manager. Do not commit actual values or put backend secrets in Vite variables, GitHub Pages settings, or client-side JavaScript.

| Variable | Requirement |
|---|---|
| `APP_ENV` | `production` |
| `AUTH_SECRET_KEY` | Unique random secret, at least 32 bytes; generate with a cryptographically secure random generator and store in the secret manager. Rotation invalidates all existing sessions and reset links. |
| `DATABASE_URL` | Explicit production database URL; production refuses the implicit SQLite fallback. Prefer PostgreSQL with TLS verification and private networking. |
| `REDIS_URL` | Required, reachable Redis URL. Prefer TLS (`rediss://`), authentication/ACL, private network access, and narrowly scoped key/command permissions. Runtime limiter failures return 503 rather than disabling limits. |
| `FRONTEND_ORIGINS` | Comma-separated exact HTTPS origins only, such as `https://app.example.com`; no paths, wildcards, or trailing URL components. |
| `FRONTEND_BASE_URL` | HTTPS URL used to create invite/reset links, on one of the allowed frontend origins. Include the deployed app path when required, such as `https://app.example.com/ENERGY`. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Configure a transactional mail provider for invitations, alerts, and password recovery. Keep credentials in the secret manager. |
| `SMTP_TLS` | Keep `true`; production refuses plaintext SMTP. The API uses STARTTLS with certificate verification. |
| `GOOGLE_CLIENT_ID` | Optional. Configure the same public web client ID in the backend and frontend and register only the real HTTPS frontend origins with Google. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Optional. Keep the key server-side. Advisor requests include recent user messages and a capped organization summary; the API requests `store=false`, but review provider retention terms and user privacy notices. |

For local generation of a candidate signing secret, use a trusted Python installation and keep the output out of terminal recordings and logs, for example `python -c "import secrets; print(secrets.token_urlsafe(48))"`; transfer it directly into the secret manager. Never reuse development keys.

The frontend build uses public configuration:

- `VITE_API_BASE_URL`: public HTTPS API root URL.
- `VITE_GOOGLE_CLIENT_ID`: public Google web client ID, if enabled.
- `VITE_BASE_PATH`: path prefix required by the frontend host (for GitHub Pages this can be `/ENERGY/`).

The generated CSP derives its API origin from `VITE_API_BASE_URL`. Rebuild and inspect the resulting HTML whenever the API host, Google identity usage, map, font, or media providers change.

## 3. Database and migrations

1. Provision a private database and take a verified backup before applying schema changes.
2. Use a dedicated migration principal for Alembic DDL. Give the runtime application principal only the DML privileges needed for application tables and sequences; it does not need table creation rights.
3. Validate PostgreSQL TLS certificate and hostname verification in the provider connection settings. Restrict inbound network access to the API and migration job.
4. Run migrations as a release step before deploying new backend code:

   ```sh
   cd backend
   python -m alembic upgrade head
   ```

5. Run the appliance seed script only if a new deployment needs the standard appliance catalog:

   ```sh
   python seed_appliances.py
   ```

   Review and test seeding behavior against a staging copy first. The production API intentionally does not call `create_all` or seed automatically.
6. Verify the applied Alembic revision and take a post-migration backup. Do not run a downgrade against real data as a rollback shortcut; deploy a forward migration or restore a tested backup under an approved recovery plan.

## 4. Redis rate limiter

The Redis limiter uses a Lua script with sorted-set operations (`ZREMRANGEBYSCORE`, `ZCARD`, `ZADD`, and `EXPIRE`) through `EVAL`. Configure an ACL that permits the needed script and key operations only for the limiter key namespace. Enable TLS, a strong credential, private networking, resource alerts, and connection limits. Validate the ACL and fail-closed behavior in staging; a missing or unreachable production Redis prevents the API from starting or returns 503 for a failed runtime check.

Current default thresholds include 10 password-login attempts per 15 minutes per IP/email pair, 100 login attempts per 15 minutes per IP, 10 registrations per hour per IP, 20 recovery requests per hour per IP and 3 per hour per email hash, 10 uploads per 15 minutes, 5 alert dispatches per hour, 10 advisor calls per minute per user, and 180 mutating API requests per minute per IP. Review these limits against normal use and provider capacity. Edge limits are still required because a reverse proxy can make many users share one application-visible IP.

Request bodies are capped at 1 MiB for ordinary mutating requests and 10 MiB plus multipart overhead for upload paths. The API additionally caps schedule imports at 1,000 rows and meter imports at 20,000 rows. Preserve equivalent or stricter proxy limits and enforce upload concurrency at the edge.

## 5. Browser headers, CORS, cookies, and CSRF

- Keep `FRONTEND_ORIGINS` exact and short. Add each production origin explicitly. The API allows credentials and checks request `Origin` on state-changing browser requests.
- Preserve the production `__Host-` cookie attributes. Do not add a `Domain` attribute or weaken `Secure`, `HttpOnly`, or `SameSite`.
- Production API responses set HSTS, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, an API CSP, and no-store cache headers.
- The frontend currently injects a CSP meta policy. Static hosts such as GitHub Pages do not expose arbitrary response-header configuration. Use a CDN/reverse proxy or a static host that can send a tested CSP response header, HSTS, `X-Frame-Options` or CSP `frame-ancestors`, nosniff, and referrer policy. A meta CSP cannot provide `frame-ancestors` or HSTS.
- Test sign-in, invite acceptance, password recovery, Google identity, maps, PDF preview, media, and advisor calls in a staging browser after changing CSP or domains. Keep `connect-src`, `frame-src`, `img-src`, and other sources as narrow as actual features permit.
- Enforce HTTPS redirects at the edge and set HSTS only after every subdomain covered by the policy is HTTPS-ready. Consider `includeSubDomains`/preload only after a separate domain-wide review.

## 6. CI and release controls

The workflow grants `contents: read`, runs backend tests, Bandit, pip-audit, npm audit, and frontend regression tests. It currently references Actions by major-version tags. Pin each external Action to a reviewed full commit SHA and use dependency update automation that opens reviewed changes. Protect `main` with required CI checks and restrict who can edit workflows/release settings. Keep production credentials in the API host's secret manager and use short-lived deployment identity where supported.

Build the frontend in a controlled CI runner and publish the generated artifact only. Review the CSP in `frontend/dist/index.html`; never add backend secrets as `VITE_*` variables because they become public.

## 7. Mail, identity, and external service policy

- Restrict Google OAuth authorized JavaScript origins to the deployed frontend. No Google client secret belongs in the browser.
- Configure SPF, DKIM, and DMARC for the transactional mail domain; use provider-level quotas and alerts. Verify password-reset and invite URLs use the exact production `FRONTEND_BASE_URL` and HTTPS.
- Only enable the advisor after reviewing its data-sharing disclosure and budget controls. Keep the OpenAI credential scoped and rotated; API timeouts and response sizes should remain bounded.
- Treat payment portal links as administrator-controlled external navigation. Use known provider URLs, review changes, and never treat opening a portal as payment confirmation; the app's ledger records manual reconciliation.

## 8. Logging, backups, and incident response

The application intentionally avoids logging passwords, cookies, reset tokens, email bodies, and raw limiter keys. Configure the provider to retain API/proxy security events with access controls and privacy-appropriate retention. Add alerts for elevated 401/403/429/5xx rates, Redis failures, unusual registration/recovery volume, database connection pressure, and mail delivery failures. A durable application-level audit trail for role changes and sensitive actions is still future work.

Encrypt database backups at rest and in transit, restrict restore permissions, define retention, and test restoration in an isolated environment. Include a procedure to rotate `AUTH_SECRET_KEY`, database/Redis/SMTP/OpenAI credentials, revoke provider sessions, and notify affected users. Secret rotation of the signing key invalidates all cookies and reset links.

## 9. Go-live checklist

- [ ] Production API starts only with valid explicit DB, Redis, signing key, HTTPS frontend origin, and frontend link base URL.
- [ ] API and frontend use HTTPS and same-site domains; production cookies have expected attributes.
- [ ] API is private behind a trusted edge; edge rate, concurrency, body-size, and timeout controls are active.
- [ ] Exact CORS origins and Google OAuth origin list are reviewed.
- [ ] CDN/static host sends required response security headers; the built CSP is checked in a real browser.
- [ ] Migration and seed procedure succeeds on staging; backup/restore rehearsal is current.
- [ ] Database app/migration accounts and Redis ACLs follow least privilege.
- [ ] SMTP delivery, reset links, and invite links work without exposing tokens in logs or referrers.
- [ ] Monitoring, on-call ownership, credential rotation, and incident recovery are documented.
- [ ] Known product gaps (email verification, MFA, pagination, security audit trail) have owners and an acceptable data-risk decision.
