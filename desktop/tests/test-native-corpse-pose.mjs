import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const stage=path.join(root,'.local-smoke/native-corpse-pose/module');
fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
const archive=createRequire(import.meta.url)('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
let locomotion,profile;
try{
 for(const name of archive.entries.keys())if(/^slice\/[^/]+\.m?js$/.test(name))fs.writeFileSync(path.join(stage,name.slice(6)),archive.read(name));
 locomotion=JSON.parse(archive.read('slice/assets/native-weapon-locomotion.json').toString('utf8').replace(/^\uFEFF/,''));
 profile=JSON.parse(archive.read('slice/assets/spartan-physics.json').toString('utf8').replace(/^\uFEFF/,''));
}finally{archive.close();}
for(const name of fs.readdirSync(path.join(root,'desktop/web/slice')).filter(n=>/\.m?js$/.test(n)))fs.copyFileSync(path.join(root,'desktop/web/slice',name),path.join(stage,name));
const [{NativeCorpsePose,NativeCorpseBakeCache,NATIVE_CORPSE_VERSION},{createBakeRig,serializeBakeRig},T]=await Promise.all([
 import(pathToFileURL(path.join(stage,'native-corpse-replay.js')).href),
 import(pathToFileURL(path.join(stage,'ragdoll-bake-core.js')).href),
 import(pathToFileURL(path.join(stage,'three.module.js')).href),
]);
const defaults={nodes:locomotion.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex})),
 poses:locomotion.defaults.map(n=>({p:new T.Vector3(n.Translation.X,n.Translation.Y,n.Translation.Z),q:new T.Quaternion(n.Rotation.X,n.Rotation.Y,n.Rotation.Z,n.Rotation.W),s:n.Scale}))};
const source={root:{position:[1,2,3],rotation:new T.Quaternion().setFromEuler(new T.Euler(.2,-.1,.7)).toArray(),scale:[1,1,1],
 parentWorld:new T.Matrix4().compose(new T.Vector3(12,-4,1),new T.Quaternion().setFromEuler(new T.Euler(.1,.2,-.4)),new T.Vector3(1,1,1)).toArray()},
 bones:defaults.nodes.map((n,i)=>({name:n.name,parent:n.parent,position:defaults.poses[i].p.toArray(),rotation:defaults.poses[i].q.toArray(),scale:Array(3).fill(defaults.poses[i].s)}))};
const rig=createBakeRig(source),bodyCount=profile.bodies.length;
const bindings=profile.bodies.map(b=>({name:b.name,centerOfMass:b.centerOfMass}));
const result={lifeIdentity:'actual-spartan-defaults',mapIdentity:'map',version:NATIVE_CORPSE_VERSION,samples:2,bodyCount,bindings,
 rig:serializeBakeRig(rig),states:new Float64Array(2*bodyCount*7),centers:new Float64Array([1,2,3,3,6,9]),anchors:new Float64Array([20,30,40,24,36,48])};
const record=tick=>{for(let i=0;i<bodyCount;i++){
 const bone=rig.byName[bindings[i].name],rotation=bone.getWorldQuaternion(new T.Quaternion()).normalize(),position=bone.getWorldPosition(new T.Vector3()).add(new T.Vector3(...bindings[i].centerOfMass).applyQuaternion(rotation));
 const o=(tick*bodyCount+i)*7;position.toArray(result.states,o);rotation.toArray(result.states,o+3);
 // Opposite quaternion signs describe the same orientation and must take the
 // near hemisphere, rather than spin through a long arc between baked ticks.
 if(tick)for(let j=3;j<7;j++)result.states[o+j]*=-1;
}};
record(0);
rig.root.position.add(new T.Vector3(.5,-.2,.15));
for(let i=0;i<bodyCount;i++)rig.byName[bindings[i].name].quaternion.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),.04*(i+1)));
rig.root.parent.updateMatrixWorld(true);record(1);

