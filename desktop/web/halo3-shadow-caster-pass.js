/* Explicit native caster pass. Inputs must be selected native draw packets.
 * Owns no scene/actor eligibility and never substitutes generic material bones. */
(function(root){'use strict';
const shaders=typeof module!=='undefined'&&module.exports?require('./halo3-caster-vertices.js'):root.Halo3CasterVertices;
// shadow_generate with alpha_test on (H3EK alpha_test_fx.hlsl_include calc_alpha_test_on_ps):
// alpha = alpha_test_map.a at the transformed texcoord, clip(alpha - 0.5) always.
const alphaTestFragment=`#version 300 es
precision highp float;in vec2 nativeTexcoord;uniform sampler2D nativeAlphaTestMap;uniform vec4 nativeAlphaTestTransform;
void main(){if(texture(nativeAlphaTestMap,nativeTexcoord*nativeAlphaTestTransform.xy+nativeAlphaTestTransform.zw).a-.5<0.)discard;}`;
class Halo3ShadowCasterPass{
 constructor(gl){this.gl=gl;this.programs=new Map();this.meshes=new Set();}
 program(skinned,alphaTest=false){
  const programKey=(skinned?'skinned':'rigid')+(alphaTest?':alpha-test':'');
  if(this.programs.has(programKey))return this.programs.get(programKey);
  const gl=this.gl,p=gl.createProgram();
  try{for(const[type,source]of[[gl.VERTEX_SHADER,shaders.vertexShader(skinned,{textureYDown:true})],[gl.FRAGMENT_SHADER,alphaTest?alphaTestFragment:shaders.depthFragment]]){const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){const error=gl.getShaderInfoLog(s);gl.deleteShader(s);throw Error(error);}gl.attachShader(p,s);gl.deleteShader(s);}gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));}catch(error){gl.deleteProgram(p);throw error;}
  const uniforms=Object.fromEntries(['nativeViewRows','nativeNodeRows','nativePositionScale','nativePositionOffset','nativeUvScaleOffset','nativeTransformEnabled','nativeAlphaTestMap','nativeAlphaTestTransform'].map(n=>[n,gl.getUniformLocation(p,n)])),entry={program:p,uniforms};this.programs.set(programKey,entry);return entry;
 }
 createMesh({buffers,attributes,indices,indexType,topology,count,indexOffset=0}){
  const gl=this.gl;if(![gl.UNSIGNED_SHORT,gl.UNSIGNED_INT].includes(indexType)||![gl.TRIANGLES,gl.TRIANGLE_STRIP].includes(topology)||!Number.isInteger(count)||count<0)throw Error('Explicit native caster index layout required');
  const previousVao=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.VERTEX_ARRAY_BINDING),previousArray=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.ARRAY_BUFFER_BINDING),vao=gl.createVertexArray(),owned=[];
  try{gl.bindVertexArray(vao);for(const a of attributes){if(![0,1,5,6].includes(a.location))throw Error('Unsupported native caster attribute');const buffer=gl.createBuffer();owned.push(buffer);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,buffers[a.buffer],gl.STATIC_DRAW);gl.enableVertexAttribArray(a.location);if(a.integer)gl.vertexAttribIPointer(a.location,a.size,a.type,a.stride,a.offset);else gl.vertexAttribPointer(a.location,a.size,a.type,a.normalized,a.stride,a.offset);}const index=gl.createBuffer();owned.push(index);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);}catch(error){for(const b of owned)gl.deleteBuffer(b);gl.deleteVertexArray(vao);throw error;}finally{gl.bindVertexArray(previousVao);gl.bindBuffer(gl.ARRAY_BUFFER,previousArray);}
  const mesh={vao,owned,indexType,topology,count,indexOffset};this.meshes.add(mesh);return mesh;
 }
 // restore=false: the caller owns state restoration (Halo3ProjectedShadows
 // stateRestore 'reset'); no per-pass synchronous GL queries.
 draw({target,viewport,scissor,clearDepth,raster,draws,restore=true}){
  const gl=this.gl;
  // raster is the D3D11_RASTERIZER_DESC built by halo3.dll 2ad398 for the
  // caster draw (Halo3ShadowJobs.CASTER_RASTER): SOLID, CULL_FRONT,
  // FrontCounterClockwise FALSE, DepthClip TRUE, DepthBiasClamp FLT_MAX.
  // The vertex shader negates clip y (textureYDown), so D3D clockwise front
  // faces are GL counter-clockwise: cullFace(FRONT)+frontFace(CCW) below.
  // DepthBias is in D24 UNORM units (2^-24), the GL polygonOffset unit for
  // the DEPTH24_STENCIL8 target; slope maps to the polygonOffset factor.
  if(!target?.framebuffer||viewport?.length!==4||scissor?.length!==4||![...viewport,...scissor,clearDepth,raster?.depthBias,raster?.slopeScaledDepthBias].every(Number.isFinite)||!Number.isInteger(raster.depthBias)||raster.depthBiasClamp!==Math.fround(3.4028234663852886e38)||raster.fillMode!==3||raster.cullMode!==2||raster.frontCCW!==false||raster.depthClip!==true)throw Error('Resolved supported native caster target and raster contract required');
  for(const d of draws){if(!this.meshes.has(d.mesh)||typeof d.skinned!=='boolean'||typeof d.transformEnabled!=='boolean'||d.viewRows?.length!==16||d.nodeRows?.length!==(d.skinned?210:3)*4||d.compression?.length!==12||d.alphaTest&&(!d.alphaTest.texture||d.alphaTest.transform?.length!==4))throw Error('Native caster geometry, palette, compression and view packet required');this.program(d.skinned,!!d.alphaTest);}
  const sampled=draws.some(d=>d.alphaTest);
  const state=restore?{framebuffer:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DRAW_FRAMEBUFFER_BINDING),viewport:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.VIEWPORT),scissor:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.SCISSOR_BOX),program:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.CURRENT_PROGRAM),vao:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.VERTEX_ARRAY_BINDING),depthFunc:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_FUNC),depthMask:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_WRITEMASK),depthClear:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_CLEAR_VALUE),depthRange:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_RANGE),cull:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.CULL_FACE_MODE),front:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.FRONT_FACE),factor:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.POLYGON_OFFSET_FACTOR),units:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.POLYGON_OFFSET_UNITS),
   texture:sampled?(()=>{const active=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.ACTIVE_TEXTURE);gl.activeTexture(gl.TEXTURE0);const unit0=[(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.TEXTURE_BINDING_2D),(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.SAMPLER_BINDING)];gl.activeTexture(active);return {active,unit0};})():null}:null;
  const toggles=[gl.DEPTH_TEST,gl.STENCIL_TEST,gl.BLEND,gl.CULL_FACE,gl.SCISSOR_TEST,gl.POLYGON_OFFSET_FILL,gl.RASTERIZER_DISCARD],enabled=restore?toggles.map(v=>(globalThis.HaloLocalScene?.glIsEnabled??((g,c)=>g.isEnabled(c)))(gl,v)):null;
  try{
   gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,target.framebuffer);gl.viewport(...viewport);gl.disable(gl.SCISSOR_TEST);gl.depthMask(true);gl.clearDepth(clearDepth);gl.clear(gl.DEPTH_BUFFER_BIT);
   gl.enable(gl.SCISSOR_TEST);gl.scissor(...scissor);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.depthRange(0,1);gl.disable(gl.STENCIL_TEST);gl.disable(gl.BLEND);gl.disable(gl.RASTERIZER_DISCARD);gl.enable(gl.CULL_FACE);gl.cullFace(gl.FRONT);gl.frontFace(gl.CCW);gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(raster.slopeScaledDepthBias,raster.depthBias);
   // ViewerPoseCasters owns these arrays for the complete synchronous job.
   // Reuse is local to this call and GL program: a new job/seek always uploads
   // its inputs, even when it recycles the same typed arrays. Generic packets
   // retain unconditional uploads/binds and retire any preceding reuse state.
   const uniformState=new Map();let boundProgram=null,boundVao=null;
   for(const d of draws){
    const{program,uniforms:u}=this.program(d.skinned,!!d.alphaTest),stable=d.viewerPoseStableInputs===true;
    if(!stable||boundProgram!==program){gl.useProgram(program);boundProgram=program;}
    if(!stable||boundVao!==d.mesh.vao){gl.bindVertexArray(d.mesh.vao);boundVao=d.mesh.vao;}
    const previous=stable?uniformState.get(program):null;
    if(!previous||previous.viewRows!==d.viewRows)gl.uniform4fv(u.nativeViewRows,d.viewRows);
    if(!previous||previous.nodeRows!==d.nodeRows)gl.uniform4fv(u.nativeNodeRows,d.nodeRows);
    if(!previous||previous.compression!==d.compression){gl.uniform4fv(u.nativePositionScale,d.compression.subarray(0,4));gl.uniform4fv(u.nativePositionOffset,d.compression.subarray(4,8));gl.uniform4fv(u.nativeUvScaleOffset,d.compression.subarray(8,12));}
    if(!previous||previous.transformEnabled!==d.transformEnabled)gl.uniform1i(u.nativeTransformEnabled,d.transformEnabled);
    if(stable){if(previous){previous.viewRows=d.viewRows;previous.nodeRows=d.nodeRows;previous.compression=d.compression;previous.transformEnabled=d.transformEnabled;}else uniformState.set(program,{viewRows:d.viewRows,nodeRows:d.nodeRows,compression:d.compression,transformEnabled:d.transformEnabled});}
    // The alpha map samples with its own texture state (wrap/filter): no sampler object on unit 0.
    if(d.alphaTest){gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,d.alphaTest.texture);gl.bindSampler(0,null);gl.uniform1i(u.nativeAlphaTestMap,0);gl.uniform4fv(u.nativeAlphaTestTransform,d.alphaTest.transform);}
    gl.drawElements(d.mesh.topology,d.mesh.count,d.mesh.indexType,d.mesh.indexOffset);
    if(!stable){uniformState.clear();boundProgram=boundVao=null;}
   }
  }finally{if(state){
   gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,state.framebuffer);gl.viewport(...state.viewport);gl.scissor(...state.scissor);gl.useProgram(state.program);gl.bindVertexArray(state.vao);gl.depthFunc(state.depthFunc);gl.depthMask(state.depthMask);gl.clearDepth(state.depthClear);gl.depthRange(...state.depthRange);gl.cullFace(state.cull);gl.frontFace(state.front);gl.polygonOffset(state.factor,state.units);toggles.forEach((v,i)=>enabled[i]?gl.enable(v):gl.disable(v));
   if(state.texture){gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,state.texture.unit0[0]);gl.bindSampler(0,state.texture.unit0[1]);gl.activeTexture(state.texture.active);}
  }}
  return target;
 }
 dispose(){const gl=this.gl;for(const mesh of this.meshes){gl.deleteVertexArray(mesh.vao);for(const b of mesh.owned)gl.deleteBuffer(b);}this.meshes.clear();for(const p of this.programs.values())gl.deleteProgram(p.program);this.programs.clear();}
}
if(typeof module!=='undefined'&&module.exports)module.exports=Halo3ShadowCasterPass;root.Halo3ShadowCasterPass=Halo3ShadowCasterPass;
})(typeof window!=='undefined'?window:globalThis);
