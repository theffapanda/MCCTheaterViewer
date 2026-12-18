// Area screen effect datums created by effect instances the viewer already reconstructs
// (projectile detonations, impact effects, weapon firing effects, shield collapse).
//
// halo3.dll effect part creation 0x180154190.. dispatches on the part tag group; group
// 'sefc' (0x1801546E4) calls 0x1801C62CC(sefc, object, marker node, point):
//  * attached when the effect has an object (effect +0x30 != NONE) and the event is not
//    forced to world space: datum +2 = 1, object +0x18, node +0x1C, node-local point +0x20,
//    re-posed from the object's node matrix every update (0x1801C6248 -> 0x180120998);
//  * otherwise datum +2 = 0 with the world point of the part location (+0x0C).
//  The datum is created at the event start with age 0 (+8).
// Every game update (0x18014DC64..DD2E) adds the tick duration (TLS+0xC8 +8) to the age and
// deletes the datum unless some element has lifetime <= 0 or lifetime >= age and, when
// attached, its object still exists. The datum does not follow the parent effect's lifetime.
// Unresolved (named in diagnostics): the pool is 64 datums (0x1801C6170) and creation fails
// when it is full; creation is also skipped when byte +2 bit 2 of the TLS+0xE8 entry
// (stride 0x14) of the creating effect is set (0x1801546F8), which is not identified.
import {effectEventSchedule} from './native-impact-effects.js';

