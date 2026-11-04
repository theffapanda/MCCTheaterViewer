'use strict';
// Dev reader for native state recordings: the streams NativeStateRecorder.exe (MCCTheaterCapture/
// native-state-recorder) writes (mcc-native-state/v1 records, v2 chunks). Only the accuracy tests read it; it
// is never packaged, as the viewer neither records nor plays recordings. native-state-stream.mjs beside it is
// the ES module reader for the .mjs tests. Record layout and engine offsets: MCCTheaterCapture/
// native-state-recorder/NativeStateExport.cpp. A record is a sequence of tagged sections; unknown tags are kept
// raw so newer recorders stay readable.
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const RECORD_MAGIC = 0x4B54534E; // "NSTK" (v1)
const MATRIX_FLOATS = 13; // real_matrix4x3: scale, forward[3], left[3], up[3], position[3]
const FIRST_PERSON_ENTRY_BYTES = 0xD0C, FIRST_PERSON_NODES = 64;

// Unit and weapon fields decoded from the raw object windows. Each offset and type is the one the
// viewer's halo3.dll b209d845 traces state (file named per field); everything else stays raw.
const UNIT_FIELDS = {
  shield: [0xF8, 'f32'],          // hud.js: shield = unit +0xF8 copied to user +0x438 (1802CC691)
  flags: [0x170, 'u32'],          // first-person-eye.mjs: controls bit 0 -> unit+0x170 bit 22 (1803DAF05)
  playerDatum: [0x178, 'u32'],    // decoder-worker.js: state+A0 = low16 of unit+0x178 (player datum)
  controls: [0x188, 'u64'],       // recorder-fire-simulation.js: unit control +0x188 = film controls, bit 32 used
  aim: [0x1AC, 'vec3'],           // native-projectile-origin.js: D = unit aim +0x1AC (0x180368B5E..B77)
  triggers: [0x210, 'f32x2'],     // recorder-fire-simulation.js: trigger analogs +0x210/+0x214 (0x180350F1E)
  primaryHand: [0x262, 'i8'],     // native-dual-wield.js: unit+0x262 primary hand slot (0x180358640)
  secondaryHand: [0x263, 'i8'],   // native-dual-wield.js: unit+0x263 secondary hand slot
  weapons: [0x268, 'u32x4'],      // native-weapon-magazine-state.js: weapon = unit +0x268[slot]
  camo: [0x360, 'f32'],           // player-navpoint-renderer.js: active camo unit +0x360 > 0.9 (180202355)
  crouch: [0x384, 'f32'],         // first-person-eye.mjs: lerp(standing, crouching, unit+0x384) (18037C61E)
  deathTick: [0x3A0, 'i32'],      // halo3-player-navpoints.js: unit+0x3A0 death tick (1803550E2)
};
const WEAPON_FIELDS = {
  heat: [0x188, 'f32'],           // native-weapon-heat-state.js: weapon heat +0x188
  roundsInventory: [0x236, 'i16'],// native-weapon-magazine-state.js: inventory 0x180362F7C = weapon +0x236
  roundsLoaded: [0x23A, 'i16'],   // native-weapon-magazine-state.js: live rounds loaded (+0x23A)
};

function decodeFields(raw, start, fields) {
  const out = {};
  for (const [name, [offset, type]] of Object.entries(fields)) {
    const p = offset - start;
    const size = { f32: 4, u32: 4, i32: 4, u64: 8, vec3: 12, 'f32x2': 8, i8: 1, i16: 2, 'u32x4': 16 }[type];
    if (p < 0 || p + size > raw.length) { out[name] = null; continue; }
    if (type === 'f32') out[name] = raw.readFloatLE(p);
    else if (type === 'u32') out[name] = raw.readUInt32LE(p);
    else if (type === 'i32') out[name] = raw.readInt32LE(p);
    else if (type === 'u64') out[name] = Number(raw.readBigUInt64LE(p));
    else if (type === 'vec3') out[name] = [raw.readFloatLE(p), raw.readFloatLE(p + 4), raw.readFloatLE(p + 8)];
    else if (type === 'f32x2') out[name] = [raw.readFloatLE(p), raw.readFloatLE(p + 4)];
    else if (type === 'i8') out[name] = raw.readInt8(p);
    else if (type === 'i16') out[name] = raw.readInt16LE(p);
    else if (type === 'u32x4') out[name] = [0, 1, 2, 3].map(k => raw.readUInt32LE(p + k * 4));
  }
  return out;
}

