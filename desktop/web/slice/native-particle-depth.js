import * as T from './three.module.js';
import {renderParticleBatches} from './particle-batches.js';
import {fillParticleRows} from './particle-rows.js';
import {updateAnimatedBounds} from './animated-bounds.js';

// v8: final image submission owns a synchronous, already-posed scene. Visibility
// and material overrides may change between its passes; transforms may not.
// Preparation/provisional renders deliberately remain outside this transaction.
const transformTransactions=new WeakMap();
export const transformTransactionStats={transactions:0,disabled:0,matrixUpdates:0,matrixReuses:0,boundsUpdates:0,boundsReuses:0,skeletonUpdates:0,skeletonReuses:0,effectCandidateWalks:0,effectCandidateReuses:0};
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
 // The initial matrix update below visits the same visible objects (plus referenced bones) and
 // its updater applies the same callback check to each before reusing anything, disabling the
 // transaction on the first unusual one. A separate preflight walk is needed only when that
 // update will not run. HaloPrototype.transactionPreflightWalk=true restores the extra walk.
 if(!scene.matrixWorldAutoUpdate||globalThis.window?.HaloPrototype?.transactionPreflightWalk===true)scene.traverseVisible(object=>{if(!ordinarySubmission(object,transaction))transaction.enabled=false;});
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
 const mxp=globalThis.window?.HaloPrototype?.matrixProbe===true,tb=mxp?performance.now():0;updateAnimatedBounds(object);
 if(mxp){const P=globalThis.__h3OverlayParts??(globalThis.__h3OverlayParts={}),e=P['mx:bounds']??(P['mx:bounds']=[0,0,0]);e[1]+=performance.now()-tb;const sk=P.__mxSk??(P.__mxSk=new Set());sk.add(object.skeleton);const c=P['mx:n:skeletons']??(P['mx:n:skeletons']=[0,0,0]);c[1]=sk.size;}
 if(transaction?.enabled){transaction.bounds.add(object);transformTransactionStats.boundsUpdates++;}
}
export function updateVisibleWorldMatrices(scene,updated=new Set()){
 updated.clear();
 const updateWorld=worldUpdater(scene,updated);
 // Diagnostic (HaloPrototype.matrixProbe, 12-12): parts and counts of the initial update into globalThis.__h3OverlayParts ('mx:*').
 if(globalThis.window?.HaloPrototype?.matrixProbe===true&&scene.isScene){
  const P=globalThis.__h3OverlayParts??(globalThis.__h3OverlayParts={}),add=(k,v)=>{const e=P['mx:'+k]??(P['mx:'+k]=[0,0,0]);e[0]++;e[1]+=v;};
  let tWalk=0,tObj=0,tSkin=0,tCustom=0,nObj=0,nSkin=0,nCustom=0,nStatic=0;const t0=performance.now(),before=updated.size;
  scene.traverseVisible(object=>{nObj++;if(object.matrixAutoUpdate===false)nStatic++;let t=performance.now();updateWorld(object);let t2=performance.now();tObj+=t2-t;
   if(object.isSkinnedMesh){nSkin++;updateSkinBounds(object,updateWorld);tSkin+=performance.now()-t2;}else if(object.updateMatrixWorld!==T.Object3D.prototype.updateMatrixWorld&&!object.isCamera){nCustom++;object.updateMatrixWorld(true);tCustom+=performance.now()-t2;}});
  const total=performance.now()-t0;add('total',total);add('objects',tObj);add('skins',tSkin);add('custom',tCustom);add('walk+timers',total-tObj-tSkin-tCustom);add('n:visible',nObj);add('n:static',nStatic);add('n:skinned',nSkin);add('n:custom',nCustom);add('n:updated',updated.size-before);
  return;
 }
 scene.traverseVisible(object=>{updateWorld(object);if(object.isSkinnedMesh)updateSkinBounds(object,updateWorld);else if(object.updateMatrixWorld!==T.Object3D.prototype.updateMatrixWorld&&!object.isCamera)object.updateMatrixWorld(true);});
}
const effectFrustum=new T.Frustum(),effectProjection=new T.Matrix4(),effectSphere=new T.Sphere();
// The effect-bounded drawables (dynamic-effect-geometry.js effectSphere) of one world transform
// transaction. Every pass of the transaction used to find them with its own full visible walk
// (six to nine per first-person frame). Passes only hide and restore objects between submits, so
// the objects the first pass's walk finds are the objects every later pass's walk would find;
// each pass still tests its own camera's frustum and skips objects another pass has hidden. A
// candidate under an ancestor a pass hid is hidden and restored to its own visible state, which
// is what it was. HaloPrototype.effectCullWalk=true restores the per-pass walk.
function effectCullCandidates(scene){
 const transaction=transformTransactions.get(scene);
 if(!transaction?.enabled||globalThis.window?.HaloPrototype?.effectCullWalk===true)return null;
 let candidates=transaction.effectCandidates;
 if(candidates){transformTransactionStats.effectCandidateReuses++;return candidates;}
 candidates=transaction.effectCandidates=[];
 scene.traverseVisible(object=>{if(object.geometry?.userData.effectSphere)candidates.push(object);});
 transformTransactionStats.effectCandidateWalks++;
 return candidates;
}
// renderList(list,camera): called on three's render list after its sort and before the particle batch rewrite
// (object-pass-replay: the record render empties the transparent lists, a replayed view empties the opaque one).
// effectCull=false skips the effect-sphere cull (the record render sees every effect object).
export function renderVisibleWorld(renderer,scene,camera,updated,{particleBatches=true,radianceProfile,drawPhaseTimings=null,renderList=null,effectCull=true}={}){
 const worldAuto=scene.matrixWorldAutoUpdate;
 const hidden=[];
 const list=renderList&&renderer.renderLists?renderer.renderLists.get(scene,0):null,listSort=list?list.sort:null;
 if(list)list.sort=function(...args){listSort.apply(this,args);renderList(this,camera);};
 drawPhaseTimings?.beginVisibleWorld();const vT=drawPhaseTimings?performance.now():0;const vAcc=(k,t)=>{const p=globalThis.__h3OverlayParts??(globalThis.__h3OverlayParts={}),e=p[k]??(p[k]=[0,0,0]);e[0]++;const now=performance.now();e[1]+=now-t;return now;};let vT2=vT;
 try{if(worldAuto)updateVisibleWorldMatrices(scene,updated);camera.updateMatrixWorld();effectFrustum.setFromProjectionMatrix(effectProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  drawPhaseTimings?.visibleWorldMark('visible-matrices-and-frustum',{worldAuto});if(vT)vT2=vAcc('vis:matrices',vT2);
  const cull=object=>{const bound=object.geometry?.userData.effectSphere;if(bound&&!effectFrustum.intersectsSphere(effectSphere.copy(bound).applyMatrix4(object.matrixWorld))){hidden.push(object);object.visible=false;}};
  const candidates=effectCull?effectCullCandidates(scene):[];
  if(candidates){for(let i=0;i<candidates.length;i++){const object=candidates[i];if(object.visible!==false)cull(object);}}
  else scene.traverseVisible(cull);
  drawPhaseTimings?.visibleWorldMark('visible-effect-cull',{culledObjects:hidden.length});if(vT)vT2=vAcc('vis:cull',vT2);
  scene.matrixWorldAutoUpdate=false;if(drawPhaseTimings)globalThis.__h3RenderStart=performance.now();if(particleBatches)renderParticleBatches(renderer,scene,camera,radianceProfile,drawPhaseTimings);else{fillParticleRows(camera);renderer.render(scene,camera);}
  drawPhaseTimings?.visibleWorldMark('visible-render-submit',{particleBatches});}
 finally{if(list)list.sort=listSort;scene.matrixWorldAutoUpdate=worldAuto;for(const object of hidden)object.visible=true;drawPhaseTimings?.visibleWorldMark('visible-restore');}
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
 capture(shared=null){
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
  if(shared){this.adoptShared(shared);return;}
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
 // Authored worlds: the soft-intersection depth is the frame's own opaque depth (authored map
 // and the actor geometry pass), copied before the world's objects and effects are drawn into
 // the same attachment. The stand-in map mesh closes recesses and openings the authored map
 // leaves open; fading against it erased a glow along the stand-in's flat faces and left
 // hard-edged patches. An attachment cannot be sampled while it is bound, hence the copy.
 adoptShared({gl,framebuffer,width,height}){
  const read=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.READ_FRAMEBUFFER_BINDING),draw=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DRAW_FRAMEBUFFER_BINDING),scissor=(globalThis.HaloLocalScene?.glIsEnabled??((g,c)=>g.isEnabled(c)))(gl,gl.SCISSOR_TEST);
  let s=this.shared;
  try{
   gl.bindFramebuffer(gl.READ_FRAMEBUFFER,framebuffer);
   // A depth blit needs the identical format; read it from the source attachment.
   // The three attachment queries are synchronous GPU-process round trips (1.1 ms per
   // frame in the 11-09 first-person profile). A frame target keeps its depth format for
   // as long as its framebuffer object and size stay the same, so ask once per target.
   const known=(this.sharedFormats??=new WeakMap()).get(framebuffer);
   let format,stencil;
   if(known&&known.gl===gl&&known.width===width&&known.height===height&&globalThis.window?.HaloPrototype?.sceneDepthFormatCache!==false){format=known.format;stencil=known.stencil;}
   else{
    const floating=gl.getFramebufferAttachmentParameter(gl.READ_FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE)===gl.FLOAT,bits=gl.getFramebufferAttachmentParameter(gl.READ_FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE);
    stencil=gl.getFramebufferAttachmentParameter(gl.READ_FRAMEBUFFER,gl.STENCIL_ATTACHMENT,gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE)!==gl.NONE;
    format=floating?(stencil?gl.DEPTH32F_STENCIL8:gl.DEPTH_COMPONENT32F):bits===16?gl.DEPTH_COMPONENT16:stencil?gl.DEPTH24_STENCIL8:gl.DEPTH_COMPONENT24;
    this.sharedFormats.set(framebuffer,{gl,width,height,format,stencil});
   }
   // Size-keyed (11-20): the copy of the other size (tiles at cell size vs the presentation) waits in sharedSets.
   if(s&&(s.gl!==gl||s.width!==width||s.height!==height||s.format!==format)){const sets=this.sharedSets??=[];if(!sets.includes(s))sets.push(s);const hit=sets.find(x=>x.gl===gl&&x.width===width&&x.height===height&&x.format===format);
    if(hit){s=this.shared=hit;}else{while(sets.length>1){const e=sets.shift();if(e!==s){e.gl.deleteFramebuffer(e.target);e.gl.deleteTexture(e.texture);e.view.dispose();}}s=null;}}
   if(!s||s.gl!==gl||s.width!==width||s.height!==height||s.format!==format){
    this.shared=null;
    const bound=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.TEXTURE_BINDING_2D),texture=gl.createTexture(),target=gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D,texture);gl.texStorage2D(gl.TEXTURE_2D,1,format,width,height);
    for(const [name,value]of [[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,name,value);
    gl.bindTexture(gl.TEXTURE_2D,bound);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,target);gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER,stencil?gl.DEPTH_STENCIL_ATTACHMENT:gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,texture,0);gl.drawBuffers([gl.NONE]);
    if(gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE){gl.deleteFramebuffer(target);gl.deleteTexture(texture);throw Error('Particle scene depth copy unavailable');}
    s=this.shared={gl,width,height,format,texture,target,view:new T.ExternalTexture(texture),size:new T.Vector2(width,height)};
   }
   gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,s.target);gl.disable(gl.SCISSOR_TEST);
   gl.blitFramebuffer(0,0,width,height,0,0,width,height,gl.DEPTH_BUFFER_BIT,gl.NEAREST);
  }finally{gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,draw);if(scissor)gl.enable(gl.SCISSOR_TEST);}
  const {materials,uniforms}=this;
  for(const material of materials){const u=material.userData.nativeUniforms;if(uniforms.has(u))continue;uniforms.add(u);u.nativeSceneDepth.value=s.view;u.nativeDepthAvailable.value=1;u.nativeResolution.value.copy(s.size);u.nativeCameraRange.value.set(this.camera.near,this.camera.far);}
 }
 disposeShared(){const all=new Set([this.shared,...(this.sharedSets||[])].filter(Boolean));this.shared=null;this.sharedSets=[];for(const s of all){s.gl.deleteFramebuffer(s.target);s.gl.deleteTexture(s.texture);s.view.dispose();}}
 dispose(){this.disposeShared();this.target?.dispose();this.material.dispose();}
}
