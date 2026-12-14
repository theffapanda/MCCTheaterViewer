/* Rewrites one decoded film in this origin's IndexedDB cache without its unit-physics-input records (library.js
 * leanReplay stores new copies that way). Reading a copy blocks the thread that opens the film, and those records are
 * about half of it although every reader drops them at once. Runs once per older copy, off the page's threads. */
'use strict';
importScripts('frame-services.js');
self.onmessage = e => {
  const finish = rewritten => { self.postMessage({rewritten}); self.close(); };
  const open = indexedDB.open('mcc-theater-beta', 3);
  open.onerror = () => finish(false); open.onupgradeneeded = () => open.transaction.abort();
  open.onsuccess = () => {
    const db = open.result, tx = db.transaction('replays', 'readwrite'), store = tx.objectStore('replays'); let rewritten = false;
    tx.oncomplete = () => { db.close(); finish(rewritten); }; tx.onabort = tx.onerror = () => { db.close(); finish(false); };
    const read = store.get(e.data.key);
    // Same transaction: an eviction or a fresh decode cannot slip in between.
    read.onsuccess = () => { const entry = read.result; if (entry?.replay && self.HaloFrameServices.dropPhysicsRecords(entry.replay) > 0) { rewritten = true; store.put(entry); } };
  };
};
