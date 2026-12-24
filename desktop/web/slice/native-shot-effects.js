import * as T from './three.module.js';
import {markEffectResourcesChanged} from './particle-resource-identity.js';
import {updateEffectGeometry} from './dynamic-effect-geometry.js';
import './native-particle-functions.js';
import {contrailBasis,contrailUv,contrailSection} from './native-contrail-geometry.js';
import {NativeBeamEffects} from './native-beam-effects.js';
import {registerEffectOwner,EFFECT_KIND,EFFECT_CONTRACT,viewEffects} from './native-effect-meshes.js';
import {recordedBeamStates} from './recorded-beam-state.js';
import {contrailPropertyEligibility,nativeTracerEligibility} from './contrail-input-eligibility.js';
import {contrailShotCadence} from './contrail-shot-cadence.js';
import {contrailOrigin,recordedHitSegment} from './native-projectile-origin.js';
const Native=globalThis.HaloNativeFunctions;
// Time buckets (12-11): the film's shots and recorded paths, each listed in every 120-tick bucket its contrails can be alive in, in
// film order. A frame visits one bucket instead of every shot and path of the film; the per-item checks below still decide, so the
// visited set and its order are those of the full walk.
const BUCKET=120;
function timeBuckets(count,interval){const buckets=new Map();for(let n=0;n<count;n++){const span=interval(n);if(!span)continue;const lo=Math.floor(span[0]/BUCKET),hi=Math.floor(span[1]/BUCKET);if(!(hi-lo<1e6))return null;for(let b=lo;b<=hi;b++){let list=buckets.get(b);if(!list)buckets.set(b,list=[]);list.push(n);}}return buckets;}
const NO_ITEMS=[];
// Length of a recorded path up to each point (sum over the segments the contrail draws, in path order), kept per path: decoded
// paths never change. ordered: the points' ticks never go back, so the segments of a time span can be found directly.
const pathLengths=new WeakMap();
const pathSegment=(a,b)=>!(a[7]||b[7]||b[0]<=a[0]||b[0]-a[0]>15);
function pathLength(positions){
 let path=pathLengths.get(positions);if(path&&path.before.length===positions.length)return path;
 const before=new Float64Array(positions.length);let length=0,ordered=true;
 for(let i=1;i<positions.length;i++){const a=positions[i-1],b=positions[i];before[i]=length;if(!(b[0]>=a[0]))ordered=false;if(pathSegment(a,b))length+=Math.hypot(b[3]-a[3],b[4]-a[4],b[5]-a[5]);}
 path={before,ordered};pathLengths.set(positions,path);return path;
}
// First segment (index of its end point) that ends after the tick.
function firstSegmentAfter(positions,tick){let lo=1,hi=positions.length;while(lo<hi){const mid=(lo+hi)>>>1;if(positions[mid][0]>tick)hi=mid;else lo=mid+1;}return lo;}
// The contrail key of a shot's layer, built once per shot (decoded shots never change).
const shotLayerIds=new WeakMap();
function shotLayerId(shot,layerIndex){let ids=shotLayerIds.get(shot);if(!ids)shotLayerIds.set(shot,ids=[]);
 return ids[layerIndex]??='shot:'+JSON.stringify([shot.lifetime,shot.weaponTagIndex,shot.barrel||0,shot.clock,shot.order,layerIndex]);}
// Effects move step 3 (12-11): in the host view the host builds the ribbon vertices (NlContrails.cs) from one f64 record per contrail:
// 0-2 origin, 3-5 unit direction, 6 distance, 7 path offset, 8-10 eye, 11 size, 12 cos, 13 sin, 14-16 colour x intensity, 17 alpha,
// 18 edge alpha, 19 time, 20 segments, 21 strips, 22 shape (0 other, 1 aligned ribbon, 2 cross, 3 ngon), 23 sides, 24-25 tiling,
// 26-27 scroll, 28 origin faded, 29 cutoff, 30 range, 31 0, then per ngon corner k (0..sides) {shift x, shift y, uv offset}.
// HaloPrototype.hostContrails=false keeps the browser vertices; hostContrailCheck=true sends both (the host compares).
const CONTRAIL_WORDS=32,ngonTables=new Map();let contrailRevision=0;
function ngonTable(sides){let t=ngonTables.get(sides);if(!t){t=[];for(let k=0;k<=sides;k++){const {shift,uvOffset}=contrailSection('Ngon',sides,k,0);t.push(shift[0],shift[1],uvOffset);}ngonTables.set(sides,t);}return t;}

