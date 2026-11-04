'use strict';
// Round trip of stream v2: a JS encoder mirroring MCCTheaterCapture/native-state-recorder/NativeStateExport.cpp
// (keyframes, element deltas with XOR, omitted unchanged blobs, frame records with their own data-array lists),
// zlib-compressed like that folder's tools/compress-native-state.cjs or raw-deflated like the recordings the
// viewer's removed recording cache stored, then read back through the dev reader native-state-stream.cjs. The
// second chunk holds the frame record of the first chunk's last tick (the render thread runs behind).
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { openNativeState } = require('../native-state/tools/native-state-stream.cjs');

const u8 = v => Buffer.from([v]), u16 = v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; }, u32 = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; };
const i8 = v => { const b = Buffer.alloc(1); b.writeInt8(v); return b; }, i32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; }, f32 = v => { const b = Buffer.alloc(4); b.writeFloatLE(v); return b; };
const xor = (a, b) => Buffer.from(a.map((x, i) => x ^ b[i]));

function encoder() {
  const lists = new Map(), blobs = { 1: new Map(), 2: new Map() };
  const section = (tag, encoding, body) => Buffer.concat([Buffer.from(tag, 'latin1'), u8(encoding), u32(body.length), body]);
  return {
    list(tag, elements, keyframe) {
      const previous = lists.get(tag) ?? new Map();
      let out;
      if (keyframe) out = section(tag, 0, Buffer.concat([u32(elements.length), ...elements.flatMap(e => [u32(e.bytes.length), e.bytes])]));
      else {
        const present = new Set(elements.map(e => e.key)), removed = [...previous.keys()].filter(k => !present.has(k)).sort((a, b) => a - b);
        const changed = elements.filter(e => !previous.get(e.key)?.equals(e.bytes)).map(e => {
          const prior = previous.get(e.key), mode = prior && prior.length === e.bytes.length ? 1 : 0;
          return Buffer.concat([u32(e.key), u8(mode), u32(e.bytes.length), mode ? xor(e.bytes, prior) : e.bytes]);
        });
        out = section(tag, 1, Buffer.concat([u32(elements.length), u32(removed.length), ...removed.map(u32), u32(changed.length), ...changed]));
      }
      lists.set(tag, new Map(elements.map(e => [e.key, e.bytes])));
      return out;
    },
    blob(kind, tag, bytes, keyframe) {
      const prior = blobs[kind].get(tag);
      blobs[kind].set(tag, bytes);
      if (!keyframe && prior?.equals(bytes)) return Buffer.alloc(0);
      return !keyframe && prior && prior.length === bytes.length ? section(tag, 3, xor(bytes, prior)) : section(tag, 2, bytes);
    },
    record(kind, keyframe, ticks, cursor, sections) {
      const payload = Buffer.concat(sections);
      return Buffer.concat([u32(0x3254534E), u8(kind), u8(keyframe ? 1 : 0), u16(0), i32(ticks), i32(cursor), u32(payload.length), payload]);
    },
  };
}

// One chunk file: header, then the records `build` pushes; offsets as the index lists them.
function makeChunk(number, build) {
  const e = encoder(), records = [], ticks = [], frames = [];
  const header = Buffer.from(JSON.stringify({ schema: 'mcc-native-state-chunk/v2', chunk: number, chunkTicks: 600, engineSha256: 'b209d845', filmSha256: 'film', namedArrays: { N011: 'chud widgets[0]', N014: 'cached object render states' } }));
  const head = Buffer.concat([Buffer.from('MCCNSC2\0', 'latin1'), u32(header.length), header]);
  let offset = head.length;
  build(e, (kind, keyframe, t, sections) => { const r = e.record(kind, keyframe, t, t + 21, sections); (kind === 1 ? ticks : frames).push([t, t + 21, offset, keyframe ? 1 : 0]); records.push(r); offset += r.length; });
  return { index: number, file: `chunk-${String(number).padStart(6, '0')}.nsc`, bytes: offset, data: Buffer.concat([head, ...records]), ticks, frames };
}

