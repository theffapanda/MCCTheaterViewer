import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {openArchive} from '../tools/asset-archive.cjs';
const archive=openArchive(new URL('../generated/assets.zip',import.meta.url));
const three=archive.read('slice/three.core.js').toString();archive.close();
const url=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const threeUrl=url(three),T=await import(threeUrl);
let source=fs.readFileSync(new URL('../web/slice/native-object-lighting.js',import.meta.url),'utf8');
source=source.replace("'./three.module.js'",JSON.stringify(threeUrl))
 .replace(/import \{ loadMaterialResources[^}]*\}[^\n]+/,'const loadMaterialResources=()=>{},slotTexture=(r,n,f)=>r.textures.get(f),slotTextureReady=(r,n,f)=>r.textures.has(f);')
 .replace(/import '\.\/native-particle-functions.js';/,'')
 .replace(/import \{prepareNativeTexture\}[^\n]+/,'const prepareNativeTexture=()=>{};')
 .replace(/import \{LightingInputCache\}[^\n]+/,'class LightingInputCache {update(){return true;}}')
 .replace(/import \{LightingCoverage\}[^\n]+/,'class LightingCoverage {}')
 .replace(/import \{updateVisibleWorldMatrices\}[^\n]+/,'const updateVisibleWorldMatrices=scene=>scene.updateMatrixWorld(true);')
 .replace("'./scene-radiance.js'",JSON.stringify(new URL('../web/slice/scene-radiance.js',import.meta.url).href))
 .replace("'./lighting-minimum.js'",JSON.stringify(new URL('../web/slice/lighting-minimum.js',import.meta.url).href))
 .replace("'./native-material-functions.js'",JSON.stringify(new URL('../web/slice/native-material-functions.js',import.meta.url).href))
 .replace("'./native-object-functions.js'",JSON.stringify(new URL('../web/slice/native-object-functions.js',import.meta.url).href));
globalThis.window={HaloPrototype:{}};
const {NativeObjectLighting}=await import(url(source));
const scene=new T.Scene(),camera=new T.PerspectiveCamera(60,1,.1,100);
camera.updateMatrixWorld();
const probe={direction:[0,0,1],intensity:[1,1,1]},packet={lighting:new Float32Array(40)};
let queries=0;
const lighting=Object.assign(Object.create(NativeObjectLighting.prototype),{
 entries:new Map(),cache:new Map(),subjectInputs:new Map(),activeSubjects:new Set(),reasons:new Set(),pendingBindings:new Map(),minimumBindings:new Map(),status:{state:'ready'},
 coverage:{begin(){},add(){},snapshot(){return {materials:0,objects:0,issues:[]};}},
 api:{Halo3PlaybackProbes:{updateReplayCache(){queries++;return {probe};}},Halo3ActorLighting:{packet:()=>packet},Halo3Spatial:{locate:()=>({outside:false})}},
 local:{scene:{lightingSpatial:{bsps:[]}}},resources:{cubes:new Map()},queries:{geometry:s=>({position:s.position,radius:1})}
});
function actor(id,x,z){
 const root=new T.Group(),material=new T.MeshStandardMaterial();
 material.userData.nativeMaterial={model:'actor',name:'body'};
 const mesh=new T.Mesh(new T.BoxGeometry(1,1,1),material);root.add(mesh);root.position.set(x,0,z);
 root.userData.lightingSubject={id,tag:'actor',kind:'player',position:[x,0,z]};scene.add(root);
 const uniforms={};for(const n of ['objectProbeEnabled','objectChangeCount','objectDecalChange','objectEmission','objectAuthoredBasis','objectBumpDetail','objectEnvironment'])uniforms[n]={value:false};
 uniforms.objectSH={value:null};uniforms.objectDirection={value:new T.Vector3()};uniforms.objectIntensity={value:new T.Vector3()};
 lighting.entries.set(material,{uniforms,binding:{categories:[]}});return {root,mesh,uniforms};
}
const front=actor('front',0,-10),behind=actor('behind',0,10);
const update=(cullLighting=true)=>lighting.update(scene,{clock:100,seekEpoch:1,worldCamera:camera,height:1080,cullLighting});
update();assert.equal(queries,1);assert.equal(front.uniforms.objectProbeEnabled.value,true);assert.equal(behind.uniforms.objectProbeEnabled.value,false);
assert.equal(lighting.status.culledRoots,1);
// Immediate player/camera switch at the identical clock: no timer or preload.
camera.rotation.y=Math.PI;update();assert.equal(queries,2);assert.equal(behind.uniforms.objectProbeEnabled.value,true);assert.equal(front.uniforms.objectProbeEnabled.value,false);
update(false);assert.equal(lighting.status.subjects,2,'Orbit processes both roots');
front.mesh.frustumCulled=false;update();assert.equal(lighting.status.subjects,2,'Unknown/unsupported bounds remain lit');
front.mesh.visible=false;update();assert.equal(lighting.status.subjects,1,'Hidden geometry does not require lighting');
assert.equal(behind.uniforms.objectSH.value,packet.lighting,'Reuse immutable packed SH upload');
// First-person geometry can be between the world and foreground near planes.
front.root.visible=false;behind.root.visible=false;camera.rotation.y=0;
const weapon=actor('near-weapon',0,-.05);weapon.mesh.scale.setScalar(.005);
const foregroundCamera=new T.PerspectiveCamera(60,1,.01,100);foregroundCamera.updateMatrixWorld();
update();assert.equal(lighting.status.subjects,0,'World projection excludes the near weapon');
lighting.update(scene,{clock:100,seekEpoch:1,worldCamera:camera,height:1080,cullLighting:true,
 foregroundPass:{cameraFor:mesh=>mesh===weapon.mesh?foregroundCamera:camera}});
