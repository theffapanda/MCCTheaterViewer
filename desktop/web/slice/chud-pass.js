// In-pipeline CHUD pass. halo3.dll draws the CHUD after the final composite into the
// display surface, whose RTV is R8G8B8A8_UNORM_SRGB (180275DB3), so every widget blends
// in linear space and the hardware encodes the result (chud-simple.mjs). The MCC
// interface_and_hud sequence (halo3.dll 180285B80..180285BDC) is: exposure 180278EE0,
// chud_draw_screen 1802D289C, fade_to_black 1801D9D20, user_interface_render
// 1802E39C4/1802BCCA4, chud_draw_screen_saved_film 1802D2670, then player_effect_render
// 1801B34BC (the drdf screen flash), so the flash draws over the CHUD and the UI.
//
// Widgets are recorded through a CanvasRenderingContext2D subset (ChudRecorder) and drawn
// here into the WebGL2 context that already holds the final composite:
// - Geometry: 1409A8350 / halo3.dll counterpart tessellates each bitmap widget quad into
//   clamp(trunc(trunc(w + 4) * scale / 20), 1, 12) x clamp(..., 1, 8) cells (constants
//   1413CE92C = 20, 1413CE924 = 12, 1413CE910 = 8, 1413CE87C = 1), after 1409A3DA0 extends
//   the quad and its uvs 2 texels (1413CE8CC) past each edge. Every vertex goes through
//   the compiled chud VS (H3EK rasterizer\shaders\chud_simple.vertex_shader, PC DXBC):
//   three basis slerps, depth scale, perspective divide, CHUD rect (hud-projection.js).
// - Sampling: CHUD bitmaps are curve "linear" (UNORM views, 1802A233C); widget pixels arrive
//   already shaded and display-encoded (chudDisplayColor), are uploaded as premultiplied
//   linear colour in sRGB storage (one transparent texel of padding = border address mode),
//   so filtering happens on linear values as in the native shader.
// - Blending: chud blend mode 3 = packed 0x3C98A4C5 = SRC_ALPHA / INV_SRC_ALPHA (halo3.dll
//   180277D38), drawn premultiplied as ONE / INV_SRC_ALPHA into an SRGB8_ALPHA8 copy of the
//   frame, i.e. linear blending with a hardware encode, then copied back byte for byte.
// - Text: chud_draw_screen draws text widgets (1802EDF24 -> 1802F0C50) and message rows
//   (1802F3D80, 1802F46AC) in the same pass through the glyph flush 1802F18E8: host glyph page
//   SRV (host vtable +0x1F8; recorder NativeFonts.cpp R8G8B8A8_UNORM, rgb 255, a = coverage) bound
//   by 180278880(0, srv, 0), chud_text_simple PS (pc: one bilinear tap; white texel -> text colour,
//   a = coverage x scalar EF.w), blend mode 3 from 1802ED0D4 (1802EDBF5), no RT change. The RT is
//   display surface 1 (18029C058 binds 1, or 0x12 then 18029966C -> 1; 0x12's descriptor 180967F40
//   has the same sRGB byte, 0x1C -> 0x1D in 1802757C8), so coverage blends in linear light: the
//   'glyph' commands here match it. Parent-page canvases (kill feed) still blend in display space.
// Opt-out: HaloPrototype.chudPass=false keeps the canvas/CSS layers.
export const CHUD_TESSELLATION={cellSize:20,maxX:12,maxY:8,maxCells:96,extendTexels:2};
// hud-projection.js (ui/chud/globals, verified against retained MCC GPU vertices).
const BASIS=[[-.09382078051567078,.07811303436756134,.9925200939178467],[.09382078051567078,.07811303436756134,.9925200939178467],[.09382078051567078,-.07811303436756134,.9925200939178467],[-.09382078051567078,-.07811303436756134,.9925200939178467]];
const DEST_OFFSET_Z=-.95,DEPTH_SCALE=.00014681072207167745;
// halo3.dll 180277D38 packed blend words decoded (src:5 dst:5 op:3 | alpha src:5 dst:5 op:3,
// D3D11_BLEND / D3D11_BLEND_OP numbering). Flash type -> mode: 1801B34BC.
export const CHUD_BLEND_MODES={
 1:{name:'additive',packed:0x3C884442,color:['ONE','ONE','FUNC_ADD'],alpha:['ONE','ONE','FUNC_ADD']},
 2:{name:'multiply',packed:0x3C84E429,color:['DST_COLOR','ZERO','FUNC_ADD'],alpha:['DST_ALPHA','ZERO','FUNC_ADD']},
 3:{name:'alpha_blend',packed:0x3C98A4C5,color:['SRC_ALPHA','ONE_MINUS_SRC_ALPHA','FUNC_ADD'],alpha:['SRC_ALPHA','ONE_MINUS_SRC_ALPHA','FUNC_ADD']},
 4:{name:'double_multiply',packed:0x3C94E469,color:['DST_COLOR','SRC_COLOR','FUNC_ADD'],alpha:['DST_ALPHA','SRC_ALPHA','FUNC_ADD']},
 5:{name:'pre_multiplied_alpha',packed:0x3C9844C2,color:['ONE','ONE_MINUS_SRC_ALPHA','FUNC_ADD'],alpha:['ONE','ONE_MINUS_SRC_ALPHA','FUNC_ADD']},
 6:{name:'maximum',packed:0x3E885442,color:['ONE','ONE','MAX'],alpha:['ONE','ONE','MAX']},
 7:{name:'multiply_add',packed:0x3C9844C2,color:['ONE','ONE_MINUS_SRC_ALPHA','FUNC_ADD'],alpha:['ONE','ONE_MINUS_SRC_ALPHA','FUNC_ADD']},
 10:{name:'inv_alpha_blend',packed:0x3C94C4A6,color:['ONE_MINUS_SRC_ALPHA','SRC_ALPHA','FUNC_ADD'],alpha:['ONE_MINUS_SRC_ALPHA','SRC_ALPHA','FUNC_ADD']}
};
const D3D11_BLEND={1:'ZERO',2:'ONE',3:'SRC_COLOR',4:'ONE_MINUS_SRC_COLOR',5:'SRC_ALPHA',6:'ONE_MINUS_SRC_ALPHA',7:'DST_ALPHA',8:'ONE_MINUS_DST_ALPHA',9:'DST_COLOR',10:'ONE_MINUS_DST_COLOR'};
const D3D11_BLEND_OP={1:'FUNC_ADD',2:'FUNC_SUBTRACT',3:'FUNC_REVERSE_SUBTRACT',4:'MIN',5:'MAX'};
// Unpack one engine blend word; the table above is checked against this in the tests.
// 1409A8350 cell counts for a widget quad of `sourceWidth` x `sourceHeight` bitmap pixels
// (already including the 2-texel extension when `extended`) drawn at `scaleX`/`scaleY`.
export function chudCellCounts(sourceWidth,sourceHeight,scaleX,scaleY,{extended=false}={}){
 const t=CHUD_TESSELLATION,e=extended?0:2*t.extendTexels;
 const count=(pixels,scale,max)=>Math.trunc(Math.min(max,Math.max(1,Math.trunc(pixels+e)*Math.abs(scale)/t.cellSize)));
 return [count(sourceWidth,scaleX,t.maxX),count(sourceHeight,scaleY,t.maxY)];
}
// The compiled chud VS in JS (same instruction order as hud-projection.js): virtual
// (x, y) on the 1280 x 720 CHUD plane -> drawing-buffer pixels.
const dot3=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],unit3=a=>{const l=Math.hypot(...a);return a.map(x=>x/l);},cross3=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export function chudFrame(width,height){
 const marginX=Math.floor(width*.065),marginY=Math.floor(height*.065);
 return {width,height,marginX,marginY,halfX:(width-2*marginX-1)/2,halfY:(height-2*marginY-1)/2,
  projectX:(BASIS[0][2]+DEST_OFFSET_Z)/Math.abs(BASIS[0][0]),projectY:(BASIS[0][2]+DEST_OFFSET_Z)/Math.abs(BASIS[0][1])};
}

