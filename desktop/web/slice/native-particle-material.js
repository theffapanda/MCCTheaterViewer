import * as T from './three.module.js';
import {particleResourceLayer} from './particle-resource-identity.js';
import {sourceRadiance} from './scene-radiance.js';

// Atlas views own their UV transform and dispose event, but share unchanged
// pixels. Texture.copy normally marks that shared Source dirty; suppress only
// that copy-time notification, leaving future image updates fully functional.
function particleTextureView(base){
 const view=new base.constructor();
 Object.defineProperty(view,'needsUpdate',{configurable:true,set(){}});
 try{view.copy(base);}finally{delete view.needsUpdate;}
 view.version=Math.max(1,base.version);
 // The image is the base's (one Source), so whether the host holds it is the base's answer too, at any later time: a base
 // becomes host-owned when its size arrives (preview.js texture()), often after its views exist. A view that kept its
 // copy-time answer was uploaded by three with a pixel-less image (12-14: 36 texSubImage2D errors a Guardian load).
 if(!base.isCubeTexture){
  Object.defineProperty(view,'isExternalTexture',{configurable:true,get:()=>base.isExternalTexture===true,set(){}});
  delete view.userData.hostTexture;Object.defineProperty(view.userData,'hostTexture',{configurable:true,enumerable:true,get:()=>base.userData?.hostTexture,set(){}});
 }
 return view;
}

