'use strict';

// Build the campaign Chief body from verified installed-map exports. This
// source is distinct from the multiplayer mp_masterchief render model.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const audit=path.join(root,'desktop/tools/fixtures/spartan-all-maps');
const out=path.join(root,'desktop/web/slice/assets');
const scenarios=['005_intro','010_jungle','020_base','030_outskirts','040_voi','050_floodvoi',
 '070_waste','100_citadel','110_hc','120_halo','130_epilogue'];
const read=file=>JSON.parse(fs.readFileSync(path.join(audit,file)));
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const canonical='005_intro';
const source=read(`${canonical}-chief-meshes.json`);
const sourceMaterials=read(`materials-intro/materials.json`);
const cyberdyne=read('cyberdyne-routes.json').graphs[0];
const knownClips=new Map(cyberdyne.clips.map(clip=>[clip.name,clip.rawSha256]));
assert.equal(source.tag,'objects\\characters\\masterchief\\masterchief');
assert.equal(source.bones.length,51);
assert.equal(source.meshes.filter(Boolean).length,7);
assert.equal(sourceMaterials.materials.length,6);
assert.equal(sourceMaterials.bitmaps.length,12);
const selections=source.regions.map(region=>{
 const permutation=region.permutations.find(value=>value.name==='base');
 assert(permutation?.meshIds?.length,`No base permutation in ${region.name}`);
 return {region:region.name,permutation:'base',meshIds:permutation.meshIds};
});
const meshIds=[...new Set(selections.flatMap(row=>row.meshIds))];
assert.equal(meshIds.length,6);
const meshes=meshIds.map(id=>source.meshes[id]);
assert(meshes.every(Boolean));
const bitmapByFile=new Map(sourceMaterials.bitmaps.map(entry=>[entry.file,entry]));
const copied=new Set();
function textureResource(texture){
 if(!texture?.file||texture.unsupported)return null;
 const bitmap=bitmapByFile.get(texture.file);
 assert(bitmap,`Missing source bitmap ${texture.file}`);
 const bytes=fs.readFileSync(path.join(audit,'materials-intro',texture.file));
 assert.equal(sha(bytes),bitmap.sha256);
 const file=`chief-campaign-${texture.file}`;
 if(!copied.has(file))fs.writeFileSync(path.join(out,file),bytes);
 copied.add(file);
 const tiling=texture.transform?.slice(0,2);
 return {file,tiling:tiling?.every(value=>value>0)?tiling:[1,1],gamma:bitmap.gamma};
}
const bindings=new Map(sourceMaterials.materials.map(material=>[material.meshMaterialIndex,material]));
const materials=source.materials.map((entry,i)=>{
 const shader=bindings.get(i);
 assert(shader&&shader.tagId===entry.sourceTagId&&!shader.bindingError&&shader.binding,
  `Unresolved Chief shader ${entry.name}`);
 const slots=new Map(shader.textures.map(texture=>[texture.name,texture]));
 const textureSlots=shader.textures.map(texture=>({name:texture.name,bitmapTagId:texture.bitmapTagId,
  resource:textureResource(texture),transform:texture.transform}));
 const slot=name=>textureSlots.find(row=>row.name===name)?.resource??null;
 const selfIllum=slot('self_illum_map');
 const category=name=>shader.binding.categories.find(row=>row.name===name)?.value;
 return {name:entry.name,sourceTagId:entry.sourceTagId,
  preload:!meshes.some(mesh=>mesh.groups.some(group=>group.material===i)),
  baseMap:slot('base_map')??slot('change_color_map'),normalMap:slot('bump_map'),
  nativeShader:{path:shader.tag,sourceMapHash:source.sourceMapHash,
   blend:category('blend_mode')==='alpha_blend'?3:0,
   ...(selfIllum?{selfIllum:{...selfIllum,transform:slots.get('self_illum_map').transform}}:{}),
   constants:Object.fromEntries(shader.binding.arguments.map(argument=>[argument.name,argument.value])),
   textureSlots}};
});
assert.equal(copied.size,12);
const body={schema:'halo3-campaign-chief/v1',sourceMapHash:source.sourceMapHash,sourceFile:source.sourceFile,
 tagIndex:source.tagIndex,tag:source.tag,bones:source.bones,
 markers:source.markers.map(marker=>({name:marker.name,instances:marker.instances.map(instance=>({
  bone:instance.boneIndex,position:instance.position,rotation:instance.rotation,
  regionIndex:instance.regionIndex,permutationIndex:instance.permutationIndex}))})),
 materials,meshes,armorGeometry:true,
 nativeModelBasis:{sourceMapHash:source.sourceMapHash,sourceSha256:null,
  meshes:meshes.map(mesh=>({tangents:mesh.tangents,binormals:mesh.binormals}))},
 source:{modelTagId:source.tagIndex,selectedPermutations:selections}};
