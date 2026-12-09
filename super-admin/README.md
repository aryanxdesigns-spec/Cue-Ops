# CueOps Super Admin (React)

Separate React application for CueOps platform administration. It preserves the existing FastAPI endpoints and token key used by the previous static portal.

## Local development

1. Set `window.CUEOPS_API_BASE` in `public/config.js` to the new SaaS backend origin (without `/api`).
2. Run `npm install`.
3. Run `npm start`.

## Build / deploy

Run `npm run build`. Deploy this folder as a separate Vercel project with the project root set to `super-admin` and output directory `build`.

Update `public/config.js` with the real backend origin before deployment. Add this website's exact origin to `SAAS_ALLOWED_ORIGINS` on the backend.

## API routes used

- `POST /api/auth/super-admin/login`
- `GET /api/super-admin/clubs`
- `POST /api/super-admin/clubs`
- `POST /api/super-admin/clubs/{club_id}/extend-trial`
- `PATCH /api/super-admin/clubs/{club_id}/status`

No backend routes, database schemas, or existing club frontend files are changed by this migration.
