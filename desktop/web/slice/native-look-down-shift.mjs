import './native-particle-functions.js';

// Native first-person look-down eye shift, retail halo3.dll sha256
// b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63
// (H3EK tag_test 140A9BB70). Trace: docs/first-person-look-down-shift-2026-10-28.md.
//
// Path: c_first_person_camera update 18017D7A0 -> 18017DC4C(flag 1) -> unit camera position
//  1803555EC(flag) -> biped eye 18037C394(offset_camera 1, 9th arg = flag). After the height
//  term (18037C61E) the eye moves by 18037CC2C, then is collision-clamped (18037C7B3..C9D3).
// 18037CC2C (unit, eye, aim F, fallback, flag):
//  - Biped tag start/end = camera interpolation start/end (+0x2F4/+0x2F8, radians); nothing
//    when end <= start. pitchDown = 0 for aim.z >= 0, pi/2 for aim.z <= -1, else
//    pi/2 - acosf(-aim.z). w = transition(5, clamp01((pitchDown - start) / (end - start)))
//    (1801713CC, row 5 = 0.5(1 - cos pi x)); nothing when w <= 0.
//  - Gate unit+0x461 bit 0: set by the per-tick updater 18037B1F8 the first time it stores the
//    target (or word +0x460, 0x100); cleared only by biped create (18037C0E9).
//  - Horizontal aim frame (37BE58): F = normalize2d(aim.xy) (A4164, |xy| < 1e-4 counts as
//    zero), else the fallback's xy (negated when aim.z > 0), else +x; L = (-F.y, F.x).
//    The eye's fallback is 9FCB8: normalize(aim.y, -aim.x, 0) x aim, or (1,0,0) x aim.
//  - Target: flag 1 (the first-person camera) recomputes it now (37B050 flag 1); flag 0 reads
//    the rate-limited unit+0x4D0 (+-0.01 per tick and axis, 18037B1F8), which this module does
//    not model. 37B050: marker 'fp_body_cam' (string id 0xD6, else 'head' 0x9F, 343D74) minus
//    node 0, as (dot F, dot L, z) in the horizontal frame of the aim (fallback: object up
//    unit+0x68 xy).
//  - With a = eye - node 0: forward f = (max(T.f, exclusion +0x308) - a.F) * w * forward scale
//    (+0x2FC); side s = (T.l - a.L) * w * side scale (+0x300); up u = (T.z - a.z) * w * vertical
//    scale (+0x304). eye += f F; eye += s L unless (flag and motor callback 38322C true, e.g.
//    airborne); eye.z += u.
//  - 37CA10 then turns the eye by unit+0x4B0, which biped create zeroes (18037C116) and no biped
//    path writes: a no-op for players.
// Clamp (18037C7B3..C9D3), d = shifted - eye, u = d/|d| (212AC), only when |d| > 0:
//  ray 1 from eye along -0.25 u (180847610): S = eye - 0.25 u * (hit ? 0.9 fraction : 1);
//  ray 2 from S along u (length 1): a hit H with (shifted - S).u + 0.05 > (H - S).u gives
//  eye = H - 0.05 u (180846AA4), otherwise the shifted eye.
export const LOOK_DOWN_MARKERS = Object.freeze(['fp_body_cam', 'head']);
export const LOOK_DOWN_TRANSITION = 5;
export const LOOK_DOWN_COLLISION = Object.freeze({ back: -0.25, keep: 0.9, margin: 0.05, probe: 1 });
const EPSILON = 0.0001;
const dot2 = (a, b) => a[0] * b[0] + a[1] * b[1];
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

function transition(type, x) {
 const native = globalThis.HaloNativeFunctions?.transition;
 if (!native) throw Error('Native transition function unavailable');
 return native(type, x);
}

// A4164: returns [x, y, length], unnormalized and length 0 below the epsilon.
function normalize2d(x, y) {
 const length = Math.hypot(x, y);
 return Math.abs(length) < EPSILON ? [x, y, 0] : [x / length, y / length, length];
}

// 9FCB8: a vector perpendicular to v.
export function perpendicular(v) {
 let t = [v[1], -v[0], 0];
 const length = Math.hypot(...t);
 t = length === 0 ? [1, 0, 0] : t.map(x => x / length);
 return [t[1] * v[2] - t[2] * v[1], t[2] * v[0] - t[0] * v[2], t[0] * v[1] - t[1] * v[0]];
}

