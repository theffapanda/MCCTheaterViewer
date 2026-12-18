/* Sim worker of the isolated 3D frame (docs/threading-plan.md, Stage 2). While the render thread
 * (frame.html: frame-boot.js, animated-beta.js, slice/embed.html) draws tick N, this worker computes the
 * pure-data work of the tick the frame predicts it will draw next: the world overlays
 * (replay-overlay-sampling.js), the frame packet (animated-beta.js compose(), run here through
 * frame-composer-host.js against document stubs) and, step 2, the third-person body pose of every living
 * Spartan (slice/actor-pose.js through slice/actor-pose-host.js on bone-only rigs: facing, stance, airborne
 * arc, landing blend, clip pose, helmet, ground fitting), shipped as one bone-transform array per actor.
 * It owns its own copy of the decoded replay (read from this origin's IndexedDB cache) and builds the same
 * replay services (frame-services.js), composer state and pose assets (libraries, body data, biped camera,
 * grounding profiles, map mesh collision, the local scene's collision surfaces, the placed-object triangles
 * the render thread exports) from it. The film is deterministic, so what it computes for a tick equals what
 * the render thread would compute; the render thread rehydrates the packet over its own replay
 * (animated-beta.js rehydrate), applies the bone arrays whose support world matches its own, and falls back
 * to computing itself whenever the inputs differ (seek, pause, selection, module readiness, scene assets).
 *
 * Messages in: {type:'init', prototype, buildIdentity, cacheKey, filmSha256, mapSha256, geometryUrl, map} (or
 * `replay` inline); {type:'assets', serial, deviceAssets, weaponStateAssets, sceneUrl}; {type:'support',
 * triangles, signature}; {type:'tick', seq, clock, order, controls, scopeValue, key, oneShot, motionTracks,
 * motionResend}. motionTracks names the lives (track ids) whose native player motion (actor-pose.js
 * nativePlayerPosition, the first-person eye of the presented view and of every multi-view tile) this worker
 * simulates; the answer's `motion` carries their state at the clock and the rows simulated since the last
 * shipment (transferred), which the render thread mirrors (ShippedPlayerMotion) instead of stepping itself.
 * Messages out: {type:'ready'|'pose-ready'|'error'|'tick'}; a tick answer carries the dehydrated record, the
 * pose records by track id (transferred buffers), the composer readiness and this worker's assets serial, or
 * ok:false with a reason. */
'use strict';
self.window = self;
// The page library scripts the composer and the overlay sampler read through globals (frame.html loads
// the same files for the render thread). Renderer, HUD, map and UI scripts are not needed here.
const SCRIPTS = ['state.js', 'roster.js', 'game-mode-state.js', 'interactions.js', 'halo3-quantization.js', 'vehicle-camera.js', 'vehicle-motion.js', 'vehicle-playback.js', 'map-variant.js', 'environment.js',
  'projectiles.js', 'combat-overlays.js', 'tracers.js', 'objectives.js', 'scoreboard.js', 'native-scoreboard-font.js', 'native-scoreboard.js', 'weapon-actions.js', 'frame-windows.js', 'spartan-laser-state.js',
  'plasma-pistol-state.js', 'sentinel-input-state.js', 'ground-weapons.js', 'animated-beta.js', 'replay-overlay-sampling.js', 'frame-services.js', 'frame-composer-host.js'];
