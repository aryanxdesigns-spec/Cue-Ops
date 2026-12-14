CUEOPS SAAS - PHASE 8B-1 CONTROLLED LOAD TEST

INSTALL
1. Extract the ZIP.
2. Copy the extracted phase8b folder into:
   D:\CueOps SaaS\qa\
3. Expected files:
   D:\CueOps SaaS\qa\phase8b\run_8b1_controlled_load.ps1
   D:\CueOps SaaS\qa\phase8b\8b1_controlled_load.js

RUN
PowerShell:
   cd "D:\CueOps SaaS"
   Set-ExecutionPolicy -Scope Process Bypass -Force
   .\qa\phase8b\run_8b1_controlled_load.ps1

The runner asks for an explicit RUN-QA-LOAD confirmation, then prompts for
club email and masked password. Credentials are supplied to k6 via environment
variables, not command-line arguments, and are removed from the PowerShell
process environment when the run ends.

TEST PROFILE
- Ramp from 1 to 3 to 5 virtual users.
- 30 seconds at 1 VU, 30 seconds ramp/hold at 3 VUs, 60 seconds at 5 VUs,
  then 15 seconds ramp down.
- Each VU calls the same 11 read-only authenticated GET endpoints used in 8A,
  with a 1-second pause between endpoints.
- One login request is made in k6 setup.
- Thresholds: request failure rate < 1%, p95 < 2 seconds, checks > 99%.
- JSON summary saved under qa\phase8\results.

SAFETY / LIMITATIONS
- QA environment only. Never run this against production.
- This is a small first controlled load test, not a capacity or maximum-stress test.
- It does not test write operations, multi-tenant contention, WebSockets, or database
  recovery. Those need separate planned tests.
- If login fails or any endpoint returns non-2xx, stop and investigate before
  increasing VUs.
- Do not increase stages until this initial run is reviewed.
