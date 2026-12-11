# Building MCCTheaterViewer

The repository contains the desktop host, editable browser runtime sources, embedded dependencies and the frozen asset archive needed for an ordinary viewer build.

Install Node.js, the .NET 9 SDK, .NET Framework 4.8 reference assemblies and Git LFS. On Windows, run from the repository root:

```powershell
git lfs pull
node desktop/tools/audit-release.cjs
node desktop/tools/audit-project-parity.cjs --full
powershell -NoProfile -ExecutionPolicy Bypass -File desktop/framework/build.ps1
```

The result is `desktop/framework/dist/MCCTheaterViewer.Beta.exe`. The build can use an installed .NET Framework targeting pack, a cached net48 reference-assemblies package, or `-ReferenceAssembliesRoot` containing `.NETFramework/v4.8`.

`desktop/*.cs` and `desktop/framework` build the host. `desktop/web` contains editable runtime JavaScript, HTML and CSS. `desktop/generated/assets.zip` contains the packaged renderer, native helpers and generated runtime resources; the manifest pins their identities. Do not delete it or substitute a Git LFS pointer for its contents.

The build embeds the frozen archive, not automatic working-tree web edits. The package audit reports differences. Three existing differences remain under review: `decoder-worker.js`, `slice/equipment-particles.js` and `slice/weapon-marker-world.js`. The decoder also uses packaging transformations. Asset generation, source packaging and helper rebuilds remain local development workflows and are not prerequisites for this build.

An ordinary build validates every packaged payload, required page/module dependencies and selected runtime integrations. It does not prove frame-accurate playback or validate rebuilding the native helpers from external game/vendor inputs.

See [repository and release contents](RELEASE.md) for the publication boundary.

## Playback status contract

The viewer exposes `window.HaloPlaybackStatus.snapshot` and `.history` with schema
`halo-playback-status/v1`. Both are read-only, immutable observations. They do not
advance time, start preparation, enable controls, or change replay state. The
timeline's primary status message comes from the same snapshot.

- `lifecycle`: opening, ready, or disposed. A fatal error is reported separately.
- `transport.intent`: the existing play flag, including pauses issued by the app.
  It does not preserve a user's earlier intent across an automatic pause.
- `transport.state`: opening, paused, running, held, ended, error, or disposed.
  Running means the existing guards permit advancement, not that a new frame has
  finished. `blocked` is the existing renderer/preparation guard; `blockers` also
  includes document visibility, recovery, startup, fatal errors, and zero speed.
- `presentation`: detailed view, fallback map, ordinary map, or none; current,
  retained, behind, unknown, or unavailable frame evidence. Requested and
  presented clocks are separate. A retained frame can belong to a previous view.
- `preparation`: the observed body-preparation job or parent-scene load, with
  available progress and whether the job is nonblocking. Other rendering waits
  are identified by `viewReason`. Idle does not mean every optional asset exists.
- `identity`: film/map hashes, seek epoch, and scene URL/revision when available.
  `requestedOrder: null` represents the unrestricted `Infinity` order once a
  replay is ready; it is also null when no replay request exists yet.
- `recovery`, `error`, and `viewError`: graphics recovery, fatal playback failure,
  and detailed-view failure respectively. An optional failure is not promoted to
  a fatal playback error. Audio retains its own status and controls.

Unknown values are null. The API is installed before replay loading. Observations
refresh after parent animation frames, on visibility/recovery callbacks, on fatal
errors, and on page exit; `observedAt` is a page-relative `performance.now()` time.
Reading the API has no side effects and does not refresh it. Agents should check
freshness and the appropriate dimension rather than treating `ready` as proof of
a current detailed frame. The API is page-local and resets on navigation.

History retains the last 64 meaningful transitions, with a monotonically
increasing sequence. Clock advancement and progress counts update the snapshot
without filling history. Seek epochs and source revisions do create entries.

| Trigger | Existing behavior preserved | Status observation |
| --- | --- | --- |
| Play/pause/end | Existing transport and button handlers | Play flag, transport state, requested clock |
| Seek or ordered step | Existing clock/order changes and invalidations | New request identity; previous presentation remains distinguishable |
| Background preparation | Playback may continue | Running plus nonblocking preparation |
| Blocking preparation | Existing transport gate holds time | Held with an available reason, or unknown |
| Camera/player switch | Existing camera ownership and frame retention | Actual visible frame and pending view reason |
| Source replacement/failure | Existing renderer fallback policy | Source revision, view error, actual fallback visibility |
| Hidden document | Existing handlers pause/reset audio and transport | Paused intent plus document-hidden blocker |
| Graphics loss | Existing recovery captures, pauses, and may reload | Recovery takes message priority; no current frame claimed |

## Playback commands contract

`playback-commands.mjs` owns mutations of the requested clock, record order and
play flag. Buttons, shortcuts, timeline scrubbing, analysis panels and dolly
controls share these commands through the app adapter. Elapsed-time sampling and
renderer readiness guards remain in their existing owners.

After replay initialization, `window.HaloPlaybackCommands` exposes the frozen,
page-local `halo-playback-commands/v1` API: `play()`, `pause()`, `toggle()`,
`seek(clock, {order, preservePlaying})`, `previous()`, `next()` and `start()`.
Use it alongside `HaloPlaybackStatus`; commands are synchronous requests, not
promises that rendering or preparation has finished. Check a fresh status
observation for the resulting request and presentation. These commands do not
bypass readiness guards or enable audio.

- Seek ignores nonfinite clocks, clamps to the film bounds, defaults to
  unrestricted order (`Infinity`), and pauses unless `preservePlaying` is true.
  Scrubbing and analysis navigation preserve the existing play flag.
- Seek ends dolly recording before invalidation; then it resets navigation and
  the enabled frame-pipeline epoch, pauses when requested, invalidates audio,
  resets the transport, commits clock/order, and updates dolly/camera/UI state.
  This order deliberately retains the original cleanup behavior.
- Previous/next pause on the exact neighboring record, including records that
  share a timestamp. Start seeks to the first recorded player sample.
- Play is idempotent. At film end it returns to the recorded start without seek
  hooks, as before. Repeated pause still resets transport and stops audio.
- Ordinary transport advancement, initial placement, first-person start
  alignment and recovery use internal controller methods. Recovery restores
  play intent without invoking Play or restarting at film end.
