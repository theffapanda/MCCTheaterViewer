// Installed MCC halo3.dll B209D845...: 26B1A0, 26B250, 26B840, 26B8CC.
// Inputs are native simulation/channel state. This module does not select clips.
const f=Math.fround;
// 26AF84, called only at channel allocation, never on weapon pickup or seek.
export function initializeNativeChannel(){
 const channel={initialized:1,allocationIndex:-1,allocationFlags:0};
 resetNativeTaskChannel(channel);return channel;
}
// 26AF20 retains initialized and the channel's allocation/selection bytes.
export function resetNativeTaskChannel(channel){
 Object.assign(channel,{graphHandle:0xffffffff,stringId:-1,animationGraphId:-1,animationId:-1,flags:0,selection:0,additionalGraphIds:[-1,-1],additionalIds:[-1,-1],additionalWeights:[0,0],speed:1,frame:0,ratio:0,pendingEvents:0,eventHistory:0,currentFrameEvents:0,stateFlags:0});
}
function assetFrameCount(asset){const n=asset.frameCount??asset.AnimationData?.FrameCount;if(!Number.isInteger(n)||n<1)throw Error('Native channel requires a positive native frame count');return n;}
function finite(value,name){if(!Number.isFinite(value))throw Error('Missing native '+name);return f(value);}
export function nativeTemporalRequestedFrame(channel,simulationDelta){
  const delta=finite(simulationDelta,'simulation delta');if(delta<0)throw Error('Native simulation delta must be nonnegative');
  const previousEvents=channel.eventHistory??0,pending=channel.pendingEvents??0;
  const result={...channel,eventHistory:(previousEvents|pending)&65535,pendingEvents:0};
  if(!channel.initialized||channel.graphHandle===0xffffffff||channel.animationId<0||!(channel.flags&1)||(channel.stateFlags&5))return {channel:result,requestedFrame:null,advanced:false};
  // SSE mulss/mulss/addss rounds after each operation; do not combine arithmetic.
  const increment=f(f(finite(channel.speed,'speed')*f(30))*delta);
  return {channel:result,requestedFrame:f(increment+finite(channel.frame,'frame')),advanced:true};
}
export function nativeNormalizedRequestedFrame(asset,phase){
  const last=f(assetFrameCount(asset)-1),requested=f(last*finite(phase,'normalized phase'));
  return Math.min(last,Math.max(0,requested));
}
// Ratio stored at channel +0x1C (26B1A0). Shared with reconstructed locomotion
// remaps; this numeric operation does not dispatch frame events.
export function nativeChannelFrameRatio(asset,requestedFrame){
  const last=f(assetFrameCount(asset)-1),frame=finite(requestedFrame,'requested frame');
  return last>0?Math.min(1,Math.max(0,f(frame/last))):1;
}
// 26B294 numeric path for assets with no FrameEvents and no synchronous native
// callback mutation. Eventful actions must use the native event dispatcher.
export function nativeSilentSetFrame(channel,asset,requestedFrame){
  // 26B1A0 calls26B924 twice to update event masks. Empty native FrameEvents
  // make both passes exactly zero. Eventful assets require the event interpreter.
  const events=asset.FrameEvents??asset.frameEvents??asset.AnimationData?.FrameEvents;
  if(!Array.isArray(events))throw Error('Native FrameEvents metadata required');
  if(events.length)throw Error('Native frame-event mask interpreter not supplied');
  const last=f(assetFrameCount(asset)-1),frame=Math.min(last,Math.max(0,finite(requestedFrame,'requested frame')));
  const ratio=nativeChannelFrameRatio(asset,frame);
  let stateFlags=channel.stateFlags??0;
  if(frame>=last){stateFlags|=2;stateFlags=channel.flags&2?stateFlags&~4:stateFlags|4;}
  stateFlags|=0x18;
  return {...channel,frame,ratio,stateFlags,currentFrameEvents:0};
}
export function nativeSilentSetNormalized(channel,asset,phase){return nativeSilentSetFrame(channel,asset,nativeNormalizedRequestedFrame(asset,phase));}
const nativeChannelTimeProvenance=Object.freeze({dllSha256:'B209D8454B12DC77E54CCD2C9924EC8D44B8619D21CF98E36FFAF601E67EFB63',silentSetFrameRva:'0x26B1A0',silentNormalizedRva:'0x26B250',temporalRequestedFrameRva:'0x26B840',eventfulNormalizedRequestRva:'0x26B8CC',limitations:'No goal resolution, phase driver, eventful26B294 completion, looping variant selection or render-time substitution.'});
