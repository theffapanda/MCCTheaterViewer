import {NativeObjectLighting,nativePeriodicTable,lightingViewKey} from './native-object-lighting.js';
import {NativeFrameState} from './native-frame-state.js';
import {NativeWorldPass} from './native-world-pass.js';
import {ViewerExposureClock,seedViewerExposure,ViewerExposureHistory,replayViewerExposure,estimatedExposureRun,PAST_STEP,PAST_VIEWS} from './viewer-exposure-state.js';
import { gpuLog } from './gpu-log.js';
import {motionBlurAvailability} from './motion-blur-history.mjs';
import {accumulateAreaScreenEffects,lastingAdditionalStops,cameraEyeForward} from './area-screen-effects.js';
import {NativeDynamicLights,viewScaleFromCamera} from './native-dynamic-lights.js';
// Production bridge for the recovered postprocess equations. The map supplies
// camera tags, LUT payloads and the meter bitmap. A film does NOT carry the MCC
// renderer's checkpoint or GPU schedule: this driver owns a fresh viewer view,
// neutral script/display controls, and replay-driven viewer update events. Keep this
// distinction visible; it is not a native frame checkpoint or parity claim.
export class AuthoredLightingPlayback {
 // objects: the object lighting the world began loading with the scene (local-world.js), else one is made here.
 static objectLighting(local){return window.HaloPrototype?.objectLighting===false?null:new NativeObjectLighting(local);}
 constructor(renderer,local,refresh=()=>{},objects=undefined){
  this.renderer=renderer;this.local=local;this.api=(window.HaloHost||window.parent);this.refresh=refresh;
  this.frames=new NativeFrameState();this.world=new NativeWorldPass(renderer,{getBuffers:()=>{const ldr=this.post?.targets?.get('sceneLdr'),hdr=this.post?.targets?.get('sceneHdr');return ldr&&hdr?{ldr,hdr}:null;}});
  this.post=new this.api.Halo3Postprocess(renderer.getContext(),{deferCompilation:true});this.sequence=0;
  // Objects require their authored albedo, probes and BRDF independently of
  // the baked map. Keep an explicit diagnostic opt-out, not a generic default.
  this.objects=objects===undefined?AuthoredLightingPlayback.objectLighting(local):objects;
  this.exposureClock=new ViewerExposureClock();
  // Per-tick exposure targets of forward playback for the seek replay (viewer-exposure-state.js).
  // HaloPrototype.exposureSeekReplay=false restores the converged seed alone.
  this.exposureHistory=new ViewerExposureHistory();

  this.status={mode:'authored-postprocess',nativeFrameParity:false,objectMaterials:this.objects?'authored map queries and supported material bindings; partial shader coverage':'simple ambient lighting; object probes disabled for playback',objects:this.objects?.status??{state:'disabled'},cameraHistory:'viewer-initialized',unsupported:null};Object.defineProperty(this.status,'exposureHistory',{value:this.exposureHistory,enumerable:false});// diagnostics: per-tick targets for MCC comparison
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
 // Host-drawn multi-view tiles (slice/native-tile-exposure.js): the map's camera-fx data, the main view's camera tag and the last
 // frame's inputs, so each tile can run the native per-window exposure state at its own camera location.
 tileExposureContext(){
  const s=this.local?.scene,spatial=s?.lightingSpatial;if(!this.view||!spatial||!s.cameraFx||!this.lastInputs)return null;
  const mask=spatial.bsps.reduce((m,b)=>m|(1<<b.index),0),locate=this.api.Halo3Spatial.locate;
  const C=this.api.Halo3FinalComposite,area=this.lastAreaScreen;
  // A tile's screen-effect accumulator at its own eye / forward with its own first-person owner: the additional stops for its camera
  // update and its composite terms (hue columns, contrast), as the main view's frameContext derives them. Area effects off: none.
  const screen=area&&C?(eye,forward,firstPersonTrackId)=>{
   const r=accumulateAreaScreenEffects(C,area.datums,eye,forward,{firstPersonTrackId,globalScreenEffect:area.global}),acc=r.screen;
   return {additionalStops:acc[0],composite:{hueColumns:C.hueColumns([0,1,1,1,1],acc).flat().map(Number),contrast:C.compositeParameters(1,true,acc).contrast},applied:r.applied.length};
  }:null;
  return {api:this.api.Halo3Exposure,spatial,cameraFx:s.cameraFx,view:this.view,inputs:this.lastInputs,screen,locate:(position,previous)=>locate(spatial,position,mask,previous)};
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
  if(request.state==='preparing')this.lastSeedCancel={at:performance.now(),clock:request.timings.clock,holdUntil:request.holdUntil??0};
  request.abort.abort();if(request.token)this.post.cancelExposureReadback(request.token);request.state='cancelled';request.reason=reason;request.timings.phase='cancelled';request.timings.elapsedMs=performance.now()-request.timings.startedAt;
  this.exposurePreparation=null;this.forceFreshExposure=!this.view;
 }
  frameContext(camera,effectTime,environment,world,target,carry=false){
  const {scene,worldCamera,clock,viewKey='viewer',seekEpoch=null,camoPass}=world;
  if(this.disposed||!this.post.program)throw Error('Prepared authored lighting required before rendering');
  this.local.programPreparation.requireReady(this.local.program);if(camera.nativeViewProjection)this.local.nativeDepthProgram();
  // Reject unsupported scene ownership before advancing camera checkpoints.
  if(scene.background||scene.overrideMaterial)throw Error('Scene pass requires explicit background/override ownership');
   // Stage 3: a tile that reuses the presented tick (world.sharedLighting) keeps the object lighting
   // the presented draw computed for every object (that draw lights uncullled while tiles are shown).
   // Per-tick lighting (11-22, lightingViewKey): a culled presented draw is reused too when the view and the lighting
   // instance's state are the same (HaloPrototype.lightingPerTick=false keeps the full-only rule).
   const last=this.lastObjectLighting,cull=world.cullLighting===true,height=this.renderer.domElement.height;
   const lightingKey=this.objects&&cull?lightingViewKey(worldCamera,world.foregroundPass,height,cull):null;
   const shared=world.sharedLighting===true&&last&&last.clock===clock&&last.scene===scene&&(last.full||(window.HaloPrototype?.lightingPerTick!==false&&!!this.objects&&last.viewKey===lightingKey&&last.objectsKey===this.objects.updateKey()));
   // Host-owned object lighting (world.hostLighting: native-only mode with the host's lighting resources ready): the host
   // advances the probe caches from the packet's roots; the JS keeps only hostUpdate's remainder.
   if(this.objects&&!shared&&world.hostLighting===true&&typeof this.objects.hostUpdate==='function'&&this.objects.hostUpdate(clock)){this.status.objects=this.objects.status;this.lastObjectLighting={clock,scene,full:!cull,viewKey:lightingKey,objectsKey:this.objects.updateKey()};}
   else if(this.objects&&!shared){this.objects.update(scene,{clock,worldCamera,foregroundPass:world.foregroundPass,height,seekEpoch,cullLighting:cull});this.status.objects=this.objects.status;this.lastObjectLighting={clock,scene,full:!cull,viewKey:lightingKey,objectsKey:this.objects.updateKey()};}
   else if(this.objects&&shared){const s=this.objects.status;s.sharedDraws=(s.sharedDraws||0)+1;if(!last.full)s.perTickSkips=(s.perTickSkips||0)+1;}
   // GPU simple dynamic lights (slice/native-dynamic-lights.js; HaloPrototype.dynamicLights=false turns
   // them off): one per-view list for the map pass and every object material. Orthographic orbit views
   // have no native projected-size priority and get none. A failure leaves this frame unlit by dynamic
   // lights and is reported; it never stops the frame.
   let simpleLights=null;
   if(world.dynamicLights&&this.objects?.queries){
    if(worldCamera.isOrthographicCamera)this.status.dynamicLights={state:'unsupported',reason:'orthographic view'};
    else try{this.dynamicLights??=new NativeDynamicLights();this.dynamicLights.update({...world.dynamicLights,queries:this.objects.queries,throttle:this.local.scene.performanceThrottle,periodicTable:nativePeriodicTable(),clock,eye:worldCamera.position.toArray(),viewScale:viewScaleFromCamera(worldCamera)});this.status.dynamicLights=this.dynamicLights.status;if(this.dynamicLights.count||this.dynamicLights.candidates?.length)simpleLights=this.dynamicLights;}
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
  // carry: draw with the committed (previous view's) camera state while a new
  // view's seed is still being measured.
  const fresh=!carry&&(!this.view||timing.fresh),frames=fresh?new NativeFrameState():this.frames,view=fresh?this.initialize(location,frames):this.view;
  const gl=this.renderer.getContext(),C=this.api.Halo3FinalComposite;
   // Area screen effects near this view (halo3.dll 0x18028572F -> 0x1801C64E8): accumulator [0] is the
   // camera update's additional stops (0x1802847A8, camera +0x284); the rest feeds the composite.
   // Default on; HaloPrototype.areaScreenEffects=false restores the prior neutral screen-effect base.
   const areaEnabled=globalThis.window?.HaloPrototype?.areaScreenEffects!==false;
   const {eye,forward}=cameraEyeForward(worldCamera),areaScreen=areaEnabled?accumulateAreaScreenEffects(C,world.areaScreenEffects,eye,forward,world.areaScreenView):{screen:C.screenEffectBase(),applied:0,unsupported:['opt-in-unverified-against-mcc']},screen=areaScreen.screen;
   // The frame's datums and view inputs, kept for the host-drawn tiles (tileExposureContext().screen): each tile is a render window
   // whose accumulator is its own eye's (0x1801C64E8 runs once per view render).
   this.lastAreaScreen=areaEnabled?{datums:world.areaScreenEffects,global:world.areaScreenView?.globalScreenEffect??null}:null;
   this.status.areaScreenEffects={enabled:areaEnabled,applied:areaScreen.applied,unsupported:areaScreen.unsupported,accumulator:screen,firstPersonTrackId:world.areaScreenView?.firstPersonTrackId??null,global:world.areaScreenView?.globalScreenEffect?.source??null};
   const inputs={scriptFlags:0,debugLock:false,tickRate:60,scriptMix:0,scriptStops:0,scriptOffset:0,scriptGain:1,brightnessStops:Math.log2(this.local.exposure||1),additionalStops:screen[0],globalGain:1,scaleOverrideEnabled:false,scaleOverride:1};this.lastInputs=inputs;
   const seedAdditionalStops=fresh&&areaEnabled&&areaScreen.applied.length?lastingAdditionalStops(C,world.areaScreenEffects,eye,forward,world.areaScreenView):screen[0];
  // FXAA: native rasterizer\shaders\fxaa (the host's copy, NativeRenderer.cs) when the user's MCC
  // Halo 3 AntiAliasing is on; HaloPrototype.fxaa overrides it.
  const mccSettings=globalThis.window?.HaloMccVideoSettings??((globalThis.HaloHost||globalThis.window?.parent)||globalThis.window?.parent)?.HaloMccVideoSettings??null;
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
   const mapOptions={clipGeometry:false,effectTime,environment,managedState:true,flareCamera:worldCamera,nativeGameMode:2,viewerMeterMinimumFootprint:true,drawPhaseTimings:world.drawPhaseTimings??null,replayTick:world.mapReplayTick===true,nativeOnly:world.nativeOnly===true,nativeMeter:world.nativeMeter??null,drawWorld:frame=>{
    // The shared depth holds the authored map and actor geometry here, before the world's
    // objects and effects draw into it: the soft-particle depth input (NativeParticleDepth).
    world.adoptSceneDepth?.(frame);
    this.objects?.syncAtmosphere();this.objects?.syncMinimumLighting(frame.profile,world.minimumLighting);
    // Native-only delta tick (preview.js nativeDeltaCapture): the retained picture refreshed in place; no world pass.
    if(frame.nativeOnly&&world.nativeDelta===true&&typeof world.nativeDeltaCapture==='function'){const delta=world.nativeDeltaCapture();mapOptions.drawPhaseTimings?.nativeMark('native-world-delta');return {delta};}
    mapOptions.drawPhaseTimings?.nativeMark('native-shadows-begin');
    const result=this.world.draw(scene,worldCamera,frame,{camoPass,foregroundPass:world.foregroundPass,drawPhaseTimings:mapOptions.drawPhaseTimings,viewHiddenRoots:world.viewHiddenRoots??null,sharedLighting:world.sharedLighting===true,tickKey:clock+'|'+(seekEpoch??'')+'|'+(this.objects?.status?.frames??0),tileCache:world.tileCache??null});mapOptions.drawPhaseTimings?.nativeMark('native-world-pass');return result;
   }};
  const render=(native,outputTarget=output)=>this.local.drawNativeCamera(camera,data.bounds,mapOptions,native,this.post,null,outputTarget);
  return {data,spatial,location,view,frames,exposureClock,timing,fresh,input,output,mapOptions,render,seedAdditionalStops};
 }
 ensureExposurePrepared(camera,effectTime,environment,world){
  const target=this.observeExposureTarget(camera,effectTime,environment,world),previous=this.exposurePreparation;
  if(previous){if(previous.state==='error')throw Error(previous.reason);return previous.state==='ready'||previous.carry===true&&!!this.view;}
  // Check freshness without advancing the committed clock or camera state.
  const clock=Object.assign(new ViewerExposureClock(),this.exposureClock),timing=clock.sample(world.clock,world.viewKey??'viewer',target.cameraKey,world.seekEpoch??null);
  if(this.view&&!timing.fresh&&!this.forceFreshExposure)return true;
  // Snapshot synchronously before request publication, callbacks, or the first await.
  // Plain string frameToken callers retain the same immutable request identity.
   target.key=this.exposureTarget(camera,effectTime,environment,world).key;
   target.frameToken=world.frameToken??null;
  // A seek or a view switch used to hold the old picture until this seed was
  // measured (a provisional scene draw, a meter readback, then the real draw).
  // With a committed camera state available, the new view is drawn at once
  // with that carried exposure and the seed is measured afterwards; the next
  // draw commits it. The native camera update also starts a new view from the
  // previous state and adapts (viewer-exposure-state.js); the seed is its
  // converged limit. HaloPrototype.exposureCarryFirstFrame=false restores the hold.
  const carry=!!this.view&&globalThis.window?.HaloPrototype?.exposureCarryFirstFrame!==false;
  const request={target,carry,exposureClock:clock,state:'preparing',abort:new AbortController(),timings:{startedAt:performance.now(),phase:'native-first-use',clock:world.clock,viewKey:world.viewKey??'viewer'}};this.exposurePreparation=request;
  // Taken now, while the page's camera is this tick's: playback may move on before the seed is measured.
  try{const at=Math.trunc(world.clock);request.pastViews=globalThis.window?.HaloPrototype?.exposurePastViews===false?null:world.exposurePastViews?.(Array.from({length:PAST_VIEWS},(_,i)=>at-(i+1)*PAST_STEP).filter(t=>t>=0))??null;}catch(error){request.timings.pastViewsError=String(error?.message||error);}
  // Held first picture (12-13): the carried frame differs from the seeded one by the exposure change between the two views
  // (measured up to 25%, shown 70-110 ms: one brightness step after each seek). While the film is stopped the host is asked
  // to keep the old picture until the seeded frame, for at most exposureHoldMs (preview.js sends presentationHoldMs with the
  // carried frame; the host draws it for the seed's meter and shows nothing). Not during playback (the picture would freeze)
  // and not while seeks follow one another (an unfinished seed of another tick was dropped under 300 ms ago, a drag on the
  // timeline: each carried frame shows at once, as before). A request
  // that replaces one of the same tick keeps that one's limit. HaloPrototype.exposureHoldMs=0: the carried frame shows at once.
  {const holdMs=carry?Math.max(0,Math.min(500,Number(globalThis.window?.HaloPrototype?.exposureHoldMs??250)||0)):0,last=this.lastSeedCancel,now=request.timings.startedAt,host=globalThis.window?.HaloHost||globalThis.window?.parent;
   request.holdUntil=!holdMs||host?.HaloTransport?.running?0:last&&now-last.at<300?(last.clock!==world.clock?0:last.holdUntil||now+holdMs):now+holdMs;request.timings.holdMs=request.holdUntil?Math.round(request.holdUntil-now):0;}
  this.status.freshDrawTimings=request.timings;const history=this.status.freshDrawHistory??=[];if(history.length>=8)history.splice(1,1);history.push(request.timings);
  const check=()=>{if(this.disposed||request.abort.signal.aborted||this.exposurePreparation!==request)throw Error('Viewer exposure preparation cancelled');};
  const measure=async()=>{
   check();let cleanup;
   // Prepare the real native surface/MRT pipeline in private targets before
   // submitting the whole map. The checkpoint and meter are untouched here.
   try{cleanup=world.beforeProvisional?.();check();request.context=this.frameContext(camera,effectTime,environment,world,target);const gl=this.renderer.getContext();request.rasterState={depthFunction:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_FUNC),depthClear:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_CLEAR_VALUE),depthRange:Array.from((globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_RANGE))};}
   finally{try{if(typeof cleanup==='function')cleanup();}finally{this.renderer.resetState();}}
   const context=request.context;
   const E=this.api.Halo3Exposure,state=context.frames.views.get('viewer').cameraState,profile={...E.frameFactors({...context.input.inputs,...state}),bloom:{...E.bloomParameters(state,context.input.inputs),hdrScale:context.input.hdrScale,yDirection:context.input.yDirection}};
   await this.local.prepareNativeSurfaceFirstUse(camera,context.data.bounds,context.mapOptions,profile,this.post,context.output,{signal:request.abort.signal,rasterState:request.rasterState,onProgress:progress=>{request.timings.nativeFirstUse=progress;}});check();
   // The seed is meant to be the converged limit of the native update on a held view (285378->2877EC->287288
   // runs on every rendered view, no pause gate): stops s with a + s - m(s) = s, clamped. One step from the
   // provisional's stops assumes the meter moves one stop per stop; measured ~0.94 (Standoff round 4: 240 seeded
   // 2.81, its own frame then metered a further +0.17; 566 3.29 -> 3.49). So re-render at the seed and seed again
   // until it moves < 0.01 stop (2 passes reach that; at most 3). HaloPrototype.viewerSeedPasses overrides.
   const seedPasses=Math.max(1,Math.min(6,Math.trunc(globalThis.window?.HaloPrototype?.viewerSeedPasses??3)));let meter=null;request.timings.seedPasses=[];
   // The seed's pictures are drawn and metered without the timed screen effects (a detonation's exposure boost): MCC's continuous
   // stops do not answer them, and a seed that did was 0.3-0.8 stops too dark on a blast (Heretic 5736, 7165; Citadel 5822).
   // The boost is put back on the seeded state below; the frames that follow add it as before.
   const frameInputs=context.input.inputs;
   {const checkpoint=context.frames.snapshot();checkpoint.views[0].cameraState.additionalStops=Math.fround(context.seedAdditionalStops);context.frames.restore(checkpoint);}
   context.input.inputs={...frameInputs,additionalStops:context.seedAdditionalStops};
   try{
   for(let pass=0;pass<seedPasses;pass++){
   request.timings.phase='provisional-submit';const provisionalStartedAt=performance.now();cleanup=null;
   // The host measures the provisional (local-scene.js requestHostMeter). The viewerExposureMeterOnly key only marks the
   // draw as a provisional there (its presence, not its value).
   const hadMeterOnly=Object.hasOwn(context.mapOptions,'viewerExposureMeterOnly'),previousMeterOnly=context.mapOptions.viewerExposureMeterOnly;
   try{cleanup=world.beforeProvisional?.();check();
   const output={...context.output,framebuffer:this.post.target('viewerExposureProvisional',context.output.width,context.output.height,context.output.internal).framebuffer};
   context.mapOptions.viewerExposureMeterOnly=false;
   context.input.resourceId=31;context.frames.submit(context.data.sourceMapHash,'viewer',context.input,native=>context.render(native,output));request.timings.meterOnly=false;}
   finally{if(hadMeterOnly)context.mapOptions.viewerExposureMeterOnly=previousMeterOnly;else delete context.mapOptions.viewerExposureMeterOnly;try{if(typeof cleanup==='function')cleanup();}finally{this.renderer.resetState();}}
   request.token=this.post.exposureReadbackToken(31);request.timings.provisionalSubmitMs=performance.now()-provisionalStartedAt;request.timings.phase='meter-fence';
   const meterStartedAt=performance.now();meter=await this.post.waitExposureReadback(request.token,{signal:request.abort.signal,onProgress:progress=>Object.assign(request.timings,{meterPolls:progress.polls,meterWaitMs:progress.elapsedMs,meterPollMaxMs:Math.max(request.timings.meterPollMaxMs||0,progress.pollMs)})});check();
   request.timings.meterReadbackMs=performance.now()-meterStartedAt;request.timings.phase='exposure-seed';
   const checkpoint=context.frames.snapshot(),{layers,palette}=this.api.Halo3Exposure.resolveLayers(context.data.cameraFx,context.spatial,context.location,context.view);
   const renderedStops=checkpoint.views[0].cameraState.stops;checkpoint.views[0].cameraState=seedViewerExposure(this.api.Halo3Exposure,checkpoint.views[0].cameraState,layers,palette,context.input.inputs,meter.value);context.frames.restore(checkpoint);context.meterLog=meter.value;
   request.timings.seedPasses.push({rendered:renderedStops,seeded:checkpoint.views[0].cameraState.stops,meter:meter.value});
   if(!(Math.abs(checkpoint.views[0].cameraState.stops-renderedStops)>=.01))break;
   }
   }finally{context.input.inputs=frameInputs;}
   {const checkpoint=context.frames.snapshot();checkpoint.views[0].cameraState.additionalStops=Math.fround(frameInputs.additionalStops);context.frames.restore(checkpoint);}
   // Seek replay: the continuous-playback state at this tick from the recorded targets of the ticks before it, when
   // they were played in this player window; the converged seed is the replay's last target.
   if(globalThis.window?.HaloPrototype?.exposureSeekReplay!==false){
    const tick=Math.trunc(world.clock),history=this.exposureHistory;let run=history.run(ViewerExposureHistory.key(world.exposureHistoryKey??world.viewKey??'viewer',this.local.exposure||1),tick);
    request.timings.seekReplay={ticks:run.length,from:run[0]?.tick??null,key:ViewerExposureHistory.key(world.exposureHistoryKey??world.viewKey??'viewer',this.local.exposure||1),get history(){return history.summary();}};
    if(run.length<PAST_STEP*PAST_VIEWS&&globalThis.window?.HaloPrototype?.exposurePastViews!==false&&request.pastViews?.length>1){
     const pastStartedAt=performance.now(),past=request.timings.pastViews={};request.timings.phase='past-views';
     try{const r=await this.pastExposureSamples(context,world,request.pastViews,tick,run,meter.value,context.frames.views.get('viewer').cameraState.stops,check);
      if(r?.samples?.length>1)run=estimatedExposureRun(r.samples,run,tick);past.offset=r?.offset??null;past.samples=r?.samples?.map(s=>[s.tick,+s.target.toFixed(3)])??null;}
     catch(error){check();past.error=String(error?.message||error);}
     past.ms=+(performance.now()-pastStartedAt).toFixed(1);
    }
    if(run.length){const checkpoint=context.frames.snapshot(),seeded=checkpoint.views[0].cameraState;checkpoint.views[0].cameraState=replayViewerExposure(this.api.Halo3Exposure,seeded,run,seeded.stops);context.frames.restore(checkpoint);request.timings.seekReplay.seeded=seeded.stops;request.timings.seekReplay.stops=checkpoint.views[0].cameraState.stops;}
   }
   request.state='ready';request.timings.phase='awaiting-presentation';request.timings.elapsedMs=performance.now()-request.timings.startedAt;this.refresh();
  };
  const start=()=>{request.promise=measure().catch(error=>{if(this.exposurePreparation===request&&!this.disposed){request.state='error';request.reason=error.message;request.timings.phase='error';request.timings.elapsedMs=performance.now()-request.timings.startedAt;if(request.token)this.post.cancelExposureReadback(request.token);this.refresh();}throw error;});
   request.promise.catch(()=>{});};
  if(carry){
   // Measure in a later task, after the carried frame has reached the screen.
   request.timings.phase='carried-frame';
   requestAnimationFrame(()=>setTimeout(()=>{if(this.exposurePreparation===request&&!request.abort.signal.aborted&&!this.disposed){request.timings.phase='native-first-use';request.timings.measureStartedAt=performance.now();start();}},0));
   return true;
  }
  start();return false;
 }
 // Milliseconds the host may still keep the old picture in place of the carried frame being presented now (0: show it).
 presentationHoldMs(){const r=this.exposurePreparation;return r&&r.state!=='ready'&&r.carry===true&&r.holdUntil?Math.max(0,r.holdUntil-performance.now()):0;}
 // The exposure targets of the ticks before `tick` that were never played (12-15). MCC's stops at a tick lag behind the view by seconds
 // (30-entry delay window, then at most blendSpeed a step); the seed alone is the view's converged limit (0.4-0.5 stops off on Heretic
 // 5736 and 7044). The player's own eye at PAST_VIEWS earlier ticks is drawn in one hidden host frame and metered per cell; each
 // meter gives that tick's native target (autoBrightness + stops - meter, the map's limits at that place). The current view is metered
 // in the same frame: its difference to the full-size seed meter (cell size, no first-person weapon) corrects the others.
 async pastExposureSamples(context,world,pastViews,tick,recorded,seedMeter,seedStops,check){
  // The played ticks keep their own targets: only the views older than them, and one inside for the line between, are needed.
  const views=pastViews?.filter((v,i)=>i===0||recorded.length<tick-v.tick+PAST_STEP);
  if(!views||views.length<2)return null;
  const E=this.api.Halo3Exposure,state=context.frames.views.get('viewer').cameraState,inputs={...context.input.inputs,additionalStops:context.seedAdditionalStops};
  const factors=E.frameFactors({...inputs,...state,additionalStops:Math.fround(context.seedAdditionalStops)}),sequences=views.map(()=>++this.local.constructor.hostMeterSequence);
  const meters=await world.meterExposureViews(views,{sequences,sensitivity:state.autoExposureSensitivity,exposure:factors.exposure,alternate:factors.alternateExposure,trackId:pastViews.trackId});check();
  if(!meters||!Number.isFinite(meters[0]))return null;
  // A held weapon makes it 0.05-0.3; more is something in front of the eye at this tick only (a raised arm: Heretic 7044, 3.2), not in the others.
  const measured=seedMeter-meters[0],offset=Math.abs(measured)<.5?measured:0;
  const mask=context.spatial.bsps.reduce((m,b)=>m|(1<<b.index),0),samples=[];let location=context.location;
  for(let i=0;i<views.length;i++){
   if(!Number.isFinite(meters[i]))continue;
   try{
    location=this.api.Halo3Spatial.locate(context.spatial,views[i].position,mask,location);
    const {layers,palette}=E.resolveLayers(context.data.cameraFx,context.spatial,location,context.view),past=structuredClone(state),index=past.writeIndex;
    past.stops=past.previousStops=seedStops;E.updateCamera(past,layers,palette,{...inputs,scriptFlags:0,debugLock:true,meterLog:i===0?seedMeter:meters[i]+offset});
    const tag=E.selectTag(layers,'exposure');samples.push({tick:views[i].tick,target:past.history[index],blendSpeed:tag.fields.exposure.blendSpeed,delay:tag.autoBrightnessDelay,tickRate:inputs.tickRate});
   }catch{}// a view outside the map's clusters has no target
  }
  return {samples,offset:measured};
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
  // exposureHold (a multi-view tile, preview.js drawTile): another view of the tick already presented.
  // It draws with the committed camera state like a carried frame and leaves that state, the exposure
  // clock and any pending seed untouched; with no committed state there is nothing to draw with.
  const hold=world.exposureHold===true;if(hold&&!this.view)return false;
  const target=hold?this.exposureTarget(camera,effectTime,environment,world,{fullKey:false}):this.observeExposureTarget(camera,effectTime,environment,world);let request=hold?null:this.exposurePreparation;
  // The carried frame of a view whose seed is not measured yet: it draws with
  // the committed camera state and leaves that state, the exposure clock and
  // the pending seed untouched.
  const carried=hold||!!request&&request.state!=='ready'&&request.carry===true&&!!this.view;
  if(request&&request.state!=='ready'&&!carried)throw Error(request.reason||'Prepared viewer exposure required before rendering');
  const checkpoint=carried?this.frames.snapshot():null;let seedRequest=null;
  if(carried)request=null;
  else if(request&&world.clock!==request.timings.clock){
   // Playback moved on while the seed completed: restore at the seed's
   // target tick, then this frame is ordinary per-tick playback from it.
   this.commitExposureSeed(request.context);request.timings.phase='committed-before-playback-frame';seedRequest=request;
   this.exposurePreparation=null;this.forceFreshExposure=false;request=null;
  }
  const context=request?.context??this.frameContext(camera,effectTime,environment,world,target,carried),{data,location,timing,input,output}=context;
   // A prepared context may originate from a pending frame. Attribute its
   // final submission to the active completed frame, never the old request.
   context.mapOptions.drawPhaseTimings=world.drawPhaseTimings??null;
  if(context.fresh){if(!request)throw Error('Prepared viewer exposure required before rendering');this.commitExposureSeed(context);seedRequest=request;}
  if(!carried){this.exposureClock=context.exposureClock;this.location=location;}
  const freshTimings=request?.timings;
  const cameraState=this.frames.views.get('viewer').cameraState;
  // Fill the three-slot queue before adapting; a cold zero is not a scene
  // measurement. Paused redraws neither consume nor enqueue meter resources.
   input.updateCamera=!carried&&timing.advance&&!timing.fresh&&cameraState.readbackCount===3;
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
   // One native camera update per replay tick (12-04): halo3.dll 287288 steps once per rendered frame, one frame a
   // tick at the recorder's 60 Hz, so adaptation and the 30-entry history window run in ticks. The viewer draws only
   // some ticks (Assembly live 12-04: 569 updates over 858 ticks), which slowed adaptation in game time and left
   // stops 0.3-0.4 above MCC's while meter and target matched. Ticks without a draw (or with a busy meter) are caught
   // up here with the newest meter reading. A seek / view switch (fresh seed) restarts the count.
   // HaloPrototype.exposureStepPerTick=false restores one update per draw.
   // Exposure glide (12-13): a seed that commits after its carried frame reached the screen (a seek during playback, the
   // end of a drag on the timeline, a hold that ran out) changed the picture's brightness in one step (measured 57 -> 42
   // on a played seek). The first seeded frame now starts at the carried frame's exposure and the difference goes to zero
   // over exposureGlideMs (smoothstep, wall time). It is an offset on the display brightness stops of the frame's inputs
   // (exposure and bloom threshold follow it; tiles keep lastInputs), so the committed camera state is the seed as before.
   // Frames inside the glide are not measurements of the camera state's exposure: they take no meter request and make no
   // camera update; the per-tick catch-up below runs those ticks afterwards. HaloPrototype.exposureGlideMs=0: one step.
   let gliding=false;
   if(!hold){
    const now=performance.now(),glideMs=Math.max(0,Math.min(1000,Number(globalThis.window?.HaloPrototype?.exposureGlideMs??200)||0));
    if(seedRequest){
     const shown=this.lastCarried;this.lastCarried=null;this.exposureGlide=null;
     if(glideMs&&shown&&shown.request===seedRequest&&!(seedRequest.holdUntil>now)){
      const delta=Math.log2(shown.exposure/this.api.Halo3Exposure.frameFactors({...input.inputs,...cameraState}).exposure);
      if(Number.isFinite(delta)&&Math.abs(delta)>.01)this.exposureGlide={delta,start:now,ms:glideMs};
     }
    }
    const glide=this.exposureGlide,t=glide?(now-glide.start)/glide.ms:1;
    if(glide&&!(t<1))this.exposureGlide=null;
    else if(glide){
     const offset=glide.delta*(1-t*t*(3-2*t));gliding=true;input.inputs={...input.inputs,brightnessStops:input.inputs.brightnessStops+offset};input.updateCamera=false;meterPending=false;
     this.status.exposureGlide={delta:glide.delta,offset,frames:(this.status.exposureGlide?.delta===glide.delta?this.status.exposureGlide.frames:0)+1};
     // A stopped film draws no further frame by itself.
     if(!(globalThis.window?.HaloHost||globalThis.window?.parent)?.HaloTransport?.running&&!this.glideRefreshPending){this.glideRefreshPending=true;requestAnimationFrame(()=>{this.glideRefreshPending=false;if(!this.disposed)this.refresh();});}
    }
   }
   if(context.fresh||!Number.isInteger(this.exposureStepTick))this.exposureStepTick=timing.tick;
   input.updateSteps=1;
   if(input.updateCamera){
    if(globalThis.window?.HaloPrototype?.exposureStepPerTick!==false)input.updateSteps=Math.max(1,Math.min(60,timing.tick-this.exposureStepTick));
    this.exposureStepTick=timing.tick;
   }
   input.exposureRecord=null;
   if(input.updateCamera&&globalThis.window?.HaloPrototype?.exposureSeekReplay!==false){
    const history=this.exposureHistory,historyKey=ViewerExposureHistory.key(world.exposureHistoryKey??world.viewKey??'viewer',this.local.exposure||1);
    input.exposureRecord=(tick,target,blendSpeed,delay,tickRate)=>history.record(historyKey,tick,target,blendSpeed,delay,tickRate);
   }
   input.resourceId=carried||gliding?null:!meterPending&&(timing.advance||timing.fresh)?31+(this.sequence++%3):null;
   this.status.meterPending=meterPending;this.status.exposureSteps=input.updateSteps;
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
   const mccBlur=(globalThis.window?.HaloMccVideoSettings??((globalThis.HaloHost||globalThis.window?.parent)||globalThis.window?.parent)?.HaloMccVideoSettings??null)?.motionBlur;
   context.mapOptions.motionBlur={enabled:globalThis.window?.HaloPrototype?.motionBlur!==false&&mccBlur!==false,crosshair:[.5,.5],damage:Array.isArray(damage)&&damage.length===3&&damage.every(Number.isFinite)?damage:[1,1,1],historyKey:JSON.stringify([world.seekEpoch??null,world.viewKey??'viewer'])};
   context.mapOptions.callerResetsState=globalThis.window?.HaloPrototype?.nativeStateHandoff!==false;
   let result;
   try{result=this.frames.submit(data.sourceMapHash,'viewer',input,native=>context.render(native,output));}
   finally{context.mapOptions.callerResetsState=previousHandoff;delete context.mapOptions.motionBlur;this.renderer.resetState();if(checkpoint)this.frames.restore(checkpoint);}
   // The user's MCC Halo 3 MotionBlur / AntiAliasing settings (host HaloMccVideoSettings) are
   // reported, not applied: blur stays opt-in until verified, and the native FXAAPS pass is untraced.
   const mccVideo=globalThis.window?.HaloMccVideoSettings??((globalThis.HaloHost||globalThis.window?.parent)||globalThis.window?.parent)?.HaloMccVideoSettings??null;
   this.status.motionBlur={...motionBlurAvailability,frame:result?.motionBlur??null,mccMotionBlur:mccVideo?.motionBlur??null,mccAntiAliasing:mccVideo?.antiAliasing??null};
   if(result?.motionBlur?.settle&&!this.blurSettlePending){this.blurSettlePending=true;requestAnimationFrame(()=>{this.blurSettlePending=false;if(!this.disposed)this.refresh();});}
   if(freshTimings){freshTimings.finalSubmitMs=performance.now()-finalStartedAt;freshTimings.elapsedMs=performance.now()-freshTimings.startedAt;freshTimings.phase='complete';}
  if(hold)return true;
  if(carried){this.status.exposureCarriedFrames=(this.status.exposureCarriedFrames||0)+1;this.status.exposure=result.profile.exposure;this.lastCarried={request:this.exposurePreparation,exposure:result.profile.exposure};return true;}
  this.exposurePreparation=null;this.forceFreshExposure=false;
  Object.assign(this.status,{mode:'authored-postprocess',unsupported:this.world.unsupported?.join('; ')||null,cameraHistory:'measured viewer checkpoint at first use, every seek and every view switch while the clock is held (native state is game state, render game globals; native update has no pause gate, seed = converged limit); carried through ordinary playback, camera cuts and player switches while the clock moves',exposureClock:'replay ticks; held redraws do not update',cameraUpdated:input.updateCamera,meterAudit:this.post.meterAudit??null,frames:(this.status.frames||0)+1,exposure:result.profile.exposure,alternateExposure:result.profile.alternateExposure,meterReadback:result.readback?.ready===true,location});
  return true;
 }
 dispose(){this.cancelExposurePreparation();this.disposed=true;this.objects?.dispose();this.world.dispose();this.post.dispose();}
}
