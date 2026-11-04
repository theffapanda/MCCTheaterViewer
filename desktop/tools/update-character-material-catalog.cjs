'use strict';

// Keep the extraction allowlist aligned with the actual packaged character
// geometry, including the named Elite/campaign exports (not just numeric tags).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {openArchive} = require('./asset-archive.cjs');
const catalogPath = path.join(__dirname, 'armor-object-material-catalog.json');
const catalog = JSON.parse(fs.readFileSync(catalogPath));
const archive = openArchive(path.join(__dirname, '../generated/assets.zip'));
const check = process.argv.includes('--check');
let sources = 0;
const characterTags = new Set();
try {
  for (const name of archive.entries.keys()) {
    if (!/^slice\/assets\/(elite|chief-campaign).*\.json$/.test(name)) continue;
    const bytes = archive.read(name), model = JSON.parse(bytes);
    if (!model.tag || !Array.isArray(model.materials)) continue;
    const tag = model.tag.replaceAll('\\', '/').toLowerCase();
    characterTags.add(tag);
    let entry = catalog.models.find(m => m.tag === tag);
    const materials = model.materials.map(m => m.name);
    assert(materials.every(m => typeof m === 'string' && m.length), name);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    if (check) {
      for (const material of materials)
        assert(entry?.materials.includes(material), `Unprepared character material: ${tag}/${material}`);
      assert(catalog.inputs.some(i => i.path === name && i.sha256 === sha256), `Stale character source: ${name}`);
    } else {
      if (!entry) catalog.models.push(entry = {tag, materials: []});
      entry.materials = [...new Set([...entry.materials, ...materials])].sort();
      const input = catalog.inputs.find(i => i.path === name);
      if (input) input.sha256 = sha256;
      else catalog.inputs.push({path: name, sha256});
    }
    sources++;
  }
} finally { archive.close(); }
assert(sources >= 7, 'Expected multiplayer and campaign character sources');
if (!check) {
  catalog.models.sort((a, b) => a.tag.localeCompare(b.tag));
  catalog.inputs.sort((a, b) => a.path.localeCompare(b.path));
  fs.writeFileSync(catalogPath, JSON.stringify(catalog) + '\n');
}
console.log(`${sources} character sources ${check ? 'verified in' : 'merged into'} the object material catalog.`);
const bindingsArg = process.argv.indexOf('--bindings');
if (bindingsArg >= 0) {
  const query = JSON.parse(fs.readFileSync(process.argv[bindingsArg + 1]));
  const materials = new Map(query.materials.map(m => [m.tagId, m]));
  let verified = 0;
  for (const model of query.models) {
    if (!characterTags.has(model.tag.replaceAll('\\', '/').toLowerCase())) continue;
    for (const ref of model.materials.filter(Boolean)) {
      const material = materials.get(ref.id);
      assert(material, `Missing extracted material: ${ref.name}`);
      assert.notEqual(material.texturePreparation, 'outside-runtime-catalog', ref.name);
      verified++;
    }
  }
  assert(verified > 0, 'No character material bindings found');
  console.log(`${verified} extracted character materials are included in runtime preparation.`);
}