// ---------------------------------------------------------------------------------------
// Recorder: the CanvasRenderingContext2D subset the CHUD modules use. Coordinates are CHUD
// virtual units (layer mode 'chud') or drawing-buffer pixels (layer mode 'screen').
const IDENTITY=[1,0,0,1,0,0];
const mul=(m,n)=>[m[0]*n[0]+m[2]*n[1],m[1]*n[0]+m[3]*n[1],m[0]*n[2]+m[2]*n[3],m[1]*n[2]+m[3]*n[3],m[0]*n[4]+m[2]*n[5]+m[4],m[1]*n[4]+m[3]*n[5]+m[5]];
const apply=(m,x,y)=>[m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5]];
const invert=m=>{const d=m[0]*m[3]-m[1]*m[2];if(!d)return null;return [m[3]/d,-m[1]/d,-m[2]/d,m[0]/d,(m[2]*m[5]-m[3]*m[4])/d,(m[1]*m[4]-m[0]*m[5])/d];};
const sourceSize=s=>[s.naturalWidth||s.videoWidth||s.width||0,s.naturalHeight||s.videoHeight||s.height||0];
export class ChudRecorder{
 constructor({mode='chud'}={}){this.mode=mode;this.reset();}
 reset(){
  this.commands=[];this.stack=[];this.matrix=[...IDENTITY];this.globalAlpha=1;this.globalCompositeOperation='source-over';
  this.fillStyle='#000';this.strokeStyle='#000';this.lineWidth=1;this.font='10px sans-serif';this.clipRegion=null;this.path=[];
  this.chudPrimitive=null;this.depth=0;this.unsupported=new Set();this.layerStack=[];
 }
 save(){this.stack.push({matrix:this.matrix,globalAlpha:this.globalAlpha,globalCompositeOperation:this.globalCompositeOperation,fillStyle:this.fillStyle,strokeStyle:this.strokeStyle,lineWidth:this.lineWidth,font:this.font,clipRegion:this.clipRegion});}
 restore(){const s=this.stack.pop();if(s)Object.assign(this,s);}
 setTransform(a,b,c,d,e,f){this.matrix=typeof a==='object'?[a.a,a.b,a.c,a.d,a.e,a.f]:[a,b,c,d,e,f];}
 resetTransform(){this.matrix=[...IDENTITY];}
 getTransform(){const [a,b,c,d,e,f]=this.matrix;return {a,b,c,d,e,f};}
 transform(a,b,c,d,e,f){this.matrix=mul(this.matrix,[a,b,c,d,e,f]);}
 translate(x,y){this.transform(1,0,0,1,x,y);}
 scale(x,y){this.transform(x,0,0,y,0,0);}
 rotate(r){const c=Math.cos(r),s=Math.sin(r);this.transform(c,s,-s,c,0,0);}
 beginPath(){this.path=[];}
 rect(x,y,w,h){this.path.push({rect:[x,y,w,h],matrix:this.matrix});}
 arc(x,y,r,a0,a1){this.path.push({arc:[x,y,r,a0,a1],matrix:this.matrix});}
 // One axis-aligned clip rectangle in its own frame; the latest clip wins (the CHUD
 // modules clip once per save/restore scope).
 clip(){const r=this.path.findLast(p=>p.rect);if(!r){this.unsupported.add('clip-without-rect');return;}const inv=invert(r.matrix);if(inv)this.clipRegion={inverse:inv,rect:r.rect};}
 clearRect(){}
 // Browser text has no CHUD counterpart; the modules draw installed font glyphs instead.
 measureText(){this.unsupported.add('measureText');return {width:0};}
 fillText(){this.unsupported.add('fillText');}
 strokeText(){this.unsupported.add('strokeText');}
 getImageData(){throw Error('CHUD recorder has no pixels');}
 putImageData(){this.unsupported.add('putImageData');}
 // Vector fills/strokes become cached bitmaps drawn through the same quad path.
 fillRect(x,y,w,h){this.drawImage(solidCanvas(this.fillStyle),0,0,1,1,x,y,w,h);}
 stroke(){
  for(const p of this.path){
   if(!p.arc){this.unsupported.add('stroke-path');continue;}
   const [x,y,r]=p.arc,pad=Math.ceil(this.lineWidth)+2,size=Math.ceil(2*r)+2*pad,ring=ringCanvas(r,this.lineWidth,this.strokeStyle,size);
   const saved=this.matrix;this.matrix=p.matrix;this.drawImage(ring,0,0,size,size,x-size/2,y-size/2,size,size);this.matrix=saved;
  }
 }
 fill(){this.unsupported.add('fill-path');}
 beginLayer({depth=0}={}){this.layerStack.push({depth:this.depth,globalAlpha:this.globalAlpha});this.depth=depth;this.globalAlpha=1;return this;}
 endLayer(){const s=this.layerStack.pop();if(s){this.depth=s.depth;this.globalAlpha=s.globalAlpha;}}
 drawImage(source,...a){
  if(!source)return;
  const [w,h]=sourceSize(source);
  let sx=0,sy=0,sw=w,sh=h,dx,dy,dw,dh;
  if(a.length===2){[dx,dy]=a;dw=w;dh=h;}
  else if(a.length===4){[dx,dy,dw,dh]=a;}
  else if(a.length===8){[sx,sy,sw,sh,dx,dy,dw,dh]=a;}
  else{this.unsupported.add('drawImage-arguments');return;}
  if(!(w>0&&h>0&&sw!==0&&sh!==0&&dw!==0&&dh!==0))return;
  if(this.globalCompositeOperation!=='source-over')this.unsupported.add('composite-'+this.globalCompositeOperation);
  const alpha=Math.max(0,Math.min(1,this.globalAlpha));if(!(alpha>0))return;
  this.commands.push({source,width:w,height:h,sx,sy,sw,sh,dx,dy,dw,dh,matrix:this.matrix,alpha,clip:this.clipRegion,
   primitive:this.chudPrimitive||(this.mode==='screen'?'ui':'widget'),depth:this.depth,version:source.chudVersion??0});
 }
 get canvas(){return null;}
}
const solidCache=new Map(),ringCache=new Map();
function solidCanvas(style){
 let c=solidCache.get(style);if(c)return c;
 c=document.createElement('canvas');c.width=c.height=1;const x=c.getContext('2d');x.fillStyle=style;x.fillRect(0,0,1,1);
 if(solidCache.size>64)solidCache.clear();solidCache.set(style,c);return c;
}
function ringCanvas(r,lineWidth,style,size){
 const key=[r,lineWidth,style,size].join('|');let c=ringCache.get(key);if(c)return c;
 c=document.createElement('canvas');c.width=c.height=size;const x=c.getContext('2d');x.strokeStyle=style;x.lineWidth=lineWidth;x.beginPath();x.arc(size/2,size/2,r,0,Math.PI*2);x.stroke();
 if(ringCache.size>16)ringCache.clear();ringCache.set(key,c);return c;
}

