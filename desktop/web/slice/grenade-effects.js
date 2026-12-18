import {particleGameTime} from './equipment-particles.js';
import * as T from './three.module.js';
import './native-particle-functions.js';
import { nativeParticleMaterial,nativeMeshParticle } from './native-particle-material.js';
import {particleRowsEnabled,ParticleRowSystem,particleSortInputs,particleLayerSystems,particleSortTable,loadParticleSortTable,particleRowHolder,MeshRowCollector,hostParticlePrograms,programJson} from './particle-rows.js';
import {particleResourceLayer,markEffectResourcesChanged,applyEventParticleDelays} from './particle-resource-identity.js';
import { particleDisplacement,cachedTagScalar } from './particle-displacement.js';
import {surfaceParticleEvents,nativeSurfaceBasis} from './native-surface-effects.js';
import {particleInitialColor,effectLighting,litParticleLayer} from './native-particle-tint.js';
import {NativeParticleSeed,nativeParticleWords,nativeParticleDraws,nativeEmitterSpawn,nativeSpawnSpeed,nativeDetonationDirection,detonationLocation,standInSystemSeed} from './native-particle-spawn.js';
const Native=globalThis.HaloNativeFunctions;
const HOST_JSON_FIELDS=['nativeGpu','physicsProperties','frames','spriteBounds','uvScroll','shaderOptions','animationFlags','appearanceFlags','shaderConstants','origin','nearRange','nearCutoff'],HOST_JSON_NO_MATERIAL={};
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

