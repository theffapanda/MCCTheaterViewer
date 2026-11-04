import * as T from './three.module.js';
import {renderParticleBatches} from './particle-batches.js';
import {updateAnimatedBounds} from './animated-bounds.js';

// v8: final image submission owns a synchronous, already-posed scene. Visibility
// and material overrides may change between its passes; transforms may not.
// Preparation/provisional renders deliberately remain outside this transaction.
const transformTransactions=new WeakMap();
export const transformTransactionStats={transactions:0,disabled:0,matrixUpdates:0,matrixReuses:0,boundsUpdates:0,boundsReuses:0,skeletonUpdates:0,skeletonReuses:0};
function restoreSkeletonToken(transaction){const info=transaction.info;if(info){if(transaction.infoOwn)info.haloWorldTransformTransaction=transaction.previousInfo;else delete info.haloWorldTransformTransaction;}}
function disableTransaction(transaction){if(!transaction.enabled)return;transaction.enabled=false;transaction.world.clear();transaction.bounds.clear();if(transaction.info)transaction.info.haloWorldTransformTransaction=null;transformTransactionStats.disabled++;
 // Later passes walk and update matrices again, exactly as without the transaction.
 const suspended=transaction.suspended;if(suspended){suspended.scene.matrixWorldAutoUpdate=suspended.value;transaction.suspended=null;}}
function ordinaryTransform(object){const update=object.updateMatrixWorld;return object.updateWorldMatrix===T.Object3D.prototype.updateWorldMatrix&&(update===T.Object3D.prototype.updateMatrixWorld||object.isSkinnedMesh&&update===T.SkinnedMesh.prototype.updateMatrixWorld||object.isCamera&&update===T.Camera.prototype.updateMatrixWorld)&&(!object.matrixAutoUpdate||object.updateMatrix===T.Object3D.prototype.updateMatrix)&&object.onBeforeRender===T.Object3D.prototype.onBeforeRender&&object.onAfterRender===T.Object3D.prototype.onAfterRender;}
function ordinarySubmission(object,transaction){
 if(!ordinaryTransform(object))return false;
 const skeleton=object.skeleton;
 if(skeleton&&skeleton.update!==T.Skeleton.prototype.update)return false;
 const materials=object.material;
 if(Array.isArray(materials)){for(let i=0;i<materials.length;i++)if(materials[i].onBeforeRender!==T.Material.prototype.onBeforeRender)return false;}
 else if(materials&&materials.onBeforeRender!==T.Material.prototype.onBeforeRender)return false;
 return true;
}
export function withWorldTransformTransaction(scene,submit,renderer){
 if(transformTransactions.has(scene))return submit();
 const info=renderer?.info;
 const transaction={enabled:true,world:new Set(),bounds:new Set(),posedSkeletons:new WeakSet(),info,infoOwn:!!info&&Object.hasOwn(info,'haloWorldTransformTransaction'),previousInfo:info?.haloWorldTransformTransaction,palette:{token:{},objects:new WeakSet(),skeletons:new WeakSet(),stats:transformTransactionStats}};
 // Unknown render callbacks can alter a later pass's transforms. The packaged
 // actor/effect paths use ordinary callbacks; unusual integrations retain the
 // exact existing per-pass update behavior.
 scene.traverseVisible(object=>{if(!ordinarySubmission(object,transaction))transaction.enabled=false;});
 if(info)info.haloWorldTransformTransaction=transaction.enabled?transaction.palette:null;
 transformTransactions.set(scene,transaction);transformTransactionStats.transactions++;if(!transaction.enabled)transformTransactionStats.disabled++;
 // Transforms are frozen for the whole submission, so update every visible matrix and skin bound
 // once here. With auto-update off, each later pass (renderVisibleWorld, particle depth, lighting
 // and Three's own scene update) reuses them instead of walking the scene again. Passes only hide
 // and restore objects (and show the static fallback map mesh) until the transaction ends.
 try{
  if(transaction.enabled&&scene.matrixWorldAutoUpdate){
   updateVisibleWorldMatrices(scene,initialUpdated);
   if(transaction.enabled){transaction.suspended={scene,value:scene.matrixWorldAutoUpdate};scene.matrixWorldAutoUpdate=false;}
  }
  const result=submit();if(result&&typeof result.then==='function')throw Error('World transform transaction must remain synchronous');return result;}
 finally{const suspended=transaction.suspended;if(suspended){scene.matrixWorldAutoUpdate=suspended.value;transaction.suspended=null;}initialUpdated.clear();restoreSkeletonToken(transaction);transformTransactions.delete(scene);}
}
const initialUpdated=new Set();
function worldUpdater(scene,updated){
 const transaction=transformTransactions.get(scene);
 const updateWorld=object=>{if(!object||updated.has(object))return;updateWorld(object.parent);
  // Secondary passes can reveal roots that the initial visible preflight did
  // not visit. Validate their material and skeleton callbacks before reuse too.
  if(transaction?.enabled&&!ordinarySubmission(object,transaction))disableTransaction(transaction);
  if(transaction?.enabled&&transaction.world.has(object)){updated.add(object);transformTransactionStats.matrixReuses++;return;}
  object.updateWorldMatrix(false,false);updated.add(object);
  if(transaction?.enabled){transaction.world.add(object);transformTransactionStats.matrixUpdates++;}
 };
 updateWorld.transaction=transaction;return updateWorld;
}
// Compile the actual opaque-mesh pass variants without drawing or changing its
// presented image. Restore bindings before awaiting shader completion.
export async function compileSceneMaterial(renderer,scene,camera,material,target){
 const replaced=[],previous=renderer.getRenderTarget(),viewport=renderer.getViewport(new T.Vector4()),scissor=renderer.getScissor(new T.Vector4()),scissorTest=renderer.getScissorTest();let pending;
 try{
  scene.traverse(object=>{if(!object.isMesh)return;const materials=Array.isArray(object.material)?object.material:[object.material];if(!materials.some(m=>m?.visible&&(!m.transparent||m.depthWrite)))return;replaced.push([object,object.material]);object.material=material;});
  renderer.setRenderTarget(target);pending=renderer.compileAsync(scene,camera);
 }finally{for(const [object,original]of replaced)object.material=original;renderer.setRenderTarget(previous);renderer.setViewport(viewport);renderer.setScissor(scissor);renderer.setScissorTest(scissorTest);}
 await pending;
}

