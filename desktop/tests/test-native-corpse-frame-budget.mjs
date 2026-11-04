import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

// 60 fps guard for native corpse playback. Corpse physics runs before
// playback; each frame only restores a baked tick and poses the rig. This
// checks that 16 simultaneous corpses stay within a small slice of a frame,
// that presentation is deterministic, and that the PHMO comes from the map's
// own registry instead of a fixed tag index.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const stage=path.join(root,'.local-smoke/native-corpse-frame-budget/module');
fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
const archive=createRequire(import.meta.url)('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
let profile,locomotion;
try{
 locomotion=JSON.parse(archive.read('slice/assets/native-weapon-locomotion.json').toString('utf8').replace(/^﻿/,''));
 // Packaged slice modules, then reviewed sources over them, as the app loads.
 for(const name of archive.entries.keys())if(/^slice\/[^/]+\.m?js$/.test(name))fs.writeFileSync(path.join(stage,name.slice(6)),archive.read(name));
 profile=JSON.parse(archive.read('slice/assets/spartan-physics.json').toString('utf8').replace(/^﻿/,''));
}finally{archive.close();}
for(const name of fs.readdirSync(path.join(root,'desktop/web/slice')).filter(n=>/\.m?js$/.test(n)))fs.copyFileSync(path.join(root,'desktop/web/slice',name),path.join(stage,name));
const [{NativeCorpsePose,NativeCorpseBakeCache,CORPSE_PHYSICS_MODEL},T]=await Promise.all([
 import(pathToFileURL(path.join(stage,'native-corpse-replay.js')).href),
 import(pathToFileURL(path.join(stage,'three.module.js')).href),
]);

// A 51-node chain carrying the ten authored body names, like the Spartan rig.
const BONES=51,SAMPLES=301,bodyNames=profile.bodies.map(b=>b.name);
function makeRig(){
 const scene=new T.Object3D(),rootNode=new T.Object3D();scene.add(rootNode);
 const bones=[];for(let i=0;i<BONES;i++){const b=new T.Bone();b.name=i<bodyNames.length?bodyNames[i]:'node'+i;b.position.set(0,0,.05);(i===0?rootNode:bones[(i-1)>>1]).add(b);bones.push(b);}
 scene.updateMatrixWorld(true);return {root:rootNode,bones,byName:Object.fromEntries(bones.map(b=>[b.name,b]))};
}
const rigSource=makeRig(),bodyCount=bodyNames.length;
const states=new Float64Array(SAMPLES*bodyCount*7),centers=new Float64Array(SAMPLES*3),anchors=new Float64Array(SAMPLES*3);
for(let t=0;t<SAMPLES;t++){for(let i=0;i<bodyCount;i++){const o=(t*bodyCount+i)*7,q=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),t*.01+i*.1);states.set([i*.1,t*.001,1-t*.002,q.x,q.y,q.z,q.w],o);}centers.set([0,t*.001,1-t*.002],t*3);anchors.set([0,t*.001,0],t*3);}
const result={lifeIdentity:'life',samples:SAMPLES,bodyCount,states,centers,anchors,
 bindings:bodyNames.map((name,i)=>({name,centerOfMass:[.01*i,0,0]})),
 rig:{root:{rotation:[0,0,0,1]},bones:rigSource.bones.map(b=>({position:b.position.toArray(),rotation:b.quaternion.toArray(),scale:b.scale.toArray()}))},
 // Powered relaxation: unbound bones from a frame that changes every 7 ticks.
 relaxation:{frames:Uint8Array.from({length:SAMPLES},(_,t)=>Math.floor(t/7)%11),selectedAt:Uint16Array.from({length:SAMPLES},(_,t)=>t-t%7),
  presentation:{poses:Array.from({length:11},(_,f)=>rigSource.bones.flatMap(()=>[0,0,.05,0,Math.sin(f*.05),0,Math.cos(f*.05),1])),phased:{},defaults:rigSource.bones.flatMap(b=>[...b.position.toArray(),...b.quaternion.toArray(),1])}}};

const corpses=Array.from({length:16},()=>{const rig=makeRig();return {rig,pose:new NativeCorpsePose(rig,result),anchor:new T.Vector3()};});
const rigDefaults={nodes:rigSource.bones.map(b=>({name:b.name,parent:rigSource.bones.indexOf(b.parent)})),poses:rigSource.bones.map(b=>({p:b.position.clone(),q:b.quaternion.clone(),s:b.scale.x}))};
// Exercise production's three-axis origin anchoring and the fractional render
// path, which does more work than restoring an exact cached physics tick.
const frame=tick=>{const at=tick%(SAMPLES-1)+.5;for(const c of corpses){c.pose.attachRig(c.rig);c.pose.restore(result,at);c.anchor.set(0,at*.001,0);c.pose.apply(c.anchor,rigDefaults);}};
for(let i=0;i<120;i++)frame(i);
const times=[];for(let i=0;i<900;i++){const s=performance.now();frame(i);times.push(performance.now()-s);}
times.sort((a,b)=>a-b);
const p50=times[450],p99=times[891];
// 16.67 ms per frame at 60 fps; 16 corpses may use at most 2 ms of it.
assert.ok(p99<2,`16-corpse presentation p99 ${p99.toFixed(3)} ms exceeds the 2 ms frame budget`);

