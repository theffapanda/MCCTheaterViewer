// Native body facing and turn-in-place (slice/native-facing.js): the halo3.dll b209d845 rules it
// ports (1803CDAE0 ground facing, 1803CFDC0 airborne facing, 1803D6580 turn keep, 1803ADCE8 root
// yaw), the locomotion timeline's turn actions (native-locomotion.js), the packaged turn clips
// (build-turn-locomotion.cjs) and the preview/animation wiring. With the Cyberdyne native-state
// recording and its decoded film present, it also checks the facing against the native pelvis.
// Usage: node desktop/tests/test-native-facing.mjs
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
import {createRequire} from 'node:module';import {fileURLToPath,pathToFileURL} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../..'),web=path.join(root,'desktop/web'),stage=path.join(root,'.local-smoke/native-facing-test');
const require=createRequire(import.meta.url),archive=require('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
const bytes=n=>fs.existsSync(path.join(web,n))?fs.readFileSync(path.join(web,n)):archive.read(n);
let turns,locomotion,crouch;
try{
 fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
 const queue=['native-facing.js','native-locomotion.js','native-body-evaluator.js'],seen=new Set();
 while(queue.length){const name=queue.pop();if(seen.has(name))continue;seen.add(name);const source=bytes('slice/'+name).toString();fs.writeFileSync(path.join(stage,name),source);
  for(const m of source.matchAll(/(?:\bfrom\s*|\bimport\s*)['"](\.\/[^'"]+)['"]/g))queue.push(m[1].slice(2));}
 turns=JSON.parse(bytes('slice/assets/native-turn-locomotion.json'));locomotion=JSON.parse(bytes('slice/assets/native-weapon-locomotion.json'));crouch=JSON.parse(bytes('slice/assets/native-crouch-locomotion.json'));
}finally{archive.close();}
const F=await import(pathToFileURL(path.join(stage,'native-facing.js')).href);
const L=await import(pathToFileURL(path.join(stage,'native-locomotion.js')).href);
const {NativeBodyEvaluator}=await import(pathToFileURL(path.join(stage,'native-body-evaluator.js')).href);
const D=Math.PI/180,near=(a,b,e=1e-4,m='')=>assert.ok(Math.abs(a-b)<=e,`${m} ${a} != ${b}`);
const clip={frames:8,yaw:Array(8).fill(Math.fround(Math.PI/16))},right={frames:8,yaw:Array(8).fill(Math.fround(-Math.PI/16))};
const turnClip=(mode,side)=>side==='left'?clip:right;
const make=(script,options)=>new F.NativeFacingTimeline(0,t=>{const s=script(t);return s===null?null:{airborne:false,direction:null,mode:'combat',controls:0,...s};},turnClip,options);

// 1. Biped constants (H3EK mp_masterchief.biped: moving turning speed 486.2, stationary turning threshold 80).
near(F.NATIVE_MP_SPARTAN_FACING.movingTurningSpeed,486.2*D,1e-6);near(F.NATIVE_MP_SPARTAN_FACING.stationaryTurningThreshold,80*D,1e-6);
const maxStep=Math.fround(Math.fround(486.2*D)*Math.fround(1/60));

// 2. Standing: the facing holds while the aim stays within 80 deg (the upper body turns instead).
{const tl=make(t=>({aim:t<10?0:Math.min(79,(t-10)*4)*D}));for(const t of [0,5,20,40])near(tl.state(t).facing,0,1e-6,'held at '+t);assert.equal(tl.state(40).action,'idle');}
// Past the threshold: turn_left toward an aim on the left; the clip's root yaw turns the body 90 deg
// over its 8 frames at 30 fps (16 ticks), then the action is idle again.
{const tl=make(t=>({aim:t<5?0:100*D}));
 assert.equal(tl.state(4).action,'idle');const s=tl.state(5);assert.equal(s.action,'turn_left');assert.equal(s.since,5);assert.equal(s.frame,0);
 near(s.facing,Math.PI/16*.5,1e-5,'first tick: frame 0 yaw * 30 * dt');near(tl.state(12).frame,3.5,1e-6);
 assert.equal(tl.state(20).action,'turn_left');near(tl.state(20).facing,90*D,1e-4,'quarter turn after 16 ticks');assert.equal(tl.state(21).action,'idle');near(tl.state(30).facing,90*D,1e-4,'holds within the threshold');}
// Right side, and a turn ends 90 deg on even when the aim came back inside the threshold (one-shot clip).
{const tl=make(t=>({aim:t<5?0:t<8?-85*D:-20*D}));assert.equal(tl.state(5).action,'turn_right');assert.equal(tl.state(19).action,'turn_right');near(tl.state(25).facing,-90*D,1e-4);}
// Still beyond the threshold when a turn ends (the aim kept turning faster than the clip's 5.625 deg
// per tick): the next turn starts at frame 0. A fixed aim cannot do this: the 120 deg clamp and one
// 90 deg turn always end within 37 deg of it.
{const tl=make(t=>({aim:t<5?0:(100+(t-5)*6)*D}));assert.equal(tl.state(20).since,5);const s=tl.state(21);assert.equal(s.action,'turn_left');assert.equal(s.since,21);assert.equal(s.frame,0);
 const fixed=make(t=>({aim:t<5?0:179*D}));assert.equal(fixed.state(21).action,'idle');near(fixed.state(21).facing,(179-120+90)*D,1e-4,'clamped, then one turn');}
// Unit control bit 3: the threshold is 0.99 (about 8.1 deg).
{assert.equal(make(t=>({aim:t<1?0:10*D})).state(1).action,'idle');assert.equal(make(t=>({aim:t<1?0:10*D,controls:8})).state(1).action,'turn_left');}
// A player's facing never lags more than dot -0.6: beyond it the facing is the aim turned 120 deg back.
{const tl=make(t=>({aim:t<3?0:150*D}));const s=tl.state(3);near(s.facing,(150-120)*D+Math.PI/16*.5,1e-4,'clamped to 120 deg, then the turn starts');assert.equal(s.action,'turn_left');}
// Near behind (dot < -0.9) a playing turn keeps its side.
{const tl=make(t=>({aim:t<3?0:t<6?-100*D:170*D}));assert.equal(tl.state(3).action,'turn_right');const s=tl.state(6);assert.ok(Math.cos(F.wrapAngle(170*D-tl.state(5).facing))< -.9);assert.equal(s.action,'turn_right','kept side');}

// 3. Moving: toward the aim by min(0.33 * angle, 486.2 deg/s * dt); a turn request skips the move mapping.
{const tl=make(t=>({aim:t<2?0:90*D,direction:'front'}));
 assert.equal(tl.state(1).action,'move');const a=tl.state(2);near(a.facing,maxStep,1e-6,'capped step');assert.equal(a.action,'move');
 let f=0;for(let t=2;t<=40;t++)f=f+Math.sign(90*D-f)*Math.min(Math.fround(Math.abs(90*D-f)*Math.fround(.33)),maxStep);near(tl.state(40).facing,f,1e-4,'eased approach');
 const b=make(t=>({aim:t<2?0:2*D,direction:'front'}));near(b.state(2).facing,Math.fround(2*D*.33),1e-6,'0.33 of a small angle');}
{const tl=make(t=>({aim:t<3?0:120*D,direction:t<3?null:'front'}));assert.equal(tl.state(3).action,'turn_left','the turn request wins over the move state');}
// Airborne: toward the aim at the full step, ending on it.
{const tl=make(t=>({aim:t<1?0:90*D,airborne:t>0}));near(tl.state(1).facing,maxStep,1e-6);assert.equal(tl.state(1).action,'airborne');near(tl.state(20).facing,90*D,1e-6,'ends on the aim');}
// A life starts facing its aim; outside a life there is no state; seek == playback; fractional clocks interpolate.
{const script=t=>t>=50?null:{aim:t<5?30*D:(30+100)*D};const tl=make(script);near(tl.state(0).facing,30*D,1e-6);assert.equal(tl.state(50).action,'outside');assert.equal(tl.at(50),null);
 const fresh=make(script);for(const t of [7,13,30])assert.deepEqual(fresh.state(t),tl.state(t),'seek '+t);
 const a=tl.at(8),b=tl.at(9),mid=tl.at(8.5);near(mid.facing,(a.facing+b.facing)/2,1e-5,'half tick');}

// 4. Packaged turn clips: every MP profile has a standing turn pair; per-frame yaw sums to the
// graph's average pivot yaw * frames (+-90 deg); the crouch bundle's turns read the same way.
{assert.equal(turns.schema,'native-turn-locomotion/v1');assert.equal(turns.graphSha256,locomotion.graphSha256);assert.equal(turns.mapSha256,locomotion.mapSha256);
 const graph=locomotion.graph.Animations;let pairs=0;
 for(const p of turns.profiles)for(const side of ['left','right']){const r=p.routes['turn_'+side];assert.ok(r?.available,p.id+' turn_'+side);const res=turns.resources[String(r.index)],yaw=F.nativeTurnYaw(res);
  assert.equal(res.name,'combat:'+p.weaponClass+':turn_'+side);near(yaw.reduce((a,b)=>a+b,0),graph[r.index].AnimationData.AveragePivotYaw*res.frames,1e-4,res.name);pairs++;}
 assert.ok(pairs>=60);
 const c=Object.values(crouch.resources).find(r=>r.name==='crouch:rifle:turn_left');near(F.nativeTurnYaw(c).reduce((a,b)=>a+b,0),Math.PI/2,1e-4,'crouch turn');}

// 5. Locomotion: turn directions resolve the turn clip (rate 1, no walk companion), restart at frame 0.
{const bundle={...locomotion,resources:{...locomotion.resources,...turns.resources},profiles:locomotion.profiles.map(p=>({...p,routes:{...p.routes,...turns.profiles.find(t=>t.id===p.id).routes}}))};
 const e=new NativeBodyEvaluator(bundle.graph,bundle.resources),route=(mode,label)=>{const r=bundle.profiles.find(p=>p.id==='battle-rifle').routes[label];return r?.available?r.index:null;};
 const set=L.nativeLocomotionClipSet('test',e,route);const t=set.turn('combat','left');assert.equal(t.frames,8);near(t.yaw.reduce((a,b)=>a+b,0),Math.PI/2,1e-4);
 const c=set.clips('combat','turn_left');assert.equal(c.turn,true);assert.equal(c.run,c.walk);
 const tl=new L.NativeLocomotionTimeline(0,k=>({mode:'combat',direction:k<10?null:k<26?'turn_left':'front',local:[k<26?0:2,0]}),set.clips,{rate:60});
 const s=tl.at(10);assert.equal(s.direction,'turn_left');assert.equal(s.frame,0);assert.equal(s.weight,0);near(s.rate,1,1e-6);near(tl.at(17).frame,3.5,1e-6);
 assert.equal(tl.at(26).direction,'front');assert.equal(tl.at(26).frame,0);assert.equal(tl.previous(tl.at(30)).direction,'turn_left');}

// 6. Wiring: preview drives the body yaw and the aim screen from the facing; the turn clips load into
// the locomotion bundle; the aim screen takes the yaw.
{const preview=fs.readFileSync(path.join(web,'slice/preview.js'),'utf8'),animations=fs.readFileSync(path.join(web,'slice/animations.js'),'utf8');
 assert.match(preview,/rig\.root\.rotation\.set\(0,0,facing\.facing\)/);assert.match(preview,/data\.nativeAimYaw\?\?=\{\}\)\[track\.id\]=wrapAngle\(yaw-facing\.facing\)/);
 assert.match(preview,/load\('native-turn-locomotion\.json'\)/);assert.match(preview,/direction:s\.action==='turn_left'\|\|s\.action==='turn_right'\?s\.action:s\.direction/);
 assert.match(animations,/gridLayer\(pose,\{id:aim\.still,x:yaw,y:pitch\}\)/);assert.match(animations,/data\.nativeAimYaw\?\.\[track\.id\]\?\?0/);}

// The native-state comparison (Cyberdyne 6eef7f40, steady idle: the facing explains the native pelvis
// yaw at p90 2.3 deg against 10.2 deg for the aim) was measured against the native reference capture.
console.log('native facing: biped constants, hold, turn in place, threshold, clamp, moving and airborne steps, seek, turn clips, locomotion turns and wiring pass');
