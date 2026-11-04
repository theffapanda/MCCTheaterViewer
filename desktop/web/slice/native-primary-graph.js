import {resetNativeTaskChannel} from './native-channel-time.js';
const valid=c=>!!c?.initialized&&c.graphHandle!==-1&&c.graphHandle!==0xffffffff&&c.animationId>=0;
// 22E044. The manager's override (+34) advances instead of primary (+0).
// Advance callbacks are synchronous; inspect the mutated override afterwards.
export function advanceNativePrimaryGraph(manager,runtime){
 const primary=manager.primary,override=manager.override;
 let active=false;
 if(manager.graphHandle!==-1&&manager.graphHandle!==0xffffffff&&!(manager.flags&1)){
  const selected=valid(override)?override:primary;
  if(valid(selected))active=!!runtime.advanceChannel(selected);
 }
 if(valid(override)&&((override.stateFlags&6)||!(override.flags&1)||(override.stateFlags&5))){
  const flags=runtime.resolveChannelAsset(override).sharedFlags;
  if(!Number.isInteger(flags))throw Error('Native animation shared flags required');
  if(!(flags&2)){runtime.beginTransition(Math.fround(8/30));active=true;}
  resetNativeTaskChannel(override);
  if(valid(primary)){
   if(primary.flags&1)primary.stateFlags&=0xfe;
   active=true;
  }
 }
 return active;
}
