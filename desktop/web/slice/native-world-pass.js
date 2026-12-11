import {prototypeObjectKey} from './prototype-readiness.js';
import {compactMaterialSource} from './prototype-character-resources.js';
import * as T from './three.module.js';
import { renderVisibleWorld, updateVisibleWorldMatrices } from './native-particle-depth.js';
import {installSceneRadiance,setSceneRadiance,releaseSceneRadiance} from './scene-radiance.js';
// Three's frustum test answers true for the span of fn: the presented draw's builds then list every visible object,
// so the cached build covers the tiles' views too (an off-screen object costs its vertices, clipped). The effect cull
// (intersectsSphere) is untouched.
function withUnculled(fn){const F=T.Frustum.prototype,io=F.intersectsObject,is=F.intersectsSprite;F.intersectsObject=()=>true;F.intersectsSprite=()=>true;try{return fn();}finally{F.intersectsObject=io;F.intersectsSprite=is;}}
import {waitForPreparationTask} from './preparation-scheduler.js';
import { gpuLog } from './gpu-log.js';
import { ObjectPassReplay, tickReuse } from './object-pass-replay.js';
import { ObjectBindlessPass } from './object-bindless-pass.js';
import * as TwinSources from './object-twin-sources.js';

// These are the shader-affecting inputs read by the bundled Three WebGLPrograms
// getParameters/getProgramCacheKey. Uniform values, replay clock and transforms
// stay dynamic; a material alone cannot certify skin/instance/clipping variants.
const materialFields=['type','version','precision','glslVersion','normalMapType','combine','vertexColors','fog','flatShading','wireframe','sizeAttenuation','dithering','premultipliedAlpha','side','depthPacking','index0AttributeName','toneMapped','transparent','blending','alphaToCoverage','alphaHash','forceSinglePass'];
const materialFeatures=['alphaTest','anisotropy','clearcoat','dispersion','iridescence','sheen','transmission'];
const textureFields=['map','matcap','envMap','aoMap','lightMap','bumpMap','normalMap','displacementMap','emissiveMap','metalnessMap','roughnessMap','anisotropyMap','clearcoatMap','clearcoatNormalMap','clearcoatRoughnessMap','iridescenceMap','iridescenceThicknessMap','sheenColorMap','sheenRoughnessMap','specularMap','specularColorMap','specularIntensityMap','transmissionMap','thicknessMap','gradientMap','alphaMap'];
const textureKey=t=>t?[t.channel,t.mapping,t.colorSpace,t.isVideoTexture===true,t.image?.width??null,t.image?.height??null]:null;
const attributesKey=attributes=>Object.keys(attributes||{}).sort().map(name=>{const a=attributes[name];return [name,a.itemSize,a.normalized,a.array?.constructor.name??a.data?.array?.constructor.name,a.isInstancedBufferAttribute===true,a.meshPerAttribute??a.data?.meshPerAttribute??null];});

// Keep the complete mutable-material contract without creating three predicate
// closures for every material on every frame (particles use this path heavily).
function materialShapeMatches(material,fast,sourceVersion){
 for(let i=0;i<materialFields.length;i++){const name=materialFields[i];if(!Object.is(fast.fields[i],name==='version'?sourceVersion:material[name]))return false;}
 for(let i=0;i<materialFeatures.length;i++)if(fast.features[i] !== (material[materialFeatures[i]]>0))return false;
 for(let i=0;i<textureFields.length;i++){
  const texture=material[textureFields[i]],saved=fast.textures[i];
  if(texture!==saved[0]||texture&&(texture.channel!==saved[1]||texture.mapping!==saved[2]||texture.colorSpace!==saved[3]||(texture.isVideoTexture===true)!==saved[4]||(texture.image?.width??null)!==saved[5]||(texture.image?.height??null)!==saved[6]))return false;
 }
 return true;
}

// Used only by the opt-in bounded readiness trace. Keep source identifiers and
// image metadata, never texture pixels, source graphs or GPU handles.
function readinessMaterialSource(material,world){
 const particle=material.userData?.nativeParticleSource,image=material.map?.image;
 const layer=value=>value?{source:typeof value.source==='string'?value.source.slice(0,512):null,texture:typeof value.texture==='string'?value.texture.slice(0,512):null,style:typeof value.style==='string'?value.style:null,modelTag:value.model?.tagIndex??null}:null;
 return {version:material.version??null,sourceVersion:world?.materialKeys?.get(material)?.fast?.sourceVersion??null,nativeUniforms:!!material.userData?.nativeUniforms,particleSource:layer(particle?.layer),particleResourceSource:layer(particle?.resourceLayer),
  mapImage:image?{width:Number.isFinite(image.width)?image.width:null,height:Number.isFinite(image.height)?image.height:null,type:image.constructor?.name??null}:null};
}
function readinessOwnerPath(object){const names=[];for(let node=object;node&&names.length<8;node=node.parent)if(node.name)names.unshift(String(node.name).slice(0,256));return names.join('/');}

