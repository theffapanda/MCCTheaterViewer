import * as T from './three.module.js';
import {NativeImpactScene} from './native-impact-scene.js';
import {firingEffectTimeline} from './native-firing-effects.js';
import {equipmentParticleInputs} from './equipment-particles.js';
import {ParticleBirthFrames} from './particle-birth-frames.js';
import {ParticleDebris,debrisLayer} from './particle-debris.js';

const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1];
// Retail halo3.dll 0x222694 builds particle render passes. 0x22278A..27B2
// reads system+0x1E: independent(0) clears first-person locations; first(1)
// requires the local-user mask at system+0x54; third(2) requires its inverse;
// both(3) accepts either. 0x2227C8..27D9 applies RenderWhenZoomed (bit8).
// The viewer substitutes its presented first-person owner for the native mask;
// that ownership and the effect attachment predicate remain reconstructed.
export function firingParticleView(cameraMode,firstPersonOwner,systemFlags,zoomLevel=-1){
 if(![0,1,2,3].includes(cameraMode))return {allowed:false,reason:'particle-camera-mode'};
 if(cameraMode===1&&!firstPersonOwner||cameraMode===2&&firstPersonOwner)return {allowed:false};
 if(firstPersonOwner&&zoomLevel!==-1&&!(systemFlags&256))return {allowed:false};
 return {allowed:true,firstPerson:cameraMode!==0&&firstPersonOwner};
}

