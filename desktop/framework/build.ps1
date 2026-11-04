param([string]$ReferenceAssembliesRoot)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
$snapshotRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'obj/asset-snapshots'))
$snapshotDirectory = Join-Path $snapshotRoot ([Guid]::NewGuid().ToString('N'))
try {
    # Prefer the installed targeting pack. Machines that already restored the
    # official reference-assemblies NuGet package can build without installing an SDK.
    $installedPack = Join-Path ${env:ProgramFiles(x86)} 'Reference Assemblies/Microsoft/Framework/.NETFramework/v4.8'
    if (-not $ReferenceAssembliesRoot -and -not (Test-Path -LiteralPath $installedPack)) {
        $packageCache = if ($env:NUGET_PACKAGES) { $env:NUGET_PACKAGES } else { Join-Path $env:USERPROFILE '.nuget/packages' }
        $referencePackage = Join-Path $packageCache 'microsoft.netframework.referenceassemblies.net48'
        $cachedPack = Get-ChildItem -LiteralPath $referencePackage -Directory -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'build/.NETFramework/v4.8/mscorlib.dll') } | Select-Object -First 1
        if ($cachedPack) { $ReferenceAssembliesRoot = Join-Path $cachedPack.FullName 'build' }
    }
    $buildArguments = @('build', 'MCCTheaterViewer.Framework.csproj', '-c', 'Release', '-o', 'dist', '--nologo')
    $buildArguments += "-p:AssetSnapshotDirectory=$($snapshotDirectory.Replace('\', '/'))/"
    if ($ReferenceAssembliesRoot) {
        $ReferenceAssembliesRoot = (Resolve-Path -LiteralPath $ReferenceAssembliesRoot).Path
        if (-not (Test-Path -LiteralPath (Join-Path $ReferenceAssembliesRoot '.NETFramework/v4.8/mscorlib.dll'))) {
            throw 'ReferenceAssembliesRoot must contain .NETFramework/v4.8/mscorlib.dll.'
        }
        $buildArguments += "-p:TargetFrameworkRootPath=$ReferenceAssembliesRoot"
    }
    node prepare.cjs
    if ($LASTEXITCODE -ne 0) { throw 'Source preparation failed.' }
    dotnet @buildArguments
    if ($LASTEXITCODE -ne 0) { throw 'Framework build failed.' }
    # Build folders can inherit a low-integrity label from an automated build.
    # The desktop viewer needs normal access to its existing runtime/cache.
    & icacls.exe (Join-Path $PSScriptRoot 'dist/MCCTheaterViewer.Beta.exe') /setintegritylevel M
    if ($LASTEXITCODE -ne 0) { throw 'Could not set normal desktop execution level on the viewer.' }
    Get-Item dist/MCCTheaterViewer.Beta.exe | Select-Object FullName,Length
} finally {
    try {
        # Only this invocation's immutable snapshot; never another concurrent build's.
        $resolvedSnapshot = [IO.Path]::GetFullPath($snapshotDirectory)
        if (-not $resolvedSnapshot.StartsWith($snapshotRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Snapshot path escaped its build directory.' }
        if (Test-Path -LiteralPath $resolvedSnapshot) { Remove-Item -LiteralPath $resolvedSnapshot -Recurse -Force }
    } finally { Pop-Location }
}
