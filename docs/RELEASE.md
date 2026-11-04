# MCCTheaterViewer repository and release contents

A Git push uploads committed Git objects and configured LFS objects. It does not publish every local file or automatically create a GitHub Release. `.gitignore` prevents accidental additions; it does not remove files already in the Git index.

| Class | Included | Purpose |
|---|---|---|
| GitHub repository | Desktop/web/helper source, maintained tools/tests, current docs, licenses, `desktop/tests/fixtures` | Development and portable regression checks |
| GitHub repository, Git LFS | `desktop/generated/assets.zip`, `desktop/dist/MCCTheaterViewer.Beta.exe` | Required build resources and standard packaged viewer |
| GitHub repository | Asset manifest, embedded WebView2/Newtonsoft dependencies, checksum files, `desktop/release.json` | Build and distribution verification |
| Local required when using relevant tools | `desktop/tools/fixtures`, native exporter `deps`, external vendor/game installs, captured films | Asset generation and native/installed-game comparisons |
| Local builder output | `desktop/web/slice/assets/vehicle-seats-coverage-*.json` | Recreated by the vehicle-seat builder for local clip-export diagnostics |
| Local generated | `bin`, `obj`, framework `dist`, `App.generated.cs`, texture caches, test stages | Recreated by builds/tests |
| Local retained evidence | `.local-smoke`, historical/recovery archives, private captures, saved browser profiles | Investigation and recovery; never release |

## GitHub Release downloads

The exact download list is declared in [`desktop/release.json`](../desktop/release.json):

- `desktop/dist/MCCTheaterViewer.Beta.exe`
- `desktop/dist/SHA256SUMS.txt`

The EXE embeds the runtime archive. End users need Windows x64, .NET Framework 4.8, WebView2, their local MCC map installation and their own films. They do not need the source tree, test fixtures, profiling scripts or historical reports to run it.

`SHA256SUMS.txt` also records repository package inputs for developers. Git LFS must be installed and hydrated before building or running the default tests. A GitHub source download without hydrated LFS objects is not a complete build environment.

`.gitattributes` preserves runtime source, asset manifest and portable fixture bytes. Do not apply automatic line-ending normalization to these paths: their exact hashes are checked against the packaged build and fixture manifests.

## Before pushing

```powershell
node desktop/tools/audit-release.cjs --staged
node desktop/tools/audit-project-parity.cjs --full
node desktop/tests/run.cjs
git diff --cached --stat
```

The release audit checks for ignored files already in the index, missing required repository inputs, LFS pointers in place of local binary inputs, stale staged LFS identities, and missing test fixture identities. Sparse/skip-worktree flags can otherwise hide a rebuilt binary from `git add` and `git status`. Its proposed GitHub file list includes visible untracked files for review; only committed files are actually pushed. `--json` prints that complete inventory.

Use `--staged` before committing: it rejects visible untracked files and tracked files with unstaged changes, so a successful working-tree check cannot conceal an incomplete index. For a checkout check, export the staged tree into an empty directory and run the default tests, full package audit and viewer build there. Only repository/LFS files should be present; local fixture and cache directories must not be copied into it.

When moving source or archiving historical files, stage both the old-path deletion and new-path addition. Keep local fixtures in place even though they are excluded from GitHub. Do not use a blanket `git clean -fdx`: ignored files include required local inputs and unique evidence.
