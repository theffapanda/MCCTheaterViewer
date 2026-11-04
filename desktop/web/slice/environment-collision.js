import * as T from './three.module.js';
import {accelerateMapRaycast} from './map-raycast.js';

// Immutable model geometry is shared by instances. Keep one index per geometry,
// and snapshot instance transforms once per replay draw, rather than traversing
// the scene and scanning whole meshes for every ragdoll contact point.
const indexes=new WeakMap(),snapshots=new WeakMap();
const queryScratch=[];let queryDepth=0;
const byTriangle=(x,y)=>x-y;
export function invalidateEnvironmentCollision(group){const snapshot=snapshots.get(group);if(snapshot)snapshot.valid=false;}
export function prepareEnvironmentCollision(group){
 group.updateMatrixWorld(true);
 let snapshot=snapshots.get(group);
 // Nested callbacks may invalidate and prepare this same group. Its outer
 // readers must retain both entry order and old matrices for their full query.
 if(!snapshot||snapshot.readers){snapshot={entries:[],byMesh:new WeakMap(),valid:false,readers:0};snapshots.set(group,snapshot);}
 const entries=snapshot.entries;entries.length=0;
 group.traverseVisible(mesh=>{
  if(!mesh.isMesh||mesh.userData.editorMarker)return;
  const geometry=mesh.geometry;
  let index=indexes.get(geometry);
  if(!index){const proxy=new T.Mesh(geometry);index={proxy,tree:accelerateMapRaycast(proxy,T)};indexes.set(geometry,index);}
  if(!geometry.boundingBox)geometry.computeBoundingBox();
  let entry=snapshot.byMesh.get(mesh);
  if(!entry||entry.geometry!==geometry){entry={mesh,geometry,index,matrix:new T.Matrix4(),inverse:new T.Matrix4(),bounds:new T.Box3(),initialized:false};snapshot.byMesh.set(mesh,entry);}
  if(!entry.initialized||!entry.matrix.equals(mesh.matrixWorld)||entry.positionVersion!==geometry.attributes.position.version||entry.indexVersion!==geometry.index.version){entry.matrix.copy(mesh.matrixWorld);entry.inverse.copy(entry.matrix).invert();entry.bounds.copy(geometry.boundingBox).applyMatrix4(entry.matrix);entry.initialized=true;entry.positionVersion=geometry.attributes.position.version;entry.indexVersion=geometry.index.version;}
  entries.push(entry);
 });
 snapshot.valid=true;
}
export function queryEnvironmentTriangles(group,box,callback){
 if(!snapshots.get(group)?.valid)prepareEnvironmentCollision(group);
 const snapshot=snapshots.get(group);snapshot.readers++;
 // A callback may recursively query another group (or this one). Each active
 // invocation owns its candidates and vectors until it returns.
 const depth=queryDepth++;let scratch=queryScratch[depth];if(!scratch){scratch={localBox:new T.Box3(),a:new T.Vector3(),b:new T.Vector3(),c:new T.Vector3(),ids:[]};scratch.collectId=id=>scratch.ids.push(id);queryScratch[depth]=scratch;}
 const {localBox,a,b,c,ids}=scratch;
 try{for(const entry of snapshot.entries){
  if(!entry.bounds.intersectsBox(box))continue;
  localBox.copy(box).applyMatrix4(entry.inverse).expandByScalar(1e-6);
  ids.length=0;
  entry.index.tree.queryTriangleIds(localBox,scratch.collectId);
  // Preserve the original mesh triangle order for equal-time contact ties.
  ids.sort(byTriangle);
  const positions=entry.geometry.attributes.position,indices=entry.geometry.index.array;
  for(const id of ids){const i=id*3;
   a.fromBufferAttribute(positions,indices[i]).applyMatrix4(entry.matrix);
   b.fromBufferAttribute(positions,indices[i+1]).applyMatrix4(entry.matrix);
   c.fromBufferAttribute(positions,indices[i+2]).applyMatrix4(entry.matrix);
   callback(a,b,c,-1);
  }
 }}finally{queryDepth--;snapshot.readers--;ids.length=0;}
}
export function raycastEnvironment(group,raycaster){
 if(!snapshots.get(group)?.valid)prepareEnvironmentCollision(group);
 const hits=[];
 for(const entry of snapshots.get(group).entries){
  const proxy=entry.index.proxy;proxy.matrixWorld.copy(entry.matrix);
  const begin=hits.length;proxy.raycast(raycaster,hits);
  for(let i=begin;i<hits.length;i++)hits[i].object=entry.mesh;
 }
 return hits.sort((a,b)=>a.distance-b.distance);
}
