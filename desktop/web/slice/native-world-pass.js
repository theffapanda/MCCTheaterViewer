import {prototypeObjectKey} from './prototype-readiness.js';
import {compactMaterialSource} from './prototype-character-resources.js';
import * as T from './three.module.js';
import { renderVisibleWorld } from './native-particle-depth.js';
import {installSceneRadiance,setSceneRadiance,releaseSceneRadiance} from './scene-radiance.js';
import {waitForPreparationTask} from './preparation-scheduler.js';
import { gpuLog } from './gpu-log.js';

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
  const entry=installSceneRadiance(material,contract);this.readinessRevision=(this.readinessRevision||0)+1;const release=()=>{this.readinessRevision=(this.readinessRevision||0)+1;this.materials.delete(material);this.materialKeys.delete(material);material.removeEventListener('dispose',release);};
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
 isPrepared(scene,camera,visitVisibleMaterial=null){
  this.checkContext();this.readinessChecks=(this.readinessChecks||0)+1;this.readinessHandleScan=new Map();const scan=new Map(),configuration=this.configurationKey(scene,camera,scan);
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
  this.readinessSnapshot={scene,camera,ready,revision:this.readinessRevision||0,handles:this.readinessHandleScan,width:this.contextCanvas.width,height:this.contextCanvas.height};this.readinessHandleScan=null;return ready;
 }
 snapshotReady(scene,camera){
  this.checkContext();this.snapshotReads=(this.snapshotReads||0)+1;const s=this.readinessSnapshot;
  if(!s?.ready||s.scene!==scene||s.camera!==camera||s.revision!==(this.readinessRevision||0)||s.width!==this.contextCanvas.width||s.height!==this.contextCanvas.height)return false;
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
  this.readinessSnapshot=null;this.checkContext();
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
   const check=()=>{this.checkContext();if(capturedGeneration!==null&&currentGeneration&&capturedGeneration!==currentGeneration()){gpuLog('error',`Generation mismatch: expected ${capturedGeneration}, got ${currentGeneration()}`);throw Error('World shader preparation cancelled');}if(generation!==this.preparationGeneration)throw Error('World shader preparation cancelled');if(selectedObjects!==undefined)this.preparationObjects(scene,camera,allMaterials,selectedObjects);};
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
 draw(scene,camera,{buffers,profile,patchyFog=null,motionBlurStatic=null,deferForeground=null},{camoPass,particleBatches=true,drawPhaseTimings=null,foregroundPass=null}={}){
  if(this.disposed)throw Error('Disposed world pass cannot render');
  if(!buffers?.ldr?.framebuffer||buffers.ldr.width!==buffers.hdr?.width||buffers.ldr.height!==buffers.hdr?.height||![profile?.exposure,profile?.alternateExposure,profile?.bloom?.hdrScale].every(Number.isFinite)||profile.bloom.hdrScale<=0)throw Error('Resolved scene buffers and exposure required');
  if(scene.background||scene.overrideMaterial)throw Error('Scene pass requires explicit background/override ownership');
  drawPhaseTimings?.beginWorldPass();
  const active=new Set(),unsupported=[];let traversedObjects=0;
  // v8: identical frame exposure writes need only one successful material assignment.
  // P-19: same per-material work without allocating [].concat(...) per visible object.
  const bind=material=>{if(material.visible===false||active.has(material))return;
   try{this.register(material);setSceneRadiance(material,profile);active.add(material);}catch(error){unsupported.push([material,material.visible]);material.visible=false;}
  };
  scene.traverseVisible(object=>{if(drawPhaseTimings)traversedObjects++;const material=object.material;if(!material)return;if(Array.isArray(material))for(let i=0;i<material.length;i++)bind(material[i]);else bind(material);});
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
   const submit=(passCamera,phase)=>{const result=renderVisibleWorld(r,scene,passCamera,this.updated,{radianceProfile:profile,particleBatches,drawPhaseTimings});if(motionBlurStatic&&!staticCleared&&(phase===undefined||phase==='world'||phase==='world-opaque')){staticCleared=true;r.state.buffers.color.setMask(true);motionBlurStatic();}return result;};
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
   if(deferTransparent)deferForeground(()=>this.drawForegroundTransparent(scene,camera,{buffers,profile},{particleBatches,foregroundPass}));
   let camoDrawn=false;
   const submitScene=()=>{camoDrawn=!!camoPass?.drawScene(draw);if(!camoDrawn)draw();};
   if(foregroundPass?.enabled)foregroundPass.withSubmissionAudit(r,submitScene);else submitScene();
   drawPhaseTimings?.worldPassMark('world-render',{camoDrawn,particleBatches});
  }finally{for(const material of active)setSceneRadiance(material,profile,false);for(const [material,visible]of unsupported)material.visible=visible;r.setRenderTarget(previous);r.autoClear=clear;r.resetState();drawPhaseTimings?.worldPassMark('world-state-restore');}
 }
 // Deferred FP particles + transparents (native 1802835D4 sil=1 at 180285A93, after
 // distortion_apply 180285A63). Same radiance binding and MRT target as draw; no static clear.
 drawForegroundTransparent(scene,camera,{buffers,profile},{particleBatches=true,foregroundPass=null}={}){
  if(this.disposed||!foregroundPass?.enabled)return;
  if(!buffers?.ldr?.framebuffer||![profile?.exposure,profile?.alternateExposure,profile?.bloom?.hdrScale].every(Number.isFinite))throw Error('Resolved scene buffers and exposure required');
  const active=new Set(),unsupported=[];
  const bind=material=>{if(material.visible===false||active.has(material))return;
   try{this.register(material);setSceneRadiance(material,profile);active.add(material);}catch(error){unsupported.push([material,material.visible]);material.visible=false;}
  };
  scene.traverseVisible(object=>{const material=object.material;if(!material)return;if(Array.isArray(material))for(let i=0;i<material.length;i++)bind(material[i]);else bind(material);});
  const r=this.renderer,previous=r.getRenderTarget(),clear=r.autoClear;
  try{r.resetState();this.updateSceneBuffers(buffers);r.setRenderTarget(this.target);r.autoClear=false;
   const submit=passCamera=>renderVisibleWorld(r,scene,passCamera,this.updated,{radianceProfile:profile,particleBatches,drawPhaseTimings:null});
   foregroundPass.renderTransparent(scene,submit);
  }finally{for(const material of active)setSceneRadiance(material,profile,false);for(const [material,visible]of unsupported)material.visible=visible;r.setRenderTarget(previous);r.autoClear=clear;r.resetState();}
 }
 dispose(){this.disposed=true;this.preparationGeneration=(this.preparationGeneration||0)+1;this.contextCanvas?.removeEventListener('webglcontextlost',this.invalidateContext);this.contextCanvas?.removeEventListener('webglcontextrestored',this.invalidateContext);for(const[material,{release}]of this.materials){material.removeEventListener('dispose',release);releaseSceneRadiance(material);}this.materials.clear();this.preparedObjects=new WeakMap();this.readyPrograms=new WeakMap();this.readyMaterialKeys=new WeakMap();this.renderer.setRenderTargetFramebuffer(this.target,undefined);this.target.dispose();}
}