let host = null, replay = null, objectiveData = null;
const assets = {deviceAssets: null, weaponStateAssets: null};
let assetsSerial = 0;
const queue = [];
let booting = false;
// Step 2 state: the pose world is built after the first composed packet names the weapon profiles.
let poseWorld = null, poseBuild = null, poseError = null, geometryUrl = null, sceneUrl = null, sceneSerial = 0, pendingSupport = null, pendingMachines;
const fetchJson = async url => { const r = await fetch(url); if (!r.ok) throw Error(url + ' ' + r.status); return r.json(); };
const fetchBuffer = async url => { const r = await fetch(url); if (!r.ok) throw Error(url + ' ' + r.status); return r.arrayBuffer(); };
self.onmessage = event => { const m = event.data; if (!m || typeof m !== 'object') return; if (m.type === 'init') boot(m).catch(error => post({type: 'error', where: 'boot', message: String(error?.message ?? error), stack: error?.stack ?? null})); else if (!host) queue.push(m); else handle(m); };
function post(message, transfer) { self.postMessage(message, transfer); }
// The decoded replay the frame saved in this origin's IndexedDB cache (library.js saveCache), read here
// so the render thread never serializes its 300 MB copy. A test realm passes the replay in the init message.
function cachedReplay(key) {
  return new Promise((resolve, reject) => {
    // Same version and stores as library.js cacheDB (version 3 adds 'recent'); an older version here fails to open.
    const r = indexedDB.open('mcc-theater-beta', 3);
    r.onupgradeneeded = () => { const store = r.result.objectStoreNames.contains('replays') ? r.transaction.objectStore('replays') : r.result.createObjectStore('replays', {keyPath: 'key'}); if (!store.indexNames.contains('saved')) store.createIndex('saved', 'saved'); if (!r.result.objectStoreNames.contains('recent')) r.result.createObjectStore('recent', {keyPath: 'key'}); };
    r.onsuccess = () => { const db = r.result; try { const g = db.transaction('replays').objectStore('replays').get(key); g.onsuccess = () => { db.close(); resolve(g.result?.replay ?? null); }; g.onerror = () => { db.close(); reject(g.error); }; } catch (error) { db.close(); reject(error); } };
    r.onerror = () => reject(r.error);
  });
}
async function boot(m) {
  if (booting) return; booting = true;
  self.HaloPrototype = Object.freeze({...(m.prototype || {})});
  if (m.buildIdentity) self.HaloBuildIdentity = m.buildIdentity;
  geometryUrl = m.geometryUrl ?? null;
  importScripts(...SCRIPTS);
  self.HaloComposerHost.installRealm(self);
  const readStarted = performance.now();
  replay = m.replay ?? (m.cacheKey && typeof indexedDB !== 'undefined' ? await cachedReplay(m.cacheKey) : null);
  if (!replay) throw Error('Decoded replay unavailable to the sim worker (no cached copy for ' + m.cacheKey + ')');
  if (m.filmSha256 && replay.film?.sha256 !== m.filmSha256 || m.mapSha256 && replay.map?.sha256 !== m.mapSha256) throw Error('Cached replay identity differs from the frame\'s');
  const replayReadMs = performance.now() - readStarted;
  // Same as frame-boot.js: this worker shares the frame's process heap cage and never reads unit-physics-input
  // records (frame-services.js dropPhysicsRecords), and both realms must hold the same records.
  self.HaloFrameServices.dropPhysicsRecords(replay);
  self.HALO_REPLAY = replay;
  replay.rate.value = 60;
  const services = await self.HaloFrameServices.install(replay);
  objectiveData = services.objectiveData;
  host = self.HaloComposerHost.attach(replay, m.map, {controls: () => host?.controls ?? null, assets, objectiveData, prototype: self.HaloPrototype, realm: self});
  post({type: 'ready', players: replay.players.length, readiness: host.readiness, replayReadMs, bootMs: performance.now() - readStarted});
  for (const queued of queue.splice(0)) handle(queued);
}
// The pose world: assets, map mesh collision, then the scene's collision surfaces and placed-object triangles as they arrive.
function ensurePoseWorld(profiles) {
  // Default on since 2026-11-18 (docs/threading-plan.md Stage 2 step 2): verified exact in the app with the per-model
  // support export (0 mismatches, ~1.4 ms off the render thread's pose block); HaloPrototype.simWorkerPoses=false opts out.
  if (poseBuild || poseError || self.HaloPrototype?.simWorkerPoses === false || !profiles?.length) return;
  poseBuild = (async () => {
    const started = performance.now();
    const P = await import('./slice/actor-pose-host.js');
    const poseAssets = await P.loadPoseAssets({profiles, mapSha256: replay.map.sha256, fetchJson});
    const mapCollision = geometryUrl ? P.mapMeshCollision(await fetchJson(geometryUrl)) : null;
    const world = P.createActorPoseWorld({hostWindow: {HaloHost: self, HaloPrototype: self.HaloPrototype, slicePreview: {}}, replay, mapSha256: replay.map.sha256, assets: poseAssets, mapCollision, collisionSource: null});
    world.host = P; poseWorld = world;
    applyScene(); applySupport(); applyMachines();
    post({type: 'pose-ready', buildMs: performance.now() - started, profiles: poseAssets.weaponBundles.size, bones: poseAssets.bodyBase.bones.length, mapCollision: !!mapCollision});
  })().catch(error => { poseError = String(error?.message ?? error); post({type: 'error', where: 'pose-world', message: poseError, stack: error?.stack ?? null}); });
}
function applyScene() {
  if (!poseWorld) return;
  const serial = ++sceneSerial, url = sceneUrl;
  if (!url) { poseWorld.setCollision(null); return; }
  poseWorld.host.sceneCollisionSource(url, {fetchJson, fetchBuffer}).then(source => { if (serial === sceneSerial) poseWorld.setCollision(source); }).catch(error => post({type: 'error', where: 'scene-collision', message: String(error?.message ?? error), stack: error?.stack ?? null}));
}
function applySupport() { if (poseWorld && pendingSupport) poseWorld.setEnvironmentModels(pendingSupport.models, pendingSupport.signature); }
// Device machine rows (the render thread's machine scene) wait for the pose world and this scene's device assets.
function applyMachines() {
  if (!poseWorld || pendingMachines === undefined) return;
  if (pendingMachines?.rows?.length && !assets.deviceAssets) return;
  poseWorld.setMachineSupport(pendingMachines, assets.deviceAssets);
  if (poseWorld.state.machineError) post({type: 'error', where: 'machine-support', message: poseWorld.state.machineError, stack: null});
}
function handle(m) {
  if (m.type === 'assets') { assetsSerial = m.serial; assets.deviceAssets = m.deviceAssets ?? null; assets.weaponStateAssets = m.weaponStateAssets ?? null; if ((m.sceneUrl ?? null) !== sceneUrl) { sceneUrl = m.sceneUrl ?? null; applyScene(); } applyMachines(); return; }
  if (m.type === 'machines') { pendingMachines = m.rows ?? null; applyMachines(); return; }
  if (m.type === 'support') { pendingSupport = {models: m.models ?? null, signature: m.signature ?? 'none'}; applySupport(); return; }
  if (m.type !== 'tick') return;
  const started = performance.now();
  const answer = {type: 'tick', seq: m.seq, key: m.key, clock: m.clock, order: m.order, oneShot: !!m.oneShot, ok: false, reason: null, record: null, poses: null, readiness: host.readiness, assetsSerial, timing: null};
  const transfer = [];
  try {
    const r = host.compute(m.controls, m.clock, m.order, {scopeValue: m.scopeValue});
    answer.readiness = r.readiness;
    const dehydrateStarted = performance.now();
    // The packet carries the overlays it was composed with (frame.overlays); nothing is sent twice.
    if (r.composed) { answer.record = self.HaloComposerHost.dehydrate(r.composed, {readiness: r.readiness, assetsSerial, projectiles: self.HaloPrototype?.simWorkerProjectileRefs === false ? null : replay.projectiles}); answer.ok = true; }
    else answer.reason = r.reason ?? 'not-composed';
    const poseStarted = performance.now();
    if (r.composed) {
      ensurePoseWorld(r.composed.authoredProfiles);
      if (poseWorld) {
        try {
          // The watched lives (motionTracks: the presented view and the multi-view tiles) get their first-person poses too.
          const poses = poseWorld.poseFrame(r.composed.frame, {fpTracks: Array.isArray(m.motionTracks) ? m.motionTracks : null}), byTrack = {}, fpByTrack = {};
          for (const p of poses) if (p.status === 'posed') { if (p.fp) { fpByTrack[p.trackId] = p.fp; transfer.push(p.fp.poses.buffer); delete p.fp; } byTrack[p.trackId] = p; transfer.push(p.transforms.buffer); }
          if (Object.keys(fpByTrack).length) answer.fpPoses = fpByTrack; if (poseWorld.firstPersonError) answer.fpError = poseWorld.firstPersonError;
          answer.poses = byTrack; answer.poseCount = Object.keys(byTrack).length; answer.supportKey = poseWorld.supportKey();
        } catch (error) { answer.poseError = String(error?.message ?? error); answer.poseStack = error?.stack ?? null; }
      }
    }
    const motionStarted = performance.now();
    // The watched lives' native motion at this clock (their simulations are the body poses' withOwnerSim ones).
    if (r.composed && poseWorld && Array.isArray(m.motionTracks) && m.motionTracks.length) {
      try {
        if (m.motionResend) poseWorld.system.nativeMotionResend(m.motionResend);
        const shipment = poseWorld.system.nativeMotionShipment(m.motionTracks, m.clock, r.composed.frame.tracks, m.motionHandover);
        motionBehind = m.oneShot ? motionBehind : {ids: m.motionTracks, clock: m.clock};
        answer.motion = {clock: shipment.clock, byTrack: shipment.byTrack}; transfer.push(...shipment.transfer);
      } catch (error) { answer.motionError = String(error?.message ?? error); answer.motionStack = error?.stack ?? null; }
    }
    answer.timing = {composeMs: r.composeMs, dehydrateMs: poseStarted - dehydrateStarted, poseMs: motionStarted - poseStarted, motionMs: performance.now() - motionStarted, totalMs: performance.now() - started};
  } catch (error) { answer.ok = false; answer.reason = 'error: ' + String(error?.message ?? error); answer.stack = error?.stack ?? null; }
  try { post(answer, transfer); }
  catch (error) { post({...answer, ok: false, record: null, poses: null, reason: 'clone: ' + String(error?.message ?? error)}); }
  continueMotion();
}
// The watched lives' catch-up after a jump, in short slices between the tick requests (each slice is its own message, so a
// request that arrived meanwhile is answered first). Stops once every watched life has reached the last clock asked for.
const MOTION_SLICE_MS = 2.5;
let motionBehind = null, motionQueued = false;
const motionPump = new MessageChannel();
motionPump.port1.onmessage = () => {
  motionQueued = false;
  const b = motionBehind; if (!b || !poseWorld) return;
  let behind = false; try { behind = poseWorld.system.nativeMotionContinue(b.ids, b.clock, MOTION_SLICE_MS); } catch { behind = false; }
  if (behind) continueMotion(); else if (motionBehind === b) motionBehind = null;
};
function continueMotion() { if (motionBehind && poseWorld && !motionQueued && self.HaloPrototype?.motionHandover !== false) { motionQueued = true; motionPump.port2.postMessage(0); } }
