import assert from 'node:assert/strict';
import * as T from '../web/slice/three.module.js';
import {updateDecalGeometry} from '../web/slice/native-decals.js';
// The old full rebuild is the oracle. Compare every submitted float and bound
// through fades, additions, removals, reverse seeks and same-key re-creations.
const names=[['position',3],['uv',2],['decalFade',1],['decalCenter',3],['decalLight',3],['decalTile',4],['decalFadeRange',2]];
let seed=719;const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
const decal=key=>{const n=3*(1+Math.floor(random()*70));return {key,positions:Float32Array.from({length:n*3},()=>random()*20-10),uvs:Float32Array.from({length:n*2},random),center:[random(),random(),random()],light:[random(),random(),random()],atlas:{tile:[random(),random(),random(),random()],fadeRange:[10,20]}};};
const pool=Array.from({length:31},(_,i)=>decal(String(i)));let cases=0,retained=0;
for(const atlas of [false,true]){
 const geometry=new T.BufferGeometry();let previous=null;
 for(let i=0;i<300;i++){
  const topology=Math.floor(i/6),start=topology%11,length=1+topology%20;
  let ds=pool.slice(start,start+length);if(topology%3===1)ds.reverse();if(i%47===0)ds=ds.map(d=>decal(d.key));
  const list=ds.map(d=>[d,random()]),attributes=atlas?names:names.slice(0,5),versions=Object.fromEntries(attributes.map(([name])=>[name,geometry.getAttribute(name)?.version]));
  updateDecalGeometry(geometry,list,atlas);
  const count=ds.reduce((n,d)=>n+d.positions.length/3,0),out=attributes.map(([,size])=>new Float32Array(count*size));let at=0;
  for(const [d,fade]of list){const n=d.positions.length/3;out[0].set(d.positions,at*3);out[1].set(d.uvs,at*2);out[2].fill(fade,at,at+n);for(let k=0;k<n;k++){out[3].set(d.center,(at+k)*3);out[4].set(d.light,(at+k)*3);if(atlas){out[5].set(d.atlas.tile,(at+k)*4);out[6].set(d.atlas.fadeRange,(at+k)*2);}}at+=n;}
  assert.equal(geometry.drawRange.count,count);
  for(let j=0;j<attributes.length;j++)assert.deepEqual(geometry.getAttribute(attributes[j][0]).array.slice(0,out[j].length),out[j]);
  const box=new T.Box3().setFromBufferAttribute(new T.BufferAttribute(out[0],3)),sphere=box.getBoundingSphere(new T.Sphere());assert.deepEqual(geometry.userData.effectBox,box);assert.deepEqual(geometry.userData.effectSphere,sphere);
  if(previous&&ds.length===previous.length&&ds.every((d,j)=>d===previous[j])){for(const [name]of attributes)assert.equal(geometry.getAttribute(name).version,versions[name]+(name==='decalFade'?1:0),name+' upload');retained++;}
  previous=ds;cases++;
 }
 geometry.dispose();
}
assert.ok(retained>400);console.log(JSON.stringify({passed:true,cases,fadeOnlyUpdates:retained}));
