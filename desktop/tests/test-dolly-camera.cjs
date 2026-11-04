'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const context = vm.createContext({});
for (const name of ['renderer.js', 'dolly-camera.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../web', name), 'utf8'), context);
const {Path,MovementRecording,fromCamera,applyCamera,segment} = context.HaloDollyCamera, R = context.HaloRenderer;
const plain = value => JSON.parse(JSON.stringify(value));
const near = (a,b,epsilon=1e-9) => assert.ok(Math.abs(a-b)<epsilon,`${a} != ${b}`);
const pose = (x,y=0,z=2,yaw=0) => ({position:[x,y,z],azimuth:yaw,elevation:.2,fov:1.2});
const p = new Path(600,1800);
assert.equal(p.sample(900),null);
const first=p.set(600,pose(0)), middle=p.set(900,pose(5,10,3)), last=p.set(1200,pose(10));
for(const k of p.keys)assert.deepEqual(plain(p.sample(k.clock)),plain(pose(...k.position,k.azimuth)),'passes through captured poses');
p.toggle(middle.id,false);
assert.equal(p.keys.length,3,'disabling retains editable keyframe');
near(p.sample(900).position[0],5);near(p.sample(900).position[1],0);
assert.deepEqual(plain(p.keys.map(k=>k.clock)),[600,900,1200],'disabled points do not retime the shot');
assert.deepEqual(plain(p.sample(0)),plain(pose(0)),'holds before the first enabled point');
assert.deepEqual(plain(p.sample(1800)),plain(pose(10)),'holds after the last enabled point');
p.motion='linear';near(p.sample(750).position[0],2.5);
// Rotation takes the short arc across +/-180 degrees, including backwards seeks.
p.set(600,pose(0,0,2,179*Math.PI/180),first.id);p.set(1200,pose(0,0,2,-179*Math.PI/180),last.id);
near(Math.abs(p.sample(900).azimuth),Math.PI);near(p.sample(750).azimuth,179.5*Math.PI/180);
assert.deepEqual(plain(p.sample(750)),plain(p.sample(750)),'sampling is seek-order independent');
near(p.sample(900).position[0],0);
assert.throws(()=>p.set(900,pose(1)),/already exists/,'disabled timestamps still belong to their keys');
assert.throws(()=>p.set(590,pose(1)),/inside this film/);assert.throws(()=>p.set(1700,pose(NaN)),/valid camera/);
assert.throws(()=>p.set(1700,pose(1),999),/Select a keyframe/);
p.remove(middle.id);assert.equal(p.keys.length,2);p.undo();assert.equal(p.keys.length,3);assert.equal(p.keys[1].enabled,false);
p.remove(middle.id);p.set(900,pose(7));assert.throws(()=>p.undo(),/already exists/);assert.equal(p.deleted.length,1,'failed undo does not lose history');
const q=new Path(600,1800);q.restore(plain(p.serialize()));assert.deepEqual(plain(q.serialize()),plain(p.serialize()));
const before=plain(q.serialize()),bad=plain(q.serialize());bad.keys[1].position[0]=null;
assert.throws(()=>q.restore(bad),/valid camera/);assert.deepEqual(plain(q.serialize()),before,'bad stored data is rejected atomically');
q.keys.forEach(k=>q.toggle(k.id,false));assert.equal(q.sample(900),null,'all disabled leaves camera unowned');
q.toggle(q.keys[0].id,true);assert.deepEqual(plain(q.sample(1700)),plain(pose(0,0,2,179*Math.PI/180)),'single key holds safely');
// Nonuniform intervals must remain finite and hit every key in smooth mode.
const uneven=new Path(0,500);for(const [t,x]of [[0,0],[1,3],[300,-2],[301,6]])uneven.set(t,pose(x));
for(let t=0;t<302;t+=.2)assert.ok(uneven.sample(t).position.every(Number.isFinite));
for(const k of uneven.keys)near(uneven.sample(k.clock).position[0],k.position[0]);
// The old per-segment smoothstep stopped rotation at every key. Check velocity
// on both sides, including unequal film-clock intervals and direction changes.
const smooth=new Path(0,1000),forward=context.HaloDollyCamera.forward;
for(const [t,x,y,yaw,pitch,fov]of [[0,0,0,2.8,.1,.6],[45,2,1,3.1,.3,1.2],[180,5,3,-2.7,.5,.9],[300,9,1,-2.3,.4,1.5]])
 smooth.set(t,{...pose(x,y,2,yaw),elevation:pitch,fov});
