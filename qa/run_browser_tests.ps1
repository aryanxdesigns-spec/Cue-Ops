$ErrorActionPreference = "Stop"

# Load the same isolated QA environment and safety checks used by functional QA.
. (Join-Path $PSScriptRoot "qa_env.ps1")
$repoRoot = Import-CueOpsQaEnvironment

if (-not $env:SAAS_QA_SUPER_ADMIN_EMAIL -or -not $env:SAAS_QA_SUPER_ADMIN_PASSWORD) {
    throw "Missing QA Super Admin credentials in backend\.env.saas.qa."
}

$env:CUEOPS_API_URL = "http://127.0.0.1:8010"
$env:CUEOPS_FRONTEND_URL = "http://127.0.0.1:3000/login"
$env:CUEOPS_SUPER_ADMIN_URL = "http://127.0.0.1:3001/"

# Fail early with a useful message instead of producing browser connection-refused noise.
$checks = @(
    @{ Name = "QA backend"; Url = "$($env:CUEOPS_API_URL)/health" },
    @{ Name = "Main frontend"; Url = $env:CUEOPS_FRONTEND_URL },
    @{ Name = "Super Admin frontend"; Url = $env:CUEOPS_SUPER_ADMIN_URL }
)
foreach ($check in $checks) {
    try {
        $requestParams = @{
            Uri             = $check.Url
            UseBasicParsing = $true
            TimeoutSec      = 5
        }

        if ($check.Name -like "*frontend*") {
            $requestParams.Headers = @{ Accept = "text/html" }
        }

        $null = Invoke-WebRequest @requestParams
        Write-Host "[READY] $($check.Name)" -ForegroundColor Green
    }
    catch {
        throw "$($check.Name) is not reachable at $($check.Url). Start the QA backend and both local frontends in separate terminals, then rerun this command."
    }
}

New-Item -ItemType Directory -Force -Path (Join-Path $PSScriptRoot "reports") | Out-Null
Push-Location $repoRoot
try {
    python -m pytest -c qa\pytest.ini qa\api qa\browser --alluredir=qa\reports\allure-results --clean-alluredir -v --tb=long
    exit $LASTEXITCODE
}
finally {
    Pop-Location
}
