import * as T from './three.module.js';
import {renderVisibleWorld,compileSceneMaterial} from './native-particle-depth.js';
import {sourceRadiance} from './scene-radiance.js';

const skinVertex=`#include <common>
#include <skinning_pars_vertex>
varying vec2 surfaceUv;varying float eyeDepth;
void main(){
 surfaceUv=uv;
 #include <skinbase_vertex>
 #include <begin_vertex>
 #include <skinning_vertex>
 vec4 eye=modelViewMatrix*vec4(transformed,1.0);eyeDepth=-eye.z;
 gl_Position=projectionMatrix*eye;
}`;

// The installed scope_alpha rmhg binds self_illum_map to extern ZCamera (2).
// Port of H3EK self_illumination_halogram.fx: scope_blur, including its PC
// sample offsets and the authored transform/colors. The etched screen is a
// separate model material and remains intact.
function viewfinderMaterial(binding){
 if(binding?.schema!=='halo3-zcamera-viewfinder/v1'||binding.externTextureMode!==2||binding.blend!==0)throw Error('Unsupported weapon viewfinder binding');
 const material=new T.ShaderMaterial({side:T.DoubleSide,toneMapped:false,vertexShader:skinVertex,
  uniforms:{scopeImage:{value:null},scopeAvailable:{value:0},scopeTransform:{value:new T.Vector4(...binding.transform)},scopeColor:{value:new T.Color(...binding.color)},scopeHeatColor:{value:new T.Color(...binding.heatColor)},scopeIntensity:{value:binding.intensity}},
  fragmentShader:`uniform sampler2D scopeImage;uniform float scopeAvailable,scopeIntensity;
   uniform vec4 scopeTransform;uniform vec3 scopeColor,scopeHeatColor;varying vec2 surfaceUv;
   vec2 sampleScope(vec2 uv){return texture2D(scopeImage,vec2(uv.x,1.0-uv.y)).rg;}
   void main(){vec2 uv=surfaceUv*scopeTransform.xy+scopeTransform.zw;
    vec2 s=vec2(0.001736,0.003125)*0.5;
    vec2 average=(sampleScope(uv+s)+sampleScope(uv+vec2(-s.x,s.y))+sampleScope(uv-s)+sampleScope(uv+vec2(s.x,-s.y)))*0.25;
    vec3 color=average.r*scopeColor+(1.0-average.r)*average.g*scopeHeatColor;
    gl_FragColor=vec4(color*scopeIntensity*scopeAvailable,1.0);
    #include <colorspace_fragment>
   }`});
 material.userData.weaponViewfinder=binding;return sourceRadiance(material);
}

// The scope binding of one first-person material, from the loaded map's viewfinders.json
// (extractor ViewfinderAssets.cs): a scope_blur self-illumination shader whose
// self-illumination map is bound to extern ZCamera, with its authored arguments.
function viewfinderBindingFromShader(shader,mapHash){
 const categories=new Map(shader?.parameters?.categories?.map(row=>[row.name,row.value])??[]);
 const argument=name=>shader?.parameters?.arguments?.find(row=>row.name===name)?.value;
 const extern=shader?.externTextures?.length===1?shader.externTextures[0]:null;
 if(categories.get('self_illumination')!=='scope_blur'||extern?.modeValue!==2||extern.usage!=='self_illum_map')return null;
 const transform=argument('self_illum_map'),color=argument('self_illum_color'),heat=argument('self_illum_heat_color'),intensity=argument('self_illum_intensity');
 if(![transform,color,heat,intensity].every(v=>Array.isArray(v)&&v.length===4&&v.every(Number.isFinite)))return null;
 return {schema:'halo3-zcamera-viewfinder/v1',sourceMapHash:mapHash,shader:shader.tag,template:shader.template,externTextureMode:extern.modeValue,
  transform:[...transform],color:color.slice(0,3),heatColor:heat.slice(0,3),intensity:intensity[0],blend:shader.blendModeValue};
}
// First-person materials become scope viewfinders once the loaded map's prepared scene
// supplies their binding; until then they keep their ordinary model material.
export class MapViewfinders {
 constructor(){this.source=null;this.bindings=null;this.pending=[];this.generation=0;this.status={state:'unavailable',reason:'scene-unavailable'};}
 // Called for each first-person model material; swaps it in place when bound.
 register(materials,index,modelTag,name){
  const entry={materials,index,key:modelTag+'|'+name};
  if(!this.apply(entry))this.pending.push(entry);
 }
 apply(entry){
  const binding=this.bindings?.get(entry.key);if(!binding)return false;
  // The authored material stays alive behind the viewfinder shader: the native view's capture (native-view-objects.js) records
  // it in place of the ShaderMaterial the host cannot shade (11-23 audit: the sniper scope's back drew as an unlit white quad).
  const original=entry.materials[entry.index],replacement=viewfinderMaterial(binding);replacement.userData.nativeViewSource=original;entry.materials[entry.index]=replacement;return true;
 }
 sync(local){
  if(this.source===local)return;
  this.source=local;this.bindings=null;
  const manifest=local?.scene?.viewfinders,generation=++this.generation;
  this.status=manifest?{state:'loading'}:{state:'unavailable',reason:local?'scene-has-no-viewfinders':'scene-unavailable'};
  if(!manifest)return;
  (async()=>{
   if(manifest.schema!=='halo3-weapon-viewfinders/v1'||manifest.url!=='viewfinders.json')throw Error('Viewfinder manifest invalid');
   const response=await fetch(new URL(manifest.url,local.sourceUrl));if(!response.ok)throw Error('Viewfinder bindings unavailable');
   const data=await response.json();
   if(generation!==this.generation)return;
   if(data.schema!=='halo3-weapon-viewfinders/v1'||data.sourceMapHash!==local.scene.sourceMapHash)throw Error('Viewfinder identity mismatch');
   const bindings=new Map();
   for(const model of Object.values(data.models||{}))for(const path of model.shaders||[]){
    const shader=Object.values(data.shaders||{}).find(s=>s.tag===path),binding=viewfinderBindingFromShader(shader,data.sourceMapHash);
    if(binding)bindings.set(model.tag+'|'+path.split('\\').at(-1),binding);
   }
   this.bindings=bindings;this.pending=this.pending.filter(entry=>!this.apply(entry));
   this.status={state:'ready',bindings:bindings.size};
  })().catch(error=>{if(generation===this.generation)this.status={state:'error',reason:error.message};});
 }
}

