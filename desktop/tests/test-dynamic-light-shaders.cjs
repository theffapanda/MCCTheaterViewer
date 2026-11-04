'use strict';
// GPU simple dynamic lights in real WebGL2 (headless Chromium/Edge, SwiftShader):
// 1) the live map-pass program (local-scene.js) compiles and links;
// 2) the live object chunks (native-object-lighting.js declarations + shade) compile;
// 3) both GLSL loops reproduce H3EK simple_lights_fx for a packed light block from
//    slice/native-dynamic-lights.js (diffuse and specular, sphere and cone).
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),vm=require('node:vm'),{spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const sceneSource=fs.readFileSync(path.join(root,'web/local-scene.js'),'utf8').replace(/\r\n/g,'\n');
const context={window:{},console};context.globalThis=context;vm.createContext(context);vm.runInContext(sceneSource,context,{filename:'local-scene.js'});
let surface;context.window.HaloLocalScene.submitSurface((vs,fs)=>{surface={vs,fs};return null;});assert(surface,'map surface sources');
const objectSource=fs.readFileSync(path.join(root,'web/slice/native-object-lighting.js'),'utf8').replace(/\r\n/g,'\n');
const chunk=(start,end)=>{const i=objectSource.indexOf(start),j=objectSource.indexOf(end,i);assert(i>=0&&j>i,start);return objectSource.slice(i+start.length,j);};
const declarations=chunk('const declarations=`','`;\nconst shade='),shade=chunk('const shade=`','`;\n// The draw replay'),prtVertex=chunk('const prtVertex=`','`;\nconst declarations=');
const plasmaBands=declarations.match(/vec3 objectPlasmaBands[\s\S]*?\n}/)[0];
const helpers=surface.fs.split('// BEGIN NATIVE COOK AREA')[1].split('// END NATIVE COOK AREA')[0]+surface.fs.split('// BEGIN NATIVE COOK ANALYTIC')[1].split('// END NATIVE COOK ANALYTIC')[0];
// Three.js MeshStandardMaterial fragment state that the shade chunk reads.
const objectFragment=`#version 300 es
precision highp float;precision highp int;
#define varying in
uniform mat4 viewMatrix;in vec3 vViewPosition;out vec4 outColor;
vec3 inverseTransformDirection(in vec3 dir,in mat4 matrix){return normalize((vec4(dir,0.)*matrix).xyz);}
${declarations}${helpers}
void main(){vec3 normal=normalize(vViewPosition);vec3 objectVertexNormal=normal;vec4 diffuseColor=vec4(1.);vec3 totalEmissiveRadiance=vec3(0.),outgoingLight=vec3(0.);
${shade}
outColor=vec4(outgoingLight,1.);}`;
// The live static_prt vertex chunk (prtVertex) feeds the fragment's prt_ravi_diff varyings.
const objectVertex=`#version 300 es
#define attribute in
#define varying out
in vec3 position;uniform mat4 viewMatrix;out vec3 vViewPosition;out vec2 objectUv;out vec3 objectTangent,objectBinormal,objectExtinction,objectInscatter,objectWorldPosition;
${prtVertex}
void main(){vViewPosition=position;objectUv=vec2(0.);objectTangent=vec3(1.,0.,0.);objectBinormal=vec3(0.,1.,0.);objectExtinction=vec3(1.);objectInscatter=vec3(0.);objectWorldPosition=position;objectPrtTerms(mat3(1.),vec3(0.,0.,1.));gl_Position=vec4(position,1.);}`;
const extract=(text,name,next)=>{const i=text.indexOf('void '+name+'('),j=text.indexOf(next,i);assert(i>=0&&j>i,name);return text.slice(i,j);};
const loops=[{name:'map',uniform:'simpleLights',count:'simpleLightCount',source:extract(surface.fs,'nativeSimpleLightTerms','\n// Authored static_sh')},
 {name:'object',uniform:'objectSimpleLights',count:'objectSimpleLightCount',source:declarations.slice(declarations.indexOf('void objectSimpleLightTerms('))}];
