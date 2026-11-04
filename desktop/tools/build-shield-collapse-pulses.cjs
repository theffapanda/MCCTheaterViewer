'use strict';

// The checked-in audit files were decoded directly from each installed Halo 3
// map by the Reclaimer probe. Keep map-local effect/particle IDs and authored
// property curves instead of copying Icebox identifiers to other maps.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const root=path.resolve(__dirname,'../web/slice/assets');
const auditRoot=path.resolve(__dirname,'shield-collapse-source');
const shellIndex=JSON.parse(fs.readFileSync(path.join(root,'shield-index.json')));
const collapseIndex=JSON.parse(fs.readFileSync(path.join(root,'shield-collapse-index.json')));
const pulseBase='shield-collapse-energy-pulse.png';
const pulseGold='shield-collapse-energy-pulse-gold.png';
const pulseBlue='shield-collapse-energy-pulse-blue.png';
const hashes=Object.fromEntries([pulseBase,pulseGold,pulseBlue].map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const expected={
 [pulseBase]:'5097d1a3ad41f2d963bf7f04ef82da5ce3f469cb3d837de76025f845bcbc3e08',
 [pulseGold]:'b318c2302f1092730e57e457f4b5e11782ebf2362ddeb9d65c7b2dcd9ddc8bf5',
 [pulseBlue]:'6528a775b2b403191b6041e53d8e4a04a0d98f4b6a5c8e793a547fe9e4382ca6'
};
for(const [file,sha] of Object.entries(expected))if(hashes[file]!==sha)throw Error(`${file}: bitmap hash differs from source audit`);

function audits(folder){
 const result=new Map();
 for(const file of fs.readdirSync(path.join(auditRoot,folder)).filter(name=>name.endsWith('.json'))){
  const data=JSON.parse(fs.readFileSync(path.join(auditRoot,folder,file),'utf8').replace(/^\uFEFF/,''));
  if(!data.events)throw Error(`${file}: missing decoded events`);
  result.set(data.map,data);
 }
 return result;
}
const spartan=new Map([...audits('mp-spartan-full'),...audits('campaign-spartan-full')]);
const elite=audits('elite-full');
function bytes(property){return Buffer.from(property.functionData||'','hex');}
function fn(b,x,random){
 const f=o=>b.readFloatLE(o),poly=o=>((f(o)*x+f(o+4))*x+f(o+8))*x+f(o+12);
 let y;
 switch(b[0]){
  case 0:y=x;break;
  case 1:y=b[1]&1?random:0;break;
  case 4:if(b.length<40)throw Error('truncated linear function');y=f(32)*x+f(36);break;
  case 7:if(b.length<52)throw Error('truncated cubic function');y=poly(36);break;
  case 8:{
   if(b.length<36)throw Error('truncated spline');
   const count=b.readInt32LE(32);if(count<1||count>256)throw Error('invalid spline count');
   let offset=36;
   for(let i=0;i<count;i++){
    const size=b[offset]===7?24:b[offset]===4?16:0;
    if(!size||offset+size>b.length)throw Error('unsupported spline segment');
    if(i===count-1||x<=f(offset+4)){y=b[offset]===7?poly(offset+8):f(offset+8)*x+f(offset+12);break;}
    offset+=size;
   }
   break;
  }
  default:throw Error(`unsupported function opcode ${b[0]}`);
 }
 return b[1]&4?Math.max(0,Math.min(1,y)):y;
}
function scalar(property,x,random){
 if(property.Modifier!==0)throw Error('unsupported scalar modifier');
 const b=bytes(property);if(b.length<32)return property.Constant;
 let y=fn(b,x,random);if(b[2]===0)y=b.readFloatLE(4)+(b.readFloatLE(8)-b.readFloatLE(4))*y;
 if(!Number.isFinite(y))throw Error('non-finite scalar');return y;
}
function color(property,x,random){
 if(property.Modifier!==0)throw Error('unsupported color modifier');
 const b=bytes(property);if(b.length<32||b[2]===0)return [1,1,1];
 const t=fn(b,x,random),first=b[2]===1?b.readUInt32LE(4):b.readUInt32LE(16),second=b.readUInt32LE(4);
 return [16,8,0].map(shift=>(((first>>>shift)&255)*(1-t)+((second>>>shift)&255)*t)/255);
}
function makeLayer(audit,paletteFile){
 const event=audit.events[0],system=event.systems.find(item=>item.Style===4),emitter=system?.emitters[0];
 if(!system||!emitter||emitter.Shape!==4||system.Camera!==2||system.shaders.length!==1)throw Error(`${audit.map}: unsupported Vertical source`);
 const sourceHashes=system.shaders[0].textures.map(texture=>texture.pngSha256);
 if(sourceHashes.join(',')!==[hashes[pulseBase],hashes[paletteFile],hashes[pulseBase]].join(','))throw Error(`${audit.map}: pulse bitmap bindings differ`);
 const profile=Array.from({length:33},(_,i)=>{
  const t=i/32,a=color(emitter.tint,t,.5),b=color(system.properties.color,t,.5);
  return [t,Math.max(0,scalar(emitter.size,t,.5)*scalar(emitter.scale,t,.5)),
   a[0]*b[0],a[1]*b[1],a[2]*b[2],Math.max(0,Math.min(1,scalar(emitter.alpha,t,.5)*scalar(system.properties.alpha,t,.5))),
   Math.max(0,Math.min(100,scalar(system.properties.intensity,t,.5))),
   Math.max(.01,Math.min(100,scalar(system.properties.aspect,t,.5))),0];
 });
 const lifeBounds=[scalar(emitter.lifeProperty,0,0),scalar(emitter.lifeProperty,0,1)];
 if(lifeBounds[0]<=0||lifeBounds[1]<=lifeBounds[0])throw Error(`${audit.map}: unsupported pulse life range`);
 const animationFlags=system.AnimationFlags===4?'DisableFrameBlending':'None';
 return {
  location:'body',sourceEffectTag:audit.effectTag,sourceEventIndex:0,sourceSystemIndex:1,sourceParticleTag:system.particleTag,
  source:system.particle,delay:event.DelayLow,duration:event.DurationLow,life:scalar(emitter.lifeProperty,0,.5),lifeBounds,
  count:emitter.count,rate:emitter.rate,velocity:emitter.velocity,radius:emitter.radius,shape:'Tube',style:'Vertical',origin:[0,0,0],
  profiles:profile,shaderOptions:system.shaderOptions,
  shaderTextures:[{name:'base_map',file:pulseBase,transform:[1,1,0,0],colorSpace:'linear'},
   {name:'palette',file:paletteFile,transform:[1,1,0,0],colorSpace:'srgb'},
   {name:'alpha_map',file:pulseBase,transform:[1,1,0,0],colorSpace:'linear'}],
  texture:pulseBase,frames:system.frames.slice(1),spriteBounds:[[-1,-1,2,2]],blend:system.shaders[0].Blend,
  appearanceFlags:'RandomUMirror, RandomVMirror',animationFlags,cameraMode:'ThirdPersonOnly',
  sourceEmitterSizeBounds:[scalar(emitter.size,0,0),scalar(emitter.size,0,1)]
 };
}
let count=0,bindings=0;
for(const [hash,entry] of Object.entries(collapseIndex.maps)){
 const map=shellIndex.maps[hash]?.name;if(!map)throw Error(`${hash}: missing map name`);
 const profileFile=path.join(root,entry.file),profile=JSON.parse(fs.readFileSync(profileFile));
 if(profile.sourceMapHash!==hash)throw Error(`${map}: map hash mismatch`);
 const sourceMap=map==='REMOVED_riverworld'?'riverworld':map;
 const spartanAudit=spartan.get(sourceMap),eliteAudit=elite.get(sourceMap);
 if(!spartanAudit||!eliteAudit)throw Error(`${map}: missing map-local source audit`);
 if(spartanAudit.effectTag!==profile.definition.tagIndex)throw Error(`${map}: Spartan effect binding mismatch`);
 const definitions=Object.values(profile.definitions||{});
 if(!definitions.length||definitions.some(definition=>definition.tagIndex!==eliteAudit.effectTag))throw Error(`${map}: Elite effect binding mismatch`);
 for(const [definition,audit,palette] of [[profile.definition,spartanAudit,pulseGold],...definitions.map(definition=>[definition,eliteAudit,pulseBlue])]){
  const layer=makeLayer(audit,palette);
  definition.layers=definition.layers.filter(item=>item.style!=='Vertical');
  definition.layers.unshift(layer);
  definition.lifetime=Math.max(definition.lifetime,layer.delay+layer.duration+Math.max(...layer.lifeBounds));
  bindings++;
 }
 Object.assign(profile.textures,hashes);
 profile.warnings=profile.warnings.filter(item=>!item.reason?.includes('orientation: Vertical'));
 profile.limitations='Source-backed screen-facing arcs and vertical energy-pulse billboards for Spartan and Elite. Ring model orientation, lens flare, screen effects and lights remain unsupported; native random seeds and GPU parity unverified.';
 fs.writeFileSync(profileFile,JSON.stringify(profile)+'\n');count++;
}
if(count!==38)throw Error(`expected 38 map profiles, got ${count}`);
console.log(`Updated ${count} maps with ${bindings} source-backed Vertical pulse layers.`);
