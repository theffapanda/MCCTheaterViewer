import * as T from './three.module.js';
import './native-particle-functions.js';
import { nativeParticleMaterial,nativeMeshParticle } from './native-particle-material.js';
import {particleResourceLayer,markEffectResourcesChanged} from './particle-resource-identity.js';
import { particleDisplacement,cachedTagScalar } from './particle-displacement.js';
import {surfaceParticleEvents,nativeSurfaceBasis} from './native-surface-effects.js';
import {NativeParticleSeed,nativeParticleWords,nativeParticleDraws,nativeEmitterSpawn,nativeSpawnSpeed,nativeDetonationDirection,standInSystemSeed} from './native-particle-spawn.js';
const Native=globalThis.HaloNativeFunctions;
// Particle-model layers (IsParticleModel, style VelocityHorizontalParticleModels) draw an authored
// mesh: the concrete/dirt/snow debris chunks a blast throws off a surface. This export carries only
// that mesh's opaque UV texture, so a billboard of one is a textured square on every map. Never
// draw them as sprites; update() reports how many it skipped.
const particleModel=layer=>!!(layer.appearanceFlags?.includes('IsParticleModel')||/ParticleModels$/.test(layer.style||''));
// Authored frame rects run top-down (D3D v). These textures load with three's default flipY, so
// v runs up from the image bottom: sample [u,1-v-h,w,h]. Full frames are unchanged; irregular
// atlases (concrete fragments, wood chips) otherwise read a rect cutting through neighbouring
// sprites and draw them with straight, square edges.
const flippedFrames=new WeakMap();
function textureFrames(frames,texture){if(texture?.flipY===false)return frames;let rows=flippedFrames.get(frames);if(!rows){rows=frames.map(f=>f?.length===4?[f[0],1-f[1]-f[3],f[2],f[3]]:f);flippedFrames.set(frames,rows);}return rows;}

