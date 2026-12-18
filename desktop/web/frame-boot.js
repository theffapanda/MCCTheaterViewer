/* Boot of the isolated 3D frame (frame.html; docs/threading-plan.md, Stage 1).
 *
 * This document is the "page" for slice/embed.html: embed-boot.js sets HaloHost = parent, and every
 * 3D-frame module reads HALO_REPLAY, HaloPlayback, the library globals and the host bridge through it.
 * So this script installs the bridge (library.js), decodes the film by id from the catalog with the
 * URLs rewritten to this origin, builds the replay services app.js builds (interaction assets, the
 * visible-vehicle timeline, scene-source device and weapon-state assets), stubs the page objects
 * animated-beta.js touches (presentation, transport, multi-view, replay audio, the hidden controls in
 * frame.html) and runs animated-beta.js unchanged. The replay page (animated-beta-client.js) sends a
 * controls message per tick; the latest one is applied with one update(), after which the frame's state
 * is posted back. Nothing here reads window.parent directly except to post messages. */
(async function () {
  'use strict';
  const $ = id => document.getElementById(id), stage = $('stage');
  const PAGE_ORIGIN = /^https:\/\/mcc-theater(-3d)?\.local$/;
  const parentWindow = window.parent !== window ? window.parent : null;
  let pageOrigin = null;
  try { const referrer = new URL(document.referrer).origin; if (PAGE_ORIGIN.test(referrer)) pageOrigin = referrer; } catch { /* no referrer */ }
  const sanitize = (value, depth = 0) => {
    if (value === null || typeof value !== 'object') return typeof value === 'function' || typeof value === 'symbol' ? undefined : value;
    if (depth > 40) return undefined;
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value;
    if (Array.isArray(value)) return value.map(v => sanitize(v, depth + 1) ?? null);
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return undefined;
    const out = {};
    for (const [k, v] of Object.entries(value)) { const s = sanitize(v, depth + 1); if (s !== undefined) out[k] = s; }
    return out;
  };
  const post = (message, transfer) => {
    if (!parentWindow || !pageOrigin) return;
    try { parentWindow.postMessage(message, pageOrigin, transfer); }
    catch (error) {
      // A DataCloneError names a value a module put in its state; keep the rest of the state flowing.
      timing.cloneFallbacks++;
      try { parentWindow.postMessage({...sanitize(message), cloneFallback: String(error?.message ?? error)}, pageOrigin); } catch { /* unreachable page */ }
    }
  };
  const reportError = (where, error) => { console.error(where, error); post({type: 'frame-error', where, message: String(error?.message ?? error), stack: error?.stack ?? null}); };
  window.addEventListener('error', e => post({type: 'frame-error', where: 'frame', message: String(e.message || e.error), stack: e.error?.stack ?? null}));
  window.addEventListener('unhandledrejection', e => post({type: 'frame-error', where: 'frame', message: String(e.reason?.message ?? e.reason), stack: e.reason?.stack ?? null}));
  const toFrameOrigin = url => { try { const u = new URL(url, location.href); if (PAGE_ORIGIN.test(u.origin)) { u.protocol = location.protocol; u.host = location.host; } return u.href; } catch { return url; } };
  const embedFrame = () => stage.querySelector('iframe.animated-beta-frame');
  const embedWindow = () => embedFrame()?.contentWindow ?? null;
  const embedApi = () => { try { return embedWindow()?.slicePreview ?? null; } catch { return null; } };
  const status = (stageName, extra = {}) => post({type: 'boot', stage: stageName, ...extra});
  // Controls and requests can arrive while the film decodes: keep the newest controls for the first
  // update and answer requests with "booting" until animated-beta.js is attached (booted).
  let booted = false, controls = null, latest = null, controlsAt = 0;
  // Loop accounting (window.HaloFrameBoot.timing): controls received vs applied, update() and state-post cost.
  const timing = {received: 0, applied: 0, updateMs: 0, stateMs: 0, maxUpdateMs: 0, maxStateMs: 0, lastUpdateMs: 0, lastStateMs: 0, stateBytes: 0, statePosts: 0, cloneFallbacks: 0, stateThrottled: 0, stateIntervalMs: 0};
  const channel = new MessageChannel(); let scheduled = false, applying = false;
  channel.port1.onmessage = () => { scheduled = false; if (booted) applyLatest(); };
  const scheduleApply = () => {
    if (scheduled) return; scheduled = true;
    channel.port2.postMessage(0);
  };
  let applyLatest = () => {}, handleRequest = async m => post({type: 'response', id: m.id, ok: false, error: '3D frame is still booting'}), handleCommand = () => {};
  // Stage 2 (docs/threading-plan.md): the sim worker (frame-sim-worker.js) and this thread's side of its
  // protocol. After each applied tick the next one is predicted from the page's clock rate and the
  // measured application interval and handed to the worker; at the next application its answer is drawn
  // when the page's clock reached that tick within a tolerance and nothing else in the controls changed
  // (key), the composer's module readiness and scene assets agree, and playback is running without an
  // explicit order. Everything else is composed on this thread as before. window.HaloFrameSim has the counts.
  function createSimWorker(replay, identity, mapStub) {
    const stats = window.HaloFrameSim = {enabled: true, ready: false, error: null, boot: null, requested: 0, answered: 0, failed: 0, lastFailure: null, hits: 0, misses: {}, timeouts: 0,
      clock: {ticksPerMs: null, intervalMs: null, lastPredictedStep: null}, deviation: {last: null, max: 0, sum: 0, count: 0}, worker: {lastMs: null, emaMs: null, maxMs: 0, lastComposeMs: null, lastDehydrateMs: null, lastPoseMs: null, emaPoseMs: null}, receive: {lastLagMs: null, maxLagMs: 0}, assetsSerial: 0,
      poses: {ready: false, error: null, build: null, answered: 0, actors: 0, lastSupportKey: null, lastError: null}, support: {signature: null, triangles: 0, sent: 0, error: null},
      motion: {requested: 0, tracks: 0, shipments: 0, lastMs: null, error: null, lastError: null}};
    let worker;
    try { worker = new Worker('frame-sim-worker.js'); } catch (error) { stats.enabled = false; stats.error = String(error?.message ?? error); return null; }
    let beta = null, seq = 0, pending = null, result = null, prev = null;
    const oneShots = new Map();
    // The worker builds its pose world (270 MB of animation and body files) for the first packet it composes. That used to be the
    // first tick of play; the stopped view's own tick is composed there once instead, while the film loads (nothing draws it).
    // HaloPrototype.simWorkerPrime=false leaves it to the first played tick.
    let primeTimer = null, primeDone = false, primeInput = null;
    function prime(c, scopeValue) {
      primeInput = {c, scopeValue};
      if (primeDone || primeTimer !== null || window.HaloPrototype?.simWorkerPrime === false || window.HaloPrototype?.simWorkerPoses === false) return;
      primeTimer = setTimeout(async () => {
        const {c, scopeValue} = primeInput;
        if (stats.ready && !stats.error && !c.playing && (c.mode ?? 'off') !== 'off') {
          try { const answer = await request(c, c.clock, Number.isFinite(c.order) ? c.order : Infinity, scopeValue); stats.prime = {asked: (stats.prime?.asked ?? 0) + 1, ok: answer.ok, reason: answer.reason ?? null, sinceInitMs: performance.now() - t0}; primeDone = answer.ok; }
          catch (error) { stats.prime = {error: String(error?.message ?? error)}; primeDone = true; }
        }
        primeTimer = null;
        if (stats.answered > 0 || stats.error) primeDone = true;
        if (!primeDone) prime(primeInput.c, primeInput.scopeValue);
      }, 300);
    }
    // One tick on demand: the worker's answer for exactly this clock and order.
    function request(c, clock, order, scopeValue) {
      return new Promise((resolve, reject) => {
        const s = ++seq; oneShots.set(s, resolve);
        setTimeout(() => { if (oneShots.delete(s)) reject(Error('Sim worker did not answer')); }, 20000);
        worker.postMessage({type: 'tick', seq: s, clock, order, controls: c, scopeValue, key: keyOf(c, scopeValue), oneShot: true});
      });
    }
    const ema = (old, value, alpha = 0.25) => old == null ? value : old + (value - old) * alpha;
    worker.onmessage = e => {
      const m = e.data; if (!m || typeof m !== 'object') return;
      if (m.type === 'ready') { stats.ready = true; stats.boot = {replayReadMs: m.replayReadMs, bootMs: m.bootMs, sinceInitMs: performance.now() - t0}; return; }
      if (m.type === 'pose-ready') { stats.poses.ready = true; stats.poses.build = {buildMs: m.buildMs, profiles: m.profiles, bones: m.bones, mapCollision: m.mapCollision}; return; }
      if (m.type === 'error') { if (m.where === 'pose-world') stats.poses.error = m.message; else if (m.where === 'scene-collision') stats.poses.lastError = m.message; else stats.error = m.message; console.error('Sim worker (' + (m.where || 'worker') + '): ' + m.message, m.stack ?? ''); return; }
      if (m.type !== 'tick') return;
      // The watched lives' native motion rows are independent of whether this answer's packet is drawn.
      if (m.motion) { m.motion.supportKey = m.supportKey ?? null; stats.motion.shipments++; stats.motion.lastMs = m.timing?.motionMs ?? null; try { embedApi()?.acceptNativeMotion?.(m.motion); } catch (error) { stats.motion.error = String(error?.message ?? error); } }
      if (m.motionError) { stats.motion.lastError = m.motionError; console.error('Sim worker motion: ' + m.motionError, m.motionStack ?? ''); }
      if (m.oneShot) { const resolve = oneShots.get(m.seq); if (resolve) { oneShots.delete(m.seq); resolve(m); } return; }
      stats.answered++;
      if (m.timing) { stats.worker.lastMs = m.timing.totalMs; stats.worker.emaMs = ema(stats.worker.emaMs, m.timing.totalMs); stats.worker.maxMs = Math.max(stats.worker.maxMs, m.timing.totalMs); stats.worker.lastComposeMs = m.timing.composeMs; stats.worker.lastDehydrateMs = m.timing.dehydrateMs; stats.worker.lastPoseMs = m.timing.poseMs; stats.worker.emaPoseMs = ema(stats.worker.emaPoseMs, m.timing.poseMs ?? 0); }
      if (m.poses) { stats.poses.answered++; stats.poses.actors = m.poseCount ?? 0; stats.poses.lastSupportKey = m.supportKey ?? null; }
      if (m.fpPoses) stats.poses.firstPerson = Object.keys(m.fpPoses).length; if (m.fpError) stats.poses.firstPersonError = m.fpError;
      if (m.poseError) { stats.poses.lastError = m.poseError; console.error('Sim worker pose: ' + m.poseError, m.poseStack ?? ''); }
      if (!pending || m.seq !== pending.seq) return;
      const lag = performance.now() - pending.at; stats.receive.lastLagMs = lag; stats.receive.maxLagMs = Math.max(stats.receive.maxLagMs, lag);
      pending = null;
      if (!m.ok) { stats.failed++; stats.lastFailure = {clock: m.clock, reason: m.reason, stack: m.stack ?? null}; result = null; return; }
      result = m;
    };
    worker.onerror = e => { stats.error = String(e.message || e); console.error('Sim worker failed', e.message || e); };
    const t0 = performance.now();
    worker.postMessage({type: 'init', prototype: {...(window.HaloPrototype || {}), nativeFilmExecutor: false}, buildIdentity: window.HaloBuildIdentity ?? null, ...identity, map: mapStub});
    const miss = reason => { stats.misses[reason] = (stats.misses[reason] ?? 0) + 1; return null; };
    const keyOf = (c, scopeValue) => window.HaloComposerHost.controlsKey(c, scopeValue);
    return {
      stats,
      bind(b) { beta = b; },
      postAssets(serial, deviceAssets, weaponStateAssets, sceneUrl = null) { stats.assetsSerial = serial; worker.postMessage({type: 'assets', serial, deviceAssets, weaponStateAssets, sceneUrl}); },
      // The embed's placed-object support triangles, sent whenever their environment signature changes (step 2).
      publishSupport(api) {
        if (window.HaloPrototype?.simWorkerPoses === false) return;
        let support = null; try { support = api?.environmentSupport?.() ?? null; } catch { support = null; }
        if (!support) return;
        const signature = support.hasTriangles ? support.signature : 'none';
        if (signature === stats.support.signature) return;
        // Model-set export (once per model kind): the worker places instances per tick from its own sample.
        let exported = null;
        if (support.hasTriangles) { try { exported = api.exportEnvironmentSupport?.() ?? null; } catch (error) { stats.support.error = String(error?.message ?? error); return; } }
        const models = exported?.models ?? null, triangles = models ? models.reduce((n, m) => n + m.meshes.reduce((k, mesh) => k + mesh.indices.length / 3, 0), 0) : 0;
        stats.support = {signature, triangles, models: models?.length ?? 0, sent: stats.support.sent + 1, error: null};
        worker.postMessage({type: 'support', models, signature}, exported?.transfer ?? []);
      },
      // The embed's device machine rows (slice/native-machine-scene.js exportMachineCollision), sent when its machine scene changes.
      publishMachines(api) {
        if (window.HaloPrototype?.simWorkerPoses === false) return;
        let key = null; try { key = api?.machineSupportKey?.() ?? null; } catch { key = null; }
        if (key === null || key === stats.machines?.key) return;
        let rows = null; try { rows = api.exportMachineSupport?.() ?? null; } catch (error) { stats.machines = {key, rows: 0, error: String(error?.message ?? error)}; return; }
        stats.machines = {key, rows: rows?.rows?.length ?? 0, error: null};
        worker.postMessage({type: 'machines', rows});
      },
      // The worker's tick for these controls when it matches them; otherwise null, with the reason counted.
      take(c, scopeValue, now, tile = false, clock = c.clock) {
        if (!beta) return null;
        if (!stats.ready) return miss(stats.error ? 'error' : 'not-ready');
        if (tile) return miss('tile');
        const r = result; if (!r) return miss(pending ? 'pending' : 'none');
        result = null;
        if (!c.playing) return miss('paused');
        if ((c.mode ?? 'off') === 'off') return miss('mode');
        if (Number.isFinite(c.order)) return miss('order');
        const key = keyOf(c, scopeValue);
        if (r.key !== key) { stats.lastKeyMiss = {expected: r.key, actual: key}; return miss('key'); }
        if (r.readiness !== beta.composerReadiness) { stats.lastReadinessMiss = {worker: r.readiness, main: beta.composerReadiness}; return miss('readiness'); }
        if (r.assetsSerial !== stats.assetsSerial) return miss('assets');
        // A quarter tick (4.2 ms): with a whole tick the picture after a long frame was drawn up to 6-10 ms of film time
        // old; measured 12-15 in orbit, film step against wall step p99 7.4 -> 4.1 ms with 4 % of frames composed here.
        const deviation = clock - r.clock, tolerance = window.HaloPrototype?.simWorkerToleranceTicks ?? 0.25;
        if (!(Math.abs(deviation) <= tolerance)) return miss(deviation > 0 ? 'late' : 'early');
        stats.hits++;
        stats.deviation.last = deviation; stats.deviation.max = Math.max(stats.deviation.max, Math.abs(deviation)); stats.deviation.sum += Math.abs(deviation); stats.deviation.count++;
        // The record carries the worker's body poses by track id; preview.js pose() applies them (rehydrate copies them).
        if (r.poses && r.record) r.record.poses = r.poses;
        if (r.fpPoses && r.record) r.record.fpPoses = r.fpPoses;
        return {clock: r.clock, order: r.order, record: r.record, overlays: r.overlays};
      },
      // Before this application draws: update the clock model from the page's clocks and ask for the tick the
      // next application will want, so the worker composes it while this one draws.
      schedule(c, scopeValue, appliedAt, tile = false, api = null, now = c.clock) {
        if (!beta) return;
        if (prev && c.playing && prev.playing) {
          const dt = appliedAt - prev.at, dc = now - prev.clock;
          if (dt > 0 && dc >= 0 && dc <= 20) { stats.clock.ticksPerMs = ema(stats.clock.ticksPerMs, dc / dt); stats.clock.intervalMs = ema(stats.clock.intervalMs, Math.min(100, dt)); }
          else { stats.clock.ticksPerMs = null; stats.clock.intervalMs = null; }
        }
        prev = {clock: now, at: appliedAt, playing: !!c.playing};
        if (!tile) prime(c, scopeValue);
        // An answer that did not arrive within three intervals is not waited for any longer.
        if (pending && appliedAt - pending.at > Math.max(50, 3 * (stats.clock.intervalMs ?? 20))) { pending = null; stats.timeouts++; }
        if (!stats.ready || tile || !c.playing || (c.mode ?? 'off') === 'off' || Number.isFinite(c.order) || pending || stats.clock.ticksPerMs == null) return;
        const step = stats.clock.ticksPerMs * stats.clock.intervalMs;
        if (!(step > 0 && step <= 8)) return;
        const clock = Math.min(replay.lastClock ?? Infinity, now + step);
        stats.clock.lastPredictedStep = step;
        result = null;
        pending = {seq: ++seq, clock, at: performance.now()};
        stats.requested++; stats.lastRequestAt = pending.at;
        // The lives the embed wants simulated in the worker (presented view + multi-view tiles; actor-pose.js).
        let watch = null; if (window.HaloPrototype?.simWorkerMotion !== false) { try { watch = api?.nativeMotionTracks?.() ?? null; } catch { watch = null; } }
        if (watch?.ids?.length) { stats.motion.requested++; stats.motion.tracks = watch.ids.length; }
        worker.postMessage({type: 'tick', seq: pending.seq, clock, order: Infinity, controls: c, scopeValue, key: keyOf(c, scopeValue), motionTracks: watch?.ids?.length ? watch.ids : null, motionResend: watch?.resend && Object.keys(watch.resend).length ? watch.resend : null, motionHandover: watch?.handover?.length ? watch.handover : null});
      },
      request
    };
  }
  window.addEventListener('message', event => {
    if (event.source !== parentWindow || !PAGE_ORIGIN.test(event.origin)) return;
    pageOrigin = event.origin;
    const m = event.data; if (!m || typeof m !== 'object') return;
    if (m.type === 'controls') { timing.received++; latest = m; controlsAt = performance.now(); if (booted) scheduleApply(); }
    else if (m.type === 'request') handleRequest(m);
    else if (m.type === 'command') handleCommand(m);
  });
  try {
    const filmId = new URLSearchParams(location.search).get('film');
    if (!filmId) throw Error('frame.html needs ?film=<id>');
    // The embed page opens now, next to the film read, so its modules and assets arrive meanwhile (slice/embed-preload.js);
    // preview.js itself runs once animated-beta.js has the first frame (embedGo). HaloPrototype.embedEarly=false opens it then.
    if (window.HaloPrototype?.embedEarly !== false) {
      const early = window.HaloEmbedEarly = document.createElement('iframe');
      early.title = 'First Person playback'; early.className = 'animated-beta-frame'; early.style.visibility = 'hidden'; early.hidden = true;
      early.src = 'slice/embed.html'; stage.append(early);
    }
    // The modules animated-beta.js imports at attach(), requested now so they arrive during the film read (its modules list).
    // HaloPrototype.earlyModules=false (host: MCC_EARLY_MODULES=0) leaves them to attach().
    if (window.HaloPrototype?.earlyModules !== false && window.HaloEarlyModules !== false) for (const name of window.HaloAnimatedBeta?.modules ?? []) import(name).catch(() => { /* attach() imports it again and reports the failure */ });
    status('catalog');
    const catalog = await window.MCCDesktop.native('catalog');
    const film = catalog.films.find(f => f.id === filmId);
    if (!film) throw Error('Film is not in the catalog');
    if (!film.canDecode) throw Error(film.reason);
    const namePreload = () => window.HaloEmbedEarly?.contentWindow?.HaloEmbedPreload?.map(film.map);
    namePreload(); window.HaloEmbedEarly?.addEventListener('load', namePreload);
    status('decoding', {text: 'Reading this recording'});
    const result = await window.HaloLibrary.openReplay({...film, sharedDecode: port => post({type: 'share-decode', cacheKey: film.cacheKey}, [port]), filmUrl: toFrameOrigin(film.filmUrl), mapUrl: toFrameOrigin(film.mapUrl), mapMetadataUrl: toFrameOrigin(film.mapMetadataUrl), geometryUrl: film.geometryUrl ? toFrameOrigin(film.geometryUrl) : null}, text => status('decoding', {text}));
    const replay = window.HALO_REPLAY = result.replay, map = window.HALO_MAP = result.map;
    // Native film input records before the frame drops the unit-physics-input ones (frame-services.js): the sim worker gate below.
    // A copy stored without them (library.js leanReplay) carries their count.
    const filmRecords = (replay.nativeFilmInputs?.records?.length ?? 0) + (replay.nativeFilmInputs?.droppedRecordKinds?.['unit-physics-input'] ?? 0);
    window.HaloFrameServices.dropPhysicsRecords(replay);
    if (replay.map.sha256 !== map.sourceMapHash || replay.map.scenario !== map.scenario) throw Error('Map and replay identities do not match.');
    // Stage 2 (docs/threading-plan.md): the sim worker reads its own copy of the decoded replay from this origin's
    // IndexedDB cache, which openReplay just filled (a posted copy would serialize 300 MB on this thread).
    // HaloPrototype.simWorker=false keeps every tick on this thread.
    // Memory gate: the worker's copy shares this renderer process's 4 GB V8 cage with this frame. Measured
    // 11-26 while the copies kept every record: worker heap ~1.5-1.8 KB per native film input record (Ghost Town
    // 229k -> 348 MB, loads; Sandtrap 16 players 471k -> 837 MB, frame OOM during preparation). With both copies
    // dropping the unit-physics-input records (frame-services.js dropPhysicsRecords) Sandtrap loads with the worker
    // (dist a50da81c, 11-26 evening), but after three seeks in the 16-player grid the cage held frame 2.6 GB + worker
    // 1.06 GB (Runtime.getHeapUsage), and the worker bought only ~15 % frame time there (p50 94 -> 80 ms, seeks
    // unchanged): too little headroom for that gain, so the cap stays at 350,000 records (counted before the drop).
    // Above it every tick stays on this thread (HaloPrototype.simWorkerMaxRecords overrides; Infinity disables the gate).
    const simRecords = filmRecords, simMaxRecords = Number(window.HaloPrototype?.simWorkerMaxRecords ?? 350000);
    if (simRecords > simMaxRecords) console.info(`[frame] sim worker off: ${simRecords} native film input records > ${simMaxRecords} (shared V8 heap cage)`);
    const sim = window.HaloPrototype?.simWorker !== false && simRecords <= simMaxRecords && typeof Worker === 'function' ? createSimWorker(replay, {cacheKey: film.cacheKey, filmSha256: replay.film?.sha256 ?? null, mapSha256: replay.map?.sha256 ?? null, geometryUrl: film.geometryUrl ? toFrameOrigin(film.geometryUrl) : null}, {sourceMapHash: map.sourceMapHash, scenario: map.scenario, hasGeometry: !!map.hasGeometry}) : null;
    replay.rate.value = 60;
    status('services');
    // Replay services app.js builds for the composer (app.js, after HaloLibrary.load()); frame-services.js, shared with the sim worker.
    const {objectiveData} = await window.HaloFrameServices.install(replay);
    // Scene source (the page's renderer.localSceneSource): device, weapon-state and vehicle-animation
    // assets of the prepared scene the controls name, read from this origin (local-visuals.js).
    const sceneSource = {url: null, revision: null, deviceAssets: null, weaponStateAssets: null, vehicleAnimations: null};
    Object.defineProperty(window, 'HaloVisibleVehicleAnimations', {configurable: true, get: () => sceneSource.vehicleAnimations});
    // The sim worker composes against the same scene assets; each change is published with a serial it echoes.
    let assetsSerial = 0;
    const publishAssets = () => { if (sim) sim.postAssets(++assetsSerial, sceneSource.deviceAssets, sceneSource.weaponStateAssets, sceneSource.url); };
    let sceneAbort = null;
    function followSceneSource(visuals) {
      const url = visuals?.url ?? null, revision = visuals?.revision ?? null;
      if (url === sceneSource.url && revision === sceneSource.revision) return;
      sceneAbort?.abort(); sceneAbort = null;
      Object.assign(sceneSource, {url, revision, deviceAssets: null, weaponStateAssets: null, vehicleAnimations: null});
      publishAssets();
      if (!url) return;
      const abort = sceneAbort = new AbortController(), signal = abort.signal;
      const read = async (entry, schema, name, verify) => {
        if (!entry) return null;
        if (entry.schema !== schema || entry.url !== name) throw Error(name + ' manifest invalid');
        const response = await fetch(new URL(entry.url, url).href, {signal});
        if (!response.ok) throw Error(name + ' unavailable');
        const assets = await response.json();
        if (signal.aborted) return null;
        verify(assets); return assets;
      };
      (async () => {
        const loaded = await window.HaloLocalScene.loadSource(url, map.sourceMapHash);
        if (signal.aborted) return;
        const settle = (promise, apply) => promise.then(assets => { if (assets && !signal.aborted) { apply(assets); invalidate(); } }).catch(error => { if (!signal.aborted) console.error('Scene source assets unavailable', error); });
        settle(read(loaded.scene.devices, 'mcc-device-assets/v1', 'devices.json', a => { if (a.schema !== 'mcc-device-assets/v1' || a.sourceMapHash !== map.sourceMapHash) throw Error('Device asset identity mismatch'); }), a => { sceneSource.deviceAssets = a; publishAssets(); });
        settle(read(loaded.scene.weaponState, 'mcc-weapon-state-assets/v1', 'weapon-state.json', a => { if (a.schema !== 'mcc-weapon-state-assets/v1' || a.sourceMapHash !== map.sourceMapHash) throw Error('Weapon state asset identity mismatch'); }), a => { sceneSource.weaponStateAssets = a; publishAssets(); });
        if (window.HaloVehicleAnimations) settle(read(loaded.scene.vehicleAnimations, 'halo3-vehicle-opening-clips/v1', 'vehicle-animations.json', a => { if (a.schema !== 'halo3-vehicle-opening-clips/v1' || a.mapSha256 !== map.sourceMapHash) throw Error('Vehicle animation asset identity mismatch'); }), a => { sceneSource.vehicleAnimations = window.HaloVehicleAnimations.create(a); });
      })().catch(error => { if (!signal.aborted) console.error('Scene source unavailable', error); });
    }
    // Page objects animated-beta.js and the 3D frame read, mirrored from the latest controls.
    let frameVisuals = null, frameVisualsSource = null;
    const presentation = {cleanFeed: false, playerInfo: true, revision: 0};
    window.HaloPresentation = {get cleanFeed() { return presentation.cleanFeed; }, get playerInfo() { return presentation.playerInfo; }, get revision() { return presentation.revision; }};
    window.HaloTransport = {running: false};
    const multiView = window.HaloMultiView = {
      forced: null,
      get active() { return !!controls?.multiView?.active || multiView.forced != null; },
      // The grid's layout for host-drawn tiles (animated-beta-client.js nativeTilesMode): {main: rect, tiles: [{playerId, rect}]}.
      nativeViews() { return controls?.multiView?.native ?? null; },
      // The presented player's label state for the page (dead, weapon). The host draws every tile, so no picture is copied.
      tileDrawn(id, source, info = {}) {
        const forced = multiView.forced?.id === id ? multiView.forced : null;
        if (forced) { multiView.forced = null; post({type: 'response', id: forced.requestId, ok: true, value: {bitmap: null, info}}); }
        else post({type: 'tile', id, bitmap: null, info});
      }
    };
    window.HaloReplayAudio = {setEffectSounds(schedule) { post({type: 'effect-sounds', schedule}); return true; }, setDeviceEffects() { return false; }};
    // The last composed tick's identity for the tile's label (dead, weapon); the page reads it from the slim tile state.
    let lastComposed = null;
    const invalidate = () => post({type: 'invalidate'});
    let asyncPresented = false;
    const hooks = {
      prepareCameraResources: async () => {},
      deviceAssets: () => sceneSource.deviceAssets,
      weaponStateAssets: () => sceneSource.weaponStateAssets,
      visuals: () => frameVisuals,
      selectedPlayer: () => controls?.selectedPlayer ?? null,
      playing: () => !!controls?.playing,
      backgroundAllowed: () => controls ? !!controls.backgroundAllowed : true,
      detailedPlayers: () => controls ? controls.detailedPlayers !== false : true,
      firstPersonFovHorizontal: () => controls?.firstPersonFov ?? undefined,
      vehicleFovHorizontal: () => controls?.vehicleFov ?? null,
      beanFun: () => controls?.beanFun ?? {},
      invalidate,
      onPresent: () => { asyncPresented = true; postState(); },
      onEnable() {},
      composed: c => { lastComposed = {playerId: c.track?.playerId ?? null, dead: !!c.death, weapon: c.weaponProfile?.name ?? null}; },
      // The sim worker's record for the tick update() is composing, set around that one update() call.
      precomposed: (clock, order) => precomposedRecord && precomposedRecord.clock === clock && precomposedRecord.order === order ? precomposedRecord : null
    };
    let precomposedRecord = null;
    const beta = window.HaloAnimatedBeta.attach(replay, map, stage, hooks);
    sim?.bind(beta);
    // Frame-trace events recorded here are forwarded to the page's HaloFrameTrace, whose record()
    // the harness wraps; the page mirrors `enabled` through the controls.
    const trace = window.HaloFrameTrace, originalRecord = trace.record, traceQueue = [];
    trace.record = function (kind, fields) { if (this.enabled && traceQueue.length < 4000) traceQueue.push({kind, fields}); return originalRecord.call(this, kind, fields); };
    const takeTrace = () => traceQueue.length ? traceQueue.splice(0) : null;
    const scope = $('scopeReview');
    function syncScope(value) {
      if (typeof value !== 'string' || scope.value === value || ![...scope.options].some(o => o.value === value)) return;
      scope.value = value; scope.dispatchEvent(new Event('change'));
    }
    function syncRenderScale(value) {
      const next = value == null || value === '' ? null : String(value);
      let current = null; try { current = localStorage.getItem('mcc-render-scale'); } catch { /* storage unavailable */ }
      if (current === next) return;
      try { if (next == null) localStorage.removeItem('mcc-render-scale'); else localStorage.setItem('mcc-render-scale', next); } catch { /* storage unavailable */ }
      embedWindow()?.dispatchEvent(new Event('resize'));
    }
    function applyMode(c) {
      const mode = c.mode ?? 'off';
      if (mode === 'first') { if (!beta.enabled || beta.following || beta.orbiting) beta.enable(true); }
      else if (mode === 'follow') { if (!beta.following) beta.enableFollow(() => controls?.follow ?? null); }
      else if (mode === 'orbit') { if (!beta.orbiting) beta.enableOrbit(() => controls?.orbit ?? null); }
      else if (beta.enabled) beta.disable();
    }
    // The world overlays of a tick from this replay (frame-composer-host.js, the same code the sim worker runs).
    const computeOverlays = (c, clock = c.clock, order = c.order ?? Infinity) => window.HaloComposerHost.sampleOverlays({replay, objectiveData, controls: c, clock, order});
    // The overlays the worker sent, completed with the members it cannot send: this realm's vehicle frame
    // (lazy node poses) and the film's detonation table, plus the page's orbit overlay payload.
    const completeOverlays = (c, ahead) => window.HaloComposerHost.completeOverlays(c, ahead, {replay});
    const verifying = () => window.HaloPrototype?.simWorkerVerify === true || window.HaloSimVerify === true;
    // Controls: the newest message wins; one update() per application, directly (no rAF) so the frame
    // is not quantized to the display's vsync on top of its own draw time. With the sim worker (Stage 2)
    // the tick it composed ahead is drawn when the page's clock reached it and nothing else changed;
    // otherwise this thread composes the page's tick itself. Either way the next tick is predicted and
    // handed to the worker before this one draws, so the worker runs while the render thread is busy.
    // The film time of this application. The page samples its clock once per display frame and this thread applies the
    // newest controls when it is free, so the clock in them is 0 to one display frame old (plus whatever this thread was
    // busy for) and, drawn as it is, the film time of successive pictures advanced unevenly (measured 12-14 on a 240 Hz
    // display with the view at 146 pictures a second: 0.21 and 0.53 ticks in turn, each picture up to 4 ms off).
    // The controls carry when the clock was sampled and its rate (transport), so the clock is run on to now. The two
    // threads' time origins are not compared: the smallest age seen in the last 2 to 4 s counts as no delay.
    // HaloPrototype.liveClock=false applies the page's clock as it is. window.HaloFrameClock has the last values.
    const clockAge = {min: Infinity, previous: Infinity, since: 0}, clockStats = window.HaloFrameClock = {applied: 0, lastAgeMs: null, skewMs: null, maxAgeMs: 0, capped: 0};
    function liveClock(c, now) {
      const t = c.transport;
      if (!t || !c.playing || !(t.ticksPerMs > 0) || Number.isFinite(c.order) || (c.mode ?? 'off') === 'off' || multiView.forced != null || window.HaloPrototype?.liveClock === false) return c.clock;
      const raw = performance.timeOrigin + now - t.at; if (!Number.isFinite(raw)) return c.clock;
      if (now - clockAge.since > 2000) { clockAge.previous = clockAge.min; clockAge.min = Infinity; clockAge.since = now; }
      if (raw < clockAge.min) clockAge.min = raw;
      const skew = Math.min(clockAge.min, clockAge.previous), age = raw - skew, used = Math.min(50, age);
      clockStats.applied++; clockStats.lastAgeMs = age; clockStats.skewMs = skew; clockStats.maxAgeMs = Math.max(clockStats.maxAgeMs, age); if (age > 50) clockStats.capped++;
      return Math.min(replay.lastClock ?? Infinity, c.clock + used * t.ticksPerMs);
    }
    // First-person rehearsal (12-17). The first first-person picture of a film took ~200 ms, of which ~150 were things made on
    // first use before the picture could be drawn: the first-person view's materials and shader variants, its effect resources,
    // the HUD, the watched life's movement and first-person motion. While the film is stopped in the orbit view (or a view this
    // frame does not draw) and the controls have been quiet, one first-person update is applied in idle time and repeated until
    // the embed has those ready; the embed stops such a draw after its resource gates (window.HaloFrameRehearsal, preview.js),
    // before the exposure seed and before anything goes to the host, and no state is posted to the page meanwhile, so nothing of
    // it is shown or heard. Then the page's own controls apply again. Any other controls (a mode, playback, another tick, player
    // or orbit camera) end it at once and apply as always.
    // HaloPrototype.firstPersonRehearsal=false: no rehearsal. Status: HaloFrameBoot.rehearsal.
    const rehearsal = {key: null, active: null, timer: 0, runs: 0, passes: 0, ms: 0, maxMs: 0, last: null, error: null};
    const REHEARSAL_QUIET_MS = 300, REHEARSAL_LIMIT_MS = 4000;
    const rehearsalKey = c => (c.selectedPlayer ?? '') + '|' + (c.visuals?.revision ?? '') + '|' + (c.visuals?.url ?? '');
    const rehearsalView = c => c.clock + '|' + (c.mode ?? 'off') + '|' + JSON.stringify(c.orbit ?? null);
    const rehearsalWanted = c => !!c && ['off', 'orbit'].includes(c.mode ?? 'off') && !c.playing && !c.transportRunning && !multiView.forced && !c.multiView && !c.visuals?.pending
      && window.HaloPrototype?.firstPersonRehearsal !== false && typeof requestIdleCallback === 'function' && embedApi()?.ready === true && !embedApi()?.pending;
    const rehearsalHolds = c => !!rehearsal.active && !!c && rehearsalKey(c) === rehearsal.active.key && rehearsalView(c) === rehearsal.active.view && !c.playing && !c.transportRunning;
    function endRehearsal(outcome) {
      const a = rehearsal.active; if (!a) return;
      rehearsal.active = null; window.HaloFrameRehearsal = false;
      if (outcome === 'superseded') rehearsal.key = null;
      rehearsal.last = {outcome, passes: a.passes, ms: +a.ms.toFixed(1), wallMs: Math.round(performance.now() - a.since), pending: a.pending ?? null, log: a.log ?? null};
    }
    function scheduleRehearsal(waitMs = 0) {
      if (rehearsal.timer) return;
      if (waitMs > 0) { rehearsal.timer = setTimeout(() => { rehearsal.timer = 0; scheduleRehearsal(); }, waitMs); return; }
      const run = () => {
        rehearsal.timer = 0;
        const c = latest, a = rehearsal.active;
        if (applying) { scheduleRehearsal(25); return; }
        if (a && !rehearsalHolds(c)) { endRehearsal('superseded'); applyLatest(); return; }
        if (!a) {
          if (!rehearsalWanted(c) || rehearsal.key === rehearsalKey(c)) return;
          const quiet = performance.now() - controlsAt; if (quiet < REHEARSAL_QUIET_MS) { scheduleRehearsal(REHEARSAL_QUIET_MS - quiet + 5); return; }
        }
        const state = a ?? (rehearsal.active = {key: rehearsalKey(c), view: rehearsalView(c), since: performance.now(), passes: 0, ms: 0, pending: null});
        if (!a) { rehearsal.key = state.key; rehearsal.runs++; }
        const fake = {...c, mode: 'first', orbit: null, follow: null}, startedAt = performance.now();
        applying = true; window.HaloFrameRehearsal = true;
        try {
          controls = fake; applyMode(fake);
          // The first pass composes the first-person frame; the later ones have the embed draw that frame again (its resize handler).
          if (state.passes === 0) beta.update(c.clock, c.order ?? Infinity, null, c.samplingOptions || {}, computeOverlays(fake, c.clock));
          else embedWindow()?.dispatchEvent(new Event('resize'));
          state.pending = embedApi()?.pending?.reason ?? null;
        } catch (error) { rehearsal.error = String(error?.message ?? error); state.failed = true; }
        finally { applying = false; controls = c; const ms = performance.now() - startedAt; state.passes++; state.ms += ms; rehearsal.passes++; rehearsal.ms += ms; rehearsal.maxMs = Math.max(rehearsal.maxMs, ms); }
        // Still making its materials or effect resources: again shortly. A pass that got through registers what it drew for the
        // first time, and effect sources it asked for arrive a moment later; the gates of a later pass then have those to prepare.
        // Done once three passes in a row got through, the later ones after a settling time.
        state.through = state.pending === 'rehearsal' ? (state.through ?? 0) + 1 : 0;
        (state.log ??= []).push([Math.round(performance.now() - state.since), state.pending]);
        if (!state.failed && state.pending && state.through < 3 && performance.now() - state.since < REHEARSAL_LIMIT_MS) { scheduleRehearsal(state.through === 1 ? 150 : state.through === 2 ? 400 : 25); return; }
        endRehearsal(state.failed ? 'error' : state.through >= 3 ? 'ready' : state.pending ? 'timeout' : 'drawn');
        applyLatest();
      };
      rehearsal.timer = requestIdleCallback(run, {timeout: 400});
    }
    applyLatest = function () {
      const c = latest; if (!c || applying) return;
      // The page's unchanged controls wait while the rehearsal runs; anything else ends it.
      if (rehearsal.active) { if (rehearsalHolds(c)) return; endRehearsal('superseded'); }
      applying = true;
      const startedAt = performance.now();
      let ahead = null;
      try {
        controls = c;
        if (c.visuals !== frameVisualsSource) { frameVisualsSource = c.visuals; frameVisuals = c.visuals ? {...c.visuals, ...(c.visuals.url ? {url: toFrameOrigin(c.visuals.url)} : {})} : null; }
        window.HaloFramePipeline = c.pipeline ?? undefined;
        if (c.presentation) Object.assign(presentation, c.presentation);
        window.HaloTransport.running = !!c.transportRunning;
        trace.enabled = !!c.traceEnabled;
        syncScope(c.scopeReview); syncRenderScale(c.renderScale);
        followSceneSource(frameVisuals);
        applyMode(c);
        const live = liveClock(c, startedAt);
        ahead = sim?.take(c, scope.value, startedAt, !!multiView.forced, live) ?? null;
        try { sim?.schedule(c, scope.value, startedAt, !!multiView.forced, embedApi(), live); } catch (error) { reportError('sim', error); }
        if (ahead) {
          precomposedRecord = ahead.record;
          // Verify mode composes on this thread too and compares; that compose needs the full sampled overlays
          // (the worker's packet carries its own), so they are sampled here only then.
          try { beta.update(ahead.clock, ahead.order, null, c.samplingOptions || {}, verifying() ? {...computeOverlays(c, ahead.clock, ahead.order), ...completeOverlays(c, ahead)} : completeOverlays(c, ahead)); }
          finally { precomposedRecord = null; }
        } else beta.update(live, c.order ?? Infinity, null, c.samplingOptions || {}, c.mode === 'off' ? {} : computeOverlays(c, live));
      } catch (error) { reportError('controls', error); }
      finally { applying = false; const ms = performance.now() - startedAt; timing.applied++; timing.updateMs += ms; timing.lastUpdateMs = ms; timing.maxUpdateMs = Math.max(timing.maxUpdateMs, ms); }
      // After the draw the embed's placed-object triangles are those of this tick's environment; the worker needs
      // the same set to pose the next tick over the same support world.
      try { sim?.publishSupport(embedApi()); sim?.publishMachines(embedApi()); } catch (error) { reportError('support', error); }
      postNavpoints();
      postState();
      if (rehearsalWanted(c) && rehearsal.key !== rehearsalKey(c)) scheduleRehearsal(REHEARSAL_QUIET_MS);
    };
    // The player name labels (navpoints) are drawn by the page from the frame's label packet, over the host's world. With the
    // state paced (native-only, 40 ms) the labels moved ~22 times a second while the world they sit on was presented ~115
    // times: in first person they stepped 1-6 ticks behind the heads (the name flicker, 11-24). The small packet goes after
    // every update that drew a new one, so the labels follow the presented tick.
    let lastNavpoints = null;
    function postNavpoints() {
      if (!(stateInterval() > 0) || rehearsal.active) return;
      let state = null; try { state = embedApi()?.state ?? null; } catch { state = null; }
      const navpoints = state?.playerNavpoints ?? null;
      if (navpoints === lastNavpoints) return; lastNavpoints = navpoints;
      try { post({type: 'navpoints', navpoints, tileNavpoints: state?.tileNavpoints ?? null, viewKey: state?.navpointViewKey ?? null, presentation: window.HaloAnimatedPresentation ?? null}); } catch (error) { reportError('navpoints', error); }
    }
    // State: posted after every update and every renderer event, coalesced per task.
    let statePending = false, stateSeq = 0, lastPreparationSnapshotAt = -Infinity, lastPreparationSnapshot = null;
    const watched = new WeakSet();
    // Native-only mode (host renderer): the page's copy of the state serves its labels and diagnostics, so posts are paced to
    // one per 40 ms (HaloPrototype.statePostIntervalMs sets the pace; 0 posts after every update) with the latest state always
    // posted by a trailing timer; the other modes post after every update as before. Events still post at once.
    let stateTimer = 0, lastStateAt = -Infinity;
    const stateInterval = () => { const p = window.HaloPrototype; const v = p?.statePostIntervalMs; return Number.isFinite(v) ? v : (p?.nativeView === true && p?.nativeViewMirror !== true ? 40 : 0); };
    function postState() { if (statePending || rehearsal.active) return; const interval = stateInterval(); timing.stateIntervalMs = interval; const wait = interval - (performance.now() - lastStateAt); if (wait > 0) { if (!stateTimer) stateTimer = setTimeout(() => { stateTimer = 0; postState(); }, wait); timing.stateThrottled++; return; } statePending = true; queueMicrotask(() => { statePending = false; lastStateAt = performance.now(); const startedAt = lastStateAt; try { sendState(); } catch (error) { reportError('state', error); } const ms = performance.now() - startedAt; timing.statePosts++; timing.stateMs += ms; timing.lastStateMs = ms; timing.maxStateMs = Math.max(timing.maxStateMs, ms); }); }
    const stateForPage = state => {
      if (!state) return null;
      const copy = {...state};
      // The orbit overlay payload (units, objective, influence) stays on the page; it keys by clock/order.
      if (copy.orbitOverlay) { const o = copy.orbitOverlay; copy.orbitOverlay = {clock: o.clock, order: o.order, camera: o.camera, displayBounds: o.displayBounds ?? null}; }
      return copy;
    };
    function sendState() {
      if (rehearsal.active) return;
      const iframe = embedFrame(), win = embedWindow(), api = embedApi();
      if (win && !watched.has(win)) { watched.add(win); try { win.addEventListener('error', e => post({type: 'frame-error', where: 'embed', message: String(e.message || e.error), stack: e.error?.stack ?? null})); win.addEventListener('unhandledrejection', e => post({type: 'frame-error', where: 'embed', message: String(e.reason?.message ?? e.reason), stack: e.reason?.stack ?? null})); } catch { /* not yet a document */ } }
      let canvas = null; try { canvas = win?.document?.querySelector('#stage canvas') ?? null; } catch { canvas = null; }
      const note = stage.querySelector('.animated-beta-note'), handoff = window.HaloFrameHandoff;
      let handoffStatus = null; try { handoffStatus = handoff?.status ?? null; } catch (error) { handoffStatus = {error: error.message}; }
      const now = performance.now();
      if (now - lastPreparationSnapshotAt >= 200) {
        lastPreparationSnapshotAt = now;
        try {
          lastPreparationSnapshot = api?.visualsPreparation ?? null;
          // The page compares this URL with the scene source it named; report it at the page's origin.
          if (lastPreparationSnapshot?.url && frameVisuals?.url && lastPreparationSnapshot.url === frameVisuals.url && frameVisualsSource?.url) lastPreparationSnapshot = {...lastPreparationSnapshot, url: frameVisualsSource.url};
        } catch { lastPreparationSnapshot = null; }
      }
      let missing = null; try { const frame = window.HaloAnimatedInput?.frame; missing = api?.missingPreparedDeaths && frame ? api.missingPreparedDeaths(frame).map(r => ({trackId: r.track?.id ?? null, lifetime: r.track?.lifetime ?? null, key: r.death?.key ?? null, preparationClock: r.preparationClock ?? null})) : null; } catch { missing = null; }
      let physicsIdentity = null; try { physicsIdentity = api?.physicsPreparationIdentity?.() ?? null; } catch { physicsIdentity = null; }
      let state = null; try { state = stateForPage(api?.state); } catch { state = null; }
      const message = {type: 'state', seq: ++stateSeq, ready: api?.ready === true, error: api?.error ?? null, errorStack: api?.errorStack ?? null, pending: api?.pending ?? null, canRetainFrame: api?.canRetainFrame === true,
        visualsLoading: !!api?.visualsLoading, visualsPreparation: lastPreparationSnapshot, bodiesAwaitingBake: api?.bodiesAwaitingBake ?? null, performance: api?.performance ?? null, startupStage: api?.startupStage ?? null, cameraPreparation: api?.cameraPreparation ?? null,
        surface: canvas ? {width: canvas.width, height: canvas.height, clientWidth: canvas.clientWidth, clientHeight: canvas.clientHeight} : null, dpr: win?.devicePixelRatio ?? devicePixelRatio,
        state, presentation: window.HaloAnimatedPresentation ?? null,
        handoff: handoff ? {coalesced: handoff.coalesced, submitted: handoff.submitted, requestedClock: handoff.requestedClock ?? null, activeClock: handoff.activeClock ?? null, presentedClock: handoff.presentedClock ?? null, pending: handoff.pending ?? null, rendererCompleteFrameId: handoff.rendererCompleteFrameId ?? null, rendererCompleteClock: handoff.rendererCompleteClock ?? null, status: handoffStatus} : null,
        preparation: window.HaloPlaybackPreparation ?? null,
        frame: iframe ? {exists: true, hidden: iframe.hidden, visibility: iframe.style.visibility, pointerEvents: iframe.style.pointerEvents} : {exists: false, hidden: true, visibility: 'hidden', pointerEvents: ''},
        note: note ? {text: note.textContent, hidden: note.hidden} : null,
        scopeReview: {value: scope.value, disabled: scope.disabled, level2Disabled: scope.querySelector('option[value="level2"]').disabled, title: scope.title},
        beta: {enabled: beta.enabled, orbiting: beta.orbiting, following: beta.following, fallback: beta.fallback, loading: beta.loading, transportBlocked: beta.transportBlocked, actions: !!beta.actions},
        animatedError: window.HaloAnimatedErrorStack ?? null, physicsIdentity, missingPreparedDeaths: missing, asyncPresented, trace: takeTrace(),
        simWorker: sim ? {ready: sim.stats.ready, error: sim.stats.error, motion: {...sim.stats.motion, embed: embedApi()?.nativeMotionStats ?? null}, hits: sim.stats.hits, misses: sim.stats.misses, requested: sim.stats.requested, failed: sim.stats.failed, deviation: sim.stats.deviation.last, workerEmaMs: sim.stats.worker.emaMs, workerPoseEmaMs: sim.stats.worker.emaPoseMs, verified: beta.composerStats.verified, mismatches: beta.composerStats.mismatches,
          poses: {ready: sim.stats.poses.ready, error: sim.stats.poses.error, lastError: sim.stats.poses.lastError, actors: sim.stats.poses.actors, support: sim.stats.support.signature, applied: api?.poseWorker?.applied ?? null, verified: api?.poseWorker?.verified ?? null, mismatches: api?.poseWorker?.mismatches ?? null, maxDifference: api?.poseWorker?.maxDifference ?? null, rejected: api?.poseWorker?.rejected ?? null}} : null};
      asyncPresented = false;
      if (stateSeq % 120 === 0) { try { timing.stateBytes = JSON.stringify(message).length; } catch { /* size probe only */ } }
      post(message);
    }
    // The embed can only draw into a viewport that has a size, and the page shows the outer iframe one
    // message after the frame first draws; re-apply the latest controls whenever this frame's size changes.
    let lastSize = stage.clientWidth + 'x' + stage.clientHeight;
    const sizeChanged = () => { const size = stage.clientWidth + 'x' + stage.clientHeight; if (size === lastSize) return; lastSize = size; if (latest && booted) scheduleApply(); };
    new ResizeObserver(sizeChanged).observe(stage); window.addEventListener('resize', sizeChanged);
    window.addEventListener('halo-animated-presented', e => { post({type: 'event', name: 'halo-animated-presented', detail: e.detail ?? null}); postState(); });
    window.addEventListener('halo-animated-ready', () => { post({type: 'event', name: 'halo-animated-ready', detail: null}); postState(); });
    window.addEventListener('halo-follow-camera-input', e => post({type: 'event', name: 'halo-follow-camera-input', detail: e.detail ?? null}));
    // Diagnostics over the frame-op request (window.HaloAnimatedFrameOp on the page): a fixed set of operations on this realm and the embed's.
    let savedPrototype;
    async function frameOp(op, args = {}) {
      const win = embedWindow(); let gl = null; try { gl = win?.document?.querySelector('#stage canvas')?.getContext('webgl2') ?? null; } catch { gl = null; }
      switch (op) {
        case 'ping': return {ready: true, embed: !!win, slicePreview: embedApi()?.ready === true, gl: !!gl};
        case 'set-prototype': { if (!win) throw Error('Embed window unavailable'); savedPrototype ??= win.HaloPrototype; win.HaloPrototype = {...win.HaloPrototype, ...args.flags}; return true; }
        case 'restore-prototype': if (win && savedPrototype !== undefined) { win.HaloPrototype = savedPrototype; savedPrototype = undefined; } return true;
        case 'memory': return win?.performance?.memory ? {usedJSHeapSize: win.performance.memory.usedJSHeapSize} : null;
        case 'scene-material-timings': return sanitize(embedApi()?.sceneMaterialTimings ?? null);
        case 'resize': win?.dispatchEvent(new Event('resize')); return true;
        // Stage 2 diagnostics: the sim worker's counters, and a one-tick equivalence check of the worker's packet
        // against this thread's compose() for the current (or a given) clock.
        case 'sim-stats': return sanitize({...(sim?.stats ?? {enabled: false}), composer: beta.composerStats, poseWorker: embedApi()?.poseWorker ?? null, readiness: beta.composerReadiness, timing});
        case 'sim-verify': {
          if (!sim?.stats.ready) throw Error('Sim worker is not ready' + (sim?.stats.error ? ': ' + sim.stats.error : ''));
          const c = controls; if (!c) throw Error('No controls received yet');
          const clock = args.clock ?? c.clock, order = args.order ?? (c.order ?? Infinity);
          const m = await sim.request(c, clock, order, scope.value);
          if (!m.ok) return sanitize({ok: false, reason: m.reason, stack: m.stack ?? null, timing: m.timing, readiness: {worker: m.readiness, main: beta.composerReadiness}});
          const before = {...beta.composerStats, rejected: {...beta.composerStats.rejected}};
          window.HaloSimVerify = true; precomposedRecord = m.record;
          try { beta.update(clock, order, null, c.samplingOptions || {}, {...computeOverlays(c, clock, order), ...completeOverlays(c, {clock, order})}); }
          finally { window.HaloSimVerify = false; precomposedRecord = null; }
          const after = beta.composerStats;
          let recordBytes = null; try { recordBytes = JSON.stringify(m.record).length; } catch { /* size probe only */ }
          return sanitize({ok: true, clock, order: Number.isFinite(order) ? order : null, verified: after.verified - before.verified, mismatches: after.mismatches - before.mismatches, rehydrated: after.rehydrated - before.rehydrated,
            rejected: Object.fromEntries(Object.entries(after.rejected).map(([k, v]) => [k, v - (before.rejected[k] ?? 0)]).filter(([, v]) => v)), lastMismatch: after.mismatches > before.mismatches ? after.lastMismatch : null,
            workerTiming: m.timing, recordBytes, readiness: {worker: m.readiness, main: beta.composerReadiness}, assetsSerial: {worker: m.assetsSerial, main: sim.stats.assetsSerial}});
        }
        default: throw Error('Unknown frame op ' + op);
      }
    }
    handleRequest = async function (m) {
      const reply = (ok, value, error) => post({type: 'response', id: m.id, ok, value, error});
      try {
        const args = m.args || {};
        switch (m.name) {
          case 'prepare': reply(true, await beta.prepare(progress => post({type: 'response-progress', id: m.id, progress}), {scope: args.scope ?? 'film', prepareScene: args.prepareScene !== false})); break;
          case 'frame-op': reply(true, await frameOp(args.op, args.args)); break;
          default: throw Error('Unknown request ' + m.name);
        }
      } catch (error) { reply(false, null, String(error?.message ?? error)); }
    };
    handleCommand = function (m) { try { if (m.name === 'cancelPreparation') embedApi()?.cancelPreparation?.(...(m.args || [])); else if (m.name === 'resize') embedWindow()?.dispatchEvent(new Event('resize')); else if (m.name === 'prefetchFilm') prefetchFilm(m.args?.[0]); } catch (error) { reportError('command ' + m.name, error); } };
    // The page's film switcher asks for a background decode of the film under the pointer (library.js prefetch): this
    // origin keeps its own decoded-film cache, which this frame reads when that film is opened.
    async function prefetchFilm(id) {
      if (!id || id === filmId) return;
      const film = (await window.MCCDesktop.native('catalog')).films.find(f => f.id === id); if (!film) return;
      await window.HaloLibrary.prefetch({...film, filmUrl: toFrameOrigin(film.filmUrl), mapUrl: toFrameOrigin(film.mapUrl), mapMetadataUrl: toFrameOrigin(film.mapMetadataUrl), geometryUrl: film.geometryUrl ? toFrameOrigin(film.geometryUrl) : null});
    }
    // represent (11-28): one more application of the newest controls when the page sent none (paused). The lens flares' host
    // occlusion result arrives after the frame that planned the test; native keeps rendering while the theater is paused, so the
    // next frame draws the flare. Here a paused frame is drawn once per page update, and a newly visible flare never drew.
    // At most 4 per page update so a result that keeps changing cannot spin the paused frame.
    let represents = 0, representsAt = -1;
    const represent = () => { if (!latest || !booted || applying) return false; if (representsAt !== timing.received) { representsAt = timing.received; represents = 0; } if (represents >= 4) return false; represents++; scheduleApply(); return true; };
    window.HaloFrameBoot = {beta, replay, map, timing, sim, get rehearsal() { return {...rehearsal, timer: undefined, active: rehearsal.active ? {...rehearsal.active} : null}; }, get controls() { return controls; }, get embedWindow() { return embedWindow(); }, frameOp, represent};
    booted = true;
    status('ready', {players: replay.players.length, film: replay.film?.sha256 ?? null, map: replay.map?.sha256 ?? null});
    if (latest) scheduleApply(); else postState();
  } catch (error) {
    console.error('3D frame boot failed', error);
    status('error', {message: String(error?.message ?? error), stack: error?.stack ?? null});
  }
})();
