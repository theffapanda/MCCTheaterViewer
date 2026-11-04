// Projectile origin of a unit's barrel, retail halo3.dll (sha256 b209d845...efb63).
// Barrel fire 0x1803683A0 seeds the origin with the weapon's barrel marker M: name
// 0x180364790 (barrel +0x30, else engine string id 0xD4/0xD5 for barrel 0/1, none above 1),
// read on the weapon object (its parent unit when the weapon has no model, 0x180364D98), every
// instance averaged (0x180343D74, 0x18036868E..0x1803686FD). It then calls 0x1803524B0:
//  E = unit camera position 0x1803555EC (biped eye 0x18037C394, first-person-eye.mjs)
//  D = unit aim +0x1AC (unparented unit, 0x180368B5E..B77)
//  unit def +0xF8 bit 2 "fires from camera": O = E + D*dot(M - E, D) (0x18035256A)
//  barrel +0x88 first person offset (element 0 single wield, 1/2 dual right/left hand,
//   0x180368545..572): O += D*x + L*y + U*z with L = normalize(up x D), (0,1,0) when D is
//   vertical (0x180768F90), U = normalize(D x L) (0x1803525DC..0x18035274D)
//  collision E -> O (0x1801FFD18): O = first hit (repeated at 0x180368C94).
// Barrel flag bit 3 "projectiles use weapon origin" keeps M (0x180368C44); bit 6 "projectile
// vector cannot be adjusted" skips 0x1803524B0 (0x180368997). D is the unit aim unless the unit
// is driven by another unit (+0x2A4) or its AI actor (+0x168) is in state 4 (0x180368B35..B77).
// Both shot sources take this path:
//  replicated weapon_fire (apply 0x1800910D0): the event vector only sets the desired aiming and
//   looking vectors +0x1A0/+0x1C4 (0x18035CF44); fire 0x180366858 then reads the replicated aim
//   +0x1AC. A recorded hit record for the projectile replaces the error-cone direction with
//   normalize(point - O) (0x1803695E7..0x180369648), so that projectile ends on its target.
//  the recording machine's own shots: no weapon_fire in the film; recorder-fire-simulation.js
//   re-runs them from the recorded commands.
export const UNIT_FIRES_FROM_CAMERA=1<<2,BARREL_USE_WEAPON_ORIGIN=1<<3,BARREL_VECTOR_FIXED=1<<6;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const normalize=(v,fallback=null)=>{const l=Math.hypot(...v);return l>0?v.map(x=>x/l):fallback;};
const add=(a,b,s=1)=>a.map((x,i)=>x+b[i]*s);

// 0x180364790: the barrel's own name unless 0/-1; engine ids 0xD4/0xD5 name barrels 0 and 1.
export function barrelMarkerName(barrel,barrelIndex,strings){
 if(barrel?.markerName)return barrel.markerName;
 if(barrelIndex===0)return strings?.['0xD4']??null;
 if(barrelIndex===1)return strings?.['0xD5']??null;
 return null;
}
// 0x180368545..572: 0 unless dual wielding; then 1 for the hand 0 weapon, 2 for hand 1.
export function firstPersonOffsetIndex(dualWielding,hand){return dualWielding?(hand===1?2:1):0;}
// World-space first person offset in the aim frame (0x1803525DC..0x18035274D).
export function firstPersonOffsetVector(aim,offset){
 if(!offset)return [0,0,0];
 const left=normalize([-aim[1],aim[0],0],[0,1,0]),up=normalize([aim[1]*left[2]-aim[2]*left[1],aim[2]*left[0]-aim[0]*left[2],aim[0]*left[1]-aim[1]*left[0]],[0,0,0]);
 return [0,1,2].map(i=>aim[i]*offset[0]+left[i]*offset[1]+up[i]*offset[2]);
}
// Distance of the barrel marker along the aim from the eye (the fires-from-camera projection).
export function barrelDepth(marker,eye,aim){return dot(marker.map((x,i)=>x-eye[i]),aim);}

