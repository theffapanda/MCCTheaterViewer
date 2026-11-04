// Native render target 3 (scene depth) contract, retail halo3.dll
// sha256 b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63.
//
// Creation (all targets, 18027613C -> 180275BBC loop of 0x45 descriptors at
// 180967A30, stride 0x48; per target 18027526C; depth surfaces 1802757C8 ->
// 1802A1BD8):
//  desc+0x00 flags   target 3 = 0x721 (bit0 size relative to the back buffer,
//                    bit5 four resolution variants, bits 8..10 SRV/stencil views)
//  desc+0x04 byte 1  depth-stencil surface (1802757C8 skips the colour path)
//  desc+0x08/+0x0C   1.0/1.0 divisors -> full back-buffer width/height
//  desc+0x10 format  0x14 = DXGI_FORMAT_D32_FLOAT_S8X24_UINT (DSV, 1802A1D5F)
//                    texture 0x13 R32G8X24_TYPELESS, depth SRV 0x15
//                    R32_FLOAT_X8X24_TYPELESS, stencil SRV 0x16 (1802A1C9F..CB4)
//  desc+0x1C         sample count 1 (D3D11_TEXTURE2D_DESC.SampleDesc.Count)
//  desc+0x40 alias   used only with flag 0x80: target 6 (0x6A1) -> target 3 and
//                    target 7 (0xA1) -> target 5. 1802757C8 (180275A19..AE2)
//                    re-creates a DSV on the alias's texture with
//                    D3D11_DSV_READ_ONLY_DEPTH (Flags=1) and shares its SRVs.
//  Targets 3..7 are all format 0x14; target 2 is the fixed 512x512 D24S8 (0x2D).
// Resolution variants (flag 0x20, 18027526C 1802754BF..553): instance index =
//  global 1846BB868; 0 full, 1 h/2, 2 w/2 x h/2, 3 3w/4 x h/2. Index 0 is the
//  full-size surface; the semantics of the selector (split-screen layout?) are
//  NOT traced.
// Binding (18027632C): when 1846BB8DC != 0 a request for target 3 or 6 binds
//  target 7 (read-only view of 5). It sets 1846BB86C = (bound DSV format == 0x14).
// Depth convention when 1846BB86C is set:
//  1802A6997  projection build swaps camera near/far (+0x64/+0x68) -> D3D [0,1]
//             reversed Z: near -> 1, far -> 0.
//  180277F90  depth mode: state code 0x13/0x11 becomes 0x1F/0x1D and depth bias
//             is multiplied by -1 (180847698). State decode 1802AEA80: bit0
//             DepthEnable, bit1 DepthWriteMask, bits2..5 D3D11_COMPARISON_FUNC.
//             mode 0 = test+write, mode 1 = test only, mode 2 = disabled.
// Lifetime: no clear of target 3 exists between the world and first-person
//  passes (179094 binds it again without its optional clear branch; 2835D4
//  contains none). Per-frame clear location of target 3 is NOT traced.
const f = Math.fround;

export const D3D11_COMPARISON = Object.freeze({ 1: 'NEVER', 2: 'LESS', 3: 'EQUAL', 4: 'LESS_EQUAL', 5: 'GREATER', 6: 'NOT_EQUAL', 7: 'GREATER_EQUAL', 8: 'ALWAYS' });

export const NATIVE_DEPTH_SURFACE = Object.freeze({
 dllSha256: 'b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63',
 target: 3,
 descriptor: Object.freeze({ table: '0x180967A30', stride: 0x48, flags: 0x721, depthSurface: true, widthDivisor: 1, heightDivisor: 1, sampleCount: 1, format: 0x14, resolutionVariants: 4 }),
 dxgi: Object.freeze({ dsv: 20, texture: 19, depthSrv: 21, stencilSrv: 22,
  names: Object.freeze({ 20: 'DXGI_FORMAT_D32_FLOAT_S8X24_UINT', 19: 'DXGI_FORMAT_R32G8X24_TYPELESS', 21: 'DXGI_FORMAT_R32_FLOAT_X8X24_TYPELESS', 22: 'DXGI_FORMAT_X32_TYPELESS_G8X24_UINT' }) }),
 depthBits: 32, depthFloat: true, stencilBits: 8,
 aliases: Object.freeze([
  Object.freeze({ target: 6, of: 3, view: 'D3D11_DSV_READ_ONLY_DEPTH', source: 'halo3.dll 1802757C8 180275A19..AE2' }),
  Object.freeze({ target: 7, of: 5, view: 'D3D11_DSV_READ_ONLY_DEPTH', source: 'halo3.dll 1802757C8 180275A19..AE2' })]),
 bindSubstitution: Object.freeze({ when: '1846BB8DC != 0', requests: Object.freeze([3, 6]), binds: 7, source: 'halo3.dll 18027632C 180276337..34A', conditionMeaning: 'unresolved' }),
 reversedWhenFormat: 0x14, reversedFlag: '0x1846BB86C', reversed: true,
 projection: Object.freeze({ near: f(0.0078125), far: f(10240), clip: 'd3d-zero-to-one', swap: 'halo3.dll 1802A6997 (near/far exchanged when reversed)' }),
 depthModes: Object.freeze({
  0: Object.freeze({ normal: 0x13, reversed: 0x1F }),
  1: Object.freeze({ normal: 0x11, reversed: 0x1D }),
  2: Object.freeze({ normal: 0x00, reversed: 0x00 }) }),
 depthBiasSign: Object.freeze({ normal: 1, reversed: -1, source: 'halo3.dll 180277F98/180277FAC (180846EC0 / 180847698)' }),
 lifetime: Object.freeze({ firstPersonClears: false, source: 'halo3.dll 1802835D4 (no clear); 180279094 clear branch not taken for the FP call (180285998)', frameClear: 'unresolved' }),
 source: 'halo3.dll 180275BBC/18027526C/1802757C8/1802A1BD8/18027632C/180277F90/1802AEA80/1802A6997'
});

