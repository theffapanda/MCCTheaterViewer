'use strict';
// Decode map-local Spartan seat clips that the Armory baseline cannot supply.
// For every seat definition the coverage report marks unsupported, the seat
// mode's idle/enter/exit clips (class 'any' only) are decoded from the
// installed map by `missile-pod-exporter --seat-resources`, which checks the
// clip/graph topology and that the resource parse consumes the whole member.
// Output: .local-smoke/vehicle-seat-audit/<map>-seat-resources.json, merged by
// build-vehicle-seat-map-assets.cjs (map-local raw bytes re-verified there).
// Usage: node desktop/tools/export-vehicle-seat-local-clips.cjs [map ...]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const auditDir = path.join(root, 'desktop/tools/fixtures/vehicle-seat-audit');
const assetDir = path.join(root, 'desktop/web/slice/assets');
const exporter = path.join(root, 'desktop/tools/missile-pod-exporter/bin/Release/net9.0-windows/missile-pod-exporter.exe');
const mapsDir = 'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection/halo3/maps';
const maps = process.argv.slice(2);
assert(maps.length, 'Name at least one map');
for (const map of maps) {
  assert(/^[A-Za-z0-9_]+$/.test(map));
  if (map === 'shrine') { console.log('shrine: uses its pinned shrine-elephant-seat-resources.json'); continue; }
  const audit = JSON.parse(fs.readFileSync(path.join(auditDir, `${map}.json`)));
  const coverage = JSON.parse(fs.readFileSync(path.join(assetDir, `vehicle-seats-coverage-${map}.json`)));
  assert.equal(coverage.mapSha256, audit.mapSha256);
  const skeletonNodes = audit.graph.skeleton.length;
  const byName = new Map(audit.graph.animations.map(a => [a.name, a]));
  const modes = [...new Set(coverage.seatDefinitions.filter(s => !s.supported && s.markerValid).map(s => s.label))];
  const names = [];
  for (const mode of modes) for (const action of ['idle', 'enter', 'exit']) {
    // Only the class-'any' route is used at runtime; take the graph's own route.
    const localMode = audit.graph.modes.find(m => m.name === mode);
    const route = localMode?.weaponClasses.find(c => c.label === 'any')?.weaponTypes.find(t => t.label === 'any')
      ?.actions.find(a => a.label === action && a.GraphIndex === -1);
    const animation = route && audit.graph.animations[route.Animation];
    if (!animation || animation.animationType !== 'Base' || animation.nodes !== skeletonNodes || !(animation.frames > 0)) continue;
    if (byName.get(animation.name) !== animation) continue; // duplicate names are not decodable by name
    names.push(animation.name);
  }
  if (!names.length) { console.log(`${map}: no additional decodable seat clips`); continue; }
  const out = path.join(auditDir, `${map}-seat-resources.json`);
  execFileSync(exporter, ['--seat-resources', path.join(mapsDir, `${map}.map`), String(audit.graph.tagId), names.join(','), out], {stdio: 'inherit'});
  const result = JSON.parse(fs.readFileSync(out));
  assert.equal(result.mapSha256, audit.mapSha256);
  console.log(`${map}: decoded ${result.records.length} clips for ${modes.length} modes`);
}
