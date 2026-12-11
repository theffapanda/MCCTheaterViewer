// Halo 3 decorator motion, LOD fade, block cull and shader variants (D-9d).
// Sources (retained H3EK shader source + engine CPU, see docs/halo3-decorator-patchy-fog-trace-2026-10-25.md):
//  decorators.hlsl / decorator_{default,no_wind,static,sun,wavy,shaded}.hlsl / wind.fx / decorators.h
//  tag_test 1408E0170 (halo3.dll 18027FB60..18027FE40) render_decorators: per set
//    scale   = throttle "decorator fade dist scale" (perf[0] +0x08, 1408D08E4)
//              * max(W/1280, H/720) (decorator_res_scaled, halo3.dll 1808AC59C = 1)
//              / max(0.001, viewport ratio * camera.field_of_view_scale) (1408B6610 / 180279E8C)
//    start'  = start fade * scale, end' = end fade * scale
//    LOD_constants (0x160003) = { 0.7 / (start' - end'), 1 - x * start' } (0.7 = 141062034 / 180846DAC)
//    block culled when |camera - centre| > (1 - early cull) * (radius + end') (1408E0638)
//  tag_test 14053F7B0 / halo3.dll 180600940 wind model (wind_data / wind_data2, WindVS 0x570000/1).
//  tag_test 140E00C80: wind_texture = wind "gust noise bitmap" (DXN -> BC5_SNORM, halo3.dll 180801D30),
//    sampler 0 address wrap (1408A3770(0,0,0,0)) and linear filter (1408A3860(0,2)).
// The per-vertex math is decorators.hlsl default_vs; simple dynamic lights stay at the native-safe
// empty list (CPU light fill untraced), so DYNAMIC_LIGHTS adds zero.
(function(root){
 'use strict';
 const f=Math.fround;
 // Archive-relative module/table locations (slice/ ships inside assets.zip beside this file).
 const BASE=root.document?.currentScript?.src||root.location?.href||'';
 const UNITS={vertices:24,instances:25,wind:26};
 // decorator_set render shader -> #defines of the six decorator_*.hlsl entry points.
 const VARIANTS=[
  {name:'default',wind:1,wavy:0,dominant:0,shaded:0},
  {name:'no_wind',wind:0,wavy:0,dominant:0,shaded:0},
  {name:'static',wind:0,wavy:0,dominant:0,shaded:0},
  {name:'sun',wind:0,wavy:0,dominant:1,shaded:0},
  {name:'wavy',wind:0,wavy:1,dominant:0,shaded:0},
  {name:'shaded',wind:0,wavy:0,dominant:0,shaded:1}];
 const LOD_NUMERATOR=f(0.699999988079071),ALPHA_TEST=f(0.3);
 const RES_WIDTH=1280,RES_HEIGHT=720,MIN_LOD_SCALE=f(0.0010000000474974513);
 // First-person-fov.mjs constants (halo3.dll 1801815F4 / 1802A628C): camera fov scale = 0.785 * h / 70 deg.
 const RENDER_FOV_SCALE=f(0.7850000262260437),DEFAULT_HFOV=f(1.2217304706573486),OBSERVER_ASPECT=f(1.3333333730697632);
 // Wind model constants (tag_test 1413CE960/1413CE778/1413CE8E8/1410C531C/1410C5318/1410C5320/1410C5324/1413CE75C).
 const W={fraction:65536,fractionScale:f(0.0000152587890625),pi:f(3.1415927410125732),degrees:180,speedA:f(6.818181991577148),speedB:200,scroll:1048576,scrollScale:f(9.5367431640625e-7),range:f(0.5)};

 // Vertex-stage GLSL. Injected into the world surface program; `decoratorEnabled` is false for
 // every non-decorator material so the world path is unchanged.
 const VS_DECLARATIONS=`
uniform bool decoratorEnabled;uniform highp sampler2D decoratorVertexData;uniform highp sampler2D decoratorInstanceData;uniform highp sampler2D decoratorWind;
uniform int decoratorVertexBase;uniform int decoratorTextureWidth;uniform vec2 decoratorLod;uniform vec4 decoratorFlags;uniform vec4 decoratorWaveFlow;
uniform vec3 decoratorSunDirection;uniform vec3 decoratorSunColor;uniform vec4 decoratorWindData;uniform vec4 decoratorWindData2;uniform vec3 decoratorCamera;
out float decoratorFade;out float decoratorShade;
ivec2 h3DecoratorTexel(int i){return ivec2(i-(i/decoratorTextureWidth)*decoratorTextureWidth,i/decoratorTextureWidth);}
vec3 h3DecoratorRotate(vec4 q,vec3 v){vec3 u=q.xyz;return (q.w*q.w-dot(u,u))*v+2.*dot(u,v)*u+2.*q.w*cross(u,v);}
// decorators.hlsl default_vs. Returns false when the instance is faded out (native out_position = 0).
bool h3DecoratorVertex(inout vec3 world,inout vec3 normal,inout vec3 light){
 decoratorFade=1.;decoratorShade=1.;if(!decoratorEnabled)return true;
 vec4 vd=texelFetch(decoratorVertexData,h3DecoratorTexel(gl_VertexID-decoratorVertexBase),0);int instance=int(vd.w+.5);
 vec4 ip=texelFetch(decoratorInstanceData,h3DecoratorTexel(instance*2),0),q=texelFetch(decoratorInstanceData,h3DecoratorTexel(instance*2+1),0);
 decoratorFade=clamp(length(ip.xyz-decoratorCamera)*decoratorLod.x+decoratorLod.y,0.,1.);
 if(decoratorFade<=${ALPHA_TEST.toFixed(7)})return false;
 // halo3.dll 18027FD78 -> 18028E990 (its only caller): render_decorators uploads the render
 // model's position compression bounds (PositionCompression 0x220000) with scale AND offset
 // multiplied by 2.0 (1808470EC), "max scale of 2.0 is built into vertex compression"
 // (decorators.hlsl). The extracted model-space positions use the unscaled bounds.
 vec3 v=vd.xyz*2.;float motion=ip.w,heightScale=1.;vec2 wind=vec2(0.);
 if(decoratorFlags.x>.5){wind=textureLod(decoratorWind,ip.xy*decoratorWindData.z+decoratorWindData.xy,0.).xy*decoratorWindData2.z+decoratorWindData2.xy;
  motion*=clamp(v.z,0.,1.);wind*=motion;float h2=dot(q,q)*v.z+.01;heightScale=sqrt(h2/(h2+dot(wind,wind)));}
 if(decoratorFlags.y>.5){float phase=v.z*decoratorWaveFlow.w+decoratorWindData2.w*decoratorWaveFlow.z+dot(ip.xy,decoratorWaveFlow.xy);v.x+=motion*clamp(abs(v.z),0.,1.)*sin(phase);}
 v.z*=heightScale;vec3 rotated=h3DecoratorRotate(q,v);world=rotated+ip.xyz;world.xy+=wind*heightScale;
 if(decoratorFlags.w>.5){normal=normalize(rotated);float len=sqrt(dot(rotated,rotated));decoratorShade=dot(rotated,decoratorSunDirection)/len;}
 if(decoratorFlags.z>.5)light+=motion*decoratorSunColor*clamp(dot(normal,decoratorSunDirection),0.,1.);
 return true;}
`;
 // Pixel stage: DECORATOR_SHADED_LIGHT contrast (decorators.hlsl default_ps).
 const FS_DECLARATIONS=`in float decoratorFade;in float decoratorShade;uniform bool decoratorShaded;uniform vec3 decoratorContrast;
float h3DecoratorContrast(){return decoratorShaded?clamp(decoratorShade,0.,1.)*decoratorContrast.y+decoratorContrast.x:1.;}
`;

 function bytes(base64){return (r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(base64));}

 class Halo3Decorators{
  // get(name, binary) is the scene resource reader. Returns null for a scene without decorators.
  static async load(gl,scene,get){
   if(!scene.parts.some(p=>p.decoratorBlock))return null;
   const meta=await get('decorators.json');
   if(meta?.schema!=='mcc-decorators/v1'||meta.vertices!=='decorator-vertices.bin'||meta.instances!=='decorator-instances.bin'||meta.wind?.gust?.file!=='decorator-wind.bin'||meta.wind.gust.format!=='RG32F')throw Error('Invalid native decorator manifest');
   if(!Number.isInteger(meta.vertexBase)||!Number.isInteger(meta.vertexCount)||meta.vertexBase<0||meta.vertexBase+meta.vertexCount>scene.vertexCount||!Number.isInteger(meta.instanceCount)||!(meta.fadeDistanceScale>=0))throw Error('Invalid native decorator ranges');
   const [vertices,instances,gust]=await Promise.all([get(meta.vertices,true),get(meta.instances,true),get(meta.wind.gust.file,true)]);
   if(vertices.byteLength!==meta.vertexCount*16||instances.byteLength!==meta.instanceCount*32||gust.byteLength!==meta.wind.gust.width*meta.wind.gust.height*8)throw Error('Invalid native decorator streams');
   const [native]=await Promise.all([import(new URL('slice/native-object-functions.js',BASE).href),import(new URL('slice/native-particle-functions.js',BASE).href)]);
   const periodic=await fetch(new URL('slice/assets/native-periodic-functions.json',BASE)).then(r=>{if(!r.ok)throw Error('Native periodic table '+r.status);return r.json();});
   if(periodic?.schema!=='halo3-native-periodic-table/v1'||periodic.dllSha256!=='b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63')throw Error('Native periodic table identity mismatch');
   const table=bytes(periodic.table);if(table.length!==12*1024)throw Error('Native periodic table size');
   for(const m of scene.materials)if(m.decoratorSet!==undefined&&!(String(m.decoratorSet) in meta.sets))throw Error('Decorator material without a native set');
   const result=new Halo3Decorators(gl,meta,new Float32Array(vertices),new Float32Array(instances),new Float32Array(gust),native,table);
   result.partSet=part=>scene.materials[part.material]?.decoratorSet;return result;
  }
  constructor(gl,meta,vertices,instances,gust,native,table){
   this.gl=gl;this.meta=meta;this.native=native;this.periodicTable=table;this.textures=[];
   const width=Math.min(4096,gl.getParameter(gl.MAX_TEXTURE_SIZE));this.textureWidth=width;
   // Neutral unpack state for raw float uploads; the caller's state is restored afterwards.
   const unpack=[[gl.UNPACK_FLIP_Y_WEBGL,false],[gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false],[gl.UNPACK_ALIGNMENT,4],[gl.UNPACK_ROW_LENGTH,0],[gl.UNPACK_IMAGE_HEIGHT,0],[gl.UNPACK_SKIP_PIXELS,0],[gl.UNPACK_SKIP_ROWS,0],[gl.UNPACK_SKIP_IMAGES,0]];
   const saved=unpack.map(([k])=>gl.getParameter(k)),savedBuffer=gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING),savedUnit=gl.getParameter(gl.ACTIVE_TEXTURE);
   gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,null);for(const [k,v] of unpack)gl.pixelStorei(k,v);
   try{this.upload(gl,meta,vertices,instances,gust,width);}
   finally{unpack.forEach(([k],i)=>gl.pixelStorei(k,saved[i]));gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,savedBuffer);gl.activeTexture(savedUnit);}
   // Wind model state (tag_test 143FA8350 / halo3.dll 180A707B0): seconds, 16.16 fraction, 20-bit u/v.
   this.state={seconds:0,fraction:0,u:0,v:0};this.windData=new Float32Array(4);this.windData2=new Float32Array(4);
   this.sets=new Map(Object.entries(meta.sets).map(([k,s])=>[Number(k),s]));
   this.sun=meta.sun?.resolved===true?meta.sun:null;this.frame=null;this.lastTime=null;
   this.status={sets:this.sets.size,instances:meta.instanceCount,sun:this.sun?'resolved':meta.sun?.reason||'missing',unresolved:[]};
   for(const s of this.sets.values())if((s.shader===3||s.shader===5)&&!this.sun)this.status.unresolved.push(s.name+': '+VARIANTS[s.shader].name+' needs the cluster sky sun');
   this.updateWind(0);
  }
  upload(gl,meta,vertices,instances,gust,width){
   const upload=(unit,data,texels)=>{const height=Math.max(1,Math.ceil(texels/width)),padded=new Float32Array(width*height*4);padded.set(data);
    const t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,width,height,0,gl.RGBA,gl.FLOAT,padded);
    for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.NEAREST);
    for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);this.textures.push(t);return t;};
   this.vertexTexture=upload(UNITS.vertices,vertices,meta.vertexCount);
   this.instanceTexture=upload(UNITS.instances,instances,meta.instanceCount*2);
   const g=meta.wind.gust,wind=gl.createTexture();gl.activeTexture(gl.TEXTURE0+UNITS.wind);gl.bindTexture(gl.TEXTURE_2D,wind);
   gl.texImage2D(gl.TEXTURE_2D,0,gl.RG16F,g.width,g.height,0,gl.RG,gl.FLOAT,gust);
   for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.LINEAR);
   for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.REPEAT);
   this.windTexture=wind;this.textures.push(wind);
  }
  evaluate(data,x){ // c_function_definition (tag_test 1406D1600: an empty definition evaluates to 0)
   if(!data)return 0;const b=bytes(data);if(b.length===0)return 0;
   if(b[0]===3)return this.native.evaluatePeriodicDefinition(data,x,W.range,this.periodicTable);
   return f(root.HaloNativeFunctions.evaluateTagProperty({Function:{Data:data},__enums:{InputVariable:0,RangeVariable:1}},[x,W.range]));
  }
  // tag_test 14053F7B0 / halo3.dll 180600940, called once per decorator render with the frame dt.
  updateWind(dt){
   const s=this.state,w=this.meta.wind;let fraction=Math.trunc(f(f(f(dt)*W.fraction)+s.fraction));
   if(fraction>0x10000){s.seconds+=fraction>>16;fraction&=0xFFFF;}s.fraction=fraction;
   const t=f(f(fraction*W.fractionScale)+s.seconds);
   const angle=f(f(this.evaluate(w.direction,t)*W.pi)/W.degrees),c=f(Math.cos(angle)),sn=f(Math.sin(angle));
   const x=f(f(this.evaluate(w.speed,t)/W.speedA)/W.speedB);
   const bend=this.evaluate(w.bend,x),oscillation=this.evaluate(w.oscillation,x),frequency=this.evaluate(w.frequency,x);
   s.u=Math.trunc(f(f(f(f(c*frequency)*f(dt))*W.scroll)+s.u))&0xFFFFF;
   s.v=Math.trunc(f(f(f(f(sn*frequency)*f(dt))*W.scroll)+s.v))&0xFFFFF;
   this.windData.set([f(s.u*W.scrollScale),f(s.v*W.scrollScale),f(1/w.gustSize),0]);
   this.windData2.set([f(c*bend),f(sn*bend),oscillation,t]);
  }
  // camera: local-scene camera; basis: column basis; viewport: drawing-buffer pixels.
  beginFrame(camera,basis,viewport,now=performance.now()){
   const dt=this.lastTime===null?0:Math.max(0,(now-this.lastTime)/1000);this.lastTime=now;this.updateWind(dt);
   const distance=camera.safeDistance||camera.distance||1,eye=camera.center.map((v,i)=>v+basis[i*3+2]*distance);
   let fovScale=camera.fovScale;
   if(!(fovScale>0)){ // invert the native world projection (first-person-fov.mjs nativeWorldProjection)
    const observerVertical=(camera.fov||1)/RENDER_FOV_SCALE,h=2*Math.atan(Math.tan(observerVertical/2)*OBSERVER_ASPECT);fovScale=f(RENDER_FOV_SCALE*f(h/DEFAULT_HFOV));}
   const W0=Math.trunc(viewport.width),H0=Math.trunc(viewport.height);
   const res=Math.max(f(W0/RES_WIDTH),f(H0/RES_HEIGHT)),lod=Math.max(MIN_LOD_SCALE,f(fovScale)); // full-window view: ratio terms are 1
   const scale=f(f(f(this.meta.fadeDistanceScale)/lod)*res);
   const sets=new Map();for(const [k,s] of this.sets){const start=f(scale*s.startFade),end=f(scale*s.endFade),x=f(LOD_NUMERATOR/f(start-end));sets.set(k,{start,end,lod:[x,f(1-f(x*start))],cull:f(1-s.earlyCull)});}
   this.frame={eye,sets,scale,fovScale,res};return this.frame;
  }
  blockVisible(part){
   const set=this.frame?.sets.get(this.partSet?.(part)??-1),b=part.decoratorBlock;if(!set||!b)return true;if(this.meta.fadeDistanceScale===0)return false;
   const e=this.frame.eye,d=Math.hypot(b.center[0]-e[0],b.center[1]-e[1],b.center[2]-e[2]);return !(d>f(set.cull*f(b.radius+set.end)));
  }
  bindFrame(gl,program,uniform){
   if(!this.frame)return;
   gl.activeTexture(gl.TEXTURE0+UNITS.vertices);gl.bindTexture(gl.TEXTURE_2D,this.vertexTexture);
   gl.activeTexture(gl.TEXTURE0+UNITS.instances);gl.bindTexture(gl.TEXTURE_2D,this.instanceTexture);
   gl.activeTexture(gl.TEXTURE0+UNITS.wind);gl.bindTexture(gl.TEXTURE_2D,this.windTexture);gl.activeTexture(gl.TEXTURE0);
   gl.uniform1i(uniform(program,'decoratorVertexData'),UNITS.vertices);gl.uniform1i(uniform(program,'decoratorInstanceData'),UNITS.instances);gl.uniform1i(uniform(program,'decoratorWind'),UNITS.wind);
   gl.uniform1i(uniform(program,'decoratorVertexBase'),this.meta.vertexBase);gl.uniform1i(uniform(program,'decoratorTextureWidth'),this.textureWidth);
   gl.uniform4fv(uniform(program,'decoratorWindData'),this.windData);gl.uniform4fv(uniform(program,'decoratorWindData2'),this.windData2);gl.uniform3fv(uniform(program,'decoratorCamera'),this.frame.eye);
   gl.uniform3fv(uniform(program,'decoratorSunDirection'),this.sun?.direction||[0,0,0]);gl.uniform3fv(uniform(program,'decoratorSunColor'),this.sun?.color||[0,0,0]);
   gl.uniform1i(uniform(program,'decoratorEnabled'),0);gl.uniform1i(uniform(program,'decoratorShaded'),0);
  }
  // Per material: decorator materials carry decoratorSet (DecoratorAssets.cs). Others disable the path.
  bindMaterial(gl,program,uniform,material){
   const index=material?.decoratorSet,s=Number.isInteger(index)?this.sets.get(index):null,frame=this.frame?.sets.get(index);
   if(!s||!frame){gl.uniform1i(uniform(program,'decoratorEnabled'),0);gl.uniform1i(uniform(program,'decoratorShaded'),0);return;}
   const v=VARIANTS[s.shader],sunMissing=(v.dominant||v.shaded)&&!this.sun;
   gl.uniform1i(uniform(program,'decoratorEnabled'),1);gl.uniform2fv(uniform(program,'decoratorLod'),frame.lod);
   gl.uniform4f(uniform(program,'decoratorFlags'),v.wind,v.wavy,sunMissing?0:v.dominant,sunMissing?0:v.shaded);gl.uniform4fv(uniform(program,'decoratorWaveFlow'),s.waveFlow);
   gl.uniform1i(uniform(program,'decoratorShaded'),v.shaded&&!sunMissing?1:0);gl.uniform3fv(uniform(program,'decoratorContrast'),s.contrast);
  }
  dispose(){const gl=this.gl,unit=gl.getParameter(gl.ACTIVE_TEXTURE);for(const u of Object.values(UNITS)){gl.activeTexture(gl.TEXTURE0+u);gl.bindTexture(gl.TEXTURE_2D,null);}gl.activeTexture(unit);
   for(const t of this.textures)gl.deleteTexture(t);this.textures=[];}
 }
 Halo3Decorators.VS_DECLARATIONS=VS_DECLARATIONS;Halo3Decorators.FS_DECLARATIONS=FS_DECLARATIONS;Halo3Decorators.VARIANTS=VARIANTS;Halo3Decorators.UNITS=UNITS;
 root.Halo3Decorators=Halo3Decorators;if(typeof module!=='undefined'&&module.exports)module.exports=Halo3Decorators;
})(globalThis);
