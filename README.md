# MCCTheaterViewer

Windows desktop beta for exploring Halo 3 Theater recordings from Halo: The Master Chief Collection. Open a local `.mov` film to inspect movement and match events in 2D tactical, 3D orbit, first-person, third-person, or Freecam views. Timeline, heatmaps, and scoreboard controls help explore the match. Freecam uses WASD, Q/E or Page Up/Page Down for height, Shift for speed, drag to look, and the scroll wheel to move forward or back.

Run `desktop/dist/MCCTheaterViewer.Beta.exe` on Windows x64 with .NET Framework 4.8 and the WebView2 Runtime. Matching map files from a local MCC installation supply game assets. Git LFS supplies the EXE and packaged asset archive.

**Dolly cam:** Open **Dolly cam** in the replay toolbar to enter Freecam. At each desired film time, move/rotate the camera and choose **Set keyframe**. Select an existing keyframe to jump to its pose, edit position/rotation/time, then **Update selected**. Checkboxes disable individual points without losing them; delete has undo. **Play path** follows the film clock and stops at the last enabled point; scrubbing and the regular playback controls also follow an enabled path. Moving the camera pauses path control for editing. Turn off **Enable dolly** to release the camera without deleting the path. **Show 3D path** displays the route over the scene and a live overview with camera direction. Paths save locally per film/map. Smooth uses centripetal position curves and continuous look-direction curves, preserving keyframe film times without stopping rotation at every key. Paths interpolate freely through world space, so place enough points to avoid walls; Linear uses straight segments.

Playback and rendering include reconstructed behavior. Asset coverage and passing regression tests do not establish frame-accurate MCC parity. The [development guide](docs/DEVELOPMENT.md) records current checks and remaining limitations. The [Halo 3 interaction inventory](docs/halo3-interactions/README.md) distinguishes source evidence from verified playback.

**Record camera movement:** In Dolly cam, set **Keyframe interval · seconds** (default/minimum 0.25; use larger values such as 1 or 2 for wider spacing), then choose **Record movement** and fly/rotate the freecam while the film plays. **Stop recording** saves editable position/rotation keyframes at the chosen interval (200 total keys per path), including the final pose even between intervals. Film pauses also pause capture. Seeking, leaving Freecam, or closing the editor ends the take. Only overlapping keyframes are replaced; **Undo recording** restores the previous path until the next path edit or recording. **Delete all keyframes** stops recording/playback and clears all enabled and disabled points from the saved path, restarting key numbering at K1. **Undo clear** restores them until the next path edit or recording.

## Development and distribution

- [Development, build commands and limitations](docs/DEVELOPMENT.md)
- [What goes to GitHub, release downloads and local-only files](docs/RELEASE.md)
- [Regression and integration tests](desktop/tests/README.md)
- [Asset builders and package tools](desktop/tools/README.md)
- [Live playback diagnostics](desktop/diagnostics/README.md)

`desktop/web` and the C# host are the runtime source. `desktop/tests` holds tests and portable fixtures. `desktop/tools/fixtures` holds local builder inputs and native captures; these are kept locally and excluded from GitHub. `desktop/generated/assets.zip` and its manifest are required repository build inputs, even though the directory is named generated.

`desktop/release.json` declares the exact GitHub Release downloads. Pushing a commit does not upload ignored local files or create a GitHub Release.

```powershell
node desktop/tests/run.cjs
node desktop/tools/audit-project-parity.cjs --full
node desktop/tools/audit-release.cjs
```

The default tests do not launch the viewer. Git LFS inputs must be present. Animation playback is integrated into MCCTheaterViewer; there is no separate supported animation executable. Native-state tools are developer comparisons, not a second viewer or recording feature.