const before=(key,clock,order)=>key[0]<clock||key[0]===clock&&key[1]<=order;
// impact-dispatch.json areaScreenEffects (MapEffects.ExportImpactDispatch): one entry per
// effect tag holding sefc parts directly or through nested effects.
export function screenEffectCatalog(dispatch){
 const catalog=new Map();for(const entry of dispatch?.areaScreenEffects||[])if(entry?.parts?.length)catalog.set(entry.effectTag,entry);
 return catalog;
}
// projectile_detonate (queue type 4): 0x18038AE84 creates proj +0x184 (super detonation,
// tag ref +0x178) when the super flag is set, else +0x144 (airborne, ref +0x138) when the
// airborne flag is set, else +0x154 (ground, ref +0x148), at the payload point. The flag
// bits and the accepted payload (detonated, map-space, unsaturated quantized point) are the
// ones decoder-worker detonation() already uses for the grenade particle effects.
export function detonationScreenRecords(events,dispatch){
 const projectiles=new Map((dispatch?.projectiles||[]).map(p=>[p.tagIndex,p])),records=[],rejected=[];
 for(const event of events||[]){
  if(event?.type!==4)continue;const p=event.blast||event.payload;
  if(!p||!(p.flags&3))continue;
  const row=projectiles.get(p.projectileDefinition?.tagIndex);
  if(!row){rejected.push({sourceBit:event.sourceBit,reason:'projectile-tag-not-in-dispatch'});continue;}
  const ref=p.flags&2?row.superDetonation:p.flags&16?row.detonationAirborne:row.detonationGround;
  if(!ref||ref.group!=='effe')continue;
  const position=p.position,limit=2**position?.bitsPerAxis-1;
  if(position?.space!=='map'||!position.xyz?.every(Number.isFinite)||!position.quantized||position.quantized.some(q=>q===0||q===limit)){rejected.push({sourceBit:event.sourceBit,reason:'detonation-position'});continue;}
  records.push({id:`detonation:${event.sourceBit}:${event.clock}:${event.order}`,key:[event.clock,event.order],eventType:4,effectTag:ref,
   position:position.xyz.slice(),positionSpace:'map',direction:p.direction?.direction??null,normal:p.normal?.direction??null,
   rngKey:`${event.clock}:${event.order}:${event.sourceBit}:detonation`});
 }
 records.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 return {records,rejected};
}
// unit_melee_clang (queue type 26, payload: clang effect 'effe' tag, 12-bit map point,
// direction; halo3.dll decoder 0x18008B29C). Apply tag_test 0x140295F40..0x14029601E calls
// 0x140455600(effect, point +4, direction +0x10, global up): a world-point effect, so its
// sefc datum is unattached at the point (location fallback "any" = the point, 0x14045568B).
export function clangScreenRecords(events){
 const records=[],rejected=[];
 for(const event of events||[]){
  if(event?.type!==26)continue;const p=event.payload,tag=p?.clangEffect;
  if(!tag||tag.group!=='effe'||!(tag.tagIndex>=0))continue;
  const position=p.position,limit=2**position?.bitsPerAxis-1;
  if(position?.space!=='map'||!position.xyz?.every(Number.isFinite)||!position.quantized||position.quantized.some(q=>q===0||q===limit)){rejected.push({sourceBit:event.sourceBit,reason:'clang-position'});continue;}
  records.push({id:`clang:${event.sourceBit}:${event.clock}:${event.order}`,key:[event.clock,event.order],eventType:26,effectTag:{id:tag.tagIndex,group:'effe'},
   position:position.xyz.slice(),positionSpace:'map',direction:p.direction?.direction??null,normal:null,rngKey:`${event.clock}:${event.order}:${event.sourceBit}:clang`});
 }
 records.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 return {records,rejected};
}
// Last clock at which a record can still give a datum (a tick of margin), or Infinity when it never retires: a looping entry, a part
// without a placed event or with a restriction (both reported at any age), an element without a lifetime. The caller walks every past
// record of the film each draw; the schedule draws its random numbers again for each (12-17: 13 MB/s of garbage late in a film).
const retirements=new WeakMap();
export function effectScreenRetirement(entry,record,rate=60){
 const known=retirements.get(record);if(known&&known.entry===entry&&known.rate===rate&&known.rngKey===record.rngKey&&known.lead===record.lead&&known.start===record.key[0])return known.last;
 let last=-Infinity;
 if(entry.loop>=0)last=Infinity;
 else{const schedule=effectEventSchedule(entry,record.rngKey);
  for(const part of entry.parts){const start=part.nested?part.eventStart:schedule?.events[part.eventIndex]?.start;
   if(part.camera||part.environment||!Number.isFinite(start)){last=Infinity;break;}
   for(const d of part.definitions)last=Math.max(last,d.lifetime>0?record.key[0]-(record.lead||0)+Math.floor(start*rate+1e-6)+d.lifetime*rate+1:Infinity);}}
 retirements.set(record,{entry,rate,rngKey:record.rngKey,lead:record.lead,start:record.key[0],last});return last;
}
// Live datums of one effect creation record at (clock, order). resolve(part, record) returns
// {position, attached, ownerTrackId} or {unsupported:reason}. Direct parts use the record's
// event schedule (same RNG fallback as the particle plan); nested-effect parts carry the
// extractor's midpoint event start and are marked approximate.
export function effectScreenDatums(entry,record,clock,order,resolve,rate=60){
 if(!before(record.key,clock,order))return [];
 const out=[];
 if(entry.loop>=0){out.push({unsupported:'looping-effect-area-screen-effect'});return out;}
 const schedule=effectEventSchedule(entry,record.rngKey);
 for(const part of entry.parts){
  if(part.camera||part.environment){out.push({unsupported:'restricted-area-screen-effect-part'});continue;}
  const start=part.nested?part.eventStart:schedule?.events[part.eventIndex]?.start;
  if(!Number.isFinite(start)){out.push({unsupported:'area-screen-effect-event-index'});continue;}
  // Created on the tick after the film event and one tick old when first seen (engine recordings 12-15: 106 of 106); an event whose
  // delay ends within a tick fires in that tick.
  const age=(clock-record.key[0]+(record.lead||0)-Math.floor(start*rate+1e-6))/rate;
  if(age<1/rate-1e-7)continue;
  if(!part.definitions.some(d=>!(d.lifetime>0)||d.lifetime>=age))continue;
  const placed=resolve(part,record);
  if(!placed||placed.unsupported){out.push({unsupported:placed?.unsupported||'area-screen-effect-placement'});continue;}
  out.push({source:part.source,effectTag:entry.effectTag,key:record.key,age,approximate:placed.approximate||(part.nested?'nested-effect-event-start':record.approximate?'record-approximate':null),
   position:placed.position,attached:!!placed.attached,ownerTrackId:placed.ownerTrackId,definitions:part.definitions});
 }
 return out;
}
// Part placement in a surface-created effect (descriptor 0x14CDC0 basis: forward, left, up
// columns as in NativeImpactScene.resolveLayer). A zero part offset is the creation point.
export function surfacePartPosition(record,part,basis){
 const o=part.localPosition||[0,0,0],p=record.position;
 if(o.every(v=>v===0))return {position:p.slice()};
 const b=basis?.(record,part.location);if(!b)return {unsupported:'area-screen-effect-surface-basis'};
 const [f,l,u]=b;return {position:[0,1,2].map(i=>p[i]+f[i]*o[0]+l[i]*o[1]+u[i]*o[2])};
}
