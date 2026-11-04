'use strict';

// Build a separate campaign Elite route from the installed 005_intro map.
// The 11 installed campaign maps have identical decoded body geometry and
// shader/bitmap bytes; their map-local mode/jmad/material IDs differ.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const auditDir = path.join(root, 'desktop/tools/fixtures/campaign-elite-audit');
const out = path.join(root, 'desktop/web/slice/assets');
const geometry = require(path.join(auditDir, 'intro-model.json'));
const materialsSource = require(path.join(auditDir, 'materials/materials.json'));
const posesSource = require(path.join(auditDir, 'intro-poses-14.json'));
const models = require(path.join(auditDir, 'coverage.json'));
const graphs = require(path.join(auditDir, 'graph-coverage.json'));
const shaderAudit = require(path.join(auditDir, 'material-coverage.json'));
const canonicalHash = '80aa0b2c98afc456dd9199eef8fceb75d68730c6d5ab9b979ceadba3dd8367a5';
const tag = 'objects\\characters\\elite\\elite';
for (const source of [geometry, materialsSource, posesSource]) assert.equal(source.sourceMapHash, canonicalHash);
assert.equal(geometry.tag, tag);
assert.equal(geometry.bones.length, 55);
assert.equal(geometry.regions.length, 9);
assert.equal(models.rows.length, 11);
assert.equal(graphs.rows.length, 11);
assert(shaderAudit.rows.every(row => !row.shaderDiff.length && !row.bitmapDiff.length));
assert(posesSource.skeleton.every((node, i) => node.name === geometry.bones[i].name && node.parentIndex === geometry.bones[i].parent));

const selections = geometry.regions.map(region => {
  const permutation = region.permutations[0];
  assert(permutation?.meshIds.length);
  return {region:region.name,permutation:permutation.name,meshIds:permutation.meshIds};
});
const meshIds = [...new Set(selections.flatMap(row => row.meshIds))];
assert.equal(meshIds.length, 9);
const meshes = meshIds.map(id => geometry.meshes[id]);
assert(meshes.every(Boolean));
const bindings = new Map(materialsSource.materials.map(material => [material.meshMaterialIndex, material]));
assert.equal(bindings.size, 11);
const copied = new Set();
function textureResource(texture) {
  if (!texture?.file || texture.unsupported) return null;
  const bitmap = materialsSource.bitmaps.find(entry => entry.file === texture.file);
  assert(bitmap);
  const bytes = fs.readFileSync(path.join(auditDir, 'materials', texture.file));
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), bitmap.sha256);
  const file = `elite-campaign-${texture.file}`;
  if (!copied.has(file)) fs.writeFileSync(path.join(out, file), bytes);
  copied.add(file);
  const tiling = texture.transform?.slice(0, 2);
  return {file,tiling:tiling?.every(value => value > 0) ? tiling : [1,1],gamma:bitmap.gamma};
}
const materials = geometry.materials.map((source, index) => {
  const shader = bindings.get(index);
  assert(shader && shader.tagId === source.sourceTagId && !shader.bindingError && shader.binding);
  const slots = new Map(shader.textures.map(texture => [texture.name, texture]));
  const textureSlots = shader.textures.map(texture => ({name:texture.name,bitmapTagId:texture.bitmapTagId,
    resource:textureResource(texture),transform:texture.transform}));
  const map = name => textureSlots.find(slot => slot.name === name)?.resource ?? null;
  const selfIllum = map('self_illum_map');
  const category = name => shader.binding.categories.find(row => row.name === name)?.value;
  return {name:source.name,sourceTagId:source.sourceTagId,
    preload:!meshes.some(mesh => mesh.groups.some(group => group.material === index)),
    baseMap:map('base_map') ?? map('change_color_map'),normalMap:map('bump_map'),
    nativeShader:{path:shader.tag,sourceMapHash:canonicalHash,
      blend:category('blend_mode') === 'alpha_blend' ? 3 : 0,
      ...(selfIllum ? {selfIllum:{...selfIllum,transform:slots.get('self_illum_map').transform}} : {}),
      constants:Object.fromEntries(shader.binding.arguments.map(argument => [argument.name,argument.value])),
      textureSlots}};
});
const markers = geometry.markers.map(marker => ({name:marker.name,instances:marker.instances.map(instance => ({
  bone:instance.boneIndex,position:instance.position,rotation:instance.rotation,
  regionIndex:instance.regionIndex,permutationIndex:instance.permutationIndex}))}));
