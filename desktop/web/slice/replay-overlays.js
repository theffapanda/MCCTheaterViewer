import * as T from './three.module.js';
import { NativeObjectives } from './objective-assets.js';
import { GrenadeEffects } from './grenade-effects.js';
import { ProjectileEffects,projectileLocation } from './projectile-effects.js';
import {lightColor} from './native-dynamic-lights.js';
import {liveTracks} from './native-effect-meshes.js';
import { NativeShotEffects } from './native-shot-effects.js';
import { ProjectileLightVolumes } from './projectile-light-volumes.js';
import {MissilePodEffects} from './missile-pod-effects.js';
import {ProjectileDetonations} from './projectile-detonations.js';
import { GroundWeapons } from './ground-weapons.js';
import { Environment } from './environment.js';
import { Vehicles } from './vehicles.js';
import { nativeShotRay, recorderShotUnitHits } from './native-projectile-origin.js';
import {recordedFiringInputs,weaponSlotForShot} from './shared-firing-inputs.js';
import {registerLightingSubject} from './lighting-subject-registry.js';
import {shotRangeRecord,burstConeStates,BARREL_ERROR_DEGREES,countOutcomes} from './shot-range-overlay.js';
import {hasConicalSpread,recordedPelletSeeds,shotPellets} from './shot-spread.js';
import {shotHitRecords} from './native-shot-hits.js';
import {registerEffectOwner,EFFECT_KIND,EFFECT_CONTRACT,EFFECT_VERTEX_FLOATS} from './native-effect-meshes.js';

