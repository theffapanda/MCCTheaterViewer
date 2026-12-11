import {NativeAttachmentEffectScene,attachmentParticlePlan} from './native-attachment-effects.js';
import {firingParticleView} from './native-firing-scene.js';

// Object-attachment effects ('effe') of player bipeds, from impact-dispatch.json unitAttachments
// (MapEffects.ExportImpactDispatch). Same engine path as weapon attachments (native-attachment-effects.js:
// 0x18034AED8 creates the effect while its primary scale is active and stops it when it is not; a looping
// effect emits until the stop and its particles live out).
// Engine recording, Assembly asq_descent_4127F544 (12-02): masterchief\fx\flaming_ninja (marker flaming_ninja,
// scale 'alive') is attached to every living Spartan. The render model has that marker for one chest
// permutation only (region chest, permutation mp_bungie), and a marker instance belongs to an object only when
// the object wears that permutation, so the flame has a location on those players alone.
// Scales built: 'alive' (the unit's life: creation to death). Any other scale name is reported, not drawn.
const SUPPORTED_SCALES=new Set(['alive']);
export function unitAttachmentTable(dispatch){
 return new Map((dispatch?.unitAttachments||[]).map(u=>[u.path,(u.attachments||[]).filter(a=>a.group==='effe')]));
}
// Marker instances of a render model that exist for an object with these region permutations.
// `selected`: Map region name -> permutation object of source.regions (armor-mesh-selection.js). An instance
// with no region (index < 0 or 255) belongs to every object.
export function modelMarkerInstances(source,name,selected){
 const marker=source?.markers?.find(m=>m.name===name);if(!marker)return [];
 return marker.instances.filter(i=>{
  if(!(i.regionIndex>=0)||i.regionIndex===255)return true;
  const region=source.regions?.[i.regionIndex];if(!region)return false;
  if(!(i.permutationIndex>=0)||i.permutationIndex===255)return true;
  return selected?.get(region.name)===region.permutations[i.permutationIndex];
 }).slice(0,16);
}
export class UnitAttachmentEffectScene extends NativeAttachmentEffectScene{
 sync(source,replay){
  if(source?.dispatch!==this.dispatch){
   this.clear();this.dispatch=null;this.timeline=null;this.timelineKey=null;this.table=null;this.plans=new Map();this.runs=new Map();
   if(source?.dispatch?.unitAttachments?.length)this.useDispatch(source.dispatch,source.textures);
  }
  this.replay=replay;
  if(!this.dispatch){this.state={status:source?.dispatch?'unit-attachment-table-unavailable':source?.state?.status??'unavailable',visible:0,particles:0};return;}
  this.environmentProfile=source.environmentProfile;
  if(!this.table){this.table=unitAttachmentTable(this.dispatch);this.definitions=new Map(this.dispatch.definitions.map(d=>[d.tagIndex,d]));this.particlePlans=new Map();this.recordById=new Map();this.timeline={records:[],rejected:[],unresolved:{}};this.timelineKey={dispatch:this.dispatch};}
 }
 attachments(path){return (this.table?.get(path)||[]).filter(a=>SUPPORTED_SCALES.has(a.primary)&&!a.secondary&&this.definitions.get(a.tagIndex)?.nativeParticles?.length);}
 *preparationEntries(){
  for(const [path,list]of this.table||[])for(const a of this.attachments(path)){
   const definition=this.definitions.get(a.tagIndex);
   for(const instance of [0,1]){const id='prepare:unit:'+a.tagIndex+':'+a.index+':'+instance,record={id,key:[0,0],stop:120,rngKey:id,scaleA:1,scaleB:0};
    yield [record,attachmentParticlePlan(definition,record)];}
  }
 }
 lensSubmissions(){return [];}
 resolveLayer(record,definition,layerIndex,e,context){
  const index=e.attachmentLayerIndex??layerIndex;
  if(e.coordinateSystem!==1)return {restricted:true,reason:e.coordinateSystem===0?'world-particle-birth-marker-history':'parent-particle-coordinate-system'};
  const [cameraMode=0,environment=0]=definition.layerRestrictions?.[index]??[];
  if(environment!==0&&!(environment===1&&this.environmentProfile?.complete&&this.environmentProfile.allAir))return {restricted:true,reason:'attachment-layer-environment'};
  const firstOwner=record.trackId===context.firstPersonTrackId,view=firingParticleView(cameraMode,firstOwner,e.systemFlags,context.zoomLevel??-1);
  if(!view.allowed)return {restricted:true,reason:view.reason};
  // The first-person view of a unit has no body model for the marker.
  if(view.firstPerson)return {restricted:true,reason:'unit-attachment-first-person-body'};
  let markerName=definition.layerLocations?.[index];
  if(markerName==='replace')markerName=record.marker;
  if(!markerName)return {unsupportedLocation:true,reason:'attachment-effect-marker-name'};
  const matrix=context.unitMarkerInstances?.(record.trackId,markerName)?.[record.instance];
  // No marker instance for this object's permutations: the effect has no location.
  if(!matrix)return {restricted:true,reason:'unit-marker-not-on-this-object'};
  return {matrix,firstPerson:false,lighting:null,reason:null};
 }
 // context.units: [{trackId, lifetime, path, start, stop}] (stop = death tick, null while alive);
 // context.mainHiddenTrackId: with host tiles the caller passes firstPersonTrackId null (every wearer gets its effect, the
 // other players' tiles see it) and names here the unit whose body the main view hides;
 // context.unitMarkerInstances(trackId, name) -> world matrices; context.unitMarkerCount(trackId, name).
 frameRecords(clock,context,unresolved){
  const tick=Math.floor(clock),records=[];
  for(const unit of context.units||[]){
   const all=this.table.get(unit.path);if(!all?.length)continue;
   for(const a of all)if(!SUPPORTED_SCALES.has(a.primary)||a.secondary)unresolved.add('unit-attachment-scale:'+a.primary+(a.secondary?'/'+a.secondary:''));
   if(!Number.isFinite(unit.start)||tick<unit.start)continue;
   // Stopped runs keep their record while their particles can still be alive.
   if(unit.stop!==null&&tick-unit.stop>300)continue;
   for(const a of this.attachments(unit.path)){
    const effect=this.definitions.get(a.tagIndex),names=new Set((effect.layerLocations||[]).map(n=>n==='replace'?a.marker:n).filter(Boolean));
    let instances=0;for(const name of names)instances=Math.max(instances,context.unitMarkerCount?.(unit.trackId,name)??0);
    for(let instance=0;instance<instances;instance++){
     const base=`unit:${unit.trackId}:${unit.lifetime}:${a.tagIndex}:${a.index}:${unit.start}:${instance}`;
     records.push({id:'attachment:'+base,key:[unit.start,0],stop:unit.stop,rngKey:base,effectTag:{id:a.tagIndex},trackId:unit.trackId,attachmentIndex:a.index,marker:a.marker,instance,scaleA:1,scaleB:0,approximate:true,
      // Host tiles (multi-view): the effect belongs to this unit's body, so a view that hides the body (the unit's own
      // first-person tile, or the main first-person view of that unit) hides it too (native-view-objects.js header word 79).
      hideWithActor:unit.trackId,hideInMain:context.mainHiddenTrackId!=null&&unit.trackId===context.mainHiddenTrackId});
    }
   }
  }
  return records.sort((x,y)=>x.key[0]-y.key[0]||(x.id<y.id?-1:x.id>y.id?1:0));
 }
 update(clock,order=Infinity,context={}){
  const t0=performance.now();const state=super.update(clock,order,context);const ms=performance.now()-t0,tm=this.timing??={n:0,ms:0,max:0};tm.n++;tm.ms+=ms;if(ms>tm.max)tm.max=ms;
  if(state?.source)this.state={...state,source:'unit object attachments (0x18034AED8) + impact-dispatch unitAttachments',attachment:'body-marker-instances-by-permutation',timing:{...this.timing}};
  return this.state;
 }
}
