(function(root){'use strict';
const vertices=typeof module!=='undefined'&&module.exports?require('./halo3-caster-vertices.js'):root.Halo3CasterVertices;
const volume=typeof module!=='undefined'&&module.exports?require('./halo3-shadow-volume.js'):root.Halo3ShadowVolume;
class Halo3ShadowVolumePass{
 // depthFunction is the scene encoding's "nearer or equal" comparison. Native
 // surface 3 is reversed D32F (27632c sets [846bb86c]) so the captured pass uses
 // GEQUAL; a frame drawn with a standard GL depth encoding (clear 1, LEQUAL)
 // needs LEQUAL for the same z-fail stencil marking.
 constructor(gl,{textureYDown,fragmentSource,depthFunction='GEQUAL'}){
  if(typeof textureYDown!=='boolean')throw Error('Explicit native target orientation required');if(!['GEQUAL','LEQUAL'].includes(depthFunction))throw Error('Explicit scene depth comparison required');this.gl=gl;this.textureYDown=textureYDown;this.depthFunction=depthFunction;
  const program=gl.createProgram();this.program=program;
  for(const[type,source]of[[gl.VERTEX_SHADER,vertices.vertexShader(false,{textureYDown})],[gl.FRAGMENT_SHADER,fragmentSource??'#version 300 es\nprecision highp float;in vec2 nativeDepth;void main(){gl_FragDepth=nativeDepth.x/nativeDepth.y;}']]){const shader=gl.createShader(type);gl.shaderSource(shader,source);gl.compileShader(shader);if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){const error=gl.getShaderInfoLog(shader);gl.deleteShader(shader);gl.deleteProgram(program);throw Error(error);}gl.attachShader(program,shader);gl.deleteShader(shader);}gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  this.uniforms=Object.fromEntries(['nativeViewRows','nativeNodeRows','nativePositionScale','nativePositionOffset','nativeTransformEnabled'].map(n=>[n,gl.getUniformLocation(program,n)]));
  const oldVao=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.VERTEX_ARRAY_BINDING),oldArray=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.ARRAY_BUFFER_BINDING);this.vao=gl.createVertexArray();this.buffer=gl.createBuffer();gl.bindVertexArray(this.vao);gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);gl.bufferData(gl.ARRAY_BUFFER,volume.vertices(),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,4,gl.SHORT,true,8,0);gl.bindVertexArray(oldVao);gl.bindBuffer(gl.ARRAY_BUFFER,oldArray);
 }
 // restore=false: caller owns state restoration (no per-pass GL queries).
 draw({target,viewport,scissor,packet,restore=true}){
  const gl=this.gl;if(!target?.framebuffer||viewport?.length!==4||scissor?.length!==4||packet?.nodeRows?.length!==12||packet?.viewRows?.length!==16||packet?.compression?.length!==12||![...viewport,...scissor,...packet.nodeRows,...packet.viewRows,...packet.compression].every(Number.isFinite))throw Error('Native volume packet and scene depth/stencil target required');
  if(!restore){this.submit(target,viewport,scissor,packet);return;}
  const old={fbo:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DRAW_FRAMEBUFFER_BINDING),viewport:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.VIEWPORT),scissor:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.SCISSOR_BOX),program:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.CURRENT_PROGRAM),vao:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.VERTEX_ARRAY_BINDING),depthFunc:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_FUNC),depthMask:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_WRITEMASK),depthRange:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_RANGE),colorMask:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.COLOR_WRITEMASK),cull:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.CULL_FACE_MODE),front:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.FRONT_FACE)};
  const names=['FUNC','REF','VALUE_MASK','WRITEMASK','FAIL','PASS_DEPTH_FAIL','PASS_DEPTH_PASS'],front=names.map(n=>(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl['STENCIL_'+n])),back=names.map(n=>(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl['STENCIL_BACK_'+n])),toggles=[gl.DEPTH_TEST,gl.STENCIL_TEST,gl.CULL_FACE,gl.SCISSOR_TEST,gl.BLEND,gl.POLYGON_OFFSET_FILL,gl.RASTERIZER_DISCARD],enabled=toggles.map(v=>(globalThis.HaloLocalScene?.glIsEnabled??((g,c)=>g.isEnabled(c)))(gl,v));
  try{this.submit(target,viewport,scissor,packet);}finally{
   gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,old.fbo);gl.viewport(...old.viewport);gl.scissor(...old.scissor);gl.useProgram(old.program);gl.bindVertexArray(old.vao);gl.depthFunc(old.depthFunc);gl.depthMask(old.depthMask);gl.depthRange(...old.depthRange);gl.colorMask(...old.colorMask);gl.cullFace(old.cull);gl.frontFace(old.front);
   for(const[face,s]of[[gl.FRONT,front],[gl.BACK,back]]){gl.stencilFuncSeparate(face,s[0],s[1],s[2]);gl.stencilMaskSeparate(face,s[3]);gl.stencilOpSeparate(face,s[4],s[5],s[6]);}toggles.forEach((v,i)=>enabled[i]?gl.enable(v):gl.disable(v));
  }
 }
 // Sets every state the two stencil draws depend on.
 submit(target,viewport,scissor,packet){
  const gl=this.gl;
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,target.framebuffer);gl.viewport(...viewport);gl.scissor(...scissor);gl.enable(gl.SCISSOR_TEST);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl[this.depthFunction]);gl.depthMask(false);gl.depthRange(0,1);gl.colorMask(false,false,false,false);gl.disable(gl.BLEND);gl.disable(gl.POLYGON_OFFSET_FILL);gl.disable(gl.RASTERIZER_DISCARD);gl.enable(gl.CULL_FACE);gl.frontFace(this.textureYDown?gl.CCW:gl.CW);gl.enable(gl.STENCIL_TEST);gl.stencilMask(127);gl.useProgram(this.program);gl.bindVertexArray(this.vao);
  const u=this.uniforms;gl.uniform4fv(u.nativeViewRows,packet.viewRows);gl.uniform4fv(u.nativeNodeRows,packet.nodeRows);gl.uniform4fv(u.nativePositionScale,packet.compression.subarray(0,4));gl.uniform4fv(u.nativePositionOffset,packet.compression.subarray(4,8));gl.uniform1i(u.nativeTransformEnabled,1);
  gl.cullFace(gl.BACK);gl.stencilFunc(gl.ALWAYS,64,0);gl.stencilOp(gl.ZERO,gl.REPLACE,gl.ZERO);gl.drawArrays(gl.TRIANGLES,0,84);
  gl.cullFace(gl.FRONT);gl.stencilFunc(gl.EQUAL,64,255);gl.stencilOp(gl.KEEP,gl.ZERO,gl.KEEP);gl.drawArrays(gl.TRIANGLES,0,84);
 }
 dispose(){this.gl.deleteProgram(this.program);this.gl.deleteVertexArray(this.vao);this.gl.deleteBuffer(this.buffer);}
}
if(typeof module!=='undefined'&&module.exports)module.exports=Halo3ShadowVolumePass;root.Halo3ShadowVolumePass=Halo3ShadowVolumePass;
})(typeof window!=='undefined'?window:globalThis);