function parseSections(b) {
  const sections = {};
  for (let p = 0; p < b.length;) {
    const tag = b.toString('latin1', p, p + 4), bytes = b.readUInt32LE(p + 4);
    if (p + 8 + bytes > b.length) throw Error('Native state section overruns its record: ' + tag);
    sections[tag] = b.subarray(p + 8, p + 8 + bytes);
    p += 8 + bytes;
  }
  return sections;
}

function cursor(b) {
  let p = 0;
  const c = {
    u8: () => b.readUInt8(p++), i8: () => b.readInt8(p++),
    u16: () => { const v = b.readUInt16LE(p); p += 2; return v; },
    u32: () => { const v = b.readUInt32LE(p); p += 4; return v; },
    i32: () => { const v = b.readInt32LE(p); p += 4; return v; },
    f32: () => { const v = b.readFloatLE(p); p += 4; return v; },
    vec: () => [c.f32(), c.f32(), c.f32()],
    raw: n => { const v = b.subarray(p, p + n); if (v.length !== n) throw Error('Truncated native state section'); p += n; return v; },
    done: () => p === b.length,
  };
  return c;
}

function decodeRecord(gameTicks, filmCursor, payload) {
  const s = parseSections(payload), record = { gameTicks, filmCursor, sections: Object.keys(s) };
  if (s.GTIM) { const c = cursor(s.GTIM); record.gameTime = { ticks: c.i32(), secondsPerTick: c.f32() }; }
  if (s.CAMR) { const c = cursor(s.CAMR); record.camera = c.u8() ? { position: c.vec(), forward: c.vec(), up: c.vec(), fovRadians: c.f32() } : null; record.watchedPlayerDatum = c.i32(); }
  if (s.PLYR) { const c = cursor(s.PLYR); record.players = []; for (let n = c.u16(); n > 0; n--) record.players.push({ index: c.u16(), playerDatum: c.u32(), unitDatum: c.u32() }); }
  if (s.OBJS) {
    const c = cursor(s.OBJS); record.objects = [];
    for (let n = c.u32(); n > 0; n--) {
      const object = { datum: c.u32(), definitionTag: c.u32(), headerType: c.u8(), headerFlags: c.u8(), parentDatum: c.u32(), parentNode: c.i8(), position: c.vec(), velocity: c.vec() };
      const nodes = c.u16();
      object.nodes = new Float32Array(nodes * MATRIX_FLOATS);
      for (let k = 0; k < object.nodes.length; k++) object.nodes[k] = c.f32();
      record.objects.push(object);
    }
    if (!c.done()) throw Error('OBJS length mismatch');
  }
  for (const [tag, key, fields] of [['UNIT', 'units', UNIT_FIELDS], ['WEAP', 'weapons', WEAPON_FIELDS]]) {
    if (!s[tag]) continue;
    const c = cursor(s[tag]); record[key] = [];
    for (let n = c.u32(); n > 0; n--) {
      const datum = c.u32(), start = c.u16(), raw = c.raw(c.u16());
      record[key].push({ datum, windowStart: start, raw, ...decodeFields(raw, start, fields) });
    }
    if (!c.done()) throw Error(tag + ' length mismatch');
  }
  if (s.FPML) {
    const c = cursor(s.FPML), owner = c.i32(), models = [];
    for (let n = c.u32(); n > 0; n--) {
      const raw = c.raw(FIRST_PERSON_ENTRY_BYTES), matrices = new Float32Array(FIRST_PERSON_NODES * MATRIX_FLOATS);
      for (let k = 0; k < matrices.length; k++) matrices[k] = raw.readFloatLE(0xC + k * 4);
      models.push({ datum: raw.readUInt32LE(0), value4: raw.readUInt32LE(4), value8: raw.readUInt32LE(8), matrices });
    }
    record.firstPerson = { owner, models };
  }
  // Raw data-array sections: {count, entries [{datum, raw}]}, strides as traced in NativeStateExport.cpp.
  // Slots and strides confirmed by name against the runtime data-array catalog (first spike).
  for (const [tag, key, stride] of [['EFCT', 'effects', 0x9C], ['EFEV', 'effectEvents', 0x14], ['EFLC', 'effectLocations', 0x40], ['EFGS', 'effectGeometrySamples', 0x28],
    ['SEFC', 'screenEffects', 0x2C], ['LGHT', 'lights', 0xE4], ['PRSY', 'particleSystems', 0x5C], ['PRLC', 'particleLocations', 0x60],
    ['PREM', 'particleEmitters', 0x90], ['PRTC', 'particles', 0x7C]]) {
    if (!s[tag]) continue;
    const c = cursor(s[tag]), rows = [];
    for (let n = c.u32(); n > 0; n--) rows.push({ datum: c.u32(), raw: c.raw(stride) });
    if (!c.done()) throw Error(tag + ' length mismatch');
    record[key] = rows;
  }
  // effects_update 18014DBB7 reads the effect tag at +0x08; screen-effect-sources.js: an effect is
  // attached when +0x30 (object) is not NONE.
  for (const e of record.effects || []) Object.assign(e, { effectTag: e.raw.readUInt32LE(0x08), object: e.raw.readUInt32LE(0x30) });
  // area-screen-effects.js: +2 attached, +4 sefc tag, +8 age, +0x0C position, +0x18 object;
  // screen-effect-sources.js: +0x1C node, +0x20 node-local point.
  for (const e of record.screenEffects || []) Object.assign(e, { attached: e.raw.readUInt8(2), screenEffectTag: e.raw.readUInt32LE(4), age: e.raw.readFloatLE(8),
    position: [0, 1, 2].map(k => e.raw.readFloatLE(0x0C + k * 4)), object: e.raw.readUInt32LE(0x18), node: e.raw.readInt16LE(0x1C), localPoint: [0, 1, 2].map(k => e.raw.readFloatLE(0x20 + k * 4)) });
  // 1802A5438: light tag index word +0x04; colour +0xCC..+0xD4 (scaled by intensity at the call).
  for (const l of record.lights || []) Object.assign(l, { lightTagIndex: l.raw.readUInt16LE(0x04), color: [0, 1, 2].map(k => l.raw.readFloatLE(0xCC + k * 4)) });
  // 1802697EB..1802697FD: particle +0x04 next particle, +0x08 owning emitter datum; emitter +0x08 first particle.
  for (const p of record.particles || []) Object.assign(p, { next: p.raw.readUInt32LE(0x04), emitter: p.raw.readUInt32LE(0x08) });
  for (const e of record.particleEmitters || []) e.firstParticle = e.raw.readUInt32LE(0x08);
  if (s.EXPO) { const c = cursor(s.EXPO); record.exposure = c.u8() ? { raw: c.raw(0x368) } : null; }
  if (s.NARR) {
    const c = cursor(s.NARR); record.namedArrays = {};
    for (let n = c.u16(); n > 0; n--) {
      const name = c.raw(c.u8()).toString('latin1'), stride = c.u32(), rows = [];
      for (let k = c.u32(); k > 0; k--) rows.push({ datum: c.u32(), raw: c.raw(stride) });
      record.namedArrays[name] = { stride, rows };
    }
    if (!c.done()) throw Error('NARR length mismatch');
  }
  // NativePlayers.cpp statborg: players x 0x40, teams at +0x400 x 0x18, finalized byte +0x4C8.
  if (s.SCOR) { const c = cursor(s.SCOR); record.scores = c.u8() ? (() => { const statborg = c.raw(0x4C9), round = c.raw(0x100); return { statborg, finalized: statborg[0x4C8] !== 0, roundStateWord: round.readUInt32LE(0x18), roundWindow: round }; })() : null; }
  if (s.FPUS) {
    const c = cursor(s.FPUS);
    if (c.u8()) {
      const user = c.raw(0x30), slots = [];
      for (let k = 0; k < 2; k++) { const slot = c.raw(0x20), handsNodes = c.u32(); slots.push({ state: slot.readUInt32LE(0), weaponDatum: slot.readUInt32LE(0x14), handsNodes, raw: slot }); }
      const m = c.raw(0x34);
      record.firstPersonUser = { unitDatum: user.readUInt32LE(4), firstPersonBody: user.readUInt32LE(0x24), slots, camera: Float32Array.from({ length: MATRIX_FLOATS }, (_, k) => m.readFloatLE(k * 4)), raw: user };
    } else record.firstPersonUser = null;
  }
  return record;
}

