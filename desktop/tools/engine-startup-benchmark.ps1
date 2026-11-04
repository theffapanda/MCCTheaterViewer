param(
    [Parameter(Mandatory=$true)][string]$Exe,
    [Parameter(Mandatory=$true)][string]$Film,
    [Parameter(Mandatory=$true)][string]$DataDir,
    [Parameter(Mandatory=$true)][string]$Report
)
$ErrorActionPreference='Stop'
$exePath=(Resolve-Path -LiteralPath $Exe).Path
$filmPath=(Resolve-Path -LiteralPath $Film).Path
$dataPath=[IO.Path]::GetFullPath($DataDir)
$reportPath=[IO.Path]::GetFullPath($Report)
if(Test-Path -LiteralPath $reportPath){throw 'Use a new report path to preserve measurements.'}
New-Item -ItemType Directory -Force ([IO.Path]::GetDirectoryName($reportPath)) | Out-Null
$scriptPath=Join-Path $PSScriptRoot 'engine-startup-smoke.js'
$launchArgs=@('--require-current-scene','--data-dir',('"'+$dataPath+'"'),'--focused-smoke-report',('"'+$reportPath+'"'),
    '--film',('"'+$filmPath+'"'),'--follow-smoke-script',('"'+$scriptPath+'"'),
    '--startup-diagnostics',('"'+[IO.Path]::ChangeExtension($reportPath,'.startup.jsonl')+'"'))
$process=Start-Process -FilePath $exePath -ArgumentList $launchArgs -WindowStyle Hidden -PassThru
if(-not $process.WaitForExit(360000)){throw "Startup benchmark exceeded six minutes (PID $($process.Id))."}
$result=Get-Content -LiteralPath $reportPath -Raw | ConvertFrom-Json
if(-not $result.ok){throw ('Startup benchmark failed: '+($result|ConvertTo-Json -Depth 4 -Compress))}
$summary=[ordered]@{exe=$exePath;sha256=(Get-FileHash -LiteralPath $exePath -Algorithm SHA256).Hash.ToLowerInvariant();film=$filmPath;report=$reportPath;
    firstSceneMs=$result.followCamera.firstSceneMs;firstUsableMs=$result.followCamera.firstUsableMs;
    preparedDeaths=$result.followCamera.preparation.total;nameplateVisible=$result.followCamera.nameplateVisible;
    queryResources=$result.followCamera.lighting.objects.queryResources;
    authoredLightingMs=$result.followCamera.initialPreparation.timings.authoredPlaybackMs}
$summary|ConvertTo-Json|Set-Content -LiteralPath ([IO.Path]::ChangeExtension($reportPath,'.summary.json')) -Encoding UTF8
$summary|ConvertTo-Json
