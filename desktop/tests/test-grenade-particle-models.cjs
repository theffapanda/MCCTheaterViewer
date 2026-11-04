'use strict';
// GrenadeEffects never draws a particle-model layer (IsParticleModel debris chunks) as a billboard,
// and atlas frames sample their authored top-down rects on flipY textures. Synthetic layers always;
// every packaged map's projectile particles too when desktop/generated/assets.zip is present.
// node desktop/tests/test-grenade-particle-models.cjs
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const slice=path.resolve(__dirname,'../web/slice'),read=n=>fs.readFileSync(path.join(slice,n),'utf8');
const surface=vm.runInNewContext(read('native-surface-effects.js').replaceAll('export function ','function ')+'\n({surfaceParticleEvents})',{});
class Value{constructor(){this.values=[];}set(...v){this.values=v;return this;}setRGB(...v){return this.set(...v);}fromArray(v){this.values=Array.from(v);return this;}}
class Group{constructor(){this.children=[];this.userData={};}add(v){this.children.push(v);}remove(v){this.children=this.children.filter(x=>x!==v);}}
const uniformNames=['nativeFrame','nativeFrameNext','nativeFrameBlend','nativeFrameUvScales','nativeMirror','nativeScroll','nativeBlackPoint','nativePaletteV'];
function material(flipY){return {color:new Value(),opacity:1,rotation:0,map:{offset:new Value(),repeat:new Value()},userData:{nativeUniforms:{...Object.fromEntries(uniformNames.map(k=>[k,{value:k==='nativeFrameBlend'?0:new Value()}])),nativeBase:{value:{flipY}}}}};}
const Native={evaluateProperty:()=>.5,mapRange:()=>[1,1,1],clamp:v=>Math.max(0,Math.min(1,v)),evaluateTagProperty:()=>1};
const GrenadeEffects=vm.runInNewContext(read('grenade-effects.js').replace(/^import .*;\r?\n/gm,'').replace('export class ','class ')+'\nGrenadeEffects',
 {T:{Group},globalThis:{HaloNativeFunctions:Native},surfaceParticleEvents:surface.surfaceParticleEvents,cachedTagScalar:()=>1,nativeParticleMaterial:()=>material(true),markEffectResourcesChanged:()=>{},particleResourceLayer:l=>l});
// Rendering and physics are stubs; the authored layer each billboard was made for is recorded.
function owner(data,flipY=true){
 const o=Object.create(GrenadeEffects.prototype);Object.assign(o,{group:new Group(),instances:new Map(),materialPools:new Map(),idleMaterials:0,data:null});
 o.primitive=(layer,m)=>({isSprite:true,visible:true,userData:{},layer,position:new Value(),scale:new Value(),center:new Value(),material:m});
 o.setAssets(data,{});o.environmentProfile={complete:true,allAir:true,sourceMapHash:data.sourceMapHash};
 o.acquireMaterial=()=>material(flipY);o.releaseMaterial=()=>{};o.displacement=(layer,d,age)=>d.map(v=>v*age);return o;
}
const isModel=l=>String(l.appearanceFlags||'').includes('IsParticleModel')||/ParticleModels$/.test(l.style||'');
const visible=o=>[...o.instances.values()].flatMap(item=>item.sprites).filter(s=>s.visible);

const layer=(extra={})=>({environment:'AnyEnvironment',location:'normal',style:'ScreenFacing',count:3,rate:0,duration:0,delay:0,life:1,origin:[0,0,0],coordinateSystem:'World',frames:[[0,0,1,1]],profiles:[[0,.2,1,1,1,1,1,1,0],[1,.2,1,1,1,1,1,1,0]],shaderOptions:[],appearanceFlags:'RandomUMirror, RandomVMirror',...extra});
const chunks=layer({style:'VelocityHorizontalParticleModels',appearanceFlags:'TintFromLightmap, Fogged, IsParticleModel',count:8,life:3.25});
const flagOnly=layer({appearanceFlags:['IsParticleModel'],count:4}),styleOnly=layer({style:'VelocityHorizontalParticleModels',appearanceFlags:'',count:4});
const sprite=layer(),atlasFrames=[[0,.46875,.4375,.4453125],[.4375,.46875,.2578125,.3125]];
const atlas=layer({count:1,frames:atlasFrames}),atlasSecond=layer({count:1,frames:atlasFrames,profiles:[[0,.2,1,1,1,1,1,1,.5],[1,.2,1,1,1,1,1,1,.5]]});
const data={sourceMapHash:'fixture',effects:{frag:{ground:{lifetime:4,layers:[sprite,chunks,flagOnly,styleOnly,atlas,atlasSecond]}}},
 surfaces:{sourceMapHash:'fixture',routes:{7:{0:{effects:[{tagIndex:1,slot:0}]}}},definitions:{1:{lifetime:4,layers:[chunks,sprite]}}}};