const close=(a,b,message)=>assert.ok(a.distanceTo(b)<1e-6,`${message}: ${a.toArray()} vs ${b.toArray()}`);
const rotationClose=(a,b,message)=>assert.ok(1-Math.abs(a.clone().normalize().dot(b.clone().normalize()))<1e-10,`${message}: ${a.toArray()} vs ${b.toArray()}`);
const expected=tick=>bindings.map((binding,i)=>{
 const o=i*7,n=(bodyCount+i)*7,s=result.states,position=new T.Vector3().fromArray(s,o).lerp(new T.Vector3().fromArray(s,n),tick);
 const a=new T.Quaternion().fromArray(s,o+3),b=new T.Quaternion().fromArray(s,n+3),sign=a.dot(b)<0?-1:1;
 return {position,rotation:new T.Quaternion(a.x*(1-tick)+b.x*sign*tick,a.y*(1-tick)+b.y*sign*tick,a.z*(1-tick)+b.z*sign*tick,a.w*(1-tick)+b.w*sign*tick).normalize()};
});
const target=createBakeRig(source),pose=new NativeCorpsePose(target,result);
const bodyRootIndex=target.bones.findIndex(b=>bindings.some(binding=>binding.name===b.name));
const rest=createBakeRig({...source,root:{position:[0,0,0],rotation:[0,0,0,1],scale:[1,1,1],parentWorld:new T.Matrix4().toArray()}});
const restRootInverse=rest.bones[bodyRootIndex].matrixWorld.clone().invert();
const snapshot=()=>target.bones.flatMap(b=>[...b.position.toArray(),...b.quaternion.toArray()]);
for(const tick of [0,.25,.5,.75,1]){
 pose.restore(result,tick);const bodies=expected(tick),anchor=new T.Vector3().fromArray(result.anchors).lerp(new T.Vector3().fromArray(result.anchors,3),tick);
 for(let i=0;i<bodyCount;i++){close(pose.bodies[i].position,bodies[i].position,'fractional center of mass');rotationClose(pose.bodies[i].rotation,bodies[i].rotation,'near-hemisphere normalized rotation');}
 const offset=anchor.clone().sub(pose.rootOrigin(defaults,new T.Vector3()));
 target.root.position.copy(anchor);pose.apply(anchor,defaults);
 assert.equal(pose.anchorMode,'render-model-root-origin-xyz');
 close(pose.presentationOffset,offset,'diagnostic correction is the actual presentation translation');
 close(pose.freeRootOrigin.clone().add(pose.presentationOffset),anchor,'diagnostic free root and correction recover the recorded anchor');
 const shownOrigin=new T.Vector3().setFromMatrixPosition(target.bones[bodyRootIndex].matrixWorld.clone().multiply(restRootInverse));
 close(shownOrigin,anchor,'render-model inverse must recover recorded origin on all three axes');
 for(let i=0;i<bodyCount;i++){
  const bone=target.byName[bindings[i].name],rotation=bone.getWorldQuaternion(new T.Quaternion());
  const center=bone.getWorldPosition(new T.Vector3()).add(new T.Vector3(...bindings[i].centerOfMass).applyQuaternion(rotation));
  close(center,bodies[i].position.clone().add(offset),'rotated COM and transformed parent preserve world body placement');rotationClose(rotation,bodies[i].rotation,'rendered body orientation');
 }
}
// Exact tick seeks retain the baked doubles, with no normalization or blending.
for(const tick of [1,0]){pose.restore(result,tick);for(let i=0;i<bodyCount;i++)assert.deepEqual([...pose.bodies[i].position.toArray(),...pose.bodies[i].rotation.toArray()],Array.from(result.states.subarray((tick*bodyCount+i)*7,(tick*bodyCount+i+1)*7)));}
const render=tick=>{pose.restore(result,tick);const anchor=new T.Vector3(20+tick*4,30+tick*6,40+tick*8);target.root.position.copy(anchor);pose.apply(anchor,defaults);return snapshot();};
const forward=render(.25);render(1);render(0);assert.deepEqual(render(.25),forward,'fractional reverse seeking must be deterministic');
for(const invalid of [-.1,1.01,NaN,Infinity])assert.throws(()=>pose.restore(result,invalid),/tick\/lifetime mismatch/);
assert.throws(()=>pose.restore({...result,lifeIdentity:'different'},.5),/tick\/lifetime mismatch/);

// Both cache restoration and the legacy no-defaults fallback share fractional
// sampling, so neither indexes a typed array with a fractional offset.
const cache=new NativeCorpseBakeCache(null,{});cache.mapIdentity='map';const anchor=new T.Vector3();cache.restore(pose,anchor,result,.5);close(anchor,new T.Vector3(22,33,44),'cache anchor interpolation');
pose.apply(anchor);assert.ok(snapshot().every(Number.isFinite),'no-defaults fallback remains finite between ticks');
assert.equal(pose.anchorMode,'mass-center-drift-xy');assert.equal(pose.freeRootOrigin,null,'a mass center is not labeled as an inverse render-model root');
assert.equal(pose.presentationOffset.z,0,'legacy correction remains horizontal');

