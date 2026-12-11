import * as T from './three.module.js';
import {nativeParticleMaterial} from './native-particle-material.js';
import {particleResourceLayer} from './particle-resource-identity.js';
import {installSceneRadiance,setSceneRadiance} from './scene-radiance.js';
import {rowFields as fields,rowStride as stride,rowQuadPositions,rowQuadUvs,rowQuadIndex,writeSpriteRow} from './particle-row-layout.js';
import {fillParticleRows,adjustParticleRowDepth} from './particle-rows.js';

// Batch only adjacent entries in Three's completed transparent sort. No particle
// is moved across a differently blended layer, actor, glass surface or effect.
const contexts=new WeakMap();
const varyingTypes={nativeFrame:'vec4',nativeFrameNext:'vec4',nativeFrameUvScales:'vec2',nativeMirror:'vec2',nativeScroll:'vec2',nativePaletteV:'float',nativeBlackPoint:'float',nativeFrameBlend:'float'};
function materialFor(source){
 const material=nativeParticleMaterial(source.layer,source.textures),compile=material.onBeforeCompile,key=material.customProgramCacheKey();
 material.onBeforeCompile=shader=>{
  compile(shader);
  const varyings=Object.entries(varyingTypes).map(([name,type])=>`flat varying ${type} ${name};`).join('\n')+'\nflat varying vec4 batchDiffuse;\n';
  shader.vertexShader=Object.entries(fields).map(([name,size])=>`attribute ${size===1?'float':'vec'+size} ${name};`).join('\n')+'\n'+varyings+shader.vertexShader;
  shader.vertexShader=shader.vertexShader.replace('uniform float rotation;','').replace('uniform vec2 center;','')
   .replace('void main() {',`void main() {\nfloat rotation=batchColumn0Rotation.w;vec2 center=batchCenter;batchDiffuse=batchColor;nativeFrame=batchFrame;nativeFrameNext=batchNext;nativeFrameUvScales=batchScales;nativeMirror=batchMirrorScroll.xy;nativeScroll=batchMirrorScroll.zw;nativePaletteV=batchProperties.x;nativeBlackPoint=batchProperties.y;nativeFrameBlend=batchProperties.z;`)
   .replace('vec4 mvPosition = modelViewMatrix[ 3 ];','vec4 mvPosition = vec4(batchView,1.0);')
   .replace('vec2 scale = vec2( length( modelMatrix[ 0 ].xyz ), length( modelMatrix[ 1 ].xyz ) );','vec2 scale = vec2(length(batchColumn0Rotation.xyz),length(batchColumn1));');
  shader.fragmentShader=shader.fragmentShader.replace(/uniform\s+(float|vec[234])\s+([^;]+);/g,(whole,type,names)=>{const kept=names.split(',').map(s=>s.trim()).filter(name=>!varyingTypes[name]);return kept.length?`uniform ${type} ${kept.join(',')};`:'';});
  shader.fragmentShader=varyings+shader.fragmentShader.replace('vec4 diffuseColor = vec4( diffuse, opacity );','vec4 diffuseColor = batchDiffuse;');
 };
 material.customProgramCacheKey=()=>key+'-ordered-instance-v1';installSceneRadiance(material);return material;
}
// Particle-row objects (particle-rows.js) share one instanced material per authored layer and
// texture table, the same material the effect holder below is prepared with, so a new system
// object carries an already certified material/program key (native-world-pass steadyReady).
const rowMaterials=new WeakMap();
export function rowMaterialFor(layer,textures){
 const resource=particleResourceLayer(layer);let byTextures=rowMaterials.get(resource);if(!byTextures)rowMaterials.set(resource,byTextures=new Map());
 let material=byTextures.get(textures);
 if(!material){material=materialFor({layer,textures});byTextures.set(textures,material);material.addEventListener('dispose',()=>{if(byTextures.get(textures)===material)byTextures.delete(textures);});}
 return material;
}
// Lit systems carry per-system lightprobe uniforms: one material per live system, pooled per
// authored layer so steady playback reuses certified materials.
const litPools=new WeakMap();
export function rowLitMaterialFor(layer,textures){
 const resource=particleResourceLayer(layer);let pool=litPools.get(resource);if(!pool)litPools.set(resource,pool=[]);
 const idle=pool.find(entry=>entry.textures===textures);if(idle){pool.splice(pool.indexOf(idle),1);return idle.material;}
 return materialFor({layer,textures});
}
export function releaseRowLitMaterial(layer,material){
 const resource=particleResourceLayer(layer);let pool=litPools.get(resource);if(!pool)litPools.set(resource,pool=[]);
 if(pool.length>=64){material.map.dispose();material.dispose();return;}
 material.userData.nativeUniforms.nativeLightingEnabled.value=0;pool.push({textures:material.userData.nativeParticleSource.textures,material});
}
function createBatch(source,capacity,material=materialFor(source)){
 const geometry=new T.InstancedBufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(rowQuadPositions,3));geometry.setAttribute('uv',new T.Float32BufferAttribute(rowQuadUvs,2));geometry.setIndex(rowQuadIndex);
 const data=new T.InstancedInterleavedBuffer(new Float32Array(capacity*stride),stride).setUsage(T.DynamicDrawUsage),offsets={};let offset=0;
 for(const [name,size]of Object.entries(fields)){offsets[name]=offset;geometry.setAttribute(name,new T.InterleavedBufferAttribute(data,size,offset));offset+=size;}
 geometry.instanceCount=1;const mesh=new T.Mesh(geometry,material);mesh.frustumCulled=false;
 return {geometry,material,mesh,capacity,source,data,offsets};
}
function createContrailBatch(source,capacity){
 const geometry=new T.BufferGeometry(),data=new T.InterleavedBuffer(new Float32Array(capacity*11),11).setUsage(T.DynamicDrawUsage);
 for(const [name,size,offset]of [['position',3,0],['color',4,3],['uv',2,7],['batchProperties',2,9]])geometry.setAttribute(name,new T.InterleavedBufferAttribute(data,size,offset));
 const material=source.material.clone(),radiance=source.material.userData.sceneRadianceBinding,compile=radiance?.before??source.material.onBeforeCompile,key=radiance?radiance.key.call(source.material):source.material.customProgramCacheKey();
 delete material.userData.sceneRadianceBinding;
 material.onBeforeCompile=shader=>{compile(shader);shader.vertexShader='attribute vec2 batchProperties;flat varying vec2 trailProperties;\n'+shader.vertexShader.replace('void main() {','void main() {trailProperties=batchProperties;');shader.fragmentShader='flat varying vec2 trailProperties;\n'+shader.fragmentShader.replace('uniform float nativePaletteV,nativeBlackPoint;','').replaceAll('nativePaletteV','trailProperties.x').replaceAll('nativeBlackPoint','trailProperties.y');};
 material.customProgramCacheKey=()=>key+'-ordered-merge-v1';installSceneRadiance(material);geometry.setDrawRange(0,3);const mesh=new T.Mesh(geometry,material);mesh.frustumCulled=false;return {geometry,material,mesh,data,capacity,source};
}
const identity=new T.Matrix4();
const resourceLayer=source=>source.resourceLayer||particleResourceLayer(source.layer);
function disposeBatch(b){b.mesh.removeFromParent();b.geometry.dispose();if(b.source.kind!=='contrail')b.material.map.dispose();b.material.dispose();}
function sourceOf(entry){const m=entry.material;if(entry.object.isMesh&&m?.userData?.nativeContrailSource&&m.forceSinglePass&&entry.object.matrixWorld.equals(identity)&&!m.clippingPlanes?.length)return m.userData.nativeContrailSource;// Lit particles carry per-system lightprobe uniforms that batches do not copy; draw them unbatched.
return entry.object.isSprite&&m?.userData?.nativeParticleSource&&!m.clippingPlanes?.length&&m.sizeAttenuation!==false&&!(m.userData.nativeUniforms?.nativeLightingEnabled?.value>0)?m.userData.nativeParticleSource:null;}
function compatible(a,b,source){const s=sourceOf(b);if(!s||s.kind!==source.kind||(source.kind==='contrail'?s.layer!==source.layer:s.batchKey!==source.batchKey)||s.textures!==source.textures||a.groupOrder!==b.groupOrder||a.renderOrder!==b.renderOrder)return false;if(source.kind==='contrail')return true;const x=a.material.userData.nativeUniforms,y=b.material.userData.nativeUniforms;return x.nativeSceneDepth.value===y.nativeSceneDepth.value&&x.nativeDepthAvailable.value===y.nativeDepthAvailable.value;}
class ParticleBatches{
 constructor(renderer){this.renderer=renderer;this.layers=new Map();this.matrix=new T.Matrix4();this.uploadScene=new T.Scene();this.stats={particles:0,callsSaved:0,runs:0};this.used=new Map();this.uploads=[];this.effectHolders=new Map();}
 batch(source,index,count){const layer=resourceLayer(source);let pool=this.layers.get(layer);if(!pool){pool=[];this.layers.set(layer,pool);}let b=pool[index];if(!b||b.capacity<count||b.source.textures!==source.textures){if(b)disposeBatch(b);b=pool[index]=(source.kind==='contrail'?createContrailBatch:createBatch)(source,Math.max(16,2**Math.ceil(Math.log2(count))));}b.source=source;if(b.material.userData.nativeParticleSource)b.material.userData.nativeParticleSource.layer=source.layer;return b;}
 prepare(scene){const sources=new Map();scene.traverse(o=>{const source=o.material?.userData?.nativeParticleSource||o.material?.userData?.nativeContrailSource;if(source)sources.set(resourceLayer(source),source);});this.warmup?.removeFromParent();const group=this.warmup=new T.Group();group.visible=false;for(const source of sources.values())for(let i=0;i<8;i++)group.add(this.batch(source,i,source.kind==='contrail'?(i?1024:16384):(i?64:1024)).mesh);scene.add(group);return group;}
 // Only shader representatives are prepared here: capacity does not change a
 // program. Their materials are independent of dynamic batch resize/disposal.
 prepareEffects(scene){
  const objects=[],sources=new Map(),seen=new Set();
  scene.traverse(object=>{
   if(object===this.effectWarmup||object.parent===this.effectWarmup)return;
   let flagged=false;for(let p=object;p;p=p.parent)if(p.userData.nativeEffectPreparation){flagged=true;break;}
   if(flagged&&object.material&&!seen.has(object)){seen.add(object);objects.push(object);}
   // Read scene materials individually, as render-list entries do. Ordinary
   // multi-material meshes and non-renderable nodes have no effect source.
   for(const material of [].concat(object.material||[])){
    const source=sourceOf({object,material}),contrail=material?.userData?.nativeContrailSource;
    // Raw alpha/premultiplied contrails still need their exact front/back
    // programs even when they are deliberately ineligible for batching.
    if(contrail&&flagged&&!seen.has(object)){seen.add(object);objects.push(object);}
    if(source&&flagged)sources.set(resourceLayer(source),source);
   }
  });
  if(!this.effectWarmup){this.effectWarmup=new T.Group();this.effectWarmup.visible=false;scene.add(this.effectWarmup);}
  else if(this.effectWarmup.parent!==scene)scene.add(this.effectWarmup);
  for(const [layer,b]of this.effectHolders)if(!sources.has(layer)||sources.get(layer).textures!==b.source.textures){b.mesh.removeFromParent();disposeBatch(b);this.effectHolders.delete(layer);}
  // Old asset-generation batches cannot retain textures indefinitely.
  for(const [layer,pool]of this.layers)if(!sources.has(layer)||pool.some(b=>b.source.textures!==sources.get(layer).textures)){for(const b of pool){b.mesh.removeFromParent();disposeBatch(b);}this.layers.delete(layer);}
  for(const [layer,source]of sources){let b=this.effectHolders.get(layer);if(!b){b=source.kind==='contrail'?createContrailBatch(source,16):createBatch(source,16,rowMaterialFor(source.layer,source.textures));this.effectHolders.set(layer,b);this.effectWarmup.add(b.mesh);}objects.push(b.mesh);}
  // Stable across repeated collection; changes when an asset holder is replaced.
  // Context readiness is owned separately by the exact world-pass instance.
  Object.defineProperty(objects,'resourceKey',{value:objects.map(o=>o.id).sort((a,b)=>a-b).join(':')});
  return objects;
 }
 rewrite(entries,camera){
  const used=this.used,uploads=this.uploads;used.clear();uploads.length=0;let output=0;this.stats.particles=this.stats.callsSaved=this.stats.runs=0;
  for(let start=0;start<entries.length;){const first=entries[start],source=sourceOf(first);let end=start+1;
   if(source)while(end<entries.length&&compatible(first,entries[end],source))end++;
   if(end-start<2){entries[output++]=first;start=end;continue;}
   const layer=resourceLayer(source),index=used.get(layer)||0;used.set(layer,index+1);const count=source.kind==='contrail'?entries.slice(start,end).reduce((n,e)=>n+Math.min(e.geometry.drawRange.count,e.geometry.attributes.position.count),0):end-start,batch=this.batch(source,index,count);
   if(source.kind==='contrail'){
    let cursor=0;const out=batch.data.array;
    for(let i=start;i<end;i++){const {geometry,material}=entries[i],a=geometry.attributes,u=material.userData.nativeContrailUniforms,from=geometry.drawRange.start,to=Math.min(from+geometry.drawRange.count,a.position.count);for(let j=from;j<to;j++){out[cursor++]=a.position.getX(j);out[cursor++]=a.position.getY(j);out[cursor++]=a.position.getZ(j);out[cursor++]=a.color.getX(j);out[cursor++]=a.color.getY(j);out[cursor++]=a.color.getZ(j);out[cursor++]=a.color.getW(j);out[cursor++]=a.uv.getX(j);out[cursor++]=a.uv.getY(j);out[cursor++]=u.nativePaletteV.value;out[cursor++]=u.nativeBlackPoint.value;}}
    batch.data.clearUpdateRanges();batch.data.addUpdateRange(0,cursor);batch.data.needsUpdate=true;batch.geometry.setDrawRange(0,cursor/11);
   }else{
   for(let i=start;i<end;i++){
    const object=entries[i].object,material=entries[i].material;
    this.matrix.multiplyMatrices(camera.matrixWorldInverse,object.matrixWorld);
    writeSpriteRow(batch.data.array,(i-start)*stride,object,material,this.matrix.elements);
   }
   batch.data.clearUpdateRanges();batch.data.addUpdateRange(0,(end-start)*stride);batch.data.needsUpdate=true;
   const src=first.material.userData.nativeUniforms,dst=batch.material.userData.nativeUniforms;for(const name of ['nativeSceneDepth','nativeDepthAvailable','nativeResolution','nativeCameraRange'])dst[name].value=src[name].value;
   batch.geometry.instanceCount=end-start;}
   if(this.radianceProfile)setSceneRadiance(batch.material,this.radianceProfile);uploads.push(batch);const item=batch.renderItem??={};Object.assign(item,first);item.object=batch.mesh;item.geometry=batch.geometry;item.material=batch.material;item.group=null;entries[output++]=item;this.stats.particles+=end-start;this.stats.callsSaved+=end-start-1;this.stats.runs++;start=end;
  }entries.length=output;
  // Collection normally uploads attributes before sorting. These buffers were
  // filled after sorting, so collect an invisible staging scene to upload them
  // through Three's own buffer lifecycle, without clearing or drawing anything.
  this.uploadScene.clear();const autoClear=this.renderer.autoClear;
  try{this.renderer.autoClear=false;for(const b of uploads){b.material.visible=false;this.uploadScene.add(b.mesh);}if(uploads.length)this.renderer.render(this.uploadScene,camera);}
  finally{this.renderer.autoClear=autoClear;for(const b of uploads)b.material.visible=true;}

 }
 dispose(){for(const pool of this.layers.values())for(const b of pool)disposeBatch(b);this.layers.clear();for(const b of this.effectHolders.values())disposeBatch(b);this.effectHolders.clear();this.effectWarmup?.removeFromParent();this.effectWarmup=null;this.warmup?.removeFromParent();this.warmup=null;}
}
function context(renderer){let value=contexts.get(renderer);if(!value){value=new ParticleBatches(renderer);contexts.set(renderer,value);const dispose=renderer.dispose.bind(renderer);renderer.dispose=()=>{value.dispose();contexts.delete(renderer);dispose();};}return value;}
export function prepareEffectResources(renderer,scene){return context(renderer).prepareEffects(scene);}
export function prepareParticleBatches(renderer,scene){return context(renderer).prepare(scene);}
export function renderParticleBatches(renderer,scene,camera,radianceProfile,drawPhaseTimings=null){
 drawPhaseTimings?.beginParticleBatch();
 // Row objects (particle-rows.js) carry camera-independent rows; their view positions are
 // written for this camera before three collects (and uploads) the scene.
 const rowsFilled=fillParticleRows(camera);
 if(!renderer.renderLists||!renderer.sortObjects){
  drawPhaseTimings?.particleBatchMark('particle-context',{fallback:true,rowsFilled});
  const result=renderer.render(scene,camera);
  drawPhaseTimings?.particleBatchMark('particle-renderer-submit',{fallback:true,rewriteCalls:0,rewriteMs:0});
  return result;
 }
 const batches=context(renderer),list=renderer.renderLists.get(scene,0),sort=list.sort;batches.radianceProfile=radianceProfile;
 drawPhaseTimings?.particleBatchMark('particle-context',{fallback:false,rowsFilled});
 let rewriteCalls=0,rewriteMs=0,rowsSorted=0;
 try{list.sort=function(...args){rowsSorted+=adjustParticleRowDepth(this.transparent,camera);sort.apply(this,args);const started=drawPhaseTimings?performance.now():0;batches.rewrite(this.transparent,camera);if(drawPhaseTimings){rewriteCalls++;rewriteMs+=performance.now()-started;}};renderer.render(scene,camera);
  drawPhaseTimings?.particleBatchMark('particle-renderer-submit',{fallback:false,rewriteCalls,rewriteMs,particles:batches.stats.particles,callsSaved:batches.stats.callsSaved,runs:batches.stats.runs,rowsFilled,rowsSorted});}
 finally{list.sort=sort;for(const batch of batches.uploads)setSceneRadiance(batch.material,radianceProfile,false);batches.radianceProfile=null;drawPhaseTimings?.particleBatchMark('particle-restore');}
 batches.stats.rowsFilled=rowsFilled;batches.stats.rowsSorted=rowsSorted;
 if(renderer.info)renderer.info.particleBatches=batches.stats;
 return batches.stats;
}