const matrix = (x, y, z) => Buffer.concat([1, 1, 0, 0, 0, 1, 0, 0, 0, 1, x, y, z].map(f32));
const object = (datum, position, nodes) => ({ key: datum, bytes: Buffer.concat([u32(datum), u32(0xe1b00001), u8(0), u8(3), u32(0xffffffff), i8(-1), ...position.map(f32), ...[0, 0, 0].map(f32), u16(nodes.length), ...nodes]) });
const player = { key: 0x00010000, bytes: Buffer.concat([u16(0), u32(0x00010000), u32(0x0005000a)]) };
const widget = { key: 0x00020001, bytes: Buffer.concat([u32(0x00020001), Buffer.alloc(0x18, 9)]) };
const particle = fill => ({ key: 0x00050001, bytes: Buffer.concat([u32(0x00050001), Buffer.alloc(0x7C, fill)]) });
const renderState = (index, fill) => ({ key: 0x00060000 | index, bytes: Buffer.concat([u32(0x00060000 | index), Buffer.alloc(0x10, fill)]) });
const gtim = ticks => Buffer.concat([i32(ticks), f32(1 / 60)]);
const camera = x => Buffer.concat([u8(1), ...[x, 0, 0, 1, 0, 0, 0, 0, 1, 1.07].map(f32), i32(0x00010000)]);
const scores = Buffer.concat([u8(1), Buffer.alloc(0x4C9), Buffer.alloc(0x100)]);
const fpml = Buffer.concat([i32(0), u32(0)]), fpus = u8(0), expo = u8(0);
const o1a = object(0x00030001, [1, 2, 3], [matrix(1, 2, 3), matrix(1, 2, 4)]), o2 = object(0x00030002, [5, 5, 5], []), o1b = object(0x00030001, [1.5, 2, 3], [matrix(1.5, 2, 3), matrix(1.5, 2, 4)]), o3 = object(0x00040003, [9, 9, 9], [matrix(9, 9, 9)]);
const tick = (e, t, objects, keyframe) => [e.blob(1, 'GTIM', gtim(t), keyframe), e.list('PLYR', [player], keyframe), e.list('OBJS', objects, keyframe), e.list('N011', [widget], keyframe), e.blob(1, 'SCOR', scores, keyframe)];
const frame = (e, x, particles, states, keyframe) => [e.blob(2, 'CAMR', camera(x), keyframe), e.blob(2, 'FPML', fpml, keyframe), e.blob(2, 'FPUS', fpus, keyframe), e.blob(2, 'EXPO', expo, keyframe),
  e.list('PRTC', particles, keyframe), e.list('N014', states, keyframe)];

const chunk0 = makeChunk(0, (e, push) => {
  push(1, true, 0, tick(e, 0, [o1a, o2], true));
  push(2, true, 0, frame(e, 1, [particle(1)], [renderState(0, 3)], true));
  push(1, false, 1, tick(e, 1, [o1b, o2, o3], false));
  push(2, false, 1, frame(e, 1.25, [particle(2)], [renderState(0, 3), renderState(1, 4)], false));  // XOR camera, XOR particle
  push(1, false, 2, tick(e, 2, [o1b, o3], false));
});
const chunk1 = makeChunk(1, (e, push) => {
  push(1, true, 3, tick(e, 3, [o3], true));
  push(2, true, 2, frame(e, 2, [], [renderState(1, 5)], true));  // tick 2's frame, written after the next chunk opened
});

// The synthetic stream: chunk 0 zlib-compressed (.nsc.z), chunk 1 raw-deflated as the removed recording
// cache stored finished chunks (.nsc.dfl), both with chunk-NNNNNN.idx.json; index.json unless `partial`.
function writeSyntheticStream(dir, { partial = false } = {}) {
  fs.writeFileSync(path.join(dir, chunk0.file + '.z'), zlib.deflateSync(chunk0.data));
  fs.writeFileSync(path.join(dir, chunk1.file + '.dfl'), zlib.deflateRawSync(chunk1.data));
  const chunks = [chunk0, chunk1].map(({ index, file, bytes, ticks, frames }) => ({ index, file, bytes, ticks, frames }));
  for (const entry of chunks) fs.writeFileSync(path.join(dir, entry.file.replace(/\.nsc$/, '.idx.json')), JSON.stringify(entry));
  if (!partial) fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ schema: 'mcc-native-state-index/v2', engineSha256: 'b209d845', filmSha256: 'film', chunkTicks: 600, tickRecords: 4, frameRecords: 3, bytes: chunk0.bytes + chunk1.bytes, wallSeconds: 1, diagnostics: {}, chunks }));
}

