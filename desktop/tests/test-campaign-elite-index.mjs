import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {resolveCampaignEliteMapSource} from '../web/slice/campaign-elite-map-source.js';
import {prepareEliteBodyPose} from '../web/slice/elite-body-pose.js';

const require=createRequire(import.meta.url);
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const assets=path.join(root,'desktop/web/slice/assets');
const index=require(path.join(assets,'elite-campaign-model-index.json'));
const body=require(path.join(assets,'elite-campaign-base.json'));
const poses=require(path.join(assets,'elite-campaign-poses.json'));
const archive=require('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
let registry;
try{registry=JSON.parse(archive.read('animated/map-weapons.json'));}finally{archive.close();}
assert.equal(index.schema,'halo3-campaign-elite-model-index/v1');
assert.equal(Object.keys(index.maps).length,11);
assert.equal(body.bones.length,55);
assert.equal(body.meshes.length,9);
assert.equal(body.materials.length,11);
assert.equal(Object.keys(poses.clips).length,14);
for(const material of body.materials)for(const slot of material.nativeShader.textureSlots??[]){
 if(slot.resource)assert(fs.existsSync(path.join(assets,slot.resource.file)),`Missing campaign Elite texture ${slot.resource.file}`);
}
for(const [hash,entry] of Object.entries(index.maps)){
 assert.match(hash,/^[a-f0-9]{64}$/);
 assert.equal(entry.sourceMapHash,hash);
 assert.equal(entry.sourceFile,`${registry.maps[hash]?.scenario}.map`);
 assert(/^\d{3}_/.test(registry.maps[hash].scenario));
 const resolved=resolveCampaignEliteMapSource(hash,entry,body,poses);
 assert.equal(resolved.body.sourceMapHash,hash);
 assert.equal(resolved.body.tagIndex,entry.modelTagId);
 assert.equal(resolved.poses.sourceMapHash,hash);
 assert.equal(resolved.poses.graphTagId,entry.graphTagId);
 assert(resolved.body.materials.every((material,i)=>material.sourceTagId===entry.materialTagIds[i]));
 for(const [key,clip] of Object.entries(resolved.poses.clips)){
  assert.equal(clip.animationIndex,entry.clipRoutes[key].animationIndex);
  assert.equal(clip.resourceSha256,entry.clipRoutes[key].resourceSha256);
  assert.equal(clip.sourceGraphTagId,entry.graphTagId);
 }
 const prepared=prepareEliteBodyPose(resolved.body,resolved.poses);
 assert(prepared.clips.idle&&prepared.clips.moveFront&&prepared.clips.airborneArc&&prepared.clips.landingDead);
 assert.equal(prepared.clips.turnLeft,undefined);
}
const [firstHash,first]=Object.entries(index.maps)[0];
assert.throws(()=>resolveCampaignEliteMapSource('0'.repeat(64),first,body,poses),/identity/);
assert.throws(()=>resolveCampaignEliteMapSource(firstHash,{...first,materialTagIds:[]},body,poses),/identities/);
assert.throws(()=>resolveCampaignEliteMapSource(firstHash,{...first,clipRoutes:{...first.clipRoutes,idle:{...first.clipRoutes.idle,resourceSha256:'0'.repeat(64)}}},body,poses),/clip route/);
console.log('Verified 11 campaign Elite model/material/pose routes and 14 source clips per map.');