// 37BE58: horizontal forward and left of aim.
export function horizontalFrame(aim, fallback) {
 let [x, y, length] = normalize2d(aim[0], aim[1]);
 if (length === 0) {
  let fx = fallback[0], fy = fallback[1];
  if (aim[2] > 0) { fx = -fx; fy = -fy; }
  [x, y, length] = normalize2d(fx, fy);
  if (length === 0) { x = 1; y = 0; }
 }
 return { forward: [x, y], left: [-y, x] };
}

// Pitch-down angle and weight w (18037CCBC..CD59).
export function lookDownWeight(fields, aimZ) {
 const { interpolationStart: start, interpolationEnd: end } = fields;
 if (!(end > start)) return { pitchDown: null, t: null, weight: 0 };
 const pitchDown = aimZ <= -1 ? Math.PI / 2 : aimZ < 0 ? Math.PI / 2 - Math.acos(-aimZ) : 0;
 const raw = (pitchDown - start) / (end - start);
 const t = Math.max(raw, 0) < 1 ? (raw > 0 ? raw : 0) : 1;
 return { pitchDown, t, weight: transition(LOOK_DOWN_TRANSITION, t) };
}

// 37B050 with flag 1: marker minus node 0 in the aim's horizontal frame.
export function lookDownTarget({ marker, pelvis, aim, up = [0, 0, 1] }) {
 const d = sub3(marker, pelvis), frame = horizontalFrame(aim, up);
 return [dot2(d, frame.forward), dot2(d, frame.left), d[2]];
}

// 37CC2C body after the weight and gate.
export function lookDownShift({ eye, aim, pelvis, target, fields, weight, skipSide = false }) {
 const frame = horizontalFrame(aim, perpendicular(aim)), a = sub3(eye, pelvis);
 const along = dot2(a, frame.forward), across = dot2(a, frame.left);
 const forward = (Math.max(target[0], fields.exclusionDistance) - along) * weight * fields.forwardScale;
 const side = (target[1] - across) * weight * fields.sideScale;
 const up = (target[2] - a[2]) * weight * fields.verticalScale;
 const out = [eye[0] + forward * frame.forward[0], eye[1] + forward * frame.forward[1], eye[2] + up];
 if (!skipSide) { out[0] += side * frame.left[0]; out[1] += side * frame.left[1]; }
 return { eye: out, forward, side: skipSide ? 0 : side, up, frame };
}

// 18037C7B3..C9D3. raycast(origin, unitDirection, length) -> hit distance or null.
export function lookDownCollision(eye, shifted, raycast) {
 const d = sub3(shifted, eye), length = Math.hypot(...d);
 if (!(length > 0)) return { eye: shifted, clamped: false };
 const u = d.map(x => x / length), { back, keep, margin, probe } = LOOK_DOWN_COLLISION;
 const backDir = u.map(x => -x), backLength = -back;
 const backHit = raycast(eye, backDir, backLength);
 const backDistance = backHit == null ? backLength : backHit * keep;
 const start = eye.map((x, i) => x + backDir[i] * backDistance);
 const hit = raycast(start, u, probe);
 if (hit == null) return { eye: shifted, clamped: false, start };
 const reach = sub3(shifted, start).reduce((n, x, i) => n + x * u[i], 0) + margin;
 if (!(reach > hit)) return { eye: shifted, clamped: false, start, hit };
 return { eye: start.map((x, i) => x + u[i] * (hit - margin)), clamped: true, start, hit };
}

// The first-person camera path (flag 1). Returns the shifted, clamped eye and its inputs.
export function nativeLookDownEye({ eye, aim, pelvis, marker, fields, initialized = true, skipSide = false, raycast = null }) {
 if (!fields) return { eye, applied: false, reason: 'look-down-fields-unavailable' };
 const w = lookDownWeight(fields, aim[2]);
 if (!(w.weight > 0)) return { eye, applied: false, reason: 'below-interpolation-start', ...w };
 if (!initialized) return { eye, applied: false, reason: 'gate-not-initialized', ...w };
 if (!marker?.every(Number.isFinite) || !pelvis?.every(Number.isFinite)) return { eye, applied: false, reason: 'marker-or-node-unavailable', ...w };
 const target = lookDownTarget({ marker, pelvis, aim });
 const shift = lookDownShift({ eye, aim, pelvis, target, fields, weight: w.weight, skipSide });
 const clamp = raycast ? lookDownCollision(eye, shift.eye, raycast) : { eye: shift.eye, clamped: false, unclamped: true };
 return { eye: clamp.eye, applied: true, ...w, target, forward: shift.forward, side: shift.side, up: shift.up, clamped: clamp.clamped, collision: raycast ? 'map-structure' : 'none' };
}
