// Directional damage arrows (docs/halo3-directional-damage-flash-trace-2026-10-22.md).
// Film damage_aftermath -> client apply 140298851 -> 140A72E5A -> 140A5C460 -> damage
// response 1405B8770/1405B8B80 (halo3.dll 1803546E3 -> 1801B370C) -> directional flash
// start 1409507D0. Per frame: slot update 140953F00 (halo3.dll 1802D16B0) and the arrow
// pass 1409A93E0 (halo3.dll 1802F2E18). The blob and apply passes live in
// directional-damage-blobs.js.
export const DIRECTIONAL_DAMAGE={
 slots:4,epsilon:1e-4,
 facingCos:Math.cos(0.261799395),     // cos(15 deg), 14103DA30
 coneAngle:0.436332315,               // 25 deg, 141259D30 (halo3.dll 180846CB0)
 desiredAnglesCos:Math.cos(0.174532920),// 10 deg, 1410F0450
 sideFlipYaw:2.617993832,             // 150 deg, 141097DC0
 // 1409A93E0: quad (-40,40)x(0,40), uv 0..1, pivot (centre x, y0 + 4 * height).
 quad:{x0:-40,x1:40,y0:0,y1:40,pivotX:0,pivotY:160}
};
const TWO_PI=6.283185482,PI=3.141592741;

// 4CB1A0 / halo3.dll 1801713CC: type 0 is the clamped input; others interpolate the
// 8 x 1024 byte table at round_half_away(x*1023 - 0.1) by fmodf(x*1023, 1).
export function transitionEvaluate(table,type,input){
 const x=input<0?0:Math.min(1,input);
 if(type===0)return x;
 const v=x*1023,frac=v%1,shifted=v-0.1,index=Math.trunc(shifted+(shifted>=0?.5:-.5)),row=type*1024;
 let value=table[row+index]/255;
 if(index!==1023)value=table[row+index+1]/255*frac+(1-frac)*value;
 return Math.max(0,value)<1?(value>0?value:0):1;
}
// 36F150: trunc(seconds * tick rate + sign * 0.5).
export function secondsToTicks(seconds,rate){const v=seconds*rate;return Math.trunc(v+(v>=0?.5:-.5));}

const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
// 2E8CC0 / 2F4F70: yaw = atan2(y, x), pitch = atan2(z, |xy|) and back.
const euler=v=>[Math.atan2(v[1],v[0]),Math.atan2(v[2],Math.hypot(v[0],v[1]))];
const fromEuler=([yaw,pitch])=>[Math.cos(yaw)*Math.cos(pitch),Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch)];

// 9A8AA0 (halo3.dll 1802F2804): clamp target into a cone around viewplane in euler space.
// desiredAngles replaces the viewplane angles when the target lies within 10 deg of them;
// side is the per-slot +0x68 hysteresis value.
export function chudConeClamp(target,viewplane,desiredAngles,cone,side){
 const t=euler(target);let v=euler(viewplane);
 if(desiredAngles&&dot(fromEuler(desiredAngles),target)>DIRECTIONAL_DAMAGE.desiredAnglesCos)v=desiredAngles;
 let dyaw=t[0]-v[0];
 if(dyaw>=PI)dyaw-=TWO_PI;
 if(-PI>=dyaw)dyaw+=TWO_PI;
 const dpitch=t[1]-v[1];
 let nextSide=side;
 if(side!==undefined){
  let adjusted=dyaw;
  if(Math.abs(dyaw)>DIRECTIONAL_DAMAGE.sideFlipYaw){
   if(side>0&&0>dyaw)adjusted=dyaw+TWO_PI;
   else if(0>side&&dyaw>0)adjusted=dyaw-TWO_PI;
  }
  nextSide=adjusted>0?1:-1;dyaw=adjusted;
 }
 const r=Math.hypot(dyaw,dpitch);
 if(!(r>cone))return {vector:[...target],side:nextSide};
 const k=cone/r;
 return {vector:fromEuler([v[0]+dyaw*k,v[1]+dpitch*k]),side:nextSide};
}

