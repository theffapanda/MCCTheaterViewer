// PROPOSED NEW FILE: desktop/web/slice/native-weapon-heat-state.js (heat-gem agent, 2026-10-26).
// Weapon heat (weapon object +0x188) for replay, from recorded weapon_fire events and the
// map's weapon tags. Replaces the Icebox-only, hardcoded model in sentinel-input-state.js.
//
// Native ground truth, retail halo3.dll (sha256 b209d845...efb63):
//  Film: heat is NOT replicated. Weapon entity state (decoder-worker.js:377-381, state18-20)
//   and unit slot state (rounds/rounds/age) carry no heat field.
//  W  weapon update, block 0x18035FC47-0x18035FEE9, once per weapon per update, before the
//     trigger/barrel loop that calls fire 0x180366858 (at 0x180361533):
//     if heat > 0:
//       if heat >= def.OverheatedThreshold (+0x1C8) and not overheated (+0x170 bit 1):
//         overheated := true (0x1800925C8), weapon state event 0xE (0x18036ACD4),
//         def.OverheatedDamageEffect (+0x1FC datum) via 0x18036FC80.
//         Exception: def weapon type (+0x3E6) == 7 with a barrel firing (+0x1B1 == 1 or
//         +0x1B6 > 0) whose HeatGeneratedPerRound > 0 skips the overheat entry.
//       if weapon+0x194 <= 0 (cleared to 0 every update at 0x18035FF68; writer untraced):
//         loss := (overheated && def.OverheatedHeatLossPerSecond (+0x1DC) > 0 ? it
//                  : def.HeatLossPerSecond (+0x1D4)) * seconds per tick (0x1800F3A64), f32
//         if def.AgeHeatRecoveryPenalty (+0x390) > 0: loss *= 1 - age(0x18036B14C) * penalty
//         heat := heat - loss; if heat < 0: heat := 0
//       if overheated and def.HeatRecoveryThreshold (+0x1C4) > heat: overheated := false
//         (0x18035FEBB-0x18035FEE4 clear flag bits 1 and 2).
//     Overheated effect def.Overheated (+0x1EC datum): created on the weapon while
//     overheated (and weapon+0x15D != 2), stopped otherwise (0x18035FEF9-0x18035FF59).
//  F  fire 0x180366858 (barrel loop 0x180361533, and weapon_fire event 14 apply 0x1800910D0
//     at 0x1800914A3, once per event unless local payload byte +0x338, which is not on the wire):
//       unless [rsp+68h] (owner player record byte +0x20A == 3, 0x1803669B2; meaning untraced):
//         heat += barrel.HeatGeneratedPerRound (barrel +0xE4)          (0x180367283)
//       if !(weapon+0x15C & 2) && heat > def.OverheatedThreshold: heat := threshold
//       else if heat > 1: heat := 1                                    (0x180367294-0x1803672BD)
//  X  object exports (weapon handler 0x18036177C): 'heat' (0x20F) = heat (0x1803618C0);
//     'overheated' (0x6C) = overheated && recovery != 1 ? (heat - recovery) / (1 - recovery) : 0
//     (0x1803619C7-0x180361A02).
//
// Fire sources represented here: recorded weapon_fire events (replay.shots, one row per event,
// decoder-worker.js:1173). NOT represented: fires produced by the local barrel loop
// (0x1803612E5-0x180361577; rate accumulator weapon+0x1C0+barrel*0x34, gate 0x1803653C0), i.e.
// shots the film never carries as events (the recorder's own player; possibly continuous-
// prediction barrels). Such lifetimes report source 'unresolved' unless the caller passes the
// recorder's barrel-loop fires from slice/recorder-fire-simulation.js as extraShots (one row per
// 0x180366858 call; empty clicks, which skip the heat add at 0x180367283, are excluded).
import {recordedFiringInputs,weaponSlotForShot} from './shared-firing-inputs.js';
const f=Math.fround;
const WEAPON_HEAT_SCHEMA='halo3-native-weapon-heat/v1';

