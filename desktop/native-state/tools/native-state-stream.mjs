// Dev reader (ES module) for native state recordings (mcc-native-state-chunk/v2): the streams
// NativeStateRecorder.exe (MCCTheaterCapture/native-state-recorder) writes from halo3.dll. Record layout and
// every engine offset: MCCTheaterCapture/native-state-recorder/NativeStateExport.cpp and VENDORED.md. Only
// the accuracy tests read it (desktop/tools, desktop/native-state/tools); it is never packaged, as the viewer
// neither records nor plays recordings. It decodes the same records as native-state-stream.cjs next to it.
// Until 10-30 it was the viewer page's reader (desktop/web/native-state-stream.js): the selective decode and
// the packs below served that removed F1 playback and are kept as they were.
//
// A chunk holds 600 game ticks and opens with keyframes. Tick records carry the simulation (from
// the playback thread); frame records carry what the render thread drew (camera, first-person
// models, exposure, particles, decals...). A cursor applies a chunk's records in order: lists are
// keyed by datum with XOR deltas, unchanged blobs are omitted.

const RECORD_MAGIC = 0x3254534E; // "NST2"
export const TICK_RECORD = 1, FRAME_RECORD = 2;
export const MATRIX_FLOATS = 13; // real_matrix4x3: scale, forward[3], left[3], up[3], position[3]
const FIRST_PERSON_ENTRY_BYTES = 0xD0C, FIRST_PERSON_NODES = 64;

// Unit and weapon fields decoded from the raw object windows (offsets as traced by the viewer's
// halo3.dll b209d845 work; the file named per field in native-state-stream.cjs).
export const UNIT_FIELDS = {
  shield: [0xF8, 'f32'], flags: [0x170, 'u32'], playerDatum: [0x178, 'u32'], controls: [0x188, 'u64'], aim: [0x1AC, 'vec3'],
  triggers: [0x210, 'f32x2'], primaryHand: [0x262, 'i8'], secondaryHand: [0x263, 'i8'], weapons: [0x268, 'u32x4'],
  camo: [0x360, 'f32'], crouch: [0x384, 'f32'], deathTick: [0x3A0, 'i32'],
};
export const WEAPON_FIELDS = { heat: [0x188, 'f32'], roundsInventory: [0x236, 'i16'], roundsLoaded: [0x23A, 'i16'] };
// Data-array tags exported from traced TLS slots: [record key, element stride].
const ARRAY_TAGS = {
  EFCT: ['effects', 0x9C], EFEV: ['effectEvents', 0x14], EFLC: ['effectLocations', 0x40], EFGS: ['effectGeometrySamples', 0x28],
  SEFC: ['screenEffects', 0x2C], LGHT: ['lights', 0xE4], PRSY: ['particleSystems', 0x5C], PRLC: ['particleLocations', 0x60],
  PREM: ['particleEmitters', 0x90], PRTC: ['particles', 0x7C],
};

const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const text = (bytes, start, length) => String.fromCharCode(...bytes.subarray(start, start + length));
const u32 = (bytes, at) => view(bytes).getUint32(at, true);
const xor = (a, b) => { const out = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) out[i] = a[i] ^ b[i]; return out; };
const floats = (bytes, at, count) => { const v = view(bytes), out = new Float32Array(count); for (let k = 0; k < count; k++) out[k] = v.getFloat32(at + k * 4, true); return out; };

// Splits one chunk file into its header and records (payloads are views into `bytes`).
export function parseChunk(bytes) {
  if (text(bytes, 0, 8) !== 'MCCNSC2\0') throw Error('Not a native state chunk');
  const headerBytes = u32(bytes, 8), header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + headerBytes)));
  if (header.schema !== 'mcc-native-state-chunk/v2') throw Error('Unsupported native state chunk: ' + header.schema);
  const v = view(bytes), records = [], byOffset = new Map();
  for (let p = 12 + headerBytes; p < bytes.length;) {
    if (v.getUint32(p, true) !== RECORD_MAGIC) throw Error('Native state record magic mismatch at ' + p);
    const length = v.getUint32(p + 16, true);
    const record = { index: records.length, offset: p, kind: bytes[p + 4], keyframe: (bytes[p + 5] & 1) === 1, gameTicks: v.getInt32(p + 8, true), filmCursor: v.getInt32(p + 12, true), payload: bytes.subarray(p + 20, p + 20 + length) };
    records.push(record);
    byOffset.set(p, record);
    p += 20 + length;
  }
  return { header, records, byOffset };
}

