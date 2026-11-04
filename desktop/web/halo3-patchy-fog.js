/* Native Halo 3 patchy fog (D-7). Evidence: .local-smoke/fidelity-agents/fog-weather/findings.md.
 * Wired by local-scene.js drawNative (drawPatchyFog); sky inputs come from scene.atmosphere.controls.patchyFog
 * (extractor AtmosphereData.cs). Scenes extracted before that field existed draw no patchy fog.
 *
 * CPU frame state: halo3_tag_test 1408FC2E0 (body 1408FC37E..1408FD41E), shipped halo3.dll 18029CF98
 * (caller 1802842B4: state = view+0x2D4, camera = view+8, z_near = camera+0x64).
 * Pixel math: H3EK tags\shaders\patchy_fog_hlsl.hlsl_include (ported 1:1 below).
 * Every constant/operation below cites the instruction range it reproduces; nothing is tuned.
 *
 * Inputs the caller must resolve (see findings.md "D-7 integration"):
 *   camera: {position[3], forward[3], up[3], near, viewProjection (column-major world->clip, GL ndc),
 *            projection: {p00, p11, p20, p21} = D3D row-vector projection terms (x scale, y scale, off-centre)}
 *   dt:     frame game-time delta in seconds (halo3.dll 1846BBA20 <- [tls+0x348]+0x0C at 180185B6F)
 *   sky:    {hasFogBitmap, textureRepeatRate, distanceBetweenSheets, depthFadeFactor}   (skya +0x04/+0x14/+0x18/+0x1C)
 *   blend:  Halo3PatchyFog.blend(settings, weights) -> blended atmosphere state fields used here
 *   atmosphere: the 28-float atmosphere constant vector (c0..c5, extra) the viewer already builds with
 *               LocalScene.atmosphereBlendConstants -- natively the same 1405F6ED0 values (PatchyFogPS 3F0005..3F000B).
 */
