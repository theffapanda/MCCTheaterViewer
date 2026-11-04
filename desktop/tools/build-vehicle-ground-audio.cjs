'use strict';
// Rebuild audio/vehicle-ground-index.json for every installed MP map from tag
// data. Source: `vehicle-seat-inspect ground MAP OUT` (vehicle tag ->
// material_effects tag -> per-slot sound rows, suspension sound), plus the
// map's packaged audio scene for sound definitions and audio/index.json for
// sample identities. No slot, material or sound is inferred here: every slot
// with authored sound rows is preserved; sounds the scene does not define stay
// unbound so the runtime rejects them as sample-unavailable.
//
// Usage: node desktop/tools/build-vehicle-ground-audio.cjs [--check-only]
//   reads .local-smoke/vehicle-ground-audit/<map>.json
//   writes desktop/web/audio/vehicle-ground-index.json and adds/refreshes the
//   `vehicleGroundAudio` header of each desktop/web/audio/map-<hash>.json.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {openArchive} = require('./asset-archive.cjs');

const root = path.resolve(__dirname, '../..');
const auditDir = path.join(root, 'desktop/tools/fixtures/vehicle-ground-audit');
const audioDir = path.join(root, 'desktop/web/audio');
const mapsDir = 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Halo The Master Chief Collection\\halo3\\maps';
const checkOnly = process.argv.includes('--check-only');
const maps = ['armory', 'bunkerworld', 'chill', 'chillout', 'construct', 'cyberdyne', 'deadlock', 'descent', 'docks',
  'fortress', 'ghosttown', 'guardian', 'isolation', 'lockout', 'midship', 'REMOVED_spacecamp', 'riverworld', 's3d_edge',
  's3d_turf', 's3d_waterfall', 'salvation', 'sandbox', 'shrine', 'sidewinder', 'snowbound', 'warehouse', 'zanzibar'];

const archive = openArchive(path.join(root, 'desktop/generated/assets.zip'));
const packaged = JSON.parse(archive.read('audio/vehicle-ground-index.json'));
archive.close();
assert.equal(packaged.schema, 'halo3-vehicle-ground-audio/v1');
const library = JSON.parse(fs.readFileSync(path.join(audioDir, 'index.json'), 'utf8'));
assert.equal(library.schema, 'halo3-replay-audio/v2');
assert.deepEqual(library.bankHashes, packaged.bankHashes, 'Sample banks changed since the packaged ground index');

const strip = rows => rows.map(({material, materialName, primary, secondary, sweetenerMode}) =>
  ({material, materialName, primary, secondary, sweetenerMode}));
const out = {schema: 'halo3-vehicle-ground-audio/v1', bankHashes: packaged.bankHashes, maps: {}, samples: {},
  unresolved: [], contactInput: packaged.contactInput, nativeTimingVerified: false, unsupported: packaged.unsupported,
  source: 'vehicle-seat-inspect ground (installed MCC map tags) + packaged per-map audio scene sound definitions'};
