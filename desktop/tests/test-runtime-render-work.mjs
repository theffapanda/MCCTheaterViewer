import assert from 'node:assert/strict';
import * as T from '../web/slice/three.module.js';
import {NativeWorldPass} from '../web/slice/native-world-pass.js';
import {FirstPersonForegroundPass} from '../web/slice/first-person-foreground-pass.js';
import {ModelGeometryPool,compactMaterialSource} from '../web/slice/prototype-character-resources.js';

// Readiness certificates must expire on foreign callbacks, between frames,
// on array replacement, on shader changes, and when reflected handles retire.
const properties=new WeakMap(),canvas={width:32,height:32,addEventListener(){}},context={canvas,isContextLost:()=>false};
const world=new NativeWorldPass({getContext:()=>context,properties:{get:m=>{if(!properties.has(m))properties.set(m,{});return properties.get(m);}}});
const a=new T.MeshBasicMaterial(),b=new T.MeshBasicMaterial(),c=new T.MeshBasicMaterial();
const array=[a,b],scan=new Map();scan.ownedMaterialArrayScan=true;
const ids=array.map(m=>world.materialKey(m,scan));world.materialArrayKeys(array,scan,ids);
assert.equal(world.materialArrayKeys(array,scan),ids);
c.customProgramCacheKey=()=>{array[0]=c;return 'changed';};
world.materialKey(c,scan);
assert.equal(world.materialArrayKeys(array,scan),null,'foreign callback invalidates the shared-array certificate');
const plain=new Map();array[0]=a;const plainIds=array.map(m=>world.materialKey(m,plain));world.materialArrayKeys(array,plain,plainIds);
array[0]=b;assert.equal(world.materialArrayKeys(array,plain),null,'unowned scans always read live slots');
assert.equal(world.materialArrayKeys(array,new Map()),null,'no cross-frame array certificate');
const before=world.materialKey(a,new Map());a.needsUpdate=true;
assert.notEqual(world.materialKey(a,new Map()),before,'source shader revision changes the key');
// The allocation-free full material comparison must retain mutable shader inputs.
for(const [name,mutate]of [
 ['side',m=>m.side=T.DoubleSide],['transparency',m=>m.transparent=true],
 ['vertex colors',m=>m.vertexColors=true],['fog',m=>m.fog=false],
 ['wireframe',m=>m.wireframe=true],['feature threshold',m=>m.clearcoat=1],
 ['defines',m=>m.defines={TEST:1}],['clipping',m=>m.clippingPlanes=[new T.Plane()]],
 ['texture channel',m=>m.map.channel=1],['texture dimensions',m=>m.map.image.width=4],
 ['texture color space',m=>m.map.colorSpace=T.SRGBColorSpace],
 ['texture replacement',m=>m.map=new T.Texture({width:2,height:2})],
 ['compile hook',m=>m.onBeforeCompile=()=>{}],['custom key',m=>m.customProgramCacheKey=()=> 'new-key']
]){
 const m=new T.MeshBasicMaterial({map:new T.Texture({width:2,height:2})});
 const key=world.materialKey(m,new Map());assert.equal(world.materialKey(m,new Map()),key);
 mutate(m);const changed=world.materialKey(m,new Map());
 // Replacing an otherwise identical texture retains the shader key, but the
 // fast snapshot must move to the new texture and observe its next mutation.
 if(name==='texture replacement'){m.map.channel=2;assert.notEqual(world.materialKey(m,new Map()),changed);}
 else assert.notEqual(changed,key,name+' invalidates the material signature');
}
const object=new T.Mesh(new T.BoxGeometry(),a),scene=new T.Scene(),camera=new T.PerspectiveCamera();scene.add(object);
world.register=()=>{};world.configurationKey=()=> 'configuration';world.objects=()=>[object];
const program={program:{}},key=world.quickObjectKey(object,'configuration',new Map());
world.readyPrograms.set(program,program.program);world.fastReadyVariants=new WeakMap([[object,{key,programs:[{program,handle:program.program}]}]]);
let misses=0;world.readyObjects=objects=>{misses+=objects.length;return new Set();};
assert.equal(world.isPrepared(scene,camera),true);
program.program=null;assert.equal(world.isPrepared(scene,camera),false);assert.equal(misses,1,'retired GPU handle cannot certify readiness');
world.contextInvalidated=true;assert.throws(()=>world.isPrepared(scene,camera),/invalidated/);

