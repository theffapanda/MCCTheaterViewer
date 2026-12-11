// Weapon range overlay (proof of concept, 12-08). Pure: records are a function of the shot inputs
// and assets, so seek is an exact rebuild.
//
// Native rule (halo3.dll b209d845):
//  - Projectile update 0x180385860 adds each step's length to object +0x1B0 (distance travelled).
//    When travelled + step passes definition +0x118 (maximum range, non-zero) the step is cut to
//    the remainder and the projectile's end state is raised (0x180387E68, level 1).
//  - Impact 0x180387EA8 (0x180388025): only definitions with flag bit 4 (damage scales based on
//    distance: shotgun, mauler) scale damage, by 1 - distance / damage range upper bound. Every
//    other projectile does full damage up to its maximum range.
// So a round's reach is its barrel's projectile maximum range, one counter per projectile: each
// round of a burst ends on its own.
//
// Not native here: the ray is the pre-spread fire direction (error cone draw unvalidated), and an
// object hit is placed where the target's recorded position projects on that ray.
const finite3=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const EPSILON=1e-3;

// clipDistance(origin, direction, maximum) -> free distance along the ray (maximum when clear).
// targetPosition: world position of the object the film says this round hit, or null.
// recordedHit: the film says the round hit an object; without a target position the ray is drawn
// to its free distance and flagged targetUnresolved (it is never classed as expired).
export function shotRangeRecord(shot,barrel,{clipDistance=null,targetPosition=null,recordedHit=false}={}){
 const range=barrel?.maximumRange;
 if(!(range>0)||!Number.isFinite(range)||!finite3(shot?.origin)||!finite3(shot?.direction))return null;
 const length=Math.hypot(...shot.direction);if(!(length>0))return null;
 const origin=shot.origin.slice(),direction=shot.direction.map(x=>x/length);
 const at=d=>origin.map((x,i)=>x+direction[i]*d);
 let free=range;
 if(clipDistance){const d=clipDistance(origin,direction,range);if(Number.isFinite(d)&&d>=0)free=Math.min(range,d);}
 let distance,outcome,inconsistent=false,targetUnresolved=false;
 if(finite3(targetPosition)){
  // The film recorded this hit, so the round reached the object inside its range.
  const along=targetPosition.reduce((sum,x,i)=>sum+(x-origin[i])*direction[i],0);
  inconsistent=!(along>0)||along>range+EPSILON;
  distance=Math.min(range,Math.max(0,along));outcome='object';
 }else if(recordedHit){distance=free;outcome='object';targetUnresolved=true;}
 else if(free<range-EPSILON){distance=free;outcome='surface';}
 else{distance=range;outcome='expired';}
 return {key:[shot.clock,shot.order??0],lifetime:shot.lifetime??null,weaponTagIndex:shot.weaponTagIndex??null,origin,direction,range,distance,end:at(distance),outcome,inconsistent,targetUnresolved,approximate:shot.approximate!==false};
}

const RAY=[.49,.86,1],EXPIRED=[1,.42,.37],RING=[1,.84,.43];
function perpendiculars(direction){
 const seed=Math.abs(direction[2])<.9?[0,0,1]:[1,0,0];
 const a=[direction[1]*seed[2]-direction[2]*seed[1],direction[2]*seed[0]-direction[0]*seed[2],direction[0]*seed[1]-direction[1]*seed[0]],al=Math.hypot(...a),u=a.map(x=>x/al);
 return [u,[direction[1]*u[2]-direction[2]*u[1],direction[2]*u[0]-direction[0]*u[2],direction[0]*u[1]-direction[1]*u[0]]];
}

