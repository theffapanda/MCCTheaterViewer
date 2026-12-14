import {NativeImpactScene} from './native-impact-scene.js';
import {firingParticleView} from './native-firing-scene.js';
import {effectEventSchedule} from './native-impact-effects.js';
import {timedParticleLayer} from './particle-resource-identity.js';
import {equipmentParticleInputs} from './equipment-particles.js';
import {weaponLightingImports} from './shared-firing-inputs.js';
import {evaluateObjectFunction} from './native-object-functions.js';

// Object-attachment effects ('effe') of presented weapons, from impact-dispatch.json
// weaponAttachments and definitions (MapEffects.ExportImpactDispatch): the energy sword's blade_on
// and blade_activate, and the same path for every weapon. halo3.dll b209d845:
//  * Lifecycle. 0x18034AD18 records an 'effe' attachment without a datum; 0x18034AED8 (with the
//    object and in every object update, 0x180347DFC) creates it (0x18014D0B8) while its primary
//    scale is active (0x1803463B0: string id 0 always, else the function's active result,
//    0x180346118) and stops it (0x18014E568, not immediately) when it is not. A later activation
//    creates a new effect.
//  * Scales. 0x18014D0B8 creates it attached with descriptor flags 0x7: effect flag bit 0
//    (0x18014CA21) and the scale names at effect +0x18/+0x1C. Each tick 0x180153344 evaluates them
//    into scale A/B (+0x4C/+0x50, particle states 13/14); without a secondary, scale B keeps the
//    zeroed datum's 0.
//  * Looping. With flag bit 0, 0x180153110 restarts a parallel effect's events once all have
//    finished (0x180152EC8), keeping its particle systems (event bit 2 -> 0x180152A2C). tool.exe
//    stores a tag's zero event duration as one tick (cache effect flag 0x400), so such an event
//    emits continuously and its system age (0x18014F500: elapsed / duration) restarts at 0 each tick.
//  * Stop. 0x18014E568 sets effect flag 0x20: the systems stop emitting (0x18014F500 returns 1,
//    0x180222A84 clears system flag 0x10) and the particles already born live out.
//  * Systems. 0x180150118 creates first-person-only systems for effects with flag bit 7, which
//    0x18014C937 sets for an effect on a weapon. 0x180222434 never creates a system flagged
//    "disabled for debugging" (+0x22 bit 5); 0x180222874 never draws "don't render system" (bit 7).
//    The view gate is 0x22278A (firingParticleView).
//  * Locations. Effect locations name weapon markers ('replace' 0x1F6 = the attachment marker,
//    0x18014F842); every marker instance is its own particle location (0x180154C18), so the sword's
//    two-instance fx_bladeline / fx_bladecurve_front markers carry one set per blade prong.
const DISABLED_FOR_DEBUGGING=1<<5,DONT_RENDER=1<<7;
const clamp01=x=>x>0?(x<1?x:1):0;
const curve=(data,x)=>globalThis.HaloNativeFunctions.evaluateTagProperty({Function:{Data:data}},[x]);
export function weaponAttachmentTable(dispatch){
 return new Map((dispatch?.weaponAttachments||[]).map(w=>[w.weaponTagIndex,w.attachments||[]]));
}
// 0x1803463B0 for an attachment scale name: {value, active}. '' is string id 0 (active, 1).
export function attachmentScale(definition,name,{imports,gameSeconds,periodicTable}={}){
 if(!name||name==='one')return {value:1,active:true};
 if(name==='zero')return {value:0,active:false};
 if(imports?.has(name)){const value=clamp01(imports.get(name));return {value,active:value>0};}
 return evaluateObjectFunction(definition?.Functions,name,{imports:imports??new Map(),gameSeconds,periodicTable,curve});
}
// The run of ticks whose scale is active that is live at `tick`, or the latest one that stopped
// within `lookback` ticks before it: {start, stop | null}. The attachment update runs in every
// object update, so an effect is created in the first active tick and stopped in the first
// inactive one. Ticks before `since` (the weapon not yet held in this hand) are inactive.
export function attachmentRun(activeAt,tick,{since=-Infinity,lookback=0}={}){
 tick=Math.floor(tick);if(tick<since)return null;
 let t=tick,stop=null;
 if(!activeAt(t)){
  let k=0;while(t>since&&k<lookback&&!activeAt(t-1)){t--;k++;}
  if(t<=since||k>=lookback)return null;
  stop=t;t--;
 }
 while(t>since&&activeAt(t-1))t--;
 return {start:t,stop};
}
// Timed particle layers of one effect run. A parallel event whose window covers the whole loop
// emits from creation until the stop; any other event emits in its first window only (a run
// outlasting the loop is reported). Emission ends at the stop; particles live out.
export function attachmentParticlePlan(definition,record){
 const schedule=effectEventSchedule(definition,record.rngKey),unresolved=new Set(),layers=[];
 const parallel=!!(definition.flags&2),cycle=schedule?.seconds??0;
 const stopAge=record.stop===null?null:(record.stop-record.key[0])/60;
 for(const [layerIndex,layer]of (definition.nativeParticles||[]).entries()){
  if(layer.systemFlags&(DISABLED_FOR_DEBUGGING|DONT_RENDER))continue;
  if(layer.effectTag!==definition.tagIndex){unresolved.add('nested-effect-creation-timing-and-scales');continue;}
  const event=schedule?.events[layer.eventIndex];if(!event){unresolved.add('particle-event-index');continue;}
  // An effect with one event loops the same way without the parallel flag (12-02: masterchief\fx\flaming_ninja, flags 0x400,
  // burns continuously in the engine recording): its only event is the whole loop.
  const continuous=(parallel||schedule.events.length===1)&&event.start===0&&event.duration>=cycle-1e-9;
  const inputs=equipmentParticleInputs(layer);
  // A continuous event restarts every cycle: its system age is 0 (elapsed / duration after restart); the layer carries
  // that as loopingSystemAge (equipment-particles.js keeps one incremental birth history for the run).
  if(!continuous&&record.stop===null)unresolved.add('looping-event-cycle-restart-after-'+cycle.toFixed(3)+'s');
  let instance;
  if(continuous){
   instance=Object.assign(timedParticleLayer(layer,0,event.duration,event.duration),{timed:false,loopingSystemAge:true});
   if(record.stop!==null)instance.emissionEnd=Math.max(0,stopAge);
  }else{
   if(stopAge!==null&&stopAge<=event.start)continue;
   instance=timedParticleLayer(layer,event.start,event.duration,event.duration);
   if(stopAge!==null&&stopAge<event.start+event.duration)instance.emissionEnd=stopAge-event.start;
  }
  instance.effectInputs={scaleA:record.scaleA,scaleB:record.scaleB};
  instance.attachmentLayerIndex=layerIndex;
  // The blade's emission rates read game time (state 12), which the shared evaluator holds at 0.
  // H3EK function_fx evaluate() saturates every input, so the uploaded value is in [0,1]; its
  // CPU fill is not traced.
  if(inputs.includes(12))unresolved.add('particle-game-time-state-12-untraced (evaluator holds 0)');
  layers.push(instance);
 }
 return {layers,schedule,unresolved:[...unresolved],retirement:'emission-until-attachment-stop-and-particle-lifespan'};
}
// Layer index into the definition's nativeParticles of a plan layer (plans skip unbuilt systems).
const sourceIndex=e=>e.attachmentLayerIndex;
export class NativeAttachmentEffectScene extends NativeImpactScene{
 // Effect screen effects are not built for attachments.
 screenEffectDetonations=false;
 sync(source,replay){
  if(source?.dispatch!==this.dispatch){
   this.clear();this.dispatch=null;this.timeline=null;this.timelineKey=null;this.table=null;this.plans=new Map();this.runs=new Map();
   if(source?.dispatch?.weaponAttachments)this.useDispatch(source.dispatch,source.textures);
  }
  this.replay=replay;
  if(!this.dispatch){this.state={status:source?.dispatch?'weapon-attachment-table-unavailable':source?.state?.status??'unavailable',visible:0,particles:0};return;}
  this.environmentProfile=source.environmentProfile;
  if(!this.table){this.table=weaponAttachmentTable(this.dispatch);this.definitions=new Map(this.dispatch.definitions.map(d=>[d.tagIndex,d]));this.particlePlans=new Map();this.recordById=new Map();this.timeline={records:[],rejected:[],unresolved:{}};this.timelineKey={dispatch:this.dispatch};}
 }
 // Weapons the film carries: their attachment effects reserve particle pools before playback.
 *preparationEntries(){
  const tags=new Set();for(const t of this.replay?.tracks||[])for(const row of t.inventory||[])for(const w of Object.values(row.weapons||{}))if(Number.isInteger(w?.tagIndex))tags.add(w.tagIndex);
  for(const tag of tags)for(const a of this.table?.get(tag)||[]){
   const definition=a.group==='effe'?this.definitions.get(a.tagIndex):null;if(!definition)continue;
   for(const instance of [0,1]){const record={id:'prepare:'+tag+':'+a.index+':'+instance,key:[0,0],stop:120,rngKey:'prepare:'+tag+':'+a.index+':'+instance,scaleA:1,scaleB:0};
    yield [record,attachmentParticlePlan(definition,record)];}
  }
 }
 recordSupported(){return true;}
 areaScreenEffects(){return {datums:[],unsupported:[]};}
 resolveLayer(record,definition,layerIndex,e,context){
  const index=sourceIndex(e)??layerIndex;
  if(e.coordinateSystem!==1)return {restricted:true,reason:e.coordinateSystem===0?'world-particle-birth-marker-history':'parent-particle-coordinate-system'};
  const [cameraMode=0,environment=0]=definition.layerRestrictions?.[index]??[];
  if(environment!==0&&!(environment===1&&this.environmentProfile?.complete&&this.environmentProfile.allAir))return {restricted:true,reason:'attachment-layer-environment'};
  const firstOwner=record.trackId===context.firstPersonTrackId,view=firingParticleView(cameraMode,firstOwner,e.systemFlags,context.zoomLevel??-1);
  if(!view.allowed)return {restricted:true,reason:view.reason};
  let markerName=definition.layerLocations?.[index];
  if(markerName==='replace')markerName=record.marker;
  if(!markerName)return {unsupportedLocation:true,reason:'attachment-effect-marker-name'};
  const identity={weaponTagIndex:record.weaponTagIndex,weaponSlot:record.weaponSlot};
  const matrix=context.markerInstances?.(record.trackId,markerName,view.firstPerson?'first':'third',identity)?.[record.instance];
  // A marker with fewer instances has no location for this one.
  if(!matrix)return record.instance>0?{restricted:true}:{unsupportedLocation:true,reason:'attachment-marker-or-weapon-unavailable'};
  // Effect lightprobe: an attached effect copies its object's lighting unless effect flag bit 7.
  const lighting=(e.shaderOptions?.[3]||0)>0&&Number.isInteger(e.effectFlags)&&!(e.effectFlags&0x80)?context.parentLighting?.(record.trackId,record.weaponTagIndex,record.weaponSlot)??null:null;
  return {matrix,firstPerson:view.firstPerson,lighting,reason:firstOwner&&!Number.isInteger(context.zoomLevel)?'attachment-zoom-state-unavailable':null};
 }
 // context: weapons (WeaponMarkerWorld.published()), markerInstances(trackId, marker, mode, identity),
 // weaponInputs (frame.weaponLightingInputs), powerHistory (frame.weaponPowerHistory),
 // weaponDefinitions (query objectsById), firstPersonTrackId, zoomLevel, parentLighting, periodicTable.
 frameRecords(clock,context,unresolved){
  const tick=Math.floor(clock),records=[],seen=new Set();
  for(const weapon of context.weapons||[]){
   const id=weapon.identity,owner=weapon.trackId+'|'+id?.weaponSlot;
   if(!Number.isInteger(id?.weaponTagIndex)||!Number.isInteger(id?.weaponSlot)||seen.has(owner))continue;seen.add(owner);
   const attachments=(this.table.get(id.weaponTagIndex)||[]).filter(a=>a.group==='effe'&&this.definitions.get(a.tagIndex)?.nativeParticles?.length);
   if(!attachments.length)continue;
   const definition=context.weaponDefinitions?.get(id.weaponTagIndex);
   if(definition?.group!=='weap'){unresolved.add('weapon-definition-not-in-scene');continue;}
   const input=context.weaponInputs?.[weapon.trackId]?.[id.weaponSlot];
   if(input?.weaponTagIndex!==id.weaponTagIndex){unresolved.add('weapon-power-input-unavailable');continue;}
   const history=context.powerHistory?.[weapon.trackId]?.[id.weaponSlot];
   if(history?.weaponTagIndex!==id.weaponTagIndex)unresolved.add('weapon-power-history-unavailable (current inputs held constant)');
   const since=Number.isFinite(history?.since)?history.since:Number.isFinite(input.equipTick)?input.equipTick:tick;
   // Before its equip (1803AFBE8 makes it ready) a switched-to weapon is still stowed.
   const inputAt=t=>{const held=input.instantEquip===true||!Number.isFinite(input.equipTick)||t>=input.equipTick?input:{...input,itemState:'stowed'};
    if(history?.weaponTagIndex!==id.weaponTagIndex)return held;
    const age=history.ageAt?.(t),camo=history.camoAt?.(t);
    return {...held,age:Number.isFinite(age)?age:held.age,...(Number.isFinite(camo)?{active_camouflage:camo}:{})};};
   const scaleAt=(a,t,name)=>attachmentScale(definition.data,name,{imports:weaponLightingImports(inputAt(t),{definition:definition.data,tick:t}),gameSeconds:t/60,periodicTable:context.periodicTable});
   for(const a of attachments){
    const key=[weapon.trackId,id.weaponSlot,id.weaponTagIndex,a.index,since,input.equipTick,input.instantEquip,history?.revision].join('|');
    let run;try{run=this.run(key,t=>scaleAt(a,t,a.primary).active,tick,since);}
    catch(error){unresolved.add('attachment-scale:'+a.primary+': '+error.message);continue;}
    if(!run)continue;
    let scaleA,scaleB=0;
    try{scaleA=scaleAt(a,run.start,a.primary).value;if(a.secondary)scaleB=scaleAt(a,run.start,a.secondary).value;
     if(run.stop===null&&Math.abs(scaleAt(a,tick,a.primary).value-scaleA)>1e-6)unresolved.add('attachment-scale-a-varies-within-run (creation value kept)');}
    catch(error){unresolved.add('attachment-scale:'+error.message);continue;}
    const effect=this.definitions.get(a.tagIndex),names=new Set((effect.layerLocations||[]).map(n=>n==='replace'?a.marker:n).filter(Boolean));
    let instances=1;for(const name of names)for(const mode of ['first','third'])instances=Math.max(instances,context.markerInstances?.(weapon.trackId,name,mode,{weaponTagIndex:id.weaponTagIndex,weaponSlot:id.weaponSlot})?.length??0);
    for(let instance=0;instance<instances;instance++){
     const base=`${weapon.trackId}:${id.weaponSlot}:${id.weaponTagIndex}:${a.index}:${run.start}:${instance}`;
     records.push({id:'attachment:'+base,key:[run.start,0],stop:run.stop,rngKey:base,effectTag:{id:a.tagIndex},trackId:weapon.trackId,weaponTagIndex:id.weaponTagIndex,weaponSlot:id.weaponSlot,
      attachmentIndex:a.index,marker:a.marker,instance,scaleA,scaleB,approximate:true});
    }
   }
  }
  return records.sort((x,y)=>x.key[0]-y.key[0]||(x.id<y.id?-1:x.id>y.id?1:0));
 }
 // Weapon 'lens' attachments (11-28), halo3.dll 0x1802B5E50, per user and object, every frame: input = primary x secondary
 // attachment scale (0x1803463B0; '' is string id 0 = 1) and no submit unless it is > 0; one submit 0x18029678C per
 // instance of the attachment marker: source 2, position = marker origin, direction = marker forward, marker scale,
 // age 0, identity (attachment index << 4) + marker instance, colour white (no change colour) and the first-person flag
 // of the object for that user (0x18028CDC0). Viewer stand-ins: the presented first-person owner's first-person weapon
 // markers (as the attachment particles), and the current tick's weapon inputs (no power history look-back needed).
 lensSubmissions(clock,context={},unresolved=new Set()){
  const out=[],tick=Math.floor(clock),seen=new Set();if(this.state?.status!=='ready'||!this.table)return out;
  for(const weapon of context.weapons||[]){
   const id=weapon.identity,owner=weapon.trackId+'|'+id?.weaponSlot;
   if(!Number.isInteger(id?.weaponTagIndex)||!Number.isInteger(id?.weaponSlot)||seen.has(owner))continue;seen.add(owner);
   const attachments=(this.table.get(id.weaponTagIndex)||[]).filter(a=>a.group==='lens');if(!attachments.length)continue;
   const definition=context.weaponDefinitions?.get(id.weaponTagIndex);if(definition?.group!=='weap'){unresolved.add('lens-weapon-definition-not-in-scene');continue;}
   const input=context.weaponInputs?.[weapon.trackId]?.[id.weaponSlot];if(input?.weaponTagIndex!==id.weaponTagIndex){unresolved.add('lens-weapon-power-input-unavailable');continue;}
   const held=input.instantEquip===true||!Number.isFinite(input.equipTick)||tick>=input.equipTick?input:{...input,itemState:'stowed'};
   const history=context.powerHistory?.[weapon.trackId]?.[id.weaponSlot],age=history?.weaponTagIndex===id.weaponTagIndex?history.ageAt?.(tick):undefined,camo=history?.weaponTagIndex===id.weaponTagIndex?history.camoAt?.(tick):undefined;
   const at={...held,age:Number.isFinite(age)?age:held.age,...(Number.isFinite(camo)?{active_camouflage:camo}:{})};
   const scale=name=>attachmentScale(definition.data,name,{imports:weaponLightingImports(at,{definition:definition.data,tick}),gameSeconds:tick/60,periodicTable:context.periodicTable}).value;
   const firstPerson=weapon.trackId===context.firstPersonTrackId,identity={weaponTagIndex:id.weaponTagIndex,weaponSlot:id.weaponSlot};
   for(const a of attachments){
    if(a.changeColor){unresolved.add('lens-attachment-change-colour');continue;}
    let value;try{value=scale(a.primary)*scale(a.secondary);}catch(error){unresolved.add('lens-attachment-scale:'+error.message);continue;}
    if(!(value>0))continue;
    const markers=context.markerInstances?.(weapon.trackId,a.marker,firstPerson?'first':'third',identity)||[];
    markers.forEach((m,instance)=>{const e=m.elements,l=Math.hypot(e[0],e[1],e[2]);if(!(l>0))return;
     out.push({key:`2:${weapon.trackId}:${id.weaponSlot}:${id.weaponTagIndex}:${(a.index<<4)+instance}`,tagIndex:a.tagIndex,source:2,owner:weapon.trackId,position:[e[12],e[13],e[14]],direction:[e[0]/l,e[1]/l,e[2]/l],input:value,age:0,scale:l,firstPerson});});
   }
  }
  return out;
 }
 // Memoised activity per weapon hand and attachment; forward playback inside a live run extends it.
 run(key,activeAt,tick,since){
  let c=this.runs.get(key);if(!c){this.runs.set(key,c={active:new Map(),last:null});if(this.runs.size>256)this.runs.delete(this.runs.keys().next().value);}
  if(c.active.size>200000)c.active.clear();
  const at=t=>{let v=c.active.get(t);if(v===undefined){v=!!activeAt(t);c.active.set(t,v);}return v;};
  const l=c.last;
  if(l?.run&&l.run.stop===null&&tick>=l.tick&&tick-l.tick<=600){let live=true;for(let t=l.tick+1;t<=tick;t++)if(!at(t)){live=false;break;}if(live){c.last={tick,run:l.run};return l.run;}}
  const run=attachmentRun(at,tick,{since,lookback:300});c.last={tick,run};return run;
 }
 update(clock,order=Infinity,context={}){
  if(this.state.status!=='ready'||!this.table)return this.state;
  const unresolved=new Set();
  const records=this.frameRecords(clock,context,unresolved);
  this.timeline={records,rejected:[],unresolved:{}};this.recordById=new Map(records.map(r=>[r.id,r]));
  for(const record of records){
   const cached=this.plans.get(record.id);if(cached?.stop===record.stop&&cached.scaleA===record.scaleA)continue;
   // A live run that stops keeps its plan when every layer loops: the layers keep their birth histories and only stop emitting.
   if(cached&&cached.stop===null&&record.stop!==null&&cached.scaleA===record.scaleA&&cached.plan.layers.length&&cached.plan.layers.every(l=>l.loopingSystemAge===true)){
    const stopAge=Math.max(0,(record.stop-record.key[0])/60);for(const l of cached.plan.layers)l.emissionEnd=stopAge;
    cached.plan.layerLives=undefined;cached.plan.endAge=undefined;cached.stop=record.stop;continue;
   }
   const plan=attachmentParticlePlan(this.definitions.get(record.effectTag.id),record);
   this.plans.set(record.id,{stop:record.stop,scaleA:record.scaleA,plan});this.particlePlans.set(record.id,plan);
  }
  for(const id of [...this.plans.keys()])if(!this.recordById.has(id)&&!this.instances.has(id)){this.plans.delete(id);this.particlePlans.delete(id);}
  const state=super.update(clock,order,context);
  return this.state={...state,records:records.length,runs:records.filter(r=>r.instance===0).map(r=>({trackId:r.trackId,weaponTagIndex:r.weaponTagIndex,weaponSlot:r.weaponSlot,attachment:r.attachmentIndex,start:r.start??r.key[0],stop:r.stop})),
   unresolved:[...unresolved],source:'weapon object attachments (0x18034AED8) + impact-dispatch weaponAttachments',attachment:'presented-weapon-marker-instances',cameraGate:'halo3.dll+22278A',parity:false};
 }
 hide(){return {...super.hide(),records:0,runs:[]};}
}