assert.equal(lighting.status.subjects,1,'Lighting uses the projection that draws the first-person mesh');
assert.equal(weapon.uniforms.objectProbeEnabled.value,true);
delete globalThis.window;

const context=vm.createContext({console,structuredClone});
vm.runInContext(fs.readFileSync(new URL('../web/halo3-playback-probes.js',import.meta.url),'utf8'),context);
vm.runInContext(`
globalThis.samples=0;
globalThis.Halo3ObjectLighting={updateProbeCache(state,input,produce){const result=produce();return {...state,current:result.probe,lastUpdateFrame:input.frame};}};
globalThis.subject={tag:'a',position:[1,2,3],up:[0,0,1],basis:[[1,0,0],[0,1,0],[0,0,1]],scale:1};
globalThis.queries={geometry:()=>({position:[1,2,3],radius:1,type:0}),sample:()=>{samples++;return {resolved:true,sh:[[1],[2],[3]]};}};
globalThis.sample=(previous,clock,seekEpoch=1)=>Halo3PlaybackProbes.updateReplayCache(previous,subject,{clock,seekEpoch,importance:10},queries);
globalThis.first=sample(null,10);globalThis.second=sample(first,11);
`,context);
assert.equal(context.samples,1,'Unchanged air fallback must not repeat its map query');
assert.equal(context.first.probe,context.second.probe);
vm.runInContext('subject.position[0]=9;globalThis.moved=sample(second,12)',context);
assert.equal(context.samples,2,'In-place pose changes query immediately');
vm.runInContext('globalThis.sought=sample(moved,12,2)',context);
assert.equal(context.samples,3,'Explicit seek creates fresh lighting');
vm.runInContext('sample(sought,8,2)',context);assert.equal(context.samples,4,'Rewind creates fresh lighting');
vm.runInContext('queries.geometry=()=>({position:[1,2,3],radius:1,type:6});globalThis.special=sample(null,20);sample(special,21)',context);
assert.equal(context.samples,5,'Stationary specialized probes reuse exact static results');
console.log('Lighting work: current-camera culling, Orbit, immediate switches/seeks, unsupported bounds and exact static-probe reuse passed.');
