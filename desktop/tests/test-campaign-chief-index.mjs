import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {resolveCampaignChiefMapSource} from '../web/slice/campaign-chief-map-source.js';

const require=createRequire(import.meta.url);
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const assets=path.join(root,'desktop/web/slice/assets');
const index=require(path.join(assets,'chief-campaign-model-index.json'));
const base=require(path.join(assets,'chief-campaign-base.json'));
const archive=require('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
let multiplayerBody;
try{multiplayerBody=JSON.parse(archive.read('slice/assets/7079.json'));}finally{archive.close();}
assert.equal(multiplayerBody.bones.length,base.bones.length);
for(let i=0;i<base.bones.length;i++){
 assert.equal(base.bones[i].name,multiplayerBody.bones[i].name);
 assert.equal(base.bones[i].parent,multiplayerBody.bones[i].parent);
 for(const key of ['position','rotation'])
  assert(base.bones[i][key].every((value,j)=>Math.abs(value-multiplayerBody.bones[i][key][j])<1e-6));
}
assert.equal(index.schema,'halo3-campaign-chief-model-index/v1');
assert.equal(Object.keys(index.maps).length,11);
const names=new Set();
for(const [hash,entry] of Object.entries(index.maps)){
 assert.match(hash,/^[a-f0-9]{64}$/);
 assert.match(entry.sourceFile,/^\d{3}_.*\.map$/);
 names.add(entry.sourceFile);
 const mapped=resolveCampaignChiefMapSource(hash,entry,base);
 assert.equal(mapped.body.sourceMapHash,hash);
 assert.equal(mapped.body.tagIndex,entry.modelTagId);
 assert.equal(mapped.graphTagId,entry.graphTagId);
 assert.equal(mapped.body.meshes.length,6);
 assert.equal(mapped.body.bones.length,51);
 assert(mapped.body.materials.every((material,i)=>material.sourceTagId===entry.materialTagIds[i]));
 for(const material of mapped.body.materials){
  assert.equal(material.nativeShader.sourceMapHash,hash);
  for(const slot of material.nativeShader.textureSlots)
   if(slot.resource)assert(fs.existsSync(path.join(assets,slot.resource.file)));
 }
 assert(Object.keys(mapped.animationRoutes).length>=23);
}
assert.equal(names.size,11);
const [hash,entry]=Object.entries(index.maps)[0];
assert.throws(()=>resolveCampaignChiefMapSource('0'.repeat(64),entry,base),/identity/);
assert.throws(()=>resolveCampaignChiefMapSource(hash,{...entry,materialTagIds:[]},base),/tag identities/);
assert.throws(()=>resolveCampaignChiefMapSource(hash,{...entry,materialBitmapTagIds:[]},base),/tag identities/);
console.log('Verified 11 campaign Chief map routes, 6 source meshes, and bitmap/animation identities.');
