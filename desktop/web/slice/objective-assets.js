import * as T from './three.module.js';
import {sourceRadiance} from './scene-radiance.js';
import './native-particle-functions.js';
const base=new URL('./assets/objectives/',import.meta.url),loader=new T.TextureLoader();
function unpack(s,Type){const raw=atob(s),bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));return new Type(bytes.buffer);}
async function json(file){const r=await fetch(new URL(file,base));if(!r.ok)throw Error('Objective asset '+file+': '+r.status);return r.json();}
let assets;
async function load(){
 if(!assets)assets=(async()=>{
  const index=await json('index.json'),textures=new Map();
  await globalThis.HaloNativeFunctions.loadPeriodicTable(new URL('../native-periodic-functions.json',base).href);
  await Promise.all(Object.keys(index.files).filter(f=>f.endsWith('.png')).map(async file=>{const tex=await loader.loadAsync(new URL(file,base).href);tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.colorSpace=T.NoColorSpace;textures.set(file,tex);}));
  const models=Object.fromEntries(await Promise.all(Object.entries(index.models).map(async([kind,entry])=>[kind,await json(entry.file)])));
  return {index,textures,models};
 })();
 return assets;
}
// Team/player palettes of the loaded map (mp-palette.json, extractor MultiplayerPaletteAssets.cs:
// mulg universal TeamColors and globals PlayerColors).
export function validPalette(palette,mapHash){
 const rgb=list=>Array.isArray(list)&&list.every(c=>Array.isArray(c)&&c.length===3&&c.every(Number.isFinite));
 return palette?.schema==='halo3-mp-palette/v1'&&palette.sourceMapHash===mapHash&&rgb(palette.teamColors)&&rgb(palette.playerColors)?palette:null;
}
function texture(a,file,color=false){const t=a.textures.get(file)?.clone();if(t){t.needsUpdate=true;t.colorSpace=color?T.SRGBColorSpace:T.NoColorSpace;}return t;}
function model(a,kind){
 const d=a.models[kind],root=new T.Group();
 const materials=d.materials.map(m=>new T.MeshBasicMaterial({map:texture(a,m.baseMap?.file||m.texture,true),side:T.DoubleSide}));
 const bones=d.bones.map(b=>new T.Matrix4().compose(new T.Vector3().fromArray(b.position),new T.Quaternion().fromArray(b.rotation),new T.Vector3().fromArray(b.scale)));
 d.bones.forEach((b,i)=>{if(b.parent>=0)bones[i].premultiply(bones[b.parent]);});
 for(const m of d.meshes){
  // Exported vertices are in model bind space. Rest-pose skinning cancels
  // bone transforms against their inverse bind matrices; applying them again
  // would rotate the skull and offset the pole twice.
  const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(unpack(m.positions,Float32Array),3));g.setAttribute('uv',new T.BufferAttribute(unpack(m.uvs,Float32Array),2));g.setIndex(new T.BufferAttribute(unpack(m.indices,Uint32Array),1));
  m.groups.forEach(s=>g.addGroup(s.start,s.count,Math.max(0,s.material)));root.add(new T.Mesh(g,materials));
 }
 if(kind==='flag'){
  const shader=a.index.shaders.find(s=>s.tag.endsWith('flag_cloth_new')),map=usage=>shader.maps.find(m=>m?.usage===usage)?.file;
  const c=a.index.cloth,top=d.markers.find(m=>m.name==='flag_attach').instances[1];
  const origin=new T.Vector3().fromArray(top.position).applyMatrix4(bones[top.bone]);
  const width=(c.columns-1)*c.spacingX,height=(c.rows-1)*c.spacingY;
  const g=new T.PlaneGeometry(width,height,c.columns-1,c.rows-1);
  // Original attachment markers place the cloth in the pole's X/Z plane.
  const p=g.getAttribute('position');for(let i=0;i<p.count;i++){const x=p.getX(i),y=p.getY(i);p.setXYZ(i,origin.x-(x+width/2),origin.y,origin.z+y-height/2);}g.computeVertexNormals();
  const mat=new T.MeshBasicMaterial({map:texture(a,map('base_map'),true),alphaMap:texture(a,map('alpha_test_map')),alphaTest:.4,side:T.DoubleSide});
  // The extracted flag_test_alpha stores its mask in alpha; RGB is zero.
  // Three's stock alphaMap samples green and would discard every cloth pixel.
  // Preserve source pixels; only select their authored channel. Native cutoff,
  // alpha-to-coverage and the remaining flag shader layers remain unverified.
  mat.onBeforeCompile=shader=>{shader.fragmentShader=shader.fragmentShader.replace('#include <alphamap_fragment>','#ifdef USE_ALPHAMAP\n diffuseColor.a *= texture2D(alphaMap, vAlphaMapUv).a;\n#endif');};
  mat.customProgramCacheKey=()=> 'halo3-flag-source-alpha/v1';
  mat.userData.alphaMask={channel:'alpha',source:map('alpha_test_map'),shaderTag:shader.tag};
  root.add(new T.Mesh(g,mat));
 }
 return root;
}
function hillGeometry(h){
 // Native implicit strips (H3EK halo3_tag_test):
 // cylinder 1409234F0..1409235C9: 64 vertex pairs, angle=i/63*2pi,
 //   local (sinf,cosf)*radius (sinf=140B38E68, cosf=140B38FE8), u=i/63,
 //   v=0 at the lower ring and 1 at the upper ring (63 quads, clockwise from +left).
 // box 140923BE5..140923D4F: corners (-w/2,-l/2),(-w/2,+l/2),(+w/2,+l/2),
 //   (+w/2,-l/2),(-w/2,-l/2); u starts at 0 and advances by edge/(2(w+l)).
 // Local x is the object forward axis and y its left axis (implicit_transform1..3).
 const c=Math.cos(h.rotation[0]),s=Math.sin(h.rotation[0]),ring=[],p=[],uv=[];
 if(h.shape==='cylinder')for(let i=0;i<64;i++){const a=i/63*2*Math.PI;ring.push([h.radius*Math.sin(a),h.radius*Math.cos(a),i/63]);}
 else{const w=h.width,l=h.length;let u=0;[[-w/2,-l/2],[-w/2,l/2],[w/2,l/2],[w/2,-l/2],[-w/2,-l/2]].forEach(([x,y],i)=>{ring.push([x,y,u]);u+=(i&1?w:l)/(2*(w+l));});}
 const world=ring.map(([x,y,u])=>[h.center[0]+c*x-s*y,h.center[1]+s*x+c*y,u]);
 for(let i=0;i+1<world.length;i++){
  const a=world[i],b=world[i+1];
  for(const [q,z]of [[a,0],[b,0],[b,1],[a,0],[b,1],[a,1]]){p.push(q[0],q[1],h.zRange[z]);uv.push(q[2],z);}
 }
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();return g;
}
// koth_shield postprocess texture constants, identical in all 27 installed MP
// maps: address byte 0x20 (self_illum_map, warp_map, overlay_detail_map) packs
// U=wrap (low nibble) and V=mirror (high nibble; tag_test 1408C4A34..1408C4A68,
// render_method_bitmap_address_mode_enum 0 wrap/1 clamp/2 mirror/3 black border);
// the detail and lines maps use 0 (wrap/wrap). koth_shield_detail is format 11,
// curve 1 (xRGB): halo3.dll 1802A233C selects table 180801C90[11]=0x5B,
// DXGI B8G8R8A8_UNORM_SRGB, so it is sampled with sRGB decoding. The mask,
// bump and lines bitmaps are curve 3 (linear) and stay UNORM.
// Engine texcoords use the D3D origin (v=0 samples the first stored row).
const HILL_SAMPLERS={self_illum_map:{mirrorV:true},self_illum_detail_map:{srgb:true},warp_map:{mirrorV:true},overlay_map:{},overlay_detail_map:{mirrorV:true}};
function hillTexture(a,shader,usage){
 const sampler=HILL_SAMPLERS[usage];if(!sampler)throw Error('Unverified koth_shield sampler '+usage);
 const t=texture(a,shader.maps.find(m=>m?.usage===usage).file,!!sampler.srgb);
 t.flipY=false;t.wrapS=T.RepeatWrapping;t.wrapT=sampler.mirrorV?T.MirroredRepeatWrapping:T.RepeatWrapping;t.needsUpdate=true;return t;
}
export function hillWorldColor(state,colors){
 // MCC King renderer 0x1801A15B8: empty/contested starts at RGB .5;
 // one team uses mulg TeamColors, and a lone FFA player uses primary armor.
 // These values feed implicit_color directly, without sRGB conversion.
 const neutral=[.5,.5,.5],occupants=state.occupants||[];
 if(!occupants.length)return neutral;
 const teams=new Set(occupants.map(p=>p.team));
 if(state.teamsEnabled===true&&teams.size===1){
  const team=occupants[0].team;
  return Number.isInteger(team)&&team>=0&&team<8?colors?.teamColors?.[team]??neutral:neutral;
 }
 if(state.teamsEnabled===false&&occupants.length===1&&Number.isInteger(state.hillPrimaryColor))return colors?.playerColors?.[state.hillPrimaryColor]??neutral;
 return neutral;
}
// koth_shield animated parameters with time-driven curves, from H3EK
// tags/objects/multi/shaders/koth_shield.shader_halogram (its other animated
// parameters are constant curves equal to the extracted arguments). Translation
// x (type 5): self_illum_detail_map and warp_map slide 0 -> -1 per 12 s,
// overlay_map slide 1 -> 0 per 1 s (op 3 periodic, wave 6 slide, flags 0x24).
// Time input (game seconds / time period) and component routing follow halo3.dll
// render_method_submit (native-particle-functions.js renderMethodAnimation).
const KOTH_SHIELD_ANIMATIONS={
 self_illum_detail_map:{uniform:'detailTransform',functions:[{type:5,period:12,data:'AyQAAAAAAAAAAIC/AAAAAAAAAAClT3o+VVVVPxQAAAAGzc3NAACAPwAAAAAAAAAAAACAPwbNzc0AAIA/AAAAAAAAAAAAAIA/AM3NzQAAgD8AAAAAAAAAAAAAgD/Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3NzQ=='}]},
 warp_map:{uniform:'warpTransform',functions:[{type:5,period:12,data:'AyQAAAAAAAAAAIC/AAAAAAAAAAClT3o+VVVVPxQAAAAGzc3NAACAPwAAAAAAAAAAAACAPwbNzc0AAIA/AAAAAAAAAAAAAIA/AM3NzQAAgD8AAAAAAAAAAAAAgD/Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3NzQ=='}]},
 overlay_map:{uniform:'lineTransform',functions:[{type:5,period:1,data:'AyQAAAAAgD8AAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAGzc3NAACAPwAAAAAAAAAAAACAPwbNzc0AAIA/AAAAAAAAAAAAAIA/AM3NzQAAgD8AAAAAAAAAAAAAgD/Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3NzQ=='}]}};
