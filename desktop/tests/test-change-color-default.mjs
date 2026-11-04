// Native change-colour constants for object draws (halo3.dll b209d845):
// 28b960 packs present 3466a8 colours into cache+0x468 after the 2779b0 memset
// (28bc9c), 28ad0c copies the four dwords for each object draw and 288b68
// externs 15-18 unpack them (288f7f), so an absent slot is black, not white.
// Ghost Town water_barrels (no change_colors) reuses the two_change_color
// pallet shader, whose map-bound change_color_map is gray_50_percent (0x40).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {openArchive} from '../tools/asset-archive.cjs';
const require=createRequire(import.meta.url);
const L=require('../web/halo3-object-lighting.js');
const f=Math.fround,step=f(1/255);
assert.equal(step,f(0.003921568859368563),'80846994 is 1/255 as f32');

// Packing/unpacking primitives.
assert.equal(L.packChangeColor([1,1,1]),0xffffffff);
assert.equal(L.packChangeColor([0,0,0]),0xff000000);
assert.equal(L.packChangeColor([.45,.45,.45]),0xff727272,'trunc(.45*255)=114');
assert.deepEqual(L.unpackChangeColor(0xffffffff),[1,1,1],'white survives the round trip');
assert.deepEqual(L.unpackChangeColor(0xff727272),[114,114,114].map(v=>f(v*step)));
assert.deepEqual(L.unpackChangeColor(0x00102030),[f(16*step),f(32*step),f(48*step)],'alpha byte ignored');

// Cache record route: fresh (2779b0-zeroed) record, 28b960 write, 288b68 read.
const record=new Uint8Array(0x4d8);
L.writeChangeColors(record,[null,null,null,null]);
assert.equal(record[0x478],0);
for(const extern of [15,16,17,18])assert.deepEqual(L.changeColorExtern(record,extern),[0,0,0,1],'absent slot '+extern+' reads black');
assert.deepEqual(L.changeColorExtern(record,19),[1,1,1,1],'quinary is white (289045)');
L.writeChangeColors(record,[[.45,.45,.45],null,[.2,.4,.6],null]);
assert.equal(record[0x478],2,'count byte counts present slots only');
assert.deepEqual(L.changeColorExtern(record,15).slice(0,3),L.shaderChangeColors([[.45,.45,.45],null,null,null])[0]);
assert.deepEqual(L.changeColorExtern(record,16),[0,0,0,1],'gap slot stays zero');
assert.deepEqual(L.changeColorExtern(record,17).slice(0,3),[51,102,153].map(v=>f(v*step)));
assert.throws(()=>L.changeColorExtern(record,14));assert.throws(()=>L.shaderChangeColors([[1,1,1]]));
assert.deepEqual(L.shaderChangeColors([null,null,null,null]),[[0,0,0],[0,0,0],[0,0,0],[0,0,0]]);

// Pallet-top prediction: two_change_color (albedo_fx 155-158) with primary =
// secondary = 0 multiplies albedo by (1-x)(1-y); x = y = 0x40/255 linear.
const mask=0x40/255,factor=(1-mask)*(1-mask);
assert(Math.abs(factor-.561031)<1e-6,'albedo factor '+factor);

