import {loadEffectTextureViews,effectTextureSrgb} from './effect-texture-views.js';
import * as T from './three.module.js';
import {equipmentParticles,equipmentParticleEndAge,equipmentParticleCapacity} from './equipment-particles.js';
import {nativeEquipmentParticle,modelVertexAttributes,equipmentModelFade} from './equipment-scene.js';
import {nativeSurfaceBasis,nativeSurfaceDirection} from './native-surface-effects.js';
import {lightColor} from './native-dynamic-lights.js';
import {layerLightmapTint,effectLighting} from './native-particle-tint.js';
import {responseEffectParts,partLightKey} from './object-response-effects.js';
import {impactEffectTimeline,effectParticlePlan,effectEventSpan,detonationMaterialCreations,meleeImpactCreations,animationEffectCreations} from './native-impact-effects.js';
let meleeStruckBundle=null,distortionParticleBundle=null,distortionParticleTable=null;
import {equipmentParticleInputs} from './equipment-particles.js';
import {accelerateMapRaycast} from './map-raycast.js';
import {parseMapCollision,mapCollisionTriangleEnabled,mapShotImpactRecords} from './native-map-shot-hits.js';
import {timedParticleLayer,particleResourceLayer,markEffectResourcesChanged} from './particle-resource-identity.js';
import {PreparationScheduler} from './preparation-scheduler.js';
import {screenEffectCatalog,detonationScreenRecords,clangScreenRecords,effectScreenDatums,effectScreenRetirement,surfacePartPosition} from './screen-effect-sources.js';
import {poseModelParticle,particleRowsEnabled,ParticleRowSystem,ModelRowCollector,particleSortInputs,systemKey,loadParticleSortTable,particleRowHolder} from './particle-rows.js';

// Renders recorded projectile impact effects (queue events 5/6) from the scene's
// impact-dispatch.json (MapEffects.ExportImpactDispatch). Stateless per frame:
// every record is re-evaluated from its creation key, so seek is exact rebuild.
// Missing dispatch data (older caches) leaves this pass idle.
function unpack(s,Type){const bytes=(r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(s));return new Type(bytes.buffer);}
function disposeParticle(sprite){if(sprite.material.userData.nativeUniforms)sprite.material.map.dispose();sprite.material.dispose();}
// Retired particles return to a per-authored-resource pool instead of being
// disposed: every new SpriteMaterial is a new NativeWorldPass readiness key and
// forced a prepare + held frame mid-playback. A reused particle is restored to
// the exact state it had when created (every native uniform value, material
// colour/opacity/rotation, object transform/centre/flags) before update()
// writes its per-particle values, so rendering is identical to a fresh one.
const cloneValue=v=>v&&(v.isVector2||v.isVector3||v.isVector4||v.isColor)?v.clone():v;
function freshState(sprite){const m=sprite.material,u=m.userData.nativeUniforms||{};return {color:m.color.clone(),opacity:m.opacity,rotation:m.rotation,uniforms:Object.entries(u).map(([k,x])=>[k,cloneValue(x.value)])};}
function restoreFresh(sprite){const f=sprite.userData.nativeFresh,m=sprite.material,u=m.userData.nativeUniforms||{};m.color.copy(f.color);m.opacity=f.opacity;m.rotation=f.rotation;
 for(const [k,v] of f.uniforms){const x=u[k];if(v&&typeof v.clone==='function'&&x.value&&typeof x.value.copy==='function'&&(v.isVector2||v.isVector3||v.isVector4||v.isColor))x.value.copy(v);else x.value=v;}
 sprite.position.set(0,0,0);sprite.quaternion.identity();sprite.scale.set(1,1,1);if(sprite.isSprite)sprite.center.set(.5,.5);sprite.matrix.identity();sprite.matrixWorld.identity();sprite.visible=true;
 for(const k of Object.keys(sprite.userData))if(k!=='nativeFresh'&&k!=='nativePoolKey')delete sprite.userData[k];}
// C2 fallback seed (no native particle RNG in the film): FNV-1a of the record rngKey.
function seedOf(key){let x=2166136261;for(const c of key){x^=c.charCodeAt(0);x=Math.imul(x,16777619);}return x>>>0;}
// Particle shader category 2 "specialized_rendering" (shadersparticle.render_method_definition): 0 none, 1 distortion, 2 distortion_expensive,
// 3 distortion_diffuse, 4 distortion_expensive_diffuse. Options 1 and 2 only displace the scene behind them and draw no colour; sprite
// distortion is not composed here, so those layers are left out instead of being shown as their offset map.
// The layer time at which a sample was born.
const elapsedBirth=(e,age,p)=>age-e.delay-p.age;
// equipment-particles.js transform of a world-space layer: frameAt(born) -> Matrix4; segment: the map ray of colliding particles.
function worldTransform(frameAt,segment){const v3=new T.Vector3(),m3=new T.Matrix3();
 return {signature:born=>frameAt(born).elements,segment:segment??null,point:(v,born)=>v3.set(v[0],v[1],v[2]).applyMatrix4(frameAt(born)).toArray(),vector:(v,born)=>v3.set(v[0],v[1],v[2]).applyMatrix3(m3.setFromMatrix4(frameAt(born))).toArray()};}
