import {loadEffectTextureViews,effectTextureSrgb} from './effect-texture-views.js';
import * as T from './three.module.js';
import {registerLightingSubject} from './lighting-subject-registry.js';
import { equipmentAt } from './equipment-state.js';
import { equipmentParticles ,equipmentParticlesEmpty,emittedShare,particleLocationLod} from './equipment-particles.js';
import { nativeParticleMaterial } from './native-particle-material.js';
import {markEffectResourcesChanged,particleCollides} from './particle-resource-identity.js';
import {sourceRadiance} from './scene-radiance.js';
import {poseModelParticle,particleRowsEnabled,ParticleRowSystem,ModelRowCollector,particleSortInputs,matchedEffectPath,systemKey,loadParticleSortTable,hostParticlePrograms} from './particle-rows.js';
import {billboardStyle} from './particle-row-layout.js';
import {effectLighting,litParticleLayer} from './native-particle-tint.js';
import {loadDistortionParticles,spriteDistortion} from './sprite-distortion.js';
import {lightColor} from './native-dynamic-lights.js';
import {loadEquipmentPresentation,equipmentFunction,equipmentAge,shaderAnimation,prepareEquipmentAnimation,equipmentRoute,equipmentFrame,poseEquipmentParts} from './equipment-presentation.js';

// Diagnostic (HaloPrototype.drawPhaseTimings): sub-part times into globalThis.__h3OverlayParts (replay-overlays.js part()).
function subMark(on,k,t0){if(!on)return 0;const now=performance.now(),ms=now-t0,p=globalThis.__h3OverlayParts??(globalThis.__h3OverlayParts={}),e=p[k]??(p[k]=[0,0,0]);e[0]++;e[1]+=ms;if(ms>e[2])e[2]=ms;return now;}
const subjectAxis=new T.Vector3();
// An object whose equipmentAt pose never changes (one position row at or before its start, at most one orientation, never held):
// every birth transform of a world-space layer equals the first (transformAt), so the host can step it from one matrix.
const staticPose=new WeakMap();
function staticEquipmentObject(timeline,o){
 let v=staticPose.get(o);if(v!==undefined)return v;
 const row=o.positions?.length===1?o.positions[0]:null;
 v=!!row&&!row[7]&&row[0]<=o.start[0]&&row.slice(3,6).every(Number.isFinite)&&(o.orientations?.length||0)<=1&&!o.variantPlacement&&!(timeline?.units||[]).some(u=>u.states?.some(r=>r.heldDatum===o.datum));
 staticPose.set(o,v);return v;
}

function unpack(s,Type){const bytes=(r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(s));return new Type(bytes.buffer);}
function disposeParticleMaterial(material){if(material.userData.nativeUniforms)material.map.dispose();material.dispose();}
function disposeParticle(sprite){disposeParticleMaterial(sprite.material);}
const cloneParticleValue=value=>value&&(value.isVector2||value.isVector3||value.isVector4||value.isColor)?value.clone():value;
function particleMaterialDefaults(material){return {color:material.color.clone(),opacity:material.opacity,rotation:material.rotation,uniforms:Object.entries(material.userData.nativeUniforms||{}).map(([key,u])=>[key,cloneParticleValue(u.value)])};}
function restoreParticleMaterial(material,defaults){material.color.copy(defaults.color);material.opacity=defaults.opacity;material.rotation=defaults.rotation;for(const [key,value]of defaults.uniforms){const u=material.userData.nativeUniforms[key];if(value&&(value.isVector2||value.isVector3||value.isVector4||value.isColor)&&u.value?.copy)u.value.copy(value);else u.value=value;}}
function simpleHalogram(shader,binding){
 const c=shader.constants;
 // self_illum_intensity is animated by an object export (bubble: 'bloom' <- 'age').
 // Instances evaluate it per frame; the authored active endpoint remains only as the
 // shader-holder value and the fallback when the map has no presentation data.
 const animation=shaderAnimation(shader.parameters,'self_illum_intensity');
 const intensity=animation?animation.value(1):c.self_illum_intensity?.[0]??1;
 const material=sourceRadiance(new T.ShaderMaterial({uniforms:{emission:{value:binding(shader.maps?.self_illum_map)},color:{value:new T.Vector3(...c.self_illum_color.slice(0,3))},intensity:{value:intensity},transform:{value:new T.Vector4(...(c.self_illum_map||[1,1,0,0]))},centerTint:{value:new T.Vector3(...(c.edge_fade_center_tint||[1,1,1]).slice(0,3))},edgeTint:{value:new T.Vector3(...(c.edge_fade_edge_tint||[1,1,1]).slice(0,3))},edgePower:{value:c.edge_fade_power?.[0]??1}},transparent:true,depthWrite:false,side:T.DoubleSide,blending:T.AdditiveBlending,toneMapped:false,
 vertexShader:'varying vec2 texcoord;varying vec3 normalView,eyeView;void main(){texcoord=uv;vec4 p=modelViewMatrix*vec4(position,1.);normalView=normalMatrix*normal;eyeView=-p.xyz;gl_Position=projectionMatrix*p;}',
 fragmentShader:'varying vec2 texcoord;varying vec3 normalView,eyeView;uniform sampler2D emission;uniform vec4 transform;uniform vec3 color,centerTint,edgeTint;uniform float intensity,edgePower;void main(){float fade=pow(max(abs(dot(normalize(normalView),normalize(eyeView))),.000001),edgePower);gl_FragColor=vec4(texture2D(emission,texcoord*transform.xy+transform.zw).rgb*color*intensity*mix(edgeTint,centerTint,fade),1.);}'}));
 if(animation)material.userData.nativeIntensity=animation;
 return material;
}
// Per-instance copy of an animated-intensity material; textures stay shared.
function instanceMaterial(material){
 const copy=material.clone();
 for(const [k,u] of Object.entries(material.uniforms))if(u.value?.isTexture)copy.uniforms[k].value=u.value;
 copy.userData.nativeIntensity=material.userData.nativeIntensity;return copy;
}
function plasmaMaterial(shader,binding){
 const c=shader.constants,vec=(name,fallback)=>c[name]||fallback;
 const uniforms={noiseA:{value:binding(shader.maps.noise_map_a)},noiseB:{value:binding(shader.maps.noise_map_b)},mask:{value:binding(shader.maps.alpha_mask_map)},aTransform:{value:new T.Vector4(...vec('noise_map_a',[1,1,0,0]))},bTransform:{value:new T.Vector4(...vec('noise_map_b',[1,1,0,0]))},maskTransform:{value:new T.Vector4(...vec('alpha_mask_map',[1,1,0,0]))},medium:{value:new T.Vector4(...c.color_medium)},wide:{value:new T.Vector4(...c.color_wide)},sharp:{value:new T.Vector4(...c.color_sharp)},thinness:{value:new T.Vector3(c.thinness_medium[0],c.thinness_wide[0],c.thinness_sharp[0])},intensity:{value:c.self_illum_intensity[0]},centerTint:{value:new T.Vector3(...c.edge_fade_center_tint.slice(0,3))},edgeTint:{value:new T.Vector3(...c.edge_fade_edge_tint.slice(0,3))},edgePower:{value:c.edge_fade_power[0]}};
 // Retain each exported sampler's color-space interpretation, including noise.
 const material=new T.ShaderMaterial({uniforms,transparent:true,depthWrite:false,side:T.DoubleSide,blending:T.AdditiveBlending,toneMapped:false,
 vertexShader:'varying vec2 texcoord;varying vec3 normalView,eyeView;void main(){texcoord=uv;vec4 p=modelViewMatrix*vec4(position,1.);normalView=normalize(normalMatrix*normal);eyeView=-p.xyz;gl_Position=projectionMatrix*p;}',
 fragmentShader:`varying vec2 texcoord;varying vec3 normalView,eyeView;uniform sampler2D noiseA,noiseB,mask;uniform vec4 aTransform,bTransform,maskTransform,medium,wide,sharp;uniform vec3 thinness,centerTint,edgeTint;uniform float intensity,edgePower;
 void main(){float a=texture2D(noiseA,texcoord*aTransform.xy+aTransform.zw).r,b=texture2D(noiseB,texcoord*bTransform.xy+bTransform.zw).r;vec3 bands=pow(vec3(max(1.-abs(a-b),0.)),thinness);vec3 color=medium.rgb*medium.a*(bands.x-bands.z)+sharp.rgb*sharp.a*bands.z+wide.rgb*wide.a*(bands.y-bands.x);color*=texture2D(mask,texcoord*maskTransform.xy+maskTransform.zw).a*intensity;float fade=pow(max(abs(dot(normalize(normalView),normalize(eyeView))),.000001),edgePower);gl_FragColor=vec4(color*mix(edgeTint,centerTint,fade),1.);}`});
 material.userData.updateTime=time=>{for(const a of shader.parameters?.animations||[])for(const f of a.functions){const u=uniforms[a.name==='noise_map_a'?'aTransform':a.name==='noise_map_b'?'bTransform':''];if(!u||f.input||f.range||![5,6].includes(f.type)||!(f.period>0))continue;const bytes=(r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(f.data)),data=new DataView(bytes.buffer);if(bytes[0]!==0||bytes.length<12)continue;const t=((time/f.period)%1+1)%1,value=data.getFloat32(4,true)+(data.getFloat32(8,true)-data.getFloat32(4,true))*t;u.value[f.type===5?'z':'w']=(c[a.name]?.[f.type===5?2:3]||0)+value;}};
 return sourceRadiance(material);
}