assert(body.markers.some(marker=>marker.name==='right_hand'));
fs.writeFileSync(path.join(out,'chief-campaign-base.json'),JSON.stringify(body));
const maps={};
for(const scenario of scenarios){
 const geometry=read(`${scenario}-chief-meshes.json`);
 const shader=read(`materials-${scenario==='005_intro'?'intro':scenario}/materials.json`);
 const route=read(`${scenario}-routes.json`);
 assert.equal(geometry.sourceMapHash,route.mapHash);
 assert.equal(shader.sourceMapHash,route.mapHash);
 assert.equal(geometry.tag,source.tag);
 for(const key of ['bones','markers','regions','meshes'])
  assert.deepEqual(geometry[key],source[key],`${scenario} Chief ${key} differs`);
 assert.deepEqual(geometry.materials.map(m=>m.name),source.materials.map(m=>m.name));
 assert.equal(shader.materials.length,sourceMaterials.materials.length);
 for(let i=0;i<shader.materials.length;i++){
  const current=shader.materials[i],expected=sourceMaterials.materials[i];
  assert.equal(current.tag,expected.tag);
  assert.deepEqual(current.binding,expected.binding);
  assert.deepEqual(current.textures.map(t=>[t.name,t.bitmapTag,t.transform,t.unsupported]),
   expected.textures.map(t=>[t.name,t.bitmapTag,t.transform,t.unsupported]));
 }
 for(const bitmap of sourceMaterials.bitmaps){
  const actual=shader.bitmaps.find(entry=>entry.tag===bitmap.tag);
  assert.equal(actual?.sha256,bitmap.sha256,`${scenario} ${bitmap.tag} bitmap differs`);
 }
 const graph=route.graphs[0];
 assert.equal(graph.name,source.tag);
 assert.equal(graph.skeletonNodes,51);
 const animationRoutes={};
 for(const clip of graph.clips){
  assert.equal(clip.rawSha256,knownClips.get(clip.name),`${scenario} ${clip.name} clip differs`);
  assert.equal(clip.nodeCount,51);
  animationRoutes[clip.name]={animationIndex:clip.index,resourceSha256:clip.rawSha256};
 }
 maps[route.mapHash]={sourceMapHash:route.mapHash,sourceFile:geometry.sourceFile,
  body:'chief-campaign-base.json',sharedAssetSourceMapHash:source.sourceMapHash,
  modelTagId:geometry.tagIndex,graphTagId:graph.id,
  materialTagIds:geometry.materials.map(material=>material.sourceTagId),
  materialBitmapTagIds:shader.materials.map(material=>material.textures.map(texture=>texture.bitmapTagId)),
  animationRoutes};
}
assert.equal(Object.keys(maps).length,11);
fs.writeFileSync(path.join(out,'chief-campaign-model-index.json'),JSON.stringify({schema:'halo3-campaign-chief-model-index/v1',maps}));
console.log(`Campaign Chief: ${Object.keys(maps).length} maps, ${meshes.length} base meshes, ${copied.size} decoded bitmaps.`);
