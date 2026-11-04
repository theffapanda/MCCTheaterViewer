// Recorded environmental lifecycles, ordered on native 60 Hz queue keys.
(function(root){
 const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
 function latest(rows,key){let lo=0,hi=rows.length;while(lo<hi){const mid=(lo+hi)>>>1;if(before(rows[mid].key,key))lo=mid+1;else hi=mid;}return rows[lo-1];}
 function create(manifest,profile){
  const mapHash=manifest.map.sha256,metadata=profile?.maps?.[mapHash],active=new Map(),data={schema:'halo3-environment/v1',mapHash,objects:[],responses:[],limitations:metadata?.limitations||['No verified environmental asset profile for this map revision.']};
  function consume(c,r,key){
   if(c.entity&&[17,18,22].includes(c.entity.type)){
    const datum=c.entity.datum;
    if(c.type===2){const tagIndex=manifest.map.objectTagIndices[c.creation.objectTagOrdinal],definition=metadata?.definitions[tagIndex];if(!definition)return;
     const variantPlacement=c.creation.field4Present?manifest.mapVariant?.scene?.objects.find(p=>p.variantIndex===c.creation.field4&&p.tagIndex===tagIndex):null;
     if(definition.variantOnly&&!variantPlacement)return;
     const placement=variantPlacement?null:metadata.placements.find(p=>p.kind==='crates'&&p.index===c.creation.scenarioPlacement&&p.tagIndex===tagIndex);
     const t={id:datum+'@'+key.join(':'),datum,tagIndex,tagPath:definition.tagPath,entityType:c.entity.type,start:key,end:null,destroyed:null,scenarioPlacement:placement?{kind:placement.kind,index:placement.index}:null,poses:[],attachments:[],rawStates:[]};
     if(variantPlacement)t.poses.push({key,position:variantPlacement.position,orientation:{forward:variantPlacement.forward,left:variantPlacement.left,up:variantPlacement.up},source:'film-map-variant',sourceFileOffset:variantPlacement.sourceFileOffset});
     if(placement)t.poses.push({key,position:placement.position,rotation:placement.rotation,scale:placement.scale,source:'scenario-placement',sourceFileOffset:placement.sourceFileOffset});data.objects.push(t);active.set(datum,t);
    }
    const t=active.get(datum);if(!t)return;if(c.type===4||c.deleted){t.end=key;active.delete(datum);return;}
    const s=c.objectState||{},prior=t.poses.at(-1)||{},changed=c.position||s.orientation||s.scaleDefault!==undefined;
    if(changed){const pose={...prior,key,source:'recorded-object',sourceBit:c.sourceBit};if(c.position){pose.position=c.position.xyz;pose.saturated=c.position.saturated;}if(s.orientation){pose.orientation=s.orientation.decoded;delete pose.rotation;}if(s.scaleDefault!==undefined)pose.scale=s.scaleDefault?1:Math.fround(s.scale*10/127);t.poses.push(pose);}
    if(c.attachment)t.attachments.push({key,parent:c.attachment.present?c.attachment.parent.hex:null});
    if(c.environmentState)t.rawStates.push({key,sourceBit:c.sourceBit,fields:c.environmentState});
   }
   if(c.event?.type===1){const datum=c.event.references?.[0]?.hex,t=active.get(datum);if(!t)return;const payload=c.event.payload,definition=metadata.definitions[t.tagIndex],response=definition.responses[payload.section]?.responses[payload.response];
    if(!response){data.responses.push({id:t.id+':'+key.join(':'),key,datum,tagIndex:t.tagIndex,payload,unsupported:true,sourceBit:c.sourceBit});return;}
    // Native apply 0x850bc calls 0x376678 for this exact section/response.
    // Recorded response is already applied: do not re-add authored ResponseDelay.
    if(payload.responseType===0&&(response.flags&128))t.destroyed=key;
    data.responses.push({id:t.id+':'+key.join(':'),key,objectId:t.id,datum,tagIndex:t.tagIndex,payload,response,pose:latest(t.poses,key),sourceBit:c.sourceBit});
   }
  }
  return {consume,finish:()=>data};
 }
 const healthRows=new WeakMap();
 function bodyVitality(track,key){
  let rows=healthRows.get(track);if(!rows){rows=(track.rawStates||[]).flatMap(r=>{const f=r.fields.find(f=>f.name==='state6.value');return f?[{key:r.key,raw:f.value}]:[];});healthRows.set(track,rows);}
  const raw=latest(rows,key)?.raw;
  // Replicated state6: dequantize_real(raw,-1,1,8,exact_midpoint).
  return raw===undefined?1:raw===0?-1:raw>=254?1:Math.fround((2*raw-254)/254);
 }
 function sample(data,clock,order=Infinity,variant=null,showSpawnPoints=false){const key=[clock,order],objects=[],replaced=[];
  for(const t of data?.objects||[]){if(t.scenarioPlacement)replaced.push(t.scenarioPlacement.kind+':'+t.scenarioPlacement.index);if(!before(t.start,key)||t.end&&before(t.end,key)||t.destroyed&&before(t.destroyed,key))continue;const pose=latest(t.poses,key),attachment=latest(t.attachments,key);if(attachment?.parent||!pose?.position||pose.saturated||!pose.position.every(Number.isFinite))continue;objects.push({id:t.id,datum:t.datum,tagIndex:t.tagIndex,tagPath:t.tagPath,mapHash:data.mapHash,scenarioPlacement:t.scenarioPlacement,bodyVitality:bodyVitality(t,key),...pose});}
  const state={objects,replaced:[...new Set(replaced)],responses:(data?.responses||[]).filter(e=>before(e.key,key)),clock,order,showSpawnPoints,spawnPointsFallback:showSpawnPoints&&variant?.scene?.status==='no-overrides'};
  const variants=root.HaloMapVariant||(typeof module!=='undefined'&&module.exports?require('./map-variant.js'):null),result=variant&&variants?variants.merge(state,variant,clock,order):state;
  if(showSpawnPoints&&variants)result.objects.push(...variants.spawnPoints(variant));return result;
 }
 function ranges(map,excluded=[]){const parts=map.scenarioObjectGeometry?.parts;if(!parts?.length)return [{start:0,count:map.triangleCount*3}];const skip=new Set(excluded),out=[],add=(start,count)=>{if(!count)return;const last=out.at(-1);if(last&&last.start+last.count===start)last.count+=count;else out.push({start,count});};add(0,map.scenarioObjectGeometry.baseTriangles*3);for(const p of parts)if(!skip.has(p.scenarioPlacement.kind+':'+p.scenarioPlacement.index))add(p.start,p.count);return out;}
 const api={create,sample,latest,ranges};root.HaloEnvironment=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