// Same tick, same pose: reverse seek and fresh poses are bit-identical.
const snapshot=rig=>rig.bones.flatMap(b=>[...b.position.toArray(),...b.quaternion.toArray()]);
const a=corpses[0],b=corpses[1];
a.pose.restore(result,250);a.anchor.fromArray(anchors,750);a.pose.apply(a.anchor);const forward=snapshot(a.rig);
b.pose.restore(result,10);b.pose.apply(new T.Vector3());b.pose.restore(result,250);b.anchor.fromArray(anchors,750);b.pose.apply(b.anchor);
assert.deepEqual(snapshot(b.rig),forward,'baked corpse presentation must not depend on prior ticks');

// The Spartan PHMO is resolved by name from the map's own registry.
const calls=[];
const native=async(action,payload)=>{calls.push([action,payload]);
 if(action==='native-world-open')return {session:'s',identity:{result:{nativeDllSha256:'x',contactResponse:'h3-surface-material-v1'}}};
 if(action==='native-world-close')return {closed:true};
 return {session:'s',results:[{ok:true,result:[{tagIndex:12,tagName:'objects\\characters\\elite\\elite'},{tagIndex:608,tagName:CORPSE_PHYSICS_MODEL}]}]};};
const bake=new NativeCorpseBakeCache(native,{filmId:'f',tickRate:60,mapSha256:'m'});
await bake.initialize('identity');
assert.equal(bake.physicsModelTag,608);
// initialize() keeps the catalog world open as the first bake's world and
// opens the next fresh world ahead.
assert.deepEqual(calls.map(c=>c[0]).slice(0,2),['native-world-open','native-world-execute']);
assert.ok(bake.spares.length>0,'catalog world kept warm for the first bake');
bake.dispose();
const missing=new NativeCorpseBakeCache(async action=>action==='native-world-open'?{session:'s',identity:{result:{contactResponse:'h3-surface-material-v1'}}}:action==='native-world-close'?{}:{session:'s',results:[{ok:true,result:[]}]},{});
await assert.rejects(missing.initialize('identity'),/no unique authored Spartan corpse physics model/);
const obsoleteCalls=[];
const obsolete=new NativeCorpseBakeCache(async action=>{obsoleteCalls.push(action);return action==='native-world-open'?{session:'old',identity:{result:{}}}:{};},{});
await assert.rejects(obsolete.initialize('identity'),/per-surface contact response unavailable/);
assert.deepEqual(obsoleteCalls,['native-world-open','native-world-close'],'obsolete helper must close before fallback, without producing a bake');
await assert.rejects(new NativeCorpseBakeCache(async()=>{throw Error('Native collision assets unavailable for this map.');},{}).initialize('i'),/unavailable/);

// Before the ragdoll gate every corpse samples its installed death clip each
// frame (preview.js applyDeathClip). Worst case: all 16 slots mid-clip.
const [{NativeBodyEvaluator},{deathClipFrame}]=await Promise.all([
 import(pathToFileURL(path.join(stage,'native-body-evaluator.js')).href),
 import(pathToFileURL(path.join(stage,'corpse-ragdoll-gate.js')).href)]);
const deathBundle=JSON.parse(fs.readFileSync(path.join(root,'desktop/web/slice/assets/native-death-animations.json'),'utf8'));
assert.equal(deathBundle.mapSha256,locomotion.mapSha256,'death clips decode against the locomotion graph');
const evaluator=new NativeBodyEvaluator(locomotion.graph,deathBundle.resources);
const defaults={nodes:locomotion.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex})),poses:locomotion.defaults.map(n=>({p:new T.Vector3(n.Translation.X,n.Translation.Y,n.Translation.Z),q:new T.Quaternion(n.Rotation.X,n.Rotation.Y,n.Rotation.Z,n.Rotation.W),s:n.Scale}))};
const clipRigs=Array.from({length:16},(_,i)=>({rig:makeRig(),clip:deathBundle.clips[i%deathBundle.clips.length]}));
const clipFrame=tick=>{for(const {rig,clip} of clipRigs){const pose=evaluator.base(defaults,clip.index,deathClipFrame(clip,tick%120,60));
 for(let b=0;b<rig.bones.length;b++){const p=pose.poses[b];rig.bones[b].position.copy(p.p);rig.bones[b].quaternion.copy(p.q);rig.bones[b].scale.setScalar(p.s);}rig.root.updateMatrixWorld(true);}};
for(let i=0;i<120;i++)clipFrame(i);
const clipTimes=[];for(let i=0;i<900;i++){const s=performance.now();clipFrame(i);clipTimes.push(performance.now()-s);}
clipTimes.sort((a,b)=>a-b);
const clipP50=clipTimes[450],clipP99=clipTimes[891];
assert.ok(clipP99<2,`16-corpse death-clip p99 ${clipP99.toFixed(3)} ms exceeds the 2 ms frame budget`);
console.log(`Native corpse presentation: 16 corpses p50 ${p50.toFixed(3)} ms, p99 ${p99.toFixed(3)} ms; death clips p50 ${clipP50.toFixed(3)} ms, p99 ${clipP99.toFixed(3)} ms (budget 2 ms of 16.67 ms); deterministic seek; PHMO resolved per map.`);