assert(loops[1].source.startsWith('void objectSimpleLightTerms('),'object simple light loop');
// Reference: H3EK calculate_simple_light / calc_simple_lights_analytical in JS.
const url=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
(async()=>{
 const L=await import(url(fs.readFileSync(path.join(root,'web/slice/native-dynamic-lights.js'),'utf8').replace("import './native-particle-functions.js';",'').replace(/from '(\.\/[^']+)'/g,(_,p)=>'from '+JSON.stringify(url(fs.readFileSync(path.join(root,'web/slice',p),'utf8'))))));
 const block=new Float32Array(40);
 L.simpleLightBlock(block,0,{position:[0,0,1],forward:[0,0,-1],color:[.3,.2,.1],diffusion:.5,maximumDistance:4,fieldOfView:Math.PI/2,smoothness:1,spherical:1});
 L.simpleLightBlock(block,20,{position:[1,0,1],forward:[0,0,-1],color:[.1,.2,.3],diffusion:1,maximumDistance:6,fieldOfView:Math.PI/2,smoothness:2,spherical:0});
 function reference(p,n,r,power){let d=[0,0,0],s=[0,0,0];
  for(let o=0;o<40;o+=20){const l=[block[o]-p[0],block[o+1]-p[1],block[o+2]-p[2]],d2=l[0]**2+l[1]**2+l[2]**2;if(d2>=block[o+16])continue;const k=1/Math.sqrt(d2),u=l.map(v=>v*k);
   let fx=Math.max(1e-4,(1/(block[o+3]+d2))*block[o+12]+block[o+14]),fy=Math.max(1e-4,(u[0]*block[o+4]+u[1]*block[o+5]+u[2]*block[o+6])*block[o+13]+block[o+15]);fy=fy**block[o+11]+block[o+7];
   const sat=v=>Math.min(1,Math.max(0,v)),rad=[0,1,2].map(i=>block[o+8+i]*sat(fx)*sat(fy)),nl=Math.max(.05,n[0]*u[0]+n[1]*u[1]+n[2]*u[2]),lr=Math.max(0,u[0]*r[0]+u[1]*r[1]+u[2]*r[2]);
   for(let i=0;i<3;i++){d[i]+=rad[i]*nl;s[i]+=rad[i]*(power===0?1:lr**power);}}
  return {d,s:s.map(v=>v*power)};}
 const cases=[{p:[0,0,0],n:[0,0,1],r:[0,0,1],power:1},{p:[.6,.2,0],n:[0,.6,.8],r:[.2,0,.98],power:8},{p:[1,0,0],n:[0,0,1],r:[0,0,1],power:0}].map(c=>({...c,expected:reference(c.p,c.n,c.r,c.power)}));
 const plasmaColors=[[.2,.4,.8,.3],[.8,.9,1,.7],[.1,.05,.2,.5]],thinness=[16,32,4];
 const plasmaCases=[[.5,.5,1],[.3,.7,.4],[0,1,1],[.1,.2,0]].map(p=>{const d=1-Math.abs(p[0]-p[1]),m=d**thinness[0],s=d**thinness[1],w=d**thinness[2];return {p,want:[0,1,2].map(i=>(plasmaColors[0][i]*plasmaColors[0][3]*(m-s)+plasmaColors[1][i]*plasmaColors[1][3]*s+plasmaColors[2][i]*plasmaColors[2][3]*(w-m))*p[2])};});
 const page=`<!doctype html><canvas id="c" width="1" height="1"></canvas><script>
try{
 const gl=document.getElementById('c').getContext('webgl2',{antialias:false,preserveDrawingBuffer:true});if(!gl)throw Error('WebGL2 unavailable');
 if(!gl.getExtension('EXT_color_buffer_float'))throw Error('EXT_color_buffer_float unavailable');
 function compile(type,text){const s=gl.createShader(type);gl.shaderSource(s,text);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;}
 function link(vs,fs){const p=gl.createProgram();gl.attachShader(p,compile(gl.VERTEX_SHADER,vs));gl.attachShader(p,compile(gl.FRAGMENT_SHADER,fs));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));return p;}
 link(${JSON.stringify(surface.vs)},${JSON.stringify(surface.fs)});
 link(${JSON.stringify(objectVertex)},${JSON.stringify(objectFragment)});
 link(${JSON.stringify(objectVertex)},${JSON.stringify(objectFragment.replace('#version 300 es','#version 300 es\n#define OBJECT_PLASMA'))});
 const target=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,target);gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,1,1);const fb=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,target,0);
 const results=[];
 for(const loop of ${JSON.stringify(loops)}){
  const fs='#version 300 es\\nprecision highp float;precision highp int;uniform vec4 '+loop.uniform+'[40];uniform int '+loop.count+';uniform vec3 p,n,r;uniform float power;uniform int part;out vec4 outColor;\\n'+loop.source.replace(/uniform vec4 objectSimpleLights\\[40\\];[^\\n]*\\n/,'')+'\\nvoid main(){vec3 d,s;'+(loop.name==='map'?'nativeSimpleLightTerms':'objectSimpleLightTerms')+'(p,n,r,power,d,s);outColor=vec4(part==0?d:s,1.);}';
  const prog=link('#version 300 es\\nvoid main(){vec2 q=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(q*2.-1.,0.,1.);}',fs);gl.useProgram(prog);
  gl.uniform4fv(gl.getUniformLocation(prog,loop.uniform+'[0]'),new Float32Array(${JSON.stringify([...block])}));gl.uniform1i(gl.getUniformLocation(prog,loop.count),2);
  for(const c of ${JSON.stringify(cases)})for(const part of [0,1]){gl.uniform3fv(gl.getUniformLocation(prog,'p'),c.p);gl.uniform3fv(gl.getUniformLocation(prog,'n'),c.n);gl.uniform3fv(gl.getUniformLocation(prog,'r'),c.r);gl.uniform1f(gl.getUniformLocation(prog,'power'),c.power);gl.uniform1i(gl.getUniformLocation(prog,'part'),part);
   gl.drawArrays(gl.TRIANGLES,0,3);const px=new Float32Array(4);gl.readPixels(0,0,1,1,gl.RGBA,gl.FLOAT,px);const want=part==0?c.expected.d:c.expected.s;
   results.push({loop:loop.name,part,actual:[...px].slice(0,3),want,passed:gl.getError()===0&&want.every((v,i)=>Math.abs(v-px[i])<=1e-4+1e-3*Math.abs(v))});}
 }
 const plasmaProgram=link('#version 300 es\\nvoid main(){vec2 q=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(q*2.-1.,0.,1.);}',${JSON.stringify('#version 300 es\nprecision highp float;uniform vec4 objectIllumChannels[3];uniform vec3 objectPlasmaThinness,p;out vec4 outColor;\n'+plasmaBands+'\nvoid main(){outColor=vec4(objectPlasmaBands(p.x,p.y,p.z),1.);}')});gl.useProgram(plasmaProgram);
 gl.uniform4fv(gl.getUniformLocation(plasmaProgram,'objectIllumChannels[0]'),${JSON.stringify(plasmaColors.flat())});gl.uniform3fv(gl.getUniformLocation(plasmaProgram,'objectPlasmaThinness'),${JSON.stringify(thinness)});
 for(const c of ${JSON.stringify(plasmaCases)}){gl.uniform3fv(gl.getUniformLocation(plasmaProgram,'p'),c.p);gl.drawArrays(gl.TRIANGLES,0,3);const px=new Float32Array(4);gl.readPixels(0,0,1,1,gl.RGBA,gl.FLOAT,px);results.push({loop:'plasma',actual:[...px].slice(0,3),want:c.want,passed:gl.getError()===0&&c.want.every((v,i)=>Math.abs(v-px[i])<1e-5)});}
 document.body.textContent='DYNAMIC_LIGHT_SHADERS:'+JSON.stringify({passed:results.every(r=>r.passed),results});
}catch(error){document.body.textContent='DYNAMIC_LIGHT_SHADERS:'+JSON.stringify({passed:false,error:String(error)});}
</script>`;
 const browser=process.env.C_FIDELITY_BROWSER||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
 if(!browser)throw Error('Chromium/Edge required for real WebGL regression; set C_FIDELITY_BROWSER');
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'mcc-dl-shader-')),server=http.createServer((_,response)=>{response.writeHead(200,{'Content-Type':'text/html'});response.end(page);});
 let child;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address='http://127.0.0.1:'+server.address().port;
  const output=await new Promise((resolve,reject)=>{
   child=spawn(browser,['--headless=new','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking','--enable-unsafe-swiftshader','--use-angle=swiftshader','--user-data-dir='+profile,'--dump-dom',address],{windowsHide:true,stdio:['ignore','pipe','pipe']});
   let stdout='',stderr='';child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>{if(stderr.length<6000)stderr+=data;});
   const timeout=setTimeout(()=>{child.kill();reject(Error('GPU regression exceeded 60 seconds'));},60000);
   child.once('error',error=>{clearTimeout(timeout);reject(error);});child.once('exit',code=>{clearTimeout(timeout);if(code!==0)reject(Error('Browser exit '+code+': '+stderr));else resolve(stdout);});
  });
  const match=output.match(/DYNAMIC_LIGHT_SHADERS:(\{[^<]+\})/);assert(match,'GPU result missing');const result=JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&'));
  assert.equal(result.passed,true,JSON.stringify(result).slice(0,4000));
  console.log('Lighting shaders: map, object and plasma programs link; '+result.results.length+' GPU samples match H3EK dynamic-light and plasma equations.');
 }finally{
  child?.kill();await new Promise(resolve=>server.close(resolve));
  const resolved=path.resolve(profile),temp=path.resolve(os.tmpdir())+path.sep;
  if(!resolved.startsWith(temp)||!path.basename(resolved).startsWith('mcc-dl-shader-'))throw Error('Unexpected test profile path');
  fs.rmSync(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
