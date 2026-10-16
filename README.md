# MCC Theater Viewer — private build snapshot

This repository contains the source needed to compile the Windows beta shell, its verified embedded asset archive, the native physics helper source, and the ready-to-run EXE. The EXE is a single-file Windows x64 build. At runtime it uses .NET Framework 4.8 and the shared WebView2 Runtime, and it reads matching Halo 3 maps and films from the user's own MCC installation.

## Build the EXE

On Windows, install the .NET 9 SDK, the .NET Framework 4.8 targeting pack, and Node.js. The required Microsoft.Web.WebView2 1.0.3719.77 and Newtonsoft.Json 13.0.3 build libraries and their license notices are included under `desktop/deps`. From the repository root, run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File desktop/framework/build.ps1
```

The output is `desktop/framework/dist/MCCTheaterViewer.Beta.exe`. The build verifies the SHA-256 and size of `desktop/generated/assets.zip` against `assets-manifest.json`, checks its runtime dependencies, and embeds the archive and required libraries. `desktop/dist/MCCTheaterViewer.Beta.exe` is the prepared build and is included for direct use.

The archive is a snapshot of extracted, source-bound game assets and packaged runtime dependencies. This repository does not contain the raw game caches, local recordings, research files, or the full extraction pipeline needed to regenerate that archive after changing browser assets. The included source and archive are sufficient to recompile the desktop shell. The native physics helper's compiled runtime is already inside the verified archive; its source is included for review.

## GitHub publication

Create a **private** GitHub repository from this directory. Git LFS must be installed before adding or pushing files; `.gitattributes` tracks the EXE and asset archive through LFS. Do not publish the parent development repository: its existing history includes local research and test material. This snapshot has its own new history.