// ---- Stream v2: chunk files, keyframes and deltas (NativeStateExport.cpp) ----
const RECORD_MAGIC_V2 = 0x3254534E; // "NST2"
const TICK_RECORD = 1, FRAME_RECORD = 2;
const u32Buffer = value => { const b = Buffer.alloc(4); b.writeUInt32LE(value >>> 0); return b; };
const u16Buffer = value => { const b = Buffer.alloc(2); b.writeUInt16LE(value); return b; };
const sectionBuffer = (tag, payload) => Buffer.concat([Buffer.from(tag, 'latin1'), u32Buffer(payload.length), payload]);

// A chunk is stored raw (.nsc), zlib (.nsc.z, MCCTheaterCapture/native-state-recorder/tools/
// compress-native-state.cjs) or raw deflate (.nsc.dfl, as the viewer's removed recording cache stored them).
function loadChunk(directory, file) {
  const raw = path.join(directory, file);
  const bytes = fs.existsSync(raw) ? fs.readFileSync(raw) : fs.existsSync(raw + '.z') ? zlib.inflateSync(fs.readFileSync(raw + '.z')) : zlib.inflateRawSync(fs.readFileSync(raw + '.dfl'));
  if (bytes.toString('latin1', 0, 8) !== 'MCCNSC2\0') throw Error('Not a native state chunk: ' + file);
  const headerBytes = bytes.readUInt32LE(8), header = JSON.parse(bytes.toString('utf8', 12, 12 + headerBytes));
  if (header.schema !== 'mcc-native-state-chunk/v2') throw Error('Unsupported native state chunk: ' + header.schema);
  return { bytes, header };
}