// Schematic states for HaloProjectiles.mesh: one ray per round, a cross where a round ended at
// its maximum range. `shots` is sorted by clock; resolve(shot) -> shotRangeRecord or null.
export function shotRangeStates(shots,clock,order,resolve,{rate=60,seconds=.8,cross=.35}={}){
 const duration=seconds*rate,states=[];let lo=0,hi=shots?.length||0;
 while(lo<hi){const mid=(lo+hi)>>>1;if(shots[mid].clock<=clock)lo=mid+1;else hi=mid;}
 for(let i=lo-1;i>=0&&clock-shots[i].clock<duration;i--){
  const shot=shots[i];if(shot.clock===clock&&(shot.order??0)>order)continue;
  const record=resolve(shot);if(!record)continue;
  const fade=1-(clock-shot.clock)/duration,expired=record.outcome==='expired',tint=(expired?EXPIRED:RAY).map(v=>v*(.25+.75*fade));
  states.push({tracer:true,halfWidth:.03,range:record,position:record.end,trail:[record.origin,record.end],color:tint});
  if(expired){
   const [u,v]=perpendiculars(record.direction);
   for(const [a,b]of [[1,1],[1,-1]]){
    const offset=u.map((x,j)=>(x*a+v[j]*b)*cross);
    states.push({tracer:true,halfWidth:.03,position:record.end,trail:[record.end.map((x,j)=>x-offset[j]),record.end.map((x,j)=>x+offset[j])],color:tint});
   }
  }
 }
 return states;
}

// Horizontal circle at a weapon's maximum range around its holder.
export function rangeRingState(center,range,segments=96){
 if(!finite3(center)||!(range>0)||!Number.isFinite(range))return null;
 const trail=[];for(let i=0;i<=segments;i++){const angle=i*Math.PI*2/segments;trail.push([center[0]+range*Math.cos(angle),center[1]+range*Math.sin(angle),center[2]]);}
 return {tracer:true,halfWidth:.03,position:center,trail,color:RING,rangeRing:range};
}

export function countOutcomes(records){
 const counts={object:0,surface:0,expired:0,inconsistent:0,targetUnresolved:0};
 for(const record of records||[]){if(!record)continue;counts[record.outcome]++;if(record.inconsistent)counts.inconsistent++;if(record.targetUnresolved)counts.targetUnresolved++;}
 return counts;
}