// Uses the impact loader's tag-direct dispatch and textures. Owns only live
// firing instances/model geometries; the shared loader owns its texture set.
// Stateful fire acceptance/continuation is not carried in queue event14, so
// these are explicitly approximate single-entry firing routes, never parity.
export class NativeFiringScene extends NativeImpactScene{
 // Detonation screen effects are collected once, by the base impact pass.
 screenEffectDetonations=false;
 // Firing effects attach to the weapon or its parent (0x364D98); an attached sefc datum
 // follows the part location marker in game state (0x1801C6248), i.e. the third-person
 // weapon, and 0x18028CDC0 resolves a weapon to its holder (parent_object_index).
 screenEffectPlacement(record,part,context={}){
  if(record.trackId===null)return {unsupported:'firing-owner-lifetime'};
  if(record.attach.markerIndex!==null&&!Number.isInteger(record.markerCounter))return {unsupported:'staggered-marker-index-barrel-state'};
  if(!part.location)return {unsupported:'firing-effect-marker-name'};
  const identity={weaponTagIndex:record.weaponTagIndex,weaponSlot:record.weaponSlot,creationKey:record.key};
  let matrix=this.markerMatrix(record,part.location,'third',context,identity),approximate=null;
  // The followed first-person owner has no presented third-person gun. Its presented
  // first-person gun marker stands in for the game-state marker and is flagged.
  if(!matrix&&record.trackId===context.firstPersonTrackId){matrix=this.markerMatrix(record,part.location,'first',context,identity);approximate='first-person-marker-substitute';}
  if(!matrix)return {unsupported:'firing-screen-effect-third-person-marker-unavailable'};
  return {position:new T.Vector3(...(part.localPosition||[0,0,0])).applyMatrix4(matrix).toArray(),attached:true,ownerTrackId:record.trackId,approximate};
 }
 // Barrel flag StaggerFireAcrossMultipleMarkers: the effect is created at marker index = barrel state +0x1DE
 // (0x1803676A1 -> 0x18014D31C) and its location takes instance (index % count) of the same-named markers
 // (0x18014F921 / 0x18014F9EE; at most 16 gathered). Without a simulated counter there is no index.
 // A gun mounted on a vehicle has no weapon model of its own: its markers are the vehicle's (context.vehicleGunMarkers).
 vehicleMarkers(record,name,clock,context){
  const all=record.vehicleDatum&&context.vehicleGunMarkers?.(record.vehicleDatum,record.weaponTagIndex,name,clock)||[];
  if(!all.length||record.attach.markerIndex===null)return all;
  return Number.isInteger(record.markerCounter)?[all[record.markerCounter%all.length]]:[];
 }
 markerMatrix(record,name,mode,context,identity){
  if(record.vehicleDatum)return this.vehicleMarkers(record,name,this.presentedClock,context)[0]??null;
  if(record.attach.markerIndex===null)return context.markerWorld?.(record.trackId,name,mode,context.markerFrame,identity)??null;
  if(!Number.isInteger(record.markerCounter))return null;
  const all=context.markerInstances?.(record.trackId,name,mode,context.markerFrame,identity)||[];
  return all.length?all[record.markerCounter%all.length]:null;
 }
 // Without a marker index the effect has one location per same-named marker of the gun (0x18014F620, at most 16) and every layer at that
 // location is created at each of them: the assault rifle's muzzle brake vents, the sniper's and spiker's brakes.
 markerMatrices(record,name,mode,context,identity){
  if(record.vehicleDatum)return this.vehicleMarkers(record,name,this.presentedClock,context);
  if(record.attach.markerIndex===null&&context.markerInstances){const all=context.markerInstances(record.trackId,name,mode,context.markerFrame,identity);if(all?.length)return all;}
  const one=this.markerMatrix(record,name,mode,context,identity);return one?[one]:[];
 }
 // Marker counts are known once a gun has been presented; the end age of its records then covers every copy.
 batchedLayer(e){return debrisLayer(e);}
 buildTimeline(events){
  const key=this.timelineKey;super.buildTimeline(events);if(this.timelineKey===key||!this.timeline)return;
  this.birthFrames??=new ParticleBirthFrames();this.birthFrames.records.clear();this.birthMatrices=new Map();
  this.debris??=new ParticleDebris({group:this.group,textures:()=>this.textures,geometry:e=>this.particleGeometry(e)});
  const entries=[];
  for(const record of this.timeline.records){if(!this.recordSupported(record))continue;const plan=this.particlePlans.get(record.id);
   for(const [layerIndex,layer]of plan?.layers.entries()??[])if(debrisLayer(layer))entries.push({record,layerIndex,layer,seed:this.layerLife(plan,record,layerIndex,layer).seed,definition:this.definitions.get(record.effectTag.id)});}
  this.debris.setEntries(entries);
 }
 // Where the particles of a world-space layer are born (particle-birth-frames.js): the presented markers while it emits, kept for
 // later pictures. Returns the number of marker copies and frame(age, copy) -> marker matrix elements | null.
 birthPlace(record,layerIndex,e,mode,name,identity,clock,context){
  // The film gives a vehicle's pose at any tick, so its particles need no kept or learned frames.
  if(record.vehicleDatum){const at=age=>this.vehicleMarkers(record,name,record.key[0]+Math.max(0,age)*60,context);
   return {copies:at((clock-record.key[0])/60).length||at(0).length,frame:(age,copy)=>at(age)[copy]?.elements??null};}
  const frames=this.birthFrames,key=record.id+'|'+layerIndex+'|'+mode,age=(clock-record.key[0])/60,offsetId=copy=>record.weaponTagIndex+'|'+name+'|'+mode+'|'+copy;
  const present=()=>this.markerMatrices(record,name,mode,context,identity);
  if(ParticleBirthFrames.emits(e,age)){const matrices=present();
   if(matrices.length){frames.capture(key,age,matrices);if(!frames.offsets.has(offsetId(0))){const owner=context.ownerFrame?.(record.trackId,clock);matrices.forEach((m,copy)=>frames.learn(offsetId(copy),owner,m));}}}
  if(!frames.count(key)&&!frames.offsets.has(offsetId(0))){const matrices=present();if(matrices.length){const owner=context.ownerFrame?.(record.trackId,clock);matrices.forEach((m,copy)=>frames.learn(offsetId(copy),owner,m));}}
  let copies=frames.count(key);if(!copies){while(frames.offsets.has(offsetId(copies)))copies++;}
  return {copies,frame:(bornAge,copy)=>frames.at(key,bornAge,copy,()=>frames.place(offsetId(copy),context.ownerFrame?.(record.trackId,record.key[0]+bornAge*60)))};
 }
 layerCopies(record,layerIndex){return this.markerCopies?.get(record.effectTag.id+'|'+layerIndex)??1;}
 sync(source,events,tracks,recorderShots=null){
  if(this.tracks!==tracks){this.tracks=tracks;this.timelineKey=null;}
  if(this.recorderShots!==recorderShots){this.recorderShots=recorderShots;this.timelineKey=null;}
  if(source?.dispatch!==this.dispatch){
   this.clear();this.dispatch=null;this.timeline=null;this.timelineKey=null;
   if(source?.dispatch)this.useDispatch(source.dispatch,source.textures);
  }
  if(!this.dispatch){this.state={status:source?.state?.status??'unavailable',visible:0,particles:0,coveredShots:[]};return;}
  this.environmentProfile=source.environmentProfile;this.buildTimeline(events);
 }
 createTimeline(events){
  const timeline=firingEffectTimeline(events||[],this.dispatch,this.recorderShots),byDatum=new Map();
  for(const track of this.tracks||[]){let list=byDatum.get(track.datum);if(!list)byDatum.set(track.datum,list=[]);list.push(track);}
  timeline.records=timeline.records.map(record=>{
   const candidates=(byDatum.get(record.sourceObjectId)||[]).filter(t=>cmp(t.start,record.key)<=0&&(!t.end||cmp(record.key,t.end)<0));
   const track=candidates.length===1?candidates[0]:null;
   if(!track)timeline.unresolved['firing-owner-lifetime']=(timeline.unresolved['firing-owner-lifetime']||0)+1;
   // A recorded shot of a mounted gun (Gauss, Scorpion, Wraith, rocket Warthog): the vehicle its shooter sits in.
   const vehicleDatum=record.vehicleDatum??this.seatedVehicle(track,record);
   return {...record,...(vehicleDatum?{vehicleDatum}:{}),trackId:track?.id??null,lifetime:track?.lifetime??null,approximate:true};
  });
  return timeline;
 }
 recordSupported(record){return record.trackId!==null;}
 // The vehicle whose gun fired a record: its shooter sits in it and carries no such weapon.
 seatedVehicle(track,record){
  let seat=null,row=null;for(const r of track?.attachments||[]){if(cmp(r.key,record.key)>0)break;seat=r.unitParent;}
  if(!seat?.present)return null;
  for(const r of track.inventory||[]){if(cmp(r.key,record.key)>0)break;row=r;}
  if(Object.values(row?.weapons||{}).some(w=>w?.tagIndex===record.weaponTagIndex))return null;
  return typeof seat.datum==='number'?(seat.datum>>>0).toString(16).padStart(8,'0'):seat.datum;
 }
 resolveLayer(record,definition,layerIndex,e,context){
  if(record.attach.markerIndex!==null&&!Number.isInteger(record.markerCounter))return {restricted:true,reason:'staggered-marker-index-barrel-state'};
  if(e.coordinateSystem!==1&&e.coordinateSystem!==0)return {restricted:true,reason:'parent-particle-coordinate-system'};
  if(equipmentParticleInputs(e).some(slot=>slot===13||slot===14))return {restricted:true,reason:'firing-layer-needs-barrel-scale-inputs'};
  const [cameraMode=0,environment=0]=definition.layerRestrictions?.[layerIndex]??[];
  if(environment!==0&&!(environment===1&&this.environmentProfile?.complete&&this.environmentProfile.allAir))return {restricted:true,reason:'firing-layer-environment'};
  const firstOwner=record.trackId===context.firstPersonTrackId,view=firingParticleView(cameraMode,firstOwner,e.systemFlags,context.zoomLevel??-1);
  if(!view.allowed)return {restricted:true,reason:view.reason};
  const markerName=definition.layerLocations[layerIndex];
  if(!markerName)return {unsupportedLocation:true,reason:'firing-effect-marker-name'};
  const identity={weaponTagIndex:record.weaponTagIndex,weaponSlot:record.weaponSlot,creationKey:record.key},mode=view.firstPerson?'first':'third';
  let matrices,birthFrame=null;
  if(e.coordinateSystem===0){
   const place=this.birthPlace(record,layerIndex,e,mode,markerName,identity,this.presentedClock,context);matrices=[];
   // One frame per copy for the tint and sort origin; each particle takes its own birth's.
   for(let copy=0;copy<place.copies;copy++){const at=place.frame(e.delay,copy);if(at)matrices.push(new T.Matrix4().fromArray(at));}
   const basis=new T.Matrix4().fromArray(e.basis),cache=new Map();
   birthFrame=(born,copy)=>{const id=copy+':'+born;let m=cache.get(id);if(m===undefined){const at=place.frame(e.delay+born,copy);cache.set(id,m=at?new T.Matrix4().fromArray(at).multiply(basis):null);}return m;};
  }else matrices=this.markerMatrices(record,markerName,mode,context,identity);
  if(!matrices.length)return {unsupportedLocation:true,reason:'firing-marker-or-held-weapon-unavailable'};
  if(matrices.length>1){const id=record.effectTag.id+'|'+layerIndex,known=this.markerCopies??=new Map();
   if((known.get(id)??1)<matrices.length){known.set(id,matrices.length);this.copyRevision=(this.copyRevision??0)+1;}}
  // Effect lightprobe (tag_test 0x140458916..AF7): an effect attached to an object
  // copies that object's render lighting (0x1408D32A0(object,1000.0)) unless effect
  // flag bit 7 "force use own lightprobe" is set. Firing effects attach to the
  // weapon (0x364D98), so its presented object lighting is the native source.
  const lighting=(e.shaderOptions?.[3]||0)>0&&Number.isInteger(e.effectFlags)&&!(e.effectFlags&0x80)?context.parentLighting?.(record.trackId,record.weaponTagIndex,record.weaponSlot)??null:null;
  return {matrix:matrices[0],matrices,birthFrame,firstPerson:view.firstPerson,lighting,reason:firstOwner&&!Number.isInteger(context.zoomLevel)?'firing-zoom-state-unavailable':null};
 }
 recordVisible(record){this.coveredShots.push({trackId:record.trackId,key:record.key,sourceBit:record.sourceBit});}
 // A flash is new (age 0) in the picture that first shows its shot, unlike the bullet, which is one step out (MCC, assault rifle 7349-7354).
 update(clock,order=Infinity,context={}){
  this.coveredShots=[];this.presentedClock=clock;const state=super.update(clock,order,context);
  const debris=this.debris&&this.timeline&&state.status==='ready'?this.debris.update(clock,order,{segment:context.particleSegment??null,place:entry=>this.placeDebris(entry,clock,context)}):null;
  return this.state={...state,coveredShots:this.coveredShots,casings:debris,rebuiltBirthFrames:this.birthFrames?.rebuilt??0,effectScales:'dependent-layers-skipped-when-barrel-state-missing',
   attachment:'presented-weapon-marker+held-tag-and-slot',cameraGate:'halo3.dll+22278A',
   firstPersonPass:'shared-viewer-projection',parity:false};
 }
 placeDebris(entry,clock,context){
  const {record,definition,layerIndex,layer:e}=entry;
  if(record.attach.markerIndex!==null&&!Number.isInteger(record.markerCounter))return null;
  const [cameraMode=0,environment=0]=definition?.layerRestrictions?.[layerIndex]??[],name=definition?.layerLocations[layerIndex];
  if(!name||environment!==0&&!(environment===1&&this.environmentProfile?.complete&&this.environmentProfile.allAir))return null;
  // "Render when zoomed" (system flag 8) is set on the casings; firingParticleView holds the rule for those without it.
  const view=firingParticleView(cameraMode,record.trackId===context.firstPersonTrackId,e.systemFlags,context.zoomLevel??-1);if(!view.allowed)return null;
  const place=this.birthPlace(record,layerIndex,e,view.firstPerson?'first':'third',name,{weaponTagIndex:record.weaponTagIndex,weaponSlot:record.weaponSlot,creationKey:record.key},clock,context);
  return {firstPerson:view.firstPerson,copies:place.copies,frames:place.frame};
 }
 clear(){this.debris?.clear();this.debris=null;this.birthFrames?.clear();return super.clear();}
 hide(){this.coveredShots=[];this.debris?.hide();return {...super.hide(),coveredShots:[]};}
}
