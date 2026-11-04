// CHUD crosshair colour (docs/hud-crosshair-autoaim-trace-2026-10-27.md). The crosshair widget uses
// the chud_crosshair shader with external input A = 13 "autoaim": scalar >= 1 -> colour output B
// ("crosshair enemy"), <= -1 -> C ("crosshair friendly"), otherwise A ("crosshair normal").
//  input 13         halo3.dll 0x1802CEF20 (tag_test 0x1409517C9): user +0x474 bit 0 ? -1 : user +0x42C
//  state builder    0x1802CC66D: user +0x42C = unit +0x224
//  target pass      0x1802CDCDC: target = unit +0x21C, skipped when unit +0x238 bit 0; a biped,
//                   vehicle or creature target (type mask 0x1003) sets +0x474 bit 0 when friendly
//                   (0x180199B84 -> in MP !engine vtable +0x168 hostility, game-mode-state.js)
//  unit block       unit +0x218..+0x23B = unit_control +0x5C.. (0x180350FE4) = player action +0x58..
//                   (0x1800E8F6D) = the film action's aim-assist targeting (decoder 0x18004F4B1 ->
//                   0x18013AF5C): +4 target datum, +0xC channel A = dequantize(q, 0, 1, 4 bits),
//                   +0x20 flags (4 bits). No targeting record leaves the target NONE and channel A 0.
//                   +0 is the target's player (4-bit index -> player datum, 0x1800E5E28). The +4 object
//                   datum is in the recording machine's object table, not the tracks' lifetime ids, so
//                   the target unit's team is read through that player. On six reference films a
//                   full channel A names an enemy player in 99.9% of records. A target without a
//                   player (vehicle, crate) has game team -1, which the common rule calls hostile.
import {nativeDequantizeReal} from './native-film-accessors.js';
import {playerTimeline} from './player-timeline.js';

const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
const targetingSlots=new WeakMap();
// Remote commands can omit aim assist entirely. An absent block is authoritative
// for the recording machine, but cannot rule out a target for a remote player.
export function needsCrosshairReconstruction(replay,track,state){
 if(state?.targetingPresent||!state?.actionKey||!Number.isInteger(track?.slot))return false;
 const options=replay?.gameOptions,player=options?.players?.find(p=>p.index===track.slot);
 if(options?.localMachineIdentifier&&player?.machineIdentifier)
  return player.machineIdentifier!==options.localMachineIdentifier;
 const frames=replay?.playerInputFrames;
 if(!Array.isArray(frames))return false;
 let slots=targetingSlots.get(frames);
 if(!slots){slots=new Set();for(const frame of frames)for(const action of frame.actions||[])if(action.targeting?.present)slots.add(action.player);targetingSlots.set(frames,slots);}
 return !slots.has(track.slot);
}
// The followed unit's last applied action at [clock, order] within its life (unit_control persists
// between actions).
export function filmActionAt(frames,track,clock,order=Infinity){
 if(!Array.isArray(frames)||!frames.length||!Number.isInteger(track?.slot))return null;
 return playerTimeline(frames,track).at(clock,order);
}
// {value, state: 'enemy'|'friendly'|'normal'|'unresolved', ...} for the followed track.
export function nativeCrosshairState({frames,track,clock,order=Infinity,tracks=[],hostile=null}){
 const found=filmActionAt(frames,track,clock,order),t=found?.action?.targeting;
 const channelA=t?.present&&Number.isInteger(t.channelA)?nativeDequantizeReal(t.channelA,0,1,4,false):0;
 const target=t?.present&&Number.isInteger(t.targetDatum)&&t.targetDatum!==0xffffffff?t.targetDatum>>>0:null;
 const flags=t?.present?t.flags|0:0;
 const base={channelA,target,flags,targetingPresent:!!t?.present,actionKey:found?.key??null,source:found?'film action targeting':'no film action'};
 let friendly=false;
 const targetPlayer=t?.present&&t.objectPresent&&Number.isInteger(t.objectDatum)?t.objectDatum:null;
 if(target!==null&&!(flags&1)&&targetPlayer!==null){
  const key=[Math.floor(clock),order];
  const other=tracks.find(x=>x.slot===targetPlayer&&before(x.start,key)&&(!x.end||!before(x.end,key)));
  if(!other)return {...base,targetPlayer,value:null,state:'unresolved',reason:'target-player-has-no-live-unit'};
  if(typeof hostile!=='function')return {...base,targetPlayer,value:null,state:'unresolved',reason:'hostility-rule-unavailable'};
  const h=hostile(track.team,other.team);
  if(h?.hostile==null)return {...base,targetPlayer,value:null,state:'unresolved',reason:h?.reason??'hostility-unresolved'};
  friendly=!h.hostile;base.targetPlayer=targetPlayer;
 }
 const value=friendly?-1:channelA;
 return {...base,value,friendly,state:value>=1?'enemy':value<=-1?'friendly':'normal'};
}