// Viewer ZCamera producer. It draws the current world geometry and posed
// characters from the playback camera, with first-person meshes excluded.
// The depth/heat carrier is a WebGL adaptation, not a captured MCC surface or
// a claim that the native stencil-classification producer has been recovered.
export class WeaponViewfinder {
 constructor(renderer,scene,camera,mapMesh){
  Object.assign(this,{renderer,scene,camera,mapMesh});this.size=new T.Vector2();this.updated=new Set();this.bound=[];this.frames=0;this.allocations=0;
  const source=heat=>new T.ShaderMaterial({side:T.DoubleSide,toneMapped:false,vertexShader:skinVertex,uniforms:{heat:{value:heat}},fragmentShader:'uniform float heat;varying float eyeDepth;void main(){gl_FragColor=vec4(eyeDepth,heat,0.0,1.0);}'});
  this.depthMaterial=source(0);this.heatMaterial=source(1);
  // Installed sniper_scope.hlsl: four squared XY gradients, each saturated
  // after square root, summed into R; the visible character mask is G.
  this.edgeMaterial=new T.ShaderMaterial({depthTest:false,depthWrite:false,toneMapped:false,
   uniforms:{sourceImage:{value:null},texel:{value:new T.Vector2()}},
   vertexShader:'varying vec2 imageUv;void main(){imageUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}',
   fragmentShader:`uniform sampler2D sourceImage;uniform vec2 texel;varying vec2 imageUv;
    float z(float x,float y){return texture2D(sourceImage,imageUv+vec2(x,-y)*texel).r;}
    void main(){vec3 a=vec3(z(-1.0,-1.0),z(0.0,-1.0),z(1.0,-1.0));
     vec3 b=vec3(z(-1.0,0.0),z(0.0,0.0),z(1.0,0.0));vec2 c=vec2(z(-1.0,1.0),z(0.0,1.0));
     vec4 dx=vec4(a.yz-a.xy,b.yz-b.xy),dy=vec4(b.xy-a.xy,c-b.xy);
     float edge=dot(clamp(sqrt(dx*dx+dy*dy),0.0,1.0),vec4(1.0));
     gl_FragColor=vec4(edge,texture2D(sourceImage,imageUv).g,0.0,1.0);
    }`});
  this.quad=new T.Mesh(new T.PlaneGeometry(2,2),this.edgeMaterial);this.postScene=new T.Scene();this.postScene.add(this.quad);this.postCamera=new T.Camera();
 }
 unbind(){
  for(const m of this.bound){m.uniforms.scopeImage.value=null;m.uniforms.scopeAvailable.value=0;}this.bound=[];
 }
 release(){
  this.unbind();
  this.source?.dispose();this.target?.dispose();this.source=this.target=null;
 }
 ensureTargets(){
  const size=this.renderer.getDrawingBufferSize(this.size);
  // Bounded auxiliary surface; it never changes the main camera or viewport.
  const scale=Math.min(1,1152/size.x,640/size.y),width=Math.max(1,Math.round(size.x*scale)),height=Math.max(1,Math.round(size.y*scale));
  if(!this.target||this.target.width!==width||this.target.height!==height){
   this.release();this.source=new T.WebGLRenderTarget(width,height,{type:T.HalfFloatType,minFilter:T.NearestFilter,magFilter:T.NearestFilter,depthBuffer:true});
   this.target=new T.WebGLRenderTarget(width,height,{minFilter:T.LinearFilter,magFilter:T.LinearFilter,depthBuffer:false});this.allocations++;
  }
 }
 async prepare(){
  this.ensureTargets();
  for(const material of [this.depthMaterial,this.heatMaterial])await compileSceneMaterial(this.renderer,this.scene,this.camera,material,this.source);
  const r=this.renderer,previous=r.getRenderTarget(),viewport=r.getViewport(new T.Vector4()),scissor=r.getScissor(new T.Vector4()),scissorTest=r.getScissorTest();let pending;
  try{r.setRenderTarget(this.target);pending=r.compileAsync(this.postScene,this.postCamera);}
  finally{r.setRenderTarget(previous);r.setViewport(viewport);r.setScissor(scissor);r.setScissorTest(scissorTest);}
  await pending;
 }
 capture({rig,hiddenRoots=[],heatRoots=[]}={}){
  const materials=rig?.root.visible?rig.materials.filter(m=>m.userData.weaponViewfinder):[];
  if(!materials.length){this.unbind();return this.state={active:false,frames:this.frames,allocations:this.allocations,drawCalls:0};}
  const start=performance.now(),r=this.renderer;
  this.ensureTargets();
  const {width,height}=this.target;
  this.bound=materials;
  const previous=r.getRenderTarget(),viewport=r.getViewport(new T.Vector4()),scissor=r.getScissor(new T.Vector4()),scissorTest=r.getScissorTest(),autoClear=r.autoClear,clearColor=r.getClearColor(new T.Color()),clearAlpha=r.getClearAlpha(),mapVisible=this.mapMesh.visible,override=this.scene.overrideMaterial;
  const hidden=new Map(),replaced=[],heat=new Set();let drawCalls=0,triangles=0;
  const hide=o=>{if(o&&!hidden.has(o)){hidden.set(o,o.visible);o.visible=false;}};
  try{
   for(const root of hiddenRoots)hide(root);
   for(const root of heatRoots)root.traverseVisible(o=>{if(o.isMesh)heat.add(o);});
   this.mapMesh.visible=true;this.scene.overrideMaterial=null;
   this.scene.traverseVisible(o=>{
    if(!o.material)return;
    const list=Array.isArray(o.material)?o.material:[o.material];
    const excluded=m=>!m.visible||m.transparent||m.depthWrite===false;
    if(!o.isMesh||list.every(excluded)){hide(o);return;}
    replaced.push([o,o.material]);const sourceMaterial=heat.has(o)?this.heatMaterial:this.depthMaterial;
    // Consolidate only complete opaque meshes. Some exported permutations use
    // groups to select a subset of a shared index buffer; drawing their entire
    // index buffer would resurrect hidden geometry.
    let end=0;const complete=o.geometry.groups.every(g=>{const contiguous=g.start===end;end=g.start+g.count;return contiguous;})&&end===(o.geometry.index?.count??o.geometry.attributes.position.count);
    o.material=Array.isArray(o.material)&&(!complete||list.some(excluded))?list.map(m=>excluded(m)?this.emptyMaterial():sourceMaterial):sourceMaterial;
   });
   r.setRenderTarget(this.source);r.setScissorTest(false);r.autoClear=false;r.setClearColor(new T.Color(this.camera.far,0,0),1);r.clear();
   renderVisibleWorld(r,this.scene,this.camera,this.updated);drawCalls+=r.info.render.calls;triangles+=r.info.render.triangles;
   this.edgeMaterial.uniforms.sourceImage.value=this.source.texture;this.edgeMaterial.uniforms.texel.value.set(1/width,1/height);
   r.setRenderTarget(this.target);r.setClearColor(0,1);r.clear();r.render(this.postScene,this.postCamera);drawCalls+=r.info.render.calls;
   for(const m of materials){m.uniforms.scopeImage.value=this.target.texture;m.uniforms.scopeAvailable.value=1;}
   this.frames++;
  }finally{
   for(const [o,m]of replaced)o.material=m;for(const [o,visible]of hidden)o.visible=visible;
   this.mapMesh.visible=mapVisible;this.scene.overrideMaterial=override;
   r.setRenderTarget(previous);r.setViewport(viewport);r.setScissor(scissor);r.setScissorTest(scissorTest);r.setClearColor(clearColor,clearAlpha);r.autoClear=autoClear;
  }
  return this.state={active:true,width,height,frames:this.frames,allocations:this.allocations,drawCalls,triangles,cpuMs:performance.now()-start,source:'playback-world-depth',nativeMaterial:true};
 }
 emptyMaterial(){return this.empty??=new T.MeshBasicMaterial({visible:false});}
 dispose(){this.release();this.depthMaterial.dispose();this.heatMaterial.dispose();this.edgeMaterial.dispose();this.empty?.dispose();this.quad.geometry.dispose();}
}
