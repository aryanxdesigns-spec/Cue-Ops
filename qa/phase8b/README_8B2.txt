CUEOPS SAAS - PHASE 8B-2 PEAK LOAD TEST

INSTALL
1. Extract this ZIP.
2. Copy the extracted phase8b files into:
   D:\CueOps SaaS\qa\phase8b\
3. This package contains:
   - 8b2_peak_load.js
   - run_8b2_peak_load.ps1

RUN
   cd "D:\CueOps SaaS"
   Set-ExecutionPolicy -Scope Process Bypass -Force
   .\qa\phase8b\run_8b2_peak_load.ps1

TEST PROFILE
- Ramps to 5 VUs over 30 seconds.
- Then 10 VUs for 60 seconds.
- Then 15 VUs for 60 seconds.
- Then 20 VUs for 60 seconds.
- Ramps down over 30 seconds.
- Approximately 4 minutes total.
- Each VU loops through 11 authenticated, read-only GET endpoints, with
  a one-second pause between endpoint calls.
- Login happens once in k6 setup and the token is reused.
- The profile is concurrent virtual users, not a fixed requests-per-second target.

SAFETY
- QA environment only. Never use production.
- Runner requires exact confirmation RUN-QA-PEAK-LOAD.
- Prompts for email and masked password. Credentials are passed via environment
  variables and removed after execution; they are not written to result files.
- k6 aborts if HTTP failure rate reaches 1% or P95 exceeds 2 seconds after
  the configured evaluation delay.
- Review Railway CPU, memory, network, and database metrics during the test.
- Do not increase beyond 20 VUs until these results are reviewed.
- JSON output is saved to qa\phase8b\results.
- This does not measure maximum capacity or multi-tenant contention.
