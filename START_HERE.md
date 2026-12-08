# CueOps SaaS — start here

This repository contains the isolated SaaS deployment candidate and the legacy club application adapted to tenant-scoped APIs.

## Deployment order
1. Read `DEPLOYMENT_GUIDE.md` completely.
2. Create a **new** MongoDB Atlas cluster and configure `backend/.env.saas` or backend host environment variables using `backend/.env.saas.example`.
3. Deploy the backend from `backend` using `backend/Dockerfile` or `uvicorn saas_app:app --host 0.0.0.0 --port $PORT`.
4. Bootstrap the first Super Admin with `python scripts/bootstrap_super_admin.py` from the backend directory.
5. Deploy `frontend` as a new Vercel project with `REACT_APP_BACKEND_URL` pointing to the new backend.
6. Deploy `super-admin` as a separate static website and configure its `config.js` backend origin.
7. Add both deployed frontend origins to `SAAS_ALLOWED_ORIGINS`, then redeploy the backend.
8. Follow the isolated two-club test plan in `DEPLOYMENT_GUIDE.md`.

## Strict separation
- Do not change the existing production Vercel project.
- Do not use the existing production MongoDB cluster or its connection string.
- Do not commit `.env`, `.env.saas`, API keys, passwords or JWT secrets.
- The new deployment uses only `SAAS_MONGO_URL` and `SAAS_JWT_SECRET`.

## Release state
This is a deployment candidate for a new isolated test environment, not a production-certified release. Live MongoDB integration tests and a successful React production build have not been completed in this environment. Do not onboard external trial customers until the isolation test plan passes.
