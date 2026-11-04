// Third-person body animation mode (stance) for a biped.
// H3EK halo3_tag_test 140AFA3B0 = halo3.dll 1803D02B0..1803D0380 (also 140B006F0 = 1803CE6xx):
//   desired = unit+0x170 bit 22 (crouch flag) ? "crouch" (string id 0x8F) : unit+0x190 (unit mode)
//   desired == "combat" (0x8C)              -> combat
//   crouch flag and graph has crouch for the unit's weapon class/type (140AAF3D0 / 18038D0C4) -> crouch
//   otherwise fall back to unit+0x190; when that mode is missing from the graph -> combat
// The crouch flag is the same flag the first-person eye uses (first-person-eye.mjs,
// controls bit 0 -> unit+0x170 bit 22, 140AD00E0 / 1803DAF05), not the 0..1 crouch value:
// the body switches stance on the flag edge, the camera height follows unit+0x384.
// String ids from the tag_test global table (0x141017e20 = {0x8F,"crouch"}): 0x8C combat, 0x8F crouch.
export const NATIVE_MODE_IDS = Object.freeze({ combat: 0x8C, crouch: 0x8F });

export function nativeBodyMode({ crouchFlag, unitMode, weaponClass, weaponType = null, hasMode }) {
 if (typeof crouchFlag !== 'boolean') throw Error('Accepted crouch flag required');
 if (typeof unitMode !== 'string' || !unitMode) throw Error('Unit mode (unit+0x190) required');
 if (typeof hasMode !== 'function') throw Error('Graph mode lookup required');
 let mode = crouchFlag ? 'crouch' : unitMode;
 if (mode === 'combat') return { mode, source: 'native' };
 if (crouchFlag) {
  if (hasMode('crouch', weaponClass, weaponType)) return { mode: 'crouch', source: 'native' };
  mode = unitMode;
 }
 if (mode !== 'combat' && !hasMode(mode, weaponClass, weaponType)) mode = 'combat';
 return { mode, source: 'native' };
}

// Per-track stance record consumed by OriginalAnimations.thirdPerson (data.nativeBodyStance).
// flagState comes from first-person-eye.mjs crouchFlagState. unit+0x190 is not in the film:
// it is passed as 'combat' and reported with unitModeSource 'unresolved' (contract C1).
export function nativeBodyStance({ flagState, rate, lifetime, hasCrouch }) {
 if (!flagState || typeof flagState.flag !== 'boolean' || !(rate > 0)) throw Error('Accepted crouch flag state and film rate required');
 const choose = flag => nativeBodyMode({ crouchFlag: flag, unitMode: 'combat', weaponClass: null, hasMode: mode => mode === 'crouch' && hasCrouch }).mode;
 const mode = choose(flagState.flag), fromMode = flagState.previousFlag === null ? null : choose(flagState.previousFlag);
 return { mode, fromMode: fromMode === mode ? null : fromMode, changeClock: flagState.changeClock, rate, lifetime,
  unitModeSource: 'unresolved', crouchFlagSource: 'film-controls-bit0' };
}

// Mode availability from a graph's animation names ("mode:class[:type]:label").
// 140AAF3D0's exact block walk (weapon-type fallback inside a class) is not traced, so
// this accepts the mode when any animation exists for the mode and class.
export function graphModeLookup(animationNames) {
 const modes = new Set();
 for (const name of animationNames) { const [mode, cls] = String(name).split(':'); if (mode && cls) modes.add(mode + ':' + cls); }
 return (mode, weaponClass) => modes.has(mode + ':' + weaponClass);
}
