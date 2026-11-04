# Halo 3 shield collapse source audits

These 76 JSON files record the decoded `NewDamageInfo[0].ShieldDepletedEffect`
chain for the installed Halo 3 MCC maps: 27 multiplayer Spartan models, 11
campaign Spartan models, and 38 Elite or Dervish models. They contain the
map-local effect and particle tag IDs, effect event timing, emitter and
particle property function bytes, shader options, and the SHA-256 hashes of
source bitmap pixels. `REMOVED_riverworld.json` identifies `riverworld.map`
inside the map header.

`../build-shield-collapse-pulses.cjs` reads these decoded records and emits
the Vertical energy-pulse layers in the 38 map profiles. It validates the
bitmap hashes against the extracted PNG files. The ring model vertex stream
is separately captured in `../../web/slice/assets/shield-collapse-ring-geometry.json`.
The ring's velocity-based orientation and camera effects remain unsupported.
