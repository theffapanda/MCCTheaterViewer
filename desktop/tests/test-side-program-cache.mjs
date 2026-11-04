import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {openArchive} from '../tools/asset-archive.cjs';
import patcher from '../tools/patch-three-side-programs.cjs';
// --source <path> checks an unpackaged three.module.js; the default is the packaged archive copy.
const sourceIndex=process.argv.indexOf('--source');
let source;
if(sourceIndex>=0)source=fs.readFileSync(process.argv[sourceIndex+1],'utf8');
else{const archive=openArchive(new URL('../generated/assets.zip',import.meta.url));source=archive.read('slice/three.module.js').toString();archive.close();}
assert.equal(patcher.patchThreeSidePrograms(source),source,'Packaging patch is idempotent');
const start=source.indexOf('// MCC_SIDE_PROGRAM_CACHE_V3'),end=source.indexOf('// END MCC_SIDE_PROGRAM_CACHE_V3',start);
assert(start>0&&end>start);
const helpers=source.slice(start,end),setStart=source.indexOf('function setProgram('),body=source.slice(setStart),gate=body.slice(body.indexOf('let needsProgramChange = false;'),body.indexOf('let refreshProgram = false;'));
const savedFields=vm.runInNewContext(helpers+';sideProgramFields',{});
const common=source.slice(source.indexOf('function updateCommonMaterialProperties('),start);
for(const match of common.matchAll(/materialProperties\.(\w+)\s*=/g))assert(savedFields.includes(match[1]),'Snapshot includes renderer property '+match[1]);
function fixture(){
 const material={userData:{nativeMaterial:{}},isMeshStandardMaterial:true,transparent:true,side:0,version:12,fog:true};
 const properties={__version:12,sideSelectionVersionChanges:10,currentProgram:{id:'front'},uniforms:{side:'front'},uniformsList:[],needsLights:true,lightsStateVersion:5,outputColorSpace:'linear',envMap:null,fog:null,vertexAlphas:false,vertexTangents:false,morphTargets:false,morphNormals:false,morphColors:false,toneMapping:0,morphTargetsCount:0};
 const context={window:{HaloPrototype:{}},FrontSide:0,BackSide:1,material,materialProperties:properties,properties,lights:{state:{version:5}},colorSpace:'linear',object:{},envMap:null,fog:null,vertexAlphas:false,vertexTangents:false,morphTargets:false,morphNormals:false,morphColors:false,toneMapping:0,morphTargetsCount:0,clipping:{numPlanes:0,numIntersection:0},scene:{},calls:0};
 context.getProgram=()=>{context.calls++;return {id:'rebuilt'};};
 vm.createContext(context);vm.runInContext(helpers+';rememberSideProgram(material,properties);',context);
 material.side=1;material.version++;properties.sideSelectionVersionChanges++;properties.__version=material.version;properties.currentProgram={id:'back'};properties.uniforms={side:'back'};
 vm.runInContext('rememberSideProgram(material,properties)',context);
 material.side=0;material.version++;properties.sideSelectionVersionChanges++;
 return context;
}
const run=c=>vm.runInContext('restoreSideProgram(material,properties);'+gate,c);
let c=fixture();run(c);assert.equal(c.calls,0);assert.equal(c.properties.currentProgram.id,'front');assert.equal(c.properties.uniforms.side,'front');
for(const [name,mutate]of [
 ['source needsUpdate',c=>c.material.version++],
 ['light configuration',c=>c.lights.state.version++],
 ['render target color space',c=>c.colorSpace='srgb'],
 ['environment',c=>c.envMap={}],
 ['fog',c=>c.fog={}],
 ['skinning',c=>{c.object.isSkinnedMesh=true;c.properties.sidePrograms[0].skinning=false;}],
 ['vertex colors',c=>c.vertexAlphas=true],
 ['tangents',c=>c.vertexTangents=true],
 ['morphs',c=>c.morphTargets=true],
 ['morph count',c=>c.morphTargetsCount=3],
 ['tone mapping',c=>c.toneMapping=4],
 ['clipping',c=>{c.properties.sidePrograms[0].numClippingPlanes=0;c.clipping.numPlanes=1;}],
 ['diagnostic opt-out',c=>c.window.HaloPrototype.sidePrograms=false],
 ['effect-material opt-out on an unmarked material',c=>{c.window.HaloPrototype.sideProgramsAll=false;delete c.material.userData.nativeMaterial;}],
 ['effect-material opt-out on a custom shader',c=>{c.window.HaloPrototype.sideProgramsAll=false;c.material.isMeshStandardMaterial=false;}],
 ['opaque material',c=>c.material.transparent=false],
 ['compile hook replaced without needsUpdate',c=>c.material.onBeforeCompile=()=>{}],
 ['program key function replaced without needsUpdate',c=>c.material.customProgramCacheKey=()=>'other']
]){c=fixture();mutate(c);run(c);assert.equal(c.calls,1,name+' must use the original program resolver');}
// V3: effect materials (no authored source, or not MeshStandardMaterial) reuse their side programs too.
for(const [name,mutate]of [
 ['unmarked material',c=>delete c.material.userData.nativeMaterial],
 ['custom shader',c=>c.material.isMeshStandardMaterial=false],
 ['authored opt-out leaves effect reuse off only when asked',c=>{c.window.HaloPrototype.sideProgramsAll=true;c.material.isMeshStandardMaterial=false;}]
]){c=fixture();mutate(c);run(c);assert.equal(c.calls,0,name+' reuses its side program');assert.equal(c.properties.currentProgram.id,'front',name+' restores the front program');}
// The authored path is unchanged by the effect-material opt-out.
c=fixture();c.window.HaloPrototype.sideProgramsAll=false;run(c);assert.equal(c.calls,0,'authored standard materials keep reuse with sideProgramsAll=false');
c=fixture();for(let i=0;i<500;i++){c.material.side=i%2;c.material.version++;c.properties.sideSelectionVersionChanges++;vm.runInContext('restoreSideProgram(material,properties);rememberSideProgram(material,properties)',c);}
assert.equal(c.properties.sidePrograms.length,2,'Storage remains bounded to two sides');
assert.match(source,/setMaterialSideForPass\( material, BackSide \);\s*_this.renderBufferDirect/);
assert.match(source,/setMaterialSideForPass\( material, FrontSide \);\s*_this.renderBufferDirect/);
// Packaging upgrades a V2 archive copy to V3 without touching the setProgram call sites.
const v2=source.slice(0,start)+'// MCC_SIDE_PROGRAM_CACHE_V2\nconst sideProgramFields = [];\nfunction restoreSideProgram(){}\nfunction rememberSideProgram(){}\n// END MCC_SIDE_PROGRAM_CACHE_V2\n'+source.slice(end+'// END MCC_SIDE_PROGRAM_CACHE_V3\n'.length);
assert.equal(patcher.patchThreeSidePrograms(v2),source,'V2 archive copies upgrade to the exact V3 source');
console.log('Side program reuse: both draw passes preserved; authored and effect materials reuse per-side programs; source, hooks, lights, geometry, environment, clipping and target changes invalidate; V2 upgrades; storage bounded.');