assert(markers.some(marker => marker.name === 'right_hand_elite'));
const body = {schema:'halo3-elite-base/v1',sourceMapHash:canonicalHash,sourceFile:geometry.sourceFile,
  tagIndex:geometry.tagIndex,tag,bones:geometry.bones,markers,materials,meshes,armorGeometry:true,
  nativeModelBasis:{sourceMapHash:canonicalHash,sourceSha256:null,
    meshes:meshes.map(mesh => ({tangents:mesh.tangents,binormals:mesh.binormals}))},
  source:{modelTagId:geometry.tagIndex,selectedPermutations:selections}};
fs.writeFileSync(path.join(out, 'elite-campaign-base.json'), JSON.stringify(body));

const clipKeys = ['idle','moveFront','landingDead','moveBack','moveLeft','moveRight','airborne','airborneArc',
  'landHard','landSoft','walkBack','walkFront','walkLeft','walkRight'];
const graphIntro = graphs.rows.find(row => row.scenario === '005_intro');
const clips = {};
for (const [i, key] of clipKeys.entries()) {
  const clip = posesSource.clips[i], route = graphIntro.selectedClips.find(row => row.key === key);
  assert(clip && route && clip.name === route.name && clip.animationIndex === route.index);
  assert.equal(clip.nodeCount, 55);
  const values = new Float32Array(clip.frameCount * clip.nodeCount * 8);
  for (let frame = 0; frame < clip.frameCount; frame++) for (let bone = 0; bone < clip.nodeCount; bone++) {
    const pose = clip.poses[frame][bone], offset = (frame * clip.nodeCount + bone) * 8;
    assert(pose.r && pose.r.length === 4);
    values.set(pose.t.map(value => value * .01), offset);
    values.set(pose.r, offset + 3);
    values[offset + 7] = pose.s;
  }
  const stride = clip.frameInfoType === 'DxDy' && /^move(Front|Back|Left|Right)$/.test(key)
    ? clip.rootMovement.reduce((sum,delta) => sum + Math.hypot(delta[0],delta[1])*.01, 0) : null;
  clips[key] = {name:clip.name,animationIndex:clip.animationIndex,sourceGraphTagId:clip.graphTagId,
    frameCount:clip.frameCount,frameInfoType:clip.frameInfoType,sourceStrideMeters:stride,
    resourceGroupIndex:clip.resourceGroupIndex,resourceGroupMemberIndex:clip.resourceGroupMemberIndex,
    resourceSha256:clip.rawSha256,values:Buffer.from(values.buffer).toString('base64')};
}
const poses = {schema:'halo3-elite-poses/v1',sourceMapHash:canonicalHash,graphTagId:posesSource.graphTagId,
  nodeListChecksum:posesSource.clips[0].nodeListChecksum,
  skeleton:posesSource.skeleton.map(node => ({name:node.name,parent:node.parentIndex})),clips};
fs.writeFileSync(path.join(out, 'elite-campaign-poses.json'), JSON.stringify(poses));

const index = {schema:'halo3-campaign-elite-model-index/v1',maps:{}};
for (const model of models.rows) {
  assert(model.geometryMatchesIntro);
  const graph = graphs.rows.find(row => row.scenario === model.scenario);
  assert(graph);
  const clipRoutes = {};
  for (const key of clipKeys) {
    const selected = graph.selectedClips.find(row => row.key === key);
    const raw = graph.selectedRaw.find(row => row.name === selected?.name);
    assert(selected && raw && raw.matchesMultiplayer);
    assert.equal(raw.rawSha256, clips[key].resourceSha256);
    clipRoutes[key] = {animationIndex:selected.index,sourceGraphTagId:model.graphTagId,
      resourceSha256:raw.rawSha256};
  }
  index.maps[model.sourceMapHash] = {sourceMapHash:model.sourceMapHash,sourceFile:`${model.scenario}.map`,
    body:'elite-campaign-base.json',poses:'elite-campaign-poses.json',
    sharedAssetSourceMapHash:canonicalHash,sharedPoseSourceMapHash:canonicalHash,
    modelTagId:model.modelTagId,hlmtTagId:model.hlmtTagId,spHlmtTagId:model.spHlmtTagId,
    graphTagId:model.graphTagId,materialTagIds:model.materialTagIds,clipRoutes};
}
fs.writeFileSync(path.join(out, 'elite-campaign-model-index.json'), JSON.stringify(index));
console.log(`Built ${Object.keys(index.maps).length} campaign Elite routes, ${meshIds.length} visible meshes, ${copied.size} textures, ${clipKeys.length} exact decoded clips.`);
