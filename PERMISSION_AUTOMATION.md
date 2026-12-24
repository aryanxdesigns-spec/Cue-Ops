# CueOps automated permission testing (Local + QA)

## What is automated

- Static permission model smoke tests (normalization, parent gates, default-deny and delegation safeguards).
- Black-box API authorization tests against both local and QA deployments.
- Anonymous, owner/admin, full-permission staff, view-only staff, and no-access staff personas.
- Happy Hours read/options/create/edit/delete and Live TV read/options/create/edit/delete/link-rotation authorization.
- The suite is deliberately read-only: it uses invalid game/table IDs and fake record IDs for positive action-permission probes, so it does not create, update, or delete real records.

## Required test accounts

Create these four dedicated accounts separately in each test environment (local and QA):

1. `owner`: administrator/owner.
2. `full_staff`: both module view permissions and all seven action permissions.
3. `view_only_staff`: `view_happy_hours` and `view_live_tv` only; all action permissions off.
4. `no_access_staff`: all nine new permissions off.

Do not reuse production credentials. The tests do not provision accounts or change permissions.

## Setup

1. Copy `tests/.env.test.local` and `tests/.env.test.qa` to the same directory without changing their names.
2. Fill in the four account email/password pairs for each environment.
3. Set the QA API URL in `.env.test.qa`.
4. Keep the QA safety values exactly as supplied. QA execution stops unless `SAAS_QA_MODE=1` and `SAAS_QA_CLUSTER_CONFIRMATION=I_CREATED_A_SEPARATE_QA_CLUSTER`.
5. Keep these env files out of Git.

## Run both environments

From this package root:

```bash
python tests/run_permission_checks.py --target both
```

On Windows, run `run-permission-tests.bat` from this package root to check both environments.

Run only local or QA:

```bash
python tests/run_permission_checks.py --target local
python tests/run_permission_checks.py --target qa
```

Python 3.10+ is sufficient. The API suite uses only the Python standard library. No MongoDB write permissions are needed by the test runner.

## Important limitations

This suite verifies backend authorization, which is the security-critical part. It does not yet run browser-level Playwright assertions for sidebar visibility or button visibility. Those should be added once the complete frontend repository and its package manifest are available. A passing API suite is not a substitute for the full React production build.

## Expected outcomes

- Owner/admin: reads return 200; permission-probe writes pass the permission dependency and then return 400/404 due to deliberately invalid/nonexistent references.
- Full staff: same expected results as owner for the Happy Hours and Live TV actions.
- View-only staff: module GET requests return 200; all action requests return 403.
- No-access staff: module GET and action requests return 403.
- Anonymous requests: protected GET requests return 401 or 403.

Any unexpected status fails the command with a non-zero exit code.
