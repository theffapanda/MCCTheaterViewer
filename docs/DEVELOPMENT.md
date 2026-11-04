# Developing MCCTheaterViewer

Run commands from the repository root. The desktop application uses WPF and WebView2; the replay renderer is JavaScript. Reconstructed playback is not a frame-accurate reproduction of MCC.

## Source layout

| Path | Purpose |
|---|---|
| `desktop/*.cs` | Application host, library, caches, native bridges |
| `desktop/framework` | Supported desktop build entry point |
| `desktop/web` | Editable runtime code and assets |
| `desktop/generated/assets.zip` and manifest | Required packaged dependencies and asset identities |
| `desktop/tools` | Asset builders, packaging, audits |
| `desktop/tests` | Regression and integration checks; portable fixtures |
| `desktop/diagnostics` | Live playback/profiling and source comparison tools |
| `desktop/native-physics`, `native-world-exporter`, `extractor-source` | Helper source |
| `desktop/native-state/tools` | Readers for comparing playback with native captures |

See [repository and release contents](RELEASE.md) before adding large files or publishing.

## Checks

```powershell
node desktop/tests/run.cjs
node desktop/tests/run.cjs --list
node desktop/tools/audit-project-parity.cjs --full
node desktop/tools/audit-release.cjs
```

The default suite needs Node, repository inputs and the LFS asset archive. It does not launch the viewer or require an installed game. `--gpu` adds the headless Edge rendering comparison. Browser, installed-game and native tests are catalogued separately in [the test guide](../desktop/tests/README.md); do not execute every `test-*` file indiscriminately.

The package audit checks payload hashes and literal page/module/worker dependencies. `--strict` also rejects source/package differences. A successful audit does not prove native visual parity. The decoder has a packaging patch pipeline; source and packaged bytes can intentionally differ. Publish reviewed assets explicitly.

## Build and package

Install Node.js, the .NET 9 SDK, .NET Framework 4.8 reference assemblies, and Git LFS. The build can also use an already cached official net48 reference-assemblies package, or `-ReferenceAssembliesRoot` containing `.NETFramework/v4.8`.

```powershell
git lfs pull
node desktop/tools/update-web-assets.cjs slice/example.js
powershell -NoProfile -ExecutionPolicy Bypass -File desktop/framework/build.ps1
```

Replace `slice/example.js` with reviewed asset names. Omitting asset names updates the full catalog and requires additional native exporter output. `--retire-only` removes explicitly retired entries while preserving other packaged bytes. Never discard the archive: some runtime modules, helpers and resources exist only there.

After validation, copy `desktop/framework/dist/MCCTheaterViewer.Beta.exe` to `desktop/dist/MCCTheaterViewer.Beta.exe`. Refresh both SHA256SUMS files and verify the embedded package. The framework output is local-only; the standard distribution is the published build.

Ordinary viewer builds use the packaged helpers. Rebuilding extractors/builders separately can require MCC/H3EK maps, TagTool, Reclaimer source, and native libraries. These are distinct prerequisites. The current extractor project references external source/audio directories that are not supplied by this repository; do not treat an ordinary viewer build as validation of an extractor rebuild.

## Local storage and maintenance

`desktop/tools/fixtures` holds local builder exports and native/reference films. Keep those needed by the tools you run. `desktop/tests/fixtures` holds the portable regression inputs intended for GitHub. Neither a fixture's age nor its absence from the default runner proves it is unused.

`.local-smoke` is ignored. It contains generated stages and caches, but also unique captures, saved settings, source baselines and recovery archives. Use `desktop/tools/clean-local.ps1` to preview the narrowly defined generated-output cleanup; add `-Apply` to delete that output while builds/viewers are closed. It does not delete captures or saved browser data.

Historical investigation documents and retired fixture evidence were consolidated into the local recovery archive `.local-smoke/cleanup-20261104/retired-evidence.zip`. They are not current instructions or part of a release. Current limitations are below and in the [interaction inventory](halo3-interactions/README.md).

## Limitations and compatibility

- Playback timing, some physics/effects and native input reconstruction remain approximations. Native captures cover a narrow set of films/maps; broad asset coverage is not all-film parity.
- Performance profiles and headless fixture comparisons establish only the measured scenario. Compare identical film, map, package, camera and machine conditions.
- The archive and loose sources can differ. Review audit output before packaging, and avoid overwriting other unshipped changes.
- The application is MCCTheaterViewer. `HaloPrototype`, `--prototype`, `Halo*` JavaScript APIs, archive paths, helper executable names and capture schemas are existing compatibility interfaces, not separate products. Changing them requires migration across the host, package and diagnostics.
- Native capture readers retain provenance references to MCC Theater Capture. Third-party dependencies and algorithm attribution (including the dolly interpolation reference) are retained where relevant; they are not application branding.
