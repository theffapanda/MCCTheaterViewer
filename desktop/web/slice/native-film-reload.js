// halo3.dll 91694. This applies film inputs to a native state executor. The
// event's return value means it was consumed, not that a reload was accepted.
export function applyNativeFilmReload({payload,reference},runtime){
 if(!payload||![payload.field00,payload.field01,payload.field02].every(v=>Number.isInteger(v)&&v>=0&&v<=255))throw Error('Native three-byte reload payload required');
 if(!Number.isInteger(reference))throw Error('Native event reference required');
 const invalid=d=>d===-1||d===0xffffffff;
 if(invalid(reference))return false;
 const unit=runtime.resolveReference(reference);if(invalid(unit))return false;
 const header=runtime.unitHeader(unit);
 if(!Number.isInteger(header.type)||!Number.isInteger(header.flags110))throw Error('Native unit header required');
 if(!((1<<(header.type&31))&0x1003)||(header.flags110&4))return false;
 const cancel=payload.field00!==0;
 const cancelTask=type=>{
  const task=runtime.findTask(unit,type);
  if(task!==null)runtime.cancelTask(unit,task,true);
 };
 if(!cancel)for(const type of [0x3c,0x38,0x39])cancelTask(type);
 for(let slot=0;slot<2;slot++){
  if(!payload[slot?'field02':'field01'])continue;
  const weapon=runtime.equippedWeapon(unit,slot);
  if(cancel){
   // The installed binary uses 3D/3E in BOTH branches.
   cancelTask(0x3d);cancelTask(0x3e);
   if(!invalid(weapon))runtime.cancelReload(weapon,false);
  }else{
   // The secondary preflight queries magazine1, but requests task3F (mag0).
   if(!invalid(weapon)&&!runtime.magazineActive(weapon,slot)){
    runtime.resetWeapon(weapon);runtime.setWeaponState(weapon,0,true);
   }
   runtime.requestTask(unit,slot?0x3f:0x3d);
  }
 }
 runtime.notifyReload(unit,cancel,payload.field01,payload.field02);
 return true;
}