// Decodes every record of one chunk in order, rebuilding v1 section payloads for each record. Tick
// and frame records keep separate list and blob state (frame records carry the data arrays only the
// render thread can read). Records are kept by byte offset (the index names each one by offset).
function decodeChunk(directory, entry) {
  const { bytes, header } = loadChunk(directory, entry.file);
  const tickLists = new Map(), frameLists = new Map(), tickBlobs = new Map(), frameBlobs = new Map(), ticks = new Map(), byOffset = new Map(), frames = [], framesByOffset = new Map();
  const xor = (a, b) => { const out = Buffer.alloc(a.length); for (let i = 0; i < a.length; i++) out[i] = a[i] ^ b[i]; return out; };
  for (let p = 12 + bytes.readUInt32LE(8); p < bytes.length;) {
    if (bytes.readUInt32LE(p) !== RECORD_MAGIC_V2) throw Error('Native state record magic mismatch at ' + p + ' in ' + entry.file);
    const kind = bytes[p + 4], gameTicks = bytes.readInt32LE(p + 8), filmCursor = bytes.readInt32LE(p + 12), length = bytes.readUInt32LE(p + 16);
    const payload = bytes.subarray(p + 20, p + 20 + length), blobs = kind === TICK_RECORD ? tickBlobs : frameBlobs, lists = kind === TICK_RECORD ? tickLists : frameLists;
    for (let q = 0; q < payload.length;) {
      const tag = payload.toString('latin1', q, q + 4), encoding = payload[q + 4], size = payload.readUInt32LE(q + 5), body = payload.subarray(q + 9, q + 9 + size);
      q += 9 + size;
      if (encoding === 2) blobs.set(tag, Buffer.from(body));
      else if (encoding === 3) { const prior = blobs.get(tag); if (!prior || prior.length !== body.length) throw Error('XOR blob without a same-length predecessor: ' + tag); blobs.set(tag, xor(body, prior)); }
      else if (encoding === 0 || encoding === 1) {
        let map = lists.get(tag);
        if (encoding === 0 || !map) { map = new Map(); lists.set(tag, map); }
        let c = 0;
        const count = body.readUInt32LE(c); c += 4;
        if (encoding === 0) {
          for (let k = 0; k < count; k++) {
            const length = body.readUInt32LE(c), element = Buffer.from(body.subarray(c + 4, c + 4 + length));
            map.set(element.readUInt32LE(tag === 'PLYR' ? 2 : 0) >>> 0, element);
            c += 4 + length;
          }
        } else {
          for (let k = body.readUInt32LE((c += 4) - 4); k > 0; k--) { map.delete(body.readUInt32LE(c) >>> 0); c += 4; }
          for (let k = body.readUInt32LE((c += 4) - 4); k > 0; k--) {
            const key = body.readUInt32LE(c) >>> 0, mode = body[c + 4], length = body.readUInt32LE(c + 5), data = body.subarray(c + 9, c + 9 + length);
            c += 9 + length;
            if (mode === 1) { const prior = map.get(key); if (!prior || prior.length !== length) throw Error('XOR element without a same-length predecessor: ' + tag); map.set(key, xor(data, prior)); }
            else map.set(key, Buffer.from(data));
          }
        }
        if (map.size !== count) throw Error(`List ${tag} holds ${map.size} elements after decoding, record says ${count}`);
      } else throw Error('Unknown section encoding ' + encoding + ' for ' + tag);
    }
    const record = { offset: p, gameTicks, filmCursor, payload: rebuildPayload(lists, blobs, header) };
    if (kind === TICK_RECORD) { ticks.set(gameTicks, record); byOffset.set(p, record); }
    else if (kind === FRAME_RECORD) { frames.push(record); framesByOffset.set(p, record); }
    p += 20 + length;
  }
  return { ticks, byOffset, frames, framesByOffset, header };
}

