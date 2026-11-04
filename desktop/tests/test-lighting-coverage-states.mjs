import assert from 'node:assert/strict';
import fs from 'node:fs';
import {openArchive} from '../tools/asset-archive.cjs';
// The "Some source lighting unsupported" label counts only unsupported/missing-input
// rows. material_model none is implemented (objectMaterialNone); armor-light inputs
// and forward decals are recorded as 'assumption' rows that are listed, not counted.
const archive=openArchive(new URL('../generated/assets.zip',import.meta.url));
const three=archive.read('slice/three.core.js').toString();archive.close();
const url=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const threeUrl=url(three),T=await import(threeUrl);
const coverageUrl=url(fs.readFileSync(new URL('../web/slice/lighting-coverage.js',import.meta.url),'utf8'));
const {LightingCoverage}=await import(coverageUrl);

// Aggregator: assumption rows stay in issues but out of the unsupported counts.
const direct=new LightingCoverage();direct.begin();
const subject={id:'a',tag:'actor'},source=name=>({model:'actor',index:0,name});
direct.add(subject,source('decal'),'decal-lighting','approximation','assumption');
direct.add(subject,source('armor'),'armor-light-inputs','assumed inputs','assumption');
direct.add(subject,source('glass'),'specular-model','Unsupported material model: glass','unsupported');
direct.add(subject,source('pending'),'material-binding','Loading','pending');
direct.add(subject,null,'object-probe','miss','missing-input');
let snapshot=direct.snapshot();
assert.equal(snapshot.materials,1);assert.equal(snapshot.objects,1);assert.equal(snapshot.pendingMaterials,1);assert.equal(snapshot.assumedMaterials,2);
assert.deepEqual(snapshot.features.sort(),['object-probe','specular-model']);
assert.equal(snapshot.issues.length,5,'assumption rows remain listed');

// Frame loop: the real coverage rules in native-object-lighting.js.
let lightingSource=fs.readFileSync(new URL('../web/slice/native-object-lighting.js',import.meta.url),'utf8');
lightingSource=lightingSource.replace("'./three.module.js'",JSON.stringify(threeUrl))
 .replace(/import \{ loadMaterialResources[^}]*\}[^\n]+/,'const loadMaterialResources=()=>{},slotTexture=(r,n,f)=>r.textures.get(f),slotTextureReady=(r,n,f)=>r.textures.has(f);')
 .replace(/import '\.\/native-particle-functions.js';/,'')
 .replace(/import \{prepareNativeTexture\}[^\n]+/,'const prepareNativeTexture=()=>{};')
 .replace(/import \{LightingInputCache\}[^\n]+/,'class LightingInputCache {update(){return true;}}')
 .replace("'./lighting-coverage.js'",JSON.stringify(coverageUrl))
 .replace(/import \{updateVisibleWorldMatrices\}[^\n]+/,'const updateVisibleWorldMatrices=scene=>scene.updateMatrixWorld(true);')
 .replace("'./lighting-minimum.js'",JSON.stringify(new URL('../web/slice/lighting-minimum.js',import.meta.url).href))
 .replace("'./scene-radiance.js'",JSON.stringify(new URL('../web/slice/scene-radiance.js',import.meta.url).href))
 .replace(/import \{animatedMaterialParameter\}[^\n]+/,'const animatedMaterialParameter=()=>{throw Error("unused material animation stub");};')
 .replace(/import \{evaluateObjectFunction\}[^\n]+/,'const evaluateObjectFunction=()=>({value:.5});');
globalThis.window={HaloPrototype:{}};
globalThis.HaloNativeFunctions={evaluateTagProperty:()=>.5};
const realFetch=globalThis.fetch;globalThis.fetch=()=>Promise.reject(Error('no periodic table in test'));
const {NativeObjectLighting}=await import(url(lightingSource));
const scene=new T.Scene(),camera=new T.PerspectiveCamera(60,1,.1,100);camera.updateMatrixWorld();
const probe={direction:[0,0,1],intensity:[1,1,1]},packet={lighting:new Float32Array(40)};
const lighting=Object.assign(Object.create(NativeObjectLighting.prototype),{
 entries:new Map(),cache:new Map(),subjectInputs:new Map(),activeSubjects:new Set(),reasons:new Set(),pendingBindings:new Map(),minimumBindings:new Map(),status:{state:'ready'},
 coverage:new LightingCoverage(),
 api:{Halo3PlaybackProbes:{updateReplayCache(){return {probe};}},Halo3ActorLighting:{packet:()=>packet},Halo3Spatial:{locate:()=>({outside:false})}},
 local:{scene:{lightingSpatial:{bsps:[]}}},resources:{cubes:new Map()},
 queries:{geometry:s=>({position:s.position,radius:1}),objects:new Map([['actor',{data:{Functions:[{ExportName:{text:'shield_intensity'}}]}}]])}
});
const root=new T.Group();root.position.set(0,0,-10);root.userData.nativeShieldVitality=1;
root.userData.lightingSubject={id:'player',tag:'actor',kind:'player',position:[0,0,-10]};scene.add(root);
function material(name,entry){
 const m=new T.MeshStandardMaterial();m.userData.nativeMaterial={model:'actor',index:0,name};root.add(new T.Mesh(new T.BoxGeometry(1,1,1),m));
 const uniforms={};for(const n of ['objectProbeEnabled','objectChangeCount','objectDecalChange','objectEmission','objectAuthoredBasis','objectBumpDetail','objectEnvironment','objectModel','objectSimpleEmission'])uniforms[n]={value:false};
 uniforms.objectModel.value=0;uniforms.objectIllumIntensity={value:0};uniforms.objectSH={value:null};uniforms.objectDirection={value:new T.Vector3()};uniforms.objectIntensity={value:new T.Vector3()};
 lighting.entries.set(m,{uniforms,binding:{categories:[]},objectAnimations:[],materialModel:'diffuse_only',...entry(uniforms)});
}
material('gauge',()=>({materialModel:'none'}));
material('glass',()=>({materialModel:'glass'}));
material('emblem',()=>({sourceDecal:true}));
material('armor',u=>{u.objectEmission.value=true;return {emissionCurve:{Function:{Data:[]}},staticIllumIntensity:1};});
lighting.update(scene,{clock:100,seekEpoch:1,worldCamera:camera,height:1080});
snapshot=lighting.status.coverage;
const rows=new Map(snapshot.issues.map(i=>[i.material+'/'+i.feature,i]));
assert.ok(!snapshot.issues.some(i=>i.material==='gauge'),'material_model none is drawn by objectMaterialNone');
assert.equal(rows.get('glass/specular-model')?.state,'unsupported');
assert.equal(rows.get('emblem/decal-lighting')?.state,'assumption');
assert.equal(rows.get('armor/armor-light-inputs')?.state,'assumption');
assert.ok(!rows.has('armor/armor-light-function'),'stubbed armor function evaluates');
assert.equal(snapshot.materials,1,'only glass is unsupported');assert.equal(snapshot.assumedMaterials,2);
assert.equal(lighting.status.unsupported,1);
assert.deepEqual(lighting.status.reasons,['Unsupported material model: glass'],'assumptions stay out of status reasons');
delete globalThis.window;delete globalThis.HaloNativeFunctions;globalThis.fetch=realFetch;
console.log('Lighting coverage states: none model not reported, armor-light inputs and forward decals listed as assumptions and excluded from the unsupported count.');
