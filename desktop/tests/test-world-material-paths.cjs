'use strict';
// World material paths (local-scene.js):
//  1) node: LocalScene.materialCoverage / skyMaterialDrawable / parallaxHeightUnit and
//     MapEffects.particleCoverage / selfIllumBlend decisions;
//  2) real WebGL2 (headless Edge/Chrome, SwiftShader): the live map program links, and
//     its parallax (H3EK parallax_fx calc_parallax_simple_ps / _interpolated_ps),
//     environment sample (environment_mapping_fx per_pixel / dynamic) and foliage vertex
//     lighting (foliage_fx static_per_vertex_vs / static_sh_vs, in the fragment
//     sourceDiffuse coefficient conventions) match JS references of those functions.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),vm=require('node:vm'),{spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'web/local-scene.js'),'utf8').replace(/\r\n/g,'\n');
const context={window:{},console};context.globalThis=context;vm.createContext(context);vm.runInContext(source,context,{filename:'local-scene.js'});
const {HaloLocalScene:LocalScene,HaloMapEffects:MapEffects}=context.window;

// --- 1) coverage and allocation decisions -------------------------------------------
const material=(group,options,extra={})=>({name:'t',alphaMode:'opaque',...extra,nativeParameters:{schema:'mcc-material-parameters/v1',sourceTag:'t',sourceGroup:group,diffuseCoefficient:1,arguments:extra.arguments||[],booleans:extra.booleans||[],animations:[],categories:Object.entries(options).map(([name,value])=>({name,value}))}});
// Results come from the vm realm; copy them before deep comparison.
const local=value=>JSON.parse(JSON.stringify(value));
const issues=(m,sky=false)=>local(LocalScene.materialCoverage(m,{sky})).map(i=>i.category+'='+i.value);
// foliage_material_fx == diffuse_only_fx: material_model=foliage has a path.
assert.deepEqual(issues(material('rmsh',{albedo:'two_detail',material_model:'foliage',blend_mode:'alpha_blend'})),[]);
// static_per_vertex_color reads no material model, bump, specular mask or environment.
const skyPhong=material('rmsh',{albedo:'default',bump_mapping:'detail_unorm',material_model:'car_paint',specular_mask:'specular_mask_from_color_texture',environment_mapping:'custom_map',blend_mode:'opaque'});
assert.deepEqual(issues(skyPhong,true),[]);
assert.deepEqual(issues(skyPhong,false).sort(),['bump_mapping=detail_unorm','environment_mapping=custom_map','material_model=car_paint','specular_mask=specular_mask_from_color_texture']);
assert.equal(LocalScene.skyMaterialDrawable(skyPhong),true);
assert.equal(LocalScene.skyMaterialDrawable(material('rmsh',{albedo:'three_detail_blend'})),false);
// per_pixel environment and world parallax.
assert.deepEqual(issues(material('rmsh',{environment_mapping:'per_pixel'})),[]);
assert.deepEqual(issues(material('rmsh',{parallax:'interpolated'})),['parallax=interpolated'],'height map required');
assert.deepEqual(issues(material('rmsh',{parallax:'simple'},{heightMap:{url:'h.png'}})),[]);
// An opaque sky's albedo pass runs calc_parallax_ps (world path); a transparent sky does not.
assert.deepEqual(issues(material('rmsh',{parallax:'simple',albedo:'default'},{heightMap:{url:'h.png'},alphaMode:'opaque'}),true),[]);
assert.deepEqual(issues(material('rmsh',{parallax:'simple',albedo:'default'},{alphaMode:'opaque'}),true),['parallax=simple'],'opaque sky needs its height map');
assert.deepEqual(issues(material('rmsh',{parallax:'simple',albedo:'default'},{alphaMode:'blend'}),true),[]);
// three_detail_blend: detail_map3 on noiseA, free on the sky or without a claiming model/mask.
const three=(model,extra)=>issues(material('rmsh',{albedo:'three_detail_blend',material_model:model,specular_mask:'no_specular_mask'},{detail2Map:{url:'d2'},detail3Map:{url:'d3'},...extra}));
assert.deepEqual(three('diffuse_only'),[]);assert.deepEqual(three('cook_torrance'),['albedo=three_detail_blend']);assert.deepEqual(three('diffuse_only',{detail3Map:undefined}),['albedo=three_detail_blend']);
assert.deepEqual(issues(material('rmsh',{albedo:'three_detail_blend',material_model:'cook_torrance'},{detail2Map:{url:'d2'},detail3Map:{url:'d3'}}),true),[]);
// Halogram overlays/warp: surface only (the sky entry point calls neither), maps required.
const holo=(overlay,maps,extra={})=>issues(material('rmhg',{overlay,self_illumination:extra.illum||'simple'},maps),extra.sky);
assert.deepEqual(holo('multiply',{overlayMap:{url:'o'}}),[]);assert.deepEqual(holo('additive_detail',{overlayMap:{url:'o'}}),['overlay=additive_detail']);
assert.deepEqual(holo('multiply_and_additive_detail',{overlayMap:{url:'o'},overlayDetailMap:{url:'d'},overlayMultiplyMap:{url:'m'}}),[]);
assert.deepEqual(holo('multiply_and_additive_detail',{overlayMap:{url:'o'},overlayDetailMap:{url:'d'},overlayMultiplyMap:{url:'m'}},{illum:'plasma'}),['overlay=multiply_and_additive_detail'],'noiseA shared with plasma');
assert.deepEqual(holo('additive',{},{sky:true}),[]);
assert.deepEqual(issues(material('rmhg',{warp:'from_texture'})),['warp=from_texture']);assert.deepEqual(issues(material('rmhg',{warp:'from_texture'},{warpMap:{url:'w'}})),[]);
// Terrain per_pixel needs the exported terrain cube.
assert.deepEqual(issues(material('rmtr',{environment_map:'per_pixel'},{terrain:{maps:[],unsupportedMaps:[]}})),['environment_map=per_pixel']);
assert.deepEqual(issues(material('rmtr',{environment_map:'per_pixel'},{terrain:{maps:[],environmentCube:{resource:{file:'query-terrain-cube-1.bin'}}}})),[]);
// Groups: foliage has a path (partial tree animation), water/custom do not yet.
const leaf=material('rmfl',{albedo:'default',alpha_test:'simple',material_model:'default'},{arguments:[{name:'animation_amplitude_horizontal',value:[.015,.015,.015,.015]}]});
assert.deepEqual(local(LocalScene.materialCoverage(leaf)).map(i=>[i.category,!!i.partial]),[['vertex_animation',true]]);
assert.deepEqual(issues(material('rmw ',{waveshape:'default'})),['group=rmw ']);
assert.deepEqual(local(LocalScene.materialCoverage({name:'grass (decorator)',decoratorSet:0})),[]);
assert.deepEqual(issues({name:'x',alphaMode:'opaque'}),['material=null']);
// Halogram soft fade: sky Fresnel only; soft Z is partial on the sky.
const soft=(z,sky)=>local(LocalScene.materialCoverage(material('rmhg',{soft_fade:'on'},{booleans:[{name:'use_soft_fresnel',value:true},{name:'use_soft_z',value:z}]}),{sky}));
assert.deepEqual(soft(false,true),[]);assert.equal(soft(true,true)[0].partial,true);assert.equal(soft(false,false)[0].partial,false);
// Height-map unit: a 2D unit the material's own permutation leaves unused.
const unit=(options,extra={})=>LocalScene.parallaxHeightUnit({alphaMode:'opaque',...extra},new Map(Object.entries(options)));
assert.equal(unit({self_illumination:'off',bump_mapping:'detail'}),15);
assert.equal(unit({self_illumination:'illum_detail',bump_mapping:'standard'}),14);
assert.equal(unit({self_illumination:'illum_detail',bump_mapping:'detail'}),7);
assert.equal(unit({self_illumination:'illum_detail',bump_mapping:'detail'},{alphaMode:'clip'}),-1);
assert.equal(unit({self_illumination:'off',bump_mapping:'detail',material_model:'cook_torrance',albedo:'two_detail'},{alphaMode:'clip'}),2);
// Map-effect particle options and the particle_render exposure rule.
assert.deepEqual(local(MapEffects.particleCoverage({template:'shaders\\particle_templates\\_0_9_0_0_0_0_0_0_0'})),[]);
assert.deepEqual(local(MapEffects.particleCoverage({template:'shaders\\particle_templates\\_1_3_0_0_1_1_1_1_0'})).map(i=>i.category),['particle albedo','particle render_targets','particle depth_fade','particle black_point','particle fog']);
assert.deepEqual([1,3,5,9].map(b=>MapEffects.selfIllumBlend(b)),[true,false,false,true]);
assert.deepEqual([...MapEffects.BLENDS],[1,3,5,9]);
console.log('World material decisions: coverage, sky entry point, parallax units and particle options pass.');

