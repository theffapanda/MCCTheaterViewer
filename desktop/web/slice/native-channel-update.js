import {nativeTemporalRequestedFrame} from './native-channel-time.js';
import {nativeAnimationEventRange,nativeMapEventFrame,nativeFrameEventMasks} from './native-frame-events.js';
const f=Math.fround,valid=c=>!!c.initialized&&c.graphHandle!==-1&&c.graphHandle!==0xffffffff&&c.animationId>=0;
const pair=c=>({graphIndex:c.animationGraphId,animationId:c.animationId});
const equal=(a,b)=>a.graphIndex===b.graphIndex&&a.animationId===b.animationId;
const count=a=>{if(!Number.isInteger(a.frameCount)||a.frameCount<1)throw Error('Native channel frame count required');return a.frameCount;};
export function nativeDominantChannelPair(c){
 let selected=pair(c),best=0,remaining=8192;
 if(!Array.isArray(c.additionalIds)||!Array.isArray(c.additionalGraphIds)||!Array.isArray(c.additionalWeights))throw Error('Native additional channel components required');
 for(let i=0;i<2;i++){
  const weight=c.additionalWeights[i];
  if(!Number.isInteger(weight)||weight<0||weight>32767)throw Error('Native fixed13 channel weight required');
  if(c.additionalIds[i]>=0&&weight>best){best=weight;remaining=(remaining-weight<<16)>>16;selected={graphIndex:c.additionalGraphIds[i],animationId:c.additionalIds[i]};}
 }
 return remaining>best?pair(c):selected;
}
// 26B294 with synchronous callbacks. Native checks the animation pair after
// interval dispatch and both primary/dominant pairs after terminal/loop events.
// A callback's replacement must survive; never copy an old result over it.
export function setNativeChannelFrame(channel,requestedFrame,runtime){
 if(!Number.isFinite(requestedFrame)||typeof runtime.resolveAsset!=='function'||runtime.dispatchEvent!==null&&typeof runtime.dispatchEvent!=='function')throw Error('Native channel update runtime required');
 const resolve=p=>{const a=runtime.resolveAsset(channel.graphHandle,p);if(!a)throw Error('Native channel animation unavailable');return a;};
 let primary=pair(channel),dominant=nativeDominantChannelPair(channel),asset=resolve(primary),source=resolve(dominant);
 const initialFlags=channel.flags,old=Math.max(0,f(channel.frame)),requested=Math.max(0,f(requestedFrame)),originalLoop=asset.loopFrameIndex;
 let length=f(count(asset)),last=f(length-1);
 if(channel.stringId===0xb9&&valid(channel)&&(channel.flags&1)&&!(channel.stateFlags&5)&&(channel.flags&2)&&channel.speed<f(.95)){length=last;last=f(last-1);}
 const from=nativeMapEventFrame(count(asset),count(source),old),to=nativeMapEventFrame(count(asset),count(source),requested);
 const masks=mode=>{if(valid(channel))Object.assign(channel,nativeFrameEventMasks(channel,resolve(nativeDominantChannelPair(channel)),mode));else channel.currentFrameEvents=0;};
 const finish=()=>{masks(1);return !!(channel.stateFlags&16);};
 const dispatch=(a,b)=>{
  const range=nativeAnimationEventRange(source,{fromFrame:a,toFrame:b,flags:initialFlags,soundReferences:source.soundReferences??runtime.soundReferences,effectReferences:source.effectReferences??runtime.effectReferences});
  for(const event of range.events)runtime.dispatchEvent?.(event,channel);
  return range.mask;
 };
 masks(0);channel.eventHistory=((channel.eventHistory??0)|(channel.pendingEvents??0))&65535;channel.pendingEvents=0;channel.stateFlags&=0xef;
 if(requested===old&&!(channel.stateFlags&8)){
  if(old>=last){channel.frame=Math.min(f(length-f(.0001)),channel.frame);channel.ratio=1;channel.stateFlags|=2;channel.stateFlags=channel.flags&2?channel.stateFlags&~4:channel.stateFlags|4;}
  return finish();
 }
 channel.stateFlags=(channel.stateFlags&0xf1)|16;
 if(old>=last){channel.ratio=1;channel.stateFlags|=2;channel.stateFlags=channel.flags&2?channel.stateFlags&~4:channel.stateFlags|4;}
 let mask=dispatch(from,to);
 if(!equal(primary,pair(channel)))return finish();
 channel.pendingEvents|=mask;channel.frame=requested;channel.ratio=count(asset)>1?Math.min(1,Math.max(0,f(requested/f(count(asset)-1)))):1;
 if(requested<length)return finish();
 channel.stateFlags|=2;channel.frame=last;channel.ratio=1;
 mask=dispatch(to,3.4028234663852886e38);
 if(!equal(primary,pair(channel))||!equal(dominant,nativeDominantChannelPair(channel)))return finish();
 channel.pendingEvents|=mask;
 const looping=!!(channel.flags&2);
 if(!looping){
  //26B1A0 silent terminal setter still updates event masks before callback4.
  masks(0);const assetLast=f(count(asset)-1);channel.frame=Math.min(assetLast,Math.max(0,last));
  channel.ratio=assetLast>0?Math.min(1,Math.max(0,f(channel.frame/assetLast))):1;
  if(channel.frame>=assetLast){channel.stateFlags|=2;channel.stateFlags=channel.flags&2?channel.stateFlags&~4:channel.stateFlags|4;}
  channel.stateFlags|=24;masks(1);runtime.dispatchEvent?.({frame:Math.trunc(last),type:4},channel);return finish();
 }
 runtime.dispatchEvent?.({frame:Math.trunc(last),type:5},channel);
 if(!equal(primary,pair(channel))||!equal(dominant,nativeDominantChannelPair(channel))||!!(channel.flags&2)!==looping)return finish();
 if(!Number.isInteger(originalLoop))throw Error('Native loop frame required');
 const excess=f(requested-length);channel.currentFrameEvents=0;channel.eventHistory=0;
 if(!(initialFlags&32)&&originalLoop===0){
  if(typeof runtime.selectVariant!=='function')throw Error('Native loop variant selection required');
  primary=runtime.selectVariant(channel,asset);
  channel.animationGraphId=primary.graphIndex;channel.animationId=primary.animationId;channel.frame=0;channel.ratio=0;
  asset=resolve(primary);last=f(count(asset)-1);dominant=nativeDominantChannelPair(channel);source=resolve(dominant);
 }
 channel.frame=Math.min(last,Math.max(0,f(originalLoop+excess)));channel.ratio=count(asset)>1?Math.min(1,Math.max(0,f(channel.frame/f(count(asset)-1)))):1;
 mask=dispatch(originalLoop,channel.frame);
 if(equal(primary,pair(channel))&&equal(dominant,nativeDominantChannelPair(channel)))channel.pendingEvents|=mask;
 return finish();
}
export function advanceNativeChannel(channel,simulationDelta,runtime){
 const step=nativeTemporalRequestedFrame(channel,simulationDelta);Object.assign(channel,step.channel);
 return step.advanced?setNativeChannelFrame(channel,step.requestedFrame,runtime):false;
}
