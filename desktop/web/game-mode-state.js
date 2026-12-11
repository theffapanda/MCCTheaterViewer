/* Replicated game-engine state sampling (gamemode-state stream, 2026-10-25).
 * Source data: replay.gameModeState (decoder-worker tools/game-mode-state.cjs).
 * Every rule below cites the halo3.dll routine it transcribes (DLL SHA256
 * b209d845...). Unresolved inputs are returned as explicit reasons; nothing
 * here substitutes a guess for a missing input.
 */
(function(root){'use strict';
const le=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
function latest(rows,key){let lo=0,hi=rows?.length||0;while(lo<hi){const m=(lo+hi)>>>1;if(le(rows[m].key,key))lo=m+1;else hi=m;}return lo?rows[lo-1]:null;}
// Entity types (engine-globals vtable [0]) -> film/variant engine index
// (engine table 0x1808f3c60 vtable [0]); both fold to "return N" stubs.
const ENTITY_TO_VARIANT_ENGINE={0:2,1:1,2:9,3:3,4:4,5:8,6:7,7:5,8:10,9:6,10:12};
// chud_game_team_enum (H3EK tool.exe string table): bit order.
const GAME_TEAM={offense:1,defense:2,doesntApply:4,playerIsSpecial:8,playerSpecialAndDefense:16};
function forReplay(replay){const d=replay?.gameModeState;return d?.schema==='halo3-game-mode-state/v1'&&d.filmHash===replay.film?.sha256?d:null;}
function wrapperByte(replay,offset){
 const raw=replay?.gameVariant?.nativeWrapperBytes;if(!raw||offset<raw.offset||offset>=raw.offset+raw.hex.length/2)return null;
 const i=(offset-raw.offset)*2;return parseInt(raw.hex.slice(i,i+2),16);
}
function wrapperInt16(replay,offset){const lo=wrapperByte(replay,offset),hi=wrapperByte(replay,offset+1);if(lo===null||hi===null)return null;const v=lo|hi<<8;return v>=32768?v-65536:v;}
function bitValue(data,bit,key){return latest(data?.bits?.[bit],key)?.value??null;}
// Shared prefix group 0 (0x93abc / apply 0x2037cc): state+2 -> G+8 active
// designator mask, state+A[9] -> G+10 team per designator slot.
function designators(data,key){
 const g=bitValue(data,0,key);if(!g)return null;
 const teams=Array.from({length:9},(_,i)=>g.field02&(1<<i)?g['team'+i+'PlusOne']-1:-1);
 return {activeMask:g.field02,teams};
}
// 0xd2c48: first active designator slot holding `team`, else 8.
function designatorIndex(d,team){if(!d)return null;for(let i=0;i<9;i++)if(d.activeMask&(1<<i)&&d.teams[i]===team)return i;return 8;}
/* Goal-area objects (decoder tools/game-mode-state.cjs boundaryObjects) live at key. Position =
 * latest recorded/placement origin (boundary +0x40 from 0x399850 -> 0x3453dc object matrix; the
 * crate tags name no boundary center marker). active = mp properties flags bit 0x100 (0x21aa2c). */
function boundaries(data,key){
 const out=[];
 for(const b of data?.boundaryObjects||[]){
  if(!le(b.start,key)||b.end&&le(b.end,key))continue;
  let position=null;for(const p of b.positions||[]){if(!le([p[0],p[1]],key))break;position=[p[2],p[3],p[4]];}
  let flags=null;for(const f of b.flags||[]){if(!le(f.key,key))break;flags=f.value;}
  out.push({datum:b.datum,type:b.type,team:b.team,teamSource:b.teamSource,spawnOrder:b.spawnOrder,rotation:b.rotation,position,multiplayerFlags:flags,active:flags===null?null:!!(flags&0x100)});
 }
 return out;
}
// weapon +0x182 objective slot (replicated weapon state19) of each objective weapon at key.
function objectiveWeaponSlots(data,key){const out={};for(const [datum,rows]of Object.entries(data?.weaponObjectiveSlots||{})){const r=latest(rows,key);if(r)out[datum]=r.slot;}return out;}
function sample(data,clock,order=Infinity,{ticksPerSecond=null}={}){
 if(!data)return null;const key=[clock,order],out={engine:data.engine,entityType:data.entityType,designators:designators(data,key)};
 const v=bit=>bitValue(data,bit,key);
 // Shared prefix group 2 = state+0x24 <-> G+E118 (build 0x20370f..203727). 0xfc5c0 (objective
 // producers' gate) requires G+E118 == 1 plus a second condition ([tls+0x48]+0x11 == 4 or
 // G+0x13E0C == 1) that is not replicated.
 out.gameStateE118=v(2)?.value??null;
 // Group 0 state+6 -> G+0xC (apply 0x2037cc): team mask tested by 0xd2b70 (team game && team <= 7).
 out.activeTeamMaskG0C=v(0)?.field06??null;
 if(data.boundaryObjects)out.boundaries=boundaries(data,key);
 if(data.weaponObjectiveSlots)out.objectiveWeaponSlots=objectiveWeaponSlots(data,key);
 if(data.objectiveConstants)out.objectiveConstants=data.objectiveConstants;
 if(data.entityType===1){
  // CTF (decoder type 1): unsent groups keep the engine init 0x19b9a4 values: F844 zeroed by the
  // G+E19C..+0x16D8 memset, F7E8/F80C set to -1; F7D8 (defensive team) is not initialised there.
  out.ctf={defensiveTeamF7D8:v(6)?.defensiveTeam??null,
   touchReturnTimersF7E8:v(8)?.touchReturnTimers??Array(9).fill(-1),
   flagResetTimersF80C:v(9)?.flagResetTimers??Array(9).fill(-1),
   flagWeaponFlagsF844:v(10)?.flagWeaponFlags??Array(9).fill(0),   // bit 0 set at 0x19ebb2 (left home), cleared by 0x19b848 (reset)
   helperFlagsF7E4:v(11)?.helperFlags??null};
 }else if(data.entityType===2){
  const team=v(6),seconds=v(13),arming=v(12),flags=v(14),f828=v(15),f7e4=v(11);
  out.assault={teamF7D8:team?.team??null,flagsF7E4:f7e4?.value??null,
   slots:Array.from({length:9},(_,i)=>({slot:i,
    secondsF80C:seconds?.elements?.[i]??null,       // +1 per tps ticks (0x1aa156/0x1aa209); fuse vs wrapper+0x1C6, reset vs wrapper+0x1C0
    armingTicksF7E8:arming?.elements?.[i]??null,    // arming meter numerator (0x1aaab0, 0x10085c)
    flagsF81E:flags?.elements?.[i]??null,           // bit 2 = armed (0x10085c, cleared at detonation 0x1aa257)
    armed:flags?.elements?Boolean(flags.elements[i]&4):null,
    valueF828:f828?.elements?.[i]??null}))};
 }else if(data.entityType===5){
  // tag_test encoder labels (0x140288fb3..289838): "territory-controller-index" (record +0x7C, a
  // designator; 8 = none, producer 0x1a7105), "territory-capture-time" (+0x74 byte per team),
  // "territory-state" (+0x80; producer 0x1a7113: 1 dim, 2/3 pulsing).
  out.territories={territories:Array.from({length:8},(_,i)=>{const g=v(6+i);return g?{territory:i,ownerE218:g.owner,teamBytesE210:g.teamBytes,stateE21C:g.state,controllerDesignator:g.owner,captureTime:g.teamBytes}:null;}),
   valueE5CC:v(14)?.value??null,valueE5D0:v(15)?.value??null,valueE5D4:v(16)?.value??null};
 }else if(data.entityType===6){
  // apply 0x1a506c: player -> G+E19C; seconds -> G+E1A0 and G+E1A4=tps*seconds.
  // countdownTicksE1A4: the value apply writes (0x1a50f6); a client-side
  // decrement in 0x1a52a0 between updates is not modelled.
  const seconds=v(7)?.seconds??null;
  out.juggernaut={playerIndex:v(6)?.player??null,countdownSeconds:seconds,countdownTicksE1A4:seconds===null||!Number.isFinite(ticksPerSecond)?null:seconds*ticksPerSecond,flagE1A2:v(8)?.flag??null};
 }else if(data.entityType===8){
  out.infection={zombiePlayerMask:v(6)?.mask??null,initialZombieMaskE19E:v(7)?.mask??null,safeHavenPlayerMask:v(8)?.mask??null,
   safeHavenTicks:v(9)?.value??null,zombieTeamMask:v(10)?.mask??null};
 }else if(data.entityType===10){
  out.gunGame={levels:v(6)?.levels??null,globalLevelE420:v(7)?.value??null,valueE422:v(8)?.value??null,
   playerSecondsE428:Array.from({length:16},(_,i)=>v(9+i)?.value??null)};
 }else if(data.entityType===9){
  // VIP apply 0x1a4150: mask bit 6+i (i=0..7) -> 0xe5e28(state+2C+2i) -> G+E19C+4i.
  // Index i is the replicated array slot; its team meaning is not traced here.
  out.vip={playerE19C:Array.from({length:8},(_,i)=>{const g=v(6+i);return g?g.valuePlusOne-1:null;})};
 }else if(data.entityType===7){
  out.sandbox={value36:v(6)?.value??null,elements38:v(7)?.elements??null,value34:v(8)?.value??null,value80:v(9)?.value??null,value84:v(10)?.value??null};
 }
 return out;
}
// Infection 0x1ad084/0x1ad0d0: zombie = mask bit set, human = bit clear, both
// excluding 0xfe924 (eliminated: 0x19957c && unit -1 && player+1EE == 0).
// 0x19957c is false when wrapper+0x109 == 0 and wrapper+0x10A == 0.
function infectionEliminationResolvable(replay){return wrapperByte(replay,0x109)===0&&wrapperByte(replay,0x10a)===0;}
function infectionPlayer(replay,data,slot,clock,order=Infinity){
 const mask=bitValue(data,6,[clock,order])?.mask;
 if(data?.entityType!==8||mask==null)return {zombie:null,reason:'infection-zombie-mask-unavailable'};
 if(!infectionEliminationResolvable(replay))return {zombie:null,reason:'infection-elimination-predicate-unresolved'};
 return {zombie:Boolean(mask&(1<<slot)),human:!(mask&(1<<slot)),source:'0x1ad084'};
}
// 0x1ad4d8: the only human, or -1.
function infectionLastMan(replay,data,slots,clock,order=Infinity){
 let found=-1;for(const s of slots){const p=infectionPlayer(replay,data,s,clock,order);if(p.zombie===null)return {slot:null,reason:p.reason};if(p.human){if(found!==-1)return {slot:-1};found=s;}}
 return {slot:found};
}
/* CHUD game team word (0x2ccdc3..0x2cce6e, chud_game_team_enum):
 *  special ([user+0x62C] bit 3) takes precedence -> source not traced in halo3.dll;
 *  else bf484 "no sided roles" -> doesn't apply (4);
 *  else role = engine vfunc +0x160 (0x202928 -> 0xd2c48(player team); infection
 *  0x1ab8a8 -> zombie): role != 0 -> offense (1), role == 0 -> defense (2). */
function teamRole(replay,data,{team,playerSlot=null,clock,order=Infinity}){
 const key=[clock,order],engine=replay?.gameVariant?.engineType??null;
 const result={schema:'halo3-chud-game-team/v1',gameTeamFlags:null,offense:null,defense:null,doesntApply:null,
  roleIndex:null,specialResolved:false,specialSource:'user-state+0x62C bit 3 (writer not traced in halo3.dll)',unresolved:[]};
 if(engine===null||!replay.gameVariant){result.unresolved.push('game-variant-unavailable');return result;}
 if(replay.gameVariant.noSidedRoles){result.doesntApply=true;result.gameTeamFlags=GAME_TEAM.doesntApply;result.offense=result.defense=false;return result;}
 result.doesntApply=false;
 let role=null;
 if(engine===10){const p=Number.isInteger(playerSlot)?infectionPlayer(replay,data,playerSlot,clock,order):{zombie:null,reason:'infection-player-slot-required'};if(p.zombie===null)result.unresolved.push(p.reason);else role=p.zombie?1:0;}
 else{const d=designators(data,key);if(!d)result.unresolved.push('designators-unavailable');else if(!Number.isInteger(team))result.unresolved.push('player-team-unavailable');else role=designatorIndex(d,team);}
 if(role===null)return result;
 result.roleIndex=role;result.offense=role!==0;result.defense=role===0;
 result.gameTeamFlags=role!==0?GAME_TEAM.offense:GAME_TEAM.defense;
 return result;
}
/* Hostility (engine vtable +0x168, arguments are game teams):
 *  common 0x202a4c: hostile unless both teams are valid and equal.
 *  infection 0x1acc74: bit(A) xor bit(B) of zombie team mask G+E1A4 (bt on a
 *   zero-extended word: teams outside 0..15, including -1, read 0).
 *  juggernaut 0x1a5ccc: without wrapper+0x1BA bit0 (variant object +0x1B6) the
 *   common rule; with it no one is hostile while G+E1A4 > 0, the common rule with
 *   no juggernaut, otherwise hostile only when the juggernaut's team is A or B. */
const COMMON=new Set([1,2,3,4,5,6,8,9,12,13]);
function common(a,b){return a===-1||b===-1||a!==b;}
function hostile(replay,data,teamA,teamB,{clock,order=Infinity,teamOfPlayer=null}={}){
 const engine=replay?.gameVariant?.engineType;
 if(!Number.isInteger(teamA)||!Number.isInteger(teamB))return {hostile:null,reason:'game-team-unavailable'};
 if(COMMON.has(engine))return {hostile:common(teamA,teamB),rule:'0x202a4c'};
 const key=[clock,order];
 if(engine===10){
  const mask=data?.entityType===8?bitValue(data,10,key)?.mask:null;
  if(mask==null)return {hostile:null,reason:'infection-zombie-team-mask-unavailable'};
  const bit=t=>t>=0&&t<16?(mask>>t)&1:0;return {hostile:Boolean(bit(teamA)^bit(teamB)),rule:'0x1acc74'};
 }
 if(engine===7){
  const flags=wrapperByte(replay,0x1ba);if(flags===null)return {hostile:null,reason:'juggernaut-variant-flags-unavailable'};
  if(!(flags&1))return {hostile:common(teamA,teamB),rule:'0x1a5ccc-not-allied'};
  if(data?.entityType!==6)return {hostile:null,reason:'juggernaut-state-unavailable'};
  const seconds=bitValue(data,7,key)?.seconds,player=bitValue(data,6,key)?.player;
  if(seconds==null||player==null)return {hostile:null,reason:'juggernaut-state-unavailable'};
  // Client E1A4 = tps*seconds at apply (0x1a50f6); its sign follows seconds.
  if(seconds>0)return {hostile:false,rule:'0x1a5ccc-countdown'};
  if(player===-1)return {hostile:common(teamA,teamB),rule:'0x1a5ccc-no-juggernaut'};
  const t=typeof teamOfPlayer==='function'?teamOfPlayer(player):null;
  if(!Number.isInteger(t))return {hostile:null,reason:'juggernaut-team-unavailable'};
  if(t!==teamA&&t!==teamB)return {hostile:false,rule:'0x1a5ccc-allied'};
  // Paths A (game options+0x28 == 1) and B (G+E6A8) differ only for A==B==T.
  if(teamA===teamB)return {hostile:null,reason:'juggernaut-path-unresolved'};
  return {hostile:true,rule:'0x1a5ccc-juggernaut'};
 }
 return {hostile:null,reason:'boarding-mode-hostility-unresolved',engineType:engine??null};
}
/* Assault CHUD arming meter, engine vtable +0x20 0x1aaab0 (fills HUD state
 * +0xD6 "arming meter available", +0xD8 "arming meter frac"; CHUD input 20 at
 * 0x2cefe7 reads user+0x560 = 0x488+0xD8):
 *  slot = team, or 8 when wrapper+0x1B8 (variant +0x1B4) == 2; time = wrapper+0x1C2.
 *  arming: FEB4C(slot) finds a registered objective (0x11a4b4 registers the
 *   object and writes object+0x182 = slot together; weapons replicate +0x182 as
 *   weaponObjectiveSlot), G+F7E8[slot] > 0, !(F81E[slot] & 4), and the player's
 *   unit carries a multiplayer weapon type 1 (0x14b0c4 / 0x363cd8 tag +0x3E4).
 *  disarming (overrides): an armed slot other than the player's team whose goal
 *   (0x1aaffc) is the player's designator and whose zone contains the player
 *   (0x39959c); time = wrapper+0x1C4. Not evaluated: returns unresolved.
 *  frac = F7E8[slot] / (tps * time) (0x1aad14). */
function registeredObjective(data,slot,key,isLive){
 for(const [datum,rows]of Object.entries(data.weaponObjectiveSlots||{})){const r=latest(rows,key);if(r?.slot===slot&&isLive(datum))return datum;}
 return null;
}
function armingMeter(replay,data,{team,carriesBomb,clock,order=Infinity,ticksPerSecond,isLiveWeapon}){
 const out={available:false,frac:null,slot:null,path:null,objectiveDatum:null,unresolved:[],source:'0x1aaab0'};
 if(replay?.gameVariant?.engineType!==9||data?.entityType!==2)return out;
 const key=[clock,order],arming=bitValue(data,12,key)?.elements,flags=bitValue(data,14,key)?.elements;
 const kind=wrapperInt16(replay,0x1b8),time=wrapperInt16(replay,0x1c2);
 if(!Number.isInteger(team))out.unresolved.push('player-team-unavailable');
 if(!arming||!flags)out.unresolved.push('assault-objective-state-unavailable');
 if(kind===null||time===null)out.unresolved.push('assault-variant-options-unavailable');
 if(typeof carriesBomb!=='boolean')out.unresolved.push('carried-objective-weapon-unavailable');
 if(!Number.isFinite(ticksPerSecond))out.unresolved.push('ticks-per-second-unavailable');
 if(typeof isLiveWeapon!=='function')out.unresolved.push('live-weapon-predicate-unavailable');
 if(out.unresolved.length)return out;
 // The disarm loop can only override when some other slot is armed.
 if(flags.some((f,i)=>i!==team&&f&4)){out.unresolved.push('disarm-path-goal-zone-untested');return out;}
 const slot=kind===2?8:team;if(slot<0||slot>8)return out;
 const objective=registeredObjective(data,slot,key,isLiveWeapon);
 if(objective&&arming[slot]>0&&!(flags[slot]&4)&&carriesBomb){
  out.available=true;out.slot=slot;out.path='arming';out.objectiveDatum=objective;out.frac=Math.fround(arming[slot]/Math.fround(ticksPerSecond*time));
 }
 return out;
}
/* Per-slot assault objective state for analysis panels. armed = F81E bit 2;
 * fuse: while armed, F80C counts whole seconds (0x1aa209) to the detonation
 * limit wrapper+0x1C6 (0x1aa1df/0x1aa233); arming fraction uses the CHUD rule
 * F7E8 / (tps * wrapper+0x1C2) from 0x1aaab0. */
function assaultSlots(replay,data,clock,order=Infinity,ticksPerSecond){
 const s=sample(data,clock,order)?.assault;if(!s)return [];
 const fuseLimit=wrapperInt16(replay,0x1c6),armTime=wrapperInt16(replay,0x1c2);
 return s.slots.filter(x=>x.armed||x.armingTicksF7E8>0).map(x=>({slot:x.slot,armed:x.armed,
  fuseSeconds:x.armed?x.secondsF80C:null,fuseLimitSeconds:x.armed?fuseLimit:null,
  armingFraction:!x.armed&&x.armingTicksF7E8>0&&armTime>0&&Number.isFinite(ticksPerSecond)?Math.fround(x.armingTicksF7E8/Math.fround(ticksPerSecond*armTime)):null}));
}
/* Waypoint trait (player +0x211 = composed traits +0x15), read by the navpoint eligibility
 * 0x202548 (3 = everyone, 2 = allies). 0x1498d8 composes a stack copy: default byte 2, then
 * variant vtable +0xD8 (base traits), +0xE0 (engine traits), 0x149a48 (powerups), then respawn
 * traits (wrapper+0x110) while active; 0x1494bc replaces only nonzero bytes and 0x149c00 stores
 * 1..3. Film offsets are wrapper-relative (variant object = wrapper+4). Trait blocks are 0x1C
 * bytes; their +0xA/+0xB weapon bytes read 0xFE (unchanged) at each block in the VIP film.
 *  base traits object+0x130 -> wrapper 0x149; powerups object+0x150/+0x16C/+0x188 (0x149a48,
 *  durations wrapper+0x1A8..AA) -> 0x169/0x185/0x1a1; respawn wrapper+0x110 -> 0x125.
 *  VIP (0x1a3440..3500, variant object [0x1846b7780]): designator VIP with a unit -> VIP traits
 *  object+0x1FA (0x213); else the designator's VIP has a unit and the player is inside its
 *  influence cylinder G+E1C0+designator*0x50 (0x39959c) -> object+0x1DE (0x1f7); else
 *  object+0x1B2 bit 0 and designator 0 -> object+0x1C2 (0x1db).
 *  Oddball (0x19fcc8, [0x1846b7770]): carrying weapon type 2 -> object+0x1C0 (0x1d9). */
const WAYPOINT_ENGINE_TRAITS={6:'vip',3:'oddball'};
function waypointTrait(replay,{vip=false,vipHasUnit=null,designator=null,insideVipInfluence=null,ballCarrier=false}={}){
 const engine=replay?.gameVariant?.engineType,unresolved=[],b=o=>wrapperByte(replay,o);
 let value=2;const layer=(o,name)=>{const x=b(o);if(x===null){unresolved.push(name+'-bytes-unavailable');return;}if(x>0)value=x;};
 layer(0x149,'base');
 if(engine===6){
  if(designator===null)unresolved.push('vip-designator-unavailable');
  else if(designator!==8){
   // vip: the caller's player is its designator's VIP and has a unit (0x1a424c, 0x1a420c).
   if(vip)layer(0x213,'vip');
   else{
    const team=b(0x1b6)!==null&&b(0x1b6)&1&&designator===0;
    const pick=inside=>inside?b(0x1f7):team?b(0x1db):0;
    if(vipHasUnit===null)unresolved.push('vip-unit-unavailable');
    else if(vipHasUnit&&insideVipInfluence===null){if(pick(true)!==pick(false))unresolved.push('vip-influence-area');else if(pick(false))value=pick(false);}
    else if(vipHasUnit&&insideVipInfluence)layer(0x1f7,'vip-proximity');
    else if(team)layer(0x1db,'vip-team');
   }
  }
 }else if(engine===3){if(ballCarrier)layer(0x1d9,'oddball-carrier');}
 else if(!(engine in WAYPOINT_ENGINE_TRAITS))unresolved.push('engine-traits-untraced');
 // 0x149a48 needs the player's powerup timers (player +0x218), which films do not carry.
 if([0x169,0x185,0x1a1].some(o=>b(o)))unresolved.push('powerup-traits');
 // Respawn traits apply only inside the respawn-trait window (not decoded).
 if(b(0x125))unresolved.push('respawn-traits');
 return {value,unresolved,source:'0x1498d8'};
}
/* Gun game CHUD state. Engine vtable +0x20 0x1ad784 writes HUD block +0x1A4 bits 0..2, which
 * 0x2cd165..0x2cd1df copy into chud_misc_state "variant custom a/b/c" (0x100/0x200/0x400) unless
 * the round start period (block +0x6E) is set, which leaves them unchanged.
 *  levels = G+E19C count (state group 6); kills per tier 0x1ae994 = [1,2,3,5][wrapper+0x1C0], else 10.
 *  tier 0x1aeaa4: wrapper+0x1C1 == 2 -> G+E420; else score / kills per tier, team score (0xfb66c)
 *   when 0x1ae964 else player score (0xfb610), 0 for a negative score, at most levels - 1.
 *  next tier 0x1aeb38: tier + 1 below levels - 1, else 0 when wrapper+0x1C1 == 2, else -1.
 *  0x1ae964 = team game (0xd2b34) && wrapper+0x1C1 == 1.
 *  custom a = levels > 1 && next != -1. Then, only when wrapper+0x1CE != -1: custom c when
 *  wrapper+0x1C1 == 2 || 0x1ae964, else custom b. Token U+E470 (table 0x1808066d0 -> 0x1802ea528):
 *  seconds = wrapper+0x1C1 == 2 ? G+E422 : G+E428[player], formatted "%d:%02d" (0x180805c08).
 *  Token U+E471 (0x1802ea5b4, the whole string gun_game_next_tier): level record of the next tier
 *  (0x1aeb74: primary, secondary, third weapon tag, equipment tag) -> " <char> " for each non-zero
 *  character, in this order: secondary definition +0x120 (secondary != -1), primary definition +0x11C,
 *  equipment definition +0x11C (equipment != -1). Characters = replay.map.itemHudIcons[tag]
 *  (tools/worker-item-hud-icons-patch.cjs). */
function gunGameChud(replay,data,{slot,teamScore=null,playerScore=null,roundStartPeriod=null,clock,order=Infinity}){
 const out={customA:false,customB:false,customC:false,timerText:null,nextTier:null,nextTierText:null,unresolved:[],source:'0x1ad784'};
 if(replay?.gameVariant?.engineType!==12||data?.entityType!==10){out.unresolved.push('not-gun-game');return out;}
 if(roundStartPeriod!==false){out.unresolved.push(roundStartPeriod?'round-start-period-holds-previous-bits':'round-start-period-unavailable');return out;}
 const s=sample(data,clock,order)?.gunGame,mode=wrapperByte(replay,0x1c1),killsByte=wrapperByte(replay,0x1c0),timeLimit=wrapperInt16(replay,0x1ce);
 if(!s||!Array.isArray(s.levels)){out.unresolved.push('gun-game-levels-unavailable');return out;}
 if(mode===null||killsByte===null||timeLimit===null){out.unresolved.push('gun-game-variant-bytes-unavailable');return out;}
 const levels=s.levels.length,last=levels-1,perTier=[1,2,3,5][killsByte]??10;
 const shared=!!replay.gameVariant.teamsEnabled&&mode===1;
 let tier;
 // G+E420 is replicated only once it changes; the engine clears its gun game globals at init (memset of G+E19C..), so no
 // row yet means level 0. Engine video (Assembly asq_descent_4127F544, ticks 1700..1796, first row at 1799): the timer
 // "NEXT SHARED TIER IN 0:00" and the next tier's icons are already drawn.
 if(mode===2)tier=s.globalLevelE420??0;
 else{const score=shared?teamScore:playerScore;if(!Number.isFinite(score)){out.unresolved.push(shared?'team-score-unavailable':'player-score-unavailable');return out;}
  tier=Math.min(score<0?0:Math.trunc(score/perTier),last);}
 const next=tier<last?tier+1:mode===2?0:-1;
 if(levels<=1)return out;
 out.customA=next!==-1;out.nextTier=next;
 const level=next>=0&&next<levels?s.levels[next]:null,icons=replay.map?.itemHudIcons;
 if(level&&icons){const icon=(tag,k)=>Number.isInteger(tag)&&tag!==-1?icons[tag&0xffff]?.[k]??null:0;
  const chars=[icon(level.weapons?.[1],1),icons[level.weapons?.[0]&0xffff]?.[0]??null,icon(level.equipment,0)];
  if(chars.some(c=>c===null))out.unresolved.push('gun-game-item-icon-unavailable');
  else out.nextTierText=chars.filter(c=>c!==0).map(c=>' '+String.fromCharCode(c)+' ').join('');}
 else if(level)out.unresolved.push('gun-game-item-icons-unavailable');
 if(out.customA&&timeLimit!==-1){out.customC=mode===2||shared;out.customB=!out.customC;}
 const seconds=mode===2?s.valueE422:Number.isInteger(slot)?s.playerSecondsE428?.[slot]:null;
 if(Number.isInteger(seconds)){const m=Math.trunc(seconds/60);out.timerText=m+':'+String(seconds-m*60).padStart(2,'0');}
 else out.unresolved.push('gun-game-timer-unavailable');
 return out;
}
/* G+F7E6 (not replicated; set by the engine init from the variant):
 *  CTF 0x19b9a4: variant object +0x1B2 (wrapper 0x1B6, tag_test setter 0x14060ffe0 "ctf-game-type")
 *   == 1 -> bit 0, == 2 -> bit 1. Films: ONE FLAG CTF 1, MULTI FLAG CTF 0.
 *  Assault 0x1a9b8f: variant object +0x1B4 word (wrapper 0x1B8) == 1 -> bit 0, == 2 -> bit 1. */
function objectiveModeBitsF7E6(replay){
 const engine=replay?.gameVariant?.engineType,mode=engine===1?wrapperByte(replay,0x1b6):engine===9?wrapperInt16(replay,0x1b8):null;
 if(mode===null)return null;return (mode===1?1:0)|(mode===2?2:0);
}
const api={forReplay,sample,boundaries,objectiveWeaponSlots,objectiveModeBitsF7E6,assaultSlots,waypointTrait,gunGameChud,designators,designatorIndex,teamRole,hostile,armingMeter,infectionPlayer,infectionLastMan,wrapperByte,wrapperInt16,
 GAME_TEAM,ENTITY_TO_VARIANT_ENGINE};
if(typeof module!=='undefined'&&module.exports)module.exports=api;root.HaloGameModeState=api;
})(globalThis);
