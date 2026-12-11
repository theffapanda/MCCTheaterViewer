// Native Halo 3 lens flares (render_lens_flares.cpp). CPU side traced in halo3_tag_test.exe and
// cross-checked in the shipped halo3.dll; pixel/vertex math is H3EK lens_flare_hlsl.hlsl_include.
// Every value below cites its source; see .local-smoke/fidelity-agents/flare-decal/findings.md.
//
// Frame order (tag_test 1408DA3D0): distortion (1408DB01C) -> first-person transparents (1408DB051)
// -> "lens flares" 1408FB510 (draw, using the previous occlusion results) -> "occlusion_tests"
// 1408FB760 (one hardware pixel-count query per flare) -> chud_draw_screen_LDR -> postprocess.
//
// Supported sources: static scenario object attachments exported by MapEffects.cs (submit source 2,
// tag_test 14093683E: age 0, input 1 x primary x secondary scale (both absent), colour white).
// Dynamic sources (11-28): per-frame submissions (submit) of the impact-dispatch weaponLensFlares definitions, as the
// halo3.dll datum 0x18029678C keeps them: input +0x24, age +0x20, marker scale +0x28, packed colour +0x1C, first-person
// bit +0x48. Weapon attachments are source 2 (0x1802B5E50), effect 'lens' parts source 0 (0x1801536D8).
(function(root){
 'use strict';
 const F=Math.fround,clamp01=x=>x>0?(x<1?x:1):0;
 const DEG=F(0.01745329);                 // 4102A6B8, rotation offset is stored in degrees (1408F8F7E)
 const OCCLUSION_TAN=Math.tan(F(0.3796017)); // 141248658 / halo3.dll 180846C80 (1408F9CC0)
 const MAX_FLARES=256;                    // datum array 143FC3A40 asserts index <= 0xFF
 const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
 const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
 const unit=a=>{const l=Math.hypot(a[0],a[1],a[2]);return l>0?[a[0]/l,a[1]/l,a[2]/l]:null;};
 function curve(data,input){
  // c_function_definition::evaluate(input, range 0) (1406D1600 via 1406D1190); scalar output maps
  // through the function's min/max when the output type byte is 0 (1406D1696).
  // definitionCurve/definitionScalar reproduce halo3.dll 0x1802500E4 (the same evaluator).
  const N=root.HaloNativeFunctions;if(!N?.definitionCurve)throw Error('Native function evaluator not loaded');
  return N.definitionScalar(data,N.definitionCurve(data,input,0));
 }
 // transition_function_evaluate 1404CB1A0 == halo3.dll 1801713CC (identical 8 KiB table, verified):
 // HaloNativeFunctions.transition already reproduces it (exported by the accompanying patch).
 // 406D0DE0 colour: v = 406D1600(f, time, 0) (scalar path returns y for colour outputs), then
 // y = 406D1190(f, v, 1) and the packed colour 406D54E0 -> 405C8E60 (definitionColor, dll 0x1802501D0).
 function colorCurve(data,input){const N=root.HaloNativeFunctions;const v=N.definitionScalar(data,N.definitionCurve(data,input,0));return N.definitionColor(data,N.definitionCurve(data,v,1));}
 // Game time 4036F930 = float(game_time ticks, globals +0xC) * seconds per tick (globals +8, 4036F3C0).
 // The viewer's effect time is film seconds; ticks per second is the film's own update rate (MCC
 // Halo 3 films record 60). Without a known rate the time is used unquantized (at most one tick off).
 const gameTime=(seconds,rate)=>Number.isInteger(rate)&&rate>0?F(F(Math.floor(seconds*rate+1e-4))*F(1/rate)):F(seconds);
 // Corona rotation function 1408FAEF0 (dll equivalent): camera +0x58 eye, +0x64 forward, rows R0 +0x220 and
 // R2 +0x238 (taken as view right / back, see findings). x == 0 returns 0; else atan2f(x, y)*scale/pi.
 function rotationFunction(view,f){
  const type=f.rotationFunction|0;if(!type)return 0;const d=f.direction,p=sub(f.position,view.eye);let x,y;
  if(type===1||type===3){const v=cross(d,view.right),w=cross(v,d),ref=type===1?view.forward:p;x=dot(w,ref);y=-dot(d,ref);} // 1408FB15D / 1408FB02F
  else{const q=type===2?[-d[0],-d[1],-d[2]]:p;x=dot(q,view.right);y=-dot(q,view.back);}                              // 1408FB13B / 1408FAFB0
  if(x===0)return 0;return F(F(Math.atan2(x,y)*f.rotationFunctionScale)/F(Math.PI));
 }
 function transition(type,x){const N=root.HaloNativeFunctions;if(!N?.transition)throw Error('Native transition evaluator not loaded');return N.transition(type,x);}
 const VS=`#version 300 es
precision highp float;layout(location=0)in vec2 position;layout(location=1)in vec2 texcoord;
uniform vec4 centerRotation;uniform vec4 flareScale;uniform vec4 originAndOffsetBounds;uniform vec4 transformedAxes;out vec2 uv;
void main(){float s=sin(centerRotation.z),c=cos(centerRotation.z);vec2 scaled=position*flareScale.xy;vec2 p=vec2(dot(vec2(c,s),scaled),dot(vec2(-s,c),scaled));
p*=flareScale.zw;p=p.x*transformedAxes.xy+p.y*transformedAxes.zw;vec2 center=centerRotation.xy;
if(originAndOffsetBounds.z>0.||originAndOffsetBounds.w>0.){vec2 o=center-originAndOffsetBounds.xy;float l=length(o);o*=clamp(l,originAndOffsetBounds.z,originAndOffsetBounds.w)/l;center=originAndOffsetBounds.xy+o;}
gl_Position=vec4(p+center,1.,1.);uv=texcoord;}`;
 // lens_flare_hlsl default_ps. tint_color.a is 1 (1408F903F), ps_postprocess_scale is (1,1,1,x)
 // (1408D6DE4..DFE), ILLUM_EXPOSURE = g_alt_exposure.g (postprocess_fx.hlsl_include:17) = exposure x alternate
 // exposure (halo3.dll 180278EE0, bound by 180284D34 for the frame's flare pass; local-scene.js drawLensFlares).
 const FS=`#version 300 es
precision highp float;in vec2 uv;uniform sampler2D source;uniform vec4 modulationFactor;uniform vec4 tintColor;uniform bool legacyFlares;uniform bool srgbView;uniform float illumExposure;out vec4 color;
vec4 decode(vec4 c){if(!srgbView)return c;vec3 lo=c.rgb/12.92,hi=pow((c.rgb+.055)/1.055,vec3(2.4));return vec4(mix(hi,lo,vec3(lessThanEqual(c.rgb,vec3(.04045)))),c.a);}
void main(){vec4 c=decode(texture(source,uv));vec4 nth=legacyFlares?pow(c,vec4(modulationFactor.y))*c:pow(c.gggg,vec4(modulationFactor.y));
vec4 o=nth*modulationFactor.x+c*tintColor;float brightness=tintColor.a*illumExposure*modulationFactor.z;color=o*brightness;}`;
 // Occlusion box (1408F9BCD..1408F9F74): world-space quad, nearer-or-equal depth test, no writes.
 const OVS=`#version 300 es
precision highp float;layout(location=0)in vec3 position;uniform mat4 viewProjection;out vec2 depth;
void main(){vec4 clip=viewProjection*vec4(position,1.);gl_Position=vec4(clip.xy,clip.z*2.-clip.w,clip.w);depth=clip.zw;}`;
 const OFS=`#version 300 es
precision highp float;in vec2 depth;out vec4 color;void main(){gl_FragDepth=depth.x/depth.y;color=vec4(1.);}`;
 // Exact pixel count: 8x8 integer-coordinate sums down to one texel (no filtering, no NPOT mips).
 const RVS=`#version 300 es
precision highp float;const vec2 v[3]=vec2[3](vec2(-1.,-1.),vec2(3.,-1.),vec2(-1.,3.));void main(){gl_Position=vec4(v[gl_VertexID],0.,1.);}`;
 const RFS=`#version 300 es
precision highp float;uniform highp sampler2D source;uniform ivec2 sourceSize;uniform ivec2 outputOrigin;out vec4 color;
void main(){ivec2 base=(ivec2(gl_FragCoord.xy)-outputOrigin)*8;float sum=0.;for(int y=0;y<8;y++)for(int x=0;x<8;x++){ivec2 p=base+ivec2(x,y);if(p.x<sourceSize.x&&p.y<sourceSize.y)sum+=texelFetch(source,p,0).r;}color=vec4(sum,0.,0.,1.);}`;
 function compile(gl,vs,fs){const p=gl.createProgram();for(const [type,src]of[[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){const log=gl.getShaderInfoLog(s);gl.deleteShader(s);gl.deleteProgram(p);throw Error('Lens flare shader: '+log);}gl.attachShader(p,s);gl.deleteShader(s);}gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error('Lens flare program: '+gl.getProgramInfoLog(p));return p;}
 class Halo3LensFlares{
  static validate(list){
   if(list===undefined)return;
   const vec=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite),b64=s=>typeof s==='string'&&/^[A-Za-z0-9+/]*={0,2}$/.test(s);
   if(!Array.isArray(list)||list.length>MAX_FLARES)throw Error('Invalid lens flares');
   for(const f of list){
    if(![0,1,2,3,4].includes(f.rotationFunction??0)||!Number.isFinite(f.rotationFunctionScale??0)||!Number.isInteger(f.animationFlags??0)||[f.timeBrightness,f.ageBrightness,f.timeColor,f.ageColor,f.timeRotation,f.ageRotation].some(c=>c!=null&&!(typeof c==='string'&&/^[A-Za-z0-9+/]*={0,2}$/.test(c))))throw Error('Invalid lens flare animation '+f.id);
    if(!vec(f.position)||!vec(f.direction)||!(f.scale>0)||!Array.isArray(f.reflections)||!f.reflections.length||f.reflections.length>32||![f.falloffAngle,f.cutoffAngle,f.occlusionOffsetDistance,f.nearFadeBegin,f.nearFadeEnd,f.nearFade,f.farFade].every(Number.isFinite)||![f.flags,f.falloffFunction,f.occlusionReflectionIndex,f.occlusionOffsetDirection,f.occlusionInnerRadiusScale].every(Number.isInteger)||f.falloffFunction<0||f.falloffFunction>7||f.occlusionInnerRadiusScale<0||f.occlusionInnerRadiusScale>6)throw Error('Invalid lens flare '+f.id);
    for(const r of f.reflections)if(!Number.isInteger(r.flags)||!/^effect-\d+-\d+\.png$/.test(r.texture)||!['srgb','linear'].includes(r.view)||!Array.isArray(r.imageSize)||r.imageSize.length!==2||!r.imageSize.every(n=>Number.isInteger(n)&&n>=0)||![r.rotationOffset,r.axisOffset,r.modulationFactor,r.tintPower].every(Number.isFinite)||!Array.isArray(r.offsetBounds)||r.offsetBounds.length!==2||!r.offsetBounds.every(Number.isFinite)||!vec(r.color)||![r.radiusCurve,r.scaleXCurve,r.scaleYCurve,r.brightnessCurve].every(b64))throw Error('Invalid lens flare reflection '+f.id);
   }
  }
  constructor(gl){
   this.gl=gl;this.status={drawn:0,occlusionTests:0,unsupported:[]};this.flares=[];
   this.program=compile(gl,VS,FS);this.occlusionProgram=compile(gl,OVS,OFS);this.reduceProgram=compile(gl,RVS,RFS);
   this.locations=new Map();
   // Non-legacy quad (14188CE10, UVs set once by 1408F9FB6 with flip U/V clear) and the legacy
   // quad (141248470, transposed UVs). Position xy, texcoord uv.
   const quad=(data)=>{const vao=gl.createVertexArray(),buffer=gl.createBuffer();gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,16,0);gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,2,gl.FLOAT,false,16,8);return{vao,buffer};};
   this.quad=quad([-1,-1,0,1, 1,-1,1,1, 1,1,1,0, -1,1,0,0]);
   this.legacyQuad=quad([-1,-1,0,0, -1,1,1,0, 1,1,1,1, 1,-1,0,1]);
   this.boxVao=gl.createVertexArray();this.boxBuffer=gl.createBuffer();gl.bindVertexArray(this.boxVao);gl.bindBuffer(gl.ARRAY_BUFFER,this.boxBuffer);gl.bufferData(gl.ARRAY_BUFFER,48,gl.DYNAMIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,12,0);
   this.emptyVao=gl.createVertexArray();gl.bindVertexArray(null);
   this.boxVertices=new Float32Array(12);this.resultPixels=new Float32Array(MAX_FLARES*4);
  }
  uniform(program,name){let m=this.locations.get(program);if(!m)this.locations.set(program,m=new Map());if(!m.has(name))m.set(name,this.gl.getUniformLocation(program,name));return m.get(name);}
  // Per-flare runtime state mirrors the datum: expected pixel count per user starts at 1
  // (1408FACF7) and the first query result is not yet available.
  static checkDefinition(f,textures){
     for(const r of f.reflections)for(const c of [r.radiusCurve,r.scaleXCurve,r.scaleYCurve,r.brightnessCurve])for(const x of [0,.5,1])if(!Number.isFinite(curve(c,x)))throw Error('non-finite curve');
     for(const c of [f.timeBrightness,f.ageBrightness,f.timeRotation,f.ageRotation])if(c!=null)for(const x of [0,.5,1])if(!Number.isFinite(curve(c,x)))throw Error('non-finite animation curve');
     for(const c of [f.timeColor,f.ageColor])if(c!=null)for(const x of [0,.5,1])if(!colorCurve(c,x).every(Number.isFinite))throw Error('non-finite colour animation');
     if(f.reflections.some(r=>!textures.get(r.texture)))throw Error('texture not loaded');
  }
  prepare(list,textures){
   this.flares=[];this.status.unsupported=[];
   for(const f of list??[]){
    try{
     Halo3LensFlares.checkDefinition(f,textures);
     this.flares.push({definition:f,listIndex:list.indexOf(f),expected:1,passed:0,haveResult:false});
    }catch(error){this.status.unsupported.push({id:f.id,source:f.source,reason:error.message});}
   }
  }
  // Dynamic definitions (impact-dispatch weaponLensFlares, keyed by tag index). Their host texture rows follow the static
  // list: flare index = base (static count) + definition index (NativeRenderer ReadLensFlareTextures).
  prepareDynamic(list,base,textures){
   this.dynamicDefinitions=new Map();this.dynamicSource=list;this.dynamicStates=new Map();this.status.dynamicUnsupported=[];
   (list||[]).forEach((f,i)=>{
    try{
     if(f?.unsupported)throw Error(f.unsupported);
     Halo3LensFlares.validate([{...f,id:'dynamic:'+f.tagIndex,position:[0,0,0],direction:[1,0,0],scale:1}]);
     Halo3LensFlares.checkDefinition(f,textures);
     this.dynamicDefinitions.set(f.tagIndex,{definition:f,listIndex:base+i});
    }catch(error){this.status.dynamicUnsupported.push({tagIndex:f?.tagIndex,source:f?.source,reason:error.message});}
   });
  }
  // One frame's submissions: {key (source/owner/identity), tagIndex, source (0 effect, 2 object attachment), position, direction,
  // input, age, scale, color?, firstPerson}. Submit 0x18029678C: a key keeps its datum (occlusion counts) while resubmitted;
  // a colour component above 1 normalises the colour into the input; source 0 without definition flag 0x80 scales the colour
  // by (1 - age); the colour is stored as bytes (+0x1C). Only this frame's submissions draw (stamp +0x2C, 0x1802965C4).
  // View gate 0x180296A74: flag 0x100 hidden while zoomed; flag 4 first person only, flag 8 third person only.
  submit(entries,{zoomed=false}={}){
   const states=this.dynamicStates??=new Map(),frame=this.dynamicFrame=(this.dynamicFrame|0)+1;this.dynamicZoomed=!!zoomed;let submitted=0;
   for(const e of entries||[]){
    const d=this.dynamicDefinitions?.get(e.tagIndex);if(!d)continue;
    if(!states.has(e.key)&&states.size>=MAX_FLARES)continue;
    const def=d.definition;let color=(e.color??[1,1,1]).slice(),input=e.input;
    const max=Math.max(color[0],color[1],color[2]);if(max>1){color=color.map(v=>v/max);input*=max;}
    if(e.source===0&&!(def.flags&0x80))color=color.map(v=>v*(1-e.age));
    color=color.map(v=>Math.round(clamp01(v)*255)/255);   // real -> byte rounding not traced (unverified)
    let st=states.get(e.key);if(!st)states.set(e.key,st={expected:1,passed:0,haveResult:false,dynamic:true});
    st.listIndex=d.listIndex;st.firstPerson=!!e.firstPerson;st.frame=frame;st.source=e.source;
    st.definition=Object.assign(Object.create(def),{id:e.key,position:e.position,direction:e.direction,scale:e.scale,datumInput:input,datumAge:e.age,datumColor:color});
    submitted++;
   }
   for(const [k,st]of states)if(frame-st.frame>120)states.delete(k);
   this.status.dynamicSubmitted=submitted;
   return submitted;
  }
  // The flares this frame draws and tests: static first, then this frame's gated dynamic submissions (at most 256 datums).
  frameStates(){
   const list=this.flares.slice();
   for(const st of this.dynamicStates?.values()??[]){
    if(st.frame!==this.dynamicFrame)continue;const fl=st.definition.flags;
    if((fl&0x100)&&this.dynamicZoomed)continue;
    if((fl&0xC)&&!((fl&4)&&st.firstPerson||(fl&8)&&!st.firstPerson))continue;
    if(list.length>=MAX_FLARES)break;list.push(st);
   }
   return this.frameList=list;
  }
  // Camera inputs: eye/forward/up/right and the native view-projection the map pass uses.
  // project = 1408F91A0: clip from the projection, NDC = clip.xy/w, scaled = radius*scale/w,
  // projection scales m00/m11 (render camera +0x260/+0x274); false when radius <= 0 or z <= 0.
  project(view,p,radius,scale){
   if(!(radius>0))return null;const m=view.viewProjection;
   const x=m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12],y=m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13],z=m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14],w=m[3]*p[0]+m[7]*p[1]+m[11]*p[2]+m[15];
   if(!(z>0)||!(w!==0))return null;const r=radius/w;return{x:x/w,y:y/w,w,sx:r*scale[0],sy:r*scale[1]};
  }
  // 1408F90D0: image aspect from the bitmap image (+4 width, +6 height), integer division.
  static aspect(r){const [w,h]=r.imageSize;if(h!==0&&w>h)return[1,Math.trunc(w/h)];if(w!==0&&h>w)return[Math.trunc(h/w),1];return[1,1];}
  // 1408F8880 for one reflection. Returns null where the native function returns false.
  reflection(view,f,index,opacity,center,time){
   const r=f.reflections[index],d=sub(f.position,view.eye),depth=dot(view.forward,d),toViewer=unit([-d[0],-d[1],-d[2]]);if(!toViewer)return null;
   let b=1;
   if(f.nearFade!==f.farFade)b=clamp01((depth-f.farFade)/(f.nearFade-f.farFade));                       // 1408F8B07
   if(f.nearFadeBegin!==f.nearFadeEnd&&f.nearFadeEnd>depth)b*=clamp01((depth-f.nearFadeBegin)/(f.nearFadeEnd-f.nearFadeBegin)); // 1408F8B3C
   if(f.cutoffAngle>f.falloffAngle&&f.falloffAngle>F(.0001)){const c=Math.max(-1,Math.min(1,dot(f.direction,toViewer)));b*=1-clamp01((Math.acos(c)-f.falloffAngle)/(f.cutoffAngle-f.falloffAngle));} // 1408F8B76
   b*=opacity;                                                                                          // 1408F8C13
   // Animation clock (1408F8C0F): unsynchronized flares add 0.99609375 then 255 (the CRC of the datum
   // index computed beside it is discarded, dll 1802980A4..E6). Age is the submitted age (0 for attachments).
   const t=(f.animationFlags&1)?time:F(F(time+F(.99609375))+255),age=f.datumAge??0;
   if(f.timeBrightness)b*=curve(f.timeBrightness,t);if(f.ageBrightness)b*=curve(f.ageBrightness,age);  // 1408F8C48 / 1408F8C71
   if(!(b>0))return null;                                                                               // 1408F8C9B
   let spin=rotationFunction(view,f);                                                                   // 1408F8CB6
   if(f.timeRotation)spin=F(spin+F(curve(f.timeRotation,t)*F(Math.PI)));if(f.ageRotation)spin=F(spin+F(curve(f.ageRotation,age)*F(Math.PI))); // 1408F8E06..E68
   const tint=[1,1,1];for(const [c,x]of[[f.timeColor,t],[f.ageColor,age]])if(c){const k=colorCurve(c,x);for(let j=0;j<3;j++)tint[j]=F(tint[j]*k[j]);} // 1408F8D24..E01
   // Screen angle 1408F8CBB..D1F: atan2(d . row(+0x220), d . row(+0x22C)) of the render camera.
   const screenAngle=Math.atan2(dot(view.right,d),dot(view.up,d));
   let input=f.datumInput??1;                                                                           // datum +0x24 (1 for a static attachment), dll 0x1802983BD
   if(r.flags&0x40)input*=clamp01((Math.SQRT2-Math.hypot(center.x,center.y))/Math.SQRT2);               // proximity to center, 1408F8EBA
   const brightness=curve(r.brightnessCurve,input)*b;let radius=f.scale*curve(r.radiusCurve,input);
   const scaleX=curve(r.scaleXCurve,input),scaleY=curve(r.scaleYCurve,input);
   if(!(brightness>0)||!(radius>0))return null;                                                        // 1408F8F60
   let rotation=F(F(r.rotationOffset*DEG)+spin);if(r.flags&1)rotation+=screenAngle;                              // 1408F8F73 / 1408F8FC6
   if(r.flags&4)radius*=clamp01(.5*opacity+.5);if(r.flags&2)radius*=depth;                              // 1408F8FD0 / 1408F8FFA
   const k=r.axisOffset;                                                                                 // reflection position, 1408F9046
   const position=[0,1,2].map(i=>f.position[i]+k*2*(view.forward[i]*depth-d[i]));
   return{brightness,rotation,radius,scaleX,scaleY,position,color:r.color.map((v,j)=>F(F(v*tint[j])*((r.flags&8)||!f.datumColor?1:f.datumColor[j]))),toViewer,opacity}; // datum colour unless flag 8, dll 0x18029847F..503
  }
  // Opacity chain at the top of each reflection (1408F9576..1408F95B3): with "no reflection opacity
  // feedback" clear the falloff transition is applied twice to the previous reflection's value.
  static opacityStep(f,previous,occlusion){const t=transition(f.falloffFunction,previous);return transition(f.falloffFunction,(f.flags&0x20)?occlusion:t);}
  draw({camera,view,framebuffer,width,height,depthTexture,depthFunction,illumExposure,textures,fov,time,tickRate}){
   const gl=this.gl;this.status.drawn=0;this.status.occlusionTests=0;
   if(!view?.viewProjection)throw Error('Lens flares require the native view projection');
   this.collectResults();const states=this.frameStates();if(!states.length)return this.status;const clock=gameTime(Number.isFinite(time)?time:0,tickRate);
   const saved={fb:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DRAW_FRAMEBUFFER_BINDING),viewport:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.VIEWPORT),program:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.CURRENT_PROGRAM),vao:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.VERTEX_ARRAY_BINDING),active:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.ACTIVE_TEXTURE),blend:(globalThis.HaloLocalScene?.glIsEnabled??((g,c)=>g.isEnabled(c)))(gl,gl.BLEND),depth:(globalThis.HaloLocalScene?.glIsEnabled??((g,c)=>g.isEnabled(c)))(gl,gl.DEPTH_TEST),cull:(globalThis.HaloLocalScene?.glIsEnabled??((g,c)=>g.isEnabled(c)))(gl,gl.CULL_FACE),scissor:(globalThis.HaloLocalScene?.glIsEnabled??((g,c)=>g.isEnabled(c)))(gl,gl.SCISSOR_TEST),depthMask:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_WRITEMASK),depthFunc:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_FUNC),blendSrc:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.BLEND_SRC_RGB),blendDst:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.BLEND_DST_RGB),blendSrcA:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.BLEND_SRC_ALPHA),blendDstA:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.BLEND_DST_ALPHA),blendEq:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.BLEND_EQUATION_RGB),blendEqA:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.BLEND_EQUATION_ALPHA)};
   gl.activeTexture(gl.TEXTURE0);const savedTexture=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.TEXTURE_BINDING_2D);
   try{
    // ---- lens flares (1408FB510) ----
    gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.NONE]);gl.viewport(0,0,width,height);
    // z mode 1 (1408A3BA0: test, no write) with quads at z=w=1, which is the reversed-Z near
    // plane (key 0x1D), so every quad passes: equivalent to no depth test. Blend mode 1 = additive.
    gl.disable(gl.DEPTH_TEST);gl.depthMask(false);gl.disable(gl.CULL_FACE);gl.disable(gl.SCISSOR_TEST);gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);gl.blendFunc(gl.ONE,gl.ONE);
    gl.useProgram(this.program);gl.uniform1i(this.uniform(this.program,'source'),0);gl.uniform1f(this.uniform(this.program,'illumExposure'),illumExposure);gl.uniform4f(this.uniform(this.program,'transformedAxes'),1,0,0,1); // 141248670
    for(const s of states){
     const f=s.definition;
     // 1408FB64D: passed/expected clamped to [0,1]; "no occlusion test" (flag 1) forces 1.
     const occlusion=(f.flags&2)?1:(s.haveResult?Math.min(1,Math.max(0,s.passed/s.expected)):0);
     if(!(occlusion>F(.05)))continue;                                                                 // 1408FB678 (0.05 at 1413CE7CC)
     let opacity=occlusion;
     for(let i=0;i<f.reflections.length;i++){
      const r=f.reflections[i];opacity=Halo3LensFlares.opacityStep(f,opacity,occlusion);
      if(!(opacity>F(.0001)))continue;
      const aspect=Halo3LensFlares.aspect(r),center=this.project(view,f.position,1,aspect);if(!center)continue;
      const p=this.reflection(view,f,i,opacity,center,clock);if(!p)continue;
      const q=this.project(view,p.position,p.radius,[p.scaleX*aspect[0],p.scaleY*aspect[1]]);if(!q)continue; // result unchecked natively (1408F96D1): stale outputs are not reproduced
      gl.uniform4f(this.uniform(this.program,'centerRotation'),(r.flags&0x10)?center.x:q.x,(r.flags&0x20)?center.y:q.y,p.rotation,0); // 0x350000, lock X/Y
      gl.uniform4f(this.uniform(this.program,'flareScale'),q.sx,q.sy,view.m00,view.m11);                         // 0x350001
      gl.uniform4f(this.uniform(this.program,'originAndOffsetBounds'),center.x,center.y,r.offsetBounds[0],r.offsetBounds[1]); // 0x350002
      gl.uniform4f(this.uniform(this.program,'tintColor'),p.color[0],p.color[1],p.color[2],1);                   // 0x360001
      gl.uniform1i(this.uniform(this.program,'legacyFlares'),(r.flags>>12)&1);                                     // 0x360002
      const tint=r.tintPower>F(.0001)?r.tintPower:4;                                                           // 1408F9A77 (4 at 1413CE8F8)
      gl.uniform4f(this.uniform(this.program,'modulationFactor'),1-r.modulationFactor,tint,p.brightness,1-r.modulationFactor); // 0x360000, 1408D6E03
      gl.uniform1i(this.uniform(this.program,'srgbView'),r.view==='srgb'?1:0);
      gl.bindTexture(gl.TEXTURE_2D,textures.get(r.texture));
      gl.bindVertexArray(((r.flags>>12)&1)?this.legacyQuad.vao:this.quad.vao);
      gl.drawArrays(gl.TRIANGLE_FAN,0,4);this.status.drawn++;
      // "mirror across flare": second draw with VS bool 0 set (1408F9ACC); the H3EK HLSL keeps the
      // mirror code commented out, so the second pass is the same quad.
      if(r.flags&0x80){gl.drawArrays(gl.TRIANGLE_FAN,0,4);this.status.drawn++;}
     }
    }
    // ---- occlusion_tests (1408FB760) ----
    this.occlusion({view,width,height,depthTexture,depthFunction,fov,clock});
   }finally{
    gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER,saved.fb);gl.viewport(...saved.viewport);gl.useProgram(saved.program);gl.bindVertexArray(saved.vao);gl.bindTexture(gl.TEXTURE_2D,savedTexture);gl.activeTexture(saved.active);
    for(const [cap,on]of[[gl.BLEND,saved.blend],[gl.DEPTH_TEST,saved.depth],[gl.CULL_FACE,saved.cull],[gl.SCISSOR_TEST,saved.scissor]])on?gl.enable(cap):gl.disable(cap);
    gl.depthMask(saved.depthMask);gl.depthFunc(saved.depthFunc);gl.blendFuncSeparate(saved.blendSrc,saved.blendDst,saved.blendSrcA,saved.blendDstA);gl.blendEquationSeparate(saved.blendEq,saved.blendEqA);
   }
   return this.status;
  }
  // Native view (11-24): this frame's flare draws and occlusion boxes without GL, for the host renderer (NativeRenderer
  // DrawLensFlares). Same inputs and math as draw() / occlusion(): per drawn reflection 22 numbers (scene flare index, reflection
  // index, centerRotation xyz, flareScale xyzw, originAndOffsetBounds xyzw, tint rgb, modulationFactor xyz, legacy, mirror);
  // per occlusion test 14 (state index, expected count, the box's four corners). The host's pixel counts come back through
  // hostOcclusion (sequence-matched) and feed the next frame's draw, as native reads the previous frame's query (1408FB648).
  plan({view,width,height,illumExposure,fov,time,tickRate}){
   const draws=[],boxes=[];this.status.drawn=0;this.status.occlusionTests=0;
   if(!view?.viewProjection)return null;
   const states=this.frameStates();if(!states.length)return null;
   const clock=gameTime(Number.isFinite(time)?time:0,tickRate);
   for(const s of states){
    const f=s.definition,occlusion=(f.flags&2)?1:(s.haveResult?Math.min(1,Math.max(0,s.passed/s.expected)):0);
    if(!(occlusion>F(.05)))continue;
    let opacity=occlusion;
    for(let i=0;i<f.reflections.length;i++){
     const r=f.reflections[i];opacity=Halo3LensFlares.opacityStep(f,opacity,occlusion);
     if(!(opacity>F(.0001)))continue;
     const aspect=Halo3LensFlares.aspect(r),center=this.project(view,f.position,1,aspect);if(!center)continue;
     const p=this.reflection(view,f,i,opacity,center,clock);if(!p)continue;
     const q=this.project(view,p.position,p.radius,[p.scaleX*aspect[0],p.scaleY*aspect[1]]);if(!q)continue;
     const tint=r.tintPower>F(.0001)?r.tintPower:4;
     draws.push(s.listIndex,i,(r.flags&0x10)?center.x:q.x,(r.flags&0x20)?center.y:q.y,p.rotation,q.sx,q.sy,view.m00,view.m11,center.x,center.y,r.offsetBounds[0],r.offsetBounds[1],p.color[0],p.color[1],p.color[2],1-r.modulationFactor,tint,p.brightness,(r.flags>>12)&1,(r.flags&0x80)?1:0,0);
     this.status.drawn+=(r.flags&0x80)?2:1;
    }
   }
   const tanRatio=OCCLUSION_TAN/Math.tan(fov*F(.5)),pending=[];pending.list=states;
   states.forEach((s,index)=>{
    const f=s.definition;if(f.flags&2)return;
    const opacity=Halo3LensFlares.opacityStep(f,1,1);if(!(opacity>F(.0001))){pending.push([index,null]);return;}
    const center=this.project(view,f.position,1,[1,1]);if(!center){pending.push([index,null]);return;}
    const k=Math.min(f.reflections.length-1,f.occlusionReflectionIndex);
    const p=k>=0?this.reflection(view,f,k,opacity,center,clock):null;if(!p){pending.push([index,null]);return;}
    const rx=center.sx*.5*width,ry=center.sy*.5*height,inv=1/Math.pow(2,f.occlusionInnerRadiusScale);
    const t=Math.min(1,Math.max(0,(2*rx+2*ry)/600));const s2=(f.flags&0x10)?inv:(1-t)*(1-inv)+inv,R=p.radius*s2;
    const expected=Math.max(1,Math.trunc(Math.min(height*.5,ry*R)*10*Math.min(width*.5,rx*R)*tanRatio*tanRatio));
    const fwd=p.toViewer;let up=unit(cross(fwd,view.left));if(!up||Math.abs(dot(up,fwd))>=.001)up=[0,0,1];
    const left=cross(up,fwd),cos=Math.cos(p.rotation),sin=Math.sin(p.rotation),rotate=(f.flags&1)!==0;
    const offset=f.occlusionOffsetDirection===0?p.toViewer:f.occlusionOffsetDirection===1?f.direction:null;
    boxes.push(index,expected);
    for(const [a,b] of [[-R,-R],[-R,R],[R,R],[R,-R]]){let y=a,z=b;if(rotate){const yy=y*cos-z*sin;z=y*sin+z*cos;y=yy;}for(let j=0;j<3;j++)boxes.push(f.position[j]+y*left[j]+z*up[j]+(offset?offset[j]*f.occlusionOffsetDistance:0));}
    pending.push([index,true,expected]);this.status.occlusionTests++;
   });
   const seq=this.hostSequence=(this.hostSequence|0)+1;(this.hostPending??=new Map()).set(seq,pending);
   for(const key of this.hostPending.keys())if(key<seq-8)this.hostPending.delete(key);
   return {seq,illumExposure,draws,boxes};
  }
  // The host's occlusion results ({seq, passed: [state index, pixel count, ...]}) for an earlier plan: as collectResults.
  hostOcclusion(result){
   const pending=result&&this.hostPending?.get(result.seq);if(!pending)return;this.hostPending.delete(result.seq);
   const passed=new Map();for(let i=0;i+1<(result.passed?.length||0);i+=2)passed.set(result.passed[i],result.passed[i+1]);
   // Returns whether a flare's drawn occlusion changed (preview.js re-presents a paused frame once on that, HaloFrameBoot.represent).
   const visible=s=>s.haveResult?Math.min(1,Math.max(0,s.passed/s.expected)):0;let changed=false;
   for(const [index,drawn,expected] of pending){const s=(pending.list??this.flares)[index];if(!s)continue;const before=visible(s);s.passed=drawn?(passed.get(index)??0):0;if(expected!==undefined)s.expected=expected;s.haveResult=true;
    const after=visible(s);if((before>F(.05))!==(after>F(.05))||(after>F(.05)&&Math.abs(after-before)>.02))changed=true;}
   return changed;
  }
  targets(width,height,depthTexture){
   const gl=this.gl;
   if(!this.occ||this.occ.width!==width||this.occ.height!==height){
    this.disposeTargets();
    const texture=(w,h,internal,format,type)=>{const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,internal,w,h,0,format,type,null);for(const k of[gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.NEAREST);for(const k of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);return t;};
    const fbo=t=>{const f=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,f);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);return f;};
    const occTexture=texture(width,height,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE);
    this.occ={width,height,texture:occTexture,framebuffer:fbo(occTexture),depth:null,levels:[]};
    let w=width,h=height;while(w>1||h>1){w=Math.ceil(w/8);h=Math.ceil(h/8);const t=texture(w,h,gl.RGBA32F,gl.RGBA,gl.FLOAT);this.occ.levels.push({texture:t,framebuffer:fbo(t),width:w,height:h});}
    this.occ.levels.pop();                                   // the last 1x1 level is written into the result row
    const results=texture(MAX_FLARES,1,gl.RGBA32F,gl.RGBA,gl.FLOAT);this.results={texture:results,framebuffer:fbo(results)};
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Lens flare occlusion targets need EXT_color_buffer_float');
    this.pack=gl.createBuffer();gl.bindBuffer(gl.PIXEL_PACK_BUFFER,this.pack);gl.bufferData(gl.PIXEL_PACK_BUFFER,MAX_FLARES*16,gl.STREAM_READ);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);
   }
   if(this.occ.depth!==depthTexture){gl.bindFramebuffer(gl.FRAMEBUFFER,this.occ.framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_STENCIL_ATTACHMENT,gl.TEXTURE_2D,depthTexture,0);if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Lens flare occlusion framebuffer incomplete');this.occ.depth=depthTexture;}
  }
  occlusion({view,width,height,depthTexture,depthFunction,fov,clock}){
   const gl=this.gl;this.targets(width,height,depthTexture);
   const pending=[];pending.list=this.frameList??this.flares;
   gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);gl.disable(gl.SCISSOR_TEST);
   const tanRatio=OCCLUSION_TAN/Math.tan(fov*F(.5));                                                        // 1408F9CC0..D09
   pending.list.forEach((s,index)=>{
    const f=s.definition;if(f.flags&2)return;                                                              // 1408FB843
    // 1408FA910 -> 1408F93E0(occlusion 1, draw=false): one pass, reflection = min(count-1, index) (1408F8E77).
    const opacity=Halo3LensFlares.opacityStep(f,1,1);if(!(opacity>F(.0001))){pending.push([index,null]);return;}
    const center=this.project(view,f.position,1,[1,1]);if(!center){pending.push([index,null]);return;}
    const k=Math.min(f.reflections.length-1,f.occlusionReflectionIndex);
    const p=k>=0?this.reflection(view,f,k,opacity,center,clock):null;if(!p){pending.push([index,null]);return;}
    const rx=center.sx*.5*width,ry=center.sy*.5*height,inv=1/Math.pow(2,f.occlusionInnerRadiusScale);       // 1408F9C04..C60
    const t=Math.min(1,Math.max(0,(2*rx+2*ry)/600));const s2=(f.flags&0x10)?inv:(1-t)*(1-inv)+inv;            // 1408F9C82..CBD
    const R=p.radius*s2;
    const expected=Math.max(1,Math.trunc(Math.min(height*.5,ry*R)*10*Math.min(width*.5,rx*R)*tanRatio*tanRatio)); // 1408F9CF1..D5B
    // Box basis (1408FB910 / 1408F9D99): forward = toward viewer, up = normalize(cross(toward, camera left)),
    // left = cross(up, forward); vertices (0,-a,-b),(0,-a,b),(0,a,b),(0,a,-b) optionally rotated.
    const fwd=p.toViewer;let up=unit(cross(fwd,view.left));if(!up||Math.abs(dot(up,fwd))>=.001)up=[0,0,1]; // 1408FBA56..FBAC4 fallback
    const left=cross(up,fwd),cos=Math.cos(p.rotation),sin=Math.sin(p.rotation),rotate=(f.flags&1)!==0;
    const offset=f.occlusionOffsetDirection===0?p.toViewer:f.occlusionOffsetDirection===1?f.direction:null; // 1408F9E6C
    const corners=[[-R,-R],[-R,R],[R,R],[R,-R]];
    corners.forEach(([a,b],v)=>{let y=a,z=b;if(rotate){const yy=y*cos-z*sin;z=y*sin+z*cos;y=yy;}for(let i=0;i<3;i++)this.boxVertices[v*3+i]=f.position[i]+y*left[i]+z*up[i]+(offset?offset[i]*f.occlusionOffsetDistance:0);});
    // raster with nearer-or-equal test against the scene depth, then exact reduction.
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.occ.framebuffer);gl.drawBuffers([gl.COLOR_ATTACHMENT0]);gl.viewport(0,0,width,height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);gl.depthMask(false);gl.depthFunc(depthFunction);
    gl.useProgram(this.occlusionProgram);gl.uniformMatrix4fv(this.uniform(this.occlusionProgram,'viewProjection'),false,view.viewProjection);
    gl.bindVertexArray(this.boxVao);gl.bindBuffer(gl.ARRAY_BUFFER,this.boxBuffer);gl.bufferSubData(gl.ARRAY_BUFFER,0,this.boxVertices);gl.drawArrays(gl.TRIANGLE_FAN,0,4);
    gl.disable(gl.DEPTH_TEST);gl.useProgram(this.reduceProgram);gl.uniform1i(this.uniform(this.reduceProgram,'source'),0);gl.bindVertexArray(this.emptyVao);
    let source={texture:this.occ.texture,width,height};
    for(const level of [...this.occ.levels,null]){
     const out=level??{framebuffer:this.results.framebuffer,width:1,height:1};
     gl.bindFramebuffer(gl.FRAMEBUFFER,out.framebuffer);if(level)gl.viewport(0,0,level.width,level.height);else gl.viewport(index,0,1,1);
     gl.uniform2i(this.uniform(this.reduceProgram,'outputOrigin'),level?0:index,0);gl.uniform2i(this.uniform(this.reduceProgram,'sourceSize'),source.width,source.height);
     gl.bindTexture(gl.TEXTURE_2D,source.texture);gl.drawArrays(gl.TRIANGLES,0,3);if(level)source=level;
    }
    pending.push([index,true,expected]);this.status.occlusionTests++;
   });
   // One asynchronous readback per frame, consumed by the next frame's draw (native reads the
   // previous frame's query in 1408FB648).
   if(pending.length){gl.bindFramebuffer(gl.FRAMEBUFFER,this.results.framebuffer);gl.readBuffer(gl.COLOR_ATTACHMENT0);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,this.pack);gl.readPixels(0,0,MAX_FLARES,1,gl.RGBA,gl.FLOAT,0);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);
    if(this.fence)gl.deleteSync(this.fence);this.fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);gl.flush();this.pending=pending;}
  }
  collectResults(){
   const gl=this.gl;if(!this.fence)return;
   const status=gl.clientWaitSync(this.fence,0,0);if(status!==gl.ALREADY_SIGNALED&&status!==gl.CONDITION_SATISFIED)return;
   gl.deleteSync(this.fence);this.fence=null;gl.bindBuffer(gl.PIXEL_PACK_BUFFER,this.pack);gl.getBufferSubData(gl.PIXEL_PACK_BUFFER,0,this.resultPixels);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);
   for(const [index,drawn,expected]of this.pending??[]){const s=(this.pending.list??this.flares)[index];if(!s)continue;s.passed=drawn?this.resultPixels[index*4]:0;if(expected!==undefined)s.expected=expected;s.haveResult=true;}
   this.pending=null;
  }
  disposeTargets(){const gl=this.gl;if(this.occ){gl.deleteTexture(this.occ.texture);gl.deleteFramebuffer(this.occ.framebuffer);for(const l of this.occ.levels){gl.deleteTexture(l.texture);gl.deleteFramebuffer(l.framebuffer);}this.occ=null;}if(this.results){gl.deleteTexture(this.results.texture);gl.deleteFramebuffer(this.results.framebuffer);this.results=null;}if(this.pack){gl.deleteBuffer(this.pack);this.pack=null;}if(this.fence){gl.deleteSync(this.fence);this.fence=null;}}
  dispose(){const gl=this.gl;this.disposeTargets();for(const p of [this.program,this.occlusionProgram,this.reduceProgram])gl.deleteProgram(p);for(const q of [this.quad,this.legacyQuad]){gl.deleteVertexArray(q.vao);gl.deleteBuffer(q.buffer);}gl.deleteVertexArray(this.boxVao);gl.deleteBuffer(this.boxBuffer);gl.deleteVertexArray(this.emptyVao);this.flares=[];}
 }
 root.Halo3LensFlares=Halo3LensFlares;if(typeof module!=='undefined'&&module.exports)module.exports=Halo3LensFlares;
})(globalThis);
