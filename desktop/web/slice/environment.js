import {loadEffectTextureViews,effectTextureSrgb} from './effect-texture-views.js';
import * as T from './three.module.js';
import { GroundWeapons,GroundWeaponCanvas,loadWorldModels,worldModel } from './ground-weapons.js';
import { GrenadeEffects } from './grenade-effects.js';
import {lightColor} from './native-dynamic-lights.js';
import {prepareEnvironmentCollision,queryEnvironmentTriangles,invalidateEnvironmentCollision,raycastEnvironment} from './environment-collision.js';
const assets=new URL('./assets/',import.meta.url),textureLoader=new T.TextureLoader();
const nativePlacements=new WeakMap();
// Keep unchanged placed effects in the renderer which owns their authored
// halogram/alpha materials while the world-model route cannot draw them. Moved,
// destroyed and deleted objects still follow the recorded lifecycle as world
// models, whose materials carry nativeMaterial: NativeObjectLighting binds their
// authored rmsh/rmd/rmhg render methods, including alpha_blend,
// pre_multiplied_alpha, additive, alpha_test and the halogram overlays/edge fade,
// once the prepared scene exports those bindings in its object materials (older
// scenes lack the halogram and alpha-test data).
// The map pass gives scenario-object vertices no light route (0) and shades them
// with its generic hemisphere and sun terms. Native crates are objects lit by the
// object probe cache (halo3-playback-probes.js, 28c2c4); the lightmap's baked
// SceneryLightProbes are keyed to scenery objects (all 143 on Ghost Town are
// ObjectType Scenery). With an Environment and the LocalWorld's
// NativeObjectLighting, an unchanged authored crate whose model binds natively and
// whose probe resolves is presented as a world model (state.authored) and removed
// from the map pass. Collision keeps map geometry.
// Unchanged scenario scenery (tech panels, fuse boxes, god rays) follows the same rule. Its
// producer route needs the placement identity the host reads (HALO_REPLAY.map.sceneryLighting,
// MapMetadata.cs): 28c2c4 runs the ordinary cache path for scenario scenery and 3ae77c returns
// its baked SceneryLightProbe, else the dynamic query (halo3-playback-probes.js). Without that
// identity, or on a route not ported (model flags 0x28, airprobe override), it keeps the
// map-pass drawing. Film-tracked scenario scenery is registered with the same identity.
// Default on; HaloPrototype.authoredCrates=false / authoredScenery=false restore the map-pass drawing.
export function nativeEnvironmentState(state,local,environment=null,lighting=null){
 if(!state||!local?.scene)return state;
 const native=s=>window.HaloPrototype?.[s.scenarioPlacement?.kind==='scenery'?'authoredScenery':'authoredCrates']!==false&&!!environment?.nativeModel(s,lighting);
 let authored=nativePlacements.get(local.scene);if(!authored){authored=new Set(local.scene.parts.filter(p=>p.scenarioPlacement&&['additive','blend','pre_multiplied','clip'].includes(local.scene.materials[p.material]?.alphaMode)).map(p=>p.scenarioPlacement.kind+':'+p.scenarioPlacement.index));nativePlacements.set(local.scene,authored);}
 const changed=new Set((state.responses||[]).map(r=>r.objectId));
 if(environment?.registerScenery)for(const s of state.objects)environment.registerScenery(s,lighting);
 const retained=new Set(),objects=state.objects.filter(s=>{const p=s.scenarioPlacement,key=p&&p.kind+':'+p.index;
  const healthDriven=lighting?.queries?.objects.get(s.tagPath)?.data.Functions?.some(f=>f.ImportName?.text==='body_vitality');
  if(s.source==='scenario-placement'&&!changed.has(s.id)&&authored.has(key)&&!healthDriven&&!native(s)){retained.add(key);return false;}return true;});
 const result=retained.size?{...state,objects,replaced:state.replaced.filter(key=>!retained.has(key))}:state;
 if(!environment?.authored)return result;
 const key=s=>s.scenarioPlacement.kind+':'+s.scenarioPlacement.index,replaced=new Set(result.replaced),placed=environment.authoredStates(local).filter(s=>!replaced.has(key(s))&&native(s)&&environment.authoredProbe(s,lighting));
 for(const s of placed)if(s.sceneryLighting)environment.registerScenery(s,lighting);
 return placed.length?{...result,replaced:[...result.replaced,...placed.map(key)],authored:placed}:result;
}
function rotation(pose){if(pose.orientation){const {forward,left,up}=pose.orientation;return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3(...forward),new T.Vector3(...left),new T.Vector3(...up)));}const [yaw,pitch,roll]=pose.rotation||[0,0,0];return new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),roll).multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,-1,0),pitch)).multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),yaw));}
function markerPosition(definition,name){if(!name||name==='invalid')return new T.Vector3();const marker=definition.markers.find(m=>m.name===name)?.instances[0];if(!marker)return null;const p=new T.Vector3(...marker.position);let bone=marker.bone,visited=new Set();while(bone>=0&&definition.bones[bone]){if(visited.has(bone))return null;visited.add(bone);const b=definition.bones[bone];p.multiply(new T.Vector3(...b.scale)).applyQuaternion(new T.Quaternion(...b.rotation)).add(new T.Vector3(...b.position));bone=b.parent;}return p;}
// The spawn points this game uses (the film's variant or the scenario defaults hold every mode's): an initial spawn point's kind names
// its mode, and a variant placement carries its own engine flags (0 = every mode), the same bits. Forge and unknown modes keep all.
const INITIAL_SPAWN_BIT={ctf:1,slayer:2,oddball:4,koth:8,territories:32,assault:64,vip:128,infection:256},SPAWN_ENGINE_BIT={1:1,2:2,3:4,4:8,6:128,7:16,8:32,9:64,10:256};
export function spawnPointInGame(replay,point){
 const bit=SPAWN_ENGINE_BIT[replay?.gameVariant?.engineType];if(!bit)return true;
 const kind=/\\([a-z]+)_initial_spawn_point$/.exec(point.tagPath||'')?.[1],own=kind&&INITIAL_SPAWN_BIT[kind];if(own&&own!==bit)return false;
 const scene=replay.mapVariant?.scene,index=/^spawn:(\d+)$/.exec(point.id||'')?.[1];if(index===undefined||!scene)return true;
 let flags=spawnFlags.get(scene);if(!flags)spawnFlags.set(scene,flags=new Map([...(scene.objects||[]),...(scene.retainedDefaults||[])].map(p=>[p.variantIndex,p.properties?.engineFlags])));
 const value=flags.get(Number(index));return !Number.isInteger(value)||!(value&0x3ff)||!!(value&bit);
}
const spawnFlags=new WeakMap();
export class Environment {
 constructor(scene,mapHash,refresh=()=>{},{authoredCrates=false}={}){
  this.mapHash=mapHash;this.scene=scene;this.effects=new GrenadeEffects(scene);this.ready=false;this.stats={visible:0,pending:true};
  this.nativeModels=new WeakMap();this.bindingTemplates=new Map();this.authoredProbes=new WeakMap();this.registeredScenery=new WeakMap();
  this.promise=(async()=>{
   const registry=await fetch(new URL('../animated/environment.json',import.meta.url)).then(r=>{if(!r.ok)throw Error('Environmental asset index unavailable');return r.json();});this.profile=registry.maps[mapHash];
   const replay=(window.HaloHost||window.parent)?.HALO_REPLAY||window.HALO_REPLAY,needed=new Set(replay?[...(replay.environment?.objects||[]),...(replay.mapVariant?.scene?.objects||[]),...(replay.mapVariant?.scene?.retainedDefaults||[])].map(t=>t.tagIndex):Object.keys(this.profile?.definitions||{}).map(Number));
   if(authoredCrates)for(const s of this.authoredSources())needed.add(s.tagIndex);
   const worldModels=loadWorldModels(Object.values(this.profile?.definitions||{}).filter(d=>needed.has(d.tagIndex)||d.editorOnly&&/\\(?:respawn_point|[^\\]*initial_spawn_point)$/.test(d.tagPath)).map(d=>({...d,key:mapHash+':'+d.tagIndex})));
   this.models=new GroundWeapons(scene,refresh,worldModels);
   // Presentation-only authored crates (nativeEnvironmentState). Collision and
   // raycasts read this.models, so the map geometry stays their physics source.
   if(authoredCrates)this.authored=new GroundWeapons(scene,refresh,worldModels);
   await this.models.promise;if(this.models.error)throw Error(this.models.error);
   this.effectData=await fetch(new URL(this.profile?.effectFile||'environment-effects.json',assets)).then(r=>r.json());if(this.effectData.sourceMapHash!==mapHash){this.effectData={definitions:{},warnings:['No matching native environmental effect profile']};}
   await loadEffectTextureViews();const srgb=effectTextureSrgb(Object.values(this.effectData.definitions).flatMap(d=>d.layers));
   const files=new Set(Object.values(this.effectData.definitions).flatMap(d=>d.layers.flatMap(l=>[l.texture,...(l.shaderTextures||[]).filter(Boolean).map(t=>t.file)])));const textures=new Map();await Promise.all([...files].map(async file=>{if(!/^[a-zA-Z0-9_.-]+\.png$/.test(file))throw Error('Unsafe environmental particle texture');const texture=await textureLoader.loadAsync(new URL(file,assets).href);if(srgb.get(file))texture.colorSpace=T.SRGBColorSpace;textures.set(file,texture);}));this.effects.setAssets({effects:{},definitions:this.effectData.definitions,warnings:this.effectData.warnings},textures);this.ready=true;refresh();
  })().catch(e=>{this.error=e.message;console.error(e);refresh();});
 }
 // Wreckage: the recorded generic-garbage objects (replay.environment.wreckage, ../environment.js) with the models the
 // prepared scene exports for them (effects.wreckage, MapEffects.cs WreckageAssets). Only the models this film uses load.
 // Presentation only: the pieces are not in this.models, so they block no camera, shot, body or ground query.
 syncWreckage(local,onReady=()=>{}){
  if(!local||this.wreckageSource===local)return;this.wreckageSource=local;
  if(this.wreckage){this.wreckage.group.removeFromParent();this.wreckage=null;}this.wreckagePaths=new Map();
  const assets=local.scene?.effects?.wreckage,replay=(window.HaloHost||window.parent)?.HALO_REPLAY||window.HALO_REPLAY,recorded=replay?.environment?.wreckage??[];
  if(assets?.schema!=='mcc-wreckage-models/v1'||local.scene.sourceMapHash!==this.mapHash||!recorded.length)return;
  const used=new Set(recorded.map(t=>t.tagIndex)),definitions=assets.definitions.filter(d=>used.has(d.tagIndex));if(!definitions.length)return;
  this.wreckagePaths=new Map(definitions.map(d=>[d.tagIndex,d.tagPath]));
  const models=loadWorldModels(definitions.map(d=>({...d,key:this.mapHash+':'+d.tagIndex})),local.sourceUrl),group=new GroundWeapons(this.scene,()=>{},models);
  this.wreckage=group;
  group.promise.then(()=>group.error?null:group.prepareRecordedSources(this.mapHash,recorded.map(t=>({...t,tagPath:this.wreckagePaths.get(t.tagIndex)})))).then(()=>{if(this.wreckage===group)onReady();}).catch(e=>{group.error=e.message;console.error(e);});
 }
 updateWreckage(states=[],camera=null){
  if(!this.wreckage)return {visible:0,unsupported:states.length};
  const drawn=[];for(const s of states){const tagPath=this.wreckagePaths.get(s.tagIndex);if(tagPath)drawn.push({...s,tagPath});}
  const stats=this.wreckage.update(drawn,camera,false);return {visible:stats.visible,unsupported:states.length-drawn.length+stats.unsupported,error:stats.error};
 }
  update(state={objects:[],responses:[],replaced:[]},camera=null){
  if(state.spawnPointsFallback)state={...state,objects:[...state.objects,...(this.profile?.placements||[]).filter(p=>{const d=this.profile.definitions[p.tagIndex];return d?.editorOnly&&/\\(?:respawn_point|[^\\]*initial_spawn_point)$/.test(d.tagPath);}).map(p=>({...p,id:'spawn-default:'+p.kind+':'+p.index,tagPath:this.profile.definitions[p.tagIndex].tagPath,mapHash:this.mapHash,editorMarker:true,scale:1}))]};
   if(state.showSpawnPoints){const replay=(window.HaloHost||window.parent)?.HALO_REPLAY||window.HALO_REPLAY;state={...state,objects:state.objects.filter(o=>!o.editorMarker||spawnPointInGame(replay,o))};}
   this.state=state;const objects=this.models?.update(state.objects,camera)||{visible:0,unsupported:state.objects.length},authored=this.authored?.update(state.authored||[],camera,false),wreckage=this.updateWreckage(state.wreckage,camera),events=[];if(this.models)invalidateEnvironmentCollision(this.models.group);this.lightRequests=[];let unsupportedResponses=0;
  if(this.ready)for(const e of state.responses||[]){if(e.unsupported||!e.pose?.position){unsupportedResponses++;continue;}const native=this.profile.definitions[e.tagIndex];if(!native)continue;
   // Native response type 1 plays DelayEffect; type 0 executes both transitions.
   if(e.payload.responseType!==0){unsupportedResponses++;continue;}
   const offset=markerPosition(native,e.response.marker);if(!offset){unsupportedResponses++;continue;}offset.multiplyScalar(e.pose.scale??1).applyQuaternion(rotation(e.pose));const position=e.pose.position.map((v,i)=>v+offset.getComponent(i));
   for(const [role,ref]of [['primary',e.response.primary],['secondary',e.response.secondary]]){if(ref?.group!=='effe')continue;const definition=this.effectData.definitions[ref.id];if(!definition){unsupportedResponses++;continue;}
    for(const [eventIndex,event]of (this.effectData.nativeParts?.[ref.id]||[]).entries())for(const [partIndex,entry]of event.parts.entries())if(entry.part.Type?.group==='ligh')this.lightRequests.push({id:e.id+':'+role+':'+eventIndex+':'+partIndex,mapHash:this.mapHash,responseKey:e.key,sourceBit:e.sourceBit,position,orientation:e.pose.orientation,scale:e.pose.scale??1,effectTagIndex:ref.id,eventIndex,delayBounds:event.delayBounds,durationBounds:event.durationBounds,part:entry.part,definition:entry.definition});
    // The native object response scene (native-object-response-scene.js) draws these particles
    // when the scene's impact dispatch exports them; the lights above stay here.
    if(definition.layers.length&&!this.nativeResponseParticles)events.push({id:e.id+':'+role,key:e.key,definition,position,nativeTagIndex:ref.id,sourceBit:e.sourceBit});
   }
  }
  const effectStats=this.effects.update(events,state.clock??0,state.order??Infinity,60,camera);this.lightAdapter?.updateEnvironment?.({mapHash:this.mapHash,requests:this.lightRequests,clock:state.clock??0,order:state.order??Infinity});this.stats={...objects,authored:authored?.visible??0,wreckage,...effectStats,unsupportedResponses,pending:!this.ready,error:this.error??null};return this.stats;
 }
 modelPath(s){const key=s.mapHash+':'+s.tagIndex;return this.models?.assets?.models.has(key)?key:s.tagPath?.toLowerCase();}
 // Whether NativeObjectLighting draws every material of this object's world model
 // with its authored render method and has the object definition its probe needs.
 // Binds a private template; materials whose textures are still loading report
 // false until they bind.
 nativeModel(s,lighting){
  if(!this.models?.ready||lighting?.status?.state!=='ready'||lighting.enabled===false||!lighting.queries?.objects?.get(s.tagPath))return false;
  const path=this.modelPath(s);let bound=this.nativeModels.get(lighting);if(!bound)this.nativeModels.set(lighting,bound=new Set());if(bound.has(path))return true;
  const definition=this.models.assets.models.get(path);if(!definition)return false;
  let template=this.bindingTemplates.get(path);if(!template)this.bindingTemplates.set(path,template=worldModel(this.models.assets,definition));
  let materials=0,native=true;
  template.traverse(mesh=>{if(mesh.isMesh)for(const group of mesh.geometry.groups){const material=mesh.material[group.materialIndex];// A display-only part the map has no supported shader for stays hidden; it does not hold the model back.
   if(lighting.bind(material,material.userData.nativeMaterial))materials++;else if(!mesh.isDisplayOnly)native=false;}});
  if(native&&materials)bound.add(path);return native&&materials>0;
 }
 // Authored placements are static, so their object probe resolves once, through the
 // same pose-keyed static cache NativeObjectLighting reads for their GroundWeapons
 // subject (same basis/up construction). A placement whose probe query fails keeps
 // the map-pass drawing instead of the generic Three lighting.
 authoredProbe(s,lighting){
  let probes=this.authoredProbes.get(lighting);if(!probes)this.authoredProbes.set(lighting,probes=new Map());
  if(!probes.has(s.id)){
   const q=rotation(s),basis=[0,1,2].map(i=>new T.Vector3().setComponent(i,1).applyQuaternion(q).toArray()),up=new T.Vector3(0,0,1).applyQuaternion(q).toArray();
   const subject={id:'object:'+s.id,kind:'object',tag:s.tagPath,position:[...s.position],basis,up,scale:s.scale??1};
   // Scenery resolves on a ported 3ae77c route only: its baked probe (3ae65c) or the dynamic query.
   let resolved=true;try{if(!s.sceneryLighting)lighting.queries.sample(subject);else{const route=this.registerScenery(s,lighting)?lighting.queries.sceneryRoute(subject)?.route:null;if(route==='fixed-probe')resolved=lighting.queries.fixedProbe(subject)?.resolved===true;else if(route==='dynamic')lighting.queries.sample(subject);else resolved=false;}}catch{resolved=false;}
   probes.set(s.id,resolved);
  }
  return probes.get(s.id);
 }
 // The host's identity for scenery placement `index` (MapMetadata.cs sceneryLighting: scnr
 // scenery block +0xB4 entry, object id +0x38, airprobe name +0x34, hlmt +0xE8 byte), joined to
 // this profile by index, tag and (when known) its file offset.
 sceneryIdentity(index,tagIndex,sourceFileOffset){
  const replay=(window.HaloHost||window.parent)?.HALO_REPLAY||window.HALO_REPLAY,host=replay?.map?.sceneryLighting;
  if(host?.schema!=='halo3-scenery-lighting/v1'||!Array.isArray(host.placements)||replay.map.sha256!==this.mapHash)return null;
  if(this.sceneryHost!==host){this.sceneryHost=host;this.sceneryIndex=new Map(host.placements.map(p=>[p.index,p]));}
  const h=this.sceneryIndex.get(index);return h&&h.tagIndex===tagIndex&&(sourceFileOffset===undefined||h.sourceFileOffset===sourceFileOffset)?h:null;
 }
 // Registers a scenario scenery subject (GroundWeapons subject id 'object:'+state id) with the
 // probe producer under a stable identity, so its resolved route is memoised; anything else
 // under that id is unregistered.
 registerScenery(s,lighting){
  const queries=lighting?.queries;if(typeof queries?.identify!=='function')return false;
  let registered=this.registeredScenery.get(queries);if(!registered)this.registeredScenery.set(queries,registered=new Map());
  const id='object:'+s.id,p=s.scenarioPlacement,host=s.sceneryLighting??((s.source==='scenario-placement'&&p?.kind==='scenery')?this.sceneryIdentity(p.index,s.tagIndex):null);let entry=registered.get(id);
  if(!host){if(entry){registered.delete(id);queries.identify(id,null);}return false;}
  if(entry?.host!==host||entry.identity.tag!==s.tagPath){entry={host,identity:{...host,tag:s.tagPath}};registered.set(id,entry);queries.identify(id,entry.identity);}
  return true;
 }
 // Authored crate and identified scenery placements with world models (editor-only markers excluded).
 authoredSources(){const p=this.profile;return (p?.placements||[]).filter(x=>(x.kind==='crates'||x.kind==='scenery'&&this.sceneryIdentity(x.index,x.tagIndex,x.sourceFileOffset))&&p.definitions[x.tagIndex]&&!p.definitions[x.tagIndex].editorOnly).map(x=>({tagIndex:x.tagIndex,tagPath:p.definitions[x.tagIndex].tagPath,start:[0,0]}));}
 // World pose of an authored placement, checked against the map-pass geometry. The extractor bakes
 // each placement where native puts it, parent attachment included (ScenarioObjects.ResolveParents:
 // Standoff's dishes 145-147 all store -23.5,-39.1,7.5 but attach to sky markers dish_00/01/03), as
 // this world model's bind-space positions under one rigid transform. The editor pose stands when it
 // reproduces their centroid; otherwise the transform is solved by least squares and kept only when it
 // reproduces every vertex. Null leaves the placement to the map pass, as does an unverifiable one
 // (no matching world-model mesh) that the host marks attached (parentObject, scnr scenery +0x46).
 // This holds without the host field, e.g. for a replay cached before the host reported it.
 placedPose(local,x,d,attached){
  const editor={position:x.position,rotation:x.rotation,scale:x.scale??1},world=local.sourceVertices,cache=this.bakedModels??=new WeakMap();
  const definition=this.models?.ready?this.models.assets.models.get(this.modelPath({mapHash:this.mapHash,tagIndex:x.tagIndex,tagPath:d.tagPath})):null;
  const part=local.scene.parts.find(p=>p.scenarioPlacement?.kind===x.kind&&p.scenarioPlacement.index===x.index&&p.scenarioMesh===0);
  let source=definition&&cache.get(definition);
  if(definition&&!source){const mesh=definition.meshes?.[0],model=mesh?.positions?new Float32Array((r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(mesh.positions)).buffer):new Float32Array(0),n=model.length/3,centroid=[0,0,0];for(let i=0;i<n;i++)for(let k=0;k<3;k++)centroid[k]+=model[i*3+k]/n;cache.set(definition,source={model,n,centroid});}
  const n=source?.n,first=part?.scenarioVertexStart;
  if(!world||!part||!n||part.scenarioVertexCount!==n||first+n>world.length/8)return attached?null:editor;
  const a=(i,k)=>source.model[i*3+k],b=(i,k)=>world[(first+i)*8+k],ma=source.centroid,mb=[0,0,0],C=[[0,0,0],[0,0,0],[0,0,0]],D=[[0,0,0],[0,0,0],[0,0,0]];
  for(let i=0;i<n;i++)for(let k=0;k<3;k++)mb[k]+=b(i,k)/n;
  if(new T.Vector3(...ma).applyQuaternion(rotation(editor)).multiplyScalar(editor.scale).add(new T.Vector3(...editor.position)).distanceTo(new T.Vector3(...mb))<=.05)return editor;
  for(let i=0;i<n;i++)for(let r=0;r<3;r++)for(let c=0;c<3;c++){C[r][c]+=(a(i,r)-ma[r])*(a(i,c)-ma[c]);D[r][c]+=(b(i,r)-mb[r])*(a(i,c)-ma[c]);}
  // L = D*inverse(C), t = mean(world) - L*mean(model).
  const det=C[0][0]*(C[1][1]*C[2][2]-C[1][2]*C[2][1])-C[0][1]*(C[1][0]*C[2][2]-C[1][2]*C[2][0])+C[0][2]*(C[1][0]*C[2][1]-C[1][1]*C[2][0]);if(!(Math.abs(det)>1e-9))return null;
  const inv=[[C[1][1]*C[2][2]-C[1][2]*C[2][1],C[0][2]*C[2][1]-C[0][1]*C[2][2],C[0][1]*C[1][2]-C[0][2]*C[1][1]],[C[1][2]*C[2][0]-C[1][0]*C[2][2],C[0][0]*C[2][2]-C[0][2]*C[2][0],C[0][2]*C[1][0]-C[0][0]*C[1][2]],[C[1][0]*C[2][1]-C[1][1]*C[2][0],C[0][1]*C[2][0]-C[0][0]*C[2][1],C[0][0]*C[1][1]-C[0][1]*C[1][0]]];
  const L=D.map(r=>[0,1,2].map(c=>(r[0]*inv[0][c]+r[1]*inv[1][c]+r[2]*inv[2][c])/det)),t=mb.map((v,r)=>v-L[r][0]*ma[0]-L[r][1]*ma[1]-L[r][2]*ma[2]);
  const axes=[0,1,2].map(c=>L.map(r=>r[c])),dot=(u,v)=>u[0]*v[0]+u[1]*v[1]+u[2]*v[2],scale=Math.hypot(...axes[0]),cross=[axes[0][1]*axes[1][2]-axes[0][2]*axes[1][1],axes[0][2]*axes[1][0]-axes[0][0]*axes[1][2],axes[0][0]*axes[1][1]-axes[0][1]*axes[1][0]];
  if(!(scale>0)||axes.some(v=>Math.abs(Math.hypot(...v)-scale)>1e-4*scale)||Math.abs(dot(axes[0],axes[1]))+Math.abs(dot(axes[0],axes[2]))+Math.abs(dot(axes[1],axes[2]))>1e-4*scale*scale||dot(cross,axes[2])<=0)return null;
  for(let i=0;i<n;i++)for(let r=0;r<3;r++)if(Math.abs(L[r][0]*a(i,0)+L[r][1]*a(i,1)+L[r][2]*a(i,2)+t[r]-b(i,r))>1e-3)return null;
  return {position:t,orientation:{forward:axes[0].map(v=>v/scale),left:axes[1].map(v=>v/scale),up:axes[2].map(v=>v/scale)},scale};
 }
 // Static states for the authored crates and scenery the map pass presents (LocalScene.presentedPart).
 // Poses are checked once the world models load (placedPose), so the cache follows their readiness.
 // Object attachment lights of the recorded environment objects (crates, scenery; Sandbox's Forge "Light, Red/Blue" crates carry a
 // sphere 'ligh' at 'marker'): created with the object (0x140A3912F -> 0x140A39000) at tick -1 with no lifetime, colour = colour
 // function x intensity function (lightColor, 0x140ADDB50) x the primary scale input, at the marker's world point (the profile's
 // bind-pose marker through the object's pose). A named scale, colour or intensity input needs the object's function graph,
 // which the environment timeline does not carry: such a light is reported, not guessed. Parent = the object, never a player unit.
 lightCandidates(lights,objectsById,state,clock){
  const candidates=[],unresolved=new Set();let cpu=0;
  if(!lights?.size||!objectsById||!state?.objects?.length||!this.profile?.definitions)return {candidates,unresolved,cpu};
  const tick=Math.floor(clock),named=n=>!!n&&n!=='invalid'&&n!=='one'&&n!=='zero';
  const input=n=>{if(!named(n))return n==='zero'?0:1;throw Error(n);};
  for(const o of state.objects){
   const attachments=objectsById.get(o.tagIndex)?.data?.Attachments;if(!attachments?.length)continue;
   let world=null;
   for(const a of attachments){
    if(a.Type?.group!=='ligh')continue;
    const light=lights.get(a.Type.id),def=light?.data;
    if(!def){unresolved.add(light?.unsupported?'environment-light-definition-unreadable':'environment-light-definition-missing');continue;}
    if(def.Flags.value&1){cpu++;continue;}
    if(def.Type.value!==0){unresolved.add('environment-frustum-light');continue;}
    if((a.ChangeColor?.value??0)!==0){unresolved.add('environment-light-change-color');continue;}
    let scale;try{scale=input(a.PrimaryScale?.text);}catch{unresolved.add('environment-light-scale:'+a.PrimaryScale.text);continue;}
    if(!(scale>0))continue;
    const evaluated=lightColor(def,tick/60,input);if(evaluated.unresolved){unresolved.add('environment-'+evaluated.unresolved);continue;}
    const definition=this.profile.definitions[o.tagIndex];if(!definition){unresolved.add('environment-light-object-profile-missing');continue;}
    const marker=markerPosition(definition,a.Marker?.text);if(!marker){unresolved.add('environment-light-marker-missing:'+a.Marker?.text);continue;}
    if(!world){const q=rotation(o),sc=Number.isFinite(o.scale)?o.scale:1;world={q,sc,p:new T.Vector3(...o.position)};}
    const position=marker.multiplyScalar(world.sc).applyQuaternion(world.q).add(world.p).toArray(),forward=new T.Vector3(1,0,0).applyQuaternion(world.q).toArray();
    const maximumDistance=def.MaximumDistance>0?def.MaximumDistance:5;
    candidates.push({source:light.tag,objectId:o.id,parentTrackId:null,flags:def.Flags.value,position,forward,color:evaluated.color.map(v=>v*scale),diffusion:def.DistanceDiffusion,maximumDistance,radius:maximumDistance,
     fieldOfView:def.FrustumFieldOfView>0?def.FrustumFieldOfView:.5,smoothness:def.AngularSmoothness>0?def.AngularSmoothness:1,spherical:1,
     near:def.NearPriority?.value??0,far:def.FarPriority?.value??0,transition:def.TransitionDistance?.value??0});
   }
  }
  return {candidates,unresolved,cpu};
 }
 authoredStates(local){
  const ready=!!this.models?.ready;
  if(this.authoredCache?.scene!==local.scene||this.authoredCache.host!==this.sceneryHost||this.authoredCache.ready!==ready){
   const kinds=['crates','scenery'],presented=new Map();for(const part of local.scene.parts){const x=part.scenarioPlacement;if(kinds.includes(x?.kind)&&local.presentedPart?.(part))presented.set(x.kind+':'+x.index,x.tagIndex);}
   const p=this.profile,states=[];
   for(const x of p?.placements||[]){const d=p.definitions[x.tagIndex],key=x.kind+':'+x.index;if(!kinds.includes(x.kind)||presented.get(key)!==x.tagIndex||!d||d.editorOnly)continue;
    const scenery=x.kind==='scenery'?this.sceneryIdentity(x.index,x.tagIndex,x.sourceFileOffset):null;if(x.kind==='scenery'&&!scenery)continue;
    const pose=this.placedPose(local,x,d,scenery?.parentObject>=0);if(!pose)continue;
    states.push({id:'authored:'+key,tagIndex:x.tagIndex,tagPath:d.tagPath,mapHash:this.mapHash,scenarioPlacement:{kind:x.kind,index:x.index},...pose,bodyVitality:1,source:'authored-placement',...(scenery?{sceneryLighting:scenery}:{})});}
   this.authoredCache={scene:local.scene,host:this.sceneryHost,ready,states};
  }
  return this.authoredCache.states;
 }
 setLighting(adapter){this.lightAdapter=adapter;}
 getLightRequests(){return this.lightRequests||[];}
 // Renderer meshes provide camera/selection contacts; native Havok is not reconstructed.
 raycast(raycaster){return this.models?.ready?raycastEnvironment(this.models.group,raycaster):[];}
 queryTriangles(box,callback){
  if(!this.models?.ready)return;queryEnvironmentTriangles(this.models.group,box,callback);
 }
}
export function applyEnvironmentGeometry(mesh,map,state,environment){
 const enabled=!!environment?.models?.ready,ranges=(window.HaloHost||window.parent).HaloEnvironment?.ranges(map,enabled?state?.replaced:state?.removed)||[{start:0,count:map.triangleCount*3}],absent=mesh.userData.machineMask??null,key=JSON.stringify(ranges)+(absent?'|absent:'+absent.key:'');
 if(mesh.userData.environmentRangeKey!==key){mesh.userData.environmentRangeKey=key;mesh.geometry.clearGroups();for(const r of ranges)mesh.geometry.addGroup(r.start,r.count,0);if(!Array.isArray(mesh.material))mesh.material=[mesh.material];// userData.machineMask: the baked triangles of device machines (machine-collision.js machineBakedMask).
  mesh.userData.triangleEnabled=t=>{if(absent&&absent.disabled[t])return false;const offset=t*3;return ranges.some(r=>offset>=r.start&&offset<r.start+r.count);};}
 // Collision ignores editor markers. Leave their camera-filtered instance
 // buffer alone while updating the recorded solid object transforms.
 if(enabled){environment.models.update(state?.objects||[],null,false);prepareEnvironmentCollision(environment.models.group);mesh.userData.environmentRaycast=(raycaster,hits)=>hits.push(...environment.raycast(raycaster));mesh.userData.environmentTriangles=(box,callback)=>environment.queryTriangles(box,callback);}else{delete mesh.userData.environmentRaycast;delete mesh.userData.environmentTriangles;}
}
export class EnvironmentCanvas extends GroundWeaponCanvas {
 constructor(canvas,context,mapHash,refresh){super(canvas,context,refresh,()=>({update:()=>{},ready:false}));this.environment=new Environment(this.scene,mapHash,refresh);}
  draw(camera,state,bounds){super.draw(camera,null,bounds,c=>{this.environment.update(state,c);if(this.environment.models)this.weapons=this.environment.models;});}
 obstructionDistance(origin,direction,maxDistance,state){if(!this.environment.models?.ready)return maxDistance;this.environment.models.update(state?.objects||[],null,false);invalidateEnvironmentCollision(this.environment.models.group);const ray=new T.Raycaster(new T.Vector3(...origin),new T.Vector3(...direction),.05,maxDistance);return this.environment.raycast(ray)[0]?.distance??maxDistance;}
}