// Instantaneous source contrails decorate a firing ray; they are not bullet bodies.
export class NativeShotEffects {
 constructor(scene){this.group=new T.Group();scene.add(this.group);this.instances=new Map();this.phases=new WeakMap();this.nativeStarts=new WeakMap();this.nativeHits=new WeakMap();this.materialPools=new Map();this.idleMaterials=0;this.beams=new NativeBeamEffects(this.group);registerEffectOwner(this);}
 // Native view (native-effect-meshes.js): the contrail and beam meshes of the presented tick.
 nativeEffectMeshes(out){for(const item of this.instances.values())out.push(item.program?{geometry:item.programCheck?item.geometry:null,key:item.geometry,material:item.material,root:item.mesh,program:item.program,vertexCount:item.programCount,revision:item.programCheck?undefined:item.programRevision}:{geometry:item.geometry,material:item.material,root:item.mesh});for(const item of this.beams.instances.values())out.push({geometry:item.geometry,material:item.material,root:item.mesh});}
 // Contrail start of a shot with a native firing ray: the barrel depth comes from a presented
 // third-person weapon (barrelDepth, set by the slice). A start taken from another frame or actor
 // is replaced once the shooter is presented holding the fired weapon; that one is kept.
 nativeContrailStart(shot){
  const start=this.nativeStarts.get(shot);if(start?.source==='shooter-presented'&&start.final)return start;
  const presented=this.shotRay?.(shot)??{ray:shot.nativeRay,final:true};
  // Only the eye can still improve (the shooter's simulated position): nothing to measure until it has.
  if(start?.source==='shooter-presented'&&!presented.final)return start;
  const depth=this.barrelDepth?.(shot);
  if(!depth||!Number.isFinite(depth.depth)||start&&depth.source!=='shooter-presented'&&!(presented.final&&!start.final))return start??null;
  const clip=this.clipRay?(o,d,m)=>this.clipRay(new T.Vector3(...o),new T.Vector3(...d),m):null,{origin,clamped}=contrailOrigin(presented.ray,depth.depth,clip);
  const next={origin,clamped,final:presented.final,depth:depth.depth,poseClock:depth.poseClock,source:depth.source??null};this.nativeStarts.set(shot,next);return next;
 }
 // A recorded hit record aims the projectile at its point (0x1803695E7): the trail runs from the
 // start to that point. The point (recordedHitPoint, set by the slice) is kept once resolved.
 nativeHitSegment(shot,origin){
  let hit=this.nativeHits.get(shot);
  if(!hit){hit=this.recordedHitPoint?.(shot);if(!hit?.point)return null;this.nativeHits.set(shot,hit);}
  return recordedHitSegment(origin,hit.point);
 }
 setAssets(data,textures,weaponTags,clipRay){
  const changed=this.data!==data||this.textures!==textures;if(this.data&&changed)this.clear();Object.assign(this,{data,textures,weaponTags,clipRay});
  if(changed){
   this.warmup=new T.Group();this.warmup.visible=false;this.warmup.userData.nativeEffectPreparation=true;this.group.add(this.warmup);markEffectResourcesChanged();
   const layers=new Set([...Object.values(data.projectiles||{}).flatMap(p=>p.contrails||[]),...Object.values(data.weapons||{}).flatMap(w=>(w.barrels||[]).flatMap(b=>b.contrails||[]))]);
   for(const layer of layers){const geometry=new T.BufferGeometry();for(const [name,size]of [['position',3],['color',4],['uv',2]])geometry.setAttribute(name,new T.Float32BufferAttribute(new Float32Array(size*3),size));this.warmup.add(new T.Mesh(geometry,this.createMaterial(layer)));}
  }
  const sentinelWeapons=Object.entries(data?.weapons||{}).filter(([name,weapon])=>name.endsWith('sentinel_gun\\sentinel_gun')&&weapon.barrels?.[0]?.firingRoutes?.some(route=>route.primary?.beamIds?.length));
  const sentinelTags=sentinelWeapons.map(([,weapon])=>weapon.weaponTagIndex);
  const sentinelSpew=Object.fromEntries(sentinelWeapons.map(([,weapon])=>[weapon.weaponTagIndex,{
   roundsPerSecond:weapon.barrels?.[0]?.firing?.RoundsPerSecond?.Lower}]));
  this.sentinelTimeline=sentinelTags.length&&(window.HaloHost||window.parent).HaloSentinelInputState&&(window.HaloHost||window.parent).HALO_REPLAY
   ?(window.HaloHost||window.parent).HaloSentinelInputState.create((window.HaloHost||window.parent).HALO_REPLAY,sentinelTags,undefined,sentinelSpew):null;
  this.beams.setAssets(data,textures);this.beams.setStateProvider(context=>recordedBeamStates({...context,laserTimeline:this.laserTimeline,sentinelTimeline:this.sentinelTimeline},this.data,this.weaponTags,this.clipRay));this.beams.reconstructed=true;
 }
 createMaterial(layer){
  const material=new T.MeshBasicMaterial({map:this.textures[layer.texture],vertexColors:true,transparent:true,opacity:1,depthTest:true,depthWrite:false,toneMapped:false,side:T.DoubleSide,forceSinglePass:![3,5].includes(layer.blend),blending:T.CustomBlending,premultipliedAlpha:layer.blend===5,blendSrc:[1,5].includes(layer.blend)?T.OneFactor:T.SrcAlphaFactor,blendDst:[3,5].includes(layer.blend)?T.OneMinusSrcAlphaFactor:T.OneFactor});
     const bindings=layer.shaderTextures||[],albedo=layer.shaderOptions?.[0]||0,uniforms={nativePalette:{value:this.textures[bindings[1]?.file]||this.textures[layer.texture]},nativeAlpha:{value:this.textures[bindings[2]?.file]||this.textures[layer.texture]},nativePaletteV:{value:0},nativeBlackPoint:{value:0}};material.userData.nativeContrailUniforms=uniforms;
     material.onBeforeCompile=shader=>{Object.assign(shader.uniforms,uniforms);shader.fragmentShader='uniform sampler2D nativePalette,nativeAlpha;uniform float nativePaletteV,nativeBlackPoint;\n'+shader.fragmentShader;shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`vec4 nativeTexel=texture2D(map,vMapUv);
${albedo===1||albedo===2?'nativeTexel=texture2D(nativePalette,vec2(nativeTexel.r,nativePaletteV));':''}
${albedo===2?'nativeTexel.a=texture2D(nativeAlpha,vMapUv).a;':''}
${layer.shaderOptions?.[2]?'float bp=min(.99999,max(0.,nativeBlackPoint)),mp=(bp+1.)*.5;nativeTexel.a=mp*clamp((nativeTexel.a-bp)/(mp-bp),0.,1.)+clamp(nativeTexel.a-mp,0.,1.);':''}
diffuseColor*=nativeTexel;`);};material.customProgramCacheKey=()=>`native-contrail-${albedo}-${layer.shaderOptions?.[2]||0}`;
  Object.defineProperty(material.userData,'nativeContrailSource',{value:{kind:'contrail',layer,textures:this.textures,material}});
  // The host's reading of this material (native-effect-meshes.js): scene radiance 'emissive' (a contrail source), double-sided,
  // two passes for the alpha / pre-multiplied blends (three's non-single-pass transparent), colour factors on alpha.
  material.userData.nativeEffect={kind:EFFECT_KIND.contrail,albedo,base:this.textures[layer.texture],palette:uniforms.nativePalette.value,alpha:uniforms.nativeAlpha.value,blackPoint:!!layer.shaderOptions?.[2],premultiplied:layer.blend===5,side:2,twoPass:[3,5].includes(layer.blend),src:material.blendSrc,dst:material.blendDst,srcAlpha:null,dstAlpha:null,contract:EFFECT_CONTRACT.emissive,fadeMode:0,uniforms:{get paletteV(){return uniforms.nativePaletteV.value;},get blackPoint(){return uniforms.nativeBlackPoint.value;}}};
  return material;
 }
 acquireMaterial(layer){const idle=this.materialPools.get(layer);if(!idle?.length)return null;this.idleMaterials--;return idle.pop();}
 // Idle materials are kept for the next burst: a new one costs three a program lookup and uniforms on its first use, and a disposed
 // one voids the readiness gate's shortcut. (4 a layer, 64 in all, until 12-21: a fight made and disposed them all the time; HaloPrototype.effectMaterialPool=false restores that.)
 releaseMaterial(layer,material){let idle=this.materialPools.get(layer);const small=window.HaloPrototype?.effectMaterialPool===false;if(this.idleMaterials>=(small?64:2048)||(idle?.length||0)>=(small?4:256)){material.dispose();return;}if(!idle){idle=[];this.materialPools.set(layer,idle);}idle.push(material);this.idleMaterials++;}
 clear(){if(this.warmup)markEffectResourcesChanged();for(const item of this.instances.values()){item.geometry.dispose();item.material.dispose();this.group.remove(item.mesh);}this.instances.clear();for(const mesh of this.warmup?.children||[]){mesh.geometry.dispose();mesh.material.dispose();}this.warmup?.removeFromParent();this.warmup=null;this.beams.clear();for(const idle of this.materialPools.values())for(const material of idle)material.dispose();this.materialPools.clear();this.idleMaterials=0;this.phases=new WeakMap();this.nativeStarts=new WeakMap();this.nativeHits=new WeakMap();}
 setBeamStateProvider(provider){this.beams.setStateProvider(provider);this.beams.reconstructed=false;}
 remove(key,item){item.geometry.dispose();this.releaseMaterial(item.layer,item.material);this.group.remove(item.mesh);this.instances.delete(key);}
 // The paths to visit this tick: the decoded film paths (tracks.replay, immutable) from their time bucket, then every other path
 // (local paths, rebuilt per tick). Null: walk all.
 trackBuckets(tracks,projectileTags,clock){
  const replay=tracks?.replay;if(!Array.isArray(replay)||tracks.replayCount!==replay.length)return null;
  let index=this.trackIndex;
  if(!index||index.replay!==replay||index.length!==replay.length||index.data!==this.data||index.tags!==projectileTags){
   // Alive from its start tick until its last point plus its longest trail life; the start, last point and barrel are read again below.
   const buckets=timeBuckets(replay.length,n=>{const t=replay[n],barrel=this.data?.projectiles?.[projectileTags?.[t.tagIndex]],last=t.positions?.[t.positions.length-1];
    if(!barrel||barrel.instantaneous||!last||!barrel.contrails?.length)return null;const life=Math.max(...barrel.contrails.map(layer=>layer.life));
    return Number.isFinite(t.start?.[0])&&Number.isFinite(last[0])&&Number.isFinite(life)?[t.start[0],Math.max(t.start[0],last[0]+60*life)]:[-Infinity,Infinity];});
   index=this.trackIndex={replay,length:replay.length,data:this.data,tags:projectileTags,buckets,list:[]};
  }
  if(!index.buckets)return null;
  const list=index.list;list.length=0;list.recorded=0;for(const n of index.buckets.get(Math.floor(clock/BUCKET))||NO_ITEMS)list.push(replay[n]);
  list.recorded=list.length;
  for(let n=replay.length;n<tracks.length;n++)list.push(tracks[n]);return list;
 }
 update(shots,clock,order,camera,tracks,projectileTags,firstPersonLifetime=null,firstPersonMuzzle=null){
  // Check (HaloPrototype.shotIndexCheck): the full walk and the indexed walk name the same contrails in the same order.
  if(window.HaloPrototype?.shotIndexCheck===true&&!this.checking){this.checking=true;try{
   this.forceFull=true;this.update(shots,clock,order,camera,tracks,projectileTags,firstPersonLifetime,firstPersonMuzzle);const full=this.commandIds;this.forceFull=false;
   const result=this.update(shots,clock,order,camera,tracks,projectileTags,firstPersonLifetime,firstPersonMuzzle),fast=this.commandIds;
   const c=window.haloShotIndexCheck??={frames:0,commands:0,differ:0,sample:null};c.frames++;c.commands+=full.length;if(full.length!==fast.length||full.some((id,n)=>id!==fast[n])){c.differ++;c.sample??={clock,full:full.slice(0,8),fast:fast.slice(0,8)};}
   return result;}finally{this.checking=false;this.forceFull=false;}}
  const active=new Set();let visible=0,recorded=0,approximate=0,firstPersonVisible=0,nativeOrigins=0,pendingDepth=0,hitEnds=0;const commands=[],inputDiagnostics=[],depthSources={};
  // Replay shot arrays are immutable after decoding. Cache the lifetime barrel
  // ordinals, including invisible rounds, so seek/reverse retains tracer phase.
  let sequence=shots&&this.phases.get(shots);
  if(shots&&(!sequence||sequence.length!==shots.length||sequence.data!==this.data||sequence.tags!==this.weaponTags)){
   const phases=new Map(),entries=[];let maximumLife=0;
   for(const shot of shots){const key=shot.lifetime+':'+shot.weaponTagIndex+':'+(shot.barrel||0),ordinal=phases.get(key)||0;phases.set(key,ordinal+1);
    const barrel=this.data?.weapons[this.weaponTags?.[shot.weaponTagIndex]]?.barrels[shot.barrel||0];
    if(!barrel?.instantaneous||!shot.origin||!shot.direction)continue;
    const cadence=contrailShotCadence(this.data,barrel);if(ordinal%cadence.interval!==cadence.interval-1)continue;
    maximumLife=Math.max(maximumLife,...barrel.contrails.map(layer=>layer.life));entries.push({shot,barrel,cadence});
   }
   // Alive while 0<=age<maximumLife: clock in [shot.clock, shot.clock+60*maximumLife).
   const buckets=timeBuckets(entries.length,n=>Number.isFinite(entries[n].shot.clock)?[entries[n].shot.clock,entries[n].shot.clock+60*maximumLife]:null);
   sequence={length:shots.length,data:this.data,tags:this.weaponTags,entries,maximumLife,buckets,finite:entries.every(e=>Number.isFinite(e.shot.clock))};this.phases.set(shots,sequence);
  }
  const fullWalk=window.HaloPrototype?.shotIndexOff===true||this.forceFull===true;
  const live=!fullWalk&&sequence?.buckets&&sequence.finite?(sequence.buckets.get(Math.floor(clock/BUCKET))||NO_ITEMS):null;
  for(let k=0,n=live?live.length:sequence?.entries.length||0;k<n;k++){const {shot,barrel,cadence}=sequence.entries[live?live[k]:k];
   const age=(clock-shot.clock)/60;if(age<0||age>=sequence.maximumLife||shot.clock===clock&&shot.order>order)continue;
   // A native firing ray starts at its fires-from-camera origin in every view; the
   // first-person muzzle substitute applies only to shots without one.
   let start=null,segment=null;
   if(shot.nativeRay){if(!barrel.contrails.some(layer=>age<layer.life))continue;start=this.nativeContrailStart(shot);if(!start){pendingDepth++;continue;}nativeOrigins++;depthSources[start.source]=(depthSources[start.source]||0)+1;
    segment=this.nativeHitSegment(shot,start.origin);if(segment)hitEnds++;}
   // Unverified definitions still estimate phase from the first recorded round.
   // Verified projectile attachments need no tracer-counter phase for emission.
   for(const [layerIndex,layer]of barrel.contrails.entries()){
    if(age>=layer.life)continue;
    // Ownership does not depend on origin provenance. Resolving a native ray
    // must not silently disable the existing first-person visibility fallback.
    // Keep the native origin below; only unresolved rays use the muzzle.
    const firstPerson=shot.lifetime===firstPersonLifetime;
    // Reconstructed shots from separate lifetimes may share a film tick/order.
    commands.push({id:shotLayerId(shot,layerIndex),layer,barrel,age,origin:start?.origin??(firstPerson&&firstPersonMuzzle||shot.origin),direction:segment?.direction??shot.direction,distance:segment?.distance,approximate:shot.approximate,firstPerson,emissionCadence:cadence.source});
   }
  }
  const P=(window.HaloHost||window.parent).HaloPlayback;
  const trackList=fullWalk?null:this.trackBuckets(tracks,projectileTags,clock);
  for(let k=0,n=trackList?trackList.length:tracks?.length||0;k<n;k++){const track=trackList?trackList[k]:tracks[k];
   const barrel=this.data?.projectiles?.[projectileTags?.[track.tagIndex]];if(!barrel||barrel.instantaneous||!P.beforeOrAt(track.start,clock,order))continue;
   // No recorded segment can contribute after its final point plus the longest
   // authored trail lifetime. Avoid walking all expired film paths every frame.
   const lastPoint=track.positions[track.positions.length-1];
   if(!lastPoint||!barrel.contrails.some(layer=>lastPoint[0]>clock-layer.life*60))continue;
   // A recorded path visits only the segments alive now; every other path (and one whose ticks go back) is walked from its start.
   const path=trackList&&k<trackList.recorded&&window.HaloPrototype?.contrailPathIndex!==false?pathLength(track.positions):null,indexed=path?.ordered===true;
   const trackKey='track:'+track.datum+':'+track.start.join(':')+':';
   for(const [layerIndex,layer]of barrel.contrails.entries()){if(lastPoint[0]<=clock-layer.life*60)continue;const layerKey=trackKey+layerIndex+':';let length=0;for(let i=indexed?firstSegmentAfter(track.positions,clock-layer.life*60):1;i<track.positions.length;i++){
    const a=track.positions[i-1],b=track.positions[i];if(indexed&&a[0]>=clock)break;if(!pathSegment(a,b))continue;
    const segmentLength=Math.hypot(b[3]-a[3],b[4]-a[4],b[5]-a[5]),offset=indexed?path.before[i]:length;length+=segmentLength;
    const lo=Math.max(a[0],clock-layer.life*60),hi=Math.min(b[0],clock,track.end?.[0]??clock);if(hi<=lo||hi===b[0]&&!P.beforeOrAt(b,clock,order))continue;
    // Do not connect through an attachment transition or extrapolate missing film deltas.
    if((track.transitions||[]).some(t=>t[0]>=a[0]&&t[0]<=b[0]))continue;
    const origin=a.slice(3,6).map((v,j)=>v+(b[j+3]-v)*(lo-a[0])/(b[0]-a[0])),end=a.slice(3,6).map((v,j)=>v+(b[j+3]-v)*(hi-a[0])/(b[0]-a[0])),direction=end.map((v,j)=>v-origin[j]),distance=Math.hypot(...direction);if(distance<1e-8)continue;
    commands.push({id:layerKey+i,layer,barrel,age:(clock-(lo+hi)/2)/60,origin,direction,distance,pathOffset:offset+segmentLength*(lo-a[0])/(b[0]-a[0]),recorded:!track.reconstructed,approximate:!!track.reconstructed});
   }}
  }
  if(this.checking)this.commandIds=commands.map(c=>c.id);
  const cameraBasis=(window.HaloHost||window.parent).HaloRenderer.basis(camera),view=new T.Vector3(cameraBasis[2],cameraBasis[5],cameraBasis[8]),normalizedView=view.clone().normalize(),eye=new T.Vector3(...(camera.center||[0,0,0])).addScaledVector(view,camera.safeDistance??camera.distance??0);
  // Nothing reads the per-trail input report in the viewer: HaloPrototype.contrailInputDiagnostics=true builds it (12-17: a report per
  // trail per draw was the largest allocation of a fight, and the state copied to the page carried it).
  const report=window.HaloPrototype?.contrailInputDiagnostics===true,inputs=this.contrailInputs??=new Array(16),value=j=>Native.evaluateProperty(valueGpu,j,inputs);let valueGpu=null;
  for(const command of commands){
    const {id,layer,barrel,age}=command;active.add(id);if(command.recorded)recorded++;else visible++;if(command.approximate)approximate++;
    let item=this.instances.get(id);
    // Additive blending is order-independent: submit both faces once. Keep the
    // existing two-pass ordering for alpha/premultiplied blends.
    if(!item){const geometry=new T.BufferGeometry();let material=this.acquireMaterial(layer);if(!material){material=this.createMaterial(layer);}
     const mesh=new T.Mesh(geometry,material);mesh.frustumCulled=false;item={geometry,material,mesh,layer};this.instances.set(id,item);this.group.add(mesh);
    }
    inputs.fill(.5);valueGpu=layer.gpu;inputs[0]=age/layer.life;inputs[6]=clock/60;inputs[7]=0;inputs[11]=barrel.initialVelocity;inputs[12]=1;
    if(report){
    // Report missing dependencies without changing approximate submissions or
    // passing sparse values into an evaluator that supplies its own defaults.
    const populatedInputs=[];for(const index of [0,6,7,11,12])populatedInputs[index]=inputs[index];
    const dependencyStatus=contrailPropertyEligibility(layer.gpu,[1,3,5,6,7,8,9,10],populatedInputs);
    const tracerStatus=command.recorded?{status:'not-applicable',eligible:null}:nativeTracerEligibility(barrel.roundsBetweenTracers);
    const diagnostic={id,propertyInputs:dependencyStatus,tracer:tracerStatus,emissionCadence:command.emissionCadence??'recorded-projectile-path',firstPersonOwner:!!command.firstPerson,edgeFadeSource:command.firstPerson?'viewer-first-person-visibility-fallback':'authored-edge-fade',nativeEligibility:'unknown',nativeInputsCertified:false,scope:'Approximate submitted contrail only; native point membership and accepted input values unresolved'};
    item.mesh.userData.nativeInputEligibility=diagnostic;inputDiagnostics.push(diagnostic);
    }
    const size=value(1),color=Native.mapRange(layer.gpu,5,value(5)),alpha=value(6)*value(7),intensity=value(9);
    item.material.userData.nativeContrailUniforms.nativePaletteV.value=value(10);item.material.userData.nativeContrailUniforms.nativeBlackPoint.value=value(8);
    const origin=new T.Vector3(...command.origin),direction=new T.Vector3(...command.direction).normalize(),distance=command.distance??(this.clipRay?this.clipRay(origin,direction,barrel.maximumRange):barrel.maximumRange);
    const profileAngle=Math.acos(Math.min(1,Math.abs(normalizedView.dot(direction))))*180/Math.PI,edgeFaded=!command.firstPerson&&!!layer.appearanceFlags?.includes('EdgeFaded'),edgeFade=edgeFaded?Native.clamp((profileAngle-layer.edgeFadeCutoff)/Math.max(layer.edgeFadeRange,1e-5)):1;
    // The host draws this mesh in every view: it turns the ribbon to each view's eye and applies each view's edge fade.
    const hostView=viewEffects.host===true,effect=item.material.userData.nativeEffect,edgeAlpha=hostView&&edgeFaded?1:edgeFade;
    if(effect){effect.viewRibbon=hostView&&layer.shape==='AlignedRibbon';effect.edgeFade=hostView&&edgeFaded?[layer.edgeFadeCutoff,Math.max(layer.edgeFadeRange,1e-5),1]:null;}
    const centers=item.centers??=[],dirs=item.dirs??=[],ks=item.ks??=[];centers.length=dirs.length=ks.length=0;
    if(command.firstPerson&&alpha*edgeFade>0)firstPersonVisible++;
    const positions=item.positions??=[],colors=item.colors??=[],uvs=item.uvs??=[];positions.length=colors.length=uvs.length=0;const segments=Math.max(1,Math.ceil(distance*layer.emissionRate/Math.max(barrel.initialVelocity,1))),strips=layer.shape==='Cross'?2:layer.shape==='Ngon'?layer.ngonSides:1;
    const turns=value(3)*Math.PI*2,cos=Math.cos(turns),sin=Math.sin(turns),red=color[0]*intensity,green=color[1]*intensity,blue=color[2]*intensity;
    if(hostView&&window.HaloPrototype?.hostContrails!==false){
     const sides=layer.shape==='Ngon'?layer.ngonSides:0;if(layer.shape==='Ngon'&&(!Number.isInteger(sides)||sides<3))throw Error('Invalid native contrail ngon side count');
     const words=CONTRAIL_WORDS+(sides?(sides+1)*3:0),p=item.program?.length===words?item.program:(item.program=new Float64Array(words)),t=layer.tiling,sc=layer.scroll;
     p[0]=origin.x;p[1]=origin.y;p[2]=origin.z;p[3]=direction.x;p[4]=direction.y;p[5]=direction.z;p[6]=distance;p[7]=command.pathOffset||0;p[8]=eye.x;p[9]=eye.y;p[10]=eye.z;
     p[11]=size;p[12]=cos;p[13]=sin;p[14]=red;p[15]=green;p[16]=blue;p[17]=alpha;p[18]=edgeAlpha;p[19]=clock/60;p[20]=segments;p[21]=strips;
     p[22]=layer.shape==='AlignedRibbon'?1:layer.shape==='Cross'?2:layer.shape==='Ngon'?3:0;p[23]=sides;p[24]=t?.X??t?.I??1;p[25]=t?.Y??t?.J??1;p[26]=sc?.X??sc?.I??0;p[27]=sc?.Y??sc?.J??0;
     const faded=!!layer.appearanceFlags?.includes('OriginFaded');p[28]=faded?1:0;p[29]=faded?layer.originFadeCutoff:0;p[30]=faded?Math.max(layer.originFadeRange,1e-5):0;p[31]=0;
     if(sides)p.set(ngonTable(sides),CONTRAIL_WORDS);
     item.programCount=strips*segments*6;item.programRevision=-(++contrailRevision);item.programCheck=window.HaloPrototype?.hostContrailCheck===true;
     if(!item.programCheck){item.geometry.setDrawRange(0,0);continue;}
    }else item.program=null;
    const verticesAt=(along,strip)=>{const center=origin.clone().addScaledVector(direction,along),axes=contrailBasis(center,direction,eye,layer.shape==='AlignedRibbon');const rotated=[axes[0].clone().multiplyScalar(cos).addScaledVector(axes[1],sin),axes[0].clone().multiplyScalar(-sin).addScaledVector(axes[1],cos)];return [0,1].map(offset=>{const {shift}=contrailSection(layer.shape,layer.ngonSides,strip,offset);const point=center.clone().addScaledVector(rotated[0],shift[0]*size).addScaledVector(rotated[1],shift[1]*size);point.ribbonCenter=center;point.ribbonK=[(shift[0]*cos-shift[1]*sin)*size,(shift[0]*sin+shift[1]*cos)*size];return point;});};
    for(let strip=0;strip<strips;strip++)for(let i=0;i<segments;i++){
     const a=distance*i/segments,b=distance*(i+1)/segments,points=[...verticesAt(a,strip),...verticesAt(b,strip)];
     for(const index of [0,1,2,2,1,3]){const along=index<2?a:b,length=along+(command.pathOffset||0),fade=layer.appearanceFlags?.includes('OriginFaded')?Native.clamp((length-layer.originFadeCutoff)/Math.max(layer.originFadeRange,1e-5)):1;positions.push(points[index].x,points[index].y,points[index].z);colors.push(red,green,blue,Native.clamp(alpha*fade*edgeAlpha));if(hostView){const rc=points[index].ribbonCenter,rk=points[index].ribbonK;centers.push(rc.x,rc.y,rc.z);dirs.push(direction.x,direction.y,direction.z);ks.push(rk[0],rk[1]);}uvs.push(...contrailUv(length,contrailSection(layer.shape,layer.ngonSides,strip,index%2).uvOffset,layer.tiling,layer.scroll,clock/60));}
    }
    updateEffectGeometry(item.geometry,hostView?[['position',positions,3],['color',colors,4],['uv',uvs,2],['decalCenter',centers,3],['decalLight',dirs,3],['ribbonK',ks,2]]:[['position',positions,3],['color',colors,4],['uv',uvs,2]]);
  }
  for(const [key,item]of this.instances)if(!active.has(key))this.remove(key,item);
  return {nativeShotContrails:visible,nativeRecordedContrails:recorded,firstPersonVisibleContrails:firstPersonVisible,approximateNativeShotOrigins:approximate,nativeOriginShots:nativeOrigins,nativeOriginPendingDepth:pendingDepth,nativeOriginDepthSources:depthSources,nativeRecordedHitEnds:hitEnds,nativeContrailInputDiagnostics:inputDiagnostics,...this.beams.update({shots,clock,order,camera,tracks,projectileTags,firstPersonLifetime,firstPersonMuzzle})};
 }
}