// Runtime particles and lifetime shader holders use the exact same authored
// mesh/sprite, fade shader, blending and side construction.
// Model vertex streams (position 3, normal 3, uv 2 interleaved at stride 8 in the scene cache) as separate float
// attributes: the GPU object pass (object-bindless-pass.js) takes plain attributes only, so interleaved parts and
// debris stayed on three's per-view draw (11-20 census: ~4 a build in the transparent phase, ~2.6 opaque).
export function modelVertexAttributes(geometry,vertices){
 const n=vertices.length/8,position=new Float32Array(n*3),normal=new Float32Array(n*3),uv=new Float32Array(n*2);
 for(let i=0,s=0;i<n;i++,s+=8){position[i*3]=vertices[s];position[i*3+1]=vertices[s+1];position[i*3+2]=vertices[s+2];normal[i*3]=vertices[s+3];normal[i*3+1]=vertices[s+4];normal[i*3+2]=vertices[s+5];uv[i*2]=vertices[s+6];uv[i*2+1]=vertices[s+7];}
 geometry.setAttribute('position',new T.BufferAttribute(position,3));geometry.setAttribute('normal',new T.BufferAttribute(normal,3));geometry.setAttribute('uv',new T.BufferAttribute(uv,2));return geometry;
}
// The equipment object's function imports: the type handler's 'age' (0x180383D38) and 'alive'. An equipment object has no body
// vitality and is deleted rather than killed, so 'alive' is 1 for its whole lifetime (the power drain's attached light scales by it).
// A part's or marker's forward axis in the map: its object-space axis through the object's matrix (column-major elements), unit length.
// The effect locations 'up' and 'gravity' are map directions whatever the object's pose (object-response-effects.js).
function partForward(e,part){
 if(part.location==='up')return [0,0,1];if(part.location==='gravity')return [0,0,-1];
 const [x,y,z]=part.forward,v=[e[0]*x+e[4]*y+e[8]*z,e[1]*x+e[5]*y+e[9]*z,e[2]*x+e[6]*y+e[10]*z],l=Math.hypot(v[0],v[1],v[2]);
 return l>0?[v[0]/l,v[1]/l,v[2]/l]:[1,0,0];
}
export function equipmentImports(ticks,rate){return new Map([['age',equipmentAge(ticks,rate)],['alive',1]]);}
// The layer's model fade vector (the browser's equipmentFade uniform, used again by the host's model rows).
export function equipmentModelFade(e){return [e.nearRange>0?1/e.nearRange:0,e.nearCutoff,e.edgeRange>0?180/(Math.PI*e.edgeRange):0,e.edgeCutoff*Math.PI/180];}
export function nativeEquipmentParticle(e,textures,geometry){
       const native=nativeParticleMaterial(e,textures);let material=native;
       if(e.model){material=new T.MeshBasicMaterial({map:native.map,transparent:true,depthTest:true,depthWrite:false,toneMapped:false,side:e.appearanceFlags&512?T.DoubleSide:T.FrontSide,blending:native.blending,blendSrc:native.blendSrc,blendDst:native.blendDst,blendEquation:native.blendEquation,premultipliedAlpha:native.premultipliedAlpha});material.userData=native.userData;material.onBeforeCompile=shader=>{native.onBeforeCompile(shader);
        shader.uniforms.equipmentFade={value:new T.Vector4(...equipmentModelFade(e))};
        shader.vertexShader='uniform vec4 equipmentFade;varying float equipmentModelFade;\n'+shader.vertexShader;
        shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\nnativeViewDepth=-mvPosition.z;equipmentModelFade=equipmentFade.x>0.?clamp(equipmentFade.x*(nativeViewDepth-equipmentFade.y),0.,1.):1.;'+(e.appearanceFlags&128?'float angle=asin(clamp(abs(dot(normalize(normalMatrix*normal),normalize(-mvPosition.xyz))),0.,1.));equipmentModelFade*=clamp(equipmentFade.z*(angle-equipmentFade.w),0.,1.);':''));
        shader.fragmentShader='varying float equipmentModelFade;\n'+shader.fragmentShader;shader.fragmentShader=shader.fragmentShader.replace('diffuseColor*=nativeTexel;','diffuseColor*=nativeTexel;diffuseColor.a*=equipmentModelFade;');};material.customProgramCacheKey=()=>native.customProgramCacheKey()+'-equipment-model';native.dispose();}

 return e.model?new T.Mesh(geometry,material):new T.Sprite(material);
}
export class EquipmentScene{
 constructor(scene,refresh){this.group=new T.Group();this.group.name='EquipmentScene';scene.add(this.group);this.refresh=refresh;this.instances=new Map();this.resources=[];this.generation=0;this.state={visible:0,status:'unavailable'};this.particlePools=new Map();this.particleDefaults=new WeakMap();this.idleParticleMaterials=0;this.particleStats={created:0,reused:0};}
 // Layer counts move across the presentation slots. Keep retired material
 // bindings, but create the replacement object at its original point in the
 // update so equal-depth transparent object-ID ordering stays unchanged.
 // One texture table per loaded asset generation. Particle batching merges adjacent particles
 // only when their source textures are the same object; a fresh table per material left
 // every equipment particle as its own draw.
 particleTextures(){if(this.particleTextureSource!==this.textures){this.particleTextureSource=this.textures;this.particleTextureTable=Object.fromEntries(this.textures);}return this.particleTextureTable;}
 acquireParticle(e){
  const pool=this.particlePools.get(e),material=pool?.pop();let sprite;
  if(material){this.idleParticleMaterials--;restoreParticleMaterial(material,this.particleDefaults.get(material));sprite=e.model?new T.Mesh(this.particleGeometry(e),material):new T.Sprite(material);this.particleStats.reused++;}
  else{sprite=nativeEquipmentParticle(e,this.particleTextures(),e.model?this.particleGeometry(e):null);this.particleDefaults.set(sprite.material,particleMaterialDefaults(sprite.material));this.particleStats.created++;}
  sprite.userData.nativeEquipmentPoolLayer=e;sprite.name=e.source||'equipment-particle';return sprite;
 }
 releaseParticle(sprite){
  const layer=sprite.userData.nativeEquipmentPoolLayer;let pool=this.particlePools.get(layer);sprite.removeFromParent();
  if(!layer||!this.particleDefaults.has(sprite.material)||this.idleParticleMaterials>=512||(pool?.length||0)>=128){disposeParticle(sprite);return;}
  if(!pool)this.particlePools.set(layer,pool=[]);pool.push(sprite.material);this.idleParticleMaterials++;
 }
 sync(local){
  const assets=local?.scene?.equipment;
  if(assets===this.assets&&this.readyPromise)return this.readyPromise;
  return this.readyPromise=this.syncAssets(local);
 }
 async prepareResources(local){
  const assets=local?.scene?.equipment,promise=this.sync(local),generation=this.generation;
  await promise;
  if(generation!==this.generation||assets!==this.assets)throw Error('Equipment source preparation cancelled');
  if(assets&&this.state.status!=='ready')throw Error(this.state.error||'Equipment source resources unavailable');
  return this.shaderHolders||null;
 }
 async syncAssets(local){
  const assets=local?.scene?.equipment;if(assets===this.assets)return;
  this.clear();this.assets=assets;const generation=++this.generation;
  if(!assets){this.state={visible:0,status:'unavailable'};return;}
  this.state={visible:0,status:'loading'};
  const resources=[],textures=new Map(),loader=new T.TextureLoader(),parts=new Map();
  try{
   if(assets.schema!=='mcc-equipment-assets/v1')throw Error('Invalid equipment assets');
   const warps=assets.definitions.some(d=>(d.effects?.nativeParticles||[]).some(e=>!e.model&&(e.shaderOptions?.[2]===1||e.shaderOptions?.[2]===2)))?await loadDistortionParticles():null;
   await loadEffectTextureViews();const srgb=effectTextureSrgb(assets.definitions.flatMap(d=>[...d.effects?.particles||[],...d.effects?.nativeParticles||[]]));
   const files=new Set();for(const d of assets.definitions){for(const p of d.parts)for(const b of [p.baseMap,p.emissiveMap,...Object.values(p.halogram?.maps||{})])if(b)files.add(b.url);for(const p of [...d.effects?.particles||[],...d.effects?.nativeParticles||[]]){files.add(p.texture);for(const t of p.shaderTextures||[])if(t)files.add(t.file);}}
   const loads=await Promise.allSettled([...files].map(async file=>{if(!/^(texture-\d+|effect-\d+-\d+)\.png$/.test(file))throw Error('Invalid equipment texture');const url=new URL(file,local.sourceUrl);if(url.origin!==location.origin)throw Error('Equipment textures must be local');const texture=await loader.loadAsync(url.href);resources.push(texture);texture.flipY=false;texture.wrapS=texture.wrapT=T.RepeatWrapping;texture.colorSpace=srgb.get(file)===false?T.NoColorSpace:T.SRGBColorSpace;textures.set(file,texture);}));
   const failed=loads.find(r=>r.status==='rejected');if(failed)throw failed.reason;
   const presentation=assets.placed?null:local.scene.sourceMapHash?await loadEquipmentPresentation(local.scene.sourceMapHash):null,presented=new Map(),presentationErrors=[];
   if(!presentation&&!assets.placed)presentationErrors.push('Equipment presentation data unavailable for this map');
   for(const d of assets.definitions){const meshes=[];
    for(const p of d.parts){const vertices=unpack(p.vertices,Float32Array),indices=unpack(p.indices,Uint32Array);
     if(vertices.length!==p.vertexCount*8||vertices.some(v=>!Number.isFinite(v))||indices.length!==p.indexCount||indices.some(i=>i>=p.vertexCount)||indices.length%3)throw Error('Invalid equipment mesh');
     const geometry=modelVertexAttributes(new T.BufferGeometry(),vertices);geometry.setIndex(new T.BufferAttribute(indices,1));resources.push(geometry);
     const binding=b=>{if(!b)return null;const t=textures.get(b.url).clone();t.repeat.fromArray(b.tiling);t.colorSpace=b.gamma>1?T.SRGBColorSpace:T.NoColorSpace;t.needsUpdate=true;resources.push(t);return t;};
     const additive=p.alphaMode==='additive';
     // Halograms emit their authored color; a lit white base plus white emission
     // double-counts the field and washes out the colored particle layers.
     const tint=p.halogram?.constants?.self_illum_color?.slice(0,3);
     // Every part with its render model's material identity binds to the map-authored render method (NativeObjectLighting, the
     // same route as ground weapons and scenery placements, drawn by the browser and the host alike): opaque rmsh, additive rmsh
     // (power drain plasma) and rmhg halograms (bubble shield physical shell, powerup plasma), whose animated self-illumination
     // reads the equipment's object exports (bubble 'bloom' <- 'age'). The browser-only stand-in shaders below remain for parts
     // without that identity; the host cannot draw them (native-view-objects.js refuses custom shader materials).
     const authored=typeof d.renderModel==='string'&&typeof p.material?.name==='string';
     const material=authored?new T.MeshStandardMaterial({map:binding(p.baseMap),emissiveMap:binding(p.emissiveMap),emissive:p.emissiveMap?0xffffff:0,roughness:1,metalness:0,side:T.DoubleSide,transparent:additive,blending:additive?T.AdditiveBlending:T.NormalBlending,depthWrite:!additive,toneMapped:!additive}):additive&&p.halogram?.options[1]===3&&p.halogram.maps?.noise_map_a?plasmaMaterial(p.halogram,binding):additive&&p.halogram?.options[1]===1&&p.halogram.maps?.self_illum_map?simpleHalogram(p.halogram,binding):additive&&tint?new T.MeshBasicMaterial({map:binding(p.emissiveMap||p.baseMap),color:new T.Color(...tint),side:T.DoubleSide,transparent:true,blending:T.AdditiveBlending,depthWrite:false,toneMapped:false}):new T.MeshStandardMaterial({map:binding(p.baseMap),emissiveMap:binding(p.emissiveMap),emissive:p.emissiveMap?0xffffff:0,roughness:1,metalness:0,side:T.DoubleSide,transparent:additive,blending:additive?T.AdditiveBlending:T.NormalBlending,depthWrite:!additive,toneMapped:!additive});// Opaque rmsh parts bind to their map-authored material (NativeObjectLighting):
     // regenerator_gem = constant_color/two_lobe_phong/dynamic/illum_detail/opaque. The
     // render model tag and material basename are the query binding identity
     // (halo3-playback-probes material(model,index,name)); they come from EquipmentAssets.
     if(authored)material.userData.nativeMaterial={model:d.renderModel,index:p.material.index??null,name:p.material.name};
     resources.push(material);meshes.push({geometry,material,vertices,index:geometry.index});
    }parts.set(d.tagIndex,meshes);
    const p=presentation?.definitions?.[d.name];
    if(p){try{
     if(p.tagIndex!==d.tagIndex)throw Error('tag index mismatch');
     presented.set(d.tagIndex,{functions:p.functions,animation:p.animation?prepareEquipmentAnimation(p.animation,d.parts):null});
    }catch(e){presentationErrors.push(d.name+': '+e.message);}}
   }
   if(generation!==this.generation){for(const r of resources)r.dispose();return;}
   this.resources=resources;this.textures=textures;this.warps=warps;this.frameTextures=new Map();this.modelGeometry=new Map();this.parts=parts;this.presented=presented;this.presentationErrors=presentationErrors;this.prepareEffectHolders();this.state={visible:0,status:'ready'};this.refresh?.();
  }catch(e){for(const r of resources)r.dispose();if(generation===this.generation)this.state={visible:0,status:'error',error:e.message};}
 }
 particleGeometry(e){let geometry=this.modelGeometry.get(e.model.tagIndex);if(!geometry){const part=e.model.parts[0];geometry=modelVertexAttributes(new T.BufferGeometry(),unpack(part.vertices,Float32Array));geometry.setIndex(new T.BufferAttribute(unpack(part.indices,Uint32Array),1));this.modelGeometry.set(e.model.tagIndex,geometry);this.resources.push(geometry);}return geometry;}
 prepareEffectHolders(){
  if(this.shaderHolders)return this.shaderHolders;
  this.shaderHolders?.removeFromParent();const group=this.shaderHolders=new T.Group();group.visible=false;group.userData.nativeEffectPreparation=true;this.group.add(group);markEffectResourcesChanged();
  // Static authored equipment shells and native emitted model particles have
  // different shader contracts. Both retain their actual source geometry.
  for(const parts of this.parts.values())for(const part of parts){group.add(new T.Mesh(part.geometry,part.material));
   // One per-lifetime copy is prepared with the holders, so the first
   // deployment of each equipment type does not create its material mid-film.
   if(part.material.userData.nativeMaterial&&!part.material.userData.nativeIntensity){const copy=this.lightingMaterial(part.material);group.add(new T.Mesh(part.geometry,copy));this.lightingPool??=new Map();let spares=this.lightingPool.get(part.material);if(!spares)this.lightingPool.set(part.material,spares=[]);spares.push(copy);}
  }
  for(const definition of this.assets.definitions)for(const e of definition.effects?.nativeParticles||[]){
   if(e.shaderOptions?.[2]===1||e.shaderOptions?.[2]===2)continue; // Distortion goes to the host's distortion buffer only.
   const holder=nativeEquipmentParticle(e,this.particleTextures(),e.model?this.particleGeometry(e):null);holder.userData.nativeOwnedEffectHolder=true;group.add(holder);
  }
 }
 // Animated definitions pose their own copy of the part vertices; animated-intensity
 // materials are per instance because each lifetime has its own age.
 lightingMaterial(source){
  const spare=this.lightingPool?.get(source)?.pop();if(spare)return spare;
  const copy=source.clone();(this.lightingSources??=new WeakMap()).set(copy,source);return copy;
 }
 releaseLightingMaterials(item){
  for(const material of item.lighting||[]){const source=this.lightingSources?.get(material);if(!source){material.dispose();continue;}
   this.lightingPool??=new Map();let spares=this.lightingPool.get(source);if(!spares)this.lightingPool.set(source,spares=[]);spares.push(material);}
  item.lighting=null;
 }
 disposeLightingPool(){for(const spares of this.lightingPool?.values()||[])for(const material of spares)material.dispose();this.lightingPool=null;this.lightingSources=null;}
 createInstance(d){
  const root=new T.Group(),p=this.presented.get(d.tagIndex),animated=!!p?.animation,item={root,sprites:[],meshes:[],owned:[]};
  if(animated)Object.assign(item,{sources:[],outputs:[],buffers:[],geometries:[]});
  for(const part of this.parts.get(d.tagIndex)||[]){let geometry=part.geometry,material=part.material;
   if(animated){const output=part.vertices.slice(),buffer=new T.InterleavedBuffer(output,8);geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.InterleavedBufferAttribute(buffer,3,0));geometry.setAttribute('normal',new T.InterleavedBufferAttribute(buffer,3,3));geometry.setAttribute('uv',new T.InterleavedBufferAttribute(buffer,2,6));geometry.setIndex(part.index);
    item.sources.push(part.vertices);item.outputs.push(output);item.buffers.push(buffer);item.geometries.push(geometry);item.owned.push(geometry);}
   if(material.userData.nativeIntensity&&p){material=instanceMaterial(material);item.owned.push(material);}
   // Object-lighting uniforms (probe SH, animated self-illumination) are per material,
   // so every lifetime owns its copy, as GroundWeapons.cloneWorldInstance does.
   // The copies are pooled per source material: a later lifetime (or a seek
   // back to one) reuses a copy whose shader variants are already prepared,
   // instead of a new material that the scene-material gate must hold the
   // frame for.
   else if(material.userData.nativeMaterial){material=this.lightingMaterial(material);(item.lighting??=[]).push(material);}
   const mesh=new T.Mesh(geometry,material);item.meshes.push(mesh);root.add(mesh);
  }
  this.group.add(root);return item;
 }
 present(item,d,ticks,rate,diagnostics){
  const p=this.presented.get(d.tagIndex);
  for(const mesh of item.meshes){const a=mesh.material.userData.nativeIntensity;if(!a)continue;
   if(!p){diagnostics.add('Equipment shader input unavailable; authored endpoint shown');continue;}
   try{mesh.material.uniforms.intensity.value=a.value(equipmentFunction(p.functions,a.input,ticks,rate));}catch(e){diagnostics.add(d.name+': '+e.message);}
  }
  if(!p?.animation)return;
  try{
   const route=equipmentRoute(d,ticks,rate),frames=p.animation.asset.routes[route.label]?.frames;
   if(!frames)throw Error('animation route '+route.label+' unavailable');
   const frame=equipmentFrame(frames,ticks-route.start,rate),key=route.label+':'+frame;
   if(item.poseKey!==key){poseEquipmentParts(p.animation,route.label,frame,item.sources,item.outputs);for(const b of item.buffers)b.needsUpdate=true;for(const g of item.geometries)g.computeBoundingSphere();item.poseKey=key;}
   item.route=route.label;item.frame=frame;
  }catch(e){diagnostics.add(d.name+': '+e.message);}
 }
 // Particle rows (particle-rows.js): one object per live particle system instead of a sprite per
 // particle. A mode change releases every presented particle so the next update rebuilds it.
 releaseRowSystems(item){for(const system of item.rowSystems?.values()||[])system.dispose();item.rowSystems?.clear();}
 releaseModelRows(item){for(const rows of item.modelRows?.values()||[])rows.dispose();item.modelRows?.clear();}
 // Equipment attachment lights (eqip attachments of group 'ligh': power drain fx\active at 'center' scaled by 'alive', regenerator
 // fx\active, superflare at 'bomb_light', invisibility at 'core') for NativeDynamicLights, as its weapon attachment lights: colour =
 // colour function x intensity function (lightColor; attachment lights are created at tick -1 with no lifetime, 0x140ADDB50) times the
 // primary scale object input, at the marker's world point (EquipmentAssets light origin through the object's transform). Named
 // inputs are the equipment's imports and exports (equipmentImports + the cached object function block).
 // A named object function of an equipment object at an age: its imports, then its exports. `missing` collects the names it has neither of.
 objectInput(definitionTag,ageTicks,rate,missing=null){
  const p=this.presented?.get(definitionTag),imports=equipmentImports(ageTicks,rate);
  return name=>{if(!name||name==='invalid'||name==='one')return 1;if(name==='zero')return 0;if(imports.has(name))return imports.get(name);if(!p)throw Error('equipment functions unavailable');
   if(!p.functions?.some(f=>f.ExportName?.text===name)){missing?.add(name);return 0;}
   return equipmentFunction(p.functions,name,ageTicks,rate);};
 }
 // 'ligh' parts of the equipment's attached effects (extractor MapEffects.EffectLightParts: bubble shield pop, grav lift activate and on),
 // by the effect-part rule of NativeObjectResponseScene.lightCandidates: created on the first tick of its event at the part frame; a
 // "destroy light after" L > 0 ends it and its functions read age / L; a light without one is never deleted by its effect and ends
 // with its object (0x140ADF214), its functions reading its age in seconds. The attached effect is created with the object, as the
 // area screen effects. Stand-ins, not traced: a part of a looping event is created again each cycle when it has a lifetime, and is
 // kept as one light when it has none (the grav lift's gravlift_on, whose event loops every tick).
 effectPartLights(lights,tick,rate,candidates,unresolved){
  let cpu=0;
  for(const s of this.state?.flares?.instances||[]){
   const ageTicks=tick-s.start,input=this.objectInput(s.definition.tagIndex,ageTicks,rate),e=s.world;
   for(const part of s.definition.effects.effectParts||[]){
    if(part.group!=='ligh')continue;
    const light=lights.get(part.tagIndex),def=light?.data;
    if(!def){unresolved.add(light?.unsupported?'equipment-light-definition-unreadable':'equipment-light-definition-missing');continue;}
    // The equipment object is never a view's own object: first-person-only parts are not created (as the area screen effects).
    if(part.camera===1)continue;
    if(part.environment){unresolved.add('restricted-equipment-light-part');continue;}
    let age=ageTicks-Math.ceil(part.start*60-1e-6);if(age<0)continue;
    const lifetime=def.DestroyLightAfter;
    if(part.period>0){if(lifetime>0)age%=Math.max(1,Math.round(part.period*60));unresolved.add('equipment-looping-effect-light-part (restart not traced)');}
    if(lifetime>0&&age>lifetime*60)continue;
    let active;try{active=input(part.primary);}catch{unresolved.add('equipment-light-scale:'+part.primary);continue;}
    if(!(active>0))continue;
    if(def.Flags.value&1){cpu++;continue;}
    if(def.Type.value!==0){unresolved.add('equipment-frustum-light');continue;}
    const evaluated=lightColor(def,lifetime>0?age/60/Math.max(lifetime,1e-4):age/60,input);if(evaluated.unresolved){unresolved.add(evaluated.unresolved);continue;}
    const [x,y,z]=part.origin,maximumDistance=def.MaximumDistance>0?def.MaximumDistance:5;
    candidates.push({source:light.tag,equipmentLifetime:s.lifetime,parentTrackId:null,flags:def.Flags.value,position:[e[0]*x+e[4]*y+e[8]*z+e[12],e[1]*x+e[5]*y+e[9]*z+e[13],e[2]*x+e[6]*y+e[10]*z+e[14]],forward:partForward(e,part),color:evaluated.color,diffusion:def.DistanceDiffusion,maximumDistance,radius:maximumDistance,
     fieldOfView:def.FrustumFieldOfView>0?def.FrustumFieldOfView:.5,smoothness:def.AngularSmoothness>0?def.AngularSmoothness:1,spherical:1,
     near:def.NearPriority?.value??0,far:def.FarPriority?.value??0,transition:def.TransitionDistance?.value??0});
   }
  }
  return cpu;
 }
 // Lens flares of the equipment objects for the dynamic flare state (preview.js, as dynamic-lens-flares.js):
 // - 'lens' attachments (camo and invincibility pickups' tip and pulse, power drain, trip mine): the object attachment submit
 //   0x1802B5E50 as weapons: every frame, input = primary x secondary scale and nothing unless it is > 0, one submit per marker
 //   instance, source 2, age 0, the marker's scale;
 // - 'lens' parts of the attached effects (bubble shield shield_on, regenerator, flare, grav lift, power drain): the effect update
 //   0x1801536D8: one submit per active event, source 0, input 1 x the effect's A / B scales where the part's scale flags have bit 5,
 //   age = elapsed / duration with the definition's falloff. Stand-in, not traced: a looping event's part restarts every cycle.
 // lensDefinitions: tag index -> definition (impact-dispatch weaponLensFlares). HaloPrototype.equipmentLens=false: none.
 lensSubmissions(lensDefinitions,clock,transition,unresolved=new Set()){
  const out=[],sources=this.state?.flares?.instances;
  if(!sources?.length||!lensDefinitions?.size||globalThis.window?.HaloPrototype?.equipmentLens===false)return out;
  const tick=Math.floor(clock),rate=this.state.rate||60,missing=new Set();
  for(const s of sources){
   const fx=s.definition.effects,ageTicks=tick-s.start,input=this.objectInput(s.definition.tagIndex,ageTicks,rate,missing),e=s.world,l=Math.hypot(e[0],e[1],e[2])||1;
   for(const a of fx.lensAttachments||[]){
    if(!lensDefinitions.has(a.tagIndex)){unresolved.add('equipment-lens-definition-unavailable');continue;}
    if(a.changeColor){unresolved.add('equipment-lens-attachment-change-colour');continue;}
    let value;try{value=input(a.primary)*input(a.secondary);}catch{unresolved.add('equipment-lens-attachment-scale:'+a.primary);continue;}
    if(!(value>0))continue;
    a.instances.forEach((m,instance)=>{const [x,y,z]=m.origin;
     out.push({key:`2:equipment:${s.lifetime}:${(a.index<<4)+instance}`,tagIndex:a.tagIndex,source:2,owner:null,position:[e[0]*x+e[4]*y+e[8]*z+e[12],e[1]*x+e[5]*y+e[9]*z+e[13],e[2]*x+e[6]*y+e[10]*z+e[14]],direction:partForward(e,m),input:value,age:0,scale:m.scale*l,firstPerson:false});});
   }
   for(const part of fx.effectParts||[]){
    if(part.group!=='lens')continue;
    const lens=lensDefinitions.get(part.tagIndex);if(!lens){unresolved.add('equipment-lens-definition-unavailable');continue;}
    if(part.camera===1)continue;
    if(part.environment){unresolved.add('restricted-equipment-lens-part');continue;}
    let ticks=ageTicks-Math.floor(part.start*60+1e-6);if(ticks<0)continue;
    if(part.period>0){ticks%=Math.max(1,Math.round(part.period*60));unresolved.add('equipment-looping-effect-lens-part (restart not traced)');}
    const elapsed=ticks/60,duration=part.duration;
    if(duration>0?elapsed>=duration:elapsed>=1/60)continue;
    let scaleA,scaleB;try{scaleA=input(part.primary);scaleB=part.secondary?input(part.secondary):1;}catch{unresolved.add('equipment-lens-part-scale:'+part.primary);continue;}
    if(!(scaleA>0))continue;
    let value=1,age=elapsed;
    if(part.aScales&0x20)value*=scaleA;if(part.bScales&0x20)value*=scaleB;
    if(duration>0){age=elapsed/duration;value*=1-transition(lens.falloffFunction,age);}
    if(!(value>0))continue;
    const [x,y,z]=part.origin;
    out.push({key:`0:equipment:${s.lifetime}:${part.attachment}:${part.effectTag}:${part.eventIndex}:${(part.partIndex<<3)+(part.instance|0)}`,tagIndex:part.tagIndex,source:0,owner:null,position:[e[0]*x+e[4]*y+e[8]*z+e[12],e[1]*x+e[5]*y+e[9]*z+e[13],e[2]*x+e[6]*y+e[10]*z+e[14]],direction:partForward(e,part),input:value,age,scale:1,firstPerson:false});
   }
  }
  for(const name of missing)unresolved.add('equipment-function-not-modelled:'+name);
  return out;
 }
 lightCandidates(lights,clock){
  const candidates=[],unresolved=new Set();let cpu=0;const instances=this.state?.lights?.instances;
  if(!lights?.size||!(instances?.length||this.state?.flares?.instances?.length))return {candidates,unresolved,cpu};
  const tick=Math.floor(clock),rate=this.state.rate||60;
  if(globalThis.window?.HaloPrototype?.equipmentEffectLights!==false)cpu+=this.effectPartLights(lights,tick,rate,candidates,unresolved);
  for(const l of instances||[]){
   const light=lights.get(l.tagIndex),def=light?.data;
   if(!def){unresolved.add(light?.unsupported?'equipment-light-definition-unreadable':'equipment-light-definition-missing');continue;}
   if(def.Flags.value&1){cpu++;continue;}
   if(def.Type.value!==0){unresolved.add('equipment-frustum-light');continue;}
   const p=this.presented?.get(l.definitionTag),imports=equipmentImports(l.ageTicks,rate);
   const input=name=>{if(!name||name==='invalid'||name==='one')return 1;if(name==='zero')return 0;if(imports.has(name))return imports.get(name);if(!p)throw Error('equipment functions unavailable');
    // A name the object neither imports nor exports (the power drain / regenerator lights' intensity input is the string id "0")
    // reads as 0: the object function lookup finds no value and leaves the output at zero.
    if(!p.functions?.some(f=>f.ExportName?.text===name))return 0;
    return equipmentFunction(p.functions,name,l.ageTicks,rate);};
   let scale;try{scale=input(l.primary);}catch{unresolved.add('equipment-light-scale:'+l.primary);continue;}
   if(!(scale>0))continue;
   const evaluated=lightColor(def,tick/60,input);if(evaluated.unresolved){unresolved.add(evaluated.unresolved);continue;}
   const maximumDistance=def.MaximumDistance>0?def.MaximumDistance:5;
   // Parent = the equipment object, never a player unit (dll 18028CDC0 accepts only the player's biped).
   candidates.push({source:light.tag,equipmentLifetime:l.lifetime,parentTrackId:null,flags:def.Flags.value,position:l.position,forward:l.forward||[1,0,0],color:evaluated.color.map(v=>v*scale),diffusion:def.DistanceDiffusion,maximumDistance,radius:maximumDistance,
    fieldOfView:def.FrustumFieldOfView>0?def.FrustumFieldOfView:.5,smoothness:def.AngularSmoothness>0?def.AngularSmoothness:1,spherical:1,
    near:def.NearPriority?.value??0,far:def.FarPriority?.value??0,transition:def.TransitionDistance?.value??0});
  }
  return {candidates,unresolved,cpu};
 }
 syncParticleMode(){
  const rows=particleRowsEnabled();if(rows===this.rowMode)return;
  for(const item of this.instances.values()){for(const sprite of item.sprites)this.releaseParticle(sprite);item.sprites.length=0;this.releaseRowSystems(item);}
  this.rowMode=rows;if(rows)loadParticleSortTable();
 }
 update(timeline,clock,order,rate){
  const active=new Set(),lights=[],flares=[],screenEffects=[],diagnostics=new Set(),presentation=[];let particles=0,rowSystems=0;
  if(this.state.status!=='ready')return this.state;
  this.syncParticleMode();const rows=this.rowMode;const rowOrigin=new T.Vector3();const subOn=window.HaloPrototype?.drawPhaseTimings===true,tp=this.timerPrefix||'eq';let st=subOn?performance.now():0;
  for(const parts of this.parts.values())for(const part of parts)part.material.userData.updateTime?.(clock/60);
  const presentSamples=equipmentAt(timeline,this.assets,clock,order);st=subMark(subOn,tp+':at',st);
  for(const sample of presentSamples){st=subOn?performance.now():0;
   const {object:o,definition:d}=sample,key=o.lifetime;active.add(key);let item=this.instances.get(key);
   if(!item){item=this.createInstance(d);this.instances.set(key,item);}
   this.present(item,d,clock-o.start[0],rate,diagnostics);
   presentation.push({lifetime:key,kind:d.kind,ticks:clock-o.start[0],route:item.route??null,frame:item.frame??null,intensity:item.meshes.filter(m=>m.material.userData.nativeIntensity).map(m=>m.material.uniforms.intensity.value)});
   item.root.position.fromArray(sample.position);item.root.scale.setScalar(sample.placement?.scale||1);
   if(sample.orientation){const r=sample.orientation;if([r.forward,r.left,r.up].every(a=>a?.length===3&&a.every(Number.isFinite)))item.root.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3(...r.forward),new T.Vector3(...r.left),new T.Vector3(...r.up)));}
   else if(sample.placement){const [yaw,pitch,roll]=sample.placement.rotation;item.root.quaternion.setFromEuler(new T.Euler(roll,-pitch,yaw,'ZYX'));}
   // Lighting subject for NativeObjectLighting (probe query by object tag, as ground weapons)
   // and the equipment type's own import for shader/object functions: handler 0x180383D38
   // 'age' (0x21F). Definition exports such as regenerator 'active' (one -> constant 1) are
   // evaluated from the cached object function block by the lighting bridge.
   const subject=(d.placed?item.root:registerLightingSubject(item.root)).userData.lightingSubject??={id:'equipment:'+key,kind:'object',tag:d.name,position:[0,0,0],basis:[[0,0,0],[0,0,0],[0,0,0]],up:[0,0,0],scale:1};
   subject.tag=d.name;subject.scale=sample.placement?.scale||1;for(let i=0;i<3;i++){subject.position[i]=item.root.position.getComponent(i);subjectAxis.set(0,0,0).setComponent(i,1).applyQuaternion(item.root.quaternion).toArray(subject.basis[i]);}subjectAxis.set(0,0,1).applyQuaternion(item.root.quaternion).toArray(subject.up);
   item.root.userData.nativeObjectImports=equipmentImports(clock-o.start[0],rate);
   const age=(clock-o.start[0])/60;let index=0;
   item.root.updateMatrixWorld(true);
   if(d.effects?.lensAttachments?.length||d.effects?.effectParts?.length)flares.push({definition:d,lifetime:o.lifetime,start:o.start[0],world:item.root.matrixWorld.elements.slice()});
   for(const light of d.lights||[])lights.push({...light,lifetime:o.lifetime,objectDatum:o.datum,definitionTag:d.tagIndex,forward:subject.basis[0].slice(),position:new T.Vector3(...light.origin).applyMatrix4(item.root.matrixWorld).toArray(),ageTicks:clock-o.start[0],ageSeconds:age});
   // Area screen effect parts of the object's attached effects (extractor MapEffects areaScreenEffects).
   // The datum is created at its event start and ages with game time; attached datums follow the
   // object (halo3.dll 0x1801C6248 re-resolves +0x0C from the object marker each update).
   // The equipment object is not a biped or weapon, so 0x18028CDC0 never relates it to a
   // view: first-person-only parts are skipped and third-person-only parts pass.
   for(const effect of d.effects?.areaScreenEffects||[]){const effectAge=(clock-o.start[0])/rate-effect.eventStart;if(effectAge>=0)screenEffects.push({lifetime:o.lifetime,source:effect.source,position:new T.Vector3(...effect.origin).applyMatrix4(item.root.matrixWorld).toArray(),age:effectAge,definitions:effect.definitions,attached:true,ownerTrackId:null});}
   st=subMark(subOn,tp+':instance',st);
   if(d.effects?.nativeParticles){
    if(!item.particleRoot){item.particleRoot=new T.Group();this.group.add(item.particleRoot);item.birthTransforms=new Map();}
    item.modelRows??=new Map();
    for(const [layerIndex,e]of d.effects.nativeParticles.entries()){
     let share=1;
     if(this.lodViews&&e.lod){rowOrigin.set(e.basis[12],e.basis[13],e.basis[14]).applyMatrix4(item.root.matrixWorld);let lod=0;for(const view of this.lodViews)lod=Math.max(lod,particleLocationLod(e,Math.hypot(rowOrigin.x-view.position[0],rowOrigin.y-view.position[1],rowOrigin.z-view.position[2])*view.scale));share=emittedShare(e,lod);}
     if(share<=0&&!e.model)continue;
     // Model layers (bubble shield_sphere_glow / hex_glow, power drain glow_sphere) also go to the host as model rows.
     let modelRows=null;
     // Distortion layers (shaderOptions[2] 2: the bubble shield_sphere shell) write the host's distortion buffer (PARTICLE_FLAG.distortion,
     // NativeRenderer DrawDistortion): distortion_scale and the sprite corner (g_sprite.m_corner zw) ride with the rows; the browser
     // draws no colour for them (never a white copy of the authored hex shell).
     // Sprite layers (the man cannons' distortion_shimmer) as the impact effects' rings: rows flagged for that buffer, with the warp map's format.
     const distortion=e.shaderOptions?.[2]===1||e.shaderOptions?.[2]===2,warp=distortion&&!e.model?spriteDistortion(this.warps,e):null;
     if(distortion&&!e.model&&!(warp&&rows)){diagnostics.add('Native equipment sprite distortion unavailable');continue;}
     // A timed row layer with no particle this tick (not started, or every particle ended) adds no rows and no host emitter:
     // skipped before its system setup (12-11; a detonation stays resident for 600 ticks, its layers end long before).
     if(rows&&!e.model&&window.HaloPrototype?.skipEmptyLayers!==false&&equipmentParticlesEmpty(e,age,(o.start[1]+Math.imul(layerIndex+1,1013904223))>>>0)){
      // Check (HaloPrototype.timelineCheck): a skipped layer has no particle.
      if(window.HaloPrototype?.timelineCheck===true){const c=window.haloTimelineCheck??={skipped:0,nonEmpty:0,detonationFrames:0,detonationDiffer:0};c.skipped++;let n;try{n=equipmentParticles(e,age,(o.start[1]+Math.imul(layerIndex+1,1013904223))>>>0,null).length;}catch{n=-1;}if(n!==0)c.nonEmpty++;}
      continue;}
     if(e.model){modelRows=item.modelRows.get(layerIndex);
      if(!modelRows){const bounds=e.spriteBounds?.[0]||[-1,-1,2,2];modelRows=new ModelRowCollector(e,item.particleRoot,this.particleGeometry(e),{fade:equipmentModelFade(e),edgeFade:!!(e.appearanceFlags&128),doubleSided:!!(e.appearanceFlags&512),distortion:distortion?{scale:e.shaderConstants?.distortion_scale?.[0]??1,corner:[bounds[2],bounds[3]]}:null});item.modelRows.set(layerIndex,modelRows);}
      const sort=particleSortInputs(e,d.effectPath??d.sourcePath??matchedEffectPath(d.effects.nativeParticles,e.effectTag));rowOrigin.setFromMatrixPosition(item.root.matrixWorld.clone().multiply(new T.Matrix4().fromArray(e.basis)));modelRows.begin(rowOrigin.toArray(),sort);}
     const basis=new T.Matrix4().fromArray(e.basis),transformAt=born=>{
      const tick=o.start[0]+60*(e.delay+born),key=layerIndex+':'+tick;let m=item.birthTransforms.get(key);if(m)return m;
      const s=equipmentAt(timeline,this.assets,tick,Infinity).find(s=>s.object.lifetime===o.lifetime);if(!s)return null;
      const root=new T.Object3D();root.position.fromArray(s.position);root.scale.setScalar(s.placement?.scale||1);
      if(s.orientation){const r=s.orientation;root.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3(...r.forward),new T.Vector3(...r.left),new T.Vector3(...r.up)));}
      else if(s.placement){const [y,p,r]=s.placement.rotation;root.quaternion.setFromEuler(new T.Euler(r,-p,y,'ZYX'));}
      root.updateMatrixWorld(true);m=root.matrixWorld.clone().multiply(basis);item.birthTransforms.set(key,m);return m;
     };
     const world=e.coordinateSystem===0?{signature:b=>transformAt(b)?.elements,point:(v,b)=>{const m=transformAt(b);return m?new T.Vector3(...v).applyMatrix4(m).toArray():[NaN,NaN,NaN];},vector:(v,b)=>{const m=transformAt(b);return m?new T.Vector3(...v).applyMatrix3(new T.Matrix3().setFromMatrix4(m)).toArray():[NaN,NaN,NaN];}}:null;
     const seed=(o.start[1]+Math.imul(layerIndex+1,1013904223))>>>0;
     // Effects move step 1 (12-11): a screen-facing layer of the native-only main view is stepped by the host (NlParticlePrograms.cs)
     // from its definition, seed, age and transform; world-space layers only for an owner that never moves (staticEquipmentObject).
     const hosted=rows&&!e.model&&!warp&&!particleCollides(e)&&hostParticlePrograms.on&&(!world||staticEquipmentObject(timeline,o));
     let samples=[];if(!hosted||hostParticlePrograms.check){try{samples=equipmentParticles(e,age,seed,world,share);}catch(error){diagnostics.add(e.source+': '+error.message);continue;}}
     if(rows&&!e.model){
      // One row object per particle system (event, system) of this lifetime; its emitters append in
      // layer order. The sort point is the system's location in the world this tick.
      const key=systemKey(e);item.rowSystems??=new Map();let system=item.rowSystems.get(key);
      if(!system){system=new ParticleRowSystem(e,this.particleTextures(),{lit:litParticleLayer(e)});item.rowSystems.set(key,system);item.particleRoot.add(system.mesh);if(warp){system.distortion=warp;system.material.visible=false;}}
      if(!system.begun){const sort=particleSortInputs(e,d.effectPath??d.sourcePath??matchedEffectPath(d.effects.nativeParticles,e.effectTag));if(!sort.resolved)diagnostics.add('particle-sort-inputs-unresolved: '+e.source);
       rowOrigin.setFromMatrixPosition(item.root.matrixWorld.clone().multiply(basis));system.begin(rowOrigin.toArray(),sort);system.begun=true;if(system.lit)system.setLighting(effectLighting(rowOrigin.toArray()));}
      if(hosted){const matrix=world?transformAt(0)?.elements:item.root.matrixWorld.clone().multiply(basis).elements;
       if(matrix){system.programs.push({layer:e,seed,age,share,clock,start:o.start[0],end:world&&o.end?o.end[0]:Infinity,matrix});
        if(!hostParticlePrograms.check){if(e.appearanceFlags&4096&&!system.material.userData.nativeUniforms.nativeDepthAvailable.value)diagnostics.add('Native soft depth fade requires the shared depth capture');if(e.appearanceFlags&128)diagnostics.add('Native edge-fade CPU constant conversion is unresolved');if(e.movement.flags&256)diagnostics.add('Recorded native wind and particle RNG state unavailable');}}}
      for(const p of samples){if(p.unrendered||!p.position.every(Number.isFinite))continue;
       if(!world){const position=new T.Vector3(...p.position).applyMatrix4(item.root.matrixWorld.clone().multiply(basis));p.position=position.toArray();if(p.axis)p.axis=new T.Vector3(...p.axis).applyMatrix3(new T.Matrix3().setFromMatrix4(item.root.matrixWorld.clone().multiply(basis))).toArray();}
       system.push(p,e,clock);particles++;
       if(e.appearanceFlags&4096&&!system.material.userData.nativeUniforms.nativeDepthAvailable.value)diagnostics.add('Native soft depth fade requires the shared depth capture');
       if(e.appearanceFlags&128)diagnostics.add('Native edge-fade CPU constant conversion is unresolved');
       if(e.movement.flags&256)diagnostics.add('Recorded native wind and particle RNG state unavailable');
      }
      continue;
     }
     for(const p of samples){if(p.unrendered||!p.position.every(Number.isFinite))continue;
      let sprite=item.sprites[index];if(sprite&&sprite.userData.layerIndex!==layerIndex){this.releaseParticle(sprite);sprite=null;}
      if(!sprite){
       sprite=this.acquireParticle(e);
       sprite.userData.layerIndex=layerIndex;item.sprites[index]=sprite;item.particleRoot.add(sprite);
      }index++;sprite.visible=!distortion; // a distortion carrier only places its row
      const frame=e.frames[p.frameIndex]||[0,0,1,1],uniforms=sprite.material.userData.nativeUniforms;
      uniforms.nativeFrame.value.fromArray(frame);uniforms.nativeFrameNext.value.fromArray(e.frames[(p.frameIndex+1)%e.frames.length]||frame);uniforms.nativeFrameBlend.value=e.shaderOptions?.[8]&&!(e.animationFlags&4)?p.frameBlend:0;
      uniforms.nativeMirror.value.set(p.mirrorU?1:0,p.mirrorV?1:0);uniforms.nativePaletteV.value=p.palette;uniforms.nativeBlackPoint.value=p.blackPoint;uniforms.nativeScroll.value.set((e.uvScroll?.[0]||0)*clock/60,(e.uvScroll?.[1]||0)*clock/60);
      const position=new T.Vector3(...p.position);if(!world){const at=item.root.matrixWorld.clone().multiply(basis);position.applyMatrix4(at);if(p.axis)p.axis=new T.Vector3(...p.axis).applyMatrix3(new T.Matrix3().setFromMatrix4(at)).toArray();}sprite.position.copy(position);
      if(e.model){const at=sprite.position;sprite.matrixAutoUpdate=false;poseModelParticle(sprite,e,p,item.root.matrixWorld.clone().multiply(basis).elements,[at.x,at.y,at.z]);}
      else{const bounds=e.spriteBounds?.[0]||[-1,-1,2,2];sprite.center.set(-bounds[0]/bounds[2],-bounds[1]/bounds[3]);sprite.scale.set(p.size*bounds[2]*p.aspect,p.size*bounds[3],1);sprite.material.rotation=p.rotation;}
      sprite.material.color.setRGB(...p.color);sprite.material.opacity=Math.max(0,Math.min(1,p.alpha));particles++;
      if(litParticleLayer(e)){const at=item.root.matrixWorld.clone().multiply(basis).elements,sh=effectLighting([at[12],at[13],at[14]]);uniforms.nativeLightingEnabled.value=sh?1:0;if(sh)uniforms.nativeLightingSH.value.set(sh);}
      if(modelRows){sprite.updateMatrixWorld(true);modelRows.push(sprite,sprite.material);}
      if(e.appearanceFlags&4096&&!uniforms.nativeDepthAvailable.value)diagnostics.add('Native soft depth fade requires the shared depth capture');
      if(e.appearanceFlags&128&&!e.model)diagnostics.add('Native edge-fade CPU constant conversion is unresolved');
      if(e.movement.flags&256)diagnostics.add('Recorded native wind and particle RNG state unavailable');
     }
     modelRows?.end();
    }
    for(let i=index;i<item.sprites.length;i++)item.sprites[i].visible=false;
    for(const system of item.rowSystems?.values()||[]){if(!system.begun){system.count=0;system.programs.length=0;}system.begun=false;system.end();if(system.count||system.programs.length)rowSystems++;}
    subMark(subOn,tp+':particles',st);continue;
   }
   for(const e of d.effects?.particles||[]){
    const emissionAge=e.timed?age-e.delay:age;
    const births=[];
    if(emissionAge>=0){
     if(emissionAge<e.life)for(let i=0;i<Math.min(128,Math.ceil(e.startingCount||0));i++)births.push(0);
     const first=Math.max(0,Math.ceil((emissionAge-e.life)*e.rate)),last=Math.floor(Math.min(emissionAge,e.timed?e.duration:Infinity)*e.rate);
     if(e.rate>0)for(let i=first;i<=last&&births.length<128;i++)births.push(i/e.rate);
    }
    for(let i=0;i<births.length;i++){
     let sprite=item.sprites[index];if(!sprite){const material=new T.SpriteMaterial({map:this.textures.get(e.texture),transparent:true,depthTest:true,depthWrite:false,blending:e.blend===1||e.blend===9?T.AdditiveBlending:e.blend===2?T.MultiplyBlending:T.NormalBlending,premultipliedAlpha:e.blend===5,toneMapped:false});sprite=new T.Sprite(material);item.root.add(sprite);item.sprites[index]=sprite;}index++;
     // One deterministic reconstruction per lifetime. No wall-clock accumulation.
     sprite.material.map=this.textures.get(e.texture);sprite.material.blending=e.blend===1||e.blend===9?T.AdditiveBlending:e.blend===2?T.MultiplyBlending:T.NormalBlending;sprite.material.premultipliedAlpha=e.blend===5;
     const born=births[i],a=emissionAge-born;
     sprite.visible=emissionAge>=0&&(!e.timed||born<=e.duration)&&a>=0&&a<e.life;if(!sprite.visible)continue;
     const t=a/e.life,n=Math.min(31,Math.floor(t*32)),f=t*32-n,p=e.profiles[n].map((v,j)=>v+(e.profiles[n+1][j]-v)*f);
     const seed=Math.round(born*Math.max(1,e.rate)),angle=seed*2.399963,radius=e.radius*Math.sqrt(((seed*0.61803398875)%1+1)%1);sprite.position.set(e.origin[0]+Math.cos(angle)*radius+e.direction[0]*a*e.velocity,e.origin[1]+Math.sin(angle)*radius+e.direction[1]*a*e.velocity,e.origin[2]+e.direction[2]*a*e.velocity);
     const bounds=e.spriteBounds?.[0]||[-1,-1,2,2];sprite.center.set(-bounds[0]/bounds[2],-bounds[1]/bounds[3]);
     sprite.scale.set(p[1]*bounds[2]*p[7],p[1]*bounds[3],1);sprite.material.color.setRGB(p[2]*p[6],p[3]*p[6],p[4]*p[6]);sprite.material.opacity=p[5];
     if(e.frameProfiles&&e.frames?.length){const v=e.frameProfiles[n]+(e.frameProfiles[n+1]-e.frameProfiles[n])*f,frameIndex=Math.max(0,Math.min(e.frames.length-1,Math.floor(v*(e.frames.length-1)))),frame=e.frames[frameIndex],key=e.texture+'@'+frame.join(',');
      let texture=this.frameTextures.get(key);if(!texture){texture=this.textures.get(e.texture).clone();texture.offset.set(frame[0],frame[1]);texture.repeat.set(frame[2],frame[3]);texture.needsUpdate=true;this.resources.push(texture);this.frameTextures.set(key,texture);}sprite.material.map=texture;
     }particles++;
    }
   }
   for(let i=index;i<item.sprites.length;i++)item.sprites[i].visible=false;
  }
  for(const message of this.presentationErrors||[])diagnostics.add(message);
  for(const [key,item]of this.instances)if(!active.has(key)){for(const sprite of item.sprites)this.releaseParticle(sprite);this.releaseRowSystems(item);this.releaseModelRows(item);this.releaseLightingMaterials(item);for(const r of item.owned||[])r.dispose();this.group.remove(item.root);item.particleRoot?.removeFromParent();this.instances.delete(key);}
  return this.state={visible:active.size,particles,rowSystems,particleRows:rows,status:'ready',clock,order,rate,diagnostics:[...diagnostics],presentation,screenEffects,lights:{schema:'halo3-equipment-light-inputs/v1',clockRate:60,clock,order,instances:lights},flares:{instances:flares}};
 }
 clear(){if(this.shaderHolders)markEffectResourcesChanged();for(const holder of this.shaderHolders?.children||[])if(holder.userData.nativeOwnedEffectHolder)disposeParticle(holder);this.shaderHolders?.removeFromParent();this.shaderHolders=null;for(const item of this.instances.values()){for(const s of item.sprites)disposeParticle(s);this.releaseRowSystems(item);this.releaseModelRows(item);for(const material of item.lighting||[])material.dispose();item.lighting=null;for(const r of item.owned||[])r.dispose();this.group.remove(item.root);item.particleRoot?.removeFromParent();}this.instances.clear();this.disposeLightingPool();for(const pool of this.particlePools.values())for(const material of pool)disposeParticleMaterial(material);this.particlePools.clear();this.particleDefaults=new WeakMap();this.idleParticleMaterials=0;for(const r of this.resources)r.dispose();this.resources=[];}
 dispose(){this.generation++;this.clear();this.group.removeFromParent();}
}
