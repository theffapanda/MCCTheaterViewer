// Film weapon_reload queue events (simulation event type 15, "weapon_reload",
// vtable name getter 0x18008FC08; apply 0x180091694). These are replicated
// REQUESTS (C1), not accepted magazine state.
//
// Apply 0x180091694 (entity = unit; payload bytes field00/01/02, one bit each,
// written by 0x180091594 and read by 0x180091654):
//  * rejected unless the object type is in mask 0x1003 and unit+0x110 bit 2 is clear;
//  * field00 == 0: request unit actions 0x3C/0x38/0x39 to stop (0x38DC80 -> 0x383094);
//  * field01 != 0 (weapon in unit slot +0x262, 0x356388), field02 != 0 (slot +0x263):
//      field00 != 0: stop actions 0x3D/0x3E, call 0x363FCC(weapon, 0) (semantics not traced; not assumed to be a cancel);
//      field00 == 0: unless a magazine is already busy (0x362EA0: magazine state
//      +0x230+m*0x18 in 1..6), 0x368274(weapon) and weapon state 0 (0x36A168), then
//      unit action request 0x379C08(unit, 0x3D) (field01) / 0x3F (field02);
//  * finally 0x18002005C (field00 != 0) or 0x18001FFB0 (field00 == 0) with (field01, field02).
// Accepted reload progress (magazine state/timers, rounds transfer, finish) runs in
// weapon_magazine_update 0x18035F174 and needs unit/weapon/animation state the film
// does not carry; it stays unresolved here.
export function nativeWeaponReloadRequests(replay){
 const records=[],rejected=[];
 for(const e of replay?.events??[]){
  if(e.name!=='weapon_reload')continue;
  const p=e.payload,unit=e.participants?.[0]?.datum??null;
  if(!p||![p.field00,p.field01,p.field02].every(v=>v===0||v===1)||!unit){rejected.push({key:[e.clock,e.order],reason:'payload-or-entity'});continue;}
  records.push(Object.freeze({key:[e.clock,e.order],unitObjectId:unit,playerSlot:e.participants[0].slot??null,field00:p.field00===1,primary:p.field01===1,secondary:p.field02===1,
   unitActions:p.field00===1?[]:[...(p.field01?[0x3D]:[]),...(p.field02?[0x3F]:[])],sourceBit:e.sourceBit??null,source:'film-replicated',rule:'event type 15 apply 0x180091694',
   unresolved:['unit-alive-flag(unit+0x110 bit2)','magazine-busy-state(0x362EA0)','unit-action-acceptance(0x379C08)','reload-progress(0x18035F174)']}));
 }
 records.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 return {schema:'halo3-native-weapon-reload-requests/v1',filmHash:replay?.film?.sha256??null,records,rejected};
}
