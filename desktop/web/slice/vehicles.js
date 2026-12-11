import * as T from './three.module.js';
import {registerLightingSubject} from './lighting-subject-registry.js';
import {loadWorldModels,worldModel,GroundWeaponCanvas} from './ground-weapons.js';
import {createVehicleDeformer} from './vehicle-deformation.js';
const base=new URL('../animated/interactions/',import.meta.url);
const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
// Coalesce only opaque rest-pose triangles. Authored glass, decals and lamps
// retain their source meshes and group order for Three's transparent sorting.
// The original complete meshes remain private to the node deformer.
export function mergeStaticVehicleMeshes(root,isOpaque=material=>!material.transparent&&material.depthWrite!==false&&material.blending===T.NormalBlending){
 const sources=root.children,materials=sources[0]?.material;
 if(sources.length<2||!Array.isArray(materials)||!materials.length)return null;
 const opaque=materials.map(isOpaque);if(!opaque.some(Boolean))return null;
 const first=sources[0].geometry,names=Object.keys(first?.attributes||{});
 if(!first?.index||!names.includes('position'))return null;
 let vertices=0,indices=0;
 const offsets=[],counts=new Uint32Array(materials.length);
 for(const mesh of sources){
  if(!mesh.isMesh||mesh.material!==materials||mesh.renderOrder!==0||mesh.position.lengthSq()!==0||mesh.quaternion.x!==0||mesh.quaternion.y!==0||mesh.quaternion.z!==0||mesh.quaternion.w!==1||mesh.scale.x!==1||mesh.scale.y!==1||mesh.scale.z!==1)return null;
  const g=mesh.geometry;if(!g?.index||names.length!==Object.keys(g.attributes).length||names.some(name=>{const a=g.getAttribute(name),b=first.getAttribute(name);return !a||a.itemSize!==b.itemSize||a.normalized!==b.normalized||a.array.constructor!==b.array.constructor;}))return null;
  offsets.push(vertices);vertices+=g.getAttribute('position').count;
  for(const group of g.groups){if(!Number.isInteger(group.materialIndex)||group.materialIndex<0||group.materialIndex>=materials.length||group.start<0||group.count<0||group.start+group.count>g.index.count)return null;if(opaque[group.materialIndex]){counts[group.materialIndex]+=group.count;indices+=group.count;}}
 }
 if(!indices)return null;
 const merged=new T.BufferGeometry();
 for(const name of names){const firstAttribute=first.getAttribute(name),array=new firstAttribute.array.constructor(vertices*firstAttribute.itemSize);let at=0;
  for(const mesh of sources){const values=mesh.geometry.getAttribute(name).array;array.set(values,at);at+=values.length;}
  merged.setAttribute(name,new T.BufferAttribute(array,firstAttribute.itemSize,firstAttribute.normalized));
 }
 const index=new Uint32Array(indices),cursor=new Uint32Array(materials.length);let start=0;
 for(let material=0;material<materials.length;material++){cursor[material]=start;if(counts[material])merged.addGroup(start,counts[material],material);start+=counts[material];}
 sources.forEach((mesh,i)=>{const source=mesh.geometry.index.array;for(const group of mesh.geometry.groups){if(!opaque[group.materialIndex])continue;let at=cursor[group.materialIndex];for(let j=group.start,end=j+group.count;j<end;j++)index[at++]=source[j]+offsets[i];cursor[group.materialIndex]=at;}});
 merged.setIndex(new T.BufferAttribute(index,1));merged.computeBoundingSphere();merged.userData.nativeImmutableLayout=true;
 if(sources.every(mesh=>mesh.geometry.userData.nativeSourceMeshes))merged.userData.nativeSourceMeshes=sources.flatMap((mesh,i)=>mesh.geometry.userData.nativeSourceMeshes.map(s=>({...s,offset:s.offset+offsets[i]})));
 const rest=new T.Group();
 for(const source of sources){
  const transparent=source.geometry.groups.filter(group=>!opaque[group.materialIndex]);if(!transparent.length)continue;
  // Share immutable attributes/index with the source, but retain only its
  // translucent draw groups. The full source geometry is never modified.
  const geometry=new T.BufferGeometry();for(const name of names)geometry.setAttribute(name,source.geometry.getAttribute(name));geometry.setIndex(source.geometry.index);
  for(const group of transparent)geometry.addGroup(group.start,group.count,group.materialIndex);
  geometry.boundingSphere=source.geometry.boundingSphere;geometry.boundingBox=source.geometry.boundingBox;geometry.userData.nativeImmutableLayout=true;geometry.userData.nativeSourceMeshes=source.geometry.userData.nativeSourceMeshes;
  const mesh=new T.Mesh(geometry,materials);mesh.renderOrder=source.renderOrder;rest.add(mesh);
 }
 rest.add(new T.Mesh(merged,materials));return rest;
}
export function recordedSeatEdges(timeline){
 const events=new Map(),unitParents=new Map();
 if(!Array.isArray(timeline?.vehicles)||!Array.isArray(timeline?.transitions))return events;
 const active=(datum,key)=>timeline.vehicles.find(v=>v.datum===datum&&before(v.start,key)&&(!v.end||!before(v.end,key)));
 for(const row of timeline.transitions){
  if(row.kind!=='unit-parent-state')continue;
  const previous=unitParents.get(row.unitDatum)??null,current=row.vehicleDatum?{datum:row.vehicleDatum,seat:row.seat}:null;
  if(previous?.datum!==current?.datum||previous?.seat!==current?.seat){
   for(const parent of [previous,current]){
    if(parent?.seat!==0)continue;
    const vehicle=active(parent.datum,row.key);if(!vehicle)continue;
    if(!events.has(vehicle.id))events.set(vehicle.id,[]);
    events.get(vehicle.id).push({key:row.key,kind:parent===current?'entry':'exit',sourceBit:row.sourceBit,source:'recorded-unit-parent-state'});
   }
  }
  if(current)unitParents.set(row.unitDatum,current);else unitParents.delete(row.unitDatum);
 }
 return events;
}
export class Vehicles {
 constructor(scene,refresh=()=>{},source=window.HaloInteractionAssets??(window.HaloHost||window.parent).HaloInteractionAssets,timeline=window.HALO_REPLAY?.vehicles??(window.HaloHost||window.parent).HALO_REPLAY?.vehicles){
  this.group=new T.Group();this.group.name='Recorded vehicles';scene.add(this.group);
  this.group.vehicleController=this;
  // Keep enough private, shader-ready clones for the film's peak concurrent
  // use of each selection. Hidden holders participate in preparation, not draws.
  this.warmup=new T.Group();this.warmup.name='Recorded vehicle source variants';this.warmup.visible=false;scene.add(this.warmup);
  this.instances=new Map();this.inactiveInstances=new Map();this.templates=new Map();this.variantSources=new Map();this.ready=false;this.stats={visible:0,pending:true};this.timeline=timeline;
  this.source=source;
  this.animationEvents=recordedSeatEdges(timeline);
  const ids=new Set(timeline?.vehicles?.map(v=>v.renderModelTagId)||[]),entries=[...ids].filter(id=>source?.assets[id]).map(id=>({key:String(id),tagPath:source.models.find(m=>m.render?.id===id)?.render.name,file:source.assets[id].file}));
  this.promise=loadWorldModels(entries,base).then(async assets=>{for(const p of assets.textures.values())p.value=await p;this.assets=assets;this.ready=true;refresh();}).catch(e=>{this.error=e.message;refresh();});
 }
 selectionKey(state){return state.modelTagId+':'+state.selection.variant+':'+state.selection.sections.join(',');}
 ensureTemplate(state,d){
  const key=this.selectionKey(state);
  if(!this.templates.has(key)){
   const sections=new Set(state.selection.sections),selected=d.meshes.filter(m=>sections.has(m.index)),original=worldModel(this.assets,{...d,meshes:selected});
   const template=window.HaloPrototype?.vehicleGeometryMerge===false?original:new T.Group();
   if(template!==original){template.add(original);template.userData.vehicleMergeCandidate=true;}
   template.userData.source=d.provenance;this.templates.set(key,template);this.variantSources.set(key,{model:d,meshes:selected});
  }
  return key;
 }
 createInstance(key){
  const instance=this.templates.get(key).clone(true),materials=new Map();
  instance.traverse(o=>{if(o.material)o.material=[].concat(o.material).map(m=>{if(!materials.has(m))materials.set(m,m.clone());return materials.get(m);});});
  if(instance.userData.vehicleMergeCandidate){instance.userData.vehicleSourceRoot=instance.children[0];if(instance.userData.vehicleMerged){instance.userData.vehicleStaticMesh=instance.children[1];instance.userData.vehicleSourceRoot.visible=false;}}
  // Private deformed geometry must exist during the full-scene prewarm, even
  // while its original meshes are hidden behind the merged rest-pose draw.
  // The retained instance and exact shader variant are then reused at first pose.
  const variant=this.variantSources.get(key);
  if(variant?.model.bones?.length){const bindNodes=variant.model.bones.map(n=>({name:n.name,parent:n.parent,translation:n.position,rotation:n.rotation,scale:n.scale[0]}));
   instance.userData.vehicleDeformer=createVehicleDeformer(instance.userData.vehicleSourceRoot||instance,variant.model,variant.meshes,{bindNodes});}
  instance.userData.selectionKey=key;return instance;
 }
 // Called after authored material queries are loaded and bound, before world
 // shader preparation. The template owns shared immutable rest geometry; every
 // retained instance keeps its own cloned material array and deformed source.
 finalizeStaticMerges(lighting){
  if(window.HaloPrototype?.vehicleGeometryMerge===false)return;
  const opaque=material=>{
   if(material.transparent||material.depthWrite===false||material.blending!==T.NormalBlending)return false;
   if(!lighting)return true;
   if(lighting.status?.state!=='ready')return false;
   const source=material.userData?.nativeMaterial,binding=source&&lighting.queries?.material(source.model,source.index,source.name);
   if(!binding)return false;
   const blend=binding.categories?.find(category=>category.name==='blend_mode')?.value;
   return blend!==undefined&&!['alpha_blend','pre_multiplied_alpha','additive'].includes(blend);
  };
  for(const [key,template]of this.templates){
   if(!template.userData.vehicleMergeCandidate||template.userData.vehicleMerged)continue;
   const rest=mergeStaticVehicleMeshes(template.children[0],opaque);if(!rest)continue;
   rest.name='Opaque vehicle rest and source-order translucent groups';template.add(rest);template.userData.vehicleMerged=true;
   const retained=[...this.instances.values(),...this.inactiveInstances.values()].flat().filter(instance=>instance.userData.selectionKey===key);
   for(const instance of retained){
    const sourceRoot=instance.children[0],staticRoot=rest.clone(true),materials=sourceRoot.children[0]?.material;
    staticRoot.traverse(mesh=>{if(mesh.isMesh)mesh.material=materials;});instance.add(staticRoot);
    instance.userData.vehicleSourceRoot=sourceRoot;instance.userData.vehicleStaticMesh=staticRoot;
    const posed=!!instance.userData.vehicleClip;sourceRoot.visible=posed;staticRoot.visible=!posed;
   }
  }
 }
 // The film's model-region changes determine its render selection variants.
 // Sample only those boundaries plus first placement, then retain their exact
 // private material clones for the initial full-scene shader/texture pass.
 prewarm(){
  if(this.prewarmed)return;
  const sampler=(window.HaloHost||window.parent)?.HaloVisibleVehicleTimeline??window.HaloVisibleVehicleTimeline;
  if(!sampler?.sample||sampler.mapSha256&&sampler.mapSha256!==this.source?.mapSha256)return;
  const keys=new Map();
  for(const vehicle of this.timeline?.vehicles||[]){
   const add=key=>{if(Array.isArray(key)&&Number.isFinite(key[0]))keys.set(key.join(':'),key);};
   add(vehicle.start);
   let hasPosition=!!vehicle.scenarioPlacement;
   for(const state of vehicle.states||[]){
    if(state.position){
     const usable=!state.position.saturated&&state.position.xyz?.every(Number.isFinite);
     if(usable&&!hasPosition)add(state.key);
     hasPosition=usable;
    }
    if(state.modelRegions||state.parent!==undefined||state.attachment)add(state.key);
   }
  }
  const peaks=new Map();
  for(const key of keys.values()){
   const concurrent=new Map();
   for(const state of sampler.sample(key[0],key[1]).instances||[]){
    const d=this.assets.models.get(String(state.modelTagId));
    if(!d||d.sourceMapSha256!==state.mapSha256||d.worldBindVersion!==2||d.vertexSpace!=='model-bind')continue;
    const selectionKey=this.ensureTemplate(state,d);
    concurrent.set(selectionKey,(concurrent.get(selectionKey)??0)+1);
   }
   for(const [selectionKey,count]of concurrent)peaks.set(selectionKey,Math.max(peaks.get(selectionKey)??0,count));
  }
  for(const [selectionKey,peak]of peaks){
   const pool=this.inactiveInstances.get(selectionKey)??[];
   const active=[...this.instances.values()].filter(instance=>instance.userData.selectionKey===selectionKey).length;
   while(pool.length+active<peak){const instance=this.createInstance(selectionKey);this.warmup.add(instance);pool.push(instance);}
   this.inactiveInstances.set(selectionKey,pool);
  }
  this.prewarmed=true;this.prewarmStatus={sampledBoundaries:keys.size,variants:peaks.size,retainedInstances:[...peaks.values()].reduce((sum,count)=>sum+count,0),peakConcurrentByVariant:Object.fromEntries(peaks)};
 }
 async prepare(){await this.promise;if(this.error)throw Error(this.error);this.prewarm();}
 update(frame,{nativeStrict=false}={}){
  const active=new Set(),unsupported=[...(frame?.unsupported||[])];
  // drawPhaseTimings: split into globalThis.__h3OverlayParts 'veh-*' (replay-overlays 'vehicles' is this whole call).
  const partOn=window.HaloPrototype?.drawPhaseTimings===true;let partT=partOn?performance.now():0;const part=k=>{if(!partOn)return;const now=performance.now(),ms=now-partT,p=globalThis.__h3OverlayParts??(globalThis.__h3OverlayParts={}),e=p['veh-'+k]??(p['veh-'+k]=[0,0,0]);e[0]++;e[1]+=ms;if(ms>e[2])e[2]=ms;partT=now;};
  // Vehicles gone from this frame give their instances back first: after a seek the arriving vehicles take the pooled ones
  // (prewarm sizes each pool to the selection's peak) instead of cloning new ones while the departed still hold theirs (11-28).
  // HaloPrototype.vehicleEarlyRelease=false: release after the loop only.
  if(this.ready&&window.HaloPrototype?.vehicleEarlyRelease!==false){const ids=new Set();for(const state of frame?.instances||[])ids.add(state.id);for(const [id,instance]of this.instances)if(!ids.has(id))this.removeInstance(id,instance);}
  if(this.ready)for(const state of frame?.instances||[]){
   if(nativeStrict){unsupported.push({id:state.id,reason:'native-vehicle-node-pose-unavailable'});continue;}
   const d=this.assets.models.get(String(state.modelTagId));if(!d||d.sourceMapSha256!==state.mapSha256){unsupported.push({id:state.id,reason:'model-not-loaded'});continue;}
   if(d.worldBindVersion!==2||d.vertexSpace!=='model-bind'){unsupported.push({id:state.id,reason:'unsupported-vehicle-bind-export'});continue;}
   part('checks');const key=this.ensureTemplate(state,d);part('template');
   let instance=this.instances.get(state.id);if(instance&&instance.userData.selectionKey!==key){this.removeInstance(state.id,instance);instance=null;}
   // created: no pooled instance of this selection (prewarm sizes the pools by the peak concurrent count per selection).
   let created=false;if(!instance){instance=this.inactiveInstances.get(key)?.pop()??(created=true,this.lateInstances=(this.lateInstances|0)+1,this.createInstance(key));this.instances.set(state.id,instance);this.group.add(instance);}
   part(created?'instance-new':'instance');
   instance.position.fromArray(state.position);instance.scale.setScalar(state.scale);
   const b=state.orientation;instance.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3(...b.forward),new T.Vector3(...b.left),new T.Vector3(...b.up)));
   // A unit-parent update is observed occupancy, whereas the authored clip
   // cursor is not in the film. Show an opening/closing cycle at an explicit
   // reconstructed 30 clip fps against the 60 Hz film clock. The native draw
   // path remains gated on a separately captured final node pose.
   const animation=(window.HaloHost||window.parent).HaloVisibleVehicleAnimations??window.HaloVisibleVehicleAnimations;
   const entry=animation?.mapSha256===state.mapSha256?animation.entryFor?.(state.tagIndex):null;
   const model=entry&&this.source.models.find(m=>m.render?.id===state.modelTagId);
   const edge=this.animationEvents.get(state.id)?.filter(e=>before(e.key,[frame.clock,frame.order??Infinity])).at(-1);
   let posed=false;part('events');
   // Native vehicle overlays (vehicle-motion.js) layer over the vehicle's base animation: an
   // active opening/closing clip below is recomposed under them. A turret aim pose keeps precedence.
   const motion=state.nodePose?.motion;
   const clip=(!state.nodePose||motion?.recompose&&state.nodePose.aimKey===undefined)&&entry&&model&&edge?this.seatClip(animation,state,model,edge,frame):null;part('seat-clip');
   if(state.nodePose&&!clip){
    if(!instance.userData.vehicleDeformer){
     const sections=new Set(state.selection.sections),selected=d.meshes.filter(m=>sections.has(m.index));
     const bindNodes=d.bones.map(n=>({name:n.name,parent:n.parent,translation:n.position,rotation:n.rotation,scale:n.scale[0]}));
     instance.userData.vehicleDeformer=createVehicleDeformer(instance.userData.vehicleSourceRoot||instance,d,selected,{bindNodes});
    }
    if(instance.userData.vehicleDeformer?.apply(state.nodePose)){
     posed=true;instance.userData.vehicleClip={source:state.nodePose.source,yaw:state.nodePose.yaw,pitch:state.nodePose.pitch,aimKey:state.nodePose.aimKey,motion:motion?.summary??null,nativeVerified:false};
    }else unsupported.push({id:state.id,reason:motion?'vehicle-motion-deformation-unavailable':'turret-deformation-unavailable'});
   }else if(clip){
    const pose=motion?.recompose?{...clip.pose,nodes:motion.recompose(clip.pose.nodes)}:clip.pose;
    if(!instance.userData.vehicleDeformer){const sections=new Set(state.selection.sections),selected=d.meshes.filter(m=>sections.has(m.index));instance.userData.vehicleDeformer=createVehicleDeformer(instance.userData.vehicleSourceRoot||instance,d,selected,entry);}
    if(instance.userData.vehicleDeformer?.apply(pose)){posed=true;instance.userData.vehicleClip={clip:clip.pose.clip,frame:clip.frame,sourceEvent:edge,motion:motion?.summary??null,nativeVerified:false,timing:'reconstructed-seat-edge-30fps'};}
    else unsupported.push({id:state.id,reason:'authored-vehicle-clip-deformation-unavailable'});
   }
   part('deform');
   if(!posed&&instance.userData.vehicleClip){instance.userData.vehicleDeformer?.restore();instance.userData.vehicleClip=null;}
   if(instance.userData.vehicleStaticMesh){instance.userData.vehicleSourceRoot.visible=posed;instance.userData.vehicleStaticMesh.visible=!posed;}
   instance.userData.vehicle=state;registerLightingSubject(instance).userData.lightingSubject={id:'vehicle:'+state.id,kind:'object',tag:state.tagPath,position:state.position,basis:[b.forward,b.left,b.up],up:b.up,scale:state.scale};active.add(state.id);part('finish');
  }
  for(const [id,instance]of this.instances)if(!active.has(id))this.removeInstance(id,instance);part('remove');
  let meshes=0,triangles=0,unsupportedShaderLayers=0;this.group.traverseVisible(o=>{if(o.isMesh){meshes++;for(const g of o.geometry.groups){if([].concat(o.material)[g.materialIndex]?.visible)triangles+=g.count/3;else unsupportedShaderLayers++;}}});
  this.stats={visible:active.size,meshes,triangles,unsupported,unsupportedShaderLayers,pending:!this.ready,error:this.error??null,nativeVerified:false,animationMode:nativeStrict?'native-strict':'reconstruction',weaponHits:frame?.weaponHits??[],instances:(frame?.instances||[]).filter(s=>active.has(s.id)).map(s=>({id:s.id,definitionId:s.tagIndex,modelTagId:s.modelTagId,position:s.position,parentDatum:s.parentDatum,variant:s.selection.variant,provenance:s.provenance,animation:this.instances.get(s.id)?.userData.vehicleClip??null}))};part("stats");return this.stats;
 }
 // Authored opening/closing pose from the latest seat edge at a reconstructed 30 clip fps, or null.
 seatClip(animation,state,model,edge,frame){
  const sample=(action,clipFrame)=>animation.sample({definitionId:state.tagIndex,renderModelTagId:state.modelTagId,model,action,frame:clipFrame});
  // Only the two clip lengths are needed here (frameCount: the same null cases as a frame-0 sample, without posing both clips).
  const length=action=>typeof animation.frameCount==='function'?animation.frameCount({definitionId:state.tagIndex,renderModelTagId:state.modelTagId,model,action}):sample(action,0)?.frameCount??null;
  const openingFrames=length('opening'),closingFrames=length('closing'),opening=openingFrames==null?null:{frameCount:openingFrames},closing=closingFrames==null?null:{frameCount:closingFrames},elapsed=(frame.clock-edge.key[0])*.5;
  if(!opening||!closing||elapsed<0||elapsed>opening.frameCount+closing.frameCount-2)return null;
  const action=elapsed<=opening.frameCount-1?'opening':'closing',clipFrame=action==='opening'?elapsed:elapsed-(opening.frameCount-1);
  const pose=sample(action,clipFrame);return pose?{pose,frame:clipFrame}:null;
 }
 removeInstance(id,instance){
  this.instances.delete(id);if(instance.userData.vehicleClip)instance.userData.vehicleDeformer?.restore();instance.userData.vehicleClip=null;
  if(instance.userData.vehicleStaticMesh){instance.userData.vehicleSourceRoot.visible=false;instance.userData.vehicleStaticMesh.visible=true;}
  instance.userData.vehicle=null;instance.userData.lightingSubject=null;
  this.warmup.add(instance);
  const key=instance.userData.selectionKey,pool=this.inactiveInstances.get(key)??[];pool.push(instance);this.inactiveInstances.set(key,pool);
 }
 disposeInstance(instance){
  instance.parent?.remove(instance);instance.userData.vehicleDeformer?.dispose();
  const disposed=new Set();instance.traverse(o=>{for(const m of [].concat(o.material||[]))if(!disposed.has(m)){disposed.add(m);m.dispose();}});
 }
 dispose(){
  for(const instance of this.instances.values())this.disposeInstance(instance);
  for(const pool of this.inactiveInstances.values())for(const instance of pool)this.disposeInstance(instance);
  this.instances.clear();this.inactiveInstances.clear();
  for(const template of this.templates.values())template.traverse(o=>{o.geometry?.dispose();for(const m of [].concat(o.material||[]))m.dispose();});
  this.group.parent?.remove(this.group);this.warmup.parent?.remove(this.warmup);this.group.clear();this.warmup.clear();this.templates.clear();this.variantSources.clear();
 }
}
export class VehicleCanvas extends GroundWeaponCanvas {
 constructor(canvas,context,refresh){super(canvas,context,refresh,(scene,refresh)=>new Vehicles(scene,refresh));this.vehicles=this.weapons;}
}