// Rebuild transient source-tag particles from queue time, never wall-clock time.
export class GrenadeEffects {
 constructor(scene,camera=null){this.group=new T.Group();this.group.userData.nativeParticleGroup=true;scene.add(this.group);this.camera=camera;this.instances=new Map();this.materialPools=new Map();this.idleMaterials=0;this.verticalGeometry=new T.PlaneGeometry(1,1);this.parallelGeometries=new Map();this.parallelScratch=null;this.verticalBasis=new T.Matrix4();this.verticalUp=new T.Vector3(0,0,1);this.verticalForward=new T.Vector3();this.verticalRight=new T.Vector3();}
 // Sprite corner (g_sprite.m_corner = sprite bounds) anchors the quad as sprite.center does.
 parallelGeometry(layer){
  const bounds=layer.spriteBounds?.[0]||[-1,-1,2,2],key=bounds.join(',');let geometry=this.parallelGeometries.get(key);
  if(!geometry){geometry=new T.PlaneGeometry(1,1).translate(.5+bounds[0]/bounds[2],.5+bounds[1]/bounds[3],0);this.parallelGeometries.set(key,geometry);}
  return geometry;
 }
 primitive(layer,material){
  if(layer.style==='Vertical')return new T.Mesh(this.verticalGeometry,material);
  if(nativeMeshParticle(layer))return new T.Mesh(this.parallelGeometry(layer),material);
  return new T.Sprite(material);
 }
 // particle_render billboard type 2 (prt3 "parallel to direction"): x = normalize(velocity),
 // y = normalize(cross(x, position - camera)), z = x*y faces the camera; the particle's 2D
 // rotation turns the quad inside that plane (plane_basis = vertex_orientation*billboard_basis).
 orientParallel(mesh,velocity,camera){
  if(!camera||!velocity)return false;
  const s=this.parallelScratch??={x:new T.Vector3(),y:new T.Vector3(),z:new T.Vector3(),eye:new T.Vector3(),basis:new T.Matrix4(),turn:new T.Matrix4()};
  s.x.fromArray(velocity);if(!(s.x.lengthSq()>0))return false;s.x.normalize();
  s.eye.copy(mesh.position).applyMatrix4(this.group.matrixWorld).sub(s.y.setFromMatrixPosition(camera.matrixWorld));
  s.y.crossVectors(s.x,s.eye);if(!(s.y.lengthSq()>0))return false;s.y.normalize();
  s.z.crossVectors(s.x,s.y);
  mesh.quaternion.setFromRotationMatrix(s.basis.makeBasis(s.x,s.y,s.z).multiply(s.turn.makeRotationZ(mesh.material.rotation||0)));
  return true;
 }
 orientVertical(mesh){
  if(!this.camera)return;
  this.verticalForward.copy(this.camera.position).sub(mesh.position).setZ(0);
  if(this.verticalForward.lengthSq()<1e-8)return;
  this.verticalForward.normalize();this.verticalRight.crossVectors(this.verticalUp,this.verticalForward).normalize();
  this.verticalBasis.makeBasis(this.verticalRight,this.verticalUp,this.verticalForward);
  mesh.quaternion.setFromRotationMatrix(this.verticalBasis);
 }
 setAssets(data,textures){
  if(this.data===data&&this.textures===textures)return;
  if(this.data)this.clear();
  if(this.data?.sourceMapHash!==data?.sourceMapHash){this.environmentProfile=null;this.surfaceSourceEvents=null;}
  this.data=data;this.textures=textures;
  // Keep the map's authored shader variants alive for compileAsync, even before
  // their first recorded event. This hidden group never emits a particle.
  this.warmup=new T.Group();this.warmup.visible=false;this.group.add(this.warmup);
  // Independent holders keep exact source shader programs alive when transient
  // particles are batched or overflow materials are retired. One per layer.
  this.shaderHolders=new T.Group();this.shaderHolders.visible=false;this.shaderHolders.userData.nativeEffectPreparation=true;this.group.add(this.shaderHolders);markEffectResourcesChanged();
  const layers=[...Object.values(data.effects||{}).flatMap(variants=>Object.values(variants).flatMap(d=>d.layers||[])),...Object.values(data.flights||{}).flatMap(d=>d.layers||[]),...Object.values(data.surfaces?.definitions||{}).flatMap(d=>d.layers||[]),...Object.values(data.definitions||{}).flatMap(d=>d.layers||[]),...(data.definition?.layers||[])];
  for(const layer of new Set(layers)){
   if(particleModel(layer))continue;
   this.shaderHolders.add(this.primitive(layer,nativeParticleMaterial(layer,textures)));
   // Reserve two overlapping authored emission windows. These are hidden
   // resource holders, not extra emitted particles; overflow still allocates.
   const life=Math.max(layer.life||0,...(layer.lifeBounds||[])),peak=(layer.count||0)+Math.ceil((layer.rate||0)*Math.min(layer.duration||0,life));
   const capacity=Math.max(1,Math.min(1024,2*peak)),idle=[];this.materialPools.set(layer,idle);
   for(let i=0;i<capacity;i++){const material=nativeParticleMaterial(layer,textures);material.userData.preparedParticle=true;idle.push(material);this.idleMaterials++;this.warmup.add(this.primitive(layer,material));}
  }
 }
 acquireMaterial(layer){const idle=this.materialPools.get(particleResourceLayer(layer));if(!idle?.length)return nativeParticleMaterial(layer,this.textures);this.idleMaterials--;const material=idle.pop(),u=material.userData.nativeUniforms;if(!material.userData.preparedParticle)this.idleOverflow--;material.userData.nativeParticleSource.layer=layer;material.color.setRGB(1,1,1);material.opacity=1;material.rotation=0;material.map.offset.set(0,0);material.map.repeat.set(1,1);u.nativeFrame.value.set(0,0,1,1);u.nativeFrameNext.value.set(0,0,1,1);u.nativeFrameBlend.value=0;u.nativeMirror.value.set(0,0);u.nativeScroll.value.set(0,0);u.nativePaletteV.value=0;u.nativeBlackPoint.value=0;u.nativeFrameUvScales.value.set(1,1);u.nativeSceneDepth.value=null;u.nativeDepthAvailable.value=0;u.nativeResolution.value.set(1,1);u.nativeCameraRange.value.set(.025,180);return material;}
 // Overflow materials (beyond the prepared pools) are kept for the next burst: each new
 // material pays three's per-material program resolution on its first draw. The cap
 // counts overflow only; idleMaterials also counts the prepared pools.
 releaseMaterial(layer,material){layer=particleResourceLayer(layer);let idle=this.materialPools.get(layer);if(!material.userData.preparedParticle){if((this.idleOverflow||0)>=4096){material.map.dispose();material.dispose();return;}this.idleOverflow=(this.idleOverflow||0)+1;}if(!idle){idle=[];this.materialPools.set(layer,idle);}idle.push(material);this.idleMaterials++;}
 clear(){
  if(this.shaderHolders)markEffectResourcesChanged();
  for(const [key,item]of this.instances)this.remove(key,item);
  const materials=new Set([...this.materialPools.values()].flat());for(const sprite of this.warmup?.children||[])materials.add(sprite.material);
  for(const sprite of this.shaderHolders?.children||[])materials.add(sprite.material);
  for(const material of materials){material.map.dispose();material.dispose();}
  this.shaderHolders?.removeFromParent();this.shaderHolders=null;
  this.materialPools.clear();this.idleMaterials=0;this.idleOverflow=0;this.warmup?.removeFromParent();this.warmup=null;
 }
 dispose(){this.clear();this.verticalGeometry.dispose();for(const geometry of this.parallelGeometries.values())geometry.dispose();this.parallelGeometries.clear();this.group.removeFromParent();}
 // Lighting owner supplies native birth RGBA (alpha is an exposure exponent).
 // No captured-map tint is substituted when the native lighting input is absent.
 setInitialColorProvider(provider){this.initialColorProvider=provider;}
 // Native environment field: 0 any, 1 air, 2 water (effect flags bit23).
 // Only exact-map absence of all water regions resolves without native MOPP.
 setEnvironmentProfile(profile){if(profile&&profile.sourceMapHash!==this.data?.sourceMapHash)throw Error('Particle environment map mismatch');this.environmentProfile=profile;}
 setSurfaceSourceEvents(events,mapHash){if(mapHash!==this.data?.sourceMapHash)throw Error('Surface source event map mismatch');this.surfaceSourceEvents=new Map((events||[]).filter(e=>e.type===4).map(e=>[e.sourceBit,e]));}
 nativeEnvironmentAllows(environment,flags){const water=!!(flags&0x800000);return environment===0||environment===1&&!water||environment===2&&water;}
 environmentAllows(environment){
  if(!environment||environment==='AnyEnvironment')return true;
  const p=this.environmentProfile;
  if(!p?.complete||!p.allAir||p.waterInstanceCount!==0||p.waterMoppCount!==0)return null;
  return environment==='AirOnly'?this.nativeEnvironmentAllows(1,0):environment==='WaterOnly'?this.nativeEnvironmentAllows(2,0):null;
 }
 profile(rows,t){const n=Math.min(rows.length-2,Math.floor(t*(rows.length-1))),f=t*(rows.length-1)-n;return rows[n].map((v,i)=>v+(rows[n+1][i]-v)*f);}
 // Native particle update order: advance position, apply gravity, then damp velocity.
 // Fixed simulation steps make seeking independent of browser frame timing.
 displacement(layer,d,age,inputs=null,life=layer.life,birthVelocity=null,cache=null,birthInputs=null,start=null){
  return particleDisplacement(Native,layer,d,age,inputs,life,birthVelocity,cache,birthInputs,start);
 }
 // Emitter frames known from native code: projectile detonations (0x18038AE84 markers) and
 // surface responses (0x14CDC0 descriptors). Flight effects keep the reconstructed spawn:
 // their marker rotation is not applied to the recorded projectile orientation.
 // Opt-in (HaloPrototype.nativeParticleSpawn=true) until matched against a native capture.
 nativeEmitterBasis(event){
  if(event.surface)return event.sampleBasis??null;
  if(!event.definition&&event.kind)return layer=>nativeSurfaceBasis(nativeDetonationDirection(event,layer.location));
  return null;
 }
 // 0x180267C5C emitter-space spawn, continuing the stream left after the particle's words.
 nativeSpawn(layer,birth,birthInputs){
  const p=layer.birthProperties,rng=new NativeParticleSeed(birth.nativeSeed);
  const spawn=nativeEmitterSpawn(rng,layer.shape,cachedTagScalar(Native,p.angle,birthInputs,birth),cachedTagScalar(Native,p.radius,birthInputs,birth));
  const speed=nativeSpawnSpeed(cachedTagScalar(Native,p.velocity,birthInputs,birth));
  return {position:spawn.position,velocity:spawn.direction.map(v=>Math.fround(v*speed))};
 }
 remove(key,item){for(const sprite of item.sprites){this.releaseMaterial(sprite.userData.nativePoolLayer,sprite.material);this.group.remove(sprite);}this.instances.delete(key);}
 update(events,clock,order,rate,camera=this.camera){
  const surfaces=surfaceParticleEvents(events,this.data||{},this.environmentProfile,this.surfaceSourceEvents,{clock,order});events=surfaces.events;
  const active=new Set(),nativeSpawn=globalThis.window?.HaloPrototype?.nativeParticleSpawn===true;let effects=0,particles=0,unsupportedDetonations=0,unresolvedParticleLighting=0,unresolvedParticleEnvironment=0,unresolvedNativeSpawn=0,unresolvedParticleBillboards=0,unsupportedParticleModels=0;
  for(const event of events||[]){
   if(event.key[0]>clock||event.key[0]===clock&&event.key[1]>order)continue;
   const definition=event.definition||this.data?.effects[event.kind]?.[event.variant],age=(clock-event.key[0])/60;
   if(!definition||!definition.layers.length){if(age>=0&&age<1)unsupportedDetonations++;continue;}
   if(age<0||age>=definition.lifetime)continue;
   const key=event.id||event.key.join(':');active.add(key);effects++;
   const nativeBasis=nativeSpawn?this.nativeEmitterBasis(event):null,emitterFrame=nativeBasis??event.sampleBasis;
   let item=this.instances.get(key);
   if(!item){item={sprites:[],slots:[],births:new Map()};this.instances.set(key,item);}
   // Slots are per layer: a layer whose oldest particles expire must not slide every later
   // layer's sprites onto other layers (each slide released and rebuilt a sprite + material).
   const used=[];
   for(const [layerIndex,layer]of definition.layers.entries()){
    if(particleModel(layer)){unsupportedParticleModels++;continue;}
    const environmentAllowed=this.environmentAllows(layer.environment);
    if(environmentAllowed===false)continue;
    if(environmentAllowed===null)unresolvedParticleEnvironment++;
    const nativeEnd=Math.min(layer.effectEnd??Infinity,event.emissionEnd??Infinity);
    if(((layer.systemFlags||'')+' '+(layer.eventFlags||'')).includes('ParticlesDieWhenEffectEnds')&&age>=nativeEnd)continue;
    // Impact contour/area, debris and breakable-surface emitters need engine state: they
    // keep the reconstructed spawn and are counted.
    const draws=nativeBasis&&layer.birthProperties?nativeParticleDraws(layer.shape):null;
    if(nativeBasis&&!draws)unresolvedNativeSpawn++;
    const emissionAge=age-layer.delay,count=layer.count+Math.ceil(layer.rate*layer.duration);
    const maximumLife=Math.max(layer.life,...(layer.lifeBounds||[]));
    const first=Math.max(layer.count,layer.count+Math.floor(Math.max(0,emissionAge-maximumLife)*layer.rate));
    const indices=[];
    if(emissionAge<maximumLife)for(let i=0;i<layer.count;i++)indices.push(i);
    for(let i=first;i<count&&indices.length<1024;i++){const born=(i-layer.count)/Math.max(layer.rate,1);if(born>emissionAge)break;indices.push(i);}
    const slots=item.slots[layerIndex]??=[];let index=0;
    for(const i of indices){
     let sprite=slots[index];
     if(sprite&&sprite.userData.layerIndex!==layerIndex){this.releaseMaterial(sprite.userData.nativePoolLayer,sprite.material);this.group.remove(sprite);item.sprites.splice(item.sprites.indexOf(sprite),1);sprite=null;}
     if(!sprite){
      sprite=this.primitive(layer,this.acquireMaterial(layer));sprite.userData.nativePoolLayer=layer;
      this.group.add(sprite);slots[index]=sprite;item.sprites.push(sprite);
      sprite.userData.layerIndex=layerIndex;
     }
     index++;used[layerIndex]=index;
     const born=i<layer.count?0:(i-layer.count)/Math.max(layer.rate,1),particleAge=emissionAge-born;
     if(layer.delay+born>=(event.emissionEnd??Infinity)){sprite.visible=false;continue;}
     // Stable distribution permits exact forward/reverse seek of this reconstruction.
     // Presentation slots slide as older particles expire. Simulation history
     // belongs to the emitted particle, not the reusable sprite at that slot.
     const birthKey=layerIndex+':'+i;
     let birth=item.births.get(birthKey);
     if(!birth||birth.order!==event.key[1]||birth.layer!==layerIndex||birth.index!==i||!!birth.native!==!!draws){
      const random=n=>{let x=(event.key[1]*1664525+(layerIndex+1)*1013904223+(i+1)*69069+n*362437)>>>0;x^=x>>>16;x=Math.imul(x,0x45d9f3b);x^=x>>>16;return (x>>>0)/4294967296;};
      const z=2*random(1)-1,a=random(2)*Math.PI*2,r=Math.sqrt(1-z*z);
      // Halo's Tube emitter places these zero-velocity energy pulses on a
      // horizontal radial cross-section. The source Start/End are both zero.
      birth={order:event.key[1],layer:layerIndex,index:i,inputs:Array.from({length:27},(_,n)=>random(n+10)),direction:layer.shape==='Tube'?[Math.cos(a),Math.sin(a),0]:[r*Math.cos(a),r*Math.sin(a),z]};
      if(draws){
       // 0x180269880: every particle takes the same number of system-seed draws, so this
       // particle's eight words start after i earlier particles. The seed is a stand-in.
       const seed=standInSystemSeed(key,layerIndex),rng=new NativeParticleSeed(seed).skip(i*draws),words=nativeParticleWords(rng);
       for(let n=0;n<4;n++){birth.inputs[4+n]=words[n];birth.inputs[21+n]=words[4+n];}
       // 0x140679B20 reads these from the system and location: one value per system.
       const system=new NativeParticleSeed(seed^0x9E3779B9);for(const n of [3,8,9,16,25,26])birth.inputs[n]=system.range(0,1);
       birth.native=true;birth.nativeSeed=rng.seed;
      }
      item.births.set(birthKey,birth);
     }
     birth.seen=clock;sprite.userData.birthRandom=birth;
     const inputs=birth.frameInputs??=birth.inputs.slice();inputs[0]=0;inputs[1]=(layer.sourceDuration??layer.duration)?Math.min(1,Math.max(0,emissionAge/(layer.sourceDuration??layer.duration))):1;inputs[10]=layer.delay+born;inputs[11]=1;inputs[12]=clock/60;inputs[15]=0;
     const birthInputs=birth.birthInputs??=inputs.slice();birthInputs[1]=(layer.sourceDuration??layer.duration)?Math.min(1,Math.max(0,born/(layer.sourceDuration??layer.duration))):1;birthInputs[12]=event.key[0]/60+layer.delay+born;
     const life=layer.birthProperties?cachedTagScalar(Native,layer.birthProperties.lifespan,birthInputs,birth):layer.lifeBounds?.[1]>layer.lifeBounds?.[0]?layer.lifeBounds[0]+(layer.lifeBounds[1]-layer.lifeBounds[0])*birth.inputs[2]:layer.life;
     sprite.visible=particleAge>=0&&particleAge<life;if(!sprite.visible)continue;particles++;
     const t=particleAge/life;inputs[0]=t;
     let p=layer.nativeGpu?null:this.profile(layer.profiles,t);
     if(layer.nativeGpu){const value=j=>Native.evaluateProperty(layer.nativeGpu,j,inputs),a=Native.mapRange(layer.nativeGpu,0,value(0)),b=Native.mapRange(layer.nativeGpu,3,value(3));p=[t,value(2)*value(6),...a.map((v,j)=>Math.floor(Native.clamp(v*b[j])*255)/255),Math.floor(Native.clamp(value(1)*value(5))*255)/255,value(4),value(10),value(8)];}
     if(layer.sourceEmitterSizeBounds?.[1]>layer.sourceEmitterSizeBounds?.[0]){const [low,high]=layer.sourceEmitterSizeBounds;p[1]*=(low+(high-low)*birth.inputs[3])/((low+high)/2);}
     const d=birth.direction;
     const birthClock=event.key[0]+60*(layer.delay+born),basis=emitterFrame?.(layer,birthClock),rotate=vector=>basis?[0,1,2].map(j=>vector.reduce((sum,v,k)=>sum+v*basis[k][j],0)):vector;
     // Native births leave the emitter in emitter space (x forward, y left, z up); world
     // systems simulate in world space, local systems keep emitter space.
     let start=null;
     if(birth.native){const spawn=birth.nativeStart??=this.nativeSpawn(layer,birth,birthInputs);start=layer.coordinateSystem==='Local'?spawn:{position:rotate(spawn.position),velocity:rotate(spawn.velocity)};}
     const displacement=this.displacement(layer,layer.coordinateSystem==='Local'?d:rotate(d),particleAge,layer.nativeGpu?inputs:null,life,null,birth.displacementCache??={},birthInputs,start);
     const origin=event.sampleOrigin?event.sampleOrigin(layer,birthClock):event.position;
     if(!origin){sprite.visible=false;particles--;continue;}
     const offset=rotate(layer.origin),movement=layer.coordinateSystem==='Local'?rotate(displacement):displacement;
     sprite.position.fromArray(origin.map((v,j)=>v+offset[j]+movement[j]));
     const bounds=layer.spriteBounds?.[0]||[-1,-1,2,2];
     if(sprite.isSprite)sprite.center.set(-bounds[0]/bounds[2],-bounds[1]/bounds[3]);
     sprite.scale.set(Math.max(0,p[1])*bounds[2]*Math.max(.01,p[7]),Math.max(0,p[1])*bounds[3],1);
     if(layer.style==='Vertical')this.orientVertical(sprite);
     const initialColor=(event.sampleInitialColor||this.initialColorProvider)?.({layer,event,birthClock,position:event.sampleBirthOrigin?event.sampleBirthOrigin(layer,birthClock):event.position});
     const resolvedColor=Array.isArray(initialColor)&&initialColor.length>=4&&initialColor.every(Number.isFinite),tint=resolvedColor?initialColor:[1,1,1,0],gain=p[6]*2**tint[3];
     if(!resolvedColor&&layer.appearanceFlags?.includes('TintFromLightmap'))unresolvedParticleLighting++;
     sprite.material.color.setRGB(p[2]*gain*tint[0],p[3]*gain*tint[1],p[4]*gain*tint[2]);sprite.material.opacity=Math.max(0,Math.min(1,p[5]*(layer.appearanceFlags?.includes('IntensityAffectsAlpha')?p[6]:1)));
     const animationRate=layer.birthProperties?cachedTagScalar(Native,layer.birthProperties.animationRate,birthInputs,birth):0;
     let frameNumber=(p[8]+animationRate*particleAge)*(layer.animationFlags?.includes('OneShot')?layer.frames.length-1:layer.frames.length);
     if(layer.animationFlags?.includes('CanAnimateBackwards')&&Math.floor(256*inputs[6])%2)frameNumber=layer.frames.length-frameNumber;
     const frames=textureFrames(layer.frames,sprite.material.userData.nativeUniforms.nativeBase?.value),frameIndex=((Math.floor(frameNumber)%frames.length)+frames.length)%frames.length,frame=frames[frameIndex];
     if(frame?.length===4){sprite.material.map.offset.set(frame[0],frame[1]);sprite.material.map.repeat.set(frame[2],frame[3]);}
     const uniforms=sprite.material.userData.nativeUniforms;
     uniforms.nativeFrame.value.fromArray(frame);uniforms.nativeFrameNext.value.fromArray(frames[(frameIndex+1)%frames.length]);uniforms.nativeFrameBlend.value=layer.shaderOptions?.[8]&&!layer.animationFlags?.includes('DisableFrameBlending')?frameNumber-Math.floor(frameNumber):0;
     const startUv=layer.shaderConstants?.starting_uv_scale?.[0]??1,endUv=layer.shaderConstants?.ending_uv_scale?.[0]??1,blend=uniforms.nativeFrameBlend.value;
     uniforms.nativeFrameUvScales.value.set(layer.shaderOptions?.[8]?1/(startUv+(endUv-startUv)*(1+blend)/2):1,layer.shaderOptions?.[8]?1/(startUv+(endUv-startUv)*blend/2):1);
     uniforms.nativeMirror.value.set(layer.appearanceFlags?.includes('RandomUMirror')?Math.floor(256*inputs[4])%2:0,layer.appearanceFlags?.includes('RandomVMirror')?Math.floor(256*inputs[5])%2:0);
     uniforms.nativeScroll.value.set((layer.uvScroll?.X||0)*clock/60,(layer.uvScroll?.Y||0)*clock/60);
     if(layer.nativeGpu){uniforms.nativeBlackPoint.value=Native.evaluateProperty(layer.nativeGpu,9,inputs);uniforms.nativePaletteV.value=Native.evaluateProperty(layer.nativeGpu,12,inputs);sprite.material.rotation=2*Math.PI*Native.evaluateProperty(layer.nativeGpu,7,inputs);}
     // A velocity-aligned quad needs the viewing camera; without one it is not drawn.
     if(sprite.isMesh&&layer.style!=='Vertical'){const v=birth.displacementCache.currentVelocity;if(!this.orientParallel(sprite,v&&(layer.coordinateSystem==='Local'?rotate(v):v),camera)){sprite.visible=false;particles--;unresolvedParticleBillboards++;}}
    }
   }
   for(const [layerIndex,slots]of item.slots.entries())if(slots)for(let i=used[layerIndex]||0;i<slots.length;i++)slots[i].visible=false;
   for(const [id,birth]of item.births)if(birth.seen!==clock)item.births.delete(id);
  }
  for(const [key,item]of this.instances)if(!active.has(key))this.remove(key,item);
  return {explosions:effects,explosionParticles:particles,unsupportedDetonations,...(nativeSpawn?{unresolvedNativeSpawn,unresolvedParticleBillboards}:{}),...(unsupportedParticleModels?{unsupportedParticleModels}:{}),unsupportedEffectComponents:this.data?.warnings?.length||0,unresolvedParticleLighting,unresolvedParticleEnvironment,resolvedSurfaceResponses:surfaces.resolved,unresolvedSurfaceResponses:surfaces.unresolved};
 }
}
