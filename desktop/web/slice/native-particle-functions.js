// Native compiled property/function layout from function.fx and particle_common.fx.
// UMD keeps the same evaluator available to exporters, particles and equipment.
(function(root){
 'use strict';
 const clamp=x=>Math.max(0,Math.min(1,x)),lerp=(a,b,t)=>a+(b-a)*t,frac=x=>x-Math.floor(x),cache=new WeakMap();
 const vec=p=>p?.Color?[p.Color.Red,p.Color.Green,p.Color.Blue,p.Magnitude??p.Color.Alpha??0]:p;
 function normalizeGpu(raw){
  return {properties:raw.Properties.map(p=>p.MConstantValue!==undefined?[p.MConstantValue,p.MInnardsY.FBitfield,p.MInnardsZ.FBitfield,p.MInnardsW.FBitfield]:vec(p)),
   functions:raw.Functions.map(f=>{if(f.Elements){const v=f.Elements.map(vec);return {type:v[0][0],domain:v[0][1],min:v[0][2],max:v[0][3],flags:v[1][0],excludeMin:v[1][1],excludeMax:v[1][2],innards:v.slice(2).flat()};}return {type:f.FunctionType.FunctionType,domain:f.DomainMax,min:f.RangeMin,max:f.RangeMax,flags:f.Flags,excludeMin:f.ExclusionMin,excludeMax:f.ExclusionMax,innards:f.Innards};}),colors:raw.Colors.map(c=>vec(c).slice(0,3))};
 }
 // evaluate_periodic_internal of the game's function.fx (H3EK function_fx.hlsl_include), types 8 noise, 9 jitter, 10 wander. The
 // noise hashes a single-precision value, so it is rounded the same way. NlParticlePrograms.cs GpuNoise is the same arithmetic.
 function gpuNoise(type,t){
  if(type===8)return frac(Math.fround(Math.fround(Math.pow(2,t))*10000));
  const w=2*Math.PI*t,half=type===10?.5:1,first=type===10?Math.cos(w)*Math.sin(w/2):Math.cos(w/4)*Math.sin(w/2);
  return .5*(first+half*Math.cos(w/7)*Math.cos(4*w)+half*Math.sin(w/4)*Math.cos(7*w))+1;
 }
 function single(f,x){const a=f.innards;
  switch(f.type){case 0:return x;case 1:return a[0];case 4:return a[0]*x+a[1];case 7:case 10:return ((a[0]*x+a[1])*x+a[2])*x+a[3];case 9:return lerp(a[4],a[5],Math.pow(x,a[6]));
   case 2:{let y;switch(a[0]){case 0:y=x;break;case 1:y=Math.sqrt(x);break;case 2:y=Math.sqrt(Math.sqrt(x));break;case 3:y=x*x;break;case 4:y=x*x*x*x;break;case 5:y=Math.cos(2*Math.PI*(x+1));break;case 6:y=1;break;case 7:y=0;break;default:throw Error('native transition '+a[0]);}return lerp(a[4],a[5],y);}
   case 3:{const t=frac(x*a[4]+a[5]);let y;if(a[0]===0)y=1;else if(a[0]===1)y=0;else if(a[0]===2||a[0]===3)y=.5*(Math.cos(2*Math.PI*t)+1);else if(a[0]===4||a[0]===5)y=t<.5?2*t:2-2*t;else if(a[0]===6||a[0]===7||a[0]===11)y=t;else if(a[0]>=8&&a[0]<=10)y=gpuNoise(a[0],t);else throw Error('unverified native periodic '+a[0]);return lerp(a[6],a[7],y);}
   default:throw Error('native compiled function '+f.type);
  }
 }
 function evaluateFunction(gpu,index,input){const x=clamp(input),base=gpu.functions[index];if(!base)throw Error('native function index '+index);let f=base;
  for(let i=0;i<4;i++){const candidate=gpu.functions[index+i];if(candidate&&x<=candidate.domain){f=candidate;break;}}
  let output=single(f,x);if((base.flags&8)&&output>base.excludeMin)output+=base.excludeMax-base.excludeMin;if(base.flags&4)output=clamp(output);return output;
 }
 function evaluateProperty(gpu,index,inputs){const p=gpu.properties[index];if(!p)throw Error('native property '+index);if(p[1]&2097152)return p[0];
  const green=(p[2]>>>17)&31,red=p[1]&31,input=inputs[(p[3]>>>17)&31]??0,range=inputs[(p[1]>>>5)&31]??0;
  const y=red?lerp(evaluateFunction(gpu,green,input),evaluateFunction(gpu,red,input),range):evaluateFunction(gpu,green,input),f=gpu.functions[green];
  let out=lerp(f.min,f.max,y),modifier=p[2]&3,value=inputs[(p[2]>>>2)&31]??0;if(modifier===1)out+=value;else if(modifier===2)out*=value;else if(modifier)throw Error('native modifier '+modifier);return out;
 }
 function mapRange(gpu,index,scalar,vector=false,output){const p=gpu.properties[index],lo=p[3]&7,hi=(p[3]>>>3)&7;if(lo===hi){const a=gpu.colors[lo],out=output||new Array(a.length);for(let j=0;j<a.length;j++)out[j]=a[j];return out;}
  const entry=scalar*(hi-lo)*.99999,interval=Math.floor(clamp(scalar)*(hi-lo)*.99999),t=entry-interval,a=gpu.colors[lo+interval],b=gpu.colors[lo+interval+1];
  const out=output||new Array(a.length);if(!vector){for(let j=0;j<a.length;j++)out[j]=lerp(a[j],b[j],t);return out;}
  const ma=Math.hypot(...a),mb=Math.hypot(...b);if(ma===0||mb===0){for(let j=0;j<a.length;j++)out[j]=lerp(a[j],b[j],t);return out;}
  const cos=Math.max(-.99999,Math.min(.99999,a.reduce((n,v,j)=>n+v*b[j],0)/(ma*mb))),angle=Math.acos(cos),sin=Math.sqrt(1-cos*cos);
  for(let j=0;j<a.length;j++)out[j]=(Math.sin((1-t)*angle)*a[j]+Math.sin(t*angle)*b[j])/sin;return out;
 }
 // CPU transition (tag function opcode 2), retail halo3.dll 0x1801713CC: input clamped to [0,1];
 // type 0 returns it; types 1-7 read the static 8-bit table at 0x1808A0E70 (8 rows x 1024 bytes,
 // row = type) at index round(x*1023-0.1) and blend the next entry by fmodf(x*1023,1), *(1/255).
 // The table equals floor(f(i/1023)*255) for every byte with f = linear, sqrt, sqrt(sqrt), x^2,
 // x^4, 0.5*(1-cos(pi*x)), 1, 0 (verified against the dll bytes; note the CPU cosine row is not the
 // HLSL function_fx.hlsl_include:54-57 cos(2pi*(x+1)), which only the GPU path uses).
 const F=Math.fround,TRANSITION_STEP=F(1/255),TRANSITION_BIAS=F(.1);let transitionTable=null;
 // The table bytes (built once); the host-owned object lighting ships them to the host (slice/native-view-objects.js BLOBS).
 function transitionTableBytes(){
  if(!transitionTable){const fns=[x=>x,Math.sqrt,x=>Math.sqrt(Math.sqrt(x)),x=>x*x,x=>x*x*x*x,x=>.5*(1-Math.cos(Math.PI*x)),()=>1,()=>0];
   transitionTable=new Uint8Array(8192);for(let r=0;r<8;r++)for(let i=0;i<1024;i++)transitionTable[r*1024+i]=Math.floor(fns[r](F(i/1023))*255);}
  return transitionTable;
 }
 function transition(type,input){
  let x=0>input?0:Math.min(1,input);if(type===0)return x;
  if(!(type>=1&&type<=7))throw Error('native transition '+type);
  transitionTableBytes();
  const s=F(x*1023),t=s%1,w=F(s-TRANSITION_BIAS),i=Math.trunc(F(w+(w<0?-.5:.5))),row=type*1024;
  let y=F(transitionTable[row+i]*TRANSITION_STEP);
  if(i!==1023)y=F(F(F(transitionTable[row+i+1]*TRANSITION_STEP)*t)+F(F(1-t)*y));
  return Math.max(y,0)<1?(y>0?y:0):1;
 }
 // ---- c_function_definition evaluation, retail halo3.dll (sha256 b209d845...efb63) ----
 // Header (0x20 bytes): byte opcode, byte flags (1 second/range curve, 4 clamp, 8 exclusion),
 // byte colour count, pad, real min +4, real max +8 (colour count 0) or ARGB colours, exclusion
 // min +0x14 / max +0x18, body size +0x1C; opcode body from +0x20.
 // Periodic table: slice/assets/native-periodic-functions.json (halo3.dll 0x18089DE70, 12 rows).
 let periodicTable=null,periodicTableLoad=null;
 const PERIODIC_ENTRIES=F(36.57143020629883),BYTE_SCALE=F(1/255),EPSILON=F(1e-4);
 function setPeriodicTable(table){if(!(table instanceof Uint8Array)||table.length!==12*1024)throw Error('Native periodic table size');periodicTable=table;}
 function loadPeriodicTable(url){
  periodicTableLoad??=fetch(url).then(r=>{if(!r.ok)throw Error('Native periodic table '+r.status);return r.json();}).then(j=>{
   if(j?.schema!=='halo3-native-periodic-table/v1'||j.dllSha256!=='b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63')throw Error('Native periodic table identity mismatch');
   setPeriodicTable((r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(j.table)));return periodicTable;
  });
  return periodicTableLoad;
 }
 // 0x1801712A8: type 0 returns 1; otherwise fmodf(x*36.5714,1) blends table[row][i], [i+1]
 // (i = round(whole) & 1023); slide rows 6/7 wrap 0.75 -> 0.25 steps through 1.
 function periodic(type,input){
  if(type===0)return 1;
  if(!periodicTable)throw Error('Native periodic table unavailable');
  if(!Number.isInteger(type)||type<0||type>11)throw Error('Native periodic type '+type);
  const s=F(F(input)*PERIODIC_ENTRIES),t=F(s%1),whole=F(s-t),i=Math.trunc(F(whole+(whole>=0?.5:-.5)))&1023,row=type*1024;
  const a=F(periodicTable[row+i]*BYTE_SCALE);let b=F(periodicTable[row+((i+1)&1023)]*BYTE_SCALE);
  if(type===6||type===7){if(a>.75&&b<.25)b=F(b+1);let y=F(F(F(1-t)*a)+F(b*t));if(y>1)y=F(y-1);return y;}
  return F(F(F(1-t)*a)+F(b*t));
 }
 // Base64 definitions are immutable tag values. Reuse their exact decoded bytes
 // across flare/material evaluations; retain live semantics for mutable byte inputs.
 const definitionByteCache=new Map();
 const definitionBytes=data=>{
  if(data instanceof Uint8Array)return data;
  let bytes=definitionByteCache.get(data);if(bytes)return bytes;
  bytes=(r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(data));
  if(definitionByteCache.size>=4096)definitionByteCache.delete(definitionByteCache.keys().next().value);
  definitionByteCache.set(data,bytes);return bytes;
 };
 // maxss/comiss clamp used by 0x18024FA50 key segments and the 0x18025024A colour input (NaN -> 0).
 const unit=v=>{const m=v>0?v:0;return 1>m?m:1;};
 // All consumers of one decoded definition share its view. Coefficients stay
 // live; resize/detach invalidates the view rather than retaining stale bounds.
 const definitionViews=new WeakMap();
 function definitionView(b){
  let entry=definitionViews.get(b);
  if(!entry||entry.length!==b.byteLength||entry.bufferLength!==b.buffer.byteLength){entry={length:b.byteLength,bufferLength:b.buffer.byteLength,view:new DataView(b.buffer,b.byteOffset,b.byteLength)};definitionViews.set(b,entry);}
  return entry.view;
 }
 // 0x18024FA50. Opcode 6 (multi-linear key) has no case in the retail evaluator and yields 0.
 const definitionEvaluators=new WeakMap();
 function definitionCurve(data,input,range){
  const b=definitionBytes(data);let cached=definitionEvaluators.get(b);
  if(!cached||cached.length!==b.byteLength||cached.bufferLength!==b.buffer.byteLength){cached={length:b.byteLength,bufferLength:b.buffer.byteLength,evaluate:compileDefinitionCurve(b)};definitionEvaluators.set(b,cached);}
  return cached.evaluate(input,range);
 }
 // Allocate the decoder and opcode helpers once per definition, not once per
 // particle/material sample. Float32 operation order and live byte reads stay
 // unchanged; invocation inputs are local, including during reentrant coercion.
 function compileDefinitionCurve(b){
  const v=definitionView(b),f=o=>v.getFloat32(o,true);
  const blend=(y,z,r)=>F(y+F(F(z-y)*r));
  const transitionAt=(o,x)=>F(F(transition(b[o],x)*F(f(o+8)-f(o+4)))+f(o+4));
  const periodicAt=(o,x)=>F(F(periodic(b[o],F(F(x*f(o+4))+f(o+8)))*F(f(o+16)-f(o+12)))+f(o+12));
  const keys=(k,s,base,c,x)=>{const a0=unit(F(F(x-f(k))*f(s))),a1=unit(F(F(x-f(k+4))*f(s+4))),a2=unit(F(F(x-f(k+8))*f(s+8)));return F(F(F(F(a0*f(c))+f(base))+F(a1*f(c+4)))+F(a2*f(c+8)));};
  const cubic=(o,x)=>{const x2=F(x*x),x3=F(x2*x);return F(F(F(F(x2*f(o+4))+F(x3*f(o)))+F(x*f(o+8)))+f(o+12));};
  const exponent=(lo,hi,e,x)=>{if(F(Math.abs(e))<EPSILON||e<0&&F(Math.abs(x))<EPSILON)return 1;return F(F(F(Math.pow(x,e))*F(hi-lo))+lo);};
  const signedPow=(p,e)=>p<0?F(-F(Math.pow(F(-p),e))):F(Math.pow(p,e));
  const spline=(c,o,x)=>{const p=signedPow(F(F(x-f(o))/f(o+4)),f(o+8)),p2=F(p*p),p3=F(p2*p);return F(F(F(F(p3*f(c))+F(p2*f(c+4)))+F(p*f(c+8)))+f(c+12));};
  // 0x18024F910 multi-part: first segment whose domain end (+4) >= x; sizes 0x10/0x18/0x24.
  const parts=(o,x)=>{const count=v.getInt32(o,true);let s=o+4,y=0,found=false;
   for(let i=0;i<count;i++){const type=b[s];
    if(!found&&f(s+4)>=x){found=true;
     if(type===4)y=F(F(x*f(s+8))+f(s+12));
     else if(type===7){const x2=F(x*x);y=F(F(F(F(x2*x)*f(s+8))+F(x2*f(s+12)))+F(x*f(s+16)));y=F(y+f(s+20));}
     else if(type===10){const p=signedPow(F(F(x-f(s+24))/f(s+28)),f(s+32)),p2=F(p*p);y=F(F(F(F(p2*p)*f(s+8))+F(p2*f(s+12)))+F(p*f(s+16)));y=F(y+f(s+20));}
     else found=false;}
    s+=type===4?16:type===7?24:36;}
   return {y,end:s};};
  return (input,range)=>{const x=F(input),r=F(range),second=!!(b[1]&1);let y=0;
  switch(b[0]){
   case 0:y=x;break;
   case 1:y=second?r:0;break;
   case 2:y=transitionAt(0x20,x);if(second)y=blend(y,transitionAt(0x2C,x),r);break;
   case 3:y=periodicAt(0x20,x);if(second)y=blend(y,periodicAt(0x34,x),r);break;
   case 4:y=F(F(x*f(0x20))+f(0x24));if(second)y=blend(y,F(F(x*f(0x28))+f(0x2C)),r);break;
   case 5:y=keys(0x44,0x54,0x60,0x64,x);if(second)y=blend(y,keys(0x94,0xA4,0xB0,0xB4,x),r);break;
   case 7:y=cubic(0x20,x);if(second)y=blend(y,cubic(0x30,x),r);break;
   case 8:{const first=parts(0x20,x);y=first.y;if(second)y=blend(y,parts(first.end,x).y,r);break;}
   case 9:y=exponent(f(0x20),f(0x24),f(0x28),x);if(second)y=blend(y,exponent(f(0x2C),f(0x30),f(0x34),x),r);break;
   case 10:y=spline(0x20,0x30,x);if(second)y=blend(y,spline(0x3C,0x4C,x),r);break;
  }
  if((b[1]&8)&&y>f(0x14))y=F(F(f(0x18)-f(0x14))+y);
  if(b[1]&4){y=y>0?y:0;if(F(y-1)>=0)y=1;}
  return y;};
 }
 // 0x1802500E4: colour definitions return y; scalars map clamp(y) (flag 4) onto [min,max].
 function definitionScalar(data,y){const b=definitionBytes(data);if(b[2])return y;const v=definitionView(b),lo=v.getFloat32(4,true),hi=v.getFloat32(8,true);if(b[1]&4)y=unit(y);return F(F(F(hi-lo)*y)+lo);}
 // 0x1802501D0 (packed ARGB, per-byte blend rounded half away from zero) + 0x1802506E0 (RGB / 255).
 // Colours: 1 -> +4; 2 -> +4,+0x10; 3 -> +4,+8,+0x10; 4 -> +4,+8,+0xC,+0x10; 0 -> grey round(y*255).
 const colorOffsets3=[4,8,16],colorOffsets4=[4,8,12,16];
 const colorRound=n=>Math.trunc(F(F((n>=0?1:-1)*.5)+n))&255;
 function mixColor(c0,c1,t){let out=0;for(let k=0;k<32;k+=8)out|=colorRound(F(F(((c0>>>k)&255)*F(1-t))+F(((c1>>>k)&255)*t)))<<k;return out>>>0;}
 function colorSegments(v,y,n,offsets){const s=F(unit(y)*n),fl=F(Math.floor(s));let i=Math.trunc(F(fl+(fl>=0?.5:-.5))),t=F(s-i);if(i>=n){i=n-1;t=1;}return mixColor(v.getUint32(offsets[i],true),v.getUint32(offsets[i+1],true),t);}
 function definitionColor(data,y){
  const b=definitionBytes(data),v=definitionView(b);
  let packed;
  if(b[0]===1&&!((b[1]&1)&&b[2]>1))packed=v.getUint32(4,true);
  else switch(b[2]){
   case 0:{const g=colorRound(F(unit(y)*255));packed=(0xFF000000|g<<16|g<<8|g)>>>0;break;}
   case 1:packed=v.getUint32(4,true);break;
   case 2:packed=mixColor(v.getUint32(4,true),v.getUint32(16,true),unit(y));break;
   case 3:packed=colorSegments(v,y,2,colorOffsets3);break;
   case 4:packed=colorSegments(v,y,3,colorOffsets4);break;
   default:packed=0xFFFFFFFF;
  }
  return [F(((packed>>>16)&255)*BYTE_SCALE),F(((packed>>>8)&255)*BYTE_SCALE),F((packed&255)*BYTE_SCALE)];
 }
 // Render-method animated parameter (render_method_submit). 0x1802892FC: with no object-function
 // callback, or with empty input and range names, x = game_time_get()*seconds_per_tick / time
 // period (0x1800F3378), wrapped by fmodf(x,1) unless the curve is periodic; the range input is 0.
 // Named inputs read object functions (callback) and are not evaluated here.
 function renderMethodTimeInput(data,period,seconds){const b=definitionBytes(data);let x=F(F(seconds)/F(period));if(b[0]!==3)x=F(x%1);return x;}
 // Types: 0 value, 1 colour, 2 scale uniform, 3 scale x, 4 scale y, 5 translation x, 6 translation y,
 // 7 frame index, 8 alpha. 0x1802894B0 evaluates colour through 0x1802506E0, everything else
 // through 0x1802500E4.
 function renderMethodAnimation(data,type,period,seconds){const b=definitionBytes(data),y=definitionCurve(b,renderMethodTimeInput(b,period,seconds),0);return type===1?definitionColor(b,y):definitionScalar(b,y);}
 // 0x1802894B0 routing: the value replaces register components (value .x; colour .xyz; scale
 // uniform .x and .y; scale x .x; scale y .y; translation x .z; translation y .w; alpha .w).
 // Frame index is not routed to a constant (texture frame selection, 0x180289D19).
 function routeRenderMethodAnimation(target,type,value){
  switch(type){case 0:case 3:target[0]=value;break;case 1:target[0]=value[0];target[1]=value[1];target[2]=value[2];break;case 2:target[0]=value;target[1]=value;break;case 4:target[1]=value;break;case 5:target[2]=value;break;case 6:case 8:target[3]=value;break;case 7:break;default:throw Error('Render method animation type '+type);}
  return target;
 }
 // Callers may create a new property wrapper per sample. Share the immutable
 // definition by content so those wrappers also reuse its decoder/evaluator.
 function bytes(property){let b=cache.get(property);if(!b){b=definitionBytes((property.Function||property.MappingFunction).Data);cache.set(property,b);}return b;}
 // Tag curves through the retail evaluator (0x18024FA50, definitionCurve). Callers' inputs stay
 // clamped to [0,1] here as before; the evaluator itself does not clamp its input.
 function evaluateTagProperty(property,inputs,color=false){const enums=property.__enums||{},input=inputs[enums.InputVariable??0]??0,range=inputs[enums.RangeVariable??0]??0,b=bytes(property),y=definitionCurve(b,clamp(input),range);
  // Colour output 0x1802501D0/0x1802506E0; scalar output 0x1802500E4.
  if(color)return definitionColor(b,y);
  let value=definitionScalar(b,y);const modifier=enums.OutputModifier??0,by=inputs[enums.OutputModifierInput??0]??0;if(modifier===1)value+=by;else if(modifier===2)value*=by;else if(modifier)throw Error('native tag modifier '+modifier);return value;
 }
 const api={normalizeGpu,evaluateFunction,evaluateProperty,mapRange,evaluateTagProperty,clamp,transition,periodic,setPeriodicTable,loadPeriodicTable,transitionTableBytes,periodicTableBytes:()=>periodicTable,definitionCurve,definitionScalar,definitionColor,renderMethodTimeInput,renderMethodAnimation,routeRenderMethodAnimation};root.HaloNativeFunctions=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
