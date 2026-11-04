import {resolveNativeGraphAnimation} from './native-graph-routes.js';
import {selectNativeAnimationVariant} from './native-animation-variants.js';
import {dispatchNativeObjectAnimationEvent} from './native-animation-dispatch.js';
import {applyNativeGraphState,bindNativeGraphManager} from './native-graph-state.js';
import {resolveNativeDirectGraphState} from './native-graph-resolve-state.js';
// Connect native graph metadata and manager channels to the simulation driver.
// Creation, mode changes, random history and callbacks remain runtime state;
// this adapter supplies no synthetic defaults for those inputs.
export function createNativeGraphUpdateRuntime(definitions,manager,runtime){
 const resolveAsset=(handle,pair)=>{
  const asset=resolveNativeGraphAnimation(definitions,handle&65535,pair);
  if(!asset)return null;
  const graph=definitions.graphs[asset.graphTag];
  if(!Array.isArray(asset.events)||!Array.isArray(asset.SoundEvents)||!Array.isArray(asset.EffectEvents)||!Array.isArray(asset.DialogueEvents)||!Array.isArray(graph.soundReferences)||!Array.isArray(graph.effectReferences))throw Error('Complete native graph event metadata required');
  return {...asset,frameEvents:asset.events,soundReferences:graph.soundReferences,effectReferences:graph.effectReferences};
 };
 const dispatch=runtime.dispatchChannelEvent??(runtime.objectAnimationContext&&runtime.objectAnimationRuntime?((event)=>dispatchNativeObjectAnimationEvent(event,runtime.objectAnimationContext(),runtime.objectAnimationRuntime)):undefined);
 const connected={...runtime,
  //38CAA4 maps task slots0,1,2,3 to primary,overlay2,overlay0,overlay1.
  channel:runtime.channel??(slot=>{
   if(!Number.isInteger(slot)||slot<0||slot>3||manager.kind!==0||manager.overlays?.length!==3||!manager.primary)throw Error('Native task channel layout required');
   return slot===0?manager.primary:manager.overlays[[2,0,1][slot-1]];
  }),
  resolveChannelAsset:runtime.resolveChannelAsset??(c=>resolveAsset(c.graphHandle,{graphIndex:c.animationGraphId,animationId:c.animationId})),
  channelUpdateRuntime:runtime.channelUpdateRuntime??(()=>({resolveAsset,dispatchEvent:dispatch,
   selectVariant:c=>selectNativeAnimationVariant(definitions,manager.graphTag,{graphIndex:c.animationGraphId,animationId:c.animationId},{useTls:!!(manager.flags&2),random:runtime.random})
  }))
 };
 connected.applyGraphState=state=>applyNativeGraphState(manager,state,{...connected,resolveAnimationPair:s=>resolveAsset(s.graphHandle,{graphIndex:s.animationGraphId,animationId:s.animationId})});
 connected.bindGraph=context=>bindNativeGraphManager(manager,context,{changeState:request=>{
  const state=runtime.resolveGraphState?runtime.resolveGraphState(manager,request):resolveNativeDirectGraphState(definitions,manager,request,{random:runtime.random});return state?connected.applyGraphState(state):false;
 }});
 return connected;
}
