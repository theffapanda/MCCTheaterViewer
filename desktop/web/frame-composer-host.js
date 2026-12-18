/* Runs the composer (animated-beta.js) without a renderer, in any realm: the 3D frame's sim worker
 * (frame-sim-worker.js; docs/threading-plan.md, Stage 2) and the headless equivalence test
 * (desktop/tests/test-sim-worker-equivalence.mjs). animated-beta.js is unchanged apart from two hooks:
 * HaloAnimatedBeta.attach() runs against the document stubs installed here (the hidden controls
 * frame.html has, a stage, a note, an embed iframe that never loads), update() composes the packet and
 * stops where it would submit it to the renderer, and hooks.composed receives the compose() result.
 *
 * A composed packet is a view over this realm's replay (track objects, the equipment table, the
 * recorder fire simulation, closures over the composer's timelines). dehydrate() turns it into the
 * structured-cloneable record the render thread rehydrates against its own copies (animated-beta.js
 * rehydrate): tracks become ids, replay-owned and composer-owned members are dropped and re-attached
 * there, closures are rebuilt there. normalize()/compare() are the equivalence checks used by the test,
 * by frame-boot's verify mode and by the sim-verify frame op. */
(function (root) {
  'use strict';
  const SCOPE_OPTIONS = ['recorded', 'unzoomed', 'level1', 'level2'];
  function element(tag, id = null) {
    const options = tag === 'select' ? SCOPE_OPTIONS.map(value => ({value, disabled: false})) : [];
    const node = {tagName: String(tag).toUpperCase(), id, hidden: false, textContent: '', value: tag === 'select' ? 'recorded' : '', disabled: false, title: '', className: '', src: '', style: {}, contentWindow: null, onload: null, onclick: null, options, children: [],
      classList: {toggle() { return false; }, add() {}, remove() {}, contains() { return false; }},
      setAttribute(name, value) { (node.attributes ??= {})[name] = String(value); }, getAttribute(name) { return node.attributes?.[name] ?? null; }, removeAttribute(name) { delete node.attributes?.[name]; },
      addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
      append(...nodes) { node.children.push(...nodes); }, appendChild(child) { node.children.push(child); return child; }, remove() {},
      querySelector(selector) { const m = /option\[value="([^"]+)"\]/.exec(selector); return m ? options.find(o => o.value === m[1]) ?? null : null; },
      querySelectorAll() { return []; }, getBoundingClientRect() { return {left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0}; }};
    return node;
  }
  // The document animated-beta.js reads: frame.html's hidden controls plus anything created on demand.
  function createDocument() {
    const byId = new Map([['animatedBeta', element('button', 'animatedBeta')], ['scopeReview', element('select', 'scopeReview')], ['preparePlaybackStatus', element('span', 'preparePlaybackStatus')]]);
    return {stub: true, byId, hidden: false, readyState: 'complete', getElementById(id) { if (!byId.has(id)) byId.set(id, element('div', id)); return byId.get(id); }, createElement(tag) { return element(tag); }, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, removeEventListener() {}, body: element('body'), documentElement: element('html')};
  }
  // Installs the globals a worker or node realm lacks. A realm with a real document keeps it.
  function installRealm(realm = root) {
    if (!realm.window) realm.window = realm;
    if (!realm.document) realm.document = createDocument();
    if (!realm.requestAnimationFrame) realm.requestAnimationFrame = callback => setTimeout(() => callback(performance.now()), 0);
    if (!realm.cancelAnimationFrame) realm.cancelAnimationFrame = id => clearTimeout(id);
    if (!realm.Event) realm.Event = class Event { constructor(type, init = {}) { this.type = type; Object.assign(this, init); } };
    if (!realm.CustomEvent) realm.CustomEvent = class CustomEvent extends realm.Event { constructor(type, init = {}) { super(type, init); this.detail = init.detail ?? null; } };
    if (!realm.localStorage) realm.localStorage = {getItem() { return null; }, setItem() {}, removeItem() {}};
    if (typeof realm.addEventListener !== 'function') { realm.addEventListener = () => {}; realm.removeEventListener = () => {}; realm.dispatchEvent = () => true; }
    return realm.document;
  }
  // frame-boot.js computeOverlays(): the world overlays of a tick from this realm's replay. `vehicles`
  // undefined samples this realm's HaloVisibleVehicleTimeline (null where the caller supplies them).
  function sampleOverlays({replay, objectiveData, controls: c, clock, order, vehicles}) {
    const o = c.overlays || {}, s = c.samplingOptions || {};
    const sampled = root.HaloReplayOverlaySampling.sample({replay, clock, order: order ?? Infinity, rate: replay.rate.value, interpolate: s.interpolate !== false, samplingOptions: s,
      showSpawnPoints: !!o.showSpawnPoints, showProjectiles: o.showProjectiles !== false, showTracers: !!o.showTracers, showBlasts: !!o.showBlasts, showRanges: !!o.showRanges, showVitals: !!o.showVitals, showHill: !!o.showHill,
      cleanFeed: !!c.presentation?.cleanFeed, playerInfo: c.presentation?.playerInfo !== false, objectiveData, tracers: o.tracers, vitals: o.vitals, vehicles});
    return {...sampled, dollyPath: !!o.dollyPath, orbitOverlay: o.orbitOverlay ?? null};
  }
  // The overlays as sent between realms: the vehicle frame (lazy node poses, recompose closures) and the
  // film's detonation table (a replay reference) are re-attached by the receiver, and the environment
  // sample (deterministic, 60 KB a tick, cheap) is taken again there rather than deserialized.
  function detachOverlays(overlays) { const {vehicles, detonations, environment, ...rest} = overlays; void vehicles; void detonations; void environment; return rest; }
  // The environment sample compose() takes for a tick (replay-overlay-sampling.js and compose() agree on the flag).
  function sampleEnvironment(replay, clock, order, showSpawnPoints) { return root.HaloEnvironment?.sample(replay.environment, clock, order, replay.mapVariant, !!showSpawnPoints); }
  // The controls members that change a composed packet beyond its clock. Per-tick members stay out: the
  // page's pipeline object carries a render sequence and clock (only its epoch reaches the packet), the
  // follow/orbit camera, the orbit overlay payload, tracer and vital rows and the visuals exposure are
  // patched into the packet at application (completeOverlays, animated-beta.js rehydrate).
  function controlsKey(c, scopeValue = null) {
    const o = c.overlays || {};
    return JSON.stringify([c.mode ?? 'off', c.selectedPlayer ?? null, c.detailedPlayers !== false, c.firstPersonFov ?? null, c.vehicleFov ?? null, c.visuals?.url ?? null, c.visuals?.revision ?? null, !!c.visuals?.pending, c.pipeline?.epoch ?? null,
      c.presentation?.cleanFeed === true, c.presentation?.playerInfo !== false, c.presentation?.revision ?? 0, scopeValue, c.samplingOptions ?? null, c.beanFun ?? null, !!c.backgroundAllowed, !!c.transportRunning,
      !!o.showVitals, o.showProjectiles !== false, !!o.showTracers, !!o.showBlasts, !!o.showRanges, !!o.showSpawnPoints, !!o.showHill, !!c.multiView?.active]);
  }
  // The receiver's overlays for a worker tick: its own vehicle frame and detonation table, and the page
  // inputs of the application tick (dolly path, orbit overlay payload, tracer and vital rows when sent).
  function completeOverlays(controls, ahead, {replay, vehicles} = {}) {
    const o = controls.overlays || {}, spawnPoints = !!o.showSpawnPoints && !controls.presentation?.cleanFeed;
    return {...(ahead.overlays || {}), vehicles: vehicles !== undefined ? vehicles : root.HaloVisibleVehicleTimeline?.sample(ahead.clock, ahead.order) ?? null, detonations: replay?.detonations ?? [],
      environment: sampleEnvironment(replay, ahead.clock, ahead.order, spawnPoints), dollyPath: !!o.dollyPath, orbitOverlay: o.orbitOverlay ?? null,
      ...(o.tracers !== undefined ? {tracers: o.tracers} : {}), ...(o.vitals !== undefined ? {vitals: o.vitals} : {})};
  }
  // The composer attached to this realm's replay. `controls()` returns the newest controls message
  // (animated-beta-client.js controlsMessage) and `assets` the scene-source assets the renderer realm
  // loaded (device, weapon-state) so both composers read the same inputs.
  function attach(replay, map, {controls, assets = {}, objectiveData = null, prototype = null, realm = root} = {}) {
    installRealm(realm);
    if (prototype && realm.HaloPrototype !== prototype) { try { realm.HaloPrototype = prototype; } catch { /* frozen in a page */ } }
    const document = realm.document, stage = element('div', 'stage');
    const scope = document.getElementById('scopeReview');
    const presentation = {cleanFeed: false, playerInfo: true, revision: 0};
    realm.HaloPresentation = {get cleanFeed() { return presentation.cleanFeed; }, get playerInfo() { return presentation.playerInfo; }, get revision() { return presentation.revision; }};
    realm.HaloTransport = {running: false};
    realm.HaloMultiView = undefined;
    realm.HaloReplayAudio = {setEffectSounds() { return true; }, setDeviceEffects() { return false; }};
    let current = null, composed = null, visuals = null, visualsSource = null;
    const hooks = {
      prepareCameraResources: async () => {},
      deviceAssets: () => assets.deviceAssets ?? null,
      weaponStateAssets: () => assets.weaponStateAssets ?? null,
      visuals: () => visuals,
      selectedPlayer: () => current?.selectedPlayer ?? null,
      playing: () => !!current?.playing,
      backgroundAllowed: () => current ? !!current.backgroundAllowed : true,
      detailedPlayers: () => current ? current.detailedPlayers !== false : true,
      firstPersonFovHorizontal: () => current?.firstPersonFov ?? undefined,
      vehicleFovHorizontal: () => current?.vehicleFov ?? null,
      beanFun: () => current?.beanFun ?? {},
      invalidate() {}, onPresent() {}, onEnable() {},
      composed(result) { composed = result; }
    };
    const beta = realm.HaloAnimatedBeta.attach(replay, map, stage, hooks);
    function applyMode(c) {
      const mode = c.mode ?? 'off';
      if (mode === 'first') { if (!beta.enabled || beta.following || beta.orbiting) beta.enable(); }
      else if (mode === 'follow') { if (!beta.following) beta.enableFollow(() => current?.follow ?? null); }
      else if (mode === 'orbit') { if (!beta.orbiting) beta.enableOrbit(() => current?.orbit ?? null); }
      else if (beta.enabled) beta.disable();
    }
    // One tick: the packet compose() builds for `clock`/`order` under these controls, or {reason}.
    function compute(c, clock, order = Infinity, {scopeValue = null, vehicles, overlays: given} = {}) {
      current = c;
      if (c.visuals !== visualsSource) { visualsSource = c.visuals; visuals = c.visuals ? {...c.visuals} : null; }
      realm.HaloFramePipeline = c.pipeline ?? undefined;
      if (c.presentation) Object.assign(presentation, c.presentation);
      realm.HaloTransport.running = !!c.transportRunning;
      if (typeof scopeValue === 'string' && SCOPE_OPTIONS.includes(scopeValue) && scope.value !== scopeValue) scope.value = scopeValue;
      applyMode(c);
      const overlays = given ?? (c.mode === 'off' ? {} : sampleOverlays({replay, objectiveData, controls: c, clock, order, vehicles}));
      composed = null;
      const started = performance.now();
      beta.update(clock, order, null, c.samplingOptions || {}, overlays);
      const composeMs = performance.now() - started;
      const result = composed;
      // Without a packet, the composer's reason is what it wrote on its note (animated-beta.js update()).
      const note = stage.children.find(n => n.className === 'animated-beta-note');
      return {clock, order, overlays, composed: result && !result.reason ? result : null, reason: result?.reason ?? (result ? null : (beta.enabled ? note?.textContent || 'not-composed' : 'mode-off')), composeMs, readiness: beta.composerReadiness};
    }
    return {beta, stage, scope, document, compute, get controls() { return current; }, get readiness() { return beta.composerReadiness; }, setVisualsSource(v) { visualsSource = v; visuals = v ? {...v} : null; }};
  }
  // A decoded replay track (state.js samples carry a reference to theirs): sent as its id.
  const isTrack = v => v !== null && typeof v === 'object' && Number.isInteger(v.id) && Array.isArray(v.positions) && Array.isArray(v.start) && 'lifetime' in v;
  // A decoded film projectile (projectiles.js samples carry a reference to theirs), sent as {__projectile: index, datum, start}:
  // both realms decode the same film. 12-17: five in flight made 816 of a message's 929 KB (73 MB/s of garbage on the render
  // thread), and their copies missed every cache the receiver keys by the film's own object.
  function projectileIndex(list) {
    if (!Array.isArray(list)) return null;
    let index = projectileIndexes.get(list);
    if (!index || index.length !== list.length) { index = {length: list.length, at: new Map(list.map((p, i) => [p, i]))}; projectileIndexes.set(list, index); }
    return index.at;
  }
  const projectileIndexes = new WeakMap();
  const projectileMarker = (p, i) => ({__projectile: i, datum: p.datum ?? null, start: Array.isArray(p.start) ? p.start.slice(0, 2) : null});
  // The receiver's own projectile for a marker, or null when its film does not hold that projectile there.
  function projectileOf(list, m) { const p = list?.[m.__projectile]; return p && (p.datum ?? null) === m.datum && (p.start?.[0] ?? null) === (m.start?.[0] ?? null) && (p.start?.[1] ?? null) === (m.start?.[1] ?? null) ? p : null; }
  // Deep copy with every replay track replaced by {__track: id}. Plain data otherwise (the packet holds
  // no typed arrays or class instances apart from the members dehydrate() removes first).
  // paths (optional): every marker's key path from the root is appended, so the receiver patches those slots without a walk
  // (11-22: the receiver's walk over the ~110 KB record cost 0.31 ms a tick). A shared object is copied once; its markers are
  // listed under the first path that reached it, and the copy is shared by the receiver as well.
  function detachTracks(value, seen = new Map(), path = null, paths = null, projectiles = null) {
    if (value === null || typeof value !== 'object') return value;
    if (isTrack(value)) { if (paths && path) paths.push(path.slice()); return {__track: value.id}; }
    const shot = projectiles?.get(value); if (shot !== undefined) { if (paths && path) paths.push(path.slice()); return projectileMarker(value, shot); }
    if (seen.has(value)) return seen.get(value);
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value;
    if (Array.isArray(value)) { const out = []; seen.set(value, out); for (let i = 0; i < value.length; i++) { if (path) path.push(i); out.push(detachTracks(value[i], seen, path, paths, projectiles)); if (path) path.pop(); } return out; }
    if (value instanceof Map || value instanceof Set) throw Error('Composed packet holds a ' + value.constructor.name);
    const out = {}; seen.set(value, out);
    for (const key of Object.keys(value)) { const v = value[key]; if (typeof v === 'function') throw Error('Composed packet holds a function at ' + key); if (path) path.push(key); out[key] = detachTracks(v, seen, path, paths, projectiles); if (path) path.pop(); }
    return out;
  }
  // The inverse, over the receiver's replay: `track(id)` returns its track object or null.
  // In place: the receiver owns the structured-cloned record, so the markers are replaced where they sit instead of rebuilding
  // the graph (11-22 run 35: the rebuild was 0.34 ms a tick of the frame's 11.6 plus its garbage). Shared references stay shared.
  function attachTracks(value, track, seen = new Set(), paths = null, projectile = null) {
    if (Array.isArray(paths)) {
      for (const p of paths) {
        let o = value, k = 0; for (; k < p.length - 1 && o !== null && typeof o === 'object'; k++) o = o[p[k]];
        if (o === null || typeof o !== 'object' || p.length === 0) continue;
        const slot = p[p.length - 1], m = o[slot]; if (m !== null && typeof m === 'object') { if (Number.isInteger(m.__track)) o[slot] = track(m.__track); else if (projectile && Number.isInteger(m.__projectile)) o[slot] = projectile(m); }
      }
      return value;
    }
    if (value === null || typeof value !== 'object') return value;
    if (value.__track !== undefined && Number.isInteger(value.__track) && Object.keys(value).length === 1) return track(value.__track);
    if (projectile && Number.isInteger(value.__projectile)) return projectile(value);
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value;
    if (seen.has(value)) return value;
    seen.add(value);
    if (Array.isArray(value)) { for (let i = 0; i < value.length; i++) value[i] = attachTracks(value[i], track, seen, null, projectile); return value; }
    for (const key in value) value[key] = attachTracks(value[key], track, seen, null, projectile);
    return value;
  }
  // The transferable form of a compose() result. Everything the receiver owns a copy of is replaced
  // (tracks, the recorder simulation, the equipment table, scene assets); closures are described.
  function dehydrate(composed, {readiness = null, assetsSerial = null, projectiles = null} = {}) {
    const frame = composed.frame, f = {...frame};
    delete f.recorderFire; delete f.equipment; delete f.rate; delete f.weaponState; delete f.visuals; delete f.weaponProfile;
    delete f.orbitOverlay; delete f.followCamera; delete f.orbitCamera;
    // Terms the pose pass writes into the packet during a draw (preview.js pose()); a freshly composed packet has none.
    for (const name of POSE_WRITTEN) delete f[name];
    f.nativeDevices = frame.nativeDevices ? {tick: frame.nativeDevices.tick, states: frame.nativeDevices.states} : null;
    f.weaponPowerHistory = Object.fromEntries(Object.entries(frame.weaponPowerHistory || {}).map(([id, slots]) => [id, Object.fromEntries(Object.entries(slots || {}).map(([slot, h]) => [slot, {weaponTagIndex: h.weaponTagIndex, since: h.since}]))]));
    // Ground-weapon rows (27 KB a tick) are re-sampled by the receiver as well (animated-beta.js rehydrate).
    if (frame.overlays) { f.overlays = detachOverlays(frame.overlays); delete f.overlays.groundWeapons; }
    const s = composed.scope;
    const trackPaths = [];
    return {schema: 'halo3-composed-frame/v1', clock: frame.clock, order: frame.order, readiness, assetsSerial, frame: detachTracks(f, new Map(), [], trackPaths, projectileIndex(projectiles)), trackPaths,
      trackId: composed.track.id, bodyTrackId: composed.bodyTrack.id, death: !!composed.death,
      weaponProfileId: composed.weaponProfile?.id ?? null, profileId: composed.profile?.id ?? null, selectedProfileId: composed.selectedProfile?.id ?? null,
      scope: s ? {zoomSupported: !!s.zoomSupported, zoomIdentity: s.zoomIdentity ?? null, levels: s.zoomDefinition?.levels ?? null} : null};
  }
  // Comparable form of a packet: functions by their presence, replay tracks by id, cycles cut (shared
  // references are expanded in place, since structured cloning and rehydration may or may not keep them).
  function normalize(value, ancestors = new Set(), path = '') {
    if (value === null || typeof value !== 'object') return typeof value === 'function' ? '[function]' : typeof value === 'number' && Number.isNaN(value) ? '[NaN]' : value;
    if (ancestors.has(value)) return '[cycle]';
    if (ArrayBuffer.isView(value)) return Array.from(value);
    if (isTrack(value)) return {__track: value.id};
    ancestors.add(value);
    try {
      if (Array.isArray(value)) return value.map((v, i) => normalize(v, ancestors, path + '[' + i + ']'));
      if (value instanceof Map) return {__map: [...value].map(([k, v], i) => [normalize(k, ancestors, path + '.k' + i), normalize(v, ancestors, path + '.v' + i)])};
      if (value instanceof Set) return {__set: [...value].map((v, i) => normalize(v, ancestors, path + '.s' + i))};
      const out = {};
      for (const key of Object.keys(value).sort()) { const v = value[key]; if (v === undefined) continue; out[key] = normalize(v, ancestors, path + '.' + key); }
      return out;
    } finally { ancestors.delete(value); }
  }
  // First differing path between two normalized values, or null when equal.
  function firstDifference(a, b, path = '') {
    if (a === b) return null;
    if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return {path: path || '(root)', a: describe(a), b: describe(b)};
    if (Array.isArray(a) !== Array.isArray(b)) return {path: path || '(root)', a: describe(a), b: describe(b)};
    if (Array.isArray(a)) { if (a.length !== b.length) return {path: path + '.length', a: a.length, b: b.length}; for (let i = 0; i < a.length; i++) { const d = firstDifference(a[i], b[i], path + '[' + i + ']'); if (d) return d; } return null; }
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of [...keys].sort()) { const d = firstDifference(a[key], b[key], path + '.' + key); if (d) return d; }
    return null;
  }
  function describe(v) { if (typeof v === 'object' && v !== null) { try { const s = JSON.stringify(v); return s.length > 160 ? s.slice(0, 160) + '…' : s; } catch { return '[object]'; } } return v; }
  // Frame members whose identity the renderer relies on; checked separately from content.
  const IDENTITY_MEMBERS = ['recorderFire', 'equipment', 'rate', 'weaponState', 'visuals', 'weaponProfile'];
  // Members the pose pass writes into a packet while drawing it, and the worker's pose records: not composed content.
  const POSE_WRITTEN = ['nativeBodyStance', 'nativeAimYaw', 'nativeLanding', 'nativeLocomotion', 'nativeBodyHistory', 'workerPoses', 'workerFpPoses'];
  // The packet without its identity members (compared by reference below, never walked: the recorder
  // simulation and the vehicle frame hold lazy state that a walk would evaluate).
  function contentView(frame) {
    const f = {...frame};
    for (const name of IDENTITY_MEMBERS) delete f[name];
    for (const name of POSE_WRITTEN) delete f[name];
    if (f.nativeDevices) f.nativeDevices = {tick: f.nativeDevices.tick, states: f.nativeDevices.states};
    // The environment and ground-weapon samples stay in the content compare (the receiver re-samples them; both must agree).
    if (f.overlays) f.overlays = {...detachOverlays(f.overlays), environment: f.overlays.environment, groundWeapons: f.overlays.groundWeapons};
    return f;
  }
  function compareFrames(expected, actual) {
    const diff = firstDifference(normalize(contentView(expected)), normalize(contentView(actual)));
    const identity = [];
    for (const name of IDENTITY_MEMBERS) if (expected[name] !== actual[name] && !(expected[name] == null && actual[name] == null)) identity.push(name);
    for (let i = 0; i < Math.max(expected.tracks?.length ?? 0, actual.tracks?.length ?? 0); i++) if (expected.tracks?.[i] !== actual.tracks?.[i]) { identity.push('tracks[' + i + ']'); break; }
    for (const id of Object.keys(expected.deaths || {})) if (expected.deaths[id]?.track !== actual.deaths?.[id]?.track) { identity.push('deaths.' + id + '.track'); break; }
    if (!!expected.nativeDevices !== !!actual.nativeDevices || expected.nativeDevices && (expected.nativeDevices.assets !== actual.nativeDevices.assets || normalize(expected.nativeDevices.placements) === undefined || firstDifference(normalize(expected.nativeDevices.placements), normalize(actual.nativeDevices.placements)))) identity.push('nativeDevices.assets/placements');
    if (expected.overlays?.vehicles !== actual.overlays?.vehicles && !(expected.overlays?.vehicles == null && actual.overlays?.vehicles == null)) identity.push('overlays.vehicles');
    if (expected.overlays?.detonations !== actual.overlays?.detonations) identity.push('overlays.detonations');
    return {equal: !diff && !identity.length, diff, identity};
  }
  root.HaloComposerHost = {POSE_WRITTEN, installRealm, createDocument, attach, sampleOverlays, detachOverlays, sampleEnvironment, completeOverlays, controlsKey, isTrack, detachTracks, attachTracks, projectileOf, dehydrate, normalize, firstDifference, compareFrames};
})(globalThis);
