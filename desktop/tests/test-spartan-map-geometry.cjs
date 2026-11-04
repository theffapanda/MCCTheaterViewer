'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const audit=path.join(root,'desktop/tools/fixtures/spartan-all-maps');
const files=fs.readdirSync(audit).filter(name=>name.endsWith('-mp-base-meshes.json'));
assert.equal(files.length,27);
const read=name=>JSON.parse(fs.readFileSync(path.join(audit,name)));
const reference=read('construct-mp-base-meshes.json');
const selected=source=>source.regions.map(region=>{
 const permutation=region.permutations.find(item=>item.name==='base');
 return permutation?.meshIds?.length?{name:region.name,meshes:permutation.meshIds.map(id=>source.meshes[id])}:null;
}).filter(Boolean);
const referenceSelection=selected(reference);
const {openArchive}=require('../tools/asset-archive.cjs');
const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
let viewerBody,registry;
try{
 viewerBody=JSON.parse(archive.read('slice/assets/7079.json'));
 registry=JSON.parse(archive.read('animated/map-weapons.json'));
}finally{archive.close();}
assert.equal(viewerBody.tag,reference.tag);
assert.equal(viewerBody.tagIndex,reference.tagIndex);
assert.equal(viewerBody.meshes.length,7);
for(const group of referenceSelection)for(const mesh of group.meshes){
 const asset=viewerBody.meshes.find(candidate=>candidate.region===group.name&&candidate.vertexCount===mesh.vertexCount);
 assert(asset,`Packaged source mesh missing: ${group.name}`);
 for(const key of ['positions','normals','uvs','joints','weights','indices'])
  assert.deepEqual(asset[key],mesh[key],`Packaged ${group.name} ${key} differs`);
 assert.deepEqual(asset.groups.map(row=>({start:row.start,count:row.count,
  material:viewerBody.materials[row.material]?.name})),
  mesh.groups.map(row=>({start:row.start,count:row.count,
   material:reference.materials[row.material]?.name})),`Packaged ${group.name} material differs`);
}
const hashes=new Set();
for(const file of files){
 const current=read(file);
 assert.equal(current.tag,reference.tag);
 assert(registry.maps[current.sourceMapHash],`Unknown installed map: ${file}`);
 assert.equal(current.bones.length,51);
 assert.deepEqual(current.bones,reference.bones,`${file} bones differ`);
 assert.deepEqual(current.markers,reference.markers,`${file} markers differ`);
 assert.deepEqual(current.regions,reference.regions,`${file} regions differ`);
 assert.deepEqual(selected(current),referenceSelection,`${file} base meshes differ`);
 assert.deepEqual(current.materials.map(m=>m.name),reference.materials.map(m=>m.name));
 hashes.add(current.sourceMapHash);
}
assert.equal(hashes.size,27);
console.log('Verified identical base Spartan geometry on 27 multiplayer maps and packaged Construct source parity.');
