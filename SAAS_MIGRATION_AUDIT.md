# CueOps SaaS Migration Audit

## Scope and safety boundary

The uploaded `Cue Ops Demo.zip` is treated as a source-code reference only.

- Do not connect to or reuse the existing production MongoDB database.
- Do not reuse the existing production website or deployment.
- Do not copy `.env` files or production secrets into the new project.
- The new SaaS environment must use a new MongoDB Atlas cluster and new deployment resources.
- Existing production club operations must remain untouched.

## Confirmed source-project facts

- Backend: FastAPI, Python, Motor (async MongoDB driver), PyJWT and bcrypt.
- Backend entry point: `backend/main.py` (approximately 7,136 lines).
- Frontend: React 19, React Router, CRACO, Tailwind/shadcn-style components.
- Frontend entry point: `frontend/src/App.jsx`.
- Authentication frontend: `frontend/src/lib/auth.jsx` and `frontend/src/lib/api.js`.
- Backend route handlers: 111.
- Direct `db.<name>` references: 385.
- Referenced application collections: 21, plus the MongoDB database `command` method.
- Existing application modules include dashboard, tables, sessions, billing, PS5 bookings, memberships, staff, snacks, food orders, credit/khata, expenses and reports.

## Important current architecture findings

### 1. Single global database

The backend currently creates one MongoDB client and one global database object from environment variables:

- `MONGO_URL`
- `DB_NAME`

Routes and helpers directly reference the global `db` object. This is a single-club design and cannot safely be pointed at a multi-club deployment without a deliberate database-routing layer.

### 2. Authentication is currently single-club

The existing login looks up a user in `db.users` by email. The JWT contains the user ID, email and role, but no tenant/database identity. The current user cache is keyed by user ID only.

The SaaS login must resolve a platform identity to a club ID and database name, then issue a tenant-scoped token. The backend must derive database routing from verified server-side identity, never from a client-supplied database name.

### 3. Existing roles are club-level roles

The source application uses `admin` and `staff`. The SaaS design must distinguish platform-level `super_admin` from club-level `club_admin` and `staff`. A club admin must never receive platform-wide access.

### 4. Startup seed logic is single-club specific

The current startup `seed()` function creates default users, permissions, settings, indexes and default tables in the one configured database. In SaaS, this logic must become an explicit, idempotent per-club provisioning routine. Startup must not silently seed a trial club with production-specific credentials or club branding.

### 5. Background workers and WebSockets need tenant awareness

The current backend starts global workers for PS5 reservation/no-show handling and timer alerts. The current WebSocket connection manager broadcasts through one global connection set.

These must be redesigned to iterate registered active tenant databases (or use a tenant-aware job queue) and keep WebSocket connections grouped by club. Otherwise, alerts or automated session actions could cross club boundaries.

### 6. Club configuration is currently environment-global

Club name and timezone are loaded from environment variables. These settings need to move into each club database or the platform's club configuration record so that clubs can have independent names, timezones and pricing.

### 7. CORS and deployment configuration need production hardening

The source currently allows all origins. The new SaaS deployment should use explicit allowlists for the new Super Admin and club application origins. New environment variables and secrets must be created independently for the SaaS environment.

## Proposed target architecture

### New MongoDB Atlas cluster

A new Atlas cluster, independent of the existing production cluster.

Platform database: `cueops_platform`

Suggested platform collections:
- `super_admins`
- `clubs`
- `login_identities`
- `plans`
- `subscriptions`
- `audit_logs`
- `provisioning_jobs` (optional, for reliable/retryable provisioning)

One database per club:
- `cueops_club_<unique_id>`

Each club database contains the existing operational collections needed by the application, including users, tables, sessions, memberships, bookings, expenses, payments, customers, snacks and settings.

### Applications

1. Super Admin React application: separate deployment and domain.
2. Club React application: one shared deployment and login page.
3. FastAPI backend: one shared deployment serving both applications.
4. MongoDB Atlas: new cluster, platform database and separate club databases.

### Login identity design

A central `login_identities` record maps a normalized login identifier to:
- `user_id`
- `club_id`
- `database_name`
- `role`
- account status
- credential reference or password hash, depending on the finalized credential model

The design must explicitly decide whether the same email can belong to multiple clubs. If yes, shared login needs an additional club code/selector or another unambiguous identifier. If email is globally unique, this must be enforced centrally.

## Implementation sequence

1. Complete route/helper/background-worker inventory and test baseline.
2. Create a new clean SaaS workspace from reusable source code. Keep the uploaded production source untouched.
3. Build the platform database models, indexes and Super Admin bootstrap process.
4. Build secure platform authentication and tenant-aware login resolution.
5. Build the dynamic tenant database manager and request-scoped database context.
6. Convert the current seed routine into idempotent per-club provisioning.
7. Adapt all existing API routes and helper functions to use the authenticated tenant database.
8. Rework background workers, timer alerts and WebSockets to be tenant-scoped.
9. Move club name, timezone, pricing and other club settings to tenant configuration.
10. Build Super Admin APIs and UI for club creation, admin creation, trial duration, suspension, extension and conversion to paid.
11. Adapt the existing club frontend to the new authentication response and account/subscription states.
12. Test with at least three test clubs, including cross-tenant access attempts and independent background activity.
13. Deploy only after isolation tests pass.

## Non-negotiable safety requirements

- Never accept a database name or tenant ID from the browser as authority.
- Resolve tenant identity from a verified token and central platform record.
- Apply tenant checks to HTTP APIs, WebSockets, background workers, exports and scheduled jobs.
- Use globally unique user IDs or tenant-qualified cache keys.
- Ensure suspended/expired subscriptions are enforced server-side.
- Use unique indexes and idempotency for provisioning.
- Keep platform Super Admin authorization separate from club admin authorization.
- Never reuse production secrets, database URLs, user records or deployment configuration.
- Preserve existing club business logic unless a change is required for SaaS isolation.
