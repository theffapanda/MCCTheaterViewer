# MCC Theater Viewer

MCC Theater Viewer is a Windows desktop beta for exploring Halo 3 Theater recordings from Halo: The Master Chief Collection. Open a local `.mov` film to inspect player movement and match events on its map. Switch between 2D tactical, 3D orbit, and experimental first-person views; use the timeline, heatmaps, and scoreboard to explore the match.

The viewer uses extracted game assets and matching map files from a local MCC installation. Some playback and rendering behavior is reconstructed and may differ from the game.

Run `desktop/dist/MCCTheaterViewer.Beta.exe` on Windows x64 with .NET Framework 4.8 and the WebView2 Runtime. Git LFS supplies the EXE and packaged asset archive.

## Rebuild the EXE

Install Node.js, the .NET 9 SDK, and the .NET Framework 4.8 targeting pack. Then run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File desktop/framework/build.ps1
```

The rebuilt EXE is `desktop/framework/dist/MCCTheaterViewer.Beta.exe`.
