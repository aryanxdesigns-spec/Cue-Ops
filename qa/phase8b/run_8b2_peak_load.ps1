param(
    [string]$BaseUrl = "https://cueops-testing-production.up.railway.app"
)

$ErrorActionPreference = "Stop"
$scriptDir = $PSScriptRoot
$repoRoot = (Resolve-Path (Join-Path $scriptDir "..\..")).Path
$resultsDir = Join-Path $repoRoot "qa\phase8b\results"
New-Item -ItemType Directory -Force -Path $resultsDir | Out-Null

$k6 = Get-Command k6 -ErrorAction SilentlyContinue
if ($k6) {
    $k6Command = $k6.Source
} elseif (Test-Path "C:\Program Files\k6\k6.exe") {
    $k6Command = "C:\Program Files\k6\k6.exe"
} else {
    throw "k6 executable not found. Install k6 or add it to PATH."
}

Write-Host "`n--- k6 version ---" -ForegroundColor Cyan
& $k6Command version
if ($LASTEXITCODE -ne 0) { throw "k6 version check failed." }

Write-Host "`nPHASE 8B-2: PEAK LOAD TEST" -ForegroundColor Cyan
Write-Host "Target: $BaseUrl"
Write-Host "Profile: 5 -> 10 -> 15 -> 20 virtual users, then ramp down."
Write-Host "Duration: approximately 4 minutes."
Write-Host "Traffic: authenticated read-only GET requests to 11 endpoints."
Write-Host "`nThis is a QA-only test. Do not run against production." -ForegroundColor Yellow

$confirm = Read-Host "Type RUN-QA-PEAK-LOAD to continue"
if ($confirm -cne "RUN-QA-PEAK-LOAD") {
    Write-Host "Cancelled. No load test was started." -ForegroundColor Yellow
    exit 1
}

$email = Read-Host "Club user email"
$securePassword = Read-Host "Club user password" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$resultsFile = Join-Path $resultsDir "8b2_peak_load_$stamp.json"

try {
    $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    $env:CUEOPS_CLUB_EMAIL = $email.Trim()
    $env:CUEOPS_CLUB_PASSWORD = $password

    $scriptPath = Join-Path $scriptDir "8b2_peak_load.js"
    $args = @(
        "run",
        "--include-system-env-vars",
        "-e", "BASE_URL=$BaseUrl",
        "-e", "RESULTS_FILE=$resultsFile",
        $scriptPath
    )

    Write-Host "`nStarting 8B-2. The test will abort early if configured failure/latency limits are exceeded." -ForegroundColor Yellow
    & $k6Command @args
    $exitCode = $LASTEXITCODE

    if ($exitCode -ne 0) {
        throw "k6 returned exit code $exitCode. The test may have breached a threshold or encountered an execution error. Inspect the output and JSON report."
    }

    Write-Host "`n8B-2 completed. Results: $resultsFile" -ForegroundColor Green
}
finally {
    if ($bstr -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
    Remove-Item Env:\CUEOPS_CLUB_EMAIL -ErrorAction SilentlyContinue
    Remove-Item Env:\CUEOPS_CLUB_PASSWORD -ErrorAction SilentlyContinue
    $password = $null
}
