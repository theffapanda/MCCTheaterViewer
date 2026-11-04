# Death preparation performance, 28 October 2026

Native helpers now cache the decoded collision resource as a small binary file
beside the verified map assets. Each helper still verifies the original resource
SHA-256, constructs fresh native shapes and an isolated physics world, and runs
every original simulation tick and recorded correction. No physics state or
engine pointers enter the cache. The first load builds it; later deaths and app
sessions reuse it. A missing, corrupt, incompatible or unwritable cache falls back
to compiling the original source. Concurrent writers publish complete files by
atomic replacement. Construct's 39.6 MB JSON resource becomes a 3.15 MB cache.

The baseline profile measured 573 ms initialization plus 140 ms body setup and
simulation. Collision decoding accounted for 489 ms of initialization. The search
was bounded to four variants. Three captured Construct deaths, five repetitions
each, used fresh native processes and the same inputs. Digests exclude only raw
constraint memory dumps containing process addresses; every decoded body state,
contact count, activity flag, correction result, motor and relaxation value was
identical across runs and variants.

| Variant | Median initialization | Median total per death | Decision |
| --- | ---: | ---: | --- |
| Baseline | 573 ms | 713 ms | Reference |
| Binary collision cache | 235 ms | 390 ms | Keep |
| Cache + linear instance indexing | 237 ms | 391 ms | No gain; reverted |
| Cache + native delegate caching | 236 ms | 388 ms | Within noise; reverted |
| Cache + streamed source verification | 250 ms | 409 ms | Slower; reverted |

An independent confirmation of the baseline and cache variant measured 710 ms
versus 386 ms, a **46% reduction** (1.84x throughput for sequential complete
preparations). This is a warm collision-cache result; the first decode remains
necessary and measured about 25 ms more than the old route. Playback remains
nonblocking while bodies prepare. These tests do not claim fidelity beyond the
existing reconstruction or measure GPU presentation latency.

## Reproduce

Run from the repository root. Captures and benchmark outputs are local evidence
under `.local-smoke/death-speed`; the capture contains installed game inputs and
is intentionally not distributed. `capture.js` runs through the desktop focused
smoke harness and records transparent `native-world-*` exchanges for three
Construct deaths. The baseline helper was built before the source changes.

```powershell
dotnet build desktop/native-physics/NativePhysics.csproj -c Release
node desktop/tools/benchmark-native-corpse.cjs --capture .local-smoke/death-speed/capture.json --helper .local-smoke/death-speed/baseline-helper/NativePhysics.dll --world .local-smoke/seek-lazy/app-data/NativeWorldAssets/94e85e24d042453d42dcd015c691d29603e12af6eb78ba5aab1d9c2128b6e8bd --out .local-smoke/death-speed/baseline-confirm.json --compare .local-smoke/death-speed/baseline.json --repeats 3
node desktop/tools/benchmark-native-corpse.cjs --capture .local-smoke/death-speed/capture.json --helper desktop/native-physics/bin/Release/net9.0-windows/NativePhysics.dll --world .local-smoke/seek-lazy/app-data/NativeWorldAssets/94e85e24d042453d42dcd015c691d29603e12af6eb78ba5aab1d9c2128b6e8bd --out .local-smoke/death-speed/winner-confirm.json --compare .local-smoke/death-speed/baseline.json --repeats 3
dotnet build desktop/tests/native-collision-cache-test/NativeCollisionCache.Test.csproj -c Release
dotnet desktop/tests/native-collision-cache-test/bin/Release/net9.0-windows/NativeCollisionCache.Test.dll
```

Cache tests cover signed and unsigned binary fields, negative zero, MOPP data,
truncation, checksum/header/bounds corruption, trailing data, changed source
rejection, unwritable destinations and simultaneous writers. The existing native
contact regression also passed all six Construct surface/order/slip/TOI cases.

The packaged viewer smoke passed with cache hits in every native world. After
initial backend startup, the first two world opens fell from 605/617 ms to
279/265 ms. Whole-viewer readiness timing was not a controlled comparison:
background scheduling completed four deaths in the new capture versus three in
the baseline. The repeated fixed-input helper benchmark above is the performance
gate. A separate packaged seek regression deliberately withheld death preparation
through five forward/backward seeks: zero hidden frames, zero waits for corpse
detail, and all three bodies appeared while paused when preparation was released.
Evidence: `.local-smoke/death-speed/winner-app.json` and `winner-seek.json`.

Package native changes explicitly with `node desktop/tools/update-web-assets.cjs
--native-physics`, compact the archive, and rebuild the desktop host. The helper's
initialize response reports `startupMs` and `collisionResourceCacheHit` so future
captures can separate cache misses from simulation cost. Reverting the native
helper sources restores the original reader; leftover versioned caches are unused.
