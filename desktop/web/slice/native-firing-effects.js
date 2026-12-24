// Native weapon firing-effect selection (muzzle flash / smoke / casings live inside the
// authored barrel firing effect), halo3.dll MCC retail.
//
// weapon_fire (queue type 14) apply 0x910D0 -> gate 0x365094 -> 0x366858(weapon, barrel):
//  * barrel tag = weap+0x440[barrel] (stride 0x134); firing effects block at barrel+0x128
//    (entry 0xC4: shot count lower/upper @0/@2, firing @+0x10, misfire @+0x20, empty @+0x30,
//    secondary firing @+0x40 datums).
//  * entry: barrel state +0x1BC (uses left) > 0 keeps entry +0x1BA; otherwise the next entry
//    is chosen randomly (barrel flag bit 1 RandomFiringEffects, game RNG at TLS+0x550:
//    x = x*0x19660D+0x3C6EF35F, (x>>16) % count) or sequentially, skipping entries in the
//    used mask +0x1B8 until all are used; uses = lower + ((upper-lower)*(rng>>16)>>16).
//  * action: 0 firing, 1 misfire (heat RNG test against weap+0x398), 2 empty (not loaded),
//    3 secondary firing when barrel state +0x1B6 != 0 and the entry has one.
//  * creation: 'effe' -> 0x14D1C8 on object 0x364D98(weapon) (the weapon, or its parent per
//    0x344D2C), unless 0x1550BC continues the previous handle (+0x1E0); 'snd!' -> sound.
//    Barrel flag bit 12 (StaggerFireAcrossMultipleMarkers) uses 0x14D31C with marker index
//    = barrel state +0x1DE. Scale A = barrel state +0x1C0, scale B = heat ratio.
// Selection is fully proven for single-entry barrels; every stateful/RNG input is named.
const RANDOM_FIRING_EFFECTS=1<<1,STAGGER_MARKERS=1<<12;
const ref=r=>r?.effect??r??null;
// Accepts impact-dispatch.json `weapons` (tag-direct, preferred) or the packaged
// native-shot-effects weapons table; both normalise to firingRoutes + raw flags.
function weaponIndex(source){
 const m=new Map();
 if(Array.isArray(source?.weapons)){for(const w of source.weapons)m.set(w.weaponTagIndex,{path:w.path,weaponTagIndex:w.weaponTagIndex,barrels:w.barrels.map(b=>({flags:{__enums:{Halo3:b.flags}},
  firingRoutes:b.firingEffects.map(f=>({shotCount:{Lower:f.shotCount[0],Upper:f.shotCount[1]},primary:f.firing,misfire:f.misfire,empty:f.empty,secondary:f.secondary}))}))});return m;}
 for(const [path,w]of Object.entries(source?.weapons||{}))m.set(w.weaponTagIndex,{path,...w});return m;
}
function firingEffectCreations(event,weapons){
 const p=event?.payload;if(event?.type!==14||!p)return {status:'ignored',records:[],unresolved:[]};
 const weapon=weapons.get(p.weaponDefinition?.tagIndex),barrel=weapon?.barrels?.[p.barrel];
 if(!barrel)return {status:'rejected',reason:'barrel-not-in-shot-assets',records:[],unresolved:[]};
 const entries=barrel.firingRoutes||[],flags=barrel.flags?.__enums?.Halo3;
 if(!entries.length)return {status:'native',records:[],unresolved:[]};
 const unresolved=['fire-gate-0x365094','attach-object-0x344D2C','effect-continuation-0x1550BC','scale-inputs-barrel-state','misfire-heat-test-weap+0x398'];
 if(!Number.isInteger(flags))unresolved.push('barrel-flags');
 let entry=entries[0];
 if(entries.length>1){unresolved.push((flags&RANDOM_FIRING_EFFECTS)?'random-entry-rng-TLS+0x550':'sequential-entry-barrel-state');entry=null;}
 else if(entry.shotCount?.Lower!==entry.shotCount?.Upper)unresolved.push('uses-count-rng');// same entry either way
 if(ref(entry?.secondary))unresolved.push('secondary-burst-counter');
 const records=[];
 if(entry){const tag=ref(entry.primary);
  if(tag)records.push({id:`fire:${event.sourceBit}:${event.clock}:${event.order}`,key:[event.clock,event.order],sourceBit:event.sourceBit,update:event.update,eventType:14,slot:'firing',
   effectTag:tag,weaponTagIndex:weapon.weaponTagIndex,weaponPath:weapon.path,barrel:p.barrel,weaponSlot:p.weaponSlotPlusOne-1,sourceObjectId:event.participants?.[0]?.datum??null,
   attach:{object:'weapon-or-parent-0x364D98',markerIndex:(flags&STAGGER_MARKERS)?'barrel-state+0x1DE':null},alternatives:{misfire:ref(entry.misfire),empty:ref(entry.empty),secondary:ref(entry.secondary)},
   rngKey:`${event.clock}:${event.order}:${event.sourceBit}:fire`});}
 return {status:'approximate',records,unresolved};
}
export function firingEffectTimeline(events,shotAssets,recorderShots=null){
 const weapons=weaponIndex(shotAssets),records=[],rejected=[],unresolved=new Map();
 const input=[...(events||[])],identity=e=>JSON.stringify([e.clock,e.participants?.[0]?.datum,e.payload?.weaponDefinition?.tagIndex,e.payload?.barrel,e.payload?.weaponSlotPlusOne]);
 const recorded=new Set(input.filter(e=>e.type===14).map(identity));
 // The recording player's commands produce accepted fire attempts without an
 // event14 echo. Feed those same shots to the authored effect route, retaining
 // reconstructed provenance and leaving the decoded event array untouched.
 for(const shot of recorderShots||[]){
  if(!shot.recorderFire||shot.empty||!Number.isInteger(shot.weaponSlot)||shot.weaponSlot<0||shot.weaponSlot>3)continue;
  const event={type:14,clock:shot.clock,order:shot.order,update:shot.update,sourceBit:shot.sourceBit,participants:[{datum:shot.datum}],
   payload:{weaponDefinition:{tagIndex:shot.weaponTagIndex},barrel:shot.barrel??0,weaponSlotPlusOne:shot.weaponSlot+1}};
  if(recorded.has(identity(event)))continue;
  recorded.add(identity(event));event.recorderShot=shot;input.push(event);
 }
 for(const e of input){if(e.type!==14)continue;const r=firingEffectCreations(e,weapons);
  if(r.status==='rejected')rejected.push({sourceBit:e.sourceBit,reason:r.reason});
  if(e.recorderShot)for(const record of r.records){
   const shot=e.recorderShot,id='recorder-fire:'+JSON.stringify([shot.lifetime,shot.clock,shot.order,shot.weaponSlot,shot.weaponTagIndex,shot.barrel??0]);
   Object.assign(record,{id,rngKey:id,source:'recorder-fire-simulation',recorderFire:true,lead:1,approximate:true});
   // Staggered markers: the simulated barrel state +0x1DE after this fire (recorder-fire-simulation.js newBarrel).
   if(record.attach.markerIndex!==null&&Number.isInteger(shot.markerCounter))record.markerCounter=shot.markerCounter;
   if(shot.vehicleDatum)record.vehicleDatum=shot.vehicleDatum;
  }
  for(const u of r.unresolved)unresolved.set(u,(unresolved.get(u)||0)+1);records.push(...r.records);}
 records.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 return {records,rejected,unresolved:Object.fromEntries(unresolved)};
}
