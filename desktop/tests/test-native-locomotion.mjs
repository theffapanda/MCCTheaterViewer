// Native base locomotion (slice/native-locomotion.js): the halo3.dll b209d845 rules it ports
// (1801DC8A4 movement direction, 232D40 walk/run targets, 232878 companion frame, 26CCDC easing,
// 26B840 advance) and the per-life timeline the pose and footstep paths share.
// Usage: node desktop/tests/test-native-locomotion.mjs
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
import {createRequire} from 'node:module';import {fileURLToPath,pathToFileURL} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../..'),web=path.join(root,'desktop/web'),stage=path.join(root,'.local-smoke/native-locomotion-test');
const require=createRequire(import.meta.url),archive=require('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
const bytes=n=>fs.existsSync(path.join(web,n))?fs.readFileSync(path.join(web,n)):archive.read(n);
let locomotion;
try{
 // Working-tree modules with their import closure (the slice runtime is packaged, not all checked in).
 fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
 const queue=['native-locomotion.js','native-body-evaluator.js','native-airborne-transition.js'],seen=new Set();
 while(queue.length){const name=queue.pop();if(seen.has(name))continue;seen.add(name);const source=bytes('slice/'+name).toString();fs.writeFileSync(path.join(stage,name),source);
  for(const m of source.matchAll(/(?:\bfrom\s*|\bimport\s*)['"](\.\/[^'"]+)['"]/g))queue.push(m[1].slice(2));}
 locomotion=JSON.parse(bytes('slice/assets/native-weapon-locomotion.json'));
}finally{archive.close();}
const T=await import(pathToFileURL(path.join(stage,'three.module.js')).href);
const L=await import(pathToFileURL(path.join(stage,'native-locomotion.js')).href);
const {NativeBodyEvaluator}=await import(pathToFileURL(path.join(stage,'native-body-evaluator.js')).href);
const near=(a,b,e=1e-5,m='')=>assert.ok(Math.abs(a-b)<=e,`${m} ${a} != ${b}`);

// 1. Movement direction (1801DC8A4..92C): dominant axis, x on a tie, +-0.0001 dead zone.
for(const [x,y,d] of [[1,0,'front'],[-1,0,'back'],[0,1,'left'],[0,-1,'right'],[.5,.5,'front'],[-.5,.5,'back'],[.4,-.6,'right'],[.00005,0,null],[0,-.0002,'right'],[0,0,null]])
 assert.equal(L.nativeMoveDirection(x,y),d,`direction ${x},${y}`);
// Film commands (filmThrottle, 5-bit; 15 is the centre). The action takes the command of tick - 2.
assert.equal(L.nativeCommandDirection({throttleX:30,throttleY:15}),'front');
assert.equal(L.nativeCommandDirection({throttleX:11,throttleY:2}),'right');
assert.equal(L.nativeCommandDirection({throttleX:15,throttleY:15}),null);
assert.equal(L.NATIVE_LOCOMOTION_COMMAND_DELAY,2);
assert.equal(L.nativeActionDirection({at:t=>t===8?{action:{throttleX:15,throttleY:30}}:null},10),'left');

// 2. Targets (232D40) on the installed rifle clips (walk_front 109 frames, move_front 20).
const route=(profile,label)=>{const r=locomotion.profiles.find(p=>p.id===profile)?.routes[label];return r?.available?r.index:null;};
const data=id=>locomotion.graph.Animations[id].AnimationData,speed=id=>Math.fround(data(id).AverageTranslationMagnitude*30);
const run=route('battle-rifle','move_front'),walk=route('battle-rifle','walk_front');
const rifle={runFrames:data(run).FrameCount,walkFrames:data(walk).FrameCount,runSpeed:speed(run),walkSpeed:speed(walk)};
assert.deepEqual([rifle.runFrames,rifle.walkFrames],[20,109]);near(rifle.walkSpeed,.13091,1e-4,'rifle walk speed');near(rifle.runSpeed,2.26207,1e-4,'rifle run speed');
const W=rifle.walkSpeed,R=rifle.runSpeed,ratio=20/109;
const target=s=>L.nativeLocomotionTarget(rifle,s);
// Walk regime: weight 1, rate c/W * runFrames/walkFrames, clamped up to 0.25 (always, for the rifle).
assert.deepEqual(target(.05),{weight:1,rate:.25});assert.deepEqual(target(0),{weight:1,rate:.25});assert.deepEqual(target(W),{weight:1,rate:.25});
// Blend regime: weight (1-t)^2, rate 1 - (1 - ratio)(1-t)^2.
{const t=(1-W)/(R-W),u=(1-t)**2,g=target(1);near(g.weight,u,1e-5,'blend weight');near(g.rate,1-(1-ratio)*u,1e-5,'blend rate');}
// Run regime: weight 0, rate c/R; c is capped at 1.2R, the rate at 1.2.
{const g=target(2.5);assert.equal(g.weight,0);near(g.rate,2.5/R,1e-5,'run rate');}
assert.deepEqual(target(3),{weight:0,rate:Math.fround(1.2)});
// Pistol-class walk (40 frames, 0.36 wu/s): the rate leaves the 0.25 floor above half the walk speed.
{const g=L.nativeLocomotionTarget({runFrames:20,walkFrames:40,runSpeed:2.262,walkSpeed:.36},.3);assert.equal(g.weight,1);near(g.rate,.3/.36*.5,1e-5,'pistol walk rate');}
// Degenerate clip pairs: weight 0, rate 1.
assert.deepEqual(L.nativeLocomotionTarget({...rifle,walkSpeed:0},1),{weight:0,rate:1});
assert.deepEqual(L.nativeLocomotionTarget({...rifle,runSpeed:W},1),{weight:0,rate:1});
// Heading speed: |axis . local velocity|.
near(L.nativeHeadingSpeed('back',[-2,.5]),2,1e-6);near(L.nativeHeadingSpeed('right',[.3,-1.5]),1.5,1e-6);
// 3. Companion frame (232878).
near(L.nativeCompanionFrame(20,109,10),54.5,1e-4);assert.equal(L.nativeCompanionFrame(20,109,19.9),108);assert.equal(L.nativeCompanionFrame(20,40,-1),0);

// 4. Timeline: restart at frame 0 on a new action, frame += rate * 0.5 per tick with the previous
// tick's rate, weight and rate eased by 0.25, no locomotion while airborne, a clip change keeps the
// ratio, and a fresh timeline gives the same state as one filled further (seek == playback).
const script=t=>t<140?{direction:'front',speed:R}:t<180?{direction:'left',speed:R}:t<184?null:t<200?{direction:'front',speed:R}:{direction:'front',speed:1};
const clipsFor=(mode,direction,t)=>t>=220?{...rifle,runFrames:30}:rifle;
const make=()=>new L.NativeLocomotionTimeline(100,t=>{const s=script(t);if(!s)return null;return {mode:'combat',direction:s.direction,local:s.direction==='left'?[0,s.speed]:[s.speed,0]};},clipsFor,{rate:60});
const tl=make();
{const s=tl.at(100);assert.equal(s.frame,0);assert.equal(s.weight,0);near(s.rate,1,1e-6);assert.equal(s.since,100);assert.equal(s.direction,'front');}
near(tl.at(101).frame,.5,1e-6);near(tl.at(120).frame,10,1e-4);near(tl.at(120.5).frame,10.25,1e-4,'fractional clock');near(tl.at(139).frame,19.5,1e-3);
{const s=tl.at(140);assert.equal(s.direction,'left');assert.equal(s.frame,0);assert.equal(s.since,140);const p=tl.previous(tl.at(150));assert.equal(p.tick,139);assert.equal(p.direction,'front');}
{const s=tl.at(181);assert.equal(s.key,'none');assert.equal(s.direction,null);}
{const s=tl.at(184);assert.equal(s.since,184);assert.equal(s.frame,0);assert.equal(tl.previous(s).key,'none');}
{const a=tl.at(199),b=tl.at(200),g=target(1);near(b.weight,a.weight+(g.weight-a.weight)*.25,1e-6,'eased weight');near(b.rate,a.rate+(g.rate-a.rate)*.25,1e-6,'eased rate');}
{const a=tl.at(219),b=tl.at(220),next=Math.fround(a.frame+Math.fround(a.rate*.5))%20;
 assert.equal(b.frame,Math.fround(Math.min(1,Math.fround(next/19))*29),'26B1A0 / 26B250 class change keeps the native ratio');}
// The normalized setter clamps at the last frame, including single-frame clips.
for(const [oldCount,newCount,change,expected] of [[20,30,9,Math.fround(Math.fround(4.5/19)*29)],[20,30,39,29],[1,30,1,29],[20,1,9,0],[20,20,39,19]]){
 const t=new L.NativeLocomotionTimeline(0,()=>({mode:'combat',direction:'front',local:[2,0]}),(m,d,tick)=>({run:tick<change?1:2,walk:3,runFrames:tick<change?oldCount:newCount,walkFrames:40,runSpeed:2,walkSpeed:.2}));
 assert.equal(t.at(change).frame,expected,`native remap ${oldCount} -> ${newCount} at ${change}`);
}
{const fresh=make();for(const t of [150,183,205,260])assert.deepEqual(fresh.at(t),tl.at(t),'seek state '+t);}
assert.equal(tl.at(99),null);
// Crossfade weight after a change (unit state-change time 8/30 s, one tick in).
near(L.nativeLocomotionBlend({since:140},140,60,Math.fround(8/30)),1/16,1e-6);assert.equal(L.nativeLocomotionBlend({since:140},156,60,Math.fround(8/30)),1);

// 5. Pose: run at the frame, walk companion at the mapped frame by the walk weight, idle without a
// move action, root x/y from the ground pose, and the captured blend after a change in one mode.
{const nodes=[{name:'root',parent:-1},{name:'thigh',parent:0}];
 const pose=(angle,x=0)=>({nodes,poses:[{p:new T.Vector3(x,0,1),q:new T.Quaternion(),s:1},{p:new T.Vector3(),q:new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),angle),s:1}]});
 const used=[];const base=(mode,id,frame)=>{used.push([id,+frame.toFixed(3)]);return pose(id==='run'?frame/10:2+frame/100,5);};
 const mix=(a,b,w)=>{for(let i=0;i<a.poses.length;i++){a.poses[i].q.slerp(b.poses[i].q,w);a.poses[i].p.lerp(b.poses[i].p,w);}return a;};
 const clone=p=>({...p,poses:p.poses.map(x=>({p:x.p.clone(),q:x.q.clone(),s:x.s}))});
 const blend=(c,a,w)=>{for(let i=0;i<a.poses.length;i++)a.poses[i].q.copy(c.poses[i].q.clone().slerp(a.poses[i].q,w));return a;};
 const fake={rate:60,previous:s=>s.since>0?{key:'combat:idle',mode:'combat',direction:null,since:0}:null};
 const state={key:'combat:front',mode:'combat',direction:'front',clips:{run:'run',walk:'walk',runFrames:20,walkFrames:40},frame:4,weight:.5,since:10};
 const ground=pose(0,.25),idle=()=>pose(-1);
 const out=L.nativeLocomotionPose(fake,state,40,{base,idle,ground:()=>ground,mix,clone,blend,seconds:Math.fround(8/30)});
 assert.deepEqual(used,[['run',4],['walk',8]],'run frame and mapped walk frame');
 assert.equal(out.poses[0].p.x,.25,'root x from the ground pose');
 const angle=q=>2*Math.atan2(Math.hypot(q.x,q.y,q.z),q.w);
 near(angle(out.poses[1].q),(.4+2.08)/2,1e-4,'walk weight 0.5');
 const early=L.nativeLocomotionPose(fake,{...state},10,{base,idle,ground:()=>ground,mix,clone,blend,seconds:Math.fround(8/30)});
 const expected=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),-1).slerp(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),(.4+2.08)/2),1/16);
 near(early.poses[1].q.angleTo(expected),0,1e-4,'captured idle blend on the first tick');}

