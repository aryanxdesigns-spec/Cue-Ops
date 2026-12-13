$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$env:REACT_APP_BACKEND_URL = "http://127.0.0.1:8010"
$env:PORT = "3000"
Push-Location (Join-Path $repoRoot "frontend")
try {
    npm.cmd start
}
finally {
    Pop-Location
}
