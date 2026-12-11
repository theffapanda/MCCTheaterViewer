// Native device_machine position -> animation mapping (halo3.dll MCC retail).
//
// * Creation 0x394580..: placement flags (+0x70) bit 3 PositionReversed sets device state
//   +0x15C bit 0; the default position track is set by 0x3956C0(device, "position" 0x86)
//   and the power track by 0x395788(device, "power" 0x87). Track lookup 0x22DD60, else
//   0x22DE1C(mode "any" 0xEC, class "any" 0xEC, label, 0x40): the tag animation named
//   "device:position" (mode any / class any / type any / label position), e.g.
//   cyberdyne brute_target, deadlock_gate_v3.
// * Update 0x393490: when the position channel (+0x1BC) is valid, 0x26B250(channel,
//   state bit0 ? 1-position : position). 0x26B250: frame = clamp(f*(frameCount-1), 0,
//   frameCount-1) with frameCount = animation +0x10, then 0x26B1A0 sets the channel frame.
//   Scripted tracks (device_animate_position, 0x394C80) feed the same channel via 0x26B8CC.
// * The position itself (+0x170) is film-replicated (entity 22 bit 14, packet A) or
//   native-integrated toward the position-group value by 0x393490. The active
//   accessor supplies a separately labelled approximate motor continuation where
//   native update phase/collision/scripted state is unavailable.
// The machine's nodes are posed by that one animation frame; nothing else moves them.
export function deviceAnimationFrame(position,frameCount,reversed){
 if(!Number.isFinite(position)||!Number.isInteger(frameCount)||frameCount<1)return null;
 const f=Math.fround(reversed?Math.fround(1-position):position),last=frameCount-1;
 return Math.min(last,Math.max(0,Math.fround(last*f)));
}
// Legacy diagnostic sampler below; the active renderer NativeMachineScene reads
// frame.nativeDevices directly and also accepts native-derived initial values.
// table: { [scenarioPlacementIndex]: {flags (scenario device flags), frameCount, tagIndex} }
// devices: replay.nativeDevices (for creation placement); accessors: createNativeFilmAccessors(replay).
// Group-only updates leave position 'unresolved' (native group integration untraced);
// render those at the newest earlier film-replicated bit-14 value and report it.
