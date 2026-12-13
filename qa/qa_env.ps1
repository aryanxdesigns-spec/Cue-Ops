function Import-CueOpsQaEnvironment {
    $repoRoot = Split-Path -Parent $PSScriptRoot
    $envFile = Join-Path $repoRoot "backend\.env.saas.qa"

    if (-not (Test-Path $envFile)) {
        throw "Missing $envFile. Copy backend\.env.saas.qa.example to backend\.env.saas.qa and configure the QA Atlas URI."
    }

    Get-Content $envFile | ForEach-Object {
        $line = $_.Trim()
        if (-not $line -or $line.StartsWith("#")) { return }
        if ($line -match '^([^=]+)=(.*)$') {
            $key = $matches[1].Trim()
            $value = $matches[2].Trim()
            if (($value.StartsWith('"') -and $value.EndsWith('"')) -or
                ($value.StartsWith("'") -and $value.EndsWith("'"))) {
                $value = $value.Substring(1, $value.Length - 2)
            }
            [Environment]::SetEnvironmentVariable($key, $value, "Process")
        }
    }

    $env:SAAS_QA_MODE = "1"
    if ($env:SAAS_PLATFORM_DB -ne "cueops_qa_platform") {
        throw "Safety stop: SAAS_PLATFORM_DB must be exactly cueops_qa_platform."
    }
    if ($env:SAAS_QA_CLUSTER_CONFIRMATION -ne "I_CREATED_A_SEPARATE_QA_CLUSTER") {
        throw "Safety stop: confirm this is the separate QA Atlas cluster in backend\.env.saas.qa."
    }
    if (-not $env:SAAS_MONGO_URL -or $env:SAAS_MONGO_URL -match "YOUR_QA_CLUSTER_HOST|:QA_USER|REPLACE") {
        throw "Safety stop: configure SAAS_MONGO_URL with your QA cluster connection string."
    }
    if (-not $env:SAAS_JWT_SECRET -or $env:SAAS_JWT_SECRET.Length -lt 32 -or $env:SAAS_JWT_SECRET -match "REPLACE") {
        throw "Safety stop: configure a unique QA JWT secret of at least 32 characters."
    }
    return $repoRoot
}