const velocity=(path,t,dt,extract)=>{const a=extract(path.sample(t)),b=extract(path.sample(t+dt));return b.map((v,i)=>(v-a[i])/dt);};
for(const key of smooth.keys.slice(1,-1))for(const extract of [p=>p.position,p=>forward(p),p=>[p.fov]]){
 const left=velocity(smooth,key.clock,-.0001,extract),right=velocity(smooth,key.clock,.0001,extract);
 left.forEach((v,i)=>near(v,right[i],2e-6));
 if(right.length===3)assert.ok(Math.hypot(...right)>1e-5,'movement and look keep flowing through keys');
}
for(const k of smooth.keys)assert.deepEqual(plain(smooth.sample(k.clock)),plain({position:k.position,azimuth:k.azimuth,elevation:k.elevation,fov:k.fov}));
// Independent Barry–Goldman construction from MCCToolbox. Equal knot/time
// ratios make the time mapping linear, so the interior segment must match it.
const spatial=new Path(0,1000),positions=[[0,0,0],[2,1,0],[3,4,2],[9,3,1]],knots=[0];
for(let i=1;i<4;i++)knots.push(knots[i-1]+Math.sqrt(Math.hypot(...positions[i].map((v,j)=>v-positions[i-1][j]))));
positions.forEach((position,i)=>spatial.set(knots[i]*20,{...pose(0),position}));
const blend=(a,b,lo,hi,t)=>a.map((v,j)=>(hi-t)/(hi-lo)*v+(t-lo)/(hi-lo)*b[j]);
for(const u of [.1,.3,.5,.8,.95]){
 const t=knots[1]+u*(knots[2]-knots[1]);
 const a=positions.slice(1).map((_,i)=>blend(positions[i],positions[i+1],knots[i],knots[i+1],t));
 const b=[blend(a[0],a[1],knots[0],knots[2],t),blend(a[1],a[2],knots[1],knots[3],t)];
 const expected=blend(b[0],b[1],knots[1],knots[2],t);
 spatial.sample(t*20).position.forEach((v,i)=>near(v,expected[i],1e-9));
}
// Rotation-only holds cannot wander; opposite looks cannot collapse to a
// zero direction or snap mid-turn. Pitch and FOV stay within authored bounds.
for(const vertical of [false,true])for(const yaws of [[0,Math.PI,Math.PI+1],[3.12,-3.12,-2.9],[0,.4,.8]]){
 const turn=new Path(0,100);yaws.forEach((yaw,i)=>turn.set(i*40,{...pose(5,6,7,yaw),elevation:vertical?(i===1?1.5:1.3):0,fov:i===1?2.9:.1}));
 let previous=forward(turn.sample(0));
 for(let t=0;t<=80;t+=.1){const s=turn.sample(t),f=forward(s);
  s.position.forEach((v,i)=>near(v,[5,6,7][i]));assert.ok([s.azimuth,s.elevation,s.fov].every(Number.isFinite));
  assert.ok(s.elevation>=(vertical?1.3:0)-1e-9&&s.elevation<=(vertical?1.5:0)+1e-9&&s.fov>=.1-1e-9&&s.fov<=2.9+1e-9);
  assert.ok(Math.hypot(...f.map((v,i)=>v-previous[i]))<.02,'no orientation snap');previous=f;
 }
}
const sampleBefore=plain(smooth.sample(100));smooth.sample(290);assert.deepEqual(plain(smooth.sample(100)),sampleBefore,'backward seek deterministic');
smooth.toggle(smooth.keys[1].id,false);assert.notDeepEqual(plain(smooth.sample(100)),sampleBefore,'disable recompiles the curve');
smooth.toggle(smooth.keys[1].id,true);assert.deepEqual(plain(smooth.sample(100)),sampleBefore);
smooth.motion='linear';const linearSample=plain(smooth.sample(100));assert.notDeepEqual(linearSample,sampleBefore);
smooth.motion='smooth';assert.deepEqual(plain(smooth.sample(100)),sampleBefore,'mode switch retains correct compiled geometry');
console.log('Smooth dolly: Toolbox centripetal reference, continuous velocity, stationary turns, opposite looks, angle wrap, bounded lens and cache invalidation passed.');
// Freecam's center is a look target .1 units in front of the stored eye.
for(const yaw of [-Math.PI,0,.8,Math.PI])for(const pitch of [-1.4,0,1.4]){
 const camera={};const expected={...pose(5,-3,10,yaw),elevation:pitch};applyCamera(camera,expected);const actual=fromCamera(camera);
 actual.position.forEach((v,i)=>near(v,expected.position[i]));near(actual.azimuth,yaw);near(actual.elevation,pitch);near(actual.fov,1.2);
}
const camera={};applyCamera(camera,pose(0,0,0,0));camera.elevation=0;camera.center=[0,.1,0];
assert.equal(segment([0,-2,0],[1,-1,0],camera,800,600,R.project),null,'fully behind-eye segment is hidden');
const clipped=segment([0,-2,0],[1,2,0],camera,800,600,R.project);
near(clipped[0].depth,.1);assert.ok(clipped.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)),'near-plane crossing clips safely');
console.log('Dolly camera: film timing, smooth/linear paths, rotation wrap, disable/delete/undo, persistence, camera pose and near-plane clipping passed.');

