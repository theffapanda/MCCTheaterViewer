import {nativeTaskActive,finishNativeTask} from './native-task-state.js';
import {advanceNativePrimaryGraph} from './native-primary-graph.js';
import {updateNativeGraphComponents} from './native-graph-components.js';
import {advanceNativeChannel} from './native-channel-update.js';
export {resetNativeTaskChannel} from './native-channel-time.js';
const valid=c=>!!c?.initialized&&c.graphHandle!==-1&&c.graphHandle!==0xffffffff&&c.animationId>=0;
const running=c=>valid(c)&&!!(c.flags&1)&&!(c.stateFlags&5);
// 382F00: category notification receives zero, action notification receives
// the event mask. Re-read type after the category callback can replace it.
export function dispatchNativeTaskEvents(task,mask,runtime){
 if(!task||!nativeTaskActive(task))return;
 const callback=runtime.categoryEvents(task.motorType,task.category);
 if(callback)callback(task,0);
 if(task.type!==-1&&task.type!==0xffffffff)runtime.actionEvents(task.type,mask);
}
// 399FFC, after graph advancement. Callbacks are synchronous and channel
// objects remain mutable: a replaced action must survive old-action cleanup.
export function updateNativeTaskChannels(unit,manager,runtime){
 if(!Array.isArray(unit.tasks)||unit.tasks.length!==4||!Number.isInteger(manager.flags)||!Number.isInteger(unit.objectType))throw Error('Native graph/task context required');
 let active=false;
 for(let slot=0;slot<4;slot++){
  if(slot>0&&(manager.flags&1))continue;
  const channel=runtime.channel(slot),task=unit.tasks[slot];
  if(!valid(channel))continue;
  const identity=channel.stringId;
  if(slot!==1&&nativeTaskActive(task)&&channel.pendingEvents)dispatchNativeTaskEvents(task,channel.pendingEvents,runtime);
  if(channel.stateFlags&2){
   if(nativeTaskActive(task))finishNativeTask(task,channel,runtime);
   if(slot===1){
    runtime.resetChannel(channel);
    if((1<<(unit.objectType&31))&0x1003){
     if(!Number.isInteger(unit.animationFlags))throw Error('Native unit animation flags required');
     unit.animationFlags&=0xfdff;runtime.secondaryFinished();
    }
   }else if(slot>=2&&channel.stringId===identity){
    const current=runtime.channel(slot);
    if(![8,9,0x6c,0x2a8].includes(current.stringId)){
     runtime.resetChannel(channel);
     if(unit.objectType!==1)runtime.transition(Math.fround(slot===2?8/30:4/30));
    }
   }
  }
  active=running(channel)||active;
 }
 return active;
}
// Preserve native22E044 ->22F9D0 -> task completion order. These two graph
// routines require resolved native graph/channel context from the caller.
export function advanceNativeTaskGraph(unit,manager,runtime){
 if(!runtime.advanceChannel)runtime={...runtime,advanceChannel:c=>advanceNativeChannel(c,runtime.simulationDelta,runtime.channelUpdateRuntime(c))};
 let active=false;
 if(manager.graphHandle!==-1&&manager.graphHandle!==0xffffffff&&!(manager.flags&1)){
  active=runtime.advanceGraph?!!runtime.advanceGraph():advanceNativePrimaryGraph(manager,runtime);
  active=(runtime.updateGraphTimers?!!runtime.updateGraphTimers():updateNativeGraphComponents(manager,runtime))||active;
 }
 return updateNativeTaskChannels(unit,manager,runtime)||active;
}