const blast={id:'blast',key:[60,1],kind:'frag',variant:'ground',sourceBit:1,flags:4,projectileTagIndex:7,materialIndex:0,position:[0,0,0],normal:[0,0,1],direction:[.8,0,-.6]};

// Preparation keeps no billboard holder or pool for a mesh-only layer.
const o=owner(data),held=new Set(o.shaderHolders.children.map(s=>s.layer));
for(const l of [chunks,flagOnly,styleOnly]){assert.ok(!held.has(l),'no billboard holder for a particle model');assert.ok(!o.materialPools.has(l),'no prepared pool for a particle model');}
for(const l of [sprite,atlas,atlasSecond])assert.ok(held.has(l)&&o.materialPools.get(l).length>0,'sprite layers keep holders and pools');
let drawn=0;
for(const clock of [60,61,90,120,200,299]){
 const r=o.update([blast],clock,Infinity,60),shown=visible(o);
 assert.ok(shown.every(s=>!isModel(s.layer)),'a particle model never reaches a billboard');
 assert.equal(r.unsupportedParticleModels,4,'three model layers in the blast and one in its surface response');
 drawn+=shown.length;
}
assert.ok(drawn>0,'ordinary sprite layers still draw');
const plain=owner({sourceMapHash:'plain',effects:{frag:{ground:{lifetime:1,layers:[sprite]}}}});
assert.ok(!('unsupportedParticleModels' in plain.update([{...blast,flags:0}],60,Infinity,60)),'result shape unchanged without particle models');

// Frames: [u,1-v-h,w,h] on flipY textures, the authored rect otherwise; a full frame is unchanged.
const frameOf=(o,l)=>{const s=visible(o).find(s=>s.layer===l),u=s.material.userData.nativeUniforms;return [u.nativeFrame.value.values,u.nativeFrameNext.value.values];};
const flipped=f=>[f[0],1-f[1]-f[3],f[2],f[3]];
o.update([blast],61,Infinity,60);
assert.deepEqual(frameOf(o,atlas),[flipped(atlasFrames[0]),flipped(atlasFrames[1])]);
assert.deepEqual(frameOf(o,atlasSecond),[flipped(atlasFrames[1]),flipped(atlasFrames[0])]);
assert.deepEqual(frameOf(o,sprite),[[0,0,1,1],[0,0,1,1]]);
const topDown=owner(data,false);topDown.update([blast],61,Infinity,60);
assert.deepEqual(frameOf(topDown,atlas),[atlasFrames[0],atlasFrames[1]]);

// Every packaged map: explosions of every projectile kind, plus one surface event for each distinct
// response (many materials of a projectile share one effect list).
const archivePath=path.resolve(__dirname,'../generated/assets.zip'),summary={synthetic:'ok'};
if(fs.existsSync(archivePath)){
 const {openArchive}=require('../tools/asset-archive.cjs'),archive=openArchive(archivePath);
 const manifest=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../generated/assets-manifest.json'),'utf8')),alias=new Map(manifest.files.map(f=>[f.name,f.archivePath??f.name]));
 const json=name=>JSON.parse(archive.read(alias.get(name)??name));
 try{
  const index=json('slice/assets/projectile-particles-index.json');let maps=0,sprites=0,skipped=0;
  for(const entry of Object.values(index.maps)){
   const assets=json('slice/assets/'+entry.file),events=[];let n=0;
   for(const [kind,variants]of Object.entries(assets.effects||{}))for(const variant of Object.keys(variants))events.push({id:kind+':'+variant,key:[60,++n],kind,variant,position:[0,0,0]});
   const responses=new Set();
   for(const [tag,routes]of Object.entries(assets.surfaces?.routes||{}))for(const [material,route]of Object.entries(routes)){
    const response=tag+':'+JSON.stringify(route.effects);if(responses.has(response))continue;responses.add(response);
    events.push({id:'surface:'+tag+':'+material,key:[60,++n],sourceBit:n,flags:4,projectileTagIndex:+tag,materialIndex:+material,position:[0,0,0],normal:[0,0,1],direction:[.8,0,-.6]});
   }
   const map=owner(assets);
   for(const clock of [60,63,72,96,150,240]){
    const r=map.update(events,clock,Infinity,60),shown=visible(map);
    assert.ok(shown.every(s=>!isModel(s.layer)),entry.name+': a particle model reached a billboard');
    sprites+=shown.length;skipped+=r.unsupportedParticleModels||0;
   }
   maps++;
  }
  Object.assign(summary,{maps,sprites,skippedParticleModelLayers:skipped});
 }finally{archive.close();}
}else summary.packagedMaps='skipped: desktop/generated/assets.zip not present';
console.log(JSON.stringify({passed:true,...summary}));
