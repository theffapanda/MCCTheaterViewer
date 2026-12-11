// Living, unmounted first-person eye (docs/halo3-first-person-camera-trace-2026-10-23.md).
// c_first_person_camera::update (H3EK 1404FCE60) takes the unit camera position from
// 140A61330 -> biped 140A9A230(estimate none, offset_camera): origin + up *
// lerp(standing, crouching camera height, unit+0x384 crouch) * object scale (140A9A4F8;
// halo3.dll 18037C61E). The up term is world z unless character physics mode is 7/8
// (140ACD4D0), which Spartan and Elite players do not use.
// The look-down shift (140A9BB70 / halo3.dll 18037CC2C) is native-look-down-shift.mjs; its
// biped fields are returned here as lookDown. Not reproduced: the crouch release gate needs a
// character-physics output bit (140AD00E0 input bit 1).

// unit+0x188 controls bit 0 -> unit+0x170 bit 22 (H3EK 140AD00E0, halo3.dll 1803DAF05);
// film controls reach unit+0x188 unchanged (E7C68 mask, E7EFC, 350ED4).
import {playerTimeline} from './player-timeline.js';
const CROUCH_CONTROL_BIT = 1;

export function resolveBipedCamera(index, mapHash) {
 if (index?.schema !== 'halo3-biped-camera/v1' || !Array.isArray(index.fields)) throw Error('Native biped camera table required');
 const map = index.maps?.[mapHash];
 if (!map) return { supported: false, reason: 'Map absent from the biped camera table' };
 const at = name => index.fields.indexOf(name);
 // The viewer only renders Spartan and Elite players; the Forge monitor has its own biped.
 const rows = Object.entries(map.representations).filter(([name]) => name !== 'monitor').map(([name, r]) => ({ name, fields: r.fields }));
 if (!rows.length) return { supported: false, reason: 'No player biped on this map' };
 const key = rows[0].fields.slice(0, 3).join('/');
 if (rows.some(r => r.fields.slice(0, 3).join('/') !== key)) return { supported: false, reason: 'Player bipeds differ; species-to-representation mapping is untraced' };
 const f = rows[0].fields, standing = f[at('StandingCameraHeight')], crouching = f[at('CrouchingCameraHeight')], transition = f[at('CrouchTransitionTime')];
 if (![standing, crouching, transition].every(Number.isFinite)) throw Error('Biped camera fields missing');
 // 140AB795D: runtime crouch transition velocity = 1 / time, or 1000 when time <= 0.
 return { supported: true, standing, crouching, crouchRate: transition > 0 ? 1 / transition : 1000, representations: rows.map(r => r.name), lookDown: lookDownFields(index, rows) };
}

// Biped +0x2F4..+0x308 read by the look-down shift (halo3.dll 18037CC2C); null unless every
// player representation agrees (the species-to-representation mapping is not used here).
const LOOK_DOWN_FIELDS = { interpolationStart: 'CameraInterpolationStart', interpolationEnd: 'CameraInterpolationEnd',
 forwardScale: 'CameraForwardMovementScale', sideScale: 'CameraSideMovementScale', verticalScale: 'CameraVerticalMovementScale', exclusionDistance: 'CameraExclusionDistance' };
function lookDownFields(index, rows) {
 const columns = Object.entries(LOOK_DOWN_FIELDS).map(([key, name]) => [key, index.fields.indexOf(name)]);
 if (columns.some(([, at]) => at < 0)) return null;
 const values = rows.map(r => columns.map(([, at]) => r.fields[at]));
 if (values.some(v => !v.every(Number.isFinite) || v.join('/') !== values[0].join('/'))) return null;
 return Object.fromEntries(columns.map(([key], i) => [key, values[0][i]]));
}

// Crouch per tick for one track. object_new zero-fills (140A46548), so a created biped starts
// standing with the flag clear. Per tick the flag follows controls bit 0 (140AD00E0) and
// crouch moves by rate * seconds-per-tick toward it, clamped to [0, 1] (140ACE330, 140AD0EC0).
// The flag-before-move order inside one tick is not traced (at most one tick of lag).
export function crouchTimeline(frames, track, camera, tickRate) {
 if (!Array.isArray(frames) || !Array.isArray(track?.start) || !Number.isInteger(track.slot)) throw Error('Film player input frames and track required');
 if (!(tickRate > 0)) throw Error('Film tick rate required');
 const step = camera.crouchRate / tickRate, start = track.start[0], end = track.end ? track.end[0] : Infinity;
 const values = [], flags = [];
 let crouch = 0;
 // Unit control (E4D13: a context-0 command does not reach the unit).
 for (const {control} of playerTimeline(frames,track).ticks()) {
  const controls=control?.action.controls??0;
  if(!Number.isSafeInteger(controls))throw Error('Film controls required');
  const flag=(controls&CROUCH_CONTROL_BIT)!==0;
  crouch=flag?Math.min(1,crouch+step):Math.max(0,crouch-step);
  values.push(crouch);flags.push(flag);
 }
 return { start, end, values, flags };
}

// Crouch flag (unit+0x170 bit 22) at a clock: a per-tick state, held until the next tick
// (no interpolation), plus the clock of its last edge. The body stance (native-body-mode.js)
// switches on this flag; the edge starts the 8/30 s state-change transition.
export function crouchFlagState(timeline, clock) {
 const n = timeline.flags?.length ?? 0;
 if (!n) return { flag: false, changeClock: null, previousFlag: null };
 if (!timeline.flagRunStart) { const runs = new Int32Array(n); for (let k = 1; k < n; k++) runs[k] = timeline.flags[k] === timeline.flags[k - 1] ? runs[k - 1] : k; timeline.flagRunStart = runs; }
 const i = Math.max(0, Math.min(n - 1, Math.floor(clock - timeline.start))), flag = timeline.flags[i], j = timeline.flagRunStart[i];
 return { flag, changeClock: j > 0 ? timeline.start + j : null, previousFlag: j > 0 ? timeline.flags[j - 1] : null };
}

// Linear between ticks, matching how playback interpolates recorded positions.
export function crouchAt(timeline, clock) {
 const t = clock - timeline.start, n = timeline.values.length;
 if (!n || t <= 0) return n ? timeline.values[0] : 0;
 if (t >= n - 1) return timeline.values[n - 1];
 const i = Math.floor(t), f = t - i;
 return timeline.values[i] + (timeline.values[i + 1] - timeline.values[i]) * f;
}

export function eyeHeight(camera, crouch, scale = 1) {
 return ((1 - crouch) * camera.standing + crouch * camera.crouching) * scale;
}
