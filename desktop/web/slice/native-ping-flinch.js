// Living-hit flinch (s_ping), halo3.dll MCC retail b209d845.
//  Trigger: a damage_aftermath event whose ping type (event +0x44, damage data +0x4C) is > 0
//   posts unit action request 7 (0x1803547B4 -> 0x379C44, table 0x180814E60) to 0x1803B5378.
//   Playback clients apply the event too (0x180084DB1 / 0x180084DD5 -> 0x1803736D4).
//  0x1803B5378: ping 2 (hard) first tries the graph's h_ping label on slot 0 and drops to ping 1
//   when the graph has none (0x1803B5740); the Spartan graph has no h_ping. Ping 1 asks 0x38D5DC for
//   action type 0x41 on slot mask 2 and, if a ping (task type 0x21) is already playing, restarts only
//   once that channel's frame/30 >= unit def +0x164 (soft ping interrupt time; mp_masterchief: 0).
//   Pings 3..7 are death pings (corpse-ragdoll-gate.js).
//  Side: angle = acos(d.f) negated when (d x f).up < 0 (0x18009F8B0, unit forward +0x5C, up +0x68):
//   |angle| < pi/4 -> back (3), > 2.15984 -> front (0), else left (1) if positive, right (2).
//   No direction (request +0x14 clear) leaves the angle 0 -> back. Region = damage part
//   (event +0x40 = part + 1; NONE -> 0).
//  0x1803DFFE8 (request 0x21) -> 0x38F8E8: slot 1 (manager overlay channel 2) -> 0x22E628 ->
//   0x22E384: for each side in the side chain 7FC2D0 [1,3,0,2], each region in the region chain
//   7FC2D8, each graph route (26F250), the route's death-and-damage "s_ping" entry
//   directions[side][region]. Then 0x231354 picks the variant (selection flags 0x1D, bit 16
//   set; 2324F4) and 0x22DBAC -> 26D338 starts the channel at frame 0, speed 1.
//  Composition 0x18022FC10: overlay channels are applied in order after the base channels and
//   before the blend screens. A task overlay channel carries no interpolator (+0x0F = 0xFF, set
//   only by the channel initializers 0x18026AF84 / 0x18026AEA4), so the clip applies at full
//   weight for its whole length; the authored overlay itself eases in and out.
//  Not reproduced: the variant draw uses the unit graph manager's TLS550 stream (bound with
//   useTls at 22D750 / 342274), which a film does not record; a stand-in seed per event goes
//   through the native threshold walk. The 0x38D5DC readiness test against other tasks on slot 1
//   (a higher-priority full-body task blocks the ping) needs native task state the viewer does
//   not keep for third-person bodies.
const f=Math.fround;
const BACK_LIMIT=f(.785398),FRONT_LIMIT=f(2.15984);
const SIDE_FALLBACK=Object.freeze([1,3,0,2]),REGION_FALLBACK=Object.freeze([2,0,1,1,3,0,5,1,7,0,9]);
const ANY='any';
export const NATIVE_PING_SIDES=Object.freeze(['front','left','right','back']);

