// Particle creations of recorded damage_section_response effects on non-biped objects (crates,
// scenery, machines, vehicles, equipment), from impact-dispatch.json objectResponseEffects and
// definitions (MapEffects.ExportObjectResponseEffects). Screen effects of the same creations
// stay with object-screen-effects.js.
//
// damage_section_response (film event type 1, payload section/response/responseType,
// participant 0 = the object) is applied by halo3.dll 0x850BC -> 0x376678 (tag_test
// 0x140298D60 -> 0x140A71D70): responseType 0 creates the response's transition effects, generic
// (+0x10) then specific (+0x20), at its effect marker (+0x58) (0x140A710B0); responseType 1
// creates the delay effect (+0x64) at the delay effect marker (+0x74). Each creation goes through
// tag_test 0x140A72010 with scale A = scale B = 1 (literal 0x1413CE87C):
//  * flags (+8) bit 20 "force unattached effects" set: created at the marker's world point
//    (0x140455A90; an empty marker name looks up "root", string id 0x1F7) with the locations
//    "gravity" (0,0,-1) and "up" (0,0,1) at that point (0x140450D40) and the creation marker
//    ("replace", 0x1F6). The effect never moves.
//  * clear: attached to the object (0x140454630). Its locations are markers of the object,
//    re-posed with it, and the effect is deleted with the object (halo3.dll 0x18014DC64..DD2E).
// A marker missing on the object resolves to node 0 (0x140A3ADA7..AE21). Marker points and axes
// are the render model's bind pose, so markers on animated nodes (node > 0) are approximate.
// The generic effect is created without sounds when the response's flags bit 27 is set
// (0x140A712F6; effect +4 bit 19 makes part creation 0x14045CA53 skip every 'snd!' part).
import {objectPoint} from './object-screen-effects.js';
import {effectEventSchedule} from './native-impact-effects.js';
import {nativeSurfaceBasis} from './native-surface-effects.js';