// 1802AEA80: low six bits of the depth-stencil state word.
export function decodeNativeDepthState(code) {
 if (!Number.isInteger(code) || code < 0 || code > 0x3F) throw new RangeError('Native depth state code is six bits');
 return { depthEnable: (code & 1) === 1, depthWrite: (code & 2) === 2, func: D3D11_COMPARISON[code >> 2] ?? (code >> 2 === 0 ? 'NONE' : 'UNKNOWN'), code };
}

// 180277F90 for a given mode and the reversed flag set by 18027632C.
export function nativeDepthMode(mode, reversed = NATIVE_DEPTH_SURFACE.reversed) {
 const entry = NATIVE_DEPTH_SURFACE.depthModes[mode];
 if (!entry) throw new RangeError('Native depth mode ' + mode + ' not traced');
 return { mode, reversed: !!reversed, ...decodeNativeDepthState(reversed ? entry.reversed : entry.normal),
  biasSign: reversed ? NATIVE_DEPTH_SURFACE.depthBiasSign.reversed : NATIVE_DEPTH_SURFACE.depthBiasSign.normal };
}

// D3D [0,1] window depth of a view-space distance d (>0) for the native
// projection. Reversed: the near/far swap of 1802A6997 (near -> 1, far -> 0).
export function nativeWindowDepth(distance, { near = NATIVE_DEPTH_SURFACE.projection.near, far = NATIVE_DEPTH_SURFACE.projection.far, reversed = true } = {}) {
 const n = reversed ? far : near, fa = reversed ? near : far;
 return fa / (fa - n) - fa * n / ((fa - n) * distance);
}

// Column-major matrix (three.js layout) producing D3D-style [0,1] clip depth.
// Usable in WebGL only with EXT_clip_control ZERO_TO_ONE; three r180 builds
// the same convention itself when the renderer is created with
// reversedDepthBuffer:true and the extension exists.
export function nativeReversedProjectionMatrix({ fovY, aspect, near = NATIVE_DEPTH_SURFACE.projection.near, far = NATIVE_DEPTH_SURFACE.projection.far }) {
 const t = Math.tan(fovY / 2), a = near / (far - near), b = far * near / (far - near);
 return [1 / (aspect * t), 0, 0, 0, 0, 1 / t, 0, 0, 0, 0, a, -1, 0, 0, b, 0];
}

// What the viewer's WebGL context can represent. Pure: pass the context or a
// three renderer. three keeps its own extension cache; probing is cheap.
export function webglDepthCapability(target) {
 const gl = target?.getContext ? target.getContext() : target;
 const extensions = target?.extensions;
 const has = name => extensions?.has ? !!extensions.has(name) : !!gl?.getExtension?.(name);
 const webgl2 = typeof gl?.texStorage2D === 'function' || (globalThis.WebGL2RenderingContext && gl instanceof globalThis.WebGL2RenderingContext);
 const clipControl = has('EXT_clip_control');
 const reversedActive = !!target?.state?.buffers?.depth?.getReversed?.();
 const float32DepthStencil = !!webgl2; // DEPTH32F_STENCIL8 is core WebGL2.
 const representable = webgl2 && clipControl && float32DepthStencil;
 return { webgl2: !!webgl2, clipControl, float32DepthStencil, reversedActive, representable,
  missing: representable ? [] : [!webgl2 && 'webgl2', !clipControl && 'EXT_clip_control'].filter(Boolean) };
}

// The viewer convention actually in use, kept explicit next to native.
// Deep-frozen: consumers share it by reference across frames.
const deepFreeze = value => { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const v of Object.values(value)) deepFreeze(v); } return value; };
export function depthSurfaceReport({ capability = null, viewerNear, viewerFar } = {}) {
 const s = NATIVE_DEPTH_SURFACE;
 return deepFreeze({
  native: { target: s.target, format: s.dxgi.names[s.dxgi.dsv], reversed: s.reversed, near: s.projection.near, far: s.projection.far,
   aliases: s.aliases.map(a => a.target + '->' + a.of + ' read-only'), firstPersonClears: s.lifetime.firstPersonClears, frameClear: s.lifetime.frameClear },
  viewer: { convention: capability?.reversedActive ? 'reversed-z (EXT_clip_control)' : 'standard-z gl [-1,1]', near: viewerNear ?? null, far: viewerFar ?? null,
   matchesNativeRange: viewerNear === s.projection.near && viewerFar === s.projection.far },
  webgl: capability,
  parity: false,
  limitation: capability?.reversedActive ? 'world range still viewer-configured' : 'viewer depth is not the native reversed float surface; world range remains the viewer clipping range'
 });
}
