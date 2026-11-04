import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {compassInput,sampleCompass,AssaultRifleCompass} from '../web/slice/assault-rifle-compass.js';

const assets=new URL('../web/slice/assets/',import.meta.url);
const index=JSON.parse(fs.readFileSync(new URL('assault-rifle-compass.json',assets)));
assert.equal(index.frames.length,8);
assert.equal(Object.keys(index.maps).length,38);
for(const frame of index.frames)assert.equal(crypto.createHash('sha256').update(fs.readFileSync(new URL(frame.file,assets))).digest('hex'),frame.sha256);
const profiles=Object.values(index.maps),profile=profiles.find(p=>p.north===0);
assert.equal(compassInput([0,1,0],0),1);
assert.equal(compassInput([1,0,0],0),.25);
assert.equal(compassInput([0,-1,0],0),.5);
assert.equal(compassInput([-1,0,0],0),.75);
assert.equal(compassInput([0,0,1],0),0);
assert.equal(compassInput([0,0,-1],0),0);
assert.equal(compassInput([0,0,0],0),null);
assert.equal(compassInput([NaN,1,0],0),null);
// Native compiled frame mapping is 9 -> 0, followed by fmod and floor.
assert.deepEqual([[0,1,0],[1,0,0],[0,-1,0],[-1,0,0],[0,0,1]].map(d=>sampleCompass(d,profile).frame),[0,6,4,2,1]);
const directions=Array.from({length:128},(_,i)=>[Math.sin(i*Math.PI/64),Math.cos(i*Math.PI/64),0]);
assert.equal(new Set(directions.map(d=>sampleCompass(d,profile).frame)).size,8);
for(const p of profiles){
 for(const d of directions){const sample=sampleCompass(d,p);assert(sample.frame>=0&&sample.frame<8);}
 assert(sampleCompass([Math.sin(p.north+.4),Math.cos(p.north+.4),0],p).frame===sampleCompass([Math.sin(.4),Math.cos(.4),0],profile).frame);
}
// Real material contract: frame changes replace only the sampler, and keep
// per-rig materials independent while sharing the eight immutable bitmaps.
class Color{constructor(...rgb){this.rgb=rgb;}multiplyScalar(n){this.rgb=this.rgb.map(v=>v*n);return this;}}
class Material{constructor(options){Object.assign(this,options);this.userData={};this.version=0;}}
const T={Color,MeshBasicMaterial:Material,CustomBlending:5,OneFactor:201,DoubleSide:2,SRGBColorSpace:'srgb'};
const controller=new AssaultRifleCompass(T,file=>({file,flipY:false}),index,Object.keys(index.maps).find(k=>index.maps[k]===profile));
const data={tag:'objects\\weapons\\rifle\\assault_rifle\\fp_assault_rifle\\fp_assault_rifle',materials:[{name:'compass'}]};
let disposed=0;
const rig=()=>{const r={data,materials:[{dispose(){disposed++;}}]};controller.attach(data,r.materials);return r;};
const a=rig(),b=rig(),mat=a.materials[0];assert.equal(disposed,2);
assert.equal(mat.premultipliedAlpha,true);assert.equal(mat.depthWrite,false);assert.equal(mat.blendSrc,T.OneFactor);assert.equal(mat.blendDst,T.OneFactor);
for(const d of directions){const first=controller.update(a,d);controller.update(a,[0,-1,0]);assert.deepEqual(controller.update(a,d),first);assert.equal(mat.map,controller.frames[first.frame]);}
assert.equal(mat.version,0);assert.equal(b.materials[0].map,controller.frames[0]);
assert.equal(controller.update({data:{tag:'another-weapon'},materials:[]},[1,0,0]),null);
console.log('Assault rifle compass: eight verified images, 38 map headings, native frame mapping, seek determinism and stable material samplers passed.');
