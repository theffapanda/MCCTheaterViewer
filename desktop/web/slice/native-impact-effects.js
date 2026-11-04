// Native projectile impact effect dispatch (halo3.dll, MCC retail sha256 b209d845...).
//
// projectile_impact_effect (queue type 5, apply 0x8F454) and
// projectile_object_impact_effect (type 6, apply 0x8F878) both call 0x38B2A0:
//   1. validate the projectile tag, scale A/B in [0,1] and the global material;
//   2. surface descriptor 0x14CDC0(position, direction, normal) (see native-surface-effects.js);
//   3. if proj material effects (obje+0x80) is valid, 0x2463B4 resolves material effects
//      for type 15 "impact/detonate" when payload field34 is set, else type 18 "attach",
//      gated by 0x181BA4 (any relevance origin within 70 wu for type 15, 20 wu for type 18)
//      and the 0x16B038 wet-material substitution;
//   4. type 6 with field38 and a valid proj "detonation started" (+0x128) spawns only
//      that effect (no material effects, no sounds);
//   5. otherwise up to three material effects (entry tag, material sweetener, entry
//      secondary), then the proj impact effect (+0x1D0) or, for object impacts,
//      the object impact effect (+0x1E0) when valid.
// Every effect is created with scale A = field04 and scale B = field08, dequantized by
// 0xA35F8 (7 bits, exact midpoint: value/126).
//
// This module is pure. Creation records are rebuilt from recorded events and extracted
// tag tables, so seek/restore is "rebuild from accepted state" (contract C4).
const TYPE_IMPACT=15,TYPE_ATTACH=18;
// 0x2463B4 relevance radius by material-effect type (constants 0x8472BC.. 0x847390).
export function relevanceRadius(type){
 if(type===15||type===17)return 70;
 if(type===12)return 40;
 if(type===13||type===14)return 15;
 if(type===11||type===16||(type>=18&&type<=22))return 20;
 return 10;
}
// 0x245EB8 fallback chain when a type has no entries in the requested block.
export function typeFallback(type){
 return {8:5,13:14,16:15,17:15,19:16,20:19}[type]??-1;
}
export function dequantizeUnit7(raw){
 if(!Number.isInteger(raw)||raw<0||raw>127)return null;
 return raw>=126?1:raw/126;
}
function material(dispatch,index){return Number.isInteger(index)&&index>=0?dispatch.materials[index]??null:null;}
// 0x245DEC: walk the global material parent chain until an entry matches.
export function materialEntry(dispatch,entries,materialIndex){
 const seen=new Set();
 for(let m=materialIndex;Number.isInteger(m)&&m>=0&&!seen.has(m);m=material(dispatch,m)?.parent){
  seen.add(m);if(!material(dispatch,m))return null;
  const found=entries.find(e=>e.material===m);if(found)return found;
 }
 return null;
}
// 0x245EB8: select the first type (following the fallback chain) with a non-empty block,
// then look up the material entry.
export function typeEntry(dispatch,foot,type,effects,materialIndex){
 for(let t=type;t!==-1;t=typeFallback(t)){
  // type >= block count, or an empty sounds/effects block, takes the fallback type.
  const row=foot.types[t],block=row&&(effects?row.effects:row.sounds);
  if(block?.length>0)return materialEntry(dispatch,block,materialIndex);
 }
 return null;
}
const effectRef=r=>r&&r.group==='effe'?r:null;
// 0x2463B4 output slots 3..5 (effects): entry tag, sweetener small, entry secondary.
export function materialEffects(dispatch,foot,type,materialIndex){
 const entry=typeEntry(dispatch,foot,type,true,materialIndex);if(!entry)return [];
 const sweetener=entry.sweetenerMode===1?material(dispatch,materialIndex)?.sweetenerEffects?.[0]??null:null;
 return [['material',entry.tag],['sweetener',sweetener],['secondary',entry.secondary]].map(([slot,tag],i)=>({slot:'material-'+slot,order:i,tag:effectRef(tag)})).filter(e=>e.tag);
}
function within(origins,position,radius){return origins.some(o=>Math.hypot(o[0]-position[0],o[1]-position[1],o[2]-position[2])<radius);}
// Returns C4 creation records for one recorded type 5/6 event.
// context.environmentProfile: native-effect-environments map profile (wet substitution);
// context.relevanceOrigins: positions tested by 0x181BA4, or null when unresolved.
export function impactEffectCreations(event,dispatch,context={}){
 const unresolved=[],p=event?.payload;
 if(!p||(event.type!==5&&event.type!==6))return {status:'ignored',records:[],unresolved};
 const proj=dispatch.projectiles.find(row=>row.tagIndex===p.projectileDefinition?.tagIndex);
 if(!proj)return {status:'rejected',reason:'projectile-tag-not-in-dispatch',records:[],unresolved};
 const scaleA=dequantizeUnit7(p.field04),scaleB=dequantizeUnit7(p.field08);
 if(scaleA===null||scaleB===null)return {status:'rejected',reason:'scale-out-of-range',records:[],unresolved};
 const raw=Number.isInteger(p.materialPlusOne)?p.materialPlusOne-1:-1;
 if(raw!==-1&&!material(dispatch,raw))return {status:'rejected',reason:'global-material-out-of-range',records:[],unresolved};
 const objectImpact=event.type===6,position=p.position?.xyz,space=p.position?.space;
 if(!Array.isArray(position))return {status:'rejected',reason:'position-missing',records:[],unresolved};
 if(objectImpact)unresolved.push('object-node-transform');// 0x120998 needs the object's node matrix at this tick
 const base={key:[event.clock,event.order],update:event.update,sourceBit:event.sourceBit,eventType:event.type,
  projectileTagIndex:proj.tagIndex,sourceObjectId:objectImpact?event.participants?.[0]?.datum??null:null,node:objectImpact?p.node:null,
  position:position.slice(),positionSpace:space,direction:p.direction?.direction??null,normal:p.normal?.direction??null,scaleA,scaleB};
 const records=[];
 const push=(slot,tag,materialIndex)=>records.push({...base,id:`impact:${event.sourceBit}:${event.clock}:${event.order}:${records.length}`,slot,effectTag:tag,
  materialType:materialIndex,rngKey:`${event.clock}:${event.order}:${event.sourceBit}:${records.length}`});
 if(objectImpact&&p.field38&&effectRef(proj.detonationStarted)){push('detonation-started',proj.detonationStarted,raw);return {status:unresolved.length?'approximate':'native',records,unresolved};}
 const foot=proj.materialEffects&&dispatch.materialEffects.find(f=>f.tagIndex===proj.materialEffects.id);
 if(foot){
  const type=p.field34?TYPE_IMPACT:TYPE_ATTACH,radius=relevanceRadius(type);
  let relevant=true;
  if(!Array.isArray(context.relevanceOrigins)){unresolved.push('material-effect-relevance-origins');}
  else if(objectImpact&&space!=='map'){unresolved.push('material-effect-relevance-position');}
  else relevant=within(context.relevanceOrigins,position,radius);
  const env=context.environmentProfile;let materialIndex=raw;
  if(!(env?.complete&&env.allAir))unresolved.push('wet-material-substitution');
  if(relevant)for(const effect of materialEffects(dispatch,foot,type,materialIndex))push(effect.slot,effect.tag,materialIndex);
 }
 const own=objectImpact&&effectRef(proj.objectImpactEffect)?proj.objectImpactEffect:effectRef(proj.impactEffect);
 if(own)push(objectImpact&&effectRef(proj.objectImpactEffect)?'object-impact-effect':'impact-effect',own,raw);
 return {status:unresolved.length?'approximate':'native',records,unresolved};
}
// projectile_detonate material response (queue type 4, apply 0x8F074): payload flags bit 2 calls
// 0x38B0CC, which resolves the projectile's material effects (proj +0x8C) through 0x2463B4 with
// type 15 for the payload's global material (+0x2C; outside the matg block = none) and creates
// up to three effects at the payload point (+4) with the 0x14CDC0 descriptors of the payload
// direction (+0x10) and normal (+0x20), no object and no effect scales. Its sound slot, the
// 0x181BA4 relevance gate, the 0x16B038 wet substitution and the +0x30/+0x31 location gate are
// not reproduced. These records feed decals only: the surface particles of the same response
// are drawn by surfaceParticleEvents (grenade effects).
export function detonationMaterialCreations(event,dispatch){
 const p=event?.blast||event?.payload;
 if(event?.type!==4||!p||!(p.flags&4))return {status:'ignored',records:[]};
 const proj=dispatch.projectiles.find(row=>row.tagIndex===p.projectileDefinition?.tagIndex);
 if(!proj)return {status:'rejected',reason:'projectile-tag-not-in-dispatch',records:[]};
 const position=p.position,limit=2**position?.bitsPerAxis-1;
 if(position?.space!=='map'||!position.xyz?.every(Number.isFinite)||!position.quantized||position.quantized.some(q=>q===0||q===limit))return {status:'rejected',reason:'detonation-position',records:[]};
 const foot=proj.materialEffects&&dispatch.materialEffects.find(f=>f.tagIndex===proj.materialEffects.id);
 if(!foot)return {status:'native',records:[]};
 const raw=Number.isInteger(p.materialPlusOne)?p.materialPlusOne-1:-1,materialIndex=material(dispatch,raw)?raw:-1;
 const records=[];
 for(const effect of materialEffects(dispatch,foot,TYPE_IMPACT,materialIndex))records.push({id:`detonation-material:${event.sourceBit}:${event.clock}:${event.order}:${records.length}`,key:[event.clock,event.order],eventType:4,
  slot:effect.slot,effectTag:effect.tag,materialType:materialIndex,position:position.xyz.slice(),positionSpace:'map',direction:p.direction?.direction??null,normal:p.normal?.direction??null,
  scaleA:null,scaleB:null,rngKey:`${event.clock}:${event.order}:${event.sourceBit}:detonation-material:${records.length}`});
 return {status:'approximate',records,unresolved:['material-effect-relevance-origins','wet-material-substitution','detonation-location-gate']};
}
// Native effect event timing (effect events run sequentially unless flag bit 1,
// RunEventsInParallel). Random delay/duration draws are not in the film; contract C2
// fallback is a deterministic hash of the record rngKey, so the span is approximate.
function hash01(key,n){let x=2166136261;for(const c of key+':'+n){x^=c.charCodeAt(0);x=Math.imul(x,16777619);}x^=x>>>16;x=Math.imul(x,0x45d9f3b);x^=x>>>16;return (x>>>0)/4294967296;}
export function effectEventSchedule(definition,rngKey){
 if(!definition)return null;
 const parallel=!!(definition.flags&2),events=[];let start=0,end=0;
 definition.events.forEach((ev,i)=>{const delay=ev.delay[0]+(ev.delay[1]-ev.delay[0])*hash01(rngKey,2*i),duration=ev.duration[0]+(ev.duration[1]-ev.duration[0])*hash01(rngKey,2*i+1);
  if(parallel)start=0;start+=delay;events.push({index:i,start,duration,end:start+duration,flags:ev.flags});end=Math.max(end,start+duration);start+=duration;});
 return {events,seconds:end,looping:definition.loop>=0,source:'native-event-table',rng:'C2-deterministic-fallback'};
}
export function effectEventSpan(definition,rngKey){
 const schedule=effectEventSchedule(definition,rngKey);if(!schedule)return null;
 const {events,...span}=schedule;return span;
}
// Bind the same event draw to every emitter in that event. The source layer's
// midpoint delay/duration must not silently replace the timeline's RNG draw.
// Nested effects need their own creation time/scales; looping effects need the
// native continuation state. Preserve their existing approximation and name it.
export function effectParticlePlan(definition,record){
 const schedule=effectEventSchedule(definition,record.rngKey),unresolved=new Set(),layers=[];
 if(definition.flags&1024)unresolved.add('effect-forced-continuation');
 for(const layer of definition.nativeParticles||[]){
  const event=schedule?.events[layer.eventIndex],direct=layer.effectTag===definition.tagIndex;
  let delay=layer.delay,duration=layer.duration,effectInputs;
  if(!direct)unresolved.add('nested-effect-creation-timing-and-scales');
  else{
   if(Number.isFinite(record.scaleA)&&Number.isFinite(record.scaleB))effectInputs={scaleA:record.scaleA,scaleB:record.scaleB};
   else unresolved.add('effect-scale-inputs');
   if(schedule.looping)unresolved.add('looping-effect-continuation');
   else if(!event)unresolved.add('particle-event-index');
   else{delay=event.start;duration=event.duration;}
  }
  // The flags request retirement with the effect, but the accepted effect
  // datum lifetime/continuation is not in this adapter. Do not equate the last
  // event's duration with native effect deletion and kill surviving particles.
  if((layer.systemFlags&4096)||(event?.flags&2))unresolved.add('particles-die-with-effect-lifetime');
  if(event?.flags&4)unresolved.add('loop-event-age-duration-override');
  layers.push({layer,delay,duration,effectInputs});
 }
 return {layers,schedule,unresolved:[...unresolved],retirement:'emission-window-and-particle-lifespan'};
}
// Builds every creation record for a film, keyed and sorted by native queue order.
export function impactEffectTimeline(events,dispatch,context={}){
 const records=[],rejected=[],unresolved=new Map();
 for(const event of events||[]){
  if(event.type!==5&&event.type!==6)continue;
  const result=impactEffectCreations(event,dispatch,context);
  if(result.status==='rejected')rejected.push({sourceBit:event.sourceBit,reason:result.reason});
  for(const reason of result.unresolved)unresolved.set(reason,(unresolved.get(reason)||0)+1);
  for(const record of result.records){const definition=dispatch.definitions.find(d=>d.tagIndex===record.effectTag.id);
   records.push({...record,definitionAvailable:!!definition,nativeParticleLayers:definition?.nativeParticles?.length??0,
    retirement:effectEventSpan(definition,record.rngKey),approximate:result.status!=='native'});}
 }
 records.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 return {records,rejected,unresolved:Object.fromEntries(unresolved)};
}
// Effects alive at a presentation clock (60 Hz queue clock, as GrenadeEffects).
// This query reports the event span only, not renderer particle liveness. The
// renderer evaluates emitter windows plus particle lifespans; native effect
// deletion/continuation (including kill-with-effect flags) is unresolved.
export function activeImpactEffects(timeline,clock,order=Infinity){
 return timeline.records.filter(r=>(r.key[0]<clock||r.key[0]===clock&&r.key[1]<=order)&&r.retirement&&(clock-r.key[0])/60<r.retirement.seconds);
}
