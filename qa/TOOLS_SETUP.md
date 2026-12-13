# CueOps QA — Pytest + Playwright + Allure

This is an additive QA tooling layer for the existing repository. It does not
change application business logic.

## Tools included

- Pytest: test runner.
- Playwright for Python: browser automation.
- Allure Pytest: rich test result attachments.
- Screenshot-on-failure hook.
- Local QA launch scripts for backend, main frontend and Super Admin frontend.

## Install

From the repository root, using the same Python environment as the backend:

```powershell
python -m pip install -r qa\requirements-tools.txt
python -m playwright install chromium
```

Install the Allure command-line report generator separately only if you want
the interactive HTML report. The pytest plugin will still generate
`qa/reports/allure-results` without the CLI.

## Start local apps in separate PowerShell windows

Terminal 1 — QA backend (loads only backend/.env.saas.qa):
```powershell
.\qa\start_qa_backend.ps1
```

Terminal 2 — main frontend:
```powershell
.\qa\start_main_frontend.ps1
```

Terminal 3 — Super Admin frontend:
```powershell
.\qa\start_super_admin.ps1
```

The frontends are configured to call the QA backend at localhost:8010.
Main frontend is localhost:3000 and Super Admin is localhost:3001.

## Run API + browser smoke tests

In a fourth terminal:
```powershell
.\qa\run_browser_tests.ps1
```

This checks:
- QA API `/health` responds and confirms database connectivity.
- Main frontend login page renders; email/club-code fields exist; password
  visibility toggle works; no uncaught browser JavaScript errors occur.
- Super Admin login page renders; login form fields exist; no uncaught browser
  JavaScript errors occur.

The browser tests do NOT submit credentials or mutate data.

## Run tenant-isolation functional tests

After creating the QA-only Super Admin:
```powershell
.\qa\run_functional.ps1
```

## View Allure report

Install the Allure CLI and Java separately, then:
```powershell
allure serve qa\reports\allure-results
```

## Safety

- Functional tests require the explicit QA environment gates.
- Start backend only with `qa/start_qa_backend.ps1`.
- Do not start the QA test app using the normal production `.env.saas`.
- Browser smoke tests are read-only and do not submit login credentials.
- The first tenant isolation suite provisions disposable tenants and deletes
  them after the test. If cleanup fails, inspect the QA platform DB before rerun.
- Do not point these scripts at production Atlas.