// Section encodings (NativeStateExport.cpp:269-316): 0 list keyframe, 1 list delta, 2 blob, 3 XOR blob. `wanted`
// (optional Set of tags) is the F1 selective decode: an unwanted section is skipped before its body is touched.
// Deltas only XOR against the same tag's predecessor, so whole skipped tags leave the kept ones exact (measured
// equal to readTick on Cyberdyne chunks 1 and 25: f1 tags 0.23-0.34 ms per tick against 0.52-0.55 ms full).
export function applySections(payload, lists, blobs, wanted = null) {
  for (let q = 0; q < payload.length;) {
    const tag = text(payload, q, 4), encoding = payload[q + 4], size = u32(payload, q + 5), start = q + 9;
    q += 9 + size;
    if (wanted && !wanted.has(tag)) continue;
    const body = payload.subarray(start, start + size);
    if (encoding === 2) blobs.set(tag, body);
    else if (encoding === 3) {
      const prior = blobs.get(tag);
      if (!prior || prior.length !== body.length) throw Error('XOR blob without a same-length predecessor: ' + tag);
      blobs.set(tag, xor(body, prior));
    } else if (encoding === 0 || encoding === 1) {
      let map = lists.get(tag);
      if (encoding === 0 || !map) { map = new Map(); lists.set(tag, map); }
      let c = 0;
      const count = u32(body, c); c += 4;
      if (encoding === 0) {
        for (let k = 0; k < count; k++) {
          const length = u32(body, c), element = body.subarray(c + 4, c + 4 + length);
          map.set(u32(element, tag === 'PLYR' ? 2 : 0), element);
          c += 4 + length;
        }
      } else {
        let removed = u32(body, c); c += 4;
        for (; removed > 0; removed--) { map.delete(u32(body, c)); c += 4; }
        let changed = u32(body, c); c += 4;
        for (; changed > 0; changed--) {
          const key = u32(body, c), mode = body[c + 4], length = u32(body, c + 5), data = body.subarray(c + 9, c + 9 + length);
          c += 9 + length;
          if (mode === 1) {
            const prior = map.get(key);
            if (!prior || prior.length !== length) throw Error('XOR element without a same-length predecessor: ' + tag);
            map.set(key, xor(data, prior));
          } else map.set(key, data);
        }
      }
      if (map.size !== count) throw Error(`List ${tag} holds ${map.size} elements after decoding, record says ${count}`);
    } else throw Error('Unknown section encoding ' + encoding + ' for ' + tag);
  }
}

// Applies one chunk's records in order; tick and frame records keep separate state. {tickTags, frameTags}: optional
// Sets of the tags to apply per record kind (selective decode); an empty Set skips that kind's records entirely
// (the F1 boundary walk: frame records only). Without them every section is applied, as readTick needs.
export class ChunkCursor {
  constructor(chunk, { tickTags = null, frameTags = null } = {}) { this.chunk = chunk; this.tickTags = tickTags; this.frameTags = frameTags; this.reset(); }
  reset() { this.next = 0; this.tick = { lists: new Map(), blobs: new Map(), record: null }; this.frame = { lists: new Map(), blobs: new Map(), record: null }; }
  // After this call the state includes every record up to and including `record`.
  advanceTo(record) {
    if (record.index < this.next - 1) this.reset();
    while (this.next <= record.index) {
      const r = this.chunk.records[this.next++], tick = r.kind === TICK_RECORD, state = tick ? this.tick : this.frame, wanted = tick ? this.tickTags : this.frameTags;
      if (!wanted || wanted.size) applySections(r.payload, state.lists, state.blobs, wanted);
      state.record = r;
    }
  }
}

