# Builds native-audio-reference.exe (VS 2022 x64) into -OutDir and, with -Run, writes
# desktop/tests/fixtures/native-audio-reference.json from MCC's xaudio2_9redist.dll.
# MCC is never launched; the DLL is only loaded into this tool's process.
param(
  [string]$OutDir = (Join-Path $env:TEMP 'native-audio-reference'),
  [string]$XAudio2 = 'C:\Program Files (x86)\Steam\steamapps\common\Halo The Master Chief Collection\MCC\Binaries\Win64\xaudio2_9redist.dll',
  [string]$ReverbCases = '',
  [switch]$Run
)
$ErrorActionPreference = 'Stop'
$expected = '5F39B8E97A8736624A074A49C37A8F3DEE28E4661EB42721FB117E97D765545C'
$actual = (Get-FileHash -LiteralPath $XAudio2 -Algorithm SHA256).Hash
if ($actual -ne $expected) { throw "xaudio2_9redist.dll sha256 $actual is not the traced build $expected" }
New-Item -ItemType Directory -Force $OutDir | Out-Null
$vcvars = 'C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat'
$src = Join-Path $PSScriptRoot 'native-audio-reference.cpp'
$exe = Join-Path $OutDir 'native-audio-reference.exe'
$ErrorActionPreference = 'Continue'
cmd /c "`"$vcvars`" >nul 2>nul && cl /nologo /O2 /EHsc /std:c++17 /fp:precise /Fo`"$OutDir\\`" /Fe`"$exe`" `"$src`" ole32.lib 2>&1"
if ($LASTEXITCODE -ne 0) { throw 'build failed' }
$ErrorActionPreference = 'Stop'
if ($Run) {
  $out = Join-Path $PSScriptRoot '..\..\tests\fixtures\native-audio-reference.json'
  $args = @($XAudio2, $out)
  if ($ReverbCases) { $args += $ReverbCases }
  & $exe @args
  if ($LASTEXITCODE -ne 0) { throw "native-audio-reference exited $LASTEXITCODE" }
  Write-Output "wrote $out"
}
