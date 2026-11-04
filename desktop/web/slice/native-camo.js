import * as T from './three.module.js';
import {verifiedCoating,recordedCamoAt} from './equipment-state.js';

// Distortion equation from the installed H3EK active_camo_fx HLSL include.
// This ports the static equation; an object disappearing is NOT its activation
// signal. Recorded unit state supplies visibility only; distortion still requires
// native k_ps_active_camo_factor uploads from the caller.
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
  perturb=(mat3(viewMatrix)*n).xy;range=length(world.xyz-cameraPosition);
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
export class NativeCamoPass{
 constructor(renderer,scene,camera){this.renderer=renderer;this.scene=scene;this.camera=camera;this.actors=[];}
 attach(rig){
  const m=material(),actor={rig,m,sources:[],shells:[],active:false};this.actors.push(actor);
  const refresh=()=>{for(const shell of actor.shells)shell.removeFromParent();actor.sources=[];rig.root.traverse(s=>{if(s.isSkinnedMesh&&!s.material.isShaderMaterial)actor.sources.push(s);});
   actor.shells=actor.sources.map(s=>{const mesh=new T.SkinnedMesh(s.geometry,m);mesh.bind(s.skeleton,s.bindMatrix);mesh.position.copy(s.position);mesh.quaternion.copy(s.quaternion);mesh.scale.copy(s.scale);mesh.frustumCulled=false;mesh.visible=false;mesh.renderOrder=1;s.parent.add(mesh);return mesh;});};
  refresh();
  return {refresh,update:(input,track,clock,order,timeline)=>{const verified=verifiedCoating(input,track,clock,order),recorded=track&&recordedCamoAt(timeline,track,clock,order);
   // Use the authored scene-color pass for recorded visibility. Do not invent
   // distortion uploads: only a verified native input may supply those factors.
   const f=verified?.factors??(recorded?[recorded.amount,0,0]:null);actor.active=rig.root.visible&&Array.isArray(f)&&f.length===3&&f.every(Number.isFinite)&&f[0]>0&&f[0]<=1;for(const [i,s]of actor.shells.entries())s.visible=!!actor.active&&actor.sources[i].visible;if(actor.active)m.uniforms.factors.value.fromArray(f);return !!actor.active;}};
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
  try{draw();}finally{for(const object of other)object.visible=true;}return true;
 }
 get state(){return this.actors.filter(a=>a.active&&a.rig.root.visible).map(a=>({amount:a.m.uniforms.factors.value.x,shells:a.shells.filter(s=>s.visible).length}));}
 dispose(){for(const a of this.actors){for(const s of a.shells)s.removeFromParent();a.m.dispose();}this.actors=[];this.texture?.dispose();this.texture=null;}
}
