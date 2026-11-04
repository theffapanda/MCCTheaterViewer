// Accepted simulation state for ordinary playback (contracts C1, C2, C4).
// Composes the packet A producers behind one accessor:
//  * objects_update order 0x18034067C (native-object-update-order.js), from the
//    accessor lifetimes plus object definition flags (weapon-state.json objectFlags);
//  * weapon_reload requests, event 15 apply 0x180091694 (native-weapon-reload-requests.js),
//    film-replicated REQUESTS only;
//  * magazine 0 reload state 0x180365EE4 / 0x18036A394 / 0x18035F174 with interrupts
//    0x180092504 -> 0x180363FCC (native-weapon-magazine-state.js), needing weapon-state.json.
// Every value is a pure function of (film, map cache data, tick), so a checkpoint is a
// digest-checked snapshot and restore() rebuilds the same state at any tick: uninterrupted
// playback and seek-to-same-tick are identical by construction (test-A-accepted-state.cjs).
// Missing inputs are reported as source 'unresolved' with a reason, never guessed.
// Per-frame cost: updateOrderAt() is a binary search plus a bounded memo of frozen results;
// magazineAt() is a binary search writing into a caller-supplied `out` object.
import {createNativeObjectUpdateOrder} from './native-object-update-order.js';
import {nativeWeaponReloadRequests} from './native-weapon-reload-requests.js';
import {createNativeWeaponMagazineState} from './native-weapon-magazine-state.js';

export const ACCEPTED_STATE_SCHEMA='halo3-native-accepted-weapon-state/v1';
const COVERED_KINDS='weapons,equipment,projectiles,scenery-not-in-lifetimes';
const HANDS=Object.freeze(['primary','secondary']);
const objectIndex=objectId=>typeof objectId==='string'?parseInt(objectId.slice(-4),16):null;
function fnv(h,v){h^=v&0xffff;h=Math.imul(h,16777619)>>>0;h^=(v>>>16)&0xffff;return Math.imul(h,16777619)>>>0;}
function digestOf(value){const s=JSON.stringify(value);let h=2166136261;for(let i=0;i<s.length;i++)h=fnv(h,s.charCodeAt(i));return h.toString(16).padStart(8,'0');}

// weapon-state.json identity: schema + map hash must match the film's map.
export function validWeaponStateAssets(assets,replay){
 return !!assets&&assets.schema==='mcc-weapon-state-assets/v1'&&assets.sourceMapHash===replay?.map?.sha256;
}

