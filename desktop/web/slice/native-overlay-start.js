import {resolveNativeGraphOverlay,resolveNativeGraphAnimation} from './native-graph-routes.js';
import {selectNativeAnimationVariant} from './native-animation-variants.js';
import {startNativeChannel} from './native-channel-start.js';
const invalid=()=>({graphIndex:-1,animationId:-1,weight:0});
// 22DE1C ->231354 ->22DBAC. The four paired actions in8AABA0 require
// native22EE18 resolution; absence of that handler is never treated as no pair.
export function startNativeOverlay(definitions,manager,channel,request,context){
 if(!Number.isInteger(manager.graphHandle))throw Error('Native manager graph handle required');
 if(manager.graphHandle===-1||manager.graphHandle===0xffffffff)return false;
 const graph=definitions.graphs[manager.graphTag];if(!graph)throw Error('Native manager graph unavailable');
 const weaponClass=[-1,0xec].includes(request.weaponClass)?manager.weaponClass:request.weaponClass;
 const weaponType=[-1,0xec].includes(request.weaponType)?manager.weaponType:request.weaponType;
 const route={mode:manager.mode,weaponClass,weaponType,action:request.action};
 let pair=resolveNativeGraphOverlay(graph,route);
 const additional=[invalid(),invalid()];
 if(request.action>=21&&request.action<=24){
  if(typeof context.resolveAdditionalAction!=='function')throw Error('Native paired action resolver required');
  additional[0]={...context.resolveAdditionalAction({...route,action:request.action+439}),weight:0};
 }
 if(pair.animationId<0)return false;
 if(request.flags&16){
  const options={useTls:!!(manager.flags&2),random:context.random};
  pair=selectNativeAnimationVariant(definitions,manager.graphTag,pair,options);
  for(let i=0;i<2;i++)if(additional[i].animationId>=0)additional[i]={...selectNativeAnimationVariant(definitions,manager.graphTag,additional[i],options),weight:additional[i].weight};
 }
 const selection={graphHandle:manager.graphHandle,stringId:request.action,animationGraphId:pair.graphIndex,animationId:pair.animationId,flags:request.flags&0xffff,selection:2,stateControl:0,phase:0,speed:1,additional};
 return startNativeChannel(channel,selection,c=>resolveNativeGraphAnimation(definitions,manager.graphTag,{graphIndex:c.animationGraphId,animationId:c.animationId}));
}
