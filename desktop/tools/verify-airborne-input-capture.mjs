// Development-only retail capture verifier. It never enables the playback fallback.
import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),args=process.argv.slice(2),flag=(key,fallback)=>{const i=args.indexOf(key);return i<0?fallback:args[i+1];};
const directory=path.resolve(flag('--capture','.local-smoke/airborne-inputs-20261103/guardian/state'));
const reader=require(path.resolve(flag('--reader','.local-smoke/airborne-inputs-20261103/airborne-state-reader.cjs')));
const load=async name=>import('data:text/javascript;base64,'+fs.readFileSync('desktop/web/slice/'+name).toString('base64'));
const A=await load('native-airborne-phase.js'),M=await load('native-airborne-transition.js'),S=await load('native-character-support.js'),f=Math.fround;
const stream=reader.openNativeState(directory),events=fs.readFileSync(path.join(directory,'airborne-inputs.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
const snapshots=new Map();for(let i=0;i<stream.records;i++){const r=stream.readAt(i);snapshots.set(r.filmCursor,r);}
const failures=[],predictions=[],phases=[],landings=[],falls=[],supportResults=[],outsideSnapshotWindow=[];let maxSupportNormalError=0;
const fail=(kind,event,details)=>failures.push({kind,cursor:event.filmCursor,datum:event.datum,...details});
const vector=(hex,offset)=>[0,4,8].map(o=>Buffer.from(hex,'hex').readFloatLE(offset+o));
const motor=hex=>{const b=Buffer.from(hex,'hex');return {program:b.readInt32LE(0),phase:b.readFloatLE(12),target:b.readFloatLE(16),remaining:b.readFloatLE(20),predictionCounter:b.readInt32LE(24)};};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const byPrediction=new Map();for(const e of events)if(e.predictionId){let group=byPrediction.get(e.predictionId);if(!group)byPrediction.set(e.predictionId,group=[]);group.push(e);}
for(const e of events.filter(e=>e.kind==='prediction')){
 const group=byPrediction.get(e.predictionId),position=group.find(e=>e.kind==='prediction-position')?.position.map(f),velocity=group.find(e=>e.kind==='prediction-velocity')?.velocity.map(f),traces=group.filter(e=>e.kind==='trace'),snapshot=snapshots.get(e.filmCursor);
 if(!snapshot){fail('prediction-snapshot',e,{});continue;}let index=0;
 const actual=A.nativeAirbornePredictLanding({position,velocity,gravity:snapshot.gameTime.gravity,horizon:f(e.horizon),traceSegment:input=>{
  const trace=traces[index++];if(!trace){fail('extra-trace',e,{index});return null;}
  if(!same(input.start,trace.start.map(f))||!same(input.displacement,trace.displacement.map(f)))fail('trace-input',e,{index,actual:input,expected:{start:trace.start.map(f),displacement:trace.displacement.map(f)}});
  if(trace.flags!==e.flags||trace.exclude!==e.datum||trace.a2!==0||trace.a6!==-1||trace.a7!==-1)fail('trace-filter',e,{index,trace});
  return trace.hit?vector(trace.result,8):null;
 }});
 const expected=e.accepted?f(e.time):null;if(actual!==expected||index!==traces.length)fail('prediction-result',e,{actual,expected,tracesUsed:index,recordedTraces:traces.length});
 predictions.push({cursor:e.filmCursor,datum:e.datum,position,velocity,gravity:snapshot.gameTime.gravity,horizon:f(e.horizon),flags:e.flags,traces:traces.map(t=>({start:t.start.map(f),displacement:t.displacement.map(f),hit:t.hit,hitPosition:t.hit?vector(t.result,8):null,kind:Buffer.from(t.result,'hex').readInt32LE(0),surface:Buffer.from(t.result,'hex').readInt32LE(0x48)})),expected});
}
for(const e of events.filter(e=>e.kind==='phase-velocity')){
 const s=snapshots.get(e.filmCursor),physics=events.find(p=>p.kind==='physics'&&p.gameTicks===e.gameTicks&&p.datum===e.datum);
 if(!s){outsideSnapshotWindow.push({kind:e.kind,cursor:e.filmCursor,datum:e.datum});continue;}
 // Phase runs before physics and any landing/reset in this same update.
 // Read its result at physics entry, while the motor still owns airborne slots.
 const after=physics?.before?.motor?motor(physics.before.motor):null;if(!after){fail('phase-result',e,{});continue;}
 const before=motor(e.unit.motor),prediction=events.find(p=>p.kind==='prediction'&&p.gameTicks===e.gameTicks&&p.datum===e.datum);let calls=0;
 const input={velocityZ:f(e.velocity[2]),gravity:s.gameTime.gravity,simulationDelta:s.gameTime.secondsPerTick,predictLanding:()=>{calls++;if(!prediction)fail('missing-prediction',e,{});return prediction?.accepted?f(prediction.time):null;}};
 const actual=A.nativeAirborneMotorStep(before,input),expected={phase:after.phase,target:after.target,remaining:after.remaining,predictionCounter:after.predictionCounter};
 if(!same(actual,expected)||calls!==Number(!!prediction))fail('phase-step',e,{actual,expected,calls,prediction:!!prediction,snapshotGameTicks:s.gameTicks,eventGameTicks:e.gameTicks});
 phases.push({cursor:e.filmCursor,datum:e.datum,before,input:{velocityZ:input.velocityZ,gravity:input.gravity,simulationDelta:input.simulationDelta,prediction:prediction?.accepted?f(prediction.time):null,predictionCalled:!!prediction},expected});
}
for(const e of events.filter(e=>e.kind==='physics'&&e.airborne)){
 const s=snapshots.get(e.filmCursor),after=s?.motors.find(m=>m.datum===e.datum);if(!s){outsideSnapshotWindow.push({kind:e.kind,cursor:e.filmCursor,datum:e.datum});continue;}if(!after){fail('landing-snapshot',e,{});continue;}
 const input={physicsUpdated:e.updated,physicsMode:Buffer.from(e.after.physics,'hex')[2],resultFlags:e.updated?Buffer.from(e.result,'hex').readUInt32LE(4):0};
 const decision=M.nativeLandingTransition(input),expected=after.program===0;
 if(!!decision!==expected)fail('landing-gate',e,{input,decision,expectedProgram:after.program});
 landings.push({cursor:e.filmCursor,datum:e.datum,input,expectedProgram:after.program});
}
for(const e of events.filter(e=>e.kind==='fall')){
 const s=snapshots.get(e.filmCursor);if(!s){outsideSnapshotWindow.push({kind:e.kind,cursor:e.filmCursor,datum:e.datum});continue;}
 // This capture's biped definition is read from each support call (+0x44
 // ground block; ScaleAirborneReactionTime at physics-definition +0x78).
 const support=events.find(p=>p.kind==='support'&&p.gameTicks===e.gameTicks&&p.datum===e.datum);
 if(e.unit.airborneReactionScale==null&&!support?.definition){falls.push({cursor:e.filmCursor,datum:e.datum,unverified:'no native definition in this update'});continue;}
 const physics=Buffer.from(e.unit.physics,'hex'),input={objectFlags:Buffer.from(e.unit.objectFlags,'hex').readUInt32LE(0),physicsFlags:physics.readUInt16LE(0),physicsMode:physics[2],unsupportedTicks:Buffer.from(e.unit.motor,'hex').readInt8(0x1d),airborneReactionScale:e.unit.airborneReactionScale!=null?f(e.unit.airborneReactionScale):Buffer.from(support.definition,'hex').readFloatLE(0x78),ticksPerSecond:Math.round(1/s.gameTime.secondsPerTick)};
 const actual=M.nativeFallTransition(input);if(actual!==e.accepted)fail('fall-gate',e,{actual,expected:e.accepted,input});falls.push({cursor:e.filmCursor,datum:e.datum,input,expected:e.accepted});
}
for(const e of events.filter(e=>e.kind==='support')){
 const unverified=reason=>supportResults.push({cursor:e.filmCursor,datum:e.datum,unverified:reason});
 if(!e.contacts?.cachedBodyMotion||e.contacts.groups!==1){unverified('cached body motion or single body group unavailable');continue;}
 const b=Buffer.from(e.input,'hex'),state=Buffer.from(e.before,'hex'),definition=Buffer.from(e.definition,'hex'),raw=Buffer.from(e.contacts.raw,'hex'),contacts=[];
 const island=events.find(p=>p.kind==='support-island'&&p.gameTicks===e.gameTicks&&p.datum===e.datum);
 if(!island){unverified('island result unavailable');continue;}
 let missingNormal=false;
 for(let i=0;i<e.contacts.count;i++){const p=i*0x44;if(raw.readUInt16LE(p+0x3e)&2)continue;const hex=raw.subarray(p,p+0x44).toString('hex'),normal=vector(hex,0x24),geometry=raw.readInt32LE(p),transform=events.find(t=>t.kind==='support-contact-normal'&&t.gameTicks===e.gameTicks&&t.datum===e.datum&&t.contact===hex);
  // The native bypass does not examine contacts and invokes no normal lookup.
  const bypass=(b.readUInt32LE(0x18)&4)||(b.readUInt32LE(0x18)&3)===1||(b.readUInt32LE(0x18)&0x18);
  if(geometry!==-1&&!transform&&!bypass)missingNormal=true;
  contacts.push({normal,transformedNormal:transform?transform.normal.map(f):normal,distance:raw.readFloatLE(p+0x30),flags:raw[p+0x40],object:raw.readInt32LE(p+0x14),body:raw.readInt32LE(p+0x10)});
 }
 if(missingNormal){unverified('native transformed contact normal unavailable');continue;}
 const input={flags:b.readUInt32LE(0x18),contextField0C:b.readInt32LE(0xc),up:vector(e.input,0x28),motion:vector(e.input,0x34),motionScale:b.readFloatLE(0x40),throttle:vector(e.input,0x40),bodyMotion:e.contacts.cachedBodyMotion.map(f),controllerVelocity:vector(e.before,0),previousNormal:vector(e.before,0x64),minimumNormalZ:definition.readFloatLE(0x60),specialEnabled:!!b[0x68],islandActive:island.active,resultFlags:1,contacts};
 if((input.flags&0xc0)||(state[0x63]&2)||contacts.some(c=>c.object!==-1||c.body!==-1||(c.flags&0x40))||b.readInt32LE(0x60)!==-1){unverified('outside unrotated static support contract');continue;}
 const actual=S.nativeStaticCharacterSupportResult(input),expectedFlags=Buffer.from(e.result,'hex').readUInt32LE(4),expectedNormal=vector(e.after,0x64);
 maxSupportNormalError=Math.max(maxSupportNormalError,...actual.normal.map((v,i)=>Math.abs(v-expectedNormal[i])));
 if(actual.resultFlags!==expectedFlags||actual.normal.some((v,i)=>v!==expectedNormal[i]))fail('support-result',e,{actual,expectedFlags,expectedNormal,input});
 supportResults.push({cursor:e.filmCursor,datum:e.datum,input,expectedFlags,expectedNormal});
}
let observerComparison=null;
if(flag('--baseline',null)){
 const baseline=reader.openNativeState(path.resolve(flag('--baseline')));observerComparison={playerStates:0,motorDifferences:0,positionDifferences:0,boneMatrixDifferences:0};
 if(baseline.index.engineSha256!==stream.index.engineSha256||baseline.index.filmSha256!==stream.index.filmSha256)throw Error('Baseline engine/film identity mismatch');
 for(let i=0;i<baseline.records;i++){const a=baseline.readAt(i),b=snapshots.get(a.filmCursor);if(!b)continue;
  for(const player of b.players){const oldPlayer=a.players.find(p=>p.index===player.index),ma=a.motors?.find(m=>m.datum===oldPlayer?.unitDatum),mb=b.motors?.find(m=>m.datum===player.unitDatum);if(!ma||!mb)continue;observerComparison.playerStates++;
   if(ma.program!==mb.program||ma.program===1&&['phase','target','remaining','predictionCounter'].some(k=>ma[k]!==mb[k]))observerComparison.motorDifferences++;
   const oa=a.objects.find(o=>o.datum===oldPlayer.unitDatum),ob=b.objects.find(o=>o.datum===player.unitDatum);if(!oa||!ob)throw Error('Missing baseline object');
   if(!same(oa.position,ob.position))observerComparison.positionDifferences++;
   if(Buffer.compare(Buffer.from(oa.nodes.buffer),Buffer.from(ob.nodes.buffer)))observerComparison.boneMatrixDifferences++;
  }
 }baseline.close();if(!observerComparison.playerStates||observerComparison.motorDifferences||observerComparison.positionDifferences||observerComparison.boneMatrixDifferences)failures.push({kind:'observer-perturbation',...observerComparison});
}
const out={scope:'Exact observed native inputs. Prediction math and gates are checked; trace hits and controller contacts remain native observations, not a film-only producer.',engineSha256:stream.index.engineSha256,filmSha256:stream.index.filmSha256,diagnostics:stream.index.diagnostics,counts:{predictions:predictions.length,traces:predictions.reduce((n,p)=>n+p.traces.length,0),phases:phases.length,landings:landings.length,falls:falls.filter(f=>!f.unverified).length,unverifiedFalls:falls.filter(f=>f.unverified).length,support:supportResults.filter(s=>!s.unverified).length,unverifiedSupport:supportResults.filter(s=>s.unverified).length},maxSupportNormalError,observerComparison,outsideSnapshotWindow,failures,predictions,phases,landings,falls,supportResults};
stream.close();const output=path.resolve(flag('--out','.local-smoke/airborne-inputs-20261103/verification.json'));fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(out,null,2));
console.log(JSON.stringify({counts:out.counts,failures:failures.length,examples:failures.slice(0,6)},null,2));if(failures.length)process.exitCode=1;
