# CueOps Super Admin Portal

Deploy this folder as a separate static website from the club app.

## Before deployment
1. Edit `config.js` and replace `https://YOUR-NEW-SAA-S-BACKEND-DOMAIN` with the public origin of the NEW SaaS backend (no trailing slash and no `/api`).
2. Deploy this folder as a separate static site.
3. Add the exact deployed portal origin to backend `SAAS_ALLOWED_ORIGINS`.
4. Bootstrap the first Super Admin from the backend with `python scripts/bootstrap_super_admin.py`.

The portal supports Super Admin login, listing clubs, creating clubs, suspending/reactivating clubs, and extending trials. It stores the Super Admin token in session storage and never connects directly to MongoDB.
