// Native task entries are 0x1C bytes. category(+0) and motorType(+8) are
// dispatch-table selectors, NOT object datums. Four entries belong to a unit.
const invalid=n=>n===-1||n===0xffffffff;
// Successful399BDC after347CB8 zeroes each allocated block. Only call at the
// actual native object creation boundary, never at pickup or first observation.
export function initializeNativeTasks(count){
 if(count!==4)throw Error('Native unit descriptor must declare four task entries');
 return Array.from({length:count},()=>({category:-1,type:-1,motorType:-1,cancelling:0,channelMask:0,active:0}));
}
export function nativeTaskActive(task){return !invalid(task.category)&&!invalid(task.motorType)&&task.active!==0;}
// 382FA4. Completion is distinct from cancellation and action-predicate expiry.
// Category callbacks can veto completion; action callbacks observe the already
// invalidated task. The active byte is deliberately retained by native code.
export function finishNativeTask(task,channel,runtime){
 const callback=runtime.categoryFinish(task.motorType,task.category);
 let allowed=!nativeTaskActive(task)||task.category!==0;
 if(callback)allowed=!!callback(task);
 if(!allowed)return false;
 if(channel?.initialized&&!invalid(channel.graphHandle)&&channel.animationId>=0){
  const asset=runtime.resolveChannelAsset(channel),count=asset.frameCount??asset.AnimationData?.FrameCount;
  if(!Number.isInteger(count)||count<1||!Number.isFinite(channel.frame))throw Error('Native completion requires channel frame metadata');
  // 26B14C clears looping and marks the terminal frame before the caller stops it.
  channel.flags&=0xfffc;
  if(channel.frame>=count-1)channel.stateFlags|=6;
  channel.stateFlags|=5;
 }
 const type=task.type;
 Object.assign(task,{category:-1,type:-1,motorType:-1,channelMask:0,cancelling:0});
 if(!invalid(type))runtime.actionFinish(type);
 return true;
}
// 38D3D4 and38D5DC. Channel flags are the actual animation channel+30,
// not an estimated fraction of a rendered clip. Priorities come from814D10.
export function nativeTaskChannelsReady({tasks,type,channelMask,weaponsReady,playerControlled,channelFlags,priorities}){
 if(!Array.isArray(tasks)||tasks.length!==4||!Array.isArray(channelFlags)||channelFlags.length!==4||!Array.isArray(priorities)||priorities.length!==84||typeof weaponsReady!=='boolean'||typeof playerControlled!=='boolean'||!Number.isInteger(type)||type< -1||!Number.isInteger(channelMask))throw Error('Native task/channel readiness inputs required');
 for(let i=0;i<4;i++){
  const t=tasks[i],flags=channelFlags[i];
  if(!Number.isInteger(flags))throw Error('Native channel flags required');
  if(!nativeTaskActive(t)||!(t.channelMask&channelMask)||t.category===0)continue;
  const existing=t.type>>>0;
  if(existing<=83){
   const f=priorities[existing].flags;
   if(!(f&8)||(f&16)&&weaponsReady||playerControlled&&weaponsReady&&(flags&16))continue;
  }
  if(invalid(t.type))continue;
  if(type===-1)return false;
  if(type>=84||t.type>=84)continue;
  const a=priorities[t.type],b=priorities[type];
  if((a.flags&4)&&(flags&16))continue;
  if(a.priority>b.priority)return false;
  if(a.priority<b.priority)continue;
  if(!(b.flags&1)||(a.flags&2)&&(flags&1))return false;
 }
 return true;
}
// 383094, including the reentrant cancellation guard at+0C. Native leaves
// active+1A untouched when it invalidates category/type/motorType.
export function cancelNativeTask(task,force,runtime){
 if(typeof force!=='boolean')throw Error('Native task cancellation flag required');
 if(!task.cancelling){
  const callback=runtime.categoryCancel(task.motorType,task.category);
  task.cancelling=1;
  if(callback)callback(task);
  if(!invalid(task.type))runtime.actionCancel(task.type);
  if(force)runtime.resetChannel(task);
  task.category=-1;task.type=-1;task.motorType=-1;task.channelMask=0;task.cancelling=0;
 }else if(force)runtime.resetChannel(task);
}
// 38DB6C: cancel overlapping channels in slot order, then install the task.
export function installNativeTask(tasks,{slot,retainMask,channelMask,category,type,motorType},runtime){
 if(!Array.isArray(tasks)||tasks.length!==4||![slot,retainMask,channelMask,category,type,motorType].every(Number.isInteger)||slot<0||slot>=4)throw Error('Four native task entries and native allocation arguments required');
 channelMask&=0xffff;
 for(let i=0;i<4;i++)if(nativeTaskActive(tasks[i])&&(tasks[i].channelMask&channelMask))runtime.cancel(tasks[i],!(retainMask&(1<<i)));
 const task=tasks[slot];Object.assign(task,{category,type,motorType,active:invalid(category)||invalid(motorType)?0:1,channelMask,cancelling:0});
 return task;
}
// 379B30: an action predicate failing invalidates ONLY type(+4). Category
// completion and animation-channel cleanup are separate native updates.
export function updateNativeTaskActions(tasks,runtime){
 let any=false;
 for(const task of tasks)if(nativeTaskActive(task)&&!invalid(task.type)){
  const predicate=runtime.actionPredicate(task.type);
  if(predicate){if(predicate(task.type))any=true;else task.type=-1;}
 }
 return any;
}
