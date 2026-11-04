import * as T from './three.module.js';
import { SpartanRagdoll } from './ragdoll.js';
import { MapCollision } from './map-collision.js';
import {BakeEnvironmentCache} from './bake-environment-cache.js';
export const RAGDOLL_BAKE_VERSION='corpse-physics-v3-recorded-environment';
export function serializeBakeRig(rig){
 return {root:{position:rig.root.position.toArray(),rotation:rig.root.quaternion.toArray(),scale:rig.root.scale.toArray(),parentWorld:rig.root.parent?.matrixWorld.toArray()||new T.Matrix4().toArray()},bones:rig.bones.map(b=>({name:b.name,parent:rig.bones.indexOf(b.parent),position:b.position.toArray(),rotation:b.quaternion.toArray(),scale:b.scale.toArray()}))};
}
export function createBakeRig(data){
 const parent=new T.Object3D();parent.matrix.fromArray(data.root.parentWorld);parent.matrixAutoUpdate=false;
 const root=new T.Object3D();root.position.fromArray(data.root.position);root.quaternion.fromArray(data.root.rotation);root.scale.fromArray(data.root.scale);parent.add(root);
 const bones=data.bones.map(d=>{const b=new T.Bone();b.name=d.name;b.position.fromArray(d.position);b.quaternion.fromArray(d.rotation);b.scale.fromArray(d.scale);return b;});
 bones.forEach((b,i)=>(data.bones[i].parent<0?root:bones[data.bones[i].parent]).add(b));parent.updateMatrixWorld(true);
 return {root,bones,byName:Object.fromEntries(bones.map(b=>[b.name,b]))};
}
export function createBakeCollision(data){
 const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(data.positions,3));geometry.setIndex(new T.BufferAttribute(data.indices,1));
 const mesh=new T.Mesh(geometry);mesh.matrix.fromArray(data.matrixWorld||new T.Matrix4().toArray());mesh.matrixAutoUpdate=false;mesh.updateMatrixWorld(true);
 return new MapCollision(mesh);
}
export function configureBakeEnvironment(collision,payload){
 const enabled=payload.enabledTriangles;collision.mesh.userData.triangleEnabled=enabled?t=>enabled[t]!==0:null;
 if(payload.environmentMeshes){(collision.bakeEnvironments??=new BakeEnvironmentCache()).configure(collision,payload);return;}
 const vertices=payload.environmentVertices,ids=payload.environmentFaceIndices;
 // Environment snapshot is world-space, in the original callback order.
 const triangles=[];if(vertices)for(let i=0;i<vertices.length;i+=9){const a=new T.Vector3().fromArray(vertices,i),b=new T.Vector3().fromArray(vertices,i+3),c=new T.Vector3().fromArray(vertices,i+6);triangles.push({a,b,c,id:ids?.[i/9]??-1,box:new T.Box3().setFromPoints([a,b,c])});}
 collision.mesh.userData.environmentTriangles=(box,callback)=>{for(const t of triangles)if(box.intersectsBox(t.box))callback(t.a,t.b,t.c,t.id);};
}
export function createBakeSimulation(payload,collision,configure=true){
 if(configure)configureBakeEnvironment(collision,payload);const rig=createBakeRig(payload.rig);
 const ragdoll=new SpartanRagdoll(rig,payload.profile,new T.Vector3(...payload.velocity),(p,r,old)=>collision.contacts(p,r,old),!!payload.recordedTranslation);
 if(payload.initialState)ragdoll.restoreState(payload.initialState);
 return ragdoll;
}
export function writeBakeState(ragdoll,states,index){
 let offset=index*ragdoll.bodies.length*14;for(const b of ragdoll.bodies){b.position.toArray(states,offset);offset+=3;b.previous.toArray(states,offset);offset+=3;b.rotation.toArray(states,offset);offset+=4;b.previousRotation.toArray(states,offset);offset+=4;}
}
export function sampledBakeState(result,index){
 if(!Number.isInteger(index)||index<0||index>=result.samples)throw Error('Corpse cache tick outside prepared interval');
 const bodies=[];let o=index*result.bodyCount*14;for(let i=0;i<result.bodyCount;i++){bodies.push({position:Array.from(result.states.subarray(o,o+3)),previous:Array.from(result.states.subarray(o+3,o+6)),rotation:Array.from(result.states.subarray(o+6,o+10)),previousRotation:Array.from(result.states.subarray(o+10,o+14))});o+=14;}
 return {tick:result.startTick+index,bodies};
}
export function restoreBakedTick(ragdoll,anchor,result,index){
 if(!Number.isInteger(index)||index<0||index>=result.samples)throw Error('Corpse cache tick outside prepared interval');
 ragdoll.endPresentation();ragdoll.tick=result.startTick+index;
 let offset=index*result.bodyCount*14;
 for(const body of ragdoll.bodies){body.position.fromArray(result.states,offset);body.previous.fromArray(result.states,offset+3);body.rotation.fromArray(result.states,offset+6);body.previousRotation.fromArray(result.states,offset+10);offset+=14;}
 anchor.fromArray(result.anchors,index*3);
}