// --- 2) GPU -----------------------------------------------------------------------
let surface;LocalScene.submitSurface((vs,fs)=>{surface={vs,fs};return null;});assert(surface,'map surface sources');
const fn=(text,signature)=>{const i=text.indexOf(signature);assert(i>=0,signature);let depth=0,j=text.indexOf('{',i);for(;j<text.length;j++){if(text[j]==='{')depth++;else if(text[j]==='}'&&--depth===0)break;}return text.slice(i,j+1);};
const parallaxSource=fn(surface.fs,'float parallaxHeight(')+'\n'+fn(surface.fs,'vec2 nativeParallax(');
const environmentSource=fn(surface.fs,'vec3 nativeEnvironmentSample(');
const foliageSource=fn(surface.vs,'vec3 foliageVertexLight(');
const overlaySource=fn(surface.fs,'vec3 nativeOverlay(');
// overlays_fx: overlay (unit 14), detail (unit 7), multiply (unit 11); gamma 2.2 decode; tint = overlay_tint * overlay_intensity.
const overlayTexels=[[200,120,40],[90,180,250],[30,60,220]],decode=c=>c.map(v=>(v/255)**2.2),[ov,od,om]=overlayTexels.map(decode);
const overlayCases=[1,2,3,4].map(mode=>{const color=[.4,.25,.1],tint=[.8,1.2,.5];let c=color.slice();if(mode===1)c=c.map((v,i)=>v+tint[i]*ov[i]);else if(mode===3)c=c.map((v,i)=>v*ov[i]*tint[i]);else{if(mode===4)c=c.map((v,i)=>v*om[i]);c=c.map((v,i)=>v+ov[i]*od[i]*4.59479*tint[i]);}return {mode,color,tint,want:c};});
// Height texture 4x4 (green channel), nearest sampling, wrap: h(u,v)=texel g/255.
const heights=[12,200,90,255,0,64,128,192,30,60,90,120,250,10,170,40];
const heightAt=(u,v)=>{const x=((Math.floor(u*4)%4)+4)%4,y=((Math.floor(v*4)%4)+4)%4;return heights[y*4+x]/255;};
function parallaxReference(mode,uv,xform,scale,T,B,N,P,eye){
  const d=[eye[0]-P[0],eye[1]-P[1],eye[2]-P[2]],l=Math.hypot(...d),v=d.map(x=>x/l),dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],view=[dot(T,v),dot(B,v),dot(N,v)];
  const t=[uv[0]*xform[0]+xform[2],uv[1]*xform[1]+xform[3]],height=q=>(heightAt(q[0],q[1])-.5)*scale;
  const h1=height(t),step=[h1*view[0],h1*view[1]];let r=[t[0]+step[0],t[1]+step[1]];
  if(mode===2){const current=h1*view[2],h2=height(r),diff=h2-current;if(Math.sign(diff)!==Math.sign(h1-current)){const pct=h1/(current-h2+h1);r=[t[0]+pct*step[0],t[1]+pct*step[1]];}else r=[r[0]+diff*view[0],r[1]+diff*view[1]];}
  return [(r[0]-xform[2])/xform[0],(r[1]-xform[3])/xform[1]];
}
const parallaxCases=[];
for(const mode of [1,2])for(const [uv,eye,scale] of [[[.3,.6],[2,1,3],.1],[[.61,.12],[-1,4,1],.25],[[.9,.9],[0,0,5],.05],[[.125,.375],[3,-2,.5],.4]]){
  const xform=[2,3,.1,.05],T=[1,0,0],B=[0,1,0],N=[0,0,1],P=[0,0,0];parallaxCases.push({mode,uv,eye,scale,xform,want:parallaxReference(mode,uv,xform,scale,T,B,N,P,eye)});
}
const faces=[[1,0,0,.5],[0,1,0,.25],[0,0,1,1],[1,1,0,.75],[0,1,1,.5],[1,0,1,1]],faces1=faces.map(c=>[c[2],c[0],c[1],c[3]]);
const faceOf=d=>{const a=d.map(Math.abs);if(a[0]>=a[1]&&a[0]>=a[2])return d[0]>0?0:1;if(a[1]>=a[2])return d[1]>0?2:3;return d[2]>0?4:5;};
const environmentCases=[[.9,.1,.2],[-.8,.3,.1],[.1,.95,.2],[.2,-.9,-.1],[.1,.2,.97],[-.1,.1,-.99]].flatMap(d=>[true,false].map(perPixel=>{const a=faces[faceOf(d)],b=faces1[faceOf(d)],blend=[.25,.5,.75];return {d,perPixel,blend,want:perPixel?[0,1,2].map(i=>a[i]*a[3]):[0,1,2].map(i=>(a[i]*a[3]*blend[i]+b[i]*b[3]*(1-blend[i]))*256)};}));
// Foliage: ravi_order_2_with_dominant_light (vertex SH, sourceDiffuse conventions) and ravi_order_3 (probe).
const sh={c0:[.5,.4,.3],c1:[.1,-.05,.02],c2:[-.08,.06,.03],c3:[.04,.02,-.07],intensity:[.6,.5,.4]};
const probe=Array.from({length:10},(_,i)=>[.1*((i*7)%5)-.15,.07*((i*3)%4)-.1,.05*((i*5)%6)-.12,.03*i-.1]);probe[0]=[.9,.8,.7,0];
function foliageReference(n,useProbe){
  const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
  if(useProbe){const a=[n[0]*n[1],n[1]*n[2],n[2]*n[0]],b=[n[0]*n[0],n[1]*n[1],n[2]*n[2],1/3];return [0,1,2].map(c=>Math.max(0,(.886227*probe[0][c]-1.023328*dot(n,probe[1+c])-.858086*dot(a,probe[4+c])-.429043*dot(b,probe[7+c]))/Math.PI));}
  const luma=[.212656,.715158,.0721856];let dir=[-dot(sh.c3,luma),-dot(sh.c1,luma),dot(sh.c2,luma)];const len=Math.hypot(...dir);dir=len>1e-8?dir.map(x=>x/len):[0,0,0];
  const nd=dot(n,dir);return [0,1,2].map(c=>{const linear=sh.c3[c]*n[0]+sh.c1[c]*n[1]-sh.c2[c]*n[2]+.4886025*nd*sh.intensity[c],c0=sh.c0[c]-.2820948*sh.intensity[c];return Math.max(0,(.886227*c0-1.023328*linear)/Math.PI+Math.max(nd,0)*sh.intensity[c]*.281);});
}
const foliageCases=[[0,0,1],[.6,0,.8],[-.48,.6,.64],[0,-1,0]].flatMap(n=>[false,true].map(useProbe=>({n,useProbe,want:foliageReference(n,useProbe)})));
const vertexQuad='#version 300 es\nvoid main(){vec2 q=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(q*2.-1.,0.,1.);}';
const page=`<!doctype html><canvas id="c" width="1" height="1"></canvas><script>
try{
 const gl=document.getElementById('c').getContext('webgl2',{antialias:false,preserveDrawingBuffer:true});if(!gl)throw Error('WebGL2 unavailable');
 if(!gl.getExtension('EXT_color_buffer_float'))throw Error('EXT_color_buffer_float unavailable');
 function compile(type,text){const s=gl.createShader(type);gl.shaderSource(s,text);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;}
 function link(vs,fs){const p=gl.createProgram();gl.attachShader(p,compile(gl.VERTEX_SHADER,vs));gl.attachShader(p,compile(gl.FRAGMENT_SHADER,fs));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));return p;}
 link(${JSON.stringify(surface.vs)},${JSON.stringify(surface.fs)});
 const target=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,target);gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,1,1);const fb=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,target,0);
 const read=()=>{gl.drawArrays(gl.TRIANGLES,0,3);const px=new Float32Array(4);gl.readPixels(0,0,1,1,gl.RGBA,gl.FLOAT,px);return [...px];},results=[];
 const close=(a,b,tolerance)=>a.every((v,i)=>Math.abs(v-b[i])<=tolerance*(1+Math.abs(b[i])));
 // Parallax: height map on unit 15 (emissiveDetailMap), nearest, repeat.
 const height=gl.createTexture();gl.activeTexture(gl.TEXTURE15);gl.bindTexture(gl.TEXTURE_2D,height);
 gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,4,4,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(${JSON.stringify(heights)}.flatMap(g=>[0,g,0,255])));
 for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.NEAREST);
 const parallax=link(${JSON.stringify(vertexQuad)},'#version 300 es\\nprecision highp float;precision highp int;uniform sampler2D emissiveDetailMap,normalDetailMap,opacityMap,emissiveMap;uniform int parallaxMode,parallaxHeightUnit;uniform vec4 heightTransform;uniform float heightScale;uniform vec3 eyePosition,P,T,B,N;uniform vec2 uv;out vec4 outColor;\\n'+${JSON.stringify(parallaxSource)}+'\\nvoid main(){outColor=vec4(nativeParallax(uv),0.,1.);}');
 gl.useProgram(parallax);gl.uniform1i(gl.getUniformLocation(parallax,'emissiveDetailMap'),15);gl.uniform1i(gl.getUniformLocation(parallax,'parallaxHeightUnit'),15);
 for(const c of ${JSON.stringify(parallaxCases)}){gl.uniform1i(gl.getUniformLocation(parallax,'parallaxMode'),c.mode);gl.uniform4fv(gl.getUniformLocation(parallax,'heightTransform'),c.xform);gl.uniform1f(gl.getUniformLocation(parallax,'heightScale'),c.scale);gl.uniform3fv(gl.getUniformLocation(parallax,'eyePosition'),c.eye);gl.uniform3fv(gl.getUniformLocation(parallax,'P'),[0,0,0]);gl.uniform3fv(gl.getUniformLocation(parallax,'T'),[1,0,0]);gl.uniform3fv(gl.getUniformLocation(parallax,'B'),[0,1,0]);gl.uniform3fv(gl.getUniformLocation(parallax,'N'),[0,0,1]);gl.uniform2fv(gl.getUniformLocation(parallax,'uv'),c.uv);
  const px=read();results.push({test:'parallax',mode:c.mode,actual:px.slice(0,2),want:c.want,passed:gl.getError()===0&&close(px.slice(0,2),c.want,1e-4)});}
 // Environment: per_pixel (unit 9 cube, rgb*a) and dynamic (two cubes, blended, *256).
 const cube=(faces,unit)=>{const t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_CUBE_MAP,t);faces.forEach((c,f)=>gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X+f,0,gl.RGBA32F,1,1,0,gl.RGBA,gl.FLOAT,new Float32Array(c)));for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_CUBE_MAP,p,gl.NEAREST);return t;};
 cube(${JSON.stringify(faces)},9);cube(${JSON.stringify(faces1)},10);
 const environment=link(${JSON.stringify(vertexQuad)},'#version 300 es\\nprecision highp float;uniform samplerCube environment0,environment1;uniform bool environmentPerPixel;uniform vec3 environmentBlend;uniform vec3 d;out vec4 outColor;\\n'+${JSON.stringify(environmentSource)}+'\\nvoid main(){outColor=vec4(nativeEnvironmentSample(d,0.),1.);}');
 gl.useProgram(environment);gl.uniform1i(gl.getUniformLocation(environment,'environment0'),9);gl.uniform1i(gl.getUniformLocation(environment,'environment1'),10);
 for(const c of ${JSON.stringify(environmentCases)}){gl.uniform1i(gl.getUniformLocation(environment,'environmentPerPixel'),c.perPixel?1:0);gl.uniform3fv(gl.getUniformLocation(environment,'environmentBlend'),c.blend);gl.uniform3fv(gl.getUniformLocation(environment,'d'),c.d);
  const px=read();results.push({test:'environment',perPixel:c.perPixel,actual:px.slice(0,3),want:c.want,passed:gl.getError()===0&&close(px.slice(0,3),c.want,1e-5)});}
 // Foliage vertex lighting.
 const foliage=link(${JSON.stringify(vertexQuad)},'#version 300 es\\nprecision highp float;uniform bool singleProbeEnabled;uniform vec4 singleProbeLighting[10];uniform vec3 n,c0,c1,c2,c3,intensity;out vec4 outColor;\\n'+${JSON.stringify(foliageSource)}+'\\nvoid main(){outColor=vec4(foliageVertexLight(n,c0,c1,c2,c3,intensity),1.);}');
 gl.useProgram(foliage);const sh=${JSON.stringify(sh)};for(const k of ['c0','c1','c2','c3','intensity'])gl.uniform3fv(gl.getUniformLocation(foliage,k),sh[k]);gl.uniform4fv(gl.getUniformLocation(foliage,'singleProbeLighting[0]'),new Float32Array(${JSON.stringify(probe.flat())}));
 for(const c of ${JSON.stringify(foliageCases)}){gl.uniform1i(gl.getUniformLocation(foliage,'singleProbeEnabled'),c.useProbe?1:0);gl.uniform3fv(gl.getUniformLocation(foliage,'n'),c.n);
  const px=read();results.push({test:'foliage',probe:c.useProbe,actual:px.slice(0,3),want:c.want,passed:gl.getError()===0&&close(px.slice(0,3),c.want,1e-5)});}
 // Halogram overlays.
 const texel=(unit,c)=>{const t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([...c,255]));for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.NEAREST);};
 const texels=${JSON.stringify(overlayTexels)};texel(14,texels[0]);texel(7,texels[1]);texel(11,texels[2]);
 const overlay=link(${JSON.stringify(vertexQuad)},'#version 300 es\\nprecision highp float;precision highp int;uniform sampler2D normalDetailMap,opacityMap,noiseAMap;uniform int overlayMode;uniform vec4 overlayTransform,overlayDetailTransform,overlayMultiplyTransform;uniform vec3 overlayTint,overlayGammas,color;vec2 UV;out vec4 outColor;\\n'+${JSON.stringify(overlaySource)}+'\\nvoid main(){UV=vec2(.5);outColor=vec4(nativeOverlay(color),1.);}');
 gl.useProgram(overlay);for(const [name,unit] of [['normalDetailMap',14],['opacityMap',7],['noiseAMap',11]])gl.uniform1i(gl.getUniformLocation(overlay,name),unit);for(const name of ['overlayTransform','overlayDetailTransform','overlayMultiplyTransform'])gl.uniform4fv(gl.getUniformLocation(overlay,name),[1,1,0,0]);gl.uniform3fv(gl.getUniformLocation(overlay,'overlayGammas'),[2.2,2.2,2.2]);
 for(const c of ${JSON.stringify(overlayCases)}){gl.uniform1i(gl.getUniformLocation(overlay,'overlayMode'),c.mode);gl.uniform3fv(gl.getUniformLocation(overlay,'overlayTint'),c.tint);gl.uniform3fv(gl.getUniformLocation(overlay,'color'),c.color);
  const px=read();results.push({test:'overlay',mode:c.mode,actual:px.slice(0,3),want:c.want,passed:gl.getError()===0&&close(px.slice(0,3),c.want,1e-5)});}
 document.body.textContent='WORLD_MATERIAL_PATHS:'+JSON.stringify({passed:results.every(r=>r.passed),results});
}catch(error){document.body.textContent='WORLD_MATERIAL_PATHS:'+JSON.stringify({passed:false,error:String(error)});}
</script>`;
(async()=>{
 const browser=process.env.C_FIDELITY_BROWSER||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
 if(!browser)throw Error('Chromium/Edge required for real WebGL regression; set C_FIDELITY_BROWSER');
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'mcc-world-paths-')),server=http.createServer((_,response)=>{response.writeHead(200,{'Content-Type':'text/html'});response.end(page);});
 let child;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const output=await new Promise((resolve,reject)=>{
   child=spawn(browser,['--headless=new','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking','--enable-unsafe-swiftshader','--use-angle=swiftshader','--user-data-dir='+profile,'--dump-dom','http://127.0.0.1:'+server.address().port],{windowsHide:true,stdio:['ignore','pipe','pipe']});
   let stdout='',stderr='';child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>{if(stderr.length<6000)stderr+=data;});
   const timeout=setTimeout(()=>{child.kill();reject(Error('GPU regression exceeded 60 seconds'));},60000);
   child.once('error',error=>{clearTimeout(timeout);reject(error);});child.once('exit',code=>{clearTimeout(timeout);if(code!==0)reject(Error('Browser exit '+code+': '+stderr));else resolve(stdout);});
  });
  const match=output.match(/WORLD_MATERIAL_PATHS:(\{[^<]+\})/);assert(match,'GPU result missing');const result=JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&'));
  assert.equal(result.passed,true,JSON.stringify(result).slice(0,4000));
  console.log('World material shaders: map program links; '+result.results.length+' GPU samples match H3EK parallax, environment, foliage vertex-lighting and overlay references.');
 }finally{
  child?.kill();await new Promise(resolve=>server.close(resolve));
  const resolved=path.resolve(profile),temp=path.resolve(os.tmpdir())+path.sep;
  if(!resolved.startsWith(temp)||!path.basename(resolved).startsWith('mcc-world-paths-'))throw Error('Unexpected test profile path');
  fs.rmSync(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
