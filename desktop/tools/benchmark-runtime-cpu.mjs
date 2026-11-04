// CPU kernels only: never starts the viewer or reports synthetic timings as FPS.
// node desktop/tools/benchmark-runtime-cpu.mjs <baseline-web-root> <report.json> [prior-source-root]
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import * as T from '../web/slice/three.module.js';
const beforeRoot=path.resolve(process.argv[2]),output=path.resolve(process.argv[3]);
const afterRoot=path.resolve('desktop/web');
async function moduleAt(root,name){
 if(root===afterRoot)return import(pathToFileURL(path.join(root,name)).href);
 const file=path.join(root,name),source=fs.readFileSync(file,'utf8').replace(/from ['"](\.\/[^'"]+)['"]/g,(_,dep)=>`from '${pathToFileURL(path.resolve(afterRoot,path.dirname(name),dep)).href}'`);
 return import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
}
function curveAt(root){const scope={Uint8Array,DataView,atob};vm.runInNewContext(fs.readFileSync(path.join(root,'slice/native-particle-functions.js'),'utf8'),scope);return scope.HaloNativeFunctions;}
const median=a=>[...a].sort((a,b)=>a-b)[Math.floor(a.length/2)];let sink=0;
function bench(label,before,after,iterations){
 for(let i=0;i<3;i++){before();after();}
 const run=fn=>{const t=performance.now();for(let i=0;i<iterations;i++)sink+=fn();return (performance.now()-t)/iterations;};
 run(before);run(after);const a=[],b=[];
 for(let i=0;i<9;i++){if(i%2){b.push(run(after));a.push(run(before));}else{a.push(run(before));b.push(run(after));}}
 const row={label,iterations,beforeMs:median(a),afterMs:median(b),beforeSamplesMs:a,afterSamplesMs:b};row.speedup=row.beforeMs/row.afterMs;console.log(JSON.stringify(row));return row;
}
const beforeWorld=(await moduleAt(beforeRoot,'slice/native-world-pass.js')).NativeWorldPass;
const afterWorld=(await moduleAt(afterRoot,'slice/native-world-pass.js')).NativeWorldPass;
const {ModelGeometryPool}=await moduleAt(afterRoot,'slice/prototype-character-resources.js');
function fixture(World,compact,paletteSize=10){
 const properties=new WeakMap(),context={canvas:{width:864,height:505,addEventListener(){}},isContextLost:()=>false};
 const renderer={getContext:()=>context,properties:{get:o=>{let p=properties.get(o);if(!p)properties.set(o,p={});return p;}}};
 const world=new World(renderer),scene=new T.Scene(),camera=new T.PerspectiveCamera(),pool=new ModelGeometryPool(T,()=>{}),programs=Array.from({length:64},()=>({program:{}}));
 const palettes=Array.from({length:17},()=>Array.from({length:paletteSize},()=>{const m=new T.MeshStandardMaterial();m.userData.nativeMaterial={model:'fixture'};return m;}));
 let slots=0,groups=0;
 for(let i=0;i<280;i++){
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));g.setIndex([0,1,2]);g.userData.nativeImmutableLayout=true;
  for(let j=0;j<1+i%4;j++)g.addGroup(0,3,(i*7+j*13)%paletteSize);
  const materials=palettes[i%palettes.length],mesh=compact?pool.createSkinnedMesh(g,materials):new T.SkinnedMesh(g,materials);scene.add(mesh);slots+=mesh.material.length;groups+=g.groups.length;
  for(let j=0;j<g.groups.length;j++)assert.equal(mesh.material[mesh.geometry.groups[j].materialIndex],materials[g.groups[j].materialIndex]);
 }
 for(const m of palettes.flat())world.register(m);
 const config=world.configurationKey(scene,camera);world.fastReadyVariants=new WeakMap();
 for(const [i,o]of scene.children.entries()){const program=programs[i%64];world.readyPrograms.set(program,program.program);world.fastReadyVariants.set(o,{key:world.quickObjectKey(o,config,new Map()),programs:[{program,handle:program.program}]});}
 assert.equal(world.isPrepared(scene,camera),true);
 return {world,scene,camera,slots,groups,run:()=>Number(world.isPrepared(scene,camera))};
}
const legacy=fixture(beforeWorld,false),candidate=fixture(afterWorld,true);
assert.equal(legacy.groups,candidate.groups);
const rows=[bench('complete readiness scan, 280 meshes / 2,800 material slots',legacy.run,candidate.run,150)];
if(process.argv[4]){
 const priorWorld=(await moduleAt(path.resolve(process.argv[4]),'slice/native-world-pass.js')).NativeWorldPass;
 const prior=fixture(priorWorld,true);
 rows.push(bench('additional readiness fix, compact palettes before/after CPU changes',prior.run,candidate.run,150));
}
// Exact normal selection, with the measured scene's large hidden inventory.
function normalAt(root){const s=fs.readFileSync(path.join(root,'slice/native-object-lighting.js'),'utf8'),end=s.indexOf('const target=this.normalPassTarget'),start=s.lastIndexOf('const fpRoots=this.lastForegroundRoots',end);assert(start>=0);return new Function('scene','window',s.slice(start,end)+';return {hidden,kept};');}
const normalScene=new T.Scene(),visible=new T.Group(),hidden=new T.Group();hidden.visible=false;normalScene.add(visible,hidden);
const mat=new T.MeshStandardMaterial(),entries=new Map([[mat,{blendMode:'opaque'}]]);
for(let i=0;i<280;i++)visible.add(new T.Mesh(undefined,mat));
for(let i=0;i<740;i++)visible.add(new T.Object3D());
for(let i=0;i<27623;i++)hidden.add(new T.Object3D());
const owner={entries,lastForegroundRoots:new Set()},oldNormal=normalAt(beforeRoot),newNormal=normalAt(afterRoot);
function normalRun(fn){const r=fn.call(owner,normalScene,{HaloPrototype:{}});for(const node of r.hidden)node.visible=true;return r.kept.filter(o=>o.parent===visible).length;}
assert.equal(normalRun(oldNormal),normalRun(newNormal));
rows.push(bench('normal-pass selection, 28,646 nodes / hidden inventory',()=>normalRun(oldNormal),()=>normalRun(newNormal),300));
const oldCurve=curveAt(beforeRoot),newCurve=curveAt(afterRoot),definitions=Array.from({length:128},(_,i)=>{const b=new Uint8Array(64),v=new DataView(b.buffer);b[0]=4;b[1]=i%16;v.setFloat32(4,-.5,true);v.setFloat32(8,2,true);for(let j=32;j<64;j+=4)v.setFloat32(j,(i+j)/64,true);return {Function:{Data:Buffer.from(b).toString('base64')},__enums:{InputVariable:0,RangeVariable:1}};});
function curveRun(api){let sum=0;for(let i=0;i<definitions.length;i++)sum+=api.evaluateTagProperty(definitions[i],[.37,.81]);return sum;}
assert.equal(curveRun(oldCurve),curveRun(newCurve));
rows.push(bench('128 native tag-property evaluations',()=>curveRun(oldCurve),()=>curveRun(newCurve),2000));
const colors=Array.from({length:128},(_,i)=>{const b=new Uint8Array(64),v=new DataView(b.buffer);b[0]=4;b[2]=i%5;for(let j=4;j<=16;j+=4)v.setUint32(j,(i*95768921+j*1257813)>>>0,true);return b;});
function colorRun(api){let sum=0;for(const b of colors){const rgb=api.definitionColor(b,.37);sum+=rgb[0]+rgb[1]+rgb[2];}return sum;}
assert.equal(colorRun(oldCurve),colorRun(newCurve));
rows.push(bench('128 native color evaluations',()=>colorRun(oldCurve),()=>colorRun(newCurve),2000));
const report={schema:'mcc-runtime-cpu-kernels/v1',scope:'Node CPU kernels; synthetic fixtures near observed node/slot counts, mock GL readiness handles; no viewer execution; no FPS claim',baseline:beforeRoot,candidate:afterRoot,fixture:{meshes:280,rigPalettes:17,paletteSize:10,baselineSlots:legacy.slots,candidateSlots:candidate.slots,drawGroups:candidate.groups},rows,sink};
fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2));
