CUEOPS PHASE 8B-3 — CONTROLLED STRESS TEST

Purpose
Find the point where QA API performance begins to degrade under increasing concurrent
authenticated read-only traffic.

QA TARGET
https://cueops-testing-production.up.railway.app

IMPORTANT SAFETY
- QA only. Never change BASE_URL to the production backend.
- Uses authenticated GET requests only; no create/update/delete operations.
- Stages rise from 20 to 25, 30, 40 and 50 virtual users.
- Automatic abort thresholds: HTTP failure rate >= 1% or P95 latency >= 2 seconds.
- Stop the test manually if Railway CPU/memory/DB shows sustained saturation,
  service restarts, or the QA service becomes unhealthy.
- Do not run another load test concurrently.
- A VU is a virtual user, not a guaranteed fixed number of requests per second.

Install
Extract the ZIP. Copy the two files inside phase8b into:
D:\CueOps SaaS\qa\phase8b\

Keep the existing 8B-1 and 8B-2 files. The folder should include:
  8b1_controlled_load.js
  run_8b1_controlled_load.ps1
  8b2_peak_load.js
  run_8b2_peak_load.ps1
  8b3_stress_test.js
  run_8b3_stress_test.ps1
  results\

Run in PowerShell
  cd "D:\CueOps SaaS"
  Set-ExecutionPolicy -Scope Process Bypass -Force
  .\qa\phase8b\run_8b3_stress_test.ps1

Enter the exact confirmation:
  RUN-QA-STRESS-TEST

Then enter the QA club user's email and password. Password input is hidden.
Credentials and JWT are held in process environment variables only and cleared at the end.
They are not written to the report.

During the test
Watch Railway metrics for the QA service. If CPU/memory or database usage becomes
saturated, or the service restarts / becomes unhealthy, stop the test.

Output
JSON report is written to:
  qa\phase8b\results\8b3_stress_<timestamp>.json

Do not proceed to 8B-4 until the report and Railway metrics have been reviewed.
