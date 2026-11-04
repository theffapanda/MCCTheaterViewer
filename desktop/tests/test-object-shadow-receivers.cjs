'use strict';
// Workstream C, object/actor projected-shadow receivers (headless Chromium/Edge, SwiftShader).
// Native: halo3.dll 180278e54 draws world-opaque objects/actors into surface 20 before the
// 284638 shadow pass, so they receive. The viewer redraws the normals of opaque bound object
// meshes after its world pass (NativeObjectLighting.drawObjectNormals, depth EQUAL against the
// finished depth) and marks them with normal alpha 1 after clearing that alpha; the receiver
// pass (objectCoverage) then accepts them. This checks, on a real three.js program:
//  - the geometry branch writes the bumped world normal * 0.5 + 0.5 with alpha 1 only where
//    the object is the visible surface, leaves rgb elsewhere and clears the map's alpha;
//  - blended materials and first-person roots are not drawn;
//  - the receiver pass (with objectCoverage) and the volume pass compile and link.
// Modules come from desktop/web, falling back to the packaged assets.zip.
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
<script src="halo3-caster-vertices.js"></script><script src="halo3-shadow-volume.js"></script><script src="halo3-shadow-receiver.js"></script><script src="halo3-shadow-volume-pass.js"></script><script src="halo3-shadow-receiver-pass.js"></script>
<script type="module">
const report=v=>{document.body.textContent='RECEIVERS:'+JSON.stringify(v);};
try{
 window.HaloPrototype={};
 const T=await import('./slice/three.module.js'),{NativeObjectLighting}=await import('./slice/native-object-lighting.js');
 const canvas=document.getElementById('c'),renderer=new T.WebGLRenderer({canvas,antialias:false,preserveDrawingBuffer:true});renderer.debug.checkShaderErrors=true;
 const errors=[];renderer.debug.onShaderError=(gl,program,vs,fs)=>errors.push(gl.getProgramInfoLog(program)+gl.getShaderInfoLog(vs)+gl.getShaderInfoLog(fs));
 const gl=renderer.getContext(),value=(name,v)=>({name,value:v});
 const binding=blend=>({sourceTag:'test\\\\shader-'+blend,sourceGroup:'rmsh',renderFlags:0,customFogSettingIndex:0,diffuseCoefficient:1,textures:[],animations:[],
  categories:[['albedo','constant_color'],['bump_mapping','off'],['specular_mask','no_specular_mask'],['material_model','two_lobe_phong'],['environment_mapping','none'],['self_illumination','off'],['blend_mode',blend]].map(([n,v])=>value(n,v)),
  booleans:[value('order3_area_specular',false),value('no_dynamic_lights',false)],arguments:[['albedo_color',[1,1,1,1]],['specular_coefficient',[0,0,0,0]]].map(([n,v])=>value(n,v))});
 const lighting=Object.create(NativeObjectLighting.prototype);
 Object.assign(lighting,{entries:new Map(),rejected:new WeakMap(),pendingBindings:new Map(),resourceErrors:new Map(),resources:{textures:new Map(),dataTextures:new Map()},
  queries:{material:(model,index,name)=>binding(name)},lookups:[0,1,2].map(()=>new T.DataTexture(new Uint8Array(4),1,1)),helpers:${JSON.stringify(helpers)},atmosphereChunk:${JSON.stringify(atmosphere)},
  frameAtmosphere:new Float32Array([0,0,0,0,0,0,0,-1,...new Array(20).fill(0)]),disabledAtmosphere:new Float32Array([0,0,0,0,0,0,0,-1,...new Array(20).fill(0)]),fogEye:{value:new T.Vector3()},fogEyeValid:{value:false},simpleLightData:{value:new Float32Array(160)},simpleLightCount:{value:0},prtEnabled:{value:false},renderer});
 const camera=new T.OrthographicCamera(-2,2,2,-2,.1,10);camera.position.set(0,0,5);camera.lookAt(0,0,0);camera.updateMatrixWorld();
 const scene=new T.Scene();
 const quad=(x,y,blend,z=0)=>{const g=new T.PlaneGeometry(1.9,1.9);g.translate(x,y,z);const m=new T.MeshStandardMaterial({side:T.DoubleSide});m.userData.nativeMaterial={model:'test',index:0,name:blend};if(!lighting.bind(m,m.userData.nativeMaterial))throw Error('bind refused '+blend);const mesh=new T.Mesh(g,m);scene.add(mesh);return mesh;};
 quad(-1,1,'opaque');quad(1,1,'alpha_blend');const fp=quad(-1,-1,'opaque');
 lighting.lastScene=scene;lighting.lastForegroundRoots=new Set([fp]);
 // Scene depth as the world pass leaves it: every quad drawn (depth only).
 const depthTarget=new T.WebGLRenderTarget(8,8,{depthBuffer:true,stencilBuffer:true});depthTarget.depthTexture=new T.DepthTexture(8,8,T.UnsignedInt248Type);depthTarget.depthTexture.format=T.DepthStencilFormat;
 renderer.setRenderTarget(depthTarget);renderer.setClearColor(0x000000,1);renderer.clear();renderer.render(scene,camera);renderer.setRenderTarget(null);
 const depthTexture=renderer.properties.get(depthTarget.depthTexture).__webglTexture;
 // Surface 20 after the map geometry pass: map normals with albedo alpha 1 everywhere.
 const normalTexture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,normalTexture);gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGB10_A2,8,8);
 const nfb=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,nfb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,normalTexture,0);gl.clearBufferfv(gl.COLOR,0,[0.25,0.75,0.5,1]);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
 renderer.resetState();
 const pass=lighting.drawObjectNormals(gl,{depthTargets:new Map([['scene',{texture:depthTexture,width:8,height:8}]])},{normal:{texture:normalTexture,width:8,height:8}},camera);
 renderer.resetState();
 gl.bindFramebuffer(gl.FRAMEBUFFER,nfb);const px=new Uint32Array(64);gl.readPixels(0,0,8,8,gl.RGBA,gl.UNSIGNED_INT_2_10_10_10_REV,px);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
 const at=(x,y)=>{const v=px[y*8+x];return [(v&1023)/1023,((v>>>10)&1023)/1023,((v>>>20)&1023)/1023,(v>>>30)/3];};
 let receiver=null,volume=null;try{receiver=new Halo3ShadowReceiverPass(gl,{textureYDown:false,depthFunction:'LEQUAL'});volume=new Halo3ShadowVolumePass(gl,{textureYDown:false,depthFunction:'LEQUAL'});}catch(error){errors.push('receiver/volume program: '+error.message);}
 report({errors,pass,opaque:at(1,6),blended:at(6,6),firstPerson:at(1,1),empty:at(6,1),receiverUniform:!!receiver?.uniforms.objectCoverage,volume:!!volume});
}catch(error){report({errors:[String(error&&error.stack||error)]});}
</script>`;
(async()=>{
 const browser=process.env.C_FIDELITY_BROWSER||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
 if(!browser)throw Error('Chromium/Edge required for real WebGL regression; set C_FIDELITY_BROWSER');
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'mcc-shadow-receivers-'));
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
  const match=output.match(/RECEIVERS:(\{[^<]+\})/);assert(match,'GPU result missing: '+output.slice(-400));const result=JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>'));
  assert.deepEqual(result.errors,[],JSON.stringify(result).slice(0,4000));
  assert.equal(result.pass.state,'drawn');assert.equal(result.pass.meshes,1,'only the world-opaque bound mesh is redrawn');
  const near=(a,b,e=.02)=>a.every((v,i)=>Math.abs(v-b[i])<=e);
  assert(near(result.opaque,[.5,.5,1,1]),'opaque object: world normal (0,0,1) encoded, alpha 1: '+JSON.stringify(result.opaque));
  for(const k of ['blended','firstPerson','empty'])assert(near(result[k],[.25,.75,.5,0]),k+': map rgb kept, alpha cleared: '+JSON.stringify(result[k]));
  assert(result.receiverUniform&&result.volume,'receiver (objectCoverage) and volume programs link');
  console.log('object shadow receivers: geometry branch writes world normals with coverage alpha on the visible opaque object only (blended/first-person excluded), map alpha cleared, receiver and volume programs link.');
 }finally{
  child?.kill();await new Promise(resolve=>server.close(resolve));archive.close?.();
  const resolved=path.resolve(profile),temp=path.resolve(os.tmpdir())+path.sep;
  if(!resolved.startsWith(temp)||!path.basename(resolved).startsWith('mcc-shadow-receivers-'))throw Error('Unexpected test profile path');
  fs.rmSync(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