const sceneHeaders = new Map();
for (const map of maps) {
  const auditPath = path.join(auditDir, `${map}.json`);
  const auditBytes = fs.readFileSync(auditPath);
  const audit = JSON.parse(auditBytes);
  assert.equal(audit.schema, 'halo3-vehicle-ground-source/v1');
  assert.equal(audit.map, `${map}.map`);
  const hash = audit.mapSha256;
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(library.maps[hash]?.url, `audio/map-${hash}.json`, `${map}: audio scene not prepared for this map revision`);
  const scenePath = path.join(audioDir, `map-${hash}.json`);
  const scene = JSON.parse(fs.readFileSync(scenePath, 'utf8'));
  assert.equal(scene.mapHash, hash);
  const vehicles = {}, sounds = {}, missing = new Set();
  for (const [tagId, vehicle] of Object.entries(audit.vehicles)) {
    const slots = Object.fromEntries(Object.entries(vehicle.slots).map(([slot, rows]) => [slot, strip(rows)]));
    vehicles[tagId] = {name: vehicle.name, materialEffectsTag: vehicle.materialEffectsTag, suspension: vehicle.suspension, slots};
    for (const tag of [vehicle.suspension, ...Object.values(slots).flat().flatMap(r => [r.primary, r.secondary])]) {
      if (!tag || sounds[tag] || missing.has(tag)) continue;
      const sound = scene.sounds?.[tag];
      if (!sound) { missing.add(tag); out.unresolved.push({map, mapSha256: hash, vehicleTag: Number(tagId), soundTag: tag, reason: 'sound-not-in-map-audio-scene'}); continue; }
      sounds[tag] = sound;
      for (const variant of sound.variants ?? []) {
        const sample = library.samples[variant.sample];
        if (sample) out.samples[variant.sample] = sample;
        else out.unresolved.push({map, mapSha256: hash, soundTag: tag, sample: variant.sample, reason: 'sample-not-in-library'});
      }
    }
  }
  out.maps[hash] = {name: map, sourceMap: path.join(mapsDir, `${map}.map`),
    dependencySource: `.local-smoke/vehicle-ground-audit/${map}.json`,
    dependencySourceSha256: crypto.createHash('sha256').update(auditBytes).digest('hex'), vehicles, sounds};
  sceneHeaders.set(scenePath, {schema: 'halo3-authored-vehicle-ground/v1', mapHash: hash, sourceMap: path.join(mapsDir, `${map}.map`),
    dependencySource: out.maps[hash].dependencySource, dependencySourceSha256: out.maps[hash].dependencySourceSha256,
    vehicles: Object.keys(vehicles), nativeTimingVerified: false, unsupported: packaged.unsupported});
}

// Regression: every packaged binding (armory, sidewinder) must be reproduced exactly.
let verified = 0;
for (const [hash, entry] of Object.entries(packaged.maps)) {
  const rebuilt = out.maps[hash];
  assert(rebuilt, `Packaged map ${entry.name} missing from rebuild`);
  for (const [tagId, vehicle] of Object.entries(entry.vehicles)) {
    assert.deepEqual(rebuilt.vehicles[tagId], vehicle, `${entry.name} vehicle ${tagId} binding differs from packaged`);
    verified++;
  }
  for (const [tag, sound] of Object.entries(entry.sounds)) assert.deepEqual(rebuilt.sounds[tag], sound, `${entry.name} sound ${tag} differs`);
}
for (const [id, sample] of Object.entries(packaged.samples)) assert.deepEqual(out.samples[id], sample, `sample ${id} differs`);

const summary = Object.values(out.maps).map(m => `${m.name}: ${Object.keys(m.vehicles).length} vehicles, ${Object.keys(m.sounds).length} sounds`);
console.log(summary.join('\n'));
const reasons = {};
for (const u of out.unresolved) reasons[u.reason] = (reasons[u.reason] || 0) + 1;
const unresolvedVehicles = new Set(out.unresolved.filter(u => u.vehicleTag !== undefined).map(u => `${u.map}:${u.vehicleTag}`));
console.log(`Reproduced ${verified} packaged vehicle bindings exactly; ${Object.keys(out.samples).length} samples; unresolved ${JSON.stringify(reasons)} across ${unresolvedVehicles.size} vehicle tags.`);
if (checkOnly) process.exit(0);
fs.writeFileSync(path.join(audioDir, 'vehicle-ground-index.json'), JSON.stringify(out));
for (const [scenePath, header] of sceneHeaders) {
  // Re-read immediately before writing: the scene files are shared.
  const scene = JSON.parse(fs.readFileSync(scenePath, 'utf8'));
  scene.vehicleGroundAudio = header;
  fs.writeFileSync(scenePath, JSON.stringify(scene));
}
console.log(`Wrote audio/vehicle-ground-index.json (${Object.keys(out.maps).length} maps) and ${sceneHeaders.size} scene headers.`);
