'use strict';
// Round trip of the stream layout: a writer that mirrors MCCTheaterCapture/native-state-recorder/
// NativeStateExport.cpp field by field, read back through the dev reader native-state-stream.cjs. Guards the
// reader against layout drift before it reads a real recording.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { openNativeState } = require('../native-state/tools/native-state-stream.cjs');

class Bytes {
  constructor() { this.parts = []; }
  push(type, value) { const b = Buffer.alloc({ u8: 1, i8: 1, u16: 2, u32: 4, i32: 4, f32: 4 }[type]); ({ u8: () => b.writeUInt8(value), i8: () => b.writeInt8(value), u16: () => b.writeUInt16LE(value), u32: () => b.writeUInt32LE(value >>> 0), i32: () => b.writeInt32LE(value), f32: () => b.writeFloatLE(value) })[type](); this.parts.push(b); return this; }
  raw(buffer) { this.parts.push(buffer); return this; }
  get buffer() { return Buffer.concat(this.parts); }
}
const section = (tag, body) => Buffer.concat([Buffer.from(tag, 'latin1'), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(body.length); return b; })(), body]);
const matrix = (x, y, z) => [1, 1, 0, 0, 0, 1, 0, 0, 0, 1, x, y, z];

const unitRaw = Buffer.alloc(0x470), unitStart = 0xF0;
unitRaw.writeFloatLE(0.75, 0xF8 - unitStart); unitRaw.writeUInt32LE(0x0003000a, 0x178 - unitStart);
unitRaw.writeFloatLE(1, 0x1AC - unitStart); unitRaw.writeInt8(2, 0x262 - unitStart); unitRaw.writeInt8(-1, 0x263 - unitStart);
unitRaw.writeUInt32LE(0xe5050042, 0x268 + 8 - unitStart); unitRaw.writeFloatLE(0.5, 0x384 - unitStart);
const weaponRaw = Buffer.alloc(0x110), weaponStart = 0x150;
weaponRaw.writeFloatLE(0.25, 0x188 - weaponStart); weaponRaw.writeInt16LE(36, 0x23A - weaponStart);
const fpEntry = Buffer.alloc(0xD0C); fpEntry.writeUInt32LE(0xe5050042, 0); fpEntry.writeUInt32LE(1, 8);
matrix(4, 5, 6).forEach((v, k) => fpEntry.writeFloatLE(v, 0xC + k * 4));