// Lists ordered by datum index (array order, as v1 wrote them); named arrays rebuilt as one NARR section.
function rebuildPayload(lists, blobs, header) {
  const ordered = map => [...map.entries()].sort((a, b) => (a[0] & 0xFFFF) - (b[0] & 0xFFFF)).map(e => e[1]);
  const sections = [];
  for (const tag of ['GTIM', 'CAMR', 'FPML', 'FPUS', 'EXPO']) if (blobs.has(tag)) sections.push(sectionBuffer(tag, blobs.get(tag)));
  if (lists.has('PLYR')) { const rows = ordered(lists.get('PLYR')); sections.push(sectionBuffer('PLYR', Buffer.concat([u16Buffer(rows.length), ...rows]))); }
  for (const tag of ['OBJS', 'UNIT', 'WEAP', 'EFCT', 'EFEV', 'EFLC', 'EFGS', 'SEFC', 'LGHT', 'PRSY', 'PRLC', 'PREM', 'PRTC'])
    if (lists.has(tag)) { const rows = ordered(lists.get(tag)); sections.push(sectionBuffer(tag, Buffer.concat([u32Buffer(rows.length), ...rows]))); }
  const named = [...lists.keys()].filter(t => /^N\d{3}$/.test(t)).sort();
  if (named.length) {
    const parts = [u16Buffer(named.length)];
    for (const tag of named) {
      const rows = ordered(lists.get(tag)), name = Buffer.from(header.namedArrays[tag] ?? tag, 'latin1'), stride = rows.length ? rows[0].length - 4 : 0;
      parts.push(Buffer.from([name.length]), name, u32Buffer(stride), u32Buffer(rows.length), ...rows);
    }
    sections.push(sectionBuffer('NARR', Buffer.concat(parts)));
  }
  if (blobs.has('SCOR')) sections.push(sectionBuffer('SCOR', blobs.get('SCOR')));
  return Buffer.concat(sections);
}

// Frame sections merged into a tick record; named arrays from both record kinds are kept.
function mergeFrame(record, frame) {
  for (const [key, value] of Object.entries(frame)) {
    if (key === 'gameTicks' || key === 'filmCursor') continue;
    if (key === 'sections') record.sections = [...record.sections, ...value];
    else if (key === 'namedArrays') record.namedArrays = { ...record.namedArrays, ...value };
    else record[key] = value;
  }
  record.frameTicks = frame.gameTicks;
  return record;
}

