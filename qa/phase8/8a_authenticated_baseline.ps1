param([string]$BaseUrl="https://cueops-testing-production.up.railway.app",[int]$SamplesPerEndpoint=5,[string]$ResultsDir=(Join-Path $PSScriptRoot "results"))
$ErrorActionPreference="Stop"
if($SamplesPerEndpoint -lt 1){throw "SamplesPerEndpoint must be >= 1"}
New-Item -ItemType Directory -Force -Path $ResultsDir | Out-Null
$stamp=Get-Date -Format "yyyyMMdd_HHmmss";$base=$BaseUrl.TrimEnd('/')
$email=Read-Host "Club user email";$secure=Read-Host "Club user password" -AsSecureString
$bstr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try{
  $password=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  $body=@{email=$email.Trim();password=$password}|ConvertTo-Json
  $login=Invoke-RestMethod "$base/api/auth/club-login" -Method POST -ContentType "application/json" -Body $body -TimeoutSec 30
  $token=$login.access_token
  if([string]::IsNullOrWhiteSpace($token)){throw "Login response did not contain access_token"}
  $headers=@{Authorization="Bearer $token"}
  $paths=@("/api/auth/me","/api/club/me","/api/dashboard/stats","/api/dashboard/charts","/api/dashboard/recent","/api/tables","/api/sessions/active","/api/memberships","/api/ps5-bookings","/api/credit/overview","/api/reports")
  $results=foreach($path in $paths){
    try{Invoke-WebRequest "$base$path" -Headers $headers -UseBasicParsing -TimeoutSec 30|Out-Null}catch{}
    $times=@();$codes=@();$details=@()
    for($i=1;$i -le $SamplesPerEndpoint;$i++){
      $sw=[Diagnostics.Stopwatch]::StartNew()
      try{$r=Invoke-WebRequest "$base$path" -Headers $headers -UseBasicParsing -TimeoutSec 60;$code=[int]$r.StatusCode}
      catch{$code=0;$msg=$_.Exception.Message;if($_.Exception.Response){try{$code=[int]$_.Exception.Response.StatusCode}catch{}};if($_.ErrorDetails.Message){$msg=$_.ErrorDetails.Message};$details+=$msg}
      $sw.Stop();$times+=$sw.ElapsedMilliseconds;$codes+=$code
    }
    $sorted=@($times|Sort-Object);$idx=[math]::Max(0,[math]::Ceiling($sorted.Count*.95)-1);$ok=@($codes|Where-Object{$_ -ge 200 -and $_ -lt 300}).Count
    [pscustomobject]@{Endpoint=$path;Requests=$SamplesPerEndpoint;Success=$ok;Errors=($SamplesPerEndpoint-$ok);AvgMs=[math]::Round(($times|Measure-Object -Average).Average,2);P95Ms=$sorted[$idx];MinMs=($times|Measure-Object -Minimum).Minimum;MaxMs=($times|Measure-Object -Maximum).Maximum;StatusCodes=($codes -join ",");ErrorDetails=($details -join " | ")}
  }
  $results|Format-Table Endpoint,Requests,Success,Errors,AvgMs,P95Ms,MinMs,MaxMs -AutoSize
  $out=Join-Path $ResultsDir "8a_authenticated_baseline_$stamp.csv"
  $results|Export-Csv $out -NoTypeInformation
  Write-Host "Saved: $out" -ForegroundColor Green
  if(@($results|Where-Object{$_.Errors -gt 0}).Count){Write-Warning "Some requests failed. Review CSV."}
}finally{
  if($bstr -ne [IntPtr]::Zero){[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)}
  $password=$null;$token=$null;$headers=$null;$body=$null
}
