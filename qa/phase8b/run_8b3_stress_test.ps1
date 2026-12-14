$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$resultsDir = Join-Path $PSScriptRoot "results"
New-Item -ItemType Directory -Force -Path $resultsDir | Out-Null

$baseUrl = "https://cueops-testing-production.up.railway.app"
$confirmation = Read-Host "This creates stress traffic against QA only. Type RUN-QA-STRESS-TEST to continue"
if ($confirmation -cne "RUN-QA-STRESS-TEST") {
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
    # Match the proven 8B-2 authentication route and payload exactly.
    $loginBody = @{ email = $email; password = $password } | ConvertTo-Json -Compress
    $login = Invoke-RestMethod -Method Post -Uri "$baseUrl/api/auth/club-login" `
        -ContentType "application/json" -Body $loginBody -TimeoutSec 30

    $token = [string]$login.access_token
    if ([string]::IsNullOrWhiteSpace($token)) {
        throw "Club login succeeded but response did not contain access_token. No stress test was started."
    }

    $timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
    $resultFile = Join-Path $resultsDir "8b3_stress_$timestamp.json"
    $env:CUEOPS_TOKEN = $token
    $env:BASE_URL = $baseUrl
    $env:RESULT_FILE = $resultFile

    Write-Host "`nPHASE 8B-3: STRESS TEST" -ForegroundColor Cyan
    Write-Host "Target: $baseUrl"
    Write-Host "Stages: 20 -> 25 -> 30 -> 40 -> 50 VUs, then ramp down."
    Write-Host "Approximate duration: 4 minutes."
    Write-Host "Traffic: authenticated read-only GET requests."
    Write-Host "Abort guardrails: HTTP failure rate >= 1% or P95 >= 2 seconds."
    Write-Host "`nWatch Railway CPU, memory and database metrics during the run." -ForegroundColor Yellow

    Push-Location $repoRoot
    try {
        & $k6 run (Join-Path $PSScriptRoot "8b3_stress_test.js")
        $exitCode = $LASTEXITCODE
    }
    finally {
        Pop-Location
    }

    if (Test-Path $resultFile) {
        Write-Host "`nResults saved: $resultFile" -ForegroundColor Green
    } else {
        Write-Warning "No JSON summary was created. k6 may have aborted before handleSummary completed."
    }
    if ($exitCode -ne 0) {
        throw "k6 exited with code $exitCode. Treat this as failed/aborted; inspect metrics before retrying."
    }
}
finally {
    Remove-Item Env:\CUEOPS_TOKEN -ErrorAction SilentlyContinue
    Remove-Item Env:\BASE_URL -ErrorAction SilentlyContinue
    Remove-Item Env:\RESULT_FILE -ErrorAction SilentlyContinue
    $password = $null
    $token = $null
    $loginBody = $null
    $securePassword = $null
}
