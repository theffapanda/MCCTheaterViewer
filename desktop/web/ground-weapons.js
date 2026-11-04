// Recorded ground-object lifetimes. No proximity pickups or timer-driven respawns.
(function(root){
 const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
 function latest(rows,key){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(before(rows[m].key,key))lo=m+1;else hi=m;}return rows[lo-1];}
 const validPosition=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
 function authoredPlacements(manifest){
  const metadata=manifest.map.worldWeapons,scene=manifest.mapVariant?.scene,removed=new Set((scene?.removeDefaults||[]).filter(p=>p.kind==='weapons').map(p=>p.index));
  const variants=[...(scene?.objects||[]),...(scene?.retainedDefaults||[])].filter(p=>p.kind==='weapons'&&validPosition(p.position||p.authoredPlacement?.position));
  const replaced=new Set(variants.map(p=>p.scenarioPlacement?.index??p.authoredPlacement?.index).filter(Number.isInteger));
  const placements=[];
  for(const p of metadata?.placements||[]){
   if(removed.has(p.index)||replaced.has(p.index)||!validPosition(p.position))continue;
   const definition=metadata.definitions[p.tagIndex];if(!definition)continue;
   placements.push({id:'authored:scenario:'+p.index,tagIndex:p.tagIndex,tagPath:definition.tagPath,position:p.position,rotation:p.rotation,scale:p.scale||1,scenarioPlacement:p.index,sourceFileOffset:p.sourceFileOffset,source:'scenario-placement'});
  }
  for(const p of variants){
   const definition=metadata?.definitions[p.tagIndex],position=p.position||p.authoredPlacement?.position;
   if(!definition||!validPosition(position))continue;
   const scenarioPlacement=p.scenarioPlacement?.index??p.authoredPlacement?.index;
   placements.push({id:'authored:variant:'+(p.variantIndex??p.sourceFileOffset),tagIndex:p.tagIndex,tagPath:p.tagPath||definition.tagPath,position,orientation:p.forward?{forward:p.forward,left:p.left,up:p.up}:undefined,rotation:p.forward?undefined:p.authoredPlacement?.rotation,scale:p.scale||1,scenarioPlacement:Number.isInteger(scenarioPlacement)?scenarioPlacement:null,sourceFileOffset:p.sourceFileOffset,source:'film-map-variant'});
  }
  return placements;
 }
 function create(manifest){
  const metadata=manifest.map.worldWeapons,active=new Map(),data={schema:'halo3-ground-weapons/v1',mapHash:manifest.map.sha256,objects:[],placements:authoredPlacements(manifest),limitations:'Recorded weapon-object lifetimes are distinct from unconfirmed authored placements. No fabricated pickup positions, physics or respawns.'};
  function consume(c,r,key){
   if(c.entity?.type!==21)return;
   const datum=c.entity.datum;
   if(c.type===2){
    if(active.has(datum))throw Error('Duplicate active ground weapon '+datum);
    const tagIndex=manifest.map.objectTagIndices[c.creation.objectTagOrdinal],definition=metadata?.definitions[tagIndex];
    if(!definition||manifest.map.objectives?.weapons?.[tagIndex])return;
    const variantPlacement=c.creation.field4Present?manifest.mapVariant?.scene?.objects.find(p=>p.variantIndex===c.creation.field4&&p.tagIndex===tagIndex&&p.kind==='weapons'):null;
    const placement=variantPlacement?null:metadata.placements.find(p=>p.index===c.creation.scenarioPlacement&&p.tagIndex===tagIndex);
    const t={id:datum+'@'+key.join(':'),datum,tagIndex,tagPath:definition.tagPath,renderModelTagIndex:definition.renderModelTagIndex,start:key,end:null,poses:[],attachments:[],sourceBit:c.sourceBit,scenarioPlacement:placement?.index??null};
    active.set(datum,t);data.objects.push(t);
    if(variantPlacement)t.poses.push({key,position:variantPlacement.position,orientation:{forward:variantPlacement.forward,left:variantPlacement.left,up:variantPlacement.up},source:'film-map-variant',sourceFileOffset:variantPlacement.sourceFileOffset});
    if(placement)t.poses.push({key,position:placement.position,rotation:placement.rotation,scale:placement.scale||1,source:'scenario-creation-fallback',sourceFileOffset:placement.sourceFileOffset});
   }
   const t=active.get(datum);if(!t)return;
   if(c.type===4||c.deleted){t.end=key;active.delete(datum);return;}
   const prior=t.poses.at(-1),state=c.objectState||{},changed=c.position||state.orientation||state.scaleDefault!==undefined;
   if(changed){
    const row={...prior,key,source:'recorded-object',sourceBit:c.sourceBit};
    if(c.position){row.position=c.position.xyz;row.saturated=!!c.position.saturated;row.positionSourceBit=c.position.sourceBit;}
    if(state.orientation){row.orientation=state.orientation.decoded;delete row.rotation;}
    // Native object-state reader 0x56db3..0x56dcd: scalar [0,10], 7 bits.
    if(state.scaleDefault!==undefined)row.scale=state.scaleDefault?1:Math.fround(state.scale*10/127);
    t.poses.push(row);
   }
   if(c.attachment)t.attachments.push({key,parent:c.attachment.present?c.attachment.parent.hex:null,sourceBit:c.sourceBit});
  }
  return {consume,finish:()=>{
   const observedSlots=new Set(),observedOffsets=new Set();
   for(const object of data.objects){if(Number.isInteger(object.scenarioPlacement))observedSlots.add(object.scenarioPlacement);for(const pose of object.poses)if(pose.source==='film-map-variant'&&Number.isFinite(pose.sourceFileOffset))observedOffsets.add(pose.sourceFileOffset);}
   data.placements=data.placements.filter(p=>!observedSlots.has(p.scenarioPlacement)&&!observedOffsets.has(p.sourceFileOffset));
   return data;
  }};
 }
 function sample(data,clock,order=Infinity){
  if(data?.schema!=='halo3-ground-weapons/v1')return [];
  const key=[clock,order],states=[];
  for(const t of data.objects){
   if(!before(t.start,key)||t.end&&before(t.end,key))continue;
   const attachment=latest(t.attachments,key);if(attachment?.parent)continue;
   const pose=latest(t.poses,key);if(!pose?.position||pose.saturated||!pose.position.every(Number.isFinite))continue;
   // A detached object needs a newly recorded world pose; its pre-pickup pose is stale.
   if(attachment&&!before(attachment.key,pose.key))continue;
   states.push({id:t.id,datum:t.datum,tagPath:t.tagPath,tagIndex:t.tagIndex,mapHash:data.mapHash,...pose});
  }
  for(const p of data.placements||[])states.push({...p,mapHash:data.mapHash,editorMarker:true,unconfirmed:true});
  return states;
 }
 // A world-object lifetime is not a HUD selection. Native prompt fields enter
 // only through an exact-clock observation and a matching live datum/salt.
 function promptPacket(data,native,clock,order=Infinity,worldStates){
  const states=worldStates||sample(data,clock,order);
  const objects=states.filter(s=>!s.editorMarker&&typeof s.datum==='string').map(s=>({datum:s.datum,generation:parseInt(s.datum.slice(0,4),16),index:parseInt(s.datum.slice(4),16),tagIndex:s.tagIndex,status:'recorded-world-object'}));
  const packet={schema:'halo3-pickup-prompt-state/v1',mapHash:data?.mapHash??null,key:[clock,order],objects,selection:null,
   eligibility:{status:'unavailable'},message:{status:'unavailable'},glyph:{status:'unavailable'},
   display:{status:'withheld',reason:'native-prompt-selector-unavailable'}};
  if(native?.schema!=='halo3-native-pickup-observations/v1'||native.mapHash!==data?.mapHash||!Array.isArray(native.rows))return packet;
  const row=native.rows.filter(r=>r.key?.[0]===clock&&r.key?.[1]<=order).at(-1);
  const selected=row&&objects.find(o=>o.datum===row.datum&&o.generation===row.generation);
  if(!selected)return packet;
  packet.selection=selected;
  if(['eligible','ineligible'].includes(row.eligibility?.status)&&['native-chud','native-action'].includes(row.eligibility?.source))packet.eligibility={...row.eligibility};
  const fields=['PickupMessage','SwapMessage','PickupOrDualWieldMessage','SwapOrDualWieldMessage','PickedUpMessage','SwitchToMessage','SwitchToFromAiMessage','AllWeaponsEmptyMessage'];
  if(fields.includes(row.message?.field)&&Number.isInteger(row.message?.stringId)&&row.message.stringId>0)packet.message={status:'selected',field:row.message.field,stringId:row.message.stringId,...(typeof row.message.localizedText==='string'?{localizedText:row.message.localizedText}:{})};
  if(typeof row.glyph?.layout==='string'&&row.glyph.layout&&Number.isInteger(row.glyph?.codepoint)&&row.glyph.codepoint>0&&row.glyph.codepoint<=0xffff)packet.glyph={status:'resolved',layout:row.glyph.layout,codepoint:row.glyph.codepoint};
  packet.display.reason=packet.eligibility.status!=='eligible'?'native-prompt-eligibility-unavailable':
   packet.message.status!=='selected'?'native-message-selector-unavailable':
   !packet.message.localizedText?'localized-text-unavailable':
   packet.glyph.status!=='resolved'?'active-input-glyph-unavailable':'native-prompt-placement-unavailable';
  return packet;
 }
 const api={create,sample,promptPacket,latest,authoredPlacements};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.HaloGroundWeapons=api;
})(globalThis);
