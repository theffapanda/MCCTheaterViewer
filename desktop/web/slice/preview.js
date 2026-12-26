import {loadEffectTextureViews,effectTextureSrgb} from './effect-texture-views.js';
import {ModelGeometryPool} from './prototype-character-resources.js';
import {NativeViewObjects,rigTransforms,poseTrsRecord,TRS_STRIDE,forgetParticlePrograms,forgetEffectBirths} from './native-view-objects.js';
import {setRenderModelSortingSource} from './render-model-sorting.js';
import {liveParticleRowSystems,liveMeshRowSystems,hostParticlePrograms} from './particle-rows.js';
import {liveEffectMeshes,registerEffectOwner,viewEffects} from './native-effect-meshes.js';
const nativeViewEffectScratch=[];
import {NativeViewHud,HUD_REGION_OFFSET,HUD_REGION_BYTES} from './native-view-hud.js';
import {NativeTileExposure} from './native-tile-exposure.js';
import {cameraEyeForward} from './area-screen-effects.js';
import {chudCompositor,ChudRecorder,presentationLayerVisible} from './chud-pass.js';
import {registerLightingSubject,orderedLightingRoots} from './lighting-subject-registry.js';
import {supportWeaponCamera} from './support-weapon-camera.js';
import {playerNameSphere,preparePlayerNameBounds} from './player-name-targeting.mjs';
import '../halo3-player-navpoints.js';
import '../halo3-objective-navpoints.js';
import {DrawPhaseTimings,GpuTimer} from './draw-phase-timings.js';
import {TraversalBone,pruneBoneTraversal} from './bone-traversal.js';
﻿import {updateModelWorld} from './model-world-matrices.js';
import * as T from './three.module.js';
import {prepareActorBounds} from './animated-bounds.js';
import {PreparationScheduler} from './preparation-scheduler.js';
import {currentDeathDescriptors,deathPreparationKey} from './preparation-window.js';
import { applyOrbitCamera } from './orbit-camera.js';
import { renderedCamera, frameIdentityCamera, presentedFrameIdentity } from './rendered-camera.mjs';
import { FirstPersonForegroundPass } from './first-person-foreground-pass.js';
import { H3EK_FIRST_PERSON_BODY_GATES } from './native-first-person-partition.mjs';
import { NativeFirstPersonBody, firstPersonBodyRebase } from './native-first-person-body.js';
import { NativeMachineScene, exportMachineCollision } from './native-machine-scene.js';
import { MachineCollision, machineStateSource, machineBakedMask, machineBodyTimeline } from './machine-collision.js';
import { fetchPlacedPhysicsModels, machinePhysicsRows, placedPhysicsTriangles, createPlacedSupport } from './machine-physics-shapes.js';
import { createNativeFilmAccessors } from './native-film-accessors.js';
import { updateScenarioObjectProbes } from './scenario-object-probes.js';
import { OriginalAnimations, animationReuseStats, bodyActionLabel, bodyActionLabels, nativeFirstPersonBlendWeight, unitActionPhase, unitHeatAction, unitRoundAction } from './animations.js';
import { dualHands, mergeFirstPersonHands, mirroredLeftGun } from './native-dual-wield.js';
import {weaponLightingImports} from './shared-firing-inputs.js';
import { sampleDualHand } from './native-dual-hand-actions.js';
import { recordedMotion } from './recorded-motion.js';
import { PlaybackGroundingTimeline, playerCollisionWorld, playerGroundingProfile } from './playback-grounding.js';
import { BodyPoseHistory, historicalBodySample } from './body-pose-history.js';
import {beginParticlePicture,pendingParticleCollisions} from './equipment-particles.js';
import {ownerFrame} from './particle-birth-frames.js';
import { VehicleSeats } from './vehicle-seats.js';
import {SHRINE_MONGOOSE_GRIP_TICKS,sampleShrineMongooseGrip} from './vehicle-grip-diagnostic.mjs';
import { recordedDeathMotion } from './recorded-reactions.js';
import { sampleAmmo } from './ammo.js';
import { AssaultRifleCompass } from './assault-rifle-compass.js';
import { FirstPersonHud } from './hud.js';
import { NativeScoreboardScreen } from './native-scoreboard-screen.js';
import { ObserverNameplate } from './observer-nameplate.js';
import { damageResponseStarts,firingResponseStarts,animationDamageStarts,landingResponseStarts,areaDamageObstructed,mergeResponseStarts,DamageResponsePlayback,applyCameraEffect,screenFlashLayers,screenFlashPass,decodePlayerEffectTables } from './damage-response.js';
import { directionalDamageStarts,sampleDirectionalArrows,applyAttackerMuzzleDirections } from './directional-damage-arrows.js';
import { sampleDirectionalBlobs } from './directional-damage-blobs.js';
import { resolveSpartanArmorMapSource } from './armor-spartan-map-source.js';
import { enemyUnderAim, fullAutoaimLimits } from './targeting.js';
import { nativeCrosshairState, needsCrosshairReconstruction } from './native-crosshair-state.js';
import { accelerateMapRaycast } from './map-raycast.js';
import { LocalWorld } from './local-world.js';
import { SentinelForegroundMaterials } from './sentinel-foreground-materials.js';
import { EliteSourceAlbedo } from './elite-source-albedo.js';
import { EquipmentScene } from './equipment-scene.js';
import { PlacedEffects,lodView } from './placed-effects.js';
import { NativeImpactScene } from './native-impact-scene.js';
import { NativeDecals } from './native-decals.js';
import { NativeFiringScene } from './native-firing-scene.js';
import { NativeAttachmentEffectScene } from './native-attachment-effects.js';
import { UnitAttachmentEffectScene,modelMarkerInstances } from './unit-attachment-effects.js';
import { effectLensSubmissions, impactLensPlace, firingLensPlace, lensDefinitionTable, placedLensSubmissions, placedAttachmentLensSubmissions } from './dynamic-lens-flares.js';
import { NativeObjectHitScene } from './native-object-hit-scene.js';
import { NativeFootstepScene } from './native-footstep-scene.js';
import { NativeCamoPass, nativeCamoFactors } from './native-camo.js';
import { recordedCamoAt as tileRecordedCamoAt, equipmentAt, equipmentLineWorlds } from './equipment-state.js';
import { tintArmor,recordedAppearance,resolveRecordedAppearance,installEliteAlbedo } from './armor.js';
import { createShieldTimeline } from './shield-state.js';
import { shieldBreakBlasts, shieldDepletedEffects } from './shield-break-effects.js';
import {installPlayerEmblem,updatePlayerEmblem,emblemVisible} from './player-emblems.js';
import {loadMccEmblems} from './mcc-emblems.js';
import { prepareEliteBodyPose,prepareEliteTurretPose,applyEliteAnimatedPose,prepareEliteCrouchPose,attachEliteGait } from './elite-body-pose.js';
import { EliteBodyActions } from './elite-body-actions.js';
import { WeaponMarkerWorld } from './weapon-marker-world.js';
import { resolveEliteMapSource } from './elite-map-source.js';
import { resolveCampaignEliteMapSource } from './campaign-elite-map-source.js';
import { resolveCampaignChiefMapSource } from './campaign-chief-map-source.js';
import { resolveEliteVariantMapSource } from './elite-variant-map-source.js';
import { selectArmorMeshes,baseArmorMeshes,baseEliteArmorMeshes,prepareEliteArmorBase,buildArmorModelData,buildArmorGearData } from './armor-mesh-selection.js';
import { createPlayerCapsule } from './player-capsule.js';
import { alignHelmet } from './helmet.js';
import { updateSantaHat } from './santa-hat.js';
import {textureWithoutPixels} from './effect-preparation.js';import { ReplayOverlays } from './replay-overlays.js';import {WorldTickState} from './world-tick.js';
import { HELD_OBJECTIVE_KINDS } from './objective-assets.js';
import { LocalProjectiles } from './local-projectiles.js';
import { NativeParticleDepth, renderVisibleWorld, updateVisibleWorldMatrices, withWorldTransformTransaction, transformTransactionStats } from './native-particle-depth.js';
import {prepareParticleBatches} from './particle-batches.js';
import {EffectPreparation} from './effect-preparation.js';
import { applyEnvironmentGeometry,nativeEnvironmentState } from './environment.js';
import { nativeShieldMaterial,attachNativeShield,shieldInputForActor } from './native-shields.js';
import { resolveShieldSettings,resolveModelShieldSettings } from './shield-assets-state.js';
import { ShieldCollapseEffects } from './shield-collapse.js';
import { ObjectScreenEffects, recordedObjectPose } from './object-screen-effects.js';
import { NativeObjectResponseScene } from './native-object-response-scene.js';
import { SpartanRagdoll } from './ragdoll.js';
import { MapCollision } from './map-collision.js';
import { NativeCapturedPoses } from './native-captured-poses.js';
import { NativeAnimationFrameStream } from './native-animation-frame-stream.js';
import { attachStowedWeapon } from './stowed-weapons.js';
import { RagdollBakePool } from './ragdoll-bake-client.js';
import { serializeBakeRig } from './ragdoll-bake-core.js';
import {NativeCorpseBakeCache,NativeCorpsePose,NATIVE_CORPSE_VERSION,relaxationTables} from './native-corpse-replay.js';
import {NativeCorpseBakeWorker} from './native-corpse-bake-client.js';
import {NativeBodyEvaluator} from './native-body-evaluator.js';
import {planCorpseRagdolls,fallbackCorpsePlan,deathClipFrame,deathEntryBlendWeight,blendDeathEntry,corpseCorrectionInputs,correctionAuthority,corpseTeleporters} from './corpse-ragdoll-gate.js';
import {corpseDamagePushes} from './special-death-impulse.js';
import { nativeEffectTagJoins,nativeEffectTextureBindings } from './native-effect-tag-joins.js';
import { resolveNativeZoom, nativeZoomSuppressesFirstPersonPass } from './native-weapon-zoom.js';
import { resolvePlaybackZoom } from './playback-zoom.js';
import { sampleFirstPersonMotion } from './native-first-person-motion.js';
import { FirstPersonPoseEvaluator, deserializePose } from './first-person-pose-eval.js';
import { loadSpeciesFirstPerson, speciesAnimationData } from './first-person-species.js';
import { playerTimeline, filmThrottle, filmFacing } from './player-timeline.js';
import { NativePlayerMotion } from './native-player-motion.js';
import { NativeLocomotionTimeline, nativeActionDirection, nativeLandingState, nativeLandingDip } from './native-locomotion.js';
import { NativeGroundFitTimeline, nativeLegSolve, nativeFootGroundTurn } from './native-ground-fitting.js';
import { weaponIkPoints, weaponIkAllowed, WeaponIkFader, applyWeaponIk, PLAYBACK_DISABLE_INTERPOLATION_IN } from './native-weapon-ik.js';
import { PLAYER_SUPPORT_CLEARANCE } from './playback-airborne.js';
import { NativeFacingTimeline, wrapAngle } from './native-facing.js';
import { DEFAULT_HORIZONTAL_FOV_DEGREES, NATIVE_CAMERA, nativeProfileHorizontalFov, nativeWorldProjection, nativeForegroundProjection, projectionMatrix, radiansToDegrees } from './first-person-fov.mjs';
import { resolveBipedCamera, crouchTimeline, crouchAt, eyeHeight, crouchFlagState } from './first-person-eye.mjs';
import { nativeLookDownEye, LOOK_DOWN_MARKERS } from './native-look-down-shift.mjs';
import { barrelDepth, contrailOrigin } from './native-projectile-origin.js';
import { shotHitRecords, shotHitWorldPoint } from './native-shot-hits.js';
import { nativeBodyStance } from './native-body-mode.js';
import { createActorPoseSystem } from './actor-pose.js';
import { applyBoneTransforms, boneTransforms, transformDifference, TRANSFORM_STRIDE, exportEnvironmentModels, environmentModelsSignature } from './actor-pose-host.js';
import { WeaponViewfinder, MapViewfinders } from './weapon-viewfinder.js';
import { DeathCamera, resolveDeathCameraSettings, corpseOrbitStartTick } from './death-camera.js';
import {SupportAnimations} from './support-animations.js';
import { createLayeredObserverWorld, createObserverCollisionWorld, nativeObserverCollision, observerLineTest, observerPointInSolid } from './native-observer-collision.js';
import { nativeDeathFall } from './death-camera-target.js';
const $=id=>document.getElementById(id),stage=$('stage'),v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z),q=()=>new T.Quaternion();
// Per-frame UI text: an identical write still replaces the text node and dirties style/layout.
const setText=(element,value)=>{if(element.textContent!==value)element.textContent=value;};
// Navpoint edge projection inputs (halo3.dll 2F2804/2F2424). The fold keeps a persistent yaw sign
// per entry (2F2424 passes entry +0x64 to 2F2804); a new entry starts at 0 (no hysteresis), the
// native stale value is unknown. V8 Math replaces the CRT float routines (last-ulp differences).
// tileNavpointBuilder: the presented draw's label builder (draw(): buildNavpointFrame), run by nativeTileViewList for each tile player with
// that tile's camera; tileNavpointYawSigns: each tile view's edge-fold yaw memory (player id -> Map).
// nativeTileAnchorPoints: this presentation's head points of the tiles' labelled players (renderer-present anchorPoints, flat
// [slot + 1, x, y, z, ...]); the host moves each tile label anchored with that follow key to its player's point of the picture it draws.
let tileNavpointBuilder=null,nativeTileAnchorPoints=null;const tileNavpointYawSigns=new Map();
const navpointYawSigns=new Map(),NAVPOINT_JS_MATH={atan2f:Math.atan2,sqrtf:Math.sqrt,sinf:Math.sin,cosf:Math.cos};
const embedded=window.HaloEmbedded;
let vehicleSeats=null;
let supportAnimations=null;
function currentSupportAnimations(){
 const hash=data?.nativePoseIdentity?.mapSha256??mapData?.sourceMapHash;
 return hash===mapData?.sourceMapHash&&supportAnimations?.mapHash===hash?supportAnimations:null;
}
function currentVehicleSeats(){
 const frameMapHash=data?.nativePoseIdentity?.mapSha256??mapData?.sourceMapHash;
 return frameMapHash===mapData?.sourceMapHash&&vehicleSeats?.data.mapSha256===frameMapHash?vehicleSeats:null;
}
let nativeCapturedPoses=null,nativeAnimationFrameStream=null,nativeCaptureIdentityKey=null,nativeCaptureIndexPromise=null,nativeStreamIndexPromise=null;
async function sha256Hex(buffer){
 if(!globalThis.crypto?.subtle)throw Error('SHA-256 unavailable for native pose verification');
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',buffer));
 return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
async function syncNativeCapturedPoses(identity){
 const film=identity?.filmSha256?.toLowerCase(),map=identity?.mapSha256?.toLowerCase(),dll=identity?.halo3Sha256?.toLowerCase(),key=film&&map?`${film}:${map}:${dll??'unknown-dll'}`:null;
 if(key===nativeCaptureIdentityKey)return;nativeCaptureIdentityKey=key;nativeCapturedPoses=null;nativeAnimationFrameStream=null;
 if(window.slicePreview)window.slicePreview.nativeCaptureStatus={status:key?'loading':'unavailable',reason:key?null:'Exact film/map identity unavailable'};
 if(window.slicePreview)window.slicePreview.nativeStreamStatus={status:key?'loading':'unavailable',reason:key?null:'Exact film/map identity unavailable'};
 if(!key)return;
 try{
  nativeCaptureIndexPromise??=fetch('assets/native-pose-index.json').then(r=>r.ok?r.json():{entries:[]});
  nativeStreamIndexPromise??=fetch('assets/native-animation-frame-stream-index.json').then(r=>r.ok?r.json():{entries:[]});
  const [index,streamIndex]=await Promise.all([nativeCaptureIndexPromise,nativeStreamIndexPromise]);
  const entry=index.entries?.find(e=>e.filmSha256?.toLowerCase()===film&&e.mapSha256?.toLowerCase()===map);
  const streamEntry=streamIndex.entries?.find(e=>e.filmSha256?.toLowerCase()===film&&e.mapSha256?.toLowerCase()===map&&(!dll||e.halo3Sha256?.toLowerCase()===dll));
  if(key!==nativeCaptureIdentityKey)return;
  if(!entry){window.slicePreview.nativeCaptureStatus={status:'unavailable',reason:'No exact film/map capture'};return;}
  const [poseManifestBytes,buffer]=await Promise.all([fetch('assets/'+entry.manifestFile).then(r=>{if(!r.ok)throw Error('Native pose manifest '+r.status);return r.arrayBuffer();}),fetch('assets/'+entry.bufferFile).then(r=>{if(!r.ok)throw Error('Native pose buffer '+r.status);return r.arrayBuffer();})]);
  const manifest=JSON.parse(new TextDecoder().decode(poseManifestBytes));
  if(key!==nativeCaptureIdentityKey)return;
  if(manifest.filmSha256?.toLowerCase()!==film||manifest.mapSha256?.toLowerCase()!==map)throw Error('Native capture identity mismatch');
  if(identity?.halo3Sha256&&manifest.halo3Sha256?.toLowerCase()!==identity.halo3Sha256.toLowerCase())throw Error('Native capture engine build mismatch');
  if(!manifest.sha256||await sha256Hex(buffer)!==manifest.sha256.toLowerCase())throw Error('Native pose buffer SHA-256 mismatch');
  nativeCapturedPoses=new NativeCapturedPoses({manifest,buffer});window.slicePreview.nativeCaptureStatus={status:'ready',filmSha256:film,mapSha256:map,halo3Sha256:manifest.halo3Sha256??null,source:'observed-engine-poll-final-bones',captureIsAtomicUpdate:false,captureIsPresentedFrame:false,coverage:manifest.coverage??null};
  if(streamEntry){
   try{
    const manifestBytes=await fetch('assets/'+streamEntry.manifestFile).then(r=>{if(!r.ok)throw Error('Native frame stream manifest '+r.status);return r.arrayBuffer();});
    if(key!==nativeCaptureIdentityKey)return;
    if(streamEntry.bufferFile!==entry.bufferFile)throw Error('Native frame stream pose buffer differs from body capture');
    const stream=await NativeAnimationFrameStream.open({indexEntry:streamEntry,manifestBytes,poseBuffer:buffer,expectedIdentity:identity});
    if(stream.manifest.source?.sourceManifestFile!==entry.manifestFile||stream.manifest.source?.sourceManifestSha256?.toLowerCase()!==await sha256Hex(poseManifestBytes))throw Error('Native frame stream source manifest mismatch');
    const bodyRig=stream.rigs.get('halo3-spartan-third-person-body');
    if(!bodyRig||bodyRig.nodeCount!==manifest.nodeCount||bodyRig.skeleton.some((b,i)=>b.name!==manifest.skeleton[i]?.name||b.parent!==manifest.skeleton[i]?.parent))throw Error('Native frame stream body skeleton mismatch');
    nativeAnimationFrameStream=stream;
    window.slicePreview.nativeStreamStatus={status:'ready',filmSha256:film,mapSha256:map,halo3Sha256:streamEntry.halo3Sha256,source:'observed-engine-poll-final-bones',captureIsAtomicUpdate:false,captureIsPresentedFrame:false,records:nativeAnimationFrameStream.manifest.records.length};
   }catch(e){nativeAnimationFrameStream=null;window.slicePreview.nativeStreamStatus={status:'unavailable',reason:e.message};}
  }else window.slicePreview.nativeStreamStatus={status:'unavailable',reason:'No exact film/map/engine frame stream'};
  if(embedded)(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready'));
 }catch(e){if(key!==nativeCaptureIdentityKey)return;nativeCapturedPoses=null;nativeAnimationFrameStream=null;window.slicePreview.nativeCaptureStatus={status:'unavailable',reason:e.message};window.slicePreview.nativeStreamStatus={status:'unavailable',reason:e.message};}
}
let hasReplayFrame=!embedded;
// Multi-view tile (slicePreview.drawTile): another player's view of the presented frame's tick.
let tileDraw=false,tileFpCapture=false,tileHudOnly=false,tileDrawPhases=null,gpuTimer=null;
// Native 3D view (host NativeRenderer.cs; HaloPrototype.nativeView=true): the presented camera (three matrices,
// column-major) and the prepared map's hash go to the host after every presented draw; the host draws the world
// itself in a Direct3D child window over the stage (app.js reports the stage rectangle).
// Presentations in flight (count). Combined presentation messages: up to NATIVE_VIEW_SLOTS at once, each with its own slot
// of the object and HUD regions (slot k: objects at k x OBJECT_SLOT_BYTES, HUD at HUD_REGION_OFFSET + k x HUD_SLOT_BYTES), so
// a tick's packet is written while the host still reads the previous one (11-22: with one in flight and a ~10 ms round trip,
// only a quarter of the presentations carried an object packet; the host moved objects at 28-37 Hz under a 113-126 Hz camera).
let nativeViewScene=null,nativeViewStatus=null,nativeViewInFlight=0,nativeViewPending=null;const nativeViewQueue=[];
// Whole pictures (11-30): the clock of the last object packet that went to the host, and whether a presentation was held back
// because its packet could not travel with it (nativeViewFrame).
let nativeViewObjectsClock=null,nativeViewOwed=false;const nativeViewGradingKeys=[null,null];
// The FP region (multi-view tile arms, renderer-fp) is carved from the end of the object region: object slots 22 MiB each.
const FP_REGION_BYTES=4<<20,FP_REGION_OFFSET=HUD_REGION_OFFSET-FP_REGION_BYTES;
// The tile HUD region (multi-view tile HUD, renderer-hud {player}) sits below the FP region: object slots 21 MiB each.
const TILE_HUD_REGION_BYTES=2<<20,TILE_HUD_REGION_OFFSET=FP_REGION_OFFSET-TILE_HUD_REGION_BYTES;
const NATIVE_VIEW_SLOTS=2,OBJECT_SLOT_BYTES=TILE_HUD_REGION_OFFSET/NATIVE_VIEW_SLOTS,HUD_SLOT_BYTES=HUD_REGION_BYTES/NATIVE_VIEW_SLOTS;
// The tail of each present slot's HUD region: the tiles' live shield meter packet (nativeTileShieldPacket); the main HUD packet takes the rest.
const TILE_SHIELD_BYTES=512<<10;
let nativeViewPresentSlot=-1;const nativeViewSlotBusy=[false,false];
const nativeViewSlotLimit=()=>nativeViewPresentCombined()?NATIVE_VIEW_SLOTS:1;
// The slot of the presentation being built: claimed by its first packet (HUD or objects) when a send is possible, released when sent.
function nativeViewClaimSlot(){if(!nativeViewPresentCombined())return 0;if(nativeViewPresentSlot>=0)return nativeViewPresentSlot;if(nativeViewInFlight>=NATIVE_VIEW_SLOTS)return -1;for(let k=0;k<NATIVE_VIEW_SLOTS;k++)if(!nativeViewSlotBusy[k]){nativeViewPresentSlot=k;return k;}return -1;}
// Phase 3 (objects): the presented tick's object draws (slice/native-view-objects.js) go to the host through its shared
// buffer (library.js sharedBuffer('native-view')) as one packet per tick, one in flight at a time (a tick that arrives
// while a packet is in flight is skipped; the next records the current draws again).
let nativeViewObjects=null,nativeViewObjectsInFlight=false,nativeViewTextureFiles=null,nativeViewObjectsStatus=null;
let nativeViewFp=null,nativeViewFpInFlight=false,nativeViewFpStatus=null,nativeViewFpLast=null;
// Native-only mode (nativeView without HaloPrototype.nativeViewMirror=true): the browser keeps simulation, posing, the
// scene traversal and the capture, but issues no GL draws for the presented view; the host is the picture. The HUD goes
// to the host as quads (slice/native-view-hud.js) and the exposure meter runs on the host (local-scene.js requestHostMeter).
let nativeViewDynamicInputs=null;
let nativeViewHud=null,nativeViewHudInFlight=false,nativeViewHudStatus=null,nativeViewMeterPending=[],nativeViewOnly=false;
// One host message per presentation (renderer-present: the object packet, the HUD packet, then the camera and frame state, one
// reply): default since 11-21; HaloPrototype.nativeViewPresent=false sends the three messages of before. The HUD descriptor is
// kept from the HUD step of the draw until the presentation's message is built.
// The HUD stage rect for the blob pass, read from layout at most every 250 ms and after a resize (getBoundingClientRect per draw
// forced a synchronous layout, 11-21 native-only profile).
let hudStageRectCache=null,hudStageRectAt=-Infinity;try{addEventListener('resize',()=>{hudStageRectCache=null;stageSize.fresh=false;});}catch{}
// The stage's client size for syncPreviewViewport: clientWidth / clientHeight forced a layout on every tick (the HUD's DOM changes
// each tick; 0.30 ms a tick in the 11-22 run 35 profile). Read from layout only after the stage's ResizeObserver or a resize event
// invalidated the cache (a stale size lasts one tick at most: the observer fires after the layout that changed it).
const stageSize={width:0,height:0,fresh:false};
try{new ResizeObserver(()=>{stageSize.fresh=false;}).observe(stage);}catch{}
// A zero size (the frame drawn before its iframe is shown) is never trusted: read again until the stage has a size.
function stageClientSize(){if(!stageSize.fresh||stageSize.width<=0||stageSize.height<=0){stageSize.width=stage.clientWidth;stageSize.height=stage.clientHeight;stageSize.fresh=true;}return stageSize;}
function hudStageRect(){const now=performance.now();if(!hudStageRectCache||now-hudStageRectAt>250){hudStageRectCache=hud.stage.getBoundingClientRect();hudStageRectAt=now;}return hudStageRectCache;}
let nativeViewHudDescriptor=null;const nativeViewPresentCombined=()=>window.HaloPrototype?.nativeViewPresent!==false;
// The host's HUD reply: `missing` (runs whose source it lacks), `evicted` (sources its 600-frame rule dropped since the last reply:
// forgotten at once so the next packet naming one carries it, not the one after a `missing`), `reset` (a new store).
function nativeViewHudForget(r){if(Array.isArray(r?.missing)&&r.missing.length)nativeViewHud?.forget(r.missing);if(Array.isArray(r?.evicted)&&r.evicted.length)nativeViewHud?.forget(r.evicted);if(r?.reset===true)nativeViewHud?.forget(null);}
function nativeViewHudReply(r){nativeViewHudStatus=r;nativeViewHudForget(r);window.slicePreview.nativeViewHudHost=r;}
// A rejected objects message loses the geometry / material / rig records it carried (each is sent once), so those objects
// stay invisible. Recovery: a new capture instance, which sends everything again with a store reset. At most one rebuild
// in 5 s and 3 per page, so an error that repeats cannot make the view blink without end.
let nativeViewObjectsRebuild=false,nativeViewObjectsRebuildAt=-Infinity,nativeViewObjectsRebuilds=0;
function nativeViewObjectsRejected(r){if(!r?.error)return;const now=performance.now();window.slicePreview.nativeViewObjectsRejected={count:(window.slicePreview.nativeViewObjectsRejected?.count||0)+1,error:String(r.error).slice(0,200),rebuilds:nativeViewObjectsRebuilds};if(nativeViewObjectsRebuilds>=3||now-nativeViewObjectsRebuildAt<5000)return;nativeViewObjectsRebuild=true;nativeViewObjectsRebuildAt=now;nativeViewObjectsRebuilds++;}
function nativeViewObjectsReply(r){nativeViewObjectsStatus=r;window.slicePreview.nativeViewObjectsHost=r;nativeViewObjectsRejected(r);if(Array.isArray(r?.effectsMissing)&&r.effectsMissing.length)nativeViewObjects?.forgetEffects(r.effectsMissing);if(Array.isArray(r?.programsMissing)&&r.programsMissing.length)forgetParticlePrograms(r.programsMissing);if(Array.isArray(r?.birthsMissing)&&r.birthsMissing.length)forgetEffectBirths(r.birthsMissing);}
// Phase 5 step 2: the sim worker's bone transform arrays applied this draw, by the rig's first bone (the capture ships them as
// TRS pose records, so the host poses those rigs from the worker's numbers, not from three's matrices).
const nativeViewWorkerPoses=new Map();const nativeViewMeterResults=new Map();
function nativeOnlyMode(){return window.HaloPrototype?.nativeView===true&&window.HaloPrototype?.nativeViewMirror!==true;}
// Host-owned object lighting (docs/native-renderer.md): requested in native-only mode unless HaloPrototype.hostLighting=false;
// active once the host reports its lighting resources ready (the objects reply's lighting.state), when the JS update stops.
function hostLightingRequested(){return nativeOnlyMode()&&window.HaloPrototype?.hostLighting!==false;}
function hostLightingActive(){return hostLightingRequested()&&nativeViewObjectsStatus?.lighting?.state==='ready';}
let nativeViewSeekEpoch=null,nativeViewOrderedRoots=null,nativeViewPacketClock=null;const nativeViewPresentStats={last:0,max:0,sum:0,count:0};
// Delta ticks (Phase 4b): the retained picture is refreshed in place (NativeViewObjects.delta) instead of being re-derived
// by the world pass (three's render lists, the pass build, the capture record: half the native-only frame). A full build
// runs every nativeFullEvery presentations (default 4) and whenever the scene's shape changes: actors appearing, dying,
// hiding or changing weapon, the first-person rig, ground weapons, equipment, the view, zoom, or shots / throws / events
// this tick (new effect meshes). OPT-IN (HaloPrototype.nativeViewDelta=true): run 17 (dist 73f1c458) showed the delta picture
// identical to run 8's even with material records refreshed and host-posed rigs: the drift is object identity (the ammo display
// is rebuilt per value, rigs and parts get replaced between ticks, so retained draws point at detached objects), and the
// per-draw CPU time was unchanged (14 ms either way). Exact deltas need scene-graph add/remove hooks forcing a full build on
// the tick of the change, and per-draw re-reads of object.material / object.geometry; not built.
let nativeViewTicks=0,nativeViewShape=null,nativeViewDeltaWhy=null,fpVisibilityWhy=null;
function nativeSceneShape(fpLeftGun,fpBody){
 let s=String(view||'')+'|'+(data.nativeViewZoom?.level??'')+'|'+(data.weaponProfile?.id??'')+'|'+(fp.root.visible?1:0)+(fpGun.root.visible?1:0)+(fpLeftGun?.root.visible?1:0)+(fpBody.root?.visible?1:0)+'|'+(data.orbitCamera?1:0)+(data.followCamera?1:0)+(data.multiView?1:0)+(data.playerModels===false?0:1)+'|';
 for(const a of actors)if(a.track)s+=a.track.id+(actorRoot(a).visible?'v':'h')+(a.dead?'d':'')+(a.gun?.root.visible?'g':'')+',';
 const gw=replayOverlays?.groundWeapons?.group;return s+'|'+(gw?gw.children.length:0)+'|'+(equipmentScene?.children?.length??0);
}
// drawNative asks for a host exposure measurement: a presentation's request rides on its frame message; a provisional
// (seed) draw sends one at once with the current camera and the seed's resolved profile.
function nativeViewMeterRequest(request){
 nativeViewMeterPending.push({resourceId:request.resourceId,sequence:request.sequence,sensitivity:request.sensitivity});
 // The host reads the frame clock in replay ticks (map animations); the request carries the effect time in seconds (12-13: a seed
 // frame sent 107 for tick 6440, and a shown frame taken in the same host intake drew the map animations at that time).
 if(request.provisional)nativeViewFrame(Number.isFinite(data?.clock)?data.clock:(request.clock??0)*60,{provisional:true});
}
// The focus player's own eye at earlier ticks (authored-lighting-playback.js pastExposureSamples), after the view drawn now. Film
// positions and the recorded command facing, the eye height of that tick, its zoom. From the newest tick back; a tick before this
// life, in a vehicle or without a position ends the list (another camera rule). null: this view is not the player's eye.
function exposurePastViews(ticks,actor){
 const track=actor?.track,playback=(window.HaloHost||window.parent)?.HaloPlayback;
 if(!nativeViewOnly||nativeTilesActive||!track||actor.dead||actor.bodyFallback||actor.sample?.vehicleSeat||data?.orbitCamera||data?.followCamera||!playback?.sampleTrack){
  window.slicePreview.exposurePast={reason:'not the player eye',native:nativeViewOnly,tiles:nativeTilesActive,track:track?.id??null,dead:!!actor?.dead,fallback:!!actor?.bodyFallback,seat:!!actor?.sample?.vehicleSeat,orbit:!!data?.orbitCamera,follow:!!data?.followCamera,playback:!!playback?.sampleTrack};return null;}
 const clock=data.clock,lag=window.HaloPrototype?.firstPersonCommandLag===false?0:1,timeline=nativeTileTimeline(track),savedEye=firstPersonEyeState;
 const list=[{tick:Math.trunc(clock),position:camera.position.toArray(),view:Array.from(camera.matrixWorldInverse.elements),projection:Array.from(camera.projectionMatrix.elements)}];
 const base=nativeProfileHorizontalFov(data.firstPersonFovHorizontal??DEFAULT_HORIZONTAL_FOV_DEGREES),zoomAt=(window.HaloHost||window.parent)?.HaloZoomAt,c=new T.PerspectiveCamera();
 try{for(const tick of ticks){
  const s=playback.sampleTrack(track,tick,{order:Infinity,interpolate:true,staleAfter:Infinity});if(!s?.position||s.vehicleSeat){list.ended=tick+(s?.vehicleSeat?' seat':' no position '+(s?.status??'none'));break;}
  const facing=timeline?.frame(tick-lag,Infinity)?.direction??s.aim?.direction;if(!facing){list.ended=tick+' no facing';break;}
  let fovH=base;const z=zoomAt?.(track.playerId,tick);if(z?.definition)try{const zs=(z.kind==='playback'?resolvePlaybackZoom:resolveNativeZoom)({...z,baseFovRadians:base});fovH=Math.min(NATIVE_CAMERA.maximumHorizontalFov,zs.cameraFovRadians??zs.targetFovRadians);}catch{}
  c.up.set(0,0,1);c.position.fromArray(s.position);c.position.z+=firstPersonEyeHeight(track,tick);c.lookAt(c.position.x+facing[0],c.position.y+facing[1],c.position.z+facing[2]);c.updateMatrixWorld(true);c.matrixWorldInverse.copy(c.matrixWorld).invert();
  // The current projection with that tick's field of view (the same depth range and aspect).
  const projection=Array.from(camera.projectionMatrix.elements),p0=1/Math.tan(fovH/2),scale=p0/projection[0];projection[0]=p0;projection[5]*=scale;
  list.push({tick,position:c.position.toArray(),view:Array.from(c.matrixWorldInverse.elements),projection});
 }}finally{firstPersonEyeState=savedEye;}
 window.slicePreview.exposurePast={views:list.length,ended:list.ended??null,zoomed:list.filter(v=>Math.abs(v.projection[0]-1/Math.tan(base/2))>1e-3).length};list.trackId=track.id;return list;
}
// One hidden host frame with the views as a 4 x 4 grid of cells, each metered; the steady picture (no short effects). Resolves to the
// meter values in the views' order (undefined where none came), or null when the host has not answered within PAST_METER_MS.
const PAST_METER_MS=400;let exposurePastBusy=false;
async function meterExposureViews(list,{sequences,sensitivity,exposure,alternate,trackId}){
 const bridge=(window.MCCDesktop??window.HaloHost?.MCCDesktop)?.native;if(typeof bridge!=='function'||exposurePastBusy)return null;
 const w=Math.max(1,Math.round(renderer.domElement.width)),h=Math.max(1,Math.round(renderer.domElement.height)),cw=Math.floor(w/4),ch=Math.floor(h/4);if(cw<32||ch<32)return null;
 const views=list.slice(0,16).map((v,i)=>({rect:[i%4*cw,Math.floor(i/4)*ch,cw,ch],view:v.view,projection:v.projection,position:v.position,main:false,track:-1,hideActors:[trackId],exposure,alternate}));
 const meters=views.map((v,i)=>({resourceId:sequences[i],sequence:sequences[i],sensitivity,rect:v.rect}));
 exposurePastBusy=true;const until=performance.now()+PAST_METER_MS;
 try{
  // A message of its own (NativeRenderer SetExposureCells): the shown picture's camera, views and meters are untouched.
  await bridge('renderer-exposure-cells',{clock:list[0].tick,views,meters});
  for(;;){const values=meters.map(m=>nativeViewMeterResults.get(m.sequence));if(values.every(Number.isFinite))return values;if(performance.now()>until)return null;
   nativeViewMeterPoll(meters.find(m=>!Number.isFinite(nativeViewMeterResults.get(m.sequence))).sequence);await new Promise(resolve=>setTimeout(resolve,5));}
 }finally{exposurePastBusy=false;}
}
// A result not seen yet is asked for with a status request (one in flight): the exposure seed waits on this poll before
// any frame is presented, so frame replies alone would never bring it.
let nativeViewMeterPollInFlight=false;
function nativeViewMeterPoll(sequence){
 const known=nativeViewMeterResults.get(sequence);if(known!==undefined)return known;
 // No poll while a frame message is in flight: its reply carries the results.
 if(!nativeViewMeterPollInFlight&&!nativeViewInFlight){const bridge=(window.MCCDesktop??window.HaloHost?.MCCDesktop)?.native;if(typeof bridge==='function'){nativeViewMeterPollInFlight=true;bridge('renderer-status',{}).then(r=>{nativeViewTakeMeterResults(r);},()=>{}).finally(()=>{nativeViewMeterPollInFlight=false;});}}
 return undefined;
}
// A host lens flare occlusion result that changes what draws (lens-flares.js hostOcclusion) while the transport is stopped: one more
// application of the newest controls (frame-boot.js HaloFrameBoot.represent), so the flare the result unlocks reaches the host.
// While playing the next tick draws it anyway.
function nativeViewRepresentForFlares(){
 try{const boot=window.parent?.HaloFrameBoot;if(!boot?.represent||window.parent?.HaloTransport?.running)return;boot.represent();}catch{}
}
function nativeViewTakeMeterResults(reply){
 const results=reply?.meter;if(!Array.isArray(results))return;
 for(const r of results)if(Number.isInteger(r?.sequence)&&Number.isFinite(r?.value))nativeViewMeterResults.set(r.sequence,r.value);
 if(nativeViewMeterResults.size>64)for(const key of [...nativeViewMeterResults.keys()].slice(0,nativeViewMeterResults.size-64))nativeViewMeterResults.delete(key);
}
// The CHUD layers of this presentation as the host's HUD packet (one in flight at a time).
// drawPhaseTimings: the HUD packet split into globalThis.__h3HudParts {part: [n, ms, max]} (prefix 'tile-' for tile HUD turns):
// layers, record, write (without readbacks), read = pixel readbacks of (source, version) pairs the host lacks; read-kB sums
// their size in kB and read-n the textures wanted per packet (both counts, not ms).
let nativeViewHudReadMs=0;
function nativeViewHudParts(prefix=''){
 if(window.HaloPrototype?.drawPhaseTimings!==true)return null;
 const p=globalThis.__h3HudParts??(globalThis.__h3HudParts={}),add=(k,v)=>{const e=p[prefix+k]??(p[prefix+k]=[0,0,0]);e[0]++;e[1]+=v;if(v>e[2])e[2]=v;};
 if(nativeViewHud&&!nativeViewHud.readTimed){const read=nativeViewHud.readPixels;nativeViewHud.readTimed=true;nativeViewHud.readPixels=(source,w,h,hud)=>{const t=performance.now();try{return read(source,w,h,hud);}finally{const ms=performance.now()-t;nativeViewHudReadMs+=ms;nativeViewHudReadKB+=w*h*4/1024;
  // Readbacks over 4 ms: size, source type, own 2D context (getImageData on it) or scratch draw, CHUD version.
  if(ms>4){let own=false;try{own=typeof source.getContext==='function'&&!!source.getContext('2d');}catch{own=false;}const l=globalThis.__h3HudSlowReads??(globalThis.__h3HudSlowReads=[]);l.push([Math.round(performance.now()),+ms.toFixed(1),w,h,source?.constructor?.name??'?',own?'ctx':'scratch',source?.chudVersion??0]);if(l.length>200)l.shift();}}};}
 nativeViewHudReadMs=0;nativeViewHudReadKB=0;
 let t=performance.now();return {add,lap(k){const n=performance.now();add(k,n-t);t=n;},
  write(){const n=performance.now();add('write',n-t-nativeViewHudReadMs);if(nativeViewHudReadKB>0){add('read',nativeViewHudReadMs);add('read-kB',nativeViewHudReadKB);}t=n;}};
}
let nativeViewHudReadKB=0;
function nativeViewHudFrame(bridge){
 const compositor=chudCompositor();compositor.hookSeen=true;
 if(!nativeViewHud)nativeViewHud=new NativeViewHud();window.slicePreview.nativeViewHudInstance=nativeViewHud;
 const hp=nativeViewHudParts();
 let presentation=null;try{presentation=(window.HaloHost||window.parent)?.HaloPresentation??null;}catch{presentation=null;}
 const layers=NativeViewHud.orderedLayers(compositor,presentation);hp?.lap('layers');
 const frame=nativeViewHud.record(layers,renderer.domElement.width,renderer.domElement.height);hp?.lap('record');hp?.add('read-n',frame.textures.length);
 window.slicePreview.chudPass={drawn:false,reason:'native-only',layers:frame.layers.length,host:nativeViewHudStatus};
 window.slicePreview.nativeViewHud={...nativeViewHud.snapshot(),inFlight:nativeViewHudInFlight};
 nativeViewHudDescriptor=null;const combined=nativeViewPresentCombined();
 const slot=combined?nativeViewClaimSlot():0;if((combined?slot<0:nativeViewHudInFlight)||typeof bridge!=='function')return;
 const buffer=(window.MCCDesktop??window.HaloHost?.MCCDesktop)?.sharedBuffer?.('native-view');if(!buffer||buffer.byteLength<=HUD_REGION_OFFSET)return;
 const hudOffset=HUD_REGION_OFFSET+slot*(combined?HUD_SLOT_BYTES:0),hudBytes=combined?HUD_SLOT_BYTES-TILE_SHIELD_BYTES:HUD_REGION_BYTES;
 hp?.lap('pre-write');const descriptor=nativeViewHud.write(frame,buffer,hudOffset,Math.min(hudBytes,buffer.byteLength-hudOffset));hp?.write();if(!descriptor)return;
 if(combined){nativeViewHudDescriptor=descriptor;return;}
 nativeViewHudInFlight=true;
 bridge('renderer-hud',descriptor).then(r=>{nativeViewHudStatus=r;nativeViewHudForget(r);},e=>{nativeViewHudStatus={error:String(e?.message||e)};}).finally(()=>{nativeViewHudInFlight=false;window.slicePreview.nativeViewHudHost=nativeViewHudStatus;});
}
function nativeViewTextureSource(texture){
 if(!texture)return null;const srgb=texture.colorSpace==='srgb';
 // Object-lighting resources (native-material-resources.js): keyed by file under the scene's source URL.
 const resources=localWorld?.authoredPlayback?.objects?.resources,textures=resources?.textures;
 // Colour textures and their raw data views (the dataTextures clones bump/specular/material slots read) share a file.
 const dataTextures=resources?.dataTextures,expected=(textures?.size||0)+(dataTextures?.size||0);
 // The texture -> file map is rebuilt when the resource maps change (identity, sizes, scene URL), not per call: a colour texture
 // that is also its own data view (native-material-resources.js, NoColorSpace) sits in both maps, so the map never reached
 // `expected` entries and was rebuilt on every call (11-28 Sandtrap: 31 ms/s first person, 51 ms/s multi-view, record() line 245).
 // Found files are memoised per texture until the next rebuild (same inputs, same answer); a miss is not (a loader texture's image
 // and its src can arrive later).
 const sourceUrl=localWorld?.scene?.sourceUrl??null,c=nativeViewTextureFiles;
 if(!c||c.textures!==textures||c.dataTextures!==dataTextures||c.expected!==expected||c.sourceUrl!==sourceUrl){
  const files=new Map();if(textures){for(const [file,tex] of textures)files.set(tex,file);if(dataTextures)for(const [file,tex] of dataTextures)files.set(tex,file);}
  nativeViewTextureFiles={textures,dataTextures,expected,sourceUrl,files,results:new WeakMap()};
 }
 const memo=nativeViewTextureFiles.results,m=memo.get(texture);if(m)return {file:m.file,srgb};
 const result=nativeViewTextureSourceOf(texture,srgb,textures,nativeViewTextureFiles.files,sourceUrl);if(result)memo.set(texture,{file:result.file,srgb:result.srgb});return result;
}
function nativeViewTextureSourceOf(texture,srgb,textures,files,sourceUrl){
 if(textures){const file=files.get(texture);if(file&&sourceUrl){try{const url=new URL(file,sourceUrl);if(url.origin===location.origin)return {file:decodeURIComponent(url.pathname).replace(/^\//,''),srgb};}catch{/* not a URL */}}}
 // Loader images (preview.js texture(): assets/<file>) by their URL on this origin.
 const src=texture.image?.src??texture.source?.data?.src;
 if(typeof src==='string'){try{const url=new URL(src,location.href);if(url.origin===location.origin)return {file:decodeURIComponent(url.pathname).replace(/^\//,''),srgb};}catch{/* not a URL */}}
 return null;
}
// The scene reflection cube index of a three cube texture (native-material-resources.js cubes: index -> texture), -1 otherwise.
let nativeViewCubeIndices=null;
function nativeViewCubeIndex(texture){
 if(!texture)return -1;const cubes=localWorld?.authoredPlayback?.objects?.resources?.cubes;if(!cubes)return -1;
 if(!nativeViewCubeIndices||nativeViewCubeIndices.size!==cubes.size){nativeViewCubeIndices=new Map();for(const [index,tex] of cubes)nativeViewCubeIndices.set(tex,index);}
 const index=nativeViewCubeIndices.get(texture);return Number.isInteger(index)?index:-1;
}
// Multi-view tile arms: the tile player's posed first-person rigs (this draw ran as a tile FP capture) recorded by the FP recorder
// into the FP region and sent as renderer-fp {player, trackId, ...descriptor}; one in flight at a time.
let nativeViewBodyDiag=null;
// Multi-view tiles (11-22): per-tile exposure states, the tile HUD packet gate, and the players whose FP picture was cleared.
const NATIVE_TILES_RELEASE_MS=1000;let nativeTilesInactiveSince=null;const nativeTileHudLog=[],nativeTileMotionLog=[],nativeTileArmsSkipLog=[],nativeTileArmsSentLog=[];
let nativeTileExposure=null,nativeTilesActive=false,nativeViewTileHudStatus=null;
// Two tile HUD slots (11-27): with one, a packet was in transit 80% of the time in the 16-grid (the bridge answer waits for the
// busy frame thread), so only every other presentation's HUD turn could be sent (7 a second at 14 frames a second).
const TILE_HUD_SLOTS=2,TILE_HUD_SLOT_BYTES=TILE_HUD_REGION_BYTES/TILE_HUD_SLOTS,nativeViewTileHudBusy=new Array(TILE_HUD_SLOTS).fill(false);const nativeViewFpCleared=new Set();
function nativeViewFpFrame(focusActor){
 // Diagnostics survive the tile draw's restore of slicePreview (nativeViewDiag.fp reads nativeViewFpLast).
 const bridge=(window.MCCDesktop??window.HaloHost?.MCCDesktop)?.native;
 if(typeof bridge!=='function'){nativeViewFpLast={why:'no bridge'};return;}if(nativeViewFpInFlight){nativeViewFpLast={why:'in flight'};return;}
 if(!focusActor?.track){nativeViewFpLast={why:'no focus'};return;}if(!nativeViewObjects?.viewInputs){nativeViewFpLast={why:'no main recorder'};return;}
 const buffer=(window.MCCDesktop??window.HaloHost?.MCCDesktop)?.sharedBuffer?.('native-view');if(!buffer||buffer.byteLength<FP_REGION_OFFSET+FP_REGION_BYTES){nativeViewFpLast={why:'no buffer'};return;}
 if(!nativeViewFp){nativeViewFp=new NativeViewObjects({textureSource:nativeViewTextureSource,cubeIndex:nativeViewCubeIndex});nativeViewFp.workerPoseOf=()=>null;}
 nativeViewFp.viewInputs=nativeViewObjects.viewInputs;nativeViewFp.hostLighting=hostLightingRequested();nativeViewFp.lighting=localWorld?.authoredPlayback?.objects??null;
 nativeViewFp.actorRoots=null;nativeViewFp.firstPersonRoots=null;nativeViewFp.viewHiddenRoots=null;
 const uniformsOf=m=>localWorld?.authoredPlayback?.objects?.entries?.get(m)?.uniforms??null;
 let draws=0;try{draws=nativeViewFp.captureFirstPerson(foregroundPass,camera,uniformsOf);}catch(e){nativeViewFpLast={why:'capture threw',error:String(e?.stack||e?.message||e).slice(0,400)};return;}
 if(!draws){nativeViewFpLast={why:'no draws',enabled:!!foregroundPass?.enabled,roots:foregroundPass?.roots?.size??null,skipped:nativeViewFp.stats.skipped};
  // No first-person rigs this turn (zoomed, dead, seated): the host drops the player's pinned picture once, so no stale arms stay.
  const player=String(focusActor.track.playerId);if(!nativeViewFpCleared.has(player)){nativeViewFpCleared.add(player);nativeViewFpInFlight=true;bridge('renderer-fp',{player,clear:true}).then(r=>{nativeViewFpStatus=r;},()=>{}).finally(()=>{nativeViewFpInFlight=false;});}
  return;}
 const descriptor=nativeViewFp.write(buffer,FP_REGION_BYTES,FP_REGION_OFFSET);if(!descriptor){nativeViewFpLast={why:'write refused',draws};return;}
 descriptor.posesAuthoritative=false;descriptor.player=String(focusActor.track.playerId);descriptor.trackId=focusActor.track.id;nativeViewFpCleared.delete(descriptor.player);
 nativeViewFpInFlight=true;nativeViewFpLast={why:'sent',player:descriptor.player,draws,bytes:descriptor.bytes,sent:(nativeViewFpLast?.sent||0)+1,check:nativeViewFp.lastFpCheck??null,camera:[camera.position.x,camera.position.y,camera.position.z]};
 bridge('renderer-fp',descriptor).then(r=>{nativeViewFpStatus=r;},e=>{nativeViewFpStatus={error:String(e?.message||e)};}).finally(()=>{nativeViewFpInFlight=false;window.slicePreview.nativeViewFpHost=nativeViewFpStatus;});
}
// A tile's HUD (multi-view M2, 11-22): the CHUD layer the tile draw composed for its player (hud.draw with the tile's frame; the
// side layers stay the main view's and are left out), recorded by the shared HUD recorder (one texture id space with the main
// packets) into the tile HUD region and sent as renderer-hud {player}; the host draws it in that player's cell, scaled from the
// stage size like the main cell's. Refreshed at the HUD rotation's cadence (animated-beta.js: one tile a presentation, a HUD-only
// draw). Default on since the HUD text became atlas glyphs tinted on the run (no text canvases to re-send); HaloPrototype.nativeTileHud=false opts out.
// What the HUD rotation (animated-beta.js) needs to schedule the turns: whether a tile HUD packet is still on its way to the host (a
// turn taken then is dropped above), how many packets each player has had, and the longest scope animation of the CHUD profile.
// 11-26: a tile kept a scope its player had left (world and arms are per presentation, the HUD one tile a presentation).
const nativeTileHudState={sent:new Map(),busy:()=>nativeViewTileHudBusy.every(Boolean),scopeAnimationMs:()=>{let ms=0;try{for(const a of Object.values(hud.scopeHud?.profile?.animations??{}))if(Number.isFinite(a?.RuntimePeriodMsec)&&a.RuntimePeriodMsec>ms)ms=a.RuntimePeriodMsec;}catch{}return ms;}};
function nativeViewTileHudFrame(focusActor){
 const bridge=(window.MCCDesktop??window.HaloHost?.MCCDesktop)?.native;
 const hudSlot=nativeViewTileHudBusy.indexOf(false);
 if(typeof bridge!=='function'||!focusActor?.track||hudSlot<0||window.HaloPrototype?.nativeTileHud===false)return;
 const buffer=(window.MCCDesktop??window.HaloHost?.MCCDesktop)?.sharedBuffer?.('native-view');if(!buffer||buffer.byteLength<TILE_HUD_REGION_OFFSET+TILE_HUD_REGION_BYTES)return;
 if(!nativeViewHud)nativeViewHud=new NativeViewHud();
 const compositor=chudCompositor();let presentation=null;try{presentation=(window.HaloHost||window.parent)?.HaloPresentation??null;}catch{presentation=null;}
 const hp=nativeViewHudParts('tile-');
 const chud=compositor.layers.get('chud'),layers=NativeViewHud.orderedLayers(compositor,presentation).filter(l=>l===chud);hp?.lap('layers');
 const frame=nativeViewHud.record(layers,renderer.domElement.width,renderer.domElement.height);hp?.lap('record');hp?.add('read-n',frame.textures.length);
 const descriptor=nativeViewHud.write(frame,buffer,TILE_HUD_REGION_OFFSET+hudSlot*TILE_HUD_SLOT_BYTES,TILE_HUD_SLOT_BYTES);hp?.write();if(!descriptor)return;
 descriptor.player=String(focusActor.track.playerId);nativeViewTileHudBusy[hudSlot]=true;nativeTileHudState.sent.set(descriptor.player,(nativeTileHudState.sent.get(descriptor.player)||0)+1);
 nativeTileHudLog.push({at:Math.round(performance.now()),clock:data?.clock??null,player:descriptor.player,layers:frame.layers.length,dead:!!focusActor.dead,mode:data?.mode??null,chud:!!chud});if(nativeTileHudLog.length>256)nativeTileHudLog.shift();
 bridge('renderer-hud',descriptor).then(r=>{nativeViewTileHudStatus=r;nativeViewHudForget(r);},e=>{nativeViewTileHudStatus={error:String(e?.message||e)};}).finally(()=>{nativeViewTileHudBusy[hudSlot]=false;});
}
const gatePassed={scene:null,world:null,readiness:0,release:0,skips:0,skipped:0,full:0},GATE_FULL_EVERY=60;
function nativeViewObjectsFrame(bridge){
 // The world pass that draws the scene: the authored-lighting playback's (local-world.js playback.world) or the plain one.
 const pass=localWorld?.authoredPlayback?.world?.bindless;if(!pass){if(nativeViewObjects)nativeViewObjects.stats.noPass=(nativeViewObjects.stats.noPass||0)+1;window.slicePreview.nativeViewObjects={noPass:true};return;}
 if(nativeViewObjectsRebuild&&!nativeViewObjectsInFlight){nativeViewObjectsRebuild=false;nativeViewObjects=null;}
 if(!nativeViewObjects){nativeViewObjects=new NativeViewObjects({textureSource:nativeViewTextureSource,cubeIndex:nativeViewCubeIndex});nativeViewObjects.workerPoseOf=(bone,skeleton)=>{const w=nativeViewWorkerPoses.get(bone);return w&&skeleton.bones.length+1===w.transforms.length/10?w:null;};
  nativeViewObjects.viewInputs=()=>({camera,height:renderer.domElement.height,clock:nativeViewPacketClock??window.slicePreview?.nativeViewLast?.clock??0,seekEpoch:nativeViewSeekEpoch,exposure:localWorld?.scene?.lastProfile?.exposure??null,zoneSetIndex:-1,eldoLike:((window.HaloHost||window.parent)?.HALO_REPLAY||window.HALO_REPLAY)?.map?.sceneryLighting?.eldoLikeObjectLighting===true,orderedRoots:nativeViewOrderedRoots??[]});}
 nativeViewObjects.hostLighting=hostLightingRequested();nativeViewObjects.lighting=localWorld?.authoredPlayback?.objects??null;window.slicePreview.nativeViewObjectsInstance=nativeViewObjects;
 setRenderModelSortingSource(()=>localWorld?.scene?.scene?.renderModelSorting??null);
 if(pass.nativeCapture!==nativeViewObjects)pass.nativeCapture=nativeViewObjects;nativeViewObjects.retainAllowed=true;
 window.slicePreview.nativeViewObjects={...nativeViewObjects.snapshot(),inFlight:nativeViewObjectsInFlight,frames:(window.slicePreview.nativeViewObjects?.frames||0)+1};
 const combined=nativeViewPresentCombined(),slot=combined?nativeViewClaimSlot():0;if(combined?slot<0:nativeViewObjectsInFlight)return;
 const buffer=(window.MCCDesktop??window.HaloHost?.MCCDesktop)?.sharedBuffer?.('native-view');
 if(!buffer){nativeViewObjects.stats.noBuffer=(nativeViewObjects.stats.noBuffer||0)+1;return;}
 // Particle rows of the presented tick (particle-rows.js live systems: equipment, impact and grenade effects) go with the draws; the
 // host draws them after the view's objects (HaloPrototype.nativeParticles=false leaves them out).
 nativeViewObjects.setParticleSystems(window.HaloPrototype?.nativeParticles===false?null:[...liveParticleRowSystems(),...liveMeshRowSystems()],{cameraFor:object=>foregroundPass.enabled?object.userData?.nativeOwnBodyParticle?foregroundPass.unsquishedCamera:foregroundPass.cameraFor(object,null):null});
 // The presented view's dynamic light list (authored-lighting-playback.js: weapon / projectile / equipment simple lights) for the host's shaders.
 nativeViewObjects.setSimpleLights(window.HaloPrototype?.dynamicLights===false?null:(localWorld?.scene?.simpleLights??null));
 // Effect meshes (native-effect-meshes.js: shot contrails, beams, decals) for the host's effect pass (HaloPrototype.nativeEffects=false: none).
 nativeViewObjects.setEffectMeshes(window.HaloPrototype?.nativeEffects===false?null:liveEffectMeshes(nativeViewEffectScratch));
 // Projected shadows (host-owned): the per-root facts for the host's caster selection and jobs, over the lighting roots the
 // capture gathered during this tick's presented draw (rootList).
 try{nativeViewObjects.setShadowInputs(nativeViewObjects.hostLighting&&nativeViewObjects.lighting?.hostShadowInputs?nativeViewObjects.lighting.hostShadowInputs({worldCamera:camera,scene,rootList:nativeViewObjects.rootList,firstPersonRoots:nativeViewObjects.firstPersonRoots}):null);}catch(error){window.slicePreview.nativeViewShadowError=String(error?.message||error);nativeViewObjects.setShadowInputs(null);}
 const descriptor=combined?nativeViewObjects.write(buffer,OBJECT_SLOT_BYTES,slot*OBJECT_SLOT_BYTES):nativeViewObjects.write(buffer,HUD_REGION_OFFSET);if(!descriptor)return;
 // Phase 5: the host poses the rigs itself (default since step 3; HaloPrototype.nativeHostPoses=false makes it check against the bone table instead).
 descriptor.posesAuthoritative=window.HaloPrototype?.nativeHostPoses!==false;nativeViewObjects.hostOwnedPoses=descriptor.posesAuthoritative;
 if(combined)return descriptor;
 nativeViewObjectsInFlight=true;
 bridge('renderer-objects',descriptor).then(r=>{nativeViewObjectsStatus=r;},e=>{nativeViewObjectsStatus={error:String(e?.message||e)};}).finally(()=>{nativeViewObjectsInFlight=false;nativeViewObjectsRejected(nativeViewObjectsStatus);window.slicePreview.nativeViewObjectsHost=nativeViewObjectsStatus;});
}
function nativeViewBase64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode.apply(null,bytes.subarray(i,i+8192));return btoa(s);}
// The browser's resolved post parameters for this frame (local-scene.js lastProfile: exposure, bloom, composite) and
// the two grading volumes (halo3-postprocess.js gradingSlots, 16x16x16 RGBA8), sent when their keys change.
const nativeScenarioProbesSent={scene:null,key:-1,posts:0};
// Device machines for the host map pass (slice/native-machine-scene.js hostRanges / hostPoses; NativeRenderer UpdateMachines).
// current: the live NativeMachineScene (updateNativeMachines). A presentation can be held or replaced before it is sent, so a
// change is repeated for the next few posts (burst), and everything is sent again every 300 posts for a restarted host renderer.
// Scenario effects of the map (local-scene.js MapEffects: grav lift beams, light volumes, ambient emitters, weather) as effect meshes.
registerEffectOwner({nativeEffectMeshes(out){localWorld?.scene?.effects?.nativeEffectMeshes?.(out);}});
const nativeMachinesSent={current:null,scene:undefined,revision:-1,rangeBurst:0,poseBurst:0,posts:0};
// The viewed unit's lighting history (HostObjectLighting.LightingHistory): halo3.dll draws the first-person unit every frame, so its
// object render state (probe blend, cache +0x250 shadow direction eased 0.008 per update) carries the whole life; after a seek the
// host replays it from these rows instead of snapping to the target (11-29 Standoff own shadow). Rows per tick from the life start,
// at most NATIVE_LIGHTING_HISTORY_CAP ticks back, to 60 past the seek tick: {tick, film position xyz, aim yaw, recorded motion xyz},
// the subject the player loop builds (position, yaw basis, motion.velocity). Built once per (seek epoch, life); posted 3 times.
const NATIVE_LIGHTING_HISTORY_CAP=1800,nativeLightingHistory={key:null,payload:null,sends:0,ms:0,rows:0};
function updateNativeLightingHistory(actor,epoch,clock,options){
 const track=actor?.track,sample=(window.HaloHost||window.parent)?.HaloPlayback?.sampleTrack;
 if(!track||!Number.isInteger(epoch)||typeof sample!=='function'||!actor.rig?.data?.tag)return;
 // Rebuilt per (epoch, life) and whenever the clock jumps inside it: the epoch's first frames can carry a transitional clock
 // before the seek target, so rows built there would end short of the target.
 const subject='player:'+track.id+':'+track.lifetime,key=epoch+'|'+subject,at=Math.floor(clock+1e-4),seen=nativeLightingHistory.lastNow;
 nativeLightingHistory.lastNow=at;if(nativeLightingHistory.key===key&&Number.isFinite(seen)&&at>=seen&&at-seen<=2)return;
 const h=nativeLightingHistory,tracks=(window.HaloHost||window.parent)?.HALO_REPLAY?.tracks??[];
 // A forward jump inside the same (epoch, life) with the same sampling inputs (every draw of a playback slower than 30 pictures a
 // second is one): a row is a function of its tick alone, so the rows already built stay as they are. The host fills its hole from
 // them (HostObjectLighting: Covers(tick - 1)); new ticks are appended only when the built rows end less than 20 ticks ahead, and
 // rows older than the cap are dropped as a rebuild would. Rebuilding all 1,860 rows on every such draw cost ~370 ms a second with
 // the followed player in a vehicle (12-01 Sandtrap profile). HaloPrototype.lightingHistoryExtend=false: rebuild as before.
 const sameInputs=h.key===key&&h.track===track&&h.tracks===tracks&&h.payload&&h.options&&Object.keys(options||{}).length===Object.keys(h.options).length&&Object.entries(options||{}).every(([k,v])=>Object.is(h.options[k],v));
 const extend=sameInputs&&Number.isFinite(seen)&&at>seen&&at<=h.last+1&&window.HaloPrototype?.lightingHistoryExtend!==false;
 if(extend&&(at+20<=h.last||h.last>=Math.floor(h.lifeEnd)))return;
 // The decoder splits one unit life into several tracks (ownership splits) that share its lifetime: the life starts at the first.
 let segments=extend?h.segments:null,lifeStart=h.lifeStart,lifeEnd=h.lifeEnd;
 if(!segments){
  segments=tracks.filter(t=>t.lifetime===track.lifetime&&Array.isArray(t.start)).sort((a,b)=>a.start[0]-b.start[0]||(a.start[1]??0)-(b.start[1]??0));
  if(!segments.includes(track))segments.push(track);
  lifeStart=Math.min(...segments.map(t=>t.start[0]));lifeEnd=Math.max(...segments.map(t=>t.end?.[0]??Infinity));
 }
 const started=performance.now(),now=at,first=Math.max(Math.ceil(lifeStart),now-NATIVE_LIGHTING_HISTORY_CAP),last=Math.min(now+60,Math.floor(lifeEnd));
 let rows=[],from=first;
 if(extend){const old=h.payload.rows;let keep=0;while(keep<old.length&&old[keep]<first)keep+=8;rows=old.slice(keep);from=h.last+1;}
 for(let t=from;t<=last;t++){
  const segment=segments.findLast(x=>x.start[0]<=t&&(!x.end||t<x.end[0]))??track;
  const s=sample(segment,t,options);if(!s?.position||s.position.length!==3)continue;
  const aim=s.aim?.direction??[1,0,0],v=recordedMotion(segment,t,options)?.velocity,ok=Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
  rows.push(t,s.position[0],s.position[1],s.position[2],Math.atan2(aim[1],aim[0]),ok?v[0]:null,ok?v[1]:null,ok?v[2]:null);
 }
 Object.assign(h,{key,track,tracks,options:{...options},segments,lifeStart,lifeEnd,payload:{subject,tag:actor.rig.data.tag,epoch,rows},sends:0,ms:performance.now()-started,rows:rows.length/8,first,last,builds:(h.builds??0)+(extend?0:1),extends:(h.extends??0)+(extend?1:0)});
 if(window.slicePreview)window.slicePreview.nativeLightingHistory={key,rows:rows.length/8,first,last,ms:h.ms,builds:h.builds,extends:h.extends};
}
function nativeViewPost(){
 const profile=localWorld?.scene?.lastProfile,slots=localWorld?.authoredPlayback?.post?.gradingSlots;if(!profile?.bloom||!profile?.composite)return {post:null,grading:[]};
 const c=profile.composite,b=profile.bloom;
 const post={exposure:profile.exposure,alternateExposure:profile.alternateExposure,bloom:{threshold:b.threshold,floor:b.floor,highlightScale:Array.from(b.highlightScale),inherentScale:Array.from(b.inherentScale),lightingScale:Array.from(b.lightingScale),hdrScale:b.hdrScale??128},
  composite:{hueColumns:c.hueColumns.flat().map(Number),contrast:c.contrast,toneCurve:Array.from(c.toneCurve),bloomTransform:Array.from(c.bloomTransform||[1,1,0,0]),gradingBlend:c.gradingBlend,fxaa:c.fxaa===true}};
 // Decorator wind (halo3-decorators.js updateWind, wall-clock driven): the host's decorator vertex stage reads it. In native-only mode
 // the browser's map draw (beginFrame) does not run, so the state advances here; updateWind integrates the elapsed time, so a frame
 // that also drew the browser's map still advances it once overall.
 const decorators=localWorld?.scene?.decorators;
 if(decorators?.windData){if(nativeViewOnly){const now=performance.now(),dt=decorators.lastTime===null?0:Math.max(0,(now-decorators.lastTime)/1000);decorators.lastTime=now;decorators.updateWind(dt);}post.decoratorWind=[...decorators.windData,...decorators.windData2];}
 // Lens flares (native-only): the frame's plan (local-scene.js drawLensFlares planOnly) for the host's flare and occlusion passes.
 const flarePlan=localWorld?.scene?.lensFlarePlan;if(flarePlan)post.lensFlares=flarePlan;
 // Patchy fog (native-only): the frame's constants (local-scene.js drawPatchyFog planOnly) for the host's fog pass. Both plans stay
 // until the next frame replaces them, so a post sent between scene frames keeps the picture (the host queries a flare plan once).
 const fogPlan=localWorld?.scene?.patchyFogPlan;if(fogPlan?.length===92)post.patchyFog=fogPlan;
 // Atmosphere (native-only): the frame's vectors (local-scene.js frameAtmosphere) and each custom fog setting's (materialAtmosphere,
 // render flag 2) for the host's map and object shaders (per-vertex nativeScattering). Index then 28 floats per custom setting.
 const atmosphereScene=localWorld?.scene;
 if(atmosphereScene?.frameAtmosphere?.length===28&&typeof atmosphereScene.materialAtmosphere==='function'){
  post.atmosphere=Array.from(atmosphereScene.frameAtmosphere);
  // The scattering eye (frameEye): orbit's camera is orthographic and parked 1500 units behind the target (orbit-camera.js), so the
  // host scattering from that position fogs every surface at the max distance; the map pass fogs from the target (first person: the eye).
  const fogEye=atmosphereScene.frameEye;if(fogEye?.length===3&&fogEye.every(Number.isFinite))post.fogEye=Array.from(fogEye);
  const settings=atmosphereScene.scene?.atmosphere?.settings??[];post.atmosphereCustom=[];
  for(let i=0;i<Math.min(settings.length,32);i++){const v=atmosphereScene.materialAtmosphere({nativeParameters:{renderFlags:2,customFogSettingIndex:i}});if(v?.length===28)post.atmosphereCustom.push([i,...Array.from(v)]);}
 }
 // Motion blur (native-only): the frame's gate and constants (local-scene.js applyMotionBlur planOnly); a new seq per page frame.
 const blurPlan=localWorld?.scene?.motionBlurPlan;if(blurPlan)post.motionBlur=blurPlan;
 // The map parts the page's map pass leaves out (local-scene.js mapHiddenParts): the host keeps the last set it received.
 const mapHidden=localWorld?.scene?.nativeMapHidden;if(Array.isArray(mapHidden))post.mapHidden=mapHidden;
 if(nativeLightingHistory.payload&&nativeLightingHistory.sends<3){post.lightingHistory=nativeLightingHistory.payload;nativeLightingHistory.sends++;}
 // Scenario-object probes for the host map pass (local-scene.js nativeScenarioProbes): sent when they change, and every 300 posts
 // so a restarted host renderer gets them back (the host keeps the last list and re-applies it on a scene change).
 const probeScene=localWorld?.scene;
 if(probeScene?.nativeScenarioProbes){const key=probeScene.scenarioProbeVersion??0,sent=nativeScenarioProbesSent;
  if(sent.scene!==probeScene||sent.key!==key||++sent.posts>=300){post.scenarioProbes=probeScene.nativeScenarioProbes();sent.scene=probeScene;sent.key=key;sent.posts=0;}}
 {const sent=nativeMachinesSent,ms=sent.current&&!sent.current.disposed?sent.current:null,revision=ms?.hostRevision??0;
  if(sent.scene!==ms||++sent.posts>=300){sent.scene=ms;sent.posts=0;sent.rangeBurst=3;sent.poseBurst=8;sent.revision=revision;}
  else if(sent.revision!==revision){sent.revision=revision;sent.poseBurst=8;}
  if(sent.rangeBurst>0){sent.rangeBurst--;post.machineRanges=ms?ms.hostRanges():{key:0,vertexCount:0,ranges:[]};}
  if(sent.poseBurst>0&&ms){sent.poseBurst--;post.machinePoses=ms.hostPoses();}}
 const grading=[];for(let i=0;i<2;i++){const s=slots?.[i];if(s?.rgba&&nativeViewGradingKeys[i]!==s.key)grading.push({slot:i,key:s.key,rgba:nativeViewBase64(s.rgba)});}
 return {post,grading};
}
// Native tiles: the presentation's views for the host (renderer-present "views"): the main cell with the frame's camera, then one
// view per tile with that player's first-person camera (eye = sampled position + native eye height, looking along the sampled
// aim; the profile's horizontal FOV for the cell's aspect) and its own body hidden. Rects: the grid's stage-relative CSS rects
// (multi-view.js layout) in back-buffer pixels. A player without a sample this tick gets no view (its cell stays black).
const nativeTileCamera=new T.PerspectiveCamera(46,1,.025,NATIVE_CAMERA.zFar);nativeTileCamera.up.set(0,0,1);
// Multi-view tile arms, per tick (11-23): every tile player's first-person rigs (the weapon bundle's hands and weapon, the FP
// body) posed as the main view poses its own (the same library.firstPerson inputs: the action source's sample at the clock, the
// per-track motion timeline, the ended action, the speed; armor and ammo per player; the clip's camera_control turn on the
// tile camera) and captured into ONE first-person packet per presentation (native-view-objects.js captureFirstPerson in append
// mode: draws tagged with the player's track id, a squished/unsquished camera pair per tile); the host draws each tile's draws
// by track. No compose and no tile draw. The rigs are the shared bundle objects: posed, captured, then left for the next draw
// to re-pose. The tile camera follows the main view's rules: the film player command facing one tick back, the simulated
// player position (the sim worker's shipped motion mirror), the eye height and the look-down shift.
// HaloPrototype.nativeTileArms=false turns the arms off; nativeTileArmsRotation=true restores the one-player-a-presentation
// rotation (animated-beta.js); nativeTileArmsBody=false leaves the FP body out.
// Two FP slots: a packet still in flight (the host's ~10 ms round trip at ~11 ms presentations) no longer costs the tick's arms;
// a packet too large for a slot (the first, with the rigs' geometries) takes the whole region once both slots are free.
const FP_SLOTS=2,FP_SLOT_BYTES=FP_REGION_BYTES/FP_SLOTS;
// Host-posed tile arms (11-23, default; HaloPrototype.nativeTileArmsHostPoses=false restores the per-tick capture): the host
// holds a RIG PICTURE per tile player (its first-person rigs' draw rows captured once with the rig roots at the identity, sent
// as renderer-fp {picture:true, track}; captured again when the player's weapon, armor selection or body changes) and composes
// its drawn first-person frame every presentation from those pictures and ONE pose packet (renderer-fp {rigPoses:true,
// tracks}): the tile cameras, a TRS record per rig (the rig root's world transform and the clip pose's bone locals; the FP body
// from the unit rig's worker transforms under the airborne rebase, through a chain rig of the body's proxy skeleton), the
// re-evaluated material records (per-track id space: tints, ammo digits) and the tile players' lighting roots. The page neither
// refreshes rig trees nor copies bone matrices for the tiles. FP region: one picture slot (2 MiB, one picture in flight at a
// time) and two pose slots (1 MiB each); a pose packet takes the picture slot when geometries are pending and it is free.
const FP_PICTURE_BYTES=2<<20,FP_POSE_SLOTS=2,FP_POSE_SLOT_BYTES=(FP_REGION_BYTES-FP_PICTURE_BYTES)/FP_POSE_SLOTS;
const nativeTileArms={passes:[],generation:0,owners:new Map(),timelines:new Map(),slotBusy:[false,false],nodesCache:new Map(),pictures:new Map(),stalePictures:new Map(),pictureBusy:false,poseBusy:[false,false],stats:{mode:null,ms:0,emaMs:null,players:0,draws:0,packets:0,skipped:{},inFlightSkips:0,wholeRegion:0,lastError:null,worker:{applied:0,fallback:0,verified:0,mismatches:0,maxDifference:0,lastMismatch:null},phases:{},pictures:{captured:0,ready:0,pending:0,failed:0,deferred:0,bytes:0,lastError:null},poseBytes:0,records:0}};
// Skips that leave a tile without arms only for now (its picture still being captured, its action sample not yet on the bundle's
// profile, an error in its pass): a pose packet that would compose NO track because of them is not sent, so the host keeps the
// last composed tile arms. The host replaces its whole tile-arms frame with each pose packet, and an empty one blanked every
// tile's weapon for that presentation (11-25 "multi-view flickers all the other players' weapons"). Skips that mean "draws
// nothing" (dead, seated, zoomed, carried turret, no weapon) still send the empty packet, which clears the tiles.
const NATIVE_TILE_ARMS_TRANSIENT=new Set(['picture in flight','picture pending','profile','error']);
function nativeTileArmsHostPosed(){return window.HaloPrototype?.nativeTileArmsHostPoses!==false;}
// Per-phase time of the arms pass this presentation (ms, summed over the players): pose, apply, armor, body, capture, write.
function nativeTileArmsPhase(name,since){const now=performance.now(),ph=nativeTileArms.stats.phases;ph[name]=(ph[name]||0)+now-since;return now;}
// The largest term difference between two poses of the same nodes (simWorkerVerify).
function nativeTileArmsPoseDifference(a,b){if(!a?.poses||!b?.poses||a.poses.length!==b.poses.length)return Infinity;let max=0;for(let i=0;i<a.poses.length;i++){const x=a.poses[i],y=b.poses[i];if(!x||!y)return Infinity;const terms=[x.p.x-y.p.x,x.p.y-y.p.y,x.p.z-y.p.z,x.q.x-y.q.x,x.q.y-y.q.y,x.q.z-y.q.z,x.q.w-y.q.w,(typeof x.s==='number'?x.s:1)-(typeof y.s==='number'?y.s:1)];for(const t of terms){const d=Math.abs(t);if(d>max)max=d;}}return max;}
function nativeTileArmsEnabled(){return window.HaloPrototype?.nativeTileArms!==false&&window.HaloPrototype?.nativeTileArmsRotation!==true;}
function nativeTileArmsPassFor(slot){let p=nativeTileArms.passes[slot];if(!p){p={enabled:true,roots:new Set(),unsquishedRoots:new Set(),bodyRoots:new Set(),camera:new T.PerspectiveCamera(),unsquishedCamera:new T.PerspectiveCamera()};nativeTileArms.passes[slot]=p;}return p;}
// first-person-foreground-pass.js configureCamera (not exported): the FP camera is the world camera with the foreground projection.
function nativeTileArmsCamera(cam,world,projection){cam.fov=radiansToDegrees(projection.fovY);cam.aspect=projection.aspect;cam.near=projection.near;cam.far=projection.far;cam.zoom=1;cam.view=null;cam.filmOffset=0;world.matrixWorld.decompose(cam.position,cam.quaternion,cam.scale);cam.up.copy(world.up);cam.updateMatrixWorld(true);cam.projectionMatrix.fromArray(projectionMatrix(projection));cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();}
function nativeTileTimeline(track){const frames=(window.HaloHost||window.parent).HALO_REPLAY?.playerInputFrames;if(!frames||!Number.isInteger(track?.slot))return null;const key=track.id+':'+track.lifetime;let t=nativeTileArms.timelines.get(key);if(t===undefined){try{t=playerTimeline(frames,track);}catch{t=null;}nativeTileArms.timelines.set(key,t);}return t;}
// The tile player's own AR compass (import 'compass' = this player's facing): the shared fp_assault_rifle rig keeps the compass frame of
// whichever view set it last (the main view, a tile HUD draw), so without this every tile's display showed other players' headings.
// orient is built from the tile's command facing, the direction the main view gives rifleCompass.
function nativeTileCompass(gunT,orient){if(!rifleCompass)return;const f=v(1,0,0).applyQuaternion(orient);rifleCompass.update(gunT,[f.x,f.y,f.z]);}
// The tile player's own energy shield on its first-person arms (11-27; the main view's fp.armorShield rule at the focus, per tile
// player): the weapon bundle's shell material takes this player's shield input for the tile's capture / material refresh, every
// shell shown so a rig picture always carries the shell rows (zero damage and overshield add nothing), then the main view's state
// comes back. HaloPrototype.nativeTileShield=false leaves the tiles without it.
function withTileArmsShield(actor,clock,fn){
 const weaponId=data.actorWeapons?.[actor.track?.id]?.id,bundle=weaponId?firstPersonBundle(weaponId,actor.track,clock,data.order??Infinity):null;
 if(!bundle||actor.dead||window.HaloPrototype?.nativeTileShield===false)return fn();
 ensureFirstPerson(bundle);const shield=bundle.shieldArms;if(!shield?.applyAll)return fn();
 const saved=shield.save();
 const st=nativeTileArms.stats.shield??={applied:0,active:0,last:null};
 try{const input=shieldInputForActor(data.shieldInputs?.[actor.track.id],actor.track,clock,data.order??Infinity);st.applied++;if(shield.applyAll(input)&&input.overshield>0){st.active++;st.last={clock,track:actor.track.id,damage:input.shieldDamage,overshield:input.overshield};}return fn();}
 finally{shield.restore(saved);}
}
function nativeTileArmsCapture(actor,t,worldCamera,orient,slot,clock,fovH,dpr,uniformsOf){
 const skip=why=>{const k=nativeTileArms.stats.skipped;k[why]=(k[why]||0)+1;return 0;};
 const track=actor.track;if(actor.dead||actor.bodyFallback||actor.sample?.vehicleSeat)return skip(actor.dead?'dead':actor.bodyFallback?'fallback':'seated');
 const weaponId=data.actorWeapons?.[track.id]?.id,bundle=weaponId?firstPersonBundle(weaponId,track,clock,data.order??Infinity):null;if(!bundle)return skip('no bundle');
 if(bundle.profile?.presentation==='carried-turret')return skip('carried');
 const viewZoom=t.zoom?.view;if(viewZoom&&viewZoom.provenance==='recorded-view-control'&&Number.isInteger(viewZoom.level)&&nativeZoomSuppressesFirstPersonPass(viewZoom.level))return skip('zoomed');
 ensureFirstPerson(bundle);const fpT=bundle.fp,gunT=bundle.fpGun,lib=bundle.library;if(!fpT||!gunT||!lib)return skip('no rig');
 const source=(window.HaloHost||window.parent).HaloFirstPersonActionSource?.actions,sampled=source?.sample?.(track.id,clock,Infinity);
 if(!sampled||sampled.renderProfileId!==lib.profile?.id)return skip('profile');
 const order=data.order??Infinity,rate=data.rate?.value??60;
 fpT.reset();gunT.reset();fpT.root.quaternion.copy(orient);gunT.root.quaternion.copy(orient);
 const offset=v(...lib.metadata.centeredWeaponOffset).applyQuaternion(orient);
 fpT.root.position.copy(worldCamera.position).add(offset);gunT.root.position.copy(worldCamera.position).add(offset);
 let owner=nativeTileArms.owners.get(track.id);if(!owner){owner={};nativeTileArms.owners.set(track.id,owner);}
 // The sim worker's pose for this tick (data.workerFpPoses, first-person-pose-eval.js) when it is this clock's, this life's and this
 // weapon's; else evaluated here. HaloPrototype.simWorkerVerify=true evaluates both and counts the differences.
 let at=performance.now();const wp=window.HaloPrototype?.simWorkerFpPoses!==false?data.workerFpPoses?.[track.id]:null,w=nativeTileArms.stats.worker;let state=null;
 if(wp&&wp.lifetime===track.lifetime&&wp.profileId===lib.profile?.id&&wp.clock===clock){const pose=deserializePose(wp,T,nativeTileArms.nodesCache);if(pose){state={pose,cameraControl:wp.cameraControl?new T.Quaternion(...wp.cameraControl):null,selected:wp.selected};w.applied++;}}
 if(!state||window.HaloPrototype?.simWorkerVerify===true){
  const own=firstPersonEvaluator().evaluate({track,clock,library:lib,data,speed:actor.airborne?0:actor.speed,owner});
  if(!own)return skip('profile');
  if(state){const d=nativeTileArmsPoseDifference(state.pose,own.state.pose);w.verified++;if(d>w.maxDifference)w.maxDifference=d;if(!(d<=1e-5)){w.mismatches++;w.lastMismatch={clock,trackId:track.id,difference:d};}}
  else{state=own.state;w.fallback++;}
 }
 at=nativeTileArmsPhase('pose',at);lib.applyDirect([fpT,gunT],state.pose);at=nativeTileArmsPhase('apply',at);
 // camera_control: the clip turns the camera; the arms' root stays (the main view's rule).
 if(state?.pose?.nodes&&window.HaloPrototype?.cameraControl!==false){const index=state.pose.nodes.findIndex(n=>n.name==='camera_control'),turn=state.cameraControl!==undefined?state.cameraControl:index>=0?state.pose.poses[index]?.q:null;
  if(turn&&1-Math.abs(turn.w)>1e-10){const total=orient.clone().multiply(turn),forward=v(1,0,0).applyQuaternion(total),up=v(0,0,1).applyQuaternion(total);worldCamera.up.copy(up);worldCamera.lookAt(worldCamera.position.clone().add(forward));worldCamera.updateMatrixWorld(true);worldCamera.matrixWorldInverse.copy(worldCamera.matrixWorld).invert();}}
 updateArmor(fpT,track,clock,order);fpT.finalizeBodyGeometry?.(localWorld?.authoredPlayback?.objects);updateAmmoDisplay(gunT,sampled.loaded??null);nativeTileCompass(gunT,orient);at=nativeTileArmsPhase('armor',at);
 let bodyRoot=null;
 if(window.HaloPrototype?.nativeTileArmsBody!==false&&actor.rig?.bones?.length&&actor.rig.root.visible)try{const app=recordedAppearance(track,clock,order);const fb=firstPersonBody.update({scene,mapHash:window.HALO_MAP.sourceMapHash,rig:actor.rig,species:app?.model,regions:resolveRecordedAppearance(track,clock,order,armorCustomization).regions,airborne:!!actor.airborne,cameraForward:worldCamera.getWorldDirection(v()),offset:firstPersonBodyOffset(actor,clock),visible:true});bodyRoot=fb.root;}catch(e){nativeTileArms.stats.lastError='body: '+String(e?.message||e);bodyRoot=null;}
 at=nativeTileArmsPhase('body',at);
 const pass=nativeTileArmsPassFor(slot);pass.roots.clear();pass.unsquishedRoots.clear();pass.bodyRoots.clear();
 pass.roots.add(fpT.root);pass.roots.add(gunT.root);if(bodyRoot){pass.roots.add(bodyRoot);pass.unsquishedRoots.add(bodyRoot);pass.bodyRoots.add(bodyRoot);}
 const world=nativeWorldProjection({horizontalFovRadians:fovH,viewport:{width:t.rect.width*dpr,height:t.rect.height*dpr}}),actualWorld={...world,near:worldCamera.near,far:worldCamera.far};
 nativeTileArmsCamera(pass.camera,worldCamera,nativeForegroundProjection(actualWorld));nativeTileArmsCamera(pass.unsquishedCamera,worldCamera,nativeForegroundProjection(actualWorld,{squished:false}));
 const wasFp=fpT.root.visible,wasGun=gunT.root.visible;fpT.root.visible=true;gunT.root.visible=true;
 nativeViewFp.actorRoots=new Map(bodyRoot?[[fpT.root,track.id],[gunT.root,track.id],[bodyRoot,track.id]]:[[fpT.root,track.id],[gunT.root,track.id]]);
 try{return nativeViewFp.captureFirstPerson(pass,worldCamera,uniformsOf,{begin:false,close:false});}
 finally{fpT.root.visible=wasFp;gunT.root.visible=wasGun;nativeTileArmsPhase('capture',at);}
}
// Host-posed tile arms: the player's rigs posed as nativeTileArmsCapture poses them, but the draw rows are captured only when the
// picture signature (weapon, armor selection, species, body) changes; every presentation adds the tile's cameras, a TRS record
// per rig and the player's lighting roots to the pose packet (out). Returns the picture's draw count (0 = nothing this tick).
const nativeTileArmsScratch={m:new T.Matrix4(),m2:new T.Matrix4(),rebase:new T.Matrix4(),p:new T.Vector3(),q:new T.Quaternion(),s:new T.Vector3()};
function nativeTileArmsHostPose(actor,t,worldCamera,orient,slot,clock,fovH,dpr,uniformsOf,out){
 const skip=why=>{const k=nativeTileArms.stats.skipped;k[why]=(k[why]||0)+1;if(NATIVE_TILE_ARMS_TRANSIENT.has(why))nativeTileArms.transientSkips++;if(why!=='dead'){nativeTileArmsSkipLog.push({at:Math.round(performance.now()),clock,track:actor.track?.id??null,player:String(t.playerId),why,weapon:data.actorWeapons?.[actor.track?.id]?.id??null,zoom:t.zoom?.view?.level??null});if(nativeTileArmsSkipLog.length>512)nativeTileArmsSkipLog.shift();}return 0;};
 const track=actor.track;if(actor.dead||actor.bodyFallback||actor.sample?.vehicleSeat)return skip(actor.dead?'dead':actor.bodyFallback?'fallback':'seated');
 const weaponId=data.actorWeapons?.[track.id]?.id,bundle=weaponId?firstPersonBundle(weaponId,track,clock,data.order??Infinity):null;if(!bundle)return skip('no bundle');
 if(bundle.profile?.presentation==='carried-turret')return skip('carried');
 const viewZoom=t.zoom?.view;if(viewZoom&&viewZoom.provenance==='recorded-view-control'&&Number.isInteger(viewZoom.level)&&nativeZoomSuppressesFirstPersonPass(viewZoom.level))return skip('zoomed');
 ensureFirstPerson(bundle);const fpT=bundle.fp,gunT=bundle.fpGun,lib=bundle.library;if(!fpT||!gunT||!lib)return skip('no rig');
 const source=(window.HaloHost||window.parent).HaloFirstPersonActionSource?.actions,sampled=source?.sample?.(track.id,clock,Infinity);
 if(!sampled||sampled.renderProfileId!==lib.profile?.id)return skip('profile');
 const order=data.order??Infinity;
 fpT.reset();gunT.reset();fpT.root.quaternion.copy(orient);gunT.root.quaternion.copy(orient);
 const offset=v(...lib.metadata.centeredWeaponOffset).applyQuaternion(orient);
 fpT.root.position.copy(worldCamera.position).add(offset);gunT.root.position.copy(worldCamera.position).add(offset);
 let owner=nativeTileArms.owners.get(track.id);if(!owner){owner={};nativeTileArms.owners.set(track.id,owner);}
 let at=performance.now();const wp=window.HaloPrototype?.simWorkerFpPoses!==false?data.workerFpPoses?.[track.id]:null,w=nativeTileArms.stats.worker;let state=null;
 if(wp&&wp.lifetime===track.lifetime&&wp.profileId===lib.profile?.id&&wp.clock===clock){const pose=deserializePose(wp,T,nativeTileArms.nodesCache);if(pose){state={pose,cameraControl:wp.cameraControl?new T.Quaternion(...wp.cameraControl):null,selected:wp.selected};w.applied++;}}
 if(!state||window.HaloPrototype?.simWorkerVerify===true){
  const own=firstPersonEvaluator().evaluate({track,clock,library:lib,data,speed:actor.airborne?0:actor.speed,owner});
  if(!own)return skip('profile');
  if(state){const d=nativeTileArmsPoseDifference(state.pose,own.state.pose);w.verified++;if(d>w.maxDifference)w.maxDifference=d;if(!(d<=1e-5)){w.mismatches++;w.lastMismatch={clock,trackId:track.id,difference:d};}}
  else{state=own.state;w.fallback++;}
 }
 at=nativeTileArmsPhase('pose',at);lib.applyDirect([fpT,gunT],state.pose);at=nativeTileArmsPhase('apply',at);
 if(state?.pose?.nodes&&window.HaloPrototype?.cameraControl!==false){const index=state.pose.nodes.findIndex(n=>n.name==='camera_control'),turn=state.cameraControl!==undefined?state.cameraControl:index>=0?state.pose.poses[index]?.q:null;
  if(turn&&1-Math.abs(turn.w)>1e-10){const total=orient.clone().multiply(turn),forward=v(1,0,0).applyQuaternion(total),up=v(0,0,1).applyQuaternion(total);worldCamera.up.copy(up);worldCamera.lookAt(worldCamera.position.clone().add(forward));worldCamera.updateMatrixWorld(true);worldCamera.matrixWorldInverse.copy(worldCamera.matrixWorld).invert();}}
 updateArmor(fpT,track,clock,order);fpT.finalizeBodyGeometry?.(localWorld?.authoredPlayback?.objects);updateAmmoDisplay(gunT,sampled.loaded??null);nativeTileCompass(gunT,orient);at=nativeTileArmsPhase('armor',at);
 // The picture signature: the weapon profile, the hands' armor selection (the body's permutations resolve from the same regions),
 // the species and whether the FP body rides along.
 const bodyOn=window.HaloPrototype?.nativeTileArmsBody!==false&&!!actor.rig?.bones?.length&&actor.rig.root.visible,app=bodyOn?recordedAppearance(track,clock,order):null;
 const signature=[lib.profile.id,fpT.data.tag,fpT.armorSelectionKey??'',gunT.armorSelectionKey??'',bodyOn?String(app?.model??''):'-',actor.rig?.data?.tag??''].join('|');
 let pic=nativeTileArms.pictures.get(track.id);
 // A signature change (weapon swap, armor, species, body) keeps the last ready picture in use until the next one is pinned: the
 // host composes nothing for a track whose records name a picture it does not hold yet (the blank weapon at every swap, and
 // while another track's capture held the picture slot).
 if(pic&&pic.signature!==signature){if(pic.state==='ready')nativeTileArms.stalePictures.set(track.id,pic);nativeTileArms.pictures.delete(track.id);pic=null;}
 // Three failed captures in a row: wait 2 s, then try again (12-08; before, the tile had no weapon and no arms until its signature
 // changed). While waiting the tile keeps the last ready picture, as it does during a capture.
 if(pic?.state==='failed'&&pic.failures>=3){pic.failedAt??=performance.now();if(performance.now()-pic.failedAt>2000)pic.failures=0;}
 if(pic?.state==='failed'){if(pic.failures>=3){const stale=nativeTileArms.stalePictures.get(track.id);if(!stale)return skip('picture failed');pic=stale;}else{nativeTileArms.pictures.delete(track.id);const failures=pic.failures;pic=null;nativeTileArms.pictures.set(track.id,{signature,state:'retry',failures});}}
 // A new life (a new track) has no picture: the same player's last ready picture with this signature poses the arms until
 // this track's own picture is pinned (12-08: the tile had no weapon and no arms for the first presentations of each life).
 if(!pic&&!nativeTileArms.stalePictures.has(track.id)){const player=String(track.playerId);for(const [id,other] of nativeTileArms.pictures)if(id!==track.id&&other.state==='ready'&&other.player===player&&other.signature===signature){nativeTileArms.stalePictures.set(track.id,other);break;}}
 if(!pic||pic.state==='retry'){
  if(nativeTileArms.pictureBusy){if(!nativeTileArms.stalePictures.has(track.id)){nativeTileArms.waiting=true;return skip('picture in flight');}}
  else{
   const failures=pic?.failures??0;
   pic=nativeTileArmsCapturePicture(actor,t,fpT,gunT,lib,signature,worldCamera,slot,clock,order,fovH,dpr,uniformsOf,bodyOn,app,out);
   if(!pic){nativeTileArms.pictures.delete(track.id);return 0;}
   pic.failures=failures;nativeTileArms.pictures.set(track.id,pic);
  }
 }
 // The picture whose rigs this tick's records pose: the ready one, else the last ready one while the next is captured.
 if(pic?.state==='ready')nativeTileArms.stalePictures.delete(track.id);
 const use=pic?.state==='ready'?pic:nativeTileArms.stalePictures.get(track.id)??null;
 if(!use){nativeTileArms.waiting=true;return skip('picture pending');}
 at=nativeTileArmsPhase('body',at);
 // This presentation's contribution: the tile's foreground cameras, a TRS record per rig, the material records, the roots.
 const k=out.tracks.length;out.tracks.push(track.id);out.generations.push(use.generation??-1);
 // The tile player's active camouflage this tick (12-08; the unit's recorded camo amount, as native-camo.js reads it for the main
 // view): the host marks the track's composed rows and draws its camo pass. Before, tile arms never showed camouflage.
 {let f=null;try{const rc=window.HaloPrototype?.nativeTileCamo===false?null:tileRecordedCamoAt(data.equipment,track,clock,order);f=rc?nativeCamoFactors(rc.amount):null;}catch{f=null;}out.camo?.push(Array.isArray(f)&&f[0]>0&&f[0]<=1&&f.every(Number.isFinite)?[f[0],f[1]]:null);}
 const pass=nativeTileArmsPassFor(slot);
 const world=nativeWorldProjection({horizontalFovRadians:fovH,viewport:{width:t.rect.width*dpr,height:t.rect.height*dpr}}),actualWorld={...world,near:worldCamera.near,far:worldCamera.far};
 nativeTileArmsCamera(pass.camera,worldCamera,nativeForegroundProjection(actualWorld));nativeTileArmsCamera(pass.unsquishedCamera,worldCamera,nativeForegroundProjection(actualWorld,{squished:false}));
 out.cameras.push(pass.camera,pass.unsquishedCamera);
 out.records.push(poseTrsRecord(fpT.bones.length,use.fp.id,use.fp.base,rigTransforms(fpT.root,fpT.bones,use.fp.trs),null,track.id));
 out.records.push(poseTrsRecord(gunT.bones.length,use.gun.id,use.gun.base,rigTransforms(gunT.root,gunT.bones,use.gun.trs),null,track.id));
 if(use.body&&actor.rig?.bones?.length===use.body.bones){
  // The FP body: the unit rig's transforms (the sim worker's array when it posed this draw) under the airborne rebase
  // (native-first-person-body.js: the pelvis re-aligned to the camera's yaw), through the chain rig of the body's proxies.
  const wpose=nativeViewWorkerPoses.get(actor.rig.bones[0]),trs=wpose?.transforms?.length===(actor.rig.bones.length+1)*TRS_STRIDE?wpose.transforms:rigTransforms(actor.rig.root,actor.rig.bones,use.body.trs);
  let parent=wpose?.rootParent??actor.rig.root.parent?.matrixWorld?.elements??null;
  if(actor.airborne){const S=nativeTileArmsScratch,compose=(q,m)=>m.compose(S.p.set(trs[q],trs[q+1],trs[q+2]),S.q.set(trs[q+3],trs[q+4],trs[q+5],trs[q+6]),S.s.set(trs[q+7],trs[q+8],trs[q+9]));
   const pelvis=compose(0,S.m);if(parent)pelvis.premultiply(S.m2.fromArray(parent));pelvis.multiply(compose(TRS_STRIDE,S.m2));
   firstPersonBodyRebase(pelvis,worldCamera.getWorldDirection(v()),S.rebase);if(parent)S.rebase.multiply(S.m2.fromArray(parent));parent=S.rebase.elements;}
  const bodyOffset=firstPersonBodyOffset(actor,clock);
  if(bodyOffset){const S=nativeTileArmsScratch;if(parent)S.m.fromArray(parent);else S.m.identity();const e=S.m.elements;e[12]+=bodyOffset[0];e[13]+=bodyOffset[1];e[14]+=bodyOffset[2];parent=Array.from(e);}
  out.records.push(poseTrsRecord(actor.rig.bones.length,use.body.id,use.body.base,trs,parent,track.id));
 }
 at=nativeTileArmsPhase('trs',at);
 nativeViewFp.refreshMaterials('track:'+track.id,use.materials);
 const subject=actor.rig?.root?.userData?.lightingSubject??null,weapon=data.actorWeapons?.[track.id];
 for(const root of use.roots)out.roots.push({root,subject,imports:root===gunT.root?actor.gun?.root?.userData?.nativeObjectImports??null:root.userData.nativeObjectImports??null,vitality:actor.rig?.root?.userData?.nativeShieldVitality,functionTagIndex:root===gunT.root?weapon?.weaponTagIndex:undefined});
 nativeTileArmsPhase('refresh',at);
 return use.draws;
}
// The picture: the player's first-person rigs captured with their roots at the identity (the rows' models and bind inverses are
// rig-local; the pose records place them), the rows tagged with the player's track and their placement rig, the materials in
// the track's id space, the lighting roots the player's own; written into the picture slot and pinned by the host under the track.
function nativeTileArmsCapturePicture(actor,t,fpT,gunT,lib,signature,worldCamera,slot,clock,order,fovH,dpr,uniformsOf,bodyOn,app,out){
 const track=actor.track,rec=nativeViewFp,st=nativeTileArms.stats.pictures;
 const skip=why=>{const k=nativeTileArms.stats.skipped;k[why]=(k[why]||0)+1;return null;};
 const savedFp=[fpT.root.position.clone(),fpT.root.quaternion.clone()],savedGun=[gunT.root.position.clone(),gunT.root.quaternion.clone()];
 fpT.root.position.set(0,0,0);fpT.root.quaternion.identity();gunT.root.position.set(0,0,0);gunT.root.quaternion.identity();
 let bodyRoot=null,bodySkeleton=null;
 if(bodyOn)try{const fb=firstPersonBody.update({scene,mapHash:window.HALO_MAP.sourceMapHash,rig:actor.rig,species:app?.model,regions:resolveRecordedAppearance(track,clock,order,armorCustomization).regions,airborne:!!actor.airborne,cameraForward:worldCamera.getWorldDirection(v()),visible:true});bodyRoot=fb.root;bodySkeleton=fb.rig?.bodyMeshes?.[0]?.skeleton??null;if(bodyRoot&&!bodySkeleton)bodyRoot=null;}catch(e){st.lastError='body: '+String(e?.message||e);bodyRoot=null;}
 const subject=actor.rig?.root?.userData?.lightingSubject??null,roots=[fpT.root,gunT.root,bodyRoot].filter(Boolean),savedSubjects=roots.map(r=>r.userData.lightingSubject);
 if(subject)for(const r of roots)r.userData.lightingSubject=subject;
 const pass=nativeTileArmsPassFor(slot);pass.roots.clear();pass.unsquishedRoots.clear();pass.bodyRoots.clear();
 pass.roots.add(fpT.root);pass.roots.add(gunT.root);if(bodyRoot){pass.roots.add(bodyRoot);pass.unsquishedRoots.add(bodyRoot);pass.bodyRoots.add(bodyRoot);}
 const world=nativeWorldProjection({horizontalFovRadians:fovH,viewport:{width:t.rect.width*dpr,height:t.rect.height*dpr}}),actualWorld={...world,near:worldCamera.near,far:worldCamera.far};
 nativeTileArmsCamera(pass.camera,worldCamera,nativeForegroundProjection(actualWorld));nativeTileArmsCamera(pass.unsquishedCamera,worldCamera,nativeForegroundProjection(actualWorld,{squished:false}));
 const fpId=rec.rigOf(fpT.skeleton),gunId=rec.rigOf(gunT.skeleton),bodyId=bodySkeleton?rec.rigOfChain(bodySkeleton,actor.rig.data.bones.map(b=>b.parent)):null;
 // The body rows are fixed placements: their proxies' bone matrices carry the world; the row only needs the body record this tick.
 rec.placementRoots=new Map([[fpT.root,fpId],[gunT.root,gunId]]);if(bodyRoot)rec.placementRoots.set(bodyRoot,{id:bodyId,fixed:true});
 rec.actorRoots=new Map(roots.map(r=>[r,track.id]));rec.materialSpace='track:'+track.id;rec.skipPoseRecords=true;
 const wasFp=fpT.root.visible,wasGun=gunT.root.visible;fpT.root.visible=true;gunT.root.visible=true;
 let draws=0,d=null,pic=null;
 try{
  if(rec.openPicture(worldCamera))draws=rec.captureFirstPerson(pass,worldCamera,uniformsOf,{begin:false,close:true});
  if(draws>0){
   pic={signature,state:'pending',failures:0,draws,host:null,
    fp:{id:fpId,base:rec.boneBases.get(fpT.skeleton)??0,trs:new Float32Array((fpT.bones.length+1)*TRS_STRIDE)},
    gun:{id:gunId,base:rec.boneBases.get(gunT.skeleton)??0,trs:new Float32Array((gunT.bones.length+1)*TRS_STRIDE)},
    body:bodyId!==null&&rec.boneBases.has(bodySkeleton)?{id:bodyId,base:rec.boneBases.get(bodySkeleton),bones:actor.rig.bones.length,trs:new Float32Array((actor.rig.bones.length+1)*TRS_STRIDE)}:null,
    materials:rec.sources.slice(0,rec.drawCount).map(s=>({material:s.material,uniforms:s.uniforms})),roots:[...rec.rootList],rootCount:rec.rootList.length};
   d=rec.write(out.buffer,FP_PICTURE_BYTES,FP_REGION_OFFSET);
  }
 }catch(e){st.lastError=String(e?.stack||e?.message||e).slice(0,300);pic=null;}
 finally{
  rec.skipPoseRecords=false;rec.placementRoots=null;rec.actorRoots=null;rec.materialSpace=null;
  fpT.root.visible=wasFp;gunT.root.visible=wasGun;roots.forEach((r,i)=>{r.userData.lightingSubject=savedSubjects[i];});
  fpT.root.position.copy(savedFp[0]);fpT.root.quaternion.copy(savedFp[1]);gunT.root.position.copy(savedGun[0]);gunT.root.quaternion.copy(savedGun[1]);
 }
 if(!pic)return draws>0?null:skip('no draws');
 if(!d){st.deferred++;return skip('picture write refused');}
 // The recorder's first packet resets the host store: no earlier picture survives it (none can precede the first write).
 if(d.reset)for(const [id] of nativeTileArms.pictures)if(id!==track.id)nativeTileArms.pictures.delete(id);
 // The picture's generation: the pose packets name it per track (host NativeRenderer: the replaced picture stays pinned for packets
 // still posing it until this one is ready here; 11-25 tile weapons vanished during playback at every re-capture).
 pic.generation=++nativeTileArms.generation;pic.player=String(track.playerId);
 d.picture=true;d.track=track.id;d.player=String(track.playerId);d.posesAuthoritative=false;d.generation=pic.generation;
 nativeTileArmsSkipLog.push({at:Math.round(performance.now()),clock,track:track.id,player:String(track.playerId),why:'capture',generation:pic.generation,signature});if(nativeTileArmsSkipLog.length>512)nativeTileArmsSkipLog.shift();
 nativeTileArms.pictureBusy=true;st.captured++;st.bytes=d.bytes;
 out.bridge('renderer-fp',d).then(r=>{pic.host=r;if(r?.error||r?.picture!==track.id){pic.state='failed';pic.failures++;st.failed++;st.lastError=r?.error??'picture not pinned';}else pic.state='ready';},e=>{pic.state='failed';pic.failures++;st.failed++;st.lastError=String(e?.message||e);}).finally(()=>{nativeTileArms.pictureBusy=false;nativeTileArmsWake();});
 return pic;
}
// The pose packet of the presentation (host-posed tile arms): written into a free pose slot (or the picture slot when geometries
// are pending and no picture is in flight) and sent as renderer-fp {rigPoses, tracks}; both pose slots in flight cost the tick.
// A presentation that left a tile without its arms (its picture pending or in flight, the pose slots busy) asks for another
// presentation when the host answers: paused, nothing else redraws, and a seek left the tiles weaponless until play (11-25).
function nativeTileArmsWake(){if(!nativeTileArms.waiting)return;nativeTileArms.waiting=false;nativeTileArms.stats.wakes=(nativeTileArms.stats.wakes||0)+1;const host=window.HaloHost||window.parent;try{host.dispatchEvent(new host.Event('halo-animated-ready'));}catch{}}
function nativeTileArmsSendPose(out,armsPlayers,armsDraws){
 const rec=nativeViewFp,st=nativeTileArms.stats,busy=nativeTileArms.poseBusy;let slotIndex=busy.findIndex(b=>!b),base,limit;
 // Nothing to compose only because of transient skips: keep the host's last tile arms (NATIVE_TILE_ARMS_TRANSIENT).
 if(!out.tracks.length&&nativeTileArms.transientSkips>0){st.emptyHeld=(st.emptyHeld||0)+1;nativeTileArms.waiting=true;nativeViewFpLast={why:'empty pose held',mode:'host-posed',transient:nativeTileArms.transientSkips};return;}
 if(rec.pendingGeometries.length&&!nativeTileArms.pictureBusy){slotIndex=-2;base=FP_REGION_OFFSET;limit=FP_PICTURE_BYTES;}
 else if(slotIndex<0){st.inFlightSkips++;nativeTileArms.waiting=true;nativeViewFpLast={why:'pose slots in flight',mode:'host-posed'};return;}
 else{base=FP_REGION_OFFSET+FP_PICTURE_BYTES+slotIndex*FP_POSE_SLOT_BYTES;limit=FP_POSE_SLOT_BYTES;}
 const writeAt=performance.now();const d=rec.writePose(out.buffer,limit,base,{cameras:out.cameras,records:out.records,roots:out.roots});nativeTileArmsPhase('write',writeAt);
 if(!d){nativeViewFpLast={why:'pose write refused',mode:'host-posed',tracks:out.tracks.length};return;}
 if(d.reset){nativeTileArms.pictures.clear();nativeTileArms.stalePictures.clear();}
 d.rigPoses=true;d.tracks=out.tracks;d.generations=out.generations;if(out.camo?.some(Boolean))d.camo=out.camo;d.posesAuthoritative=true;
 if(slotIndex>=0)busy[slotIndex]=true;else nativeTileArms.pictureBusy=true;
 const sentRow={at:Math.round(performance.now()),clock:data?.clock??null,tracks:[...out.tracks],composed:null,missing:null,rows:null};nativeTileArmsSentLog.push(sentRow);if(nativeTileArmsSentLog.length>1024)nativeTileArmsSentLog.shift();
 out.bridge('renderer-fp',d).then(r=>{nativeViewFpStatus=r;sentRow.composed=r?.composed??null;sentRow.missing=r?.missingPictures??null;sentRow.rows=r?.rows??null;},e=>{nativeViewFpStatus={error:String(e?.message||e)};}).finally(()=>{if(slotIndex>=0)busy[slotIndex]=false;else nativeTileArms.pictureBusy=false;window.slicePreview.nativeViewFpHost=nativeViewFpStatus;nativeTileArmsWake();});
 st.packets++;st.poseBytes=d.bytes;st.records=out.records.length;
 nativeViewFpLast={why:'sent',mode:'host-posed',tracks:out.tracks.length,players:armsPlayers,draws:armsDraws,records:out.records.length,bytes:d.bytes,cameras:d.cameras,slot:slotIndex};
}
// Multi-view tiles' shield meters, live (11-27, user: "make the tile HUD shield meter flash live"). A tile's HUD picture is one tile a
// presentation (the rotation: ~1-2 s old per tile in a big grid), so its shield meter, recent-damage band and shield-empty flash trailed
// the hits the cell showed. The tile HUD picture now leaves the shield widgets out (hud.omitShield during drawTile), and every
// presentation records each living tile player's shield widgets (hud.drawTileShield: the CHUD rules of hud.draw for that player) into
// one small HUD packet at the tail of the present slot's HUD region (renderer-present tileShield, store "tileShield", one layer range
// per player); the host draws each range in its player's cell after that cell's HUD picture. HaloPrototype.nativeTileShieldHud=false
// keeps the shield widgets in the rotated picture.
const nativeTileShield={tiles:[],recorders:new Map(),stats:{packets:0,layers:0,skipped:0,error:null,ms:0,players:[]}};
const nativeTileShieldLive=()=>window.HaloPrototype?.nativeTileShieldHud!==false&&window.HaloPrototype?.nativeTileHud!==false&&nativeViewPresentCombined()&&nativeOnlyMode();
function nativeTileShieldPacket(slot){
 const t0=performance.now(),st=nativeTileShield.stats;
 try{
  const buffer=(window.MCCDesktop??window.HaloHost?.MCCDesktop)?.sharedBuffer?.('native-view');if(!buffer||buffer.byteLength<HUD_REGION_OFFSET+HUD_REGION_BYTES)return null;
  if(!nativeViewHud)nativeViewHud=new NativeViewHud();
  let presentation=null;try{presentation=(window.HaloHost||window.parent)?.HaloPresentation??null;}catch{presentation=null;}
  // The player HUD's presentation rule (clean feed / player info off hides it): an empty packet then, so the host drops the old one.
  const shown=presentationLayerVisible({kind:'quads'},presentation),layers=[],players=[];
  for(const tile of shown?nativeTileShield.tiles:[]){
   let rec=nativeTileShield.recorders.get(tile.player);if(!rec){rec=new ChudRecorder();nativeTileShield.recorders.set(tile.player,rec);}rec.reset();
   hud.drawTileShield(rec,data,tile.track,tile.clock,tile.zoomed,tile.player);
   if(!rec.commands.length)continue;
   const layer={name:'tile-shield',order:10,kind:'quads',mode:'chud',recorder:rec,visible:true};
   // One record per player first: a layer whose commands make no vertices is left out by record(), which would shift the ranges.
   if(!nativeViewHud.record([layer],1,1).layers.length)continue;
   players.push({player:tile.player,start:layers.length,count:1});layers.push(layer);
  }
  const frame=nativeViewHud.record(layers,renderer.domElement.width,renderer.domElement.height);
  if(frame.layers.length!==layers.length){st.skipped++;st.error='layers '+frame.layers.length+' of '+layers.length;return null;}
  const descriptor=nativeViewHud.write(frame,buffer,HUD_REGION_OFFSET+slot*HUD_SLOT_BYTES+HUD_SLOT_BYTES-TILE_SHIELD_BYTES,TILE_SHIELD_BYTES);if(!descriptor){st.skipped++;return null;}
  descriptor.store='tileShield';descriptor.players=players;st.packets++;st.layers=layers.length;st.players=players.map(p=>p.player);st.bytes=descriptor.bytes;
  return descriptor;
 }catch(e){st.error=String(e?.stack||e).slice(0,300);return null;}
 finally{st.ms=+(performance.now()-t0).toFixed(3);}
}
function nativeTileViewList(clockValue){
 // Diagnostic (HaloPrototype.drawPhaseTimings): time per part of the tile view list into globalThis.__h3TileViewParts {part:[calls,ms,maxMs]}
 // (11-28: ~85 ms/s of the 3D frame thread on Sandtrap 16p, 11-26 profile: ~47% native motion catch-up, ~25% host-posed arms).
 const tvOn=window.HaloPrototype?.drawPhaseTimings===true,tvStart=tvOn?performance.now():0;let tvT=tvStart;const tv=k=>{if(!tvOn)return;const now=performance.now(),ms=now-tvT,p=globalThis.__h3TileViewParts??(globalThis.__h3TileViewParts={}),x=p[k]??(p[k]=[0,0,0]);x[0]++;x[1]+=ms;if(ms>x[2])x[2]=ms;tvT=now;};
 nativeTileShield.tiles.length=0;
 const layout=data?.multiViewNative;if(!nativeViewOnly||!layout?.main||!Array.isArray(layout.tiles)||window.HaloPrototype?.nativeTiles===false)return null;
 const dpr=Math.min(devicePixelRatio||1,2),px=r=>[Math.round(r.left*dpr),Math.round(r.top*dpr),Math.round(r.width*dpr),Math.round(r.height*dpr)];
 const views=[{rect:px(layout.main),view:Array.from(camera.matrixWorldInverse.elements),projection:Array.from(camera.projectionMatrix.elements),position:camera.position.toArray(),main:true,player:String(focus?.track?.playerId??'')}];
 const horizontal=nativeProfileHorizontalFov(data.firstPersonFovHorizontal??DEFAULT_HORIZONTAL_FOV_DEGREES),clock=embedded?data.clock:data.start+time*60,order=data.order??Infinity;
 // Per-tile exposure (native-tile-exposure.js): each cell is a render window with a camera state of its own, measured by the
 // host on the cell; until its seed is in, a tile draws with the main view's exposure. HaloPrototype.nativeTileExposure=false
 // keeps every tile on the main view's.
 const profile=localWorld?.scene?.lastProfile,mainExposure=profile?.exposure??null,mainAlternate=profile?.alternateExposure??null;
 const exposureContext=window.HaloPrototype?.nativeTileExposure===false?null:localWorld?.authoredPlayback?.tileExposureContext?.()??null;
 if(exposureContext&&!nativeTileExposure)nativeTileExposure=new NativeTileExposure();
 // The meters' rects travel in back-buffer pixels like the views' (the embed's own stage is not the window); the host divides by its size.
 const seekEpoch=data.pipeline?.epoch??null;
 // The arms pass: one first-person picture for every tile player this presentation.
 const armsOn=nativeTileArmsEnabled()&&!!nativeViewObjects?.viewInputs,armsStart=armsOn?performance.now():0,hostPosed=nativeTileArmsHostPosed();let armsBuffer=null,armsOpen=false,armsDraws=0,armsPlayers=0,armsOut=null;const armsTracks=[];
 const uniformsOf=m=>localWorld?.authoredPlayback?.objects?.entries?.get(m)?.uniforms??null;
 if(armsOn){nativeTileArms.stats.phases={};nativeTileArms.waiting=false;nativeTileArms.transientSkips=0;
  armsBuffer=(window.MCCDesktop??window.HaloHost?.MCCDesktop)?.sharedBuffer?.('native-view');
  if(armsBuffer&&armsBuffer.byteLength>=FP_REGION_OFFSET+FP_REGION_BYTES){
   if(!nativeViewFp){nativeViewFp=new NativeViewObjects({textureSource:nativeViewTextureSource,cubeIndex:nativeViewCubeIndex});nativeViewFp.workerPoseOf=()=>null;}
   nativeViewFp.viewInputs=nativeViewObjects.viewInputs;nativeViewFp.hostLighting=hostLightingRequested();nativeViewFp.lighting=localWorld?.authoredPlayback?.objects??null;nativeViewFp.firstPersonRoots=null;nativeViewFp.viewHiddenRoots=null;
   const bridge=(window.MCCDesktop??window.HaloHost?.MCCDesktop)?.native;
   if(hostPosed){armsOut={tracks:[],generations:[],camo:[],cameras:[camera],records:[],roots:[],buffer:armsBuffer,bridge};armsOpen=typeof bridge==='function';nativeTileArms.stats.mode='host-posed';}
   else{armsOpen=nativeViewFp.openPicture(camera);nativeTileArms.stats.mode='per-tick';}
  }else armsBuffer=null;
 }
 const commandLag=window.HaloPrototype?.firstPersonCommandLag===false?0:1;let slot=0;
 // The tile players' name labels (12-03: teammates' call signs were missing in the grid): one label packet per tile player, built
 // with the tile's own camera, for the page's per-player navpoint layer (app.js updateTileNavpoints). HaloPrototype.nativeTileNavpoints=false: none.
 const tileNavpoints=tileNavpointBuilder&&window.HaloPrototype?.nativeTileNavpoints!==false?{}:null;
 for(const t of layout.tiles){
  if(!t?.rect||!(t.rect.width>0)||!(t.rect.height>0))continue;
  const actor=actors.find(a=>a.track&&a.track.playerId===t.playerId);const sample=actor?.sample,aim=actor?.aim;
  if(!actor||!sample?.position||!aim)continue;
  const track=actor.track;if(tvOn)tvT=performance.now();
  let eyeHeight=0;try{eyeHeight=firstPersonEyeHeight(track,clock);}catch{eyeHeight=0.62;}
  const c=nativeTileCamera;c.aspect=t.rect.width/t.rect.height;
  // The tile player's zoom (animated-beta.js tileZoom): the main view's camera rule (setup-camera-pose).
  let fovH=horizontal;const z=t.zoom;
  if(z?.definition){try{const zs=(z.kind==='playback'?resolvePlaybackZoom:resolveNativeZoom)({...z,baseFovRadians:horizontal});fovH=Math.min(NATIVE_CAMERA.maximumHorizontalFov,zs.cameraFovRadians??zs.targetFovRadians);}catch{fovH=horizontal;}}
  try{c.fov=radiansToDegrees(nativeWorldProjection({horizontalFovRadians:fovH,viewport:{width:t.rect.width*dpr,height:t.rect.height*dpr}}).fovY);}catch{c.fov=camera.fov;} tv('eye-fov');
  // The main view's camera rules: the film player command facing one tick back (first_person_camera 17D7A0), the simulated
  // player position (nativePlayerPosition over the worker's mirror), the eye height, then the look-down shift.
  // A dead tile player: the main view's death camera (native dead-camera command over the recorded body root, observer
  // collision, the fall latch) instead of a first-person eye inside the corpse; the body stays visible in that cell.
  let tileDeath=null;const deathRecord=actor.dead?data.deaths?.[track.id]:null;
  if(deathRecord&&deathCamera)try{
   const deathNode0=actor.rig?.bones?.[0]&&!actor.bodyFallback&&!actor.corpsePending?actor.rig.bones[0].getWorldPosition(v()).toArray():null;
   const nativeDeath=nativeDeathCameraInputs(deathRecord);
   // orbitStartTick as the main view passes it (12-08): without it the tile's camera started its orbit on the plain delay, and
   // the orientation cache entry shared with the main view (track|death key) was cut back whenever the two disagreed.
   const deathSample={death:deathRecord,track,orbitStartTick:deathOrbitStartTick(track,deathRecord,actor.corpsePlan),bodyPosition:deathNode0??sample.position,killerPosition:deathRecord?.killerPosition??null,clock,
    ...deathObserverInputs(deathRecord,track,deathNode0??sample.position,sample.position),
    rayFraction:(origin,delta)=>{const direction=v(...delta),length=direction.length();if(!length)return null;raycaster.set(v(...origin),direction.divideScalar(length));raycaster.near=0;raycaster.far=length;const hit=raycaster.intersectObject(mapMesh)[0];return hit?hit.distance/length:null;}};
   tileDeath=nativeDeath.status==='native'?deathCamera.sample({...deathSample,collisionWorld:nativeDeath.world,origin:sample.position,fallLatch:nativeDeath.fallLatch}):deathCamera.sample(deathSample);
   if(!Array.isArray(tileDeath?.position)||!Array.isArray(tileDeath?.forward))tileDeath=null;
   // Diagnostics (slicePreview.nativeViewDiag.tileDeath): the inputs of this tile's death camera per presentation (11-23 audit: a dead tile's camera alternated between views).
   nativeTileDeathDiag.set(String(t.playerId),{status:nativeDeath.status,node0:!!deathNode0,corpsePending:!!actor.corpsePending,bodyFallback:!!actor.bodyFallback,body:deathSample.bodyPosition?.map?.(n=>+n.toFixed(2))??null,origin:sample.position?.map?.(n=>+n.toFixed(2))??null,latch:nativeDeath.fallLatch?1:0,position:tileDeath?.position?.map(n=>+n.toFixed(2))??null,source:tileDeath?.source??null,collision:tileDeath?.collisionSource??null});
  }catch(e){tileDeath=null;nativeTileDeathDiag.set(String(t.playerId),{error:String(e?.message||e)});} tv('death-camera');
  const commandView=!actor.dead&&!sample.vehicleSeat&&!actor.bodyFallback,facingFrame=commandView?nativeTileTimeline(track)?.frame(clock-commandLag,order)??null:null; tv('command-facing');
  const dir=v(...(commandView&&facingFrame?.direction?facingFrame.direction:aim)).normalize(),yaw=Math.atan2(dir.y,dir.x);
  let own=null;if(commandView){nativeTileArmsPass=true;try{own=nativePlayerPosition(track,clock,sample.position);}catch{own=null;}finally{nativeTileArmsPass=false;}} tv('native-motion');
  if(commandView){const m=window.slicePreview.nativePlayerMotion;nativeTileMotionLog.push({at:Math.round(performance.now()),clock,player:String(t.playerId),status:m?.trackId===track.id?m.status:'other',source:m?.source??null,blend:m?.blend??null,difference:m?.difference!=null?+m.difference.toFixed(3):null,airborne:m?.airborne??null,film:own==null,eye:+eyeHeight.toFixed(3)});if(nativeTileMotionLog.length>2048)nativeTileMotionLog.shift();} tv('motion-log');
  setFirstPersonBodyOffset(actor,clock,own,sample.position);c.position.set(...(own??sample.position));c.position.z+=eyeHeight;c.up.set(0,0,1);
  {const savedLookDown=firstPersonLookDownState;applyFirstPersonLookDown(actor,clock,dir,commandView&&!!actor.rig?.bones?.length&&actor.rig.root.visible,c);firstPersonLookDownState=savedLookDown;} tv('look-down');
  c.lookAt(c.position.x+dir.x,c.position.y+dir.y,c.position.z+dir.z);
  if(tileDeath){try{c.fov=radiansToDegrees(nativeWorldProjection({horizontalFovRadians:horizontal,viewport:{width:t.rect.width*dpr,height:t.rect.height*dpr}}).fovY);}catch{}
   c.position.fromArray(tileDeath.position);if(tileDeath.up)c.up.fromArray(tileDeath.up);else c.up.set(0,0,1);c.lookAt(c.position.x+tileDeath.forward[0],c.position.y+tileDeath.forward[1],c.position.z+tileDeath.forward[2]);}
  // A seated tile player: the main view's seat cameras (followingCameraState = c_following_camera through the observer at the
  // MCC vehicle FOV; a gun-slaved mounted camera), not an eye at the seat with no weapon. Third-person seats show the player's body.
  let tileSeatBody=false,tileCamera=tileDeath?'death':'eye';
  if(!tileDeath&&!actor.dead&&sample.vehicleSeat)try{tileCamera='seat-eye';
   const timeline=nativeTileTimeline(track),ff=timeline?.frame(clock-commandLag,order)??null;
   const facing=ff?.facing&&ff.direction?{yaw:ff.facing.yaw,pitch:ff.facing.pitch,forward:ff.direction,source:'film-player-command'}
    :{yaw:Math.atan2(dir.y,dir.x),pitch:Math.asin(Math.max(-1,Math.min(1,dir.z))),forward:dir.toArray(),source:'film-replicated-aim'};
   const following=followingCameraState(actor,clock,facing,timeline,commandLag),mounted=sample.vehicleSeat.camera;
   tileCamera='seat-eye:'+(following?following.status+(following.reason?' '+following.reason:''):'no following');
   if(following?.status==='native'){tileCamera='following';
    c.position.fromArray(following.position);c.up.fromArray(following.up);c.lookAt(c.position.x+following.forward[0],c.position.y+following.forward[1],c.position.z+following.forward[2]);
    c.fov=radiansToDegrees(nativeWorldProjection({horizontalFovRadians:(window.HaloHost||window.parent).HaloVehicleCamera.vehicleFov(data.vehicleFovHorizontal),viewport:{width:t.rect.width*dpr,height:t.rect.height*dpr}}).fovY);
    tileSeatBody=true;
   }else if(mounted&&/FirstPersonCameraSlavedToGun/.test(sample.vehicleSeat.flags)){tileCamera='mounted';
    c.position.fromArray(mounted.position);c.up.fromArray(mounted.orientation.up);
    if(mounted.thirdPerson){
     const anchor=v(...mounted.anchor),delta=c.position.clone().sub(anchor),distance=delta.length();
     if(distance>.025){raycaster.set(anchor,delta.divideScalar(distance));raycaster.near=0;raycaster.far=distance;const hit=raycaster.intersectObject(mapMesh)[0];if(hit)c.position.copy(anchor).addScaledVector(delta,Math.max(.025,hit.distance-.025));}
     tileSeatBody=true;
    }
    c.lookAt(c.position.x+mounted.orientation.forward[0],c.position.y+mounted.orientation.forward[1],c.position.z+mounted.orientation.forward[2]);
   }
  }catch(e){tileCamera='seat-error';nativeTileArms.stats.seatError=String(e?.message||e).slice(0,200);} tv('seat-camera');
  // A tile player who carries a detached turret (12-08): the main view's support weapon camera (third person, the body stays
  // visible). Before, the tile kept the first-person eye with no arms and no body.
  if(!tileDeath&&!actor.dead&&!sample.vehicleSeat&&!actor.bodyFallback)try{
   const weaponId=data.actorWeapons?.[track.id]?.id,profile=weaponId?firstPersonBundle(weaponId,track,clock,order)?.profile:null;
   if(profile?.presentation==='carried-turret'){
    const cameraMarker=actor.rigVariant==='spartan'?profile.supportCamera?.marker:null;
    const carried=supportWeaponCamera(profile,own??sample.position,dir.toArray(),cameraMarker&&actor.rig&&marker(actor.rig,cameraMarker)?markerWorld(actor.rig,cameraMarker).toArray():null,(anchor,offset)=>{
     const direction=v(...offset),length=direction.length();if(!length)return null;raycaster.set(v(...anchor),direction.divideScalar(length));raycaster.near=0;raycaster.far=length;const hit=raycaster.intersectObject(mapMesh)[0];return hit?hit.distance/length:null;});
    if(carried){tileCamera='carried';tileSeatBody=true;
     c.position.fromArray(carried.position);c.up.fromArray(carried.up);c.lookAt(c.position.x+carried.forward[0],c.position.y+carried.forward[1],c.position.z+carried.forward[2]);
     c.fov=radiansToDegrees(nativeWorldProjection({horizontalFovRadians:horizontal,viewport:{width:t.rect.width*dpr,height:t.rect.height*dpr}}).fovY);}
   }
  }catch(e){tileCamera='carried-error';nativeTileArms.stats.carriedError=String(e?.message||e).slice(0,200);}
  // Diagnostics (slicePreview.nativeViewDiag.tileArms.cameras): each tile's camera rule this presentation.
  (nativeTileArms.stats.cameras??={})[String(t.playerId)]={track:track.id,camera:tileCamera,dead:!!actor.dead,seat:sample.vehicleSeat?.label??null,position:c.position.toArray().map(n=>+n.toFixed(2))}; tv('camera-diag');
  c.updateMatrixWorld(true);c.matrixWorldInverse.copy(c.matrixWorld).invert();c.updateProjectionMatrix();
  if(tileNavpoints){const key=String(t.playerId);let signs=tileNavpointYawSigns.get(key);if(!signs)tileNavpointYawSigns.set(key,signs=new Map());
   try{const f=tileNavpointBuilder(actor,c,{view:'first',viewerDead:!!actor.dead,yawSigns:signs,tile:true});if(f){f.size=[t.rect.width,t.rect.height];tileNavpoints[key]=f;}}catch(e){nativeTileArms.stats.navpointError=String(e?.message||e).slice(0,200);}} tv('navpoints');
  if(armsOpen){const orient=q().setFromEuler(new T.Euler(0,-Math.asin(dir.z),yaw,'ZYX'));try{const n=withTileArmsShield(actor,clock,()=>hostPosed?nativeTileArmsHostPose(actor,t,c,orient,slot,clock,fovH,dpr,uniformsOf,armsOut):nativeTileArmsCapture(actor,t,c,orient,slot,clock,fovH,dpr,uniformsOf));if(n>0){armsDraws+=n;armsPlayers++;armsTracks.push(track.id);}}catch(e){nativeTileArms.transientSkips++;nativeTileArms.stats.lastError=String(e?.stack||e?.message||e).slice(0,300);}} tv('arms');
  slot++;
  const rect=px(t.rect);let exposure=mainExposure,alternate=mainAlternate;
  // The tile's own area screen effects (its eye, forward and first-person owner; a dead tile watches its death camera): their stops
  // drive its exposure and their terms its composite, so a bubble shield's tint at one player's eye stays in that player's cell.
  let tileScreen=null;if(exposureContext?.screen){try{const ef=cameraEyeForward(c);tileScreen=exposureContext.screen(ef.eye,ef.forward,tileDeath?null:track.id);}catch(e){nativeTileExposure.stats.screenError=String(e?.message||e);}}
  const tileContext=tileScreen?{...exposureContext,inputs:{...exposureContext.inputs,additionalStops:tileScreen.additionalStops}}:exposureContext;
  if(exposureContext){try{const ex=nativeTileExposure.update(String(t.playerId),{position:[c.position.x,c.position.y,c.position.z],clock:clockValue,seekEpoch,rect,rendered:exposure,awaitSteady:nativeTileAwaitsSteady()},tileContext,sequence=>nativeViewMeterResults.get(sequence),nativeViewMeterPending);if(ex.exposure!==null){exposure=ex.exposure;alternate=ex.alternateExposure;}}catch(e){nativeTileExposure.stats.error=String(e?.message||e);}} tv('exposure');
  const entry={rect,view:Array.from(c.matrixWorldInverse.elements),projection:Array.from(c.projectionMatrix.elements),position:c.position.toArray(),main:false,player:String(t.playerId),track:track.id,hideActors:tileDeath||tileSeatBody?[]:[track.id]};
  if(exposure!==null&&exposure!==undefined)entry.exposure=exposure;if(alternate!==null&&alternate!==undefined)entry.alternate=alternate;
  if(tileScreen)entry.composite=tileScreen.composite;
  // The tile's own patchy fog (local-scene.js patchyFogTilePlan: per-camera pass state, this tile camera), drawn by the host's
  // fog pass in the tile's viewport.
  try{const fog=localWorld?.scene?.patchyFogTilePlan?.(String(track.id),c);if(fog)entry.patchyFog=fog;}catch(e){nativeTileArms.stats.fogError=String(e?.message||e).slice(0,200);} tv('patchy-fog');
  // The tile's own lens flares (local-scene.js lensFlareTilePlan: per-tile occlusion state, this tile's pixel size and exposure).
  try{const flares=localWorld?.scene?.lensFlareTilePlan?.(String(track.id),c,rect[2],rect[3],exposure,alternate);if(flares)entry.lensFlares=flares;}catch(e){nativeTileArms.stats.flareError=String(e?.message||e).slice(0,200);}
  // The tile player's damage / shield screen flash (render_screen_flashes: every native perspective, the death camera included).
  try{const flash=nativeTileScreenFlash(track,clock,order);if(flash)entry.flash=flash;}catch(e){nativeTileFlashStats.error=String(e?.message||e).slice(0,200);} tv('flash');
  // The live shield widgets (nativeTileShieldPacket): a living tile player's; zoomed = the CHUD state "zoomed" (hides the meter), the scope rule of hud.draw.
  if(!actor.dead&&nativeTileShieldLive())nativeTileShield.tiles.push({player:String(t.playerId),track,clock,zoomed:Number.isInteger(z?.level)&&z.level>=0&&z.level<(z.definition?.levels??0)});
  views.push(entry);
 }
 if(armsOpen&&hostPosed){
  try{nativeTileArmsSendPose(armsOut,armsPlayers,armsDraws);}catch(e){nativeTileArms.stats.lastError='pose: '+String(e?.stack||e?.message||e).slice(0,300);}
  const ms=performance.now()-armsStart,st=nativeTileArms.stats;st.ms=ms;st.emaMs=st.emaMs==null?ms:st.emaMs+(ms-st.emaMs)*.1;st.players=armsPlayers;st.draws=armsDraws;
  let ready=0,pending=0;for(const p of nativeTileArms.pictures.values()){if(p.state==='ready')ready++;else if(p.state==='pending')pending++;}st.pictures.ready=ready;st.pictures.pending=pending;
 }else if(armsOpen){
  nativeViewFp.close();nativeViewFp.actorRoots=null;
  // One packet a presentation, every player's rigs, into a free FP slot; none free (both in flight) costs this tick's arms (counted).
  const busy=nativeTileArms.slotBusy;let slotIndex=busy.findIndex(b=>!b);
  if(slotIndex<0)nativeTileArms.stats.inFlightSkips++;
  else{const writeAt=performance.now();let d=nativeViewFp.write(armsBuffer,FP_SLOT_BYTES,FP_REGION_OFFSET+slotIndex*FP_SLOT_BYTES),whole=false;nativeTileArmsPhase('write',writeAt);
   if(!d&&busy.every(b=>!b)){d=nativeViewFp.write(armsBuffer,FP_REGION_BYTES,FP_REGION_OFFSET);whole=!!d;}
   if(d){d.posesAuthoritative=false;d.tracks=armsTracks;const bridge=(window.MCCDesktop??window.HaloHost?.MCCDesktop)?.native;
    if(typeof bridge==='function'){const taken=whole?[0,1]:[slotIndex];for(const i of taken)busy[i]=true;if(whole)nativeTileArms.stats.wholeRegion++;
     bridge('renderer-fp',d).then(r=>{nativeViewFpStatus=r;},e=>{nativeViewFpStatus={error:String(e?.message||e)};}).finally(()=>{for(const i of taken)busy[i]=false;window.slicePreview.nativeViewFpHost=nativeViewFpStatus;});nativeTileArms.stats.packets++;}
    nativeViewFpLast={why:'sent',mode:'per-tick',draws:armsDraws,players:armsPlayers,bytes:d.bytes,cameras:d.cameras,slot:whole?'whole':slotIndex};}
   else nativeViewFpLast={why:'write refused',mode:'per-tick',draws:armsDraws};}
  const ms=performance.now()-armsStart,st=nativeTileArms.stats;st.ms=ms;st.emaMs=st.emaMs==null?ms:st.emaMs+(ms-st.emaMs)*.1;st.players=armsPlayers;st.draws=armsDraws;
 }
 if(window.slicePreview.state)window.slicePreview.state.tileNavpoints=tileNavpoints;
 // The labelled players' head points (camera independent: the same in every tile's frame), sent with this picture's objects.
 nativeTileAnchorPoints=null;
 if(tileNavpoints&&window.HaloPrototype?.nativeTileNavpointFollow!==false){const seen=new Set(),flat=[];
  for(const f of Object.values(tileNavpoints))for(const e of f.entries||[])if(Number.isInteger(e.slot)&&e.slot>=0&&!seen.has(e.slot)&&Array.isArray(e.world)&&e.world.length===3&&e.world.every(Number.isFinite)){seen.add(e.slot);flat.push(e.slot+1,e.world[0],e.world[1],e.world[2]);}
  if(flat.length)nativeTileAnchorPoints=flat;}
 if(tvOn){tvT=tvStart;tv('total');}
 return views;
}
// The orbit camera sequence the three camera was last set from (packet orbitCamera.cameraSeq, app.js streamOrbitCamera); null when
// the camera is not the orbit camera. It rides the frame message: the host keeps a newer streamed orbit camera over this one.
let nativeViewOrbitSeq=null;
// renderer-enable: the host starts loading its scene (NativeRenderer.LoadScene, a background task; the same directory again
// returns the same load). Sent at startup (11-27, `early`), not first at the first presentation: that presentation is the
// exposure seed's, whose meter waited ~3.3 s for the host scene to load (Guardian, 3 runs). An early request that fails (a map
// still being prepared) is forgotten, so the presentation path asks again as before. HaloPrototype.nativeViewEarlyEnable=false
// keeps the presentation-only request.
// Any refused request is forgotten, not only the early one (11-27: a film whose map was still converting drew fallback frames,
// their request got "Local scene is not ready", and the host never loaded the scene; the exposure seed then waited forever on
// a host meter that no scene could answer -> black view). Retries are spaced 1 s apart; the host keeps the queued meter
// requests until its scene loads.
let nativeViewEnableRetryAt=0;
function nativeViewEnableScene(bridge,{early=false}={}){
 if(nativeViewScene!==null||typeof bridge!=='function'||performance.now()<nativeViewEnableRetryAt)return;
 const hash=mapData?.sourceMapHash;
 nativeViewScene=hash??false;window.slicePreview.nativeViewEnable={hash:hash??null,early,mapKeys:Object.keys(mapData||{}).slice(0,40),pending:!!hash,requestedAt:performance.now()};
 if(hash)bridge('renderer-enable',{hash}).then(r=>{window.slicePreview.nativeViewEnable={hash,early,reply:r,repliedAt:performance.now()};},e=>{window.slicePreview.nativeViewEnable={hash,early,error:String(e?.message||e)};if(nativeViewScene===hash){nativeViewScene=null;nativeViewEnableRetryAt=performance.now()+1000;setTimeout(()=>{if(mapData?.sourceMapHash===hash)nativeViewEnableScene(bridge);},1000);}});
}
// No map yet (its scene is still being prepared or read): the host has none to draw the players on, and the page shows its basic map
// until this frame has a whole picture. Such a draw is not presented and does not count as a picture the page may hold (12-15).
// A tile's exposure seed is metered on the main view's hidden seed frame too (the host leaves the short effects out of it, NativeRenderer
// steadyDraw), from its second pass on: the first is drawn at neutral stops. True while such a frame is still to come.
let nativeViewProvisionalDraw=false;
function nativeTileAwaitsSteady(){
 const seed=localWorld?.authoredPlayback?.exposurePreparation;if(!seed||seed.state!=='preparing'||window.HaloPrototype?.steadySeed===false)return false;
 return !(nativeViewProvisionalDraw&&seed.timings?.seedPasses?.length>=1);
}
const nativeViewAwaitsMap=()=>nativeOnlyMode()&&!!localWorld&&!localWorld.scene;
function nativeViewFrame(clockValue,{provisional=false}={}){
 // The main view's mode, not whatever the last draw left: a provisional (exposure seed) frame fires between draws, and one sent
 // after a tile draw (nativeViewOnly false) went without the grid's views, the host drawing one full-window view under the grid
 // frames for 200-300 ms on every player switch (11-24).
 if(!tileDraw){nativeViewOnly=nativeOnlyMode();viewEffects.host=nativeViewOnly&&window.HaloPrototype?.viewEffects!==false;}
 const bridge=(window.MCCDesktop??window.HaloHost?.MCCDesktop)?.native;if(typeof bridge!=='function')return;
 nativeViewEnableScene(bridge);
 if(nativeViewAwaitsMap()){nativeViewHudDescriptor=null;nativeViewPresentSlot=-1;return;}
 // One frame message in flight at a time; a draw that arrives meanwhile is kept as the latest and sent when the reply lands,
 // so the host always ends on the last presented camera and frame state (a dropped last draw would leave it a frame behind).
 const {post,grading}=nativeViewPost();
 // The tile views first: their meter requests (per-tile exposure) ride in this message. The grid closing releases the host's
 // tile pictures (FP stores, pinned FP and HUD frames) and the tile exposure states; the FP recorder starts over next time.
 // The object packet first: its pose records read the rigs as the presented draw left them. The tile arms pass below re-poses the
 // shared first-person rigs (bundle.fp / fpGun) for each tile player, and a packet written after it carried the last tile's pose and
 // placement for the main view's weapon (run 85: poseSelfCheck 11 m while the grid was open; the weapon flickering between players).
 // The packet's lighting clock is this presentation's (nativeViewLast is still the previous one here: a paused seek left the
 // host lighting the tick before the seek, 11-29 shadow history).
 nativeViewPacketClock=clockValue;
 let objectsDescriptor=null;if(!provisional)try{objectsDescriptor=nativeViewObjectsFrame(bridge)??null;}catch(error){window.slicePreview.nativeViewObjectsHost={error:String(error?.message||error)};}
 nativeViewProvisionalDraw=provisional;let views=null;try{views=nativeTileViewList(clockValue);}finally{nativeViewProvisionalDraw=false;}
 const tilesActive=!!(views&&views.length>1);
 placedEffects?.setViews(tilesActive?views.map(v=>lodView(v.position,v.projection)):null,clockValue);
 // A lone presentation without tile views (a frame composed without the grid layout, an exposure seed between draws) is not the
 // grid closing: releasing on it dropped every tile picture, and the weapons came back one capture round trip at a time with no
 // stale picture to pose (11-25 "flickers all the other players' weapons"). The tiles are released only after
 // NATIVE_TILES_RELEASE_MS without views; the host draws no tile views meanwhile, and a grid that comes back keeps its pictures.
 if(tilesActive)nativeTilesInactiveSince=null;
 else if(nativeTilesActive){const now=performance.now();nativeTilesInactiveSince??=now;if(now-nativeTilesInactiveSince<NATIVE_TILES_RELEASE_MS)nativeTileArms.stats.releaseHeld=(nativeTileArms.stats.releaseHeld||0)+1;else{nativeTilesInactiveSince=null;nativeTilesActive=false;
 nativeTileExposure?.clear();nativeViewFp=null;nativeViewFpCleared.clear();nativeTileArms.pictures.clear();nativeTileArms.stalePictures.clear();nativeTileArms.pictureBusy=false;nativeTileArms.poseBusy.fill(false);try{bridge('renderer-fp',{release:true}).then(r=>{nativeViewFpStatus=r;},()=>{});}catch{}}}
 if(tilesActive)nativeTilesActive=true;
 const message={view:Array.from(camera.matrixWorldInverse.elements),projection:Array.from(camera.projectionMatrix.elements),position:camera.position.toArray(),clock:clockValue,exposure:localWorld?.scene?.exposure??localWorld?.exposure??1,post,grading,meters:nativeViewMeterPending,nativeOnly:nativeViewOnly,provisional,hide:provisional&&window.HaloPrototype?.hiddenProvisional!==false,steady:provisional&&window.HaloPrototype?.steadySeed!==false,hold:provisional||tileDraw?0:Math.round(localWorld?.authoredPlayback?.presentationHoldMs?.()??0),cameraSeq:tileDraw?null:nativeViewOrbitSeq};nativeViewMeterPending=[];
 if(views){message.views=views;if(data?.multiViewNative?.layout!=null)message.viewsLayout=data.multiViewNative.layout;if(nativeTileAnchorPoints)message.anchorPoints=nativeTileAnchorPoints;}
 // Diagnostics (slicePreview.nativeViewNoViews): presentations sent without tile views while the grid's layout was set (the host then draws one full-window view).
 if(!views&&data?.multiViewNative){const log=window.slicePreview.nativeViewNoViews??=[];log.push({at:Math.round(performance.now()),clock:clockValue,provisional,nativeOnly:nativeViewOnly,tileDraw,main:!!data.multiViewNative.main,tiles:data.multiViewNative.tiles?.length??null});if(log.length>32)log.shift();}
 window.slicePreview.nativeViewLast=message;
 window.slicePreview.nativeViewDiag={clock:clockValue,present:nativeViewPresentStats,shape:nativeViewShape,fpWhy:fpVisibilityWhy,fp:nativeViewFpLast,fpHost:nativeViewFpStatus,bodies:nativeViewBodyDiag,tileExposure:nativeTileExposure?.snapshot()??null,tileHud:nativeViewTileHudStatus,tileArms:nativeTileArms.stats,tileShield:nativeTileShield.stats,tileDeath:nativeTileDeathDiag.size?Object.fromEntries(nativeTileDeathDiag):null,views:message.views?.length??0,profileExposure:post?.exposure??null,sceneExposure:message.exposure,reflections:localWorld?.scene?.reflectionStatus??null,simpleLights:localWorld?.scene?.simpleLights?.count??0,dynamicLights:{inputs:nativeViewDynamicInputs,status:localWorld?.authoredPlayback?.status?.dynamicLights??null,queries:!!localWorld?.authoredPlayback?.objects?.queries,objects:!!localWorld?.authoredPlayback?.objects,list:localWorld?.scene?.simpleLights?.status??null},hostShadows:localWorld?.authoredPlayback?.objects?.status?.hostShadows??null,shadowStats:nativeViewObjects?.stats?.shadowInputs??null,drawSequence,sent:(window.slicePreview.nativeViewDiag?.sent||0)};
 // The object packet went every presented draw above (its own in-flight gate), before the camera message's coalescing below.
 const combined=nativeViewPresentCombined();message.slot=-1;if(combined&&nativeViewPresentSlot>=0){message.objects=objectsDescriptor;message.hud=provisional?null:nativeViewHudDescriptor;message.slot=nativeViewPresentSlot;if(objectsDescriptor)nativeViewObjectsClock=clockValue;}nativeViewHudDescriptor=null;nativeViewPresentSlot=-1;
 if(message.slot>=0&&!provisional&&views&&views.length>1&&nativeTileShieldLive()){const d=nativeTileShieldPacket(message.slot);if(d)message.tileShield=d;}
 // A coalesced message keeps every meter request of the one it replaces (a dropped request left the browser waiting forever).
 // Whole pictures (11-30 "vehicles jitter back and forth" in the grid): with every slot in flight this presentation has no object
 // packet, and its cameras alone would reach the host over the objects of an earlier tick. A camera placed from a moving object
 // (a tile or main view riding a vehicle: seat, following and mounted cameras) then ran a tick or more ahead of that object until
 // the next packet landed, and fell back in step with it: the vehicle shook along its path. Such a presentation is held, not
 // sent in part: the next draw presents whole once a slot is free (stopped transport: one more application, as for the flares).
 // Cameras of the tick the host already holds (orbit drag while paused, exposure seeds) still go alone.
 // HaloPrototype.nativeViewWholePictures=false sends the camera-only message as before.
 if(nativeViewInFlight>=nativeViewSlotLimit()&&combined&&!provisional&&!message.objects&&nativeViewObjectsClock!==null&&clockValue!==nativeViewObjectsClock&&window.HaloPrototype?.nativeViewWholePictures!==false){
  nativeViewMeterPending=[...message.meters,...nativeViewMeterPending];nativeViewOwed=true;nativeViewPresentStats.held=(nativeViewPresentStats.held||0)+1;return;}
 // An exposure seed's picture (provisional) is never merged with a presented frame (12-17): the meter request of the seed rode
 // on to the frame that replaced it while it waited, the host measured that frame at the carried exposure instead of the seed's
 // own picture, and the seed settled on the wrong brightness (Assembly, first person entered while stopped: meter -3.34 in place
 // of -5.18, exposure 0.74 in place of 1.95; which one a view got depended on how the draws after it fell). The waiting
 // messages are a short list kept in order: a presented frame replaces only the presented frame waiting last, a seed's picture
 // always goes by itself. HaloPrototype.nativeViewSeedQueue=false merges as before.
 if(nativeViewInFlight>=nativeViewSlotLimit()){
  if(window.HaloPrototype?.nativeViewSeedQueue===false){if(nativeViewPending?.meters?.length)message.meters=[...nativeViewPending.meters,...message.meters];nativeViewPending=message;return;}
  const queue=nativeViewQueue,last=queue[queue.length-1];
  if(!provisional&&last&&!last.provisional){if(last.meters?.length)message.meters=[...last.meters,...message.meters];queue[queue.length-1]=message;}else queue.push(message);
  while(queue.length>8){const dropped=queue.shift();if(dropped.meters?.length)queue[0].meters=[...dropped.meters,...queue[0].meters];}
  nativeViewPresentStats.queued=(nativeViewPresentStats.queued||0)+1;nativeViewPresentStats.queueMax=Math.max(nativeViewPresentStats.queueMax||0,queue.length);return;}
 const send=m=>{nativeViewInFlight++;if(m.objects)nativeViewOwed=false;if(m.slot>=0)nativeViewSlotBusy[m.slot]=true;window.slicePreview.nativeViewDiag.sent++;const sentAt=performance.now();bridge(combined?'renderer-present':'renderer-frame',m).then(r=>{const ms=performance.now()-sentAt,ps=nativeViewPresentStats;ps.last=+ms.toFixed(2);ps.max=Math.max(ps.max,ms);ps.sum+=ms;ps.count++;const reply=combined?r?.frame:r;let flaresChanged=false;if(reply?.lensFlares)flaresChanged=localWorld?.scene?.lensFlares?.hostOcclusion?.(reply.lensFlares)===true;if(reply?.tileLensFlares)flaresChanged=localWorld?.scene?.lensFlareTileResults?.(reply.tileLensFlares)===true||flaresChanged;if(flaresChanged)nativeViewRepresentForFlares();nativeViewStatus=reply;nativeViewTakeMeterResults(reply);if(combined){if(m.objects)nativeViewObjectsReply(r?.objects);if(m.hud)nativeViewHudReply(r?.hud);nativeViewHudForget(r?.tileShield);}for(const g of m.grading)nativeViewGradingKeys[g.slot]=g.key;},e=>{nativeViewStatus={error:String(e?.message||e)};if(combined){if(m.objects)nativeViewObjectsReply(nativeViewStatus);if(m.hud)nativeViewHudReply(nativeViewStatus);}}).finally(()=>{nativeViewInFlight--;if(m.slot>=0)nativeViewSlotBusy[m.slot]=false;window.slicePreview.nativeView=nativeViewStatus;if(nativeViewPending&&nativeViewInFlight<nativeViewSlotLimit()){const next=nativeViewPending;nativeViewPending=null;send(next);}else if(nativeViewQueue.length&&nativeViewInFlight<nativeViewSlotLimit())send(nativeViewQueue.shift());else if(nativeViewOwed&&nativeViewInFlight<nativeViewSlotLimit())nativeViewRepresentForFlares();});};
 send(message);
 window.slicePreview.nativeView=nativeViewStatus;
}const tileDrawRecords=[],tileGateKeys={scene:null,keys:new Set()};
// Stage 4 item 1 (docs/threading-plan.md): any draw of the tick already presented (a tile, or the main view after a camera-only change) reuses the presented
// draw's posed world and view-independent effect updates (tileReuse); presentedTick identifies
// that draw (worldTick, slice/world-tick.js, decides from the packet's world-side inputs and the async invalidations), sharedUpdates keeps the results the per-view part reads. HaloPrototype.tickReuse=false draws every view in full; HaloPrototype.tileReuse=false
// draws every tile in full.
let tileReuse=false,presentedBeanFun=null,presentedTick=null,sharedUpdates=null;const worldTick=new WorldTickState();let worldTickScene=null;function worldTickContext(strict){return {scene:localWorld?.scene??null,detailed:data?.playerModels!==false,strict,inspection:$('clip').value!=='recorded',environment:{ready:replayOverlays?.environment?.ready===true,models:replayOverlays?.environment?.models?.ready===true,collisionRevision:replayOverlays?.environment?.models?.collisionRevision??null,rangeKey:mapMesh?.userData?.environmentRangeKey??null}};}
let deathCamera=null,deathCameraState=null,deathCameraWorld=null;
let bipedCamera=null,firstPersonEyeState=null,firstPersonLookDownState=null;
// Native dead-camera inputs (default on; HaloPrototype.nativeDeathCamera=false keeps the legacy
// render-mesh ray): observer collision against the map collision surfaces the impact scene loaded,
// and the fall latch. A latch on the death tick freezes at the observer camera of the previous
// update, the first-person eye (recorded origin + native eye height) one tick before death.
// Fault-isolated: any failure returns the reason and the caller keeps the legacy camera.
// The observer's collision world: the map collision (structure + instanced geometry, collision-surfaces.bin) plus the placed
// environment objects' render triangles (crates, scenery, machines: the native observer line tests take objects 0x2985 too;
// native-observer-collision.js header). The viewer has no object collision models, so the render meshes stand in, one-sided,
// in world space. Rebuilt when the map collision or the environment's collision revision changes (an object moved or went).
// 11-23 audit B1: without them the dead camera near a crate alternated between a grazing structure hit and a miss each tick.
const OBSERVER_OBJECT_SOURCE=255;// the collision arrays are Uint8: a source value no map triangle uses
// 11-24: the map hierarchy is built once per map collision and each object model's once per geometry (in model space); a moved,
// added or removed object only rebuilds the instance list (native-observer-collision.js createLayeredObserverWorld). The merged
// world was rebuilt on every collisionRevision, i.e. whenever any placed object moved: per presentation in the multi-view grid.
const observerGeometryWorlds=new WeakMap();
function observerGeometryWorld(geometry){
 let world=observerGeometryWorlds.get(geometry);if(world!==undefined)return world;
 const pos=geometry.attributes.position,idx=geometry.index.array,count=Math.floor(idx.length/3);world=null;
 if(count>0&&pos.count>0){
  const positions=new Float32Array(pos.count*3);for(let i=0;i<pos.count;i++){positions[i*3]=pos.getX(i);positions[i*3+1]=pos.getY(i);positions[i*3+2]=pos.getZ(i);}
  const indices=new Uint32Array(count*3);for(let i=0;i<count*3;i++)indices[i]=idx[i];
  world=createObserverCollisionWorld({positions,indices,flags:new Uint8Array(count),sources:new Uint8Array(count).fill(OBSERVER_OBJECT_SOURCE)});
 }
 observerGeometryWorlds.set(geometry,world);return world;
}
function observerObjectInstances(models){
 const out=[];if(!models?.ready||!models.group)return out;
 models.group.updateMatrixWorld(true);const corner=new T.Vector3(),inverse=new T.Matrix4();
 models.group.traverseVisible(mesh=>{
  if(!mesh.isMesh||mesh.userData.editorMarker||!mesh.geometry?.index||!mesh.geometry.attributes?.position)return;
  const world=observerGeometryWorld(mesh.geometry);if(!world)return;
  const lb=world.localBounds,box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
  for(let i=0;i<8;i++){corner.set(lb[i&1?3:0],lb[i&2?4:1],lb[i&4?5:2]).applyMatrix4(mesh.matrixWorld);for(let a=0;a<3;a++){const x=corner.getComponent(a);if(x<box[a])box[a]=x;if(x>box[a+3])box[a+3]=x;}}
  // A little slack: the merged world held float32 world-space vertices.
  const pad=1e-3;for(let a=0;a<3;a++){box[a]-=pad;box[a+3]+=pad;}
  out.push({world,inverse:Float64Array.from(inverse.copy(mesh.matrixWorld).invert().elements),box});
 });
 return out;
}
function ensureObserverWorld(collision){
 const models=replayOverlays?.environment?.models,revision=models?.ready?(models.collisionRevision??0):-1;
 if(deathCameraWorld?.collision===collision&&deathCameraWorld.revision===revision)return deathCameraWorld.world;
 const start=performance.now(),base=deathCameraWorld?.collision===collision?deathCameraWorld.base:createObserverCollisionWorld(collision);
 const instances=observerObjectInstances(models),world=instances.length?createLayeredObserverWorld(base,instances,OBSERVER_OBJECT_SOURCE):base;
 deathCameraWorld={collision,revision,base,world,objectTriangles:world.triangleCount-base.triangleCount,builds:(deathCameraWorld?.builds??0)+1};deathCameraWorld.buildMs=performance.now()-start;
 return deathCameraWorld.world;
}
// Inputs of the dead camera's observer orientation (death-camera.js): the first-person camera forward of the last two
// living ticks (the observer starts from the last one; its last rotation carries into the dead camera as angular
// velocity) and, for ticks of this
// death that were never drawn (seek into a death, skipped ticks), the body and killer positions of that tick from the
// film tracks. The body of a past tick is its recorded root plus the present pelvis offset.
// The first-person camera of clock c is the film player command facing of c - 1 (first_person_camera 17D7A0, as the
// living view below); without a command timeline the replicated aim stands in.
const deathPreviousFacings=new Map();
function deathObserverInputs(death,bodyTrack,bodyPosition,rootPosition){
 // Opt-out HaloPrototype.deathCameraOrientation=false: the camera takes the command direction at once (before 12-02).
 if(window.HaloPrototype?.deathCameraOrientation===false)return {orientationChannel:false};
 if(!death?.key||!death.track)return {history:null,previousFacing:null,facing:null};
 const playback=(window.HaloHost||window.parent).HaloPlayback,options={interpolate:true,staleAfter:Infinity};
 const id=death.track.id+'|'+death.key[0]+'|'+death.key[1];let facings=deathPreviousFacings.get(id);
 if(facings===undefined){
  facings={facing:null,previousFacing:null};
  try{
   const lag=window.HaloPrototype?.firstPersonCommandLag===false?0:1,timeline=nativeTileTimeline(death.track);
   const last=timeline?.frame(death.key[0]-1-lag,Infinity)?.direction,before=timeline?.frame(death.key[0]-2-lag,Infinity)?.direction;
   if(last&&before)facings={facing:[...last],previousFacing:[...before],source:'film-player-command'};
   else facings={facing:null,previousFacing:playback.sampleTrack(death.track,death.key[0]-1,options)?.aim?.direction??null,source:'film-replicated-aim'};
  }catch{}
  if(deathPreviousFacings.size>=64)deathPreviousFacings.delete(deathPreviousFacings.keys().next().value);
  deathPreviousFacings.set(id,facings);
 }
 const offset=bodyPosition&&rootPosition?[bodyPosition[0]-rootPosition[0],bodyPosition[1]-rootPosition[1],bodyPosition[2]-rootPosition[2]]:[0,0,0];
 let killerTracks=null;
 const history=i=>{
  try{
   const tick=death.key[0]+i,root=playback.sampleTrack(bodyTrack,tick,options)?.position;if(!root)return null;
   let killerPosition=null;
   if(death.killer?.lifetime!=null){
    killerTracks??=((window.HaloHost||window.parent).HALO_REPLAY?.tracks??[]).filter(t=>t.lifetime===death.killer.lifetime);
    for(const t of killerTracks){const k=playback.sampleTrack(t,tick,options);if(k?.position){killerPosition=k.position;break;}}
    killerPosition??=death.killerPosition??null;
   }
   return {bodyPosition:[root[0]+offset[0],root[1]+offset[1],root[2]+offset[2]],killerPosition};
  }catch{return null;}
 };
 return {history,previousFacing:facings.previousFacing,facing:facings.facing};
}
function nativeDeathCameraInputs(death){
 if(window.HaloPrototype?.nativeDeathCamera===false)return {status:'disabled'};
 try{
  const collision=nativeImpactScene?.mapCollision?.collision;
  if(!collision)return {status:'unavailable',reason:nativeImpactScene?.mapCollisionError??'map collision not loaded'};
  ensureObserverWorld(collision);
  // replay.map.deadCamera: the placed map's matg DistanceDamage (decoder-worker readDeadCameraGlobals).
  const replay=(window.HaloHost||window.parent).HALO_REPLAY,fall=replay&&death?.track?nativeDeathFall(replay,death.track,death.key,replay.map?.deadCamera):{source:'unresolved',latch:null,reason:'no death record'};
  let fallLatch=null;
  if(fall.latch==='death'){
   if(!bipedCamera?.supported)return {status:'error',reason:'fall latch needs the native biped camera: '+(bipedCamera?.reason??'not loaded'),fall};
   const tick=death.key[0]-1,s=(window.HaloHost||window.parent).HaloPlayback.sampleTrack(death.track,tick,{interpolate:true,staleAfter:Infinity});
   if(!s?.position)return {status:'error',reason:'no living sample before the fall death',fall};
   fallLatch={position:[s.position[0],s.position[1],s.position[2]+eyeHeight(bipedCamera,crouchAt(crouchTimelineFor(death.track),tick))],tick};
  }
  return {status:'native',world:deathCameraWorld.world,fallLatch,fall,worldBuildMs:deathCameraWorld.buildMs,triangles:deathCameraWorld.world.triangleCount,objectTriangles:deathCameraWorld.objectTriangles};
 }catch(error){console.error('Native death camera unavailable',error);return {status:'error',reason:error.message};}
}
// Observer collision world over the impact scene's map collision, built on first use; shared by the
// death camera, the following camera and the vehicle suspension rays.
function observerWorld(){
 const collision=nativeImpactScene?.mapCollision?.collision;if(!collision)return null;
 return ensureObserverWorld(collision);
}
// Native vehicle suspension (vehicle-motion.js) casts its tire rays from the parent's vehicle timeline
// through this provider: collision_test_line and collision_test_point over the map collision.
if(embedded)(window.HaloHost||window.parent).HaloVehicleMotionCollision={available:()=>!!nativeImpactScene?.mapCollision?.collision,
 lineTest:(from,to)=>{const world=observerWorld();return world?observerLineTest(world,from,to):null;},
 pointInSolid:(point,toward)=>{const world=observerWorld();return world?observerPointInSolid(world,point,toward):false;}};
// Native third-person camera of a seated focus unit (vehicle-camera.js; HaloPrototype.nativeVehicleCamera=false
// keeps the seated eye camera). Returns null when the seat does not use the following camera.
// The camera acceleration offset is replayed per film tick from the seat run start (a new
// c_following_camera starts it at zero), then blended toward the next tick at a fractional clock.
const followingAcceleration=new Map();
function followingCameraState(focus,clock,facing,inputTimeline,commandLag){
 const seat=focus.sample.vehicleSeat,following=seat?.following,api=(window.HaloHost||window.parent).HaloVehicleCamera;
 if(window.HaloPrototype?.nativeVehicleCamera===false||!following?.thirdPerson||!api)return null;
 if(!following.points||!following.focus)return {status:'unavailable',reason:!following.points?'camera track unavailable':'camera focus unavailable ('+following.focusSource+')'};
 const acceleration=following.camera.acceleration?.[0]??null,start=seat.runKey?.[0];
 let offset=null,accelerationSource='none';
 if(acceleration&&Number.isInteger(start)){
  const key=[focus.track.id,start,seat.vehicleDatum,seat.index,commandLag].join(':');
  let replay=followingAcceleration.get(key);
  if(!replay){replay={states:[]};followingAcceleration.set(key,replay);if(followingAcceleration.size>32)followingAcceleration.delete(followingAcceleration.keys().next().value);}
  const tick=Math.floor(clock),fraction=clock-tick,timeline=(window.HaloHost||window.parent).HaloVisibleVehicleTimeline,dt=1/((window.HaloHost||window.parent).HALO_REPLAY?.rate?.value||60);
  while(start+replay.states.length<=tick+1){
   const k=start+replay.states.length,command=inputTimeline?.frame(k-commandLag,Infinity),forward=command?.direction??facing.forward;
   const velocity=timeline?.followingVelocity?.(following.velocityDatum,[k,Infinity])??[0,0,0];
   replay.states.push(api.accelerationStep(replay.states.at(-1)??[0,0,0],dt,forward,api.upFromForward(forward),velocity,acceleration));
  }
  const a=replay.states[tick-start]??[0,0,0],b=replay.states[tick-start+1]??a;
  offset=a.map((x,i)=>x+(b[i]-x)*fraction);accelerationSource='replayed-from-seat-run-start';
 }
 const command=api.followingCamera({points:following.points,focus:following.focus,yaw:facing.yaw,pitch:facing.pitch,accelerationOffset:offset,
  vehicleForward:following.vehicleForward,alienScoutFlags:following.alienScoutFlags,physicsType:following.physicsType});
 let collisionStatus='unavailable',position=command.eye,collision=null;
 const collisionSource=nativeImpactScene?.mapCollision?.collision;
 if(collisionSource)try{
  const collided=nativeObserverCollision(observerWorld(),{focus:command.look,forward:command.forward,distance:command.distance,origin:following.origin,up:command.up});
  position=collided.position;collision=collided.steps;collisionStatus='native-observer-collision';
 }catch(error){collisionStatus='error: '+error.message;}
 else collisionStatus='unavailable: '+(nativeImpactScene?.mapCollisionError??'map collision not loaded');
 return {status:'native',position,forward:command.forward,up:command.up,command,collision,collisionStatus,accelerationSource,accelerationOffset:offset,
  focusSource:following.focusSource,centerOfMassSource:following.centerOfMassSource,facingSource:facing.source,trackId:following.trackId,seat:seat.label,
  unmodelled:'mode-change blends (enter/exit vehicle transition times), networked 0.05 s smoothing, object collision, prefer-tight track',nativeVerified:false};
}
// Native biped eye above the recorded origin; see first-person-eye.mjs.
// Fire-tick inputs of a shot's native firing ray (native-projectile-origin.js): the recorded
// position and unit aim at the shot's key (a replicated weapon_fire reads the aim replicated
// before it), the native eye above it, the hands (0x180358640) and the body rig's unit tag.
const shooterTrack=shot=>(window.HaloHost||window.parent).HALO_REPLAY?.tracks.find(t=>shot.trackId!=null?t.id===shot.trackId:t.lifetime===shot.lifetime&&t.start[0]<=shot.clock&&(!t.end||shot.clock<t.end[0]));
function shotFireInputs(shot){
 const unresolved=reason=>({status:'unresolved',reason});
 const track=shooterTrack(shot);if(!track)return unresolved('shooter track missing');
 if(!bipedCamera?.supported)return unresolved('native biped camera unavailable');
 const s=(window.HaloHost||window.parent).HaloPlayback.sampleTrack(track,shot.clock,{order:shot.order??Infinity,interpolate:true,interpolateAim:true,staleAfter:Infinity});
 if(!s?.position||!s.aim?.direction||s.status==='saturated coordinate')return unresolved('no recorded position/aim at the fire tick');
 let row=null;for(const r of track.inventory||[]){if(r.key[0]>shot.clock)break;row=r;}
 const dualWielding=Number.isInteger(row?.primary)&&row.primary>=0&&Number.isInteger(row?.secondary)&&row.secondary>=0;
 const body=selectActorBodyKind(track,shot.clock,Infinity)==='elite'?eliteBodyData:spartanBodyData;
 // A shot the fire simulation re-runs (the recorder's own, other players' continuous fire) leaves along the shooter's command of
 // its tick: in MCC recordings (spiker, brute shot, assault rifle, plasma rifle, 12-12) that is the camera's forward on the frame
 // the bullet first shows, while the owner's replicated aim rows trail it by up to 6 degrees in a turn.
 const command=shot.recorderFire?playerTimeline((window.HaloHost||window.parent).HALO_REPLAY.playerInputFrames||[],track).frame(shot.clock,Infinity)?.direction??null:null;
 return {status:'resolved',eye:[s.position[0],s.position[1],s.position[2]+eyeHeight(bipedCamera,crouchAt(crouchTimelineFor(track),shot.clock))],
  aim:command??s.aim.direction,dualWielding,hand:dualWielding&&row.secondary===shot.weaponSlot?1:0,seated:!!s.vehicleSeat,unitTag:body?.tag??null};
}
// Muzzle, aim and vehicle velocity of a mounted gun's simulated shot. halo3.dll 0x1803683A0: a barrel with "projectiles use weapon
// origin" starts the round at the firing marker itself (0x180368C1A..C44), "stagger fire across multiple markers" takes instance
// counter % count (0x18036886F), and the round leaves along the unit's aim (+0x1AC, 0x180352549..561), which is the gunner's command.
// Sandtrap 6402BAA1, 345 Brute Chopper hits: the recorded impact points lie 0.4-0.6 wu (median) off that line. The machine gun and
// plasma cannon turrets lack the origin flag; their round is started at the marker too, a point on the same aim line within the barrel.
function vehicleGunInputs(shot){
 const host=window.HaloHost||window.parent,all=host.HaloVisibleVehicleTimeline?.gunMarkers?.(shot.vehicleDatum,shot.clock,'primary_trigger');
 if(!all?.length)return {reason:'muzzle marker or vehicle position unavailable'};
 const track=shooterTrack(shot),direction=track?playerTimeline(host.HALO_REPLAY.playerInputFrames||[],track).frame(shot.clock,Infinity)?.direction??null:null;
 if(!direction)return {reason:'no gunner command'};
 return {origin:all[(shot.markerCounter??0)%all.length].position,direction,velocity:host.HaloVisibleVehicleTimeline.gunVelocity(shot.vehicleDatum,shot.clock)};
}
// Markers of a vehicle's mounted gun as world matrices for its firing effect; [] when `weaponTagIndex` is not a gun of that vehicle.
let vehicleGunMarkerCache={clock:null,rows:new Map()};
function vehicleGunMarkers(datum,weaponTagIndex,name,clock){
 const host=window.HaloHost||window.parent;
 if(vehicleGunMarkerCache.clock!==data?.clock)vehicleGunMarkerCache={clock:data?.clock,rows:new Map()};
 const key=datum+'|'+weaponTagIndex+'|'+name+'|'+clock;let rows=vehicleGunMarkerCache.rows.get(key);
 if(!rows){
  const life=host.HALO_REPLAY?.vehicles?.vehicles?.find(v=>v.datum===datum&&v.start[0]<=clock&&(!v.end||v.end[0]>=clock));
  const mounted=host.HaloVehiclePresentation?.mounts?.[life?.tagIndex]?.includes(weaponTagIndex);
  rows=(mounted?host.HaloVisibleVehicleTimeline?.gunMarkers?.(datum,clock,name)??[]:[]).map(({position,orientation:b,scale})=>new T.Matrix4().makeBasis(new T.Vector3(...b.forward),new T.Vector3(...b.left),new T.Vector3(...b.up)).scale(new T.Vector3().setScalar(scale)).setPosition(...position));
  vehicleGunMarkerCache.rows.set(key,rows);
 }
 return rows.map(m=>m.clone());
}
// A simulated shot's firing ray and shooter velocity on the frame it first shows (shot tick + 1). The film owner's rows are the
// host's delayed view of them (up to 0.14 wu behind and below the camera in a jump), so their ray starts at the simulated player
// the first-person camera stands on once that tick is simulated ('final'); until then at the film row. Other players' rows are
// where the engine has them. Velocity: the simulated one, else the film rows around the shot tick.
const presentedShotRays=new WeakMap();
function presentedShotRay(shot){
 const ray=shot.nativeRay;if(!ray||!shot.recorderFire||!bipedCamera?.supported)return {ray,velocity:null,final:true};
 const cached=presentedShotRays.get(shot);if(cached?.final)return cached;
 const track=shooterTrack(shot),owner=!shot.remote,state=track?simulatedPlayerState(track,shot.clock+1):null;let result;
 if(state&&owner){
  const eye=[state.position[0],state.position[1],state.position[2]+eyeHeight(bipedCamera,crouchAt(crouchTimelineFor(track),shot.clock))];
  result={ray:{...ray,eye,origin:eye.map((x,i)=>x+ray.offset[i])},velocity:state.velocity,final:true};
 }else{
  if(cached)return cached;
  const at=clock=>(window.HaloHost||window.parent).HaloPlayback.sampleTrack(track,clock,{order:Infinity,interpolate:true,staleAfter:Infinity})?.position??null;
  const a=track?at(shot.clock-1):null,b=track?at(shot.clock+1):null;
  result={ray,velocity:a&&b?b.map((x,i)=>(x-a[i])*30):null,final:!owner};
 }
 presentedShotRays.set(shot,result);return result;
}
// Barrel depth dot(M - E, D) of a recorder shot from a presented third-person weapon in the firing
// hand: every barrel marker instance averaged (0x18036868E), that actor's eye and aim. Sources, in
// order: the shooter holding the fired weapon now; the shooter's last such measurement (the trail
// outlives a weapon switch or death); another presented actor holding the same weapon in that hand.
const barrelDepthCache=new Map();
// One pass over the shots (LocalProjectiles.at) asks for the same actor, weapon and hand once per shot: 83 shots after a seek, each
// a full matrix update of the rig (3.8 ms, 12-14). The poses do not change inside that pass, so the answer is kept for its length.
let barrelDepthPass=null;
function presentedWeaponDepth(actor,tagIndex,hand,markerName){
 if(!barrelDepthPass||!actor?.track)return measuredWeaponDepth(actor,tagIndex,hand,markerName);
 const key=actor.track.id+"|"+tagIndex+"|"+hand+"|"+markerName;if(barrelDepthPass.has(key))return barrelDepthPass.get(key);
 const depth=measuredWeaponDepth(actor,tagIndex,hand,markerName);barrelDepthPass.set(key,depth);return depth;
}
function measuredWeaponDepth(actor,tagIndex,hand,markerName){
 if(!actor?.track||!actor.sample?.position||!actor.aim||actor.dead||actor.bodyFallback||!actor.rig.root.parent)return null;
 const state=data?.actorWeapons?.[actor.track.id],hands=hand?dualHands(state):null,gun=hand?actor.leftGun:actor.gun;
 if(!gun?.data?.markers||(hand?hands?.secondaryTagIndex:state?.weaponTagIndex)!==tagIndex)return null;
 const instances=gun.data.markers.find(m=>m.name===markerName)?.instances;if(!instances?.length)return null;
 actor.rig.root.updateMatrixWorld(true);
 const marker=[0,0,0];for(const m of instances){const p=gun.bones[m.bone].localToWorld(v(...m.position));marker[0]+=p.x/instances.length;marker[1]+=p.y/instances.length;marker[2]+=p.z/instances.length;}
 const clock=data.clock,eye=[actor.sample.position[0],actor.sample.position[1],actor.sample.position[2]+eyeHeight(bipedCamera,crouchAt(crouchTimelineFor(actor.track),clock))];
 return {depth:barrelDepth(marker,eye,v(...actor.aim).normalize().toArray()),poseClock:clock,poseTrackId:actor.track.id};
}
function presentedBarrelDepth(shot){
 const ray=shot.nativeRay;if(!ray||!bipedCamera?.supported)return null;
 const hand=ray.offsetIndex===2?1:0,key=shot.lifetime+'|'+shot.weaponTagIndex+'|'+hand;
 const own=presentedWeaponDepth(actors.find(a=>a.track&&(shot.trackId!=null?a.track.id===shot.trackId:a.track.lifetime===shot.lifetime)),shot.weaponTagIndex,hand,ray.marker);
 if(own){barrelDepthCache.set(key,own);return {...own,source:'shooter-presented'};}
 const earlier=barrelDepthCache.get(key);if(earlier)return {...earlier,source:'shooter-earlier-frame'};
 for(const actor of actors){const other=presentedWeaponDepth(actor,shot.weaponTagIndex,hand,ray.marker);if(other)return {...other,source:'same-weapon-actor'};}
 return null;
}
// World point of a recorded weapon_fire hit record for projectile 0 on a biped target: the
// record's node-relative point on the target's presented node (native-shot-hits.js, apply
// 0x1800910D0..913D2). Barrel fire aims that projectile at it (0x1803695E7).
let shotHitEvents=null,shotHitEventSource=null;
function recordedShotHitPoint(shot){
 const replay=(window.HaloHost||window.parent).HALO_REPLAY;if(shot.sourceBit==null||!replay||!bipedCollision?.characters)return null;
 if(shotHitEventSource!==replay){shotHitEventSource=replay;shotHitEvents=new Map(replay.events.filter(e=>e.type===14).map(e=>[e.sourceBit,e]));}
 const event=shotHitEvents.get(shot.sourceBit),hit=event&&shotHitRecords(event).find(h=>h.projectileIndex===0&&h.localPosition&&h.referenceKind===1);if(!hit)return null;
 const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
 const target=actors.find(a=>a.track&&a.track.datum===hit.targetDatum&&before(a.track.start,hit.key)&&(!a.track.end||!before(a.track.end,hit.key)));
 if(!target?.sample?.position||target.bodyFallback||!target.rig.root.parent)return null;
 const character=bipedCollision.characters.find(c=>c.kind===target.rigVariant),bone=character&&target.rig.byName[character.nodes[hit.node]];if(!bone)return null;
 target.rig.root.updateMatrixWorld(true);
 return {point:shotHitWorldPoint(hit,bone.matrixWorld.elements),poseClock:data.clock,targetTrackId:target.track.id};
}
// Native first-person weapon motion per life (native-first-person-motion.js), built once per
// track from the film's player actions. Default on; HaloPrototype.firstPersonMotion=false opts out.
// A failure disables it for that track only and the previous composition is used.
let firstPersonMotionState=null,firstPersonEvaluatorInstance=null;
// The first-person pose evaluation lives in slice/first-person-pose-eval.js (shared with the sim worker, which evaluates the
// watched lives' poses off this thread); these wrappers keep the call sites and the diagnostics state.
function firstPersonEvaluator(){
 if(!firstPersonEvaluatorInstance)firstPersonEvaluatorInstance=new FirstPersonPoseEvaluator({replay:()=>(window.HaloHost||window.parent).HALO_REPLAY,actionSource:()=>(window.HaloHost||window.parent).HaloFirstPersonActionSource??null,profileTags:()=>embedded?.profileTags??null,weaponBundles:()=>weaponBundles,livingCollision:()=>livingCollision(),playerGroundingIndex:()=>playerGroundingIndex,bodyAirborne:(track,tick)=>bodyAirborne(track,tick),prototype:()=>window.HaloPrototype});
 return firstPersonEvaluatorInstance;
}
function firstPersonMotionFor(track){return firstPersonEvaluator().motionFor(track);}
// Film owner's own position (slice/native-player-motion.js). The engine simulates every player from
// the film's commands; for the film owner the film's position rows are the host's delayed view and sit
// a median 0.09 wu from where the engine draws that player (Cyberdyne 6eef7f40, 1,560 ticks), with
// per-tick jumps of up to 0.27 wu. The simulation from the same commands, anchored to the rows,
// measured 0.07 wu median / 0.16 p90 there with per-tick step errors of 0.008 wu p90 and no jumps.
// Only the first-person eye uses it. HaloPrototype.nativePlayerMotion=false opts out.
//  owner: the one player whose film actions carry action flags or a lock (remote players' never do);
//  collision: the player support world's surfaces, which since 11-10 include the placed objects' render triangles
//   (map-raycast.js queryTriangles -> environmentTriangles). On Foundry 6CCBCE29, where halo3.dll's contact points
//   are on placed crates for 1,092 of 1,217 ticks, the simulation stands a median 0.003 wu from the engine's height
//   on them (p90 0.006);
//  catch-up: a life is simulated from its first tick, in time slices (actor-pose.js nativeMotionCatchUp), and
//  the eye blends from the film row over NATIVE_MOTION_BLEND draws once it is caught up.
// The action the first-person view shows on `clock`, on the engine's clock.
//  A film-keyed action starts one tick after its film tick (see the camera_control note where this is used); so
//  does a reload keyed by the recorder's reload press (halo3.dll's magazine leaves idle on press + 1, 40 of 40 in
//  film 6eef7f40).
//  On the tick an action starts, halo3.dll's first-person state still shows what was there before; the new clip
//  appears one tick later, already one tick in. Measured through the camera_control track on that film's
//  recording player: brute shot fire at 7401 (camera 0.86 deg = the previous fire clip's next value, then -0.22 =
//  the new clip one tick in), every ready after a put-away (8978, 10841: the put-away blend's next value, then 0),
//  the reload at 27534. HaloPrototype.firstPersonStartTick=false shows the new clip at once.
function firstPersonShownAction(track,clock,action,rate,library=animationLibrary){return firstPersonEvaluator().shownAction(track,clock,action,rate,library);}
// The film owner's anchor. The rows trail the engine's player by about 2 ticks along its velocity (median offset along
// the velocity -0.006 wu at 2 ticks, +0.026 at 3, film 6eef7f40 ticks 194..1753) and are a median 0.084 wu from it even
// then, so the simulation is compared with the row 2 ticks later and only pulled once it is more than 0.1 wu away.
// In the app over those ticks: feet xy p50 0.067 / p90 0.111 / max 0.143 and z p90 0.032 (rate 0.15, lag 3, no
// deadband: 0.073 / 0.142 / 0.239, z p90 0.079). With no pull the simulation stays within 0.018 wu for the life's
// first 300 ticks, then loses 0.1 wu at each ledge it leaves a few centimetres off.
// 11-11, after the owner's leg timeline took the command yaw, the clip-change rate and the unit's own action timing:
// the rows are not the engine's player. Their steps match the simulation's at a lag of 1 to 2 ticks all along, but
// their position carries an offset of 0.1 to 0.2 wu over ticks 240..760 of 6eef7f40 that is gone by 800, and with no
// pull the simulation is within 0.04 wu to tick 550 and 0.09 to tick 1000. In the app, feet xy p50 / p90 / max:
//  Cyberdyne 6eef7f40 ticks 194..1753: deadband 0.1 0.062 / 0.211 / 0.232, 0.05 0.056 / 0.155 / 0.175, 0.2 0.086 /
//   0.138 / 0.205 (before these changes, 0.1: 0.076 / 0.111 / 0.142);
//  Standoff bffc84a3 ticks 3009..4567: 0.1 0.113 / 0.159 / 0.196, 0.05 0.077 / 0.113 / 0.156, 0.03 0.071 / 0.105 / 0.170.
// 0.05 is the better of the two on both films; the Cyberdyne p90 is still worse than before because the pull now
// holds the simulation to the offset rows over 240..760 instead of an error of its own happening to cancel it.
// Most recent first-person action of the track if it ended within the native 8/30 s idle crossfade.
function firstPersonEndedAction(track,clock){return firstPersonEvaluator().endedAction(track,clock);}
function firstPersonMotionSample(track,clock){const r=firstPersonEvaluator().motionSample(track,clock);firstPersonMotionState=r.state;return r.sample;}
// The native moving-channel interpolator captures the whole outgoing composite.
// Reconstruct its prior tick from immutable film inputs, including on a direct
// seek. Never use whichever pose happened to be rendered before the seek.
function firstPersonPoseSnapshot(track,key,library,evaluate){return firstPersonEvaluator().snapshot(track,key,library,evaluate);}
function singleFirstPersonSnapshot(track,clock,library){return firstPersonEvaluator().singleSnapshot(track,clock,library,data);}
const weaponMarkers=new WeaponMarkerWorld();let weaponMarkerFrame=0;
function firstPersonEyeHeight(track,clock){
 if(!bipedCamera?.supported)throw Error('Native biped camera unavailable: '+(bipedCamera?.reason??'not loaded'));
 const timeline=crouchTimelineFor(track);
 // crouchTimeline values include that tick's command, so crouchAt(T) is native crouch(T+1): UNIT +0x384 crouch(T)
 // = crouchAt(T-1) (p50 2e-8 over 991 crouch ticks; crouchAt(T) p50 0.083) and CAMR(T).z adds lerp(standing,
 // crouching, crouch(T)) (18037C61E). HaloPrototype.firstPersonCommandLag=false restores T; t <= 0 clamps to the
 // life's first value.
 const crouchClock=window.HaloPrototype?.firstPersonCommandLag===false?clock:clock-1,crouch=crouchAt(timeline,crouchClock);
 firstPersonEyeState={trackId:track.id,crouch,crouchClock,height:eyeHeight(bipedCamera,crouch)};
 return firstPersonEyeState.height;
}
// Native look-down eye shift (native-look-down-shift.mjs) on the focus unit's posed third-person
// nodes, after the height term. HaloPrototype.firstPersonLookDown=false opts out; failures keep the plain eye.
function applyFirstPersonLookDown(actor,clock,aim,posed,cam=camera){
 if(window.HaloPrototype?.firstPersonLookDown===false){firstPersonLookDownState={applied:false,reason:'disabled'};return;}
 if(!posed){firstPersonLookDownState={applied:false,reason:'third-person-pose-unavailable'};return;}
 try{
  const rig=actor.rig,name=LOOK_DOWN_MARKERS.find(n=>marker(rig,n))??null;
  rig.root.updateMatrixWorld(true);
  const raycast=(origin,direction,length)=>{raycaster.set(v(...origin),v(...direction));raycaster.near=0;raycaster.far=length;const hit=raycaster.intersectObject(mapMesh)[0];return hit?hit.distance:null;};
  // halo3.dll takes the eye, node 0 and the marker from one unit position: the rig is posed at the film row,
  // the eye stands on the simulated position, so node 0 and the marker move by the same offset the
  // first-person body gets (setFirstPersonBodyOffset). Without it the shift pulls the eye toward the film
  // pelvis: up to 0.15 wu low and 0.13 forward in the air (Construct 06d03351 owner 680), camera inside the legs.
  const offset=window.HaloPrototype?.firstPersonLookDownOffset===false?null:firstPersonBodyOffset(actor,clock);
  const shifted=p=>offset?p.add(v(...offset)).toArray():p.toArray();
  const result=nativeLookDownEye({eye:cam.position.toArray(),aim:aim.toArray(),pelvis:shifted(rig.bones[0].getWorldPosition(v())),marker:name?shifted(markerWorld(rig,name)):null,
   fields:bipedCamera?.lookDown,initialized:clock>=actor.track.start[0]+1,skipSide:!!actor.airborne,raycast});
  cam.position.fromArray(result.eye);
  firstPersonLookDownState={...result,marker:name,motor:actor.airborne?'playback-derived-airborne':'ground',offset:offset?[...offset]:null};
 }catch(error){firstPersonLookDownState={applied:false,reason:'failed',error:String(error?.message??error)};}
}
const axisZ=v(0,0,1); const hud=new FirstPersonHud(stage);
// The UI scoreboard screen renders above the CHUD in every in-game view.
const nativeScoreboard=new NativeScoreboardScreen(stage);
const observerNameplate=new ObserverNameplate(stage);
// Native-only: the nameplate is a 'screen' compositor layer (stage pixels) the host draws with the HUD; its canvas stays hidden.
const observerNameplateLayer={name:'nameplate',order:25,kind:'quads',mode:'screen',recorder:new ChudRecorder({mode:'screen'}),visible:false,screenSize:null};
// Native screen flash is a world postprocess cue; the CHUD is drawn above it.
// Keep the layer in DOM order between the WebGL canvas and first-person HUD.
if(getComputedStyle(stage).position==='static')stage.style.position='relative';
// drdf screen flash (player_effect_render 1405B8450): up to two blend layers (damage-response.js).
const damageScreenFlashLayer=document.createElement('div');
damageScreenFlashLayer.id='damage-response-screen-flash';
damageScreenFlashLayer.setAttribute('aria-hidden','true');
damageScreenFlashLayer.style.cssText='position:absolute;inset:0;pointer-events:none;isolation:auto';
damageScreenFlashLayer.hidden=true;
for(let i=0;i<2;i++){const layer=document.createElement('div');layer.style.cssText='position:absolute;inset:0;pointer-events:none';damageScreenFlashLayer.append(layer);}
stage.insertBefore(damageScreenFlashLayer,hud.canvas);
// Per-frame damage response state (camera impulse/shake RNG, previous clock for frame dt).
// startsByKey: the response starts of every player this frame has followed (keyed track id + datum), so a
// multi-view tile of another player (drawTile) does not rescan the film's events on every draw.
const damageResponse={tables:null,starts:null,startsKey:null,startsByKey:new Map(),rng:{seed:0x12345678},playback:new DamageResponsePlayback(),tilePlayback:new Map(),tileDrawPlayback:new Map(),sample:null};
// A player's damage-response starts (the film's damage events at the player plus the player's own shots), cached per track and
// life: the main view's focus and every multi-view tile player read the same cache. facingTimeline: the player's film command
// timeline (the replicated aim when it has no frame).
function damageResponseStartsFor(track,facingTimeline,damageReplay,damageResponses,rate){
 const key=track.id+':'+track.datum;
 const fireActions=(window.HaloHost||window.parent).HaloFirstPersonActionSource?.actions?.tracks?.get(track.id)?.actions??null;
 const cached=damageResponse.startsByKey.get(key);
 const blasts=animationDamageBlasts(damageReplay,rate);
 // Projectile detonations; their obstruction test needs the map collision, so the starts are rebuilt once it has loaded.
 const landings=null;
 const detonations=detonationDamageBlasts(damageReplay),collision=detonations?.length?nativeImpactScene?.mapCollision?.collision??null:null;
 // Equipment render parts (the obstruction lines' equipment stand-in) arrive with the scene's equipment assets: rebuild then.
 const equipmentParts=detonations?.length&&window.HaloPrototype?.detonationEquipmentObstruction!==false?equipmentScene?.parts??null:null;
 if(cached&&cached.replay===damageReplay&&cached.responses===damageResponses&&cached.fireActions===fireActions&&cached.blasts===blasts&&cached.landings===landings&&cached.detonations===detonations&&cached.collision===collision&&cached.equipmentParts===equipmentParts)return cached;
 const sampleTrack=(window.HaloHost||window.parent).HaloPlayback?.sampleTrack;
 const facingAt=(tick,order)=>facingTimeline?.frame(tick,order).direction??sampleTrack?.(track,tick,{order,interpolate:true,staleAfter:Infinity})?.aim?.direction??null;
 const starts={...damageResponseStarts({events:damageReplay.events,track,responses:damageResponses,rate,facingAt}),replay:damageReplay,responses:damageResponses,fireActions,blasts,landings,detonations,collision,equipmentParts};
 starts.facingAt=facingAt;
 // Explosions beside this player (HaloPrototype.detonationDamageResponse=false: none). The film's own damage event already starts
 // the response of a player the explosion hurt (damageResponseStarts above, with its measured zero-shake rule), so a part is left
 // out when this player has a damage event of the same response on the detonation's tick or the next: what is added here is the
 // player in reach who took no damage. The obstruction lines run against the map structure only (no placed objects).
 if(detonations?.length){
  const hurt=new Set();
  for(const event of damageReplay.events){
   if(event?.name!=='damage_aftermath'||event.participants?.find(p=>p.index===0)?.datum!==track.datum)continue;
   const tag=event.payload?.damage?.damageTagIndex??event.payload?.damageDefinition?.tagIndex,index=damageResponses.effects?.[tag]??damageResponses.defaultResponse,path=damageResponses.responses?.[index]?.path;
   if(path)hurt.add(event.clock+':'+String(path).toLowerCase());
  }
  // In-reach parts by outcome: clear line (clear), every line blocked (obstructed, first cases kept in samples), left to the film's damage event (hurt).
  const counts={clear:0,obstructed:0,hurt:0,samples:[]};
  let world=null;if(collision)try{ensureObserverWorld(collision);world=deathCameraWorld?.base??null;}catch{world=null;}
  // The engine's obstruction lines also take equipment objects (damage-response.js areaDamageObstructed): the equipment present
  // on the blast's tick (film equipment timeline) is tested too, its render parts standing in for its collision model.
  // Assembly 3842 / 3910: rockets burst on a deployed bubble shield's shell 0.8 wu from the film owner inside it; MCC gave the
  // owner no damage and no camera response, the viewer pushed its camera 0.3 wu (explosion_large impulse) for ~25 ticks.
  // HaloPrototype.detonationEquipmentObstruction=false: map structure only (as before).
  const equipmentWorlds=blast=>{
   if(!equipmentParts||!damageReplay.equipment||!equipmentScene?.assets)return [];
   try{return equipmentLineWorlds(equipmentAt(damageReplay.equipment,equipmentScene.assets,blast.key[0],blast.key[1]??0),d=>equipmentParts.get(d.tagIndex)?.map(m=>({vertices:m.vertices,indices:m.index.array})),createObserverCollisionWorld,damageResponse.equipmentLineWorlds??=new Map());}
   catch{counts.equipmentError=(counts.equipmentError??0)+1;return [];}
  };
  const near=animationDamageStarts({blasts:detonations,track,responses:damageResponses,facingAt,positionAt:(tick,order)=>sampleTrack?.(track,tick,{order,interpolate:true,staleAfter:Infinity})?.position??null,
   targetOffset:DETONATION_TARGET_OFFSET,obstructed:world?(centre,target,core,blast)=>{const extra=blast?equipmentWorlds(blast):[];
     const lineTest=(a,b)=>{let hit=observerLineTest(world,a,b),from=world;for(const w of extra){const h=observerLineTest(w,a,b);if(h&&(!hit||h.t<hit.t)){hit=h;from=w;}}return hit&&{...hit,normal:from.normalOf?.(hit.triangle)??null};};
     const blocked=areaDamageObstructed(lineTest,centre,target,core);
     if(blocked){counts.obstructed++;if(extra.length)counts.equipmentObstructed=(counts.equipmentObstructed??0)+(areaDamageObstructed((a,b)=>observerLineTest(world,a,b),centre,target,core)?0:1);if(counts.samples.length<4){const direct=lineTest(centre,target);counts.samples.push({tick:blast?.key?.[0]??null,centre:centre.map(x=>+x.toFixed(3)),target:target.map(x=>+x.toFixed(3)),core,equipment:extra.length,directHit:direct?+direct.t.toFixed(4):null});}}else counts.clear++;return blocked;}:null,
   skip:(blast,part,response)=>{const path=String(response.path).toLowerCase(),was=hurt.has(blast.key[0]+':'+path)||hurt.has(blast.key[0]+1+':'+path);if(was)counts.hurt++;return was;}});
  starts.starts=mergeResponseStarts(starts.starts,near.starts);starts.detonationDamage={blasts:detonations.length,starts:near.starts.length,obstruction:world?'map-structure':'not-run',...counts,unsupported:near.unsupported};
 }
 // The player's own shots (HaloPrototype.firingResponse=false leaves them out).
 if(window.HaloPrototype?.firingResponse!==false&&damageResponse.firing&&fireActions){
  const paths=new Map((nativeImpactScene?.dispatch?.weapons||[]).map(w=>[w.weaponTagIndex,w.path])),rows=track.inventory||[];let row=-1;
  const shots=fireActions.filter(a=>a.kind==='fire').map(a=>{while(row+1<rows.length&&(rows[row+1].key[0]<a.start[0]||rows[row+1].key[0]===a.start[0]&&rows[row+1].key[1]<=(a.start[1]??0)))row++;
   const inv=rows[row],w=inv&&Number.isInteger(inv.primary)?inv.weapons?.[inv.primary]:null;return {key:[a.start[0],a.start[1]??0],weaponPath:w?paths.get(w.tagIndex)??null:null,barrel:0,advanced:a.source==='event'?0:1};});
  const firing=firingResponseStarts({shots,track,table:damageResponse.firing,facingAt});
  starts.starts=mergeResponseStarts(starts.starts,firing.starts);starts.firing={shots:shots.length,starts:firing.starts.length,unsupported:firing.unsupported};
 }
 // Swings whose body clip creates a damage effect (Gravity Hammer / golf club): the camera kick and shake of every player in reach.
 if(blasts?.length){
  const swing=animationDamageStarts({blasts,track,responses:damageResponses,facingAt,positionAt:(tick,order)=>sampleTrack?.(track,tick,{order,interpolate:true,staleAfter:Infinity})?.position??null});
  starts.starts=mergeResponseStarts(starts.starts,swing.starts);starts.animationDamage={blasts:blasts.length,starts:swing.starts.length,unsupported:swing.unsupported};
 }
 damageResponse.startsByKey.set(key,starts);return starts;
}
// Landing shake (damage-response.js landingResponseStarts; HaloPrototype.landingResponse=false: none). The landing is the presented
// body's own: the grounding timeline's last landing (first grounded tick + the fall speed of the tick before, the class input unit
// +0x554), the one the landing pose, the soft-landing dip and the leg blend already use; for the film owner it is the native motion
// simulation's. It is looked up per frame over the last 64 ticks (the shake lasts 0.3 s) and merged into the player's starts, so the
// list holds the most recent landing only. Returns the starts to sample.
function withLandingStart(starts,track,clock,rate,damageResponses){
 if(window.HaloPrototype?.landingResponse===false||!starts?.facingAt)return starts.starts;
 let landing=null;
 try{bodyAirborne(track,clock);const g=actorPose.groundingTimelines.get(actorPose.ownerSimMotion(track)??track),l=g?.landing(clock);
  const type=l?nativeLandingState(l.speed,undefined,Number.isInteger(rate)?rate:60).type:'none';if(type!=='none')landing={key:[l.tick,0],trackId:track.id,type,speed:l.speed};
 }catch(error){starts.landing={error:String(error?.message||error).slice(0,160)};return starts.starts;}
 if(!landing){starts.landing={...starts.landing,active:null};return starts.starts;}
 const merged=starts.landingMerged;
 if(!merged||merged.tick!==landing.key[0]||merged.type!==landing.type||merged.base!==starts.starts){
  const landed=landingResponseStarts({landings:[landing],track,responses:damageResponses,facingAt:starts.facingAt});
  starts.landingMerged={tick:landing.key[0],type:landing.type,base:starts.starts,list:mergeResponseStarts(starts.starts,landed.starts)};
  starts.landing={seen:(starts.landing?.seen??0)+1,active:{tick:landing.key[0],type:landing.type,speed:landing.speed,starts:landed.starts.length},unsupported:landed.unsupported};
 }else starts.landing={...starts.landing,active:starts.landing?.active??{tick:landing.key[0],type:landing.type}};
 return starts.landingMerged.list;
}
// Area damage of the film's projectile detonations (queue type 4, the accepted payload of screen-effect-sources.js
// detonationScreenRecords), for the camera response of players in reach: the projectile's detonation damage (super detonation
// damage with the super flag) and the damage parts of the detonation effect the flags select, from
// slice/assets/native-detonation-damage-effects.json by projectile tag path. The detonating player is not in the payload read
// here (ownerUnknown). The target of the obstruction lines is the unit's centre of mass (0x18034523C); half the standing
// collision height above the recorded position stands in for it (crouch and vehicle seats are not told apart).
const DETONATION_TARGET_OFFSET=[0,0,.3625];
function detonationDamageBlasts(replay){
 const table=damageResponse.detonationDamage,dispatch=nativeImpactScene?.dispatch;
 if(window.HaloPrototype?.detonationDamageResponse===false||!table||!dispatch?.projectiles||!replay?.events)return null;
 const cache=damageResponse.detonationBlasts;if(cache&&cache.replay===replay&&cache.dispatch===dispatch&&cache.events===replay.events.length)return cache.list;
 const projectiles=new Map(dispatch.projectiles.map(p=>[p.tagIndex,String(p.path).toLowerCase()])),rate=data.rate?.value??60,list=[];
 for(const event of replay.events){
  if(event?.type!==4)continue;const p=event.blast||event.payload;if(!p||!(p.flags&3))continue;
  const row=table.projectiles[projectiles.get(p.projectileDefinition?.tagIndex)];if(!row)continue;
  const position=p.position,limit=2**position?.bitsPerAxis-1;
  if(position?.space!=='map'||!position.xyz?.every(Number.isFinite)||!position.quantized||position.quantized.some(q=>q===0||q===limit))continue;
  const superDetonation=!!(p.flags&2),direct=superDetonation?row.superDetonationDamage:row.detonationDamage,effect=superDetonation?row.effects.super:p.flags&16?row.effects.airborne:row.effects.ground;
  const parts=[...(direct?[direct]:[]),...effect].map(part=>({...part,delayTicks:part.delay.map(x=>Math.round(x*rate))}));if(!parts.length)continue;
  list.push({key:[event.clock,event.order??0],trackId:null,ownerUnknown:true,centre:position.xyz.slice(),parts,projectile:projectiles.get(p.projectileDefinition.tagIndex)});
 }
 list.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);damageResponse.detonationBlasts={replay,dispatch,events:replay.events.length,list};return list;
}
// Effects created by first-person clip effect events (the weapon bundle's own graph export: metadata.clips[]."effect events" with
// metadata.installedEffectReferences), for every player of the film: the Gravity Hammer's first_person:melee_lunge clips create
// fp_gravity_hammer_impact at fp_hammer_detonation on frame 4; the golf club's graph has no effect reference (Effect -1), so nothing.
// The game creates these only on the machine showing that player's first-person view.
// Shield depleted effects (shield-break-effects.js): the lens flare and light of each player's model shield depleted effect.
const shieldBreakBlastCache={replay:null,dispatch:null,list:null};
function shieldBreakBlastList(replay,dispatch){
 if(!replay?.tracks||!dispatch?.modelShieldEffects)return null;
 if(shieldBreakBlastCache.replay===replay&&shieldBreakBlastCache.dispatch===dispatch)return shieldBreakBlastCache.list;
 let list=null;try{list=shieldBreakBlasts(replay,dispatch,{timeline:createShieldTimeline(replay),sampleTrack:(window.HaloHost||window.parent).HaloPlayback?.sampleTrack,
  species:(track,key)=>recordedAppearance(track,key[0],key[1])?.model===1?'elite':'spartan'});}catch(error){console.warn('shield break effects',error);}
 Object.assign(shieldBreakBlastCache,{replay,dispatch,list,species:list?shieldDepletedEffects(dispatch):null});window.slicePreview.shieldBreakEffects={blasts:list?.length??null};return list;
}
function firstPersonEffectBlasts(replay,rate){
 const source=(window.HaloHost||window.parent).HaloFirstPersonActionSource?.actions??null;
 if(!source?.tracks||!replay?.tracks)return null;
 const cache=damageResponse.firstPersonBlasts;if(cache&&cache.replay===replay&&cache.source===source&&cache.bundles===weaponBundles.size&&cache.rate===rate)return cache.list;
 const sampleTrack=(window.HaloHost||window.parent).HaloPlayback?.sampleTrack,list=[],at=(a,b)=>a[0]<b[0]||a[0]===b[0]&&(a[1]??0)<=(b[1]??0);
 for(const track of replay.tracks)for(const a of source.tracks.get(track.id)?.actions||[]){
  if(typeof a.clip!=='string'||!a.clip.startsWith('first_person '))continue;
  const metadata=weaponBundles.get(a.profileId)?.library?.metadata,name=a.clip.replace(/^first_person /,'first_person:').replace(/\.JM.$/,'');
  const clip=metadata?.clips?.find?.(c=>c.name===name);if(!clip?.['effect events']?.length)continue;
  for(const event of clip['effect events']){
   const reference=metadata.installedEffectReferences?.find(r=>r.index===event.Effect);if(!reference||reference.group!=='effe'||typeof reference.tag!=='string')continue;
   const key=[a.start[0]+Math.round(event.Frame*rate/30),0];
   if(Array.isArray(a.end)&&at(a.end,key)||Array.isArray(track.end)&&at(track.end,key))continue;
   const centre=sampleTrack?.(track,key[0],{order:Infinity,interpolate:true,staleAfter:Infinity})?.position;if(!centre?.every(Number.isFinite))continue;
   list.push({key,trackId:track.id,centre:[...centre],effect:reference.tag.toLowerCase(),marker:event.MarkerName,frame:event.Frame,clip:name,profileId:a.profileId});
  }
 }
 list.sort((a,b)=>a.key[0]-b.key[0]);damageResponse.firstPersonBlasts={replay,source,bundles:weaponBundles.size,rate,list};return list;
}
// Damage effects created by body-clip effect events, for every player of the film (HaloPrototype.animationDamageResponse=false: none).
// An action's body clip is its weapon bundle's native route (animations.js bodyActionLabel -> nativeActionRoutes); the table row of that
// animation gives the event frame (30 per second) and the effect's damage parts. The event fires when the clip reaches the frame, so
// an action that ended first creates nothing. Recorded check of the frame: the damaging part of an unaimed hammer swing lands 6 ticks
// after unit_melee_initiate (frame 3). The blast is taken at the unit's position (the hammer_detonation marker is not posed here).
function animationDamageBlasts(replay,rate,effects=false){
 const table=damageResponse.animationDamage,source=(window.HaloHost||window.parent).HaloFirstPersonActionSource?.actions??null;
 if(!effects&&window.HaloPrototype?.animationDamageResponse===false||!table||!source?.tracks||!replay?.tracks)return null;
 const cache=damageResponse.blasts;if(cache&&cache.replay===replay&&cache.source===source&&cache.bundles===weaponBundles.size&&cache.rate===rate)return cache.list;
 const sampleTrack=(window.HaloHost||window.parent).HaloPlayback?.sampleTrack,list=[],at=(a,b)=>a[0]<b[0]||a[0]===b[0]&&(a[1]??0)<=(b[1]??0);
 for(const track of replay.tracks)for(const a of source.tracks.get(track.id)?.actions||[]){
  if(a.kind!=='melee'&&a.kind!=='fire'||typeof a.clip!=='string')continue;
  const route=weaponBundles.get(a.profileId)?.library?.nativeActionRoutes?.[bodyActionLabel(a)],rows=route&&table.byAnimation.get(route.name);if(!rows)continue;
  for(const row of rows){
   const key=[a.start[0]+Math.round(row.frame*rate/table.framesPerSecond),0];
   if(Array.isArray(a.end)&&at(a.end,key)||Array.isArray(track.end)&&at(track.end,key))continue;
   const centre=sampleTrack?.(track,key[0],{order:Infinity,interpolate:true,staleAfter:Infinity})?.position;if(!centre?.every(Number.isFinite))continue;
   list.push({key,trackId:track.id,centre:[...centre],parts:row.parts.map(p=>({...p,delayTicks:p.delay.map(x=>Math.round(x*rate))})),animation:route.name,frame:row.frame,effect:row.effect,marker:row.marker});
  }
 }
 list.sort((a,b)=>a.key[0]-b.key[0]);damageResponse.blasts={replay,source,bundles:weaponBundles.size,rate,list};return list;
}
// A multi-view tile player's screen flash this presentation (11-27): the main view's damage-response chain (sampleDamageResponse over
// the player's starts, its own playback history) and screenFlashPass; the host draws it over the tile's CHUD (views[].flash). Every
// presentation, so a flash (0.2-1 s) is not left to the tile HUD rotation. HaloPrototype.nativeTileFlash=false: none.
const nativeTileFlashStats={drawn:0,last:null};
function nativeTileScreenFlash(track,clock,order){
 if(window.slicePreview)window.slicePreview.nativeTileFlash=nativeTileFlashStats;
 if(window.HaloPrototype?.nativeTileFlash===false||window.HaloPrototype?.damageResponse===false||!track)return null;
 const damageResponses=nativeImpactScene?.dispatch?.damageResponses??null,damageReplay=(window.HaloHost||window.parent).HALO_REPLAY;
 if(damageResponses?.schema!=='halo3-damage-responses/v1'||!damageReplay?.events||!damageResponse.tables||!directionalDamage?.table)return null;
 // drawPhaseTimings: globalThis.__h3TileFlashParts {timeline|starts|starts-rebuild|sample|pass: [n, ms, max]} (11-28).
 const tfOn=window.HaloPrototype?.drawPhaseTimings===true;let tfT=tfOn?performance.now():0;const tf=k=>{if(!tfOn)return;const now=performance.now(),ms=now-tfT,p=globalThis.__h3TileFlashParts??(globalThis.__h3TileFlashParts={}),x=p[k]??(p[k]=[0,0,0]);x[0]++;x[1]+=ms;if(ms>x[2])x[2]=ms;tfT=now;};
 const timeline=nativeTileTimeline(track);tf('timeline');const startsBefore=tfOn?damageResponse.startsByKey.get(track.id+':'+track.datum):null;
 const rate=data.rate?.value??60,starts=damageResponseStartsFor(track,timeline,damageReplay,damageResponses,rate);tf(tfOn&&starts!==startsBefore?'starts-rebuild':'starts');
 const player=String(track.playerId);let playback=damageResponse.tilePlayback.get(player);if(!playback){playback=new DamageResponsePlayback();damageResponse.tilePlayback.set(player,playback);}
 const {sample}=playback.sample({starts:starts.starts,clock,order,rate,table:directionalDamage.table,tables:damageResponse.tables,rng:playback.rng??={seed:0x12345678}},data.pipeline?.epoch??null);tf('sample');
 const pass=screenFlashPass(sample?.screenFlash??null);tf('pass');if(!pass.drawn)return null;
 nativeTileFlashStats.drawn++;nativeTileFlashStats.last={player,clock,blend:pass.blendMode,color:pass.color,type:pass.type};
 return {blend:pass.blendMode,color:pass.color};
}
function presentDamageScreenFlash(flash){
 const {layers,reason}=screenFlashLayers(flash);damageScreenFlashLayer.hidden=!layers.length;
 [...damageScreenFlashLayer.children].forEach((el,i)=>{const l=layers[i];el.hidden=!l;if(l){el.style.background=l.background;el.style.opacity=String(l.opacity);el.style.mixBlendMode=l.blend;}});
 return {active:layers.length>0,reason,flash,layers};
}
function unpack(base64,Type){const s=atob(base64),a=new Uint8Array(s.length);for(let i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return new Type(a.buffer);}
// The embedded authored path resolves its scene in the MRT/postprocess chain
// and composites a screen-filling quad. Default-framebuffer MSAA therefore
// samples only that quad while making every browser presentation more costly.
const renderer=new T.WebGLRenderer({antialias:!embedded,preserveDrawingBuffer:!embedded||window.HaloPrototype?.preserveDrawingBuffer===true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setClearColor(0x101b29);renderer.localClippingEnabled=true;renderer.outputColorSpace=T.SRGBColorSpace;stage.prepend(renderer.domElement);
// Focused smoke flags arrive after the embedded document has loaded. Allocate
// the opt-in marker on its first enabled draw, never during ordinary startup.
(window.HaloHost||window.parent)?.HaloGraphicsRecovery?.observe(renderer.domElement);
const localWorld=embedded?new LocalWorld(renderer,window.HALO_MAP.sourceMapHash,()=>{if(localWorld?.scene!==worldTickScene){worldTickScene=localWorld?.scene??null;worldTick.invalidate('scene');}if(window.slicePreview?.ready)(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready'));}):null;
const foregroundPass=new FirstPersonForegroundPass();
// Representation first-person body (native-first-person-body.js); HaloPrototype.firstPersonBody=false opts out.
// The first-person body hangs from the position the camera stands on. The unit rig is posed at the film row's position;
// the camera stands on the simulated player position (nativePlayerPosition) when there is one. halo3.dll takes both from
// the one unit position, so the body's nodes move by the difference (Cyberdyne 6eef7f40 owner, 5590-5672 against the
// recording: pelvis height under the camera off by up to +0.09 and -0.28 before, within 0.04 after).
function setFirstPersonBodyOffset(actor,clock,own,rigPosition){
 actor.firstPersonBodyOffset=own&&rigPosition&&window.HaloPrototype?.firstPersonBodyOffset!==false?{clock,delta:[own[0]-rigPosition[0],own[1]-rigPosition[1],own[2]-rigPosition[2]]}:null;
}
function firstPersonBodyOffset(actor,clock){const o=actor?.firstPersonBodyOffset;return o&&o.clock===clock?o.delta:null;}
const firstPersonBody=new NativeFirstPersonBody({createRig:data=>model(data),enabled:window.HaloPrototype?.firstPersonBody!==false});
let machineScene=null,machineLocal=null,machineAssets=null,machineError=null;
// Machines as obstacles for rebuilt shots (slice/machine-collision.js): the machine scene's triangles in the pose of the shot's
// tick, the device state from this frame's own film accessors (built on the first query). A new machine scene drops the shot
// paths and map impacts resolved without it. HaloPrototype.machineShotCollision=false restores the map-only tests.
let machineCollision=null,machineCollisionFor=null,machineCollisionError=null,machineMaskStatus=null;
function nativeMachineCollision(){
 if(!machineScene?.rows.length||!machineAssets||window.HaloPrototype?.machineShotCollision===false)return null;
 if(machineCollisionFor!==machineScene){machineCollisionFor=machineScene;machineCollision=null;machineCollisionError=null;
  try{const replay=(window.HaloHost||window.parent).HALO_REPLAY;if(!replay)throw Error('Replay unavailable');const accessors=createNativeFilmAccessors(replay,{deviceAssets:machineAssets});machineCollision=new MachineCollision(machineScene,machineStateSource(accessors));
   // Every machine's baked shape leaves the collision map mesh (applyEnvironmentGeometry reads the mask): a moved machine is not
   // there, a machine the film never creates is nowhere. Map rays meet the presented pose instead (machineRaycast below).
   // HaloPrototype.machineMapCollision=false keeps the baked shapes.
   mapMesh.updateMatrixWorld();const started=performance.now(),mask=window.HaloPrototype?.machineMapCollision===false?null:machineBakedMask(machineScene,geom.attributes.position.array,geom.index.array,mapMesh.matrixWorld.elements);
   if(mask)mapMesh.userData.machineMask=mask;else delete mapMesh.userData.machineMask;machineMaskStatus=mask?{rows:mask.rows,triangles:mask.triangles,wanted:mask.wanted,ms:Math.round(performance.now()-started),rayHits:0}:null;
   mapMesh.userData.machineRaycast=machineRaycast;
  }catch(error){machineCollisionError=error.message;}
  if(machineCollision)requestMachinePhysics(machineScene);
  window.slicePreview.machineCollision={get status(){return machineCollision?{ready:true,physics:machinePhysicsStatus,bakedMask:machineMaskStatus,corpseBodiesError:machineBodiesError,...machineCollision.stats}:{ready:false,error:machineCollisionError};}};}
 return machineCollision;
}
// Map rays of the current frame (camera boom, visibility probes) against the machines as presented. A ray that belongs to
// another tick (a rebuilt shot) sets machineRaySkip and asks MachineCollision.segment for its own tick.
let machineRaySkip=false;const machineRayInverse=new T.Matrix4();
function machineRaycast(raycaster,hits){
 if(machineRaySkip||!machineCollision||machineCollisionFor!==machineScene||!mapMesh.userData.machineMask)return;
 const o=raycaster.ray.origin,d=raycaster.ray.direction,far=Number.isFinite(raycaster.far)?raycaster.far:1e5,hit=machineCollision.presented([o.x,o.y,o.z],[o.x+d.x*far,o.y+d.y*far,o.z+d.z*far]);
 if(!hit||hit.distance<raycaster.near)return;machineMaskStatus.rayHits++;
 // face.normal is mesh-local, as the map's own hits carry it.
 hits.push({distance:hit.distance,point:new T.Vector3(...hit.position),object:mapMesh,faceIndex:-1,face:{normal:new T.Vector3(...hit.normal).transformDirection(machineRayInverse.copy(mapMesh.matrixWorld).invert())}});
}
let machineSceneSerial=0,machineBodiesError=null;
// Player support on a machine is its physics model's shapes, not its render mesh (machine-physics-shapes.js): the models come
// from the native physics helper once per map, after which the machine collision is replaced by one that carries them (a new
// object, so the grounding timelines and the owner's motion built on the render triangles are dropped).
// HaloPrototype.machinePhysicsSupport=false keeps the render triangles. Status: slicePreview.machineCollision.status.physics.
let machinePhysicsModels=null,machinePhysicsStatus=null;
function requestMachinePhysics(scene){
 machinePhysicsStatus=null;
 if(window.HaloPrototype?.machinePhysicsSupport===false)return;
 const apply=models=>{
  if(machineScene!==scene||machineCollisionFor!==scene||!machineCollision||scene.disposed)return;
  try{const rows=machinePhysicsRows(scene,models);machinePhysicsStatus={models:models.length,rows:rows.length,triangles:rows.reduce((k,r)=>k+r.shapes.reduce((q,x)=>q+x.positions.length/9,0),0)};
   if(rows.length)machineCollision=new MachineCollision(scene,machineCollision.stateAt).setPhysics(rows);}
  catch(error){machinePhysicsStatus={error:String(error?.message??error)};}
 };
 machinePhysicsStatus={loading:true};
 if(!placedPhysicsModels(apply,error=>{machinePhysicsStatus={error};},true))machinePhysicsStatus=null;
}
// A map's placed-object physics models: one read per map through the native physics helper, shared by the machine rows above
// and the placed scenery support below. A failed read is kept (and answered at once) until a caller asks again with retry.
// Returns false when the read cannot be made here (no host bridge, no replay).
function placedPhysicsModels(apply,fail,retry=false){
 const host=window.HaloHost||window.parent,desktop=host.MCCDesktop,replay=host.HALO_REPLAY,mapSha256=replay?.map?.sha256;
 if(!desktop?.native||!mapSha256||!Number.isInteger(replay?.rate?.value))return false;
 let entry=machinePhysicsModels;
 if(entry?.map===mapSha256&&!(retry&&entry.error)){if(entry.models)apply(entry.models);else if(entry.error)fail(entry.error);else entry.waiting.push([apply,fail]);return true;}
 entry=machinePhysicsModels={map:mapSha256,models:null,error:null,waiting:[[apply,fail]]};
 fetchPlacedPhysicsModels(desktop.native,{filmId:new URL(host.location.href).searchParams.get('film'),tickRate:replay.rate.value,mapSha256}).then(models=>{entry.models=models;for(const [f] of entry.waiting.splice(0))f(models);},
  error=>{entry.error=String(error?.message??error);for(const [,f] of entry.waiting.splice(0))f(entry.error);});
 return true;
}
// Placed scenery a player stands on (machine-physics-shapes.js placedPhysicsTriangles): the physics shapes of every scenery
// placement the map pass draws (a baked part that the mesh's enabled mask keeps: the game creates it and no film object
// replaced it), in world space. The structure collision holds none of them, so a player on Blackout's wall shelves had no
// floor: the motor called them airborne and the film owner's simulated body sank through the shelf.
// Rebuilt when the enabled mask changes; the key names the set for the pose worker (machineSupportTag).
// HaloPrototype.placedPhysicsSupport=false leaves it out. Status: slicePreview.placedSupport().
let placedSupportState=null;
function placedPhysicsSupport(){
 if(window.HaloPrototype?.placedPhysicsSupport===false)return null;
 const mapSha256=(window.HaloHost||window.parent).HALO_REPLAY?.map?.sha256;if(!mapSha256)return null;
 let s=placedSupportState;
 if(!s||s.map!==mapSha256)s=placedSupportState={map:mapSha256,requested:false,models:null,rangeKey:undefined,support:null,status:null};
 if(!s.requested){
  const available=placedPhysicsModels(models=>{if(placedSupportState===s){s.models=models;s.rangeKey=undefined;}},error=>{if(placedSupportState===s)s.status={error};});
  if(available){s.requested=true;if(!s.models&&!s.status)s.status={loading:true};}
 }
 // Scenery the machine scene poses (hinged: Blackout's lockers) is left to it: its shapes follow the hinges there.
 const rangeKey=machineSceneSerial+'|'+(mapMesh.userData.environmentRangeKey??'');
 if(s.models&&s.rangeKey!==rangeKey){
  s.rangeKey=rangeKey;
  try{
   const posed=new Set((machineScene?.rows||[]).filter(row=>row.block==='scenery').map(row=>row.placement.index));
   const first=new Map();for(const p of mapData.scenarioObjectGeometry?.parts||[])if(p.scenarioPlacement?.kind==='scenery'&&!first.has(p.scenarioPlacement.index))first.set(p.scenarioPlacement.index,p.start/3);
   const enabled=mapMesh.userData.triangleEnabled;
   const built=placedPhysicsTriangles(s.models,{kinds:['scenery'],placed:(kind,index)=>{const t=first.get(index);return t!==undefined&&!posed.has(index)&&(typeof enabled!=='function'||enabled(t)!==false);}});
   let h=2166136261;const bits=new Uint32Array(built.positions.buffer,0,built.positions.length);for(let i=0;i<bits.length;i++){h^=bits[i];h=Math.imul(h,16777619)>>>0;}
   const key=built.placements+'.'+built.positions.length/9+'.'+h.toString(16);
   if(s.support?.key!==key)s.support=createPlacedSupport(built.positions,key);
   s.status={models:s.models.length,placements:built.placements,triangles:built.positions.length/9,skipped:built.skipped,key};
  }catch(error){s.support=null;s.status={error:String(error?.message??error)};}
 }
 return s.support;
}
const machineSupportRows=()=>window.HaloPrototype?.machineSupport!==false&&!!nativeMachineCollision();
// Rows of the support world, and how many of them stand on physics shapes: both realms name the same world by it.
// The placed scenery support rides the same key and export ('s' + its key; actor-pose-host.js setMachineSupport).
// The authored crates' baked triangles too ('c' + their key; actor-pose.js authoredCrateExport); HaloPrototype.crateTriangleExport=false leaves the worker its crate models.
const crateTriangleExport=()=>window.HaloPrototype?.crateTriangleExport===false?null:actorPose.authoredCrateExport();
const machineSupportTag=()=>{const placed=placedPhysicsSupport(),crates=crateTriangleExport();return (machineSupportRows()?machineScene.rows.length+(machineCollision?.physicsRows?'p'+machineCollision.physicsRows:''):0)+(placed?'s'+placed.key:'')+(crates?'c'+crates.key:'');};
const machineSupportKey=()=>machineSceneSerial+':'+machineSupportTag();
function machineSceneChanged(){
 machineSceneSerial++;
 if(!machineScene?.rows.length)return;
 try{replayOverlays?.localProjectiles?.cache.clear();if(nativeImpactScene?.timelineKey)nativeImpactScene.timelineKey=null;}catch{/* not created yet: nothing was resolved without the machines */}
}
function updateNativeMachines(local,frame){
 const assets=frame?.assets??null;
 if(local!==machineLocal||assets!==machineAssets){
  machineScene?.dispose();machineScene=null;try{delete mapMesh.userData.machineMask;delete mapMesh.userData.machineRaycast;}catch{}machineMaskStatus=null;machineLocal=local;machineAssets=assets;machineError=null;
  if(local&&assets)try{machineScene=new NativeMachineScene(local,assets);}catch(error){machineError=error.message;}
   machineSceneChanged();
 }
 nativeMachinesSent.current=machineScene;
 return machineScene?.update(frame)??{ready:false,bound:0,animated:0,diagnostics:machineError?[{reason:machineError}]:[]};
}
window.addEventListener('pagehide',()=>machineScene?.dispose(),{once:true});
window.addEventListener('pagehide',()=>localWorld?.dispose(),{once:true});
const scene=new T.Scene(),camera=new T.PerspectiveCamera(46,1,.025,180),visibleWorldUpdated=new Set();camera.up.set(0,0,1);
let sentinelForeground=null,eliteSourceAlbedo=null;
window.addEventListener('pagehide',()=>{sentinelForeground?.dispose();eliteSourceAlbedo?.dispose();},{once:true});
const replayOverlays=embedded?new ReplayOverlays(scene):null;
// Opt-in call attribution for camera-dependent submission spikes. The renderer
// method remains untouched during ordinary playback.
let drawCallOriginal=null,drawCallCapture=null,drawCallPhase='setup';
const drawCallSphere=new T.Sphere(),drawCallView=new T.Vector3();
const drawCallRadiusBins=['<0.5','<1','<2','<4','>=4','instanced','unbounded'];
function drawCallRoot(object){let root=object;while(root.parent&&root.parent!==scene)root=root.parent;return root;}
function groundWeaponRadiusBin(camera,geometry,object){
 if(object.isInstancedMesh)return 'instanced';
 if(!geometry?.boundingSphere)geometry?.computeBoundingSphere?.();
 if(!geometry?.boundingSphere||!object.matrixWorld||!camera?.projectionMatrix)return 'unbounded';
 drawCallSphere.copy(geometry.boundingSphere).applyMatrix4(object.matrixWorld);
 drawCallView.copy(drawCallSphere.center).applyMatrix4(camera.matrixWorldInverse);
 const height=renderer.domElement.height,verticalScale=Math.abs(camera.projectionMatrix.elements[5]);
 const nearDepth=-drawCallView.z-drawCallSphere.radius;
 const pixels=camera.isPerspectiveCamera?nearDepth>0?drawCallSphere.radius*verticalScale*height/(2*nearDepth):Infinity:
  camera.isOrthographicCamera?drawCallSphere.radius*verticalScale*height/2:Infinity;
 return pixels<.5?'<0.5':pixels<1?'<1':pixels<2?'<2':pixels<4?'<4':'>=4';
}
function groundWeaponInstance(object){let root=object;const group=replayOverlays?.groundWeapons.group;while(root.parent&&root.parent!==group)root=root.parent;return root;}
function drawCallCategory(object){
 const root=drawCallRoot(object);
 if(root===replayOverlays?.environment.models?.group)return 'environment-models';
 if(root===replayOverlays?.groundWeapons.group)return 'ground-weapons';
 if(root===replayOverlays?.vehicles.group)return 'vehicles';
 if(root===replayOverlays?.group)return 'replay-effects';
 for(const actor of actors){if(root===actor.rig.root)return 'player-bodies';if(root===actor.capsule?.root)return 'player-capsules';}
 if(root===fp?.root)return 'first-person-arms';
 if(root===fpGun?.root)return 'first-person-weapon';
 if(root===mapMesh)return 'map-fallback';
 return root.name||`${root.type||'Object3D'}#${root.id}`;
}
function beginDrawCallAttribution(clock){
 if(window.HaloPrototype?.drawCallAttribution!==true){
  if(drawCallOriginal){renderer.renderBufferDirect=drawCallOriginal;drawCallOriginal=null;}
  drawCallCapture=null;return;
 }
 if(!drawCallOriginal){
  drawCallOriginal=renderer.renderBufferDirect;
  renderer.renderBufferDirect=function(camera,renderScene,geometry,material,object,group){
   if(drawCallCapture){
    const category=drawCallCategory(object),model=material?.userData?.nativeMaterial?.model||'(no native model)',phase=drawCallPhase;
    for(const [map,key] of [[drawCallCapture.categories,category],[drawCallCapture.models,model],[drawCallCapture.phases,phase]])map.set(key,(map.get(key)||0)+1);
    if(category==='ground-weapons'&&phase==='world'){
     const bin=groundWeaponRadiusBin(camera,geometry,object),entry=drawCallCapture.groundWeaponRadius.get(bin);
     const instance=groundWeaponInstance(object);entry.calls++;entry.instances.add(instance.id);
     drawCallCapture.groundWeaponInstances.set(instance.id,(drawCallCapture.groundWeaponInstances.get(instance.id)||0)+1);
    }
    drawCallCapture.calls++;
   }
   return drawCallOriginal.call(this,camera,renderScene,geometry,material,object,group);
  };
 }
 drawCallCapture={clock,calls:0,categories:new Map(),models:new Map(),phases:new Map(),groundWeaponRadius:new Map(drawCallRadiusBins.map(bin=>[bin,{calls:0,instances:new Set()}])),groundWeaponInstances:new Map()};drawCallPhase='setup';
}
function groundWeaponLightingBuckets(capture){
 const weapons=replayOverlays?.groundWeapons,lighting=localWorld?.authoredPlayback?.objects;
 if(!weapons||!lighting)return null;
 const buckets=new Map();let renderedInstances=0,unboundInstances=0;
 for(const instance of weapons.instances.values()){
  const calls=capture.groundWeaponInstances.get(instance.id);if(!calls)continue;renderedInstances++;
  let material=null;instance.traverse(object=>{
   if(material||!object.isMesh)return;
   for(const group of object.geometry?.groups||[]){const candidate=Array.isArray(object.material)?object.material[group.materialIndex]:object.material;if(candidate?.visible!==false){material=candidate;break;}}
  });
  const entry=material&&lighting.entries.get(material),u=entry?.uniforms;
  if(!u){unboundInstances++;continue;}
  // Equality of this first material's live probe state is necessary for exact
  // shared-material instancing, though other material uniforms may still differ.
  const probe=u.objectProbeEnabled.value;
  const dynamic=[probe,probe?Array.from(u.objectSH.value):null,probe?u.objectDirection.value.toArray():null,probe?u.objectIntensity.value.toArray():null,
   u.objectEnvironment.value,u.objectCube.value?.uuid??null,u.objectColors.value.map(color=>color.toArray()),u.objectIllumIntensity.value,material.color?.toArray(),material.opacity];
  const path=weapons.instanceInputs.get(instance)?.path??'unknown',key=path+'|'+JSON.stringify(dynamic);
  let bucket=buckets.get(key);if(!bucket){bucket={path,instances:0,calls:0,maxInstanceCalls:0};buckets.set(key,bucket);}
  bucket.instances++;bucket.calls+=calls;bucket.maxInstanceCalls=Math.max(bucket.maxInstanceCalls,calls);
 }
 const repeated=[...buckets.values()].filter(bucket=>bucket.instances>1).sort((a,b)=>b.calls-a.calls);
 return {renderedInstances,unboundInstances,uniqueLightingBuckets:buckets.size,repeatedBuckets:repeated.length,
  repeatedInstances:repeated.reduce((sum,bucket)=>sum+bucket.instances,0),possibleCallSavingsUpperBound:repeated.reduce((sum,bucket)=>sum+bucket.calls-bucket.maxInstanceCalls,0),topRepeated:repeated.slice(0,12)};
}
function finishDrawCallAttribution(){
 if(!drawCallCapture)return;
 const capture=drawCallCapture;drawCallCapture=null;
 const entries=map=>[...map].sort((a,b)=>b[1]-a[1]);
 window.slicePreview.drawCallAttribution={clock:capture.clock,calls:capture.calls,categories:entries(capture.categories).slice(0,32),models:entries(capture.models).slice(0,24),phases:entries(capture.phases),groundWeaponRadius:[...capture.groundWeaponRadius].map(([bin,result])=>({bin,calls:result.calls,instances:result.instances.size})),groundWeaponLighting:groundWeaponLightingBuckets(capture)};
}
const shieldCollapse=new ShieldCollapseEffects(scene,camera);
window.addEventListener('pagehide',()=>shieldCollapse.dispose(),{once:true});
const equipmentScene=embedded?new EquipmentScene(scene,()=>{worldTick.invalidate('equipment');(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready'));}):null;
let particleCatchUp=0;
const nativeImpactScene=embedded?new NativeImpactScene(scene,()=>{worldTick.invalidate('impact-effects');(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready'));}):null;
// Unrecorded map shot hits need the shot assets and projectile responses before the impact
// timeline (and its retained effect pools) is built. Resolved after those load, or on failure.
let resolveMapShotSource;const mapShotSourceReady=new Promise(resolve=>{resolveMapShotSource=resolve;});
// Screen effects of non-biped object effects (damage section responses, crate attachments).
const objectScreenEffects=embedded?new ObjectScreenEffects():null;
// Particles of the same recorded damage section responses (crate, vehicle and equipment explosions).
const nativeObjectResponseScene=embedded?new NativeObjectResponseScene(scene):null;let pushedResponseSounds=null,pushedBlastSounds={body:null,first:null},effectBlastSet={body:null,first:null,list:[]};
window.addEventListener('pagehide',()=>nativeObjectResponseScene?.dispose(),{once:true});
const nativeFiringScene=embedded?new NativeFiringScene(scene):null;
// Weapon object-attachment effects (energy sword blade): native-attachment-effects.js.
const nativeAttachmentScene=embedded?new NativeAttachmentEffectScene(scene):null;
window.addEventListener('pagehide',()=>nativeAttachmentScene?.dispose(),{once:true});
// Biped object-attachment effects (the Bungie chest's flaming helmet): unit-attachment-effects.js.
const unitAttachmentScene=embedded?new UnitAttachmentEffectScene(scene):null;
window.addEventListener('pagehide',()=>unitAttachmentScene?.dispose(),{once:true});
// D-2b biped hits: H3EK collision models + projectile responses (build-biped-collision.cjs).
const nativeObjectHitScene=embedded?new NativeObjectHitScene(scene):null;let bipedCollision=null,objectHitTracks=null;
const bipedCollisionReady=nativeObjectHitScene?fetch('assets/biped-collision.json').then(r=>r.ok?r.json():null,()=>null).then(d=>{bipedCollision=d?.schema==='halo3-biped-collision/v2'?d:null;}):Promise.resolve();
window.addEventListener('pagehide',()=>nativeObjectHitScene?.dispose(),{once:true});
// Biped footstep effects (native-footstep-scene.js); opt out with HaloPrototype.footstepEffects=false.
const nativeFootstepScene=embedded?new NativeFootstepScene(scene):null;
// The whole-film footstep build starts once a draw has passed the load gates (first picture).
let footstepBuildReleased=false;
window.addEventListener('pagehide',()=>nativeFootstepScene?.dispose(),{once:true});
const effectPreparation=new EffectPreparation(renderer,()=>{worldTick.invalidate('effect-resources');(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready'));},{prepareSources:async check=>{
 // The impact dispatch loads after the map; firing shares those exact textures.
 // Wait for that source before collecting retained shader/texture holders.
 for(;;){const loading=nativeImpactScene?.readyPromise;await loading;check();if(nativeImpactScene?.readyPromise===loading)break;}
 await mapShotSourceReady;check();
 const replay=(window.HaloHost||window.parent).HALO_REPLAY;
 nativeImpactScene?.buildTimeline(replay?.events,replay);
 nativeFiringScene?.sync(nativeImpactScene,replay?.events,replay?.tracks,data.recorderFire?.allShots??null);
 nativeAttachmentScene?.sync(nativeImpactScene,replay);unitAttachmentScene?.sync(nativeImpactScene,replay);
 await bipedCollisionReady;check();
 nativeObjectHitScene?.sync(nativeImpactScene,replay,bipedCollision,replayOverlays.nativeShots?.data,replayOverlays.nativeShots?.weaponTags,replayOverlays.recorderShots??null,replayOverlays.localProjectiles??null);
 await nativeFootstepScene?.loadProfiles();check();
 nativeFootstepScene?.sync(nativeImpactScene,replay,{collision:livingCollision(),eliteBundle:eliteReferencePose,airborneState:bodyAirborne,deferred:window.HaloPrototype?.deferredFootsteps!==false,hold:true});
 nativeObjectResponseScene?.sync(nativeImpactScene,replay,recordedObjectPose(replay,(window.HaloHost||window.parent).HaloVisibleVehicleTimeline));
 const sources=[];
 for(const owner of [nativeImpactScene,nativeFiringScene,nativeAttachmentScene,unitAttachmentScene,nativeObjectHitScene,nativeFootstepScene,nativeObjectResponseScene]){
  await owner?.prepareResources();check();const s=owner?.resourcePreparation;
  if(s)sources.push({owner:owner.constructor.name,status:s.status,layers:s.layers,planned:s.planned,created:s.created,limitedLayers:s.limitedLayers,work:s.work});
 }
 return sources;
}});
window.addEventListener('pagehide',()=>effectPreparation.dispose(),{once:true});
// Effect resources kept prepared while the film is stopped (12-17). A change of the effect sources (the footstep timeline that is
// built in the background after a film opens, an equipment source) makes the next draw prepare them again: ~120 ms, most of it
// the check of every material. Stopped, nothing draws, so that draw was the next thing the user did: the First Person click
// right after a film opened took ~200 ms to its picture. The same request the draw makes (ensure, with the draw's own scene
// and camera) is made here every 300 ms while the transport is stopped, so the work is done when it arises.
// HaloPrototype.effectKeepReady=false: prepared by the next draw. Status: slicePreview.effectKeepReady.
const effectKeepReady={checks:0,restarts:0,errors:0,last:null};
if(embedded){const timer=setInterval(()=>{
 if(window.HaloPrototype?.effectKeepReady===false||!data||!localWorld?.scene||document.hidden||(window.HaloHost||window.parent).HaloTransport?.running)return;
 try{effectKeepReady.checks++;const before=effectPreparation.restarts??0;effectPreparation.ensure(localWorld,equipmentScene,scene,camera);
  if((effectPreparation.restarts??0)!==before){effectKeepReady.restarts++;effectKeepReady.last=effectPreparation.restart??null;}}catch{effectKeepReady.errors++;}
 window.slicePreview.effectKeepReady=effectKeepReady;
},300);window.addEventListener('pagehide',()=>clearInterval(timer),{once:true});}
const camoPass=embedded?new NativeCamoPass(renderer,scene,camera):null;
window.addEventListener('pagehide',()=>camoPass?.dispose(),{once:true});
const placedEffects=embedded?new PlacedEffects(scene,()=>{worldTick.invalidate('placed-effects');(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready'));}):null;
window.addEventListener('pagehide',()=>{equipmentScene?.dispose();placedEffects?.dispose();},{once:true});
window.addEventListener('pagehide',()=>nativeFiringScene?.dispose(),{once:true});
window.addEventListener('pagehide',()=>nativeImpactScene?.dispose(),{once:true});
// The map keeps its baked lighting and authored postprocess. The ambient light
// also covers replay meshes whose opt-in object probe cannot be resolved. Bound
// object shaders replace Three's lighting, so they do not receive this fill.
if(embedded)scene.add(new T.AmbientLight(0xffffff,2));
if(!embedded){scene.add(new T.HemisphereLight(0xc7e5ff,0x53646a,2.4));const sun=new T.DirectionalLight(0xffe5bd,3);sun.position.set(8,-5,25);scene.add(sun);const fill=new T.DirectionalLight(0x8edfff,1.8);fill.position.set(-10,5,15);scene.add(fill);}
const clip=new T.Plane(v(0,0,-1),100),foreground=new T.Plane(v(0,0,1),100);const mapData=window.HALO_MAP,geom=new T.BufferGeometry();geom.setAttribute('position',new T.BufferAttribute(unpack(mapData.positions,Float32Array),3));geom.setIndex(new T.BufferAttribute(unpack(mapData.indices,Uint32Array),1));geom.computeVertexNormals();
const mapMesh=new T.Mesh(geom,new T.MeshStandardMaterial({color:0x405466,roughness:.93,side:T.DoubleSide,clippingPlanes:[clip,foreground]}));scene.add(mapMesh);
const fullMapPlanes=[],ceilingPlanes=[clip],inspectionPlanes=[clip,foreground];
function configureMapCameraClipping(death){
 // A finite plane constant never disables clipping: maps can extend beyond
 // +/-100. Follow, first person and death cameras must retain the full world.
 const planes=data.orbitCamera||data.followCamera||death||view==='first'?fullMapPlanes:view==='third'?inspectionPlanes:ceilingPlanes;
 for(const material of Array.isArray(mapMesh.material)?mapMesh.material:[mapMesh.material])material.clippingPlanes=planes;
 // Follow must use the same projection range as its parent camera. Reset the
 // animated defaults on exit so changing modes cannot retain stale depth values.
 // The animated views use render_camera_build's z_far (10240, 1808AC414): the former
 // 180 culled scenery native draws, e.g. Standoff's sky-attached dishes 365-560 units out.
 camera.near=data.followCamera?(data.followCamera.near??.1):.025;
 // Follow, 3rd person and free camera take the same z_far unless the parent names one: the host draws the sky parts with this
 // projection (no sky depth range of its own), so the former 250 clipped the whole sky and distant map geometry away.
 camera.far=data.followCamera?.far??NATIVE_CAMERA.zFar;
}
const particleDepth=embedded?new NativeParticleDepth(renderer,scene,camera,mapMesh):null;
const weaponViewfinder=new WeaponViewfinder(renderer,scene,camera,mapMesh),mapViewfinders=new MapViewfinders();
window.addEventListener('pagehide',()=>weaponViewfinder.dispose(),{once:true});
window.addEventListener('pagehide',()=>particleDepth?.dispose(),{once:true});
const mapCollision=new MapCollision(mapMesh,accelerateMapRaycast(mapMesh,T));
// Impact decals clip the map collision triangles around each impact (native-decals.js): the
// native BSP collision the shot hits were resolved on when the scene has it, else the map mesh.
const decalTriangles={data:new Float64Array(9*1024),count:0};
const nativeDecals=embedded?new NativeDecals(scene,(center,radius)=>{
 const native=nativeImpactScene?.mapCollision;
 if(native){const box=new T.Box3().setFromCenterAndSize(v(...center),v(2*radius,2*radius,2*radius)),out=decalTriangles;out.count=0;native.tree.queryTriangles(box,(a,b,c)=>{
   let o=out.count++*9,d=out.data;if(o+9>d.length){const grown=new Float64Array(d.length*2);grown.set(d);out.data=d=grown;}
   d[o]=a.x;d[o+1]=a.y;d[o+2]=a.z;d[o+3]=b.x;d[o+4]=b.y;d[o+5]=b.z;d[o+6]=c.x;d[o+7]=c.y;d[o+8]=c.z;});return out;}
 mapMesh.updateMatrixWorld();const world=mapMesh.matrixWorld,box=new T.Box3().setFromCenterAndSize(v(...center),v(2*radius,2*radius,2*radius)).applyMatrix4(world.clone().invert()),triangles=[];
 mapCollision.tree.queryTriangles(box,(a,b,c)=>triangles.push([a,b,c].map(p=>p.clone().applyMatrix4(world).toArray())));return triangles;
},(position,normal)=>{
 // Pre-lighting decal light: the object-lighting static query (already loaded for this map)
 // sampled at the decal, evaluated by the native diffuse SH routine (Halo3Probes 26ad1c).
 const playback=localWorld?.authoredPlayback;if(!playback)return null;
 const objects=playback.objects,state=objects?.status?.state,P=(window.HaloHost||window.parent).Halo3Probes;
 if(!objects||state!=='loading'&&state!=='ready'||typeof P?.evaluateDiffuse!=='function')return 'unavailable';
 if(!objects.queries)return state==='ready'?'unavailable':null;
 if(typeof objects.queries.sampleSurface!=='function')return 'unavailable';
 let probe;try{probe=objects.queries.sampleSurface(position,normal);}catch{return 'miss';}
 return probe?.sh?[0,1,2].map(c=>Math.max(P.evaluateDiffuse(probe.sh[c],normal),0)):'miss';
},renderer):null;
window.addEventListener('pagehide',()=>nativeDecals?.dispose(),{once:true});
const textures=new Map(),loader=new T.TextureLoader(),texturePromises=[];let sourceModelBases={entries:{}},rifleCompass=null;
// Additive self-illumination quads (first-person displays): H3EK self_illumination_fx calc_self_illumination_simple_with_alpha_mask_ps
// scales the glow by the self-illum map's alpha (result.rgb *= result.a * intensity); option 8 of the self_illumination category
// (options[6]). Source-alpha on the additive blend applies that mask (the assault rifle's display plate added its whole backlight
// at full strength under One/One, washing the ammo counter's cyan). simple (1) and the others keep One.
function nativeSelfIllumBlendSrc(native){return native?.options?.[6]===8?T.SrcAlphaFactor:T.OneFactor;}
// Host-drawn native view (12-12, frame retirement stage A): the host renderer loads these model images itself, by the URL
// nativeViewTextureSourceOf reads (image.src), so three keeps no GL copy and the decoded image is let go once loaded. The
// texture turns external (three binds nothing, never uploads) and userData.hostTexture keeps it eligible for the object pass:
// the rule the object-lighting textures follow (native-material-resources.js hostOwned), under the host-drawn map's condition
// (local-world.js). Opt-out HaloPrototype.hostModelTextures=false. HaloPrototype.hostModelTexturesCheck=true keeps the uploads
// and slicePreview.hostModelTextureCheck() compares, per model texture, the object pass's eligibility, class key and the
// host's file name against the host-owned form.
function hostModelTexturesOn(){const p=window.HaloPrototype;
 return p?.nativeView===true&&p?.nativeViewMirror!==true&&p?.nativeTiles!==false&&p?.hostDrawnMap!==false&&p?.hostModelTextures!==false&&p?.hostModelTexturesCheck!==true;}
function hostModelImage(image){return image&&image.width>0&&image.height>0&&typeof image.src==='string'?{src:image.src,width:image.width,height:image.height,data:null}:null;}
function hostOwnModelTexture(tex){const image=hostModelImage(tex.image);if(!image)return;tex.isExternalTexture=true;tex.userData.hostTexture=true;tex.image=image;hostModelTextureStats.owned++;}
const hostModelTextureStats={owned:0};
function hostModelTextureCheck(){
 const pass=localWorld?.authoredPlayback?.world?.bindless,out={textures:textures.size,compared:0,uploaded:0,skipped:{},differ:[]};if(!pass)return {error:'no object pass'};
 for(const tex of textures.values()){const image=hostModelImage(tex.image);if(!image){out.skipped.noImage=(out.skipped.noImage||0)+1;continue;}
  if(!pass.renderer.properties.get(tex)?.__webglTexture){out.skipped.notUploaded=(out.skipped.notUploaded||0)+1;continue;}out.uploaded++;
  const host=Object.create(tex);host.userData={...tex.userData,hostTexture:true};Object.defineProperty(host,'image',{value:image});
  const a={why:pass.textureEligibility(tex),key:pass.classKeyOf(tex),file:nativeViewTextureSource(tex)?.file??null},b={why:pass.textureEligibility(host),key:pass.classKeyOf(host),file:nativeViewTextureSourceOf(host,tex.colorSpace==='srgb',null,null,null)?.file??null};
  out.compared++;if(a.why!==b.why||a.key!==b.key||a.file!==b.file)out.differ.push({src:image.src.slice(-60),a,b});}
 out.differ=out.differ.slice(0,20).concat(out.differ.length>20?[{more:out.differ.length-20}]:[]);return out;}
function texture(file,colorSpace=T.SRGBColorSpace,tiling=[1,1]){if(!file)return null;const key=JSON.stringify([file,colorSpace,tiling]);if(!textures.has(key)){let resolve;texturePromises.push(new Promise(r=>resolve=r));const load=into=>loader.load('assets/'+file,t=>{if(into){into.image=t.image;into.needsUpdate=true;t=into;}if(hostModelTexturesOn())hostOwnModelTexture(t);resolve();},undefined,resolve);let tex;
 // Host-drawn native view, PNG: the host loads the image itself and only its size is kept here (hostOwnModelTexture), so the
 // size comes from the file's header (image-sizes.js) and the image is neither downloaded nor decoded. No answer: loaded as before.
 if(hostModelTexturesOn()&&file.endsWith('.png')&&window.HaloImageSizes?.enabled){tex=new T.Texture();window.HaloImageSizes.of('assets',file).then(size=>{if(!size){load(tex);return;}
  tex.image={src:new URL('assets/'+file,location.href).href,width:size[0],height:size[1],data:null};tex.needsUpdate=true;tex.isExternalTexture=true;tex.userData.hostTexture=true;hostModelTextureStats.owned++;hostModelTextureStats.sized=(hostModelTextureStats.sized||0)+1;resolve();});}
 else tex=load(null);
 tex.colorSpace=colorSpace;tex.repeat.fromArray(tiling);tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.anisotropy=renderer.capabilities.getMaxAnisotropy();textures.set(key,tex);}return textures.get(key);}
// Exported Halo UVs retain DirectX top-origin V, matching the DDS bitmap rows.
// Lazy weapon/arm rigs reuse these images, including the current player bodies.
// Only an orientation change invalidates their upload; touching an already
// configured texture forces all its users to upload it again during playback.
function modelTexture(...args){const tex=texture(...args);if(tex&&tex.flipY!==false){tex.flipY=false;tex.needsUpdate=true;}return tex;}
function warmModelTextures(data){
 const used=new Set(data.meshes.flatMap(mesh=>mesh.groups.map(group=>group.material)));
 data.materials.forEach((material,index)=>{if(material.preload)used.add(index);});
 data.materials.forEach((material,index)=>{
  if(used.has(index))modelTexture(material.baseMap?.file||material.texture,T.SRGBColorSpace,material.baseMap?.tiling);
  if(used.has(index)&&material.normalMap)modelTexture(material.normalMap.file,T.NoColorSpace,material.normalMap.tiling);
  if(material.nativeShader?.selfIllum)modelTexture(material.nativeShader.selfIllum.file,T.SRGBColorSpace,material.nativeShader.selfIllum.transform.slice(0,2));
 });
}
const prototypeFlags=window.HaloPrototype||{};
const prototypeGeometry=new ModelGeometryPool(T,unpack);
const coalesceSpartanBody=data=>prototypeFlags.geometryMerge!==false&&data.tag==='objects\\characters\\masterchief\\mp_masterchief\\mp_masterchief';
const eliteBodyTag='objects\\characters\\elite\\mp_elite\\mp_elite';
window.HaloPrototypeDiagnostics={geometry:prototypeGeometry.stats};
window.addEventListener('pagehide',()=>prototypeGeometry.dispose(),{once:true});
function model(data,color=0xffffff){
 const basis=data.nativeModelBasis;
 if(basis&&basis.meshes.length!==data.meshes.length)throw Error('Authored model basis mesh count changed');
 const root=new T.Group(),bones=data.bones.map(b=>{const o=new TraversalBone();o.name=b.name;o.position.fromArray(b.position);o.quaternion.fromArray(b.rotation);o.scale.fromArray(b.scale);return o;});
 data.bones.forEach((b,i)=>(b.parent<0?root:bones[b.parent]).add(bones[i]));root.updateMatrixWorld(true);const skeleton=new T.Skeleton(bones);skeleton.calculateInverses();
 // Bones carry no drawables: leave them out of every per-frame scene walk and render (bone-traversal.js).
 pruneBoneTraversal(root);
 const used=new Set(data.meshes.flatMap(m=>m.groups.map(g=>g.material)));data.materials.forEach((m,i)=>{if(m.preload)used.add(i);});
 const materials=data.materials.map((m,i)=>new T.MeshStandardMaterial({map:used.has(i)?modelTexture(m.baseMap?.file||m.texture,T.SRGBColorSpace,m.baseMap?.tiling):null,normalMap:used.has(i)&&m.normalMap?modelTexture(m.normalMap.file,T.NoColorSpace,m.normalMap.tiling):null,color:/^(ones|tens)$/.test(m.name)?0x144858:/visor/.test(m.name)?0xffc859:/rubber|techsuit/.test(m.name)?0x8c9399:color,metalness:/metal|visor/.test(m.name)?.45:.15,roughness:/visor/.test(m.name)?.2:.65,transparent:m.nativeShader?.blend===3,depthWrite:m.nativeShader?.blend!==3,visible:!m.unsupported,side:T.DoubleSide}));
 for(const [i,m]of data.materials.entries()){const native=m.nativeShader;if(!native)continue;const tint=native.constants.self_illum_color?.slice(0,3)||[1,1,1],gain=native.constants.self_illum_intensity?.[0]??1,map=native.selfIllum?modelTexture(native.selfIllum.file,T.SRGBColorSpace,native.selfIllum.transform.slice(0,2)):null;if(map)map.offset.set(...native.selfIllum.transform.slice(2));if(native.blend===1&&(/^(ones|tens)$/.test(m.name)||map)){materials[i].dispose();materials[i]=new T.MeshBasicMaterial({map,color:new T.Color(...tint).multiplyScalar(gain),transparent:true,blending:T.CustomBlending,blendSrc:nativeSelfIllumBlendSrc(native),blendDst:T.OneFactor,depthWrite:false,side:T.DoubleSide,toneMapped:false});materials[i].userData.nativeDisplay={tint,gain};}else if(map){materials[i].emissiveMap=map;materials[i].emissive.setRGB(...tint);materials[i].emissiveIntensity=gain;}}
 if((!embedded||prototypeFlags.objectLighting===false)&&data.tag==='objects\\characters\\elite\\mp_elite\\mp_elite')
  data.materials.forEach((source,i)=>{if(materials[i].isMeshStandardMaterial)installEliteAlbedo(materials[i],source,T);});
 // PROTOTYPE C2: source/basis identity shares only finalized immutable buffers.
  const coalesceBody=coalesceSpartanBody(data);
 const bodyMeshes=[];
  for(const g of prototypeGeometry.acquire(data,basis,!!prototypeFlags.geometry||data.armorGeometry===true||coalesceBody,coalesceBody)){const mesh=prototypeGeometry.createSkinnedMesh(g,materials);mesh.frustumCulled=false;root.add(mesh);mesh.bind(skeleton,new T.Matrix4());bodyMeshes.push(mesh);}
 for(const [i,m]of data.materials.entries()){
  const constants=m.nativeShader?.constants;
  if(materials[i].isMeshStandardMaterial&&m.nativeShader?.path.endsWith('\\battle_rifle_lens')&&constants?.fresnel_color&&constants?.roughness){
   // Preserve the extracted lens texture and its authored blue reflectance.
   // Three's physical BRDF is a source-parameter reconstruction, not Halo shader parity.
   const old=materials[i],physical=new T.MeshPhysicalMaterial();
   T.MeshStandardMaterial.prototype.copy.call(physical,old);old.dispose();
   physical.color.setRGB(...(constants.albedo_color?.slice(0,3)||[1,1,1]));
   physical.metalness=0;physical.roughness=constants.roughness[0];
   physical.specularColor.setRGB(...constants.fresnel_color.slice(0,3));
   physical.specularIntensity=constants.specular_coefficient?.[0]??1;
   physical.userData.sourceReflectance={shader:m.nativeShader.path,sourceMapHash:m.nativeShader.sourceMapHash,fresnel:constants.fresnel_color,roughness:constants.roughness[0],nativeShaderValidated:false};
   materials[i]=physical;
  }
  // The scope binding comes from the loaded map's prepared scene (MapViewfinders).
  if(m.nativeViewfinder)mapViewfinders.register(materials,i,data.tag,m.name);
  else if(m.nativeShader?.blend===1){const material=materials[i];material.transparent=true;material.blending=T.CustomBlending;material.blendSrc=material.userData.nativeDisplay?material.blendSrc:T.OneFactor;material.blendDst=T.OneFactor;material.depthWrite=false;}
 }
 rifleCompass?.attach(data,materials);
 for(const [index,m]of materials.entries()){
  m.userData.nativeMaterial={model:data.tag,index,name:data.materials[index].name};
  installPlayerEmblem(m,data.materials[index],T,emblemAtlas,emblemTexture);
 }
 if(basis)for(const m of materials)m.userData.nativeTangentBasis={sourceMapHash:basis.sourceMapHash,sourceSha256:basis.sourceSha256};
 const rig={root,bones,skeleton,data,materials,bodyMeshes,byName:Object.fromEntries(bones.map(b=>[b.name,b])),reset(){data.bones.forEach((b,i)=>{bones[i].position.fromArray(b.position);bones[i].quaternion.fromArray(b.rotation);bones[i].scale.fromArray(b.scale);});}};
 if(data.tag===eliteBodyTag&&prototypeFlags.geometryMerge!==false){
  // Authored bindings can change blend state. Decide only after each material
  // has had its map query, and retain every unbound or translucent group.
  rig.finalizeBodyGeometry=lighting=>{
   if(rig.mergedBodyData===rig.data)return;
   if(embedded&&prototypeFlags.objectLighting!==false&&lighting?.status.state!=='ready')return;
   const counts=new Map();for(const mesh of rig.data.meshes)for(const group of mesh.groups)counts.set(group.material,(counts.get(group.material)||0)+1);
   const eligible=new Set();let pending=false;
   for(const [index,source]of rig.data.materials.entries()){
    if(source.nativeShader?.blend!==0||source.nativeViewfinder||counts.get(index)<2)continue;
    const material=rig.materials[index],identity=material.userData.nativeMaterial;
    const entry=lighting?.bind(material,identity);
    if(lighting&&!entry){const binding=lighting.queries.material(identity.model,identity.index,identity.name);if(binding&&lighting.pendingBindings.has(binding.sourceTag))pending=true;}
    if((entry||!lighting)&&material.isMeshStandardMaterial&&!material.transparent&&material.depthWrite!==false&&material.blending===T.NormalBlending&&material.visible!==false)eligible.add(index);
   }
   if(pending)return;
   rig.mergedBodyData=rig.data;
   if(!eligible.size)return;
   const geometries=prototypeGeometry.acquire(rig.data,rig.data.nativeModelBasis,true,eligible);
   for(const mesh of rig.bodyMeshes)rig.root.remove(mesh);
   rig.bodyMeshes=geometries.map(g=>{const mesh=prototypeGeometry.createSkinnedMesh(g,rig.materials);mesh.frustumCulled=false;rig.root.add(mesh);mesh.bind(rig.skeleton,new T.Matrix4());return mesh;});
   rig.armorShield?.refresh(rig.bodyMeshes);rig.armorCamo?.refresh();prepareActorBounds(rig.root);preparePlayerNameBounds(rig.bodyMeshes);
  };
  root.userData.finalizeBodyGeometry=lighting=>rig.finalizeBodyGeometry(lighting);
 }
 return rig;
}
function world(o){return o.getWorldPosition(v());}
function markerWorld(rig,name){const m=marker(rig,name)||(name==='muzzle_flash'&&rig.data.tag?.includes('\\missile_pod\\')?marker(rig,'primary_trigger'):null);return m?rig.bones[m.bone].localToWorld(v(...m.position)):world(rig.root);}
function label(text,color){const c=document.createElement('canvas');c.width=512;c.height=80;const x=c.getContext('2d');x.fillStyle='#08101dd9';x.roundRect(2,2,508,76,14);x.fill();x.font='500 29px system-ui';x.textAlign='center';x.fillStyle=color;x.fillText(text,256,49);const tex=new T.CanvasTexture(c),s=new T.Sprite(new T.SpriteMaterial({map:tex,depthTest:true}));s.scale.set(.72,.1125,1);return s;}
let animationLibrary,animationState=null,data,actors=[],fp,fpGun,time=0,playing=true,view='third',azimuth=-1.05,elevation=.27,distance=1.85,drag=null;
let playerGroundingIndex=null;
// Actor pose data path (slice/actor-pose.js): the same module runs in the frame's sim worker over its own replay.
// Native player motion comes from the sim worker's simulations (shipped rows, actor-pose.js) once its pose world is
// up and it has answered a played tick (it is built while the film loads); HaloPrototype.simWorkerMotion=false keeps every life's simulation on this thread.
const nativeMotionSource=()=>{const sim=(window.HaloHost||window.parent)?.HaloFrameSim;return embedded&&window.HaloPrototype?.simWorkerMotion!==false&&window.HaloPrototype?.simWorkerPoses!==false&&sim?.poses?.ready&&sim.answered>0&&!sim.poses.error?'worker':'local';};
let nativeTileArmsPass=false;const nativeTileDeathDiag=new Map();
const actorPose=createActorPoseSystem({window,embedded,placedSupport:()=>placedPhysicsSupport(),data:()=>data,mapData:()=>mapData,mapMesh:()=>mapMesh,mapCollision:()=>mapCollision,collisionSource:()=>nativeImpactScene?.mapCollision?.collision,bipedCamera:()=>bipedCamera,playerGroundingIndex:()=>playerGroundingIndex,weaponBundles:()=>weaponBundles,animationLibrary:()=>animationLibrary,actors:()=>actors,machineSupport:()=>window.HaloPrototype?.machineSupport===false?null:nativeMachineCollision(),motionSource:nativeMotionSource,workerTicking:()=>performance.now()-((window.HaloHost||window.parent)?.HaloFrameSim?.lastRequestAt??-Infinity)<250,supportKey:()=>supportKeyNow(),tileDraw:()=>tileDraw||nativeTileArmsPass});
const {simulatedPlayerState,crouchTimelineFor,bodyStance,withBodyStance,livingCollision,bodyAirborne,bodyPoseAirborne,nativeLegBase,bodyLandingBlend,groundFitTimeline,applyGroundFit,nativeLocomotion,bodyPoseHistory,bodyInputsAt,nativeBodyFacing,eliteStance,bodyUnitAction,filmOwnerSlot,nativeMotionEntry,nativeMotionPose,ownerSimMotion,ownerSimTag,withOwnerSim,nativePlayerPosition,marker,poseStandardBody}=actorPose;
// Timeline pre-fill in idle time (actor-pose.js prefillTimelines, 11-28): the lives' grounding / facing / locomotion timelines are
// filled ahead so a seek does not fill them from each life's start in one draw. requestIdleCallback runs only when this thread has
// nothing else to do, so playback keeps its frames; each slice takes at most 8 ms of the idle period. Status: slicePreview.timelinePrefill.
// A busy multi-view grid leaves almost no idle periods (11-28 Sandtrap in app: 2.5 s of slices in 140 s, 14 of 171 lives
// still cold), so a slice also runs when no idle period came within PREFILL_STARVED_MS (requestIdleCallback timeout), with a
// smaller budget. Only when slices run changes, not what they fill. HaloPrototype.nativeTimelinePrefillStarvedMs (0 = idle only).
// 11-28 evening, measured in app (Sandtrap, dist 20:08): at a 50 ms timeout the starved slices cost 45 ms/s of the 3D frame
// thread in first person and 34 ms/s in multi-view, and still ran 140 s in. A 250 ms timeout (tried 11-28 night) only postponed
// that one-off work: after ~190 s in the grid 51-61 of 171 lives were filled (vs 131 at 50 ms), so multi-view seeks landed on
// cold lives and lagged again (user 11-29). Kept at 50 ms.
const PREFILL_STARVED_MS=50,PREFILL_STARVED_BUDGET=4;let timelinePrefillIdle=null,timelinePrefillStarved=0;
function scheduleTimelinePrefill(){
 if(timelinePrefillIdle!==null||typeof requestIdleCallback!=='function'||window.HaloPrototype?.nativeTimelinePrefill===false)return;
 const starvedMs=Number(window.HaloPrototype?.nativeTimelinePrefillStarvedMs??PREFILL_STARVED_MS);
 timelinePrefillIdle=requestIdleCallback(deadline=>{
  timelinePrefillIdle=null;const starved=deadline.didTimeout===true;if(starved)timelinePrefillStarved++;
  const budget=starved?PREFILL_STARVED_BUDGET:Math.min(8,deadline.timeRemaining()-1);if(budget<1){scheduleTimelinePrefill();return;}
  let r;try{r=actorPose.prefillTimelines(budget,data?.clock);}catch(error){window.slicePreview.timelinePrefill={error:String(error?.message||error)};return;}
  // Then the vehicles' wheel / steering histories (vehicle-playback.js prefillMotion, exact for the same reason).
  // HaloPrototype.nativeVehicleMotionPrefill=false: players only.
  // A sampler that is complete returns at once (its own done set; a new film has a new sampler).
  let vehicles=window.slicePreview.timelinePrefill?.vehicles??null;
  if(r.state==='complete'&&window.HaloPrototype?.nativeVehicleMotionPrefill!==false){
   const host=window.HaloHost||window.parent,sampler=host.HaloVisibleVehicleTimeline,last=host.HALO_REPLAY?.playerInputFrames?.at(-1)?.key?.[0];
   if(typeof sampler?.prefillMotion==='function'){try{vehicles=sampler.prefillMotion(budget,data?.clock??0,Number.isFinite(last)?last:null);}catch(error){vehicles={state:'error',error:String(error?.message||error)};}
    if(vehicles.state==='filling')r={...r,state:'filling'};}
  }
  window.slicePreview.timelinePrefill={...r,...actorPose.prefillStatus(),starvedSlices:timelinePrefillStarved,vehicles};
  // Filling: the next idle period; waiting for sources or settling: look again in half a second; complete: the next draw asks again.
  if(r.state==='filling')scheduleTimelinePrefill();else if(r.state!=='complete'&&r.state!=='off'){timelinePrefillIdle=-1;setTimeout(()=>{timelinePrefillIdle=null;scheduleTimelinePrefill();},500);}
 },starvedMs>0?{timeout:starvedMs}:undefined);
}
// What the first first-person picture needs and no earlier one does, made ahead while the film is stopped (12-13: those three were
// 180 of its 216 ms): the observer collision world, the HUD bitmaps' pixels for the host, and every player's damage-response starts.
// Each is the same cached value the drawing code builds on first use; only when it is built changes. One step per idle period, none
// while playing. It starts over when the film, the map collision or the equipment parts change. Status: slicePreview.firstPersonWarm.
// HaloPrototype.firstPersonWarm=false: built on first use.
const firstPersonWarm={timer:null,replay:null,collision:null,parts:null,steps:null,done:false,worldMs:0,hud:0,hudMs:0,starts:0,startsMs:0,maxMs:0,waits:0,error:null};
function firstPersonWarmCurrent(){const w=firstPersonWarm;return w.replay===((window.HaloHost||window.parent).HALO_REPLAY??null)&&w.collision===(nativeImpactScene?.mapCollision?.collision??null)&&w.parts===(equipmentScene?.parts??null);}
function firstPersonWarmSteps(){
 const w=firstPersonWarm,replay=(window.HaloHost||window.parent).HALO_REPLAY??null,collision=nativeImpactScene?.mapCollision?.collision??null;
 Object.assign(w,{replay,collision,parts:equipmentScene?.parts??null,done:false});const steps=[];
 if(collision&&deathCameraWorld?.collision!==collision)steps.push(()=>{ensureObserverWorld(collision);w.worldMs=deathCameraWorld.buildMs;});
 if(nativeOnlyMode()){
  const sources=new Set([hud.nativeText?.image,hud.enemyReticles,hud.friendlyReticles,hud.directionalArrow,hud.scoreArrow,...Object.values(hud.assets??{})]);
  for(const source of sources)if(source&&typeof source==='object'&&source.width>0)steps.push(()=>{const t=performance.now();nativeViewHud??=new NativeViewHud();if(!nativeViewHud.warm(source))return false;w.hud++;w.hudMs+=performance.now()-t;});
 }
 const responses=nativeImpactScene?.dispatch?.damageResponses;
 if(collision&&replay?.events&&replay.tracks&&damageResponse.tables&&directionalDamage&&responses?.schema==='halo3-damage-responses/v1'&&window.HaloPrototype?.damageResponse!==false)
  for(const track of replay.tracks)if(track?.playerId!=null&&Number.isInteger(track.slot))steps.push(()=>{const t=performance.now(),key=track.id+':'+track.datum,before=damageResponse.startsByKey.get(key);
   if(damageResponseStartsFor(track,nativeTileTimeline(track),replay,responses,data.rate?.value??60)===before)return false;w.starts++;w.startsMs+=performance.now()-t;});
 return steps;
}
function scheduleFirstPersonWarm(){
 const w=firstPersonWarm;if(w.timer!==null||!embedded||typeof requestIdleCallback!=='function'||window.HaloPrototype?.firstPersonWarm===false||w.done&&firstPersonWarmCurrent())return;
 const later=ms=>{w.timer=setTimeout(()=>{w.timer=null;scheduleFirstPersonWarm();},ms);};
 w.timer=requestIdleCallback(()=>{
  w.timer=null;
  try{
   window.slicePreview.firstPersonWarm={...w,timer:undefined,replay:undefined,collision:undefined,parts:undefined,steps:w.steps?.length??null};
   if(!data||(window.HaloHost||window.parent).HaloTransport?.running){later(500);return;}
   if(!w.steps||!firstPersonWarmCurrent())w.steps=firstPersonWarmSteps();
   // Steps with nothing to do cost nothing; the first one that works ends this turn.
   while(w.steps.length){const t=performance.now(),worked=w.steps.shift()()!==false;w.maxMs=Math.max(w.maxMs,performance.now()-t);if(worked)break;}
   if(w.steps.length){scheduleFirstPersonWarm();return;}
   w.steps=null;
   // The map collision, the HUD and the equipment parts arrive one after the other while the scene loads (at most a minute's
   // wait; what comes later than that starts this over from the draw).
   w.done=window.slicePreview.ready===true&&!!w.collision&&!!w.parts&&!!damageResponse.tables||window.slicePreview.ready===true&&++w.waits>240;
   if(w.done)w.waits=0;else later(250);
  }catch(error){w.steps=null;w.done=true;w.error=String(error?.message||error);window.slicePreview.firstPersonWarm={error:w.error};}
 },{timeout:250});
}
// The seated rider's held weapon as its animation labels (vehicle-seats.js route: the seat idle follows the rider's weapon class), or
// null when the weapon has no loaded profile (the seat then keeps its class-'any' route).
function seatRiderWeapon(actor){const profile=weaponBundles.get(data?.actorWeapons?.[actor.track.id]?.id)?.library?.profile;return profile?.weaponClass?{weaponClass:profile.weaponClass,weaponType:profile.weaponType??null}:null;}
function assignReplayActors(tracks){
 // The packet puts its focus first. A POV reorder must not move an unchanged
 // body lifetime onto another rig, rebuilding armor and weapon resources.
 // Reserve all continuing lifetimes before recycling any released actor.
 if(actors.every((actor,i)=>actor.track===(tracks[i]||null)))return;
 const count=Math.min(tracks.length,actors.length),available=new Set(actors),next=new Array(count);
 const sameLife=(a,b)=>a===b||!!a&&!!b&&a.id!=null&&a.lifetime!=null&&a.id===b.id&&a.lifetime===b.lifetime;
 for(let i=0;i<count;i++)for(const actor of available)if(sameLife(actor.track,tracks[i])){next[i]=actor;available.delete(actor);break;}
 for(let i=0;i<count;i++)if(!next[i]){const actor=available.values().next().value;available.delete(actor);next[i]=actor;}
 // A rig taking another lifetime (or a released one) changes the posed world; a reorder does not.
 if(next.some((actor,i)=>!sameLife(actor.track,tracks[i]))||[...available].some(actor=>actor.track))worldTick.invalidate('actors');
 for(let i=0;i<count;i++)next[i].track=tracks[i];
 for(const actor of available){actor.track=null;next.push(actor);}
 // Preserve packet iteration order for focus/overlay/physics consumers. Keep
 // the scene graph and each lifetime's render objects/materials unchanged, so
 // ordinary camera-depth sorting still owns transparent draw order.
 actors.splice(0,actors.length,...next);
}
let armorCustomization=null,armorMeshSource=null,armorGearSource=null,eliteArmorMeshSource=null;
let emblemAtlas=null,emblemTexture=null,mccEmblems=null;
let spartanBodyData=null,spartanBodyBase=null,eliteBodyData=null,eliteReferencePose=null,eliteTurretPose=null,eliteBodyActions=null;
let actorShieldProfiles={spartan:null,elite:null};
let firstPersonShieldSettings=null,firstPersonShieldNoise=[],firstPersonShieldTag=null;
function createActorBodyRig(kind){
 const rig=model(kind==='elite'?eliteBodyData:spartanBodyData);
 preparePlayerNameBounds(rig.bodyMeshes);
 if(kind==='spartan'&&armorMeshSource){rig.armorBodyBase=spartanBodyBase;rig.armorSelectionKey='base';}
 if(kind==='elite'&&eliteArmorMeshSource){rig.armorBodyBase=eliteBodyData;rig.armorSelectionKey='elite-base';}
 scene.add(rig.root);return rig;
}
function selectActorBodyKind(track,clock,order){
 return eliteBodyData&&recordedAppearance(track,clock,order)?.model===1?'elite':'spartan';
}
function ensureActorBodyRig(actor,clock,order){
 const kind=selectActorBodyKind(actor.track,clock,order);
 if(kind===actor.rigVariant)return;
 actor.shield?.update(null);actor.camo?.update(null,actor.track,clock,order,null);
 actor.rig.root.visible=false;
 let entry=actor.rigVariants.get(kind);
 if(!entry){
  const rig=createActorBodyRig(kind);prepareActorBounds(rig.root);
  for(const gun of actor.guns.values())rig.root.add(gun.root);
  const shieldProfile=actorShieldProfiles[kind];
  entry={rig,shield:shieldProfile?attachNativeShield(rig,nativeShieldMaterial(shieldProfile.settings,...shieldProfile.noise)):null,
   camo:camoPass?camoPass.attach(rig):null};
  rig.armorShield=entry.shield;rig.armorCamo=entry.camo;actor.rigVariants.set(kind,entry);
 }
 for(const gun of actor.guns.values())entry.rig.root.add(gun.root);
 actor.rig=entry.rig;actor.shield=entry.shield;actor.camo=entry.camo;actor.rigVariant=kind;
 actor.capsuleShield?.dispose();
 const capsuleProfile=actorShieldProfiles[kind];
 actor.capsuleShield=capsuleProfile?attachNativeShield(actor.capsule,nativeShieldMaterial(capsuleProfile.settings,...capsuleProfile.noise)):null;
 actor.ragdoll?.endPresentation();actor.ragdoll=null;actor.ragdollKey=null;
}
const armorModelDataCache=new Map(),armorGearDataCache=new Map(),eliteArmorModelDataCache=new Map();
function armorModelData(base,selection){
 let result=armorModelDataCache.get(selection.key);
 if(!result){result=buildArmorModelData(base,armorMeshSource,selection);armorModelDataCache.set(selection.key,result);}
 return result;
}
function armorGearData(selection){
 const key=selection.gearMeshIds.join(',');
 let result=armorGearDataCache.get(key);
 if(!result){result=buildArmorGearData(armorGearSource,selection);armorGearDataCache.set(key,result);}
 return result;
}
function mountArmorGear(rig,gear,marker){
 const child=armorGearSource.markers.find(m=>m.name==='backpack')?.instances[0];
 if(!child||!rig.bones[marker.boneIndex]||!gear.bones[child.boneIndex])throw Error('Authored backpack attachment marker is missing');
 const parent=rig.bones[marker.boneIndex];if(gear.root.parent!==parent)parent.add(gear.root);
 gear.root.position.set(0,0,0);gear.root.quaternion.identity();gear.root.scale.set(1,1,1);gear.root.updateMatrixWorld(true);
 const unit=new T.Vector3(1,1,1),parentMarker=new T.Matrix4().compose(new T.Vector3(...marker.position),new T.Quaternion(...marker.rotation),unit);
 const childMarker=new T.Matrix4().copy(gear.bones[child.boneIndex].matrix).multiply(new T.Matrix4().compose(new T.Vector3(...child.position),new T.Quaternion(...child.rotation),unit));
 parentMarker.multiply(childMarker.invert()).decompose(gear.root.position,gear.root.quaternion,gear.root.scale);
 gear.root.visible=true;
}
function updateArmor(rig,track,clock,order){
 updatePlayerEmblem(rig,track,clock,order,emblemAtlas,mccEmblems);
 if(rig.data.schema==='halo3-elite-base/v1'){
  if(eliteArmorMeshSource){
   const resolved=resolveRecordedAppearance(track,clock,order,armorCustomization);
   const selection=selectArmorMeshes(resolved,eliteArmorMeshSource,armorCustomization);
   const usable=selection.status==='armor-geometry-selected'&&selection.meshIds.length?selection:baseEliteArmorMeshes(rig.armorBodyBase,eliteArmorMeshSource);
   if(rig.armorSelectionKey!==usable.key){
    let next=eliteArmorModelDataCache.get(usable.key);
    if(!next){next=buildArmorModelData(rig.armorBodyBase,eliteArmorMeshSource,usable);eliteArmorModelDataCache.set(usable.key,next);}
    for(const mesh of rig.bodyMeshes)rig.root.remove(mesh);
    const sets=rig.armorMeshSets??=new Map();let set=sets.get(usable.key);
    if(set)for(const mesh of set.bodyMeshes)rig.root.add(mesh);
    else{
     set={data:next,bodyMeshes:prototypeGeometry.acquire(next,next.nativeModelBasis,true,false).map(g=>{
      const mesh=prototypeGeometry.createSkinnedMesh(g,rig.materials);mesh.frustumCulled=false;rig.root.add(mesh);mesh.bind(rig.skeleton,new T.Matrix4());return mesh;
     })};
     sets.set(usable.key,set);
    }
    rig.bodyMeshes=set.bodyMeshes;rig.data=set.data;rig.armorSelectionKey=usable.key;
    rig.armorShield?.refresh(rig.bodyMeshes);rig.armorCamo?.refresh();prepareActorBounds(rig.root);preparePlayerNameBounds(rig.bodyMeshes);
   }
   tintArmor(rig,track,clock,order,armorCustomization,(window.HaloHost||window.parent).HALO_REPLAY?.gameVariant?.teamsEnabled);
   rig.root.userData.armorGeometryStatus=selection.status;
   rig.root.userData.armorGeometryMissing=[...selection.missing,...(emblemVisible(rig.root.userData.emblemStatus)?[]:[rig.root.userData.emblemStatus])];
   rig.root.userData.armorGeometryMeshes=usable.meshIds.length;
   rig.root.userData.armorGearMeshes=0;
   return;
  }
  tintArmor(rig,track,clock,order,armorCustomization,(window.HaloHost||window.parent).HALO_REPLAY?.gameVariant?.teamsEnabled);
  rig.root.userData.armorGeometryStatus='source-elite-base';
  rig.root.userData.armorGeometryMissing=['variant-selection-unavailable',...(emblemVisible(rig.root.userData.emblemStatus)?[]:[rig.root.userData.emblemStatus])];
  rig.root.userData.armorGeometryMeshes=rig.data.meshes.length;
  rig.root.userData.armorGearMeshes=0;
  return;
 }
 if(rig.armorBodyBase&&armorMeshSource){
  const resolved=resolveRecordedAppearance(track,clock,order,armorCustomization);
  const selection=selectArmorMeshes(resolved,armorMeshSource,armorCustomization,armorGearSource);
  const usable=selection.meshIds.length?selection:baseArmorMeshes(rig.armorBodyBase,armorMeshSource);
  if(rig.armorSelectionKey!==usable.key){
   // Mesh sets are kept per armor selection: the shared first-person arms rig follows another player on every
   // multi-view tile draw, and re-skinning its body meshes each time cost more than the draw itself.
   for(const mesh of rig.bodyMeshes)rig.root.remove(mesh);
   const sets=rig.armorMeshSets??=new Map();let set=sets.get(usable.key);
   if(set)for(const mesh of set.bodyMeshes)rig.root.add(mesh);
   else{
    const next=armorModelData(rig.armorBodyBase,usable);
    set={data:next,bodyMeshes:prototypeGeometry.acquire(next,next.nativeModelBasis,true,coalesceSpartanBody(next)).map(g=>{
     const mesh=prototypeGeometry.createSkinnedMesh(g,rig.materials);mesh.frustumCulled=false;rig.root.add(mesh);mesh.bind(rig.skeleton,new T.Matrix4());return mesh;
    })};
    sets.set(usable.key,set);
   }
   rig.bodyMeshes=set.bodyMeshes;rig.data=set.data;rig.armorSelectionKey=usable.key;rig.armorSelected=usable.selected??null;rig.armorMarkerInstances=null;
   if(usable.gearMeshIds?.length&&usable.gearMarker&&armorGearSource){
    const nextGear=armorGearData(usable),gearKey=usable.gearMeshIds.join(',');
    let gear=rig.armorGearRig;
    if(!gear){gear=rig.armorGearRig=model(nextGear);gear.armorGearKey=gearKey;}
    else if(gear.armorGearKey!==gearKey){
     for(const mesh of gear.bodyMeshes)gear.root.remove(mesh);
     gear.bodyMeshes=prototypeGeometry.acquire(nextGear,nextGear.nativeModelBasis,true,false).map(g=>{const mesh=prototypeGeometry.createSkinnedMesh(g,gear.materials);mesh.frustumCulled=false;gear.root.add(mesh);mesh.bind(gear.skeleton,new T.Matrix4());return mesh;});
     gear.data=nextGear;gear.armorGearKey=gearKey;
    }
    mountArmorGear(rig,gear,usable.gearMarker);
   }else if(rig.armorGearRig)rig.armorGearRig.root.visible=false;
   rig.armorShield?.refresh([...rig.bodyMeshes,...(rig.armorGearRig?.root.visible?rig.armorGearRig.bodyMeshes:[])]);
   rig.armorCamo?.refresh();
   prepareActorBounds(rig.root);preparePlayerNameBounds(rig.bodyMeshes);
  }
  rig.root.userData.armorGeometryStatus=selection.status;
  rig.root.userData.armorGeometryMissing=selection.missing;
  rig.root.userData.armorGeometryMeshes=usable.meshIds.length;
  rig.root.userData.armorGearMeshes=usable.gearMarker?usable.gearMeshIds?.length??0:0;
 }
 tintArmor(rig,track,clock,order,armorCustomization,(window.HaloHost||window.parent).HALO_REPLAY?.gameVariant?.teamsEnabled);
}
let animationFidelityOverride=new URLSearchParams(location.search).get('nativeAnimation')==='strict'?'native-strict':null;
function animationFidelityMode(){return animationFidelityOverride??(data?.animationFidelityMode==='native-strict'?'native-strict':'reconstruction');}
function strictNativeAnimation(){return animationFidelityMode()==='native-strict';}
const weaponBundles=new Map();
// Elite players' first-person bundles (first-person-species.js): the same weapon profile with the Elite representation's hands
// and the weapon's Elite first-person clips, as halo3.dll takes both from the player's representation. Built only for a film
// with an Elite player; HaloPrototype.eliteFirstPerson=false keeps every player on the Spartan set.
const eliteWeaponBundles=new Map();
function firstPersonBundle(id,track,clock=Infinity,order=Infinity){
 const own=eliteWeaponBundles.size&&track&&recordedAppearance(track,clock,order)?.model===1?eliteWeaponBundles.get(id):null;
 return own??weaponBundles.get(id);
}
function* firstPersonBundles(){yield* weaponBundles.values();yield* eliteWeaponBundles.values();}
let replayTrackLookup=null;
function replayTrack(id){
 const tracks=(window.HaloHost||window.parent).HALO_REPLAY?.tracks;if(!tracks||id==null)return null;
 if(replayTrackLookup?.tracks!==tracks)replayTrackLookup={tracks,byId:new Map(tracks.map(t=>[t.id,t]))};
 return replayTrackLookup.byId.get(id)??null;
}
// Stage 2 step 2 counters: bodies posed from the sim worker's arrays, verified against this thread, rejected and why.
const workerPoseStats={applied:0,verified:0,mismatches:0,maxDifference:0,lastMismatch:null,rejected:{}};
// This draw's support world key (scene collision, placed-object triangle signature), computed once per packet.
const supportKeyCache={data:null,key:null};
// The support world this realm has (actor-pose-host.js supportKey is the sim worker's).
const supportKeyNow=()=>(nativeImpactScene?.mapCollision?.collision?'scene':'map')+'|'+(typeof mapMesh.userData.environmentTriangles==='function'?'models:'+environmentModelsSignature(replayOverlays?.environment?.models):'none')+'|m'+machineSupportTag();
let spartanPhysics,elitePhysics=null;
const animationBeta={schema:'mcc-animation-beta/v1',profileCount:0,baselineWorldRigs:0,worldRigs:0,firstPersonRigs:0,gunBuilds:0,firstPersonBuilds:0,buildMs:0,frameCount:0,frameMs:0,coldFrameMaxMs:0,steadySamples:0,poseMs:0,deathWorkMs:0,p95FrameMs:null,activeProfile:null,deathMode:embedded?'cached':'live',activeDeaths:0,animatedCorpses:0,fallbackCorpses:0,physicsSteps:0,ragdollCalls:0,poseCalls:0};
const betaFrameSamples=[];
// Embedded desktop playback must request prepared corpses: preparePhysics
// selects the installed H3 solver and only falls back when unavailable. The
// standalone animation diagnostic keeps its opt-in live software comparison.
let betaCamoReady=false,betaPoseMs=0,betaCorpseMs=0,betaLiveDeaths=!embedded;
function attachFirstPersonShield(bundle){
 if(bundle.fp&&!bundle.shieldArms&&firstPersonShieldSettings){
  bundle.shieldArms=attachNativeShield(bundle.fp,nativeShieldMaterial(firstPersonShieldSettings,...firstPersonShieldNoise),{impact:false});
  bundle.fp.armorShield=bundle.shieldArms;
 }
}
function ensureFirstPerson(bundle){
 if(bundle.fp)return;
 const started=performance.now();
 bundle.fp=model(bundle.arms);bundle.fpGun=model(bundle.firstPerson,0xe1e5e8);
 if(bundle.profile.id==='battle-rifle'||bundle.profile.id==='assault-rifle'){bundle.fpGun.stableAmmoLayout=true;updateAmmoDisplay(bundle.fpGun,null);}
 scene.add(bundle.fp.root,bundle.fpGun.root);
 attachFirstPersonShield(bundle);
 if(betaCamoReady&&camoPass){bundle.camoArms=camoPass.attach(bundle.fp);bundle.camoWeapon=camoPass.attach(bundle.fpGun);}
 prepareActorBounds(bundle.fp.root);prepareActorBounds(bundle.fpGun.root);
 animationBeta.firstPersonBuilds++;animationBeta.firstPersonRigs+=2;animationBeta.buildMs+=performance.now()-started;
}
function ensureActorGun(actor,id){
 const bundle=weaponBundles.get(id)||weaponBundles.values().next().value;
 if(!bundle)throw Error('Animation beta has no weapon profile');
 let gun=actor.guns.get(bundle.profile.id);
 if(gun)return gun;
 const started=performance.now();
 gun=model(bundle.world,0xe1e5e8);
 if(bundle.profile.id==='battle-rifle'||bundle.profile.id==='assault-rifle'){gun.stableAmmoLayout=true;updateAmmoDisplay(gun,null);}
 actor.guns.set(bundle.profile.id,gun);actor.rig.root.add(gun.root);prepareActorBounds(gun.root);
 animationBeta.worldRigs++;animationBeta.gunBuilds++;animationBeta.buildMs+=performance.now()-started;
 return gun;
}
// Left-hand weapon instance (dual wielding). Kept in actor.guns under its own key so every
// path that shows only actor.gun or hides all guns also hides it.
function ensureActorLeftGun(actor,id){
 const bundle=weaponBundles.get(id);if(!bundle)return null;
 const key=bundle.profile.id+'#left';let gun=actor.guns.get(key);
 if(gun)return gun;
 const started=performance.now();
 gun=model(bundle.world,0xe1e5e8);gun.leftHand=true;
 actor.guns.set(key,gun);actor.rig.root.add(gun.root);prepareActorBounds(gun.root);
 animationBeta.worldRigs++;animationBeta.gunBuilds++;animationBeta.buildMs+=performance.now()-started;
 return gun;
}
// 0x18035CDE0: weapon origin on the unit hand marker (child marker unset for every dual weapon).
function mountOnHandMarker(rig,gun,markerName){
 const hand=marker(rig,markerName);if(!hand)return false;const bone=rig.bones[hand.bone];
 gun.root.position.copy(rig.root.worldToLocal(markerWorld(rig,markerName)));
 gun.root.quaternion.copy(rig.root.getWorldQuaternion(q()).invert().multiply(bone.getWorldQuaternion(q())).multiply(q().fromArray(hand.rotation)));
 updateModelWorld(gun.root);return true;
}
// Weapon IK (native-weapon-ik.js): after the held weapon sits on the hand marker, the unit's hands are pulled onto the
// weapon's markers listed by the graph's weapon ik blocks for (mode, weapon class), weighted by mixing-board fader 5.
// graphKey: 'spartan' | 'elite'; mode: the unit's animation mode label (combat, crouch, or a seat mode such as warthog_p).
// The unit state (+0x90) is not tracked: its blocking values are dead, flying, resurrect, exit, user animation and the
// graph's h_ping, which the Spartan graph does not have. HaloPrototype.nativeWeaponIk=false turns it off.
let weaponIkTable=null;
const weaponIkStats={applied:0,skipped:0,lastMoved:null};
function applyActorWeaponIk(actor,track,clock,{rig,gun,graphKey,mode,dual}){
 if(window.HaloPrototype?.nativeWeaponIk===false||!weaponIkTable||!gun?.bones||!track)return 0;
 const held=data.actorWeapons?.[track.id],library=weaponBundles.get(held?.id)?.library||actor.library||null;
 const cls=library?.nativeWeaponClass;if(!cls){weaponIkStats.skipped++;return 0;}
 const points=weaponIkPoints(weaponIkTable.graphs?.[graphKey],mode,cls);if(!points.length)return 0;
 // Action channel 0: the body action as the unit plays it (unitBodyAction phase), its playback flags from the graph.
 const rate=data.rate?.value??60,raw=data.actions?.[track.id],action=raw&&library.unitBodyAction?library.unitBodyAction(raw,rate):raw??null;
 const label=action?bodyActionLabel(action):null;
 const labels=action?bodyActionLabels(action):[];
 const route=action?(library.nativeActionClipRoutes?.[action.bodyClip||labels.map(l=>library.profile?.thirdPersonAnimations?.[l]).find(Boolean)]||labels.map(l=>library.nativeActionRoutes?.[l]).find(Boolean)):null;
 const flags=route?(library.nativeActionGraph?.Animations?.[route.id]?.PlaybackFlags?.value|0):0;
 const on=!dual&&weaponIkAllowed({actionLabel:label,playbackFlags:flags});
 const fader=actor.weaponIkFader??=new WeaponIkFader();
 const weight=fader.update(clock/rate,on,!!(flags&PLAYBACK_DISABLE_INTERPOLATION_IN));
 actor.weaponIk={mode,class:cls,action:label,on,weight};
 if(!(weight>0))return 0;
 const moved=applyWeaponIk(rig,gun,points,weight);
 if(moved.length){
  // The arm changed after the worker's pose: the native view reads the rig's bones instead of the worker transforms.
  if(rig.bones?.length)nativeViewWorkerPoses.delete(rig.bones[0]);
  weaponIkStats.applied++;weaponIkStats.lastMoved={trackId:track.id,bones:moved.map(i=>rig.bones[i]?.name),weight};
 }
 return moved.length;
}
// First-person dual wielding (native-dual-wield.js, 0x1802C4990 / 0x1802C0D20 / 0x1802320B8).
// Slot 0 is the primary weapon's "dual" first-person clips on the hands and right gun; slot 1
// is the secondary weapon's clips, supplying the left arm and its gun mirrored onto l_hand.
// Clip phase and the moving overlay follow the single-weapon reconstruction (firstPersonBase).
// Each slot plays its own hand's fire/reload/ready/melee/throw (native-dual-hand-actions.js);
// HaloPrototype.nativeDualWield=false keeps both slots on dual idle.
const DUAL_CLIP_SUFFIXES=['.JMM','.JMO','.JMR','.JMA'];
function dualClipKey(library,name){if(!name)return null;const stem=name.replaceAll(':',' ');for(const s of DUAL_CLIP_SUFFIXES)if(library.clips[stem+s])return stem+s;return null;}
const nativeDualWieldOn=()=>window.HaloPrototype?.nativeDualWield!==false;
function ensureFirstPersonLeft(bundle){
 if(bundle.fpGunLeft)return bundle.fpGunLeft;
 bundle.fpGunLeft=model(bundle.firstPerson,0xe1e5e8);bundle.fpGunLeft.leftHand=true;
 scene.add(bundle.fpGunLeft.root);prepareActorBounds(bundle.fpGunLeft.root);
 attachFirstPersonLeftCamo(bundle);
 animationBeta.firstPersonRigs++;
 return bundle.fpGunLeft;
}
// 0x1802C0D20 appends one gun entry per hand slot, each with its own weapon as the render object
// (slot +0x3C), so the left gun takes active camo exactly like the right one. The shield entry is the
// hands model (object = unit), which already carries the left arm; neither gun gets the shield.
function attachFirstPersonLeftCamo(bundle){
 if(bundle.fpGunLeft&&!bundle.camoWeaponLeft&&betaCamoReady&&camoPass&&nativeDualWieldOn())bundle.camoWeaponLeft=camoPass.attach(bundle.fpGunLeft);
}
// One hand slot's pose: its action (dual clip, or the class-"any" clip the graph falls back to),
// blended from the outgoing pose over the first-person state-change time; dual idle otherwise.
function dualHandSlotPose(bundle,side,list,idle,clock,elapsed){
 const lib=bundle.library,clipOf=e=>{const hit=side.actions?.[e.label];return hit?dualClipKey(lib,hit.clip):null;};
 const sampleEntry=(e,age)=>{const clip=clipOf(e),c=lib.clips[clip];return lib.sample(clip,lib.actionSeconds({...e,age,duration:c.duration},c.duration),{loop:!!e.continuousFire});};
 const s=sampleDualHand(list,clock,data.order??Infinity,e=>{const clip=clipOf(e);return clip?lib.clips[clip].duration:null;});
 if(s?.status==='action'){
  const pose=sampleEntry(s.entry,s.age),weight=nativeFirstPersonBlendWeight(s.entry.label,s.age);
  if(weight<1)lib.mix(pose,s.previous?sampleEntry(s.previous.entry,s.previous.age):lib.sample(idle,elapsed-s.age,{loop:true}),1-weight);
  return {pose,state:{status:'action',label:s.entry.label,clip:clipOf(s.entry),kind:s.entry.kind,age:s.age,source:s.entry.source}};
 }
 const pose=lib.sample(idle,elapsed,{loop:true});
 if(s?.status==='idle'){
  // Back to idle: 8/30 s from the ended action's last pose (label idle in the state-change table).
  const weight=nativeFirstPersonBlendWeight('idle',s.ended.since);
  if(weight<1)lib.mix(pose,sampleEntry(s.ended.entry,Math.max(0,s.ended.age-1/60)),1-weight);
  return {pose,state:{status:weight<1?'idle-return':'idle',label:s.ended.entry.label,since:s.ended.since}};
 }
 return {pose,state:{status:s?.status??'idle',label:s?.entry?.label??null}};
}
function recordedFirstPersonProfiles(replay,profileTags){
 const primary=new Set(),secondary=new Set();
 for(const track of replay.tracks||[])for(const row of track.inventory||[]){
  const weapon=Number.isInteger(row.primary)&&row.primary>=0?row.weapons?.[row.primary]:null;
  const id=weapon&&profileTags?.[weapon.tagIndex];
  if(weaponBundles.has(id))primary.add(id);
  // A stowed second weapon is not a dual-hand instance. Reserve a left gun
  // only for recorded, occupied primary and secondary hand slots.
  if(!Number.isInteger(weapon?.tagIndex)||!Number.isInteger(row.secondary)||row.secondary<0)continue;
  const other=row.weapons?.[row.secondary],left=other&&profileTags?.[other.tagIndex];
  if(Number.isInteger(other?.tagIndex)&&weaponBundles.has(left))secondary.add(left);
 }
 return {primary,secondary};
}
async function prewarmRecordedFirstPerson(replay,profileTags){
 const startedAt=performance.now(),{primary,secondary}=recordedFirstPersonProfiles(replay,profileTags),scheduler=new PreparationScheduler({budgetMs:4});
 let createdProfiles=0,createdSecondary=0;
 // One retained arms/gun pair per observed primary profile, plus one left gun
 // per observed secondary profile. No actor-count multiplier or replay sampling.
 for(const id of primary)for(const bundle of [weaponBundles.get(id),eliteWeaponBundles.get(id)]){if(bundle&&!bundle.fp){ensureFirstPerson(bundle);bundle.fp.root.visible=bundle.fpGun.root.visible=false;createdProfiles++;}const pause=scheduler.checkpoint('first-person-sources');if(pause)await pause;}
 for(const id of secondary){const bundle=weaponBundles.get(id);if(!bundle.fpGunLeft){ensureFirstPersonLeft(bundle).root.visible=false;createdSecondary++;}const pause=scheduler.checkpoint('secondary-hand-sources');if(pause)await pause;}
 return {profiles:[...primary],secondaryProfiles:[...secondary],createdProfiles,createdSecondary,durationMs:performance.now()-startedAt};
}
function recordedEnvironmentSources(replay){
 const sources=[],ids=new Set();
 for(const object of replay.environment?.objects||[]){
  if(object.id!=null&&ids.has(object.id))continue;
  sources.push(object);if(object.id!=null)ids.add(object.id);
 }
 const variant=replay.mapVariant,scene=variant?.scene;
 if(variant?.status!=='decoded'||!scene?.mapHash)return sources;
 const slots=new Map([...(scene.objects||[]),...(scene.retainedDefaults||[])].map(object=>[object.variantIndex,object]));
 for(const lifetime of variant.runtime?.objects||[]){
  const placement=slots.get(lifetime.variantIndex),original=placement?.authoredPlacement,kind=placement?.kind||original?.kind;
  if(!placement||placement.editorOnly||!['crates','scenery'].includes(kind)||lifetime.id!=null&&ids.has(lifetime.id))continue;
  // Slot definitions have no lifetime. Join their source identity to the
  // recorded runtime interval, matching HaloMapVariant.sample. An environment
  // row with the same id already supplies its original lifecycle exactly once.
  sources.push({...lifetime,tagPath:placement.tagPath||original?.tagPath||''});
  if(lifetime.id!=null)ids.add(lifetime.id);
 }
 return sources;
}
async function prewarmRecordedEnvironment(replay,environment){
 if(!environment)return null;
 const startedAt=performance.now();await environment.promise;
 if(environment.error)throw Error(environment.error);
 const sources=recordedEnvironmentSources(replay);
 // Reuse the existing hidden pool, bounded by recorded concurrent lifetimes.
 // This reserves resources only; it never samples or applies environment state.
 await environment.models?.prepareRecordedSources(replay.map.sha256,sources);
 await environment.authored?.prepareRecordedSources(replay.map.sha256,environment.authoredSources());
 return {recordedObjects:sources.length,sources:environment.models?.templates.size??0,retainedInstances:environment.models?.inactiveInstances.length??0,durationMs:performance.now()-startedAt};
}
function applyFirstPersonDual(focus,clock,orient,rootPosition){
 const dual=data.firstPersonDual;
 if(!dual||dual.right?.status!=='resolved'||dual.left?.status!=='resolved'){window.slicePreview.firstPersonDual=dual?{status:'unresolved',right:dual.right?.status??null,left:dual.left?.status??null}:null;return null;}
 const right=firstPersonBundle(dual.right.profileId,focus.track,clock,data.order??Infinity),left=firstPersonBundle(dual.left.profileId,focus.track,clock,data.order??Infinity);
 if(!right||!left||right.library!==animationLibrary){window.slicePreview.firstPersonDual={status:'profile-unavailable',right:dual.right.profileId,left:dual.left.profileId};return null;}
 const rightIdle=dualClipKey(right.library,dual.right.clips.idle),leftIdle=dualClipKey(left.library,dual.left.clips.idle);
 if(!rightIdle||!leftIdle){window.slicePreview.firstPersonDual={status:'clip-unavailable',right:dual.right.clips.idle,left:dual.left.clips.idle};return null;}
 const elapsed=(clock-data.start)/60,speed=focus.airborne?0:focus.speed;
 const leftGun=ensureFirstPersonLeft(left);
 // Native weapon motion per hand slot with the dual clips (same per-user springs, each slot's own jmad).
 let motion=null;try{motion=firstPersonMotionSample(focus.track,clock);}catch(e){firstPersonMotionState={status:'failed',reason:e.message};}
 window.slicePreview.firstPersonMotion=firstPersonMotionState;
 const handActions=nativeDualWieldOn()&&dual.handActions?.status==='resolved'?dual.handActions.hands:null,handStates=[null,null];
 const slot=(bundle,idle,moving,owner,hand,side)=>bundle.library.withPoseStorage(owner,()=>{
  let pose=null;
  if(handActions){
   // Fault-isolated: a failing hand keeps its dual idle.
   try{const r=dualHandSlotPose(bundle,side,handActions[hand]||[],idle,clock,elapsed);pose=r.pose;handStates[hand]=r.state;}
   catch(e){handStates[hand]={status:'failed',reason:e.message};pose=null;}
  }else handStates[hand]={status:nativeDualWieldOn()?dual.handActions?.status??'unavailable':'disabled'};
  pose??=bundle.library.sample(idle,elapsed,{loop:true});
  if(motion){
   const lib=bundle.library,named=n=>lib.clips[n]?n:null;
   const names={moving:moving??'',screen:named('first_person dual pitch_and_turn.JMO')??'',frames:named('first_person dual overlays.JMO')??''};
   const snapshotAt=tick=>{
    if(tick<focus.track.start[0])return null;
    const rows=focus.track.inventory||[];let lo=0,hi=rows.length;while(lo<hi){const mid=(lo+hi)>>1;if(rows[mid].key[0]<=tick)lo=mid+1;else hi=mid;}
    const inv=rows[lo-1],index=hand===0?inv?.primary:inv?.secondary;
    if(!(inv?.primary>=0&&inv?.secondary>=0)||embedded?.profileTags?.[inv.weapons?.[index]?.tagIndex]!==bundle.profile.id)return null;
    return firstPersonPoseSnapshot(focus.track,'dual:'+hand+':'+bundle.profile.id+':'+tick,lib,()=>{
     const priorElapsed=(tick-data.start)/60,prior=handActions?dualHandSlotPose(bundle,side,handActions[hand]||[],idle,tick,priorElapsed).pose:lib.sample(idle,priorElapsed,{loop:true});
     const priorMotion=sampleFirstPersonMotion(firstPersonMotionFor(focus.track),tick),outgoing=priorMotion.crossfade?snapshotAt(priorMotion.crossfade.tick-1):null;
     return lib.applyFirstPersonMotion(prior,priorMotion,names,outgoing);
    });
   };
   try{const snapshot=motion.crossfade?snapshotAt(motion.crossfade.tick-1):null;lib.applyFirstPersonMotion(pose,motion,names,snapshot);if(snapshot)handStates[hand]={...handStates[hand],movingBlend:'outgoing-composite-pose'};}
   catch(e){firstPersonMotionState={status:'failed',reason:e.message};}
  }else if(moving&&speed>.02)bundle.library.overlay(pose,moving,elapsed,Math.min(.65,speed/2),true);
  return bundle.library.clonePose(pose);});
 const p0=slot(right,rightIdle,dualClipKey(right.library,dual.right.clips.moving),fp,0,dual.right);
 const p1=slot(left,leftIdle,dualClipKey(left.library,dual.left.clips.moving),leftGun,1,dual.left);
 const hands=mergeFirstPersonHands(p0,p1);
 right.library.applyDirect([fp,fpGun],hands);
 // Object-space matrices outside pose storage, so the two slots never share scratch state.
 const handMatrices=right.library.matrices({nodes:hands.nodes,poses:hands.poses}),slotMatrices=left.library.matrices({nodes:p1.nodes,poses:p1.poses});
 const mirrored=mirroredLeftGun(handMatrices,slotMatrices);
 if(!mirrored){leftGun.root.visible=false;window.slicePreview.firstPersonDual={status:'gun-nodes-missing'};return {pose:hands,selected:'dual idle',frame:p0.frame,action:null};}
 leftGun.reset();leftGun.root.quaternion.copy(orient);leftGun.root.position.copy(rootPosition);
 const local=new T.Matrix4(),objectSpace=new Map();
 for(let i=0;i<leftGun.bones.length;i++){
  const b=leftGun.bones[i],name=b.name,source=slotMatrices.get(name);if(!source)throw Error('First-person dual gun missing node '+name);
  const m=name==='gun'?mirrored.gun.clone():mirrored.rebase.clone().multiply(source);objectSpace.set(name,m);
  const parent=leftGun.data.bones[i].parent,parentMatrix=parent>=0?objectSpace.get(leftGun.data.bones[parent].name):null;
  (parentMatrix?local.copy(parentMatrix).invert().multiply(m):local.copy(m)).decompose(b.position,b.quaternion,b.scale);
 }
 updateModelWorld(leftGun.root);leftGun.root.visible=fp.root.visible;
 window.slicePreview.firstPersonDual={status:'applied',source:'recorded-unit-hand-slots',right:{profileId:dual.right.profileId,clip:rightIdle,hand:handStates[0]},left:{profileId:dual.left.profileId,clip:leftIdle,hand:handStates[1]},mirrorAxis:mirrored.axis,
  limitations:'clip phase/moving overlay reconstructed; variant picks use the chain head (native local LCG not in the film)'};
 return {pose:hands,selected:handStates[0]?.status==='action'?'dual '+handStates[0].label:'dual idle',frame:p0.frame,action:null,dual:true};
}
function activateWeapon(profile,track=null,clock=Infinity,order=Infinity){
 const bundle=firstPersonBundle(profile?.id,track,clock,order)||weaponBundles.values().next().value;
 if(!bundle)throw Error('Animation beta has no first-person weapon profile');
 for(const b of firstPersonBundles()){if(b.fp)b.fp.root.visible=false;if(b.fpGun)b.fpGun.root.visible=false;if(b.fpGunLeft)b.fpGunLeft.root.visible=false;b.shieldArms?.update(null);}
 ensureFirstPerson(bundle);fp=bundle.fp;fpGun=bundle.fpGun;animationLibrary=bundle.library;animationBeta.activeProfile=bundle.profile.id;
}
const ammoTextures=Array.from({length:10},(_,i)=>texture('ammo-'+i+'.png'));
// Halo's digit UVs put v=0 at the top. Three's default upload flip inverted
// the glyphs, making 2/5 and 6/9 look like the wrong ammunition values.
ammoTextures.forEach(tex=>{tex.flipY=false;tex.needsUpdate=true;});
function updateAmmoDisplay(rig,count){
 rig.displayedAmmo=count;
 for(let i=0;i<rig.data.materials.length;i++){
  const name=rig.data.materials[i].name;if(!/^(ones|tens)$/.test(name))continue;
  const material=rig.materials[i],digit=count===null?null:name==='ones'?count%10:Math.floor(count/10);
  // These extracted rifle digit shaders are compiled before the film starts.
  // Keep their authored sampler layout even while the display is unlit.
  const next=digit===null?(rig.stableAmmoLayout?ammoTextures[0]:null):ammoTextures[digit];
  if(material.map!==next){
   // Authored digit bitmaps share one sampler/shader layout. Switching a digit
   // updates the sampler uniform; only adding/removing the map changes defines.
   const layoutChanged=!!material.map!==!!next;
   material.map=next;if(material.isMeshStandardMaterial)material.emissiveMap=next;
   if(layoutChanged)material.needsUpdate=true;
  }
  if(material.userData.nativeDisplay){const {tint,gain}=material.userData.nativeDisplay;material.color.setRGB(...tint).multiplyScalar(count===null?0:gain);continue;}
  material.color.setHex(count===null?0x08141a:0xffffff);material.emissive.setHex(count===null?0:0xffffff);material.emissiveIntensity=.65;
 }
}
const raycaster=new T.Raycaster();
// Replay shot/event arrays are immutable within a decoded film. Preserve their
// input order: the last matching entry is not necessarily the greatest clock.
const shotActions=new WeakMap(),reloadActions=new WeakMap();
function actionInLife(e,track,clock){const since=data.actorWeapons?.[track.id]?.since||track.start;return(e.clock<clock||e.clock===clock&&(e.order??0)<=(data.order??Infinity))&&(!since||e.clock>since[0]||e.clock===since[0]&&(e.order??0)>=since[1]);}
function actionAge(actions,track,clock){if(actions)for(let i=actions.length-1;i>=0;i--)if(actionInLife(actions[i],track,clock))return(clock-actions[i].clock)/60;return 100;}
function fireAge(track,clock){
 const shots=data.shots;let indexed=shotActions.get(shots);
 if(!indexed||indexed.length!==shots.length){const byLife=new Map();for(const shot of shots){let entries=byLife.get(shot.lifetime);if(!entries)byLife.set(shot.lifetime,entries=[]);entries.push(shot);}indexed={length:shots.length,byLife};shotActions.set(shots,indexed);}
 return actionAge(indexed.byLife.get(track.lifetime),track,clock);
}
function reloadAge(track,clock){
 const events=data.events;let indexed=reloadActions.get(events);
 if(!indexed||indexed.length!==events.length){const byDatum=new Map();for(const event of events)if(event.name==='weapon_reload'){const datum=event.participants[0]?.datum;let entries=byDatum.get(datum);if(!entries)byDatum.set(datum,entries=[]);entries.push(event);}indexed={length:events.length,byDatum};reloadActions.set(events,indexed);}
 return actionAge(indexed.byDatum.get(track.datum),track,clock);
}
function nativeBodyMissReason(track,clock){
 if(!nativeCapturedPoses)return window.slicePreview?.nativeCaptureStatus?.status==='loading'?'native-capture-loading':'native-capture-unavailable';
 const tick=Math.floor(clock+1e-4);
 return nativeCapturedPoses.mappings.get(track.id)?.some(m=>tick>=m.startTick&&tick<=m.endTick)?'capture-tick-missing':'outside-verified-life-coverage';
}
function strictNativeBodySample(track,clock){
 if(!nativeAnimationFrameStream)return {status:window.slicePreview?.nativeStreamStatus?.status==='loading'?'native-frame-stream-loading':'native-frame-stream-unavailable'};
 if(!Number.isSafeInteger(track.id)||typeof track.lifetime!=='string'||!track.lifetime)return {status:'unverified-film-object-lifetime'};
 const result=nativeAnimationFrameStream.seek({trackId:track.id,objectKey:track.lifetime,engineClockTick:Math.floor(clock+1e-4)});
 if(result.status!=='observed-engine-poll-pose')return {status:result.status};
 if(result.record.rigId!=='halo3-spartan-third-person-body')return {status:'unsupported-native-body-rig'};
 return {status:result.status,record:result.record,sample:{frame:{clock:result.record.engineClockSeconds,datum:result.record.engineObjectDatum,sequence:result.record.captureSequence},values:result.values}};
}
function pose(actor,sample,clock,dead=false){
 const betaPoseStarted=performance.now();try{
 actor.seatAnimation=null;
 actor.nativeCaptured=null;actor.nativePoseStatus='unavailable';actor.airborne=null;actor.elitePoseState=null;
 actor.carriedCandidates=[];actor.leftGun=null;for(const g of actor.guns.values())if(g.leftHand)g.root.visible=false;
 const partOn=window.HaloPrototype?.drawPhaseTimings===true,part=(k,t0)=>{if(!partOn)return;const ms=performance.now()-t0,p=globalThis.__h3PoseParts??(globalThis.__h3PoseParts={}),e=p[k]??(p[k]=[0,0,0]);e[0]+=ms;e[1]=Math.max(e[1],ms);e[2]++;};let partT=performance.now();
 if(embedded){const id=data.actorWeapons?.[actor.track.id]?.id;actor.gun=ensureActorGun(actor,id);for(const gun of actor.guns.values())gun.root.visible=gun===actor.gun;actor.library=weaponBundles.get(id)?.library||animationLibrary;}
 const {rig,gun,track}=actor;rig.reset();gun.reset();rig.root.position.fromArray(sample.position);
 if(embedded)updateAmmoDisplay(gun,data.actorWeapons?.[track.id]?.loaded??null);
 const aim=sample.aim?.direction??[1,0,0],yaw=Math.atan2(aim[1],aim[0]),pitch=Math.asin(Math.max(-1,Math.min(1,aim[2])));
 rig.root.rotation.set(0,0,yaw);updateModelWorld(rig.root);part('gun-reset',partT);partT=performance.now();
 if(strictNativeAnimation()){
  const observed=actor.rigVariant==='spartan'?strictNativeBodySample(track,clock):{status:'unsupported-native-body-rig'};
  if(!dead&&observed.sample&&nativeCapturedPoses?.apply(rig,observed.sample)===true){
   rig.root.visible=true;
   actor.nativePoseStatus='observed-engine-poll-pose';
   actor.nativeCaptured={source:'observed-engine-poll-final-bones',clock:observed.record.engineClockSeconds,engineClockTick:observed.record.engineClockTick,
    datum:observed.record.engineObjectDatum,sequence:observed.record.captureSequence,rigId:observed.record.rigId,
    filmLifetime:observed.record.objectKey,halo3Sha256:nativeAnimationFrameStream.manifest.identity.halo3Sha256,
    presentationFrame:observed.record.presentationFrame,simulationUpdate:observed.record.simulationUpdate,coherentPresentationFrame:false};
  }else{actor.nativePoseStatus=dead?'native-corpse-pose-unavailable':observed.sample?'native-body-pose-apply-failed':observed.status;rig.root.visible=false;}
  // The current capture contains body bones only. A marker-derived held gun,
  // seat cycle, ragdoll solver or effect would claim unsupported native state.
  for(const carried of actor.guns.values())carried.root.visible=false;
  actor.flash.visible=false;actor.label.visible=false;actor.sample=sample;actor.aim=aim;
  actor.speed=0;actor.reload=Infinity;actor.motion=null;actor.ragdoll=null;actor.ragdollKey=null;
  return;
 }
 if(dead){
  actor.nativePoseStatus='recorded-dead-life';
  if(actor.rigVariant==='elite'&&eliteReferencePose?.deathValues){
   const death=data.deaths?.[track.id],deathAim=death?.sample?.aim?.direction??aim;
   const deathYaw=Math.atan2(deathAim[1],deathAim[0]);
   const velocity=v(...(death?.velocity??[0,0,0])).applyAxisAngle(axisZ,-deathYaw);
   // Preserve the recorded jump state at the death boundary. This life ends
   // while descending, so blending from a grounded gait first causes a snap.
   const deathAirborne=death?.sample?.position&&death?.velocity?
    bodyAirborne(track,death?.key?.[0]??track.end?.[0]??clock):null;
   const deathClock=death?.key?.[0]??track.end?.[0]??clock;
   actor.elitePoseState=applyEliteAnimatedPose(rig,eliteReferencePose,{clock,lifeStart:track.start?.[0]??0,
    localVelocity:velocity.toArray(),deathClock,
    airborne:deathAirborne,track,order:data.order??Infinity,stance:eliteStance(track,deathClock,eliteReferencePose)});
   updateModelWorld(rig.root);
   actor.nativePoseStatus=actor.elitePoseState.status;
   actor.ragdoll?.endPresentation();actor.ragdoll=null;actor.ragdollKey=null;
  }
  actor.sample=sample;actor.aim=aim;actor.speed=0;actor.reload=Infinity;
  actor.label.visible=false;actor.flash.visible=false;gun.root.visible=false;return;
 }
 if(sample.vehicleSeat&&(currentSupportAnimations()?.applySeat(actor,sample,clock,{shots:data.shots,order:data.order??Infinity})||currentVehicleSeats()?.apply(actor,sample,clock,actor.library||animationLibrary,seatRiderWeapon(actor)))){
  if(actor.rigVariant==='elite')actor.elitePoseState={clip:actor.seatAnimation.name,frame:actor.seatAnimation.frame,
   phaseSource:actor.seatAnimation.phaseSource,provenance:'installed-map-elite-seat-graph/film-clock-reconstruction'};
  actor.sample=sample;actor.aim=aim;actor.speed=0;actor.reload=Infinity;actor.airborne=null;actor.label.visible=false;actor.flash.visible=false;
  for(const carried of actor.guns.values())carried.root.visible=false;
  if(/AllowsWeapons/.test(sample.vehicleSeat.flags)&&data.supported.includes(track.id)){
   const hand=marker(rig,'right_hand'),bone=rig.bones[hand.bone];gun.root.position.copy(rig.root.worldToLocal(markerWorld(rig,'right_hand')));gun.root.quaternion.copy(rig.root.getWorldQuaternion(q()).invert().multiply(bone.getWorldQuaternion(q())).multiply(q().fromArray(hand.rotation)));gun.root.visible=true;updateModelWorld(gun.root);
   // Weapon IK of the seat mode (warthog_p rifle/pistol/missile: left hand onto the weapon).
   if(actor.seatAnimation?.label)applyActorWeaponIk(actor,track,clock,{rig,gun,graphKey:actor.rigVariant==='elite'?'elite':'spartan',mode:actor.seatAnimation.label,dual:!!dualHands(data.actorWeapons?.[track.id])});
  }
  return;
 }
 if(actor.rigVariant==='elite'){
  actor.motion=recordedMotion(track,clock,{...data.samplingOptions,order:data.order??Infinity});
  actor.airborne=withOwnerSim(track,clock,()=>bodyAirborne(track,clock));
  const localVelocity=v(...actor.motion.velocity).applyAxisAngle(axisZ,-yaw);
  const supportProfile=embedded?{...weaponBundles.get(data.actorWeapons?.[track.id]?.id)?.profile,...data.actorWeapons?.[track.id]}:data.weaponProfile;
  const supportPose=currentSupportAnimations()?.applyCarry(actor,supportProfile,{clock,order:data.order??Infinity,velocity:localVelocity,pitch,airborne:actor.airborne,action:data.actions?.[track.id],since:supportProfile?.since,shots:data.shots,locomotion:window.HaloPrototype?.nativeLocomotion!==false?nativeLocomotion:null});
  const carriedPod=supportProfile?.id==='missile-pod';
  const eliteBundle=carriedPod&&eliteTurretPose?eliteTurretPose:eliteReferencePose;
  const stance=eliteBundle===eliteReferencePose?eliteStance(track,clock,eliteBundle):null;
  actor.elitePoseState=supportPose||applyEliteAnimatedPose(rig,eliteBundle,{clock,lifeStart:track.start?.[0]??0,
   localVelocity:localVelocity.toArray(),airborne:actor.airborne,track,order:data.order??Infinity,stance,
   historyToken:(window.HaloHost||window.parent).HaloBodyAnimationSource,
   historicalInputs:!carriedPod?t=>{if(t<track.start[0])return null;const sample=historicalBodySample((window.HaloHost||window.parent).HaloPlayback,track,t,(window.HaloHost||window.parent).HALO_REPLAY.rate.value,data.samplingOptions);if(!sample?.position)return null;const motion=recordedMotion(track,t),aim=sample.aim?.direction??[1,0,0],yaw=Math.atan2(aim[1],aim[0]);return {clock:t,lifeStart:track.start[0],track,localVelocity:new T.Vector3(...motion.velocity).setZ(0).applyAxisAngle(axisZ,-yaw).toArray(),airborne:bodyAirborne(track,t),stance:eliteStance(track,t,eliteBundle),action:(window.HaloHost||window.parent).HaloBodyAnimationSource?.sample(track,t).action};}:null,
   applyAction:!carriedPod?(action,mode)=>eliteBodyActions?.apply(rig,action,{mode}):null});
  // Throw, melee, reload, fire, ready and put away on the installed Elite graph (elite-body-actions.js).
  const eliteAction=!supportPose&&!carriedPod&&!actor.elitePoseState?.historicalComposition?eliteBodyActions?.apply(rig,data.actions?.[track.id],{mode:stance?.mode==='crouch'?'crouch':'combat'}):null;
  if(eliteAction)actor.elitePoseState={...actor.elitePoseState,action:eliteAction};
  updateModelWorld(rig.root);applyGroundFit(actor,track,clock);
  actor.nativePoseStatus=actor.elitePoseState.status;
  actor.ragdoll=null;actor.ragdollKey=null;
  for(const carried of actor.guns.values())carried.root.visible=carried===gun;
  const hand=marker(rig,'right_hand'),bone=rig.bones[hand.bone];
  gun.root.position.copy(rig.root.worldToLocal(markerWorld(rig,'right_hand')));
  gun.root.quaternion.copy(rig.root.getWorldQuaternion(q()).invert().multiply(bone.getWorldQuaternion(q())).multiply(q().fromArray(hand.rotation)));
  updateModelWorld(gun.root);
  // Weapon IK on the Elite graph's weapon ik blocks (native-weapon-ik.js).
  if(!supportPose&&!carriedPod&&(!embedded||data.supported.includes(track.id)))
   applyActorWeaponIk(actor,track,clock,{rig,gun,graphKey:'elite',mode:stance?.mode==='crouch'?'crouch':'combat',dual:!!dualHands(data.actorWeapons?.[track.id])});
  // Dual wielding: 0x18035CDE0 attaches the secondary weapon to unit def +0x1A0, which is
  // left_hand_elite on mp_elite (right hand right_hand_elite). The Elite graph's dual-class body
  // resources are not exported yet, so the arms keep the single-weapon pose (dualStatus).
  const eliteHands=nativeDualWieldOn()?dualHands(data.actorWeapons?.[track.id]):null,eliteLeft=eliteHands?ensureActorLeftGun(actor,eliteHands.secondaryId):null;
  actor.leftGun=eliteLeft&&mountOnHandMarker(rig,eliteLeft,'left_hand_elite')?eliteLeft:null;
  actor.dualStatus=actor.leftGun?'elite-left-gun-attached/dual-body-pose-unavailable':null;
  if(actor.leftGun){actor.leftGun.root.visible=gun.root.visible;updateAmmoDisplay(actor.leftGun,null);}
  const age=fireAge(track,clock);
  actor.label.position.fromArray(sample.position).add(v(0,0,1.12));actor.label.visible=view==='orbit'||track.id!==data.focusTrack;
  actor.flash.visible=age<.075;actor.flash.position.copy(markerWorld(gun,'muzzle_flash'));
  actor.flash.scale.setScalar(.012+.025*Math.max(0,1-age/.075));actor.flash.rotation.z=clock;
  actor.sample=sample;actor.aim=aim;actor.reload=reloadAge(track,clock);
  actor.speed=Math.min(3,Math.hypot(...actor.motion.velocity));
  if(embedded){actor.label.visible=false;gun.root.visible=data.supported.includes(track.id);actor.flash.visible=actor.flash.visible&&gun.root.visible;if(actor.leftGun)actor.leftGun.root.visible=gun.root.visible;}
  return;
 }
 rig.root.scale.setScalar(1);
 const motion=recordedMotion(track,clock,{...data.samplingOptions,order:data.order??Infinity});
 actor.airborne=withOwnerSim(track,clock,()=>bodyAirborne(track,clock));
 const velocity=v(...motion.velocity);velocity.z=0;actor.motion=motion;part('motion-airborne',partT);partT=performance.now();
 const speed=Math.min(3,velocity.length()),localVelocity=velocity.clone().applyAxisAngle(axisZ,-yaw);
 const captured=nativeCapturedPoses?.sample(track,clock/60);let workerPosed=false;
 const supportProfile=embedded?{...weaponBundles.get(data.actorWeapons?.[track.id]?.id)?.profile,...data.actorWeapons?.[track.id]}:data.weaponProfile;
 const supportPose=!captured&&currentSupportAnimations()?.applyCarry(actor,supportProfile,{clock,order:data.order??Infinity,velocity:localVelocity,pitch,airborne:actor.airborne,action:data.actions?.[track.id],since:supportProfile?.since,shots:data.shots,locomotion:window.HaloPrototype?.nativeLocomotion!==false?nativeLocomotion:null});
 part('captured-support',partT);partT=performance.now();if(captured&&nativeCapturedPoses.apply(rig,captured)===true){actor.nativePoseStatus='captured';actor.nativeCaptured={source:'observed-engine-poll-final-bones',clock:captured.frame.clock,datum:captured.frame.datum,sequence:captured.frame.sequence??null,halo3Sha256:nativeCapturedPoses.manifest.halo3Sha256??null,coherentPresentationFrame:false};}
 else if(supportPose){actor.nativePoseStatus=supportPose.status;actor.supportPose=supportPose;}
 else {actor.nativePoseStatus=nativeBodyMissReason(track,clock);
  // Stage 2 step 2 (docs/threading-plan.md): the frame's sim worker may have posed this body for this packet over
  // the same code on a bone-only rig (data.workerPoses, slice/actor-pose-host.js). Its transforms replace the
  // sampling and ground fitting here when they were computed over the same support world (scene collision and
  // placed-object triangles). HaloPrototype.simWorkerPoses=false keeps the sampling here; simWorkerVerify (or
  // the host's HaloSimVerify) samples here as well and compares the bone transforms.
  // Default on since 2026-11-18 (verified exact in the app with the per-model support export; HaloPrototype.simWorkerPoses=false opts out).
  const posed=window.HaloPrototype?.simWorkerPoses!==false?data.workerPoses?.[track.id]:null;
  if(posed&&(supportKeyCache.data!==data||supportKeyCache.machines!==machineSupportKey())){supportKeyCache.data=data;supportKeyCache.machines=machineSupportKey();supportKeyCache.key=supportKeyNow();}
  const support=posed?supportKeyCache.key:null;
  if(posed&&posed.supportKey!==support)workerPoseStats.rejected.support=(workerPoseStats.rejected.support??0)+1;
  else if(posed&&posed.transforms?.length!==(rig.bones.length+1)*TRANSFORM_STRIDE)workerPoseStats.rejected.rig=(workerPoseStats.rejected.rig??0)+1;
  if(posed&&posed.supportKey===support&&posed.transforms?.length===(rig.bones.length+1)*TRANSFORM_STRIDE){
   if(window.HaloPrototype?.simWorkerVerify===true||(window.HaloHost||window.parent).HaloSimVerify===true){
    poseStandardBody(actor,track,clock,{rig,aim,yaw,pitch,velocity,localVelocity});applyGroundFit(actor,track,clock);
    const difference=transformDifference(boneTransforms(rig),posed.transforms);
    workerPoseStats.verified++;workerPoseStats.maxDifference=Math.max(workerPoseStats.maxDifference,difference);
    if(!(difference<=1e-5)){workerPoseStats.mismatches++;workerPoseStats.lastMismatch={clock,trackId:track.id,difference,facing:posed.facing?.facing??null,ownFacing:actor.facing?.facing??null,groundFit:posed.groundFit?.offset??null,ownGroundFit:actor.groundFit?.offset??null};}
   }
   const library=actor.library||animationLibrary;withBodyStance(data,track,clock,library);
   if(posed.aimYaw!=null)(data.nativeAimYaw??={})[track.id]=posed.aimYaw;else if(data.nativeAimYaw)delete data.nativeAimYaw[track.id];
   (data.nativeLanding??={})[track.id]=posed.landing??null;
   applyBoneTransforms(rig,posed.transforms);actor.facing=posed.facing??null;actor.groundFit=posed.groundFit??null;
   if(rig.bones?.length)nativeViewWorkerPoses.set(rig.bones[0],{transforms:posed.transforms,rootParent:rig.root?.parent?.matrixWorld?.elements??null});
   workerPosed=true;workerPoseStats.applied++;
  }else poseStandardBody(actor,track,clock,{rig,aim,yaw,pitch,velocity,localVelocity});}
 if(actor.nativePoseStatus==='captured')actor.groundFit=null;else if(!workerPosed)applyGroundFit(actor,track,clock);
 part('body-and-fit',partT);partT=performance.now();const handMarker=marker(rig,'right_hand'),handBone=rig.bones[handMarker.bone];
 gun.root.position.copy(rig.root.worldToLocal(markerWorld(rig,'right_hand')));
 gun.root.quaternion.copy(rig.root.getWorldQuaternion(q()).invert().multiply(handBone.getWorldQuaternion(q())).multiply(q().fromArray(handMarker.rotation)));
 updateModelWorld(gun.root);
 // Weapon IK onto the placed weapon (captured engine bones already carry it; carried turrets pose through support-animations.js).
 if(actor.nativePoseStatus!=='captured'&&!supportPose&&(!embedded||data.supported.includes(track.id)))
  applyActorWeaponIk(actor,track,clock,{rig,gun,graphKey:'spartan',mode:data.nativeBodyStance?.[track.id]?.mode==='crouch'?'crouch':'combat',dual:!!dualHands(data.actorWeapons?.[track.id])});
 // Dual wielding: the secondary-hand weapon on the unit's left_hand marker (unit def +0x1A0).
 const hands=dualHands(data.actorWeapons?.[track.id]),leftGun=hands?ensureActorLeftGun(actor,hands.secondaryId):null;
 actor.leftGun=leftGun&&mountOnHandMarker(rig,leftGun,'left_hand')?leftGun:null;
 if(actor.leftGun){actor.leftGun.root.visible=gun.root.visible;updateAmmoDisplay(actor.leftGun,null);}
 for(const slot of data.actorCarried?.[track.id]?.slots||[]){const carried=weaponBundles.has(slot.profileId)?ensureActorGun(actor,slot.profileId):null;if(!carried||carried===gun||!attachStowedWeapon(rig,carried,slot.marker))continue;
  // A carried weapon is item state 3 (stowed): its turned_on import is 0 (weapon handler 18036177C).
  carried.root.userData.nativeFunctionTagIndex=slot.tagIndex;carried.root.userData.nativeObjectImports=weaponLightingImports({itemState:'stowed',age:slot.age});
  actor.carriedCandidates.push({slot:slot.slot,tagIndex:slot.tagIndex,profileId:slot.profileId,anchor:slot.marker,source:'recorded-inventory/authored-stow-markers',drawStatus:'visible'});
 }
 const age=fireAge(track,clock),reload=reloadAge(track,clock);
 actor.label.position.fromArray(sample.position).add(v(0,0,.91));actor.label.visible=view==='orbit'||track.id!==data.focusTrack;
 actor.flash.visible=age<.075;actor.flash.position.copy(markerWorld(gun,'muzzle_flash'));actor.flash.scale.setScalar(.012+.025*Math.max(0,1-age/.075));actor.flash.rotation.z=clock;
 part('weapons-carried',partT);actor.sample=sample;actor.aim=aim;actor.reload=reload;actor.speed=speed;if(embedded){actor.label.visible=false;gun.root.visible=data.supported.includes(track.id);actor.flash.visible=actor.flash.visible&&gun.root.visible;if(actor.leftGun)actor.leftGun.root.visible=gun.root.visible;}
 }finally{betaPoseMs+=performance.now()-betaPoseStarted;}
}
function bodyContact(position,radius,previous){
 return mapCollision.contacts(position,radius,previous);
}
// Cold seeks and newly visible corpses can require hundreds of exact film
// ticks. Yield between short chunks, publish only the completed frame, and
// retain checkpoints so reversing or changing the selected player does not
// repeatedly reconstruct the same life from zero.
const physicsLives=new Map();
const preparedBodies=new Map();
// Age tick on which a death's orbit camera phase may start, from its native corpse bake (null: no bake, the delay alone).
// A published 300-tick prefix that is still moving at its end answers Infinity until the full bake replaces it.
const deathOrbitStarts=new WeakMap();
function deathOrbitStartTick(track,death,plan){
 if(!deathCamera||!death?.key||!plan?.ragdoll||!currentPhysicsContextKey)return null;
 const result=preparedBodies.get(JSON.stringify([track.id,track.lifetime,death.key])+':'+currentPhysicsContextKey);if(result?.backend!=='native')return null;
 let tick=deathOrbitStarts.get(result);
 if(tick===undefined){const root=result.bindings?.findIndex(b=>b.name==='pelvis')??-1;tick=corpseOrbitStartTick({states:result.states,bodyCount:result.bodyCount,samples:result.samples,gateTicks:plan.gateTicks??0,orbitTick:deathCamera.orbitTick(),complete:result.provenance?.bakeHorizon?.stop!=='extending',rootBody:root>=0?root:0,rate:deathCamera.rate,settleSpeed:deathCamera.settings.fallMinimumVelocity});deathOrbitStarts.set(result,tick);}
 return tick;
}
// Per-map damage accelerations and biped scales (assets/melee-struck-materials.json, read from the map files).
let deathPushBundle=null,deathUnitTags=null,deathUnitReplay=null;
function deathPushTable(){
 deathPushBundle??=fetch(new URL('./assets/melee-struck-materials.json',import.meta.url)).then(r=>r.ok?r.json():null).then(b=>b?.schema==='melee-struck-materials/v1'?b:null).catch(()=>null);
 return deathPushBundle.then(b=>b?.maps?.[(window.HaloHost||window.parent).HALO_REPLAY?.map?.sha256]??null);
}
// The unit's definition: the living track's unit-create record; a corpse track shares its datum.
function deathUnitTag(track){
 const replay=(window.HaloHost||window.parent).HALO_REPLAY;
 if(deathUnitReplay!==replay){deathUnitReplay=replay;deathUnitTags=new Map();for(const r of replay?.nativeFilmInputs?.records||[])if(r.kind==='unit-create'&&Number.isInteger(r.unitTagIndex)){if(r.trackId!=null)deathUnitTags.set('t'+r.trackId,r.unitTagIndex);if(r.datum!=null)deathUnitTags.set('d'+r.datum,r.unitTagIndex);}}
 return deathUnitTags.get('t'+track.id)??deathUnitTags.get('d'+track.datum)??null;
}
// The unit's last velocity row while it lived (rows before the death key that are not copies).
function lastLivingVelocity(datum,deathKey){
 const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];let best=null;
 for(const t of (window.HaloHost||window.parent).HALO_REPLAY?.tracks||[]){
  if(t.datum!==datum)continue;
  for(const row of t.motion||[])if(!row.inherited&&compare(row.key,deathKey)<0&&row.velocity?.length===3&&row.velocity.every(Number.isFinite)&&(!best||compare(row.key,best.key)>=0))best=row;
 }
 return best&&deathKey[0]-best.key[0]<=3?[...best.velocity]:null;
}
// Corpse bakes in flight, by prepared-body key. A bake belongs to its death,
// not to the request that started it: a seek or view change replaces the
// request, and the next one joins the running bake instead of rebuilding its
// inputs, while a bake that finishes after its request was replaced still
// lands in preparedBodies.
const corpseBakeJobs=new Map();
// Deaths preparePhysics skipped (no bake rig for the species, or a plan for
// another species). They can never be baked, so they must not hold playback.
const unbakeableBodies=new Set();
const collisionContextIds=new Map();
const nativeWorldUnavailable=new Map();
// Installed death clips and the per-film ragdoll gate plan (corpse-ragdoll-gate.js).
let deathAnimations=null,corpsePlans=null,corpsePlanReplay=null,directionalDamage=null;
// Corpse species = recorded appearance at the death boundary (model 1 = Elite),
// the input that also selects the actor rig. Each species keeps its own bundle,
// evaluator, defaults and physics profile; nothing substitutes across skeletons.
const deathSpeciesOf=(track,key)=>recordedAppearance(track,key[0],key[1])?.model===1?'elite':'spartan';
const deathSet=species=>species==='elite'?deathAnimations?.elite??null:deathAnimations;
const eliteNativeCorpse=actor=>actor.rigVariant==='elite'&&!!deathAnimations?.elite;
function corpsePlan(death){
 const replay=(window.HaloHost||window.parent).HALO_REPLAY;
 if(!deathAnimations||!replay)return null;
 // Playback-client ragdoll switch (corpse-ragdoll-gate.js NATIVE_RAGDOLL_SWITCH);
 // a failure there plans with the previous host-start rule instead.
 const nativeSwitch=window.HaloPrototype?.nativeRagdollSwitch!==false;
 if(corpsePlanReplay!==replay||corpsePlans?.nativeSwitch!==nativeSwitch){
  const plan=switchOn=>{const plans=planCorpseRagdolls(replay,deathAnimations.bundle,deathAnimations.deathPingDamage,{nativeSwitch:switchOn,bundleFor:living=>deathSet(deathSpeciesOf(living,living.end))?.bundle??null});plans.nativeSwitch=nativeSwitch;return plans;};
  try{corpsePlans=plan(nativeSwitch);}catch(error){if(!nativeSwitch)throw error;window.slicePreview.nativeRagdollSwitchError=error.message;corpsePlans=plan(false);}
  corpsePlanReplay=replay;}
 const key=`${death.track?.datum}:${death.key[0]}`;
 let plan=corpsePlans.get(key);
 if(!plan){
  // A vitality boundary can precede the ownership handoff by a tick or two.
  // Gate ticks stay anchored to the recorded handoff, re-expressed from this key.
  for(const candidate of corpsePlans.values())if(candidate.datum===death.track?.datum&&Math.abs(candidate.deathKey[0]-death.key[0])<=3){plan=Object.freeze({...candidate,gateTicks:Math.max(0,candidate.gateTicks+candidate.deathKey[0]-death.key[0])});break;}
  if(!plan){const set=deathSet(death.track?deathSpeciesOf(death.track,death.key):'spartan');if(!set)return null;plan=fallbackCorpsePlan(set.bundle,death,replay.rate?.value??60);}
  corpsePlans.set(key,plan);
 }
 return plan;
}
const deathFacing=(death,fallbackAim)=>{const aim=death.sample.aim?.direction||fallbackAim||[1,0,0];return Math.atan2(aim[1],aim[0]);};
// The corpse keeps replicating its facing (aimDirectionPacked) after death, and it
// turns within a tick of the boundary. Dead character physics (6c7930) rotates
// the clip's DxDy by that facing: in Construct's keyframe-matched deaths the
// recorded corpse velocity follows it to a median 0.3 deg (living aim: 10 deg).
const corpseFacing=(sample,death,fallbackAim)=>{const aim=sample?.aim?.direction;return aim?Math.atan2(aim[1],aim[0]):deathFacing(death,fallbackAim);};
// The living third-person pose at the death boundary: the pose the death ping's
// state change captures (a4ee50), i.e. the unit's last living node pose in its
// own frame. Every input is the death's own: the boundary's recorded aim,
// motion, action, native channel and weapon, and the life's timelines (body
// facing, leg base, motor, stance) at its last living tick. Nothing is read
// from the per-track maps of the current frame packet: those hold the cursor
// tick's values (the aim offset of a still-living player leaked into the gate
// pose, so one death baked differently depending on where the cursor was).
// halo3.dll, Cyberdyne 6eef7f40 against recording 68c0c1f3, 64 of 64 deaths on
// the film's death tick: an animated death keeps every node's local pose (per
// node residual median 0.9 deg, a living tick's 0.9) while the object turns as
// a whole to the corpse's replicated facing in that tick (median 71 deg, up to
// 180; turn = corpse facing - body facing, not - aim); an immediate ragdoll is
// not turned (median 4 deg, its first physics step).
const deathEntryPoseOwners=new WeakMap();
function deathLivingInputs(death){
 const track=death?.track;if(!track||!death.sample?.position)return null;
 const clock=death.key[0],order=death.key[1]-1,library=weaponBundles.get(death.weaponId)?.library||animationLibrary,channel=death.nativeCharacterChannel??null;
 // The life's timelines end with it: the last living tick holds the last motor, facing and leg decision.
 const living=Math.max(track.start?.[0]??clock,Math.min(clock,(track.end?.[0]??Infinity)-1)),locomotion=window.HaloPrototype?.nativeLocomotion!==false;
 const aim=death.sample.aim?.direction??[1,0,0],yaw=Math.atan2(aim[1],aim[0]),pitch=Math.asin(Math.max(-1,Math.min(1,aim[2])));
 // Both hands (dual wield) come from the recorded inventory of the last living tick, when it still holds the death's weapon.
 nativeLocomotion.replay();const sampled=actorPose.locomotionSource?.sample(track,living)?.weapon,weapon=sampled?.id===death.weaponId?sampled:null;
 const facing=embedded&&locomotion&&!(library.nativeDual&&dualHands(weapon))?nativeLocomotion.facing(track,library.nativeLocomotionClipSet?.(),living):null;
 const airborne=facing?bodyPoseAirborne(track,living):bodyAirborne(track,clock),landing=facing?bodyLandingBlend(track,living):null;
 const velocity=v(...recordedMotion(track,clock,{...data.samplingOptions,order}).velocity);velocity.z=0;velocity.applyAxisAngle(axisZ,-(facing?.facing??yaw));
 const stance=bodyStance(track,living,library),id=track.id;
 // Film-wide values only (start, rate, events, shots); the per-track maps are built here.
 const frame={start:data.start,rate:data.rate,events:data.events,shots:data.shots,order,nativeLocomotion:locomotion?nativeLocomotion:null,
  nativeBodyStance:stance?{[id]:stance}:{},nativeAimYaw:{[id]:facing?wrapAngle(yaw-facing.facing):0},nativeLanding:{[id]:landing},
  nativeCharacterChannels:{[id]:channel},actorWeapons:{[id]:weapon},...(data.actions?{actions:{[id]:death.action??null}}:{})};
 // An accepted native channel is keyed to the boundary tick itself.
 return {track,library,frame,velocity,pitch,airborne,facing,clock:channel?clock:living};
}
function deathLivingPose(death){
 let owner=deathEntryPoseOwners.get(death);
 try{const x=deathLivingInputs(death);if(!x)return null;if(!owner)deathEntryPoseOwners.set(death,owner={});
  return x.library.withPoseStorage(owner,()=>x.library.thirdPerson(x.track,x.clock,x.frame,x.velocity,x.pitch,x.airborne));}
 catch{return null;}
}
// Melee strike point (halo3.dll 35A480, type 0): the attacker's "melee" marker when its model has
// one (343D74 marker string 0xA; mp_elite does), with the marker's forward as the effect direction,
// else the object's bounding-sphere centre (object +0x1C) = root node (pelvis) * the definition's
// bounding offset (H3EK biped tags: mp_masterchief -0.02,0,0; mp_elite -0.05,0,0). mp_masterchief
// has no "melee" marker, so a Spartan's puff sits at its pelvis, lower when crouched (native
// recording: 0.309..0.359 above the origin standing, 0.180 crouched).
// The attacker's own rig is posed at the strike tick with that tick's weapon and action, read, and
// posed again by the actor loop that follows. The game's clear-line test from the sphere centre to
// the marker (1FE5D4, falls back to the centre) is not run. HaloPrototype.meleeStrikePose=false
// keeps the origin + 0.338 stand-in of native-impact-effects.js.
const MELEE_BOUNDING_OFFSET={spartan:[-.02,0,0],elite:[-.05,0,0]},meleeStrikePoints=new Map();let meleeStrikeReplay=null;
function resolveMeleeStrikePoints(clock,detailed){
 const timeline=nativeImpactScene?.timeline,replay=(window.HaloHost||window.parent).HALO_REPLAY,state={strikes:0,resolved:0,marker:0,sphere:0,waiting:0,failed:0};
 if(!embedded||!timeline?.records||!replay||window.HaloPrototype?.meleeStrikePose===false){if(window.slicePreview)window.slicePreview.meleeStrikePoints=null;return;}
 if(meleeStrikeReplay!==replay){meleeStrikePoints.clear();meleeStrikeReplay=replay;}
 const records=timeline.meleeStrikeRecords??=timeline.records.filter(r=>r.attackerTrackId!=null||r.markerTrackId!=null&&r.markerName&&!r.firstPersonMarker),seen=new Set(),who=r=>r.attackerTrackId??r.markerTrackId;
 for(const record of records){
  const named=record.attackerTrackId==null,id=(named?'m:'+record.markerName+':':'')+who(record)+':'+record.key[0]+':'+record.key[1];let found=meleeStrikePoints.get(id);
  if(!found&&!seen.has(id)&&detailed&&clock>=record.key[0]-30&&clock<=record.key[0]+120){
   seen.add(id);const actor=actors.find(a=>a.track?.id===who(record)&&a.rig&&a.rigVariant),track=actor?.track,tick=record.key[0];
   if(actor&&(recordedAppearance(track,tick,record.key[1])?.model===1?'elite':'spartan')===actor.rigVariant){
    const saved={order:data.order,actions:data.actions,weapons:data.actorWeapons};
    try{
     const sample=historicalBodySample((window.HaloHost||window.parent).HaloPlayback,track,tick,replay.rate.value,data.samplingOptions);
     if(!sample?.position||sample.vehicleSeat)throw Error('no free-standing sample at the strike');
     nativeLocomotion.replay();const sampled=actorPose.locomotionSource?.sample(track,tick)??null,action=(window.HaloHost||window.parent).HaloBodyAnimationSource?.sample(track,tick)?.action??bodyUnitAction(track,tick,sampled);
     data.order=record.key[1];if(data.actions)data.actions={...data.actions,[track.id]:action??null};data.actorWeapons={...data.actorWeapons,[track.id]:sampled?.weapon??data.actorWeapons?.[track.id]};
     pose(actor,sample,tick,false);actor.rig.root.updateMatrixWorld(true);
     // An animation effect's own marker (hammer_detonation): the point only, and nothing when the rig lacks it.
     const m=marker(actor.rig,named?record.markerName:'melee');if(named&&!m)throw Error('rig has no marker '+record.markerName);
     const bone=m?actor.rig.bones[m.bone]:actor.rig.bones[0];
     const point=bone.localToWorld(v(...(m?m.position:MELEE_BOUNDING_OFFSET[actor.rigVariant]))).toArray();
     const direction=m?v(1,0,0).applyQuaternion(m.rotation?q().fromArray(m.rotation):q()).applyQuaternion(bone.getWorldQuaternion(q())).normalize().toArray():null;
     if(!point.every(Number.isFinite)||direction&&!direction.every(Number.isFinite))throw Error('strike pose is not finite');
     // Unit forward (unit +0x5C) is the posed body's facing; the film's objectOrientations row is the spawn's.
     const forward=v(1,0,0).applyQuaternion(actor.rig.root.getWorldQuaternion(q())).setZ(0).normalize().toArray();
     if(!forward.every(Number.isFinite)||!Math.hypot(...forward))throw Error('strike facing is not finite');
     found={point,direction:direction??forward,normal:forward.map(x=>-x),source:m?'marker':'sphere',height:point[2]-sample.position[2],pointOnly:named};
    }catch(error){found={failed:String(error?.message??error)};}
    finally{data.order=saved.order;data.actions=saved.actions;data.actorWeapons=saved.weapons;}
    meleeStrikePoints.set(id,found);
   }
  }
  if(found?.point&&record.strikePoint!==found){record.strikePoint=found;record.position=found.point;if(!found.pointOnly){record.direction=found.direction;record.normal=found.normal;}else record.approximate=null;}
 }
 const ids=new Set(records.map(r=>(r.attackerTrackId==null?'m:'+r.markerName+':':'')+who(r)+':'+r.key[0]+':'+r.key[1]));state.strikes=ids.size;
 for(const id of ids){const f=meleeStrikePoints.get(id);if(!f)state.waiting++;else if(f.failed){state.failed++;state.lastFailure=f.failed;}else{state.resolved++;state[f.source]++;}}
 window.slicePreview.meleeStrikePoints=state;
}
// Death clip pose at `ageTicks` after the boundary, at the recorded corpse
// root. Engine dead bipeds keep animating until the ragdoll gate (3d1d28).
// For the first 0.2667 s the clip blends in from the last living pose.
function applyDeathClip(rig,plan,ageTicks,position,yaw,death=null){
 const rate=(window.HaloHost||window.parent).HALO_REPLAY?.rate?.value??60,frame=deathClipFrame(plan.clip,ageTicks,rate);
 rig.reset?.();rig.root.position.fromArray(position);rig.root.rotation.set(0,0,yaw);
 const set=deathSet(plan.species);if(!set)throw Error('Death animations unavailable for '+plan.species);
 let pose=set.evaluator.base(set.defaults,plan.clip.index,frame);
 // The native entry blend (aaa020) also applies to Elites, but the viewer has no
 // native-evaluated living Elite pose to capture: that blend input is unresolved.
 const weight=deathEntryBlendWeight(ageTicks,rate),living=weight<1&&plan.species!=='elite'?deathLivingPose(death):null;
 if(living)pose=blendDeathEntry(living,pose,weight);
 animationLibrary.applyDirect([rig],pose);
 updateModelWorld(rig.root);
 return frame;
}
// Replicated corrections for the native bake: every explicit corpse update runs
// through selector 57A24 / hard setter 58890 inside the simulation. The helper
// hosts only playback simulation type 4 outside Forge; other films keep the
// uncorrected bake and say why. Authority (1E364) compares the corpse player's
// machine with the film header's local machine; an unknown identity omits corrections.
function corpseCorrectionRequest(track,death,life,species,plan=null){
 const replay=(window.HaloHost||window.parent).HALO_REPLAY,options=replay?.gameOptions,defaults=deathSet(species)?.defaults;
 if(!options)return {omitted:'film game options unavailable'};
 if(options.gameSimulation!==4)return {omitted:`playback simulation type ${options.gameSimulation} not hosted (type 5 needs capsule overlap 1457B8)`};
 if(options.gameEngine===5)return {omitted:'Forge special-player test not hosted'};
 if(!defaults)return {omitted:'render-model defaults unavailable'};
 let inputs;try{inputs=corpseCorrectionInputs(replay,track.datum,death.key[0],options);}catch(error){return {omitted:error.message};}
 if(!inputs)return {omitted:'corpse lifetime not found'};
 // Authority 1E364 of a dead unit is 0: it has no player any more (unit +0x178 / +0x2A0 are NONE from the first dead
 // tick, measured on the MCC recording; corpse-ragdoll-gate.js replicatedCorrectionPlan), also on the recording machine.
 const authority=0;
 // Animation state airborne_dead / landing_dead makes predicate 58804 true for an update without a retained reason.
 const airborneDead=plan?.deathPing===5||/airborne_dead|landing_dead/.test(plan?.clip?.name??'');
 // Root body node = first skeleton node with a PHMO body (pelvis); its
 // render-model default chain is what 1647C0 multiplies by the inverse of.
 const root=defaults.nodes.findIndex(n=>n.name==='pelvis');if(root<0)return {omitted:'pelvis node unavailable'};
 const chain=[],object=new T.Matrix4(),local=new T.Matrix4();
 for(let i=root;i>=0;i=defaults.nodes[i].parent)chain.unshift(i);
 for(const i of chain){const p=defaults.poses[i];object.multiply(local.compose(p.p,p.q,new T.Vector3(p.s,p.s,p.s)));}
 return {replicatedCorrections:{inputs,startClock:life.start[0],authority,airborneDead,rootNode:'pelvis',rootDefault:[...object.elements]}};
}
// Native bake horizon (gap #37): the corpse's recorded life after its ragdoll
// start, so later film updates and settling are simulated (native-corpse-
// replay.js NATIVE_CORPSE_PUBLISHED_TICKS). Opt out with
// HaloPrototype.nativeCorpseLifetimeBake=false (legacy 300 ticks).
function corpseBakeHorizon(track,life){
 if(window.HaloPrototype?.nativeCorpseLifetimeBake===false)return null;
 const end=track.end?.[0]??track.positions?.at(-1)?.[0],ticks=Number.isFinite(end)?Math.floor(end-life.start[0]):NaN;
 return Number.isInteger(ticks)&&ticks>300?ticks:null;
}
// Powered ragdoll relaxation inputs for the native bake (relaxationTables in
// native-corpse-replay.js). `rig` still holds the gate pose the bodies are built
// from, which B25580 reads at creation. Elite graphs have no exported relaxation.
function corpseRelaxationRequest(rig,death,plan,species,bake=null){
 const set=deathSet(species),relax=set?.bundle?.relaxationPose;
 if(species!=='spartan')return {omitted:'relaxation_poses not exported for '+species};
 if(!relax)return {omitted:'death bundle lacks relaxation_poses'};
 // A bake worker builds the tables itself from these inputs (native-corpse-replay.js relaxationFromInputs): the
 // tables were tens of MB of nested arrays per corpse, built and cloned on the render thread (11-20 hitch census).
 if(bake?.workerRelaxation===true){const living=deathLivingPose(death);return {relaxationInputs:{species,bones:rig.bones.map(b=>b.name),gateLocals:rig.bones.map(b=>rig.byName[b.name].quaternion.toArray()),living:living?{nodes:living.nodes.map(n=>n.name),q:living.poses.map(p=>[p.q.x,p.q.y,p.q.z,p.q.w]),p:living.poses.map(p=>[p.p.x,p.p.y,p.p.z]),s:living.poses.map(p=>p.s)}:null,gateTicks:plan.gateTicks,rate:(window.HaloHost||window.parent).HALO_REPLAY?.rate?.value??60}};}
 return relaxationTables({evaluator:set.evaluator,defaults:set.defaults,relax,bones:rig.bones.map(b=>b.name),gateLocal:name=>rig.byName[name].quaternion,
  living:deathLivingPose(death),gateTicks:plan.gateTicks,rate:(window.HaloHost||window.parent).HALO_REPLAY?.rate?.value??60});
}
// Recorded corpse root velocity at the ragdoll start: the newest non-inherited
// motion row of this object between the death boundary and the start tick.
function corpseMotionAt(datum,deathKey,startKey){
 const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];let best=null;
 for(const t of (window.HaloHost||window.parent).HALO_REPLAY?.tracks||[]){
  if(t.datum!==datum)continue;
  for(const row of t.motion||[])if(!row.inherited&&compare(row.key,deathKey)>=0&&compare(row.key,startKey)<=0&&row.velocity?.length===3&&row.velocity.every(Number.isFinite)&&(!best||compare(row.key,best.key)>=0))best=row;
 }
 return best&&{key:[...best.key],velocity:[...best.velocity],sourceBit:best.sourceBit,source:'recorded-corpse-velocity-at-ragdoll-start'};
}
let physicsBake=null,physicsBakeIdentity=null,currentPhysicsContextKey=null,currentPhysicsContextKeyTimer=0,currentPhysicsContextEpoch=null,currentPhysicsContextClock=null,currentPhysicsRangeKey=null,currentPhysicsModelsReady=null,currentPhysicsModelsRevision=null;
let physicsCacheHits=0;
const physicsBakeDiagnostics={contextMismatch:0,prefixMismatch:0,missingBake:0,accepted:0,events:[]};
const physicsBakeDiagnosticEvents=new Set();
function recordPhysicsBakeDiagnostic(kind,details){
 if(window.HaloPrototype?.physicsBakeDiagnostics!==true)return;
 physicsBakeDiagnostics[kind]++;
 const signature=kind+':'+details.key;
 if(kind!=='accepted'&&!physicsBakeDiagnosticEvents.has(signature)&&physicsBakeDiagnostics.events.length<24){physicsBakeDiagnosticEvents.add(signature);physicsBakeDiagnostics.events.push({kind,...details});}
 window.slicePreview.physicsBakeDiagnostics=physicsBakeDiagnostics;
}
function firstBakePrefixDifference(life,result){
 const tick=life.ragdoll.tick,state=life.ragdoll.captureState();
 if(tick>=result.samples)return {field:'tick',tick,actual:tick,expectedMax:result.samples-1};
 if(state.bodies.length!==result.bodyCount)return {field:'bodyCount',tick,actual:state.bodies.length,expected:result.bodyCount};
 let offset=tick*result.bodyCount*14;
 for(let body=0;body<state.bodies.length;body++)for(const field of ['position','previous','rotation','previousRotation'])for(let component=0;component<state.bodies[body][field].length;component++){
  const actual=state.bodies[body][field][component],expected=result.states[offset++];
  if(!Object.is(actual,expected))return {field,body,component,tick,actual,expected};
 }
 for(let component=0;component<3;component++){
  const actual=life.anchor.getComponent(component),expected=result.anchors[tick*3+component];
  if(!Object.is(actual,expected))return {field:'anchor',component,tick,actual,expected};
 }
 return {field:'unknown',tick};
}
function physicsContextKey(){
 if(physicsBake instanceof NativeCorpseBakeCache)return JSON.stringify([NATIVE_CORPSE_VERSION,physicsBake.config.mapSha256,'authored-static-mopp']);
 mapMesh.updateMatrixWorld();const models=replayOverlays?.environment.models,meshes=[];
 if(models?.ready){models.group.updateMatrixWorld(true);models.group.traverseVisible(mesh=>{if(mesh.isMesh&&!mesh.userData.editorMarker){const g=mesh.geometry;meshes.push([g.uuid,g.attributes.position.version,g.index.version,mesh.matrixWorld.toArray()]);}});}
 // Match actual collision inputs and callback order, rather than every decoded
 // object (including objects which have no loaded environmental collision mesh).
 return JSON.stringify([mapMesh.userData.environmentRangeKey,geom.attributes.position.version,geom.index.version,mapMesh.matrixWorld.toArray(),!!models?.ready,meshes]);
}
// The engine ragdolls at the gate tick, from the death clip's pose there and
// the corpse's replicated velocity; the kill push is already in that velocity.
// Ragdoll creation (b25ce0 -> a95f90) takes the bodies from the animated node
// matrices, so the body does not move on the gate tick. The replicated origin
// does: from that tick it is ragdoll-derived (Construct: 0.14-0.19 lower on
// flat ground). The bake therefore starts from the clip at the last
// character-physics origin and facing, the tick before the gate.
function ragdollStartPlacement(track,death,plan,fallbackAim){
 const animated=plan.gateTicks>0?HaloPlayback.sampleTrack(track,death.key[0]+plan.gateTicks-1,{interpolate:true,staleAfter:Infinity}):null;
 // A ragdoll on the death tick has no animated tick: the engine does not turn
 // it (deathLivingInputs), so its bodies are built from the last living world
 // pose, whose root faces the body's native facing, not the aim. Elites have
 // no native-evaluated living pose and keep the recorded aim.
 let living=null;if(plan.gateTicks===0&&plan.species!=='elite')try{living=deathLivingInputs(death)?.facing??null;}catch{}
 return {origin:animated?.position||death.sample.position,facing:living?living.facing:corpseFacing(animated,death,fallbackAim)};
}
function newPhysicsLife(rig,track,death,fallbackAim,plan){
 // Anchor deltas are measured from the first ragdoll-derived origin.
 const start=[death.key[0]+plan.gateTicks,death.key[1]];
 const position=HaloPlayback.sampleTrack(track,start[0],{interpolate:true,staleAfter:Infinity})?.position||death.sample.position;
 const placement=ragdollStartPlacement(track,death,plan,fallbackAim);
 // Reconstruction policy: use the same preceding tick as the animated origin,
 // including all its ordered motion updates. H3 creation selects the faster of
 // the gate tick's character-physics velocity and the character body's cached
 // velocity. That cache was assigned on the previous tick, which is this row;
 // the gate tick's own output is not replicated (native-corpse-replay.js and
 // death-airborne-handoff-trace). Do not certify this row as the exact input.
 // Immediate ragdolls retain the death-boundary velocity including kill push.
 const velocityKey=plan.gateTicks>0?[start[0]-1,Infinity]:death.key;
 const initialMotion=corpseMotionAt(track.datum,death.key,velocityKey)??recordedDeathMotion(track,death.key)??{velocity:death.velocity,source:'recorded-position-difference-fallback',key:death.key};
 applyDeathClip(rig,plan,plan.gateTicks,placement.origin,placement.facing,death);
 // Replicated velocity describes the same root translation already supplied
 // by the recorded corpse anchors. It is not an additional ragdoll impulse.
 const ragdoll=new SpartanRagdoll(rig,deathSet(plan.species).physics,v(),bodyContact,true),anchor=v(...position);
 return {ragdoll,anchor,initialMotion,start,bakeRig:serializeBakeRig(rig),checkpoints:[{tick:0,state:ragdoll.captureState(),anchor:anchor.clone()}]};
}
function bakePrefixMatches(life,result){
 const tick=life.ragdoll.tick;if(tick>=result.samples)return false;
 const state=life.ragdoll.captureState();let offset=tick*result.bodyCount*14;
 if(state.bodies.length!==result.bodyCount)return false;
 for(const b of state.bodies)for(const row of [b.position,b.previous,b.rotation,b.previousRotation])for(const x of row)if(!Object.is(x,result.states[offset++]))return false;
 return life.anchor.toArray().every((x,i)=>Object.is(x,result.anchors[tick*3+i]));
}
// v9: missingPreparedDeaths optimized — cache frame identity to avoid per-frame JSON.stringify
function missingPreparedDeaths(frame=data){
 if(betaLiveDeaths)return [];
 // Unsupported species keep their existing pose fallback and cannot produce
 // a bake. Filter those and denied ragdolls before the backend identity check,
 // including the first frame before a physics pool has been initialized.
 const current=currentDeathDescriptors(frame).filter(row=>corpsePlan(row.death)?.ragdoll===true&&!unbakeableBodies.has(deathPreparationKey(row)));
 if(!current.length)return current;
 const native=physicsBake instanceof NativeCorpseBakeCache;
 // A frame may first be checked before its native bake pool exists. Cache each
 // backend separately so that initializing native physics cannot retain the
 // earlier software identity and request the same corpse indefinitely.
 const identityField=native?'_nativePhysicsIdentity':'_softwarePhysicsIdentity';
 const identity=frame[identityField]??(frame[identityField]=JSON.stringify([frame.nativePoseIdentity,native?NATIVE_CORPSE_VERSION:'software']));
 if(physicsBakeIdentity!==identity)return current;
 const context=native?physicsContextKey():'recorded-environment';
 return current.filter(row=>!preparedBodies.has(deathPreparationKey(row)+':'+context));
}
function compilePreparedScene(visibleOnly=false){
 // Three.compileAsync normally traverses hidden future rigs as well. Keep the
 // real scene as the lighting/render-state target without reparenting objects.
 const input=visibleOnly?{traverse:callback=>scene.traverseVisible(callback),traverseVisible:callback=>scene.traverseVisible(callback)}:scene;
 return renderer.compileAsync(input,camera,scene);
}
function exposureFrameToken(frame,{clock,viewKey,controls,poseSources,assetStates}){
 // Parent frames are rebuilt even while paused. Join by sampled render inputs,
 // not packet identity or draw counters. Full immutable replay track streams
 // are already bound by film/map identity and must not be serialized per draw.
 const inputs=['playerModels','beanFun','weaponSupported','vehicleHud','actorSamples','actorWeapons','actorCarried','actions','deaths','nativeCharacterChannels','shieldInputs','coatingInputs','nativeZoom','playbackZoom','nativeViewZoom','ammo','shots','events','throwReleases','overlays'];
 return JSON.stringify([frame.nativePoseIdentity,frame.visuals,clock,frame.order,viewKey,frame.weaponProfile?.id,Object.fromEntries(inputs.map(key=>[key,frame[key]])),controls,poseSources,assetStates],(key,value)=>key==='track'&&value?{id:value.id,lifetime:value.lifetime,datum:value.datum,tagIndex:value.tagIndex}:ArrayBuffer.isView(value)?Array.from(value):value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(name=>[name,value[name]])):value);
}
// v8: this draw owns the input references/options. Resolve at most once, only
// when exposure preparation actually needs an immutable cancellation snapshot.
function lazyExposureFrameToken(frame,options){let token;return ()=>token??(token=exposureFrameToken(frame,options));}
async function warmPreparedScene(scheduler,{visibleOnly=false}={}){
 // Shader linking does not submit geometry or exercise the driver's first draw.
 // Use the actual canvas output configuration with an empty scissor. Geometry
 // is submitted, but neither draws nor clears can change the preserved image.
 // No full-world redraw is needed before a task yield.
 const drawables=[];(visibleOnly?scene.traverseVisible.bind(scene):scene.traverse.bind(scene))(object=>{if(object.material)drawables.push(object);});
 const timings=window.slicePreview.warmPreparedScene={startedAt:performance.now(),phase:'batches',visibleOnly,totalDrawables:drawables.length,batches:[]},batchSize=visibleOnly?Math.max(1,drawables.length):32;
 for(let start=0;start<drawables.length;start+=batchSize){
  const batch={index:timings.batches.length,objects:Math.min(batchSize,drawables.length-start),startedAt:performance.now(),phase:'setup'};timings.batches.push(batch);timings.currentBatch=batch.index;
  const saved=[],target=renderer.getRenderTarget(),viewport=renderer.getViewport(new T.Vector4()),scissor=renderer.getScissor(new T.Vector4()),scissorTest=renderer.getScissorTest(),autoClear=renderer.autoClear;
  try{
   if(!visibleOnly){
    scene.traverse(object=>{if(object.isLight)return;saved.push([object,object.visible,object.frustumCulled]);object.visible=!object.material;object.frustumCulled=false;});
    // Keep source parents visible too: a drawable can own another drawable.
    for(let i=start;i<Math.min(start+batchSize,drawables.length);i++)for(let object=drawables[i];object;object=object.parent)object.visible=true;
   }
   renderer.setRenderTarget(null);renderer.setViewport(0,0,1,1);renderer.setScissor(0,0,0,0);renderer.setScissorTest(true);renderer.autoClear=true;
   batch.phase='renderer-render';const renderStartedAt=performance.now();
   try{renderer.render(scene,camera);}finally{batch.rendererRenderMs=performance.now()-renderStartedAt;}
  }finally{
   for(const [object,visible,frustumCulled]of saved){object.visible=visible;object.frustumCulled=frustumCulled;}
   renderer.setRenderTarget(target);renderer.setViewport(viewport);renderer.setScissor(scissor);renderer.setScissorTest(scissorTest);renderer.autoClear=autoClear;
   batch.restoreDrawMs=0;batch.elapsedMs=performance.now()-batch.startedAt;
  }
  batch.phase='complete';
  const pending=scheduler.checkpoint('first-use-draw');if(pending)await pending;
 }
 timings.phase='fence-submit';const gl=renderer.getContext(),fenceStartedAt=performance.now(),fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);gl.flush();timings.fenceSubmitMs=performance.now()-fenceStartedAt;timings.phase='fence-wait';
 const fenceWaitStartedAt=performance.now();timings.fencePolls=0;
 try{await new Promise((resolve,reject)=>{const poll=()=>{try{scheduler.check?.();timings.fencePolls++;const status=gl.clientWaitSync(fence,0,0);if(status===gl.WAIT_FAILED)reject(Error('Playback GPU preparation failed'));else if(status===gl.TIMEOUT_EXPIRED)setTimeout(poll,5);else resolve();}catch(error){reject(error);}};poll();});}
  finally{gl.deleteSync(fence);}
 timings.fenceWaitMs=performance.now()-fenceWaitStartedAt;timings.elapsedMs=performance.now()-timings.startedAt;timings.phase='complete';
}
let preparationGeneration=0;
window.addEventListener('pagehide',()=>preparationGeneration++,{once:true});
function cancelPreparation({retainNative=false}={}){preparationGeneration++;if(!retainNative||!(physicsBake instanceof NativeCorpseBakeCache))physicsBake?.cancel();}
// First use: opening the native corpse backend deploys the helper runtime,
// exports NativeWorldAssets (cold data dir, about 3.2 s for Construct) and
// loads the PHMO catalog. Start it on the first film frame instead of at the
// first death; preparePhysics joins the same promise. The catalog world stays
// open as the first bake's world (NativeCorpseBakeCache warm world).
let physicsBackendPending=null;
function ensurePhysicsBackend(replay){
 return physicsBackendPending??=(async()=>{
  const desktop=(window.HaloHost||window.parent).MCCDesktop,mapSha256=replay?.map.sha256;
  // Every map first tries the installed engine's own corpse physics. A map
  // without native collision assets (for example multi-BSP campaign levels)
  // keeps the software reconstruction for the rest of this session.
  let nativeConfig=desktop?.native&&mapSha256&&replay.rate.value===60&&!nativeWorldUnavailable.has(mapSha256)?{filmId:new URL((window.HaloHost||window.parent).location.href).searchParams.get('film'),tickRate:60,mapSha256}:null;
  const identityFor=native=>JSON.stringify([data.nativePoseIdentity,native?NATIVE_CORPSE_VERSION:'software']);
  if(!physicsBake||physicsBakeIdentity!==identityFor(nativeConfig)){
   physicsBake?.dispose();physicsBake=null;preparedBodies.clear();unbakeableBodies.clear();mapMesh.updateMatrixWorld();
   if(nativeConfig){
    // 11-20: the bake's JS runs in a worker (native-corpse-bake-worker.js) unless HaloPrototype.corpseBakeWorker=false.
    const candidate=window.HaloPrototype?.corpseBakeWorker===false?new NativeCorpseBakeCache(desktop.native,nativeConfig):new NativeCorpseBakeWorker(desktop.native,nativeConfig);
    try{await candidate.initialize(identityFor(nativeConfig));physicsBake=candidate;physicsBakeIdentity=identityFor(nativeConfig);}
    catch(error){candidate.dispose();nativeWorldUnavailable.set(mapSha256,error.message);nativeConfig=null;}
   }
   if(!physicsBake){physicsBake=new RagdollBakePool(Math.max(1,(navigator.hardwareConcurrency||4)-2));physicsBakeIdentity=identityFor(null);await physicsBake.initialize(physicsBakeIdentity,{positions:geom.attributes.position.array,indices:geom.index.array,matrixWorld:mapMesh.matrixWorld.toArray()});}
  }
  return physicsBake instanceof NativeCorpseBakeCache?nativeConfig:null;
 })().finally(()=>{physicsBackendPending=null;});
}
async function preparePhysics(descriptors,onProgress=()=>{},{scope='film',prepareScene=true}={}){
 if(!data?.nativePoseIdentity)throw Error('Film identity unavailable');
 const generation=++preparationGeneration,sourceIdentity=JSON.stringify(data.nativePoseIdentity),replay=(window.HaloHost||window.parent).HALO_REPLAY;
 // Concurrent corpse baking and GPU warmup can leave the world shader unlinked.
 // Keep overlap available for diagnostics, but serialize by default.
 const visibleOnly=scope==='window',start=performance.now(),jobs=[],overlapCorpseAndScene=prepareScene&&descriptors.length>0&&(window.HaloHost||window.parent).HaloPreparationOverlap===true;let bake,jobError,done=0,contextKey=null,triangleMasks=new Map(),environmentSnapshots=new Map(),environmentClocks=new Map(),corpseJobs;
 const restoreLiveEnvironment=()=>applyEnvironmentGeometry(mapMesh,mapData,data.overlays?.environment,replayOverlays?.environment);
 const check=()=>{if(generation!==preparationGeneration||JSON.stringify(data.nativePoseIdentity)!==sourceIdentity||(window.HaloHost||window.parent).HALO_REPLAY!==replay)throw Error('Playback preparation cancelled');if(jobError)throw jobError;};
 const backgroundSlices=!prepareScene;
 // Background slices adapt to the frame (11-20): a frame over the 60 Hz budget gets 0.5 ms of baking, otherwise 2 ms
 // (the look-ahead bake was 1.4 ms of a 16 ms frame in the 11-20 profile).
 const scheduler=new PreparationScheduler({...(backgroundSlices?{budgetMs:2,wait:()=>new Promise(resolve=>{scheduler.budgetMs=(window.slicePreview.performance?.drawMs??0)>14?0.5:2;window.slicePreview.bodiesAwaitingBake?setTimeout(resolve,0):requestAnimationFrame(()=>setTimeout(resolve,0));})}:{}),check,beforeYield:restoreLiveEnvironment,onYield:state=>window.slicePreview.preparationWork=state});
 const stageTimings=[];
 const measureStage=async(stage,run)=>{
  const startMs=performance.now()-scheduler.started;
  window.slicePreview.preparationWork={...scheduler.snapshot(stage),stageTimings:stageTimings.slice()};
  try{return await run();}
  finally{stageTimings.push({stage,startMs,durationMs:performance.now()-scheduler.started-startMs});}
 };
 try{
 await replayOverlays?.environment.promise;
 check();
 if(visibleOnly){await replayOverlays?.groundWeapons.promise;if(replayOverlays?.groundWeapons.error)throw Error(replayOverlays.groundWeapons.error);}
 else await replayOverlays?.groundWeapons.prepare((window.HaloHost||window.parent).HALO_REPLAY?.groundWeapons);
 check();
 await replayOverlays?.vehicles.prepare();
 check();
 // Collision preparation must match draw()'s unfiltered replay environment.
 // Native material retention filters presentation only; using that subset here
 // changes the physics context and repeatedly invalidates the completed bake.
 const environmentState=data.overlays?.environment;
 applyEnvironmentGeometry(mapMesh,mapData,environmentState,replayOverlays?.environment);
 if(descriptors.length){
  let nativeConfig=await ensurePhysicsBackend(replay);
 check();bake=physicsBake;
 // Demand is what the current frame is waiting to show. Look-ahead deaths in
 // this request queue behind it and do not make a running extension yield.
 if(nativeConfig){const shown=new Set(missingPreparedDeaths().map(deathPreparationKey));bake.prioritize(descriptors.map(deathPreparationKey).filter(key=>shown.has(key)));}
 // Object motion changes transforms, but the BSP mask changes only when the
 // authored geometry ranges change. Keep immutable masks within this bake.
 const triangleMask=()=>{
  const ranges=mapMesh.userData.environmentRangeKey;
  const key=typeof ranges==='string'?JSON.stringify([ranges,geom.index.version,geom.index.count]):null;
  if(key!==null&&triangleMasks.has(key))return triangleMasks.get(key);
   // Copy the map-query mask so corpse-bake ownership cannot detach or mutate
   // the live collision mask while worker preparation is in flight.
   const shared=mapCollision.tree.enabledTriangleMask(),mask=shared?shared.slice():new Uint8Array(geom.index.count/3);
   if(!shared)for(let t=0;t<mask.length;t++)mask[t]=!mapMesh.userData.triangleEnabled||mapMesh.userData.triangleEnabled(t)?1:0;
  if(key!==null)triangleMasks.set(key,mask);return mask;
 };
 contextKey=physicsContextKey();const enabledTriangles=triangleMask();
 const environmentMeshes=[];
 if(replayOverlays?.environment.models?.ready){const group=replayOverlays.environment.models.group;group.updateMatrixWorld(true);group.traverseVisible(mesh=>{if(mesh.isMesh&&!mesh.userData.editorMarker)environmentMeshes.push({positions:mesh.geometry.attributes.position.array,indices:mesh.geometry.index.array,matrixWorld:mesh.matrixWorld.toArray()});});}
 // Bake against the recorded collision timeline, rather than the environment
 // visible at the seek cursor. Moving/deleted objects change contact inputs.
 const environmentAt=clock=>{
  // Overlapping death windows query the same ordered film tick repeatedly.
  // Snapshot IDs and source mesh order remain those of the first exact query.
  if(environmentClocks.has(clock))return environmentClocks.get(clock);
  const state=(window.HaloHost||window.parent).HaloEnvironment.sample(replay.environment,clock,Infinity,replay.mapVariant,false);
  const signature=JSON.stringify([state.replaced,state.objects.filter(o=>!o.editorMarker)]);
  if(environmentSnapshots.has(signature)){const snapshot=environmentSnapshots.get(signature);environmentClocks.set(clock,snapshot);return snapshot;}
  applyEnvironmentGeometry(mapMesh,mapData,state,replayOverlays?.environment);
  const key=physicsContextKey();if(!collisionContextIds.has(key))collisionContextIds.set(key,collisionContextIds.size);
  const meshes=[];replayOverlays?.environment.models?.group.traverseVisible(mesh=>{if(mesh.isMesh&&!mesh.userData.editorMarker)meshes.push({positions:mesh.geometry.attributes.position.array,indices:mesh.geometry.index.array,matrixWorld:mesh.matrixWorld.toArray()});});
  const snapshot={id:collisionContextIds.get(key),environmentMeshes:meshes,enabledTriangles:triangleMask()};environmentSnapshots.set(signature,snapshot);environmentClocks.set(clock,snapshot);return snapshot;
 };
 const bakeRig=source=>{const root=new T.Group(),bones=source.bones.map(b=>{const n=new T.Bone();n.name=b.name;n.position.fromArray(b.position);n.quaternion.fromArray(b.rotation);n.scale.fromArray(b.scale);return n;});
  bones.forEach((b,i)=>(source.bones[i].parent<0?root:bones[source.bones[i].parent]).add(b));
  return {root,bones,data:source,byName:Object.fromEntries(bones.map(b=>[b.name,b]))};};
 const bakeRigs={spartan:bakeRig(spartanBodyData),elite:eliteBodyData&&deathAnimations?.elite?bakeRig(eliteBodyData):null};
 const progress=()=>onProgress({done:++done,total:descriptors.length,ms:performance.now()-start});
  for(const descriptor of descriptors.slice(0,(window.HaloHost||window.parent).HaloPreparationBenchmarkDeaths||descriptors.length)){
  check();
  const {track,death}=descriptor,key=JSON.stringify([track.id,track.lifetime,death.key]),cacheKey=key+':'+(nativeConfig?contextKey:'recorded-environment');
  const species=deathSpeciesOf(track,death.key),rig=bakeRigs[species];if(!rig){unbakeableBodies.add(key);progress();continue;}
  // A corpse outside the ragdoll budget never ragdolls: nothing to bake.
  const plan=corpsePlan(death);if(!plan?.ragdoll||plan.species!==species){if(plan?.ragdoll)unbakeableBodies.add(key);progress();continue;}
  // This request only reports progress; cancelling it leaves the bake running.
  const join=job=>jobs.push(job.then(()=>{check();progress();}).catch(error=>{jobError??=error;}));
  const running=corpseBakeJobs.get(cacheKey);
  if(preparedBodies.has(cacheKey))progress();
  else if(running?.bake===bake)join(running.promise);
  else{
   const life=newPhysicsLife(rig,track,death,death.sample.aim?.direction||[1,0,0],plan);
   // Read the gate pose `rig` holds now, before any yield.
   // Diagnostic switches (default on): HaloPrototype.corpseRelaxation=false / corpseCorrection=false bake without them.
   const relaxation=nativeConfig?(window.HaloPrototype?.corpseRelaxation===false?{omitted:'switched off (HaloPrototype.corpseRelaxation)'}:corpseRelaxationRequest(rig,death,plan,species,bake)):null;
   const anchors=new Float64Array(903);life.anchor.toArray(anchors,0);let prior=life.anchor.toArray();
   for(let i=1;i<=300;i++){const s=HaloPlayback.sampleTrack(track,life.start[0]+i,{interpolate:true,staleAfter:Infinity});prior=s?.position||prior;anchors.set(prior,i*3);const pending=scheduler.checkpoint('corpse-anchors');if(pending)await pending;}
   const environmentFrames=[],contextIds=new Uint32Array(301);let previous;
   if(!nativeConfig)for(let i=0;i<=300;i++){const snapshot=environmentAt(life.start[0]+i);contextIds[i]=snapshot.id;if(snapshot!==previous){environmentFrames.push({tick:i,...snapshot});previous=snapshot;}const pending=scheduler.checkpoint('corpse-environment');if(pending)await pending;}
   // Attach rejection handling before the first macrotask yield. A worker can
   // fail while other descriptors are still being prepared on this thread.
   const correction=nativeConfig?(window.HaloPrototype?.corpseCorrection===false?{omitted:'switched off (HaloPrototype.corpseCorrection)'}:corpseCorrectionRequest(track,death,life,species,plan)):null,horizon=nativeConfig?corpseBakeHorizon(track,life):null;
   // Killing blow's damage acceleration on a death that ragdolls on its own tick (headshot 1, melee 2, collision 4):
   // special-death-impulse.js deathDamageAcceleration. HaloPrototype.deathDamageAcceleration=false turns it off.
   const pushTable=nativeConfig?await deathPushTable():null;
   const ragdollsAtDeath=plan.ragdollReason===2||plan.ragdollReason===4||plan.ragdollReason===1&&plan.ragdollSwitch==='native-client-forced-special-death-type-1';
   const deathAcceleration=pushTable&&ragdollsAtDeath&&window.HaloPrototype?.deathDamageAcceleration!==false&&Array.isArray(plan.damageDirection)?{direction:plan.damageDirection,acceleration:pushTable.acceleration?.[plan.damageTagIndex]??0,
    scale:pushTable.bipedScale?.[deathUnitTag(track)]??null,flagged:plan.damageAccelerationFlagged===true,livingVelocity:lastLivingVelocity(track.datum,death.key)}:null;
   // Later hits on the dead body (special-death-impulse.js corpseDamagePushes). HaloPrototype.corpseDamagePush=false leaves them out.
   const damagePushes=pushTable&&window.HaloPrototype?.corpseDamagePush!==false?{startClock:life.start[0],rows:corpseDamagePushes({events:(window.HaloHost||window.parent).HALO_REPLAY?.events,datum:track.datum,deathKey:plan.deathKey??death.key,accelerations:pushTable.acceleration,scale:pushTable.bipedScale?.[deathUnitTag(track)]})}:null;
   const identity=physicsBakeIdentity,entry={bake,promise:null};
   // Machines and hinged objects within 3 wu of the corpse's recorded path, as bodies of its world (native-corpse-replay.js
   // machineBodyPlan). HaloPrototype.corpseMachineBodies=false bakes without them.
   let machineBodies=null;
   if(nativeConfig&&window.HaloPrototype?.corpseMachineBodies!==false){const collision=nativeMachineCollision();
    if(collision)try{const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];for(let i=0;i<anchors.length;i+=3)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],anchors[i+k]-3);hi[k]=Math.max(hi[k],anchors[i+k]+3);}
     const found=await machineBodyTimeline(collision,lo,hi,life.start[0],(horizon??300)+2,()=>scheduler.checkpoint('corpse-machines'));if(found.length)machineBodies=found;}catch(error){machineBodiesError=error.message;}}
   entry.promise=bake.prepare(key,nativeConfig?contextKey:'recorded-environment',{...(machineBodies?{machineBodies}:{}),...(horizon?{horizonTicks:horizon}:{}),...(correction?.replicatedCorrections?{replicatedCorrections:correction.replicatedCorrections}:{}),...(correction?.omitted?{replicatedCorrectionOmitted:correction.omitted}:{}),...(relaxation?.relaxation?{relaxation:relaxation.relaxation}:{}),...(relaxation?.relaxationInputs?{relaxationInputs:relaxation.relaxationInputs}:{}),...(relaxation?.omitted?{relaxationOmitted:relaxation.omitted}:{}),...(deathAcceleration?{deathAcceleration}:{}),...(damagePushes?.rows.length?{damagePushes}:{}),...(window.HaloPrototype?.corpseJointSnap===false?{jointSnap:false}:{}),...(nativeConfig&&window.HaloPrototype?.specialDeathImpulse===true&&plan.ragdollReason?{specialDeath:{type:plan.ragdollReason,direction:plan.damageDirection,hitNode:plan.damageHitNode,gateTicks:plan.gateTicks}}:{}),rig:life.bakeRig,profile:deathSet(species).physics,species,velocity:[0,0,0],nativeVelocity:life.initialMotion.velocity,initialMotion:life.initialMotion,recordedTranslation:true,initialState:life.ragdoll.captureState(),anchors,enabledTriangles,environmentMeshes,...(!nativeConfig?{environmentFrames}:{})}).then(result=>{
    // Valid for as long as the backend that baked it is the live one.
    if(bake!==physicsBake||identity!==physicsBakeIdentity)throw Error('Playback preparation cancelled');
    if(!nativeConfig)result.contextIds=contextIds;preparedBodies.set(cacheKey,result);
    // The rest of the corpse's life finishes in the background; a failed or
    // cancelled extension keeps the published 300 ticks.
    result.extension?.then(full=>{if(preparedBodies.get(cacheKey)===result){preparedBodies.set(cacheKey,full);
     // A paused seek beyond the published prefix must present the completed
     // pose too; no transport tick or initial-bake progress will redraw it.
     if(actors.some(actor=>actor.track?.id===track.id&&actor.track.lifetime===track.lifetime&&actor.dead))resumePhysics();
    }},error=>{window.slicePreview.nativeCorpseExtensionError=error.message;});});
   corpseBakeJobs.set(cacheKey,entry);
   entry.promise.catch(()=>{}).finally(()=>{if(corpseBakeJobs.get(cacheKey)===entry)corpseBakeJobs.delete(cacheKey);});
   join(entry.promise);
  }
  const pending=scheduler.checkpoint('corpse-descriptor');if(pending)await pending;
 }
  restoreLiveEnvironment();corpseJobs=Promise.all(jobs);
  // The workers own their copied bake inputs now. Warm the restored scene while
  // they run, then join them before reporting playback ready.
  if(!overlapCorpseAndScene){await measureStage('corpse-wait',()=>corpseJobs);check();}
 }
 if(prepareScene){
 if(!visibleOnly){
  const markers=(window.HaloHost||window.parent).HaloEnvironment.sample(replay.environment,data.clock,data.order??Infinity,replay.mapVariant,true);
  const markerStates=markers.objects.filter(object=>object.editorMarker);
  if(markers.spawnPointsFallback){const profile=replayOverlays?.environment.profile;
   for(const placement of profile?.placements||[]){const definition=profile.definitions[placement.tagIndex];
    if(definition?.editorOnly&&/\\(?:respawn_point|[^\\]*initial_spawn_point)$/.test(definition.tagPath))markerStates.push({...placement,id:'spawn-default:'+placement.kind+':'+placement.index,tagPath:definition.tagPath,mapHash:replayOverlays.environment.mapHash,editorMarker:true,scale:1});
   }
  }
  await replayOverlays?.environment.models?.prepareMarkerVariants(markerStates);check();
  // Prepare only extracted props referenced by this film or its map variant.
  // Environment.update creates their cloned materials lazily on first use.
  const recordedSources=[...(replay.environment?.objects||[]),...(replay.mapVariant?.scene?.objects||[]),...(replay.mapVariant?.scene?.retainedDefaults||[])];
  await replayOverlays?.environment.models?.prepareRecordedSources(replay.map.sha256,recordedSources);check();
  await replayOverlays?.environment.authored?.prepareRecordedSources(replay.map.sha256,replayOverlays.environment.authoredSources());check();}
 // Upload authored textures before resuming the film, including currently hidden
 // actors for explicit full-film preparation. Automatic preparation needs only
 // the current view; its actual MRT route is awaited independently of canvas
 // shader compilation by LocalWorld.prepareInitial.
  await measureStage('authored-world',async()=>{
   // Both routes use the same renderer programs. Finish the current-view shader
   // pass before the full-world pass touches their link state.
   await localWorld?.prepareInitial(scene,camera);
   if(!visibleOnly)await localWorld?.prepare(scene,camera);
  });
 check();
 if(!visibleOnly)await measureStage('particle-batches',()=>prepareParticleBatches(renderer,scene));
 await measureStage('texture-upload',async()=>{
  const textures=new Set();(visibleOnly?scene.traverseVisible.bind(scene):scene.traverse.bind(scene))(object=>{for(const material of object.material?(Array.isArray(object.material)?object.material:[object.material]):[]){for(const value of Object.values(material))if(value?.isTexture)textures.add(value);for(const uniforms of [material.uniforms,material.userData.nativeUniforms,material.userData.nativeContrailUniforms])for(const uniform of Object.values(uniforms||{}))if(uniform.value?.isTexture)textures.add(uniform.value);}});
  for(const texture of textures){if(!textureWithoutPixels(texture))renderer.initTexture(texture);const pending=scheduler.checkpoint('texture-upload');if(pending)await pending;}
 });
 await measureStage('scene-compile',()=>compilePreparedScene(visibleOnly));
 check();
 // Native-only (11-27): the soft-particle depth capture and the scope viewfinder capture never run in this mode (the host draws
 // both: draw() skips particleDepth.capture / weaponViewfinder.capture and adoptSceneDepth returns null when nativeViewOnly), so
 // their program compiles and render targets are not prepared. A capture that does run later (mirror mode, browser-drawn tiles)
 // prepares itself on first use, as it did before this preparation existed. HaloPrototype.nativeOnlyAuxPrepare=true keeps them.
 const auxPrepare=!nativeOnlyMode()||window.HaloPrototype?.nativeOnlyAuxPrepare===true;
 await measureStage(auxPrepare?'particle-depth':'particle-depth-skipped',()=>auxPrepare?particleDepth?.prepare():null);
 check();
 await measureStage(auxPrepare?'weapon-viewfinder':'weapon-viewfinder-skipped',()=>auxPrepare?weaponViewfinder.prepare():null);
 check();
 // Complete reflection while paused too; compileAsync only waits for linking.
 await measureStage('program-reflection',async()=>{for(const program of renderer.info.programs){program.getUniforms();program.getAttributes();const pending=scheduler.checkpoint('program-reflection');if(pending)await pending;}});
 await measureStage('first-use-draw',()=>warmPreparedScene(scheduler,{visibleOnly}));check();
 }
  if(overlapCorpseAndScene){await measureStage('corpse-wait',()=>corpseJobs);check();}
  const preparationWork=window.slicePreview.preparationWork={...scheduler.snapshot('complete'),stageTimings,warmPreparedScene:window.slicePreview.warmPreparedScene};
 return {done,total:descriptors.length,scope,workers:bake?.clients.length??0,contextKey,ms:performance.now()-start,bytes:[...preparedBodies.values()].reduce((n,r)=>n+r.states.byteLength+r.anchors.byteLength,0),preparationWork,preparationInputs:{triangleMasks:triangleMasks.size,environmentClocks:environmentClocks.size,environmentSnapshots:environmentSnapshots.size}};
 }catch(error){
  // A map can initialize successfully but lack the requested species PHMO or
  // reject a body/constraint while baking. Only that native-job failure may
  // retry in software: cancellation and rendering failures retain their error.
  const retryNative=error===jobError&&bake instanceof NativeCorpseBakeCache&&bake===physicsBake&&generation===preparationGeneration&&JSON.stringify(data.nativePoseIdentity)===sourceIdentity&&(window.HaloHost||window.parent).HALO_REPLAY===replay;
  if(bake&&bake===physicsBake&&generation===preparationGeneration)bake.cancel();
  if(retryNative){
   // Drain the cancelled native queue before replacing its backend. A seek or
   // film change during that wait must not launch stale software preparation.
   await Promise.all(jobs);
   if(generation!==preparationGeneration||JSON.stringify(data.nativePoseIdentity)!==sourceIdentity||(window.HaloHost||window.parent).HALO_REPLAY!==replay)throw Error('Playback preparation cancelled');
   nativeWorldUnavailable.set(replay.map.sha256,error.message);
   bake.dispose();physicsBake=null;physicsBakeIdentity=null;preparedBodies.clear();unbakeableBodies.clear();
   currentPhysicsContextKey=null;currentPhysicsContextKeyTimer=0;preparedPhysicsFrame=null;
   return await preparePhysics(descriptors,onProgress,{scope,prepareScene});
  }
  window.slicePreview.preparationWork={...scheduler.snapshot('failed'),stageTimings,reason:error.message};throw error;
 }
 finally{restoreLiveEnvironment();}
}
let physicsDeadline=Infinity,physicsScheduled=false,physicsChunkSteps=0,drawSequence=0,sensorSettleTimer=0;
// Exact player name spheres of this draw (player-name-targeting.mjs playerNameSphere cache): the main view's and the tiles' label builders share them.
const nameSphereCache={map:new WeakMap(),stamp:-1};
// MCC samples the motion tracker every frame even while theater is paused (hud.js settleMs), so its
// trail collapses onto the blips. When the parent stops presenting first, redraw this frame once.
function scheduleSensorSettle(ms){
 clearTimeout(sensorSettleTimer);if(!(ms>0))return;const at=drawSequence;
 sensorSettleTimer=setTimeout(()=>{if(at!==drawSequence||(window.HaloHost||window.parent)?.HaloTransport?.running||window.slicePreview.pending)return;resumePhysics();},ms);
}
function resumePhysics(){
 if(physicsScheduled)return;physicsScheduled=true;
 setTimeout(()=>{physicsScheduled=false;try{draw();}catch(e){window.slicePreview.error=e.message;window.slicePreview.errorStack=e.stack;window.slicePreview.pending=null;(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready'));}},0);
}
function poseBody(actor,clock){
 if(actor.rigVariant==='elite'&&!deathAnimations?.elite)return false;
 if(actor.nativeCaptured){actor.gun.root.visible=false;actor.flash.visible=false;return true;}
 const death=data.deaths?.[actor.track.id];if(!death)return true;
 actor.ragdoll?.endPresentation();
 const plan=corpsePlan(death);if(!plan||plan.species!==actor.rigVariant)return false;
 const age=clock-death.key[0];actor.corpsePlan=plan;
 if(!plan.ragdoll||age<plan.gateTicks){
  // Still animated (or outside the ragdoll budget): death clip on the recorded corpse path.
  actor.ragdoll=null;actor.ragdollKey=null;actor.ragdollInitialMotion=null;
  actor.deathClipFrame=applyDeathClip(actor.rig,plan,age,actor.sample.position,corpseFacing(actor.sample,death,actor.aim),death);
  actor.gun.root.visible=false;actor.flash.visible=false;return true;
 }
 actor.deathClipFrame=null;
 const key=JSON.stringify([actor.track.id,actor.track.lifetime,death.key]),start=death.key[0]+plan.gateTicks;
 const target=Math.max(0,Math.floor(clock-start));
 const sample=actor.sample,anchor=v(...sample.position);
 const nativeBaked=currentPhysicsContextKey&&preparedBodies.get(key+':'+currentPhysicsContextKey);
 if(nativeBaked?.backend==='native'){
  let nativePose=actor.nativeCorpsePose;if(!nativePose||nativePose.result!==nativeBaked)actor.nativeCorpsePose=nativePose=new NativeCorpsePose(actor.rig,nativeBaked);
  nativePose.attachRig(actor.rig);nativePose.restore(nativeBaked,Math.min(Math.max(0,clock-start),nativeBaked.samples-1));actor.ragdoll=nativePose;actor.ragdollKey=key;actor.ragdollInitialMotion={source:'native-authored-reconstruction',verifiedMccTrajectory:false};
  actor.rig.root.position.copy(anchor);nativePose.apply(anchor,deathSet(plan.species)?.defaults??null);actor.gun.root.visible=false;actor.flash.visible=false;physicsCacheHits++;return true;
 }
 let life=physicsLives.get(key);
 if(!life){
  life=newPhysicsLife(actor.rig,actor.track,death,actor.aim,plan);physicsLives.set(key,life);
  if(physicsLives.size>64){const active=new Set(actors.filter(a=>a.track).map(a=>a.ragdollKey));for(const old of physicsLives.keys())if(old!==key&&!active.has(old)){physicsLives.delete(old);break;}}
 }
 actor.ragdoll=life.ragdoll;actor.ragdollKey=key;actor.ragdollInitialMotion=life.initialMotion;actor.ragdoll.attachRig(actor.rig);actor.ragdoll.endPresentation();
 if(actor.ragdoll.tick>target){const checkpoint=life.checkpoints.filter(c=>c.tick<=target).at(-1);actor.ragdoll.restoreState(checkpoint.state);life.anchor.copy(checkpoint.anchor);}
 actor.ragdollAnchor=life.anchor;
 // Integrate in film ticks, independent of browser frame rate and seek history.
 // After five seconds hold the settled articulation; recorded corpse motion continues.
 const simulationTarget=Math.min(target,300);
 const timelineBake=preparedBodies.get(key+':recorded-environment');
 const expectedContextId=timelineBake?.contextIds[simulationTarget],actualContextId=collisionContextIds.get(currentPhysicsContextKey);
 const contextMatches=!!timelineBake&&(target>300||expectedContextId===actualContextId);
 if(timelineBake&&!contextMatches&&window.HaloPrototype?.physicsBakeDiagnostics===true)recordPhysicsBakeDiagnostic('contextMismatch',{key,tick:simulationTarget,expectedContextId,actualContextId,contextKnown:actualContextId!==undefined,contextKeyLength:currentPhysicsContextKey?.length??0});
 const baked=contextMatches?timelineBake:currentPhysicsContextKey&&preparedBodies.get(key+':'+currentPhysicsContextKey);
 let restoredFromBake=false;
 if(baked){
  if(life.bakeVerified!==baked&&life.bakeRejected!==baked){life.bakeVerified=bakePrefixMatches(life,baked)?baked:null;if(!life.bakeVerified){life.bakeRejected=baked;if(window.HaloPrototype?.physicsBakeDiagnostics===true)recordPhysicsBakeDiagnostic('prefixMismatch',{key,...firstBakePrefixDifference(life,baked)});}}
  if(life.bakeVerified===baked){physicsBake.restore(actor.ragdoll,life.anchor,baked,simulationTarget);restoredFromBake=true;physicsCacheHits++;if(window.HaloPrototype?.physicsBakeDiagnostics===true)recordPhysicsBakeDiagnostic('accepted',{key,tick:simulationTarget});}
 }else{life.bakeVerified=null;if(window.HaloPrototype?.physicsBakeDiagnostics===true)recordPhysicsBakeDiagnostic('missingBake',{key,tick:simulationTarget,hasTimelineBake:!!timelineBake});}
 // A seek can land hundreds of physics ticks after a death. Keep this work
 // off the presentation thread until a worker bake is available and verified.
 if(!restoredFromBake&&!betaLiveDeaths)return false;
 while(actor.ragdoll.tick<simulationTarget){
  if(physicsChunkSteps>0&&performance.now()>=physicsDeadline){resumePhysics();return false;}
  const tick=start+actor.ragdoll.tick+1;
  const s=HaloPlayback.sampleTrack(actor.track,tick,{interpolate:true,staleAfter:Infinity});
  const next=s?.position?v(...s.position):actor.ragdollAnchor;
  actor.ragdoll.shift(next.clone().sub(life.anchor));life.anchor.copy(next);actor.ragdoll.step();physicsChunkSteps++;
  if(actor.ragdoll.tick%15===0&&!life.checkpoints.some(c=>c.tick===actor.ragdoll.tick))life.checkpoints.push({tick:actor.ragdoll.tick,state:actor.ragdoll.captureState(),anchor:life.anchor.clone()});
 }
 life.checkpoints.sort((a,b)=>a.tick-b.tick);
 // Presentation anchoring also collides, but must not feed a frame-dependent
 // correction back into the fixed film-tick simulation or frozen corpse state.
 actor.ragdoll.beginPresentation(anchor.clone().sub(actor.ragdollAnchor));
 actor.rig.root.position.copy(anchor);actor.ragdoll.apply();
 actor.gun.root.visible=false;actor.flash.visible=false;
 return true;
}
function poseCorpse(actor,clock){
 const started=performance.now();
 try{return poseBody(actor,clock);}finally{betaCorpseMs+=performance.now()-started;}
}
let preparedPhysicsFrame=null;
const bodyWorkTotals={poseCalls:0,ragdollCalls:0,physicsSteps:0,capsuleUpdates:0};
function actorRoot(actor){return data.playerModels===false||actor.bodyFallback?actor.capsule.root:actor.rig.root;}
function simpleBody(actor,sample,clock,dead){
 actor.ragdoll?.endPresentation();actor.ragdoll=null;actor.ragdollKey=null;actor.ragdollInitialMotion=null;
 actor.rig.root.visible=false;for(const gun of actor.guns.values())gun.root.visible=false;
 actor.capsule.update(actor.track,sample,dead);actor.sample=sample;actor.aim=sample.aim?.direction||[1,0,0];actor.dead=dead;
 actor.capsule.setBeanFun(data.beanFun||{});
 actor.nativeCaptured=null;actor.nativePoseStatus='capsule-mode';actor.label.visible=false;
 // The first-person clip still receives recorded movement. No world-body clip runs.
 actor.speed=actor.track.id===data.focusTrack?Math.min(3,Math.hypot(...recordedMotion(actor.track,clock,{...data.samplingOptions,order:data.order??Infinity}).velocity)):0;
 actor.reload=reloadAge(actor.track,clock);const age=fireAge(actor.track,clock);actor.flash.visible=!dead&&age<.075;
 actor.flash.position.fromArray(sample.position).add(v(0,0,.55)).addScaledVector(v(...actor.aim),.25);actor.flash.scale.setScalar(.012+.025*Math.max(0,1-age/.075));actor.flash.rotation.z=clock;
}

function animationFrameProvenance(clock,view,overlayState){
 const strict=strictNativeAnimation(),body=actors.filter(a=>a.track).map(a=>({
  trackId:a.track.id,lifetime:a.track.lifetime,datum:a.track.datum,kind:a.dead?'corpse':'third-person-body',
  status:a.nativePoseStatus??'unavailable',source:a.nativeCaptured?.source??(strict?'unsupported':a.bodyFallback?'capsule-fallback':a.rigVariant==='elite'
   ?a.elitePoseState?.provenance??'installed-map-elite-graph/film-clock-reconstruction':'reconstructed'),
  sourceClip:a.elitePoseState?.clip??null,sourceFrame:a.elitePoseState?.frame??null,sourceBlend:a.elitePoseState?.blend??null,
  sourcePhase:a.elitePoseState?.phaseSource??null,sourceAction:a.elitePoseState?.action??null,
  visible:!!actorRoot(a).visible,nativeFrame:a.nativeCaptured??null,
  exactCapturedBones:!!a.nativeCaptured,verifiedPresentedFrame:false,
 }));
 const firstPersonVisible=view==='first'&&!data.followCamera&&!data.orbitCamera&&data.mode!=='death';
 const vehicles=overlayState?.vehicles;
 return {schema:'viewer-animation-provenance/v1',mode:animationFidelityMode(),clock,filmSha256:data.nativePoseIdentity?.filmSha256??null,
  mapSha256:data.nativePoseIdentity?.mapSha256??null,halo3Sha256:nativeCapturedPoses?.manifest.halo3Sha256??null,
  captureStatus:window.slicePreview.nativeCaptureStatus??{status:'unavailable'},streamStatus:window.slicePreview.nativeStreamStatus??{status:'unavailable'},body,
  firstPerson:{active:firstPersonVisible,arms:firstPersonVisible?(strict?'unsupported-no-native-first-person-pose':'reconstructed'):'not-rendered',weapon:firstPersonVisible?(strict?'unsupported-no-native-first-person-weapon-pose':'reconstructed'):'not-rendered'},
  heldWeapons:body.filter(a=>a.status!=='no-recorded-actor-sample').map(a=>({trackId:a.trackId,status:strict?'unsupported-no-native-held-weapon-pose':'reconstructed-marker-attachment'})),
  vehicles:{status:strict?'unsupported-no-native-vehicle-node-pose':'reconstructed',visible:vehicles?.visible??0,instances:vehicles?.instances??[],unsupported:vehicles?.unsupported??[]},
  animatedEffects:{status:strict?'unsupported-native-effect-state':'reconstructed-or-recorded-inputs',suppressed:strict},
  camera:{status:firstPersonVisible?'native-first-person-camera-unverified':data.orbitCamera?'recorded-orbit-camera-unverified':'viewer-camera-unverified'},
  guarantee:'Native final body bones are source captures; coherence with an engine presentation frame is unverified.',
 };
}
function captureAnimationMatrices({trackIds=null,includeReconstructed=false}={}){
 const selected=trackIds?new Set(trackIds):null;
 return {schema:'viewer-animation-matrices/v1',clock:window.slicePreview?.state?.clock??null,mode:animationFidelityMode(),
  bodies:actors.filter(a=>a.track&&(a.nativeCaptured||includeReconstructed&&!a.dead&&!a.bodyFallback)&&(!selected||selected.has(a.track.id))).map(a=>{
   updateModelWorld(a.rig.root);
   return {trackId:a.track.id,lifetime:a.track.lifetime,datum:a.nativeCaptured?.datum??a.track.datum,source:a.nativeCaptured?.source??'viewer-reconstructed',
    sourceClock:a.nativeCaptured?.clock??data.clock,sourceSequence:a.nativeCaptured?.sequence??null,
    locomotion:(()=>{const state=(a.library||animationLibrary).locomotionPoses?.get(a.track.id);return state?.clock===data.clock?state:null;})(),airborne:a.airborne??null,
    boneNames:a.rig.bones.map(b=>b.name),worldMatrices:a.rig.bones.map(b=>Array.from(b.matrixWorld.elements,Math.fround))};
  })};
}
function captureFirstPersonSourceScreen(){
 const state=window.slicePreview?.state;
 const result={schema:'viewer-first-person-source-screen/v1',clock:state?.clock??null,frameTraceId:state?.frameTraceId??null,
  profile:animationLibrary?.profile?.id??null,source:animationLibrary?.source??null,
  status:'unavailable',nativeScreenSelection:'unavailable-in-decoded-film'};
 if(view!=='first'||!fpGun?.root.visible||!animationState?.pose||animationState.inspection)return result;
 const clip=animationLibrary.clips['first_person pitch_and_turn.JMO'];
 if(!clip)return {...result,status:'screen-clip-unavailable'};
 const markerName=marker(fpGun,'muzzle_flash')?'muzzle_flash':marker(fpGun,'primary_trigger')?'primary_trigger':null;
 if(!markerName)return {...result,status:'weapon-marker-unavailable'};
 const sourceMarker=marker(fpGun,markerName),boneName=fpGun.data.bones[sourceMarker.bone]?.name;
 fpGun.root.updateMatrixWorld(true);camera.updateMatrixWorld(true);
 const project=point=>{const ndc=point.clone().project(camera);return [(ndc.x+1)/2,(1-ndc.y)/2,ndc.z];};
 const candidateMarker=sourceFrame=>{
  const pose=animationLibrary.firstPersonScreenCandidate(animationState.pose,sourceFrame);
  const matrices=animationLibrary.matrices(pose),bone=matrices.get(boneName);
  if(!bone)throw Error('First-person screen is missing weapon marker bone '+boneName);
  const point=v(...sourceMarker.position).applyMatrix4(bone).applyMatrix4(fpGun.root.matrixWorld);
  const anchors={};
  for(const name of ['l_hand','r_hand','gun']){
   const matrix=matrices.get(name);if(!matrix)continue;
   const at=v().setFromMatrixPosition(matrix).applyMatrix4(fpGun.root.matrixWorld);
   anchors[name]={world:at.toArray(),screen:project(at)};
  }
  return {sourceFrame,world:point.toArray(),screen:project(point),anchors};
 };
 const current=markerWorld(fpGun,markerName);
 return {...result,status:'source-candidates',selectedClip:animationState.selected,selectedFrame:animationState.frame,
  camera:{position:camera.position.toArray(),verticalFovDegrees:camera.fov},
  weaponRoot:{position:fpGun.root.position.toArray(),rotation:fpGun.root.quaternion.toArray()},
  marker:{name:markerName,bone:boneName,currentWorld:current.toArray(),currentScreen:project(current)},
  sourceFrames:Array.from({length:9},(_,index)=>candidateMarker(index+1))};
}

// Screen rectangles come from the presented camera, with near-plane clipping so
// a player crossing the camera does not produce an inverted or infinite box.
function xrayPlayerBoxes(actors,focus,camera){
 camera.updateMatrixWorld();
 const near=-Math.max(camera.near,.025),edges=[[0,1],[0,2],[1,3],[2,3],[4,5],[4,6],[5,7],[6,7],[0,4],[1,5],[2,6],[3,7]],boxes=[];
 for(const actor of actors){
  if(actor===focus&&view==='first'||!actor.track||actor.track.slot<0||actor.dead||!actor.sample?.position)continue;
  const [x,y,z]=actor.sample.position;
  // The replay position is at the feet. This envelope covers a standing
  // Spartan in either detailed or simplified rendering, including behind walls.
  const corners=[];
  for(const dz of [-.04,.96])for(const dy of [-.29,.29])for(const dx of [-.29,.29])corners.push(v(x+dx,y+dy,z+dz));
  const local=corners.map(point=>point.clone().applyMatrix4(camera.matrixWorldInverse));
  const points=corners.filter((_,i)=>local[i].z<=near);
  for(const [a,b] of edges)if((local[a].z<=near)!==(local[b].z<=near)){
   const fraction=(near-local[a].z)/(local[b].z-local[a].z);
   points.push(corners[a].clone().lerp(corners[b],fraction));
  }
  if(!points.length)continue;
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const point of points){
   const projected=point.project(camera),sx=(projected.x+1)/2,sy=(1-projected.y)/2;
   if(!Number.isFinite(sx+sy))continue;
   left=Math.min(left,sx);right=Math.max(right,sx);top=Math.min(top,sy);bottom=Math.max(bottom,sy);
  }
  if(right<=0||left>=1||bottom<=0||top>=1||!Number.isFinite(left+top+right+bottom))continue;
  const enemy=focus.track.team==null||actor.track.team==null||focus.track.team<0||actor.track.team<0||focus.track.team!==actor.track.team;
  // center/at: the envelope's world midpoint and where it projected (stage fraction), the anchor the host moves the
  // page's box with between state posts (app.js drawXrayOverlay, native-only view); null when the midpoint is behind the camera.
  const mid=v(x,y,z+.46),midLocal=mid.clone().applyMatrix4(camera.matrixWorldInverse),midProjected=midLocal.z<=near?mid.clone().project(camera):null;
  const at=midProjected&&Number.isFinite(midProjected.x+midProjected.y)?[(midProjected.x+1)/2,(1-midProjected.y)/2]:null;
  boxes.push({trackId:actor.track.id,enemy,rect:[Math.max(0,left),Math.max(0,top),Math.min(1,right),Math.min(1,bottom)],center:at?[mid.x,mid.y,mid.z]:null,at});
 }
 return boxes;
}
function draw(){if(!data||!hasReplayFrame)return;const drawStart=performance.now();drawSequence++;
 // Effects move step 1 (12-11): the native-only main view hands equipment-particles layers to the host (HaloPrototype.hostParticles
 // false: the browser steps them; hostParticleCheck true: both, the host compares and the browser rows draw).
 hostParticlePrograms.on=nativeOnlyMode()&&!tileDraw&&window.HaloPrototype?.hostParticles!==false;hostParticlePrograms.check=hostParticlePrograms.on&&window.HaloPrototype?.hostParticleCheck===true;if(!tileDraw){scheduleTimelinePrefill();scheduleFirstPersonWarm();}nativeViewWorkerPoses.clear();
 if(!tileDraw&&!(window.HaloHost||window.parent)?.HaloGraphicsRecovery?.pending)localWorld?.authoredPlayback?.collectExposureReadback(embedded?data.clock:data.start+time*60,data.pipeline?.epoch??null);
 if(!syncPreviewViewport())return;
 const wasPending=!!window.slicePreview?.pending,strictAnimation=strictNativeAnimation();
 // One posed world per tick: keep the presented tick's world (poses, effect timelines, lighting) when this
 // draw is another view of exactly that tick; the view side below runs either way (slice/world-tick.js).
 // The silly graphics are put on in the pose block: a toggle at a paused clock poses the tick again.
 const beanFunKey=JSON.stringify(data?.beanFun??null);if(beanFunKey!==presentedBeanFun){presentedBeanFun=beanFunKey;worldTick.invalidate('bean-fun');}
 tileReuse=worldTick.decide(data,worldTickContext(strictAnimation),{tile:tileDraw,pending:wasPending,enabled:embedded&&window.HaloPrototype?.tickReuse!==false&&(!tileDraw||window.HaloPrototype?.tileReuse!==false)}).reuse;
 // v9: per-phase timing instrumentation for 60fps audit
 const _t={physicsStart:0,physicsEnd:0,poseStart:0,poseEnd:0,drawStart:0,drawEnd:0};
 _t.physicsStart=performance.now();betaPoseMs=0;betaCorpseMs=0;
 const bodyPhases=window.HaloPrototype?.drawPhaseTimings===true?{}:null,bodyMark=(k,t0)=>{if(bodyPhases)bodyPhases[k]=(bodyPhases[k]||0)+performance.now()-t0;};let bodyT0=performance.now();physicsDeadline=_t.physicsStart+6;physicsChunkSteps=0;if(embedded)activateWeapon(data.weaponProfile,replayTrack(data.focusTrack),data.clock,data.order??Infinity);const clock=embedded?data.clock:data.start+time*60,death=embedded&&data.mode==='death';let focus;const environmentState=nativeEnvironmentState(data.overlays?.environment,localWorld?.scene,replayOverlays?.environment,localWorld?.authoredPlayback?.objects);const detailed=data.playerModels!==false,work={poseCalls:0,ragdollCalls:0,physicsSteps:0,capsuleUpdates:0};
 beginDrawCallAttribution(clock);
 // Corpse detail may arrive after a seek. Present the destination camera and
 // world immediately; only the unfinished corpse mesh waits for its bake.
 const fallbackTracks=[],missingBodyKeys=new Set(),awaitingBake=[];
 if(embedded&&data.preparationRequired&&detailed&&!strictAnimation){
  localWorld?.sync(data.visuals);
  for(const row of missingPreparedDeaths())missingBodyKeys.add(deathPreparationKey(row));
 }
 bodyMark('prep-sync',bodyT0);
 const fallbackBody=(actor,dead=true)=>{simpleBody(actor,actor.sample,clock,dead);actor.bodyFallback=true;fallbackTracks.push(actor.track.id);work.capsuleUpdates++;};
 // Before the ragdoll gate a corpse only plays its death clip; it needs no bake yet.
 const bodyNotPrepared=actor=>{const death=data.deaths?.[actor.track.id];if(!death)return false;const plan=corpsePlan(death);if(plan&&(!plan.ragdoll||clock-death.key[0]<plan.gateTicks))return false;return missingBodyKeys.has(JSON.stringify([actor.track.id,actor.track.lifetime,death.key]));};
  // The gate pose is a physics input, not a corpse pose for later replay time.
  // Hide this mesh until its exact pose arrives, without holding the frame.
  const interimCorpse=actor=>{awaitingBake.push(actor.track.id);const death=data.deaths[actor.track.id],plan=corpsePlan(death);
   actor.ragdoll?.endPresentation();actor.ragdoll=null;actor.ragdollKey=null;actor.ragdollInitialMotion=null;actor.corpsePlan=plan;actor.bodyFallback=false;
   actor.deathClipFrame=null;actor.corpsePending=true;actor.rig.root.visible=false;actor.capsule.root.visible=false;actor.label.visible=false;
   actor.gun.root.visible=false;actor.flash.visible=false;actor.nativePoseStatus='awaiting-native-corpse-bake';};
 if(tileReuse){
  // Another view of the presented tick: the actors keep the presented draw's poses; only the
  // presented view's own-body hiding is undone (the per-view part below hides this view's).
  focus=actors.find(a=>a.track&&a.track.id===data.focusTrack)??null;
  for(const a of actors)if(a.track&&a.presentedVisible!==undefined){actorRoot(a).visible=a.presentedVisible;a.label.visible=a.presentedLabel;}
 }else if(detailed&&wasPending&&preparedPhysicsFrame===data){
  // A continuation advances only unfinished physics. Actor animation and
  // sampling already belong to this exact immutable bridge frame.
  // First Person deliberately hides the focus body after posing it. Visibility
  // cannot determine whether that actor exists when this same packet resumes.
  for(const actor of actors){if(!actor.track||!actor.rig.root.visible&&!actor.bodyFallback&&!actor.corpsePending&&actor.track.id!==data.focusTrack)continue;if(actor.dead&&!strictAnimation){if(actor.rigVariant==='elite'&&!eliteNativeCorpse(actor)){if(!eliteReferencePose?.deathValues)fallbackBody(actor);}else if(bodyNotPrepared(actor))interimCorpse(actor);else{actor.corpsePending=false;actor.rig.root.visible=true;work.ragdollCalls++;if(!poseCorpse(actor,clock))fallbackBody(actor);else actor.bodyFallback=false;}}if(actor.track.id===data.focusTrack)focus=actor;}
 }else{
 bodyT0=performance.now();applyEnvironmentGeometry(mapMesh,mapData,data.overlays?.environment,replayOverlays?.environment);bodyMark('environment-geometry',bodyT0);bodyT0=performance.now();
 // Reuse the collision signature during continuous playback. A seek changes
 // the recorded environment immediately, so the previous clock's signature
 // cannot certify a film-wide corpse bake at the new target.
 if(detailed){
  const epoch=data.pipeline?.epoch??null,rangeKey=mapMesh.userData.environmentRangeKey,modelsReady=!!replayOverlays?.environment.models?.ready,modelsRevision=replayOverlays?.environment.models?.collisionRevision??0;
  const jumped=currentPhysicsContextClock!==null&&Math.abs(clock-currentPhysicsContextClock)>2;
  if(!currentPhysicsContextKeyTimer||performance.now()-currentPhysicsContextKeyTimer>100||epoch!==currentPhysicsContextEpoch||jumped||rangeKey!==currentPhysicsRangeKey||modelsReady!==currentPhysicsModelsReady||modelsRevision!==currentPhysicsModelsRevision){
   currentPhysicsContextKey=physicsContextKey();currentPhysicsContextKeyTimer=performance.now();
   currentPhysicsContextEpoch=epoch;currentPhysicsRangeKey=rangeKey;currentPhysicsModelsReady=modelsReady;currentPhysicsModelsRevision=modelsRevision;
  }
  currentPhysicsContextClock=clock;
 }else{currentPhysicsContextKey=null;}
 window.slicePreview.preparationKey=currentPhysicsContextKey;
 bodyMark('context-key',bodyT0);bodyT0=performance.now();if(!strictAnimation)resolveMeleeStrikePoints(clock,detailed);bodyMark('melee-strikes',bodyT0);
 for(const actor of actors){
  actor.nativeCaptured=null;actor.nativePoseStatus='no-recorded-actor-sample';actor.carriedCandidates=[];actor.capsule.root.visible=false;actor.bodyFallback=false;actor.corpsePending=false;
  if(!actor.track){actor.rig.root.visible=false;actor.label.visible=false;actor.flash.visible=false;continue;}
  bodyT0=performance.now();ensureActorBodyRig(actor,clock,data.order??Infinity);bodyMark('rig-ensure',bodyT0);bodyT0=performance.now();updateArmor(actor.rig,actor.track,clock,data.order??Infinity);if(actor.rigVariant==='spartan')updateSantaHat(actor.rig,data.beanFun?.santaHat===true);actor.rig.finalizeBodyGeometry?.(localWorld?.authoredPlayback?.objects);bodyMark('rig-armor',bodyT0);bodyT0=performance.now();const isFocus=actor.track.id===data.focusTrack,s=embedded?(data.actorSamples?.[actor.track.id]??(isFocus?data.focusSample:null)):HaloPlayback.sampleTrack(actor.track,clock,{...data.samplingOptions,order:data.order??Infinity});
  const dead=!!(embedded&&data.deadTracks?.includes(actor.track.id)),valid=!!(s?.position&&(s.status!=='stale'||embedded)&&s.status!=='saturated coordinate');
  actor.rig.root.visible=valid&&detailed;actor.label.visible=valid&&detailed;actor.flash.visible=false;if(!valid)continue;
  if(detailed){const seatProfile=currentVehicleSeats(),seatSupport=s.vehicleSeat&&!strictAnimation?
    currentSupportAnimations()?.supportStatus(actor,s)??seatProfile?.supportStatus(actor,s)??{supported:false,reason:seatProfile?'map-seat-clip-unavailable':
     'map-profile-'+(window.slicePreview.vehicleSeatResourceStatus?.status??'pending')}:null;
   const unsupportedSeat=seatSupport?.supported===false;
   if(dead&&!strictAnimation&&actor.rigVariant==='elite'&&!eliteNativeCorpse(actor)&&!eliteReferencePose?.deathValues||unsupportedSeat){actor.sample=s;actor.dead=dead;fallbackBody(actor,dead);
    if(unsupportedSeat)actor.nativePoseStatus='unsupported-seat-pose:'+s.vehicleSeat.label+':'+seatSupport.reason;
   }else{work.poseCalls++;bodyMark('sample',bodyT0);bodyT0=performance.now();pose(actor,s,clock,dead);if(bodyPhases){const ms=performance.now()-bodyT0;bodyPhases.pose=(bodyPhases.pose||0)+ms;bodyPhases.poseMax=Math.max(bodyPhases.poseMax||0,ms);bodyPhases.poseN=(bodyPhases.poseN||0)+1;}bodyT0=performance.now();actor.dead=dead;if(dead&&!strictAnimation){if(actor.rigVariant==='elite'&&!eliteNativeCorpse(actor)&&eliteReferencePose?.deathValues)actor.bodyFallback=false;else if(bodyNotPrepared(actor))interimCorpse(actor);else{work.ragdollCalls++;if(!poseCorpse(actor,clock))fallbackBody(actor);}}else{actor.ragdoll=null;actor.ragdollKey=null;}}}
  else if(strictAnimation){actor.nativePoseStatus='native-skeleton-rendering-disabled';actor.sample=s;actor.aim=s.aim?.direction??[1,0,0];actor.speed=0;actor.reload=Infinity;actor.capsule.root.visible=false;actor.gun.root.visible=false;actor.flash.visible=false;actor.label.visible=false;}
  else{simpleBody(actor,s,clock,dead);work.capsuleUpdates++;}
  bodyMark('corpse-and-rest',bodyT0);if(isFocus)focus=actor;
 }
 preparedPhysicsFrame=data;
 }
 // The posed world's visibility before any view hides its own body (tileReuse restores it).
 if(!tileReuse)for(const a of actors)if(a.track){a.presentedVisible=actorRoot(a).visible;a.presentedLabel=a.label.visible;}
 // Completion invalidates paused playback too. This is detail readiness, not
 // a pending frame: transport, HUD, camera and world all use the new cursor.
 if(!tileReuse)window.slicePreview.bodiesAwaitingBake=awaitingBake.length?{clock,tracks:awaitingBake}:null;
 _t.physicsEnd=performance.now();_t.poseStart=_t.physicsEnd;// v9: timing
 if(!tileReuse){work.physicsSteps=physicsChunkSteps;for(const key of Object.keys(bodyWorkTotals))bodyWorkTotals[key]+=work[key];window.slicePreview.bodyWork={...work,total:{...bodyWorkTotals}};
 animationBeta.poseCalls=work.poseCalls;animationBeta.ragdollCalls=work.ragdollCalls;animationBeta.physicsSteps=work.physicsSteps;}
 animationBeta.activeDeaths=actors.filter(actor=>actor.track&&actor.dead&&actor.sample?.position).length;
 // Posed corpses: a ragdoll, or a death clip before the engine's ragdoll gate.
 animationBeta.animatedCorpses=actors.filter(actor=>actor.track&&actor.dead&&!actor.bodyFallback&&(actor.ragdoll||Number.isFinite(actor.deathClipFrame))&&actor.rig.root.visible).length;
 animationBeta.fallbackCorpses=actors.filter(actor=>actor.track&&actor.dead&&actor.bodyFallback).length;
 if(!tileReuse)window.slicePreview.bodyFallback={clock,tracks:fallbackTracks};
 if(!tileReuse)window.slicePreview.corpseBakes=()=>[...preparedBodies].map(([key,r])=>({key:key.slice(0,96),backend:r.backend,samples:r.samples,contacts:r.nativeContacts??null,machineBodies:r.provenance?.machineBodies??null,start:r.centers?Array.from(r.centers.slice(0,3)):null,end:r.centers?Array.from(r.centers.slice((r.samples-1)*3,r.samples*3)):null}));if(!tileReuse)window.slicePreview.physics={backend:physicsBake instanceof NativeCorpseBakeCache?'native-authored-reconstruction':'software-reconstruction',nativeWorldUnavailable:Object.fromEntries(nativeWorldUnavailable),eliteDeath:deathAnimations?.eliteStatus??null,corpseGates:actors.filter(a=>a.track&&a.dead&&a.corpsePlan).map(a=>({trackId:a.track.id,species:a.corpsePlan.species,rig:a.rigVariant,ragdollBackend:a.ragdoll?.result?.backend??(a.ragdoll?'software':null),nativePhmo:a.ragdoll?.result?.provenance?.phmoTagName??null,gateTicks:a.corpsePlan.gateTicks,ragdoll:a.corpsePlan.ragdoll,phase:a.deathClipFrame===null||a.deathClipFrame===undefined?'ragdoll':'death-clip',clip:a.corpsePlan.clip.name,clipFrame:a.deathClipFrame??null,source:a.corpsePlan.source,evidence:a.corpsePlan.evidence,bakeStop:a.ragdoll?.result?.provenance?.bakeHorizon?.stop??null,bakeSamples:a.ragdoll?.result?.samples??null,correction:a.ragdoll?.result?.provenance?.replicatedPhysicsCorrection??null,initialMotion:a.ragdoll?.result?.provenance?.initialMotion??null,anchorMode:a.ragdoll?.anchorMode??null,rootOrigin:a.ragdoll?.freeRootOrigin??null,recordedOrigin:a.sample?.position??null})),mccTrajectoryVerified:false,chunkMs:performance.now()-drawStart,chunkSteps:physicsChunkSteps,lifeCache:physicsLives.size,preparedLives:preparedBodies.size,cacheHits:physicsCacheHits,collision:{...mapCollision.stats}};
 window.slicePreview.pending=null;
 _t.poseEnd=performance.now();// v9: timing
 const drawPhase=window.HaloPrototype?.drawPhaseTimings===true?new DrawPhaseTimings({clock,frameId:data.frameTraceId,requestId:data.frameTraceRequestId}):null;
 // GPU time of this draw (drawPhaseTimings only): the token resolves on a later draw; tile records and the presented
 // draw's timings carry it (gate: gpu.ms next to the CPU phases).
 // Native-only mode issues no GL draws: the GPU timer's queries (a GPU_DISJOINT getParameter and a query pair per draw) would
 // time nothing and are skipped (HaloPrototype.nativeOnlyGpuTimer=true keeps them).
 if(drawPhase&&!(nativeOnlyMode()&&!tileDraw&&window.HaloPrototype?.nativeOnlyGpuTimer!==true)){gpuTimer??=new GpuTimer(renderer.getContext?.());gpuTimer.poll();drawPhase.gpu=gpuTimer.begin();window.slicePreview.gpuTimer=gpuTimer.stats;}
 if(drawPhase)window.slicePreview.pendingDrawPhaseTimings=null;
 if(!focus){if(embedded)throw Error('Selected player is missing from the animated frame');return;}
 const ammo={...sampleAmmo(data.ammo,clock),infiniteReserve:!!data.ammo?.infiniteReserve},inspection=$('clip').value!=='recorded';
 updateArmor(fp,focus.track,clock,data.order??Infinity);fp.finalizeBodyGeometry?.(localWorld?.authoredPlayback?.objects);
 updateAmmoDisplay(fpGun,inspection?null:ammo.loaded);updateAmmoDisplay(focus.gun,inspection?null:ammo.loaded);drawPhase?.mark('setup-fp-armor-ammo');
 {const ammoElement=$('ammo');if(!ammoElement.hidden)ammoElement.hidden=true;}setText($('ammo-count'),inspection?'--':ammo.loaded===null?'--':String(ammo.loaded).padStart(2,'0'));
 setText($('ammo-detail'),inspection?'CLIP INSPECTION':ammo.reloading?'RELOADING / ESTIMATED':'MAGAZINE / ESTIMATED');
 const inputTimeline=Number.isInteger(focus.track.slot)?playerTimeline((window.HaloHost||window.parent).HALO_REPLAY.playerInputFrames||[],focus.track):null;
 const playerFrame=inputTimeline?.frame(clock,data.order??Infinity)??{clock,tick:Math.floor(clock),fraction:clock-Math.floor(clock),order:data.order??Infinity,trackId:focus.track.id,lifetime:focus.track.lifetime};drawPhase?.mark('setup-input-timeline');
 // first_person_camera 17D7A0 -> F7694 reads player_control facing;
 // E444C -> F786C copies the selected output user's film command into +514.
 // Mounted/dead/orbit cameras retain their own native direction rules.
 // A command keyed T is applied in the tick that ends at T+1 (native UNIT +0x1AC aim(T+1) = command(T), p50 0 on
 // 8713 ticks; crouch +0x384 likewise) and the observer forward is aim(T) (18017DF44 writes +0x144), so frame T faces
 // command T-1: CAMR forward vs command T-1 p50 1.2e-6, p95 0.437 deg, against command T p50 0.33, p95 4.2 and fast
 // turns p50 3.7 deg (Cyberdyne 6eef7f40). A fractional clock moves toward command T, as CAMR(T) -> CAMR(T+1).
 // HaloPrototype.firstPersonCommandLag=false restores command T. A life's first tick has no command T-1 and keeps
 // the replicated aim. playerFrame stays at T for the command keys; the other timeline consumers are unchanged.
 const commandLag=window.HaloPrototype?.firstPersonCommandLag===false?0:1,facingFrame=commandLag?inputTimeline?.frame(clock-commandLag,data.order??Infinity)??null:playerFrame;
 const commandView=view==='first'&&!focus.dead&&!data.followCamera&&!data.orbitCamera&&!focus.sample.vehicleSeat&&data.weaponProfile?.presentation!=='carried-turret'&&!inspection;
 const cameraDirection=commandView&&facingFrame?.direction?facingFrame.direction:focus.aim;
 rifleCompass?.update(fpGun,cameraDirection);
 window.slicePreview.playerFrame={clock:playerFrame.clock,tick:playerFrame.tick,fraction:playerFrame.fraction,order:playerFrame.order,
  trackId:playerFrame.trackId,lifetime:playerFrame.lifetime,commandKey:playerFrame.command?.key??null,
  facingSource:commandView&&facingFrame?.direction?'film-player-command':'film-replicated-or-special-camera',facing:facingFrame?.facing??null,
  commandLag,facingTick:facingFrame?.tick??null,facingCommandKey:facingFrame?.command?.key??null};
 const p=v(...focus.sample.position),aim=v(...cameraDirection).normalize(),yaw=Math.atan2(aim.y,aim.x),center=p.clone().add(v(0,0,.48));
 const seated=!!focus.sample.vehicleSeat,carriedTurret=data.weaponProfile?.presentation==='carried-turret'&&!seated&&!death;
 const carriedCamera=carriedTurret&&view==='first'&&!data.orbitCamera&&!data.followCamera;
 let carriedCameraState=null;
 for(const b of firstPersonBundles())if(b.fpGunLeft)b.fpGunLeft.root.visible=false;window.slicePreview.firstPersonDual=null;
 fpVisibilityWhy={strict:strictAnimation,view,weaponSupported:data.weaponSupported??null,seated,carriedTurret,death:!!death,fidelity:data.animationFidelityMode??null,multiView:!!data.multiView};
 fp.root.visible=fpGun.root.visible=!strictAnimation&&view==='first'&&data.weaponSupported!==false&&!seated&&!carriedTurret;actorRoot(focus).visible=!focus.corpsePending&&(view!=='first'||carriedCamera)&&(!strictAnimation||!!focus.nativeCaptured);focus.label.visible=false;foreground.constant=100;foreground.normal.set(0,0,1);
 deathCameraState=null;
 // Seated third-person (following) camera from the same lagged film facing as first person.
 let followingState=null;
 if(view==='first'&&!death&&!inspection&&!data.orbitCamera&&!data.followCamera&&seated)try{
  const d=v(...focus.aim).normalize(),facing=facingFrame?.facing&&facingFrame.direction?{yaw:facingFrame.facing.yaw,pitch:facingFrame.facing.pitch,forward:facingFrame.direction,source:'film-player-command'}
   :{yaw:Math.atan2(d.y,d.x),pitch:Math.asin(Math.max(-1,Math.min(1,d.z))),forward:d.toArray(),source:'film-replicated-aim'};
  followingState=followingCameraState(focus,clock,facing,inputTimeline,commandLag);
 }catch(error){console.error('Native vehicle camera failed',error);followingState={status:'error',reason:error.message};}
 window.slicePreview.followingCamera=followingState;
 const followingCamera=followingState?.status==='native';
 let nativeWorld=null,nativeForeground=null;const profileFov=nativeProfileHorizontalFov(data.firstPersonFovHorizontal??DEFAULT_HORIZONTAL_FOV_DEGREES);
 const applyNativeWorld=h=>{nativeWorld=nativeWorldProjection({horizontalFovRadians:h,viewport:{width:renderWidth,height:renderHeight}});camera.fov=radiansToDegrees(nativeWorld.fovY);};
 if(data.orbitCamera){
  applyOrbitCamera(camera,data.orbitCamera,renderWidth,renderHeight,(window.HaloHost||window.parent).HaloRenderer.basis);
 }else if(data.followCamera){
  camera.up.set(0,0,1);
  const source=data.followCamera,basis=(window.HaloHost||window.parent).HaloRenderer.basis(source),forward=v(-basis[2],-basis[5],-basis[8]);
  camera.position.set(...source.center).addScaledVector(forward,-(source.safeDistance??source.distance));camera.lookAt(camera.position.clone().add(forward));camera.fov=source.fov*180/Math.PI;clip.constant=100;actorRoot(focus).visible=!focus.corpsePending&&!!(source.thirdPerson||source.freecam)&&(!strictAnimation||!!focus.nativeCaptured);
 }else if(death){
  camera.up.set(0,0,1);
  if(!deathCamera)throw Error('Native death-camera globals unavailable for this map');
  // Native target is node 0 (pelvis) of the dead unit (216838 -> 345138), not
  // the object origin; use the posed corpse rig when it is the presented body.
  const deathNode0=focus.rig?.bones?.[0]&&!focus.bodyFallback&&!focus.corpsePending?focus.rig.bones[0].getWorldPosition(v()).toArray():null;
  // Orbit phase start: the first tick after the orbit delay on which the baked corpse has settled (death-camera.js).
  const deathRecord=data.deaths[focus.track.id],nativeDeath=nativeDeathCameraInputs(deathRecord),deathSample={death:deathRecord,track:focus.track,orbitStartTick:deathOrbitStartTick(focus.track,deathRecord,focus.corpsePlan),bodyPosition:deathNode0??focus.sample.position,killerPosition:deathRecord?.killerPosition??null,clock,
   ...deathObserverInputs(deathRecord,focus.track,deathNode0??focus.sample.position,focus.sample.position),
   rayFraction:(origin,delta)=>{const direction=v(...delta),length=direction.length();if(!length)return null;raycaster.set(v(...origin),direction.divideScalar(length));raycaster.near=0;raycaster.far=length;const hit=raycaster.intersectObject(mapMesh)[0];return hit?hit.distance/length:null;}};
  // Origin = the dead unit's object origin (command +0x88), the recorded root.
  if(nativeDeath.status==='native')try{deathCameraState=deathCamera.sample({...deathSample,collisionWorld:nativeDeath.world,origin:focus.sample.position,fallLatch:nativeDeath.fallLatch});}
   catch(error){console.error('Native death camera failed',error);Object.assign(nativeDeath,{status:'error',reason:error.message});}
  if(nativeDeath.status!=='native')deathCameraState=deathCamera.sample(deathSample);
  deathCameraState.native={status:nativeDeath.status,reason:nativeDeath.reason??null,fall:nativeDeath.fall??null,killer:deathRecord?.killer?{source:deathRecord.killer.source,reason:deathRecord.killer.reason}:null,triangles:nativeDeath.triangles??null,worldBuildMs:nativeDeath.worldBuildMs??null,
   unmodelled:'object collision, water planes, structure feature sweep 0x180181348'};
  camera.position.fromArray(deathCameraState.position);if(deathCameraState.up)camera.up.fromArray(deathCameraState.up);camera.lookAt(camera.position.clone().add(v(...deathCameraState.forward)));applyNativeWorld(profileFov);clip.constant=100;
 }else if(carriedCamera){
  const cameraMarker=focus.rigVariant==='spartan'?data.weaponProfile.supportCamera?.marker:null;
  carriedCameraState=supportWeaponCamera(data.weaponProfile,p.toArray(),aim.toArray(),cameraMarker&&marker(focus.rig,cameraMarker)?markerWorld(focus.rig,cameraMarker).toArray():null,(anchor,offset)=>{
   const direction=v(...offset),length=direction.length();raycaster.set(v(...anchor),direction.divideScalar(length));raycaster.near=0;raycaster.far=length;const hit=raycaster.intersectObject(mapMesh)[0];return hit?hit.distance/length:null;
  });
  if(!carriedCameraState)throw Error('Support weapon camera track unavailable');
  camera.position.fromArray(carriedCameraState.position);camera.up.fromArray(carriedCameraState.up);camera.lookAt(camera.position.clone().add(v(...carriedCameraState.forward)));
  applyNativeWorld(profileFov);clip.constant=100;animationState=null;
 }else if(view==='first'){
  camera.up.set(0,0,1);
  const mountedCamera=focus.sample.vehicleSeat?.camera;
  if(followingCamera){
   // c_following_camera 0x180213CF4 through the observer (vehicle-camera.js): collided eye, facing forward.
   camera.position.fromArray(followingState.position);camera.up.fromArray(followingState.up);
   camera.lookAt(camera.position.clone().add(v(...followingState.forward)));
   actorRoot(focus).visible=!focus.corpsePending&&(!strictAnimation||!!focus.nativeCaptured);
  }else if(mountedCamera&&/FirstPersonCameraSlavedToGun/.test(focus.sample.vehicleSeat.flags)){
   camera.position.fromArray(mountedCamera.position);camera.up.fromArray(mountedCamera.orientation.up);
   if(mountedCamera.thirdPerson){
    const anchor=v(...mountedCamera.anchor),delta=camera.position.clone().sub(anchor),distance=delta.length();
    if(distance>.025){raycaster.set(anchor,delta.divideScalar(distance));raycaster.near=0;raycaster.far=distance;const hit=raycaster.intersectObject(mapMesh)[0];if(hit)camera.position.copy(anchor).addScaledVector(delta,Math.max(.025,hit.distance-.025));}
    actorRoot(focus).visible=!strictAnimation||!!focus.nativeCaptured;
   }
   camera.lookAt(camera.position.clone().add(v(...mountedCamera.orientation.forward)));
  }else {const own=commandView?nativePlayerPosition(focus.track,clock,focus.sample.position):null;setFirstPersonBodyOffset(focus,clock,own,focus.sample.position);camera.position.copy(own?v(...own):p).add(v(0,0,firstPersonEyeHeight(focus.track,clock)));applyFirstPersonLookDown(focus,clock,aim,detailed&&!strictAnimation&&!focus.bodyFallback&&!focus.dead);camera.lookAt(camera.position.clone().add(aim));}
  drawPhase?.mark('setup-camera-place');
  // The following camera's field of view is the MCC profile vehicle FOV (0x18017EC48).
  applyNativeWorld(followingCamera?(window.HaloHost||window.parent).HaloVehicleCamera.vehicleFov(data.vehicleFovHorizontal):profileFov);if(fp.root.visible)nativeForeground=nativeForegroundProjection(nativeWorld);clip.constant=100;
  fp.reset();fpGun.reset();const orient=q().setFromEuler(new T.Euler(0,-Math.asin(aim.z),yaw,'ZYX'));
  // Source animation positions are relative to its camera_control origin.
  // Both meshes use the same animation hierarchy; no hand IK or invented recoil.
  fp.root.quaternion.copy(orient);fpGun.root.quaternion.copy(orient);
  const nativeOffset=v(...animationLibrary.metadata.centeredWeaponOffset).applyQuaternion(orient);
  fp.root.position.copy(camera.position).add(nativeOffset);fpGun.root.position.copy(camera.position).add(nativeOffset);
  // An action keyed by a film event (other players' melee, reload, fire) plays one tick after the event's film
  // tick: halo3.dll shows clip frame f of slot 1's melee (event tick 3038, film bffc84a3) at tick 3039 + 2f.
  // So does an action keyed by a film command edge or by a damage event (the owner's melee and throws): halo3.dll's
  // camera ran one tick behind this clock on the owner's four command-edge melees and two damage-keyed melees of
  // 6eef7f40 (10691, 10805, 12486, 12562, 5710, 16690). Simulated fire and inventory-keyed actions are on engine ticks.
  const eventAction=data.actions?.[focus.track.id],shownAction=firstPersonShownAction(focus.track,clock,eventAction,data.rate?.value??60),firstPersonData={...data,firstPersonIdleStart:firstPersonEvaluator().idleStart(focus.track,clock),actions:{...data.actions,[focus.track.id]:shownAction}};
  const dualFirstPerson=!strictAnimation&&$('clip').value==='recorded'?applyFirstPersonDual(focus,clock,orient,camera.position.clone().add(nativeOffset)):null;
  if(dualFirstPerson)animationState=dualFirstPerson;
  else if(!strictAnimation)animationLibrary.withPoseStorage(fp,()=>{
   let motion=null;if($('clip').value==='recorded')try{motion=firstPersonMotionSample(focus.track,clock);}catch(e){firstPersonMotionState={status:'failed',reason:e.message};}
   try{animationState=$('clip').value==='recorded'?animationLibrary.firstPerson(focus.track,clock,firstPersonData,focus.airborne?0:focus.speed,motion,firstPersonEndedAction(focus.track,clock),tick=>singleFirstPersonSnapshot(focus.track,tick,animationLibrary)):animationLibrary.inspect($('clip').value,time);}
   catch(e){if(!motion)throw e;firstPersonMotionState={status:'failed',reason:e.message};animationState=animationLibrary.firstPerson(focus.track,clock,firstPersonData,focus.airborne?0:focus.speed);}
   window.slicePreview.firstPersonMotion=firstPersonMotionState;
  animationLibrary.applyDirect([fp,fpGun],animationState.pose);drawPhase?.mark('setup-camera-fp-anim');});
  else animationState=null;
  // camera_control: the first-person clips animate a camera node beside the arms (parent: base), and halo3.dll
  // turns the camera by its local rotation while the unit's aim and the arms' root stay put. Film bffc84a3,
  // slot 1's battle rifle melee at 3039: camera yaw +0.64, -2.93, 0, +0.46 deg against the unit aim = the clip's
  // 0.64, -2.85, 0.03, 0.45 at 30 fps, applied in the camera's own frame (2.85 / cos(12.5 deg pitch) = 2.92),
  // with pitch and roll. HaloPrototype.cameraControl=false leaves it out.
  let cameraControlState=null;
  if(animationState?.pose?.nodes&&window.HaloPrototype?.cameraControl!==false){
   const index=animationState.pose.nodes.findIndex(n=>n.name==='camera_control'),turn=animationState.cameraControl!==undefined?animationState.cameraControl:index>=0?animationState.pose.poses[index]?.q:null;
   if(turn&&1-Math.abs(turn.w)>1e-10){
    const total=orient.clone().multiply(turn),forward=v(1,0,0).applyQuaternion(total),up=v(0,0,1).applyQuaternion(total);
    camera.up.copy(up);camera.lookAt(camera.position.clone().add(forward));
    cameraControlState={quaternion:turn.toArray(),degrees:2*Math.acos(Math.min(1,Math.abs(turn.w)))*180/Math.PI,selected:animationState.selected??null,actionSource:eventAction?.source??null};
   }
  }
  window.slicePreview.cameraControl=cameraControlState;
  // The native firing pass owns first-person effects. The old solid mesh
  // fallback becomes a bright polygon beside the gun when a route is missing.
  if(embedded)focus.flash.visible=false;
  if(focus.flash.visible){
   // Plasma guns name their muzzle primary_trigger. Falling back to the FP
   // rig root places the placeholder flash at the camera and fills the view.
   const flashMarker=marker(fpGun,'muzzle_flash')?'muzzle_flash':marker(fpGun,'primary_trigger')?'primary_trigger':null;
   if(flashMarker)focus.flash.position.copy(markerWorld(fpGun,flashMarker));else focus.flash.visible=false;
  }
 }else{
  camera.fov=view==='orbit'?48:42;const d=view==='orbit'?Math.max(7,distance*5):distance,angle=view==='orbit'?azimuth:yaw+azimuth;const offset=v(Math.cos(angle)*Math.cos(elevation),Math.sin(angle)*Math.cos(elevation),Math.sin(elevation)).multiplyScalar(d);
  camera.position.copy(center).add(offset);camera.lookAt(center);clip.constant=p.z+(view==='orbit'?1.3:1.5);
  if(view==='third'){const dir=offset.clone().normalize();foreground.normal.copy(dir).negate();foreground.constant=dir.dot(center)+.48;}
 }
 drawPhase?.mark('setup-camera-branch');
 // Damage responses of the followed player (damage-response.js). Director perspective of the
 // native camera this view reproduces: first_person 0, following/dead 1, flying (free camera) 3;
 // viewer-only views (map overview, viewer third/orbit) have none.
 const nativePerspective=inspection||data.orbitCamera?null:data.followCamera?(data.followCamera.freecam?3:1):death?1:carriedCamera||view==='first'?0:null;
 // Opt-in (HaloPrototype.damageResponse=true): the impulse/shake/flash chain is traced from tag_test
 // only (1404DE28D, 1405B7F70), its RNG seed is the viewer's and its game-time gate is unidentified;
 // native MCC observer poses did not show the impulse, and it regressed first-person playback.
 // Default on; HaloPrototype.damageResponse=false opts out.
 const damageResponseEnabled=window.HaloPrototype?.damageResponse!==false;
 let damageResponseState={active:false,reason:!damageResponseEnabled?'opt-in-unverified-against-mcc':nativePerspective===null?'no-native-perspective':null};
 const damageResponses=nativeImpactScene?.dispatch?.damageResponses??null,damageReplay=(window.HaloHost||window.parent).HALO_REPLAY;
 if(damageResponseEnabled&&nativePerspective!==null&&damageResponse.tables&&directionalDamage){
  if(damageResponses?.schema!=='halo3-damage-responses/v1')damageResponseState={active:false,reason:'scene-predates-damage-response-export'};
  else if(!damageReplay?.events)damageResponseState={active:false,reason:'full-replay-events-unavailable'};
  else{
   const rate=data.rate?.value??60,key=focus.track.id+':'+focus.track.datum;
   damageResponse.starts=damageResponseStartsFor(focus.track,inputTimeline,damageReplay,damageResponses,rate);damageResponse.startsKey=key;
   // player_effect_globals +0x30: game seconds of this frame (0 while paused or on a backwards seek).
   // A tile draw (HUD turn) samples a playback of its own per player (11-27): one shared playback alternated between the main view and
   // the tiles, so every main frame after a tile turn saw a changed history (dt 0: no shake). The tiles' flash is nativeTileScreenFlash.
   let playback=damageResponse.playback;if(tileDraw){const player=String(focus.track.playerId);playback=damageResponse.tileDrawPlayback.get(player);if(!playback){playback=new DamageResponsePlayback();damageResponse.tileDrawPlayback.set(player,playback);}}
   const {sample,dt}=playback.sample({starts:withLandingStart(damageResponse.starts,focus.track,clock,rate,damageResponses),clock,order:data.order??Infinity,rate,table:directionalDamage.table,tables:damageResponse.tables,rng:damageResponse.rng},data.pipeline?.epoch??null);
   // 1404DE28D: impulse/shake only for perspectives <= 2. The 14036F650 gate (game time state)
   // is not identified, so a paused frame still shows the impulse; the shake needs dt > 0.
   let cameraEffect=null;
   if(sample.matrix&&nativePerspective<=2){
    camera.updateMatrixWorld();const e=camera.matrixWorld.elements;
    const beforeEffect=camera.matrixWorld.clone().invert();
    const moved=applyCameraEffect({forward:[-e[8],-e[9],-e[10]],left:[-e[0],-e[1],-e[2]],up:[e[4],e[5],e[6]],position:camera.position.toArray()},sample.matrix);
    camera.position.fromArray(moved.position);camera.up.fromArray(moved.up);camera.lookAt(camera.position.clone().add(v(...moved.forward)));
    // Foreground bones were placed relative to the camera above. Carry that
    // whole frame through the final observer effect, including the other hand.
    // Otherwise each hit moves the camera away from its already posed weapon.
    camera.updateMatrixWorld();
    const foregroundEffect=new T.Matrix4().multiplyMatrices(camera.matrixWorld,beforeEffect);
    for(const root of [fp.root,fpGun.root,focus.flash,...[...firstPersonBundles()].map(b=>b.fpGunLeft?.root)])
     if(root?.visible){root.applyMatrix4(foregroundEffect);updateModelWorld(root);}
    cameraEffect=moved;
   }
   damageResponseState={active:!!(sample.screenFlash||sample.impulse||sample.shake||sample.motionBlur.some(x=>x!==1)),reason:null,perspective:nativePerspective,
    screenFlash:sample.screenFlash,motionBlur:sample.motionBlur,impulse:sample.impulse,shake:sample.shake,cameraApplied:!!cameraEffect,dt,
    starts:damageResponse.starts.starts.length,unsupported:damageResponse.starts.unsupported,
    parity:{controlFacing:'shared film-player-command timeline; replicated fallback if absent',attackerWeaponPosition:!damageResponse.starts.starts.some(s=>s.attackerWeaponPositionRequired),randomSeed:'viewer-seeded (native seed not in film)',tickFraction:'replay clock fraction'}};
   damageResponse.sample=sample;
  }
 }
 if(!damageResponseState.active)damageResponse.sample=null;drawPhase?.mark('setup-damage-response');
 // Read by authored-lighting-playback.js for motion_blur_adjustment (1405B7F70).
 window.slicePreview.damageResponse={motionBlur:damageResponse.sample?.motionBlur??[1,1,1],impulse:damageResponse.sample?.impulse??null,firing:damageResponse.starts?.firing??null,animationDamage:damageResponse.starts?.animationDamage??null,shake:damageResponse.sample?.shake??null,landing:damageResponse.starts?.landing??null,detonationDamage:damageResponse.starts?.detonationDamage??null};
 let zoomState=null;
 if(view==='first'&&!death&&!data.followCamera&&(data.nativeZoom||data.playbackZoom)){
  zoomState=(data.nativeZoom?resolveNativeZoom:resolvePlaybackZoom)({... (data.nativeZoom||data.playbackZoom),baseFovRadians:profileFov});
  applyNativeWorld(Math.min(NATIVE_CAMERA.maximumHorizontalFov,zoomState.cameraFovRadians??zoomState.targetFovRadians));
 }
 if(nativeForeground)nativeForeground=nativeForegroundProjection(nativeWorld);
 drawPhase?.mark('setup-camera-pose');
 const tgp=nativeViewHudParts('tgt:');let tgT=tgp?performance.now():0;const tlap=k=>{if(!tgp)return;const now=performance.now();tgp.add(k,now-tgT);tgT=now;};
 window.slicePreview.zoomState=zoomState;
 window.slicePreview.supportCamera=carriedCameraState;
 configureMapCameraClipping(death);
 // Weapon marker world matrices for effect layers (weapon-marker-world.js), published after poses.
 weaponMarkers.begin(++weaponMarkerFrame);
 const fpLeftGun=[...firstPersonBundles()].find(b=>b.fpGunLeft?.root.visible)?.fpGunLeft??null;
 const publishWeapons=(actor,mode,gun,left)=>{
  const state=data.actorWeapons?.[actor.track.id]??null,hands=dualHands(state);
  if(gun?.root.visible){gun.root.updateMatrixWorld(true);weaponMarkers.publish(actor.track.id,mode,gun,state);}
  if(hands&&left?.root.visible){left.root.updateMatrixWorld(true);weaponMarkers.publish(actor.track.id,mode,left,{weaponTagIndex:hands.secondaryTagIndex,weaponSlot:hands.secondarySlot,since:state.secondarySince??actor.track.start});}
 };
 if(fp.root.visible)publishWeapons(focus,'first',fpGun,fpLeftGun);
 // Native attachment lights stay on the world weapon even while its owner's
 // body is hidden by first-person presentation. Its pose was evaluated above.
 for(const a of actors)if(a.track&&(actorRoot(a).visible||a===focus&&fp.root.visible))publishWeapons(a,'third',a.gun,a.leftGun);
 window.slicePreview.weaponMarkerFrame=weaponMarkerFrame;tlap('markers');
 window.slicePreview.weaponMarkerWorld=(trackId,markerName,cameraMode,frame,identity)=>weaponMarkers.weaponMarkerWorld(trackId,markerName,cameraMode,frame,identity);
 nativeViewOrbitSeq=data.orbitCamera?data.orbitCamera.cameraSeq??0:null;
 if(data.orbitCamera)applyOrbitCamera(camera,data.orbitCamera,renderWidth,renderHeight,(window.HaloHost||window.parent).HaloRenderer.basis);else{camera.isPerspectiveCamera=true;camera.isOrthographicCamera=false;camera.updateProjectionMatrix();}
 stage.classList.toggle('first-person',view==='first');
 const candidates=actors.filter(a=>a!==focus&&actorRoot(a).visible).map(a=>({id:a.track.id,team:a.track.team,dead:a.dead,points:[.4,.6,.72].map(z=>[a.sample.position[0],a.sample.position[1],a.sample.position[2]+z])}));
 const targetStart=performance.now();
 // CHUD crosshair colour from the followed player's recorded aim-assist targeting (native-crosshair-state.js).
 // HaloPrototype.nativeCrosshair=false restores the earlier geometric prototype (targeting.js).
 let target=null;
 if(view==='first'&&data.weaponSupported!==false&&!inspection){
  if(window.HaloPrototype?.nativeCrosshair!==false){
   try{
    const replay=(window.HaloHost||window.parent).HALO_REPLAY,modes=(window.HaloHost||window.parent).HaloGameModeState,modeData=modes?.forReplay?.(replay)??null;
    const live=t=>t.start[0]<=clock&&(!t.end||clock<t.end[0]);
    const hostile=modes?.hostile?(a,b)=>modes.hostile(replay,modeData,a,b,{clock,order:data.order??Infinity,teamOfPlayer:slot=>replay.tracks.find(t=>t.slot===slot&&live(t))?.team??null}):null;
    target=nativeCrosshairState({frames:replay?.playerInputFrames,track:focus.track,clock,order:data.order??Infinity,tracks:replay?.tracks??[],hostile});
    if(needsCrosshairReconstruction(replay,focus.track,target)){
     const aimLimits=fullAutoaimLimits(data.weaponProfile?.targeting,zoomState?.magnification);
     const enemy=enemyUnderAim(camera.position.toArray(),aim.toArray(),focus.track.team,candidates,(origin,point,d)=>{
      const from=v(...origin),direction=v(...point).sub(from).normalize();raycaster.set(from,direction);raycaster.far=Math.max(0,d-.025);
      return raycaster.intersectObject(mapMesh,true).length>0||!!replayOverlays?.environment.models?.group&&raycaster.intersectObject(replayOverlays.environment.models.group,true).length>0;
     },aimLimits.range,aimLimits.angle,hostile);
     target={...target,...enemy,state:enemy?'enemy':'normal',value:enemy?1:0,source:'reconstructed remote targeting',exactParity:false};
    }
   }catch(e){target={state:'unresolved',reason:e.message};}
  }else{
   const enemy=enemyUnderAim(camera.position.toArray(),aim.toArray(),focus.track.team,candidates,(origin,point,d)=>{
    const from=v(...origin),direction=v(...point).sub(from).normalize();raycaster.set(from,direction);raycaster.far=Math.max(0,d-.025);return raycaster.intersectObject(mapMesh).length>0;
   },data.weaponProfile?.targeting.range??17,data.weaponProfile?.targeting.angle??3);
   target=enemy?{...enemy,state:'enemy',source:'prototype'}:null;
  }
 }
 window.slicePreview.crosshairState=target;
 const targetMs=performance.now()-targetStart;tlap('crosshair');
 const interactionVisible=prompt=>{
  const point=v(...prompt.position),direction=point.sub(camera.position),distance=direction.length();if(distance<=.025)return true;
  const probe=new T.Raycaster(camera.position,direction.normalize(),0,distance-.025);
  return !probe.intersectObject(mapMesh).length&&!probe.intersectObject(replayOverlays?.environment.models?.group??new T.Group(),true).length;
 };
 // The native following camera is a third-person view: no first-person helmet visor (CHUD "first person").
 const vehicleHudThirdPerson=window.slicePreview.followingCamera?.status==='native'||!!data.vehicleHud&&(view==='third'||!!data.followCamera?.thirdPerson||view==='first'&&!data.followCamera&&!!focus.sample.vehicleSeat?.camera?.thirdPerson);
 // Arrow pass gate 140953B70: the watched user's director perspective is first person.
 let directionalDamageState={active:false,reason:'not-first-person-perspective'};hud.directionalDamage=null;hud.directionalDamageBlobs=null;
 if(directionalDamage&&view==='first'&&!death&&!inspection&&!data.orbitCamera&&!data.followCamera&&!vehicleHudThirdPerson){
  const replay=(window.HaloHost||window.parent).HALO_REPLAY,rate=data.rate?.value??60;
  if(!directionalDamage.map)directionalDamageState={active:false,reason:'map-not-in-directional-damage-table'};
  else if(!replay?.events)directionalDamageState={active:false,reason:'full-replay-events-unavailable'};
  else{
   const startsKey=focus.track.id+':'+focus.track.datum;
   // Per viewer (each user's CHUD keeps its own slots): the main view and the multi-view tile HUD draws alternate viewers every
   // presentation; one shared entry rescanned the film's events and wiped the side hysteresis on each switch (11-24 profile).
   if(directionalDamage.replay!==replay){directionalDamage.replay=replay;directionalDamage.viewers.clear();}
   let viewer=directionalDamage.viewers.get(startsKey);
   if(!viewer){viewer={starts:directionalDamageStarts({events:replay.events,track:focus.track,map:directionalDamage.map,rate}),memory:new Map(),blobMemory:new Map(),last:null};directionalDamage.viewers.set(startsKey,viewer);}
   directionalDamage.starts=viewer.starts;directionalDamage.startsKey=startsKey;directionalDamage.memory=viewer.memory;directionalDamage.blobMemory=viewer.blobMemory;
   // Game time is whole ticks (36F600); side hysteresis restarts on a backwards seek.
   const now=Math.floor(clock);if(viewer.last!==null&&now<viewer.last){viewer.memory.clear();viewer.blobMemory.clear();}viewer.last=now;
   camera.updateMatrixWorld();const e=camera.matrixWorld.elements;
   // The attacker's weapon muzzle (barrel 0 marker instances averaged) on this frame's published third-person weapon.
   const weaponState=data.weaponState??null;
   const muzzle=applyAttackerMuzzleDirections(directionalDamage.starts.starts,now,{cameraPosition:[e[12],e[13],e[14]],muzzleOf:(datum,key)=>{
    const attacker=replay.tracks?.find(t=>t.datum===datum&&(!Array.isArray(t.start)||t.start[0]<=key[0])&&(!Array.isArray(t.end)||key[0]<t.end[0]));if(!attacker)return null;
    const tag=weaponMarkers.resolve(attacker.id,'third',null)?.identity?.weaponTagIndex;if(!Number.isInteger(tag))return null;
    const barrel=weaponState?.weapons?.[tag]?.fire?.barrels?.[0],name=barrel?.markerName||weaponState?.strings?.['0xD4'];if(!name)return null;
    const at=weaponMarkers.weaponMarkerInstances(attacker.id,name,'third',weaponMarkerFrame);if(!at.length)return null;
    const p=[0,0,0];for(const m of at){p[0]+=m.elements[12];p[1]+=m.elements[13];p[2]+=m.elements[14];}return p.map(x=>x/at.length);}});
   const arrows=sampleDirectionalArrows({starts:directionalDamage.starts.starts,table:directionalDamage.table,now,order:data.order??Infinity,
    forward:[-e[8],-e[9],-e[10]],up:[e[4],e[5],e[6]],desiredForward:aim.toArray(),memory:directionalDamage.memory});
   hud.directionalDamage=arrows;
   // Blob pass 1409ABCA0: same slots, render-camera projection, curved-HUD frame.
   // Placement (glow centre = data + W/2,H/2) is code-derived from both binaries, capture-pending.
   const hudRect=hudStageRect();let blobs=null;
   if(window.HaloHudProjection.frame&&hud.directionalBlobs){
    blobs=sampleDirectionalBlobs({starts:directionalDamage.starts.starts,table:directionalDamage.table,now,order:data.order??Infinity,
     forward:[-e[8],-e[9],-e[10]],up:[e[4],e[5],e[6]],right:[e[0],e[1],e[2]],projection:camera.projectionMatrix.elements,
     viewport:{width:hudRect.width,height:hudRect.height},frame:window.HaloHudProjection.frame(hudRect.width,hudRect.height),
     desiredForward:aim.toArray(),memory:directionalDamage.blobMemory,colors:hud.directionalBlobs.table.responses});
    hud.directionalDamageBlobs=blobs;
   }
   directionalDamageState={active:arrows.length>0||!!blobs?.live,reason:arrows.length||blobs?.live?null:'no-live-slot',arrows,blobs,starts:directionalDamage.starts.starts.length,unsupported:[...directionalDamage.starts.unsupported,...(blobs?.unsupported??[])],
    muzzle,parity:{blobPass:!!blobs,blobPlacement:'code-derived-capture-pending',attackerWeaponPosition:!arrows.some(a=>a.directionStandIn),crosshairAnchor:'viewer-reticle-640-360'}};
  }
 }
 tlap('directional');if(data.presentation?.playerInfo===false||data.presentation?.cleanFeed)for(const actor of actors)actor.label.visible=false;
 // A tile's first-person capture (multi-view arms) needs no HUD compose unless the tile HUD is on (1.2 ms a turn).
 const hudState=tileDraw&&tileFpCapture&&window.HaloPrototype?.nativeTileHud===false?null:hud.draw(vehicleHudThirdPerson?{...data,vehicleHudThirdPerson}:data,focus.track,clock,ammo,view==='first'||vehicleHudThirdPerson||(data.mode==='death'&&!data.orbitCamera&&!data.followCamera&&!tileDraw?'dead':false),inspection,target,interactionVisible);
 tlap('hud.draw');if(!tileDraw)scheduleSensorSettle(hudState?.motionTracker?.settleMs);
 drawPhase?.mark('setup-targeting-hud');
 const scoreboardScreenState=tileDraw?{drawn:false,reason:'tile-draw'}:nativeScoreboard.draw(inspection?null:data.nativeScoreboard);
 // observer_camera_list_screen: visible while a player is followed (also during his death camera).
 // The camera-list bar belongs to MCC's theater UI (shown with the theater controls), not to the
 // rendered game frame: native first-person frames (e.g. Cyberdyne tick 3606) do not show it, and
 // the viewer has no theater-UI visibility state to drive it. Opt-in only.
 const observerNameplateState=tileDraw?{drawn:false,reason:'tile-draw'}:(()=>{const recorded=nativeOnlyMode();const st=observerNameplate.draw(window.HaloPrototype?.observerNameplate!==true||inspection||data.orbitCamera||data.followCamera?.freecam?null:data.observerNameplate,recorded?observerNameplateLayer.recorder:null);observerNameplateLayer.screenSize=st.screenSize??null;observerNameplateLayer.visible=recorded&&st.visible===true;chudCompositor().setLayer('nameplate',observerNameplateLayer.visible?observerNameplateLayer:null);return st;})();
 // render_screen_flashes (14167A1E9) defaults on and render_disable_screen_effects_not_first_person
 // (143F85D7B) off, so the flash shows in every native perspective of the watched user.
 const damageScreenFlash={...(tileDraw?{active:false,reason:'tile-draw',flash:null,layers:[]}:presentDamageScreenFlash(damageResponse.sample?.screenFlash??null)),damageResponse:damageResponseState};
 setText($('action'),view==='first'&&animationState?'Original clip / '+animationState.selected:focus.reload<1.9?'Battle Rifle \u00b7 reload pose':fireAge(focus.track,clock)<.2?'Battle Rifle \u00b7 recorded fire':'Battle Rifle \u00b7 '+(focus.speed>.15?'moving':'holding'));
 {const seek=$('seek'),seekValue=String(time);if(seek.value!==seekValue)seek.value=seekValue;}setText($('time'),time.toFixed(2)+' / 10.00 s');{const crosshair=$('crosshair'),display=view==='first'?'block':'none';if(crosshair.style.display!==display)crosshair.style.display=display;}
 localWorld?.sync(data.visuals);
 if(window.HaloPrototype?.sentinelForegroundMaterials===true){
  sentinelForeground??=new SentinelForegroundMaterials(renderer,camera,scene,()=>{worldTick.invalidate('sentinel-materials');if(window.slicePreview?.ready)(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready'));},()=>!!localWorld?.authoredPlayback?.objects);
  sentinelForeground.sync(localWorld?.scene,{gun:fpGun,arms:fp},localWorld?.authoredPlayback?.world);
  sentinelForeground.updateColors();
 }else if(sentinelForeground){sentinelForeground.dispose();sentinelForeground=null;}
 // Elite change-color albedo inputs for the object-probe-off route (installEliteAlbedo).
 if(!embedded||prototypeFlags.objectLighting===false)(eliteSourceAlbedo??=new EliteSourceAlbedo(renderer)).sync(localWorld?.scene);
 hud.syncMapSources(localWorld?.scene);mapViewfinders.sync(localWorld?.scene);replayOverlays?.objectives?.syncPalette(localWorld?.scene);
 equipmentScene?.sync(localWorld?.scene);placedEffects?.sync(localWorld?.scene);
 replayOverlays?.environment.syncWreckage(localWorld?.scene,()=>{worldTick.invalidate('wreckage');(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready'));});
 drawPhase?.mark('setup-scene-sync');
 // Location LOD of the effect emitters: the watched camera, or every view of the grid.
 const lodViews=tileReuse?null:placedEffects?.viewsAt(clock,lodView(camera.position.toArray(),camera.projectionMatrix.elements),!!data.multiViewNative?.main)??null;
 if(equipmentScene&&!tileReuse)equipmentScene.lodViews=lodViews;
 const equipmentState=tileReuse&&sharedUpdates?sharedUpdates.equipment:equipmentScene?.update(data.equipment,clock,data.order??Infinity,data.rate?.value??60);
 if(!tileReuse)(sharedUpdates??={}).equipment=equipmentState;
 window.slicePreview.equipment=equipmentState;
 if(!tileReuse)window.slicePreview.placedEffects=placedEffects?.update(localWorld?.scene,clock,data.order??Infinity,data.rate?.value??60,lodViews);
 if(localWorld?.scene){localWorld.scene.equipmentLights=equipmentState?.lights??null;localWorld.scene.setEquipmentLights?.(equipmentState?.lights??null);}
 drawPhase?.mark('setup-equipment');
 // Recorded projectile impact events 5/6 only (native-impact-effects.js). Old caches: no-op.
 {const blastReplay=(window.HaloHost||window.parent).HALO_REPLAY,blastRate=data.rate?.value??60,body=animationDamageBlasts(blastReplay,blastRate,true),first=window.HaloPrototype?.firstPersonAnimationEffects===false?null:firstPersonEffectBlasts(blastReplay,blastRate);
  const shieldBreaks=window.HaloPrototype?.shieldBreakEffects===false?null:shieldBreakBlastList(blastReplay,nativeImpactScene?.dispatch);
  if(effectBlastSet.body!==body||effectBlastSet.first!==first||effectBlastSet.shieldBreaks!==shieldBreaks)effectBlastSet={body,first,shieldBreaks,list:[...(body||[]),...(first||[]).map(b=>({...b,firstPerson:true})),...(shieldBreaks||[])].sort((a,b)=>a.key[0]-b.key[0])};
  nativeImpactScene?.setAnimationBlasts?.(effectBlastSet.list);}
 nativeImpactScene?.sync(localWorld?.scene,(window.HaloHost||window.parent).HALO_REPLAY?.events);
 shieldCollapse.setScreenEffectCatalog(nativeImpactScene?.screenCatalog??null);shieldCollapse.setNativeLayers(window.HaloPrototype?.shieldCollapseNativeBounds===false?null:nativeImpactScene?.dispatch??null);
 // Type 6 object impacts: object datum = event participant 0, node = payload node.
 // Node index -> name uses the same biped collision node table as weapon_fire shot
 // records (both index object+0x138). Only presented detailed biped rigs resolve.
 const impactObjectNodeWorld=(datum,nodeIndex,key)=>{
  if(!bipedCollision||!Number.isInteger(nodeIndex)||nodeIndex<0||!Array.isArray(key))return null;
  const inside=(t,corpse)=>(t.start[0]<key[0]||t.start[0]===key[0]&&t.start[1]<=key[1])&&(corpse||!t.end||key[0]<t.end[0]||key[0]===t.end[0]&&key[1]<t.end[1]);
  const a=actors.find(x=>x.track&&x.track.datum===datum&&inside(x.track,x.dead)&&x.rig.root.visible);
  if(!a){
   const parent=(window.HaloHost||window.parent),vehicle=parent.HaloVisibleVehicleTimeline?.sample(key[0],key[1])?.instances.find(v=>v.datum===datum);
   const definition=vehicle&&parent.HaloInteractionAssets?.vehicles.find(v=>v.id===vehicle.tagIndex),model=definition&&parent.HaloInteractionAssets.models.find(m=>m.id===definition.model.id);
   const node=model&&parent.HaloVehiclePlayback.nodePose(model,nodeIndex,new Set(),vehicle.nodePose);
   if(!node)return null;
   const transform=parent.HaloVehiclePlayback.compose(vehicle,node),b=transform.orientation;
   return new T.Matrix4().makeBasis(new T.Vector3(...b.forward),new T.Vector3(...b.left),new T.Vector3(...b.up)).scale(new T.Vector3().setScalar(transform.scale)).setPosition(...transform.position).elements;
  }
  const kind=recordedAppearance(a.track,key[0],key[1])?.model===1?'elite':'spartan';
  if(a.rigVariant!==kind||!detailed||a.bodyFallback||!a.rig.root.visible)return null;
  if(nodeIndex===255){a.rig.root.updateMatrixWorld(true);return a.rig.root.matrixWorld.elements;}
  const name=bipedCollision.characters.find(c=>c.kind===kind)?.nodes?.[nodeIndex],bone=name&&a.rig.byName[name];
  if(!bone)return null;a.rig.root.updateMatrixWorld(true);return bone.matrixWorld.elements;
 };
 if(replayOverlays)replayOverlays.attachmentResolver=(track,transition,sampleClock,sampleOrder)=>{
  const attachment=transition[4],offset=transition[3];
  if(!attachment?.parentDatum||offset?.length!==3||!offset.every(Number.isFinite))return null;
  const matrix=impactObjectNodeWorld(attachment.parentDatum,attachment.node,[sampleClock,sampleOrder]);
  if(!matrix)return null;
  const world=new T.Matrix4().fromArray(matrix),position=new T.Vector3(...offset).applyMatrix4(world).toArray();
  const local=attachment.orientation&&(window.HaloHost||window.parent).HaloQuantization?.orientation(attachment.orientation);
  if(!local)return position;
  world.multiply(new T.Matrix4().makeBasis(new T.Vector3(...local.forward),new T.Vector3(...local.left),new T.Vector3(...local.up)));
  return {position,orientation:Object.fromEntries(['forward','left','up'].map((axis,i)=>[axis,new T.Vector3().setFromMatrixColumn(world,i).normalize().toArray()]))};
 };
 if(replayOverlays)replayOverlays.explosions.surfacesElsewhere=!!(nativeImpactScene?.timeline&&nativeImpactScene.detonationParticles&&nativeImpactScene.state.status==='ready');
 const firstPersonEffectOwner=(view==='first'&&!death&&!inspection&&!data.orbitCamera&&!data.followCamera&&fp.root.visible)?focus.track.id:null;
 // View-independent effect state of this tick (tileReuse keeps the presented draw's).
 // A unit's effect at its own marker stays on that marker (the game's attached effect; engine recording, Assembly 1877-1890: the
 // shield depleted flare moves with the struck player). While the unit's rig is presented, its particle systems, lens flare and light take
 // this frame's marker (record.attached); otherwise the point posed at creation. HaloPrototype.attachedEffectMarkers=false: off.
 {const tl=nativeImpactScene?.timeline;if(tl?.records){const list=tl.attachedMarkerRecords??=tl.records.filter(r=>r.slot==='animation-effect'&&r.markerName&&r.markerTrackId!=null),on=window.HaloPrototype?.attachedEffectMarkers!==false;
  for(const r of list){if(r.key[0]>clock)break;if(clock-r.key[0]>180||!on){r.attached=null;continue;}
   const actor=actors.find(a=>a.track?.id===r.markerTrackId&&a.rig),m=actor&&!actor.dead&&actor.rig.root.visible?marker(actor.rig,r.markerName):null;
   if(!m){r.attached=null;continue;}
   const bone=actor.rig.bones[m.bone],point=bone.localToWorld(v(...m.position)).toArray(),direction=v(1,0,0).applyQuaternion(m.rotation?q().fromArray(m.rotation):q()).applyQuaternion(bone.getWorldQuaternion(q())).normalize().toArray();
   const matrix=new T.Matrix4().compose(v(...m.position),m.rotation?q().fromArray(m.rotation):q(),v(1,1,1)).premultiply(bone.matrixWorld).toArray();
   r.attached=point.every(Number.isFinite)&&direction.every(Number.isFinite)&&matrix.every(Number.isFinite)?{clock,point,direction,matrix}:null;}}}
 // World-space particles of every effect scene: the film's tick (particle input 12), the map they collide with, and a player's recorded
 // frame at any tick (where a weapon's marker was when a particle was born before a seek).
 beginParticlePicture(clock);
 const particleSegment=replayOverlays?.localProjectiles?.collision??null;
 const particleOwnerFrame=(trackId,tick)=>{const track=(window.HaloHost||window.parent).HALO_REPLAY?.tracks?.find(t=>t.id===trackId);if(!track)return null;
  const sample=historicalBodySample((window.HaloHost||window.parent).HaloPlayback,track,Math.max(tick,track.start?.[0]??tick),(window.HaloHost||window.parent).HALO_REPLAY.rate.value,data.samplingOptions);return sample?.position?ownerFrame(sample.position,sample.aim?.direction):null;};
 if(!tileReuse)window.slicePreview.nativeImpactEffects=strictAnimation?nativeImpactScene?.hide()??null:nativeImpactScene?.update(clock,data.order??Infinity,{particleSegment,objectNodeWorld:impactObjectNodeWorld,firstPersonTrackId:firstPersonEffectOwner,markerWorld:window.slicePreview.weaponMarkerWorld,markerFrame:weaponMarkerFrame})??null;
 if(!tileReuse)window.slicePreview.nativeDecals=strictAnimation?nativeDecals?.hide()??null:nativeDecals?.update(nativeImpactScene,clock,data.order??Infinity)??null;
 drawPhase?.mark('setup-impact-effects');
 // Recorded damage_section_response effects and object attachment effects holding sefc parts
 // (object-screen-effects.js), posed from the recorded vehicle/equipment/environment objects.
 objectScreenEffects?.sync(nativeImpactScene?.dispatch??null,(window.HaloHost||window.parent).HALO_REPLAY,nativeImpactScene?.screenCatalog??null);
 const recordedObjectPoseAt=recordedObjectPose((window.HaloHost||window.parent).HALO_REPLAY,(window.HaloHost||window.parent).HaloVisibleVehicleTimeline);
 if(!tileReuse)window.slicePreview.objectScreenEffects=strictAnimation?null:objectScreenEffects?.update(clock,data.order??Infinity,recordedObjectPoseAt,data.rate?.value??60)??null;
 // Their particles (object-response-effects.js); the overlay environment's layer path stands down.
 nativeObjectResponseScene?.sync(nativeImpactScene,(window.HaloHost||window.parent).HALO_REPLAY,recordedObjectPoseAt);
 if(replayOverlays?.environment)replayOverlays.environment.nativeResponseParticles=!!nativeObjectResponseScene?.dispatch;
 if(!tileReuse)window.slicePreview.nativeObjectResponseEffects=strictAnimation?nativeObjectResponseScene?.hide()??null:nativeObjectResponseScene?.update(clock,data.order??Infinity,{particleSegment})??null;
 // Their sounds go to the replay mixer as one schedule per timeline (replay-audio.js setEffectSounds).
 const responseSounds=nativeObjectResponseScene?.effectSoundSchedule();
 // Sounds of the effects that unit animations create (hammer swing blast; the first-person graph's own effect for that player's view)
 // ride the same schedule: records naming the effect, resolved against the audio scene (HaloPrototype.animationEffectSounds=false: none).
 {const audioReplay=(window.HaloHost||window.parent).HALO_REPLAY,audioRate=data.rate?.value??60,wanted=window.HaloPrototype?.animationEffectSounds!==false;
  const body=wanted?animationDamageBlasts(audioReplay,audioRate,true):null,first=wanted?firstPersonEffectBlasts(audioReplay,audioRate):null;
  if(responseSounds!==pushedResponseSounds||body!==pushedBlastSounds.body||first!==pushedBlastSounds.first){
   pushedResponseSounds=responseSounds;pushedBlastSounds={body,first};
   const base=responseSounds??(audioReplay?.film?.sha256&&audioReplay?.map?.sha256?{schema:'halo3-effect-sound-schedule/v1',filmHash:audioReplay.film.sha256,mapHash:audioReplay.map.sha256,sounds:{},samples:{},records:[],unresolved:{}}:null);
   const extra=[...(body||[]).map(b=>({id:'animation-effect-sound:'+b.trackId+':'+b.key[0],key:b.key,effect:b.effect,position:b.centre,trackId:b.trackId})),
    ...(first||[]).map(b=>({id:'first-person-effect-sound:'+b.trackId+':'+b.key[0],key:b.key,effect:b.effect,position:b.centre,trackId:b.trackId,camera:'FirstPersonOnly'}))];
   if(base&&(responseSounds||extra.length))(window.HaloHost||window.parent).HaloReplayAudio?.setEffectSounds?.(extra.length?{...base,records:[...(base.records||[]),...extra]}:base);
  }}
 nativeFiringScene?.sync(nativeImpactScene,(window.HaloHost||window.parent).HALO_REPLAY?.events,(window.HaloHost||window.parent).HALO_REPLAY?.tracks,data.recorderFire?.allShots??null);
 // The lighting subject of a presented player; held weapons use their owner's (the rig registrations below).
 const actorLightingSubject=a=>({id:'player:'+a.track.id+':'+a.track.lifetime,kind:'player',tag:a.rig.data.tag,position:[...a.sample.position],motion:a.motion?.velocity,basis:[[1,0,0],[0,1,0],[0,0,1]].map(x=>new T.Vector3(...x).applyQuaternion(a.rig.root.quaternion).toArray()),up:new T.Vector3(0,0,1).applyQuaternion(a.rig.root.quaternion).toArray(),scale:1});
 // Weapon object lighting (packed lighting_constants[10]) from the presented
 // weapon rig's bound native object material. With host-owned lighting the page's
 // materials carry no probe: the owner's lighting is sampled here instead.
 const weaponParentLighting=(trackId,weaponTagIndex,weaponSlot)=>{
  const objects=localWorld?.authoredPlayback?.objects;if(!objects?.entries)return null;
  for(const mode of ['third','first']){
   const rig=weaponMarkers.weaponRig(trackId,mode,weaponMarkerFrame,{weaponTagIndex,weaponSlot});let sh=null;
   rig?.root?.traverse(o=>{if(sh||!o.isMesh)return;for(const m of Array.isArray(o.material)?o.material:[o.material]){const u=objects.entries.get(m)?.uniforms;if(u?.objectProbeEnabled?.value){sh=u.objectSH.value;break;}}});
   if(sh)return sh;
  }
  const holder=actors.find(a=>a.track?.id===trackId&&a.sample?.position);
  return holder?objects.subjectLighting?.(actorLightingSubject(holder),{clock,seekEpoch:data.pipeline?.epoch??null})??null:null;
 };
 window.slicePreview.nativeFiringEffects=strictAnimation?nativeFiringScene?.hide()??null:nativeFiringScene?.update(clock,data.order??Infinity,{
  particleSegment,ownerFrame:particleOwnerFrame,
  markerWorld:window.slicePreview.weaponMarkerWorld,markerFrame:weaponMarkerFrame,
  markerInstances:(trackId,name,mode,frame,identity)=>weaponMarkers.weaponMarkerInstances(trackId,name,mode,frame,identity),
  vehicleGunMarkers,
  firstPersonTrackId:firstPersonEffectOwner,
  zoomLevel:data.nativeViewZoom?.level,
  parentLighting:weaponParentLighting
 })??null;
 // Weapon attachment effects follow the presented weapon markers; HaloPrototype.weaponAttachmentEffects=false turns them off.
 nativeAttachmentScene?.sync(nativeImpactScene,(window.HaloHost||window.parent).HALO_REPLAY);
 if(!tileReuse)window.slicePreview.nativeAttachmentEffects=strictAnimation||window.HaloPrototype?.weaponAttachmentEffects===false?nativeAttachmentScene?.hide()??null:nativeAttachmentScene?.update(clock,data.order??Infinity,{
  weapons:weaponMarkers.published(),markerInstances:(trackId,name,mode,identity)=>weaponMarkers.weaponMarkerInstances(trackId,name,mode,weaponMarkerFrame,identity),
  weaponInputs:data.weaponLightingInputs,powerHistory:data.weaponPowerHistory,weaponDefinitions:localWorld?.authoredPlayback?.objects?.queries?.objectsById,
  firstPersonTrackId:firstPersonEffectOwner,zoomLevel:data.nativeViewZoom?.level,parentLighting:weaponParentLighting
 })??null;
 // Biped attachment effects (12-02): living player bodies drawn with their armor model; the marker instances are those of
 // the body's selected region permutations. HaloPrototype.unitAttachmentEffects=false turns them off.
 unitAttachmentScene?.sync(nativeImpactScene,(window.HaloHost||window.parent).HALO_REPLAY);
 if(!tileReuse){
  const unitRig=trackId=>{const a=actors.find(x=>x.track?.id===trackId);return a&&detailed&&!a.bodyFallback&&a.rig.root.visible&&a.rig.armorSelected&&a.rig.armorBodyBase===spartanBodyBase?a.rig:null;};
  const unitInstances=(rig,name)=>{const cache=rig.armorMarkerInstances??=new Map();let list=cache.get(name);if(!list)cache.set(name,list=modelMarkerInstances(armorMeshSource,name,rig.armorSelected));return list;};
  window.slicePreview.unitAttachmentEffects=strictAnimation||window.HaloPrototype?.unitAttachmentEffects===false||!armorMeshSource?unitAttachmentScene?.hide()??null:unitAttachmentScene?.update(clock,data.order??Infinity,{
   units:actors.filter(a=>a.track&&unitRig(a.track.id)).map(a=>({trackId:a.track.id,lifetime:a.track.lifetime,path:armorMeshSource.tag,start:a.track.start?.[0],stop:a.dead?data.deaths?.[a.track.id]?.key?.[0]??a.track.end?.[0]??Math.floor(clock):null})),
   unitMarkerCount:(trackId,name)=>{const rig=unitRig(trackId);return rig?unitInstances(rig,name).length:0;},
   unitMarkerInstances:(trackId,name)=>{const rig=unitRig(trackId);if(!rig)return [];
        return unitInstances(rig,name).map(i=>{const bone=rig.bones[i.boneIndex];bone?.updateWorldMatrix(true,false);return bone?bone.matrixWorld.clone().multiply(new T.Matrix4().compose(new T.Vector3(...i.position),new T.Quaternion(...i.rotation).normalize(),new T.Vector3(1,1,1))):null;});},
   // Host tiles (multi-view): the other players' tiles look at the main view's player, so its effect exists and each view that
   // hides the body hides it (the host, particle header word 79). One view: the first-person owner has no body, no effect.
   ...(nativeOnlyMode()&&!tileDraw&&!!data.multiViewNative&&window.HaloPrototype?.nativeTiles!==false?{firstPersonTrackId:null,mainHiddenTrackId:firstPersonEffectOwner}:{firstPersonTrackId:firstPersonEffectOwner}),
   zoomLevel:data.nativeViewZoom?.level
  })??null;
 }
 // Dynamic lens flares (11-28, slice/dynamic-lens-flares.js): weapon 'lens' attachments (source 2) and effect 'lens' parts of
 // impact and firing effects (source 0), submitted to the main view's flare state (local-scene.js drawLensFlares).
 if(!tileReuse&&localWorld?.scene){const flareUnresolved=new Set();let entries=[];
  try{
   const dispatch=nativeImpactScene?.dispatch,lensDefinitions=dispatch===localWorld.scene.dynamicLensFlareDispatch?localWorld.scene.dynamicLensFlareTable:lensDefinitionTable(dispatch),transition=globalThis.HaloNativeFunctions?.transition;
   localWorld.scene.dynamicLensFlareDispatch=dispatch;replayOverlays?.setProjectileAttachments?.(dispatch?.projectileAttachments);localWorld.scene.dynamicLensFlareTable=lensDefinitions;
   if(dispatch&&!strictAnimation&&lensDefinitions.size&&transition){
    if(window.HaloPrototype?.weaponAttachmentEffects!==false)entries.push(...(nativeAttachmentScene?.lensSubmissions?.(clock,{weapons:weaponMarkers.published(),markerInstances:(trackId,name,mode,identity)=>weaponMarkers.weaponMarkerInstances(trackId,name,mode,weaponMarkerFrame,identity),
     weaponInputs:data.weaponLightingInputs,powerHistory:data.weaponPowerHistory,weaponDefinitions:localWorld?.authoredPlayback?.objects?.queries?.objectsById,firstPersonTrackId:firstPersonEffectOwner},flareUnresolved)||[]));
    entries.push(...effectLensSubmissions({scene:nativeImpactScene,clock,order:data.order??Infinity,place:(r,d,p)=>impactLensPlace(r,d,p,impactObjectNodeWorld),lensDefinitions,transition,prefix:'impact',unresolved:flareUnresolved}));
    if(nativeImpactScene.detonationLightRecords?.length)entries.push(...effectLensSubmissions({scene:{timeline:{records:nativeImpactScene.detonationLightRecords},definitions:nativeImpactScene.detonationLightDefinitions},clock,order:data.order??Infinity,place:impactLensPlace,lensDefinitions,transition,prefix:'detonation',unresolved:flareUnresolved}));
    entries.push(...effectLensSubmissions({scene:nativeFiringScene,clock,order:data.order??Infinity,place:firingLensPlace({markerWorld:window.slicePreview.weaponMarkerWorld,markerFrame:weaponMarkerFrame,firstPersonTrackId:firstPersonEffectOwner}),lensDefinitions,transition,prefix:'firing',unresolved:flareUnresolved}));
    if(window.HaloPrototype?.projectileLens!==false)entries.push(...(replayOverlays?.projectileLensSubmissions?.(lensDefinitions,clock,data.order??Infinity,flareUnresolved)||[]));
    entries.push(...(equipmentScene?.lensSubmissions?.(lensDefinitions,clock,transition,flareUnresolved)||[]));
    entries.push(...placedLensSubmissions({parts:localWorld.scene.scene?.effects?.placedEffectParts,clock,lensDefinitions,transition,absent:part=>localWorld.scene.effects?.absent?.(part)===true,unresolved:flareUnresolved}));
    entries.push(...placedAttachmentLensSubmissions({attachments:localWorld.scene.scene?.effects?.placedLensAttachments,clock,lensDefinitions,objects:localWorld?.authoredPlayback?.objects?.queries?.objectsById,absent:a=>localWorld.scene.effects?.absent?.(a)===true,unresolved:flareUnresolved}));
    if(nativeObjectResponseScene?.lensPlace)entries.push(...effectLensSubmissions({scene:nativeObjectResponseScene,clock,order:data.order??Infinity,place:(r,d,p)=>nativeObjectResponseScene.lensPlace(r,d,p),lensDefinitions,transition,prefix:'response',unresolved:flareUnresolved}));
   }
  }catch(error){flareUnresolved.add('dynamic-lens-flares: '+error.message);entries=[];}
  localWorld.scene.dynamicLensFlares={definitions:nativeImpactScene?.dispatch?.weaponLensFlares??null,entries,firstPersonOwner:firstPersonEffectOwner??null,zoomed:Number.isInteger(data.nativeViewZoom?.level)&&data.nativeViewZoom.level!==-1,unresolved:[...flareUnresolved]};
 }
 drawPhase?.mark('setup-firing-effects');
 // Object hits use the presented third-person rigs; capsules and hidden rigs are not posed nodes.
 const nativeShots=replayOverlays?.nativeShots,posedRigs=new Set();
 const hitReplay=(window.HaloHost||window.parent).HALO_REPLAY;
 nativeObjectHitScene?.sync(nativeImpactScene,hitReplay,bipedCollision,nativeShots?.data,nativeShots?.weaponTags,replayOverlays?.recorderShots??null,replayOverlays?.localProjectiles??null);
 // The struck object outlives the hit: a round that kills ends the unit's living track on the same tick and the
 // body goes on as the corpse track of the same datum (measured in app, Guardian FDB647AF tick 21538: living
 // track 158 ended at [21538,265000], the actor already held corpse track 164, and every killing round stayed
 // unresolved). The effect is attached to object + node (0x1803893F4), so it follows that object's rig.
 const hitActor=trackId=>{
  const a=actors.find(x=>x.track?.id===trackId);if(a)return a;
  if(objectHitTracks?.replay!==hitReplay)objectHitTracks={replay:hitReplay,byId:new Map((hitReplay?.tracks||[]).map(t=>[t.id,t]))};
  const living=objectHitTracks.byId.get(trackId);if(!living?.end)return null;
  return actors.find(x=>x.track&&x.dead&&x.track.datum===living.datum&&x.track.start?.[0]===living.end[0]&&x.track.start[1]===living.end[1])??null;
 };
 if(!tileReuse)window.slicePreview.nativeObjectHitEffects=strictAnimation?nativeObjectHitScene?.hide()??null:nativeObjectHitScene?.update(clock,data.order??Infinity,{particleSegment,
  characterKind:(trackId,key)=>{const a=hitActor(trackId);return !a?null:a.track.id!==trackId?a.rigVariant:recordedAppearance(a.track,key[0],key[1])?.model===1?'elite':'spartan';},
  // A body this view alone hides (the viewed player's own body in first person: presentedVisible, the rule viewHiddenRoots uses)
  // is still posed and still takes its hit effects: MCC attaches the impact effect to the viewed unit too (Heretic 5264 / 5268).
  nodeWorld:(trackId,name,kind)=>{const a=hitActor(trackId);if(!a||a.rigVariant!==kind||!detailed||a.bodyFallback||!(a.rig.root.visible||a.presentedVisible===true&&actorRoot(a)===a.rig.root))return null;
   const bone=a.rig.byName[name];if(!bone)return null;if(!posedRigs.has(a)){a.rig.root.updateMatrixWorld(true);posedRigs.add(a);}return bone.matrixWorld.elements;},
  // A life's shield rows start with its first change, so its first hit has no earlier row: the shield is still
  // what the life started with, full (the rule damage-response.js uses; in app, Guardian FDB647AF tick 1077 was
  // refused as shield-vitality-unknown for exactly that reason).
  shieldVitality:(track,key)=>{let value=null;for(const row of track.vitality||[]){if(row.inherited||!row.shield)continue;if(row.key[0]>key[0]||row.key[0]===key[0]&&row.key[1]>key[1])break;value=row.shield.value;}return value??1;},
  clipRay:nativeShots?.clipRay?(o,d,m)=>nativeShots.clipRay(new T.Vector3(...o),new T.Vector3(...d),m):null,
  // Tiles share these systems and view the same body from outside: only the single view takes the foreground route.
  ownBodyFirstPersonTrackId:nativeOnlyMode()&&!tileDraw&&!!data.multiViewNative&&window.HaloPrototype?.nativeTiles!==false?null:firstPersonEffectOwner
 })??null;
 // Footstep effects at the presented rigs' contact point markers (0x37F3D8).
 nativeFootstepScene?.sync(nativeImpactScene,(window.HaloHost||window.parent).HALO_REPLAY,{collision:livingCollision(),eliteBundle:eliteReferencePose,airborneState:bodyAirborne,deferred:window.HaloPrototype?.deferredFootsteps!==false,hold:!footstepBuildReleased});
 if(!tileReuse)window.slicePreview.nativeFootstepEffects=strictAnimation?nativeFootstepScene?.hide()??null:nativeFootstepScene?.update(clock,data.order??Infinity,{particleSegment,
  markerWorld:(trackId,name)=>{const a=actors.find(x=>x.track?.id===trackId);if(!a||!detailed||a.bodyFallback||!a.rig.root.visible||!marker(a.rig,name))return null;
   if(!posedRigs.has(a)){a.rig.root.updateMatrixWorld(true);posedRigs.add(a);}return markerWorld(a.rig,name).toArray();}
 })??null;
 // Particles whose collision work did not fit this picture (after a seek) appear in the next ones: a paused view asks for them.
 if(pendingParticleCollisions()&&!particleCatchUp)particleCatchUp=setTimeout(()=>{particleCatchUp=0;worldTick.invalidate('particle-collisions');(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready'));},30);
 // Keep the existing fallback only where no native sprite covers the same shot.
 drawPhase?.mark('setup-object-hit-effects');
 for(const shot of window.slicePreview.nativeFiringEffects?.coveredShots??[]){const actor=actors.find(a=>a.track?.id===shot.trackId);
  if(actor&&Math.abs((clock-shot.key[0])/60-fireAge(actor.track,clock))<1e-9)actor.flash.visible=false;
 }

 const nativeCamera=data.orbitCamera||renderedCamera(camera);
 const handRigs=strictAnimation?{}:Object.fromEntries(actors.filter(a=>a.track&&!a.dead&&(actorRoot(a).visible||a===focus&&fp.root.visible&&!inspection)).map(a=>[a.track.id,a===focus&&fp.root.visible?fp:detailed&&!a.bodyFallback?a.rig:a.capsule]));
  const firstPersonLifetime=view==='first'&&!carriedTurret&&!death&&!data.orbitCamera&&!data.followCamera?focus.track.lifetime:null;
  let firstPersonMuzzle=null;
  const muzzleMarker=marker(fpGun,'muzzle_flash')?'muzzle_flash':marker(fpGun,'primary_trigger')?'primary_trigger':null;
  if(firstPersonLifetime&&muzzleMarker){fpGun.root.updateMatrixWorld(true);firstPersonMuzzle=markerWorld(fpGun,muzzleMarker).toArray();}
  // A carrier's weapon rig already draws the flag, bomb or ball it holds; the
  // objective overlay then adds only the flag's cloth, on that rig.
  const heldObjectives={};
  if(detailed&&!strictAnimation)for(const a of actors){
   if(!a.track||a.dead)continue;const kind=HELD_OBJECTIVE_KINDS[data.actorWeapons?.[a.track.id]?.id];if(!kind)continue;
   if(a===focus&&fp.root.visible&&!inspection)heldObjectives[a.track.datum]={kind,matrix:null};
   else if(a.gun?.root.visible&&a.rig.root.visible&&!a.bodyFallback){a.gun.root.updateWorldMatrix(true,false);heldObjectives[a.track.datum]={kind,matrix:a.gun.root.matrixWorld};}
  }
  // A tile's first-person capture returns before the world: the replay overlays (shots, effects, objectives; 2.5 ms a turn) are not drawn.
  // Effects-move payoff TEST (12-11, HaloPrototype.testSkipOverlays=true): the replay overlays are not updated (a frozen effect state).
  const overlayState=tileDraw&&tileFpCapture||window.HaloPrototype?.testSkipOverlays===true?null:replayOverlays?.update({...data,heldObjectives,animationFidelityMode:animationFidelityMode(),firstPersonLifetime,firstPersonMuzzle,overlays:{...data.overlays,environment:environmentState}},nativeCamera,focus.track.id,handRigs,camera);
 drawPhase?.mark('setup-replay-overlays');
 window.slicePreview.shieldCollapse=shieldCollapse.update(strictAnimation?[]:actors,data.shieldInputs,clock,data.order??Infinity,data.rate?.value??60,
  actor=>detailed&&actor.rig.root.visible&&marker(actor.rig,'body')?markerWorld(actor.rig,'body').toArray():null,
  actor=>actor===focus&&view==='first'&&!inspection&&window.slicePreview.followingCamera?.status!=='native',
  actor=>!!shieldBreakBlastCache.list&&shieldBreakBlastCache.species?.[actor.rigVariant]?.excludeParts?.includes('particles')===false&&window.HaloPrototype?.shieldBreakEffects!==false&&window.HaloPrototype?.animationEffects!==false);
 for(const actor of actors){
  const input=shieldInputForActor(actor.track&&data.shieldInputs?.[actor.track.id],actor.track,clock,data.order??Infinity,actor.dead?null:data.equipment);
  actor.rig.root.userData.nativeShieldVitality=!actor.dead&&Number.isFinite(input?.shieldVitality)?input.shieldVitality:null;
  actor.shield?.update(actor.rig.root.visible&&!actor.dead?input:null);
  actor.camo?.update(detailed&&!actor.dead?data.coatingInputs?.[actor.track?.id]?.camo:null,actor.track,clock,data.order??Infinity,actor.dead?null:data.equipment);
  actor.capsuleShield?.update(actor.capsule.root.visible&&!actor.dead?input:null);
  actor.capsuleCamo?.update(!detailed&&!actor.dead?data.coatingInputs?.[actor.track?.id]?.camo:null,actor.track,clock,data.order??Infinity,actor.dead?null:data.equipment);
 }
 // Suppress submission only, after pose, marker, attachment and physics work.
 // Native view controls are separate from accepted camera/CHUD zoom state.
 drawPhase?.mark('setup-actor-shields');
 for(const bundle of firstPersonBundles()){
  const track=!death&&!inspection?focus.track:null;
  bundle.camoArms?.update(null,track,clock,data.order??Infinity,data.equipment);
  bundle.camoWeapon?.update(null,track,clock,data.order??Infinity,data.equipment);
  bundle.camoWeaponLeft?.update(null,track,clock,data.order??Infinity,data.equipment);
 }
 window.slicePreview.camo=camoPass?.state??[];drawPhase?.mark('setup-fp-camo');
 const viewZoom=data.nativeViewZoom;
 const zoomRenderSuppressed=view==='first'&&!death&&!data.followCamera&&!inspection&&['recorded-view-control','review-control'].includes(viewZoom?.provenance)&&nativeZoomSuppressesFirstPersonPass(viewZoom.level);
 if(fpVisibilityWhy)fpVisibilityWhy.zoom=zoomRenderSuppressed;
 if(zoomRenderSuppressed){fp.root.visible=false;fpGun.root.visible=false;focus.flash.visible=false;if(fpLeftGun)fpLeftGun.root.visible=false;}
 const focusShieldInput=shieldInputForActor(data.shieldInputs?.[focus.track.id],focus.track,clock,data.order??Infinity);
 const firstPersonShieldView=fp.root.visible&&!focus.dead&&!inspection&&!data.followCamera&&!data.orbitCamera;
 fp.armorShield?.update(firstPersonShieldView?focusShieldInput:null);drawPhase?.mark('setup-fp-shield');
 // Representation first-person body on the focus unit's posed nodes: the last native FP list entry (unsquished).
 const fpBody=firstPersonBody.update({scene,mapHash:window.HALO_MAP.sourceMapHash,rig:focus.rig,species:recordedAppearance(focus.track,clock,data.order??Infinity)?.model,
  regions:resolveRecordedAppearance(focus.track,clock,data.order??Infinity,armorCustomization).regions,airborne:!!focus.airborne,cameraForward:camera.getWorldDirection(v()),offset:firstPersonBodyOffset(focus,clock),
  visible:detailed&&!strictAnimation&&!!nativeForeground&&fp.root.visible&&!focus.dead&&!focus.bodyFallback&&!death&&!inspection&&!data.followCamera&&!data.orbitCamera});
 drawPhase?.mark('setup-fp-body');
 if(fpBody.rig){updateArmor(fpBody.rig,focus.track,clock,data.order??Infinity);if(camoPass&&!fpBody.rig.armorCamo)fpBody.rig.armorCamo=camoPass.attach(fpBody.rig);fpBody.rig.armorCamo?.update(null,focus.track,clock,data.order??Infinity,data.equipment);}
 window.slicePreview.firstPersonBody=firstPersonBody.state;
 window.slicePreview.zoomRenderState={suppressed:zoomRenderSuppressed,level:viewZoom?.level??null,provenance:viewZoom?.provenance??null};
 drawPhase?.mark('setup-shields-camo');
 window.slicePreview.localSceneTimings=localWorld?.loadTimings??null;
 if(!tileReuse)window.slicePreview.machines=updateNativeMachines(localWorld?.scene??null,data.nativeDevices);
 if(!tileReuse)window.slicePreview.scenarioObjectProbes=updateScenarioObjectProbes(localWorld?.scene??null,localWorld?.authoredPlayback?.objects??null,data.nativeDevices?.assets??null);
 drawPhase?.mark('setup-machines');
 foregroundPass.configure({scene,worldCamera:camera,worldProjection:nativeWorld,nativeModels:{hands:fp.root,weapons:fpLeftGun?.root.visible?[fpGun.root,fpLeftGun.root]:[fpGun.root],body:fpBody.body??H3EK_FIRST_PERSON_BODY_GATES[recordedAppearance(focus.track,clock,data.order??Infinity)?.model===1?'mp_elite':'mp_masterchief']},effects:[focus.flash],enabled:!!nativeForeground&&fp.root.visible});
 window.slicePreview.frameCamera=frameIdentityCamera({camera,cameraMode:data.orbitCamera?'orbit':data.followCamera?'follow':death?'death':carriedCamera?'carried':view==='first'?(seated?'mounted':'first'):view,focusObjectId:focus.track.datum??null,world:nativeWorld,foreground:nativeForeground,foregroundCamera:foregroundPass.enabled?foregroundPass.camera:null,foregroundRendered:foregroundPass.enabled,viewport:{width:renderWidth,height:renderHeight}});
 const mapEnvironment=replayOverlays?.environment.models?.ready?environmentState:{replaced:environmentState?.removed||[]};
 for(const a of actors){if(!a.track||!a.sample?.position)continue;const subject=actorLightingSubject(a);registerLightingSubject(a.rig.root).userData.lightingSubject=subject;registerLightingSubject(a.gun.root).userData.lightingSubject=subject;
  // Each slot supplies its own native heat/charge inputs and function definition;
  // the inherited lighting subject still selects the owner's spatial probe.
   const state=data.actorWeapons?.[a.track.id],inputs=data.weaponLightingInputs?.[a.track.id],weaponDefinitions=localWorld?.authoredPlayback?.objects?.queries?.objectsById;
   // Item/power imports (turned_on, turning_on, stowed ...) need the weapon's TurnOnTime.
   const importsFor=slot=>weaponLightingImports(inputs?.[slot],{definition:weaponDefinitions?.get(inputs?.[slot]?.weaponTagIndex)?.data,tick:clock});
   const heatImports=importsFor(state?.weaponSlot),leftImports=importsFor(state?.nativeSecondary);a.gun.root.userData.nativeObjectImports=heatImports;
   a.gun.root.userData.nativeFunctionTagIndex=state?.weaponTagIndex;
   if(a.leftGun)a.leftGun.root.userData.nativeFunctionTagIndex=state?.secondaryWeaponTagIndex;
   if(a===focus){fpGun.root.userData.nativeFunctionTagIndex=state?.weaponTagIndex;if(fpLeftGun)fpLeftGun.root.userData.nativeFunctionTagIndex=state?.secondaryWeaponTagIndex;}
   if(a.leftGun?.root.visible){registerLightingSubject(a.leftGun.root).userData.lightingSubject=subject;a.leftGun.root.userData.nativeObjectImports=leftImports;}
  if(a===focus&&view==='first'&&!tileDraw&&nativeOnlyMode()&&hostLightingActive())updateNativeLightingHistory(a,data.pipeline?.epoch??null,clock,{...data.samplingOptions,order:data.order??Infinity});
  if(a===focus){registerLightingSubject(fp.root).userData.lightingSubject=subject;fp.root.userData.nativeShieldVitality=a.rig.root.userData.nativeShieldVitality;registerLightingSubject(fpGun.root).userData.lightingSubject=subject;fpGun.root.userData.nativeObjectImports=heatImports;if(fpLeftGun?.root.visible){registerLightingSubject(fpLeftGun.root).userData.lightingSubject=subject;fpLeftGun.root.userData.nativeObjectImports=leftImports;}if(fpBody.root){registerLightingSubject(fpBody.root).userData.lightingSubject=subject;fpBody.root.userData.nativeShieldVitality=a.rig.root.userData.nativeShieldVitality;}}}
 const effectTime=data.effectTime??clock/60,viewKey=JSON.stringify([focus.track.id,focus.track.lifetime,view,!!data.orbitCamera,!!data.followCamera,!!data.followCamera?.freecam,death]);
 const resolveFrameToken=localWorld?lazyExposureFrameToken(data,{clock,viewKey,controls:{clip:$('clip').value,time,zoomRenderSuppressed},poseSources:actors.filter(a=>a.track&&a.sample?.position).map(a=>[a.track.id,a.track.lifetime,a.nativePoseStatus,a.nativeCaptured,a.ragdollKey,a.ragdoll?.tick,a.rig.armorColor]),assetStates:{equipment:equipmentState?.status,lights:equipmentState?.lights,environment:replayOverlays?.environment.ready,groundWeapons:replayOverlays?.groundWeapons.ready,vehicles:replayOverlays?.vehicles.ready,objectives:replayOverlays?.objectives.ready}}):null;
 // v10: removed duplicate weaponViewfinder.capture() and particleDepth?.capture() from beforeProvisional — these were running during exposure observation AND during draw, doubling the auxiliary render pass cost per frame. The captures now only happen inside withWorldTransformTransaction() at line ~662.
  // GPU simple dynamic lights (slice/native-dynamic-lights.js): the weapons presented this frame and
  // the recorded shots. On by default; HaloPrototype.dynamicLights=false turns them off.
   const dynamicLights=window.HaloPrototype?.dynamicLights!==false?{firstPersonTrackId:firstPersonEffectOwner,weapons:weaponMarkers.published(),markerWorld:(trackId,marker,mode,identity)=>weaponMarkers.weaponMarkerWorld(trackId,marker,mode,weaponMarkerFrame,identity),shots:replayOverlays?.shotInputs??(window.HaloHost||window.parent).HALO_REPLAY?.shots,tracks:(window.HaloHost||window.parent).HALO_REPLAY?.tracks,weaponInputs:data.weaponLightingInputs,order:data.order??Infinity,
    // Effect-part lights of object responses and the deployed equipment's attachment lights (equipment-scene.js lightCandidates).
    effectLights:strictAnimation?null:(lights,at,order)=>{const sets=[nativeObjectResponseScene?.lightCandidates(lights,at,order),equipmentScene?.lightCandidates(lights,at),window.HaloPrototype?.environmentLights===false?null:replayOverlays?.environment?.lightCandidates?.(lights,localWorld?.authoredPlayback?.objects?.queries?.objectsById,data.overlays?.environment,at),nativeImpactScene?.animationEffectLights?.(lights,at,order),nativeImpactScene?.detonationEffectLights?.(lights,at,order),window.HaloPrototype?.projectileLights===false?null:replayOverlays?.projectileLightCandidates?.(lights,at,order)].filter(Boolean);if(sets.length<2)return sets[0];
     return {candidates:sets.flatMap(s=>s.candidates||[]),unresolved:new Set(sets.flatMap(s=>[...(s.unresolved||[])])),cpu:sets.reduce((n,s)=>n+(s.cpu||0),0)};}}:null;
   nativeViewDynamicInputs=dynamicLights?{weapons:dynamicLights.weapons?.length??0,shots:dynamicLights.shots?.length??0,tracks:dynamicLights.tracks?.length??0,weaponInputs:!!dynamicLights.weaponInputs,effectLights:!!dynamicLights.effectLights}:null;
  // viewHiddenRoots: bodies the posed world shows that this view alone hides (its own third-person body in first
  // person). mapReplayTick: the map pass replays its cached plan whenever the grid is up.
 const viewHiddenRoots=actors.filter(a=>a.track&&a.presentedVisible===true&&actorRoot(a).visible===false).map(actorRoot);
  // Native tile views (the host draws every tile from this presentation's draw list): the list is built unculled, so a tile sees
  // the players, vehicles and objects outside the main camera's frustum (11-25: a tile showed no mongoose or rider off the main view).
  const tileCache=!tileDraw&&nativeOnlyMode()&&!!data.multiViewNative&&window.HaloPrototype?.nativeTiles!==false?{unculled:true}:null;
 nativeViewOnly=nativeOnlyMode()&&!tileDraw;
 // Native tiles (multi-view drawn by the host, 11-22): the capture tags each draw with its actor and view flags; the roots this
 // view hides (the owner's own body) are made visible for the capture so their draws reach the packet flagged hiddenMain (the host
 // skips them in the main view and draws them in the tiles), and hidden again after the draw.
 const nativeTileViews=nativeViewOnly&&!!data.multiViewNative&&window.HaloPrototype?.nativeTiles!==false;let nativeTileShown=null;
 if(nativeViewObjects&&nativeViewOnly){nativeViewObjects.actorRoots=new Map(actors.filter(a=>a.track).map(a=>[actorRoot(a),a.track.id]));nativeViewObjects.heatActors=new Set(actors.filter(a=>a.track&&!a.dead).map(a=>a.track.id));nativeViewObjects.firstPersonRoots=new Set([fp?.root,fpGun?.root,fpLeftGun?.root,fpBody?.root].filter(Boolean));nativeViewObjects.viewHiddenRoots=new Set(viewHiddenRoots);}
 if(nativeViewOnly)nativeViewBodyDiag={focus:focus?.track?.id??null,focusVisible:focus?actorRoot(focus).visible:null,focusPresented:focus?.presentedVisible??null,hiddenRoots:viewHiddenRoots.length,tileViews:nativeTileViews,bodies:actors.filter(a=>a.track).map(a=>[a.track.id,actorRoot(a).visible?1:0,a.presentedVisible?1:0,a.sample?.position?Math.round(Math.hypot(a.sample.position[0]-camera.position.x,a.sample.position[1]-camera.position.y,a.sample.position[2]-camera.position.z)*100)/100:null,a.track.playerId??null,a.dead?1:0])};
 // Native-only (11-24): the view-hidden roots (the followed unit's own body) are always recorded, flagged hiddenMain: the main view
 // skips them, the tiles draw them, and the host's shadow pass casts the unit's own shadow from them (2A0504).
 if(nativeViewOnly){nativeTileShown=viewHiddenRoots.filter(r=>r.visible===false);for(const r of nativeTileShown)r.visible=true;}
 // A tile's first-person capture (multi-view arms): the rigs are posed; record them for the host and skip the world draw.
 // A HUD-only tile turn (host-posed arms: no per-tick FP capture) records the tile player's CHUD for the host and stops there.
 if(tileDraw&&tileFpCapture){if(!tileHudOnly)nativeViewFpFrame(focus);nativeViewTileHudFrame(focus);if(drawPhase)tileDrawPhases=drawPhase.finish();return;}
 const nativeHostLighting=nativeViewOnly&&hostLightingActive();if(nativeViewOnly){nativeViewSeekEpoch=data.pipeline?.epoch??null;nativeViewOrderedRoots=hostLightingRequested()?orderedLightingRoots(scene):null;}
 let nativeViewDelta=false;
 if(nativeViewOnly&&nativeViewObjects&&nativeViewObjects.drawCount>0&&!nativeViewObjects.open&&window.HaloPrototype?.nativeViewDelta===true){
  const shape=nativeSceneShape(fpLeftGun,fpBody),every=Number(window.HaloPrototype?.nativeFullEvery)||4;nativeViewTicks++;
  // data.shots / events / throwReleases are 180-tick windows: only an entry at this tick means a new effect mesh.
  const fresh=list=>Array.isArray(list)&&list.some(e=>Math.abs((e?.clock??-1e9)-clock)<=1);
  nativeViewDeltaWhy=shape!==nativeViewShape?'shape':nativeViewTicks>=every?'full':(fresh(data.shots)||fresh(data.throwReleases)||fresh(data.events))?'events':null;
  nativeViewDelta=nativeViewDeltaWhy===null;
  nativeViewShape=shape;if(!nativeViewDelta)nativeViewTicks=0;
 }else{nativeViewShape=null;nativeViewTicks=0;nativeViewDeltaWhy='off';}
 window.slicePreview.nativeViewDelta={delta:nativeViewDelta,why:nativeViewDeltaWhy,ticks:nativeViewTicks,last:nativeViewObjects?.lastDelta??null,deltas:nativeViewObjects?.stats?.deltas??0,records:nativeViewObjects?.stats?.records??0};
 if(nativeViewOnly){const post=localWorld?.authoredPlayback?.post;if(post&&post.hostMeter!==nativeViewMeterPoll)post.hostMeter=nativeViewMeterPoll;}
 const worldFrame={nativeOnly:nativeViewOnly,hostLighting:nativeHostLighting,nativeMeter:nativeViewOnly?nativeViewMeterRequest:null,exposurePastViews:view==='first'&&!death&&!inspection&&!data.orbitCamera&&!data.followCamera&&nativeViewOnly?ticks=>exposurePastViews(ticks,focus):null,meterExposureViews,nativeDelta:nativeViewDelta,nativeDeltaCapture:nativeViewDelta?()=>{updateVisibleWorldMatrices(scene,localWorld?.authoredPlayback?.world?.updated??visibleWorldUpdated);return nativeViewObjects.delta();}:null,scene,viewHiddenRoots,tileCache,mapReplayTick:data.multiView===true||tileDraw,worldCamera:camera,clock,viewKey,exposureHistoryKey:JSON.stringify([focus.track.playerId??focus.track.id,!!data.orbitCamera,!!data.followCamera,!!data.followCamera?.freecam]),adoptSceneDepth:frame=>frame.nativeOnly?null:particleDepth?.capture({gl:frame.gl,framebuffer:frame.buffers.ldr.framebuffer,width:frame.buffers.ldr.width,height:frame.buffers.ldr.height}),cullLighting:!data.orbitCamera&&(data.multiView!==true||window.HaloPrototype?.multiViewCullLighting===true),sharedLighting:tileReuse,seekEpoch:data.pipeline?.epoch??null,exposureHold:tileDraw,camoPass,foregroundPass,dynamicLights,areaScreenEffects:[equipmentState,window.slicePreview.nativeImpactEffects,window.slicePreview.nativeFiringEffects,window.slicePreview.shieldCollapse,window.slicePreview.objectScreenEffects].flatMap(s=>s?.screenEffects||[]),
  // 0x18028CDC0 inputs: the first-person view's owner (as for firing particles) and the
  // scenario global screen effect (scenario +0x670, extractor effects.globalScreenEffect).
  areaScreenView:{firstPersonTrackId:(view==='first'&&!death&&!inspection&&!data.orbitCamera&&!data.followCamera&&fp.root.visible)?focus.track.id:null,globalScreenEffect:localWorld?.scene?.scene?.effects?.globalScreenEffect??null},drawPhaseTimings:drawPhase,get frameToken(){return resolveFrameToken?.()??null;},beforeProvisional:()=>{
  const previous=mapMesh.visible;mapMesh.visible=false;return ()=>{mapMesh.visible=previous;};
 }};
 drawPhase?.mark('frame-setup');
 // A tile draws with the presented view's committed exposure and leaves its state untouched.
 if(!tileDraw)localWorld?.observeExposureTarget(nativeCamera,effectTime,mapEnvironment,worldFrame);
 drawPhase?.mark('exposure-observation');
 // A tile of the presented tick draws the presented world plus its own first-person weapon: the readiness walk
 // over every visible object (about 1 ms) is owed once per weapon profile per scene, not per tile draw.
 const tileGateKey=tileReuse&&localWorld?.scene?String(data.weaponProfile?.id??'')+(fpLeftGun?.root.visible?'+left':''):null;
 if(tileGateKeys.scene!==localWorld?.scene){tileGateKeys.scene=localWorld?.scene??null;tileGateKeys.keys.clear();}
 // Part 2 (12-11, guarded): in native-only mode the readiness gate (three's programs for the visible materials; three draws nothing here)
 // is skipped while nothing it depends on changed since it last passed for this scene: the world pass's readiness and release revisions
 // (register bumps one for every new material, including those the binding guard binds), and at least every GATE_FULL_EVERY draws.
 // HaloPrototype.nativeSkipGate=false runs it every draw.
 const gateWorld=localWorld?.authoredPlayback?.world??null;
 const gateSkip=nativeViewOnly&&window.HaloPrototype?.nativeSkipGate!==false&&!!localWorld&&gatePassed.scene===localWorld.scene&&!!gateWorld&&gatePassed.world===gateWorld&&gatePassed.readiness===(gateWorld.readinessRevision||0)&&gatePassed.release===(gateWorld.releaseRevision||0)&&!gateWorld.bindingsDirty&&++gatePassed.skips<GATE_FULL_EVERY;
 if(gateSkip)gatePassed.skipped++;
 if(localWorld&&!gateSkip&&!(tileGateKey&&tileGateKeys.keys.has(tileGateKey))&&!localWorld.ensureInitialPrepared(scene,camera,{nativeProjection:!!nativeCamera.nativeViewProjection})){
   drawPhase?.mark('scene-materials-gate');
   if(drawPhase)window.slicePreview.pendingDrawPhaseTimings={...drawPhase.finish(),pending:'scene-materials'};
  window.slicePreview.pending={clock,reason:'scene-materials'};
  window.slicePreview.initialPreparation=localWorld.initialPreparation?{state:localWorld.initialPreparation.state,generation:localWorld.initialPreparation.generation,timings:localWorld.initialPreparation.timings}:null;
  return;
 }
  drawPhase?.mark('scene-materials-gate');
 if(nativeViewOnly&&!gateSkip){const w=localWorld?.authoredPlayback?.world??null;gatePassed.scene=localWorld?.scene??null;gatePassed.world=w;gatePassed.readiness=w?.readinessRevision||0;gatePassed.release=w?.releaseRevision||0;gatePassed.skips=0;gatePassed.full++;}
 if(tileGateKey)tileGateKeys.keys.add(tileGateKey);
 window.slicePreview.initialPreparation=localWorld?.initialPreparation?{state:localWorld.initialPreparation.state,generation:localWorld.initialPreparation.generation,timings:localWorld.initialPreparation.timings}:null;
 window.slicePreview.exposureStatus=localWorld?.authoredPlayback?.status??null;
 const effectsReady=effectPreparation.ensure(localWorld,equipmentScene,scene,camera);
  drawPhase?.mark('effect-resources-gate');
 window.slicePreview.effectPreparation=effectPreparation.snapshot();
  if(!effectsReady){if(drawPhase)window.slicePreview.pendingDrawPhaseTimings={...drawPhase.finish(),pending:'effect-resources'};window.slicePreview.pending={clock,reason:'effect-resources'};return;}
 // A rehearsal (frame-boot.js, 12-17: the first-person view's resources made ahead in idle time) ends here: its materials and
 // effect resources are ready, and it must not seed an exposure, reach the host or replace the picture on screen.
 if(!tileDraw&&(window.HaloHost||window.parent).HaloFrameRehearsal===true){window.slicePreview.pending={clock,reason:'rehearsal'};return;}
 if(!tileDraw&&localWorld&&!localWorld.ensureExposurePrepared(nativeCamera,effectTime,mapEnvironment,worldFrame)){
   drawPhase?.mark('scene-exposure-gate');
   if(drawPhase)window.slicePreview.pendingDrawPhaseTimings={...drawPhase.finish(),pending:'scene-exposure'};
  window.slicePreview.pending={clock,reason:'scene-exposure'};return;
 }
 if(!footstepBuildReleased){footstepBuildReleased=true;nativeFootstepScene?.sync(nativeImpactScene,(window.HaloHost||window.parent).HALO_REPLAY,{collision:livingCollision(),eliteBundle:eliteReferencePose,airborneState:bodyAirborne,deferred:window.HaloPrototype?.deferredFootsteps!==false,hold:false});}
  drawPhase?.mark('scene-exposure-gate');
 // Keep the last completed framebuffer intact while source shaders prepare.
 renderer.resetState();renderer.autoClear=false;if(!nativeViewOnly)renderer.clear();
  drawPhase?.mark('target-clear');
 const nameBoundsCurrent=scene.matrixWorldAutoUpdate;
 withWorldTransformTransaction(scene,()=>{
  drawPhase?.mark('transform-entry');
 drawCallPhase='viewfinder';
 window.slicePreview.viewfinder=nativeViewOnly?{captured:false,reason:'native-only'}:weaponViewfinder.capture({rig:fpGun,hiddenRoots:[fp.root,fpGun.root,focus.flash,...(fpBody.root?[fpBody.root]:[])],heatRoots:actors.filter(a=>a.track&&!a.dead).map(actorRoot)});
  drawPhase?.mark('viewfinder-capture');
 drawCallPhase='particle-depth';
 // An authored world hands the particles its own opaque depth inside the draw
 // (worldFrame.adoptSceneDepth); only the stand-in map is captured here.
 const standInDepth=!localWorld?.scene;
 if(standInDepth&&!nativeViewOnly)foregroundPass.withWorld(()=>particleDepth?.capture());
  drawPhase?.mark('particle-depth-capture');
   const previousMapVisible=mapMesh.visible;mapMesh.visible=false;
 drawCallPhase='world';
 // Native 3D view: the object exporter takes the first world opaque build of THIS draw (not a readiness or warm-up render
 // before it, nor the camouflage pass's second submission after it).
 if(nativeViewObjects&&!tileDraw&&!nativeViewDelta)nativeViewObjects.armed=true;
 const authoredDraw=localWorld?.draw(nativeCamera,effectTime,mapEnvironment,worldFrame);
 if(nativeViewObjects&&!tileDraw)nativeViewObjects.close();
 if(nativeTileShown)for(const r of nativeTileShown)r.visible=false;
 if(!authoredDraw){mapMesh.visible=previousMapVisible;if(!standInDepth)foregroundPass.withWorld(()=>particleDepth?.capture());foregroundPass.render(scene,camera,passCamera=>renderVisibleWorld(renderer,scene,passCamera,visibleWorldUpdated));}
  drawPhase?.mark('world-draw');
 },renderer);
 drawCallPhase='post-world';finishDrawCallAttribution();
  drawPhase?.mark('transform-exit');
 // In-pipeline CHUD (slice/chud-pass.js): CHUD, UI screen, then screen flash over the final composite.
 if(nativeViewOnly&&!nativeViewAwaitsMap())nativeViewHudFrame((window.MCCDesktop??window.HaloHost?.MCCDesktop)?.native);else hud.compose(renderer);
 drawPhase?.mark('hud-compose');
 // A tile draw ends here: the caller copies its picture and drawTile restores the presented view's
 // published state, so the presentation state below (labels, navpoints, diagnostics) is not built for it.
 if(drawPhase?.gpu)gpuTimer.end(drawPhase.gpu);
 if(tileDraw){if(drawPhase)tileDrawPhases=drawPhase.finish();return;}
 // drawPhaseTimings: post-draw-state split into globalThis.__h3PostParts {part: [n, ms, max]} (11-28).
 const pdOn=window.HaloPrototype?.drawPhaseTimings===true;let pdT=pdOn?performance.now():0;const leAcc=pdOn?{}:null,le=(k,t0)=>{if(leAcc)leAcc[k]=(leAcc[k]||0)+performance.now()-t0;},leT=()=>pdOn?performance.now():0;const pd=k=>{if(!pdOn)return;const now=performance.now(),ms=now-pdT,p=globalThis.__h3PostParts??(globalThis.__h3PostParts={}),e=p[k]??(p[k]=[0,0,0]);e[0]++;e[1]+=ms;if(ms>e[2])e[2]=ms;pdT=now;};
 window.slicePreview.characterWork={transforms:transformTransactionStats};
 window.slicePreview.frameIdentity=presentedFrameIdentity({cameraRecord:window.slicePreview.frameCamera,identity:data.nativePoseIdentity,clock,order:data.order,frameId:data.frameTraceId,graphicsSettings:{playerModels:detailed,inspection:!!inspection,worldDepth:'viewer',projection:'native-foreground-multiplier',particleBatches:window.HaloPrototype?.particleBatches!==false},foregroundState:foregroundPass.state});
 if(carriedCamera){const gun=focus.gun;window.slicePreview.supportAttachment={tag:gun.data.tag,origin:world(gun.root).toArray(),hand:markerWorld(focus.rig,'right_hand').toArray(),muzzle:markerWorld(gun,'primary_trigger').toArray()};}
 pd('identity');
 window.slicePreview.dualWield={firstPerson:window.slicePreview.firstPersonDual??null,thirdPerson:actors.filter(a=>a.track&&a.leftGun?.root.visible).map(a=>({trackId:a.track.id,leftGun:a.leftGun.data.tag,pose:(a.library||animationLibrary).dualPoses?.get(a.track.id)??null,status:a.rigVariant==='elite'?a.dualStatus:null}))};
window.slicePreview.state={weaponVisible:fpGun.root.visible,armor:actors.filter(a=>a.track).map(a=>({trackId:a.track.id,playerId:a.track.playerId,team:a.track.team,color:a.rig.armorColor})),firstPersonArmor:fp.armorColor,camera:{mode:data.orbitCamera?'orbit':data.followCamera?(data.followCamera.freecam?'freecam':data.followCamera.thirdPerson?'third':'follow'):death?'death':carriedCamera?'third':'first',position:camera.position.toArray(),playerPosition:p.toArray(),trackId:focus.track.id,lifetime:focus.track.lifetime},visuals:localWorld?{status:localWorld.status,error:localWorld.error??null,exposure:localWorld.exposure,baked:!!localWorld.scene?.bakedEnabled,weather:localWorld.scene?.weatherDiagnostics??null,lighting:localWorld.authoredPlayback?.status??{mode:localWorld.error?'unsupported':'pending'}}:null,time,clock,view,weaponDisplay:{loaded:fpGun.displayedAmmo,tens:fpGun.displayedAmmo===null?null:Math.floor(fpGun.displayedAmmo/10),ones:fpGun.displayedAmmo===null?null:fpGun.displayedAmmo%10,flipY:ammoTextures[0].flipY},hud:hudState,scoreboardScreen:scoreboardScreenState,ammo:inspection?null:ammo,originalAnimations:true,inspection:$('clip').value!=='recorded',clip:view==='first'?animationState?.selected:null,clipFrame:view==='first'?animationState?.frame:null,focus:focus.track.name,bodies:actors.filter(a=>actorRoot(a).visible&&a.dead).map(a=>({trackId:a.track.id,position:actorRoot(a).position.toArray(),weaponVisible:a.gun.root.visible,physics:a.ragdoll?{tick:a.ragdoll.tick,...(a.ragdoll instanceof NativeCorpsePose?{presentation:{anchorMode:a.ragdoll.anchorMode,offset:a.ragdoll.presentationOffset.toArray(),freeRootOrigin:a.ragdoll.freeRootOrigin?.toArray()??null}}:{}),parts:a.ragdoll.bodies.map(b=>({name:b.def.name,position:b.position.toArray(),rotation:b.rotation.toArray()}))}:null})),visiblePlayers:actors.filter(a=>actorRoot(a).visible).length,drawCalls:renderer.info.render.calls,particleBatches:renderer.info.particleBatches,triangles:renderer.info.render.triangles,reload:focus.reload<1.9,fire:fireAge(focus.track,clock)<.2};
 window.slicePreview.state.frameTraceId=data.frameTraceId??null;
 window.slicePreview.state.weaponCompass=fpGun.displayedCompass??null;
 window.slicePreview.state.frameIdentity=window.slicePreview.frameIdentity;
 window.slicePreview.state.foreground=foregroundPass.state;
 window.slicePreview.state.machines=window.slicePreview.machines;
 window.slicePreview.state.sentinelForeground=sentinelForeground?.status??{state:'disabled'};
 window.slicePreview.state.frameTraceRequestId=data.frameTraceRequestId??null;
 window.slicePreview.state.camera.verticalFovDegrees=camera.fov;
 window.slicePreview.state.camera.horizontalFovDegrees=view==='first'&&!death&&!data.followCamera?(window.slicePreview.followingCamera?.status==='native'?radiansToDegrees((window.HaloHost||window.parent).HaloVehicleCamera.vehicleFov(data.vehicleFovHorizontal)):data.firstPersonFovHorizontal??DEFAULT_HORIZONTAL_FOV_DEGREES):null;
 window.slicePreview.state.armorAppearance=actors.filter(a=>a.track).map(a=>{const selected=a.rig.root.userData.nativeAppearance;return {trackId:a.track.id,lifetime:a.track.lifetime,coverage:a.rig.root.userData.appearanceCoverage,geometryStatus:a.rig.root.userData.armorGeometryStatus??null,geometryMeshes:a.rig.root.userData.armorGeometryMeshes??null,gearMeshes:a.rig.root.userData.armorGearMeshes??null,geometryMissing:a.rig.root.userData.armorGeometryMissing??null,colorPolicy:a.rig.root.userData.nativeColorPolicy??null,source:selected?.source??null,sourceBit:selected?.sourceBit??null,key:selected?.key??null,model:selected?.model??null,channels:selected?.channels??null,armor:selected?.armor??null,regions:a.rig.root.userData.nativeArmorRegions?.map(r=>({name:r.name,selector:r.selector,selection:r.selection?.name??null,variants:r.selection?.variants??null}))??null};});
 window.slicePreview.state.firstPersonAppearance=fp.root.userData.nativeAppearance?.key??null;
 window.slicePreview.state.firstPersonMuzzle=firstPersonMuzzle;
 window.slicePreview.state.mapClipping={planes:(Array.isArray(mapMesh.material)?mapMesh.material[0]:mapMesh.material).clippingPlanes.length,near:camera.near,far:camera.far};
 window.slicePreview.state.navpointViewKey=JSON.stringify([...camera.matrixWorldInverse.elements,...camera.projectionMatrix.elements,renderer.domElement.width,renderer.domElement.height].map(Math.fround));
 // Publish label inputs from the same posed actors and camera as this image.
 // The parent must not require a capture-only stream absent from decoded movies.
 pd('state');
 const nameTargetStart=performance.now(),nameTargeting={mode:data.orbitCamera?'orbit':data.followCamera?'follow':'first',candidates:0,broadRejected:0,exactBounds:0};
 // The label inputs of one viewer: the presented view's (focus, camera) below, and each multi-view tile player's with that tile's
 // camera (nativeTileViewList: tileNavpointBuilder, 12-03: tiles showed no teammate call signs). `tile`: the viewer's own view
 // hides no other body, so a body the presented view hides (its own first-person unit) still counts as seen; yawSigns: the
 // edge fold's per-view yaw memory.
 const buildNavpointFrame=(viewer,cam,{view:navView,viewerDead,yawSigns,tile=false})=>{
 const seen=a=>actorRoot(a).visible||tile&&a.presentedVisible===true;
 const labelForward=cam.getWorldDirection(v()),labelEntries=[],labelCandidates=[];
 const labelOrigin=cam.position.toArray(),labelDirection=labelForward.toArray();
 const labelRangeScale=Math.max(1,Math.tan(46*Math.PI/360)/Math.tan(cam.fov*Math.PI/360));
 const labelAngle=Math.fround(.05235987901687622);
 const navpointRules=globalThis.HaloPlayerNavpoints,navpointReplay=(window.HaloHost||window.parent).HALO_REPLAY,navpointKey=[clock,data.order??Infinity];
 const navpointInputs=navpointRules.navpointInputIndex(navpointReplay?.playerNavpointInputs);
 // 2F2424 radius 0.8 (1802F3E9F) after the 75-degree fold 2F2804 (1802F24ED, reference = cam
 // forward; the per-user view angles at [tls+0xC0]+0x514 are untraced and only used within
 // 10 degrees of it). The renderer uses this only when the clamp gate holds (1802F3E4D..3E77).
 const navpointEdge=(id,world)=>{
  const o=cam.position,delta=[world.x-o.x,world.y-o.y,world.z-o.z],forward=labelDirection;
  const folded=navpointRules.clampDirection({direction:delta,forward,maximumAngle:Math.fround(1.3089969158172607),previousYawSign:yawSigns.get(id)??0},NAVPOINT_JS_MATH);
  yawSigns.set(id,folded.yawSign);
  const behind=delta[0]*forward[0]+delta[1]*forward[1]+delta[2]*forward[2]<0;
  const ndc=v(o.x+folded.direction[0],o.y+folded.direction[1],o.z+folded.direction[2]).project(cam),e=navpointRules.edgeClamp(ndc.x,ndc.y,behind);
  return {screen:[(e.x+1)/2,(1-e.y)/2],overflow:e.overflow,behind};
 };
 const navpointScreen=world=>{const ndc=world.clone().project(cam);return {range:world.clone().sub(cam.position).length(),screen:[(ndc.x+1)/2,(1-ndc.y)/2],onScreen:ndc.z>=-1&&ndc.z<=1&&Math.abs(ndc.x)<=1&&Math.abs(ndc.y)<=1};};
 const labelQuery=window.HaloPrototype?.nameTargetBroadPhase!==false?{origin:labelOrigin,stats:nameTargeting,boundsCurrent:nameBoundsCurrent,intersects:bound=>globalThis.HaloPlayerNavpoints.sphereInAimCone({
  ...bound,origin:labelOrigin,forward:labelDirection,range:Math.fround(40*Math.fround(labelRangeScale)),cosine:Math.fround(Math.cos(labelAngle)),sine:Math.fround(Math.sin(labelAngle))})}:null;
 // Engine player-entry inputs: VIP (variant engine 6) designator VIPs, replicated G+E19C via
 // HaloGameModeState; oddball carriers from the objective carrier rows (14B0C4 type 2); the
 // composed waypoint trait (HaloGameModeState.waypointTrait) for eligibility 180202548.
 const navpointModes=(window.HaloHost||window.parent).HaloGameModeState,navpointEngine=navpointReplay?.gameVariant?.engineType,navpointBoard=data.scoreboard?.gameMode;
 const navpointObjective=data.overlays?.objectiveHud??data.overlays?.objective?.state,waypointUnresolved=new Set();
 const navpointLiveSlot=slot=>actors.some(a=>a.track?.slot===slot&&!a.dead&&(a===viewer||seen(a)));
 // Carried objective weapons (objectives.js 'carried' markers name the carrying unit datum).
 const navpointCarrierOf=(kind,unitDatum)=>!!navpointObjective?.markers?.some(m=>m.kind===kind&&m.status==='carried'&&(m.carrierDatum??m.datum)===unitDatum);
 const navpointPlayerInputs=actor=>{
  const slot=actor.track.slot,out={engineOverride:{}};if(!navpointModes||!navpointReplay)return out;
  let designator=null,vip=false,vipHasUnit=null;
  if(navpointEngine===6){
   const vipSlots=navpointBoard?.sample?.vip?.playerE19C;designator=navpointBoard?.designators?navpointModes.designatorIndex(navpointBoard.designators,actor.track.team):null;
   if(Array.isArray(vipSlots)&&Number.isInteger(designator)&&designator<8){const vipSlot=vipSlots[designator];vip=vipSlot===slot&&!actor.dead;vipHasUnit=Number.isInteger(vipSlot)&&vipSlot>=0?navpointLiveSlot(vipSlot):false;}
  }
  const ballCarrier=navpointEngine===3&&!actor.dead&&!!navpointObjective?.markers?.some(m=>m.kind==='ball'&&m.status==='carried'&&m.datum===actor.track.datum);
  // CTF 18019DA3C / Assault 1801A94C4 (multiplayer weapon type 1 carriers); Juggernaut 1801A4E2C
  // (1801A5440: slot == G+E19C and G+E1A4 == 0, with a unit).
  const flagCarrier=navpointEngine===1&&!actor.dead&&navpointCarrierOf('flag',actor.track.datum);
  const bombCarrier=navpointEngine===9&&!actor.dead&&navpointCarrierOf('bomb',actor.track.datum);
  const jugg=navpointBoard?.sample?.juggernaut,juggernaut=navpointEngine===7&&!actor.dead&&!!jugg&&jugg.playerIndex===slot&&jugg.countdownTicksE1A4===0;
  const trait=navpointModes.waypointTrait(navpointReplay,{vip,vipHasUnit,designator,insideVipInfluence:null,ballCarrier});
  for(const r of trait.unresolved)waypointUnresolved.add(r);
  out.waypoint=trait.value;out.engineOverride={vip,ballCarrier,flagCarrier,bombCarrier,juggernaut};return out;
 };
 const deadBySlot=new Map();
 for(const actor of actors){
  if(!actor.track||actor===viewer||!seen(actor)||!actor.sample?.position)continue;
  // 180202454..20252D: a player without a unit uses the replicated death point, else the 3 s
  // corpse fallback 1802024B1..24CC (both added below), never the live head path.
  if(actor.dead){if(actor.track.slot>=0)deadBySlot.set(actor.track.slot,actor);continue;}
  const headMarker=marker(actor.rig,'head');
  let head,leM=leT();
  if(detailed&&!actor.bodyFallback){if(!headMarker)continue;if(!prototypeFlags.navpoints)actor.rig.root.updateWorldMatrix(true,true);le('matrix',leM);leM=leT();head=markerWorld(actor.rig,'head');}
  else{const bounds=new T.Box3().setFromObject(actor.capsule.root);head=bounds.getCenter(v());head.z=bounds.max.z;}
  head.z=Math.fround(Math.fround(head.z)+Math.fround(.05));le('head',leM);leM=leT();
  const delta=head.clone().sub(cam.position),range=delta.length(),ndc=head.clone().project(cam);
  const enemy=viewer.track.team==null||actor.track.team==null||viewer.track.team<0||actor.track.team<0||viewer.track.team!==actor.track.team;
  if(!actor.dead){if(!labelQuery){nameTargeting.candidates++;nameTargeting.exactBounds++;}const sphere=playerNameSphere(actor,detailed,labelQuery,nameSphereCache.stamp===drawSequence?nameSphereCache:(nameSphereCache.stamp=drawSequence,nameSphereCache.map=new WeakMap(),nameSphereCache),localWorld?.authoredPlayback?.objects?.queries);if(sphere)labelCandidates.push({id:actor.track.playerId,...sphere});}le('name',leM);leM=leT();
  // statusByte: replicated type-11 group 6 (player +0x10398) read by the builder at 18020241E.
  labelEntries.push({playerId:actor.track.playerId,slot:actor.track.slot,trackId:actor.track.id,enemy,dead:!!actor.dead,range,screen:[(ndc.x+1)/2,(1-ndc.y)/2],onScreen:ndc.z>=-1&&ndc.z<=1&&Math.abs(ndc.x)<=1&&Math.abs(ndc.y)<=1,anchorSource:detailed&&!actor.bodyFallback?'posed-head-marker':'capsule-bounds',
   statusByte:navpointRules.navpointInputAt(navpointInputs,actor.track.slot,navpointKey).statusByte,edge:navpointEdge('p:'+actor.track.playerId,head),world:head.toArray(),...navpointPlayerInputs(actor)});le('inputs',leM);
 }
 const leD=leT();
 // Dead teammates: 180202454..202481 use the replicated death point (type-11 group 0) while its
 // countdown runs (1800FD200..FD231); otherwise 1802024B1..2024CC the dead unit (player +0x2C)
 // for 3 s after its death tick (unit +0x3A0), at 355414 + 0.05 z -- the corpse head marker as
 // the live path uses it. 202548 makes enemies without a unit ineligible.
 if(navpointReplay?.tracks){
  const at=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1],tracks=navpointReplay.tracks.filter(t=>t.slot>=0&&at(t.start,navpointKey));
  const tps=Number.isInteger(data.rate?.value)?data.rate.value:null;
  for(const slot of new Set([...(navpointInputs?.keys()||[]),...deadBySlot.keys()])){
   const corpse=deadBySlot.get(slot)??null;
   // A live track other than the corpse's means the player has a unit again (live path above).
   if(slot===viewer.track.slot||tracks.some(t=>t.slot===slot&&(!t.end||!at(t.end,navpointKey))&&t.id!==corpse?.track.id))continue;
   const track=corpse?.track??tracks.filter(t=>t.slot===slot).reduce((a,t)=>!a||at(a.start,t.start)?t:a,null);if(!track)continue;
   const enemy=viewer.track.team==null||track.team==null||viewer.track.team<0||track.team<0||viewer.track.team!==track.team;if(enemy)continue;
   const input=navpointInputs?navpointRules.navpointInputAt(navpointInputs,slot,navpointKey):{deathPoint:null};
   let point=null,anchorSource='replicated-death-point';
   if(input.deathPoint)point=v(...input.deathPoint.point);
   else{
    const death=corpse?data.deaths?.[corpse.track.id]:null;
    if(!corpse||!death||!navpointRules.corpseFallbackActive(death.key[0],clock,tps))continue;
    if(detailed&&!corpse.bodyFallback&&marker(corpse.rig,'head')){if(!prototypeFlags.navpoints)corpse.rig.root.updateWorldMatrix(true,true);point=markerWorld(corpse.rig,'head');anchorSource='corpse-head-marker';}
    else{const bounds=new T.Box3().setFromObject(corpse.capsule.root);point=bounds.getCenter(v());point.z=bounds.max.z;anchorSource='corpse-capsule-bounds';}
    point.z=Math.fround(Math.fround(point.z)+Math.fround(.05));
   }
   labelEntries.push({playerId:track.playerId,slot,trackId:track.id,enemy:false,dead:true,...navpointScreen(point),anchorSource,edge:navpointEdge('p:'+track.playerId,point),world:point.toArray()});
  }
 }
 // KotH producer 1801A17B0: E+0x4 = 2 (sequence 1 chevron), E+0x8 = 8 (sequence 0 crown),
 // relation 1801A2324 over the occupancy mask G+E5D8, flags 0x40 inside / 0x41 outside the hill
 // (bit 0 = edge clamp; inside = viewed slot in the replicated occupancy mask, standing in for
 // 39959C), position hill +0x40/+0x44, z +0x48 + 0.5 x positive height (+0x10) for cylinder/box.
 le('dead',leD);const leO=leT();const objectiveEntries=[],objectiveState=data.overlays?.objectiveHud??data.overlays?.objective?.state,hill=objectiveState?.hill;
 if(hill&&!objectiveState.ended&&Array.isArray(hill.center)&&Array.isArray(hill.zRange)){
  const inside=Number.isInteger(viewer.track.slot)&&viewer.track.slot>=0&&Number.isInteger(objectiveState.mask)&&!!(objectiveState.mask&(1<<viewer.track.slot));
  const point=v(hill.center[0],hill.center[1],hill.center[2]+(hill.shape==='cylinder'||hill.shape==='box'?(hill.zRange[1]-hill.center[2])*.5:0));
  objectiveEntries.push({objective:true,datum:'koth:'+hill.hill,iconSprite:2,secondarySprite:8,relation:navpointRules.kothRelation((objectiveState.occupants||[]).map(p=>p.team),viewer.track.team),flags:inside?0x40:0x41,...navpointScreen(point),edge:navpointEdge('koth:'+hill.hill,point),world:point.toArray()});
 }
 // Oddball producer 18019FAC0: every uncarried ball (FEB4C entry +0xC == -1). Native position is
 // 3A2E5C = the item's bounding centre (object +0x1C); the recorded object origin stands in for it
 // (unresolved 'oddball-bounding-centre'). Balls attached to a non-unit parent have no recorded
 // own position in the objective rows and are withheld ('oddball-attached-position').
 if(navpointEngine===3&&objectiveState&&!objectiveState.ended&&Array.isArray(objectiveState.markers)){
  for(const m of objectiveState.markers){
   if(m.kind!=='ball'||m.status==='carried')continue;
   if(m.status==='attached'||!Array.isArray(m.position)){waypointUnresolved.add('oddball-attached-position');continue;}
   const entry=navpointRules.oddballBallEntry('ball:'+m.datum,m.position),point=v(...m.position);waypointUnresolved.add('oddball-bounding-centre');
   objectiveEntries.push({...entry,...navpointScreen(point),edge:navpointEdge(entry.datum,point),world:point.toArray()});
  }
 }
 // CTF / Assault / Territories / Juggernaut / Infection producers (halo3-objective-navpoints.js)
 // over the replicated engine globals and goal-area objects (HaloGameModeState.sample).
 const objectiveProducers=globalThis.HaloObjectiveNavpoints,modeSample=navpointBoard?.sample,objectiveUnresolved=new Set();
 if(objectiveProducers&&modeSample&&objectiveState&&!objectiveState.ended&&[1,7,8,9,10].includes(navpointEngine)){
  const pushResult=result=>{for(const r of result.unresolved)objectiveUnresolved.add(r);
   for(const e of result.entries){const point=v(...e.position);objectiveEntries.push({...e,...navpointScreen(point),edge:navpointEdge(e.datum,point),world:point.toArray()});}};
  const viewerTeam=viewer.track.team,viewerSlot=viewer.track.slot,boundaries=modeSample.boundaries||[],markers=objectiveState.markers||[];
  const designatorOf=team=>navpointBoard?.designators?navpointModes.designatorIndex(navpointBoard.designators,team):null;
  const carrierActor=m=>actors.find(a=>a.track&&a.track.datum===(m.carrierDatum??m.datum))||null;
  const carriedBy=kind=>markers.filter(m=>m.kind===kind&&m.status==='carried').map(carrierActor);
  const teamCarries=kind=>team=>{const c=carriedBy(kind);return c.some(a=>!a)?null:c.some(a=>a.track.team===team);};
  // 0x19d80c..19d8b6: the viewer carries, or shares a top-level vehicle (0x346b4c) with a carrier.
  const sideCarries=kind=>{const c=carriedBy(kind);if(c.some(a=>!a))return null;if(c.includes(viewer))return true;
   const seat=viewer.sample?.vehicleSeat?.vehicleDatum;return seat!=null&&c.some(a=>a.track.team===viewerTeam&&a.sample?.vehicleSeat?.vehicleDatum===seat);};
  // Uncarried objective weapons with their replicated objective slot (weapon +0x182).
  const looseWeapons=kind=>markers.filter(m=>m.kind===kind&&m.status!=='carried').map(m=>{
   const slot=modeSample.objectiveWeaponSlots?.[m.datum];
   if(m.status==='attached'){const parent=boundaries.find(b=>b.datum===m.attachment?.parent),position=objectiveProducers.attachedPosition(parent,m.attachment);
    return {slot,datum:m.datum,carried:false,position,positionUnresolved:position?null:kind+'-attached-position'};}
   return {slot,datum:m.datum,carried:false,position:Array.isArray(m.position)?m.position:null};
  });
  const ticks=Number.isInteger(data.rate?.value)?data.rate.value:null;
  if(navpointEngine===1){
   pushResult(objectiveProducers.ctf({viewerTeam,viewerDesignator:designatorOf(viewerTeam),teamHasFlagCarrier:teamCarries('flag')(viewerTeam),viewerSideCarries:sideCarries('flag'),
    boundaries,flags:looseWeapons('flag'),flagWeaponFlags:modeSample.ctf?.flagWeaponFlagsF844,modeBits:navpointModes.objectiveModeBitsF7E6(navpointReplay),gameStateE118:modeSample.gameStateE118}));
  }else if(navpointEngine===9){
   const a=modeSample.assault;
   pushResult(objectiveProducers.assault({viewerTeam,viewerCarriesBomb:navpointCarrierOf('bomb',viewer.track.datum),teamHasBombCarrier:teamCarries('bomb'),defensiveTeam:a?.teamF7D8??null,
    modeBits:navpointModes.objectiveModeBitsF7E6(navpointReplay),activeTeamMask:modeSample.activeTeamMaskG0C,teamsEnabled:!!navpointReplay?.gameVariant?.teamsEnabled,designatorOfTeam:designatorOf,
    boundaries,bombs:looseWeapons('bomb'),armedFlagsF81E:a?.slots?.map(s=>s.flagsF81E),secondsF80C:a?.slots?.map(s=>s.secondsF80C),fuseSeconds:navpointModes.wrapperInt16(navpointReplay,0x1c6),gameStateE118:modeSample.gameStateE118}));
  }else if(navpointEngine===8){
   // mulg runtime "multiplayer constants" +0x158 "territories waypoint vertical offset" (map
   // metadata objectives.constants); without it the producer withholds.
   pushResult(objectiveProducers.territories({viewerDesignator:designatorOf(viewerTeam),boundaries,records:modeSample.territories?.territories,verticalOffset:modeSample.objectiveConstants?.territoriesWaypointVerticalOffset,gameTicks:Number.isInteger(clock)?clock:null,ticksPerSecond:ticks}));
   objectiveUnresolved.add('territory-pulse-game-time-origin');
  }else if(navpointEngine===7){
   const j=modeSample.juggernaut;
   pushResult(objectiveProducers.juggernaut({viewerSlot,juggernautSlot:j?.playerIndex,countdownTicks:j?.countdownTicksE1A4,boundaries,gameStateE118:modeSample.gameStateE118}));
  }else if(navpointEngine===10){
   const role=Number.isInteger(viewerSlot)?navpointBoard?.infection?.[viewerSlot]:null;
   pushResult(objectiveProducers.infection({viewerZombie:typeof role?.zombie==='boolean'?role.zombie:null,boundaries}));
  }
 }
 le('objective',leO);if(leAcc){const p=globalThis.__h3PostParts??(globalThis.__h3PostParts={});for(const k in leAcc){const e=p['label-entries:'+k]??(p['label-entries:'+k]=[0,0,0]);e[0]++;e[1]+=leAcc[k];if(leAcc[k]>e[2])e[2]=leAcc[k];leAcc[k]=0;}}
 if(!tile)pd('label-entries');
 const labelTarget=globalThis.HaloPlayerNavpoints.selectNameTarget({origin:labelOrigin,forward:labelDirection,candidates:labelCandidates,
  rangeScale:labelRangeScale,
  blocked(center,distance){raycaster.set(cam.position,v().fromArray(center).sub(cam.position).normalize());raycaster.far=Math.max(0,distance-.025);return raycaster.intersectObject(mapMesh).length>0;}});
 return {clock,order:data.order??Infinity,selectedPlayerId:viewer.track.playerId,view:navView,entries:labelEntries,objectiveEntries,waypointUnresolved:[...waypointUnresolved],objectiveUnresolved:[...objectiveUnresolved],
  camera:{position:labelOrigin,forward:labelDirection},viewerDead,targetPlayerId:viewerDead?null:labelTarget?.id??null,
  tickRate:Number.isFinite(data.rate?.value)&&data.rate.value>0?data.rate.value:null};
 };
 window.slicePreview.state.playerNavpoints=null;
 if(!data.orbitCamera)window.slicePreview.state.playerNavpoints=buildNavpointFrame(focus,camera,{view:data.followCamera?'follow':'first',viewerDead:data.mode==='death',yawSigns:navpointYawSigns});
 tileNavpointBuilder=tileDraw?null:buildNavpointFrame;
 pd('label-target');
 window.slicePreview.state.nameTargeting={...nameTargeting,ms:performance.now()-nameTargetStart};
 window.slicePreview.state.deathCamera=deathCameraState;
 window.slicePreview.state.playerModels=detailed;window.slicePreview.state.bodyWork=window.slicePreview.bodyWork;
 window.slicePreview.state.vehicleSeats=actors.filter(a=>a.track&&a.sample?.vehicleSeat).map(a=>({trackId:a.track.id,...a.sample.vehicleSeat,
  animation:a.seatAnimation??null,poseStatus:a.nativePoseStatus,representation:a.bodyFallback?'capsule':'rig'}));
 pd('seats');
 // Explicitly opt-in, fixed-tick marker telemetry. Read evaluated actor bones
 // and the same authored bind hierarchy used by visible vehicle playback.
 const gripDebug=window.slicePreview.vehicleGripDiagnostic;
 if(gripDebug?.enabled){
  gripDebug.last=null;gripDebug.lastContext=null;
  if(SHRINE_MONGOOSE_GRIP_TICKS.includes(clock)){
   const rider=actors.find(a=>a.track?.id===38&&a.sample?.vehicleSeat?.vehicleDatum==='e9880015');
   const left=rider&&marker(rider.rig,'left_hand_elite'),right=rider&&marker(rider.rig,'right_hand_elite');
   const vehicleId=rider?.sample?.vehicleSeat?.vehicleId;
   const visibleVehicle=vehicleId?replayOverlays?.vehicles?.instances?.get(vehicleId):null;
   const vehicleFrame=data.overlays?.vehicles;
   gripDebug.lastContext={clock,rider:!!rider,leftMarker:!!left,rightMarker:!!right,
    riderPoseStatus:rider?.nativePoseStatus??null,vehicleAssetsReady:replayOverlays?.vehicles?.ready===true,
    vehicleAssetsError:replayOverlays?.vehicles?.error??null,visibleVehicle:!!visibleVehicle,
    vehicleClip:!!visibleVehicle?.userData?.vehicleClip,
    vehicleFrame:vehicleFrame?{schema:vehicleFrame.schema,mapSha256:vehicleFrame.mapSha256,
     clock:vehicleFrame.clock,order:vehicleFrame.order,
     matchingInstance:vehicleFrame.instances?.some(item=>item.id===vehicleId)??false}:null};
   if(left&&right){
    const trace=sampleShrineMongooseGrip({filmSha256:data.nativePoseIdentity?.filmSha256,
     mapSha256:data.nativePoseIdentity?.mapSha256,clock,order:data.order??Infinity,track:rider.track,
     seat:rider.sample.vehicleSeat,vehicleFrame,interactions:replayOverlays?.vehicles?.source,
     visibleVehicleState:visibleVehicle?.userData?.vehicle,vehicleClip:visibleVehicle?.userData?.vehicleClip??null,
     riderMarkers:{left:markerWorld(rider.rig,'left_hand_elite').toArray(),right:markerWorld(rider.rig,'right_hand_elite').toArray()},
     riderPoseStatus:rider.nativePoseStatus});
    if(trace){gripDebug.last=trace;const key=clock+':'+(data.order??'end');
     const prior=gripDebug.records.findIndex(row=>row.key===key);if(prior>=0)gripDebug.records.splice(prior,1);
     gripDebug.records.push({key,trace});if(gripDebug.records.length>32)gripDebug.records.shift();}
   }
  }
 }
 pd('grip');
 window.slicePreview.state.playerRepresentations=actors.filter(a=>a.track&&actorRoot(a).visible).map(a=>({trackId:a.track.id,lifetime:a.track.lifetime,dead:a.dead,kind:detailed&&!a.bodyFallback?'detailed':'capsule',position:[...a.sample.position],color:a.rig.armorColor,emblemStatus:a.rig.root.userData.emblemStatus}));
 pd('representations');
 window.slicePreview.state.xrayBoxes=xrayPlayerBoxes(actors,focus,camera);
 pd('xray');
 _t.drawEnd=performance.now();// v9: timing
  drawPhase?.mark('post-draw-state');
  window.slicePreview.performance={drawMs:performance.now()-drawStart,targetMs,phaseTimings:{physicsMs:_t.physicsEnd-_t.physicsStart,poseMs:_t.poseEnd-_t.poseStart,drawMs:_t.drawEnd-_t.poseStart},...(bodyPhases?{bodyPhases,tileReuse}:{}),...(drawPhase?{drawPhaseTimings:drawPhase.finish()}:{})};
 animationBeta.frameCount++;animationBeta.frameMs=performance.now()-drawStart;animationBeta.poseMs=betaPoseMs;animationBeta.deathWorkMs=betaCorpseMs;animationBeta.drawCalls=renderer.info.render.calls;
 if(animationBeta.frameCount<=5)animationBeta.coldFrameMaxMs=Math.max(animationBeta.coldFrameMaxMs,animationBeta.frameMs);
 else{betaFrameSamples.push(animationBeta.frameMs);if(betaFrameSamples.length>300)betaFrameSamples.shift();animationBeta.steadySamples=betaFrameSamples.length;}
 const deathCounts=`${animationBeta.activeDeaths}/${animationBeta.animatedCorpses}/${animationBeta.fallbackCorpses}`;
 const deathCountsChanged=deathCounts!==animationBeta.lastDisplayedDeathCounts;
 animationBeta.lastDisplayedDeathCounts=deathCounts;
 if(animationBeta.frameCount%10===0||animationBeta.frameCount===1||deathCountsChanged){const sorted=[...betaFrameSamples].sort((a,b)=>a-b);animationBeta.p95FrameMs=sorted[Math.ceil(.95*sorted.length)-1]??null;window.slicePreview.updateAnimationStats?.();}
 window.slicePreview.presentedSurface=nativeViewAwaitsMap()?null:{width:renderer.domElement.width,height:renderer.domElement.height};
 window.slicePreview.state.overlays=overlayState;
 window.slicePreview.state.viewfinderAssetStatus=data.weaponProfile?.viewfinderAssetStatus||data.viewfinderAssetStatus||'unavailable-for-map';
 window.slicePreview.state.weaponProfile=data.weaponSupported===false?null:data.weaponProfile?.id||'battle-rifle';
 window.slicePreview.state.action=focus?.track&&data.actions?.[focus.track.id]?{kind:data.actions[focus.track.id].kind,phase:data.actions[focus.track.id].phase,source:data.actions[focus.track.id].source,ammoTransferred:data.actions[focus.track.id].ammoTransferred}:null;
 window.slicePreview.state.actorWeapons=actors.filter(a=>a.track&&a.gun.root.visible&&!a.dead).map(a=>({trackId:a.track.id,id:data.actorWeapons?.[a.track.id]?.id||'battle-rifle'}));
 window.slicePreview.state.missilePodAnchors=actors.filter(a=>a.track&&!a.dead&&a.gun.root.visible&&
  (embedded?data.actorWeapons?.[a.track.id]?.id:data.weaponProfile?.id)==='missile-pod').map(a=>{
   const hand=markerWorld(a.rig,'right_hand'),grip=markerWorld(a.gun,'right_hand'),muzzle=markerWorld(a.gun,'primary_trigger');
   const axis=muzzle.clone().sub(grip),horizontal=Math.hypot(axis.x,axis.y);
   return {trackId:a.track.id,model:a.rigVariant,sourceClip:a.elitePoseState?.clip??null,
    hand:hand.toArray(),grip:grip.toArray(),muzzle:muzzle.toArray(),
    gripError:hand.distanceTo(grip),muzzleRise:axis.z,horizontalRun:horizontal,
    horizontalRatio:horizontal>0?Math.abs(axis.z)/horizontal:null};
  });
 window.slicePreview.state.nativeCapturedBodies=actors.filter(a=>a.track&&a.nativeCaptured).map(a=>({trackId:a.track.id,...a.nativeCaptured}));
 window.slicePreview.state.nativeCaptureStatus=window.slicePreview.nativeCaptureStatus??{status:'unavailable'};
 window.slicePreview.state.nativeStreamStatus=window.slicePreview.nativeStreamStatus??{status:'unavailable'};
 window.slicePreview.state.nativePoseCoverage=actors.filter(a=>a.track).map(a=>({trackId:a.track.id,status:a.nativePoseStatus??'unavailable'}));
 window.slicePreview.state.animationProvenance=animationFrameProvenance(clock,view,overlayState);
 window.slicePreview.state.airborneAnimations=actors.filter(a=>a.track&&!a.dead&&a.airborne&&!a.nativeCaptured).map(a=>({trackId:a.track.id,lifetime:a.track.lifetime,...a.airborne,animationId:(a.library||animationLibrary).nativeLocomotionRoute((a.library||animationLibrary).profile.id,'airborne_arc'),groundedLocomotionSuppressed:true}));
 window.slicePreview.state.carriedDraw=actors.filter(a=>a.track&&a.rig.root.visible&&a.carriedCandidates?.length).map(a=>({trackId:a.track.id,items:a.carriedCandidates}));
 window.slicePreview.state.carriedCandidates=actors.filter(a=>a.track&&a.carriedCandidates?.length).map(a=>({trackId:a.track.id,items:a.carriedCandidates}));
 window.slicePreview.state.deathMotion=actors.filter(a=>a.track&&a.dead&&a.rig.root.visible&&a.ragdollInitialMotion).map(a=>({trackId:a.track.id,...a.ragdollInitialMotion}));
 window.slicePreview.state.shields=actors.filter(a=>a.track).map(a=>({trackId:a.track.id,accumulator:data.shieldAccumulators?.[a.track.id]??null,visible:(detailed?a.shield:a.capsuleShield)?.visible??false,parity:data.shieldInputs?.[a.track.id]?.parity??null}));
 window.slicePreview.state.firstPersonShield={supported:!!firstPersonShieldSettings,sourceTag:firstPersonShieldTag,visible:firstPersonShieldView&&!!fp.armorShield?.visible,trackId:focus.track.id,impactFlash:focusShieldInput?.impactFlash??null,shieldDamage:focusShieldInput?.shieldDamage??null,breaking:focusShieldInput?.breaking??false};
 const damageFlashOrder=[...stage.children];
 window.slicePreview.state.directionalDamage=directionalDamageState;
 window.slicePreview.state.firstPersonEye=firstPersonEyeState;window.slicePreview.state.firstPersonLookDown=firstPersonLookDownState;
 window.slicePreview.state.damageScreenFlash={...damageScreenFlash,layerOrder:{worldBelow:damageFlashOrder.indexOf(renderer.domElement)<damageFlashOrder.indexOf(damageScreenFlashLayer),hudAbove:damageFlashOrder.indexOf(damageScreenFlashLayer)<damageFlashOrder.indexOf(hud.canvas)}};
 // Publish annotation inputs only after the corresponding framebuffer is
 // complete. Async completion updates the parent's overlay before the browser
 // can composite it with the new map image.
 window.slicePreview.state.orbitOverlay=data.orbitCamera&&data.orbitOverlay?{...data.orbitOverlay,clock,order:data.order,camera:{...data.orbitCamera,center:[...data.orbitCamera.center]}}:null;
 window.slicePreview.state.dollyView=data.overlays?.dollyPath&&data.followCamera?.freecam?{clock,camera:renderedCamera(camera)}:null;
 if(tileDraw)return;
 presentedTick={clock,order:data.order??Infinity,epoch:data.pipeline?.epoch??null,scene:localWorld?.scene??null,detailed,strict:strictAnimation,inspection};
 // Native 3D view: the presented camera, frame state and object draws go to the host after each presentation (test pin: the presentation lines stay adjacent).
 if(window.HaloPrototype?.nativeView===true)nativeViewFrame(clock);
 // The world side of this presentation is complete unless a corpse bake is still outstanding at this tick.
 worldTick.present(data,worldTickContext(strictAnimation),{complete:awaitingBake.length===0});
 if(embedded)(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).CustomEvent('halo-animated-presented',{detail:{requestId:data.frameTraceRequestId??null,frameTraceId:data.frameTraceId??null,clock}}));
 if(wasPending&&embedded)(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready'));
}
let renderWidth=0,renderHeight=0;
function syncPreviewViewport(){
 if((window.HaloHost||window.parent)?.HaloGraphicsRecovery?.pending||renderer.getContext?.()?.isContextLost?.()){
  if(data&&hasReplayFrame)window.slicePreview.pending={clock:embedded?data.clock:data.start+time*60,reason:'graphics-context'};
  return false;
 }
 // 3D render scale: the world canvas renders at stage size x min(devicePixelRatio,2) x scale and
 // the browser upscales it; HUD canvases keep full resolution. 1 = full resolution (default).
 const stageClient=stageClientSize();
 const desiredRatio=Math.min(devicePixelRatio,2)*worldRenderScale();
 if(Number.isFinite(desiredRatio)&&desiredRatio>0&&renderer.getPixelRatio()!==desiredRatio)renderer.setPixelRatio(desiredRatio);
  const width=stageClient.width,height=stageClient.height,pixelRatio=renderer.getPixelRatio();
 const bufferWidth=Math.floor(width*pixelRatio),bufferHeight=Math.floor(height*pixelRatio);
 // Direct preparation redraws can bypass resize() while the parent iframe is
 // display:none. Preserve its completed camera/framebuffer until a real view
 // exists; neither a zero-sized projection nor a zero-sized target is a frame.
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||!Number.isFinite(pixelRatio)||pixelRatio<=0||bufferWidth<1||bufferHeight<1){
  if(data&&hasReplayFrame)window.slicePreview.pending={clock:embedded?data.clock:data.start+time*60,reason:'viewport'};
  return false;
 }
 if(width!==renderWidth||height!==renderHeight||renderer.domElement.width!==bufferWidth||renderer.domElement.height!==bufferHeight){
  renderer.setSize(width,height);renderWidth=width;renderHeight=height;camera.aspect=width/height;camera.updateProjectionMatrix();
 }
 return true;
}
// HaloPrototype.renderScale overrides the host's stored '3D resolution' setting; clamped to [0.25, 1].
function worldRenderScale(){
 let value=window.HaloPrototype?.renderScale??(window.HaloHost||window.parent)?.HaloPrototype?.renderScale;
 if(!Number.isFinite(value)){try{value=Number((window.HaloHost||window.parent)?.localStorage?.getItem('mcc-render-scale'));}catch{value=NaN;}}
 return Number.isFinite(value)&&value>0?Math.min(1,Math.max(.25,value)):1;
}
function resize(){if(syncPreviewViewport())draw();}window.addEventListener('resize',resize);
function setView(value){view=value;document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));draw();}
$('clip').onchange=()=>{setView('first');time=0;draw();};
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>setView(b.dataset.view));$('play').onclick=()=>{playing=!playing;$('play').textContent=playing?'Pause':'Play';};$('restart').onclick=()=>{time=0;draw();};$('seek').oninput=e=>{playing=false;$('play').textContent='Play';time=+e.target.value;draw();};
renderer.domElement.onpointerdown=e=>{drag=[e.clientX,e.clientY];renderer.domElement.setPointerCapture(e.pointerId);};renderer.domElement.onpointerup=()=>drag=null;renderer.domElement.onpointermove=e=>{if(!drag||view==='first')return;if(data.followCamera){(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).CustomEvent('halo-follow-camera-input',{detail:{dx:e.clientX-drag[0],dy:e.clientY-drag[1]}}));drag=[e.clientX,e.clientY];return;}azimuth-=(e.clientX-drag[0])*.006;elevation=Math.max(-.1,Math.min(1.4,elevation+(e.clientY-drag[1])*.006));drag=[e.clientX,e.clientY];draw();};renderer.domElement.addEventListener('wheel',e=>{e.preventDefault();if(data.followCamera){(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).CustomEvent('halo-follow-camera-input',{detail:{deltaY:e.deltaY}}));return;}distance=Math.max(.8,Math.min(5,distance*Math.exp(e.deltaY*.001)));draw();},{passive:false});
 const startupStartedAt=performance.now(),startupTimings=[];
 let startupStageStartedAt=startupStartedAt,startupStageName='initializing';
 const markStartupStage=(stage,details=null)=>{
  const now=performance.now();
  startupTimings.push({stage:startupStageName,elapsedMs:now-startupStageStartedAt});
  startupStageName=stage;startupStageStartedAt=now;
  window.slicePreview.startupStage={stage,elapsedMs:now-startupStartedAt,stageTimings:startupTimings,details};
 };
 window.slicePreview={ready:false,hostModelTextureStats,hostModelTextureCheck,startupStage:{stage:startupStageName,elapsedMs:0,stageTimings:startupTimings},get visualsLoading(){return localWorld?.status==='loading';},get visualsPreparation(){return localWorld?.preparationSnapshot?.(scene,camera)??null;},get canRetainFrame(){const s=this.presentedSurface;return !!s&&s.width===renderer.domElement.width&&s.height===renderer.domElement.height;},setTime(t){playing=false;time=Math.max(0,Math.min(10,t));$('play').textContent='Play';draw();},setView,tileDrawActive:()=>tileDraw,state:null,
  vehicleGripDiagnostic:{enabled:false,ticks:SHRINE_MONGOOSE_GRIP_TICKS,last:null,lastContext:null,records:[]}};
 window.slicePreview.animationBeta=animationBeta;
 function updateAnimationStats(){animationBeta.decodedClipMiB=animationReuseStats().uniqueBytes/1048576;}
 window.slicePreview.updateAnimationStats=updateAnimationStats;
 window.slicePreview.setLiveDeaths=enabled=>{betaLiveDeaths=!!enabled;animationBeta.deathMode=betaLiveDeaths?'live':'cached';betaFrameSamples.length=0;animationBeta.frameCount=0;animationBeta.steadySamples=0;animationBeta.p95FrameMs=null;animationBeta.coldFrameMaxMs=0;preparedPhysicsFrame=null;if(data&&hasReplayFrame)draw();updateAnimationStats();};
 updateAnimationStats();
 window.slicePreview.setAnimationFidelityMode=mode=>{if(mode!==null&&mode!=='native-strict'&&mode!=='reconstruction')throw Error('Unknown animation fidelity mode');animationFidelityOverride=mode;preparedPhysicsFrame=null;if(data&&hasReplayFrame)draw();};
 window.slicePreview.captureAnimationMatrices=captureAnimationMatrices;
 window.slicePreview.captureFirstPersonSourceScreen=captureFirstPersonSourceScreen;
 try{
  // Start map preparation alongside model/HUD assets, before the first draw.
  if(typeof embedded?.prepareCameraResources==='function'){
   markStartupStage('camera-collision-source');const startedAt=performance.now();
   await embedded.prepareCameraResources();
   window.slicePreview.cameraPreparation={state:'ready',durationMs:performance.now()-startedAt};
  }
  const hostInput=(window.HaloHost||window.parent).HaloAnimatedInput,initialVisuals=hostInput?.frame?hostInput.frame.visuals:hostInput?.visuals;
  markStartupStage('initial-visuals',{url:initialVisuals?.url??null,pending:!!initialVisuals?.pending});
  if(window.HaloPrototype?.nativeView===true&&window.HaloPrototype?.nativeViewEarlyEnable!==false)nativeViewEnableScene((window.MCCDesktop??window.HaloHost?.MCCDesktop)?.native,{early:true});
  localWorld?.sync(initialVisuals);
  markStartupStage('hud');
  // The scoreboard screen reads its own files and shares nothing with the HUD load: both run together (12-14).
  if(window.HaloPrototype?.hudWarm!==false&&window.HaloHudWarm!==false)await Promise.all([hud.load(),nativeScoreboard.load(mapData.sourceMapHash)]);
  else{await hud.load();await nativeScoreboard.load(mapData.sourceMapHash);}
  await observerNameplate.load(nativeScoreboard.layout.tints);
  markStartupStage('spartan-physics');
  spartanPhysics=await fetch('assets/spartan-physics.json').then(r=>{if(!r.ok)throw Error('Spartan physics unavailable');return r.json();});
  // Elite corpse profile from H3EK elite.physics_model (mp_elite.model -> elite.phmo).
  // Optional: without it Elite corpses keep their previous presentation.
  elitePhysics=await fetch('assets/elite-physics.json').then(r=>r.ok?r.json():null,()=>null);
  if(elitePhysics&&(elitePhysics.source!=='H3EK objects/characters/elite/elite.physics_model'||elitePhysics.bodies?.length!==10))elitePhysics=null;
 const profiles=embedded?(embedded.profiles||[embedded.profile]):[{id:'battle-rifle',assets:{body:'7079.json',world:'2872.json',arms:'6651.json',firstPerson:'2937.json',animations:'animations.json'}}];
 const assets=new Map(),load=file=>{if(!assets.has(file))assets.set(file,(window.HaloEmbedPreload?.bytes(file)??Promise.reject()).catch(()=>fetch('assets/'+file).then(r=>{if(!r.ok)throw Error(file+' '+r.status);return r.arrayBuffer();})).then(async bytes=>{const data=JSON.parse(new TextDecoder().decode(bytes)),basis=sourceModelBases.entries[file];if(basis){const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');if(hash!==basis.modelSha256||data.tag!==basis.tag)throw Error('Authored model basis identity changed: '+file);data.nativeModelBasis=basis;}return data;}));return assets.get(file);};
  markStartupStage('native-indices-effects');
  sourceModelBases=await load('native-model-tangents.json');
 rifleCompass=new AssaultRifleCompass(T,modelTexture,await load('assault-rifle-compass.json'),window.HALO_MAP.sourceMapHash);
 if(sourceModelBases.schema!=='halo3-authored-model-basis/v1')throw Error('Invalid authored model bases');
 const deathCameraIndex=await load('native-death-camera.json'),deathCameraProfile=resolveDeathCameraSettings(deathCameraIndex,window.HALO_MAP.sourceMapHash);
 window.slicePreview.nativeDeathCameraStatus=deathCameraProfile;
 if(deathCameraProfile.supported)deathCamera=new DeathCamera(deathCameraProfile.settings,embedded?(window.HaloHost||window.parent).HALO_REPLAY.rate.value:60);
 bipedCamera=resolveBipedCamera(await load('biped-camera.json'),window.HALO_MAP.sourceMapHash);
 playerGroundingIndex=await load('player-grounding.json');
 if(playerGroundingIndex.schema!=='halo3-player-grounding/v1')throw Error('Invalid player grounding profiles');
 window.slicePreview.nativeBipedCameraStatus=bipedCamera;
 const shieldIndex=await load('shield-index.json'),shieldProfile=shieldIndex.maps[window.HALO_MAP.sourceMapHash];
 const shieldAssets=shieldProfile?await load(shieldProfile.file):null;
 const shieldResolution=resolveShieldSettings(shieldAssets,window.HALO_MAP.sourceMapHash);
 const shieldSupported=shieldResolution.supported;
 window.slicePreview.nativeShieldStatus={supported:shieldSupported,reason:shieldResolution.reason,mapHash:window.HALO_MAP.sourceMapHash,profile:shieldProfile?.name??null,source:'native-derived/quantized-film',exactParity:false};
 const collapseIndex=await load('shield-collapse-index.json'),collapseEntry=collapseIndex.maps[window.HALO_MAP.sourceMapHash];
 if(collapseEntry){
  const profile=await load(collapseEntry.file),textures={};
  if(profile.sourceMapHash!==window.HALO_MAP.sourceMapHash)throw Error('Shield collapse map mismatch');
  for(const file of Object.keys(profile.textures))textures[file]=texture(file,T.NoColorSpace);
  shieldCollapse.setAssets(profile,textures);
 }
 if(replayOverlays){
  const registry=await load('grenades.json'),models={};
  for(const [kind,file]of Object.entries({...registry.assets,...registry.projectileAssets})){
   const rig=model(await load(file));rig.root.userData.nativeMarkers=Object.fromEntries(rig.data.markers.map(m=>[m.name,rig.bones[m.instances[0].bone].localToWorld(new T.Vector3(...m.instances[0].position)).toArray()]));
   // Each marker's rotation in the model too: an effect location is the whole marker frame (projectile-effects.js projectileLocation).
   rig.root.userData.nativeMarkerRotations=Object.fromEntries(rig.data.markers.map(m=>[m.name,rig.bones[m.instances[0].bone].getWorldQuaternion(new T.Quaternion()).multiply(new T.Quaternion(...m.instances[0].rotation)).normalize().toArray()]));
   models[kind]=rig.root;
  }
  replayOverlays.setGrenades(registry,models,(window.HaloHost||window.parent).HALO_REPLAY?.map.sha256||window.HALO_MAP.sourceMapHash);
  await replayOverlays.missilePodEffects.load((window.HaloHost||window.parent).HALO_REPLAY?.map.sha256||window.HALO_MAP.sourceMapHash);
  await replayOverlays.projectileDetonations.load((window.HaloHost||window.parent).HALO_REPLAY?.map.sha256||window.HALO_MAP.sourceMapHash);
  // The extracted frag model is cloned into the scene only on its first throw.
  // Retain its source materials in the hidden preparation traversal instead.
  const grenadeWarmup=new T.Group();grenadeWarmup.visible=false;scene.add(grenadeWarmup);
  if(models.frag)grenadeWarmup.add(models.frag);
  const particleIndex=await load('projectile-particles-index.json'),particleMapHash=(window.HaloHost||window.parent).HALO_REPLAY?.map.sha256||window.HALO_MAP.sourceMapHash,particleProfile=particleIndex.maps[particleMapHash];
  const effectAssets=particleProfile?await load(particleProfile.file):{effects:{},flights:{},warnings:[]},effectTextures={};
  if(particleProfile&&effectAssets.sourceMapHash!==particleMapHash)throw Error('Projectile particle source map mismatch');
  window.slicePreview.nativeParticleEffectStatus={supported:!!particleProfile,mapHash:particleMapHash,sourceMapHash:effectAssets.sourceMapHash||null,environmentResolved:false,surfaceEffectsResolved:false};
  const effectLayers=[...Object.values(effectAssets.effects).flatMap(e=>Object.values(e).flatMap(v=>v.layers)),...Object.values(effectAssets.flights||{}).flatMap(f=>f.layers),...Object.values(effectAssets.surfaces?.definitions||{}).flatMap(d=>d.layers)];
  for(const layer of effectLayers)for(const file of new Set([layer.texture,...(layer.shaderTextures||[]).filter(Boolean).map(t=>t.file)]))effectTextures[file]=texture(file,T.NoColorSpace);
  replayOverlays.explosions.setAssets(effectAssets,effectTextures);
  replayOverlays.flights.setAssets(effectAssets,effectTextures);
  const effectEnvironmentIndex=await load('native-effect-environments.json'),effectEnvironment=effectEnvironmentIndex.maps[particleMapHash];
  replayOverlays.explosions.setEnvironmentProfile(effectEnvironment);replayOverlays.flights.setEnvironmentProfile(effectEnvironment);
  nativeImpactScene?.setEnvironmentProfile(effectEnvironment);
  if(effectAssets.sourceMapHash)replayOverlays.explosions.setSurfaceSourceEvents((window.HaloHost||window.parent).HALO_REPLAY?.events||[],particleMapHash);
  window.slicePreview.nativeParticleEffectStatus.surfaceRoutesSupported=!!effectAssets.surfaces;
  window.slicePreview.nativeParticleEffectStatus.environmentResolved=!!(effectEnvironment?.complete&&effectEnvironment.allAir);
  const shotIndex=await load('native-shot-effects-index.json'),shotMapHash=(window.HaloHost||window.parent).HALO_REPLAY?.map.sha256||window.HALO_MAP.sourceMapHash,shotProfile=shotIndex.maps[shotMapHash];
  const shotAssets=shotProfile?await load(shotProfile.file):{weapons:{},projectiles:{},beams:{}},shotTextures={};
  const lightVolumeIndex=await load('projectile-light-volumes-index.json'),lightVolumeProfile=lightVolumeIndex.maps[shotMapHash];
  const lightVolumeAssets=lightVolumeProfile?await load(lightVolumeProfile.file):null,lightVolumeTextures={};
  if(lightVolumeAssets&&lightVolumeAssets.sourceMapHash!==shotMapHash)throw Error('Projectile light volume source map mismatch');
  await loadEffectTextureViews();const volumeSrgb=effectTextureSrgb(Object.values(lightVolumeAssets?.projectiles||{}).flatMap(entry=>entry.volumes).filter(volume=>!volume.unsupported),'light_volume_system');
  for(const entry of Object.values(lightVolumeAssets?.projectiles||{}))for(const volume of entry.volumes)if(!volume.unsupported)lightVolumeTextures[volume.texture]??=texture(volume.texture,volumeSrgb.get(volume.texture)?T.SRGBColorSpace:T.NoColorSpace);
  replayOverlays.lightVolumes.setAssets(lightVolumeAssets,lightVolumeTextures);
  if(shotProfile){const joins=nativeEffectTagJoins(shotAssets,shotMapHash);replayOverlays.weaponTags={...replayOverlays.weaponTags,...joins.weapons};replayOverlays.projectileTags={...replayOverlays.projectileTags,...joins.projectiles};}
  window.slicePreview.nativeShotEffectStatus={supported:!!shotProfile,mapHash:shotMapHash,sourceMapHash:shotAssets.sourceMapHash||null,beamRoutes:Object.keys(shotAssets.beams||{}).length,beamAnchorsResolved:false};
  for(const [file,colorSpace] of nativeEffectTextureBindings(shotAssets))shotTextures[file]=texture(file,colorSpace==='srgb'?T.SRGBColorSpace:T.NoColorSpace);
  for(const tex of Object.values(shotTextures)){tex.wrapS=T.RepeatWrapping;tex.wrapT=T.ClampToEdgeWrapping;}
  replayOverlays.nativeShots.setAssets(shotAssets,shotTextures,replayOverlays.weaponTags,(origin,direction,maximum)=>{const ray=new T.Raycaster(origin,direction,0,maximum),hit=ray.intersectObject(mapMesh)[0];return hit?hit.distance:maximum;});
  replayOverlays.setShotFireInputs(shotFireInputs,vehicleGunInputs);replayOverlays.nativeShots.barrelDepth=presentedBarrelDepth;replayOverlays.nativeShots.shotRay=presentedShotRay;replayOverlays.nativeShots.recordedHitPoint=recordedShotHitPoint;
  if((window.HaloHost||window.parent).HALO_REPLAY)replayOverlays.prepareShots((window.HaloHost||window.parent).HALO_REPLAY,shotAssets);
  if((window.HaloHost||window.parent).HALO_REPLAY)replayOverlays.localProjectiles=new LocalProjectiles((window.HaloHost||window.parent).HALO_REPLAY,shotAssets,(track,clock,order)=>(window.HaloHost||window.parent).HaloPlayback.sampleTrack(track,clock,{order,interpolate:true,interpolateAim:true,staleAfter:Infinity}),(a,b)=>{const origin=v(...a),delta=v(...b).sub(origin),length=delta.length();if(!length)return null;const direction=delta.divideScalar(length);
   // A machine stands in the map mesh at its baked pose, if at all: that surface is not where the machine is at the shot's tick
   // (the posed test below answers for it), so a hit on it is passed through.
   for(let pass=0,from=0;pass<6;pass++){const start=origin.clone().addScaledVector(direction,from);let hit;machineRaySkip=true;try{hit=new T.Raycaster(start,direction,0,length-from).intersectObject(mapMesh)[0];}finally{machineRaySkip=false;}if(!hit)return null;
    const baked=nativeMachineCollision()?.bakedDistance(start.toArray(),b)??null;if(baked!==null&&Math.abs(baked-hit.distance)<.02){from+=hit.distance+.01;if(from>=length)return null;continue;}
    return {position:hit.point.toArray(),normal:hit.face.normal.clone().transformDirection(hit.object.matrixWorld).toArray()};}
   return null;},replayOverlays.lightVolumes.tags());
  if(replayOverlays.localProjectiles){replayOverlays.localProjectiles.beginPass=()=>{barrelDepthPass=window.HaloPrototype?.barrelDepthPass===false?null:new Map();};replayOverlays.localProjectiles.endPass=()=>{barrelDepthPass=null;};}
  if(replayOverlays.localProjectiles)replayOverlays.localProjectiles.machines=(a,b,tick)=>nativeMachineCollision()?.segment(a,b,tick)??null;
  replayOverlays.localProjectiles?.setShotInputs(replayOverlays.shotInputs??[]);
  // Rebuilt projectile bodies (spikes, plasma bolts) are created where the engine creates them: the
  // same barrel-depth point the contrails start at, not the eye.
  if(replayOverlays.localProjectiles)replayOverlays.localProjectiles.nativeStart=(shot,finalOnly=false)=>{const {ray,velocity,final}=presentedShotRay(shot);if(finalOnly&&!final)return null;const depth=presentedBarrelDepth(shot);if(!depth||!Number.isFinite(depth.depth))return null;return {origin:contrailOrigin(ray,depth.depth,(o,d,m)=>replayOverlays.nativeShots.clipRay(v(...o),v(...d),m)).origin,velocity,final};};
  // The graphics/action producers must attest this exact map and native output
  // contract. Until available, existing unresolved counters remain explicit.
  const birthLighting=(window.HaloHost||window.parent).HaloNativeParticleLighting;
  if(birthLighting?.sourceMapHash===shotMapHash&&birthLighting.nativeInitialColorValidated===true&&typeof birthLighting.sampleBirth==='function'){
   const provider=context=>birthLighting.sampleBirth({...context,mapHash:shotMapHash});
   replayOverlays.flights.setInitialColorProvider(provider);replayOverlays.explosions.setInitialColorProvider(provider);
  }
  const beamState=(window.HaloHost||window.parent).HaloNativeBeamState;
  if(beamState?.sourceMapHash===shotMapHash&&beamState.nativeBeamStateValidated===true&&typeof beamState.sample==='function')replayOverlays.nativeShots.setBeamStateProvider(context=>beamState.sample({...context,mapHash:shotMapHash}));
  await bipedCollisionReady;
  if(shotProfile&&(window.HaloHost||window.parent).HALO_REPLAY){
   const mapShots={shots:(window.HaloHost||window.parent).HALO_REPLAY.shots||[],tracks:(window.HaloHost||window.parent).HALO_REPLAY.tracks||[],weapons:shotAssets.weapons,projectileAssets:bipedCollision?.projectiles??null,machineSegment:(a,b,tick)=>nativeMachineCollision()?.segment(a,b,tick)??null};
   nativeImpactScene?.setMapShotSource(mapShots);
   // The range overlay's pellet cones read the projectile conical spread from the impact dispatch (MapEffects.cs).
   replayOverlays.conicalSpreadOf=tagIndex=>{const d=nativeImpactScene?.dispatch;if(!d)return null;if(replayOverlays.conicalDispatch!==d){replayOverlays.conicalDispatch=d;replayOverlays.conicalByTag=new Map(d.projectiles.map(p=>[p.tagIndex,p.conicalSpread]));}return replayOverlays.conicalByTag.get(tagIndex)??null;};
   // Surface impacts start at the native firing rays: the recorded shots (replay-overlays.js
   // recordedShots) and the recorder shots; a round whose damage reached a unit (unitHit) leaves none, its pellets may.
   replayOverlays.onShotInputs=overlays=>{const recorded=overlays.recordedShots??mapShots.shots,rays=(overlays.recorderShots||[]).filter(s=>s.nativeRay);
    const rounds=overlays.localProjectiles?.mapRounds?.()??[];
    nativeImpactScene?.setMapShotSource(rays.length||rounds.length||recorded!==mapShots.shots?{...mapShots,shots:[...recorded,...rays],rounds}:mapShots);};
   replayOverlays.onShotInputs(replayOverlays);
  }
 }
 resolveMapShotSource();
  markStartupStage('weapon-profiles',{profiles:profiles.length});
  const locomotionBundle=await load('native-weapon-locomotion.json');
  // Standing turn-in-place clips (build-turn-locomotion.cjs) join the locomotion bundle: the same
  // graph and indices, their resources and each profile's turn_left/turn_right routes.
  const nativeTurns=await load('native-turn-locomotion.json').catch(()=>null);
  if(nativeTurns&&(nativeTurns.schema!=='native-turn-locomotion/v1'||nativeTurns.mapSha256!==locomotionBundle.mapSha256||nativeTurns.graphSha256!==locomotionBundle.graphSha256))throw Error('Native turn locomotion does not match the locomotion graph');
  const turnRoutes=new Map((nativeTurns?.profiles||[]).map(p=>[p.id,p.routes]));
  const nativeLocomotion=nativeTurns?{...locomotionBundle,resources:{...locomotionBundle.resources,...nativeTurns.resources},profiles:locomotionBundle.profiles.map(p=>({...p,routes:{...p.routes,...turnRoutes.get(p.id)}}))}:locomotionBundle;
  const nativeCrouch=await load('native-crouch-locomotion.json');
  if(nativeCrouch.schema!=='native-crouch-locomotion/v1'||nativeCrouch.mapSha256!==nativeLocomotion.mapSha256||nativeCrouch.graphSha256!==nativeLocomotion.graphSha256)throw Error('Native crouch locomotion does not match the locomotion graph');
  // Dual-class body resources (native-dual-wield.js) decode against the same installed graph.
  const nativeDual=await load('native-dual-locomotion.json');
  // Weapon IK points of the unit graphs (native-weapon-ik.js); absent from older asset archives.
  weaponIkTable=await load('native-weapon-ik.json').then(t=>t?.schema==='native-weapon-ik/v1'&&t.mapSha256===nativeLocomotion.mapSha256?t:null).catch(()=>null);
  // Living-hit flinch overlays (native-ping-flinch.js); absent from older asset archives.
  const nativePing=await load('native-ping-overlays.json').catch(()=>null);
  if(nativeDual.schema!=='native-dual-locomotion/v1'||nativeDual.mapSha256!==nativeLocomotion.mapSha256||nativeDual.graphSha256!==nativeLocomotion.graphSha256)throw Error('Native dual locomotion does not match the locomotion graph');
  // Death clips decode against the same installed graph as locomotion.
  const deathBundle=await load('native-death-animations.json');
  if(deathBundle.schema!=='native-death-animations/v1'||deathBundle.mapSha256!==nativeLocomotion.mapSha256)throw Error('Native death animations do not match the locomotion graph');
  // Damage tags that give death ping 6 (plain landing_dead), per installed map.
  const deathPingDamage=await load('death-ping-damage-effects.json');
  if(deathPingDamage.schema!=='death-ping-damage-effects/v1')throw Error('Death ping damage effect table required');
  const directionalTable=await load('directional-damage.json');
  if(directionalTable.schema!=='halo3-directional-damage/v1')throw Error('Directional damage table required');
  directionalDamage={map:directionalTable.maps[window.HALO_MAP.sourceMapHash]??null,
   table:(r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(directionalTable.transitionTable)),starts:null,startsKey:null,memory:new Map(),blobMemory:new Map(),last:null,viewers:new Map()};
  // Periodic function table and random unit vectors used by camera shake (halo3.dll 18089DE70/18078CE10).
  damageResponse.tables=decodePlayerEffectTables(await load('player-effect-tables.json'));
  damageResponse.firing=await load('native-firing-responses.json');
  // Damage effects of body-clip effect events (hammer swing), merged by animation name (masterchief and dervish graphs carry the same combat:hammer:melee_lunge row).
  {const t=await load('native-detonation-damage-effects.json').catch(()=>null);if(t?.schema==='halo3-detonation-damage-effects/v1')damageResponse.detonationDamage=t;}
 {const t=await load('native-animation-damage-effects.json').catch(()=>null);if(t?.schema==='halo3-animation-damage-effects/v1'){const byAnimation=new Map();for(const rows of Object.values(t.graphs))for(const [name,list] of Object.entries(rows))if(!byAnimation.has(name))byAnimation.set(name,list);damageResponse.animationDamage={byAnimation,framesPerSecond:t.animationFramesPerSecond};}}
  deathAnimations={bundle:deathBundle,deathPingDamage,evaluator:new NativeBodyEvaluator(nativeLocomotion.graph,deathBundle.resources),
   defaults:{nodes:nativeLocomotion.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex})),poses:nativeLocomotion.defaults.map(n=>({p:new T.Vector3(n.Translation.X,n.Translation.Y,n.Translation.Z),q:new T.Quaternion(n.Rotation.X,n.Rotation.Y,n.Rotation.Z,n.Rotation.W),s:n.Scale}))}};
  deathAnimations.physics=spartanPhysics;
  // Elite corpses: elite/dervish graph bundle (mp_elite.model -> dervish.jmad), audited per map.
  const eliteDeath=await load('elite-death-animations.json').catch(()=>null),eliteAudit=eliteDeath?.mapAudit?.[window.HALO_MAP.sourceMapHash];
  deathAnimations.eliteStatus=!eliteDeath?'elite-death-bundle-unavailable':eliteDeath.schema!=='native-death-animations/v1'||eliteDeath.species!=='elite'?'elite-death-bundle-schema-mismatch'
   :eliteAudit!=='same'&&eliteAudit!=='source'?'elite-death-bundle-map-unaudited':!elitePhysics?'elite-physics-profile-unavailable':'ready';
  deathAnimations.elite=deathAnimations.eliteStatus!=='ready'?null:{bundle:eliteDeath,deathPingDamage,physics:elitePhysics,evaluator:new NativeBodyEvaluator(eliteDeath.graph,eliteDeath.resources),
   defaults:{nodes:eliteDeath.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex})),poses:eliteDeath.defaults.map(n=>({p:new T.Vector3(n.Translation.X,n.Translation.Y,n.Translation.Z),q:new T.Quaternion(n.Rotation.X,n.Rotation.Y,n.Rotation.Z,n.Rotation.W),s:n.Scale}))}};
  corpsePlans=null;corpsePlanReplay=null;
  const animationSources=new Map();
  for(const profile of profiles){const [body,world,arms,firstPerson,animations]=await Promise.all(['body','world','arms','firstPerson','animations'].map(k=>load(profile.assets[k])));warmModelTextures(world);warmModelTextures(arms);warmModelTextures(firstPerson);weaponBundles.set(profile.id,{profile,body,world,arms,firstPerson,fp:null,fpGun:null,library:new OriginalAnimations(animations,profile).setNativeLocomotionBundle(nativeLocomotion).setNativeCrouchLocomotion(nativeCrouch).setNativeDualLocomotion(nativeDual).setNativePingOverlays(nativePing)});animationSources.set(profile.id,animations);}
  animationBeta.profileCount=weaponBundles.size;
  for(const bundle of weaponBundles.values())bundle.library.libraries=new Map([...weaponBundles].map(([id,b])=>[id,b.library]));
  eliteWeaponBundles.clear();
  if(embedded&&window.HaloPrototype?.eliteFirstPerson!==false&&(window.HaloHost||window.parent).HALO_REPLAY?.tracks?.some(t=>recordedAppearance(t)?.model===1))try{
   const species=await loadSpeciesFirstPerson(load,profiles,'elite');
   for(const [id,route] of species?.profiles??[]){
    const base=weaponBundles.get(id),firstPerson=route.firstPerson?await load(route.firstPerson):base.firstPerson;
    eliteWeaponBundles.set(id,{profile:base.profile,species:'elite',body:base.body,world:base.world,arms:species.hands,firstPerson,fp:null,fpGun:null,
     library:new OriginalAnimations(speciesAnimationData(animationSources.get(id),route.clips),base.profile).setNativeLocomotionBundle(nativeLocomotion).setNativeCrouchLocomotion(nativeCrouch).setNativeDualLocomotion(nativeDual).setNativePingOverlays(nativePing)});
   }
   for(const bundle of eliteWeaponBundles.values())bundle.library.libraries=new Map([...weaponBundles].map(([id,b])=>[id,(eliteWeaponBundles.get(id)??b).library]));
   window.slicePreview.eliteFirstPerson={status:species?'ready':'archive-has-no-species-index',profiles:eliteWeaponBundles.size};
  }catch(error){eliteWeaponBundles.clear();console.error('Elite first-person assets failed',error);window.slicePreview.eliteFirstPerson={status:'failed',reason:String(error?.message??error)};}
  animationSources.clear();
  markStartupStage('native-capture-seats');
  // The first composed frame (embed-boot.js HaloEmbedFrame): everything above ran without it.
  if(embedded){const waitedAt=performance.now();await window.HaloEmbedFrame;window.slicePreview.firstFrameWaitMs=performance.now()-waitedAt;}
  const slice=embedded?(window.HaloHost||window.parent).HaloAnimatedInput.frame:await fetch('slice.json').then(r=>r.json());data=slice;activateWeapon(data.weaponProfile);
   const armorIndex=await load('armor-customization-index.json'),armorFile=armorIndex.maps?.[mapData.sourceMapHash];
   armorCustomization=armorFile?await load(armorFile):null;
   if(armorCustomization&&armorCustomization.sourceMapHash!==mapData.sourceMapHash)throw Error('Armor customization map mismatch');
   const emblemIndex=await load('emblems-index.json');
   emblemAtlas=emblemIndex.entries?.[mapData.sourceMapHash]??null;
   if(emblemAtlas){
    emblemTexture=modelTexture(emblemAtlas.file,T.NoColorSpace);
    emblemTexture.wrapS=emblemTexture.wrapT=T.ClampToEdgeWrapping;
    emblemTexture.minFilter=emblemTexture.magFilter=T.LinearFilter;
    emblemTexture.generateMipmaps=false;
   }
   // MCC host emblems by XUID for the shoulder decals and the scoreboard's GUI emblems (slot 72).
   {
    const replay=(window.HaloHost||window.parent).HALO_REPLAY,identifiers=[...(replay?.players??[]).map(p=>p.identifier),...(replay?.roster??[]).map(p=>p.identifier),...(replay?.tracks??data.tracks??[]).map(t=>t.playerId)];
    const loaded=await loadMccEmblems(identifiers);mccEmblems=loaded.entries;nativeScoreboard.setMccEmblems(mccEmblems);
    window.slicePreview.mccEmblemStatus={status:loaded.status,players:[...mccEmblems].map(([id,e])=>({id,status:e.status,reason:e.reason??null,report:e.report??null,record:e.record??null}))};
   }
   // Maps without their own export reuse the audited byte-identical Armory geometry with map-local tag ids.
   const armorMeshIndex=await load('armor-mesh-index.json'),spartanRoute=armorMeshIndex.spartanRoutes?.[mapData.sourceMapHash];
   const armorMeshFile=armorMeshIndex.maps?.[mapData.sourceMapHash]??(spartanRoute?armorMeshIndex.maps?.[spartanRoute.sharedGeometrySourceMapHash]:undefined);
   armorMeshSource=armorMeshFile?await load(armorMeshFile):null;
   if(armorMeshSource&&spartanRoute&&!armorMeshIndex.maps?.[mapData.sourceMapHash])armorMeshSource=resolveSpartanArmorMapSource(mapData.sourceMapHash,spartanRoute,armorMeshSource,'body');
   if(armorMeshSource&&armorMeshSource.sourceMapHash!==mapData.sourceMapHash)throw Error('Armor mesh map mismatch');
   const armorGearFile=armorMeshIndex.gearMaps?.[mapData.sourceMapHash]??(spartanRoute?armorMeshIndex.gearMaps?.[spartanRoute.sharedGeometrySourceMapHash]:undefined);
   armorGearSource=armorGearFile?await load(armorGearFile):null;
   if(armorGearSource&&spartanRoute&&!armorMeshIndex.gearMaps?.[mapData.sourceMapHash])armorGearSource=resolveSpartanArmorMapSource(mapData.sourceMapHash,spartanRoute,armorGearSource,'gear');
   if(armorGearSource&&armorGearSource.sourceMapHash!==mapData.sourceMapHash)throw Error('Armor gear map mismatch');
   const eliteArmorMeshFile=armorMeshIndex.eliteMaps?.[mapData.sourceMapHash];
   eliteArmorMeshSource=eliteArmorMeshFile?await load(eliteArmorMeshFile):null;
   window.slicePreview.armorCustomizationStatus={sourceMapHash:armorCustomization?.sourceMapHash??null,regions:armorCustomization?.characters?.map(c=>[c.name,c.regions.length])??[],meshCount:armorMeshSource?.meshes?.filter(Boolean).length??0,gearMeshCount:armorGearSource?.meshes?.filter(Boolean).length??0,eliteMeshCount:eliteArmorMeshSource?.meshes?.filter(Boolean).length??0,status:armorMeshSource?'authored-spartan-variants-available':eliteArmorMeshSource?'authored-elite-variants-available':armorCustomization?'authored-selectors-mapped; variant meshes unavailable':'source-customization-unavailable'};
   await syncNativeCapturedPoses(data.nativePoseIdentity);
   const seatMapHash=mapData.sourceMapHash,filmMapHash=data.nativePoseIdentity?.mapSha256;
   supportAnimations=await SupportAnimations.load(seatMapHash);
   window.slicePreview.vehicleSeatResourceStatus={status:'pending',mapSha256:seatMapHash,reason:'Map-bound seat profile discovery'};
   try{
    if(filmMapHash&&filmMapHash!==seatMapHash)throw Error('Film/map seat profile identity mismatch');
    vehicleSeats=await VehicleSeats.load(seatMapHash);
    window.slicePreview.vehicleSeatResourceStatus=vehicleSeats?
     {status:'ready',mapSha256:seatMapHash,reason:null}:
     {status:'pending',mapSha256:seatMapHash,reason:'Map seat profile has not been extracted'};
   }catch(error){vehicleSeats=null;window.slicePreview.vehicleSeatResourceStatus={status:'failed',mapSha256:seatMapHash,reason:String(error?.message??error)};}
  markStartupStage('actor-models',{actors:embedded?16:data.tracks.length,weaponProfiles:weaponBundles.size});
  const campaignChiefIndex=await load('chief-campaign-model-index.json');
  const campaignChiefEntry=campaignChiefIndex.maps?.[mapData.sourceMapHash];
  for(const bundle of firstPersonBundles())bundle.library.setNativeRouteAvailability(campaignChiefEntry?.animationRoutes??null);
  const bodyBase=campaignChiefEntry
   ?resolveCampaignChiefMapSource(mapData.sourceMapHash,campaignChiefEntry,await load(campaignChiefEntry.body)).body
   :weaponBundles.values().next().value.body;
  if(campaignChiefEntry)warmModelTextures(bodyBase);
  window.slicePreview.chiefModelStatus={sourceMapHash:mapData.sourceMapHash,
   status:campaignChiefEntry?'installed-campaign-chief-body':'multiplayer-weapon-body',
   meshes:bodyBase.meshes.length,bones:bodyBase.bones.length};
  const armorBaseData=armorMeshSource?armorModelData(bodyBase,baseArmorMeshes(bodyBase,armorMeshSource)):null;
  spartanBodyBase=bodyBase;spartanBodyData=armorBaseData??bodyBase;
  const firstPersonShieldResolution=resolveModelShieldSettings(shieldAssets,window.HALO_MAP.sourceMapHash,bodyBase.tag,'firstPerson');
  firstPersonShieldSettings=firstPersonShieldResolution.settings;
  firstPersonShieldTag=firstPersonShieldSettings?.tag??null;
  firstPersonShieldNoise=firstPersonShieldSettings?[texture(firstPersonShieldSettings.noise1.file,T.SRGBColorSpace),texture(firstPersonShieldSettings.noise2.file,T.SRGBColorSpace)]:[];
  window.slicePreview.nativeShieldStatus.firstPerson={supported:firstPersonShieldResolution.supported,reason:firstPersonShieldResolution.reason,modelTag:bodyBase.tag,sourceTag:firstPersonShieldTag};
  const eliteIndex=await load('elite-model-index.json'),eliteFiles=eliteIndex.maps?.[mapData.sourceMapHash];
  const campaignEliteIndex=eliteFiles?null:await load('elite-campaign-model-index.json');
  const campaignEliteFiles=campaignEliteIndex?.maps?.[mapData.sourceMapHash];
  eliteTurretPose=null;eliteBodyActions=null;
  if(eliteFiles||campaignEliteFiles){
   const files=eliteFiles??campaignEliteFiles;
   const [sourceBody,sourcePoses]=await Promise.all([load(files.body),load(files.poses)]);
   const {body:eliteBody,poses:elitePoseSource}=eliteFiles
    ?resolveEliteMapSource(mapData.sourceMapHash,eliteFiles,sourceBody,sourcePoses)
    :resolveCampaignEliteMapSource(mapData.sourceMapHash,campaignEliteFiles,sourceBody,sourcePoses);
   {const base=prepareEliteBodyPose(eliteBody,elitePoseSource),eliteCrouch=await load('elite-crouch-poses.json');
    if(eliteCrouch.schema!=='halo3-elite-crouch-poses/v1')throw Error('Elite crouch poses required');
    // Campaign-source Elites are outside the crouch audit and keep the combat-only bundle.
    eliteReferencePose=eliteCrouch.sourceMapHash===base.sourceMapHash||eliteCrouch.mapAudit?.[base.sourceMapHash]==='same'?prepareEliteCrouchPose(eliteBody,base,eliteCrouch):base;}
   // Multiplayer Elite body actions and walk/run gait (build-elite-body-actions.cjs), audited per map.
   // Gait attaches before the turret pose copies the combat clips.
   if(eliteFiles){
    const actions=await load('elite-body-actions.json').catch(()=>null),audit=actions?.mapAudit?.[mapData.sourceMapHash];
    const status=!actions?'bundle-unavailable':audit!=='same'&&audit!=='source'?'map-unaudited':'ready';
    if(status==='ready')eliteBodyActions=new EliteBodyActions(actions);
    window.slicePreview.eliteBodyActionStatus={status,gait:status==='ready'?attachEliteGait(eliteReferencePose,actions.gait):null};
   }
   const turretIndex=await load('elite-turret-index.json'),turretEntry=turretIndex.maps?.[mapData.sourceMapHash];
   if(turretEntry){
    const turretSource=await load('elite-icebox-turret-poses.json');
    if(turretIndex.sharedPoseSourceMapHash!==turretSource.sourceMapHash)throw Error('Elite turret shared source mismatch');
    eliteTurretPose=prepareEliteTurretPose(eliteBody,turretSource,{...turretEntry,sourceMapHash:mapData.sourceMapHash},eliteReferencePose);
   }
   if(eliteArmorMeshSource)eliteArmorMeshSource=resolveEliteVariantMapSource(
    mapData.sourceMapHash,armorMeshIndex.eliteRoutes?.[mapData.sourceMapHash],eliteArmorMeshSource,eliteBody);
   eliteBodyData=eliteArmorMeshSource?prepareEliteArmorBase(eliteBody,eliteArmorMeshSource):eliteBody;
   warmModelTextures(eliteBodyData);
  }
  if(eliteArmorMeshSource&&!eliteBodyData)throw Error('Elite armor variants require a source base model');
  window.slicePreview.eliteModelStatus={sourceMapHash:mapData.sourceMapHash,status:eliteBodyData?(eliteArmorMeshSource?'source-film-variants-available':'source-base-available'):'map-source-unavailable',
   meshes:eliteBodyData?.meshes.length??0,bones:eliteBodyData?.bones.length??0,pose:eliteReferencePose?'installed source clips; film phase reconstructed':null};
  const thirdPersonShieldStatus={};
  for(const [kind,body] of [['spartan',bodyBase],['elite',eliteBodyData]]){
   if(!body)continue;
   const resolution=resolveModelShieldSettings(shieldAssets,window.HALO_MAP.sourceMapHash,body.tag,'thirdPerson');
   actorShieldProfiles[kind]=resolution.supported?{settings:resolution.settings,noise:[texture(resolution.settings.noise1.file,T.SRGBColorSpace),texture(resolution.settings.noise2.file,T.SRGBColorSpace)]}:null;
   thirdPersonShieldStatus[kind]={supported:resolution.supported,reason:resolution.reason,modelTag:body.tag,sourceTag:resolution.settings?.tag??null,binding:resolution.supported?(shieldAssets?.models?.find(m=>m.tag===body.tag)?.thirdPerson?'model-override':'authored-global-default'):null};
  }
  window.slicePreview.nativeShieldStatus.thirdPerson=thirdPersonShieldStatus;
  // Every recorded unit lifetime that exists at once needs a rig: living
  // players plus corpses until their recorded deletion (up to 28 in the
  // reference films, e.g. Construct 93aa65da at clock 8183).
  const replayForPool=(window.HaloHost||window.parent).HALO_REPLAY,bodyPool=Math.max(16,replayForPool&&HaloPlayback.maxConcurrentBodies?HaloPlayback.maxConcurrentBodies(replayForPool):0);
  const actorTracks=embedded?Array.from({length:bodyPool},(_,i)=>data.tracks[i]||data.tracks[0]):data.tracks;
  animationBeta.baselineWorldRigs=actorTracks.length*weaponBundles.size;
  for(const track of actorTracks){const kind=selectActorBodyKind(track,data.clock??data.start,data.order??Infinity),rig=createActorBodyRig(kind),guns=new Map();const lab=label(track.name,track.id===data.focusTrack?'#a4e2d4':'#e5edf5');scene.add(lab);const flash=new T.Mesh(new T.IcosahedronGeometry(1,0),new T.MeshBasicMaterial({color:0xffed9a}));scene.add(flash);const actor={rig,rigVariant:kind,rigVariants:new Map([[kind,{rig,shield:null,camo:null}]]),gun:null,guns,track,label:lab,flash};actor.gun=ensureActorGun(actor,data.actorWeapons?.[track.id]?.id??data.weaponProfile?.id);actors.push(actor);}
  markStartupStage('model-textures',{textures:textures.size});
  await Promise.all(texturePromises);
  for(const bundle of firstPersonBundles())attachFirstPersonShield(bundle);
  markStartupStage('actor-effects-bounds');
 for(const actor of actors){const profile=actorShieldProfiles[actor.rigVariant];if(profile){actor.shield=attachNativeShield(actor.rig,nativeShieldMaterial(profile.settings,...profile.noise));actor.rig.armorShield=actor.shield;actor.rigVariants.get(actor.rigVariant).shield=actor.shield;}}
 for(const actor of actors){actor.capsule=createPlayerCapsule();scene.add(actor.capsule.root);const profile=actorShieldProfiles[actor.rigVariant];if(profile)actor.capsuleShield=attachNativeShield(actor.capsule,nativeShieldMaterial(profile.settings,...profile.noise));if(camoPass){actor.camo=camoPass.attach(actor.rig);actor.rig.armorCamo=actor.camo;actor.rigVariants.get(actor.rigVariant).camo=actor.camo;actor.capsuleCamo=camoPass.attach(actor.capsule);}}
 betaCamoReady=true;
 if(camoPass)for(const bundle of firstPersonBundles()){if(bundle.fp){bundle.camoArms=camoPass.attach(bundle.fp);bundle.camoWeapon=camoPass.attach(bundle.fpGun);}attachFirstPersonLeftCamo(bundle);}
 // Bounds affect source-mesh submission only; roots still drive every update.
 for(const actor of actors){prepareActorBounds(actor.rig.root);prepareActorBounds(actor.capsule.root);preparePlayerNameBounds(actor.capsule.root.children.filter(mesh=>mesh.isSkinnedMesh));}
 for(const bundle of firstPersonBundles())if(bundle.fp){prepareActorBounds(bundle.fp.root);prepareActorBounds(bundle.fpGun.root);}
 if(embedded&&(window.HaloHost||window.parent).HALO_REPLAY&&window.HaloPrototype?.prewarmRecordedFirstPerson!==false){
  markStartupStage('first-person-source-variants');
  window.slicePreview.firstPersonPrewarm=await prewarmRecordedFirstPerson((window.HaloHost||window.parent).HALO_REPLAY,embedded.profileTags);
 }
 if(embedded&&(window.HaloHost||window.parent).HALO_REPLAY&&window.HaloPrototype?.prewarmRecordedEnvironment!==false){
  markStartupStage('environment-source-variants');
  window.slicePreview.environmentPrewarm=await prewarmRecordedEnvironment((window.HaloHost||window.parent).HALO_REPLAY,replayOverlays?.environment);
 }
 if(embedded&&(window.HaloHost||window.parent).HALO_REPLAY&&window.HaloPrototype?.prewarmRecordedWeapons!==false){
  markStartupStage('ground-weapon-source-variants');
  const replay=(window.HaloHost||window.parent).HALO_REPLAY,startedAt=performance.now();
  await replayOverlays?.groundWeapons.prepareRecordedSources(replay.map.sha256,replay.groundWeapons?.objects||[]);
  window.slicePreview.groundWeaponPrewarm={sources:replayOverlays?.groundWeapons.templates.size??0,retainedInstances:replayOverlays?.groundWeapons.inactiveInstances.length??0,durationMs:performance.now()-startedAt};
 }
 if(embedded&&window.HaloPrototype?.prewarmRecordedVehicles!==false){
  markStartupStage('vehicle-source-variants');
  await replayOverlays?.vehicles.prepare();
  window.slicePreview.vehiclePrewarm=replayOverlays?.vehicles.prewarmStatus??null;
 }
 window.addEventListener('pagehide',()=>{for(const actor of actors){actor.capsuleShield?.dispose();actor.capsule.dispose();}},{once:true});
 $('name').textContent=data.tracks.find(t=>t.id===data.focusTrack).name;$('source').textContent=`Film clock ${data.start}\u2013${data.end} \u00b7 ${(data.start/60).toFixed(1)}\u2013${(data.end/60).toFixed(1)} s \u00b7 60 Hz`;
 $('loading').remove();if(embedded){playing=false;view=data.orbitCamera?'orbit':data.followCamera?'follow':data.mode==='death'?'third':'first';time=data.clock/60;assignReplayActors(data.tracks);}
  const initialView=new URLSearchParams(location.search).get('view');if(['third','first','orbit'].includes(initialView))setView(initialView);resize();markStartupStage('initial-scene-compile');scheduleFirstPersonWarm();await compilePreparedScene(!!embedded);markStartupStage('complete');window.slicePreview.ready=true;window.HaloEmbedPreload?.release();
 window.slicePreview.setReplayFrame=frame=>{if(!embedded)throw Error('Not an embedded renderer');hasReplayFrame=true;data=frame;if(frame.preparationRequired&&frame.playerModels!==false&&frame.nativePoseIdentity&&!physicsBake&&!physicsBackendPending)queueMicrotask(()=>ensurePhysicsBackend((window.HaloHost||window.parent).HALO_REPLAY).catch(()=>{}));
  const frameMapHash=frame.nativePoseIdentity?.mapSha256??mapData.sourceMapHash;
  if(frameMapHash!==mapData.sourceMapHash)window.slicePreview.vehicleSeatResourceStatus={status:'failed',mapSha256:frameMapHash,
   reason:'Frame map does not match loaded seat/map scene; reload required'};
  else if(window.slicePreview.vehicleSeatResourceStatus?.status!=='failed'||window.slicePreview.vehicleSeatResourceStatus.mapSha256!==frameMapHash)
   window.slicePreview.vehicleSeatResourceStatus=vehicleSeats?
    {status:'ready',mapSha256:frameMapHash,reason:null}:
    {status:'pending',mapSha256:frameMapHash,reason:'Map seat profile has not been extracted'};
  syncNativeCapturedPoses(frame.nativePoseIdentity);time=frame.clock/60;view=frame.orbitCamera?'orbit':frame.followCamera?'follow':frame.mode==='death'?'third':'first';playing=false;assignReplayActors(frame.tracks);resize();};
 // Multi-view tile (multi-view.js): another player's first-person view of the tick already presented,
 // drawn into the same canvas for the parent to copy. It uses the presented view's exposure state
 // (exposureHold) and publishes no presentation event. The presented frame's data, clock and view
 // are restored; the caller submits its own frame straight afterwards, which redraws the canvas.
 window.slicePreview.worldTick=()=>worldTick.snapshot();window.slicePreview.objectLighting=()=>localWorld?.authoredPlayback?.objects?.status??null;
 window.slicePreview.drawTile=(frame,options=null)=>{
  if(!embedded||!hasReplayFrame||!data||window.slicePreview.pending||!localWorld?.scene||!localWorld.authoredPlayback?.view)return false;
  const saved={data,time,view,nativeViewOnly};tileDraw=true;
  // Reuse the presented tick's posed world when this tile is another view of exactly that tick.
  // draw() asks worldTick whether this tile is another view of the presented tick (tileReuse is set there).
  tileReuse=false;
  // Tiles are drawn after the presented view (animated-beta.js), so the presented view's published
  // state (slicePreview data properties, the stage class) is restored once the tile is drawn.
  const published=Object.getOwnPropertyDescriptors(window.slicePreview),started=performance.now();let reused=false;
  hud.sideLayers=false;hud.omitShield=nativeTileShieldLive();tileFpCapture=options?.fpCapture===true;tileHudOnly=options?.hudOnly===true;
  try{data=frame;time=frame.clock/60;view=frame.mode==='death'?'third':'first';assignReplayActors(frame.tracks);if(!syncPreviewViewport())return false;draw();reused=tileReuse;return !window.slicePreview.pending;}
  catch(error){published.tileError={value:error.message,writable:true,enumerable:true,configurable:true};return false;}
  finally{tileDraw=false;nativeViewOnly=saved.nativeViewOnly;tileFpCapture=false;tileHudOnly=false;tileReuse=false;hud.sideLayers=true;hud.omitShield=false;data=saved.data;time=saved.time;view=saved.view;
   for(const key of Object.keys(window.slicePreview))if(!(key in published))delete window.slicePreview[key];
   for(const [key,descriptor]of Object.entries(published))if('value'in descriptor)window.slicePreview[key]=descriptor.value;
   stage.classList.toggle('first-person',saved.view==='first');
   const tiles=window.slicePreview.tiles,ms=performance.now()-started;
   window.slicePreview.tiles=tiles&&tiles.clock===frame.clock?{clock:frame.clock,count:tiles.count+1,drawMs:tiles.drawMs+ms,reused:tiles.reused+(reused?1:0)}:{clock:frame.clock,count:1,drawMs:ms,reused:reused?1:0};
   // Per-tile draw records with the phase timings (HaloPrototype.drawPhaseTimings), for the multi-view profile.
   if(tileDrawPhases){tileDrawRecords.push({clock:frame.clock,ms,reused,phases:tileDrawPhases});if(tileDrawRecords.length>64)tileDrawRecords.shift();tileDrawPhases=null;}
   window.slicePreview.tileDraws=tileDrawRecords;
   window.slicePreview.pending=null;}
 };
 window.slicePreview.preparePhysics=preparePhysics;
 // Stage 2 step 2: the support world the worker's poses must match (frame-boot.js ships the placed-object triangles).
 // The support the worker needs (frame-boot.js publishSupport): the placed-object model set, exported once per
 // model kind (actor-pose-host.js exportEnvironmentModels); the worker places the instances itself each tick.
 window.slicePreview.environmentSupport=()=>{const hook=mapMesh.userData.environmentTriangles;return {hasTriangles:typeof hook==='function',signature:typeof hook==='function'?environmentModelsSignature(replayOverlays?.environment?.models):'none'};};
 window.slicePreview.exportEnvironmentSupport=()=>exportEnvironmentModels(replayOverlays?.environment?.models);
 // Device machines as player support (actor-pose.js nativeMotionEntry): the sim worker rebuilds the rows from this export.
 window.slicePreview.machineSupportKey=()=>machineSupportKey();
 window.slicePreview.exportMachineSupport=()=>{const placed=placedPhysicsSupport(),crates=crateTriangleExport(),rows=machineSupportRows()?exportMachineCollision(machineScene):null;if(!rows&&!placed&&!crates)return null;const out=rows??{rows:[]};if(rows)out.physics=machineCollision.exportPhysics();if(placed)out.placed={positions:placed.positions,key:placed.key};if(crates)out.crates=crates;return out;};
window.slicePreview.placedSupport=()=>placedSupportState?.status??null;
 window.slicePreview.poseWorker=workerPoseStats;
 window.slicePreview.weaponIk=()=>({...weaponIkStats,loaded:!!weaponIkTable,actors:actors.filter(a=>a.track&&a.weaponIk).map(a=>({trackId:a.track.id,...a.weaponIk}))});
 // Native player motion in the worker (frame-boot.js schedule/onmessage): the watched lives and the shipped rows.
 window.slicePreview.nativeMotionTracks=()=>actorPose.nativeMotionTracks();
 window.slicePreview.nativeMotionPoseOffsets=(trackId,from,to)=>actorPose.nativeMotionPoseOffsets(trackId,from,to);
 window.slicePreview.acceptNativeMotion=shipment=>actorPose.acceptNativeMotion(shipment);
 window.slicePreview.nativeMotionStats=actorPose.motionStats;
 // Diagnostic: a life's simulated rows for ticks [from, to] (this realm's own simulation, filled to `to`), to hold against MCC's unit.
 // Diagnostic: the player support world's triangles around a point: {map, objects} counts and the objects' bounds.
 window.slicePreview.firstPersonNode=i=>{camera.updateMatrixWorld();const inv=camera.matrixWorld.clone().invert();for(const b of firstPersonBundles()){if(!b.fp?.root.visible)continue;const o=b.fp.bones[i];if(!o)return null;const v=new T.Vector3().setFromMatrixPosition(o.matrixWorld).applyMatrix4(inv);return {name:o.name,profile:b.profile?.id,p:[-v.z,-v.x,v.y]};}return null;};
 window.slicePreview.supportTriangles=(center,radius)=>{const c=actorPose.livingCollision(),box=new T.Box3().setFromCenterAndSize(new T.Vector3(...center),new T.Vector3(2*radius,2*radius,2*radius));let all=0,objects=0;const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];c.tree.queryTriangles(box,()=>{all++;});const hook=c.mesh.userData.environmentTriangles;hook?.(box,(p,q,r)=>{objects++;for(const x of [p,q,r]){const v=[x.x,x.y,x.z];for(let i=0;i<3;i++){lo[i]=Math.min(lo[i],v[i]);hi[i]=Math.max(hi[i],v[i]);}}});return {hook:typeof hook==='function',map:all-objects,objects,lo,hi};};
 window.slicePreview.nativeMotionRows=(trackId,from,to)=>{const track=(window.HaloHost||window.parent).HALO_REPLAY?.tracks?.find(t=>t.id===trackId);if(!track)return null;const entry=actorPose.nativeMotionEntry(track);if(entry.error)return {error:entry.error};const m=entry.motion,last=Math.min(to,entry.last);if(m.hosted||m.live!=null)return {error:'not readable now'};m.fill(last);const rows=[];for(let t=Math.max(from,m.begin);t<=last;t++){const s=m.stateAt(t);if(s)rows.push([t,...s.position,...s.velocity,s.airborne?1:0]);}return {rows,lunges:m.melee?.list??null};};
 // Multi-view diagnostics (11-25 "other players' UIs blink", "jumping causes issues"): per tile HUD send and per tile camera source.
 window.slicePreview.nativeTileHudLog=nativeTileHudLog;window.slicePreview.nativeTileHudState=nativeTileHudState;window.slicePreview.nativeTileMotionLog=nativeTileMotionLog;window.slicePreview.nativeTileArmsSkipLog=nativeTileArmsSkipLog;window.slicePreview.nativeTileArmsSentLog=nativeTileArmsSentLog;
 window.slicePreview.physicsPreparationIdentity=()=>physicsBakeIdentity;
 window.slicePreview.cancelPreparation=cancelPreparation;
 window.slicePreview.missingPreparedDeaths=missingPreparedDeaths;
 window.addEventListener('pagehide',()=>physicsBake?.dispose(),{once:true});
 if(embedded)(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready'));
 let last=performance.now();function frame(now){const dt=Math.min(.08,(now-last)/1000);last=now;if(playing)time=(time+dt*+$('speed').value)%10;draw();requestAnimationFrame(frame);}if(!embedded)requestAnimationFrame(frame);
}catch(e){resolveMapShotSource();window.slicePreview.error=e.message;if($('loading'))$('loading').textContent='Preview could not load: '+e.message;$('error').textContent=e.stack;console.error(e);if(embedded)(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready'));}





