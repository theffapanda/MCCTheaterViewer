import * as T from './three.module.js';
import {prepareEnvironmentCollision,queryEnvironmentTriangles} from './environment-collision.js';

function copyArray(array){return array==null?null:ArrayBuffer.isView(array)?new array.constructor(array):Array.from(array);}
function byteSize(array){return array?.byteLength??(array?.length??0)*8;}
function exactArray(a,b){
 if(a==null||b==null)return a===b;
 if(a.constructor!==b.constructor||a.length!==b.length)return false;
 if(ArrayBuffer.isView(a)&&ArrayBuffer.isView(b)){
  if(a.byteLength!==b.byteLength)return false;
  if((a.byteOffset|b.byteOffset|a.byteLength)%4===0){const x=new Uint32Array(a.buffer,a.byteOffset,a.byteLength/4),y=new Uint32Array(b.buffer,b.byteOffset,b.byteLength/4);for(let i=0;i<x.length;i++)if(x[i]!==y[i])return false;}
  else{const x=new Uint8Array(a.buffer,a.byteOffset,a.byteLength),y=new Uint8Array(b.buffer,b.byteOffset,b.byteLength);for(let i=0;i<x.length;i++)if(x[i]!==y[i])return false;}
 }else for(let i=0;i<a.length;i++)if(!Object.is(a[i],b[i]))return false;
 return true;
}
function hint(array){const length=array.length;return `${array.constructor.name}:${length}:${array[0]}:${array[length>>1]}:${array[length-1]}`;}

// Worker-local, exact-input reuse. Bucket keys are never identity attestations:
// every hit verifies complete immutable input bytes, ordering and transforms.
// A new MapCollision instance owns a new cache on map initialization.
export class BakeEnvironmentCache {
 constructor({geometryBytes=32*1024*1024,geometryCount=128,snapshotBytes=8*1024*1024,snapshotCount=32}={}){
  Object.assign(this,{geometryBytes,geometryCount,snapshotBytes,snapshotCount});this.geometries=new Map();this.geometryBuckets=new Map();this.snapshots=new Map();this.snapshotBuckets=new Map();this.geometryUsed=0;this.snapshotUsed=0;
  this.stats={geometryBuilds:0,geometryHits:0,snapshotBuilds:0,snapshotHits:0,geometryEvictions:0,snapshotEvictions:0};
 }
 touchGeometry(entry){if(this.geometries.has(entry)){this.geometries.delete(entry);this.geometries.set(entry,true);}}
 removeSnapshot(entry){if(!this.snapshots.delete(entry))return;this.snapshotUsed-=entry.bytes;const bucket=this.snapshotBuckets.get(entry.key),index=bucket.indexOf(entry);bucket.splice(index,1);if(!bucket.length)this.snapshotBuckets.delete(entry.key);this.stats.snapshotEvictions++;}
 removeGeometry(entry){
  if(!this.geometries.delete(entry))return;this.geometryUsed-=entry.bytes;const bucket=this.geometryBuckets.get(entry.key);bucket.splice(bucket.indexOf(entry),1);if(!bucket.length)this.geometryBuckets.delete(entry.key);
  for(const snapshot of this.snapshots.keys())if(snapshot.meshes.some(m=>m.geometry===entry))this.removeSnapshot(snapshot);
  this.stats.geometryEvictions++;
 }
 geometry(data){
  const key=hint(data.positions)+'|'+hint(data.indices),bucket=this.geometryBuckets.get(key);
  if(bucket)for(const entry of bucket)if(exactArray(entry.positions,data.positions)&&exactArray(entry.indices,data.indices)){this.stats.geometryHits++;this.touchGeometry(entry);return entry;}
  const positions=copyArray(data.positions),indices=copyArray(data.indices),geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(positions,3));geometry.setIndex(new T.BufferAttribute(indices,1));
  const entry={key,positions,indices,geometry,bytes:byteSize(positions)+byteSize(indices)};this.stats.geometryBuilds++;
  if(entry.bytes<=this.geometryBytes&&this.geometryCount>0){while(this.geometries.size&&(this.geometryUsed+entry.bytes>this.geometryBytes||this.geometries.size>=this.geometryCount))this.removeGeometry(this.geometries.keys().next().value);let list=this.geometryBuckets.get(key);if(!list){list=[];this.geometryBuckets.set(key,list);}list.push(entry);this.geometries.set(entry,true);this.geometryUsed+=entry.bytes;}
  return entry;
 }
 matches(entry,payload){
  if(!exactArray(entry.enabled,payload.enabledTriangles)||entry.meshes.length!==payload.environmentMeshes.length)return false;
  for(let i=0;i<entry.meshes.length;i++){const cached=entry.meshes[i],input=payload.environmentMeshes[i];if(!exactArray(cached.geometry.positions,input.positions)||!exactArray(cached.geometry.indices,input.indices)||!exactArray(cached.matrix,input.matrixWorld))return false;}
  return true;
 }
 snapshot(payload){
  const key=`${payload.id??'static'}:${payload.environmentMeshes.length}:${payload.enabledTriangles?.length??0}`,bucket=this.snapshotBuckets.get(key);
  if(bucket)for(const entry of bucket)if(this.matches(entry,payload)){this.stats.snapshotHits++;this.snapshots.delete(entry);this.snapshots.set(entry,true);for(const mesh of entry.meshes)this.touchGeometry(mesh.geometry);return entry;}
  const group=new T.Group(),meshes=[];
  for(const input of payload.environmentMeshes){const geometry=this.geometry(input),matrix=copyArray(input.matrixWorld),mesh=new T.Mesh(geometry.geometry);mesh.matrix.fromArray(matrix);mesh.matrixAutoUpdate=false;group.add(mesh);meshes.push({geometry,matrix});}
  prepareEnvironmentCollision(group);
  const enabled=copyArray(payload.enabledTriangles),entry={key,group,meshes,enabled,bytes:byteSize(enabled)};this.stats.snapshotBuilds++;
  if(entry.bytes<=this.snapshotBytes&&this.snapshotCount>0&&meshes.every(m=>this.geometries.has(m.geometry))){while(this.snapshots.size&&(this.snapshotUsed+entry.bytes>this.snapshotBytes||this.snapshots.size>=this.snapshotCount))this.removeSnapshot(this.snapshots.keys().next().value);let list=this.snapshotBuckets.get(key);if(!list){list=[];this.snapshotBuckets.set(key,list);}list.push(entry);this.snapshots.set(entry,true);this.snapshotUsed+=entry.bytes;}
  return entry;
 }
 configure(collision,payload){const entry=this.snapshot(payload);collision.mesh.userData.triangleEnabled=entry.enabled?t=>entry.enabled[t]!==0:null;collision.mesh.userData.environmentTriangles=(box,callback)=>queryEnvironmentTriangles(entry.group,box,callback);}
}
