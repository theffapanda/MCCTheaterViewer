// Looping-sound attachments ('lsnd') of held weapons: the Sentinel Beam's firing loop, the SMG's
// fire loops, the flamethrower's fire, charge loops (plasma pistol, Spartan Laser) and overheat
// loops. These weapons author no one-shot fire sound on the barrel: the sound is an object
// attachment whose primary scale is a weapon function. halo3.dll b209d845:
//  * 0x18034AD18 creates an 'lsnd' attachment with the object (0x1801575D8, scale name at
//    attachment +0x18); the looping sound plays while that scale is active (0x1803463B0:
//    a clamped import > 0, or the object function's active result 0x180346118).
//  * Weapon import handler 0x18036177C, barrel b = +0x1B0 + 0x34 b:
//     primary/secondary_rate_of_fire 0x219/0x21A = barrel rate fraction +0x1C0;
//     primary/secondary_firing 0x21B/0x21C = that rate fraction while
//       game tick - weapon +0x264 <= trunc(ticks per second / 30), else 0 (0x180361E83);
//     primary/secondary_barrel_firing 0x223/0x224 = barrel state +0x1B1 == 1 (0x180361DC4);
//     primary_barrel_firing_single 0x225 = barrel 0 firing, weapon in hand 0, hand 1 empty;
//     primary_barrel_firing_dual_left 0x226 = barrel 0 firing, weapon in hand 1, hand 0 held;
//     primary_barrel_firing_dual_right 0x227 = barrel 0 firing, weapon in hand 0, hand 1 held
//       (unit +0x262 / +0x263 through 0x180356388);
//     primary/secondary_trigger_down 0x221/0x222 = weapon +0x172 input bit (and can-fire
//       0x18036590C for the primary);
//     primary/secondary_charged 0x21D/0x21E = trigger charge 0x180364FB0; overheated 0x6C.
//  * Rate fraction (0x18036130A / 0x180361577): + acceleration / tps on a firing tick (clamped
//    to 1), - deceleration / tps otherwise.
// Inputs. A film carries every shot of the other players (weapon_fire events) and the recorder's
// shots come from slice/recorder-fire-simulation.js. Barrel state 1 is held from the first shot
// of a trigger hold to the stop after its last shot; the release tick itself is in no film for
// the other players, so a hold ends on the tick after its last shot (the engine's earliest stop;
// the true stop is at most one shot interval later). trigger_down uses the same hold.
// The other players' weapon_fire events reach the film in network batches (Construct 93aa65da,
// flamethrower at 15 rounds per second: events on 15321, 15329 twice, 15333, 15341 twice), so
// their shots join one hold across two shot intervals; the recorder's simulated shots are exact
// ticks and use one. The apply (0x1800910D0) itself only fires the barrel (0x180366858) and
// arms a half-second stop timer (barrel +0x2F) or stops it (event field +0xC); which state
// the engine holds between two such events of another player is not traced.
// Unsupported imports (item power, age, ready) leave their attachment unresolved: counted, silent.
import './slice/native-particle-functions.js';
import {recordedFiringInputs,weaponSlotForShot} from './slice/shared-firing-inputs.js';
import {evaluateObjectFunction} from './slice/native-object-functions.js';
import {weaponFireDefinitions} from './slice/recorder-fire-simulation.js';
import {createNativeWeaponHeatState} from './slice/native-weapon-heat-state.js';