function decodeFields(raw, start, fields) {
  const v = view(raw), out = {};
  for (const [name, [offset, type]] of Object.entries(fields)) {
    const p = offset - start, size = { f32: 4, u32: 4, i32: 4, u64: 8, vec3: 12, 'f32x2': 8, i8: 1, i16: 2, 'u32x4': 16 }[type];
    if (p < 0 || p + size > raw.length) { out[name] = null; continue; }
    if (type === 'f32') out[name] = v.getFloat32(p, true);
    else if (type === 'u32') out[name] = v.getUint32(p, true);
    else if (type === 'i32') out[name] = v.getInt32(p, true);
    else if (type === 'u64') out[name] = Number(v.getBigUint64(p, true));
    else if (type === 'vec3') out[name] = [0, 1, 2].map(k => v.getFloat32(p + k * 4, true));
    else if (type === 'f32x2') out[name] = [v.getFloat32(p, true), v.getFloat32(p + 4, true)];
    else if (type === 'i8') out[name] = v.getInt8(p);
    else if (type === 'i16') out[name] = v.getInt16(p, true);
    else if (type === 'u32x4') out[name] = [0, 1, 2, 3].map(k => v.getUint32(p + k * 4, true));
  }
  return out;
}

// List elements in datum-index order (array order, as the engine holds them).
const ordered = map => [...map.entries()].sort((a, b) => (a[0] & 0xFFFF) - (b[0] & 0xFFFF)).map(e => e[1]);

