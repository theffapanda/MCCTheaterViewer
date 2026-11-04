import {resolveNativeManagerAction} from './native-graph-routes.js';
import {selectNativeAnimationVariant} from './native-animation-variants.js';
const valid=c=>!!c.initialized&&c.graphHandle!==-1&&c.graphHandle!==0xffffffff&&c.animationId>=0;
const loopingActions=new Set([12,21,22,23,24,29,30,63,64,65,66,25,26,27,28,94,95,96,97,31,79,75,77,100,74,108,680,492]);
const selection=handle=>({graphHandle:handle,stringId:-1,animationGraphId:-1,animationId:-1,flags:0,selection:0,stateControl:0,phase:0,speed:1,additional:Array.from({length:2},()=>({graphIndex:-1,animationId:-1,weight:0}))});
//230A10 direct state path (transition searches disabled by request bits8/9).
// This is the actual constructor bind path0xB17, not a chosen idle default.
export function resolveNativeDirectGraphState(definitions,manager,request,{random}){
 if((request.flags&0x300)!==0x300)throw Error('Native transition-graph resolver required');
 if(valid(manager.primary)&&!(request.flags&16))throw Error('Native retained-state resolver required');
 const graph=definitions.graphs[manager.graphTag];if(!graph)throw Error('Native graph definition required');
 const resolved=resolveNativeManagerAction(graph,manager,request);if(!resolved.success)return null;
 const state={route:resolved.requested,flags:request.flags&65535,transitionSeconds:Math.fround(8/30),primary:selection(manager.graphHandle),override:selection(manager.graphHandle)};
 if(resolved.pair.animationId<0)return request.flags&4?state:null;
 Object.assign(state.primary,{stringId:resolved.route.action,animationGraphId:resolved.pair.graphIndex,animationId:resolved.pair.animationId,flags:request.channelFlags&65535,selection:1});
 if(valid(manager.primary)){
  if(request.flags&64)state.primary.phase=Math.fround(1-Math.fround(manager.primary.ratio));
  else if(request.flags&32)state.primary.phase=Math.fround(manager.primary.ratio);
 }
 if(loopingActions.has(state.primary.stringId))state.primary.flags|=2;
 if(state.primary.flags&16){
  const pair=selectNativeAnimationVariant(definitions,manager.graphTag,{graphIndex:state.primary.animationGraphId,animationId:state.primary.animationId},{useTls:!!(manager.flags&2),random});
  state.primary.animationGraphId=pair.graphIndex;state.primary.animationId=pair.animationId;
 }
 return state;
}
