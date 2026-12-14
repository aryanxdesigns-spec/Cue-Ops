$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$resultsDir = Join-Path $PSScriptRoot "results"
New-Item -ItemType Directory -Force -Path $resultsDir | Out-Null

$baseUrl = "https://cueops-testing-production.up.railway.app"
$confirmation = Read-Host "This runs a 20-VU diagnostic against QA only. Type RUN-QA-ENDPOINT-DIAGNOSTIC to continue"
if ($confirmation -cne "RUN-QA-ENDPOINT-DIAGNOSTIC") {
    throw "Confirmation did not match. Test cancelled."
}

$k6Command = Get-Command k6 -ErrorAction SilentlyContinue
if ($k6Command) {
    $k6 = $k6Command.Source
} elseif (Test-Path "C:\Program Files\k6\k6.exe") {
    $k6 = "C:\Program Files\k6\k6.exe"
} else {
    throw "k6 was not found. Install Grafana k6 and reopen PowerShell."
}

$email = Read-Host "QA club user email"
$securePassword = Read-Host "QA club user password" -AsSecureString
$password = [System.Net.NetworkCredential]::new("", $securePassword).Password

try {
    $timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
    $resultFile = Join-Path $resultsDir "8b3_endpoint_diagnostic_$timestamp.json"

    $env:BASE_URL = $baseUrl
    $env:CUEOPS_EMAIL = $email
    $env:CUEOPS_PASSWORD = $password
    $env:RESULT_FILE = $resultFile

    Write-Host "`nPHASE 8B-3: ENDPOINT DIAGNOSTIC" -ForegroundColor Cyan
    Write-Host "Target: $baseUrl"
    Write-Host "Load: 20 concurrent VUs for 90 seconds."
    Write-Host "Traffic: authenticated read-only GET requests across 11 endpoints."
    Write-Host "Abort guardrails: HTTP failure rate >= 1% or aggregate P95 >= 3 seconds."
    Write-Host "Watch QA Railway CPU, memory, database and service health." -ForegroundColor Yellow

    Push-Location $repoRoot
    try {
        & $k6 run (Join-Path $PSScriptRoot "8b3_endpoint_diagnostic.js")
        $exitCode = $LASTEXITCODE
    }
    finally {
        Pop-Location
    }

    if (Test-Path $resultFile) {
        Write-Host "`nResults saved: $resultFile" -ForegroundColor Green
    } else {
        Write-Warning "No JSON summary was created. Check k6 output for an early abort."
    }
    if ($exitCode -ne 0) {
        throw "k6 exited with code $exitCode. Review the report and Railway metrics before retrying."
    }
}
finally {
    Remove-Item Env:\BASE_URL -ErrorAction SilentlyContinue
    Remove-Item Env:\CUEOPS_EMAIL -ErrorAction SilentlyContinue
    Remove-Item Env:\CUEOPS_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:\RESULT_FILE -ErrorAction SilentlyContinue
    $password = $null
    $securePassword = $null
}