// Frame loop: the real feed in native-object-lighting.js.
const archive=openArchive(new URL('../generated/assets.zip',import.meta.url));
const three=archive.read('slice/three.core.js').toString();archive.close();
const url=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const threeUrl=url(three),T=await import(threeUrl);
const coverageUrl=url(fs.readFileSync(new URL('../web/slice/lighting-coverage.js',import.meta.url),'utf8'));
const {LightingCoverage}=await import(coverageUrl);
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
const constant=v=>({InitialPermutations:[{Weight:1,ColorLowerBound:{Red:v,Green:v,Blue:v},ColorUpperBound:{Red:v,Green:v,Blue:v},VariantName:{value:0}}],Functions:[]});
const ranged={InitialPermutations:[{Weight:1,ColorLowerBound:{Red:.152941,Green:.117647,Blue:.0588235},ColorUpperBound:{Red:.72549,Green:.470588,Blue:.439216},VariantName:{value:0}}],Functions:[]};
const objects=new Map([
 ['water_barrels',{data:{ChangeColors:[]}}],
 ['behemoth',{data:{ChangeColors:[constant(.45)]}}],
 ['pallet',{data:{ChangeColors:[ranged]}}],
 ['mp_masterchief',{data:{ChangeColors:[constant(1),constant(1),constant(1)]}}],
 ['mp_elite',{data:{ChangeColors:[constant(1),constant(1),constant(1),constant(1)]}}]
]);
const lighting=Object.assign(Object.create(NativeObjectLighting.prototype),{
 entries:new Map(),cache:new Map(),subjectInputs:new Map(),activeSubjects:new Set(),reasons:new Set(),pendingBindings:new Map(),minimumBindings:new Map(),status:{state:'ready'},
 coverage:new LightingCoverage(),
 api:{Halo3PlaybackProbes:{updateReplayCache(){return {probe};}},Halo3ActorLighting:{packet:()=>packet},Halo3Spatial:{locate:()=>({outside:false})},Halo3ObjectLighting:L},
 local:{scene:{lightingSpatial:{bsps:[]}}},resources:{cubes:new Map()},
 queries:{geometry:s=>({position:s.position,radius:1}),objects}
});
const subjects=new Map();
function subject(id,tag,userData={}){
 const root=new T.Group();root.position.set(0,0,-10);Object.assign(root.userData,userData);
 root.userData.lightingSubject={id,tag,kind:userData.player?'player':'object',position:[0,0,-10]};scene.add(root);
 const m=new T.MeshStandardMaterial();m.userData.nativeMaterial={model:tag,index:0,name:'pallet'};root.add(new T.Mesh(new T.BoxGeometry(1,1,1),m));
 const uniforms={};for(const n of ['objectProbeEnabled','objectChangeCount','objectDecalChange','objectEmission','objectAuthoredBasis','objectBumpDetail','objectEnvironment','objectModel','objectSimpleEmission'])uniforms[n]={value:false};
 uniforms.objectModel.value=0;uniforms.objectChangeCount.value=2;uniforms.objectIllumIntensity={value:0};uniforms.objectSH={value:null};uniforms.objectDirection={value:new T.Vector3()};uniforms.objectIntensity={value:new T.Vector3()};
 uniforms.objectColors={value:[0,1,2,3].map(()=>new T.Vector3(9,9,9))};
 lighting.entries.set(m,{uniforms,binding:{categories:[]},objectAnimations:[],materialModel:'diffuse_only'});
 subjects.set(id,uniforms);
}
subject('barrels','water_barrels');
subject('elephant','behemoth',{vehicle:true});
subject('pallet','pallet');
subject('unknown','not_in_bindings');
// armor.js pads recorded colours with white in slot 3; mp_masterchief lists 3.
subject('player','mp_masterchief',{player:true,nativeChangeColors:[[.1,.2,.3],[.4,.5,.6],[.7,.8,.9],[1,1,1]]});
subject('elite','mp_elite',{player:true,nativeChangeColors:[[.1,.2,.3],[.4,.5,.6],[.7,.8,.9],[1,1,1]]});
lighting.update(scene,{clock:100,seekEpoch:1,worldCamera:camera,height:1080});
const colors=id=>subjects.get(id).objectColors.value.map(v=>v.toArray());
const q=c=>L.unpackChangeColor(L.packChangeColor(c));
assert.deepEqual(colors('barrels'),[[0,0,0],[0,0,0],[0,0,0],[0,0,0]],'water_barrels: no change colours, every slot black');
assert.deepEqual(colors('elephant'),[q([.45,.45,.45]),[0,0,0],[0,0,0],[0,0,0]],'one authored colour: quantized primary, black beyond');
assert.deepEqual(colors('pallet'),[[1,1,1],[0,0,0],[0,0,0],[0,0,0]],'present but unresolved slot keeps the material colour; absent slots black');
assert.deepEqual(colors('unknown'),[[1,1,1],[1,1,1],[1,1,1],[1,1,1]],'unknown definition keeps the prior fallback');
// The MCC player-colour writer is untraced, so recorded rig colours keep slot 3.
assert.deepEqual(colors('player'),[[.1,.2,.3],[.4,.5,.6],[.7,.8,.9],[1,1,1]].map(q),'mp_masterchief: recorded colours win and are quantized');
assert.deepEqual(colors('elite'),[[.1,.2,.3],[.4,.5,.6],[.7,.8,.9],[1,1,1]].map(q),'mp_elite: recorded colours win and are quantized');
assert.equal(lighting.status.changeColorMaterials,6);
delete globalThis.window;delete globalThis.HaloNativeFunctions;globalThis.fetch=realFetch;
console.log('Change colours: absent slots black (28b960/2779b0/28ad0c/288f7f), present slots 8-bit round trip, quinary white; water_barrels all black; pallet-top albedo factor (1-64/255)^2 = '+factor.toFixed(6)+'.');
