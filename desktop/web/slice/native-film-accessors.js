// Accepted-state accessors (contracts C1, C2, C4). Read-only views
// over the decoded replay; nothing here simulates. Every value carries a
// source: 'film-replicated' (applied exactly as the native apply path writes
// it), 'native-derived' (computed by a cited native routine), 'unresolved'
// (native consumer known, producer not recovered), or 'approximate'
// (deterministic stand-in allowed by C2, never native).
//
// Tick: film clock (replay key [clock, order]). MCC Halo 3 simulates at
// 60 ticks/s: replay.rate.value, and the recorded game timer drops one second
// per 60 clocks (.local-smoke/fidelity-compare/captures/icebox-tick-alignment.md).
// Order within a tick: the film's queue apply order (record boundary, then
// each queue item in wire order) as produced by build-playback. That is the
// native queue *apply* order; the object-iterator update order that follows
// the queues is not recorded and stays unresolved.

import {nativeDeviceInitialValues,createDevicePresentationMotion} from './native-device-motion.js';
const NATIVE_DLL_SHA256='b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63';
const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
function lastAtOrBefore(rows,key,get=r=>r.key){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(before(get(rows[m]),key))lo=m+1;else hi=m;}return lo-1;}
function firstAtTick(rows,tick,get=r=>r.key){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(get(rows[m])[0]<tick)lo=m+1;else hi=m;}return lo;}

// halo3.dll 0x1800A35F8 (RVA 0xa35f8): dequantize_real(q,min,max,bits,exact_midpoint).
// Same arithmetic as the worker's playback/halo3-quantization.js scalar().
export function nativeDequantizeReal(q,lo,hi,bits,exactMidpoint=false){
 let limit=2**bits-1;if(exactMidpoint)limit-=limit%2;
 if(q===0)return lo;if(q>=limit)return hi;
 return Math.fround(Math.fround(Math.fround((limit-q)*lo)+Math.fround(q*hi))/limit);
}
const DEVICE_FIELDS={14:'position',15:'positionGroupPosition',16:'power',17:'powerGroupPower'};

// C2 fallback only: FNV-1a over (tick, objectId, callsite). Never native.
function fallbackHash(tick,objectId,callsite){
 let h=0x811c9dc5;const s=`${tick}|${objectId??''}|${callsite}`;
 for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,0x01000193)>>>0;}
 return h>>>0;
}
function stableDigest(value){
 const s=JSON.stringify(value);let h1=0x811c9dc5,h2=0x01000193;
 for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);h1=Math.imul(h1^c,0x01000193)>>>0;h2=Math.imul(h2^c,0x5bd1e995)>>>0;}
 return h1.toString(16).padStart(8,'0')+h2.toString(16).padStart(8,'0');
}

