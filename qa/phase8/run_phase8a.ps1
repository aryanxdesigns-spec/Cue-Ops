
param(
    [string]$BaseUrl = "https://cueops-testing-production.up.railway.app",
    [int]$HealthRequests = 20,
    [int]$SamplesPerEndpoint = 5
)

$ErrorActionPreference = "Stop"

$scriptDir = $PSScriptRoot
$resultsDir = Join-Path $scriptDir "results"

New-Item -ItemType Directory -Force -Path $resultsDir | Out-Null

Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host " CUEOPS QA - PHASE 8A" -ForegroundColor Cyan
Write-Host " Target: $BaseUrl" -ForegroundColor Cyan
Write-Host "========================================`n" -ForegroundColor Cyan

$steps = @(
    @{
        Name = "Health and OpenAPI"
        File = "8a_health_check.ps1"
        Args = @{ BaseUrl = $BaseUrl; ResultsDir = $resultsDir }
    },
    @{
        Name = "Health latency"
        File = "8a_health_latency.ps1"
        Args = @{ BaseUrl = $BaseUrl; Requests = $HealthRequests; ResultsDir = $resultsDir }
    },
    @{
        Name = "API inventory"
        File = "8a_api_inventory.ps1"
        Args = @{ BaseUrl = $BaseUrl; ResultsDir = $resultsDir }
    },
    @{
        Name = "Authenticated API baseline"
        File = "8a_authenticated_baseline.ps1"
        Args = @{ BaseUrl = $BaseUrl; SamplesPerEndpoint = $SamplesPerEndpoint; ResultsDir = $resultsDir }
    }
)

$summary = @()

foreach ($step in $steps) {

    Write-Host "`n--- $($step.Name) ---" -ForegroundColor Yellow

    try {
        $scriptPath = Join-Path $scriptDir $step.File
        $stepArgs = $step.Args

        & $scriptPath @stepArgs

        $summary += [PSCustomObject]@{
            Test = $step.Name
            Status = "PASSED"
            Details = ""
        }
    }
    catch {
        $summary += [PSCustomObject]@{
            Test = $step.Name
            Status = "FAILED"
            Details = $_.Exception.Message
        }

        Write-Host "FAILED: $($_.Exception.Message)" -ForegroundColor Red
    }
}

$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$summaryPath = Join-Path $resultsDir "8a_run_summary_$stamp.csv"

$summary | Export-Csv $summaryPath -NoTypeInformation

Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host " PHASE 8A SUMMARY" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

$summary | Format-Table -AutoSize

Write-Host "`nSummary saved: $summaryPath"

if (@($summary | Where-Object { $_.Status -eq "FAILED" }).Count -gt 0) {
    throw "Phase 8A completed with failures. Check the results folder."
}

Write-Host "`nPHASE 8A COMPLETED SUCCESSFULLY" -ForegroundColor Green