const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
// Shield the response class is chosen from: halo3.dll 0x1801B3953 reads unit +0xF8 when the response starts, and the hit's
// own vitality update is already in by then. The film keys that row a few orders AFTER the hit in the same tick, so the
// lookup goes by tick, not by order. Engine recording (Assembly asq_descent_4127F544 owner): the hit keyed 1728 empties the
// shield, unit +0xF8 is 1.0 at tick 1728 and 0.0 at 1729 (events apply at key + 1), and the screen tint is the red
// unshielded class of small_screen_flash; the order-exact lookup picked the teal shielded class.
const shieldAt=(track,key)=>(track?.vitality||[]).filter(s=>s.shield&&s.key[0]<=key[0]).at(-1)?.shield.value;

// Damage-response starts for one victim lifetime, oldest first.
export function directionalDamageStarts({events,track,map,rate}){
 const starts=[],unsupported=new Set();
 if(!track?.datum||!map)return {starts,unsupported:['missing-map-damage-responses']};
 for(const event of events||[]){
  if(event?.name!=='damage_aftermath'||!Number.isFinite(event.clock))continue;
  if(event.participants?.find(p=>p.index===0)?.datum!==track.datum)continue;
  const key=[event.clock,event.order??0];
  if(Array.isArray(track.start)&&!before(track.start,key)||Array.isArray(track.end)&&!before(key,track.end))continue;
  const p=event.payload||{};
  // 1405B89D3: without damage flag bit 3 (event +0x34 -> damage_data +4) no flash starts.
  if(!p['field34.bit3'])continue;
  const tag=p.damage?.damageTagIndex??p.damageDefinition?.tagIndex;
  if(!Number.isInteger(tag)||!(String(tag) in map.effects)){unsupported.add('unknown-damage-effect');continue;}
  const responseIndex=map.effects[tag]??map.defaultResponse,response=map.responses[responseIndex];
  if(!response){unsupported.add('missing-damage-response');continue;}
  // 1405B8C16: shield vitality (+0xF8) > 0 takes the first class that is not type 1.
  // A life's shield rows start with its first change, keyed just after the hit that caused it, so the first hit of
  // a life has no earlier row: the shield is still what the life started with, full. Skipping those hits left out
  // 14 of the recording player's 255 in film 6eef7f40 (halo3.dll's camera rolled 0.40 deg from the bullet keyed
  // 5693; the viewer showed nothing until the next one).
  const recorded=shieldAt(track,key),shield=Number.isFinite(recorded)?recorded:1;
  const excluded=shield>0?1:0,classIndex=response.classes.findIndex(c=>c[0]!==excluded),c=response.classes[classIndex];
  if(!c)continue;
  const [,,duration,fadeFunction,size,inner,outer]=c,eps=DIRECTIONAL_DAMAGE.epsilon;
  // 1409507D0 start gates.
  if(!(size>eps)||!(duration>eps)||!(Math.max(inner,outer)>eps))continue;
  // 140A5C755: a unit attacker other than the victim makes the engine use its weapon's
  // position, which films do not carry; the recorded damage direction stands in.
  const direction=p['field0a.present']&&Array.isArray(p.field0c?.direction)?p.field0c.direction:[0,0,0];
  // Slot +44 size, +4C inner, +50 outer feed the blob pass (directional-damage-blobs.js).
  const attacker=event.participants?.find(q=>q.index===1)?.datum??null;
  starts.push({key,ticks:secondsToTicks(duration,rate),fadeFunction,direction,recordedDirection:direction,response:response.name,classIndex,size,inner,outer,
   attacker,attackerWeaponPositionRequired:!p['field34.bit2']&&!p['field08.none']&&attacker!==null&&attacker!==track.datum});
 }
 starts.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 return {starts,unsupported:[...unsupported]};
}

