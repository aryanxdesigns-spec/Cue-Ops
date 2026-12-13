$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "qa_env.ps1")
$repoRoot = Import-CueOpsQaEnvironment
Push-Location $repoRoot
try {
    python qa\bootstrap_qa_super_admin.py
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
finally {
    Pop-Location
}