const distortionOnly=e=>e.shaderOptions?.[2]===1||e.shaderOptions?.[2]===2;
export class NativeImpactScene{
 constructor(scene,refresh){this.group=new T.Group();this.group.name=this.constructor.name;this.group.userData.nativeParticleGroup=true;scene.add(this.group);this.refresh=refresh;this.instances=new Map();this.resources=[];this.generation=0;this.pool=new Map();this.reservedParticles=new Map();this.particleCounts=new Map();this.particleStats={created:0,reused:0};this.state={status:'unavailable',visible:0,particles:0};}
 acquireParticle(e){const key=particleResourceLayer(e),list=this.pool.get(key);
  if(list?.length){const sprite=list.pop();restoreFresh(sprite);sprite.material.userData.nativeParticleSource.layer=e;this.particleStats.reused++;return sprite;}
  const reserved=this.reservedParticles.get(key);
  if(reserved?.length){const holder=reserved.pop();holder.removeFromParent();this.particleStats.reused++;return this.createParticle(e,holder);}
  return this.createParticle(e);}
 createParticle(e,holder=null){
  const key=particleResourceLayer(e),sprite=holder?(e.model?new T.Mesh(holder.geometry,holder.material):new T.Sprite(holder.material)):nativeEquipmentParticle(e,this.textures,e.model?this.particleGeometry(e):null);
  sprite.name=e.source||'native-effect-particle';sprite.material.userData.nativeParticleSource.layer=e;sprite.userData.nativeFresh=freshState(sprite);sprite.userData.nativePoolKey=key;
  if(!holder){this.particleCounts.set(key,(this.particleCounts.get(key)||0)+1);this.particleStats.created++;}return sprite;
 }
 releaseParticle(sprite){sprite.removeFromParent();sprite.visible=false;const key=sprite.userData.nativePoolKey;let list=this.pool.get(key);if(!list)this.pool.set(key,list=[]);list.push(sprite);if(this.warmup)this.warmup.add(sprite);}
 // Particle rows (particle-rows.js, HaloPrototype.particleRows): one object per live particle
 // system (record x event x system) instead of a sprite per particle. Model particles and the
 // sprite path share item.sprites as before; a mode change rebuilds every presented record.
 releaseItem(item){for(const s of item.sprites)this.releaseParticle(s);for(const system of item.rowSystems?.values()||[])system.dispose();item.rowSystems?.clear();for(const rows of item.modelRows?.values()||[])rows.dispose();item.modelRows?.clear();item.root.removeFromParent();}
 syncParticleMode(){const rows=particleRowsEnabled();if(rows===this.rowMode)return;for(const item of this.instances.values())this.releaseItem(item);this.instances.clear();this.rowMode=rows;if(rows)loadParticleSortTable();}
 // Retain the actual pool materials used by recorded impacts and firing
 // events. A representative material alone cannot attest a newly allocated
 // material's Three program binding. The hidden parent is never submitted.
 // Allocate runtime objects in playback order, as before: preallocating their
 // IDs by source layer would reorder equal-depth transparent particles.
 // Limits bound startup retention only; overflow still renders every particle.
 *preparationEntries(){for(const record of this.timeline.records)yield [record,this.particlePlans.get(record.id)];}
 prepareResources({perLayerLimit=128,totalLimit=2048}={}){
  if(!Number.isSafeInteger(perLayerLimit)||perLayerLimit<0||!Number.isSafeInteger(totalLimit)||totalLimit<0)throw Error('Finite effect pool limits required');
  if(!this.dispatch||!this.timeline)return Promise.resolve();
  const identity=this.timelineKey,dispatch=this.dispatch,textures=this.textures,previous=this.resourcePreparation;
  if(previous?.identity===identity&&previous.dispatch===dispatch&&previous.textures===textures)return previous.promise;
  const state=this.resourcePreparation={identity,dispatch,textures,status:'preparing',planned:0,created:0,layers:0,limitedLayers:0};
  const check=()=>{if(this.resourcePreparation!==state||this.timelineKey!==identity||this.dispatch!==dispatch||this.textures!==textures){const error=Error('Effect resource preparation superseded');error.code='EFFECT_PREPARATION_SUPERSEDED';throw error;}};
  state.promise=(async()=>{
   const scheduler=new PreparationScheduler({budgetMs:4,check}),sources=new Map();
   for(const [record,plan]of this.preparationEntries()){
    if(!this.recordSupported(record,{}))continue;
    if(!plan)continue;
    for(const [i,e]of plan.layers.entries()){
     if(distortionOnly(e)&&!this.spriteDistortion(e)||this.batchedLayer(e))continue;
     const seed=seedOf(record.rngKey+':'+i);let capacity;try{capacity=equipmentParticleCapacity(e,seed);}catch{continue;}
     // Planning already evaluated the exact birth schedule for this seed. Keep
     // its scalar end age, not its particle/integration history: a first far
     // seek can retire past records without rebuilding their evicted births.
     // Retain a previously evaluated result/error for these same inputs.
     if(Number.isFinite(capacity?.end)){const lives=plan.layerLives??=[],life=lives[i];if(!life||life.layer!==e||life.rngKey!==record.rngKey)lives[i]={layer:e,rngKey:record.rngKey,seed,end:capacity.end,error:null};}
     if(!capacity?.peak||!Number.isFinite(capacity.end))continue;
     const key=particleResourceLayer(e);let source=sources.get(key);if(!source)sources.set(key,source={layer:e,events:[]});
     // A record reserves its peak over the emitter's entire live window. This
     // conservative overlap bound covers either camera's supported layers and
     // reverse seeks without sampling or changing the recorded simulation.
     source.events.push([record.key[0]/60+e.delay,capacity.peak],[record.key[0]/60+capacity.end,-capacity.peak]);
    }
    const pause=scheduler.checkpoint('effect-pool-plan');if(pause)await pause;check();
   }
   if(!this.warmup){this.warmup=new T.Group();this.warmup.name='retained-effect-pool';this.warmup.visible=false;this.warmup.userData.nativeEffectPreparation=true;this.group.add(this.warmup);}
   // Timeline replacement may keep live/idle resources from the same dispatch.
   // Charge those too: repeatedly replacing event arrays cannot add another
   // full startup reservation budget. Runtime overflow remains unrestricted.
   let remaining=Math.max(0,totalLimit-[...this.particleCounts.values()].reduce((sum,count)=>sum+count,0));
   for(const [key,source]of sources){
    source.events.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);let live=0,peak=0;for(const [,change]of source.events){live+=change;peak=Math.max(peak,live);}
    const existing=this.particleCounts.get(key)||0,desired=Math.min(peak,perLayerLimit),additional=Math.min(Math.max(0,desired-existing),remaining),capacity=Math.min(desired,existing+additional);remaining-=additional;state.planned+=capacity;state.layers++;if(capacity<peak)state.limitedLayers++;
    let reserved=this.reservedParticles.get(key);if(!reserved)this.reservedParticles.set(key,reserved=[]);
    // Particle rows: lit layers draw through pooled per-system materials; prepare four per layer
    // here (the unlit shared material is prepared with the batcher's effect holder).
    if(particleRowsEnabled()&&(source.layer.shaderOptions?.[3]||0)>0&&!this.rowHolders?.has(key)){(this.rowHolders??=new Map()).set(key,[]);
     for(let count=0;count<4;count++){const holder=particleRowHolder(source.layer,textures,{lit:true});this.warmup.add(holder.mesh);this.rowHolders.get(key).push(holder);}}
    for(let count=0;count<additional;count++){
     const holder=this.createParticle(source.layer);holder.visible=false;this.warmup.add(holder);reserved.push(holder);state.created++;
     const pause=scheduler.checkpoint('effect-pool-create');if(pause)await pause;check();
    }
   }
   check();markEffectResourcesChanged();state.status='ready';state.work=scheduler.snapshot('effect-pool-complete');
  })().catch(error=>{state.status=this.resourcePreparation===state?'error':'cancelled';state.reason=error.message;throw error;});
  return state.promise;
 }
 // P-6: a layer's seed and emission end age are pure functions of (record rngKey,
 // layer). Cache them on the record's plan instead of rehashing the key and
 // re-entering the bounded birth LRU for every past record on every frame.
 // A layer spawned at several markers (native-firing-scene.js) lives until its last copy ends.
 layerCopies(){return 1;}
 // Layers another path of the scene presents (native-firing-scene.js: shell casings).
 batchedLayer(){return false;}
 copySeed(record,i,copy,seed){return copy?seedOf(record.rngKey+':'+i+':'+copy):seed;}
 layerLife(plan,record,i,e){const lives=plan.layerLives??=[],copies=this.layerCopies(record,i);let life=lives[i];
  if(!life||life.layer!==e||life.rngKey!==record.rngKey){life={layer:e,rngKey:record.rngKey,seed:seedOf(record.rngKey+':'+i),end:null,error:null};if(this.batchedLayer(e)){life.end=0;life.copies=Infinity;return lives[i]=life;}
   try{life.end=equipmentParticleEndAge(e,life.seed);}catch(error){life.error=error;}lives[i]=life;}
  for(let copy=life.copies??1;copy<copies&&!life.error;copy++){life.copies=copy+1;try{life.end=Math.max(life.end,equipmentParticleEndAge(e,this.copySeed(record,i,copy,life.seed)));}catch(error){life.error=error;}}
  return life;}
 recordEndAge(record){const plan=this.particlePlans.get(record.id);if(!plan)return null;if(plan.endAge!==undefined&&plan.copyRevision===this.copyRevision)return plan.endAge;plan.copyRevision=this.copyRevision;let end=0;
  for(const [i,e]of plan.layers.entries()){const life=this.layerLife(plan,record,i,e);if(life.error){end=null;break;}end=Math.max(end,life.end);}return plan.endAge=end;}
 disposePool(){for(const pools of [this.pool,this.reservedParticles]){for(const list of pools.values())for(const s of list)disposeParticle(s);pools.clear();}this.particleCounts.clear();for(const holders of this.rowHolders?.values()||[])for(const holder of holders)holder.dispose();this.rowHolders=null;if(this.warmup){this.warmup.removeFromParent();this.warmup=null;markEffectResourcesChanged();}this.resourcePreparation=null;}
 setEnvironmentProfile(profile){if(this.environmentProfile!==profile){this.environmentProfile=profile;this.timelineKey=null;}}
 sync(local,events){
  this.local=local;
  const file=local?.scene?.effects?.impactDispatch??null,url=file&&local.sourceUrl?new URL(file,local.sourceUrl).href:null;
  if(url!==this.url){this.url=url;this.readyPromise=this.load(url,local);}
  this.buildTimeline(events);
  return this.readyPromise;
 }
 // Unrecorded instantaneous shots against the map (native-map-shot-hits.js). source:
 // {shots, weapons (shot assets by path), projectileAssets (biped-collision projectiles)}.
 setMapShotSource(source){if(this.mapShotSource!==source){this.mapShotSource=source;this.timelineKey=null;}}
 // Light parts of the unit animation effects (the swing blast's gravity_hammer_impact light), for NativeDynamicLights: the
 // rule of NativeObjectResponseScene.lightCandidates (effect part 'ligh' -> light_new; a definition's "destroy light after"
 // L > 0 ends it and its colour / intensity functions read age / L), at the record's point (the posed marker once resolved;
 // the game keeps the light on the marker). lights: ligh tag index -> {tag, data}.
 animationEffectLights(lights,clock,order=Infinity){
  if(!this.timeline||!this.animationEffects?.records||!lights?.size)return {candidates:[],unresolved:new Set(),cpu:0};
  return this.recordLights(this.timeline.records,record=>record.slot==='animation-effect',id=>this.definitions?.get(id),this.animationLightPlans??=new Map(),lights,clock,order);
 }
 // Light and lens flare parts of the projectile detonation effects (impact-dispatch detonationLightEffects, MapEffects.cs; the
 // flares go through dynamic-lens-flares.js effectLensSubmissions in preview.js): created with the
 // effect at the recorded detonation point (engine recording, Assembly tick 3970-3971: rocket detonation 3289 -> light 3297,
 // unattached, one tick and a half after the effect). HaloPrototype.detonationLights=false: none.
 detonationEffectLights(lights,clock,order=Infinity){
  if(!this.detonationLightRecords?.length||!lights?.size||globalThis.window?.HaloPrototype?.detonationLights===false)return {candidates:[],unresolved:new Set(),cpu:0};
  return this.recordLights(this.detonationLightRecords,null,id=>this.detonationLightDefinitions.get(id),this.detonationLightPlans??=new Map(),lights,clock,order);
 }
 recordLights(records,accept,definitionOf,plans,lights,clock,order){
  const candidates=[],unresolved=new Set();let cpu=0;const tick=Math.floor(clock);
  for(const record of records){
   if(record.key[0]>tick)break;if(accept&&!accept(record))continue;
   let plan=plans.get(record.id);
   if(!plan){const definition=definitionOf(record.effectTag.id),parts=definition?responseEffectParts(definition,record.rngKey).filter(p=>p.group==='ligh'):[];
    let end=-Infinity;for(const part of parts){const lifetime=lights.get(part.id)?.data?.DestroyLightAfter;end=Math.max(end,partLightKey(record,part)[0]+(lifetime>0?Math.floor(lifetime*60):0));}
    plan={parts,end};plans.set(record.id,plan);}
   if(!plan.parts.length||tick>plan.end)continue;
   for(const part of plan.parts){
    const created=partLightKey(record,part);if(created[0]>tick||created[0]===tick&&created[1]>order)continue;
    const light=lights.get(part.id),def=light?.data;
    if(!def){unresolved.add(light?.unsupported?'light-definition-unreadable':'light-definition-missing');continue;}
    const lifetime=def.DestroyLightAfter,age=tick-created[0];
    if(!(lifetime>0)){unresolved.add('effect-light-without-lifetime');continue;}
    if(age>lifetime*60)continue;
    if(part.looping){unresolved.add('looping-effect-light-part');continue;}
    if(part.environment||part.camera){unresolved.add('restricted-light-part');continue;}
    if(def.Flags.value&1){cpu++;continue;}
    if(def.Type.value!==0){unresolved.add('frustum-light-bounding-sphere');continue;}
    const evaluated=lightColor(def,age/60/Math.max(lifetime,1e-4),null);if(evaluated.unresolved){unresolved.add(evaluated.unresolved);continue;}
    if((part.offset||[]).some(v=>v)){unresolved.add('animation-effect-light-part-offset');continue;}
    if(record.approximate)unresolved.add('effect-light-location:'+record.approximate);
    const maximumDistance=def.MaximumDistance>0?def.MaximumDistance:5;
    candidates.push({source:light.tag,recordId:record.id,flags:def.Flags.value,position:[...(record.attached?.point??record.position)],forward:[1,0,0],color:evaluated.color,diffusion:def.DistanceDiffusion,maximumDistance,radius:maximumDistance,
     fieldOfView:def.FrustumFieldOfView>0?def.FrustumFieldOfView:.5,smoothness:def.AngularSmoothness>0?def.AngularSmoothness:1,spherical:1,
     near:def.NearPriority?.value??0,far:def.FarPriority?.value??0,transition:def.TransitionDistance?.value??0});
   }
  }
  return {candidates,unresolved,cpu};
 }
 // The distortion inputs of a sprite layer (shader category 2 option 1 or 2): distortion_scale, the sprite corner size, the option, and
 // whether its warp map is a signed format (the PNG then holds value / 2 + 1 / 2). Null when the particle is not in the tag table.
 spriteDistortion(e){
  const table=this.distortionParticles??distortionParticleTable,row=table?.particles?.[String(e.source).toLowerCase()];if(!row||!row.format)return null;
  const bounds=e.spriteBounds?.[0]||[-1,-1,2,2];
  return {scale:e.shaderConstants?.distortion_scale?.[0]??1,corner:[bounds[2],bounds[3]],option:e.shaderOptions[2],signed:(table.signedFormats||[]).includes(row.format)};
 }
 // Unit animation effect creations (hammer swing blast); a new list rebuilds the timeline.
 setAnimationBlasts(blasts){blasts=blasts?.length?blasts:null;if(this.animationBlasts!==blasts){this.animationBlasts=blasts;this.timelineKey=null;}}
 buildTimeline(events,replay=this.timelineReplay??null){
  // sync() rebuilds from the events alone: keep the replay the melee records were built from.
  if(replay?.events===events)this.timelineReplay=replay;else if(this.timelineReplay?.events!==events)this.timelineReplay=replay=null;
  if(!this.dispatch||this.timelineKey?.events===events&&this.timelineKey?.dispatch===this.dispatch&&this.timelineKey.replay===replay)return;
  // Relevance origins (0x181BA4) are not yet supplied: records stay approximate.
  this.timeline=this.createTimeline(events);
  this.definitions=new Map(this.dispatch.definitions.map(d=>[d.tagIndex,d]));
  // projectile_detonate material response (queue type 4 -> 0x38B0CC): the effects the blast
  // creates for the surface it went off on (dust, dirt, snow, and the particle-model debris
  // chunks). They are ordinary effect creations at the payload point, so they run through this
  // timeline like any recorded impact, from the scene's own dispatch on every map. The packaged
  // grenade `surfaces` block only existed for three maps and could not draw particle models.
  // HaloPrototype.detonationSurfaceParticles=false restores the old split (decals here,
  // particles in GrenadeEffects).
  const responses=[];for(const event of events||[]){if(event?.type!==4)continue;const result=detonationMaterialCreations(event,this.dispatch);for(const record of result.records)responses.push(record);}
  // Base impact pass only: the firing, footstep, object-hit, object-response and attachment scenes
  // inherit this method with their own record shapes and must not receive these creations.
  const basePass=Object.getPrototypeOf(this)===NativeImpactScene.prototype;
  this.detonationParticles=basePass&&globalThis.window?.HaloPrototype?.detonationSurfaceParticles!==false;
  if(this.detonationParticles&&responses.length){
   for(const record of responses){const definition=this.definitions.get(record.effectTag.id);
    this.timeline.records.push({...record,definitionAvailable:!!definition,nativeParticleLayers:definition?.nativeParticles?.length??0,retirement:effectEventSpan(definition,record.rngKey)});}
   this.timeline.records.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
  }
  // Melee strike impact effects (0x35A194; meleeImpactCreations). Needs the dispatch fields added
  // with them (older scene caches: idle). HaloPrototype.meleeImpactEffects=false turns them off.
  this.meleeImpacts=null;
  if(basePass&&replay&&globalThis.window?.HaloPrototype?.meleeImpactEffects!==false){
   const melee=meleeImpactCreations(events,this.dispatch,replay,this.meleeStruck?.maps?.[replay.map?.sha256]?.objects??null);this.meleeImpacts={status:melee.status,...melee.stats,unresolved:melee.unresolved};
   for(const record of melee.records){const definition=this.definitions.get(record.effectTag.id);
    this.timeline.records.push({...record,definitionAvailable:!!definition,nativeParticleLayers:definition?.nativeParticles?.length??0,retirement:effectEventSpan(definition,record.rngKey)});}
   if(melee.records.length)this.timeline.records.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
  }
  // Effects of unit animation effect events (animationEffectCreations). HaloPrototype.animationEffects=false turns them off.
  this.animationEffects=null;this.animationLightPlans=null;
  if(basePass&&this.animationBlasts&&globalThis.window?.HaloPrototype?.animationEffects!==false){
   const created=animationEffectCreations(this.animationBlasts,this.dispatch);this.animationEffects=created.stats;
   // A record's excludeParts (shield-break-effects.js) names what another path supplies: 'particles' = no particle plan,
   // 'sefc' = not a screen effect source.
   for(const record of created.records){const definition=this.definitions.get(record.effectTag.id);
    this.timeline.records.push({...record,definitionAvailable:!!definition,nativeParticleLayers:record.excludeParts?.includes('particles')?0:definition?.nativeParticles?.length??0,retirement:effectEventSpan(definition,record.rngKey)});}
   if(created.records.length)this.timeline.records.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
  }
  this.particlePlans=new Map();this.recordById=new Map(this.timeline.records.map(r=>[r.id,r]));
  for(const record of this.timeline.records){const definition=this.definitions.get(record.effectTag.id);if(!definition||record.excludeParts?.includes('particles'))continue;const plan=effectParticlePlan(definition,record);
   this.particlePlans.set(record.id,{...plan,layers:plan.layers.map(p=>Object.assign(timedParticleLayer(p.layer,p.delay,p.duration,p.duration),{effectInputs:p.effectInputs}))});}
  this.timelineKey={events,dispatch:this.dispatch,replay};
  // Area screen effect sources: the records above whose effect holds sefc parts, plus
  // projectile detonations (queue type 4) and melee clangs (type 26), which only this base
  // impact pass collects.
  this.screenCatalog=screenEffectCatalog(this.dispatch);
  const detonations=this.screenEffectDetonations===false?[]:detonationScreenRecords(events||[],this.dispatch).records;
  const clangs=this.screenEffectDetonations===false?[]:clangScreenRecords(events||[]).records;
  this.detonationLightDefinitions=new Map((this.dispatch.detonationLightEffects||[]).map(d=>[d.tagIndex,d]));this.detonationLightPlans=null;
  this.detonationLightRecords=this.detonationLightDefinitions.size?detonationScreenRecords(events||[],this.dispatch).records.filter(r=>this.detonationLightDefinitions.has(r.effectTag?.id)):[];
  this.screenRecords=[...this.timeline.records,...detonations,...clangs].filter(r=>this.screenCatalog.has(r.effectTag?.id)&&!r.excludeParts?.includes('sefc')).sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
  // Decal-only creations (native-decals.js): projectile detonations' type 15 material response
  // (0x8F074 -> 0x38B0CC) and the detonation effect itself (0x38AE84, decal parts exported as
  // dispatch.decalEffects). Their particles are drawn by the grenade effects, not this timeline.
  const decalEffects=new Set((this.dispatch.decalEffects||[]).map(d=>d.tagIndex)),detonationEffects=detonationScreenRecords(events||[],this.dispatch).records.filter(r=>decalEffects.has(r.effectTag?.id));
  // With the responses on the particle timeline above, native-decals.js already collects them
  // from timeline.records; listing them here too would stamp every decal twice.
  this.decalRecords=[...(this.detonationParticles?[]:responses),...detonationEffects].sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
  markEffectResourcesChanged();
 }
 // Datum point for a part of a recorded impact/detonation effect (see screen-effect-sources.js).
 // Map-space creations are unattached; type 6 creations attach to the hit object's node.
 screenEffectPlacement(record,part,context={}){
  const basis=(r,location)=>nativeSurfaceBasis(nativeSurfaceDirection(r,location));
  if(record.positionSpace==='map')return {...surfacePartPosition(record,part,basis),attached:false,ownerTrackId:null};
  if(record.eventType===6){
   const node=context.objectNodeWorld?.(record.sourceObjectId,record.node,record.key);if(!node)return {unsupported:'object-impact-node-not-posed'};
   const placed=surfacePartPosition({...record,position:new T.Vector3(...record.position).applyMatrix4(new T.Matrix4().fromArray(node)).toArray(),positionSpace:'map'},part,basis);
   return {...placed,attached:true,ownerTrackId:undefined};
  }
  return {unsupported:'area-screen-effect-position-space'};
 }
 areaScreenEffects(clock,order=Infinity,context={}){
  const datums=[],unsupported=new Set();
  for(const record of this.screenRecords||[]){
   if(record.key[0]>clock||record.key[0]===clock&&record.key[1]>order)break;
   const entry=this.screenCatalog.get(record.effectTag.id);
   if(clock>effectScreenRetirement(entry,record))continue;
   for(const d of effectScreenDatums(entry,record,clock,order,(part,r)=>this.screenEffectPlacement(r,part,context)))if(d.unsupported)unsupported.add(d.unsupported);else datums.push(d);
  }
  return {datums,unsupported:[...unsupported]};
 }
 createTimeline(events){
  const timeline=impactEffectTimeline(events||[],this.dispatch,{environmentProfile:this.environmentProfile,relevanceOrigins:null});
  if(!this.mapShotSource||!this.mapCollision){this.mapShotStats=this.mapCollision?{status:'shot-source-unavailable'}:{status:this.mapCollisionError?'collision-error':'collision-unavailable',error:this.mapCollisionError??null};return timeline;}
  const {records,stats}=mapShotImpactRecords({...this.mapShotSource,events,dispatch:this.dispatch,collision:this.mapCollision.collision,raycastNearest:this.mapCollision.raycastNearest});
  for(const record of records){const definition=this.definitions?.get(record.effectTag.id)??this.dispatch.definitions.find(d=>d.tagIndex===record.effectTag.id);
   timeline.records.push({...record,definitionAvailable:!!definition,nativeParticleLayers:definition?.nativeParticles?.length??0,retirement:effectEventSpan(definition,record.rngKey)});}
  timeline.records.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
  this.mapShotStats={status:'ready',...stats};
  return timeline;
 }
 // Type 6 (projectile_object_impact_effect) apply, halo3.dll 0x18008F878: only the
 // payload position (+0x18) is node-relative; it is transformed by the hit
 // object's node matrix object+0x138+node*0x34 (node = payload +0x3C, bounds
 // object+0x136/0x34) through 0x180120998. Direction (+0x0C) and normal (+0x24)
 // are passed to 0x18038B2A0 unchanged, i.e. already world vectors. The created
 // effects are attached to that object+node, so the node-local point is re-posed
 // by the presented node matrix every frame (same rule as NativeObjectHitScene).
 recordSupported(record,context={}){return record.positionSpace==='map'||record.eventType===6&&typeof context.objectNodeWorld==='function';}
 resolveLayer(record,definition,layerIndex,e,context={}){
  const [cameraMode=0,environment=0]=definition.layerRestrictions?.[layerIndex]??[];
  // An effect a unit's animation created (markerTrackId) belongs to that unit: its systems' camera mode is tested against
  // the presented first-person owner, as for firing effects (halo3.dll 0x222694; native-firing-scene.js firingParticleView):
  // first person only (1) needs the owner's own view, third person only (2) every other view.
  const owned=record.markerTrackId!=null,first=owned&&record.markerTrackId===context.firstPersonTrackId;
  // The effect of a first-person clip exists only in its owner's first-person view, on the presented first-person weapon's marker
  // (re-read every frame, so it follows the weapon as the game's attached effect does).
  if(record.firstPersonMarker){
   if(!first||cameraMode===2||![0,1,2,3].includes(cameraMode)||environment===2||environment===1&&!(this.environmentProfile?.complete&&this.environmentProfile.allAir))return {restricted:true};
   // The effect's own location names the marker (fp_hammer_detonation): the layer takes that marker's frame, as firing effects do.
   const markerName=definition.layerLocations?.[layerIndex]||record.markerName,marker=markerName?context.markerWorld?.(record.markerTrackId,markerName,'first',context.markerFrame):null;
   if(!marker)return {unsupportedLocation:true,reason:'first-person-effect-marker-unavailable'};
   return {matrix:marker,firstPerson:true};
  }
  const cameraBlocked=owned?![0,1,2,3].includes(cameraMode)||cameraMode===1&&!first||cameraMode===2&&first:cameraMode!==0;
  if(cameraBlocked||environment===2||environment===1&&!(this.environmentProfile?.complete&&this.environmentProfile.allAir))return {restricted:true};
  // A unit's effect whose layer location is the record's own marker (shield depleted effect at "body"): the unit's presented
  // marker frame this frame (record.attached, preview.js), else the point and X axis posed at creation.
  if(owned&&record.markerName&&definition.layerLocations?.[layerIndex]===record.markerName){
   if(record.attached?.matrix)return {matrix:new T.Matrix4().fromArray(record.attached.matrix)};
   const posed=record.strikePoint,basis=posed?.point&&posed.direction?nativeSurfaceBasis(posed.direction):null;
   if(!basis)return {unsupportedLocation:true,reason:'effect-marker-not-posed'};
   const [f,l,u]=basis,p=posed.point;return {matrix:new T.Matrix4().set(f[0],l[0],u[0],p[0],f[1],l[1],u[1],p[1],f[2],l[2],u[2],p[2],0,0,0,1)};
  }
  // A map shot hit scaled by its angle has no scale A (inputs 13/14) to reproduce; skip layers that read it.
  if(record.scaleA===null&&equipmentParticleInputs(e).some(slot=>slot===13))return {restricted:true,reason:'map-hit-layer-needs-scale-a'};
  // An effect on a map surface has no parent object: its own lightprobe, cast back along the surface normal. One on an object has that
  // object's lighting (taken as an object at the point).
  const lightDirection=record.positionSpace==='map'?record.normal??null:null;
  if(record.positionSpace!=='map'){
   const node=record.eventType===6?context.objectNodeWorld?.(record.sourceObjectId,record.node,record.key):null;
   if(!node)return {unsupportedLocation:true,reason:'object-impact-node-not-posed'};
   record={...record,position:new T.Vector3(...record.position).applyMatrix4(new T.Matrix4().fromArray(node)).toArray(),positionSpace:'map'};
  }
  const basis=nativeSurfaceBasis(nativeSurfaceDirection(record,definition.layerLocations[layerIndex]));
  if(!basis)return {unsupportedLocation:true};
  const [f,l,u]=basis,matrix=new T.Matrix4().set(f[0],l[0],u[0],record.position[0],f[1],l[1],u[1],record.position[1],f[2],l[2],u[2],record.position[2],0,0,0,1);
  return {matrix,lightDirection};
 }
 useDispatch(dispatch,textures){this.dispatch=dispatch;this.textures=textures;this.modelGeometry??=new Map();this.timelineKey=null;this.state={status:'ready',visible:0,particles:0};markEffectResourcesChanged();}
 async load(url,local){
  this.clear();const generation=++this.generation;this.dispatch=null;this.timeline=null;this.timelineKey=null;this.mapCollision=null;this.mapCollisionError=null;
  if(!url){this.state={status:'unavailable',visible:0,particles:0};return;}
  this.state={status:'loading',visible:0,particles:0};const resources=[],textures=new Map(),loader=new T.TextureLoader();
  try{
   if(!/^impact-dispatch\.json$/.test(local.scene.effects.impactDispatch))throw Error('Invalid impact dispatch path');
   const response=await fetch(url);if(!response.ok)throw Error('Impact dispatch unavailable');
   const dispatch=await response.json();if(dispatch.schema!=='halo3-impact-dispatch/v1')throw Error('Invalid impact dispatch schema');
   // Materials of struck objects that are not bipeds (meleeImpactCreations); absent from older archives.
   // Distortion particles (tools/build-distortion-particles.cjs): which warp maps are signed. Absent from older archives.
   this.distortionParticles=await (distortionParticleBundle??=fetch(new URL('./assets/native-distortion-particles.json',import.meta.url)).then(r=>r.ok?r.json():null).then(b=>b?.schema==='halo3-distortion-particles/v1'?b:null).catch(()=>null));distortionParticleTable=this.distortionParticles;
   this.meleeStruck=await (meleeStruckBundle??=fetch(new URL('./assets/melee-struck-materials.json',import.meta.url)).then(r=>r.ok?r.json():null).then(b=>b?.schema==='melee-struck-materials/v1'?b:null).catch(()=>null));
   await loadEffectTextureViews();const srgb=effectTextureSrgb(dispatch.definitions.flatMap(d=>d.nativeParticles));
   const files=new Set();for(const d of dispatch.definitions)for(const e of d.nativeParticles){files.add(e.texture);for(const t of e.shaderTextures||[])if(t)files.add(t.file);}
   const loads=await Promise.allSettled([...files].map(async file=>{if(!/^effect-\d+-\d+\.png$/.test(file))throw Error('Invalid impact texture');const u=new URL(file,local.sourceUrl);if(u.origin!==location.origin)throw Error('Impact textures must be local');const texture=await loader.loadAsync(u.href);resources.push(texture);texture.flipY=false;texture.wrapS=texture.wrapT=T.RepeatWrapping;texture.colorSpace=srgb.get(file)===false?T.NoColorSpace:T.SRGBColorSpace;textures.set(file,texture);}));
   const failed=loads.find(r=>r.status==='rejected');if(failed)throw failed.reason;
   // The map collision only adds unrecorded shot hits: a failure leaves recorded impacts intact.
   let mapCollision=null,mapCollisionError=null;
   if(dispatch.mapCollision)try{
    if(dispatch.mapCollision.file!=='collision-surfaces.bin')throw Error('Invalid map collision path');
    const u=new URL(dispatch.mapCollision.file,local.sourceUrl);if(u.origin!==location.origin)throw Error('Map collision must be local');
    const reply=await fetch(u.href);if(!reply.ok)throw Error('Map collision unavailable');
    const collision=parseMapCollision(await reply.arrayBuffer(),dispatch.mapCollision),geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.BufferAttribute(collision.positions,3));geometry.setIndex(new T.BufferAttribute(collision.indices,1));
    const mesh=new T.Mesh(geometry);mesh.userData.triangleEnabled=mapCollisionTriangleEnabled(collision);const tree=accelerateMapRaycast(mesh,T);resources.push(geometry);
    const raycaster=new T.Raycaster(),from=new T.Vector3(),toward=new T.Vector3(),hits=[];
    mapCollision={collision,mesh,tree,raycastNearest:(origin,direction,far)=>{raycaster.set(from.fromArray(origin),toward.fromArray(direction));raycaster.near=0;raycaster.far=far;hits.length=0;mesh.raycast(raycaster,hits);const h=hits[0];return h?{distance:h.distance,triangle:h.faceIndex}:null;}};
   }catch(error){mapCollisionError=error.message;}
   if(generation!==this.generation){for(const r of resources)r.dispose();return;}
   this.mapCollision=mapCollision;this.mapCollisionError=mapCollisionError;
   this.resources=resources;this.modelGeometry=new Map();this.useDispatch(dispatch,Object.fromEntries(textures));this.refresh?.();
  }catch(error){for(const r of resources)r.dispose();if(generation===this.generation)this.state={status:'error',error:error.message,visible:0,particles:0};}
 }
 particleGeometry(e){let geometry=this.modelGeometry.get(e.model.tagIndex);if(!geometry){const part=e.model.parts[0];geometry=modelVertexAttributes(new T.BufferGeometry(),unpack(part.vertices,Float32Array));geometry.setIndex(new T.BufferAttribute(unpack(part.indices,Uint32Array),1));this.modelGeometry.set(e.model.tagIndex,geometry);this.resources.push(geometry);}return geometry;}
 update(clock,order=Infinity,context={}){
  if(this.state.status!=='ready'||!this.timeline)return this.state;
  // Return particles of records that certainly emit nothing at this clock before any
  // acquisition, so a seek reuses them instead of transiently growing the pool.
  this.syncParticleMode();const rows=this.rowMode,rowOrigin=new T.Vector3();
  for(const [key,item]of this.instances){const record=this.recordById?.get(key),end=record&&this.recordEndAge(record);
   if(!record||end===null)continue;const age=(clock-record.key[0])/60;
   if(record.key[0]>clock||record.key[0]===clock&&record.key[1]>order||age>=end){this.releaseItem(item);this.instances.delete(key);}}
  const active=new Set(),diagnostics=new Set();let particles=0,visible=0,approximate=0,objectRelative=0,unsupportedLocations=0,restricted=0,rowSystems=0;
  for(const record of this.timeline.records){
   if(record.key[0]>clock||record.key[0]===clock&&record.key[1]>order)break;
   const definition=this.definitions.get(record.effectTag.id);if(!definition?.nativeParticles.length||record.excludeParts?.includes('particles'))continue;
   // Type 6 positions are object/node relative (0x120998); no accepted node matrix yet.
   if(!this.recordSupported(record,context)){objectRelative++;continue;}
   const age=(clock-record.key[0])/60,plan=this.particlePlans.get(record.id);let item=this.instances.get(record.id),index=0,alive=0;
   for(const reason of plan.unresolved)diagnostics.add(reason);
   // Every layer of an expired record fails its own end-age test below, with no
   // other effect; the expired item was already released above.
   const recordEnd=this.recordEndAge(record);if(recordEnd!==null&&age>=recordEnd&&!item)continue;
   for(const [layerIndex,e]of plan.layers.entries()){
    const life=this.layerLife(plan,record,layerIndex,e),seed=life.seed;
    if(age<e.delay)continue;
    if(life.error){diagnostics.add(e.source+': '+life.error.message);continue;}
    if(age>=life.end)continue;
    // Distortion layers reach the native view as sprite rows flagged for the host's distortion buffer (native-view-objects.js
    // PARTICLE_FLAG.distortion; NativeRenderer DrawDistortion): never colour. Without row systems, a model distortion layer or an
    // unlisted particle they stay out.
    const warp=distortionOnly(e)?this.spriteDistortion(e):null;
    if(distortionOnly(e)&&!(warp&&rows&&!e.model)){diagnostics.add('Native impact distortion composition unavailable');continue;}
    const placement=this.resolveLayer(record,definition,layerIndex,e,context);
    if(placement.reason)diagnostics.add(placement.reason);
    if(placement.restricted){restricted++;continue;}
    if(!placement.matrix){unsupportedLocations++;continue;}
    const copies=placement.matrices??[placement.matrix];let modelRows=null;
    for(const [copy,matrix]of copies.entries()){
    const m=matrix.multiply(new T.Matrix4().fromArray(e.basis));
    // World particles keep the frame they were born in; placement.birthFrame(born, copy) when that is not this picture's (firing effects).
    const world=e.coordinateSystem===0?worldTransform(placement.birthFrame?born=>placement.birthFrame(born,copy)??m:()=>m,context.particleSegment):null;
    let samples;try{samples=equipmentParticles(e,age,this.copySeed(record,layerIndex,copy,seed),world);}catch(error){diagnostics.add(e.source+': '+error.message);continue;}
    if(!samples.length)continue;
    const tint=layerLightmapTint(record,e,[m.elements[12],m.elements[13],m.elements[14]],placement.lightDirection??null);
    if(tint)for(const p of samples)p.color=p.color.map((v,j)=>v*tint[j]);
    if(!item){item={root:new T.Group(),sprites:[]};this.group.add(item.root);this.instances.set(record.id,item);}
    if(rows&&!e.model){
     const key=systemKey(e),lit=(e.shaderOptions?.[3]||0)>0;item.rowSystems??=new Map();let system=item.rowSystems.get(key);
     if(!system){system=new ParticleRowSystem(e,this.textures,{lit});item.rowSystems.set(key,system);item.root.add(system.mesh);
      // A distortion carrier: its rows go to the host only; the browser never draws the offset map as colour.
      if(warp){system.distortion=warp;system.material.visible=false;}}
     if(!system.begun){const sort=particleSortInputs(e,definition.path??null);if(!sort.resolved)diagnostics.add('particle-sort-inputs-unresolved: '+e.source);
      rowOrigin.setFromMatrixPosition(m);system.begin(rowOrigin.toArray(),sort);system.begun=true;
      system.hideWithActor=Number.isInteger(record.hideWithActor)?record.hideWithActor:null;system.hideInMain=record.hideInMain===true;
      // An effect on an actor's body node: a view in first person on that actor draws it as a first-person particle (no near fade).
      system.firstPersonActor=Number.isInteger(record.attachment?.trackId)?record.attachment.trackId:null;
      // On the body of the player this single view is in first person on: a first-person particle, drawn in the foreground
      // pass (over the weapon where nearer; MCC Heretic 5264-5270 draws the shield arcs across the scope).
      system.mesh.userData.nativeOwnBodyParticle=system.firstPersonActor!==null&&system.firstPersonActor===(context.ownBodyFirstPersonTrackId??null);
      system.mesh.userData.nativeFirstPersonParticle=!!placement.firstPerson;system.mesh.userData.nativeFirstPerson=!!placement.firstPerson;
      if(lit){const sh=placement.lighting??effectLighting([m.elements[12],m.elements[13],m.elements[14]],placement.lightDirection??null);
       system.setLighting(sh);if(!sh)diagnostics.add('particle-effect-lightprobe-unresolved');}}
     for(const p of samples){if(p.unrendered||!p.position.every(Number.isFinite))continue;
      if(!world){const position=new T.Vector3(...p.position).applyMatrix4(m);p.position=position.toArray();if(p.axis)p.axis=new T.Vector3(...p.axis).applyMatrix3(new T.Matrix3().setFromMatrix4(m)).toArray();}
      system.push(p,e,clock);alive++;
      if(e.appearanceFlags&4096&&!system.material.userData.nativeUniforms.nativeDepthAvailable.value)diagnostics.add('Native soft depth fade requires the shared depth capture');
     }
     continue;
    }
    // Particle-model layers (debris chunks: e.model) also go to the native view as model rows (particle-rows.js ModelRowCollector,
    // host ModelVS over the model as a section 1 geometry), one collector per layer of this record, as equipment-scene.js does.
    // The browser keeps drawing its meshes; the capture skips them ('particle model').
    if(e.model){item.modelRows??=new Map();modelRows=item.modelRows.get(layerIndex);
     if(!modelRows){modelRows=new ModelRowCollector(e,item.root,this.particleGeometry(e),{fade:equipmentModelFade(e),edgeFade:!!(e.appearanceFlags&128),doubleSided:!!(e.appearanceFlags&512)});item.modelRows.set(layerIndex,modelRows);}
     if(!modelRows.begun){rowOrigin.setFromMatrixPosition(m);modelRows.begin(rowOrigin.toArray(),particleSortInputs(e,definition.path??null));modelRows.begun=true;}}
    for(const p of samples){if(p.unrendered||!p.position.every(Number.isFinite))continue;
     let sprite=item.sprites[index];if(sprite&&sprite.userData.layerIndex!==layerIndex){this.releaseParticle(sprite);sprite=null;}
     if(!sprite){sprite=this.acquireParticle(e);sprite.userData.layerIndex=layerIndex;item.sprites[index]=sprite;item.root.add(sprite);}
     index++;alive++;sprite.visible=true;
     sprite.userData.nativeFirstPersonParticle=!!placement.firstPerson;
     sprite.userData.nativeFirstPerson=!!placement.firstPerson;
     const frame=e.frames[p.frameIndex]||[0,0,1,1],uniforms=sprite.material.userData.nativeUniforms;
     uniforms.nativeFrame.value.fromArray(frame);uniforms.nativeFrameNext.value.fromArray(e.frames[(p.frameIndex+1)%e.frames.length]||frame);uniforms.nativeFrameBlend.value=e.shaderOptions?.[8]&&!(e.animationFlags&4)?p.frameBlend:0;
     uniforms.nativeMirror.value.set(p.mirrorU?1:0,p.mirrorV?1:0);uniforms.nativePaletteV.value=p.palette;uniforms.nativeBlackPoint.value=p.blackPoint;uniforms.nativeScroll.value.set((e.uvScroll?.[0]||0)*clock/60,(e.uvScroll?.[1]||0)*clock/60);
     const position=new T.Vector3(...p.position);if(!world){position.applyMatrix4(m);if(p.axis)p.axis=new T.Vector3(...p.axis).applyMatrix3(new T.Matrix3().setFromMatrix4(m)).toArray();}sprite.position.copy(position);
     if(e.model){const at=sprite.position,emitter=(world&&placement.birthFrame?.(elapsedBirth(e,age,p),copy)||m).elements;sprite.matrixAutoUpdate=false;poseModelParticle(sprite,e,p,emitter,[at.x,at.y,at.z]);}
     else{const bounds=e.spriteBounds?.[0]||[-1,-1,2,2];sprite.center.set(-bounds[0]/bounds[2],-bounds[1]/bounds[3]);sprite.scale.set(p.size*bounds[2]*p.aspect,p.size*bounds[3],1);sprite.material.rotation=p.rotation;}
     sprite.material.color.setRGB(...p.color);sprite.material.opacity=Math.max(0,Math.min(1,p.alpha));
     // particle_render lighting (rmdf option 1 per_pixel_ravi_order_3, 2 per_vertex_ravi_order_0).
     // The parent object's lighting when the placement has it, else the effect's own record (native-particle-tint.js effectLighting).
     const lit=sprite.material.userData.nativeLighting||0;
     if(lit){const sh=placement.lighting??effectLighting([m.elements[12],m.elements[13],m.elements[14]],placement.lightDirection??null);
      if(sh){uniforms.nativeLightingSH.value.set(sh);uniforms.nativeLightingEnabled.value=1;}
      else{uniforms.nativeLightingEnabled.value=0;diagnostics.add('particle-effect-lightprobe-unresolved');}}
     if(e.appearanceFlags&4096&&!uniforms.nativeDepthAvailable.value)diagnostics.add('Native soft depth fade requires the shared depth capture');
     if(modelRows)modelRows.push(sprite,sprite.material);
    }
    }
   }
   if(item){for(let i=index;i<item.sprites.length;i++)this.releaseParticle(item.sprites[i]);item.sprites.length=index;
    for(const rows of item.modelRows?.values()||[]){if(!rows.begun)rows.count=0;rows.begun=false;rows.end();}
    for(const system of item.rowSystems?.values()||[]){if(!system.begun)system.count=0;system.begun=false;system.end();if(system.count)rowSystems++;}
    if(alive){active.add(record.id);visible++;particles+=alive;if(record.approximate)approximate++;this.recordVisible?.(record,context);}}
  }
  for(const [key,item]of this.instances)if(!active.has(key)){this.releaseItem(item);this.instances.delete(key);}
  const screen=this.areaScreenEffects(clock,order,context);
  return this.state={status:'ready',visible,particles,rowSystems,particleRows:rows,approximate,mapShots:this.mapShotStats??null,melee:this.meleeImpacts??null,animationEffects:this.animationEffects??null,detonationParticles:this.detonationParticles===true,screenEffects:screen.datums,screenEffectUnsupported:screen.unsupported,objectRelativeSkipped:objectRelative,unsupportedLocations,restrictedLayersSkipped:restricted,records:this.timeline.records.length,
   rejected:this.timeline.rejected.length,unresolved:this.timeline.unresolved,eventTiming:'native-event-table+C2-hash',effectScales:'recorded-property-inputs-13-14',retirement:'emission-window-and-particle-lifespan',diagnostics:[...diagnostics],clock,order};
 }
 // Drop live particles but keep loaded textures (native-strict mode, seek reset).
 hide(){for(const item of this.instances.values())this.releaseItem(item);this.instances.clear();return {...this.state,visible:0,particles:0,screenEffects:[],hidden:true};}
 clear(){this.hide();this.disposePool();for(const r of this.resources)r.dispose();this.resources=[];this.modelGeometry?.clear();}
 dispose(){this.generation++;this.clear();this.dispatch=null;this.timeline=null;this.state={status:'disposed',visible:0,particles:0};this.group.removeFromParent();}
}
