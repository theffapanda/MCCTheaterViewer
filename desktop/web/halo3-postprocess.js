/* MCC Halo 3 postprocess passes, recovered from Construct frame 9132.
 * Parameters are frame/map inputs, not image-matching adjustments. */
(function(root){
 'use strict';
 const vertex=`#version 300 es
 out vec2 uv;void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));uv=p;gl_Position=vec4(p*2.-1.,0.,1.);}`;
 const fragment=`#version 300 es
 precision highp float;
 precision highp sampler2D;
 in vec2 uv;out vec4 color;
 uniform sampler2D input0;uniform sampler2D input1;
 uniform int pass;uniform vec2 pixelSize;uniform vec2 outputSize;
 uniform vec4 scale;uniform float hdrScale;uniform float yDirection;
 uniform vec4 kernel[5];
 vec4 sample0(vec2 offset){return texture(input0,uv+offset*pixelSize*vec2(1.,yDirection));}
 vec4 block0(){vec4 a=sample0(vec2(-1.,-1.));a+=sample0(vec2(1.,-1.));a+=sample0(vec2(-1.,1.));a+=sample0(vec2(1.,1.));return a*.25;}
 vec4 bloomCurve(vec3 c){float l=dot(c,vec3(.299,.587,.114));return vec4(l>0.?c*(max(l*scale.y,l-scale.x)/l):vec3(0.),l);}
 void main(){
  if(pass==0){color=block0();return;}
  // The native disassembly prints this 1e-8 seed as 0.000000. It is
  // present in H3's shader source and affects half-float rounding.
  if(pass==1){vec3 c=sample0(vec2(-1.,-1.)).rgb+vec3(.00000001);c+=sample0(vec2(1.,-1.)).rgb;c+=sample0(vec2(-1.,1.)).rgb;c+=sample0(vec2(1.,1.)).rgb;color=bloomCurve(c*hdrScale*.25);return;}
  if(pass==2){vec2 d=pixelSize*vec2(1.,yDirection);vec3 c=texture(input1,uv-d).rgb+vec3(.00000001);c+=texture(input1,uv+vec2(d.x,-d.y)).rgb;c+=texture(input1,uv+vec2(-d.x,d.y)).rgb;c+=texture(input1,uv+d).rgb;vec2 q=uv+.5/outputSize*vec2(1.,yDirection);color=max(texture(input0,q),bloomCurve(c*.25));return;}
  if(pass==3){vec4 c=vec4(0.);for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){float w=(x==0?2.:1.)*(y==0?2.:1.)/16.;c+=sample0(vec2(x,y)*2.)*w;}color=c;return;}
  if(pass==4){vec4 c=sample0(vec2(-2.3,.5))*120.;c=sample0(vec2(-4.1,.5))*10.+c;c+=sample0(vec2(-.5,.5))*252.;c+=sample0(vec2(1.3,.5))*120.;c+=sample0(vec2(3.1,.5))*10.;color=c/512.;return;}
  if(pass==5){vec4 c=sample0(kernel[1].xy)*kernel[1].z;c=sample0(kernel[0].xy)*kernel[0].z+c;for(int i=2;i<5;i++)c+=sample0(kernel[i].xy)*kernel[i].z;color=c*scale;return;}
  // Native exposure_downsample samples weight_sampler and source_sampler at the same D3D texcoord
  // (v down from the screen top). The weight bitmap is uploaded row 0 (its top) at t = 0, so on
  // bottom-up targets (yDirection < 0) it is read at 1 - v to keep its top on the screen top.
  if(pass==8){vec3 sum=vec3(0.);for(int x=-3;x<=3;x+=2)for(int y=-7;y<=7;y+=2){vec2 q=uv+vec2(x,y)*pixelSize*vec2(1.,yDirection);float weight=texture(input1,yDirection<0.?vec2(q.x,1.-q.y):q).g,intensity=texture(input0,q).a;sum+=weight*vec3(log2(.00001+intensity),intensity,1.);}vec2 average=sum.xy/sum.z;color=vec4(log2(.00001+average.y)*scale.x+average.x*(1.-scale.x));return;}
  vec4 a=texture(input0,uv),b=texture(input1,uv);color=pass==6?vec4(a.rgb*scale.rgb+b.rgb,1.):vec4(a.rgb*scale.rgb*b.a+b.rgb,b.a);
 }`;
 const f32=Math.fround;
 class Postprocess{
  // Restoration invalidates every raw object even when no method observed the
  // lost interval. The page owner must create a fresh instance and scene.
  constructor(gl,{deferCompilation=false}={}){this.gl=gl;this.resources=[];this.targets=new Map();if(!gl.getExtension('EXT_color_buffer_float'))throw Error('Native postprocess requires float color buffers');this.program=deferCompilation?null:this.compile(fragment);this.vao=gl.createVertexArray();this.resources.push(['VertexArray',this.vao]);this.uniforms=new Map();this.contextCanvas=gl.canvas;this.invalidateContext=()=>{this.contextInvalidated=true;};this.contextCanvas?.addEventListener('webglcontextlost',this.invalidateContext);this.contextCanvas?.addEventListener('webglcontextrestored',this.invalidateContext);}
  async compileAsync(fs){
   const gl=this.gl;if(this.disposed||this.contextInvalidated||gl.isContextLost())throw Error('Postprocess preparation cancelled');
   const p=gl.createProgram(),shaders=[],parallel=gl.getExtension('KHR_parallel_shader_compile'),resource=['Program',p];this.resources.push(resource);
   try{
    for(const[type,source]of[[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fs]]){const shader=gl.createShader(type);shaders.push(shader);gl.shaderSource(shader,source);gl.compileShader(shader);gl.attachShader(p,shader);}
    gl.linkProgram(p);
    // Query compile/link status only after the driver's parallel work finishes.
    // Without the extension, the remaining driver validation is atomic.
    await new Promise(resolve=>setTimeout(resolve,0));
    if(parallel)for(;;){if(this.disposed||this.contextInvalidated||gl.isContextLost())throw Error('Postprocess preparation cancelled');if(gl.getProgramParameter(p,parallel.COMPLETION_STATUS_KHR))break;await new Promise(resolve=>setTimeout(resolve,5));}
    if(this.disposed||this.contextInvalidated||gl.isContextLost())throw Error('Postprocess preparation cancelled');
    for(const shader of shaders)if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));return p;
   }catch(error){const index=this.resources.indexOf(resource);if(index>=0){this.resources.splice(index,1);if(!this.contextInvalidated&&!gl.isContextLost())gl.deleteProgram(p);}throw error;}
   finally{if(!this.contextInvalidated&&!gl.isContextLost())for(const shader of shaders)gl.deleteShader(shader);}
  }
  prepare(){
   if(this.disposed||this.contextInvalidated||this.gl.isContextLost())return Promise.reject(Error('Postprocess preparation cancelled'));
   if(!this.preparation)this.preparation=(async()=>{if(!this.program){const program=await this.compileAsync(fragment);if(this.disposed)throw Error('Postprocess preparation cancelled');this.program=program;}if(!root.Halo3FinalComposite)throw Error('Native final composite module missing');return this;})();
   return this.preparation;
  }
  compile(fs){if(this.disposed||this.contextInvalidated||this.gl.isContextLost())throw Error('Postprocess preparation cancelled');const gl=this.gl,p=gl.createProgram();this.resources.push(['Program',p]);for(const[type,source]of[[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fs]]){const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));gl.attachShader(p,s);gl.deleteShader(s);}gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));return p;}
  validateTarget(name,width,height){
   const gl=this.gl,label='Native postprocess target '+name+' ('+width+'x'+height+')';
   if(this.disposed)throw Error(label+': disposed');
   if(gl.isContextLost()){this.contextInvalidated=true;throw Error(label+': WebGL context lost');}
   if(this.contextInvalidated)throw Error(label+': rebuild resources after WebGL context loss');
   if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1)throw Error(label+': positive integer dimensions required');
   this.targetLimits??={texture:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.MAX_TEXTURE_SIZE),viewport:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.MAX_VIEWPORT_DIMS)};
   const limit=this.targetLimits;if(width>limit.texture||height>limit.texture||width>limit.viewport[0]||height>limit.viewport[1])throw Error(label+': exceeds WebGL limits (texture '+limit.texture+', viewport '+limit.viewport[0]+'x'+limit.viewport[1]+')');
  }
  allocationBindings(){const gl=this.gl,active=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.ACTIVE_TEXTURE),read=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.READ_FRAMEBUFFER_BINDING),draw=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DRAW_FRAMEBUFFER_BINDING),unpack=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.PIXEL_UNPACK_BUFFER_BINDING);gl.activeTexture(gl.TEXTURE0);const texture=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.TEXTURE_BINDING_2D);gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,null);return {active,read,draw,texture,unpack};}
  restoreAllocation(bindings,old,next){const gl=this.gl,replace=(value,key)=>old&&next&&value===old[key]?next[key]:value;gl.bindFramebuffer(gl.READ_FRAMEBUFFER,replace(bindings.read,'framebuffer'));gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,replace(bindings.draw,'framebuffer'));gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,replace(bindings.texture,'texture'));gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,bindings.unpack);gl.activeTexture(bindings.active);}
  unavailableTarget(name,width,height,internal,status){const gl=this.gl,error=gl.getError();return Error('Native postprocess target '+name+' ('+width+'x'+height+', format 0x'+internal.toString(16)+') unavailable: framebuffer 0x'+status.toString(16)+', GL error 0x'+error.toString(16));}
  target(name,width,height,internal){
   const gl=this.gl;internal??=gl.RGBA16F;this.validateTarget(name,width,height);const old=this.targets.get(name);if(old&&old.width===width&&old.height===height&&old.internal===internal)return old;
   // Size-keyed cache (11-20): multi-view tiles render at their cell size between full-size presentations, so a
   // target of the other size is kept (two sizes per name, least recently used dropped) instead of reallocated.
   const cached=this.cachedTarget('targets',name,width,height,internal);if(cached){this.targets.set(name,cached);this.targetRevision=(this.targetRevision||0)+1;return cached;}
   const bindings=this.allocationBindings();let texture,framebuffer,result;
   try{
    texture=gl.createTexture();framebuffer=gl.createFramebuffer();if(!texture||!framebuffer)throw Error('Native postprocess target '+name+' ('+width+'x'+height+'): allocation failed');
    gl.bindTexture(gl.TEXTURE_2D,texture);gl.texImage2D(gl.TEXTURE_2D,0,internal,width,height,0,gl.RGBA,internal===gl.RGBA16F?gl.HALF_FLOAT:internal===gl.RGB10_A2?gl.UNSIGNED_INT_2_10_10_10_REV:internal===gl.RGBA32F?gl.FLOAT:gl.UNSIGNED_BYTE,null);for(const k of[gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.LINEAR);for(const k of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);const status=gl.checkFramebufferStatus(gl.FRAMEBUFFER);if(status!==gl.FRAMEBUFFER_COMPLETE)throw this.unavailableTarget(name,width,height,internal,status);
    result={texture,framebuffer,width,height,internal};this.targets.set(name,result);this.targetRevision=(this.targetRevision||0)+1;
    for(const evicted of this.cacheTarget('targets',name,result)){gl.deleteFramebuffer(evicted.framebuffer);gl.deleteTexture(evicted.texture);}return result;
   }finally{if(!result){if(framebuffer)gl.deleteFramebuffer(framebuffer);if(texture)gl.deleteTexture(texture);}this.restoreAllocation(bindings,result?old:null,result);}
  }
  uniform(program,name){this.programUniforms??=new Map();let locations=this.programUniforms.get(program);if(!locations){locations=new Map();this.programUniforms.set(program,locations);}if(!locations.has(name))locations.set(name,this.gl.getUniformLocation(program,name));return locations.get(name);}
  flattenUniform(name,values){this.flatUniforms??=new Map();const length=values.reduce((n,row)=>n+row.length,0);let flat=this.flatUniforms.get(name);if(!flat||flat.length!==length){flat=new Float32Array(length);this.flatUniforms.set(name,flat);}let offset=0;for(const row of values){flat.set(row,offset);offset+=row.length;}return flat;}
  // Per-name, per-size target cache: the current target of a name stays in this.targets / this.depthTargets; a target
  // of another size waits here. Two sizes per name; a third evicts the least recently used (returned for deletion).
  cachedTarget(kind,name,width,height,internal=null){const byName=(this.sizeCaches??={})[kind]??=new Map(),list=byName.get(name);if(!list)return null;
   const hit=list.find(t=>t.width===width&&t.height===height&&(internal==null||t.internal===internal));if(hit){hit.lastUse=++this.cacheTick;}return hit??null;}
  cacheTarget(kind,name,target){const byName=(this.sizeCaches??={})[kind]??=new Map();let list=byName.get(name);if(!list)byName.set(name,list=[]);target.lastUse=++this.cacheTick;if(!list.includes(target))list.push(target);
   const evicted=[];while(list.length>2){list.sort((a,b)=>a.lastUse-b.lastUse);evicted.push(list.shift());}return evicted;}
  sceneDepthTarget(name,width,height){
   const gl=this.gl;this.validateTarget('depth:'+name,width,height);this.depthTargets??=new Map();const old=this.depthTargets.get(name);if(old&&old.width===width&&old.height===height)return old;
   const cached=this.cachedTarget('depth',name,width,height);if(cached){this.depthTargets.set(name,cached);return cached;}
   const bindings=this.allocationBindings();let texture,framebuffer,result,attached=false;
   try{
    texture=gl.createTexture();framebuffer=gl.createFramebuffer();if(!texture||!framebuffer)throw Error('Native postprocess target depth:'+name+' ('+width+'x'+height+'): allocation failed');
    gl.bindTexture(gl.TEXTURE_2D,texture);gl.texImage2D(gl.TEXTURE_2D,0,gl.DEPTH32F_STENCIL8,width,height,0,gl.DEPTH_STENCIL,gl.FLOAT_32_UNSIGNED_INT_24_8_REV,null);for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.NEAREST);for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_MODE,gl.NONE);
    // Keep the depth framebuffer handle stable for a caller's saved
    // read/draw bindings. Its old texture remains valid until commit succeeds.
    gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_STENCIL_ATTACHMENT,gl.TEXTURE_2D,texture,0);attached=true;gl.drawBuffers([gl.NONE]);gl.readBuffer(gl.NONE);const status=gl.checkFramebufferStatus(gl.FRAMEBUFFER);if(status!==gl.FRAMEBUFFER_COMPLETE)throw this.unavailableTarget('depth:'+name,width,height,gl.DEPTH32F_STENCIL8,status);
    result={texture,framebuffer,width,height,internal:gl.DEPTH32F_STENCIL8,validatedWidth:width,validatedHeight:height};this.depthTargets.set(name,result);for(const evicted of this.cacheTarget('depth',name,result)){for(const [kind,handle] of [['Texture',evicted.texture],['Framebuffer',evicted.framebuffer]]){const index=this.resources.findIndex(r=>r[0]===kind&&r[1]===handle);if(index>=0)this.resources.splice(index,1);}gl.deleteTexture(evicted.texture);gl.deleteFramebuffer(evicted.framebuffer);}this.resources.push(['Framebuffer',framebuffer]);this.resources.push(['Texture',texture]);if(name==='scene')this.sceneAttachments=null;return result;
   }finally{if(!result){if(old&&attached){gl.bindFramebuffer(gl.FRAMEBUFFER,old.framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_STENCIL_ATTACHMENT,gl.TEXTURE_2D,old.texture,0);}if(!old&&framebuffer)gl.deleteFramebuffer(framebuffer);if(texture)gl.deleteTexture(texture);}this.restoreAllocation(bindings,result?old:null,result);}
  }
  beginScene(width,height){
   const gl=this.gl,ldr=this.target('sceneLdr',width,height,gl.SRGB8_ALPHA8),hdr=this.target('sceneHdr',width,height,gl.SRGB8_ALPHA8),depth=this.sceneDepthTarget('scene',width,height);
   this.sceneDepth=depth.texture;this.sceneWidth=width;this.sceneHeight=height;
   gl.bindFramebuffer(gl.FRAMEBUFFER,ldr.framebuffer);
   if(this.sceneAttachments?.ldr!==ldr||this.sceneAttachments?.hdr!==hdr||this.sceneAttachments?.width!==width||this.sceneAttachments?.height!==height){gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,gl.TEXTURE_2D,hdr.texture,0);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_STENCIL_ATTACHMENT,gl.TEXTURE_2D,depth.texture,0);gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);const status=gl.checkFramebufferStatus(gl.FRAMEBUFFER);if(status!==gl.FRAMEBUFFER_COMPLETE)throw this.unavailableTarget('scene dual-range',width,height,ldr.internal,status);this.sceneAttachments={ldr,hdr,width,height};}
   gl.viewport(0,0,width,height);gl.clearColor(0,0,0,1);gl.depthMask(true);gl.stencilMask(255);gl.clearStencil(0);gl.disable(gl.STENCIL_TEST);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT|gl.STENCIL_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);return{ldr,hdr,depth};
  }
  prepareFirstFrameTargets(width,height){
   // Allocate/validate the original native surfaces before submitting expensive
   // first-use map work. This prepares no camera or meter queue. The host owns bloom and the meter.
   const gl=this.gl;this.validateTarget('first-frame',width,height);
   const targets=[['sceneLdr',width,height,gl.SRGB8_ALPHA8],['sceneHdr',width,height,gl.SRGB8_ALPHA8],['viewerExposureProvisional',width,height,gl.RGBA8]];
   const matches=([name,w,h,internal])=>{const t=this.targets.get(name);return !!t&&t.width===w&&t.height===h&&t.internal===internal;},depth=this.depthTargets?.get('scene');
   if(this.firstFrameTargets&&targets.every(matches)&&this.targets.get('sceneLdr')===this.firstFrameTargets.ldr&&this.targets.get('sceneHdr')===this.firstFrameTargets.hdr&&depth===this.firstFrameTargets.depth&&depth.width===width&&depth.height===height&&this.sceneAttachments?.ldr===this.firstFrameTargets.ldr&&this.sceneAttachments?.hdr===this.firstFrameTargets.hdr)return this.firstFrameTargets;
   const oldTargets=new Map(this.targets),oldDepthTargets=new Map(this.depthTargets??[]);
   const state={viewport:Array.from((globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.VIEWPORT)),scissor:Array.from((globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.SCISSOR_BOX)),clearColor:Array.from((globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.COLOR_CLEAR_VALUE)),colorMask:Array.from((globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.COLOR_WRITEMASK)),clearDepth:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_CLEAR_VALUE),depthMask:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_WRITEMASK),depthFunc:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_FUNC),depthRange:Array.from((globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_RANGE)),clearStencil:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.STENCIL_CLEAR_VALUE),stencilFront:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.STENCIL_WRITEMASK),stencilBack:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.STENCIL_BACK_WRITEMASK),enabled:[gl.DEPTH_TEST,gl.STENCIL_TEST,gl.SCISSOR_TEST,gl.BLEND,gl.CULL_FACE].map(cap=>[cap,(globalThis.HaloLocalScene?.glIsEnabled??((g,c)=>g.isEnabled(c)))(gl,cap)])};
   const bindings=this.allocationBindings();
   const relocated=(handle,kind)=>{for(const [before,after]of [[oldTargets,this.targets],[oldDepthTargets,this.depthTargets]])for(const [name,old]of before)if(old[kind]===handle)return after?.get(name)?.[kind]??null;return handle;};
   try{
    const buffers=this.beginScene(width,height);
    for(const [name,w,h,internal]of targets.slice(2))this.target(name,w,h,internal);
    this.firstFrameTargets=buffers;return buffers;
   }finally{
    if(this.contextInvalidated||gl.isContextLost())this.contextInvalidated=true;
    else{
     this.restoreAllocation({...bindings,read:relocated(bindings.read,'framebuffer'),draw:relocated(bindings.draw,'framebuffer'),texture:relocated(bindings.texture,'texture')});
     gl.viewport(...state.viewport);gl.scissor(...state.scissor);gl.clearColor(...state.clearColor);gl.colorMask(...state.colorMask);gl.clearDepth(state.clearDepth);gl.depthMask(state.depthMask);gl.depthFunc(state.depthFunc);gl.depthRange(...state.depthRange);gl.clearStencil(state.clearStencil);gl.stencilMaskSeparate(gl.FRONT,state.stencilFront);gl.stencilMaskSeparate(gl.BACK,state.stencilBack);
     for(const [cap,enabled]of state.enabled)if(enabled)gl.enable(cap);else gl.disable(cap);
    }
   }
  }
  // tag_test 1408D5975..1408D5C4D / halo3.dll 18028D3E2..18028D6DD (constants 0x1B0000..4).
  // tag: scene.json motionBlur (rasg +0x88..+0xA0). frame.dt: game seconds advanced since the
  // previous rendered frame (0 while paused). damage*: player_effects motion_blur_adjustment
  // outputs (tag_test 1405B7F70; 1 when no damage response is active). crosshair: normalized
  // screen position of the user's crosshair (tag_test 1409A7600, halo3.dll 1802F5138).
  // IEEE binary16 bit pattern to the float it denotes (what readPixels(FLOAT) of an RGBA16F texel returns).
  static halfToFloat(h){const sign=(h&0x8000)?-1:1,exponent=(h>>10)&0x1f,mantissa=h&0x3ff;if(exponent===0)return sign*mantissa*Math.pow(2,-24);if(exponent===31)return mantissa?NaN:sign*Infinity;return sign*(1+mantissa/1024)*Math.pow(2,exponent-15);}
  static isGlSync(value){return typeof WebGLSync!=='undefined'&&value instanceof WebGLSync;}
  static motionBlurConstants(tag,{dt,damageCap,damageEffect,damageFalloff,crosshair}){
   const finite=(v,name)=>{if(!Number.isFinite(v))throw Error('Missing native motion blur '+name);return f32(v);};
   if(tag?.schema!=='halo3-motion-blur-parameters/v1')throw Error('Native rasg motion blur parameters required');
   const taps=Math.min(20,Math.max(2,Math.trunc(finite(tag.taps,'tap count')))),expected=finite(tag.expectedTimePerTick,'expected dt'),elapsed=finite(dt,'frame dt');
   const ratio=elapsed>f32(.0001)?f32(expected/elapsed):1,cap=finite(damageCap,'damage cap multiplier'),effect=finite(damageEffect,'damage effect multiplier');
   return {numTaps:taps,misc:[taps,ratio,expected,f32(finite(tag.centerFalloff,'center falloff')*finite(damageFalloff,'damage falloff multiplier'))],
    blurMaxAndScale:[f32(finite(tag.maxBlur?.[0],'max X')*cap),f32(finite(tag.maxBlur?.[1],'max Y')*cap),f32(f32(finite(tag.blurScale?.[0],'scale X')*effect)*ratio),f32(f32(-finite(tag.blurScale?.[1],'scale Y')*effect)*ratio)],
    crosshairCenter:[f32(f32(2*finite(crosshair?.[0],'crosshair X'))-1),f32(1-f32(2*finite(crosshair?.[1],'crosshair Y'))),0,0]};
  }
  // use_motion_blur camera terms: tag_test 1408D8F94..1408D9050, halo3.dll 180284023..1802840E2.
  // Off when 0.5 > dot(previous forward, forward), 0.5 > dot(previous up, up), or the eye moved
  // more than 5 world units since the previous rendered frame.
  static motionBlurCameraGate(previous,current){
   if(!previous)return {active:false,reason:'no previous rendered camera'};
   const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],forward=dot(previous.forward,current.forward),up=dot(previous.up,current.up),moved=Math.hypot(previous.eye[0]-current.eye[0],previous.eye[1]-current.eye[1],previous.eye[2]-current.eye[2]);
   if(.5>forward||.5>up)return {active:false,reason:'camera rotation gate',forward,up,moved};
   if(moved>5)return {active:false,reason:'camera translation gate',forward,up,moved};
   return {active:true,forward,up,moved};
  }
  static invert4(m){
   const a=Array.from(m),r=new Float32Array(16);
   const b00=a[0]*a[5]-a[1]*a[4],b01=a[0]*a[6]-a[2]*a[4],b02=a[0]*a[7]-a[3]*a[4],b03=a[1]*a[6]-a[2]*a[5],b04=a[1]*a[7]-a[3]*a[5],b05=a[2]*a[7]-a[3]*a[6];
   const b06=a[8]*a[13]-a[9]*a[12],b07=a[8]*a[14]-a[10]*a[12],b08=a[8]*a[15]-a[11]*a[12],b09=a[9]*a[14]-a[10]*a[13],b10=a[9]*a[15]-a[11]*a[13],b11=a[10]*a[15]-a[11]*a[14];
   const det=b00*b11-b01*b10+b02*b09+b03*b08-b04*b07+b05*b06;if(!Number.isFinite(det)||det===0)return null;const d=1/det;
   r[0]=(a[5]*b11-a[6]*b10+a[7]*b09)*d;r[1]=(a[2]*b10-a[1]*b11-a[3]*b09)*d;r[2]=(a[13]*b05-a[14]*b04+a[15]*b03)*d;r[3]=(a[10]*b04-a[9]*b05-a[11]*b03)*d;
   r[4]=(a[6]*b08-a[4]*b11-a[7]*b07)*d;r[5]=(a[0]*b11-a[2]*b08+a[3]*b07)*d;r[6]=(a[14]*b02-a[12]*b05-a[15]*b01)*d;r[7]=(a[8]*b05-a[10]*b02+a[11]*b01)*d;
   r[8]=(a[4]*b10-a[5]*b08+a[7]*b06)*d;r[9]=(a[1]*b08-a[0]*b10-a[3]*b06)*d;r[10]=(a[12]*b04-a[13]*b02+a[15]*b00)*d;r[11]=(a[9]*b02-a[8]*b04-a[11]*b00)*d;
   r[12]=(a[5]*b07-a[4]*b09-a[6]*b06)*d;r[13]=(a[0]*b09-a[1]*b07+a[2]*b06)*d;r[14]=(a[13]*b01-a[12]*b03-a[14]*b00)*d;r[15]=(a[8]*b03-a[9]*b01+a[10]*b00)*d;
   return r;
  }
  // Native-only mode (local-scene.js requestHostMeter): the host renderer makes the measurement; the slot waits for
  // this.hostMeter(sequence) (preview.js relays the host's frame replies) and issues no GL call at all.
  enqueueHostExposureReadback(resourceId,sequence){
   if(!Number.isInteger(resourceId)||resourceId<31||resourceId>46||!Number.isInteger(sequence))throw Error('Native meter resource31..46 and a host sequence required');
   const gl=this.gl;this.meterReadbacks??=new Map();let slot=this.meterReadbacks.get(resourceId);
   if(!slot){slot={buffer:null,queries:null};this.meterReadbacks.set(resourceId,slot);}
   if(slot.sync&&Postprocess.isGlSync(slot.sync))gl.deleteSync(slot.sync);
   slot.sync={host:sequence};slot.completedSync=null;slot.value=undefined;slot.generation=(slot.generation||0)+1;slot.auditPending=false;
   return resourceId;
  }
  hostExposureValue(slot){
   const sequence=slot.sync?.host;if(sequence===undefined)return undefined;
   const value=typeof this.hostMeter==='function'?this.hostMeter(sequence):undefined;if(value===undefined||!Number.isFinite(value))return undefined;
   slot.value=value;slot.completedSync=slot.sync;slot.sync=null;return value;
  }
  exposureReadbackToken(resourceId){
   const slot=this.meterReadbacks?.get(resourceId);if(!slot?.sync)throw Error('Active native meter readback required');
   return {resourceId,slot,generation:slot.generation,buffer:slot.buffer,sync:slot.sync};
  }
  matchesExposureReadback(token){const slot=this.meterReadbacks?.get(token?.resourceId);return !!slot&&slot===token.slot&&slot.generation===token.generation&&slot.buffer===token.buffer&&(slot.value===undefined?slot.sync:slot.completedSync)===token.sync;}
  cancelExposureReadback(token){
   if(!this.matchesExposureReadback(token))return false;const slot=token.slot;
   if(slot.sync&&Postprocess.isGlSync(slot.sync)&&!this.disposed&&!this.contextInvalidated&&!this.gl.isContextLost())this.gl.deleteSync(slot.sync);
   slot.sync=null;slot.completedSync=null;slot.value=undefined;slot.generation++;return true;
  }
  async waitExposureReadback(token,{signal,onProgress}={}){
   let polls=0;const startedAt=performance.now();
   const check=()=>{if(signal?.aborted||this.disposed||this.contextInvalidated||this.gl.isContextLost())throw Error('Native meter readback cancelled or context invalidated');if(!this.matchesExposureReadback(token))throw Error('Native meter readback source superseded');};
   for(;;){await new Promise(resolve=>setTimeout(resolve,5));check();const before=performance.now(),result=this.pollExposureReadback(token.resourceId,{wait:false,token});onProgress?.({polls:++polls,elapsedMs:performance.now()-startedAt,pollMs:performance.now()-before});if(result.ready){check();return result;}}
  }
  pollExposureReadback(resourceId,{wait=false,token,collect=true}={}){
   if(token&&(token.resourceId!==resourceId||!this.matchesExposureReadback(token)))throw Error('Native meter readback source superseded');
   const slot=this.meterReadbacks?.get(resourceId);if(!slot)return {resourceId,ready:false};
   if(slot.value!==undefined)return {resourceId,ready:true,value:slot.value};
   if(slot.sync?.host!==undefined){const value=this.hostExposureValue(slot);return value===undefined?{resourceId,ready:false}:{resourceId,ready:true,value};}
   // Presentation may only consume a result collected before this frame's GL
   // submissions. Even a signalled fence can leave getBufferSubData waiting
   // behind newer browser/driver work; a cache-only check must issue no GL calls.
   if(!collect)return {resourceId,ready:false};
   if(!slot.sync)return {resourceId,ready:false};
   const gl=this.gl;
   if(slot.sync.queries!==undefined){
    // Results are read only once every bit's query reports available (a QUERY_RESULT read of an unavailable query
    // would wait for the GPU process); wait:true (the native blocking map) reads them regardless.
    const queries=slot.queries;
    if(!wait)for(let k=0;k<16;k++)if(!gl.getQueryParameter(queries[k],gl.QUERY_RESULT_AVAILABLE))return {resourceId,ready:false};
    let bits=0;for(let k=0;k<16;k++)if(gl.getQueryParameter(queries[k],gl.QUERY_RESULT))bits|=1<<k;
    const value=Postprocess.halfToFloat(bits);if(!Number.isFinite(value))throw Error('Nonfinite native exposure measurement');
    if(slot.auditPending&&slot.buffer){const pack=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.PIXEL_PACK_BUFFER_BINDING),values=slot.values??=new Float32Array(4);
     try{gl.bindBuffer(gl.PIXEL_PACK_BUFFER,slot.buffer);gl.getBufferSubData(gl.PIXEL_PACK_BUFFER,0,values);}finally{gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pack);}
     const audit=this.meterAudit??(this.meterAudit={checked:0,mismatches:0,last:null});audit.checked++;if(values[0]!==value){audit.mismatches++;audit.last={queries:value,pbo:values[0],bits};}slot.auditPending=false;}
    slot.value=value;slot.completedSync=slot.sync;slot.sync=null;return {resourceId,ready:true,value};
   }
   // Native 2a0d00 maps READ with flags0, not DO_NOT_WAIT. The native
   // consumer must synchronize its old PBO rather than replace a busy result
   // with zero. Diagnostic polling remains available without blocking.
   if(!wait){const status=gl.clientWaitSync(slot.sync,0,0);
    if(status===gl.TIMEOUT_EXPIRED)return {resourceId,ready:false};
    if(status===gl.WAIT_FAILED)throw Error('Native meter readback fence failed');}
   const pack=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.PIXEL_PACK_BUFFER_BINDING),values=slot.values??=new Float32Array(4);
   try{gl.bindBuffer(gl.PIXEL_PACK_BUFFER,slot.buffer);gl.getBufferSubData(gl.PIXEL_PACK_BUFFER,0,values);}
   finally{gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pack);}
   if(!Number.isFinite(values[0]))throw Error('Nonfinite native exposure measurement');
   slot.value=values[0];slot.completedSync=slot.sync;gl.deleteSync(slot.sync);slot.sync=null;return {resourceId,ready:true,value:slot.value};
  }
  uploadGrading(texture,rgba,allocate){
   // A deleted 3D texture can remain in Chromium's cached unit state (L-5);
   // GL already unbound it, so restoring it must bind null.
   const gl=this.gl,active=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.ACTIVE_TEXTURE),bound=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.TEXTURE_BINDING_3D),binding=bound&&!gl.isTexture(bound)?null:bound,read=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.READ_FRAMEBUFFER_BINDING),unpack=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.PIXEL_UNPACK_BUFFER_BINDING);
   const unpackDefaults=[[gl.UNPACK_ALIGNMENT,4],[gl.UNPACK_ROW_LENGTH,0],[gl.UNPACK_IMAGE_HEIGHT,0],[gl.UNPACK_SKIP_PIXELS,0],[gl.UNPACK_SKIP_ROWS,0],[gl.UNPACK_SKIP_IMAGES,0],[gl.UNPACK_FLIP_Y_WEBGL,false],[gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false]];
   const unpackPrevious=unpackDefaults.map(([key])=>(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,key));let framebuffer;
   const priorError=gl.getError();if(priorError!==gl.NO_ERROR)throw Error('Native grading volume upload blocked by existing GL error 0x'+priorError.toString(16));
   let unpackError=gl.NO_ERROR,uploadError=gl.NO_ERROR;
   try{
    // 3D typed-array uploads reject a bound unpack PBO or sticky image flip
    // and premultiply state left behind by 2D material uploads.
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,null);
    for(const[key,value]of unpackDefaults)gl.pixelStorei(key,value);
    unpackError=gl.getError();
    gl.bindTexture(gl.TEXTURE_3D,texture);
    if(allocate){gl.texImage3D(gl.TEXTURE_3D,0,gl.RGBA8,16,16,16,0,gl.RGBA,gl.UNSIGNED_BYTE,rgba);for(const k of[gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_3D,k,gl.LINEAR);for(const k of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T,gl.TEXTURE_WRAP_R])gl.texParameteri(gl.TEXTURE_3D,k,gl.CLAMP_TO_EDGE);}
    else gl.texSubImage3D(gl.TEXTURE_3D,0,0,0,0,16,16,16,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    uploadError=gl.getError();
    framebuffer=gl.createFramebuffer();if(!framebuffer)throw Error('Native grading framebuffer allocation failed');
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,framebuffer);gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,texture,0,8);
    const status=gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER),error=gl.getError();
    if(status!==gl.FRAMEBUFFER_COMPLETE||unpackError||uploadError||error)throw Error('Native grading volume upload failed: framebuffer 0x'+status.toString(16)+', unpack 0x'+unpackError.toString(16)+', upload 0x'+uploadError.toString(16)+', attach 0x'+error.toString(16));
   }finally{
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read);if(framebuffer)gl.deleteFramebuffer(framebuffer);
    gl.bindTexture(gl.TEXTURE_3D,binding);
    for(let i=0;i<unpackDefaults.length;i++)gl.pixelStorei(unpackDefaults[i][0],unpackPrevious[i]);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,unpack);gl.activeTexture(active);
   }
  }
  grading(name,rgba){const gl=this.gl;if(!(rgba instanceof Uint8Array)||rgba.length!==16*16*16*4)throw Error('Expected RGBA8 native grading volume');const texture=gl.createTexture();if(!texture)throw Error('Native grading texture allocation failed');try{this.uploadGrading(texture,rgba,true);}catch(error){gl.deleteTexture(texture);throw error;}this.resources.push(['Texture',texture]);return texture;}
  gradingFromPayload(slot,payload,enabled){
   if(!Number.isInteger(slot)||slot<0||slot>1)throw Error('Native grading slot0 or1 required');
   const api=globalThis.Halo3FinalComposite;if(!api?.gradingVolume)throw Error('Native grading evaluator unavailable');
   this.gradingSlots??=[null,null];const key=JSON.stringify([payload,enabled]),old=this.gradingSlots[slot];if(old?.key===key)return old.texture;
   const rgba=api.gradingVolume(payload,enabled);let texture=old?.texture;
   if(texture)this.uploadGrading(texture,rgba,false);else texture=this.grading('native-slot-'+slot,rgba);
   this.gradingSlots[slot]={key,texture,rgba};return texture;
  }
  // A restored context rejects obsolete handles; loss already released their
  // GPU storage. Release references without submitting stale delete calls.
  dispose(){this.disposed=true;this.contextCanvas?.removeEventListener('webglcontextlost',this.invalidateContext);this.contextCanvas?.removeEventListener('webglcontextrestored',this.invalidateContext);if(!this.contextInvalidated&&!this.gl.isContextLost()){for(const slot of this.meterReadbacks?.values()??[])if(slot.sync&&Postprocess.isGlSync(slot.sync))this.gl.deleteSync(slot.sync);for(const t of this.targets.values()){this.gl.deleteTexture(t.texture);this.gl.deleteFramebuffer(t.framebuffer);}for(const[type,value]of this.resources)this.gl['delete'+type](value);}this.meterReadbacks?.clear();this.targets.clear();this.depthTargets?.clear();this.sceneAttachments=null;this.sceneDepth=null;this.firstFrameTargets=null;this.resources=[];this.programUniforms?.clear();this.flatUniforms?.clear();}
 }
 root.Halo3Postprocess=Postprocess;
})(typeof globalThis!=='undefined'?globalThis:this);
