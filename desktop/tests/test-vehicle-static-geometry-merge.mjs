import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const require=createRequire(import.meta.url),root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const source=fs.readFileSync(path.join(root,'web/slice/vehicles.js'),'utf8');
const start=source.indexOf('export function mergeStaticVehicleMeshes('),end=source.indexOf('export function recordedSeatEdges(',start);
assert(start>=0&&end>start,'vehicle rest-pose merge is in the live renderer');

class BufferAttribute{constructor(array,itemSize,normalized=false){Object.assign(this,{array,itemSize,normalized,count:array.length/itemSize});}}
class BufferGeometry{
 constructor(){this.attributes={};this.groups=[];this.userData={};}
 setAttribute(name,value){this.attributes[name]=value;return this;}
 getAttribute(name){return this.attributes[name];}
 setIndex(value){this.index=value;return this;}
 addGroup(start,count,materialIndex){this.groups.push({start,count,materialIndex});}
 computeBoundingSphere(){this.boundingSphere={};}
}
class Mesh{
 constructor(geometry,material){Object.assign(this,{geometry,material,isMesh:true,renderOrder:0,position:{lengthSq:()=>0},quaternion:{x:0,y:0,z:0,w:1},scale:{x:1,y:1,z:1}});}
}
class Group{constructor(){this.children=[];}add(child){this.children.push(child);return this;}}
const T={BufferAttribute,BufferGeometry,Mesh,Group,NormalBlending:1};
const merge=vm.runInNewContext(source.slice(start,end).replace('export function','function')+'\nmergeStaticVehicleMeshes',{T,Uint32Array});
const unpack=(encoded,Type)=>{const bytes=Buffer.from(encoded,'base64');return new Type(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));};
const archive=require('../tools/asset-archive.cjs').openArchive(path.join(root,'generated/assets.zip'));
let interactions;
try{interactions=JSON.parse(archive.read('animated/interactions/06a5828014dfc222e4e82cb2ec1eb3723164d3d681c040f62910f291e4686c14.json'));}
finally{archive.close();}
function model(id){const archive=require('../tools/asset-archive.cjs').openArchive(path.join(root,'generated/assets.zip'));try{return JSON.parse(archive.read('animated/interactions/'+interactions.assets[id].file));}finally{archive.close();}}
function original(model){
 const materials=model.materials.map((m,index)=>({transparent:false,depthWrite:true,blending:T.NormalBlending,visible:!!(m.baseMap?.file||m.texture||m.spawnMaterial),userData:{nativeMaterial:{model:model.tag,index,name:m.name}}}));
 const children=[];
 for(const mesh of model.meshes){const g=new BufferGeometry();
  for(const [name,field,Type,size]of [['position','positions',Float32Array,3],['uv','uvs',Float32Array,2],['normal','normals',Float32Array,3]])g.setAttribute(name,new BufferAttribute(unpack(mesh[field],Type),size));
  g.setIndex(new BufferAttribute(unpack(mesh.indices,Uint32Array),1));
  for(const group of mesh.groups)if(!model.worldBindBaked||materials[group.material]?.visible)g.addGroup(group.start,group.count,Math.max(0,group.material));
  if(g.groups.length)children.push(new Mesh(g,materials));
 }
 return {children,materials};
}
function fingerprints(meshes){
 const hashes=new Map(),counts=new Map();
 for(const mesh of meshes)for(const group of mesh.geometry.groups){
  let hash=hashes.get(group.materialIndex);if(!hash)hashes.set(group.materialIndex,hash=crypto.createHash('sha256'));
  counts.set(group.materialIndex,(counts.get(group.materialIndex)||0)+group.count);
  for(let j=group.start;j<group.start+group.count;j++){
   const vertex=mesh.geometry.index.array[j];
   for(const name of Object.keys(mesh.geometry.attributes)){const {array,itemSize}=mesh.geometry.getAttribute(name),offset=array.byteOffset+vertex*itemSize*array.BYTES_PER_ELEMENT;
    hash.update(Buffer.from(array.buffer,offset,itemSize*array.BYTES_PER_ELEMENT));}
  }
 }
 return {counts:[...counts].sort((a,b)=>a[0]-b[0]),digests:[...hashes].map(([id,hash])=>[id,hash.digest('hex')]).sort((a,b)=>a[0]-b[0])};
}
// These transparent groups are the authored Warthog/Chopper bindings observed
// by the live scene-material trace; worldModel itself starts every slot opaque.
const translucentByTag=new Map([
 ['objects\\vehicles\\warthog\\warthog',new Set(['warthog_decal','glass','windshield','scanner','speedo','blur','tail_lights','glass_damage'])],
 ['objects\\vehicles\\brute_chopper\\brute_chopper',new Set(['brute_chopper_blur','brute_chopper_illum'])]
]);
for(const [id,label] of [[1305,'Mongoose'],[1531,'Warthog'],[3037,'Brute Chopper']]){
 const data=model(id),rest=original(data),translucent=translucentByTag.get(data.tag)||new Set();
 assert(rest.materials.every(material=>!material.transparent),`${label} starts with worldModel's opaque material defaults`);
 const isOpaque=material=>!translucent.has(material.userData.nativeMaterial.name);
 // The real template is classified through authored blend_mode queries before
 // its initially opaque materials are bound on each retained clone.
 const merged=merge(rest,isOpaque);
 for(const material of rest.materials)if(!isOpaque(material)){material.transparent=true;material.depthWrite=false;}
 assert(merged,`${label} has opaque geometry available for merging`);
 assert.deepEqual(fingerprints(merged.children),fingerprints(rest.children),`${label} preserves every source triangle, position, UV and normal by material`);
 const before=rest.children.reduce((n,mesh)=>n+mesh.geometry.groups.length,0),after=merged.children.reduce((n,mesh)=>n+mesh.geometry.groups.length,0);
 assert(before-after>10,`${label} removes draw submissions (${before} -> ${after})`);
 assert(merged.children.every(mesh=>mesh.material===rest.materials),'merged and translucent representations use the source material array');
 const expectedTranslucent=rest.children.map(mesh=>mesh.geometry.groups.filter(group=>rest.materials[group.materialIndex].transparent)).filter(groups=>groups.length);
 assert.deepEqual(merged.children.slice(0,-1).map(mesh=>mesh.geometry.groups),expectedTranslucent,`${label} retains original translucent group order by source mesh`);
 assert(merged.children.at(-1).geometry.groups.every(group=>!rest.materials[group.materialIndex].transparent),`${label} merges opaque groups only`);
 console.log(`${label}: ${before} -> ${after} draw groups; exact opaque and translucent source streams preserved`);
}

