(function(root){'use strict';
 class StaticProbeCache {
  constructor(limit=512){this.limit=limit;this.entries=new Map();this.stats={hits:0,misses:0,bypasses:0,evictions:0};}
  key(s){if(typeof s.tag!=='string'||!Array.isArray(s.position)||s.position.length!==3||!Array.isArray(s.up)||s.up.length!==3||!Array.isArray(s.basis)||s.basis.length!==3||s.basis.some(v=>!Array.isArray(v)||v.length!==3))return null;const n=[...s.position,...s.up,...s.basis.flat(),s.scale];if(!n.every(Number.isFinite))return null;return JSON.stringify([s.tag,...n.map(v=>Object.is(v,-0)?'-0':v)]);}
  sample(subject,produce){const key=this.key(subject);if(key===null){this.stats.bypasses++;return produce(subject);}if(this.entries.has(key)){const value=this.entries.get(key);this.entries.delete(key);this.entries.set(key,value);this.stats.hits++;return structuredClone(value);}this.stats.misses++;const value=produce(subject);this.entries.set(key,structuredClone(value));if(this.entries.size>this.limit){this.entries.delete(this.entries.keys().next().value);this.stats.evictions++;}return value;}
  clear(){this.entries.clear();}
 }
 root.HaloStaticProbeCache=StaticProbeCache;if(typeof module==='object'&&module.exports)module.exports={StaticProbeCache};
})(globalThis);

/* Original-map resource adapter for replay lighting. Static collision and
 * surface sampling use recovered native routines. Viewer poses, static-world
 * flags and ambient controls are explicit reconstructions, not MCC checkpoints.
 * Dynamic-object collision, cache scheduling and object overrides remain gaps. */