// Decodes the list and blob state of one record kind into the reader's record fields.
export function decodeState(lists, blobs, header, record = {}) {
  const sections = [];
  const blob = tag => { const b = blobs.get(tag); if (b) sections.push(tag); return b; };
  const list = tag => { const m = lists.get(tag); if (m) sections.push(tag); return m; };
  const gtim = blob('GTIM');
  if (gtim) { const v = view(gtim); record.gameTime = { ticks: v.getInt32(0, true), secondsPerTick: v.getFloat32(4, true) }; }
  const camr = blob('CAMR');
  if (camr) {
    const v = view(camr);
    record.camera = camr[0] ? { position: [1, 5, 9].map(o => v.getFloat32(o, true)), forward: [13, 17, 21].map(o => v.getFloat32(o, true)), up: [25, 29, 33].map(o => v.getFloat32(o, true)), fovRadians: v.getFloat32(37, true) } : null;
    record.watchedPlayerDatum = v.getInt32(camr[0] ? 41 : 1, true);
  }
  const players = list('PLYR');
  if (players) record.players = ordered(players).map(e => { const v = view(e); return { index: v.getUint16(0, true), playerDatum: v.getUint32(2, true), unitDatum: v.getUint32(6, true) }; });
  const objects = list('OBJS');
  if (objects) record.objects = ordered(objects).map(e => {
    const v = view(e), nodes = v.getUint16(39, true);
    return { datum: v.getUint32(0, true), definitionTag: v.getUint32(4, true), headerType: e[8], headerFlags: e[9], parentDatum: v.getUint32(10, true), parentNode: v.getInt8(14),
      position: [15, 19, 23].map(o => v.getFloat32(o, true)), velocity: [27, 31, 35].map(o => v.getFloat32(o, true)), nodes: floats(e, 41, nodes * MATRIX_FLOATS) };
  });
  for (const [tag, key, fields] of [['UNIT', 'units', UNIT_FIELDS], ['WEAP', 'weapons', WEAPON_FIELDS]]) {
    const map = list(tag);
    if (map) record[key] = ordered(map).map(e => { const v = view(e), start = v.getUint16(4, true), raw = e.subarray(8, 8 + v.getUint16(6, true)); return { datum: v.getUint32(0, true), windowStart: start, raw, ...decodeFields(raw, start, fields) }; });
  }
  const fpml = blob('FPML');
  if (fpml) {
    const v = view(fpml), count = v.getUint32(4, true), models = [];
    for (let n = 0; n < count; n++) {
      const at = 8 + n * FIRST_PERSON_ENTRY_BYTES;
      models.push({ datum: v.getUint32(at, true), value4: v.getUint32(at + 4, true), value8: v.getUint32(at + 8, true), matrices: floats(fpml, at + 0xC, FIRST_PERSON_NODES * MATRIX_FLOATS) });
    }
    record.firstPerson = { owner: v.getInt32(0, true), models };
  }
  for (const [tag, [key, stride]] of Object.entries(ARRAY_TAGS)) {
    const map = list(tag);
    if (map) record[key] = ordered(map).map(e => ({ datum: u32(e, 0), raw: e.subarray(4, 4 + stride) }));
  }
  // effects_update 18014DBB7 reads the effect tag at +0x08; screen-effect-sources.js: attached when +0x30 is not NONE.
  for (const e of record.effects || []) { const v = view(e.raw); Object.assign(e, { effectTag: v.getUint32(0x08, true), object: v.getUint32(0x30, true) }); }
  // area-screen-effects.js: +2 attached, +4 sefc tag, +8 age, +0x0C position, +0x18 object; +0x1C node, +0x20 node-local point.
  for (const e of record.screenEffects || []) { const v = view(e.raw); Object.assign(e, { attached: e.raw[2], screenEffectTag: v.getUint32(4, true), age: v.getFloat32(8, true),
    position: [0, 1, 2].map(k => v.getFloat32(0x0C + k * 4, true)), object: v.getUint32(0x18, true), node: v.getInt16(0x1C, true), localPoint: [0, 1, 2].map(k => v.getFloat32(0x20 + k * 4, true)) }); }
  // 1802A5438: light tag index word +0x04; colour +0xCC..+0xD4.
  for (const l of record.lights || []) { const v = view(l.raw); Object.assign(l, { lightTagIndex: v.getUint16(0x04, true), color: [0, 1, 2].map(k => v.getFloat32(0xCC + k * 4, true)) }); }
  // 1802697EB..1802697FD: particle +0x04 next particle, +0x08 owning emitter; emitter +0x08 first particle.
  for (const p of record.particles || []) Object.assign(p, { next: u32(p.raw, 0x04), emitter: u32(p.raw, 0x08) });
  for (const e of record.particleEmitters || []) e.firstParticle = u32(e.raw, 0x08);
  const expo = blob('EXPO');
  if (expo) record.exposure = expo[0] ? { raw: expo.subarray(1, 1 + 0x368) } : null;
  const named = [...lists.keys()].filter(t => /^N\d{3}$/.test(t)).sort();
  if (named.length) {
    sections.push('NARR');
    record.namedArrays = record.namedArrays || {};
    for (const tag of named) {
      const rows = ordered(lists.get(tag));
      record.namedArrays[header.namedArrays[tag] ?? tag] = { stride: rows.length ? rows[0].length - 4 : 0, rows: rows.map(e => ({ datum: u32(e, 0), raw: e.subarray(4) })) };
    }
  }
  // NativePlayers.cpp statborg: players x 0x40, teams at +0x400 x 0x18, finalized byte +0x4C8.
  const scor = blob('SCOR');
  if (scor) record.scores = scor[0] ? { statborg: scor.subarray(1, 1 + 0x4C9), finalized: scor[1 + 0x4C8] !== 0, roundStateWord: u32(scor, 1 + 0x4C9 + 0x18), roundWindow: scor.subarray(1 + 0x4C9, 1 + 0x4C9 + 0x100) } : null;
  const fpus = blob('FPUS');
  if (fpus) {
    if (fpus[0]) {
      const user = fpus.subarray(1, 0x31), slots = [];
      for (let k = 0; k < 2; k++) { const at = 0x31 + k * 0x24, slot = fpus.subarray(at, at + 0x20); slots.push({ state: u32(slot, 0), weaponDatum: u32(slot, 0x14), handsNodes: u32(fpus, at + 0x20), raw: slot }); }
      record.firstPersonUser = { unitDatum: u32(user, 4), firstPersonBody: u32(user, 0x24), slots, camera: floats(fpus, 0x31 + 2 * 0x24, MATRIX_FLOATS), raw: user };
    } else record.firstPersonUser = null;
  }
  record.sections = [...(record.sections || []), ...sections];
  return record;
}

