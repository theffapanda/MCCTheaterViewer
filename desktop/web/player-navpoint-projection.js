// Position-dependent CHUD projection for overhead text. Reuses the HUD basis.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HaloPlayerNavpointProjection=api;})(globalThis,function(){
 'use strict';
 function create(width,height,hud){
  if(!(width>0&&height>0)||typeof hud?.project!=='function')throw Error('Invalid navpoint viewport/projection');
  // Retail 2ED4B7..2ED592: expand virtual width above 16:9; below it,
  // contract the safe rectangle vertically. Do not stretch glyphs with aspect.
  const aspect=(width/height)/(16/9),virtualWidth=1280*Math.max(1,aspect),verticalScale=Math.min(1,aspect),centerY=(height-1)/2;
  function project(x,y){const p=hud.project(x*1280/virtualWidth,y,width,height);return {x:p.x,y:centerY+(p.y-centerY)*verticalScale};}
  function unproject(x,y){
   let u=x/width*virtualWidth,v=y/height*720;
   // Invert the same forward projection used for the glyphs. This keeps the
   // world-space head anchor fixed even outside the HUD's safe rectangle.
   for(let i=0;i<12;i++){
    const p=project(u,v),ex=p.x-x,ey=p.y-y;
    if(Math.hypot(ex,ey)<1e-6)return {x:u,y:v};
    const e=.25,px=project(u+e,v),py=project(u,v+e),a=(px.x-p.x)/e,b=(py.x-p.x)/e,c=(px.y-p.y)/e,d=(py.y-p.y)/e,det=a*d-b*c;
    if(!Number.isFinite(det)||Math.abs(det)<1e-12)break;
    u-=(d*ex-b*ey)/det;v-=(-c*ex+a*ey)/det;
   }
   const p=project(u,v);
   return Number.isFinite(u)&&Number.isFinite(v)&&Math.hypot(p.x-x,p.y-y)<.01?{x:u,y:v}:null;
  }
  // clipX0: MCC 1802F4316..433C reveal clip (text-local x); glyphs left of it are cut and
  // the origin becomes the midpoint of [clipX0, bounds right] (1802F438E..4432).
  // offsetY: descriptor translation in virtual units (1802F4406: text above the icon).
  // edgeFacing: 2EE0D8 parent for an entry with projection overflow > 0 (1802F3EF9, see
  // HaloPlayerNavpoints.textParent): x axis (b,-a), y axis (a,b), where (a,b) is the anchor minus
  // the HUD viewport centre, normalized unless already unit length (0.0001 tolerance).
  function quads(geometry,screenX,screenY,scale,clipX0=null,offsetY=0,edgeFacing=false){
   const unprojected=unproject(screenX,screenY);if(!unprojected)return [];
   let xa=[1,0],ya=[0,1];
   if(edgeFacing){
    let a=unprojected.x-virtualWidth*.5,b=unprojected.y-720*.5;const length=Math.hypot(a,b);
    if(!(Math.abs(length-1)<.0001)&&length>0){a/=length;b/=length;}
    xa=[b,-a];ya=[a,b];
   }
   const at=(lx,ly)=>project(unprojected.x+lx*xa[0]+ly*ya[0],unprojected.y+lx*xa[1]+ly*ya[1]);
   const b=geometry.bounds,clip=Number.isFinite(clipX0)?clipX0:null,ox=clip===null?(b[0]+b[2])*.5:(b[2]-clip)*.5+clip,oy=b[3];
   return geometry.quads.flatMap(q=>{
    let qx=q.x,qw=q.w,cut=0;
    if(clip!==null&&qx<clip){if(qx+qw<=clip)return [];cut=(clip-qx)/qw;qw-=clip-qx;qx=clip;}
    const x=(qx-ox)*scale,y=offsetY+(q.y-oy)*scale,w=qw*scale,h=q.h*scale;
    return [{g:q.g,cut,points:[at(x,y),at(x+w,y),at(x+w,y+h),at(x,y+h)]}];
   });
  }
  return {project,unproject,quads,virtualWidth};
 }
 // One atlas, two triangles per glyph, just as the native text vertex path.
 // A WebGL surface avoids Canvas triangle clipping seams through the letters.
 class GlyphSurface{
  // textureRgb: chud_navpoint multiplies texel rgb by colour A; text atlases use alpha only.
  constructor(image,{textureRgb=false}={}){
   this.canvas=document.createElement('canvas');
   const gl=this.gl=this.canvas.getContext('webgl',{alpha:true,premultipliedAlpha:true,antialias:false});
   if(!gl)throw Error('Navpoint glyph projection requires WebGL');
   const shader=(type,source)=>{const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;};
   const program=gl.createProgram();
   gl.attachShader(program,shader(gl.VERTEX_SHADER,'attribute vec2 p;attribute vec2 uv;attribute vec4 color;uniform vec2 viewport;varying vec2 tex;varying vec4 tint;void main(){gl_Position=vec4(p.x/viewport.x*2.-1.,1.-p.y/viewport.y*2.,0.,1.);tex=uv;tint=color;}'));
   // Alpha = draw-state scalar EF.w (MCC 1802F44B5..44BF: entry +0x70 x entry +0x14).
   // Target is R8G8B8A8_UNORM_SRGB with gamma2 off (H3EK 1408B3D57, halo3.dll 180275DB3/1802791FE):
   // the linear tint x texel is sRGB-encoded (chud-simple.mjs chudDisplayChannel).
   gl.attachShader(program,shader(gl.FRAGMENT_SHADER,'precision mediump float;uniform sampler2D atlas;uniform float textureRgb;varying vec2 tex;varying vec4 tint;vec3 enc(vec3 c){c=clamp(c,0.,1.);return mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));}void main(){vec4 t=texture2D(atlas,tex);float a=t.a*tint.a;gl_FragColor=vec4(enc(tint.rgb*mix(vec3(1.),t.rgb,textureRgb))*a,a);}'));
   gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));gl.useProgram(program);
   this.viewport=gl.getUniformLocation(program,'viewport');gl.uniform1f(gl.getUniformLocation(program,'textureRgb'),textureRgb?1:0);
   gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer=gl.createBuffer());
   for(const [name,size,offset] of [['p',2,0],['uv',2,8],['color',4,16]]){const loc=gl.getAttribLocation(program,name);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,size,gl.FLOAT,false,32,offset);}
   gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
   gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
   gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
   this.imageWidth=image.width;this.imageHeight=image.height;
  }
  draw(quads,width,height,dpr){
   const gl=this.gl,w=Math.round(width*dpr),h=Math.round(height*dpr);
   if(this.canvas.width!==w||this.canvas.height!==h){this.canvas.width=w;this.canvas.height=h;}
   gl.viewport(0,0,w,h);gl.uniform2f(this.viewport,width,height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
   const vertices=new Float32Array(quads.length*6*8);let at=0;
   for(const q of quads){
    const g=q.g,cut=q.cut||0,u=(g.x+g.w*cut)/this.imageWidth,v=g.y/this.imageHeight,uw=g.w*(1-cut)/this.imageWidth,vh=g.h/this.imageHeight;
    const uv=[[u,v],[u+uw,v],[u+uw,v+vh],[u,v+vh]],color=[(q.color>>16&255)/255,(q.color>>8&255)/255,(q.color&255)/255,Number.isFinite(q.alpha)?q.alpha:1];
    for(const i of [0,1,2,0,2,3]){vertices.set([q.points[i].x,q.points[i].y,...uv[i],...color],at);at+=8;}
   }
   gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,quads.length*6);
   return this.canvas;
  }
 }
 return {create,GlyphSurface};
});
