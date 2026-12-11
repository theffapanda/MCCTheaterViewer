// Directional damage blob + apply passes (docs/halo3-directional-damage-flash-trace-2026-10-22.md,
// packet E 2026-10-23). Render view 8DA3D0: blob pass 14094F6A0 -> 1409ABCA0 (halo3.dll 1802F2AB4)
// into aux_chud (surface 0x1C, R8G8B8A8_UNORM, round(screen/16)), then the arrow pass 1409A93E0
// (halo3.dll 1802F2E18) ends with the apply quad (shader 23, blend 5).
//
// Texcoord space (the former "half-screen contradiction"), resolved from code, not captures:
// - 1409ABE77 / 1802F2BBD build one quad with bounds, positions and uvs all = the rect
//   (-0.8W, 0.8W, -0.8H, 0.8H) (constants 141286A68/13CE840, halo3.dll 180847678/180846E00).
// - The quad is drawn through the anchor transform (9A70D0 / 1802F18E8): scale 1, identity basis
//   (halo3.dll 180768F84..FA4), translation (0.5W, 0.5H, 0) (H3EK 1409ABE19, halo3.dll 1802EE234
//   case 37 = (0.5*[AD3150], 0.5*[AD3154], 0)). Texture transform stays (1,1,0,0) (9A4050).
// - The compiled shaders (H3EK rasterizer\shaders\chud_directional_damage.{vertex,pixel}_shader,
//   byte-identical DXBC in MCC maps\guardian.map) output TEXCOORD0 = v1*cb0[13].xy+cb0[13].zw and
//   compare it to chud_screen_flash*_data.xy.
// So the blob centre lands at virtual data.xy + (W/2, H/2): Texcoord = virtual - anchor.
import {chudConeClamp,directionalDamageSlots,transitionEvaluate} from './directional-damage-arrows.js';
import {chudCompositor} from './chud-pass.js';

const DIRECTIONAL_DAMAGE_BLOB={
 coneAngle:1.3089969158172607,   // 75 deg, 141287408 passed to 9A8AA0 by 9ACA40
 ellipse:1.25,                   // 14106D9A8 (halo3.dll 180846F3C) passed to 9ACA40
 epsilon:1e-4,                   // 13CE784
 quadScale:.8,                   // 141286A68 / 13CE840
 anchor:.5,                      // 13CE824 (anchor 37 in halo3.dll)
 centreRadius:.3,                // 0x90008 zw = 0.3 * (W, H), 13CE804 (unused by the compiled PS)
 maxAlpha:.3,                    // compiled PS: min(a, 0.3)
 auxDivisor:16,                  // aux_chud descriptor 141874150 (halo3.dll 180968138)
 // 9A8350: cells = clamp(trunc(trunc(extent) * 1 / 20), 1, 12 | 8); skipped above 0x60 cells.
 tessellation:{cellSize:20,maxX:12,maxY:8,maxCells:96},
 virtual:{width:1280,height:720}
};
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const PI=3.1415927410125732;