// weapon-state.json (WeaponStateAssets.cs) `weapons[tag].heat`, see heat-gem/findings.md.
export function weaponHeatDefinitions(weaponState,replay){
 const out=new Map();
 if(!weaponState||weaponState.schema!=='mcc-weapon-state-assets/v1'||weaponState.sourceMapHash!==replay?.map?.sha256)return out;
 for(const [tag,w]of Object.entries(weaponState.weapons||{})){
  const h=w?.heat;if(!h||!Array.isArray(h.barrels)||!h.barrels.some(b=>b.heatGeneratedPerRound>0))continue;
  const n=k=>{const v=h[k];if(!Number.isFinite(v))throw Error('weapon '+tag+' heat.'+k+' missing');return f(v);};
  out.set(Number(tag),Object.freeze({tagIndex:Number(tag),recoveryThreshold:n('recoveryThreshold'),overheatedThreshold:n('overheatedThreshold'),
   lossPerSecond:n('lossPerSecond'),overheatedLossPerSecond:n('overheatedLossPerSecond'),ageHeatRecoveryPenalty:n('ageHeatRecoveryPenalty'),
   weaponTypeValue:w.weaponTypeValue,overheatedEffect:h.overheatedEffect??null,barrels:h.barrels.map((b,i)=>Object.freeze({heatGeneratedPerRound:f(b.heatGeneratedPerRound),shotsPerFire:Math.max(1,Math.round(w.fire?.barrels?.[i]?.shotsPerFire?.[0]??1)),roundsPerSecond:Number(w.fire?.barrels?.[i]?.roundsPerSecond?.[0])||0}))}));
 }
 return out;
}

// W: one weapon update. Returns a reason string when a native input is unavailable.
export function updateWeaponHeat(s,def,secondsPerTick){
 if(!(s.heat>0))return null;
 if(s.heat>=def.overheatedThreshold&&!s.overheated){
  // Weapon type 7 does not enter while a heat-generating barrel is firing (+0x1B1 == 1 or burst count +0x1B6 > 0).
  // s.barrelFiring is that state when the caller tracks it (createNativeWeaponHeatState, from the burst's events).
  if(def.weaponTypeValue===7&&s.barrelFiring===undefined)return 'weapon type 7 overheat exception needs barrel firing state';
  // While the exception holds the heat does not drop either (MEASURED, not traced: Longshore asq_docks_95A5D8E6
  // Spartan Laser discharges 4872 and 9036 held heat at exactly 1.000 from the first round until overheat entry
  // 11 ticks later, then lost 0.4/s). Losing heat here would leave it under the threshold, so it never overheats.
  if(def.weaponTypeValue===7&&s.barrelFiring)return null;
  s.overheated=true;s.entered=true;
 }
 let loss=f((s.overheated&&def.overheatedLossPerSecond>0?def.overheatedLossPerSecond:def.lossPerSecond)*f(secondsPerTick));
 if(def.ageHeatRecoveryPenalty>0)return 'AgeHeatRecoveryPenalty needs weapon age';
 s.heat=f(s.heat-loss);if(s.heat<0)s.heat=0;
 if(s.overheated&&def.recoveryThreshold>s.heat){s.overheated=false;s.exited=true;}
 return null;
}
// F: one fire call on `barrel`.
export function fireWeaponHeat(s,def,barrel){
 const b=def.barrels[barrel];if(!b)return 'barrel '+barrel+' undefined';
 s.heat=f(s.heat+b.heatGeneratedPerRound);
 if(s.heat>def.overheatedThreshold)s.heat=def.overheatedThreshold;else if(s.heat>1)s.heat=1;
 return null;
}
function overheatedExport(s,def){return s.overheated&&def.recoveryThreshold!==1?f(f(s.heat-def.recoveryThreshold)/f(1-def.recoveryThreshold)):0;}

