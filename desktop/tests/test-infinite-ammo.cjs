'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {openArchive} = require('../tools/asset-archive.cjs');
const {patchWorkerInfiniteAmmo} = require('../tools/worker-infinite-ammo-patch.cjs');

const root = path.resolve(__dirname, '..');
const archive = openArchive(path.join(root, 'generated/assets.zip'));
let worker, font;
try {
  worker = archive.read('decoder-worker.js').toString('utf8');
  const fontContext = {window: {}};
  vm.runInNewContext(archive.read('native-hud-data.js').toString('utf8'), fontContext);
  font = fontContext.window.HaloNativeHudData;
} finally { archive.close(); }

const patched = patchWorkerInfiniteAmmo(worker);
assert.equal(patchWorkerInfiniteAmmo(patched), patched);
const marker = '"tools/film-game-variant.cjs": function(module, exports, require, __dirname) {';
const start = patched.indexOf(marker);
assert.ok(start >= 0);
const end = patched.indexOf('\n},\n"', start);
assert.ok(end > start);
const filmModule = {exports: {}};
vm.runInNewContext(patched.slice(start + marker.length, end), {module: filmModule, Buffer});

function film(setting) {
  const bytes = Buffer.alloc(0x14 + 0xfc80);
  bytes.write('_blf', 0, 'ascii'); bytes.writeUInt32BE(0x14, 4);
  bytes.write('flmh', 0x14, 'ascii'); bytes.writeUInt32BE(0xfc80, 0x18);
  bytes.writeUInt16BE(10, 0x1c); bytes.writeUInt16BE(1, 0x1e);
  const variant = 0x14 + 0x1718;
  bytes.writeInt32LE(2, variant);
  bytes.write('T\0e\0s\0t\0', variant + 0x14, 'latin1');
  bytes[variant + 0x142] = setting;
  return bytes;
}

for (const [setting, expected] of ['unchanged', 'off', 'reserve', 'bottomless'].entries()) {
  const variant = filmModule.exports.readFilmGameVariant(film(setting));
  assert.equal(variant.baseInfiniteAmmo, expected);
  assert.equal(variant.source.infiniteAmmoFileOffset, 0x14 + 0x1718 + 0x142);
}
assert.throws(() => filmModule.exports.readFilmGameVariant(film(4)), /Invalid base infinite-ammo setting/);

const hud = fs.readFileSync(path.join(root, 'web/slice/hud.js'), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\nglobalThis.ammoReserveText=ammoReserveText;';
const hudContext = {};
hudContext.globalThis = hudContext;
vm.runInNewContext(hud, hudContext);
const label = hudContext.ammoReserveText;
assert.equal(label({mode: 'magazine', loaded: 12, reserve: 72, infiniteReserve: true}), '\u221e');
assert.equal(label({mode: 'magazine', loaded: 12, reserve: 72}), '72');
assert.equal(label({mode: 'magazine', loaded: 12, reserve: 72, infiniteReserve: true}, true), '--');
assert.equal(label({mode: 'battery', loaded: 75, reserve: null, infiniteReserve: true}), '75%');
assert.ok(font.glyphs[0x221e], 'The installed Halo HUD font must include the infinity glyph');

console.log('Film infinite-ammo setting and native HUD infinity glyph passed.');
