# CueOps SaaS Core (initial foundation)

This package is the first isolated SaaS foundation being added beside the legacy
single-club backend. It does not connect to the legacy database or deployment.

## Required new-environment variables

Copy `backend/.env.saas.example` to a private deployment environment (do not
commit it) and configure:

- `SAAS_MONGO_URL`: connection string for the NEW MongoDB Atlas cluster.
- `SAAS_PLATFORM_DB`: normally `cueops_platform`.
- `SAAS_JWT_SECRET`: independent random secret of at least 32 characters.
- `SAAS_ALLOWED_ORIGINS`: comma-separated origins for the NEW Super Admin and
  club application deployments.
- `SAAS_ACCESS_TOKEN_MINUTES`: default 30.

## Isolation model

- Platform registry lives in `cueops_platform`.
- Each club gets a database named `cueops_club_<32 lowercase hex characters>`.
- Database names are generated server-side and resolved from the platform
  registry. They are never accepted as trusted browser input.
- The first club admin is stored in that club's database.
- `login_identities` maps email + club to the tenant user. Email can be reused
  at different clubs; login must ask for a club code when an email matches
  more than one club.
- Existing club application collections and route handlers are not yet migrated
  to this package. Do not deploy this foundation as a complete application.

## Important next integration work

1. Add a platform login endpoint that resolves email/club code, loads the
   tenant user, verifies the password, and issues a tenant-scoped token.
2. Add a platform-only Super Admin authentication path.
3. Integrate `bind_tenant_database` as a request dependency for all tenant APIs.
4. Replace the legacy global `db` with `TenantDatabaseProxy` only after all
   route and background-task context handling is updated.
5. Convert the legacy seed/index setup into idempotent per-club provisioning.
6. Rework timer workers, PS5 reservation workers, and WebSocket broadcasts to
   operate per tenant.
7. Add transactional/outbox provisioning and robust cleanup/retry handling
   before production use.


## Initial API entry point

The first platform-only API entry point is `backend/saas_app.py`:

```bash
uvicorn saas_app:app --env-file .env.saas --host 0.0.0.0 --port 8000
```

The first endpoints include club login, Super Admin login, club creation,
club listing, suspension/reactivation, trial extension and authenticated
`/api/club/me`.

This is an infrastructure milestone, not a deployable replacement for the
full club application yet. Existing club business routes have not been moved
into the tenant-aware app. Do not point trial users at it until the remaining
migration and isolation tests are complete.

Bootstrap the first Super Admin once, from the backend directory:

```bash
python scripts/bootstrap_super_admin.py
```

The script reads only `.env.saas`, refuses to create another Super Admin if
one already exists, and never exposes a public Super Admin registration route.

The tenant resolver checks the central subscription record and rejects expired trials/subscriptions server-side on authenticated club requests.