// Shot cone view (12-08): each round of a burst is recorded with its own muzzle position and aim direction; the
// barrel's "error angle" bounds (weapon tag, degrees) are the spread around that aim. One cone per round: apex at the muzzle,
// axis along the recorded aim, cut where the round ended (object, map surface, or the projectile's maximum range).
// Not traced in halo3.dll yet: whether the tag angle is the cone's half angle (drawn so) and where between the two bounds
// each round of a burst sits, so both bounds are drawn (outer rim = upper bound, inner rim = lower bound).
// Per weapon tag path, per barrel: the barrel's "error angle" bounds in degrees (H3EK tool.exe export-tag-to-xml of every weapon
// tag in animated/weapon-definitions.json, 12-08). [0,0] = no spread in the weapon tag: the round is drawn as a line only (the
// shotgun is one of these: its pellet spread is not in the weapon or projectile tag fields read here).
export const BARREL_ERROR_DEGREES={
 "objects\\characters\\flood_ranged\\weapon\\flood_ranged_weapon":[[0,0]],
 "objects\\characters\\hunter\\hunter_particle_cannon\\hunter_particle_cannon":[[0,0]],
 "objects\\characters\\monitor\\weapons\\monitor_beam\\monitor_beam":[[0,0]],
 "objects\\characters\\monitor\\weapons\\welder\\monitor_welder":[[0,0]],
 "objects\\characters\\sentinel_aggressor\\weapons\\welder\\sentinel_aggressor_welder":[[0,0]],
 "objects\\equipment\\autoturret\\autoturret_beam":[[0,0]],
 "objects\\giants\\scarab\\turrets\\head_turret\\scarab_head_turret":[[0,0]],
 "objects\\giants\\scarab\\turrets\\main_turret\\main_turret":[[0,0]],
 "objects\\levels\\dlc\\chillout\\mon_defender_integrated\\mon_defender_integrated":[[0,1]],
 "objects\\levels\\dlc\\sandbox\\sandbox_defender\\sandbox_defender":[[0,0],[0,0]],
 "objects\\levels\\dlc\\sidewinder\\hornet_lite\\weapon\\hornet_lite":[[0.05,1],[0.25,0.25]],
 "objects\\levels\\multi\\cyberdyne\\security_camera\\security_camera":[[0,0],[0,0]],
 "objects\\levels\\multi\\shrine\\behemoth\\weapon\\behemoth_chaingun_turret":[[0.25,0.75]],
 "objects\\levels\\multi\\shrine\\behemoth\\weapon\\behemoth_horn":[[0,0]],
 "objects\\levels\\multi\\shrine\\shrine_defender\\shrine_defender_minelayer":[[0.5,0.5],[0.35,0.35]],
 "objects\\levels\\multi\\snowbound\\cov_defender\\weapon\\cov_defender_integrated":[[0,1]],
 "objects\\vehicles\\banshee\\weapon\\banshee_gun":[[0.1,0.1],[0,0]],
 "objects\\vehicles\\brute_chopper\\weapon\\chopper_gun":[[0.35,0.5]],
 "objects\\vehicles\\ghost\\weapon\\ghost_gun":[[0.1,0.1]],
 "objects\\vehicles\\hornet\\weapon\\hornet_missile":[[0.05,0.25],[0.25,0.25]],
 "objects\\vehicles\\mauler\\anti_infantry\\weapon\\anti_infantry":[[0.5,1.25]],
 "objects\\vehicles\\mongoose\\weapon\\mongoose_horn":[[0,0]],
 "objects\\vehicles\\pelican\\pelican_rocket_pod\\weapon\\pelican_rocket_pod":[[0.5,0.5]],
 "objects\\vehicles\\phantom\\plasma_turret\\weapons\\phantom_turret":[[1,1.5]],
 "objects\\vehicles\\scorpion\\turrets\\anti_infantry\\weapon\\anti_infantry_turret":[[0.25,0.75]],
 "objects\\vehicles\\scorpion\\turrets\\cannon\\weapon\\cannon_turret":[[0,0]],
 "objects\\vehicles\\shade\\weapon\\shade_turret":[[0.1,0.1]],
 "objects\\vehicles\\warthog\\turrets\\chaingun\\weapon\\chaingun_turret":[[0.25,0.75]],
 "objects\\vehicles\\warthog\\turrets\\gauss\\weapon\\gauss_turret":[[0.1,0.1]],
 "objects\\vehicles\\warthog\\weapon\\warthog_horn":[[0,0]],
 "objects\\vehicles\\wraith\\turrets\\anti_air\\anti_air_turret":[[0,0]],
 "objects\\vehicles\\wraith\\turrets\\anti_infantry\\weapon\\wraith_anti_infantry_turret":[[0.5,1.25]],
 "objects\\vehicles\\wraith\\turrets\\mortar\\mortar_turret":[[0,0]],
 "objects\\weapons\\pistol\\automag\\automag":[[0,0]],
 "objects\\weapons\\pistol\\excavator\\excavator":[[0,0]],
 "objects\\weapons\\pistol\\magnum\\magnum":[[0.5,0.5]],
 "objects\\weapons\\pistol\\needler\\needler":[[0,3]],
 "objects\\weapons\\pistol\\plasma_pistol\\plasma_pistol":[[0,0],[0,0]],
 "objects\\weapons\\rifle\\assault_rifle\\assault_rifle":[[0.1,3]],
 "objects\\weapons\\rifle\\battle_rifle\\battle_rifle":[[0.15,0.5]],
 "objects\\weapons\\rifle\\beam_rifle\\beam_rifle":[[0.5,0.5]],
 "objects\\weapons\\rifle\\covenant_carbine\\covenant_carbine":[[0.3,0.6]],
 "objects\\weapons\\rifle\\plasma_rifle\\plasma_rifle":[[0.5,1.25]],
 "objects\\weapons\\rifle\\plasma_rifle_red\\plasma_rifle_red":[[1.25,2]],
 "objects\\weapons\\rifle\\shotgun\\shotgun":[[0,0]],
 "objects\\weapons\\rifle\\smg\\smg":[[1.25,2.75]],
 "objects\\weapons\\rifle\\smg_silenced\\smg_silenced":[[0.25,5.5]],
 "objects\\weapons\\rifle\\sniper_rifle\\sniper_rifle":[[0.5,0.5]],
 "objects\\weapons\\rifle\\spike_rifle\\spike_rifle":[[0.5,1.25]],
 "objects\\weapons\\support_high\\flak_cannon\\flak_cannon":[[0,0.05]],
 "objects\\weapons\\support_high\\rocket_launcher\\rocket_launcher":[[0,0]],
 "objects\\weapons\\support_high\\spartan_laser\\spartan_laser":[[0,0],[0,0]],
 "objects\\weapons\\support_high\\spartan_laser\\spartan_laser_overloaded":[[0,0],[0,0]],
 "objects\\weapons\\support_low\\brute_shot\\brute_shot":[[0.4,0.4]],
 "objects\\weapons\\support_low\\sentinel_gun\\sentinel_gun":[[0,0]],
 "objects\\weapons\\turret\\flamethrower\\flamethrower":[[0,0.5]],
 "objects\\weapons\\turret\\machinegun_turret\\machinegun_turret":[[1,2]],
 "objects\\weapons\\turret\\machinegun_turret\\machinegun_turret_integrated":[[0.3,0.7]],
 "objects\\weapons\\turret\\missile_pod\\missile_pod":[[0.4,0.4],[0.4,0.4]],
 "objects\\weapons\\turret\\missile_pod\\missile_pod_integrated":[[0.4,0.4],[0.4,0.4]],
 "objects\\weapons\\turret\\plasma_cannon\\plasma_cannon":[[1,2]],
 "objects\\weapons\\turret\\plasma_cannon\\plasma_cannon_integrated":[[0.3,0.7]]
};
const ROUND_COLORS=[[.35,.85,1],[1,.85,.3],[1,.45,.8]];
// errorOf(shot) -> [lower, upper] degrees or null (weapon not shown). burstGap: ticks between rounds of one burst at most.
export function burstConeStates(shots,clock,order,resolve,errorOf,{rate=60,seconds=1,segments=20,burstGap=6}={}){
 const duration=seconds*rate,states=[];let lo=0,hi=shots?.length||0;
 while(lo<hi){const mid=(lo+hi)>>>1;if(shots[mid].clock<=clock)lo=mid+1;else hi=mid;}
 for(let i=lo-1;i>=0&&clock-shots[i].clock<duration;i--){
  const shot=shots[i];if(shot.clock===clock&&(shot.order??0)>order)continue;
  const error=errorOf(shot);if(!error)continue;const record=resolve(shot);if(!record||!(record.distance>0))continue;
  // The round's place in its burst: earlier rounds of the same shooter and weapon, each within burstGap ticks of the next.
  let index=0,last=shot.clock;for(let k=i-1;k>=0&&last-shots[k].clock<=burstGap;k--){const p=shots[k];if(p.datum===shot.datum&&p.weaponTagIndex===shot.weaponTagIndex){index++;last=p.clock;}}
  const fade=.3+.7*(1-(clock-shot.clock)/duration),expired=record.outcome==='expired',color=ROUND_COLORS[index%ROUND_COLORS.length].map(v=>v*fade);
  const [u,v]=perpendiculars(record.direction),rimAt=degrees=>{const radius=record.distance*Math.tan(degrees*Math.PI/180),rim=[];for(let s=0;s<=segments;s++){const a=s*Math.PI*2/segments,c=Math.cos(a)*radius,d=Math.sin(a)*radius;rim.push(record.end.map((x,j)=>x+u[j]*c+v[j]*d));}return rim;};
  const endColor=expired?EXPIRED.map(x=>x*fade):color;
  if(!(error[1]>0)){states.push({tracer:true,halfWidth:.02,range:record,position:record.end,trail:[record.origin,record.end],color:endColor,round:{index,expired,degrees:error}});continue;}
  const outer=rimAt(error[1]),inner=rimAt(error[0]);
  states.push({tracer:true,halfWidth:.02,range:record,position:record.end,trail:[record.origin,record.end],color,round:{index,expired,degrees:error},cone:{origin:record.origin,rim:outer,index,expired,alpha:.14*fade,degrees:error}});
  states.push({tracer:true,halfWidth:.02,position:record.end,trail:outer,color:endColor});
  if(error[0]>0)states.push({tracer:true,halfWidth:.02,position:record.end,trail:inner,color:endColor});
 }
 return states;
}
