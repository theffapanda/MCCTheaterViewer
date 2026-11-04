import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {resolveRecordedAppearance,tintArmor} from '../web/slice/armor.js';
import * as T from '../web/slice/three.module.js';
// Native output layout at 18000D05C is four float3 colours. Team lookup
// 18000CFC8 is written to +0 and +0xC; player palette zero goes to +0x24.
const profile={schema:'halo3-armor-customization/v1',sourceMapHash:'fixture',characters:{0:{regions:Array.from({length:8},(_,i)=>({name:String(i),permutations:[{name:'default'}]}))}},playerColors:[[.9,.8,.7],[.1,.2,.3],[.4,.5,.6],[.7,.6,.5]],teamColors:[[.8,.1,.1],[.1,.2,.9]]};
const appearance={key:[0,0],model:0,armor:Array(16).fill(0),channels:[1,2,3]},track={team:0,appearance:[appearance]};
let result=resolveRecordedAppearance(track,100,Infinity,profile);
assert.deepEqual(result.colors,[profile.teamColors[0],profile.teamColors[0],profile.playerColors[3]]);
assert.deepEqual(result.quaternaryColor,profile.playerColors[0]);
assert.equal(result.status,'mapped-customization');
for(const team of [null,-1,99]){result=resolveRecordedAppearance({...track,team},100,Infinity,profile);assert.deepEqual(result.colors,[profile.playerColors[1],profile.playerColors[2],profile.playerColors[3]]);}
const material=new T.MeshStandardMaterial(),rig={root:{userData:{}},data:{materials:[{name:'mp_masterchief'}]},materials:[material]};
tintArmor(rig,track,100,Infinity,profile);assert.deepEqual(rig.root.userData.nativeChangeColors,[profile.teamColors[0],profile.teamColors[0],profile.playerColors[3],profile.playerColors[0]]);
track.team=1;tintArmor(rig,track,100,Infinity,profile);assert.deepEqual(rig.root.userData.nativeChangeColors.slice(0,2),[profile.teamColors[1],profile.teamColors[1]]);
track.team=null;tintArmor(rig,track,100,Infinity,profile);assert.deepEqual(rig.root.userData.nativeChangeColors.slice(0,3),profile.playerColors.slice(1));
// Optional version-pinned evidence check against the installed, unmodified DLL.
if(process.argv[2]){
 const b=fs.readFileSync(process.argv[2]);assert.equal(crypto.createHash('sha256').update(b).digest('hex'),'b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63');
 const pe=b.readUInt32LE(0x3c),sections=pe+24+b.readUInt16LE(pe+20);
 const at=rva=>{for(let i=0;i<b.readUInt16LE(pe+6);i++){const p=sections+i*40,va=b.readUInt32LE(p+12);if(rva>=va&&rva<va+b.readUInt32LE(p+16))return b.readUInt32LE(p+20)+rva-va;}throw Error('RVA outside image');};
 for(const [rva,hex]of [[0xd1bd,'83fdff7439'],[0xd1d7,'f2410f1103'],[0xd1f1,'f2410f11430c'],[0xd1b3,'f2410f114324']]){
  assert.equal(b.subarray(at(rva),at(rva)+hex.length/2).toString('hex'),hex,'native colour store '+rva.toString(16));
 }
}
console.log('Native player colours: both team channels, FFA selectors, fourth palette entry, live team changes and optional DLL evidence pass');
