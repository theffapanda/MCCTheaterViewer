import {NativeObjectLighting,nativePeriodicTable} from './native-object-lighting.js';
import {NativeFrameState} from './native-frame-state.js';
import {NativeWorldPass} from './native-world-pass.js';
import {ViewerExposureClock,seedViewerExposure} from './viewer-exposure-state.js';
import { gpuLog } from './gpu-log.js';
import {motionBlurAvailability} from './motion-blur-history.mjs';
import {accumulateAreaScreenEffects,cameraEyeForward} from './area-screen-effects.js';
import {NativeDynamicLights,viewScaleFromCamera} from './native-dynamic-lights.js';
// Production bridge for the recovered postprocess equations. The map supplies
// camera tags, LUT payloads and the meter bitmap. A film does NOT carry the MCC
// renderer's checkpoint or GPU schedule: this driver owns a fresh viewer view,
// neutral script/display controls, and replay-driven viewer update events. Keep this
// distinction visible; it is not a native frame checkpoint or parity claim.
export class AuthoredLightingPlayback {
 constructor(renderer,local,refresh=()=>{}){
  this.renderer=renderer;this.local=local;this.api=window.parent;this.refresh=refresh;
  this.frames=new NativeFrameState();this.world=new NativeWorldPass(renderer,{getBuffers:()=>{const ldr=this.post?.targets?.get('sceneLdr'),hdr=this.post?.targets?.get('sceneHdr');return ldr&&hdr?{ldr,hdr}:null;}});
  this.post=new this.api.Halo3Postprocess(renderer.getContext(),{deferCompilation:true});this.sequence=0;
  // Objects require their authored albedo, probes and BRDF independently of
  // the baked map. Keep an explicit diagnostic opt-out, not a generic default.
  this.objects=window.HaloPrototype?.objectLighting===false?null:new NativeObjectLighting(local);
  this.exposureClock=new ViewerExposureClock();

  this.status={mode:'authored-postprocess',nativeFrameParity:false,objectMaterials:this.objects?'authored map queries and supported material bindings; partial shader coverage':'simple ambient lighting; object probes disabled for playback',objects:this.objects?.status??{state:'disabled'},cameraHistory:'viewer-initialized',unsupported:null};
 }
 async prepare(scene,onStage,{visibleOnly=true,nativeProjection=false,expectedGeneration=null,currentGeneration=null}={}){
   const startedAt=performance.now();
   gpuLog('info',`prepare expectedGen=${expectedGeneration}`);
   if(this.disposed)throw Error('Authored lighting preparation cancelled');
   onStage?.('map-shaders');
   await this.local.preparePrograms({nativeProjection});
   if(this.disposed)throw Error('Authored lighting preparation cancelled');
   this.status.shaderPreparation=this.local.programPreparation.snapshot();
   onStage?.('postprocess');
   await this.post.prepare();
   if(this.disposed)throw Error('Authored lighting preparation cancelled');
   const visible=visibleOnly?{traverse:scene.traverseVisible.bind(scene)}:scene;
   if(this.objects){
    onStage?.('object-lighting');
    // Install source hooks before world shader preparation and exposure seeding.
    // Revisit newly visible rigs after seeks and equipment changes.
    await this.objects.prepare(this.renderer,visible);
   }
   if(this.disposed)throw Error('Authored lighting preparation cancelled');
  // Vehicle rest geometry depends on the authored blend policy, which is only
  // available after object-lighting queries load. Finish it before compiling
  // any world variant, including retained hidden vehicle instances.
  scene.traverse(object=>object.vehicleController?.finalizeStaticMerges(this.objects));
  // Player armor shares opaque source geometry only after the authored material
  // query has fixed each live blend mode. Translucent decals keep their meshes.
  const bodies=[];scene.traverse(object=>{if(object.userData.finalizeBodyGeometry)bodies.push(object.userData.finalizeBodyGeometry);});
  for(const finalize of bodies)finalize(this.objects);
   onStage?.('world-bindings');
  // Keep one world wrapper per material while lazy object bindings install
  // their own hooks. Retiring the pass here leaves its hook underneath those
  // bindings; registering a replacement would inject the MRT shader twice.
   visible.traverse(object=>{for(const material of [].concat(object.material||[]))try{this.world.register(material);}catch(error){material.userData.sceneRadianceUnsupported=error.message;}});
   onStage?.('complete');
  // Forward generation to world.prepare() so NativeWorldPass can validate
  // against the original generation captured at the start of prepareInitial().
   this._lastExpectedGeneration=expectedGeneration;
   this._lastCurrentGeneration=currentGeneration;
   gpuLog('success',`prepare completed in ${Math.round(performance.now()-startedAt)}ms`);
 }
 isPrepared(scene,camera){
  if(this.disposed)throw Error('Authored lighting preparation cancelled');
  if(this.objects?.status.state!=='ready')return this.world.isPrepared(scene,camera);
  // The world pass already traverses all visible nodes to collect exact shader
  // variants. Bind each authored material during that traversal, before any
  // variant key is checked. Include hidden materials and other camera layers,
  // as the former binding pass did, so dynamic reveals still request resources.
  const bound=new Set();
  return this.world.isPrepared(scene,camera,material=>{if(bound.has(material))return;bound.add(material);const source=material.userData.nativeMaterial;if(source)this.objects.bind(material,source);});
 }
 async prepareCurrent(scene,camera,onProgress,{expectedGeneration=null,currentGeneration=null,onStage=null}={}){
  onStage?.('authored-start');
  const report=onStage?stage=>onStage(stage==='complete'?'authored-complete':stage):undefined;
  await this.prepare(scene,report,{expectedGeneration,currentGeneration});
  if(this.disposed)throw Error('Authored lighting preparation cancelled');
  onStage?.('world-variants');
  await this.world.prepare(scene,camera,{onProgress,expectedGeneration:this._lastExpectedGeneration,currentGeneration:this._lastCurrentGeneration});
  onStage?.('complete');
 }
 initialize(location,frames=this.frames){
  const E=this.api.Halo3Exposure,C=this.api.Halo3FinalComposite,s=this.local.scene;
  const state={previousStops:0,writeIndex:0,meterResources:[-1,-1,-1],selfIllumPreferred:0,selfIllumScale:1,selfIlluminationStops:0,additionalStops:0};
  const view={grading:{flags:1}};E.resetCamera(view,state);
  const {layers}=E.resolveLayers(s.cameraFx,s.lightingSpatial,location,view),selected=C.resolveGrading(layers);
  // The first meter must use this map's sensitivity, not resetCamera's
  // neutral default (for example, Waterfall authors a nonzero sensitivity).
  for(const field of ['autoExposureSensitivity','autoExposureAntiBloom'])state[field]=Math.fround(E.selectTag(layers,field).fields[field].value);
  // No retained MCC LUT is available. Both viewer slots begin with the map's
  // resolved authored LUT, rather than an unrelated captured texture.
  const volume={payload:selected.payload,enabled:true};
  frames.restore({identity:s.sourceMapHash,gradingClock:{initialized:false,lastSeconds:0},grading:{lifecycle:{cachedEnabled:true,requestedEnabled:true,dirty:false,blend:1,resourcePairs:[[0,1],[2,3],[4,5]]},volumes:[volume,volume]},views:[{id:'viewer',cameraState:state,gradingHeader:selected.header}]});
  if(frames===this.frames)this.view=view;return view;
 }
  exposureTarget(camera,effectTime,environment,world,{fullKey=true}={}){
  const {worldCamera,clock,viewKey='viewer'}=world;
  // v8: no token comparison is consumed while there is no preparation request.
  const frameToken=this.exposurePreparation?(world.frameToken??null):null;
  const cameraKey=JSON.stringify([worldCamera.position.toArray(),worldCamera.quaternion.toArray(),worldCamera.fov,this.renderer.domElement.width,this.renderer.domElement.height]);
   return {key:fullKey?JSON.stringify([clock,viewKey,cameraKey,worldCamera.projectionMatrix?.elements,camera,effectTime,environment,this.local.exposure]):null,cameraKey,frameToken};
 }
 observeExposureTarget(camera,effectTime,environment,world){
   const request=this.exposurePreparation,target=this.exposureTarget(camera,effectTime,environment,world,{fullKey:!!request});
  if(!request)return target;
  // A seed is a restore point at its target tick (native: a seek restores game
  // state, then ordinary per-tick adaptation follows). Only a new
  // discontinuity (seek, backward tick, held view switch) invalidates it. A
  // still-preparing seed is also cancelled when its own frame (same clock)
  // changes before the provisional render, so the meter matches that frame.
  // A ready seed is never discarded by camera/token drift or forward playback.
  const next=Object.assign(new ViewerExposureClock(),request.exposureClock).sample(world.clock,world.viewKey??'viewer',target.cameraKey,world.seekEpoch??null);
  const frameChanged=request.state==='preparing'&&world.clock===request.timings.clock&&(request.target.key!==target.key||request.target.frameToken!==target.frameToken);
  if(next.fresh)this.cancelExposurePreparation('Viewer exposure discontinuity');
  else if(frameChanged)this.cancelExposurePreparation('Viewer exposure target changed');
  return target;
 }
 // Install a completed seed as the committed checkpoint at its target tick.
 commitExposureSeed(context){
  this.frames.restore(context.frames.snapshot());this.view=context.view;this.sequence=0;this.status.initialMeterLog=context.meterLog;
  this.exposureClock=context.exposureClock;this.location=context.location;
 }
 cancelExposurePreparation(reason='Viewer exposure preparation cancelled'){
  const request=this.exposurePreparation;if(!request)return;
  request.abort.abort();if(request.token)this.post.cancelExposureReadback(request.token);request.state='cancelled';request.reason=reason;request.timings.phase='cancelled';request.timings.elapsedMs=performance.now()-request.timings.startedAt;
  this.exposurePreparation=null;this.forceFreshExposure=!this.view;
 }
  frameContext(camera,effectTime,environment,world,target){
  const {scene,worldCamera,clock,viewKey='viewer',seekEpoch=null,camoPass}=world;
  if(this.disposed||!this.post.program)throw Error('Prepared authored lighting required before rendering');
  this.local.programPreparation.requireReady(this.local.program);if(camera.nativeViewProjection)this.local.nativeDepthProgram();
  // Reject unsupported scene ownership before advancing camera checkpoints.
  if(scene.background||scene.overrideMaterial)throw Error('Scene pass requires explicit background/override ownership');
   if(this.objects){this.objects.update(scene,{clock,worldCamera,foregroundPass:world.foregroundPass,height:this.renderer.domElement.height,seekEpoch,cullLighting:world.cullLighting===true});this.status.objects=this.objects.status;}
   // GPU simple dynamic lights (slice/native-dynamic-lights.js; HaloPrototype.dynamicLights=false turns
   // them off): one per-view list for the map pass and every object material. Orthographic orbit views
   // have no native projected-size priority and get none. A failure leaves this frame unlit by dynamic
   // lights and is reported; it never stops the frame.
   let simpleLights=null;
   if(world.dynamicLights&&this.objects?.queries){
    if(worldCamera.isOrthographicCamera)this.status.dynamicLights={state:'unsupported',reason:'orthographic view'};
    else try{this.dynamicLights??=new NativeDynamicLights();this.dynamicLights.update({...world.dynamicLights,queries:this.objects.queries,throttle:this.local.scene.performanceThrottle,periodicTable:nativePeriodicTable(),clock,eye:worldCamera.position.toArray(),viewScale:viewScaleFromCamera(worldCamera)});this.status.dynamicLights=this.dynamicLights.status;if(this.dynamicLights.count)simpleLights=this.dynamicLights;}
    catch(error){this.status.dynamicLights={state:'error',reason:error.message};}
   }else if(this.status.dynamicLights)this.status.dynamicLights={state:'disabled'};
   this.local.simpleLights=simpleLights;this.objects?.setSimpleLights?.(simpleLights);
  const data=this.local.scene,spatial=data.lightingSpatial;
  if(!spatial||!data.cameraFx||!this.local.exposureWeight)throw Error('Prepared map lacks authored camera, spatial or exposure-weight data');
  const position=worldCamera.position.toArray(),mask=spatial.bsps.reduce((m,b)=>m|(1<<b.index),0),location=this.api.Halo3Spatial.locate(spatial,position,mask,this.location);
  // Outside the BSP, use the authored scenario/global camera defaults. Missing
  // object probes remain explicit; never change the whole frame's lighting.
  const exposureClock=Object.assign(new ViewerExposureClock(),this.exposureClock),timing=exposureClock.sample(clock,viewKey,target.cameraKey,seekEpoch);
  if(this.forceFreshExposure)timing.fresh=true;
  const fresh=!this.view||timing.fresh,frames=fresh?new NativeFrameState():this.frames,view=fresh?this.initialize(location,frames):this.view;
  const gl=this.renderer.getContext(),C=this.api.Halo3FinalComposite;
   // Area screen effects near this view (halo3.dll 0x18028572F -> 0x1801C64E8): accumulator [0] is the
   // camera update's additional stops (0x1802847A8, camera +0x284); the rest feeds the composite.
   // Default on; HaloPrototype.areaScreenEffects=false restores the prior neutral screen-effect base.
   const areaEnabled=globalThis.window?.HaloPrototype?.areaScreenEffects!==false;
   const {eye,forward}=cameraEyeForward(worldCamera),areaScreen=areaEnabled?accumulateAreaScreenEffects(C,world.areaScreenEffects,eye,forward,world.areaScreenView):{screen:C.screenEffectBase(),applied:0,unsupported:['opt-in-unverified-against-mcc']},screen=areaScreen.screen;
   this.status.areaScreenEffects={enabled:areaEnabled,applied:areaScreen.applied,unsupported:areaScreen.unsupported,accumulator:screen,firstPersonTrackId:world.areaScreenView?.firstPersonTrackId??null,global:world.areaScreenView?.globalScreenEffect?.source??null};
   const inputs={scriptFlags:0,debugLock:false,tickRate:60,scriptMix:0,scriptStops:0,scriptOffset:0,scriptGain:1,brightnessStops:Math.log2(this.local.exposure||1),additionalStops:screen[0],globalGain:1,scaleOverrideEnabled:false,scaleOverride:1};
  // FXAA: native rasterizer\shaders\fxaa (halo3-postprocess.js fxaaFragment) when the user's MCC
  // Halo 3 AntiAliasing is on; HaloPrototype.fxaa overrides it.
  const mccSettings=globalThis.window?.HaloMccVideoSettings??globalThis.window?.parent?.HaloMccVideoSettings??null;
  const fxaa=globalThis.window?.HaloPrototype?.fxaa??mccSettings?.antiAliasing===true;
  const composite={...C.compositeParameters(inputs.globalGain,true,screen),hueColumns:C.hueColumns([0,1,1,1,1],screen),gradingBlend:1,fxaa:fxaa===true};
  const input={updateCamera:false,view,location,inputs,composite,gradingTime:{active:true,ticks:timing.tick,tickDuration:1/60},hdrScale:128,yDirection:-1,resourceId:null};
  const output={framebuffer:null,width:this.renderer.domElement.width,height:this.renderer.domElement.height,internal:gl.RGBA8};
  // halo3.dll 29966C (299724..2997B3) stores ps_postprocess_pixel_size (cbuffer
  // 0x420000) = 1/(source surface width, height) for every postprocess draw,
  // including exposure_downsample (shader 35, issued by 29AEA0 at 29B072).
  // There is no minimum tap footprint for small sources. Using that footprint here measured
  // 0.4 stops darker than the prior 4x8 minimum on the Cyberdyne tick-3606 first-person frame
  // and further from the MCC capture (which is brighter than both), so the prior minimum stays
  // until the meter matches native frames.
   const lowWidth=Math.max(1,Math.floor(output.width/128)),lowHeight=Math.max(1,Math.floor(output.height/128));
   this.status.meterSampling=lowWidth<4||lowHeight<8?'viewer minimum 4x8 footprint; native tiny-viewport behavior unverified':'native source-texel footprint';
   const mapOptions={clipGeometry:false,effectTime,environment,managedState:true,nativeGameMode:2,viewerMeterMinimumFootprint:true,drawPhaseTimings:world.drawPhaseTimings??null,drawWorld:frame=>{
    this.objects?.syncAtmosphere();this.objects?.syncMinimumLighting(frame.profile,world.minimumLighting);
    // C-3 projected shadows: albedo/normal pass + structure depth before the
    // world (objects/actors), caster/volume/receiver after it (LocalScene
    // drawNative nativeShadows position; NativeWorldPass.draw ends in
    // renderer.resetState(), which the shadow passes rely on instead of
    // per-pass GL state queries). Shadow failures leave the frame
    // unshadowed; a throwing world pass aborts the frame either way.
    const shadows=this.objects?.beginPlaybackShadows?.({gl:frame.gl,post:this.post,frame,mapCamera:frame.camera,bounds:data.bounds,mapOptions,worldCamera,resetState:()=>this.renderer.resetState()})??null;
    try{return this.world.draw(scene,worldCamera,frame,{camoPass,foregroundPass:world.foregroundPass,drawPhaseTimings:mapOptions.drawPhaseTimings});}
    finally{if(shadows)this.objects.endPlaybackShadows(shadows,frame,this.post);}
   }};
  const render=(native,outputTarget=output)=>this.local.drawNativeCamera(camera,data.bounds,mapOptions,native,this.post,null,outputTarget);
  return {data,spatial,location,view,frames,exposureClock,timing,fresh,input,output,mapOptions,render};
 }
 ensureExposurePrepared(camera,effectTime,environment,world){
  const target=this.observeExposureTarget(camera,effectTime,environment,world),previous=this.exposurePreparation;
  if(previous){if(previous.state==='error')throw Error(previous.reason);return previous.state==='ready';}
  // Check freshness without advancing the committed clock or camera state.
  const clock=Object.assign(new ViewerExposureClock(),this.exposureClock),timing=clock.sample(world.clock,world.viewKey??'viewer',target.cameraKey,world.seekEpoch??null);
  if(this.view&&!timing.fresh&&!this.forceFreshExposure)return true;
  // Snapshot synchronously before request publication, callbacks, or the first await.
  // Plain string frameToken callers retain the same immutable request identity.
   target.key=this.exposureTarget(camera,effectTime,environment,world).key;
   target.frameToken=world.frameToken??null;
  const request={target,exposureClock:clock,state:'preparing',abort:new AbortController(),timings:{startedAt:performance.now(),phase:'native-first-use',clock:world.clock,viewKey:world.viewKey??'viewer'}};this.exposurePreparation=request;
  this.status.freshDrawTimings=request.timings;const history=this.status.freshDrawHistory??=[];if(history.length>=8)history.splice(1,1);history.push(request.timings);
  const check=()=>{if(this.disposed||request.abort.signal.aborted||this.exposurePreparation!==request)throw Error('Viewer exposure preparation cancelled');};
  request.promise=(async()=>{
   check();let cleanup;
   // Prepare the real native surface/MRT pipeline in private targets before
   // submitting the whole map. The checkpoint and meter are untouched here.
   try{cleanup=world.beforeProvisional?.();check();request.context=this.frameContext(camera,effectTime,environment,world,target);const gl=this.renderer.getContext();request.rasterState={depthFunction:gl.getParameter(gl.DEPTH_FUNC),depthClear:gl.getParameter(gl.DEPTH_CLEAR_VALUE),depthRange:Array.from(gl.getParameter(gl.DEPTH_RANGE))};}
   finally{try{if(typeof cleanup==='function')cleanup();}finally{this.renderer.resetState();}}
   const context=request.context;
   const E=this.api.Halo3Exposure,state=context.frames.views.get('viewer').cameraState,profile={...E.frameFactors({...context.input.inputs,...state}),bloom:{...E.bloomParameters(state,context.input.inputs),hdrScale:context.input.hdrScale,yDirection:context.input.yDirection}};
   await this.local.prepareNativeSurfaceFirstUse(camera,context.data.bounds,context.mapOptions,profile,this.post,context.output,{signal:request.abort.signal,rasterState:request.rasterState,onProgress:progress=>{request.timings.nativeFirstUse=progress;}});check();
   request.timings.phase='provisional-submit';const provisionalStartedAt=performance.now();cleanup=null;
   // Every provisional still draws the complete radiance scene and the exact
   // six FP16 reductions. The verified warm path omits only downstream bloom
   // finishing and the private composite, neither of which feeds the meter.
   const hadMeterOnly=Object.hasOwn(context.mapOptions,'viewerExposureMeterOnly'),previousMeterOnly=context.mapOptions.viewerExposureMeterOnly;
   try{cleanup=world.beforeProvisional?.();check();
   const output={...context.output,framebuffer:this.post.target('viewerExposureProvisional',context.output.width,context.output.height,context.output.internal).framebuffer};
   context.mapOptions.viewerExposureMeterOnly=globalThis.window?.HaloPrototype?.provisionalMeterOnly!==false&&this.post.canPrepareExposureMeterOnly(output);
   context.input.resourceId=31;const result=context.frames.submit(context.data.sourceMapHash,'viewer',context.input,native=>context.render(native,output));request.timings.meterOnly=result.viewerExposureMeterOnly===true;}
   finally{if(hadMeterOnly)context.mapOptions.viewerExposureMeterOnly=previousMeterOnly;else delete context.mapOptions.viewerExposureMeterOnly;try{if(typeof cleanup==='function')cleanup();}finally{this.renderer.resetState();}}
   request.token=this.post.exposureReadbackToken(31);request.timings.provisionalSubmitMs=performance.now()-provisionalStartedAt;request.timings.phase='meter-fence';
   const meterStartedAt=performance.now(),meter=await this.post.waitExposureReadback(request.token,{signal:request.abort.signal,onProgress:progress=>Object.assign(request.timings,{meterPolls:progress.polls,meterWaitMs:progress.elapsedMs,meterPollMaxMs:Math.max(request.timings.meterPollMaxMs||0,progress.pollMs)})});check();
   request.timings.meterReadbackMs=performance.now()-meterStartedAt;request.timings.phase='exposure-seed';
   const checkpoint=context.frames.snapshot(),{layers,palette}=this.api.Halo3Exposure.resolveLayers(context.data.cameraFx,context.spatial,context.location,context.view);
   checkpoint.views[0].cameraState=seedViewerExposure(this.api.Halo3Exposure,checkpoint.views[0].cameraState,layers,palette,context.input.inputs,meter.value);context.frames.restore(checkpoint);context.meterLog=meter.value;
   request.state='ready';request.timings.phase='awaiting-presentation';request.timings.elapsedMs=performance.now()-request.timings.startedAt;this.refresh();
  })().catch(error=>{if(this.exposurePreparation===request&&!this.disposed){request.state='error';request.reason=error.message;request.timings.phase='error';request.timings.elapsedMs=performance.now()-request.timings.startedAt;if(request.token)this.post.cancelExposureReadback(request.token);this.refresh();}throw error;});
  request.promise.catch(()=>{});return false;
 }
 collectExposureReadback(clock,seekEpoch=null){
  if(this.disposed||this.post.disposed||this.post.contextInvalidated||this.renderer.getContext?.()?.isContextLost?.()||!this.view||this.exposurePreparation||globalThis.window?.HaloPrototype?.asyncExposure===false)return;
  // Drain the committed queue before viewport changes, depth captures, shadow
  // preparation or world submission. Seeks use their own token-checked seed.
  if(!Number.isFinite(clock)||Math.trunc(clock)<=this.exposureClock.tick||
   (Number.isInteger(seekEpoch)&&this.exposureClock.seekEpoch!==null&&seekEpoch!==this.exposureClock.seekEpoch))return;
  const state=this.frames.views.get('viewer')?.cameraState;
  if(state?.readbackCount!==3)return;
  const resource=this.api.Halo3Exposure.meterRequest(state);
  if(resource!==null)this.post.pollExposureReadback(resource,{wait:false});
 }
 draw(camera,effectTime,environment,world){
  const target=this.observeExposureTarget(camera,effectTime,environment,world);let request=this.exposurePreparation;
  if(request&&request.state!=='ready')throw Error(request.reason||'Prepared viewer exposure required before rendering');
  if(request&&world.clock!==request.timings.clock){
   // Playback moved on while the seed completed: restore at the seed's
   // target tick, then this frame is ordinary per-tick playback from it.
   this.commitExposureSeed(request.context);request.timings.phase='committed-before-playback-frame';
   this.exposurePreparation=null;this.forceFreshExposure=false;request=null;
  }
  const context=request?.context??this.frameContext(camera,effectTime,environment,world,target),{data,location,timing,input,output}=context;
   // A prepared context may originate from a pending frame. Attribute its
   // final submission to the active completed frame, never the old request.
   context.mapOptions.drawPhaseTimings=world.drawPhaseTimings??null;
  if(context.fresh){if(!request)throw Error('Prepared viewer exposure required before rendering');this.commitExposureSeed(context);}
  this.exposureClock=context.exposureClock;this.location=location;
  const freshTimings=request?.timings;
  const cameraState=this.frames.views.get('viewer').cameraState;
  // Fill the three-slot queue before adapting; a cold zero is not a scene
  // measurement. Paused redraws neither consume nor enqueue meter resources.
   input.updateCamera=timing.advance&&!timing.fresh&&cameraState.readbackCount===3;
   // This is the viewer's exposure schedule, not a recovered MCC GPU schedule.
   // A busy meter must not turn into a synchronous GPU wait inside presentation.
   // Keep both the exposure checkpoint and its queue intact until the oldest
   // measurement completes. World/camera motion still renders this frame.
   let meterPending=false;
   if(input.updateCamera&&globalThis.window?.HaloPrototype?.asyncExposure!==false){
    const resource=this.api.Halo3Exposure.meterRequest(cameraState);
    if(resource!==null)meterPending=!this.post.pollExposureReadback(resource,{wait:false,collect:false}).ready;
    if(meterPending)input.updateCamera=false;
   }
   input.resourceId=!meterPending&&(timing.advance||timing.fresh)?31+(this.sequence++%3):null;
   this.status.meterPending=meterPending;
   this.status.meterDeferredFrames=(this.status.meterDeferredFrames||0)+Number(meterPending);
   if(freshTimings)freshTimings.phase='final-submit';
   const finalStartedAt=freshTimings?performance.now():0;
   const previousHandoff=context.mapOptions.callerResetsState;
   // Presentation draws only. MCC GameUserSettings.ini GraphicsQualityThrottlesPerGame[2]
   // MotionBlur (a boolean, no amount) is host video-settings byte 0x12, copied to halo3.dll
   // 182D3A252 (1802DA4A5); 1800D88EC SETS disable flag 0x20 in 180A7E060 when it is 0, and
   // 180283FBC / 180284B0F / 1802837C0 skip blur, static and inhibit modes on that flag. DLL
   // default 1 (180006BF8); the native captures imported MotionBlur=True (events.jsonl
   // videoSettings motionBlur=1). On when the user's MCC MotionBlur is on (the native rule);
   // HaloPrototype.motionBlur=false opts out. Unresolved inputs: sky/decal/effect/fog alpha, no
   // distortion buffer, presentation-frame camera history.
   // Crosshair: screen centre, the anchor the viewer HUD
   // already uses for the CHUD crosshair point (per-user native offset not recorded here).
   // damage: motion_blur_adjustment (tag_test 1405B7F70) of the followed player's drdf motion
   // blur [cap, effect, center falloff], published per frame by preview.js (damage-response.js).
   const damage=globalThis.window?.slicePreview?.damageResponse?.motionBlur;
   const mccBlur=(globalThis.window?.HaloMccVideoSettings??globalThis.window?.parent?.HaloMccVideoSettings??null)?.motionBlur;
   context.mapOptions.motionBlur={enabled:globalThis.window?.HaloPrototype?.motionBlur!==false&&mccBlur!==false,crosshair:[.5,.5],damage:Array.isArray(damage)&&damage.length===3&&damage.every(Number.isFinite)?damage:[1,1,1],historyKey:JSON.stringify([world.seekEpoch??null,world.viewKey??'viewer'])};
   context.mapOptions.callerResetsState=globalThis.window?.HaloPrototype?.nativeStateHandoff!==false;
   let result;
   try{result=this.frames.submit(data.sourceMapHash,'viewer',input,native=>context.render(native,output));}
   finally{context.mapOptions.callerResetsState=previousHandoff;delete context.mapOptions.motionBlur;this.renderer.resetState();}
   // The user's MCC Halo 3 MotionBlur / AntiAliasing settings (host HaloMccVideoSettings) are
   // reported, not applied: blur stays opt-in until verified, and the native FXAAPS pass is untraced.
   const mccVideo=globalThis.window?.HaloMccVideoSettings??globalThis.window?.parent?.HaloMccVideoSettings??null;
   this.status.motionBlur={...motionBlurAvailability,frame:result?.motionBlur??null,mccMotionBlur:mccVideo?.motionBlur??null,mccAntiAliasing:mccVideo?.antiAliasing??null};
   if(result?.motionBlur?.settle&&!this.blurSettlePending){this.blurSettlePending=true;requestAnimationFrame(()=>{this.blurSettlePending=false;if(!this.disposed)this.refresh();});}
   if(freshTimings){freshTimings.finalSubmitMs=performance.now()-finalStartedAt;freshTimings.elapsedMs=performance.now()-freshTimings.startedAt;freshTimings.phase='complete';}
  this.exposurePreparation=null;this.forceFreshExposure=false;
  Object.assign(this.status,{mode:'authored-postprocess',unsupported:this.world.unsupported?.join('; ')||null,cameraHistory:'measured viewer checkpoint at first use, every seek and every view switch while the clock is held (native state is game state, render game globals; native update has no pause gate, seed = converged limit); carried through ordinary playback, camera cuts and player switches while the clock moves',exposureClock:'replay ticks; held redraws do not update',cameraUpdated:input.updateCamera,frames:(this.status.frames||0)+1,exposure:result.profile.exposure,alternateExposure:result.profile.alternateExposure,meterReadback:result.readback?.ready===true,location});
  return true;
 }
 dispose(){this.cancelExposurePreparation();this.disposed=true;this.objects?.dispose();this.world.dispose();this.post.dispose();}
}
