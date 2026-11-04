'use strict';

// Package projectile-attached light_volume_system data exported from installed
// MCC caches (fixtures/plasma-pistol-audit/ltvl-probe) as per-map slice assets.
// CPU state follows halo3.dll c_light_volume_gpu::set_shader_state (0x1802A976C):
// profile count length*density, spacing 1/density, origin/direction from the
// effect location. Volumes whose properties consume inputs the viewer cannot
// supply from film or tag data are kept with an explicit unsupported reason.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {openArchive} = require('./asset-archive.cjs');

const root = path.resolve(__dirname, '../..');
const exportDir = path.join(root, 'desktop/tools/fixtures/plasma-pistol-audit/ltvl-export');
const assetDir = path.join(root, 'desktop/web/slice/assets');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

// light_volume_state.fx e_input: 0 profile percentile, 1 game time, 2 system age,
// 3 light volume random, 4/5 correlation, 6 lod, 7/8 effect A/B scale.
// The viewer evaluates 0 (per profile), 1 (game clock) and 2 (owning event age).
const supportedInputs = new Set([0, 1, 2]);

// Inputs a serialized tag curve actually reads (native-particle-functions tagCurve):
// the input variable always, the range variable only for ranged curves (flags bit 0),
// and the output modifier input only when a modifier is present.
function consumedInputs(property) {
  const bytes = Buffer.from(property.Function.Data, 'base64'), enums = property.__enums, used = new Set();
  if (!bytes.length) return used;
  used.add(enums.InputVariable);
  if (bytes[1] & 1) used.add(enums.RangeVariable);
  if (enums.OutputModifier) used.add(enums.OutputModifierInput);
  return used;
}

// Inputs the runtime GPU properties read (light_volume_common.fx profile_evaluate):
// none when constant (Y bit 21), else green input, red input when ranged, modifier input.
const word = x => { const b = Buffer.alloc(4); b.writeUInt32LE(x); return b.readFloatLE(0); };
function gpuInputs(gpu) {
  const used = new Set();
  for (const raw of gpu.properties) {
    const [, y, z, w] = raw.map(word);
    if (y & 2097152) continue;
    used.add((w >>> 17) & 31);
    if (y & 31) used.add((y >>> 5) & 31);
    if (z & 3) used.add((z >>> 2) & 31);
  }
  return used;
}

function unsupportedReason(volume) {
  if (!volume.gpu || volume.gpu.properties.length !== 4) return 'runtime gpu properties missing';
  if (volume.albedo !== 0) return `albedo option ${volume.albedo}`;
  if (volume.fog !== 0) return 'fog option';
  // light_volume rmdf blend_mode option 8 (add_src_times_srcalpha) is the only
  // blend observed for projectile volumes; others are not mapped here.
  if (volume.blendMode !== 8) return `blend_mode option ${volume.blendMode}`;
  if (volume.location !== 'root' || volume.attachmentMarker) return `location ${volume.location || '-'} / marker ${volume.attachmentMarker || '-'}`;
  if (volume.relativeYaw || volume.relativePitch) return 'relative orientation';
  if (volume.createIn !== 0 || volume.cameraMode !== 0) return 'restricted effect part';
  if (volume.appearanceFlags) return `appearance flags ${volume.appearanceFlags}`;
  if (volume.effectLoopStartEvent >= 0) return 'looping effect';
  if (volume.eventDelay.some(Boolean)) return 'delayed effect event';
  if (volume.eventDuration[0] !== volume.eventDuration[1]) return 'random event duration';
  const inputs = new Set([...['length', 'offset', 'profileDensity', 'profileLength'].flatMap(name => [...consumedInputs(volume[name])]), ...gpuInputs(volume.gpu)]);
  const missing = [...inputs].filter(input => !supportedInputs.has(input));
  if (missing.length) return `state inputs ${missing.join(',')}`;
  return null;
}

const archive = openArchive(path.join(root, 'desktop/generated/assets.zip'));
let particleIndex;
try { particleIndex = JSON.parse(archive.read('slice/assets/projectile-particles-index.json')); } finally { archive.close(); }

const index = {schema: 'halo3-projectile-light-volumes-index/v1', maps: {}};
const textures = new Set();
const summary = [];
for (const file of fs.readdirSync(exportDir).filter(name => name.endsWith('.json')).sort()) {
  const exported = JSON.parse(fs.readFileSync(path.join(exportDir, file), 'utf8'));
  assert.equal(exported.schema, 'halo3-projectile-light-volumes-export/v1');
  assert.match(exported.sourceMapHash, /^[a-f0-9]{64}$/);
  // Only maps the viewer already packages projectile effects for.
  if (!particleIndex.maps[exported.sourceMapHash]) { summary.push(`${exported.scenario}: skipped, no viewer projectile effects`); continue; }
  assert.equal(particleIndex.maps[exported.sourceMapHash].name, exported.scenario, 'Export map name differs from viewer map');
  const projectiles = {};
  let supported = 0, unsupported = 0;
  for (const [tag, entry] of Object.entries(exported.projectiles)) {
    projectiles[tag] = {projectileTagIndex: entry.projectileTagIndex, volumes: entry.volumes.map(volume => {
      const reason = unsupportedReason(volume);
      if (reason) unsupported++; else { supported++; textures.add(volume.texture); }
      return {...volume, unsupported: reason};
    })};
  }
  const asset = {schema: 'halo3-projectile-light-volumes/v1', sourceMapHash: exported.sourceMapHash, scenario: exported.scenario,
    source: 'halo3.dll c_light_volume_gpu::set_shader_state 0x1802A976C; light_volume.fx', projectiles, warnings: exported.warnings};
  const name = `projectile-light-volumes-${exported.sourceMapHash.slice(0, 12)}.json`;
  const bytes = Buffer.from(JSON.stringify(asset));
  fs.writeFileSync(path.join(assetDir, name), bytes);
  index.maps[exported.sourceMapHash] = {file: name, name: exported.scenario, sha256: sha(bytes)};
  summary.push(`${exported.scenario}: ${supported} supported, ${unsupported} unsupported volumes`);
}
for (const texture of textures) {
  assert.match(texture, /^light-volume-[a-f0-9]{16}\.png$/);
  const bytes = fs.readFileSync(path.join(exportDir, texture));
  assert.equal(sha(bytes).slice(0, 16), texture.slice(13, 29), 'Texture content differs from its name');
  fs.writeFileSync(path.join(assetDir, texture), bytes);
}
fs.writeFileSync(path.join(assetDir, 'projectile-light-volumes-index.json'), JSON.stringify(index, null, 1) + '\n');
console.log(summary.join('\n'));
console.log(`maps=${Object.keys(index.maps).length} textures=${textures.size}`);