const recorded = new Path(0,1000);
const early=recorded.set(0,pose(-1)),overlap=recorded.set(100,pose(1)),inside=recorded.set(110,pose(2)),future=recorded.set(300,pose(3));
recorded.toggle(inside.id,false);recorded.toggle(future.id,false);
recorded.set(700,pose(7));recorded.remove(recorded.keys.at(-1).id);
const original=plain(recorded.serialize()),deletedBefore=plain(recorded.deleted),nextBefore=recorded.nextId;
const take=new MovementRecording(recorded,100,pose(20));
assert.equal(recorded.keys.length,4,'starting replaces only the key at the capture time');
assert.equal(recorded.keys.find(k=>k.id===future.id).enabled,false,'future disabled key preserved');
assert.equal(take.capture(100,pose(99)),false,'paused film does not add or overwrite samples');
assert.equal(take.capture(114,pose(21)),false,'sampling cadence follows film ticks');
assert.equal(take.capture(115,pose(22)),true);
assert.ok(!recorded.keys.some(k=>k.id===inside.id),'recording replaces keys inside the captured interval');
assert.ok(recorded.keys.some(k=>k.id===early.id)&&recorded.keys.some(k=>k.id===future.id),'points outside the recording are untouched');
assert.equal(take.capture(190,pose(23,0,2,1)),true,'late frame captures one observed pose');
assert.equal(take.samples.length,3,'does not fabricate intermediate frames after a stall');
assert.throws(()=>take.capture(150,pose(24)),/backwards/);
take.capture(194,pose(25,0,2,2),true);
assert.equal(take.samples.at(-1).clock,194,'stop includes the exact final film time between sampling ticks');
take.capture(194,pose(26,0,2,2.5),true);
assert.equal(take.samples.length,4,'stopping at the same time updates rather than duplicates');
near(take.samples.at(-1).azimuth,2.5);near(take.samples.at(-1).position[0],26);
const restoredRecord=new Path(0,1000);restoredRecord.restore(plain(recorded.serialize()));
assert.deepEqual(plain(restoredRecord.serialize()),plain(recorded.serialize()),'recorded points use the normal editable persistent schema');
take.undo();assert.deepEqual(plain(recorded.serialize()),original,'undo restores replaced poses, disabled points and motion');
assert.deepEqual(plain(recorded.deleted),deletedBefore);assert.equal(recorded.nextId,nextBefore);
const full=new Path(0,10000);for(let i=0;i<200;i++)full.set(i*40,pose(i));
const fullBefore=plain(full.serialize());assert.throws(()=>new MovementRecording(full,10,pose(0)),/limit/);
assert.deepEqual(plain(full.serialize()),fullBefore,'capacity failure leaves an existing path intact');
const fullTake=new MovementRecording(full,0,pose(9)),oneSample=plain(full.serialize());
assert.throws(()=>fullTake.capture(15,pose(10)),/limit/);
assert.deepEqual(plain(full.serialize()),oneSample,'capacity failure does not partially replace a range');
fullTake.undo();assert.deepEqual(plain(full.serialize()),fullBefore);
console.log('Movement recording: film-clock cadence, holds, rotation, range replacement, final pose, undo, persistence and capacity passed.');
const spaced = new Path(0,1000), spacedTake = new MovementRecording(spaced,0,pose(0),120);
assert.equal(spacedTake.capture(119,pose(1)),false,'custom two-second interval waits 120 film ticks');
assert.equal(spacedTake.capture(120,pose(2)),true);
assert.equal(spacedTake.capture(239,pose(3)),false);
spacedTake.capture(245,pose(4),true);
assert.deepEqual(plain(spaced.keys.map(k=>k.clock)),[0,120,245],'custom spacing still includes the exact final pose');
for(const interval of [0,-1,NaN,Infinity]) assert.throws(()=>new MovementRecording(spaced,300,pose(5),interval),/positive recording interval/);
console.log('Custom recording intervals: wider spacing, final pose and invalid input passed.');