// Geometry for one recorded command: 6 vertices per cell, each
// [x, y, u, v, clipU, clipV, alpha, depth] in the command's layer space.
export const VERTEX_FLOATS=8;
// A growable Float64Array of vertex floats (the doubles commandVertices pushes, so the values are the same bits).
export class VertexBuilder{
 constructor(n=4096){this.a=new Float64Array(n);this.n=0;}
 reset(){this.n=0;return this;}
 ensure(k){if(this.n+k>this.a.length){const g=new Float64Array(Math.max(this.a.length*2,this.n+k));g.set(this.a.subarray(0,this.n));this.a=g;}}
 push8(x,y,u,v,cu,cv,a,d){const A=this.a,i=this.n;A[i]=x;A[i+1]=y;A[i+2]=u;A[i+3]=v;A[i+4]=cu;A[i+5]=cv;A[i+6]=a;A[i+7]=d;this.n=i+8;}
 pushAll(list){this.ensure(list.length);const A=this.a;let i=this.n;for(let k=0;k<list.length;k++)A[i++]=list[k];this.n=i;}
}
// commandVertices into a VertexBuilder without per-vertex arrays (12-12: the native HUD record pushed ~4,700 vertices a picture through
// small arrays and spreads, ~0.45 ms). Same arithmetic in the same order; HaloPrototype.hudVertexCheck compares it with commandVertices.
export function commandVerticesInto(cmd,b){
 if(cmd.quad){
  const [u0,v0,u1,v1]=cmd.uv,p=cmd.quad,a=cmd.alpha??1,d=cmd.depth??0;b.ensure(48);
  b.push8(p[0][0],p[0][1],u0,v0,.5,.5,a,d);b.push8(p[1][0],p[1][1],u1,v0,.5,.5,a,d);b.push8(p[2][0],p[2][1],u1,v1,.5,.5,a,d);
  b.push8(p[0][0],p[0][1],u0,v0,.5,.5,a,d);b.push8(p[2][0],p[2][1],u1,v1,.5,.5,a,d);b.push8(p[3][0],p[3][1],u0,v1,.5,.5,a,d);
  return;
 }
 const {matrix:m,width:W,height:H}=cmd;
 let {sx,sy,sw,sh,dx,dy,dw,dh}=cmd;
 if(sw<0){sx+=sw;sw=-sw;}if(sh<0){sy+=sh;sh=-sh;}if(dw<0){dx+=dw;dw=-dw;}if(dh<0){dy+=dh;dh=-dh;}
 const ex=apply([m[0],m[1],m[2],m[3],0,0],dw,0),ey=apply([m[0],m[1],m[2],m[3],0,0],0,dh);
 const scaleX=Math.hypot(...ex)/sw,scaleY=Math.hypot(...ey)/sh;
 let nx=1,ny=1,e=0;
 if(cmd.primitive==='widget'||cmd.primitive==='extended'||cmd.primitive==='raw'){
  [nx,ny]=chudCellCounts(sw,sh,scaleX,scaleY,{extended:cmd.primitive!=='widget'});
  if(cmd.primitive==='widget')e=CHUD_TESSELLATION.extendTexels;
  if(nx*ny>CHUD_TESSELLATION.maxCells)return;
 }
 const kx=dw/sw,ky=dh/sh,x0=dx-e*kx,x1=dx+dw+e*kx,y0=dy-e*ky,y1=dy+dh+e*ky;
 const u0=(sx-e)/W,u1=(sx+sw+e)/W,v0=(sy-e)/H,v1=(sy+sh+e)/H;
 const clip=cmd.clip,alpha=cmd.alpha,depth=cmd.depth,m0=m[0],m1=m[1],m2=m[2],m3=m[3],m4=m[4],m5=m[5];
 const ci=clip?clip.inverse:null,cr=clip?clip.rect:null;
 // The grid's corner vertices once per cell corner, emitted per cell in the 1409A8350 order (0,1,2)(0,2,3).
 const vx=new Float64Array(6);
 const vertex=(fx,fy,o)=>{
  const lx=x0+(x1-x0)*fx,ly=y0+(y1-y0)*fy,x=m0*lx+m2*ly+m4,y=m1*lx+m3*ly+m5;
  let cu=.5,cv=.5;
  if(clip){const px=ci[0]*x+ci[2]*y+ci[4],py=ci[1]*x+ci[3]*y+ci[5];cu=(px-cr[0])/cr[2];cv=(py-cr[1])/cr[3];}
  o[0]=x;o[1]=y;o[2]=u0+(u1-u0)*fx;o[3]=v0+(v1-v0)*fy;o[4]=cu;o[5]=cv;
 };
 const q0=new Float64Array(6),q1=new Float64Array(6),q2=new Float64Array(6),q3=new Float64Array(6);
 b.ensure(nx*ny*48);
 const put=q=>b.push8(q[0],q[1],q[2],q[3],q[4],q[5],alpha,depth);
 for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
  vertex(i/nx,j/ny,q0);vertex((i+1)/nx,j/ny,q1);vertex((i+1)/nx,(j+1)/ny,q2);vertex(i/nx,(j+1)/ny,q3);
  put(q0);put(q1);put(q2);put(q0);put(q2);put(q3);
 }
}
export function commandVertices(cmd,out=[]){
 // A raw quad (native-page-hud.js pushQuad: the navpoints' per-vertex projected glyphs and icons): four points in the
 // layer's space, one uv rect in unpadded-source units, no clip; the native text vertex path's two triangles.
 if(cmd.quad){
  const [u0,v0,u1,v1]=cmd.uv,p=cmd.quad,a=cmd.alpha??1,d=cmd.depth??0;
  const q=[[p[0][0],p[0][1],u0,v0,.5,.5,a,d],[p[1][0],p[1][1],u1,v0,.5,.5,a,d],[p[2][0],p[2][1],u1,v1,.5,.5,a,d],[p[3][0],p[3][1],u0,v1,.5,.5,a,d]];
  for(const k of [0,1,2,0,2,3])out.push(...q[k]);
  return out;
 }
 const {matrix:m,width:W,height:H}=cmd;
 let {sx,sy,sw,sh,dx,dy,dw,dh}=cmd;
 // Canvas semantics for negative source/destination sizes.
 if(sw<0){sx+=sw;sw=-sw;}if(sh<0){sy+=sh;sh=-sh;}if(dw<0){dx+=dw;dw=-dw;}if(dh<0){dy+=dh;dh=-dh;}
 const ex=apply([m[0],m[1],m[2],m[3],0,0],dw,0),ey=apply([m[0],m[1],m[2],m[3],0,0],0,dh);
 const scaleX=Math.hypot(...ex)/sw,scaleY=Math.hypot(...ey)/sh;
 // 'widget' / 'extended' / 'raw' go through the bitmap-widget quad builder; anything else
 // ('glyph', 'quad', 'ui') is one untessellated quad.
 let nx=1,ny=1,e=0;
 if(cmd.primitive==='widget'||cmd.primitive==='extended'||cmd.primitive==='raw'){
  [nx,ny]=chudCellCounts(sw,sh,scaleX,scaleY,{extended:cmd.primitive!=='widget'});
  if(cmd.primitive==='widget')e=CHUD_TESSELLATION.extendTexels;
  if(nx*ny>CHUD_TESSELLATION.maxCells)return out;
 }
 // Local rect (dest units) and uv rect (texture units of the unpadded source).
 const kx=dw/sw,ky=dh/sh,x0=dx-e*kx,x1=dx+dw+e*kx,y0=dy-e*ky,y1=dy+dh+e*ky;
 const u0=(sx-e)/W,u1=(sx+sw+e)/W,v0=(sy-e)/H,v1=(sy+sh+e)/H;
 const clip=cmd.clip;
 const vertex=(fx,fy)=>{
  const lx=x0+(x1-x0)*fx,ly=y0+(y1-y0)*fy,[x,y]=apply(m,lx,ly);
  let cu=.5,cv=.5;
  if(clip){const [px,py]=apply(clip.inverse,x,y),[rx,ry,rw,rh]=clip.rect;cu=(px-rx)/rw;cv=(py-ry)/rh;}
  return [x,y,u0+(u1-u0)*fx,v0+(v1-v0)*fy,cu,cv,cmd.alpha,cmd.depth];
 };
 for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
  // 1409A8350 vertex order (x0,y0)(x1,y0)(x1,y1)(x0,y1); split (0,1,2)(0,2,3) (index order untraced).
  const q=[vertex(i/nx,j/ny),vertex((i+1)/nx,j/ny),vertex((i+1)/nx,(j+1)/ny),vertex(i/nx,(j+1)/ny)];
  for(const k of [0,1,2,0,2,3])out.push(...q[k]);
 }
 return out;
}

