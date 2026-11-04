// Historical inputs, composed transition snapshots and native route remapping.
// The sequential oracle retains last tick's displayed pose; it never invokes
// the history evaluator to construct its expected outgoing pose.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';
const root=process.cwd(),packaged=process.argv.includes('--packaged'),stage=path.join(root,packaged?'.local-smoke/body-animation-history-packaged-test':'.local-smoke/body-animation-history-test');
fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
const archive=createRequire(import.meta.url)('../tools/asset-archive.cjs').openArchive('desktop/generated/assets.zip');
try{const queue=['body-pose-history.js','native-locomotion.js','animations.js','elite-body-pose.js'],seen=new Set();while(queue.length){const n=queue.pop();if(seen.has(n))continue;seen.add(n);const file=path.join(root,'desktop/web/slice',n),s=!packaged&&fs.existsSync(file)?fs.readFileSync(file,'utf8'):archive.read('slice/'+n).toString();fs.writeFileSync(path.join(stage,n),s);for(const m of s.matchAll(/(?:\bfrom\s*|\bimport\s*)['"]\.\/([^'"]+)['"]/g))queue.push(m[1]);}}finally{archive.close();}
const load=n=>import(pathToFileURL(path.join(stage,n)).href),{BodyPoseHistory}=await load('body-pose-history.js'),L=await load('native-locomotion.js'),T=await load('three.module.js');
const {OriginalAnimations}=await load('animations.js');
const f=Math.fround,near=(a,b,e=1e-6)=>assert.ok(Math.abs(a-b)<=e,`${a} != ${b}`);
const weight=(t,edge)=>Math.min(1,Math.max(0,f(f((t-edge+1)/60)/f(8/30))));
const copy=p=>({v:p.v}),blend=(a,b,w)=>({v:a.v+(b.v-a.v)*w});
let evaluations=0;
const input=t=>t<0?null:{mode:Math.floor(t/5)%2?'crouch':'combat',fromMode:t<5?null:Math.floor(t/5)%2?'combat':'crouch',changeClock:Math.floor(t/5)*5,velocity:Math.sin(t/7),aim:Math.cos(t/11)};
const evaluate=(t,s)=>{evaluations++;return {v:(s.mode==='crouch'?10:1)+s.velocity*3+s.aim*2+t/10000};};
const make=()=>new BodyPoseHistory({stateAt:input,evaluate,copy,blend});
const expected=[],history=make();let outgoing=null,previous=null;
for(let t=0;t<1201;t++){const s=input(t);if(s.fromMode&&t===s.changeClock)outgoing=copy(previous);const raw=evaluate(t,s);previous=s.fromMode?blend(outgoing,raw,weight(t,s.changeClock)):raw;expected.push(copy(previous));near(history.at(t).v,previous.v);}
assert.ok(history.captures.size<=64);
for(const t of [0,599,2,1200,11,100,5,1199]){near(history.at(t).v,expected[t].v);near(make().at(t).v,expected[t].v);}
const exposed=history.at(1199);exposed.v=1e9;near(history.at(1199).v,expected[1199].v);
evaluations=0;history.at(1199);assert.equal(evaluations,1,'warm transition evaluates only incoming pose');
assert.ok(Number.isFinite(make().at(50000).v),'long interruption chain is iterative');
// Future aim/velocity and invocation order cannot move the outgoing snapshot.
const h=make(),a=h.at(13);h.at(200);near(h.at(13).v,a.v);
near(h.at(13.5).v,blend(expected[9],evaluate(13.5,input(13.5)),weight(13.5,10)).v);