// 2E7210: acos(clamp(2 d^2 / (|a|^2 |b|^2) - 1)) / 2, mirrored (pi - angle) when d < 0.
function chudAngleBetween(a,b){
 const aa=dot(a,a)*dot(b,b);if(aa===0)return 0;
 const d=dot(a,b),v=Math.max(-1,Math.min(1,2*d*d/aa-1)),angle=Math.acos(v)*.5;
 return d<0?PI-angle:angle;
}
// 9AC600 (halo3.dll 1802ECC64): screen pixel -> curved CHUD (u, v). `frame` is
// HaloHudProjection.frame(width, height): corners c0..c3, f60, f68, f6C, CHUD rect.
function screenToChud(frame,x,y){
 const px=(x-(frame.halfWidth+frame.left))/frame.halfWidth/frame.f68,py=(y-(frame.halfHeight+frame.top))/frame.halfHeight/frame.f6C;
 const f60=frame.f60,a=px*px+py*py+1,b=-2*f60,disc=b*b-4*a*(f60*f60-1);
 if(!(disc>0))return {u:0,v:0};
 const s=Math.sqrt(disc),t=Math.max((s-b)/(2*a),(-b-s)/(2*a));
 const p0=[t*px,t*py,t-f60],n=Math.hypot(...p0),p=p0.map(c=>c/n),[c0,c1,,c3]=frame.corners;
 const signU=c0[0]*p[2]-c0[2]*p[0]>0?-1:1,signV=c0[2]*p[1]-c0[1]*p[2]>0?-1:1;
 const u=chudAngleBetween([c0[0],0,c0[2]],[p[0],0,p[2]])*signU/Math.max(DIRECTIONAL_DAMAGE_BLOB.epsilon,chudAngleBetween([c0[0],0,c0[2]],[c1[0],0,c1[2]]));
 const v=chudAngleBetween([0,c0[1],c0[2]],[0,p[1],p[2]])*signV/Math.max(DIRECTIONAL_DAMAGE_BLOB.epsilon,chudAngleBetween([0,c0[1],c0[2]],[0,c3[1],c3[2]]));
 return {u,v};
}
// 9ACA40 (halo3.dll 1802F2424) for one slot: cone clamp of (slot point - camera) = -direction,
// render-camera projection, then the r = 1.25 viewport ellipse. `projection` is a column-major
// 4x4 (THREE camera.projectionMatrix.elements); the view basis is camera right/up/forward.
function projectDirectionalSlot({direction,forward,up,right,projection,viewport,desiredAngles=null,side=0}){
 const v=direction.map(c=>-c);
 const {vector:o,side:nextSide}=chudConeClamp(v,forward,desiredAngles,DIRECTIONAL_DAMAGE_BLOB.coneAngle,side);
 const behind=0>dot(v,forward);
 const e=projection,vx=dot(o,right),vy=dot(o,up),vz=-dot(o,forward);
 const cx=e[0]*vx+e[4]*vy+e[8]*vz+e[12],cy=e[1]*vx+e[5]*vy+e[9]*vz+e[13],cw=e[3]*vx+e[7]*vy+e[11]*vz+e[15];
 const width=Math.round(viewport.width),height=Math.round(viewport.height);
 let x=(cx/cw+1)/2*width,y=(1-cy/cw)/2*height,overflow=0;
 // Viewport rect (0,0,w,h): half sizes are integer (right-left)/2.
 const hx=Math.trunc(width/2),hy=Math.trunc(height/2),r=Math.hypot((x-hx)/hx,(y-hy)/hy),k=DIRECTIONAL_DAMAGE_BLOB.ellipse;
 if(r>k||behind){
  // 1409ACCFA (halo3.dll 1802F2686) stores the centred point first; only r > 0 adds the
  // half size back (1409ACD2B / 1802F26B2). r = 0 while behind leaves the centred point.
  if(r>0){overflow=Math.max(r-k,DIRECTIONAL_DAMAGE_BLOB.epsilon);x=hx+(x-hx)*k/r;y=hy+(y-hy)*k/r;}
  else{x-=hx;y-=hy;}
 }
 return {x,y,overflow,behind,side:nextSide};
}