const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
const live=(l,key)=>before(l.start,key)&&!(l.end&&before(l.end,key));
const UNATTACHED=1<<20,SKIP_GENERIC_SOUNDS=1<<27;
const PART_GROUPS=new Set(['ligh','snd!']);
const hasParts=definition=>!!definition?.events?.some(ev=>ev.parts?.some(p=>PART_GROUPS.has(p.group)));
// impact-dispatch.json objectResponseEffects, by object tag index.
export function objectResponseTable(dispatch){
 return new Map((dispatch?.objectResponseEffects||[]).map(o=>[o.tagIndex,o]));
}
// Marker entry {position, forward, up, node}: the named marker, else node 0.
function responseMarker(entry,name){return (name?entry?.markers?.[name]:null)||entry?.markers?.['']||null;}
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const rotate=(pose,v)=>[0,1,2].map(i=>pose.forward[i]*v[0]+pose.left[i]*v[1]+pose.up[i]*v[2]);
// World frame of a marker on a recorded object pose {position, forward, left, up, scale}:
// {position, basis: [forward, left, up]} (left = up x forward).
export function markerFrame(pose,marker){
 const forward=rotate(pose,marker.forward||[1,0,0]),up=rotate(pose,marker.up||[0,0,1]);
 return {position:objectPoint(pose,marker.position||[0,0,0]),basis:[forward,cross(up,forward),up]};
}
// Creation records, one per created effect with exported particles, lights or sounds, sorted by
// queue order. poseAt(datum, [clock, order]) -> recorded object pose | null.
export function objectResponseEffectRecords({events,lifetimes,table,definitions,poseAt}){
 const records=[],rejected=[];
 if(!table?.size||!definitions?.size)return {records,rejected};
 const byDatum=new Map();for(const l of lifetimes||[])(byDatum.get(l.datum)||byDatum.set(l.datum,[]).get(l.datum)).push(l);
 for(const event of events||[]){
  if(event?.type!==1)continue;const p=event.payload,datum=event.participants?.[0]?.datum,key=[event.clock,event.order];
  if(!p||!datum||!(p.responseType===0||p.responseType===1))continue;
  const life=(byDatum.get(datum)||[]).find(l=>live(l,key));
  if(!life){rejected.push({sourceBit:event.sourceBit,reason:'response-object-lifetime-unresolved'});continue;}
  const entry=table.get(life.tagIndex),response=entry?.responses?.find(r=>r.section===p.section&&r.response===p.response);
  if(!response)continue;
  const unattached=!!(response.flags&UNATTACHED);
  const effects=p.responseType===0?[['generic',response.generic,response.effectMarker],['specific',response.specific,response.effectMarker]]:[['delay',response.delay,response.delayMarker]];
  for(const [slot,effectTag,markerName]of effects){
   const definition=Number.isInteger(effectTag)?definitions.get(effectTag):null;
   if(!definition?.nativeParticles?.length&&!hasParts(definition))continue;
   const base={id:`object-response:${datum}:${event.clock}:${event.order}:${slot}`,key,eventType:1,sourceBit:event.sourceBit,datum,tagIndex:life.tagIndex,lifetime:life,
    slot,effectTag:{id:effectTag},markerName,scaleA:1,scaleB:1,direction:null,normal:null,rngKey:`${event.clock}:${event.order}:${event.sourceBit}:response:${slot}`,
    responseKey:`${p.section}:${p.response}`,responseType:p.responseType,skipSounds:slot==='generic'&&!!(response.flags&SKIP_GENERIC_SOUNDS)};
   if(!unattached){records.push({...base,positionSpace:'object',attached:true,entry,approximate:true});continue;}
   const marker=responseMarker(entry,markerName||'root'),pose=marker&&poseAt?.(datum,key);
   if(!marker||!pose){rejected.push({sourceBit:event.sourceBit,reason:marker?'object-pose-at-creation-unresolved':'object-response-marker-unexported'});continue;}
   const creation=markerFrame(pose,marker);
   records.push({...base,positionSpace:'map',attached:false,position:creation.position,creation,approximate:marker.node>0?'marker-on-animated-node-bind-pose':false});
  }
 }
 records.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 return {records,rejected};
}
// World frame of a layer location for a record at a presentation key:
//  unattached: "up"/"gravity" at the creation point (basis from that direction, built by the
//   caller), "replace" = the creation marker's frame;
//  attached: "replace" = the creation marker, "up"/"gravity" at the creation marker, any other
//   name = that marker of the object, all re-posed from poseAt (null once the object is gone).
// Returns {position, basis} | {position, direction} | {unsupported}.
export function responseLocation(record,location,poseAt,key){
 if(!record.attached){
  if(location==='up'||location==='gravity')return {position:record.position,direction:location==='up'?[0,0,1]:[0,0,-1]};
  if(location==='replace')return {position:record.position,basis:record.creation.basis,approximate:'creation-marker-axes'};
  return {unsupported:'object-response-unattached-location'};
 }
 const pose=poseAt?.(record.datum,key);if(!pose)return {unsupported:'object-response-owner-unposed'};
 const named=location==='up'||location==='gravity'||location==='replace'?record.markerName:location;
 const marker=responseMarker(record.entry,named);if(!marker)return {unsupported:'object-response-marker-unexported'};
 const frame=markerFrame(pose,marker);
 if(location==='up'||location==='gravity')return {position:frame.position,direction:location==='up'?[0,0,1]:[0,0,-1]};
 return frame;
}

