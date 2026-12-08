# CueOps SaaS Implementation Status

## Confirmed decisions
- New, independent SaaS deployment.
- Existing production website and database are not reused or modified.
- Existing ZIP is source-code reference and reusable application code only.
- One new MongoDB Atlas cluster for SaaS.
- One platform database: `cueops_platform`.
- One generated database per club: `cueops_club_<32-char-id>`.
- One shared club application and one shared FastAPI service.
- Separate Super Admin frontend and authorization scope.
- Same email may be used by different clubs; login asks for club code if the email maps to multiple clubs.

## Implemented in this initial foundation
- Independent SaaS environment configuration.
- New MongoDB client and platform database initialization.
- Server-side club-to-database resolution from the platform registry.
- Strict generated database-name validation.
- Request-scoped tenant database context and compatibility proxy.
- SaaS-safe import path for the legacy club API: in SaaS mode it never reads legacy `MONGO_URL`/`DB_NAME` or creates the old Mongo client.
- Mounted 104 existing protected club REST routes into the new SaaS FastAPI app, with a router-level tenant-auth dependency on every mounted route.
- Added a lazy Mongo client proxy so existing transaction/session calls use the new SaaS cluster rather than the legacy database client.
- Updated legacy user authentication to accept only SaaS tenant-scoped access tokens in SaaS mode; cache keys now include club ID to prevent cross-tenant user-cache collisions.
- Excluded legacy single-club login, password-reset routes and global club-info routes from the mounted router pending SaaS-specific replacements.
- Replaced the old global WebSocket alert fanout with club-keyed connection groups; SaaS WebSocket authentication verifies tenant-scoped tokens and replays alerts only from that club.
- Club login service with optional club-code disambiguation.
- Separate Super Admin login service and authorization guard.
- Per-club database provisioning for the first club administrator.
- Idempotent tenant initialization now creates the legacy app's operational indexes, default membership packages and expense categories inside the newly created tenant database.
- Added tenant-aware background worker startup/shutdown to the SaaS app lifespan. PS5 no-show, PS5 reservation-cutoff and timer-alert workers iterate only active, non-expired tenant databases.
- Added tenant-specific timezone context for authenticated REST requests, WebSocket connections and background worker passes; legacy single-club timezone behavior remains unchanged.
- SaaS provisioning explicitly skips legacy shared/default admin and staff credentials and does not create the old club's hard-coded five-table layout; each club must configure its own tables.
- Platform indexes for clubs, login identities and subscriptions.
- Trial expiry enforcement during tenant database resolution.
- Initial FastAPI platform endpoints:
  - club login
  - Super Admin login
  - create club
  - list clubs
  - suspend/reactivate club
  - extend trial
  - authenticated club identity
- One-time Super Admin bootstrap script.
- Separate `.env.saas.example`; no production environment files copied.
- Added standalone Super Admin static portal and deployment configuration.
- Added isolated deployment guide, Dockerfile, Railway configuration and frontend environment example.
- Health endpoint now checks connectivity to the new SaaS MongoDB cluster.
- WebSocket handshake now enforces the configured origin allowlist, rejects inactive users and resets tenant/timezone context on disconnect.
- Mongo client uses timezone-aware datetime decoding to keep subscription expiry comparisons valid.

## Validation performed
- Python compilation and static AST parsing passed for the SaaS entrypoint, legacy route module and tenant database/security modules after the worker, WebSocket and timezone changes.
- Worker execution, WebSocket handshakes and timezone calculations have not been exercised against a live MongoDB instance.
- Runtime integration tests have not been run because Motor and bcrypt are not installed in the current file-processing runtime. They are declared in the project's backend requirements.
- No connection to MongoDB was made and no deployment was performed.
- Python `compileall` passed for the backend source after the final changes.
- The standalone Super Admin JavaScript passed `node --check`.
- The React production build was not verified: `npm ci` was interrupted before dependencies finished installing.

## Not yet complete — do not onboard trial clubs yet
1. Implement SaaS password reset with tenant-safe email delivery; legacy password reset remains excluded.
2. Validate per-club seed/index setup against a real test cluster, and add a club setup flow for table/station configuration; the old single-club startup routine is intentionally not started by the SaaS app.
3. Move any remaining club-specific environment settings into tenant configuration and audit all timezone-dependent date paths.
4. Complete identity lifecycle coverage for every staff/admin operation and add failure-recovery tests; create/delete are synchronized, while password/name/permission changes remain tenant-database operations.
5. **Completed in this handoff:** adapted the shared React club login and auth context for club-code disambiguation and the SaaS `/api/club/me` identity endpoint. Removed the old password-reset links/routes from the SaaS frontend because their backend flow is not tenant-safe yet.
6. **Completed in this handoff:** created a separate static Super Admin portal for login, club provisioning, listing, suspend/reactivate and trial extension.
7. **Completed in this handoff:** added backend Dockerfile/Railway config, frontend environment example, Super Admin API-origin config, `.gitignore`, `START_HERE.md` and `DEPLOYMENT_GUIDE.md`.
8. Still required before customer onboarding: implement tenant-safe password reset, rate limiting, audit logging, provisioning retry/outbox, robust rollback, backup/restore and monitoring.
9. Run real integration tests with at least three independent databases, worker execution, WebSocket isolation and cross-tenant denial tests.
10. Complete a successful React production build and browser smoke tests; dependency installation was interrupted in this runtime, so the frontend build is unverified.
11. Deploy only to a new test environment and only after all critical isolation tests pass.

## Safety
The new SaaS app is an initial platform foundation, not a finished SaaS product. Do not use it for trial customers until the remaining integration and isolation work is completed.


## Final deployment handoff additions
- Shared club frontend login/auth flow updated to use SaaS club login and `/api/club/me`; club-code entry is optional unless email lookup returns multiple clubs.
- Separate static Super Admin portal added under `super-admin/`.
- Deployment artifacts added: backend Dockerfile, Railway config, Procfile, backend/frontend environment examples, Vercel SPA rewrite, `.gitignore`/`.dockerignore`, `START_HERE.md`, and `DEPLOYMENT_GUIDE.md`.
- Health endpoint now pings the configured SaaS MongoDB cluster.
- WebSocket handshake checks the configured origin allowlist and active tenant user; tenant and timezone context are reset when the socket closes.
- MongoDB client is configured with timezone-aware BSON datetime decoding.
- Final static checks: backend `compileall` passed; Super Admin JavaScript `node --check` passed; frontend JSON configs parsed successfully; no non-example `.env` files were present.
- Frontend production build remains unverified because dependency installation did not complete in this environment.