// A shot's native firing ray, without the barrel depth. The depth only moves the origin along
// the aim (fires from camera), so `origin` (depth 0) already starts the projectile's surface
// test on the native line; contrailOrigin adds the depth.
// inputs: {eye, aim, dualWielding, hand} at the fire tick, plus the map's weapon-state.json.
export function nativeShotRay(shot,{weaponState,unitTag,eye,aim,dualWielding,hand,seated}){
 const unresolved=reason=>({status:'unresolved',reason});
 const barrel=weaponState?.weapons?.[shot.weaponTagIndex]?.fire?.barrels?.[shot.barrel||0];
 if(!barrel)return unresolved('weapon-state.json has no barrel '+(shot.barrel||0)+' for weapon '+shot.weaponTagIndex);
 if(!Array.isArray(barrel.firstPersonOffsets)||!('markerName' in barrel)||!weaponState.units)return unresolved('weapon-state.json predates the projectile origin fields (WeaponFireAssets rebuild)');
 const unit=Object.values(weaponState.units).find(u=>u.group==='bipd'&&u.tag===unitTag);
 if(!unit)return unresolved('unit definition '+unitTag+' not in weapon-state.json');
 if(seated)return unresolved('seated unit: camera position 0x1803555EC parented path not traced');
 if(barrel.flags&BARREL_VECTOR_FIXED)return unresolved('barrel flag 6: origin and vector are the marker frame (0x180368997)');
 if(barrel.flags&BARREL_USE_WEAPON_ORIGIN)return unresolved('barrel flag 3: origin is the marker point (0x180368C44)');
 if(!(unit.flags&UNIT_FIRES_FROM_CAMERA))return unresolved('unit does not fire from camera: origin is the marker point');
 const marker=barrelMarkerName(barrel,shot.barrel||0,weaponState.strings);
 if(!marker)return unresolved('barrel '+(shot.barrel||0)+' has no marker (0x180364790)');
 const direction=normalize(aim);if(!direction||!eye?.every(Number.isFinite))return unresolved('no recorded eye/aim at the fire tick');
 const index=firstPersonOffsetIndex(dualWielding,hand),offset=firstPersonOffsetVector(direction,barrel.firstPersonOffsets[index]??null);
 return {status:'resolved',eye,direction,offset,origin:add(eye,offset),marker,offsetIndex:index};
}
// Recorder shots that damaged a unit. Their film has no weapon_fire hit record; the host's
// damage_aftermath (participants [victim, attacker]) carrying the barrel projectile's impact or
// detonation damage (weapon-state.json projectileDamage) marks the attacker's latest shot of that
// weapon at or before the event. Returns Map(shot -> event).
export function recorderShotUnitHits(shots,events,weaponState){
 const byShooter=new Map(),hits=new Map();
 for(const shot of shots){let list=byShooter.get(shot.datum);if(!list)byShooter.set(shot.datum,list=[]);list.push(shot);}
 for(const list of byShooter.values())list.sort((a,b)=>a.clock-b.clock||a.order-b.order);
 for(const event of events||[]){
  const list=event.name==='damage_aftermath'?byShooter.get(event.participants?.[1]?.datum):null,definition=event.payload?.damageDefinition?.tagIndex;
  if(!list||!Number.isInteger(definition))continue;
  let match=null;
  for(const shot of list){
   if(shot.clock>event.clock||shot.clock===event.clock&&shot.order>event.order)break;
   const damage=weaponState?.weapons?.[shot.weaponTagIndex]?.projectileDamage?.[shot.barrel||0];
   if(damage&&(damage.impactDamage?.tagIndex===definition||damage.detonationDamage?.tagIndex===definition))match=shot;
  }
  if(match&&!hits.has(match))hits.set(match,event);
 }
 return hits;
}
// Direction and length from the projectile origin to a recorded hit point (0x1803695E7).
export function recordedHitSegment(origin,point){
 const delta=point.map((x,i)=>x-origin[i]),length=Math.hypot(...delta);
 return length>0?{direction:delta.map(x=>x/length),distance:length}:null;
}
// Contrail start: E + D*depth + offset, clamped to the first collision on E -> O.
// clipRay(origin, unitDirection, maximum) returns the free distance (maximum when clear).
export function contrailOrigin(ray,depth,clipRay=null){
 const target=add(add(ray.eye,ray.direction,depth),ray.offset),delta=target.map((x,i)=>x-ray.eye[i]),length=Math.hypot(...delta);
 if(!(length>0)||!clipRay)return {origin:target,clamped:false};
 const free=clipRay(ray.eye,delta.map(x=>x/length),length);
 return free<length?{origin:add(ray.eye,delta,free/length),clamped:true}:{origin:target,clamped:false};
}