// F1 playback packs ('mcc-native-state-pack/v1', f1-runtime.json plan step 5): the prefetch worker turns one tick
// into a self-contained keyframe of a profile's sections, so the page decodes it without the 39-99 MB raw chunk.
// Header (16 bytes): i32 gameTicks, i32 filmCursor, i32 frameTicks (-1: no frame at or before the tick), u32 tick
// section bytes; then the tick sections, then the frame sections. Sections use the v2 encodings 0 (list keyframe,
// u32 count then (u32 length, element) in datum-index order) and 2 (blob), so decodePack is applySections plus
// decodeState. Measured (materialize.mjs, Cyberdyne chunks 10/25, Assembly 33, Construct 20): f1 79-127 KB per tick,
// page decode mean 0.16-0.23 ms, p95 <=0.42 ms, equal to readTick for every decoded field.
export const PACK_SCHEMA = 'mcc-native-state-pack/v1', PACK_HEADER_BYTES = 16, PACK_NO_FRAME = -1;
// slimObjects: OBJS elements whose datum is not a UNIT key keep their 41-byte header (datum, definition, type, flags,
// parent, parent node, position, velocity) with the u16 node count at +39 zeroed. Units are exactly the UNIT keys
// (OBJS header types {0, 1}; player bipeds 51 nodes), so f1 keeps every body's nodes; f1nodes keeps all (131 KB).
export const PACK_PROFILES = Object.freeze({
  camera: Object.freeze({ tick: ['GTIM'], frame: ['CAMR'] }),
  players: Object.freeze({ tick: ['GTIM', 'PLYR', 'UNIT', 'WEAP', 'SCOR'], frame: ['CAMR'] }),
  f1: Object.freeze({ tick: ['GTIM', 'PLYR', 'OBJS', 'UNIT', 'WEAP', 'SCOR'], frame: ['CAMR', 'FPML', 'FPUS', 'EXPO'], slimObjects: true }),
  f1nodes: Object.freeze({ tick: ['GTIM', 'PLYR', 'OBJS', 'UNIT', 'WEAP', 'SCOR'], frame: ['CAMR', 'FPML', 'FPUS', 'EXPO'] }),
});
const SLIM_OBJECT_BYTES = 41, NO_UNITS = new Map(), PACK_HEADER = Object.freeze({ namedArrays: Object.freeze({}) });
const packProfile = profile => { const p = typeof profile === 'string' ? PACK_PROFILES[profile] : profile; if (!p) throw Error('Unknown native state pack profile: ' + profile); return p; };

