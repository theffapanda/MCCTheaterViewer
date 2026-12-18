// Film vehicle lifetimes and sparse recorded state. Tags describe possibilities,
// while queue order determines which object exists and what was actually sent.
(function(root){'use strict';
const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
function latest(rows,key){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(before(rows[m].key,key))lo=m+1;else hi=m;}return rows[lo-1]??null;}
function create(manifest,source,placements=null){
 if(source?.schema!=='native-vehicle-weapon-sources/v2'||source.sha256!==manifest?.map?.sha256)throw Error('Matching authored vehicle source required');
 if(placements&&(placements.schema!=='native-vehicle-scenario-placements/v1'||placements.mapSha256!==source.sha256))throw Error('Matching vehicle scenario placements required');
 const tags=new Map(source.tags.filter(t=>t.group==='vehi').map(t=>[t.id,t]));
 const allTags=new Map(source.tags.map(t=>[t.id,t]));
 const active=new Map(),vehicles=[],transitions=[],units=new Map(),weaponHits=[],unresolvedWeaponHits=[];
 const damageRoutes=new Map();
 for(const vehicle of tags.values())for(const mount of vehicle.data.Weapons||[]){
  const weapon=allTags.get(mount.Weapon?.id);for(const [barrelIndex,barrel]of (weapon?.data.Barrels||[]).entries()){
   const projectile=allTags.get(barrel.Projectile?.id);for(const field of ['ImpactDamage','DetonationDamage']){
    const damage=projectile?.data[field];if(!damage)continue;
    const route={definitionId:vehicle.id,weaponTagId:weapon.id,weaponPath:weapon.name,barrel:barrelIndex,projectileTagId:projectile.id,damageTagId:damage.id,damageField:field};
    if(!damageRoutes.has(damage.id))damageRoutes.set(damage.id,[]);damageRoutes.get(damage.id).push(route);
   }
  }
 }
 function consume(c,r,key){
  if(c.entity?.type===15){
   const datum=c.entity.datum;if(c.type===2)units.set(datum,{slot:c.playerSlot??-1});
   const unit=units.get(datum);if(unit){if(c.playerSlot!==undefined)unit.slot=c.playerSlot;const parent=(c.objectState??c.variantState)?.unitParent;if(parent)unit.parent=parent;if(c.type===4||c.deleted)units.delete(datum);}
  }
  if(c.entity?.type===19){
   const datum=c.entity.datum;
   if(c.type===2){
    if(active.has(datum))throw Error('Duplicate active vehicle datum '+datum);
    const tagIndex=manifest.map.objectTagIndices?.[c.creation?.objectTagOrdinal],tag=tags.get(tagIndex);
    if(!tag)throw Error('Vehicle creation has no matching vehi tag: '+datum);
    const modelTag=allTags.get(tag.data?.Model?.id);
    if(modelTag?.group!=='hlmt')throw Error('Vehicle creation has no matching hlmt model: '+datum);
    const renderModelTag=allTags.get(modelTag.data?.RenderModel?.id);
    if(renderModelTag?.group!=='mode')throw Error('Vehicle creation has no matching mode render model: '+datum);
    const placement=placements?.placements?.[c.creation.scenarioPlacement];
    // The slot's vehicle can be replaced at creation (Longshore film 95A5D8E6: Mongooses made in the two Ghost
    // slots, the respawn recorded 2 cm from the slot position). The created tag is the object; the slot still
    // gives where it starts. The slot's variant names a variant of the authored tag, so it is not carried over.
    const replaced=!!placement&&placement.definition?.id!==tagIndex;
    const row={id:datum+'@'+key.join(':'),datum,tagIndex,tagPath:tag.name,modelTagId:modelTag.id,renderModelTagId:renderModelTag.id,start:key,end:null,
     creation:{key,scenarioPlacement:c.creation.scenarioPlacement,rawVariant:c.creation.rawVariant,sourceBit:c.sourceBit},
     scenarioPlacement:placement?{index:placement.index,position:placement.position,rotationRadians:placement.rotationRadians,scaleRaw:placement.scaleRaw,variant:replaced?null:placement.variant,source:'installed-scenario',...(replaced?{authoredTagIndex:placement.definition?.id??null}:{})}:null,states:[]};
    vehicles.push(row);active.set(datum,row);
   }
   const row=active.get(datum);if(!row)return;
   if(c.type===4||c.deleted){row.end=key;active.delete(datum);return;}
   const s=c.objectState??c.variantState??{};
   if(c.position||s.orientation||s.scaleDefault!==undefined||s.attachment||s.modelRegions||s.linearVelocity||s.angularVelocity||c.vitality||c.environmentState||c.vehicleSerialFields?.length){
    const state={key,sourceBit:c.sourceBit};
    if(c.position)state.position={xyz:c.position.xyz,saturated:!!c.position.saturated,sourceBit:c.position.sourceBit};
    if(s.orientation)state.orientation=s.orientation.decoded;
    if(s.modelRegions)state.modelRegions=s.modelRegions;
    if(c.vitality)state.vitality=c.vitality;
    if(s.linearVelocity)state.linearVelocity=s.linearVelocity.decoded.xyz;
   // The recorded angular velocity (rad/s, world): vehicle-playback.js replays the orientation from it (replicated orientation).
   if(s.angularVelocity)state.angularVelocity=s.angularVelocity.decoded.xyz;
    if(s.scaleDefault!==undefined)state.scale=s.scaleDefault?1:Math.fround(s.scale*10/127);
    if(s.attachment){state.parent=s.attachment.present?s.attachment.parent.hex:null;state.attachment=s.attachment;}
    if(c.environmentState)state.rawEnvironment=c.environmentState;
    if(c.vehicleSerialFields?.length)state.vehicleSerialFields=c.vehicleSerialFields;
    row.states.push(state);
   }
  }
  if(c.entity?.type===15&&(c.objectState??c.variantState)?.unitParent){
   const parent=(c.objectState??c.variantState).unitParent;
   const vehicleDatum=parent.present?typeof parent.datum==='number'?parent.datum.toString(16).padStart(8,'0'):parent.datum:null;
   if(parent.present&&active.has(vehicleDatum)){
    const vehicle=active.get(vehicleDatum),tag=tags.get(vehicle.tagIndex);
    if(!tag.data.Seats?.[parent.seat])throw Error('Recorded parent seat outside vehicle definition');
   }
   transitions.push({kind:'unit-parent-state',key,unitDatum:c.entity.datum,vehicleDatum,seat:parent.present?parent.seat:null,sourceBit:c.sourceBit});
  }
  if([8,13,27].includes(c.event?.type)){
   const [unitDatum,vehicleDatum]=c.event.references?.map(x=>x.hex)??[];
   const target=active.get(vehicleDatum);
   if(target&&c.event.payload?.seat!==undefined&&!tags.get(target.tagIndex).data.Seats?.[c.event.payload.seat])throw Error('Recorded event seat outside vehicle definition');
   transitions.push({kind:'seat-event-request',key,eventType:c.event.type,name:c.event.name,seat:c.event.payload?.seat??null,
    unitDatum:unitDatum??null,vehicleDatum:vehicleDatum??null,vehicleId:target?.id??null,sourceBit:c.sourceBit});
  }
  if(c.event?.type===0&&damageRoutes.has(c.event.payload?.damageDefinition?.tagIndex)){
   let joined=false;
   const damage=c.event.payload.damage,owner=damage?.ownerSlot;
   const candidates=[...units].filter(([,u])=>u.slot===owner&&u.parent?.present);
   if(candidates.length===1){
    const [unitDatum,unit]=candidates[0],datum=typeof unit.parent.datum==='number'?unit.parent.datum.toString(16).padStart(8,'0'):unit.parent.datum,vehicle=active.get(datum);
    const route=damageRoutes.get(c.event.payload.damageDefinition.tagIndex).find(r=>r.definitionId===vehicle?.tagIndex);
    if(route){joined=true;weaponHits.push({key,sourceBit:c.sourceBit,vehicleId:vehicle.id,vehicleDatum:datum,unitDatum,ownerSlot:owner,seat:unit.parent.seat,victimDatum:c.event.references?.[0]?.hex??null,...route,source:'recorded-damage-aftermath/authored-vehicle-weapon-projectile-damage-chain',shotTimeKnown:false});}
   }
   if(!joined)unresolvedWeaponHits.push({key,sourceBit:c.sourceBit,damageTagId:c.event.payload.damageDefinition.tagIndex,ownerSlot:owner,reason:'no-unique-live-occupant-and-authored-weapon-route'});
  }
 }
 return{consume,finish:()=>({schema:'halo3-film-vehicles/v1',angularVelocityVersion:1,mapSha256:source.sha256,filmSha256:manifest.film.sha256,vehicles,transitions,weaponHits,unresolvedWeaponHits,
  limitations:['Sparse queue state is preserved without interpolation. Scenario placement is authored creation provenance, not proof of a persistent world transform.','Seat events are recorded requests; native apply can reject them. They do not establish occupancy or passenger transforms.','Raw variant, damage and effect fields are not interpreted as accepted render state.']})};
}
function sample(data,clock,order=Infinity){
 if(data?.schema!=='halo3-film-vehicles/v1')throw Error('Vehicle film timeline required');
 const key=[clock,order],out=[];
 for(const v of data.vehicles){
  if(!before(v.start,key)||v.end&&before(v.end,key))continue;
  let position=null,orientation=null,scale=null,parent=null;
  for(const s of v.states){if(!before(s.key,key))break;if(s.position)position={...s.position,key:s.key};if(s.orientation)orientation={value:s.orientation,key:s.key};if(s.scale!==undefined)scale={value:s.scale,key:s.key};if(s.parent!==undefined)parent={value:s.parent,key:s.key};}
  out.push({id:v.id,datum:v.datum,tagIndex:v.tagIndex,tagPath:v.tagPath,modelTagId:v.modelTagId,renderModelTagId:v.renderModelTagId,creation:v.creation,scenarioPlacement:v.scenarioPlacement,
   position:position?.saturated?null:position,orientation,scale,parent,
   // An omitted scale or parent field is unknown, not an observed default.
   // Attached poses require native parent-node evaluation outside this timeline.
   hasRecordedTransform:!!position&&!position.saturated&&!!orientation&&!!scale&&!!parent&&parent.value===null});
 }
 return{vehicles:out,transitions:data.transitions.filter(t=>before(t.key,key)),clock,order};
}
const api={create,sample};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.HaloVehicles=api;
})(globalThis);
