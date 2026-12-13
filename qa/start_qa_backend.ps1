$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "qa_env.ps1")
$repoRoot = Import-CueOpsQaEnvironment
$env:CUEOPS_SAAS_MODE = "1"
$env:SAAS_QA_MODE = "1"
Push-Location (Join-Path $repoRoot "backend")
try {
    python -m uvicorn saas_app:app --host 127.0.0.1 --port 8010
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
finally {
    Pop-Location
}