// One record kind's state ({lists, blobs}) as keyframe sections: a byte plan, then a write into the target buffer.
function planSections(state, tags, slimObjects) {
  const items = [];
  let size = 0;
  for (const tag of tags) {
    const blob = state.blobs.get(tag);
    if (blob) { items.push({ tag, blob }); size += 9 + blob.length; continue; }
    const map = state.lists.get(tag);
    if (!map) continue;
    const units = slimObjects && tag === 'OBJS' ? state.lists.get('UNIT') || NO_UNITS : null;
    const entries = [...map.entries()].sort((a, b) => (a[0] & 0xFFFF) - (b[0] & 0xFFFF));
    let body = 4;
    for (const [key, element] of entries) body += 4 + (units && !units.has(key) ? SLIM_OBJECT_BYTES : element.length);
    items.push({ tag, entries, units, body });
    size += 9 + body;
  }
  return { items, size };
}
function writeSections(out, at, plan) {
  const v = view(out);
  for (const item of plan.items) {
    for (let k = 0; k < 4; k++) out[at + k] = item.tag.charCodeAt(k);
    if (item.blob) { out[at + 4] = 2; v.setUint32(at + 5, item.blob.length, true); out.set(item.blob, at + 9); at += 9 + item.blob.length; continue; }
    out[at + 4] = 0; v.setUint32(at + 5, item.body, true); v.setUint32(at + 9, item.entries.length, true); at += 13;
    for (const [key, element] of item.entries) {
      if (item.units && !item.units.has(key)) { v.setUint32(at, SLIM_OBJECT_BYTES, true); out.set(element.subarray(0, SLIM_OBJECT_BYTES), at + 4); out[at + 4 + 39] = 0; out[at + 4 + 40] = 0; at += 4 + SLIM_OBJECT_BYTES; }
      else { v.setUint32(at, element.length, true); out.set(element, at + 4); at += 4 + element.length; }
    }
  }
  return at;
}
// The sections of one state as a standalone byte array (a pack's tick or frame part, kept until its pair is ready).
export function encodeSections(state, tags, { slimObjects = false } = {}) {
  const plan = planSections(state, tags, slimObjects), out = new Uint8Array(plan.size);
  writeSections(out, 0, plan);
  return out;
}
// meta {gameTicks, filmCursor, frameTicks}; tick and frame: a cursor state ({lists, blobs}) or a part from
// encodeSections; frame null = no frame. Returns a Uint8Array that owns its buffer (transferable).
export function encodePack(meta, tick, frame, profile) {
  const p = packProfile(profile);
  const tickPlan = tick instanceof Uint8Array ? null : planSections(tick, p.tick, p.slimObjects === true), tickBytes = tickPlan ? tickPlan.size : tick.length;
  const framePlan = frame && !(frame instanceof Uint8Array) ? planSections(frame, p.frame, false) : null, frameBytes = framePlan ? framePlan.size : frame ? frame.length : 0;
  const out = new Uint8Array(PACK_HEADER_BYTES + tickBytes + frameBytes), v = view(out);
  v.setInt32(0, meta.gameTicks, true); v.setInt32(4, meta.filmCursor, true); v.setInt32(8, frame ? meta.frameTicks : PACK_NO_FRAME, true); v.setUint32(12, tickBytes, true);
  if (tickPlan) writeSections(out, PACK_HEADER_BYTES, tickPlan); else out.set(tick, PACK_HEADER_BYTES);
  if (framePlan) writeSections(out, PACK_HEADER_BYTES + tickBytes, framePlan); else if (frame) out.set(frame, PACK_HEADER_BYTES + tickBytes);
  return out;
}
export const packInfo = bytes => { const v = view(bytes); return { gameTicks: v.getInt32(0, true), filmCursor: v.getInt32(4, true), frameTicks: v.getInt32(8, true), tickBytes: v.getUint32(12, true), bytes: bytes.byteLength }; };
// The reader's record for one pack: same fields as readTick for the profile's tags (header.namedArrays is only read
// for N### tags, which no profile carries). Typed arrays in the record view the pack's buffer.
export function decodePack(bytes) {
  const info = packInfo(bytes), record = { gameTicks: info.gameTicks, filmCursor: info.filmCursor };
  const tick = { lists: new Map(), blobs: new Map() };
  applySections(bytes.subarray(PACK_HEADER_BYTES, PACK_HEADER_BYTES + info.tickBytes), tick.lists, tick.blobs);
  decodeState(tick.lists, tick.blobs, PACK_HEADER, record);
  if (info.frameTicks !== PACK_NO_FRAME) {
    const frame = { lists: new Map(), blobs: new Map() };
    applySections(bytes.subarray(PACK_HEADER_BYTES + info.tickBytes), frame.lists, frame.blobs);
    decodeState(frame.lists, frame.blobs, PACK_HEADER, record);
    record.frameTicks = info.frameTicks;
  }
  return record;
}

