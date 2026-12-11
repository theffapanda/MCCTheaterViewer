import * as T from './three.module.js';
import {NativeImpactScene} from './native-impact-scene.js';
import {firingEffectTimeline} from './native-firing-effects.js';
import {equipmentParticleInputs} from './equipment-particles.js';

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
 markerMatrix(record,name,mode,context,identity){
  if(record.attach.markerIndex===null)return context.markerWorld?.(record.trackId,name,mode,context.markerFrame,identity)??null;
  if(!Number.isInteger(record.markerCounter))return null;
  const all=context.markerInstances?.(record.trackId,name,mode,context.markerFrame,identity)||[];
  return all.length?all[record.markerCounter%all.length]:null;
 }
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
   return {...record,trackId:track?.id??null,lifetime:track?.lifetime??null,approximate:true};
  });
  return timeline;
 }
 recordSupported(record){return record.trackId!==null;}
 resolveLayer(record,definition,layerIndex,e,context){
  if(record.attach.markerIndex!==null&&!Number.isInteger(record.markerCounter))return {restricted:true,reason:'staggered-marker-index-barrel-state'};
  if(e.coordinateSystem!==1)return {restricted:true,reason:e.coordinateSystem===0?'world-particle-birth-marker-history':'parent-particle-coordinate-system'};
  if(equipmentParticleInputs(e).some(slot=>slot===13||slot===14))return {restricted:true,reason:'firing-layer-needs-barrel-scale-inputs'};
  const [cameraMode=0,environment=0]=definition.layerRestrictions?.[layerIndex]??[];
  if(environment!==0&&!(environment===1&&this.environmentProfile?.complete&&this.environmentProfile.allAir))return {restricted:true,reason:'firing-layer-environment'};
  const firstOwner=record.trackId===context.firstPersonTrackId,view=firingParticleView(cameraMode,firstOwner,e.systemFlags,context.zoomLevel??-1);
  if(!view.allowed)return {restricted:true,reason:view.reason};
  const markerName=definition.layerLocations[layerIndex];
  if(!markerName)return {unsupportedLocation:true,reason:'firing-effect-marker-name'};
  const matrix=this.markerMatrix(record,markerName,view.firstPerson?'first':'third',context,{weaponTagIndex:record.weaponTagIndex,weaponSlot:record.weaponSlot,creationKey:record.key});
  if(!matrix)return {unsupportedLocation:true,reason:'firing-marker-or-held-weapon-unavailable'};
  // Effect lightprobe (tag_test 0x140458916..AF7): an effect attached to an object
  // copies that object's render lighting (0x1408D32A0(object,1000.0)) unless effect
  // flag bit 7 "force use own lightprobe" is set. Firing effects attach to the
  // weapon (0x364D98), so its presented object lighting is the native source.
  const lighting=Number.isInteger(e.effectFlags)&&!(e.effectFlags&0x80)?context.parentLighting?.(record.trackId,record.weaponTagIndex,record.weaponSlot)??null:null;
  return {matrix,firstPerson:view.firstPerson,lighting,reason:firstOwner&&!Number.isInteger(context.zoomLevel)?'firing-zoom-state-unavailable':null};
 }
 recordVisible(record){this.coveredShots.push({trackId:record.trackId,key:record.key,sourceBit:record.sourceBit});}
 update(clock,order=Infinity,context={}){
  this.coveredShots=[];const state=super.update(clock,order,context);
  return this.state={...state,coveredShots:this.coveredShots,effectScales:'dependent-layers-skipped-when-barrel-state-missing',
   attachment:'presented-weapon-marker+held-tag-and-slot',cameraGate:'halo3.dll+22278A',
   firstPersonPass:'shared-viewer-projection',parity:false};
 }
 hide(){this.coveredShots=[];return {...super.hide(),coveredShots:[]};}
}
