'use strict';
// Replay exact viewer-captured operations through one isolated native helper.
// Usage and the recorded baseline are documented in docs/death-airborne-handoff-trace-2026-10-23.md.
// Requires an existing transparent native-world capture; no game files are distributed.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawn}=require('node:child_process'),readline=require('node:readline');
const {pathToFileURL}=require('node:url');
const arg=name=>{const i=process.argv.indexOf(name);return i<0?null:process.argv[i+1];};
const required=name=>{const value=arg(name);if(!value)throw Error('Required argument: '+name);return value;};
if(process.argv.includes('--help')){console.log('node desktop/tools/replay-native-death-fixture.cjs --capture capture.json --defaults native-weapon-locomotion.json --three three.module.js --helper NativePhysics.dll --engine halo3.dll --world NativeWorldAssets/<map-hash> --start-clock 960 --output result.json [--velocity-clock 960] [--corrections native-correction-inputs.json [--authority 0]]');process.exit(0);}
const capturePath=path.resolve(required('--capture')),defaultsPath=path.resolve(required('--defaults')),threePath=path.resolve(required('--three'));
const helper=path.resolve(required('--helper')),output=path.resolve(required('--output')),world=path.resolve(required('--world')),dll=path.resolve(required('--engine'));
const startClock=Number(required('--start-clock'));if(!Number.isFinite(startClock))throw Error('Invalid --start-clock');
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sources={capture:{path:capturePath,sha256:hash(capturePath)},defaults:{path:defaultsPath,sha256:hash(defaultsPath)},three:{path:threePath,sha256:hash(threePath)},engine:{path:dll,sha256:hash(dll)},helper:{path:helper,sha256:hash(helper)}};
const document=JSON.parse(fs.readFileSync(capturePath,'utf8').replace(/^\uFEFF/,'')),input=document.followCamera||document;
if(!input.passed)throw Error('Capture did not pass');
const opened=input.exchanges.find(e=>e.action==='native-world-open'),capturedRequests=input.exchanges.filter(e=>e.action==='native-world-execute').flatMap(e=>e.payload.operations);
// Captured product corrections are a plan input here (--corrections), not replayed
// verbatim; compact step snapshots are widened to full rows (snapshot content
// never feeds back into the simulation; compact-check.cjs: max delta 0).
const capturedCorrections=capturedRequests.filter(r=>r.op==='replicated-object-update');
const requests=capturedRequests.filter(r=>r.op!=='replicated-object-update').map(r=>{if(r.op!=='step'||!('snapshot' in r))return r;const {snapshot,...rest}=r;return rest;});
const creates=requests.filter(r=>r.op==='create-authored-model');if(creates.length!==1)throw Error('Capture must select exactly one authored model session');
const create=creates[0],captured=input.exchanges.filter(e=>e.action==='native-world-execute').flatMap(e=>e.result.results);
const velocityClock=arg('--velocity-clock');
// Diagnostic sensitivity experiment only: this intentionally changes the native seed.
// Its result must never be treated as evidence for choosing a product velocity policy.
if(velocityClock!==null){const row=input.tracks.flatMap(t=>t.motion||[]).find(m=>!m.inherited&&m.key[0]===Number(velocityClock));if(!row)throw Error('No recorded velocity at requested clock');for(const body of create.bodies)body.state.velocity=[...row.velocity];}
// Diagnostic placement sensitivity only: rigidly translates the created assembly.
const shiftArg=arg('--shift'),shift=shiftArg?shiftArg.split(',').map(Number):null;
if(shift){if(shift.length!==3||!shift.every(Number.isFinite))throw Error('Invalid --shift x,y,z');for(const body of create.bodies)body.state.position=body.state.position.map((x,i)=>x+shift[i]);}
// Replicated corrections (native-correction-film-updates.cjs output). Each
// explicit corpse update of clock c is submitted as a native
// 'replicated-object-update' immediately before the step that produces clock c
// (queues precede objects and physics in the same tick, H3EK 36DAE0).
const correctionsPath=arg('--corrections');
const corrections=correctionsPath?JSON.parse(fs.readFileSync(path.resolve(correctionsPath),'utf8')):null;
if(corrections)sources.corrections={path:path.resolve(correctionsPath),sha256:hash(path.resolve(correctionsPath))};
const authorityArg=arg('--authority');
const child=spawn('dotnet',[helper,'--serve',dll,world],{windowsHide:true,stdio:['pipe','pipe','pipe']});
let awaiting=null,stderr='';child.stderr.on('data',b=>stderr+=b);child.on('error',e=>awaiting?.reject(e));child.on('exit',code=>awaiting?.reject(Error('Helper exited '+code+': '+stderr)));
readline.createInterface({input:child.stdout}).on('line',line=>{const pending=awaiting;awaiting=null;if(!pending)return;clearTimeout(pending.timeout);try{pending.resolve(JSON.parse(line));}catch(e){pending.reject(e);}});
function exchange(request){return new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{awaiting=null;child.kill();reject(Error('Native request timed out: '+request.op));},30000);awaiting={resolve,reject,timeout};child.stdin.write(JSON.stringify(request)+'\n');});}
(async()=>{
 const replies=[],started=Date.now();
 try{
  replies.push(await exchange({id:0,op:'initialize',tickRate:opened.payload.tickRate,mapSha256:opened.payload.mapSha256,collisionPolicy:opened.payload.collisionPolicy}));
  const T=await import(pathToFileURL(threePath).href);
  const bundle=JSON.parse(fs.readFileSync(defaultsPath,'utf8').replace(/^\uFEFF/,''));
  const nodes=bundle.graph.SkeletonNodes,index=nodes.findIndex(n=>create.bodies.some(b=>b.name===n.Name));
  const binding=create.bodies.find(b=>b.name===nodes[index].Name),inverse=new T.Matrix4(),local=new T.Matrix4(),chain=[];
  for(let i=index;i>=0;i=nodes[i].ParentNodeIndex)chain.unshift(i);
  for(const i of chain){const d=bundle.defaults[i];inverse.multiply(local.compose(new T.Vector3(d.Translation.X,d.Translation.Y,d.Translation.Z),new T.Quaternion(d.Rotation.X,d.Rotation.Y,d.Rotation.Z,d.Rotation.W),new T.Vector3(d.Scale,d.Scale,d.Scale)));}
  const gate=await import(pathToFileURL(path.join(__dirname,'../web/slice/corpse-ragdoll-gate.js')).href);
  const rootDefault=gate.haloMatrixFromColumns(inverse.elements);inverse.invert();
  const correctionLog=[];let correctionId=1e6;
  const plan=corrections?gate.replicatedCorrectionPlan(corrections,{startClock,authority:authorityArg===null?undefined:Number(authorityArg)}):null;
  for(const request of requests){
   if(plan&&request.op==='step'){
    const clock=startClock+request.tick+1;
    for(const u of plan.updatesAt(clock)){
     const op={id:++correctionId,op:'replicated-object-update',lifetimes:create.bodies.map(b=>b.lifetime),rootLifetime:binding.lifetime,rootDefault,selector:u.selector,update:u.update};
     const reply=await exchange(op);if(!reply.ok||reply.id!==op.id)throw Error('Native correction response mismatch');
     correctionLog.push({clock,key:u.key,update:Object.keys(u.update).filter(k=>u.update[k]),...reply.result,error:Math.sqrt(reply.result.errorSquared)});
    }
   }
   const reply=await exchange(request);if(!reply.ok||reply.id!==request.id)throw Error('Native response mismatch');replies.push(reply);
  }
  const states=replies.filter(r=>Array.isArray(r.result?.bodies)).map(r=>{const rows=r.result.bodies,b=rows.find(b=>b.lifetime===binding.lifetime),nativeTick=typeof r.result.tick==='number'?r.result.tick+1:0,clock=startClock+nativeTick;
   const rootMatrix=new T.Matrix4().fromArray(b.body.transform).multiply(inverse),freeRoot=new T.Vector3().setFromMatrixPosition(rootMatrix).toArray();
   // Inferred object basis (4751B0 root-node branch), comparable to replicated forward/up.
   const forward=new T.Vector3(),left=new T.Vector3(),up=new T.Vector3();rootMatrix.extractBasis(forward,left,up);
   const anchor=input.anchors.find(a=>a.clock===clock)?.sample?.position??null;
   return {nativeTick,clock,freeRoot,freeBasis:{forward:forward.normalize().toArray(),up:up.normalize().toArray()},anchor,offset:anchor?.map((x,i)=>x-freeRoot[i])??null,velocity:b.body.velocity,contacts:rows.reduce((n,b)=>n+(b.collision?.contacts?.length||0),0),bodies:rows};
  });
  // Havok's vector W lanes hold metadata, not homogeneous transform values.
  let maxTransformDelta=0;for(const reply of replies){const expected=captured.find(r=>r.id===reply.id);if(!expected?.result?.bodies)continue;for(const b of reply.result.bodies){const e=expected.result.bodies.find(x=>x.lifetime===b.lifetime);if(e)for(const i of [0,1,2,4,5,6,8,9,10,12,13,14])maxTransformDelta=Math.max(maxTransformDelta,Math.abs(b.body.transform[i]-e.body.transform[i]));}}
  const result={schema:'halo3-native-death-direct-fixture/v1',sources,startClock,diagnosticOnly:velocityClock!==null||shift!==null,placementShift:shift,helper,helperSha256:sources.helper.sha256,mapSha256:opened.payload.mapSha256,sourceArchive:input.archiveSha256,seconds:(Date.now()-started)/1000,rootBody:{name:binding.name,node:index},initialVelocity:create.bodies[0].state.velocity,velocityOverrideClock:velocityClock===null?null:Number(velocityClock),
   appCorrections:capturedCorrections.length?{captured:capturedCorrections.length,outcomes:capturedCorrections.map(op=>{const r=captured.find(x=>x.id===op.id)?.result;return r?{mode:r.mode,applied:r.applied,refused:r.refused??null,error:r.errorSquared!=null?Math.sqrt(r.errorSquared):null}:null;})}:null,
   replicatedCorrections:plan?{provenance:plan.provenance,applied:correctionLog.filter(c=>c.applied).map(({clock,key,mode,error,update})=>({clock,key,mode,error,update})),log:correctionLog}:null,baselineCaptureMaxTransformDelta:maxTransformDelta,states,replies,stderr};
  if(hash(helper)!==sources.helper.sha256)throw Error('Helper changed during fixture replay');fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(result));console.log(JSON.stringify({output,helperSha256:result.helperSha256,seconds:result.seconds,initialVelocity:result.initialVelocity,baselineCaptureMaxTransformDelta:maxTransformDelta,checkpoints:states.filter(s=>[0,1,2,5,12,60,120,174].includes(s.nativeTick)).map(({bodies,...s})=>s)},null,2));
 }finally{child.stdin.end();child.kill();}
})().catch(e=>{console.error(e);process.exitCode=1;});