// ---------------------------------------------------------------------------------------
const VS=`#version 300 es
precision highp float;
layout(location=0) in vec2 aPosition;layout(location=1) in vec2 aTexcoord;layout(location=2) in vec2 aClip;layout(location=3) in vec2 aAlphaDepth;
uniform vec3 uBasis[4];uniform vec4 uScreen;uniform vec4 uScaleOffset;uniform vec4 uProject;uniform int uMode;uniform vec4 uUvRemap;uniform vec2 uScreenScale;
out vec2 vTexcoord;out vec2 vClip;out float vAlpha;
vec3 rotateTowards(vec3 a,vec3 b,float f){
 float d=dot(a,b);float v=2.*d*d/(dot(a,a)*dot(b,b))-1.;float q=min(1.,abs(v));
 float angle=sqrt(1.-q)*(((-.018729*q+.074261)*q-.212114)*q+1.570729);if(v<0.)angle=3.14159265358979-angle;angle*=.5*f;
 vec3 axis=normalize(cross(a,b));float c=cos(angle),s=sin(angle);
 return a*c+cross(axis,a)*s+axis*dot(axis,a)*(1.-c);
}
void main(){
 vec2 p;
 if(uMode==1)p=aPosition*uScreenScale;
 else{
  vec3 top=rotateTowards(uBasis[0],uBasis[1],aPosition.x/1280.),bottom=rotateTowards(uBasis[3],uBasis[2],aPosition.x/1280.);
  vec3 dir=normalize(rotateTowards(bottom,top,aPosition.y/720.));
  dir*=1.+aAlphaDepth.y*uProject.w;
  float invz=1./max(dir.z+uProject.z,.00001);
  p=vec2(uScaleOffset.y*(dir.x*uProject.x*invz)+uScaleOffset.y+uScaleOffset.x,uScaleOffset.w*(dir.y*uProject.y*invz)+uScaleOffset.w+uScaleOffset.z);
 }
 gl_Position=vec4((p.x-uScreen.x*.5)*uScreen.z*2.,(uScreen.y*.5-p.y)*uScreen.w*2.,0.,1.);
 vTexcoord=aTexcoord*uUvRemap.xy+uUvRemap.zw;vClip=aClip;vAlpha=aAlphaDepth.x;
}`;
const FS=`#version 300 es
precision highp float;
uniform sampler2D uTexture;in vec2 vTexcoord;in vec2 vClip;in float vAlpha;out vec4 color;
void main(){
 if(vClip.x<0.||vClip.x>1.||vClip.y<0.||vClip.y>1.)discard;
 color=texture(uTexture,vTexcoord)*vAlpha;
}`;
const FULLSCREEN_VS=`#version 300 es
const vec2 P[3]=vec2[3](vec2(-1.,-1.),vec2(3.,-1.),vec2(-1.,3.));
void main(){gl_Position=vec4(P[gl_VertexID],0.,1.);}`;
// Linear <- display bytes (decode) and display bytes <- linear (encode), IEC 61966-2-1.
const SRGB_GLSL=`vec3 decodeSrgb(vec3 c){return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(vec3(.04045),c));}
vec3 encodeSrgb(vec3 c){c=clamp(c,0.,1.);return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));}`;
const DECODE_FS=`#version 300 es
precision highp float;uniform sampler2D uScene;out vec4 color;${SRGB_GLSL}
void main(){vec4 t=texelFetch(uScene,ivec2(gl_FragCoord.xy),0);color=vec4(decodeSrgb(t.rgb),t.a);}`;
const ENCODE_FS=`#version 300 es
precision highp float;uniform sampler2D uTarget;uniform sampler2D uScene;out vec4 color;${SRGB_GLSL}
void main(){ivec2 p=ivec2(gl_FragCoord.xy);color=vec4(encodeSrgb(texelFetch(uTarget,p,0).rgb),texelFetch(uScene,p,0).a);}`;
// Texture preparation: straight display-encoded RGBA -> premultiplied linear in sRGB storage.
const PREMULTIPLY_FS=`#version 300 es
precision highp float;uniform sampler2D uSource;uniform ivec2 uSize;out vec4 color;${SRGB_GLSL}
void main(){ivec2 p=ivec2(gl_FragCoord.xy)-1;if(p.x<0||p.y<0||p.x>=uSize.x||p.y>=uSize.y){color=vec4(0.);return;}
 vec4 t=texelFetch(uSource,p,0);color=vec4(decodeSrgb(t.rgb)*t.a,t.a);}`;
