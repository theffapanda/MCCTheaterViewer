// 34EEF8..34F0A4: the weapon portion of the unit action update. Callbacks run
// synchronously: switching can alter the other hand and reload can clear zoom.
// The grenade portion follows this function before the zoom acceptance test.
export function updateNativeUnitWeaponActions(unit,context,runtime){
 const integer=Number.isInteger;
 if(![context.definitionFlags,unit.damageFlags,unit.objectFlags,unit.playerDatum].every(integer))throw Error('Native unit action gates required');
 if(context.definitionFlags&0x100||unit.damageFlags&4)return false;
 if(unit.objectFlags&0x800){runtime.requestAction(47);runtime.requestAction(46);}
 else{
  if(!integer(context.tick)||!Array.isArray(unit.equippedSlots)||unit.equippedSlots.length!==2||!Array.isArray(unit.desiredSlots)||unit.desiredSlots.length!==2||!Array.isArray(unit.weaponLastUsed)||unit.weaponLastUsed.length!==4)throw Error('Native weapon selection state required');
  for(let hand=0;hand<2;hand++){
   const equipped=unit.equippedSlots[hand],desired=unit.desiredSlots[hand];
   if(![equipped,desired].every(v=>integer(v)&&v>=-1&&v<4))throw Error('Native weapon slot required');
   if(equipped!==-1)unit.weaponLastUsed[equipped]=context.tick;
   if(desired===equipped)continue;
   if(!integer(context.simulationType)||!integer(context.simulationState))throw Error('Native simulation mode required');
   let force=false;
   if(context.simulationType===2&&context.simulationState===4){
    force=unit.playerDatum===-1||unit.playerDatum===0xffffffff;
    if(!force){if(typeof context.isLocalPlayer!=='boolean')throw Error('Native player machine ownership required');force=!context.isLocalPlayer;}
   }
   runtime.requestSwitch({type:54+hand,force,cancelChannels:force,skipAnimation:false});
  }
 }
 const controls=()=>{if(!Number.isSafeInteger(unit.controls)||unit.controls<0)throw Error('Native unit controls required');return BigInt(unit.controls);};
 if(controls()&0xc0000000n){
  const primary=!!(controls()&0x40000000n)&&runtime.requestAction(61);
  // The primary callback may change the control word before secondary reload.
  const secondary=!!(controls()&0x80000000n)&&runtime.requestAction(63);
  if(unit.playerDatum!==-1&&unit.playerDatum!==0xffffffff&&(primary||secondary))runtime.reloadNotification(!!primary,!!secondary);
 }
 return true;
}