// Light ('ligh') and sound ('snd!') parts of an effect, each with its event's start (seconds after
// creation, the record's effectEventSchedule draw). An event with flags bit 0 creates nothing
// (as MapEffects.ReadEffect skips it). Part flags bit 1 (offset origin away from geometry) and bit
// 2 (never attached) create the part unattached (tag_test 0x14045D8D8..D9D2, byte arg 6 of
// 0x14045C580); part creation then starts the light (light_new 0x140ADC260) or the sound impulse
// (0x1404670B0 on the object node, 0x14046AB30 at a location).
export function responseEffectParts(definition,rngKey){
 const schedule=effectEventSchedule(definition,rngKey),parts=[];
 if(!schedule)return parts;
 definition.events.forEach((ev,eventIndex)=>{
  if(ev.flags&1)return;const start=schedule.events[eventIndex].start;
  (ev.parts||[]).forEach((part,partIndex)=>{if(PART_GROUPS.has(part.group))parts.push({...part,eventIndex,partIndex,start,locationName:definition.locations?.[part.location]??null,unattached:!!((part.flags??0)&6),looping:schedule.looping});});
 });
 return parts;
}
// The effect updates once per tick: a part is created on the first tick at or after its event start.
export function partCreationKey(record,part,rate=60){const tick=record.key[0]+Math.ceil(part.start*rate-1e-6);return tick===record.key[0]?record.key:[tick,0];}
// The tick a light part is first there: the effect is created on the tick after its film event and an event whose delay ends within
// a tick fires in that tick (engine recordings 12-15: plasma grenade light +1, rocket +2 for 1.5 ticks, frag +3 for 2.4 ticks, each at
// age 0). partCreationKey stays the tick its frame is read at: the object of the event may be gone on the next one.
export function partLightKey(record,part,rate=60){return [Math.ceil(record.key[0]-1e-6)+1-(record.lead||0)+Math.floor(part.start*rate+1e-6),0];}
// World frame of a part: its location's frame with the part's relative offset and orientation
// (forward = cos p cos y, cos p sin y, sin p in the location frame, as MapEffects composes
// RotationY(-pitch) * RotationZ(yaw)). Unattached effects and unattached parts keep the frame of
// their creation tick; attached parts follow the object and end with it.
export function responsePartFrame(record,part,poseAt,key,rate=60){
 const at=responseLocation(record,part.locationName,poseAt,record.attached&&part.unattached?partCreationKey(record,part,rate):key);
 if(at.unsupported)return at;
 const basis=at.basis||nativeSurfaceBasis(at.direction);if(!basis)return {unsupported:'object-response-location-basis'};
 const o=part.offset||[0,0,0],y=part.yaw||0,p=part.pitch||0,d=[Math.cos(p)*Math.cos(y),Math.cos(p)*Math.sin(y),Math.sin(p)];
 const axis=v=>[0,1,2].map(i=>basis[0][i]*v[0]+basis[1][i]*v[1]+basis[2][i]*v[2]);
 return {position:axis(o).map((v,i)=>at.position[i]+v),forward:axis(d),approximate:at.approximate||null};
}
// Sound creations of the response records for the replay mixer (replay-audio.js
// setEffectSounds): one per 'snd!' part with an effect-sounds.json definition, at its creation
// key. Fixed parts carry their creation position; attached parts carry a position per tick while
// their longest permutation can play, holding the last one if the object goes away first (what an
// attached impulse does then is untraced).
export function objectResponseSoundRecords({records,definitions,sounds,poseAt,rate=60}){
 const out=[],unresolved={},note=reason=>{unresolved[reason]=(unresolved[reason]||0)+1;};
 for(const record of records||[]){
  const definition=definitions?.get(record.effectTag.id);if(!definition)continue;
  for(const part of responseEffectParts(definition,record.rngKey)){
   if(part.group!=='snd!')continue;
   if(record.skipSounds){note('generic-effect-created-without-sounds');continue;}
   if(part.looping){note('looping-effect-sound-part');continue;}
   if(part.environment||part.camera){note('restricted-sound-part');continue;}
   const sound=sounds?.sounds?.[String(part.id)];if(!sound){note('effect-sound-not-exported');continue;}
   const key=partCreationKey(record,part,rate),first=responsePartFrame(record,part,poseAt,key,rate);
   if(first.unsupported){note(first.unsupported);continue;}
   const row={id:`${record.id}:sound:${part.eventIndex}:${part.partIndex}`,key,sound:'effect-sound:'+part.id,soundTag:part.id,datum:record.datum,tagIndex:record.tagIndex,sourceBit:record.sourceBit,
    slot:record.slot,responseKey:record.responseKey,responseType:record.responseType,position:first.position};
   if(record.attached&&!part.unattached){
    const longest=Math.max(0,...sound.variants.map(v=>sounds.samples?.[v.sample]?.duration??0)),positions=[];
    for(let t=key[0];t<=key[0]+Math.ceil(longest*rate);t++){
     const f=t===key[0]?first:responsePartFrame(record,part,poseAt,[t,0],rate);
     if(f.unsupported){row.ownerGone=t;break;}
     positions.push({key:t===key[0]?key:[t,0],position:f.position,validUntil:[t+1,0]});
    }
    positions.at(-1).validUntil=[Infinity,Infinity];row.positions=positions;
   }
   out.push(row);
  }
 }
 return {records:out,unresolved};
}
