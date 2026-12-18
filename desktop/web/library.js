/* Desktop-only adapter. The regular browser viewer keeps its existing server. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id), pending = new Map(); let sequence = 0, catalog;
  // A string message is a raw native result ("R" + id + "\n" + json text, App.cs): it resolves as {__rawJson: text} and
  // its consumer parses it (the corpse bake worker on its own heap); the browser parses none of it here.
  window.chrome.webview.addEventListener('message', e => {
    const d = e.data;
    if (typeof d === 'string') {
      // "S" + id, part/parts, text: a native world result in pieces (App.cs RunWorldRequest), in order.
      if (d.charCodeAt(0) === 83) { const a = d.indexOf('\n'), b = d.indexOf('\n', a + 1); if (a < 0 || b < 0) return; const id = d.slice(1, a), waiter = pending.get(id); if (!waiter) return; const [part, parts] = d.slice(a + 1, b).split('/').map(Number); (waiter.pieces ??= []).push(d.slice(b + 1)); if (part + 1 < parts) return; pending.delete(id); waiter.resolve({ __rawJson: waiter.pieces.join('') }); return; }
      if (d.charCodeAt(0) !== 82) return; const nl = d.indexOf('\n'); if (nl < 0) return; const waiter = pending.get(d.slice(1, nl)); if (!waiter) return; pending.delete(d.slice(1, nl)); waiter.resolve({ __rawJson: d.slice(nl + 1) }); return; }
    // Host-initiated events carry {event} and no id (NativeView wheel input: 'native-view-wheel').
    if (d && typeof d.event === 'string') { window.dispatchEvent(new CustomEvent('mcc-native-event', { detail: d })); return; }
    const waiter = pending.get(d.id); if (!waiter) return; pending.delete(d.id); d.ok ? waiter.resolve(d.data) : waiter.reject(Error(d.error));
  });
  // extra.__rawRequest: the request's members already as JSON text (the corpse bake worker serializes its own host
  // requests); id and action are spliced in and the string is posted as is (App.cs reads string messages).
  const WORLD_PIECE = 28000;
  function native(action, extra = {}) { return new Promise((resolve, reject) => { const id = String(++sequence); pending.set(id, { resolve, reject });
    // extra.__worldText {session, text}: a native world exchange as the helper's own lines, posted in pieces the host passes on
    // unread (App.cs HandleWorldPart). Pieces stay under the host's large-object limit.
    if (extra.__worldText) { const { session, text } = extra.__worldText, parts = Math.max(1, Math.ceil(text.length / WORLD_PIECE)); for (let i = 0; i < parts; i++) window.chrome.webview.postMessage('X' + id + '\n' + session + '\n' + i + '/' + parts + '\n' + text.slice(i * WORLD_PIECE, (i + 1) * WORLD_PIECE)); return; }
    if (typeof extra.__rawRequest === 'string') { const text = extra.__rawRequest, head = '{"id":' + JSON.stringify(id) + ',"action":' + JSON.stringify(action); window.chrome.webview.postMessage(text.length > 2 && text[0] === '{' ? head + ',' + text.slice(1) : head + '}'); return; }
    // extra.__files: File objects from a drop. A page cannot see a file's path; the host reads it from the object sent beside the message.
    if (extra.__files) { window.chrome.webview.postMessageWithAdditionalObjects({ id, action }, extra.__files); return; }
    window.chrome.webview.postMessage({ id, action, ...extra }); }); }
  // Decoded films, per origin (this page and the isolated 3D frame each keep their own). Version 3 adds 'recent' {key, used}:
  // the last time each film was opened, so eviction drops the least recently watched film, not the oldest decode.
  // Measured 12-11: a decoded film is ~53 MB here (3 films = 159 MB) and a first decode costs ~21 s in the 3D frame,
  // so the cache keeps up to CACHE_FILMS films while the origin stays under CACHE_BYTES.
  const CACHE_FILMS = 24, CACHE_BYTES = 1536 * 1048576;
  const cacheDB = () => new Promise((resolve, reject) => { const r = indexedDB.open('mcc-theater-beta', 3); r.onupgradeneeded = () => { const store = r.result.objectStoreNames.contains('replays') ? r.transaction.objectStore('replays') : r.result.createObjectStore('replays', { keyPath: 'key' }); if (!store.indexNames.contains('saved')) store.createIndex('saved', 'saved'); if (!r.result.objectStoreNames.contains('recent')) r.result.createObjectStore('recent', { keyPath: 'key' }); }; r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const request = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const done = tx => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
  async function cached(key) {
    const db = await cacheDB();
    try {
      const entry = await request(db.transaction('replays').objectStore('replays').get(key));
      if (entry) { const tx = db.transaction('recent', 'readwrite'); tx.objectStore('recent').put({ key, used: Date.now() }); await done(tx).catch(() => {}); }
      return entry;
    } finally { db.close(); }
  }
  async function usageBytes() { try { return (await navigator.storage?.estimate?.())?.usage ?? 0; } catch { return 0; } }
  // A stored film without its unit-physics-input records: every reader of the copy drops them on arrival (frame-services.js
  // dropPhysicsRecords), and they were about half the time the opening thread spent reading it (Assembly 4127F544: 154,884 of
  // 161,467 records, 1.1 s -> 0.6 s). The count is kept the way dropPhysicsRecords keeps it.
  function leanReplay(replay) {
    const inputs = replay?.nativeFilmInputs, records = inputs?.records;
    if (!Array.isArray(records) || window.HaloPrototype?.dropPhysicsRecords === false) return replay;
    const kept = records.filter(r => r.kind !== 'unit-physics-input'), dropped = records.length - kept.length; if (!dropped) return replay;
    return { ...replay, nativeFilmInputs: { ...inputs, records: kept, droppedRecordKinds: { ...(inputs.droppedRecordKinds || {}), 'unit-physics-input': (inputs.droppedRecordKinds?.['unit-physics-input'] || 0) + dropped } } };
  }
  // A copy stored before that is rewritten once by a worker, after the load it was read for. Very long films keep theirs:
  // the worker's own read shares this process's 4 GB heap cage with the frame (frame-boot.js simWorkerMaxRecords).
  const REWRITE_MAX_RECORDS = 350000, REWRITE_DELAY_MS = 45000; const rewriting = new Set();
  function rewriteStored(key, replay) {
    const records = replay?.nativeFilmInputs?.records; if (!Array.isArray(records) || records.length > REWRITE_MAX_RECORDS || rewriting.has(key)) return;
    if (window.HaloPrototype?.dropPhysicsRecords === false || leanReplay(replay) === replay) return;
    rewriting.add(key);
    setTimeout(() => { try { const worker = new Worker('replay-cache-worker.js'); worker.onerror = () => worker.terminate(); worker.postMessage({ key }); } catch { /* the older copy keeps working */ } }, REWRITE_DELAY_MS);
  }
  async function saveCache(key, replay) {
    const db = await cacheDB();
    try {
      const now = Date.now(), tx = db.transaction(['replays', 'recent'], 'readwrite');
      tx.objectStore('replays').put({ key, saved: now, replay: leanReplay(replay) }); tx.objectStore('recent').put({ key, used: now }); await done(tx);
      // Least recently opened first; a film without a 'recent' row (cached before version 3) counts from its decode time.
      const keys = await request(db.transaction('replays').objectStore('replays').getAllKeys());
      const savedAt = new Map(), usedAt = new Map();
      await new Promise((resolve, reject) => { const r = db.transaction('replays').objectStore('replays').index('saved').openKeyCursor(); r.onsuccess = () => { const c = r.result; if (!c) return resolve(); savedAt.set(c.primaryKey, c.key); c.continue(); }; r.onerror = () => reject(r.error); });
      for (const row of await request(db.transaction('recent').objectStore('recent').getAll())) usedAt.set(row.key, row.used);
      const order = keys.filter(k => k !== key).sort((a, b) => (usedAt.get(a) ?? savedAt.get(a) ?? 0) - (usedAt.get(b) ?? savedAt.get(b) ?? 0));
      let count = keys.length;
      for (const old of order) {
        if (count <= CACHE_FILMS && await usageBytes() <= CACHE_BYTES) break;
        const drop = db.transaction(['replays', 'recent'], 'readwrite'); drop.objectStore('replays').delete(old); drop.objectStore('recent').delete(old); await done(drop); count--;
      }
    } finally { db.close(); }
  }
  async function clearCache() { const db = await cacheDB(); try { const tx = db.transaction(['replays', 'recent'], 'readwrite'); tx.objectStore('replays').clear(); tx.objectStore('recent').clear(); await done(tx); } finally { db.close(); } }
  // Shared buffers the host posts (App.cs "renderer-enable": PostSharedBufferToScript with {channel}); the native 3D view
  // writes its per-tick object packet into 'native-view' (slice/native-view-objects.js) and the host reads it in place.
  const sharedBuffers = new Map();
  window.chrome.webview.addEventListener('sharedbufferreceived', e => { let info = {}; try { info = typeof e.additionalData === 'string' ? JSON.parse(e.additionalData || '{}') : (e.additionalData || {}); } catch { /* no data */ } /* the runtime hands additionalData to script already parsed (an object), not as JSON text (checked 11-21) */ try { const buffer = e.getBuffer(); sharedBuffers.set(String(info.channel || ''), buffer); console.log('shared buffer received', info.channel, buffer.byteLength); } catch (error) { console.error('shared buffer', error); } });
  // A nested frame (slice/embed.html reads this object through HaloHost) may ask here while the buffer landed on the page or
  // the parent frame: fall through the same-origin parents.
  const sharedBuffer = name => { const own = sharedBuffers.get(name); if (own) return own; try { if (window.parent !== window) return window.parent.MCCDesktop?.sharedBuffer?.(name) ?? null; } catch { /* cross-origin parent */ } return null; };
  window.MCCDesktop = { native, clearCache, sharedBuffer };
  // Film switcher (index.html #filmSwitcher): the film name in the header opens the catalog grouped by map, the
  // current map first. Map preparation state (map-storage-report "full") marks other maps ready or first open; it is
  // read once, when the menu first opens (the report digests installed map files).
  const mapLabel = name => window.Halo3MapNames?.display(name) || name;
  const modeLabel = film => { const variant = film.gameVariantName?.trim(), mode = film.gameType;
    return mode && variant && mode.toLocaleLowerCase() !== variant.toLocaleLowerCase() ? `${mode} \u00b7 ${variant}` : variant || mode || film.name; };
  const whenLabel = film => { const d = new Date(film.modified); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}); };
  let preparedMaps = null, preparedRequest = null, openFilmHandler = null, shownFilmId = null;
  const currentFilmId = () => shownFilmId ?? new URLSearchParams(location.search).get('film');
  function el(tag, className, text) { const e = document.createElement(tag); if (className) e.className = className; if (text != null) e.textContent = text; return e; }
  function renderSwitcher() {
    const list = $('filmSwitcherList'); if (!list || !catalog) return;
    const id = currentFilmId(), current = catalog.films.find(f => f.id === id), mapKey = current?.map?.toLowerCase();
    const same = catalog.films.filter(f => f.map?.toLowerCase() === mapKey), other = catalog.films.filter(f => f.map?.toLowerCase() !== mapKey);
    const row = (film, sameMap) => {
      const isCurrent = film.id === id, b = el('button', 'film-switcher-row'); b.type = 'button';
      b.disabled = !film.canDecode; if (isCurrent) b.setAttribute('aria-current', 'true');
      b.title = film.reason || film.name;
      const text = el('span', 'film-switcher-text'), title = el('span', 'film-switcher-title', sameMap ? modeLabel(film) : mapLabel(film.map));
      if (!sameMap) title.append(el('span', 'film-switcher-mode', ' \u00b7 ' + modeLabel(film)));
      text.append(title, el('span', 'film-switcher-when', film.reason || whenLabel(film)));
      let tag = '', tagClass = '';
      if (isCurrent) { tag = 'playing'; tagClass = 'current'; }
      else if (sameMap && openFilmHandler?.instant) { tag = 'instant'; tagClass = 'instant'; }
      else if (!sameMap && preparedMaps) { const ready = preparedMaps.has(film.map?.toLowerCase()); tag = ready ? 'map ready' : 'first open'; tagClass = ready ? 'ready' : 'first'; }
      b.append(el('span', 'film-switcher-bar'), text, el('span', 'film-switcher-tag ' + tagClass, tag));
      // Pointing at a row (or focusing it) for 350 ms decodes that film in the background, here and in the 3D frame.
      if (!isCurrent && film.canDecode) {
        let dwell = null; const start = () => { dwell ??= setTimeout(() => { prefetch(film); try { window.HaloAnimatedBetaClient?.prefetchFilm?.(film.id); } catch { /* no frame */ } }, 350); };
        const stop = () => { clearTimeout(dwell); dwell = null; };
        b.addEventListener('pointerenter', start); b.addEventListener('focus', start); b.addEventListener('pointerleave', stop); b.addEventListener('blur', stop);
      }
      if (!isCurrent && film.canDecode) b.onclick = () => { $('filmSwitcher').open = false; if (openFilmHandler) openFilmHandler(film, sameMap); else location.assign('index.html?film=' + encodeURIComponent(film.id)); };
      return b;
    };
    list.replaceChildren();
    if (same.length) { list.append(el('div', 'option-one-section', mapLabel(current?.map ?? '').toUpperCase())); for (const f of same) list.append(row(f, true)); }
    if (other.length) { list.append(el('div', 'option-one-section film-switcher-other', 'OTHER MAPS')); for (const f of other) list.append(row(f, false)); }
    if (!catalog.films.length) list.append(el('p', 'film-switcher-empty', 'No films in the Theater folder.'));
  }
  function loadPreparedMaps() {
    preparedRequest ??= native('map-storage-report').then(report => {
      preparedMaps = new Set((report?.maps ?? []).filter(m => m.state === 'full').map(m => String(m.name).toLowerCase())); renderSwitcher();
    }).catch(() => { /* tags stay off */ });
  }
  function showFilm(film) {
    const subtitle = $('filmSubtitle'); if (!film || !subtitle) return;
    const when = whenLabel(film); subtitle.textContent = modeLabel(film) + (when ? ' \u00b7 ' + when : '');
  }
  async function refresh() {
    catalog = await native('catalog');
    showFilm(catalog.films.find(f => f.id === currentFilmId())); renderSwitcher(); return catalog;
  }
  // The decoder sends { replay, map } as ordered parts (decoder-worker.js postResultParts):
  // a shell creates an empty object/array at its path, a value fills a key, items fill an array slice.
  function resultReceiver(resolve, reject, onProgress, stop) {
    let root = null;
    const parentOf = path => { let node = root; for (let i = 0; i < path.length - 1; i++) node = node[path[i]]; return node; };
    const addPart = part => {
      const value = part.shell === 'array' ? new Array(part.length) : part.shell === 'object' ? {} : part.value;
      if (!part.path.length) { root = value; return; }
      const parent = parentOf(part.path), key = part.path.at(-1);
      if (part.items) { const target = parent[key], items = part.items; for (let i = 0; i < items.length; i++) if (i in items) target[part.start + i] = items[i]; return; }
      parent[key] = value;
    };
    return m => {
      if (m.part) { try { addPart(m.part); } catch (error) { stop(); reject(error); } }
      else if (m.error) { stop(); reject(Error(m.error)); }
      else if (m.done) { stop(); resolve(m.parts ? { replay: root?.replay, map: root?.map } : m); }
      else if (m.phase) onProgress(`${m.phase} \u00b7 ${m.progress || 0}%`);
    };
  }
  // One decode for the page and the 3D frame. Both need the film, and the frame used to decode it again in its own
  // process, finishing ~3 s after the page (12-13). The frame now asks the page (frame-boot.js 'share-decode',
  // animated-beta-client.js) and every decoder message of the run in progress here is passed on through its port.
  // A request after the result parts have begun, or for a film not being decoded here, is refused and the frame decodes
  // it itself. HaloPrototype.sharedDecode=false refuses every request.
  const running = new Map();
  function shareDecode(cacheKey, port) {
    const run = running.get(cacheKey);
    if (!run || run.parts || window.HaloPrototype?.sharedDecode === false) { port.postMessage({ unavailable: true }); port.close(); return false; }
    run.ports.push(port); port.postMessage({ accepted: true }); return true;
  }
  function decodeShared(film, onProgress) {
    return new Promise((resolve, reject) => {
      const { port1, port2 } = new MessageChannel(); let accepted = false;
      const stop = () => { clearTimeout(timer); port1.close(); };
      const receive = resultReceiver(resolve, reject, onProgress, stop);
      const timer = setTimeout(() => { if (!accepted) { stop(); reject(Error('No shared decode')); } }, 3000);
      port1.onmessage = e => { const m = e.data; if (m.accepted) accepted = true; else if (m.unavailable) { stop(); reject(Error('No shared decode')); } else receive(m); };
      try { film.sharedDecode(port2); } catch (error) { stop(); reject(error); }
    });
  }
  function decode(film, onProgress = () => {}) {
    return new Promise((resolve, reject) => {
      const worker = new Worker('decoder-worker.js');
      const run = film.cacheKey && !running.has(film.cacheKey) ? { ports: [], parts: false } : null; if (run) running.set(film.cacheKey, run);
      const pass = m => { if (!run) return; if (m.part) run.parts = true; for (const port of run.ports) { try { port.postMessage(m); } catch { /* that frame is gone */ } } if (m.done || m.error) { running.delete(film.cacheKey); for (const port of run.ports) port.close(); } };
      const receive = resultReceiver(resolve, reject, onProgress, () => worker.terminate());
      worker.onmessage = e => { pass(e.data); receive(e.data); };
      worker.onerror = e => { worker.terminate(); pass({ error: e.message || 'Film decoder failed.' }); reject(Error(e.message || 'Film decoder failed.')); };
      addEventListener('pagehide', () => worker.terminate(), { once: true });
      worker.postMessage({ id: film.id, filmName: film.name, filmUrl: film.filmUrl, mapMetadataUrl: film.mapMetadataUrl, geometryUrl: film.geometryUrl });
    });
  }
  // Decoded replay and map for a catalog film: the per-origin IndexedDB copy when its schema is
  // current, else the decoder worker. Shared by the replay page and the isolated 3D frame
  // (frame-boot.js), which passes the film with its URLs rewritten to its own origin.
  async function openReplay(film, onProgress = () => {}) {
    // film.cache === false (a multi-view tile frame, frame-boot.js) neither reads nor writes this origin's copy.
    let stored; if (film.cache !== false) try { stored = await cached(film.cacheKey); } catch { /* Storage may be unavailable; decoding still works. */ }
    // The cache key omits the host's map metadata (App.cs): a replay decoded before MapMetadata.cs
    // reported scenery parentObject keeps an identity without it, so attached scenery would misplace.
    if(stored?.replay?.nativeFilmInputs?.physicsInputVersion!==1||stored?.replay?.mapVariant?.renderVersion!==1||stored?.replay?.shieldWarningInputs?.schema!=='halo3-shield-warning-inputs/v1'||!Object.hasOwn(stored?.replay?.gameVariant||{},'scoreLimit')||stored?.replay?.map?.sceneryLighting?.placements?.some(p=>!Object.hasOwn(p,'parentObject'))||(stored?.replay?.map?.sceneryLighting&&!stored.replay.map.sceneryLighting.reason&&!Object.hasOwn(stored.replay.map.sceneryLighting,'eldoLikeObjectLighting')))stored=null;
    // Vehicle rows carry the recorded angular velocity since 11-30 (vehicle-playback.js replicated orientation); an older copy is decoded again.
    if(stored?.replay?.vehicles&&stored.replay.vehicles.angularVelocityVersion!==1)stored=null;
    let result;
    if (stored?.replay?.equipment?.schema === 'halo3-recorded-equipment/v3' && stored?.replay?.deathAudioInputs?.schema === 'halo3-recorded-death-inputs/v1' && stored?.replay?.nativeAttachmentVersion === 1 && stored?.replay?.nativeWeaponStateVersion === 1 && stored?.replay?.playerInputVersion === 1 && stored?.replay?.motionVersion === 1 && stored?.replay?.groundWeapons?.schema === 'halo3-ground-weapons/v1' && stored?.replay?.environment?.schema === 'halo3-environment/v1' && stored?.replay?.referenceTableVersion === 2 && stored?.replay?.detonationVersion === 1 && stored?.replay?.actionVersion === 1 && stored?.replay?.inventoryVersion === 1 && stored?.replay?.objectives?.schema === 'halo3-replay-objectives/v1' && stored.replay.combat?.schema === 'halo3-combat-scoreboard/v1' && stored.replay.projectileVersion === 2 && stored.replay.tracerVersion === 1 && stored.replay.vitalityVersion === 1 && stored.replay.blastVersion === 1 && film.geometryUrl) {
      const r = await fetch(film.geometryUrl); if (!r.ok) throw Error('Embedded map geometry is unavailable. Restart the viewer to restore its bundled assets.'); const map = await r.json();
      if (map.hasGeometry && map.vertexCount > 0 && map.triangleCount > 0 && map.sourceMapHash === stored.replay.map.sha256 && map.scenario === stored.replay.map.scenario) { result = { replay: stored.replay, map }; rewriteStored(film.cacheKey, stored.replay); }
    }
    if (!result && typeof film.sharedDecode === 'function') try { result = await decodeShared(film, onProgress); } catch { /* the page is not decoding this film: decode it here */ }
    if (!result) { result = await decode(film, onProgress); }
    if (!stored || result.replay !== stored.replay) { if (film.cache !== false) try { await saveCache(film.cacheKey, result.replay); } catch { /* A full cache must not block playback. */ } }
    return result;
  }
  // Background decode of a film the viewer is likely to open next (the film switcher row under the pointer): decoded
  // and saved to this origin's cache only, so opening it later skips the decode (~21 s in the 3D frame, 12-11).
  // One at a time; a film already cached is skipped. Large films are left alone: a second decoded replay beside the
  // playing one can exhaust the 3D frame's shared 4 GB heap cage (Sandtrap 33 MB film, 11-26).
  const PREFETCH_MAX_FILM_BYTES = 16 * 1048576;
  let prefetching = null;
  const prefetched = new Set();
  async function hasCached(key) { const db = await cacheDB(); try { return (await request(db.transaction('replays').objectStore('replays').getKey(key))) !== undefined; } finally { db.close(); } }
  async function prefetch(film) {
    if (!film?.canDecode || !film.cacheKey || film.cache === false || prefetching || prefetched.has(film.cacheKey)) return false;
    if (!(film.bytes > 0) || film.bytes > PREFETCH_MAX_FILM_BYTES) return false;
    prefetched.add(film.cacheKey);
    prefetching = (async () => {
      try { if (await hasCached(film.cacheKey)) return false; const result = await decode(film); await saveCache(film.cacheKey, result.replay); return true; }
      catch { prefetched.delete(film.cacheKey); return false; }
      finally { prefetching = null; }
    })();
    return prefetching;
  }
  window.HaloLibrary = { openReplay, refresh, prefetch, shareDecode,
    // An in-place swap takes over row clicks with handler(film, sameMap); handler.instant marks same-map rows "instant".
    // Without one a row opens the film as a new page.
    setOpenFilmHandler(handler) { openFilmHandler = typeof handler === 'function' ? handler : null; renderSwitcher(); },
    // The film now shown after an in-place swap (the page URL is replaced to match).
    setCurrentFilm(id) { shownFilmId = id; showFilm(catalog?.films.find(f => f.id === id)); renderSwitcher(); },
    catalogFilm(id) { return catalog?.films.find(f => f.id === id) ?? null; },
    async load() {
    $('filmSwitcher')?.addEventListener('toggle', () => { if (!$('filmSwitcher').open) return; loadPreparedMaps(); refresh().catch(() => {}); });
    await refresh(); const id = currentFilmId(), film = catalog.films.find(f => f.id === id);
    if (!film) { location.replace('home.html'); return new Promise(() => {}); }
    if (!film.canDecode) throw Error(film.reason);
    $('loading').firstElementChild.textContent = `Opening ${mapLabel(film.map)}`;
    $('loading').lastElementChild.textContent = 'Reading this recording\u2026';
    const result = await openReplay(film, text => { $('loading').lastElementChild.textContent = text; });
    // The page keeps the film for the timeline, audio and analysis; no reader here (or in the slice modules it imports, which
    // the 3D frame and sim worker run without them) uses unit-physics-input records. Dropping them as frame-boot.js does
    // frees ~127 MB of the page heap on Assembly (12-12). The page cache above keeps the full film; sentinel-input-state
    // counts the dropped kinds back in.
    window.HaloFrameServices?.dropPhysicsRecords(result.replay);
    window.HALO_REPLAY = result.replay; window.HALO_MAP = result.map;
    await native('status', { text: `${film.name} \u00b7 ${result.replay.players.length} players \u00b7 ${result.map.hasGeometry ? '3D map ready' : 'Tracks only'}` });
  } };
})();

