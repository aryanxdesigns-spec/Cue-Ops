CUEOPS SAAS - PHASE 8A REUSABLE QA SCRIPTS

INSTALL
1. Extract this ZIP.
2. Copy the extracted phase8 folder into:
   D:\CueOps SaaS\qa\
   The resulting path should be D:\CueOps SaaS\qa\phase8\run_phase8a.ps1
3. Open PowerShell in D:\CueOps SaaS and run:
   Set-ExecutionPolicy -Scope Process Bypass -Force
   .\qa\phase8\run_phase8a.ps1

WHAT RUNS
- Health and OpenAPI availability check
- 20 sequential /health latency requests
- OpenAPI API inventory export
- Authenticated baseline of 11 read-only GET endpoints
- Timestamped CSV summary and per-test results under qa\phase8\results

OPTIONS
.\qa\phase8\run_phase8a.ps1 -HealthRequests 20 -SamplesPerEndpoint 5
.\qa\phase8\run_phase8a.ps1 -BaseUrl "https://YOUR-QA-BACKEND"

SAFETY
- Run against QA only, never production.
- Authenticated test prompts for email and masked password.
- Password and JWT are not written to result files or printed.
- Authenticated benchmark uses GET requests only.
- This is a sequential light baseline, not a load/stress test.
- Five samples make P95 a rough estimate; use k6 for statistically useful load testing.
- OpenAPI security declarations do not prove runtime authorization or tenant isolation.
