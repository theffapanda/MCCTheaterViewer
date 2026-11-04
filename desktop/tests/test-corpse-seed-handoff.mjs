import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Exercise the current reconstruction policy with distinguishable pre/gate
// film rows. This protects ordering; it is not an engine handoff oracle. The
// pre-gate row is b25ce0's cached character-body operand; the gate tick's
// character-physics object operand is not replicated.
const source=fs.readFileSync(new URL('../web/slice/preview.js',import.meta.url),'utf8');
function section(from,to){const start=source.indexOf(from);assert.ok(start>=0,from);const end=source.indexOf(to,start);assert.ok(end>start,to);return source.slice(start,end);}
const motionSource=section('function corpseMotionAt(', '\nlet physicsBake=');
const lifeSource=section('function ragdollStartPlacement(', '\nfunction bakePrefixMatches(');
const v=(...value)=>({value,toArray(){return [...this.value];},clone(){return v(...this.value);}});
const death={key:[100,10],sample:{position:[1,2,3]},velocity:[9,8,7]};
const track={datum:'corpse',motion:[]};
const rows=[
 {key:[99,100],velocity:[99,99,99]}, // living state cannot replace the kill push
 {key:[100,10],velocity:[1,0,2]},
 {key:[141,200],velocity:[2,0,-1]}, // order must not be limited by death order
 {key:[141,201],velocity:[80,80,80],inherited:true},
 {key:[142,1],velocity:[4,3,5]}, // gate-tick replicated state
 {key:[143,1],velocity:[6,7,8]},
];
const sampled=[],posed=[];
const context={window:{parent:{HALO_REPLAY:{tracks:[{...track,motion:rows},{datum:'other',motion:[{key:[141,999],velocity:[50,50,50]}]}]}}},
 HaloPlayback:{sampleTrack(_track,clock){sampled.push(clock);return {position:[clock,clock+1,clock+2],yaw:clock};}},
 recordedDeathMotion:()=>null,applyDeathClip:(_rig,_plan,age,position,yaw)=>posed.push({age,position,yaw}),
 corpseFacing:sample=>sample?.yaw??0,deathSet:()=>({physics:{}}),serializeBakeRig:()=>({}),bodyContact:()=>{},v,
 SpartanRagdoll:class {captureState(){return {};}}};
const {newPhysicsLife}=vm.runInNewContext(motionSource+'\n'+lifeSource+'\n({newPhysicsLife})',context);
let life=newPhysicsLife({},track,death,[1,0,0],{gateTicks:42,species:'spartan'});
assert.deepEqual([...life.initialMotion.velocity],[2,0,-1]);
assert.deepEqual([...life.initialMotion.key],[141,200]);
assert.deepEqual(sampled,[142,141]);
assert.deepEqual(life.anchor.toArray(),[142,143,144],'recorded anchor uses new ragdoll-origin convention');
assert.deepEqual(posed.at(-1),{age:42,position:[141,142,143],yaw:141},'gate pose uses last animated origin and facing');
assert.equal(posed.length,1,'no reconstructed keyframe pose: biped corpses are not hard-keyframed (machine-only 1f8468)');
assert.deepEqual([...life.start],[142,10]);

life=newPhysicsLife({},track,death,[1,0,0],{gateTicks:0,species:'spartan'});
assert.deepEqual([...life.initialMotion.velocity],[1,0,2],'immediate ragdoll retains boundary kill velocity');
assert.deepEqual(posed.at(-1),{age:0,position:[1,2,3],yaw:0});
context.window.parent.HALO_REPLAY.tracks=[{...track,motion:[rows[0],rows[3],rows[4]]}];
life=newPhysicsLife({},track,death,[1,0,0],{gateTicks:42,species:'spartan'});
assert.deepEqual([...life.initialMotion.velocity],[9,8,7],'missing pre-gate motion falls back to death input, never a future response');

// Native presentation must preserve the fractional film cursor; only the
// software integrator should quantize it to a simulation step.
assert.match(source,/nativePose\.restore\(nativeBaked,Math\.min\(Math\.max\(0,clock-start\),nativeBaked\.samples-1\)\)/);
console.log('Corpse seed handoff: pre-gate velocity/order, origin convention, immediate deaths and missing evidence passed.');
