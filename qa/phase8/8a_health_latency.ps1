param([string]$BaseUrl="https://cueops-testing-production.up.railway.app",[int]$Requests=20,[string]$ResultsDir=(Join-Path $PSScriptRoot "results"))
$ErrorActionPreference="Stop"
if($Requests -lt 1){throw "Requests must be >= 1"}
New-Item -ItemType Directory -Force -Path $ResultsDir | Out-Null
$stamp=Get-Date -Format "yyyyMMdd_HHmmss"; $times=@(); $codes=@(); $errs=@()
for($i=1;$i -le $Requests;$i++){
  $sw=[Diagnostics.Stopwatch]::StartNew()
  try{$r=Invoke-WebRequest "$($BaseUrl.TrimEnd('/'))/health" -UseBasicParsing -TimeoutSec 30;$code=[int]$r.StatusCode}
  catch{$code=0;$msg=$_.Exception.Message;if($_.Exception.Response){try{$code=[int]$_.Exception.Response.StatusCode}catch{}};if($_.ErrorDetails.Message){$msg=$_.ErrorDetails.Message};$errs += [pscustomobject]@{Request=$i;StatusCode=$code;Error=$msg}}
  $sw.Stop();$times+=$sw.ElapsedMilliseconds;$codes+=$code
}
$s= @($times|Sort-Object);$idx=[math]::Max(0,[math]::Ceiling($s.Count*.95)-1);$ok=@($codes|Where-Object{$_ -ge 200 -and $_ -lt 300}).Count
$o=[pscustomobject]@{Endpoint="/health";Requests=$Requests;Success=$ok;Failures=($Requests-$ok);MinMs=($times|Measure-Object -Minimum).Minimum;AverageMs=[math]::Round(($times|Measure-Object -Average).Average,2);P95Ms=$s[$idx];MaxMs=($times|Measure-Object -Maximum).Maximum;StatusCodes=($codes -join ",")}
$o|Format-List
$o|Export-Csv (Join-Path $ResultsDir "8a_health_latency_$stamp.csv") -NoTypeInformation
if($errs.Count){$errs|Export-Csv (Join-Path $ResultsDir "8a_health_latency_errors_$stamp.csv") -NoTypeInformation}
if($ok -ne $Requests){throw "Health latency test had failures."}
