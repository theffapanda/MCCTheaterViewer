'use strict';

// Rebuild the Cyberdyne Elite permutations observed in the pinned local film.
// Keep source mesh IDs and material indices so the 55-bone base rig can share
// its material array with the selected geometry.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const local = path.join(root, 'desktop/tools/fixtures');
const out = path.join(root, 'desktop/web/slice/assets');
const source = JSON.parse(fs.readFileSync(path.join(local, 'elite-export/cyberdyne-mp-elite.json')));
const profile = JSON.parse(fs.readFileSync(path.join(out, 'armor-cyberdyne.json')));
const base = JSON.parse(fs.readFileSync(path.join(out, 'elite-cyberdyne-base.json')));
const bindings = JSON.parse(fs.readFileSync(path.join(local, 'elite-variant-audit/materials/materials.json')));
const expectedMap = 'ec5a29b9427388e45ec6dbe6bd9239eb13c635342ebaacd991fd2320b06c80c6';
const selectors = [[8,7,7,9,1,1,1,0], [8,8,8,5,1,1,1,0]];
for (const value of [source, profile, base, bindings]) assert.equal(value.sourceMapHash, expectedMap);
assert.equal(source.schema, 'halo3-armor-meshes/v1');
assert.equal(source.tag, base.tag);
assert.deepEqual(source.boneNames, base.bones.map(bone => bone.name));
assert.equal(source.materials.length, base.materials.length);
assert.equal(profile.characters[1].name, 'dervish');

const selected = new Map();
for (const set of selectors) for (const [i, selector] of set.entries()) {
  const choice = profile.characters[1].regions[i].permutations[selector];
  assert(choice, `Unmapped Elite selector ${i}:${selector}`);
  for (const variant of choice.variants) {
    const region = source.regions.find(row => row.name === variant.region);
    assert(region?.permutations.some(p => p.name === variant.permutation),
      `Missing Elite permutation ${variant.region}/${variant.permutation}`);
    if (!selected.has(variant.region)) selected.set(variant.region, new Set());
    selected.get(variant.region).add(variant.permutation);
  }
}
const regions = source.regions.map(region => ({...region,
  permutations: region.permutations.filter(p => p.name === 'base' || selected.get(region.name)?.has(p.name))}));
const meshIds = new Set(regions.flatMap(region => region.permutations.flatMap(p => p.meshIds)));
assert.equal(meshIds.size, 18);
const meshes = source.meshes.map((mesh, id) => meshIds.has(id) ? mesh : null);
assert(meshes.every((mesh, id) => !meshIds.has(id) || mesh));
const selectedMaterials = new Set([...meshIds].flatMap(id => source.meshes[id].groups.map(group => group.material)));
const byIndex = new Map(bindings.materials.map(material => [material.meshMaterialIndex, material]));
assert.deepEqual([...byIndex.keys()].sort((a,b) => a-b), [13,18,21]);
for (const [index, name] of [[13,'mp_raptor'],[18,'mp_scythe'],[21,'mp_blades']]) {
  assert(selectedMaterials.has(index));
  assert.equal(source.materials[index].name, name);
  assert.equal(source.materials[index].sourceTagId, byIndex.get(index).tagId);
  assert(!byIndex.get(index).bindingError && byIndex.get(index).binding);
}

function mapTexture(texture) {
  if (!texture?.file || texture.unsupported) return null;
  const manifest = bindings.bitmaps.find(bitmap => bitmap.file === texture.file);
  assert(manifest, `No bitmap manifest for ${texture.file}`);
  const from = path.join(local, 'elite-variant-audit/materials', texture.file);
  const bytes = fs.readFileSync(from);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), manifest.sha256);
  const file = `elite-cyberdyne-${texture.file}`;
  const target = path.join(out, file);
  if (fs.existsSync(target)) assert(fs.readFileSync(target).equals(bytes), `Changed bitmap ${file}`);
  else fs.writeFileSync(target, bytes);
  const tiling = texture.transform?.slice(0, 2);
  return {file, tiling: tiling?.every(value => value > 0) ? tiling : [1,1], gamma: manifest.gamma};
}
const materials = source.materials.map((material, index) => {
  const shader = byIndex.get(index);
  if (!shader) return material;
  assert.equal(shader.tagId, material.sourceTagId);
  const slots = new Map(shader.textures.map(texture => [texture.name, texture]));
  assert(shader.textures.every(texture => !texture.unsupported));
  const textureSlots = shader.textures.map(texture => ({name: texture.name, bitmapTagId: texture.bitmapTagId,
    resource: mapTexture(texture), transform: texture.transform}));
  const category = name => shader.binding.categories.find(row => row.name === name)?.value;
  const resource = name => textureSlots.find(slot => slot.name === name)?.resource ?? null;
  const selfIllum = resource('self_illum_map');
  return {...material, preload: true,
    baseMap: resource('base_map') ?? resource('change_color_map'),
    normalMap: resource('bump_map'),
    nativeShader: {path: shader.tag, sourceMapHash: expectedMap,
      blend: category('blend_mode') === 'alpha_blend' ? 3 : 0,
      ...(selfIllum ? {selfIllum: {...selfIllum, transform: slots.get('self_illum_map').transform}} : {}),
      constants: Object.fromEntries(shader.binding.arguments.map(argument => [argument.name, argument.value])),
      textureSlots}};
});
assert(materials.filter(material => material.preload).length === 3);
fs.writeFileSync(path.join(out, 'elite-cyberdyne-variants.json'), JSON.stringify({
  schema: 'halo3-armor-meshes/v1', sourceMapHash: expectedMap, sourceFile: source.sourceFile,
  characterModel: 1, tag: source.tag, boneNames: source.boneNames, markers: source.markers,
  materials, regions, meshes, supportedSelectors: selectors
}));
console.log(`Cyberdyne Elite: ${meshIds.size} source meshes, 3 bound custom shaders, ${bindings.bitmaps.length} verified bitmaps.`);
