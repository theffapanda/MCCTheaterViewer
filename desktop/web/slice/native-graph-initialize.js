import {initializeNativeChannel} from './native-channel-time.js';
//22D658/26DB70, installed kind0 descriptor and382A28 allocation callback.
// Constructor only: graph binding, route selection and random history belong
// to later native operations and must not be inferred from an equipped weapon.
export function initializeNativeGraphManager(ownerDatum){
 if(!Number.isInteger(ownerDatum))throw Error('Native graph owner datum required');
 const component=()=>({initialized:1,allocationIndex:-1,allocationFlags:0,graphHandle:0xffffffff,stringId:-1,animationGraphId:-1,animationId:-1,flags:0,selection:0});
 const manager={ownerDatum:ownerDatum>>>0,kind:0,graphHandle:0xffffffff,flags:0,stateFlags:0,mode:-1,weaponClass:-1,weaponType:-1,action:-1,
  previousRoute:{mode:-1,weaponClass:-1,weaponType:-1,action:-1},
  primary:initializeNativeChannel(),override:initializeNativeChannel(),
  interpolators:Array.from({length:8},()=>({value:0,rate:0,state:0,type:0,allocationFlags:0,allocationIndex:-1})),
  overlays:Array.from({length:3},initializeNativeChannel),
  selections:Array.from({length:7},()=>({...component(),value:0})),
  directional:Array.from({length:5},()=>({...component(),current:[0,0],target:[0,0],extra:[0,0,0,0]})),
  facial:[{...component(),additionalIds:[-1,-1,-1,-1],stateValues:Array(9).fill(0),indices:[-1,-1],values:[0,0,1,0,0]}]};
 const groups=[manager.interpolators,manager.overlays,manager.selections,manager.directional,manager.facial];
 //392F80 then382A28. Allocation bytes are retained by channel resets.
 for(const [group,index,allocation,flags] of [[1,2,2,1],[3,0,3,2],[3,1,3,1],[0,3,0,1],[3,2,4,2],[3,3,4,1],[0,4,1,1],[2,4,5,1],[2,6,5,1],[3,4,7,1]]){
  Object.assign(groups[group][index],{allocationIndex:allocation,allocationFlags:flags});
 }
 return manager;
}