// Blob constants for one frame: 0x90000+2k colour, 0x90001+2k data, 0x90008 centre.
// Slots come from the same start list as the arrows; `colors` maps response name to class ARGB.
export function sampleDirectionalBlobs({starts,table,now,order=Infinity,forward,up,right,projection,viewport,frame,desiredForward=null,memory=null,colors}){
 const {width:W,height:H}=DIRECTIONAL_DAMAGE_BLOB.virtual,slots=directionalDamageSlots(starts,now,order);
 const desired=desiredForward?[Math.atan2(desiredForward[1],desiredForward[0]),Math.atan2(desiredForward[2],Math.hypot(desiredForward[0],desiredForward[1]))]:null;
 const flashes=[],unsupported=new Set();
 for(const slot of slots){
  const dead={slot:slot.index,live:false,color:[0,0,0,0],data:[0,0,0,0]};
  if(!(slot.end>now)){flashes.push(dead);continue;}
  const argb=colors?.[slot.source.response]?.[slot.source.classIndex];
  if(!Array.isArray(argb)){unsupported.add('missing-flash-color');flashes.push(dead);continue;}
  const t=(now-slot.start)/(slot.end-slot.start),fade=transitionEvaluate(table,slot.fadeFunction,1-t);
  const p=projectDirectionalSlot({direction:slot.direction,forward,up,right,projection,viewport,desiredAngles:desired,side:memory?.get(slot.index)??0});
  memory?.set(slot.index,p.side);
  const {u,v}=screenToChud(frame,p.x,p.y),[a,r,g,b]=argb,alpha=a*fade;
  flashes.push({slot:slot.index,live:true,fade,screen:[p.x,p.y],overflow:p.overflow,behind:p.behind,u,v,
   color:[r,g,b,alpha*slot.source.inner],data:[u*W,(1-v)*H,W*slot.source.size,alpha*slot.source.outer],
   directionStandIn:slot.source.attackerWeaponPositionRequired,response:slot.source.response});
 }
 return {flashes,center:[W*DIRECTIONAL_DAMAGE_BLOB.anchor,H*DIRECTIONAL_DAMAGE_BLOB.anchor,W*DIRECTIONAL_DAMAGE_BLOB.centreRadius,H*DIRECTIONAL_DAMAGE_BLOB.centreRadius],
  live:flashes.some(f=>f.live),unsupported:[...unsupported]};
}

// Compiled chud_directional_damage PS (premultiplied output written to aux_chud).
// 9A8350 quad cells for the blob/apply rect: local corners (== uvs) per cell.
function blobQuadCells(){
 const {width:W,height:H}=DIRECTIONAL_DAMAGE_BLOB.virtual,s=DIRECTIONAL_DAMAGE_BLOB.quadScale,t=DIRECTIONAL_DAMAGE_BLOB.tessellation;
 const x0=-s*W,x1=s*W,y0=-s*H,y1=s*H;
 const nx=Math.trunc(Math.min(t.maxX,Math.max(1,Math.trunc(x1-x0)/t.cellSize))),ny=Math.trunc(Math.min(t.maxY,Math.max(1,Math.trunc(y1-y0)/t.cellSize)));
 if(nx*ny>t.maxCells)return {nx,ny,cells:[]};
 const cells=[];
 for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
  const ax=x0+i/nx*(x1-x0),bx=x0+(i+1)/nx*(x1-x0),ay=y0+j/ny*(y1-y0),by=y0+(j+1)/ny*(y1-y0);
  // 9A8350 vertex order: (x0,y0) (x1,y0) (x1,y1) (x0,y1).
  cells.push([[ax,ay],[bx,ay],[bx,by],[ax,by]]);
 }
 return {nx,ny,cells};
}
function auxSize(width,height){const d=DIRECTIONAL_DAMAGE_BLOB.auxDivisor;return {width:Math.max(1,Math.floor(width/d+.5)),height:Math.max(1,Math.floor(height/d+.5))};}

// Native-only mode (docs/native-renderer.md "Directional damage blobs on the host"): the frame's blob constants go to the host
// as a compositor layer instead of a browser draw. Layer 'damage-blobs' (kind 'blobs', order 9: under the CHUD layer) holds
// the four slots' colour and data words (16 + 16 floats, dead slots zero) and the microtexture; native-view-hud.js writes it
// as HUD layer kind 2 and NativeRenderer.cs DrawDamageBlobs runs the blob and apply passes. A dead sample or a missing
// microtexture drops the layer.
export const DAMAGE_BLOB_LAYER='damage-blobs';
export function recordDamageBlobs(holder,sample,{microImage,microScale=1,ldrAlpha=1}={},compositor=chudCompositor()){
 if(!sample?.live||!microImage){compositor.setLayer(DAMAGE_BLOB_LAYER,null);return false;}
 const layer=holder.damageBlobLayer??={name:DAMAGE_BLOB_LAYER,order:9,kind:'blobs',visible:true,blobs:{colors:new Float32Array(16),data:new Float32Array(16),micro:null,microScale:1,ldrAlpha:1}};
 const b=layer.blobs;b.colors.fill(0);b.data.fill(0);
 (sample.flashes??[]).slice(0,4).forEach((flash,k)=>{b.colors.set(flash.color,k*4);b.data.set(flash.data,k*4);});
 b.micro=microImage;b.microScale=microScale;b.ldrAlpha=ldrAlpha;
 compositor.setLayer(DAMAGE_BLOB_LAYER,layer);
 return true;
}

