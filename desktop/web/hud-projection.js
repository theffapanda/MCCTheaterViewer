// CHUD projection: H3EK ui/chud/globals; verified against retained MCC GPU vertices.
(function(root){
 'use strict';
 const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),unit=a=>a.map(x=>x/Math.hypot(...a)),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
 // Bound MCC basis includes the engine's pixel-center/aspect correction.
 const basis=[[-.09382078051567078,.07811303436756134,.9925200939178467],[.09382078051567078,.07811303436756134,.9925200939178467],[.09382078051567078,-.07811303436756134,.9925200939178467],[-.09382078051567078,-.07811303436756134,.9925200939178467]];
 function rotate(a,b,f){
  const d=dot(a,b),v=2*d*d/(dot(a,a)*dot(b,b))-1,q=Math.min(1,Math.abs(v));
  let angle=Math.sqrt(1-q)*(((-.018729*q+.074261)*q-.212114)*q+1.570729);if(v<0)angle=Math.PI-angle;angle*=.5*f;
  const axis=unit(cross(a,b)),c=Math.cos(angle),s=Math.sin(angle),k=cross(axis,a);
  return a.map((x,i)=>x*c+k[i]*s+axis[i]*dot(axis,a)*(1-c));
 }
 function direction(x,y){const top=rotate(basis[0],basis[1],x/1280),bottom=rotate(basis[3],basis[2],x/1280);return unit(rotate(bottom,top,y/720));}
 function projected(p,width,height){
  const marginX=Math.floor(width*.065),marginY=Math.floor(height*.065),halfX=(width-2*marginX-1)/2,halfY=(height-2*marginY-1)/2;
  const z=p[2]-.95,px=(basis[0][2]-.95)/Math.abs(basis[0][0]),py=(basis[0][2]-.95)/Math.abs(basis[0][1]);
  return {x:marginX+halfX*(1+p[0]*px/z),y:marginY+halfY*(1+p[1]*py/z),nativeDepth:p[2]};
 }
 function project(x,y,width,height){return projected(direction(x,y),width,height);}
 const grids=new Map(),meshes=new Map();
 function grid(extendBorder){
  if(grids.has(extendBorder))return grids.get(extendBorder);
  const points=[],indices=[],nx=80,ny=45;
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){let u=i/nx,v=j/ny;if(extendBorder){u=u*1.25-.125;v=v*1.25-.125;}points.push({u,v,p:direction(u*1408-64,v*848-64)});}
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){const a=j*(nx+1)+i,b=a+1,c=a+nx+1,d=c+1;indices.push(a,b,c,c,b,d);}
  const value={points,indices};grids.set(extendBorder,value);return value;
 }
 function mesh(width,height,extendBorder){
  const key=[width,height,!!extendBorder].join(':');if(meshes.has(key))return meshes.get(key);
  const {points,indices}=grid(!!extendBorder),vertices=points.map(({u,v,p})=>{const q=projected(p,width,height);return [q.x/width*2-1,1-q.y/height*2,u,v,q.nativeDepth];}),data=new Float32Array(indices.length*5);
  for(let i=0;i<indices.length;i++)data.set(vertices[indices[i]],i*5);
  meshes.set(key,data);if(meshes.size>8)meshes.delete(meshes.keys().next().value);return data;
 }
 // Render each layer once in tag coordinates, then project a fine mesh. Geometry is
 // rebuilt only on resize; animation, text and equipment still use replay time.
 function create(canvas){
  // Share authored projection directions across layers, prepared before play.
  grid(false);grid(true);
  const gl=canvas.getContext('webgl',{alpha:true,premultipliedAlpha:true,preserveDrawingBuffer:true});
  if(!gl)throw Error('Native HUD projection requires WebGL');
  const source=document.createElement('canvas');source.width=2816;source.height=1696;const ctx=source.getContext('2d');
  function shader(type,text){const s=gl.createShader(type);gl.shaderSource(s,text);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;}
  const program=gl.createProgram();gl.attachShader(program,shader(gl.VERTEX_SHADER,'attribute vec2 p; attribute vec2 uv; attribute float nativeDepth; uniform float depth; uniform vec2 screenCenter; varying vec2 v; void main(){v=uv;float k=1.+depth*0.00014681072207167745;float f=k*(nativeDepth-.95)/max(k*nativeDepth-.95,.00001);gl_Position=vec4(screenCenter+(p-screenCenter)*f,0.,1.);}'));gl.attachShader(program,shader(gl.FRAGMENT_SHADER,'precision mediump float; varying vec2 v; uniform sampler2D image; void main(){gl_FragColor=texture2D(image,v);}'));gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));gl.useProgram(program);
  const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);for(const [name,offset,size]of [['p',0,2],['uv',8,2],['nativeDepth',16,1]]){const a=gl.getAttribLocation(program,name);gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,size,gl.FLOAT,false,20,offset);}
  const texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,source.width,source.height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  let last='',count=0,allocated=true,previousBounds=null;const patch=document.createElement('canvas'),patchContext=patch.getContext('2d');
  function prepare(width,height,dpr=1,extendBorder=false){
   canvas.style.width=width+'px';canvas.style.height=height+'px';const key=[width,height,dpr,extendBorder].join(':');
   if(key!==last){last=key;canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);gl.viewport(0,0,canvas.width,canvas.height);const vertices=mesh(width,height,extendBorder);count=vertices.length/5;gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
   }
  }
  return {prepare,begin(width,height,dpr=1,extendBorder=false,depth=0){
   prepare(width,height,dpr,extendBorder);gl.uniform1f(gl.getUniformLocation(program,'depth'),depth);gl.uniform2f(gl.getUniformLocation(program,'screenCenter'),-1/width,1/height);
   ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,source.width,source.height);ctx.setTransform(2,0,0,2,128,128);return ctx;
  },end(bounds){
   gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
   if(!bounds){gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);allocated=true;previousBounds=[0,0,source.width,source.height];}
   else{
    // Bounds are in the same authored coordinates as the 2D drawing commands.
    // Upload the union with the previous bounds so moved/faded marks are erased.
    const next=[Math.max(0,Math.min(source.width,Math.floor(bounds[0]*2+128)-4)),Math.max(0,Math.min(source.height,Math.floor(bounds[1]*2+128)-4)),Math.max(0,Math.min(source.width,Math.ceil(bounds[2]*2+128)+4)),Math.max(0,Math.min(source.height,Math.ceil(bounds[3]*2+128)+4))];
    const area=previousBounds?[Math.min(next[0],previousBounds[0]),Math.min(next[1],previousBounds[1]),Math.max(next[2],previousBounds[2]),Math.max(next[3],previousBounds[3])]:next;
    if(!allocated){gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,source.width,source.height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);allocated=true;}
    const width=area[2]-area[0],height=area[3]-area[1];
    if(width>0&&height>0){if(patch.width!==width)patch.width=width;if(patch.height!==height)patch.height=height;patchContext.globalCompositeOperation='copy';patchContext.drawImage(source,area[0],area[1],width,height,0,0,width,height);gl.texSubImage2D(gl.TEXTURE_2D,0,area[0],area[1],gl.RGBA,gl.UNSIGNED_BYTE,patch);}
    previousBounds=next;
   }
   gl.drawArrays(gl.TRIANGLES,0,count);
  },ctx};
 }
 // H3EK 9A2310 / halo3.dll 1802EC6F8 frame for the screen -> curved-HUD mapper
 // (9AC600 / 1802ECC64): the same corners, sphere offset and CHUD rect `projected` uses.
 function frame(width,height){
  const marginX=Math.floor(width*.065),marginY=Math.floor(height*.065),halfX=(width-2*marginX-1)/2,halfY=(height-2*marginY-1)/2,f60=-.95;
  return {corners:basis.map(c=>[...c]),f60,f68:(f60+basis[1][2])/basis[1][0],f6C:(f60+basis[1][2])/basis[1][1],left:marginX,top:marginY,halfWidth:halfX,halfHeight:halfY};
 }
 // Element sizes for per-frame draws, kept by a ResizeObserver: reading clientWidth/clientHeight after the page's per-frame DOM
 // text updates forces a synchronous layout on every read. A size not yet seen (or 0: element hidden) is read live.
 const sizes=new WeakMap(),observer=typeof ResizeObserver==='function'?new ResizeObserver(entries=>{for(const e of entries)sizes.set(e.target,[e.target.clientWidth,e.target.clientHeight]);}):null;
 root.HaloElementSize=el=>{
  const known=sizes.get(el);if(known&&known[0]>0&&known[1]>0)return known;
  const live=[el.clientWidth,el.clientHeight];if(!observer)return live;
  if(!known)observer.observe(el);sizes.set(el,live);return live;
 };
 root.HaloHudProjection={project,create,frame};
})(typeof window!=='undefined'?window:globalThis);
