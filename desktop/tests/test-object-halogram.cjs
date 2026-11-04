'use strict';
// Workstream C, halogram (rmhg) object materials (headless Chromium/Edge, SwiftShader).
// H3EK halogram_fx.hlsl_include: material_type none (no lighting); the entry point adds
// APPLY_OVERLAYS (overlays_fx: calc_overlay_*_ps then calc_edge_fade_simple_ps) to the
// self-illumination before fog and exposure. Checks on real programs:
//  - unlit: the same halogram reads the same with and without object lighting;
//  - overlay additive adds overlay_map * overlay_tint * overlay_intensity;
//  - edge fade multiplies by lerp(edge tint, center tint, |view.normal|^power) (face-on: center);
//  - unsupported options (warp from_texture) are refused with their name.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),vm=require('node:vm'),{spawn}=require('node:child_process');
const {openArchive}=require('../tools/asset-archive.cjs');
const root=path.resolve(__dirname,'..');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'generated/assets-manifest.json'),'utf8')),files=new Map((manifest.files||manifest.assets).map(f=>[f.name,f.archivePath??f.name]));
const archive=openArchive(path.join(root,'generated/assets.zip'));
const sceneSource=fs.readFileSync(path.join(root,'web/local-scene.js'),'utf8').replace(/\r\n/g,'\n');
const context={window:{},console};context.globalThis=context;vm.createContext(context);vm.runInContext(sceneSource,context,{filename:'local-scene.js'});
let surface;context.window.HaloLocalScene.submitSurface((vs,fs)=>{surface={vs,fs};return null;});assert(surface,'map surface sources');
const helpers=surface.fs.split('// BEGIN NATIVE COOK AREA')[1].split('// END NATIVE COOK AREA')[0]+surface.fs.split('// BEGIN NATIVE COOK ANALYTIC')[1].split('// END NATIVE COOK ANALYTIC')[0];
const atmosphere=surface.vs.split('// BEGIN NATIVE ATMOSPHERE')[1].split('// END NATIVE ATMOSPHERE')[0].replace(/\batmosphere\[/g,'objectAtmosphere[').replace('void nativeScattering(','void objectScattering(');
const page=`<!doctype html><canvas id="c" width="8" height="8"></canvas>
<script type="module">
const report=v=>{document.body.textContent='HALOGRAM:'+JSON.stringify(v);};
try{
 window.HaloPrototype={};
 const T=await import('./slice/three.module.js'),{NativeObjectLighting}=await import('./slice/native-object-lighting.js');
 const canvas=document.getElementById('c'),renderer=new T.WebGLRenderer({canvas,antialias:false,preserveDrawingBuffer:true});renderer.debug.checkShaderErrors=true;
 const errors=[];renderer.debug.onShaderError=(gl,program,vs,fs)=>errors.push(gl.getProgramInfoLog(program)+gl.getShaderInfoLog(vs)+gl.getShaderInfoLog(fs));
 const gl=renderer.getContext(),value=(name,v)=>({name,value:v});
 const white=new T.DataTexture(new Uint8Array([255,255,255,255]),1,1,T.RGBAFormat);white.needsUpdate=true;
 const half=new T.DataTexture(new Uint8Array([128,255,0,255]),1,1,T.RGBAFormat);half.needsUpdate=true;
 const stripe=new T.DataTexture(new Uint8Array([0,0,0,255, 255,255,255,255]),2,1,T.RGBAFormat);stripe.minFilter=stripe.magFilter=T.NearestFilter;stripe.needsUpdate=true;
 const shift=new T.DataTexture(new Uint8Array([64,0,0,0]),1,1,T.RGBAFormat);shift.needsUpdate=true;
 const variants={
  plain:{},overlay:{overlay:'additive'},edge:{edge_fade:'simple'},warp:{warp:'parallax_simple'},scope:{self:'scope_blur',map:'half.png'},warpOn:{warp:'from_texture',map:'stripe.png',warpMap:'shift.png'},warpOff:{map:'stripe.png'},
  // Every texture feature at once, as on the Cyberdyne materials that exceeded 16 units on ANGLE D3D11.
  combined:{albedo:'two_detail_overlay',self:'plasma',warp:'from_texture',warpMap:'shift.png',overlay:'multiply_and_additive_detail',edge_fade:'simple',
   extra:['base_map','detail_map','detail_map2','detail_map_overlay','alpha_mask_map','noise_map_a','noise_map_b','overlay_detail_map','overlay_multiply_map']}};
 const binding=name=>{const v=variants[name];return {sourceTag:'test\\\\halogram-'+name,sourceGroup:'rmhg',renderFlags:0,customFogSettingIndex:0,diffuseCoefficient:1,animations:[],
  textures:[{name:'self_illum_map',transform:[1,1,0,0],resource:{file:v.map??'white.png'}},...(v.overlay?[{name:'overlay_map',transform:[1,1,0,0],resource:{file:'white.png'}}]:[]),...(v.warpMap?[{name:'warp_map',transform:[1,1,0,0],resource:{file:v.warpMap}}]:[]),...(v.extra||[]).map(name=>({name,transform:[1,1,0,0],resource:{file:'white.png'}}))],
  categories:[['albedo',v.albedo??'constant_color'],['self_illumination',v.self??'simple'],['blend_mode','opaque'],['warp',v.warp??'none'],['overlay',v.overlay??'none'],['edge_fade',v.edge_fade??'none']].map(([n,x])=>value(n,x)),
  booleans:[],arguments:[['albedo_color',[1,1,1,1]],['self_illum_color',[.25,.25,.25,1]],['self_illum_intensity',[1,1,1,1]],['overlay_tint',[.25,.25,.25,1]],['overlay_intensity',[1,1,1,1]],['edge_fade_center_tint',[.5,.5,.5,1]],['edge_fade_edge_tint',[0,0,0,1]],['edge_fade_power',[1,1,1,1]],['self_illum_heat_color',[.5,.5,.5,1]]].map(([n,x])=>value(n,x))};};
 const lighting=Object.create(NativeObjectLighting.prototype);
 Object.assign(lighting,{entries:new Map(),rejected:new WeakMap(),pendingBindings:new Map(),resourceErrors:new Map(),resources:{textures:new Map([['white.png',white],['half.png',half],['stripe.png',stripe],['shift.png',shift]]),dataTextures:new Map([['white.png',white],['half.png',half],['stripe.png',stripe],['shift.png',shift]])},
  queries:{material:(model,index,name)=>binding(name),materialIssue:()=>null},lookups:[0,1,2].map(()=>new T.DataTexture(new Uint8Array(4),1,1)),helpers:${JSON.stringify(helpers)},atmosphereChunk:${JSON.stringify(atmosphere)},
  frameAtmosphere:new Float32Array([0,0,0,0,0,0,0,-1,...new Array(20).fill(0)]),disabledAtmosphere:new Float32Array([0,0,0,0,0,0,0,-1,...new Array(20).fill(0)]),fogEye:{value:new T.Vector3()},fogEyeValid:{value:false},simpleLightData:{value:new Float32Array(160)},simpleLightCount:{value:0},prtEnabled:{value:false},renderer});
 const camera=new T.OrthographicCamera(-2,2,2,-2,.1,10);camera.position.set(0,0,5);camera.lookAt(0,0,0);
 const scene=new T.Scene(),entries={};
 const quad=(x,y,name,light)=>{const g=new T.PlaneGeometry(1.9,1.9);g.translate(x,y,0);const m=new T.MeshStandardMaterial({side:T.DoubleSide});m.userData.nativeMaterial={model:'test',index:0,name};const e=lighting.bind(m,m.userData.nativeMaterial);if(!e)throw Error('bind refused '+name+': '+lighting.rejected.get(m)?.reason);
  e.uniforms.objectProbeEnabled.value=true;e.uniforms.objectSH.value=new Float32Array([light,light,light,0,...new Array(36).fill(0)]);const mesh=new T.Mesh(g,m);mesh.frustumCulled=false;scene.add(mesh);entries[name+light]=e;};
 quad(-1,1,'plain',0);quad(1,1,'plain',2);quad(-1,-1,'overlay',0);quad(1,-1,'edge',0);
 const refused=new T.MeshStandardMaterial();refused.userData.nativeMaterial={model:'test',index:0,name:'warp'};const warp=lighting.bind(refused,refused.userData.nativeMaterial);
 renderer.setClearColor(0x000000,1);renderer.render(scene,camera);
 const px=new Uint8Array(8*8*4);gl.readPixels(0,0,8,8,gl.RGBA,gl.UNSIGNED_BYTE,px);const at=(x,y)=>px[(y*8+x)*4];
 const firstPass={plainUnlit:at(1,6),plainLit:at(6,6),overlay:at(1,1),edge:at(6,1)};
 for(const child of [...scene.children])scene.remove(child);quad(-1,1,'scope',0);renderer.render(scene,camera);gl.readPixels(0,0,8,8,gl.RGBA,gl.UNSIGNED_BYTE,px);const scope=at(1,6),scopeMode=entries.scope0.uniforms.objectIllumMode?.value??null;
 for(const child of [...scene.children])scene.remove(child);quad(-1,1,'warpOn',0);quad(1,1,'warpOff',0);renderer.render(scene,camera);gl.readPixels(0,0,8,8,gl.RGBA,gl.UNSIGNED_BYTE,px);const warped={on:at(1,6),off:at(5,6)};
 for(const child of [...scene.children])scene.remove(child);quad(-1,1,'combined',0);
 // three.js deletes shader objects after linking, so record the final source as GL receives it.
 const combinedMaterial=scene.children[0].material,sources=[],shaderSource=gl.shaderSource;
 gl.shaderSource=function(shader,source){sources.push(source);return shaderSource.call(this,shader,source);};
 try{renderer.render(scene,camera);}finally{gl.shaderSource=shaderSource;}
 const combinedSource=sources.filter(s=>s.includes('objectApplyOverlays')).pop()||'';
 const program=renderer.properties.get(combinedMaterial).currentProgram,linked=!!program&&gl.getProgramParameter(program.program,gl.LINK_STATUS);
 const samplerTypes=[gl.SAMPLER_2D,gl.SAMPLER_CUBE,gl.SAMPLER_2D_ARRAY,gl.SAMPLER_3D,gl.SAMPLER_2D_SHADOW,gl.SAMPLER_CUBE_SHADOW,gl.SAMPLER_2D_ARRAY_SHADOW],samplers=[];
 if(linked)for(let i=0,n=gl.getProgramParameter(program.program,gl.ACTIVE_UNIFORMS);i<n;i++){const u=gl.getActiveUniform(program.program,i);if(samplerTypes.includes(u.type))for(let k=0;k<u.size;k++)samplers.push(u.name.replace(/\\[0\\]$/,'')+(u.size>1?'['+k+']':''));}
 const combined={linked,samplers,limit:gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS),illumMode:entries.combined0.uniforms.objectIllumMode?.value??null,
  defines:(combinedSource.match(/#define OBJECT_\\w+/g)||[]).map(d=>d.slice(8))};
 report({errors,scope,scopeMode,warped,combined,...firstPass,materialNone:entries.plain0.uniforms.objectMaterialNone.value,overlayMode:entries.overlay0.uniforms.objectOverlayMode.value,edgeFade:entries.edge0.uniforms.objectEdgeFade.value,warpRefused:warp===null,warpReason:lighting.rejected.get(refused)?.reason??null,glError:gl.getError()});
}catch(error){report({errors:[String(error&&error.stack||error)]});}
</script>`;
(async()=>{
 const browser=process.env.C_FIDELITY_BROWSER||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
 if(!browser)throw Error('Chromium/Edge required for real WebGL regression; set C_FIDELITY_BROWSER');
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'mcc-halogram-'));
 const server=http.createServer((request,response)=>{
  const name=decodeURIComponent(new URL(request.url,'http://x').pathname.slice(1));
  if(name===''){response.writeHead(200,{'Content-Type':'text/html'});response.end(page);return;}
  if(!/^(slice\/)?[a-z0-9.-]+\.m?js$/.test(name)){response.writeHead(404);response.end();return;}
  const local=path.join(root,'web',name);let body=null;
  if(fs.existsSync(local))body=fs.readFileSync(local);else if(files.has(name))body=archive.read(files.get(name));
  if(!body){response.writeHead(404);response.end();return;}
  response.writeHead(200,{'Content-Type':'text/javascript'});response.end(body);
 });
 let child;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address='http://127.0.0.1:'+server.address().port+'/';
  const output=await new Promise((resolve,reject)=>{
   child=spawn(browser,['--headless=new','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking','--enable-unsafe-swiftshader','--use-angle=swiftshader','--virtual-time-budget=20000','--user-data-dir='+profile,'--dump-dom',address],{windowsHide:true,stdio:['ignore','pipe','pipe']});
   let stdout='',stderr='';child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>{if(stderr.length<6000)stderr+=data;});
   const timeout=setTimeout(()=>{child.kill();reject(Error('GPU regression exceeded 90 seconds'));},90000);
   child.once('error',error=>{clearTimeout(timeout);reject(error);});child.once('exit',code=>{clearTimeout(timeout);if(code!==0)reject(Error('Browser exit '+code+': '+stderr));else resolve(stdout);});
  });
  const match=output.match(/HALOGRAM:(\{[^<]+\})/);assert(match,'GPU result missing: '+output.slice(-400));const r=JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>'));
  assert.deepEqual(r.errors,[],JSON.stringify(r).slice(0,4000));
  assert.deepEqual([r.materialNone,r.overlayMode,r.edgeFade],[true,1,true]);
  // Read back through the canvas output encoding (sRGB): compare in linear light.
  const linear=v=>{const c=v/255;return c<=.04045?c/12.92:Math.pow((c+.055)/1.055,2.4);};
  const plain=linear(r.plainUnlit);
  assert(plain>.1,'self-illumination drawn: '+JSON.stringify(r));
  assert(Math.abs(r.plainUnlit-r.plainLit)<=1,'material none: object lighting does not change a halogram: '+JSON.stringify(r));
  assert(Math.abs(linear(r.overlay)-2*plain)<.03,'overlay additive adds tint*intensity*map (0.25 + 0.25): '+JSON.stringify(r));
  assert(Math.abs(linear(r.edge)-.5*plain)<.03,'edge fade face-on multiplies by the center tint (0.5): '+JSON.stringify(r));
  assert(r.warpRefused&&/Unsupported halogram warp parallax_simple/.test(r.warpReason),'warp parallax_simple refused with its name');
  assert(Math.abs(linear(r.warped.on)-.25)<.03&&r.warped.off===0,'warp from_texture: texcoord + warp_map.xy * amount moves the black texel to white: '+JSON.stringify(r.warped));
  const scopeExpected=(128/255)*.25+(1-128/255)*.5;assert(Math.abs(linear(r.scope)-scopeExpected)<.03,'scope_blur: r * self_illum_color + (1-r) * g * heat_color: '+JSON.stringify(r));
  assert.equal(r.glError,0);
  // halogram_fx.hlsl_include hardcodes bump, alpha test, specular mask, material model and
  // environment mapping to NONE, so all of the halogram's own features fit in 16 units.
  const c=r.combined;assert(c?.linked,'combined halogram program links: '+JSON.stringify(c));
  assert(c.samplers.length<=Math.min(16,c.limit),'combined halogram within 16 texture units: '+c.samplers.length+' '+c.samplers.join(','));
  for(const name of ['objectBumpMap','objectBumpDetailMap','objectCube','objectCube1','objectArea7','noiseAMap','noiseBMap','objectMaterialMap','objectSpecTintMap','objectSpecularMap'])assert(!c.samplers.includes(name),'rmhg compiles out '+name+': '+c.samplers.join(','));
  for(const name of ['HALOGRAM','HALOGRAM_SHADER','WARP','PLASMA','EXTRA_DETAIL','DETAIL_OVERLAY'])assert(c.defines.includes('OBJECT_'+name),'combined halogram keeps OBJECT_'+name+': '+c.defines.join(','));
  assert.equal(c.illumMode,9,'combined halogram self-illumination is plasma');
  console.log('object halogram: unlit (material none), overlay additive and edge fade per H3EK overlays_fx ('+[r.plainUnlit,r.overlay,r.edge].join('/')+'), scope_blur ('+r.scope+'), warp from_texture ('+r.warped.on+' vs '+r.warped.off+'), parallax_simple refused; every feature at once uses '+c.samplers.length+' of '+c.limit+' texture units.');
 }finally{
  child?.kill();await new Promise(resolve=>server.close(resolve));archive.close?.();
  const resolved=path.resolve(profile),temp=path.resolve(os.tmpdir())+path.sep;
  if(!resolved.startsWith(temp)||!path.basename(resolved).startsWith('mcc-halogram-'))throw Error('Unexpected test profile path');
  fs.rmSync(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
