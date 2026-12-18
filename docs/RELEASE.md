# MCCTheaterViewer distribution

| Location | Contents |
|---|---|
| Source repository | Desktop host, runtime JavaScript/CSS/HTML, supported build scripts, required DLLs/licenses, asset archive/manifest, documentation and README images |
| GitHub Release downloads | `MCCTheaterViewer.Beta.exe` and `SHA256SUMS.txt` only |
| Local development workspace | Tests/fixtures, diagnostics, asset builders, native helper source, captures, reports, historical notes and extracted runtime assets |

`desktop/release.json` defines the source allowlist and the separate release download list. `.gitignore` keeps local development files out of new commits. Files already tracked must also be removed from the index; ignoring them alone does not prevent upload.

The source repository uses Git LFS only for `desktop/generated/assets.zip`. The EXE is a release download, not a source-repository file. Loose runtime JSON, images and audio are kept locally because the build already obtains these resources from the archive. README images in `docs/images/` are included explicitly in the source allowlist. Do not remove resources from the archive merely because their names contain `reference`, `coverage` or `diagnostic`: several are active runtime dependencies.

Before committing source changes:

```powershell
node desktop/tools/audit-release.cjs --staged
node desktop/tools/audit-project-parity.cjs --full
```

Validate an isolated checkout of the proposed files with hydrated LFS inputs and the documented build. Local tests can still run in the full development workspace, but they are intentionally absent from the source distribution.

For a release, first raise `ReleaseBuild` in `desktop/framework/MCCTheaterViewer.Framework.csproj` to the new build number and build. Then copy the validated EXE to `desktop/dist/MCCTheaterViewer.Beta.exe`, create `desktop/dist/SHA256SUMS.txt` with just the EXE checksum, and run `node desktop/tools/audit-release.cjs --release`. Upload exactly those two files under the tag `Build-NN` that the audit prints. Root `SHA256SUMS.txt` covers the repository asset archive and manifest separately. A Git push never creates a GitHub Release automatically.

## Automatic updates

At startup the viewer reads the latest GitHub release (`desktop/Updater.cs`) and compares its `Build-NN` tag with its own build number. If the release is newer it asks once, downloads `MCCTheaterViewer.Beta.exe` next to the running EXE, checks it against `SHA256SUMS.txt`, and swaps it in for the next start. The previous EXE is kept as `MCCTheaterViewer.Beta.exe.old` until the new build has started. **Check for updates** in the menu does the same on request.

- GitHub's latest release excludes drafts and pre-releases. Mark a release as a pre-release to keep it from being offered.
- The tag must be exactly `Build-NN`, and both files must keep their names.
- No update is found while the repository is private. Build-04 and earlier have no updater, so their users must download the next build themselves.
- The checksum detects a damaged download. It does not protect against someone who can publish releases; that would need a signed EXE.

End users need Windows x64, .NET Framework 4.8, WebView2, matching map files from their own MCC installation, and their own films. They do not need a source checkout or Git LFS to run the downloaded EXE. Private repository releases remain private.
