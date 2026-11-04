'use strict';

// Rebuild the map-pinned multiplayer Elite body from the reviewed local
// Reclaimer and TagTool exports. The generated assets are checked in so a
// normal viewer build does not need access to a game installation.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const source = path.join(root, 'desktop/tools/fixtures');
const out = path.join(root, 'desktop/web/slice/assets');
const geometry = JSON.parse(fs.readFileSync(path.join(source, 'elite-export/cyberdyne-mp-elite.json')));
const bindings = JSON.parse(fs.readFileSync(path.join(source, 'elite-dependencies/materials/materials.json')));
const poses = JSON.parse(fs.readFileSync(path.join(source, 'elite-pose-decode/poses.json')));
const expectedMap = 'ec5a29b9427388e45ec6dbe6bd9239eb13c635342ebaacd991fd2320b06c80c6';
const tag = 'objects\\characters\\elite\\mp_elite\\mp_elite';
for (const input of [geometry, bindings, poses]) assert.equal(input.sourceMapHash, expectedMap);
assert.equal(geometry.schema, 'halo3-armor-meshes/v1');
assert.equal(geometry.tag, tag);
assert.equal(geometry.bones.length, 55);
assert.equal(poses.skeleton.length, geometry.bones.length);
for (let i = 0; i < geometry.bones.length; i++) {
  assert.equal(poses.skeleton[i].name, geometry.bones[i].name);
  assert.equal(poses.skeleton[i].parentIndex, geometry.bones[i].parent);
}

const ids = [...new Set(geometry.regions.flatMap(region => region.permutations.find(p => p.name === 'base')?.meshIds ?? []))];
assert.equal(ids.length, 12);
const meshes = ids.map(id => {
  const mesh = geometry.meshes[id];
  assert(mesh, `Elite base mesh ${id} is missing`);
  return mesh;
});
const usedMaterials = new Set(meshes.flatMap(mesh => mesh.groups.map(group => group.material)));
const byIndex = new Map(bindings.materials.map(material => [material.meshMaterialIndex, material]));
assert.equal(usedMaterials.size, 10);
const copied = new Set();
function mapTexture(texture) {
  if (!texture?.file || texture.unsupported) return null;
  const from = path.join(source, 'elite-dependencies/materials', texture.file);
  const file = `elite-cyberdyne-${texture.file}`;
  const bytes = fs.readFileSync(from);
  const manifest = bindings.bitmaps.find(bitmap => bitmap.file === texture.file);
  assert(manifest, `Missing bitmap manifest for ${texture.file}`);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), manifest.sha256);
  if (!copied.has(file)) fs.writeFileSync(path.join(out, file), bytes);
  copied.add(file);
  const tiling = texture.transform?.slice(0, 2);
  return {file, tiling: tiling?.every(n => n > 0) ? tiling : [1, 1], gamma: manifest.gamma};
}
const materials = geometry.materials.map((material, index) => {
  if (!usedMaterials.has(index)) return {name: material.name, sourceTagId: material.sourceTagId};
  const shader = byIndex.get(index);
  assert(shader && shader.tagId === material.sourceTagId && !shader.bindingError, `Unbound Elite material ${index}`);
  const slots = new Map(shader.textures.map(texture => [texture.name, texture]));
  const category = name => shader.binding.categories.find(row => row.name === name)?.value;
  const alpha = category('blend_mode') === 'alpha_blend';
  const baseMap = mapTexture(slots.get('base_map') ?? slots.get('change_color_map'));
  const normalMap = mapTexture(slots.get('bump_map'));
  const selfIllum = mapTexture(slots.get('self_illum_map'));
  // The emblem shader selects one of 80 bitmap submaps. Its film selector has
  // not been recovered, so leave only that decal invisible for now.
  const unsupported = material.name === 'elite_emblem' ? 'emblem-submap-unresolved' : null;
  return {name: material.name, sourceTagId: material.sourceTagId, baseMap, normalMap, unsupported,
    nativeShader: {path: shader.tag, sourceMapHash: expectedMap, blend: alpha ? 3 : 0,
      ...(selfIllum ? {selfIllum: {...selfIllum, transform: slots.get('self_illum_map').transform}} : {}),
      constants: Object.fromEntries(shader.binding.arguments.map(argument => [argument.name, argument.value]))}};
});
for (const index of usedMaterials) assert(byIndex.has(index), `No shader for Elite material ${index}`);
const model = {
  schema: 'halo3-elite-base/v1', sourceMapHash: expectedMap, sourceFile: geometry.sourceFile,
  tagIndex: geometry.tagIndex, tag, bones: geometry.bones,
  markers: geometry.markers.map(marker => ({name: marker.name, instances: marker.instances.map(instance => ({
    bone: instance.boneIndex, position: instance.position, rotation: instance.rotation,
    regionIndex: instance.regionIndex, permutationIndex: instance.permutationIndex
  }))})), materials, meshes, armorGeometry: true,
  nativeModelBasis: {sourceMapHash: expectedMap, sourceSha256: null,
    meshes: meshes.map(mesh => ({tangents: mesh.tangents, binormals: mesh.binormals}))},
  source: {modelTagId: geometry.tagIndex, selectedPermutations: geometry.regions.map(region => ({
    region: region.name, permutation: 'base', meshIds: region.permutations.find(p => p.name === 'base')?.meshIds ?? []
  }))}
};
assert(model.markers.some(marker => marker.name === 'right_hand_elite'));
fs.writeFileSync(path.join(out, 'elite-cyberdyne-base.json'), JSON.stringify(model));

assert.equal(poses.schema, 'halo3-decoded-poses/v1');
const clips = {};
for (const [name, sourceName] of [['idle', 'combat:rifle:idle'], ['moveFront', 'combat:rifle:move_front']]) {
  const clip = poses.clips.find(row => row.name === sourceName);
  assert(clip && clip.nodeCount === geometry.bones.length && clip.poses.length === clip.frameCount);
  const values = new Float32Array(clip.frameCount * clip.nodeCount * 8);
  for (let frame = 0; frame < clip.frameCount; frame++) for (let bone = 0; bone < clip.nodeCount; bone++) {
    const pose = clip.poses[frame][bone], offset = (frame * clip.nodeCount + bone) * 8;
    values.set(pose.t.map(n => n * .01), offset);
    values.set(pose.r, offset + 3);
    values[offset + 7] = pose.s;
  }
  clips[name] = {name: clip.name, animationIndex: clip.animationIndex, frameCount: clip.frameCount,
    resourceGroupIndex: clip.resourceGroupIndex, resourceGroupMemberIndex: clip.resourceGroupMemberIndex,
    resourceSha256: clip.rawSha256, values: Buffer.from(values.buffer).toString('base64')};
}
fs.writeFileSync(path.join(out, 'elite-cyberdyne-poses.json'), JSON.stringify({
  schema: 'halo3-elite-poses/v1', sourceMapHash: expectedMap, graphTagId: poses.graphTagId,
  nodeListChecksum: poses.clips[0].nodeListChecksum,
  skeleton: poses.skeleton.map(node => ({name: node.name, parent: node.parentIndex})), clips
}));
console.log(`Elite base: ${meshes.length} meshes, ${usedMaterials.size} shaders, ${copied.size} textures, ${Object.keys(clips).length} clips.`);
