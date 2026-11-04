'use strict';
// Exports the native periodic-function table used by object functions (e.g. the armor-light
// shield_static spark) from the installed MCC halo3.dll. The dll hash is pinned; the evaluator
// 1801712A8 reads 12 rows x 1024 bytes at 18089DE70 (enum order: one, zero, cosine,
// cosine (variable period), diagonal wave, diagonal wave (variable period), slide,
// slide (variable period), noise, jitter, wander, spark; docs/graphics-evidence-2026-10-24.md).
// Usage: node desktop/tools/build-native-periodic-table.cjs [MCC_ROOT]
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const mcc = path.resolve(process.argv[2] || 'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection');
const DLL_SHA256 = 'b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63';
const TABLE_VA = 0x18089de70, EVALUATOR_VA = 0x1801712a8;
const dll = fs.readFileSync(path.join(mcc, 'halo3/halo3.dll'));
assert.equal(crypto.createHash('sha256').update(dll).digest('hex'), DLL_SHA256, 'Installed halo3.dll differs from the traced build');
const pe = dll.readUInt32LE(0x3c), optional = pe + 24, base = Number(dll.readBigUInt64LE(optional + 24));
const sections = Array.from({length: dll.readUInt16LE(pe + 6)}, (_, i) => { const p = optional + dll.readUInt16LE(pe + 20) + 40 * i; return {rva: dll.readUInt32LE(p + 12), rawSize: dll.readUInt32LE(p + 16), raw: dll.readUInt32LE(p + 20)}; });
const offset = va => { const rva = va - base, s = sections.find(s => rva >= s.rva && rva < s.rva + s.rawSize); if (!s) throw Error('Unmapped VA'); return s.raw + rva - s.rva; };
// The evaluator must still address this table (lea rax,[rip+disp32] at 180171313, 7 bytes).
const lea = offset(0x180171313); assert.equal(0x180171313 + 7 + dll.readInt32LE(lea + 3), TABLE_VA, 'Periodic evaluator no longer references the table');
const table = dll.subarray(offset(TABLE_VA), offset(TABLE_VA) + 12 * 1024);
assert.ok(table.subarray(0, 1024).every(v => v === 255) && table.subarray(1024, 2048).every(v => v === 0), 'Rows one/zero not as traced');
const out = {schema: 'halo3-native-periodic-table/v1', dllSha256: DLL_SHA256, evaluator: '0x' + EVALUATOR_VA.toString(16), tableVa: '0x' + TABLE_VA.toString(16),
  rows: ['one', 'zero', 'cosine', 'cosine (variable period)', 'diagonal wave', 'diagonal wave (variable period)', 'slide', 'slide (variable period)', 'noise', 'jitter', 'wander', 'spark'],
  entriesPerRow: 1024, entriesPerPeriod: 36.57143020629883, table: Buffer.from(table).toString('base64'), sha256: crypto.createHash('sha256').update(table).digest('hex')};
const file = path.join(root, 'desktop/web/slice/assets/native-periodic-functions.json');
fs.writeFileSync(file, JSON.stringify(out) + '\n');
console.log(file, out.sha256);