// 140A5C755..140A5C839 (H3EK tag_test): a hit from a unit other than the victim (damage flag bit 2 clear) replaces the recorded
// direction with normalize(C - M), sampled when the damage applies: C = the viewing user's observer camera position (4E0CB0 user
// record +0x114, via 4E0D20), M = the attacker's current weapon (unit +0x262 slot -> +0x268) barrel 0 origin (A89F20: barrel +0x30
// marker, else engine string 0xD4, every instance averaged). Films carry neither point, so the page supplies them from the presented
// frame: muzzleOf(attackerDatum, key) -> [x,y,z] | null, cameraPosition. A start is sampled once at its hit (presented clock = key or
// key + 1: events apply at key + 1) and kept; a start first seen later (a seek into a live slot) takes the current frame's points
// (muzzle.exact = false) until a pass through its hit replaces them. Without a muzzle the recorded direction stays (stand-in).
export function applyAttackerMuzzleDirections(starts,now,{cameraPosition,muzzleOf}){
 const out={resolved:0,late:0,unresolved:0};
 if(!Array.isArray(cameraPosition)||typeof muzzleOf!=='function')return out;
 for(const s of starts||[]){
  if(!s.attackerWeaponPositionRequired||!(now>=s.key[0]&&now<s.key[0]+s.ticks))continue;
  const exact=now<=s.key[0]+1;
  if(s.muzzle&&(s.muzzle.exact||!exact)){if(s.muzzle.exact)out.resolved++;else out.late++;continue;}
  const m=muzzleOf(s.attacker,s.key);
  if(!m||!m.every(Number.isFinite)){out.unresolved++;continue;}
  const d=[cameraPosition[0]-m[0],cameraPosition[1]-m[1],cameraPosition[2]-m[2]],l=Math.hypot(...d);
  if(!(l>1e-6)){out.unresolved++;continue;}
  s.direction=d.map(x=>x/l);s.muzzle={exact,at:now,point:m};if(exact)out.resolved++;else out.late++;
 }
 return out;
}

// Slot state through `now`, then the per-frame update for live slots.
// `memory` keeps each slot's +0x68 side value across frames (reset it on seeks). The
// start 1409507D0 never clears it, so a reused slot inherits its previous value.
export function directionalDamageSlots(starts,now,order=Infinity){
 const slots=Array.from({length:DIRECTIONAL_DAMAGE.slots},(_,i)=>({index:i,start:0,end:0,fadeFunction:0,direction:[0,0,0]}));
 for(const s of starts){
  if(!before(s.key,[now,order]))break;
  // 1409507D0: replace the oldest start; ties go to the later slot.
  let best=0;for(let i=1;i<slots.length;i++)if(slots[i].start<=slots[best].start)best=i;
  Object.assign(slots[best],{start:s.key[0],end:s.key[0]+s.ticks,fadeFunction:s.fadeFunction,direction:s.direction,source:s});
 }
 return slots;
}
export function sampleDirectionalArrows({starts,table,now,order=Infinity,forward,up,desiredForward=forward,memory=null}){
 const slots=directionalDamageSlots(starts,now,order);
 const right=cross(forward,up),desired=desiredForward?euler(desiredForward):null,arrows=[];
 for(const slot of slots){
  if(!(slot.end>now))continue;
  const t=(now-slot.start)/(slot.end-slot.start),fade=transitionEvaluate(table,slot.fadeFunction,1-t);
  const d=dot(slot.direction,forward),facing=-DIRECTIONAL_DAMAGE.facingCos>d?0:Math.min(d+1,1),intensity=fade*facing;
  if(!(intensity>0))continue;
  const {vector:o,side}=chudConeClamp(slot.direction.map(v=>-v),forward,desired,DIRECTIONAL_DAMAGE.coneAngle,memory?.get(slot.index)??0);
  memory?.set(slot.index,side);
  // 140954289..14095432D: angle = -atan2(-(f x u).o, u.o).
  const angle=-Math.atan2(-dot(right,o),dot(up,o));
  arrows.push({slot:slot.index,angle,intensity,fade,facing,start:slot.start,end:slot.end,response:slot.source.response,
   directionStandIn:slot.source.attackerWeaponPositionRequired&&!slot.source.muzzle,muzzleExact:slot.source.muzzle?.exact??null});
 }
 return arrows;
}
