const any=0xd2;
const normalize=id=>id===-1||id===0xffffffff?any:id;
// 26F250: specific type before any type, then any class, then any mode.
// This is route fallback within a graph, not parent graph inheritance.
export function* nativeGraphRoutes(graph,{mode,weaponClass,weaponType}){
 const ids=[mode,weaponClass,weaponType].map(normalize);
 if(!ids.every(Number.isInteger)||!Array.isArray(graph.modes))throw Error('Native graph route identifiers required');
 for(let mask=0;mask<8;mask++){
  if(ids.some((id,i)=>id===any&&(mask&(4>>i))))continue;
  const [m,c,t]=ids.map((id,i)=>mask&(4>>i)?any:id);
  const route=graph.modes.find(r=>r.id===m)?.classes.find(r=>r.id===c)?.types.find(r=>r.id===t);
  if(route)yield {mode:m,weaponClass:c,weaponType:t,route};
 }
}
// 231C78 searches weapon-type +10: the overlay block. The ordinary action
// block is +4; interchanging these can resolve the wrong animation family.
export function resolveNativeGraphOverlay(graph,request){
 if(!Number.isInteger(request.action))throw Error('Native action string ID required');
 for(const candidate of nativeGraphRoutes(graph,request)){
  const entry=candidate.route.overlays.find(r=>r.id===request.action);
  if(entry&&entry.animationId>=0)return {graphIndex:entry.graphIndex,animationId:entry.animationId};
 }
 return {graphIndex:-1,animationId:-1};
}
//231B60, including the resolved fallback route consumed by22EE18.
export function resolveNativeGraphAction(graph,request){
 let route={mode:-1,weaponClass:-1,weaponType:-1,action:request.action},pair={graphIndex:-1,animationId:-1};
 if(request.weaponClass===-1||request.weaponClass===0xffffffff)return {route:{...request},pair};
 let mask=0,mode=null,weaponClass=null;
 while(mask<8){
  if(!mode){
   if((mask&4)&&request.mode===any){mask=(mask+4)&~3;weaponClass=null;continue;}
   route.mode=mask&4?any:request.mode;mode=graph.modes.find(m=>m.id===route.mode);weaponClass=null;
  }
  if(!mode){mask=(mask+4)&~3;weaponClass=null;continue;}
  if(!weaponClass){
   if((mask&2)&&request.weaponClass===any){mask=(mask+2)&~1;if(!(mask&2))mode=null;continue;}
   route.weaponClass=mask&2?any:request.weaponClass;weaponClass=mode.classes.find(c=>c.id===route.weaponClass);
  }
  if(!weaponClass){mask=(mask+2)&~1;if(!(mask&2))mode=null;continue;}
  let candidate=null;
  if(!((mask&1)&&request.weaponType===any)){
   route.weaponType=mask&1?any:request.weaponType;candidate=weaponClass.types.find(t=>t.id===route.weaponType);
  }
  mask++;if(!(mask&1)){weaponClass=null;if(!(mask&2))mode=null;}
  if(candidate){
   const entry=candidate.actions.find(r=>r.id===request.action);
   pair=entry?{graphIndex:entry.graphIndex,animationId:entry.animationId}:{graphIndex:-1,animationId:-1};
   if(pair.animationId>=0)break;
  }
 }
 return {route,pair};
}
//22EE18: normalize manager-relative tokens, authored weapon class remapping,
// idle fallback, then valid-route fallback for states without an animation.
export function resolveNativeManagerAction(graph,manager,request){
 if(!Array.isArray(graph.weaponList)||!Number.isInteger(request.flags))throw Error('Native graph weapon list and state flags required');
 const wanted={};
 for(const k of ['mode','weaponClass','weaponType','action']){
  let value=request[k];if(!Number.isInteger(value))throw Error('Native state route required');
  if(value===0xec)value=manager[k];
  if(k==='mode'){if(value===1||request[k]===0xec&&value===-1)value=0x8c;}
  else if(k==='weaponClass'){if(value===1||value===-1)value=0x89;}
  else if(k==='weaponType'){if(value===1||value===-1)value=0xd2;}
  else if(value===1||request[k]===0xec&&value===-1)value=0xc;
  wanted[k]=value;
 }
 const mapping=graph.weaponList.find(w=>w.weaponType===wanted.weaponType);
 if(mapping&&mapping.weaponClass!==-1&&mapping.weaponClass!==0xd2&&wanted.weaponClass!==0x1f4)wanted.weaponClass=mapping.weaponClass;
 let found=resolveNativeGraphAction(graph,wanted),success=found.pair.animationId>=0;
 if(!success&&(request.flags&2)){
  found=resolveNativeGraphAction(graph,{...wanted,action:12});success=found.pair.animationId>=0;if(!success)found.route.action=wanted.action;
 }
 if(!success&&(request.flags&4)){
  // This branch tests route existence, not whether its idle clip is present.
  const candidates=[[wanted.mode,wanted.weaponClass,wanted.weaponType,{}],[wanted.mode,wanted.weaponClass,any,{weaponType:any}],[wanted.mode,any,wanted.weaponType,{weaponClass:any}],[wanted.mode,any,any,{weaponClass:any,weaponType:any}],[any,any,any,{mode:any,weaponClass:any,weaponType:any}]];
  for(const [mode,weaponClass,weaponType,changes]of candidates){
   if(graph.modes.find(m=>m.id===mode)?.classes.find(c=>c.id===weaponClass)?.types.some(t=>t.id===weaponType)){
    Object.assign(found.route,changes);success=true;break;
   }
  }
 }
 if(!success&&request.action===0xb9&&(request.flags&4)){found.route={mode:0x8c,weaponClass:any,weaponType:any,action:0xb9};success=true;}
 return {success,requested:wanted,...found};
}
// 38D134 manager context resolves EC before querying the route table.
export function resolveNativeManagerOverlay(graph,manager,request){
 let mode=request.mode;
 if(mode===0xec)mode=manager.mode===-1?0x8c:manager.mode;
 else if(mode===1)mode=0x8c;
 return resolveNativeGraphOverlay(graph,{...request,mode,weaponClass:request.weaponClass===0xec?manager.weaponClass:request.weaponClass,weaponType:request.weaponType===0xec?manager.weaponType:request.weaponType});
}
// 231A04/2326C0/231AC4: graphIndex -1 addresses the current graph;
// other indices address its authored inheritance list, not its parent field.
export function resolveNativeGraphAnimation(definitions,graphTag,{graphIndex,animationId}){
 if(!Number.isInteger(graphIndex)||!Number.isInteger(animationId))throw Error('Native animation pair required');
 if(animationId<0)return null;
 const root=definitions.graphs[graphTag];if(!root)throw Error('Native graph definition unavailable');
 const target=graphIndex===-1?root:definitions.graphs[root.inheritance[graphIndex]?.id];
 if(!target)return null;
 const animation=target.animations[animationId];
 if(!animation)throw Error('Native animation index outside authored graph');
 return {...animation,graphTag:target.tagIndex};
}
export function createNativeGraphContext(definitions,mapSha256){
 if(definitions.mapSha256!==mapSha256)throw Error('Native graph context map mismatch');
 return {
  unitGraph(unitTag){
   const unit=definitions.units[unitTag];if(!unit)throw Error('Native unit tag unavailable');
   return unit.graph?definitions.graphs[unit.graph.id]??null:null;
  },
  // 3A6180 selects entry1 for representations1,3,4, then falls back to0
  // only when the selected index is outside the authored entry count.
  firstPersonGraph(weaponTag,representationIndex){
   if(!Number.isInteger(representationIndex))throw Error('Resolved native representation required');
   const weapon=definitions.weapons[weaponTag];if(!weapon)throw Error('Native weapon tag unavailable');
   if(!weapon.firstPerson.length)return null;
   let index=[1,3,4].includes(representationIndex)?1:0;if(index>=weapon.firstPerson.length)index=0;
   const ref=weapon.firstPerson[index].graph;return ref?definitions.graphs[ref.id]??null:null;
  },
  resolveOverlay(graphTag,manager,request){
   const graph=definitions.graphs[graphTag];if(!graph)throw Error('Native graph definition unavailable');
   const pair=resolveNativeManagerOverlay(graph,manager,request);
   return {pair,animation:resolveNativeGraphAnimation(definitions,graphTag,pair)};
  }
 };
}
