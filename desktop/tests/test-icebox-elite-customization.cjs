'use strict';

// Usage: node desktop/tests/test-icebox-elite-customization.cjs PINNED_ICEBOX_FILM.mov
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const vm = require('node:vm');
const {openArchive} = require('../tools/asset-archive.cjs');

const root = path.resolve(__dirname, '../..');
const assetDir = path.join(root, 'desktop/web/slice/assets');
const mapHash = '92d261eba365fab4ecb8e226b86fecb60d76858d6c23a539bc597990fb9ed1a7';
const filmHash = 'b7b57c46333688c2d813ace14e6e5d3d7e8ad76143abc77036ef31ccc421661c';
const filmPath = process.argv[2];
if (!filmPath) throw Error('Provide the pinned Icebox Halo 3 film');
const bytes = fs.readFileSync(filmPath);
assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), filmHash);
const index = name => require(path.join(assetDir, name));
assert.equal(index('elite-model-index.json').maps[mapHash].body, 'elite-icebox-base.json');
assert.equal(index('armor-mesh-index.json').eliteMaps[mapHash], 'elite-mp-observed-variants.json');
assert(index('armor-mesh-index.json').eliteRoutes[mapHash], 'Icebox shared Elite variant route missing');
assert.equal(index('armor-customization-index.json').maps[mapHash], 'armor-icebox.json');
const base = index('elite-icebox-base.json');
const poses = index('elite-icebox-poses.json');
// Keep the original Icebox extraction as a pose/selection regression fixture.
// The runtime's shared 27-map variant route is checked separately.
const variants = index('elite-icebox-variants.json');
const profile = index('armor-icebox.json');
const materials = require(path.join(root, 'desktop/tools/fixtures/elite-variant-audit/icebox-materials/materials.json'));
for (const source of [base,poses,variants,profile,materials]) assert.equal(source.sourceMapHash,mapHash);
assert.equal(base.tagIndex,9754);
assert.equal(base.bones.length,55);
assert.equal(base.meshes.length,12);
assert.equal(variants.meshes.filter(Boolean).length,16);
assert.deepEqual(variants.supportedSelectors,[[7,7,7,7,1,1,1,0]]);
assert.equal(poses.graphTagId,9908);
for (const bitmap of materials.bitmaps) {
  const file=path.join(assetDir,'elite-icebox-'+bitmap.file);
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),bitmap.sha256);
}

const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
let worker;
try { worker=archive.read('decoder-worker.js').toString('utf8'); }
finally { archive.close(); }
const context={self:{},TextEncoder,TextDecoder,atob};
vm.runInNewContext(worker+'\n;globalThis.__test={requireModule,BrowserBuffer};',context,{timeout:30000});
const {requireModule,BrowserBuffer}=context.__test;
const {frameRecords}=requireModule('tools/profile-theater-records.cjs');
const {decode}=requireModule('tools/halo3-film-decoder.cjs');
const {decodeQueueItem}=requireModule('tools/halo3-queue-decoder.cjs');
let observed=null;
for(const frame of frameRecords(BrowserBuffer.from(bytes))){
 if(frame.type!==0)continue;
 const record=decode(frame.payload);
 for(const queue of record.queues)for(const item of queue.items){
  if(item.type!==9)continue;
  const update=decodeQueueItem(item);
  if(update.playerSlot===4&&update.appearance?.model===1)
   observed={...update.appearance,key:[record.clock,record.update]};
 }
}
assert(observed,'shuba28 Elite appearance missing from pinned film');
assert.deepEqual(Array.from(observed.armor.slice(8)),[7,7,7,7,1,1,1,0]);

