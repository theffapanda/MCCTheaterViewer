// Recorded environmental lifecycles, ordered on native 60 Hz queue keys.
(function(root){
 const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
 function latest(rows,key){let lo=0,hi=rows.length;while(lo<hi){const mid=(lo+hi)>>>1;if(before(rows[mid].key,key))lo=mid+1;else hi=mid;}return rows[lo-1];}
 function create(manifest,profile){
  const mapHash=manifest.map.sha256,metadata=profile?.maps?.[mapHash],active=new Map(),pieces=new Map(),data={schema:'halo3-environment/v1',mapHash,objects:[],wreckage:[],responses:[],limitations:metadata?.limitations||['No verified environmental asset profile for this map revision.']};
  // Wreckage: entity type 18 is generic-garbage, the crates that destruction effects throw out (vehicle and turret parts,
  // pallet boards, fusion coil shells). halo3.dll 1E2D0 keeps a client or film game from making them itself: the host
  // replicates each one, so the film holds its whole life. No asset profile is needed to keep it: the models come from the
  // prepared scene (MapEffects.cs WreckageAssets). Rows are flat: [clock, order, x, y, z, forward xyz, up xyz, scale].
  function consumePiece(c,key){
   const datum=c.entity.datum;
   if(c.type===2){const open=pieces.get(datum);if(open)open.end=key;const t={id:datum+'@'+key.join(':'),datum,tagIndex:manifest.map.objectTagIndices[c.creation.objectTagOrdinal],entityType:18,start:key,end:null,rows:[]};data.wreckage.push(t);pieces.set(datum,t);}
   const t=pieces.get(datum);if(!t)return;if(c.type===4||c.deleted){t.end=key;pieces.delete(datum);return;}
   const s=c.objectState||{},o=s.orientation?.decoded,prior=t.rows.at(-1);if(!c.position&&!o&&s.scaleDefault===undefined)return;
   const row=prior?prior.slice():[0,0,NaN,NaN,NaN,1,0,0,0,0,1,1];row[0]=key[0];row[1]=key[1];
   if(c.position)for(let i=0;i<3;i++)row[2+i]=c.position.saturated?NaN:c.position.xyz[i];
   if(o)for(let i=0;i<3;i++){row[5+i]=o.forward[i];row[8+i]=o.up[i];}
   if(s.scaleDefault!==undefined)row[11]=s.scaleDefault?1:Math.fround(s.scale*10/127);
   t.rows.push(row);
  }
  function consume(c,r,key){
   if(c.entity?.type===18){consumePiece(c,key);return;}
   if(c.entity&&[17,22].includes(c.entity.type)){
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
 // teleporter_active (object import string id 0x20000C, halo3.dll 348D84 -> 13FD90; crates and scenery only, type mask 0x440): 1 when a
 // live multiplayer object of the partner kind shares the teleporter's channel (properties +5 = variant sharedStorage). A sender or
 // two-way (type 9/10) looks for a two-way or receiver (9/11, 1403E4); a receiver or two-way (9/11) for a two-way or sender (9/10, 140310).
 // Every live variant object counts, drawn or retained. Sets object.teleporterActive (slice/ground-weapons.js imports it).
 function teleporterInputs(objects,variant,key){
  const scene=variant?.scene;if(variant?.status!=='decoded'||!scene)return;
  const slots=new Map([...(scene.objects||[]),...(scene.retainedDefaults||[])].map(p=>[p.variantIndex,p])),byIndex=new Map(),list=[];
  for(const t of variant.runtime?.objects||[]){const p=slots.get(t.variantIndex)?.properties,type=p?.type;
   if((type!==9&&type!==10&&type!==11)||!before(t.start,key)||t.end&&before(t.end,key))continue;
   const e={type,channel:p.sharedStorage};list.push(e);byIndex.set(t.variantIndex,e);}
  if(!list.length)return;
  for(const o of objects){const self=Number.isInteger(o.variantIndex)?byIndex.get(o.variantIndex):null;if(!self)continue;
   const partner=kinds=>list.some(x=>x!==self&&x.channel===self.channel&&kinds.includes(x.type));
   o.teleporterActive=(self.type!==11&&partner([9,11]))||(self.type!==10&&partner([9,10]))?1:0;}
 }
 // Wreckage poses. A moving piece has a row on nearly every tick (97% of moving steps in the reference films); one that
 // rests has none until it moves again. Between two rows at most PIECE_STEP ticks apart the piece is in motion and the
 // pose is interpolated; a longer wait holds the earlier row. The state depends only on the film and the time, so a seek
 // shows what playback shows.
 const PIECE_STEP=12,unit=v=>{const n=Math.hypot(...v);return n>1e-6?v.map(x=>x/n):null;},cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
 function piecePose(rows,clock,order){
  let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(rows[m][0]<clock||rows[m][0]===clock&&rows[m][1]<=order)lo=m+1;else hi=m;}
  const a=rows[lo-1],b=rows[lo];if(!a||!Number.isFinite(a[2]))return null;
  let position=a.slice(2,5),forward=a.slice(5,8),up=a.slice(8,11);
  if(b&&clock>a[0]&&b[0]-a[0]<=PIECE_STEP&&Number.isFinite(b[2])){
   const k=(clock-a[0])/(b[0]-a[0]),mix=(i,n)=>a.slice(i,i+n).map((v,j)=>v+(b[i+j]-v)*k);position=mix(2,3);
   const f=unit(mix(5,3)),u=f&&mix(8,3),along=u&&u[0]*f[0]+u[1]*f[1]+u[2]*f[2],v=u&&unit(u.map((x,i)=>x-f[i]*along));if(v){forward=f;up=v;}
  }
  return {position,orientation:{forward,left:cross(up,forward),up},scale:a[11]};
 }
 function wreckage(data,clock,order=Infinity){
  const key=[clock,order],out=[];
  for(const t of data?.wreckage||[]){if(!before(t.start,key)||t.end&&before(t.end,key))continue;const pose=piecePose(t.rows,clock,order);if(pose)out.push({id:t.id,datum:t.datum,tagIndex:t.tagIndex,mapHash:data.mapHash,bodyVitality:1,source:'recorded-wreckage',...pose});}
  return out;
 }
 function sample(data,clock,order=Infinity,variant=null,showSpawnPoints=false){const key=[clock,order],objects=[],replaced=[];
  for(const t of data?.objects||[]){if(t.scenarioPlacement)replaced.push(t.scenarioPlacement.kind+':'+t.scenarioPlacement.index);if(!before(t.start,key)||t.end&&before(t.end,key)||t.destroyed&&before(t.destroyed,key))continue;const pose=latest(t.poses,key),attachment=latest(t.attachments,key);if(attachment?.parent||!pose?.position||pose.saturated||!pose.position.every(Number.isFinite))continue;objects.push({id:t.id,datum:t.datum,tagIndex:t.tagIndex,tagPath:t.tagPath,mapHash:data.mapHash,scenarioPlacement:t.scenarioPlacement,bodyVitality:bodyVitality(t,key),...pose});}
  const state={objects,wreckage:wreckage(data,clock,order),replaced:[...new Set(replaced)],responses:(data?.responses||[]).filter(e=>before(e.key,key)),clock,order,showSpawnPoints,spawnPointsFallback:showSpawnPoints&&variant?.scene?.status==='no-overrides'};
  const variants=root.HaloMapVariant||(typeof module!=='undefined'&&module.exports?require('./map-variant.js'):null),result=variant&&variants?variants.merge(state,variant,clock,order):state;
  const support=retainedCrates(variant,key,result.replaced);if(support.length)result.support=support;
  teleporterInputs(result.objects,variant,key);
  if(showSpawnPoints&&variants)result.objects.push(...variants.spawnPoints(variant));return result;
 }
 // Unchanged authored crates of the film's map variant (map-variant.js keeps them out of state.objects: the map pass
 // draws them). The authored collision world (BSP and instances) does not hold them either, and MCC's players are
 // stopped by them (Citadel 2E98E608, ticks 7651 and 9680), so they are listed as collision-only states for the
 // player support world of the pose worker (actor-pose-host.js); the page reads the same crates from the map mesh
 // (actor-pose.js authoredCrateTriangles). Crates only: scenery includes shapes with no collision (light shafts).
 const variantSlots=new WeakMap();
 function retainedCrates(variant,key,replaced){
  const scene=variant?.scene,out=[];if(variant?.status!=='decoded'||!scene?.mapHash)return out;
  let slots=variantSlots.get(variant);if(!slots){slots=new Map([...(scene.objects||[]),...(scene.retainedDefaults||[])].map(p=>[p.variantIndex,p]));variantSlots.set(variant,slots);}
  const gone=new Set(replaced),moved=rows=>(rows||[]).some(r=>before(r.key||r,key));
  for(const t of variant.runtime?.objects||[]){
   const p=slots.get(t.variantIndex),o=p?.authoredPlacement;
   if(!p||p.editorOnly||!o||(p.kind||o.kind)!=='crates'||!o.position?.every(Number.isFinite)||!before(t.start,key)||t.end&&before(t.end,key))continue;
   if(moved(t.positions)||moved(t.orientations)||moved(t.scales)||moved(t.attachments))continue;
   const identity=p.scenarioPlacement||{kind:o.kind,index:o.index},k=identity.kind+':'+identity.index;if(gone.has(k))continue;
   out.push({id:'retained:'+k,tagIndex:t.tagIndex,tagPath:p.tagPath||o.tagPath||'',mapHash:scene.mapHash,scenarioPlacement:identity,position:o.position,rotation:o.rotation,scale:o.scale>0?o.scale:undefined,source:'retained-default'});
  }
  return out;
 }
 function ranges(map,excluded=[]){const parts=map.scenarioObjectGeometry?.parts;if(!parts?.length)return [{start:0,count:map.triangleCount*3}];const skip=new Set(excluded),out=[],add=(start,count)=>{if(!count)return;const last=out.at(-1);if(last&&last.start+last.count===start)last.count+=count;else out.push({start,count});};add(0,map.scenarioObjectGeometry.baseTriangles*3);for(const p of parts)if(!skip.has(p.scenarioPlacement.kind+':'+p.scenarioPlacement.index))add(p.start,p.count);return out;}
 // Whether halo3.dll creates a scenario placement in this game (scenario object creation 0x18037867C, multiplayer):
 // placement {kind, index, tagIndex} as the scene parts carry it (scenery/crates/machines/controls). Null when the map
 // reader gave no definition flags. The placement's own block (replay.map.placementMultiplayer, MapMetadata.cs) first:
 // symmetry 1 needs a symmetric variant and 2 an asymmetric one (0x1800BF484 = gameVariant.noSidedRoles; not in Forge,
 // 0x180111DF8), then its engine flags; then the definition's (replay.map.multiplayerEngineFlags). Engine flags pass when
 // (flags & 0x3FF) is 0 or holds the variant's engine bit (0x1803789B7); 0x1800DE108 gives the bit, and Forge (5) has
 // none (10), so there every placement passes the flag tests.
 const ENGINE_BIT={1:0,2:1,3:2,4:3,6:7,7:4,8:5,9:6,10:8,12:1};
 function placementInEngine(replay,placement){
  const map=replay?.map,flags=map?.multiplayerEngineFlags,tag=placement?.tagIndex;if(!flags||!Number.isInteger(tag))return null;
  const type=replay.gameVariant?.engineType,bit=ENGINE_BIT[type]??10,passes=f=>!Number.isInteger(f)||bit>9||!(f&0x3ff)||!!(f&(1<<bit));
  const own=map.placementMultiplayer?.[placement.kind]?.[placement.index];
  if(Array.isArray(own)){
   const [symmetry,engine]=own,symmetric=replay.gameVariant?.noSidedRoles;
   if(type!==5&&typeof symmetric==='boolean'&&(symmetry===1&&!symmetric||symmetry===2&&symmetric))return false;
   if(!passes(engine))return false;
  }
  return passes(flags[tag]);
 }
 const api={create,sample,latest,ranges,placementInEngine};root.HaloEnvironment=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
