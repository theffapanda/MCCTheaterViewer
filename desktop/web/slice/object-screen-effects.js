// Area screen effect datums of effects created on non-biped objects (vehicles, equipment,
// crates, scenery): damage section response effects and object attachment effects.
// Trace: .local-smoke/fidelity-agents/screen-fx3/findings.md.
//
// damage_section_response (film event type 1, payload section/response/responseType) is
// applied by tag_test 0x140298D60: object -> obje +0x40 model -> hlmt +0x88 new damage info
// [0] (stride 0xA4) -> +0x68 damage sections (stride 0x2C) -> +0x0C instant responses
// (stride 0x88), then 0x140A71D70:
//  * responseType 0 -> 0x140A710B0: transition effect (generic) +0x10 and (specific) +0x20,
//    both through 0x140A72010 at "effect marker name" +0x58;
//  * responseType 1 -> delay effect +0x64 through 0x140A72010 at "delay effect marker
//    name" +0x74.
// 0x140A72010: flags (+8) bit 20 "force unattached effects" clear -> 0x140454630 (effect on
// the object, effect +0x30 = object; halo3.dll 0x18015470C attaches its sefc datums to the
// object); set -> marker world point (empty marker -> "root") -> 0x140455A90 (world point,
// datum not attached). Both creators supply the effect locations "gravity" and "up" at the
// marker's world point (0x140450D40 / 0x140454773..7CC: string ids 0xB7, 0xBE);
// "replace" (0x1F6) is the creation marker (build_effect_locations 0x14045195E).
// A marker missing on the object resolves to object node 0 (0x140A3ADA7..AE21).
//
// Object attachments (obje +0xBC) are created with the object (tag_test 0x140A3912F 'effe'
// -> 0x140452120) when no scale function gates them. Location 'root' resolves to node 0
// when the object has no such marker (0x1404519D2); location index 0 is the attachment
// marker, the convention already used for equipment (MapEffects.AddObject).
//
// A datum attached to an object is deleted once its object no longer exists
// (halo3.dll 0x18014DC64..DD2E), so attached datums end with the recorded object lifetime.
import {effectScreenDatums} from './screen-effect-sources.js';

