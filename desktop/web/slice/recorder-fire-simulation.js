// Recorder (local machine) weapon fire + predicted magazine state, re-simulated from recorded
// player commands. halo3.dll MCC retail (sha256 b209d845...efb63). The film carries no
// weapon_fire events for the recording machine's own players (the machine emits them instead of
// receiving them); native playback re-runs their weapon update from the recorded commands.
//
// Command -> weapon inputs
//  E8DD8 -> 0x180350ED4: unit control +0x188 = film action controls (after E7C68/E7EFC) | bit 16;
//   +0x210/+0x214 = trigger analogs. E7C68 keeps held bits except mask 0xF0800074 (edge only).
//  Unit update 0x18034ED00 (0x18034F575..F6CB) -> 0x1803628DC writes weapon +0x172 for the weapon
//   in hand h (h 0: +0x262, 1: +0x263), base = 19 + 5h:
//   control bit base -> 0x2 (input 0 down), base+1 -> 0x4 ([rbp-59h] = 4 at 0x18034EF02, input 1
//   down), base+2 -> 0x8, base+3 -> 0x10, base+4 -> 0x1, control bit 32 -> 0x100 (input 2 down),
//   unit action using the weapon channel (0x18038D450) -> 0x20, player +0x47/+0x48 > 0 -> 0x40,
//   unit +0x298 != -1 -> 0x80.
// Weapon update 0x18035F828 (held weapons are updated after their unit, same tick):
//  0x18035FC47 heat (native-weapon-heat-state.js), 0x18035FF84 busy word +0x17E decrement,
//  0x18035FFA1 hold +0x17B decrement (0 -> 0x18036329C live = shadow), 0x180360004 busy
//  0x180364A34 (+0x172 bit 5, +0x17E > 0, +0x180 > 0, overheated), magazine update 0x18035F174,
//  trigger loop 0x180360088, barrel loop 0x18036023E.
// Objective items (flag, ball, bomb: weapon definition +0x18C bit 0, 0x180363C24): E7EFC
//  0x1800E8972..E899D keeps the unit's weapon selection, and control bit 19 (hand-0 trigger input 0)
//  or 29 (grenade) calls 0x1800EAD68, which drops the hand-0 weapon instead: unit action 0x2E
//  (0x180379C08), or on a distributed client the weapon_drop request 0x180020408 (event 20). The
//  objective has no barrels, so the trigger never fires it. The drop reaches the recorder only as
//  replicated inventory: the dropped slot is empty and the desired slot another weapon. The unit
//  action update then switches (0x1803B0198), put-away 0x1803AF7DC finds the hand empty
//  (0x180356388 -1) and equip 0x1803AFBE8 runs with skip 0 (request +6). Weapon ready 0x180362598
//  loads +0x17E = 0x1802C1CAC(weapon, 0x26 'ready', mode 1). The drop action start 0x1803B2DAC,
//  on the authority, equips the same way. A trigger still held from the drop therefore fires
//  nothing until that ready animation ends (see dropDraw).
//  Trigger state +0x218+12t (byte), flags +0x21E+12t; barrel state +0x1B0+0x34b:
//  +0x1B0 ticks since shot, +0x1B1 state, +0x1B2 timer, +0x1B4 flags, +0x1B6 shots this burst,
//  +0x1C0 rate fraction, +0x1D4 extra-shot accumulator, +0x1D8 recovery fraction accumulator.
// Gate 0x1803653C0, fire 0x180366858, can-fire 0x18036590C, stop 0x180367F00 (0x180367E20),
// recovery 0x180368050, idle 0x180367D28, request 0x18036679C, release 0x180366804.
// Charge / autofire / lock-on (trigger state byte +0x218: 0 idle, 1 charging, 2 charged,
// 3 tracking, 4 spewing, 5 acquiring, 6 locked; timer +0x21C; flags +0x21E):
//  begin charging 0x180367C00 (state 1, timer = charging time), charged 0x1803663C4 (state 2,
//  timer = charged time), discharge 0x180366484 (secondary barrel, or state 4 when spew time > 0),
//  overcharged 0x1803666F8 (action 2 discharge), to idle 0x18036781C, can charge 0x18036790C,
//  battery depleted 0x18036B19C (age 0x18036B14C, infinite ammo 0x18036AD48), autofire analog
//  evaluator 0x180365BF0, lock 0x18036ADD4 (unit +0x21C target, +0x220 model target, +0x224 >= 1),
//  locked 0x180367A68. primary_charged export 0x180364FB0 (trigger 0).
// Analog trigger: film action triggers[h] (5 bits) -> 0x1800A35F8(v, 0, 1, 5, no exact midpoint)
//  = v/31 at action +0x30/+0x34 (decode 0x18004F33D..F379) -> unit +0x210/+0x214 (0x180350F1E)
//  -> weapon +0x174 = trunc(f * 255) (0x18036295A).
// Battery: barrel +0xE8 age per round (multiplayer; 0x1803672DA) -> 0x180364C44; weapon flag 6
//  "cannot fire at maximum age" gates can-fire (0x1803659F6) and fire (0x180366CF6) unless
//  barrel flag 14 "can fire at maximum age"; charged drain +0x60 per tick (0x180360690).
import {weaponHeatDefinitions,updateWeaponHeat,fireWeaponHeat} from './native-weapon-heat-state.js';
import {resolveReloadAnimation,animationTicks,graphEntry,magazineTimers} from './native-weapon-magazine-state.js';
export const RECORDER_FIRE_SCHEMA='halo3-recorder-fire/v1';
const f32=Math.fround;
// 0x1800F3A88(seconds): float32 seconds * tps, round half away from zero.
const ticks=(s,tps)=>{const x=f32(f32(tps)*f32(s));return Math.trunc(f32(x+(x>=0?0.5:-0.5)));};
// 0x180363350 hold (xmmword 0x180A45CB0 +8 = 1.0 s), simulation 4 only; spew request window
// +0x21A uses +4 = 0.1 s (0x180361163).
const HOLD_SECONDS=1.0,SPEW_WINDOW_SECONDS=0.1,SIMULATION_DIST_CLIENT=4;
const bit=(v,b)=>Math.floor(v/2**b)%2===1;
// weapon-state.json weapons[tag].fire (WeaponFireAssets.cs, raw cache offsets).
export function weaponFireDefinitions(weaponState,replay){
 const out=new Map();
 if(!weaponState||weaponState.schema!=='mcc-weapon-state-assets/v1'||weaponState.sourceMapHash!==replay?.map?.sha256)return out;
 for(const [tag,w]of Object.entries(weaponState.weapons||{})){
  const d=w?.fire;if(!d||!Array.isArray(d.triggers)||!Array.isArray(d.barrels))continue;
  out.set(Number(tag),{tagIndex:Number(tag),flags:d.flags>>>0,weaponType:d.weaponType,trackingType:d.trackingType,ageRateOfFirePenalty:f32(d.ageRateOfFirePenalty),
   magazines:(d.magazines||w.magazines||[]).map(m=>({flags:m.flags,roundsLoadedMaximum:m.roundsLoadedMaximum,roundsReloaded:m.roundsReloaded})),
   triggers:d.triggers.map(t=>({flags:t.flags>>>0,input:t.input,behavior:t.behavior,primaryBarrel:t.primaryBarrel,secondaryBarrel:t.secondaryBarrel,
    autofireTime:f32(t.autofireTime),autofireThrow:f32(t.autofireThrow),secondaryAction:t.secondaryAction,primaryAction:t.primaryAction,
    chargingTime:f32(t.chargingTime),chargedTime:f32(t.chargedTime),overchargedAction:t.overchargedAction,cancelledTriggerThrow:t.cancelledTriggerThrow,
    spewTime:t.spewTime==null?null:f32(t.spewTime),chargedDrainRate:t.chargedDrainRate==null?null:f32(t.chargedDrainRate),
    lockOnHoldTime:t.lockOnHoldTime==null?null:f32(t.lockOnHoldTime)})),
   barrels:d.barrels.map(b=>({flags:b.flags>>>0,rps:[f32(b.roundsPerSecond[0]),f32(b.roundsPerSecond[1])],shotsPerFire:[b.shotsPerFire[0],b.shotsPerFire[1]],
    fireRecoveryTime:f32(b.fireRecoveryTime),softRecoveryFraction:f32(b.softRecoveryFraction),magazine:b.magazine,roundsPerShot:b.roundsPerShot,
    minimumRoundsLoaded:b.minimumRoundsLoaded,accel:f32(b.runtimeRateOfFireAcceleration),decel:f32(b.runtimeRateOfFireDeceleration),
    heatPerRound:f32(b.heatGeneratedPerRound??0),agePerRound:b.ageGeneratedPerRound==null?null:f32(b.ageGeneratedPerRound)}))});
 }
 return out;
}
// Trigger behaviors (tag_test enum table 0x1418C6830: spew, latch, latch-autofire, charge,
// latch-zoom, latch-rocketlauncher, spew-charge, sword-charge), idle handlers switched at
// 0x1803609C2: 0 spew 0x18036112F, 1 latch 0x18036103A, 2 latch-autofire 0x180360DB1, 3/7 charge
// 0x180360A06, 4 latch-zoom 0x180360CFB, 5 latch-rocketlauncher 0x180360B45, 6 spew-charge
// 0x180360A4E. Non-idle states switched at 0x180360138: 1 0x1803608A8, 2 0x180360671,
// 3/7 0x1803605E8, 5 0x1803604A1, 6 0x1803602B3; state 4 has no handler (default 0x180360187).
// Autofire actions (0x1418C68A8): 0 fire, 1 charge, 2 track, 3 fire other. Overcharged actions
// (0x1418C67E0): 0 none, 1 explode, 2 discharge. Weapon types (0x1418C7490): 3 plasma pistol,
// 7 splaser. Tracking types: 0 none, 1 human, 2 plasma.
const BEHAVIORS=new Set([0,1,2,3,4,6]);
const DEF_CANNOT_FIRE_AT_MAX_AGE=1<<6,DEF_AGES_WITH_EACH_KILL=1<<20;// weapon flags (tag_test 0x1418C7190)
const BARREL_CANT_FIRE_WHEN_OTHERS_FIRING=1<<9,BARREL_CANT_FIRE_WHEN_OTHERS_RECOVERING=1<<10,BARREL_CAN_FIRE_AT_MAX_AGE=1<<14,BARREL_ONE_EFFECT_PER_BURST=1<<15;// barrel flags (0x1418C4B20)
function unsupported(def,{analog,lockable}){
 if(!def)return 'weapon-state.json fire definition missing';
 for(const t of def.triggers){
  if(!BEHAVIORS.has(t.behavior))return 'trigger behavior '+t.behavior+(t.behavior===5?' (latch-rocketlauncher acquire/lock states 3/5)':' (sword-charge lunge 0x1803665B3)')+' not modelled; no shipped multiplayer weapon uses it';
  if(t.input!==0)return 'trigger input '+t.input+' not traced';
  if(t.behavior===4&&t.secondaryBarrel!==t.primaryBarrel&&t.secondaryBarrel!==-1)return 'latch-zoom with a distinct zoomed barrel needs unit +0x298 (untraced)';
  if(t.behavior===2&&!analog)return 'latch-autofire needs the recorded analog trigger (playerInputFrames[].actions[].triggers)';
  if([2,3,6].includes(t.behavior)&&(t.chargingTime==null||t.spewTime==null||t.chargedDrainRate==null))return 'weapon-state.json predates the charge fields (WeaponFireAssets rebuild)';
  if(t.behavior===2&&(t.primaryAction===2||t.secondaryAction===2))return 'autofire action "track" (trigger state 3 0x1803605E8) not modelled';
  if([2,3,6].includes(t.behavior)&&t.spewTime>0)return 'discharge spew time > 0 enters trigger state 4, whose exit is untraced';
  if([2,3,6].includes(t.behavior)&&t.overchargedAction===1)return 'overcharged action explode (0x180368184) not traced';
 }
 if(def.trackingType===1&&def.triggers.some(t=>t.behavior===1)&&!lockable)return 'human-tracking latch lock (0x18036ADD4) needs the target model-target flags (options.lockable)';
 if(def.barrels.some(b=>b.magazine<0&&b.agePerRound==null))return 'weapon-state.json predates the barrel age fields (WeaponFireAssets rebuild)';
 return null;
}
// A barrel that has never fired passes the rate-of-fire gate on its first tick, like one that has stopped
 // (stop() leaves since = 127): halo3.dll's first round of a fresh weapon drops on the tick the trigger is
 // applied (film 6eef7f40, owner, 448 shots: with since 0 here 99 first bursts came one tick late).
 // marker: barrel state +0x1DE, a byte the fire call adds 1 to on every fired shot (0x180367089) before the firing effect is
