import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const archive=require('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
const output=path.join(root,'.local-smoke/vehicle-deformation-test');fs.mkdirSync(output,{recursive:true});
try{
 for(const name of ['three.module.js','three.core.js'])fs.writeFileSync(path.join(output,name),archive.read('slice/'+name));
 fs.writeFileSync(path.join(output,'package.json'),'{"type":"module"}\n');
 fs.copyFileSync(path.join(root,'desktop/web/slice/vehicle-deformation.js'),path.join(output,'vehicle-deformation.js'));
 const T=await import(pathToFileURL(path.join(output,'three.module.js'))),{createVehicleDeformer}=await import(pathToFileURL(path.join(output,'vehicle-deformation.js')));
 const playback=require('../web/vehicle-playback.js'),hash='06a5828014dfc222e4e82cb2ec1eb3723164d3d681c040f62910f291e4686c14';
 const assets=JSON.parse(archive.read('animated/interactions/'+hash+'.json'));
 for(const tag of [1687,1692]){
  const def=assets.vehicles.find(v=>v.id===tag),model=assets.models.find(m=>m.id===def.model.id);
  const d=JSON.parse(archive.read('animated/interactions/'+assets.assets[model.render.id].file));
  const chosen=new Set(playback.selection(def,model,null,null).sections),selected=d.meshes.filter(m=>chosen.has(m.index));
  const unpack=(s,C)=>new C(Uint8Array.from(Buffer.from(s,'base64')).buffer);
  const instance=new T.Group();
  for(const m of selected){const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(unpack(m.positions,Float32Array),3));g.setAttribute('normal',new T.BufferAttribute(unpack(m.normals,Float32Array),3));instance.add(new T.Mesh(g,new T.MeshBasicMaterial()));}
  const originals=instance.children.map(m=>m.geometry),originalPositions=originals.map(g=>Array.from(g.attributes.position.array));
  const bindNodes=d.bones.map(n=>({name:n.name,parent:n.parent,translation:n.position,rotation:n.rotation,scale:n.scale[0]}));
  const deform=createVehicleDeformer(instance,d,selected,{bindNodes});assert.ok(deform);
  const pose=playback.turretPose(model,{orientation:{forward:[1,0,0],left:[0,1,0],up:[0,0,1]}},[0,1,0]);
  assert.equal(deform.apply(pose),true);
  let moved=0;
  for(const [i,mesh]of instance.children.entries()){
   assert.notEqual(mesh.geometry,originals[i],'each animated vehicle owns its mutable geometry');
   assert.deepEqual(Array.from(originals[i].attributes.position.array),originalPositions[i],'shared template stays intact');
   for(const [j,value]of mesh.geometry.attributes.position.array.entries()){
    assert.ok(Number.isFinite(value));if(Math.abs(value-originalPositions[i][j])>.01)moved++;
   }
  }
  assert.ok(moved>100,'real turret vertices swivel, not only diagnostics');
  const attribute=instance.children[0].geometry.attributes.position,version=attribute.version;
  const swivel=Array.from(attribute.array);
  deform.apply(structuredClone(pose));
  assert.equal(attribute.version,version,'identical node values do not reskin or upload');
  pose.nodes[0].translation[0]+=.25;
  deform.apply(pose);
  assert.equal(attribute.version,version+1,'in-place pose mutation reskins');
  assert.notDeepEqual(Array.from(attribute.array),swivel);
  pose.nodes[0].translation[0]-=.25;
  deform.apply(pose);
  assert.deepEqual(Array.from(attribute.array),swivel,'reverse pose restores exact geometry');
  deform.restore();
  for(const [i,mesh]of instance.children.entries())assert.deepEqual(Array.from(mesh.geometry.attributes.position.array),originalPositions[i]);
  deform.apply(pose);
  assert.deepEqual(Array.from(attribute.array),swivel,'restore invalidates the retained pose');
  deform.dispose();
 }
 // PRT on a posed warthog (vehicle-motion.js overlays): ambient transfer is kept as authored, linear
 // band-1 vectors turn with each vertex's skin rotation, quadratic transfer is dropped to static_sh.
 {
  const motion=require('../web/vehicle-motion.js'),standoff='cf446dad65705482e80f190cdb7cfed48d204f863c0c74c4d70e2bce6145809a';
  const motionAssets=JSON.parse(fs.readFileSync(path.join(root,'desktop/web/slice/assets/vehicle-motion.json'),'utf8')),hog=motionAssets.maps[standoff].vehicles[783];
  const assets=JSON.parse(archive.read('animated/interactions/'+standoff+'.json')),def=assets.vehicles.find(v=>v.id===783),model=assets.models.find(m=>m.id===def.model.id);
  const d=JSON.parse(archive.read('animated/interactions/'+assets.assets[model.render.id].file));
  const chosen=new Set(playback.selection(def,model,null,null).sections),selected=d.meshes.filter(m=>chosen.has(m.index));
  const unpack=(s,C)=>new C(Uint8Array.from(Buffer.from(s,'base64')).buffer);
  const instance=new T.Group(),bindNodes=d.bones.map(n=>({name:n.name,parent:n.parent,translation:n.position,rotation:n.rotation,scale:n.scale[0]}));
  for(const m of selected){const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(unpack(m.positions,Float32Array),3));g.setAttribute('normal',new T.BufferAttribute(unpack(m.normals,Float32Array),3));instance.add(new T.Mesh(g,new T.MeshBasicMaterial()));}
  const deform=createVehicleDeformer(instance,d,selected,{bindNodes});assert.ok(deform);
  const tire=bindNodes.findIndex(n=>n.name==='lf_tire'),types=[2,1,3],prt=[];
  instance.children.forEach((mesh,i)=>{
   const count=mesh.geometry.attributes.position.count,a=new Float32Array(count*4),c=new Float32Array(count*4);
   for(let v=0;v<count;v++){a.set([.6,.9,.2,.7],v*4);c[v*4+3]=types[i%types.length];}
   mesh.geometry.setAttribute('nativePrtA',new T.BufferAttribute(a,4));mesh.geometry.setAttribute('nativePrtB',new T.BufferAttribute(new Float32Array(count*4),4));mesh.geometry.setAttribute('nativePrtC',new T.BufferAttribute(c,4));
   prt.push({mesh,type:types[i%types.length],before:a.slice(),joints:unpack(selected[i].joints,Uint16Array),weights:unpack(selected[i].weights,Float32Array)});
  });
  const graph=motionAssets.graphs[hog.graph],base=bindNodes.map(n=>({...n,translation:[...n.translation],rotation:[...n.rotation]}));
  const pose={nodes:motion.compose({graph,vehicle:hog,base,inputs:{jeep:{frontTire:1.25*.25,rearTire:0,steering:0},suspension:null}}).nodes};
  assert.equal(deform.apply(pose),true);
  // Skin rotation of the turned tire, exactly as the deformer builds it.
  const world=nodes=>{const out=[];const at=i=>out[i]??=(nodes[i].parent<0?new T.Matrix4():at(nodes[i].parent).clone()).multiply(new T.Matrix4().compose(new T.Vector3(...nodes[i].translation),new T.Quaternion(...nodes[i].rotation).normalize(),new T.Vector3(1,1,1)));nodes.forEach((_,i)=>at(i));return out;};
  const skin=world(pose.nodes)[tire].clone().multiply(world(bindNodes)[tire].clone().invert());
  let rotated=0,kept=0;
  for(const item of prt){
   const a=item.mesh.geometry.getAttribute('nativePrtA');
   if(item.type===3){assert.equal(a,undefined,'quadratic PRT is dropped when posed');continue;}
   for(let v=0;v<a.count;v++){
    const o=v*4,onTire=item.weights[o]===1&&item.joints[o]===tire,hull=item.weights[o]===1&&item.joints[o]===0;
    if(item.type===1||hull){for(let k=0;k<4;k++)assert.equal(a.array[o+k],item.before[o+k]);kept++;continue;}
    if(!onTire)continue;
    const b=new T.Vector3(2*item.before[o+3]-1,2*item.before[o+1]-1,-(2*item.before[o+2]-1)).applyMatrix4(new T.Matrix4().extractRotation(skin));
    assert.ok(Math.abs(a.array[o+3]-(b.x+1)/2)<1e-5&&Math.abs(a.array[o+1]-(b.y+1)/2)<1e-5&&Math.abs(a.array[o+2]-(1-b.z)/2)<1e-5,'linear band-1 vector turns with the tire');
    assert.equal(a.array[o],item.before[o],'c0 is rotation invariant');rotated++;
   }
  }
  assert.ok(rotated>50&&kept>50,`tire vectors turned (${rotated}) and fixed vectors kept (${kept})`);
  deform.restore();
  for(const item of prt){const a=item.mesh.geometry.getAttribute('nativePrtA');if(a)assert.deepEqual(Array.from(a.array),Array.from(item.before),'restore returns the authored transfer');}
  deform.dispose();
 }
 console.log('Actual chaingun and Gauss meshes swivel with isolated geometry; restoration and finite skinning passed; posed warthog PRT keeps ambient, turns linear and drops quadratic transfer.');
}finally{archive.close();}
