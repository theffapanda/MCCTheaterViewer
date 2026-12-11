import * as T from './three.module.js';
import {nativeForegroundProjection,projectionMatrix,radiansToDegrees} from './first-person-fov.mjs';
import {nativeFirstPersonModelList} from './native-first-person-partition.mjs';
import {depthSurfaceReport,webglDepthCapability} from './native-depth-surface.mjs';

// Retail 1802835D4: bind depth target 3 (18028360C), depth mode 0
// (180283618), then override_projection(true)/draw mask 0x100, followed by
// override_projection(false)/mask 0x200 (18028377C..37FB). This routine
// contains no depth clear. Keep the existing depth attachment and color.
// Target 3 is DXGI D32_FLOAT_S8X24_UINT, reversed Z (native-depth-surface.mjs);
// the viewer depth buffer is not that surface, so native near is applied as a
// MULTIPLIER of the actual viewer world near (relative ordering is preserved).
// Partition (native-first-person-partition.mjs): the LAST model of the native
// list [hands, weapon0, weapon1, representation body] is 0x200, the others 0x100.
// Native frame order (view render 180285378): albedo pass 180284D34 draws the
// FP list FIRST with depth writes (1802839AC -> 1802B4764 depth mode 0, masks
// 0x500/0x600), then world albedo; FP lighting 1802835D4(sil=0) at 1802859AB
// tests only (1802B47D8 mode 1); world transparents 180283B84 (1802A92EC mask 4);
// FP particles+transparents 1802835D4(sil=1) at 180285A93 (1802A92EC 0x804/0x1004).
// One forward pass with depth writes reproduces albedo depth + lighting test.
// World and FP share CULL_FRONT/FrontCCW=0 (state word 180968DC0 bits 2-3 = 2 in
// 1802B4764/1802B47D8/1802A92EC; 180279BEC copies the world camera and only
// scales FOV/near), so FP keeps the world material side.
// nativeOrder (opt-in) submits world opaque, FP opaque, world transparent, FP
// transparent; with shared depth it is pixel-equivalent wherever FP depth is
// nearer than world transparents, so it stays off by default (CPU cost).
const capabilityCache=new WeakMap();
export class FirstPersonForegroundPass {
 constructor(){
  this.camera=new T.PerspectiveCamera();this.unsquishedCamera=new T.PerspectiveCamera();
  this.roots=new Set();this.unsquishedRoots=new Set();this.bodyRoots=new Set();this.enabled=false;
  this.state={status:'inactive'};this.depthCapability=null;
 }
 // nativeModels: {hands, weapons:[...], body:{included|gate inputs, root?}}.
 // effects: first-person effect drawables; native draws them under the
 // squished projection (18028377C precedes the particle loop at 18028385C).
 configure({scene,worldCamera,worldProjection,roots=[],unsquishedRoots=[],nativeModels=null,effects=[],enabled=true,nativeOrder=globalThis.window?.HaloPrototype?.foregroundNativeOrder===true}){
  this.roots.clear();this.unsquishedRoots.clear();(this.bodyRoots??=new Set()).clear();this.enabled=false;this.nativeOrder=nativeOrder===true;
  if(!enabled||!worldCamera?.isPerspectiveCamera||!worldProjection){this.state={status:'inactive'};return this;}
  let partition=null;
  if(nativeModels){
   partition=nativeFirstPersonModelList(nativeModels);
   for(const entry of partition.entries)if(entry.rendered&&entry.root){this.roots.add(entry.root);if(!entry.squished)this.unsquishedRoots.add(entry.root);if(entry.kind==='body')this.bodyRoots.add(entry.root);}
   for(const root of effects)if(root)this.roots.add(root);
  }
  for(const root of roots)if(root)this.roots.add(root);
  for(const root of unsquishedRoots)if(root){this.roots.add(root);this.unsquishedRoots.add(root);}
  // A firing instance may mix first- and third-person layers. Classify the
  // individual drawable, never the complete shot group.
  // 1802B4180 walks each listed entry's child objects (object +0xC first child,
  // +8 next sibling) and passes the entry's 0x100/0x200 part flag (r14d) to them:
  // an attachment is drawn in the pass and projection of the root it hangs from.
  scene?.traverseVisible(object=>{
   if(object.userData?.nativeFirstPerson)this.roots.add(object);
   const parent=object.userData?.nativeAttachmentParent;
   if(parent&&this.roots.has(parent)){this.roots.add(object);if(this.unsquishedRoots.has(parent))this.unsquishedRoots.add(object);if(this.bodyRoots.has(parent))this.bodyRoots.add(object);}
  });
  this.enabled=[...this.roots].some(visibleInTree);
  if(!this.enabled){this.state={status:'inactive'};return this;}
  worldCamera.updateMatrixWorld(true);
  this.intended=nativeForegroundProjection(worldProjection);
  this.unsquishedIntended=nativeForegroundProjection(worldProjection,{squished:false});
  const actualWorld={...worldProjection,near:worldCamera.near,far:worldCamera.far};
  this.projection=nativeForegroundProjection(actualWorld);
  this.unsquishedProjection=nativeForegroundProjection(actualWorld,{squished:false});
  configureCamera(this.camera,worldCamera,this.projection);
  configureCamera(this.unsquishedCamera,worldCamera,this.unsquishedProjection);
  this.state={status:'configured',projectionSource:this.projection.source,
   depthPolicy:'preserve-shared-world-depth',clearsDepth:false,
   depthDomain:worldCamera.near===worldProjection.near&&worldCamera.far===worldProjection.far?'native-range':'viewer-world-range',
   nearMultiplier:this.projection.near/worldCamera.near,
   meshPartition:partition?{source:partition.source,resolved:partition.resolved,body:partition.body,
    entries:partition.entries.map(e=>({kind:e.kind,flag:e.flag,transparentFlag:e.transparentFlag,rendered:e.rendered}))}
    :{source:'explicit-fp-roots',resolved:false},
   depthSurface:this.surfaceReport(worldCamera.near,worldCamera.far),
   depthWrite:{native:'FP depth written in albedo pass (180284D34 -> 1802839AC -> 1802B4764 mode 0, masks 0x500/0x600); FP lighting pass tests only (1802837BB -> 1802B47D8 mode 1)',viewer:'single forward pass, material depthWrite unchanged',matched:false},
   cullSide:{native:'CULL_FRONT, FrontCounterClockwise=0 for world and FP (180968DC0 bits 2-3 = 2; decoder 1802AD398); FP camera = world camera with positive FOV/near scale (180279BEC)',viewer:'world material side unchanged'},
   submissionOrder:this.nativeOrder?'native-phased':'world-then-foreground',
   softParticles:'foreground-depth-reprojection-unresolved-disabled',
   roots:this.roots.size,draws:0,unsquishedDraws:0,parity:false};
  return this;
 }
 // One cached capability probe per renderer (three keeps the extension cache).
 probeDepthCapability(renderer){
  if(!renderer||typeof renderer!=='object')return this.depthCapability;
  let capability=capabilityCache.get(renderer);
  if(!capability){try{capability=webglDepthCapability(renderer);}catch(error){capability={representable:false,error:String(error?.message||error)};}capabilityCache.set(renderer,capability);}
  this.depthCapability=capability;
  if(this.state?.depthSurface)this.state.depthSurface=this.surfaceReport(this.state.depthSurface.viewer.near,this.state.depthSurface.viewer.far);
  return capability;
 }
 // Reused while inputs are unchanged: configure runs every presented frame.
 surfaceReport(near,far){
  const last=this.lastSurfaceReport;
  if(last&&last.webgl===this.depthCapability&&last.viewer.near===near&&last.viewer.far===far)return last;
  return this.lastSurfaceReport=depthSurfaceReport({capability:this.depthCapability,viewerNear:near,viewerFar:far});
 }
 // Lighting visibility must use the projection that submits this drawable.
 cameraFor(object,worldCamera){
  if(this.enabled)for(let root=object;root;root=root.parent)if(this.roots.has(root))return this.unsquishedRoots.has(root)?this.unsquishedCamera:this.camera;
  return worldCamera;
 }
 // Also use this scope for world depth captures: FP geometry must not be
 // captured with a world projection and later redrawn with a different FOV.
 withWorld(submit){
  if(!this.enabled)return submit();
  const saved=[];
  for(const root of this.roots){saved.push([root,root.visible]);root.visible=false;}
  try{return synchronous(submit());}finally{for(const [root,visible]of saved)root.visible=visible;}
 }
 // afterWorld: world transparents issued outside Three (native patchy fog, layer 2 of the
 // world transparent pass 180283B84) once the world is complete and before first person.
 // deferTransparent (motion blur active): native phased order without the FP transparent
 // phase. Native draws FP particles + transparents (1802835D4 sil=1 at 180285A93; tag_test
 // 1408DBCA0 dl=1 at 1408DB051) only after distortion_apply/motion blur (180285A63 ->
 // 180283F78 -> 18028D724; tag_test 1408DB01C), so the caller issues renderTransparent
 // after its blur. Native phases are also required for the blur alpha: the static clear
 // follows world opaque only, FP opaque writes inhibit alpha, world transparents blend alpha.
 render(scene,worldCamera,submit,afterWorld=null,{deferTransparent=false}={}){
  if(!this.enabled)return submit(worldCamera,'world');
  if(!this.nativeOrder&&!deferTransparent){
   const result=this.withWorld(()=>submit(worldCamera,'world'));
   afterWorld?.();
   this.drawForeground(scene,submit,false);
   if(this.unsquishedRoots.size)this.drawForeground(scene,submit,true);
   return result;
  }
  // 1802859AB (FP opaque) precedes 180285A2A (world transparents), which
  // precedes 180285A93 (FP particles + transparents).
  const result=this.withWorld(()=>withMaterialPhase(scene,false,()=>submit(worldCamera,'world-opaque')));
  this.drawForeground(scene,submit,false,false);
  if(this.unsquishedRoots.size)this.drawForeground(scene,submit,true,false);
  this.withWorld(()=>withMaterialPhase(scene,true,()=>submit(worldCamera,'world-transparent')));
  afterWorld?.();
  if(!deferTransparent)this.renderTransparent(scene,submit);
  return result;
 }
 // FP particles + transparents (native 180285A93), squished then unsquished.
 renderTransparent(scene,submit){
  if(!this.enabled)return;
  this.drawForeground(scene,submit,false,true);
  if(this.unsquishedRoots.size)this.drawForeground(scene,submit,true,true);
 }
 // Opt-in browser smoke evidence at Three's real GPU submission boundary.
 // Count part/material draws, not scene traversal candidates. Batched particle
 // meshes are identified by their material because batching replaces the root.
 withSubmissionAudit(renderer,submit){
  if(this.enabled)this.probeDepthCapability(renderer);
  if(!this.enabled||globalThis.window?.HaloPrototype?.foregroundAttribution!==true)return submit();
  const original=renderer.renderBufferDirect,pass=this;
  if(typeof original!=='function')return submit();
  const audit={worldCalls:0,foregroundCalls:0,foregroundParticleCalls:0,firstPersonWorldCalls:0,wrongProjectionCalls:0,roots:{}};
  this.state.submissions=audit;
  renderer.renderBufferDirect=function(camera,scene,geometry,material,object,group){
   const foreground=camera===pass.camera||camera===pass.unsquishedCamera;
   let root=null;for(let at=object;at;at=at.parent)if(pass.roots.has(at)){root=at;break;}
   if(foreground){audit.foregroundCalls++;if(material?.userData?.nativeUniforms)audit.foregroundParticleCalls++;}else audit.worldCalls++;
   if(root){const expected=pass.unsquishedRoots.has(root)?pass.unsquishedCamera:pass.camera;
    if(!foreground)audit.firstPersonWorldCalls++;if(camera!==expected)audit.wrongProjectionCalls++;
    const entry=audit.roots[root.id]??={name:root.name||null,firstPersonParticle:root.userData?.nativeFirstPerson===true,world:0,foreground:0};entry[foreground?'foreground':'world']++;
   }
   return original.call(this,camera,scene,geometry,material,object,group);
  };
  try{return synchronous(submit());}finally{renderer.renderBufferDirect=original;}
 }
 // transparent: null = every material, false = opaque only, true = transparent only.
 drawForeground(scene,submit,unsquished=false,transparent=null){
  const selected=new Set([...this.roots].filter(root=>this.unsquishedRoots.has(root)===unsquished&&visibleInTree(root)));
  if(!selected.size)return;
  const hidden=[],depth=[],phased=[],candidates=[];
  // A subtree that holds no foreground root (so nothing this pass draws) is hidden at its top node
  // instead of drawable by drawable: Three draws nothing below a hidden node either way, so the
  // pixels are the same while the walk visits only the roots' ancestor chains and their subtrees.
  // Ancestors of any root are still walked and hidden per drawable, exactly as before, so a root
  // nested under a drawable or under a root of the other projection keeps its old treatment.
  // HaloPrototype.foregroundDrawableWalk=true restores the per-drawable walk.
  let ancestors=null;
  if(globalThis.window?.HaloPrototype?.foregroundDrawableWalk!==true){ancestors=new Set();for(const root of this.roots)for(let at=root.parent;at;at=at.parent)ancestors.add(at);}
  const visit=(object,owner=null)=>{
   if(object.visible===false)return;
   if(this.roots.has(object))owner=object;
   if(ancestors&&!ancestors.has(object)&&(!owner||this.unsquishedRoots.has(owner)!==unsquished)){hidden.push([object,object.visible]);object.visible=false;return;}
   if(object.material){
   if(!owner||this.unsquishedRoots.has(owner)!==unsquished){hidden.push([object,object.visible]);object.visible=false;return;}
   if(object.isMesh||object.isSprite||object.isPoints||object.isLine)candidates.push(object);
   if(transparent!==null)hideOtherPhase(object,transparent,phased);
   // The captured world-depth texture has a different projection. Do not feed
   // it into the soft-particle equation as if it were foreground depth.
   const materials=object.material,array=Array.isArray(materials);
   for(let i=0;i<(array?materials.length:1);i++){
    const material=array?materials[i]:materials;
    const uniform=material?.userData?.nativeUniforms?.nativeDepthAvailable;
    if(uniform&&!depth.some(([u])=>u===uniform)){depth.push([uniform,uniform.value]);uniform.value=0;}
   }
   }
   // Hidden renderable parents suppress their entire subtree in Three. Carry
   // the nearest foreground root instead of searching ancestors for each mesh.
   const children=object.children;for(let i=0;i<children.length;i++)visit(children[i],owner);
  };
  visit(scene);
  try{
   // Phasing often leaves hands/weapons with no transparent drawables. Avoid
   // another full renderer collection/upload/sort for a pass with no output.
   // Inspect final material visibility: shared materials can be phased by a
   // later node. Keep arbitrary scene callbacks on the original submit path.
   if(scene.onBeforeRender===T.Object3D.prototype.onBeforeRender&&scene.onAfterRender===T.Object3D.prototype.onAfterRender){
    let drawable=false;
    for(const object of candidates){
     const materials=object.material;
     if(Array.isArray(materials)){for(let i=0;i<materials.length;i++)if(materials[i]?.visible!==false){drawable=true;break;}}
     else if(materials?.visible!==false)drawable=true;
     if(drawable)break;
    }
    if(!drawable){this.state.emptyPasses=(this.state.emptyPasses||0)+1;return;}
   }
   const phase=transparent===null?'':transparent?'-transparent':'-opaque';
   const result=synchronous(submit(unsquished?this.unsquishedCamera:this.camera,(unsquished?'foreground-unsquished':'foreground-squished')+phase));
   this.state.status='rendered';this.state.draws++;if(unsquished)this.state.unsquishedDraws++;
   return result;
  }finally{for(const material of phased)material.visible=true;for(const [uniform,value]of depth)uniform.value=value;for(const [object,visible]of hidden)object.visible=visible;}
 }
}
// Three skips invisible materials per draw group, so multi-material meshes split
// by class without rebuilding geometry. Only materials visible on entry change.
function hideOtherPhase(object,transparent,phased){
 for(const material of [].concat(object.material||[]))if(material&&material.visible!==false&&(material.transparent===true)!==transparent){material.visible=false;phased.push(material);}
}
function withMaterialPhase(scene,transparent,submit){
 const phased=[];
 scene.traverseVisible(object=>{if(object.material)hideOtherPhase(object,transparent,phased);});
 try{return synchronous(submit());}finally{for(const material of phased)material.visible=true;}
}
function visibleInTree(object){for(let at=object;at;at=at.parent)if(at.visible===false)return false;return true;}
function synchronous(value){if(value&&typeof value.then==='function')throw Error('Foreground visibility scope must be synchronous');return value;}
function configureCamera(camera,world,projection){
 camera.fov=radiansToDegrees(projection.fovY);camera.aspect=projection.aspect;camera.near=projection.near;camera.far=projection.far;
 camera.zoom=1;camera.view=null;camera.filmOffset=0;
 world.matrixWorld.decompose(camera.position,camera.quaternion,camera.scale);camera.up.copy(world.up);camera.updateMatrixWorld(true);
 camera.projectionMatrix.fromArray(projectionMatrix(projection));camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}
