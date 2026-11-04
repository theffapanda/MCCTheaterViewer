// Code audit against the currently packaged runtime, independent of screenshots.
// This intentionally reports known parity gaps rather than calling them passing tests.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),out=path.join(root,'.local-smoke/code-audit-20261103'),stage=path.join(out,'modules');
fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
const archive=createRequire(import.meta.url)('./asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
let preview,loco;
try{
 const queue=['animations.js','native-locomotion.js','native-channel-time.js','corpse-ragdoll-gate.js','playback-airborne.js','native-airborne-phase.js'],seen=new Set();
 while(queue.length){const name=queue.pop();if(seen.has(name))continue;seen.add(name);const source=archive.read('slice/'+name).toString();fs.writeFileSync(path.join(stage,name),source);for(const m of source.matchAll(/(?:\bfrom\s*|\bimport\s*)['"]\.\/([^'"]+)['"]/g))queue.push(m[1]);}
 preview=archive.read('slice/preview.js').toString();loco=JSON.parse(archive.read('slice/assets/native-weapon-locomotion.json'));
}finally{archive.close();}
const T=await import(pathToFileURL(path.join(stage,'three.module.js'))),L=await import(pathToFileURL(path.join(stage,'native-locomotion.js'))),C=await import(pathToFileURL(path.join(stage,'native-channel-time.js')));
const {OriginalAnimations,NATIVE_STATE_CHANGE_SECONDS}=await import(pathToFileURL(path.join(stage,'animations.js')));
const {blendDeathEntry}=await import(pathToFileURL(path.join(stage,'corpse-ragdoll-gate.js')));
const findings=[];

// The native normalized setter is independently traced to 26B1A0/26B250.
const clip={run:1,walk:2,runFrames:20,walkFrames:40,runSpeed:2,walkSpeed:.2};
const timeline=new L.NativeLocomotionTimeline(0,()=>({mode:'combat',direction:'front',local:[2,0]}),(mode,direction,t)=>t<9?clip:{...clip,run:3,runFrames:30});
const prior=timeline.at(8),requested=Math.fround(prior.frame+Math.fround(prior.rate*.5));
const nativeOld=C.nativeSilentSetFrame({flags:2},{frameCount:20,FrameEvents:[]},requested);
const expected=C.nativeSilentSetNormalized({flags:2},{frameCount:30,FrameEvents:[]},nativeOld.ratio).frame,actual=timeline.at(9).frame;
findings.push({id:'class-remap-normalization',actual,expected,absoluteFrameError:Math.abs(actual-expected),mismatch:actual!==expected});

// Use real installed rifle/pistol move/walk metadata. Two histories ending
// with the same weapon must not lose the phase integrated under the old one.
const clips=profile=>{const p=loco.profiles.find(p=>p.id===profile);assert(p);const run=p.routes.move_front.index,walk=p.routes.walk_front.index;const d=i=>loco.graph.Animations[i].AnimationData;return {run,walk,runFrames:d(run).FrameCount,walkFrames:d(walk).FrameCount,runSpeed:Math.fround(d(run).AverageTranslationMagnitude*30),walkSpeed:Math.fround(d(walk).AverageTranslationMagnitude*30)};};
const rifle=clips('battle-rifle'),pistol=clips('magnum'),inputs=()=>({mode:'combat',direction:'front',local:[.3,0]});
const history=new L.NativeLocomotionTimeline(0,inputs,(m,d,t)=>t<60?rifle:pistol),currentOnly=new L.NativeLocomotionTimeline(0,inputs,()=>pistol);
const past=history.at(60),recomputed=currentOnly.at(60);
findings.push({id:'weapon-history-not-wired',profileChangesAt:60,historyFrame:past.frame,currentWeaponForWholeLifeFrame:recomputed.frame,frameDifference:Math.abs(past.frame-recomputed.frame),fixedClipProviderPresent:preview.includes('},set.clips,{rate});')});

// Interrupt a partially blended directional action. Compare to retaining the
// outgoing evaluated pose, the contract used by the native transition consumer.
const nodes=[{name:'pelvis',parent:-1},{name:'thigh',parent:0}],pose=angle=>({nodes,poses:[{p:new T.Vector3(),q:new T.Quaternion(),s:1},{p:new T.Vector3(),q:new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),angle),s:1}]});
const clone=p=>({...p,poses:p.poses.map(x=>({p:x.p.clone(),q:x.q.clone(),s:x.s}))});
const turns=new L.NativeLocomotionTimeline(0,t=>({mode:'combat',direction:t<10?null:t<14?'front':'left',local:[2,2]}),(m,d)=>({...clip,run:d,walk:d}));
const options={base:(mode,id)=>pose(id==='front'?1:-1),idle:()=>pose(0),ground:()=>pose(0),mix:(a,b,w)=>blendDeathEntry(a,b,w),clone,blend:blendDeathEntry,seconds:NATIVE_STATE_CHANGE_SECONDS};
const outgoing=L.nativeLocomotionPose(turns,turns.at(13),13,options),incoming=turns.at(14),observed=L.nativeLocomotionPose(turns,incoming,14,options);
const continuous=blendDeathEntry(clone(outgoing),pose(-1),L.nativeLocomotionBlend(incoming,14,60,NATIVE_STATE_CHANGE_SECONDS));
findings.push({id:'interrupted-locomotion-transition',thighErrorDegrees:observed.poses[1].q.angleTo(continuous.poses[1].q)*180/Math.PI,outgoingFrame:13,incomingFrame:14});

// Hold the incoming pose constant and vary only an input used to reconstruct
// the old stance. A captured outgoing pose must not change with future input.
const library=new OriginalAnimations({clips:{}},{});
library.thirdPersonPose=(track,clock,data,velocity)=>{const p=pose(0);p.poses[1].p.x=data.nativeBodyStance[1].mode==='combat'?10:velocity.x;return p;};
const data={nativeBodyStance:{1:{mode:'combat',fromMode:'crouch',changeClock:100,rate:60}}};
const a=library.thirdPerson({id:1},101,data,{x:1},0).poses[1].p.x,b=library.thirdPerson({id:1},101,data,{x:2},0).poses[1].p.x;
findings.push({id:'stance-snapshot-uses-current-inputs',sameIncomingPose:10,currentInput1:a,currentInput2:b,outputDifference:Math.abs(b-a)});

// Airborne animation is stateful in native, including predicted time to impact.
// The live fallback collapses all unsupported locations at a velocity to one phase.
const A=await import(pathToFileURL(path.join(stage,'native-airborne-phase.js'))),P=await import(pathToFileURL(path.join(stage,'playback-airborne.js')));
const airborne={phase:.5,target:.5,remaining:0,predictionCounter:0};
const step=time=>A.nativeAirborneMotorStep(airborne,{velocityZ:-1,gravity:A.nativeDefaultGravity,simulationDelta:1/60,predictLanding:()=>time}).phase;
findings.push({id:'airborne-state-is-a-velocity-heuristic',playbackPhase:P.playbackAirborne([0,0,1],[0,0,-1],{contacts:()=>[]}).phase,nativePhaseNearImpact:step(.1),nativePhaseDistantImpact:step(1),classification:'known live-path approximation; native prediction inputs are not yet supplied'});

const report={schema:'mcc-animation-code-audit/v1',archive:JSON.parse(fs.readFileSync(path.join(root,'desktop/generated/assets-manifest.json'))).archiveSha256,scope:'Packaged code counterexamples and native channel math; not a native Guardian frame comparison',findings};
fs.writeFileSync(path.join(out,'animation-contracts.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
