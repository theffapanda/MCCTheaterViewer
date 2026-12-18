// A renderer-free host for the actor pose data path (slice/actor-pose.js; docs/threading-plan.md, Stage 2
// step 2). The frame's sim worker (frame-sim-worker.js) and the headless test build one over their own
// replay copy: it loads what slice/preview.js loads for the body pose (the weapon profiles' animation
// libraries with the native locomotion, turn, crouch and dual bundles, the Spartan body data, the biped
// camera, the grounding profiles), builds the map mesh collision and the local scene's collision surfaces
// (the player support world), keeps bone-only rigs per tracked actor, and poses every living Spartan of a
// composed frame packet exactly as preview.js pose() does on its scene rigs: reset, recorded origin and
// aim, recorded motion and airborne state, poseStandardBody (facing, stance, airborne arc, landing blend,
// clip pose, helmet) and applyGroundFit. The result per actor is the rig's local bone transforms as one
// Float32Array (boneTransforms) plus the packet terms the pose wrote (stance, aim yaw, landing), which the
// render thread copies onto its own rig and packet (applyBoneTransforms). Elite bodies, seated units,
// support weapons and captured native poses are not posed here; the render thread keeps those.
import {FirstPersonPoseEvaluator,serializePose} from './first-person-pose-eval.js';
import * as T from './three.module.js';
import {OriginalAnimations} from './animations.js';
import {createActorPoseSystem} from './actor-pose.js';
import {importMachineCollision} from './native-machine-scene.js';
import {MachineCollision, machineStateSource} from './machine-collision.js';
import {createPlacedSupport} from './machine-physics-shapes.js';
import {createNativeFilmAccessors} from './native-film-accessors.js';
import {MapCollision} from './map-collision.js';
import {accelerateMapRaycast} from './map-raycast.js';
import {placedObjectMatrix} from './placed-object-pose.js';
import {parseMapCollision, mapCollisionTriangleEnabled} from './native-map-shot-hits.js';
import {resolveBipedCamera} from './first-person-eye.mjs';
import {resolveCampaignChiefMapSource} from './campaign-chief-map-source.js';
import {recordedMotion} from './recorded-motion.js';
import {updateModelWorld} from './model-world-matrices.js';
import {recordedAppearance} from './armor.js';
const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z),axisZ=v(0,0,1);
// The skeleton of a model data file as three.js bones under a root group, the shape the pose code reads
// (preview.js model(): root, bones, data, byName, reset). No meshes, materials or textures.
function createBoneRig(data){
 const root=new T.Group(),bones=data.bones.map(b=>{const o=new T.Bone();o.name=b.name;o.position.fromArray(b.position);o.quaternion.fromArray(b.rotation);o.scale.fromArray(b.scale);return o;});
 data.bones.forEach((b,i)=>(b.parent<0?root:bones[b.parent]).add(bones[i]));root.updateMatrixWorld(true);
 return {root,bones,data,byName:Object.fromEntries(bones.map(b=>[b.name,b])),reset(){data.bones.forEach((b,i)=>{bones[i].position.fromArray(b.position);bones[i].quaternion.fromArray(b.rotation);bones[i].scale.fromArray(b.scale);});}};
}
export const TRANSFORM_STRIDE=10;
// Local transforms of a rig as [root, bone 0, bone 1, ...] x (position xyz, quaternion xyzw, scale xyz).
export function boneTransforms(rig,out=new Float32Array((rig.bones.length+1)*TRANSFORM_STRIDE)){
 const write=(o,k)=>{out[k]=o.position.x;out[k+1]=o.position.y;out[k+2]=o.position.z;out[k+3]=o.quaternion.x;out[k+4]=o.quaternion.y;out[k+5]=o.quaternion.z;out[k+6]=o.quaternion.w;out[k+7]=o.scale.x;out[k+8]=o.scale.y;out[k+9]=o.scale.z;};
 write(rig.root,0);for(let i=0;i<rig.bones.length;i++)write(rig.bones[i],(i+1)*TRANSFORM_STRIDE);
 return out;
}
export function applyBoneTransforms(rig,array){
 if(array.length!==(rig.bones.length+1)*TRANSFORM_STRIDE)throw Error('Bone transform array does not fit the rig');
 const read=(o,k)=>{o.position.set(array[k],array[k+1],array[k+2]);o.quaternion.set(array[k+3],array[k+4],array[k+5],array[k+6]);o.scale.set(array[k+7],array[k+8],array[k+9]);};
 read(rig.root,0);for(let i=0;i<rig.bones.length;i++)read(rig.bones[i],(i+1)*TRANSFORM_STRIDE);
 updateModelWorld(rig.root);
}
// Largest absolute difference between two transform arrays (the equivalence tests' measure).
export function transformDifference(a,b){let max=0;for(let i=0;i<a.length;i++){const d=Math.abs(a[i]-b[i]);if(d>max)max=d;}return a.length===b.length?max:Infinity;}
function unpack(base64,Type){const s=atob(base64),a=new Uint8Array(s.length);for(let i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return new Type(a.buffer);}
// The map mesh collision preview.js builds from the packaged map geometry (HALO_MAP positions/indices).
export function mapMeshCollision(geometry){
 const geom=new T.BufferGeometry();geom.setAttribute('position',new T.BufferAttribute(unpack(geometry.positions,Float32Array),3));geom.setIndex(new T.BufferAttribute(unpack(geometry.indices,Uint32Array),1));
 const mesh=new T.Mesh(geom);mesh.updateMatrixWorld(true);
 return {mesh,collision:new MapCollision(mesh,accelerateMapRaycast(mesh,T))};
}
// The local scene's collision surfaces as native-impact-scene.js loads them (mapCollision.collision).
export async function sceneCollisionSource(sceneUrl,{fetchJson,fetchBuffer}){
 if(!sceneUrl)return null;
 const dispatch=await fetchJson(new URL('impact-dispatch.json',sceneUrl).href);
 if(dispatch.schema!=='halo3-impact-dispatch/v1'||!dispatch.mapCollision)return null;
 if(dispatch.mapCollision.file!=='collision-surfaces.bin')throw Error('Invalid map collision path');
 const collision=parseMapCollision(await fetchBuffer(new URL(dispatch.mapCollision.file,sceneUrl).href),dispatch.mapCollision);
 const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(collision.positions,3));geometry.setIndex(new T.BufferAttribute(collision.indices,1));
 const mesh=new T.Mesh(geometry);mesh.userData.triangleEnabled=mapCollisionTriangleEnabled(collision);
 return {collision,mesh,tree:accelerateMapRaycast(mesh,T)};
}
// Placed objects are support too (environment.js installs mapMesh.userData.environmentTriangles over the
// environment models at their current transforms). The render thread exports those triangles with a
// signature of the environment sample they belong to; the worker installs them under the same hook and
// stamps its poses with the signature, so the render thread applies a pose only for the support world it
// has itself. The signature is a hash of the sample's object ids and poses, computable in both realms.
function environmentSignature(environment){
 const objects=environment?.objects;if(!objects?.length)return 'none';
 let h=2166136261;const mix=x=>{h^=x;h=Math.imul(h,16777619)>>>0;};
 const num=x=>{if(!Number.isFinite(x))return;const f=Math.fround(x),view=new Float32Array([f]),u=new Uint32Array(view.buffer)[0];mix(u&0xffff);mix(u>>>16);};
 for(const o of objects){for(let i=0;i<(o.id?.length??0);i++)mix(o.id.charCodeAt(i));for(const p of o.position||[])num(p);if(o.orientation){for(const k of ['forward','left','up'])for(const x of o.orientation[k]||[])num(x);}for(const r of o.rotation||[])num(r);num(o.scale??1);}
 return objects.length+':'+h.toString(16);
}
// The render thread's export of its placed-object triangles: world-space, 9 floats a triangle.
// Placed-object support by model (2026-11-18): the per-tick signature above hashes every recorded object's pose,
// so with moving crates and vehicles it changed nearly every tick in the app (1,052 triangle exports and
// 4,903 rejected worker poses in two minutes). Instead the render thread exports each world model's collision
// meshes ONCE (local positions, indices and the mesh's transform under the instance root, from
// GroundWeapons.templates), and the worker places the instances itself every tick from the packet's own
// environment sample through the shared placement rule (placed-object-pose.js), in the sample's order, the way
// GroundWeapons.update creates them. The support key then names the exported model set, which changes only
// when a new model kind appears.
export function environmentModelsSignature(groundWeapons){
 const templates=groundWeapons?.templates;if(!templates?.size)return 'none';
 const cache=groundWeapons.supportModelsSignature;if(cache&&cache.size===templates.size)return cache.signature;
 let h=2166136261;const mix=x=>{h^=x;h=Math.imul(h,16777619)>>>0;};
 for(const p of [...templates.keys()].sort()){for(let i=0;i<p.length;i++)mix(p.charCodeAt(i));mix(124);}
 const signature=templates.size+':'+h.toString(16);groundWeapons.supportModelsSignature={size:templates.size,signature};return signature;
}
export function exportEnvironmentModels(groundWeapons){
 const templates=groundWeapons?.templates;if(!templates?.size)return null;
 const models=[],transfer=[];
 for(const [path,template]of templates){
  const meshes=[];
  // An instance is a clone of its template: the same children, local transforms and visibility. The render
  // thread's collision walks an instance's visible meshes (environment-collision.js prepareEnvironmentCollision)
  // with their world matrices; here each mesh carries its matrix under the instance root.
  const walk=(object,parentMatrix)=>{
   for(const child of object.children){
    if(child.visible===false)continue;
    if(child.matrixAutoUpdate)child.updateMatrix();
    const matrix=parentMatrix.clone().multiply(child.matrix);
    if(child.isMesh&&!child.userData.editorMarker&&child.geometry?.attributes?.position&&child.geometry.index){
     const positions=Float32Array.from(child.geometry.attributes.position.array),indices=Uint32Array.from(child.geometry.index.array);
     meshes.push({matrix:matrix.toArray(),positions,indices});transfer.push(positions.buffer,indices.buffer);
    }
    walk(child,matrix);
   }
  };
  if(template.visible!==false)walk(template,new T.Matrix4());
  models.push({path,meshes});
 }
 return {models,signature:environmentModelsSignature(groundWeapons),transfer};
}
const byTriangle=(x,y)=>x-y;
function environmentModelsHook(models){
 const byPath=new Map();
 for(const model of models||[]){
  byPath.set(model.path,model.meshes.map(m=>{const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(m.positions,3));geometry.setIndex(new T.BufferAttribute(m.indices,1));geometry.computeBoundingBox();return {geometry,tree:accelerateMapRaycast(new T.Mesh(geometry),T),local:new T.Matrix4().fromArray(m.matrix)};}));
 }
 const entries=[],placement={},instance=new T.Matrix4(),scratchByDepth=[];let depth=0;
 const pathOf=s=>{const key=s.mapHash+':'+s.tagIndex;return byPath.has(key)?key:(typeof s.tagPath==='string'?s.tagPath.toLowerCase():null);};
 // GroundWeapons.update: one instance per recorded object with a model, in the sample's order (editor markers
 // are batches, not instances, and cast nothing); one entry per visible mesh of the instance.
 function setObjects(objects){
  let n=0;const seen=new Set();
  for(const s of objects||[]){
   if(s.editorMarker||!Array.isArray(s.position)||seen.has(s.id))continue;
   const path=pathOf(s),meshes=path?byPath.get(path):null;if(!meshes)continue;seen.add(s.id);
   placedObjectMatrix(s,instance,placement);
   for(const mesh of meshes){const e=entries[n]??(entries[n]={matrix:new T.Matrix4(),inverse:new T.Matrix4(),bounds:new T.Box3(),mesh:null});e.mesh=mesh;e.matrix.multiplyMatrices(instance,mesh.local);e.inverse.copy(e.matrix).invert();e.bounds.copy(mesh.geometry.boundingBox).applyMatrix4(e.matrix);n++;}
  }
  entries.length=n;
 }
 // environment-collision.js queryEnvironmentTriangles over the placed entries: a callback may query again.
 function query(box,callback){
  const d=depth++;let scratch=scratchByDepth[d];if(!scratch){scratch={localBox:new T.Box3(),a:new T.Vector3(),b:new T.Vector3(),c:new T.Vector3(),ids:[]};scratch.collect=id=>scratch.ids.push(id);scratchByDepth[d]=scratch;}
  const {localBox,a,b,c,ids}=scratch;
  try{for(const entry of entries){
   if(!entry.bounds.intersectsBox(box))continue;
   localBox.copy(box).applyMatrix4(entry.inverse).expandByScalar(1e-6);
   ids.length=0;entry.mesh.tree.queryTriangleIds(localBox,scratch.collect);ids.sort(byTriangle);
   const positions=entry.mesh.geometry.attributes.position,indices=entry.mesh.geometry.index.array;
   for(const id of ids){const i=id*3;a.fromBufferAttribute(positions,indices[i]).applyMatrix4(entry.matrix);b.fromBufferAttribute(positions,indices[i+1]).applyMatrix4(entry.matrix);c.fromBufferAttribute(positions,indices[i+2]).applyMatrix4(entry.matrix);callback(a,b,c,-1);}
  }}finally{depth--;ids.length=0;}
 }
 return {setObjects,query,models:byPath.size,instances:()=>entries.length};
}
// The same hook over an exported triangle list (the worker's side), through the same BVH the render thread's
// environment collision uses per object (map-raycast.js), so a contact query costs what it costs there. The
// triangles are in world space already; the callback gets world-space corners like environment-collision.js.
function environmentTrianglesHook(triangles){
 const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(triangles,3));
 const count=triangles.length/3,index=new Uint32Array(count);for(let i=0;i<count;i++)index[i]=i;geometry.setIndex(new T.BufferAttribute(index,1));
 const mesh=new T.Mesh(geometry),tree=accelerateMapRaycast(mesh,T);
 return (box,callback)=>{tree.queryTriangles(box,(a,b,c)=>callback(a,b,c,-1));};
}
// The page's authored crate triangles ({parts: [[placement index, first triangle, end]], positions, key}; actor-pose.js
// authoredCrateExport), visited in their triangle order as the page visits its map mesh, less the replaced placements.
function createCrateSupport({parts,positions,key}){
 const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(positions,3));
 const corners=positions.length/3,index=new Uint32Array(corners);for(let i=0;i<corners;i++)index[i]=i;geometry.setIndex(new T.BufferAttribute(index,1));
 const tree=accelerateMapRaycast(new T.Mesh(geometry),T),indexes=new Set(parts.map(p=>p[0])),enabled=new Uint8Array(corners/3).fill(1),scratch=[];let replacedKey='',depth=0;
 return {key,has:i=>indexes.has(i),
  setReplaced(replaced){const gone=(replaced||[]).filter(k=>k.startsWith('crates:')),next=gone.join();if(next===replacedKey)return;replacedKey=next;const set=new Set(gone);for(const [i,first,end] of parts)enabled.fill(set.has('crates:'+i)?0:1,first,end);},
  query(box,callback){
   const d=depth++,s=scratch[d]??=(()=>{const ids=[];return {ids,a:new T.Vector3(),b:new T.Vector3(),c:new T.Vector3(),collect:t=>{if(enabled[t])ids.push(t);}};})();
   try{s.ids.length=0;tree.queryTriangleIds(box,s.collect);if(!s.ids.length)return;s.ids.sort(byTriangle);const at=geometry.attributes.position;
    for(const t of s.ids){s.a.fromBufferAttribute(at,3*t);s.b.fromBufferAttribute(at,3*t+1);s.c.fromBufferAttribute(at,3*t+2);callback(s.a,s.b,s.c,-1);}
   }finally{depth--;s.ids.length=0;}
  }};
}
// Everything preview.js loads for the third-person body pose, from the same packaged assets.
export async function loadPoseAssets({profiles,mapSha256,fetchJson}){
 const load=file=>fetchJson('slice/assets/'+file);
 const locomotionBundle=await load('native-weapon-locomotion.json');
 const nativeTurns=await load('native-turn-locomotion.json').catch(()=>null);
 if(nativeTurns&&(nativeTurns.schema!=='native-turn-locomotion/v1'||nativeTurns.mapSha256!==locomotionBundle.mapSha256||nativeTurns.graphSha256!==locomotionBundle.graphSha256))throw Error('Native turn locomotion does not match the locomotion graph');
 const turnRoutes=new Map((nativeTurns?.profiles||[]).map(p=>[p.id,p.routes]));
 const nativeLocomotion=nativeTurns?{...locomotionBundle,resources:{...locomotionBundle.resources,...nativeTurns.resources},profiles:locomotionBundle.profiles.map(p=>({...p,routes:{...p.routes,...turnRoutes.get(p.id)}}))}:locomotionBundle;
 const nativeCrouch=await load('native-crouch-locomotion.json');
 if(nativeCrouch.schema!=='native-crouch-locomotion/v1'||nativeCrouch.mapSha256!==nativeLocomotion.mapSha256||nativeCrouch.graphSha256!==nativeLocomotion.graphSha256)throw Error('Native crouch locomotion does not match the locomotion graph');
 const nativeDual=await load('native-dual-locomotion.json');
 // Living-hit flinch overlays (native-ping-flinch.js); absent from older asset archives.
 const nativePing=await load('native-ping-overlays.json').catch(()=>null);
 if(nativeDual.schema!=='native-dual-locomotion/v1'||nativeDual.mapSha256!==nativeLocomotion.mapSha256||nativeDual.graphSha256!==nativeLocomotion.graphSha256)throw Error('Native dual locomotion does not match the locomotion graph');
 const weaponBundles=new Map();
 for(const profile of profiles){const [body,animations]=await Promise.all([load(profile.assets.body),load(profile.assets.animations)]);weaponBundles.set(profile.id,{profile,body,library:new OriginalAnimations(animations,profile).setNativeLocomotionBundle(nativeLocomotion).setNativeCrouchLocomotion(nativeCrouch).setNativeDualLocomotion(nativeDual).setNativePingOverlays(nativePing)});}
 for(const bundle of weaponBundles.values())bundle.library.libraries=new Map([...weaponBundles].map(([id,b])=>[id,b.library]));
 const campaignChiefIndex=await load('chief-campaign-model-index.json'),campaignChiefEntry=campaignChiefIndex.maps?.[mapSha256]??null;
 for(const bundle of weaponBundles.values())bundle.library.setNativeRouteAvailability(campaignChiefEntry?.animationRoutes??null);
 const bodyBase=campaignChiefEntry?resolveCampaignChiefMapSource(mapSha256,campaignChiefEntry,await load(campaignChiefEntry.body)).body:weaponBundles.values().next().value.body;
 const bipedCamera=resolveBipedCamera(await load('biped-camera.json'),mapSha256);
 const playerGroundingIndex=await load('player-grounding.json');
 if(playerGroundingIndex.schema!=='halo3-player-grounding/v1')throw Error('Invalid player grounding profiles');
 return {weaponBundles,bodyBase,bipedCamera,playerGroundingIndex,campaignChief:!!campaignChiefEntry};
}
// The world: the pose system over this realm's replay and assets, with one bone rig per tracked actor.
export function createActorPoseWorld({hostWindow,replay,mapSha256,assets,mapCollision=null,collisionSource=null,embedded=true}){
 const actors=[];let data=null,animationLibrary=null;
 // First-person poses (first-person-pose-eval.js) of the lives the render thread watches: the same evaluation it runs itself.
 const fpOwners=new Map();let fpEvaluator=null;const world={firstPersonError:null};
 const firstPersonEvaluator=()=>fpEvaluator??=new FirstPersonPoseEvaluator({replay:()=>replay,actionSource:()=>hostWindow.HaloHost?.HaloFirstPersonActionSource??hostWindow.HaloFirstPersonActionSource??null,weaponBundles:()=>assets.weaponBundles,livingCollision:()=>system.livingCollision(),playerGroundingIndex:()=>assets.playerGroundingIndex,bodyAirborne:(track,tick)=>system.bodyAirborne(track,tick),prototype:()=>hostWindow.HaloPrototype});
 const state={collisionSource,mapCollision,mapMesh:mapCollision?.mesh??new T.Mesh(new T.BufferGeometry()),environmentSignature:'none',environmentModels:null,machines:null,placed:null,crates:null,machineKey:'m0',machineError:null};
 // The support world identity a pose was computed with (the render thread compares with its own).
 const supportKey=()=>(state.collisionSource?'scene':'map')+'|'+(typeof state.mapMesh.userData.environmentTriangles==='function'?state.environmentSignature:'none')+'|'+state.machineKey;
 const system=createActorPoseSystem({window:hostWindow,embedded,machineSupport:()=>state.machines,placedSupport:()=>state.placed,crateSupport:()=>state.crates,data:()=>data,mapData:()=>({sourceMapHash:mapSha256}),mapMesh:()=>state.mapMesh,mapCollision:()=>state.mapCollision?.collision??null,collisionSource:()=>state.collisionSource?.collision??null,
  bipedCamera:()=>assets.bipedCamera,playerGroundingIndex:()=>assets.playerGroundingIndex,weaponBundles:()=>assets.weaponBundles,animationLibrary:()=>animationLibrary,actors:()=>actors});
 const bodyKind=(track,clock,order)=>recordedAppearance(track,clock,order)?.model===1?'elite':'spartan';
 // preview.js assignReplayActors: keep a continuing lifetime on its rig; recycle released ones.
 function assign(tracks){
  if(actors.length>=tracks.length&&actors.every((actor,i)=>actor.track===(tracks[i]||null)))return;
  const count=tracks.length,available=new Set(actors),next=new Array(count);
  const sameLife=(a,b)=>a===b||!!a&&!!b&&a.id!=null&&a.lifetime!=null&&a.id===b.id&&a.lifetime===b.lifetime;
  for(let i=0;i<count;i++)for(const actor of available)if(sameLife(actor.track,tracks[i])){next[i]=actor;available.delete(actor);break;}
  for(let i=0;i<count;i++)if(!next[i]){let actor=available.values().next().value;if(actor)available.delete(actor);else actor={rig:createBoneRig(assets.bodyBase),rigVariant:'spartan',guns:new Map(),track:null};next[i]=actor;}
  for(let i=0;i<count;i++)next[i].track=tracks[i];
  for(const actor of available){actor.track=null;next.push(actor);}
  actors.splice(0,actors.length,...next);
 }
 // Poses every living Spartan of the packet at its clock; returns one record per posed track.
 function poseFrame(frame,{fpTracks=null}={}){
  data=frame;const clock=frame.clock,order=frame.order??Infinity;const fpWanted=fpTracks&&fpTracks.length?new Set(fpTracks):null;
  animationLibrary=assets.weaponBundles.get(frame.weaponProfile?.id)?.library||assets.weaponBundles.values().next().value.library;
  assign(frame.tracks);
  // Placed objects at this tick, from the packet's own environment sample (the render thread places the same
  // sample through GroundWeapons.update before it poses).
  {const e=frame.overlays?.environment;let support=e?.support;
   // A crate the machine rows pose (hinged) is support through them, not at its authored upright pose (actor-pose.js).
   if(support?.length&&state.machines?.scene?.rows?.some(row=>row.block==='crates')){const posed=new Set(state.machines.scene.rows.filter(row=>row.block==='crates').map(row=>row.placement.index));support=support.filter(s=>!(s.scenarioPlacement?.kind==='crates'&&posed.has(s.scenarioPlacement.index)));}
   // Crates the page exported answer from its own triangles while the map draws them (environment.js ranges: not replaced).
   if(state.crates){state.crates.setReplaced(e?.replaced);if(support?.length)support=support.filter(s=>!(s.scenarioPlacement?.kind==='crates'&&state.crates.has(s.scenarioPlacement.index)));}
   state.environmentModels?.setObjects(support?.length?[...(e.objects??[]),...support]:e?.objects??[]);}
  const results=[];
  for(const actor of actors){
   const track=actor.track;if(!track)continue;
   const sample=frame.actorSamples?.[track.id]??(track.id===frame.focusTrack?frame.focusSample:null);
   if(!sample?.position||!sample.aim||sample.status==='saturated coordinate')continue;
   if(frame.deadTracks?.includes(track.id)||sample.vehicleSeat)continue;
   if(bodyKind(track,clock,order)!=='spartan'){results.push({trackId:track.id,status:'elite-not-posed-here'});continue;}
   const started=performance.now();
   const rig=actor.rig,id=frame.actorWeapons?.[track.id]?.id;actor.library=assets.weaponBundles.get(id)?.library||animationLibrary;
   rig.reset();rig.root.position.fromArray(sample.position);
   const aim=sample.aim?.direction??[1,0,0],yaw=Math.atan2(aim[1],aim[0]),pitch=Math.asin(Math.max(-1,Math.min(1,aim[2])));
   rig.root.rotation.set(0,0,yaw);updateModelWorld(rig.root);
   rig.root.scale.setScalar(1);
   const motion=recordedMotion(track,clock,{...frame.samplingOptions,order});
   actor.airborne=system.withOwnerSim(track,clock,()=>system.bodyAirborne(track,clock));
   const velocity=v(...motion.velocity);velocity.z=0;actor.motion=motion;
   const localVelocity=velocity.clone().applyAxisAngle(axisZ,-yaw);
   system.poseStandardBody(actor,track,clock,{rig,aim,yaw,pitch,velocity,localVelocity});
   system.applyGroundFit(actor,track,clock);
   // The life's first-person pose at this clock (its current weapon's library), serialized for the render thread.
   let fp=null;
   if(fpWanted?.has(track.id))try{
    const bundle=assets.weaponBundles.get(id);
    if(bundle&&bundle.profile?.presentation!=='carried-turret'){
     let owner=fpOwners.get(track.id);if(!owner){owner={};fpOwners.set(track.id,owner);}
     const speed=actor.airborne?0:Math.min(3,Math.hypot(...motion.velocity));
     const fpData={start:frame.start,actions:frame.actions??{},actorWeapons:frame.actorWeapons??{},ammo:frame.ammo??null};
     const r=firstPersonEvaluator().evaluate({track,clock,library:bundle.library,data:fpData,speed,owner});
     if(r?.state){const rec=serializePose(r.state);if(rec)fp={...rec,lifetime:track.lifetime,profileId:bundle.profile.id,clock};}
    }
   }catch(e){world.firstPersonError=String(e?.message||e);}
   results.push({trackId:track.id,lifetime:track.lifetime,status:'posed',bones:rig.bones.length,transforms:boneTransforms(rig),supportKey:supportKey(),fp,
    stance:frame.nativeBodyStance?.[track.id]??null,aimYaw:frame.nativeAimYaw?.[track.id]??null,landing:frame.nativeLanding?.[track.id]??null,
    facing:actor.facing??null,airborne:actor.airborne?{phase:actor.airborne.phase??null,held:!!actor.airborne.held}:null,groundFit:actor.groundFit??null,
    ms:performance.now()-started});
  }
  return results;
 }
 // Placed-object triangles from the render thread (null removes the hook), tagged with their signature.
 function setEnvironmentTriangles(triangles,signature){
  state.environmentModels=null;
  if(triangles&&triangles.length){state.mapMesh.userData.environmentTriangles=environmentTrianglesHook(triangles);state.environmentSignature=signature??'none';}
  else{delete state.mapMesh.userData.environmentTriangles;state.environmentSignature='none';}
 }
 // Placed-object models from the render thread (exportEnvironmentModels; null removes the hook): instances are
 // placed per posed frame from its environment sample. The key names the model set, as the render thread's does.
 function setEnvironmentModels(models,signature){
  if(models&&models.length){state.environmentModels=environmentModelsHook(models);state.environmentSignature='models:'+(signature??'none');const hook=state.environmentModels;state.mapMesh.userData.environmentTriangles=(box,callback)=>hook.query(box,callback);}
  else{state.environmentModels=null;delete state.mapMesh.userData.environmentTriangles;state.environmentSignature='none';}
 }
 // Device machines from the render thread (native-machine-scene.js exportMachineCollision) over this realm's device
 // assets and film: player support on machines in their pose of each simulated tick. The key counts the rows the
 // render thread has, so both realms name the same support world; a failed import keeps the key and reports the error.
 // rows.placed: the render thread's placed scenery support ({positions, key}, machine-physics-shapes.js placedPhysicsTriangles),
 // sent with the machine rows and named in the same key; a map without machines sends it with no rows.
 function setMachineSupport(rows,deviceAssets){
  const placed=rows?.placed?.positions?.length?rows.placed:null;
  const crates=rows?.crates?.positions?.length?rows.crates:null;
  state.machines=null;state.machineError=null;state.machineKey='m'+(rows?.rows?.length??0)+(rows?.rows?.length&&rows.physics?.length?'p'+rows.physics.length:'')+(placed?'s'+placed.key:'')+(crates?'c'+crates.key:'');
  if(state.crates?.key!==crates?.key)state.crates=crates?createCrateSupport(crates):null;
  if(state.placed?.key!==(placed?String(placed.key):undefined))state.placed=placed?createPlacedSupport(placed.positions,placed.key):null;
  if(!rows?.rows?.length)return;
  try{if(!deviceAssets)throw Error('Device assets unavailable');state.machines=new MachineCollision(importMachineCollision(rows,deviceAssets),machineStateSource(createNativeFilmAccessors(replay,{deviceAssets})));if(rows.physics?.length)state.machines.setPhysics(rows.physics);}catch(error){state.machineError=String(error?.message??error);}
 }
 return {system,actors,state,poseFrame,supportKey,setEnvironmentTriangles,setEnvironmentModels,setMachineSupport,get firstPersonError(){return world.firstPersonError;},setCollision(source,map){if(source!==undefined)state.collisionSource=source;if(map!==undefined){state.mapCollision=map;const hook=state.mapMesh.userData.environmentTriangles;state.mapMesh=map?.mesh??state.mapMesh;if(hook)state.mapMesh.userData.environmentTriangles=hook;}}};
}