(function(root){'use strict';
const common=typeof module==='object'&&module.exports;
const api=n=>common?require('./halo3-'+n+'.js'):root['Halo3'+({'scene-query':'SceneQuery','surface-assets':'SurfaceAssets','instance-surface':'InstanceSurface','material-sampling':'MaterialSampling','lightmap-sampling':'LightmapSampling','object-probe-query':'ObjectProbeQuery',probes:'Probes',spatial:'Spatial'})[n]];
async function loadQueryBuffers(files,readBinary){
  // WebView2 serves each local file through a UI-thread resource callback.
  // Waterfall has thousands of query chunks; dispatching them all at once
  // starves the map renderer and can retain thousands of live responses.
  const names=files.filter(f=>/\.(bin|dds)$/.test(f)&&!/^query-object-texture-/.test(f));
  const buffers=new Map(),started=performance.now();let next=0;
  await Promise.all(Array.from({length:Math.min(12,names.length)},async()=>{
   while(next<names.length){const file=names[next++],data=await readBinary(file);buffers.set(file,data instanceof Uint8Array?data:new Uint8Array(data));}
  }));
  buffers.loadStats={mode:'individual-files',requests:names.length,buffers:buffers.size,bytes:[...buffers.values()].reduce((sum,b)=>sum+b.byteLength,0),ms:performance.now()-started};return buffers;
}
async function create(scene,readJson,readBinary,{eldoLikeObjectLighting=false,functions=null}={}){
 // Native overlays read game time (f3378); updateReplayCache keeps it on the film tick.
 let gameTick=0;
 const curves=new WeakMap(),curve=fn=>{let bytes=curves.get(fn);if(!bytes){bytes=(r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(fn.Function.Data.base64));curves.set(fn,bytes);}return bytes;};
 const animation=functions?{apply(transform,fn){functions.routeRenderMethodAnimation(transform,fn.Type.value,functions.renderMethodAnimation(curve(fn),fn.Type.value,fn.TimePeriod,gameTick/60));}}:null;
 const q=scene.nativeLightingQuery;if(q?.schema!=='mcc-native-lighting-query/v1')throw Error('Prepared map has no original object-lighting query resources');
 const manifest=await readJson(q.manifest),textures=await readJson(q.lightmaps),materialTextures=await readJson(q.materials),bindings=await readJson('query-object-bindings.json');
 if(manifest.mapSha256!==scene.sourceMapHash||textures.mapSha256!==scene.sourceMapHash||materialTextures.mapSha256!==scene.sourceMapHash)throw Error('Object lighting resource map mismatch');
 // Object bitmaps belong to the lazy material-resource loader. Loading every
 // map bitmap here floods the browser request queue before any actor binds.
  const buffers=await loadQueryBuffers(q.files,readBinary);
 const read=file=>{const b=buffers.get(file);if(!b)throw Error('Missing native lighting buffer '+file);return b;};
 const entries=await Promise.all(manifest.bsps.map(async b=>{
  const [definition,resources,surfaceMappings,lightmap,renderBuffers,materials]=await Promise.all([b.definition,b.collision,b.surfaceMappings,b.lightmapDefinition,b.renderBuffers,b.renderMaterials].map(r=>readJson(r.file)));
  const images=new Map();for(const t of textures.textures.filter(t=>t.bsp===b.index)){if(!images.has(t.submap))images.set(t.submap,{});images.get(t.submap)[t.role==='LightmapSHCoefficientsBitmap'?'coefficients':'intensity']=api('lightmap-sampling').readDds(read(t.file));}
  const materialSampling=api('material-sampling').create({materials,textureManifest:materialTextures,readBinary:read,animation}),args={definition,lightmap,renderBuffers,readBinary:read,lightmapTextures:{images},materialSampling};
  return {index:b.index,definition,resources,lightmap,surfaceAssets:{world:api('surface-assets').create({...args,surfaceMappings}),instances:api('instance-surface').create({...args,collisionResources:resources,eldoLikeObjectLighting})}};
 }));
 const query=api('scene-query').create(entries),activeMask=entries.reduce((m,b)=>m|(1<<b.index),0),objects=new Map(bindings.objects.map(o=>[o.tag,o])),models=new Map(bindings.models.map(m=>[m.tag,m])),materials=new Map(bindings.materials.map(m=>[m.tagId,m]));
 function geometry(subject){
  const object=objects.get(subject.tag);if(!object)throw Error('Object definition absent from selected map: '+subject.tag);
  const d=object.data,radius=d.BoundingRadius*subject.scale;if(!Number.isFinite(radius)||radius<=0)throw Error('Authored positive object radius required');
  const offset=d.BoundingOffset,basis=subject.basis;if(!basis||basis.length!==3)throw Error('Replay object orientation basis required');
  const p=subject.position,s=subject.scale,X=offset.X,Y=offset.Y,Z=offset.Z;
  const position=[p[0]+s*(basis[0][0]*X+basis[1][0]*Y+basis[2][0]*Z),p[1]+s*(basis[0][1]*X+basis[1][1]*Y+basis[2][1]*Z),p[2]+s*(basis[0][2]*X+basis[1][2]*Y+basis[2][2]*Z)];
  return {position,radius,type:d.ObjectType.Halo3Retail.value};
 }
 function sample(subject){const {position,radius,type}=geometry(subject);return sampleAt(position,subject.up,radius,type);}
 // Object probe query for a point with explicit geometry (particle tint: the parent object's record).
 // 2289e4: the cast takes query flag 0x10 (an instance's render BSP in place of its collision BSP) only when the scenario's
 // eldo-like bit is clear: flags = 0x4809 | (eldo ? 0 : 0x10). Statuses as 2289e4 / 22bd70 return them (228c00..228c27, 22c75a):
 // no hit is 2; any hit whose surface sample fails is 3 (rejected), world or instance alike.
 const surfaceQueryFlags=eldoLikeObjectLighting?0x4809:0x4819;
 function sampleAt(position,up,radius,type){
  const input={position,up,radius,type,flags:0,objectFlags:0,gameStateByte:0,vertical:false,excludedObject:-1};
  const result=api('object-probe-query').query(input,ray=>{
   const hit=query.sampleStaticLighting(ray,{activeMask,queryFlags:surfaceQueryFlags,worldState:()=>({materialMask:null,breakableState:null}),ambient:{strength:1.5,replace:false}});
   if(!hit.query.hit)return {status:2};
   if(!hit.lighting?.resolved)return {status:3};
   return {status:0,canInterpolate:true,probe:{...hit.lighting,route:hit.query.hit.instance===-1?'world-surface':'instance-surface',sourceHit:{bsp:hit.query.hit.bsp,instance:hit.query.hit.instance,surface:hit.query.hit.surface,point:hit.query.point}}};
  });
  if(result.status===0)return {...result.probe,canInterpolate:result.canInterpolate,attempted:result.attempted.length};
  // Only a completed native static surface miss may enter the authored air route.
  const air=api('probes').airprobeFallback(scene.lightingSpatial,position,activeMask);
  if(air.resolved)return {...air,canInterpolate:false,attempted:result.attempted.length,surfaceStatus:result.status};
  // 3af450, the last source of 3ae77c: the sky the object's cluster sees (2316dc: the zone-set PVS VisibleSkyIndices) lights it with
  // the sky render model's SH, the dominant light and the 1ec scalar regenerated from it (22b560). An object outside every BSP
  // (location BSP -1) takes the global sky object's render-model SH instead (299450) with the scalar fixed at 10 (3af6ba); which sky
  // is the global one on a scenario with several is not ported, so only a single-sky scenario resolves there. Scenes prepared
  // before the export have no skyFallback.
  const sky=scene.lightingSpatial?.skyFallback;
  if(sky?.skies?.length){
   const location=api('spatial').locate(scene.lightingSpatial,position,activeMask,null);
   if(location.outside){if(sky.skies.length===1&&sky.skies[0]?.sh)return {...api('probes').expandFullSh(sky.skies[0].sh),scalar1ec:10,route:'sky-default',canInterpolate:false,attempted:result.attempted.length,surfaceStatus:result.status,sourceSky:0};}
   else{const index=sky.bsps.find(b=>b.bsp===location.bsp)?.clusterSky[location.cluster],sh=Number.isInteger(index)&&index>=0?sky.skies[index]?.sh:null;
    if(sh)return {...api('probes').expandFullSh(sh),route:'sky-fallback',canInterpolate:false,attempted:result.attempted.length,surfaceStatus:result.status,sourceSky:index};}
  }
  // No source at all: updateReplayCache treats this as an unaccepted sample when the cache has a record to keep.
  throw Object.assign(Error('No supported authored surface or air lighting at object'),{noLightingSource:true,surfaceStatus:result.status});
 }
 // Lighting record of an effect without a parent object (halo3.dll 1555c8, the own-lightprobe route). With an outward direction: a
 // unit cast from 0.01 in front of the point back along it; then (and first, without one) a unit cast down from 0.2 above the point.
 // Each cast is 22c7a4: the static surface query, else the airprobes (22b8d4). null: neither found a source.
 function effectProbe(position,direction=null){
  const f=Math.fround,cast=(origin,ray)=>{
   const hit=query.sampleStaticLighting({origin,direction:ray},{activeMask,queryFlags:surfaceQueryFlags,worldState:()=>({materialMask:null,breakableState:null}),ambient:{strength:1.5,replace:false}});
   if(hit.query.hit&&hit.lighting?.resolved)return {...hit.lighting,route:'effect-surface'};
   const air=api('probes').airprobeFallback(scene.lightingSpatial,origin,activeMask);return air.resolved?air:null;
  };
  const out=direction?.length===3&&direction.every(Number.isFinite)&&direction.some(v=>Math.abs(v)>=1e-4)?direction:null;
  return (out?cast(position.map((v,i)=>f(v+out[i]*.01)),out.map(v=>f(-v))):null)??cast([f(position[0]),f(position[1]),f(position[2]+.2)],[0,0,-1]);
 }
 // Resolve authored names once, including unsupported/ambiguous results. Lazy
 // GPU resource loading does not change these map-authored references.
 const materialBindings=new Map(),materialIssues=new Map();for(const [tag,model]of models){const names=new Map();for(const ref of model.materials||[]){if(!ref)continue;const name=ref.name.split('\\').pop();let refs=names.get(name);if(!refs)names.set(name,refs=new Map());refs.set(ref.id,ref);}const resolved=new Map(),issues=new Map();for(const [name,refs]of names){const ref=refs.size===1?[...refs.values()][0]:null,m=ref&&materials.get(ref.id),excluded=m?.texturePreparation==='outside-runtime-catalog';resolved.set(name,!excluded&&m?.binding&&m.tag===ref.name&&m.binding.sourceGroup===ref.group?{...m.binding,tagId:ref.id,textures:m.textures||[],environmentCubeUnsupported:m.environmentCubeUnsupported}:null);if(m?.unsupported)issues.set(name,m.unsupported);else if(excluded)issues.set(name,'Authored material textures are outside the packaged runtime catalog; their source pixels are unprepared and unverified');}materialBindings.set(tag,resolved);materialIssues.set(tag,issues);}
 function material(model,index,name){return materialBindings.get(model)?.get(name)??null;}
 function materialIssue(model,index,name){return materialIssues.get(model)?.get(name)??null;}
 // Pre-lighting decal light (slice/native-decals.js): the static surface/lightmap SH where a
 // short ray along -normal meets the map, through the same native static query as objects.
 // Ambient strength 0 leaves the sampled SH unmodified (22bd70 adds strength * material
 // ambient): map surfaces receive their lightmap, not the object-probe ambient boost.
 function sampleSurface(position,normal,depth=.05){
  if(![position,normal].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)))throw Error('Surface lighting position and normal required');
  const ray={origin:position.map((p,i)=>p+normal[i]*depth),direction:normal.map(v=>-v*depth*2)};
  const hit=query.sampleStaticLighting(ray,{activeMask,queryFlags:0x4819,worldState:()=>({materialMask:null,breakableState:null}),ambient:{strength:0,replace:false}});
  return hit.query.hit&&hit.lighting?.resolved?{...hit.lighting,route:hit.query.hit.instance===-1?'world-surface':'instance-surface'}:null;
 }
 const cache=new root.HaloStaticProbeCache();
 const cachedSample=subject=>cache.sample(subject,sample);
 // Scenario scenery identity (MapMetadata.cs sceneryLighting: placement +0x38 object id, +0x34
 // airprobe name, hlmt +0xE8), registered per subject id by slice/environment.js. Producer
 // 3ae77c routes, in order: hlmt byte +0xE8 bit 0x8 -> 3af450, bit 0x20 -> 3af3f0; object+0x154
 // airprobe override (3426dc: name 0 leaves it -1; 0x1C8 or a lightmap Airprobes name sets it);
 // object+0x158 baked probe; else the dynamic query (sample). 3426dc scans only the object's
 // own BSP (object+0x1A) SceneryLightProbes (+0x1C0/+0x1C4, stride 0x50), first id equal by
 // 34b994: unique id, type (+6) and source (+7), origin BSP (+4) only when source is 0. Routes
 // 1-2 and a nonzero airprobe name are not ported ('unsupported'); multi-BSP object+0x1A is not
 // tracked, so only a single loaded BSP resolves.
 const identities=new Map(),routes=new WeakMap();
 function identify(id,identity){if(identity)identities.set(id,identity);else identities.delete(id);}
 function sceneryRoute(subject){
  const a=identities.get(subject?.id);if(!a||a.tag!==subject.tag)return null;
  let r=routes.get(a);if(!r)routes.set(a,r=resolveSceneryRoute(a,entries));return r;
 }
 // 3ae77c route 3: 3ae65c decodes the matched probe at object+0x1C (the bounding centre that
 // geometry() returns, as 28c2c4 reads it); its +0x1F0 = 0 forces the 28c77c snap.
 function fixedProbe(subject){
  const r=sceneryRoute(subject);if(r?.route!=='fixed-probe')return null;const p=r.probe;
  return {...api('probes').decodeFixedProbe({directionHalf:p.DominantLightDirection,intensityHalf:p.DominantLightIntensity,shHalf:[p.SHRed,p.SHGreen,p.SHBlue]},geometry(subject).position),canInterpolate:false,bakedProbe:{bsp:r.bsp,index:r.index}};
 }
 // 2b6bc8 input: structure bsp cluster cubemaps (+0x10c/+0x110) from the
 // prepared BSP definition (ClusterCubemaps: position + CubemapBitmapIndex).
 const clusterCubemaps=new Map(entries.map(e=>[e.index,(e.definition.Clusters||[]).map(c=>(c.ClusterCubemaps||[]).map(x=>({position:[x.Position.X,x.Position.Y,x.Position.Z].map(Math.fround),bitmap:x.CubemapBitmapIndex})))]));
 const environmentPoints=(bsp,cluster)=>clusterCubemaps.get(bsp)?.[cluster]??null;
 // Dynamic light definitions ('ligh', by tag index) and object definitions by tag index; scenes
 // prepared before the light export have no lights (slice/native-dynamic-lights.js reports it).
 const lights=new Map((bindings.lights||[]).map(l=>[l.tagId,l])),objectsById=new Map(bindings.objects.map(o=>[o.tagId,o]));
 return {setGameTick(tick){gameTick=tick;},identities,sample:cachedSample,sampleAt,effectProbe,sampleSurface,staticProbeCache:cache,environmentPoints,geometry,material,materialIssue,objects,objectsById,models,lights,materials:bindings.materials,identify,sceneryRoute,fixedProbe,resourceLoad:buffers.loadStats,sourceMapHash:scene.sourceMapHash,scope:'Recovered static map queries; viewer object poses and controls. Dynamic collision, overrides and native cache history are not reconstructed.'};
}
// Route of a scenario scenery identity against the loaded BSP lightmaps ({index, lightmap}),
// per the create() comment above (3ae77c order, 3426dc scan, 34b994 equality).
function resolveSceneryRoute(a,entries){
 const same=o=>(o?.UniqueHandle?.Value>>>0)===a.uniqueId&&o.ObjectType?.Halo3Retail?.value===a.objectType&&o.Source?.value===a.source&&(a.source!==0||o.OriginBspIndex===a.originBsp);
 if(!Number.isInteger(a.modelFlags))return {route:'unsupported',reason:'Model hlmt +0xE8 flags unread'};
 if(a.modelFlags&0x28)return {route:'unsupported',reason:'Model flag route 3af450/3af3f0 not ported'};
 if(a.lightAirprobe!==0)return {route:'unsupported',reason:'Placement light airprobe override (+0x154) not ported'};
 if(entries.length!==1)return {route:'unsupported',reason:'Object BSP (+0x1A) unknown with several BSPs'};
 const probes=entries[0].lightmap?.SceneryLightProbes||[],index=a.objectType===6?probes.findIndex(p=>same(p.ObjectId)):-1;
 return index<0?{route:'dynamic'}:{route:'fixed-probe',bsp:entries[0].index,index,probe:probes[index].LightProbe};
}
// Thin replay binding to recovered28c2c4. Film ticks own frame age; redraws
// do not advance history. Importance and time switches are viewer controls.
 // geometry: the caller's queries.geometry(subject) result for this subject pose (native-object-lighting.js computes it
 // for the importance first); absent, it is queried here.
 function updateReplayCache(previous,subject,{clock,importance,seekEpoch=null,environmentLocation,geometry=null},queries){
 if(!Number.isFinite(clock)||!Number.isFinite(importance))throw Error('Replay lighting clock and projected importance required');
 // The pose signature and identity are compared for equality only (11-22: plain concatenation, not JSON.stringify).
 const frame=Math.floor(clock)|0,signature=subject.tag+'|'+subject.position+'|'+subject.up+'|'+subject.basis+'|'+subject.scale,identity=subject.tag+'|'+subject.scale;
 queries.setGameTick?.(frame);
  // An explicit seek epoch distinguishes a transport jump from an ordinary
  // skipped publication tick. Without that signal retain the conservative
  // legacy gap behavior used by standalone/source callers.
  // A scenery identity registered after a first draw changes the route (below): start over.
  const scenery=typeof queries.sceneryRoute==='function'?queries.sceneryRoute(subject):null;
  const seekKnown=Number.isInteger(seekEpoch),reset=!previous||previous.identity!==identity||clock<previous.clock||(seekKnown?previous.seekEpoch!==seekEpoch:frame-previous.frame>1)||(clock===previous.clock&&signature!==previous.signature)||(previous.sceneryRoute??null)!==(scenery?.route??null);
 // Air fallback and specialized packets have no interpolating cache state.
 // For the same exact authored pose their static-map query is unchanged. Keep
 // the packet instead of cloning/re-querying it on every playback tick.
 if(!reset&&signature===previous.signature&&(previous.partialPacket||previous.specialized))return {...previous,clock,frame,seekEpoch,queriesMade:0,reset:false};
  if(!reset&&frame===previous.frame)return {...previous,clock,signature,seekEpoch,queriesMade:0,reset:false};
 const {position,radius,type}=geometry??queries.geometry(subject);
 // 28c2c4 takes its type-6 render-model route (28c363) only when scenery+0x15C & 4 is set.
 // Scenery new 3a6470 sets it from placement-data +0x18 & 0x40 (3a6512); the scenario path
 // (34b294 -> 37867c -> object_new) never sets that bit (341508 sets 0x20, 37867c only 8), so a
 // registered scenario scenery subject takes the ordinary cache path and the producer 3ae77c.
 const specialized=type===6&&!(scenery&&scenery.route!=='unsupported'),baked=type===6&&scenery?.route==='fixed-probe';
 const motion=subject.motion?.length===3&&subject.motion.every(Number.isFinite)?subject.motion:!reset?subject.position.map((v,i)=>Math.fround((v-previous.subjectPosition[i])*60/(frame-previous.frame))):[0,0,0];
 const state=reset||!previous.state?{lastProbeFrame:-1,lastUpdateFrame:-1,currentValid:false,targetValid:false,converged:true,position:[...position],phase:0}:previous.state;
 const lifecycle=common?require('./halo3-object-lighting.js'):root.Halo3ObjectLighting;
 if(!lifecycle)throw Error('Recovered object-lighting lifecycle unavailable');
 let queriesMade=0,source=previous?.probe,partialPacket=false;
 // Specialized type6 (other scenery) is outside the recovered normal-object cache path.
 const next=specialized?null:lifecycle.updateProbeCache(state,{frame,position,motion,radius,importance,allowStationaryRefresh:false,timeControls:{gameScaleEnabled:false,secondaryScaleEnabled:false,gameScale:1,secondaryScale:1},environment:environmentLocation!==undefined&&typeof queries.environmentPoints==='function'?{location:environmentLocation,points:queries.environmentPoints}:undefined},({currentValid})=>{
  // 3ae77c route 3: a matched baked SceneryLightProbe (canInterpolate false -> 28c77c snap).
  // 3ae77c (3aebc5..3aec1b; halo3-object-probe-query.js resolveOrdinary): a rejected surface sample (3aec3c status 3) with a valid
  // current record skips the air probes and the fallback and returns unaccepted: the cache keeps its target and current.
  // Neither source answered: unaccepted, as 3ae77c returns when 3af450 fails too. The cache keeps its target and current.
  let sampled;try{sampled=baked?queries.fixedProbe(subject):queries.sample(subject);}catch(e){if(!e?.noLightingSource||(!state.currentValid&&!state.targetValid))throw e;queriesMade++;return {accepted:false};}
  queriesMade++;
  if(!baked&&(sampled.route==='airprobe-fallback'||sampled.route==='sky-fallback'||sampled.route==='sky-default')&&sampled.surfaceStatus===3&&currentValid)return {accepted:false};
  source=sampled;
  // The existing air fallback lacks native scalar1ec. Keep its supported SH
  // rendering without inventing a cache field or certifying its lifecycle.
  if(!Number.isFinite(source.scalar1ec)){partialPacket=true;return {accepted:false};}
  return {accepted:true,canInterpolate:source.canInterpolate===true,probe:source};
 });
 if(specialized){source=queries.sample(subject);queriesMade++;}
 if(!specialized&&!source&&!next?.current)throw Object.assign(Error('No supported authored surface or air lighting at object'),{noLightingSource:true});
 const probe=next&&!partialPacket?(source===previous?.probe&&next.current===previous?.state?.current?previous.probe:{...source,...next.current}):source;
  return {identity,signature,clock,frame,seekEpoch,subjectPosition:[...subject.position],state:partialPacket?null:next,probe,queriesMade,reset,specialized,partialPacket,sceneryRoute:scenery?.route??null};
}
const value={create,updateReplayCache,resolveSceneryRoute};if(common)module.exports={...value,loadQueryBuffers};else root.Halo3PlaybackProbes=value;
})(typeof globalThis!=='undefined'?globalThis:this);