// The position a system is sorted by (halo3.dll 268F84: the emitter matrix, refreshed from the effect location at every update by
// 2691F8): a flight's is the projectile's presented position, its last one after the end, never the point it was fired from.
const systemOrigin=(event,layer)=>event.position??event.sampleSystemOrigin?.(layer)??event.sampleOrigin?.(layer,event.key[0])??[0,0,0];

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
 // particle_render billboard type 4 (H3EK tags\shaders\particle_render_hlsl billboard_basis, _particle_billboard_type_screen_vertical):
 // basis[0] = (0,0,1), basis[1] = normalize(cross(basis[0], position - Camera_Position)), basis[2] = cross(basis[0], basis[1]).
 // The quad's X axis (the sprite corners' long side, scaled by aspect) is the vertical one; its 2D rotation turns it inside
 // that plane as for orientParallel. Engine recording, Assembly tick 3970: the 8 x 2 collapse pulse stands as tall columns.
 // HaloPrototype.verticalParticleBasis=false restores the earlier X = horizontal basis.
 orientVertical(mesh,camera=this.camera){
  if(!camera)return;
  this.verticalForward.copy(camera.position).sub(mesh.position).setZ(0);
  if(this.verticalForward.lengthSq()<1e-8)return;
  this.verticalForward.normalize();this.verticalRight.crossVectors(this.verticalUp,this.verticalForward).normalize();
  if(globalThis.window?.HaloPrototype?.verticalParticleBasis===false){this.verticalBasis.makeBasis(this.verticalRight,this.verticalUp,this.verticalForward);mesh.quaternion.setFromRotationMatrix(this.verticalBasis);return;}
  this.verticalBasis.makeBasis(this.verticalUp,this.verticalRight.negate(),this.verticalForward);
  mesh.quaternion.setFromRotationMatrix(this.verticalBasis.multiply((this.verticalTurn??=new T.Matrix4()).makeRotationZ(mesh.material.rotation||0)));
 }
 setAssets(data,textures){
  if(this.data===data&&this.textures===textures)return;
  if(this.data)this.clear();
  if(this.data?.sourceMapHash!==data?.sourceMapHash){this.environmentProfile=null;this.surfaceSourceEvents=null;}
  this.data=data;this.textures=textures;
  // The quad's lower edge is the top of the bitmap (H3EK particle_render_hlsl: vertex_uv = shift), as the impact effects load theirs.
  for(const texture of textures instanceof Map?textures.values():Object.values(textures||{}))if(texture?.isTexture&&texture.flipY){texture.flipY=false;if(texture.image)texture.needsUpdate=true;}
  // Keep the map's authored shader variants alive for compileAsync, even before
  // their first recorded event. This hidden group never emits a particle.
  this.warmup=new T.Group();this.warmup.visible=false;this.group.add(this.warmup);
  // Independent holders keep exact source shader programs alive when transient
  // particles are batched or overflow materials are retired. One per layer.
  this.shaderHolders=new T.Group();this.shaderHolders.visible=false;this.shaderHolders.userData.nativeEffectPreparation=true;this.group.add(this.shaderHolders);markEffectResourcesChanged();
  // Blast and surface keys are the effect's creation tick (event clock + 1); other definitions are keyed by the event clock.
  applyEventParticleDelays([...Object.values(data.effects||{}).flatMap(variants=>Object.values(variants).flatMap(d=>d.layers||[])),...Object.values(data.surfaces?.definitions||{}).flatMap(d=>d.layers||[])],1);
  applyEventParticleDelays([...Object.values(data.definitions||{}).flatMap(d=>d.layers||[]),...(data.definition?.layers||[])]);
  const layers=[...Object.values(data.effects||{}).flatMap(variants=>Object.values(variants).flatMap(d=>d.layers||[])),...Object.values(data.flights||{}).flatMap(d=>d.layers||[]),...Object.values(data.surfaces?.definitions||{}).flatMap(d=>d.layers||[]),...Object.values(data.definitions||{}).flatMap(d=>d.layers||[]),...(data.definition?.layers||[])];
  for(const layer of new Set(layers)){
   if(particleModel(layer))continue;
   this.shaderHolders.add(this.primitive(layer,nativeParticleMaterial(layer,textures)));
   // Reserve two overlapping authored emission windows. These are hidden
   // resource holders, not extra emitted particles; overflow still allocates.
   const life=Math.max(layer.life||0,...(layer.lifeBounds||[])),peak=(layer.count||0)+Math.ceil((layer.rate||0)*Math.min(layer.duration||0,life));
   const capacity=Math.max(1,Math.min(1024,2*peak)),idle=[];this.materialPools.set(layer,idle);
   for(let i=0;i<capacity;i++){const material=nativeParticleMaterial(layer,textures);material.userData.preparedParticle=true;idle.push(material);this.idleMaterials++;this.warmup.add(this.primitive(layer,material));}
   // Particle rows (11-20): a hidden row holder prepares the layer's instanced program before its first live system.
   if(particleRowsEnabled()&&!this.meshLayer(layer))this.warmup.add(particleRowHolder(layer,textures,{lit:litParticleLayer(layer)}).mesh);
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
 // HaloPrototype.nativeParticleSpawn=false restores the reconstructed spawn.
 nativeEmitterBasis(event){
  if(event.surface)return event.sampleBasis??null;
  if(!event.definition&&event.kind)return layer=>nativeSurfaceBasis(nativeDetonationDirection(event,detonationLocation(event,layer)));
  return null;
 }
 // 0x180267C5C emitter-space spawn, continuing the stream left after the particle's words.
 nativeSpawn(layer,birth,birthInputs){
  const p=layer.birthProperties,rng=new NativeParticleSeed(birth.nativeSeed);
  const spawn=nativeEmitterSpawn(rng,layer.shape,cachedTagScalar(Native,p.angle,birthInputs,birth),cachedTagScalar(Native,p.radius,birthInputs,birth));
  const speed=nativeSpawnSpeed(cachedTagScalar(Native,p.velocity,birthInputs,birth));
  return {position:spawn.position,velocity:spawn.direction.map(v=>Math.fround(v*speed))};
 }
 // Mesh particles (Vertical, ParallelToDirection) are oriented quads: the row shader is a billboard, so they stay meshes.
 meshLayer(layer){return layer.style==='Vertical'||nativeMeshParticle(layer);}
 // Sort inputs of a layer (particle-rows.js particleSortInputs): the particle_system block it comes from (particleLayerSystems), found
 // once per authored layer over the whole asset: a flight event carries one re-timed copy of its layer and no effect name.
 // The effect path is the definition's tag; a flight definition's tag is the projectile, its layers name an attached effect by tag index.
 sortInputs(layer,definition){
  const table=particleSortTable(),authored=particleResourceLayer(layer);let index=this.sortIndex;
  const add=d=>{
   if(!d?.layers?.length)return;
   const attached=new Map((d.attachments||[]).filter(a=>a.Type?.group==='effe').map(a=>[a.Type.id,a.Type.name]));
   const layers=d.layers.map(particleResourceLayer),systems=particleLayerSystems(layers,l=>attached.get(l.sourceEffectTag)??d.tag??null);
   layers.forEach((l,i)=>{if(!index.inputs.has(l))index.inputs.set(l,particleSortInputs(systems[i]?{source:l.source,...systems[i]}:{source:l.source},systems[i]?.effectPath??null));});
  };
  if(!index||index.table!==table||index.data!==this.data){
   index=this.sortIndex={table,data:this.data,inputs:new WeakMap()};const data=this.data||{};
   for(const variants of Object.values(data.effects||{}))for(const d of Object.values(variants))add(d);
   for(const d of Object.values(data.flights||{}))add(d);
  }
  if(!index.inputs.has(authored))add(definition);
  return index.inputs.get(authored);
 }
 remove(key,item){for(const sprite of item.sprites){this.releaseMaterial(sprite.userData.nativePoolLayer,sprite.material);this.group.remove(sprite);}for(const system of item.rowSystems?.values()||[])system.dispose();item.rowSystems?.clear();for(const c of item.meshRows?.values()||[])c.dispose();item.meshRows?.clear();this.instances.delete(key);}
 // The quad's turn in its plane (H3EK particle_render_hlsl: physical + manual rotation, a quarter more for a bitmap authored
 // vertically; particle_update_hlsl: physical += rotational velocity x dt). Turns: {start, rate}; the manual part is GPU property 7.
 particleTurn(layer,birth,birthInputs){
  if(birth.turn)return birth.turn;const look=layer.appearanceFlags||[];let start=0;
  if(look.includes('RandomStartingRotation')){let x=(birth.order*1664525+(birth.layer+1)*1013904223+(birth.index+1)*69069+57*362437)>>>0;x^=x>>>16;x=Math.imul(x,0x45d9f3b);x^=x>>>16;start=(x>>>0)/4294967296;}
  return birth.turn={start:start+(look.includes('BitmapAuthoredVertically')?.25:0),rate:layer.birthProperties?.rotationRate?cachedTagScalar(Native,layer.birthProperties.rotationRate,birthInputs,birth):0};
 }
 // The emitted particle's birth record (seeded inputs, native words): kept per event x layer x index while it is listed.
 birthFor(item,event,layer,layerIndex,i,draws,key){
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
  return birth;
 }
 // Effects move step 2 (12-11): the host's record of one particle (NlParticlePrograms.cs EmitEffect, birth words): every fact that is
 // constant for its life, built once (again while its lightmap tint is unresolved; a newly resolved tint is a new record). Null: no origin.
 hostBirth(birth,event,layer,born,emitterFrame,clock){
  const old=birth.hostRecord;if(old&&old.final)return old;
  const source=layer.sourceDuration??layer.duration,birthInputs=birth.inputs.slice();birthInputs[0]=0;birthInputs[1]=source?Math.min(1,Math.max(0,born/source)):1;birthInputs[10]=layer.delay+born;birthInputs[11]=1;birthInputs[12]=particleGameTime(event.key[0]+(layer.delay+born)*60);birthInputs[15]=0;
  const life=layer.birthProperties?cachedTagScalar(Native,layer.birthProperties.lifespan,birthInputs,birth):layer.lifeBounds?.[1]>layer.lifeBounds?.[0]?layer.lifeBounds[0]+(layer.lifeBounds[1]-layer.lifeBounds[0])*birth.inputs[2]:layer.life;
  const birthClock=event.key[0]+60*(layer.delay+born),basis=emitterFrame?.(layer,birthClock),rotate=vector=>basis?[0,1,2].map(j=>vector.reduce((sum,v,k)=>sum+v*basis[k][j],0)):vector;
  const local=layer.coordinateSystem==='Local',d=birth.direction;let start=null;
  // Local systems: origin and basis follow the owner at the presented clock (projectile-effects.js sampleOrigin/sampleBasis), so the
  // host takes them per system and tick (hostLocalFrame); a world birth keeps its birth-clock origin.
  const origin=local?[0,0,0]:event.sampleOrigin?event.sampleOrigin(layer,birthClock):event.position;if(!origin)return null;
  if(birth.native){const spawn=birth.nativeStart??=this.nativeSpawn(layer,birth,birthInputs);start=local?spawn:{position:rotate(spawn.position),velocity:rotate(spawn.velocity)};}
  const cache=birth.displacementCache??={},radius=start?0:layer.birthProperties?cachedTagScalar(Native,layer.birthProperties.radius,birthInputs,cache):layer.radius,speed=start?0:layer.birthProperties?cachedTagScalar(Native,layer.birthProperties.velocity,birthInputs,cache):layer.velocity;
  const initialColor=(event.sampleInitialColor||this.initialColorProvider||particleInitialColor)({layer,event,birthClock,position:event.sampleBirthOrigin?event.sampleBirthOrigin(layer,birthClock):event.position});
  const resolved=Array.isArray(initialColor)&&initialColor.length>=4&&initialColor.every(Number.isFinite),tint=resolved?initialColor:[1,1,1,0];
  const w=new Float64Array(66),offset=local?[0,0,0]:rotate(layer.origin),dd=local?d:rotate(d);
  w[0]=life;w[1]=layer.birthProperties?cachedTagScalar(Native,layer.birthProperties.animationRate,birthInputs,birth):0;
  w[2]=layer.sourceEmitterSizeBounds?.[1]>layer.sourceEmitterSizeBounds?.[0]?(layer.sourceEmitterSizeBounds[0]+(layer.sourceEmitterSizeBounds[1]-layer.sourceEmitterSizeBounds[0])*birth.inputs[3])/((layer.sourceEmitterSizeBounds[0]+layer.sourceEmitterSizeBounds[1])/2):1;
  w[3]=2**tint[3];w[4]=tint[0];w[5]=tint[1];w[6]=tint[2];for(let j=0;j<3;j++){w[7+j]=origin[j];w[10+j]=offset[j];w[24+j]=dd[j];}
  w[13]=local?1:0;w[14]=basis&&!local?1:0;if(basis&&!local)for(let k=0;k<3;k++)for(let j=0;j<3;j++)w[15+k*3+j]=basis[k][j];
  w[27]=start?1:0;if(start)for(let j=0;j<3;j++){w[28+j]=start.position[j];w[31+j]=start.velocity[j];}w[34]=radius;w[35]=speed;
  for(let n=0;n<27;n++)w[36+n]=birth.inputs[n];w[36+10]=layer.delay+born;w[36+11]=1;w[36+15]=0;
  const turn=this.particleTurn(layer,birth,birthInputs);w[64]=turn.start;w[65]=turn.rate;
  // Final once the tint resolved and the birth clock is behind the presented clock (at the same clock the owner is sampled at this
  // tick's order, later at Infinity). A rebuilt record keeps its uid while its words are unchanged.
  const same=old&&old.words.every((v,n)=>Object.is(v,w[n])),uid=same?old.uid:(GrenadeEffects.nextUid=(GrenadeEffects.nextUid||0)+1);
  return birth.hostRecord={uid,words:w,final:resolved&&birthClock!==clock,resolved,life,unresolvedTint:!resolved&&!!layer.appearanceFlags?.includes('TintFromLightmap')};
 }
 // A local system's origin and basis this tick (once per system). False: no origin (the browser draws none of its particles).
 hostLocalFrame(program,event,layer,birthClock,emitterFrame){
  if(program.frame!==undefined)return !!program.frame;
  const origin=event.sampleOrigin?event.sampleOrigin(layer,birthClock):event.position;if(!origin){program.frame=null;return false;}
  const basis=emitterFrame?.(layer,birthClock);program.frame={origin:origin.slice(0,3),basis:basis?[...basis[0],...basis[1],...basis[2]]:null};return true;
 }
 hostLayerJson(layer,material,near=null){
  // The near fade of a layer exported without one comes from the table: texts built before it loaded are dropped.
  if(this.hostJsonTable!==particleSortTable()){this.hostJsonTable=particleSortTable();this.hostJson=null;}
  // Keyed by material and by the authored layer: flight layers are re-timed copies every tick (particle-resource-identity.js
  // timedParticleLayer, timing fields only); a copy whose definition fields are all the authored layer's own shares its text.
  const source=particleResourceLayer(layer),key=source!==layer&&HOST_JSON_FIELDS.every(k=>layer[k]===source[k])?source:layer;
  const byMaterial=this.hostJson??=new WeakMap(),owner=material||HOST_JSON_NO_MATERIAL;let json=byMaterial.get(owner);if(!json)byMaterial.set(owner,json=new WeakMap());let s=json.get(key);if(s)return s;layer=key;
  const g=layer.nativeGpu,tagOf=p=>p?{data:(p.Function||p.MappingFunction).Data,input:p.__enums?.InputVariable??0,range:p.__enums?.RangeVariable??0,modifier:p.__enums?.OutputModifier??0,modifierInput:p.__enums?.OutputModifierInput??0}:null;
  const phys={};for(const id of [0,1,2]){const p=layer.physicsProperties?.find(q=>q.ParameterId===id)?.Property;if(p)phys[id]=tagOf(p);}
  const src=material?.userData?.nativeParticleSource?.layer??layer,flags=layer.animationFlags||[],look=layer.appearanceFlags||[];
  s=programJson({kind:'effect',gpu:{properties:g.properties,functions:g.functions.map(f=>[f.type,f.domain,f.min,f.max,f.flags,f.excludeMin,f.excludeMax,0,...f.innards]),colors:g.colors},phys,
   frames:textureFrames(layer.frames,material?.userData?.nativeUniforms?.nativeBase?.value),bounds:layer.spriteBounds?.[0]||[-1,-1,2,2],uvScroll:[layer.uvScroll?.X||0,layer.uvScroll?.Y||0],
   frameBlend:!!layer.shaderOptions?.[8]&&!flags.includes('DisableFrameBlending'),uvOption:!!layer.shaderOptions?.[8],startUv:layer.shaderConstants?.starting_uv_scale?.[0]??1,endUv:layer.shaderConstants?.ending_uv_scale?.[0]??1,
   oneShot:flags.includes('OneShot'),backwards:flags.includes('CanAnimateBackwards'),randomU:look.includes('RandomUMirror'),randomV:look.includes('RandomVMirror'),iaa:look.includes('IntensityAffectsAlpha'),
   nearRange:Math.max(0,(src?.nearRange??near?.[0])||0),nearCutoff:(src?.nearCutoff??near?.[1])||0,origin:layer.origin||[0,0,0]});
  json.set(key,s);return s;
 }
 update(events,clock,order,rate,camera=this.camera){
  // Particle rows (particle-rows.js, HaloPrototype.particleRows): screen-facing layers draw one row object per
  // event x layer instead of a Sprite per particle; the per-particle evaluation below is unchanged and runs on
  // detached Sprite carriers whose state is written into the rows (writeSpriteRow). A mode change rebuilds every event.
  const rows=particleRowsEnabled();if(rows!==this.rowMode){for(const [key,item]of this.instances)this.remove(key,item);this.rowMode=rows;if(rows)loadParticleSortTable();}
  let rowSystems=0,unresolvedSortInputs=0;
  // surfacesElsewhere: the impact scene draws the detonation's surface response from the scene's
  // dispatch (every map, particle models included); expanding the packaged routes here as well
  // would draw those particles twice on the maps that carry them.
  const surfaces=this.surfacesElsewhere?{events,resolved:0,unresolved:0,elsewhere:true}:surfaceParticleEvents(events,this.data||{},this.environmentProfile,this.surfaceSourceEvents,{clock,order});events=surfaces.events;
  const active=new Set(),nativeSpawn=!!globalThis.window&&globalThis.window.HaloPrototype?.nativeParticleSpawn!==false;let effects=0,particles=0,unsupportedDetonations=0,unresolvedParticleLighting=0,unresolvedParticleEnvironment=0,unresolvedNativeSpawn=0,unresolvedParticleBillboards=0,unsupportedParticleModels=0;
  for(const event of events||[]){
   if(event.key[0]>clock||event.key[0]===clock&&event.key[1]>order)continue;
   const definition=event.definition||this.data?.effects[event.kind]?.[event.variant],age=(clock-event.key[0])/60;
   if(!definition||!definition.layers.length){if(age>=0&&age<1)unsupportedDetonations++;continue;}
   if(age<0||age>=definition.lifetime+1/60)continue;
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
    // A location with no recorded basis would leave the emitter unrotated, so it keeps the
    // reconstructed spawn too.
    const draws=nativeBasis&&layer.birthProperties&&nativeBasis(layer,event.key[0])?nativeParticleDraws(layer.shape):null;
    if(nativeBasis&&!draws)unresolvedNativeSpawn++;
    const emissionAge=age-layer.delay,count=layer.count+Math.ceil(layer.rate*layer.duration);
    const maximumLife=Math.max(layer.life,...(layer.lifeBounds||[]));
    const first=Math.max(layer.count,layer.count+Math.floor(Math.max(0,emissionAge-maximumLife)*layer.rate));
    const indices=[];
    if(emissionAge<maximumLife)for(let i=0;i<layer.count;i++)indices.push(i);
    for(let i=first;i<count&&indices.length<1024;i++){const born=(i-layer.count)/Math.max(layer.rate,1);if(born>emissionAge)break;indices.push(i);}
    const rowLayer=rows&&!this.meshLayer(layer);let system=null;
    if(rowLayer){item.rowSystems??=new Map();system=item.rowSystems.get(layerIndex);if(!system){system=new ParticleRowSystem(layer,this.textures,{lit:litParticleLayer(layer)});item.rowSystems.set(layerIndex,system);this.group.add(system.mesh);}
     const sort=this.sortInputs(layer,definition);if(!sort.resolved)unresolvedSortInputs++;
     system.begin(systemOrigin(event,layer),sort);system.begun=true;
     // Lit layers (blast smoke): the lighting record at the blast, or at the flying projectile.
     if(system.lit)system.setLighting(effectLighting(event.position??event.sampleOrigin?.(layer,clock)??null));}
    // Step 2: a row layer with native GPU properties (and native or no physics properties) is stepped by the host.
    const hosted=!!system&&hostParticlePrograms.on&&!!layer.nativeGpu&&(!!layer.physicsProperties||!layer.movementProfiles);
    if(hosted){const source=layer.sourceDuration??layer.duration;system.effectProgram={layer,json:this.hostLayerJson(layer,system.material,system.nearFade),clock,inputs1:source?Math.min(1,Math.max(0,emissionAge/source)):1,group:Array.from(this.group.matrixWorld.elements),records:[],ages:[]};}
    // Mesh layers: the native view's oriented rows (particle-rows.js MeshRowCollector), one per event x layer like a row system.
    let meshRows=null;if(!rowLayer&&this.meshLayer(layer)){item.meshRows??=new Map();meshRows=item.meshRows.get(layerIndex);if(!meshRows){meshRows=new MeshRowCollector(layer,this.group);item.meshRows.set(layerIndex,meshRows);}
     meshRows.begin(systemOrigin(event,layer),this.sortInputs(layer,definition));meshRows.begun=true;}
    const slots=item.slots[layerIndex]??=[];let index=0;
    for(const i of indices){
     if(hosted&&!hostParticlePrograms.check){
      const born=i<layer.count?0:(i-layer.count)/Math.max(layer.rate,1),particleAge=emissionAge-born;if(layer.delay+born>=(event.emissionEnd??Infinity))continue;
      const birth=this.birthFor(item,event,layer,layerIndex,i,draws,key);birth.seen=clock;
      if(particleAge<0)continue;const record=this.hostBirth(birth,event,layer,born,emitterFrame,clock);if(!record||!(particleAge<record.life))continue;
      if(layer.coordinateSystem==='Local'&&!this.hostLocalFrame(system.effectProgram,event,layer,event.key[0]+60*(layer.delay+born),emitterFrame))continue;
      if(record.unresolvedTint)unresolvedParticleLighting++;particles++;system.effectProgram.records.push(record);system.effectProgram.ages.push(particleAge);continue;
     }
     let sprite=slots[index];
     if(sprite&&sprite.userData.layerIndex!==layerIndex){this.releaseMaterial(sprite.userData.nativePoolLayer,sprite.material);this.group.remove(sprite);item.sprites.splice(item.sprites.indexOf(sprite),1);sprite=null;}
     if(!sprite){
      sprite=this.primitive(layer,this.acquireMaterial(layer));sprite.userData.nativePoolLayer=layer;
      if(!rowLayer)this.group.add(sprite);slots[index]=sprite;item.sprites.push(sprite);
      sprite.userData.layerIndex=layerIndex;
     }
     index++;used[layerIndex]=index;
     const born=i<layer.count?0:(i-layer.count)/Math.max(layer.rate,1),particleAge=emissionAge-born;
     if(layer.delay+born>=(event.emissionEnd??Infinity)){sprite.visible=false;continue;}
     // Stable distribution permits exact forward/reverse seek of this reconstruction.
     // Presentation slots slide as older particles expire. Simulation history
     // belongs to the emitted particle, not the reusable sprite at that slot.
     const birth=this.birthFor(item,event,layer,layerIndex,i,draws,key);
     birth.seen=clock;sprite.userData.birthRandom=birth;
     const inputs=birth.frameInputs??=birth.inputs.slice();inputs[0]=0;inputs[1]=(layer.sourceDuration??layer.duration)?Math.min(1,Math.max(0,emissionAge/(layer.sourceDuration??layer.duration))):1;inputs[10]=layer.delay+born;inputs[11]=1;inputs[12]=particleGameTime(clock);inputs[15]=0;
     const birthInputs=birth.birthInputs??=inputs.slice();birthInputs[1]=(layer.sourceDuration??layer.duration)?Math.min(1,Math.max(0,born/(layer.sourceDuration??layer.duration))):1;birthInputs[12]=particleGameTime(event.key[0]+(layer.delay+born)*60);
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
     if(layer.style==='Vertical')this.orientVertical(sprite,camera);
     const initialColor=(event.sampleInitialColor||this.initialColorProvider||particleInitialColor)({layer,event,birthClock,position:event.sampleBirthOrigin?event.sampleBirthOrigin(layer,birthClock):event.position});
     const resolvedColor=Array.isArray(initialColor)&&initialColor.length>=4&&initialColor.every(Number.isFinite),tint=resolvedColor?initialColor:[1,1,1,0],gain=p[6]*2**tint[3];
     if(!resolvedColor&&layer.appearanceFlags?.includes('TintFromLightmap'))unresolvedParticleLighting++;
     sprite.material.color.setRGB(p[2]*gain*tint[0],p[3]*gain*tint[1],p[4]*gain*tint[2]);sprite.material.opacity=Math.max(0,Math.min(1,p[5]*(layer.appearanceFlags?.includes('IntensityAffectsAlpha')?p[6]:1)));
     // particle_render kills a particle whose alpha is 0 in the vertex stage (H3EK
     // particle_render_hlsl lines 468, 723): additive layers must not draw it as a bare quad.
     if(sprite.material.opacity===0){sprite.visible=false;particles--;continue;}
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
     if(layer.nativeGpu){uniforms.nativeBlackPoint.value=Native.evaluateProperty(layer.nativeGpu,9,inputs);uniforms.nativePaletteV.value=Native.evaluateProperty(layer.nativeGpu,12,inputs);const turn=this.particleTurn(layer,birth,birthInputs);sprite.material.rotation=2*Math.PI*(Native.evaluateProperty(layer.nativeGpu,7,inputs)+turn.start+turn.rate*particleAge);if(layer.style==='Vertical')this.orientVertical(sprite,camera);}
     // A velocity-aligned quad needs the viewing camera; without one it is not drawn.
     // Reconstructed spawns of still particles have no velocity to align with: use the birth direction.
     if(sprite.isMesh&&layer.style!=='Vertical'){const v=birth.displacementCache.currentVelocity,local=layer.coordinateSystem==='Local',moving=v?.some(c=>c!==0);if(!this.orientParallel(sprite,moving?(local?rotate(v):v):rotate(d),camera)){sprite.visible=false;particles--;unresolvedParticleBillboards++;}}
     // Row carrier: its world matrix as the scene update would form it (group x local), then its row.
     if(system){sprite.updateMatrix();sprite.matrixWorld.multiplyMatrices(this.group.matrixWorld,sprite.matrix);system.pushSprite(sprite,sprite.material);
      if(hosted){const record=this.hostBirth(birth,event,layer,born,emitterFrame,clock);if(record&&(layer.coordinateSystem!=='Local'||this.hostLocalFrame(system.effectProgram,event,layer,event.key[0]+60*(layer.delay+born),emitterFrame))){system.effectProgram.records.push(record);system.effectProgram.ages.push(particleAge);}}}
     // The quad's vertex = (uv - centre) in its plane: Vertical is the centred PlaneGeometry, ParallelToDirection the sprite-bounds one.
     else if(meshRows&&sprite.visible){sprite.updateMatrix();sprite.matrixWorld.multiplyMatrices(this.group.matrixWorld,sprite.matrix);if(layer.style==='Vertical')meshRows.push(sprite,sprite.material,.5,.5);else meshRows.push(sprite,sprite.material,-bounds[0]/bounds[2],-bounds[1]/bounds[3]);}
    }
   }
   for(const [layerIndex,slots]of item.slots.entries())if(slots)for(let i=used[layerIndex]||0;i<slots.length;i++)slots[i].visible=false;
   for(const system of item.rowSystems?.values()||[]){if(!system.begun){system.count=0;system.effectProgram=null;}system.begun=false;system.end();if(system.count)rowSystems++;}
   for(const c of item.meshRows?.values()||[]){if(!c.begun)c.count=0;c.begun=false;c.end();}
   for(const [id,birth]of item.births)if(birth.seen!==clock)item.births.delete(id);
  }
  for(const [key,item]of this.instances)if(!active.has(key))this.remove(key,item);
  return {explosions:effects,explosionParticles:particles,rowSystems,particleRows:rows,unresolvedSortInputs,unsupportedDetonations,...(nativeSpawn?{unresolvedNativeSpawn,unresolvedParticleBillboards}:{}),...(unsupportedParticleModels?{unsupportedParticleModels}:{}),unsupportedEffectComponents:this.data?.warnings?.length||0,unresolvedParticleLighting,unresolvedParticleEnvironment,resolvedSurfaceResponses:surfaces.resolved,unresolvedSurfaceResponses:surfaces.unresolved};
 }
}