// Class/type swap preserves active phase even with equal run IDs, and starts
// a blend even when both types share that resource. Swap back preserves history.
const rifle={run:1,walk:2,runFrames:20,walkFrames:40,runSpeed:2,walkSpeed:.2};
const pistol={...rifle,run:3,runFrames:30,walkFrames:50,walkSpeed:.4};
const sets=[{id:'rifle',stateKey:'rifle:br',clips:()=>rifle},{id:'pistol',stateKey:'pistol:hp',clips:()=>pistol},{id:'rifle-ar',stateKey:'rifle:ar',clips:()=>rifle}];
const selected=t=>t<60?sets[0]:t<75?sets[1]:t<90?sets[0]:sets[2];
const create=()=>new L.NativeLocomotionTimeline(0,t=>({mode:'combat',direction:'front',local:[.3,0],clipSet:selected(t)}),()=>{throw Error('Fixed current-weapon provider used');});
const timeline=create();const prior=timeline.at(59),swapped=timeline.at(60);
const advance=f(prior.frame+f(prior.rate*f(.5)))%20;
near(swapped.frame,f(f(advance/19)*29));assert.equal(swapped.since,60);assert.equal(swapped.clipSet,sets[1]);
assert.equal(timeline.at(75).since,75);assert.equal(timeline.at(90).since,90,'same clips, different weapon type still transitions');
for(const t of [100,80,59,60,75,4,90,76.5])near(timeline.at(t).frame,create().at(t).frame);
const fixed=new L.NativeLocomotionTimeline(0,()=>({mode:'combat',direction:'front',local:[.3,0]}),()=>pistol);
assert.ok(Math.abs(swapped.frame-fixed.at(60).frame)>1,'swap must not reintegrate life with the current weapon');
// Clip ids are local to a graph/evaluator, not globally unique; retain samplers.
const nodes=[{name:'root',parent:-1},{name:'leg',parent:0}],pose=x=>({nodes,poses:nodes.map((_,i)=>({p:new T.Vector3(i?x:0,0,0),q:new T.Quaternion(),s:1}))});
const own=p=>({...p,poses:p.poses.map(v=>({p:v.p.clone(),q:v.q.clone(),s:v.s}))});
const mixPose=(a,b,w)=>{a.poses.forEach((v,i)=>v.p.lerp(b.poses[i].p,w));return a;};
const old={id:'old',stateKey:'old',base:()=>pose(1),clips:()=>rifle},next={id:'new',stateKey:'new',base:()=>pose(9),clips:()=>rifle};
const graph=new L.NativeLocomotionTimeline(0,t=>({mode:'combat',direction:'front',local:[2,0],clipSet:t<20?old:next}),()=>null);
const p=L.nativeLocomotionPose(graph,graph.at(20),20,{base:()=>{throw Error('Current sampler used for historical clip');},idle:()=>pose(0),ground:()=>pose(0),mix:mixPose,clone:own,blend:mixPose,seconds:f(8/30)});
near(p.poses[1].p.x,1+(9-1)/16);
// Public body entry delegates to complete historical composition, while an
// accepted native channel retains precedence over reconstruction.
const library=new OriginalAnimations({clips:{}},{}),track={id:1};let calls=0;
library.thirdPersonPose=()=>pose(7);
const data={nativeBodyHistory:{pose:()=>{calls++;return pose(3);}}};
near(library.thirdPerson(track,8,data,new T.Vector3(),0).poses[1].p.x,3);
near(library.thirdPerson(track,8,{...data,nativeCharacterChannels:{1:{}}},new T.Vector3(),0).poses[1].p.x,7);assert.equal(calls,1);
// The actual Elite writer captures action layers as well as its stance base.
// A one-node authored clip isolates outgoing composition from interpolation.
const {applyEliteAnimatedPose}=await load('elite-body-pose.js');
const eliteClip=x=>({name:'idle',frameCount:2,values:new Float32Array([x,0,0,0,0,0,1,1,x,0,0,0,0,0,1,1])});
const eliteBundle={sourceMapHash:'fixture',values:new Float32Array(8),clips:{idle:eliteClip(1)}};
eliteBundle.crouchView={sourceMapHash:'fixture',values:new Float32Array(8),clips:{idle:eliteClip(10)}};
const newRig=()=>({data:{sourceMapHash:'fixture',bones:[{parent:-1}]},bones:[new T.Bone()]}),rig=newRig(),identity={};
const historicalInputs=t=>t<0?null:{clock:t,lifeStart:0,localVelocity:[0,0,0],stance:input(t),action:Math.sin(t)};
const options=(rig,t)=>({clock:t,track:identity,historyToken:identity,historicalInputs,applyAction:action=>{rig.bones[0].position.x+=action;}});
const nativeSequence=[];let prev=null,capturedElite=null;
for(let t=0;t<45;t++){const s=input(t);if(s.fromMode&&t===s.changeClock)capturedElite=prev;const raw=(s.mode==='crouch'?10:1)+Math.sin(t);prev=s.fromMode?capturedElite+(raw-capturedElite)*weight(t,s.changeClock):raw;nativeSequence.push(prev);applyEliteAnimatedPose(rig,eliteBundle,options(rig,t));near(rig.bones[0].position.x,prev);}
for(const t of [44,5,13,0,24]){const cold=newRig();applyEliteAnimatedPose(cold,eliteBundle,options(cold,t));near(cold.bones[0].position.x,nativeSequence[t]);applyEliteAnimatedPose(rig,eliteBundle,options(rig,t));near(rig.bones[0].position.x,nativeSequence[t]);}
// Actual retail-DLL observations, distinct from the synthetic history oracle.
// Remaining time is the captured post-update value. Reconstructing the input
// tests interpolation only; it does not validate a landing predictor or gate.
const phaseArchive=createRequire(import.meta.url)('../tools/asset-archive.cjs').openArchive('desktop/generated/assets.zip');
let phaseSource;try{phaseSource=packaged?phaseArchive.read('slice/native-airborne-phase.js').toString():fs.readFileSync('desktop/web/slice/native-airborne-phase.js','utf8');}finally{phaseArchive.close();}
const {nativeAirbornePhaseStep}=await import('data:text/javascript;base64,'+Buffer.from(phaseSource).toString('base64'));
const captured=JSON.parse(fs.readFileSync('desktop/tests/fixtures/native-airborne-phase-observations.json'));
assert.equal(captured.engineSha256,'b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63');
assert.equal(captured.observations.length,289);
for(const row of captured.observations){const remaining=row.remainingAfter<=0?0:f(row.remainingAfter+row.simulationDelta);assert.equal(nativeAirbornePhaseStep({phase:row.previousPhase,target:row.target,remaining},row.simulationDelta).phase,row.observedPhase,'Retail phase at cursor '+row.cursor+' slot '+row.slot);}
console.log('Body history: composed-pose oracle, interrupted crouches/actions, fractional/cold/backward seeks, bounded snapshots, mutation, 50,000 ticks, class/type swaps, graph samplers and native-channel precedence pass; 289 retail airborne interpolation observations match exactly (predictor and gates not certified).');