// Consume the main replay's already sampled frame, including its toggle and
// queue-order decisions. Everything shares the animated world's depth buffer.
export class ReplayOverlays {
 constructor(scene) { this.group=new T.Group();scene.add(this.group);this.explosions=new GrenadeEffects(scene);this.objectives=new NativeObjectives(scene,()=>(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready')),{lit:true});this.groundWeapons=new GroundWeapons(scene,()=>(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready')));
  this.vehicles=new Vehicles(scene,()=>(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready')));
  this.lightVolumes=new ProjectileLightVolumes(scene);
  this.environment=new Environment(scene,(window.HaloHost||window.parent).HALO_REPLAY?.map.sha256||window.HALO_MAP.sourceMapHash,()=>(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready')),{authoredCrates:true});
  const options={vertexColors:true,transparent:true,depthTest:true,depthWrite:false,side:T.DoubleSide,toneMapped:false};
  this.meshMaterial=new T.MeshBasicMaterial(options);this.lineMaterial=new T.LineBasicMaterial(options);
  // Projectile/tracer/ring vertices arrive later in the film. Retain their
  // actual runtime mesh and attribute layout for full-scene shader preparation.
  // Its empty geometry has no visible effect until recorded vertices arrive.
  this.dynamicMesh=new T.Mesh(this.meshGeometry([]),this.meshMaterial);
  this.dynamicMesh.visible=false;this.group.add(this.dynamicMesh);
  this.vitalSprites=new Map();this.vitalGroup=new T.Group();scene.add(this.vitalGroup);
 }
 setGrenades(registry,models,mapHash) {
  this.missilePodEffects=new MissilePodEffects(this.group.parent,()=>(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready')));
  this.projectileDetonations=new ProjectileDetonations(this.group.parent,()=>(window.HaloHost||window.parent).dispatchEvent(new (window.HaloHost||window.parent).Event('halo-animated-ready')));
  window.addEventListener('pagehide',()=>this.projectileDetonations.dispose(),{once:true});
  window.addEventListener('pagehide',()=>this.missilePodEffects.dispose(),{once:true});
  this.grenadeTags=registry.maps[mapHash]||{};this.projectileTags=registry.projectileMaps?.[mapHash]||{};this.grenadeModels=models;
  // Keep every loaded source rig in the scene before the full material and
  // texture preparation pass. Projectile clones may appear much later in the
  // film, and an unattached source rig would miss that pass entirely.
  this.grenadeSourceWarmup?.removeFromParent();
  this.grenadeSourceWarmup=new T.Group();this.grenadeSourceWarmup.visible=false;
  this.group.parent.add(this.grenadeSourceWarmup);
  for(const root of new Set(Object.values(models)))if(root)this.grenadeSourceWarmup.add(root);
  // Lighting subject tag of each model's clones (lightProjectile): the source model's tag path, as preview.js model()
  // records it on every material; Object3D.clone copies userData.
  for(const root of new Set(Object.values(models)))if(root)root.traverse(node=>{for(const material of [node.material].flat())if(material?.userData?.nativeMaterial?.model)root.userData.nativeLightingTag??=material.userData.nativeMaterial.model;});
  const flightModels={...models};for(const [id,kind]of Object.entries(this.grenadeTags))flightModels[this.projectileTags[id]]=models[kind];
  this.flights=new ProjectileEffects(this.group.parent);this.flights.setRegistry(this.projectileTags,flightModels);
  this.lightVolumes.setLocations((tag,name,marker,position,basis)=>projectileLocation(this.projectileModel(tag),name,marker,position,basis));
  this.grenadeGroup=new T.Group();this.group.parent.add(this.grenadeGroup);
  this.grenadeInstances=new Map();
  this.heldGrenades=new Map();
  this.nativeShots=new NativeShotEffects(this.group.parent);
  // The range overlay's triangles for the host-drawn view (effect meshes, kind solid): rebuilt each presented tick.
  this.rangeEffect={key:{},vertices:null,count:0,revision:0,material:{userData:{nativeEffect:{kind:EFFECT_KIND.solid,albedo:0,base:null,palette:null,alpha:null,blackPoint:false,premultiplied:false,side:2,twoPass:false,src:T.SrcAlphaFactor,dst:T.OneMinusSrcAlphaFactor,srcAlpha:T.ZeroFactor,dstAlpha:T.OneFactor,contract:EFFECT_CONTRACT.multiplicative,fadeMode:0,renderOrder:1000}}}};
  registerEffectOwner(this);
  this.weaponTags=registry.weaponMaps?.[mapHash]||{};
 }
 // recorderFire (recorder-fire-simulation.js): the recording machine's own shots, which the film
 // has no weapon_fire events for. Their replicated magazine decrements are the server echo, so
 // the inventory reconstruction below skips every weapon the simulation fires. Default on;
 // HaloPrototype.recorderShotOrigins=false keeps the inventory reconstruction for them.
 prepareShots(replay,assets,recorderFire=null,weaponState=null){
  this.shotAssets=assets;
  // Older already-decoded films lack weaponSlot on shots; retain the original
  // event14 identity when enriching those shared rows, without adding fires.
  const recorded=recordedFiringInputs(replay),byWeapon=new Map(),reconstructed=[];
  if(globalThis.window?.HaloPrototype?.recorderShotOrigins===false)recorderFire=null;
  // Another player's continuous-prediction barrel fired by the simulation (shot.remote) replaces the
  // inventory / battery-drop guesses for that weapon, as the recorder's own shots do.
  const remoteFired=new Set((recorderFire?.shots||[]).filter(shot=>shot.remote&&!shot.empty).map(shot=>shot.trackId+':'+shot.weaponTagIndex));
  const resolvedByRecorder=(track,tagIndex)=>!!track&&(recorderFire?.resolves?.(track.id,tagIndex)===true||remoteFired.has(track.id+':'+tagIndex));
  const tracksByLife=new Map((replay?.tracks||[]).map(t=>[t.lifetime,t]));
  for(const shot of recorded){if(shot.empty)continue;const slot=weaponSlotForShot(shot,tracksByLife.get(shot.lifetime));if(slot===null)continue;const key=shot.lifetime+':'+shot.weaponTagIndex+':'+slot;let rows=byWeapon.get(key);if(!rows){rows=[];byWeapon.set(key,rows);}rows.push(shot);}
  for(const track of replay?.tracks||[]){let previous=null;
   for(const row of track.inventory||[]){
    const prior=previous;previous=row;
    for(const slot of new Set([row.primary,row.secondary])){
    if(!Number.isInteger(slot)||slot<0||slot>3||![prior?.primary,prior?.secondary].includes(slot))continue;
    const weapon=row.weapons?.[slot],before=prior?.weapons?.[slot];
    if(!weapon||!before||weapon.tagIndex!==before.tagIndex||resolvedByRecorder(track,weapon.tagIndex))continue;
    const barrel=assets?.weapons?.[this.weaponTags?.[weapon.tagIndex]]?.barrels?.[0];
    if(!barrel?.instantaneous)continue;
    const magazineDrop=Number.isFinite(weapon.loaded)&&Number.isFinite(before.loaded)?before.loaded-weapon.loaded:0;
    const batteryDrop=Number.isFinite(weapon.batteryPercent)&&Number.isFinite(before.batteryPercent)?before.batteryPercent-weapon.batteryPercent:0;
    const beamRoute=barrel.firingRoutes?.some(route=>route.primary?.beamIds?.length);
    const batteryRay=batteryDrop>0&&(beamRoute||barrel.contrails?.length)&&!assets.weapons[this.weaponTags[weapon.tagIndex]].triggers?.some(trigger=>trigger.Behavior==='SpewCharge');
    if(!(magazineDrop>0&&barrel.contrails?.length||batteryRay))continue;
    // A battery drop certifies consumption, not the number or exact time of
    // rays. Recover one missing pulse only when this interval has no fire event.
    const count=batteryRay?1:Math.min(16,magazineDrop),key=track.lifetime+':'+weapon.tagIndex+':'+slot,recordedCount=(byWeapon.get(key)||[]).filter(shot=>batteryRay?shot.clock>=prior.key[0]-1&&shot.clock<=row.key[0]+1:Math.abs(shot.clock-row.key[0])<=1).length;
    const missing=Math.max(0,count-recordedCount);if(!missing)continue;
    const sample=(window.HaloHost||window.parent).HaloPlayback.sampleTrack(track,row.key[0],{order:row.key[1],interpolate:true,interpolateAim:true,staleAfter:Infinity});
    if(!sample?.position||!sample?.aim?.direction||sample.status==='saturated coordinate')continue;
    const length=Math.hypot(...sample.aim.direction);if(!(length>0))continue;
    for(let i=0;i<missing;i++)reconstructed.push({clock:row.key[0],order:row.key[1]-(missing-i)*.001,lifetime:track.lifetime,slot:track.slot,datum:track.datum,weaponSlot:slot,weaponTagIndex:weapon.tagIndex,barrel:0,origin:sample.position.map((value,axis)=>value+(axis===2?.55:0)),direction:sample.aim.direction.map(value=>value/length),sourceBit:row.sourceBit,approximate:true,inventoryDerived:true,provenance:batteryRay?'battery-decrement/recorded-aim':'inventory-decrement/recorded-aim'});
    }
   }
  }
  const laserTags=new Set(Object.values(assets?.weapons||{}).filter(weapon=>weapon.triggers?.some(t=>t.Behavior==='SpewCharge'&&t.Charging?.OverchargedAction==='Discharge'&&t.Charging.ChargedDrainRate===0)).map(weapon=>weapon.weaponTagIndex));
  this.laserTimeline=(window.HaloHost||window.parent).HaloSpartanLaserState?.create(recorded,replay?.tracks,laserTags,replay?.playerInputFrames);
  if(this.nativeShots)this.nativeShots.laserTimeline=this.laserTimeline;
  for(const shot of [...((window.HaloHost||window.parent).HaloSpartanLaserState?.inferBatteryDischarges(recorded,replay?.tracks,laserTags)||[]),...(this.laserTimeline?.inputDischarges||[])]){
   const weapon=assets?.weapons?.[this.weaponTags?.[shot.weaponTagIndex]];
   const trigger=weapon?.triggers?.find(t=>t.Behavior==='SpewCharge'&&t.Charging?.OverchargedAction==='Discharge'&&t.Charging.ChargedDrainRate===0&&t.SecondaryBarrel===shot.barrel);
   if(!trigger)continue;
   const track=replay.tracks.find(t=>t.lifetime===shot.lifetime&&t.start[0]<=shot.clock&&(!t.end||shot.clock<t.end[0]));
   if(resolvedByRecorder(track,shot.weaponTagIndex))continue;
   const sample=track&&(window.HaloHost||window.parent).HaloPlayback.sampleTrack(track,shot.clock,{order:shot.order,interpolate:true,interpolateAim:true,staleAfter:Infinity});
   const direction=sample?.aim?.direction,length=direction&&Math.hypot(...direction);
   if(!sample?.position||!(length>0)||sample.status==='saturated coordinate')continue;
   reconstructed.push({...shot,barrel:trigger.SecondaryBarrel,origin:sample.position.map((value,axis)=>value+(axis===2?.55:0)),direction:direction.map(value=>value/length)});
  }
  // Recorded weapon_fire shots and recorder shots carry the native firing ray (eye line plus
  // first person offset) when the fire-tick inputs and weapon-state.json fields exist. Without
  // one, a recorded shot keeps its decoded fields and a recorder shot has no origin.
  // HaloPrototype.nativeShotOrigins=false keeps the decoded fields for recorded shots.
  const rayState=()=>({shots:0,rays:0,unresolved:{}}),recordedState=rayState(),recorderState=rayState();
  const withRay=(shot,state)=>{
   state.shots++;let ray;
   try{ray=this.shotFireInputs?this.nativeRay(shot,weaponState):{status:'unresolved',reason:'fire-tick inputs unavailable'};}catch(error){ray={status:'unresolved',reason:'error: '+(error?.message||error)};}
   if(ray.status!=='resolved'){state.unresolved[ray.reason]=(state.unresolved[ray.reason]||0)+1;return shot;}
   state.rays++;return {...shot,origin:ray.origin,direction:ray.direction,nativeRay:ray,nativeOrigin:true,approximate:false,spatialStatus:'native-fires-from-camera',
    spread:'pre-spread unit aim; error cone draw unvalidated (shot-hits-and-spread)'};
  };
  const recordedShots=globalThis.window?.HaloPrototype?.nativeShotOrigins===false?recorded:recorded.map(shot=>withRay(shot,recordedState));
  // A mounted gun's round (recorder-fire-simulation.js vehicleShots) starts at the gun's own marker, not on the eye line.
  const withGun=(shot,state)=>{
   state.shots++;const gun=this.vehicleGunInputs?.(shot)??null;
   if(!gun?.origin||!gun.direction){const reason='vehicle gun: '+(gun?.reason??'inputs unavailable');state.unresolved[reason]=(state.unresolved[reason]||0)+1;return shot;}
   state.rays++;return {...shot,origin:gun.origin,direction:gun.direction,shooterVelocity:gun.velocity??null,spatialStatus:'vehicle-gun-marker'};
  };
  const gunState=rayState();
  const recorderShots=(recorderFire?.allShots??recorderFire?.shots??[]).filter(shot=>!shot.empty).map(shot=>shot.vehicleDatum?withGun(shot,gunState):withRay(shot,recorderState));
  // A shot whose damage reached a unit stops there, so it has no surface impact behind it.
  const unitHits=recorderState.rays?recorderShotUnitHits(recorderShots.filter(shot=>shot.nativeRay),replay?.events,weaponState):new Map();
  for(const [shot,event]of unitHits)shot.unitHit={clock:event.clock,sourceBit:event.sourceBit,victim:event.participants?.[0]?.datum??null,evidence:'damage_aftermath attacker + projectile damage'};
  this.recordedShots=recordedShots;this.recorderShots=recorderShots;
  this.recordedShotState=recordedState;
  this.vehicleGunShotState=gunState;
  this.recorderShotState={source:recorderFire?recorderFire.schema??'recorder-fire-simulation':null,...recorderState,unitHits:unitHits.size};
  this.reconstructedShotCount=reconstructed.length;
  this.shotInputs=[...recordedShots,...reconstructed,...recorderShots].sort((a,b)=>a.clock-b.clock||a.order-b.order);
  this.localProjectiles?.setShotInputs(this.shotInputs,recorderFire,weaponState);
 }
 // Fire-tick eye, aim and hands of a shot (the slice's native eye and recorded film).
 setShotFireInputs(inputs,vehicleGun=null){this.shotFireInputs=inputs;this.vehicleGunInputs=vehicleGun;}
 nativeRay(shot,weaponState){const inputs=this.shotFireInputs(shot);return inputs.status==='unresolved'?inputs:nativeShotRay(shot,{...inputs,weaponState});}
 cloneProjectile(template){
  // Object3D.clone keeps SkinnedMesh.skeleton references. Each projectile needs
  // its own cloned bones or skinning cancels the recorded world transform.
  const instance=template.clone(true),pairs=new Map();
  const visit=(source,target)=>{pairs.set(source,target);source.children.forEach((child,i)=>visit(child,target.children[i]));};visit(template,instance);
  for(const [source,target]of pairs)if(source.isSkinnedMesh){target.skeleton=source.skeleton.clone();target.skeleton.bones=source.skeleton.bones.map(bone=>pairs.get(bone));target.bindMatrix.copy(source.bindMatrix);}
  return instance;
 }
 // A projectile model in flight is an object of its own to the object lighting (native-object-lighting.js visits the
 // registered subject roots): without a subject its materials never get their authored shader, so the host drew the
 // fallback material and dropped the self-illumination (plasma grenade pg_body: self_illumination simple, intensity
 // 1.706 on an 8 s periodic function). The subject names the object definition by the model's tag path, which the
 // projectile shares with its equipment tag (objects\weapons\grenade\plasma_grenade\plasma_grenade), or by the 'proj' path given
 // (rocket, missile); a model whose path has no definition in the map's lighting data (HaloLightingSubjects.objectDefined,
 // set by native-object-lighting.js once its queries exist) stays as it was.
 lightProjectile(instance,id,projectileTag=null){
  const defined=tag=>globalThis.HaloLightingSubjects?.objectDefined?.(tag)===true;
  const tag=projectileTag&&instance.userData.nativeLightingTag&&defined(projectileTag)?projectileTag:instance.userData.nativeLightingTag;
  if(!tag||globalThis.HaloLightingSubjects?.objectDefined?.(tag)!==true){if(instance.userData.lightingSubject)instance.userData.lightingSubject=null;return;}
  const subject=instance.userData.lightingSubject??={id,kind:'object',tag,position:[0,0,0],basis:[[0,0,0],[0,0,0],[0,0,0]],up:[0,0,0],scale:1},axis=this.lightingAxis??=new T.Vector3();
  instance.position.toArray(subject.position);
  for(let i=0;i<3;i++)axis.set(0,0,0).setComponent(i,1).applyQuaternion(instance.quaternion).toArray(subject.basis[i]);
  axis.set(0,0,1).applyQuaternion(instance.quaternion).toArray(subject.up);
  registerLightingSubject(instance);
 }
 // The recorded and rebuilt projectiles in flight whose tag is in table (Map projectile tag index -> value), with their position and
 // orientation at the clock.
 projectilesInFlight(index,table,clock,order,visit){
  const tracks=this.flightTracks,shared=window.HaloHost||window.parent,P=shared.HaloPlayback;if(!tracks?.length||!table?.size)return;
  const live=liveTracks(index,tracks,clock,table,null,track=>table.has(track.tagIndex)?[track.start[0],track.end?track.end[0]:Infinity]:null)||tracks;
  for(const track of live){
   const entry=table.get(track.tagIndex);if(!entry||!P.beforeOrAt(track.start,clock,order)||track.end&&P.beforeOrAt(track.end,clock,order))continue;
   const sample=shared.HaloProjectiles.positionAt(track,clock,order);if(!sample)continue;
   // Stuck to an object (plasma grenade): at the pose the stuck model is drawn with.
   if(sample.status==='attached'){const stuck=this.attachmentResolver?shared.HaloProjectiles.sample({projectiles:[track],rate:{value:60}},clock,order,true,60,this.attachmentResolver).find(s=>s.status==='attached-relative'):null;
    if(stuck)visit(track,entry,stuck.position,stuck.orientation||{forward:[1,0,0],left:[0,1,0],up:[0,0,1]});continue;}
   visit(track,entry,sample.position,this.lightVolumes.basis(track,clock,order,sample.position)||{forward:[1,0,0],left:[0,1,0],up:[0,0,1]});
  }
 }
 // The map's projectile attachments (impact-dispatch projectileAttachments, MapEffects.cs), per group.
 setProjectileAttachments(list){this.projectileAttachmentList=list??null;}
 projectileAttachments(group){
  const definitions=this.projectileAttachmentList;if(!definitions)return null;
  if(this.projectileAttachmentSource!==definitions){this.projectileAttachmentSource=definitions;this.projectileAttachmentTables=new Map();}
  let entry=this.projectileAttachmentTables.get(group);
  if(!entry)this.projectileAttachmentTables.set(group,entry={index:{},table:new Map(definitions.map(e=>[e.projectileTagIndex,e.attachments.filter(a=>a.group===group)]).filter(([,list])=>list.length))});
  return entry;
 }
 // 'lens' attachments of the projectiles in flight (rocket exhaust, brute shot grenade): as the weapons' (native-attachment-effects.js
 // lensSubmissions, halo3.dll 0x1802B5E50): source 2, at the marker, its forward as direction, input = the scales, age 0.
 projectileLensSubmissions(lensDefinitions,clock,order=Infinity,unresolved=new Set()){
  const out=[],entry=this.projectileAttachments('lens');if(!entry||!lensDefinitions?.size)return out;
  const input=name=>!name||name==='invalid'||name==='one'?1:name==='zero'?0:null;
  this.projectilesInFlight(entry.index,entry.table,clock,order,(track,attachments,position,basis)=>{
   for(const a of attachments){
    const lens=lensDefinitions.get(a.tagIndex);if(lens?.source!==a.path){unresolved.add('projectile-lens-definition-missing');continue;}
    if(a.changeColor){unresolved.add('projectile-lens-change-colour');continue;}
    const p=input(a.primary),s=input(a.secondary);if(p===null||s===null){unresolved.add('projectile-lens-scale');continue;}
    if(!(p*s>0))continue;
    const at=projectileLocation(this.projectileModel(track.tagIndex),a.marker,null,position,basis);if(!at){unresolved.add('projectile-lens-marker:'+a.marker);continue;}
    out.push({key:'2:projectile:'+track.datum+':'+track.start.join(':')+':'+(a.index<<4),tagIndex:a.tagIndex,source:2,owner:null,position:at.position,direction:at.forward,input:p*s,age:0,scale:1,firstPerson:false});
   }
  });
  return out;
 }
 projectileModel(tagIndex){return this.grenadeModels?.[this.grenadeTags?.[tagIndex]||this.projectileTags?.[tagIndex]]??null;}
 // 'ligh' attachments of the projectiles in flight (rocket, flak bolt, charged plasma, banshee bomb, mortar): created with the object
 // (0x18034AD18), colour x intensity at the game time, at the attachment marker (none: the object's origin). Same rules as the
 // scenery and equipment lights (environment.js / equipment-scene.js lightCandidates).
 projectileLightCandidates(lights,clock,order=Infinity){
  const candidates=[],unresolved=new Set();let cpu=0;const entry=this.projectileAttachments('ligh');
  if(!lights?.size||!entry)return {candidates,unresolved,cpu};
  const input=name=>{if(!name||name==='invalid'||name==='one')return 1;if(name==='zero')return 0;throw Error(name);};
  this.projectilesInFlight(entry.index,entry.table,clock,order,(track,attachments,position,basis)=>{
   for(const a of attachments){
    const light=lights.get(a.tagIndex),def=light?.data;
    if(!def||light.tag!==a.path){unresolved.add('projectile-light-definition-missing');continue;}
    if(def.Flags.value&1){cpu++;continue;}
    if(def.Type.value!==0){unresolved.add('projectile-frustum-light');continue;}
    if(a.changeColor){unresolved.add('projectile-light-change-color');continue;}
    let scale;try{scale=input(a.primary);}catch{unresolved.add('projectile-light-scale:'+a.primary);continue;}
    if(!(scale>0))continue;
    const evaluated=lightColor(def,Math.floor(clock)/60,input);if(evaluated.unresolved){unresolved.add('projectile-'+evaluated.unresolved);continue;}
    const at=projectileLocation(this.projectileModel(track.tagIndex),a.marker,null,position,basis);if(!at){unresolved.add('projectile-light-marker:'+a.marker);continue;}
    const maximumDistance=def.MaximumDistance>0?def.MaximumDistance:5;
    candidates.push({source:light.tag,objectId:'projectile:'+track.datum+':'+track.start.join(':'),parentTrackId:null,flags:def.Flags.value,position:at.position,forward:at.forward,color:evaluated.color.map(v=>v*scale),diffusion:def.DistanceDiffusion,maximumDistance,radius:maximumDistance,
     fieldOfView:def.FrustumFieldOfView>0?def.FrustumFieldOfView:.5,smoothness:def.AngularSmoothness>0?def.AngularSmoothness:1,spherical:1,
     near:def.NearPriority?.value??0,far:def.FarPriority?.value??0,transition:def.TransitionDistance?.value??0});
   }
  });
  return {candidates,unresolved,cpu};
 }
 updateHeld(frame,handRigs){
  const active=new Set();
  for(const release of frame.throwReleases||[]){
   // The thrown object first exists on game tick start+2 (projectiles.js FILM_ROW_DELAY, measured against MCC), so the
   // hand keeps the grenade until the flight model takes over instead of dropping it at the film's start label.
   const delay=(window.HaloHost||window.parent).HaloProjectiles?.FILM_ROW_DELAY??0,inFlight=release.projectileStart?frame.clock-delay>release.projectileStart[0]:release.released;
   // The throw action owns the grenade only up to the release. From the release label to the flight model's first tick the hand
   // keeps it whatever action follows: a switch, shot or melee keyed at the release ended the throw action, and the grenade was
   // in no list for 1-2 ticks (12-08).
   const afterRelease=!!release.projectileStart&&frame.clock>=release.projectileStart[0];
   if(inFlight||!afterRelease&&frame.actions?.[release.trackId]?.id!==release.actionId)continue;
   const rig=handRigs?.[release.trackId],marker=rig?.data.markers.find(m=>m.name==='left_hand')?.instances[0];
   const template=this.grenadeModels?.[this.grenadeTags?.[release.projectileTagIndex]];if(!marker||!template)continue;
   const key=release.projectileDatum+':'+release.projectileStart.join(':');active.add(key);
   let instance=this.heldGrenades.get(key);if(!instance){instance=this.cloneProjectile(template);this.heldGrenades.set(key,instance);this.grenadeGroup.add(instance);}
   // Placed at this rig's marker, so it must be drawn by the pass that draws the
   // rig (FirstPersonForegroundPass inherits a listed root's pass, 1802B4180).
   instance.userData.nativeAttachmentParent=rig.root;
   rig.root.updateMatrixWorld(true);
   const attachment=new T.Matrix4().compose(new T.Vector3(...marker.position),new T.Quaternion(...marker.rotation),new T.Vector3(1,1,1));
   attachment.premultiply(rig.bones[marker.bone].matrixWorld);attachment.decompose(instance.position,instance.quaternion,instance.scale);
   // Its own subject at the hand (the id it keeps in flight), not the thrower's: a second root under the player's
   // subject id could be visited first and become that subject's shadow root (native-object-lighting.js subjectRoots).
   this.lightProjectile(instance,'projectile:'+key);
  }
  for(const [key,instance]of this.heldGrenades||[])if(!active.has(key)){this.grenadeGroup.remove(instance);this.heldGrenades.delete(key);}
  return active.size;
 }
 clear() {
  for(const child of [...this.group.children]) {
   if(child===this.dynamicMesh){child.visible=false;continue;}
   child.geometry?.dispose();
   if(child.material!==this.meshMaterial&&child.material!==this.lineMaterial){child.material.map?.dispose();child.material.dispose();}
   this.group.remove(child);
  }
 }
 // The host-drawn range lines: each state's trail as camera-facing ribbons of constant on-screen width (half width = distance
 // to the eye x pixel angle), so a ray leaving the viewer's own gun narrows to nothing at the eye instead of covering the view.
 // Long segments are cut into pieces so the width follows the distance along them. states null/empty clears.
 setRangeEffect(states,camera){
  const e=this.rangeEffect;e.revision++;e.count=0;e.vertices=null;if(!states?.length||!camera?.matrixWorld)return;
  const m=camera.matrixWorld.elements,eye=[m[12],m[13],m[14]],P=camera.projectionMatrix?.elements,ortho=!!camera.isOrthographicCamera,angle=(P&&P[5]>0?1/P[5]:Math.tan((Number.isFinite(camera.fov)?camera.fov:70)*Math.PI/360))*.0018,data=[];let scale=1;
  // The projection matrix carries the drawn field of view (zoom included); an orthographic camera has one width everywhere.
  const corner=(p,d)=>{const t=[p[0]-eye[0],p[1]-eye[1],p[2]-eye[2]],side=[d[1]*t[2]-d[2]*t[1],d[2]*t[0]-d[0]*t[2],d[0]*t[1]-d[1]*t[0]],n=Math.hypot(...side),w=n>1e-6?(ortho?1:Math.hypot(...t))*angle*scale/n:0;return [[p[0]-side[0]*w,p[1]-side[1]*w,p[2]-side[2]*w],[p[0]+side[0]*w,p[1]+side[1]*w,p[2]+side[2]*w]];};
  for(const s of states){const c=s.color||[1,1,1];
   // A cone's surface: a translucent fan from the muzzle to its outer rim.
   if(s.cone){const o=s.cone.origin,rim=s.cone.rim;for(let i=1;i<rim.length;i++)for(const v of [o,rim[i-1],rim[i]])data.push(v[0],v[1],v[2],c[0],c[1],c[2],s.cone.alpha,0,0,0,0,1,0,0,0,1,1,1,0,0);}
   for(let i=1;i<s.trail.length;i++){const a=s.trail[i-1],b=s.trail[i],d=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],length=Math.hypot(...d);if(!(length>1e-6))continue;
    const pieces=Math.min(24,Math.max(1,Math.ceil(length/4)));let from=corner(a,d);
    for(let k=1;k<=pieces;k++){const q=k/pieces,p=[a[0]+d[0]*q,a[1]+d[1]*q,a[2]+d[2]*q],to=corner(p,d);
     for(const v of [from[0],from[1],to[0],to[0],from[1],to[1]])data.push(v[0],v[1],v[2],c[0],c[1],c[2],.9,0,0,0,0,1,0,0,0,1,1,1,0,0);
     from=to;}
   }
  }
  if(data.length){e.vertices=new Float32Array(data);e.count=data.length/EFFECT_VERTEX_FLOATS;}
 }
 nativeEffectMeshes(out){
  const e=this.rangeEffect;if(!e?.count)return;const d=e.material.userData.nativeEffect;
  // The host waits for a loaded base texture before drawing a mesh; any shot texture serves (kind solid does not read it).
  if(!d.base){const t=this.nativeShots?.textures;d.base=t?Object.values(t).find(x=>x?.isTexture)??null:null;}
  if(d.base)out.push({key:e.key,vertices:e.vertices,vertexCount:e.count,revision:e.revision,material:e.material,root:this.group});
 }
 meshGeometry(vertices){
  // Three checks typed-array constructors in this iframe's realm.
  const buffer=new T.InterleavedBuffer(new Float32Array(vertices),7),geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.InterleavedBufferAttribute(buffer,3,0));
  geometry.setAttribute('color',new T.InterleavedBufferAttribute(buffer,4,3));
  return geometry;
 }
 mesh(vertices,lines=false) {
  if(!vertices?.length)return;
  const geometry=this.meshGeometry(vertices);
  if(lines){this.group.add(new T.LineSegments(geometry,this.lineMaterial));return;}
  this.dynamicMesh.geometry.dispose();this.dynamicMesh.geometry=geometry;this.dynamicMesh.visible=true;
 }
 // Weapon range overlay (slice/shot-range-overlay.js, overlays.showRanges): one ray per round of the
 // shot inputs, cut at the barrel's projectile maximum range, plus the held weapon's range circle
 // around the followed player. Records are cached per shot-input list, so seek only re-reads them.
 rangeOverlayStates(frame,focusTrack,shared){
  const replay=shared.HALO_REPLAY,assets=this.shotAssets,shots=this.shotInputs;if(!replay||!assets?.weapons||!shots)return [];
  const barrelOf=(tagIndex,index)=>assets.weapons[this.weaponTags?.[tagIndex]]?.barrels?.[Number.isInteger(index)?index:0]??null;
  if(this.rangeSource!==shots){
   this.rangeSource=shots;this.rangeRecords=new Map();
   this.rangeHitEvents=new Map((replay.events||[]).filter(e=>e.type===14).map(e=>[e.sourceBit,e]));
   this.rangeTracks=new Map();for(const track of replay.tracks||[]){let rows=this.rangeTracks.get(track.datum);if(!rows){rows=[];this.rangeTracks.set(track.datum,rows);}rows.push(track);}
  }
  const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
  const positionOf=(datum,key)=>{
   const track=(this.rangeTracks.get(datum)||[]).find(t=>before(t.start,key)&&(!t.end||!before(t.end,key)));
   const sample=track&&shared.HaloPlayback.sampleTrack(track,key[0],{order:key[1],interpolate:true,staleAfter:Infinity});
   return sample?.position&&sample.status!=='saturated coordinate'?sample.position:null;
  };
  const clip=this.nativeShots?.clipRay?(o,d,m)=>this.nativeShots.clipRay(new T.Vector3(...o),new T.Vector3(...d),m):null;
  const resolve=shot=>{
   if(this.rangeRecords.has(shot))return this.rangeRecords.get(shot);
   const key=[shot.clock,shot.order??0],event=shot.sourceBit!=null&&!shot.inventoryDerived?this.rangeHitEvents.get(shot.sourceBit):null;
   const hit=event&&shotHitRecords(event).find(h=>h.projectileIndex===0&&h.localPosition&&h.targetDatum);
   const victim=hit?.targetDatum??shot.unitHit?.victim??null;
   const record=shotRangeRecord(shot,barrelOf(shot.weaponTagIndex,shot.barrel),{clipDistance:clip,targetPosition:victim?positionOf(victim,key):null,recordedHit:!!victim});
   this.rangeRecords.set(shot,record);return record;
  };
  // One spread cone per round, from the barrel's error angle bounds in its weapon tag (BARREL_ERROR_DEGREES).
  const errorOf=shot=>BARREL_ERROR_DEGREES[this.weaponTags?.[shot.weaponTagIndex]]?.[Number.isInteger(shot.barrel)?shot.barrel:0]??null;
  // Pellet projectiles (shotgun, mauler): the projectile's conical spread block and the film's pellet seed (shot-spread.js).
  if(this.pelletSeedSource!==replay.events){this.pelletSeedSource=replay.events;this.pelletSeeds=recordedPelletSeeds(replay.events);}
  const pelletsOf=(shot,record)=>{
   const tag=barrelOf(shot.weaponTagIndex,shot.barrel)?.projectileTagIndex,conical=Number.isInteger(tag)?this.conicalSpreadOf?.(tag):null;
   if(!hasConicalSpread(conical))return null;
   return {spread:Math.min(Math.PI/2,Math.max(0,conical.spread)),directions:shotPellets(conical,shot,record.direction,this.pelletSeeds).directions};
  };
  const states=burstConeStates(shots,frame.clock,frame.order??Infinity,resolve,errorOf,{pelletsOf});
  this.rangeOverlayState={cones:states.filter(s=>s.cone).length,rounds:states.filter(s=>s.round).slice(0,24).map(s=>[s.range.key[0],s.round.index,+s.range.distance.toFixed(2),s.range.outcome,s.round.degrees[1]]),cached:countOutcomes(this.rangeRecords.values())};
  return states;
 }
 update(frame,camera,focusTrack,handRigs,worldCamera) {
  // Diagnostic (HaloPrototype.drawPhaseTimings): time per overlay part into globalThis.__h3OverlayParts {part:[calls,ms,maxMs]} (11-28: the
  // overlays took ~120-175 ms of a Sandtrap seek draw, not split).
  const partOn=window.HaloPrototype?.drawPhaseTimings===true;let partT=partOn?performance.now():0;const part=k=>{if(!partOn)return;const now=performance.now(),ms=now-partT,p=globalThis.__h3OverlayParts??(globalThis.__h3OverlayParts={}),e=p[k]??(p[k]=[0,0,0]);e[0]++;e[1]+=ms;if(ms>e[2])e[2]=ms;partT=now;};
  this.clear();const nativeStrict=frame.animationFidelityMode==='native-strict',source=frame.overlays||{};
  // Native animation mode has no accepted effect timeline or final effect
  // state. Keep static scene objects, but clear every reconstructed moving
  // weapon/projectile effect instead of silently animating it.
  const o=nativeStrict?{...source,projectiles:[],theaterProjectiles:[],tracers:[],rings:[],blasts:[],detonations:[]}:source,shared=(window.HaloHost||window.parent);
  // The recorder simulation and weapon-state.json arrive after the shot assets load.
  if(this.shotAssets&&(frame.recorderFire!==this.recorderFireSource||frame.weaponState!==this.weaponStateSource)){
   this.recorderFireSource=frame.recorderFire;this.weaponStateSource=frame.weaponState;
   this.prepareShots(shared.HALO_REPLAY,this.shotAssets,frame.recorderFire??null,frame.weaponState??null);this.onShotInputs?.(this); part('shot-inputs');
  }
  const local=nativeStrict?{tracks:[],impacts:[]}:this.localProjectiles?.at(frame.clock,frame.order??Infinity)||{tracks:[],impacts:[]},projectiles=nativeStrict?[]:[...(shared.HALO_REPLAY?.projectiles||[]),...local.tracks]; if(!nativeStrict&&shared.HALO_REPLAY?.projectiles){projectiles.replay=shared.HALO_REPLAY.projectiles;projectiles.replayCount=shared.HALO_REPLAY.projectiles.length;} this.flightTracks=projectiles; part('local-projectiles');
  const detonations=[...(o.detonations||[]),...local.impacts.map(i=>Number.isInteger(i.key?.[0])?i:{...i,key:[Math.ceil(i.key[0]-1e-6),i.key[1]]})],pod=this.missilePodEffects?.profile;
  // The world camera orients velocity-aligned and vertical particles.
  const explosionState=this.explosions.update(detonations.filter(e=>!pod||e.kind!==pod.projectile&&e.projectileTagIndex!==pod.projectileTag),frame.clock,frame.order??Infinity,60,worldCamera); part('explosions');
  const missilePodState=this.missilePodEffects?.update(detonations,nativeStrict?[]:shared.HALO_REPLAY?.shots||frame.shots,nativeStrict?[]:this.localProjectiles?.shots,shared.HALO_REPLAY,frame.clock,frame.order??Infinity)||{}; part('missile-pods');
  const detonationState=this.projectileDetonations?.update(nativeStrict?[]:shared.HALO_REPLAY?.events,frame.clock,frame.order??Infinity,local.impacts)||{}; part('detonations');
  if(this.flights)this.flights.camera=worldCamera;
  const flightState=this.flights?.updateTracks(projectiles,frame.clock,frame.order??Infinity)||{}; part('flights');
  // `camera` is the native camera descriptor; the volumes need the eye position.
  const lightVolumeState=this.lightVolumes.update(projectiles,frame.clock,frame.order??Infinity,worldCamera); part('light-volumes');
  const heldGrenades=this.updateHeld(nativeStrict?{...frame,throwReleases:[]}:frame,handRigs); part('held-grenades');
  const firstPersonLifetime=frame.firstPersonLifetime??null;
  const nativeShotState=nativeStrict?(this.nativeShots?.clear(),{nativeShotContrails:0,nativeRecordedContrails:0,approximateNativeShotOrigins:0}):this.nativeShots?.update(this.shotInputs??shared.HALO_REPLAY?.shots??frame.shots,frame.clock,frame.order??Infinity,camera,projectiles,this.projectileTags,firstPersonLifetime,frame.firstPersonMuzzle)||{}; part('native-shots');
  const active=new Set(),fallback=[];let textured=0,texturedProjectiles=0;
  const reconstructed=local.tracks.length?shared.HaloProjectiles.sample({projectiles:local.tracks,rate:{value:60}},frame.clock,frame.order??Infinity):[];
  const attached=this.attachmentResolver&&!nativeStrict?shared.HaloProjectiles.sample({projectiles,rate:{value:60}},frame.clock,frame.order??Infinity,true,60,this.attachmentResolver).filter(s=>s.status==='attached-relative'):[]; part('projectile-sample');
  for(const state of [...(o.theaterProjectiles||o.projectiles||[]),...reconstructed,...attached]) {
   const kind=this.grenadeTags?.[state.track.tagIndex]||this.projectileTags?.[state.track.tagIndex],template=this.grenadeModels?.[kind];
   if(!template)continue;
   const key=state.track.datum+':'+state.track.start.join(':');active.add(key);
   let instance=this.grenadeInstances.get(key);
   if(!instance){instance=this.cloneProjectile(template);this.grenadeInstances.set(key,instance);this.grenadeGroup.add(instance);}
   instance.position.fromArray(state.position);if(this.grenadeTags?.[state.track.tagIndex])textured++;else texturedProjectiles++;
   if(state.orientation){const {forward,left,up}=state.orientation;instance.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3(...forward),new T.Vector3(...left),new T.Vector3(...up)));}
   this.lightProjectile(instance,'projectile:'+key,this.grenadeTags?.[state.track.tagIndex]?null:kind);
  }
  for(const [key,instance] of this.grenadeInstances||[])if(!active.has(key)){this.grenadeGroup.remove(instance);this.grenadeInstances.delete(key);} part('projectile-models');
  // Native visuals (models or light volumes) replace the schematic marker; keep only its trail.
  for(const state of o.projectiles||[])fallback.push(this.grenadeModels?.[this.grenadeTags?.[state.track.tagIndex]||this.projectileTags?.[state.track.tagIndex]]||this.lightVolumes.byTag.has(state.track.tagIndex)?{...state,tracer:true}:state);
  const states=[...fallback,...(o.tracers||[]),...(o.rings||[])];
  let rangeStates=null;
  if(o.showRanges&&!nativeStrict){rangeStates=this.rangeOverlayStates(frame,focusTrack,shared);states.push(...rangeStates);}else this.rangeOverlayState=null;
  this.setRangeEffect(rangeStates,worldCamera);if(this.rangeOverlayState)this.rangeOverlayState.hostVertices=this.rangeEffect.count;
  if(states.length)this.mesh(shared.HaloProjectiles.mesh(states,camera)); part('schematic-mesh');
  this.objectives.update(o.objective,frame.heldObjectives); part('objectives');
   const groundWeapons=this.groundWeapons.update(o.groundWeapons,worldCamera); part('ground-weapons');
  const vehicles=this.vehicles.update(o.vehicles,{nativeStrict:frame.animationFidelityMode==='native-strict'}); part('vehicles');
   this.environment.update(o.environment,worldCamera); part('environment');
  const activeVitals=new Set();
  for(const item of o.vitals||[]) {
   if(!item.position||item.trackId===focusTrack)continue;
   activeVitals.add(item.trackId);let entry=this.vitalSprites.get(item.trackId);
   if(!entry){const canvas=document.createElement('canvas');canvas.width=100;canvas.height=38;const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;
    const sprite=new T.Sprite(new T.SpriteMaterial({map:texture,depthTest:true,depthWrite:false,toneMapped:false}));sprite.scale.set(.85,.323,1);this.vitalGroup.add(sprite);
    entry={canvas,texture,sprite,health:undefined,shield:undefined};this.vitalSprites.set(item.trackId,entry);
   }
   const health=item.value?.health??null,shield=item.value?.shield??null;
   if(!Object.is(entry.health,health)||!Object.is(entry.shield,shield)){const ctx=entry.canvas.getContext('2d');ctx.clearRect(0,0,100,38);shared.HaloCombatOverlays.bars(ctx,item.value,7,4);entry.texture.needsUpdate=true;entry.health=health;entry.shield=shield;}
   entry.sprite.position.fromArray(item.position);entry.sprite.position.z+=1.02;
  }
  for(const [id,entry]of this.vitalSprites)if(!activeVitals.has(id)){this.vitalGroup.remove(entry.sprite);entry.texture.dispose();entry.sprite.material.dispose();this.vitalSprites.delete(id);} part('vitals');
  return {rangeOverlay:this.rangeOverlayState??null,projectiles:o.projectiles?.length||0,texturedGrenades:textured,heldGrenades,texturedProjectiles,attachedProjectiles:attached.length,reconstructedShotInputs:this.reconstructedShotCount||0,recordedShots:this.recordedShotState??null,recorderShots:this.recorderShotState??null,...nativeShotState,...flightState,...lightVolumeState,...explosionState,...missilePodState,...detonationState,groundWeapons,vehicles,tracers:o.tracers?.length||0,blasts:o.blasts?.length||0,blastRings:o.rings?.length||0,objective:!!o.objective,vitals:o.vitals?.length||0,drawables:this.group.children.length+this.vitalGroup.children.length+textured+heldGrenades+texturedProjectiles+groundWeapons.visible+vehicles.visible};
 }
}