export function nativePingSide(direction,facing){
 if(!Array.isArray(direction)||!Number.isFinite(facing))return 3;
 const length=Math.hypot(direction[0],direction[1],direction[2]);if(!(length>0))return 3;
 const d=direction.map(v=>v/length),fx=Math.cos(facing),fy=Math.sin(facing);
 const angle=Math.acos(Math.max(-1,Math.min(1,d[0]*fx+d[1]*fy)))*((d[0]*fy-d[1]*fx)<0?-1:1);
 const a=Math.abs(f(angle));
 if(a<BACK_LIMIT)return 3;if(a>FRONT_LIMIT)return 0;return angle>0?1:2;
}
// 26F250 order on labels: specific type before any type, then any class, then any mode.
function* routes(bundle,{mode,weaponClass,weaponType}){
 const ids=[mode,weaponClass,weaponType].map(v=>v??ANY);
 for(let mask=0;mask<8;mask++){
  if(ids.some((id,i)=>id===ANY&&(mask&(4>>i))))continue;
  const [m,c,t]=ids.map((id,i)=>mask&(4>>i)?ANY:id);
  const route=bundle.routes.find(r=>r.mode===m&&r.weaponClass===c&&r.weaponType===t);
  if(route)yield route;
 }
}
// 22E384.
export function nativePingAnimation(bundle,route,side,region){
 const startRegion=region>=0&&region<11?region:0;
 for(let s=side,i=0;i<4;i++){
  for(let r=startRegion,j=0;j<11;j++){
   for(const candidate of routes(bundle,route)){const id=candidate.directions[s][r];if(id>=0)return {animationId:id,side:s,region:r};}
   r=REGION_FALLBACK[r];if(r===startRegion)break;
  }
  s=SIDE_FALLBACK[s];if(s===side)break;
 }
 return null;
}
// 2324F4 threshold walk over the family, with a caller-supplied seed.
export function nativePingVariant(bundle,animationId,seed){
 let a=bundle.animations[animationId];if(!a)throw Error('Native ping animation metadata required');
 if(a.parentAnimation===-1&&a.nextAnimation===-1)return animationId;
 let selected=a.parentAnimation===-1?animationId:a.parentAnimation;a=bundle.animations[selected];
 if(f(a.weight)>=1)return selected;
 const next=(Math.imul(seed>>>0,0x19660d)+0x3c6ef35f)>>>0,threshold=f((next>>>16)*f(1/65535));
 for(let guard=0;a.nextAnimation!==-1&&guard<32;guard++){
  if(f(a.weight)>=threshold)break;
  selected=a.nextAnimation;a=bundle.animations[selected];if(!a)throw Error('Native ping sibling metadata required');
 }
 return selected;
}
// Stand-in for the unrecorded TLS550 state: one fixed hash of the event key.
function standInSeed(event,datum){
 let h=0x811c9dc5;for(const c of `${event.clock}:${event.order??0}:${datum}`){h^=c.charCodeAt(0);h=Math.imul(h,0x01000193);}
 return h>>>0;
}
function pingOf(event){const p=event.payload?.field44;return Number.isInteger(p)?p:0;}
// The ping overlay showing at `clock`: the latest ping-1/2 event for the unit at or before clock
// (interrupt time 0: every new ping restarts), its clip and channel frame (one frame per 1/30 s).
// facingAt(clock) -> body facing (radians) at the event tick, null when unknown;
// routeAt(clock) -> {mode, weaponClass, weaponType} graph labels at the event tick.
export function nativePingOverlay(bundle,{events,datum,clock,order=Infinity,rate=60,since=null,routeAt,facingAt}){
 if(!bundle||bundle.schema!=='native-ping-overlays/v1'||!Array.isArray(events)||typeof facingAt!=='function'||typeof routeAt!=='function')return null;
 let event=null;
 for(const e of events){
  if(e.name!=='damage_aftermath'||e.clock>clock||e.clock===clock&&(e.order??0)>order)continue;
  if(since&&(e.clock<since[0]||e.clock===since[0]&&(e.order??0)<since[1]))continue;
  if(e.participants?.find(p=>p.index===0)?.datum!==datum)continue;
  const ping=pingOf(e);if(ping!==1&&ping!==2)continue;
  if(clock-e.clock>rate)continue;
  if(!event||e.clock>event.clock||e.clock===event.clock&&(e.order??0)>=(event.order??0))event=e;
 }
 if(!event)return null;
 const frame=f(f(30/rate)*(clock-event.clock));
 const facing=facingAt(event.clock);if(!Number.isFinite(facing))return null;
 const p=event.payload,part=Number.isInteger(p?.field40)&&p.field40>0?p.field40-1:0;
 const side=nativePingSide(p?.field0c?.direction,facing),found=nativePingAnimation(bundle,routeAt(event.clock),side,part);
 if(!found)return null;
 const animationId=nativePingVariant(bundle,found.animationId,standInSeed(event,datum)),a=bundle.animations[animationId];
 if(frame>a.frames-1)return null;
 return {animationId,name:a.name,frame,side:NATIVE_PING_SIDES[found.side],region:found.region,key:[event.clock,event.order??0],variantSeed:'stand-in'};
}
