# SaaS legacy route integration — phase 2

## What changed

- `backend/main.py` now has an explicit `CUEOPS_SAAS_MODE=1` branch. In this mode it uses `TenantDatabaseProxy` and `TenantMongoClientProxy`; it does not read `MONGO_URL` or `DB_NAME`, or instantiate the legacy MongoDB client. The lazy client proxy preserves the three existing Mongo session/transaction call sites against the new SaaS cluster.
- `backend/saas_app.py` imports the legacy route module only after enabling SaaS mode.
- The new SaaS app mounts the existing club API router with `Depends(bind_tenant_database)` at router level. A request therefore needs a valid SaaS club access token, an active club, an unexpired trial/active subscription, and an active user in that club's database before any mounted route executes.
- The legacy `get_current_user` validates the SaaS token scope/type in SaaS mode. Its in-memory user cache is keyed by `(club_id, user_id)` to avoid collisions when different tenant databases happen to contain the same user ID.
- The old login, forgot-password, reset-password, WebSocket alerts, global `/club` and root routes are excluded. Their old implementations assume one global club/database and must not be reused as-is.

## Route inventory

- 110 REST/WebSocket route declarations were found in the source API router.
- 104 existing REST routes are mounted behind the new tenant dependency.
- 6 routes are excluded pending SaaS-specific behavior: login, forgot-password, reset-password, WebSocket alerts, global club metadata, and root.
- The legacy app's own startup/shutdown handlers are not attached to the SaaS app. In particular, the old global seed routine and background workers do not run.

## Important limits

This is a route wiring step, not proof of complete tenant isolation. The code still needs:
- runtime integration tests against a dedicated test MongoDB cluster;
- tenant-specific timezone and club settings instead of module-level constants;
- per-tenant idempotent provisioning of all collections, indexes and default settings;
- synchronization of staff account lifecycle changes with `cueops_platform.login_identities`;
- tenant-aware timer/PS5 workers and WebSocket alert delivery;
- frontend auth/login changes and Super Admin UI;
- negative tests proving one club cannot read or mutate another club's data.

Do not deploy this as a customer-ready trial service yet.

## Phase 3 update — per-tenant bootstrap

- `create_club()` now calls `initialize_saas_tenant_database()` after creating the first owner account.
- The helper binds the new tenant database for the duration of setup, runs the existing idempotent index/default setup, then always resets the request context.
- It creates the existing app's default membership packages and expense categories and the operational indexes needed by the main modules.
- SaaS mode skips the legacy seed's shared admin/staff default credentials.
- SaaS mode also skips the legacy five-table seed. That layout belongs to the original club, not every new customer. A club setup UI/API must let each owner configure its own tables and PS5 stations.
- If tenant bootstrap fails during club creation, the existing provisioning rollback drops the new tenant database and removes the platform registry records.

Static compilation and source checks passed. No live MongoDB test has yet verified index creation, default documents, rollback, or a successful full club provisioning.

## Phase 4 update — staff identity index

- Creating a staff/admin account through the legacy club API now also upserts its login identity in `cueops_platform.login_identities`, scoped by the current club ID.
- If platform identity synchronization fails during creation, the newly inserted tenant user is rolled back and the API returns an error rather than leaving an account that cannot log in.
- Deleting a user deactivates the corresponding platform login identity before removing the tenant user. Deactivated identities are excluded by the SaaS login lookup.
- Reusing an email address within the same club can reactivate/update its existing identity record; the same email in a different club remains a separate identity.
- Cache invalidation now accounts for the `(club_id, user_id)` cache key used by SaaS mode.

These changes passed static compile/source checks only. Cross-database failure cases still require live integration tests.
