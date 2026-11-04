/* Captured native caster shaders 25454 (skinned) and 25428 (rigid).
 * Uniforms and vertex attributes are native decoded inputs, not Three bones. */
(function(root){'use strict';
function vertexShader(skinned,{textureYDown=false}={}){return `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec3 nativePosition;
layout(location=1) in vec2 nativeUv;
${skinned?'layout(location=5) in uvec4 nativeIndices;layout(location=6) in vec4 nativeWeights;':''}
uniform vec4 nativeViewRows[4];
uniform vec4 nativeNodeRows[${skinned?210:3}];
uniform vec4 nativePositionScale,nativePositionOffset,nativeUvScaleOffset;
uniform bool nativeTransformEnabled;
out vec4 nativeClip;
out vec2 nativeTexcoord;
out vec2 nativeDepth;
void main(){
 vec3 world;
 if(nativeTransformEnabled){
  vec4 p=vec4(nativePosition*nativePositionScale.xyz+nativePositionOffset.xyz,1.);
  nativeTexcoord=nativeUv*nativeUvScaleOffset.xy+nativeUvScaleOffset.zw;
  ${skinned?`float total=((nativeWeights.y+nativeWeights.x)+nativeWeights.z)+nativeWeights.w;
  vec4 weights=nativeWeights/total;
  uvec4 indices=nativeIndices*3u;
  vec4 rows[3];
  for(int i=0;i<3;i++){
   vec4 row=weights.y*nativeNodeRows[int(indices.y)+i];
   row=nativeNodeRows[int(indices.x)+i]*weights.x+row;
   row=nativeNodeRows[int(indices.z)+i]*weights.z+row;
   rows[i]=nativeNodeRows[int(indices.w)+i]*weights.w+row;
  }
  world=vec3(dot(p,rows[0]),dot(p,rows[1]),dot(p,rows[2]));`:
  'world=vec3(dot(p,nativeNodeRows[0]),dot(p,nativeNodeRows[1]),dot(p,nativeNodeRows[2]));'}
 }else{world=nativePosition;nativeTexcoord=nativeUv;}
 vec4 p=vec4(world,1.);
 nativeClip=vec4(dot(p,nativeViewRows[0]),dot(p,nativeViewRows[1]),dot(p,nativeViewRows[2]),dot(p,nativeViewRows[3]));
 nativeDepth=nativeClip.zw;
 gl_Position=vec4(nativeClip.x,${textureYDown?'-':''}nativeClip.y,2.*nativeClip.z-nativeClip.w,nativeClip.w);
}`;}
const depthFragment=`#version 300 es
precision highp float;
void main(){}`;
const api={vertexShader,depthFragment};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3CasterVertices=api;
})(typeof window!=='undefined'?window:globalThis);
