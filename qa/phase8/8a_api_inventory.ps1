param([string]$BaseUrl="https://cueops-testing-production.up.railway.app",[string]$ResultsDir=(Join-Path $PSScriptRoot "results"))
$ErrorActionPreference="Stop"
New-Item -ItemType Directory -Force -Path $ResultsDir | Out-Null
$stamp=Get-Date -Format "yyyyMMdd_HHmmss"
$spec=Invoke-RestMethod "$($BaseUrl.TrimEnd('/'))/openapi.json" -TimeoutSec 60
$rows=foreach($pe in $spec.paths.PSObject.Properties){
  foreach($me in $pe.Value.PSObject.Properties){
    $m=$me.Name.ToUpperInvariant()
    if($m -in @("GET","POST","PUT","PATCH","DELETE","OPTIONS","HEAD")){
      $op=$me.Value
      [pscustomobject]@{Method=$m;Path=$pe.Name;OperationId=$op.operationId;Tags=($op.tags -join ";");Summary=$op.summary;Security=if($op.security){$op.security|ConvertTo-Json -Compress -Depth 8}elseif($spec.security){"Global security configured"}else{"Not declared"}}
    }
  }
}
$out=Join-Path $ResultsDir "8a_api_inventory_$stamp.csv"
$rows|Sort-Object Path,Method|Export-Csv $out -NoTypeInformation
Write-Host "API operations found: $($rows.Count). Saved: $out" -ForegroundColor Green
$rows|Group-Object Method|Select-Object Name,Count|Format-Table -AutoSize
