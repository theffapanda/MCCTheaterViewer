# Portable MCCTheaterViewer regression inputs

These eight frozen inputs are part of the repository and are needed by portable tests. `manifest.json` records byte lengths, SHA-256 hashes and provenance. `audit-release.cjs` verifies them.

The audio, airborne, grounding, sword and contrail inputs retain their original bytes. `material-uniform-scene.json.gz` is a lossless gzip copy of the Icebox scene used by the material uniform test; it removes that test's dependency on the larger local extraction folder. The test still accepts an explicit uncompressed `--scene` file.

These are test inputs, not additional end-user downloads. Reference films, screenshots, map exports, scratch reports and vendor binaries stay in local storage. See [release contents](../../../docs/RELEASE.md).