// A stream assembled from chunk entries ({index, file, ticks, frames} as index.json and the
// per-chunk chunk-NNNNNN.idx.json list them). loadChunk(file) resolves to the chunk's bytes.
export class NativeStateStream {
  constructor({ loadChunk, cacheChunks = 3 }) {
    this.loadChunk = loadChunk; this.cacheChunks = cacheChunks;
    this.entries = new Map(); this.ticks = []; this.frames = []; this.byTick = new Map(); this.cache = [];
  }
  addChunk(entry) {
    if (this.entries.has(entry.index)) return false;
    this.entries.set(entry.index, entry);
    for (const t of entry.ticks) this.ticks.push({ chunk: entry.index, gameTicks: t[0], filmCursor: t[1], offset: t[2] });
    for (const f of entry.frames || []) this.frames.push({ chunk: entry.index, gameTicks: f[0], filmCursor: f[1], offset: f[2] });
    this.ticks.sort((a, b) => a.gameTicks - b.gameTicks);
    this.frames.sort((a, b) => a.gameTicks - b.gameTicks || a.chunk - b.chunk || a.offset - b.offset);
    this.byTick = new Map(this.ticks.map(t => [t.gameTicks, t]));
    return true;
  }
  get firstTick() { return this.ticks.length ? this.ticks[0].gameTicks : null; }
  get lastTick() { return this.ticks.length ? this.ticks[this.ticks.length - 1].gameTicks : null; }
  has(tick) { return this.byTick.has(tick); }
  async chunk(index) {
    let hit = this.cache.find(c => c.index === index);
    if (!hit) {
      const entry = this.entries.get(index);
      const pending = Promise.resolve(this.loadChunk(entry.file)).then(bytes => { const chunk = parseChunk(bytes); return { chunk, cursor: new ChunkCursor(chunk) }; });
      hit = { index, pending };
      this.cache.unshift(hit);
      if (this.cache.length > this.cacheChunks) this.cache.length = this.cacheChunks;
      try { Object.assign(hit, await pending); } catch (error) { this.cache = this.cache.filter(c => c !== hit); throw error; }
    } else if (!hit.chunk) await hit.pending;
    return hit;
  }
  frameAtOrBefore(tick) {
    let lo = 0, hi = this.frames.length - 1, found = null;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (this.frames[mid].gameTicks <= tick) { found = this.frames[mid]; lo = mid + 1; } else hi = mid - 1; }
    return found;
  }
  // The simulation at `tick` merged with the latest rendered frame at or before it (frame t pairs
  // with tick t; its camera trails the unit by one tick, as native). Null when not recorded yet.
  async readTick(tick) {
    const t = this.byTick.get(tick);
    if (!t) return null;
    const f = this.frameAtOrBefore(tick);
    const tickChunk = await this.chunk(t.chunk), frameChunk = f ? await this.chunk(f.chunk) : null;
    const tickRecord = tickChunk.chunk.byOffset.get(t.offset), frameRecord = frameChunk ? frameChunk.chunk.byOffset.get(f.offset) : null;
    const record = { gameTicks: t.gameTicks, filmCursor: t.filmCursor };
    const decodeTick = () => { tickChunk.cursor.advanceTo(tickRecord); decodeState(tickChunk.cursor.tick.lists, tickChunk.cursor.tick.blobs, tickChunk.chunk.header, record); };
    const decodeFrame = () => { frameChunk.cursor.advanceTo(frameRecord); decodeState(frameChunk.cursor.frame.lists, frameChunk.cursor.frame.blobs, frameChunk.chunk.header, record); record.frameTicks = f.gameTicks; };
    // One cursor per chunk: apply the earlier record first.
    if (frameRecord && frameChunk === tickChunk && frameRecord.index < tickRecord.index) { decodeFrame(); decodeTick(); }
    else { decodeTick(); if (frameRecord) decodeFrame(); }
    return record;
  }
}
