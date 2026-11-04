import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';
const packaged=process.argv.includes('--packaged'),archive=createRequire(import.meta.url)('../tools/asset-archive.cjs').openArchive('desktop/generated/assets.zip');
const read=n=>packaged?archive.read(n).toString():fs.readFileSync('desktop/web/'+n,'utf8');
try{
 const {firingEffectTimeline}=await import('data:text/javascript;base64,'+Buffer.from(read('slice/native-firing-effects.js')).toString('base64'));
 const {historicalBodySample}=await import('data:text/javascript;base64,'+Buffer.from(read('slice/body-pose-history.js')).toString('base64'));
 const source={weapons:{rifle:{weaponTagIndex:20,barrels:[{flags:{__enums:{Halo3:0}},firingRoutes:[{shotCount:{Lower:1,Upper:1},primary:{effect:{id:44}},secondary:null}]}]}}};
 const shot={recorderFire:true,lifetime:'a@0',datum:'a',clock:10,order:1e9,weaponSlot:0,weaponTagIndex:20,barrel:0};
 const event={type:14,clock:10,order:200,sourceBit:30,participants:[{datum:'b'}],payload:{weaponDefinition:{tagIndex:20},barrel:0,weaponSlotPlusOne:1}};
 const events=[event],shots=[shot,{...shot,empty:true,clock:11},{...shot,weaponSlot:1},{...shot,datum:'b',lifetime:'b@0'}];
 const before=JSON.stringify({events,shots}),timeline=firingEffectTimeline(events,source,shots);
 assert.equal(timeline.records.length,3,'remote shot, local right shot, local left shot; no empty or duplicate echo');
 assert.equal(new Set(timeline.records.map(r=>r.id)).size,3,'local hands do not collide at the same clock/order');
 assert.equal(timeline.records.filter(r=>r.recorderFire).length,2);
 for(const r of timeline.records.filter(r=>r.recorderFire)){assert.equal(r.effectTag.id,44);assert.equal(r.sourceObjectId,'a');assert.equal(r.source,'recorder-fire-simulation');assert.equal(r.approximate,true);}
 assert.equal(JSON.stringify({events,shots}),before,'decoded inputs remain immutable');
 assert.deepEqual(firingEffectTimeline(events,source,shots),timeline,'seek-independent effect identity');
 assert.equal(firingEffectTimeline(events,source).records.length,1,'no local inputs preserves recorded route');
 // Exercise the production sampler, including fractional presentation, long
 // gaps, wraparound, and explicit interpolation-off. The former history path
 // held the first endpoint and jumped at the second.
 const context={};vm.createContext(context);vm.runInContext(read('state.js'),context);const P=context.HaloPlayback;
 const D=Math.PI/180,aim=(clock,degrees)=>[clock,0,0,Math.cos(degrees*D),Math.sin(degrees*D),0];
 const track={start:[0,0],end:[50,0],positions:[[0,0,0,0,0,0,0,0],[10,0,0,1,0,0,0,0]],aims:[aim(0,170),aim(10,-170),aim(40,-90)]};
 const yaw=s=>Math.atan2(s.aim.direction[1],s.aim.direction[0])/D,near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
 near(Math.abs(yaw(historicalBodySample(P,track,5,60))),180);
 near(yaw(historicalBodySample(P,track,9.5,60)),-171);
 near(yaw(historicalBodySample(P,track,5,60,{interpolate:false})),170);
 near(yaw(historicalBodySample(P,track,20,60)),-170,'long aim gap is held');
 assert.deepEqual(historicalBodySample(P,track,2.5,60).aim,P.sampleTrack(track,2.5,{interpolateAim:true,rate:60}).aim);
 // Actual contrail geometry: a native-origin first-person shot must retain its
 // world ray and hit while receiving the pre-existing visibility fallback.
 const stage=path.resolve('.local-smoke/recorder-firing-effects-test'+(packaged?'-packaged':''));fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
 const queue=['native-shot-effects.js','animations.js'],seen=new Set();
 while(queue.length){const n=queue.pop();if(seen.has(n))continue;seen.add(n);const file='slice/'+n,source=packaged||!fs.existsSync('desktop/web/'+file)?archive.read(file).toString():read(file);fs.writeFileSync(path.join(stage,n),source);for(const m of source.matchAll(/(?:\bfrom\s*|\bimport\s*)['"]\.\/([^'"]+)['"]/g))queue.push(m[1]);}
 const {NativeShotEffects}=await import(pathToFileURL(path.join(stage,'native-shot-effects.js')).href),T=await import(pathToFileURL(path.join(stage,'three.module.js')).href);
 const {contrailShotCadence}=await import(pathToFileURL(path.join(stage,'contrail-shot-cadence.js')).href);
 const {OriginalAnimations}=await import(pathToFileURL(path.join(stage,'animations.js')).href);
 const rifleData=JSON.parse(archive.read('slice/assets/animations.json'));
 const library=new OriginalAnimations(rifleData,{id:'battle-rifle'}),base=()=>library.sample('combat rifle idle.JMM',0,{},{});
 const qWorld=(pose,name)=>new T.Quaternion().setFromRotationMatrix(library.matrices(pose).get(name)).normalize();
 // The ordinary BR profile has no nativeAim override. At level pitch the old
 // fallback returned the untouched pose for every yaw. Verify actual authored
 // torso rotation for stationary/moving and up/down screens, without an override.
 for(const movement of [0,1])for(const pitch of [-.3,0,.3]){
  const center=qWorld(library.bodyAimPose(base(),pitch,movement,0),'spine1');
  for(const yaw of [-.5,.5])assert.ok(center.angleTo(qWorld(library.bodyAimPose(base(),pitch,movement,yaw),'spine1'))>.1,'native BR torso yaw at '+pitch+'/'+movement+'/'+yaw);
 }
 globalThis.window={parent:{HaloPlayback:{beforeOrAt:()=>true},HaloRenderer:{basis:()=>[0,0,1,1,0,0,0,1,0]}}};
 const data=JSON.parse(archive.read('slice/assets/native-shot-effects-f0e0932dbc73.json')),weaponPath=Object.keys(data.weapons).find(k=>k.endsWith('battle_rifle\\battle_rifle'));
 const barrel=data.weapons[weaponPath].barrels[0],fixture=JSON.parse(fs.readFileSync('desktop/tests/fixtures/heretic-contrail-cadence.json','utf8'));
 assert.equal(data.sourceMapHash,fixture.sourceMapHash);
 assert.equal(fixture.rounds.length,45,'two native capture windows cover 15 local bursts');
 assert.deepEqual([...new Set(fixture.rounds.map(r=>r.barrelCounter))].sort(),[0,1,2]);
 const cadence=contrailShotCadence(data,barrel);
 for(const [ordinal,round]of fixture.rounds.entries()){
  assert.ok(round.gpuProfileCount>=2,'native strip exists at '+round.tick);
  assert.equal(ordinal%cadence.interval,cadence.interval-1,'viewer retains native emission at '+round.tick);
 }
 assert.equal(contrailShotCadence({...data,sourceMapHash:'unverified'},barrel).interval,3,'unknown maps keep the existing estimate');
 assert.equal(contrailShotCadence(data,{...barrel,projectileTagIndex:999}).interval,3,'unknown projectile routes keep the existing estimate');
 const effects=new NativeShotEffects(new T.Scene());Object.assign(effects,{data,textures:{},weaponTags:{2043:weaponPath},barrelDepth:()=>({depth:.3,source:'shooter-presented'}),recordedHitPoint:()=>({point:[5,.1,0]})});effects.beams.update=()=>({});
 const nativeRay={eye:[0,0,0],direction:[1,0,0],offset:[0,.1,0]},rays=[0,4,8].map(clock=>({clock,order:0,lifetime:'local',weaponTagIndex:2043,origin:[0,.1,0],direction:[1,0,0],nativeRay}));
 const camera={center:[0,0,0],distance:0},local=effects.update(rays,8.1,Infinity,camera,[],{},'local',[0,50,50]);
 assert.equal(local.nativeShotContrails,3,'all three captured Heretic BR rounds emit contrails');assert.equal(local.firstPersonVisibleContrails,3);
 assert.equal(local.nativeContrailInputDiagnostics[0].emissionCadence,'retail-capture-projectile-attachment-every-round');
 assert.equal(local.nativeContrailInputDiagnostics[0].edgeFadeSource,'viewer-first-person-visibility-fallback');
 const item=[...effects.instances.values()][0],alpha=()=>Math.max(...Array.from({length:item.geometry.attributes.color.count},(_,i)=>item.geometry.attributes.color.getW(i)));
 assert.ok(alpha()>0,'local ray has nonzero submitted opacity');assert.deepEqual(effects.nativeStarts.get(rays[2]).origin,[.3,.1,0],'native origin survives the visibility fallback');
 assert.equal(local.nativeRecordedHitEnds,3,'recorded hit endpoints retained for every round');
 const remote=effects.update(rays,8.1,Infinity,camera,[],{},'someone-else',[0,50,50]);assert.equal(remote.firstPersonVisibleContrails,0);assert.equal(alpha(),0,'remote head-on trail retains authored edge fade');
 assert.equal(remote.nativeShotContrails,3,'third-person submission uses the same verified emission rule');
 effects.data={...data,sourceMapHash:'unverified'};
 assert.equal(effects.update(rays,8.1,Infinity,camera,[],{},'local').nativeShotContrails,1,'unverified route retains existing runtime fallback');
 effects.clear();delete globalThis.window;
 console.log('Local/remote firing routes, duplicate/empty/dual-hand identity, immutable inputs, historical torso aim and native-origin first-person contrail geometry passed'+(packaged?' (packaged).':'.'));
}finally{archive.close();}
