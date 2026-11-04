const uint32=value=>Number.isInteger(value)&&value>=0&&value<=0xffffffff;
const controls=value=>Number.isSafeInteger(value)&&value>=0&&value<=0x3ffffffff;
// E7C68 runs before E7EFC and E8DD8. Player+38/+40 retain input history;
// player+4 bits4..7 suppress each action nibble until the held input releases.
// This changes command edge flags, never requested/accepted zoom.
export function filterNativePlayerCommand(player,command){
 if(!controls(player.controls)||!controls(command.controls)||![player.actionFlags,player.flags,command.actionFlags].every(uint32))throw Error('Native player input history and command required');
 const mask=0xf0800074n,original=BigInt(command.controls),old=BigInt(player.controls);
 const result={...command,controls:Number(original&~(old&mask)&0x3ffffffffn)};
 player.controls=Number((old&0x30f7fff8bn)|(original&mask));
 const previous=player.actionFlags;
 let flags=(command.actionFlags&~(previous&0x10000))>>>0;
 player.actionFlags=((previous&~0x10000)|(command.actionFlags&0x10000))>>>0;
 for(const bit of [0,4,8,12]){
  const held=!!(flags&(1<<bit)),wasHeld=!!(previous&(1<<bit));
  flags=(held&&!wasHeld?flags|(1<<(bit+2)):flags&~(1<<(bit+2)))>>>0;
  flags=(!held&&wasHeld?flags|(1<<(bit+3)):flags&~(1<<(bit+3)))>>>0;
  player.actionFlags=(held?player.actionFlags|(1<<bit):player.actionFlags&~(1<<bit))>>>0;
  const suppression=1<<(4+bit/4);
  if(player.flags&suppression){
   flags=(flags&~(15<<bit))>>>0;
   if(!held)player.flags=(player.flags&~suppression)>>>0;
  }
 }
 result.actionFlags=flags;return result;
}
// E4D13..E4D33, after all earlier command-phase gates and context handlers.
// The generation byte is UNIT+20C (r13), not player+20C. This only authorizes
// E8DD8's request write; 34F243's later unit update still decides acceptance.
export function nativeCommandMatchesUnit(command,unitContextId){
 if(![0,1].includes(command.context)||!Number.isInteger(unitContextId)||unitContextId<0||unitContextId>255||command.context===1&&(!Number.isInteger(command.contextId)||command.contextId<0||command.contextId>=16))throw Error('Native command and unit context required');
 return command.context===1&&command.contextId===unitContextId;
}
// Weapon/control fields of E8DD8 ->350ED4. The caller has already applied the
// E444C guards and E7EFC gameplay context. Desired slots do not equip weapons;
// the subsequent unit action update starts and completes those switch tasks.
export function applyNativePlayerWeaponCommand(unit,command){
 const short=v=>Number.isInteger(v)&&v>=-32768&&v<=32767;
 const byte=v=>Number.isInteger(v)&&v>=-128&&v<=127;
 if(!controls(command.controls)||!short(command.weaponSet)||!short(unit.weaponSet)||!short(command.grenade)||!short(command.zoom)||!byte(command.weapon1)||!byte(command.weapon2))throw Error('Native player weapon command fields required');
 if(command.weaponSet===unit.weaponSet)unit.desiredSlots=[command.weapon1,command.weapon2];
 if(command.grenade!==-1)unit.requestedGrenade=(command.grenade<<24)>>24;
 unit.requestedZoom=(command.zoom<<24)>>24;
 unit.controls=Number(BigInt(command.controls)|0x10000n);
}

// E816A..E81F4 inside E7EFC, after interaction handling and before seat/melee
// handling. A reload action edge becomes a control bit only for an equipped
// weapon. Preserve synchronous lookup order; earlier context may change hands.
export function translateNativeReloadCommand(command,equippedWeapon){
 if(!controls(command.controls)||!uint32(command.actionFlags))throw Error('Native gameplay command required');
 const present=w=>w!==null&&w!==undefined&&w!==-1&&w!==0xffffffff;
 if(command.actionFlags&0x4000){
  if(present(equippedWeapon(0))){
   command.controls=Number(BigInt(command.controls)|0x40000000n);
   command.actionFlags=(command.actionFlags&~0x4004)>>>0;
  }
 }
 if(command.actionFlags&0x40){
  if(present(equippedWeapon(1))){
   command.controls=Number(BigInt(command.controls)|0x80000000n);
   command.actionFlags=(command.actionFlags&~0x40)>>>0;
  }
 }
 return command;
}
