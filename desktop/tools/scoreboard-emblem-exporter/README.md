# Recorded scoreboard emblems

The scoreboard selects foreground, background, flags and three colors from the
film's six appearance fields (bit widths `7/7/3/6/6/6`). `native-scoreboard.js`
samples these fields at the replay cursor, including when seeking backwards.
MCC account profiles and carnage reports do not override the recorded values.

This exporter reads the installed Halo 3 MCC maps, without modifying them:

- `ui\halox\start_menu\panes\common\start_menu_emblems_ui`: the native UI
  foreground/background masks, 80 submaps of 64x64 pixels.
- `globals\globals` (`matg`), `PlayerColors`: the 30 native RGB palette entries.
- `rasterizer\shaders\player_emblem_screen` (`pixl`): the compiled PC shader's
  SHA-256, to detect source changes when refreshing assets.

The output index retains each map's SHA-256 and tag indices, deduplicating
identical atlas/palette/shader profiles. No tag_test assets are used.

```powershell
dotnet build desktop/tools/scoreboard-emblem-exporter -c Release -p:VendorDir=<packaged-extractor-directory>
dotnet desktop/tools/scoreboard-emblem-exporter/bin/Release/net9.0-windows/ScoreboardEmblemExporter.dll <mcc-halo3-maps> desktop/web/slice/assets
node desktop/tests/test-recorded-scoreboard-emblems.mjs
```

Native reference: installed `halo3.dll` SHA-256
`b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63`.
At `0x18033059C`, the recorded emblem renderer binds byte 1 (background) to
texture 0, byte 0 (foreground) to texture 1, and selects shader 63.
`0x1803AE464` reads palette indices from bytes 5, 3, 4 into background, icon1,
icon2 respectively. Their `.w` values are `!(flags & 1)`, `flags & 2`, and
`flags & 4`. Colors are uploaded directly as the map's float RGB values.

The extracted PC shader confirms foreground G = primary, foreground R =
secondary, background B = coverage. Flag 1 hides secondary; flag 2 inverts
both foreground masks; flag 4 inverts the background mask. It divides RGB by
coverage and caps alpha by vertex alpha. The UI's sRGB target encodes the
linear RGB output. Canvas blending of partial alpha retains the scoreboard's
existing display-space blending limitation; this fix restores recorded content.

The verified PC shader SHA-256 is
`ed0a54f6894eb6f623ecdfcf7fb51b77d3c6489c6b24a265c81437ac5fbaaec2`;
all 38 installed maps share this shader, atlas, and palette. The regression test
rejects a different shader until its composition has been reviewed.
