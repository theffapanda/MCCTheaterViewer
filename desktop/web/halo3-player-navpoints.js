// Recovered installed Halo3.dll CPU rules; see tools/overhead/native and handoff.
// This module does not infer accepted aim/collision/marker/projection inputs.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HaloPlayerNavpoints=api;})(globalThis,function(){
 'use strict';
 const f=Math.fround,add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b)),mul=(a,b)=>f(f(a)*f(b)),div=(a,b)=>f(f(a)/f(b));
 // 1217F0, called by native text-transform construction 2F17C4. Rotation
 // columns must be native inputs; retain SSE multiply/add order and precision.
 function transformTextVector(columns,vector){
  return [0,1,2].map(i=>add(add(mul(columns[1][i],vector[1]),mul(columns[0][i],vector[0])),mul(columns[2][i],vector[2])));
 }
 // 2F17C4 for the ordinary navpoint name/tag path. 2F3D80 clears descriptor
 // angles +20/+24/+28 before submission; native cosf(0)=1 and sinf(0)=0.
 // Separate X/Y scales and descriptor translation remain visible here.
 function flatTextDescriptor(scale,translation){
  return [1,f(scale[0]),0,0,0,f(scale[1]),0,0,0,1,...translation.map(f)];
 }
 // 120DF8 composition for the normal parent and flat text descriptor:
 // the entry's scale affects glyph axes, while parent and local origins add.
 function composeFlatText(parent,child){
  return [1,child[1],0,0,0,child[5],0,0,0,1,add(parent[10],child[10]),add(parent[11],child[11]),add(parent[12],child[12])];
 }
 // 2EE0D8. The caller passes entry projection +3C; +18/+1C are projected
 // HUD coordinates and +20 selects the edge-facing basis. Positive edge
 // amounts use the current native HUD viewport and UCRT sqrtf boundary.
 function textParent(screenX,screenY,edgeAmount,viewport=null,nativeMath=null){
  const x=f(screenX),y=f(screenY);
  if(edgeAmount<=0)return [1,1,0,0,0,1,0,0,0,1,x,y,0];
  if(!viewport||viewport.length!==2||typeof nativeMath?.sqrtf!=='function')throw TypeError('Native viewport and float-math provider required for edge parent');
  let a=sub(x,mul(viewport[0],f(.5))),b=sub(y,mul(viewport[1],f(.5)));
  const length=f(nativeMath.sqrtf(add(mul(a,a),mul(b,b))));
  if(!(f(.0001)>Math.abs(sub(length,1)))){const inverse=div(1,length);a=mul(a,inverse);b=mul(b,inverse);}
  return [1,sub(b,mul(0,0)),sub(mul(0,0),a),sub(mul(a,0),mul(b,0)),a,b,0,0,0,1,x,y,0];
 }
 // 202A4C: -1 teams are enemies even when equal (FFA).
 function enemies(a,b){return a===-1||b===-1||a!==b;}
 // 202548. relationship is the active engine virtual +168 result.
 function eligible({selectedPlayer,candidatePlayer,enemy,unitDatum,waypointVisibility}){
  if(selectedPlayer===-1||candidatePlayer===selectedPlayer)return false;
  if(enemy&&unitDatum===-1)return false;
  return waypointVisibility===3||(!enemy&&waypointVisibility===2);
 }
 // 13CE08. Native object header type mask, deletion flags and active camo.
 function targetObjectEligible({objectType,headerFlags,objectFlags,activeCamo}){
  const mask=1<<(objectType&31);
  return !!(mask&0x188b)&&!(headerFlags&0x10)&&!(objectFlags&1)&&(!(mask&0x1003)||f(activeCamo)<f(.9));
 }
 // A2A4C. Sphere/cone intersection, including radius and axial range.
 function sphereInAimCone({center,radius,origin,forward,range,cosine,sine}){
  const d=center.map((v,i)=>sub(v,origin[i]));
  const axial=add(add(mul(d[1],forward[1]),mul(d[0],forward[0])),mul(d[2],forward[2]));
  if(axial < -f(radius)||add(radius,range)<axial)return false;
  const length2=add(add(mul(d[1],d[1]),mul(d[0],d[0])),mul(d[2],d[2]));
  const lhs=add(add(mul(mul(add(radius,radius),sine),axial),mul(axial,axial)),mul(radius,radius));
  const rhs=mul(mul(length2,cosine),cosine);
  return !(lhs<rhs);
 }
 // H3EK 140411AB0 / MCC 13B6F8: primary name cone is 3 degrees, 40 world units
 // times the zoom range scale. Choose the nearest unobstructed player.
 // Runtime spheres/occlusion are reconstructed, not native collision captures.
 // MCC 2DC977..2DCA22: this cone is only the FALLBACK. With a live unit the name target
 // is unit +0x218 (player) / +0x21C (object), the unit's aim-assist target, used whenever
 // both are set; 13B6F8 runs only otherwise. 13B6F8 also requires 13CE08 (camo < 0.9),
 // skips candidates sharing 346B4C with the viewer, takes its range from the weapon zoom
 // magnification (352BEC; 1 without a weapon), uses distance^2 from the observer camera,
 // and tests line of sight with collision 1FE5D4 (filter global 182190E38, untraced: may
 // include objects). Its 20-degree/10x enemy cone (846C58/8472BC) is only kept when a primary hit exists (13BA14), so it never wins.
 function selectNameTarget({origin,forward,candidates,rangeScale=1,blocked=()=>false}){
  const angle=f(.05235987901687622),range=mul(40,rangeScale);
  let best=null;
  for(const candidate of candidates){
   const {center,radius}=candidate;
   if(candidate.dead||!center?.every(Number.isFinite)||!Number.isFinite(radius)||radius<0)continue;
   if(!sphereInAimCone({center,radius,origin,forward,range,cosine:f(Math.cos(angle)),sine:f(Math.sin(angle))}))continue;
   const distance=Math.hypot(...center.map((v,i)=>v-origin[i]));
   if((!best||distance<best.distance)&&!blocked(center,distance))best={id:candidate.id,distance};
  }
  return best;
 }
 // 2F2804: angular projection clamp; optional player-view angles and persistent
 // yaw sign avoid switching sides behind the observer. Inputs are native vectors.
 function clampDirection({direction,forward,viewAngles=null,maximumAngle,previousYawSign=null},nativeMath){
  // V8 trig differs from the installed float CRT in some cases. Require the
  // native provider; do not silently introduce an approximation at this boundary.
  if(!nativeMath||['atan2f','sqrtf','sinf','cosf'].some(k=>typeof nativeMath[k]!=='function'))throw TypeError('Native float-math provider required');
  const atan=(a,b)=>f(nativeMath.atan2f(f(a),f(b))),sqrt=a=>f(nativeMath.sqrtf(f(a))),sin=a=>f(nativeMath.sinf(f(a))),cos=a=>f(nativeMath.cosf(f(a)));
  const pitch=v=>atan(v[2],sqrt(add(mul(v[0],v[0]),mul(v[1],v[1]))));
  let yaw=atan(direction[1],direction[0]),elevation=pitch(direction),baseYaw=atan(forward[1],forward[0]),basePitch=pitch(forward);
  if(viewAngles){
   const cp=cos(viewAngles[1]);
   const dot=add(add(mul(mul(cos(viewAngles[0]),cp),forward[0]),mul(mul(sin(viewAngles[0]),cp),forward[1])),mul(sin(viewAngles[1]),forward[2]));
   if(dot>cos(f(.1745329201221466))){baseYaw=f(viewAngles[0]);basePitch=f(viewAngles[1]);}
  }
  yaw=sub(yaw,baseYaw);
  if(yaw>=f(Math.PI))yaw=add(yaw,f(-2*Math.PI));
  if(yaw<=f(-Math.PI))yaw=add(yaw,f(2*Math.PI));
  elevation=sub(elevation,basePitch);
  let yawSign=previousYawSign;
  if(yawSign!==null){
   if(Math.abs(yaw)>f(2.6179938316345215)){
    if(yawSign>0&&yaw<0)yaw=add(yaw,f(2*Math.PI));
    else if(yawSign<0&&yaw>0)yaw=sub(yaw,f(2*Math.PI));
   }
   yawSign=yaw>0?1:-1;
  }
  const angle=sqrt(add(mul(elevation,elevation),mul(yaw,yaw)));
  if(angle<=f(maximumAngle))return {direction:direction.map(f),yawSign};
  const scale=div(maximumAngle,angle);elevation=add(mul(elevation,scale),basePitch);yaw=add(mul(yaw,scale),baseYaw);
  const cp=cos(elevation);
  return {direction:[mul(cos(yaw),cp),mul(sin(yaw),cp),sin(elevation)],yawSign};
 }
 // Recorded aim-assist name target (halo3.dll b209d845):
 //  - film player action: aim_assist block decoded by 13AF5C into action+0x58 (4F4BB);
 //    wire order (encoder 13ACB0): present bit [flags&2 || object != -1], 4-bit primary,
 //    4-bit secondary, 4-bit flags, optional vector, 32-bit object datum +4, optional 5-bit
 //    model +8, then a presence bit and the 4-bit player index (word +0). The film decoder
 //    names these targeting.targetDatum (object) and targeting.objectPresent/objectDatum
 //    (player index), i.e. the last field is NOT an object.
 //  - 1800E8DD8 copies action+0x58..+0x7B into unit_control+0x5C (E8F6D..E8FB0) and calls
 //    unit_set_control 180350ED4, which stores it at unit+0x218..+0x23B (350FE0..351000).
 //  - 2DC9DE..DC9F2: the viewed player's name target is unit+0x218 when unit+0x21C (object)
 //    and unit+0x218 (player) are both set; otherwise the 3-degree cone 13B6F8 decides.
 // Every applied action replaces the whole block, so the value at a tick is the viewed
 // player's latest recorded action at or before it (players absent from a record keep it).
 function aimAssistIndex(frames){
  const bySlot=new Map();
  for(const frame of frames||[])for(const a of frame.actions||[]){
   if(!Number.isInteger(a?.player))continue;const t=a.targeting||{};
   const object=t.present&&Number.isFinite(t.targetDatum)?t.targetDatum>>>0:0xffffffff;
   const player=t.objectPresent&&Number.isInteger(t.objectDatum)?t.objectDatum:-1;
   let list=bySlot.get(a.player);if(!list)bySlot.set(a.player,list=[]);
   list.push({key:frame.key,update:frame.update,object,player});
  }
  return bySlot;
 }
 const keyBefore=(a,b)=>a[0]<b[0]||a[0]===b[0]&&(a[1]??Infinity)<=(b[1]??Infinity);
 // Returns {player, object, update} of the native unit+0x218 block, or null when no action
 // for that slot has been applied yet. player >= 0 && object != 0xffffffff selects it.
 function aimAssistTarget(index,slot,key){
  const list=index?.get(slot);if(!list?.length)return null;
  let lo=0,hi=list.length-1,found=-1;
  while(lo<=hi){const mid=(lo+hi)>>1;if(keyBefore(list[mid].key,key)){found=mid;lo=mid+1;}else hi=mid-1;}
  return found<0?null:list[found];
 }
 function aimAssistSelects(block){return !!block&&block.player>=0&&block.object!==0xffffffff;}
 // 2DC7C8: twenty persistent 0x74 entries, refresh by datum, oldest replacement.
 function refresh(state,entry,tick){
  let i=state.entries.findIndex(e=>e.active&&e.datum===entry.datum),existing=i!==-1;
  if(!existing){
   i=-1;let oldest=tick;
   for(let n=0;n<20;n++){const e=state.entries[n];if(!e.active){i=n;break;}if(e.refreshedTick<oldest){i=n;oldest=e.refreshedTick;}}
   // Native all-current full pool resolves index -1. Reject explicitly, never corrupt JS state.
   if(i===-1)return {missing:['native-navpoint-pool-capacity'],index:-1};
   if(state.entries[i].active&&i===state.nameIndex){state.targetPlayer=-1;state.nameIndex=-1;}
  }
  const e=state.entries[i];Object.assign(e,entry,{refreshedTick:tick});
  if(!existing)Object.assign(e,{active:true,status:-1,statusTicks:0});
  return {missing:[],index:i};
 }
 function createState(){return {targetPlayer:-1,nameIndex:-1,nameFade:0,entries:Array.from({length:20},()=>({active:false,datum:-1,refreshedTick:0,status:-1,statusTicks:0}))};}
 // 2DCC69-2DCCB9: refresh tick versus current tick, fade decrement 4*seconds/tick.
 function ageEntry(entry,tick,secondsPerTick){
  if(!entry.active)return;
  if(tick-entry.refreshedTick>0){entry.alpha=sub(entry.alpha,mul(secondsPerTick,4));if(entry.alpha<=0)entry.active=false;}
  else entry.alpha=1;
 }
 // 2DCDA/2DCE98: names fade at 8/s for ordinary player entries, 4/s for nonzero label;
 // losing all targets fades at 2/s; switching to a different target fades at 4/s.
 function transitionFade(value,{selected,labelPresent,hasTarget,secondsPerTick}){
  const delta=mul(secondsPerTick,selected?(labelPresent?4:8):(hasTarget?4:2));
  return Math.min(1,Math.max(0,selected?add(value,delta):sub(value,delta)));
 }
 // 2DD039-2DD061: authored skin scales and installed constant 20. No invented range.
 function distanceScale(distance,skin){
  const maximum=f(skin.maximumDistanceScale),minimum=f(skin.minimumDistanceScale);
  if(distance<=f(.0001))return maximum;
  return Math.min(maximum,Math.max(minimum,div(20,distance)));
 }
 // 2023ED; 2DD63C is the separate campaign teammate path (.075).
 function multiplayerAnchor(markerPosition){return [f(markerPosition[0]),f(markerPosition[1]),add(markerPosition[2],f(.05))];}
 // 2DD074 priority: speaking, firing, taking damage, standing by (color slots 27,25,26,24).
 function updateStatus(entry,tickRate){
  const flags=entry.flags;
  if(flags&0x10){entry.status=4;entry.statusTicks=Math.trunc(tickRate/2);}
  else if(flags&4){entry.status=2;entry.statusTicks=Math.trunc(tickRate/2);}
  else if(flags&8){entry.status=3;entry.statusTicks=Math.trunc(tickRate/2);}
  else if(flags&2){entry.status=1;entry.statusTicks=Math.trunc(tickRate/2);}
  else if(entry.statusTicks>0&&!--entry.statusTicks)entry.status=-1;
  if(entry.status===4&&entry.secondaryBitmapSequence===-1)entry.secondaryBitmapSequence=0;
 }
 // 2F3D10 text uses base relationship color except speaking, which selects global 27.
 function textColorSlot(entry){return entry.status===4?27:entry.relation>=0&&entry.relation<=3?15+entry.relation:null;}
 // 1802F3FA6..3FDA: the primary icon (E+0x4) uses status colours 0x18..0x1B for status 1..4,
 // otherwise the relation colour 0xF+relation (1802F3F6D..3F96). 1802F457F: the secondary
 // sprite (E+0x8) uses the relation colour, 0x1B while status is 4 (same rule as the text).
 function iconColorSlot(entry){return entry.status>=1&&entry.status<=4?23+entry.status:entry.relation>=0&&entry.relation<=3?15+entry.relation:null;}
 // 18020241E..20244B (multiplayer builder, live ally only): per-player byte +0x10398 ORs E+0x10:
 // 1 -> 4 (status 2), 2 -> 0x10 (status 4), 3 -> 8 (status 3). Voice (60038C == 2) also sets
 // 0x10 but is not in the film. The byte is replicated as type-11 group 6 (3 bits; apply 180203439).
 function statusFlags(statusByte){return statusByte===1?4:statusByte===2?0x10:statusByte===3?8:0;}
 // Player mapping globals ([tls+0x110], "player mapping globals" 1800E1C17) +0xB4 counts mapped
 // output users (1800EE36E/1800EE3B1). MCC PC Theater has one local output user (no split screen).
 const OUTPUT_USER_COUNT=1;
 // 1802F3E4D..3E77: the 0.8 edge clamp applies when E+0x10 bit 0 is set, or when a status is
 // active (+0x68 != -1) and exactly one output user is mapped.
 function edgeClampActive(entry){return !!(entry.flags&1)||entry.status!==-1&&entry.status!=null&&OUTPUT_USER_COUNT===1;}
 // 2F2424 with radius 0.8 (1802F3E9F). Inputs: the projection of the 2F2804-folded direction
 // as normalized device x/y (viewport half extents, 1802F25B9..2633) and behind = dot(delta,
 // camera forward) < 0 (1802F2545..257F). Outside the ellipse or behind: overflow
 // max(r - 0.8, 0.0001) and the point moves onto the 0.8 ellipse (1802F267E..26C1); r <= 0
 // keeps overflow 0 at the centre (1802F26CB). Inside: overflow 0, projected point unchanged.
 function edgeClamp(ndcX,ndcY,behind,radius=f(.8)){
  const r=f(Math.sqrt(add(mul(ndcX,ndcX),mul(ndcY,ndcY))));
  if(!(r>radius||behind))return {x:f(ndcX),y:f(ndcY),overflow:0};
  if(!(r>0))return {x:0,y:0,overflow:0};
  const s=div(radius,r);return {x:mul(s,ndcX),y:mul(s,ndcY),overflow:Math.max(sub(r,radius),f(.0001))};
 }
 // Replicated per-player navpoint inputs (decoder-worker player-navpoint-inputs.cjs).
 // Group 0 apply 1802032B6..20337A: field04 -> +0x10394 and countdown +0x10396, point -> +0x10388;
 // flag +0x10384 = 0 only for the (0,0,500) sentinel. 1800FD200..FD231 decrements +0x10396 each
 // tick and clears the point at 0. 180202454..202481 uses it while flag and +0x10394 are set.
 const inputIndexes=new WeakMap();
 function navpointInputIndex(stream){
  if(stream?.schema!=='halo3-player-navpoint-inputs/v1'||!Array.isArray(stream.records))return null;
  let index=inputIndexes.get(stream);if(index)return index;
  index=new Map();
  for(const row of stream.records){let list=index.get(row.playerSlot);if(!list)index.set(row.playerSlot,list={status:[],death:[],respawn:[]});
   if(row.status!=null)list.status.push(row);if(row.death)list.death.push(row);if(row.respawnSeconds!=null)list.respawn.push(row);}
  inputIndexes.set(stream,index);return index;
 }
 function latestAt(list,key){let lo=0,hi=list.length-1,found=-1;while(lo<=hi){const mid=(lo+hi)>>1;if(keyBefore(list[mid].key,key)){found=mid;lo=mid+1;}else hi=mid-1;}return found<0?null:list[found];}
 function navpointInputAt(index,slot,key){
  const list=index?.get(slot);if(!list)return {statusByte:0,deathPoint:null,respawnSeconds:null};
  const status=latestAt(list.status,key),death=latestAt(list.death,key),respawn=latestAt(list.respawn,key);
  const d=death?.death,elapsed=d?key[0]-death.key[0]:0;
  const deathPoint=d&&d.flag&&d.ticks>0&&elapsed<d.ticks?{point:d.point,ticks:d.ticks,elapsed,key:death.key}:null;
  return {statusByte:status?.status??0,deathPoint,respawnSeconds:respawn?.respawnSeconds??null};
 }
 // 1801A2324/1801A2424: KotH navpoint relation. Team mask = OR of 1 << player+0xF0 (0..15) over
 // the hill occupancy mask G+E5D8 (replicated KotH group 6, apply 1801A1E0D). Exactly one team:
 // own team -> 0, other -> 2; empty or contested -> 1 (also when the viewer has no player).
 function kothRelation(occupantTeams,viewerTeam){
  let mask=0;for(const t of occupantTeams||[])if(Number.isInteger(t)&&t>=0&&t<=15)mask|=1<<t;
  if(mask===0||(mask&(mask-1))!==0)return 1;
  return Number.isInteger(viewerTeam)&&viewerTeam>=0&&viewerTeam<=31&&mask&(1<<viewerTeam)?0:2;
 }
 // 180202230 base player entry: E+0x4 = -1 when the candidate is only the passed name target
 // (caller 1802021D3 sends !eligible), else 1 for an engine-relationship enemy, 0 otherwise
 // (1802022CC..202305); E+0xC = 2 enemy / 0 ally (180202303..20230D).
 function builderIconSprite(enemy,eligibleCandidate){return eligibleCandidate?(enemy?1:0):-1;}
 // Engine player-entry overrides (engine vtable +0xB8; each calls 180202230 first and edits only
 // a built entry). VIP 1801A3A20: candidate is its designator's VIP with a unit (1801A42D0) ->
 // E+0x8 = 9 (sequence 0 star), E+0x4 = 1 when it was -1, E+0x10 |= 0x41. Oddball 18019FB7C:
 // candidate carries multiplayer weapon type 2 (14B0C4) -> E+0x8 = 7 (skull), E+0x4 = 1 when -1,
 // E+0x10 |= 1. Juggernaut 1801A4E2C: 1801A5440 and a unit -> E+0x8 = 3, E+0x4 = 1 when -1, |= 1.
 // CTF 18019DA3C / Assault 1801A94C4: candidate carries multiplayer weapon type 1 (14B0C4: flag in
 // CTF, bomb in Assault) -> E+0x8 = 6 (flag) / 5 (bomb), E+0x4 = 1 when -1, E+0x10 |= 1.
 // Infection's +0xB8 slot is the base builder 180202230 itself: no zombie/last-man marker.
 function engineEntryOverride(entry,{vip=false,ballCarrier=false,juggernaut=false,flagCarrier=false,bombCarrier=false}={}){
  const e={...entry},sprite=s=>{e.secondarySprite=s;if(e.iconSprite===-1)e.iconSprite=1;};
  if(vip){sprite(9);e.flags|=0x41;}else if(ballCarrier){sprite(7);e.flags|=1;}else if(juggernaut){sprite(3);e.flags|=1;}
  else if(flagCarrier){sprite(6);e.flags|=1;}else if(bombCarrier){sprite(5);e.flags|=1;}
  return e;
 }
 // Oddball producer 18019FAC0: for each registered objective i < 5 (FEB4C) with an object and no
 // carrier (+0xC == -1): datum = object, E+0x4 = 2, E+0x8 = 7, relation 1, flags 0x41, alpha 1,
 // text empty, position 3A2E5C = item object +0x1C (+0x15D clear) -- the bounding centre.
 function oddballBallEntry(datum,position){return {objective:true,datum,iconSprite:2,secondarySprite:7,relation:1,flags:0x41,position};}
 // Corpse fallback 1802024B1..2024CC: no unit, no live death point -> the dead unit player+0x2C
 // while game time - unit+0x3A0 (death tick, written by 180354F70 at 1803550E2) < 3 x ticks per
 // second ([[tls+0xC8]+4]); position = 355414(dead unit) + (0, 0, 0.05). Otherwise not submitted.
 function corpseFallbackActive(deathTick,tick,ticksPerSecond){return Number.isInteger(ticksPerSecond)&&ticksPerSecond>0&&Number.isFinite(deathTick)&&Number.isFinite(tick)&&tick-deathTick<3*ticksPerSecond;}
 // Distance readout for E+0x10 bit 0x80 entries (MCC 1802DCB45..DCF97, drawn by 1802F40C6):
 // candidate = active 0x80 entry with the smallest 9F73C angle between (E+0x24 - camera +0x11C)
 // and camera forward +0x144, below 10 degrees (180846BA4). One slot per user: +0x968 holds the
 // shown entry (-1 = none, 180847698), +0x94C its reveal. On first selection reveal = 0; while
 // the shown entry is the candidate reveal += dt x (8 when E+0x18 text is empty, else 4), else
 // reveal -= dt x (2 with no candidate, else 4), clamped [0,1]; at 0 the slot is released.
 // Text = swprintf "%.1fm" (180804358) of |camera - E+0x24| x 3.048 (180847184), at most 10 wchar.
 function distanceCandidate(entries,cameraPosition,forward){
  let best=-1,angle=f(.1745329201221466);
  entries.forEach((e,i)=>{
   if(!e?.active||!(e.flags&0x80)||!Array.isArray(e.position))return;
   const d=e.position.map((v,k)=>sub(v,cameraPosition[k])),length=Math.hypot(...d);if(!(length>0))return;
   const c=Math.max(-1,Math.min(1,(d[0]*forward[0]+d[1]*forward[1]+d[2]*forward[2])/length)),a=f(Math.acos(c));
   if(angle>a){angle=a;best=i;}
  });
  return best;
 }
 function stepDistanceReadout(state,{candidate,entries,cameraPosition,secondsPerTick}){
  const s=state||{index:-1,reveal:0},dt=f(secondsPerTick);
  if(candidate>=0&&s.index===-1){s.index=candidate;s.reveal=0;}
  if(s.index>=0){
   const shown=entries[s.index];
   if(!shown?.active){s.index=-1;s.reveal=0;return {state:s,text:null,reveal:0};}
   s.reveal=s.index===candidate?add(s.reveal,mul(dt,shown.text?4:8)):sub(s.reveal,mul(dt,candidate===-1?2:4));
   s.reveal=Math.min(1,Math.max(0,s.reveal));
   const distance=Math.hypot(...shown.position.map((v,k)=>v-cameraPosition[k]));
   const text=mul(f(distance),f(3.0480000972747803)).toFixed(1)+'m';
   if(s.reveal===0){s.index=-1;return {state:s,text:null,reveal:0};}
   return {state:s,text:text.slice(0,10),reveal:s.reveal,index:s.index};
  }
  return {state:s,text:null,reveal:0};
 }
 function resolveIdentity(roster,slot,key){const p=roster.atSlot(slot,key);return p?{identifier:p.identifier,name:p.name,serviceTag:p.serviceTag??null}:null;}
 // 2DCCED-2DCD41: native name buffer formats %s%s with '-' for a nonempty
 // service-tag label. B61E4 explicitly terminates wchar[17] at index 16.
 // The tag is submitted separately by 2F3D80; this is the name prefix only.
 function namePrefix(name,labelPresent){return (name+(labelPresent?'-':'')).slice(0,16);}
 // Boundary audit for integration. Never substitute world root, a fixed head height,
 // CSS font, BSP-only ray, observer guessed team or another map's HUD profile.
 function auditInputs(input){
  const missing=[];
  for(const k of ['selectedPlayer','activeEngineRelations','waypointVisibility','targetPlayer','markerPositions','hudSkin','projectedEntries','fontSlot6','nativeTextLayout','drawSubmission'])if(input[k]==null)missing.push(k);
  return {ready:missing.length===0,missing};
 }
 return {aimAssistIndex,aimAssistTarget,aimAssistSelects,enemies,eligible,targetObjectEligible,sphereInAimCone,selectNameTarget,clampDirection,transformTextVector,flatTextDescriptor,composeFlatText,textParent,refresh,createState,ageEntry,transitionFade,distanceScale,multiplayerAnchor,updateStatus,textColorSlot,iconColorSlot,statusFlags,edgeClampActive,edgeClamp,navpointInputIndex,navpointInputAt,kothRelation,builderIconSprite,engineEntryOverride,oddballBallEntry,corpseFallbackActive,distanceCandidate,stepDistanceReadout,resolveIdentity,namePrefix,auditInputs};
});
