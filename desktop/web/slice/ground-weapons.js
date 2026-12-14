import * as T from './three.module.js';
import {registerLightingSubject} from './lighting-subject-registry.js';
import {ObjectInputCache} from './object-input-cache.js';
import {placedObjectQuaternion} from './placed-object-pose.js';
const assets=new URL('./assets/',import.meta.url),loader=new T.TextureLoader();
const unpack=(s,Type)=>new Type((r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(s)).buffer);
let catalogPromise;
export async function loadWorldModels(entries,base=assets){
 const textures=new Map(),models=new Map();
 await Promise.all(entries.map(async p=>{
  if(!p.tagPath||!/^[a-zA-Z0-9_.-]+\.json$/.test(p.file))throw Error('Unsafe world model asset');
  const response=await fetch(new URL(p.file,base));if(!response.ok)throw Error('World model unavailable: '+p.file);const d=await response.json();
  await Promise.all(d.materials.flatMap(m=>[m.baseMap?.file||m.texture,m.normalMap?.file,m.spawnMaterial?.file]).filter(Boolean).map(async file=>{
   if(!/^[a-zA-Z0-9_.-]+\.png$/.test(file))throw Error('Unsafe world texture');if(!textures.has(file))textures.set(file,loader.loadAsync(new URL(file,base).href));await textures.get(file);
  }));models.set(p.key||p.tagPath.toLowerCase(),d);
 }));return {models,textures};
}
async function catalog(){
 if(!catalogPromise)catalogPromise=(async()=>{
  const r=await fetch(new URL('../animated/weapons.json',import.meta.url));if(!r.ok)throw Error('Ground weapon profile registry unavailable');
  const registry=await r.json(),textures=new Map(),models=new Map();
  const nativeResponse=await fetch(new URL('../animated/world-weapons.json',import.meta.url));
  const native=nativeResponse.ok?await nativeResponse.json():{maps:{}};
  const entries=[...registry.profiles.map(p=>({tagPath:p.tagPath,file:p.assets.world})),...(registry.worldProfiles||[]),...Object.entries(native.maps).flatMap(([hash,map])=>map.profiles.map(p=>({...p,key:hash+':'+p.tagIndex})))];
  await Promise.all(entries.map(async p=>{
   if(!p.tagPath||!/^[a-zA-Z0-9_.-]+\.json$/.test(p.file))throw Error('Unsafe ground weapon asset');
   const response=await fetch(new URL(p.file,assets));if(!response.ok)throw Error('Ground weapon model unavailable: '+p.file);
   const d=await response.json();
   await Promise.all(d.materials.flatMap(m=>[m.baseMap?.file||m.texture,m.normalMap?.file]).filter(Boolean).map(async file=>{
    if(!/^[a-zA-Z0-9_.-]+\.png$/.test(file))throw Error('Unsafe ground weapon texture');
    if(!textures.has(file))textures.set(file,loader.loadAsync(new URL(file,assets).href));
    await textures.get(file);
   }));models.set(p.key||p.tagPath.toLowerCase(),d);
  }));
  return {models,textures};
 })();return catalogPromise;
}
function texture(a,file,color,tiling){
 const promise=a.textures.get(file);if(!promise)return null;
 const t=promise.value.clone();t.flipY=false;t.colorSpace=color?T.SRGBColorSpace:T.NoColorSpace;t.wrapS=t.wrapT=T.RepeatWrapping;if(tiling)t.repeat.fromArray(tiling);t.needsUpdate=true;return t;
}
// Parts whose material has no base map (constant-colour glows and holograms: the fusion coil's plasma core, the Forge light
// spheres, Sandbox's hologram plates). The stand-in material has nothing to draw for them, so they stay hidden until the map's
// authored shader binds (GroundWeapons.showBound). They are drawn only: never ray hits, and marked like the editor markers,
// which every collision reader (environment-collision.js, actor-pose-host.js, preview.js) leaves out.
class DisplayMesh extends T.Mesh{get isDisplayOnly(){return true;}raycast(){}}
export function worldModel(a,d){
 const root=new T.Group(),materials=d.materials.map(m=>new T.MeshStandardMaterial({map:texture(a,m.baseMap?.file||m.texture,true,m.baseMap?.tiling),normalMap:texture(a,m.normalMap?.file,false,m.normalMap?.tiling),side:T.DoubleSide,roughness:.65,metalness:.35,visible:!d.worldBindBaked||!!(m.baseMap?.file||m.texture)}));
 // H3 spawn discs bind their authored bitmap to self illumination, not albedo.
 for(const [i,m]of d.materials.entries())if(m.spawnMaterial){const s=m.spawnMaterial;materials[i].color.setRGB(0,0,0);materials[i].emissive.setRGB(...s.color);materials[i].emissiveMap=texture(a,s.file,true,s.tiling);materials[i].emissiveIntensity=s.intensity;materials[i].visible=true;}
 else if(m.name.startsWith('spawn_point_'))materials[i].visible=false; // Procedural plasma shader remains unsupported.
 for(const [i,m]of d.materials.entries())if(!materials[i].visible&&!m.name.startsWith('spawn_point_'))materials[i].userData.nativeOnly=true;
 for(const [index,m]of materials.entries())m.userData.nativeMaterial={model:d.tag,index,name:d.materials[index].name};
 // Exporter stores model bind-space positions; rest skinning leaves them unchanged.
 for(const m of d.meshes){const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(unpack(m.positions,Float32Array),3));g.setAttribute('uv',new T.BufferAttribute(unpack(m.uvs,Float32Array),2));g.setIndex(new T.BufferAttribute(unpack(m.indices,Uint32Array),1));if(m.normals)g.setAttribute('normal',new T.BufferAttribute(unpack(m.normals,Float32Array),3));else g.computeVertexNormals();g.userData.nativeSourceMeshes=[{tag:d.tag,region:m.region,permutation:m.permutation,offset:0,count:g.getAttribute('position').count}];const display=[];for(const s of m.groups){if(d.worldBindBaked&&(s.material<0||s.material>=materials.length||!materials[s.material].visible)){if(materials[s.material]?.userData.nativeOnly)display.push(s);continue;}g.addGroup(s.start,s.count,Math.max(0,s.material));}if(g.groups.length)root.add(new T.Mesh(g,materials));
  if(display.length){let shown=g;if(g.groups.length){shown=new T.BufferGeometry();for(const [name,attribute]of Object.entries(g.attributes))shown.setAttribute(name,attribute);shown.setIndex(g.index);shown.userData.nativeSourceMeshes=g.userData.nativeSourceMeshes;}
   for(const s of display)shown.addGroup(s.start,s.count,s.material);const mesh=new DisplayMesh(shown,materials);mesh.userData.editorMarker=true;root.add(mesh);}
 }return root;
}
function cloneWorldInstance(template){
 const instance=template.clone(true),clones=new Map();
 instance.traverse(o=>{if(o.material)o.material=(Array.isArray(o.material)?o.material:[o.material]).map(m=>{if(!clones.has(m))clones.set(m,m.clone());return clones.get(m);});});
 return instance;
}
export class GroundWeapons {
 constructor(scene,refresh=()=>{},assetPromise=catalog()){
  this.group=new T.Group();scene.add(this.group);this.instances=new Map();this.templates=new Map();this.ready=false;this.stats={visible:0,unsupported:0};
  this.active=new Set();this.instanceInputs=new WeakMap();this.unboundMaterials=new WeakMap();this.order=new Map();this.inactiveInstances=[];this.reservedCounts=new Map();this.collisionRevision=0;
  // Film spawn placements are static editor markers with the same extracted
  // render model. Draw each source mesh once per tag instead of once per point.
  this.markerBatches=new Map();
  this.poseMatrix=new T.Matrix4();this.poseVectors=[new T.Vector3(),new T.Vector3(),new T.Vector3()];this.poseQuaternion=new T.Quaternion();
  this.axisRoll=new T.Vector3(1,0,0);this.axisPitch=new T.Vector3(0,-1,0);this.axisYaw=new T.Vector3(0,0,1);
  this.promise=assetPromise.then(async a=>{for(const promise of a.textures.values())promise.value=await promise;this.assets=a;this.ready=true;refresh();}).catch(e=>{this.error=e.message;console.error(e);});
 }
 async prepare(recording){
  await this.promise;if(this.error)throw Error(this.error);
  if(!this.warmup){this.warmup=new T.Group();this.warmup.visible=false;this.group.add(this.warmup);}
  for(const object of [...(recording?.objects||[]),...(recording?.placements||[])]){
   const key=recording.mapHash+':'+object.tagIndex,path=this.assets.models.has(key)?key:object.tagPath.toLowerCase(),definition=this.assets.models.get(path);
   if(!definition)continue;
   if(!this.templates.has(path))this.templates.set(path,worldModel(this.assets,definition));
   const template=this.templates.get(path);if(!template.parent)this.warmup.add(template);
  }
 }
 async prepareRecordedSources(mapHash,objects=[]){
  await this.promise;if(this.error)throw Error(this.error);
  if(!this.warmup){this.warmup=new T.Group();this.warmup.visible=false;this.group.add(this.warmup);}
  const paths=new Set(),events=new Map();
  for(const object of objects){
   if(object.editorOnly||object.editorMarker)continue;
   const key=mapHash+':'+object.tagIndex,path=this.assets.models.has(key)?key:object.tagPath?.toLowerCase();
   if(!path||!this.assets.models.has(path))continue;
   paths.add(path);
   if(!Array.isArray(object.start)||!Number.isFinite(object.start[0]))continue;
   const rows=events.get(path)??[];rows.push({key:object.start,delta:1});
   if(Array.isArray(object.end)&&Number.isFinite(object.end[0]))rows.push({key:object.end,delta:-1});
   events.set(path,rows);
  }
  for(const path of paths){
   // Runtime objects own private material clones. Reserve the largest number
   // of same-model lifetimes that can overlap, not just one clone per model.
   const rows=events.get(path)??[];rows.sort((a,b)=>a.key[0]-b.key[0]||(a.key[1]??Infinity)-(b.key[1]??Infinity)||a.delta-b.delta);
   let concurrent=0,peak=1;for(const row of rows){concurrent+=row.delta;peak=Math.max(peak,concurrent);}
   peak=Math.max(peak,this.reservedCounts.get(path)??0);this.reservedCounts.set(path,peak);
   const definition=this.assets.models.get(path);
   if(!this.templates.has(path))this.templates.set(path,worldModel(this.assets,definition));
   const template=this.templates.get(path);if(!template.parent)this.warmup.add(template);
   for(const entry of this.inactiveInstances)if(entry.path===path&&!entry.instance.parent)this.warmup.add(entry.instance);
   let retained=this.inactiveInstances.filter(entry=>entry.path===path).length;
   retained+=[...this.instances.values()].filter(instance=>this.instanceInputs.get(instance)?.path===path).length;
   while(retained<peak){
    const instance=cloneWorldInstance(template),input=new ObjectInputCache();input.path=path;
    this.instanceInputs.set(instance,input);this.warmup.add(instance);
    this.inactiveInstances.push({path,instance});
    retained++;
   }
  }
 }
 async prepareMarkerVariants(states=[]){
  await this.promise;if(this.error)throw Error(this.error);
  const groups=new Map();
  for(const state of states){
   if(!state.editorMarker)continue;
   const key=state.mapHash+':'+state.tagIndex,path=this.assets.models.has(key)?key:state.tagPath.toLowerCase(),definition=this.assets.models.get(path);
   if(!definition)continue;
   if(!this.templates.has(path))this.templates.set(path,worldModel(this.assets,definition));
   if(!groups.has(path))groups.set(path,[]);
   groups.get(path).push(state);
  }
  // Create the same InstancedMesh objects that presentation will reuse, with
  // the extracted geometry and materials. Keep them retained but undrawn while
  // full-scene material preparation traverses hidden source objects.
  this.updateMarkerBatches(groups,null);
  for(const path of groups.keys()){
   const batch=this.markerBatches.get(path);batch.identity=null;batch.visibleIdentity=null;
   for(const mesh of batch.meshes){mesh.count=0;mesh.visible=false;}
  }
 }
 // Shows an instance's nativeOnly materials once the map's authored shader is bound to them; one the map has no supported
 // shader for stays hidden. Returns how many are still hidden.
 showBound(instance){
  let waiting=this.unboundMaterials.get(instance);
  if(!waiting){const found=new Set();instance.traverse(o=>{if(o.isDisplayOnly)for(const g of o.geometry.groups){const m=o.material[g.materialIndex];if(m.userData.nativeOnly)found.add(m);}});waiting=[...found];this.unboundMaterials.set(instance,waiting);}
  if(!waiting.length)return 0;
  const bind=globalThis.HaloLightingSubjects?.bindMaterial;if(!bind)return waiting.length;
  for(let i=waiting.length-1;i>=0;i--)if(bind(waiting[i])){waiting[i].visible=true;waiting.splice(i,1);}
  return waiting.length;
 }
 // A state's model path: the map-local model (mapHash:tagIndex) when packaged, else its lower-cased tag path. Cached per
 // (mapHash, tagIndex, tagPath); the cache is dropped when the model set changes (update() visits every state up to three times
 // a tick: the string keys cost 0.36 ms a tick in the 11-22 run 35 profile).
 modelPath(s){
  const models=this.assets.models;if(this.modelPathCacheSize!==models.size){this.modelPathCache=new Map();this.modelPathCacheSize=models.size;}
  let byIndex=this.modelPathCache.get(s.mapHash);if(!byIndex)this.modelPathCache.set(s.mapHash,byIndex=new Map());
  let entry=byIndex.get(s.tagIndex);
  if(entry===undefined||entry.tagPath!==s.tagPath){const local=s.mapHash+':'+s.tagIndex;entry={tagPath:s.tagPath,path:models.has(local)?local:s.tagPath.toLowerCase()};byIndex.set(s.tagIndex,entry);}
  return entry.path;
 }
 update(states=[],camera=null,updateMarkers=true){
  const active=this.active;active.clear();this.order.clear();let unsupported=0,unsupportedShaderLayers=0;
  const markerGroups=new Map();
  if(this.ready)for(const s of states){
   const path=this.modelPath(s),d=this.assets.models.get(path);if(!d){unsupported++;continue;}
   if(!this.templates.has(path))this.templates.set(path,worldModel(this.assets,d));
   if(s.editorMarker){
    if(!markerGroups.has(path))markerGroups.set(path,[]);
    markerGroups.get(path).push(s);active.add(s.id);continue;
   }
   let instance=this.instances.get(s.id);if(instance&&this.instanceInputs.get(instance).path!==path){this.removeInstance(s.id,instance);instance=null;}
   const created=!instance;
   if(!instance){
    // Recorded replacements and preparation seeks frequently revisit the same
    // source model. Keep a bounded pool of its private, already-bound materials;
    // cloning/disposal on every lifetime forces repeated shader preparation.
    const index=this.inactiveInstances.findIndex(entry=>entry.path===path);
    if(index>=0)instance=this.inactiveInstances.splice(index,1)[0].instance;
    else instance=cloneWorldInstance(this.templates.get(path));
    delete instance.userData.lightingSubject;
    instance.matrixAutoUpdate=false;const input=new ObjectInputCache();input.path=path;this.instanceInputs.set(instance,input);this.instances.set(s.id,instance);this.group.add(instance);this.collisionRevision++;
   }
   if(!active.has(s.id)){this.order.set(instance,active.size);active.add(s.id);}
   unsupportedShaderLayers+=this.showBound(instance);
   const input=this.instanceInputs.get(instance);
   if(input.update(s)){
    const previousMatrix=created?null:instance.matrix.elements.slice();
    instance.position.fromArray(s.position);instance.scale.setScalar(s.scale??1);
    instance.traverse(o=>{o.userData.editorMarker=!!s.editorMarker||o.isDisplayOnly===true;});
    // The placement rule lives in placed-object-pose.js: the sim worker's support world places the same object the same way.
    placedObjectQuaternion(s,instance.quaternion,this.poseScratch??={});
    instance.updateMatrix();
    if(previousMatrix?.some((value,index)=>!Object.is(value,instance.matrix.elements[index])))this.collisionRevision++;
    const subject=registerLightingSubject(instance).userData.lightingSubject??={id:'object:'+s.id,kind:'object',tag:s.tagPath,position:[0,0,0],basis:[[0,0,0],[0,0,0],[0,0,0]],up:[0,0,0],scale:1};
    subject.tag=s.tagPath;subject.scale=s.scale??1;for(let i=0;i<3;i++){subject.position[i]=s.position[i];this.poseVectors[0].set(0,0,0).setComponent(i,1).applyQuaternion(instance.quaternion).toArray(subject.basis[i]);}this.poseVectors[0].set(0,0,1).applyQuaternion(instance.quaternion).toArray(subject.up);
    registerLightingSubject(instance).userData.lightingSubject=subject;
   }
   if(Number.isFinite(s.bodyVitality)){const imports=instance.userData.nativeObjectImports??=new Map();imports.set('body_vitality',s.bodyVitality);}
   // Forge teleporters (map-variant.js sample): teleporter_active from the channel partner rule; teleporter_blocked (0x20000D) is 0.
   if(Number.isFinite(s.teleporterActive)){const imports=instance.userData.nativeObjectImports??=new Map();imports.set('teleporter_active',s.teleporterActive);imports.set('teleporter_blocked',0);}
   // A world weapon is item state 0/2 (weapon handler 18036177C): ready, stowed and turning_on
   // are 0 and turned_on is age < 1 (a dropped energy sword keeps its blade lit). Ground
   // objects carry no replicated age, so age-driven inputs stay unresolved and turned_on
   // assumes a charged weapon.
   {const imports=instance.userData.nativeObjectImports??=new Map();for(const [name,value]of [['electrical_power',1],['ready',0],['stowed',0],['turning_on',0],['turned_on',1]])imports.set(name,value);
    instance.userData.nativeObjectImportAssumptions=['weapon age unrecorded: turned_on assumes age < 1'];}
  }
  for(const [key,instance]of this.instances)if(!active.has(key))this.removeInstance(key,instance);
   if(updateMarkers)this.updateMarkerBatches(markerGroups,camera);
  // Preserve recorded collision tie order when instances are recreated on seeks.
  const order=this.order;this.group.children.sort((a,b)=>(order.get(a)??-1)-(order.get(b)??-1));
  this.stats={visible:active.size,unsupported,unsupportedShaderLayers,pending:!this.ready,error:this.error??null};return this.stats;
 }
  updateMarkerBatches(groups,camera){
   const frustum=groups.size&&camera?(this.markerFrustum??=new T.Frustum()):null;
   if(frustum){camera.updateMatrixWorld();frustum.setFromProjectionMatrix((this.markerProjection??=new T.Matrix4()).multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));}
  for(const [path,states]of groups){
   let batch=this.markerBatches.get(path);
   if(!batch||states.length>batch.capacity){
     if(batch)for(const mesh of batch.meshes){this.group.remove(mesh);mesh.dispose();}
    const capacity=Math.pow(2,Math.ceil(Math.log2(Math.max(1,states.length))));
    const meshes=this.templates.get(path).children.filter(o=>o.isMesh&&!o.isDisplayOnly).map(source=>{
     const mesh=new T.InstancedMesh(source.geometry,source.material,capacity);
      mesh.count=0;mesh.frustumCulled=false;mesh.userData.editorMarker=true;
     mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);this.group.add(mesh);return mesh;
    });
     const radius=Math.max(0.5,...meshes.map(mesh=>{mesh.geometry.computeBoundingSphere();const sphere=mesh.geometry.boundingSphere;return sphere.radius+sphere.center.length();}));
     batch={capacity,meshes,radius};this.markerBatches.set(path,batch);
   }
   // Editor spawn placements belong to the decoded map variant and do not
   // animate. Keep their instance buffer resident across replay frames.
   const identity=states.map(s=>s.id).join('|');
    if(batch.identity!==identity){
     const matrix=new T.Matrix4(),position=new T.Vector3(),rotation=new T.Quaternion(),scale=new T.Vector3();
     batch.placements=[];
     for(const s of states){position.fromArray(s.position);scale.setScalar(s.scale??1);
      if(s.orientation){const {forward,left,up}=s.orientation;rotation.setFromRotationMatrix(this.poseMatrix.makeBasis(this.poseVectors[0].fromArray(forward),this.poseVectors[1].fromArray(left),this.poseVectors[2].fromArray(up)));}
      else if(s.rotation){const [yaw,pitch,roll]=s.rotation;rotation.setFromAxisAngle(this.axisRoll,roll).multiply(this.poseQuaternion.setFromAxisAngle(this.axisPitch,pitch)).multiply(this.poseQuaternion.setFromAxisAngle(this.axisYaw,yaw));}
      else rotation.identity();
      batch.placements.push({matrix:matrix.clone().compose(position,rotation,scale),position:position.clone(),radius:batch.radius*Math.abs(s.scale??1)*1.25+0.5});
     }
     batch.identity=identity;batch.visibleIdentity=null;
    }
    const sphere=this.markerSphere??=new T.Sphere(),visible=[];
    for(let i=0;i<batch.placements.length;i++){const placement=batch.placements[i];if(!frustum||frustum.intersectsSphere(sphere.set(placement.position,placement.radius)))visible.push(i);}
    const visibleIdentity=visible.join(',');if(batch.visibleIdentity===visibleIdentity)continue;
    for(let i=0;i<visible.length;i++)for(const mesh of batch.meshes)mesh.setMatrixAt(i,batch.placements[visible[i]].matrix);
    for(const mesh of batch.meshes){mesh.count=visible.length;mesh.instanceMatrix.needsUpdate=visible.length>0;mesh.visible=visible.length>0;}
    batch.visibleIdentity=visibleIdentity;
  }
   for(const [path,batch]of this.markerBatches)if(!groups.has(path)){batch.identity=null;batch.visibleIdentity=null;for(const mesh of batch.meshes){mesh.count=0;mesh.visible=false;}}
 }
 removeInstance(key,instance){
  this.group.remove(instance);this.instances.delete(key);this.collisionRevision++;
  this.warmup?.add(instance);
  this.inactiveInstances.push({path:this.instanceInputs.get(instance).path,instance});
  const reserve=[...this.reservedCounts.values()].reduce((sum,count)=>sum+count,0);
  if(this.inactiveInstances.length>Math.max(32,reserve)){
   const totals=new Map();for(const entry of this.inactiveInstances)totals.set(entry.path,(totals.get(entry.path)??0)+1);
   for(const active of this.instances.values()){const path=this.instanceInputs.get(active)?.path;if(path)totals.set(path,(totals.get(path)??0)+1);}
   const excess=this.inactiveInstances.findIndex(entry=>{const total=totals.get(entry.path)??0;if(total<= (this.reservedCounts.get(entry.path)??0))return false;totals.set(entry.path,total-1);return true;});
   if(excess>=0){const retired=this.inactiveInstances.splice(excess,1)[0].instance,disposed=new Set();retired.parent?.remove(retired);retired.traverse(o=>{for(const m of [].concat(o.material||[]))if(!disposed.has(m)){disposed.add(m);m.dispose();}});}
  }
 }
}
export class GroundWeaponCanvas {
 constructor(canvas,context,refresh,createWeapons=(scene,refresh)=>new GroundWeapons(scene,refresh)){this.renderer=new T.WebGLRenderer({canvas,context});this.renderer.autoClear=false;this.renderer.localClippingEnabled=true;this.renderer.outputColorSpace=T.SRGBColorSpace;this.scene=new T.Scene();this.scene.add(new T.HemisphereLight(0xc7e5ff,0x53646a,2.4));const sun=new T.DirectionalLight(0xffe5bd,3);sun.position.set(8,-5,25);this.scene.add(sun);this.weapons=createWeapons(this.scene,refresh);}
  draw(camera,states,bounds,beforeModels=null){
  const width=this.renderer.domElement.clientWidth,height=this.renderer.domElement.clientHeight;
  const c=camera.perspective?new T.PerspectiveCamera((camera.fov||1)*180/Math.PI,width/height,.1,250):new T.OrthographicCamera(-width/2/camera.scale,width/2/camera.scale,height/2/camera.scale,-height/2/camera.scale,-1500,1500);
  const b=globalThis.HaloRenderer.basis(camera),dir=new T.Vector3(b[2],b[5],b[8]),center=new T.Vector3().fromArray(camera.center);c.up.set(b[1],b[4],b[7]);c.position.copy(center).addScaledVector(dir,camera.perspective?(camera.safeDistance||camera.distance):0);c.lookAt(center.clone().sub(dir));c.updateMatrixWorld();
   if(beforeModels)beforeModels(c);else this.weapons.update(states,c);if(!this.weapons.ready)return;
  const planes=bounds.flatMap(([lo,hi],i)=>{const n=new T.Vector3().setComponent(i,1);return [new T.Plane(n,-lo),new T.Plane(n.clone().negate(),hi)];});this.weapons.group.traverse(o=>{for(const m of [].concat(o.material||[]))m.clippingPlanes=planes;});
  this.renderer.resetState();this.renderer.setViewport(0,0,this.renderer.domElement.width,this.renderer.domElement.height);this.renderer.render(this.scene,c);this.renderer.resetState();
 }
}
