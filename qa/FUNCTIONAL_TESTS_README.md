# CueOps QA — Functional Phase 1 (Tenant Isolation)

This package is an additive overlay for the existing Cue-Ops repository. It does
not modify application business logic.

## 0. Critical safety rule

Use ONLY the separate MongoDB Atlas cluster created for CueOps-QA. Never paste
a production MongoDB URI into the QA file. The test suite provisions and deletes
temporary tenant databases using the application's real Super Admin API.

The suite requires all three explicit safety gates:
- `SAAS_QA_MODE=1`
- `SAAS_PLATFORM_DB=cueops_qa_platform`
- `SAAS_QA_CLUSTER_CONFIRMATION=I_CREATED_A_SEPARATE_QA_CLUSTER`

These checks reduce accidental misuse, but they cannot cryptographically prove
that the MongoDB URI points to a different Atlas cluster. Verify the cluster
hostname in Atlas before running.

## 1. Configure the QA environment

1. Copy `backend/.env.saas.qa.example` to `backend/.env.saas.qa`.
2. Put the connection string from the separate CueOps-QA Atlas cluster in
   `SAAS_MONGO_URL`. URL-encode special characters in the database password.
3. Keep `SAAS_PLATFORM_DB=cueops_qa_platform`.
4. Generate a new random `SAAS_JWT_SECRET` of at least 32 characters.
5. Set a QA Super Admin email and strong password.
6. Do not commit `backend/.env.saas.qa`.

Add this line to `backend/.gitignore` if it is not already covered:
```
.env.saas.qa
```

## 2. Install test dependencies

Use the same Python interpreter/environment used for the backend:

```powershell
python -m pip install -r backend\requirements.txt
python -m pip install -r qa\requirements-functional.txt
```

`httpx` is required by FastAPI's TestClient.

## 3. Create a QA-only Super Admin

From the repository root:

```powershell
.\qa\bootstrap_qa_super_admin.ps1
```

This script refuses to run unless the QA safety gates and QA database name match.
It creates the first Super Admin only in `cueops_qa_platform`.

## 4. Run the first functional tests

```powershell
.\qa\run_functional.ps1
```

The runner:
- Loads only `backend/.env.saas.qa` into the current PowerShell process.
- Verifies the QA safety gates.
- Starts the real FastAPI application with its lifespan.
- Logs in as the QA Super Admin.
- Creates two disposable clubs through the real Super Admin API.
- Logs into both clubs through the real club-login API.
- Verifies separate club IDs and generated tenant database names.
- Creates same-numbered tables independently and verifies they are invisible
  across tenants.
- Tests that a token combining Tenant A's user identity with Tenant B's club ID
  is rejected.
- Deletes both temporary clubs through the real Super Admin deletion endpoint.

JUnit report:
`qa/reports/functional-junit.xml`

## 5. Important implementation note

This first functional suite tests the tenant provisioning/authentication/database
boundary. It does NOT yet test all CueOps modules. Once this passes, add module
test suites in controlled groups: permissions/module access, tables/sessions,
billing/credit, memberships/bookings, food orders, reports and Super Admin.

If a test fails during cleanup, inspect the QA platform registry before rerunning.
Never manually delete databases from the production cluster.