export class NativeWorldPass {
 constructor(renderer,{getBuffers}={}){this.renderer=renderer;this.getBuffers=getBuffers;this.materials=new Map();this.updated=new Set();this.target=new T.WebGLRenderTarget(1,1,{count:2,depthBuffer:false,stencilBuffer:false});this.preparedObjects=new WeakMap();this.readyPrograms=new WeakMap();this.readyMaterialKeys=new WeakMap();this.materialKeys=new WeakMap();this.nextMaterialKey=0;this.context=renderer.getContext();this.contextCanvas=this.context.canvas||renderer.domElement;this.invalidateContext=()=>{this.contextInvalidated=true;this.preparationGeneration=(this.preparationGeneration||0)+1;};this.contextCanvas?.addEventListener('webglcontextlost',this.invalidateContext);this.contextCanvas?.addEventListener('webglcontextrestored',this.invalidateContext);}
 register(material,contract){
  if(this.disposed)throw Error('World shader preparation cancelled');
  if(this.materials.has(material))return;
  const entry=installSceneRadiance(material,contract);this.readinessRevision=(this.readinessRevision||0)+1;const release=()=>{this.readinessRevision=(this.readinessRevision||0)+1;this.releaseRevision=(this.releaseRevision||0)+1;(this.releasedAt??=new WeakMap()).set(material,this.releaseRevision);this.materials.delete(material);this.materialKeys.delete(material);material.removeEventListener('dispose',release);};
  material.addEventListener('dispose',release);this.materials.set(material,{entry,release});
 }
 checkContext(){if(this.disposed||this.contextInvalidated||this.renderer.getContext()!==this.context||this.context.isContextLost())throw Error('World shader preparation cancelled or context invalidated');}
 materialKey(material,scan){
  if(scan.has(material))return scan.get(material);
  // Three bumps version for each temporary back/front selection, including
  // compilation and presentation. Discount only those recorded renderer-owned
  // bumps: authored hook/resource needsUpdate changes must still invalidate.
  const sourceVersion=material.version-(this.renderer.properties.get(material).sideSelectionVersionChanges||0);
  let entry=this.materialKeys.get(material);
  const fast=entry?.fast;
  // Authored model hooks are immutable until needsUpdate or hook replacement.
  // Their key composes several shader-source strings; rebuilding it for every
  // material on every frame creates garbage even when the result is identical.
  // Keep dynamic/custom materials on the ordinary per-scan evaluation path.
  // P: the HaloPrototype flag cannot change during one synchronous scan.
  const programKeys=scan.nativeProgramKeys??=globalThis.window?.HaloPrototype?.nativeProgramKeys!==false;
  const reuseKey=programKeys&&material.userData?.nativeMaterial&&fast&&fast.sourceVersion===sourceVersion&&fast.keyFunction===material.customProgramCacheKey&&fast.before===material.onBeforeCompile&&fast.vertex===material.vertexShader&&fast.fragment===material.fragmentShader;
  // A foreign key callback can edit a shared material array. Invalidate the
  // synchronous array certificates before calling it, including reentrant keys.
  if(!reuseKey)scan.materialArrayRevision=(scan.materialArrayRevision||0)+1;
  const custom=reuseKey?fast.custom:material.customProgramCacheKey(),defines=material.defines?JSON.stringify(material.defines):null,extensions=material.extensions?JSON.stringify(material.extensions):null;
  // Extracted model textures and shader flags are finalized when a rig or
  // world model is created. Later authored hook installs call needsUpdate.
  // The renderer-owned side-selection bumps are discounted above. Retain the
  // full field scan for every material without this source identity.
  if(material.userData?.nativeMaterial&&fast&&fast.sourceVersion===sourceVersion&&fast.custom===custom&&fast.before===material.onBeforeCompile&&fast.vertex===material.vertexShader&&fast.fragment===material.fragmentShader&&fast.defines===defines&&fast.extensions===extensions&&fast.side===material.side&&fast.transparent===material.transparent&&fast.blending===material.blending&&fast.alphaTest===material.alphaTest&&fast.wireframe===material.wireframe&&fast.clippingLength===(material.clippingPlanes?.length??0)&&fast.clipIntersection===(material.clipIntersection===true)&&fast.clipShadows===(material.clipShadows===true)){
   scan.set(material,entry.id);return entry.id;
  }
  if(fast&&fast.custom===custom&&fast.before===material.onBeforeCompile&&fast.vertex===material.vertexShader&&fast.fragment===material.fragmentShader&&fast.defines===defines&&fast.extensions===extensions&&fast.clippingLength===(material.clippingPlanes?.length??0)&&fast.clipIntersection===(material.clipIntersection===true)&&fast.clipShadows===(material.clipShadows===true)&&
   materialShapeMatches(material,fast,sourceVersion)){
   scan.set(material,entry.id);return entry.id;
  }
  const fields=JSON.stringify([materialFields.map(name=>name==='version'?sourceVersion:material[name]),materialFeatures.map(name=>material[name]>0),textureFields.map(name=>textureKey(material[name])),material.defines??null,material.extensions??null,material.clippingPlanes?.length??0,material.clipIntersection===true,material.clipShadows===true]);
  if(!entry||entry.fields!==fields||entry.custom!==custom||entry.before!==material.onBeforeCompile||entry.vertex!==material.vertexShader||entry.fragment!==material.fragmentShader){entry={id:++this.nextMaterialKey,fields,custom,before:material.onBeforeCompile,vertex:material.vertexShader,fragment:material.fragmentShader};this.materialKeys.set(material,entry);}
  entry.fast={sourceVersion,custom,keyFunction:material.customProgramCacheKey,before:material.onBeforeCompile,vertex:material.vertexShader,fragment:material.fragmentShader,defines,extensions,side:material.side,transparent:material.transparent,blending:material.blending,alphaTest:material.alphaTest,wireframe:material.wireframe,clippingLength:material.clippingPlanes?.length??0,clipIntersection:material.clipIntersection===true,clipShadows:material.clipShadows===true,fields:materialFields.map(name=>name==='version'?sourceVersion:material[name]),features:materialFeatures.map(name=>material[name]>0),textures:textureFields.map(name=>{const texture=material[name];return [texture,texture?.channel,texture?.mapping,texture?.colorSpace,texture?.isVideoTexture===true,texture?.image?.width??null,texture?.image?.height??null];})};
  scan.set(material,entry.id);return entry.id;
 }
 configurationKey(scene,camera,scan=null){
  // Readiness needs the same visible hierarchy for lighting and material
  // discovery. Retain candidates only for this synchronous scan; visibility,
  // camera layers and new effects are enumerated again on every frame.
  const r=this.renderer,lights=[],visible=scan?(scan.visibleObjects=[]):null;scene.traverseVisible(object=>{if(visible&&object.material)visible.push(object);if(object.isLight&&(!object.layers||object.layers.test(camera.layers)))lights.push([object.type,object.castShadow===true,!!object.map]);});lights.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return JSON.stringify([r.outputColorSpace,r.toneMapping,r.localClippingEnabled,r.clippingPlanes?.length??0,r.shadowMap?.enabled,r.shadowMap?.type,r.capabilities?.precision,r.capabilities?.vertexTextures,r.capabilities?.logarithmicDepthBuffer,r.state?.buffers?.depth?.getReversed?.(),r.xr?.enabled,r.xr?.isPresenting,camera.layers?.mask,camera.isOrthographicCamera===true,[!!scene.fog,scene.fog?.isFogExp2===true],textureKey(scene.environment),lights,this.target.textures.map(t=>[t.format,t.type,t.internalFormat,t.colorSpace]),this.target.samples,this.target.depthBuffer,this.target.stencilBuffer]);
 }
 objectKey(object,configuration,scan){
  if(globalThis.window?.HaloPrototype?.readiness)return prototypeObjectKey(this,object,configuration,scan);
  const geometry=object.geometry;return configuration+'|'+JSON.stringify([[].concat(object.material||[]).map(m=>this.materialKey(m,scan)),object.isSkinnedMesh===true,object.isInstancedMesh===true,!!object.instanceColor,!!object.morphTexture,object.isBatchedMesh===true,!!(object._colorsTexture||object.colorTexture),object.isSprite===true,object.isPoints===true,object.isLine===true,object.layers?.mask,geometry?.type,attributesKey(geometry?.attributes),Object.keys(geometry?.morphAttributes||{}).sort().map(name=>[name,geometry.morphAttributes[name].length,attributesKey(geometry.morphAttributes[name][0]?{attribute:geometry.morphAttributes[name][0]}:{})]),geometry?.morphTargetsRelative===true]);
 }
 // P-13: transient (mutable-layout) geometry previously re-serialized its layout
 // on every readiness scan. The layout string is a pure function of the values
 // snapshotted here (attribute key order/objects and every field attributesKey
 // reads, morph keys/lengths/first targets, type, morphTargetsRelative); reuse
 // it only when all of them are unchanged, otherwise recompute exactly as before.
 geometryLayout(geometry){
  const memo=this.geometryLayoutMemo??=new WeakMap(),attributes=geometry.attributes,morph=geometry.morphAttributes;
  const keys=Object.keys(attributes||{}),morphKeys=Object.keys(morph||{}),fields=a=>[a,a.itemSize,a.normalized,a.array?.constructor,a.data?.array?.constructor,a.isInstancedBufferAttribute,a.meshPerAttribute,a.data?.meshPerAttribute,a.data];
  let m=memo.get(geometry);
  same:if(m&&m.type===geometry.type&&m.relative===geometry.morphTargetsRelative&&m.keys.length===keys.length&&m.morphKeys.length===morphKeys.length){
   for(let i=0;i<keys.length;i++){const a=attributes[keys[i]],s=m.attributes[i];if(keys[i]!==m.keys[i]||!a||s[0]!==a||s[1]!==a.itemSize||s[2]!==a.normalized||s[3]!==a.array?.constructor||s[4]!==a.data?.array?.constructor||s[5]!==a.isInstancedBufferAttribute||s[6]!==a.meshPerAttribute||s[7]!==a.data?.meshPerAttribute||s[8]!==a.data)break same;}
   for(let i=0;i<morphKeys.length;i++){const list=morph[morphKeys[i]],s=m.morph[i],a=list?.[0];if(morphKeys[i]!==m.morphKeys[i]||s.list!==list||s.length!==list.length||s.first!==a||(a&&s.fields.some((v,k)=>v!==fields(a)[k])))break same;}
   return m.layout;
  }
  const layout=JSON.stringify([geometry?.type,attributesKey(geometry?.attributes),Object.keys(geometry?.morphAttributes||{}).sort().map(name=>[name,geometry.morphAttributes[name].length,attributesKey(geometry.morphAttributes[name][0]?{attribute:geometry.morphAttributes[name][0]}:{})]),geometry?.morphTargetsRelative===true]);
  // Attributes lacking an object cannot be snapshotted; leave them uncached.
  if(keys.every(k=>attributes[k]))memo.set(geometry,{type:geometry.type,relative:geometry.morphTargetsRelative,keys,attributes:keys.map(k=>fields(attributes[k])),morphKeys,morph:morphKeys.map(k=>{const list=morph[k],a=list?.[0];return {list,length:list?.length,first:a,fields:a?fields(a):null};}),layout});
  else memo.delete(geometry);
  return layout;
 }
 materialArrayKeys(materials,scan,ids=null){
  // Share complete array signatures only inside one synchronous readiness scan.
  // The first occurrence reads every live slot and follows the ordinary key
  // evaluation path, including foreign custom-key callbacks.
  const arrays=scan.materialArrays??=new WeakMap();
  if(ids===null){
   const checked=arrays.get(materials);
   if(checked&&checked.materials.length===materials.length){
    // Only the owned synchronous isPrepared loop enables this shortcut. Its
    // binding callbacks have finished; subsequent custom key callbacks advance
    // the revision above. Other callers still validate live slots every time.
    if(scan.ownedMaterialArrayScan&&checked.revision===(scan.materialArrayRevision||0))return checked.ids;
    for(let i=0;i<materials.length;i++)if(materials[i]!==checked.materials[i])return null;
    checked.revision=scan.materialArrayRevision||0;
    return checked.ids;
   }
   return null;
  }
  // A key callback can edit an earlier slot while keys are being evaluated.
  // Do not publish that mixed snapshot for later meshes: preserve the ordinary
  // result for its caller and make the next occurrence evaluate the live array.
  const memo=this.materialArraySignatures??=new WeakMap(),previous=memo.get(materials);
  let same=previous?.ids===ids&&previous.materials.length===materials.length,refs=null;
  for(let i=0;i<materials.length;i++){
   const material=materials[i];if(scan.get(material)!==ids[i]){arrays.delete(materials);return null;}
   if(same&&previous.materials[i]!==material)same=false;
   if(!same){if(!refs)refs=previous?previous.materials.slice(0,i):[];refs.push(material);}
  }
  const current=same?previous:{materials:refs??[],ids};memo.set(materials,current);arrays.set(materials,{materials:current.materials,ids:current.ids,revision:scan.materialArrayRevision||0});return ids;
 }
 quickObjectKey(object,configuration,scan){
  const geometry=object.geometry,layouts=scan.quickGeometryLayouts??=new WeakMap();let layout=geometry?layouts.get(geometry):undefined;
  // Pooled extracted-model geometry is finalized before a rig uses it. Keep
  // its attribute layout across frames; transient geometry still receives a
  // fresh layout scan every frame so new effect attributes invalidate it.
  const immutable=geometry?.userData?.nativeImmutableLayout===true;
  if(layout===undefined&&immutable)layout=this.immutableGeometryLayouts?.get(geometry);
  if(layout===undefined){layout=geometry?this.geometryLayout(geometry):JSON.stringify([geometry?.type,attributesKey(geometry?.attributes),Object.keys(geometry?.morphAttributes||{}).sort().map(name=>[name,geometry.morphAttributes[name].length,attributesKey(geometry.morphAttributes[name][0]?{attribute:geometry.morphAttributes[name][0]}:{})]),geometry?.morphTargetsRelative===true]);if(immutable)(this.immutableGeometryLayouts??=new WeakMap()).set(geometry,layout);}
  if(geometry)layouts.set(geometry,layout);
  // Compare the complete live variant before allocating/serializing a new key.
  // Camera transforms and uniforms are absent by design; shader-affecting
  // material, layout, layer, scene, and object features are still checked.
  const enabled=scan.readinessSignatures??=globalThis.window?.HaloPrototype?.readinessSignatures!==false;
  const cache=enabled?(this.quickSignatures??=new WeakMap()):null,previous=cache?.get(object);
  const materials=object.material,array=Array.isArray(materials),count=array?materials.length:materials?1:0;
  const compact=array?compactMaterialSource(materials):null;
  const flags=Number(object.isSkinnedMesh===true)|(Number(object.isInstancedMesh===true)<<1)|(Number(!!object.instanceColor)<<2)|(Number(!!object.morphTexture)<<3)|(Number(object.isBatchedMesh===true)<<4)|(Number(!!(object._colorsTexture||object.colorTexture))<<5)|(Number(object.isSprite===true)<<6)|(Number(object.isPoints===true)<<7)|(Number(object.isLine===true)<<8);
  const layers=object.layers?.mask;
  // A shared array needs one ID comparison per mesh after its first complete
  // evaluation, rather than another Map lookup for every material slot.
  // Compact mesh palettes usually have only one to four slots. Building an
  // array certificate costs more than those direct comparisons, particularly
  // for the live forwarding accessors used by ModelGeometryPool. Reserve the
  // shared-array machinery for larger palettes; both paths validate every key.
  const cacheArray=array&&!compact&&count>8;
  const arrayIds=cacheArray?this.materialArrayKeys(materials,scan):null;
  let same=!!previous&&previous.configuration===configuration&&previous.layout===layout&&previous.flags===flags&&previous.layers===layers&&previous.materials.length===count;
  if(arrayIds){if(previous?.materials!==arrayIds)same=false;}
  else for(let i=0;i<count;i++){const material=compact?compact.materials[compact.slots[i]]:array?materials[i]:materials;if((scan.get(material)??this.materialKey(material,scan))!==previous?.materials[i])same=false;}
  if(same){if(cacheArray&&!arrayIds)this.materialArrayKeys(materials,scan,previous.materials);return previous.key;}
  const ids=arrayIds??Array.from({length:count},(_,i)=>this.materialKey(compact?compact.materials[compact.slots[i]]:array?materials[i]:materials,scan));
  if(cacheArray&&!arrayIds)this.materialArrayKeys(materials,scan,ids);
  // configuration is already a canonical JSON array. Concatenating the next
  // canonical array avoids escaping the same scene key once per visible mesh.
  const key=configuration+JSON.stringify([ids,object.isSkinnedMesh===true,object.isInstancedMesh===true,!!object.instanceColor,!!object.morphTexture,object.isBatchedMesh===true,!!(object._colorsTexture||object.colorTexture),object.isSprite===true,object.isPoints===true,object.isLine===true,layers,layout]);
  cache?.set(object,{configuration,layout,flags,layers,materials:ids,key});return key;
 }
 objects(scene,camera,allMaterials=false,visitVisibleMaterial=null,visibleObjects=null){
  const objects=[],visit=object=>{
   const material=object.material;if(!material)return;
   // Bind the same draw-group materials as NativeObjectLighting.prepare().
   // Extracted models retain unused material slots; binding those only when a
   // hidden source becomes visible would change its already-prepared shader key.
   // A used slot is still visited even when its material is currently hidden.
   if(visitVisibleMaterial){
    if(Array.isArray(material)){
     const used=new Set();for(const group of object.geometry?.groups||[]){const entry=material[group.materialIndex];if(entry&&!used.has(entry)){used.add(entry);visitVisibleMaterial(entry);}}
    }else visitVisibleMaterial(material);
   }
   let shown=allMaterials;
   if(!shown){if(Array.isArray(material)){const compact=compactMaterialSource(material);for(let i=0;i<material.length;i++){if((compact?compact.materials[compact.slots[i]]:material[i]).visible!==false){shown=true;break;}}}else shown=material.visible!==false;}
   if(shown&&(!object.layers||object.layers.test(camera.layers)))objects.push(object);
  };
  if(!allMaterials&&visibleObjects)for(const object of visibleObjects)visit(object);
  else (allMaterials?scene.traverse.bind(scene):scene.traverseVisible.bind(scene))(visit);return objects;
 }
 preparationObjects(scene,camera,allMaterials,selectedObjects){
  if(selectedObjects===undefined)return this.objects(scene,camera,allMaterials);
  // v9: hidden source holders may be prepared selectively, but they still use
  // the live scene's lighting, camera and MRT configuration. Keep them attached
  // (and their materials retained) until their owning source is unloaded.
  if(!Array.isArray(selectedObjects))throw TypeError('Selected world preparation objects must be an array');
  const objects=[];
  for(const object of new Set(selectedObjects)){
   let owner=object;while(owner&&owner!==scene)owner=owner.parent;
   if(owner!==scene||!object.material||!(object.isMesh||object.isSprite||object.isPoints||object.isLine))throw Error('Selected world preparation object is not a retained renderable in this scene');
   if((allMaterials||[].concat(object.material).some(m=>m.visible!==false))&&(!object.layers||object.layers.test(camera.layers)))objects.push(object);
  }
  return objects;
 }
 // The retained-renderable rule of preparationObjects alone (same error), with no lists built:
 // preparation re-checks it at every yield.
 checkSelectedObjects(scene,selectedObjects){
  for(let i=0;i<selectedObjects.length;i++){
   const object=selectedObjects[i];let owner=object;while(owner&&owner!==scene)owner=owner.parent;
   if(owner!==scene||!object.material||!(object.isMesh||object.isSprite||object.isPoints||object.isLine))throw Error('Selected world preparation object is not a retained renderable in this scene');
  }
 }
 updateSceneBuffers(buffers=this.getBuffers?.()){
  if(!buffers)return;
  if(!buffers.ldr?.framebuffer||buffers.ldr.width!==buffers.hdr?.width||buffers.ldr.height!==buffers.hdr?.height)throw Error('Matching native scene framebuffer dimensions required');
  // Postprocess owns these attachments and can replace them while a pending
  // native warm draw yields. Refresh the existing MRT alias before Three binds
  // it for program inspection/preparation, not only on the next full draw.
  this.target.width=buffers.ldr.width;this.target.height=buffers.ldr.height;this.target.viewport.set(0,0,this.target.width,this.target.height);this.target.scissor.copy(this.target.viewport);this.renderer.setRenderTargetFramebuffer(this.target,buffers.ldr.framebuffer);
 }
 inspectPrograms(objects,scene,camera){
  const r=this.renderer;if(!r.inspectPreparationPrograms)return null;
  const previous=r.getRenderTarget(),viewport=r.getViewport(new T.Vector4()),scissor=r.getScissor(new T.Vector4()),scissorTest=r.getScissorTest();
  try{this.updateSceneBuffers();r.setRenderTarget(this.target);return r.inspectPreparationPrograms({traverse(visitor){objects.forEach(visitor);},traverseVisible(){}},camera,scene);}
  finally{r.setRenderTarget(previous);r.setViewport(viewport);r.setScissor(scissor);r.setScissorTest(scissorTest);}
 }
 readyObjects(objects,scene,camera,configuration,scan){
  if(!this.renderer.inspectPreparationPrograms)return new Set(objects.filter(object=>this.preparedObjects.get(object)?.has(this.objectKey(object,configuration,scan))));
  // Reuse exact reflected handles for an unchanged object/variant. Rebuilding
  // Three's program parameters for every mesh on every frame costs more than
  // the draw itself. Source revisions, geometry features, lighting and target
  // configuration are all part of objectKey; retired handles never certify it.
  this.preparedVariants??=new WeakMap();
  const ready=new Set(),unchecked=[];
  for(const object of objects){
   const key=this.objectKey(object,configuration,scan),cached=this.preparedVariants.get(object)?.get(key);
   if(cached?.length&&cached.every(({program,handle})=>handle&&program.program===handle&&this.readyPrograms.get(program)===handle)){ready.add(object);if(this.readinessHandleScan)for(const p of cached)this.readinessHandleScan.set(p.program,p.handle);}
   else unchecked.push(object);
  }
  // Rebuilt replay overlays can share existing materials/programs. Their new
  // object identity must not cause an endless hold, but a feature signature
  // alone cannot certify them. Ask Three for the exact currently required MRT
  // handles, and accept only live handles reflected after completion plus a
  // prepared genuine source revision. Inspection never acquires a program.
  const eligible=unchecked.filter(object=>[].concat(object.material||[]).every(material=>{const keys=this.readyMaterialKeys.get(material);return keys?keys.has(this.materialKey(material,scan)):this.materials.has(material);}));
  if(!eligible.length)return ready;
  const actual=this.inspectPrograms(eligible,scene,camera);
  for(const object of eligible){const programs=actual.get(object);if(programs?.length&&programs.every(({program})=>program?.program&&this.readyPrograms.get(program)===program.program)){
   ready.add(object);if(this.readinessHandleScan)for(const {program}of programs)this.readinessHandleScan.set(program,program.program);let variants=this.preparedVariants.get(object);if(!variants)this.preparedVariants.set(object,variants=new Map());if(variants.size>=16)variants.delete(variants.keys().next().value);
   for(const material of [].concat(object.material||[]))if(!this.readyMaterialKeys.has(material))this.readyMaterialKeys.set(material,new Set([this.materialKey(material,scan)]));
   variants.set(this.objectKey(object,configuration,scan),programs.map(({program})=>({program,handle:program.program})));
  }}
  return ready;
 }
 // Steady playback: the exact scan below certifies every drawable it finds ready. On later
 // frames a visible drawable whose certificate still matches (same material objects, source
 // revisions, visibility, hooks, clipping, geometry object, layers, live program handles, under
 // the same scene/renderer configuration) needs no rescan, so effect sprites that come and go
 // from their pools do not force one. Measured 11-10 on Cyberdyne: the exact scan cost ~1.9 ms
 // on every frame and returned "ready" on all 1,773 of them.
 // What a certificate cannot see (an in-place edit of defines/extensions, a custom program key
 // that changes its answer, a new attribute on an existing geometry) is caught by the exact
 // scan, which still runs at least every steadyReadinessFrames frames, for any drawable without
 // a matching certificate, and whenever a material is registered or disposed.
 // HaloPrototype.readinessEveryFrame=true restores the exact scan on every frame.
 steadyMaterial(material,out,at){
  if(!material){out[at]=null;out[at+1]=out[at+2]=out[at+3]=out[at+4]=out[at+5]=out[at+6]=undefined;return;}
  out[at]=material;out[at+1]=material.version-(this.renderer.properties.get(material).sideSelectionVersionChanges||0);out[at+2]=material.visible;out[at+3]=material.onBeforeCompile;out[at+4]=material.customProgramCacheKey;out[at+5]=material.defines;out[at+6]=material.clippingPlanes?.length??0;
 }
 steadyMaterialMatches(material,saved,at){
  if(!material)return saved[at]===null;
  return saved[at]===material&&saved[at+1]===material.version-(this.renderer.properties.get(material).sideSelectionVersionChanges||0)&&saved[at+2]===material.visible&&saved[at+3]===material.onBeforeCompile&&saved[at+4]===material.customProgramCacheKey&&saved[at+5]===material.defines&&saved[at+6]===(material.clippingPlanes?.length??0);
 }
 steadyCertify(scene,camera,configuration,objects){
  const certificates=this.steadyCertificates??=new WeakMap();
  // One string object per configuration so certificates compare it by reference.
  if(this.steadyConfiguration!==configuration)this.steadyConfiguration=configuration;
  const text=this.steadyConfiguration;
  // Programs by exact object key, for drawables created later with the same key (steadyReady).
  const byKey=this.steadyKeyPrograms??=new Map();if(byKey.size>4096)byKey.clear();
  for(let i=0;i<objects.length;i++){
   const object=objects[i],cached=this.fastReadyVariants?.get(object),programs=cached?.programs;if(!programs?.length){certificates.delete(object);continue;}
   if(cached.key)byKey.set(cached.key,programs);
   this.steadyCertifyObject(certificates,object,text,programs);
  }
  this.steadyReadiness={scene,camera,age:0};
 }
 steadyCertifyObject(certificates,object,text,programs){
  const material=object.material,array=Array.isArray(material),count=array?material.length:1,materials=new Array(count*7);
  for(let j=0;j<count;j++)this.steadyMaterial(array?material[j]:material,materials,j*7);
  const certificate={configuration:text,material,count,geometry:object.geometry,mask:object.layers?.mask,instanceColor:object.instanceColor??null,morphTexture:object.morphTexture??null,materials,programs,release:this.releaseRevision||0};
  certificates.set(object,certificate);return certificate;
 }
 // Partial steady readiness (11-28, measured on Sandtrap): 15 of 22 exact scans per 8 s of first
 // person were a brand-new effect mesh (impact / footstep debris) with a key no certificate held,
 // and 25 of 34 in the grid were the snapshot's revision moved by a new effect material's
 // registration; every one of those scans resolved all of its pending drawables. Each exact scan
 // re-keys every visible drawable (~535 FP, ~590 grid). Now:
 // - a drawable with an unknown key is resolved on its own (steadyResolve) by the exact scan's
 //   own steps for it (bind its used materials, register them, key it, inspect its programs);
 //   the frame is ready only when every such drawable is, else the exact scan runs as before;
 // - registering a material does not void certificates: a certified drawable's materials were
 //   registered when it was certified and a material leaves the registry only on release, so a
 //   later registration is always of another material. A release voids exactly the certificates
 //   made before it that use the released material (releasedAt vs certificate.release).
 // HaloPrototype.steadyPartialReadiness=false restores the full exact scan for both cases.
 releasedSince(c){
  const at=this.releasedAt;if(!at)return false;const material=c.material;
  if(Array.isArray(material)){for(let j=0;j<material.length;j++)if((at.get(material[j])??-1)>c.release)return true;return false;}
  return (at.get(material)??-1)>c.release;
 }
 steadyResolve(objects,scene,camera,configuration,scan,visitVisibleMaterial){
  this.steadyResolves=(this.steadyResolves||0)+1;
  // objects(): the used draw-group materials are bound before any key is read.
  if(visitVisibleMaterial)for(const object of objects){const material=object.material;
   if(Array.isArray(material)){const used=new Set();for(const group of object.geometry?.groups||[]){const entry=material[group.materialIndex];if(entry&&!used.has(entry)){used.add(entry);visitVisibleMaterial(entry);}}}
   else visitVisibleMaterial(material);
  }
  for(const object of objects){const material=object.material;if(!material)continue;if(Array.isArray(material)){const compact=compactMaterialSource(material);for(let i=0;i<material.length;i++)try{this.register(compact?compact.materials[compact.slots[i]]:material[i]);}catch{/* Unsupported contracts retain their draw status. */}}else try{this.register(material);}catch{/* Unsupported contracts retain their draw status. */}}
  scan.ownedMaterialArrayScan=true;
  this.fastReadyVariants??=new WeakMap();const pending=[],keys=new Map();
  for(const object of objects){
   const key=this.quickObjectKey(object,configuration,scan),cached=this.fastReadyVariants.get(object);
   const programs=cached?.programs;let ready=cached?.key===key&&programs?.length>0;
   if(ready)for(let i=0;i<programs.length;i++){const p=programs[i];if(!p.handle||p.program.program!==p.handle||this.readyPrograms.get(p.program)!==p.handle){ready=false;break;}}
   if(!ready){pending.push(object);keys.set(object,key);}
  }
  const newlyReady=pending.length?this.readyObjects(pending,scene,camera,configuration,scan):new Set();
  if(newlyReady.size!==pending.length)return false;
  for(const object of newlyReady){
   const key=this.objectKey(object,configuration,scan),programs=this.preparedVariants?.get(object)?.get(key);
   if(programs?.length)this.fastReadyVariants.set(object,{key:keys.get(object),programs});
  }
  const byKey=this.steadyKeyPrograms??=new Map();
  for(const object of objects){const cached=this.fastReadyVariants.get(object),programs=cached?.programs;if(!programs?.length)return false;if(cached.key)byKey.set(cached.key,programs);this.steadyCertifyObject(this.steadyCertificates,object,configuration,programs);}
  return true;
 }
 steadyReady(scene,camera,visitVisibleMaterial=null){
  const steady=this.steadyReadiness,flags=globalThis.window?.HaloPrototype;
  if(!steady||flags?.readinessEveryFrame===true||flags?.sceneMaterialTimings===true||steady.scene!==scene||steady.camera!==camera||steady.age>=(flags?.steadyReadinessFrames??this.steadyReadinessFrames??(this.nativeOnly?120:30)))return false;
  const partial=flags?.steadyPartialReadiness!==false;let fresh=null;
  if(!this.snapshotReady(scene,camera,partial))return false;
  const scan=new Map(),text=this.steadyConfiguration;
  if(this.configurationKey(scene,camera,scan)!==text)return false;
  const objects=scan.visibleObjects,certificates=this.steadyCertificates,layers=camera.layers;
  for(let i=0;i<objects.length;i++){
   const object=objects[i],material=object.material,array=Array.isArray(material);
   // Same selection as objects(): a drawable with no visible material, or outside the camera's layers, is not submitted.
   let shown=false;if(array){for(let j=0;j<material.length;j++)if(material[j]&&material[j].visible!==false){shown=true;break;}}else shown=material.visible!==false;
   if(!shown||object.layers&&!object.layers.test(layers))continue;
   let c=certificates.get(object);
   // A drawable shown without a certificate (a pooled effect sprite back from its pool, 11-17:
   // ~230 of 1,055 checks on Cyberdyne) is certified on its own when the exact key the last scan
   // stored for it still matches under this configuration; its program handles are verified
   // below like every other certificate. A drawable the exact scan has never keyed still sends
   // the frame to the exact scan.
   if(!c){
    const cached=this.fastReadyVariants?.get(object),key=this.quickObjectKey(object,text,scan);
    // A brand-new drawable (effect sprites are created per emission: 430 of 1,083 checks on
    // Cyberdyne 11-17) whose key equals a certified drawable's key selects the same programs:
    // the key holds the material identities, so those materials are already registered and
    // bound, plus the layout, layers, scene and object features the variant depends on.
    let programs=cached?.key===key?cached.programs:this.steadyKeyPrograms?.get(key);
    if(!programs?.length){if(!partial)return false;(fresh??=[]).push(object);continue;}
    if(!cached||cached.key!==key)(this.fastReadyVariants??=new WeakMap()).set(object,{key,programs});
    c=this.steadyCertifyObject(certificates,object,text,programs);
   }
   if(c.configuration!==text||c.material!==material||c.mask!==object.layers?.mask||c.instanceColor!==(object.instanceColor??null)||c.morphTexture!==(object.morphTexture??null))return false;
   if(c.release!==(this.releaseRevision||0)&&this.releasedSince(c))return false;
   // A replaced geometry object (replay-overlays rebuilds its tracer mesh every frame: 261 of
   // 1,055 checks) selects the same variant as long as its attribute layout is the one the exact
   // scan keyed; geometryLayout is the scan's own memoised layout.
   if(c.geometry!==object.geometry){const geometry=object.geometry;if(!geometry||!c.geometry||this.geometryLayout(geometry)!==this.geometryLayout(c.geometry))return false;c.geometry=geometry;}
   if(array){if(c.count!==material.length)return false;for(let j=0;j<material.length;j++)if(!this.steadyMaterialMatches(material[j],c.materials,j*7))return false;}
   else if(c.count!==1||!this.steadyMaterialMatches(material,c.materials,0))return false;
   const programs=c.programs;for(let j=0;j<programs.length;j++){const p=programs[j];if(!p.handle||p.program.program!==p.handle||this.readyPrograms.get(p.program)!==p.handle)return false;}
  }
  if(fresh&&!this.steadyResolve(fresh,scene,camera,text,scan,visitVisibleMaterial))return false;
  steady.age++;this.steadyReadinessHits=(this.steadyReadinessHits||0)+1;return true;
 }
 isPrepared(scene,camera,visitVisibleMaterial=null){
  this.checkContext();this.readinessChecks=(this.readinessChecks||0)+1;
  if(this.steadyReady(scene,camera,visitVisibleMaterial))return true;
  this.steadyReadiness=null;
  this.readinessHandleScan=new Map();const scan=new Map(),configuration=this.configurationKey(scene,camera,scan);
   const objects=this.objects(scene,camera,false,visitVisibleMaterial,scan.visibleObjects);
  // Install the actual source output hook before inspecting a new material's
  // key, just as prepareVariants does. This submits no shader compilation.
  for(const object of objects){const material=object.material;if(!material)continue;if(Array.isArray(material)){const compact=compactMaterialSource(material);for(let i=0;i<material.length;i++)try{this.register(compact?compact.materials[compact.slots[i]]:material[i]);}catch{/* Unsupported contracts retain their draw status. */}}else try{this.register(material);}catch{/* Unsupported contracts retain their draw status. */}}
  scan.ownedMaterialArrayScan=true;
  // Most replay frames reuse the same shader variants even when transient
  // effects change the visible object list. Validate each object's complete
  // shader-affecting shape and the exact reflected GL handles, then inspect
  // only objects whose signature changed or whose handles were retired.
  this.fastReadyVariants??=new WeakMap();const pending=[],keys=new Map();let readyCount=0;
  for(const object of objects){
   const key=this.quickObjectKey(object,configuration,scan),cached=this.fastReadyVariants.get(object);
   const programs=cached?.programs;let ready=cached?.key===key&&programs?.length>0;
   if(ready)for(let i=0;i<programs.length;i++){const p=programs[i];if(!p.handle||p.program.program!==p.handle||this.readyPrograms.get(p.program)!==p.handle){ready=false;break;}}
   if(ready){
    readyCount++;for(let i=0;i<programs.length;i++){const p=programs[i];this.readinessHandleScan.set(p.program,p.handle);}
   }else{pending.push(object);keys.set(object,key);}
  }
  const newlyReady=pending.length?this.readyObjects(pending,scene,camera,configuration,scan):new Set();
  if(globalThis.window?.HaloPrototype?.sceneMaterialTimings===true){
   const unresolved=pending.filter(object=>!newlyReady.has(object));
   this.lastReadinessMisses={count:unresolved.length,pendingCount:pending.length,objects:unresolved.slice(0,16).map(object=>{
    const names=[];for(let node=object;node&&names.length<5;node=node.parent)if(node.name)names.unshift(node.name);
    const materials=Array.isArray(object.material)?object.material:object.material?[object.material]:[];
    return {name:object.name||null,path:names.join('/'),type:object.type,geometry:object.geometry?.type??null,skinned:object.isSkinnedMesh===true,instanced:object.isInstancedMesh===true,signature:keys.get(object)?.slice(-512)??null,materials:materials.slice(0,16).map(material=>({id:material.id,name:material.name||null,type:material.type,version:material.version,source:material.userData?.nativeMaterial??null,side:material.side,transparent:material.transparent,blending:material.blending,alphaTest:material.alphaTest,clipping:material.clippingPlanes?.length??0,...readinessMaterialSource(material,this)}))};
   })};
  }
  for(const object of newlyReady){
   const key=this.objectKey(object,configuration,scan),programs=this.preparedVariants?.get(object)?.get(key);
   if(programs?.length)this.fastReadyVariants.set(object,{key:keys.get(object),programs});
  }
  const ready=readyCount+newlyReady.size===objects.length;
  this.readinessSnapshot={scene,camera,ready,revision:this.readinessRevision||0,handles:this.readinessHandleScan,width:this.contextCanvas.width,height:this.contextCanvas.height};this.readinessHandleScan=null;
  // Per size (11-20): tiles at cell size and the full-size presentation alternate; each size keeps its snapshot.
  (this.readinessSnapshots??=new Map()).set(this.contextCanvas.width+'x'+this.contextCanvas.height,this.readinessSnapshot);
  // Taken after the scan: its binding and registration hooks may have bumped source revisions.
  if(ready)this.steadyCertify(scene,camera,configuration,objects);
  return ready;
 }
 // anyRevision: steadyReady's partial mode, where certificates carry the release check themselves.
 snapshotReady(scene,camera,anyRevision=false){
  this.checkContext();this.snapshotReads=(this.snapshotReads||0)+1;const s=this.readinessSnapshots?.get(this.contextCanvas.width+'x'+this.contextCanvas.height)??this.readinessSnapshot;
  if(!s?.ready||s.scene!==scene||s.camera!==camera||(!anyRevision&&s.revision!==(this.readinessRevision||0))||s.width!==this.contextCanvas.width||s.height!==this.contextCanvas.height)return false;
  for(const [program,handle]of s.handles)if(!handle||program.program!==handle||this.readyPrograms.get(program)!==handle)return false;
  return true;
 }
 prepare(scene,camera,options={}){
  // Current-target and explicitly requested film preparation can overlap.
  // Serialize GL submissions while keeping their own readiness requests alive.
  const run=async()=>{for(let attempt=0;;attempt++){try{return await this.prepareVariants(scene,camera,options);}catch(error){if(!window.HaloPrototype?.pipelineReadiness||error.code!=='WORLD_PREPARATION_RETIRED'||attempt>=2)throw error;this.checkContext();this.preparationRetries=(this.preparationRetries||0)+1;this.readinessSnapshot=null;await waitForPreparationTask();}}};
  const queued=(this.preparationQueue||Promise.resolve()).catch(()=>{}).then(run);this.preparationQueue=queued;
  queued.finally(()=>{if(this.preparationQueue===queued)this.preparationQueue=null;}).catch(()=>{});return queued;
 }
 async prepareVariants(scene,camera,{allMaterials=false,onProgress,selectedObjects,expectedGeneration=null,currentGeneration=null}={}){
  this.readinessSnapshot=null;this.readinessSnapshots?.clear();this.checkContext();
  gpuLog('info',`prepareVariants expectedGen=${expectedGeneration}`);
  if(this.disposed)throw Error('World shader preparation cancelled');
  // Capture the ORIGINAL generation from the caller (prepareInitial) to detect
  // whether sync() was called during an in-flight async gap. The internal
  // preparationGeneration check below only detects cancellation within the same
  // prepareVariants() call; it cannot detect parent lifecycle changes.
   const capturedGeneration=expectedGeneration??null;
   const generation=this.preparationGeneration=(this.preparationGeneration||0)+1,r=this.renderer,configuration=this.configurationKey(scene,camera),scan=new Map();
   const candidates=this.preparationObjects(scene,camera,allMaterials,selectedObjects),objects=[];
   if(allMaterials){this.retainedWarmObjects??=new WeakSet();for(const object of candidates)this.retainedWarmObjects.add(object);}
   // Object lighting finishes its asynchronous bindings before this call. Install
   // the output hook before computing the final material/program signature.
   for(const object of candidates)for(const material of [].concat(object.material||[]))try{this.register(material);}catch{/* Unsupported contracts retain their draw status. */}
   const ready=this.readyObjects(candidates,scene,camera,configuration,scan);for(const object of candidates)if(!ready.has(object))objects.push(object);
   const check=()=>{this.checkContext();if(capturedGeneration!==null&&currentGeneration&&capturedGeneration!==currentGeneration()){gpuLog('error',`Generation mismatch: expected ${capturedGeneration}, got ${currentGeneration()}`);throw Error('World shader preparation cancelled');}if(generation!==this.preparationGeneration)throw Error('World shader preparation cancelled');if(selectedObjects!==undefined)this.checkSelectedObjects(scene,selectedObjects);};
   const batchCount=Math.ceil(objects.length/32),batchTimings=[];
   const publish=details=>onProgress?.({totalObjects:objects.length,batchCount,completedBatches:batchTimings.length,batchTimings,progressAt:performance.now(),...details});
   // A first-use hitch is actionable only if its newly required objects can be
   // identified. Keep this optional trace bounded; material names and source
   // tags distinguish lazy weapons/effects from retained hidden prototypes.
   const pendingObjects=window.HaloPrototype?.sceneMaterialTimings===true?objects.slice(0,24).map(object=>({
    type:object.type,name:object.name||null,parent:object.parent?.name||null,path:readinessOwnerPath(object),
    retainedWarm:this.retainedWarmObjects?.has(object)??false,
    subject:object.userData?.lightingSubject?.tag??object.parent?.userData?.lightingSubject?.tag??null,
    materials:[].concat(object.material||[]).slice(0,8).map(material=>({type:material.type,name:material.name||null,source:material.userData?.nativeMaterial??null,...readinessMaterialSource(material,this)}))
   })):undefined;
   publish({phase:'starting',...(pendingObjects?{pendingObjects}:{} )});
   for(let start=0;start<objects.length;start+=32){
    check();const previous=r.getRenderTarget(),viewport=r.getViewport(new T.Vector4()),scissor=r.getScissor(new T.Vector4()),scissorTest=r.getScissorTest(),programs=new Set(),programOwners=new Map(),batch=objects.slice(start,start+32),submittedKeys=new Map();
    const batchIndex=Math.floor(start/32),batchStartedAt=performance.now();publish({phase:'submitting',batchIndex,batchStartedAt,objectIndex:start});
    try{
     this.updateSceneBuffers();r.setRenderTarget(this.target);
     // Three compile() submits/links only; its uniform reflection and error
     // status checks belong to first use. A shallow collection avoids compiling
     // hidden descendants, and capturing every actual program handles shared
     // materials whose skin/instance variants differ between these objects.
     const collection={traverse(visitor){for(const object of batch){visitor(object);for(const material of [].concat(object.material||[]))for(const program of r.properties.get(material).programs?.values()||[]){programs.add(program);let owners=programOwners.get(program);if(!owners)programOwners.set(program,owners=new Set());owners.add(material);}}},traverseVisible(){}};
     r.compile(collection,camera,scene);
     const submittedScan=new Map();for(const object of batch)submittedKeys.set(object,this.objectKey(object,configuration,submittedScan));
    }finally{r.setRenderTarget(previous);r.setViewport(viewport);r.setScissor(scissor);r.setScissorTest(scissorTest);}
    publish({phase:'waiting',batchIndex,batchStartedAt,objectIndex:Math.min(start+32,objects.length)-1,submitMs:performance.now()-batchStartedAt});
    const gl=this.context,parallel=gl.getExtension('KHR_parallel_shader_compile');
    this.preparationStatus={nonblocking:!!parallel,unsupported:parallel?null:'KHR_parallel_shader_compile unavailable; world shader validation may block'};
    const pendingPrograms=[...programs].filter(program=>!program.program||this.readyPrograms.get(program)!==program.program);
    // A new object can acquire already-reflected cached programs. There is no
    // GPU compilation to wait for in that case; do not add two task/frame gaps.
    if(pendingPrograms.length)await waitForPreparationTask();check();
    if(parallel)for(;;){check();let complete=true;for(const program of pendingPrograms){if(!program.program){const error=Error('World shader resource retired during preparation');error.code='WORLD_PREPARATION_RETIRED';throw error;}if(!gl.getProgramParameter(program.program,parallel.COMPLETION_STATUS_KHR))complete=false;}if(complete)break;await waitForPreparationTask();}
    check();
    // Reflect only completed programs, so the real render has no first-use
    // link-status query. This also validates both sides of transparent materials.
    // A program that cannot link (for example one over the device's texture-unit
    // limit) must not take the whole world down. Its materials give up their
    // lowest-impact optional texture feature and recompile on the next preparation,
    // or are hidden when they have nothing left to drop; the rest keeps preparing.
    for(const program of pendingPrograms){check();program.getUniforms();program.getAttributes();if(program.diagnostics?.runnable===false){const actions=[...(programOwners.get(program)||[])].map(material=>{const dropped=material.userData?.trimNativeSamplers?.();if(!dropped)material.visible=false;return {material:material.name||material.type,action:dropped?'dropped '+dropped:'hidden'};});const failure={program:program.name,log:program.diagnostics.programLog||'',actions};(this.programFailures??=[]).push(failure);if(this.programFailures.length>64)this.programFailures.shift();gpuLog('warn','World program failed to link ('+failure.log.trim()+'): '+actions.map(a=>a.material+' '+a.action).join(', '));continue;}this.readyPrograms.set(program,program.program);}
    const completedConfiguration=this.configurationKey(scene,camera),completedScan=new Map();
    if(completedConfiguration===configuration)for(const object of batch){const key=this.objectKey(object,configuration,completedScan);if(key!==submittedKeys.get(object))continue;let ready=this.preparedObjects.get(object);if(!ready)this.preparedObjects.set(object,ready=new Set());if(ready.size>=16)ready.delete(ready.values().next().value);ready.add(key);for(const material of [].concat(object.material||[])){let keys=this.readyMaterialKeys.get(material);if(!keys)this.readyMaterialKeys.set(material,keys=new Set());if(keys.size>=16)keys.delete(keys.values().next().value);keys.add(this.materialKey(material,completedScan));}}
    batchTimings.push({batchIndex,objects:Math.min(32,objects.length-start),elapsedMs:performance.now()-batchStartedAt});
    publish({phase:'yielding',batchIndex,batchStartedAt,objectIndex:Math.min(start+32,objects.length)-1});
   // Yield after restoring all bindings; preparation never publishes a partial
   // render or advances replay/camera state.
    if(pendingPrograms.length)await waitForPreparationTask();
    check();
   }
   publish({phase:'complete',batchIndex:batchCount-1,objectIndex:objects.length-1});
   gpuLog('success',`prepareVariants complete: ${objects.length} objects, ${batchTimings.length} batches`);
 }
 // viewHiddenRoots: world roots this view alone hides (its own third-person body in first person); sharedLighting:
 // the view keeps the presented tick's object lighting (a multi-view tile); replayTick: record this tick's opaque
 // draws for other views (the grid is up) unless HaloPrototype.objectPassReplay says always (true) or never (false).
 // tileCache (11-20): {record, tickKey, ownerRoots} on the presented draw while tiles are pending (its builds are
 // cached per phase, unculled so every tile's view is covered); {unculled} on the presented draw of native tile views (built
 // unculled for the host's tile views, nothing cached); {reuse, tickKey, hiddenOwners, ownerRoots} on a tile
 // of that tick (the cached groups are submitted with the tile's camera; only what the cache lacks is built).
 draw(scene,camera,{buffers,profile,patchyFog=null,motionBlurStatic=null,deferForeground=null,nativeOnly=false},{camoPass,particleBatches=true,drawPhaseTimings=null,foregroundPass=null,viewHiddenRoots=null,sharedLighting=false,replayTick=false,tickKey=null,tileCache=null}={}){
  if(this.disposed)throw Error('Disposed world pass cannot render');
  this.currentTileCache=tileCache;
  // Native-only mode (local-scene.js drawNative): builds feed the capture, three's lists are emptied, nothing draws.
  this.nativeOnly=nativeOnly===true;
  // Native-only: the bindless pass packs its rows for the capture and uploads no table (HaloPrototype.nativeOnlyTableUploads=true keeps the uploads).
  if(this.bindless)this.bindless.captureOnly=this.nativeOnly&&globalThis.window?.HaloPrototype?.nativeOnlyTableUploads!==true;
  this.replayWanted=replayTick===true;
  if(!buffers?.ldr?.framebuffer||buffers.ldr.width!==buffers.hdr?.width||buffers.ldr.height!==buffers.hdr?.height||![profile?.exposure,profile?.alternateExposure,profile?.bloom?.hdrScale].every(Number.isFinite)||profile.bloom.hdrScale<=0)throw Error('Resolved scene buffers and exposure required');
  if(scene.background||scene.overrideMaterial)throw Error('Scene pass requires explicit background/override ownership');
  drawPhaseTimings?.beginWorldPass();
  const active=new Set(),unsupported=[];let traversedObjects=0;
  // v8: identical frame exposure writes need only one successful material assignment.
  // P-19: same per-material work without allocating [].concat(...) per visible object.
  const bind=material=>{if(material.visible===false||active.has(material))return;
   try{this.register(material);setSceneRadiance(material,profile);active.add(material);}catch(error){unsupported.push([material,material.visible]);material.visible=false;}
  };
  const visit=object=>{if(drawPhaseTimings)traversedObjects++;const material=object.material;if(!material)return;if(Array.isArray(material))for(let i=0;i<material.length;i++)bind(material[i]);else bind(material);};
  // A view that shares the presented tick's lighting draws the presented world's materials plus its own
  // first-person rig: the presented draw's material set is rebound without walking the scene again.
  const cachedBindings=this.lastBindings;
  if(sharedLighting&&cachedBindings&&cachedBindings.scene===scene){
   for(const material of cachedBindings.materials)bind(material);
   if(foregroundPass?.enabled)for(const root of foregroundPass.roots)root.traverseVisible(visit);
  }else{scene.traverseVisible(visit);this.lastBindings={scene,materials:Array.from(active)};}
  this.unsupported=unsupported.map(([m])=>'No source radiance contract: '+m.type);
  drawPhaseTimings?.worldPassMark('world-material-bindings',{traversedObjects,activeMaterials:active.size,unsupportedMaterials:unsupported.length});
  const r=this.renderer,previous=r.getRenderTarget(),clear=r.autoClear;
  try{r.resetState();this.updateSceneBuffers(buffers);r.setRenderTarget(this.target);r.autoClear=false;
   drawPhaseTimings?.worldPassMark('world-target-setup');
   // Motion blur static alpha (LocalScene motionBlurStatic) follows the world OPAQUE submission
   // only: mode 11 (alpha = src*0) is forced around the static lighting passes (halo3.dll
   // 180284B0F..180284B61, 180284DC4..180284E02), before FP opaque (mode 12, 1802837C0..
   // 18028381C) and before world transparents (180283B84), whose alpha follows their own blend
   // mode (separate-alpha mode 0: alpha factors = colour factors, 180277EEC/180277D38).
   // Once per frame: a camo redraw must not erase FP inhibit alpha written after the first clear.
   // Three's colour-mask cache is forced to its all-true value first so the raw restore matches it.
   let staticCleared=false;
   // Stage 4 item 3: the world camera's submission replays the tick's recorded opaque draws (object-pass-replay.js);
   // first-person cameras and any view the record cannot serve take the three route.
   const replay=this.objectReplay(),replayDraw=this.replayDrawSequence=(this.replayDrawSequence||0)+1;
   const submitWorld=(passCamera,phase)=>{if(replay&&passCamera===camera&&(phase===undefined||phase==='world'||phase==='world-opaque'||phase==='world-transparent')){const result=this.submitReplayed(replay,scene,passCamera,phase,{buffers,profile,particleBatches,drawPhaseTimings,foregroundPass,viewHiddenRoots,sharedLighting,replayDraw});if(result!==null)return result;}
    // Stage 5 (docs/threading-plan.md "GPU-driven object pass"): the world camera's static opaque draws go through the
    // bindless multi-draw pass from inside three's render list hook; the rest of the list stays with three.
    // M5 (11-20): the first-person foreground phases (their own cameras) take the same hook; transparent phases
    // carry nothing the pass draws.
    // Transparent phases take the hook too (11-20): their owned items draw in three's own order, in runs, from a
    // renderBufferDirect short-circuit installed for this render and removed after it.
    const hooked=phase===undefined||typeof phase==='string';
    const bindless=hooked?this.objectBindless():null,restores=[];
    // Per-tick row packing (tiles share a tick's rows) is opt-in (HaloPrototype.objectBindlessTickRows=true): the
    // build that first shipped it on by default measured slower and with a larger paused-frame diff (11-20 night),
    // which one run could not separate from the machine's load; it stays off until measured apart.
    const rowsKey=globalThis.window?.HaloPrototype?.objectBindlessTickRows===true?tickKey:null;
    // The world camera's two renders under motion blur (opaque-materials, then transparent-materials) build in
    // regions of their own ('' and 'wt'), so a tile can reuse either.
    const passPhase=passCamera===camera?(phase==='world-transparent'?'wt':''):'fp';
    const render=()=>renderVisibleWorld(r,scene,passCamera,this.updated,{radianceProfile:profile,particleBatches,drawPhaseTimings,renderList:bindless?list=>this.submitBindless(bindless,list,passCamera,{buffers,profile,drawPhaseTimings,phase:passPhase,restores,tickKey:rowsKey,tileCache:passCamera===camera?tileCache:null}):null});
    try{return (tileCache?.record||tileCache?.unculled)&&passCamera===camera?withUnculled(render):render();}
    finally{for(const restore of restores)restore();}};
   const submit=(passCamera,phase)=>{const result=submitWorld(passCamera,phase);if(motionBlurStatic&&!staticCleared&&(phase===undefined||phase==='world'||phase==='world-opaque')){staticCleared=true;r.state.buffers.color.setMask(true);motionBlurStatic();}return result;};
   // Preserve the MRT color and shared depth across the native FOV/near-plane
   // override. Foreground remains linear scene radiance before bloom/composite.
   // Native patchy fog (LocalScene drawPatchyFog, raw GL) is a world transparent drawn before
   // first person; run it between the world and foreground submissions, then re-sync Three.
   const afterWorld=patchyFog?()=>{patchyFog();r.resetState();this.updateSceneBuffers(buffers);r.setRenderTarget(this.target);}:null;
   // With motion blur the world is phased (opaque, static clear, transparent) and FP
   // transparents are deferred until after the blur (LocalScene deferForeground).
   const deferTransparent=!!(motionBlurStatic&&deferForeground&&foregroundPass?.enabled);
   // Same material split as FirstPersonForegroundPass (Three skips invisible materials per group).
   const withMaterialPhase=(transparent,phaseSubmit)=>{const phased=[];scene.traverseVisible(object=>{for(const material of [].concat(object.material||[]))if(material&&material.visible!==false&&(material.transparent===true)!==transparent){material.visible=false;phased.push(material);}});try{return phaseSubmit();}finally{for(const material of phased)material.visible=true;}};
   const phasedWorld=()=>{withMaterialPhase(false,()=>submit(camera,'world-opaque'));return withMaterialPhase(true,()=>submit(camera,'world-transparent'));};
   const draw=()=>foregroundPass?.enabled?foregroundPass.render(scene,camera,submit,afterWorld,{deferTransparent}):motionBlurStatic?phasedWorld():submit(camera);
   if(deferTransparent)deferForeground(()=>this.drawForegroundTransparent(scene,camera,{buffers,profile},{particleBatches,foregroundPass,nativeOnly}));
   let camoDrawn=false;
   const submitScene=()=>{camoDrawn=!nativeOnly&&!!camoPass?.drawScene(draw);if(!camoDrawn)draw();};
   if(foregroundPass?.enabled)foregroundPass.withSubmissionAudit(r,submitScene);else submitScene();
   drawPhaseTimings?.worldPassMark('world-render',{camoDrawn,particleBatches,objectReplay:replay?.lastSubmit??null});
  }finally{for(const material of active)setSceneRadiance(material,profile,false);for(const [material,visible]of unsupported)material.visible=visible;this.nativeOnly=false;if(this.bindless)this.bindless.captureOnly=false;r.setRenderTarget(previous);r.autoClear=clear;r.resetState();drawPhaseTimings?.worldPassMark('world-state-restore');}
 }
 // Stage 5 (docs/threading-plan.md "GPU-driven object pass"): one ObjectBindlessPass per world pass, created when
 // HaloPrototype.objectBindless is true (read on every draw, so the route toggles live; the twins compile on first
 // use). window.HaloObjectBindlessStatus() reports its stats and the last build.
 objectBindless(){
  // On by default since 2026-11-20 (M3: static and skinned world draws through the tables, paused frames within
  // depth ties of three's route); HaloPrototype.objectBindless=false keeps three's per-object route.
  if(globalThis.window?.HaloPrototype?.objectBindless===false)return null;
  // One exception must not stop the object pass for the rest of the film: the pass tries again after 2 s (30 tries at
  // most). The last error text and the count stay in bindlessErrorLast / bindlessErrorCount for the status.
  if(this.bindlessError){const now=performance.now();if(this.bindlessErrorText!==this.bindlessError){this.bindlessErrorText=this.bindlessError;this.bindlessErrorAt=now;this.bindlessErrorCount=(this.bindlessErrorCount??0)+1;}
   if(now-this.bindlessErrorAt<2000||this.bindlessErrorCount>30)return null;this.bindlessErrorLast=this.bindlessError;this.bindlessError=null;this.bindlessErrorText=null;}
  // A pass made inside a draw takes that draw's capture-only mode: draw() sets it before the pass exists, so the first
  // native-only draw built as a drawing build and linked every program it met (11-28 Sandtrap: 39 links, 0.3-1.4 s).
  if(!this.bindless){try{this.bindless=new ObjectBindlessPass(this.renderer,T,TwinSources);this.bindless.captureOnly=this.nativeOnly===true&&globalThis.window?.HaloPrototype?.nativeOnlyTableUploads!==true;if(globalThis.window)globalThis.window.HaloObjectBindlessStatus=()=>({...this.bindless.snapshot(),error:this.bindlessError??null});}catch(error){this.bindlessError=String(error?.message||error);return null;}}
  return this.bindless;
 }
 // Inside three's render-list hook (after projectObject and the opaque sort, before any draw): the eligible opaque
 // items leave three's list and are submitted by the pass; three's caches are reset and the pass's target rebound
 // so three's remaining draws see a clean state. A failure disables the route for the pass's lifetime.
 // phase: the pass's material-row phase ('' world, 'fp' foreground, 'normals'); after: restores the caller's
 // target after the pass (default: the world pass's MRT buffers and target).
 submitBindless(pass,list,camera,{buffers=null,profile=null,drawPhaseTimings=null,phase='',after=null,restores=null,tickKey=null,tileCache=null}={}){
  const r=this.renderer;let built;
  // A tile of the presented tick: submit the tick's cached build with this camera; drop the items it covers from
  // three's list; build only what it lacks (phase 'tile-…', its own rows).
  if(tileCache?.reuse){const cached=pass.reuse(phase,{tickKey:tileCache.tickKey,hiddenOwners:tileCache.hiddenOwners});
   if(cached){const opaque=list.opaque;let w=0;for(let i=0;i<opaque.length;i++){const item=opaque[i];const set=cached.owned.get(item.object);if(set&&set.has(item.material))continue;opaque[w++]=item;}opaque.length=w;
    try{pass.submit(cached.groups,camera,{profile,state:r.state});}catch(error){this.bindlessError='reuse submit: '+String(error?.message||error);}
    let mini=null;
    if(opaque.length){try{mini=pass.build(opaque,camera,{phase:'tile-'+phase,owners:tileCache.ownerRoots??null});}catch(error){this.bindlessError='tile build: '+String(error?.message||error);}
     if(mini?.eligible.length){const keep=new Set(mini.rest);let w2=0;for(let i=0;i<opaque.length;i++){const item=opaque[i];if(keep.has(item))opaque[w2++]=item;}opaque.length=w2;try{pass.submit(mini.groups,camera,{profile,state:r.state});}catch(error){this.bindlessError='tile submit: '+String(error?.message||error);}}}
    r.resetState();if(after)after();else{this.updateSceneBuffers(buffers);r.setRenderTarget(this.target);}
    drawPhaseTimings?.worldPassMark('object-bindless'+(phase?'-'+phase:''),{reused:cached.groups.length,eligible:cached.eligible,miniEligible:mini?.eligible.length??0,miniRest:mini?.rest.length??0,rest:opaque.length,submitMs:+pass.stats.submitMs.toFixed(2)});
    if(restores&&list.transparent?.length&&globalThis.window?.HaloPrototype?.objectBindlessTransparent!==false)this.submitBindlessTransparent(pass,list,camera,{profile,drawPhaseTimings,phase,restores});
    return;}}
  try{built=pass.build(list.opaque,camera,{phase,tickKey,cache:tileCache?.record?tileCache.tickKey:null,owners:tileCache?.ownerRoots??null});}catch(error){this.bindlessError='build: '+String(error?.message||error);return;}
  // Native-only mode: the capture has this build; three's lists are emptied so its render issues no draw call, and the
  // transparent list is built for the capture here (picture order: after the opaque build).
  if(this.nativeOnly){list.opaque.length=0;if(list.transmissive)list.transmissive.length=0;const t=list.transparent;if(t?.length){try{pass.build(t,camera,{phase:'transparent'+(phase?'-'+phase:''),sort:false,transparent:true});}catch(error){this.bindlessError='transparent build: '+String(error?.message||error);}t.length=0;}drawPhaseTimings?.worldPassMark('object-bindless'+(phase?'-'+phase:''),{nativeOnly:true,eligible:built.eligible.length,rest:built.rest.length});return;}
  if(built.eligible.length){
   const keep=new Set(built.rest),opaque=list.opaque;let w=0;for(let i=0;i<opaque.length;i++){const item=opaque[i];if(keep.has(item))opaque[w++]=item;}opaque.length=w;
   try{pass.submit(built.groups,camera,{profile,state:r.state});}catch(error){this.bindlessError='submit: '+String(error?.message||error);}
   r.resetState();if(after)after();else{this.updateSceneBuffers(buffers);r.setRenderTarget(this.target);}
   drawPhaseTimings?.worldPassMark('object-bindless'+(phase?'-'+phase:''),{eligible:built.eligible.length,rest:built.rest.length,groups:built.groups.length,...(pass.lastBuild??{}),submitMs:+pass.stats.submitMs.toFixed(2)});
  }
  if(restores&&list.transparent?.length&&globalThis.window?.HaloPrototype?.objectBindlessTransparent!==false)this.submitBindlessTransparent(pass,list,camera,{profile,drawPhaseTimings,phase,restores});
 }
 // M6 (11-20): transparent owned items stay in three's sorted list and draw in their place. The pass builds them in
 // list order (a group never spans an item the pass does not own); a renderBufferDirect short-circuit draws the
 // whole run of consecutive owned items when three reaches its first one (before three's setProgram, the cost
 // being cut), resets three's state caches and rebinds the target, and lets three draw everything else itself.
 submitBindlessTransparent(pass,list,camera,{profile,drawPhaseTimings,phase,restores}){
  const r=this.renderer;let built;
  try{built=pass.build(list.transparent,camera,{phase:'transparent'+(phase?'-'+phase:''),sort:false,transparent:true});}catch(error){this.bindlessError='transparent build: '+String(error?.message||error);return;}
  if(!built.eligible.length)return;
  // Runs of consecutive owned items; each owned draw's key (object, material, group) maps to its run.
  const runs=[],byKey=new Map();let run=null;
  for(const g of built.groups){if(!run||g.listStart!==run.lastIndex+1){run={groups:[],drawn:false,lastIndex:g.lastIndex};runs.push(run);}run.groups.push(g);run.lastIndex=g.lastIndex;for(const d of g.draws)byKey.set(d.key,run);}
  const original=r.renderBufferDirect,pass_=pass,self=this;let drawnRuns=0;
  r.renderBufferDirect=function(cam,scene,geometry,material,object,group){
   const owned=cam===camera?byKey.get(object.id+':'+material.id+':'+(group?group.start:0)):null;
   if(!owned)return original.call(this,cam,scene,geometry,material,object,group);
   if(owned.drawn)return;owned.drawn=true;drawnRuns++;
   const target=r.getRenderTarget();
   try{pass_.submit(owned.groups,camera,{profile,state:r.state});}catch(error){self.bindlessError='transparent submit: '+String(error?.message||error);}
   r.resetState();r.setRenderTarget(target);
  };
  restores.push(()=>{r.renderBufferDirect=original;drawPhaseTimings?.worldPassMark('object-bindless-transparent'+(phase?'-'+phase:''),{eligible:built.eligible.length,rest:built.rest.length,groups:built.groups.length,runs:runs.length,drawnRuns});});
 }
 // M5: a plain three render of the scene with the pass hooked into its render list (the object normals pass
 // calls renderer.render directly). after restores the caller's render target once the pass has drawn.
 renderBindless(scene,camera,{phase='normals',after=null}={}){
  const r=this.renderer,bindless=this.objectBindless();
  if(!bindless)return r.render(scene,camera);
  const list=r.renderLists?r.renderLists.get(scene,0):null,listSort=list?list.sort:null;
  const tileCache=this.currentTileCache??null,hook=(l,cam)=>this.submitBindless(bindless,l,cam,{phase,after,tileCache});
  if(list)list.sort=function(...args){listSort.apply(this,args);hook(this,camera);};
  try{return tileCache?.record||tileCache?.unculled?withUnculled(()=>r.render(scene,camera)):r.render(scene,camera);}finally{if(list)list.sort=listSort;}
 }
 // Stage 4 item 3 (docs/threading-plan.md): one ObjectPassReplay per pass, created when
 // HaloPrototype.objectPassReplay is true (read on every draw, so the route can be toggled live).
 // window.HaloObjectPassReplayStatus() reports its record and the last submission.
 objectReplay(){
  const flag=globalThis.window?.HaloPrototype?.objectPassReplay;
  // Opt-in only since 2026-11-20: the route recorded three's per-object draws for the tiles when the bindless pass did
  // not exist; with the pass drawing the opaque world, a grid with three tiles a frame measured 13 fps on the replay
  // route against 24 on the live route (tile 16-19 ms vs 13.5), so the tile count no longer switches it on.
  if(flag!==true)return null;
  if(!this.replay){this.replay=new ObjectPassReplay(this.renderer,{Frustum:T.Frustum,Matrix3:T.Matrix3,Matrix4:T.Matrix4,Vector3:T.Vector3,Vector4:T.Vector4,Sphere:T.Sphere,PerspectiveCamera:T.PerspectiveCamera,Object3D:T.Object3D,Material:T.Material});if(globalThis.window){globalThis.window.HaloObjectPassReplayStatus=()=>this.replay.snapshot();globalThis.window.HaloObjectPassReplay=()=>this.replay;}}
  return this.replay;
 }
 // The world camera's submission on the replay route. The record is taken once per tick: on a draw
 // that keeps the presented world (slice/world-tick.js, read through slicePreview.worldTick()) or a
 // second submission of the same draw (camo redraw) the existing record serves; otherwise this draw
 // records anew, with the first-person body roots this view hides shown (every other view draws
 // them in its world). Opaque draws replay for this camera; transparents (and the opaque list of a
 // 'world-transparent' phase) still go through three with the opaque list emptied. null: the record
 // cannot serve this view (fallbacks in the replay stats) and the caller takes the three route.
 submitReplayed(replay,scene,camera,phase,{buffers,profile,particleBatches,drawPhaseTimings,foregroundPass,viewHiddenRoots,sharedLighting,replayDraw}){
  const r=this.renderer;
  if(phase!=='world-transparent'){
   const current=replay.drawSequence===replayDraw||(replay.recorded&&tickReuse());
   if(!current){
    // The presented view draws through three as always; its opaque draws are the tick's record (live capture,
    // no second pass). What this view culled or hid is added when another view first needs the record.
    replay.drawSequence=replayDraw;
    const keepOpaque=globalThis.window?.HaloPrototype?.objectPassReplayKeepOpaque===true;
    replay.recordLive(scene,()=>renderVisibleWorld(r,scene,camera,this.updated,{radianceProfile:profile,particleBatches,drawPhaseTimings,renderList:list=>{replay.lastThreeOrder=phase===undefined||phase==='world'?list.opaque.map(item=>item.object.id):null;replay.diag={opaque:list.opaque.length,transmissive:list.transmissive.length,transparent:list.transparent.length,keepOpaque,phase:phase??'world',live:true};}}));
    return {live:true,records:replay.records.length};
   }
   if(replay.partial){
    // Everything this view and the presented view hide must be in the record: the first-person body roots and
    // the per-view hidden third-person bodies are shown for the suppressed pass that completes it.
    const shown=[];const show=root=>{if(root&&root.visible===false){shown.push(root);root.visible=true;}};
    if(foregroundPass?.enabled)for(const root of foregroundPass.bodyRoots??[])show(root);
    for(const root of viewHiddenRoots??[])show(root);
    try{replay.completeRecord(camera,recordCamera=>renderVisibleWorld(r,scene,recordCamera,this.updated,{radianceProfile:profile,particleBatches:false,drawPhaseTimings:null,effectCull:false,renderList:list=>{const done=replay.recordedObjects,kept=list.opaque.filter(item=>!done.has(item.object));replay.recordLists={opaque:list.opaque.length,completed:kept.length,transmissive:list.transmissive.length,transparent:list.transparent.length};list.opaque.length=0;for(const item of kept)list.opaque.push(item);list.transparent.length=0;list.transmissive.length=0;}}));}
    finally{for(const root of shown)root.visible=false;}
   }
   if(!replay.has())return null;
   if(scene.matrixWorldAutoUpdate)updateVisibleWorldMatrices(scene,this.updated);
   let hidden=foregroundPass?.enabled?foregroundPass.roots:null;
   if(viewHiddenRoots?.length){hidden=new Set(hidden??[]);for(const root of viewHiddenRoots)hidden.add(root);}
   const ok=replay.submit(camera,{hidden,profile,state:r.state,targetPixelRatio:1,repackBlocks:sharedLighting!==true});
   r.resetState();this.updateSceneBuffers(buffers);r.setRenderTarget(this.target);
   if(!ok)return null;
   if(phase==='world-opaque'){if(replay.staleObjects.size)renderVisibleWorld(r,scene,camera,this.updated,{radianceProfile:profile,particleBatches,drawPhaseTimings,renderList:list=>{const stale=replay.staleObjects,kept=list.opaque.filter(item=>stale.has(item.object));list.opaque.length=0;for(const item of kept)list.opaque.push(item);list.transparent.length=0;list.transmissive.length=0;}});return replay.lastSubmit;}
  }
  // Diagnostics: three's list sizes and draw calls of this view's transparent render; HaloPrototype.objectPassReplayKeepOpaque=true
  // leaves the opaque list in (three draws the opaques again over the replay: a pixel A/B of the replay's output).
  const keepOpaque=globalThis.window?.HaloPrototype?.objectPassReplayKeepOpaque===true,info=r.info?.render,callsBefore=info?info.calls:null;
  const result=renderVisibleWorld(r,scene,camera,this.updated,{radianceProfile:profile,particleBatches,drawPhaseTimings,renderList:list=>{if(phase===undefined||phase==='world')replay.lastThreeOrder=list.opaque.map(item=>item.object.id);else replay.lastThreeOrder=null;replay.diag={opaque:list.opaque.length,transmissive:list.transmissive.length,transparent:list.transparent.length,keepOpaque,phase:phase??'world'};if(!keepOpaque){const stale=replay.staleObjects;if(stale.size){const kept=list.opaque.filter(item=>stale.has(item.object));list.opaque.length=0;for(const item of kept)list.opaque.push(item);replay.diag.staleKept=kept.length;}else list.opaque.length=0;}}});
  if(replay.diag)replay.diag.threeCalls=info?info.calls-callsBefore:null;
  return result;
 }
 // Deferred FP particles + transparents (native 1802835D4 sil=1 at 180285A93, after
 // distortion_apply 180285A63). Same radiance binding and MRT target as draw; no static clear.
 drawForegroundTransparent(scene,camera,{buffers,profile},{particleBatches=true,foregroundPass=null,nativeOnly=false}={}){
  if(this.disposed||!foregroundPass?.enabled)return;
  if(this.bindless)this.bindless.captureOnly=nativeOnly===true&&globalThis.window?.HaloPrototype?.nativeOnlyTableUploads!==true;
  if(!buffers?.ldr?.framebuffer||![profile?.exposure,profile?.alternateExposure,profile?.bloom?.hdrScale].every(Number.isFinite))throw Error('Resolved scene buffers and exposure required');
  const active=new Set(),unsupported=[];
  const bind=material=>{if(material.visible===false||active.has(material))return;
   try{this.register(material);setSceneRadiance(material,profile);active.add(material);}catch(error){unsupported.push([material,material.visible]);material.visible=false;}
  };
  const visit=object=>{const material=object.material;if(!material)return;if(Array.isArray(material))for(let i=0;i<material.length;i++)bind(material[i]);else bind(material);};
  // renderTransparent hides every drawable that is not under a foreground root before it
  // submits (FirstPersonForegroundPass.drawForeground), so only those subtrees can be drawn
  // here and only their materials need this frame's radiance. Walk them instead of the whole
  // visible scene. HaloPrototype.foregroundTransparentSceneWalk=true restores the full walk.
  const roots=foregroundPass.roots;
  if(roots instanceof Set&&globalThis.window?.HaloPrototype?.foregroundTransparentSceneWalk!==true){
   for(const root of roots){let shown=true;for(let at=root;at;at=at.parent)if(at.visible===false){shown=false;break;}if(shown)root.traverseVisible(visit);}
  }else scene.traverseVisible(visit);
  const r=this.renderer,previous=r.getRenderTarget(),clear=r.autoClear;
  try{r.resetState();this.updateSceneBuffers(buffers);r.setRenderTarget(this.target);r.autoClear=false;
   // Native 3D view capture (slice/native-view-objects.js): the deferred first-person transparents are not on the pass's
   // route; when a capture is attached, the pass builds them (phase 'transparent-fp', nothing submitted or removed from
   // three's list) so the capture sees them in three's order. The browser picture is unchanged.
   const capture=this.bindless?.nativeCapture?this.bindless:null;
   const submit=passCamera=>renderVisibleWorld(r,scene,passCamera,this.updated,{radianceProfile:profile,particleBatches,drawPhaseTimings:null,renderList:capture?list=>{if(list.transparent?.length){try{capture.build(list.transparent,passCamera,{phase:'transparent-fp',sort:false,transparent:true});}catch(error){this.bindlessError='capture build: '+String(error?.message||error);}}if(nativeOnly){list.opaque.length=0;list.transparent.length=0;if(list.transmissive)list.transmissive.length=0;}}:null});
   foregroundPass.renderTransparent(scene,submit);
  }finally{for(const material of active)setSceneRadiance(material,profile,false);for(const [material,visible]of unsupported)material.visible=visible;if(this.bindless)this.bindless.captureOnly=false;r.setRenderTarget(previous);r.autoClear=clear;r.resetState();}
 }
 dispose(){this.disposed=true;this.preparationGeneration=(this.preparationGeneration||0)+1;this.contextCanvas?.removeEventListener('webglcontextlost',this.invalidateContext);this.contextCanvas?.removeEventListener('webglcontextrestored',this.invalidateContext);for(const[material,{release}]of this.materials){material.removeEventListener('dispose',release);releaseSceneRadiance(material);}this.materials.clear();this.preparedObjects=new WeakMap();this.readyPrograms=new WeakMap();this.readyMaterialKeys=new WeakMap();this.renderer.setRenderTargetFramebuffer(this.target,undefined);this.target.dispose();}
}
