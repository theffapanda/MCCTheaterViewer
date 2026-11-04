// Preserve the previous 70-degree vertical first-person framing at 16:9.
// The preference itself is horizontal so a viewport resize retains that angle.
// (Viewer preference only; see NATIVE_CAMERA.defaultHorizontalFov for the dll fallback.)
export const DEFAULT_HORIZONTAL_FOV_DEGREES = 2 * Math.atan(Math.tan(70 * Math.PI / 360) * 16 / 9) * 180 / Math.PI;

export function horizontalToVerticalFovDegrees(horizontalDegrees, aspect) {
 if (!Number.isFinite(horizontalDegrees) || horizontalDegrees <= 0 || horizontalDegrees >= 180) throw new RangeError('Horizontal FOV must be between 0 and 180 degrees');
 if (!Number.isFinite(aspect) || aspect <= 0) throw new RangeError('Camera aspect must be positive');
 return 2 * Math.atan(Math.tan(horizontalDegrees * Math.PI / 360) / aspect) * 180 / Math.PI;
}

// ---------------------------------------------------------------------------------------
// Native world and first-person (foreground) projections, halo3.dll sha256 b209d845...efb63.
//
// Observer FOV (horizontal):
//  18017EB88  MCC profile FOV (profile+0x6C, degrees) * 0.0174533; falls back to 70 deg
//             (180846F38) when 1801818C0 rejects it (NaN/inf, < 1 deg, > 150 deg 180847158).
//  18017D99F  first-person base = unit tag "camera field of view" (+0x10C) * profile/70 deg;
//             every player biped on all 38 maps is 70 deg (biped-camera.json), so base = profile.
//  18017D9DA  unit zoom (unit+0x298) divides the angle (180352ED0, native-weapon-zoom.js);
//             result = min(150 deg, max(cortana * zoom(base), zoom(profile))).
// Observer result (1801815F4, also H3EK 1404E1C80):
//  +0x58 aspect = 4/3 (0x3FAAAAAB written by 1801806E5 every update, 18017EDE2 at init)
//  +0x68 vertical = 2 * atan(tan(h/2) / (4/3));  +0x6C fov scale = h / 70 deg
// render_camera_build (1802A628C; H3EK 1409012E0):
//  camera+0x28 vertical = 0.785 (180846DF0) * observer vertical; camera+0x2C scale = 0.785 * scale
//  (0.16821429 replaces 0.785 only when 18017EB88 returns exactly 0, which its fallback prevents)
//  camera+0x64 z_near = 0.0078125 (1808AC418), +0x68 z_far = 10240 (1808AC414), static data.
// Projection (1802A6658): tan(camera vertical / 2) with the viewport (window pixel bounds)
//  aspect; a display/render aspect mismatch rescales x (equal in the viewer: one canvas).
// First-person override (c_first_person_view, 180279BEC; called from 1802835D4):
//  vertical *= 0.6908 (180846D94) / max(camera scale, 1e-4); vertical /= max(cortana, 1e-4)
//  (1802EA8CC, 1 without a cortana effect tag); squished pass (dl=1): z_near *= 2.4 when
//  window aspect > 1.8 (18084701C) else 3.2 (18084712C / 1808471B0). z_far is unchanged.
//  1802835D4 draws mesh parts with render flag 0x100 under the squished projection and
//  0x200 under the unsquished one (same FOV, world z_near).
const f = Math.fround;
export const NATIVE_CAMERA = Object.freeze({
 dllSha256: 'b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63',
 zNear: f(0.0078125), zFar: f(10240),
 defaultHorizontalFov: f(1.2217304706573486),
 minimumHorizontalFov: f(0.01745329238474369), maximumHorizontalFov: f(2.6179938316345215),
 observerAspect: f(1.3333333730697632),
 renderFovScale: f(0.7850000262260437),
 foregroundFovNumerator: f(0.6908000111579895),
 foregroundScaleEpsilon: f(0.00009999999747378752),
 squishAspectThreshold: f(1.7999999523162842), squishNearWide: f(2.4000000953674316), squishNearNarrow: f(3.200000047683716)
});