// created at that marker index (0x1803676A1 -> 0x18014D31C, effect +0x14); the location takes instance index % count of the
// same-named markers (0x18014F921 / 0x18014F9EE). A new weapon object starts it at 0; nothing else writes it.
 const newBarrel=weaponType=>({state:0,since:weaponType===3?0:127,timer:0,flags:0,shots:0,rate:0,multi:0,recovery:0,marker:0});
const newTrigger=()=>({state:0,flags:0,window:0,timer:0});
// 0x1800A35F8(v, 0, 1, 5 bits, exact midpoint 0) then *255 truncated (0x180362947..95A).
const analogByte=v=>{v=Number(v)||0;const q=v<=0?0:v>=31?1:f32(f32(v)/31);return Math.trunc(f32(q*255))&255;};
const int8=v=>(v<<24)>>24;
// rows: track.inventory; returns {primary, secondary, weapons} at the row with key[0] <= tick.
function rowIndexAt(rows,tick){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>1;if(rows[m].key[0]<=tick)lo=m+1;else hi=m;}return lo-1;}
// Recorder grenade throws: unit action 0x38 uses the weapon channel (0x18038D450 -> weapon +0x172 bit 5,
// busy in 0x180364A34). It is requested on the control bit 29 edge (E7EFC 0x1800E8926) and accepted, as
// weapon-actions.js accepts it, while the current grenade type (+0x292: the requested type while it has a
// count) has a count and no throw runs. The weapon still fires in the request tick, then stays busy for the
// authored third-person throw (38 frames at 30 fps): in eight Cyberdyne, Construct, Snowbound and Ghost Town
// throws with the trigger held after the release, the first replicated round drops 79+ ticks after the edge.
// The hand-0 weapon's definition +0x18C (fire.flags) refuses a request twice over. E7EFC 0x1800E8914
// clears bit 29 for 0x180 (carried turrets, vehicle guns). The throw start refuses bit 3, "prevents grenade
// throwing" (flag, ball, bomb), at 0x1803B1BBE. That start's other refusal, 0x180363E78 (weapon +0x17C state
// 5..10: reload, charged, ready, put away), is not modelled.
// Length, measured on halo3.dll (film 6eef7f40, full recording, every player: weapon +0x172 bit 5 from the tick
// the request is applied): 74 ticks on 99 of 121 runs, i.e. (38 - 1) frames; the other 22 were shorter or ran
// into a following action and were not looked at one by one. The weapon is already busy in its update of that
// first tick (seen on the melee start, same order).
const THROW_ACTION_FRAMES=38,DEF_THROW_REFUSED=0x188;
function recorderThrowBusy(track,cmds,begin,end,tps,defs){
 const busy=new Uint8Array(end-begin),throws=[],rows=track.inventory,length=ticks((THROW_ACTION_FRAMES-1)/30,tps);
 let prior=null,current=-1,until=-Infinity;
 for(const tick of [...cmds.keys()].sort((a,b)=>a-b)){
  const c=cmds.get(tick),edge=prior&&prior.update+1===c.update&&bit(c.controls,29)&&!bit(prior.controls,29);prior=c;
  if(!edge||tick<begin||tick>=end||tick<=until)continue;
  const row=rows[rowIndexAt(rows,tick)],counts=row?.grenades;if(!Array.isArray(counts))continue;
  if(Number.isInteger(c.grenade)&&c.grenade>=0&&counts[c.grenade]>0)current=c.grenade;
  if(defs.get(row.weapons?.[row.primary]?.tagIndex)?.flags&DEF_THROW_REFUSED)continue;
  if(current<0||!(counts[current]>0))continue;
  until=tick+length;throws.push({tick,busyUntil:until,grenadeType:current});
  for(let t=tick+1;t<=until&&t<end;t++)busy[t-begin]=1;
 }
 return {busy,throws};
}
// Recorder melees and weapon switches, from the recorded commands. Measured on halo3.dll's weapon objects in the
// full recording of film 6eef7f40 (every tick, every player; weapon window +0x150..+0x260), then checked against
// the tags: 0x18036A610(weapon, label) loads the busy word +0x17E = max(+0x17E, 0x1802C1CAC(weapon, label, 1)) for
// ready, put_away, the melee strikes and lunges, and the unit action sets +0x172 bit 5 while it runs.
//  The load happens in the unit's update, before the weapon's own update of that tick, so the word reads N - 1
//  after it: ready 37/39/41/51/43 (battle rifle, assault rifle, sniper, rocket launcher, magnum; N = 38, 40, 42,
//  52, 44 = animationTicks of the first-person clip), put_away 7/9/11, melee_strike 45/45/51, sword lunge 77/69.
//  Melee (control bit 5 edge, command K, applied on tick K + 1): the action runs N ticks (46 battle rifle and
//   assault rifle, 52 sniper), N = the weapon's first-person melee_strike clip. A held trigger does not fire in
//   it: the barrel is stopped on the first tick (tick 5711: state 1 -> 2, the trigger flags cleared).
//  Switch (command weapon1 changes at K): put-away starts on tick P = K + 1 (758 -> 759); with no such command
//   the replicated row F starts it on F + 1 (122 -> 123). The hand changes on E = P + 2 * frames - 1 of the
//   unit's third-person put_away overlay for the old weapon's class (rifle 6 frames -> 11 ticks, pistol, missile
//   and support 5 -> 9), and the drawn weapon is busy for 2 * frames - 1 ticks of the unit's ready overlay (19
//   -> 37; sword 55 -> 109) and for its own +0x17E. The film's row shows the new hand earlier (E - 8 here).
//  Barrels: put-away stops every barrel on P (0x180367F00: state 2, the recovery timer and its fraction, whatever
//   the state was), and the unequip on E does it again: a battle rifle's recovery fraction +0x1D8 moved by 0.6 =
//   two more steps of 0.8 across each of its 32 holstered periods, and the rocket launcher's and sniper's timers
//   at their next draw count from E. A holstered weapon keeps counting its barrel timers down.
//  A weapon picked up into the hand (new object in the held slot, row F) is drawn on F + 1 with the same ready.
// Not modelled: the melee variant (strike_1 is timed; the engine picks one at random, and for some weapons the
// clips differ in length), a switch requested while a throw or melee holds the channel (the engine waits),
// dual-wield switches, lunges of melee-only weapons (they have no barrel to mis-fire).
const SWITCH_COMMAND_WINDOW=60,SWITCH_HOLD_WINDOW=20;
function recorderUnitActions(track,cmds,begin,end,tps,weaponState,representation,throwBusy){
 const rows=track.inventory,n=end-begin,q=Math.trunc(tps/30),busy=new Map(),hand=new Int8Array(n).fill(-2),loads=new Map(),stops=new Map(),melees=[],switches=[];
 const push=(m,t,v)=>{if(t<begin||t>=end)return;let a=m.get(t);if(!a)m.set(t,a=[]);a.push(v);};
 // Busy ticks per weapon slot: an action belongs to the weapon it started on.
 // 1: the channel is held (melee, held switch button, put-away); 2: the drawn weapon's ready.
 const mark=(slot,a,b,kind=1)=>{let x=busy.get(slot);if(!x)busy.set(slot,x=new Uint8Array(n));for(let t=Math.max(a,begin);t<=b&&t<end;t++)x[t-begin]=kind;};
 const clear=(slot,a)=>{const x=busy.get(slot);if(x)for(let t=Math.max(a,begin);t<end&&x[t-begin];t++)x[t-begin]=0;};
 const busyFor=(slot,tick)=>busy.get(slot)?.[tick-begin]>0,readyAt=(slot,tick)=>busy.get(slot)?.[tick-begin]===2;
 // The slot the unit wants on `tick`: the last command applied by then (command K is applied on K + 1).
 const desiredAt=tick=>{for(let K=tick-1;K>=tick-1-SWITCH_COMMAND_WINDOW;K--){const c=cmds.get(K);if(c)return c.weapon1;}return null;};
 const valid=s=>Number.isInteger(s)&&s>=0;
 const fpTicks=(tag,label)=>{const r=resolveReloadAnimation(weaponState,tag,{representation,dual:false,label});return r.animation?animationTicks(r.animation,1,tps):null;};
 // The unit's graph: the biped whose graph lives beside this representation's first-person graphs.
 let unitGraph;
 const unitFrames=(tag,label)=>{
  const w=weaponState?.weapons?.[tag];if(!w)return null;
  if(unitGraph===undefined){
   const fp=w.firstPerson?.[representation===1?1:0]?.animations?.name,root=fp?.match(/^(.*?\\characters\\[^\\]+\\)/)?.[1];
   const unit=root?Object.values(weaponState?.nativeFilm?.units||{}).find(u=>u.group==='bipd'&&u.animationGraph?.name?.startsWith(root)):null;
   unitGraph=unit?weaponState.graphs?.[unit.animationGraph.tagIndex]??null:null;
  }
  for(let g=unitGraph,depth=0;g&&depth<4;g=g.parentAnimationGraph?weaponState.graphs?.[g.parentAnimationGraph.tagIndex]:null,depth++){
   const hit=graphEntry(g,['combat',w.graphClass?.label??'any',w.graphType?.label??'any'],'overlays',label);
   if(hit){const owner=hit.entry.graphIndex===-1?g:weaponState.graphs?.[g.inheritance?.[hit.entry.graphIndex]?.tagIndex],a=owner?.animations?.[hit.entry.animation];if(a?.frameCount>0)return a.frameCount;}
  }
  return null;
 };
 let consumed=-1;
 for(let j=1;j<rows.length;j++){
  const prev=rows[j-1],row=rows[j],F=row.key[0];if(j<=consumed||F<=begin||F>=end)continue;
  const from=prev.primary,to=row.primary;if(!valid(to))continue;
  const newTag=row.weapons?.[to]?.tagIndex;if(newTag==null)continue;
  if(from===to){
   // A new weapon object in the held slot.
   if(prev.weapons?.[to]?.tagIndex===newTag||valid(row.secondary))continue;
   const ready=unitFrames(newTag,'ready'),readyWord=fpTicks(newTag,'ready');
   if(ready==null||readyWord==null){switches.push({tick:F,kind:'pickup',slot:to,weaponTagIndex:newTag,reason:'ready animation unavailable'});continue;}
   clear(to,F);mark(to,F,F+ready*q-1,2);push(loads,F+1,{slot:to,value:readyWord});
   switches.push({tick:F,kind:'pickup',slot:to,weaponTagIndex:newTag,draw:F+1,busyUntil:F+ready*q-1});continue;
  }
  const oldTag=prev.weapons?.[from]?.tagIndex;
  if(!valid(from)||oldTag==null||row.weapons?.[from]?.tagIndex!==oldTag||valid(prev.secondary)||valid(row.secondary))continue;// drop (dropDraw) or dual
  // Whichever comes first starts it: the row (applied on F + 1) or the recorder's own command (K + 1).
  let P=F+1,commandTick=null;
  for(let K=F-1;K>=F-SWITCH_COMMAND_WINDOW;K--){const c=cmds.get(K),p=cmds.get(K-1);if(c&&p&&p.update+1===c.update&&c.weapon1===to&&p.weapon1!==to){P=K+1;commandTick=K;break;}}
  const away=unitFrames(oldTag,'put_away');
  if(away==null){switches.push({tick:F,kind:'switch',from,to,reason:'put_away animation unavailable'});continue;}
  const E=P+away*q-1,first=Math.min(P,F);
  // The weapon drawn on E is the one wanted then. A switch taken back before the hand changes draws the same
  // weapon again (10830: sniper put away, 10840: back to it, 10841: the sniper's ready, never the battle
  // rifle), and the rows' later return to it is that same event.
  let drawn=to,until=F;
  if(desiredAt(E)===from)for(let k=j+1;k<rows.length&&rows[k].key[0]<=E+SWITCH_COMMAND_WINDOW;k++){
   if(rows[k].primary===from&&rows[k].weapons?.[from]?.tagIndex===oldTag){drawn=from;consumed=k;until=rows[k].key[0];break;}
   if(rows[k].primary!==to)break;
  }
  const drawnTag=drawn===to?newTag:oldTag,ready=unitFrames(drawnTag,'ready'),readyWord=fpTicks(drawnTag,'ready');
  // A weapon whose class has no ready overlay (the flag) is still drawn: the put-away, its barrel stops and the
  // weapon's own busy word apply (film bffc84a3: flag row 3023, battle rifle put away on 3024, flag in hand on 3035).
  const readyTicks=ready!=null?ready*q-1:0;
  for(let t=Math.max(first,begin);t<Math.max(E,until)&&t<end;t++)hand[t-begin]=t<E||drawn===from?from:to;
  // A switch that follows a control bit 4 press: the unit holds the weapon channel from the tick the press is
  // applied until the put-away (11299 -> 11300: +0x172 bit 5 on and the battle rifle's burst stopped after two
  // rounds; weapon1 changed at 11313, put-away on 11314). All four bit 4 presses of the recorder in film
  // 6eef7f40 were followed by a switch 9 to 14 ticks later, the channel busy throughout (7496, 11300, 15530,
  // 25410). What the press does when no switch follows was not seen, so only this case is modelled.
  let heldFrom=null;
  if(commandTick!=null)for(let K=commandTick-1;K>=commandTick-SWITCH_HOLD_WINDOW;K--){
   const c=cmds.get(K),p=cmds.get(K-1);if(!c||!p)break;if(c.weapon1!==p.weapon1)break;
   if(p.update+1===c.update&&bit(c.controls,4)&&!bit(p.controls,4)){mark(from,K+1,P-1);heldFrom=K+1;break;}
  }
  clear(from,P);mark(from,P,E-1);clear(drawn,E);if(readyTicks>0)mark(drawn,E,E+readyTicks-1,2);
  push(stops,P,{slot:from,count:1});push(stops,E,{slot:from,count:2});if(readyWord!=null)push(loads,E,{slot:drawn,value:readyWord});
  switches.push({tick:F,kind:drawn===to?'switch':'switch-back',from,to,commandTick,...(heldFrom!=null?{heldFrom}:{}),start:P,draw:E,busyUntil:E+readyTicks-1,droppedTagIndex:oldTag,weaponTagIndex:drawnTag});
 }
 const handAt=tick=>{const h=hand[tick-begin];if(h!==-2)return h;const row=rows[rowIndexAt(rows,tick)];return row?row.primary:-1;};
 let prior=null,cooldownUntil=-Infinity;
 for(const K of [...cmds.keys()].sort((a,b)=>a-b)){
  const c=cmds.get(K),edge=prior&&prior.update+1===c.update&&bit(c.controls,5)&&!bit(prior.controls,5);prior=c;
  const S=K+1;if(!edge||S<begin||S>=end)continue;
  const slot=handAt(S),tag=rows[rowIndexAt(rows,S)]?.weapons?.[slot]?.tagIndex;if(tag==null)continue;
  // A drawn weapon's ready does not refuse a melee (28552: the strike's 60 loaded 29 ticks into a rocket
  // launcher's ready); a put-away, a held switch button, a running melee or a throw does.
  if(busyFor(slot,S)&&!readyAt(slot,S)||throwBusy?.busy[S-begin]===1)continue;
  // The player's melee cooldown (weapon +0x172 bit 6 from 6 ticks into a melee until the clip's full length has
  // passed: battle rifle ticks 6..59, sniper 6..69, rocket launcher 6..83) refuses a press whatever weapon is in
  // hand by then (12575 and 16744 refused; 28551, 29 ticks into a ready with no cooldown, accepted).
  if(S<=cooldownUntil)continue;
  const N=fpTicks(tag,'melee_strike_1');if(N==null||N<=0)continue;
  const clip=resolveReloadAnimation(weaponState,tag,{representation,dual:false,label:'melee_strike_1'}).animation;cooldownUntil=S+animationTicks(clip,0,tps)-1;
  mark(slot,S,S+N-1);push(loads,S,{slot,value:N});
  melees.push({tick:K,start:S,busyUntil:S+N-1,cooldownUntil,slot,weaponTagIndex:tag});
 }
 return {busyFor,readyAt,handAt,loads,stops,melees,switches};
}
// options.lockable({trackId,tick,targetDatum,subtarget}) -> boolean: the target object's model
// target `subtarget` has flag bit 0 (0x18036AED2); needed only by human-tracking latch weapons.
// options.remoteCharge: also run the trigger state machine (no barrels, no shots, no ammo) for the
// other players' recorded commands, which carry only control bit 21 (+0x172 0x8, the flag input)
// and analog 0; their charge then follows the flag path (+0x21E 0x40: charge, cancel on release)
// and their discharges stay the recorded weapon_fire events. Results: triggerAt(), and chargeRoundsFor(): the
// rounds of a spew-charge trigger's primary barrel while it charges, which no film event records. That barrel
// alone runs the barrel update for them (same 0x1803653C0 gate and stop / recover / idle cycle as the recorder's):
// with one shot per fire and no recovery time it fires, recovers for q ticks, idles for q ticks and fires again,
// q = ticks per 30 Hz tick, so every 1 + 2q = 5 ticks at 60. Spartan Laser of another player, Standoff bffc84a3
// ticks 3009..4567: weapon +0x1B1 state 1 / 2,2 / 0,0 with +0x1B2 timer 2,1 / 2,1, 235 rounds, each one tick of
// the unit's fire_1 action. Magazine, age and heat are not run for them (the laser's charging barrel uses none).
// options.vehicleGuns {mounts: {vehicle tag: [weapon tags]}, vehicles: interaction asset vehicles (seat flags)}: the guns
// mounted on the vehicle a player sits in. The unit in the gunner seat hands its control to the vehicle, whose weapon runs the same
// weapon update. Their Continuous barrels (Brute Chopper, Ghost, Banshee and Hornet guns, chaingun, machine gun, plasma cannon and
// anti-infantry turrets) are in no film event either (Sandtrap 6402BAA1: 0 of 5,682 weapon_fire events, no projectile object, 348
// damage events of the chopper round). Results: vehicleShots (every player's, the recorder's included), kept out of shots because
// those are read as shots of the hands; allShots holds both. Instant and None barrels of these guns stay with their film events.
// options.trace(tick, slot, hand, weapon): test hook, called for a local player's weapon after its update of
// that tick (the state halo3.dll's weapon object holds after objects_update; test-recorder-fire-recording.mjs).
export function createRecorderFireSimulation(replay,{weaponState=null,magazineState=null,localSlots=null,lockable=null,remoteCharge=false,vehicleGuns=null,trace=null}={}){
 const tps=replay?.rate?.value??60,spt=f32(1/tps),q=Math.trunc(tps/30);
 // Player trait infinite ammo (player +0x20A): 2/3 -> 0x18036AD48 true (no age), 3 bottomless ->
 // no magazine use and no heat (0x1803669B2, 0x180366C6E, 0x18036727D). Base traits only.
 const infiniteAmmo=replay?.gameVariant?.baseInfiniteAmmo,ageless=infiniteAmmo==='reserve'||infiniteAmmo==='bottomless',bottomless=infiniteAmmo==='bottomless';
 const go=replay?.gameOptions,local=localSlots?new Set(localSlots):new Set(go?.localMachineIdentifier?(go.players||[]).filter(p=>p.machineIdentifier===go.localMachineIdentifier).map(p=>p.index):[]);
 const holdTicks=go?.gameSimulation===SIMULATION_DIST_CLIENT?Math.min(255,ticks(HOLD_SECONDS,tps)):0;
 const defs=weaponFireDefinitions(weaponState,replay),heatDefs=weaponHeatDefinitions(weaponState,replay);
 // Barrel prediction type (weapon-state.json heat.barrels[].predictionType). Instant barrels of the other players
 // reach the film as weapon_fire events and None barrels as replicated projectile objects; Continuous barrels
 // (plasma rifle, needler, spiker, assault rifle, SMG, sentinel beam, laser charge) have neither, so the client
 // fires them itself from the replicated firing input. Guardian FDB647AF: slots 1 and 4 drained plasma rifle /
 // plasma pistol batteries with no weapon_fire event of those barrels.
 const continuous=(tag,bi)=>weaponState?.weapons?.[tag]?.heat?.barrels?.[bi]?.predictionType==='Continuous';
 const spewChargePrimary=(def,bi)=>def.triggers.some(t=>t.behavior===6&&t.primaryBarrel===bi&&t.secondaryBarrel!==bi);
 // weapon-state.json objectGraph of a weapon tag: true when its exported object graph authors only fire_1/fire_2 or
 // one-frame animations, or has none (animationGraph null: 0x18023120C plays nothing, +0x17C keeps 0x18035EE44's 0);
 // measured only on the battle rifle and sniper rifle, see chamberGate. A missing export, inheritance and transition
 // or damage blocks count as unknown (false).
 const graphSettles=new Map();
 function objectGraphSettles(tag){
  if(graphSettles.has(tag))return graphSettles.get(tag);
  const og=weaponState?.weapons?.[tag]?.objectGraph;let ok=!!og&&og.animationGraph===null;
  const g=og?.animationGraph?weaponState.graphs?.[og.animationGraph.tagIndex]:null;
  if(g&&!g.parentAnimationGraph&&!(g.inheritance||[]).length){ok=true;
   for(const m of g.modes||[])for(const c of m.classes||[])for(const t of c.types||[]){
    if((t.transitions||[]).length||(t.deathAndDamage||[]).length)ok=false;
    for(const e of [...(t.actions||[]),...(t.overlays||[])])if(e.graphIndex!==-1||!(e.label==='fire_1'||e.label==='fire_2'||g.animations?.[e.animation]?.frameCount<=1))ok=false;}}
  graphSettles.set(tag,ok);return ok;
 }
 const result={schema:RECORDER_FIRE_SCHEMA,ticksPerSecond:tps,holdTicks,localSlots:[...local],shots:[],vehicleShots:[],allShots:[],tracks:new Map(),remoteTracks:new Map(),unresolved:new Map(),reason:null,
  provenance:'native-derived: recorded commands through halo3.dll weapon update 0x18035F828; transfers from native-weapon-magazine-state records'};
 if(!local.size&&!remoteCharge){result.reason='film game options name no local player';return finish();}
 if(!defs.size){result.reason=weaponState?'weapon-state.json has no fire definitions (WeaponFireAssets export pending) or identity mismatch':'weapon-state.json unavailable';return finish();}
 // Commands per player slot, by film clock (latest record of a clock wins; unit control persists).
 const commands=new Map();
 // Reload press edges (action flag bit 12 against the previous action of that player, E7C68 -> E816A ->
 // 0x18034F056), as native-weapon-magazine-state.js recorderReloadRequests reads them; local players only.
 const reloadEdges=new Map(),prevFlags=new Map();
 for(const frame of replay.playerInputFrames||[])for(const a of frame.actions||[]){
  if(local.has(a.player)){const p=prevFlags.get(a.player);prevFlags.set(a.player,a.actionFlags);
   if(p!==undefined&&(a.actionFlags&0x1000)&&!(p&0x1000)){let e=reloadEdges.get(a.player);if(!e)reloadEdges.set(a.player,e=[]);e.push(frame.key[0]);}}
  if(!(remoteCharge||local.has(a.player))||!Number.isFinite(a.controls))continue;let m=commands.get(a.player);if(!m)commands.set(a.player,m=new Map());
  // Unit control (0x180350ED4): +0x210/+0x214 analog triggers, +0x218.. aim-assist block (lock).
  const g=a.targeting;
  m.set(frame.key[0],{controls:a.controls,key:frame.key,update:frame.update,grenade:a.grenade,weapon1:a.weapon1,analog:Array.isArray(a.triggers)?[analogByte(a.triggers[0]),analogByte(a.triggers[1])]:null,
   lock:g?.present?{fraction:g.channelA,targetDatum:g.targetDatum,subtarget:g.subtargetPresent?g.subtarget:null}:null});
 }
 const hasAnalog=[...commands.values()].some(m=>[...m.values()].some(c=>c.analog));
 const seatFlags=new Map((vehicleGuns?.vehicles||[]).map(v=>[v.id,v.seats||[]])),vehicleLives=new Map(),gunRides=[];
 for(const v of vehicleGuns?replay.vehicles?.vehicles||[]:[]){let l=vehicleLives.get(v.datum);if(!l)vehicleLives.set(v.datum,l=[]);l.push(v);}
 for(const track of replay.tracks||[]){
  const remote=!local.has(track.slot);
  if(remote&&!remoteCharge)continue;
  const cmds=commands.get(track.slot);if(!cmds)continue;
  const rides=seatRides(track);
  if((track.inventory||[]).length)simulateTrack(track,cmds,remote,rides);
  for(const ride of rides)if(ride.gunner)gunRides.push({...ride,track,cmds,remote});
 }
 // A gun is one weapon object for the vehicle's whole life: its marker counter goes on from rider to rider.
 const markerCounters=new Map();gunRides.sort((a,b)=>a.begin-b.begin);
 for(const ride of gunRides)(vehicleGuns.mounts?.[ride.vehicle.tagIndex]||[]).forEach((tag,index)=>{
  const def=mountedDefinition(tag);if(!def)return;
  const key=ride.vehicle.id+':'+index;let counters=markerCounters.get(key);if(!counters)markerCounters.set(key,counters=[]);
  const row={key:[ride.begin,-Infinity],primary:0,secondary:-1,weapons:{0:{tagIndex:tag,loaded:0,reserve:0,age:0}}};
  simulateTrack({...ride.track,start:[ride.begin,-Infinity],end:[ride.end,Infinity],inventory:[row]},ride.cmds,true,[],{def,counters,index,vehicle:ride.vehicle,remote:ride.remote});
 });
 const byClock=(a,b)=>a.clock-b.clock||a.trackId-b.trackId;
 result.shots.sort(byClock);result.vehicleShots.sort(byClock);
 result.allShots=result.vehicleShots.length?[...result.shots,...result.vehicleShots].sort(byClock):result.shots;
 return finish();
 function finish(){
  result.ammoAt=(trackId,slot,clock)=>{
   const t=result.tracks.get(trackId);if(!t)return null;const tick=Math.floor(clock),i=tick-t.begin;const s=t.slots.get(slot);
   if(!s||i<0||i>=s.loaded.length||s.loaded[i]===-32768)return null;
   // Between a pickup into this slot and its draw tick the hand still holds the previous object: the slot's
   // simulated rounds already belong to the new one, so defer to the presented (adjusted) inventory row.
   if(t.switches?.some(w=>w.kind==='pickup'&&w.slot===slot&&w.draw>tick&&tick>=w.tick))return null;
   // Battery percent as the decoder converts replicated age (0x1800EBDDA): trunc((1-age)*100+.5).
   const age=s.age[i],batteryPercent=Number.isFinite(age)?Math.trunc(f32(f32(f32(1-age)*100)+.5)):null;
   // reloading: magazine 0 busy as the CHUD reads it (see magazineBusy), null when unresolved.
   const busy=s.reload[i];
   return {loaded:s.loaded[i],reserve:s.reserve[i],age:Number.isFinite(age)?age:null,batteryPercent,held:s.held[i]===1,source:s.held[i]===1?'recorder-prediction (hold 0x180363350)':'film-replicated (no hold)',
    reloading:busy<0?null:busy===1};
  };
  // Trigger 0 state of the weapon in `slot` at `clock`: primary_charged (0x180364FB0) and state.
  result.triggerAt=(trackId,slot,clock)=>{
   const t=result.tracks.get(trackId)||result.remoteTracks.get(trackId);if(!t)return null;const i=Math.floor(clock)-t.begin;const s=t.slots.get(slot);
   if(!s||i<0||i>=s.trigger.length||s.trigger[i]<0)return null;
   const state=s.trigger[i];return {state,phase:state===1?'charging':state===2?'charged':state===6?'locked':'idle',fraction:s.charge[i],remote:t.remote,
    source:t.remote?'remote command flag input (trigger +0x218)':'recorder-fire-simulation (trigger +0x218)'};
  };
  result.triggerEventsFor=trackId=>(result.tracks.get(trackId)||result.remoteTracks.get(trackId))?.events||[];
  result.chargeRoundsFor=trackId=>result.remoteTracks.get(trackId)?.chargeRounds||[];
  // Keep each weapon slot's native inputs separate, including identical dual
  // weapons. Samples are taken after that tick's weapon update and fire calls.
  result.weaponInputsAt=(trackId,slot,clock,tagIndex)=>{
   const t=result.tracks.get(trackId)||result.remoteTracks.get(trackId),i=Math.floor(clock)-(t?.begin??0),s=t?.slots.get(slot);
   if(!s||i<0||i>=s.tag.length||s.tag[i]!==tagIndex)return null;
   return {heat:!t.remote&&Number.isFinite(s.heat[i])?s.heat[i]:null,age:Number.isFinite(s.age[i])?(ageless?0:s.age[i]):null,
    triggers:[0,1].map(j=>s.triggerStates[j][i]>=0?{state:s.triggerStates[j][i],fraction:s.triggerCharges[j][i]}:null),
    source:t.remote?'remote-command-trigger-state':'recorder-fire-simulation'};
  };
  result.shotsFor=trackId=>result.tracks.get(trackId)?.shots||[];
  // Inventory rows on the engine's hand timeline for a recorder track (null: use the film's rows).
  result.inventoryFor=trackId=>result.tracks.get(trackId)?.inventory??null;
  // True when this track's shots of `tagIndex` come from the simulation (replicated decrements
  // of that weapon are then the server echo, not the presented shot).
  result.resolves=(trackId,tagIndex)=>result.tracks.has(trackId)&&!result.unresolved.has(trackId+':'+tagIndex);
  return result;
 }
 // The runs a track spends in a vehicle seat: {begin, end (exclusive), vehicle, seat, armed, gunner}. armed: the seat allows hand
 // weapons (passengers); in every other seat they are holstered and the trigger is the vehicle's.
 function seatRides(track){
  const rides=[],rows=track.attachments||[],stop=track.end?track.end[0]:Infinity;if(!vehicleGuns)return rides;
  for(let i=0;i<rows.length;i++){
   const parent=rows[i].unitParent;if(!parent?.present)continue;
   const datum=typeof parent.datum==='number'?(parent.datum>>>0).toString(16).padStart(8,'0'):parent.datum;
   const begin=Math.max(rows[i].key[0],track.start[0]),end=Math.min(rows[i+1]?.key[0]??Infinity,stop),last=rides.at(-1);
   if(last&&last.end===begin&&last.datum===datum&&last.seat===parent.seat){last.end=end;continue;}
   if(!(end>begin))continue;
   const vehicle=(vehicleLives.get(datum)||[]).find(v=>v.start[0]<=begin&&(!v.end||v.end[0]>begin)),flags=seatFlags.get(vehicle?.tagIndex)?.[parent.seat]?.Flags;
   if(flags!==undefined)rides.push({begin,end,datum,vehicle,seat:parent.seat,armed:/AllowsWeapons/.test(flags),gunner:/\bGunner\b/.test(flags)&&!/BoardingSeat/.test(flags)});
  }
  return rides;
 }
 // The fire definition of a mounted gun, reduced to the triggers of its Continuous barrels (null: none). Its age is not replicated
 // to anyone and no vehicle gun is held back by it, so none is counted.
 function mountedDefinition(tag){
  const def=defs.get(tag);if(!def||!def.barrels.some((b,bi)=>continuous(tag,bi)))return null;
  const triggers=def.triggers.filter(t=>continuous(tag,t.primaryBarrel));
  return triggers.length?{...def,triggers,barrels:def.barrels.map(b=>({...b,agePerRound:0}))}:null;
 }
 function simulateTrack(track,cmds,remote=false,rides=[],mount=null){
  const rows=track.inventory,begin=rows[0].key[0]>track.start[0]?rows[0].key[0]:track.start[0];
  let last=-1;for(const k of cmds.keys())if(k>last)last=k;
  let end=track.end?track.end[0]:last+1;
  // The life runs to the track end; a zero health row is not a death (HaloPlayback.animatedFocus).
  if(!(end>begin))return;
  const n=end-begin,slots=new Map(),out={begin,end,slots,shots:[],lags:[],events:[],draws:[],chargeRounds:[],remote},weapons=new Map();// slot -> weapon object state
  const throwBusy=remote?null:recorderThrowBusy(track,cmds,begin,end,tps,defs);out.throws=throwBusy?.throws??[];
  // Owner representation for the first-person graph (0x1803A6180: 0 Spartan, 1 Elite), as
  // native-weapon-magazine-state.js reads it.
  const representation=track.appearance?.[0]?.model===1?1:0;
  const unit=remote?null:recorderUnitActions(track,cmds,begin,end,tps,weaponState,representation,throwBusy);out.melees=unit?.melees??[];out.switches=unit?.switches??[];
  const reloadStarts=new Set((reloadEdges.get(track.slot)||[]).map(k=>k+1)),valid=s=>Number.isInteger(s)&&s>=0;out.reloadStarts=[];
  const transfers=remote?[]:(magazineState?.records||[]).filter(r=>r.trackId===track.id&&r.transferApplied&&r.transferTick!=null&&r.transferTick>=begin&&r.transferTick<end);
  let controls=0,analog=[0,0],lock=null,rowIndex=-1,rideIndex=0;
  const series=slot=>{let s=slots.get(slot);if(!s){s={loaded:new Int16Array(n).fill(-32768),reserve:new Int16Array(n).fill(-32768),held:new Uint8Array(n),
   age:new Float32Array(n).fill(NaN),heat:new Float32Array(n).fill(NaN),tag:new Int32Array(n).fill(-1),trigger:new Int8Array(n).fill(-1),charge:new Float32Array(n),
   triggerStates:[new Int8Array(n).fill(-1),new Int8Array(n).fill(-1)],triggerCharges:[new Float32Array(n),new Float32Array(n)],reload:new Int8Array(n).fill(-1)};slots.set(slot,s);}return s;};
  // Magazine 0 busy (1), idle (0) or unresolved (-1) after objects_update of `tick`, as the CHUD reads it:
  // 0x1802CD8E8 <- 0x180362A60 +0x2A = 0x180366354(w, 0): weapon +0x230 state in 1..6 (+0x23A loaded at +0x2C);
  // it clears "ammo loaded low"/"empty" (0x1802CDC44 / 0x1802CDC58). Writers of +0x230 in the weapon code
  // are 0x18036A394 only (callers: magazine start 0x180365EE4, update 0x18035F174, 0x1803661E8, 0x180366270,
  // reset 0x180368274, fire 0x180366CCB); a new weapon object is zero-filled, a switch-away resets it
  // (0x1803B1A4C -> 0x180363FCC). So: an accepted reload record of this weapon object gives the state;
  // without one the magazine has stayed 0, unless a recorder refill row went unmatched (start unknown).
  // After a state-1 record's finish the states 5/6/0 come from chamberStep (o.chamber).
  // Unresolved: magazine flags bit 1 ("every round must be chambered": fire 0x180366CCB -> state 5, not
  // modelled), the stage 2/3 finish (state 4, continuation 0x18035F040), the post-finish gate while one of its
  // inputs is unknown (chamberGate), and a reload press after the last accepted start that the magazine could
  // accept (0x180365EE4: loaded < def +0xA, inventory > 0 or unlimited) with no record: a reload cancelled
  // before any replicated transfer leaves no refill row (Cyberdyne 6eef7f40 native tick 4839: state 1, then a
  // switch at 4908).
  const unmatchedRefill=(magazineState?.localRequests?.unmatched||[]).some(u=>u.trackId===track.id),busyProbe={value:{}},edges=reloadEdges.get(track.slot)||[];
  const recordOf=(o,slot,hand,tick)=>{const q=magazineState?.recordAt?.(track.id,hand===0?'primary':'secondary',tick);return q&&q.slot===slot&&q.weaponTagIndex===o.tagIndex&&q.tick>=o.since?q:null;};
  function magazineBusy(o,s,slot,hand,tick){
   if(remote||hand<0||!magazineState?.stateAt)return -1;
   const mag=o.def?.magazines?.[0]||weaponState?.weapons?.[o.tagIndex]?.magazines?.[0];
   if(!mag||(mag.flags&2))return -1;
   const name=hand===0?'primary':'secondary',r=recordOf(o,slot,hand,tick);
   const settled=r?(r.cancel&&r.cancel.tick<=r.finishTick?r.cancel.tick:r.finishTick):o.since-1;
   let lo=0,hi=edges.length;while(lo<hi){const m=(lo+hi)>>1;if(edges[m]<=tick)lo=m+1;else hi=m;}
   for(let j=lo-1;j>=0&&edges[j]>settled&&edges[j]>=o.since;j--){const k=edges[j]-begin;
    if(k<0||s.loaded[k]===-32768||s.loaded[k]<mag.roundsLoadedMaximum&&(s.reserve[k]>0||ageless))return -1;}
   if(r){
    const ms=magazineState.stateAt(track.id,name,tick,busyProbe),state=ms.value.state;
    // Past the finish, not cancelled or reset (stateAt reads 0 for those): the chamberStep state of this record.
    if(state==null&&tick>r.finishTick&&r.source!=='unresolved'&&!(r.interruptUnresolved&&r.interruptUnresolved.tick<=tick)){
     const c=o.chamber;return c&&c.record===r&&c.state!=null?(c.state===0?0:1):-1;}
    if(ms.source==='unresolved'||state==null)return -1;
    return state>=1&&state<=6?1:0;
   }
   return unmatchedRefill?-1:0;
  }
  // Post-finish magazine 0, stepped where 0x18035F828 runs the magazine update 0x18035F174 (after the hold,
  // before the trigger loop 0x180360088): +0x232 decrements when > 0; state 5 -> 0x180366270: when the idle gate
  // 0x180364D4C passes, state 6 (chamber effect, weapon state 3+m) with +0x232 = 0x1800F3A88(def +0x18 chamber
  // seconds) (0x18036A394); state 6 with +0x232 == 0 -> 0. With the gate first passing at G: 5 on [F, G-1], 6 for
  // max(chamber ticks, 1), then 0. A switch-away resets every magazine (0x1803AF9C0 -> 0x180363FCC).
  function chamberStep(o,slot,hand,tick){
   if(hand<0){if(o.chamber)o.chamber.state=0;o.away=tick;return;}
   const r=recordOf(o,slot,hand,tick);if(!r||r.state!==1||tick<=r.finishTick)return;
   let c=o.chamber;if(!c||c.record!==r)c=o.chamber={record:r,state:o.away>r.finishTick?0:5,timer:-1};// 0x1803661E8 at F
   if(c.state===6){if(c.timer>0)c.timer--;if(c.timer===0)c.state=0;}
   else if(c.state===5){const g=chamberGate(o);
    if(g==null)c.state=null;
    else if(g){const t=weaponState?.weapons?.[o.tagIndex]?.magazines?.[0]?.chamberTime;c.state=Number.isFinite(t)?6:null;c.timer=Number.isFinite(t)?ticks(t,tps):-1;}}
  }
  // Gate 0x180364D4C: trigger state bytes +0x218 == 0 && +0x224 == 0 && (int16)+0x17C <= 2. The triggers are the
  // states the previous update's trigger loop left (+0x224 is trigger 1: zero fill for one-trigger definitions, the
  // loop runs def +0x430 triggers; 0 on every held tick of the 6eef7f40 recording). +0x17C, the weapon animation
  // state of 0x18036A168 (0 idle, 1/2 fire_1/2, 3/4 chamber_1/2, 5/6 reload_1, 7/8 charged, 9 ready, 10 put away),
  // is not simulated. 0x18036A168 stores it only once 0x18023120C plays the state's label on the weapon object's
  // graph, and the weapon update returns it to idle (0x18036A0CC) before the magazine update once the playing
  // animation has <= 1 frame or has ended (anim +0x32 bit 1; 0x18035FA26..FA4B, taken while anim +0x2C bit 0, not
  // traced, is clear; set, 0x18036A070 handles chamber states only). While magazine 0 waits in state 5, ready
  // (0x180362598) resets the magazines and chamber is only set on entering 6. Charged (7/8, 0x1803663C4) returns to
  // idle in 0x18036A0CC while trigger 0 is charging or charged (0x18036A141..A165: setbe(+0x218 - 1 <= 1), the cmove
  // keeps the state only when that is 0), so it could hold +0x17C above 2 with both trigger bytes 0; no magazine
  // weapon of the reference films has a charge trigger, and it is not modelled. Put away (10, kept by 0x18036A0CC):
  // native resets the magazines in the tick it starts (6eef7f40 battle rifle state 1 -> 0 at 8015 -> 8016 and 11562
  // -> 11563) while the film shows the hand change when the switch completes (8019, 11566); chamberStep resets at that
  // film change, so a switch begun on F or F+1 can read busy up to 2 ticks where native is idle (it only suppresses
  // a flash). So the reload start's reload_1 (0x180365EE4 -> 0x18036A168(w,5+m,0)) is expected idle by the first
  // post-finish update when that graph (weapon-state.json objectGraph) authors only fire_1/fire_2 or one-frame
  // animations, or none. Measured only for the recorder's weapons on the Cyberdyne 6eef7f40 recording: all 14
  // finishes (battle rifle 10, one-frame idle graph; sniper rifle 4, fire_1 graph) had +0x17C == 0 and both trigger
  // bytes 0 on the state-5 tick and went 5, 6, 0 on F, F+1, F+2 (chamber time 0); reload_1 showed on 1 of 41 starts
  // (tick 2990, magazine empty) and was idle the next tick. 0x18023120C also stored labels the export does not author
  // (+0x17C 1, 3, 5 and 10 on the battle rifle's idle-only graph; not traced), so graphs with animations but no mode
  // entries (rocket launcher 4270, needler 3200, plasma rifle 3865) settle by the same structure, unmeasured. Other
  // graphs (smg: 5-frame dual idle) stay unknown.
  function chamberGate(o){
   if(!o.triggers||o.reason)return null;
   if((o.triggers[0]?.state??0)!==0||(o.triggers[1]?.state??0)!==0)return false;
   return objectGraphSettles(o.tagIndex)?true:null;
  }
  // The draw after a replicated drop (header: objective items). A hand counts as dropped when its
  // slot changes, the slot it held is now empty, and it holds another weapon. That weapon loads
  // +0x17E: its first-person ready animation in mode 1 (allow-interruption frame if earlier), under
  // 'dual' when both hands hold a weapon, in this row's tick, before its weapon update. The unforced
  // switch's readiness gate (0x1803B0236: 0x18038D5DC task channels, unit +0x173 bit 0) is not in
  // films. It can only delay the draw, and the hand stays empty until then. Every other switch puts
  // its weapon away first, so its draw tick is not the replicated row's: +0x17E stays unmodelled.
  function dropDraw(prev,row,tick){
   const valid=s=>Number.isInteger(s)&&s>=0,held=(r,s)=>valid(s)&&r.weapons?.[s]?.tagIndex!=null;
   for(const hand of [0,1]){
    const from=hand===0?prev.primary:prev.secondary,to=hand===0?row.primary:row.secondary;
    if(from===to||!held(prev,from)||held(row,from)||!held(row,to))continue;
    const o=weapons.get(to);if(!o)continue;
    const dual=held(row,row.primary)&&held(row,row.secondary);
    const r=resolveReloadAnimation(weaponState,o.tagIndex,{representation,dual,label:'ready'});
    const busyTicks=r.animation?animationTicks(r.animation,1,tps):null;
    // The row is applied on the tick after its key (drop row 3039, the battle rifle's ready loaded on 3040 in film
    // bffc84a3), so the word loads then; the weapon cannot fire on the row's own tick either.
    if(busyTicks!==null){if(unit){o.busy17E=Math.max(o.busy17E,2);let list=unit.loads.get(tick+1);if(!list)unit.loads.set(tick+1,list=[]);list.push({slot:to,value:busyTicks});}else o.busy17E=busyTicks;}
    out.draws.push({tick,hand,slot:to,weaponTagIndex:o.tagIndex,droppedSlot:from,droppedTagIndex:prev.weapons[from].tagIndex,busyTicks,...(busyTicks===null?{reason:'ready animation: '+r.reason}:{})});
   }
  }
  for(let tick=begin;tick<end;tick++){
   // Recorder reload transfer 0x18036606C (inventory 0x180362F7C = this weapon plus same-definition
   // inventory weapons; consumed when weapon +0x15C bit 1, which the local prediction shows set;
   // the consumption from other same-definition weapons inside 0x180363040 is not modelled),
   // then 0x180363350 starts the hold. native-weapon-magazine-state anchors the recorder's
   // transfer to the replicated refill row T; the local transfer precedes that echo, so it is
   // applied before tick T's entity phase and the echo row lands in the shadow.
   for(const r of transfers){if(r.transferTick!==tick)continue;const o=weapons.get(r.slot);if(!o||o.tagIndex!==r.weaponTagIndex)continue;
    const mag=o.def?.magazines?.[0]||weaponState?.weapons?.[o.tagIndex]?.magazines?.[0];if(!mag)continue;
    let inventory=o.reserve;for(const [s2,o2]of weapons)if(s2!==r.slot&&o2.tagIndex===o.tagIndex)inventory+=o2.reserve;
    // 0x18036617E: 0x180363040 consumes the loaded increase (new - old), not the rounds reloaded.
    const old=(mag.flags&1)?0:o.loaded,next=Math.min(mag.roundsLoadedMaximum,old+Math.min(mag.roundsReloaded,inventory));
    o.loaded=next;o.reserve=Math.max(0,o.reserve-(next-old));if(holdTicks)o.hold=holdTicks;o.transferAt=tick;
   }
   // 1. Entity phase (0x1800877A4 -> 0x1803633BC): replicated slot state -> shadow; live unless held.
   const ri=rowIndexAt(rows,tick);
   if(ri!==rowIndex){
    for(let j=Math.max(0,rowIndex+1);j<=ri;j++){
     const row=rows[j];
     for(const [slotKey,w]of Object.entries(row.weapons||{})){
      const slot=+slotKey;if(!w||w.tagIndex==null)continue;let o=weapons.get(slot);
      // Weapon +0x174..+0x178: analog cur, prev, peak, autofire mode, autofire counter (object_new zero fill).
      if(!o||o.tagIndex!==w.tagIndex){o={tagIndex:w.tagIndex,since:tick,def:mount?.def??defs.get(w.tagIndex)??null,heat:{heat:0,overheated:false},hold:0,busy17E:0,loaded:w.loaded,reserve:w.reserve,shadowLoaded:w.loaded,shadowReserve:w.reserve,
        age:Number.isFinite(w.age)?f32(w.age):0,shadowAge:Number.isFinite(w.age)?f32(w.age):0,analogCur:0,analogPrev:0,analogPeak:0,analogMode:0,analogCounter:0,lockTarget:null,triggers:null,barrels:null};
       o.reason=unsupported(o.def,{analog:hasAnalog,lockable});if(o.reason)note(track,w.tagIndex,o.reason);
       if(o.def){o.triggers=o.def.triggers.map(newTrigger);o.barrels=o.def.barrels.map((b,bi)=>({...newBarrel(o.def.weaponType),marker:mount?.counters[bi]??0}));}
       weapons.set(slot,o);}
      if(Number.isFinite(w.loaded))o.shadowLoaded=w.loaded;if(Number.isFinite(w.reserve))o.shadowReserve=w.reserve;
      // 0x18035D2F6..D30A: replicated age -> shadow +0x190 always, live +0x18C only without hold.
      if(Number.isFinite(w.age))o.shadowAge=f32(w.age);
      if(o.hold===0){o.loaded=o.shadowLoaded;o.reserve=o.shadowReserve;o.age=o.shadowAge;}
     }
     for(const slot of [...weapons.keys()])if(!row.weapons?.[slot]||row.weapons[slot].tagIndex==null)weapons.delete(slot);
     if(!remote&&j>0)dropDraw(rows[j-1],row,tick);
    }
    rowIndex=ri;
   }
   const row=ri>=0?rows[ri]:null;
   // 2. Commands (E444C): the unit control is replaced only when a command for this tick exists.
   // A film command keyed K is the one game tick K+1 consumes (unit aim(T) = command(T-1) for every player).
   // halo3.dll's magazine drops at (first trigger command key) + 1: 6eef7f40 owner 2424 -> 2425, bffc84a3 owner
   // 3703 -> 3704. Reading the command of the same key fired 260 of 448 shots one tick early.
   const cmd=cmds.get(tick-1);if(cmd){controls=cmd.controls;if(cmd.analog)analog=cmd.analog;lock=cmd.lock;}
   // Unit update, before the weapons': the switch's barrel stops and the busy word loads (recorderUnitActions).
   if(unit){
    for(const x of unit.stops.get(tick)||[]){const o=weapons.get(x.slot);if(o?.barrels&&o.def&&!o.reason)for(let k=0;k<x.count;k++)o.def.barrels.forEach((b,bi)=>stop(o,bi,false));}
    for(const x of unit.loads.get(tick)||[]){const o=weapons.get(x.slot);if(o)o.busy17E=Math.max(o.busy17E,x.value);}
   }
   // The hand the engine holds: the film row's, except through a switch the recorder simulates itself.
   const primary=unit&&row?unit.handAt(tick):row?.primary;
   // A reload press with no magazine record (cancelled before its transfer, so the film has no refill row):
   // the reload still starts on the tick after the press and loads the busy word with its clip (nine such
   // starts of the recorder in film 6eef7f40, e.g. 4839, 6951, 13060). What ends it early is the action that
   // cancelled it; the word itself keeps counting, as 0x18036A610 only ever raises it.
   // A recorded reload does the same on its first tick: the word takes the whole clip (103 after that tick's
   // update for the battle rifle, free again 103 ticks later) and every barrel returns to idle, which also
   // replaces the burst's own stop when both fall on one tick (24161: the recovery fraction stayed 0.4).
   if(unit&&row){
    const o=weapons.get(primary),mag=o?.def?.magazines?.[0];
    if(o&&mag&&!o.reason&&o.def.weaponType!==1&&!valid(row.secondary)){
     const record=recordOf(o,primary,0,tick),starts=record&&record.tick===tick&&record.state===1;
     let animation=starts?resolveReloadAnimation(weaponState,o.tagIndex,{representation,dual:false,label:record.label??(o.loaded===0?'reload_empty':'reload_full')}).animation:null;
     if(!starts&&reloadStarts.has(tick)){
      const recorded=record&&tick>=record.tick&&tick<=record.finishTick;
      if(!recorded&&o.loaded<mag.roundsLoadedMaximum&&(o.reserve>0||ageless)&&throwBusy?.busy[tick-begin]!==1&&(!unit.busyFor(primary,tick)||unit.readyAt(primary,tick)))
       animation=resolveReloadAnimation(weaponState,o.tagIndex,{representation,dual:false,label:o.loaded===0?'reload_empty':'reload_full'}).animation;
     }
     const word=animation?animationTicks(animation,1,tps):0;
     if(word>0){o.busy17E=Math.max(o.busy17E,word);o.def.barrels.forEach((b,bi)=>idle(o,bi));out.reloadStarts.push({tick,slot:primary,weaponTagIndex:o.tagIndex,busyTicks:word,recorded:!!starts});
      // Without a record the recorder's own transfer still happens on its tick unless the reload is cancelled
      // first (4839: started, rounds 15 -> 36 on 4906 = start + 67 with the prediction hold, put away on 4907;
      // the film never credits it, so the hold's end returns the replicated 15; a press at 4952 was refused at 36).
      if(!starts){const k=magazineTimers(animation,1,tps).transfer;o.pendingTransfer=k>0?{start:tick,tick:tick+k-1}:null;}}
     const pending=o.pendingTransfer;
     if(pending&&tick>pending.start){
      if(throwBusy?.busy[tick-begin]===1||unit.busyFor(primary,tick)&&!unit.readyAt(primary,tick))o.pendingTransfer=null;
      else if(tick===pending.tick){let inventory=o.reserve;for(const [s2,o2]of weapons)if(s2!==primary&&o2.tagIndex===o.tagIndex)inventory+=o2.reserve;
       const old=(mag.flags&1)?0:o.loaded,next=Math.min(mag.roundsLoadedMaximum,old+Math.min(mag.roundsReloaded,inventory));
       o.loaded=next;o.reserve=Math.max(0,o.reserve-(next-old));if(holdTicks)o.hold=holdTicks;o.transferAt=tick;o.pendingTransfer=null;}
     }
    }
   }
   // In a seat without "allows weapons" the hand weapons are holstered: the trigger is the vehicle's.
   while(rideIndex<rides.length&&rides[rideIndex].end<=tick)rideIndex++;
   const seated=rideIndex<rides.length&&rides[rideIndex].begin<=tick&&!rides[rideIndex].armed;
   // 3. objects_update: each weapon object (held and holstered) runs 0x18035F828.
   for(const [slot,o]of weapons){
    const hand=seated?-1:row&&slot===primary?0:row&&slot===row.secondary&&row.secondary>=0?1:-1;
    // Unit update 0x1803628DC (before the weapon update): +0x174 = analog of hand h.
    if(hand>=0)o.analogCur=analog[hand]??0;
    const hd=heatDefs.get(o.tagIndex);
    // Type 7 overheat exception input: a heat-generating barrel firing (+0x1B1 == 1) or with rounds in its burst
    // (+0x1B6 > 0, cleared by idle 0x180367D28), as this weapon's previous update left it.
    if(hd&&o.barrels)o.heat.barrelFiring=hd.barrels.some((b,bi)=>b.heatGeneratedPerRound>0&&(o.barrels[bi]?.state===1||o.barrels[bi]?.shots>0));
    if(hd&&!o.heatFailure)o.heatFailure=updateWeaponHeat(o.heat,hd,spt);
    // 0x18035FF84: the busy word +0x17E counts down before the hold and the busy read.
    if(o.busy17E>0)o.busy17E--;
    // 0x18036329C: hold expiry copies shadow age and magazines to live.
    if(o.hold>0&&o.transferAt!==tick){o.hold--;if(o.hold===0){o.loaded=o.shadowLoaded;o.reserve=o.shadowReserve;o.age=o.shadowAge;}}
    if(!remote)chamberStep(o,slot,hand,tick);
    if(hand>=0&&o.def&&!o.reason)weaponUpdate(track,o,slot,hand,tick);
    else if((!remote||seated)&&o.def&&!o.reason&&o.barrels)holsteredBarrels(o);
    if(trace&&!remote)trace(tick,slot,hand,o);
    const s=series(slot),i=tick-begin;s.loaded[i]=o.loaded;s.reserve[i]=o.reserve;s.held[i]=o.hold>0?1:0;s.age[i]=o.age;s.reload[i]=magazineBusy(o,s,slot,hand,tick);
    // Weapon tags without trigger blocks have no trigger state (primaryCharged returns 0 for them).
    s.tag[i]=o.tagIndex;if(!remote&&hd&&!o.heatFailure&&!o.reason)s.heat[i]=o.heat.heat;
    if(o.triggers&&!o.reason){const t0=o.triggers[0];if(t0)s.trigger[i]=t0.state;s.charge[i]=primaryCharged(o);
     for(let j=0;j<Math.min(2,o.triggers.length);j++){s.triggerStates[j][i]=o.triggers[j].state;s.triggerCharges[j][i]=primaryCharged(o,j);}}
   }
   function weaponUpdate(track,o,slot,hand,tick){
    const base=19+5*hand,down=[bit(controls,base),bit(controls,base+1),bit(controls,32)],flag=[bit(controls,base+2),bit(controls,base+3),false];
    const mag=hand===0?'primary':'secondary';
    const ms=magazineState?.stateAt?.(track.id,mag,tick);
    const busyTimer=ms&&ms.value&&ms.objectId!=null&&ms.weaponTagIndex===o.tagIndex?ms.value.weaponBusyTimer||0:0;
    const transferPending=ms&&ms.value&&ms.weaponTagIndex===o.tagIndex&&ms.value.transferTimer>0;
    // 0x180364A34: +0x172 bit 5 (unit action on the weapon channel, 0x18038D450) is modelled for the
    // recorder's grenade throws only (recorderThrowBusy); +0x17E only for the draw after a drop (dropDraw).
    const busy=busyTimer>0||o.heat.overheated||throwBusy?.busy[tick-begin]===1||unit?.busyFor(slot,tick)===true||o.busy17E>0,magBlock=busyTimer>0||transferPending;
    const def=o.def;
    const request=bi=>{if(bi>=0&&o.barrels[bi])o.barrels[bi].flags|=1;};// 0x18036679C
    const emit=(kind,ti,extra)=>out.events.push({clock:tick,kind,weaponSlot:slot,weaponTagIndex:o.tagIndex,trigger:ti,...extra});
    // Trigger state transitions.
    const toIdle=(ts,clear)=>{ts.state=0;ts.timer=0;if(clear)ts.flags&=~0x18;};// 0x18036781C
    const beginCharging=(t,ts,ti)=>{ts.state=1;ts.timer=ticks(t.chargingTime,tps);emit('charge-begin',ti);};// 0x180367C00
    const chargedEnter=(t,ts,ti)=>{ts.state=2;ts.timer=ticks(t.chargedTime,tps);emit('charged',ti);};// 0x1803663C4
    const discharge=(t,ts,ti)=>{request(t.secondaryBarrel);toIdle(ts,true);emit('discharge',ti,{barrel:t.secondaryBarrel});};// 0x180366484 (spew time 0)
    const canCharge=t=>(t.secondaryBarrel<0||o.barrels[t.secondaryBarrel]?.state===0)&&!depleted(o);// 0x18036790C
    const player=true;// owner unit +0x178 != -1 ([rbp+77h]); always true for a local player's unit
    const lockNow=()=>{// 0x18036ADD4 on the owner unit's aim-assist block (unit +0x218, film action targeting)
     if(!lock||lock.fraction!==15||lock.targetDatum==null||lock.targetDatum===0xffffffff||lock.subtarget==null)return null;// +0x224 >= 1 needs the 4-bit code 15
     return lockable?.({trackId:track.id,tick,targetDatum:lock.targetDatum,subtarget:lock.subtarget})?{targetDatum:lock.targetDatum,subtarget:lock.subtarget}:null;
    };
    const enterLocked=(t,ts,target)=>{o.lockTarget=target;ts.state=6;ts.timer=ticks(t.lockOnHoldTime,tps);};// 0x180367A68
    // Trigger loop.
    def.triggers.forEach((t,ti)=>{
     const ts=o.triggers[ti];
     if(ts.timer>0)ts.timer--;// 0x1803600BE
     if(ts.window>0)ts.window--;// 0x1803600D2
     // 0x18036010F: inputs read only while not busy; trigger flag 0x80 forces down.
     const isDown=!busy&&((ts.flags&0x80)!==0||down[t.input]),edgeFlag=!busy&&flag[t.input];
     if(ts.state===1){// charging 0x1803608A8
      if(ts.timer===0){chargedEnter(t,ts,ti);return;}
      if(!isDown&&!edgeFlag){
       if(ts.flags&0x40)ts.flags&=~0x40;// request started from the flag input: cancel without fire
       else{request(t.primaryBarrel);emit('charge-release-fire',ti,{barrel:t.primaryBarrel});}
       ts.flags|=1;toIdle(ts,false);emit('charge-end',ti);
      }else if(t.behavior===6)request(t.primaryBarrel);// spew-charge fires the primary barrel while charging (0x18036098D)
      return;
     }
     if(ts.state===2){// charged 0x180360671
      if(t.chargedDrainRate>0&&!ageless){
       let a=f32(f32(t.chargedDrainRate/tps)+o.age);if(a<0)a=0;if(!(a<1))a=1;o.age=a;
       if(depleted(o)&&!(ts.flags&0x40)){o.age=1;discharge(t,ts,ti);}
       if(holdTicks)o.hold=holdTicks;// 0x1803606F4 -> 0x180363350
      }
      if(!(ts.flags&0x40)){
       if(!isDown&&!busy){
        const drop=o.analogPrev-o.analogCur;
        if(drop>t.cancelledTriggerThrow||drop===0&&o.analogCur===0||t.behavior!==2){discharge(t,ts,ti);o.analogCur=0;o.analogPrev=0;}
        else{toIdle(ts,true);o.analogMode=0xFF;emit('charge-cancel',ti);}// latch-autofire partial release: cancel (+0x177 = -1)
       }
       // 0x18036080D -> 0x1803666F8: after a discharge above the state is idle with timer 0, so
       // native runs the overcharged action again; the second discharge only re-requests the barrel.
       if(ts.timer===0&&t.overchargedAction===2){if(ts.state===2)discharge(t,ts,ti);else request(t.secondaryBarrel);}
      }else{
       let c=!edgeFlag&&!busy;// weapon +0x170 bit 1 (plasma pistol, type 3) is not modelled
       if(c){toIdle(ts,false);ts.flags&=~0x40;emit('charge-cancel',ti);}
      }
      if(t.behavior===2)o.analogPrev=o.analogCur;// 0x180360894
      return;
     }
     if(ts.state===6){// locked 0x1803602B3 (latch)
      if(isDown){if((ts.flags&1)&&t.secondaryBarrel>=0&&canFire(o,t.secondaryBarrel,magBlock)){request(t.secondaryBarrel);ts.flags&=~1;}}
      else{ts.flags|=1;release(o,t.primaryBarrel);}
      const target=lockNow();if(target){enterLocked(t,ts,target);}
      // Target object flags +0x110 bit 2 release (0x1803603B0) is not modelled.
      if(ts.timer===0&&player){o.lockTarget=null;toIdle(ts,false);emit('lock-lost',ti);}// 0x1803603F9 -> 0x180368228 (state 0)
      return;
     }
     if(ts.state!==0)return;// states 3/4/5 unreachable for supported definitions
     if(t.behavior===0){// spew 0x18036112F
      if((isDown||edgeFlag)&&t.primaryBarrel>=0&&canFire(o,t.primaryBarrel,magBlock)){
       if(!(ts.flags&0x20)){ts.window=Math.min(255,ticks(SPEW_WINDOW_SECONDS,tps));ts.flags|=0x20;}
       request(t.primaryBarrel);
      }else ts.flags&=~0x20;
      if(!isDown||edgeFlag)release(o,t.primaryBarrel);// 0x1803611B7..C5
     }else if(t.behavior===1){// latch 0x18036103A
      if(isDown){if((ts.flags&1)&&t.primaryBarrel>=0&&canFire(o,t.primaryBarrel,magBlock)){request(t.primaryBarrel);ts.flags&=~1;}}
      else{ts.flags|=1;release(o,t.primaryBarrel);}
      if(def.trackingType===1&&player){const target=lockNow();if(target){enterLocked(t,ts,target);emit('lock',ti,target);}}// 0x1803610A4
     }else if(t.behavior===4){// latch-zoom 0x180360CFB (zoomed barrel == primary, see unsupported())
      if(isDown&&(ts.flags&1)){if(t.primaryBarrel>=0&&canFire(o,t.primaryBarrel,magBlock)){request(t.primaryBarrel);ts.flags&=~1;}}
      else if(!down[t.input]){ts.flags|=1;release(o,t.primaryBarrel);release(o,t.secondaryBarrel);}
     }else if(t.behavior===3){// charge 0x180360A06
      if((isDown||edgeFlag)&&canCharge(t)){if(edgeFlag)ts.flags|=0x40;beginCharging(t,ts,ti);}
      else release(o,t.primaryBarrel);
     }else if(t.behavior===6){// spew-charge 0x180360A4E
      if((isDown||edgeFlag)&&canCharge(t)&&(ts.flags&1)){if(edgeFlag)ts.flags|=0x40;beginCharging(t,ts,ti);ts.flags&=~1;}
      else if(isDown||edgeFlag){if((ts.flags&1)&&depleted(o)&&t.secondaryBarrel>=0)request(t.secondaryBarrel);}// 0x180360AC1: empty discharge attempt
      else{ts.flags|=1;release(o,t.primaryBarrel);release(o,t.secondaryBarrel);}
     }else if(t.behavior===2){// latch-autofire 0x180360DB1
      if(busy){o.analogCur=0;o.analogPrev=0;o.analogMode=0;return;}// 0x180361028
      if(o.analogCur>0||o.analogPrev>0){
       const r=autofire(o,t,ts);
       const act=(action,own,other)=>{// 0x180360E58 / 0x180360ECD
        if(action===0){if(own>=0&&canFire(o,own,magBlock))request(own);}
        else if(action===1){if(canCharge(t))beginCharging(t,ts,ti);}
        else if(action===3){if(other>=0&&canFire(o,other,magBlock))request(other);}
       };
       if(r.primary){ts.flags|=8;act(t.primaryAction,t.primaryBarrel,t.secondaryBarrel);}
       if(r.secondary){ts.flags|=0x10;act(t.secondaryAction,t.secondaryBarrel,t.primaryBarrel);}
       if(r.release){ts.flags&=~0x18;release(o,t.primaryBarrel);release(o,t.secondaryBarrel);}
      }else if(edgeFlag){if(t.secondaryAction===1&&canCharge(t)){beginCharging(t,ts,ti);ts.flags|=0x40;}}// 0x180360DCF
      else{ts.flags&=~0x18;release(o,t.primaryBarrel);release(o,t.secondaryBarrel);}
     }
    });
    // Barrel loop (recorder; for the other players only a spew-charge trigger's primary barrel, whose charging
    // rounds are in no film event: their other shots are the recorded weapon_fire events).
    def.barrels.forEach((b,bi)=>{
     if(remote&&!spewChargePrimary(def,bi)&&!continuous(o.tagIndex,bi))return;
     const s=o.barrels[bi];let firing=false;
     if(s.timer>0)s.timer--;
     if(s.state===0){s.flags&=~0x80;if(busy)s.flags&=~1;else if((s.flags&1)&&s.timer===0)s.state=1;}
     if(s.state===1){
      if(busy)stop(o,bi,false);
      else{
       const g=gate(o,bi,hand);
       if(g.fire){if(g.mayStop&&!(s.flags&1))stop(o,bi,g.soft);else{firing=true;s.flags&=~1;fire(track,o,slot,bi,tick);}}
       else if(g.done||g.mayStop&&!(s.flags&1))stop(o,bi,g.soft);
       else{s.since=Math.min(127,s.since+1);firing=true;}
      }
     }else if(s.state===2||s.state===3){if(s.timer===0)recover(o,bi);}
     else if(s.state===4){if(s.timer===0)idle(o,bi);}
     // Rate fraction +0x1C0 (0x18036130A / 0x180361577).
     if(firing){s.rate=f32(s.rate+f32(spt*b.accel));if(s.rate>1)s.rate=1;}
     else if(s.rate>0){s.rate=f32(s.rate-f32(spt*b.decel));if(s.rate<0)s.rate=0;}
    });
   }
  }
  if(mount){
   const o=weapons.get(0);o?.barrels?.forEach((b,bi)=>{mount.counters[bi]=b.marker;});
   for(const shot of out.shots)result.vehicleShots.push({...shot,remote:mount.remote,source:mount.remote?shot.source:'recorder-fire-simulation',vehicleDatum:mount.vehicle.datum,vehicleId:mount.vehicle.id,vehicleTagIndex:mount.vehicle.tagIndex,mountIndex:mount.index});
   return;
  }
  if(remote){result.remoteTracks.set(track.id,out);result.shots.push(...out.shots);return;}
  // Lag: each fired shot -> next replicated loaded decrement of that slot (diagnostic).
  for(const shot of out.shots){if(shot.empty)continue;
   let prev=null;for(const row of rows){const w=row.weapons?.[shot.weaponSlot];if(!w||w.tagIndex!==shot.weaponTagIndex){prev=null;continue;}
    if(row.key[0]>shot.clock&&prev!=null&&w.loaded<prev){shot.replicatedDecrementLag=row.key[0]-shot.clock;break;}prev=w.loaded;}
  }
  // The inventory rows with the hand the engine holds: through a simulated switch the old weapon stays in
  // hand until the draw tick (the film's row shows the new one about 8 ticks early), and a switch taken back
  // before the draw never changes the hand. For everything that presents the recorder's weapon.
  if(unit&&out.switches.some(s=>s.draw!=null)){
   const adjusted=rows.map(r=>{const h=r.key[0]>=begin&&r.key[0]<end?unit.handAt(r.key[0]):r.primary;return h===r.primary?r:{...r,primary:h,filmPrimary:r.primary};});
   for(const s of out.switches){if(s.kind!=='switch'||!(s.draw>s.tick)||s.draw>=end)continue;
    let i=-1;for(let j=0;j<adjusted.length&&adjusted[j].key[0]<=s.draw;j++)i=j;
    if(i>=0&&adjusted[i].key[0]<s.draw&&adjusted[i].primary!==s.to)adjusted.splice(i+1,0,{...adjusted[i],key:[s.draw,-1],primary:s.to,filmPrimary:rows[rowIndexAt(rows,s.draw)]?.primary,synthetic:'recorder switch draw tick'});}
   // A pickup into the held slot: the row on F already lists the new object, but it is drawn on F + 1
   // (film bffc84a3: row 1140 lists the Needler, native first-person slot weapon changes on 1141). Keep the
   // previous object (and its ammo) in that slot until the draw tick, then the film's row.
   for(const s of out.switches){if(s.kind!=='pickup'||!(s.draw>s.tick)||s.draw>=end)continue;
    const i=adjusted.findIndex(r=>r.key[0]===s.tick&&r.primary===s.slot);if(i<1)continue;
    const row=adjusted[i],prev=adjusted[i-1],held=prev.weapons?.[s.slot];if(!held||held.tagIndex===row.weapons?.[s.slot]?.tagIndex)continue;
    if(i+1<adjusted.length&&adjusted[i+1].key[0]<=s.draw)continue;// a later row already decides the draw tick
    const slotState=prev.nativeSlotState?.[s.slot];
    adjusted[i]={...row,weapons:{...row.weapons,[s.slot]:held},...(slotState&&row.nativeSlotState?{nativeSlotState:{...row.nativeSlotState,[s.slot]:slotState}}:{}),filmWeaponTagIndex:row.weapons?.[s.slot]?.tagIndex,synthetic:'recorder pickup before draw tick'};
    adjusted.splice(i+1,0,{...row,key:[s.draw,-1],synthetic:'recorder pickup draw tick'});}
   out.inventory=adjusted;
  }
  result.tracks.set(track.id,out);result.shots.push(...out.shots);
  function depleted(o){// 0x18036B19C: age (0x18036B14C, 0 under infinite ammo) >= 1
   const age=ageless?0:o.age;if(!(age>=1))return false;
   if(o.def.weaponType!==7)return true;
   // splaser: not depleted while a barrel with heat per round > 0 is mid-burst (0x18036B220..B29E).
   let any=false,hot=false;o.def.barrels.forEach((b,bi)=>{if(o.barrels[bi].shots>0){any=true;if(b.heatPerRound>0)hot=true;}});
   return !(any&&hot);
  }
  function primaryCharged(o,index=0){// 0x180364FB0, trigger index in dx
   const t=o.def.triggers[index],ts=o.triggers[index];if(!t)return 0;
   if(ts.state===1)return f32(1-f32(f32(f32(ts.timer)*spt)/t.chargingTime));
   return ts.state===2?1:0;
  }
  function autofire(o,t,ts){// 0x180365BF0 -> {primary, secondary, release}
   const n=ticks(t.autofireTime,tps),thr=Math.trunc(f32(t.autofireThrow*255))&255,cur=o.analogCur,prev=o.analogPrev;
   let P=false,S=false,R=false;
   const held=()=>{const d=cur-o.analogPeak;o.analogCounter=int8(Math.min(255,o.analogCounter+1));if(o.analogCounter>=n){if(d>=thr||cur>=0xFA)S=true;else P=true;}};// 0x180365D21
   if(cur<prev){if(o.analogMode===1){const d=prev-o.analogPeak;o.analogMode=0xFF;o.analogCounter=0;o.analogPeak=prev;P=d>20;}}
   else if(cur===prev){if(o.analogMode===1)held();}
   else if(o.analogMode===0xFF){const d=o.analogPeak-prev;o.analogPeak=prev;o.analogMode=1;o.analogCounter=0;R=d>20;}
   else if(o.analogMode===0){o.analogPeak=0;o.analogMode=1;o.analogCounter=0;}
   else held();
   if(depleted(o)&&S){S=false;P=true;}
   if(cur===0&&!P&&!S)R=true;
   if(!R){if(P&&(ts.flags&0x18))P=false;if(S&&((ts.flags&0x10)||(t.flags&1)&&(ts.flags&8)))S=false;}
   o.analogPrev=cur;o.analogCur=0;// 0x180365E06..E12
   return {primary:P,secondary:S,release:R};
  }
  function canFire(o,bi,magBlock){// 0x18036590C(w, barrel, 0)
   const b=o.def.barrels[bi],s=o.barrels[bi];if(!b)return false;
   if((o.def.flags&DEF_CANNOT_FIRE_AT_MAX_AGE)&&depleted(o)&&(s.flags&0x40))return false;// 0x1803659F6..A14
   if(s.state===2||s.state===3)return false;
   if(o.heat.overheated)return false;
   if(o.def.triggers.length===1&&o.def.triggers[0].behavior===1&&!(o.triggers[0].flags&1))return false;
   if(b.magazine>=0){
    const enough=o.loaded>=b.minimumRoundsLoaded&&(o.loaded>=b.roundsPerShot||(b.flags&4));
    if(!enough&&(s.flags&0x40))return false;
    // +0x180 > 0 or magazine +0x240 > 0: refused unless a multi-stage weapon (0x1803661E8 ends it).
    if(magBlock)return o.def.weaponType===1&&enough;
   }
   return true;
  }
  function rowsHand(h){const r=rows[rowIndex];return h===0?r?.primary:r?.secondary;}
  function release(o,bi){if(bi>=0&&o.barrels[bi]&&o.barrels[bi].state!==1)o.barrels[bi].flags&=~0x40;}
  function gate(o,bi,hand){// 0x1803653C0
   const b=o.def.barrels[bi],s=o.barrels[bi];
   const rps=f32(b.rps[0]+f32(f32(b.rps[1]-b.rps[0])*s.rate));let T=0;
   if(rps>1e-4){const x=Math.ceil(f32(30/rps)),p=f32(30/f32(x));if(p>1e-4)T=f32(f32(tps)/p);}
   // 0x1803654D7: age rate-of-fire penalty lengthens the interval.
   if(o.def.ageRateOfFirePenalty>0)T=f32(T+f32(f32(T*o.age)*o.def.ageRateOfFirePenalty));
   // 0x180365514: "cant fire when others firing/recovering" against the neighbouring barrel
   // (barrel 0 checks barrel 1, barrel i>0 checks barrel i-1).
   let blocked=false;
   if((b.flags&(BARREL_CANT_FIRE_WHEN_OTHERS_FIRING|BARREL_CANT_FIRE_WHEN_OTHERS_RECOVERING))&&o.def.barrels.length>1){
    const other=o.barrels[bi===0?1:bi-1].state;
    if(other===1&&(b.flags&BARREL_CANT_FIRE_WHEN_OTHERS_FIRING))blocked=true;
    if(other>=2&&other<=4&&(b.flags&BARREL_CANT_FIRE_WHEN_OTHERS_RECOVERING))blocked=true;
   }
   let fire=false;
   if(!blocked&&s.since>=q-1&&(s.shots===0||f32(s.since+1)>=T))fire=true;
   let mayStop,done=false,soft=false;
   if(b.shotsPerFire[0]!==0&&s.shots<b.shotsPerFire[0])mayStop=false;
   else if(b.shotsPerFire[1]!==0&&s.shots>=b.shotsPerFire[1]){mayStop=false;fire=false;done=true;}
   else mayStop=true;
   if(s.flags&0x40){fire=false;done=true;soft=true;}
   // weapon +0x172 bit 6 (player +0x47/+0x48) is not in films: treated as clear.
   if(fire){// dual-wield pacing 0x180365653..71E
    const other=weapons.get(hand===0?rowsHand(1):rowsHand(0));
    if(other&&other!==o&&other.tagIndex===o.tagIndex&&other.barrels?.[bi]?.state===1&&other.barrels[bi].since<q)fire=false;
   }
   if(fire&&T<1&&T>1e-4)s.multi=f32(s.multi+f32(1/T));
   return {fire,mayStop,done,soft};
  }
  function fire(track,o,slot,bi,tick){// 0x180366858
   const b=o.def.barrels[bi],s=o.barrels[bi];
   if(remote&&spewChargePrimary(o.def,bi)){s.multi=0;s.shots++;s.since=0;s.flags|=0x80;out.chargeRounds.push({clock:tick,weaponSlot:slot,weaponTagIndex:o.tagIndex,barrel:bi});return;}
   let n=s.multi>=1?Math.floor(s.multi):0,r=b.roundsPerShot*(n+1),fired=true;const shotsBefore=s.shots;
   // "cannot fire at maximum age" unless the barrel "can fire at maximum age" (0x180366BAD / 0x180366CF6).
   const ageBlocked=(o.def.flags&DEF_CANNOT_FIRE_AT_MAX_AGE)&&!(b.flags&BARREL_CAN_FIRE_AT_MAX_AGE)&&depleted(o);
   if(b.magazine>=0){
    if(o.loaded<r&&o.loaded>=b.roundsPerShot){r=b.roundsPerShot;n=0;}
    if(o.loaded<r&&!(b.flags&4))fired=false;
    else if(ageBlocked)fired=false;
    else if(o.loaded<b.minimumRoundsLoaded)fired=false;
    else if(r>0){if(!bottomless)o.loaded=Math.max(0,o.loaded-r);if(holdTicks)o.hold=holdTicks;}// bottomless skips the use, keeps the hold (0x180366C6E..C8B)
   }else if(ageBlocked)fired=false;
   if(fired){s.multi=f32(s.multi-n);s.shots+=n+1;s.marker=(s.marker+1)&255;const hd=heatDefs.get(o.tagIndex);if(hd&&!o.heatFailure&&!bottomless)o.heatFailure=fireWeaponHeat(o.heat,hd,bi);
    // 0x1803672C7..7348: multiplayer age per round (+0xE8), scaled by shots per fire on the first
    // shot of a burst for "use 1 firing effect per burst", then 0x180364C44 (no hold below 1).
    if(!(o.def.flags&DEF_AGES_WITH_EACH_KILL)&&b.agePerRound>0){
     let a=b.agePerRound;if(b.flags&BARREL_ONE_EFFECT_PER_BURST)a=shotsBefore===0?f32(a*b.shotsPerFire[0]):0;
     if(a>0&&o.age<1&&!ageless){o.age=f32(o.age+a);if(!(f32(o.age+f32(1e-4))<1)){o.age=1;if(holdTicks)o.hold=holdTicks;}}
    }}
   else s.flags|=0x40;
   s.since=0;s.flags|=0x80;
   const shot={clock:tick,order:1e9,update:cmds.get(tick-1)?.update??null,sourceBit:null,datum:track.datum,lifetime:track.lifetime,trackId:track.id,slot:track.slot,
    weaponSlot:slot,weaponTagIndex:o.tagIndex,barrel:bi,markerCounter:s.marker,rounds:fired?n+1:0,empty:!fired,loadedAfter:o.loaded,origin:null,direction:null,spatialStatus:'unresolved',approximate:false,
    source:remote?'remote-continuous-prediction':'recorder-fire-simulation',recorderFire:true,remote};
   out.shots.push(shot);
  }
  function stop(o,bi,soft){// 0x180367F00 / 0x180367E20
   const b=o.def.barrels[bi],s=o.barrels[bi];
   let R=f32(f32(tps)*b.fireRecoveryTime);if(!(R>q))R=f32(q);
   const hard=f32(f32(1-b.softRecoveryFraction)*R);
   let t=Math.floor(hard);s.recovery=f32(f32(R-Math.floor(R))+s.recovery);
   if(s.recovery>=1){const k=Math.floor(s.recovery);t+=k;s.recovery=f32(s.recovery-k);}
   s.state=soft?3:2;s.timer=Math.max(t,q);
   if(o.def.weaponType!==3)s.since=127;
  }
  function recover(o,bi){// 0x180368050
   const b=o.def.barrels[bi],s=o.barrels[bi];
   const a=Math.floor(f32(f32(f32(1-b.softRecoveryFraction)*b.fireRecoveryTime)*30)),c=Math.floor(f32(b.fireRecoveryTime*30));
   s.state=4;s.timer=(c-a)*Math.trunc(f32(tps/30));if(s.timer===0)idle(o,bi);
  }
  // A weapon out of the hands still runs its update: the barrel timers and recovery states move on (a rocket
  // launcher put away at 1174 and unequipped at 1183 was drawn at 1198 with 32 of its 48 recovery ticks left).
  function holsteredBarrels(o){
   o.def.barrels.forEach((b,bi)=>{const s=o.barrels[bi];
    if(s.timer>0)s.timer--;
    if(s.state===0)s.flags&=~0x81;
    else if(s.state===1)stop(o,bi,false);
    else if(s.state===2||s.state===3){if(s.timer===0)recover(o,bi);}
    else if(s.state===4){if(s.timer===0)idle(o,bi);}
    if(s.rate>0){s.rate=f32(s.rate-f32(spt*b.decel));if(s.rate<0)s.rate=0;}
   });
  }
  function idle(o,bi){// 0x180367D28
   const b=o.def.barrels[bi],s=o.barrels[bi];s.shots=0;s.state=0;s.timer=q;if(!(b.flags&0x800))s.flags&=~1;
  }
 }
 function note(track,tag,reason){const k=track.id+':'+tag;if(!result.unresolved.has(k))result.unresolved.set(k,{trackId:track.id,lifetime:track.lifetime,weaponTagIndex:tag,reason});}
}
