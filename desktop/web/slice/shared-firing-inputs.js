// Identity shared by projectile, heat and lighting consumers. A shot's `slot`
// names its player; event14.weaponSlotPlusOne names the weapon inventory slot.
export function recordedFiringInputs(replay){
 const slots=new Map((replay?.events||[]).filter(e=>e.type===14&&Number.isInteger(e.payload?.weaponSlotPlusOne)).map(e=>[e.clock+'|'+e.order+'|'+e.sourceBit,e.payload.weaponSlotPlusOne-1]));
 return (replay?.shots||[]).map(s=>Number.isInteger(s.weaponSlot)?s:{...s,weaponSlot:slots.get(s.clock+'|'+s.order+'|'+s.sourceBit)??null});
}
export function weaponSlotForShot(shot,track){
 if(Number.isInteger(shot.weaponSlot))return shot.weaponSlot>=0&&shot.weaponSlot<4?shot.weaponSlot:null;
 const rows=track?.inventory||[],clock=shot.clock,order=shot.order??Infinity;let lo=0,hi=rows.length;
 while(lo<hi){const mid=(lo+hi)>>1,k=rows[mid].key;if(k[0]<clock||k[0]===clock&&k[1]<=order)lo=mid+1;else hi=mid;}
 const row=rows[lo-1],slots=[...new Set([row?.primary,row?.secondary])].filter(s=>Number.isInteger(s)&&s>=0&&s<4&&row.weapons?.[s]?.tagIndex===shot.weaponTagIndex);
 return slots.length===1?slots[0]:null;
}

// Weapon item/power imports (halo3.dll b209d845). Weapon import handler 18036177C, item
// state = weapon object +0x15D (1 held by a unit, 2 dropped, 3 stowed), flags word +0x170
// bit 5 = turned on:
//  ready 0x26 (180361A07) = state 1; stowed 0x3DF (180361F56) = state 3;
//  turned_on 0x210 (180361889) = state != 3 && !(state 1 && !bit5) && age < 1;
//  turning_on 0x211 (180361A1C) = state 1 && !bit5 && age < 1;
//  age 0x21F (180361E52, 18036B14C); weapon_battery_empty 0x24F (180361EF2) = age >= 1.
// Equip 1803AFBE8 -> weapon ready 180362598 (1803AFDF8) clears bit 5 and loads +0x186 =
// min(255, 1800F3A88(TurnOnTime, definition +0x19C)) unless its skip argument is set (the
// stopped switch 1803B02D0 and the empty-handed equip 1803DFBE4 pass 1; the put-away and
// forced-switch paths 1803B0324/1803B0198 pass 0). The weapon update 18035F828
// (18035FA84..FABA) runs after its unit in the same tick, decrements a non-zero +0x186 and
// sets bit 5 once it reads zero: an equip in tick E is turned on from tick E + N.
// These feed the energy sword blade (turned_on -> blade_activate/blade_effects, turning_on
// -> turning_on_effects, stowed -> color_*, weapon_battery_empty -> detail_map).
// 1800F3A88: float32 seconds * 60, rounded half away from zero.
function nativeSecondsToTicks(seconds){const v=Math.fround(Math.fround(seconds)*60);return Math.trunc(v+(v>=0?.5:-.5));}
export function weaponTurnOnTicks(definition){const s=definition?.TurnOnTime;return Number.isFinite(s)?Math.max(0,Math.min(255,nativeSecondsToTicks(s))):null;}
// input {itemState:'held'|'stowed'|'ground', equipTick, instantEquip, age}. Unknown pieces
// are left out (listed in unresolved) so callers can tell them apart from a real zero.
export function weaponItemImports(input,{definition,tick}={}){
 const state=input?.itemState;if(!state)return null;
 const age=Number.isFinite(input.age)?Math.max(0,Math.min(1,input.age)):null,charged=age===null?null:age<1,out={unresolved:[]};
 if(age!==null){out.age=age;out.weapon_battery_empty=age>=1?1:0;}else out.unresolved.push('weapon-age');
 if(state==='stowed')return Object.assign(out,{ready:0,stowed:1,turned_on:0,turning_on:0});
 if(state==='ground'){Object.assign(out,{ready:0,stowed:0,turning_on:0});if(charged!==null)out.turned_on=charged?1:0;return out;}
 if(state!=='held')throw Error('Unknown weapon item state '+state);
 out.ready=1;out.stowed=0;let on=null;
 if(input.instantEquip===true)on=true;
 else{const n=weaponTurnOnTicks(definition);
  if(n===null)out.unresolved.push('weapon-turn-on-time');
  else if(!Number.isFinite(input.equipTick)||!Number.isFinite(tick))out.unresolved.push('weapon-equip-tick');
  else on=Math.floor(tick)>=input.equipTick+n;}
 if(on!==null&&charged!==null){out.turned_on=on&&charged?1:0;out.turning_on=!on&&charged?1:0;}
 return out;
}

// Native weapon imports used by both material emission and attachment lights.
// Absent state stays absent so callers can distinguish it from a real zero.
// context {definition (weapon tag data), tick} resolves the item/power imports of an
// input that names its itemState (weaponItemImports above).
export function weaponLightingImports(input,context={}){
 // Base object handler 180348721..872F -> 1803488A1 returns one for
 // electrical_power (0x2D8), including a weapon's TurnOffWith dependency.
 const imports=new Map([['electrical_power',1]]);
 const item=weaponItemImports(input,context);
 if(item)for(const name of ['age','weapon_battery_empty','ready','stowed','turned_on','turning_on'])if(Number.isFinite(item[name]))imports.set(name,item[name]);
 for(const name of ['heat','age','turned_on','turning_on','electrical_power','active_camouflage','flashlight_intensity'])if(Number.isFinite(input?.[name]))imports.set(name,input[name]);
 for(const [index,name]of ['primary_charged','secondary_charged'].entries())if(Number.isFinite(input?.triggers?.[index]?.fraction))imports.set(name,input.triggers[index].fraction);
 // primary_ammunition: the primary magazine's rounds loaded over its RoundsLoadedMaximum (weapon tag Magazines[0]). The Covenant
 // carbine's 'ammo' function imports it and drives carbine_display / carbine_switch meter_value; with it absent the meter read 0
 // (an always-empty display). Battery weapons (RoundsLoadedMaximum 0) have no magazine fraction and stay absent.
 const capacity=context.definition?.Magazines?.[0]?.RoundsLoadedMaximum;
 if(Number.isFinite(input?.loaded)&&Number.isFinite(capacity)&&capacity>0)imports.set('primary_ammunition',Math.max(0,Math.min(1,input.loaded/capacity)));
 return imports;
}
