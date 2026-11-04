'use strict';
// Workstream C, native alpha test on objects and shadow casters (headless Chromium/Edge,
// SwiftShader). H3EK tags/shaders/alpha_test_fx.hlsl_include calc_alpha_test_on_ps:
// alpha = alpha_test_map.a; shadow_generate always clip(alpha - 0.5); DX11 colour/albedo
// passes clip unless the material model is cook_torrance, two_lobe_phong, default_skin, glass or
// organism (IS_NOT_ATOC_MATERIAL). Checks on real programs:
//  - NativeObjectLighting.bind(): a diffuse_only object discards where alpha_test_map.a < 0.5,
//    a cook_torrance object does not; a missing map rejects the binding with a reason;
//  - Halo3ShadowCasterPass alpha-test program: the caster depth keeps its clear value where the
//    map's alpha is below 0.5 and is written elsewhere.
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
<script src="halo3-caster-vertices.js"></script><script src="halo3-shadow-caster-pass.js"></script>
<script type="module">
const report=v=>{document.body.textContent='ALPHA_TEST:'+JSON.stringify(v);};
try{
 window.HaloPrototype={};
 const T=await import('./slice/three.module.js'),{NativeObjectLighting}=await import('./slice/native-object-lighting.js');
 const canvas=document.getElementById('c'),renderer=new T.WebGLRenderer({canvas,antialias:false,preserveDrawingBuffer:true});renderer.debug.checkShaderErrors=true;
 const errors=[];renderer.debug.onShaderError=(gl,program,vs,fs)=>errors.push(gl.getProgramInfoLog(program)+gl.getShaderInfoLog(vs)+gl.getShaderInfoLog(fs));
 const gl=renderer.getContext(),value=(name,v)=>({name,value:v});
 // 2x1 alpha map: left texel alpha 0, right texel alpha 255 (nearest).
 const map=new T.DataTexture(new Uint8Array([255,255,255,0, 255,255,255,255]),2,1,T.RGBAFormat);map.minFilter=map.magFilter=T.NearestFilter;map.flipY=false;map.needsUpdate=true;
 const binding=(model,withMap=true)=>({sourceTag:'test\\\\alpha-'+model,sourceGroup:'rmsh',renderFlags:0,customFogSettingIndex:0,diffuseCoefficient:1,animations:[],
  textures:withMap?[{name:'alpha_test_map',transform:[1,1,0,0],resource:{file:'alpha.png'}}]:[],
  categories:[['albedo','constant_color'],['bump_mapping','off'],['alpha_test','simple'],['specular_mask','no_specular_mask'],['material_model',model],['environment_mapping','none'],['self_illumination','off'],['blend_mode','opaque']].map(([n,v])=>value(n,v)),
  booleans:[value('order3_area_specular',false),value('no_dynamic_lights',false),value('use_material_texture',false)],arguments:[['albedo_color',[1,1,1,1]],['specular_coefficient',[0,0,0,0]]].map(([n,v])=>value(n,v))});
 const lighting=Object.create(NativeObjectLighting.prototype);
 Object.assign(lighting,{entries:new Map(),rejected:new WeakMap(),pendingBindings:new Map(),resourceErrors:new Map(),resources:{textures:new Map([['alpha.png',map]]),dataTextures:new Map([['alpha.png',map]])},
  queries:{material:(model,index,name)=>binding(name,!name.endsWith('-nomap')),materialIssue:()=>null},lookups:[0,1,2].map(()=>new T.DataTexture(new Uint8Array(4),1,1)),helpers:${JSON.stringify(helpers)},atmosphereChunk:${JSON.stringify(atmosphere)},
  frameAtmosphere:new Float32Array([0,0,0,0,0,0,0,-1,...new Array(20).fill(0)]),disabledAtmosphere:new Float32Array([0,0,0,0,0,0,0,-1,...new Array(20).fill(0)]),fogEye:{value:new T.Vector3()},fogEyeValid:{value:false},simpleLightData:{value:new Float32Array(160)},simpleLightCount:{value:0},prtEnabled:{value:false},renderer});
 const camera=new T.OrthographicCamera(-2,2,2,-2,.1,10);camera.position.set(0,0,5);camera.lookAt(0,0,0);
 const scene=new T.Scene(),bound=[];
 const quad=(y,model)=>{const g=new T.PlaneGeometry(4,1.9);g.translate(0,y,0);const m=new T.MeshStandardMaterial({side:T.DoubleSide});m.userData.nativeMaterial={model:'test',index:0,name:model};const e=lighting.bind(m,m.userData.nativeMaterial);if(!e)throw Error('bind refused '+model);
  e.uniforms.objectProbeEnabled.value=true;e.uniforms.objectSH.value=new Float32Array([.8,.8,.8,0,...new Array(36).fill(0)]);bound.push(e);const mesh=new T.Mesh(g,m);mesh.frustumCulled=false;scene.add(mesh);return e;};
 const clipped=quad(1,'diffuse_only'),kept=quad(-1,'cook_torrance');
 const missing=new T.MeshStandardMaterial();missing.userData.nativeMaterial={model:'test',index:0,name:'diffuse_only-nomap'};const refused=lighting.bind(missing,missing.userData.nativeMaterial);
 renderer.setClearColor(0x000000,1);renderer.render(scene,camera);
 const px=new Uint8Array(8*8*4);gl.readPixels(0,0,8,8,gl.RGBA,gl.UNSIGNED_BYTE,px);const at=(x,y)=>px[(y*8+x)*4];
 const objects={clip:[at(1,6),at(6,6)],keep:[at(1,1),at(6,1)],flags:[clipped.alphaTest,clipped.uniforms.objectAlphaClip.value,kept.uniforms.objectAlphaClip.value],refused:refused===null,reason:lighting.rejected.get(missing)?.reason??null};
 // Caster: rigid quad over the whole 512x512 target, both windings, alpha map on the left half.
 const casters=new Halo3ShadowCasterPass(gl);casters.program(false,true);
 const positions=new Float32Array([-1,-1,.5, 1,-1,.5, 1,1,.5, -1,1,.5]),uvs=new Float32Array([0,0, 1,0, 1,1, 0,1]),indices=new Uint16Array([0,1,2,0,2,3, 0,2,1,0,3,2]);
 const mesh=casters.createMesh({buffers:[positions,uvs],attributes:[{location:0,buffer:0,size:3,type:gl.FLOAT,normalized:false,stride:0,offset:0},{location:1,buffer:1,size:2,type:gl.FLOAT,normalized:false,stride:0,offset:0}],indices,indexType:gl.UNSIGNED_SHORT,topology:gl.TRIANGLES,count:12});
 const depth=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,depth);gl.texStorage2D(gl.TEXTURE_2D,1,gl.DEPTH24_STENCIL8,512,512);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
 const fb=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_STENCIL_ATTACHMENT,gl.TEXTURE_2D,depth,0);gl.drawBuffers([gl.NONE]);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
 const rows=new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]),node=new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0]),compression=new Float32Array([1,1,1,0, 0,0,0,0, 1,1,0,0]);
 const raster={fillMode:3,cullMode:2,frontCCW:false,depthClip:true,depthBias:0,slopeScaledDepthBias:0,depthBiasClamp:Math.fround(3.4028234663852886e38)};
 renderer.resetState();
 casters.draw({target:{framebuffer:fb},viewport:[0,0,512,512],scissor:[0,0,512,512],clearDepth:1,raster,draws:[{mesh,skinned:false,transformEnabled:true,nodeRows:node,viewRows:rows,compression,alphaTest:{texture:renderer.properties.get(map).__webglTexture??null,transform:new Float32Array([1,1,0,0])}}]});
 // Read the depth through a sampling pass into the canvas.
 const vs='#version 300 es\\nin vec2 p;out vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}',fs='#version 300 es\\nprecision highp float;uniform highp sampler2D d;in vec2 uv;out vec4 o;void main(){o=vec4(texture(d,uv).r);}';
 const program=gl.createProgram();for(const [t,s] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){const sh=gl.createShader(t);gl.shaderSource(sh,s);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))errors.push(gl.getShaderInfoLog(sh));gl.attachShader(program,sh);}gl.bindAttribLocation(program,0,'p');gl.linkProgram(program);
 const quadBuffer=gl.createBuffer(),vao=gl.createVertexArray();gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,quadBuffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
 gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,8,8);gl.disable(gl.DEPTH_TEST);gl.disable(gl.STENCIL_TEST);gl.disable(gl.SCISSOR_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);gl.colorMask(true,true,true,true);gl.useProgram(program);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,depth);gl.bindSampler(0,null);gl.uniform1i(gl.getUniformLocation(program,'d'),0);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
 gl.readPixels(0,0,8,8,gl.RGBA,gl.UNSIGNED_BYTE,px);
 report({errors,objects,caster:{left:at(1,4),right:at(6,4)},glError:gl.getError()});
}catch(error){report({errors:[String(error&&error.stack||error)]});}
</script>`;
(async()=>{
 const browser=process.env.C_FIDELITY_BROWSER||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
 if(!browser)throw Error('Chromium/Edge required for real WebGL regression; set C_FIDELITY_BROWSER');
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'mcc-alpha-test-'));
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
  const match=output.match(/ALPHA_TEST:(\{[^<]+\})/);assert(match,'GPU result missing: '+output.slice(-400));const result=JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>'));
  assert.deepEqual(result.errors,[],JSON.stringify(result).slice(0,4000));
  const o=result.objects;
  assert.deepEqual(o.flags,[true,true,false],'diffuse_only clips, cook_torrance is IS_NOT_ATOC_MATERIAL');
  assert(o.clip[0]===0&&o.clip[1]>20,'diffuse_only: alpha < 0.5 discarded, alpha 1 drawn: '+JSON.stringify(o));
  assert(o.keep[0]>20&&o.keep[1]>20,'cook_torrance: no clip in the colour pass (DX11): '+JSON.stringify(o));
  assert(o.refused&&/alpha_test_map unavailable/.test(o.reason),'missing alpha_test_map: binding refused with a reason');
  assert(result.caster.left>=254&&result.caster.right<200,'caster: clipped half keeps clear depth, other half written: '+JSON.stringify(result.caster));
  assert.equal(result.glError,0);
  console.log('object alpha test: diffuse_only clips at 0.5, cook_torrance does not (DX11 ATOC rule), missing map refused; shadow_generate caster clips (depth '+result.caster.left+' clipped vs '+result.caster.right+' drawn).');
 }finally{
  child?.kill();await new Promise(resolve=>server.close(resolve));archive.close?.();
  const resolved=path.resolve(profile),temp=path.resolve(os.tmpdir())+path.sep;
  if(!resolved.startsWith(temp)||!path.basename(resolved).startsWith('mcc-alpha-test-'))throw Error('Unexpected test profile path');
  fs.rmSync(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
