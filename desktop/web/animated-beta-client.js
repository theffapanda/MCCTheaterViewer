/* Page side of the isolated 3D frame (docs/threading-plan.md, Stage 1). Behind a flag
 * (?isolatedFrame=1 or HaloPrototype.isolatedFrame) app.js attaches this instead of HaloAnimatedBeta.
 * It creates the frame.html iframe at https://mcc-theater-3d.local (its own renderer process), posts the
 * controls animated-beta.js reads through its hooks once per tick, and keeps a mirror of what the page
 * reads back: the slicePreview members (window.HaloAnimatedFrameApi), HaloAnimatedPresentation,
 * HaloFrameHandoff, HaloFrameTrace, HaloPlaybackPreparation, and the attach() result's surface. The
 * frame's events are re-dispatched on this window; effect-sound schedules go to HaloReplayAudio. */
(function () {
  'use strict';
  const FRAME_ORIGIN = 'https://mcc-theater-3d.local';
  const flagOn = () => { try { if (new URLSearchParams(location.search).get('isolatedFrame') === '1') return true; } catch { /* no location */ } return window.HaloPrototype?.isolatedFrame === true; };
  let iframe = null, frameWindow = () => iframe?.contentWindow ?? null, booted = false, bootError = null, requestSeq = 0, frameAnnounced = false;
  const requests = new Map();
  // Nothing is posted before the frame's first message: until frame.html has loaded, the iframe's window is
  // still the page-origin about:blank document and a targeted postMessage would only log a warning.
  const post = (message, transfer) => { const w = frameWindow(); if (!w || !frameAnnounced) return false; try { w.postMessage(message, FRAME_ORIGIN, transfer); return true; } catch (error) { console.error('3D frame message failed', error); return false; } };
  // Bakes (prepare) take as long as they take; every other request answers within seconds or fails.
  const request = (name, args, onProgress) => new Promise((resolve, reject) => {
    const id = 'r' + (++requestSeq);
    const timer = name === 'prepare' ? null : setTimeout(() => { if (requests.delete(id)) reject(Error('3D frame request timed out: ' + name)); }, 20000);
    requests.set(id, {resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); }, onProgress});
    if (!post({type: 'request', id, name, args})) { clearTimeout(timer); requests.delete(id); reject(Error('3D frame is not available')); }
  });
  function createFrame(filmId, stage) {
    if (iframe) return iframe;
    // The outer iframe stays laid out (never display:none): the frame's embed must have a viewport when it
    // draws, before the page learns the frame wants to be shown. Hidden means visibility:hidden here.
    iframe = document.createElement('iframe'); iframe.title = 'First Person playback'; iframe.className = 'animated-beta-frame';
    iframe.style.visibility = 'hidden'; iframe.hidden = false; iframe.style.top = '0px'; iframe.style.height = '100%';
    iframe.src = FRAME_ORIGIN + '/frame.html?film=' + encodeURIComponent(filmId);
    stage.append(iframe);
    return iframe;
  }
  // Mirror of the frame's slicePreview, read by app.js, local-visuals.js and the harness.
  const api = {ready: false, error: null, errorStack: null, pending: null, canRetainFrame: false, visualsLoading: false, visualsPreparation: null, bodiesAwaitingBake: null, performance: null, startupStage: null, cameraPreparation: null, surface: null, dpr: 1, state: null, isolated: true,
    physicsIdentity: null, missing: [],
    preparePhysics(descriptors, onProgress, options = {}) { return request('prepare', {scope: options.scope ?? 'film', prepareScene: options.prepareScene !== false}, onProgress); },
    cancelPreparation(options) { post({type: 'command', name: 'cancelPreparation', args: options ? [options] : []}); },
    physicsPreparationIdentity() { return api.physicsIdentity; },
    missingPreparedDeaths() { return api.missing; },
    frameOp(op, args) { return request('frame-op', {op, args}); }
  };
  window.HaloAnimatedFrameApi = () => api;
  window.HaloAnimatedFrameOp = (op, args) => api.frameOp(op, args);
  window.HaloAnimatedFrameResize = () => { post({type: 'command', name: 'resize'}); };
  let hooks = {}, stage = null, note = null, replay = null, map = null;
  let enabled = false, followProvider = null, orbitProvider = null, last = null, lastBase = null, betaState = null, lastFrameTraceId = null, lastScopeSent;
  // Multi-view tile frames (multi-view.js; frame-boot.js ?tile=N): one more frame.html per other player's
  // tile, each on a host of its own (https://mcc-theater-3d-N.local, App.cs LocalHosts) so Chromium site
  // isolation gives every tile view its own renderer process. Each tile frame receives the page's controls
  // with that player selected and draws at its own pace inside the tile's rectangle over the grid; the main
  // frame is moved over the selected tile. Nothing is copied per frame. HaloPrototype.multiViewProcesses caps
  // the count (false or 0 = none); tiles beyond the cap fall back to the in-frame rotation (bitmap copies).
  // Measured 2026-11-17 (Cyberdyne, 6 tile processes): each tile process holds a decoded replay and a
  // scene (2.6 to 4.4 GB), the GPU process grows to 6 GB and VRAM to 15.9 of 16.4 GB; the 48 GB machine
  // was down to 0.7 GB and every view crawled. So the process count is budgeted from the memory free when
  // the grid opens (tiles.measure, the host's system-memory query): a tile process is budgeted at
  // TILE_RAM_MB of RAM and TILE_VRAM_MB of dedicated GPU memory over a reserve, up to the cap
  // (HaloPrototype.multiViewProcesses, default TILE_DEFAULT, never above the hosts). Tiles beyond the
  // budget keep the in-frame rotation.
  // Measured 2026-11-18 (Cyberdyne fixture, one tile process booted with the grid, 628x244 device px, settled):
  // the tile renderer holds 2.8-3.0 GB private (1.37 GB live V8 heap after a GC) and the one GPU process grows
  // 2.4 GB private and 1.7-1.8 GB dedicated GPU memory per tile (its textures: 1.13 GB, identical to the main
  // frame's), so a tile costs about 5.4 GB of RAM and 1.8 GB of VRAM.
  // 2026-11-19: tile processes are opt-in (HaloPrototype.multiViewProcesses=N). Measured on the 7-player Cyberdyne
  // fixture: three processes took 65 s to boot (black tiles meanwhile), 3.7 GB of RAM each, and left the main view at
  // 10.8 fps with tile draws of 50 to 70 ms, because every process repeats the whole world and all of them share one
  // GPU process. The grid now draws every other view in the main frame from the one posed world (preview.js drawTile,
  // animated-beta.js tile budget), so tiles show at once and the memory stays flat.
  const TILE_HOSTS = 8, TILE_DEFAULT = 0, TILE_UNMEASURED = 4;
  const TILE_RAM_MB = 5400, RESERVE_RAM_MB = 4096, TILE_VRAM_MB = 1800, RESERVE_VRAM_MB = 2048;
  const tileOrigin = index => 'https://mcc-theater-3d-' + index + '.local';
  const tileSlots = [];
  // Host-drawn tiles (11-22): with the native view in native-only mode the host draws every tile from the one packet
  // (HaloPrototype.nativeTiles=false opts out); the grid's layout travels in the controls (multiView.native) and no tile is drawn here.
  const nativeTilesMode = () => window.HaloPrototype?.nativeView === true && window.HaloPrototype?.nativeViewMirror !== true && window.HaloPrototype?.nativeTiles !== false;
  let nativeLayout = null;
  let memory = null, measured = false, parkTimer = null;
  // The cap: 0 with the single-thread path or multiViewProcesses false/0, else the flag's count or the default.
  const tileCapacity = () => { if (!flagOn()) return 0; const f = window.HaloPrototype?.multiViewProcesses; if (f === false || f === 0) return 0; return Math.min(TILE_HOSTS, Number.isFinite(f) && f > 0 ? Math.floor(f) : TILE_DEFAULT); };
  // Pure (tested offline): how many tile processes the free memory allows under the cap. A part that was not
  // measured does not limit; with nothing measured at all TILE_UNMEASURED is the limit.
  function tileBudget({cap, availableRamMB = null, freeVramMB = null}) {
    // Diagnostics only: HaloPrototype.multiViewBudgetOverride=N forces N processes (under the cap) whatever the
    // free memory, so a measurement driver can boot a tile on a machine the budget would refuse.
    const override = Number(window.HaloPrototype?.multiViewBudgetOverride);
    if (Number.isFinite(override) && override >= 0) return Math.max(0, Math.min(cap, Math.floor(override)));
    let n = cap;
    if (Number.isFinite(availableRamMB)) n = Math.min(n, Math.floor((availableRamMB - RESERVE_RAM_MB) / TILE_RAM_MB));
    if (Number.isFinite(freeVramMB)) n = Math.min(n, Math.floor((freeVramMB - RESERVE_VRAM_MB) / TILE_VRAM_MB));
    if (!Number.isFinite(availableRamMB) && !Number.isFinite(freeVramMB)) n = Math.min(n, TILE_UNMEASURED);
    return Math.max(0, n);
  }
  // Processes the grid may use right now: none until the memory was measured (multi-view.js measures on open).
  const tileCount = () => measured ? tileBudget({cap: tileCapacity(), availableRamMB: memory?.availableRamMB ?? null, freeVramMB: memory?.gpu?.freeMB ?? null}) : 0;
  // Tile frames apply controls at most this many times a second: every view's GL goes through the one GPU
  // process, so more tiles share its decode thread at a lower rate each. HaloPrototype.multiViewTileHz overrides
  // (0 = unlimited).
  function tileRate(count = tileSlots.filter(s => s.shown).length) {
    const f = window.HaloPrototype?.multiViewTileHz;
    if (f === 0 || f === false) return 0;
    if (Number.isFinite(f) && f > 0) return f;
    return count <= 4 ? 30 : count <= 6 ? 24 : 18;
  }
  const placeFrame = (el, rect) => { el.style.left = rect.left + 'px'; el.style.top = rect.top + 'px'; el.style.width = rect.width + 'px'; el.style.height = rect.height + 'px'; };
  function createTileSlot(index) {
    const el = document.createElement('iframe'); el.title = 'Multi-view tile ' + index; el.className = 'multi-view-frame'; el.style.visibility = 'hidden';
    el.src = tileOrigin(index) + '/frame.html?film=' + encodeURIComponent(new URLSearchParams(location.search).get('film') ?? '') + '&tile=' + index;
    stage.append(el);
    return {index, iframe: el, origin: tileOrigin(index), announced: false, boot: 'starting', bootText: null, bootError: null, playerId: null, rect: null, shown: false, state: null, posted: 0};
  }
  const postTile = (slot, message) => { if (!slot.announced) return false; const w = slot.iframe.contentWindow; if (!w) return false; try { w.postMessage(message, slot.origin); slot.posted++; return true; } catch (error) { console.error('Tile frame message failed', error); return false; } };
  // The page's controls for a tile: that player in first person, no grid of its own, no trace, the scope value always.
  const tileControls = (base, slot) => ({...base, selectedPlayer: slot.playerId, mode: 'first', follow: null, orbit: null, multiView: null, tile: slot.index, tileHz: tileRate(), traceEnabled: false, scopeReview: document.getElementById('scopeReview')?.value ?? 'recorded', overlays: {...base.overlays, orbitOverlay: null}});
  const tileVisibility = slot => { const f = slot.state?.frame, vis = slot.shown && f && !f.hidden && f.visibility !== 'hidden' ? 'visible' : 'hidden'; if (slot.iframe.style.visibility !== vis) slot.iframe.style.visibility = vis; };
  const tileInfo = slot => { const s = slot.state, own = s?.composed?.playerId === slot.playerId; return {index: slot.index, playerId: slot.playerId, boot: slot.boot, bootText: slot.bootText, ready: s?.ready === true && !s.pending && !s.loading, clock: s?.clock ?? null, trackId: s?.trackId ?? null, pending: s?.pending?.reason ?? null, error: s?.error ?? slot.bootError, dead: own ? !!s.composed.dead : false, weapon: own ? s.composed.weapon : null, note: s?.note ?? null, drawMs: s?.drawMs ?? null, applied: s?.applied ?? 0, posted: slot.posted, surface: s?.surface ?? null}; };
  // What a booting tile frame is doing, for its label: the frame's own stage texts, then the generic stages.
  const bootText = m => typeof m.text === 'string' && m.text ? m.text : m.stage === 'catalog' || m.stage === 'decoding' ? 'Reading this recording' : m.stage === 'services' ? 'Preparing playback' : null;
  function handleTileMessage(slot, m) {
    if (!slot.announced) { slot.announced = true; if (slot.playerId != null && slot.shown && lastBase) postTile(slot, tileControls(lastBase, slot)); }
    switch (m.type) {
      case 'state': slot.state = m; tileVisibility(slot); tiles.onState?.(slot.playerId, tileInfo(slot)); break;
      case 'boot': slot.boot = m.stage; slot.bootText = m.stage === 'ready' ? null : bootText(m); if (m.stage === 'error') { slot.bootError = m.message; console.error('Tile frame ' + slot.index + ' boot failed: ' + m.message, m.stack ?? ''); } tiles.onState?.(slot.playerId, tileInfo(slot)); break;
      case 'frame-error': console.error('Tile frame ' + slot.index + ' (' + (m.where || 'frame') + '): ' + m.message, m.stack ?? ''); break;
      // The composer asks for another update when something it waited for arrived (its embed finished loading,
      // a module or scene asset settled, a held draw must be retried). The main frame's request reaches the page's
      // render loop; a tile's is answered with its current controls, else a tile that finishes booting while
      // playback is paused stays on 'Loading animated view...' until the page renders for another reason.
      case 'invalidate': if (slot.shown && slot.playerId != null && lastBase) postTile(slot, tileControls(lastBase, slot)); break;
      default: break; // event, effect-sounds, tile, response: a tile frame's own business
    }
  }
  function setMainRect(rect) {
    if (!iframe) return;
    if (rect) { iframe.classList.add('multi-view-main'); placeFrame(iframe, rect); }
    else if (iframe.classList.contains('multi-view-main')) { iframe.classList.remove('multi-view-main'); iframe.style.left = ''; iframe.style.width = ''; iframe.style.top = '0px'; iframe.style.height = '100%'; }
  }
  // Pure slot assignment (tested offline): a player keeps the slot already showing them, newcomers take freed
  // slots in order, then new slots (indices above every current one, each index is a host) while the total
  // stays under max. Returns [{slot, playerId}] for the wanted ids that got a slot.
  function assignTileSlots(current, wanted, max) {
    const kept = new Map(), free = [];
    for (const s of current) { if (s.playerId != null && wanted.includes(s.playerId) && !kept.has(s.playerId)) kept.set(s.playerId, s); else free.push(s); }
    const out = []; let total = current.length, next = Math.max(0, ...current.map(s => s.index)) + 1;
    for (const id of wanted) {
      let s = kept.get(id);
      if (!s) { s = free.shift() ?? null; if (!s && total < max && next <= TILE_HOSTS) { s = {index: next++, fresh: true}; total++; } if (!s) continue; }
      out.push({slot: s, playerId: id});
    }
    return out;
  }
  const tiles = {
    // Host-drawn tiles: the grid gives this object its layout even without tile processes (multi-view.js frames()).
    nativeTiles() { return nativeTilesMode(); },
    onState: null,
    capacity: tileCapacity,
    count: tileCount,
    budget: tileBudget,
    rate: tileRate,
    assign: assignTileSlots,
    memory: () => memory,
    // The memory free now, from the host (system-memory), which sets the process count count() allows. Called by
    // the grid each time it opens; a host without the query (or a failed one) leaves TILE_UNMEASURED as the limit.
    async measure() {
      let m = null;
      try { m = await window.MCCDesktop?.native?.('system-memory') ?? null; } catch (error) { m = {error: String(error?.message ?? error)}; }
      memory = {...(m && typeof m === 'object' ? m : {}), measuredAt: Date.now()}; measured = true;
      return tileCount();
    },
    // plan: {main: rect|null, tiles: [{playerId, rect}]} in stage coordinates, or null to clear. Returns the Set of
    // player ids a tile frame shows; the rest are the caller's (in-frame rotation).
    layout(plan) {
      const served = new Set();
      clearTimeout(parkTimer); parkTimer = null;
      nativeLayout = plan && nativeTilesMode() ? {layout: plan.layout ?? null, main: plan.main ?? null, tiles: plan.tiles.map(t => ({playerId: t.playerId, rect: t.rect}))} : null;
      if (nativeLayout) { for (const t of nativeLayout.tiles) served.add(t.playerId); setMainRect(plan.main ?? null); return served; }
      if (!plan) { for (const s of tileSlots) { s.playerId = null; s.shown = false; s.rect = null; tileVisibility(s); } setMainRect(null); return served; }
      const max = tileCount();
      const assigned = assignTileSlots(tileSlots, plan.tiles.map(t => t.playerId), max).slice(0, max);
      for (const s of tileSlots) { s.shown = false; }
      const changed = [];
      for (const {slot, playerId} of assigned) {
        let s = slot;
        if (s.fresh) { s = createTileSlot(s.index); tileSlots.push(s); }
        const t = plan.tiles.find(x => x.playerId === playerId);
        if (s.playerId !== playerId) { s.playerId = playerId; changed.push(s); }
        s.rect = t.rect; s.shown = true; placeFrame(s.iframe, t.rect); served.add(playerId);
      }
      // Slots over the budget (it shrank since they were made) are released; the other idle ones wait hidden.
      for (const s of tileSlots.filter(s => !s.shown)) { if (tileSlots.length > max) { s.iframe.remove(); tileSlots.splice(tileSlots.indexOf(s), 1); } else s.playerId = null; }
      // Controls go out once every shown flag is final: they carry the tile rate for this many tiles.
      if (lastBase) for (const s of changed) postTile(s, tileControls(lastBase, s));
      for (const s of tileSlots) tileVisibility(s);
      setMainRect(plan.main ?? null);
      return served;
    },
    // Closing the grid parks the tile processes (hidden, no controls) for a grace period so reopening it is
    // instant, then releases them: each holds a decoded replay and a scene. HaloPrototype.multiViewParkMs sets
    // the period (0 releases at once).
    park() {
      tiles.layout(null);
      const ms = window.HaloPrototype?.multiViewParkMs, wait = Number.isFinite(ms) && ms >= 0 ? ms : 60000;
      if (!tileSlots.length) return;
      if (wait === 0) tiles.release(); else parkTimer = setTimeout(() => { parkTimer = null; tiles.release(); }, wait);
    },
    release() { clearTimeout(parkTimer); parkTimer = null; for (const s of tileSlots) s.iframe.remove(); tileSlots.length = 0; setMainRect(null); },
    stats() { return tileSlots.map(tileInfo); }
  };
  const handoff = {coalesced: 0, submitted: 0, status: null};
  const orbitPayloads = new Map(); let latestOrbitPayload = null;
  const orbitKey = (clock, order) => clock + ':' + (Number.isFinite(order) ? order : 'end');
  const visible = () => !!iframe && !iframe.hidden && iframe.style.visibility !== 'hidden';
  function installTrace() {
    if (window.HaloFrameTrace?.schema === 'halo3-frame-trace/v1' && window.HaloFrameTrace.isolatedMirror) return window.HaloFrameTrace;
    return window.HaloFrameTrace = {schema: 'halo3-frame-trace/v1', isolatedMirror: true, identity: {filmSha256: replay?.film?.sha256 ?? null, mapSha256: replay?.map?.sha256 ?? null, archiveSha256: window.HaloBuildIdentity?.archiveSha256 ?? null}, enabled: false, events: [], dropped: 0, nextId: 1, nextRequestId: 1,
      reset() { this.events.length = 0; this.dropped = 0; },
      record(kind, fields) { if (!this.enabled) return; this.events.push({kind, at: performance.now(), archiveSha256: this.identity.archiveSha256, ...fields}); if (this.events.length > 10000) { this.events.splice(0, 1000); this.dropped += 1000; } }};
  }
  function applyState(m) {
    Object.assign(api, {ready: m.ready, error: m.error, errorStack: m.errorStack, pending: m.pending, canRetainFrame: m.canRetainFrame, visualsLoading: m.visualsLoading, visualsPreparation: m.visualsPreparation, bodiesAwaitingBake: m.bodiesAwaitingBake, performance: m.performance, startupStage: m.startupStage, cameraPreparation: m.cameraPreparation, surface: m.surface, dpr: m.dpr, physicsIdentity: m.physicsIdentity, missing: m.missingPreparedDeaths ?? [], simWorker: m.simWorker ?? null});
    const state = m.state;
    if (state?.orbitOverlay) { const o = state.orbitOverlay, payload = orbitPayloads.get(orbitKey(o.clock, o.order)) ?? latestOrbitPayload; state.orbitOverlay = payload ? {...payload, ...o} : o; }
    api.state = state;
    window.HaloAnimatedPresentation = m.presentation ?? window.HaloAnimatedPresentation;
    window.HaloPlaybackPreparation = m.preparation ?? window.HaloPlaybackPreparation;
    if (m.handoff) Object.assign(handoff, m.handoff);
    if (m.animatedError) window.HaloAnimatedErrorStack = m.animatedError;
    betaState = m.beta ?? betaState;
    if (iframe && m.frame) {
      if (enabled) { const vis = m.frame.hidden || m.frame.visibility === 'hidden' ? 'hidden' : 'visible'; if (iframe.style.visibility !== vis) iframe.style.visibility = vis; }
      if (iframe.style.pointerEvents !== (m.frame.pointerEvents || '')) iframe.style.pointerEvents = m.frame.pointerEvents || '';
    }
    if (note && m.note) { if (note.textContent !== m.note.text) note.textContent = m.note.text; if (note.hidden !== !!m.note.hidden || !enabled) note.hidden = !!m.note.hidden || !enabled; }
    const scope = document.getElementById('scopeReview');
    if (scope && m.scopeReview) {
      if (m.scopeReview.value !== undefined && scope.value !== m.scopeReview.value && [...scope.options].some(o => o.value === m.scopeReview.value)) scope.value = m.scopeReview.value;
      lastScopeSent = scope.value;
      if (scope.disabled !== !!m.scopeReview.disabled) scope.disabled = !!m.scopeReview.disabled;
      const level2 = scope.querySelector('option[value="level2"]'); if (level2 && level2.disabled !== !!m.scopeReview.level2Disabled) level2.disabled = !!m.scopeReview.level2Disabled;
      if (typeof m.scopeReview.title === 'string' && scope.title !== m.scopeReview.title) scope.title = m.scopeReview.title;
    }
    if (m.trace) { const trace = window.HaloFrameTrace; for (const e of m.trace) trace.record(e.kind, e.fields); }
    const frameId = state?.frameTraceId ?? null;
    if (enabled && frameId !== null && frameId !== lastFrameTraceId) { lastFrameTraceId = frameId; hooks.onPresent?.(); }
    if (m.asyncPresented && enabled) { hooks.onPresent?.(); hooks.invalidate?.(); }
  }
  window.addEventListener('message', event => {
    const slot = tileSlots.find(s => s.origin === event.origin && s.iframe.contentWindow === event.source);
    if (slot) { const tm = event.data; if (tm && typeof tm === 'object') handleTileMessage(slot, tm); return; }
    if (event.origin !== FRAME_ORIGIN || !iframe || event.source !== iframe.contentWindow) return;
    const m = event.data; if (!m || typeof m !== 'object') return;
    if (!frameAnnounced) { frameAnnounced = true; if (last) update(...last); }
    switch (m.type) {
      case 'state': applyState(m); break;
      // The label packet of every update between paced states (frame-boot.js postNavpoints): the page's next draw uses it.
      case 'navpoints': if (api.state) { api.state.playerNavpoints = m.navpoints; api.state.tileNavpoints = m.tileNavpoints ?? null; api.state.navpointViewKey = m.viewKey; } if (m.presentation) window.HaloAnimatedPresentation = m.presentation; break;
      case 'invalidate': hooks.invalidate?.(); break;
      case 'event': window.dispatchEvent(new CustomEvent(m.name, {detail: m.detail ?? null})); break;
      case 'response': { const r = requests.get(m.id); if (!r) return; requests.delete(m.id); m.ok ? r.resolve(m.value) : r.reject(Error(m.error || 'frame request failed')); break; }
      case 'response-progress': requests.get(m.id)?.onProgress?.(m.progress); break;
      // The frame asks for the film decode running in this page instead of decoding it again (library.js shareDecode).
      case 'share-decode': { const port = event.ports?.[0]; if (port) { if (!window.HaloLibrary?.shareDecode) port.postMessage({unavailable: true}); else window.HaloLibrary.shareDecode(m.cacheKey, port); } break; }
      case 'tile': { const multi = window.HaloMultiView; if (!multi) return; multi.tileDrawn(m.id, m.bitmap ? {surfaceLayers: () => [m.bitmap]} : null, m.info || {}); break; }
      // The frame may live on its own host, which this page must not fetch from (connect-src 'self'); the same scene files are served here under the same path.
      case 'effect-sounds': { const samples = m.schedule?.samples && Object.fromEntries(Object.entries(m.schedule.samples).map(([id, s]) => [id, {...s, url: new URL(s.url, location.href).pathname}])); window.HaloReplayAudio?.setEffectSounds?.(samples ? {...m.schedule, samples} : m.schedule); break; }
      case 'boot': if (m.stage === 'ready') { booted = true; hooks.invalidate?.(); } else if (m.stage === 'error') { bootError = m.message; console.error('3D frame boot failed: ' + m.message, m.stack ?? ''); hooks.invalidate?.(); } break;
      case 'frame-error': console.error('3D frame (' + (m.where || 'frame') + '): ' + m.message, m.stack ?? ''); break;
    }
  });
  // Page-side action timeline for replay audio: the same recipe animated-beta.js runs in the frame,
  // built lazily from this page's replay and scene source once audio asks for it.
  let pageActions = null, actionsBuild = null, actionsInputs = null, actionsResources = null;
  const nativeRecorderActions = () => window.HaloPrototype?.nativeRecorderActions !== false;
  async function loadActionResources() {
    const [registry, weapons, metadata] = await Promise.all(['animated/map-weapons.json', 'animated/weapons.json', 'animated/action-metadata.json'].map(p => fetch(p).then(r => { if (!r.ok) throw Error('Animation profiles unavailable'); return r.json(); })));
    const [accessors, accepted, recorder] = await Promise.all([import('./slice/native-film-accessors.js'), import('./slice/native-accepted-state.js'), import('./slice/recorder-fire-simulation.js')]);
    const tags = Object.entries(registry.maps?.[replay.map.sha256]?.tags || {}), sentinelTags = tags.filter(([, id]) => id === 'sentinel-gun').map(([tag]) => Number(tag));
    const sentinelTimeline = window.HaloSentinelInputState.create(replay, sentinelTags, undefined, metadata.sentinelSpew);
    void weapons;
    return {registry, metadata, sentinelTimeline, accessors, accepted, recorder};
  }
  function buildActions() {
    const deviceAssets = hooks.deviceAssets?.() ?? null, weaponState = hooks.weaponStateAssets?.() ?? null;
    if (actionsInputs && actionsInputs.deviceAssets === deviceAssets && actionsInputs.weaponState === weaponState) return;
    actionsInputs = {deviceAssets, weaponState};
    const r = actionsResources;
    let acceptedState = null, recorderFire = null;
    try { const nativeAccessors = r.accessors.createNativeFilmAccessors(replay, {deviceAssets}); acceptedState = r.accepted.createNativeAcceptedState(replay, {accessors: nativeAccessors, weaponState}); } catch (error) { console.error('Native accepted state unavailable', error); }
    if (nativeRecorderActions()) try { recorderFire = r.recorder.createRecorderFireSimulation(replay, {weaponState, magazineState: acceptedState?.magazineState ?? null, remoteCharge: true}); } catch (error) { console.error('Recorder fire simulation unavailable', error); }
    pageActions = window.HaloWeaponActions.create(replay, r.registry, r.metadata, {sentinelTimeline: r.sentinelTimeline, acceptedState, recorderFire, weaponState, nativeRecorderActions: nativeRecorderActions()});
    // Replay audio's weapon looping sounds read the same simulation and weapon state (recorded-weapon-loops.mjs).
    if (pageActions) pageActions.weaponLoopInputs = {recorderFire, weaponState, sceneUrl: hooks.visuals?.()?.url ?? null};
  }
  function actions() {
    if (!replay || !window.HaloWeaponActions) return null;
    if (!actionsResources) { actionsBuild ??= loadActionResources().then(r => { actionsResources = r; buildActions(); hooks.invalidate?.(); }).catch(error => console.error('Weapon actions unavailable', error)); return pageActions; }
    buildActions();
    return pageActions;
  }
  // Native device effects for replay audio from this page's scene source (the frame's copy stays there).
  let deviceEffectsModule = null, deviceEffectsSource;
  import('./slice/native-device-effects.js').then(m => { deviceEffectsModule = m; }).catch(error => console.error('Native device effects unavailable', error));
  function syncDeviceEffects() {
    const deviceAssets = hooks.deviceAssets?.() ?? null;
    if (!deviceEffectsModule || !deviceAssets || deviceEffectsSource === deviceAssets) return;
    deviceEffectsSource = deviceAssets;
    try { window.HaloReplayAudio?.setDeviceEffects?.(deviceEffectsModule.createNativeDeviceEffectSchedule(replay, deviceAssets)); } catch (error) { console.error('Native device effects unavailable', error); }
  }
  const button = () => document.getElementById('animatedBeta');
  const setButton = pressed => { const b = button(); if (!b) return; b.setAttribute('aria-pressed', String(pressed)); b.classList.toggle('active', pressed); };
  function controlsMessage(clock, order, samplingOptions, overlays) {
    const o = overlays || {}, presentation = window.HaloPresentation, pipeline = window.HaloFramePipeline;
    const scope = document.getElementById('scopeReview'), scopeValue = scope?.value ?? 'recorded';
    const scopeReview = scopeValue !== lastScopeSent ? scopeValue : undefined; if (scopeReview !== undefined) lastScopeSent = scopeValue;
    let renderScale = null; try { renderScale = localStorage.getItem('mcc-render-scale'); } catch { /* storage unavailable */ }
    const multi = window.HaloMultiView, selected = hooks.selectedPlayer?.() ?? null;
    let multiView = null;
    if (multi?.active && nativeLayout) multiView = {active: true, nextTile: null, pending: [], stale: false, tileWidth: 0, native: nativeLayout};
    else
    // The main frame draws grid tiles only for players without a tile frame of their own (multi-view.js rotationTiles).
    if (multi?.active && (multi.rotationTiles?.(selected) ?? 1) > 0) {
      let tileWidth = 0; for (const t of multi.state?.tiles || []) if (t.shown) tileWidth = Math.max(tileWidth, t.width || 0);
      multiView = {active: true, nextTile: multi.nextTile(selected, clock), pending: multi.pendingTiles?.(selected, clock) ?? [], stale: multi.stale(selected, clock), tileWidth: tileWidth || Math.round((stage?.clientWidth || 640) * Math.min(window.devicePixelRatio || 1, 2) / 2)};
    }
    if (o.orbitOverlay) { const key = orbitKey(clock, order); orbitPayloads.set(key, o.orbitOverlay); latestOrbitPayload = o.orbitOverlay; if (orbitPayloads.size > 12) orbitPayloads.delete(orbitPayloads.keys().next().value); }
    const visuals = hooks.visuals?.() ?? null;
    return {type: 'controls', clock, order, samplingOptions: samplingOptions ? {...samplingOptions} : {}, selectedPlayer: selected, playing: !!hooks.playing?.(), backgroundAllowed: hooks.backgroundAllowed?.() ?? !hooks.playing?.(),
      detailedPlayers: hooks.detailedPlayers?.() !== false, firstPersonFov: hooks.firstPersonFovHorizontal?.() ?? null, vehicleFov: hooks.vehicleFovHorizontal?.() ?? null, beanFun: hooks.beanFun?.() || {},
      visuals: visuals ? {url: visuals.url ?? null, revision: visuals.revision ?? null, exposure: visuals.exposure ?? null, ...(visuals.pending ? {pending: true} : {})} : null,
      pipeline: pipeline ? {...pipeline} : null, presentation: {cleanFeed: presentation?.cleanFeed === true, playerInfo: presentation?.playerInfo !== false, revision: presentation?.revision ?? 0},
      transportRunning: !!window.HaloTransport?.running, scopeReview, renderScale, traceEnabled: !!window.HaloFrameTrace?.enabled,
      mode: !enabled ? 'off' : orbitProvider ? 'orbit' : followProvider ? 'follow' : 'first', follow: enabled && followProvider ? followProvider() ?? null : null, orbit: enabled && orbitProvider ? orbitProvider() ?? null : null,
      overlays: {dollyPath: !!o.dollyPath, showVitals: !!o.showVitals, showProjectiles: o.showProjectiles !== false, showTracers: !!o.showTracers, showBlasts: !!o.showBlasts, showRanges: !!o.showRanges, showSpawnPoints: !!o.showSpawnPoints, showHill: !!o.showHill,
        orbitOverlay: o.orbitOverlay ? {displayBounds: o.orbitOverlay.displayBounds ?? null} : null, ...(o.showTracers && Array.isArray(o.tracers) ? {tracers: o.tracers} : {}), ...(o.showVitals && Array.isArray(o.vitals) ? {vitals: o.vitals} : {})},
      multiView};
  }
  function update(clock, order, selectedState, samplingOptions = {}, overlays = {}) {
    last = [clock, order, selectedState, samplingOptions, overlays];
    stage.classList.toggle('animated-mode', enabled);
    if (!enabled) { if (iframe && iframe.style.visibility !== 'hidden') iframe.style.visibility = 'hidden'; if (note) note.hidden = true; }
    if (enabled && bootError && note) { note.textContent = '3D frame unavailable: ' + bootError; note.hidden = false; }
    syncDeviceEffects();
    if (iframe) {
      const base = lastBase = controlsMessage(clock, order, samplingOptions, overlays);
      post(base);
      for (const s of tileSlots) if (s.playerId != null && s.shown) postTile(s, tileControls(base, s));
    }
  }
  function enable() { if (enabled && !followProvider && !orbitProvider) return; orbitProvider = null; followProvider = null; enabled = true; hooks.onEnable?.(); setButton(true); if (last) update(...last); }
  const client = {
    isolated: flagOn,
    tiles,
    // Start the frame before the page's own decode so both decodes run in parallel.
    // Background decode of another catalog film into the frame's own cache (frame-boot.js 'prefetchFilm').
    prefetchFilm(filmId) { if (flagOn() && filmId) post({type: 'command', name: 'prefetchFilm', args: [String(filmId)]}); },
    preload({filmId, stage: stageElement}) { if (!flagOn() || !filmId || !stageElement) return null; stage = stageElement; return createFrame(filmId, stageElement); },
    attach(replayValue, mapValue, stageElement, hooksValue = {}) {
      replay = replayValue; map = mapValue; stage = stageElement; hooks = hooksValue;
      installTrace();
      window.HaloFrameHandoff = handoff;
      note = document.createElement('div'); note.className = 'animated-beta-note'; note.hidden = true; stage.append(note);
      const filmId = new URLSearchParams(location.search).get('film');
      if (filmId) createFrame(filmId, stage); else bootError = 'No film id in the page URL';
      const b = button(); if (b) b.onclick = enable;
      const frameVisible = () => enabled && visible() && api.canRetainFrame;
      return {
        update, enable,
        prepare: (onProgress, options) => api.preparePhysics(null, onProgress, options),
        enableFollow(provider) { orbitProvider = null; followProvider = provider; enabled = true; setButton(false); if (last) update(...last); },
        enableOrbit(provider) { orbitProvider = provider; followProvider = null; enabled = true; setButton(false); },
        disable() { orbitProvider = null; stage.classList.remove('detailed-orbit'); followProvider = null; enabled = false; stage.classList.remove('animated-mode'); setButton(false); if (last) update(...last); },
        get dollyView() { return frameVisible() ? api.state?.dollyView ?? null : null; },
        get orbitOverlay() { return api.canRetainFrame && api.state?.camera?.mode === 'orbit' ? api.state.orbitOverlay ?? null : null; },
        get xrayFrame() { return frameVisible() && api.state ? {mode: api.state.camera.mode, boxes: api.state.xrayBoxes ?? []} : null; },
        get navpointFrame() { return api.state?.playerNavpoints ?? null; },
        get navpointViewKey() { return api.state?.navpointViewKey ?? null; },
        // The multi-view tile players' label packets (player id -> frame with its tile size; preview.js nativeTileViewList).
        get tileNavpointFrames() { return api.state?.tileNavpoints ?? null; },
        get audioListener() {
          if (!frameVisible()) return null;
          const m = api.state?.frameIdentity?.viewMatrix; if (!m) return null;
          return {position: [0, 4, 8].map(i => -(m[i] * m[12] + m[i + 1] * m[13] + m[i + 2] * m[14])), forward: [-m[2], -m[6], -m[10]], up: [m[1], m[5], m[9]]};
        },
        get orbiting() { return !!orbitProvider; },
        get following() { return !!followProvider; },
        get actions() { return actions(); },
        get profiles() { return null; },
        get enabled() { return enabled; },
        get fallback() { return enabled && !visible(); },
        get loading() { return enabled && (bootError ? false : betaState?.loading ?? true); },
        get transportBlocked() { return enabled && !bootError && (betaState?.transportBlocked ?? true); },
        get booted() { return booted; },
        get bootError() { return bootError; },
        get frame() { return iframe; }
      };
    }
  };
  window.HaloAnimatedBetaClient = client;
})();
