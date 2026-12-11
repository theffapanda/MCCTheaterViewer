import * as T from './three.module.js';
import {verifiedCoating,recordedCamoAt} from './equipment-state.js';

// Distortion equation from the installed H3EK active_camo_fx HLSL include.
// An object disappearing is NOT its activation signal; the recorded unit camouflage is.
// k_ps_active_camo_factor (ActiveCamoPS cbuffer 0x26 slot 0, halo3.dll 1802B5234 ->
// 1802AF478(0x260000)) = (alpha/255, 1.0, 1.0, 0): the distortion pair is the constant
// 1.0 at 1808AC5E0/1808AC5DC for every camouflaged draw. alpha is the render-data byte
// +0x242 written by 18020BC48 = trunc(clamp(unit camo +0x360, 0, 1) * 255) for bipeds,
// vehicles and giants (type mask 0x1003), 0 otherwise. First person: the FP model list
// (1802C0D20) carries the hands as the UNIT object and each weapon as its own object;
// the list walk 1802B4180 draws the records after the unit as its children, which inherit
// the unit's alpha (their own byte is 0), so arms and weapons take the unit's camouflage.
// perturb: native (n.Camera_Left, n.Camera_Up) on a top-left (D3D) screen uv; here the
// view space gives (right, up) on a bottom-left (GL) uv, so both axes are negated.
function material(){const m=new T.ShaderMaterial({transparent:true,depthTest:true,depthWrite:false,side:T.DoubleSide,blending:T.NormalBlending,
 uniforms:{sceneLdr:{value:null},resolution:{value:new T.Vector2()},factors:{value:new T.Vector3()}},
 vertexShader:`#include <common>
 #include <skinning_pars_vertex>
 varying vec2 perturb;varying float range;
 void main(){
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 world=modelMatrix*vec4(transformed,1.0);
  vec3 n=normalize(mat3(modelMatrix)*objectNormal);
  perturb=-(mat3(viewMatrix)*n).xy;range=length(world.xyz-cameraPosition);
  // Match the source mesh's multiplication order exactly at equal depth.
  // world -> view introduced rounding differences and a patchwork of armor.
  gl_Position=projectionMatrix*(modelViewMatrix*vec4(transformed,1.0));
 }`,
 fragmentShader:`uniform sampler2D sceneLdr;uniform vec2 resolution;uniform vec3 factors;
 varying vec2 perturb;varying float range;
 void main(){vec2 uv=gl_FragCoord.xy/resolution;
  vec2 delta=factors.yz*perturb*0.25*vec2(1.0/16.0,1.0/9.0);
  uv+=delta/max(0.5,range);
  gl_FragColor=vec4(texture2D(sceneLdr,uv).rgb,factors.x);
 }`});m.userData.sceneRadiance={exposure:'already-exposed'};return m;}
// 18020BC48 byte, uploaded as alpha/255 with the constant distortion pair (1, 1).
export function nativeCamoFactors(amount){
 const alpha=Math.trunc(Math.min(Math.max(Number(amount)||0,0),1)*255);
 return [alpha/255,1,1];
}
export class NativeCamoPass{
 constructor(renderer,scene,camera){this.renderer=renderer;this.scene=scene;this.camera=camera;this.actors=[];}
 attach(rig){
  const m=material(),actor={rig,m,sources:[],shells:[],active:false};this.actors.push(actor);
  const refresh=()=>{for(const shell of actor.shells)shell.removeFromParent();actor.sources=[];rig.root.traverse(s=>{if(s.isSkinnedMesh&&!s.material.isShaderMaterial)actor.sources.push(s);});
   actor.shells=actor.sources.map(s=>{const mesh=new T.SkinnedMesh(s.geometry,m);mesh.bind(s.skeleton,s.bindMatrix);mesh.position.copy(s.position);mesh.quaternion.copy(s.quaternion);mesh.scale.copy(s.scale);mesh.frustumCulled=false;mesh.visible=false;mesh.renderOrder=1;s.parent.add(mesh);return mesh;});};
  refresh();
  return {refresh,update:(input,track,clock,order,timeline)=>{const verified=verifiedCoating(input,track,clock,order),recorded=track&&recordedCamoAt(timeline,track,clock,order);
   // Recorded camouflage: the native upload for the unit's camo amount (header comment).
   const f=verified?.factors??(recorded?nativeCamoFactors(recorded.amount):null);actor.active=rig.root.visible&&Array.isArray(f)&&f.length===3&&f.every(Number.isFinite)&&f[0]>0&&f[0]<=1;for(const [i,s]of actor.shells.entries())s.visible=!!actor.active&&actor.sources[i].visible;if(actor.active)m.uniforms.factors.value.fromArray(f);return !!actor.active;}};
 }
 drawScene(draw){
  const active=this.actors.filter(a=>a.active);if(!active.length)return false;
  const size=this.renderer.getDrawingBufferSize(new T.Vector2());
  if(!this.texture||this.texture.image.width!==size.x||this.texture.image.height!==size.y){this.texture?.dispose();this.texture=new T.FramebufferTexture(size.x,size.y);this.texture.colorSpace=T.SRGBColorSpace;this.texture.minFilter=this.texture.magFilter=T.LinearFilter;}
  // Capture the complete scene behind camouflaged actors, including equipment
  // and other players. Their armor and existing shield shells stay intact.
  const hidden=active.map(a=>[a.rig.root,a.rig.root.visible]);
  try{for(const [root]of hidden)root.visible=false;draw();this.renderer.copyFramebufferToTexture(this.texture);}
  finally{for(const [root,visible]of hidden)root.visible=visible;}
  for(const a of active){a.m.uniforms.sceneLdr.value=this.texture;a.m.uniforms.resolution.value.copy(size);}
  // The background has already accumulated once. Submit only the active rigs
  // and their source shells after the snapshot; additive effects must not repeat.
  const roots=new Set(active.map(a=>a.rig.root)),other=[];
  this.scene.traverseVisible(object=>{if(!object.material)return;let parent=object,inside=false;while(parent){if(roots.has(parent)){inside=true;break;}parent=parent.parent;}if(!inside){other.push(object);object.visible=false;}});
  // Full camouflage (alpha byte 255): native draws the camo pass only. 1802B4180 routes alpha > 0 to the camo callback
  // instead of the normal pass 1802B37CC, and 1802B5234 draws its pass 8 only below 255. Showing the normal draw under
  // the shell left the dark rig through in depth ties (the torn first-person weapon).
  for(const a of active)if(a.m.uniforms.factors.value.x>=1)for(const s of a.sources)if(s.visible){other.push(s);s.visible=false;}
  try{draw();}finally{for(const object of other)object.visible=true;}return true;
 }
 get state(){return this.actors.filter(a=>a.active&&a.rig.root.visible).map(a=>({amount:a.m.uniforms.factors.value.x,shells:a.shells.filter(s=>s.visible).length}));}
 dispose(){for(const a of this.actors){for(const s of a.shells)s.removeFromParent();a.m.dispose();}this.actors=[];this.texture?.dispose();this.texture=null;}
}
