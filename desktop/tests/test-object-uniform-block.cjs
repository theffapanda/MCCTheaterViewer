'use strict';
// NativeObjectBlock (headless Chromium/Edge, SwiftShader).
// The same object materials are bound twice, once with HaloPrototype.objectUniformBlock left on
// (object* uniforms in one std140 block per material, three patch MCC_OBJECT_UNIFORM_BLOCK_V1)
// and once off (plain uniforms), and drawn with identical values. Checks on real programs:
//  - every material's block buffer, read back from GL each frame, holds the std140 image of its
//    current values (independent reference packing from the program's own offsets);
//  - every frame reads back bit-identical, including after per-frame writes of every kind the
//    viewer makes (in-place vector/array edits, replaced values, shared light and fog objects,
//    animated colours, objectGeometryPass toggled) and with materials that share one program
//    drawn back to back with different values;
//  - block programs expose NativeObjectBlock and keep object* uniforms out of three's upload list;
//  - no block member that is a vector is indexed with a non-constant index (ANGLE D3D11 X3003).
// three.module.js is the packaged archive copy with the packaging patches applied.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),vm=require('node:vm'),{spawn}=require('node:child_process');
const {openArchive}=require('../tools/asset-archive.cjs');
const {patchThreeObjectBlocks}=require('../tools/patch-three-object-blocks.cjs'),{patchThreeSidePrograms}=require('../tools/patch-three-side-programs.cjs');
const root=path.resolve(__dirname,'..');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'generated/assets-manifest.json'),'utf8')),files=new Map((manifest.files||manifest.assets).map(f=>[f.name,f.archivePath??f.name]));
const archive=openArchive(path.join(root,'generated/assets.zip'));
const sceneSource=fs.readFileSync(path.join(root,'web/local-scene.js'),'utf8').replace(/\r\n/g,'\n');
const context={window:{},console};context.globalThis=context;vm.createContext(context);vm.runInContext(sceneSource,context,{filename:'local-scene.js'});
let surface;context.window.HaloLocalScene.submitSurface((vs,fs)=>{surface={vs,fs};return null;});assert(surface,'map surface sources');
const helpers=surface.fs.split('// BEGIN NATIVE COOK AREA')[1].split('// END NATIVE COOK AREA')[0]+surface.fs.split('// BEGIN NATIVE COOK ANALYTIC')[1].split('// END NATIVE COOK ANALYTIC')[0];
const atmosphere=surface.vs.split('// BEGIN NATIVE ATMOSPHERE')[1].split('// END NATIVE ATMOSPHERE')[0].replace(/\batmosphere\[/g,'objectAtmosphere[').replace('void nativeScattering(','void objectScattering(');
const size=48;
const page=`<!doctype html><canvas id="on" width="${size}" height="${size}"></canvas><canvas id="off" width="${size}" height="${size}"></canvas>
<script type="module">
const report=v=>{document.body.textContent='OBJECT_BLOCK:'+JSON.stringify(v);};
try{
 window.HaloPrototype={};
 const T=await import('./slice/three.module.js'),{NativeObjectLighting,objectUniformBlockSource}=await import('./slice/native-object-lighting.js');
 const value=(name,v)=>({name,value:v});
 const variants=[
  ['diffuse_only','off',null],['cook_torrance','off',null],['two_lobe_phong','off',null],['diffuse_only','simple',null],
  ['cook_torrance','three_channel_self_illum',null],['diffuse_only','off','additive'],['halogram',null,null],['halogram-overlay',null,null]];
 const binding=name=>{const [model,self,blend]=variants[Number(name.split(':')[0])];
  if(model.startsWith('halogram'))return {sourceTag:'test\\\\ob-'+name,sourceGroup:'rmhg',renderFlags:0,customFogSettingIndex:0,diffuseCoefficient:1,animations:[],
   textures:[{name:'self_illum_map',transform:[1,1,0,0],resource:{file:'white.png'}},...(model.endsWith('overlay')?[{name:'overlay_map',transform:[1,1,0,0],resource:{file:'white.png'}}]:[])],
   categories:[['albedo','constant_color'],['self_illumination','simple'],['blend_mode','opaque'],['warp','none'],['overlay',model.endsWith('overlay')?'additive':'none'],['edge_fade','simple']].map(([n,x])=>value(n,x)),
   booleans:[],arguments:[['albedo_color',[1,1,1,1]],['self_illum_color',[.25,.5,.75,1]],['self_illum_intensity',[1,1,1,1]],['overlay_tint',[.25,.25,.25,1]],['overlay_intensity',[1,1,1,1]],['edge_fade_center_tint',[.5,.5,.5,1]],['edge_fade_edge_tint',[0,0,0,1]],['edge_fade_power',[1,1,1,1]]].map(([n,x])=>value(n,x))};
  return {sourceTag:'test\\\\ob-'+name,sourceGroup:'rmsh',renderFlags:0,customFogSettingIndex:0,diffuseCoefficient:.8,animations:[],
   textures:[{name:'base_map',transform:[1,1,0,0],resource:{file:'grad.png'}},...(self&&self!=='off'?[{name:'self_illum_map',transform:[1,1,0,0],resource:{file:'grad.png'}}]:[])],
   categories:[['albedo','constant_color'],['bump_mapping','off'],['alpha_test','none'],['specular_mask','no_specular_mask'],['material_model',model],['environment_mapping','none'],['self_illumination',self],['blend_mode',blend??'opaque']].map(([n,v])=>value(n,v)),
   booleans:[value('order3_area_specular',false),value('no_dynamic_lights',false),value('use_material_texture',false)],
   arguments:[['albedo_color',[.9,.7,.5,1]],['specular_coefficient',[.3,0,0,0]],['roughness',[.4,0,0,0]],['specular_tint',[1,.9,.8,1]],['self_illum_color',[.6,.3,.1,1]],['self_illum_intensity',[2,0,0,0]],
    ['channel_a',[1,0,0,1]],['channel_b',[0,1,0,1]],['channel_c',[0,0,1,1]],['normal_specular_power',[10,0,0,0]],['glancing_specular_power',[20,0,0,0]],['normal_specular_tint',[1,1,1,1]],['glancing_specular_tint',[1,1,1,1]],
    ['fresnel_curve_steepness',[5,0,0,0]],['analytical_specular_contribution',[.5,0,0,0]],['area_specular_contribution',[.2,0,0,0]],['environment_map_specular_contribution',[0,0,0,0]],['specular_power',[10,0,0,0]],['diffuse_coefficient',[.8,0,0,0]]].map(([n,v])=>value(n,v))};};
 const scenes={};
 for(const mode of ['on','off']){
  window.HaloPrototype.objectUniformBlock=mode==='on';
  const canvas=document.getElementById(mode),renderer=new T.WebGLRenderer({canvas,antialias:false,preserveDrawingBuffer:true});renderer.debug.checkShaderErrors=true;
  const errors=[];renderer.debug.onShaderError=(gl,program,vs,fs)=>errors.push(gl.getProgramInfoLog(program)+gl.getShaderInfoLog(vs)+gl.getShaderInfoLog(fs));
  const tex=data=>{const t=new T.DataTexture(new Uint8Array(data),data.length/4,1,T.RGBAFormat);t.minFilter=t.magFilter=T.NearestFilter;t.needsUpdate=true;return t;};
  const white=tex([255,255,255,255]),grad=tex([255,64,32,255, 32,160,255,255, 200,200,40,255, 90,30,220,255]);
  const textures=new Map([['white.png',white],['grad.png',grad]]);
  const lighting=Object.create(NativeObjectLighting.prototype);
  Object.assign(lighting,{entries:new Map(),rejected:new WeakMap(),pendingBindings:new Map(),resourceErrors:new Map(),resources:{textures,dataTextures:textures},
   queries:{material:(model,index,name)=>binding(name),materialIssue:()=>null},lookups:[0,1,2].map(()=>new T.DataTexture(new Uint8Array(4),1,1)),helpers:${JSON.stringify(helpers)},atmosphereChunk:${JSON.stringify(atmosphere)},
   frameAtmosphere:new Float32Array([.02,.03,.04,0, .1,.1,.1,-1, ...new Array(20).fill(.01)]),disabledAtmosphere:new Float32Array([0,0,0,0,0,0,0,-1,...new Array(20).fill(0)]),fogEye:{value:new T.Vector3(.5,1,4)},fogEyeValid:{value:true},
   simpleLightData:{value:new Float32Array(160)},simpleLightCount:{value:0},prtEnabled:{value:false},renderer});
  const camera=new T.PerspectiveCamera(60,1,.1,50);camera.position.set(.3,.2,6);camera.lookAt(0,0,0);
  const scene=new T.Scene(),entries=[],refused=[];
  // Two materials per variant: same program, different values, drawn back to back.
  for(let i=0;i<variants.length*2;i++){
   const g=new T.SphereGeometry(.45,12,8);g.translate(-2.4+(i%4)*1.6,1.8-Math.floor(i/4)*1.2,0);
   const m=new T.MeshStandardMaterial({side:T.FrontSide});m.userData.nativeMaterial={model:'test',index:0,name:(i>>1)+':'+i};
   const e=lighting.bind(m,m.userData.nativeMaterial);if(!e){refused.push(m.userData.nativeMaterial.name+': '+lighting.rejected.get(m)?.reason);continue;}
   const mesh=new T.Mesh(g,m);mesh.frustumCulled=false;mesh.renderOrder=i>>1;scene.add(mesh);entries.push(e);
  }
  scenes[mode]={renderer,scene,camera,entries,errors,refused,lighting,gl:renderer.getContext()};
 }
 // Deterministic per-frame writes, identical in both modes.
 const write=(frame,s)=>{let seed=frame*7919+11;const r=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  s.entries.forEach((e,i)=>{const u=e.uniforms;
   u.objectProbeEnabled.value=frame%3!==2;
   if(frame%2)u.objectSH.value=new Float32Array(Array.from({length:40},()=>r()*.6));else u.objectSH.value.set(Array.from({length:40},()=>r()*.6));
   u.objectDirection.value.set(r()-.5,r()-.5,r()).normalize();u.objectIntensity.value.set(r(),r(),r());
   if(u.objectColors)for(const c of u.objectColors.value)c.set(r(),r(),r());
   if(u.objectIllumIntensity)u.objectIllumIntensity.value=r()*3;
   if(u.objectIllumChannels)u.objectIllumChannels.value[i%3].set(r(),r(),r(),1);
   if(u.objectIllumColor)u.objectIllumColor.value.set(r(),r(),r());
   if(u.objectAtmosphere&&u.objectAtmosphere.value!==s.lighting.frameAtmosphere)u.objectAtmosphere.value.set(Array.from({length:28},()=>r()*.05));
   if(u.objectSingleRoughness)u.objectSingleRoughness.value=.1+r()*.8;
  });
  const lights=s.lighting.simpleLightData.value;for(let k=0;k<16;k++)lights[k]=r()*2-1;lights[3]=4;lights[7]=1;s.lighting.simpleLightCount.value=frame%2;
  s.lighting.fogEye.value.set(r(),r()+1,4);s.lighting.frameAtmosphere.set(Array.from({length:8},()=>r()*.05),8);
 };
 // Every member, visible or not: each material's block buffer read back from GL must hold the
 // std140 image of its current values, built here from the program's own offsets (independent
 // of the patch's packer).
 const checkBuffers=s=>{const gl=s.gl,bad=[];let words=0;
  for(const [m,e] of s.lighting.entries){const props=s.renderer.properties.get(m),p=props.currentProgram?.program,block=props.haloObjectBlock;if(!p)continue;
   const index=gl.getUniformBlockIndex(p,'NativeObjectBlock');if(index===gl.INVALID_INDEX)continue;if(!block){bad.push(m.userData.nativeMaterial.name+': no buffer');continue;}
   const indices=gl.getActiveUniformBlockParameter(p,index,gl.UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES),offsets=gl.getActiveUniforms(p,indices,gl.UNIFORM_OFFSET),types=gl.getActiveUniforms(p,indices,gl.UNIFORM_TYPE),sizes=gl.getActiveUniforms(p,indices,gl.UNIFORM_SIZE),strides=gl.getActiveUniforms(p,indices,gl.UNIFORM_ARRAY_STRIDE);
   const bytes=gl.getActiveUniformBlockParameter(p,index,gl.UNIFORM_BLOCK_DATA_SIZE),got=new Int32Array(bytes/4);gl.bindBuffer(gl.UNIFORM_BUFFER,block.buffer);gl.getBufferSubData(gl.UNIFORM_BUFFER,0,got);gl.bindBuffer(gl.UNIFORM_BUFFER,null);
   const values=props.uniforms,f=new Float32Array(1),i=new Int32Array(f.buffer);
   const info=t=>({[gl.FLOAT]:['f',1],[gl.FLOAT_VEC2]:['f',2],[gl.FLOAT_VEC3]:['f',3],[gl.FLOAT_VEC4]:['f',4],[gl.INT]:['i',1],[gl.INT_VEC2]:['i',2],[gl.INT_VEC3]:['i',3],[gl.INT_VEC4]:['i',4],[gl.BOOL]:['b',1]})[t];
   const comps=(v,n)=>typeof v==='number'||typeof v==='boolean'?[v]:typeof v.x==='number'?[v.x,v.y,v.z,v.w].slice(0,n):v.isColor?[v.r,v.g,v.b]:Array.from(v).slice(0,n);
   for(let k=0;k<indices.length;k++){const name=gl.getActiveUniform(p,indices[k]).name.replace(/\\[0\\]$/,''),[kind,n]=info(types[k]),u=values[name];if(!u||u.value==null)continue;
    const elements=sizes[k]===1?[u.value]:typeof u.value[0]==='number'?Array.from({length:sizes[k]},(_,e)=>Array.from(u.value).slice(e*n,e*n+n)):Array.from(u.value);
    elements.forEach((element,e)=>{if(element==null)return;comps(element,n).forEach((x,c)=>{if(x===undefined)return;const w=(offsets[k]+e*strides[k])/4+c;
     let expect;if(kind==='f'){f[0]=+x;expect=i[0];}else expect=kind==='b'?(x?1:0):x|0;words++;
     if(got[w]!==expect&&!(kind==='f'&&Number.isNaN(+x)))bad.push(name+'['+e+'].'+c+'='+got[w]+' expected '+expect);});});}}
  return {words,bad:bad.slice(0,6),badCount:bad.length};};
 const frames=[];
 for(let frame=0;frame<6;frame++){
  const pixels={};let buffers=null;
  for(const mode of ['on','off']){const s=scenes[mode];write(frame,s);
   const geometry=frame===4;if(geometry)for(const e of s.entries)if(e.uniforms.objectGeometryPass)e.uniforms.objectGeometryPass.value=true;
   s.renderer.setClearColor(0x102030,1);s.renderer.render(s.scene,s.camera);
   if(mode==='on')buffers=checkBuffers(s);
   if(geometry)for(const e of s.entries)if(e.uniforms.objectGeometryPass)e.uniforms.objectGeometryPass.value=false;
   const px=new Uint8Array(${size}*${size}*4);s.gl.readPixels(0,0,${size},${size},s.gl.RGBA,s.gl.UNSIGNED_BYTE,px);pixels[mode]=px;}
  let differ=0,first=-1;for(let k=0;k<pixels.on.length;k++)if(pixels.on[k]!==pixels.off[k]){differ++;if(first<0)first=k;}
  let lit=0;for(let k=0;k<pixels.on.length;k+=4)if(pixels.on[k]!==16||pixels.on[k+1]!==32||pixels.on[k+2]!==48)lit++;
  frames.push({frame,differ,lit,buffers,first:first<0?null:[first,pixels.on[first],pixels.off[first]]});
 }
 const programs=mode=>{const s=scenes[mode],gl=s.gl,out=new Map();for(const e of s.entries){const m=[...s.lighting.entries].find(([,x])=>x===e)[0],p=s.renderer.properties.get(m).currentProgram;if(!p)continue;
  const ids=p.getUniforms().seq.map(u=>u.id),index=gl.getUniformBlockIndex(p.program,'NativeObjectBlock');
  out.set(p,{block:index!==gl.INVALID_INDEX,objectIds:ids.filter(id=>/^object[A-Z]/.test(id)),uploadIds:ids.length});}return [...out.values()];};
 // Vector members indexed by a non-constant expression anywhere in the object chunks.
 const probe=objectUniformBlockSource(${JSON.stringify(atmosphere)}+'\\nuniform vec4 objectSH[10];',${JSON.stringify(helpers)});
 report({errors:[...scenes.on.errors,...scenes.off.errors],refused:[...scenes.on.refused,...scenes.off.refused],materials:scenes.on.entries.length,frames,on:programs('on'),off:programs('off'),probeMembers:probe.members,glError:[scenes.on.gl.getError(),scenes.off.gl.getError()]});
}catch(error){report({errors:[String(error&&error.stack||error)]});}
</script>`;
// three exactly as packaging builds it: the archive copy plus both patches.
const three=()=>Buffer.from(patchThreeObjectBlocks(patchThreeSidePrograms(archive.read(files.get('slice/three.module.js')).toString('utf8'))));
(async()=>{
 const browser=process.env.C_FIDELITY_BROWSER||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
 if(!browser)throw Error('Chromium/Edge required for real WebGL regression; set C_FIDELITY_BROWSER');
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'mcc-object-block-'));
 const server=http.createServer((request,response)=>{
  const name=decodeURIComponent(new URL(request.url,'http://x').pathname.slice(1));
  if(name===''){response.writeHead(200,{'Content-Type':'text/html'});response.end(page);return;}
  if(!/^(slice\/)?[a-z0-9.-]+\.m?js$/.test(name)){response.writeHead(404);response.end();return;}
  const local=path.join(root,'web',name);let body=null;
  if(name==='slice/three.module.js')body=three();else if(fs.existsSync(local))body=fs.readFileSync(local);else if(files.has(name))body=archive.read(files.get(name));
  if(!body){response.writeHead(404);response.end();return;}
  response.writeHead(200,{'Content-Type':'text/javascript'});response.end(body);
 });
 let child;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address='http://127.0.0.1:'+server.address().port+'/';
  const output=await new Promise((resolve,reject)=>{
   child=spawn(browser,['--headless=new','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking','--enable-unsafe-swiftshader','--use-angle=swiftshader','--virtual-time-budget=30000','--user-data-dir='+profile,'--dump-dom',address],{windowsHide:true,stdio:['ignore','pipe','pipe']});
   let stdout='',stderr='';child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>{if(stderr.length<6000)stderr+=data;});
   const timeout=setTimeout(()=>{child.kill();reject(Error('GPU regression exceeded 120 seconds'));},120000);
   child.once('error',error=>{clearTimeout(timeout);reject(error);});child.once('exit',code=>{clearTimeout(timeout);if(code!==0)reject(Error('Browser exit '+code+': '+stderr));else resolve(stdout);});
  });
  const match=output.match(/OBJECT_BLOCK:(\{[^<]+\})/);assert(match,'GPU result missing: '+output.slice(-400));const r=JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>'));
  assert.deepEqual(r.errors,[],JSON.stringify(r).slice(0,4000));
  assert.deepEqual(r.refused,[],'every test material binds: '+r.refused.join('; '));
  assert.equal(r.materials,16);
  for(const f of r.frames){assert(f.lit>200,'frame '+f.frame+' draws the objects: '+JSON.stringify(f));assert.equal(f.differ,0,'frame '+f.frame+' block and plain uniforms read back identical: '+JSON.stringify(f));
   assert(f.buffers.words>2000&&f.buffers.badCount===0,'frame '+f.frame+' every block word holds the current value: '+JSON.stringify(f.buffers));}
  // Samplers cannot live in a block; the large float arrays stay plain by design.
  const sampler=id=>/(Map|Cube1?|Area7)$/.test(id)||['objectSimpleLights','objectSH','objectAtmosphere'].includes(id);
  assert(r.on.length>=3&&r.on.every(p=>p.block&&p.objectIds.every(sampler)),'block programs: NativeObjectBlock active, only object* samplers in the upload list: '+JSON.stringify(r.on));
  assert(r.off.every(p=>!p.block&&p.objectIds.length>20),'opt-out programs keep plain object* uniforms: '+JSON.stringify(r.off));
  const saved=r.off.reduce((a,p)=>a+p.uploadIds,0)/r.off.length-r.on.reduce((a,p)=>a+p.uploadIds,0)/r.on.length;
  assert(saved>20,'upload list shrinks: '+saved);
  // ANGLE D3D11 X3003 (11-02): a block vector indexed by a non-constant expression loses the context.
  const objectSource=fs.readFileSync(path.join(root,'web/slice/native-object-lighting.js'),'utf8');
  const vectors=[...objectSource.matchAll(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?([ib]?vec[234])\s+([^;{}()]+);/g)].flatMap(m=>m[2].split(',').map(s=>s.trim()).filter(n=>/^object[A-Z]\w*$/.test(n)));
  const dynamic=vectors.flatMap(n=>[...objectSource.matchAll(new RegExp('\\b'+n+'\\s*\\[([^\\]]+)\\]','g'))].filter(k=>!/^\s*\d+\s*$/.test(k[1])).map(k=>k[0]));
  assert.deepEqual(dynamic,[],'no dynamically indexed vector block member');
  assert.deepEqual(r.glError,[0,0]);
  console.log(`object uniform block: ${r.materials} materials (${r.on.length} programs) read back bit-identical to plain uniforms over ${r.frames.length} frames of per-frame writes (incl. shared lights/fog, replaced arrays, geometry pass); upload list ${Math.round(saved)} uniforms shorter per program; ${vectors.length} vector members, none dynamically indexed.`);
 }finally{
  child?.kill();await new Promise(resolve=>server.close(resolve));archive.close?.();
  const resolved=path.resolve(profile),temp=path.resolve(os.tmpdir())+path.sep;
  if(!resolved.startsWith(temp)||!path.basename(resolved).startsWith('mcc-object-block-'))throw Error('Unexpected test profile path');
  fs.rmSync(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