export function createNativeAcceptedState(replay,{accessors=null,weaponState=null,lifetimes=null,checkpointInterval=null}={}){
 const filmHash=replay?.film?.sha256??null,mapHash=replay?.map?.sha256??null;
 const tps=replay?.rate?.value??60;
 const interval=checkpointInterval??accessors?.checkpointInterval??600;
 const weaponAssets=validWeaponStateAssets(weaponState,replay)?weaponState:null;
 const weaponAssetsReason=weaponAssets?null:weaponState?'weapon-state.json identity mismatch':'weapon-state.json unavailable (extractor packaging pending)';

 // ---- objects_update order (C2 nativeOrder) ------------------------------
 const lifetimeList=lifetimes??accessors?.lifetimes?.()??null;
 const objectFlagsByTag=new Map();
 for(const [tag,flags] of Object.entries(weaponAssets?.objectFlags??{}))if(Number.isFinite(flags))objectFlagsByTag.set(+tag,flags);
 const order=lifetimeList?createNativeObjectUpdateOrder(lifetimeList,{objectFlagsByTag,coveredKinds:COVERED_KINDS}):null;
 const orderReason=lifetimeList?null:'object lifetimes unavailable (native-film-accessors lifetimes() not exposed)';
 const unresolvedOrder=Object.freeze({validFrom:null,validUntil:null,earlyMovers:Object.freeze([]),others:Object.freeze([]),field:'objects.updateOrder',source:'unresolved',reason:orderReason});
 function updateOrderAt(tick,order_=Infinity){return order?order.orderAt(tick,order_):unresolvedOrder;}

 // ---- requests and magazine state (C1) -----------------------------------
 const requests=nativeWeaponReloadRequests(replay);
 const magazine=weaponAssets?createNativeWeaponMagazineState(replay,weaponAssets):null;
 function magazineAt(trackId,hand,tick,out){
  if(magazine)return magazine.stateAt(trackId,hand,tick,out);
  const o=out||{value:{}},v=o.value||(o.value={});
  o.tick=tick;o.trackId=trackId;o.hand=hand;o.field='weapon.magazine0';o.objectId=null;o.weaponTagIndex=null;
  v.state=null;v.totalTimer=null;v.transferTimer=null;v.roundsLoaded=null;v.transferred=null;v.record=null;v.weaponBusyTimer=null;
  o.source='unresolved';o.roundsLoadedSource='unresolved';o.startSource='unresolved';o.startUnresolved=null;o.reason=weaponAssetsReason;return o;
 }
 // Reload record (start/transfer/finish/cancel) active for a hand at a tick, or null.
 function reloadRecordAt(trackId,hand,tick){return magazine?.recordAt(trackId,hand,tick)??null;}

 // ---- C1 per-tick records ------------------------------------------------
 let rows=null;
 function records(){
  if(rows)return rows;
  const out=[];
  const push=(tick,ord,r,field,value,source,extra)=>out.push(Object.freeze({tick,order:ord,objectIndex:objectIndex(r.unitObjectId),objectId:r.unitObjectId,trackId:r.trackId,hand:r.hand,weaponTagIndex:r.weaponTagIndex,field,value,source,...extra}));
  for(const q of requests.records)out.push(Object.freeze({tick:q.key[0],order:q.key[1],objectIndex:objectIndex(q.unitObjectId),objectId:q.unitObjectId,field:'unit.weaponReloadRequest',value:{cancel:q.field00,primary:q.primary,secondary:q.secondary},source:'film-replicated'}));
  for(const r of magazine?.records??[]){
   push(r.tick,r.key[1],r,'weapon.magazine0.state',r.state,r.sources.start,{label:r.label});
   if(r.transferApplied&&r.transferTick!=null)push(r.transferTick,Infinity,r,'weapon.magazine0.roundsLoaded',r.roundsLoadedAfter,'native-derived',{inventoryConsumed:r.inventoryConsumed});
   if(r.cancel)push(r.cancel.tick,r.cancel.key[1],r,'weapon.magazine0.state',0,r.source,{reason:r.cancel.reason});
   else push(r.finishTick,Infinity,r,'weapon.magazine0.state',r.state===1?5:4,r.source);
   if(!r.cancel&&r.reset)push(r.reset.tick,r.reset.key[1],r,'weapon.magazine0.state',0,r.source,{reason:r.reset.reason});
   else if(!r.cancel)push(r.finishTick+1,-Infinity,r,'weapon.magazine0.state',null,'unresolved',{reason:'chamber gate 0x180364D4C'});
  }
  out.sort((a,b)=>a.tick-b.tick||a.order-b.order);
  rows=Object.freeze(out);return rows;
 }

 // ---- Checkpoints (C4) ----------------------------------------------------
 // Snapshot = accepted magazine state of every live unit track and the update-order
 // segment at `tick`. Pure function of inputs, so restore(checkpoint, tick) verifies the
 // checkpoint against a rebuild and returns the snapshot at `tick`.
 const tracks=replay?.tracks??[];
 const liveAt=(t,tick)=>t.start[0]<=tick&&(!t.end||tick<t.end[0]);
 function snapshot(tick){
  const magazines=[];
  for(const t of tracks)if(liveAt(t,tick))for(const hand of HANDS){
   const m=magazineAt(t.id,hand,tick);if(!m.value.record&&m.source==='unresolved'&&magazine)continue;
   magazines.push({trackId:t.id,hand,state:m.value.state,totalTimer:m.value.totalTimer,transferTimer:m.value.transferTimer,roundsLoaded:m.value.roundsLoaded,record:m.value.record,source:m.source});
  }
  const o=updateOrderAt(tick);
  const state={schema:'halo3-native-accepted-checkpoint/v1',filmHash,tick,magazineDigest:magazine?magazine.checkpoint(tick).digest:null,magazines,
   updateOrder:{validFrom:o.validFrom,earlyMovers:o.earlyMovers,others:o.others,source:o.source}};
  return {...state,digest:digestOf(state)};
 }
 function checkpointTickFor(tick){return Math.floor(tick/interval)*interval;}
 function restore(checkpoint,tick){
  if(checkpoint?.schema!=='halo3-native-accepted-checkpoint/v1'||checkpoint.filmHash!==filmHash||checkpoint.tick>tick)throw Error('Accepted-state checkpoint at or before target tick from this film required');
  if(snapshot(checkpoint.tick).digest!==checkpoint.digest)throw Error('Accepted-state checkpoint digest mismatch');
  return snapshot(tick);
 }

 const coverage={
  updateOrder:order?{segments:order.segments,objectFlagTags:objectFlagsByTag.size,source:'native-derived (approximate: header flags, objects outside lifetimes)'}:{source:'unresolved',reason:orderReason},
  reloadRequests:{records:requests.records.length,rejected:requests.rejected.length,source:'film-replicated'},
  magazine:magazine?{records:magazine.records.length,nativeDerived:magazine.records.filter(r=>r.source==='native-derived').length,rejected:magazine.rejected.length,interrupts:magazine.interrupts.length,recorderRecords:magazine.records.filter(r=>r.local).length,localUnmatched:magazine.localRequests?.unmatched?.length??0}:{source:'unresolved',reason:weaponAssetsReason}
 };
 return Object.freeze({schema:ACCEPTED_STATE_SCHEMA,filmHash,mapHash,ticksPerSecond:tps,checkpointInterval:interval,coverage,
  updateOrderAt,magazineAt,reloadRecordAt,reloadRequests:requests.records,records,
  // Magazine producer (records + stateAt) for slice/recorder-fire-simulation.js transfers/gates.
  magazineState:magazine,
  checkpoint:snapshot,checkpointTickFor,restore});
}
