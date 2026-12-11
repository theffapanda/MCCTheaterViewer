// Native MCC Halo 3 final-composite reconstruction.
// Evidence: Construct frame 9132, event 19579, pixel shader 28208.
// Inputs are already exposed scene light plus the native bloom result. This
// module does not reconstruct exposure adaptation, materials or bloom generation.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.Halo3FinalComposite=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const clamp=(v,lo=0,hi=1)=>Math.max(lo,Math.min(hi,v));
  const srgbToLinear=v=>v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4);
  const linearToSrgb=v=>v<=.0031308?v*12.92:1.055*Math.pow(v,1/2.4)-.055;
  // Native screen accumulator layout: exposure, hue-left/right, saturation,
  // desaturation, contrast-enhance, gamma-enhance/reduce, RGB filter/floor.
  const screenEffectBase=()=>[0,0,0,0,0,0,0,0,1,1,1,0,0,0];
  // Native simulation update14dca0: age advances once per supplied game
  // update, independently of render-view accumulation. Attachment resolution
  // is supplied by the object system, never inferred from camera proximity.
  function advanceScreenEffect(record,tickDuration,lifetimes,attachmentValid){
    if(!Number.isFinite(record?.age)||!Number.isFinite(tickDuration)||!Array.isArray(lifetimes)||!lifetimes.every(Number.isFinite)||typeof attachmentValid!=='boolean')throw Error('Native screen-effect lifecycle inputs required');
    const age=Math.fround(Math.fround(record.age)+Math.fround(tickDuration));
    const alive=lifetimes.some(v=>Math.fround(v)<=0||Math.fround(v)>=age)&&attachmentValid;
    return {record:{...record,age},alive};
  }
  function accumulateScreenEffect(previous,authored,weight){
    if(previous?.length!==14||authored?.length!==14||![...previous,...authored,weight].every(Number.isFinite))throw Error('Native screen effect values and resolved weight required');
    const f=Math.fround,w=clamp(f(weight)),inverse=f(1-w);
    return previous.map((v,i)=>{v=f(v);const weighted=f(w*f(authored[i]));if(i>=8&&i<=10){const candidate=f(weighted+inverse);return candidate<v?candidate:v;}return v>weighted?v:weighted;});
  }
  function toneCurve(gain,cubicEnabled){
    if(!Number.isFinite(gain)||gain<=0||typeof cubicEnabled!=='boolean')throw Error('Resolved positive native gain and cubic flag required');
    const f=Math.fround,k=f(f(1.4938015937805176)/f(gain));
    return cubicEnabled?[f(f(1.4938015937805176)/k),f(k*f(1.0041494369506836)),f(f(k*0)*k),f(f(f(k*f(-.15000000596046448))*k)*k)]:[65535,k,0,0];
  }
  function compositeParameters(gain,cubicEnabled,screen){
    if(screen?.length!==14||!screen.every(Number.isFinite))throw Error('Resolved native screen accumulator required');
    const f=Math.fround;
    return {toneCurve:toneCurve(gain,cubicEnabled),contrast:clamp(f(f(f(screen[6])+1)-f(screen[7])),f(.01),10),additionalStops:f(screen[0])};
  }
  // Native 0x27ebec evaluates matrix dot products as (z+x)+(w+y).
  // Keep this grouping: conventional sequential sums change float32 results.
  function nativeMatrixProduct(a,b){const f=Math.fround;return a.map(row=>[0,1,2,3].map(j=>f(f(f(row[2]*b[2][j])+f(row[0]*b[0][j]))+f(f(row[3]*b[3][j])+f(row[1]*b[1][j])))));}
  function hueRotation(degrees){
    const f=Math.fround,t=f(1/f(Math.sqrt(2))),u=f(-1/f(Math.sqrt(3))),v=f(Math.sqrt(2)/f(Math.sqrt(3))),identity=[0,0,0,1];
    let m=nativeMatrixProduct([[1,0,0,0],[0,t,t,0],[0,-t,t,0],identity],[[v,0,-u,0],[0,1,0,0],[u,0,v,0],identity]);
    const luminance=j=>f(f(f(f(m[1][j]*f(.715158))+f(m[0][j]*f(.212656)))+f(m[2][j]*f(.0721856)))+m[3][j]);
    const z=luminance(2),x=f(luminance(0)/z),y=f(luminance(1)/z),shear=(x,y)=>[[1,0,x,0],[0,1,y,0],[0,0,1,0],identity];
    m=nativeMatrixProduct(m,shear(x,y));
    const angle=f(f(f(degrees)*f(Math.PI))/180),s=f(Math.sin(angle)),c=f(Math.cos(angle));
    m=nativeMatrixProduct(m,[[c,s,0,0],[-s,c,0,0],[0,0,1,0],identity]);
    m=nativeMatrixProduct(m,shear(-x,-y));
    m=nativeMatrixProduct(m,[[v,0,u,0],[0,1,0,0],[-u,0,v,0],identity]);
    return nativeMatrixProduct(m,[[1,0,0,0],[0,t,-t,0],[0,t,t,0],identity]);
  }
  function hueColumns(controls,screen){
    if(controls?.length!==5||screen?.length!==14||![...controls,...screen].every(Number.isFinite))throw Error('Native hue/saturation/filter controls and screen accumulator required');
    const f=Math.fround;let hue=f(f(f(screen[2])-f(screen[1]))+f(controls[0]))%360;if(hue<0)hue=f(hue+360);
    const saturation=clamp(f(f(f(screen[3])-f(screen[4]))+f(controls[1])),-10,10),a=f(f(screen[5])*f(screen[5])),gain=f(f(a*10)+1);
    const filter=controls.slice(2).map((x,i)=>f(f(clamp(f(x))*f(screen[8+i]))*gain));
    const affine=[[filter[0],0,0,0],[0,filter[1],0,0],[0,0,filter[2],0],[f(-f(screen[11])-a),f(-f(screen[12])-a),f(-f(screen[13])-a),1]];
    const weights=[.21265600621700287,.7151579856872559,.07218559831380844],s=weights.map((w,i)=>[0,1,2,3].map(j=>j===3?0:f((1-saturation)*w+(i===j?saturation:0))));s.push([0,0,0,1]);
    const m=nativeMatrixProduct(nativeMatrixProduct(s,affine),hueRotation(hue));
    return [0,1,2].map(j=>m.map(row=>row[j]));
  }
  function rgbToHsl(rgb){
    const f=Math.fround,[r,g,b]=rgb.map(f),hi=Math.max(b,Math.max(g,r)),lo=Math.min(b,Math.min(g,r)),delta=f(hi-lo),sum=f(lo+hi),l=f(sum*.5);
    if(Math.abs(delta)<f(1e-6))return [0,0,l];
    const s=f(delta/(l<=.5?sum:f(f(2-hi)-lo))),rr=f(f(hi-r)/delta),gg=f(f(hi-g)/delta),bb=f(f(hi-b)/delta);
    let h=f((r===hi?f(bb-gg):g===hi?f(f(rr+2)-bb):f(f(gg+4)-rr))*60);if(h<0)h=f(h+360);return [h,s,l];
  }
  function hslToRgb(hsl){
    const f=Math.fround,[h,s,l]=hsl.map(f),q=l<=.5?f(f(s+1)*l):f(f(l+s)-f(l*s)),p=f(f(l+l)-q);
    if(Math.abs(s)<f(1e-6))return [l,l,l];
    const channel=angle=>{if(angle>360)angle=f(angle-360);else if(angle<0)angle=f(angle+360);return angle<60?f(f(f(f(q-p)*angle)/60)+p):angle<180?q:angle<240?f(f(f(f(q-p)*f(240-angle))/60)+p):p;};
    return [channel(f(h+120)),channel(h),channel(f(h-120))];
  }
  function prepareColorBalance(values){
    if(values?.length!==9||!values.every(Number.isFinite))throw Error('Native shadows/midtones/highlights required');
    const f=Math.fround,v=values.map(f),gamma=[0,0,0],low=[0,0,0],high=[0,0,0];
    for(let i=0;i<3;i++){const mid=v[3+i],own=f(mid*f(mid<0?.7:.8)),other=f(mid*f(mid<0?.8:.7));for(let j=0;j<3;j++){gamma[j]=j===i?f(gamma[j]+own):f(gamma[j]-other);const shadow=v[i];if(shadow>0){if(j===i)low[j]=f(low[j]+shadow);}else if(j!==i)low[j]=f(low[j]-shadow);const highlight=v[6+i];if(highlight>0){if(j===i)high[j]=f(high[j]+f(highlight*f(1.2)));}else if(j!==i)high[j]=f(high[j]-highlight);}}
    const hsl=rgbToHsl(low);hsl[0]=f(hsl[0]+(hsl[0]>180?-180:180));const floor=hslToRgb(hsl).map(x=>f(x*f(.333)));
    return gamma.map((x,i)=>[floor[i],f(x+1),Math.max(f(1-high[i]),f(.001))]);
  }
  function selectiveColor(rgb,values){
    if(values?.length!==36||!values.every(Number.isFinite))throw Error('Native nine CMYK corrections required');
    const f=Math.fround,[r,g,b]=rgb,w=new Array(9).fill(0);
    if(r>g&&g>b){w[0]=f(r-g);w[1]=f(g-b);}else if(g>r&&r>b){w[2]=f(g-r);w[1]=f(r-b);}else if(g>b&&b>r){w[2]=f(g-b);w[3]=f(b-r);}else if(b>g&&g>r){w[4]=f(b-g);w[3]=f(g-r);}else if(b>r&&r>g){w[4]=f(b-r);w[5]=f(r-g);}else if(r>b&&b>g){w[0]=f(r-b);w[5]=f(b-g);}
    const lum=f(f(f(f(r*f(.24))+f(g*f(.686)))+f(b*f(.075)))*f(.94117)),x=f(f(lum*f(.3))/f(.4));
    const white=Math.max(0,f(f(f(f(1-x)*x)/f(1.1881000995635986))-f(.15))),black=Math.max(0,f(f(f(f(Math.abs(f(f(.94117)-lum))*f(.175))/f(.567))/f(.9801000356674194))-f(.225))),neutral=Math.max(0,f(f(f(f(f(1-f(Math.abs(f(f(.470585)-lum))/f(.94117)))*f(.19))/f(.567))/f(.4899999797344208))-f(.115)));
    w[6]=f(f(white*f(3.6))/f(white+1));w[7]=f(f(neutral+neutral)/f(neutral+1));w[8]=f(f(black*f(1.8))/f(black+1));
    const c=rgb.map(v=>f(1-v)),k=f(Math.min(c[2],Math.min(c[1],Math.min(c[0],1)))*.5),cmyk=[...c.map(v=>k<1?f(f(v-k)/f(1-k)):0),k];
    for(let i=0;i<9;i++){for(let j=0;j<3;j++)cmyk[j]=f(cmyk[j]+f(w[i]*f(values[i*4+j])));const black=f(values[i*4+3]),delta=f(f(w[i]*(black<0?2:1))*black);cmyk[3]=f(cmyk[3]+f(delta+delta));}
    for(let i=0;i<4;i++)cmyk[i]=clamp(cmyk[i]);return cmyk.slice(0,3).map(v=>f(1-(cmyk[3]<1?f(f(f(1-cmyk[3])*v)+cmyk[3]):1)));
  }
  function gradingCurve(encoded){
    const bytes=typeof encoded==='string'?(r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(encoded)):encoded;
    if(!(bytes instanceof Uint8Array))throw Error('Native curve bytes required');if(!bytes.length)return ()=>0;
    const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),F=o=>data.getFloat32(o,true),I=o=>data.getInt32(o,true),f=Math.fround,op=bytes[0],flags=bytes[1];
    if(bytes.length<32||![0,1,4,7,8,9,10].includes(op))throw Error('Unsupported native grading curve opcode '+op);
    const polynomial=(o,x)=>{const x2=f(x*x),x3=f(x2*x);return f(f(f(f(x3*F(o))+f(x2*F(o+4)))+f(x*F(o+8)))+F(o+12));};
    const warped=(o,x)=>{const v=f(f(x-F(o+16))/F(o+20)),power=f(Math.pow(Math.abs(v),F(o+24)));return polynomial(o,v<0?-power:power);};
    const spline=(o,x)=>{const count=I(o);if(count<0||count>256)throw Error('Invalid native spline count');let cursor=o+4,result=0,found=false;for(let i=0;i<count;i++){const type=bytes[cursor],size=type===4?16:type===7?24:type===10?36:0;if(!size||cursor+size>bytes.length)throw Error('Invalid native spline segment');if(!found&&x<=F(cursor+4)){result=type===4?f(f(x*F(cursor+8))+F(cursor+12)):type===7?polynomial(cursor+8,x):warped(cursor+8,x);found=true;}cursor+=size;}return [result,cursor];};
    return input=>{const x=f(input);let y=0,second=null;
      if(op===0)y=x;else if(op===1)y=flags&1?1:0;
      else if(op===4){y=f(f(x*F(32))+F(36));if(flags&1)second=f(f(x*F(40))+F(44));}
      else if(op===7){y=polynomial(32,x);if(flags&1)second=polynomial(48,x);}
      else if(op===8){const result=spline(32,x);y=result[0];if(flags&1)second=spline(result[1],x)[0];}
      else if(op===9){const power=o=>Math.abs(F(o+8))<f(.0001)||(F(o+8)<0&&Math.abs(x)<f(.0001))?1:f(f(f(Math.pow(x,F(o+8)))*f(F(o+4)-F(o)))+F(o));y=power(32);if(flags&1)second=power(44);}
      else if(op===10){y=warped(32,x);if(flags&1)second=warped(60,x);}
      if(second!==null)y=f(y+f(second-y)); // Native grading passes random/range input1.
      if((flags&8)&&y>F(20))y=f(f(F(24)-F(20))+y);if(flags&4)y=clamp(y);
      if(bytes[2]===0)y=f(f(f(F(8)-F(4))*y)+F(4));if(!Number.isFinite(y))throw Error('Nonfinite native curve result');return y;
    };
  }
  function gradingPixel(rgb,grading,balance,curves){
    const f=Math.fround,blocks=grading.blocks,first=name=>{const e=blocks[name]?.[0];return e?.flags?e:null;};let c=rgb.map(f);
    // Unsupported authored operations fail explicitly; never silently replace
    // active native curves or color corrections with an identity transform.
    if(curves)c=c.map((v,i)=>curves[i](v));
    const bc=first('brightnessContrast');if(bc){const[b,k]=bc.values.map(f);c=c.map(x=>{x=b<0?f(f(b+1)*x):f(f(f(1-x)*b)+x);return f(f(f(k+1)*f(x-.5))+.5);});}
    if(balance)c=c.map((x,i)=>{const[low,gamma,high]=balance[i],span=f(high-low);x=f(x-low);if(Math.abs(span)>=f(1e-6))x=f(x/span);x=clamp(x);return Math.abs(gamma)>=f(1e-6)?f(Math.pow(x,f(1/gamma))):x;});
    let [h,s,l]=rgbToHsl(c);const hslv=first('hslv');if(hslv){const [dh,ds,dl,v]=hslv.values.map(f);h=f(h+dh);s=Math.max(0,f(s+ds));const threshold=h>=25.5&&h<=127.5?f(.9):f(.55),coefficient=s>threshold?f(.1):f(.48);s=f(s*f(f(coefficient*v)+1));l=f(l+dl);}
    const colorize=first('colorize');if(colorize){const[blend,th,ts,q]=colorize.values.map(f),inverse=f(1-blend);h=f(f(f(h-th)*inverse)+th);s=f(f(f(s-ts)*inverse)+ts);let mean=f(f(f(c[1]+c[0])+c[2])*f(.333));if(q>0)mean=f(f(f(1-q)*mean)+q);else if(q<0)mean=f(f(q+1)*mean);l=f(f(f(l-mean)*inverse)+mean);}
    c=hslToRgb([h,s,l]);const selective=first('selectiveColor');if(selective)c=selectiveColor(c,selective.values);return c.map(x=>clamp(x));
  }
  // Native 2a7b94 resource transition, before LUT evaluation. Resource pairs
  // are opaque identities; readiness and frame cadence belong to the caller.
  function gradingTransition(state,changed){
    if(typeof changed!=='boolean'||!['cachedEnabled','requestedEnabled','dirty'].every(k=>typeof state[k]==='boolean')||!Number.isFinite(state.blend)||state.resourcePairs?.length!==3||state.resourcePairs.some(p=>p.length!==2))throw Error('Explicit native grading lifecycle state required');
    const next={...state,resourcePairs:state.resourcePairs.map(p=>p.slice())};
    if(!state.dirty&&!changed&&state.cachedEnabled===state.requestedEnabled)return {state:next,generate:false,swapped:false};
    const swapped=!state.dirty;
    if(swapped){next.resourcePairs=next.resourcePairs.map(p=>[p[1],p[0]]);next.blend=Math.fround(1-Math.fround(state.blend));}
    if(state.cachedEnabled!==state.requestedEnabled){next.blend=1;next.cachedEnabled=state.requestedEnabled;}
    next.dirty=false;return {state:next,generate:true,swapped};
  }
  function resolveGrading(layers){
    if(layers?.length!==4||!layers[0]?.grading)throw Error('Four native grading layers required');
    let selected=layers[0];for(let i=1;i<4;i++){if(!(selected.grading.flags&1))break;if(layers[i]){if(!layers[i].grading)throw Error('Native grading layer payload missing');selected=layers[i];}}
    if(typeof selected.raw!=='string')throw Error('Native grading header bytes required');
    const bytes=atob(selected.raw);if(bytes.length<0x144)throw Error('Truncated native camera tag');
    return {payload:selected.grading,header:btoa(bytes.slice(0xf4,0x144))};
  }
  // RVA f3378 reads game ticks, not wall time. The clock is engine-global,
  // shared across views; its first use initializes the previous timestamp.
  function gradingClock(clock,time){
    if(typeof clock?.initialized!=='boolean'||!Number.isFinite(clock.lastSeconds)||typeof time?.active!=='boolean'||!Number.isInteger(time.ticks)||time.ticks< -2147483648||time.ticks>2147483647||!Number.isFinite(time.tickDuration))throw Error('Native shared grading clock and game-time state required');
    const seconds=time.active?Math.fround(Math.fround(time.ticks)*Math.fround(time.tickDuration)):0;
    const elapsedSeconds=Math.max(0,Math.fround(seconds-(clock.initialized?Math.fround(clock.lastSeconds):seconds)));
    return {clock:{initialized:true,lastSeconds:seconds},elapsedSeconds};
  }
  function updateGrading(checkpoint,layers,elapsedSeconds){
    if(checkpoint?.volumes?.length!==2||typeof checkpoint.header!=='string'||!(elapsedSeconds===null||Number.isFinite(elapsedSeconds)))throw Error('Native grading checkpoint and explicit clock event required');
    const selected=resolveGrading(layers),transition=gradingTransition(checkpoint.lifecycle,selected.header!==checkpoint.header);
    let volumes=checkpoint.volumes.slice();if(transition.swapped)volumes.reverse();
    if(transition.generate)volumes[1]={payload:selected.payload,enabled:transition.state.requestedEnabled};
    if(elapsedSeconds!==null)transition.state.blend=advanceGradingBlend(transition.state.blend,elapsedSeconds,selected.payload.blendTime);
    return {header:selected.header,lifecycle:transition.state,volumes,blend:transition.state.blend,generated:transition.generate};
  }
  function gradingVolume(grading,enabled){
    if(grading?.schema!=='mcc-camera-grading/v1'||!grading.blocks||typeof enabled!=='boolean')throw Error('Resolved native grading payload/enable required');
    if(!enabled||!(grading.flags&2))return neutralGrading();
    const out=new Uint8Array(16*16*16*4),entry=grading.blocks.colorBalance?.[0],balance=entry?.flags?prepareColorBalance(entry.values):null,curve=grading.blocks.curves?.[0],curves=curve?.flags?[0,1,2].map(i=>gradingCurve(curve.curves[curve.mode===1?0:i+1])):null;
    for(let b=0;b<16;b++)for(let g=0;g<16;g++)for(let r=0;r<16;r++){const c=gradingPixel([r/16,g/16,b/16],grading,balance,curves),o=4*(r+16*(g+16*b));for(let j=0;j<3;j++)out[o+j]=Math.trunc(Math.fround(c[j]*255));}
    return out;
  }
  // Native 0x287ddb..0x287e1a. elapsedSeconds is the native clock delta,
  // not simulation ticks. LUT replacement/swap must be resolved by the caller.
  function advanceGradingBlend(previous,elapsedSeconds,transitionSeconds){
    if(![previous,elapsedSeconds,transitionSeconds].every(Number.isFinite))throw Error('Finite native grading clock/state required');
    const f=Math.fround;
    return Math.min(1,f(f(previous)+f(Math.max(0,f(elapsedSeconds))/Math.max(f(1e-12),f(transitionSeconds)))));
  }
  // The captured no-curve volume samples i/16, truncates to UNORM8, and
  // stores zero alpha. An endpoint-inclusive i/15 identity LUT is different.
  // Use only when camera-FX resolution has selected the no-curve state.
  function neutralGrading(){
    const rgba=new Uint8Array(16*16*16*4);
    for(let z=0;z<16;z++)for(let y=0;y<16;y++)for(let x=0;x<16;x++){
      const o=4*(x+16*(y+16*z));rgba[o]=Math.floor(x*255/16);rgba[o+1]=Math.floor(y*255/16);rgba[o+2]=Math.floor(z*255/16);
    }
    return rgba;
  }
  function sampleLut(bytes,rgb,size=16){
    // Native volumes are BGRA8_UNORM, x fastest, then y, then z. Texture
    // coordinates are color*(15/16)+(.5/16), placing endpoints at texel centers.
    const p=rgb.map(v=>clamp(v)*(size-1)),i=p.map(Math.floor),f=p.map((v,k)=>v-i[k]);
    const out=[0,0,0];
    for(let z=0;z<2;z++)for(let y=0;y<2;y++)for(let x=0;x<2;x++){
      const w=(x?f[0]:1-f[0])*(y?f[1]:1-f[1])*(z?f[2]:1-f[2]);
      const o=4*(Math.min(i[0]+x,size-1)+size*(Math.min(i[1]+y,size-1)+size*Math.min(i[2]+z,size-1)));
      for(let c=0;c<3;c++)out[c]+=w*bytes[o+2-c]/255;
    }
    return out;
  }
  function evaluate(scene,bloom,p,lut0,lut1){
    const added=scene.map((v,i)=>v+bloom[i]);
    let c=p.hueColumns.map(col=>col[0]*added[0]+col[1]*added[1]+col[2]*added[2]+col[3]);
    const l=.333*(c[0]+c[1]+c[2]);
    if(l>0){const scale=Math.pow(l,p.contrast)/l;c=c.map(v=>v*scale);}
    const [cap,linear,quadratic,cubic]=p.toneCurve;
    c=c.map(v=>{v=Math.min(v,cap);return ((v*cubic+quadratic)*v+linear)*v;});
    const a=sampleLut(lut0,c),b=sampleLut(lut1,c);
    c=a.map((v,i)=>v+(b[i]-v)*p.gradingBlend);
    return [...c,Math.sqrt(c[0]*.299+c[1]*.587+c[2]*.114)];
  }
  const fragment=`#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
in vec2 uv;
out vec4 color;
uniform sampler2D sceneTexture;
uniform sampler2D bloomTexture;
uniform sampler3D grading0;
uniform sampler3D grading1;
uniform vec4 hueColumns[3];
uniform float contrast;
uniform vec4 toneCurve;
uniform vec4 bloomTransform;
uniform float gradingBlend;
// Set true only for an UNORM/default target requiring explicit sRGB encoding.
// Leave false when a linear intermediate or hardware sRGB target is bound.
uniform bool encodeSrgb;
// Native alpha is luminance metadata, not presentation opacity. Preserve it
// for intermediate/native comparisons; an ordinary window must be opaque.
uniform bool presentationOpaque;
vec3 toSrgb(vec3 c){return mix(1.055*pow(max(c,vec3(0.)),vec3(1./2.4))-.055,12.92*c,lessThanEqual(c,vec3(.0031308)));}
void main(){
 vec3 c=texture(sceneTexture,uv).rgb+texture(bloomTexture,uv*bloomTransform.xy+bloomTransform.zw).rgb;
 c=vec3(dot(vec4(c,1.),hueColumns[0]),dot(vec4(c,1.),hueColumns[1]),dot(vec4(c,1.),hueColumns[2]));
 float l=dot(c,vec3(.333));if(l>0.)c*=pow(l,contrast)/l;
 c=min(c,vec3(toneCurve.x));c=((c*toneCurve.w+toneCurve.z)*c+toneCurve.y)*c;
 vec3 coord=c*.9375+.03125;
 c=mix(texture(grading0,coord).rgb,texture(grading1,coord).rgb,gradingBlend);
 float a=sqrt(dot(c,vec3(.299,.587,.114)));
 color=vec4(encodeSrgb?toSrgb(c):c,presentationOpaque?1.:a);
}`;
  return {srgbToLinear,linearToSrgb,screenEffectBase,advanceScreenEffect,accumulateScreenEffect,toneCurve,compositeParameters,hueColumns,rgbToHsl,hslToRgb,gradingTransition,resolveGrading,gradingClock,updateGrading,gradingVolume,advanceGradingBlend,neutralGrading,sampleLut,evaluate,fragment};
});
