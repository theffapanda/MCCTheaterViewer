/* Halo 3 shadow receiver, captured shaders 28356/28358/28362.
 * Inputs are native LightingPS, ExposurePS and DynamicLightPS values.
 * Sampling and stencil coverage belong to the renderer, not this equation. */
(function(root){'use strict';
const f=Math.fround,add=(a,b)=>f(f(a)+f(b)),mul=(a,b)=>f(f(a)*f(b)),mad=(a,b,c)=>add(mul(a,b),c),sat=x=>Math.min(1,Math.max(0,x));
const dot=(a,b)=>a.reduce((sum,v,i)=>add(sum,mul(v,b[i])),0);
function evaluate(position,depth,encodedNormal,lighting,exposure,alpha,filter,sampleShadow,gamma=[false,false]){
 if(!['single','four','nine'].includes(filter)||lighting.length!==10||lighting.some(v=>v.length!==4||v.some(x=>!Number.isFinite(x)))||exposure.length!==4||exposure.some(x=>!Number.isFinite(x))||typeof sampleShadow!=='function')throw Error('Resolved native shadow receiver inputs required');
 const z=f(1/mad(depth,lighting[8][0],lighting[8][1]));
 const p=[mul(z,mad(position[0],lighting[7][0],lighting[7][2])),mul(z,mad(position[1],lighting[7][1],lighting[7][3])),z,1];
 const projected=dot(p,lighting[2]);
 const normal=encodedNormal.map(v=>mad(v,2,-1));
 const cosine=sat(dot(normal,lighting[9].slice(0,3)));
 let fade=sat(mad(projected,2,-1));fade=mul(fade,fade);fade=mul(mad(-fade,fade,1),alpha);
 const strength=mul(cosine,fade);let attenuation=1;
 if(strength>f(.001)){
  const uv=[dot(p,lighting[0]),dot(p,lighting[1])];
  const tap=(x,y)=>sampleShadow(add(uv[0],x),add(uv[1],y))>=projected?1:0;
  let visibility;
  if(filter==='single')visibility=tap(0,0);
  else{
   const phase=filter==='four'?.5:0;
   const xy=uv.map(v=>{const x=mad(v,512,phase);return f(x-Math.floor(x));});
   const [x,y]=xy,ix=add(1,-x),iy=add(1,-y);
   if(filter==='four'){
    const h=1/1024;
    visibility=mad(mul(ix,iy),tap(-h,-h),mul(mul(x,iy),tap(h,-h)));
    visibility=mad(mul(y,ix),tap(-h,h),visibility);
    visibility=mad(mul(y,x),tap(h,h),visibility);
   }else{
    const h=1/512;
    visibility=mad(mul(iy,ix),tap(-h,-h),mul(tap(0,-h),iy));
    visibility=mad(mul(x,iy),tap(h,-h),visibility);
    visibility=mad(ix,tap(-h,0),visibility);
    visibility=add(visibility,tap(0,0));
    visibility=mad(x,tap(h,0),visibility);
    visibility=mad(mul(y,ix),tap(-h,h),visibility);
    visibility=mad(y,tap(0,h),visibility);
    visibility=mad(mul(y,x),tap(h,h),visibility);
   }
  }
  const base=mad(-fade,cosine,1.01);
  attenuation=filter==='nine'?sat(mad(mul(strength,visibility),.25,base)):sat(mad(visibility,strength,base));
  attenuation=mul(attenuation,attenuation);
 }
 const radiance=lighting[3].slice(0,3).map((v,i)=>mul(mad(-z,v,lighting[4][i]),exposure[0]));
 const encode=(v,g)=>g?f(Math.sqrt(Math.max(0,v))):v;
 return {attenuation,ldr:[...radiance.map(v=>encode(v,gamma[0])),mul(attenuation,exposure[3])],hdr:[...radiance.map(v=>encode(f(v/exposure[1]),gamma[1])),mul(attenuation,exposure[2])]};
}
// nativePixel must use the capture's top-left pixel convention. The caller
// supplies a point/clamp non-comparison shadow sampler and native normal data.
const glsl=`
uniform vec4 shadowLighting[10];
uniform vec4 shadowExposure;
uniform float shadowAlpha;
uniform int shadowFilter;
uniform bvec2 shadowGamma;
uniform sampler2D shadowMap;
float shadowTap(vec2 uv,float reference){return texture(shadowMap,uv).r>=reference?1.:0.;}
void nativeShadowReceiver(vec2 nativePixel,float depth,vec3 encodedNormal,out vec4 ldr,out vec4 hdr){
 float z=1./(depth*shadowLighting[8].x+shadowLighting[8].y);
 vec4 p=vec4(z*(nativePixel*shadowLighting[7].xy+shadowLighting[7].zw),z,1.);
 float projected=dot(p,shadowLighting[2]);
 float cosine=clamp(dot(encodedNormal*2.-1.,shadowLighting[9].xyz),0.,1.);
 float fade=clamp(projected*2.-1.,0.,1.);fade*=fade;fade=(1.-fade*fade)*shadowAlpha;
 float strength=cosine*fade,attenuation=1.;
 if(strength>.001){
  vec2 uv=vec2(dot(p,shadowLighting[0]),dot(p,shadowLighting[1]));float visibility;
  if(shadowFilter==0){visibility=shadowTap(uv,projected);}
  else{
   vec2 xy=fract(uv*512.+(shadowFilter==1?.5:0.)),inverse=1.-xy;
   if(shadowFilter==1){
    float h=1./1024.;
    visibility=inverse.x*inverse.y*shadowTap(uv+vec2(-h,-h),projected)+xy.x*inverse.y*shadowTap(uv+vec2(h,-h),projected);
    visibility+=xy.y*inverse.x*shadowTap(uv+vec2(-h,h),projected);
    visibility+=xy.y*xy.x*shadowTap(uv+vec2(h,h),projected);
   }else{
    float h=1./512.;
    visibility=inverse.y*inverse.x*shadowTap(uv+vec2(-h,-h),projected)+inverse.y*shadowTap(uv+vec2(0.,-h),projected);
    visibility+=xy.x*inverse.y*shadowTap(uv+vec2(h,-h),projected);
    visibility+=inverse.x*shadowTap(uv+vec2(-h,0.),projected);
    visibility+=shadowTap(uv,projected);
    visibility+=xy.x*shadowTap(uv+vec2(h,0.),projected);
    visibility+=xy.y*inverse.x*shadowTap(uv+vec2(-h,h),projected);
    visibility+=xy.y*shadowTap(uv+vec2(0.,h),projected);
    visibility+=xy.y*xy.x*shadowTap(uv+vec2(h,h),projected);
   }
  }
  float base=1.01-fade*cosine;
  attenuation=clamp((shadowFilter==2?strength*visibility*.25:visibility*strength)+base,0.,1.);attenuation*=attenuation;
 }
 vec3 radiance=(-z*shadowLighting[3].xyz+shadowLighting[4].xyz)*shadowExposure.x;
 vec3 high=radiance/shadowExposure.y;
 ldr=vec4(shadowGamma.x?sqrt(max(radiance,vec3(0.))):radiance,attenuation*shadowExposure.w);
 hdr=vec4(shadowGamma.y?sqrt(max(high,vec3(0.))):high,attenuation*shadowExposure.z);
}`;
const api={evaluate,glsl};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3ShadowReceiver=api;
})(typeof window!=='undefined'?window:globalThis);
