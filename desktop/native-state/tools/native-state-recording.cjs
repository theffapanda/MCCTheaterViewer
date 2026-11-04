'use strict';
// Finds a native state recording by film for the dev accuracy tests (desktop/tools, desktop/native-state/tools),
// which read recordings as the native reference; the viewer itself neither records nor reads them (the recorder is
// MCCTheaterCapture/native-state-recorder). Existing recordings stay where the viewer's recording cache, removed on
// 10-30, left them: <viewer data dir>\NativeState\<key>\state beside a complete.json or partial.json marker. Folder
// names are old cache keys, so a test must not name one. With several recordings of one film, the choice is
// deterministic: marker cacheVersion native-state-v2 first, then complete before partial, then the newest marker,
// then the folder name.
//   recordingStateDir('6eef7f40') -> <viewer data dir>\NativeState\<key>\state; a path naming the missing
//   film when there is no recording of it (callers already skip when their chunk files are absent).
const fs = require('fs'), path = require('path');
const CACHE_VERSION = 'native-state-v2';

function recordingStateDir(filmPrefix, dataDir = path.join(process.env.LOCALAPPDATA || '', 'MCCTheaterViewer', 'Beta')) {
  const root = path.join(dataDir, 'NativeState'), found = [];
  let names = [];
  try { names = fs.readdirSync(root); } catch { /* no cache yet */ }
  for (const name of names) {
    let film = null;
    try { film = JSON.parse(fs.readFileSync(path.join(root, name, 'state', 'index.json'), 'utf8')).filmSha256; } catch { continue; }
    if (typeof film !== 'string' || !film.startsWith(filmPrefix)) continue;
    const marker = ['complete.json', 'partial.json'].map(file => path.join(root, name, file)).find(file => fs.existsSync(file));
    let version = null;
    try { version = marker ? JSON.parse(fs.readFileSync(marker, 'utf8')).cacheVersion : null; } catch { /* unreadable marker */ }
    found.push({ name, dir: path.join(root, name, 'state'), current: version === CACHE_VERSION, complete: !!marker && marker.endsWith('complete.json'), used: marker ? fs.statSync(marker).mtimeMs : 0 });
  }
  found.sort((a, b) => b.current - a.current || b.complete - a.complete || b.used - a.used || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return found[0]?.dir ?? path.join(root, '(no recording of film ' + filmPrefix + ')', 'state');
}

exports.recordingStateDir = recordingStateDir;
