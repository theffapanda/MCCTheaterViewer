# MCCTheaterViewer

Windows desktop beta for exploring Halo 3 Theater recordings from Halo: The Master Chief Collection. Open a local `.mov` film to inspect movement and match events in 2D tactical, 3D orbit, first-person, third-person or Freecam views. Timeline, heatmaps, scoreboard and Stats tools help explore a match.

Download the EXE from [GitHub Releases](https://github.com/theffapanda/MCCTheaterViewer/releases). It includes the packaged runtime resources. Requires Windows x64, .NET Framework 4.8, the Microsoft Edge WebView2 Runtime, matching map files from your local MCC installation, and your own films.

At startup the viewer asks GitHub whether a newer release exists, and offers to install it. The request contains nothing about your films or your MCC account.

Freecam uses WASD, Q/E or Page Up/Page Down for height, Shift for speed, drag to look, and the scroll wheel to move forward or back.

Playback includes reconstructed behavior and is not guaranteed to reproduce MCC frame for frame.

CREDITS AND THANKS, your feedback helped me more than you know:
-Little Yui
-Mr J
-Merk
-Jacek
-Cheeto
-MrsPanda
and many more. 

## A look around the viewer

### Choose a map and recording

Browse your local film library by map, select a recording, then choose **Open in viewer**. You can also drop `.mov` files on the library: one opens, several are added to the list. The library also shows which map visuals are prepared locally.

![Recording library with Ghost Town selected and recordings for Edge, Heretic, Guardian and Construct](docs/images/recording-library.png)

### Inspect the match in 2D

Use **2D tactical** to see player positions across the map. Select a player to inspect their health, shields and match stats, or scrub the timeline to review a particular moment.

![Ghost Town in 2D tactical view with team positions, selected-player stats and the replay timeline](docs/images/tactical-view.png)

### Explore the map in 3D Orbit

Use **3D orbit** to inspect the map and player positions from above. Drag to orbit and scroll to zoom while reviewing the match timeline.

![Ghost Town in 3D Orbit with textured map geometry, player positions and selected-player stats](docs/images/orbit-view.png)

### Explore movement heatmaps

The player presence heatmap highlights where players spent time. Filter by player or team, choose a time window and adjust smoothing to explore movement through the map.

![Player presence heatmap for an entire Ghost Town match, with time-window, player and smoothing controls](docs/images/movement-heatmap.png)

### See any players First Person POV

Switch to **First Person**, start playback and click players in the roster to jump between their POVs as the match runs.

![Live first-person playback on Ghost Town switching from AuciiX to Rory the gr8 to Jflare02 through the player roster](docs/images/first-person-pov.gif)

### Watch every player at once with Multi-view

Choose **Multi-view** to show every player's first-person view in one grid while the match plays. Each tile has the player's own HUD, and team colours frame the tiles. Click a tile or press its number to focus that player, and press Esc to return to the grid.

![Multi-view grid on Ghost Town showing all eight players' first-person views with their HUDs during playback](docs/images/multi-view.gif)

### Explore the Stats tab

Open **Stats** to review score progression, recorded kills, damage and medals. Use the match overview, player comparison and encounter explorer to investigate the whole film or a selected interval.

![Stats tab showing the match overview, team score progression, recorded kills, damage, medals and review intervals](docs/images/stats.png)

## Source and builds

This repository contains the minimal app source and inputs needed for a desktop build. Git LFS supplies `desktop/generated/assets.zip`. Tests, diagnostics, asset builders, captures and duplicate extracted resources remain in the local development workspace. They are not required for a source checkout build or the EXE download.

- [Build instructions and package limitations](docs/DEVELOPMENT.md)
- [Source, release downloads and local-only files](docs/RELEASE.md)
