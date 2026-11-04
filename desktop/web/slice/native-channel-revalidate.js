// 22D9B0(manager, channel, class, type), retail halo3.dll b209d845: after a weapon
// change (3910D4) a live channel keeps its action under the manager's new route.
//  * 26D1D8 copies the channel into a selection: identity, phase = ratio, speed,
//    stateControl bit 0 = not playing (flags bit 0 clear) or state bits 0/2 set, bit 1 =
//    state bit 0x20, additional weights fixed13 / 8192.
//  * 22D8A4 re-resolves the main pair and each live additional pair for the channel's
//    action, by the channel's selection kind (1: actions 231B60, 2: overlays 231C78; 5 and
//    6 are tag blocks +0x68 / +0x74), on the manager's mode. No variant draw.
//  * A found main pair restarts the channel (22DBAC -> 26D338) and 26B250 restores the
//    saved ratio; otherwise the channel is reset (26AF20).
import {resolveNativeGraphAction,resolveNativeGraphOverlay,resolveNativeGraphAnimation} from './native-graph-routes.js';
import {resetNativeTaskChannel,nativeSilentSetFrame,nativeNormalizedRequestedFrame} from './native-channel-time.js';
import {startNativeChannel} from './native-channel-start.js';
import {nativeFrameEventMasks} from './native-frame-events.js';
const f=Math.fround,s16=n=>(n<<16)>>16;
const valid=c=>!!c?.initialized&&c.graphHandle!==-1&&c.graphHandle!==0xffffffff&&c.animationId>=0;
const none=()=>({graphIndex:-1,animationId:-1});
// 26B1A0 / 26B250 with the frame-event masks (same helper as native-channel-start.js).
function silentFrame(channel,asset,frame){
 const events=asset.FrameEvents??asset.frameEvents??asset.events??asset.AnimationData?.FrameEvents;
 if(!Array.isArray(events))throw Error('Native channel frame events required');
 const numeric=nativeSilentSetFrame(channel,{...asset,FrameEvents:[]},frame);
 return nativeFrameEventMasks(nativeFrameEventMasks(numeric,{...asset,FrameEvents:events},0),{...asset,FrameEvents:events},1);
}
// named(blocker, detail) reports a selection kind that is not ported; the channel is then
// left as it was and false is returned.
export function revalidateNativeChannel(definitions,manager,channel,{weaponClass,weaponType},named){
 if(!valid(channel))return false;
 const graph=definitions.graphs[manager.graphTag];if(!graph)throw Error('Native manager graph unavailable');
 const kind=channel.selection;
 if(kind===5||kind===6){named('graph.revalidate.kind'+kind,'22D8A4 tag block '+(kind===5?'+0x68':'+0x74')+' lookup');return false;}
 const request={mode:manager.mode,weaponClass:weaponClass===0xec?manager.weaponClass:weaponClass,weaponType:weaponType===0xec?manager.weaponType:weaponType,action:channel.stringId};
 const lookup=animationId=>{
  if(animationId<0)return none();
  if(kind===1)return resolveNativeGraphAction(graph,request).pair;
  if(kind===2)return resolveNativeGraphOverlay(graph,request);
  return none();
 };
 const ratio=f(channel.ratio);
 const stateControl=(!(channel.flags&1)||(channel.stateFlags&1)||(channel.stateFlags&4)?1:0)|(channel.stateFlags&0x20?2:0);
 const main=lookup(channel.animationId);
 const additional=[0,1].map(i=>{
  const id=channel.additionalIds[i],weight=f(s16(channel.additionalWeights[i])*f(1/8192));
  if(id<0)return {graphIndex:channel.additionalGraphIds[i],animationId:id,weight};
  const pair=lookup(id);return {...pair,weight:pair.animationId<0?0:weight};
 });
 if(main.animationId<0||manager.graphHandle===0xffffffff||manager.graphHandle===-1){resetNativeTaskChannel(channel);return false;}
 const asset=c=>resolveNativeGraphAnimation(definitions,manager.graphTag,{graphIndex:c.animationGraphId,animationId:c.animationId});
 const selection={graphHandle:manager.graphHandle,stringId:channel.stringId,animationGraphId:main.graphIndex,animationId:main.animationId,flags:channel.flags&0xffff,selection:kind,stateControl,phase:ratio,speed:f(channel.speed),additional};
 if(!startNativeChannel(channel,selection,asset)){resetNativeTaskChannel(channel);return false;}
 const a=asset(channel);
 Object.assign(channel,silentFrame(channel,a,nativeNormalizedRequestedFrame(a,ratio)));
 return true;
}