// A bake that ran the replicated corrections natively is the client's own
// simulation: bodies are drawn where they are, and the object origin is the
// root body times its inverse default (4751B0), never the film's recorded root.
const corrected={...result,lifeIdentity:'native-client',provenance:{replicatedPhysicsCorrection:{applied:[],stopped:null,explicitUpdates:0,skipped:[]}}};
const clientTarget=createBakeRig(source),client=new NativeCorpsePose(clientTarget,corrected);
for(const tick of [0,.5,1]){
 client.restore(corrected,tick);const bodies=expected(tick),anchor=new T.Vector3(500,-500,500);
 clientTarget.root.position.copy(anchor);client.apply(anchor,defaults);
 assert.equal(client.anchorMode,'native-client-simulation');
 assert.equal(client.presentationOffset.length(),0,'no presentation translation onto the recorded root');
 close(clientTarget.root.getWorldPosition(new T.Vector3()),client.freeRootOrigin,'object origin is the simulated root-derived origin');
 const shownOrigin=new T.Vector3().setFromMatrixPosition(clientTarget.bones[bodyRootIndex].matrixWorld.clone().multiply(restRootInverse));
 close(shownOrigin,client.freeRootOrigin,'render-model inverse of the drawn root body is the simulated origin');
 for(let i=0;i<bodyCount;i++){
  const bone=clientTarget.byName[bindings[i].name],rotation=bone.getWorldQuaternion(new T.Quaternion());
  const center=bone.getWorldPosition(new T.Vector3()).add(new T.Vector3(...bindings[i].centerOfMass).applyQuaternion(rotation));
  close(center,bodies[i].position,'simulated body drawn at its baked position');rotationClose(rotation,bodies[i].rotation,'simulated body orientation');
 }
}
// Relaxation presentation (470720 -> 470CA0): body nodes from physics, ancestors
// of body nodes without a body at their default local, other unbound bones at
// the frozen relaxation frame evaluated at the sample of its last selection.
const boneCount=target.bones.length,poseOf=value=>Array.from({length:boneCount},()=>value).flat();
const relaxed={...corrected,lifeIdentity:'relaxed',relaxation:{frames:Uint8Array.from([2,4]),selectedAt:Uint16Array.from([0,1]),
 presentation:{poses:[[],[],poseOf([.1,.2,.3,0,0,0,1,1]),[],poseOf([.4,.5,.6,0,0,Math.SQRT1_2,Math.SQRT1_2,1])],phased:{1:{4:poseOf([.7,.8,.9,0,Math.SQRT1_2,0,Math.SQRT1_2,1])}},
  defaults:target.bones.flatMap((b,i)=>[...defaults.poses[i].p.toArray(),...defaults.poses[i].q.toArray(),defaults.poses[i].s])}}};
const relaxTarget=createBakeRig(source),relaxPose=new NativeCorpsePose(relaxTarget,relaxed),bound=new Set(bindings.map(b=>b.name));
const ancestors=new Set();for(const name of bound)for(let p=relaxTarget.byName[name].parent;relaxTarget.bones.includes(p);p=p.parent)if(!bound.has(p.name))ancestors.add(p.name);
assert.ok(['spine','spine1','neck','l_clavicle','r_clavicle'].every(n=>ancestors.has(n)),'Spartan body-node ancestors without bodies');
for(const [tick,expected] of [[0,[.1,.2,.3,0,0,0,1]],[.5,[.1,.2,.3,0,0,0,1]],[1,[.7,.8,.9,0,Math.SQRT1_2,0,Math.SQRT1_2]]]){
 relaxPose.restore(relaxed,tick);relaxPose.apply(new T.Vector3(),defaults);
 relaxTarget.bones.forEach((b,i)=>{
  if(bound.has(b.name))return;
  const want=ancestors.has(b.name)?[...defaults.poses[i].p.toArray(),...defaults.poses[i].q.toArray()]:expected;
  assert.ok(b.position.toArray().every((x,k)=>Math.abs(x-want[k])<1e-6)&&b.quaternion.toArray().every((x,k)=>Math.abs(x-want[3+k])<1e-6),`relaxation local for ${b.name} at ${tick}`);
 });
}
console.log('Native corpse pose: fractional samples, exact tick restoration, deterministic seeks, real Spartan default inverse, rotated COM, transformed parent, native client and relaxation presentation passed.');