function openNativeStateV2(directory, index) {
  const ticks = [], frames = [];
  index.chunks.forEach((chunk, c) => {
    chunk.ticks.forEach(t => ticks.push({ chunk: c, gameTicks: t[0], filmCursor: t[1], offset: t[2] }));
    (chunk.frames || []).forEach(f => frames.push({ chunk: c, gameTicks: f[0], filmCursor: f[1], offset: f[2] }));
  });
  // A frame can land in the next chunk (the render thread runs level with or behind the simulation),
  // so frames are looked up across chunks: the latest frame at or before the tick.
  frames.sort((a, b) => a.gameTicks - b.gameTicks || a.chunk - b.chunk || a.offset - b.offset);
  const frameFor = tick => {
    let lo = 0, hi = frames.length - 1, found = null;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (frames[mid].gameTicks <= tick) { found = frames[mid]; lo = mid + 1; } else hi = mid - 1; }
    return found;
  };
  const byTick = new Map(ticks.map((t, i) => [t.gameTicks, i]));
  const cache = [];
  const decoded = c => {
    let hit = cache.find(e => e.c === c);
    if (!hit) { hit = { c, data: decodeChunk(directory, index.chunks[c]) }; cache.unshift(hit); cache.length = Math.min(cache.length, 2); }
    return hit.data;
  };
  const decodeFrame = f => { const frame = decoded(f.chunk).framesByOffset.get(f.offset); return decodeRecord(f.gameTicks, f.filmCursor, frame.payload); };
  function readAt(i) {
    const t = ticks[i], data = decoded(t.chunk), tick = data.byOffset.get(t.offset) ?? data.ticks.get(t.gameTicks);
    const record = decodeRecord(t.gameTicks, t.filmCursor, tick.payload), f = frameFor(t.gameTicks);
    return f ? mergeFrame(record, decodeFrame(f)) : record;
  }
  // v1-compatible index view for callers that read entries/records/diagnostics.
  const view = { ...index, records: ticks.length, entries: ticks.map(t => [t.gameTicks, t.filmCursor, 0, 0]) };
  return { directory, index: view, header: null, byTick, records: ticks.length, readAt, readTick: tick => byTick.has(tick) ? readAt(byTick.get(tick)) : null,
    frames: frames.map(f => [f.gameTicks, f.filmCursor]), readFrame: j => decodeFrame(frames[j]), close: () => { cache.length = 0; } };
}

// A stream still being recorded has no index.json yet; its finished chunks each have a
// chunk-NNNNNN.idx.json, which are read as a partial v2 index.
function partialIndex(directory) {
  const chunks = fs.readdirSync(directory).filter(n => /^chunk-\d{6}\.idx\.json$/.test(n)).sort().map(n => JSON.parse(fs.readFileSync(path.join(directory, n), 'utf8')));
  if (!chunks.length) throw Error('No finished native state chunks in ' + directory);
  return { schema: 'mcc-native-state-index/v2', partial: true, chunks, bytes: chunks.reduce((s, c) => s + c.bytes, 0), wallSeconds: null, diagnostics: null };
}

function openNativeState(directory) {
  const indexFile = path.join(directory, 'index.json');
  const index = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : partialIndex(directory);
  if (index.schema === 'mcc-native-state-index/v2') return openNativeStateV2(directory, index);
  if (index.schema !== 'mcc-native-state-index/v1') throw Error('Unsupported native state index: ' + index.schema);
  const fd = fs.openSync(path.join(directory, 'state.bin'), 'r');
  const read = (bytes, offset) => { const b = Buffer.alloc(bytes); if (fs.readSync(fd, b, 0, bytes, offset) !== bytes) throw Error('Truncated native state stream'); return b; };
  const head = read(12, 0);
  if (head.toString('latin1', 0, 8) !== 'MCCNSV1\0') throw Error('Not a native state stream');
  const header = JSON.parse(read(head.readUInt32LE(8), 12).toString('utf8'));
  if (header.schema !== 'mcc-native-state/v1' || header.engineSha256 !== index.engineSha256) throw Error('Native state header does not match its index');
  const byTick = new Map(index.entries.map((entry, i) => [entry[0], i]));
  function readAt(i) {
    const [gameTicks, filmCursor, offset] = index.entries[i];
    const recordHead = read(16, offset);
    if (recordHead.readUInt32LE(0) !== RECORD_MAGIC || recordHead.readInt32LE(4) !== gameTicks) throw Error('Native state record header mismatch at ' + offset);
    return decodeRecord(gameTicks, filmCursor, read(recordHead.readUInt32LE(12), offset + 16));
  }
  return { directory, index, header, byTick, records: index.entries.length, readAt, readTick: tick => byTick.has(tick) ? readAt(byTick.get(tick)) : null, close: () => fs.closeSync(fd) };
}

// Node k of an object (or a first-person model) as {scale, forward, left, up, position}.
function nodeMatrix(source, k) {
  const m = source.nodes ?? source.matrices, o = k * MATRIX_FLOATS;
  return { scale: m[o], forward: [m[o + 1], m[o + 2], m[o + 3]], left: [m[o + 4], m[o + 5], m[o + 6]], up: [m[o + 7], m[o + 8], m[o + 9]], position: [m[o + 10], m[o + 11], m[o + 12]] };
}

module.exports = { openNativeState, decodeRecord, decodeChunk, nodeMatrix, MATRIX_FLOATS, UNIT_FIELDS, WEAPON_FIELDS };
