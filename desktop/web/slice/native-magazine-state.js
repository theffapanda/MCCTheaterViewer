// Exact-build state fragments recovered from halo3.dll. Callers must supply
// native initial state and resolved animation timings; no event-label defaults.
const f=Math.fround,s16=n=>(n<<16)>>16;
function integers(values){if(!values.every(Number.isInteger))throw Error('Native integer state required');}
// 3B079C ->356388 ->362EA0/366354. Task type expires with its selected
// magazine's active state, independently of animation channel completion.
export function nativeReloadActionActive(type,equippedMagazineStates){
 const {equippedSlot,magazineIndex}=nativeReloadTaskRoute(type);
 if(!Array.isArray(equippedMagazineStates)||equippedMagazineStates.length!==2||equippedMagazineStates.some(a=>!Array.isArray(a)||a.some(s=>!Number.isInteger(s))))throw Error('Both native equipped magazine state lists required');
 const state=equippedMagazineStates[equippedSlot][magazineIndex];
 return state!==undefined&&state>=1&&state<=6;
}
// 3633BC. Replicated targets always change; actual rounds change only when
// weapon+17B is zero. Ammo replication does not clear a reload state/timer.
export function applyNativeReplicatedAmmo(magazine,{loaded,reserve,capacity,reserveMaximum,predictionTicks}){
 integers([loaded,reserve,capacity,reserveMaximum,predictionTicks]);
 if(predictionTicks<0||predictionTicks>255)throw Error('Native weapon prediction byte required');
 magazine.replicatedLoaded=Math.min(Math.max(s16(loaded),0),s16(capacity));
 magazine.replicatedReserve=Math.min(Math.max(s16(reserve),0),s16(reserveMaximum));
 if(predictionTicks===0){magazine.loaded=magazine.replicatedLoaded;magazine.reserve=magazine.replicatedReserve;}
}
// 347B88 zeroed allocation followed by35EE44, not a reload/reset initializer.
// Pickup preserves the existing object's state; it must not call this again.
export function initializeNativeMagazine({initialRounds,capacity,reserveMaximum}){
 integers([initialRounds,capacity,reserveMaximum]);
 const loaded=Math.min(initialRounds,capacity),reserve=Math.min(initialRounds-loaded,reserveMaximum);
 return {state:0,loaded,reserve,remainingTicks:0,cooldownTicks:0,transferTicks:0,transferTotalTicks:0,completionOffsetTicks:0,regenerationRemainder:0};
}
// 362F7C: shared reserve is the owner's four inventory slots, including
// holstered weapons with the exact same tag. Pickup never merges the objects.
export function nativeMagazineReserve(weapon,index,ownerInventory,localOnly=false){
 if(!Number.isInteger(index)||!weapon.magazines[index]||!Array.isArray(ownerInventory)||ownerInventory.length!==4)throw Error('Native magazine and four owner inventory slots required');
 let reserve=weapon.magazines[index].reserve;
 if(!localOnly)for(const other of ownerInventory)if(other&&other!==weapon&&other.tagIndex===weapon.tagIndex)reserve+=other.magazines[index].reserve;
 return reserve;
}
// 363040 consumes the current weapon first, then matching inventory slots in
// order. The notifications differ for local and shared depletion.
export function chargeNativeMagazineReserve(weapon,index,amount,ownerInventory,infiniteAmmo,runtime){
 integers([index,amount]);if(typeof infiniteAmmo!=='boolean')throw Error('Native infinite-ammo result required');
 if(nativeMagazineReserve(weapon,index,ownerInventory)<amount)return false;
 let charged=0;
 if(!infiniteAmmo){const m=weapon.magazines[index];charged=Math.min(amount,m.reserve);m.reserve=s16(m.reserve-charged);runtime.notify(weapon);if(charged>0)runtime.dirty(weapon);}
 if(charged<amount)for(const other of ownerInventory)if(other&&other!==weapon&&other.tagIndex===weapon.tagIndex){
  const m=other.magazines[index],take=Math.min(amount-charged,m.reserve);
  if(take>0){m.reserve=s16(m.reserve-take);charged+=take;runtime.notify(other);}
 }
 return true;
}
// 2C1CAC +231968 +F3A88: a resolved animation record, including ordered events.
// Event4 is allow_interruption; event0 is primary_keyframe. First match wins.
export function nativeWeaponAnimationTicks({animation,query,tickRate}){
 integers([query,tickRate]);if(tickRate<=0||tickRate>32767)throw Error('Native simulation tick rate required');
 if(animation===null)return 0;
 if(!animation||!Array.isArray(animation.events))throw Error('Resolved native animation record required');
 integers([animation.frameCount,...animation.events.flatMap(e=>[e.type,e.frame])]);
 const event=type=>animation.events.find(e=>e.type===type)?.frame??-1;
 let frames=animation.frameCount;
 if(query===1){const interrupt=event(4);if(interrupt!==-1)frames=Math.min(frames,interrupt);}
 else if(query===2)frames=event(0);
 else if(query!==0){const primary=event(0);if(primary>0)frames=primary;}
 if(frames===-1)return -1;
 if(frames<=0)return 0;
 const ticks=f(f(frames/30)*tickRate);
 return Math.max(1,s16(Math.trunc(f(ticks+.5))));
}
export function nativeWeaponReloadReady({byte218,byte224,state17c}){
 integers([byte218,byte224,state17c]);return byte218===0&&byte224===0&&state17c<=2;
}
// 36606C consumes a resolved native reserve query; reserve charge is an effect
// for363040, which may target shared storage and is not assumed magazine-local.
export function nativeMagazineTransfer({loaded,reserve,capacity,roundsPerTransfer,magazineFlags,infiniteAmmo,objectFlags15c,weaponTimer,completionOffsetTicks}){
 integers([loaded,reserve,capacity,roundsPerTransfer,magazineFlags,objectFlags15c,weaponTimer,completionOffsetTicks]);
 if(typeof infiniteAmmo!=='boolean')throw Error('Native infinite-ammo result required');
 const before=magazineFlags&1?0:loaded;
 const after=Math.min(capacity,s16(before+(infiniteAmmo?roundsPerTransfer:Math.min(reserve,roundsPerTransfer))));
 return {loaded:after,reserveCharge:!infiniteAmmo&&(objectFlags15c&2)?after-before:null,weaponTimer:Math.max(weaponTimer,completionOffsetTicks),transferTicks:-1,transferTotalTicks:-1};
}
export function nativeReloadTaskRoute(taskType){
 integers([taskType]);if(taskType<0x3d||taskType>0x40)throw Error('Native reload task required');
 return {equippedSlot:taskType>0x3e?1:0,magazineIndex:(taskType-0x3d)%2};
}
// 365EE4 chooses a reload phase before native36A394 initializes its counters.
// weaponReady, reserve and infiniteAmmo are resolved native helper results.
export function nativeReloadStart({state,reloadMode,cooldownTicks,weaponReady,reserve,infiniteAmmo,loaded,capacity}){
 integers([state,reloadMode,cooldownTicks,reserve,loaded,capacity]);
 if(typeof weaponReady!=='boolean'||typeof infiniteAmmo!=='boolean')throw Error('Native reload eligibility results required');
 const next=reloadMode===1?(state===3||state===4?3:2):1;
 if(reloadMode===1&&cooldownTicks>0)return null;
 if(state!==0&&state!==5&&!(state===4&&next===3))return null;
 return weaponReady&&(reserve>0||infiniteAmmo)&&loaded<capacity?next:null;
}
// 36A394. Marker queries are native2C1CAC modes0(total),3(transfer),1(end).
// Their units are already native ticks, not exported clip frame counts.
export function nativeMagazineEnter({state,loaded,timing,chamberSeconds,tickRate}){
 integers([state,loaded]);if(state<0||state>6)throw Error('Unsupported native magazine state');
 let actionCode=null,remainingTicks=-1,transferTicks=-1,completionOffsetTicks=0;
 if(state===1)actionCode=loaded!==0?8:7;
 if(state===2)actionCode=9;
 if(state===3)actionCode=loaded!==0?11:10;
 if(actionCode!==null){
  if(!timing)throw Error('Resolved native animation timing required');
  integers([timing.totalTicks]);remainingTicks=s16(timing.totalTicks);
  if(state!==2){
   integers([timing.transferTicks,timing.endTicks]);transferTicks=s16(timing.transferTicks);
   const end=s16(timing.endTicks);
   if(end>0)completionOffsetTicks=Math.max(0,s16(end-transferTicks));
  }
 }
 if(state===6){
  if(!Number.isFinite(chamberSeconds)||!Number.isInteger(tickRate)||tickRate<=0||tickRate>32767)throw Error('Native chamber time and tick rate required');
  const ticks=f(f(chamberSeconds)*tickRate);remainingTicks=s16(Math.trunc(f(ticks+(ticks>=0?.5:-.5))));
 }
 return {state,remainingTicks,transferTicks,transferTotalTicks:transferTicks,completionOffsetTicks,actionCode};
}
// 35F174, one simulation tick. Helpers execute synchronously against this same
// state, so a transfer precedes the capacity test and reload continuation.
// Do not advance this on render frames or reconstruct initial state from clips.
export function tickNativeMagazine(magazine,definition,weapon,runtime){
 integers([magazine.state,magazine.loaded,magazine.regenerationRemainder,magazine.remainingTicks,magazine.cooldownTicks,magazine.transferTicks,definition.roundsRechargedPerSecond,definition.capacity,definition.flags,weapon.controls,weapon.tickRate]);
 if(weapon.tickRate<=0)throw Error('Native simulation tick rate required');
 let dirty=false;
 if(definition.roundsRechargedPerSecond>0&&magazine.loaded<definition.capacity){
  let add=Math.trunc(definition.roundsRechargedPerSecond/weapon.tickRate);
  magazine.regenerationRemainder=s16(magazine.regenerationRemainder+definition.roundsRechargedPerSecond%weapon.tickRate);
  if(magazine.regenerationRemainder>=weapon.tickRate){add=s16(add+1);magazine.regenerationRemainder=s16(magazine.regenerationRemainder-weapon.tickRate);}
  if(add>0){magazine.loaded=Math.min(definition.capacity,s16(magazine.loaded+add));runtime.ammoChanged();}
  dirty=true;
 }
 for(const name of ['remainingTicks','cooldownTicks','transferTicks'])if(magazine[name]>0){magazine[name]--;dirty=true;}
 if(magazine.state!==0)dirty=true;
 if(magazine.state>=1&&magazine.state<=3){
  magazine.transferTicks=Math.min(magazine.transferTicks,magazine.remainingTicks);
  if(magazine.transferTicks===0)runtime.transfer();
  if(magazine.remainingTicks===0){
   const infinite=runtime.infiniteAmmo(),reserve=runtime.reserve(),previous=magazine.state;
   runtime.enter(previous===1?0:4);
   const fire0=!!(weapon.controls&2)&&runtime.barrelReady(0,true);
   const fire1=!!(weapon.controls&4)&&runtime.barrelReady(1,true);
   if(previous!==1&&(reserve>0||infinite)&&magazine.loaded<definition.capacity&&!(definition.flags&1)&&!fire0&&!fire1&&runtime.repeatReload(magazine.state===4))return dirty;
   runtime.endReload(fire0||fire1);
  }
 }else if(magazine.state===5)runtime.chamber();
 else if(magazine.state===6&&magazine.remainingTicks===0)runtime.enter(0);
 return dirty;
}
// 3661E8. Action0 is an explicit native action reset, not an idle clip choice.
export function endNativeReload(magazine,interrupted,runtime){
 integers([magazine.state]);if(typeof interrupted!=='boolean')throw Error('Native interruption result required');
 if(interrupted||magazine.state!==4)runtime.action(!interrupted&&magazine.state===3?12:0);
 runtime.enter(5);
}
// 366270. Chamber starts only in state0/5 with the native readiness predicate.
export function chamberNativeMagazine(magazine,magazineIndex,definition,runtime){
 integers([magazine.state,magazineIndex,definition.chamberEffect]);
 if(magazine.state!==0&&magazine.state!==5||!runtime.weaponReady())return;
 runtime.effect(definition.chamberEffect,-1,0,0);
 runtime.setWeaponState(magazineIndex+3,false);
 runtime.enter(6);
}