(function(root){'use strict';
const f=Math.fround;
const SLOTS=100,SHEETS=8; // halo3.dll 18029DB0A: cmp esi,8 (tag_test global 14188CFC8 = 8)

// patchy fog state constructor: tag_test 1408FBE30 (all zero; prev forward/up = *15A04F8 = (0,0,0)).
function createState(){return {position:[0,0,0],forward:[0,0,0],up:[0,0,0],angle:0,start:0,offset:0,counter:0,slotU:new Float32Array(SLOTS),slotV:new Float32Array(SLOTS)};}

// Blended per-frame atmosphere state (tag_test 1405F4550 accumulate, 1405F5DB0 driver; halo3.dll 1801C5xxx).
// Only settings with flag bit 0 (Enable Atmosphere) accumulate; patchy fields only when flag bit 2 (Patchy Fog).
function blend(settings,weights){
  const out={enabled:false,seaLevel:0,density:0,fullHeight:0,halfHeight:0,wind:[0,0,0]};
  settings.forEach((s,i)=>{const w=f(weights[i]||0);if(!(s.flags&1))return;if(w>0)out.enabled=true;
    out.seaLevel=f(out.seaLevel+f(w*s.seaLevel));                         // state+0x58 <- setting+0x20
    if(s.flags&4){out.density=f(out.density+f(w*s.sheetDensity));          // +0x64 <- +0x74
      out.fullHeight=f(out.fullHeight+f(w*s.fullIntensityHeight));        // +0x68 <- +0x78
      out.halfHeight=f(out.halfHeight+f(w*s.halfIntensityHeight));        // +0x6C <- +0x7C
      for(let k=0;k<3;k++)out.wind[k]=f(out.wind[k]+f(w*s.wind[k]));}});  // +0x70..78 <- +0x80..88
  return out;
}

const dot=(a,b)=>f(f(f(a[0]*b[0])+f(a[1]*b[1]))+f(a[2]*b[2]));
const cross=(a,b)=>[f(f(a[1]*b[2])-f(a[2]*b[1])),f(f(a[2]*b[0])-f(a[0]*b[2])),f(f(a[0]*b[1])-f(a[1]*b[0]))];

// 14041DFF0: real_matrix3x3 (rows forward,left,up) -> quaternion (x,y,z,w).
function quaternion(m){
  const q=[0,0,0,0],t=f(f(m[0][0]+m[1][1])+m[2][2]);
  if(t>0){const w=f(f(Math.sqrt(f(t+1)))*.5),s=f(.25/w);q[3]=w;q[0]=f(f(m[1][2]-m[2][1])*s);q[1]=f(f(m[2][0]-m[0][2])*s);q[2]=f(f(m[0][1]-m[1][0])*s);}
  else{let i=m[1][1]>m[0][0]?1:0;if(m[2][2]>m[i][i])i=2;const j=(i+1)%3,k=(i+2)%3;
    q[i]=f(f(Math.sqrt(f(f(f(m[i][i]-m[j][j])-m[k][k])+1)))*.5);const s=f(.25/q[i]);
    q[3]=f(f(m[j][k]-m[k][j])*s);q[j]=f(f(m[j][i]+m[i][j])*s);q[k]=f(f(m[k][i]+m[i][k])*s);}
  return q; // sign canonicalisation at 14041E1E7 does not change the quadratic euler terms below
}
// 1402F0BC0: quaternion -> {yaw (about up), roll (about forward), pitch (about left)}.
function euler(q){
  const [x,y,z,w]=q,yaw=Math.atan2(f(2*f(f(y*x)+f(z*w))),f(f(f(f(x*x)-f(y*y))-f(z*z))+f(w*w)));
  const roll=Math.atan2(f(2*f(f(y*z)+f(w*x))),f(f(f(z*z)-f(f(y*y)+f(x*x)))+f(w*w)));
  const n=f(f(f(f(y*y)+f(x*x))+f(z*z))+f(w*w));let pitch=0;
  if(n!==0){let a=f(f(f(f(x*z)-f(y*w))*-2)/n);a=Math.max(-1,Math.min(1,a));pitch=Math.asin(a);}
  return {yaw:f(yaw),roll:f(roll),pitch:f(pitch)};
}
const roundHalfUp=v=>Math.trunc(v+.5); // cvtss2sd + 0.5 (140FF1CB0) + cvttsd2si

// One rendered frame. Mutates state only when the pass draws (native gate precedes every state write).
// Returns null when native would skip the pass, else the PatchyFogPS / PatchyFogSheetPS constants.
function frame(state,{camera,dt,sky,blended}){
  // Gate: 18029D034..18029D064 / 1408FC341..1408FC371.
  if(!blended.enabled||!sky.hasFogBitmap||!(blended.density>.001))return null;
  const F=camera.forward.map(f),U=camera.up.map(f),P=camera.position.map(f),s=f(sky.distanceBetweenSheets),near=f(camera.near);
  // Rotation since the previous drawn frame (1408FC4B4..1408FC676; halo3.dll helper 18029CDC8).
  const pF=state.forward,pU=state.up,pL=cross(pU,pF);
  const fr=[dot(F,pF),dot(F,pL),dot(F,pU)],ur=[dot(U,pF),dot(U,pL),dot(U,pU)],lr=cross(ur,fr);
  const {yaw,roll,pitch}=euler(quaternion([fr,lr,ur]));
  state.angle=f(state.angle-roll);                       // +0x24 -= roll
  const Y=f(-yaw),Pt=f(-pitch);                          // [rsp+64] = -yaw, [rsp+60] = -pitch
  // Translation relative to the wind-advected fog (1408FC814..1408FC92D): d = cam - prev - dt*wind.
  const negDt=f(-dt),d=[0,1,2].map(k=>f(f(P[k]-state.position[k])+f(negDt*blended.wind[k])));
  const R=cross(F,U),Ud=dot(U,d),Rd=dot(R,d),Fd=dot(F,d);
  // Sheet offset kept in [near, near+s] (1408FC91F..1408FC9CA; 18029D32E..18029D3D1).
  let off=f(state.offset-Fd),counter=state.counter;
  if(near>off){const k=Math.ceil(f(f(near-off)/s));off=f(f(s*k)+off);counter=counter+roundHalfUp(k);counter=counter%100;}
  else if(off>f(s+near)){const k=Math.floor(f(f(off-near)/s));off=f(off-f(s*k));counter=counter-roundHalfUp(k);counter=counter%100;} // C remainder (may be negative)
  state.offset=off;state.counter=counter;
  // Skipped sheets / first-sheet fade (1408FC9CD..1408FCA1F). state.start (+0x28) is only ever zeroed.
  const skip=off<state.start?Math.trunc(Math.ceil(f(f(state.start-off)/s))):0;
  let x=f(f(f(f(skip*s)+off)-Math.max(near,state.start))/s);if(x>1)x=1;
  const c=f(Math.cos(state.angle)),sn=f(Math.sin(state.angle));
  const density=f(blended.density),datum=f(blended.seaLevel);
  const out={
    texcoordBasis:[c,sn,-sn,c],                                                       // 3F0001
    attenuation:[f(f(blended.fullHeight)+datum),                                      // 3F0002.x = full + datum (+0x68 + +0x58)
      blended.halfHeight===blended.fullHeight?10000:f(.693147/f(f(blended.halfHeight)-f(blended.fullHeight))), // .y (10000 = 140FF1CC8)
      f(sky.depthFadeFactor),s],                                                      // .z, .w
    eye:[P[0],P[1],P[2],1],                                                           // 3F0003
    fade0:[f(density*x),density,density,density],                                     // 400000 (18029D6A4..)
    fade1:[density,density,density,f(density*f(1-x))],                                // 400001
    depths0:[0,1,2,3].map(k=>f(f(s*k)+off)),depths1:[4,5,6,7].map(k=>f(f(s*k)+off)),  // 400002/400003
    transforms:[]};                                                                   // 400004..400007+4
  // Per-sheet texture transforms (1408FCF10..1408FD167; 18029D8E5..18029DB0D).
  const T=f(f(sky.textureRepeatRate)/6.283185),hx=f(Math.atan(f(1/f(camera.projection.p00)))),hy=f(Math.atan(f(1/f(camera.projection.p11))));
  for(let n=0;n<SHEETS;n++){const i=skip+n;
    const slot=((counter+i)>>>0)%100,h=(slot*77)%100;                                   // unsigned mul 51EB851F; *0x4D mod 100
    const r=f(f(f(i*s)+off)/s);
    const du=f(f(f(f(Rd/s)*c)+f(f(Ud/s)*-sn))+state.slotU[slot]);
    state.slotU[slot]=f(f(f(f(r*Y)*c)+f(f(r*Pt)*-sn))+du);
    const dv=f(f(f(f(Ud/s)*c)+f(f(Rd/s)*sn))+state.slotV[slot]);
    state.slotV[slot]=f(dv+f(f(f(r*Pt)*c)+f(f(r*Y)*sn)));
    const halfU=f(f(T*hx)*r),halfV=f(f(T*hy)*r);
    const cx=f(f(f(f(camera.projection.p20*c)*halfU)+f(f(camera.projection.p21*-sn)*halfV))+f(T*state.slotU[slot]));
    const cy=f(f(f(f(camera.projection.p20*sn)*halfU)+f(f(camera.projection.p21*c)*halfV))+f(T*state.slotV[slot]));
    out.transforms.push([f(cx+f(.1*(h%10))),f(cy+f(.1*Math.floor(h/10))),halfU,halfV]);}
  state.position=P;state.forward=F;state.up=U;                                        // 1408FD362..1408FD3F2
  return out;
}

// Column-major 4x4 inverse (cofactor expansion); unprojects the viewer's own depth buffer.
function invert4(m){
  const a=Array.from(m,Number),i=new Array(16);
  i[0]=a[5]*a[10]*a[15]-a[5]*a[11]*a[14]-a[9]*a[6]*a[15]+a[9]*a[7]*a[14]+a[13]*a[6]*a[11]-a[13]*a[7]*a[10];
  i[4]=-a[4]*a[10]*a[15]+a[4]*a[11]*a[14]+a[8]*a[6]*a[15]-a[8]*a[7]*a[14]-a[12]*a[6]*a[11]+a[12]*a[7]*a[10];
  i[8]=a[4]*a[9]*a[15]-a[4]*a[11]*a[13]-a[8]*a[5]*a[15]+a[8]*a[7]*a[13]+a[12]*a[5]*a[11]-a[12]*a[7]*a[9];
  i[12]=-a[4]*a[9]*a[14]+a[4]*a[10]*a[13]+a[8]*a[5]*a[14]-a[8]*a[6]*a[13]-a[12]*a[5]*a[10]+a[12]*a[6]*a[9];
  i[1]=-a[1]*a[10]*a[15]+a[1]*a[11]*a[14]+a[9]*a[2]*a[15]-a[9]*a[3]*a[14]-a[13]*a[2]*a[11]+a[13]*a[3]*a[10];
  i[5]=a[0]*a[10]*a[15]-a[0]*a[11]*a[14]-a[8]*a[2]*a[15]+a[8]*a[3]*a[14]+a[12]*a[2]*a[11]-a[12]*a[3]*a[10];
  i[9]=-a[0]*a[9]*a[15]+a[0]*a[11]*a[13]+a[8]*a[1]*a[15]-a[8]*a[3]*a[13]-a[12]*a[1]*a[11]+a[12]*a[3]*a[9];
  i[13]=a[0]*a[9]*a[14]-a[0]*a[10]*a[13]-a[8]*a[1]*a[14]+a[8]*a[2]*a[13]+a[12]*a[1]*a[10]-a[12]*a[2]*a[9];
  i[2]=a[1]*a[6]*a[15]-a[1]*a[7]*a[14]-a[5]*a[2]*a[15]+a[5]*a[3]*a[14]+a[13]*a[2]*a[7]-a[13]*a[3]*a[6];
  i[6]=-a[0]*a[6]*a[15]+a[0]*a[7]*a[14]+a[4]*a[2]*a[15]-a[4]*a[3]*a[14]-a[12]*a[2]*a[7]+a[12]*a[3]*a[6];
  i[10]=a[0]*a[5]*a[15]-a[0]*a[7]*a[13]-a[4]*a[1]*a[15]+a[4]*a[3]*a[13]+a[12]*a[1]*a[7]-a[12]*a[3]*a[5];
  i[14]=-a[0]*a[5]*a[14]+a[0]*a[6]*a[13]+a[4]*a[1]*a[14]-a[4]*a[2]*a[13]-a[12]*a[1]*a[6]+a[12]*a[2]*a[5];
  i[3]=-a[1]*a[6]*a[11]+a[1]*a[7]*a[10]+a[5]*a[2]*a[11]-a[5]*a[3]*a[10]-a[9]*a[2]*a[7]+a[9]*a[3]*a[6];
  i[7]=a[0]*a[6]*a[11]-a[0]*a[7]*a[10]-a[4]*a[2]*a[11]+a[4]*a[3]*a[10]+a[8]*a[2]*a[7]-a[8]*a[3]*a[6];
  i[11]=-a[0]*a[5]*a[11]+a[0]*a[7]*a[9]+a[4]*a[1]*a[11]-a[4]*a[3]*a[9]-a[8]*a[1]*a[7]+a[8]*a[3]*a[5];
  i[15]=a[0]*a[5]*a[10]-a[0]*a[6]*a[9]-a[4]*a[1]*a[10]+a[4]*a[2]*a[9]+a[8]*a[1]*a[6]-a[8]*a[2]*a[5];
  const det=a[0]*i[0]+a[1]*i[4]+a[2]*i[8]+a[3]*i[12];
  if(!Number.isFinite(det)||det===0)throw Error('Patchy fog: singular view-projection');
  return Float32Array.from(i,v=>v/det);
}

// Camera inputs from the viewer's rendered map camera (local-scene.js draw()): eye/basis exactly as
// frameEye, and a GL clip matrix that reproduces the map vertex shader so gl_FragCoord.z of the shared
// scene depth unprojects with ndc.z = depth*2-1 (default depthRange 0..1).
//  - native path: gl_Position = (clip.xy, 2*clip.z - clip.w, clip.w) of camera.nativeViewProjection
//    (D3D z in [0,w], either depth direction); p00/p11/p20/p21 recovered from its x/y rows against
//    the w row (view depth axis).
//  - perspective path: x = right.v/(tanHalfFov*aspect), y = up.v/tanHalfFov, w = distance - back.v,
//    z = (f+n)/(f-n)*w - 2fn/(f-n) with v = p - center; symmetric frustum, so p20 = p21 = 0.
function cameraInputs({center,basis:b,distance,fov,aspect,near,far,nativeViewProjection}){
  const dot=(x,y)=>x[0]*y[0]+x[1]*y[1]+x[2]*y[2];
  const position=[0,1,2].map(k=>center[k]+b[k*3+2]*distance),right=[b[0],b[3],b[6]],up=[b[1],b[4],b[7]],back=[b[2],b[5],b[8]],forward=back.map(v=>-v);
  let clip,projection;
  if(nativeViewProjection){
    const m=Array.from(nativeViewProjection,Number);clip=m.slice();
    for(let c=0;c<4;c++)clip[c*4+2]=2*m[c*4+2]-m[c*4+3];
    const row=r=>[m[r],m[4+r],m[8+r]],w=row(3),wl=Math.hypot(...w),F=w.map(v=>v/wl);
    const terms=r=>{const v=row(r),off=dot(v,F);return [Math.hypot(...v.map((x,k)=>x-off*F[k]))/wl,off/wl];};
    const [p00,p20]=terms(0),[p11,p21]=terms(1);projection={p00,p11,p20,p21};
  }else{
    const t=Math.tan(fov/2),A=(far+near)/(far-near),B=-2*far*near/(far-near);
    const r0=[...right.map(v=>v/(t*aspect)),-dot(right,center)/(t*aspect)],r1=[...up.map(v=>v/t),-dot(up,center)/t];
    const r3=[...back.map(v=>-v),distance+dot(back,center)],r2=r3.map((v,k)=>A*v+(k===3?B:0));
    clip=new Array(16);[r0,r1,r2,r3].forEach((row,r)=>row.forEach((v,c)=>{clip[c*4+r]=v;}));
    projection={p00:1/(t*aspect),p11:1/t,p20:0,p21:0};
  }
  return {position,forward,up,near,projection,viewProjection:Float32Array.from(clip),inverseViewProjection:invert4(clip)};
}

// Pixel shader: patchy_fog_hlsl default_ps, GL ES 3.0. Blend: ONE, ONE_MINUS_SRC_ALPHA on colour and alpha
// (blend mode 7 -> 0x3C9844C2, decoded at 1408A1990/1408A1D90); no depth test/write (z-buffer mode 0 -> 1408A33CD).
const VS=`#version 300 es
uniform mat4 inverseViewProjection;uniform vec3 eye;out vec2 tc;out vec3 viewRay;
void main(){vec2 p=vec2[4](vec2(-1,1),vec2(-1,-1),vec2(1,-1),vec2(1,1))[gl_VertexID];tc=p;
 vec4 w=inverseViewProjection*vec4(p,0.,1.);viewRay=w.xyz/w.w-eye;gl_Position=vec4(p,0.,1.);}`;
const FS=`#version 300 es
precision highp float;in vec2 tc;in vec3 viewRay;
uniform sampler2D noiseMap,sceneDepth;uniform mat4 inverseViewProjection;uniform vec3 eye,forward;
uniform vec4 basis,attenuation,fade0,fade1,depths0,depths1,xf[8],atmosphere[7];uniform float exposure,hdrScale;uniform bool nativeDepthTexel;
layout(location=0) out vec4 ldr;layout(location=1) out vec4 hdr;
float sceneViewDepth(){ivec2 size=textureSize(sceneDepth,0),px=ivec2(gl_FragCoord.xy);
 // window_pixel_bounds = ((l+r+1)/2W,(t+b+1)/2H,(r-l)/2W,-(b-t)/2H) samples point-filtered depth at the next texel (+1,+1 top-down).
 if(nativeDepthTexel)px=clamp(px+ivec2(1,-1),ivec2(0),size-1);
 float d=texelFetch(sceneDepth,px,0).x;vec2 ndc=(vec2(px)+.5)/vec2(size)*2.-1.;
 vec4 w=inverseViewProjection*vec4(ndc,d*2.-1.,1.);return dot(w.xyz/w.w-eye,forward);}
void main(){float scene=sceneViewDepth();
 vec4 f0=clamp(1.-exp(-(vec4(scene)-depths0)*attenuation.z),0.,1.)*fade0,f1=clamp(1.-exp(-(vec4(scene)-depths1)*attenuation.z),0.,1.)*fade1;
 vec4 n0,n1;vec2 bu=basis.xy*tc.x,bv=basis.zw*tc.y;
 n0.x=texture(noiseMap,xf[0].xy+bu*xf[0].z+bv*xf[0].w).x;n0.y=texture(noiseMap,xf[1].xy+bu*xf[1].z+bv*xf[1].w).x;
 n0.z=texture(noiseMap,xf[2].xy+bu*xf[2].z+bv*xf[2].w).x;n0.w=texture(noiseMap,xf[3].xy+bu*xf[3].z+bv*xf[3].w).x;
 n1.x=texture(noiseMap,xf[4].xy+bu*xf[4].z+bv*xf[4].w).x;n1.y=texture(noiseMap,xf[5].xy+bu*xf[5].z+bv*xf[5].w).x;
 n1.z=texture(noiseMap,xf[6].xy+bu*xf[6].z+bv*xf[6].w).x;n1.w=texture(noiseMap,xf[7].xy+bu*xf[7].z+bv*xf[7].w).x;
 n0*=n0;n1*=n1;vec3 v=normalize(viewRay);
 f0*=min(vec4(1.),exp(attenuation.y*(attenuation.x-(v.z*depths0+eye.z))));f1*=min(vec4(1.),exp(attenuation.y*(attenuation.x-(v.z*depths1+eye.z))));
 float depth=dot(f0,n0)+dot(f1,n1),c=dot(v,atmosphere[0].xyz),extinction=1.-exp2(-atmosphere[3].x*depth);
 vec3 inscatter=atmosphere[1].xyz*atmosphere[5].xyz*pow(atmosphere[2].w-atmosphere[6].x*c,-1.5)*extinction;
 inscatter*=smoothstep(.03,.3,scene-1.); // quad lies at view depth 1 (unprojected z of view-space (0,0,-1), 1412487E0)
 ldr=vec4(inscatter*exposure,extinction);hdr=vec4(inscatter*exposure/hdrScale,extinction);}`;

function createPass(gl){
  const sh=(t,s)=>{const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);if(!gl.getShaderParameter(o,gl.COMPILE_STATUS))throw Error('Patchy fog shader: '+gl.getShaderInfoLog(o));return o;};
  const p=gl.createProgram(),shaders=[sh(gl.VERTEX_SHADER,VS),sh(gl.FRAGMENT_SHADER,FS)];for(const s of shaders)gl.attachShader(p,s);gl.linkProgram(p);for(const s of shaders)gl.deleteShader(s);
  if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error('Patchy fog link: '+gl.getProgramInfoLog(p));
  const vao=gl.createVertexArray(),u=new Map(),loc=n=>{if(!u.has(n))u.set(n,gl.getUniformLocation(p,n));return u.get(n);};
  return {program:p,vao,
    // noise: fog bitmap level 0, REPEAT, LINEAR (stage 0: address 0, filter 2 at 1408FC41F/1408FC42B);
    // depth: snapshot of the opaque scene depth (post.snapshotSceneDepth()), sampled with texelFetch (stage 1: clamp/point).
    draw({constants,atmosphere,camera,noise,depth,exposure,hdrScale,nativeDepthTexel=true}){
      gl.useProgram(p);gl.bindVertexArray(vao);gl.disable(gl.DEPTH_TEST);gl.depthMask(false);gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,noise);gl.uniform1i(loc('noiseMap'),0);
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,depth);gl.uniform1i(loc('sceneDepth'),1);
      gl.uniformMatrix4fv(loc('inverseViewProjection'),false,camera.inverseViewProjection);
      gl.uniform3fv(loc('eye'),constants.eye.slice(0,3));gl.uniform3fv(loc('forward'),camera.forward);
      gl.uniform4fv(loc('basis'),constants.texcoordBasis);gl.uniform4fv(loc('attenuation'),constants.attenuation);
      gl.uniform4fv(loc('fade0'),constants.fade0);gl.uniform4fv(loc('fade1'),constants.fade1);
      gl.uniform4fv(loc('depths0'),constants.depths0);gl.uniform4fv(loc('depths1'),constants.depths1);
      gl.uniform4fv(loc('xf[0]'),constants.transforms.flat());gl.uniform4fv(loc('atmosphere[0]'),atmosphere);
      gl.uniform1f(loc('exposure'),exposure);gl.uniform1f(loc('hdrScale'),hdrScale);gl.uniform1i(loc('nativeDepthTexel'),nativeDepthTexel?1:0);
      gl.drawArrays(gl.TRIANGLE_FAN,0,4);
    }};
}

const api={createState,blend,frame,createPass,cameraInputs,invert4,quaternion,euler,SHEETS,SLOTS};
if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3PatchyFog=api;
})(typeof window!=='undefined'?window:globalThis);
