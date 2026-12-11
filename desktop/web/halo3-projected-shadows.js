(function(root){'use strict';
const common=typeof module!=='undefined'&&module.exports,Caster=common?require('./halo3-shadow-caster-pass.js'):root.Halo3ShadowCasterPass,Volume=common?require('./halo3-shadow-volume-pass.js'):root.Halo3ShadowVolumePass,Receiver=common?require('./halo3-shadow-receiver-pass.js'):root.Halo3ShadowReceiverPass;
const selection=common?require('./halo3-shadow-casters.js'):root.Halo3ShadowCasters;
class Halo3ProjectedShadows{
 // depthFunction: the scene depth encoding's nearer-or-equal test (native
 // reversed D32F = GEQUAL; a standard GL encoding = LEQUAL), see volume pass.
 constructor(gl,{textureYDown,depthFunction='GEQUAL'}){this.gl=gl;this.casters=new Caster(gl);this.volumes=new Volume(gl,{textureYDown,depthFunction});this.receivers=new Receiver(gl,{textureYDown,depthFunction});this.target=null;}
 casterTarget(){
  if(this.target)return this.target;const gl=this.gl,draw=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DRAW_FRAMEBUFFER_BINDING),read=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.READ_FRAMEBUFFER_BINDING),bound=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.TEXTURE_BINDING_2D),texture=gl.createTexture(),framebuffer=gl.createFramebuffer();
  try{gl.bindTexture(gl.TEXTURE_2D,texture);gl.texStorage2D(gl.TEXTURE_2D,1,gl.DEPTH24_STENCIL8,512,512);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_MODE,gl.NONE);gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_STENCIL_ATTACHMENT,gl.TEXTURE_2D,texture,0);gl.drawBuffers([gl.NONE]);gl.readBuffer(gl.NONE);if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Native caster D24S8 target unavailable');this.target={texture,framebuffer,width:512,height:512};return this.target;}
  catch(error){gl.deleteTexture(texture);gl.deleteFramebuffer(framebuffer);throw error;}
  finally{gl.bindTexture(gl.TEXTURE_2D,bound);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,draw);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read);}
 }
 // structureDepth: optional depth copy taken before objects/actors; receiver
 // pixels written after it are excluded (no albedo-entry normals there).
 // resetState (optional): a caller whose GL state at entry is its renderer's
 // reset state (e.g. right after Three's WebGLRenderer.resetState) passes that
 // reset. The passes then skip their per-pass synchronous state queries (~140
 // per job); afterwards resetState() runs and the few states it does not cover
 // (texture/sampler units 0-3, active unit, VAO, depth range, dither) are
 // restored from one snapshot per frame.
 draw({post,buffers,geometry,jobs,visibility,buildJob,structureDepth=null,objectCoverage=false,resetState=null,savedDepthRange}){
   // savedDepthRange: optional current DEPTH_RANGE from a caller that tracks it
   // (avoids one synchronous query per frame); otherwise it is queried below.
  let selected,unsupported=[];
  if(visibility){
   if(jobs!==undefined||typeof buildJob!=='function')throw Error('Native visibility requires an explicit job producer');
   if(visibility.snapshot!==undefined&&visibility.entries!==undefined)throw Error('Provide one native visible-list source');
   const entries=visibility.snapshot===undefined?visibility.entries:selection.decodeVisibleList(visibility.snapshot,{special:!!(visibility.state?.flags&8),resolveSpecialAlpha:visibility.resolveSpecialAlpha});
   selected=selection.selectVisible(entries,visibility.state,visibility.lookup,visibility.project);
   // halo3.dll 2a05f4 sends a caster to 29f4e4 instead of 29e848 when its
   // object definition has lightmap shadow mode (+0x18) == 3 and a model tag
   // (+0x40) != NONE; that entry still counts toward the budget (esi++).
   // 29f4e4 is not decoded, so its caster is reported, never drawn through
   // the 29e848 job and never allowed to discard the other casters' frame.
   // Multiplayer biped/vehicle/weapon definitions checked in H3EK use mode 0.
   jobs=selected.selected.flatMap(caster=>{
    if(caster.alternate){unsupported.push({objectId:caster.objectId,route:'29f4e4',modelReference:caster.modelReference});return [];}
    const job=buildJob(caster);
    if(job?.receiver?.alpha!==caster.alpha)throw Error('Shadow receiver intensity differs from native visible entry');
    return [job];
   });
  }
  if(!Array.isArray(jobs)||!buffers?.ldr?.framebuffer||!geometry?.normal?.texture||geometry.normal.width!==buffers.ldr.width||geometry.normal.height!==buffers.ldr.height||typeof post?.snapshotSceneDepth!=='function')throw Error('Native shadow jobs, normal geometry and scene depth required');
  // Resolve every live actor before mutating render targets. Missing native
  // coverage must not leave a partly rendered frame or substitute a guessed pose.
  const resolved=jobs.map(job=>{
   if(!job?.caster||!job?.volume||!job?.receiver)throw Error('Complete native caster/volume/receiver job required');
   if(!job.actors)return job;
   if(!Array.isArray(job.actors)||!Array.isArray(job.caster.draws))throw Error('Explicit native actor sources required');
   const draws=[...job.caster.draws];
   for(const actor of job.actors){
    if(actor.inputs?.casters!==this.casters)throw Error('Native actor resources belong to a different caster pass');
    const packet=actor.inputs.sample(actor.track,actor.seconds,actor.frame);
    if(!packet)throw Error('Native actor pose outside captured coverage');
    draws.push(...packet.draws);
   }
   return{...job,caster:{...job.caster,draws}};
  });
  if(jobs.length===0)return selected?{jobs:0,draws:0,nextThreshold:selected.threshold,unsupported}:{jobs:0,draws:0};
  const gl=this.gl,texture=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.TEXTURE_BINDING_2D);let depth;
  try{depth=post.snapshotSceneDepth();}finally{gl.bindTexture(gl.TEXTURE_2D,texture);}
  const target=this.casterTarget();let draws=0;
  if(resetState!==null&&typeof resetState!=='function')throw Error('Renderer state reset callback required');
  const restore=!resetState,saved=restore?null:{active:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.ACTIVE_TEXTURE),vao:(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.VERTEX_ARRAY_BINDING),depthRange:savedDepthRange??(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_RANGE),dither:(globalThis.HaloLocalScene?.glIsEnabled??((g,c)=>g.isEnabled(c)))(gl,gl.DITHER),units:[]};
  if(saved)for(let i=0;i<4;i++){gl.activeTexture(gl.TEXTURE0+i);saved.units.push([(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.TEXTURE_BINDING_2D),(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.SAMPLER_BINDING)]);}
  try{
   // The native 512x512 resource is reused only after the previous receiver
   // consumes it. Keeping merely a list of six texture references is incorrect.
   for(const job of resolved){
    this.casters.draw({...job.caster,target,restore});draws+=job.caster.draws.length;
    this.volumes.draw({...job.volume,target:buffers.ldr,restore});
    this.receivers.draw({...job.receiver,...job.volume,target:buffers.ldr,shadowMap:target.texture,sceneDepth:depth.texture,sceneNormal:geometry.normal.texture,structureDepth,objectCoverage,restore});
   }
  }finally{
   if(saved){
    resetState();
    saved.units.forEach(([texture,sampler],i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,texture);gl.bindSampler(i,sampler);});
    gl.activeTexture(saved.active);gl.bindVertexArray(saved.vao);gl.depthRange(...saved.depthRange);if(saved.dither)gl.enable(gl.DITHER);else gl.disable(gl.DITHER);
   }
  }
  return selected?{jobs:jobs.length,draws,nextThreshold:selected.threshold,unsupported}:{jobs:jobs.length,draws};
 }
 dispose(){this.casters.dispose();this.volumes.dispose();this.receivers.dispose();if(this.target){this.gl.deleteTexture(this.target.texture);this.gl.deleteFramebuffer(this.target.framebuffer);this.target=null;}}
}
if(common)module.exports=Halo3ProjectedShadows;root.Halo3ProjectedShadows=Halo3ProjectedShadows;
})(typeof window!=='undefined'?window:globalThis);