// 18017EB88 + 1801818C0: profile degrees -> radians, invalid values use the 70-degree fallback.
export function nativeProfileHorizontalFov(degrees) {
 if (degrees === undefined || degrees === null) return NATIVE_CAMERA.defaultHorizontalFov;
 const value = f(f(degrees) * NATIVE_CAMERA.minimumHorizontalFov);
 if (!Number.isFinite(value) || value === 0 || value < NATIVE_CAMERA.minimumHorizontalFov || value > NATIVE_CAMERA.maximumHorizontalFov) return NATIVE_CAMERA.defaultHorizontalFov;
 return value;
}

// 1801815F4: observer vertical FOV and FOV scale from the (zoomed) horizontal FOV.
export function nativeObserverFov(horizontalFovRadians) {
 if (!(horizontalFovRadians > 0) || !(horizontalFovRadians < Math.PI)) throw new RangeError('Native observer horizontal FOV out of range');
 const h = f(horizontalFovRadians);
 const vertical = f(2 * f(Math.atan2(f(f(Math.tan(f(h * 0.5))) / NATIVE_CAMERA.observerAspect), 1)));
 return { horizontal: h, vertical, scale: f(h / NATIVE_CAMERA.defaultHorizontalFov) };
}

function viewportAspect(viewport) {
 const w = viewport?.width, h = viewport?.height;
 if (!(w > 0) || !(h > 0)) throw new RangeError('Viewport width and height required');
 return w / h;
}

// render_camera_build + 1802A6658: the world projection of the player view.
export function nativeWorldProjection({ horizontalFovRadians, viewport }) {
 const observer = nativeObserverFov(horizontalFovRadians), aspect = viewportAspect(viewport);
 const fovY = f(observer.vertical * NATIVE_CAMERA.renderFovScale), fovScale = f(observer.scale * NATIVE_CAMERA.renderFovScale);
 return { kind: 'world', fovY, fovScale, aspect, near: NATIVE_CAMERA.zNear, far: NATIVE_CAMERA.zFar, observer,
  source: 'halo3.dll 1801815F4/1802A628C/1802A6658' };
}

// c_first_person_view projection override (180279BEC). squished selects the 0x100 pass.
export function nativeForegroundProjection(world, { squished = true, cortanaFovScale = 1 } = {}) {
 if (world?.kind !== 'world') throw Error('Native world projection required');
 const scale = f(NATIVE_CAMERA.foregroundFovNumerator / Math.max(world.fovScale, NATIVE_CAMERA.foregroundScaleEpsilon));
 const fovY = f(f(world.fovY * scale) / Math.max(f(cortanaFovScale), NATIVE_CAMERA.foregroundScaleEpsilon));
 const nearScale = squished ? (world.aspect > NATIVE_CAMERA.squishAspectThreshold ? NATIVE_CAMERA.squishNearWide : NATIVE_CAMERA.squishNearNarrow) : 1;
 return { kind: squished ? 'foreground-squished' : 'foreground-unsquished', fovY, fovScale: scale, aspect: world.aspect,
  near: f(world.near * nearScale), far: world.far, source: 'halo3.dll 180279BEC' };
}

// Column-major OpenGL-style matrix (three.js convention) for a native projection record.
export function projectionMatrix(projection) {
 const t = Math.tan(projection.fovY / 2), n = projection.near, fa = projection.far;
 return [1 / (projection.aspect * t), 0, 0, 0, 0, 1 / t, 0, 0, 0, 0, -(fa + n) / (fa - n), -1, 0, 0, -2 * fa * n / (fa - n), 0];
}

export const radiansToDegrees = r => r * 180 / Math.PI;
