'use strict';

// Usage: node desktop/tests/test-armor-appearance.cjs PATH_TO_HALO3_FILM.mov
// Exercises the packaged worker against a real recording without modifying it.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {openArchive} = require('../tools/asset-archive.cjs');
const {patchWorkerAppearance} = require('../tools/worker-appearance-patch.cjs');

const film = process.argv[2];
if (!film) throw Error('Provide a Halo 3 film path');
const archive = openArchive(path.resolve(__dirname, '../generated/assets.zip'));
let worker;
try { worker = archive.read('decoder-worker.js').toString('utf8'); }
finally { archive.close(); }
assert.equal(patchWorkerAppearance(worker), worker, 'Packaged worker must include the appearance patch');

const context = {self: {}, TextEncoder, TextDecoder, atob};
vm.runInNewContext(worker + '\n;globalThis.__appearanceTest={requireModule,BrowserBuffer};', context, {filename: 'decoder-worker.js', timeout: 30000});
const {requireModule, BrowserBuffer} = context.__appearanceTest;
const {frameRecords} = requireModule('tools/profile-theater-records.cjs');
const {decode} = requireModule('tools/halo3-film-decoder.cjs');
const {decodeQueueItem} = requireModule('tools/halo3-queue-decoder.cjs');
const frames = frameRecords(BrowserBuffer.from(fs.readFileSync(film)));
const configurations = [];
for (const frame of frames) {
  if (frame.type !== 0) continue;
  const record = decode(frame.payload);
  for (const queue of record.queues) for (const item of queue.items) {
    if (item.type !== 9) continue;
    const update = decodeQueueItem(item);
    if (!update.appearance) continue;
    const a = update.appearance;
    assert.equal(a.channels.length, 3);
    assert.equal(a.armor.length, 16);
    assert.equal(a.fields.length, 6);
    assert.equal(a.bytes.length, 22);
    assert(a.channels.every(v => Number.isInteger(v) && v >= 0 && v < 64));
    assert(a.armor.every(v => Number.isInteger(v) && v >= 0 && v < 128));
    assert(a.fields.every((v,i) => Number.isInteger(v) && v >= 0 && v < 2 ** [7,7,3,6,6,6][i]), 'Recorded emblem selector widths');
    assert(a.endBit > a.startBit);
    configurations.push({slot: update.playerSlot, channels: a.channels, model: a.model, armor: a.armor, emblemFields: a.fields});
  }
}
assert(configurations.length > 0, 'Film has no appearance configurations');
if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(configurations));
console.log(JSON.stringify({frames: frames.length, configurations: configurations.length,
  slots: new Set(configurations.map(a => a.slot)).size,
  distinctColors: new Set(configurations.map(a => a.channels.join(','))).size,
  largestColorSelectorByChannel: Array.from({length: 3}, (_, i) => Math.max(...configurations.map(a => a.channels[i]))),
  distinctArmor: new Set(configurations.map(a => a.armor.join(','))).size,
  modelValues: [...new Set(configurations.map(a => a.model))],
  largestArmorSelectorByPosition: Array.from({length: 16}, (_, i) => Math.max(...configurations.map(a => a.armor[i]))),
  largestByModel: Object.fromEntries([...new Set(configurations.map(a => a.model))].map(model => {
    const matches = configurations.filter(a => a.model === model);
    return [model, Array.from({length: 16}, (_, i) => Math.max(...matches.map(a => a.armor[i])))];
  })),
  largestColorByModel: Object.fromEntries([...new Set(configurations.map(a => a.model))].map(model => {
    const matches = configurations.filter(a => a.model === model);
    return [model, Array.from({length: 3}, (_, i) => Math.max(...matches.map(a => a.channels[i])))];
  }))}));
