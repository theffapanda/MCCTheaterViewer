'use strict';

// Rebuild the Icebox Elite used by shuba28 in the pinned local film from
// map-matched Reclaimer, TagTool, and material exports.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const input = path.join(root, 'desktop/tools/fixtures/elite-variant-audit');
const output = path.join(root, 'desktop/web/slice/assets');
const mapHash = '92d261eba365fab4ecb8e226b86fecb60d76858d6c23a539bc597990fb9ed1a7';
const tag = 'objects\\characters\\elite\\mp_elite\\mp_elite';
const selectors = [7,7,7,7,1,1,1,0];
const geometry = require(path.join(input, 'icebox-mp-elite.json'));
const profile = require(path.join(input, 'armor-icebox.json'));
const manifest = require(path.join(input, 'icebox-materials/materials.json'));
const poses = require(path.join(input, 'icebox-poses.json'));
const directionalPoses = require(path.join(input, 'icebox-directional-poses.json'));
const turnPoses = require(path.join(input, 'icebox-turn-poses.json'));
const parentGraph = require(path.join(input, 'icebox-parent-graph.json'));
const childGraph = require(path.join(input, 'icebox-dervish-graph.json'));
const cyberdyne = require(path.join(output, 'elite-cyberdyne-base.json'));
for (const source of [geometry, profile, manifest, poses]) assert.equal(source.sourceMapHash, mapHash);
assert.equal(geometry.schema, 'halo3-armor-meshes/v1');
assert.equal(geometry.tag, tag);
assert.equal(geometry.bones.length, 55);
assert.deepEqual(geometry.boneNames, cyberdyne.bones.map(bone => bone.name));
assert.equal(poses.skeleton.length, geometry.bones.length);
assert(poses.skeleton.every((node, i) => node.name === geometry.bones[i].name && node.parentIndex === geometry.bones[i].parent));
assert.equal(profile.characters[1].name, 'dervish');
assert.deepEqual(profile.characters[1].regions.map((region, i) => region.permutations[selectors[i]].name),
  ['mp_raptor','mp_raptor','mp_raptor','mp_raptor','base','base','base','default']);

const selected = new Map();
for (const [i, selector] of selectors.entries()) {
  for (const variant of profile.characters[1].regions[i].permutations[selector].variants) {
    const region = geometry.regions.find(row => row.name === variant.region);
    assert(region?.permutations.some(row => row.name === variant.permutation));
    if (!selected.has(variant.region)) selected.set(variant.region, new Set());
    selected.get(variant.region).add(variant.permutation);
  }
}
const baseSelections = geometry.regions.map(region => ({region:region.name,permutation:'base',
  meshIds:region.permutations.find(permutation => permutation.name === 'base')?.meshIds ?? []}));
const baseIds = [...new Set(baseSelections.flatMap(row => row.meshIds))];
assert.equal(baseIds.length, 12);
const regions = geometry.regions.map(region => ({...region,
  permutations:region.permutations.filter(permutation => permutation.name === 'base' || selected.get(region.name)?.has(permutation.name))}));
const variantIds = new Set(regions.flatMap(region => region.permutations.flatMap(permutation => permutation.meshIds)));
assert.equal(variantIds.size, 16);
const usedMaterials = new Set([...variantIds].flatMap(id => geometry.meshes[id].groups.map(group => group.material)));
const bindings = new Map(manifest.materials.map(material => [material.meshMaterialIndex, material]));
assert([...usedMaterials].every(index => bindings.has(index)));

