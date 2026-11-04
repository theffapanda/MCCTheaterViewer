# MCCTheaterViewer diagnostics

These tools are maintained source, but are not part of the packaged application or the default test run. They require explicit invocation and the appropriate local inputs. Performance results apply only to the measured package, film, map, camera and machine state.

| Tool | Purpose |
|---|---|
| `playback-matrix.mjs` | Live playback, pacing, transitions, GL state and controlled diagnostic comparisons; see header commands |
| `cdp-profile.mjs`, `memory-profile.mjs` | CPU/allocation and memory profiling of a running viewer |
| `architecture-cdp.mjs` | Installs architecture instrumentation in the viewer |
| `architecture-ablation.cjs`, `bottleneck-probe.cjs` | Diagnostic helpers with offline self-checks |
| `gl-instruments.cjs`, `map-grouping.cjs` | GL recording and grouping comparison helpers used by the playback driver |
| `process-qos.ps1` | Explicit process scheduling observation/change for diagnostics |
| `film-harness.cjs` | Packaged film decoder harness using installed maps and local reference films |
| `compare-native-curves.cjs`, `compare-particle-shaders.mjs` | Compare current behavior with an explicitly supplied pre-change source file |

The comparison tools require a reference path; historical baselines are retained locally under `.local-smoke/runtime-material-palette/reference`. Profilers share the viewer's debugging port and should not run concurrently. Forced garbage collection and instrumentation change timings; they are not pacing acceptance runs.

The playback driver uses local films under `desktop/tools/fixtures/fidelity-compare/reference-films`. It does not download maps or recordings. Generated profiles, reports and viewer data belong under `.local-smoke`. This directory and its helpers use descriptive filenames; old task/workstream letter prefixes are no longer entry points.
