param(
    [string]$BaseUrl = "https://cueops-testing-production.up.railway.app"
)

$ErrorActionPreference = "Stop"
$scriptDir = $PSScriptRoot
$repoRoot = (Resolve-Path (Join-Path $scriptDir "..\..")).Path
$resultsDir = Join-Path $scriptDir "results"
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

Write-Host "`nTARGET: $BaseUrl" -ForegroundColor Cyan
Write-Host "This test creates read-only authenticated GET traffic against QA only."
$confirm = Read-Host "Type RUN-QA-LOAD to continue"
if ($confirm -cne "RUN-QA-LOAD") {
    Write-Host "Cancelled. No load test was started." -ForegroundColor Yellow
    exit 1
}

$email = Read-Host "Club user email"
$securePassword = Read-Host "Club user password" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$resultsFile = Join-Path $resultsDir "8b1_controlled_load_$stamp.json"

try {
    $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)

    # Credentials are passed to k6 through the child process environment,
    # not as command-line arguments, and are never written to result files.
    $env:CUEOPS_CLUB_EMAIL = $email.Trim()
    $env:CUEOPS_CLUB_PASSWORD = $password

    $envArgs = @(
        "run",
        "--include-system-env-vars",
        "-e", "BASE_URL=$BaseUrl",
        "-e", "RESULTS_FILE=$resultsFile",
        (Join-Path $scriptDir "8b1_controlled_load.js")
    )

    Write-Host "`nStarting controlled load test: 1 -> 3 -> 5 virtual users." -ForegroundColor Yellow
    & $k6Command @envArgs
    $exitCode = $LASTEXITCODE

    if ($exitCode -ne 0) {
        throw "k6 returned exit code $exitCode. Review the k6 output and JSON summary if created."
    }

    Write-Host "`nTest completed. Summary file: $resultsFile" -ForegroundColor Green
}
finally {
    if ($bstr -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
    Remove-Item Env:\CUEOPS_CLUB_EMAIL -ErrorAction SilentlyContinue
    Remove-Item Env:\CUEOPS_CLUB_PASSWORD -ErrorAction SilentlyContinue
    $password = $null
}
