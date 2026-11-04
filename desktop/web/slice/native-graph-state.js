import {initializeNativeGraphManager} from './native-graph-initialize.js';
import {resetNativeTaskChannel} from './native-channel-time.js';
import {startNativeChannel} from './native-channel-start.js';
const valid=c=>!!c.initialized&&c.graphHandle!==-1&&c.graphHandle!==0xffffffff&&c.animationId>=0;
const route=m=>({mode:m.mode,weaponClass:m.weaponClass,weaponType:m.weaponType,action:m.action});
const assignRoute=(m,r)=>{for(const k of ['mode','weaponClass','weaponType','action']){if(!Number.isInteger(r[k]))throw Error('Resolved native graph route required');m[k]=r[k];}};
//231010 applies a resolved state synchronously. The resolver owns authored
// transitions/variant selection; this function must preserve its two channels.
export function applyNativeGraphState(manager,state,runtime){
 if(!Number.isInteger(state.flags)||!Number.isInteger(manager.stateFlags))throw Error('Native graph state flags required');
 const start=runtime.startChannel??((c,s)=>startNativeChannel(c,s,runtime.resolveChannelAsset));
 const suspend=()=>{resetNativeTaskChannel(manager.override);if(valid(manager.primary)){if(manager.primary.flags&1)manager.primary.stateFlags|=1;}else resetNativeTaskChannel(manager.primary);};
 manager.stateFlags&=0xfffc;
 if(state.flags&16)suspend();
 let success;
 if((state.flags&8)||((state.flags&4)&&state.primary.animationId<0)){
  assignRoute(manager,state.route);suspend();success=true;
 }else if(state.primary.animationId>=0&&start(manager.primary,state.primary)){
  success=true;
  if(state.override.animationId>=0){
   if(start(manager.override,state.override)){if(manager.primary.flags&1)manager.primary.stateFlags|=1;}
   else{resetNativeTaskChannel(manager.override);runtime.resolveAnimationPair(state.override);}
  }else resetNativeTaskChannel(manager.override);
  manager.previousRoute=route(manager);assignRoute(manager,state.route);manager.flags&=0xfffe;
  if(manager.ownerDatum!==-1&&manager.ownerDatum!==0xffffffff&&state.transitionSeconds>0&&!(state.flags&0x800))runtime.transition(Math.fround(state.transitionSeconds));
 }else{
  resetNativeTaskChannel(manager.primary);resetNativeTaskChannel(manager.override);manager.flags&=0xffbf;
  runtime.resolveAnimationPair(state.primary);success=false;
 }
 manager.flags=manager.graphHandle!==-1&&manager.graphHandle!==0xffffffff&&success?manager.flags|64:manager.flags&0xffbf;
 return success;
}
//22D750. Compatibility is the native graph skeleton count vs render-model
// node count check22D6F0; absent render model skips that check.
export function bindNativeGraphManager(manager,{graphHandle,renderModelHandle,graphNodeCount,renderNodeCount,useTls},runtime){
 if(![graphHandle,renderModelHandle].every(Number.isInteger)||typeof useTls!=='boolean')throw Error('Native graph binding context required');
 const absent=n=>n===-1||n===0xffffffff;
 let compatible=true;
 if(!absent(renderModelHandle)){
  if(!absent(graphHandle)&&![graphNodeCount,renderNodeCount].every(Number.isInteger))throw Error('Native graph/model node counts required');
  compatible=!absent(graphHandle)&&((graphNodeCount<<16)>>16)===renderNodeCount;
 }
 if(compatible){
  if(manager.kind!==0)throw Error('Native manager descriptor registration required');
  const fresh=initializeNativeGraphManager(manager.ownerDatum);
  manager.graphHandle=graphHandle>>>0;manager.graphTag=absent(graphHandle)?null:graphHandle&65535;
  manager.previousRoute=route(manager);assignRoute(manager,fresh);
  manager.flags=useTls?manager.flags|2:manager.flags&0xfffd;
  resetNativeTaskChannel(manager.primary);resetNativeTaskChannel(manager.override);
  for(const name of ['interpolators','overlays','selections','directional','facial']){
   if(!Array.isArray(manager[name])||manager[name].length!==fresh[name].length)throw Error('Native manager layout required');
   // Preserve object identities held by synchronous callbacks.
   for(let i=0;i<fresh[name].length;i++)Object.assign(manager[name][i],fresh[name][i]);
  }
  runtime.changeState({mode:1,weaponClass:1,weaponType:1,action:1,flags:0xb17,channelFlags:0x1f});
  manager.transitionValues=[0,0];manager.transitionState=1;manager.stateFlags=0;
 }
 manager.flags=compatible?manager.flags|64:manager.flags&0xffbf;
 return compatible;
}
