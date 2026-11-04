import {ModelGeometryPool} from './prototype-character-resources.js';
import {supportWeaponCamera} from './support-weapon-camera.js';
import {playerNameSphere,preparePlayerNameBounds} from './player-name-targeting.mjs';
import '../halo3-player-navpoints.js';
import '../halo3-objective-navpoints.js';
import {DrawPhaseTimings} from './draw-phase-timings.js';
import {createFramePixelBeacon} from './frame-pixel-beacon.mjs';
﻿import {updateModelWorld} from './model-world-matrices.js';
import * as T from './three.module.js';
import {installRetainedTraversal} from './retained-traversal.js';
import {prepareActorBounds} from './animated-bounds.js';
import {PreparationScheduler} from './preparation-scheduler.js';
import {currentDeathDescriptors,deathPreparationKey} from './preparation-window.js';
import { applyOrbitCamera } from './orbit-camera.js';
import { renderedCamera, frameIdentityCamera, presentedFrameIdentity } from './rendered-camera.mjs';
import { FirstPersonForegroundPass } from './first-person-foreground-pass.js';
import { H3EK_FIRST_PERSON_BODY_GATES } from './native-first-person-partition.mjs';
import { NativeFirstPersonBody } from './native-first-person-body.js';
import { NativeMachineScene } from './native-machine-scene.js';
import { OriginalAnimations, animationReuseStats, nativeFirstPersonBlendWeight } from './animations.js';
import { dualHands, mergeFirstPersonHands, mirroredLeftGun } from './native-dual-wield.js';
import {weaponLightingImports} from './shared-firing-inputs.js';
import { sampleDualHand } from './native-dual-hand-actions.js';
import { recordedMotion } from './recorded-motion.js';
import { PlaybackGroundingTimeline, playerCollisionWorld, playerGroundingProfile } from './playback-grounding.js';
import { BodyPoseHistory, historicalBodySample } from './body-pose-history.js';
import { VehicleSeats } from './vehicle-seats.js';
import {SHRINE_MONGOOSE_GRIP_TICKS,sampleShrineMongooseGrip} from './vehicle-grip-diagnostic.mjs';
import { recordedDeathMotion } from './recorded-reactions.js';
import { sampleAmmo } from './ammo.js';
import { AssaultRifleCompass } from './assault-rifle-compass.js';
import { FirstPersonHud } from './hud.js';
import { NativeScoreboardScreen } from './native-scoreboard-screen.js';
import { ObserverNameplate } from './observer-nameplate.js';
import { damageResponseStarts,DamageResponsePlayback,applyCameraEffect,screenFlashLayers,decodePlayerEffectTables } from './damage-response.js';
import { directionalDamageStarts,sampleDirectionalArrows } from './directional-damage-arrows.js';
import { sampleDirectionalBlobs } from './directional-damage-blobs.js';
import { resolveSpartanArmorMapSource } from './armor-spartan-map-source.js';
import { enemyUnderAim } from './targeting.js';
import { nativeCrosshairState, needsCrosshairReconstruction } from './native-crosshair-state.js';
import { accelerateMapRaycast } from './map-raycast.js';
import { LocalWorld } from './local-world.js';
import { SentinelForegroundMaterials } from './sentinel-foreground-materials.js';
import { EliteSourceAlbedo } from './elite-source-albedo.js';
import { lightingFrameIdentity } from './lighting-frame-identity.js';
import { EquipmentScene } from './equipment-scene.js';
import { NativeImpactScene } from './native-impact-scene.js';
import { NativeDecals } from './native-decals.js';
import { NativeFiringScene } from './native-firing-scene.js';
import { NativeAttachmentEffectScene } from './native-attachment-effects.js';
import { NativeObjectHitScene } from './native-object-hit-scene.js';
import { NativeFootstepScene } from './native-footstep-scene.js';
import { NativeCamoPass } from './native-camo.js';
import { tintArmor,recordedAppearance,resolveRecordedAppearance,installEliteAlbedo } from './armor.js';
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
import { ReplayOverlays } from './replay-overlays.js';
import { LocalProjectiles } from './local-projectiles.js';
import { NativeParticleDepth, renderVisibleWorld, withWorldTransformTransaction, transformTransactionStats } from './native-particle-depth.js';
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
import {NativeBodyEvaluator} from './native-body-evaluator.js';
import {planCorpseRagdolls,fallbackCorpsePlan,deathClipFrame,deathEntryBlendWeight,blendDeathEntry,corpseCorrectionInputs,correctionAuthority,corpseTeleporters} from './corpse-ragdoll-gate.js';
import { nativeEffectTagJoins,nativeEffectTextureBindings } from './native-effect-tag-joins.js';
import { resolveNativeZoom, nativeZoomSuppressesFirstPersonPass } from './native-weapon-zoom.js';
import { resolvePlaybackZoom } from './playback-zoom.js';
import { buildFirstPersonMotion, sampleFirstPersonMotion } from './native-first-person-motion.js';
import { playerTimeline } from './player-timeline.js';
import { NativeLocomotionTimeline, nativeActionDirection } from './native-locomotion.js';
import { NativeFacingTimeline, wrapAngle } from './native-facing.js';
import { DEFAULT_HORIZONTAL_FOV_DEGREES, NATIVE_CAMERA, nativeProfileHorizontalFov, nativeWorldProjection, nativeForegroundProjection, radiansToDegrees } from './first-person-fov.mjs';
import { resolveBipedCamera, crouchTimeline, crouchAt, eyeHeight, crouchFlagState } from './first-person-eye.mjs';
import { nativeLookDownEye, LOOK_DOWN_MARKERS } from './native-look-down-shift.mjs';
import { barrelDepth } from './native-projectile-origin.js';
import { shotHitRecords, shotHitWorldPoint } from './native-shot-hits.js';
import { nativeBodyStance } from './native-body-mode.js';
import { WeaponViewfinder, MapViewfinders } from './weapon-viewfinder.js';
import { DeathCamera, resolveDeathCameraSettings } from './death-camera.js';
import {SupportAnimations} from './support-animations.js';
import { createObserverCollisionWorld, nativeObserverCollision, observerLineTest, observerPointInSolid } from './native-observer-collision.js';
import { nativeDeathFall } from './death-camera-target.js';
const $=id=>document.getElementById(id),stage=$('stage'),v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z),q=()=>new T.Quaternion();
// Navpoint edge projection inputs (halo3.dll 2F2804/2F2424). The fold keeps a persistent yaw sign
// per entry (2F2424 passes entry +0x64 to 2F2804); a new entry starts at 0 (no hysteresis), the
// native stale value is unknown. V8 Math replaces the CRT float routines (last-ulp differences).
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
  if(embedded)window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready'));
 }catch(e){if(key!==nativeCaptureIdentityKey)return;nativeCapturedPoses=null;nativeAnimationFrameStream=null;window.slicePreview.nativeCaptureStatus={status:'unavailable',reason:e.message};window.slicePreview.nativeStreamStatus={status:'unavailable',reason:e.message};}
}
let hasReplayFrame=!embedded;
let deathCamera=null,deathCameraState=null,deathCameraWorld=null;
let bipedCamera=null,crouchTimelines=new Map(),crouchReplay=null,firstPersonEyeState=null,firstPersonLookDownState=null;
// Native dead-camera inputs (default on; HaloPrototype.nativeDeathCamera=false keeps the legacy
// render-mesh ray): observer collision against the map collision surfaces the impact scene loaded,
// and the fall latch. A latch on the death tick freezes at the observer camera of the previous
// update, the first-person eye (recorded origin + native eye height) one tick before death.
// Fault-isolated: any failure returns the reason and the caller keeps the legacy camera.
function nativeDeathCameraInputs(death){
 if(window.HaloPrototype?.nativeDeathCamera===false)return {status:'disabled'};
 try{
  const collision=nativeImpactScene?.mapCollision?.collision;
  if(!collision)return {status:'unavailable',reason:nativeImpactScene?.mapCollisionError??'map collision not loaded'};
  if(deathCameraWorld?.collision!==collision){const start=performance.now();deathCameraWorld={collision,world:createObserverCollisionWorld(collision)};deathCameraWorld.buildMs=performance.now()-start;}
  // replay.map.deadCamera: the placed map's matg DistanceDamage (decoder-worker readDeadCameraGlobals).
  const replay=window.parent.HALO_REPLAY,fall=replay&&death?.track?nativeDeathFall(replay,death.track,death.key,replay.map?.deadCamera):{source:'unresolved',latch:null,reason:'no death record'};
  let fallLatch=null;
  if(fall.latch==='death'){
   if(!bipedCamera?.supported)return {status:'error',reason:'fall latch needs the native biped camera: '+(bipedCamera?.reason??'not loaded'),fall};
   const tick=death.key[0]-1,s=window.parent.HaloPlayback.sampleTrack(death.track,tick,{interpolate:true,staleAfter:Infinity});
   if(!s?.position)return {status:'error',reason:'no living sample before the fall death',fall};
   fallLatch={position:[s.position[0],s.position[1],s.position[2]+eyeHeight(bipedCamera,crouchAt(crouchTimelineFor(death.track),tick))],tick};
  }
  return {status:'native',world:deathCameraWorld.world,fallLatch,fall,worldBuildMs:deathCameraWorld.buildMs,triangles:deathCameraWorld.world.triangleCount};
 }catch(error){console.error('Native death camera unavailable',error);return {status:'error',reason:error.message};}
}
// Observer collision world over the impact scene's map collision, built on first use; shared by the
// death camera, the following camera and the vehicle suspension rays.
function observerWorld(){
 const collision=nativeImpactScene?.mapCollision?.collision;if(!collision)return null;
 if(deathCameraWorld?.collision!==collision){const start=performance.now();deathCameraWorld={collision,world:createObserverCollisionWorld(collision)};deathCameraWorld.buildMs=performance.now()-start;}
 return deathCameraWorld.world;
}
// Native vehicle suspension (vehicle-motion.js) casts its tire rays from the parent's vehicle timeline
// through this provider: collision_test_line and collision_test_point over the map collision.
if(embedded)window.parent.HaloVehicleMotionCollision={available:()=>!!nativeImpactScene?.mapCollision?.collision,
 lineTest:(from,to)=>{const world=observerWorld();return world?observerLineTest(world,from,to):null;},
 pointInSolid:(point,toward)=>{const world=observerWorld();return world?observerPointInSolid(world,point,toward):false;}};
