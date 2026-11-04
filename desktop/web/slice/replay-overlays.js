import * as T from './three.module.js';
import { NativeObjectives } from './objective-assets.js';
import { GrenadeEffects } from './grenade-effects.js';
import { ProjectileEffects } from './projectile-effects.js';
import { NativeShotEffects } from './native-shot-effects.js';
import { ProjectileLightVolumes } from './projectile-light-volumes.js';
import {MissilePodEffects} from './missile-pod-effects.js';
import {ProjectileDetonations} from './projectile-detonations.js';
import { GroundWeapons } from './ground-weapons.js';
import { Environment } from './environment.js';
import { Vehicles } from './vehicles.js';
import { nativeShotRay, recorderShotUnitHits } from './native-projectile-origin.js';
import {recordedFiringInputs,weaponSlotForShot} from './shared-firing-inputs.js';

// Consume the main replay's already sampled frame, including its toggle and
// queue-order decisions. Everything shares the animated world's depth buffer.
export class ReplayOverlays {
 constructor(scene) { this.group=new T.Group();scene.add(this.group);this.explosions=new GrenadeEffects(scene);this.objectives=new NativeObjectives(scene,()=>window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready')));this.groundWeapons=new GroundWeapons(scene,()=>window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready')));
  this.vehicles=new Vehicles(scene,()=>window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready')));
  this.lightVolumes=new ProjectileLightVolumes(scene);
  this.environment=new Environment(scene,window.parent.HALO_REPLAY?.map.sha256||window.HALO_MAP.sourceMapHash,()=>window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready')),{authoredCrates:true});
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
  this.missilePodEffects=new MissilePodEffects(this.group.parent,()=>window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready')));
  this.projectileDetonations=new ProjectileDetonations(this.group.parent,()=>window.parent.dispatchEvent(new window.parent.Event('halo-animated-ready')));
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
  const flightModels={...models};for(const [id,kind]of Object.entries(this.grenadeTags))flightModels[this.projectileTags[id]]=models[kind];
  this.flights=new ProjectileEffects(this.group.parent);this.flights.setRegistry(this.projectileTags,flightModels);
  this.grenadeGroup=new T.Group();this.group.parent.add(this.grenadeGroup);
  this.grenadeInstances=new Map();
  this.heldGrenades=new Map();
  this.nativeShots=new NativeShotEffects(this.group.parent);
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
  const resolvedByRecorder=(track,tagIndex)=>!!track&&recorderFire?.resolves?.(track.id,tagIndex)===true;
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
    const sample=window.parent.HaloPlayback.sampleTrack(track,row.key[0],{order:row.key[1],interpolate:true,interpolateAim:true,staleAfter:Infinity});
    if(!sample?.position||!sample?.aim?.direction||sample.status==='saturated coordinate')continue;
    const length=Math.hypot(...sample.aim.direction);if(!(length>0))continue;
    for(let i=0;i<missing;i++)reconstructed.push({clock:row.key[0],order:row.key[1]-(missing-i)*.001,lifetime:track.lifetime,slot:track.slot,datum:track.datum,weaponSlot:slot,weaponTagIndex:weapon.tagIndex,barrel:0,origin:sample.position.map((value,axis)=>value+(axis===2?.55:0)),direction:sample.aim.direction.map(value=>value/length),sourceBit:row.sourceBit,approximate:true,inventoryDerived:true,provenance:batteryRay?'battery-decrement/recorded-aim':'inventory-decrement/recorded-aim'});
    }
   }
  }
  const laserTags=new Set(Object.values(assets?.weapons||{}).filter(weapon=>weapon.triggers?.some(t=>t.Behavior==='SpewCharge'&&t.Charging?.OverchargedAction==='Discharge'&&t.Charging.ChargedDrainRate===0)).map(weapon=>weapon.weaponTagIndex));
  this.laserTimeline=window.parent.HaloSpartanLaserState?.create(recorded,replay?.tracks,laserTags,replay?.playerInputFrames);
  if(this.nativeShots)this.nativeShots.laserTimeline=this.laserTimeline;
  for(const shot of [...(window.parent.HaloSpartanLaserState?.inferBatteryDischarges(recorded,replay?.tracks,laserTags)||[]),...(this.laserTimeline?.inputDischarges||[])]){
   const weapon=assets?.weapons?.[this.weaponTags?.[shot.weaponTagIndex]];
   const trigger=weapon?.triggers?.find(t=>t.Behavior==='SpewCharge'&&t.Charging?.OverchargedAction==='Discharge'&&t.Charging.ChargedDrainRate===0&&t.SecondaryBarrel===shot.barrel);
   if(!trigger)continue;
   const track=replay.tracks.find(t=>t.lifetime===shot.lifetime&&t.start[0]<=shot.clock&&(!t.end||shot.clock<t.end[0]));
   if(resolvedByRecorder(track,shot.weaponTagIndex))continue;
   const sample=track&&window.parent.HaloPlayback.sampleTrack(track,shot.clock,{order:shot.order,interpolate:true,interpolateAim:true,staleAfter:Infinity});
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
  const recorderShots=(recorderFire?.shots||[]).filter(shot=>!shot.empty).map(shot=>withRay(shot,recorderState));
  // A shot whose damage reached a unit stops there, so it has no surface impact behind it.
  const unitHits=recorderState.rays?recorderShotUnitHits(recorderShots.filter(shot=>shot.nativeRay),replay?.events,weaponState):new Map();
  for(const [shot,event]of unitHits)shot.unitHit={clock:event.clock,sourceBit:event.sourceBit,victim:event.participants?.[0]?.datum??null,evidence:'damage_aftermath attacker + projectile damage'};
  this.recordedShots=recordedShots;this.recorderShots=recorderShots;
  this.recordedShotState=recordedState;
  this.recorderShotState={source:recorderFire?recorderFire.schema??'recorder-fire-simulation':null,...recorderState,unitHits:unitHits.size};
  this.reconstructedShotCount=reconstructed.length;
  this.shotInputs=[...recordedShots,...reconstructed,...recorderShots].sort((a,b)=>a.clock-b.clock||a.order-b.order);
  this.localProjectiles?.setShotInputs(this.shotInputs,recorderFire);
 }
 // Fire-tick eye, aim and hands of a shot (the slice's native eye and recorded film).
 setShotFireInputs(inputs){this.shotFireInputs=inputs;}
 nativeRay(shot,weaponState){const inputs=this.shotFireInputs(shot);return inputs.status==='unresolved'?inputs:nativeShotRay(shot,{...inputs,weaponState});}
 cloneProjectile(template){
  // Object3D.clone keeps SkinnedMesh.skeleton references. Each projectile needs
  // its own cloned bones or skinning cancels the recorded world transform.
  const instance=template.clone(true),pairs=new Map();
  const visit=(source,target)=>{pairs.set(source,target);source.children.forEach((child,i)=>visit(child,target.children[i]));};visit(template,instance);
  for(const [source,target]of pairs)if(source.isSkinnedMesh){target.skeleton=source.skeleton.clone();target.skeleton.bones=source.skeleton.bones.map(bone=>pairs.get(bone));target.bindMatrix.copy(source.bindMatrix);}
  return instance;
 }
 updateHeld(frame,handRigs){
  const active=new Set();
  for(const release of frame.throwReleases||[]){
   if(release.released||frame.actions?.[release.trackId]?.id!==release.actionId)continue;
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
 update(frame,camera,focusTrack,handRigs,worldCamera) {
  this.clear();const nativeStrict=frame.animationFidelityMode==='native-strict',source=frame.overlays||{};
  // Native animation mode has no accepted effect timeline or final effect
  // state. Keep static scene objects, but clear every reconstructed moving
  // weapon/projectile effect instead of silently animating it.
  const o=nativeStrict?{...source,projectiles:[],theaterProjectiles:[],tracers:[],rings:[],blasts:[],detonations:[]}:source,shared=window.parent;
  // The recorder simulation and weapon-state.json arrive after the shot assets load.
  if(this.shotAssets&&(frame.recorderFire!==this.recorderFireSource||frame.weaponState!==this.weaponStateSource)){
   this.recorderFireSource=frame.recorderFire;this.weaponStateSource=frame.weaponState;
   this.prepareShots(shared.HALO_REPLAY,this.shotAssets,frame.recorderFire??null,frame.weaponState??null);this.onShotInputs?.(this);
  }
  const local=nativeStrict?{tracks:[],impacts:[]}:this.localProjectiles?.at(frame.clock,frame.order??Infinity)||{tracks:[],impacts:[]},projectiles=nativeStrict?[]:[...(shared.HALO_REPLAY?.projectiles||[]),...local.tracks];
  const detonations=[...(o.detonations||[]),...local.impacts],pod=this.missilePodEffects?.profile;
  // The world camera orients velocity-aligned particles (opt-in nativeParticleSpawn).
  const explosionState=this.explosions.update(detonations.filter(e=>!pod||e.kind!==pod.projectile&&e.projectileTagIndex!==pod.projectileTag),frame.clock,frame.order??Infinity,60,worldCamera);
  const missilePodState=this.missilePodEffects?.update(detonations,nativeStrict?[]:shared.HALO_REPLAY?.shots||frame.shots,nativeStrict?[]:this.localProjectiles?.shots,shared.HALO_REPLAY,frame.clock,frame.order??Infinity)||{};
  const detonationState=this.projectileDetonations?.update(nativeStrict?[]:shared.HALO_REPLAY?.events,frame.clock,frame.order??Infinity,local.impacts)||{};
  if(this.flights&&globalThis.window?.HaloPrototype?.nativeParticleSpawn===true)this.flights.camera=worldCamera;
  const flightState=this.flights?.updateTracks(projectiles,frame.clock,frame.order??Infinity)||{};
  // `camera` is the native camera descriptor; the volumes need the eye position.
  const lightVolumeState=this.lightVolumes.update(projectiles,frame.clock,frame.order??Infinity,worldCamera);
  const heldGrenades=this.updateHeld(nativeStrict?{...frame,throwReleases:[]}:frame,handRigs);
  const firstPersonLifetime=frame.firstPersonLifetime??null;
  const nativeShotState=nativeStrict?(this.nativeShots?.clear(),{nativeShotContrails:0,nativeRecordedContrails:0,approximateNativeShotOrigins:0}):this.nativeShots?.update(this.shotInputs??shared.HALO_REPLAY?.shots??frame.shots,frame.clock,frame.order??Infinity,camera,projectiles,this.projectileTags,firstPersonLifetime,frame.firstPersonMuzzle)||{};
  const active=new Set(),fallback=[];let textured=0,texturedProjectiles=0;
  const reconstructed=local.tracks.length?shared.HaloProjectiles.sample({projectiles:local.tracks,rate:{value:60}},frame.clock,frame.order??Infinity):[];
  const attached=this.attachmentResolver&&!nativeStrict?shared.HaloProjectiles.sample({projectiles,rate:{value:60}},frame.clock,frame.order??Infinity,true,60,this.attachmentResolver).filter(s=>s.status==='attached-relative'):[];
  for(const state of [...(o.theaterProjectiles||o.projectiles||[]),...reconstructed,...attached]) {
   const kind=this.grenadeTags?.[state.track.tagIndex]||this.projectileTags?.[state.track.tagIndex],template=this.grenadeModels?.[kind];
   if(!template)continue;
   const key=state.track.datum+':'+state.track.start.join(':');active.add(key);
   let instance=this.grenadeInstances.get(key);
   if(!instance){instance=this.cloneProjectile(template);this.grenadeInstances.set(key,instance);this.grenadeGroup.add(instance);}
   instance.position.fromArray(state.position);if(this.grenadeTags?.[state.track.tagIndex])textured++;else texturedProjectiles++;
   if(state.orientation){const {forward,left,up}=state.orientation;instance.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3(...forward),new T.Vector3(...left),new T.Vector3(...up)));}
  }
  for(const [key,instance] of this.grenadeInstances||[])if(!active.has(key)){this.grenadeGroup.remove(instance);this.grenadeInstances.delete(key);}
  // Native visuals (models or light volumes) replace the schematic marker; keep only its trail.
  for(const state of o.projectiles||[])fallback.push(this.grenadeModels?.[this.grenadeTags?.[state.track.tagIndex]||this.projectileTags?.[state.track.tagIndex]]||this.lightVolumes.byTag.has(state.track.tagIndex)?{...state,tracer:true}:state);
  const states=[...fallback,...(o.tracers||[]),...(o.rings||[])];
  if(states.length)this.mesh(shared.HaloProjectiles.mesh(states,camera));
  this.objectives.update(o.objective);
   const groundWeapons=this.groundWeapons.update(o.groundWeapons,worldCamera);
  const vehicles=this.vehicles.update(o.vehicles,{nativeStrict:frame.animationFidelityMode==='native-strict'});
   this.environment.update(o.environment,worldCamera);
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
  for(const [id,entry]of this.vitalSprites)if(!activeVitals.has(id)){this.vitalGroup.remove(entry.sprite);entry.texture.dispose();entry.sprite.material.dispose();this.vitalSprites.delete(id);}
  return {projectiles:o.projectiles?.length||0,texturedGrenades:textured,heldGrenades,texturedProjectiles,attachedProjectiles:attached.length,reconstructedShotInputs:this.reconstructedShotCount||0,recordedShots:this.recordedShotState??null,recorderShots:this.recorderShotState??null,...nativeShotState,...flightState,...lightVolumeState,...explosionState,...missilePodState,...detonationState,groundWeapons,vehicles,tracers:o.tracers?.length||0,blasts:o.blasts?.length||0,blastRings:o.rings?.length||0,objective:!!o.objective,vitals:o.vitals?.length||0,drawables:this.group.children.length+this.vitalGroup.children.length+textured+heldGrenades+texturedProjectiles+groundWeapons.visible+vehicles.visible};
 }
}