import {hingedObjects} from './native-hinged-objects.js';
export function createNativeFilmAccessors(replay,{checkpointInterval=600,deviceAssets=null}={}){
 if(replay?.schema!=='halo3-diagnostic-playback/v1')throw Error('Decoded replay required');
 const inputs=replay.nativeFilmInputs;
 if(inputs?.schema!=='halo3-native-film-inputs/v1'||inputs.mapHash!==replay.map.sha256)throw Error('Matching native film inputs required');
 if(!Number.isInteger(checkpointInterval)||checkpointInterval<=0)throw Error('Positive integer checkpoint interval required');
 const tickRate=replay.rate?.value;
 if(tickRate!==60)throw Error('Accessors are traced for the 60 Hz MCC film clock only');
 const filmHash=replay.film.sha256,mapHash=replay.map.sha256;
 const devicesData=replay.nativeDevices?.schema==='halo3-native-devices/v1'?replay.nativeDevices:null;

 // ---- Object identity and lifetimes (C2) --------------------------------
 // objectId = 8-hex native datum (salt<<16 | index), the same string as
 // replay.vehicles.vehicles[].datum. lifetimeId separates index reuse.
 const lifetimes=[];
 const unitLife=new Map();
 for(const r of inputs.records){
  if(r.kind==='unit-create'){const l={objectId:r.datum,lifetimeId:r.unitLifetime,kind:'unit',trackId:r.trackId,unitTagIndex:r.unitTagIndex??null,start:r.key,end:null,source:'film-replicated'};unitLife.set(r.unitLifetime,l);lifetimes.push(l);}
  else if(r.kind==='unit-delete'){const l=unitLife.get(r.unitLifetime);if(l)l.end=r.key;}
 }
 for(const v of replay.vehicles?.vehicles??[])lifetimes.push({objectId:v.datum,lifetimeId:v.id,kind:'vehicle',tagIndex:v.tagIndex,start:v.creation?.key??v.start,end:v.end,source:'film-replicated'});
 for(const d of devicesData?.devices??[])lifetimes.push({objectId:d.datum,lifetimeId:d.id,kind:'device',tagIndex:d.tagIndex,start:d.start,end:d.end,source:'film-replicated'});
 for(const o of [...replay.environment?.objects??[],...replay.environment?.wreckage??[]])lifetimes.push({objectId:o.datum,lifetimeId:o.id,kind:'environment-'+o.entityType,tagIndex:o.tagIndex,start:o.start,end:o.end,source:'film-replicated'});
 lifetimes.sort((a,b)=>a.start[0]-b.start[0]||a.start[1]-b.start[1]);
 const live=(l,key)=>before(l.start,key)&&!(l.end&&before(l.end,key));
 function liveObjects(tick,order=Infinity){const key=[tick,order];return lifetimes.filter(l=>live(l,key)).map(l=>({...l}));}
 function lifetimeOf(objectId,tick,order=Infinity){const key=[tick,order];return lifetimes.find(l=>l.objectId===objectId&&live(l,key))??null;}

 // ---- Per-tick native order (C2) ----------------------------------------
 const ordered=[];
 for(const r of inputs.records)ordered.push({key:r.key,kind:r.kind,objectId:r.datum??null,lifetimeId:r.unitLifetime??null,queue:r.queue,item:r.item,sourceBit:r.sourceBit,source:'film-replicated'});
 for(const d of devicesData?.devices??[])for(const s of d.states)ordered.push({key:s.key,kind:s.create?'device-create-state':'device-update-state',objectId:d.datum,lifetimeId:d.id,source:'film-replicated'});
 ordered.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 function nativeOrder(tick){
  const out=[];for(let i=firstAtTick(ordered,tick);i<ordered.length&&ordered[i].key[0]===tick;i++)out.push(ordered[i]);
  return {tick,status:'unverified',scope:'queue-apply-order',objectUpdateOrder:'unresolved',records:out};
 }

 // ---- Command ownership (C1) ---------------------------------------------
 // unit-command-context = replicated unit state31 (877A4: state+127 -> unit+20C),
 // unit-controller-input = unit control field0 (player datum low bits).
 const ownership=new Map();
 for(const r of inputs.records)if(r.kind==='unit-command-context'||r.kind==='unit-controller-input'){
  if(!ownership.has(r.unitLifetime))ownership.set(r.unitLifetime,[]);ownership.get(r.unitLifetime).push(r);
 }
 function commandOwnership(lifetimeId,tick,order=Infinity){
  const rows=ownership.get(lifetimeId)??[],key=[tick,order];let ctx=null,slot=null;
  for(const r of rows){if(!before(r.key,key))break;if(r.kind==='unit-command-context')ctx={value:r.commandContextId,key:r.key};else slot={value:r.playerSlot,key:r.key};}
  return {lifetimeId,commandContextId:ctx?{...ctx,source:'film-replicated'}:{value:null,source:'unresolved'},controllerSlot:slot?{...slot,source:'film-replicated'}:{value:null,source:'unresolved'}};
 }

 // ---- Weapon replicated state (magazine inputs, not accepted state) ------
 const weaponRows=inputs.records.filter(r=>r.kind==='weapon-replicated-state');
 function weaponReplicatedState(weaponLifetime,tick,order=Infinity){
  const key=[tick,order],state={};let last=null;
  for(const r of weaponRows){if(r.key[0]>tick)break;if(r.weaponLifetime!==weaponLifetime||!before(r.key,key))continue;Object.assign(state,r.state);last=r.key;}
  return {weaponLifetime,state,key:last,source:last?'film-replicated':'unresolved'};
 }

 // ---- Devices: entity 22 state14..17 (C1; not the outer machine records) -
 // Apply helper 0x1800929D8 runs bits in order 14,15,16,17 (create: force=1):
 //  bit14 -> device+0x170 = v, +0x174 = 0; if position group: group[+4] = v.
 //  bit15 -> group set 0x180394078: clamp; if group[+4]==v return (no-op);
 //           else group[+4]=v and members are only dirtied/woken (0x8000,
 //           0x180340C58) -> member position then comes from the untraced
 //           machine update: 'unresolved'.
 //           create only: 0x180394208 -> 0x1803942BC snaps every member of
 //           the group, including this device: +0x170 = v, +0x174 = 0
 //           -> 'native-derived'.
 //  bit16 -> device+0x164 = v, +0x168 = 0; if power group: group[+4] = v.
 //  bit17 -> 0x180394078 on the power group (members get 0x1803948FC,
 //           untraced -> 'unresolved' unless no-op); create only:
 //           0x180393FFC sets +0x164 = v -> 'native-derived'.
 // Membership comes only from bit15/bit17 presence (build-state 0x1800926AC
 // sends them only when the group index != NONE). A creation snap of other
 // members of a shared group is not visible per device; group ids are not
 // replicated, so that cross-device effect stays unresolved.
 const devices=new Map((devicesData?.devices??[]).map(d=>[d.id,d]));
 // Optional cache-map device assets (extractor DeviceAssets.cs, devices.json,
 // schema mcc-device-assets/v1). scenarioPlacement indexes the scenario block
 // of the definition's group (mach->machines, ctrl->controls, term->terminals);
 // a placement whose palette tag differs from the film's tag is rejected.
 if(deviceAssets&&(deviceAssets.schema!=='mcc-device-assets/v1'||deviceAssets.sourceMapHash!==mapHash&&deviceAssets.sourceMapHash!=='probe'))throw Error('Matching device assets required');
 const BLOCK={mach:'machines',ctrl:'controls',term:'terminals'};
 function placementOf(d){
  if(!deviceAssets)return {status:'unresolved',reason:'no device assets'};
  const def=deviceAssets.definitions?.[String(d.tagIndex)];if(!def)return {status:'unresolved',reason:'definition absent from devices.json'};
  const block=BLOCK[def.group],entry=block?deviceAssets[block]?.[d.creation.scenarioPlacement]:null;
  if(!entry)return {status:'unresolved',reason:'no scenario placement',block};
  if(entry.tagIndex!==d.tagIndex)return {status:'mismatch',block,entry};
  const group=i=>i>=0?deviceAssets.deviceGroups?.[i]??null:null;
  return {status:'matched',block,entry,definition:def,positionGroup:group(entry.positionGroup),powerGroup:group(entry.powerGroup)};
 }
 const resolvedDevices=new Map(),deviceMotion=new Map();
 function resolveDevice(d){
  let r=resolvedDevices.get(d.id);if(r)return r;
  const rows=[];let pos=null,power=null,groupPos=null,groupPower=null;
  // A scenario device group starts at its cache initial value; a device with
  // no scenario group gets a private owned group (tag_test devices.cpp assert
  // "(device_group_get(...)->owner_index!=NONE)==(scenario_device->position_group_index==NONE)")
  // initialized by placement flags (3945BA..460F). Shared groups may have
  // changed before a late creation; do not relabel map defaults as live state.
  const pl=placementOf(d);
  if(pl.status==='matched'){
   const initial=nativeDeviceInitialValues(pl.entry,deviceAssets);
   if(pl.entry.positionGroup===-1&&initial?.position!==null&&initial?.position!==undefined){pos={value:initial.position,key:d.start,source:'native-derived',rule:'0x1803945E9..4651 private placement initial position'};groupPos={...pos};}
   if(pl.entry.powerGroup===-1&&initial?.power!==null&&initial?.power!==undefined){power={value:initial.power,key:d.start,source:'native-derived',rule:'0x1803945BA..463C private placement initial power'};groupPower={...power};}
   // Creation can omit all four fields. Keep the native initial state until
   // the first transmitted update; a same-key creation row takes precedence.
   rows.push({key:d.start,position:pos,positionGroupPosition:groupPos,power,powerGroupPower:groupPower});
  }
  const q=(v)=>nativeDequantizeReal(v,0,1,14,false);
  for(const s of d.states){
   const raw=s.raw,reason=[];
   if(raw[14]!==undefined){pos={value:q(raw[14]),quantized:raw[14],key:s.key,source:'film-replicated',rule:'0x1800929D8 bit14'};if(groupPos)groupPos={...groupPos,value:pos.value,key:s.key,rule:'0x1800929D8 bit14 group write'};}
   if(raw[15]!==undefined){const v=q(raw[15]);
    const same=groupPos&&groupPos.value===v;
    groupPos={value:v,quantized:raw[15],key:s.key,source:'film-replicated'};
    if(s.create)pos={value:v,quantized:raw[15],key:s.key,source:'native-derived',rule:'create 0x180394208 -> 0x1803942BC member snap'};
    else if(!same)pos={value:null,key:s.key,source:'unresolved',reason:'position-group change 0x180394078; members move by untraced machine update'};
   }
   if(raw[16]!==undefined){power={value:q(raw[16]),quantized:raw[16],key:s.key,source:'film-replicated',rule:'0x1800929D8 bit16'};if(groupPower)groupPower={...groupPower,value:power.value,key:s.key};}
   if(raw[17]!==undefined){const v=q(raw[17]);
    const same=groupPower&&groupPower.value===v;
    groupPower={value:v,quantized:raw[17],key:s.key,source:'film-replicated'};
    if(s.create)power={value:v,quantized:raw[17],key:s.key,source:'native-derived',rule:'create 0x180393FFC'};
    else if(!same)power={value:null,key:s.key,source:'unresolved',reason:'power-group change 0x180394078 -> 0x1803948FC (untraced)'};
   }
   rows.push({key:s.key,position:pos,positionGroupPosition:groupPos,power,powerGroupPower:groupPower});
  }
  r=rows;resolvedDevices.set(d.id,r);return r;
 }
 const none={value:null,key:null,source:'unresolved'};
 function deviceState(lifetimeId,tick,order=Infinity){
  if(typeof lifetimeId==='string'&&lifetimeId.startsWith('hinged:')){const o=hinged().get(lifetimeId);return o?hingedState(o,tick,order):null;}
  const d=devices.get(lifetimeId);if(!d)return null;
  const key=[tick,order];if(!live({start:d.start,end:d.end},key))return {lifetimeId,objectId:d.datum,live:false};
  const rows=resolveDevice(d),i=lastAtOrBefore(rows,key),row=rows[i]??{};
  let presentationPosition=null;
  if(row.position?.source==='unresolved'&&order===Infinity){
   const pl=placementOf(d);if(pl.status==='matched'){
    let motion=deviceMotion.get(d.id);if(!motion){motion=createDevicePresentationMotion(d,pl.entry,pl.definition,tickRate,deviceAssets);deviceMotion.set(d.id,motion);}
    presentationPosition=motion.sample(tick);
   }
  }
  return {lifetimeId,objectId:d.datum,tagIndex:d.tagIndex,scenarioPlacement:d.creation.scenarioPlacement,variantIndex:d.creation.variantIndex,live:true,
   position:row.position??none,positionGroupPosition:row.positionGroupPosition??none,power:row.power??none,powerGroupPower:row.powerGroupPower??none,presentationPosition};
 }
 // Datum -> placement identity a renderer needs to find the machine object.
 // scenarioPlacement is creation.scenarioPlacement (13 bits minus one, base
 // creation 0x562e4); which scenario block it indexes (machines vs controls
 // vs terminals) follows the object type of tagIndex and is not traced here.
 // Hinged map objects (slice/native-hinged-objects.js) ride the device channel: one entry per hinged placement, live for
 // the whole film, whose state says whether a recorded damage response has freed its hinges and how many ticks ago.
 let hingedRows=null;
 function hinged(){return hingedRows??=new Map((deviceAssets?hingedObjects(replay,deviceAssets):[]).map(o=>[o.id,o]));}
 function hingedState(o,tick,order){
  // The game the tick is in (a film with a restart has several; each has its own release and swing).
  let game=null;for(const g of o.games||[])if(tick>=g.start&&tick<g.end){game=g;break;}
  const r=game?game.release:o.release,swing=game?game.swing:o.swing,released=!!r&&(tick>r.tick||tick===r.tick&&order>=r.order);
  return {lifetimeId:o.id,objectId:r?.datum??null,tagIndex:o.placement.tagIndex,scenarioPlacement:o.placement.index,variantIndex:-1,live:true,
   hinged:{released,section:r?.section??null,response:r?.response??null,frame:released?Math.min(swing.frames.length-1,tick-r.tick):0,frames:swing?.frames.length??0,releaseTick:r?.tick??null},
   position:none,positionGroupPosition:none,power:none,powerGroupPower:none,presentationPosition:null};
 }
 const hingedPlacements=()=>[...hinged().values()].map(o=>({lifetimeId:o.id,objectId:o.release?.datum??null,tagIndex:o.placement.tagIndex,scenarioPlacement:o.placement.index,variantIndex:-1,start:[0,0],end:null,
  source:o.release?'film-event':'scenario',placement:{status:'matched',block:o.placement.kind,tag:o.placement.tag}}));
 function devicePlacements(){return [...devices.values()].map(deviceRow).concat(hingedPlacements());}
 function deviceRow(d){return [d].map(d=>{const pl=placementOf(d);return {lifetimeId:d.id,objectId:d.datum,salt:d.salt,index:d.index,tagIndex:d.tagIndex,scenarioPlacement:d.creation.scenarioPlacement,variantIndex:d.creation.variantIndex,start:d.start,end:d.end,source:'film-replicated',
  placement:pl.status==='matched'?{status:'matched',block:pl.block,tag:pl.entry.tag,position:pl.entry.position,rotationRadians:pl.entry.rotationRadians,scale:pl.entry.scale,variant:pl.entry.variant,positionGroup:pl.entry.positionGroup,powerGroup:pl.entry.powerGroup,
   groupOwnership:pl.entry.positionGroup<0?'private-owned-group':'scenario-group',definition:{group:pl.definition.group,animationGraph:pl.definition.animationGraph,machine:pl.definition.machine,control:pl.definition.control,
   positionTransitionTime:pl.definition.positionTransitionTime,positionAccelerationTime:pl.definition.positionAccelerationTime,powerTransitionTime:pl.definition.powerTransitionTime,powerAccelerationTime:pl.definition.powerAccelerationTime}}:{status:pl.status,reason:pl.reason??null,block:pl.block??null}};})[0];}
 function sampleDevices(tick,order=Infinity){return [...devices.keys(),...hinged().keys()].map(id=>deviceState(id,tick,order)).filter(s=>s?.live);}

 // ---- Events consumers may need (film-replicated payloads, raw) ----------
 const eventsOfType=type=>(replay.events??[]).filter(e=>e.type===type).map(e=>({key:[e.clock,e.order],update:e.update,name:e.name,payload:e.payload,participants:e.participants,sourceBit:e.sourceBit,source:'film-replicated'}));
 let breakable=null,wakes=null;
 const breakableSurfaceEvents=()=>breakable??=eventsOfType(2); // decode 0x85310, apply 0x85384
 const scriptWakeEvents=()=>wakes??=eventsOfType(12);         // decode 0x94abc, apply 0x94b14 (apply semantics unwired)

 // ---- RNG (C2) -----------------------------------------------------------
 const updates=inputs.updates;
 const rng={
  // Film-recorded per-update simulation random word (decode r.random). Its
  // relation to individual native call sites is not traced.
  seedAt(tick){const i=lastAtOrBefore(updates,[tick,Infinity]);const u=updates[i];return u&&u.key[0]===tick?{tick,value:u.simulationRandom,update:u.update,source:'film-replicated'}:{tick,value:null,source:'unresolved'};},
  draw(tick,callsite,objectId=null){
   if(typeof callsite!=='string'||!callsite)throw Error('Named native call site required');
   return {tick,callsite,objectId,value:fallbackHash(tick,objectId,callsite),source:'approximate',reason:'native RNG consumption per call site is not recovered (C2 fallback hash)'};
  }
 };

 // ---- Native executor state (actions, tasks, magazines, graphs) ---------
 // native-film-connection.js exists but no runtime/phase adapter or
 // definitions bundle exists, so nothing here is accepted native state.
 function executorState(){return {status:'unwired',source:'unresolved',reason:'connectNativeFilmMechanics has no runtime phase handlers or native definitions bundle (see packet A report)'};}

 // ---- Accepted-state records (C1 shape requested by packet F) -----------
 let records=null;
 function acceptedState(){
  if(records)return records;
  const rows=[];
  for(const d of devicesData?.devices??[])for(const s of d.states)for(const [bit,q] of Object.entries(s.raw))
   rows.push({tick:s.key[0],order:s.key[1],objectId:d.datum,lifetimeId:d.id,field:'device.'+DEVICE_FIELDS[bit],value:nativeDequantizeReal(q,0,1,14,false),source:'film-replicated'});
  for(const [lifetimeId,list] of ownership)for(const r of list)
   rows.push({tick:r.key[0],order:r.key[1],objectId:r.datum,lifetimeId,field:r.kind==='unit-command-context'?'unit.commandContextId':'unit.controllerSlot',value:r.kind==='unit-command-context'?r.commandContextId:r.playerSlot,source:'film-replicated'});
  // Film-replicated object state as decoded by the worker. Velocity is the
  // unit/vehicle linear-velocity group (base mask bit 4, vector() with
  // 10-bit log magnitude in [0.03,350], RVA 0x110818), in the replicated
  // units; not differentiated positions. Inherited entries copied across
  // ownership splits are skipped so each sample appears once.
  for(const t of replay.tracks??[]){
   for(const m of t.motion??[])if(!m.inherited&&m.velocity)rows.push({tick:m.key[0],order:m.key[1],objectId:t.datum,lifetimeId:t.lifetime,field:'object.linearVelocity',value:m.velocity,sourceBit:m.sourceBit,source:'film-replicated'});
   for(const v of t.vitality??[]){if(v.inherited)continue;for(const [name,pool] of Object.entries(v))if(name!=='key'&&pool&&typeof pool==='object'&&'value' in pool)
    rows.push({tick:v.key[0],order:v.key[1],objectId:t.datum,lifetimeId:t.lifetime,field:'unit.vitality.'+name,value:pool.value,raw:pool.raw,flags:pool.flags,sourceBit:pool.sourceBit,source:'film-replicated'});}
  }
  for(const v of replay.vehicles?.vehicles??[])for(const s of v.states){
   if(s.linearVelocity)rows.push({tick:s.key[0],order:s.key[1],objectId:v.datum,lifetimeId:v.id,field:'object.linearVelocity',value:s.linearVelocity,sourceBit:s.sourceBit,source:'film-replicated'});
   if(s.vitality)for(const [name,pool] of Object.entries(s.vitality))if(pool&&typeof pool==='object'&&'value' in pool)rows.push({tick:s.key[0],order:s.key[1],objectId:v.datum,lifetimeId:v.id,field:'vehicle.vitality.'+name,value:pool.value,raw:pool.raw,sourceBit:pool.sourceBit,source:'film-replicated'});
  }
  // Duplicate (objectId, key, field) rows from split tracks are removed.
  const seenRow=new Set(),unique=rows.filter(r=>{const k=`${r.objectId}|${r.tick}|${r.order}|${r.field}`;if(seenRow.has(k))return false;seenRow.add(k);return true;});
  unique.sort((a,b)=>a.tick-b.tick||a.order-b.order);
  records={schema:'halo3-accepted-state/v1',filmHash,mapHash,nativeDllSha256:NATIVE_DLL_SHA256,tickRate,records:unique,
   unresolvedFields:['vehicle objectFunction:* (vehicle_engine power/rpm/gear not recovered)','unit action acceptance','task/magazine/graph state','device position after position-group updates']};
  return records;
 }

 // ---- Checkpoints (C4) ---------------------------------------------------
 // Every value above is a pure function of (replay, tick, order), so a
 // checkpoint is the full accepted-state snapshot at a tick plus a digest;
 // restore() returns the same snapshot, so uninterrupted playback and any
 // seek produce identical state by construction (asserted in test-A-*).
 function snapshot(tick){
  const objects=liveObjects(tick).map(l=>({objectId:l.objectId,lifetimeId:l.lifetimeId,kind:l.kind}));
  const units=objects.filter(o=>o.kind==='unit').map(o=>commandOwnership(o.lifetimeId,tick));
  const state={schema:'halo3-native-checkpoint/v1',filmHash,tick,objects,units,devices:sampleDevices(tick),rngSeed:rng.seedAt(tick)};
  return {...state,digest:stableDigest(state)};
 }
 function checkpointTickFor(tick){return Math.floor(tick/checkpointInterval)*checkpointInterval;}
 function restore(checkpoint,tick){
  if(checkpoint?.schema!=='halo3-native-checkpoint/v1'||checkpoint.filmHash!==filmHash||checkpoint.tick>tick)throw Error('Checkpoint at or before target tick from this film required');
  const verify=snapshot(checkpoint.tick);if(verify.digest!==checkpoint.digest)throw Error('Checkpoint digest mismatch');
  return snapshot(tick);
 }

 return {schema:'halo3-native-film-accessors/v1',filmHash,mapHash,nativeDllSha256:NATIVE_DLL_SHA256,tickRate,checkpointInterval,
  firstTick:replay.firstClock,lastTick:replay.lastClock,
  liveObjects,lifetimeOf,lifetimes:()=>lifetimes.map(l=>({...l})),nativeOrder,commandOwnership,weaponReplicatedState,deviceState,sampleDevices,devicePlacements,
  breakableSurfaceEvents,scriptWakeEvents,rng,executorState,acceptedState,
  checkpoint:snapshot,checkpointTickFor,restore};
}
