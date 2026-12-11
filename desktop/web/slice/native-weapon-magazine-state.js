// Native weapon magazine reload state (packet A; halo3.dll MCC retail b209d845).
// Produces C1 accepted-state records for magazine state, timers and rounds
// loaded from film weapon_reload events (type 15) + weapon-state.json (cache
// data exported by desktop/extractor-source/WeaponStateAssets.cs).
//
// Native contract (disassembly):
//  Tick: EF120 -> 0x1800366FC (simulation queue: 0x18003B198 -> entity update
//   apply 0x180068EA4 -> vtbl+0xC8 0x180054C04 -> vtbl+0x100/+0x110; decode
//   vtbl+0x80 via 0x18006968C) -> 0x1800E444C film commands -> objects_update
//   0x18034067C. object_update 0x180347DFC -> per-type 0x18037A6D0 walks the
//   type hierarchy (type defs 0x180815160[object+0x96], list +0x148) calling
//   +0x88 base->derived then +0x90 derived->base; weapon = item 0x1803A19D4,
//   weapon 0x18035F828 (-> weapon_magazine_update 0x18035F174 at 0x180360039).
//   Held weapons are attached children, updated after the unit (0x180347F2A).
//   So a reload applied at tick T is decremented in the same tick T.
//  Request: event 15 apply 0x180091694 (field00==0, field01 primary / field02
//   secondary): stops actions 0x3C/0x38/0x39; unless magazine (0 primary / 1
//   secondary) is busy (0x180362EA0 -> 0x180366354: state 1..6) resets every
//   magazine to state 0 (0x180368274 -> 0x18036A394(w,m,0)) and weapon state 0
//   (0x18036A168(w,0,1)); then unit action 0x3D / 0x3F (0x180379C08). field00!=0
//   stops 0x3D/0x3E and cancels via 0x180363FCC(w,0) (no transfer, all states 0).
//   Emission: 0x18001FFB0 (field00=0) is sent only after acceptance at
//   0x18034F056/0x18034F079 (unit control bits 30/31) and 0x18035F140.
//  Action 0x3D..0x40 vtable 0x1808B3178: start 0x1803B0768 -> 0x1803B0594 ->
//   0x180363EC0(weapon, magazine) -> magazine start 0x180365EE4. 0x3D/0x3F use
//   magazine 0 of the primary(+0x262)/secondary(+0x263) weapon.
//  Magazine start 0x180365EE4: weapon type (def +0x3E6) == 1 -> state 2
//   (enter) unless current state is 3/4 -> state 3 (continue), refused while
//   +0x246 > 0; otherwise state 1. Allowed from state 0, 5 (and 4 for stage 3).
//   Gates: 0x180364D4C (barrel states +0x218/+0x224 idle, weapon state +0x17C <= 2),
//   inventory 0x180362F7C > 0 or unlimited 0x18036AD48, loaded < def +0xA.
//  State set 0x18036A394: animation label index 7/8 (state 1, rounds loaded
//   == 0 / != 0), 9 (2), 10/11 (3), none (4/5), chamber time def +0x18 (6);
//   label table 0x1802C2000: 7 reload_empty, 8 reload_full, 9 reload_enter,
//   10 reload_continue_empty, 11 reload_continue_full, 12 reload_exit.
//   Timers via 0x1802C1CAC(weapon, label, mode) on the animation found by
//   0x1802C1B58: +0x232 = mode 0 (frames), +0x240/+0x242 = mode 3 (first
//   primary-keyframe frame if > 0 else frames; -1 for state 2), +0x244 =
//   max(0, mode1 - mode3) (mode 1 = first allow-interruption frame if < frames).
//   frames -> ticks: 0x1800F3A88(frames / 30.0) = trunc(tps*s +/- 0.5), min 1.
//  Animation 0x1802C1B58: graph = weapon def +0x3FC first person [index]
//   (0x1803A6180: player representation 0x1800E5ECC -> 0 Spartan, 1 Elite),
//   entry +0x1C; mode key 'dual' when unit holds two weapons (0x180358640)
//   else 'current'. 0x18022E28C: overlays first (0x180231C78, weapon type
//   +0x10) with (any, class, any), then actions (0x18022EE18 -> 0x180231B60,
//   weapon type +0x4) with (combat, dual|unarmed, any) after the weapon-list
//   class override; each walks the 8-step any-fallback iterator 0x18026F250
//   (bit2 mode, bit1 class, bit0 type). Entry graph index != -1 resolves through
//   the inheritance list 0x180231AC4. Animation data: frame count anim+0x10,
//   frame events anim+0x2C ({type, frame}, first match 0x180231968).
//  Per tick 0x18035F174: decrement +0x232/+0x246/+0x240 when > 0; states 1..3:
//   clamp +0x240 <= +0x232; +0x240 == 0 -> transfer 0x18036606C; +0x232 == 0 ->
//   finish: state 0 (from 1) or 4 (from 2/3); stages 2/3 may re-request the
//   action (0x18035F040) else 0x1803661E8 -> state 5. State 5 -> 0x180366270:
//   when 0x180364D4C passes, state 6 (chamber). State 6 at +0x232 == 0 -> 0.
//  Transfer 0x18036606C: flags bit 0 -> loaded = 0 first; loaded +=
//   unlimited ? rounds reloaded (def +0x14) : min(rounds reloaded, inventory);
//   clamp to def +0xA; inventory is consumed only when weapon +0x15C bit 1.
//   Inventory 0x180362F7C = weapon +0x236 plus +0x236 of the unit's other
//   inventory weapons with the same definition.
const TPS=60,ANIM_FPS=30;
export const NATIVE_LABELS=Object.freeze({7:'reload_empty',8:'reload_full',9:'reload_enter',10:'reload_continue_empty',11:'reload_continue_full',12:'reload_exit'});
const ANY='any';
const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1];
const f32=Math.fround;
// 0x1800F3A88 with the 0x1802C1CAC caller: frames / 30.0f, * ticks per second, round half away.
function framesToTicks(frames,tps=TPS){const s=f32(frames/ANIM_FPS),x=f32(f32(tps)*s);return Math.trunc(f32(x+(x>=0?0.5:-0.5)));}
// 0x1800F3A88(seconds) directly (float32 seconds * ticks per second, round half away).
function secondsToTicks(seconds,tps=TPS){const x=f32(f32(tps)*f32(seconds));return Math.trunc(f32(x+(x>=0?0.5:-0.5)));}
// Interrupt helper 0x180092504(weapon, _, flag): when 0x180362EA0 reports a busy
// magazine, its +0x240 transfer timer (0x180366354: states 1..3, else -1) decides
// 0x180363FCC(weapon, 0 <= timer <= 0x1800F3A88([0x180846B30] = 0.1f)). Flag 1
// transfers (0x18036606C) and finishes (0x1803661E8) state-1 magazines with a pending
// transfer before every magazine is reset (0x18036A57C, 0x180368274, 0x18036ACD4).
// All other cancel callers (event 15 field00 0x1800917F3/0x1800918A5, weapon switch
// 0x1803AF9C0, actions 0x1803B08C3/0x1803B1EE7/0x1803B4FA9/0x1803B4FCF) pass 0.
const INTERRUPT_COMPLETE_SECONDS=0.1;
export const CHAMBER_GATE='weapon idle gate 0x180364D4C: barrel bytes +0x218 == 0 && +0x224 == 0 && (int16)+0x17C <= 2 (barrel/weapon state not in films)';
// Melee apply 0x18008AFDC: biped entity (0x180052070 mask 1), unit +0x110 bit 2 clear,
// payload word +2 (film field02, decode 0x18008AF7C) != 1 (0x18008B0AD), then
// 0x18008B0C1: game globals (TLS+0x48) byte +0x11 == 4 skips the latency test
// player(+0x178) byte +0x47 < 0x1800F3A88(0.2f [0x180846BC8]). +0x11 is game options +1,
// the simulation type; the film header carries it (replay.gameOptions.gameSimulation)
// and playback keeps it (H3EK 1402422B2 replaces only the playback word +0x150).
export const SIMULATION_DIST_CLIENT=4;
const MELEE_GATE='melee apply 0x18008AFDC latency gate: player(+0x178) byte +0x47 < 0x1800F3A88(0.2f) is only skipped when game options simulation (+0x11) == 4; this film is not simulation 4 and the player latency byte is not in films';
const MELEE_PAYLOAD_GATE='melee apply 0x18008AFDC refuses payload word +2 (field02) == 1 (0x18008B0AD)';
// Replicated rounds hold (dist-client prediction). 0x180363350(weapon): when game options
// simulation (+0x11) == 4, weapon byte +0x17B = min(255, 0x1800F3A88([0x180A45CB8])); the
// float is 1.0f (0x1800241FB stores xmmword 0x1808488F0 = {0.25, 0.1, 1.0, 0.66} at
// 0x180A45CB0). Called by the transfer 0x18036606C (0x18036618D) and fire 0x180366858.
// While +0x17B > 0 the unit slot-state apply (unit entity 0x1800877A4 groups 22..25 ->
// 0x18035D27C -> 0x1803633BC) writes only the shadow +0x23C/+0x238; live +0x23A/+0x236
// keep the native value. The weapon update 0x18035F828 decrements +0x17B (0x18035FFA1,
// before the magazine update) and at 0 copies shadow -> live (0x18036329C). With +0x17B
// == 0 the replicated rounds overwrite the live value directly.
const PREDICTION_HOLD_SECONDS=1.0;
// Event apply slot +0x60 of the event vtables (name getter at +0).
// weapon_fire apply 0x1800910D0 (vtable 0x1807683F0, name 0x18008FBC8 "weapon_fire"):
// unit entity (mask 0x1003, +0x110 bit 2 clear), payload slot (weaponSlotPlusOne-1) must be the
// slot in a hand (+0x262/+0x263), weapon = unit +0x268[slot], payload definition == weapon
// definition, barrel < definition barrel count (+0x43C); then 0x180092504(weapon, _, 1) for
// that weapon only (0x18009142C): busy reload -> 0x180363FCC(w, 0 <= +0x240 <= ticks(0.1 s)),
// and the busy window +0x180 is cleared when 0 < +0x180 <= ticks(0.1 s) (0x1800925AC).
const INTERRUPT_EVENTS=Object.freeze({
 unit_throw_initiate:{apply:'0x180089DD4',hands:'both',clearsBusyTimer:false},// vtable 0x180767210; unit alive gate only, then action 0x38/0x39
 unit_melee_initiate:{apply:'0x18008AFDC',hands:'both',clearsBusyTimer:false},// vtable 0x1807670A8; gate per event below
 weapon_fire:{apply:'0x1800910D0',hands:'payload-slot',clearsBusyTimer:true}
});
// Per-event gate. Returns {resolved:true} | {resolved:false, unresolved} | {skip:reason} (native refuses).
function interruptGate(name,e,simulation){
 if(name==='unit_melee_initiate'){
  if(e.payload?.field02===1)return {skip:MELEE_PAYLOAD_GATE};
  return simulation===SIMULATION_DIST_CLIENT?{resolved:true,rule:'simulation 4 skips the latency test (0x18008B0C1)'}:{resolved:false,unresolved:MELEE_GATE};
 }
 return {resolved:true};
}
function firstEvent(anim,type){const e=(anim.frameEvents||[]).find(x=>x.type===type);return e?e.frame:-1;}
// 0x1802C1CAC(weapon, label, mode). Returns a signed 16-bit tick count.
export function animationTicks(anim,mode,tps=TPS){
 if(!anim)return 0;
 let f=anim.frameCount;const e4=firstEvent(anim,4);
 if(mode===1){if(e4!==-1&&f>e4)f=e4;}
 else if(mode===2)f=firstEvent(anim,0);
 else if(mode===3){const e0=firstEvent(anim,0);if(e0>0)f=e0;}
 if(f===-1)return -1;if(f<=0)return 0;
 return Math.max(1,framesToTicks(f,tps));
}
// 0x18026F250 iterator + block search (0x180232458 exact label match).
function iterate(graph,[mode,cls,type],block,label){
 for(let c=0;c<8;c++){
  if((c&4)&&mode===ANY||(c&2)&&cls===ANY||(c&1)&&type===ANY)continue;
  const m=graph.modes?.find(x=>x.label===((c&4)?ANY:mode));if(!m)continue;
  const k=m.classes?.find(x=>x.label===((c&2)?ANY:cls));if(!k)continue;
  const t=k.types?.find(x=>x.label===((c&1)?ANY:type));if(!t)continue;
  const e=t[block]?.find(x=>x.label===label);
  if(e&&e.animation>=0)return {entry:e,mode:m.label,class:k.label,type:t.label,block};
 }
 return null;
}
// The same lookup for other graphs (the unit's third-person overlays in recorder-fire-simulation.js).
export function graphEntry(graph,path,block,label){return iterate(graph,path,block,label);}
// 0x1802C1B58 -> 0x18022E28C. Returns the animation 0x1802C1CAC would time.
export function resolveReloadAnimation(assets,weaponTagIndex,{representation=0,dual=false,label}={}){
 const w=assets?.weapons?.[weaponTagIndex];if(!w)return {animation:null,reason:'weapon-definition-missing'};
 const fpIndex=representation===1?1:0;const fp=w.firstPerson?.[fpIndex];
 const graph=fp?.animations?assets.graphs?.[fp.animations.tagIndex]:null;
 if(!graph||graph.error)return {animation:null,reason:'first-person-graph-missing',fpIndex};
 const cls=dual?'dual':ANY;
 let hit=iterate(graph,[ANY,cls,ANY],'overlays',label);
 if(!hit){
  let actionClass=dual?'dual':'unarmed';
  const wl=graph.weaponList?.find(x=>x.weaponName===ANY);
  if(wl&&wl.weaponClass&&wl.weaponClass!==ANY&&actionClass!=='dual')actionClass=wl.weaponClass;
  hit=iterate(graph,['combat',actionClass,ANY],'actions',label);
 }
 if(!hit)return {animation:null,reason:'label-not-found',graphTag:graph.tagIndex,fpIndex};
 let g=graph;
 if(hit.entry.graphIndex!==-1){const ref=graph.inheritance?.[hit.entry.graphIndex];g=ref?assets.graphs?.[ref.tagIndex]:null;if(!g)return {animation:null,reason:'inherited-graph-missing',graphTag:graph.tagIndex};}
 const anim=g.animations?.[hit.entry.animation]||null;
 return {animation:anim,graphTag:g.tagIndex,fpIndex,lookup:{block:hit.block,mode:hit.mode,class:hit.class,type:hit.type}};
}
// 0x18036A394 timers for states 1..3.
export function magazineTimers(anim,state,tps=TPS){
 const total=animationTicks(anim,0,tps);
 if(state===2)return {total,transfer:-1,afterTransfer:0};
 const transfer=animationTicks(anim,3,tps),m1=animationTicks(anim,1,tps);
 const afterTransfer=m1>0&&m1-transfer>0?m1-transfer:0;
 return {total,transfer,afterTransfer};
}
function rowAt(rows,k){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>1;if(cmp(rows[m].key,k)<=0)lo=m+1;else hi=m;}return rows[lo-1]||null;}
function inventoryFor(row,slot){
 const w=row?.weapons?.[slot];if(!w)return null;
 let reserve=w.reserve;for(const [s,o] of Object.entries(row.weapons))if(+s!==+slot&&o?.tagIndex===w.tagIndex)reserve+=o.reserve;
 return {weapon:w,inventory:reserve};
}
// Recording machine's own player (authority 1): the film carries no weapon_reload event for it
// (event 15 is emitted by 0x18001FFB0 on the machine that accepts the action, and its own
// queue is not recorded), only its player input frames and its own unit slot state.
//  * Input: film command chain E444C applies each update's player action (E7C68): actionFlags
//    bit 12 rising edge -> bit 14 (0x1800E7E2A); E816A (0x1800E8173) with a primary weapon sets
//    player control bit 30 (0x1800E81A2) -> unit control +0x188 bit 30 -> unit update
//    0x18034F056: 0x180379C08(unit, 0x3D), the same action request event 15 makes.
//  * The unit control is not applied directly: 0x18034DDE4 rebuilds +0x188 from the unit's
//    queued control +0x240 while +0x23C > 0. Its writer (and so the press -> acceptance delay,
//    observed 0..7 ticks, mostly 3..4) is not traced.
//  * Anchor (most direct reading, labelled): the recorder's unit slot-state rows are its own
//    simulation, so the first loaded increase is the native transfer tick T; start = T - K + 1
//    with K from the same 0x18036A394 timers, accepted only when a bit-12 press edge of that
//    player lies in [start - LOCAL_EDGE_WINDOW, start]. Timers, finish, interrupts and holds
//    are then the native rules used for event-15 reloads.
const LOCAL_EDGE_WINDOW=8;
const LOCAL_START_PROVENANCE='recorder bit-12 press edge + 1 tick (E7C68 -> E816A -> 0x18034F056; measured on halo3.dll magazine state, film 6eef7f40, 40 of 40), for a press that the slot-state transfer row T confirms (T - K + 1 within the edge window)';
const LOCAL_START_UNRESOLVED='recorder reload start: the acceptance of a press (unit control queue 0x18034DDE4, +0x23C/+0x240, and 0x180379C08) is not traced; only presses followed by a film transfer row become records';
export function recorderReloadRequests(replay,assets,tps=TPS){
 const out={requests:[],unmatched:[]};
 const go=replay?.gameOptions,local=go?.localMachineIdentifier;if(!go||!local||!assets?.weapons)return out;
 const slots=new Set((go.players||[]).filter(p=>p.machineIdentifier===local).map(p=>p.index));
 if(!slots.size)return out;
 // Press edges per player slot (E7C68 compares with the previous applied action, player +0x40).
 const edges=new Map(),prevFlags=new Map();
 for(const f of replay.playerInputFrames||[])for(const a of f.actions||[]){
  if(!slots.has(a.player))continue;
  const p=prevFlags.get(a.player);prevFlags.set(a.player,a.actionFlags);
  if(p!==undefined&&(a.actionFlags&0x1000)&&!(p&0x1000)){if(!edges.has(a.player))edges.set(a.player,[]);edges.get(a.player).push(f.key[0]);}
 }
 for(const t of replay.tracks||[]){
  if(!slots.has(t.slot))continue;
  const inv=t.inventory||[],playerEdges=edges.get(t.slot)||[];
  for(let i=1;i<inv.length;i++){
   const row=inv[i],old=inv[i-1];
   if(row.primary==null||row.primary<0||row.primary!==old.primary)continue;
   const w=row.weapons?.[row.primary],o=old.weapons?.[old.primary];
   if(!w||!o||w.tagIndex!==o.tagIndex||!(w.loaded>o.loaded))continue;
   if(t.start&&cmp(row.key,t.start)<0)continue;
   const def=assets.weapons[w.tagIndex],mag=def?.magazines?.[0];
   if(!mag||def.weaponTypeValue===1){out.unmatched.push({key:row.key,trackId:t.id,reason:mag?'multi-stage weapon':'no magazine'});continue;}
   const dual=old.secondary!=null&&old.secondary>=0;
   const representation=t.appearance?.[0]?.model===1?1:0;
   const res=resolveReloadAnimation(assets,w.tagIndex,{representation,dual,label:o.loaded===0?'reload_empty':'reload_full'});
   const tm=magazineTimers(res.animation,1,tps);
   if(!res.animation||tm.transfer<0){out.unmatched.push({key:row.key,trackId:t.id,reason:'reload animation: '+(res.reason||'no transfer')});continue;}
   const start=row.key[0]-Math.max(Math.min(tm.transfer,tm.total),1)+1;
   if(cmp([start,-1],t.start)<0){out.unmatched.push({key:row.key,trackId:t.id,reason:'start before track'});continue;}
   const edge=playerEdges.filter(c=>c<=start&&start-c<=LOCAL_EDGE_WINDOW).at(-1);
   if(edge==null){out.unmatched.push({key:row.key,trackId:t.id,reason:'no bit-12 press edge in ['+(start-LOCAL_EDGE_WINDOW)+', '+start+']'});continue;}
   // The reload starts on the tick after the press edge: halo3.dll's magazine state +0x230 left 0 on edge + 1
   // for 40 of 40 pressed reloads of the recorder in the full recording of film 6eef7f40 (the 41st start had no
   // press: the empty magazine's own reload). Its transfer then lands K - 1 ticks later and the film's refill row
   // T, the authority's echo, 0 to 3 ticks after that, which is why T - K + 1 read 0 to 3 ticks late.
   const begins=edge+1;
   // Weapon must be the same at the start (no swap between start and transfer).
   const startRow=inv.slice(0,i).filter(r=>r.key[0]<=begins).at(-1);
   if(!startRow||startRow.primary!==row.primary||startRow.weapons?.[row.primary]?.tagIndex!==w.tagIndex){out.unmatched.push({key:row.key,trackId:t.id,reason:'weapon changed before transfer'});continue;}
   out.requests.push({name:'weapon_reload',clock:begins,order:-1,participants:[{datum:t.datum,slot:t.slot}],payload:{field00:0,field01:1,field02:0},
    local:{pressEdge:edge,delay:1,anchoredStart:start,transferRow:[...row.key],expectedTransferTick:row.key[0]}});
  }
 }
 return out;
}
export function createNativeWeaponMagazineState(replay,assets,options={}){
 const tps=replay?.rate?.value??TPS,records=[],rejected=[];
 const tracks=replay?.tracks||[],byDatum=new Map();
 for(const t of tracks){if(!byDatum.has(t.datum))byDatum.set(t.datum,[]);byDatum.get(t.datum).push(t);}
 const trackAt=(datum,k)=>(byDatum.get(datum)||[]).find(t=>cmp(t.start,k)<=0&&(!t.end||cmp(k,t.end)<0))||null;
 const reloadEvent=e=>e.name==='weapon_reload'&&e.payload&&[e.payload.field00,e.payload.field01,e.payload.field02].every(v=>v===0||v===1);
 const fireEvent=e=>e.name==='weapon_fire'&&Number.isInteger(e.payload?.weaponSlotPlusOne)&&Number.isInteger(e.payload?.weaponDefinition?.tagIndex);
 const localRequests=options.localRequests===false?{requests:[],unmatched:[]}:recorderReloadRequests(replay,assets,tps);
 const events=(replay?.events||[]).filter(e=>reloadEvent(e)||(e.name==='weapon_fire'?fireEvent(e):INTERRUPT_EVENTS[e.name])).concat(localRequests.requests)
  .map(e=>({e,key:[e.clock,e.order??0]})).sort((a,b)=>cmp(a.key,b.key));
 const infiniteVariant=replay?.gameVariant?.baseInfiniteAmmo;
 const simulation=replay?.gameOptions?.gameSimulation??null;
 const active=new Map();// `${trackId}:${hand}` -> record (last)
 const completeWindow=secondsToTicks(INTERRUPT_COMPLETE_SECONDS,tps),interrupts=[];
 // 0x180363350: hold only under simulation 4; otherwise +0x17B stays 0.
 const holdTicks=simulation===SIMULATION_DIST_CLIENT?Math.min(255,secondsToTicks(PREDICTION_HOLD_SECONDS,tps)):0;
 const holdSource=simulation==null?'unresolved (film game options unavailable)':simulation===SIMULATION_DIST_CLIENT?'native-derived':'native-derived (simulation '+simulation+': no hold)';
 const fires=[];// accepted weapon_fire applies on a held weapon: {trackId, slot, tagIndex, tick, key}
 // Weapon +0x180 after the transfer of record r at tick T (after objects_update of T).
 const effectiveTransfer=r=>{if(r.transferTick==null)return null;if(r.cancel&&r.cancel.tick<=r.transferTick)return r.cancel.complete?r.cancel.tick:null;return r.transferTick;};
 const busyTimerAt=(r,T)=>{const x=effectiveTransfer(r);return x!=null&&T>=x?Math.max(0,r.timers.afterTransfer-(T-x)):0;};
 // 0x180363FCC(w, complete). Before/at the finish tick the magazine is in state 1..3
 // (events apply before that tick's decrement): the reload is cancelled, with the
 // transfer done at the cancel when `complete`. After the finish tick the magazine
 // is in state 4..6 (still busy) and 0x180368274 resets it to state 0.
 // The earliest cancel wins; transfer fields are settled in finalize() below.
 const cancel=(r,key,reason,complete=false)=>{
  if(cmp(key,[r.finishTick,1e9])>0){if(!r.reset||cmp(key,r.reset.key)<0)r.reset={key:[...key],tick:key[0],reason};return;}
  if(r.cancel&&cmp(r.cancel.key,key)<=0)return;
  r.cancel={key:[...key],tick:key[0],reason,complete};
 };
 // Remaining +0x240 transfer timer when an event applies at tick T (0x180366354:
 // states 1..3 only; -1 after the transfer or for enter state 2).
 const transferRemaining=(r,T)=>r.transferTick!=null&&r.transferApplied&&T<=r.transferTick?r.transferTick-T+1:-1;
 for(const {e,key} of events){
  const unit=e.participants?.[0]?.datum,track=unit&&trackAt(unit,key);
  if(!track){if(!INTERRUPT_EVENTS[e.name])rejected.push({key,reason:'no-live-unit-track'});continue;}
  const row=rowAt(track.inventory||[],key);
  if(INTERRUPT_EVENTS[e.name]){
   // Throw/melee apply (0x180089DD4 / 0x18008AFDC) run 0x180092504(w,_,0) on the weapon in
   // each hand (+0x262, +0x263); weapon_fire (0x1800910D0) runs 0x180092504(w,_,1) on the
   // fired weapon only. Busy -> 0x180363FCC(w, 0 <= +0x240 <= ticks(0.1 s)).
   const info=INTERRUPT_EVENTS[e.name],gate=interruptGate(e.name,e,simulation);
   const fireSlot=e.name==='weapon_fire'?e.payload.weaponSlotPlusOne-1:null;
   if(gate.skip){interrupts.push({key:[...key],event:e.name,trackId:track.id,skipped:gate.skip,source:'native-derived'});continue;}
   for(const hand of ['primary','secondary']){
    const slot=row?.[hand];
    if(fireSlot!=null){
     // 0x180091197: payload slot must be in this hand; 0x18009120F: definition must match.
     if(slot!==fireSlot)continue;
     const fw=row?.weapons?.[slot];if(!fw||fw.tagIndex!==e.payload.weaponDefinition.tagIndex)continue;
     fires.push({trackId:track.id,hand,slot,tagIndex:fw.tagIndex,tick:key[0],key:[...key]});
    }
    const prev=active.get(`${track.id}:${hand}`);if(!prev)continue;
    const w=slot!=null&&slot>=0?row.weapons?.[slot]:null;
    if(slot!==prev.slot||w?.tagIndex!==prev.weaponTagIndex)continue;// not that weapon any more
    // 0x1800925AC: flag 1 clears the busy window when 0 < +0x180 <= ticks(0.1 s) (value before this tick's update).
    if(info.clearsBusyTimer){const b=busyTimerAt(prev,key[0]-1);if(b>0&&b<=completeWindow&&!prev.busyCleared)prev.busyCleared={key:[...key],tick:key[0],event:e.name,timer:b};}
    if(prev.cancel&&cmp(prev.cancel.key,key)<=0||prev.reset&&cmp(prev.reset.key,key)<=0)continue;
    const remaining=transferRemaining(prev,key[0]),complete=remaining>=0&&remaining<=completeWindow;
    const entry={key:[...key],event:e.name,trackId:track.id,hand,record:prev.key,remainingTransferTicks:remaining,complete,afterFinish:key[0]>prev.finishTick};
    if(gate.resolved){cancel(prev,key,`${e.name} apply ${info.apply} -> 0x180092504 -> 0x180363FCC(w,${complete?1:0})${gate.rule?' ['+gate.rule+']':''}`,complete);entry.source='native-derived';}
    else{if(!prev.interruptUnresolved||cmp(key,prev.interruptUnresolved.key)<0)prev.interruptUnresolved={key:[...key],tick:key[0],event:e.name,unresolved:gate.unresolved};entry.source='unresolved';}
    interrupts.push(entry);
   }
   continue;
  }
  for(const hand of ['primary','secondary']){
   if(!(hand==='primary'?e.payload.field01:e.payload.field02))continue;
   const id=`${track.id}:${hand}`,prev=active.get(id);
   if(e.payload.field00){if(prev)cancel(prev,key,'weapon_reload field00 (0x180363FCC flag 0)');continue;}
   const slot=row?.[hand];const inv=slot!=null&&slot>=0?inventoryFor(row,slot):null;
   if(!inv){rejected.push({key,trackId:track.id,hand,reason:'no-weapon-in-hand (film inventory)'});continue;}
   const w=assets?.weapons?.[inv.weapon.tagIndex],mag=w?.magazines?.[0];
   if(!w||!mag){rejected.push({key,trackId:track.id,hand,tagIndex:inv.weapon.tagIndex,reason:w?'weapon-has-no-magazine (0x180365EE4 index check)':'weapon-definition-missing'});continue;}
   // Magazine state from the previous accepted record of the same hand/weapon.
   const tick=key[0];let state=0,chamberGate=false;
   const multi=w.weaponTypeValue===1;
   const same=prev&&prev.weaponTagIndex===inv.weapon.tagIndex&&!(prev.cancel&&cmp(prev.cancel.key,key)<=0)&&!(prev.reset&&cmp(prev.reset.key,key)<=0);
   // Authority continuation (0x18035F040 inside the weapon update at the finish
   // tick: state 3 is set after that tick's decrement). Theater re-apply order
   // is unresolved, so these records stay source 'unresolved'.
   const continuation=multi&&same&&(prev.state===2||prev.state===3)&&tick===prev.finishTick;
   if(same&&!continuation){
    if(tick<prev.finishTick)state=prev.state;
    else if(tick===prev.finishTick)state=prev.state;// applied before that tick's update
    else if(tick===prev.finishTick+1)state=multi?4:5;
    else if(!multi&&tick<=prev.chamberCandidate.idleTick){state=6;chamberGate=true;}
    else if(multi){state=5;chamberGate=true;}
    else state=0;
   }
   const busyChecked=hand==='primary'||(w.magazines.length>1);// apply checks magazine 1 for the secondary weapon
   const busy=continuation||busyChecked&&state>=1&&state<=6;
   if(!busy)state=0;// 0x180368274 reset
   let newState;
   if(continuation){state=4;newState=3;}
   else if(multi){if(state===3||state===4)newState=3;else newState=2;}else newState=1;
   const allowed=state===0||state===5||(state===4&&newState===3);
   const loaded=continuation&&prev.transferApplied&&prev.roundsLoadedAfter!=null?prev.roundsLoadedAfter:inv.weapon.loaded,unresolved=[CHAMBER_GATE,'unit-action-acceptance 0x1803B0594 (0x18038D5DC, unit+0x173 bit0)',MELEE_GATE];
   const unlimitedSource=infiniteVariant==='off'?'variant-off; player traits 0x1800E3C84 unresolved':'unresolved';
   if(!unlimitedSource.startsWith('variant-off'))unresolved.push('unlimited-ammo 0x18036AD48');
   let reason=null;
   if(!allowed)reason=`magazine-state-${state} refuses start (0x180365EE4)`;
   else if(loaded>=mag.roundsLoadedMaximum)reason='rounds-loaded-at-maximum (0x180365EE4)';
   else if(inv.inventory<=0&&infiniteVariant==='off')reason='no-inventory (0x180362F7C)';
   if(reason){rejected.push({key,trackId:track.id,hand,tagIndex:inv.weapon.tagIndex,reason,state});continue;}
   const dual=row.primary!=null&&row.primary>=0&&row.secondary!=null&&row.secondary>=0;
   const labelIndex=newState===1?(loaded===0?7:8):newState===2?9:(loaded===0?10:11);
   const representation=track.appearance?.[0]?.model===1?1:0;
   const res=resolveReloadAnimation(assets,inv.weapon.tagIndex,{representation,dual,label:NATIVE_LABELS[labelIndex]});
   const timers=magazineTimers(res.animation,newState,tps);
   const D=timers.total,K=timers.transfer,lag=continuation?1:0;// continuation: first decrement next tick
   const finishTick=tick+lag+Math.max(D,1)-1;
   const transferTick=K<0?null:tick+lag+Math.max(Math.min(K,D),1)-1;
   const inventoryUsed=Math.min(mag.roundsReloaded,inv.inventory);
   const after=transferTick==null?null:Math.min(mag.roundsLoadedMaximum,((mag.flags&1)?0:loaded)+inventoryUsed);
   const chamberTicks=framesToTicks(mag.chamberTime*ANIM_FPS,tps);
   const rec={
    key:[...key],tick,trackId:track.id,unitObjectId:unit,hand,slot:row[hand],weaponTagIndex:inv.weapon.tagIndex,weaponOrdinal:inv.weapon.ordinal??null,magazine:0,
    weaponType:w.weaponTypeValue,priorState:state,state:newState,busyAtApply:busy,label:NATIVE_LABELS[labelIndex],labelIndex,representation,dual,
    animation:res.animation?{graphTagIndex:res.graphTag,index:res.animation.index,name:res.animation.name,frameCount:res.animation.frameCount,lookup:res.lookup}:null,animationReason:res.reason??null,
    timers:{...timers,chamber:chamberTicks},finishTick,transferTick,transferApplied:transferTick!=null,
    roundsLoadedBefore:loaded,roundsLoadedAfter:after,inventoryBefore:inv.inventory,inventoryConsumed:inventoryUsed,
    chamberCandidate:{state6Tick:finishTick+1,idleTick:finishTick+1+Math.max(chamberTicks,1),gate:'0x180364D4C unresolved'},
    sources:{start:'native-derived',roundsLoadedBefore:'film-replicated',inventoryBefore:'film-replicated',timers:'native-derived',roundsLoadedAfter:transferTick==null?'unresolved':'native-derived',inventoryAfter:'unresolved (weapon+0x15C bit1)',postFinish:'unresolved'},
    source:'native-derived',unresolved
   };
   if(e.local){rec.local={...e.local};rec.sources.start=LOCAL_START_PROVENANCE;rec.unresolved.push(LOCAL_START_UNRESOLVED);}
   if(continuation){rec.continuationOf=[...prev.key];rec.sources.roundsLoadedBefore=prev.transferApplied?'native-derived':'film-replicated';}
   if(chamberGate){rec.unresolved.push('prior magazine state depends on chamber gate 0x180364D4C');rec.source='unresolved';rec.sources.start='unresolved';}
   // Stage 2/3 finish (0x18035F3BC..0x18035F44F): state 4, then the weapon re-requests action
   // 0x3D/0x3F itself (0x18035F040 with state==4 skips the authority test 0x18001E3B4/0x1800ED1CC)
   // when inventory > 0 or unlimited, loaded < max, magazine flags bit 0 clear, and neither
   // weapon +0x172 bit 1 nor bit 2 reports 0x18036590C true; the unit must accept the action
   // (0x180379C08). Inventory/loaded/flags are film/tag data; +0x172 and the unit action state are not.
   if(multi){rec.unresolved.push('multi-stage continuation 0x18035F040: weapon +0x172 bits 1/2 (0x18036590C) and unit action acceptance 0x180379C08 not in films');rec.source='unresolved';rec.sources.start='unresolved';}
   if(!res.animation){rec.source='unresolved';rec.unresolved.push('reload animation: '+res.reason);}
   records.push(rec);active.set(id,rec);
  }
 }
 const mag0=r=>assets.weapons[r.weaponTagIndex].magazines[0];
 // Film-replicated interruptions: weapon in hand changed or track ended before finish.
 for(const r of records){
  const t=tracks.find(x=>x.id===r.trackId);
  for(const row of t.inventory||[]){
   if(row.key[0]<r.tick||cmp(row.key,r.key)<=0)continue;if(row.key[0]>r.finishTick)break;
   const w=row[r.hand]!=null&&row[r.hand]>=0?row.weapons?.[row[r.hand]]:null;
   if(row[r.hand]!==r.slot||w?.tagIndex!==r.weaponTagIndex){cancel(r,row.key,'weapon in hand changed (film-replicated; switch 0x1803B1A4C -> 0x180363FCC flag 0)');break;}
  }
  if(t.end&&t.end[0]<=r.finishTick)cancel(r,t.end,'unit lifetime ended (film)');
  // finalize: the earliest cancel decides the transfer.
  r.plannedTransferTick=r.transferTick;
  if(r.cancel&&r.transferTick!=null&&r.cancel.tick<=r.transferTick){
   if(r.cancel.complete){r.transferTick=r.cancel.tick;r.sources.roundsLoadedAfter='native-derived (completed at interrupt, 0x180363FCC flag 1 -> 0x18036606C)';}
   else{r.transferApplied=false;r.sources.roundsLoadedAfter='native-derived (cancelled before transfer)';}
  }
  if(r.reset)r.sources.postFinish='native-derived (busy reset to state 0 at '+r.reset.key.join(':')+')';
  // Live rounds loaded (+0x23A) around the transfer. Film inventory rows are the unit slot-state
  // apply (0x1800877A4 -> 0x18035D27C -> 0x1803633BC), applied in the entity phase before that
  // tick's objects_update; they overwrite the live value unless the hold +0x17B is running.
  const inv=t.inventory||[],slotRows=[];
  let lo=0,hi=inv.length;while(lo<hi){const m=(lo+hi)>>1;if(cmp(inv[m].key,r.key)<=0)lo=m+1;else hi=m;}
  r.roundsWindowEnd=r.finishTick+holdTicks+1;// last tick this record reports live rounds for
  for(let i=Math.max(0,lo-1);i<inv.length;i++){
   const row=inv[i];if(row.key[0]>r.roundsWindowEnd)break;
   const w=row.weapons?.[r.slot];if(!w||w.tagIndex!==r.weaponTagIndex){r.roundsWindowEnd=Math.max(r.tick,row.key[0]-1);break;}// weapon in the slot replaced
   slotRows.push(row);
  }
  r.filmRows=slotRows.map(row=>({key:row.key,loaded:row.weapons[r.slot].loaded,inventory:inventoryFor(row,r.slot).inventory}));
  const fireHolds=fires.filter(f=>f.trackId===r.trackId&&f.slot===r.slot&&f.tagIndex===r.weaponTagIndex&&f.tick>r.tick-holdTicks&&f.tick<=r.finishTick+holdTicks).map(f=>({from:f.tick,until:f.tick+holdTicks}));
  r.fireHolds=holdTicks?fireHolds:[];
  if(r.transferApplied&&r.transferTick!=null){
   const T=r.transferTick;
   // Transfer 0x18036606C reads the live +0x23A and the inventory at T (rows with clock <= T).
   const base=rowAt(r.filmRows,[T,Infinity]);
   const baseHeld=r.fireHolds.some(h=>h.from<=T&&T<h.until);
   if(base&&!baseHeld){
    r.roundsLoadedAtTransfer=base.loaded;r.inventoryAtTransfer=base.inventory;
    const used=Math.min(mag0(r).roundsReloaded,base.inventory);
    r.roundsLoadedAfter=Math.min(mag0(r).roundsLoadedMaximum,((mag0(r).flags&1)?0:base.loaded)+used);r.inventoryConsumed=used;
    r.sources.roundsLoadedAfter=r.sources.roundsLoadedAfter==='native-derived'?'native-derived (live rounds at transfer from film row '+base.key.join(':')+')':r.sources.roundsLoadedAfter;
   }else{r.sources.roundsLoadedAfter='unresolved ('+(baseHeld?'fire hold 0x180366858 -> 0x180363350 covers the transfer; per-shot consumption not exported':'no film row before the transfer')+')';r.transferRoundsUnresolved=true;}
   r.holdUntil=T+holdTicks;r.sources.hold=holdSource+' (0x180363350: '+holdTicks+' ticks)';
  }
 }
 const byTrack=new Map();for(const r of records){const k=`${r.trackId}:${r.hand}`;if(!byTrack.has(k))byTrack.set(k,[]);byTrack.get(k).push(r);}
 // Accepted magazine 0 state after objects_update of `tick` (C1 record shape).
 // stateAt(trackId, hand, tick, out?) writes into `out` when given (no allocation
 // apart from the first call); records are found by binary search.
 function recordAt(trackId,hand,tick){
  const list=byTrack.get(trackId+':'+hand);if(!list)return null;
  let lo=0,hi=list.length;while(lo<hi){const m=(lo+hi)>>1;if(list[m].tick<=tick)lo=m+1;else hi=m;}
  return list[lo-1]||null;
 }
 function stateAt(trackId,hand,tick,out){
  const o=out||{value:{}},v=o.value||(o.value={});
  o.tick=tick;o.trackId=trackId;o.hand=hand;o.field='weapon.magazine0';
  const r=recordAt(trackId,hand,tick);
  // Preserve the start's evidence when the consumer samples the timer state.
  // A recorder refill anchors a start; it does not trace the missing control queue.
  o.startSource=r?.sources.start??'unresolved';o.startUnresolved=r?.local?LOCAL_START_UNRESOLVED:null;
  if(!r){o.objectId=null;o.weaponTagIndex=null;v.weaponBusyTimer=null;v.state=null;v.totalTimer=null;v.transferTimer=null;v.roundsLoaded=null;v.transferred=null;v.record=null;o.source='unresolved';o.roundsLoadedSource='unresolved';o.reason='no accepted reload record';return o;}
  const cancelled=!!r.cancel&&r.cancel.tick<=tick,reset=!!r.reset&&r.reset.tick<=tick;
  const transferred=r.transferApplied&&r.transferTick!=null&&tick>=r.transferTick;
  const lag=r.continuationOf?1:0;
  let state,total=null,transfer=null,src=r.source,reason=null;
  if(cancelled){state=0;reason='cancelled '+r.cancel.reason;}
  else if(tick<r.finishTick){state=r.state;total=r.timers.total-(tick-r.tick+1-lag);transfer=r.transferTick==null?-1:(transferred?-1:r.transferTick-tick);}
  else if(tick===r.finishTick){state=r.state===1?5:4;total=0;transfer=-1;}
  else if(reset){state=0;reason='reset '+r.reset.reason;}
  else {state=null;src='unresolved';reason=CHAMBER_GATE;}
  if(r.interruptUnresolved&&r.interruptUnresolved.tick<=tick&&!(cancelled&&r.cancel.tick<r.interruptUnresolved.tick)){src='unresolved';reason=r.interruptUnresolved.event+': '+r.interruptUnresolved.unresolved;}
  o.objectId=r.unitObjectId;o.weaponTagIndex=r.weaponTagIndex;
  v.state=state;v.totalTimer=total;v.transferTimer=transfer;v.record=r.key;
  const rl=roundsLoadedAt(r,tick,transferred);v.roundsLoaded=rl.value;o.roundsLoadedSource=rl.source;
  v.transferred=transferred;
  // Weapon +0x180 after the transfer: 0x18036606C sets max(+0x180, +0x244); the weapon update
  // decrements it (0x18035FF5F) and 0x180364A30 reports the weapon busy while it is > 0.
  // weapon_fire apply 0x1800910D0 -> 0x180092504(w,_,1) clears it at 0x1800925AC when <= 0.1 s.
  v.weaponBusyTimer=transferred?(r.busyCleared&&tick>=r.busyCleared.tick?0:Math.max(0,r.timers.afterTransfer-(tick-r.transferTick))):null;
  o.source=src;o.reason=reason;
  return o;
 }
 // Live +0x23A after objects_update of `tick` (see PREDICTION_HOLD_SECONDS): the latest hold
 // start (transfer: native value; fire 0x180366858: per-shot consumption not exported) covers
 // [start, start+hold); after it the shadow copy 0x18036329C and later film rows apply.
 function roundsLoadedAt(r,tick,transferred){
  if(tick>r.roundsWindowEnd)return {value:null,source:'unresolved'};// outside this record's slot-row window
  const film=rowAt(r.filmRows,[tick,Infinity]);
  let last=null;
  if(transferred&&r.transferTick<=tick)last={tick:r.transferTick,kind:'transfer'};
  for(const h of r.fireHolds)if(h.from<=tick&&(!last||h.from>=last.tick))last={tick:h.from,kind:'fire'};
  const filmValue=()=>film?{value:film.loaded,source:'film-replicated'}:{value:r.roundsLoadedBefore,source:'film-replicated'};
  const startValue=()=>last.kind==='fire'?{value:null,source:'unresolved'}:r.transferRoundsUnresolved?{value:null,source:'unresolved'}:{value:r.roundsLoadedAfter,source:'native-derived'};
  if(!last)return filmValue();
  if(holdTicks>0)return tick<last.tick+holdTicks?startValue():filmValue();
  return film&&film.key[0]>last.tick?filmValue():startValue();
 }
 const digest=()=>{let h=2166136261;for(const r of records){for(const v of [r.tick,r.transferTick??-1,r.finishTick,r.transferApplied?1:0,r.roundsLoadedAfter??-1,r.cancel?.tick??-1,r.reset?.tick??-1,r.interruptUnresolved?.tick??-1,r.busyCleared?.tick??-1,r.holdUntil??-1,r.fireHolds.length,r.roundsWindowEnd]){h^=v&0xffff;h=Math.imul(h,16777619)>>>0;}}return h.toString(16);};
 return {schema:'halo3-native-weapon-magazine-state/v1',filmHash:replay?.film?.sha256??null,ticksPerSecond:tps,simulation,holdTicks,holdSource,localRequests,records,rejected,interrupts,stateAt,recordAt,
  // C4: state is a pure function of film + assets; checkpoints carry only the digest.
  checkpoint:tick=>({tick,digest:digest()}),restore:cp=>{if(cp.digest!==digest())throw new Error('magazine checkpoint digest mismatch');return true;}};
}
