/* Desktop-only adapter. The regular browser viewer keeps its existing server. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id), pending = new Map(); let sequence = 0, catalog;
  // A string message is a raw native result ("R" + id + "\n" + json text, App.cs): it resolves as {__rawJson: text} and
  // its consumer parses it (the corpse bake worker on its own heap); the browser parses none of it here.
  window.chrome.webview.addEventListener('message', e => {
    const d = e.data;
    if (typeof d === 'string') { if (d.charCodeAt(0) !== 82) return; const nl = d.indexOf('\n'); if (nl < 0) return; const waiter = pending.get(d.slice(1, nl)); if (!waiter) return; pending.delete(d.slice(1, nl)); waiter.resolve({ __rawJson: d.slice(nl + 1) }); return; }
    // Host-initiated events carry {event} and no id (NativeView wheel input: 'native-view-wheel').
    if (d && typeof d.event === 'string') { window.dispatchEvent(new CustomEvent('mcc-native-event', { detail: d })); return; }
    const waiter = pending.get(d.id); if (!waiter) return; pending.delete(d.id); d.ok ? waiter.resolve(d.data) : waiter.reject(Error(d.error));
  });
  // extra.__rawRequest: the request's members already as JSON text (the corpse bake worker serializes its own host
  // requests); id and action are spliced in and the string is posted as is (App.cs reads string messages).
  function native(action, extra = {}) { return new Promise((resolve, reject) => { const id = String(++sequence); pending.set(id, { resolve, reject });
    if (typeof extra.__rawRequest === 'string') { const text = extra.__rawRequest, head = '{"id":' + JSON.stringify(id) + ',"action":' + JSON.stringify(action); window.chrome.webview.postMessage(text.length > 2 && text[0] === '{' ? head + ',' + text.slice(1) : head + '}'); return; }
    window.chrome.webview.postMessage({ id, action, ...extra }); }); }
  const cacheDB = () => new Promise((resolve, reject) => { const r = indexedDB.open('mcc-theater-beta', 2); r.onupgradeneeded = () => { const store = r.result.objectStoreNames.contains('replays') ? r.transaction.objectStore('replays') : r.result.createObjectStore('replays', { keyPath: 'key' }); if (!store.indexNames.contains('saved')) store.createIndex('saved', 'saved'); }; r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  async function cached(key) { const db = await cacheDB(); try { return await new Promise((resolve, reject) => { const r = db.transaction('replays').objectStore('replays').get(key); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); } finally { db.close(); } }
  async function saveCache(key, replay) {
    const db = await cacheDB();
    try {
      const keys = await new Promise((resolve, reject) => { const r = db.transaction('replays').objectStore('replays').index('saved').getAllKeys(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
      // Keep at most three decoded films; maps are shared packaged assets.
      await new Promise((resolve, reject) => { const tx = db.transaction('replays', 'readwrite'), store = tx.objectStore('replays'); for (const old of keys.filter(x => x !== key).reverse().slice(2)) store.delete(old); store.put({ key, saved: Date.now(), replay }); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
    } finally { db.close(); }
  }
  async function clearCache() { const db = await cacheDB(); try { await new Promise((resolve, reject) => { const tx = db.transaction('replays', 'readwrite'); tx.objectStore('replays').clear(); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); }); } finally { db.close(); } }
  // Shared buffers the host posts (App.cs "renderer-enable": PostSharedBufferToScript with {channel}); the native 3D view
  // writes its per-tick object packet into 'native-view' (slice/native-view-objects.js) and the host reads it in place.
  const sharedBuffers = new Map();
  window.chrome.webview.addEventListener('sharedbufferreceived', e => { let info = {}; try { info = typeof e.additionalData === 'string' ? JSON.parse(e.additionalData || '{}') : (e.additionalData || {}); } catch { /* no data */ } /* the runtime hands additionalData to script already parsed (an object), not as JSON text (checked 11-21) */ try { const buffer = e.getBuffer(); sharedBuffers.set(String(info.channel || ''), buffer); console.log('shared buffer received', info.channel, buffer.byteLength); } catch (error) { console.error('shared buffer', error); } });
  // A nested frame (slice/embed.html reads this object through HaloHost) may ask here while the buffer landed on the page or
  // the parent frame: fall through the same-origin parents.
  const sharedBuffer = name => { const own = sharedBuffers.get(name); if (own) return own; try { if (window.parent !== window) return window.parent.MCCDesktop?.sharedBuffer?.(name) ?? null; } catch { /* cross-origin parent */ } return null; };
  window.MCCDesktop = { native, clearCache, sharedBuffer };
  async function refresh() {
    catalog = await native('catalog');
    const selected = $('filmSelect').value || new URLSearchParams(location.search).get('film'); $('filmSelect').replaceChildren();
    for (const film of catalog.films) { const option = document.createElement('option'); option.value = film.id; option.textContent = `${film.map} \u00b7 ${film.name}`; option.disabled = !film.canDecode; option.title = film.reason || film.name; $('filmSelect').append(option); }
    if (catalog.films.some(f => f.id === selected)) $('filmSelect').value = selected;
    $('libraryStatus').textContent = `${catalog.films.length} films \u00b7 desktop beta`; $('movieFolder').textContent = catalog.movies;
    $('openFilm').disabled = !catalog.films.some(f => f.canDecode); return catalog;
  }
  function decode(film, onProgress = () => {}) {
    return new Promise((resolve, reject) => {
      const worker = new Worker('decoder-worker.js');
      // The worker sends { replay, map } as ordered parts (decoder-worker.js postResultParts):
      // a shell creates an empty object/array at its path, a value fills a key, items fill an array slice.
      let root = null;
      const parentOf = path => { let node = root; for (let i = 0; i < path.length - 1; i++) node = node[path[i]]; return node; };
      const addPart = part => {
        const value = part.shell === 'array' ? new Array(part.length) : part.shell === 'object' ? {} : part.value;
        if (!part.path.length) { root = value; return; }
        const parent = parentOf(part.path), key = part.path.at(-1);
        if (part.items) { const target = parent[key], items = part.items; for (let i = 0; i < items.length; i++) if (i in items) target[part.start + i] = items[i]; return; }
        parent[key] = value;
      };
      worker.onmessage = e => {
        const m = e.data;
        if (m.part) { try { addPart(m.part); } catch (error) { worker.terminate(); reject(error); } }
        else if (m.error) { worker.terminate(); reject(Error(m.error)); }
        else if (m.done) { worker.terminate(); resolve(m.parts ? { replay: root?.replay, map: root?.map } : m); }
        else if (m.phase) onProgress(`${m.phase} \u00b7 ${m.progress || 0}%`);
      };
      worker.onerror = e => { worker.terminate(); reject(Error(e.message || 'Film decoder failed.')); };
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
      if (map.hasGeometry && map.vertexCount > 0 && map.triangleCount > 0 && map.sourceMapHash === stored.replay.map.sha256 && map.scenario === stored.replay.map.scenario) result = { replay: stored.replay, map };
    }
    if (!result) { result = await decode(film, onProgress); if (film.cache !== false) try { await saveCache(film.cacheKey, result.replay); } catch { /* A full cache must not block playback. */ } }
    return result;
  }
  window.HaloLibrary = { openReplay, async load() {
    $('openFilm').onclick = () => { if ($('filmSelect').value) location.assign('index.html?film=' + $('filmSelect').value); };
    $('refreshFilms').onclick = () => refresh().catch(e => $('libraryStatus').textContent = e.message);
    await refresh(); const id = new URLSearchParams(location.search).get('film'), film = catalog.films.find(f => f.id === id);
    if (!film) { location.replace('home.html'); return new Promise(() => {}); }
    if (!film.canDecode) throw Error(film.reason);
    $('filmSelect').value = id; $('loading').firstElementChild.textContent = `Opening ${film.map}`;
    $('loading').lastElementChild.textContent = 'Reading this recording\u2026';
    const result = await openReplay(film, text => { $('loading').lastElementChild.textContent = text; });
    window.HALO_REPLAY = result.replay; window.HALO_MAP = result.map;
    await native('status', { text: `${film.name} \u00b7 ${result.replay.players.length} players \u00b7 ${result.map.hasGeometry ? '3D map ready' : 'Tracks only'}` });
  } };
})();