// Alpha-channel blend of halo3.dll 180277D38 (blend mode -> packed state; bits 13-17 src,
// 18-22 dst, 23-25 op, D3D11 enums): 1 additive 3C884442, 2 multiply 3C84E429, 3 alpha_blend
// 3C98A4C5, 4 double_multiply 3C94E469, 5 pre_multiplied_alpha 3C9844C2, 6 maximum 3E885442,
// 7 multiply_add 3C9844C2, 8 add_src_times_dstalpha 3C88E447, 9 add_src_times_srcalpha
// 3C88A445, 10 inv_alpha_blend 3C94C4A6. Unknown modes keep the destination alpha.
function nativeAlphaBlend(mode){
 switch(mode){
  case 1:return [T.OneFactor,T.OneFactor,T.AddEquation];
  case 2:return [T.DstAlphaFactor,T.ZeroFactor,T.AddEquation];
  case 3:return [T.SrcAlphaFactor,T.OneMinusSrcAlphaFactor,T.AddEquation];
  case 4:return [T.DstAlphaFactor,T.SrcAlphaFactor,T.AddEquation];
  case 5:case 7:return [T.OneFactor,T.OneMinusSrcAlphaFactor,T.AddEquation];
  case 6:return [T.OneFactor,T.OneFactor,T.MaxEquation];
  case 8:return [T.DstAlphaFactor,T.OneFactor,T.AddEquation];
  case 9:return [T.SrcAlphaFactor,T.OneFactor,T.AddEquation];
  case 10:return [T.OneMinusSrcAlphaFactor,T.SrcAlphaFactor,T.AddEquation];
  default:return null;
 }
}
// Quad particles drawn as world-space meshes instead of screen-facing sprites. "parallel to
// direction" (particle_render billboard type 2) stretches along velocity; a sprite would lay
// every spark flat across the screen. HaloPrototype.nativeParticleSpawn=false restores sprites.
export function nativeMeshParticle(layer){return layer.style==='Vertical'||layer.style==='ParallelToDirection'&&!!globalThis.window&&globalThis.window.HaloPrototype?.nativeParticleSpawn!==false;}
const rewrittenShaders=new Map();
// Particle albedo options and remap_alpha follow particle_render.hlsl.
export function nativeParticleMaterial(layer,textures){
 const get=file=>textures instanceof Map?textures.get(file):textures[file];
 const options=layer.shaderOptions||[],albedo=options[0]||0,bindings=layer.shaderTextures||[{file:layer.texture,transform:[1,1,0,0]}],samplerViews=[];
 const sample=binding=>{const original=binding&&get(binding.file);if(!original||binding.colorSpace!=='srgb'||original.colorSpace===T.SRGBColorSpace)return original;const view=particleTextureView(original);view.colorSpace=T.SRGBColorSpace;view.version++;samplerViews.push(view);return view;};
 const base=sample(bindings[0]),map=particleTextureView(base);
 const uniforms={nativeBase:{value:base},nativeAlpha:{value:sample(bindings[albedo===3||albedo===5?2:1])||base},nativePalette:{value:sample(bindings[1])||base},nativeFrame:{value:new T.Vector4(0,0,1,1)},nativeFrameNext:{value:new T.Vector4(0,0,1,1)},nativeFrameBlend:{value:0},nativeMirror:{value:new T.Vector2()},nativeScroll:{value:new T.Vector2()},nativePaletteV:{value:0},nativeBlackPoint:{value:0},nativeBaseTransform:{value:new T.Vector4(...(bindings[0].transform||[1,1,0,0]))},nativeAlphaTransform:{value:new T.Vector4(...(bindings[albedo===3||albedo===5?2:1]?.transform||[1,1,0,0]))}};
 const meshParticle=nativeMeshParticle(layer);
 const Material=meshParticle?T.MeshBasicMaterial:T.SpriteMaterial;
 const material=new Material({map,...(meshParticle?{side:T.DoubleSide}:{}),transparent:true,depthTest:true,depthWrite:false,toneMapped:false,premultipliedAlpha:layer.blend===5,blending:T.CustomBlending,blendEquation:T.AddEquation,blendSrc:layer.blend===1||layer.blend===5?T.OneFactor:T.SrcAlphaFactor,blendDst:layer.blend===1||layer.blend===9?T.OneFactor:layer.blend===2?T.ZeroFactor:T.OneMinusSrcAlphaFactor});
 if(layer.blend===2)material.blendSrc=T.DstColorFactor;
 if(layer.blend===8){material.blendSrc=T.DstAlphaFactor;material.blendDst=T.OneFactor;}
 if(layer.blend===0){material.blending=T.NoBlending;material.depthWrite=true;}
 // Multiply output is a destination factor, not radiance. particle_render's vertex stage applies no
 // v_exposure for blend_mode multiply, and blend.fx routes it through
 // convert_to_render_target_multiplicative: LDR = HDR = lerp(1,colour,alpha) times the alpha adjusts,
 // with no DARK_COLOR_MULTIPLIER. Every tag_test g_exposure writer (1408A3DA0, 1408A3E80, 1408A44AB)
 // sets .zw = 1. The default 'emissive' contract scaled the factor by exposure and divided the HDR copy
 // by the bloom range, so the whole quad, alpha 0 included, tinted the scene: frag grenade
 // fireball_dark_medium drew a square cloud.
 if(layer.blend===2)sourceRadiance(material,'multiplicative');
 // Scene LDR alpha is not read by bloom or the final composite (alpha = graded luminance);
 // it is the native motion-blur inhibition channel (displacement_motion_blur
 // weight = 1 - alpha). Native blend states (halo3.dll 180277D38; separate-alpha mode 0 via
 // 180277EEC) apply the colour factors to alpha, and particle_render returns
 // CONVERT_TO_RENDER_TARGET_FOR_BLEND(blended) with alpha = blended.w (LDR_ALPHA_ADJUST 1).
 // Only the (opt-in) motion blur reads this channel; otherwise keep the prior coverage alpha.
 const alphaFactors=globalThis.window?.HaloPrototype?.motionBlur!==false?nativeAlphaBlend(layer.blend):null;
 if(alphaFactors){material.blendSrcAlpha=alphaFactors[0];material.blendDstAlpha=alphaFactors[1];material.blendEquationAlpha=alphaFactors[2];}
 else{material.blendSrcAlpha=T.ZeroFactor;material.blendDstAlpha=T.OneFactor;}
 material.userData.nativeUniforms=uniforms;
 Object.defineProperty(material.userData,'nativeParticleSource',{value:{layer,resourceLayer:particleResourceLayer(layer),textures,batchKey:JSON.stringify([layer.blend,albedo,options[5]||0,options[6]||0,bindings,layer.shaderConstants?.depth_fade_range?.[0]??1,options[9]===1?layer.shaderConstants?.self_illum_color?.slice(0,3)||[0,0,0]:[0,0,0]])}});
 uniforms.nativeFrameUvScales={value:new T.Vector2(1,1)};
 material.addEventListener('dispose',()=>{for(const view of samplerViews)view.dispose();});
 // Only the authored soft-depth option samples scene depth in this shader.
 material.userData.nativeDepthConsumer=!!options[5];
 // H3EK particle_render.hlsl lighting category (rmdf order: none, per_pixel_ravi_order_3,
 // per_vertex_ravi_order_0). Per-pixel: blended.rgb*=lerp(ravi_order_0,ravi_order_3,blended.a)
 // (MODULATE_LIGHTING_BY_ALPHA) after blended*=m_color and before m_color_add. Per-vertex:
 // m_color.rgb*=ravi_order_0, also before m_color_add. Coefficients are the packed
 // lighting_constants[10] the viewer already uploads as objectSH. The supplier
 // (scene) enables lighting only when the effect's lightprobe source is resolved;
 // otherwise the pass stays unlit and the layer is reported unresolved.
 const lighting=options[3]||0;
 Object.assign(uniforms,{nativeLightingEnabled:{value:0},nativeLightingSH:{value:new Float32Array(40)}});
 material.userData.nativeLighting=lighting;
 Object.assign(uniforms,{nativeSceneDepth:{value:null},nativeDepthAvailable:{value:0},nativeResolution:{value:new T.Vector2(1,1)},nativeCameraRange:{value:new T.Vector2(.025,180)},nativeDepthFadeRange:{value:layer.shaderConstants?.depth_fade_range?.[0]??1},nativeColorAdd:{value:new T.Vector3(...(options[9]===1?layer.shaderConstants?.self_illum_color?.slice(0,3)||[0,0,0]:[0,0,0]))}});
 const variant=`native-particle-${meshParticle?'mesh':'sprite'}-${albedo}-${options[5]||0}-${options[6]||0}-${layer.blend}-light${lighting}`;
 material.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,uniforms);
  // The rewrite below depends only on the input source and on variant (every option it
  // reads), so each material after the first reuses the identical rewritten text.
  const variants=rewrittenShaders.get(variant)??rewrittenShaders.set(variant,new Map()).get(variant),inputVertex=shader.vertexShader,inputFragment=shader.fragmentShader;
  const fragments=variants.get(inputVertex)??variants.set(inputVertex,new Map()).get(inputVertex),cached=fragments.get(inputFragment);
  if(cached){shader.vertexShader=cached[0];shader.fragmentShader=cached[1];return;}
  shader.vertexShader='varying vec2 nativeBillboardUv;varying float nativeViewDepth;\n'+shader.vertexShader;
  shader.vertexShader=shader.vertexShader.replace('void main() {','void main() {\n nativeBillboardUv=uv;');
  shader.vertexShader=meshParticle?
   shader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\nnativeViewDepth=-mvPosition.z;'):
   shader.vertexShader.replace('gl_Position = projectionMatrix * mvPosition;','nativeViewDepth=-mvPosition.z;gl_Position = projectionMatrix * mvPosition;');
  shader.fragmentShader=`varying vec2 nativeBillboardUv;varying float nativeViewDepth;
uniform sampler2D nativeBase,nativeAlpha,nativePalette;
uniform sampler2D nativeSceneDepth;
uniform vec2 nativeResolution,nativeCameraRange;
uniform float nativeDepthAvailable,nativeDepthFadeRange;
uniform vec3 nativeColorAdd;
uniform vec4 nativeFrame,nativeFrameNext,nativeBaseTransform,nativeAlphaTransform;
uniform vec2 nativeMirror,nativeScroll;
uniform float nativePaletteV,nativeBlackPoint,nativeFrameBlend;
uniform vec2 nativeFrameUvScales;
uniform float nativeLightingEnabled;
uniform vec4 nativeLightingSH[10];
// H3EK spherical_harmonics_fx ravi_order_0 / ravi_order_3 on packed lighting_constants.
vec3 nativeRavi0(){return .886227*nativeLightingSH[0].rgb/3.1415926535;}
vec3 nativeRavi3(vec3 n){vec3 x1=vec3(dot(n,nativeLightingSH[1].rgb),dot(n,nativeLightingSH[2].rgb),dot(n,nativeLightingSH[3].rgb));vec3 a=n.xyz*n.yzx;vec3 x2=vec3(dot(a,nativeLightingSH[4].rgb),dot(a,nativeLightingSH[5].rgb),dot(a,nativeLightingSH[6].rgb));vec4 b=vec4(n*n,1./3.);vec3 x3=vec3(dot(b,nativeLightingSH[7]),dot(b,nativeLightingSH[8]),dot(b,nativeLightingSH[9]));return (.886227*nativeLightingSH[0].rgb-1.023328*x1-.858086*x2-.429043*x3)/3.1415926535;}
vec4 nativeSample(vec2 billboard,vec4 frame,float scale){
 vec2 sprite=billboard*frame.zw*scale+frame.xy+0.5*(1.0-scale)*frame.zw+nativeScroll*abs(frame.zw);
 vec4 sampleBase=texture2D(nativeBase,sprite*nativeBaseTransform.xy+nativeBaseTransform.zw);
 ${[2,3,5].includes(albedo)?'sampleBase=texture2D(nativePalette,vec2(sampleBase.r,nativePaletteV));':''}
 ${[1,3,4,5].includes(albedo)?`sampleBase.a=texture2D(nativeAlpha,${albedo===1||albedo===3?'billboard':'sprite'}*nativeAlphaTransform.xy+nativeAlphaTransform.zw).a;`:''}
 return sampleBase;
}
`+shader.fragmentShader;
  shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`vec2 nativeUv=mix(nativeBillboardUv,1.0-nativeBillboardUv,nativeMirror);
vec4 nativeTexel=mix(nativeSample(nativeUv,nativeFrame,nativeFrameUvScales.x),nativeSample(nativeUv,nativeFrameNext,nativeFrameUvScales.y),nativeFrameBlend);
${options[5]?`if(nativeDepthAvailable>0.5){float z=texture2D(nativeSceneDepth,gl_FragCoord.xy/nativeResolution).r;float n=nativeCameraRange.x,f=nativeCameraRange.y;float sceneDepth=2.0*n*f/(f+n-(2.0*z-1.0)*(f-n));nativeTexel.a*=clamp((sceneDepth-nativeViewDepth)/max(nativeDepthFadeRange,0.00001),0.0,1.0);}`:''}
${options[6]?'float bp=min(0.99999,max(0.0,nativeBlackPoint));float midpoint=(bp+1.0)*0.5;nativeTexel.a=midpoint*clamp((nativeTexel.a-bp)/(midpoint-bp),0.0,1.0)+clamp(nativeTexel.a-midpoint,0.0,1.0);':''}
diffuseColor*=nativeTexel;
${lighting===1&&!meshParticle?`// Screen-facing billboard_basis: (-Camera_Left, Camera_Up); surface_basis normal
// = cross of the two = world camera backward. Curvature is required to be 0
// by the supplier (tan(0)=0 leaves the flat normal), so no per-vertex bend.
if(nativeLightingEnabled>0.5){vec3 nativeN=normalize(vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]));diffuseColor.rgb*=mix(nativeRavi0(),nativeRavi3(nativeN),diffuseColor.a);}`:''}
${lighting===2?'if(nativeLightingEnabled>0.5)diffuseColor.rgb*=nativeRavi0();':''}
${layer.blend===2?'diffuseColor.rgb=mix(vec3(1.0),diffuseColor.rgb,diffuseColor.a);':'diffuseColor.rgb+=nativeColorAdd;'}
// SpriteMaterial has no premultiplied_alpha_fragment. Native render-target
// conversion multiplies linear RGB by alpha before One/OneMinusSrcAlpha.
${layer.blend===5&&!meshParticle?'diffuseColor.rgb*=diffuseColor.a;':''}`);
  fragments.set(inputFragment,[shader.vertexShader,shader.fragmentShader]);
 };
 material.customProgramCacheKey=()=>variant;
 return material;
}
