// Ordered object and replicated unit evidence. Pickups do not synthesize coating state.
import {shieldDamageEvents} from './shield-damage-events.js';
const le=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
function last(rows,key,keyOf){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>1;if(le(keyOf(rows[m]),key))lo=m+1;else hi=m;}return rows[lo-1]??null;}
export function equipmentAt(timeline,assets,clock,order=Infinity){
 const key=[clock,order],defs=new Map((assets?.definitions||[]).map(d=>[d.tagIndex,d])),placements=new Map((assets?.placements||[]).map(p=>[p.index,p])),result=[];
 for(const o of timeline?.objects||[]){
  if(!le(o.start,key)||o.end&&le(o.end,key))continue;
  // Held equipment leaves the world; the recorded slot drives its HUD icon.
  if((timeline.units||[]).some(u=>u.datum&&le(u.start,key)&&(!u.end||!le(u.end,key))&&last(u.states,key,r=>r.key)?.heldDatum===o.datum))continue;
  const definition=defs.get(o.tagIndex);if(!definition)continue;
  const row=last(o.positions,key,r=>r),placement=o.variantPlacement||placements.get(o.scenarioPlacement);
  // Reject clipped coordinates and palette mismatches. Never substitute a thrower position.
  const position=row&&!row[7]?row.slice(3,6):!row&&placement?.tagIndex===o.tagIndex?placement.position:null;
  if(!position?.every(Number.isFinite))continue;
  const orientation=last(o.orientations,key,r=>r.key)||(o.variantPlacement?{key:o.start,forward:o.variantPlacement.forward,left:o.variantPlacement.left,up:o.variantPlacement.up}:null),attachment=last(o.attachments,key,r=>r.key);
  result.push({object:o,definition,position,orientation,attachment,placement:!row?placement:null});
 }
 return result;
}
// World axes of an equipmentAt sample (rows: object x / y / z = forward / left / up), as EquipmentScene.update poses it:
// the recorded orientation, else the scenario placement's [yaw, pitch, roll] (three.js Euler(roll, -pitch, yaw, 'ZYX')).
export function equipmentBasis(sample){
 const r=sample.orientation;
 if(r&&[r.forward,r.left,r.up].every(a=>a?.length===3&&a.every(Number.isFinite)))return [r.forward,r.left,r.up];
 const rot=sample.placement?.rotation;if(!rot?.every?.(Number.isFinite))return [[1,0,0],[0,1,0],[0,0,1]];
 const [yaw,pitch,roll]=rot,cz=Math.cos(yaw),sz=Math.sin(yaw),cy=Math.cos(-pitch),sy=Math.sin(-pitch),cx=Math.cos(roll),sx=Math.sin(roll);
 // Rz(yaw) Ry(-pitch) Rx(roll); its columns are the object axes in world space.
 return [[cz*cy,sz*cy,-sy],[cz*sy*sx-sz*cx,sz*sy*sx+cz*cx,cy*sx],[cz*sy*cx+sz*sx,sz*sy*cx-cz*sx,cy*cx]];
}
// Line-test worlds of the equipment present at a tick, for the area-damage obstruction lines (damage-response.js
// areaDamageObstructed: the engine's flag set takes equipment objects). samples: equipmentAt(...); partsOf(definition) ->
// [{vertices (stride 8: position, normal, uv, object space), indices}]; createWorld: native-observer-collision.js
// createObserverCollisionWorld. The viewer has no object collision models, so the render parts stand in (as for the observer
// world's environment objects): the bubble shield's shell is a closed sphere of radius 1.43 drawn with both windings, its
// collision_model (H3EK objects\equipment\bubbleshield) a closed shell between radius 1.47 and 1.53 about z 0.09, so a line
// from outside to inside is blocked by both. cache: optional Map (key = definition + pose).
// 12-13: one hierarchy per definition and scale (object space); a pose only turns the line into that space. A hierarchy per
// pose cost 5-100 ms on the first frame after a jump. The line's parameter t and its facing are the same in both spaces.
export function equipmentLineWorlds(samples,partsOf,createWorld,cache=null){
 const out=[];
 for(const s of samples||[]){
  const parts=partsOf(s.definition);if(!parts?.length||!s.position?.every(Number.isFinite))continue;
  const basis=equipmentBasis(s),k=s.placement?.scale||1,key=s.definition.tagIndex+'|'+k;
  let local=cache?.get(key);
  if(local===undefined||local&&local.parts!==parts[0].vertices){
   let nv=0,ni=0;for(const q of parts){nv+=q.vertices.length/8;ni+=q.indices.length;}
   const positions=new Float32Array(nv*3),indices=new Uint32Array(ni);let v=0,i=0;
   for(const q of parts){const base=v;
    for(let s8=0;s8<q.vertices.length;s8+=8,v++)for(let a=0;a<3;a++)positions[v*3+a]=q.vertices[s8+a]*k;
    for(let j=0;j<q.indices.length;j++)indices[i++]=base+q.indices[j];}
   const count=Math.floor(ni/3);local=count>0?{parts:parts[0].vertices,world:createWorld({positions,indices:indices.subarray(0,count*3),flags:new Uint8Array(count),sources:new Uint8Array(count).fill(255)})}:null;
   if(cache){if(cache.size>=64)cache.clear();cache.set(key,local);}
  }
  if(local)out.push(posedLineWorld(local.world,s.position,basis));
 }
 return out;
}
// world (object space) at position p with the unit axes basis (rows: the object's x / y / z axes in world space). A mirrored
// basis turns the triangles' winding, so the facing changes sign with it.
function posedLineWorld(world,p,basis){
 const [X,Y,Z]=basis,dot3=(a,x,y,z)=>a[0]*x+a[1]*y+a[2]*z;
 const mirror=dot3(X,Y[1]*Z[2]-Y[2]*Z[1],Y[2]*Z[0]-Y[0]*Z[2],Y[0]*Z[1]-Y[1]*Z[0])<0?-1:1;
 const local=q=>{const x=q[0]-p[0],y=q[1]-p[1],z=q[2]-p[2];return [dot3(X,x,y,z),dot3(Y,x,y,z),dot3(Z,x,y,z)];};
 return {triangleCount:world.triangleCount,nodeCount:world.nodeCount,flags:world.flags,sources:world.sources,
  segment(p0,p1,accept){const hit=world.segment(local(p0),local(p1),mirror<0?(t,facing)=>accept(t,-facing):accept);return hit&&mirror<0?{...hit,facing:-hit.facing}:hit;},
  normalOf(t){const n=world.normalOf(t);return n&&[0,1,2].map(a=>mirror*(n[0]*X[a]+n[1]*Y[a]+n[2]*Z[a]));}};
}
export function equipmentInventoryAt(timeline,track,clock,order=Infinity){
 const key=[clock,order],u=(timeline?.units||[]).find(u=>u.datum===track?.datum&&le(u.start,key)&&(!u.end||!le(u.end,key)));
 const state=u&&last(u.states,key,r=>r.key);if(!state)return {state:'unknown',count:null,tagIndex:null,heldDatum:null};
 const use=last((timeline.events||[]).filter(e=>e.unitDatum===u.datum&&e.kind==='use-request'&&le(state.key,e.key)),key,r=>r.key);
 return {...state,state:state.heldDatum?(use?'using':'held'):'empty',useKey:use?.key??null};
}
// Coating input is deliberately separate from shield health and object deletion.
export function verifiedCoating(input,track,clock,order){
 return track&&input?.verified===true&&input.clock===clock&&input.order===order&&input.lifetime===track.lifetime?input:null;
}
// Camouflage dings of fired shots, per unit datum: sorted [{tick, ding, regrowth}].
// halo3.dll weapon fire 0x180366858 calls 0x18035D744(unit, weapon definition +0x3D0 ding, +0x3D4 regrowth) at
// 0x18036726E for every fired shot; empty clicks branch past it (0x180367053). The film replicates the unit's
// coating only when its six-bit value changes, so shots that land on the 0.05 floor again leave no row
// (Standoff bffc84a3 owner: rows end at 889, the engine dings at 909..1020; tick 1040 engine 0.133, rows alone 0.70).
// Sources: the recorder's own players fire through recorder-fire-simulation (the film has no weapon_fire events for
// them; shot.clock = the fire tick); other players' weapon_fire events apply one tick later (event clock + 1 =
// the engine's round decrement, 114 of 115 on the same film). replay.map.weaponCamo: tools/worker-weapon-camo-patch.cjs.
// Two more callers of 0x18035D744 (every caller: 0x18036726E fire, 0x1803B51C3, 0x180354780, 0x1803B0E2A):
//  - melee start 0x1803B501C: after 0x1803B497C accepts the melee, ding = 0.6 (float at 0x180846D3C), regrowth 0.
//    Rows: the action timeline's melee actions (weapon-actions.js; trigger swings of lunge weapons are 'fire' rows on a
//    melee_lunge clip), at the action's start tick.
//  - damage taken 0x18035433C: ding = the damage effect's "active camouflage damage" (+0x30) when the hit's shield or body
//    damage is above zero. replay.map.damageCamo: tools/worker-damage-camo-patch.cjs; rows: the film's damage aftermath
//    events one tick after their key (engine: hit keyed 1728, shield 0 and camo re-floored at 1729).
//  Engine check (Assembly asq_descent_4127F544 owner, unit +0x360): 0.575 at tick 1724, 0.058 at 1730 (hits of 0.1 + 0.1 at
//  1728 and the owner's swing), regrowing 0.25 / s to 0.433 at 1820; shots alone gave 0.62 at 1736 and 0.81 at 1780.
//  0x1803B0E2A (also 0.6) is not identified and not applied.
export const MELEE_CAMO_DING=.6;
export function camoDingTimeline(replay,recorderFire=null,actions=null){
 const table=replay?.map?.weaponCamo;if(!table)return null;
 const lists=new Map(),simulated=new Set();
 const add=(datum,tick,tag)=>{const d=table[tag];if(!datum||!Number.isFinite(tick)||!Array.isArray(d)||!Number.isFinite(d[0])||!Number.isFinite(d[1]))return;let l=lists.get(datum);if(!l)lists.set(datum,l=[]);l.push([tick,d[0],d[1]]);};
 for(const t of replay.tracks||[]){
  if(!recorderFire?.tracks?.has?.(t.id))continue;simulated.add(t.lifetime);
  for(const s of recorderFire.shotsFor(t.id)||[])if(!s.empty&&s.rounds>0)add(t.datum,s.clock,s.weaponTagIndex);
 }
 for(const s of replay.shots||[])if(!simulated.has(s.lifetime))add(s.datum,s.clock+1,s.weaponTagIndex);
 const raw=(datum,tick,ding)=>{if(!datum||!Number.isFinite(tick)||!(ding>0))return;let l=lists.get(datum);if(!l)lists.set(datum,l=[]);l.push([tick,ding,0]);};
 if(Array.isArray(actions?.all)){
  const datumOf=new Map((replay.tracks||[]).map(t=>[t.id,t.datum]));
  for(const a of actions.all)if(a.kind==='melee'||a.kind==='fire'&&/melee_lunge/.test(a.clip||''))raw(datumOf.get(a.trackId),a.start?.[0],MELEE_CAMO_DING);
 }
 const damageCamo=replay.map?.damageCamo;
 if(damageCamo)for(const hit of shieldDamageEvents(replay))if(hit.shield>0||hit.body>0)raw(hit.datum,hit.key[0]+1,damageCamo[hit.damageTagIndex]);
 // Plain object of flat Float64Array (tick, ding, regrowth) triples: frame packets reach the 3D view as structured
 // clones, which copy it as raw buffers (a non-enumerable property or a list of objects would be lost or costly).
 const out={};
 for(const [datum,l]of lists){l.sort((a,b)=>a[0]-b[0]);const f=new Float64Array(l.length*3);l.forEach((r,i)=>f.set(r,i*3));out[datum]=f;}
 return out;
}
// Attach (or replace) the ding timeline on the equipment timeline recordedCamoAt reads.
export function attachCamoDings(timeline,dings){
 if(timeline&&typeof timeline==='object')timeline.camoDings=dings&&typeof dings==='object'?dings:null;
 return timeline;
}
export function recordedCamoAt(timeline,track,clock,order=Infinity){
 const key=[clock,order],u=(timeline?.units||[]).find(u=>u.datum===track?.datum&&le(u.start,key)&&(!u.end||!le(u.end,key)));
 const row=u&&last(u.coatings||[],key,r=>r.key);
 if(!row||!Number.isInteger(row.currentRaw))return null;
 // Unit updater 0x180350520 moves current (+0x360) toward target (+0x364) at rate (+0x36C) per second while
 // active (+0x170 bit 3), else down to 0. Sampling from the last ordered row also makes reverse seeks stable.
 // Six-bit midpoint quantization reserves 63; endpoint 62 is full camouflage.
 const rate=timeline.clockRate||60,target=row.enabled?Math.max(0,Math.min(1,row.targetRaw/62)):0;
 let current=Math.max(0,Math.min(1,row.currentRaw/62)),speed=Math.max(0,row.rateRaw/62),from=row.key[0];
 const approach=ticks=>{const step=Math.max(0,ticks)/rate*speed;current+=Math.sign(target-current)*Math.min(Math.abs(target-current),step);};
 // Shots after the row (0x18035D744): rate = min(rate, 1 / max(regrowth or 4 s, seconds per tick)), current -= ding,
 // floor 0.05 (0x180846AA4) while active; inactive, the next update clamps a negative current to 0.
 const dings=timeline.camoDings?.[u.datum];
 if(ArrayBuffer.isView(dings)&&dings.length>=3){
  const n=Math.floor(dings.length/3);let lo=0,hi=n;while(lo<hi){const m=(lo+hi)>>1;if(dings[m*3]<=row.key[0])lo=m+1;else hi=m;}
  for(let i=lo;i<n&&dings[i*3]<=clock;i++){const tick=dings[i*3],ding=dings[i*3+1],regrowth=dings[i*3+2];
   approach(tick-from);from=tick;
   speed=Math.min(speed,1/Math.max(regrowth>0?regrowth:4,1/rate));current-=ding;
   if(row.enabled){if(current<.05)current=.05;}else if(current<0)current=0;
  }
 }
 approach(clock-from);
 return {source:'recorded-unit-camouflage',clock,order,lifetime:track.lifetime,key:row.key,amount:Math.max(0,Math.min(1,current))};
}