// Interrupted transitions preserve the entire outgoing blend. A sequential
// captured-pose reference is independent of the runtime's backwards walk/cache.
{
 const nodes=[{name:'root',parent:-1},{name:'thigh',parent:0}];
 const pose=(angle,x=0)=>({nodes,poses:[{p:new T.Vector3(x,0,0),q:new T.Quaternion(),s:1},{p:new T.Vector3(),q:new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),angle),s:1}]});
 const clone=p=>({...p,poses:p.poses.map(v=>({p:v.p.clone(),q:v.q.clone(),s:v.s}))});
 // Independent reference blend into a caller-owned outgoing copy.
 const mix=(a,b,w)=>{for(let i=0;i<a.poses.length;i++){a.poses[i].q.slerp(b.poses[i].q,w);a.poses[i].p.lerp(b.poses[i].p,w);}return a;};
 const capturedBlend=(a,b,w)=>mix(a,b,w),seconds=Math.fround(8/30);
 const make=()=>new L.NativeLocomotionTimeline(0,t=>({mode:'combat',direction:t<10?null:Math.floor((t-10)/4)%2?'left':'front',local:[2,2]}),(m,d)=>({run:d,walk:d,runFrames:20,walkFrames:20,runSpeed:2,walkSpeed:0}));
 let baseCalls=0;
 const options={base:(m,id,frame)=>{baseCalls++;return pose((id==='front'?1:-1)+frame*.001);},idle:s=>pose(s.clock*.0001),ground:s=>pose(0,s.clock*.0001),mix,clone,blend:capturedBlend,seconds,cacheOwner:{}};
 const raw=s=>{if(!s.direction)return options.idle(s);const p=options.base(s.mode,s.clips.run,s.frame);p.poses[0].p.x=s.clock*.0001;return p;};
 const timeline=make(),expected=new Map();let last=null,captured=null,since=-1;
 for(let tick=0;tick<=1200;tick++){
  const s=timeline.at(tick);if(s.since!==since){captured=last&&clone(last);since=s.since;}
  const weight=L.nativeLocomotionBlend(s,tick,60,seconds),p=raw(s);
  last=captured&&weight<1?capturedBlend(clone(captured),p,weight):p;
  if([13,14,101,301,701,1200].includes(tick))expected.set(tick,clone(last));
  const actual=L.nativeLocomotionPose(timeline,s,tick,options);
  near(actual.poses[1].q.angleTo(last.poses[1].q),0,1e-6,'sequential interrupted blend '+tick);
  near(actual.poses[0].p.x,last.poses[0].p.x,1e-9,'captured root '+tick);
  // Render/aim layers can mutate returned poses; cached snapshots must own storage.
  actual.poses[1].q.identity();actual.poses[0].p.x=999;
 }
 for(const tick of [1200,14,701,13,101,301]){
  const actual=L.nativeLocomotionPose(timeline,timeline.at(tick),tick,options),cold=make();
  const fresh=L.nativeLocomotionPose(cold,cold.at(tick),tick,options);
  near(actual.poses[1].q.angleTo(expected.get(tick).poses[1].q),0,1e-6,'seek after cache eviction '+tick);
  near(fresh.poses[1].q.angleTo(actual.poses[1].q),0,1e-6,'cold seek '+tick);
 }
 // A long uninterrupted chain must not recurse through JS call frames. Once
 // reconstructed, another sample of the same edge evaluates only the current clip.
 const long=make();L.nativeLocomotionPose(long,long.at(50000),50000,options);baseCalls=0;
 L.nativeLocomotionPose(long,long.at(50000),50000,options);assert.equal(baseCalls,1,'warm capture does not replay history');
}

