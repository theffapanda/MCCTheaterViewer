// v9 schedules exact existing corpse bakes; physics and asset inputs are unchanged.
import {deathPreparationKey,currentDeathDescriptors} from './slice/preparation-window.js';
export {deathPreparationKey,playbackPreparationKey,selectPreparationWindow} from './slice/preparation-window.js';
export const CORPSE_AHEAD_TICKS=600;
// One batch fills the native bake slots (NATIVE_CORPSE_BAKE_CONCURRENCY), so
// upcoming corpses bake side by side instead of one per batch.
export const CORPSE_AHEAD_DEATHS=2;
export function selectAheadPreparation(descriptors,frame,prepared,{lookaheadTicks=CORPSE_AHEAD_TICKS,maxDeaths=CORPSE_AHEAD_DEATHS}={}){
 if(frame.playerModels===false)return [];
 const current=currentDeathDescriptors(frame),seen=new Set(current.map(deathPreparationKey));
 const clock=frame.clock,limit=Math.max(0,lookaheadTicks);
 const nearby=descriptors.filter(row=>{const tick=row.preparationClock??row.death.key[0];return tick>=clock-120&&tick<=clock+limit&&!prepared.has(deathPreparationKey(row));}).sort((a,b)=>Math.abs((a.preparationClock??a.death.key[0])-clock)-Math.abs((b.preparationClock??b.death.key[0])-clock));
 for(const row of nearby){const key=deathPreparationKey(row);if(!seen.has(key)){seen.add(key);current.push(row);}}
 return current.filter(row=>!prepared.has(deathPreparationKey(row))).slice(0,Math.max(1,maxDeaths));
}
