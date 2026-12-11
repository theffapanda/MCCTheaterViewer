// Player movement traits (speed, gravity) as halo3.dll b209d845 composes and applies them.
//
// Composition, 1801498D8 (multiplayer only): a stack copy starts from the defaults (traits +0x10 speed 5,
// +0x11 gravity 3; both mean x1), then each layer replaces only its nonzero bytes (1801494BC):
//  base traits      variant vtable +0xD8 = 180202904 -> variant object +0x130 (film wrapper 0x134)
//  engine traits    variant vtable +0xE0, per game engine:
//   CTF     18019DB18: a weapon of multiplayer type 1 ("ctf flag": flag.weapon and assault_bomb.weapon) in any
//           of the unit's four slots (18014B0C4 scans unit +0x268) -> [1846B7760] +0x1BC (wrapper 0x1C0)
//   Oddball 18019FCC8: a weapon of type 2 ("oddball ball") -> [1846B7770] +0x1C0 (wrapper 0x1C4)
//   other engines: their own conditions (hill, VIP, juggernaut, zombie, bomb, leader ...), not ported here
//  powerups         180149A48 (needs the player's powerup timers, player +0x218, which films do not carry)
//  respawn traits   variant object +0x10C (wrapper 0x110) inside the respawn window (not decoded)
// Film wrapper offsets: variant object = wrapper + 4; trait blocks are 0x1C bytes.
//
// Use, biped input builder 1803B92AC (player-driven ground physics, unit +0x4DE == 1):
//  input +0x28 (ground/airborne speed scale) = 1803B9114 = speed multiplier of player +0x20C byte 0
//    (180148F1C) + (player control "full speed multiplier" - 1) x ramp (x1 in multiplayer globals), then
//    x (1 - "stun movement penalty" x unit +0x3A4)
//  input +0x154 (gravity) = globals gravity x gravity multiplier of player +0x20C byte 1 (180148FC4)
//    (x 18037E5DC under a further builder flag, untraced)
// Measured: Standoff bffc84a3, film owner, recorder physics probe: input +0x28 = 0.75 exactly on the move ticks
// after each flag pickup until the tick after the drop (3024-3039, 3101-3117, 3174-3210), 1 elsewhere; the
// variant's CTF carrier block holds speed byte 3.
const f=Math.fround;
// 180148F1C: byte -> multiplier (0 and 5 fall to the default 1).
const SPEED={1:f(0.25),2:f(0.5),3:f(0.75),4:f(0.8999999761581421),6:f(1.100000023841858),7:f(1.25),8:f(1.5),9:f(2),10:f(3)};
// 180148FC4: byte -> multiplier (3 and out of range fall to 1).
const GRAVITY={1:f(0.5),2:f(0.75),4:f(1.5),5:f(2)};
export const nativeTraitSpeed=byte=>SPEED[byte]??f(1);
export const nativeTraitGravity=byte=>GRAVITY[byte]??f(1);
const BLOCK={base:0x134,respawn:0x110,powerups:[0x154,0x170,0x18c]};
// engineType = the film variant's engine index (replay.gameVariant.engineType).
const ENGINE_CARRIER={1:{block:0x1c0,kinds:['flag','bomb'],name:'ctf-carrier'},3:{block:0x1c4,kinds:['ball'],name:'oddball-carrier'}};

function wrapperByte(replay,offset){
 const raw=replay?.gameVariant?.nativeWrapperBytes;if(!raw||typeof raw.hex!=='string'||offset<raw.offset||offset>=raw.offset+raw.hex.length/2)return null;
 const i=(offset-raw.offset)*2;return parseInt(raw.hex.slice(i,i+2),16);
}

// Per life: traits(tick) -> {speed, gravity} multipliers in force for the physics of tick + 1 (the engine
// composes them from the state at the end of `tick`), plus what could not be resolved from the film.
export function playerMovementTraits(replay,track){
 const unresolved=[],engine=replay?.gameVariant?.engineType;
 const pair=(block,name)=>{const s=wrapperByte(replay,block+0x10),g=wrapperByte(replay,block+0x11);if(s===null||g===null){unresolved.push(name+'-bytes-unavailable');return [0,0];}return [s,g];};
 const layer=(value,[s,g])=>[s||value[0],g||value[1]];
 let base=layer([5,3],pair(BLOCK.base,'base'));
 for(const [i,o] of BLOCK.powerups.entries()){const [s,g]=pair(o,'powerup'+i);if(s||g)unresolved.push('powerup-movement-traits');}
 {const [s,g]=pair(BLOCK.respawn,'respawn');if(s||g)unresolved.push('respawn-movement-traits');}
 const carrier=ENGINE_CARRIER[engine];let carried=null,rows=null;
 if(carrier){
  carried=layer(base,pair(carrier.block,carrier.name));
  rows=(replay?.objectives?.carriers?.[track?.datum]??[]).slice().sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 }else unresolved.push('engine-movement-traits-untraced:'+engine);// e.g. slayer leader, hill, VIP, zombie layers
 const value=([s,g])=>({speed:nativeTraitSpeed(s),gravity:nativeTraitGravity(g)});
 const plain=value(base),held=carried?value(carried):plain;
 const holds=t=>{if(!rows?.length)return false;let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(rows[m].key[0]<=t)lo=m+1;else hi=m;}const r=rows[lo-1];return !!r&&r.kinds.some(k=>carrier.kinds.includes(k));};
 const at=t=>carried&&holds(t)?held:plain;
 return {at,unresolved:[...new Set(unresolved)],base:plain,carrier:carried?held:null,source:'1801498D8 / 1803B92AC'};
}