// The retained instance keeps its private deformable meshes even while the
// merged rest mesh is drawn. A node pose must switch to those original meshes
// and a return to rest must restore the merged submission.
const classStart=source.indexOf('export class Vehicles {'),classEnd=source.indexOf('export class VehicleCanvas',classStart);
assert(classStart>=0&&classEnd>classStart);
T.Vector3=class {constructor(...values){this.values=values;}};
T.Matrix4=class {makeBasis(){return this;}};
let prewarmedRoot=null;
const vmWindow={parent:{}};
const Vehicles=vm.runInNewContext(source.slice(classStart,classEnd).replace('export class','class')+'\nVehicles',{T,window:vmWindow,before:()=>true,createVehicleDeformer:root=>{prewarmedRoot=root;return {apply:()=>true,restore(){},dispose(){}};}});
const sharedMaterial={clone:()=>({private:true})},preparedTemplate={clone(){const original={material:[sharedMaterial]},merged={material:[sharedMaterial]};return {userData:{vehicleMergeCandidate:true,vehicleMerged:true},children:[original,merged],traverse(visitor){visitor(original);visitor(merged);}};}};
const prewarming=Object.create(Vehicles.prototype);
Object.assign(prewarming,{templates:new Map([['variant',preparedTemplate]]),variantSources:new Map([['variant',{model:{bones:[{name:'root',parent:-1,position:[0,0,0],rotation:[0,0,0,1],scale:[1]}]},meshes:[]}]])});
const preparedInstance=prewarming.createInstance('variant');
assert.equal(prewarmedRoot,preparedInstance.children[0],'private animated geometry is created on the retained original meshes before shader prewarm');
assert.equal(preparedInstance.userData.vehicleDeformer?.apply(),true,'the first pose reuses the precreated deformer');
assert.equal(preparedInstance.children[0].visible,false,'a clone created after finalization starts on its merged rest representation');
assert.equal(preparedInstance.children[0].material[0],preparedInstance.children[1].material[0],'both representations share one private material binding per vehicle');
assert.notEqual(preparedInstance.children[0].material[0],sharedMaterial,'vehicle materials are private to the retained instance');
const sourceRoot={visible:false},staticMesh={visible:true},instance={userData:{vehicleSourceRoot:sourceRoot,vehicleStaticMesh:staticMesh,selectionKey:'vehicle'},position:{fromArray(){}},scale:{setScalar(){}},quaternion:{setFromRotationMatrix(){}}};
let applied=0,restored=0;
instance.userData.vehicleDeformer={apply:()=>{applied++;return true;},restore:()=>{restored++;}};
const vehicles=Object.create(Vehicles.prototype);
Object.assign(vehicles,{ready:true,assets:{models:new Map([['1',{sourceMapSha256:'map',worldBindVersion:2,vertexSpace:'model-bind'}]])},source:{models:[]},instances:new Map([['vehicle',instance]]),inactiveInstances:new Map(),animationEvents:new Map(),group:{traverseVisible(){}},ensureTemplate:()=> 'vehicle'});
const state={id:'vehicle',modelTagId:1,mapSha256:'map',tagPath:'test',tagIndex:1,selection:{variant:0,sections:[]},position:[0,0,0],scale:1,orientation:{forward:[1,0,0],left:[0,1,0],up:[0,0,1]}};
vehicles.update({clock:1,instances:[state]});
assert.equal(sourceRoot.visible,false);assert.equal(staticMesh.visible,true);
vehicles.update({clock:2,instances:[{...state,nodePose:{source:'recorded'}}]});
assert.equal(applied,1);assert.equal(sourceRoot.visible,true);assert.equal(staticMesh.visible,false);
vehicles.update({clock:3,instances:[state]});
assert.equal(restored,1);assert.equal(sourceRoot.visible,false);assert.equal(staticMesh.visible,true);
// Native vehicle overlays (vehicle-motion.js) are recomposed over an active opening/closing clip;
// without a clip the overlay pose is applied as built; a turret aim pose keeps precedence.
let lastPose=null;instance.userData.vehicleDeformer={apply:pose=>{lastPose=pose;return true;},restore(){}};
vmWindow.parent.HaloVisibleVehicleAnimations={mapSha256:'map',entryFor:()=>({}),sample:({action,frame})=>({clip:'combat:'+action,frameCount:10,nodes:[{name:'root',parent:-1,translation:[frame,0,0],rotation:[0,0,0,1],scale:1}]})};
Object.assign(vehicles,{source:{models:[{render:{id:1}}]},animationEvents:new Map([['vehicle',[{key:[0,0]}]]])});
const overlays={source:'native-vehicle-overlays/jeep-hook',nodes:[{name:'root',parent:-1,translation:[9,9,9],rotation:[0,0,0,1],scale:1}],
 motion:{recompose:nodes=>nodes.map(n=>({...n,translation:[n.translation[0],1,1]})),summary:{source:'native-vehicle-overlays/jeep-hook'}}};
vehicles.update({clock:4,instances:[{...state,nodePose:overlays}]});
assert.deepEqual(lastPose.nodes[0].translation,[2,1,1],'overlays recomposed over opening frame 2');
assert.equal(instance.userData.vehicleClip.clip,'combat:opening');assert.equal(instance.userData.vehicleClip.motion.source,'native-vehicle-overlays/jeep-hook');
vehicles.update({clock:40,instances:[{...state,nodePose:overlays}]});
assert.equal(lastPose,overlays,'after the clip the overlay pose is applied directly');
vehicles.update({clock:4,instances:[{...state,nodePose:{...overlays,aimKey:[3,0]}}]});
assert.deepEqual(lastPose.aimKey,[3,0],'a turret aim pose is not replaced by the seat clip');assert.equal(lastPose.nodes,overlays.nodes);
console.log('vehicle rest/posed representation switching passed; native overlays recompose over seat clips');