// Matrix dependencies of rendered objects, without visiting hidden sprite pools.
// Skins still require all referenced bones, including bones outside their subtree.
function updateSkinBounds(object,updateWorld){
 const transaction=updateWorld.transaction;
 if(transaction?.enabled)transaction.palette.objects.add(object);
 if(transaction?.enabled&&transaction.bounds.has(object)){transformTransactionStats.boundsReuses++;return;}
 if(!transaction?.enabled||!transaction.posedSkeletons.has(object.skeleton)){
  for(const bone of object.skeleton.bones)updateWorld(bone);
  if(transaction?.enabled){transaction.posedSkeletons.add(object.skeleton);transaction.palette.skeletons.add(object.skeleton);}
 }
 if(object.bindMode===T.AttachedBindMode)object.bindMatrixInverse.copy(object.matrixWorld).invert();
 else if(object.bindMode===T.DetachedBindMode)object.bindMatrixInverse.copy(object.bindMatrix).invert();
 updateAnimatedBounds(object);
 if(transaction?.enabled){transaction.bounds.add(object);transformTransactionStats.boundsUpdates++;}
}
export function updateVisibleWorldMatrices(scene,updated=new Set()){
 updated.clear();
 const updateWorld=worldUpdater(scene,updated);
 scene.traverseVisible(object=>{updateWorld(object);if(object.isSkinnedMesh)updateSkinBounds(object,updateWorld);else if(object.updateMatrixWorld!==T.Object3D.prototype.updateMatrixWorld&&!object.isCamera)object.updateMatrixWorld(true);});
}
const effectFrustum=new T.Frustum(),effectProjection=new T.Matrix4(),effectSphere=new T.Sphere();
export function renderVisibleWorld(renderer,scene,camera,updated,{particleBatches=true,radianceProfile,drawPhaseTimings=null}={}){
 const worldAuto=scene.matrixWorldAutoUpdate;
 const hidden=[];
 drawPhaseTimings?.beginVisibleWorld();
 try{if(worldAuto)updateVisibleWorldMatrices(scene,updated);camera.updateMatrixWorld();effectFrustum.setFromProjectionMatrix(effectProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  drawPhaseTimings?.visibleWorldMark('visible-matrices-and-frustum',{worldAuto});
  scene.traverseVisible(object=>{const bound=object.geometry?.userData.effectSphere;if(bound&&!effectFrustum.intersectsSphere(effectSphere.copy(bound).applyMatrix4(object.matrixWorld))){hidden.push(object);object.visible=false;}});
  drawPhaseTimings?.visibleWorldMark('visible-effect-cull',{culledObjects:hidden.length});
  scene.matrixWorldAutoUpdate=false;if(particleBatches)renderParticleBatches(renderer,scene,camera,radianceProfile,drawPhaseTimings);else renderer.render(scene,camera);
  drawPhaseTimings?.visibleWorldMark('visible-render-submit',{particleBatches});}
 finally{scene.matrixWorldAutoUpdate=worldAuto;for(const object of hidden)object.visible=true;drawPhaseTimings?.visibleWorldMark('visible-restore');}
}

// Source-geometry depth input for the native particle soft-intersection equation.
export class NativeParticleDepth {
 constructor(renderer,scene,camera,mapMesh){Object.assign(this,{renderer,scene,camera,mapMesh});this.material=new T.MeshDepthMaterial({side:T.DoubleSide});this.frustum=new T.Frustum();this.projection=new T.Matrix4();this.size=new T.Vector2();this.hidden=[];this.materials=[];this.updated=new Set();this.uniforms=new Set();this.consolidated=[];}
 ensureTarget(){const size=this.renderer.getDrawingBufferSize(this.size);if(!this.target||this.target.width!==size.x||this.target.height!==size.y){this.target?.dispose();this.target=new T.WebGLRenderTarget(size.x,size.y);this.target.depthTexture=new T.DepthTexture(size.x,size.y,T.UnsignedIntType);}return size;}
 async prepare(){
  this.ensureTarget();
  // P proposal: capture() overrides every opaque mesh with this one depth
  // material, so its programs differ only by object variant (plain, skinned,
  // instanced) plus scene light/target state. Objects created later (death
  // window rigs, dropped weapons, corpses) otherwise compile and reflect their
  // variant synchronously inside the first capture (~0.76 s on Construct). Add
  // hidden-from-presentation stand-ins to the real scene for this compile only,
  // so lights/target parameters match, then reflect the completed programs.
  const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(new Float32Array(9),3));
  const skinGeometry=geometry.clone();skinGeometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(12),4));skinGeometry.setAttribute('skinWeight',new T.Float32BufferAttribute(new Float32Array(12),4));
  const stand=new T.Group(),bone=new T.Bone(),skinned=new T.SkinnedMesh(skinGeometry,this.material);skinned.add(bone);skinned.bind(new T.Skeleton([bone]));
  stand.add(new T.Mesh(geometry,this.material),skinned,new T.InstancedMesh(geometry,this.material,1));
  for(const o of stand.children)o.frustumCulled=false;
  this.scene.add(stand);
  try{await compileSceneMaterial(this.renderer,this.scene,this.camera,this.material,this.target);}
  finally{stand.removeFromParent();skinned.skeleton.dispose();geometry.dispose();skinGeometry.dispose();}
  // Reflect now (completion already awaited) so first use issues no blocking
  // link-status/info-log query; same as NativeWorldPass.prepareVariants.
  for(const program of this.renderer.properties.get(this.material).programs?.values()||[])if(program.program){program.getUniforms();program.getAttributes();}
 }
 capture(){
  const {hidden,materials,updated,uniforms,consolidated}=this;hidden.length=materials.length=consolidated.length=0;updated.clear();uniforms.clear();
  const updateWorld=worldUpdater(this.scene,updated);
  this.camera.updateMatrixWorld();this.frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse));
  // Hidden particle pools cannot consume scene depth. Gather visible consumers
  // before hiding transparent geometry, and render the pass only when needed.
   const visibleConsumer=object=>{updateWorld(object);if(object.isSkinnedMesh)updateSkinBounds(object,updateWorld);return object.frustumCulled===false||(object.isSprite?this.frustum.intersectsSprite(object):this.frustum.intersectsObject(object));};
   this.scene.traverseVisible(object=>{
    const material=object.material,list=Array.isArray(material)?material:null;
    if((material&&(list?list.every(m=>m.transparent&&!m.depthWrite):material.transparent&&!material.depthWrite))||object.userData.nativeParticleGroup)hidden.push(object);
    if(!material)return;
    if(!list){if(material.userData.nativeUniforms&&material.userData.nativeDepthConsumer!==false&&visibleConsumer(object))materials.push(material);return;}
    // Multi-material meshes share one transform and one camera bound. Preserve
    // every consuming material while testing that bound only once per object.
    let inside;
    for(const m of list)if(m.userData.nativeUniforms&&m.userData.nativeDepthConsumer!==false){if(inside===undefined)inside=visibleConsumer(object);if(inside)materials.push(m);}
   });
  if(!materials.length)return;
  const size=this.ensureTarget();
  const override=this.scene.overrideMaterial,previous=this.renderer.getRenderTarget(),mapVisible=this.mapMesh.visible,autoClear=this.renderer.autoClear,worldAuto=this.scene.matrixWorldAutoUpdate;
  for(const object of hidden)object.visible=false;
  try{this.mapMesh.visible=true;
   // Override depth uses one shader for every opaque group. Collapse only
   // complete visible index coverage; authored subset groups stay intact.
   this.scene.traverseVisible(object=>{
    if(!object.isMesh||!Array.isArray(object.material)||object.material.some(m=>!m.visible))return;
    let end=0;const complete=object.geometry.groups.every(g=>{const contiguous=g.start===end;end=g.start+g.count;return contiguous;})&&end===(object.geometry.index?.count??object.geometry.attributes.position.count);
    if(complete){consolidated.push([object,object.material]);object.material=this.material;}
   });
   if(worldAuto){this.scene.traverseVisible(object=>{updateWorld(object);if(object.isSkinnedMesh)updateSkinBounds(object,updateWorld);else if(object.updateMatrixWorld!==T.Object3D.prototype.updateMatrixWorld&&!object.isCamera)object.updateMatrixWorld(true);});}
   this.scene.matrixWorldAutoUpdate=false;this.scene.overrideMaterial=this.material;this.renderer.setRenderTarget(this.target);this.renderer.autoClear=true;this.renderer.render(this.scene,this.camera);}
  finally{for(const [object,material]of consolidated)object.material=material;this.scene.matrixWorldAutoUpdate=worldAuto;this.renderer.setRenderTarget(previous);this.renderer.autoClear=autoClear;this.scene.overrideMaterial=override;this.mapMesh.visible=mapVisible;for(const object of hidden)object.visible=true;}
  for(const material of materials){const u=material.userData.nativeUniforms;if(uniforms.has(u))continue;uniforms.add(u);u.nativeSceneDepth.value=this.target.depthTexture;u.nativeDepthAvailable.value=1;u.nativeResolution.value.copy(size);u.nativeCameraRange.value.set(this.camera.near,this.camera.far);}
 }
 dispose(){this.target?.dispose();this.material.dispose();}
}