const FLASH_FS=`#version 300 es
precision highp float;uniform vec4 uColor;out vec4 color;void main(){color=uColor;}`;

function chudPassFlags(win=globalThis.window){
 const p=win?.HaloPrototype??win?.parent?.HaloPrototype;
 return {enabled:p?.chudPass!==false};
}
// Keep physical damage flashes; labels, player HUD and scoreboard are optional presentation.
export function presentationLayerVisible(layer,presentation){
 return layer.kind==='flash'||(!presentation?.cleanFeed&&presentation?.playerInfo!==false);
}
// One compositor per document: layers register here and the preview's post-composite hook
// (preview.js, after the world draw) calls compose(renderer).
export class ChudCompositor{
 constructor(){
  this.layers=new Map();this.hookSeen=false;this.failed=null;this.gl=null;this.textures=new Map();this.frame=0;this.lastStats=null;
 }
 // CHUD modules record through the pass only once the hook has run in this document and
 // the pass has not failed; until then they keep their canvas/CSS layers.
 active(win=globalThis.window){return chudPassFlags(win).enabled&&this.hookSeen&&!this.failed;}
 setLayer(name,layer){if(layer)this.layers.set(name,layer);else this.layers.delete(name);}
 compose(renderer){
  this.hookSeen=true;
  if(!chudPassFlags().enabled||this.failed)return {drawn:false,reason:this.failed??'HaloPrototype.chudPass=false'};
  const presentation=((globalThis.HaloHost||globalThis.window?.parent)||globalThis.window?.parent)?.HaloPresentation;
  const ordered=[...this.layers.values()].filter(l=>l.visible&&presentationLayerVisible(l,presentation)&&(l.kind==='flash'||l.recorder?.commands.length)).sort((a,b)=>a.order-b.order);
  // Nothing to draw: leave the frame and the renderer state untouched.
  if(!ordered.length){this.lastStats={drawn:false,reason:'no-visible-layer'};return this.lastStats;}
  const gl=renderer?.getContext?.();
  try{
   if(!(typeof WebGL2RenderingContext!=='undefined'&&gl instanceof WebGL2RenderingContext))throw Error('CHUD pass requires WebGL2');
   const stats=this.draw(gl,ordered);
   this.lastStats=stats;return stats;
  }catch(error){
   this.failed=String(error?.message||error);this.lastStats={drawn:false,reason:this.failed};
   for(const l of this.layers.values())l.onFailure?.(this.failed);
   return this.lastStats;
  }finally{renderer?.resetState?.();}
 }
 ensure(gl){
  if(this.gl===gl)return;
  this.gl=gl;this.textures.clear();
  const shader=(type,text)=>{const s=gl.createShader(type);gl.shaderSource(s,text);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error('CHUD shader: '+gl.getShaderInfoLog(s));return s;};
  const program=(vs,fs)=>{const p=gl.createProgram();gl.attachShader(p,shader(gl.VERTEX_SHADER,vs));gl.attachShader(p,shader(gl.FRAGMENT_SHADER,fs));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error('CHUD program: '+gl.getProgramInfoLog(p));return p;};
  this.quadProgram=program(VS,FS);this.decodeProgram=program(FULLSCREEN_VS,DECODE_FS);this.encodeProgram=program(FULLSCREEN_VS,ENCODE_FS);
  this.premultiplyProgram=program(FULLSCREEN_VS,PREMULTIPLY_FS);this.flashProgram=program(FULLSCREEN_VS,FLASH_FS);
  const u=(p,names)=>Object.fromEntries(names.map(n=>[n,gl.getUniformLocation(p,n)]));
  this.quadUniforms=u(this.quadProgram,['uBasis','uScreen','uScaleOffset','uProject','uMode','uUvRemap','uScreenScale','uTexture']);
  this.vao=gl.createVertexArray();this.buffer=gl.createBuffer();this.emptyVao=gl.createVertexArray();
  gl.bindVertexArray(this.vao);gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);
  const stride=VERTEX_FLOATS*4;
  for(const [loc,size,offset] of [[0,2,0],[1,2,8],[2,2,16],[3,2,24]]){gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,size,gl.FLOAT,false,stride,offset);}
  gl.bindVertexArray(null);
  this.sceneTexture=gl.createTexture();this.targetTexture=gl.createTexture();this.targetFramebuffer=gl.createFramebuffer();this.prepFramebuffer=gl.createFramebuffer();
  this.size=null;
 }
 resize(gl,width,height){
  if(this.size?.[0]===width&&this.size?.[1]===height)return;
  // Size-keyed sets (11-20): tiles at cell size alternate with full-size presentations; the set of the other size waits
  // (two sizes kept) instead of being reallocated every frame.
  const sets=this.sizeSets??=[];const current=this.size?sets.find(s=>s.width===this.size[0]&&s.height===this.size[1]):null;
  if(this.size&&!current)sets.push({width:this.size[0],height:this.size[1],sceneTexture:this.sceneTexture,targetTexture:this.targetTexture,targetFramebuffer:this.targetFramebuffer,lastUse:++this.sizeTick});
  else if(current)current.lastUse=++this.sizeTick;
  const hit=sets.find(s=>s.width===width&&s.height===height);
  if(hit){this.sceneTexture=hit.sceneTexture;this.targetTexture=hit.targetTexture;this.targetFramebuffer=hit.targetFramebuffer;this.size=[width,height];hit.lastUse=++this.sizeTick;return;}
  if(this.size){this.sceneTexture=gl.createTexture();this.targetTexture=gl.createTexture();this.targetFramebuffer=gl.createFramebuffer();}
  while(sets.length>1){sets.sort((a,b)=>a.lastUse-b.lastUse);const e=sets.shift();gl.deleteTexture(e.sceneTexture);gl.deleteTexture(e.targetTexture);gl.deleteFramebuffer(e.targetFramebuffer);}
  const alloc=(t,internal,format)=>{gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,internal,width,height,0,format,gl.UNSIGNED_BYTE,null);
   for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);};
  // copyTexSubImage2D needs the frame's own components: an alpha:false canvas is RGB.
  const alpha=gl.getContextAttributes()?.alpha!==false;
  alloc(this.sceneTexture,alpha?gl.RGBA8:gl.RGB8,alpha?gl.RGBA:gl.RGB);alloc(this.targetTexture,gl.SRGB8_ALPHA8,gl.RGBA);
  gl.bindFramebuffer(gl.FRAMEBUFFER,this.targetFramebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.targetTexture,0);
  if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('SRGB8_ALPHA8 CHUD target incomplete');
  this.size=[width,height];
 }
 // Premultiplied linear texture with one transparent texel ring (border sampling).
 texture(gl,source,version){
  let entry=this.textures.get(source);
  if(entry&&entry.version===version){entry.frame=this.frame;return entry;}
  const [w,h]=sourceSize(source);if(!(w>0&&h>0))return null;
  if(!entry){entry={texture:gl.createTexture()};this.textures.set(source,entry);}
  // Straight display-encoded bytes, exactly as the CHUD modules computed them.
  const staging=gl.createTexture(),pixel=[gl.UNPACK_FLIP_Y_WEBGL,gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.UNPACK_ALIGNMENT].map(k=>[k,(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,k)]);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
  try{
   gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,staging);
   gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,source);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
  }finally{for(const [k,v] of pixel)gl.pixelStorei(k,v);}
  gl.bindTexture(gl.TEXTURE_2D,entry.texture);
  if(entry.w!==w||entry.h!==h){
   gl.texImage2D(gl.TEXTURE_2D,0,gl.SRGB8_ALPHA8,w+2,h+2,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
   for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);
   entry.w=w;entry.h=h;
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER,this.prepFramebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,entry.texture,0);
  gl.viewport(0,0,w+2,h+2);gl.disable(gl.BLEND);gl.useProgram(this.premultiplyProgram);
  gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,staging);
  gl.uniform1i(gl.getUniformLocation(this.premultiplyProgram,'uSource'),0);gl.uniform2i(gl.getUniformLocation(this.premultiplyProgram,'uSize'),w,h);
  gl.bindVertexArray(this.emptyVao);gl.drawArrays(gl.TRIANGLES,0,3);
  // Unbind before delete (Chromium reports deleted textures as still bound).
  gl.bindTexture(gl.TEXTURE_2D,null);gl.deleteTexture(staging);
  entry.version=version;entry.frame=this.frame;return entry;
 }
 evict(gl){
  for(const [source,entry] of this.textures){
   if(this.frame-entry.frame<=600)continue;
   gl.bindTexture(gl.TEXTURE_2D,null);gl.deleteTexture(entry.texture);this.textures.delete(source);
  }
 }
 draw(gl,layers){
  this.ensure(gl);this.frame++;
  if(this.frame<=3)for(let i=0;i<8&&gl.getError()!==gl.NO_ERROR;i++);
  const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight;
  this.resize(gl,width,height);
  for(const cap of [gl.SCISSOR_TEST,gl.DEPTH_TEST,gl.STENCIL_TEST,gl.CULL_FACE,gl.DITHER,gl.POLYGON_OFFSET_FILL,gl.SAMPLE_ALPHA_TO_COVERAGE,gl.RASTERIZER_DISCARD])gl.disable(cap);
  gl.colorMask(true,true,true,true);gl.depthMask(false);
  // 1. Frame -> RGBA8 copy -> SRGB8_ALPHA8 target (same bytes).
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.sceneTexture);
  gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,width,height);
  gl.bindFramebuffer(gl.FRAMEBUFFER,this.targetFramebuffer);gl.viewport(0,0,width,height);gl.disable(gl.BLEND);
  gl.useProgram(this.decodeProgram);gl.uniform1i(gl.getUniformLocation(this.decodeProgram,'uScene'),0);
  gl.bindVertexArray(this.emptyVao);gl.drawArrays(gl.TRIANGLES,0,3);
  // 2. Layers in native order.
  const frame=chudFrame(width,height),stats={drawn:true,width,height,layers:[],batches:0,vertices:0};
  for(const layer of layers){
   if(layer.kind==='flash')stats.layers.push(this.drawFlash(gl,layer));
   else stats.layers.push(this.drawQuads(gl,layer,frame,stats));
   gl.bindFramebuffer(gl.FRAMEBUFFER,this.targetFramebuffer);gl.viewport(0,0,width,height);
  }
  // 3. Target -> frame, re-encoded byte for byte; the frame keeps its own alpha.
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,width,height);gl.disable(gl.BLEND);gl.useProgram(this.encodeProgram);
  gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.targetTexture);gl.uniform1i(gl.getUniformLocation(this.encodeProgram,'uTarget'),0);
  gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,this.sceneTexture);gl.uniform1i(gl.getUniformLocation(this.encodeProgram,'uScene'),1);
  gl.bindVertexArray(this.emptyVao);gl.drawArrays(gl.TRIANGLES,0,3);
  gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,null);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,null);gl.bindVertexArray(null);
  this.evict(gl);
  // getError is a synchronous GPU round trip: check only the first frames, where an
  // incompatible frame format or driver would show up (pending errors cleared first).
  if(this.frame<=3){const error=gl.getError();if(error)throw Error('CHUD pass GL error 0x'+error.toString(16));}
  return stats;
 }
 drawQuads(gl,layer,frame,stats){
  const commands=layer.recorder?.commands??[],result={name:layer.name,commands:commands.length,unsupported:[...(layer.recorder?.unsupported??[])]};
  if(!commands.length)return result;
  // Build vertex runs per texture in command order.
  const runs=[];let data=[];
  for(const cmd of commands){
   const before=data.length;commandVertices(cmd,data);if(data.length===before)continue;
   const last=runs.at(-1);
   if(last&&last.source===cmd.source&&last.version===cmd.version)last.count+=(data.length-before)/VERTEX_FLOATS;
   else runs.push({source:cmd.source,version:cmd.version,first:before/VERTEX_FLOATS,count:(data.length-before)/VERTEX_FLOATS,w:cmd.width,h:cmd.height});
  }
  // Textures first: preparation uses its own framebuffer and program.
  const prepared=runs.map(r=>this.texture(gl,r.source,r.version));
  gl.bindFramebuffer(gl.FRAMEBUFFER,this.targetFramebuffer);gl.viewport(0,0,frame.width,frame.height);
  gl.useProgram(this.quadProgram);const U=this.quadUniforms;
  gl.uniform3fv(U.uBasis,BASIS.flat());gl.uniform4f(U.uScreen,frame.width,frame.height,1/frame.width,1/frame.height);
  gl.uniform4f(U.uScaleOffset,frame.marginX,frame.halfX,frame.marginY,frame.halfY);gl.uniform4f(U.uProject,frame.projectX,frame.projectY,DEST_OFFSET_Z,DEPTH_SCALE);
  gl.uniform1i(U.uMode,layer.mode==='screen'?1:0);gl.uniform1i(U.uTexture,0);
  // Screen layers record in their own device-pixel space (the stage); map it to the buffer.
  const [sw,sh]=layer.screenSize??[frame.width,frame.height];gl.uniform2f(U.uScreenScale,frame.width/sw,frame.height/sh);
  gl.bindVertexArray(this.vao);gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STREAM_DRAW);
  gl.enable(gl.BLEND);gl.blendEquationSeparate(gl.FUNC_ADD,gl.FUNC_ADD);
  // Mode 3 (SRC_ALPHA/INV_SRC_ALPHA) on straight colour == ONE/INV_SRC_ALPHA on premultiplied.
  gl.blendFuncSeparate(gl.ONE,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  gl.activeTexture(gl.TEXTURE0);
  runs.forEach((r,i)=>{
   const t=prepared[i];if(!t)return;
   gl.bindTexture(gl.TEXTURE_2D,t.texture);
   // Unpadded uv -> padded texture uv.
   gl.uniform4f(U.uUvRemap,r.w/(r.w+2),r.h/(r.h+2),1/(r.w+2),1/(r.h+2));
   gl.drawArrays(gl.TRIANGLES,r.first,r.count);stats.batches++;
  });
  stats.vertices+=data.length/VERTEX_FLOATS;result.batches=runs.length;
  return result;
 }
 drawFlash(gl,layer){
  const mode=CHUD_BLEND_MODES[layer.blendMode];
  if(!mode)return {name:layer.name,drawn:false,reason:'blend-mode-'+layer.blendMode+'-untraced'};
  const f=n=>gl[n];
  gl.enable(gl.BLEND);gl.blendEquationSeparate(f(mode.color[2]),f(mode.alpha[2]));
  gl.blendFuncSeparate(f(mode.color[0]),f(mode.color[1]),f(mode.alpha[0]),f(mode.alpha[1]));
  gl.useProgram(this.flashProgram);gl.uniform4fv(gl.getUniformLocation(this.flashProgram,'uColor'),layer.color);
  gl.bindVertexArray(this.emptyVao);gl.drawArrays(gl.TRIANGLES,0,3);
  return {name:layer.name,drawn:true,blendMode:layer.blendMode,blend:mode.name,color:layer.color};
 }
}
let compositor=null;
export function chudCompositor(){return compositor??=new ChudCompositor();}