const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
const NAMED_AT_MARKER=new Set(['up','gravity','replace']);
// impact-dispatch.json objectScreenEffects (MapEffects.ExportObjectScreenEffects), by tag index.
export function objectScreenEffectTable(dispatch){
 return new Map((dispatch?.objectScreenEffects||[]).map(o=>[o.tagIndex,o]));
}
// Recorded object lifetimes with a definition tag: vehicles, equipment, environment objects and
// map-variant crates/scenery. Unchanged default variant placements (scene.retainedDefaults) are
// tracked only in replay.mapVariant.runtime (variant-object-state.cjs); lives already in
// replay.environment (the same datum and creation key) are listed once.
export function recordedObjectLifetimes(replay){
 const out=[];
 for(const v of replay?.vehicles?.vehicles||[])out.push({datum:v.datum,tagIndex:v.tagIndex,start:v.creation?.key??v.start,end:v.end??null,kind:'vehicle'});
 for(const o of replay?.equipment?.objects||[])out.push({datum:o.datum,tagIndex:o.tagIndex,start:o.start,end:o.end??null,kind:'equipment'});
 const environment=new Set();
 for(const o of replay?.environment?.objects||[]){out.push({datum:o.datum,tagIndex:o.tagIndex,start:o.start,end:o.end??null,kind:'environment'});environment.add(o.datum+'@'+o.start?.join(':'));}
 for(const o of replay?.mapVariant?.runtime?.objects||[])if(!environment.has(o.datum+'@'+o.start?.join(':')))out.push({datum:o.datum,tagIndex:o.tagIndex,start:o.start,end:o.end??null,kind:'variant'});
 return out.filter(l=>l.datum&&Number.isInteger(l.tagIndex)&&Array.isArray(l.start));
}
const live=(l,key)=>before(l.start,key)&&!(l.end&&before(l.end,key));
// markers[name] = {position: model-space bind point, node}; markers[''] = node 0 origin,
// the result of a missing or empty marker.
function marker(entry,name){
 const m=name?entry.markers?.[name]:null;
 return m||entry.markers?.['']||null;
}
const rootMarker=entry=>entry.markers?.root||entry.markers?.['']||null;
// Records: one per created effect holding sefc parts.
export function objectScreenEffectRecords({events,lifetimes,table,catalog,firstKey=null}){
 const records=[],rejected=[];
 if(!table?.size||!catalog?.size)return {records,rejected};
 const byDatum=new Map();for(const l of lifetimes||[])(byDatum.get(l.datum)||byDatum.set(l.datum,[]).get(l.datum)).push(l);
 for(const event of events||[]){
  if(event?.type!==1)continue;const p=event.payload,datum=event.participants?.[0]?.datum,key=[event.clock,event.order];
  if(!p||!datum||!(p.responseType===0||p.responseType===1))continue;
  const life=(byDatum.get(datum)||[]).find(l=>live(l,key));
  if(!life){rejected.push({sourceBit:event.sourceBit,reason:'response-object-lifetime-unresolved'});continue;}
  const entry=table.get(life.tagIndex),response=entry?.responses?.find(r=>r.section===p.section&&r.response===p.response);
  if(!response)continue;
  const unattached=!!(response.flags&(1<<20));
  const effects=p.responseType===0?[['generic',response.generic,response.effectMarker],['specific',response.specific,response.effectMarker]]:[['delay',response.delay,response.delayMarker]];
  for(const [slot,effectTag,markerName]of effects){
   if(!Number.isInteger(effectTag)||!catalog.has(effectTag))continue;
   records.push({id:`object-response:${datum}:${event.clock}:${event.order}:${slot}`,key,datum,tagIndex:life.tagIndex,lifetime:life,effectTag:{id:effectTag},
    marker:marker(entry,markerName),rootMarker:rootMarker(entry),markerName,unattached,locationKind:'creation-marker',rngKey:`${event.clock}:${event.order}:${event.sourceBit}:response:${slot}`});
  }
 }
 // Equipment attachments are owned by equipment-scene.js (EquipmentAssets effects).
 for(const life of lifetimes||[]){
  if(life.kind==='equipment')continue;
  const entry=table.get(life.tagIndex);
  for(const [i,a]of (entry?.attachments||[]).entries()){
   if(!catalog.has(a.effectTag))continue;
   records.push({id:`object-attachment:${life.datum}:${life.start.join(':')}:${i}`,key:life.start,datum:life.datum,tagIndex:life.tagIndex,lifetime:life,effectTag:{id:a.effectTag},
    marker:marker(entry,a.marker),rootMarker:rootMarker(entry),markerName:a.marker,unattached:false,locationKind:'attachment-marker',rngKey:`${life.start.join(':')}:${life.datum}:attachment:${i}`,
    approximate:firstKey&&before(life.start,firstKey)?'object-created-before-film-start':null});
  }
 }
 records.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 return {records,rejected};
}
// World point of a model-space marker point for a recorded object pose
// {position, forward, left, up, scale}.
export function objectPoint(pose,local){
 const s=pose.scale||1,[x,y,z]=local;
 return [0,1,2].map(i=>pose.position[i]+s*(pose.forward[i]*x+pose.left[i]*y+pose.up[i]*z));
}
// Location of an sefc part: the creation marker for response effects ("up"/"gravity" are
// supplied at the marker point, "replace" is the creation marker), location index 0 for
// attachment effects, "root" -> the object's root marker or node 0. Other marker names would
// need an object marker lookup that is not exported: reported, never guessed.
function partMarker(record,part){
 if(record.locationKind==='creation-marker'?NAMED_AT_MARKER.has(part.location):part.locationIndex===0)return record.marker;
 if(part.location==='root')return record.rootMarker;
 return undefined;
}
function placement(record,part,clock,order,poseAt){
 if(!(part.localPosition||[0,0,0]).every(v=>v===0))return {unsupported:'object-effect-part-offset'};
 const m=partMarker(record,part);
 if(m===undefined)return {unsupported:'object-effect-location-marker'};
 if(!m)return {unsupported:'object-effect-marker-unexported'};
 const approximate=m.node>0?'marker-on-animated-node-bind-pose':record.approximate||null;
 if(record.unattached){
  // Created once at the marker's world point; the datum never moves.
  if(record.creationPose===undefined)record.creationPose=poseAt(record.datum,record.key)||null;
  if(!record.creationPose)return {unsupported:'object-pose-at-creation-unresolved'};
  return {position:objectPoint(record.creationPose,m.position),attached:false,ownerTrackId:null,approximate};
 }
 // Attached: follows the object (node-local point re-posed every update) and dies with it.
 const pose=poseAt(record.datum,[clock,order]);
 if(!pose)return {unsupported:'object-pose-unresolved'};
 return {position:objectPoint(pose,m.position),attached:true,ownerTrackId:null,approximate};
}
// ---- Recorded object poses ------------------------------------------------
function lastAt(rows,key,keyOf){let lo=0,hi=rows?.length||0;while(lo<hi){const m=(lo+hi)>>1;if(before(keyOf(rows[m]),key))lo=m+1;else hi=m;}return lo?rows[lo-1]:null;}
const qmul=(a,b)=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
const axisAngle=(x,y,z,t)=>{const s=Math.sin(t/2);return [x*s,y*s,z*s,Math.cos(t/2)];};
const basisOf=([x,y,z,w])=>({forward:[1-2*(y*y+z*z),2*(x*y+z*w),2*(x*z-y*w)],left:[2*(x*y-z*w),1-2*(x*x+z*z),2*(y*z+x*w)],up:[2*(x*z+y*w),2*(y*z-x*w),1-2*(x*x+y*y)]});
// Scenario placement yaw/pitch/roll exactly as slice/environment.js rotation() composes it.
function placementBasis([yaw,pitch,roll]=[0,0,0]){return basisOf(qmul(qmul(axisAngle(1,0,0,roll),axisAngle(0,-1,0,pitch)),axisAngle(0,0,1,yaw)));}
const valid=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
function pose(position,o,scale){
 if(!valid(position))return null;const b=o?.forward?o:o?.rotation?placementBasis(o.rotation):null;
 if(!b||![b.forward,b.left,b.up].every(valid))return null;return {position,forward:b.forward,left:b.left,up:b.up,scale:scale||1};
}
// replay.environment.objects (decoder environment timeline): latest recorded pose; hidden
// while attached to a parent or saturated, as environment sample() does.
export function environmentPose(environment,datum,key){
 const t=(environment?.objects||[]).find(o=>o.datum===datum&&before(o.start,key)&&!(o.end&&before(o.end,key)));if(!t)return null;
 const p=lastAt(t.poses,key,r=>r.key),a=lastAt(t.attachments,key,r=>r.key);
 if(!p||a?.parent||p.saturated)return null;
 return pose(p.position,p.orientation||(p.rotation?{rotation:p.rotation}:null),p.scale);
}
// replay.equipment.objects: the rows equipment-state.js equipmentAt() reads (position row
// [key0,key1,?,x,y,z,?,clipped], orientation rows {key,forward,left,up}, variant placement).
export function equipmentPose(timeline,datum,key){
 const o=(timeline?.objects||[]).find(x=>x.datum===datum&&before(x.start,key)&&!(x.end&&before(x.end,key)));if(!o)return null;
 const row=lastAt(o.positions,key,r=>r),position=row&&!row[7]?row.slice(3,6):!row&&o.variantPlacement?o.variantPlacement.position:null;
 const orientation=lastAt(o.orientations,key,r=>r.key)||(o.variantPlacement?{forward:o.variantPlacement.forward,left:o.variantPlacement.left,up:o.variantPlacement.up}:null);
 return pose(position,orientation,1);
}
// HaloVisibleVehicleTimeline.sample(clock,order).instances[] {datum,position,orientation,scale}.
export function vehiclePose(timeline,datum,key){
 const v=timeline?.sample?.(key[0],key[1])?.instances?.find(i=>i.datum===datum);
 return v?pose(v.position,v.orientation,v.scale):null;
}
// replay.mapVariant.runtime.objects (variant-object-state.cjs): the latest recorded position,
// orientation and scale rows of the life, else its variant slot's placement (scene.objects
// position/forward/left/up, or a retained default's authored position and yaw/pitch/roll);
// hidden while attached or saturated, as map-variant.js sample() does. Recorded orientations
// are decoded by halo3-quantization.js (the parent page's HaloQuantization).
const variantSlots=new WeakMap();
function variantSlot(variant,index){
 let slots=variantSlots.get(variant);
 if(!slots)variantSlots.set(variant,slots=new Map([...(variant.scene?.objects||[]),...(variant.scene?.retainedDefaults||[])].map(p=>[p.variantIndex,p])));
 return slots.get(index)??null;
}
export function variantPose(variant,datum,key,orientation=globalThis.parent?.HaloQuantization?.orientation??globalThis.HaloQuantization?.orientation){
 const t=(variant?.runtime?.objects||[]).find(o=>o.datum===datum&&before(o.start,key)&&!(o.end&&before(o.end,key)));if(!t)return null;
 const slot=variantSlot(variant,t.variantIndex),original=slot?.authoredPlacement;
 const row=lastAt(t.positions,key,r=>r),o=lastAt(t.orientations,key,r=>r),s=lastAt(t.scales,key,r=>r),a=lastAt(t.attachments,key,r=>r.key);
 if(a?.present||row?.[6])return null;
 const position=row?row.slice(3,6):slot?.position||original?.position;
 const basis=o?orientation?.({defaultUp:!!o[3],upPacked:o[4],angle:o[5]})??null:slot?.forward?{forward:slot.forward,left:slot.left,up:slot.up}:original?.rotation?{rotation:original.rotation}:null;
 return pose(position,basis,s?(s[3]?1:Math.fround(s[4]*10/127)):1);
}
export function recordedObjectPose(replay,vehicleTimeline){
 return (datum,key)=>vehiclePose(vehicleTimeline,datum,key)||equipmentPose(replay?.equipment,datum,key)||environmentPose(replay?.environment,datum,key)||variantPose(replay?.mapVariant,datum,key);
}
export class ObjectScreenEffects{
 sync(dispatch,replay,catalog){
  const events=replay?.events||null;
  if(this.key?.dispatch===dispatch&&this.key.events===events&&this.key.catalog===catalog)return;
  this.key={dispatch,events,catalog};this.catalog=catalog;
  const table=objectScreenEffectTable(dispatch),firstKey=Number.isFinite(replay?.firstClock)?[replay.firstClock,Infinity]:null;
  const built=objectScreenEffectRecords({events,lifetimes:recordedObjectLifetimes(replay),table,catalog,firstKey});
  this.records=built.records;this.rejected=built.rejected;this.tableSize=table.size;
 }
 // poseAt(datum,[clock,order]) -> {position,forward,left,up,scale} | null
 update(clock,order,poseAt,rate=60){
  const screenEffects=[],unsupported=new Set();
  for(const record of this.records||[]){
   if(!before(record.key,[clock,order]))break;
   if(!record.unattached&&!live(record.lifetime,[clock,order]))continue;
   const entry=this.catalog?.get(record.effectTag.id);if(!entry)continue;
   for(const d of effectScreenDatums(entry,record,clock,order,part=>placement(record,part,clock,order,poseAt),rate)){
    if(d.unsupported)unsupported.add(d.unsupported);else if(d.position)screenEffects.push(d);
   }
  }
  return this.state={screenEffects,screenEffectUnsupported:[...unsupported],records:this.records?.length||0,rejected:this.rejected?.length||0,table:this.tableSize||0};
 }
}
