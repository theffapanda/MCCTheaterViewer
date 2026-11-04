(function(root){'use strict';
const common=typeof module!=='undefined'&&module.exports,Volume=common?require('./halo3-shadow-volume-pass.js'):root.Halo3ShadowVolumePass,receiver=common?require('./halo3-shadow-receiver.js'):root.Halo3ShadowReceiver;
class Halo3ShadowReceiverPass extends Volume{
 // structureDepth (optional, unit 3): depth copied after the structure pass,
 // before objects/actors. A pixel whose final depth differs was written by an
 // object that has no albedo-entry normal in surface 20, so it is excluded:
 // output alpha 1 with ONE_MINUS_SRC_ALPHA/SRC_ALPHA leaves both targets
 // unchanged while the stencil is still reset for the next job.
 constructor(gl,{textureYDown,depthFunction}){
  // objectCoverage: the caller's object geometry pass wrote the normals of world-opaque objects
  // and actors into surface 20 with alpha 1 (after clearing its alpha), so those pixels receive
  // as natively (180278e54 draws them before 284638). Other non-structure pixels stay excluded.
  super(gl,{textureYDown,depthFunction,fragmentSource:'#version 300 es\nprecision highp float;precision highp sampler2D;uniform sampler2D sceneDepth,sceneNormal,structureDepth;uniform bool structureOnly,objectCoverage;uniform float sceneHeight;layout(location=0)out vec4 ldr;layout(location=1)out vec4 hdr;\n'+receiver.glsl+'\nvoid main(){ivec2 p=ivec2(gl_FragCoord.xy);float depth=texelFetch(sceneDepth,p,0).r;vec4 normal=texelFetch(sceneNormal,p,0);if(structureOnly&&depth!=texelFetch(structureDepth,p,0).r&&!(objectCoverage&&normal.a>.5)){ldr=vec4(0.,0.,0.,1.);hdr=vec4(0.,0.,0.,1.);return;}vec2 nativePixel=vec2(gl_FragCoord.x,'+(textureYDown?'gl_FragCoord.y':'sceneHeight-gl_FragCoord.y')+');nativeShadowReceiver(nativePixel,depth,normal.rgb,ldr,hdr);}'});
  for(const name of['shadowLighting[0]','shadowExposure','shadowAlpha','shadowFilter','shadowGamma','shadowMap','sceneDepth','sceneNormal','sceneHeight','structureDepth','structureOnly','objectCoverage'])this.uniforms[name]=gl.getUniformLocation(this.program,name);
  this.sampler=gl.createSampler();for(const name of[gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.samplerParameteri(this.sampler,name,gl.NEAREST);for(const name of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.samplerParameteri(this.sampler,name,gl.CLAMP_TO_EDGE);gl.samplerParameteri(this.sampler,gl.TEXTURE_COMPARE_MODE,gl.NONE);
 }
 // restore=false: caller owns state restoration, including the sampler
 // objects bound to units 0-3 (no per-pass GL queries).
 draw({target,viewport,scissor,packet,shadowMap,sceneDepth,sceneNormal,structureDepth=null,objectCoverage=false,lighting,exposure,alpha,filter,gamma,restore=true}){
  const gl=this.gl,index={single:0,four:1,nine:2}[filter];
  if(!target?.framebuffer||!shadowMap||!sceneDepth||!sceneNormal||viewport?.length!==4||scissor?.length!==4||packet?.nodeRows?.length!==12||packet?.viewRows?.length!==16||packet?.compression?.length!==12||lighting?.length!==40||exposure?.length!==4||gamma?.length!==2||index===undefined||![...lighting,...exposure,alpha].every(Number.isFinite))throw Error('Resolved native shadow receiver packet required');
  const submit=()=>{
   gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,target.framebuffer);gl.viewport(...viewport);gl.scissor(...scissor);gl.enable(gl.SCISSOR_TEST);gl.disable(gl.DEPTH_TEST);gl.depthMask(true);gl.colorMask(true,true,true,false);gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);gl.blendFunc(gl.ONE_MINUS_SRC_ALPHA,gl.SRC_ALPHA);gl.disable(gl.POLYGON_OFFSET_FILL);gl.disable(gl.RASTERIZER_DISCARD);gl.disable(gl.DITHER);gl.enable(gl.CULL_FACE);gl.frontFace(this.textureYDown?gl.CCW:gl.CW);gl.cullFace(gl.BACK);gl.enable(gl.STENCIL_TEST);gl.stencilMask(127);gl.stencilFunc(gl.EQUAL,64,255);gl.stencilOp(gl.KEEP,gl.KEEP,gl.ZERO);gl.useProgram(this.program);gl.bindVertexArray(this.vao);
   const u=this.uniforms;gl.uniform4fv(u.nativeViewRows,packet.viewRows);gl.uniform4fv(u.nativeNodeRows,packet.nodeRows);gl.uniform4fv(u.nativePositionScale,packet.compression.subarray(0,4));gl.uniform4fv(u.nativePositionOffset,packet.compression.subarray(4,8));gl.uniform1i(u.nativeTransformEnabled,1);gl.uniform4fv(u['shadowLighting[0]'],lighting);gl.uniform4fv(u.shadowExposure,exposure);gl.uniform1f(u.shadowAlpha,alpha);gl.uniform1i(u.shadowFilter,index);gl.uniform2iv(u.shadowGamma,gamma.map(Number));gl.uniform1f(u.sceneHeight,target.height);
   for(const[i,name,texture]of[[0,'shadowMap',shadowMap],[1,'sceneDepth',sceneDepth],[2,'sceneNormal',sceneNormal],[3,'structureDepth',structureDepth??sceneDepth]]){gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,texture);gl.bindSampler(i,this.sampler);gl.uniform1i(u[name],i);}gl.uniform1i(u.structureOnly,structureDepth?1:0);gl.uniform1i(u.objectCoverage,structureDepth&&objectCoverage?1:0);gl.drawArrays(gl.TRIANGLES,0,84);
  };
  if(!restore){submit();return;}
  const old={fbo:gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),viewport:gl.getParameter(gl.VIEWPORT),scissor:gl.getParameter(gl.SCISSOR_BOX),program:gl.getParameter(gl.CURRENT_PROGRAM),vao:gl.getParameter(gl.VERTEX_ARRAY_BINDING),depthMask:gl.getParameter(gl.DEPTH_WRITEMASK),colorMask:gl.getParameter(gl.COLOR_WRITEMASK),cull:gl.getParameter(gl.CULL_FACE_MODE),front:gl.getParameter(gl.FRONT_FACE),active:gl.getParameter(gl.ACTIVE_TEXTURE),blend:[gl.BLEND_SRC_RGB,gl.BLEND_DST_RGB,gl.BLEND_SRC_ALPHA,gl.BLEND_DST_ALPHA,gl.BLEND_EQUATION_RGB,gl.BLEND_EQUATION_ALPHA].map(v=>gl.getParameter(v))};
  const names=['FUNC','REF','VALUE_MASK','WRITEMASK','FAIL','PASS_DEPTH_FAIL','PASS_DEPTH_PASS'],front=names.map(n=>gl.getParameter(gl['STENCIL_'+n])),back=names.map(n=>gl.getParameter(gl['STENCIL_BACK_'+n])),toggles=[gl.DEPTH_TEST,gl.STENCIL_TEST,gl.CULL_FACE,gl.SCISSOR_TEST,gl.BLEND,gl.POLYGON_OFFSET_FILL,gl.RASTERIZER_DISCARD,gl.DITHER],enabled=toggles.map(v=>gl.isEnabled(v)),textures=[];
  for(let i=0;i<4;i++){gl.activeTexture(gl.TEXTURE0+i);textures.push([gl.getParameter(gl.TEXTURE_BINDING_2D),gl.getParameter(gl.SAMPLER_BINDING)]);}
  try{submit();}finally{
   gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,old.fbo);gl.viewport(...old.viewport);gl.scissor(...old.scissor);gl.useProgram(old.program);gl.bindVertexArray(old.vao);gl.depthMask(old.depthMask);gl.colorMask(...old.colorMask);gl.cullFace(old.cull);gl.frontFace(old.front);gl.blendFuncSeparate(...old.blend.slice(0,4));gl.blendEquationSeparate(...old.blend.slice(4));for(const[face,s]of[[gl.FRONT,front],[gl.BACK,back]]){gl.stencilFuncSeparate(face,s[0],s[1],s[2]);gl.stencilMaskSeparate(face,s[3]);gl.stencilOpSeparate(face,s[4],s[5],s[6]);}toggles.forEach((v,i)=>enabled[i]?gl.enable(v):gl.disable(v));textures.forEach(([texture,sampler],i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,texture);gl.bindSampler(i,sampler);});gl.activeTexture(old.active);
  }
 }
 dispose(){this.gl.deleteSampler(this.sampler);super.dispose();}
}
if(common)module.exports=Halo3ShadowReceiverPass;root.Halo3ShadowReceiverPass=Halo3ShadowReceiverPass;
})(typeof window!=='undefined'?window:globalThis);
