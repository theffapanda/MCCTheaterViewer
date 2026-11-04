import assert from 'node:assert/strict';
import * as T from '../web/slice/three.module.js';
import {ModelGeometryPool} from '../web/slice/prototype-character-resources.js';
const pool=new ModelGeometryPool(T,()=>{});
for(let seed=0;seed<256;seed++){
 const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));geometry.setIndex([0,1,2]);geometry.userData.nativeImmutableLayout=true;
 const materials=Array.from({length:128},()=>new T.MeshBasicMaterial());
 for(let i=0;i<1+seed%10;i++)geometry.addGroup(i*3,3,(seed*17+i*31)%128);
 const before=geometry.groups.map(g=>({...g})),a=pool.createSkinnedMesh(geometry,materials),b=pool.createSkinnedMesh(geometry,materials);
 assert.equal(a.geometry,b.geometry);assert.equal(a.material,b.material);assert.equal(a.geometry.index,geometry.index);assert.equal(a.geometry.attributes.position,geometry.attributes.position);assert.deepEqual(geometry.groups,before);
 for(let i=0;i<before.length;i++){const group=a.geometry.groups[i];assert.equal(group.start,before[i].start);assert.equal(group.count,before[i].count);assert.equal(a.material[group.materialIndex],materials[before[i].materialIndex]);}
 const sourceIndex=before[0].materialIndex,compactIndex=a.geometry.groups[0].materialIndex,replacement=new T.MeshPhysicalMaterial();materials[sourceIndex]=replacement;assert.equal(a.material[compactIndex],replacement);
 const another=new T.MeshBasicMaterial();a.material[compactIndex]=another;assert.equal(materials[sourceIndex],another);
 const secondPalette=materials.slice(),c=pool.createSkinnedMesh(geometry,secondPalette);assert.equal(c.geometry,a.geometry);assert.notEqual(c.material,a.material);secondPalette[sourceIndex]=replacement;assert.equal(c.material[compactIndex],replacement);assert.equal(a.material[compactIndex],another);
 const clone=a.clone();assert.equal(clone.geometry,a.geometry);for(let i=0;i<a.material.length;i++)assert.equal(clone.material[i],a.material[i]);
}
pool.dispose();console.log(JSON.stringify({ok:true,cases:256,stats:pool.stats}));
