/* Vehicle shot onsets joined to exact-map authored sound bindings: the film's weapon_fire events and the fire simulation's shots of
   mounted Continuous guns (recorder-fire-simulation.js vehicleShots), which no film event records. */
(function(root){
 'use strict';
 const le=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
 const lt=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<b[1];
 function latest(rows,key){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(le(rows[m].key,key))lo=m+1;else hi=m;}return rows[lo-1]||null;}
 function datum(value){return typeof value==='number'?value.toString(16).padStart(8,'0'):value;}
 function collect(replay,scene,index,simulatedShots=null){
  const binding=scene?.vehicleWeaponAudio,film=replay?.vehicles;
  const stats={recordedFireEvents:0,simulatedShots:0,candidateVehicleFires:0,matchedOnsets:0,missingOccupancy:0,missingBinding:0,missingSample:0,withheldAftermath:film?.weaponHits?.length||0,nativeVerified:false};
  if(binding?.schema!=='halo3-authored-vehicle-weapon-audio/v1'||binding.mapHash!==scene.mapHash||
     film?.schema!=='halo3-film-vehicles/v1'||film.mapSha256!==scene.mapHash||film.filmSha256!==replay.film?.sha256)
   return {onsets:[],stats,reason:'Exact film, map and authored vehicle weapon bindings required'};
  const onsets=[],vehicleWeaponTags=new Set(Object.values(binding.mounts).flatMap(route=>route.weapons.map(weapon=>weapon.weaponTag)));
  const simulated=(simulatedShots||[]).filter(shot=>!shot.empty).map(shot=>({name:'weapon_fire',simulated:true,clock:shot.clock,order:shot.order,sourceBit:null,participants:[{datum:shot.datum}],
   payload:{weaponDefinition:{tagIndex:shot.weaponTagIndex},barrel:shot.barrel},id:'vehicle-fire:simulated:'+shot.vehicleId+':'+shot.weaponTagIndex+':'+shot.barrel+':'+shot.clock}));
  for(const event of [...replay.events||[],...simulated]){
   if(event.name!=='weapon_fire')continue;
   if(event.simulated)stats.simulatedShots++;else stats.recordedFireEvents++;
   const weaponTag=event.payload?.weaponDefinition?.tagIndex,barrel=event.payload?.barrel;
   if(!vehicleWeaponTags.has(weaponTag))continue;
   stats.candidateVehicleFires++;
   if(!Number.isInteger(barrel)){stats.missingBinding++;continue;}
   const key=[event.clock,event.order],unitDatum=datum(event.participants?.[0]?.datum);
   const track=(replay.tracks||[]).find(t=>t.datum===unitDatum&&le(t.start,key)&&(!t.end||lt(key,t.end)));
   const parent=track&&latest(track.attachments||[],key)?.unitParent;
   if(!parent?.present){stats.missingOccupancy++;continue;}
   const parentDatum=datum(parent.datum);
   const vehicle=film.vehicles.find(v=>v.datum===parentDatum&&le(v.start,key)&&(!v.end||lt(key,v.end)));
   const route=binding.mounts[vehicle?.tagIndex],mount=route?.weapons.find(w=>w.weaponTag===weaponTag);
   if(!vehicle||!route?.gunnerSeats.includes(parent.seat)||!mount){stats.missingBinding++;continue;}
   const authoredBarrel=mount.barrels.find(b=>b.index===barrel),fire=scene.weapons?.[weaponTag]?.barrels?.[barrel]?.fire||[];
   if(!authoredBarrel||!fire.length){stats.missingBinding++;continue;}
   // Native LOD selection needs its own distance curves. Do not stack far
   // replacement layers onto the close shot by default.
   const near=fire.filter(f=>!/(?:\\|_)(?:lod)(?:\\|_|$)/i.test(scene.sounds?.[f.sound]?.name||''));
   const usable=(near.length?near:fire).filter(f=>scene.sounds?.[f.sound]?.variants?.some(v=>index?.samples?.[v.sample]));
   if(!usable.length){stats.missingSample++;continue;}
   onsets.push({id:event.id??`vehicle-fire:${event.sourceBit??event.order}`,key,sourceBit:event.sourceBit,trackId:track.id,vehicleId:vehicle.id,
    vehicleTag:vehicle.tagIndex,weaponTag,barrel,bindings:usable,vehicle,
    evidence:(event.simulated?'simulated-continuous-fire':'recorded-weapon-fire')+'/authored-vehicle-weapon-binding',nativeVerified:false});
   stats.matchedOnsets++;
  }
  return {onsets,stats,reason:null};
 }
 const api={collect};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.HaloVehicleWeaponAudio=api;
})(typeof window==='undefined'?globalThis:window);
