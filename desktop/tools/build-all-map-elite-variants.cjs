'use strict';

// Publish the three film-observed multiplayer Elite armor families. All 27
// installed multiplayer maps have byte-identical render geometry and decoded
// shader/bitmap pixels; their tag identities stay map local in eliteRoutes.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const local=path.join(root,'desktop/tools/fixtures/elite-all-maps');
const output=path.join(root,'desktop/web/slice/assets');
const geometry=require(path.join(root,'desktop/tools/fixtures/elite-export/cyberdyne-mp-elite.json'));
const original=require(path.join(output,'elite-cyberdyne-variants.json'));
const iceboxVariants=require(path.join(output,'elite-icebox-variants.json'));
const profile=require(path.join(output,'armor-cyberdyne.json'));
const iceboxMaterials=require(path.join(root,'desktop/tools/fixtures/elite-variant-audit/icebox-materials/materials.json'));
const coverage=require(path.join(local,'coverage.json'));
const materialAudit=require(path.join(local,'variant-material-coverage.json'));
const existing=require(path.join(output,'armor-mesh-index.json'));
const canonicalHash='ec5a29b9427388e45ec6dbe6bd9239eb13c635342ebaacd991fd2320b06c80c6';
const familyNames=new Set(['mp_blades','mp_raptor','mp_scythe']);
const selectors=[[8,7,7,9,1,1,1,0],[8,8,8,5,1,1,1,0],[7,7,7,7,1,1,1,0]];
assert.equal(geometry.sourceMapHash,canonicalHash);
assert.equal(original.sourceMapHash,canonicalHash);
assert.equal(profile.sourceMapHash,canonicalHash);
assert.equal(coverage.rows.length,27);
assert.equal(materialAudit.rows.length,27);
assert.equal(existing.schema,'halo3-armor-mesh-index/v1');
assert.deepEqual([...iceboxMaterials.materials.filter(m=>[12,14].includes(m.meshMaterialIndex)).map(m=>m.meshMaterialIndex)].sort((a,b)=>a-b),[12,14]);
assert.equal(geometry.materials.length,original.materials.length);
for(const [i,material] of geometry.materials.entries()){
 assert.equal(original.materials[i].name,material.name);
 assert.equal(original.materials[i].sourceTagId,material.sourceTagId);
}
const selected=new Map();
for(const selectorsForPlayer of selectors)for(const [i,selector] of selectorsForPlayer.entries()){
 const choice=profile.characters[1].regions[i].permutations[selector];
 assert(choice,`Missing selector ${i}:${selector}`);
 for(const variant of choice.variants){
  if(!selected.has(variant.region))selected.set(variant.region,new Set());
  selected.get(variant.region).add(variant.permutation);
 }
}
const regions=geometry.regions.map(region=>({...region,permutations:region.permutations.filter(p=>p.name==='base'||selected.get(region.name)?.has(p.name))}));
const meshIds=new Set(regions.flatMap(region=>region.permutations.flatMap(p=>p.meshIds)));
const usedMaterials=new Set([...meshIds].flatMap(id=>geometry.meshes[id].groups.map(group=>group.material)));
const baseMaterials=new Set(geometry.regions.flatMap(region=>region.permutations.filter(p=>p.name==='base').flatMap(p=>p.meshIds))
 .flatMap(id=>geometry.meshes[id].groups.map(group=>group.material)));
assert.deepEqual([...usedMaterials].filter(i=>!baseMaterials.has(i)).sort((a,b)=>a-b),[12,13,14,18,21]);
for(const selectorsForPlayer of selectors){
 for(const [i,selector] of selectorsForPlayer.entries()){
  const choice=profile.characters[1].regions[i].permutations[selector];
  assert(choice,`Missing selector ${i}:${selector}`);
  for(const variant of choice.variants)assert(regions.find(r=>r.name===variant.region)?.permutations.some(p=>p.name===variant.permutation),
   `Missing variant ${variant.region}/${variant.permutation}`);
 }
}
const meshes=geometry.meshes.map((mesh,id)=>meshIds.has(id)?mesh:null);
const canonicalName='elite-mp-observed-variants.json';
const canonicalAudit=materialAudit.rows.find(row=>row.sourceMapHash===canonicalHash);
assert.equal(canonicalAudit?.status,'same');
const iceboxBitmapPath=new Map(iceboxMaterials.bitmaps.map(b=>[b.tagId,b.tag]));
const materials=original.materials.map((material,index)=>{
 if(![12,14].includes(index))return material;
 const extracted=iceboxVariants.materials[index];
 assert.equal(extracted.name,geometry.materials[index].name);
 assert(extracted.nativeShader?.textureSlots?.length);
 return {...extracted,sourceTagId:geometry.materials[index].sourceTagId,preload:true,
  nativeShader:{...extracted.nativeShader,sourceMapHash:canonicalHash,
   textureSlots:extracted.nativeShader.textureSlots.map(slot=>{
    const path=iceboxBitmapPath.get(slot.bitmapTagId),tagId=canonicalAudit.bitmapTagIds[path];
    assert(Number.isInteger(tagId),`Missing canonical bitmap ${path}`);
    return {...slot,bitmapTagId:tagId};
   })}};
});
assert.deepEqual(materials.flatMap((m,i)=>m.preload?[i]:[]),[12,13,14,18,21]);
const source={schema:'halo3-armor-meshes/v1',sourceMapHash:canonicalHash,sourceFile:geometry.sourceFile,
 characterModel:1,tag:geometry.tag,boneNames:geometry.boneNames,markers:geometry.markers,
 materials,regions,meshes,supportedSelectors:selectors,
 observedArmorFamilies:[...familyNames],sharedGeometryScope:'27-installed-multiplayer-maps'};
fs.writeFileSync(path.join(output,canonicalName),JSON.stringify(source));
const eliteMaps={},eliteRoutes={};
const bitmapIds=new Map();
for(const material of materials)for(const slot of material.nativeShader?.textureSlots??[])
 bitmapIds.set(slot.bitmapTagId,Object.entries(canonicalAudit.bitmapTagIds).find(([,id])=>id===slot.bitmapTagId)?.[0]);
assert([...bitmapIds.values()].every(Boolean));
for(const map of coverage.rows){
 const audit=materialAudit.rows.find(row=>row.sourceMapHash===map.sourceMapHash);
 assert(audit?.status==='same'&&audit.scenario===map.scenario&&map.geometryShared,`Unverified Elite variants on ${map.scenario}`);
 assert.equal(map.materialTagIds.length,geometry.materials.length);
 const bitmapTagIds={};
 for(const [canonicalId,tag] of bitmapIds){
  const localId=audit.bitmapTagIds[tag];
  assert(Number.isInteger(localId),`Missing ${map.scenario} bitmap tag ${tag}`);
  bitmapTagIds[canonicalId]=localId;
 }
 eliteMaps[map.sourceMapHash]=canonicalName;
 eliteRoutes[map.sourceMapHash]={sourceMapHash:map.sourceMapHash,sourceFile:`${map.scenario}.map`,
  sharedAssetSourceMapHash:canonicalHash,modelTagId:map.modelTagId,materialTagIds:map.materialTagIds,bitmapTagIds};
}
assert.equal(Object.keys(eliteMaps).length,27);
fs.writeFileSync(path.join(output,'armor-mesh-index.json'),JSON.stringify({...existing,eliteMaps,eliteRoutes}));
console.log(`Indexed ${Object.keys(eliteMaps).length} Elite maps with ${meshIds.size} shared source meshes, ${usedMaterials.size} materials, 3 observed armor families.`);
