import {resetNativeTaskChannel,nativeSilentSetFrame,nativeNormalizedRequestedFrame} from './native-channel-time.js';
import {nativeFrameEventMasks} from './native-frame-events.js';
const f=Math.fround,s16=n=>(n<<16)>>16;
const valid=c=>!!c.initialized&&c.graphHandle!==-1&&c.graphHandle!==0xffffffff&&c.animationId>=0;
// 15D388 copies binding fields but does not initialize the channel allocation.
export function bindNativeChannel(channel,selection,resolveAsset){
 Object.assign(channel,{graphHandle:0xffffffff,stringId:-1,animationGraphId:-1,animationId:-1,flags:0,selection:0});
 if(selection&&((selection.graphHandle+1)>>>0)>1&&selection.animationId>=0){
  for(const key of ['graphHandle','stringId','animationGraphId','animationId','flags','selection'])channel[key]=selection[key];
  if(channel.stringId===-1){const asset=resolveAsset(channel);if(asset)channel.stringId=asset.nameId;}
 }
 return valid(channel);
}
function silentFrame(channel,asset,frame){
 const events=asset.FrameEvents??asset.frameEvents??asset.events??asset.AnimationData?.FrameEvents;
 if(!Array.isArray(events))throw Error('Native channel frame events required');
 const numeric=nativeSilentSetFrame(channel,{...asset,FrameEvents:[]},frame);
 return nativeFrameEventMasks(nativeFrameEventMasks(numeric,{...asset,FrameEvents:events},0),{...asset,FrameEvents:events},1);
}
// 26D338, including saved-frame epsilon preservation and fixed13 component
// weights. Selection/variant choice must already have run before this call.
export function startNativeChannel(channel,selection,resolveAsset){
 const previous=f(channel.frame);
 if(!Number.isFinite(previous))throw Error('Native prior channel frame required');
 resetNativeTaskChannel(channel);
 if(bindNativeChannel(channel,selection,resolveAsset)){
  if(!Number.isFinite(selection.speed)||!Number.isFinite(selection.phase)||!Number.isInteger(selection.stateControl)||selection.additional?.length!==2)throw Error('Native channel selection parameters required');
  channel.speed=f(selection.speed);
  const asset=resolveAsset(channel);if(!asset)throw Error('Native bound animation unavailable');
  Object.assign(channel,silentFrame(channel,asset,nativeNormalizedRequestedFrame(asset,selection.phase)));
  if(Math.abs(f(channel.frame-previous))<f(.0001))Object.assign(channel,silentFrame(channel,asset,previous));
  channel.additionalGraphIds=selection.additional.map(a=>a.graphIndex);
  channel.additionalIds=selection.additional.map(a=>a.animationId);
  channel.additionalWeights=selection.additional.map(a=>{
   if(a.animationId<0)return 0;
   if(!Number.isFinite(a.weight))throw Error('Native additional animation weight required');
   return s16(Math.trunc(f(f(a.weight)*8192)));
  });
  let remaining=8192;
  for(let i=0;i<2;i++)if(channel.additionalIds[i]>=0){channel.additionalWeights[i]=Math.min(channel.additionalWeights[i],remaining);remaining=s16(remaining-channel.additionalWeights[i]);}
  channel.stateFlags|=0x18;
  if(channel.flags&1)channel.stateFlags=selection.stateControl&1?channel.stateFlags|1:channel.stateFlags&~1;
  channel.stateFlags=selection.stateControl&2?channel.stateFlags|0x20:channel.stateFlags&~0x20;
 }
 return valid(channel);
}