// WebGL renderer: blob pass into an aux-resolution target, then the apply quad onto a
// transparent canvas (ONE, ONE_MINUS_SRC_ALPHA; the page composites it premultiplied).
export class DirectionalDamageBlobRenderer{
 constructor(canvas,project){
  this.canvas=canvas;this.project=project;
  const gl=canvas.getContext('webgl',{alpha:true,premultipliedAlpha:true,antialias:false});
  if(!gl)throw Error('Directional damage blobs require WebGL');this.gl=gl;
  const shader=(type,text)=>{const s=gl.createShader(type);gl.shaderSource(s,text);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;};
  const program=(vs,fs)=>{const p=gl.createProgram();gl.attachShader(p,shader(gl.VERTEX_SHADER,vs));gl.attachShader(p,shader(gl.FRAGMENT_SHADER,fs));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));return p;};
  const vs='attribute vec2 p;attribute vec2 t;varying vec2 v;void main(){v=t;gl_Position=vec4(p,0.,1.);}';
  this.blob=program(vs,'precision highp float;varying vec2 v;uniform vec4 c[4];uniform vec4 d[4];'+
   'void main(){vec4 r=vec4(0.);for(int k=0;k<4;k++){if(d[k].z>0.){float tc=max(0.,1.-distance(v,d[k].xy)/d[k].z);float b=cos(tc*3.141592)*-.5+.5;float a=b*c[k].w+(1.-b)*d[k].w;r+=vec4(c[k].rgb*a,a);}}'+
   'float m=min(r.a,.3);gl_FragColor=r*m/max(r.a,.0001);}');
  this.apply=program(vs,'precision highp float;varying vec2 v;uniform sampler2D micro;uniform sampler2D aux;uniform vec2 size;uniform float ldrAlpha;'+
   'void main(){vec4 f=texture2D(aux,vec2(gl_FragCoord.x/size.x,gl_FragCoord.y/size.y));vec4 m=texture2D(micro,v);gl_FragColor=vec4(f.rgb*m.rgb,m.a*f.a*ldrAlpha);}');
  this.buffer=gl.createBuffer();this.auxTexture=gl.createTexture();this.framebuffer=gl.createFramebuffer();this.microTextures=new Map();this.microImages=new Map();this.key='';this.count=0;
 }
 setMicrotexture(name,image){
  const gl=this.gl,t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
  // Apply-pass basemap: geometry +0x30 = 0 -> address mode 0 (wrap), 1409A9B5B.
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.REPEAT);
  this.microTextures.set(name,t);this.microImages.set(name,image);
 }
 mesh(width,height,microScale){
  const key=[width,height,microScale].join(':');if(key===this.key)return;this.key=key;
  const {width:W,height:H}=DIRECTIONAL_DAMAGE_BLOB.virtual,ax=W*DIRECTIONAL_DAMAGE_BLOB.anchor,ay=H*DIRECTIONAL_DAMAGE_BLOB.anchor,data=[];
  const vertex=([lx,ly])=>{const q=this.project(lx+ax,ly+ay,width,height);return [q.x/width*2-1,1-q.y/height*2,lx,ly];};
  // Quad -> triangles (0,1,2)(0,2,3); the native index order is not traced.
  for(const cell of blobQuadCells().cells){const v=cell.map(vertex);for(const i of [0,1,2,0,2,3])data.push(...v[i]);}
  this.vertices=new Float32Array(data);this.count=data.length/4;this.microScale=microScale;
  this.gl.bindBuffer(this.gl.ARRAY_BUFFER,this.buffer);this.gl.bufferData(this.gl.ARRAY_BUFFER,this.vertices,this.gl.STATIC_DRAW);
 }
 bind(program,uvScale){
  const gl=this.gl;gl.useProgram(program);gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);
  const p=gl.getAttribLocation(program,'p'),t=gl.getAttribLocation(program,'t');
  gl.enableVertexAttribArray(p);gl.vertexAttribPointer(p,2,gl.FLOAT,false,16,0);
  gl.enableVertexAttribArray(t);gl.vertexAttribPointer(t,2,gl.FLOAT,false,16,8);
  if(uvScale!==1){
   // Apply quad uv = rect / max(1, micro scale) (1409A9A3D): scale the local position in a copy.
   const scaled=new Float32Array(this.vertices);for(let i=0;i<scaled.length;i+=4){scaled[i+2]/=uvScale;scaled[i+3]/=uvScale;}
   gl.bufferData(gl.ARRAY_BUFFER,scaled,gl.STREAM_DRAW);
  }
 }
 clear(){const gl=this.gl;gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);}
 draw(sample,{width,height,dpr=1,microtexture,microScale,ldrAlpha=1}){
  const gl=this.gl,canvas=this.canvas;
  canvas.style.width=width+'px';canvas.style.height=height+'px';
  const dw=Math.round(width*dpr),dh=Math.round(height*dpr);if(canvas.width!==dw||canvas.height!==dh){canvas.width=dw;canvas.height=dh;}
  const p=globalThis.HaloPrototype;
  if(p?.nativeView===true&&p?.nativeViewMirror!==true){this.clear();return recordDamageBlobs(this,sample,{microImage:this.microImages.get(microtexture),microScale,ldrAlpha});}
  chudCompositor().setLayer(DAMAGE_BLOB_LAYER,null);
  if(!sample?.live||!this.microTextures.has(microtexture)){this.clear();return false;}
  this.mesh(width,height,microScale);
  // Blob pass: blend mode 0 into aux_chud (one quad covers the target; cleared for coverage gaps).
  const aux=auxSize(dw,dh);
  gl.bindTexture(gl.TEXTURE_2D,this.auxTexture);
  if(this.auxWidth!==aux.width||this.auxHeight!==aux.height){
   gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,aux.width,aux.height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
   gl.bindFramebuffer(gl.FRAMEBUFFER,this.framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.auxTexture,0);
   this.auxWidth=aux.width;this.auxHeight=aux.height;
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER,this.framebuffer);gl.viewport(0,0,aux.width,aux.height);gl.disable(gl.BLEND);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
  this.bind(this.blob,1);
  const colors=new Float32Array(16),data=new Float32Array(16);
  sample.flashes.forEach((f,k)=>{colors.set(f.color,k*4);data.set(f.data,k*4);});
  gl.uniform4fv(gl.getUniformLocation(this.blob,'c'),colors);gl.uniform4fv(gl.getUniformLocation(this.blob,'d'),data);
  gl.drawArrays(gl.TRIANGLES,0,this.count);
  // Apply pass: blend 5 = ONE / INV_SRC_ALPHA, aux at screen uv, microtexture x LDR alpha.
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,dw,dh);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  this.bind(this.apply,Math.max(1,microScale));
  gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.microTextures.get(microtexture));gl.uniform1i(gl.getUniformLocation(this.apply,'micro'),0);
  gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,this.auxTexture);gl.uniform1i(gl.getUniformLocation(this.apply,'aux'),1);
  gl.uniform2f(gl.getUniformLocation(this.apply,'size'),dw,dh);gl.uniform1f(gl.getUniformLocation(this.apply,'ldrAlpha'),ldrAlpha);
  gl.drawArrays(gl.TRIANGLES,0,this.count);gl.activeTexture(gl.TEXTURE0);
  // Restore the base mesh for the next frame's blob pass.
  gl.bufferData(gl.ARRAY_BUFFER,this.vertices,gl.STATIC_DRAW);
  return true;
 }
}
