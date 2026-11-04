# Preview or remove reproducible MCCTheaterViewer output. Never remove captures/fixtures.
param([switch]$Apply)
$ErrorActionPreference = 'Stop'
$workspace = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$relativePaths = @('desktop/framework/obj', 'desktop/framework/App.generated.cs', 'desktop/generated/SharedTextures')
$targets = @()
foreach ($relative in $relativePaths) {
    $full = [IO.Path]::GetFullPath((Join-Path $workspace $relative))
    if (-not $full.StartsWith($workspace + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "Outside workspace: $relative" }
    if (-not (Test-Path -LiteralPath $full)) { continue }
    $resolved = (Resolve-Path -LiteralPath $full).Path
    if (-not $resolved.StartsWith($workspace + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "Resolved outside workspace: $relative" }
    $item = Get-Item -LiteralPath $resolved
    if ($item.LinkType) { throw "Refusing link: $relative" }
    $files = if ($item.PSIsContainer) { @(Get-ChildItem -LiteralPath $resolved -File -Recurse) } else { @($item) }
    $targets += [pscustomobject]@{Path=$resolved; Files=$files.Count; Bytes=($files | Measure-Object Length -Sum).Sum}
}
$targets | Format-Table -AutoSize
if (-not $Apply) { Write-Output 'Preview only. Add -Apply to remove these generated paths.'; return }
if (Get-Process dotnet,MSBuild,MCCTheaterViewer.Beta -ErrorAction SilentlyContinue) { throw 'Close viewer/build processes before cleanup.' }
foreach ($target in $targets) { Remove-Item -LiteralPath $target.Path -Recurse -Force }
Write-Output 'Generated output removed; packaged inputs, distribution, fixtures and evidence preserved.'
