'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const {openArchive} = require('../tools/asset-archive.cjs');
const archive = openArchive(path.resolve(__dirname, '../generated/assets.zip'));
try {
  const registry = JSON.parse(archive.read('animated/map-weapons.json'));
  const profiles = JSON.parse(archive.read('animated/weapons.json')).profiles;
  const context = {module: {exports: {}}};
  vm.runInNewContext(process.argv.includes('--packaged') ? archive.read('interactions.js').toString('utf8')
    : fs.readFileSync(path.resolve(__dirname, '../web/interactions.js'), 'utf8'), context);
  const interactions = context.module.exports;
  let checked = 0;
  for (const [hash, map] of Object.entries(registry.maps)) {
    const assetPath = `animated/interactions/${hash}.json`;
    if (!archive.entries.has(assetPath)) continue;
    const assets = JSON.parse(archive.read(assetPath));
    const ammoModes = Object.fromEntries(Object.entries(map.tags).map(([tag, id]) =>
      [tag, profiles.find(p => p.id === id)?.ammoMode || 'magazine']));
    const backup = assets.items.find(d => d.data.SwitchToMessage?.text);
    if (!backup) continue;
    function prompts(primary, baseInfiniteAmmo = 'off', secondary = {tagIndex: backup.id, loaded: 4, reserve: 8, batteryPercent: 100}) {
      return interactions.sample({assets, replay: {map: {sha256: hash}, tracks: [], gameVariant: {baseInfiniteAmmo}},
        track: {datum: 7}, position: [0, 0, 0], inventory: {primary: 0, weapons: [primary, secondary].filter(Boolean)},
        ammoModes, clock: 10}).candidates;
    }
    const warnings = rows => rows.filter(p => ['weapon-switch', 'weapons-empty'].includes(p.kind));
    for (const [tag, mode] of Object.entries(ammoModes)) {
      if (mode !== 'magazine') continue;
      const weapon = (loaded, reserve) => ({tagIndex: Number(tag), loaded, reserve});
      // Empty magazine during reload, then refilled magazine (including the last reserve rounds).
      for (const [loaded, reserve] of [[0, 8], [4, 4], [0, 4], [4, 0]]) {
        assert.equal(warnings(prompts(weapon(loaded, reserve))).length, 0, `${map.scenario}/${map.tags[tag]} ${loaded}/${reserve}`);
      }
      assert.ok(prompts(weapon(0, 8)).some(p => p.kind === 'weapon-reload'), 'Reload guidance remains available');
      assert.ok(prompts(weapon(0, 0)).some(p => p.kind === 'weapon-switch'), 'Real exhaustion still offers a usable backup');
      assert.equal(warnings(prompts(weapon(0, null))).length, 0, 'Unknown reserve is not evidence of exhaustion');
      for (const setting of ['reserve', 'bottomless']) {
        assert.equal(warnings(prompts(weapon(0, 0), setting)).length, 0, 'Infinite ammo cannot be exhausted');
      }
      assert.equal(warnings(prompts(weapon(0, 8), 'off', null)).length, 0, 'Reserve ammo remains usable without a backup');
      checked++;
    }
  }
  assert.ok(checked > 0);
  console.log(`Ammo prompt regression passed for ${checked} map/weapon combinations (${process.argv.includes('--packaged') ? 'packaged' : 'source'}).`);
} finally { archive.close(); }
