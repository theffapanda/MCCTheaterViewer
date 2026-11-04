// Tests authored hill bindings with the same Three module shipped in the app.
// The staged page also runs objective-color-smoke.js in a browser/WebGL2 context.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

const require=createRequire(import.meta.url),root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const stage=path.join(root,'.local-smoke/objective-material'),slice=path.join(stage,'slice');
fs.mkdirSync(path.join(slice,'assets/objectives'),{recursive:true});
fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}\n');
const archive=require('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
let index;
try{
 for(const file of ['three.module.js','three.core.js'])fs.writeFileSync(path.join(slice,file),archive.read('slice/'+file));
 index=JSON.parse(archive.read('slice/assets/objectives/index.json'));
 fs.writeFileSync(path.join(slice,'assets/objectives/index.json'),JSON.stringify(index));
}finally{archive.close();}
for(const file of ['objective-assets.js','scene-radiance.js'])fs.copyFileSync(path.join(root,'desktop/web/slice',file),path.join(slice,file));
fs.copyFileSync(path.join(root,'desktop/tools/objective-color-smoke.js'),path.join(stage,'../tools/objective-color-smoke.js'));
fs.writeFileSync(path.join(stage,'index.html'),'<!doctype html><meta charset="utf-8"><title>Objective color GPU regression</title><pre id="result">Running…</pre><script src="../tools/objective-color-smoke.js"></script>\n');

const T=await import(pathToFileURL(path.join(slice,'three.module.js')));
const {hillMaterial,hillWorldColor}=await import(pathToFileURL(path.join(slice,'objective-assets.js')));
const {installSceneRadiance,setSceneRadiance}=await import(pathToFileURL(path.join(slice,'scene-radiance.js')));
const shader=index.shaders.find(s=>s.tag.endsWith('koth_shield'));
const textures=new Map(shader.maps.map(m=>[m.file,new T.DataTexture(new Uint8Array([37,83,131,255]),1,1)]));
const material=hillMaterial({index,textures}),u=material.uniforms;
const colors={teamColors:Array.from({length:8},(_,i)=>[i/10,.2,.3]),playerColors:[[.1,.7,.2],[.8,.3,.1]]};
const neutral=[.5,.5,.5];
assert.deepEqual(hillWorldColor({occupants:[],color:[120,237,204]},colors),neutral,'empty hill ignores the UI palette');
assert.deepEqual(hillWorldColor({teamsEnabled:true,occupants:[{team:0},{team:1}]},colors),neutral,'contested hill is neutral');
for(let team=0;team<8;team++)assert.deepEqual(hillWorldColor({teamsEnabled:true,occupants:[{team},{team}]},colors),colors.teamColors[team],'all native team palettes remain linear');
assert.deepEqual(hillWorldColor({teamsEnabled:true,occupants:[{team:99}]},colors),neutral,'unknown team stays neutral');
assert.deepEqual(hillWorldColor({teamsEnabled:false,occupants:[{team:-1}],hillPrimaryColor:1},colors),colors.playerColors[1],'FFA uses the sole owner primary palette');
assert.deepEqual(hillWorldColor({teamsEnabled:false,occupants:[{team:-1},{team:-1}],hillPrimaryColor:1},colors),neutral,'multiple FFA occupants stay neutral');
assert.deepEqual(hillWorldColor({teamsEnabled:false,occupants:[{team:-1}]},colors),neutral,'missing owner appearance stays neutral');
assert.deepEqual(hillWorldColor({occupants:[{team:0}]},colors),neutral,'missing team mode does not invent a team tint');
const objectiveContext={};
vm.runInNewContext(fs.readFileSync(path.join(root,'desktop/web/objectives.js'),'utf8'),objectiveContext);
const objectiveData={phases:[{key:[0,0],hill:0}],scores:[],occupancy:[
 {key:[0,0],mask:4,occupants:[{identifier:'owner',slot:2,team:-1}]},
 {key:[20,0],mask:16,occupants:[{identifier:'owner',slot:4,team:-1}]},
 {key:[30,0],mask:64,occupants:[{identifier:'owner',slot:6,team:-1}]}
],hills:[{hill:0}],players:[]};
const replay={rate:{value:60},gameVariant:{teamsEnabled:false},tracks:[
 {playerId:'different-player',slot:2,start:[0,0],appearance:[{key:[0,0],channels:[99]}]},
 {playerId:'owner',slot:-1,start:[0,0],appearance:[{key:[0,0],channels:[98]}]},
 {playerId:'owner',slot:7,start:[0,0],appearance:[{key:[0,0],channels:[97]}]},
 {playerId:'owner',slot:2,start:[0,0],end:[20,0],appearance:[{key:[0,0],channels:[0]},{key:[10,5],channels:[1]}]},
 {playerId:'owner',slot:4,start:[20,0],appearance:[{key:[20,0],channels:[0]}]}
]};
const sample=(clock,order=Infinity)=>objectiveContext.HaloObjectives.sample(objectiveData,clock,order,replay);
assert.equal(sample(10,4).hillPrimaryColor,0,'before the ordered appearance update');
assert.equal(sample(10,5).hillPrimaryColor,1,'after the ordered appearance update');
assert.equal(sample(10,5).teamsEnabled,false);
assert.equal(sample(20).hillPrimaryColor,0,'a new owner lifetime replaces the ended track');
assert.equal(sample(30).hillPrimaryColor,null,'matching identity in a corpse or different control slot is not ownership');
assert.equal(sample(10,4).hillPrimaryColor,0,'reverse seek restores the earlier owner appearance');
const constant=name=>shader.constants[shader.arguments.indexOf(name)];
const close=(actual,expected,label)=>assert.ok(Math.abs(actual-expected)<1e-7,`${label}: ${actual} != ${expected}`);
for(const [uniform,argument]of [['selfIllumIntensity','self_illum_intensity'],['overlayIntensity','overlay_intensity'],['edgePower','edge_fade_power']])close(u[uniform].value,constant(argument)[0],argument);
for(const [uniform,argument]of [['selfIllumColor','self_illum_color'],['overlayTint','overlay_tint'],['edgeTint','edge_fade_edge_tint'],['centerTint','edge_fade_center_tint']])assert.deepEqual(u[uniform].value.toArray(),constant(argument).slice(0,3),`${argument} must remain linear source values`);
for(const [uniform,argument]of [['maskTransform','self_illum_map'],['detailTransform','self_illum_detail_map'],['warpTransform','warp_map'],['lineTransform','overlay_map'],['overlayDetailTransform','overlay_detail_map']])assert.deepEqual(u[uniform].value.toArray(),constant(argument),`${argument} scale and offset`);
assert.deepEqual(u.warpAmount.value.toArray(),[constant('warp_amount_x')[0],constant('warp_amount_y')[0]]);
for(const uniform of ['mask','detail','warp','lines','overlayDetail'])assert.equal(u[uniform].value.colorSpace,T.NoColorSpace,'shader texture channels are raw authored data');
assert.equal(material.blending,T.CustomBlending);
assert.equal(material.blendSrc,T.OneFactor);assert.equal(material.blendDst,T.OneFactor);
assert.equal(material.blendSrcAlpha,T.ZeroFactor);assert.equal(material.blendDstAlpha,T.OneFactor);
assert.equal(material.depthWrite,false);
assert.equal(material.userData.sceneRadiance.exposure,'surface','overlay does not receive self-illumination compensation');
assert.equal(u.selfIllumCompensation.value,1);
assert.equal(material.userData.nativeEmissionCompensation,u.selfIllumCompensation,'world exposure updates the self-illumination uniform');
const first=installSceneRadiance(material),second=installSceneRadiance(material);
assert.equal(first,second,'repeated world registration reuses a single exposure wrapper');
const compiled={uniforms:{...u},fragmentShader:material.fragmentShader};
material.onBeforeCompile(compiled,{});
assert.equal((compiled.fragmentShader.match(/gl_FragColor\.rgb\*=nativeWorldCompensation/g)||[]).length,0,'the whole result must not receive self-illumination compensation');
setSceneRadiance(material,{exposure:.6,alternateExposure:.4,bloom:{hdrScale:2}});
assert.equal(first.uniforms.nativeWorldExposure.value,.6);
assert.equal(first.uniforms.nativeWorldCompensation.value,.4);
assert.equal(first.uniforms.nativeWorldRange.value,2);
assert.equal(u.selfIllumCompensation.value,.4);
setSceneRadiance(material,{},false);assert.equal(first.uniforms.nativeWorldEnabled.value,false);
material.dispose();for(const texture of textures.values())texture.dispose();
console.log('Hill authored RGB/intensity/edge/UV bindings, additive blend, self-illumination exposure and control-track ownership passed.');
console.log('GPU page staged at '+path.join(stage,'index.html'));