export const WEAPON_LOOPS_SCHEMA='halo3-recorded-weapon-loops/v1';
const f32=Math.fround,clamp01=x=>x>0?(x<1?x:1):0;
const curve=(data,x)=>globalThis.HaloNativeFunctions.evaluateTagProperty({Function:{Data:data}},[x]);
const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1];
function rowAt(rows,tick){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1,k=rows[m].key;if(k[0]<tick||k[0]===tick&&k[1]<=Infinity)lo=m+1;else hi=m;}return rows[lo-1]||null;}
const heldSlot=(row,slot)=>Number.isInteger(slot)&&slot>=0&&!!row?.weapons?.[slot];
// Ticks between two shots of a held trigger at rounds per second `rps` (gate 0x1803653C0).
export function shotIntervalTicks(rps,tps){
 if(!(rps>1e-4))return 0;
 const x=Math.ceil(f32(30/rps)),p=f32(30/f32(x));return p>1e-4?f32(f32(tps)/p):0;
}
// Trigger holds of one barrel from its sorted shot ticks: {start, last}. Shots further apart
// than `intervals` (slowest) shot intervals plus a tick belong to separate holds.
export function barrelHolds(ticks,interval,intervals=1){
 const holds=[],gap=Math.ceil(interval*intervals)+1;
 for(const t of ticks){const h=holds.at(-1);if(h&&t-h.last<=gap)h.last=t;else holds.push({start:t,last:t});}
 return holds;
}
// Rate fraction per tick over the holds, until it has decayed to zero: Map tick -> rate.
export function barrelRates(holds,accel,decel,tps){
 const spt=f32(1/tps),rates=new Map();let rate=0,t=null;
 for(const [i,h]of holds.entries()){
  if(t===null||rate<=0)t=h.start;
  const next=holds[i+1]?.start??Infinity;
  for(;t<next;t++){
   if(t>=h.start&&t<=h.last){rate=f32(rate+f32(spt*accel));if(rate>1)rate=1;}
   else if(rate>0){rate=f32(rate-f32(spt*decel));if(rate<0)rate=0;}
   if(rate>0)rates.set(t,rate);else if(t>h.last)break;
  }
 }
 return rates;
}
const inHold=(holds,t)=>{let lo=0,hi=holds.length;while(lo<hi){const m=(lo+hi)>>>1;if(holds[m].start<=t)lo=m+1;else hi=m;}const h=holds[lo-1];return !!h&&t<=h.last;};
const lastAtOrBefore=(ticks,t)=>{let lo=0,hi=ticks.length;while(lo<hi){const m=(lo+hi)>>>1;if(ticks[m]<=t)lo=m+1;else hi=m;}return lo?ticks[lo-1]:-Infinity;};

