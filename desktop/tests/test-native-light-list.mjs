#!/usr/bin/env node
// Workstream C: MCC LightingQuality light budget (halo3.dll 1800D862C) and the native
// light-list input seam of slice/native-dynamic-lights.js (mcc-native-light-list/v1).
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{openArchive}=require('../tools/asset-archive.cjs');
const root=path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1')),'..');
const web=path.join(root,'web'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'c-light-list-'));
const archive=openArchive(path.join(root,'generated','assets.zip'));
try{for(const n of ['slice/native-dynamic-lights.js','slice/native-particle-functions.js','slice/shared-firing-inputs.js','slice/native-object-functions.js']){const loose=path.join(web,n),out=path.join(dir,n);fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,fs.existsSync(loose)?fs.readFileSync(loose):archive.read(n));}}
finally{archive.close();}
const L=await import(pathToFileURL(path.join(dir,'slice','native-dynamic-lights.js')).href);
const f=Math.fround;

// 1800D862C light counts.
assert.deepEqual(L.mccLightBudget(6,{available:true,lightingQuality:1}),{budget:6,quality:1});
assert.deepEqual(L.mccLightBudget(6,{available:true,lightingQuality:0}),{budget:3,quality:0});
assert.deepEqual(L.mccLightBudget(5,{available:true,lightingQuality:0}),{budget:2,quality:0},'trunc(5 * 0.5)');
assert.deepEqual(L.mccLightBudget(6,{available:true,lightingQuality:2}),{budget:18,quality:2});
assert.deepEqual(L.mccLightBudget(600,{available:true,lightingQuality:2}),{budget:1000,quality:2},'clamped to 1000');
assert.deepEqual(L.mccLightBudget(6,{available:false}),{budget:6,quality:null});
assert.deepEqual(L.mccLightBudget(undefined,{available:true,lightingQuality:1}),{budget:null,quality:null});

// Native light list: definition defaults, CPU-path lights counted, frustum lights need a radius.
const lights=new Map([
 [10,{tag:'sphere',data:{Flags:{value:0},Type:{value:0},MaximumDistance:4,DistanceDiffusion:.25,FrustumFieldOfView:0,AngularSmoothness:0,NearPriority:{value:2},FarPriority:{value:3},TransitionDistance:{value:1}}}],
 [11,{tag:'spot',data:{Flags:{value:0},Type:{value:1},MaximumDistance:8,DistanceDiffusion:.5,FrustumFieldOfView:1,AngularSmoothness:2,NearPriority:{value:0},FarPriority:{value:0},TransitionDistance:{value:0}}}],
 [12,{tag:'cpu',data:{Flags:{value:67},Type:{value:1},MaximumDistance:8,DistanceDiffusion:.5}}]]);
const list={schema:L.NATIVE_LIGHT_LIST_SCHEMA,lights:[
 {source:'a',definitionTagId:10,position:[1,0,0],forward:[1,0,0],color:[2,1,.5]},
 {source:'b',definitionTagId:11,position:[0,2,0],forward:[0,1,0],color:[1,1,1]},
 {source:'c',definitionTagId:11,position:[0,2,0],forward:[0,1,0],color:[1,1,1],radius:6},
 {source:'d',definitionTagId:12,position:[0,0,0],forward:[1,0,0],color:[1,1,1]},
 {source:'e',definitionTagId:10,position:[0,0],forward:[1,0,0],color:[1,1,1]}]};
const built=L.nativeLightCandidates(list,lights);
assert.deepEqual(built.candidates.map(c=>c.source),['a','c']);assert.equal(built.cpu,1);
assert.deepEqual([...built.issues].sort(),['frustum-light-bounding-sphere','native-light-transform-or-color-missing']);
assert.deepEqual([built.candidates[0].radius,built.candidates[0].maximumDistance,built.candidates[0].diffusion,built.candidates[0].fieldOfView,built.candidates[0].smoothness,built.candidates[0].near,built.candidates[0].far,built.candidates[0].transition],[4,4,.25,.5,1,2,3,1],'sphere light: definition defaults (14090D8E0)');

// The seam replaces the reconstructed weapon lights and uses the MCC-scaled budget.
const dl=new L.NativeDynamicLights();
dl.update({queries:{lights,objectsById:new Map()},throttle:{maxGpuDynamicLights:6},clock:100,eye:[0,0,0],viewScale:1,nativeLights:list,mccSettings:{available:true,lightingQuality:0},weapons:[{trackId:1}]});
assert.equal(dl.status.state,'ready');assert.equal(dl.status.source,'native-light-list');assert.equal(dl.status.budget,3);assert.equal(dl.status.lightingQuality,0);
assert.equal(dl.count,2);assert.ok(dl.status.unresolved.some(u=>/cpu-light-pass \(1 CPU-path light/.test(u)));
assert.ok(!dl.status.unresolved.some(u=>/object-attachment-lights-need/.test(u)),'a native list covers object and effect lights');
assert.equal(dl.data[0],1,'first packed light position x');
// Without a list: reconstructed path reports what it cannot build.
const empty=new L.NativeDynamicLights();
empty.update({queries:{lights,objectsById:new Map()},throttle:{maxGpuDynamicLights:6},clock:100,eye:[0,0,0],viewScale:1,mccSettings:{available:true,lightingQuality:1},weapons:[],shots:[],tracks:[]});
assert.equal(empty.status.source,'reconstructed-weapon-lights');assert.equal(empty.status.budget,6);
assert.ok(empty.status.unresolved.some(u=>/object-attachment-lights-need-native-light-list/.test(u)));
assert.ok(!empty.status.unresolved.includes('mcc-graphics-light-budget-byte-182d3a24a'),'the budget byte is the host LightingQuality setting');
console.log('Native light list: 1800D862C LightingQuality budget, mcc-native-light-list/v1 seam (definition defaults, CPU-path count, frustum radius), reconstructed fallback passed.');