// The recorder's own record order, the opposite of the stream above (layout.cjs on all 50 Cyberdyne chunks, Assembly
// and Construct): chunk k holds ticks kN..kN+N-1 and frames kN+1..kN+N (chunk 0 also frame 0), as t(kN)K f(kN+1)K
// t(kN+1) f(kN+2) ... t(kN+N-1) f(kN+N); frame T precedes tick T (lag 0) and a chunk's first tick pairs with the
// previous chunk's last record. Carries the F1 sections (PLYR, OBJS with a unit, a weapon, a vehicle outside UNIT and a
// scenery object that comes and goes, UNIT, WEAP, SCOR; CAMR, FPML, FPUS, EXPO) plus sections no pack keeps.
const UNIT_DATUM = 0x00030001, WEAPON_DATUM = 0x00040002, VEHICLE_DATUM = 0x00050003, SCENERY_DATUM = 0x00060004;
const typedObject = (datum, type, position, nodes) => ({ key: datum, bytes: Buffer.concat([u32(datum), u32(0xe1b00000 | (datum & 0xFF)), u8(type), u8(3), u32(0xffffffff), i8(-1), ...position.map(f32), ...[0.5, 0, -0.25].map(f32), u16(nodes.length), ...nodes]) });
const windowElement = (datum, start, raw) => ({ key: datum, bytes: Buffer.concat([u32(datum), u16(start), u16(raw.length), raw]) });
const unitRaw = t => { const raw = Buffer.alloc(0x2A0); raw.writeFloatLE(1 - t / 1000, 0xF8 - 0xF0); raw.writeUInt32LE(0x00010000, 0x178 - 0xF0); raw.writeFloatLE(Math.cos(t / 10), 0x1AC - 0xF0); raw.writeFloatLE(Math.sin(t / 10), 0x1B0 - 0xF0); raw.writeUInt32LE(WEAPON_DATUM, 0x268 - 0xF0); raw.writeFloatLE((t % 12) / 12, 0x384 - 0xF0); return raw; };
const weaponRaw = t => { const raw = Buffer.alloc(0x110); raw.writeFloatLE((t % 7) / 7, 0x188 - 0x150); raw.writeInt16LE(36 - (t % 36), 0x23A - 0x150); return raw; };
const fpmlBlob = f => { const entry = Buffer.alloc(0xD0C); entry.writeUInt32LE(WEAPON_DATUM, 0); entry.writeUInt32LE(1, 8); matrix(f * 0.01, 0, 1).copy(entry, 0xC); return Buffer.concat([i32(0), u32(1), entry]); };
const fpusBlob = f => { const user = Buffer.alloc(0x30); user.writeUInt32LE(UNIT_DATUM, 4); user.writeUInt32LE(0x00070001, 0x24); const slots = []; for (let k = 0; k < 2; k++) { const slot = Buffer.alloc(0x20); slot.writeUInt32LE(k + 1, 0); slot.writeUInt32LE(WEAPON_DATUM, 0x14); slots.push(slot, u32(k ? 0 : 42)); } return Buffer.concat([u8(1), user, ...slots, matrix(f * 0.01, 1, 2)]); };
const recorderTick = (e, t, keyframe) => [e.blob(1, 'GTIM', gtim(t), keyframe), e.list('PLYR', [{ key: 0x00010000, bytes: Buffer.concat([u16(0), u32(0x00010000), u32(UNIT_DATUM)]) }], keyframe),
  e.list('OBJS', [typedObject(UNIT_DATUM, 0, [t * 0.01, 2, 3], [matrix(t * 0.01, 2, 3), matrix(t * 0.01, 2, 4)]), typedObject(WEAPON_DATUM, 2, [5, 5, t * 0.01], [matrix(5, 5, t * 0.01)]),
    typedObject(VEHICLE_DATUM, 1, [7, 7, 7], [matrix(7, 7, 7)]), ...(t % 5 === 4 ? [] : [typedObject(SCENERY_DATUM, 6, [9, 9, 9 + (t % 3)], [])])], keyframe),
  e.list('UNIT', [windowElement(UNIT_DATUM, 0xF0, unitRaw(t))], keyframe), e.list('WEAP', [windowElement(WEAPON_DATUM, 0x150, weaponRaw(t))], keyframe),
  e.blob(1, 'SCOR', Buffer.concat([u8(1), Buffer.alloc(0x4C9, t & 0x7F), Buffer.alloc(0x100)]), keyframe), e.list('N011', [widget], keyframe)];
const recorderFrame = (e, f, keyframe) => [e.blob(2, 'CAMR', camera(f * 0.01), keyframe), e.blob(2, 'FPML', fpmlBlob(f), keyframe), e.blob(2, 'FPUS', fpusBlob(f), keyframe),
  e.blob(2, 'EXPO', Buffer.concat([u8(1), Buffer.alloc(0x368, f & 0xFF)]), keyframe), e.list('PRTC', [particle(f & 0xFF)], keyframe), e.list('N014', [renderState(0, f & 0xFF)], keyframe)];
