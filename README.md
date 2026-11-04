# MCCTheaterViewer

Windows desktop beta for exploring Halo 3 Theater recordings from Halo: The Master Chief Collection. Open a local `.mov` film to inspect movement and match events in 2D tactical, 3D orbit, first-person, third-person or Freecam views. Timeline, heatmaps, scoreboard and Dolly cam controls help explore a match.

Download the EXE from [GitHub Releases](https://github.com/theffapanda/MCCTheaterViewer/releases). It includes the packaged runtime resources. Requires Windows x64, .NET Framework 4.8, the Microsoft Edge WebView2 Runtime, matching map files from your local MCC installation, and your own films.

Freecam uses WASD, Q/E or Page Up/Page Down for height, Shift for speed, drag to look, and the scroll wheel to move forward or back. Dolly cam lets you set keyframes or record camera movement, then play the saved camera path with the film.

Playback includes reconstructed behavior and is not guaranteed to reproduce MCC frame for frame.

## Source and builds

This repository contains the minimal app source and inputs needed for a desktop build. Git LFS supplies `desktop/generated/assets.zip`. Tests, diagnostics, asset builders, captures and duplicate extracted resources remain in the local development workspace. They are not required for a source checkout build or the EXE download.

- [Build instructions and package limitations](docs/DEVELOPMENT.md)
- [Source, release downloads and local-only files](docs/RELEASE.md)