(async()=>{
 const {resolveRecordedAppearance,tintArmor,installEliteAlbedo}=await import(pathToFileURL(path.join(root,'desktop/web/slice/armor.js')).href);
 const {prepareEliteArmorBase,selectArmorMeshes,buildArmorModelData}=await import(pathToFileURL(path.join(root,'desktop/web/slice/armor-mesh-selection.js')).href);
 const {prepareEliteBodyPose,applyEliteReferencePose,applyEliteAnimatedPose,recordedEliteGaitCycles}=await import(pathToFileURL(path.join(root,'desktop/web/slice/elite-body-pose.js')).href);
 const track={team:null,appearance:[observed]};
 const resolved=resolveRecordedAppearance(track,Infinity,Infinity,profile);
 assert.equal(resolved.status,'mapped-customization');
 const prepared=prepareEliteArmorBase(base,variants);
 const sourcePose=prepareEliteBodyPose(prepared,poses);
 assert.equal(sourcePose.values.length,59*55*8);
 assert.equal(sourcePose.deathValues.length,55*8);
 assert.deepEqual(sourcePose.deathClip,{name:'combat:landing_dead',animationIndex:155,frame:28});
 assert.equal(Object.keys(sourcePose.clips).length,16);
 for(const [key,index] of [['moveBack',353],['moveLeft',357],['moveRight',359],['airborneArc',325],
  ['landSoft',349],['landHard',348],['walkFront',390],['walkBack',388],['walkLeft',392],['walkRight',394]]){
  assert.equal(sourcePose.clips[key].animationIndex,index,`Wrong Icebox source route ${key}`);
  assert.equal(sourcePose.clips[key].sourceGraphTagId,9908);
 }
 assert.equal(sourcePose.clips.turnLeft.sourceGraphTagId,9907);
 assert.equal(sourcePose.clips.turnRight.sourceGraphTagId,9907);
 for(const key of ['moveFront','moveBack','moveLeft','moveRight'])
  assert(sourcePose.clips[key].sourceStrideMeters>1&&sourcePose.clips[key].sourceStrideMeters<2);
 const poseBones=base.bones.map(()=>({position:{set(...values){this.values=values;}},
  quaternion:{set(...values){this.values=values;}},scale:{setScalar(value){this.value=value;}}}));
 const poseRig={data:{sourceMapHash:mapHash,bones:base.bones},bones:poseBones};
 applyEliteReferencePose(poseRig,sourcePose,'death');
 assert.deepEqual(poseBones[0].position.values,Array.from(sourcePose.deathValues.slice(0,3)));
 assert(sourcePose.deathValues[2]<sourcePose.values[2],'Source death pelvis should be lower than idle');
 applyEliteReferencePose(poseRig,sourcePose);
 assert.equal(poseBones[0].position.values[2],sourcePose.values[2]);
 const sampled=()=>poseBones.map(bone=>({position:[...bone.position.values],quaternion:[...bone.quaternion.values],scale:bone.scale.value}));
 const idleState=applyEliteAnimatedPose(poseRig,sourcePose,{clock:100,lifeStart:0});
 const idleBones=sampled();
 assert.equal(idleState.status,'source-elite-idle-reconstructed-phase');
 applyEliteAnimatedPose(poseRig,sourcePose,{clock:101,lifeStart:0});
 assert.notDeepEqual(sampled(),idleBones,'Source idle should advance with the film clock');
 const movingState=applyEliteAnimatedPose(poseRig,sourcePose,{clock:100,lifeStart:0,localVelocity:[1.5,0,0]});
 const movingBones=sampled();
 assert.equal(movingState.clip,'combat:rifle:move_front');
 assert.notDeepEqual(movingBones,idleBones,'Recorded forward motion should select the source gait');
 assert.equal(movingBones[0].position[0],idleBones[0].position[0],'Film owns root translation');
 assert.equal(movingBones[0].position[1],idleBones[0].position[1],'Film owns root translation');
 for(const [localVelocity,name] of [[[-1.5,0,0],'move_back'],[[0,1.5,0],'move_left'],[[0,-1.5,0],'move_right']]){
  const result=applyEliteAnimatedPose(poseRig,sourcePose,{clock:100,lifeStart:0,localVelocity});
  assert.equal(result.clip,`combat:rifle:${name}`);
  assert.notDeepEqual(sampled(),idleBones,`${name} must use an animated source pose`);
  assert.equal(poseBones[0].position.values[0],idleBones[0].position[0],'Directional source root X must not move the film actor');
  assert.equal(poseBones[0].position.values[1],idleBones[0].position[1],'Directional source root Y must not move the film actor');
 }
 const diagonal=applyEliteAnimatedPose(poseRig,sourcePose,{clock:100,lifeStart:0,localVelocity:[1.5,1.5,0]});
 assert.equal(diagonal.clip,'combat:rifle:move_front+combat:rifle:move_left');
 const jump={provenance:'playback-derived-airborne',phase:.3,velocityZ:1.23};
 const airborneState=applyEliteAnimatedPose(poseRig,sourcePose,{clock:100,lifeStart:0,localVelocity:[1.5,0,1.23],airborne:jump});
 const airborneBones=sampled();
 assert.equal(airborneState.clip,'combat:rifle:airborne_arc');
 assert.equal(airborneState.status,'source-elite-airborne-arc-derived-phase');
 assert.equal(airborneState.phaseSource,'playback-derived-airborne-arc');
 assert.equal(airborneBones[0].position[0],idleBones[0].position[0],'Airborne source root X must not move the film actor');
 assert.equal(airborneBones[0].position[1],idleBones[0].position[1],'Airborne source root Y must not move the film actor');
 applyEliteAnimatedPose(poseRig,sourcePose,{clock:100,lifeStart:0,localVelocity:[1.5,0,-1.23],
  airborne:{...jump,phase:.7}});
 assert.notDeepEqual(sampled(),airborneBones,'Vertical phase must advance the authored airborne arc');
 applyEliteAnimatedPose(poseRig,sourcePose,{clock:100,lifeStart:0,localVelocity:[1.5,0,1.23],airborne:jump});
 assert.deepEqual(sampled(),airborneBones,'Airborne pose must be deterministic after a reverse seek');
 const airborneAtDeath={...jump,phase:.94,velocityZ:-2.8};
 applyEliteAnimatedPose(poseRig,sourcePose,{clock:475,lifeStart:4,localVelocity:[1.9,0,-2.8],airborne:airborneAtDeath});
 const descendingAlive=sampled();
 const airborneDeathStart=applyEliteAnimatedPose(poseRig,sourcePose,{clock:475,lifeStart:4,localVelocity:[1.9,0,-2.8],
  airborne:airborneAtDeath,deathClock:475});
 assert.equal(airborneDeathStart.clip,'combat:landing_dead');
 assert.equal(airborneDeathStart.blend,0);
 assert.deepEqual(sampled(),descendingAlive,'Airborne Elite must not snap into a gait at the recorded death boundary');
 applyEliteAnimatedPose(poseRig,sourcePose,{clock:493,lifeStart:4,localVelocity:[1.9,0,-2.8],
  airborne:airborneAtDeath,deathClock:475});
 const descendingCorpse=sampled();
 assert.notDeepEqual(descendingCorpse,descendingAlive,'Death clip must advance from the frozen airborne base');
 applyEliteAnimatedPose(poseRig,sourcePose,{clock:475,lifeStart:4,localVelocity:[1.9,0,-2.8],
  airborne:airborneAtDeath,deathClock:475});
 assert.deepEqual(sampled(),descendingAlive,'Reverse seek must restore the death-boundary airborne pose');
 assert.throws(()=>applyEliteAnimatedPose(poseRig,sourcePose,{clock:100,airborne:{phase:.3}}),/Playback-derived Elite airborne phase/);
 const pathTrack={positions:[
  [0,0,0,0,0,0,0,false],[10,0,0,.5,0,0,0,false],[20,0,0,.5,.5,0,0,false],
  [30,0,0,.5,.5,0,0,false],[31,0,0,10,10,0,0,false],[41,0,0,10.5,10,0,0,false],
  [100,0,0,11,10,0,0,false],[110,0,0,11.5,10,0,0,true]],
  aims:[[0,0,0,1,0,0]]};
 const strideFront=sourcePose.clips.moveFront.sourceStrideMeters,strideLeft=sourcePose.clips.moveLeft.sourceStrideMeters;
 const near=(actual,expected)=>assert(Math.abs(actual-expected)<1e-7,`${actual} differs from ${expected}`);
 near(recordedEliteGaitCycles(pathTrack,sourcePose,10),.5/strideFront);
 near(recordedEliteGaitCycles(pathTrack,sourcePose,15),.5/strideFront+.25/strideLeft);
 near(recordedEliteGaitCycles(pathTrack,sourcePose,20),.5/strideFront+.5/strideLeft);
 near(recordedEliteGaitCycles(pathTrack,sourcePose,30),recordedEliteGaitCycles(pathTrack,sourcePose,20));
 near(recordedEliteGaitCycles(pathTrack,sourcePose,31),recordedEliteGaitCycles(pathTrack,sourcePose,20));
 near(recordedEliteGaitCycles(pathTrack,sourcePose,41),1/strideFront+.5/strideLeft);
 near(recordedEliteGaitCycles(pathTrack,sourcePose,110),recordedEliteGaitCycles(pathTrack,sourcePose,41));
 const distanceState=applyEliteAnimatedPose(poseRig,sourcePose,{clock:20,lifeStart:0,localVelocity:[1.5,0,0],track:pathTrack});
 const distanceBones=sampled();
 assert.equal(distanceState.phaseSource,'recorded-travel/authored-DxDy-strides');
 applyEliteAnimatedPose(poseRig,sourcePose,{clock:41,lifeStart:0,localVelocity:[1.5,0,0],track:pathTrack});
 applyEliteAnimatedPose(poseRig,sourcePose,{clock:20,lifeStart:0,localVelocity:[1.5,0,0],track:pathTrack});
 assert.deepEqual(sampled(),distanceBones,'Travel-phased gait must recover exactly after reverse seek');
 const pathCorpse=applyEliteAnimatedPose(poseRig,sourcePose,{clock:20,lifeStart:0,localVelocity:[1.5,0,0],track:pathTrack,deathClock:20});
 assert.equal(pathCorpse.blend,0);
 assert.equal(pathCorpse.phaseSource,'recorded-death-clock/30fps-assumption');
 assert.deepEqual(sampled(),distanceBones,'Distance-phased gait must be continuous at death boundary');
 const angle=(a,b)=>2*Math.acos(Math.min(1,Math.abs(a.reduce((sum,value,i)=>sum+value*b[i],0))));
 const gait=sourcePose.clips.moveFront.values,first=0,last=sourcePose.clips.moveFront.frameCount-1;
 for(const name of ['r_thigh','r_foot']){
  const bone=base.bones.findIndex(node=>node.name===name),offset=(frame)=>(frame*base.bones.length+bone)*8+3;
  const rawGap=angle(Array.from(gait.slice(offset(first),offset(first)+4)),Array.from(gait.slice(offset(last),offset(last)+4)));
  const seam=[];
  for(const clock of [38,39,40]){
   applyEliteAnimatedPose(poseRig,sourcePose,{clock,lifeStart:0,localVelocity:[1.5,0,0]});
   seam.push([...poseBones[bone].quaternion.values]);
  }
  assert(Math.max(angle(seam[0],seam[1]),angle(seam[1],seam[2]))<rawGap*.65,
   `${name} forward-gait seam must not jump directly from final to first source frame`);
 }
 applyEliteAnimatedPose(poseRig,sourcePose,{clock:459,lifeStart:0,localVelocity:[1.5,0,0]});
 const aliveAtBoundary=sampled();
 const corpseStart=applyEliteAnimatedPose(poseRig,sourcePose,{clock:459,lifeStart:0,localVelocity:[1.5,0,0],deathClock:459});
 const startBones=sampled();
 assert.equal(corpseStart.status,'source-elite-landing-dead-reconstructed-phase');
 assert.equal(corpseStart.blend,0,'Death boundary must not snap into the grounded landing clip');
 assert.deepEqual(startBones,aliveAtBoundary,'Moving actor must retain its gait pose at the death boundary');
 const corpseMid=applyEliteAnimatedPose(poseRig,sourcePose,{clock:480,lifeStart:0,localVelocity:[1.5,0,0],deathClock:459});
 const midBones=sampled();
 assert(corpseMid.blend>0&&corpseMid.frame>0);
 assert.notDeepEqual(midBones,startBones,'Death should animate after the recorded transition');
 applyEliteAnimatedPose(poseRig,sourcePose,{clock:560,lifeStart:0,localVelocity:[1.5,0,0],deathClock:459});
 const settledBones=sampled();
 applyEliteAnimatedPose(poseRig,sourcePose,{clock:480,lifeStart:0,localVelocity:[1.5,0,0],deathClock:459});
 assert.deepEqual(sampled(),midBones,'Reverse seek must recover the same source pose');
 applyEliteAnimatedPose(poseRig,sourcePose,{clock:560,lifeStart:0,localVelocity:[1.5,0,0],deathClock:459});
 assert.deepEqual(sampled(),settledBones,'Late corpse pose must be deterministic');
 const selection=selectArmorMeshes(resolved,variants,profile);
 assert.equal(selection.status,'armor-geometry-selected');
 assert(selection.meshIds.length>=10);
 const selected=buildArmorModelData(prepared,variants,selection);
 assert.equal(selected.meshes.length,selection.meshIds.length);
 assert(selected.meshes.some(mesh=>mesh.groups.some(group=>group.material===13)));
 class Vector3{constructor(x,y,z){this.x=x;this.y=y;this.z=z;}fromArray(values){[this.x,this.y,this.z]=values;return this;}}
 class Vector4{constructor(...values){this.values=values;}}
 const T={Vector3,Vector4,NoColorSpace:'raw'};
 const material={userData:{},onBeforeCompile(){},color:{setRGB(){},setHex(){}}};
 assert.equal(installEliteAlbedo(material,variants.materials[13],T,(file)=>({file})),true);
 const shader={uniforms:{},vertexShader:'#include <uv_vertex>',fragmentShader:'#include <map_fragment>'};
 material.onBeforeCompile(shader,null);
 assert(shader.fragmentShader.includes('eliteBase.rgb*eliteDetail.rgb*4.59479'));
 const rig={root:{userData:{}},data:{materials:[variants.materials[13]]},materials:[material]};
 tintArmor(rig,track,Infinity,Infinity,profile);
 assert.equal(rig.root.userData.nativeAppearance.model,1);
 console.log(JSON.stringify({filmEliteSlot:4,mapHash,selectedMeshes:selection.meshIds.length,sourceBitmaps:materials.bitmaps.length,albedoTag:variants.materials[13].sourceTagId}));
})().catch(error=>{console.error(error);process.exitCode=1;});