// Native third-person camera of a seated focus unit (vehicle-camera.js; HaloPrototype.nativeVehicleCamera=false
// keeps the seated eye camera). Returns null when the seat does not use the following camera.
// The camera acceleration offset is replayed per film tick from the seat run start (a new
// c_following_camera starts it at zero), then blended toward the next tick at a fractional clock.
const followingAcceleration=new Map();
function followingCameraState(focus,clock,facing,inputTimeline,commandLag){
 const seat=focus.sample.vehicleSeat,following=seat?.following,api=window.parent.HaloVehicleCamera;
 if(window.HaloPrototype?.nativeVehicleCamera===false||!following?.thirdPerson||!api)return null;
 if(!following.points||!following.focus)return {status:'unavailable',reason:!following.points?'camera track unavailable':'camera focus unavailable ('+following.focusSource+')'};
 const acceleration=following.camera.acceleration?.[0]??null,start=seat.runKey?.[0];
 let offset=null,accelerationSource='none';
 if(acceleration&&Number.isInteger(start)){
  const key=[focus.track.id,start,seat.vehicleDatum,seat.index,commandLag].join(':');
  let replay=followingAcceleration.get(key);
  if(!replay){replay={states:[]};followingAcceleration.set(key,replay);if(followingAcceleration.size>32)followingAcceleration.delete(followingAcceleration.keys().next().value);}
  const tick=Math.floor(clock),fraction=clock-tick,timeline=window.parent.HaloVisibleVehicleTimeline,dt=1/(window.parent.HALO_REPLAY?.rate?.value||60);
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
function crouchTimelineFor(track){
 const replay=window.parent.HALO_REPLAY;
 if(crouchReplay!==replay){crouchTimelines.clear();crouchReplay=replay;}
 let timeline=crouchTimelines.get(track.id);
 if(!timeline){timeline=crouchTimeline(replay.playerInputFrames,track,bipedCamera,replay.rate.value);crouchTimelines.set(track.id,timeline);}
 return timeline;
}
// Fire-tick inputs of a shot's native firing ray (native-projectile-origin.js): the recorded
// position and unit aim at the shot's key (a replicated weapon_fire reads the aim replicated
// before it), the native eye above it, the hands (0x180358640) and the body rig's unit tag.
const shooterTrack=shot=>window.parent.HALO_REPLAY?.tracks.find(t=>shot.trackId!=null?t.id===shot.trackId:t.lifetime===shot.lifetime&&t.start[0]<=shot.clock&&(!t.end||shot.clock<t.end[0]));
function shotFireInputs(shot){
 const unresolved=reason=>({status:'unresolved',reason});
 const track=shooterTrack(shot);if(!track)return unresolved('shooter track missing');
 if(!bipedCamera?.supported)return unresolved('native biped camera unavailable');
 const s=window.parent.HaloPlayback.sampleTrack(track,shot.clock,{order:shot.order??Infinity,interpolate:true,interpolateAim:true,staleAfter:Infinity});
 if(!s?.position||!s.aim?.direction||s.status==='saturated coordinate')return unresolved('no recorded position/aim at the fire tick');
 let row=null;for(const r of track.inventory||[]){if(r.key[0]>shot.clock)break;row=r;}
 const dualWielding=Number.isInteger(row?.primary)&&row.primary>=0&&Number.isInteger(row?.secondary)&&row.secondary>=0;
 const body=selectActorBodyKind(track,shot.clock,Infinity)==='elite'?eliteBodyData:spartanBodyData;
 return {status:'resolved',eye:[s.position[0],s.position[1],s.position[2]+eyeHeight(bipedCamera,crouchAt(crouchTimelineFor(track),shot.clock))],
  aim:s.aim.direction,dualWielding,hand:dualWielding&&row.secondary===shot.weaponSlot?1:0,seated:!!s.vehicleSeat,unitTag:body?.tag??null};
}
// Barrel depth dot(M - E, D) of a recorder shot from a presented third-person weapon in the firing
// hand: every barrel marker instance averaged (0x18036868E), that actor's eye and aim. Sources, in
// order: the shooter holding the fired weapon now; the shooter's last such measurement (the trail
// outlives a weapon switch or death); another presented actor holding the same weapon in that hand.
const barrelDepthCache=new Map();
function presentedWeaponDepth(actor,tagIndex,hand,markerName){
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
 const replay=window.parent.HALO_REPLAY;if(shot.sourceBit==null||!replay||!bipedCollision?.characters)return null;
 if(shotHitEventSource!==replay){shotHitEventSource=replay;shotHitEvents=new Map(replay.events.filter(e=>e.type===14).map(e=>[e.sourceBit,e]));}
 const event=shotHitEvents.get(shot.sourceBit),hit=event&&shotHitRecords(event).find(h=>h.projectileIndex===0&&h.localPosition&&h.referenceKind===1);if(!hit)return null;
 const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
 const target=actors.find(a=>a.track&&a.track.datum===hit.targetDatum&&before(a.track.start,hit.key)&&(!a.track.end||!before(a.track.end,hit.key)));
 if(!target?.sample?.position||target.bodyFallback||!target.rig.root.parent)return null;
 const character=bipedCollision.characters.find(c=>c.kind===target.rigVariant),bone=character&&target.rig.byName[character.nodes[hit.node]];if(!bone)return null;
 target.rig.root.updateMatrixWorld(true);
 return {point:shotHitWorldPoint(hit,bone.matrixWorld.elements),poseClock:data.clock,targetTrackId:target.track.id};
}
// Third-person stance (native-body-mode.js); null when the library has no crouch graph (Elites).
function bodyStance(track,clock,library){
 if(!bipedCamera?.supported||!library.nativeCrouch||!Number.isInteger(track.slot))return null;
 return nativeBodyStance({flagState:crouchFlagState(crouchTimelineFor(track),clock),rate:window.parent.HALO_REPLAY.rate.value,lifetime:track.lifetime,hasCrouch:library.hasNativeCrouch(library.profile.id)});
}
function withBodyStance(frame,track,clock,library){const stance=bodyStance(track,clock,library);if(stance)(frame.nativeBodyStance??={})[track.id]=stance;else if(frame.nativeBodyStance)delete frame.nativeBodyStance[track.id];
 if(window.HaloPrototype?.nativeLocomotion!==false)frame.nativeLocomotion=nativeLocomotion;else delete frame.nativeLocomotion;
 if(embedded&&window.parent.HaloBodyAnimationSource&&clock<(track.end?.[0]??Infinity)&&(frame.order??Infinity)===Infinity)frame.nativeBodyHistory=bodyPoseHistory;else delete frame.nativeBodyHistory;return frame;}
// Native base locomotion per life and clip set (native-locomotion.js; default on, opt out with
// HaloPrototype.nativeLocomotion=false). Per tick: the film command's move direction
// (nativeActionDirection), the stance (bodyStance), the gated playback airborne probe (no grounded
// locomotion while airborne) and the replicated velocity in the body's frame.
// Body facing (native-facing.js; opt out with HaloPrototype.nativeFacing=false): the body holds its
// facing while standing and turns in place past the stationary threshold, and eases toward the aim
// while moving or airborne; its turns become the action's direction. A clip set without decoded
// turns (dual wield, carry) faces the recorded aim, as before.
const locomotionTimelines=new Map(),facingTimelines=new Map();let locomotionReplay=null,locomotionCamera=null,locomotionSource=null;
let playerGroundingIndex=null,groundingReplay=null,groundingSource=null,groundingWorld=null,groundingIndex=null,groundingSampleKey=null;
const groundingTimelines=new Map();
function livingCollision(){
 const source=nativeImpactScene?.mapCollision?.collision??null;
 if(source!==groundingSource){
  if(groundingWorld&&groundingWorld!==mapCollision)groundingWorld.mesh.geometry.dispose();
  groundingSource=source;groundingWorld=source?playerCollisionWorld(source):mapCollision;
  groundingTimelines.clear();locomotionTimelines.clear();facingTimelines.clear();bodyPoseHistories.clear();
 }
 return groundingWorld??mapCollision;
}
function bodyAirborne(track,clock){
 const replay=window.parent.HALO_REPLAY,collision=livingCollision(),sampling={...data.samplingOptions,interpolateAim:false,order:Infinity,rate:replay?.rate?.value??60};
 const sampleKey=[sampling.interpolate??true,sampling.maxGap??.25,sampling.maxJump??4,sampling.maxSpeed??60,sampling.rate].join('|');
 if(groundingReplay!==replay||groundingIndex!==playerGroundingIndex||groundingSampleKey!==sampleKey){
  groundingReplay=replay;groundingIndex=playerGroundingIndex;groundingSampleKey=sampleKey;
  groundingTimelines.clear();locomotionTimelines.clear();facingTimelines.clear();bodyPoseHistories.clear();
 }
 if(!track||!Number.isInteger(track.start?.[0]))return null;
 let timeline=groundingTimelines.get(track);
 if(!timeline){timeline=new PlaybackGroundingTimeline(track.start[0],tick=>{
   const sample=window.parent.HaloPlayback.sampleTrack(track,tick,sampling);if(!sample?.position)return null;
   return {position:sample.position,velocity:recordedMotion(track,tick).velocity,profile:playerGroundingProfile(playerGroundingIndex,mapData.sourceMapHash,recordedAppearance(track,tick)?.model===1)};
  },collision,{rate:sampling.rate});groundingTimelines.set(track,timeline);}
 // Death-entry poses take the last living motor decision, not a second probe
 // of the post-lifetime position with a zeroed recordedMotion result.
 return timeline.at(Math.min(clock,(track.end?.[0]??Infinity)-1));
}
const rowAt=(rows,tick)=>{let lo=0,hi=rows?.length??0;while(lo<hi){const m=(lo+hi)>>>1;if(rows[m][0]<=tick)lo=m+1;else hi=m;}return lo?rows[lo-1]:null;};
const nativeLocomotion={
 replay(){
  livingCollision();
  const replay=window.parent.HALO_REPLAY;if(!replay||!Array.isArray(replay.playerInputFrames))return null;
  // Stance input changes once the biped camera resolves; cached states would keep the old stance.
  const source=window.parent.HaloBodyAnimationSource;
  if(locomotionReplay!==replay||locomotionCamera!==bipedCamera||locomotionSource!==source){locomotionTimelines.clear();facingTimelines.clear();bodyPoseHistories.clear();locomotionReplay=replay;locomotionCamera=bipedCamera;locomotionSource=source;}
  return replay;
 },
 setAt(track,tick,fallback){
  if(!fallback?.family||!locomotionSource)return fallback;
  const weapon=locomotionSource.sample(track,tick).weapon,library=weaponBundles.get(weapon?.id)?.library;
  if(!library)return null;
  const set=dualHands(weapon)?library.nativeDual?.clipSet():library.nativeLocomotionClipSet();
  return set?.family===fallback.family?set:null;
 },
 facingTimeline(track,set){
  const replay=this.replay();if(!replay||window.HaloPrototype?.nativeFacing===false||!Number.isInteger(track.slot)||!Array.isArray(track.start))return null;
  const key=track.id+'|'+(set?.family??set?.id);if(facingTimelines.has(key))return facingTimelines.get(key);
  if(!set?.family&&(!set?.turn?.('combat','left')||!set.turn('combat','right'))){facingTimelines.set(key,null);return null;}
  const commands=playerTimeline(replay.playerInputFrames,track),rate=replay.rate.value,end=track.end?.[0]??Infinity;
  const crouch=bipedCamera?.supported?crouchTimelineFor(track):null,airborne=(p,v,t)=>bodyAirborne(track,t);
  const timeline=new NativeFacingTimeline(track.start[0],tick=>{
   if(tick>=end)return null;
   const selected=this.setAt(track,tick,set);if(!selected)return null;
   const position=rowAt(track.positions,tick),aim=rowAt(track.aims,tick);if(!position||position[7]||!aim)return null;
   const velocity=recordedMotion(track,tick).velocity;
   const mode=crouch&&nativeBodyStance({flagState:crouchFlagState(crouch,tick),rate,lifetime:track.lifetime,hasCrouch:selected.hasCrouch})?.mode==='crouch'?'crouch':'combat';
   return {aim:Math.atan2(aim[4],aim[3]),airborne:airborne(position.slice(3,6),velocity,tick),direction:nativeActionDirection(commands,tick),mode,controls:commands.at(tick)?.action?.controls??0};
  },(mode,side,tick)=>this.setAt(track,tick,set)?.turn(mode,side),{rate});
  facingTimelines.set(key,timeline);return timeline;
 },
 timeline(track,set){
  const replay=this.replay();if(!replay||!Number.isInteger(track.slot)||!Array.isArray(track.start))return null;
  const key=track.id+'|'+(set.family??set.id);let timeline=locomotionTimelines.get(key);if(timeline)return timeline;
  const commands=playerTimeline(replay.playerInputFrames,track),rate=replay.rate.value,end=track.end?.[0]??Infinity,facing=this.facingTimeline(track,set);
  const local=(velocity,yaw)=>{const c=Math.cos(yaw),s=Math.sin(yaw);return [velocity[0]*c+velocity[1]*s,-velocity[0]*s+velocity[1]*c];};
  if(facing)timeline=new NativeLocomotionTimeline(track.start[0],tick=>{
   const selected=this.setAt(track,tick,set);if(!selected)return null;
   const s=facing.state(tick);if(!s||s.action==='outside'||s.action==='airborne')return null;
   return {mode:s.mode,direction:s.action==='turn_left'||s.action==='turn_right'?s.action:s.direction,local:local(recordedMotion(track,tick).velocity,s.facing),clipSet:selected};
  },set.clips,{rate});
  else{
   const crouch=set.hasCrouch&&bipedCamera?.supported?crouchTimelineFor(track):null,airborne=(p,v,t)=>bodyAirborne(track,t);
   timeline=new NativeLocomotionTimeline(track.start[0],tick=>{
    if(tick>=end)return null;
    const selected=this.setAt(track,tick,set);if(!selected)return null;
    const position=rowAt(track.positions,tick),aim=rowAt(track.aims,tick);if(!position||position[7]||!aim)return null;
    const velocity=recordedMotion(track,tick).velocity;
    if(airborne(position.slice(3,6),velocity,tick))return null;
    const mode=crouch&&nativeBodyStance({flagState:crouchFlagState(crouch,tick),rate,lifetime:track.lifetime,hasCrouch:true})?.mode==='crouch'?'crouch':'combat';
    return {mode,direction:nativeActionDirection(commands,tick),local:local(velocity,Math.atan2(aim[4],aim[3])),clipSet:selected};
   },set.clips,{rate});
  }
  locomotionTimelines.set(key,timeline);return timeline;
 },
 // Body facing of a life at a clock for a clip set, or null (aim faces the body).
 facing(track,set,clock){return set?this.facingTimeline(track,set)?.at(clock)??null:null;}
};
// Each life owns a bounded set of composed stance snapshots. Historical
// inventory, aim, velocity, actions and airborne state are sampled together.
const bodyPoseHistories=new Map();
const copyBodyPose=pose=>({...pose,poses:pose.poses.map(p=>({p:p.p.clone(),q:p.q.clone(),s:p.s}))});
function bodyInputsAt(track,clock){
 const replay=nativeLocomotion.replay();if(!replay||clock<track.start[0]||clock>=(track.end?.[0]??Infinity))return null;
 const sampled=locomotionSource?.sample(track,clock),library=weaponBundles.get(sampled?.weapon?.id)?.library||animationLibrary;
 const sample=historicalBodySample(window.parent.HaloPlayback,track,clock,replay.rate.value,data.samplingOptions);if(!sample?.position)return null;
 const aim=sample.aim?.direction??[1,0,0],yaw=Math.atan2(aim[1],aim[0]),pitch=Math.asin(Math.max(-1,Math.min(1,aim[2])));
 const motion=recordedMotion(track,clock),airborne=bodyAirborne(track,clock);
 const facing=window.HaloPrototype?.nativeLocomotion!==false&&!dualHands(sampled?.weapon)?nativeLocomotion.facing(track,library.nativeLocomotionClipSet?.(),clock):null;
 const velocity=new T.Vector3(...motion.velocity);velocity.z=0;velocity.applyAxisAngle(axisZ,-(facing?.facing??yaw));
 const stance=bodyStance(track,clock,library),frame={...data,order:Infinity,nativeBodyHistory:null,nativeLocomotion:window.HaloPrototype?.nativeLocomotion!==false?nativeLocomotion:null,
  nativeBodyStance:{[track.id]:stance},nativeAimYaw:{[track.id]:facing?wrapAngle(yaw-facing.facing):0},
  nativeCharacterChannels:{},actorWeapons:{[track.id]:sampled?.weapon},actions:{[track.id]:sampled?.action??null}};
 return {library,frame,velocity,pitch,airborne,stance};
}
const bodyPoseHistory={pose(track,clock,fallback){
 nativeLocomotion.replay();let history=bodyPoseHistories.get(track);
 if(!history){const owner={};history=new BodyPoseHistory({rate:window.parent.HALO_REPLAY.rate.value,copy:copyBodyPose,blend:blendDeathEntry,
  stateAt:t=>{const inputs=bodyInputsAt(track,t);return inputs?{...inputs.stance,inputs}:null;},
  evaluate:(t,state)=>{const x=state.inputs;return x.library.withPoseStorage(owner,()=>x.library.thirdPersonPose(track,t,x.frame,x.velocity,x.pitch,x.airborne));}});bodyPoseHistories.set(track,history);}
 const pose=history.at(clock);if(!pose)throw Error('Historical body inputs unavailable for '+track.id+' at '+clock);return pose;
}};
// Native facing of a living third-person Spartan on the standard locomotion path, or null where the
// recorded aim stays the body's facing (native locomotion off, dual wield, no turn clips).
function nativeBodyFacing(track,clock,library){
 if(!embedded||window.HaloPrototype?.nativeLocomotion===false||library.nativeDual&&dualHands(data.actorWeapons?.[track.id]))return null;
 return nativeLocomotion.facing(track,library.nativeLocomotionClipSet?.(),clock);
}
// Elite stance: only for a bundle with verified crouch clips (not campaign sources, not the turret pose).
function eliteStance(track,clock,bundle){
 if(!bundle?.crouchView||!bipedCamera?.supported||!Number.isInteger(track.slot))return null;
 return nativeBodyStance({flagState:crouchFlagState(crouchTimelineFor(track),clock),rate:window.parent.HALO_REPLAY.rate.value,lifetime:track.lifetime,hasCrouch:true});
}
// Native first-person weapon motion per life (native-first-person-motion.js), built once per
// track from the film's player actions. Default on; HaloPrototype.firstPersonMotion=false opts out.
// A failure disables it for that track only and the previous composition is used.
let firstPersonMotions=new Map(),firstPersonMotionKey=null,firstPersonMotionState=null;
const firstPersonPoseSnapshots=new Map();let firstPersonSnapshotDepth=0;
function firstPersonMotionFor(track){
 const replay=window.parent.HALO_REPLAY,source=window.parent.HaloFirstPersonActionSource??null,tags=embedded?.profileTags??null;
 const key=[replay,source?.actions,tags];
 if(!firstPersonMotionKey||firstPersonMotionKey.some((x,i)=>x!==key[i])){firstPersonMotions.clear();firstPersonPoseSnapshots.clear();firstPersonMotionKey=key;}
 if(firstPersonMotions.has(track.id))return firstPersonMotions.get(track.id);
 let motion=null;
 try{
  const rows=track.inventory||[],trackActions=source?.actions?.tracks?.get(track.id)?.actions||[],metadata=source?.actionMetadata?.profiles||{};
  let row=-1,act=0;
  const tuningAt=tick=>{
   while(row+1<rows.length&&rows[row+1].key[0]<=tick)row++;
   const inv=rows[row],w=inv&&Number.isInteger(inv.primary)?inv.weapons?.[inv.primary]:null,id=w&&tags?.[w.tagIndex];
   return id?weaponBundles.get(id)?.profile.firstPersonMotion??null:null;
  };
  const actionAt=tick=>{
   while(act<trackActions.length&&trackActions[act].end[0]<=tick)act++;
   let fire=0,active=null;
   for(let k=act;k<trackActions.length&&trackActions[k].start[0]<=tick;k++){const a=trackActions[k];if(tick<a.end[0])active=a;if(a.kind==='fire'&&a.start[0]===tick)fire++;}
   return {playbackFlags:active?metadata[active.profileId]?.clips?.[active.clip]?.playbackFlags??0:0,idle:!active,fire};
  };
  motion=buildFirstPersonMotion({frames:replay.playerInputFrames||[],track,rate:replay.rate.value,tuningAt,actionAt});
 }catch(e){motion={error:e.message};}
 firstPersonMotions.set(track.id,motion);return motion;
}
// Most recent first-person action of the track if it ended within the native 8/30 s idle crossfade.
function firstPersonEndedAction(track,clock){
 const list=window.parent.HaloFirstPersonActionSource?.actions?.tracks?.get(track.id)?.actions;if(!list?.length)return null;
 let lo=0,hi=list.length;while(lo<hi){const m=(lo+hi)>>1;if(list[m].start[0]<=clock)lo=m+1;else hi=m;}
 const a=list[lo-1];if(!a||clock<a.end[0])return null;
 return (clock-a.end[0])/(window.parent.HALO_REPLAY?.rate?.value??60)<8/30?a:null;
}
function firstPersonMotionSample(track,clock){
 if(window.HaloPrototype?.firstPersonMotion===false){firstPersonMotionState={status:'disabled'};return null;}
 const motion=firstPersonMotionFor(track);
 if(!motion||motion.error){firstPersonMotionState={status:'unavailable',reason:motion?.error??'no motion',trackId:track.id};return null;}
 const sample=sampleFirstPersonMotion(motion,clock);
 firstPersonMotionState={status:'native',trackId:track.id,...sample,crossfade:sample.crossfade?.kind??null,source:motion.source};
 return sample;
}
// The native moving-channel interpolator captures the whole outgoing composite.
// Reconstruct its prior tick from immutable film inputs, including on a direct
// seek. Never use whichever pose happened to be rendered before the seek.
function firstPersonPoseSnapshot(track,key,library,evaluate){
 const identity=track.id+':'+track.lifetime+':'+key;
 if(firstPersonPoseSnapshots.has(identity))return firstPersonPoseSnapshots.get(identity);
 if(firstPersonSnapshotDepth>=32)return null;
 let result;firstPersonSnapshotDepth++;
 try{result=library.withPoseStorage({},()=>{const pose=evaluate();return pose?{...pose,poses:pose.poses.map(v=>({p:v.p.clone(),q:v.q.clone(),s:v.s}))}:null;});}
 finally{firstPersonSnapshotDepth--;}
 if(result){if(firstPersonPoseSnapshots.size>=64)firstPersonPoseSnapshots.delete(firstPersonPoseSnapshots.keys().next().value);firstPersonPoseSnapshots.set(identity,result);}
 return result;
}
function singleFirstPersonSnapshot(track,clock,library){
 const timeline=firstPersonMotionFor(track),source=window.parent.HaloFirstPersonActionSource?.actions;
 if(clock<track.start[0]||!timeline||timeline.error||!source)return null;
 const sampled=source.sample(track.id,clock,Infinity);
 if(sampled?.renderProfileId!==library.profile?.id)return null;
 return firstPersonPoseSnapshot(track,'single:'+library.profile.id+':'+clock,library,()=>{
  const historical={...data,actions:{...data.actions,[track.id]:sampled.action},actorWeapons:{...data.actorWeapons,[track.id]:{id:sampled.profileId,loaded:sampled.loaded,reserve:sampled.reserve}}};
  return library.firstPerson(track,clock,historical,0,sampleFirstPersonMotion(timeline,clock),firstPersonEndedAction(track,clock),tick=>singleFirstPersonSnapshot(track,tick,library)).pose;
 });
}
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
function applyFirstPersonLookDown(actor,clock,aim,posed){
 if(window.HaloPrototype?.firstPersonLookDown===false){firstPersonLookDownState={applied:false,reason:'disabled'};return;}
 if(!posed){firstPersonLookDownState={applied:false,reason:'third-person-pose-unavailable'};return;}
 try{
  const rig=actor.rig,name=LOOK_DOWN_MARKERS.find(n=>marker(rig,n))??null;
  rig.root.updateMatrixWorld(true);
  const raycast=(origin,direction,length)=>{raycaster.set(v(...origin),v(...direction));raycaster.near=0;raycaster.far=length;const hit=raycaster.intersectObject(mapMesh)[0];return hit?hit.distance:null;};
  const result=nativeLookDownEye({eye:camera.position.toArray(),aim:aim.toArray(),pelvis:rig.bones[0].getWorldPosition(v()).toArray(),marker:name?markerWorld(rig,name).toArray():null,
   fields:bipedCamera?.lookDown,initialized:clock>=actor.track.start[0]+1,skipSide:!!actor.airborne,raycast});
  camera.position.fromArray(result.eye);
  firstPersonLookDownState={...result,marker:name,motor:actor.airborne?'playback-derived-airborne':'ground'};
 }catch(error){firstPersonLookDownState={applied:false,reason:'failed',error:String(error?.message??error)};}
}
const axisZ=v(0,0,1); const hud=new FirstPersonHud(stage);
// The UI scoreboard screen renders above the CHUD in every in-game view.
const nativeScoreboard=new NativeScoreboardScreen(stage);
const observerNameplate=new ObserverNameplate(stage);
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
const damageResponse={tables:null,starts:null,startsKey:null,rng:{seed:0x12345678},playback:new DamageResponsePlayback(),sample:null};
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
let framePixelBeacon=null;
window.addEventListener('pagehide',()=>framePixelBeacon?.dispose(),{once:true});
window.parent?.HaloGraphicsRecovery?.observe(renderer.domElement);
const localWorld=embedded?new LocalWorld(renderer,window.HALO_MAP.sourceMapHash,()=>{if(window.slicePreview?.ready)window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready'));}):null;
const foregroundPass=new FirstPersonForegroundPass();
// Representation first-person body (native-first-person-body.js); HaloPrototype.firstPersonBody=false opts out.
const firstPersonBody=new NativeFirstPersonBody({createRig:data=>model(data),enabled:window.HaloPrototype?.firstPersonBody!==false});
let machineScene=null,machineLocal=null,machineAssets=null,machineError=null;
function updateNativeMachines(local,frame){
 const assets=frame?.assets??null;
 if(local!==machineLocal||assets!==machineAssets){
  machineScene?.dispose();machineScene=null;machineLocal=local;machineAssets=assets;machineError=null;
  if(local&&assets)try{machineScene=new NativeMachineScene(local,assets);}catch(error){machineError=error.message;}
 }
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
const equipmentScene=embedded?new EquipmentScene(scene,()=>window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready'))):null;
const nativeImpactScene=embedded?new NativeImpactScene(scene,()=>window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready'))):null;
// Unrecorded map shot hits need the shot assets and projectile responses before the impact
// timeline (and its retained effect pools) is built. Resolved after those load, or on failure.
let resolveMapShotSource;const mapShotSourceReady=new Promise(resolve=>{resolveMapShotSource=resolve;});
// Screen effects of non-biped object effects (damage section responses, crate attachments).
const objectScreenEffects=embedded?new ObjectScreenEffects():null;
// Particles of the same recorded damage section responses (crate, vehicle and equipment explosions).
const nativeObjectResponseScene=embedded?new NativeObjectResponseScene(scene):null;let pushedResponseSounds=null;
window.addEventListener('pagehide',()=>nativeObjectResponseScene?.dispose(),{once:true});
const nativeFiringScene=embedded?new NativeFiringScene(scene):null;
// Weapon object-attachment effects (energy sword blade): native-attachment-effects.js.
const nativeAttachmentScene=embedded?new NativeAttachmentEffectScene(scene):null;
window.addEventListener('pagehide',()=>nativeAttachmentScene?.dispose(),{once:true});
// D-2b biped hits: H3EK collision models + projectile responses (build-biped-collision.cjs).
const nativeObjectHitScene=embedded?new NativeObjectHitScene(scene):null;let bipedCollision=null;
const bipedCollisionReady=nativeObjectHitScene?fetch('assets/biped-collision.json').then(r=>r.ok?r.json():null,()=>null).then(d=>{bipedCollision=d?.schema==='halo3-biped-collision/v2'?d:null;}):Promise.resolve();
window.addEventListener('pagehide',()=>nativeObjectHitScene?.dispose(),{once:true});
// Biped footstep effects (native-footstep-scene.js); opt out with HaloPrototype.footstepEffects=false.
const nativeFootstepScene=embedded?new NativeFootstepScene(scene):null;
window.addEventListener('pagehide',()=>nativeFootstepScene?.dispose(),{once:true});
const effectPreparation=new EffectPreparation(renderer,()=>window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready')),{prepareSources:async check=>{
 // The impact dispatch loads after the map; firing shares those exact textures.
 // Wait for that source before collecting retained shader/texture holders.
 for(;;){const loading=nativeImpactScene?.readyPromise;await loading;check();if(nativeImpactScene?.readyPromise===loading)break;}
 await mapShotSourceReady;check();
 const replay=window.parent.HALO_REPLAY;
 nativeImpactScene?.buildTimeline(replay?.events);
 nativeFiringScene?.sync(nativeImpactScene,replay?.events,replay?.tracks,data.recorderFire?.shots??null);
 nativeAttachmentScene?.sync(nativeImpactScene,replay);
 await bipedCollisionReady;check();
 nativeObjectHitScene?.sync(nativeImpactScene,replay,bipedCollision,replayOverlays.nativeShots?.data,replayOverlays.nativeShots?.weaponTags);
 await nativeFootstepScene?.loadProfiles();check();
 nativeFootstepScene?.sync(nativeImpactScene,replay,{collision:livingCollision(),eliteBundle:eliteReferencePose,airborneState:bodyAirborne});
 nativeObjectResponseScene?.sync(nativeImpactScene,replay,recordedObjectPose(replay,window.parent.HaloVisibleVehicleTimeline));
 const sources=[];
 for(const owner of [nativeImpactScene,nativeFiringScene,nativeAttachmentScene,nativeObjectHitScene,nativeFootstepScene,nativeObjectResponseScene]){
  await owner?.prepareResources();check();const s=owner?.resourcePreparation;
  if(s)sources.push({owner:owner.constructor.name,status:s.status,layers:s.layers,planned:s.planned,created:s.created,limitedLayers:s.limitedLayers,work:s.work});
 }
 return sources;
}});
window.addEventListener('pagehide',()=>effectPreparation.dispose(),{once:true});
const camoPass=embedded?new NativeCamoPass(renderer,scene,camera):null;
window.addEventListener('pagehide',()=>camoPass?.dispose(),{once:true});
window.addEventListener('pagehide',()=>equipmentScene?.dispose(),{once:true});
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
 camera.far=data.followCamera?(data.followCamera.far??250):NATIVE_CAMERA.zFar;
}
const particleDepth=embedded?new NativeParticleDepth(renderer,scene,camera,mapMesh):null;
const weaponViewfinder=new WeaponViewfinder(renderer,scene,camera,mapMesh),mapViewfinders=new MapViewfinders();
window.addEventListener('pagehide',()=>weaponViewfinder.dispose(),{once:true});
window.addEventListener('pagehide',()=>particleDepth?.dispose(),{once:true});
const mapCollision=new MapCollision(mapMesh,accelerateMapRaycast(mapMesh,T));
// Impact decals clip the map collision triangles around each impact (native-decals.js): the
// native BSP collision the shot hits were resolved on when the scene has it, else the map mesh.
const nativeDecals=embedded?new NativeDecals(scene,(center,radius)=>{
 const native=nativeImpactScene?.mapCollision;
 if(native){const box=new T.Box3().setFromCenterAndSize(v(...center),v(2*radius,2*radius,2*radius)),triangles=[];native.tree.queryTriangles(box,(a,b,c)=>triangles.push([a.toArray(),b.toArray(),c.toArray()]));return triangles;}
 mapMesh.updateMatrixWorld();const world=mapMesh.matrixWorld,box=new T.Box3().setFromCenterAndSize(v(...center),v(2*radius,2*radius,2*radius)).applyMatrix4(world.clone().invert()),triangles=[];
 mapCollision.tree.queryTriangles(box,(a,b,c)=>triangles.push([a,b,c].map(p=>p.clone().applyMatrix4(world).toArray())));return triangles;
},(position,normal)=>{
 // Pre-lighting decal light: the object-lighting static query (already loaded for this map)
 // sampled at the decal, evaluated by the native diffuse SH routine (Halo3Probes 26ad1c).
 const playback=localWorld?.authoredPlayback;if(!playback)return null;
 const objects=playback.objects,state=objects?.status?.state,P=window.parent.Halo3Probes;
 if(!objects||state!=='loading'&&state!=='ready'||typeof P?.evaluateDiffuse!=='function')return 'unavailable';
 if(!objects.queries)return state==='ready'?'unavailable':null;
 if(typeof objects.queries.sampleSurface!=='function')return 'unavailable';
 let probe;try{probe=objects.queries.sampleSurface(position,normal);}catch{return 'miss';}
 return probe?.sh?[0,1,2].map(c=>Math.max(P.evaluateDiffuse(probe.sh[c],normal),0)):'miss';
},renderer):null;
window.addEventListener('pagehide',()=>nativeDecals?.dispose(),{once:true});
const textures=new Map(),loader=new T.TextureLoader(),texturePromises=[];let sourceModelBases={entries:{}},rifleCompass=null;
function texture(file,colorSpace=T.SRGBColorSpace,tiling=[1,1]){if(!file)return null;const key=JSON.stringify([file,colorSpace,tiling]);if(!textures.has(key)){let resolve;texturePromises.push(new Promise(r=>resolve=r));const tex=loader.load('assets/'+file,resolve,undefined,resolve);tex.colorSpace=colorSpace;tex.repeat.fromArray(tiling);tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.anisotropy=renderer.capabilities.getMaxAnisotropy();textures.set(key,tex);}return textures.get(key);}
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
const retainedTraversal=installRetainedTraversal(T);
window.HaloPrototypeDiagnostics={geometry:prototypeGeometry.stats,retainedTraversal:retainedTraversal.stats};
window.addEventListener('pagehide',()=>prototypeGeometry.dispose(),{once:true});
function model(data,color=0xffffff){
 const basis=data.nativeModelBasis;
 if(basis&&basis.meshes.length!==data.meshes.length)throw Error('Authored model basis mesh count changed');
 const root=new T.Group(),bones=data.bones.map(b=>{const o=new T.Bone();o.name=b.name;o.position.fromArray(b.position);o.quaternion.fromArray(b.rotation);o.scale.fromArray(b.scale);return o;});
 data.bones.forEach((b,i)=>(b.parent<0?root:bones[b.parent]).add(bones[i]));root.updateMatrixWorld(true);const skeleton=new T.Skeleton(bones);skeleton.calculateInverses();
 const used=new Set(data.meshes.flatMap(m=>m.groups.map(g=>g.material)));data.materials.forEach((m,i)=>{if(m.preload)used.add(i);});
 const materials=data.materials.map((m,i)=>new T.MeshStandardMaterial({map:used.has(i)?modelTexture(m.baseMap?.file||m.texture,T.SRGBColorSpace,m.baseMap?.tiling):null,normalMap:used.has(i)&&m.normalMap?modelTexture(m.normalMap.file,T.NoColorSpace,m.normalMap.tiling):null,color:/^(ones|tens)$/.test(m.name)?0x144858:/visor/.test(m.name)?0xffc859:/rubber|techsuit/.test(m.name)?0x8c9399:color,metalness:/metal|visor/.test(m.name)?.45:.15,roughness:/visor/.test(m.name)?.2:.65,transparent:m.nativeShader?.blend===3,depthWrite:m.nativeShader?.blend!==3,visible:!m.unsupported,side:T.DoubleSide}));
 for(const [i,m]of data.materials.entries()){const native=m.nativeShader;if(!native)continue;const tint=native.constants.self_illum_color?.slice(0,3)||[1,1,1],gain=native.constants.self_illum_intensity?.[0]??1,map=native.selfIllum?modelTexture(native.selfIllum.file,T.SRGBColorSpace,native.selfIllum.transform.slice(0,2)):null;if(map)map.offset.set(...native.selfIllum.transform.slice(2));if(native.blend===1&&(/^(ones|tens)$/.test(m.name)||map)){materials[i].dispose();materials[i]=new T.MeshBasicMaterial({map,color:new T.Color(...tint).multiplyScalar(gain),transparent:true,blending:T.CustomBlending,blendSrc:T.OneFactor,blendDst:T.OneFactor,depthWrite:false,side:T.DoubleSide,toneMapped:false});materials[i].userData.nativeDisplay={tint,gain};}else if(map){materials[i].emissiveMap=map;materials[i].emissive.setRGB(...tint);materials[i].emissiveIntensity=gain;}}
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
  else if(m.nativeShader?.blend===1){const material=materials[i];material.transparent=true;material.blending=T.CustomBlending;material.blendSrc=T.OneFactor;material.blendDst=T.OneFactor;material.depthWrite=false;}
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
function marker(rig,name){return rig.data.markers.find(m=>m.name===name)?.instances[0]
 ??(name==='right_hand'&&rig.data.schema==='halo3-elite-base/v1'?rig.data.markers.find(m=>m.name==='right_hand_elite')?.instances[0]:null);}
function markerWorld(rig,name){const m=marker(rig,name)||(name==='muzzle_flash'&&rig.data.tag?.includes('\\missile_pod\\')?marker(rig,'primary_trigger'):null);return m?rig.bones[m.bone].localToWorld(v(...m.position)):world(rig.root);}
function label(text,color){const c=document.createElement('canvas');c.width=512;c.height=80;const x=c.getContext('2d');x.fillStyle='#08101dd9';x.roundRect(2,2,508,76,14);x.fill();x.font='500 29px system-ui';x.textAlign='center';x.fillStyle=color;x.fillText(text,256,49);const tex=new T.CanvasTexture(c),s=new T.Sprite(new T.SpriteMaterial({map:tex,depthTest:true}));s.scale.set(.72,.1125,1);return s;}
let animationLibrary,animationState=null,data,actors=[],fp,fpGun,time=0,playing=true,view='third',azimuth=-1.05,elevation=.27,distance=1.85,drag=null;
function assignReplayActors(tracks){
 // The packet puts its focus first. A POV reorder must not move an unchanged
 // body lifetime onto another rig, rebuilding armor and weapon resources.
 // Reserve all continuing lifetimes before recycling any released actor.
 if(actors.every((actor,i)=>actor.track===(tracks[i]||null)))return;
 const count=Math.min(tracks.length,actors.length),available=new Set(actors),next=new Array(count);
 const sameLife=(a,b)=>a===b||!!a&&!!b&&a.id!=null&&a.lifetime!=null&&a.id===b.id&&a.lifetime===b.lifetime;
 for(let i=0;i<count;i++)for(const actor of available)if(sameLife(actor.track,tracks[i])){next[i]=actor;available.delete(actor);break;}
 for(let i=0;i<count;i++)if(!next[i]){const actor=available.values().next().value;available.delete(actor);next[i]=actor;}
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
    rig.bodyMeshes=prototypeGeometry.acquire(next,next.nativeModelBasis,true,false).map(g=>{
     const mesh=prototypeGeometry.createSkinnedMesh(g,rig.materials);mesh.frustumCulled=false;rig.root.add(mesh);mesh.bind(rig.skeleton,new T.Matrix4());return mesh;
    });
    rig.data=next;rig.armorSelectionKey=usable.key;
    rig.armorShield?.refresh(rig.bodyMeshes);rig.armorCamo?.refresh();prepareActorBounds(rig.root);preparePlayerNameBounds(rig.bodyMeshes);
   }
   tintArmor(rig,track,clock,order,armorCustomization);
   rig.root.userData.armorGeometryStatus=selection.status;
   rig.root.userData.armorGeometryMissing=[...selection.missing,...(emblemVisible(rig.root.userData.emblemStatus)?[]:[rig.root.userData.emblemStatus])];
   rig.root.userData.armorGeometryMeshes=usable.meshIds.length;
   rig.root.userData.armorGearMeshes=0;
   return;
  }
  tintArmor(rig,track,clock,order,armorCustomization);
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
   const next=armorModelData(rig.armorBodyBase,usable);
   for(const mesh of rig.bodyMeshes)rig.root.remove(mesh);
   rig.bodyMeshes=prototypeGeometry.acquire(next,next.nativeModelBasis,true,coalesceSpartanBody(next)).map(g=>{
    const mesh=prototypeGeometry.createSkinnedMesh(g,rig.materials);mesh.frustumCulled=false;rig.root.add(mesh);mesh.bind(rig.skeleton,new T.Matrix4());return mesh;
   });
   rig.data=next;rig.armorSelectionKey=usable.key;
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
 tintArmor(rig,track,clock,order,armorCustomization);
}
let animationFidelityOverride=new URLSearchParams(location.search).get('nativeAnimation')==='strict'?'native-strict':null;
function animationFidelityMode(){return animationFidelityOverride??(data?.animationFidelityMode==='native-strict'?'native-strict':'reconstruction');}
function strictNativeAnimation(){return animationFidelityMode()==='native-strict';}
const weaponBundles=new Map();
let spartanPhysics,elitePhysics=null;
const animationBeta={schema:'mcc-animation-beta/v1',profileCount:0,baselineWorldRigs:0,worldRigs:0,firstPersonRigs:0,gunBuilds:0,firstPersonBuilds:0,buildMs:0,frameCount:0,frameMs:0,coldFrameMaxMs:0,steadySamples:0,poseMs:0,deathWorkMs:0,p95FrameMs:null,activeProfile:null,deathMode:embedded?'cached':'live',activeDeaths:0,animatedCorpses:0,fallbackCorpses:0,physicsSteps:0,ragdollCalls:0,poseCalls:0};
const betaFrameSamples=[];
// Embedded desktop playback must request prepared corpses: preparePhysics
// selects the installed H3 solver and only falls back when unavailable. The
// standalone animation diagnostic keeps its opt-in live software comparison.
let betaCamoReady=false,betaPoseMs=0,betaCorpseMs=0,betaLiveDeaths=!embedded;
function attachFirstPersonShield(bundle){
 if(bundle.fp&&!bundle.shieldArms&&firstPersonShieldSettings){
  bundle.shieldArms=attachNativeShield(bundle.fp,nativeShieldMaterial(firstPersonShieldSettings,...firstPersonShieldNoise));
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
 for(const id of primary){const bundle=weaponBundles.get(id);if(!bundle.fp){ensureFirstPerson(bundle);bundle.fp.root.visible=bundle.fpGun.root.visible=false;createdProfiles++;}const pause=scheduler.checkpoint('first-person-sources');if(pause)await pause;}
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
 const right=weaponBundles.get(dual.right.profileId),left=weaponBundles.get(dual.left.profileId);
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
function activateWeapon(profile){
 const bundle=weaponBundles.get(profile?.id)||weaponBundles.values().next().value;
 if(!bundle)throw Error('Animation beta has no first-person weapon profile');
 for(const b of weaponBundles.values()){if(b.fp)b.fp.root.visible=false;if(b.fpGun)b.fpGun.root.visible=false;if(b.fpGunLeft)b.fpGunLeft.root.visible=false;b.shieldArms?.update(null);}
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
 if(embedded){const id=data.actorWeapons?.[actor.track.id]?.id;actor.gun=ensureActorGun(actor,id);for(const gun of actor.guns.values())gun.root.visible=gun===actor.gun;actor.library=weaponBundles.get(id)?.library||animationLibrary;}
 const {rig,gun,track}=actor;rig.reset();gun.reset();rig.root.position.fromArray(sample.position);
 if(embedded)updateAmmoDisplay(gun,data.actorWeapons?.[track.id]?.loaded??null);
 const aim=sample.aim?.direction??[1,0,0],yaw=Math.atan2(aim[1],aim[0]),pitch=Math.asin(Math.max(-1,Math.min(1,aim[2])));
 rig.root.rotation.set(0,0,yaw);updateModelWorld(rig.root);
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
 if(sample.vehicleSeat&&(currentSupportAnimations()?.applySeat(actor,sample,clock,{shots:data.shots,order:data.order??Infinity})||currentVehicleSeats()?.apply(actor,sample,clock,actor.library||animationLibrary))){
  if(actor.rigVariant==='elite')actor.elitePoseState={clip:actor.seatAnimation.name,frame:actor.seatAnimation.frame,
   phaseSource:actor.seatAnimation.phaseSource,provenance:'installed-map-elite-seat-graph/film-clock-reconstruction'};
  actor.sample=sample;actor.aim=aim;actor.speed=0;actor.reload=Infinity;actor.airborne=null;actor.label.visible=false;actor.flash.visible=false;
  for(const carried of actor.guns.values())carried.root.visible=false;
  if(/AllowsWeapons/.test(sample.vehicleSeat.flags)&&data.supported.includes(track.id)){
   const hand=marker(rig,'right_hand'),bone=rig.bones[hand.bone];gun.root.position.copy(rig.root.worldToLocal(markerWorld(rig,'right_hand')));gun.root.quaternion.copy(rig.root.getWorldQuaternion(q()).invert().multiply(bone.getWorldQuaternion(q())).multiply(q().fromArray(hand.rotation)));gun.root.visible=true;updateModelWorld(gun.root);
  }
  return;
 }
 if(actor.rigVariant==='elite'){
  actor.motion=recordedMotion(track,clock,{...data.samplingOptions,order:data.order??Infinity});
  actor.airborne=bodyAirborne(track,clock);
  const localVelocity=v(...actor.motion.velocity).applyAxisAngle(axisZ,-yaw);
  const supportProfile=embedded?{...weaponBundles.get(data.actorWeapons?.[track.id]?.id)?.profile,...data.actorWeapons?.[track.id]}:data.weaponProfile;
  const supportPose=currentSupportAnimations()?.applyCarry(actor,supportProfile,{clock,order:data.order??Infinity,velocity:localVelocity,pitch,airborne:actor.airborne,action:data.actions?.[track.id],since:supportProfile?.since,shots:data.shots,locomotion:window.HaloPrototype?.nativeLocomotion!==false?nativeLocomotion:null});
  const carriedPod=supportProfile?.id==='missile-pod';
  const eliteBundle=carriedPod&&eliteTurretPose?eliteTurretPose:eliteReferencePose;
  const stance=eliteBundle===eliteReferencePose?eliteStance(track,clock,eliteBundle):null;
  actor.elitePoseState=supportPose||applyEliteAnimatedPose(rig,eliteBundle,{clock,lifeStart:track.start?.[0]??0,
   localVelocity:localVelocity.toArray(),airborne:actor.airborne,track,order:data.order??Infinity,stance,
   historyToken:window.parent.HaloBodyAnimationSource,
   historicalInputs:!carriedPod?t=>{if(t<track.start[0])return null;const sample=historicalBodySample(window.parent.HaloPlayback,track,t,window.parent.HALO_REPLAY.rate.value,data.samplingOptions);if(!sample?.position)return null;const motion=recordedMotion(track,t),aim=sample.aim?.direction??[1,0,0],yaw=Math.atan2(aim[1],aim[0]);return {clock:t,lifeStart:track.start[0],track,localVelocity:new T.Vector3(...motion.velocity).setZ(0).applyAxisAngle(axisZ,-yaw).toArray(),airborne:bodyAirborne(track,t),stance:eliteStance(track,t,eliteBundle),action:window.parent.HaloBodyAnimationSource?.sample(track,t).action};}:null,
   applyAction:!carriedPod?(action,mode)=>eliteBodyActions?.apply(rig,action,{mode}):null});
  // Throw, melee, reload, fire, ready and put away on the installed Elite graph (elite-body-actions.js).
  const eliteAction=!supportPose&&!carriedPod&&!actor.elitePoseState?.historicalComposition?eliteBodyActions?.apply(rig,data.actions?.[track.id],{mode:stance?.mode==='crouch'?'crouch':'combat'}):null;
  if(eliteAction)actor.elitePoseState={...actor.elitePoseState,action:eliteAction};
  updateModelWorld(rig.root);
  actor.nativePoseStatus=actor.elitePoseState.status;
  actor.ragdoll=null;actor.ragdollKey=null;
  for(const carried of actor.guns.values())carried.root.visible=carried===gun;
  const hand=marker(rig,'right_hand'),bone=rig.bones[hand.bone];
  gun.root.position.copy(rig.root.worldToLocal(markerWorld(rig,'right_hand')));
  gun.root.quaternion.copy(rig.root.getWorldQuaternion(q()).invert().multiply(bone.getWorldQuaternion(q())).multiply(q().fromArray(hand.rotation)));
  updateModelWorld(gun.root);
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
 actor.airborne=bodyAirborne(track,clock);
 const velocity=v(...motion.velocity);velocity.z=0;actor.motion=motion;
 const speed=Math.min(3,velocity.length()),localVelocity=velocity.clone().applyAxisAngle(axisZ,-yaw);
 const captured=nativeCapturedPoses?.sample(track,clock/60);
 const supportProfile=embedded?{...weaponBundles.get(data.actorWeapons?.[track.id]?.id)?.profile,...data.actorWeapons?.[track.id]}:data.weaponProfile;
 const supportPose=!captured&&currentSupportAnimations()?.applyCarry(actor,supportProfile,{clock,order:data.order??Infinity,velocity:localVelocity,pitch,airborne:actor.airborne,action:data.actions?.[track.id],since:supportProfile?.since,shots:data.shots,locomotion:window.HaloPrototype?.nativeLocomotion!==false?nativeLocomotion:null});
 if(captured&&nativeCapturedPoses.apply(rig,captured)===true){actor.nativePoseStatus='captured';actor.nativeCaptured={source:'observed-engine-poll-final-bones',clock:captured.frame.clock,datum:captured.frame.datum,sequence:captured.frame.sequence??null,halo3Sha256:nativeCapturedPoses.manifest.halo3Sha256??null,coherentPresentationFrame:false};}
 else if(supportPose){actor.nativePoseStatus=supportPose.status;actor.supportPose=supportPose;}
 else {actor.nativePoseStatus=nativeBodyMissReason(track,clock);const library=actor.library||animationLibrary;
  // The body faces its native facing (native-facing.js); the aim screen turns the upper body by aim - facing.
  const facing=nativeBodyFacing(track,clock,library);let bodyVelocity=localVelocity;actor.facing=facing;
  if(facing){rig.root.rotation.set(0,0,facing.facing);updateModelWorld(rig.root);bodyVelocity=velocity.clone().applyAxisAngle(axisZ,-facing.facing);(data.nativeAimYaw??={})[track.id]=wrapAngle(yaw-facing.facing);}
  else if(data.nativeAimYaw)delete data.nativeAimYaw[track.id];
  library.withPoseStorage(actor,()=>library.applyDirect([rig],library.thirdPerson(track,clock,withBodyStance(data,track,clock,library),bodyVelocity,pitch,actor.airborne)));alignHelmet(rig,aim);}
 const handMarker=marker(rig,'right_hand'),handBone=rig.bones[handMarker.bone];
 gun.root.position.copy(rig.root.worldToLocal(markerWorld(rig,'right_hand')));
 gun.root.quaternion.copy(rig.root.getWorldQuaternion(q()).invert().multiply(handBone.getWorldQuaternion(q())).multiply(q().fromArray(handMarker.rotation)));
 updateModelWorld(gun.root);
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
 actor.sample=sample;actor.aim=aim;actor.reload=reload;actor.speed=speed;if(embedded){actor.label.visible=false;gun.root.visible=data.supported.includes(track.id);actor.flash.visible=actor.flash.visible&&gun.root.visible;if(actor.leftGun)actor.leftGun.root.visible=gun.root.visible;}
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
 const replay=window.parent.HALO_REPLAY;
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
// The living third-person pose at the death boundary, rebuilt from the inputs
// the parent records for that boundary (action, native channel, weapon). This
// is the pose the death ping's state change captures (a4ee50).
const deathEntryPoseOwners=new WeakMap();
function deathLivingPose(death){
 const track=death?.track;if(!track||!death.sample?.position)return null;
 const clock=death.key[0],order=death.key[1]-1,library=weaponBundles.get(death.weaponId)?.library||animationLibrary;
 const aim=death.sample.aim?.direction??[1,0,0],yaw=Math.atan2(aim[1],aim[0]),pitch=Math.asin(Math.max(-1,Math.min(1,aim[2])));
 const motion=recordedMotion(track,clock,{...data.samplingOptions,order});
 const airborne=bodyAirborne(track,clock);
 const velocity=v(...motion.velocity);velocity.z=0;
 const living={...data,order,nativeCharacterChannels:{[track.id]:death.nativeCharacterChannel??null},actions:data.actions?{[track.id]:death.action??null}:data.actions};
 let owner=deathEntryPoseOwners.get(death);if(!owner)deathEntryPoseOwners.set(death,owner={});
 try{return library.withPoseStorage(owner,()=>library.thirdPerson(track,clock,withBodyStance(living,track,clock,library),velocity.applyAxisAngle(axisZ,-yaw),pitch,airborne));}
 catch{return null;}
}
// Death clip pose at `ageTicks` after the boundary, at the recorded corpse
// root. Engine dead bipeds keep animating until the ragdoll gate (3d1d28).
// For the first 0.2667 s the clip blends in from the last living pose.
function applyDeathClip(rig,plan,ageTicks,position,yaw,death=null){
 const rate=window.parent.HALO_REPLAY?.rate?.value??60,frame=deathClipFrame(plan.clip,ageTicks,rate);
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
function corpseCorrectionRequest(track,death,life,species){
 const replay=window.parent.HALO_REPLAY,options=replay?.gameOptions,defaults=deathSet(species)?.defaults;
 if(!options)return {omitted:'film game options unavailable'};
 if(options.gameSimulation!==4)return {omitted:`playback simulation type ${options.gameSimulation} not hosted (type 5 needs capsule overlap 1457B8)`};
 if(options.gameEngine===5)return {omitted:'Forge special-player test not hosted'};
 if(!defaults)return {omitted:'render-model defaults unavailable'};
 let inputs;try{inputs=corpseCorrectionInputs(replay,track.datum,death.key[0],options);}catch(error){return {omitted:error.message};}
 if(!inputs)return {omitted:'corpse lifetime not found'};
 // Authority is the film machine table's answer (1E364 -> ED1CC); a missing
 // identity is never assumed to be 0.
 const authority=correctionAuthority(options,inputs.name);
 if(authority===null)return {omitted:'correction authority unresolved: film header machine identities unavailable for '+inputs.name};
 // Authority 1 (recording machine's own unit) needs the game-engine teleporter
 // list for 13FBB4; an undecoded map variant cannot prove it, and a nonempty
 // list is refused because its channel mapping (sharedStorage -> +5) is unproven.
 if(authority===1){let teleporters;try{teleporters=corpseTeleporters(replay);}catch(error){return {omitted:'authority 1: '+error.message};}
  if(!teleporters)return {omitted:'authority 1: map variant not decoded (teleporter list for 13FBB4 unavailable)'};
  if(teleporters.length)return {omitted:'authority 1: teleporter channel unproven (map variant sharedStorage not traced to object properties +5); '+teleporters.length+' teleporter(s) on this map'};
  inputs={...inputs,teleporters};}
 // Root body node = first skeleton node with a PHMO body (pelvis); its
 // render-model default chain is what 1647C0 multiplies by the inverse of.
 const root=defaults.nodes.findIndex(n=>n.name==='pelvis');if(root<0)return {omitted:'pelvis node unavailable'};
 const chain=[],object=new T.Matrix4(),local=new T.Matrix4();
 for(let i=root;i>=0;i=defaults.nodes[i].parent)chain.unshift(i);
 for(const i of chain){const p=defaults.poses[i];object.multiply(local.compose(p.p,p.q,new T.Vector3(p.s,p.s,p.s)));}
 return {replicatedCorrections:{inputs,startClock:life.start[0],authority,rootNode:'pelvis',rootDefault:[...object.elements]}};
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
function corpseRelaxationRequest(rig,death,plan,species){
 const set=deathSet(species),relax=set?.bundle?.relaxationPose;
 if(species!=='spartan')return {omitted:'relaxation_poses not exported for '+species};
 if(!relax)return {omitted:'death bundle lacks relaxation_poses'};
 return relaxationTables({evaluator:set.evaluator,defaults:set.defaults,relax,bones:rig.bones.map(b=>b.name),gateLocal:name=>rig.byName[name].quaternion,
  living:deathLivingPose(death),gateTicks:plan.gateTicks,rate:window.parent.HALO_REPLAY?.rate?.value??60});
}
// Recorded corpse root velocity at the ragdoll start: the newest non-inherited
// motion row of this object between the death boundary and the start tick.
function corpseMotionAt(datum,deathKey,startKey){
 const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];let best=null;
 for(const t of window.parent.HALO_REPLAY?.tracks||[]){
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
 return {origin:animated?.position||death.sample.position,facing:corpseFacing(animated,death,fallbackAim)};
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
  const desktop=window.parent.MCCDesktop,mapSha256=replay?.map.sha256;
  // Every map first tries the installed engine's own corpse physics. A map
  // without native collision assets (for example multi-BSP campaign levels)
  // keeps the software reconstruction for the rest of this session.
  let nativeConfig=desktop?.native&&mapSha256&&replay.rate.value===60&&!nativeWorldUnavailable.has(mapSha256)?{filmId:new URL(window.parent.location.href).searchParams.get('film'),tickRate:60,mapSha256}:null;
  const identityFor=native=>JSON.stringify([data.nativePoseIdentity,native?NATIVE_CORPSE_VERSION:'software']);
  if(!physicsBake||physicsBakeIdentity!==identityFor(nativeConfig)){
   physicsBake?.dispose();physicsBake=null;preparedBodies.clear();unbakeableBodies.clear();mapMesh.updateMatrixWorld();
   if(nativeConfig){
    const candidate=new NativeCorpseBakeCache(desktop.native,nativeConfig);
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
 const generation=++preparationGeneration,sourceIdentity=JSON.stringify(data.nativePoseIdentity),replay=window.parent.HALO_REPLAY;
 // Concurrent corpse baking and GPU warmup can leave the world shader unlinked.
 // Keep overlap available for diagnostics, but serialize by default.
 const visibleOnly=scope==='window',start=performance.now(),jobs=[],overlapCorpseAndScene=prepareScene&&descriptors.length>0&&window.parent.HaloPreparationOverlap===true;let bake,jobError,done=0,contextKey=null,triangleMasks=new Map(),environmentSnapshots=new Map(),environmentClocks=new Map(),corpseJobs;
 const restoreLiveEnvironment=()=>applyEnvironmentGeometry(mapMesh,mapData,data.overlays?.environment,replayOverlays?.environment);
 const check=()=>{if(generation!==preparationGeneration||JSON.stringify(data.nativePoseIdentity)!==sourceIdentity||window.parent.HALO_REPLAY!==replay)throw Error('Playback preparation cancelled');if(jobError)throw jobError;};
 const backgroundSlices=!prepareScene;
 const scheduler=new PreparationScheduler({...(backgroundSlices?{budgetMs:2,wait:()=>new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)))}:{}),check,beforeYield:restoreLiveEnvironment,onYield:state=>window.slicePreview.preparationWork=state});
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
 else await replayOverlays?.groundWeapons.prepare(window.parent.HALO_REPLAY?.groundWeapons);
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
 if(nativeConfig)bake.prioritize(descriptors.map(({track,death})=>JSON.stringify([track.id,track.lifetime,death.key])));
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
  const state=window.parent.HaloEnvironment.sample(replay.environment,clock,Infinity,replay.mapVariant,false);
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
  for(const descriptor of descriptors.slice(0,window.parent.HaloPreparationBenchmarkDeaths||descriptors.length)){
  check();
  const {track,death}=descriptor,key=JSON.stringify([track.id,track.lifetime,death.key]),cacheKey=key+':'+(nativeConfig?contextKey:'recorded-environment');
  const species=deathSpeciesOf(track,death.key),rig=bakeRigs[species];if(!rig){unbakeableBodies.add(key);progress();continue;}
  // A corpse outside the ragdoll budget never ragdolls: nothing to bake.
  const plan=corpsePlan(death);if(!plan?.ragdoll||plan.species!==species){if(plan?.ragdoll)unbakeableBodies.add(key);progress();continue;}
  if(!preparedBodies.has(cacheKey)){
   const life=newPhysicsLife(rig,track,death,death.sample.aim?.direction||[1,0,0],plan);
   // Read the gate pose `rig` holds now, before any yield.
   const relaxation=nativeConfig?corpseRelaxationRequest(rig,death,plan,species):null;
   const anchors=new Float64Array(903);life.anchor.toArray(anchors,0);let prior=life.anchor.toArray();
   for(let i=1;i<=300;i++){const s=HaloPlayback.sampleTrack(track,life.start[0]+i,{interpolate:true,staleAfter:Infinity});prior=s?.position||prior;anchors.set(prior,i*3);const pending=scheduler.checkpoint('corpse-anchors');if(pending)await pending;}
   const environmentFrames=[],contextIds=new Uint32Array(301);let previous;
   if(!nativeConfig)for(let i=0;i<=300;i++){const snapshot=environmentAt(life.start[0]+i);contextIds[i]=snapshot.id;if(snapshot!==previous){environmentFrames.push({tick:i,...snapshot});previous=snapshot;}const pending=scheduler.checkpoint('corpse-environment');if(pending)await pending;}
   // Attach rejection handling before the first macrotask yield. A worker can
   // fail while other descriptors are still being prepared on this thread.
   const correction=nativeConfig?corpseCorrectionRequest(track,death,life,species):null,horizon=nativeConfig?corpseBakeHorizon(track,life):null;
   jobs.push(bake.prepare(key,nativeConfig?contextKey:'recorded-environment',{...(horizon?{horizonTicks:horizon}:{}),...(correction?.replicatedCorrections?{replicatedCorrections:correction.replicatedCorrections}:{}),...(correction?.omitted?{replicatedCorrectionOmitted:correction.omitted}:{}),...(relaxation?.relaxation?{relaxation:relaxation.relaxation}:{}),...(relaxation?.omitted?{relaxationOmitted:relaxation.omitted}:{}),rig:life.bakeRig,profile:deathSet(species).physics,species,velocity:[0,0,0],nativeVelocity:life.initialMotion.velocity,initialMotion:life.initialMotion,recordedTranslation:true,initialState:life.ragdoll.captureState(),anchors,enabledTriangles,environmentMeshes,...(!nativeConfig?{environmentFrames}:{})}).then(result=>{check();if(!nativeConfig)result.contextIds=contextIds;preparedBodies.set(cacheKey,result);progress();
    // The rest of the corpse's life finishes in the background; a failed or
    // cancelled extension keeps the published 300 ticks.
    result.extension?.then(full=>{if(preparedBodies.get(cacheKey)===result){preparedBodies.set(cacheKey,full);
     // A paused seek beyond the published prefix must present the completed
     // pose too; no transport tick or initial-bake progress will redraw it.
     if(actors.some(actor=>actor.track?.id===track.id&&actor.track.lifetime===track.lifetime&&actor.dead))resumePhysics();
    }},error=>{window.slicePreview.nativeCorpseExtensionError=error.message;});}).catch(error=>{jobError??=error;}));
  }else progress();
  const pending=scheduler.checkpoint('corpse-descriptor');if(pending)await pending;
 }
  restoreLiveEnvironment();corpseJobs=Promise.all(jobs);
  // The workers own their copied bake inputs now. Warm the restored scene while
  // they run, then join them before reporting playback ready.
  if(!overlapCorpseAndScene){await measureStage('corpse-wait',()=>corpseJobs);check();}
 }
 if(prepareScene){
 if(!visibleOnly){
  const markers=window.parent.HaloEnvironment.sample(replay.environment,data.clock,data.order??Infinity,replay.mapVariant,true);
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
  for(const texture of textures){renderer.initTexture(texture);const pending=scheduler.checkpoint('texture-upload');if(pending)await pending;}
 });
 await measureStage('scene-compile',()=>compilePreparedScene(visibleOnly));
 check();
 await measureStage('particle-depth',()=>particleDepth?.prepare());
 check();
 await measureStage('weapon-viewfinder',()=>weaponViewfinder.prepare());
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
  const retryNative=error===jobError&&bake instanceof NativeCorpseBakeCache&&bake===physicsBake&&generation===preparationGeneration&&JSON.stringify(data.nativePoseIdentity)===sourceIdentity&&window.parent.HALO_REPLAY===replay;
  if(bake&&bake===physicsBake&&generation===preparationGeneration)bake.cancel();
  if(retryNative){
   // Drain the cancelled native queue before replacing its backend. A seek or
   // film change during that wait must not launch stale software preparation.
   await Promise.all(jobs);
   if(generation!==preparationGeneration||JSON.stringify(data.nativePoseIdentity)!==sourceIdentity||window.parent.HALO_REPLAY!==replay)throw Error('Playback preparation cancelled');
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
// MCC samples the motion tracker every frame even while theater is paused (hud.js settleMs), so its
// trail collapses onto the blips. When the parent stops presenting first, redraw this frame once.
function scheduleSensorSettle(ms){
 clearTimeout(sensorSettleTimer);if(!(ms>0))return;const at=drawSequence;
 sensorSettleTimer=setTimeout(()=>{if(at!==drawSequence||window.parent?.HaloTransport?.running||window.slicePreview.pending)return;resumePhysics();},ms);
}
function resumePhysics(){
 if(physicsScheduled)return;physicsScheduled=true;
 setTimeout(()=>{physicsScheduled=false;try{draw();}catch(e){window.slicePreview.error=e.message;window.slicePreview.errorStack=e.stack;window.slicePreview.pending=null;window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready'));}},0);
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
  boxes.push({trackId:actor.track.id,enemy,rect:[Math.max(0,left),Math.max(0,top),Math.min(1,right),Math.min(1,bottom)]});
 }
 return boxes;
}
function draw(){if(!data||!hasReplayFrame)return;const drawStart=performance.now();drawSequence++;
 if(!window.parent?.HaloGraphicsRecovery?.pending)localWorld?.authoredPlayback?.collectExposureReadback(embedded?data.clock:data.start+time*60,data.pipeline?.epoch??null);
 if(!syncPreviewViewport())return;
 const wasPending=!!window.slicePreview?.pending,strictAnimation=strictNativeAnimation();
 // v9: per-phase timing instrumentation for 60fps audit
 const _t={physicsStart:0,physicsEnd:0,poseStart:0,poseEnd:0,drawStart:0,drawEnd:0};
 _t.physicsStart=performance.now();betaPoseMs=0;betaCorpseMs=0;
 physicsDeadline=_t.physicsStart+6;physicsChunkSteps=0;if(embedded)activateWeapon(data.weaponProfile);const clock=embedded?data.clock:data.start+time*60,death=embedded&&data.mode==='death';let focus;const environmentState=nativeEnvironmentState(data.overlays?.environment,localWorld?.scene,replayOverlays?.environment,localWorld?.authoredPlayback?.objects);const detailed=data.playerModels!==false,work={poseCalls:0,ragdollCalls:0,physicsSteps:0,capsuleUpdates:0};
 beginDrawCallAttribution(clock);
 // Corpse detail may arrive after a seek. Present the destination camera and
 // world immediately; only the unfinished corpse mesh waits for its bake.
 const fallbackTracks=[],missingBodyKeys=new Set(),awaitingBake=[];
 if(embedded&&data.preparationRequired&&detailed&&!strictAnimation){
  localWorld?.sync(data.visuals);
  for(const row of missingPreparedDeaths())missingBodyKeys.add(deathPreparationKey(row));
 }
 const fallbackBody=(actor,dead=true)=>{simpleBody(actor,actor.sample,clock,dead);actor.bodyFallback=true;fallbackTracks.push(actor.track.id);work.capsuleUpdates++;};
 // Before the ragdoll gate a corpse only plays its death clip; it needs no bake yet.
 const bodyNotPrepared=actor=>{const death=data.deaths?.[actor.track.id];if(!death)return false;const plan=corpsePlan(death);if(plan&&(!plan.ragdoll||clock-death.key[0]<plan.gateTicks))return false;return missingBodyKeys.has(JSON.stringify([actor.track.id,actor.track.lifetime,death.key]));};
  // The gate pose is a physics input, not a corpse pose for later replay time.
  // Hide this mesh until its exact pose arrives, without holding the frame.
  const interimCorpse=actor=>{awaitingBake.push(actor.track.id);const death=data.deaths[actor.track.id],plan=corpsePlan(death);
   actor.ragdoll?.endPresentation();actor.ragdoll=null;actor.ragdollKey=null;actor.ragdollInitialMotion=null;actor.corpsePlan=plan;actor.bodyFallback=false;
   actor.deathClipFrame=null;actor.corpsePending=true;actor.rig.root.visible=false;actor.capsule.root.visible=false;actor.label.visible=false;
   actor.gun.root.visible=false;actor.flash.visible=false;actor.nativePoseStatus='awaiting-native-corpse-bake';};
 if(detailed&&wasPending&&preparedPhysicsFrame===data){
  // A continuation advances only unfinished physics. Actor animation and
  // sampling already belong to this exact immutable bridge frame.
  // First Person deliberately hides the focus body after posing it. Visibility
  // cannot determine whether that actor exists when this same packet resumes.
  for(const actor of actors){if(!actor.track||!actor.rig.root.visible&&!actor.bodyFallback&&!actor.corpsePending&&actor.track.id!==data.focusTrack)continue;if(actor.dead&&!strictAnimation){if(actor.rigVariant==='elite'&&!eliteNativeCorpse(actor)){if(!eliteReferencePose?.deathValues)fallbackBody(actor);}else if(bodyNotPrepared(actor))interimCorpse(actor);else{actor.corpsePending=false;actor.rig.root.visible=true;work.ragdollCalls++;if(!poseCorpse(actor,clock))fallbackBody(actor);else actor.bodyFallback=false;}}if(actor.track.id===data.focusTrack)focus=actor;}
 }else{
 applyEnvironmentGeometry(mapMesh,mapData,data.overlays?.environment,replayOverlays?.environment);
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
 for(const actor of actors){
  actor.nativeCaptured=null;actor.nativePoseStatus='no-recorded-actor-sample';actor.carriedCandidates=[];actor.capsule.root.visible=false;actor.bodyFallback=false;actor.corpsePending=false;
  if(!actor.track){actor.rig.root.visible=false;actor.label.visible=false;actor.flash.visible=false;continue;}
  ensureActorBodyRig(actor,clock,data.order??Infinity);updateArmor(actor.rig,actor.track,clock,data.order??Infinity);actor.rig.finalizeBodyGeometry?.(localWorld?.authoredPlayback?.objects);const isFocus=actor.track.id===data.focusTrack,s=embedded?(data.actorSamples?.[actor.track.id]??(isFocus?data.focusSample:null)):HaloPlayback.sampleTrack(actor.track,clock,{...data.samplingOptions,order:data.order??Infinity});
  const dead=!!(embedded&&data.deadTracks?.includes(actor.track.id)),valid=!!(s?.position&&(s.status!=='stale'||embedded)&&s.status!=='saturated coordinate');
  actor.rig.root.visible=valid&&detailed;actor.label.visible=valid&&detailed;actor.flash.visible=false;if(!valid)continue;
  if(detailed){const seatProfile=currentVehicleSeats(),seatSupport=s.vehicleSeat&&!strictAnimation?
    currentSupportAnimations()?.supportStatus(actor,s)??seatProfile?.supportStatus(actor,s)??{supported:false,reason:seatProfile?'map-seat-clip-unavailable':
     'map-profile-'+(window.slicePreview.vehicleSeatResourceStatus?.status??'pending')}:null;
   const unsupportedSeat=seatSupport?.supported===false;
   if(dead&&!strictAnimation&&actor.rigVariant==='elite'&&!eliteNativeCorpse(actor)&&!eliteReferencePose?.deathValues||unsupportedSeat){actor.sample=s;actor.dead=dead;fallbackBody(actor,dead);
    if(unsupportedSeat)actor.nativePoseStatus='unsupported-seat-pose:'+s.vehicleSeat.label+':'+seatSupport.reason;
   }else{work.poseCalls++;pose(actor,s,clock,dead);actor.dead=dead;if(dead&&!strictAnimation){if(actor.rigVariant==='elite'&&!eliteNativeCorpse(actor)&&eliteReferencePose?.deathValues)actor.bodyFallback=false;else if(bodyNotPrepared(actor))interimCorpse(actor);else{work.ragdollCalls++;if(!poseCorpse(actor,clock))fallbackBody(actor);}}else{actor.ragdoll=null;actor.ragdollKey=null;}}}
  else if(strictAnimation){actor.nativePoseStatus='native-skeleton-rendering-disabled';actor.sample=s;actor.aim=s.aim?.direction??[1,0,0];actor.speed=0;actor.reload=Infinity;actor.capsule.root.visible=false;actor.gun.root.visible=false;actor.flash.visible=false;actor.label.visible=false;}
  else{simpleBody(actor,s,clock,dead);work.capsuleUpdates++;}
  if(isFocus)focus=actor;
 }
 preparedPhysicsFrame=data;
 }
 // Completion invalidates paused playback too. This is detail readiness, not
 // a pending frame: transport, HUD, camera and world all use the new cursor.
 window.slicePreview.bodiesAwaitingBake=awaitingBake.length?{clock,tracks:awaitingBake}:null;
 _t.physicsEnd=performance.now();_t.poseStart=_t.physicsEnd;// v9: timing
 work.physicsSteps=physicsChunkSteps;for(const key of Object.keys(bodyWorkTotals))bodyWorkTotals[key]+=work[key];window.slicePreview.bodyWork={...work,total:{...bodyWorkTotals}};
 animationBeta.poseCalls=work.poseCalls;animationBeta.ragdollCalls=work.ragdollCalls;animationBeta.physicsSteps=work.physicsSteps;
 animationBeta.activeDeaths=actors.filter(actor=>actor.track&&actor.dead&&actor.sample?.position).length;
 // Posed corpses: a ragdoll, or a death clip before the engine's ragdoll gate.
 animationBeta.animatedCorpses=actors.filter(actor=>actor.track&&actor.dead&&!actor.bodyFallback&&(actor.ragdoll||Number.isFinite(actor.deathClipFrame))&&actor.rig.root.visible).length;
 animationBeta.fallbackCorpses=actors.filter(actor=>actor.track&&actor.dead&&actor.bodyFallback).length;
 window.slicePreview.bodyFallback={clock,tracks:fallbackTracks};
 window.slicePreview.physics={backend:physicsBake instanceof NativeCorpseBakeCache?'native-authored-reconstruction':'software-reconstruction',nativeWorldUnavailable:Object.fromEntries(nativeWorldUnavailable),eliteDeath:deathAnimations?.eliteStatus??null,corpseGates:actors.filter(a=>a.track&&a.dead&&a.corpsePlan).map(a=>({trackId:a.track.id,species:a.corpsePlan.species,rig:a.rigVariant,ragdollBackend:a.ragdoll?.result?.backend??(a.ragdoll?'software':null),nativePhmo:a.ragdoll?.result?.provenance?.phmoTagName??null,gateTicks:a.corpsePlan.gateTicks,ragdoll:a.corpsePlan.ragdoll,phase:a.deathClipFrame===null||a.deathClipFrame===undefined?'ragdoll':'death-clip',clip:a.corpsePlan.clip.name,clipFrame:a.deathClipFrame??null,source:a.corpsePlan.source,evidence:a.corpsePlan.evidence})),mccTrajectoryVerified:false,chunkMs:performance.now()-drawStart,chunkSteps:physicsChunkSteps,lifeCache:physicsLives.size,preparedLives:preparedBodies.size,cacheHits:physicsCacheHits,collision:{...mapCollision.stats}};
 window.slicePreview.pending=null;
 _t.poseEnd=performance.now();// v9: timing
 const drawPhase=window.HaloPrototype?.drawPhaseTimings===true?new DrawPhaseTimings({clock,frameId:data.frameTraceId,requestId:data.frameTraceRequestId}):null;
 if(drawPhase)window.slicePreview.pendingDrawPhaseTimings=null;
 if(!focus){if(embedded)throw Error('Selected player is missing from the animated frame');return;}
 const ammo={...sampleAmmo(data.ammo,clock),infiniteReserve:!!data.ammo?.infiniteReserve},inspection=$('clip').value!=='recorded';
 updateArmor(fp,focus.track,clock,data.order??Infinity);fp.finalizeBodyGeometry?.(localWorld?.authoredPlayback?.objects);
 updateAmmoDisplay(fpGun,inspection?null:ammo.loaded);updateAmmoDisplay(focus.gun,inspection?null:ammo.loaded);
 $('ammo').hidden=true;$('ammo-count').textContent=inspection?'--':ammo.loaded===null?'--':String(ammo.loaded).padStart(2,'0');
 $('ammo-detail').textContent=inspection?'CLIP INSPECTION':ammo.reloading?'RELOADING / ESTIMATED':'MAGAZINE / ESTIMATED';
 const inputTimeline=Number.isInteger(focus.track.slot)?playerTimeline(window.parent.HALO_REPLAY.playerInputFrames||[],focus.track):null;
 const playerFrame=inputTimeline?.frame(clock,data.order??Infinity)??{clock,tick:Math.floor(clock),fraction:clock-Math.floor(clock),order:data.order??Infinity,trackId:focus.track.id,lifetime:focus.track.lifetime};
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
 for(const b of weaponBundles.values())if(b.fpGunLeft)b.fpGunLeft.root.visible=false;window.slicePreview.firstPersonDual=null;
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
  applyOrbitCamera(camera,data.orbitCamera,renderWidth,renderHeight,window.parent.HaloRenderer.basis);
 }else if(data.followCamera){
  camera.up.set(0,0,1);
  const source=data.followCamera,basis=window.parent.HaloRenderer.basis(source),forward=v(-basis[2],-basis[5],-basis[8]);
  camera.position.set(...source.center).addScaledVector(forward,-(source.safeDistance??source.distance));camera.lookAt(camera.position.clone().add(forward));camera.fov=source.fov*180/Math.PI;clip.constant=100;actorRoot(focus).visible=!focus.corpsePending&&!!(source.thirdPerson||source.freecam)&&(!strictAnimation||!!focus.nativeCaptured);
 }else if(death){
  camera.up.set(0,0,1);
  if(!deathCamera)throw Error('Native death-camera globals unavailable for this map');
  // Native target is node 0 (pelvis) of the dead unit (216838 -> 345138), not
  // the object origin; use the posed corpse rig when it is the presented body.
  const deathNode0=focus.rig?.bones?.[0]&&!focus.bodyFallback&&!focus.corpsePending?focus.rig.bones[0].getWorldPosition(v()).toArray():null;
  const deathRecord=data.deaths[focus.track.id],nativeDeath=nativeDeathCameraInputs(deathRecord),deathSample={death:deathRecord,track:focus.track,bodyPosition:deathNode0??focus.sample.position,killerPosition:deathRecord?.killerPosition??null,clock,
   rayFraction:(origin,delta)=>{const direction=v(...delta),length=direction.length();if(!length)return null;raycaster.set(v(...origin),direction.divideScalar(length));raycaster.near=0;raycaster.far=length;const hit=raycaster.intersectObject(mapMesh)[0];return hit?hit.distance/length:null;}};
  // Origin = the dead unit's object origin (command +0x88), the recorded root.
  if(nativeDeath.status==='native')try{deathCameraState=deathCamera.sample({...deathSample,collisionWorld:nativeDeath.world,origin:focus.sample.position,fallLatch:nativeDeath.fallLatch});}
   catch(error){console.error('Native death camera failed',error);Object.assign(nativeDeath,{status:'error',reason:error.message});}
  if(nativeDeath.status!=='native')deathCameraState=deathCamera.sample(deathSample);
  deathCameraState.native={status:nativeDeath.status,reason:nativeDeath.reason??null,fall:nativeDeath.fall??null,killer:deathRecord?.killer?{source:deathRecord.killer.source,reason:deathRecord.killer.reason}:null,triangles:nativeDeath.triangles??null,worldBuildMs:nativeDeath.worldBuildMs??null,
   unmodelled:'object collision, water planes, structure feature sweep 0x180181348, observer position/orientation channel smoothing'};
  camera.position.fromArray(deathCameraState.position);camera.lookAt(camera.position.clone().add(v(...deathCameraState.forward)));applyNativeWorld(profileFov);clip.constant=100;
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
  }else {camera.position.copy(p).add(v(0,0,firstPersonEyeHeight(focus.track,clock)));applyFirstPersonLookDown(focus,clock,aim,detailed&&!strictAnimation&&!focus.bodyFallback&&!focus.dead);camera.lookAt(camera.position.clone().add(aim));}
  // The following camera's field of view is the MCC profile vehicle FOV (0x18017EC48).
  applyNativeWorld(followingCamera?window.parent.HaloVehicleCamera.vehicleFov(data.vehicleFovHorizontal):profileFov);if(fp.root.visible)nativeForeground=nativeForegroundProjection(nativeWorld);clip.constant=100;
  fp.reset();fpGun.reset();const orient=q().setFromEuler(new T.Euler(0,-Math.asin(aim.z),yaw,'ZYX'));
  // Source animation positions are relative to its camera_control origin.
  // Both meshes use the same animation hierarchy; no hand IK or invented recoil.
  fp.root.quaternion.copy(orient);fpGun.root.quaternion.copy(orient);
  const nativeOffset=v(...animationLibrary.metadata.centeredWeaponOffset).applyQuaternion(orient);
  fp.root.position.copy(camera.position).add(nativeOffset);fpGun.root.position.copy(camera.position).add(nativeOffset);
  const dualFirstPerson=!strictAnimation&&$('clip').value==='recorded'?applyFirstPersonDual(focus,clock,orient,camera.position.clone().add(nativeOffset)):null;
  if(dualFirstPerson)animationState=dualFirstPerson;
  else if(!strictAnimation)animationLibrary.withPoseStorage(fp,()=>{
   let motion=null;if($('clip').value==='recorded')try{motion=firstPersonMotionSample(focus.track,clock);}catch(e){firstPersonMotionState={status:'failed',reason:e.message};}
   try{animationState=$('clip').value==='recorded'?animationLibrary.firstPerson(focus.track,clock,data,focus.airborne?0:focus.speed,motion,firstPersonEndedAction(focus.track,clock),tick=>singleFirstPersonSnapshot(focus.track,tick,animationLibrary)):animationLibrary.inspect($('clip').value,time);}
   catch(e){if(!motion)throw e;firstPersonMotionState={status:'failed',reason:e.message};animationState=animationLibrary.firstPerson(focus.track,clock,data,focus.airborne?0:focus.speed);}
   window.slicePreview.firstPersonMotion=firstPersonMotionState;
  animationLibrary.applyDirect([fp,fpGun],animationState.pose);});
  else animationState=null;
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
 const damageResponses=nativeImpactScene?.dispatch?.damageResponses??null,damageReplay=window.parent.HALO_REPLAY;
 if(damageResponseEnabled&&nativePerspective!==null&&damageResponse.tables&&directionalDamage){
  if(damageResponses?.schema!=='halo3-damage-responses/v1')damageResponseState={active:false,reason:'scene-predates-damage-response-export'};
  else if(!damageReplay?.events)damageResponseState={active:false,reason:'full-replay-events-unavailable'};
  else{
   const rate=data.rate?.value??60,key=focus.track.id+':'+focus.track.datum;
   if(damageResponse.starts?.replay!==damageReplay||damageResponse.startsKey!==key||damageResponse.starts?.responses!==damageResponses){
    const sampleTrack=window.parent.HaloPlayback?.sampleTrack;
    damageResponse.starts={...damageResponseStarts({events:damageReplay.events,track:focus.track,responses:damageResponses,rate,
     facingAt:(tick,order)=>inputTimeline?.frame(tick,order).direction??sampleTrack?.(focus.track,tick,{order,interpolate:true,staleAfter:Infinity})?.aim?.direction??null}),replay:damageReplay,responses:damageResponses};
    damageResponse.startsKey=key;
   }
   // player_effect_globals +0x30: game seconds of this frame (0 while paused or on a backwards seek).
   const {sample,dt}=damageResponse.playback.sample({starts:damageResponse.starts.starts,clock,order:data.order??Infinity,rate,table:directionalDamage.table,tables:damageResponse.tables,rng:damageResponse.rng},data.pipeline?.epoch??null);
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
    for(const root of [fp.root,fpGun.root,focus.flash,...[...weaponBundles.values()].map(b=>b.fpGunLeft?.root)])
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
 if(!damageResponseState.active)damageResponse.sample=null;
 // Read by authored-lighting-playback.js for motion_blur_adjustment (1405B7F70).
 window.slicePreview.damageResponse={motionBlur:damageResponse.sample?.motionBlur??[1,1,1]};
 let zoomState=null;
 if(view==='first'&&!death&&!data.followCamera&&(data.nativeZoom||data.playbackZoom)){
  zoomState=(data.nativeZoom?resolveNativeZoom:resolvePlaybackZoom)({... (data.nativeZoom||data.playbackZoom),baseFovRadians:profileFov});
  applyNativeWorld(Math.min(NATIVE_CAMERA.maximumHorizontalFov,zoomState.cameraFovRadians??zoomState.targetFovRadians));
 }
 if(nativeForeground)nativeForeground=nativeForegroundProjection(nativeWorld);
 drawPhase?.mark('setup-camera-pose');
 window.slicePreview.zoomState=zoomState;
 window.slicePreview.supportCamera=carriedCameraState;
 configureMapCameraClipping(death);
 // Weapon marker world matrices for effect layers (weapon-marker-world.js), published after poses.
 weaponMarkers.begin(++weaponMarkerFrame);
 const fpLeftGun=[...weaponBundles.values()].find(b=>b.fpGunLeft?.root.visible)?.fpGunLeft??null;
 const publishWeapons=(actor,mode,gun,left)=>{
  const state=data.actorWeapons?.[actor.track.id]??null,hands=dualHands(state);
  if(gun?.root.visible){gun.root.updateMatrixWorld(true);weaponMarkers.publish(actor.track.id,mode,gun,state);}
  if(hands&&left?.root.visible){left.root.updateMatrixWorld(true);weaponMarkers.publish(actor.track.id,mode,left,{weaponTagIndex:hands.secondaryTagIndex,weaponSlot:hands.secondarySlot,since:state.secondarySince??actor.track.start});}
 };
 if(fp.root.visible)publishWeapons(focus,'first',fpGun,fpLeftGun);
 // Native attachment lights stay on the world weapon even while its owner's
 // body is hidden by first-person presentation. Its pose was evaluated above.
 for(const a of actors)if(a.track&&(actorRoot(a).visible||a===focus&&fp.root.visible))publishWeapons(a,'third',a.gun,a.leftGun);
 window.slicePreview.weaponMarkerFrame=weaponMarkerFrame;
 window.slicePreview.weaponMarkerWorld=(trackId,markerName,cameraMode,frame,identity)=>weaponMarkers.weaponMarkerWorld(trackId,markerName,cameraMode,frame,identity);
 if(data.orbitCamera)applyOrbitCamera(camera,data.orbitCamera,renderWidth,renderHeight,window.parent.HaloRenderer.basis);else{camera.isPerspectiveCamera=true;camera.isOrthographicCamera=false;camera.updateProjectionMatrix();}
 stage.classList.toggle('first-person',view==='first');
 const candidates=actors.filter(a=>a!==focus&&actorRoot(a).visible).map(a=>({id:a.track.id,team:a.track.team,dead:a.dead,points:[.4,.6,.72].map(z=>[a.sample.position[0],a.sample.position[1],a.sample.position[2]+z])}));
 const targetStart=performance.now();
 // CHUD crosshair colour from the followed player's recorded aim-assist targeting (native-crosshair-state.js).
 // HaloPrototype.nativeCrosshair=false restores the earlier geometric prototype (targeting.js).
 let target=null;
 if(view==='first'&&data.weaponSupported!==false&&!inspection){
  if(window.HaloPrototype?.nativeCrosshair!==false){
   try{
    const replay=window.parent.HALO_REPLAY,modes=window.parent.HaloGameModeState,modeData=modes?.forReplay?.(replay)??null;
    const live=t=>t.start[0]<=clock&&(!t.end||clock<t.end[0]);
    const hostile=modes?.hostile?(a,b)=>modes.hostile(replay,modeData,a,b,{clock,order:data.order??Infinity,teamOfPlayer:slot=>replay.tracks.find(t=>t.slot===slot&&live(t))?.team??null}):null;
    target=nativeCrosshairState({frames:replay?.playerInputFrames,track:focus.track,clock,order:data.order??Infinity,tracks:replay?.tracks??[],hostile});
    if(needsCrosshairReconstruction(replay,focus.track,target)){
     const enemy=enemyUnderAim(camera.position.toArray(),aim.toArray(),focus.track.team,candidates,(origin,point,d)=>{
      const from=v(...origin),direction=v(...point).sub(from).normalize();raycaster.set(from,direction);raycaster.far=Math.max(0,d-.025);
      return raycaster.intersectObject(mapMesh,true).length>0||!!replayOverlays?.environment.models?.group&&raycaster.intersectObject(replayOverlays.environment.models.group,true).length>0;
     },data.weaponProfile?.targeting?.range??17,data.weaponProfile?.targeting?.angle??3,hostile);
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
 const targetMs=performance.now()-targetStart;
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
  const replay=window.parent.HALO_REPLAY,rate=data.rate?.value??60;
  if(!directionalDamage.map)directionalDamageState={active:false,reason:'map-not-in-directional-damage-table'};
  else if(!replay?.events)directionalDamageState={active:false,reason:'full-replay-events-unavailable'};
  else{
   const startsKey=focus.track.id+':'+focus.track.datum;
   if(directionalDamage.replay!==replay||directionalDamage.startsKey!==startsKey){
    directionalDamage.starts=directionalDamageStarts({events:replay.events,track:focus.track,map:directionalDamage.map,rate});
    directionalDamage.replay=replay;directionalDamage.startsKey=startsKey;directionalDamage.memory.clear();directionalDamage.blobMemory.clear();directionalDamage.last=null;
   }
   // Game time is whole ticks (36F600); side hysteresis restarts on a backwards seek.
   const now=Math.floor(clock);if(directionalDamage.last!==null&&now<directionalDamage.last){directionalDamage.memory.clear();directionalDamage.blobMemory.clear();}directionalDamage.last=now;
   camera.updateMatrixWorld();const e=camera.matrixWorld.elements;
   const arrows=sampleDirectionalArrows({starts:directionalDamage.starts.starts,table:directionalDamage.table,now,order:data.order??Infinity,
    forward:[-e[8],-e[9],-e[10]],up:[e[4],e[5],e[6]],desiredForward:aim.toArray(),memory:directionalDamage.memory});
   hud.directionalDamage=arrows;
   // Blob pass 1409ABCA0: same slots, render-camera projection, curved-HUD frame.
   // Placement (glow centre = data + W/2,H/2) is code-derived from both binaries, capture-pending.
   const hudRect=hud.stage.getBoundingClientRect();let blobs=null;
   if(window.HaloHudProjection.frame&&hud.directionalBlobs){
    blobs=sampleDirectionalBlobs({starts:directionalDamage.starts.starts,table:directionalDamage.table,now,order:data.order??Infinity,
     forward:[-e[8],-e[9],-e[10]],up:[e[4],e[5],e[6]],right:[e[0],e[1],e[2]],projection:camera.projectionMatrix.elements,
     viewport:{width:hudRect.width,height:hudRect.height},frame:window.HaloHudProjection.frame(hudRect.width,hudRect.height),
     desiredForward:aim.toArray(),memory:directionalDamage.blobMemory,colors:hud.directionalBlobs.table.responses});
    hud.directionalDamageBlobs=blobs;
   }
   directionalDamageState={active:arrows.length>0||!!blobs?.live,reason:arrows.length||blobs?.live?null:'no-live-slot',arrows,blobs,starts:directionalDamage.starts.starts.length,unsupported:[...directionalDamage.starts.unsupported,...(blobs?.unsupported??[])],
    parity:{blobPass:!!blobs,blobPlacement:'code-derived-capture-pending',attackerWeaponPosition:!arrows.some(a=>a.directionStandIn),crosshairAnchor:'viewer-reticle-640-360'}};
  }
 }
 if(data.presentation?.playerInfo===false||data.presentation?.cleanFeed)for(const actor of actors)actor.label.visible=false;
 const hudState=hud.draw(vehicleHudThirdPerson?{...data,vehicleHudThirdPerson}:data,focus.track,clock,ammo,view==='first'||vehicleHudThirdPerson,inspection,target,interactionVisible);
 scheduleSensorSettle(hudState?.motionTracker?.settleMs);
 drawPhase?.mark('setup-targeting-hud');
 const scoreboardScreenState=nativeScoreboard.draw(inspection?null:data.nativeScoreboard);
 // observer_camera_list_screen: visible while a player is followed (also during his death camera).
 // The camera-list bar belongs to MCC's theater UI (shown with the theater controls), not to the
 // rendered game frame: native first-person frames (e.g. Cyberdyne tick 3606) do not show it, and
 // the viewer has no theater-UI visibility state to drive it. Opt-in only.
 const observerNameplateState=observerNameplate.draw(window.HaloPrototype?.observerNameplate!==true||inspection||data.orbitCamera||data.followCamera?.freecam?null:data.observerNameplate);
 // render_screen_flashes (14167A1E9) defaults on and render_disable_screen_effects_not_first_person
 // (143F85D7B) off, so the flash shows in every native perspective of the watched user.
 const damageScreenFlash={...presentDamageScreenFlash(damageResponse.sample?.screenFlash??null),damageResponse:damageResponseState};
 $('action').textContent=view==='first'&&animationState?'Original clip / '+animationState.selected:focus.reload<1.9?'Battle Rifle \u00b7 reload pose':fireAge(focus.track,clock)<.2?'Battle Rifle \u00b7 recorded fire':'Battle Rifle \u00b7 '+(focus.speed>.15?'moving':'holding');
 $('seek').value=time;$('time').textContent=time.toFixed(2)+' / 10.00 s';$('crosshair').style.display=view==='first'?'block':'none';
 localWorld?.sync(data.visuals);
 if(window.HaloPrototype?.sentinelForegroundMaterials===true){
  sentinelForeground??=new SentinelForegroundMaterials(renderer,camera,scene,()=>{if(window.slicePreview?.ready)window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready'));},()=>!!localWorld?.authoredPlayback?.objects);
  sentinelForeground.sync(localWorld?.scene,{gun:fpGun,arms:fp},localWorld?.authoredPlayback?.world);
  sentinelForeground.updateColors();
 }else if(sentinelForeground){sentinelForeground.dispose();sentinelForeground=null;}
 // Elite change-color albedo inputs for the object-probe-off route (installEliteAlbedo).
 if(!embedded||prototypeFlags.objectLighting===false)(eliteSourceAlbedo??=new EliteSourceAlbedo(renderer)).sync(localWorld?.scene);
 hud.syncMapSources(localWorld?.scene);mapViewfinders.sync(localWorld?.scene);replayOverlays?.objectives?.syncPalette(localWorld?.scene);
 equipmentScene?.sync(localWorld?.scene);
 drawPhase?.mark('setup-scene-sync');
 const equipmentState=equipmentScene?.update(data.equipment,clock,data.order??Infinity,data.rate?.value??60);
 window.slicePreview.equipment=equipmentState;
 if(localWorld?.scene){localWorld.scene.equipmentLights=equipmentState?.lights??null;localWorld.scene.setEquipmentLights?.(equipmentState?.lights??null);}
 drawPhase?.mark('setup-equipment');
 // Recorded projectile impact events 5/6 only (native-impact-effects.js). Old caches: no-op.
 nativeImpactScene?.sync(localWorld?.scene,window.parent.HALO_REPLAY?.events);
 shieldCollapse.setScreenEffectCatalog(nativeImpactScene?.screenCatalog??null);
 // Type 6 object impacts: object datum = event participant 0, node = payload node.
 // Node index -> name uses the same biped collision node table as weapon_fire shot
 // records (both index object+0x138). Only presented detailed biped rigs resolve.
 const impactObjectNodeWorld=(datum,nodeIndex,key)=>{
  if(!bipedCollision||!Number.isInteger(nodeIndex)||nodeIndex<0||!Array.isArray(key))return null;
  const inside=(t,corpse)=>(t.start[0]<key[0]||t.start[0]===key[0]&&t.start[1]<=key[1])&&(corpse||!t.end||key[0]<t.end[0]||key[0]===t.end[0]&&key[1]<t.end[1]);
  const a=actors.find(x=>x.track&&x.track.datum===datum&&inside(x.track,x.dead)&&x.rig.root.visible);
  if(!a){
   const parent=window.parent,vehicle=parent.HaloVisibleVehicleTimeline?.sample(key[0],key[1])?.instances.find(v=>v.datum===datum);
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
  const local=attachment.orientation&&window.parent.HaloQuantization?.orientation(attachment.orientation);
  if(!local)return position;
  world.multiply(new T.Matrix4().makeBasis(new T.Vector3(...local.forward),new T.Vector3(...local.left),new T.Vector3(...local.up)));
  return {position,orientation:Object.fromEntries(['forward','left','up'].map((axis,i)=>[axis,new T.Vector3().setFromMatrixColumn(world,i).normalize().toArray()]))};
 };
 window.slicePreview.nativeImpactEffects=strictAnimation?nativeImpactScene?.hide()??null:nativeImpactScene?.update(clock,data.order??Infinity,{objectNodeWorld:impactObjectNodeWorld})??null;
 window.slicePreview.nativeDecals=strictAnimation?nativeDecals?.hide()??null:nativeDecals?.update(nativeImpactScene,clock,data.order??Infinity)??null;
 drawPhase?.mark('setup-impact-effects');
 // Recorded damage_section_response effects and object attachment effects holding sefc parts
 // (object-screen-effects.js), posed from the recorded vehicle/equipment/environment objects.
 objectScreenEffects?.sync(nativeImpactScene?.dispatch??null,window.parent.HALO_REPLAY,nativeImpactScene?.screenCatalog??null);
 const recordedObjectPoseAt=recordedObjectPose(window.parent.HALO_REPLAY,window.parent.HaloVisibleVehicleTimeline);
 window.slicePreview.objectScreenEffects=strictAnimation?null:objectScreenEffects?.update(clock,data.order??Infinity,recordedObjectPoseAt,data.rate?.value??60)??null;
 // Their particles (object-response-effects.js); the overlay environment's layer path stands down.
 nativeObjectResponseScene?.sync(nativeImpactScene,window.parent.HALO_REPLAY,recordedObjectPoseAt);
 if(replayOverlays?.environment)replayOverlays.environment.nativeResponseParticles=!!nativeObjectResponseScene?.dispatch;
 window.slicePreview.nativeObjectResponseEffects=strictAnimation?nativeObjectResponseScene?.hide()??null:nativeObjectResponseScene?.update(clock,data.order??Infinity)??null;
 // Their sounds go to the replay mixer as one schedule per timeline (replay-audio.js setEffectSounds).
 const responseSounds=nativeObjectResponseScene?.effectSoundSchedule();
 if(responseSounds&&responseSounds!==pushedResponseSounds){pushedResponseSounds=responseSounds;window.parent.HaloReplayAudio?.setEffectSounds?.(responseSounds);}
 nativeFiringScene?.sync(nativeImpactScene,window.parent.HALO_REPLAY?.events,window.parent.HALO_REPLAY?.tracks,data.recorderFire?.shots??null);
 // Weapon object lighting (packed lighting_constants[10]) from the presented
 // weapon rig's bound native object material; null when no probe is bound.
 const weaponParentLighting=(trackId,weaponTagIndex,weaponSlot)=>{
  const objects=localWorld?.authoredPlayback?.objects;if(!objects?.entries)return null;
  for(const mode of ['third','first']){
   const rig=weaponMarkers.weaponRig(trackId,mode,weaponMarkerFrame,{weaponTagIndex,weaponSlot});let sh=null;
   rig?.root?.traverse(o=>{if(sh||!o.isMesh)return;for(const m of Array.isArray(o.material)?o.material:[o.material]){const u=objects.entries.get(m)?.uniforms;if(u?.objectProbeEnabled?.value){sh=u.objectSH.value;break;}}});
   if(sh)return sh;
  }
  return null;
 };
 const firstPersonEffectOwner=(view==='first'&&!death&&!inspection&&!data.orbitCamera&&!data.followCamera&&fp.root.visible)?focus.track.id:null;
 window.slicePreview.nativeFiringEffects=strictAnimation?nativeFiringScene?.hide()??null:nativeFiringScene?.update(clock,data.order??Infinity,{
  markerWorld:window.slicePreview.weaponMarkerWorld,markerFrame:weaponMarkerFrame,
  firstPersonTrackId:firstPersonEffectOwner,
  zoomLevel:data.nativeViewZoom?.level,
  parentLighting:weaponParentLighting
 })??null;
 // Weapon attachment effects follow the presented weapon markers; HaloPrototype.weaponAttachmentEffects=false turns them off.
 nativeAttachmentScene?.sync(nativeImpactScene,window.parent.HALO_REPLAY);
 window.slicePreview.nativeAttachmentEffects=strictAnimation||window.HaloPrototype?.weaponAttachmentEffects===false?nativeAttachmentScene?.hide()??null:nativeAttachmentScene?.update(clock,data.order??Infinity,{
  weapons:weaponMarkers.published(),markerInstances:(trackId,name,mode,identity)=>weaponMarkers.weaponMarkerInstances(trackId,name,mode,weaponMarkerFrame,identity),
  weaponInputs:data.weaponLightingInputs,powerHistory:data.weaponPowerHistory,weaponDefinitions:localWorld?.authoredPlayback?.objects?.queries?.objectsById,
  firstPersonTrackId:firstPersonEffectOwner,zoomLevel:data.nativeViewZoom?.level,parentLighting:weaponParentLighting
 })??null;
 drawPhase?.mark('setup-firing-effects');
 // Object hits use the presented third-person rigs; capsules and hidden rigs are not posed nodes.
 const nativeShots=replayOverlays?.nativeShots,posedRigs=new Set();
 nativeObjectHitScene?.sync(nativeImpactScene,window.parent.HALO_REPLAY,bipedCollision,nativeShots?.data,nativeShots?.weaponTags);
 window.slicePreview.nativeObjectHitEffects=strictAnimation?nativeObjectHitScene?.hide()??null:nativeObjectHitScene?.update(clock,data.order??Infinity,{
  characterKind:(trackId,key)=>{const a=actors.find(x=>x.track?.id===trackId);return a?recordedAppearance(a.track,key[0],key[1])?.model===1?'elite':'spartan':null;},
  nodeWorld:(trackId,name,kind)=>{const a=actors.find(x=>x.track?.id===trackId);if(!a||a.rigVariant!==kind||!detailed||a.bodyFallback||!a.rig.root.visible)return null;
   const bone=a.rig.byName[name];if(!bone)return null;if(!posedRigs.has(a)){a.rig.root.updateMatrixWorld(true);posedRigs.add(a);}return bone.matrixWorld.elements;},
  shieldVitality:(track,key)=>{let value=null;for(const row of track.vitality||[]){if(row.inherited||!row.shield)continue;if(row.key[0]>key[0]||row.key[0]===key[0]&&row.key[1]>key[1])break;value=row.shield.value;}return value;},
  clipRay:nativeShots?.clipRay?(o,d,m)=>nativeShots.clipRay(new T.Vector3(...o),new T.Vector3(...d),m):null
 })??null;
 // Footstep effects at the presented rigs' contact point markers (0x37F3D8).
 nativeFootstepScene?.sync(nativeImpactScene,window.parent.HALO_REPLAY,{collision:livingCollision(),eliteBundle:eliteReferencePose,airborneState:bodyAirborne});
 window.slicePreview.nativeFootstepEffects=strictAnimation?nativeFootstepScene?.hide()??null:nativeFootstepScene?.update(clock,data.order??Infinity,{
  markerWorld:(trackId,name)=>{const a=actors.find(x=>x.track?.id===trackId);if(!a||!detailed||a.bodyFallback||!a.rig.root.visible||!marker(a.rig,name))return null;
   if(!posedRigs.has(a)){a.rig.root.updateMatrixWorld(true);posedRigs.add(a);}return markerWorld(a.rig,name).toArray();}
 })??null;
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
  const overlayState=replayOverlays?.update({...data,animationFidelityMode:animationFidelityMode(),firstPersonLifetime,firstPersonMuzzle,overlays:{...data.overlays,environment:environmentState}},nativeCamera,focus.track.id,handRigs,camera);
 drawPhase?.mark('setup-replay-overlays');
 window.slicePreview.shieldCollapse=shieldCollapse.update(strictAnimation?[]:actors,data.shieldInputs,clock,data.order??Infinity,data.rate?.value??60,
  actor=>detailed&&actor.rig.root.visible&&marker(actor.rig,'body')?markerWorld(actor.rig,'body').toArray():null,
  actor=>actor===focus&&view==='first'&&!inspection&&window.slicePreview.followingCamera?.status!=='native');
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
 for(const bundle of weaponBundles.values()){
  const track=!death&&!inspection?focus.track:null;
  bundle.camoArms?.update(null,track,clock,data.order??Infinity,data.equipment);
  bundle.camoWeapon?.update(null,track,clock,data.order??Infinity,data.equipment);
  bundle.camoWeaponLeft?.update(null,track,clock,data.order??Infinity,data.equipment);
 }
 window.slicePreview.camo=camoPass?.state??[];
 const viewZoom=data.nativeViewZoom;
 const zoomRenderSuppressed=view==='first'&&!death&&!data.followCamera&&!inspection&&['recorded-view-control','review-control'].includes(viewZoom?.provenance)&&nativeZoomSuppressesFirstPersonPass(viewZoom.level);
 if(zoomRenderSuppressed){fp.root.visible=false;fpGun.root.visible=false;focus.flash.visible=false;if(fpLeftGun)fpLeftGun.root.visible=false;}
 const focusShieldInput=shieldInputForActor(data.shieldInputs?.[focus.track.id],focus.track,clock,data.order??Infinity);
 const firstPersonShieldView=fp.root.visible&&!focus.dead&&!inspection&&!data.followCamera&&!data.orbitCamera;
 fp.armorShield?.update(firstPersonShieldView?focusShieldInput:null);
 // Representation first-person body on the focus unit's posed nodes: the last native FP list entry (unsquished).
 const fpBody=firstPersonBody.update({scene,mapHash:window.HALO_MAP.sourceMapHash,rig:focus.rig,species:recordedAppearance(focus.track,clock,data.order??Infinity)?.model,
  regions:resolveRecordedAppearance(focus.track,clock,data.order??Infinity,armorCustomization).regions,airborne:!!focus.airborne,cameraForward:camera.getWorldDirection(v()),
  visible:detailed&&!strictAnimation&&!!nativeForeground&&fp.root.visible&&!focus.dead&&!focus.bodyFallback&&!death&&!inspection&&!data.followCamera&&!data.orbitCamera});
 if(fpBody.rig){updateArmor(fpBody.rig,focus.track,clock,data.order??Infinity);if(camoPass&&!fpBody.rig.armorCamo)fpBody.rig.armorCamo=camoPass.attach(fpBody.rig);fpBody.rig.armorCamo?.update(null,focus.track,clock,data.order??Infinity,data.equipment);}
 window.slicePreview.firstPersonBody=firstPersonBody.state;
 window.slicePreview.zoomRenderState={suppressed:zoomRenderSuppressed,level:viewZoom?.level??null,provenance:viewZoom?.provenance??null};
 drawPhase?.mark('setup-shields-camo');
 window.slicePreview.localSceneTimings=localWorld?.loadTimings??null;
 window.slicePreview.machines=updateNativeMachines(localWorld?.scene??null,data.nativeDevices);
 drawPhase?.mark('setup-machines');
 foregroundPass.configure({scene,worldCamera:camera,worldProjection:nativeWorld,nativeModels:{hands:fp.root,weapons:fpLeftGun?.root.visible?[fpGun.root,fpLeftGun.root]:[fpGun.root],body:fpBody.body??H3EK_FIRST_PERSON_BODY_GATES[recordedAppearance(focus.track,clock,data.order??Infinity)?.model===1?'mp_elite':'mp_masterchief']},effects:[focus.flash],enabled:!!nativeForeground&&fp.root.visible});
 window.slicePreview.frameCamera=frameIdentityCamera({camera,cameraMode:data.orbitCamera?'orbit':data.followCamera?'follow':death?'death':carriedCamera?'carried':view==='first'?(seated?'mounted':'first'):view,focusObjectId:focus.track.datum??null,world:nativeWorld,foreground:nativeForeground,foregroundCamera:foregroundPass.enabled?foregroundPass.camera:null,foregroundRendered:foregroundPass.enabled,viewport:{width:renderWidth,height:renderHeight}});
 const mapEnvironment=replayOverlays?.environment.models?.ready?environmentState:{replaced:environmentState?.removed||[]};
 for(const a of actors){if(!a.track||!a.sample?.position)continue;const subject={id:'player:'+a.track.id+':'+a.track.lifetime,kind:'player',tag:a.rig.data.tag,position:[...a.sample.position],motion:a.motion?.velocity,basis:[[1,0,0],[0,1,0],[0,0,1]].map(x=>new T.Vector3(...x).applyQuaternion(a.rig.root.quaternion).toArray()),up:new T.Vector3(0,0,1).applyQuaternion(a.rig.root.quaternion).toArray(),scale:1};a.rig.root.userData.lightingSubject=subject;a.gun.root.userData.lightingSubject=subject;
  // Each slot supplies its own native heat/charge inputs and function definition;
  // the inherited lighting subject still selects the owner's spatial probe.
   const state=data.actorWeapons?.[a.track.id],inputs=data.weaponLightingInputs?.[a.track.id],weaponDefinitions=localWorld?.authoredPlayback?.objects?.queries?.objectsById;
   // Item/power imports (turned_on, turning_on, stowed ...) need the weapon's TurnOnTime.
   const importsFor=slot=>weaponLightingImports(inputs?.[slot],{definition:weaponDefinitions?.get(inputs?.[slot]?.weaponTagIndex)?.data,tick:clock});
   const heatImports=importsFor(state?.weaponSlot),leftImports=importsFor(state?.nativeSecondary);a.gun.root.userData.nativeObjectImports=heatImports;
   a.gun.root.userData.nativeFunctionTagIndex=state?.weaponTagIndex;
   if(a.leftGun)a.leftGun.root.userData.nativeFunctionTagIndex=state?.secondaryWeaponTagIndex;
   if(a===focus){fpGun.root.userData.nativeFunctionTagIndex=state?.weaponTagIndex;if(fpLeftGun)fpLeftGun.root.userData.nativeFunctionTagIndex=state?.secondaryWeaponTagIndex;}
   if(a.leftGun?.root.visible){a.leftGun.root.userData.lightingSubject=subject;a.leftGun.root.userData.nativeObjectImports=leftImports;}
  if(a===focus){fp.root.userData.lightingSubject=subject;fp.root.userData.nativeShieldVitality=a.rig.root.userData.nativeShieldVitality;fpGun.root.userData.lightingSubject=subject;fpGun.root.userData.nativeObjectImports=heatImports;if(fpLeftGun?.root.visible){fpLeftGun.root.userData.lightingSubject=subject;fpLeftGun.root.userData.nativeObjectImports=leftImports;}if(fpBody.root){fpBody.root.userData.lightingSubject=subject;fpBody.root.userData.nativeShieldVitality=a.rig.root.userData.nativeShieldVitality;}}}
 const effectTime=data.effectTime??clock/60,viewKey=JSON.stringify([focus.track.id,focus.track.lifetime,view,!!data.orbitCamera,!!data.followCamera,!!data.followCamera?.freecam,death]);
 const resolveFrameToken=localWorld?lazyExposureFrameToken(data,{clock,viewKey,controls:{clip:$('clip').value,time,zoomRenderSuppressed},poseSources:actors.filter(a=>a.track&&a.sample?.position).map(a=>[a.track.id,a.track.lifetime,a.nativePoseStatus,a.nativeCaptured,a.ragdollKey,a.ragdoll?.tick,a.rig.armorColor]),assetStates:{equipment:equipmentState?.status,lights:equipmentState?.lights,environment:replayOverlays?.environment.ready,groundWeapons:replayOverlays?.groundWeapons.ready,vehicles:replayOverlays?.vehicles.ready,objectives:replayOverlays?.objectives.ready}}):null;
 // v10: removed duplicate weaponViewfinder.capture() and particleDepth?.capture() from beforeProvisional — these were running during exposure observation AND during draw, doubling the auxiliary render pass cost per frame. The captures now only happen inside withWorldTransformTransaction() at line ~662.
  // GPU simple dynamic lights (slice/native-dynamic-lights.js): the weapons presented this frame and
  // the recorded shots. On by default; HaloPrototype.dynamicLights=false turns them off.
   const dynamicLights=window.HaloPrototype?.dynamicLights!==false?{weapons:weaponMarkers.published(),markerWorld:(trackId,marker,mode,identity)=>weaponMarkers.weaponMarkerWorld(trackId,marker,mode,weaponMarkerFrame,identity),shots:replayOverlays?.shotInputs??window.parent.HALO_REPLAY?.shots,tracks:window.parent.HALO_REPLAY?.tracks,weaponInputs:data.weaponLightingInputs,order:data.order??Infinity,
    effectLights:strictAnimation?null:(lights,at,order)=>nativeObjectResponseScene?.lightCandidates(lights,at,order)}:null;
  const worldFrame={scene,worldCamera:camera,clock,viewKey,cullLighting:!data.orbitCamera,seekEpoch:data.pipeline?.epoch??null,camoPass,foregroundPass,dynamicLights,areaScreenEffects:[equipmentState,window.slicePreview.nativeImpactEffects,window.slicePreview.nativeFiringEffects,window.slicePreview.shieldCollapse,window.slicePreview.objectScreenEffects].flatMap(s=>s?.screenEffects||[]),
  // 0x18028CDC0 inputs: the first-person view's owner (as for firing particles) and the
  // scenario global screen effect (scenario +0x670, extractor effects.globalScreenEffect).
  areaScreenView:{firstPersonTrackId:(view==='first'&&!death&&!inspection&&!data.orbitCamera&&!data.followCamera&&fp.root.visible)?focus.track.id:null,globalScreenEffect:localWorld?.scene?.scene?.effects?.globalScreenEffect??null},drawPhaseTimings:drawPhase,get frameToken(){return resolveFrameToken?.()??null;},beforeProvisional:()=>{
  const previous=mapMesh.visible;mapMesh.visible=false;return ()=>{mapMesh.visible=previous;};
 }};
 drawPhase?.mark('frame-setup');
 localWorld?.observeExposureTarget(nativeCamera,effectTime,mapEnvironment,worldFrame);
 drawPhase?.mark('exposure-observation');
 if(localWorld&&!localWorld.ensureInitialPrepared(scene,camera,{nativeProjection:!!nativeCamera.nativeViewProjection})){
   drawPhase?.mark('scene-materials-gate');
   if(drawPhase)window.slicePreview.pendingDrawPhaseTimings={...drawPhase.finish(),pending:'scene-materials'};
  window.slicePreview.pending={clock,reason:'scene-materials'};
  window.slicePreview.initialPreparation=localWorld.initialPreparation?{state:localWorld.initialPreparation.state,generation:localWorld.initialPreparation.generation,timings:localWorld.initialPreparation.timings}:null;
  return;
 }
  drawPhase?.mark('scene-materials-gate');
 window.slicePreview.initialPreparation=localWorld?.initialPreparation?{state:localWorld.initialPreparation.state,generation:localWorld.initialPreparation.generation,timings:localWorld.initialPreparation.timings}:null;
 const effectsReady=effectPreparation.ensure(localWorld,equipmentScene,scene,camera);
  drawPhase?.mark('effect-resources-gate');
 window.slicePreview.effectPreparation=effectPreparation.snapshot();
  if(!effectsReady){if(drawPhase)window.slicePreview.pendingDrawPhaseTimings={...drawPhase.finish(),pending:'effect-resources'};window.slicePreview.pending={clock,reason:'effect-resources'};return;}
 if(localWorld&&!localWorld.ensureExposurePrepared(nativeCamera,effectTime,mapEnvironment,worldFrame)){
   drawPhase?.mark('scene-exposure-gate');
   if(drawPhase)window.slicePreview.pendingDrawPhaseTimings={...drawPhase.finish(),pending:'scene-exposure'};
  window.slicePreview.pending={clock,reason:'scene-exposure'};return;
 }
  drawPhase?.mark('scene-exposure-gate');
 // Keep the last completed framebuffer intact while source shaders prepare.
 renderer.resetState();renderer.autoClear=false;renderer.clear();
  drawPhase?.mark('target-clear');
 const nameBoundsCurrent=scene.matrixWorldAutoUpdate;
 withWorldTransformTransaction(scene,()=>{
  drawPhase?.mark('transform-entry');
 drawCallPhase='viewfinder';
 window.slicePreview.viewfinder=weaponViewfinder.capture({rig:fpGun,hiddenRoots:[fp.root,fpGun.root,focus.flash,...(fpBody.root?[fpBody.root]:[])],heatRoots:actors.filter(a=>a.track&&!a.dead).map(actorRoot)});
  drawPhase?.mark('viewfinder-capture');
 drawCallPhase='particle-depth';
 foregroundPass.withWorld(()=>particleDepth?.capture());
  drawPhase?.mark('particle-depth-capture');
   const previousMapVisible=mapMesh.visible;mapMesh.visible=false;
 drawCallPhase='world';
 const authoredDraw=localWorld?.draw(nativeCamera,effectTime,mapEnvironment,worldFrame);
 if(!authoredDraw){mapMesh.visible=previousMapVisible;foregroundPass.render(scene,camera,passCamera=>renderVisibleWorld(renderer,scene,passCamera,visibleWorldUpdated));}
  drawPhase?.mark('world-draw');
 },renderer);
 drawCallPhase='post-world';finishDrawCallAttribution();
  drawPhase?.mark('transform-exit');
 // In-pipeline CHUD (slice/chud-pass.js): CHUD, UI screen, then screen flash over the final composite.
 hud.compose(renderer);
 if(window.HaloPrototype?.framePixelBeacon===true){
  framePixelBeacon??=createFramePixelBeacon(T,renderer);
  try{window.slicePreview.framePixelBeacon=framePixelBeacon.draw({enabled:true,
   frameId:data.frameTraceId,requestId:data.frameTraceRequestId,clock,
   width:renderer.domElement.width,height:renderer.domElement.height});}
  catch(error){window.slicePreview.framePixelBeacon={drawn:false,reason:'draw-error',detail:error.message};}
 }else if(framePixelBeacon){framePixelBeacon.dispose();framePixelBeacon=null;window.slicePreview.framePixelBeacon={drawn:false,reason:'disabled'};}
 window.slicePreview.characterWork={transforms:transformTransactionStats};
 window.slicePreview.frameIdentity=presentedFrameIdentity({cameraRecord:window.slicePreview.frameCamera,identity:data.nativePoseIdentity,clock,order:data.order,frameId:data.frameTraceId,graphicsSettings:{playerModels:detailed,inspection:!!inspection,worldDepth:'viewer',projection:'native-foreground-multiplier',particleBatches:window.HaloPrototype?.particleBatches!==false},foregroundState:foregroundPass.state});
 if(carriedCamera){const gun=focus.gun;window.slicePreview.supportAttachment={tag:gun.data.tag,origin:world(gun.root).toArray(),hand:markerWorld(focus.rig,'right_hand').toArray(),muzzle:markerWorld(gun,'primary_trigger').toArray()};}
 const lightingFrame=data.nativePoseIdentity?lightingFrameIdentity({identity:data.nativePoseIdentity,clock,order:data.order,camera,viewport:[renderer.domElement.width,renderer.domElement.height],actors}):null;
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
 window.slicePreview.state.camera.horizontalFovDegrees=view==='first'&&!death&&!data.followCamera?(window.slicePreview.followingCamera?.status==='native'?radiansToDegrees(window.parent.HaloVehicleCamera.vehicleFov(data.vehicleFovHorizontal)):data.firstPersonFovHorizontal??DEFAULT_HORIZONTAL_FOV_DEGREES):null;
 window.slicePreview.state.armorAppearance=actors.filter(a=>a.track).map(a=>{const selected=a.rig.root.userData.nativeAppearance;return {trackId:a.track.id,lifetime:a.track.lifetime,coverage:a.rig.root.userData.appearanceCoverage,geometryStatus:a.rig.root.userData.armorGeometryStatus??null,geometryMeshes:a.rig.root.userData.armorGeometryMeshes??null,gearMeshes:a.rig.root.userData.armorGearMeshes??null,geometryMissing:a.rig.root.userData.armorGeometryMissing??null,colorPolicy:a.rig.root.userData.nativeColorPolicy??null,source:selected?.source??null,sourceBit:selected?.sourceBit??null,key:selected?.key??null,model:selected?.model??null,channels:selected?.channels??null,armor:selected?.armor??null,regions:a.rig.root.userData.nativeArmorRegions?.map(r=>({name:r.name,selector:r.selector,selection:r.selection?.name??null,variants:r.selection?.variants??null}))??null};});
 window.slicePreview.state.firstPersonAppearance=fp.root.userData.nativeAppearance?.key??null;
 window.slicePreview.state.firstPersonMuzzle=firstPersonMuzzle;
 window.slicePreview.state.mapClipping={planes:(Array.isArray(mapMesh.material)?mapMesh.material[0]:mapMesh.material).clippingPlanes.length,near:camera.near,far:camera.far};
 window.slicePreview.state.navpointViewKey=JSON.stringify([...camera.matrixWorldInverse.elements,...camera.projectionMatrix.elements,renderer.domElement.width,renderer.domElement.height].map(Math.fround));
 window.slicePreview.state.lightingFrame=lightingFrame;
 // Publish label inputs from the same posed actors and camera as this image.
 // The parent must not require a capture-only stream absent from decoded movies.
 const nameTargetStart=performance.now(),nameTargeting={mode:data.orbitCamera?'orbit':data.followCamera?'follow':'first',candidates:0,broadRejected:0,exactBounds:0};
 window.slicePreview.state.playerNavpoints=null;
 if(!data.orbitCamera){
 const labelForward=camera.getWorldDirection(v()),labelEntries=[],labelCandidates=[];
 const labelOrigin=camera.position.toArray(),labelDirection=labelForward.toArray();
 const labelRangeScale=Math.max(1,Math.tan(46*Math.PI/360)/Math.tan(camera.fov*Math.PI/360));
 const labelAngle=Math.fround(.05235987901687622);
 const navpointRules=globalThis.HaloPlayerNavpoints,navpointReplay=window.parent.HALO_REPLAY,navpointKey=[clock,data.order??Infinity];
 const navpointInputs=navpointRules.navpointInputIndex(navpointReplay?.playerNavpointInputs);
 // 2F2424 radius 0.8 (1802F3E9F) after the 75-degree fold 2F2804 (1802F24ED, reference = camera
 // forward; the per-user view angles at [tls+0xC0]+0x514 are untraced and only used within
 // 10 degrees of it). The renderer uses this only when the clamp gate holds (1802F3E4D..3E77).
 const navpointEdge=(id,world)=>{
  const o=camera.position,delta=[world.x-o.x,world.y-o.y,world.z-o.z],forward=labelDirection;
  const folded=navpointRules.clampDirection({direction:delta,forward,maximumAngle:Math.fround(1.3089969158172607),previousYawSign:navpointYawSigns.get(id)??0},NAVPOINT_JS_MATH);
  navpointYawSigns.set(id,folded.yawSign);
  const behind=delta[0]*forward[0]+delta[1]*forward[1]+delta[2]*forward[2]<0;
  const ndc=v(o.x+folded.direction[0],o.y+folded.direction[1],o.z+folded.direction[2]).project(camera),e=navpointRules.edgeClamp(ndc.x,ndc.y,behind);
  return {screen:[(e.x+1)/2,(1-e.y)/2],overflow:e.overflow,behind};
 };
 const navpointScreen=world=>{const ndc=world.clone().project(camera);return {range:world.clone().sub(camera.position).length(),screen:[(ndc.x+1)/2,(1-ndc.y)/2],onScreen:ndc.z>=-1&&ndc.z<=1&&Math.abs(ndc.x)<=1&&Math.abs(ndc.y)<=1};};
 const labelQuery=window.HaloPrototype?.nameTargetBroadPhase!==false?{origin:labelOrigin,stats:nameTargeting,boundsCurrent:nameBoundsCurrent,intersects:bound=>globalThis.HaloPlayerNavpoints.sphereInAimCone({
  ...bound,origin:labelOrigin,forward:labelDirection,range:Math.fround(40*Math.fround(labelRangeScale)),cosine:Math.fround(Math.cos(labelAngle)),sine:Math.fround(Math.sin(labelAngle))})}:null;
 // Engine player-entry inputs: VIP (variant engine 6) designator VIPs, replicated G+E19C via
 // HaloGameModeState; oddball carriers from the objective carrier rows (14B0C4 type 2); the
 // composed waypoint trait (HaloGameModeState.waypointTrait) for eligibility 180202548.
 const navpointModes=window.parent.HaloGameModeState,navpointEngine=navpointReplay?.gameVariant?.engineType,navpointBoard=data.scoreboard?.gameMode;
 const navpointObjective=data.overlays?.objective?.state,waypointUnresolved=new Set();
 const navpointLiveSlot=slot=>actors.some(a=>a.track?.slot===slot&&!a.dead&&(a===focus||actorRoot(a).visible));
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
  if(!actor.track||actor===focus||!actorRoot(actor).visible||!actor.sample?.position)continue;
  // 180202454..20252D: a player without a unit uses the replicated death point, else the 3 s
  // corpse fallback 1802024B1..24CC (both added below), never the live head path.
  if(actor.dead){if(actor.track.slot>=0)deadBySlot.set(actor.track.slot,actor);continue;}
  const headMarker=marker(actor.rig,'head');
  let head;
  if(detailed&&!actor.bodyFallback){if(!headMarker)continue;if(!prototypeFlags.navpoints)actor.rig.root.updateWorldMatrix(true,true);head=markerWorld(actor.rig,'head');}
  else{const bounds=new T.Box3().setFromObject(actor.capsule.root);head=bounds.getCenter(v());head.z=bounds.max.z;}
  head.z=Math.fround(Math.fround(head.z)+Math.fround(.05));
  const delta=head.clone().sub(camera.position),range=delta.length(),ndc=head.clone().project(camera);
  const enemy=focus.track.team==null||actor.track.team==null||focus.track.team<0||actor.track.team<0||focus.track.team!==actor.track.team;
  if(!actor.dead){if(!labelQuery){nameTargeting.candidates++;nameTargeting.exactBounds++;}const sphere=playerNameSphere(actor,detailed,labelQuery);if(sphere)labelCandidates.push({id:actor.track.playerId,...sphere});}
  // statusByte: replicated type-11 group 6 (player +0x10398) read by the builder at 18020241E.
  labelEntries.push({playerId:actor.track.playerId,slot:actor.track.slot,trackId:actor.track.id,enemy,dead:!!actor.dead,range,screen:[(ndc.x+1)/2,(1-ndc.y)/2],onScreen:ndc.z>=-1&&ndc.z<=1&&Math.abs(ndc.x)<=1&&Math.abs(ndc.y)<=1,anchorSource:detailed&&!actor.bodyFallback?'posed-head-marker':'capsule-bounds',
   statusByte:navpointRules.navpointInputAt(navpointInputs,actor.track.slot,navpointKey).statusByte,edge:navpointEdge('p:'+actor.track.playerId,head),world:head.toArray(),...navpointPlayerInputs(actor)});
 }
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
   if(slot===focus.track.slot||tracks.some(t=>t.slot===slot&&(!t.end||!at(t.end,navpointKey))&&t.id!==corpse?.track.id))continue;
   const track=corpse?.track??tracks.filter(t=>t.slot===slot).reduce((a,t)=>!a||at(a.start,t.start)?t:a,null);if(!track)continue;
   const enemy=focus.track.team==null||track.team==null||focus.track.team<0||track.team<0||focus.track.team!==track.team;if(enemy)continue;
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
   labelEntries.push({playerId:track.playerId,slot,trackId:track.id,enemy:false,dead:true,...navpointScreen(point),anchorSource,edge:navpointEdge('p:'+track.playerId,point)});
  }
 }
 // KotH producer 1801A17B0: E+0x4 = 2 (sequence 1 chevron), E+0x8 = 8 (sequence 0 crown),
 // relation 1801A2324 over the occupancy mask G+E5D8, flags 0x40 inside / 0x41 outside the hill
 // (bit 0 = edge clamp; inside = viewed slot in the replicated occupancy mask, standing in for
 // 39959C), position hill +0x40/+0x44, z +0x48 + 0.5 x positive height (+0x10) for cylinder/box.
 const objectiveEntries=[],objectiveState=data.overlays?.objective?.state,hill=objectiveState?.hill;
 if(hill&&!objectiveState.ended&&Array.isArray(hill.center)&&Array.isArray(hill.zRange)){
  const inside=Number.isInteger(focus.track.slot)&&focus.track.slot>=0&&Number.isInteger(objectiveState.mask)&&!!(objectiveState.mask&(1<<focus.track.slot));
  const point=v(hill.center[0],hill.center[1],hill.center[2]+(hill.shape==='cylinder'||hill.shape==='box'?(hill.zRange[1]-hill.center[2])*.5:0));
  objectiveEntries.push({objective:true,datum:'koth:'+hill.hill,iconSprite:2,secondarySprite:8,relation:navpointRules.kothRelation((objectiveState.occupants||[]).map(p=>p.team),focus.track.team),flags:inside?0x40:0x41,...navpointScreen(point),edge:navpointEdge('koth:'+hill.hill,point),world:point.toArray()});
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
  const viewerTeam=focus.track.team,viewerSlot=focus.track.slot,boundaries=modeSample.boundaries||[],markers=objectiveState.markers||[];
  const designatorOf=team=>navpointBoard?.designators?navpointModes.designatorIndex(navpointBoard.designators,team):null;
  const carrierActor=m=>actors.find(a=>a.track&&a.track.datum===(m.carrierDatum??m.datum))||null;
  const carriedBy=kind=>markers.filter(m=>m.kind===kind&&m.status==='carried').map(carrierActor);
  const teamCarries=kind=>team=>{const c=carriedBy(kind);return c.some(a=>!a)?null:c.some(a=>a.track.team===team);};
  // 0x19d80c..19d8b6: the viewer carries, or shares a top-level vehicle (0x346b4c) with a carrier.
  const sideCarries=kind=>{const c=carriedBy(kind);if(c.some(a=>!a))return null;if(c.includes(focus))return true;
   const seat=focus.sample?.vehicleSeat?.vehicleDatum;return seat!=null&&c.some(a=>a.track.team===viewerTeam&&a.sample?.vehicleSeat?.vehicleDatum===seat);};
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
   pushResult(objectiveProducers.assault({viewerTeam,viewerCarriesBomb:navpointCarrierOf('bomb',focus.track.datum),teamHasBombCarrier:teamCarries('bomb'),defensiveTeam:a?.teamF7D8??null,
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
 const labelTarget=globalThis.HaloPlayerNavpoints.selectNameTarget({origin:labelOrigin,forward:labelDirection,candidates:labelCandidates,
  rangeScale:labelRangeScale,
  blocked(center,distance){raycaster.set(camera.position,v().fromArray(center).sub(camera.position).normalize());raycaster.far=Math.max(0,distance-.025);return raycaster.intersectObject(mapMesh).length>0;}});
 window.slicePreview.state.playerNavpoints={clock,order:data.order??Infinity,selectedPlayerId:focus.track.playerId,view:data.followCamera?'follow':'first',entries:labelEntries,objectiveEntries,waypointUnresolved:[...waypointUnresolved],objectiveUnresolved:[...objectiveUnresolved],
  camera:{position:labelOrigin,forward:labelDirection},targetPlayerId:labelTarget?.id??null,
  tickRate:Number.isFinite(data.rate?.value)&&data.rate.value>0?data.rate.value:null};
 }
 window.slicePreview.state.nameTargeting={...nameTargeting,ms:performance.now()-nameTargetStart};
 window.slicePreview.state.deathCamera=deathCameraState;
 window.slicePreview.state.playerModels=detailed;window.slicePreview.state.bodyWork=window.slicePreview.bodyWork;
 window.slicePreview.state.vehicleSeats=actors.filter(a=>a.track&&a.sample?.vehicleSeat).map(a=>({trackId:a.track.id,...a.sample.vehicleSeat,
  animation:a.seatAnimation??null,poseStatus:a.nativePoseStatus,representation:a.bodyFallback?'capsule':'rig'}));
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
 window.slicePreview.state.playerRepresentations=actors.filter(a=>a.track&&actorRoot(a).visible).map(a=>({trackId:a.track.id,lifetime:a.track.lifetime,dead:a.dead,kind:detailed&&!a.bodyFallback?'detailed':'capsule',position:[...a.sample.position],color:a.rig.armorColor,emblemStatus:a.rig.root.userData.emblemStatus}));
 window.slicePreview.state.xrayBoxes=xrayPlayerBoxes(actors,focus,camera);
 _t.drawEnd=performance.now();// v9: timing
  drawPhase?.mark('post-draw-state');
  window.slicePreview.performance={drawMs:performance.now()-drawStart,targetMs,phaseTimings:{physicsMs:_t.physicsEnd-_t.physicsStart,poseMs:_t.poseEnd-_t.poseStart,drawMs:_t.drawEnd-_t.poseStart},...(drawPhase?{drawPhaseTimings:drawPhase.finish()}:{})};
 animationBeta.frameCount++;animationBeta.frameMs=performance.now()-drawStart;animationBeta.poseMs=betaPoseMs;animationBeta.deathWorkMs=betaCorpseMs;animationBeta.drawCalls=renderer.info.render.calls;
 if(animationBeta.frameCount<=5)animationBeta.coldFrameMaxMs=Math.max(animationBeta.coldFrameMaxMs,animationBeta.frameMs);
 else{betaFrameSamples.push(animationBeta.frameMs);if(betaFrameSamples.length>300)betaFrameSamples.shift();animationBeta.steadySamples=betaFrameSamples.length;}
 const deathCounts=`${animationBeta.activeDeaths}/${animationBeta.animatedCorpses}/${animationBeta.fallbackCorpses}`;
 const deathCountsChanged=deathCounts!==animationBeta.lastDisplayedDeathCounts;
 animationBeta.lastDisplayedDeathCounts=deathCounts;
 if(animationBeta.frameCount%10===0||animationBeta.frameCount===1||deathCountsChanged){const sorted=[...betaFrameSamples].sort((a,b)=>a-b);animationBeta.p95FrameMs=sorted[Math.ceil(.95*sorted.length)-1]??null;window.slicePreview.updateAnimationStats?.();}
 window.slicePreview.presentedSurface={width:renderer.domElement.width,height:renderer.domElement.height};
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
 if(embedded)window.parent.dispatchEvent(new window.parent.CustomEvent('halo-animated-presented',{detail:{requestId:data.frameTraceRequestId??null,frameTraceId:data.frameTraceId??null,clock}}));
 if(wasPending&&embedded)window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready'));
}
let renderWidth=0,renderHeight=0;
function syncPreviewViewport(){
 if(window.parent?.HaloGraphicsRecovery?.pending||renderer.getContext?.()?.isContextLost?.()){
  if(data&&hasReplayFrame)window.slicePreview.pending={clock:embedded?data.clock:data.start+time*60,reason:'graphics-context'};
  return false;
 }
 // 3D render scale: the world canvas renders at stage size x min(devicePixelRatio,2) x scale and
 // the browser upscales it; HUD canvases keep full resolution. 1 = full resolution (default).
 const desiredRatio=Math.min(devicePixelRatio,2)*worldRenderScale();
 if(Number.isFinite(desiredRatio)&&desiredRatio>0&&renderer.getPixelRatio()!==desiredRatio)renderer.setPixelRatio(desiredRatio);
  const width=stage.clientWidth,height=stage.clientHeight,pixelRatio=renderer.getPixelRatio();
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
 let value=window.HaloPrototype?.renderScale??window.parent?.HaloPrototype?.renderScale;
 if(!Number.isFinite(value)){try{value=Number(window.parent?.localStorage?.getItem('mcc-render-scale'));}catch{value=NaN;}}
 return Number.isFinite(value)&&value>0?Math.min(1,Math.max(.25,value)):1;
}
function resize(){if(syncPreviewViewport())draw();}window.addEventListener('resize',resize);
function setView(value){view=value;document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));draw();}
$('clip').onchange=()=>{setView('first');time=0;draw();};
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>setView(b.dataset.view));$('play').onclick=()=>{playing=!playing;$('play').textContent=playing?'Pause':'Play';};$('restart').onclick=()=>{time=0;draw();};$('seek').oninput=e=>{playing=false;$('play').textContent='Play';time=+e.target.value;draw();};
renderer.domElement.onpointerdown=e=>{drag=[e.clientX,e.clientY];renderer.domElement.setPointerCapture(e.pointerId);};renderer.domElement.onpointerup=()=>drag=null;renderer.domElement.onpointermove=e=>{if(!drag||view==='first')return;if(data.followCamera){window.parent.dispatchEvent(new window.parent.CustomEvent('halo-follow-camera-input',{detail:{dx:e.clientX-drag[0],dy:e.clientY-drag[1]}}));drag=[e.clientX,e.clientY];return;}azimuth-=(e.clientX-drag[0])*.006;elevation=Math.max(-.1,Math.min(1.4,elevation+(e.clientY-drag[1])*.006));drag=[e.clientX,e.clientY];draw();};renderer.domElement.addEventListener('wheel',e=>{e.preventDefault();if(data.followCamera){window.parent.dispatchEvent(new window.parent.CustomEvent('halo-follow-camera-input',{detail:{deltaY:e.deltaY}}));return;}distance=Math.max(.8,Math.min(5,distance*Math.exp(e.deltaY*.001)));draw();},{passive:false});
 const startupStartedAt=performance.now(),startupTimings=[];
 let startupStageStartedAt=startupStartedAt,startupStageName='initializing';
 const markStartupStage=(stage,details=null)=>{
  const now=performance.now();
  startupTimings.push({stage:startupStageName,elapsedMs:now-startupStageStartedAt});
  startupStageName=stage;startupStageStartedAt=now;
  window.slicePreview.startupStage={stage,elapsedMs:now-startupStartedAt,stageTimings:startupTimings,details};
 };
 window.slicePreview={ready:false,startupStage:{stage:startupStageName,elapsedMs:0,stageTimings:startupTimings},get visualsLoading(){return localWorld?.status==='loading';},get visualsPreparation(){return localWorld?.preparationSnapshot?.(scene,camera)??null;},get canRetainFrame(){const s=this.presentedSurface;return !!s&&s.width===renderer.domElement.width&&s.height===renderer.domElement.height;},setTime(t){playing=false;time=Math.max(0,Math.min(10,t));$('play').textContent='Play';draw();},setView,state:null,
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
  const initialVisuals=window.parent.HaloAnimatedInput?.frame.visuals;
  markStartupStage('initial-visuals',{url:initialVisuals?.url??null,pending:!!initialVisuals?.pending});
  localWorld?.sync(initialVisuals);
  markStartupStage('hud');
  await hud.load();
  await nativeScoreboard.load(mapData.sourceMapHash);
  await observerNameplate.load(nativeScoreboard.layout.tints);
  markStartupStage('spartan-physics');
  spartanPhysics=await fetch('assets/spartan-physics.json').then(r=>{if(!r.ok)throw Error('Spartan physics unavailable');return r.json();});
  // Elite corpse profile from H3EK elite.physics_model (mp_elite.model -> elite.phmo).
  // Optional: without it Elite corpses keep their previous presentation.
  elitePhysics=await fetch('assets/elite-physics.json').then(r=>r.ok?r.json():null,()=>null);
  if(elitePhysics&&(elitePhysics.source!=='H3EK objects/characters/elite/elite.physics_model'||elitePhysics.bodies?.length!==10))elitePhysics=null;
 const profiles=embedded?(embedded.profiles||[embedded.profile]):[{id:'battle-rifle',assets:{body:'7079.json',world:'2872.json',arms:'6651.json',firstPerson:'2937.json',animations:'animations.json'}}];
 const assets=new Map(),load=file=>{if(!assets.has(file))assets.set(file,fetch('assets/'+file).then(async r=>{if(!r.ok)throw Error(file+' '+r.status);const bytes=await r.arrayBuffer(),data=JSON.parse(new TextDecoder().decode(bytes)),basis=sourceModelBases.entries[file];if(basis){const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');if(hash!==basis.modelSha256||data.tag!==basis.tag)throw Error('Authored model basis identity changed: '+file);data.nativeModelBasis=basis;}return data;}));return assets.get(file);};
  markStartupStage('native-indices-effects');
  sourceModelBases=await load('native-model-tangents.json');
 rifleCompass=new AssaultRifleCompass(T,modelTexture,await load('assault-rifle-compass.json'),window.HALO_MAP.sourceMapHash);
 if(sourceModelBases.schema!=='halo3-authored-model-basis/v1')throw Error('Invalid authored model bases');
 const deathCameraIndex=await load('native-death-camera.json'),deathCameraProfile=resolveDeathCameraSettings(deathCameraIndex,window.HALO_MAP.sourceMapHash);
 window.slicePreview.nativeDeathCameraStatus=deathCameraProfile;
 if(deathCameraProfile.supported)deathCamera=new DeathCamera(deathCameraProfile.settings,embedded?window.parent.HALO_REPLAY.rate.value:60);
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
   const rig=model(await load(file));rig.root.userData.nativeMarkers=Object.fromEntries(rig.data.markers.map(m=>[m.name,rig.bones[m.instances[0].bone].localToWorld(new T.Vector3(...m.instances[0].position)).toArray()]));models[kind]=rig.root;
  }
  replayOverlays.setGrenades(registry,models,window.parent.HALO_REPLAY?.map.sha256||window.HALO_MAP.sourceMapHash);
  await replayOverlays.missilePodEffects.load(window.parent.HALO_REPLAY?.map.sha256||window.HALO_MAP.sourceMapHash);
  await replayOverlays.projectileDetonations.load(window.parent.HALO_REPLAY?.map.sha256||window.HALO_MAP.sourceMapHash);
  // The extracted frag model is cloned into the scene only on its first throw.
  // Retain its source materials in the hidden preparation traversal instead.
  const grenadeWarmup=new T.Group();grenadeWarmup.visible=false;scene.add(grenadeWarmup);
  if(models.frag)grenadeWarmup.add(models.frag);
  const particleIndex=await load('projectile-particles-index.json'),particleMapHash=window.parent.HALO_REPLAY?.map.sha256||window.HALO_MAP.sourceMapHash,particleProfile=particleIndex.maps[particleMapHash];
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
  if(effectAssets.sourceMapHash)replayOverlays.explosions.setSurfaceSourceEvents(window.parent.HALO_REPLAY?.events||[],particleMapHash);
  window.slicePreview.nativeParticleEffectStatus.surfaceRoutesSupported=!!effectAssets.surfaces;
  window.slicePreview.nativeParticleEffectStatus.environmentResolved=!!(effectEnvironment?.complete&&effectEnvironment.allAir);
  const shotIndex=await load('native-shot-effects-index.json'),shotMapHash=window.parent.HALO_REPLAY?.map.sha256||window.HALO_MAP.sourceMapHash,shotProfile=shotIndex.maps[shotMapHash];
  const shotAssets=shotProfile?await load(shotProfile.file):{weapons:{},projectiles:{},beams:{}},shotTextures={};
  const lightVolumeIndex=await load('projectile-light-volumes-index.json'),lightVolumeProfile=lightVolumeIndex.maps[shotMapHash];
  const lightVolumeAssets=lightVolumeProfile?await load(lightVolumeProfile.file):null,lightVolumeTextures={};
  if(lightVolumeAssets&&lightVolumeAssets.sourceMapHash!==shotMapHash)throw Error('Projectile light volume source map mismatch');
  for(const entry of Object.values(lightVolumeAssets?.projectiles||{}))for(const volume of entry.volumes)if(!volume.unsupported)lightVolumeTextures[volume.texture]??=texture(volume.texture,T.NoColorSpace);
  replayOverlays.lightVolumes.setAssets(lightVolumeAssets,lightVolumeTextures);
  if(shotProfile){const joins=nativeEffectTagJoins(shotAssets,shotMapHash);replayOverlays.weaponTags={...replayOverlays.weaponTags,...joins.weapons};replayOverlays.projectileTags={...replayOverlays.projectileTags,...joins.projectiles};}
  window.slicePreview.nativeShotEffectStatus={supported:!!shotProfile,mapHash:shotMapHash,sourceMapHash:shotAssets.sourceMapHash||null,beamRoutes:Object.keys(shotAssets.beams||{}).length,beamAnchorsResolved:false};
  for(const [file,colorSpace] of nativeEffectTextureBindings(shotAssets))shotTextures[file]=texture(file,colorSpace==='srgb'?T.SRGBColorSpace:T.NoColorSpace);
  for(const tex of Object.values(shotTextures)){tex.wrapS=T.RepeatWrapping;tex.wrapT=T.ClampToEdgeWrapping;}
  replayOverlays.nativeShots.setAssets(shotAssets,shotTextures,replayOverlays.weaponTags,(origin,direction,maximum)=>{const ray=new T.Raycaster(origin,direction,0,maximum),hit=ray.intersectObject(mapMesh)[0];return hit?hit.distance:maximum;});
  replayOverlays.setShotFireInputs(shotFireInputs);replayOverlays.nativeShots.barrelDepth=presentedBarrelDepth;replayOverlays.nativeShots.recordedHitPoint=recordedShotHitPoint;
  if(window.parent.HALO_REPLAY)replayOverlays.prepareShots(window.parent.HALO_REPLAY,shotAssets);
  if(window.parent.HALO_REPLAY)replayOverlays.localProjectiles=new LocalProjectiles(window.parent.HALO_REPLAY,shotAssets,(track,clock,order)=>window.parent.HaloPlayback.sampleTrack(track,clock,{order,interpolate:true,interpolateAim:true,staleAfter:Infinity}),(a,b)=>{const origin=v(...a),delta=v(...b).sub(origin),length=delta.length();if(!length)return null;const hit=new T.Raycaster(origin,delta.divideScalar(length),0,length).intersectObject(mapMesh)[0];return hit?{position:hit.point.toArray(),normal:hit.face.normal.clone().transformDirection(hit.object.matrixWorld).toArray()}:null;},replayOverlays.lightVolumes.tags());
  replayOverlays.localProjectiles?.setShotInputs(replayOverlays.shotInputs??[]);
  // The graphics/action producers must attest this exact map and native output
  // contract. Until available, existing unresolved counters remain explicit.
  const birthLighting=window.parent.HaloNativeParticleLighting;
  if(birthLighting?.sourceMapHash===shotMapHash&&birthLighting.nativeInitialColorValidated===true&&typeof birthLighting.sampleBirth==='function'){
   const provider=context=>birthLighting.sampleBirth({...context,mapHash:shotMapHash});
   replayOverlays.flights.setInitialColorProvider(provider);replayOverlays.explosions.setInitialColorProvider(provider);
  }
  const beamState=window.parent.HaloNativeBeamState;
  if(beamState?.sourceMapHash===shotMapHash&&beamState.nativeBeamStateValidated===true&&typeof beamState.sample==='function')replayOverlays.nativeShots.setBeamStateProvider(context=>beamState.sample({...context,mapHash:shotMapHash}));
  await bipedCollisionReady;
  if(shotProfile&&window.parent.HALO_REPLAY){
   const mapShots={shots:window.parent.HALO_REPLAY.shots||[],weapons:shotAssets.weapons,projectileAssets:bipedCollision?.projectiles??null};
   nativeImpactScene?.setMapShotSource(mapShots);
   // Surface impacts start at the native firing rays: the recorded shots (replay-overlays.js
   // recordedShots) and the recorder shots, except shots whose damage reached a unit (unitHit).
   replayOverlays.onShotInputs=overlays=>{const recorded=overlays.recordedShots??mapShots.shots,rays=(overlays.recorderShots||[]).filter(s=>s.nativeRay&&!s.unitHit);
    nativeImpactScene?.setMapShotSource(rays.length||recorded!==mapShots.shots?{...mapShots,shots:[...recorded,...rays]}:mapShots);};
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
   table:Uint8Array.from(atob(directionalTable.transitionTable),c=>c.charCodeAt(0)),starts:null,startsKey:null,memory:new Map(),blobMemory:new Map(),last:null};
  // Periodic function table and random unit vectors used by camera shake (halo3.dll 18089DE70/18078CE10).
  damageResponse.tables=decodePlayerEffectTables(await load('player-effect-tables.json'));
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
  for(const profile of profiles){const [body,world,arms,firstPerson,animations]=await Promise.all(['body','world','arms','firstPerson','animations'].map(k=>load(profile.assets[k])));warmModelTextures(world);warmModelTextures(arms);warmModelTextures(firstPerson);weaponBundles.set(profile.id,{profile,body,world,arms,firstPerson,fp:null,fpGun:null,library:new OriginalAnimations(animations,profile).setNativeLocomotionBundle(nativeLocomotion).setNativeCrouchLocomotion(nativeCrouch).setNativeDualLocomotion(nativeDual)});}
  animationBeta.profileCount=weaponBundles.size;
  for(const bundle of weaponBundles.values())bundle.library.libraries=new Map([...weaponBundles].map(([id,b])=>[id,b.library]));
  markStartupStage('native-capture-seats');
  const slice=embedded?window.parent.HaloAnimatedInput.frame:await fetch('slice.json').then(r=>r.json());data=slice;activateWeapon(data.weaponProfile);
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
    const replay=window.parent.HALO_REPLAY,identifiers=[...(replay?.players??[]).map(p=>p.identifier),...(replay?.roster??[]).map(p=>p.identifier),...(replay?.tracks??data.tracks??[]).map(t=>t.playerId)];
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
  for(const bundle of weaponBundles.values())bundle.library.setNativeRouteAvailability(campaignChiefEntry?.animationRoutes??null);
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
  const replayForPool=window.parent.HALO_REPLAY,bodyPool=Math.max(16,replayForPool&&HaloPlayback.maxConcurrentBodies?HaloPlayback.maxConcurrentBodies(replayForPool):0);
  const actorTracks=embedded?Array.from({length:bodyPool},(_,i)=>data.tracks[i]||data.tracks[0]):data.tracks;
  animationBeta.baselineWorldRigs=actorTracks.length*weaponBundles.size;
  for(const track of actorTracks){const kind=selectActorBodyKind(track,data.clock??data.start,data.order??Infinity),rig=createActorBodyRig(kind),guns=new Map();const lab=label(track.name,track.id===data.focusTrack?'#a4e2d4':'#e5edf5');scene.add(lab);const flash=new T.Mesh(new T.IcosahedronGeometry(1,0),new T.MeshBasicMaterial({color:0xffed9a}));scene.add(flash);const actor={rig,rigVariant:kind,rigVariants:new Map([[kind,{rig,shield:null,camo:null}]]),gun:null,guns,track,label:lab,flash};actor.gun=ensureActorGun(actor,data.actorWeapons?.[track.id]?.id??data.weaponProfile?.id);actors.push(actor);}
  markStartupStage('model-textures',{textures:textures.size});
  await Promise.all(texturePromises);
  for(const bundle of weaponBundles.values())attachFirstPersonShield(bundle);
  markStartupStage('actor-effects-bounds');
 for(const actor of actors){const profile=actorShieldProfiles[actor.rigVariant];if(profile){actor.shield=attachNativeShield(actor.rig,nativeShieldMaterial(profile.settings,...profile.noise));actor.rig.armorShield=actor.shield;actor.rigVariants.get(actor.rigVariant).shield=actor.shield;}}
 for(const actor of actors){actor.capsule=createPlayerCapsule();scene.add(actor.capsule.root);const profile=actorShieldProfiles[actor.rigVariant];if(profile)actor.capsuleShield=attachNativeShield(actor.capsule,nativeShieldMaterial(profile.settings,...profile.noise));if(camoPass){actor.camo=camoPass.attach(actor.rig);actor.rig.armorCamo=actor.camo;actor.rigVariants.get(actor.rigVariant).camo=actor.camo;actor.capsuleCamo=camoPass.attach(actor.capsule);}}
 betaCamoReady=true;
 if(camoPass)for(const bundle of weaponBundles.values()){if(bundle.fp){bundle.camoArms=camoPass.attach(bundle.fp);bundle.camoWeapon=camoPass.attach(bundle.fpGun);}attachFirstPersonLeftCamo(bundle);}
 // Bounds affect source-mesh submission only; roots still drive every update.
 for(const actor of actors){prepareActorBounds(actor.rig.root);prepareActorBounds(actor.capsule.root);preparePlayerNameBounds(actor.capsule.root.children.filter(mesh=>mesh.isSkinnedMesh));}
 for(const bundle of weaponBundles.values())if(bundle.fp){prepareActorBounds(bundle.fp.root);prepareActorBounds(bundle.fpGun.root);}
 if(embedded&&window.parent.HALO_REPLAY&&window.HaloPrototype?.prewarmRecordedFirstPerson!==false){
  markStartupStage('first-person-source-variants');
  window.slicePreview.firstPersonPrewarm=await prewarmRecordedFirstPerson(window.parent.HALO_REPLAY,embedded.profileTags);
 }
 if(embedded&&window.parent.HALO_REPLAY&&window.HaloPrototype?.prewarmRecordedEnvironment!==false){
  markStartupStage('environment-source-variants');
  window.slicePreview.environmentPrewarm=await prewarmRecordedEnvironment(window.parent.HALO_REPLAY,replayOverlays?.environment);
 }
 if(embedded&&window.parent.HALO_REPLAY&&window.HaloPrototype?.prewarmRecordedWeapons!==false){
  markStartupStage('ground-weapon-source-variants');
  const replay=window.parent.HALO_REPLAY,startedAt=performance.now();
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
  const initialView=new URLSearchParams(location.search).get('view');if(['third','first','orbit'].includes(initialView))setView(initialView);resize();markStartupStage('initial-scene-compile');await compilePreparedScene(!!embedded);markStartupStage('complete');window.slicePreview.ready=true;
 window.slicePreview.setReplayFrame=frame=>{if(!embedded)throw Error('Not an embedded renderer');hasReplayFrame=true;data=frame;if(frame.preparationRequired&&frame.playerModels!==false&&frame.nativePoseIdentity&&!physicsBake&&!physicsBackendPending)queueMicrotask(()=>ensurePhysicsBackend(window.parent.HALO_REPLAY).catch(()=>{}));
  const frameMapHash=frame.nativePoseIdentity?.mapSha256??mapData.sourceMapHash;
  if(frameMapHash!==mapData.sourceMapHash)window.slicePreview.vehicleSeatResourceStatus={status:'failed',mapSha256:frameMapHash,
   reason:'Frame map does not match loaded seat/map scene; reload required'};
  else if(window.slicePreview.vehicleSeatResourceStatus?.status!=='failed'||window.slicePreview.vehicleSeatResourceStatus.mapSha256!==frameMapHash)
   window.slicePreview.vehicleSeatResourceStatus=vehicleSeats?
    {status:'ready',mapSha256:frameMapHash,reason:null}:
    {status:'pending',mapSha256:frameMapHash,reason:'Map seat profile has not been extracted'};
  syncNativeCapturedPoses(frame.nativePoseIdentity);time=frame.clock/60;view=frame.orbitCamera?'orbit':frame.followCamera?'follow':frame.mode==='death'?'third':'first';playing=false;assignReplayActors(frame.tracks);resize();};
 window.slicePreview.preparePhysics=preparePhysics;
 window.slicePreview.physicsPreparationIdentity=()=>physicsBakeIdentity;
 window.slicePreview.cancelPreparation=cancelPreparation;
 window.slicePreview.missingPreparedDeaths=missingPreparedDeaths;
 window.addEventListener('pagehide',()=>physicsBake?.dispose(),{once:true});
 if(embedded)window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready'));
 let last=performance.now();function frame(now){const dt=Math.min(.08,(now-last)/1000);last=now;if(playing)time=(time+dt*+$('speed').value)%10;draw();requestAnimationFrame(frame);}if(!embedded)requestAnimationFrame(frame);
}catch(e){resolveMapShotSource();window.slicePreview.error=e.message;if($('loading'))$('loading').textContent='Preview could not load: '+e.message;$('error').textContent=e.stack;console.error(e);if(embedded)window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready'));}





