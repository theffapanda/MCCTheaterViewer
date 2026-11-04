// Film slot identity and recorded lifetimes own the replay layout. No respawn simulation.
(function(root){
 const quant=typeof module!=='undefined'&&module.exports?require('./halo3-quantization.js'):root.HaloQuantization;
 const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
 function latest(rows,key){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(before(rows[m].key||rows[m],key))lo=m+1;else hi=m;}return rows[lo-1];}
 const indexes=new WeakMap();
 const isSpawnPoint=p=>p?.editorOnly&&/\\(?:respawn_point|[^\\]*initial_spawn_point)$/.test(p.tagPath||'');
 function spawnPoints(variant){
  const scene=variant?.scene;if(variant?.status!=='decoded'||!scene?.mapHash)return [];
  return [...(scene.objects||[]),...(scene.retainedDefaults||[])].filter(isSpawnPoint).map(p=>{
   const original=p.authoredPlacement;
   return {id:'spawn:'+p.variantIndex,tagIndex:p.tagIndex,tagPath:p.tagPath,mapHash:scene.mapHash,position:p.position||original?.position,
    orientation:p.forward?{forward:p.forward,left:p.left,up:p.up}:undefined,rotation:original?.rotation,source:'film-spawn-placement',sourceFileOffset:p.sourceFileOffset,editorMarker:true};
  }).filter(p=>p.position?.every(Number.isFinite));
 }
 function sample(variant,clock,order=Infinity){
  const scene=variant?.scene,key=[clock,order],objects=[],removed=[],replaced=[],ownedObjectIds=[],unsupported=[],retained=new Set();
  if(variant?.status!=='decoded'||!scene?.mapHash)return {objects,removed,replaced,ownedObjectIds,unsupported};
  removed.push(...scene.removeDefaults.map(p=>p.kind+':'+p.index));
  let slots=indexes.get(variant);if(!slots){slots=new Map([...scene.objects,...scene.retainedDefaults].map(p=>[p.variantIndex,p]));indexes.set(variant,slots);}
  for(const t of variant.runtime?.objects||[]){
   const p=slots.get(t.variantIndex),original=p?.authoredPlacement,kind=p?.kind||original?.kind;
   // Weapons, equipment and vehicles have their own recorded renderers.
   if(!p||p.editorOnly||!['crates','scenery'].includes(kind))continue;
   if(!original)ownedObjectIds.push(t.id);
   const identity=p.scenarioPlacement||(original?{kind:original.kind,index:original.index}:null),identityKey=identity&&identity.kind+':'+identity.index;
   if(!before(t.start,key))continue;
   if(t.end&&before(t.end,key)){if(identityKey)replaced.push(identityKey);continue;}
   const position=latest(t.positions,key),orientation=latest(t.orientations,key),scale=latest(t.scales,key),attachment=latest(t.attachments,key);
   // Preserve an unchanged authored placement, including its renderer's material bindings.
   if(original&&!position&&!orientation&&!scale&&!attachment){if(identityKey)retained.add(identityKey);continue;}
   if(original)ownedObjectIds.push(t.id);
   if(identityKey)replaced.push(identityKey);
   if(attachment?.present){unsupported.push({id:t.id,reason:'Parent-relative variant object'});continue;}
   if(position?.[6]){unsupported.push({id:t.id,reason:'Saturated variant position'});continue;}
   const xyz=position?position.slice(3,6):p.position||original?.position;
   if(!xyz?.every(Number.isFinite)){unsupported.push({id:t.id,reason:'Missing variant transform'});continue;}
   const basis=orientation?quant.orientation({defaultUp:!!orientation[3],upPacked:orientation[4],angle:orientation[5]}):p.forward?{forward:p.forward,left:p.left,up:p.up}:null;
   objects.push({id:t.id,datum:t.datum,tagIndex:t.tagIndex,tagPath:p.tagPath||original?.tagPath||'',mapHash:scene.mapHash,scenarioPlacement:identity,position:xyz,orientation:basis,rotation:basis?undefined:original?.rotation,
    scale:scale?(scale[3]?1:Math.fround(scale[4]*10/127)):undefined,source:'film-map-variant',variantIndex:t.variantIndex,sourceFileOffset:p.sourceFileOffset,sourceBit:t.sourceBit});
  }
  return {objects,removed:[...new Set(removed)],replaced:[...new Set(replaced)].filter(k=>!retained.has(k)),ownedObjectIds,unsupported};
 }
 function merge(state,variant,clock,order){
  const v=sample(variant,clock,order),owned=new Set(v.ownedObjectIds);
  // Existing environment response metadata can suppress destroyed models. Keep those
  // lifetimes when available; only replace their scenario-derived pose with variant data.
  const existing=new Map(state.objects.map(o=>[o.id,o]));
  const tracked=new Set((variant?.environmentObjectIds)||[]);
  const objects=v.objects.filter(o=>!tracked.has(o.id)||existing.has(o.id)).map(o=>({...existing.get(o.id),...o}));
  return {...state,objects:[...state.objects.filter(o=>!owned.has(o.id)),...objects],removed:v.removed,replaced:[...new Set([...state.replaced,...v.removed,...v.replaced])],variantUnsupported:v.unsupported};
 }
 root.HaloMapVariant={sample,merge,spawnPoints,isSpawnPoint};if(typeof module!=='undefined'&&module.exports)module.exports=root.HaloMapVariant;
})(globalThis);