export function createNativeWeaponHeatState(replay,{weaponState=null,extraShots=null}={}){
 const definitions=weaponHeatDefinitions(weaponState,replay),rate=replay?.rate?.value??60,spt=f(1/rate);
 const reason=definitions.size?null:weaponState?'weapon-state.json has no heat definitions (WeaponStateAssets heat export pending) or identity mismatch':'weapon-state.json unavailable';
 const tracks=new Map((replay?.tracks||[]).map(t=>[t.lifetime,t]));
 const byKey=new Map();
 for(const shot of recordedFiringInputs(replay).concat((extraShots||[]).filter(s=>!s.empty))){
  const def=definitions.get(shot.weaponTagIndex);if(!def||typeof shot.lifetime!=='string'||shot.lifetime.startsWith('unresolved:'))continue;
  const slot=weaponSlotForShot(shot,tracks.get(shot.lifetime));if(slot===null)continue;
  const key=shot.lifetime+'|'+shot.weaponTagIndex+'|'+slot;let rows=byKey.get(key);if(!rows)byKey.set(key,rows=[]);rows.push({...shot,weaponSlot:slot});
 }
 const series=new Map(),transitions=[];
 for(const [key,shots]of byKey){
  shots.sort((a,b)=>a.clock-b.clock||a.order-b.order);
  const def=definitions.get(shots[0].weaponTagIndex),track=tracks.get(shots[0].lifetime);
  const begin=Math.floor(shots[0].clock),lastShot=Math.floor(shots.at(-1).clock);
  // Decay to zero after the last event: at most threshold / min(loss) seconds, plus one tick.
  const minLoss=Math.min(def.lossPerSecond,def.overheatedLossPerSecond>0?def.overheatedLossPerSecond:def.lossPerSecond);
  const tail=minLoss>0?Math.ceil(def.overheatedThreshold/minLoss*rate)+2:0;
  const end=Math.min(track?.end?.[0]??((replay.lastClock??lastShot)+1),lastShot+tail+1);
  const n=Math.max(1,end-begin),heat=new Float32Array(n),overheated=new Uint8Array(n),exported=new Float32Array(n);
  // Barrel firing state for the type 7 exception, from the events themselves: a barrel with shotsPerFire > 1 is
   // firing from the first round of a burst until its last (the film carries every round: the Spartan Laser's five
   // at 3283, 3285, 3287, 3289, 3291 of Standoff bffc84a3), and a burst that stops arriving is dropped after two
   // round intervals. halo3.dll's unit channel for that player: 'overheating' from the second tick after the last
   // round, both shots.
  const s={heat:0,overheated:false,barrelFiring:false};let next=0,failure=null,burstLeft=0,lastFire=-Infinity;
  for(let tick=begin;tick<begin+n&&!failure;tick++){
   s.entered=s.exited=false;
   // Native order between event apply and the weapon update inside one tick is untraced;
   // this applies the update first, then that tick's events (<= one tick of loss).
    if(burstLeft>0){const b=def.barrels[shots[Math.max(0,next-1)].barrel??0],gap=b?.roundsPerSecond>0?Math.ceil(rate/b.roundsPerSecond)*2:4;if(tick-lastFire>gap)burstLeft=0;}
    s.barrelFiring=burstLeft>0;
    failure=updateWeaponHeat(s,def,spt);
    while(!failure&&next<shots.length&&Math.floor(shots[next].clock)===tick){const barrel=shots[next++].barrel??0,b=def.barrels[barrel];failure=fireWeaponHeat(s,def,barrel);
     if(b?.heatGeneratedPerRound>0){burstLeft=(burstLeft>0?burstLeft:b.shotsPerFire)-1;lastFire=tick;}}
   const i=tick-begin;heat[i]=s.heat;overheated[i]=s.overheated?1:0;exported[i]=overheatedExport(s,def);
   if(s.entered)transitions.push({kind:'overheat',clock:tick,key,lifetime:shots[0].lifetime,weaponTagIndex:def.tagIndex,heat:s.heat,source:shots[0].recorderFire?'recorder-fire-simulation':'recorded-weapon-fire-events'});
   if(s.exited)transitions.push({kind:'overheatExit',clock:tick,key,lifetime:shots[0].lifetime,weaponTagIndex:def.tagIndex,heat:s.heat,source:shots[0].recorderFire?'recorder-fire-simulation':'recorded-weapon-fire-events'});
  }
  series.set(key,{begin,heat,overheated,exported,failure,events:shots.length,definition:def});
 }
 function heatAt(lifetime,weaponTagIndex,clock,weaponSlot=null){
  const def=definitions.get(weaponTagIndex);if(!def)return null;
  const prefix=lifetime+'|'+weaponTagIndex+'|',matches=Number.isInteger(weaponSlot)?[series.get(prefix+weaponSlot)].filter(Boolean):[...series].filter(([key])=>key.startsWith(prefix)).map(([,row])=>row);
  const row=matches.length===1?matches[0]:null,tick=Math.floor(clock);
  const base={schema:WEAPON_HEAT_SCHEMA,lifetime,weaponTagIndex,weaponSlot,clock:tick,exactParity:false};
  if(matches.length>1)return {...base,heat:null,overheated:null,overheatedExport:null,source:'unresolved',reason:'weapon slot required for same-definition weapons'};
  if(!row)return {...base,heat:null,overheated:null,overheatedExport:null,source:'unresolved',reason:'no recorded weapon_fire events for this life and weapon; local barrel-loop fires (0x1803612E5) are not reconstructed'};
  if(row.failure)return {...base,heat:null,overheated:null,overheatedExport:null,source:'unresolved',reason:row.failure};
  const i=tick-row.begin;
  if(i<0)return {...base,heat:0,overheated:false,overheatedExport:0,source:'recorded-weapon-fire-events',reason:'before first recorded fire; initial heat assumed 0 (object_new zero-fill); pickups inherit heat (untracked)'};
  const j=Math.min(i,row.heat.length-1);
  return {...base,heat:row.heat[j],overheated:!!row.overheated[j],overheatedExport:row.exported[j],source:'recorded-weapon-fire-events',
   reason:'event-driven fires only; local barrel-loop fires of the same life are not represented; weapon+0x194/+0x15C/[player+0x20A] assumed 0'};
 }
 return {schema:WEAPON_HEAT_SCHEMA,definitions,series,transitions,heatAt,reason};
}