const copied = new Set();
function resource(texture) {
  if (!texture?.file || texture.unsupported) return null;
  const from = path.join(input, 'icebox-materials', texture.file);
  const bitmap = manifest.bitmaps.find(entry => entry.file === texture.file);
  assert(bitmap);
  const bytes = fs.readFileSync(from);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), bitmap.sha256);
  const file = `elite-icebox-${texture.file}`;
  if (!copied.has(file)) fs.writeFileSync(path.join(output, file), bytes);
  copied.add(file);
  const tiling = texture.transform?.slice(0, 2);
  return {file,tiling:tiling?.every(n => n > 0) ? tiling : [1,1],gamma:bitmap.gamma};
}
const materials = geometry.materials.map((source, index) => {
  const shader = bindings.get(index);
  if (!shader) return {name:source.name,sourceTagId:source.sourceTagId};
  assert.equal(shader.tagId, source.sourceTagId);
  assert(!shader.bindingError && shader.binding, `Unbound Icebox Elite material ${index}`);
  const slots = new Map(shader.textures.map(texture => [texture.name, texture]));
  const textureSlots = shader.textures.map(texture => ({name:texture.name,bitmapTagId:texture.bitmapTagId,
    resource:resource(texture),transform:texture.transform}));
  const map = name => textureSlots.find(slot => slot.name === name)?.resource ?? null;
  const selfIllum = map('self_illum_map');
  const category = name => shader.binding.categories.find(row => row.name === name)?.value;
  return {name:source.name,sourceTagId:source.sourceTagId,
    preload:!baseIds.some(id => geometry.meshes[id].groups.some(group => group.material === index)),
    baseMap:map('base_map') ?? map('change_color_map'), normalMap:map('bump_map'),
    unsupported:source.name === 'elite_emblem' ? 'emblem-submap-unresolved' : null,
    nativeShader:{path:shader.tag,sourceMapHash:mapHash,
      blend:category('blend_mode') === 'alpha_blend' ? 3 : 0,
      ...(selfIllum ? {selfIllum:{...selfIllum,transform:slots.get('self_illum_map').transform}} : {}),
      constants:Object.fromEntries(shader.binding.arguments.map(argument => [argument.name,argument.value])),
      textureSlots}};
});
const markers = geometry.markers.map(marker => ({name:marker.name,instances:marker.instances.map(instance => ({
  bone:instance.boneIndex,position:instance.position,rotation:instance.rotation,
  regionIndex:instance.regionIndex,permutationIndex:instance.permutationIndex}))}));
assert(markers.some(marker => marker.name === 'right_hand_elite'));
const baseMeshes = baseIds.map(id => geometry.meshes[id]);
const base = {schema:'halo3-elite-base/v1',sourceMapHash:mapHash,sourceFile:geometry.sourceFile,
  tagIndex:geometry.tagIndex,tag,bones:geometry.bones,markers,materials,meshes:baseMeshes,armorGeometry:true,
  nativeModelBasis:{sourceMapHash:mapHash,sourceSha256:null,
    meshes:baseMeshes.map(mesh => ({tangents:mesh.tangents,binormals:mesh.binormals}))},
  source:{modelTagId:geometry.tagIndex,selectedPermutations:baseSelections}};
fs.writeFileSync(path.join(output,'elite-icebox-base.json'),JSON.stringify(base));

for(const [source,graph,tagId] of [[poses,parentGraph,9908],[directionalPoses,parentGraph,9908],[turnPoses,childGraph,9907]]){
  assert.equal(source.schema,'halo3-decoded-poses/v1');
  assert.equal(source.sourceMapHash,mapHash);
  assert.equal(source.graphTagId,tagId);
  assert.equal(graph.sourceMapHash,mapHash);
  assert.equal(graph.tagId,tagId);
  assert.deepEqual(source.skeleton,poses.skeleton);
}
const clips = {};
const routes=[
  [poses,parentGraph,'idle','combat:rifle:idle'],
  [poses,parentGraph,'moveFront','combat:rifle:move_front'],
  [poses,parentGraph,'landingDead','combat:landing_dead'],
  ...[['moveBack',353],['moveLeft',357],['moveRight',359],['airborne',324],['airborneArc',325],
    ['landHard',348],['landSoft',349],['walkBack',388],['walkFront',390],['walkLeft',392],['walkRight',394]]
    .map(([key,index])=>[directionalPoses,parentGraph,key,parentGraph.animations[index].name]),
  ...[['turnLeft',45],['turnRight',46]]
    .map(([key,index])=>[turnPoses,childGraph,key,childGraph.animations[index].name])
];
const rifleActions=childGraph.modes.find(mode=>mode.name==='combat')?.weaponClasses
  .find(weapon=>weapon.name==='rifle')?.weaponTypes.find(type=>type.name==='any')?.sets[0]?.actions;
