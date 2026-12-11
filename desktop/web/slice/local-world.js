// Reuse the desktop's MCC shaders and asset validation in the animated WebGL
// context. Sharing color AND depth preserves map occlusion for animated actors.
import {NativeWorldPass} from './native-world-pass.js';
import {NativeFrameState} from './native-frame-state.js';
import {AuthoredLightingPlayback} from './authored-lighting-playback.js';
import {PreparationScheduler} from './preparation-scheduler.js';
import { gpuLog } from './gpu-log.js';
export class LocalWorld {
 constructor(renderer,hash,refresh){
  this.renderer=renderer;this.hash=hash;this.refresh=refresh;this.generation=0;
  this.adapter={gl:renderer.getContext(),canvas:renderer.domElement,heatTexture:null,program:null};
  this.status='embedded';this.url=null;this.revision=null;this.scene=null;this.initialPreparation=null;this.currentPreparation=null;this.nativeProjectionPreparation=null;this.requestedNativeProjection=false;this.loadingPromise=null;this.loadTimings=null;this.loadingAbort=null;this.sceneMaterialTimings=null;
  this.contextAbort=new AbortController();this.contextPrograms=null;this.contextShaderPreparation=null;
  this.prepareContextPrograms();
  this.contextCanvas=this.adapter.gl.canvas||renderer.domElement;
  this.restoreContext=()=>{if(this.disposed)return;gpuLog('warn','webglcontextrestored — rebuilding context programs');const settings={url:this.url,revision:this.revision,exposure:this.exposure};if(this.authoredPlayback?.post)this.authoredPlayback.post.contextInvalidated=true;this.contextPrograms?.dispose();this.contextPrograms=null;this.url=null;this.revision=null;this.prepareContextPrograms();this.sync(settings);this.refresh();};
  this.contextCanvas?.addEventListener?.('webglcontextrestored',this.restoreContext);
 }
 prepareContextPrograms(){
  const Scene=(window.HaloHost||window.parent).HaloLocalScene;
  if(this.contextPrograms&&(this.contextPrograms.disposed||this.contextPrograms.contextInvalidated||[...this.contextPrograms.entries.values()].some(entry=>entry.state==='error'))){this.contextPrograms.dispose();this.contextPrograms=null;}
  if(this.contextPrograms||!Scene?.prepareRenderer)return true;
  // Authored viewer cameras use the surface program. The native depth variant
  // has separate, explicit projection inputs and is submitted on that request.
  let prepared;try{prepared=Scene.prepareRenderer(this.adapter,{signal:this.contextAbort.signal,onShaderProgress:shaderPreparation=>{if(prepared&&prepared!==this.contextPrograms)return;this.contextShaderPreparation=shaderPreparation;if(this.loadTimings)this.loadTimings.shaderPreparation=shaderPreparation;Promise.resolve().then(()=>{if(!this.disposed)this.refresh();});}});this.contextPrograms=prepared;return true;}
  catch(error){this.status='error';this.error=error.message;return false;}
 }
 sceneMaterialTrace(){
  if(window.HaloPrototype?.sceneMaterialTimings!==true)return null;
  if(!this.sceneMaterialTimings||this.sceneMaterialTimings.generation!==this.generation)this.sceneMaterialTimings={schema:'halo3-scene-material-timings/v1',generation:this.generation,url:this.url,revision:this.revision,checks:[],preparations:[]};
  if(window.slicePreview)window.slicePreview.sceneMaterialTimings=this.sceneMaterialTimings;
  return this.sceneMaterialTimings;
 }
 sceneMaterialContext(){
  const completed=window.slicePreview?.state,presentation=(window.HaloHost||window.parent)?.HaloAnimatedPresentation;
  return {parentRequestedClock:Number.isFinite(presentation?.requestedClock)?presentation.requestedClock:null,priorCompletedClock:completed?.clock??null,priorCompletedFrameId:completed?.frameTraceId??null,priorCompletedRequestId:completed?.frameTraceRequestId??null};
 }
 recordSceneMaterialCheck(trace,startedAt,reason,detail={}){
  if(!trace)return;
   const endedAt=performance.now(),check={startedAt,endedAt,elapsedMs:endedAt-startedAt,reason,...this.sceneMaterialContext(),...detail};trace.checks.push(check);
  if(trace.checks.length>64)trace.checks.splice(0,trace.checks.length-64);
   if(reason==='current-required'){(trace.misses??=[]).push(check);if(trace.misses.length>32)trace.misses.splice(0,trace.misses.length-32);}
   trace.checkCount=(trace.checkCount??0)+1;
   if(reason==='current-required'||trace.checkCount%300===1){
    const samples=trace.resourceSamples??=[];samples.push({at:endedAt,reason,registeredMaterials:this.authoredPlayback?.world.materials.size??0,boundMaterials:this.authoredPlayback?.objects?.entries.size??0});
    if(samples.length>32)samples.splice(0,samples.length-32);
   }
 }
 preparationSnapshot(scene,camera){
  const invalid=this.disposed||this.contextPrograms?.disposed||this.contextPrograms?.contextInvalidated;
  const exposure=this.authoredPlayback?.exposurePreparation,exposurePreparation=exposure?{state:exposure.state,reason:exposure.reason??null,timings:exposure.timings}:null,freshDrawHistory=this.authoredPlayback?.status?.freshDrawHistory??null;
  const error=invalid?'Local graphics context disposed or invalidated':this.authoredPlayback?.exposurePreparation?.state==='error'?this.authoredPlayback.exposurePreparation.reason:this.requestedNativeProjection&&this.nativeProjectionPreparation?.state==='error'?this.nativeProjectionPreparation.reason:this.currentPreparation?.state==='error'?this.currentPreparation.reason:this.initialPreparation?.state==='error'?this.initialPreparation.reason:this.error??null;
  const resourcesReady=!invalid&&this.loadTimings?.resourcesReady===true,programsReady=!invalid&&this.loadTimings?.programsReady===true&&(!this.requestedNativeProjection||this.nativeProjectionReady());
  const initialReady=!error&&this.status==='ready'&&resourcesReady&&programsReady&&this.initialPreparation?.state==='ready';
  const exposureReady=!!this.authoredPlayback?.view&&!this.authoredPlayback.exposurePreparation&&!this.authoredPlayback.forceFreshExposure;
  let currentReady=initialReady&&exposureReady&&(!this.currentPreparation||this.currentPreparation.state==='ready'||this.currentPreparation.state==='preparing'&&!!scene&&!!camera);
  // Status readers poll this on every animation update. The presentation path
  // runs the exact visibility/material scan in ensureInitialPrepared(); only
  // report its last validated result here, including live GL handle checks.
  if(currentReady&&scene&&camera)try{currentReady=this.authoredPlayback.world.snapshotReady(scene,camera);}catch(error){return {url:this.url,revision:this.revision,status:'error',error:error.message,resourcesReady,programsReady,initialReady:false,currentReady:false,exposureReady,exposurePreparation,freshDrawHistory};}
  return {url:this.url,revision:this.revision,status:error?'error':this.status,error,resourcesReady,programsReady,initialReady,currentReady,exposureReady,exposurePreparation,freshDrawHistory};
 }
 sync(settings){
  if(this.disposed)return;
  this.exposure=settings?.exposure??1;const url=settings?.url??null,revision=settings?.revision??0;
  if(url===this.url&&revision===this.revision)return;
  this.url=url;this.revision=revision;const generation=++this.generation;this.loadingAbort?.abort();this.loadingAbort=null;this.nativeFrameState=null;this.initialPreparation=null;this.currentPreparation=null;this.nativeProjectionPreparation=null;this.requestedNativeProjection=false;this.loadingPromise=null;this.loadTimings=url?{startedAt:performance.now(),phase:'source',resourcesReady:false,programsReady:false}:null;if(this.sceneMaterialTimings){this.sceneMaterialTimings=null;if(window.slicePreview)window.slicePreview.sceneMaterialTimings=null;}
  gpuLog('info',`Generation bump → ${generation}`);
  this.authoredPlayback?.dispose();this.authoredPlayback=null;this.scene?.dispose();this.scene=null;this.error=null;
  this.contextPrograms?.dispose();this.contextPrograms=null;
  gpuLog('info','Context programs disposed');
  this.status=url?'loading':'embedded';
  if(!url)return;
  const Scene=(window.HaloHost||window.parent).HaloLocalScene;
  if(!Scene){this.status='error';this.error='MCC map renderer unavailable';return;}
  if(!this.prepareContextPrograms())return;
  this.loadingAbort=new AbortController();
  const refreshLoading=()=>{Promise.resolve().then(()=>{if(generation===this.generation)this.refresh();});};
  // A multi-view tile frame (frame-boot.js ?tile=N) names itself and its device size: the scene then
  // uploads the tile texture diet (local-scene.js tileTextureDiet). The main frame and the page pass null.
  const frameTile=(window.HaloHost||window.parent)?.HaloFrameTile??null;
  // Native-only main frame (preview.js nativeOnlyMode, host tiles): the host's NativeRenderer loads and draws the map from the same
  // scene files, so the scene keeps its CPU data (parts, bounds, atmosphere, probes) and skips the WebGL copies (local-scene.js hostDrawn).
  // Decided at load: a live nativeViewMirror toggle then mirrors without a browser map. Opt-out HaloPrototype.hostDrawnMap=false.
  const p=window.HaloPrototype,hostDrawn=!frameTile&&p?.nativeView===true&&p?.nativeViewMirror!==true&&p?.nativeTiles!==false&&p?.hostDrawnMap!==false;
  this.hostDrawn=hostDrawn;
  this.loadingPromise=Scene.load(this.adapter,url,this.hash,{preparedPrograms:this.contextPrograms,signal:this.loadingAbort.signal,hostDrawn,tile:frameTile?{index:frameTile.index,width:frameTile.width,height:frameTile.height}:null,onProgress:progress=>{
   if(generation!==this.generation)return;Object.assign(this.loadTimings,progress);refreshLoading();
  },onShaderProgress:shaderPreparation=>{if(generation===this.generation){this.loadTimings.shaderPreparation=shaderPreparation;refreshLoading();}}}).then(scene=>{
   if(generation!==this.generation){scene.dispose();return;}
   this.scene=scene;scene.refresh=this.refresh;this.status='ready';this.loadTimings={...this.loadTimings,elapsedMs:performance.now()-this.loadTimings.startedAt,textureTimings:scene.textureTimings,sourceCacheTimings:scene.sourceCacheTimings,textureDiet:scene.textureDietStats??null};this.refresh();
  }).catch(e=>{if(generation===this.generation){this.status='error';this.error=e.message;this.loadTimings.phase='error';this.loadTimings.elapsedMs=performance.now()-this.loadTimings.startedAt;this.refresh();}});
 }
 // This readiness route is independent of whole-film corpse preparation. It
 // installs source object/radiance bindings and waits for the actual MRT actor
 // variants before the first fresh-exposure draw can synchronously use them.
 prepareInitial(scene,camera,{nativeProjection=false}={}){
  if(!this.url)return Promise.resolve();
  if(this.initialPreparation)return this.initialPreparation.promise;
  const generation=this.generation,state={state:'preparing',generation,timings:{startedAt:performance.now()}};this.initialPreparation=state;
  gpuLog('info',`prepareInitial gen=${generation}`);
  const check=()=>{if(generation!==this.generation||this.initialPreparation!==state)throw Error('Initial scene preparation cancelled');};
   state.promise=(async()=>{
    await this.loadingPromise;check();state.timings.sceneLoadedMs=performance.now()-state.timings.startedAt;
    if(!this.scene)throw Error(this.error||'Authored map unavailable for initial scene preparation');
    this.authoredPlayback??=new AuthoredLightingPlayback(this.renderer,this.scene,this.refresh);
    const playback=this.authoredPlayback;
    state.timings.authoredStages=[];
    let authoredStage=null;
    const recordAuthoredStage=stage=>{
     const now=performance.now();
     if(authoredStage)state.timings.authoredStages.push({stage:authoredStage.stage,elapsedMs:now-authoredStage.startedAt});
     authoredStage=stage==='complete'?null:{stage,startedAt:now};
     state.timings.phase=stage==='complete'?'world-variants':stage;
     state.timings.phaseStartedAt=now;
    };
    await playback.prepare(scene,recordAuthoredStage,{nativeProjection,expectedGeneration:generation,currentGeneration:()=>this.generation});check();state.timings.authoredPlaybackMs=performance.now()-state.timings.startedAt-state.timings.sceneLoadedMs;
    state.timings.shaderPreparation=this.scene.programPreparation.snapshot();
    state.timings.worldVariants={phase:'starting',completedBatches:0,batchTimings:[]};
    await playback.world.prepare(scene,camera,{onProgress:progress=>Object.assign(state.timings.worldVariants,progress),expectedGeneration:generation,currentGeneration:()=>this.generation});check();state.timings.worldVariantsMs=performance.now()-state.timings.startedAt-state.timings.sceneLoadedMs-state.timings.authoredPlaybackMs;
    // Later replay frames can reveal a different actor, weapon, or retained map
    // prop. Compile their already-created source variants before playback is
    // released; otherwise the first such frame waits for shader linking and
    // texture upload while the previous picture remains on screen.
    if(window.HaloPrototype?.fullMaterialPrewarm!==false){
     const retainedStartedAt=performance.now();state.timings.phase='retained-materials';
     await playback.prepare(scene,undefined,{visibleOnly:false,expectedGeneration:generation,currentGeneration:()=>this.generation});check();
     state.timings.retainedVariants={phase:'starting',completedBatches:0,batchTimings:[]};
     await playback.world.prepare(scene,camera,{allMaterials:true,onProgress:progress=>Object.assign(state.timings.retainedVariants,progress),expectedGeneration:generation,currentGeneration:()=>this.generation});check();
     state.timings.retainedVariantsMs=performance.now()-retainedStartedAt;
     // Shader preparation does not upload source model bitmaps. Upload every
     // referenced texture while the first frame is still gated so revealing a
     // hidden actor or prop cannot pay for its first GPU texture allocation.
     const textures=new Set(),materials=new Set();
     scene.traverse(object=>{for(const material of object.material?(Array.isArray(object.material)?object.material:[object.material]):[]){
      if(materials.has(material))continue;materials.add(material);
      for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
      for(const uniforms of [material.uniforms,material.userData?.nativeUniforms,material.userData?.nativeContrailUniforms])for(const uniform of Object.values(uniforms||{}))if(uniform.value?.isTexture)textures.add(uniform.value);
     }});
     const uploadStartedAt=performance.now();state.timings.phase='retained-textures';
     state.timings.retainedTextureUpload={total:textures.size,completed:0};
     // Yield on elapsed time through message tasks. A nested zero timeout is
     // clamped to 4 ms, so yielding every 16 of ~34k textures spent ~9 s waiting.
     const slices=new PreparationScheduler({check:()=>{check();playback.world.checkContext();}});
     for(const texture of textures){check();playback.world.checkContext();this.renderer.initTexture(texture);state.timings.retainedTextureUpload.completed++;
      const pause=slices.checkpoint('retained-textures');if(pause)await pause;
     }
     state.timings.retainedTextureUpload.yields=slices.yields;state.timings.retainedTextureUpload.maxSliceMs=slices.maxSliceMs;
     check();playback.world.checkContext();state.timings.retainedTextureUpload.elapsedMs=performance.now()-uploadStartedAt;
    }
    state.timings.phase='complete';state.timings.elapsedMs=performance.now()-state.timings.startedAt;
    state.state='ready';gpuLog('success',`prepareInitial gen=${generation} completed in ${Math.round(state.timings.elapsedMs)}ms`);this.refresh();
   })().catch(error=>{
    state.timings.failedPhase=state.timings.phase;state.timings.phaseElapsedMs=performance.now()-(state.timings.phaseStartedAt??state.timings.startedAt);state.timings.phase='error';state.timings.elapsedMs=performance.now()-state.timings.startedAt;
   state.state=generation===this.generation?'error':'cancelled';state.reason=error.message;
   if(generation===this.generation){this.error=error.message;this.refresh();}
   gpuLog(error.message.includes('cancelled')?'warn':'error',`prepareInitial gen=${generation} failed: ${error.message}`);
   throw error;
  });
  return state.promise;
 }
 ensureInitialPrepared(scene,camera,{nativeProjection=false}={}){
  if(!this.url)return true;
  const trace=this.sceneMaterialTrace(),startedAt=trace?performance.now():0;
  this.requestedNativeProjection=nativeProjection;
  if(this.initialPreparation?.state==='error'||this.status==='error')throw Error(this.initialPreparation?.reason||this.error);
  if(nativeProjection&&!this.nativeProjectionReady()){
   if(this.nativeProjectionPreparation?.state==='error')throw Error(this.nativeProjectionPreparation.reason);
   this.prepareNativeProjection().catch(()=>{});
  }
  if(this.initialPreparation?.state==='ready'){
   if(nativeProjection&&!this.nativeProjectionReady()){this.recordSceneMaterialCheck(trace,startedAt,'native-projection');return false;}
   if(this.currentPreparation?.state==='error')throw Error(this.currentPreparation.reason);
    // Object material binding now shares the world's visible-object walk.
    // Readiness still checks every live shader variant after those hooks land.
    const worldStart=trace?performance.now():0,bindingsReady=true,bindingsMs=null,worldReady=this.authoredPlayback.isPrepared(scene,camera),worldReadinessMs=trace?performance.now()-worldStart:null;
   if(bindingsReady&&worldReady){this.recordSceneMaterialCheck(trace,startedAt,'ready',{bindingsReady,worldReady,bindingsMs,worldReadinessMs});return true;}
   // A seek can return to an already prepared view while an older request is
   // still linking unrelated variants. Only the exact live readiness scan can
   // release that frame; the pending job alone must not hold a warm view.
   if(this.currentPreparation?.state==='preparing'){this.recordSceneMaterialCheck(trace,startedAt,'current-preparing',{preparationStartedAt:this.currentPreparation.timings.startedAt,phase:this.currentPreparation.timings.phase});return false;}
    this.recordSceneMaterialCheck(trace,startedAt,'current-required',{bindingsReady,worldReady,bindingsMs,worldReadinessMs,pendingObjects:this.authoredPlayback.world.lastReadinessMisses??null});
   this.prepareCurrent(scene,camera).catch(()=>{});return false;
  }
  // The promise reports errors through state and the readiness notification;
  // attach a rejection handler immediately while this synchronous caller holds.
  this.prepareInitial(scene,camera).catch(()=>{});this.recordSceneMaterialCheck(trace,startedAt,'initial-preparing',{phase:this.initialPreparation?.timings?.phase??null});return false;
 }
 nativeProjectionReady(){return !!this.scene?.nativeProjectionProgram&&this.scene.programPreparation.entries.get(this.scene.nativeProjectionProgram)?.state==='ready';}
 prepareNativeProjection(){
  if(this.nativeProjectionPreparation?.state==='preparing')return this.nativeProjectionPreparation.promise;
  const generation=this.generation,state={state:'preparing',generation,timings:{startedAt:performance.now(),phase:'native-depth'}};this.nativeProjectionPreparation=state;
  const check=()=>{if(generation!==this.generation||this.nativeProjectionPreparation!==state)throw Error('Native projection preparation cancelled');};
  state.promise=(async()=>{check();if(this.contextPrograms)(window.HaloHost||window.parent).HaloLocalScene.submitNativeDepth(this.contextPrograms);await this.loadingPromise;check();if(!this.scene)throw Error(this.error||'Native projection scene unavailable');await this.scene.preparePrograms({nativeProjection:true});check();state.state='ready';state.timings.elapsedMs=performance.now()-state.timings.startedAt;this.refresh();})().catch(error=>{state.state=generation===this.generation?'error':'cancelled';state.reason=error.message;state.timings.elapsedMs=performance.now()-state.timings.startedAt;if(generation===this.generation)this.refresh();throw error;});return state.promise;
 }
 prepareCurrent(scene,camera){
  if(this.currentPreparation?.state==='preparing')return this.currentPreparation.promise;
  const generation=this.generation,playback=this.authoredPlayback,state={state:'preparing',generation,timings:{startedAt:performance.now(),phase:'current-world-variants'}};this.currentPreparation=state;
  const trace=this.sceneMaterialTrace(),record=trace?{generation,startedAt:state.timings.startedAt,state:'preparing',...this.sceneMaterialContext(),timings:state.timings}:null;
  if(trace){trace.preparations.push(record);if(trace.preparations.length>16)trace.preparations.splice(0,trace.preparations.length-16);}
  gpuLog('info',`prepareCurrent gen=${generation}`);
  const check=()=>{if(generation!==this.generation||playback!==this.authoredPlayback)throw Error('Current scene preparation cancelled');};
  let stage=null;
  const onStage=trace?name=>{const now=performance.now();if(stage){stage.endedAt=now;stage.elapsedMs=now-stage.startedAt;}state.timings.stages??=[];stage=name==='complete'?null:{name,startedAt:now};if(stage)state.timings.stages.push(stage);state.timings.phase=name;}:null;
  state.promise=(async()=>{check();await playback.prepareCurrent(scene,camera,progress=>Object.assign(state.timings,progress),{expectedGeneration:generation,currentGeneration:()=>this.generation,onStage});check();state.state='ready';state.timings.elapsedMs=performance.now()-state.timings.startedAt;if(record){record.state='ready';record.endedAt=performance.now();state.timings.worldPreparationStatus=playback.world.preparationStatus??null;state.timings.worldReadinessChecks=playback.world.readinessChecks??null;state.timings.worldPreparationRetries=playback.world.preparationRetries??0;}gpuLog('success',`prepareCurrent gen=${generation} completed in ${Math.round(state.timings.elapsedMs)}ms`);this.refresh();})().catch(error=>{if(stage){stage.endedAt=performance.now();stage.elapsedMs=stage.endedAt-stage.startedAt;}state.state=generation===this.generation?'error':'cancelled';state.reason=error.message;state.timings.elapsedMs=performance.now()-state.timings.startedAt;if(record){record.state=state.state;record.reason=error.message;record.endedAt=performance.now();}if(generation===this.generation){this.error=error.message;this.refresh();}throw error;});return state.promise;
 }
 async prepare(scene,camera,{nativeProjection=false}={}){
  if(!this.scene)return;
  this.authoredPlayback??=new AuthoredLightingPlayback(this.renderer,this.scene,this.refresh);
  await this.authoredPlayback.prepare(scene,undefined,{visibleOnly:false,nativeProjection});
  if(camera)await this.authoredPlayback.world.prepare(scene,camera,{allMaterials:true});
 }
 // Complete native frame entry: map + explicitly registered world materials
 // share radiance/depth before the existing bloom/composite. The caller passes
 // recovered camera state and receives the next checkpoint; no scope resets.
 restoreNativeFrame(checkpoint){
  this.nativeFrameState??=new NativeFrameState();this.nativeFrameState.restore(checkpoint);
 }
 observeExposureTarget(camera,effectTime,environment,world){if(this.scene)this.scene.exposure=this.exposure;this.authoredPlayback?.observeExposureTarget(camera,effectTime,environment,world);}
 ensureExposurePrepared(camera,effectTime,environment,world){
  if(!this.scene)return true;this.scene.exposure=this.exposure;
  this.authoredPlayback??=new AuthoredLightingPlayback(this.renderer,this.scene,this.refresh);
  return this.authoredPlayback.ensureExposurePrepared(camera,effectTime,environment,world);
 }
 draw(camera,effectTime,environment,world){
  if(!this.scene)return false;
  this.scene.exposure=this.exposure;
  this.authoredPlayback??=new AuthoredLightingPlayback(this.renderer,this.scene,this.refresh);
  try{return this.authoredPlayback.draw(camera,effectTime,environment,world);}
  catch(error){this.renderer.resetState();Object.assign(this.authoredPlayback.status,{mode:'unsupported',unsupported:error.message});this.error=error.message;throw error;}
 }
 drawNativeFrame(identity,viewId,camera,effectTime,environment,input,participants){
  if(!this.nativeFrameState)throw Error('Native frame checkpoint must be restored before rendering');
  return this.nativeFrameState.submit(identity,viewId,input,native=>this.drawNative(camera,effectTime,environment,native,participants));
 }
 drawNative(camera,effectTime,environment,native,{scene,worldCamera,materials,post,output,geometry,shadows,actorPasses}){
  if(!this.scene)throw Error('Native local world is not loaded');
  if(!post||!output)throw Error('Resolved native postprocess and output required');
  if(!geometry||!actorPasses||['geometry','beforeShadows','afterShadows'].some(stage=>typeof actorPasses[stage]!=='function'))throw Error('Resolved native actor geometry and radiance passes required');
  let drawWorld;
  if(scene){
   if(!Array.isArray(materials)||!worldCamera)throw Error('Resolved native world participants required');
   this.nativeWorldPass??=new NativeWorldPass(this.renderer);
   for(const entry of materials)this.nativeWorldPass.register(entry.material,entry.contract);
   drawWorld=frame=>this.nativeWorldPass.draw(scene,worldCamera,frame);
  }else if(worldCamera||materials?.length)throw Error('Generic world inputs require a world scene');
  try{return this.scene.drawNativeCamera(camera,this.scene.scene.bounds,{clipGeometry:false,effectTime,environment,managedState:true,nativeGameMode:2,nativeGeometry:geometry,nativeShadows:shadows,actorPasses,drawWorld},native,post,null,output);}
  finally{this.renderer.resetState();}
 }
 dispose(){this.disposed=true;this.generation++;this.contextCanvas?.removeEventListener?.('webglcontextrestored',this.restoreContext);this.loadingAbort?.abort();this.loadingAbort=null;this.initialPreparation=null;this.currentPreparation=null;this.nativeProjectionPreparation=null;this.loadingPromise=null;this.authoredPlayback?.dispose();this.authoredPlayback=null;this.nativeWorldPass?.dispose();this.nativeWorldPass=null;this.scene?.dispose();this.scene=null;this.contextAbort.abort();this.contextPrograms?.dispose();this.contextPrograms=null;}
}
