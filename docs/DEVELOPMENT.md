# Building MCCTheaterViewer

The repository contains the desktop host, editable browser runtime sources, embedded dependencies and the frozen asset archive needed for an ordinary viewer build.

Install Node.js, the .NET 9 SDK, .NET Framework 4.8 reference assemblies and Git LFS. On Windows, run from the repository root:

```powershell
git lfs pull
node desktop/tools/audit-release.cjs
node desktop/tools/audit-project-parity.cjs --full
powershell -NoProfile -ExecutionPolicy Bypass -File desktop/framework/build.ps1
```

The result is `desktop/framework/dist/MCCTheaterViewer.Beta.exe`. The build can use an installed .NET Framework targeting pack, a cached net48 reference-assemblies package, or `-ReferenceAssembliesRoot` containing `.NETFramework/v4.8`.

`desktop/*.cs` and `desktop/framework` build the host. `desktop/web` contains editable runtime JavaScript, HTML and CSS. `desktop/generated/assets.zip` contains the packaged renderer, native helpers and generated runtime resources; the manifest pins their identities. Do not delete it or substitute a Git LFS pointer for its contents.

The build embeds the frozen archive, not automatic working-tree web edits. The package audit reports differences. Three existing differences remain under review: `decoder-worker.js`, `slice/equipment-particles.js` and `slice/weapon-marker-world.js`. The decoder also uses packaging transformations. Asset generation, source packaging, helper rebuilds and the full test suite remain local development workflows and are not prerequisites for this build.

An ordinary build validates every packaged payload, required page/module dependencies and selected runtime integrations. It does not prove frame-accurate playback or validate rebuilding the native helpers from external game/vendor inputs.

See [repository and release contents](RELEASE.md) for the publication boundary.
