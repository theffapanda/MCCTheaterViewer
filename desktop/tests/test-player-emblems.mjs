import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {resolveEmblem,installPlayerEmblem,updatePlayerEmblem,emblemFragment,emblemVisible,MCC_EMBLEM_FLAGS} from '../web/slice/player-emblems.js';
// The Three distribution lives in the packaged archive in a source checkout.
import {openArchive} from '../tools/asset-archive.cjs';
const zip=openArchive(fileURLToPath(new URL('../generated/assets.zip',import.meta.url)));
let T;
const staging=new URL('../../.local-smoke/emblem-tests/',import.meta.url);fs.mkdirSync(staging,{recursive:true});
try {
 for(const name of ['three.module.js','three.core.js'])fs.writeFileSync(new URL(name,staging),zip.read('slice/'+name));
 T=await import(new URL('three.module.js',staging));
}finally{zip.close();}
const atlas={count:80,width:128,height:128,columns:8,rows:10,file:'emblems-test.png'};
const track={playerId:'2caa140900000900',team:1,appearance:[{key:[10,2],fields:[27,40,0,0,1,2]},{key:[20,3],fields:[79,46,7,2,1,0]}]};
const hostTarget=new Uint8Array(128*128*4).fill(7);
const record={status:'mcc-record',xuid:'000900000914AA2C',report:'mpcarnagereport1_3528_0_0.xml',reportModifiedUtc:'2026-10-26T23:24:58Z',record:{colors:[1,2,3]},hostTarget,externColors:[[.5,0,0],[0,.5,0],[0,0,.5]]};
const withRecord=new Map([[track.playerId,record]]),without=new Map([[track.playerId,{status:'mcc-no-record',reason:'no-carnage-report-record'}]]);

// No record: halo3's bitmap with the recorded fg/bg, colours 0, fixed flags.
assert.equal(resolveEmblem(track,10,1,atlas,without).status,'emblem-appearance-unavailable');
const none=resolveEmblem(track,10,2,atlas,without);
assert.deepEqual([none.status,none.foreground,none.background,none.reason],['mcc-host-no-record',27,40,'no-carnage-report-record']);
assert.deepEqual(none.colors,[[0,0,0],[0,0,0],[0,0,0]]);
assert.equal(resolveEmblem(track,10,2,atlas,null).reason,'mcc-host-data-unavailable');
for(const fields of [[80,0,0,0,1,2],[0,80,0,0,1,2],[0,0,0,0,NaN,2]])
 assert.ok(!emblemVisible(resolveEmblem({appearance:[{key:[0,0],fields}]},0,0,atlas,null).status));
// Record: host texture and host colours for every recorded appearance.
assert.equal(resolveEmblem(track,20,3,atlas,withRecord).status,'mcc-host-record');
assert.equal(resolveEmblem(track,10,1,atlas,withRecord).status,'mcc-host-record','the host record does not depend on recorded appearance');

const materials=['mc_emblem','elite_emblem'].map(name=>{const m=new T.MeshStandardMaterial();assert(installPlayerEmblem(m,{name},T,atlas,new T.Texture()));return m;});
const rig={materials,root:{userData:{}}};
updatePlayerEmblem(rig,track,10,2,atlas,without);
for(const m of materials){
 assert(m.visible&&m.transparent&&!m.depthWrite);
 const u=m.userData.playerEmblem.uniforms;
 assert.deepEqual(u.emblemFlags.value.toArray(),MCC_EMBLEM_FLAGS);assert.deepEqual(MCC_EMBLEM_FLAGS,[1,0,0]);
 assert.equal(u.emblemHostEnabled.value,0);assert.deepEqual(u.emblemIndices.value.toArray(),[27,40]);
 assert.deepEqual(u.emblemColors.value.map(c=>c.toArray()),[[0,0,0],[0,0,0],[0,0,0]]);
 const shader={uniforms:{},vertexShader:T.ShaderLib.standard.vertexShader,fragmentShader:T.ShaderLib.standard.fragmentShader};
 m.onBeforeCompile(shader,{});assert(shader.fragmentShader.includes(emblemFragment));assert(shader.vertexShader.includes('emblemUv=uv;'));
}
assert.equal(rig.root.userData.emblemSource.reason,'no-carnage-report-record');
updatePlayerEmblem(rig,track,20,3,atlas,withRecord);
for(const m of materials){
 const u=m.userData.playerEmblem.uniforms,t=u.emblemHost.value;
 assert.equal(u.emblemHostEnabled.value,1);assert.ok(t?.isDataTexture);assert.equal(t.image.data,hostTarget);
 assert.deepEqual([t.image.width,t.image.height,t.flipY,t.generateMipmaps,t.minFilter,t.magFilter],[128,128,false,false,T.LinearFilter,T.LinearFilter]);
 assert.deepEqual(u.emblemColors.value.map(c=>c.toArray()),record.externColors);assert.deepEqual(u.emblemFlags.value.toArray(),[1,0,0]);
}
assert.equal(materials[0].userData.playerEmblem.uniforms.emblemHost.value,materials[1].userData.playerEmblem.uniforms.emblemHost.value,'one host texture per player');
assert.equal(rig.root.userData.emblemSource.report,record.report);
updatePlayerEmblem(rig,track,10,2,atlas,without);
assert.equal(materials[0].userData.playerEmblem.uniforms.emblemHostEnabled.value,0,'switching back restores the bitmap path');
updatePlayerEmblem(rig,track,9,0,atlas,without);assert(materials.every(m=>!m.visible));
assert(!installPlayerEmblem(new T.MeshStandardMaterial(),{name:'visor'},T,atlas,new T.Texture()));
const source=fs.readFileSync(new URL('../web/slice/native-object-lighting.js',import.meta.url),'utf8');
assert(source.includes("albedo==='emblem_change_color'&&!!material.userData.playerEmblem"));
const assets=new URL('../web/slice/assets/',import.meta.url);
const index=JSON.parse(fs.readFileSync(new URL('emblems-index.json',assets)));
const armor=JSON.parse(fs.readFileSync(new URL('armor-mesh-index.json',assets)));
for(const hash of Object.keys(armor.maps))assert(index.entries[hash],`Emblems missing for armor map ${hash}`);
for(const [hash,entry] of Object.entries(index.entries)){
 assert.match(hash,/^[a-f0-9]{64}$/);assert.equal(entry.count,80);
 assert.equal(createHash('sha256').update(fs.readFileSync(new URL(entry.file,assets))).digest('hex'),entry.sha256);
}
console.log('PASS: MCC host record and no-record paths, fixed flags, host texture binding, both rigs, shader composition and backward seeking');
