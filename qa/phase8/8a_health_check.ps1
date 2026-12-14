param([string]$BaseUrl="https://cueops-testing-production.up.railway.app",[string]$ResultsDir=(Join-Path $PSScriptRoot "results"))
$ErrorActionPreference="Stop"
New-Item -ItemType Directory -Force -Path $ResultsDir | Out-Null
$stamp=Get-Date -Format "yyyyMMdd_HHmmss"; $rows=@()
foreach($path in @("/health","/openapi.json")){
  $sw=[Diagnostics.Stopwatch]::StartNew()
  try {
    $r=Invoke-WebRequest "$($BaseUrl.TrimEnd('/'))$path" -UseBasicParsing -TimeoutSec 30
    $sw.Stop()
    $rows += [pscustomobject]@{Endpoint=$path;StatusCode=[int]$r.StatusCode;ResponseMs=$sw.ElapsedMilliseconds;Bytes=$r.RawContentLength;Passed=$true;Error=""}
  } catch {
    $sw.Stop(); $code=0; if($_.Exception.Response){try{$code=[int]$_.Exception.Response.StatusCode}catch{}}
    $msg=$_.Exception.Message; if($_.ErrorDetails.Message){$msg=$_.ErrorDetails.Message}
    $rows += [pscustomobject]@{Endpoint=$path;StatusCode=$code;ResponseMs=$sw.ElapsedMilliseconds;Bytes=0;Passed=$false;Error=$msg}
  }
}
$rows | Format-Table -AutoSize
$rows | Export-Csv (Join-Path $ResultsDir "8a_health_check_$stamp.csv") -NoTypeInformation
if(@($rows|Where-Object{-not $_.Passed}).Count){throw "Health check failed. See results."}
Write-Host "Health checks passed." -ForegroundColor Green