// 6. Airborne gate: the probe runs on ticks with vertical speed and after airborne ticks.
{const probed=[];const gate=L.nativeAirborneGate((p,v,t)=>{probed.push(t);return t>=5&&t<8;});
 const vz=[0,0,0,0,0,2,1,-1,0,0],result=vz.map((z,t)=>gate([0,0,0],[0,0,z],t));
 assert.deepEqual(result,[false,false,false,false,false,true,true,true,false,false]);assert.deepEqual(probed,[5,6,7,8]);}

// 7. Installed clip sets: every MP profile with move routes has its walk companion in the same graph.
{const evaluator={graph:locomotion.graph,resources:new Map(Object.values(locomotion.resources).map(r=>[r.index,r]))};
 let pairs=0;for(const p of locomotion.profiles){const set=L.nativeLocomotionClipSet('test:'+p.id,evaluator,(mode,label)=>route(p.id,label));
  for(const d of L.NATIVE_LOCOMOTION_DIRECTIONS){if(route(p.id,'move_'+d)==null)continue;const c=set.clips('combat',d);assert.ok(c,`${p.id} ${d} walk companion`);assert.ok(c.walkSpeed>0&&c.runSpeed>c.walkSpeed,`${p.id} ${d} speeds`);pairs++;}}
 assert.ok(pairs>=100,'installed move/walk pairs '+pairs);}
