(function(root){'use strict';
const le=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
const last=(rows,key)=>{let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(le(rows[m].key,key))lo=m+1;else hi=m;}return rows[lo-1]??null;};
// Engine vtable slot 0x168: 202a4c for engines 1-6,8,9,12,13; juggernaut (7)
// 1a5ccc and infection (10) 1acc74 read replicated mode state. The rules live
// in game-mode-state.js (HaloGameModeState.hostile).
const gameModeState=()=>root.HaloGameModeState??(typeof require==='function'?require('./game-mode-state.js'):null);
async function load(mapSha256,read=async file=>{const r=await fetch(file);if(!r.ok)throw Error('Interaction asset unavailable '+file);return new Uint8Array(await r.arrayBuffer());}){
 const index=JSON.parse(new TextDecoder().decode(await read('animated/interactions/index.json'))),entry=index.maps?.[mapSha256];if(!entry)return null;
 if(index.schema!=='halo3-interaction-assets-index/v1'||entry.file!==mapSha256+'.json')throw Error('Invalid interaction asset index');
 const bytes=await read('animated/interactions/'+entry.file),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(v=>v.toString(16).padStart(2,'0')).join('');if(hash!==entry.sha256)throw Error('Interaction asset hash mismatch');
 const assets=JSON.parse(new TextDecoder().decode(bytes));if(assets.schema!=='halo3-playback-interactions/v1'||assets.mapSha256!==mapSha256)throw Error('Interaction map identity mismatch');return assets;
}
// sample runs every frame: index the map's definitions once per asset lists, not per call.
const lookups=new WeakMap();
function definitions(assets){
 const sources=[assets.items,assets.vehicles,assets.models];let known=lookups.get(assets);
 if(!known||sources.some((list,i)=>list!==known.sources[i]||list.length!==known.lengths[i])){
  known={sources,lengths:sources.map(list=>list.length),items:new Map(assets.items.map(d=>[d.id,d])),defs:new Map(assets.vehicles.map(d=>[d.id,d])),models:new Map(assets.models.map(m=>[m.id,m]))};
  lookups.set(assets,known);
 }
 return known;
}
function sample({assets,replay,track,position,aim,inventory,ammoModes,groundWeapons=[],vehicles,clock,order=Infinity,alive=true}){
 const result={schema:'halo3-visible-interaction-prompts/v1',mapSha256:assets?.mapSha256,clock,order,candidates:[],source:'reconstructed-playback-selection',nativeVerified:false,inputLayout:'viewer-keyboard',unsupported:[]};
 if(!assets||assets.mapSha256!==replay.map.sha256||!track||!position||!alive)return result;
 const key=[clock,order],{items,defs,models}=definitions(assets),P=root.HaloVehiclePlayback;
 const message=(d,field)=>d?.data?.[field];
 const add=(kind,d,field,text,location,radius,details={})=>{
  if(!text?.text||!text.id)return;const delta=location?.map((x,i)=>x-position[i]),distance=delta?Math.hypot(...delta):0,alignment=delta&&distance&&aim?delta.reduce((sum,x,i)=>sum+x*aim[i],0)/distance:1;
  if(location&&(distance>radius||alignment<-.15))return;
  result.candidates.push({kind,objectDatum:details.datum??null,tagIndex:d?.id??null,field,stringId:text.id,stringKey:text.key,text:text.text,position:location??null,distance,radius,alignment,sourceMapSha256:assets.mapSha256,...details});
 };
 const equipped=Object.values(inventory?.weapons||{}).filter(w=>w?.tagIndex!=null),full=equipped.length>=2,primary=inventory?.weapons?.[inventory?.primary],primaryDef=items.get(primary?.tagIndex);
 const held=last((replay.equipment?.units||[]).find(u=>u.datum===track.datum&&le(u.start,key)&&(!u.end||!le(u.end,key)))?.states||[],key);
 for(const object of groundWeapons){if(object.editorMarker||typeof object.datum!=='string')continue;const d=items.get(object.tagIndex);if(!d||equipped.some(w=>w.tagIndex===object.tagIndex))continue;
  const dual=/CanBeDualWielded/.test(d.data.WeaponFlags||'')&&/CanBeDualWielded/.test(primaryDef?.data.WeaponFlags||''),fields=[full?'SwapMessage':'PickupMessage',...(dual?[full?'SwapOrDualWieldMessage':'PickupOrDualWieldMessage']:[])];
  for(const field of fields)add('weapon',d,field,message(d,field),object.position,Math.max(.65,(d.data.BoundingRadius||0)+.5),{datum:object.datum,generation:parseInt(object.datum.slice(0,4),16),selectionRule:'reconstructed-reach-facing-and-authored-dual-flags'});
 }
 for(const object of replay.equipment?.objects||[]){
  if(!le(object.start,key)||object.end&&le(object.end,key))continue;
  if((replay.equipment.units||[]).some(u=>le(u.start,key)&&(!u.end||!le(u.end,key))&&last(u.states||[],key)?.heldDatum===object.datum))continue;
  const d=items.get(object.tagIndex);if(!d||d.group!=='eqip')continue;
  const row=(object.positions||[]).filter(p=>le(p,key)).at(-1),p=row&&!row[7]?row.slice(3,6):object.variantPlacement?.position;
  if(!p)continue;const field=held?.heldDatum?'SwapMessage':'PickupMessage';
  add('equipment',d,field,message(d,field)?.text?message(d,field):message(d,'PickupMessage'),p,Math.max(.65,(d.data.BoundingRadius||0)+.5),{datum:object.datum,generation:parseInt(object.datum.slice(0,4),16)});
 }
 const occupants=new Map();for(const t of replay.vehicles?.transitions||[])if(t.kind==='unit-parent-state'&&le(t.key,key))occupants.set(t.unitDatum,t);
 const live=new Map(replay.tracks.filter(t=>le(t.start,key)&&(!t.end||!le(t.end,key))).map(t=>[t.datum,t]));for(const [datum,t]of occupants)if(!live.has(datum)||!vehicles?.instances.some(v=>v.datum===t.vehicleDatum))occupants.delete(datum);
 const modes=gameModeState(),modeData=modes?.forReplay(replay)??null;
 // Juggernaut rule needs the juggernaut player's game team: its live unit track.
 const teamOfPlayer=slot=>[...live.values()].find(t=>t.slot===slot)?.team??null;
 const enemyOccupant=(occupant,vehicle,seat)=>{
  const other=live.get(occupant.unitDatum);
  // Unit creation 87779 copies wire +0x54 to runtime game-team +0x174.
  if(!Number.isInteger(track.team)||!Number.isInteger(other?.team)){
   result.unsupported.push({datum:vehicle.datum,seat,unitDatum:occupant.unitDatum,reason:'boarding-game-team-unavailable'});return false;
  }
  if(!modes){result.unsupported.push({datum:vehicle.datum,seat,reason:'game-mode-state-module-unavailable'});return false;}
  const h=modes.hostile(replay,modeData,track.team,other.team,{clock,order,teamOfPlayer});
  if(h.hostile===null){result.unsupported.push({datum:vehicle.datum,seat,unitDatum:occupant.unitDatum,reason:h.reason,engineType:replay.gameVariant?.engineType??null});return false;}
  return h.hostile;
 };
 const own=occupants.get(track.datum);
 for(const v of vehicles?.instances||[]){
  const d=defs.get(v.tagIndex),model=models.get(d?.model?.id);if(!d||!model)continue;
  if(own?.vehicleDatum===v.datum){const seat=d.seats[own.seat];if(seat){if(/BoardingSeat/.test(seat.Flags||'')){add('boarding-melee',d,'BoardingMeleeString',seat.BoardingMeleeString,null,0,{datum:v.datum,seat:own.seat});add('boarding-grenade',d,'BoardingGrenadeString',seat.BoardingGrenadeString,null,0,{datum:v.datum,seat:own.seat});}add('seat-detach',d,'SeatedDetachString',seat.SeatedDetachString,null,0,{datum:v.datum,seat:own.seat});}continue;}
  if(own?.vehicleDatum)continue;
  const occupied=[...occupants.values()].filter(t=>t.vehicleDatum===v.datum),radius=Math.max(...d.seats.map(s=>s.EntryRadius||0),d.boundingRadius||0);
  if(v.orientation.up[2]<.25&&d.flip?.text){add('vehicle-flip',d,'FlipOverMessageNew',d.flip,v.position,radius,{datum:v.datum});continue;}
  for(const [seatIndex,seat]of d.seats.entries()){
   if(occupied.some(t=>t.seat===seatIndex)||/InvalidForPlayer/.test(seat.Flags||''))continue;
   // Native 353774 reads BoardingSeat at UnitSeat+0x42 and requires that
   // referenced seat's occupant. Bit 14's any-passenger test applies only
   // when the boarding seat has no specific target (BoardingSeat == -1).
   const boarding=/BoardingSeat/.test(seat.Flags||'');
   if(boarding&&seat.BoardingSeat>=0&&!occupied.some(t=>t.seat===seat.BoardingSeat&&enemyOccupant(t,v,seatIndex)))continue;
   if(boarding&&seat.BoardingSeat===-1&&/BoardingNeedAnyPassenger/.test(seat.Flags||'')&&!occupied.some(t=>t.seat>=0&&t.seat<d.seats.length&&enemyOccupant(t,v,seatIndex)))continue;
   const marker=model.render.markers.find(g=>g.Name.key===seat.EntryMarkerName?.key)?.Markers?.[0];if(!marker)continue;
   const node=P.nodePose(model,marker.NodeIndex);if(!node)continue;const world=P.compose(v,P.compose(node,{position:marker.Translation,orientation:P.basis(marker.Rotation),scale:1}));
   add(boarding?'vehicle-board':'vehicle-enter',d,'EnterSeatString',seat.EnterSeatString,world.position,seat.EntryRadius,{datum:v.datum,seat:seatIndex,entryMarker:seat.EntryMarkerName.key,selectionRule:'authored-entry-marker-radius-and-boarding-occupant-game-team'});
  }
 }
 const ammoMode=w=>ammoModes?.[w?.tagIndex]||'magazine';
 const infiniteReserve=['reserve','bottomless'].includes(replay.gameVariant?.baseInfiniteAmmo);
 const exhausted=w=>{
  if(!w||ammoMode(w)==='none')return false;
  if(ammoMode(w)==='battery'&&Number.isFinite(w.batteryPercent))return w.batteryPercent<=0;
  // An empty magazine can still be reloaded. Require recorded zero reserve,
  // too: missing reserve data must not become an out-of-ammo warning.
  return w.loaded===0&&w.reserve===0&&!(ammoMode(w)==='magazine'&&infiniteReserve);
 };
 const available=w=>{
  const mode=ammoMode(w);
  if(mode==='none')return true;
  if(mode==='battery'&&Number.isFinite(w.batteryPercent))return w.batteryPercent>0;
  return w.loaded>0||w.reserve>0||mode==='magazine'&&infiniteReserve;
 };
 if(exhausted(primary)){
  const other=equipped.find(w=>w!==primary&&available(w)),otherDef=items.get(other?.tagIndex);
  if(otherDef)add('weapon-switch',otherDef,'SwitchToMessage',message(otherDef,'SwitchToMessage'),null,0);
  else if(primaryDef?.data.AllWeaponsEmptyMessage?.text)add('weapons-empty',primaryDef,'AllWeaponsEmptyMessage',primaryDef.data.AllWeaponsEmptyMessage,null,0);
 }
 if(primary?.loaded===0&&ammoMode(primary)==='magazine'&&(primary.reserve>0||infiniteReserve))add('weapon-reload',primaryDef,'training_reload',assets.strings?.training_reload,null,0);
 // Final LOS selection uses the presented scene's camera and map geometry.
 result.candidates.sort((a,b)=>(a.position?0:1)-(b.position?0:1)||a.distance-b.distance||b.alignment-a.alignment||a.stringId-b.stringId);return result;
}
// Viewer keyboard labels use extracted game-font characters. The film does not
// carry the game's active keyboard/controller substitution table.
function resolveText(text,bindings={}){const labels={0xe45e:'E',0xe45d:'E',0xe445:'R',0xe446:'Q',0xe447:'F',0xe449:'G',0xe45f:'F',0xe456:'G',0xe466:'R'};return [...text].map(c=>bindings[c.codePointAt(0)]??labels[c.codePointAt(0)]??c).join('');}
const api={load,sample,resolveText};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.HaloInteractions=api;
})(globalThis);
