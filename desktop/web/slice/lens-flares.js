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
  // No GL: the host draws the flares and runs their occlusion tests from plan() (NativeRenderer DrawLensFlares).
  constructor(){this.status={drawn:0,occlusionTests:0,unsupported:[]};this.flares=[];}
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
  // The host's occlusion results ({seq, passed: [state index, pixel count, ...]}) for an earlier plan.
  hostOcclusion(result){
   const pending=result&&this.hostPending?.get(result.seq);if(!pending)return;this.hostPending.delete(result.seq);
   const passed=new Map();for(let i=0;i+1<(result.passed?.length||0);i+=2)passed.set(result.passed[i],result.passed[i+1]);
   // Returns whether a flare's drawn occlusion changed (preview.js re-presents a paused frame once on that, HaloFrameBoot.represent).
   const visible=s=>s.haveResult?Math.min(1,Math.max(0,s.passed/s.expected)):0;let changed=false;
   for(const [index,drawn,expected] of pending){const s=(pending.list??this.flares)[index];if(!s)continue;const before=visible(s);s.passed=drawn?(passed.get(index)??0):0;if(expected!==undefined)s.expected=expected;s.haveResult=true;
    const after=visible(s);if((before>F(.05))!==(after>F(.05))||(after>F(.05)&&Math.abs(after-before)>.02))changed=true;}
   return changed;
  }
  dispose(){}
 }
 root.Halo3LensFlares=Halo3LensFlares;if(typeof module!=='undefined'&&module.exports)module.exports=Halo3LensFlares;
})(globalThis);
