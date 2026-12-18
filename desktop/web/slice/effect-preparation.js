import {prepareEffectResources} from './particle-batches.js';
import {effectResourceRevision} from './particle-resource-identity.js';
import {prepareEffectTextureBatch} from './effect-texture-preparation.js';
// A texture three has nothing to upload for: the host loads its file, and the image here is a size without pixels
// ({src,width,height,data:null}; preview.js texture(), native-material-resources.js hostOwned). initTexture on one fails in
// texSubImage2D. Particle views used to miss the mark (fixed 12-14, native-particle-material.js particleTextureView); the
// image is checked too, so a texture that shares a host-held image some other way is still skipped.
export function textureWithoutPixels(texture){
 if(texture.userData?.hostTexture===true||texture.isExternalTexture===true)return true;
 return !texture.isDataTexture&&!texture.isCompressedTexture&&!texture.isCubeTexture&&texture.image?.data===null;
}
import {PreparationScheduler} from './preparation-scheduler.js';

// Source holders own shader references between transient events. Prepare their
// exact draw route once per map/equipment/context generation, before publishing
// playback. This never samples or advances the replay or its lighting history.
export class EffectPreparation {
 constructor(renderer,refresh,{prepareSources}={}){
  this.renderer=renderer;this.refresh=refresh;this.prepareSources=prepareSources;this.epoch=0;this.state=null;this.uploadedTextures=new WeakMap();
  this.invalidate=()=>{this.epoch++;this.state=null;this.uploadedTextures=new WeakMap();};
  renderer.domElement.addEventListener('webglcontextlost',this.invalidate);
  renderer.domElement.addEventListener('webglcontextrestored',this.invalidate);
 }
 ensure(localWorld,equipment,scene,camera){
  if(this.disposed)return false;
  const local=localWorld?.scene,playback=localWorld?.authoredPlayback;
  if(!local||!playback)return true;
  // sync() starts a new source generation synchronously; capture its identity
  // afterward. Holder creation itself may finish after texture loading below.
  equipment?.sync(local);
  const world=playback.world,context=this.renderer.getContext();
  if(context.isContextLost())return false;
  const generation=equipment?.generation,epoch=this.epoch,previous=this.state,resourceRevision=effectResourceRevision();
  if(previous?.local===local&&previous.playback===playback&&previous.world===world&&previous.context===context&&previous.scene===scene&&previous.camera===camera&&previous.generation===generation&&previous.epoch===epoch&&(previous.phase==='equipment'||previous.resourceRevision===resourceRevision)){
   if(previous.error)throw Error(previous.error);
   return previous.status==='ready';
  }
  // Why this request replaces the last one (snapshot().restart): the members that differ.
  this.restart=previous?{at:Math.round(performance.now()),was:previous.status,changed:['local','playback','world','context','scene','camera','generation','epoch','resourceRevision'].filter(k=>previous[k]!==({local,playback,world,context,scene,camera,generation,epoch,resourceRevision})[k]),revision:[previous.resourceRevision,resourceRevision],generation:[previous.generation,generation]}:null;this.restarts=(this.restarts||0)+1;
  const state=this.state={local,playback,world,context,scene,camera,generation,epoch,resourceRevision,status:'preparing',phase:'equipment',startedAt:performance.now()};
  const current=()=>!this.disposed&&this.state===state&&this.epoch===epoch&&localWorld.scene===local&&localWorld.authoredPlayback===playback&&playback.world===world&&equipment?.generation===generation&&this.renderer.getContext()===context&&!context.isContextLost()&&(state.phase==='equipment'||state.resourceRevision===effectResourceRevision());
  const check=()=>{if(!current())throw Error('Effect preparation superseded');};
  state.promise=(async()=>{
   await equipment?.prepareResources(local);check();
   state.sources=await this.prepareSources?.(check);check();
   // Source holders are now complete. From here, replacing any authored effect
   // source invalidates this request, including same-map projectile reloads.
   state.resourceRevision=effectResourceRevision();state.phase='bindings';
   const holders=prepareEffectResources(this.renderer,scene);
   state.holders=holders.length;state.resourceKey=holders.resourceKey;
   const collection={traverse:visit=>{for(const object of holders)visit(object);}};
   // Object probes are optional in playback. Effect shaders and textures still
   // need preparation when the expensive object-lighting bridge is disabled.
   await playback.objects?.prepare(this.renderer,collection);check();
   const textures=new Set(),materials=new Set();
   for(const object of holders)for(const material of [].concat(object.material||[])){
    if(materials.has(material))continue;materials.add(material);
    for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
    for(const uniforms of [material.uniforms,material.userData?.nativeUniforms,material.userData?.nativeContrailUniforms])for(const uniform of Object.values(uniforms||{}))if(uniform.value?.isTexture)textures.add(uniform.value);
   }
   // Replacing one source holder must not upload all retained effects again.
   // A texture is reusable only while its exact GPU handle and CPU revisions
   // survive. Three removes its properties on disposal; context events clear
   // this cache. Shader/material readiness remains independently validated below.
   const uploads=[...textures].filter(texture=>{
    const cached=this.uploadedTextures.get(texture),handle=this.renderer.properties?.get(texture)?.__webglTexture;
    return !handle||cached?.handle!==handle||cached.version!==texture.version||cached.sourceVersion!==texture.source?.version;
   });
   const slices=new PreparationScheduler({budgetMs:4,check});
   for(let start=0;start<uploads.length;start+=32){
    const batch=uploads.slice(start,start+32).filter(texture=>!textureWithoutPixels(texture));prepareEffectTextureBatch(this.renderer,batch,check);
    for(const texture of batch){const handle=this.renderer.properties?.get(texture)?.__webglTexture;if(handle)this.uploadedTextures.set(texture,{handle,version:texture.version,sourceVersion:texture.source?.version});}
    const pause=slices.checkpoint('effect-textures');if(pause)await pause;
   }
   state.uploadedTextures=uploads.length;state.reusedTextures=textures.size-uploads.length;state.textureUpload=slices.snapshot('effect-textures');
   check();state.textures=textures.size;
   state.phase='world';await world.prepare(scene,camera,{allMaterials:true,selectedObjects:holders,onProgress:progress=>{state.progress=progress;}});check();
   state.status='ready';state.phase='complete';state.elapsedMs=performance.now()-state.startedAt;
  })().catch(error=>{if(error.code==='EFFECT_PREPARATION_SUPERSEDED'){state.status='cancelled';if(this.state===state)this.state=null;}else if(current()){state.status='error';state.error=error.message;}else state.status='cancelled';}).finally(()=>{if(!this.disposed)this.refresh?.();});
  return false;
 }
 snapshot(){const s=this.state;return s?{status:s.status,sources:s.sources,holders:s.holders,textures:s.textures,uploadedTextures:s.uploadedTextures,reusedTextures:s.reusedTextures,textureUpload:s.textureUpload,elapsedMs:s.elapsedMs,error:s.error,epoch:s.epoch,progress:s.progress,restart:this.restart??null,restarts:this.restarts??0}:null;}
 dispose(){this.disposed=true;this.invalidate();this.renderer.domElement.removeEventListener('webglcontextlost',this.invalidate);this.renderer.domElement.removeEventListener('webglcontextrestored',this.invalidate);}
}