function kothShieldAnimations(constant){
 const F=globalThis.HaloNativeFunctions;
 return Object.entries(KOTH_SHIELD_ANIMATIONS).map(([name,{uniform,functions}])=>{
  const source=constant(name),decoded=functions.map(fn=>({...fn,bytes:Uint8Array.from(atob(fn.data),c=>c.charCodeAt(0))}));
  // Link-time constants are these curves at input 0; reject a different installed shader.
  const start=decoded.reduce((out,fn)=>F.routeRenderMethodAnimation(out,fn.type,F.renderMethodAnimation(fn.bytes,fn.type,fn.period,0)),Array.from(source));
  if(start.some((v,i)=>Math.fround(v)!==Math.fround(source[i])))throw Error('koth_shield animation does not match extracted '+name);
  return {uniform,source,functions:decoded};
 });
}
function animateHillMaterial(material,seconds){
 const F=globalThis.HaloNativeFunctions;
 for(const {uniform,source,functions}of material.userData.nativeAnimations||[]){
  const out=Array.from(source);for(const fn of functions)F.routeRenderMethodAnimation(out,fn.type,F.renderMethodAnimation(fn.bytes,fn.type,fn.period,seconds));
  material.uniforms[uniform].value.set(out[0],out[1],out[2],out[3]);
 }
}
export function hillMaterial(a){
 const s=a.index.shaders.find(s=>s.tag.endsWith('koth_shield')),constant=n=>s.constants[s.arguments.indexOf(n)],map=n=>hillTexture(a,s,n);
 const vector=n=>({value:new T.Vector4(...constant(n))}),color=n=>({value:new T.Color().setRGB(...constant(n).slice(0,3))});
 // H3EK self_illumination.fx / overlays.fx: retain the authored radiance,
 // including detail amplification and the center/edge RGB multipliers.
 // Additive source RGB is not attenuated a second time by a synthetic alpha.
 const material=sourceRadiance(new T.ShaderMaterial({transparent:true,depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
  blending:T.CustomBlending,blendEquation:T.AddEquation,blendSrc:T.OneFactor,blendDst:T.OneFactor,
  blendEquationAlpha:T.AddEquation,blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor,
  uniforms:{mask:{value:map('self_illum_map')},detail:{value:map('self_illum_detail_map')},warp:{value:map('warp_map')},lines:{value:map('overlay_map')},overlayDetail:{value:map('overlay_detail_map')},
   maskTransform:vector('self_illum_map'),detailTransform:vector('self_illum_detail_map'),warpTransform:vector('warp_map'),lineTransform:vector('overlay_map'),overlayDetailTransform:vector('overlay_detail_map'),
   warpAmount:{value:new T.Vector2(constant('warp_amount_x')[0],constant('warp_amount_y')[0])},
   selfIllumColor:color('self_illum_color'),selfIllumIntensity:{value:constant('self_illum_intensity')[0]},selfIllumCompensation:{value:1},overlayTint:color('overlay_tint'),overlayIntensity:{value:constant('overlay_intensity')[0]},
   edgeTint:color('edge_fade_edge_tint'),centerTint:color('edge_fade_center_tint'),edgePower:{value:constant('edge_fade_power')[0]},tint:{value:new T.Color()}},
  clipping:true,
  vertexShader:`#include <clipping_planes_pars_vertex>
   varying vec2 vUv; varying vec3 vNormal; varying vec3 vEye; varying float vDistanceFade;
   void main(){vUv=uv;vec4 mvPosition=modelViewMatrix*vec4(position,1.);
   // implicit_hill.hlsl supplies world-up, not each boundary wall's normal.
   vNormal=normalize(mat3(viewMatrix)*vec3(0.,0.,1.));vEye=-mvPosition.xyz;
   vDistanceFade=1.-exp(-dot(vEye,vEye)*.1);gl_Position=projectionMatrix*mvPosition;
   #include <clipping_planes_vertex>
   }`,
  fragmentShader:`#include <clipping_planes_pars_fragment>
   uniform sampler2D mask,detail,warp,lines,overlayDetail;
   uniform vec4 maskTransform,detailTransform,warpTransform,lineTransform,overlayDetailTransform;
   uniform vec2 warpAmount;uniform float edgePower,selfIllumIntensity,selfIllumCompensation,overlayIntensity;
   uniform vec3 tint,selfIllumColor,overlayTint,edgeTint,centerTint;varying vec2 vUv;varying vec3 vNormal,vEye;varying float vDistanceFade;
   vec2 transformUv(vec2 uv,vec4 transform){return uv*transform.xy+transform.zw;}
   void main(){
    #include <clipping_planes_fragment>
    vec2 distortion=(texture2D(warp,transformUv(vUv,warpTransform)).rg*2.-1.)*warpAmount;
    vec2 uv=vUv+distortion;
    vec3 emission=texture2D(mask,transformUv(uv,maskTransform)).rgb*texture2D(detail,transformUv(uv,detailTransform)).rgb*4.59479*selfIllumColor*selfIllumIntensity;
    vec3 overlay=texture2D(lines,transformUv(uv,lineTransform)).rgb*texture2D(overlayDetail,transformUv(uv,overlayDetailTransform)).rgb*4.59479*overlayTint*overlayIntensity;
    float facing=pow(clamp(abs(dot(normalize(vNormal),normalize(vEye))),0.,1.),edgePower);
    gl_FragColor=vec4((emission*selfIllumCompensation+overlay)*mix(edgeTint,centerTint,facing)*tint*vDistanceFade,0.);
    #include <colorspace_fragment>
   }` }),'surface');
 // entry_points.fx applies ILLUM_SCALE to self illumination before adding
 // the overlay. Shared scene exposure still applies to both exactly once.
 material.userData.nativeEmissionCompensation=material.uniforms.selfIllumCompensation;
 material.userData.nativeAnimations=kothShieldAnimations(constant);
 material.onBeforeCompile=shader=>{
  if(material.userData.sceneRadianceBinding)shader.fragmentShader=shader.fragmentShader.replace('emission*selfIllumCompensation','emission*(nativeWorldEnabled?selfIllumCompensation:1.)');
 };
 return material;
}
export class NativeObjectives {
 constructor(scene,refresh=()=>{}){this.group=new T.Group();scene.add(this.group);this.items=new Map();this.ready=false;this.palette=null;this.paletteSource=null;this.paletteGeneration=0;this.promise=load().then(a=>{if(this.disposed)return;this.assets=a;this.ready=true;refresh();}).catch(e=>{this.error=e.message;console.error(e);});
  this.onPageHide=()=>this.dispose();globalThis.addEventListener?.('pagehide',this.onPageHide,{once:true});
 }
 // A palette already loaded with the prepared scene (parent page, local-visuals.js).
 setPalette(palette){this.palette=palette??null;}
 // Load the palette from a prepared scene ({scene, sourceUrl}; slice preview).
 syncPalette(local){
  if(this.paletteSource===local)return;
  this.paletteSource=local;this.palette=null;
  const entry=local?.scene?.mpPalette,generation=++this.paletteGeneration;
  if(entry?.schema!=='halo3-mp-palette/v1'||entry.url!=='mp-palette.json')return;
  fetch(new URL(entry.url,local.sourceUrl)).then(r=>{if(!r.ok)throw Error('Multiplayer palette unavailable');return r.json();})
   .then(palette=>{if(generation===this.paletteGeneration)this.palette=validPalette(palette,local.scene.sourceMapHash);})
   .catch(error=>{if(generation===this.paletteGeneration)this.paletteError=error.message;});
 }
 createHill(hill){
  // All hills use the same loaded shader/textures; only geometry, tint and time
  // differ. Retain its prepared material through switches and reverse seeks.
  // The new Mesh stays at the original creation point for transparent ID order.
  if(this.hillResource?.assets!==this.assets){
   const previous=this.hillResource;
   this.hillResource={assets:this.assets,material:hillMaterial(this.assets)};
   // A replaced source can still belong to the old live hill. Normal item
   // removal releases it below; an idle retained source can be released now.
   if(previous&&![...this.items.values()].some(object=>object.material===previous.material))disposeObjectiveMaterial(previous.material);
  }
  return new T.Mesh(hillGeometry(hill),this.hillResource.material);
 }
 update(descriptor){
  if(this.disposed)return;
  this.group.visible=!!descriptor;if(!descriptor||!this.ready)return;
  const {state,bounds}=descriptor,keys=new Set();
  const show=(key,create)=>{keys.add(key);if(!this.items.has(key)){const obj=create();this.items.set(key,obj);this.group.add(obj);}return this.items.get(key);};
  if(state.hill){const key='hill:'+JSON.stringify(state.hill),obj=show(key,()=>this.createHill(state.hill));obj.material.uniforms.tint.value.setRGB(...hillWorldColor(state,this.palette));animateHillMaterial(obj.material,state.seconds||0);}
  for(const m of state.markers||[]){if(!this.assets.models[m.kind]||m.position.some((v,i)=>v<bounds[i][0]||v>bounds[i][1]))continue;const obj=show(m.kind+':'+m.datum+':'+(m.carrier||''),()=>model(this.assets,m.kind));obj.position.fromArray(m.position);obj.rotation.z=m.yaw||0;}
  const planes=bounds.flatMap(([low,high],i)=>{const normal=new T.Vector3().setComponent(i,1);return [new T.Plane(normal,-low),new T.Plane(normal.clone().negate(),high)];});
  this.group.traverse(o=>{for(const mat of [].concat(o.material||[])){mat.clippingPlanes=planes;mat.depthTest=!descriptor.xray;}});
  for(const [key,obj]of this.items){obj.visible=keys.has(key);if(!obj.visible){this.group.remove(obj);disposeObjectiveObject(obj,this.hillResource?.material);this.items.delete(key);}}
 }
 dispose(){
  if(this.disposed)return;this.disposed=true;this.ready=false;
  globalThis.removeEventListener?.('pagehide',this.onPageHide);
  for(const object of this.items.values())disposeObjectiveObject(object,this.hillResource?.material);
  this.items.clear();if(this.hillResource)disposeObjectiveMaterial(this.hillResource.material);this.hillResource=null;this.group.removeFromParent();this.group.clear();
 }
}
function disposeObjectiveMaterial(material){
 material.map?.dispose();material.alphaMap?.dispose();for(const uniform of Object.values(material.uniforms||{}))if(uniform.value?.isTexture)uniform.value.dispose();material.dispose();
}
function disposeObjectiveObject(object,retainedMaterial){
 object.traverse(node=>{node.geometry?.dispose();for(const material of [].concat(node.material||[]))if(material!==retainedMaterial)disposeObjectiveMaterial(material);});
}
export class ObjectiveCanvas {
 constructor(canvas,context,refresh){this.renderer=new T.WebGLRenderer({canvas,context});this.renderer.autoClear=false;this.renderer.localClippingEnabled=true;this.renderer.outputColorSpace=T.SRGBColorSpace;this.scene=new T.Scene();this.objectives=new NativeObjectives(this.scene,refresh);}
 draw(camera,descriptor){
  this.objectives.update(descriptor);if(!descriptor||!this.objectives.ready)return;
  const width=this.renderer.domElement.clientWidth,height=this.renderer.domElement.clientHeight;
  const c=camera.perspective?new T.PerspectiveCamera((camera.fov||1)*180/Math.PI,width/height,.1,250):new T.OrthographicCamera(-width/2/camera.scale,width/2/camera.scale,height/2/camera.scale,-height/2/camera.scale,-1500,1500);
  const b=globalThis.HaloRenderer.basis(camera),dir=new T.Vector3(b[2],b[5],b[8]),center=new T.Vector3().fromArray(camera.center);c.up.set(b[1],b[4],b[7]);c.position.copy(center).addScaledVector(dir,camera.perspective?(camera.safeDistance||camera.distance):0);c.lookAt(center.clone().sub(dir));c.updateMatrixWorld();
  this.renderer.resetState();this.renderer.setViewport(0,0,this.renderer.domElement.width,this.renderer.domElement.height);this.renderer.render(this.scene,c);this.renderer.resetState();
 }
}
