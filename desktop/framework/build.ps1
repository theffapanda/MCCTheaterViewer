$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    node prepare.cjs
    if ($LASTEXITCODE -ne 0) { throw 'Source preparation failed.' }
    dotnet build MCCTheaterViewer.Framework.csproj -c Release -o dist --nologo
    if ($LASTEXITCODE -ne 0) { throw 'Framework build failed.' }
    Get-Item dist/MCCTheaterViewer.Beta.exe | Select-Object FullName,Length
} finally { Pop-Location }
