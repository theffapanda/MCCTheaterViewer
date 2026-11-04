'use strict';

// Promote per-map `--extract-shields` output after checking it against the
// installed map registry. The two cloud noise bitmaps have identical decoded
// pixels in every supported map; retain each map's tag IDs and parameters.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {openArchive} = require('./asset-archive.cjs');

const extractedRoot = path.resolve(process.argv[2] || '');
if (process.argv.length !== 3 || !fs.existsSync(extractedRoot))
  throw Error('Usage: node build-shield-map-index.cjs EXTRACTED_PROFILE_DIRECTORY');
const assets = path.resolve(__dirname, '../web/slice/assets');
const archive = openArchive(path.resolve(__dirname, '../generated/assets.zip'));
let registry;
try { registry = JSON.parse(archive.read('animated/map-weapons.json')).maps; }
finally { archive.close(); }

const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const canonical = [
  {name:'shield-noise-9320.png',sha:digest(path.join(assets,'shield-noise-9320.png'))},
  {name:'shield-noise-9321.png',sha:digest(path.join(assets,'shield-noise-9321.png'))}
];
const hud = digest(path.join(assets,'hud-shield_flash_bleed-native.png'));
const profiles = new Map();
for (const directory of fs.readdirSync(extractedRoot,{withFileTypes:true})) {
  if (!directory.isDirectory()) continue;
  const files = fs.readdirSync(path.join(extractedRoot,directory.name)).filter(name => /^shield-assets-.*\.json$/.test(name));
  if (!files.length) continue;
  if (files.length !== 1) throw Error(`Expected one shield profile for ${directory.name}`);
  const source = path.join(extractedRoot,directory.name,files[0]);
  const data = JSON.parse(fs.readFileSync(source,'utf8'));
  if (data.schema !== 'halo3-native-shields/v1' || !registry[data.sha256])
    throw Error(`Unknown map profile ${directory.name}: ${data.sha256}`);
  if (profiles.has(data.sha256)) throw Error(`Duplicate map ${data.sha256}`);
  if (!data.shields?.some(shield => shield.tag === data.defaultShield))
    throw Error(`Missing global shield settings in ${directory.name}`);
  if (!Array.isArray(data.models) || !data.models.length)
    throw Error(`No authored model bindings in ${directory.name}`);
  for (const shield of data.shields) for (const [key,expected] of [['noise1',canonical[0]],['noise2',canonical[1]]]) {
    if (shield[key]?.sha256 !== expected.sha) throw Error(`${directory.name} has different ${key} pixels`);
    shield[key].file = expected.name;
  }
  if (data.hudFlash?.sha256 && data.hudFlash.sha256 !== hud)
    throw Error(`${directory.name} has different HUD flash pixels`);
  profiles.set(data.sha256,{data,file:files[0]});
}
const missing = Object.entries(registry).filter(([hash]) => !profiles.has(hash));
if (profiles.size !== 38 || missing.length !== 2 ||
    !missing.every(([,entry]) => ['campaign','shared'].includes(entry.scenario)))
  throw Error(`Unexpected shield extraction coverage: ${profiles.size} profiles; missing ${missing.map(([,e])=>e.scenario).join(', ')}`);

const index = {schema:'halo3-native-shield-index/v1',maps:{},unavailable:{}};
for (const [hash,entry] of Object.entries(registry)) {
  const profile = profiles.get(hash);
  if (!profile) {
    index.unavailable[hash] = {name:entry.scenario,reason:'shared-resource-cache-without-a-playable-shield-model'};
    continue;
  }
  index.maps[hash] = {name:entry.scenario,file:profile.file};
  fs.writeFileSync(path.join(assets,profile.file),JSON.stringify(profile.data)+'\n');
}
fs.writeFileSync(path.join(assets,'shield-index.json'),JSON.stringify(index,null,2)+'\n');
console.log(`Wrote ${profiles.size} map-specific shield profiles; ${missing.length} resource caches have no shield model.`);