// The real evaluator samples both clips.
{const e=new NativeBodyEvaluator(locomotion.graph,locomotion.resources);assert.ok(e.resources.get(run).frames===20&&e.resources.get(walk).frames===109);}
// 8. Landing class and length (3CF7B8; H3EK mp_masterchief.biped: max soft/hard landing time 0.6/0.1 s,
// minimum soft/hard landing velocity 0.5/3.8, maximum hard landing velocity 10).
assert.deepEqual(L.NATIVE_MP_SPARTAN_LANDING,{maxSoftTime:.6,maxHardTime:.1,minSoftSpeed:.5,minHardSpeed:3.8,maxHardSpeed:10});
// Native-state 0a97601a, Cyberdyne slot 1 tick 9226: unit +0x554 = 2.940183 -> soft, t = 2.440183/3.3, 0.4437 s = 27 ticks.
{const s=L.nativeLandingState(2.940183);assert.equal(s.type,'soft');assert.equal(s.ticks,27);near(s.ratio,2.440183/3.3,1e-6,'soft ratio');}
assert.equal(L.nativeLandingState(2.940183,L.NATIVE_MP_SPARTAN_LANDING,30).ticks,13,'30 Hz rounding');
for(const v of [.4,0,-1,NaN])assert.deepEqual(L.nativeLandingState(v),{type:'none',ticks:0,ratio:0},'no landing '+v);
assert.deepEqual(L.nativeLandingState(.5),{type:'soft',ticks:0,ratio:0},'minimum soft speed');
assert.equal(L.nativeLandingState(3.79).ticks,36,'soft upper end');
// Hard: t = v/(10 - 3.8), no minHard subtraction; 0.1 s at most = 6 ticks (Cyberdyne hard landings 3.86..6.57 wu/s: 4..6).
{const h=L.nativeLandingState(3.8);assert.equal(h.type,'hard');near(h.ratio,3.8/6.2,1e-6,'hard ratio');assert.equal(h.ticks,4);}
assert.equal(L.nativeLandingState(4.29).ticks,4);assert.equal(L.nativeLandingState(5.117).ticks,5);assert.equal(L.nativeLandingState(6.566).ticks,6);
assert.deepEqual(L.nativeLandingState(20),{type:'hard',ticks:6,ratio:1});
// A divisor <= 0 leaves no landing state (3CF986); the length is capped at 127 ticks (3CF9BB).
assert.equal(L.nativeLandingState(5,{...L.NATIVE_MP_SPARTAN_LANDING,maxHardSpeed:3.8}).type,'none');
assert.equal(L.nativeLandingState(3,{...L.NATIVE_MP_SPARTAN_LANDING,maxSoftTime:10}).ticks,127);
assert.throws(()=>L.nativeLandingState(2,L.NATIVE_MP_SPARTAN_LANDING,0),/tick rate/);
// The local 0F3A88 rounding matches native-airborne-transition.js nativeSecondsToTicks over the whole speed range.
{const {nativeSecondsToTicks}=await import(pathToFileURL(path.join(stage,'native-airborne-transition.js')).href),B=L.NATIVE_MP_SPARTAN_LANDING,f=Math.fround;
 for(let v=.5;v<12;v+=.01){const s=L.nativeLandingState(v);if(s.type==='none')continue;
  for(const rate of [30,60])assert.equal(L.nativeLandingState(v,B,rate).ticks,Math.min(127,nativeSecondsToTicks(f(f(s.type==='soft'?B.maxSoftTime:B.maxHardTime)*s.ratio),rate)),'0F3A88 rounding at '+v);}}
console.log('native locomotion: direction, walk/run targets, companion frame, timeline, pose blend, airborne gate, installed clip sets and landing class pass');
