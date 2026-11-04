// Installed MCC halo3.dll: 2328B8 generic frame-event dispatch, 26B924 masks.
const f=Math.fround;
// 26AFDC chooses the greatest fixed13 component weight, ties retaining the
// already selected additional component (primary wins only when greater).
export function nativeDominantEventAnimation(primaryId,additionalIds,additionalWeights){
  if(additionalIds.length!==2||additionalWeights.length!==2)throw Error('Two native additional components required');
  let selected=primaryId,best=0,remaining=8192;
  for(let i=0;i<2;i++){
    const weight=additionalWeights[i];
    if(!Number.isInteger(weight)||weight<0||weight>32767)throw Error('Invalid native fixed13 weight');
    if(additionalIds[i]>=0&&weight>best){selected=additionalIds[i];best=weight;remaining=((remaining-weight)<<16)>>16;}
  }
  if(remaining>best)selected=primaryId;
  return selected;
}
export function nativeMapEventFrame(sourceFrameCount,eventFrameCount,frame){
  if(!Number.isInteger(sourceFrameCount)||sourceFrameCount<1||!Number.isInteger(eventFrameCount)||eventFrameCount<1||!Number.isFinite(frame))throw Error('Missing native frame remapping input');
  return Math.min(f(eventFrameCount-1),Math.max(0,f(f(f(eventFrameCount)/f(sourceFrameCount))*f(frame))));
}
function eventsOf(asset){const events=asset.FrameEvents??asset.frameEvents??asset.AnimationData?.FrameEvents;if(!Array.isArray(events))throw Error('Missing native FrameEvents');return events;}
function typeOf(event){const type=event.Type?.value??event.type;if(!Number.isInteger(type)||!Number.isInteger(event.Frame??event.frame))throw Error('Invalid native frame event');return type;}
export function nativeFrameEventRange(asset,fromFrame,toFrame,flags=0){
  if(!Number.isFinite(fromFrame)||!Number.isFinite(toFrame))throw Error('Missing native frame range');
  if(flags&0x80)return {mask:0,events:[]};
  const low=Math.min(f(fromFrame),f(toFrame)),high=Math.max(f(fromFrame),f(toFrame));
  let mask=0;const crossed=[];
  eventsOf(asset).forEach((event,index)=>{const frame=event.Frame??event.frame,type=typeOf(event);if(frame>=low&&frame<high){mask|=1<<(type&31);crossed.push({frame,type:0,eventType:type,index});}});
  return {mask:mask&65535,events:crossed};
}
export function nativeFrameEventMasks(channel,asset,mode){
  const result={...channel,currentFrameEvents:0};
  if(!channel.initialized||channel.graphHandle===0xffffffff||channel.animationId<0||(channel.flags&0x80))return result;
  if(mode!==0&&mode!==1)return result;
  const frame=f(channel.frame),forward=channel.speed>=0;
  let mask=0;
  for(const event of eventsOf(asset)){const at=event.Frame??event.frame,type=typeOf(event);const selected=mode===1?(forward?at>frame:at<frame):(forward?at<frame:at>frame);if(selected)mask|=1<<(type&15);}
  if(mode===1)result.currentFrameEvents=mask&65535;
  else result.eventHistory=((channel.eventHistory??0)|mask)&65535;
  return result;
}
// 2328B8 dispatch order: generic frames, sounds, dialogue, effects. Callbacks
// receive native event type/marker/reference flags; audience/playback policy
// belongs to the traced native callback consumer, not this range walker.
export function nativeAnimationEventRange(asset,{fromFrame,toFrame,flags=0,soundReferences,effectReferences}){
  const result=nativeFrameEventRange(asset,fromFrame,toFrame,flags),data=asset.AnimationData??asset;
  const low=Math.min(f(fromFrame),f(toFrame)),high=Math.max(f(fromFrame),f(toFrame));
  const crossed=event=>event.Frame>=low&&event.Frame<high;
  const references=(events,table,type,key)=>{
    if(!events?.length)return;
    if(!Array.isArray(table))throw Error('Missing native '+key+' reference table');
    for(let index=0;index<events.length;index++){
      const event=events[index],id=event[key];if(!crossed(event)||id<0||id>=table.length)continue;
      const ref=table[id];if(!ref?.Reference||ref.Reference.Index===-1||ref.Reference.index===-1)continue;
      const refFlags=ref.Flags?.value??ref.flags??0;
      if((refFlags&2)&&!(flags&0x2000)||(refFlags&4)&&!(flags&0x1000))continue;
      if((refFlags&0x10)&&fromFrame>toFrame||(refFlags&0x20)&&toFrame>fromFrame)continue;
      result.events.push({frame:event.Frame,type,index,reference:ref.Reference,referenceFlags:refFlags,marker:event.MarkerName});
    }
  };
  if(!(flags&0x100)){
    references(data.SoundEvents,soundReferences,1,'Sound');
    for(const [index,event]of (data.DialogueEvents??[]).entries())if(crossed(event))result.events.push({frame:event.Frame,type:3,index,eventType:event.EventType?.value??event.EventType});
  }
  if(!(flags&0x200))references(data.EffectEvents,effectReferences,2,'Effect');
  return result;
}
export const nativeFrameEventProvenance=Object.freeze({rangeRva:'0x2328B8..0x2329D6',maskRva:'0x26B924..0x26BB50',limitations:'Sound/effect/dialogue callback events, variant frame remapping, and synchronous mutation must be implemented separately.'});
