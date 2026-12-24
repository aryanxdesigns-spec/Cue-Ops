# CueOps Staff Permissions Overhaul

This is the integrated source update for the approved design:

- Custom roles only; no built-in presets.
- Independent sensitive permissions for dashboard financials, revenue, profit, customer-sensitive fields, QR PINs and exports.
- Delegated staff management with server-side grant limits and target hierarchy checks.
- PS5 station operations use the unified physical-table permissions; bookings remain a separate module.
- Customer-facing public QR access is unchanged. Staff-only QR token/PIN disclosure is separately controlled.

## File placement

Copy the files into the matching paths in the existing CueOps repository:

| Package file | CueOps destination |
|---|---|
| `backend/main.py` | `backend/main.py` (or the actual folder containing your current `main.py`) |
| `frontend/src/lib/auth.jsx` | `frontend/src/lib/auth.jsx` |
| `frontend/src/pages/Staff.jsx` | `frontend/src/pages/Staff.jsx` |
| `frontend/src/App.jsx` | `frontend/src/App.jsx` |
| `frontend/src/components/AppLayout.jsx` | `frontend/src/components/AppLayout.jsx` |
| `frontend/src/pages/Tables.jsx` | `frontend/src/pages/Tables.jsx` |
| `frontend/src/pages/Reports.jsx` | `frontend/src/pages/Reports.jsx` |
| `frontend/src/pages/settings/GameManagement.jsx` | `frontend/src/pages/settings/GameManagement.jsx` |
| `frontend/src/pages/settings/TableManagement.jsx` | `frontend/src/pages/settings/TableManagement.jsx` |
| `frontend/src/pages/cafe/CafeLayout.jsx` | `frontend/src/pages/cafe/CafeLayout.jsx` |
| `frontend/src/pages/cafe/Kitchen.jsx` | `frontend/src/pages/cafe/Kitchen.jsx` |

The `frontend` prefix above represents the frontend project root; if your repo already has `src/` at its root, copy the paths under `frontend/src/` into that root `src/` directory.

## Custom role behaviour

- A custom role is a saved permission template.
- Assigning a role copies its effective permissions onto the staff account and records the role ID.
- Individual staff permissions can then be adjusted independently.
- Editing a role updates its assigned staff accounts while preserving each staff member’s explicit permission overrides.
- A role cannot be deleted while assigned to staff.

## Delegated manager safeguards

A delegated manager must have `view_staff` and the relevant staff-management action permission. They can only grant permissions they personally hold. They cannot manage administrator accounts, themselves, or another manager at an equal or higher management level. Administrator access cannot be created through the staff creation endpoint.

## Compatibility and migration

- Existing granular permission records remain readable.
- Legacy `manage_*` values are normalized into the corresponding granular actions.
- Legacy `view_ps5` and `ps5_stations_*` values are translated into unified table and booking permissions for compatibility. The new UI does not expose a separate PS5-station permission group.
- New sensitive permissions default to off. Existing explicit grants for older permissions are retained where possible; review existing staff after deployment, especially revenue/profit access.
- Custom roles are stored in each club's tenant database in the `staff_roles` collection. No manual database migration is required to create the collection; MongoDB creates it on first insert.

## API additions

- `GET /staff-roles`
- `POST /staff-roles`
- `PUT /staff-roles/{role_id}`
- `DELETE /staff-roles/{role_id}`

Existing `/users`, `/users/{id}/permissions`, `/users/{id}/password`, `/users/{id}/name`, and `/permissions/available` endpoints now support delegated access under the new permission rules.

## Validation performed

- Python syntax compilation: passed.
- JSX/JavaScript syntax transpilation for every included frontend file: passed.
- Permission-parent integrity and unknown route-permission checks: passed.
- Permission normalization smoke tests: passed.
- Delegated over-grant, administrator-target and peer-manager protection smoke tests: passed.

A full React production build, live MongoDB/API integration suite, and end-to-end browser tests were **not run** because the complete repository, package manifest and test environment were not available in this work session. Treat this as an integrated implementation package that still requires a full-repository build and QA run before production deployment.

## Safe rollout

1. Back up the current repository and database.
2. Apply the mapped files together; do not deploy only the backend or only the frontend.
3. Run the normal frontend build and backend test suite in the actual CueOps repository.
4. Test as owner, ordinary staff, delegated manager, and a staff account without sensitive permissions.
5. Specifically verify direct API calls for staff management, revenue reports, profit reports, QR PIN reads, QR token visibility, customer details, credit import/export and kitchen actions.
6. Review existing staff permission assignments before enabling delegated managers.


## Happy Hours and Live TV permission additions

This update adds independent module access and action permissions for both features.

### Happy Hours
- `view_happy_hours`
- `happy_hours_create`
- `happy_hours_edit`
- `happy_hours_delete`

The Happy Hours screen now uses its own permission checks. Its read-only game options endpoint is scoped to `view_happy_hours`, so staff do not need broad Game Management access just to view or configure promotions. Backend create, update and delete endpoints enforce the matching action permission.

### Live TV
- `view_live_tv`
- `live_tv_create`
- `live_tv_edit`
- `live_tv_delete`
- `live_tv_rotate_link`

Live TV navigation and route access use `view_live_tv`. Create, edit, delete and public-link rotation are separately enforced in the backend and hidden in the UI when the matching action is not granted. Copy/open existing public links remains part of read access.

### Existing staff roles
Custom roles can be updated in Staff → Custom Roles to grant these new permissions. They default to false for existing non-admin staff, so existing staff do not automatically gain access. Admin accounts retain the normal admin bypass.
