/* Native objective navpoint producers, halo3.dll b209d845 (engine vtable +0xB0, submitted through
 * 0x1802d2dc0). Pure functions over sampled film state (HaloGameModeState.sample): every entry is
 * the producer's 0x30-byte input: +0x0 datum, +0x4 iconSprite (sequence 1), +0x8 secondarySprite
 * (sequence 0), +0xC relation, +0x10 flags (1 edge clamp, 0x40, 0x80 distance readout), +0x14
 * alpha, +0x18 text, +0x24 position. Inputs a film cannot supply are returned as unresolved
 * reasons and the affected entry is withheld; nothing is substituted. All of this is
 * capture-unverified (no native frames exist for these game types).
 * Engine vtables: CTF 0x1807bb378, juggernaut 0x1807bc0c0, territories 0x1807bc380,
 * assault 0x1807bc618, infection 0x1807bc900 (producer +0xB0, player override +0xB8). */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HaloObjectiveNavpoints=api;})(globalThis,function(){
 'use strict';
 const f=Math.fround;
 const entry=(datum,position,{iconSprite=2,secondarySprite=-1,relation=0,flags=0,alpha=1,text=''})=>({objective:true,datum,iconSprite,secondarySprite,relation,flags,alpha:f(alpha),text,position});
 const finite=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
 // 0xfc5c0: game engine present && G+E118 (shared prefix group 2) == 1 && ([tls+0x48]+0x11 == 4 ||
 // G+0x13E0C == 1). The second clause is not replicated; it is reported, not assumed false.
 function inProgress(gameStateE118,unresolved){
  if(!Number.isInteger(gameStateE118)){unresolved.push('game-state-e118-unavailable');return false;}
  if(gameStateE118!==1)return false;
  unresolved.push('fc5c0-secondary-condition');return true;
 }
 // Goal records G+E19C + designator*0x13C (count +0x12C, entries 0x64): engine +0x38 0x19b8e8
 // fills them from multiplayer type 17 objects owned by the designator (0x19ed00 mask 0x400);
 // +0x48 0x19db54 refills an empty record from type 15 (mask 0x100). 0x19ee58 keeps at most 3,
 // sorted by 0x21aa58 (keys mp+0xC, +0x16, +0x18, not mapped), skipping object header flag 0x10.
 function goalRecord(boundaries,designator,unresolved,label){
  const own=type=>(boundaries||[]).filter(b=>b.type===type&&b.team===designator);
  let goals=own(17);if(!goals.length)goals=own(15);
  if(goals.length>3){unresolved.push(label+'-goal-record-order');return [];}
  if(goals.some(b=>!finite(b.position))){unresolved.push(label+'-goal-position');return goals.filter(b=>finite(b.position));}
  return goals;
 }
 /* CTF 0x18019d7a8.
  *  goals: when 0x19d724(viewer team) (a player of the team carries multiplayer weapon type 1)
  *   and 0xfc5c0: for each goal of D2C48(team) (8 = none): datum goal object (+0x60), E+4 = 2,
  *   E+8 = -1, relation esi, flags 0xC1, alpha 1, text empty, position goal +0x40. esi = 0 when
  *   the viewer carries a flag or (viewer in a vehicle) a teammate whose unit shares its
  *   0x346b4c parent carries one, else 1 (0x19d80c..19d8b6).
  *  loose flags: 0xfc5c0, objectives i = 0..7 (FEB4C slot i, weapon +0x182) without a carrier:
  *   home = !(G+F844[i] & 1); own (i == viewer team) && home is skipped unless G+F7E6 bit 0;
  *   0x19e950: E+4 = 2, E+8 = 6, relation = i != team ? 2 : home, flags 0xC1, alpha 1, text
  *   empty, position 0x3a2e5c(flag) = bounding centre. */
 function ctf({viewerTeam,viewerDesignator,teamHasFlagCarrier,viewerSideCarries,boundaries,flags,flagWeaponFlags,modeBits,gameStateE118}){
  const entries=[],unresolved=[];
  if(!inProgress(gameStateE118,unresolved))return {entries,unresolved};
  if(teamHasFlagCarrier===true&&Number.isInteger(viewerDesignator)&&viewerDesignator!==8){
   if(typeof viewerSideCarries!=='boolean')unresolved.push('ctf-goal-relation-vehicle-carrier');
   else for(const g of goalRecord(boundaries,viewerDesignator,unresolved,'ctf'))entries.push(entry('goal:'+g.datum,g.position,{relation:viewerSideCarries?0:1,flags:0xc1}));
  }else if(teamHasFlagCarrier==null)unresolved.push('ctf-team-carrier-unavailable');
  if(!Array.isArray(flagWeaponFlags)){unresolved.push('ctf-flag-weapon-flags-unavailable');return {entries,unresolved};}
  if(!Number.isInteger(modeBits))unresolved.push('ctf-variant-game-type-unavailable');
  for(const flag of flags||[]){
   const i=flag.slot;if(!Number.isInteger(i)||i<0||i>7||flag.carried)continue;
   const own=i===viewerTeam,home=!(flagWeaponFlags[i]&1);
   if(own&&home&&!(modeBits&1))continue;
   if(!finite(flag.position)){unresolved.push(flag.positionUnresolved||'ctf-flag-position');continue;}
   entries.push(entry('flag:'+flag.datum,flag.position,{secondarySprite:6,relation:own?(home?1:0):2,flags:0xc1}));
  }
  if(entries.some(e=>e.secondarySprite===6))unresolved.push('flag-bounding-centre');
  return {entries,unresolved};
 }
 /* Assault 0x1801a9064 (F7E6 from variant +0x1B4: bit 0 one bomb, bit 1 neutral bomb).
  *  s31 = bit0 && G+F7D8 == viewer team; my team has a bomb carrier (0x19d724) -> bit0 ? s30 : s2C8.
  *  For team i = 0..7 with 0xd2b70(i) (team game, G+0xC bit i):
  *   goals of D2C48(i) shown when i != T ? (s2C8 || s30 && i == F7D8) : s31; own goals are
  *   skipped while an armed objective's object lies in that goal (0x3994cc, not evaluated);
  *   entry E+4 = 2, E+8 = -1, relation = viewer carries type-1 weapon ? 0 : 1, flags 0xC1.
  *   bomb i (FEB4C(i), no carrier): 0x19e950 sprite 5, relation i != T ? 2 : 0; while G+F81E[i]
  *   bit 2 (armed) text = swprintf L"%d" (0x18076df88) of fuse (variant +0x1C2) - G+F80C[i], 5 chars.
  *  Neutral (bit 1): bomb slot 8 uncarried: sprite 5, relation = 0x1aaffc goal designator d != 9 ?
  *   (G+0x10[d] == viewer team ? 2 : 0) : 1; armed text from G+F826/F81C. */
 function assault({viewerTeam,viewerCarriesBomb,teamHasBombCarrier,defensiveTeam,modeBits,activeTeamMask,teamsEnabled,designatorOfTeam,boundaries,bombs,armedFlagsF81E,secondsF80C,fuseSeconds,gameStateE118}){
  const entries=[],unresolved=[];
  if(!inProgress(gameStateE118,unresolved))return {entries,unresolved};
  if(!Number.isInteger(modeBits)||!Array.isArray(armedFlagsF81E)||!Array.isArray(secondsF80C)){unresolved.push('assault-state-unavailable');return {entries,unresolved};}
  const one=!!(modeBits&1),mine=teamHasBombCarrier?.(viewerTeam);
  if(typeof mine!=='boolean')unresolved.push('assault-team-carrier-unavailable');
  const s31=one&&defensiveTeam===viewerTeam,s30=mine===true&&one,s2c8=mine===true&&!one;
  const armedText=i=>{if(!(armedFlagsF81E[i]&4))return '';if(!Number.isInteger(fuseSeconds)||!Number.isInteger(secondsF80C[i])){unresolved.push('assault-fuse-unavailable');return null;}return String(fuseSeconds-secondsF80C[i]).slice(0,5);};
  for(let i=0;i<8;i++){
   if(!teamsEnabled||!Number.isInteger(activeTeamMask)||!(activeTeamMask&(1<<i)))continue;
   const show=i!==viewerTeam?(s2c8||s30&&i===defensiveTeam):s31;
   if(show){
    const d=designatorOfTeam(i);
    if(i===viewerTeam&&armedFlagsF81E.some(x=>x&4))unresolved.push('assault-armed-bomb-in-goal-0x3994cc');
    else if(Number.isInteger(d)&&typeof viewerCarriesBomb==='boolean')for(const g of goalRecord(boundaries,d,unresolved,'assault'))entries.push(entry('goal:'+g.datum,g.position,{relation:viewerCarriesBomb?0:1,flags:0xc1}));
    else unresolved.push('assault-goal-inputs-unavailable');
   }
   for(const bomb of (bombs||[]).filter(b=>b.slot===i&&!b.carried)){
    if(!finite(bomb.position)){unresolved.push(bomb.positionUnresolved||'assault-bomb-position');continue;}
    const text=armedText(i);if(text===null)continue;
    entries.push(entry('bomb:'+bomb.datum,bomb.position,{secondarySprite:5,relation:i!==viewerTeam?2:0,flags:0xc1,text}));
   }
  }
  if(modeBits&2&&(bombs||[]).some(b=>b.slot===8&&!b.carried))unresolved.push('assault-neutral-bomb-goal-0x1aaffc');
  if(entries.some(e=>e.secondarySprite===5))unresolved.push('bomb-bounding-centre');
  return {entries,unresolved};
 }
 /* Territories 0x1801a6f80: records G+E19C + i*0x84 (count G+E5BC), filled by 0x1a8bb8 from type
  * 20 objects with owner team 8 (rec +0x424/+0x428 0x440/+0x42C 0x2000), at most 8, sorted by
  * 0x21aa58. Entry: datum = index i, E+4 = 2, E+8 = 11 + i, flags 0xC0, text empty; position =
  * record +0x40 + (0, 0, mulg runtime constants +0x158 "territories waypoint vertical offset")
  * (matg +0x49C -> mulg +0x10 -> +0x124 -> +0x158; -0.1 on every installed map read);
  * relation = controller (+0x7C) == viewer designator ? 0 : controller != 8 ? 2 : 1;
  * state (+0x80) 1: E+8 = 10, alpha 0.25; state 2/3: flags 0xC1, alpha 0x1a8940(0.25, 0.95, 4);
  * else alpha 1. */
 function pulse(minimum,maximum,rate,gameTicks,ticksPerSecond){
  // 0x1a8940: t = 2 * ticks * rate / tps; frac = t - trunc(t); odd trunc -> 1 - frac;
  // result = minimum + (maximum - minimum) * frac.
  let t=f(f(f(2*gameTicks)*f(rate))/ticksPerSecond);const n=Math.trunc(t);let x=f(t-n);if(n&1)x=f(1-x);
  return f(f(f(maximum-minimum)*x)+minimum);
 }
 function territories({viewerDesignator,boundaries,records,verticalOffset,gameTicks,ticksPerSecond}){
  const entries=[],unresolved=[];
  const objects=(boundaries||[]).filter(b=>b.type===20&&b.team===8);
  if(!objects.length)return {entries,unresolved};
  if(objects.length>1){unresolved.push('territory-record-order-0x21aa58');return {entries,unresolved};}
  if(!Number.isFinite(verticalOffset)){unresolved.push('territories-waypoint-vertical-offset-unavailable');return {entries,unresolved};}
  const i=0,o=objects[0],r=records?.[i];
  if(!r){unresolved.push('territory-state-unavailable');return {entries,unresolved};}
  if(!finite(o.position)){unresolved.push('territory-position');return {entries,unresolved};}
  const relation=r.controllerDesignator===viewerDesignator?0:r.controllerDesignator!==8?2:1;
  let secondarySprite=11+i,flags=0xc0,alpha=1;
  if(r.stateE21C===1){secondarySprite=10;alpha=.25;}
  else if(r.stateE21C===2||r.stateE21C===3){
   flags=0xc1;
   if(!Number.isInteger(gameTicks)||!Number.isInteger(ticksPerSecond)){unresolved.push('territory-pulse-time-unavailable');return {entries,unresolved};}
   alpha=pulse(f(.25),f(.95),f(4),gameTicks,ticksPerSecond);
  }
  entries.push(entry('territory:'+i,[o.position[0],o.position[1],f(o.position[2]+f(verticalOffset))],{secondarySprite,relation,flags,alpha}));
  return {entries,unresolved};
 }
 /* Destination producers (G+E1A8 records: 0x1a61f8 sets +0x4B4 team 8, +0x4B8 0x440, +0x4BC type
  * mask; juggernaut 0x10000 = type 23, infection 0x1000 = type 19). 0x1a638c returns the first
  * entry whose object multiplayer flags have 0x100 (0x21aa2c), in record order (unmapped), so a
  * single active object is required. */
 function activeDestination(boundaries,type,unresolved,label){
  const live=(boundaries||[]).filter(b=>b.type===type&&b.team===8);
  if(live.some(b=>b.active===null)){unresolved.push(label+'-active-flag-unavailable');return null;}
  const active=live.filter(b=>b.active);
  if(active.length>1){unresolved.push(label+'-destination-record-order');return null;}
  if(active.length&&!finite(active[0].position)){unresolved.push(label+'-destination-position');return null;}
  return active[0]||null;
 }
 // Juggernaut 0x1801a4d70: datum 0, E+4 = 2, E+8 = 4, relation = !0x1a5440(viewer) (viewer player is
 // G+E19C and G+E1A4 == 0), flags 1, alpha 1, position destination +0x40.
 function juggernaut({viewerSlot,juggernautSlot,countdownTicks,boundaries,gameStateE118}){
  const entries=[],unresolved=[];
  if(!inProgress(gameStateE118,unresolved))return {entries,unresolved};
  const d=activeDestination(boundaries,23,unresolved,'juggernaut');if(!d)return {entries,unresolved};
  if(!Number.isInteger(juggernautSlot)||!Number.isFinite(countdownTicks)){unresolved.push('juggernaut-state-unavailable');return {entries,unresolved};}
  const isJuggernaut=viewerSlot===juggernautSlot&&countdownTicks===0;
  entries.push(entry('destination:'+d.datum,d.position,{secondarySprite:4,relation:isJuggernaut?0:1,flags:1}));
  return {entries,unresolved};
 }
 // Infection 0x1801abe20: only for a viewer who is not a zombie (0x1ad084); datum 0, E+4 = 2,
 // E+8 = 4, relation 0, flags 1, alpha 1, position haven +0x40. No alpha-zombie or last-man
 // navpoint exists: the infection +0xB8 slot (0x1807bc9b8) is the base builder 0x180202230.
 function infection({viewerZombie,boundaries}){
  const entries=[],unresolved=[];
  if(typeof viewerZombie!=='boolean'){unresolved.push('infection-viewer-role-unavailable');return {entries,unresolved};}
  if(viewerZombie)return {entries,unresolved};
  const d=activeDestination(boundaries,19,unresolved,'infection');
  if(d)entries.push(entry('haven:'+d.datum,d.position,{secondarySprite:4,relation:0,flags:1}));
  return {entries,unresolved};
 }
 /* Stand-attached objective weapon: parent node 0 transform x node-local offset (replicated
  * attachment, node-point quantization). Uses the stand's placement yaw only when its pitch and
  * roll are below 0.01 rad (the hill volume rule); otherwise the position stays unresolved. */
 function attachedPosition(parent,attachment){
  if(!parent||!finite(parent.position)||!Array.isArray(attachment?.local)||attachment.node!==0)return null;
  const r=parent.rotation;if(!Array.isArray(r)||Math.abs(r[1])>.01||Math.abs(r[2])>.01)return null;
  const c=Math.cos(r[0]),s=Math.sin(r[0]),[x,y,z]=attachment.local;
  return [parent.position[0]+c*x-s*y,parent.position[1]+s*x+c*y,parent.position[2]+z];
 }
 return {inProgress,goalRecord,ctf,assault,pulse,territories,juggernaut,infection,attachedPosition};
});
