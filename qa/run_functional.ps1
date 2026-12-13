$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "qa_env.ps1")
$repoRoot = Import-CueOpsQaEnvironment
if (-not $env:SAAS_QA_SUPER_ADMIN_EMAIL -or -not $env:SAAS_QA_SUPER_ADMIN_PASSWORD) {
    throw "Set SAAS_QA_SUPER_ADMIN_EMAIL and SAAS_QA_SUPER_ADMIN_PASSWORD in backend\.env.saas.qa."
}
New-Item -ItemType Directory -Force -Path (Join-Path $PSScriptRoot "reports") | Out-Null
Push-Location $repoRoot
try {
    python -m pytest -c qa\pytest.ini qa\functional -v --junitxml=qa\reports\functional-junit.xml --alluredir=qa\reports\allure-results
    exit $LASTEXITCODE
}
finally {
    Pop-Location
}
