# CueOps SaaS — deployment handoff

## Important isolation boundary
This project is a new SaaS deployment. Use a **new MongoDB Atlas cluster or a new dedicated database user with access only to the new cluster**. Never copy the old production `MONGO_URL`, `DB_NAME`, `JWT_SECRET`, or any production credentials into this project. Do not point the new deployment at the legacy production database.

The SaaS backend reads `SAAS_MONGO_URL`, `SAAS_PLATFORM_DB`, and `SAAS_JWT_SECRET`. It does not use legacy `MONGO_URL`/`DB_NAME` in SaaS mode.

## 1. MongoDB Atlas
1. Create a new Atlas cluster for CueOps SaaS.
2. Create a dedicated database user with a strong password.
3. Add the backend host/network access according to your hosting provider. Avoid `0.0.0.0/0` for production unless you consciously accept the exposure and compensate with other controls.
4. Copy the new cluster connection string.

The backend provisions one platform database (`cueops_platform`) and one generated database per club (`cueops_club_<32 hex chars>`).

## 2. Deploy the backend (Railway or Docker host)
Set the service root directory to `backend` (or build `backend/Dockerfile`). Required environment variables:

- `SAAS_MONGO_URL` — new Atlas cluster URI
- `SAAS_PLATFORM_DB` — `cueops_platform`
- `SAAS_JWT_SECRET` — a new random secret, minimum 32 characters; use a cryptographically random value
- `SAAS_JWT_ALGORITHM` — `HS256`
- `SAAS_ACCESS_TOKEN_MINUTES` — `30`
- `SAAS_ALLOWED_ORIGINS` — comma-separated exact origins for the club frontend and Super Admin website

Start command if not using the Dockerfile: `uvicorn saas_app:app --host 0.0.0.0 --port $PORT`

Health check: `/health`

**Use one backend replica initially.** The background workers are currently in-process; running multiple replicas can duplicate worker actions. A distributed scheduler/lease system is still required before horizontal scaling.

## 3. Bootstrap the Super Admin
Create `backend/.env.saas` from `.env.saas.example` and fill it with the NEW SaaS values (or set the same environment variables in your shell). From the `backend` directory run:

```bash
python scripts/bootstrap_super_admin.py
```

The script creates the first Super Admin only and refuses to create another if one already exists. Keep the password in a password manager. Do not commit `.env.saas`.

## 4. Deploy the club application frontend
1. Create a new Vercel project from this repository.
2. Set the project root directory to `frontend`.
3. Build command: `npm run build`
4. Output directory: `build`
5. Set `REACT_APP_BACKEND_URL` to the new backend public origin (without `/api`).
6. Deploy to a new domain/subdomain. Do not change the old production Vercel project.

The club login now uses `/api/auth/club-login`; club code is optional for a unique email and required when the same email belongs to multiple clubs. Session validation uses `/api/club/me`.

## 5. Deploy the separate Super Admin website
1. Create another Vercel static project with root directory `super-admin`.
2. Set `config.js` `window.CUEOPS_API_BASE` to the new backend origin (without `/api`).
3. Add the resulting Super Admin site origin to `SAAS_ALLOWED_ORIGINS` and redeploy the backend.

Bootstrap the first Super Admin before signing in. Use this portal to provision trial clubs.

## 6. First isolated test
Do not onboard real customers until all of these pass against the NEW cluster:
- `/health` responds successfully.
- Super Admin login works.
- Create two test clubs with different owner emails.
- Confirm each club receives a distinct `cueops_club_<id>` database.
- Log into both clubs in separate browser profiles.
- Create a table/session/customer in club A; confirm none appear in club B.
- Repeat with the same email in both clubs and verify login requires the club code.
- Verify suspended and expired clubs cannot log in or use existing tokens.
- Test staff permissions, membership, billing, PS5 bookings, food orders, reports, and settings.
- Test WebSocket alerts and each background worker against more than one tenant.
- Verify a club's timezone is used consistently for sessions, bookings, and reports.
- Test restore/backup procedures for the new Atlas cluster.

## Known release blockers / limitations
- This handoff is a deployment candidate, **not a production-certified release**. No live Atlas integration or deployed end-to-end test has been run in this environment.
- The backend workers run in-process; use one replica until a distributed worker lock/scheduler is implemented.
- Automated tests must validate MongoDB index creation, tenant isolation, authentication expiry, WebSocket behavior, and billing/session workflows before customer onboarding.
- The Super Admin portal currently has no MFA, invitation workflow, password reset, audit log, or role delegation. Protect access with strong unique credentials and hosting-level access controls.
- Club password reset/email delivery is not yet migrated to the SaaS auth model; the legacy reset pages/routes are intentionally not exposed.
- CORS must be configured with exact origins. Do not use wildcard origins with credentials.
- Review Atlas network access, backups, retention, and monitoring before launch.
