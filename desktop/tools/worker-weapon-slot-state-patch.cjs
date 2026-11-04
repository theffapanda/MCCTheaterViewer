'use strict';

// The source for the packaged film worker is absent from this checkout. Patch
// its inventory merge to follow the native client's per-slot weapon state.
//
// halo3_tag_test.exe / MCC halo3.dll:
//  - The unit keeps one replicated state per weapon slot at unit+0x340+slot*8:
//    {u16 rounds0, u16 rounds1, float age}. Only the weapon-state group
//    (unit bits 22+slot) writes it (0x140A66E50).
//  - object_new zero-fills every new object (memset at 0x140A46548), so the
//    buffer starts at rounds 0/0 and age 0.
//  - A replicated weapon definition creates the weapon and applies that slot
//    buffer to it (0x140A66F10 -> 0x140A562D0; dll 0x18035D27C writes weapon
//    age +0x190/+0x18C from unit+0x344+slot*8).
// A weapon whose state group never arrives therefore carries the buffer's
// last value (age 0, battery 100% for a fresh unit), not an unknown.
const before = `function mergeInventory(previous,delta,map){
 const next={...previous,...delta,weapons:{...previous?.weapons}};
 for(const [slot,w]of Object.entries(delta.weapons)){
  const old=next.weapons[slot];
  next.weapons[slot]={...(w.ordinal!==undefined&&w.ordinal!==old?.ordinal?{}:old),...w};
  next.weapons[slot].tagIndex=map.weaponTagIndices?.[next.weapons[slot].ordinal]??null;
 }
 return next;
}`;
const after = `// Native unit slot state: zeroed with the unit (object_new memset 0x140A46548),
// written only by weapon-state groups (0x140A66E50), applied to each weapon a
// definition places in the slot (0x140A66F10 -> 0x140A562D0).
const UNIT_SLOT_STATE_BASELINE=Object.freeze({loaded:0,reserve:0,channel2:0,age:0,batteryPercent:100});
function mergeInventory(previous,delta,map){
 const slotState={...(previous?.nativeSlotState||{0:UNIT_SLOT_STATE_BASELINE,1:UNIT_SLOT_STATE_BASELINE,2:UNIT_SLOT_STATE_BASELINE,3:UNIT_SLOT_STATE_BASELINE})};
 const next={...previous,...delta,weapons:{...previous?.weapons},nativeSlotState:slotState};
 for(const [slot,w]of Object.entries(delta.weapons)){
  const old=next.weapons[slot];
  const received=w.channel2!==undefined;
  if(received)slotState[slot]={loaded:w.loaded,reserve:w.reserve,channel2:w.channel2,age:w.age,batteryPercent:w.batteryPercent};
  next.weapons[slot]={...(w.ordinal!==undefined&&w.ordinal!==old?.ordinal?{}:old),...w,...slotState[slot],
   stateSource:received?'received':w.ordinal!==undefined&&w.ordinal!==old?.ordinal?'unit-slot-state-applied':old?.stateSource??'unit-slot-state-applied'};
  next.weapons[slot].tagIndex=map.weaponTagIndices?.[next.weapons[slot].ordinal]??null;
 }
 return next;
}`;

function patchWorkerWeaponSlotState(input) {
  const eol = input.includes('\r\n') ? '\r\n' : '\n';
  let source = input.replaceAll('\r\n', '\n');
  if (!source.includes(after)) {
    const first = source.indexOf(before);
    if (first < 0 || source.indexOf(before, first + before.length) >= 0)
      throw Error('Film worker weapon slot-state patch no longer matches generated source');
    source = source.slice(0, first) + after + source.slice(first + before.length);
  }
  // Preserve event14's actual weapon slot in the shared shot record. Player
  // `slot` cannot distinguish two copies of the same dual-wielded weapon.
  const shotBefore='weaponTagIndex:fire?.weaponDefinition?.tagIndex??null,barrel:fire?.barrel??null,',
    shotAfter='weaponTagIndex:fire?.weaponDefinition?.tagIndex??null,weaponSlot:Number.isInteger(fire?.weaponSlotPlusOne)?fire.weaponSlotPlusOne-1:null,barrel:fire?.barrel??null,';
  if(!source.includes(shotAfter)){
    if(!source.includes(shotBefore))throw Error('Film worker shot weapon-slot patch no longer matches generated source');
    source=source.replace(shotBefore,shotAfter);
  }
  return source.replaceAll('\n', eol);
}

module.exports = {patchWorkerWeaponSlotState};
