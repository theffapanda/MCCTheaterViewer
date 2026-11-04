import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {resolveEliteMapSource} from '../web/slice/elite-map-source.js';
import {prepareEliteBodyPose} from '../web/slice/elite-body-pose.js';

const require=createRequire(import.meta.url);
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const assets=path.join(root,'desktop/web/slice/assets');
const index=require(path.join(assets,'elite-model-index.json'));
const customizationIndex=require(path.join(assets,'armor-customization-index.json'));
const customizationReference=require(path.join(assets,'armor-icebox.json'));
const archive=require('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
let registry;
try{registry=JSON.parse(archive.read('animated/map-weapons.json'));}finally{archive.close();}
assert.equal(index.schema,'halo3-elite-model-index/v2');
assert.equal(Object.keys(index.maps).length,27);
assert.equal(Object.keys(customizationIndex.maps).length,27);
const file=name=>require(path.join(assets,name));
for(const [hash,entry] of Object.entries(index.maps)){
 assert.match(hash,/^[a-f0-9]{64}$/);
 assert.equal(entry.sourceMapHash,hash);
 assert(registry.maps[hash],`No packaged map identity for ${entry.sourceFile}`);
 assert([`${registry.maps[hash].scenario}.map`,`${registry.maps[hash].scenario.replace(/^REMOVED_/, '')}.map`].includes(entry.sourceFile));
 const {body,poses}=resolveEliteMapSource(hash,entry,file(entry.body),file(entry.poses));
 assert.equal(body.sourceMapHash,hash);
 assert.equal(poses.sourceMapHash,hash);
 assert.equal(body.tagIndex,entry.modelTagId);
 assert.equal(poses.graphTagId,entry.graphTagId);
 assert.equal(body.materials.length,53);
 assert(body.materials.every((material,i)=>material.sourceTagId===entry.materialTagIds[i]));
 assert.equal(body.bones.length,55);
 assert.equal(Object.keys(poses.clips).length,16);
 for(const [key,clip] of Object.entries(poses.clips)){
  const route=entry.clipRoutes[key];
  assert.equal(clip.animationIndex,route.animationIndex);
  assert.equal(clip.sourceGraphTagId,route.sourceGraphTagId);
  assert.equal(clip.resourceGroupIndex,route.resourceGroupIndex);
  assert.equal(clip.resourceGroupMemberIndex,route.resourceGroupMemberIndex);
 }
 const profile=file(customizationIndex.maps[hash]);
 assert.equal(profile.sourceMapHash,hash);
 assert.deepEqual(profile.characters,customizationReference.characters);
 assert.deepEqual(profile.playerColors,customizationReference.playerColors);
 assert.deepEqual(profile.teamColors,customizationReference.teamColors);
}
for(const scenario of ['armory.map','guardian.map','riverworld.map','s3d_turf.map','cyberdyne.map']){
 const [hash,entry]=Object.entries(index.maps).find(([,row])=>row.sourceFile===scenario);
 const {body,poses}=resolveEliteMapSource(hash,entry,file(entry.body),file(entry.poses));
 const prepared=prepareEliteBodyPose(body,poses);
 assert(prepared.clips.idle);
 assert(prepared.clips.moveFront);
 assert(prepared.clips.airborneArc&&prepared.clips.landingDead);
}
const [firstHash,first]=Object.entries(index.maps).find(([,entry])=>entry.sharedAssetSourceMapHash);
assert.throws(()=>resolveEliteMapSource('0'.repeat(64),first,file(first.body),file(first.poses)),/identity/);
assert.throws(()=>resolveEliteMapSource(firstHash,{...first,materialTagIds:[]},file(first.body),file(first.poses)),/tag identities/);
console.log(`Verified ${Object.keys(index.maps).length} multiplayer Elite map routes, customization profiles and five source pose bindings.`);
