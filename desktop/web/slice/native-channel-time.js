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
export function nativeEventlessSetRequestedFrame(channel,asset,requestedFrame,{selectVariant}={}){
  const frameEvents=asset.FrameEvents??asset.frameEvents??asset.AnimationData?.FrameEvents;
  if(!Array.isArray(frameEvents)||frameEvents.length)throw Error('Native eventless setter requires explicit empty FrameEvents');
  if(channel.stringId===0xb9)throw Error('Native 0xB9 specialized boundary path requires its source action semantics');
  let result={...channel,eventHistory:((channel.eventHistory??0)|(channel.pendingEvents??0))&65535,pendingEvents:0,currentFrameEvents:0};
  const n=f(assetFrameCount(asset)),last=f(n-1),old=Math.max(0,finite(channel.frame,'frame')),requested=Math.max(0,finite(requestedFrame,'requested frame'));
  let state=(channel.stateFlags??0)&0xef;
  if(requested===old&&!(state&8)){
    if(old>=last){result.frame=Math.min(f(n-f(.0001)),channel.frame);result.ratio=1;state|=2;state=channel.flags&2?state&~4:state|4;}
    result.stateFlags=state;return {channel:result,asset,boundaryEvents:[],advanced:false};
  }
  state=(state&0xf1)|0x10;
  if(old>=last){state|=2;state=channel.flags&2?state&~4:state|4;}
  result.frame=requested;result.ratio=last>0?Math.min(1,Math.max(0,f(requested/last))):1;
  if(requested<n){result.stateFlags=state;return {channel:result,asset,boundaryEvents:[],advanced:true};}
  state|=2;result.frame=last;result.ratio=1;
  if(!(channel.flags&2)){
    // 26B5F7 uses silent setter at terminal then emits native boundary type4.
    const stopped=nativeSilentSetFrame({...result,stateFlags:state},asset,last);
    return {channel:stopped,asset,boundaryEvents:[{frame:last,type:4}],advanced:true};
  }
  const excess=f(requested-n),loopStart=asset.LoopFrameIndex??asset.loopFrameIndex;
  if(!Number.isInteger(loopStart))throw Error('Missing native LoopFrameIndex');
  const boundaryEvents=[{frame:last,type:5}];
  result.eventHistory=0;result.currentFrameEvents=0;
  if(!(channel.flags&0x20)&&loopStart===0){
    if(typeof selectVariant!=='function')throw Error('Native loop requires explicit variant selection');
    const selected=selectVariant({...result,stateFlags:state},asset);
    if(!selected?.asset||!selected?.channel)throw Error('Native variant selector must return channel and asset');
    result={...selected.channel,stateFlags:state,eventHistory:0,currentFrameEvents:0,pendingEvents:0};asset=selected.asset;
    const nextEvents=asset.FrameEvents??asset.frameEvents??asset.AnimationData?.FrameEvents;
    if(!Array.isArray(nextEvents)||nextEvents.length)throw Error('Selected native variant is eventful');
  }
  const nextLast=f(assetFrameCount(asset)-1);
  result.frame=Math.min(nextLast,Math.max(0,f(f(loopStart)+excess)));
  result.ratio=nextLast>0?Math.min(1,Math.max(0,f(result.frame/nextLast))):1;
  result.stateFlags=state;
  return {channel:result,asset,boundaryEvents,advanced:true};
}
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
export const nativeChannelTimeProvenance=Object.freeze({dllSha256:'B209D8454B12DC77E54CCD2C9924EC8D44B8619D21CF98E36FFAF601E67EFB63',silentSetFrameRva:'0x26B1A0',silentNormalizedRva:'0x26B250',temporalRequestedFrameRva:'0x26B840',eventfulNormalizedRequestRva:'0x26B8CC',limitations:'No goal resolution, phase driver, eventful26B294 completion, looping variant selection or render-time substitution.'});
