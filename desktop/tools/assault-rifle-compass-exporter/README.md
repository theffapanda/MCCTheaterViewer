# Assault rifle compass

The first-person model already contains the compass quad (material 3 in
`2859.json`). Its bitmap has eight submaps, so the ordinary one-image material
export omitted it. The viewer now uses those original images with the map's
compiled frame function, cyan tint, intensity and additive alpha mask.

Reproduce the assets using the Reclaimer assemblies from the packaged extractor:

```powershell
dotnet build desktop/tools/assault-rifle-compass-exporter -c Release -p:VendorDir=<extractor-directory>
dotnet desktop/tools/assault-rifle-compass-exporter/bin/Release/net9.0-windows/CompassExporter.dll <halo3-maps-directory>/cyberdyne.map desktop/web/slice/assets
node desktop/tests/test-assault-rifle-compass.mjs
```

The exporter records bitmap hashes, the source map hash, and the compiled shader
and north direction for all 38 installed playable maps. It reads maps only.

Native reference: retail `halo3.dll` SHA-256
`b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63`.
Object input `compass` (string ID `0x202`), `0x180348811..0x1803488A4`, uses
`atan2(forward.x, forward.y) - scenario.north` (scenario offset `0x10`), wrapped
to a turn. Vertical directions with `abs(z) >= .995` return zero; zero angle
returns one. `0x180289D5D..0x180289DBB` applies the compiled frame mapping,
`fmodf` by the bitmap count, then `floorf`. The installed mapping is 9 to 0;
it must not be replaced with a generic eight-sector rounding formula.

The viewer supplies the selected recorded facing used to orient the first-person
rig. A native MCC frame comparison of the weapon object's animated transform
has not been performed. The desktop playback check covers changing headings,
seek restoration, the compass sampler, and the existing ammo display.