const objects = new Bytes().push('u32', 1).push('u32', 0x0003000a).push('u32', 0xe1b00123).push('u8', 0).push('u8', 3).push('u32', 0xffffffff).push('i8', -1);
[10, 20, 30, 1, 0, 0].forEach(v => objects.push('f32', v));
objects.push('u16', 2); [...matrix(10, 20, 30), ...matrix(10, 20, 31)].forEach(v => objects.push('f32', v));
const fpUser = new Bytes().push('u8', 1).raw(Buffer.alloc(0x30));
for (let k = 0; k < 2; k++) fpUser.raw(Buffer.alloc(0x20)).push('u32', k ? 0 : 51);
fpUser.raw(Buffer.alloc(0x34));
const payload = Buffer.concat([
  section('GTIM', new Bytes().push('i32', 1234).push('f32', 1 / 60).buffer),
  section('CAMR', new Bytes().push('u8', 1).push('f32', 1).push('f32', 2).push('f32', 3).push('f32', 1).push('f32', 0).push('f32', 0).push('f32', 0).push('f32', 0).push('f32', 1).push('f32', 1.07).push('i32', 0x00010000).buffer),
  section('PLYR', new Bytes().push('u16', 1).push('u16', 0).push('u32', 0x00010000).push('u32', 0x0003000a).buffer),
  section('OBJS', objects.buffer),
  section('UNIT', new Bytes().push('u32', 1).push('u32', 0x0003000a).push('u16', unitStart).push('u16', unitRaw.length).raw(unitRaw).buffer),
  section('WEAP', new Bytes().push('u32', 1).push('u32', 0xe5050042).push('u16', weaponStart).push('u16', weaponRaw.length).raw(weaponRaw).buffer),
  section('FPML', new Bytes().push('i32', 0).push('u32', 1).raw(fpEntry).buffer),
  section('FPUS', fpUser.buffer),
  section('EFCT', (() => { const raw = Buffer.alloc(0x9C); raw.writeUInt32LE(0xe2a00777, 0x08); raw.writeUInt32LE(0x0003000a, 0x30); return new Bytes().push('u32', 1).push('u32', 0x00020005).raw(raw).buffer; })()),
  section('EFEV', new Bytes().push('u32', 0).buffer),
  section('EFLC', new Bytes().push('u32', 0).buffer),
  section('EFGS', new Bytes().push('u32', 0).buffer),
  section('SEFC', (() => { const raw = Buffer.alloc(0x2C); raw.writeUInt8(1, 2); raw.writeUInt32LE(0xe3300888, 4); raw.writeFloatLE(0.5, 8); raw.writeUInt32LE(0x0003000a, 0x18); raw.writeInt16LE(3, 0x1C); return new Bytes().push('u32', 1).push('u32', 0x00010001).raw(raw).buffer; })()),
  section('EXPO', new Bytes().push('u8', 1).raw(Buffer.alloc(0x368)).buffer),
  section('LGHT', (() => { const raw = Buffer.alloc(0xE4); raw.writeUInt16LE(0x1234, 4); raw.writeFloatLE(2, 0xCC); return new Bytes().push('u32', 1).push('u32', 0x00040002).raw(raw).buffer; })()),
  section('PRSY', new Bytes().push('u32', 0).buffer),
  section('PRLC', new Bytes().push('u32', 0).buffer),
  section('PREM', new Bytes().push('u32', 0).buffer),
  section('PRTC', (() => { const raw = Buffer.alloc(0x7C); raw.writeUInt32LE(0xffffffff, 4); raw.writeUInt32LE(0x00090003, 8); return new Bytes().push('u32', 1).push('u32', 0x00010007).raw(raw).buffer; })()),
  section('NARR', new Bytes().push('u16', 1).push('u8', 13).raw(Buffer.from('sound sources', 'latin1')).push('u32', 8).push('u32', 1).push('u32', 0x00050001).raw(Buffer.alloc(8, 7)).buffer),
  section('SCOR', (() => { const statborg = Buffer.alloc(0x4C9); statborg[0x4C8] = 1; const round = Buffer.alloc(0x100); round.writeUInt32LE(1, 0x18); return new Bytes().push('u8', 1).raw(statborg).raw(round).buffer; })()),
]);
const header = Buffer.from(JSON.stringify({ schema: 'mcc-native-state/v1', engineSha256: 'b209d845', filmSha256: 'film', layout: {} }));
const head = Buffer.alloc(12); head.write('MCCNSV1\0', 0, 'latin1'); head.writeUInt32LE(header.length, 8);
const recordHead = Buffer.alloc(16); recordHead.writeUInt32LE(0x4B54534E, 0); recordHead.writeInt32LE(1234, 4); recordHead.writeInt32LE(1240, 8); recordHead.writeUInt32LE(payload.length, 12);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-state-'));
try {
  fs.writeFileSync(path.join(dir, 'state.bin'), Buffer.concat([head, header, recordHead, payload]));
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ schema: 'mcc-native-state-index/v1', engineSha256: 'b209d845', filmSha256: 'film', records: 1, bytes: 0, wallSeconds: 1, diagnostics: {}, entries: [[1234, 1240, head.length + header.length, 1]] }));
  const stream = openNativeState(dir), r = stream.readTick(1234);
  stream.close();
  assert.deepEqual(r.sections, ['GTIM', 'CAMR', 'PLYR', 'OBJS', 'UNIT', 'WEAP', 'FPML', 'FPUS', 'EFCT', 'EFEV', 'EFLC', 'EFGS', 'SEFC', 'EXPO', 'LGHT', 'PRSY', 'PRLC', 'PREM', 'PRTC', 'NARR', 'SCOR']);
  assert.equal(r.particles[0].emitter, 0x00090003);
  assert.equal(r.lights[0].lightTagIndex, 0x1234);
  assert.equal(r.lights[0].color[0], 2);
  assert.deepEqual(r.particleEmitters, []);
  assert.equal(r.namedArrays['sound sources'].rows[0].datum, 0x00050001);
  assert.equal(r.namedArrays['sound sources'].rows[0].raw[7], 7);
  assert.equal(r.scores.finalized, true);
  assert.equal(r.scores.roundStateWord, 1);
  assert.equal(r.effects[0].effectTag, 0xe2a00777);
  assert.equal(r.effects[0].object, 0x0003000a);
  assert.deepEqual(r.effectLocations, []);
  assert.equal(r.screenEffects[0].attached, 1);
  assert.equal(r.screenEffects[0].screenEffectTag, 0xe3300888);
  assert.equal(r.screenEffects[0].age, 0.5);
  assert.equal(r.screenEffects[0].node, 3);
  assert.equal(r.exposure.raw.length, 0x368);
  assert.equal(r.gameTime.ticks, 1234);
  assert.ok(Math.abs(r.camera.fovRadians - 1.07) < 1e-6);
  assert.equal(r.watchedPlayerDatum, 0x00010000);
  assert.deepEqual(r.players, [{ index: 0, playerDatum: 0x00010000, unitDatum: 0x0003000a }]);
  assert.equal(r.objects.length, 1);
  assert.equal(r.objects[0].headerFlags, 3);
  assert.equal(r.objects[0].nodes.length, 26);
  assert.equal(r.objects[0].nodes[25], 31);
  assert.equal(r.units[0].shield, 0.75);
  assert.equal(r.units[0].playerDatum, 0x0003000a);
  assert.deepEqual(r.units[0].aim, [1, 0, 0]);
  assert.equal(r.units[0].primaryHand, 2);
  assert.equal(r.units[0].secondaryHand, -1);
  assert.equal(r.units[0].weapons[2], 0xe5050042);
  assert.equal(r.units[0].crouch, 0.5);
  assert.equal(r.weapons[0].heat, 0.25);
  assert.equal(r.weapons[0].roundsLoaded, 36);
  assert.equal(r.firstPerson.models.length, 1);
  assert.equal(r.firstPerson.models[0].datum, 0xe5050042);
  assert.deepEqual(Array.from(r.firstPerson.models[0].matrices.slice(10, 13)), [4, 5, 6]);
  assert.equal(r.firstPersonUser.slots[0].handsNodes, 51);
  console.log('native-state-stream round trip: ok');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