function recorderChunks({ ticks = 8, chunkTicks = 3 } = {}) {
  const chunks = [];
  for (let n = 0; n * chunkTicks < ticks; n++) {
    const first = n * chunkTicks, last = Math.min(ticks, first + chunkTicks) - 1;
    chunks.push(makeChunk(n, (e, push) => {
      let frameKey = true;
      const frameRecord = f => { push(2, frameKey, f, recorderFrame(e, f, frameKey)); frameKey = false; };
      push(1, true, first, recorderTick(e, first, true));
      if (n === 0) frameRecord(0);
      for (let t = first + 1; t <= last; t++) { frameRecord(t); push(1, false, t, recorderTick(e, t, false)); }
      if (last + 1 < ticks) frameRecord(last + 1);
    }));
  }
  return chunks;
}
// Writes the recorder-ordered stream as the removed recording cache stored it (.nsc.dfl and .idx.json per chunk;
// index.json unless partial). Returns the chunk entries.
function writeRecorderStream(dir, { ticks = 8, chunkTicks = 3, partial = true } = {}) {
  const chunks = recorderChunks({ ticks, chunkTicks }).map(({ index, file, bytes, ticks: t, frames, data }) => {
    fs.writeFileSync(path.join(dir, file + '.dfl'), zlib.deflateRawSync(data));
    const entry = { index, file, bytes, ticks: t, frames };
    fs.writeFileSync(path.join(dir, file.replace(/\.nsc$/, '.idx.json')), JSON.stringify(entry));
    return entry;
  });
  if (!partial) fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ schema: 'mcc-native-state-index/v2', engineSha256: 'b209d845', filmSha256: 'film', chunkTicks, tickRecords: ticks, frameRecords: ticks, bytes: chunks.reduce((s, c) => s + c.bytes, 0), wallSeconds: 1, diagnostics: {}, chunks }));
  return chunks;
}
module.exports = { writeSyntheticStream, writeRecorderStream, recorderChunks, encoder, makeChunk };
if (require.main !== module) return;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-state-v2-'));
try {
  writeSyntheticStream(dir);
  const stream = openNativeState(dir);
  assert.equal(stream.records, 4);
  assert.deepEqual(stream.frames.map(f => f[0]), [0, 1, 2]);
  const t0 = stream.readTick(0), t1 = stream.readTick(1), t2 = stream.readTick(2), t3 = stream.readTick(3);
  assert.deepEqual(t0.objects.map(o => o.datum), [0x00030001, 0x00030002]);
  assert.deepEqual(t1.objects.map(o => o.datum), [0x00030001, 0x00030002, 0x00040003]);
  assert.deepEqual(t1.objects[0].position, [1.5, 2, 3]);
  assert.equal(t1.objects[0].nodes[10], 1.5);
  assert.deepEqual(t2.objects.map(o => o.datum), [0x00030001, 0x00040003]);
  assert.equal(t2.objects[1].nodes.length, 13);
  assert.deepEqual(t3.objects.map(o => o.datum), [0x00040003]);
  assert.equal(t1.gameTime.ticks, 1);
  assert.deepEqual(t2.players, [{ index: 0, playerDatum: 0x00010000, unitDatum: 0x0005000a }]);
  assert.equal(t2.scores.finalized, false);
  // Tick-record and frame-record named arrays both survive the merge.
  assert.equal(t0.namedArrays['chud widgets[0]'].rows[0].raw[0], 9);
  assert.equal(t0.namedArrays['cached object render states'].rows.length, 1);
  assert.equal(t0.particles[0].raw[0], 1);
  assert.equal(t1.particles[0].raw[0], 2);                                     // XOR element in a frame list
  assert.deepEqual(t1.namedArrays['cached object render states'].rows.map(r => r.raw[0]), [3, 4]);
  assert.equal(t1.camera.position[0], 1.25);                                   // XOR frame blob
  assert.equal(t1.frameTicks, 1);
  // Tick 2's frame is in the next chunk.
  assert.equal(t2.frameTicks, 2);
  assert.equal(t2.camera.position[0], 2);
  assert.equal(t2.particles.length, 0);
  assert.deepEqual(t2.namedArrays['cached object render states'].rows.map(r => r.raw[0]), [5]);
  assert.equal(t2.namedArrays['chud widgets[0]'].rows.length, 1);
  assert.equal(t3.frameTicks, 2);
  assert.equal(stream.readFrame(2).camera.position[0], 2);
  assert.equal(t2.firstPerson.models.length, 0);
  stream.close();
  // A stream still being recorded: no index.json, only the finished chunks' idx files.
  fs.rmSync(path.join(dir, 'index.json'));
  const partial = openNativeState(dir);
  assert.equal(partial.index.partial, true);
  assert.equal(partial.records, 4);
  assert.equal(partial.readTick(2).camera.position[0], 2);
  partial.close();
  console.log('native-state v2 round trip: ok');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
