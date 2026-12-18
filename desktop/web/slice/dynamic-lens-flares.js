import {nativeSurfaceBasis,nativeSurfaceDirection} from './native-surface-effects.js';
import {effectEventSchedule} from './native-impact-effects.js';

// Dynamic lens flare submissions (11-28) for slice/lens-flares.js submit(), from the impact-dispatch effect definitions
// (definitions[].events[].parts, group 'lens') and their lens definitions (weaponLensFlares, MapEffects.cs).
//
// Effect 'lens' parts, halo3.dll 0x1801536D8 (effect update, per user): for each active event instance of the effect
// (instance +0xC elapsed, +0x10 duration; +2 bit 2 skips it) and each of its event's parts of type 'lens' (+0x10, tag +0x1C),
// one submit 0x18029678C per location instance of the part's location (+4): source 0, position = location origin,
// direction = location forward, identity (part index << 3) + instance, marker scale 1, colour white,
// input = 1 x scale A [effect +0x4C] when the part's A scales (+0x58) bit 5 x scale B [+0x50] when its B scales (+0x5C) bit 5,
// age = elapsed / duration when the duration is non-zero, then input x= 1 - transition(lens falloff function +0x40, age)
// (0x1801713CC); first-person flag = location word +2 <= -2 (a first-person location).
// Viewer stand-ins (not traced to parity): the event window comes from effectEventSchedule (the same draw the particles use);
// only the first run of an event is submitted (looping restarts are not followed); a part's camera mode (+0xB) gates first-
// and third-person locations as the particle view gate does.
const LOOKBACK_TICKS=600;
const partsCache=new WeakMap();
export function effectLensParts(definition){
 if(!definition)return [];let parts=partsCache.get(definition);
 if(!parts){parts=[];(definition.events||[]).forEach((ev,eventIndex)=>(ev.parts||[]).forEach((part,partIndex)=>{if(part.group==='lens'&&Number.isInteger(part.id))parts.push({eventIndex,partIndex,part});}));partsCache.set(definition,parts);}
 return parts;
}
// The lens definitions (weaponLensFlares) by tag index, for the falloff function.
export function lensDefinitionTable(dispatch){
 const list=dispatch?.weaponLensFlares;if(!Array.isArray(list))return new Map();
 return new Map(list.filter(f=>f&&!f.unsupported).map(f=>[f.tagIndex,f]));
}
// Records with key[0] in (clock - lookback, clock], key-sorted.
function recentRecords(records,clock,order){
 let hi=records.length;while(hi>0&&(records[hi-1].key[0]>clock||records[hi-1].key[0]===clock&&records[hi-1].key[1]>order))hi--;
 let lo=hi;while(lo>0&&clock-records[lo-1].key[0]<=LOOKBACK_TICKS)lo--;
 return records.slice(lo,hi);
}
// place(record, definition, part) -> [{position, forward, firstPerson}] (one per location instance) or null.
export function effectLensSubmissions({scene,clock,order=Infinity,place,lensDefinitions,transition,prefix,unresolved}){
 const out=[],records=scene?.timeline?.records;if(!records?.length||!scene.definitions)return out;
 for(const record of recentRecords(records,clock,order)){
  const definition=scene.definitions.get(record.effectTag?.id),parts=effectLensParts(definition);if(!parts.length)continue;
  const schedule=effectEventSchedule(definition,record.rngKey);if(!schedule)continue;
  if(schedule.looping)unresolved?.add('lens-part-looping-effect-first-run-only');
  // The effect is created on the tick after its film event; an event whose delay ends within a tick starts in that tick (the rule of
  // object-response-effects.js partLightKey).
  const ticks=clock-Math.ceil(record.key[0]-1e-6)-1+(record.lead||0);
  for(const {eventIndex,partIndex,part}of parts){
   const lens=lensDefinitions.get(part.id),event=schedule.events[eventIndex];if(!lens||!event)continue;
   const elapsed=(ticks-Math.floor(event.start*60+1e-6))/60,duration=event.duration;
   if(elapsed<0||(duration>0?elapsed>=duration:elapsed>=1/60))continue;
   let input=1;
   if(part.aScales&0x20){if(Number.isFinite(record.scaleA))input*=record.scaleA;else unresolved?.add('lens-part-scale-a');}
   if(part.bScales&0x20){if(Number.isFinite(record.scaleB))input*=record.scaleB;else unresolved?.add('lens-part-scale-b');}
   let age=elapsed;
   if(duration>0){age=elapsed/duration;input*=1-transition(lens.falloffFunction,age);}
   const locations=place(record,definition,part);if(!locations){unresolved?.add('lens-part-location');continue;}
   locations.forEach((l,instance)=>{if(!l)return;
    out.push({key:`0:${prefix}:${record.id}:${eventIndex}:${(partIndex<<3)+instance}`,tagIndex:part.id,source:0,owner:record.trackId??null,position:l.position,direction:l.forward,input,age,scale:1,firstPerson:!!l.firstPerson});});
  }
 }
 return out;
}
// Impact records on the map: the location basis the particles use (nativeSurfaceDirection of the location name).
// A type 6 (projectile_object_impact_effect) creation is relative to the hit object's node: placed by that node's world
// matrix as the impact particles place theirs (native-impact-scene.js resolveLayer), e.g. a stuck plasma grenade's detonation
// started effect (type 6 with field38, 0x38B2A0; the projectile_attached apply 0x38B77C only sets timers).
export function impactLensPlace(record,definition,part,objectNodeWorld=null){
 if(record.positionSpace!=='map'){
  const node=record.eventType===6&&typeof objectNodeWorld==='function'?objectNodeWorld(record.sourceObjectId,record.node,record.key):null;
  if(!node)return null;const [x,y,z]=record.position,e=node;
  record={...record,position:[e[0]*x+e[4]*y+e[8]*z+e[12],e[1]*x+e[5]*y+e[9]*z+e[13],e[2]*x+e[6]*y+e[10]*z+e[14]],positionSpace:'map'};
 }
 // A unit's own effect at its named marker (animation effect records; shield depleted effect at "body"): the posed marker's
 // point and X axis (preview.js resolveMeleeStrikePoints), nothing until it is posed.
 if(record.markerName&&definition.locations?.[part.location]===record.markerName){const posed=record.attached??record.strikePoint;
  return posed?.point&&posed.direction?[{position:posed.point.slice(),forward:posed.direction.slice(),firstPerson:false}]:null;}
 const basis=nativeSurfaceBasis(nativeSurfaceDirection(record,definition.locations?.[part.location]));if(!basis)return null;
 return [{position:record.position.slice(),forward:basis[0],firstPerson:false}];
}
// Firing records: the weapon marker the part's location names; first person for the presented first-person owner.
export function firingLensPlace(context){
 return (record,definition,part)=>{
  if(record.trackId===null||record.trackId===undefined||record.attach?.markerIndex!==null&&record.attach?.markerIndex!==undefined)return null;
  const name=definition.locations?.[part.location];if(!name)return null;
  const firstOwner=record.trackId===context.firstPersonTrackId,camera=part.camera??0;
  if(camera===1&&!firstOwner||camera===2&&firstOwner)return [];
  const matrix=context.markerWorld?.(record.trackId,name,firstOwner?'first':'third',context.markerFrame,{weaponTagIndex:record.weaponTagIndex,weaponSlot:record.weaponSlot,creationKey:record.key});
  if(!matrix)return null;const e=matrix.elements,l=Math.hypot(e[0],e[1],e[2]);if(!(l>0))return null;
  return [{position:[e[12],e[13],e[14]],forward:[e[0]/l,e[1]/l,e[2]/l],firstPerson:firstOwner}];
 };
}
