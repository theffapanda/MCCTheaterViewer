/* Desktop-only adapter. The regular browser viewer keeps its existing server. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id), pending = new Map(); let sequence = 0, catalog;
  window.chrome.webview.addEventListener('message', e => { const waiter = pending.get(e.data.id); if (!waiter) return; pending.delete(e.data.id); e.data.ok ? waiter.resolve(e.data.data) : waiter.reject(Error(e.data.error)); });
  function native(action, extra = {}) { return new Promise((resolve, reject) => { const id = String(++sequence); pending.set(id, { resolve, reject }); window.chrome.webview.postMessage({ id, action, ...extra }); }); }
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
  window.MCCDesktop = { native, clearCache };
  async function refresh() {
    catalog = await native('catalog');
    const selected = $('filmSelect').value || new URLSearchParams(location.search).get('film'); $('filmSelect').replaceChildren();
    for (const film of catalog.films) { const option = document.createElement('option'); option.value = film.id; option.textContent = `${film.map} \u00b7 ${film.name}`; option.disabled = !film.canDecode; option.title = film.reason || film.name; $('filmSelect').append(option); }
    if (catalog.films.some(f => f.id === selected)) $('filmSelect').value = selected;
    $('libraryStatus').textContent = `${catalog.films.length} films \u00b7 desktop beta`; $('movieFolder').textContent = catalog.movies;
    $('openFilm').disabled = !catalog.films.some(f => f.canDecode); return catalog;
  }
  function decode(film) {
    return new Promise((resolve, reject) => {
      const worker = new Worker('decoder-worker.js');
      worker.onmessage = e => {
        const m = e.data;
        if (m.error) { worker.terminate(); reject(Error(m.error)); }
        else if (m.done) { worker.terminate(); resolve(m); }
        else if (m.phase) $('loading').lastElementChild.textContent = `${m.phase} \u00b7 ${m.progress || 0}%`;
      };
      worker.onerror = e => { worker.terminate(); reject(Error(e.message || 'Film decoder failed.')); };
      addEventListener('pagehide', () => worker.terminate(), { once: true });
      worker.postMessage({ id: film.id, filmName: film.name, filmUrl: film.filmUrl, mapMetadataUrl: film.mapMetadataUrl, geometryUrl: film.geometryUrl });
    });
  }
  window.HaloLibrary = { async load() {
    $('openFilm').onclick = () => { if ($('filmSelect').value) location.assign('index.html?film=' + $('filmSelect').value); };
    $('refreshFilms').onclick = () => refresh().catch(e => $('libraryStatus').textContent = e.message);
    await refresh(); const id = new URLSearchParams(location.search).get('film'), film = catalog.films.find(f => f.id === id);
    if (!film) { location.replace('home.html'); return new Promise(() => {}); }
    if (!film.canDecode) throw Error(film.reason);
    $('filmSelect').value = id; $('loading').firstElementChild.textContent = `Opening ${film.map}`;
    $('loading').lastElementChild.textContent = 'Reading this recording\u2026';
    let stored; try { stored = await cached(film.cacheKey); } catch { /* Storage may be unavailable; decoding still works. */ }
    // The cache key omits the host's map metadata (App.cs): a replay decoded before MapMetadata.cs
    // reported scenery parentObject keeps an identity without it, so attached scenery would misplace.
    if(stored?.replay?.nativeFilmInputs?.physicsInputVersion!==1||stored?.replay?.mapVariant?.renderVersion!==1||stored?.replay?.shieldWarningInputs?.schema!=='halo3-shield-warning-inputs/v1'||!Object.hasOwn(stored?.replay?.gameVariant||{},'scoreLimit')||stored?.replay?.map?.sceneryLighting?.placements?.some(p=>!Object.hasOwn(p,'parentObject')))stored=null;
    let result;
    if (stored?.replay?.equipment?.schema === 'halo3-recorded-equipment/v3' && stored?.replay?.deathAudioInputs?.schema === 'halo3-recorded-death-inputs/v1' && stored?.replay?.nativeAttachmentVersion === 1 && stored?.replay?.nativeWeaponStateVersion === 1 && stored?.replay?.playerInputVersion === 1 && stored?.replay?.motionVersion === 1 && stored?.replay?.groundWeapons?.schema === 'halo3-ground-weapons/v1' && stored?.replay?.environment?.schema === 'halo3-environment/v1' && stored?.replay?.referenceTableVersion === 2 && stored?.replay?.detonationVersion === 1 && stored?.replay?.actionVersion === 1 && stored?.replay?.inventoryVersion === 1 && stored?.replay?.objectives?.schema === 'halo3-replay-objectives/v1' && stored.replay.combat?.schema === 'halo3-combat-scoreboard/v1' && stored.replay.projectileVersion === 2 && stored.replay.tracerVersion === 1 && stored.replay.vitalityVersion === 1 && stored.replay.blastVersion === 1 && film.geometryUrl) {
      const r = await fetch(film.geometryUrl); if (!r.ok) throw Error('Embedded map geometry is unavailable. Restart the viewer to restore its bundled assets.'); const map = await r.json();
      if (map.hasGeometry && map.vertexCount > 0 && map.triangleCount > 0 && map.sourceMapHash === stored.replay.map.sha256 && map.scenario === stored.replay.map.scenario) result = { replay: stored.replay, map };
    }
    if (!result) { result = await decode(film); try { await saveCache(film.cacheKey, result.replay); } catch { /* A full cache must not block playback. */ } }
    window.HALO_REPLAY = result.replay; window.HALO_MAP = result.map;
    await native('status', { text: `${film.name} \u00b7 ${result.replay.players.length} players \u00b7 ${result.map.hasGeometry ? '3D map ready' : 'Tracks only'}` });
  } };
})();

