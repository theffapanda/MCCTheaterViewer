import './native-particle-functions.js';
// Native area screen effects (area_screen_effect / 'sefc') applied to a player view.
// halo3.dll 0x1801C64E8 (tag_test 0x14053E880), called once per view render from
// 0x18028572F with the view eye (+0x08), forward (+0x14) and user index (view +0x27F4, r9d);
// the result's [0] goes to the camera update 0x1802847A8 (camera +0x284 additional stops)
// and the whole accumulator to the final composite (0x18029C058 r9 -> hue/saturation
// columns, contrast).
// First the scenario global screen effect (scenario +0x670, index +0x67C, 0x1801C6584..65BB):
// element 0's 14 values accumulated with weight 1.0, no distance/time/angle/flag tests.
// Then every live datum (data array TLS+0x2F0, 64 x 0x2C; +2 attached, +4 sefc tag, +8 age,
// +0x0C position, +0x18 object), per single_screen_effect (0x84 bytes), d = |datum - eye|:
//   skip if lifetime > 0 && lifetime < age                      (1C66C2..1C66D4)
//   flags 0x4 "first person only" / 0x8 "third person only" (tag_test strings 0x1410C3208/
//   0x1410C3220): skip unless the datum is attached (+2 == 1) to a live object; then
//   relation = 0x18028CDC0(user, object): director perspective of the user (TLS+0x188
//   +0x604 + 12*user, tag_test 0x1403FEDB0; get_camera_third_person tests == 1) must be 0
//   (first person); a weapon (object type 2) is replaced by its parent_object_index
//   (object +0x10, tag_test assert "weapon->object.parent_object_index==NONE" at 0x14037756C);
//   the result must be a biped (type 0) equal to the user's unit (player mapping +0xC8,
//   tag_test 0x1403EA720). 0x4 needs relation, 0x8 needs !relation  (1C66DE..1C6731)
//   (tag_test 14053EAD6..EADE also zeroes the weight for flags & 1; retail 0x1801C6737 has no such test)
//   skip if !(flags & 2) && d > maximum distance                   (1C673D..1C6749)
//   weight *= F_distance(clamp(d / maximum distance))              (1C674F..1C6777)
//   weight *= F_time(lifetime <= 1e-4 ? age : clamp(age / lifetime)) (1C677C..1C67BA)
//   weight *= F_angle(clamp(angle(datum - eye, forward) / pi))     (1C67BF..1C67ED, angle 0x18009F73C)
//   if weight > 0: accumulate (0x1801C6390 = Halo3FinalComposite.accumulateScreenEffect)
// F(x) is the scalar mapping evaluator 0x180250190 with range input 0.5 (tag_test
// 0x14053E987 loads 0x1413CE824 = 0.5); an empty mapping returns 0 (0x18025019D..1A0).
// The viewer substitutes its presented first-person owner (the followed track while the
// first-person view is shown) for the native user's perspective + unit pair.
const clamp01=x=>x>0?(x<1?x:1):0;
function mapping(data,x){
 if(typeof data!=='string'||!data.length)return 0;
 return globalThis.HaloNativeFunctions.evaluateTagProperty({Function:{Data:data},__enums:{InputVariable:0,RangeVariable:1}},[x,.5]);
}
// 0x18009F73C (tag_test 0x1402E7210): angle in [0, pi] between two vectors; 0 if either is zero.
function angleBetween(a,b){
 const aa=a[0]*a[0]+a[1]*a[1]+a[2]*a[2],bb=b[0]*b[0]+b[1]*b[1]+b[2]*b[2],q=aa*bb;if(q===0)return 0;
 const dot=a[0]*b[0]+a[1]*b[1]+a[2]*b[2],c=Math.max(-1,Math.min(1,2*dot*dot/q-1)),half=Math.acos(c)*.5;
 return dot<0?Math.PI-half:half;
}
// 0x18028CDC0 as seen by the viewer: datum.ownerTrackId is the biped track the datum's
// object resolves to (the object itself when it is a biped, the holder when it is a
// weapon), null when it resolves to no biped (equipment, vehicle, scenery, world),
// undefined when the producer could not determine it.
function ownerRelation(datum,view){
 if(datum.ownerTrackId===undefined)return null;
 const owner=view?.firstPersonTrackId;
 return owner!==null&&owner!==undefined&&datum.ownerTrackId!==null&&datum.ownerTrackId===owner;
}
function areaScreenEffectWeight(definition,datum,eye,forward,view={}){
 const lifetime=definition.lifetime,age=datum.age;
 if(lifetime>0&&!(lifetime>=age))return 0;
 const flags=definition.flags;
 if(flags&12){
  if(!datum.attached)return 0;
  const relation=ownerRelation(datum,view);if(relation===null)return null;
  if((flags&4)&&!relation||(flags&8)&&relation)return 0;
 }
 if(!Array.isArray(datum.position))return null;
 const delta=[0,1,2].map(i=>datum.position[i]-eye[i]),distance=Math.hypot(...delta);
 if(!(flags&2)&&distance>definition.maximumDistance)return 0;
 let weight=mapping(definition.distanceFalloff,clamp01(distance/definition.maximumDistance));
 weight*=mapping(definition.timeFalloff,lifetime<=1e-4?age:clamp01(age/lifetime));
 weight*=mapping(definition.angleFalloff,clamp01(angleBetween(delta,forward)/Math.PI));
 return weight;
}
// datums: [{position:[x,y,z], age:seconds since the datum was created, definitions:[...],
//  attached:bool, ownerTrackId}]. view: {firstPersonTrackId, globalScreenEffect:{definitions}}.
export function accumulateAreaScreenEffects(composite,datums,eye,forward,view={}){
 let screen=composite.screenEffectBase();const applied=[],unsupported=[];
 const global=view?.globalScreenEffect?.definitions?.[0];
 if(global){screen=composite.accumulateScreenEffect(screen,global.values,1);applied.push({source:view.globalScreenEffect.source||'scenario global screen effect',global:true,weight:1});}
 for(const datum of datums||[])for(const definition of datum.definitions||[]){
  const weight=areaScreenEffectWeight(definition,datum,eye,forward,view);
  if(weight===null){unsupported.push(datum.source||'area screen effect');continue;}
  if(weight>0){screen=composite.accumulateScreenEffect(screen,definition.values,weight);applied.push({source:datum.source,age:datum.age,weight});}
 }
 return {screen,applied,unsupported};
}
// The additional stops of the lasting screen effects only: the scenario's global one and those without a lifetime. A timed one (a
// detonation's flash, lifetime ~1 s) is over before the native adaptation answers it (halo3.dll 287288 moves the stops only when
// the targets of the whole delay window agree, then at most blendSpeed a step), so a seek's exposure seed must not adapt to it.
export function lastingAdditionalStops(composite,datums,eye,forward,view={}){
 const lasting=(datums||[]).map(datum=>({...datum,definitions:(datum.definitions||[]).filter(definition=>!(definition.lifetime>1e-4))}));
 return accumulateAreaScreenEffects(composite,lasting,eye,forward,view).screen[0];
}
// Eye and forward of a three.js camera in world units (forward = -Z of its orientation).
export function cameraEyeForward(camera){
 const q=camera.quaternion,x=q.x,y=q.y,z=q.z,w=q.w;
 return {eye:camera.position.toArray(),forward:[-2*(x*z+w*y),-2*(y*z-w*x),-(1-2*(x*x+y*y))]};
}
