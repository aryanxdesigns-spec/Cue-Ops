CUEOPS 8B-3 ENDPOINT DIAGNOSTIC

This is a diagnostic rerun, not the 50-VU stress test.
- 20 concurrent virtual users for 90 seconds.
- Authenticates using the proven POST /api/auth/club-login endpoint.
- Sends read-only GET requests to the same 11 API endpoints.
- Records per-endpoint request count, failure rate, average, P90, P95, P99 and max latency.
- Aborts if aggregate HTTP failure rate reaches 1% or aggregate P95 reaches 3 seconds.

QA ONLY:
https://cueops-testing-production.up.railway.app

Copy both files into:
D:\CueOps SaaS\qa\phase8b\

Run:
  cd "D:\CueOps SaaS"
  Set-ExecutionPolicy -Scope Process Bypass -Force
  .\qa\phase8b\run_8b3_endpoint_diagnostic.ps1

Confirmation:
  RUN-QA-ENDPOINT-DIAGNOSTIC

Enter the QA club user credentials when prompted. Password is hidden.
Credentials are passed through process environment variables and cleared after execution.
They are not written to the JSON report.

Output:
  qa\phase8b\results\8b3_endpoint_diagnostic_<timestamp>.json

Do not run this concurrently with other tests. Watch Railway QA service and database metrics.
