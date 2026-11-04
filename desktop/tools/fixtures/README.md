# Local MCCTheaterViewer builder and capture inputs

This directory is retained locally and ignored by Git, except for this guide. It contains extracted game data, reference films, native comparisons and inputs for asset builders. It is not part of the downloadable viewer.

Keep active families such as `tag-survey`, `spartan-all-maps`, `elite-*`, `campaign-elite-audit`, `missile-pod`, `vehicle-*-audit`, `plasma-pistol-audit`, `fidelity-compare`, `fidelity-source`, `fs29` and `ragdoll-physics`. Builders and integration checks reference these paths. Their absence on a new checkout means the corresponding tool needs its local input; it is not a passing/skipped parity result.

The local `MANIFEST.json` records historical provenance. Entries marked `historical:` name a former consumer and are not current ownership claims. Seven orphaned fixture families were removed during cleanup; their unique evidence is preserved in the ignored local recovery archive.

Portable regression inputs have moved to [desktop/tests/fixtures](../../tests/fixtures/README.md). Their content hashes are maintained there, and the default suite no longer depends on this local directory. Never bulk-delete local inputs just because they are ignored.