assert(rifleActions);
for (const [source,graph,name,sourceName] of routes) {
  const clip = source.clips.find(row => row.name === sourceName);
  assert(clip && clip.nodeCount === geometry.bones.length && clip.poses.length === clip.frameCount);
  if(sourceName.startsWith('combat:rifle:')){
    const link=rifleActions.find(action=>action.name===sourceName.slice('combat:rifle:'.length));
    assert.equal(link?.graphIndex,source.graphTagId===9907?-1:0,`Graph route mismatch: ${sourceName}`);
    assert.equal(link?.animationIndex,clip.animationIndex,`Graph animation mismatch: ${sourceName}`);
  }
  const metadata=graph.animations[clip.animationIndex];
  assert.equal(metadata.name,sourceName);
  assert.equal(metadata.data.frameCount,clip.frameCount);
  assert.equal(metadata.data.nodeListChecksum,clip.nodeListChecksum);
  assert.equal(metadata.data.animationType,'Base');
  const values = new Float32Array(clip.frameCount * clip.nodeCount * 8);
  for (let frame = 0; frame < clip.frameCount; frame++) for (let bone = 0; bone < clip.nodeCount; bone++) {
    const pose = clip.poses[frame][bone], offset = (frame * clip.nodeCount + bone) * 8;
    values.set(pose.t.map(n => n * .01), offset);
    values.set(pose.r, offset + 3);
    values[offset + 7] = pose.s;
  }
  clips[name] = {name:clip.name,animationIndex:clip.animationIndex,sourceGraphTagId:source.graphTagId,
    frameCount:clip.frameCount,loopFrameIndex:metadata.loopFrameIndex,frameInfoType:clip.frameInfoType,
    sourceStrideMeters:clip.frameInfoType==='DxDy'&&/^move(Front|Back|Left|Right)$/.test(name)
      ?clip.rootMovement.reduce((sum,delta)=>sum+Math.hypot(delta[0],delta[1])*.01,0):null,
    resourceGroupIndex:clip.resourceGroupIndex,resourceGroupMemberIndex:clip.resourceGroupMemberIndex,
    resourceSha256:clip.rawSha256,values:Buffer.from(values.buffer).toString('base64')};
}
fs.writeFileSync(path.join(output,'elite-icebox-poses.json'),JSON.stringify({schema:'halo3-elite-poses/v1',
  sourceMapHash:mapHash,graphTagId:poses.graphTagId,nodeListChecksum:poses.clips[0].nodeListChecksum,
  skeleton:poses.skeleton.map(node => ({name:node.name,parent:node.parentIndex})),clips}));

const variantMeshes = geometry.meshes.map((mesh, id) => variantIds.has(id) ? mesh : null);
fs.writeFileSync(path.join(output,'elite-icebox-variants.json'),JSON.stringify({
  schema:'halo3-armor-meshes/v1',sourceMapHash:mapHash,sourceFile:geometry.sourceFile,
  characterModel:1,tag,boneNames:geometry.boneNames,markers:geometry.markers,materials,regions,
  meshes:variantMeshes,supportedSelectors:[selectors]}));
fs.writeFileSync(path.join(output,'armor-icebox.json'),JSON.stringify(profile));
console.log(`Icebox Elite: ${baseIds.length} base meshes, ${variantIds.size} source variant meshes, ${usedMaterials.size} shaders, ${copied.size} textures.`);