// options: recorderFire (createRecorderFireSimulation result, remoteCharge), weaponState
// (weapon-state.json), functions (Map weapon tag -> the weapon definition's Functions block).
export function createRecordedWeaponLoops(replay,scene,{recorderFire=null,weaponState=null,functions=null}={}){
 const tps=replay?.rate?.value??60,recent=Math.trunc(f32(tps*f32(1/30)));
 const out={schema:WEAPON_LOOPS_SCHEMA,mapHash:scene?.mapHash??null,filmHash:replay?.film?.sha256??null,records:[],stats:{weapons:0,records:0,unresolved:{}}};
 const unresolved=reason=>{out.stats.unresolved[reason]=(out.stats.unresolved[reason]||0)+1;};
 const looped=new Map(Object.entries(scene?.weapons||{}).filter(([,w])=>w?.loopAttachments?.some(a=>scene.loops?.[a.loop])).map(([tag,w])=>[Number(tag),w]));
 if(!looped.size)return out;
 const fireDefs=weaponFireDefinitions(weaponState,replay);
 if(!fireDefs.size){unresolved('weapon-state.json unavailable (barrel rates)');return out;}
 let heat=null;try{heat=createNativeWeaponHeatState(replay,{weaponState,extraShots:recorderFire?.shots??null});}catch(error){unresolved('weapon heat: '+error.message);}
 const tracks=replay.tracks||[],byId=new Map(tracks.map(t=>[t.id,t])),byLifetime=new Map();
 // One life can span several tracks (Construct 93aa65da: tracks 130 and 161 share a lifetime): a shot belongs to the one live at its tick.
 for(const t of tracks)(byLifetime.get(t.lifetime)||byLifetime.set(t.lifetime,[]).get(t.lifetime)).push(t);
 const live=(t,clock)=>(!t.start||t.start[0]<=clock)&&(!t.end||clock<t.end[0]);
 const trackAt=(lifetime,clock)=>byLifetime.get(lifetime)?.find(t=>live(t,clock))??null;
 const rowsOf=track=>recorderFire?.inventoryFor?.(track.id)??track.inventory??[];
 // Shots per weapon instance (track | slot | tag), per barrel.
 const instances=new Map();
 const note=(track,slot,tag,barrel,clock)=>{
  if(!track||!Number.isInteger(slot)||!looped.has(tag))return;
  const key=track.id+'|'+slot+'|'+tag;let v=instances.get(key);
  if(!v)instances.set(key,v={track,slot,tag,barrels:new Map()});
  const b=barrel||0;(v.barrels.get(b)||v.barrels.set(b,[]).get(b)).push(Math.floor(clock));
 };
 const local=recorderFire?.tracks??new Map();
 for(const shot of recordedFiringInputs(replay)){
  if(typeof shot.lifetime!=='string')continue;const track=trackAt(shot.lifetime,Math.floor(shot.clock));if(!track||local.has(track.id))continue;
  note(track,weaponSlotForShot(shot,track),shot.weaponTagIndex,shot.barrel,shot.clock);
 }
 for(const shot of recorderFire?.shots||[])if(!shot.empty)note(byId.get(shot.trackId),shot.weaponSlot,shot.weaponTagIndex,shot.barrel,shot.clock);
 // Charging and overheating need no shot of their own: every held weapon with such a scale.
 const chargeNames=/(^|_)charged$/;
 for(const track of tracks)for(const row of rowsOf(track))for(const slot of [row.primary,row.secondary]){
  const tag=row.weapons?.[slot]?.tagIndex;if(!looped.has(tag))continue;
  const key=track.id+'|'+slot+'|'+tag;if(!instances.has(key))instances.set(key,{track,slot,tag,barrels:new Map()});
 }
 for(const v of instances.values()){
  const {track,slot,tag}=v,weapon=looped.get(tag),def=fireDefs.get(tag);
  if(!def){unresolved('weapon fire definition missing: '+weapon.name);continue;}
  const rows=rowsOf(track),fns=functions?.get(tag)??null;
  const state=def.barrels.map((b,i)=>{
   const ticks=[...new Set(v.barrels.get(i)||[])].sort((a,b)=>a-b);
   const holds=barrelHolds(ticks,shotIntervalTicks(Math.min(b.rps[0],b.rps[1])||Math.max(b.rps[0],b.rps[1]),tps),local.has(track.id)?1:2);
   return {ticks,holds,rates:barrelRates(holds,b.accel,b.decel,tps)};
  });
  const allShots=[...new Set(state.flatMap(s=>s.ticks))].sort((a,b)=>a-b);
  // Ticks this instance is in a hand.
  const held=[];
  for(const [i,row]of rows.entries()){
   if(row.primary!==slot&&row.secondary!==slot||row.weapons?.[slot]?.tagIndex!==tag)continue;
   const a=Math.max(Math.floor(row.key[0]),Math.floor(track.start?.[0]??row.key[0])),b=Math.floor(rows[i+1]?.key[0]??track.end?.[0]??replay.lastClock??row.key[0]);
   const h=held.at(-1);if(h&&a<=h[1])h[1]=Math.max(h[1],b);else if(b>a)held.push([a,b]);
  }
  const names=new Set(weapon.loopAttachments.flatMap(a=>[a.primaryScale]));
  for(const f of fns||[])names.add(f.ImportName?.text);
  const charges=[...names].some(n=>chargeNames.test(n||''))&&!!recorderFire?.triggerAt;
  // Candidate ticks: around the shots, while charged, while the overheat export is non-zero.
  const candidates=new Set();
  for(const s of state){for(const h of s.holds)for(let t=h.start;t<=h.last+recent+1;t++)candidates.add(t);for(const t of s.rates.keys())candidates.add(t);}
  const heatRow=heat?.series.get(track.lifetime+'|'+tag+'|'+slot);
  if(heatRow&&!heatRow.failure)for(let i=0;i<heatRow.exported.length;i++)if(heatRow.exported[i]>0)candidates.add(heatRow.begin+i);
  const chargeAt=t=>{const c=recorderFire.triggerAt(track.id,slot,t);return Number.isFinite(c?.fraction)?c.fraction:0;};
  if(charges)for(const [a,b]of held)for(let t=a;t<b;t++)if(chargeAt(t)>0)candidates.add(t);
  for(const t of candidates)if(!live(track,t))candidates.delete(t);
  if(!candidates.size)continue;
  const capacity=def.magazines?.[0]?.roundsLoadedMaximum;
  const importsAt=t=>{
   const row=rowAt(rows,t),hand0=row?.primary,hand1=row?.secondary,inHand=heldSlot(row,slot)&&(hand0===slot||hand1===slot)&&row.weapons[slot].tagIndex===tag;
   const firing=i=>inHand&&state[i]&&inHold(state[i].holds,t)?1:0,rate=i=>state[i]?.rates.get(t)??0;
   const fired=t-lastAtOrBefore(allShots,t)<=recent,dual=heldSlot(row,hand0)&&heldSlot(row,hand1)&&hand0!==hand1;
   const m=new Map([['primary_rate_of_fire',rate(0)],['secondary_rate_of_fire',rate(1)],
    ['primary_firing',fired?rate(0):0],['secondary_firing',fired?rate(1):0],
    ['primary_barrel_firing',firing(0)],['secondary_barrel_firing',firing(1)],
    ['primary_barrel_firing_single',hand0===slot&&!dual?firing(0):0],
    ['primary_barrel_firing_dual_left',hand1===slot&&dual?firing(0):0],
    ['primary_barrel_firing_dual_right',hand0===slot&&dual?firing(0):0],
    ['primary_trigger_down',firing(def.triggers[0]?.primaryBarrel??0)],
    ['secondary_trigger_down',def.triggers[1]?firing(def.triggers[1].primaryBarrel??1):0],
    ['electrical_power',1]]);
   if(charges)m.set('primary_charged',inHand?chargeAt(t):0);
   if(heatRow&&!heatRow.failure){const i=t-heatRow.begin;if(i>=0){const j=Math.min(i,heatRow.heat.length-1);m.set('overheated',inHand?heatRow.exported[j]:0);m.set('heat',heatRow.heat[j]);}else{m.set('overheated',0);m.set('heat',0);}}
   else if(!heat?.definitions.has(tag)){m.set('overheated',0);m.set('heat',0);}
   const loaded=row?.weapons?.[slot]?.loaded;
   if(Number.isFinite(loaded))m.set('primary_ammunition',capacity>0?clamp01(loaded/capacity):loaded>0?1:0);
   return m;
  };
  const sorted=[...candidates].sort((a,b)=>a-b);let any=false;
  for(const a of weapon.loopAttachments){
   if(!scene.loops?.[a.loop])continue;
   const name=a.primaryScale,direct=!name||name==='invalid';
   let failed=null,run=null;
   const close=stop=>{if(!run)return;out.records.push({id:['weapon-loop',track.id,slot,tag,a.attachmentIndex,run].join(':'),trackId:track.id,weaponSlot:slot,weaponTag:tag,attachmentIndex:a.attachmentIndex,loop:a.loop,scale:name,start:run,stop,
     provenance:local.has(track.id)?'recorder-fire-simulation':'recorded-weapon-fire-events'});any=true;run=null;};
   let previous=null;
   for(const t of sorted){
    if(run!==null&&previous!==null&&t!==previous+1)close(previous+1);
    previous=t;
    let active=false;
    if(!direct){
     const imports=importsAt(t);
     try{active=imports.has(name)?clamp01(imports.get(name))>0:fns?evaluateObjectFunction(fns,name,{imports,gameSeconds:t/tps,periodicTable:null,curve}).active:(()=>{throw Error('weapon functions unavailable');})();}
     catch(error){failed=error.message;break;}
    }else{failed='always-on attachment (item state)';break;}
    if(active){if(run===null)run=t;}else close(t);
   }
   if(failed){run=null;unresolved(weapon.name.split('\\').pop()+' #'+a.attachmentIndex+' '+name+': '+failed);continue;}
   close(previous+1);
  }
  if(any)out.stats.weapons++;
 }
 out.records.sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id));out.stats.records=out.records.length;
 return out;
}
// Weapon definitions' Functions blocks of a local scene (query-object-bindings.json objects).
export function weaponFunctionTable(bindings){
 return new Map((bindings?.objects||[]).filter(o=>o?.group==='weap'&&Number.isInteger(o.tagId)).map(o=>[o.tagId,o.data?.Functions||[]]));
}
