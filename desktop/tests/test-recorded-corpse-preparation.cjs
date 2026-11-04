'use strict';
// Actual parent controller with controlled iframe/native preparation boundaries.
// No viewer, WebGL, native process or substituted scheduling implementation.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {openArchive}=require('../tools/asset-archive.cjs');
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(path.join(root,'web/animated-beta.js'),'utf8');
const playbackSource=fs.readFileSync(path.join(root,'web/state.js'),'utf8');
const archive=openArchive(path.join(root,'generated/assets.zip'));let windowSource;
try{windowSource=archive.read('slice/preparation-window.js').toString();}finally{archive.close();}
const windowModule=vm.runInNewContext(windowSource.replaceAll('export function ','function ')+'\n({deathPreparationKey,currentDeathDescriptors,selectPreparationWindow,playbackPreparationKey})');
const aheadSource=fs.readFileSync(path.join(root,'web/corpse-ahead.mjs'),'utf8');
const preparationWindow={...windowModule,...vm.runInNewContext(aheadSource.replace(/^import .*;\r?\n/gm,'').replace(/^export \{.*;\r?\n/gm,'').replaceAll('export const ','const ').replaceAll('export function ','function ')+'\n({selectAheadPreparation,CORPSE_AHEAD_TICKS})',windowModule)};
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function element(){return {style:{},children:[],hidden:false,textContent:'',classList:{add(){},remove(){},toggle(){}},append(n){this.children.push(n);},setAttribute(){},addEventListener(){},removeEventListener(){}};}
function fixture({optOut=false,empty=false,unrecorded=false,defaults=false}={}){
 const players=['a','b'].map(identifier=>({identifier}));
 const owned=players.map((p,i)=>({id:i+1,lifetime:'life'+i,playerId:p.identifier,slot:i,start:[0,0],end:[100+i*100,5],endReason:'ownership-change',vitality:empty?[]:[{key:[100+i*100,5],health:{value:0}}],inventory:[{key:[0,0],primary:0,weapons:[{tagIndex:1,loaded:10}]}],positions:[],aims:[]}));
 const bodies=owned.map((t,i)=>({...t,id:i+11,slot:-1,start:t.end,end:null,endReason:null,vitality:[]}));
 if(empty)for(const t of owned){t.end=null;t.endReason=null;}
 // Use real recorded rows and the actual playback evaluator, including the
 // frame-owned index. Only the intentional missing-viewpoint boundary below
 // is controlled by this fixture; corpse selection and sampling are real.
 for(const t of [...owned,...bodies]){t.positions=[[...t.start,0,1,2,3,0,0]];t.aims=[[...t.start,0,1,0,0]];}
 const replay={film:{sha256:'film'},map:{sha256:'map'},rate:{value:60},players,tracks:empty?owned:[...owned,...bodies],inventoryVersion:1,firstClock:0,lastClock:1000,shots:[],events:[]};
 if(unrecorded)replay.tracks=replay.tracks.filter(track=>track.playerId!=='b');
 const controls={animatedBeta:element(),preparePlaybackStatus:element()},stage=element(),calls=[],presented=[],cache=new Map();
 const state={detailed:true,playing:false,source:{url:'scene-a',revision:1},backend:'native-v8',selected:'a',focusGap:null,invalidations:0,cancels:0,bakes:0,frameTables:0,frameFocusQueries:0};
 const playbackContext={};vm.runInNewContext(playbackSource,playbackContext,{filename:'state.js'});
 const playback=playbackContext.HaloPlayback;
 const focusMissing=(player,clock)=>unrecorded&&player==='b'||state.focusGap?.player===player&&clock>=state.focusGap.from&&clock<state.focusGap.until;
 const listeners=new Map(),pending=new Set();let iframe;
 const key=windowModule.deathPreparationKey;
 const makeApi=()=>({ready:true,canRetainFrame:true,pending:null,state:{clock:0,camera:{mode:'first',trackId:1,lifetime:'life0'},visuals:{status:'ready'}},
  physicsPreparationIdentity:()=>state.backend,
  missingPreparedDeaths(frame){return windowModule.currentDeathDescriptors(frame).filter(row=>!cache.has(state.backend+':'+key(row)));},
  setReplayFrame(frame){const missing=this.missingPreparedDeaths(frame);this.bodiesAwaitingBake=missing.length?{clock:frame.clock,tracks:missing.map(row=>row.track.id)}:null;this.pending=state.renderPending?{reason:state.renderPending,clock:frame.clock}:null;if(!this.pending){this.state={clock:frame.clock,camera:{mode:frame.orbitCamera?'orbit':frame.followCamera?'follow':frame.mode==='death'?'death':'first',trackId:frame.focusTrack,lifetime:frame.tracks[0].lifetime},visuals:{status:'ready'}};presented.push(frame.clock);}},
  preparePhysics(rows,onProgress,options){let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;});
   const request={rows,options,onProgress,resolve,reject,done:0,complete(count=rows.length){for(;this.done<Math.min(count,rows.length);){const row=rows[this.done],id=state.backend+':'+key(row);if(!cache.has(id)){state.bakes++;cache.set(id,{id});}onProgress({done:++this.done,total:rows.length,ms:this.done});}pending.delete(this);resolve({done:count,total:rows.length,scope:options.scope,bytes:rows.length*175784,ms:20});},progress(){const row=rows[this.done],id=state.backend+':'+key(row);if(!cache.has(id)){state.bakes++;cache.set(id,{id});}onProgress({done:++this.done,total:rows.length,ms:10});}};
   calls.push(request);pending.add(request);return promise;},
  cancelPreparation(){state.cancels++;for(const request of pending){request.reject(Error('Playback preparation cancelled'));pending.delete(request);}}
 });
 const api=makeApi();
 const document={getElementById:id=>controls[id]??null,createElement(tag){const e=element();if(tag==='iframe'){e.contentWindow={slicePreview:api};iframe=e;}return e;}};
 const w={HaloPrototype:defaults?{}:{filmWidePreparation:!optOut},HaloFramePipeline:{epoch:0},
  addEventListener(name,fn){const a=listeners.get(name)||[];a.push(fn);listeners.set(name,a);},removeEventListener(){},
  HaloFrameWindows:{createOrderedWindow:()=>({sample:()=>[]}),createThrowWindow:()=>({sample:()=>[]})},
  HaloSpartanLaserState:{create:()=>({})},HaloSentinelInputState:{create:()=>({})},HaloPlasmaPistolState:{create:()=>({})},
  HaloWeaponActions:{create:()=>({all:[],sample:()=>({action:'idle'})})},HaloScoreboard:{sample:()=>({})},HaloNativeScoreboard:{sample:()=>({})},
  HaloPlayback:{...playback,
   animatedFocus(r,player,clock,options,selected){return focusMissing(player,clock)?null:playback.animatedFocus(r,player,clock,options,selected);},
   createFrame(r,clock,options){state.frameTables++;const frame=playback.createFrame(r,clock,options);return {corpses:shown=>frame.corpses(shown),focus(player,selected){state.frameFocusQueries++;return focusMissing(player,clock)?null:frame.focus(player,selected);}};}
  }
 };
 const never=new Promise(()=>{}),context={window:w,document,performance,console,requestAnimationFrame:fn=>{fn();},
  __import:spec=>spec==='./corpse-ahead.mjs'?Promise.resolve(preparationWindow):spec==='./slice/native-character-channels.js'?Promise.resolve({createNativeCharacterChannelTimeline:()=>({sample:()=>null})}):never,
  fetch:async file=>({ok:true,json:async()=>file==='animated/map-weapons.json'?{maps:{map:{tags:{1:'rifle'}}}}:file==='animated/weapons.json'?{profiles:[{id:'rifle',name:'Rifle',capacity:10}]}:{}})};
 vm.runInNewContext(source.replace(/\bimport\(/g,'__import('),context,{filename:'animated-beta.js'});
 const controller=w.HaloAnimatedBeta.attach(replay,{},stage,{selectedPlayer:()=>state.selected,detailedPlayers:()=>state.detailed,playing:()=>state.playing,backgroundAllowed:()=>!state.playing,visuals:()=>state.source,invalidate:()=>state.invalidations++});
 const update=clock=>{controller.update(clock,Infinity,null,{},{});assert.equal(w.HaloAnimatedErrorStack,undefined,w.HaloAnimatedErrorStack);};
 return {w,state,controller,calls,cache,presented,stage,api,controls,update,ready:async()=>{await settle();controller.enable();update(10);await settle();},replaceApi(){cache.clear();iframe.contentWindow.slicePreview=makeApi();return iframe.contentWindow.slicePreview;}};
}
async function policy(){
 const f=fixture();await f.ready();assert.equal(f.calls.length,1);const batch=f.calls[0];
 assert.ok(f.state.frameTables>0&&f.state.frameFocusQueries>0,'controller uses the real frame-owned playback evaluator');
 assert.equal(batch.rows.length,2,'every exact film death is queued before it is visible');assert.equal(batch.options.scope,'film');assert.equal(batch.options.prepareScene,false);
 assert.equal(f.controller.transportBlocked,true,'no current corpse does not release incomplete film readiness');
 batch.progress();assert.match(f.stage.children[0].textContent,/1 \/ 2/);assert.equal(f.w.HaloPlaybackPreparation.seekReady,false);
 f.state.playing=true;f.w.HaloFramePipeline.epoch++;f.controller.enableFollow(()=>({}));f.update(220);await settle();
 assert.equal(f.state.cancels,0,'seek/camera/play changes preserve the independent film batch');assert.equal(f.calls.length,1);assert.equal(f.state.playing,true,'preparation does not change play intent');
 f.state.detailed=false;f.update(230);f.update(231);f.update(232);
 assert.equal(f.controller.transportBlocked,false);assert.deepEqual(f.presented.slice(-3),[230,231,232],'simplified frames keep advancing while the film batch runs');assert.equal(f.state.cancels,0);
 f.state.detailed=true;f.update(240);assert.equal(f.controller.transportBlocked,true);
 batch.complete();await settle();f.update(240);assert.equal(f.controller.transportBlocked,false);assert.equal(f.w.HaloPlaybackPreparation.seekReady,true);assert.equal(f.w.HaloPlaybackPreparation.total,2);
 const results=[...f.cache.values()];f.w.HaloFramePipeline.epoch++;f.update(110);f.controller.enableOrbit(()=>({}));f.update(900);await settle();
 assert.equal(f.calls.length,1,'forward/reverse seeks and cameras do no new corpse preparation after readiness');assert.deepEqual([...f.cache.values()],results);
 f.state.detailed=false;f.update(10);f.state.detailed=true;f.update(20);assert.equal(f.calls.length,1,'detailed toggle reuses the exact film cache');
 f.state.backend='software-v1';f.cache.clear();f.update(30);await settle();assert.equal(f.calls.length,2,'backend replacement invalidates readiness');assert.equal(f.calls[1].rows.length,2,'all descriptors are reattested after cache reset');
 f.calls[1].complete();await settle();f.update(30);f.replaceApi();f.update(31);await settle();assert.equal(f.calls.length,3,'a new iframe API cannot inherit old readiness');f.calls[2].complete();await settle();
}
async function demandPolicy(){
 const f=fixture({defaults:true});await f.ready();
 assert.equal(f.calls.length,0,'startup never bakes future film deaths by default');
 assert.equal(f.controller.transportBlocked,false,'a body-free current frame is immediately usable');
 assert.equal(f.w.HaloPlaybackPreparation.scope,'window');
 f.update(110);await settle();assert.equal(f.calls.length,1);
 assert.equal(f.calls[0].rows.length,1,'seek prepares only the missing current corpse');
 assert.equal(f.calls[0].options.scope,'window');assert.equal(f.controller.transportBlocked,false,'corpse detail never gates the destination frame');
 assert.equal(f.api.state.clock,110);assert.equal(f.api.state.camera.mode,'death');assert.equal(f.w.HaloAnimatedPresentation.visible,true);assert.equal(f.api.pending,null);assert.ok(f.api.bodiesAwaitingBake);
 const invalidations=f.state.invalidations;f.calls[0].progress();assert.ok(f.state.invalidations>invalidations,'a completed body wakes paused playback before the batch ends');f.update(110);assert.equal(f.api.bodiesAwaitingBake,null);
 f.calls[0].complete();await settle();f.update(110);assert.equal(f.controller.transportBlocked,false);
 f.update(10);await settle();assert.equal(f.calls.length,1,'reverse seek keeps completed lifetime cache');
 f.update(220);await settle();assert.equal(f.calls.length,2);assert.equal(f.calls[1].rows.length,1,'only the new lifetime is missing');
 f.calls[1].complete();await settle();f.update(220);assert.equal(f.controller.transportBlocked,false);
 f.update(110);await settle();assert.equal(f.calls.length,2,'repeat seek reuses exact native body results');
 const ahead=fixture({defaults:true});await ahead.ready();ahead.state.playing=true;ahead.update(11);await settle();
 assert.equal(ahead.calls.length,1);assert.equal(ahead.calls[0].options.scope,'window');
 assert.equal(ahead.controller.transportBlocked,false,'bounded ahead bakes never block a complete frame');
 ahead.update(110);assert.equal(ahead.controller.transportBlocked,false,'reaching a missing body keeps playback moving');
 for(let clock=111;clock<=115;clock++){ahead.update(clock);assert.equal(ahead.api.state.clock,clock);assert.equal(ahead.w.HaloAnimatedPresentation.visible,true);}
 ahead.calls[0].complete();await settle();ahead.update(110);assert.equal(ahead.controller.transportBlocked,false);
}
async function sourceUpgrade(){
 const f=fixture();await f.ready();f.calls[0].progress();const first=[...f.cache.values()][0];
 f.state.source={url:'scene-b',revision:2};f.update(10);await settle();assert.equal(f.state.cancels,1);assert.equal(f.w.HaloPlaybackPreparation.seekReady,false);
 f.update(10);await settle();assert.equal(f.calls.length,2);assert.equal(f.calls[1].rows.length,2);
 f.calls[1].complete();await settle();f.update(10);assert.equal(f.state.bakes,2,'source upgrade reuses completed exact native bakes');assert.ok([...f.cache.values()].includes(first));assert.equal(f.controller.transportBlocked,false);
}
async function failuresAndOptOut(){
 const failed=fixture();await failed.ready();failed.calls[0].reject(Error('Native bake failed'));await settle();assert.equal(failed.w.HaloPlaybackPreparation.status,'error');assert.equal(failed.controller.transportBlocked,true);assert.match(failed.controls.preparePlaybackStatus.textContent,/Native bake failed/);
 const incomplete=fixture();await incomplete.ready();incomplete.calls[0].complete(1);await settle();assert.equal(incomplete.w.HaloPlaybackPreparation.status,'error','a truncated benchmark cannot publish full-film readiness');
 const legacy=fixture({optOut:true});await legacy.ready();assert.equal(legacy.calls.length,0,'explicit opt-out keeps current-window startup');legacy.update(110);await settle();assert.equal(legacy.calls.length,1);assert.equal(legacy.calls[0].options.scope,'window');legacy.calls[0].complete();await settle();legacy.update(110);assert.equal(legacy.controller.transportBlocked,false);
 const empty=fixture({empty:true});await empty.ready();assert.equal(empty.calls[0].rows.length,0);empty.calls[0].complete();await settle();empty.update(10);assert.equal(empty.controller.transportBlocked,false,'zero-death films complete normally');
}
async function recordedStateGap(){
 const f=fixture();await f.ready();f.calls[0].complete();await settle();f.update(10);
 const previous=f.api.state,count=f.presented.length;
 f.state.selected='b';f.state.playing=true;f.state.focusGap={player:'b',from:0,until:40};
 // Actual transport integration: only advance when the public controller gate
 // permits it. The old implementation stayed at20 permanently after selection.
 let clock=20;f.update(clock);
 for(let i=0;i<10;i++){assert.equal(f.controller.transportBlocked,false,'recorded gap cannot latch the replay clock');if(!f.controller.transportBlocked)clock++;f.update(clock);}
 assert.equal(clock,30);assert.equal(f.presented.length,count,'no target frame or position is fabricated');assert.equal(f.api.state,previous,'previous renderer identity is unchanged');
 assert.equal(f.w.HaloAnimatedPresentation.pending.reason,'recorded-state');assert.equal(f.w.HaloAnimatedPresentation.requestedPlayerId,'b');
 assert.equal(f.w.HaloAnimatedPresentation.retained,true);assert.equal(f.w.HaloAnimatedPresentation.visible,true);
 assert.equal(f.w.HaloAnimatedPresentation.retainedCamera.trackId,1);assert.match(f.stage.children[0].textContent,/Showing previous view/);
 f.update(40);assert.equal(f.api.state.camera.trackId,2,'first valid target frame is presented');assert.equal(f.api.state.clock,40);assert.equal(f.w.HaloAnimatedPresentation.pending,null);assert.equal(f.controller.transportBlocked,false);
 // The first ever selection may have no unit yet; no child exists from which
 // to bootstrap film preparation. Time must reach a valid frame first.
 const initial=fixture();initial.state.focusGap={player:'a',from:0,until:20};await initial.ready();
 assert.equal(initial.calls.length,0);assert.equal(initial.controller.transportBlocked,false);initial.update(20);await settle();
 assert.equal(initial.calls.length,1);assert.equal(initial.controller.transportBlocked,true,'valid target restores full-film readiness gate');
 initial.calls[0].complete();await settle();initial.update(20);assert.equal(initial.controller.transportBlocked,false);
 // A running initial full-film batch still owns its existing readiness gate.
 const preparing=fixture();await preparing.ready();preparing.state.focusGap={player:'b',from:0,until:Infinity};preparing.state.selected='b';preparing.update(20);
 assert.equal(preparing.controller.transportBlocked,true);preparing.calls[0].complete();await settle();preparing.update(21);assert.equal(preparing.controller.transportBlocked,false);
 // Renderer failures remain failures even while recorded target data is absent.
 f.state.focusGap={player:'b',from:0,until:Infinity};f.api.pending={reason:'graphics-context'};f.update(50);assert.equal(f.controller.transportBlocked,true);
 const unrecorded=fixture({unrecorded:true});await unrecorded.ready();unrecorded.calls[0].complete();await settle();unrecorded.update(10);unrecorded.state.selected='b';
 for(let clock=20;clock<23;clock++){unrecorded.update(clock);assert.equal(unrecorded.controller.transportBlocked,false);assert.equal(unrecorded.w.HaloAnimatedPresentation.visible,true);assert.equal(unrecorded.w.HaloAnimatedPresentation.pending.availability,'unavailable');assert.match(unrecorded.stage.children[0].textContent,/Recorded viewpoint unavailable for this player/);}
}
async function seekDemandPriority(){
 const f=fixture({defaults:true});await f.ready();f.update(110);await settle();
 assert.equal(f.calls.length,1);
 const retired=f.calls[0];f.w.HaloFramePipeline.epoch++;f.update(220);await settle();
 assert.equal(f.state.cancels,1,'a new seek retires the prior window');
 assert.equal(f.calls.length,2,'new current demand starts without awaiting the retired batch');
 assert.equal(f.api.state.clock,220);assert.equal(f.controller.transportBlocked,false);assert.equal(f.w.HaloAnimatedPresentation.visible,true);
 retired.complete();await settle();f.update(221);await settle();
 assert.equal(f.calls.length,2,'retired completion cannot clear a newer preparation owner');
 f.calls[1].complete();await settle();f.update(222);
 assert.equal(f.controller.transportBlocked,false);
}
async function lazySeekPresentation(){
 const f=fixture({defaults:true});await f.ready();
 for(const clock of [220,110,900,10,221]){f.w.HaloFramePipeline.epoch++;f.update(clock);await settle();assert.equal(f.api.state.clock,clock,'rapid seek presents the latest destination');assert.equal(f.controller.transportBlocked,false);assert.equal(f.w.HaloAnimatedPresentation.visible,true);}
 // Readback/material waits also retain the completed surface across camera
 // identities. Corpse work itself never creates one of these frame waits.
 const previous=f.api.state;f.state.renderPending='scene-exposure';f.w.HaloFramePipeline.epoch++;f.update(10);
 assert.equal(f.api.state,previous);assert.equal(f.w.HaloAnimatedPresentation.retained,true);assert.equal(f.w.HaloAnimatedPresentation.visible,true);
 f.state.renderPending=null;f.w.HaloFramePipeline.epoch++;f.update(11);assert.equal(f.api.state.clock,11);
 f.api.canRetainFrame=false;f.state.renderPending='scene-materials';f.w.HaloFramePipeline.epoch++;f.update(220);assert.equal(f.w.HaloAnimatedPresentation.retained,false,'invalid viewport is never certified as retained');
 const failed=fixture({defaults:true});await failed.ready();failed.update(220);await settle();failed.calls[0].reject(Error('Native bake failed'));await settle();failed.update(221);
 assert.equal(failed.api.state.clock,221);assert.equal(failed.controller.transportBlocked,false);assert.equal(failed.w.HaloAnimatedPresentation.visible,true);assert.match(failed.controls.preparePlaybackStatus.textContent,/Body detail unavailable/);assert.equal(failed.calls.length,1,'failed detail does not create a retry loop');
}
function rendererDetail(){
 // Run the renderer's actual actor phase with controlled resource/rig seams.
 // This catches an early frame return independently of the parent API fixture.
 const preview=fs.readFileSync(path.join(root,'web/slice/preview.js'),'utf8');
 const from=preview.indexOf(' const fallbackTracks=[],missingBodyKeys='),to=preview.indexOf(' _t.physicsEnd=',from);
 assert.ok(from>=0&&to>from);
 const actors=[1,2,3].map(id=>({track:{id,lifetime:'life'+id},rigVariant:'spartan',rig:{root:{visible:true}},capsule:{root:{visible:false}},gun:{root:{visible:true}},label:{visible:true},flash:{visible:false}}));
 const deaths=Object.fromEntries(actors.slice(0,2).map(a=>[a.track.id,{key:[100,1],gateTicks:10}]));
 const missing=new Set([1,2]),posed=[];
 const context={actors,data:{preparationRequired:true,focusTrack:1,deadTracks:[1,2],deaths,actorSamples:Object.fromEntries(actors.map(a=>[a.track.id,{position:[a.track.id,2,3],status:'recorded'}])),overlays:{}},
  window:{slicePreview:{pending:null}},clock:200,embedded:true,detailed:true,strictAnimation:false,wasPending:false,preparedPhysicsFrame:null,
  localWorld:{sync(){}},replayOverlays:null,mapData:{},mapMesh:{userData:{}},currentPhysicsContextKeyTimer:0,currentPhysicsContextClock:null,
  currentPhysicsContextEpoch:null,currentPhysicsRangeKey:null,currentPhysicsModelsReady:null,currentPhysicsModelsRevision:null,currentPhysicsContextKey:null,performance,
  missingPreparedDeaths:()=>actors.filter(a=>missing.has(a.track.id)).map(a=>({track:a.track,death:deaths[a.track.id]})),deathPreparationKey:windowModule.deathPreparationKey,
  corpsePlan:death=>({ragdoll:true,gateTicks:death.gateTicks}),physicsContextKey:()=> 'context',applyEnvironmentGeometry(){},ensureActorBodyRig(){},updateArmor(){},currentVehicleSeats:()=>null,
  pose(actor,sample){actor.sample=sample;},poseCorpse(actor){posed.push(actor.track.id);return true;},simpleBody(){throw Error('Missing detail must not substitute a body pose');}
 };
 const run=vm.runInNewContext(`()=>{let focus;const work={poseCalls:0,ragdollCalls:0,capsuleUpdates:0};${preview.slice(from,to)};return {focus,work};}`,context);
 assert.equal(run().focus,actors[0],'missing corpse cannot return before camera/world rendering');
 assert.equal(context.window.slicePreview.pending,null);assert.deepEqual([...context.window.slicePreview.bodiesAwaitingBake.tracks],[1,2]);assert.deepEqual(posed,[],'cold seek does no corpse simulation on the frame path');
 assert.equal(actors[0].rig.root.visible,false);assert.equal(actors[1].rig.root.visible,false);assert.equal(actors[2].rig.root.visible,true);
 // A partial batch must restore hidden actors on a resource-wait continuation.
 context.wasPending=true;missing.delete(2);run();assert.equal(actors[1].rig.root.visible,true);assert.equal(actors[1].corpsePending,false);assert.equal(actors[0].rig.root.visible,false);assert.deepEqual(posed,[2]);
 missing.clear();run();assert.equal(context.window.slicePreview.bodiesAwaitingBake,null);assert.equal(actors[0].rig.root.visible,true);assert.equal(actors[0].corpsePending,false);
 // Reverse seeking before the physics gate keeps the normal death clip route.
 context.wasPending=false;context.clock=105;missing.add(1);missing.add(2);run();assert.equal(context.window.slicePreview.bodiesAwaitingBake,null);assert.equal(actors[0].rig.root.visible,true);
 // Pending focus meshes cannot be made visible again by camera setup, and
 // the death camera must use the recorded root rather than unprepared bones.
 const visibility=[...preview.matchAll(/actorRoot\(focus\)\.visible=([^;]+);/g)].slice(0,2);
 for(const match of visibility)assert.equal(new Function('focus','view','carriedCamera','strictAnimation','source',`return ${match[1]};`)({corpsePending:true},'death',false,false,{thirdPerson:true,freecam:true}),false);
 const node=preview.match(/const deathNode0=([^;]+);/)[1];assert.equal(new Function('focus','v',`return ${node};`)({corpsePending:true,rig:{bones:[{getWorldPosition(){throw Error('unprepared node');}}]}},()=>{}),null);
}
function matrixGate(){
 const s=fs.readFileSync(path.join(root,'tools/playback-matrix.mjs'),'utf8');const begin=s.indexOf('  const ready = (mode, clock) => {'),end=s.indexOf('\n  };',begin)+5;
 const build=new Function('window','api','visibleFrame',s.slice(begin,end)+'\nreturn ready;');
 const p={ready:true,state:{clock:10,camera:{mode:'first'},visuals:{status:'ready'}}},w={HaloPlaybackPreparation:{status:'preparing',scope:'film'}};
 const ready=build(w,()=>p,()=>true);assert.equal(ready('first',10),false,'steady windows cannot begin during blocking film preparation');
 w.HaloPlaybackPreparation={status:'ready',scope:'film'};assert.equal(ready('first',10),true);
 w.HaloPlaybackPreparation={status:'preparing',scope:'window'};assert.equal(ready('first',10),true,'ordinary nonblocking ahead work remains in timed coverage');
 w.HaloPlaybackPreparation={status:'error',error:'bake'};assert.equal(ready('first',10),false);
 const gl=s.indexOf("} else if (S.plan === 'glstate') {");assert.ok(s.indexOf('await prepareView(',gl)<s.indexOf('childGl()',gl),'GL context lookup follows initial readiness');
}
(async()=>{rendererDetail();await demandPolicy();await seekDemandPriority();await lazySeekPresentation();await policy();await sourceUpgrade();await failuresAndOptOut();await recordedStateGap();matrixGate();console.log('Recorded corpse preparation: immediate seeks, lazy detail, retained surfaces, paused completion, owner isolation, cache reuse and failures passed.');})().catch(error=>{console.error(error);process.exitCode=1;});
