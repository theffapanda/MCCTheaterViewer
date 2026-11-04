const valid=c=>!!c?.initialized&&c.graphHandle!==-1&&c.graphHandle!==0xffffffff&&c.animationId>=0;
const s16=n=>(n<<16)>>16;
// Installed815730 motor tables ->382D88 ->3B34B4 ->3DF900. Only these
// motors register category27. Reload request word1 has force byte+1 ==0.
export function dispatchNativeCategory27(motorType,request,start){
 if(!Number.isInteger(motorType)||!Number.isInteger(request.flags))throw Error('Native motor/request flags required');
 if(![0,1,3,4,10].includes(motorType))return 0;
 const result=start({...request,category:27,hand:request.channel,extraMask:0,mode:0xec,force:!!(request.flags&0xff00)});
 return result?2:0;
}
// 38F470. Overlay task allocation can fail, then native attempts the primary
// mode/action route. Readiness and graph-start success are separate decisions.
export function startNativeAnimationTask(unit,manager,request,runtime){
 const {category,type,action,hand,extraMask,force}=request;
 if(![category,type,action,hand,extraMask,request.mode,unit.objectType].every(Number.isInteger)||typeof force!=='boolean'||!Number.isFinite(request.transitionSeconds))throw Error('Native animation task start context required');
 const slot=hand===3?3:2,channel=runtime.channel(slot),transition=Math.fround(request.transitionSeconds);
 let weaponClass=0xec,weaponType=0xec;
 if((1<<(unit.objectType&31))&0x1003){
  if(hand===1||hand===3){
   if(!Number.isInteger(unit.secondaryWeaponType))throw Error('Native secondary weapon type required');
   weaponClass=0x1f4;weaponType=unit.secondaryWeaponType;
  }else if(hand===2&&manager.weaponClass===0x1f4){
   if(!Number.isInteger(unit.primaryWeaponClass))throw Error('Native primary weapon class required');
   weaponClass=unit.primaryWeaponClass;
  }
 }
 const oldAllowsTransition=!valid(channel)||!(runtime.resolveChannelAsset(channel).sharedFlags&2);
 const mode=request.mode===-1||request.mode===0xec||request.mode===manager.mode?0xec:request.mode;
 const extra=s16(extraMask),mask=extra|(mode===0xec?0:1)|(1<<slot);
 if((force||runtime.channelsReady(type,mask))&&runtime.overlayExists({mode,weaponClass,weaponType,action})){
  if(mode!==0xec){runtime.startPrimary({mode,action:0xec,transitionSeconds:0,flags:0x1d,extra:0});runtime.cancelChannels(1,0);}
  let flags=0x1d;
  if(weaponClass===0x1f4||weaponClass===0xec&&runtime.dualWielding())flags=hand===1||hand===3?0x81d:0x41d;
  if(runtime.startOverlay(channel,{weaponClass,weaponType,action,flags})){
   if(transition>0&&oldAllowsTransition&&(!valid(channel)||!(runtime.resolveChannelAsset(channel).sharedFlags&1)))runtime.transition(transition);
   const installed=runtime.installTask({slot,retainMask:1<<slot,channelMask:extra|(1<<slot),category,type});
   if(installed)return installed;
  }
 }
 const primaryMask=(extraMask|1)&0xffff;
 if(!force&&!runtime.channelsReady(type,primaryMask))return null;
 if(!runtime.startPrimary({mode,action,transitionSeconds:transition,flags:0x1d,extra:0}))return null;
 return runtime.installTask({slot:0,retainMask:1,channelMask:s16(primaryMask),category,type});
}
