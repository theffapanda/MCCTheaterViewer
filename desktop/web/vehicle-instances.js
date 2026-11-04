// Exact-map vehicle asset lookup and film-lifetime instance seam. No draw is
// emitted unless separately captured native frame state passes the frame gate.
(function(root){'use strict';
const hashPattern=/^[a-f0-9]{64}$/;
const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
function latest(rows,key){let lo=0,hi=rows.length;while(lo<hi){const mid=(lo+hi)>>>1;if(before(rows[mid].key,key))lo=mid+1;else hi=mid;}return rows[lo-1]??null;}
function create({timeline,assets,vehicleApi=root.HaloVehicles,renderInputs=root.Halo3VehicleRenderInputs}){
 if(timeline?.schema!=='halo3-film-vehicles/v1'||assets?.schema!=='halo3-native-vehicle-assets/v1'||timeline.mapSha256!==assets.mapSha256)throw Error('Exact-map vehicle timeline and assets required');
 if(!vehicleApi?.sample||!renderInputs?.createVehicleAssetPacket||!renderInputs?.createVehicleFramePacket)throw Error('Vehicle timeline and render-input APIs required');
 const packets=new Map();
 for(const definition of assets.definitions){
  if(packets.has(definition.definitionId))throw Error('Duplicate vehicle definition asset');
  packets.set(definition.definitionId,renderInputs.createVehicleAssetPacket({assets,definitionId:definition.definitionId}));
 }
 const lifetimes=timeline.vehicles.map(vehicle=>({vehicle,
  parents:vehicle.states.filter(s=>s.parent!==undefined).map(s=>({key:s.key,value:s.parent})),
  positions:vehicle.states.filter(s=>s.position).map(s=>({key:s.key,...s.position})),
  orientations:vehicle.states.filter(s=>s.orientation).map(s=>({key:s.key,value:s.orientation})),
  scales:vehicle.states.filter(s=>s.scale!==undefined).map(s=>({key:s.key,value:s.scale}))}));
 function sample(clock,order=Infinity,nativeFrame=null){
  const key=[clock,order];
  const capture=nativeFrame?.filmSha256===timeline.filmSha256&&nativeFrame.frame?.mapSha256===assets.mapSha256&&nativeFrame.frame.clock===clock&&nativeFrame.frame.order===order?nativeFrame:null;
  const vehicles=capture?vehicleApi.sample(timeline,clock,order).vehicles:lifetimes.filter(({vehicle})=>before(vehicle.start,key)&&(!vehicle.end||!before(vehicle.end,key))).map(({vehicle,parents,positions,orientations,scales})=>({id:vehicle.id,datum:vehicle.datum,tagIndex:vehicle.tagIndex,modelTagId:vehicle.modelTagId,renderModelTagId:vehicle.renderModelTagId,scenarioPlacement:vehicle.scenarioPlacement,
   position:latest(positions,key),orientation:latest(orientations,key),scale:latest(scales,key),parent:latest(parents,key)}));
  const active=new Set(vehicles.map(v=>v.datum));
  const instances=vehicles.map(vehicle=>{
   const asset=packets.get(vehicle.tagIndex)??null;
   if(asset&&vehicle.renderModelTagId!==undefined&&(asset.hlmtTagId!==null&&asset.hlmtTagId!==vehicle.modelTagId||asset.modelTagId!==vehicle.renderModelTagId))throw Error('Vehicle film and asset identity mismatch: '+vehicle.id);
   const verifiedAsset=asset&&vehicle.renderModelTagId===asset.modelTagId?asset:null;
   const parentDatum=vehicle.parent?.value??null;
   const attachment=parentDatum===null?vehicle.parent?'observed-unparented':'unobserved':active.has(parentDatum)?'active-parent':'unresolved-parent';
   const observed=capture?.vehicles?.[vehicle.id]??null,link=observed?.runtimeLink;
   // Film datum and native runtime datum are different identity domains. A
   // native apply/object-table join must prove the generation before any
   // captured transform or selected material reaches the frame packet.
   const joined=link?.source==='native-apply-object-table'&&link.filmSha256===timeline.filmSha256&&link.mapSha256===assets.mapSha256&&link.filmVehicleId===vehicle.id&&link.filmDatum===vehicle.datum&&typeof link.runtimeDatum==='string'&&/^[a-f0-9]{8}$/.test(link.runtimeDatum)&&link.captureEpoch===capture.frame.captureEpoch&&link.runtimeGeneration===capture.frame.runtimeGeneration;
   const framePacket=verifiedAsset&&joined?renderInputs.createVehicleFramePacket({asset:verifiedAsset,vehicle:{...vehicle,...observed,id:vehicle.id,tagIndex:vehicle.tagIndex,modelTagId:vehicle.modelTagId,renderModelTagId:vehicle.renderModelTagId},frame:capture.frame}):null;
   return {id:vehicle.id,filmDatum:vehicle.datum,definitionId:vehicle.tagIndex,hlmtTagId:vehicle.modelTagId,renderModelTagId:vehicle.renderModelTagId,parentDatum,attachment,
    scenarioPlacement:vehicle.scenarioPlacement??null,recordedState:{position:vehicle.position??null,orientation:vehicle.orientation??null,scale:vehicle.scale??null,parent:vehicle.parent??null},
    assetRef:verifiedAsset?{mapSha256:verifiedAsset.mapSha256,definitionId:verifiedAsset.definitionId,modelTagId:verifiedAsset.modelTagId}:null,framePacket};
  });
  return {schema:'halo3-vehicle-instance-seam/v1',mapSha256:assets.mapSha256,clock,order,instances};
 }
 return {sample,assetFor:definitionId=>packets.get(definitionId)??null};
}
async function load({mapSha256,readBytes,vehicleTimeline,vehicleApi,renderInputs}){
 if(!hashPattern.test(mapSha256)||typeof readBytes!=='function')throw Error('Vehicle asset loader needs a map hash and byte reader');
 const decode=bytes=>JSON.parse(new TextDecoder().decode(bytes));
 const index=decode(await readBytes('references/vehicle-assets/index.json'));
 if(index.schema!=='halo3-native-vehicle-assets-index/v1')throw Error('Invalid vehicle asset index');
 const entry=index.maps?.[mapSha256];if(!entry)return null;
 if(!/^references\/vehicle-assets\/[a-z0-9_-]+\/vehicle-assets\.json$/.test(entry.file)||!hashPattern.test(entry.sha256))throw Error('Unsafe vehicle asset path or hash');
 const bytes=await readBytes(entry.file);
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('');
 if(digest!==entry.sha256)throw Error('Vehicle asset manifest hash mismatch');
 const assets=decode(bytes);
 if(assets.mapSha256!==mapSha256)throw Error('Vehicle assets do not match the replay map');
 return create({timeline:vehicleTimeline,assets,vehicleApi,renderInputs});
}
const api={create,load};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.HaloVehicleInstances=api;
})(globalThis);
