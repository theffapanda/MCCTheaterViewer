/* Native projected-shadow job construction, retail halo3.dll (b209d845...).
 * Traced: 2a05f4 (per-caster loop), 29e0dc (caster box), 29dd68 (hierarchy
 * bounds), 39ec5c (box extents), 29e678 (shadow render camera), 2a6d7c
 * (shadow view + orthographic projection), 11f6bc (4x3 inverse), 277084
 * (View_Projection packing), 29e848 (target size, receiver shader, receiver
 * constants c0-c2/c6-c9), 18018553c/1800d862c (performance throttles).
 * Inputs that the viewer cannot produce natively are explicit parameters;
 * nothing here invents a fallback. Float32 order follows the disassembly. */
(function(root){'use strict';
const common=typeof module!=='undefined'&&module.exports;
const shadows=common?require('./halo3-shadows.js'):root.Halo3Shadows;
const volume=common?require('./halo3-shadow-volume.js'):root.Halo3ShadowVolume;
const f=Math.fround,add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b)),mul=(a,b)=>f(f(a)*f(b)),div=(a,b)=>f(f(a)/f(b));
const vec=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const len3=v=>f(Math.sqrt(add(add(mul(v[0],v[0]),mul(v[1],v[1])),mul(v[2],v[2]))));
// 800212ac: returns the length; a length within 1e-4 of zero leaves the vector.
function normalize(v){const l=len3(v);if(Math.abs(l)<f(.0001))return{vector:v.map(f),length:0};const s=div(1,l);return{vector:v.map(x=>mul(x,s)),length:l};}
const BASE_RESOLUTION=512; // [808ac40c] static initializer, read-only in .text
// Render-target descriptors, table 180967a30 (stride 0x48, created by 180275bbc
// -> 18027526c; +0 flags (bit0 = screen relative: size = screen/[+8]),
// +8/+0xc size or divisor, +0x10 DXGI format, +0x18 sRGB view byte; the sRGB
// remap 1b..1d->1d / 57->5b is in 1802757c8).
//  surface 2 : 512x512 absolute, DXGI 0x2d D24_UNORM_S8_UINT (shadow caster)
//  surface 3 : screen/1, DXGI 0x14 D32_FLOAT_S8X24_UINT (scene depth)
//  surface 18: screen/1, DXGI 0x1c R8G8B8A8_UNORM + sRGB view (albedo MRT0)
//  surface 20: screen/1, DXGI 0x18 R10G10B10A2_UNORM, no sRGB (normal MRT1)
// 27632c sets byte [846bb86c] = (depth surface format == 0x14): reversed depth.
const SURFACES=Object.freeze({caster:Object.freeze({index:2,width:512,height:512,dxgi:0x2d}),sceneDepth:Object.freeze({index:3,screenDivisor:1,dxgi:0x14,reversedDepth:true}),albedo:Object.freeze({index:18,screenDivisor:1,dxgi:0x1c,srgbView:true}),normal:Object.freeze({index:20,screenDivisor:1,dxgi:0x18,srgbView:false})});
// Albedo pass begin 180278e54(view, clear) (called with clear=1 by 180284d34):
// 27632c(3); 2766e0(slot,surface): 3<-0, 0<-18, 1<-20, 2<-0; then
// 274254(0x10|([846bb724]?1:0), 0x8d1b3c8d, 1.0, 0) and 274254(2, 0x008080ff, 1.0, 0).
// 274254: flags&0xf -> 2768dc ClearRenderTargetView (ctx vtbl +0x190) on each
// bound slot bit, colour ARGB -> RGBA/255 ([80847428] = 255); flags bit4/bit5 ->
// 27694c ClearDepthStencilView (+0x1a8) depth/stencil, z -> 1-z when [846bb86c].
// [846bb724] is written only at 18024cefd (= 0); no other RIP, absolute or RVA
// reference exists, so retail never colour-clears the albedo slot.
const GEOMETRY_PASS=Object.freeze({
 albedoClear:null,
 normalClear:Object.freeze([f(128/255),f(128/255),1,0]),
 depthClear:0,            // 1.0 flipped by [846bb86c] on the D32F surface 3
 depthStencilKey:0x1f,    // 277f90 reversed: enable|write|GREATER_EQUAL (1802aea80)
 encode:'world bump normal * 0.5 + 0.5, w = albedo alpha (albedo_pass.fx convert_to_albedo_target)'
});
// Caster raster contract. 29e848 calls the shadow view (vtable 1807ffaa0,
// constructed at 180279889) slot +0x18 = 29e65c: 27ef14(0) builds the list and
// 2b16e4(6) enqueues it. Then 29ea2e 27924c: 27632c(2) (D24S8, so [846bb86c]=0),
// all four RTVs unbound, 2789f4(0,0) = PSSetShader(NULL), 274254(0x10,-1,1.0,0)
// = ClearDepthStencilView(DEPTH, 1.0). 29ea38 2b485c(3) draws with entry point
// 10 (shadow_generate): 277f90(3) -> depth key 0x13 (enable|write|LESS_EQUAL),
// DepthBias = trunc(0.003 [8084698c] * 2^24 [8084754c]) = 50331,
// SlopeScaledDepthBias = 1.414 [80846f80]; 968dc0 &~4|8 -> CullMode 2.
// 2ad398 builds D3D11_RASTERIZER_DESC from 968dc0 (fill bits0-1, cull bits2-3,
// FrontCCW bit4, DepthClip bit5), DepthBiasClamp = FLT_MAX [80847578] (2795bf).
// 968dc0 static initializer 0x2f: SOLID, FrontCCW 0, DepthClip 1; no writer on
// the 29e848/27924c/2b485c path touches bits 0-1/4-5.
const CASTER_RASTER=Object.freeze({fillMode:3,cullMode:2,frontCCW:false,depthClip:true,depthBias:Math.trunc(f(f(.003)*16777216)),slopeScaledDepthBias:f(1.414),depthBiasClamp:f(3.4028234663852886e38),depthFunction:'LESS_EQUAL',depthWrite:true,pixelShader:null,entryPoint:10});
const CASTER_CLEAR_DEPTH=1;
function nativeCaster(draws){if(!Array.isArray(draws))throw Error('Native caster draw packets required');return{clearDepth:CASTER_CLEAR_DEPTH,raster:CASTER_RASTER,draws};}
// LocalScene.drawNative `nativeGeometry` contract for the albedo/normal pass.
// Clear colours are native (above). Depth clear/comparison describe the
// viewer's own depth encoding of the same scene and are passed through from
// its raster state: native surface 3 is reversed D32F (clear 0, GEQUAL), which
// only holds for a native view-projection; the receiver linearizes whichever
// encoding was used through c8.xy.
function geometryContract({parts,depthClear,depthFunction}){
 if(!Array.isArray(parts)||!Number.isFinite(depthClear)||!Number.isInteger(depthFunction))throw Error('Native opaque parts and the viewer depth encoding required');
 return{parts,albedoClear:GEOMETRY_PASS.albedoClear,normalClear:GEOMETRY_PASS.normalClear,depthClear,depthFunction};
}
// ---- Receiver inputs (29e848 ece7..f342) ----
// Native c8.xy (29f2f6): x = -1/m32, y = -m22/m32 of the presented view
// projection ([1846bb978]+0x110, row-vector 4x4), so 1/(d*c8.x+c8.y) is the
// view-space z, which is NEGATIVE in front of the camera (w = -z). The
// inscatter rows confirm it: c4 = out(D-R) - d0*c3 is only consistent with
// -pixel_depth being the distance. This keeps that sign for a GL projection P
// (column-major elements, window depth d in [0,1]): z = P23/(1-P22-2d).
function viewDepthLinearization(P){
 if(P?.length!==16||!Array.from(P).every(Number.isFinite)||P[11]!==-1||P[15]!==0)throw Error('GL perspective projection required');
 return[f(-2/P[14]),f((1-P[10])/P[14])];
}
// Presented-view record fields used by cameraToShadow: frame a/b/c/position
// (+0xd0..+0xfc) and m00,m11,m20,m21,m30,m31. With w = -z the record's frame
// is right/up/back (B1 = diag(-1/m00,-1/m11) inverts clip = -(m00 x + m20 z
// + m30)). The viewer's camera expressed in that form (derived, not a capture).
function mainRecordFromGL(world,P){
 if(world?.length!==16||P?.length!==16||![...world,...P].every(Number.isFinite))throw Error('Camera world matrix and projection required');
 const w=Array.from(world,f),p=Array.from(P,f);
 return{frame:{a:[w[0],w[1],w[2]],b:[w[4],w[5],w[6]],c:[w[8],w[9],w[10]],position:[w[12],w[13],w[14]]},projection:{m00:p[0],m11:p[5],m20:p[8],m21:p[9],m30:p[12],m31:p[13]},source:'viewer camera in native record form'};
}
// View_Projection register rows (D3D clip z in [0,w]) from a GL view-projection
// (column-major). z_d3d = (z_gl + w)/2 keeps the same window depth.
function d3dViewRows(viewProjection){
 const m=Array.from(viewProjection);if(m.length!==16||!m.every(Number.isFinite))throw Error('GL view-projection required');
 const row=r=>[m[r],m[4+r],m[8+r],m[12+r]];const z=row(2),w=row(3);
 return new Float32Array([...row(0),...row(1),...z.map((v,i)=>(v+w[i])/2),...w]);
}
function viewProjection(world,P){
 // inverse of a rigid camera matrix, then P*V (column-major)
 const w=Array.from(world),R=[[w[0],w[1],w[2]],[w[4],w[5],w[6]],[w[8],w[9],w[10]]],t=[w[12],w[13],w[14]];
 const V=new Array(16).fill(0);for(let c=0;c<3;c++){for(let r=0;r<3;r++)V[c*4+r]=R[r][c];}
 for(let r=0;r<3;r++)V[12+r]=-(R[r][0]*t[0]+R[r][1]*t[1]+R[r][2]*t[2]);V[15]=1;
 const out=new Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++){let s=0;for(let k=0;k<4;k++)s+=P[k*4+r]*V[c*4+k];out[c*4+r]=s;}
 return out;
}
// 801c5d2c: CPU atmosphere evaluation at `point` seen from `eye`, distance
// offset added to (|eye-point| + distance bias) before the [0,max] clamp.
// Inputs are the frame's packed atmosphere constants (LocalScene
// .atmosphereConstants layout, 28 floats); the CPU uses the unscaled betas
// with expf, the packed form uses exp2 with log2(e)-scaled betas (same value
// up to float rounding). Field map (CPU A5D7B0 -> packed): sun dir +10 -> 0..2
// (800a3b34 normalize, default (0,0,-1) [80768f3c]), bias +1c -> 3, max +20 ->
// 7, sea level +58 -> 15, heights +5c/+60 -> 19/23, betas +24/+30 -> 8../12..,
// phase +3c/+48 -> 16../20.., g +54 -> 11 (1+g) / 24 (2g), sun +4 -> 4..
// (pre-divided by beta sum). Disabled ([1].w < 0) -> ext 1, inscatter 0.
function atmosphereScatter(a,eye,point,offset){
 if(a?.length!==28||!Array.from(a).every(Number.isFinite)||!vec(eye)||!vec(point)||!Number.isFinite(offset))throw Error('Frame atmosphere constants, eye, point and offset required');
 if(a[7]<0)return{extinction:[1,1,1],inscatter:[0,0,0]};
 const n=normalize([sub(eye[0],point[0]),sub(eye[1],point[1]),sub(eye[2],point[2])]),dir=n.vector;
 let sun=normalize([a[0],a[1],a[2]]);sun=sun.length===0?[0,0,-1]:sun.vector;
 const cos=f(-add(add(mul(sun[0],dir[0]),mul(sun[1],dir[1])),mul(sun[2],dir[2])));
 let dist=Math.max(add(add(n.length,a[3]),offset),0);if(a[7]<=dist)dist=f(a[7]);
 const h0=Math.max(sub(eye[2],a[15]),0),h1=Math.max(sub(point[2],a[15]),0),diff=sub(h0,h1);
 const density=H=>{const e0=f(Math.exp(-h0/H));if(mul(diff,diff)>f(.001)){const e1=f(Math.exp(-h1/H));return f(-f(f(f(e0-e1)*dist)*H)/diff);}return mul(e0,dist);};
 const mie=density(f(a[19])),rayleigh=density(f(a[23]));
 const extinction=[0,1,2].map(i=>f(Math.pow(2,-add(mul(a[8+i],rayleigh),mul(a[12+i],mie)))));
 const betaSq=[0,1,2].reduce((s,i)=>{const b=f((a[8+i]+a[12+i])/Math.LOG2E);return add(s,mul(b,b));},0);
 if(betaSq<f(.0001))return{extinction,inscatter:[0,0,0]};
 const mieTerm=f(Math.pow(sub(a[11],mul(a[24],cos)),-1.5)),rayTerm=add(1,mul(cos,cos));
 return{extinction,inscatter:[0,1,2].map(i=>mul(mul(a[4+i],add(mul(a[16+i],rayTerm),mul(a[20+i],mieTerm))),sub(1,extinction[i])))};
}
// 29f110..29f2f1: c3/c4 from two 801c5d2c evaluations about the shadow box.
// P = frame.position + half[2]*frame.c ([rsi+2ec], [rsi+e8..fc]); R = |half|;
// D = |eye - P|; out1/out2 at offsets -R/+R; d0 = max(D-R,0);
// span = max(D+R-d0, 1e-4 [8084692c]); c3 = (out2-out1)*(1/span);
// c4 = out1 - d0*c3. Native shader: inscatter = -pixel_depth*c3 + c4.
function receiverInscatter(atmosphere,eye,frame,half){
 if(!vec(eye)||!vec(frame?.c)||!vec(frame?.position)||!vec(half))throw Error('Main eye, shadow frame and box half extents required');
 const P=[0,1,2].map(i=>add(mul(half[2],frame.c[i]),frame.position[i]));
 const R=f(Math.sqrt(add(add(mul(half[0],half[0]),mul(half[1],half[1])),mul(half[2],half[2]))));
 const D=len3([sub(eye[0],P[0]),sub(eye[1],P[1]),sub(eye[2],P[2])]);
 const out1=atmosphereScatter(atmosphere,eye,P,f(-R)).inscatter,out2=atmosphereScatter(atmosphere,eye,P,R).inscatter;
 const d0=Math.max(sub(D,R),0),span=Math.max(sub(add(D,R),d0),f(.0001)),inv=div(1,span);
 const scale=[0,1,2].map(i=>mul(sub(out2[i],out1[i]),inv));
 return{scale,offset:scale.map((v,i)=>add(mul(v,f(-d0)),out1[i]))};
}
// g_exposure (2d0000, also 280000) uploaded by 278ee0 from 284d34:
// (view+0x2b8 exposure, 2^[8ac5c0] (= 2^7), 1.0, 1.0) =
// (exposure, DARK_COLOR_MULTIPLIER, HDR_ALPHA_ADJUST, LDR_ALPHA_ADJUST).
const RECEIVER_DARK_MULTIPLIER=128;
function receiverExposure(exposure){if(!Number.isFinite(exposure))throw Error('Frame exposure required');return[f(exposure),RECEIVER_DARK_MULTIPLIER,1,1];}
// Fill the late per-frame receiver inputs (atmosphere is resolved by the map
// pass, exposure by the frame profile) into a job built without them.
function completeReceiver(job,{atmosphere,eye,exposure}){
 if(!job?.receiver?.lighting||job.receiver.lighting.length!==40)throw Error('Job with receiver lighting required');
 const s=receiverInscatter(atmosphere,eye,job.projection.frame,job.box.half);
 job.receiver.lighting.set([...s.scale,0,...s.offset,0],12);job.receiver.exposure=receiverExposure(exposure);
 job.unresolved=job.unresolved.filter(u=>!/inscatter/.test(u));return job;
}
// Everything the receiver/caster submission still lacks in ordinary playback.
// Empty means a frame may submit; nothing here is filled with a stand-in.
function frameReadiness({normalBuffer,casterDraws,main,inscatter,exposure,actorNormals}){
 const missing=[];
 if(!normalBuffer)missing.push('scene normal buffer (surface 20) not produced by this frame');
 if(!casterDraws)missing.push('native caster draw packets for actors');
 if(!main)missing.push('main-camera record (frame + projection) for c0-c2/c7');
 if(!inscatter)missing.push('receiver inscatter c3/c4 (801c5d2c)');
 if(!exposure)missing.push('receiver exposure (g_exposure) values');
 if(!actorNormals)missing.push('object/actor albedo-entry normals (only structure writes surface 20)');
 return missing;
}
// The map's runtime performance_throttles element 0 (one local view): scenario +0x6C8 'perf', else
// rasterizer globals default throttles, else the built-in table (not exported). The extractor
// resolves that chain per map (DecoratorAssets.RuntimeThrottle -> scene.performanceThrottle).
// Fields +0x00 flags, +0x30 max shadow casting objects, +0x34 shadow quality lod.
function throttleEntry(scene){
 const t=scene?.performanceThrottle;
 if(t?.schema!=='mcc-performance-throttle/v1'||t.unresolved||!Number.isInteger(t.flags)||!Number.isInteger(t.maxShadowCastingObjects)||!Number.isFinite(t.shadowQualityLod))return null;
 // Light budgets (+0x20..+0x2C) and the +0x14 object fade modifier (20B868 LOD scale) are
 // carried only when the prepared scene exports them (the fade modifier is a newer export).
 const entry={flags:t.flags,maxShadowCastingObjects:t.maxShadowCastingObjects,shadowQualityLod:f(t.shadowQualityLod)};
 for(const [name,test]of [['objectFadeModifier',Number.isFinite],['maxCpuDynamicLights',Number.isInteger],['cpuLightFadeDistanceScale',Number.isFinite],['maxGpuDynamicLights',Number.isInteger],['gpuLightFadeDistanceScale',Number.isFinite]])if(test(t[name]))entry[name]=t[name];
 entry.source='performance_throttles '+(t.tags||[]).join(',');
 return Object.freeze(entry);
}
// 1800D862C: the MCC video settings (copied to 182D3A240 by 1802DA4A5; libmcc game_settings.h
// +0x0A LightingQuality, +0x0C ShadowQuality, +0x0D DetailsQuality) scale the copied throttle
// entry. A byte of 0 selects 0.5 [846D00], 2 selects 3.0 [847180], any other value 1.0.
// Lighting 0 also sets flags bit 1 (1800D8675: static_sh), shadows 0 sets bit 2 (1800D8733: no
// first-person shadow). Light counts: trunc(clamp(n*s, 0, 1000 [847498])); light fade scales and
// the shadow size scale: clamp(x*s, 0, 1); shadow budget: trunc(clamp(n*s, 0, 2000 [8474C0]));
// object fade modifier: clamp(x*s, 0.1 [846B30], 8 [8472A0]). settings = host
// HaloMccVideoSettings (the user's GameUserSettings.ini Halo 3 entry); a missing quality byte
// leaves its fields unscaled and is listed in `unresolved`.
function qualityScale(q){return q===0?f(.5):q===2?f(3):f(1);}
function mccThrottle(entry,settings){
 if(!entry||!Number.isInteger(entry.flags))throw Error('Native performance throttle entry required');
 const available=settings?.available!==false&&settings!=null,quality=name=>available&&Number.isInteger(settings[name])?settings[name]:null;
 const lighting=quality('lightingQuality'),shadows=quality('shadowQuality'),details=quality('detailsQuality'),unresolved=[];
 let flags=entry.flags;
 const count=(n,s,max)=>{const v=mul(f(n),s),c=v>0?v:0;return Math.trunc(max>c?c:max);},unit=(x,s)=>{const v=mul(x,s),c=v>0?v:0;return 1>c?c:1;};
 const out={quality:{lighting,shadows,details}};
 if(lighting===null)unresolved.push('MCC LightingQuality unavailable: light budgets unscaled');
 const ls=qualityScale(lighting??1);if(lighting===0)flags|=2;
 out.maxCpuDynamicLights=Number.isInteger(entry.maxCpuDynamicLights)?count(entry.maxCpuDynamicLights,ls,1000):null;
 out.cpuLightFadeDistanceScale=Number.isFinite(entry.cpuLightFadeDistanceScale)?unit(entry.cpuLightFadeDistanceScale,ls):null;
 out.maxGpuDynamicLights=Number.isInteger(entry.maxGpuDynamicLights)?count(entry.maxGpuDynamicLights,ls,1000):null;
 out.gpuLightFadeDistanceScale=Number.isFinite(entry.gpuLightFadeDistanceScale)?unit(entry.gpuLightFadeDistanceScale,ls):null;
 if(shadows===null)unresolved.push('MCC ShadowQuality unavailable: shadow budget/size unscaled');
 const ss=qualityScale(shadows??1);if(shadows===0)flags|=4;
 out.budget=count(entry.maxShadowCastingObjects,ss,2000);out.sizeScale=unit(f(entry.shadowQualityLod),ss);
 if(details===null)unresolved.push('MCC DetailsQuality unavailable: object fade modifier unscaled');
 if(Number.isFinite(entry.objectFadeModifier)){const v=mul(f(entry.objectFadeModifier),qualityScale(details??1)),c=v>f(.1)?v:f(.1);out.objectFadeModifier=8>c?c:8;}
 else{out.objectFadeModifier=null;unresolved.push('prepared scene predates the throttle object fade modifier (+0x14) export');}
 out.flags=flags;out.unresolved=unresolved;
 return out;
}
// 18018553c copies the 0x3c-byte entry to 180a7e060; 1800d862c then scales it
// by the MCC graphics byte 182d3a24c: 0 -> 0.5 (and flags|=4 "disable first
// person shadow"), 2 -> 3.0 (80847180), otherwise 1.0. budget clamps to
// [0,2000] (808474c0) and truncates; size scale clamps to [0,1].
function throttleControls(entry,quality){
 if(!entry||!Number.isInteger(entry.flags)||!Number.isInteger(entry.maxShadowCastingObjects)||!Number.isFinite(entry.shadowQualityLod))throw Error('Native performance throttle entry required');
 if(quality===null)return{budget:entry.maxShadowCastingObjects,sizeScale:f(entry.shadowQualityLod),flags:entry.flags,quality:null};
 if(![0,1,2].includes(quality))throw Error('Explicit MCC shadow quality byte (0/1/2) or null required');
 const scale=quality===0?f(.5):quality===2?f(3):f(1);
 const budget=Math.trunc(Math.min(Math.max(mul(entry.maxShadowCastingObjects,scale),0),2000));
 const sizeScale=Math.min(Math.max(mul(entry.shadowQualityLod,scale),0),1);
 return{budget,sizeScale,flags:entry.flags|(quality===0?4:0),quality};
}
// 2a05f4 07a3-07c1: size = float(trunc(diameter)) * sizeScale / 512.
function selectionSize(diameterPixels,sizeScale,baseResolution=BASE_RESOLUTION){
 if(![diameterPixels,sizeScale].every(Number.isFinite))throw Error('Projected diameter and size scale required');
 const t=Number.isFinite(diameterPixels)&&diameterPixels<2147483648&&diameterPixels>=-2147483648?Math.trunc(f(diameterPixels)):-2147483648;
 return div(mul(f(t),sizeScale),f(baseResolution));
}
// 29e848 08b7-092a + explicit shader order in globals/rasterizer_globals:
// 76 shadow_apply_point, 77 shadow_apply_bilinear, 78 shadow_apply_fancy,
// 79 shadow_apply_faster. size>=1 -> 77, size>0.18 -> 79, else 76; the special
// path (8018a1f0 or byte 846bb724) selects 78 (5x5, not decoded here).
function receiverShader(size,{special}){
 if(!Number.isFinite(size)||typeof special!=='boolean')throw Error('Shadow size and special mode required');
 const index=special?78:f(size)>=1?77:f(size)>f(.18)?79:76;
 return{index,filter:{76:'single',77:'nine',79:'four'}[index]??null,name:{76:'shadow_apply_point',77:'shadow_apply_bilinear',78:'shadow_apply_fancy',79:'shadow_apply_faster'}[index]};
}
function targetSize(size,baseResolution=BASE_RESOLUTION){
 const p=mul(f(baseResolution),size),t=p>=2147483648||p< -2147483648?-2147483648:Math.trunc(p);
 return Math.min(512,Math.max(16,t));
}
// 29dd68: root plus every descendant (+0xc first child, +0x8 next sibling),
// each sphere (+0x1c centre, +0x28 radius) expands radial/axial bounds about
// the root centre along the un-normalized cached direction. Both start at
// max(root radius, 0.0002) (8084693c, 29e1ee).
function casterBounds(rootId,direction,lookup){
 if(typeof lookup!=='function'||!vec(direction))throw Error('Native caster hierarchy and direction required');
 const rootNode=lookup(rootId);if(!rootNode||!vec(rootNode.center)||!Number.isFinite(rootNode.radius))throw Error('Native caster root sphere required');
 const start=Math.max(f(rootNode.radius),f(.0002));let bounds={radial:start,axial:start};
 const visited=new Set(),visit=id=>{
  while(id!==-1){
   if(visited.has(id))throw Error('Cyclic native caster hierarchy');visited.add(id);
   const node=lookup(id);if(!node||!vec(node.center)||!Number.isFinite(node.radius)||!Number.isInteger(node.firstChild)||!Number.isInteger(node.nextSibling))throw Error('Native caster child sphere/links required');
   bounds=shadows.expandProjectionBounds(bounds,rootNode.center,direction,{center:node.center,radius:node.radius});
   visit(node.firstChild);id=node.nextSibling;
  }
 };
 if(!Number.isInteger(rootNode.firstChild))throw Error('Native caster child link required');
 visit(rootNode.firstChild);
 return{center:rootNode.center.map(f),radial:bounds.radial,axial:bounds.axial};
}
// 29e0dc: oriented caster box written to the shadow context (+0x2b0).
// direction is cache+0x250 via 28b8d4 (null when the root has no valid cache).
function casterBox(direction,bounds){
 if(!vec(bounds?.center)||![bounds.radial,bounds.axial].every(Number.isFinite))throw Error('Native caster bounds required');
 let d=direction&&vec(direction)?direction.map(f):[0,0,-1]; // 80768f3c
 const n=normalize(d);d=n.length===0?[0,0,1]:n.vector;          // 80768f9c
 const radial=f(bounds.radial),axial=f(bounds.axial),zero=0;
 const near=add(Math.max(Math.abs(d[0]),Math.abs(d[1])),mul(axial,2)),far=add(near,axial);
 const negative=f(-axial),base=[add(mul(negative,d[0]),bounds.center[0]),add(mul(negative,d[1]),bounds.center[1]),add(mul(negative,d[2]),bounds.center[2])];
 const dotY=add(add(mul(d[0],zero),d[1]),mul(d[2],zero));
 let up=Math.abs(dotY)<f(.9)
  ?[sub(mul(d[1],zero),d[2]),sub(mul(d[2],zero),mul(d[0],zero)),sub(d[0],mul(d[1],zero))]
  :[sub(mul(d[1],zero),mul(d[2],zero)),sub(mul(d[2],-1),mul(d[0],zero)),sub(mul(d[0],zero),mul(d[1],-1))];
 up=normalize(up).vector;
 let valid=len3(d)>f(.995)&&len3(up)>f(.995);
 // 80057780 (unit/orthogonal axes check) is only partly decoded: a unit
 // length test is applied here; the orthogonality branch is unverified.
 if(valid)valid=Math.abs(sub(add(add(mul(d[0],d[0]),mul(d[1],d[1])),mul(d[2],d[2])),1))<f(.001);
 if(!valid){d=[0,0,-1];up=[1,0,0];}
 const left=[sub(mul(up[1],d[2]),mul(up[2],d[1])),sub(mul(up[2],d[0]),mul(up[0],d[2])),sub(mul(up[0],d[1]),mul(up[1],d[0]))];
 const half=[mul(far,.5),mul(mul(radial,2),.5),mul(mul(f(1),mul(radial,2)),.5)];
 const position=[0,1,2].map(i=>add(mul(half[0],d[i]),base[i]));
 return{scale:1,forward:d,left,up,position,half,near,far,base,validAxes:valid};
}
// Box as the 16-float transform consumed by 28e74c/volume.packet.
function boxTransform(box){return[box.scale,...box.forward,...box.left,...box.up,...box.position,...box.half].map(f);}
// 29e678: shadow render camera (informational; projection uses the box).
function shadowCamera(box){
 const k=mul(box.half[0],-2);
 return{position:[0,1,2].map(i=>add(mul(k,box.forward[i]),box.position[i])),forward:box.forward.slice(),up:box.up.slice(),fieldOfView:f(.005555555690079927),near:box.half[0],far:add(add(box.half[0],box.half[0]),box.half[0])};
}
// 11f6bc: 4x3 inverse (scale clamp omitted: scale is exactly 1 here).
function inverse4x3(frame){
 const [a,b,c,p]=[frame.a,frame.b,frame.c,frame.position],t=p.map(v=>f(-v));
 return{rows:[[a[0],b[0],c[0]],[a[1],b[1],c[1]],[a[2],b[2],c[2]]].map(r=>r.map(f)),
  translation:[add(add(mul(a[1],t[1]),mul(a[0],t[0])),mul(a[2],t[2])),add(add(mul(b[1],t[1]),mul(b[0],t[0])),mul(b[2],t[2])),add(add(mul(c[0],t[0]),mul(c[1],t[1])),mul(c[2],t[2]))]};
}
// 2a6d7c with the 29e678 viewport (0,0,size,size).
function shadowProjection(box,size){
 if(!Number.isInteger(size)||size<16||size>512)throw Error('Native shadow target size required');
 const F=box.forward,U=box.up;
 let a=[sub(mul(U[2],F[1]),mul(U[1],F[2])),sub(mul(U[0],F[2]),mul(U[2],F[0])),sub(mul(U[1],F[0]),mul(U[0],F[1]))];
 let b=[sub(mul(a[1],F[2]),mul(a[2],F[1])),sub(mul(a[2],F[0]),mul(a[0],F[2])),sub(mul(a[0],F[1]),mul(a[1],F[0]))];
 a=normalize(a).vector;b=normalize(b).vector;const c=normalize(F).vector,k=f(-box.half[0]);
 const frame={a,b,c,position:[0,1,2].map(i=>add(mul(k,F[i]),box.position[i]))};
 const view=inverse4x3(frame),P=[[div(1,box.half[1]),0,0,0],[0,div(1,box.half[2]),0,0],[0,0,div(1,sub(add(box.half[0],box.half[0]),0)),0],[f(-1/size),f(1/size),div(-0,add(box.half[0],box.half[0])),1]];
 return{frame,view,projection:P};
}
// 277084: View_Projection registers = columns of V*P (row-vector), stored
// as 16 floats register-major; the native vertex shaders dot float4(p,1) with
// each register, which is the caster-pass viewRows contract.
function viewProjectionRows(view,P){
 const out=new Float32Array(16),V=[...view.rows,view.translation];
 for(let c=0;c<4;c++)for(let r=0;r<4;r++){let v=add(add(mul(P[0][c],V[r][0]),mul(V[r][1],P[1][c])),mul(V[r][2],P[2][c]));if(r===3)v=add(P[3][c],v);out[c*4+r]=v;}
 return out;
}
// 8027ebec: row_i = (x*B0 + z*B2) + (w*B3 + y*B1), float32 per lane.
const mat4mul=(A,B)=>A.map(row=>[0,1,2,3].map(j=>add(add(mul(row[0],B[0][j]),mul(row[2],B[2][j])),add(mul(row[3],B[3][j]),mul(row[1],B[1][j])))));
// 29e848 ece7-efc4: camera-to-shadow projective rows c0..c2 via 8027ebec.
// main: native render projection of the presented view ([1846bb978]):
// frame {a,b,c,position} (+0xd0..+0xfc) and m00,m11,m20,m21,m30,m31.
function cameraToShadow(main,shadow,size,baseResolution=BASE_RESOLUTION){
 const m=main?.projection,fr=main?.frame;
 if(!fr||![fr.a,fr.b,fr.c,fr.position].every(vec)||!m||!['m00','m11','m20','m21','m30','m31'].every(k=>Number.isFinite(m[k])))throw Error('Native main camera frame and projection required');
 const i00=div(-1,m.m00),i11=div(-1,m.m11);
 const B1=[[i00,0,mul(i00,m.m20),mul(i00,m.m30)],[0,i11,mul(i11,m.m21),mul(i11,m.m31)],[0,0,1,0],[0,0,0,1]];
 const A1=[[fr.a[0],fr.b[0],fr.c[0],fr.position[0]],[fr.a[1],fr.b[1],fr.c[1],fr.position[1]],[fr.a[2],fr.b[2],fr.c[2],fr.position[2]],[0,0,0,1]].map(r=>r.map(f));
 const R1=mat4mul(A1,B1),V=shadow.view,P=shadow.projection;
 const A2=[[V.rows[0][0],V.rows[1][0],V.rows[2][0],V.translation[0]],[V.rows[0][1],V.rows[1][1],V.rows[2][1],V.translation[1]],[V.rows[0][2],V.rows[1][2],V.rows[2][2],V.translation[2]],[0,0,0,1]];
 const R2=mat4mul(A2,R1);
 // P transposed with its x/y translation (half-pixel) entries zeroed (shufps 27h/movss).
 const A3=[[P[0][0],P[1][0],P[2][0],0],[P[0][1],P[1][1],P[2][1],0],[P[0][2],P[1][2],P[2][2],P[3][2]],[P[0][3],P[1][3],P[2][3],P[3][3]]];
 const R3=mat4mul(A3,R2),s=div(f(size),f(baseResolution)),h=mul(s,.5),nh=mul(s,-.5);
 const A4=[[h,0,0,h],[0,nh,0,h],[0,0,1,0],[0,0,0,1]];
 return mat4mul(A4,R3).slice(0,3);
}
// 29e848 f01f-f342: remaining receiver constants. c3/c4 come from the
// atmosphere evaluator 801c5d2c; the caller supplies them or the job reports
// them unresolved. c8.xy is the depth linearization for the SAMPLED depth.
function receiverLighting({rows,inscatter,viewport,depthLinearization,shadowDirection,size,mainM11,screenHeight}){
 if(rows?.length!==3||viewport?.length!==4||depthLinearization?.length!==2||!vec(shadowDirection)||![size,mainM11,screenHeight].every(Number.isFinite))throw Error('Resolved native receiver constant inputs required');
 const L=Array.from({length:10},()=>[0,0,0,0]);
 rows.forEach((r,i)=>L[i]=r.map(f));
 if(inscatter){L[3]=[...inscatter.scale.map(f),0];L[4]=[...inscatter.offset.map(f),0];}
 const [x0,y0,w,h]=viewport.map(f);
 L[6]=[div(1,w),div(1,h),0,0];
 L[7]=[div(2,w),div(-2,h),sub(div(mul(x0,-2),w),1),add(div(add(y0,y0),h),1)];
 L[8]=[f(depthLinearization[0]),f(depthLinearization[1]),div(f(Math.SQRT2),f(size)),f(-div(div(2,mainM11),screenHeight))];
 L[9]=[...shadowDirection.map(v=>f(-v)),0];
 return L;
}
// One 29e848 job from native-sourced inputs. Caster geometry draws, the main
// camera record, raster bias and atmosphere stay caller-owned and are listed.
function buildJob({objectId,alpha,size,special=false,direction,bounds,mainViewRows,main,depthLinearization,viewport,screenHeight,inscatter=null,exposure,gamma=[false,false],caster=null,baseResolution=BASE_RESOLUTION}){
 const unresolved=[];
 const box=casterBox(direction,bounds),pixels=targetSize(size,baseResolution),shader=receiverShader(size,{special});
 const projection=shadowProjection(box,pixels),viewRows=viewProjectionRows(projection.view,projection.projection);
 const transform=boxTransform(box);
 if(!inscatter)unresolved.push('receiver inscatter c3/c4 (801c5d2c atmosphere) not supplied');
 if(!caster)unresolved.push('caster draw packets (native actor geometry/palette) not supplied');
 else if(caster.raster!==CASTER_RASTER||caster.clearDepth!==CASTER_CLEAR_DEPTH)unresolved.push('caster raster/clear differs from native 27924c/277f90(3) contract');
 if(!shader.filter)unresolved.push('receiver shader '+shader.name+' not decoded');
 const job={objectId,alpha:f(alpha),size:f(size),targetSize:pixels,shader,box,camera:shadowCamera(box),projection,casterViewRows:viewRows,transform,unresolved};
 if(mainViewRows){
  const packet=volume.packet(transform,mainViewRows),scissor=viewport.slice();
  job.volume={viewport:viewport.slice(),scissor,packet};
  if(main){
   const rows=cameraToShadow(main,projection,pixels,baseResolution);
   const lighting=receiverLighting({rows,inscatter,viewport,depthLinearization,shadowDirection:box.forward,size:pixels,mainM11:main.projection.m11,screenHeight});
   job.receiver={lighting:new Float32Array(lighting.flat()),exposure,alpha:f(alpha),filter:shader.filter,gamma};
  }
 }
 if(caster)job.caster={...caster,viewport:[0,0,pixels,pixels],scissor:[0,0,pixels,pixels],draws:(caster.draws||[]).map(d=>({...d,viewRows}))};
 return job;
}
const api={BASE_RESOLUTION,SURFACES,GEOMETRY_PASS,CASTER_RASTER,CASTER_CLEAR_DEPTH,nativeCaster,geometryContract,viewDepthLinearization,mainRecordFromGL,d3dViewRows,viewProjection,atmosphereScatter,receiverInscatter,RECEIVER_DARK_MULTIPLIER,receiverExposure,completeReceiver,frameReadiness,throttleEntry,throttleControls,qualityScale,mccThrottle,selectionSize,receiverShader,targetSize,casterBounds,casterBox,boxTransform,shadowCamera,inverse4x3,shadowProjection,viewProjectionRows,cameraToShadow,receiverLighting,buildJob,normalize};
if(common)module.exports=api;root.Halo3ShadowJobs=api;
})(typeof window!=='undefined'?window:globalThis);