// Compact routing skips accessor invocation, never shader invalidation. Values
// can change through either palette; only routing/layout is fixed.
{
 const pool=new ModelGeometryPool(T,()=>{}),geometry=new T.BufferGeometry();geometry.addGroup(0,3,7);
 const palette=Array.from({length:10},()=>new T.MeshBasicMaterial()),mesh=pool.createSkinnedMesh(geometry,palette);
 const pass=new NativeWorldPass(world.renderer),key=()=>pass.quickObjectKey(mesh,'fixed',new Map());
 const first=key();assert.equal(key(),first);palette[7].needsUpdate=true;assert.notEqual(key(),first);
 const second=key();palette[7]=new T.MeshBasicMaterial({vertexColors:true});assert.notEqual(key(),second);
 const third=key();mesh.material[0]=new T.MeshBasicMaterial({wireframe:true});assert.equal(palette[7],mesh.material[0]);assert.notEqual(key(),third);
 const route=compactMaterialSource(mesh.material);assert.equal(route.materials,palette);assert.deepEqual(route.slots,[7]);
 assert.throws(()=>Object.defineProperty(mesh.material,0,{value:a}));assert.throws(()=>mesh.material.push(b));
 palette[7].visible=false;assert.equal(pass.objects({traverseVisible:fn=>fn(mesh)},camera).length,0);
 palette[7].visible=true;assert.equal(pass.objects({traverseVisible:fn=>fn(mesh)},camera).length,1);
 pool.dispose();
}

// Compare the new traversal with the original implementation using actual Three
// scene graphs. Include shared materials and foreground roots beneath mesh parents.
function legacy(scene,submit,unsquished=false,transparent=null){
 const visible=o=>{for(let n=o;n;n=n.parent)if(!n.visible)return false;return true;};
 if(![...this.roots].some(r=>this.unsquishedRoots.has(r)===unsquished&&visible(r)))return;
 const hidden=[],depth=[],phased=[];
 scene.traverseVisible(object=>{
  if(!object.material)return;
  let root=object;while(root&&!this.roots.has(root))root=root.parent;
  if(!root||this.unsquishedRoots.has(root)!==unsquished){hidden.push(object);object.visible=false;return;}
  for(const material of [].concat(object.material||[])){
   if(transparent!==null&&material&&material.visible!==false&&(material.transparent===true)!==transparent){material.visible=false;phased.push(material);}
   const uniform=material?.userData?.nativeUniforms?.nativeDepthAvailable;
   if(uniform&&!depth.some(([u])=>u===uniform)){depth.push([uniform,uniform.value]);uniform.value=0;}
  }
 });
 try{return submit();}finally{for(const m of phased)m.visible=true;for(const [u,v]of depth)u.value=v;for(const o of hidden)o.visible=true;}
}
let seed=32781,cases=0;
const random=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/4294967296*n);};
for(let sample=0;sample<64;sample++){
 const scene=new T.Scene(),nodes=[scene],pass=new FirstPersonForegroundPass();
 const materials=Array.from({length:12},(_,i)=>{const m=new T.MeshBasicMaterial({transparent:i%3===0});m.visible=i%7!==0;m.userData.nativeUniforms={nativeDepthAvailable:{value:1}};return m;});
 for(let i=0;i<100;i++){
  const node=random(3)?new T.Mesh(undefined,random(3)?materials[random(12)]:[materials[random(12)],materials[random(12)]]):new T.Group();
  node.visible=random(8)!==0;nodes[random(nodes.length)].add(node);nodes.push(node);
  if(random(5)===0){pass.roots.add(node);if(random(2))pass.unsquishedRoots.add(node);}
 }
 const state=()=>[nodes.map(n=>n.visible),materials.map(m=>[m.visible,m.userData.nativeUniforms.nativeDepthAvailable.value])];
 const initial=state();
 const submitted=()=>{const result=[];scene.traverseVisible(n=>{if(n.material)for(const m of [].concat(n.material))if(m.visible)result.push([n.id,m.id,m.userData.nativeUniforms.nativeDepthAvailable.value]);});return result;};
 for(const unsquished of [false,true])for(const transparent of [null,false,true]){
  const expected=legacy.call(pass,scene,submitted,unsquished,transparent);assert.deepEqual(state(),initial);
  const actual=pass.drawForeground(scene,submitted,unsquished,transparent);assert.deepEqual(actual??[],expected??[],`submission sample ${sample}`);assert.deepEqual(state(),initial,'visibility and depth restored');cases++;
 }
 // Restoration must also survive renderer failure.
 try{pass.drawForeground(scene,()=>{throw Error('draw failed');});}catch(e){assert.equal(e.message,'draw failed');}
 assert.deepEqual(state(),initial);
}
{
 const scene=new T.Scene(),mesh=new T.Mesh(new T.BoxGeometry(),new T.MeshBasicMaterial()),pass=new FirstPersonForegroundPass();scene.add(mesh);pass.roots.add(mesh);
 let submissions=0;pass.drawForeground(scene,()=>{submissions++;},false,true);
 assert.equal(submissions,0,'empty transparent foreground does not enter renderer');assert.equal(mesh.material.visible,true);
 pass.drawForeground(scene,()=>{submissions++;},false,false);assert.equal(submissions,1,'opaque foreground still renders');
 scene.onBeforeRender=()=>{};pass.drawForeground(scene,()=>{submissions++;},false,true);
 assert.equal(submissions,2,'custom scene callback keeps original submission');
}
console.log(JSON.stringify({ok:true,foregroundCases:cases,readinessChecks:['callback mutation','unowned mutation','scan lifetime','shader revision','retired handle','context invalidation'],foregroundChecks:['submitted object/material/depth equivalence','visibility restoration','draw failure restoration']}));
