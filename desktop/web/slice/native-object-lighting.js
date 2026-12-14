import * as T from './three.module.js';
import {lightingSubjectRoots,orderedLightingRoots} from './lighting-subject-registry.js';
import { loadMaterialResources, slotTexture, slotTextureReady } from './native-material-resources.js';
import './native-particle-functions.js';
import {prepareNativeTexture} from './native-texture-dds.js';
import {LightingInputCache} from './object-input-cache.js';
// Scene-structure version (11-20): Object3D add/remove/clear/attach bump it, so update()'s per-root mesh lists
// rebuild only when a subtree changed shape; visibility is still read live per node every tick. The per-tick
// traverseVisible over every subject subtree was ~1.5 ms of the frame (11-20 profile).
// Per-node subtree versions: a change bumps the node and every ancestor, so a subject root's cache only rebuilds
// when something under IT changed (a global version rebuilt every root's list on every pooled effect sprite add
// or remove: ~0.15 ms of walks a frame, 11-20 profile).
const sceneStructure={version:1};
const bumpSubtree=node=>{for(let n=node;n;n=n.parent)n.__subtreeVersion=(n.__subtreeVersion||0)+1;};
for(const name of ['add','remove','clear','attach']){const original=T.Object3D.prototype[name];if(typeof original!=='function'||original.__haloStructureVersion)continue;
 const wrapped=function(...args){sceneStructure.version++;bumpSubtree(this);if(name==='attach'||name==='add')for(const child of args)if(child&&child.isObject3D&&child.parent&&child.parent!==this)bumpSubtree(child.parent);return original.apply(this,args);};
 wrapped.__haloStructureVersion=true;T.Object3D.prototype[name]=wrapped;}
function sceneStructureVersion(){return sceneStructure.version;}
// Per-tick lighting (11-22): besides the posed world of the tick (which the worldTick reuse decision covers), update()
// reads the view (world camera matrices, layers, height, culling, the foreground pass camera) and this instance's own
// state (updateKey below). A reuse draw whose keys equal the presented draw's skips the update: it would write the same
// uniforms, caches and shadow inputs again. HaloPrototype.lightingPerTick=false updates every draw as before.
export function lightingViewKey(worldCamera,foregroundPass,height,cullLighting){
 const fg=foregroundPass?.enabled?foregroundPass.camera??null:null;
 worldCamera.updateMatrixWorld();fg?.updateMatrixWorld();
 let key=(cullLighting?'c':'u')+height+'|'+worldCamera.layers.mask+'|'+(worldCamera.isOrthographicCamera?'o':'p')+'|'+(foregroundPass?.enabled?foregroundPass.roots?.size??foregroundPass.roots?.length??-1:-1);
 const w=worldCamera.matrixWorld.elements,p=worldCamera.projectionMatrix.elements;for(let i=0;i<16;i++)key+=','+w[i];for(let i=0;i<16;i++)key+=','+p[i];
 if(fg){key+='|fg'+fg.layers.mask;const fw=fg.matrixWorld.elements,fp=fg.projectionMatrix.elements;for(let i=0;i<16;i++)key+=','+fw[i];for(let i=0;i<16;i++)key+=','+fp[i];}
 return key;
}
// Pre-order list of the nodes under root (root included) that carry a material, each with the chain of nodes
// between root and itself: shownUnder(entry) equals traverseVisible reaching it once root is known visible.
function subtreeMaterialNodes(root,cache){
 const version=root.__subtreeVersion||0;let c=cache.get(root);if(c&&c.version===version)return c.entries;
 const entries=[];const walk=(node,chain)=>{if(node.material)entries.push({node,chain});const next=node===root?chain:chain.concat(node);for(const child of node.children)walk(child,next);};
 walk(root,[]);cache.set(root,{version,entries});return entries;
}
function shownUnder(entry){if(!entry.node.visible)return false;const chain=entry.chain;for(let i=0;i<chain.length;i++)if(!chain[i].visible)return false;return true;}
import {LightingCoverage} from './lighting-coverage.js';
import {updateVisibleWorldMatrices} from './native-particle-depth.js';
import {submittedMinimumLighting} from './lighting-minimum.js';
import {installBeneathSceneRadiance} from './scene-radiance.js';
import {evaluateObjectFunction} from './native-object-functions.js';
import {animatedMaterialParameter} from './native-material-functions.js';
import {setParticleLightingSource} from './native-particle-tint.js';
// Lighting update memo (11-21): the animated material parameters and the object-function inputs they read depend on
// the game tick, the owner's Functions block and the root's imports only, so one evaluation per tick serves every
// root with the same inputs (shared armor materials under eight players, and a tick drawn more than once); the
// shield channel is evaluated once per root; constant per-material facts are kept on the entry. All exact.
// HaloPrototype.lightingUpdateMemo=false evaluates everything per material per draw as before.
const functionCurve=(data,x)=>globalThis.HaloNativeFunctions.evaluateTagProperty({Function:{Data:data}},[x]);
const shieldFunctions=new WeakMap(),noOwner={};
// An animation whose functions all pass animatedMaterialParameter's type and data checks raises, in the plain path, only
// input errors (in function order): the memo key builder can then report an input error itself.
function keyableAnimation(anim){try{return anim.functions.every(fn=>Number.isInteger(fn.type)&&fn.type>=0&&fn.type<=8&&fn.type!==7&&typeof fn.data==='string'&&atob(fn.data).length>=32);}catch{return false;}}
function shieldFunctionOf(functions){if(!functions||typeof functions!=='object')return null;let fn=shieldFunctions.get(functions);if(fn===undefined){fn=functions.find(f=>f.ExportName?.text==='shield_intensity')??null;shieldFunctions.set(functions,fn);}return fn;}

// halo3.dll 1801712A8 periodic table (18089DE70), exported by desktop/tools/build-native-periodic-table.cjs.
// Shared by surface emission and dynamic attachment functions; prepare before the first draw.
let periodicTable=null,periodicTableError=null,periodicTableLoad=null;
export function nativePeriodicTable(){
 periodicTableLoad??=fetch('assets/native-periodic-functions.json').then(r=>{if(!r.ok)throw Error('Native periodic table '+r.status);return r.json();}).then(j=>{
  if(j?.schema!=='halo3-native-periodic-table/v1'||j.dllSha256!=='b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63')throw Error('Native periodic table identity mismatch');
  const bytes=(r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(j.table));if(bytes.length!==12*1024)throw Error('Native periodic table size');periodicTable=bytes;globalThis.HaloNativeFunctions.setPeriodicTable(bytes);
 }).catch(error=>{periodicTableError=error.message;});
 return periodicTable;
}

// P: DEPTH_FUNC is not client-cached by Chromium's WebGL; each getParameter is a
// synchronous GPU-process round trip that waits for the frame's queued map
// commands (~1 ms/frame in playback profiles). WebGL can change it only through
// depthFunc() on the context (Three's state calls it too), so record valid calls
// on this context from one initial query. Context loss/restore resets GL state,
// so the next read queries again.
const DEPTH_FUNCS=new Set([0x0200,0x0201,0x0202,0x0203,0x0204,0x0205,0x0206,0x0207]),depthFunctionTrackers=new WeakMap();
export function trackedDepthFunction(gl){
 let t=depthFunctionTrackers.get(gl);
 if(!t){
  const original=gl.depthFunc;if(typeof original!=='function')return (globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_FUNC);
  t={value:null};depthFunctionTrackers.set(gl,t);
  gl.depthFunc=function(func){const result=original.call(this===undefined||this===globalThis?gl:this,func);t.value=DEPTH_FUNCS.has(func)&&!gl.isContextLost?.()?func:null;return result;};
  const invalidate=()=>{t.value=null;};gl.canvas?.addEventListener?.('webglcontextlost',invalidate);gl.canvas?.addEventListener?.('webglcontextrestored',invalidate);
 }
 if(t.value===null||gl.isContextLost?.())t.value=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_FUNC);
 return t.value;
}
// Same for DEPTH_RANGE (also a synchronous query). GL clamps both values to
// [0,1] and stores GLfloat, which is what getParameter returns.
const depthRangeTrackers=new WeakMap();
function trackedDepthRange(gl){
 let t=depthRangeTrackers.get(gl);
 if(!t){
  const original=gl.depthRange;if(typeof original!=='function')return (globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_RANGE);
  t={value:null};depthRangeTrackers.set(gl,t);
  gl.depthRange=function(near,far){const result=original.call(this===undefined||this===globalThis?gl:this,near,far);const n=Number(near),f=Number(far);t.value=Number.isFinite(n)&&Number.isFinite(f)&&Math.fround(n)<=Math.fround(f)&&!gl.isContextLost?.()?Float32Array.of(Math.min(1,Math.max(0,n)),Math.min(1,Math.max(0,f))):null;return result;};
  const invalidate=()=>{t.value=null;};gl.canvas?.addEventListener?.('webglcontextlost',invalidate);gl.canvas?.addEventListener?.('webglcontextrestored',invalidate);
 }
 if(t.value===null||gl.isContextLost?.())t.value=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_RANGE);
 return t.value&&Float32Array.from(t.value);
}
// Projected-shadow caster eligibility of a world object (halo3.dll, retail):
// 252AD2 adds the visible slot through 252540 with arg6 = slot flag bit 1, the
// bit 2a05f4 requires. 252734 (252811..252831) sets it to
//   (throttle flags [180A7E060] bit 3) || !(cluster-reference byte +1 & 2),
// and 343678 writes that byte's bit 1 as !28b22c(object) (34372D..343734).
// 28b22c: object +6 bit 0 or definition flags (+2) bit 0 -> no; lightmap shadow
// mode (+0x18) 0 -> type <= 2; 1 -> no; otherwise type not in {3,5,9}.
// [180A7E060] is the copied performance_throttles entry flags (185CB8) plus the
// MCC graphics bits 0,1,2,4,5 (0D8640..0D88F7), so bit 3 is the entry's own
// flag 8 (controls.flags & 8). Only the definition part is applied: the runtime
// object +6 bit can only exclude more and is not reconstructed (assumed clear).
function nativeShadowEligibility(definition,special=false){
 if(special)return{eligible:true,reason:'throttle flag 8: every visible object carries the shadow bit'};
 const type=definition?.ObjectType?.Halo3Retail?.value,mode=definition?.LightmapShadowMode?.value,flags=definition?.ObjectFlags?.FlagsMCC?.value;
 if(![type,mode,flags].every(Number.isInteger))return{eligible:true,reason:'object definition unavailable; eligibility unresolved'};
 if(flags&1)return{eligible:false,reason:'definition flag DoesNotCastShadow (28b22c +2 bit 0)'};
 if(mode===0)return type<=2?{eligible:true,reason:'mode 0, type '+type}:{eligible:false,reason:'lightmap shadow mode 0 allows only biped/vehicle/weapon (type '+type+')'};
 if(mode===1)return{eligible:false,reason:'lightmap shadow mode 1 (never)'};
 return type===3||type===5||type===9?{eligible:false,reason:'lightmap shadow mode '+mode+' excludes type '+type+' (equipment/projectile/sound scenery)'}:{eligible:true,reason:'mode '+mode+', type '+type};
}
// The user's MCC Halo 3 video settings (host HaloMccVideoSettings, GameUserSettings.ini), which
// halo3.dll applies to its throttle copy (1800D862C). HaloPrototype.mccShadowQuality (0/1/2)
// still overrides the shadow byte for A/B checks.
function mccVideoSettings(){
 const host=globalThis.window?.HaloMccVideoSettings??((globalThis.HaloHost||globalThis.window?.parent)||globalThis.window?.parent)?.HaloMccVideoSettings??null,override=globalThis.window?.HaloPrototype?.mccShadowQuality;
 return [0,1,2].includes(override)?{...(host?.available===false?{}:host||{}),available:true,shadowQuality:override}:host;
}
// Render camera +0x34 (28B2C0 reads [1846BB978]+0x34; the view holds its camera at +8, so camera +0x2C). For a player
// view 180282EC4 -> 1802A628C(camera, observer) writes it as observer +0x6C x 0.785 [846DF0], and observer +0x6C is the
// horizontal field of view / 70 deg [846F38] (1801815F4 at 181650). The multiplier is 0.16822 [846B98] only when
// 18017EB88 returns a field of view of exactly 0 (it returns 70 deg or the profile's). 1802A5790 (180286620's views)
// writes the unscaled +0x6C over it; that is not the player view. halo3-decorators.js RENDER_FOV_SCALE is the same factor.
const RENDER_CAMERA_FOV_SCALE=Math.fround(0.7850000262260437);
function horizontalFovScale(camera){
 const vertical=(camera.fov??70)*Math.PI/180,horizontal=2*Math.atan(Math.tan(vertical/2)*(camera.aspect??16/9));
 // OPT-IN (HaloPrototype.renderCameraFovScale=true) since 11-29 night: default playback was reported broken on the build that
 // applied it, cause not isolated; without the flag the scale is the earlier hfov / 70 deg.
 const k=globalThis.window?.HaloPrototype?.renderCameraFovScale===true?RENDER_CAMERA_FOV_SCALE:1;
 return Math.fround(Math.fround(Math.fround(horizontal)/Math.fround(1.2217304706573486))*k);
}
// P-14: DEPTH_WRITEMASK, same tracking contract. depthMask(flag) stores
// GLboolean(flag) (WebIDL ToBoolean), which getParameter(DEPTH_WRITEMASK) returns.
const depthMaskTrackers=new WeakMap();
function trackedDepthMask(gl){
 let t=depthMaskTrackers.get(gl);
 if(!t){
  const original=gl.depthMask;if(typeof original!=='function')return (globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_WRITEMASK);
  t={value:null};depthMaskTrackers.set(gl,t);
  gl.depthMask=function(flag){const result=original.call(this===undefined||this===globalThis?gl:this,flag);t.value=!gl.isContextLost?.()?!!flag:null;return result;};
  const invalidate=()=>{t.value=null;};gl.canvas?.addEventListener?.('webglcontextlost',invalidate);gl.canvas?.addEventListener?.('webglcontextrestored',invalidate);
 }
 if(t.value===null||gl.isContextLost?.())t.value=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DEPTH_WRITEMASK);
 return t.value;
}

// The recovered probe cache has an exact same-pose shortcut for specialized and
// partial probes, and for redraws within one film tick. LightingInputCache has
// already compared the authored pose by value, so those shortcuts do not need
// to serialize its arrays again for every visible actor on every frame.
export function reuseUnchangedProbeCache(previous,changed,subject,{clock,importance,seekEpoch=null}){
 if(!previous||previous.error||changed||!Number.isFinite(clock)||!Number.isFinite(importance)||clock<previous.clock)return null;
 // The value snapshot compares the three authored vector components. Fall
 // through for noncanonical inputs because the recovered signature serializes
 // the entire arrays, including any unexpected extra components.
 if(typeof subject.tag!=='string'||!Number.isFinite(subject.scale)||!Array.isArray(subject.position)||subject.position.length!==3||!Array.isArray(subject.up)||subject.up.length!==3||!Array.isArray(subject.basis)||subject.basis.length!==3||subject.basis.some(v=>!Array.isArray(v)||v.length!==3))return null;
 const frame=Math.floor(clock)|0;
 if(Number.isInteger(seekEpoch)?previous.seekEpoch!==seekEpoch:frame-previous.frame>1)return null;
 if(!previous.partialPacket&&!previous.specialized&&frame!==previous.frame)return null;
 return {...previous,clock,frame,seekEpoch,queriesMade:0,reset:false};
}

// halo3_tag_test 140A4BF00 initializes one change color per authored
// change_colors entry: white, then a weighted pick among initial permutations
// whose variant is unset or the object's own, lerped lower->upper by
// position-seeded randoms and clamped to [0,1]. A slot beyond the authored
// entries is absent: readers (140A427F0; halo3.dll 3466a8) return false and
// leave a caller's value, but the object draw has none, it reads the zeroed
// cache slot: black (Halo3ObjectLighting.shaderChangeColors, in update).
// Only results that need neither the randoms nor an unrecorded variant resolve.
function authoredChangeColors(entries){
 const colors=[],unresolved=[];
 for(const [slot,entry]of (entries||[]).entries()){
  const permutations=entry.InitialPermutations||[];
  if(entry.Functions?.length){colors.push([1,1,1]);unresolved.push(slot+': runtime change-color functions');continue;}
  if(permutations.some(p=>p.VariantName?.value)){colors.push([1,1,1]);unresolved.push(slot+': variant-specific permutations need the recorded object variant');continue;}
  const weighted=permutations.filter(p=>p.Weight>0);
  if(!weighted.length){colors.push([1,1,1]);continue;}
  const rgb=b=>[b.Red,b.Green,b.Blue],first=rgb(weighted[0].ColorLowerBound);
  if(!weighted.every(p=>[rgb(p.ColorLowerBound),rgb(p.ColorUpperBound)].every(c=>c.every((v,i)=>v===first[i])))){colors.push([1,1,1]);unresolved.push(slot+': color depends on the position-seeded pick');continue;}
  colors.push(first.map(v=>Math.min(1,Math.max(0,v))));
 }
 return {colors,unresolved};
}

// NativeObjectBlock (MCC_OBJECT_UNIFORM_BLOCK_V1 in three.module.js): every non-sampler object*
// uniform moves into one std140 block, declared identically in both stages, so three's upload
// on each material switch skips them and setProgram binds the material's packed buffer instead.
// The block goes where the stage declared its first object uniform (or before the outermost
// #if around that declaration), so every use still follows its declaration.
// The large float arrays stay plain: three sends each with one uniform*fv call and no per-word
// compare, cheaper than packing them on every material switch (11-03 profile).
// HaloPrototype.objectUniformBlock=false (read at bind) keeps plain uniforms.
const objectBlockType=/^(?:float|int|bool|[ib]?vec[234])$/,objectBlockName=/^object[A-Z]\w*(?:\[\d+\])?$/,objectBlockPlain=new Set(['objectSimpleLights','objectSH','objectAtmosphere']);
// The rewrite is a pure function of the two sources. Every new material of an
// already-built variant (a weapon, vehicle or equipment instance revealed by a
// seek) asks for the same rewrite again, so results are kept by source text.
const objectBlockSources=new Map();
export function objectUniformBlockSource(vertex,fragment){
 const key=vertex+'\u0000'+fragment;let result=objectBlockSources.get(key);
 if(!result){result=buildObjectUniformBlockSource(vertex,fragment);if(objectBlockSources.size>=256)objectBlockSources.delete(objectBlockSources.keys().next().value);objectBlockSources.set(key,result);}
 return {vertex:result.vertex,fragment:result.fragment,members:[...result.members]};
}
function buildObjectUniformBlockSource(vertex,fragment){
 const members=new Map(),marker='\u0000NativeObjectBlock\u0000';
 const strip=source=>{let first=-1;
  const output=source.replace(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+([^;{}()]+);/g,(declaration,type,list,offset)=>{
   if(!objectBlockType.test(type))return declaration;
   const names=list.split(',').map(name=>name.replace(/\s+/g,'')),moved=names.filter(name=>objectBlockName.test(name)&&!objectBlockPlain.has(name.replace(/\[.*/,'')));
   if(!moved.length)return declaration;
   for(const name of moved){const key=name.replace(/\[.*/,''),entry=type+' '+name;if(members.has(key)&&members.get(key)!==entry)throw Error('NativeObjectBlock member '+key+' declared as '+members.get(key)+' and '+entry);members.set(key,entry);}
   const kept=names.filter(name=>!moved.includes(name)),rest=kept.length?'uniform '+type+' '+kept.join(',')+';':'';
   if(first>=0)return rest;
   first=offset;return marker+rest;
  });
  if(first<0)return output;
  // Outermost conditional block open at the first declaration: declare the block before it.
  let depth=0,open=-1;
  for(const match of source.slice(0,first).matchAll(/^[ \t]*#[ \t]*(if|ifdef|ifndef|endif)\b.*$/gm)){
   if(match[1]==='endif'){if(--depth===0)open=-1;}else if(depth++===0)open=match.index;
  }
  return open<0?output:output.slice(0,open)+marker+output.slice(open).replace(marker,'');
 };
 const v=strip(vertex),f=strip(fragment);
 if(!members.size)return {vertex,fragment,members:[]};
 const order=entry=>{const [type,name]=entry.split(' '),array=name.includes('[');return (array?0:4)+(({vec4:0,ivec4:0,bvec4:0,vec3:1,ivec3:1,bvec3:1,vec2:2,ivec2:2,bvec2:2})[type]??3);};
 const list=[...members.values()].sort((a,b)=>order(a)-order(b)||a.split(' ')[1].localeCompare(b.split(' ')[1]));
 const block='layout(std140) uniform NativeObjectBlock{\n'+list.map(entry=>(entry.startsWith('bool')||entry.startsWith('bvec')?'':'highp ')+entry+';').join('\n')+'\n};\n';
 return {vertex:v.replace(marker,block),fragment:f.replace(marker,block),members:list};
}

async function readSharedQueryBuffers(api,scene){
  const desktop=api?.MCCDesktop,q=scene?.nativeLightingQuery,hash=scene?.sourceMapHash;
  if(window.HaloPrototype?.sharedLightingQueries===false||typeof desktop?.native!=='function'||typeof desktop.sharedBuffer!=='function'||!Array.isArray(q?.files)||typeof hash!=='string')return null;
  const names=q.files.filter(f=>/^query-[a-zA-Z0-9-]+\.(bin|dds)$/.test(f)&&!/^query-object-texture-/.test(f));if(!names.length)return null;
  const reply=await desktop.native('lighting-query-buffers',{hash,files:names});
  let buffer=desktop.sharedBuffer(reply.channel);for(let i=0;!buffer&&i<100;i++){await new Promise(r=>setTimeout(r,20));buffer=desktop.sharedBuffer(reply.channel);}
  if(!buffer||!(buffer.byteLength>=reply.bytes))throw Error('Shared lighting query buffer missing');
  const U8=api.Uint8Array??Uint8Array,map=new Map();
  for(const [name,offset,length]of reply.files)map.set(name,new U8(buffer,offset,length));
  map.bytes=reply.bytes;map.readMs=reply.readMs;return map;
}
const queryBufferReads=new WeakMap();
// Starts the host read of a scene's lighting query files; the lighting of that scene takes it (sharedQueryBuffers).
export function prefetchLightingQueries(api,scene){
 if(!scene||queryBufferReads.has(scene)||window.HaloPrototype?.objectLighting===false)return;
 const read=readSharedQueryBuffers(api,scene);read.catch(()=>{});queryBufferReads.set(scene,read);
}

// Map-authored SH and material constants on existing replay meshes. This shares
// the established recovered Cook/Phong equations, not Three's fixed light rig.
// Material resources are map-authored. Runtime customization, multi-probe
// reflections and decal G-buffer interactions remain explicit fidelity gaps.
export class NativeObjectLighting {
 constructor(local){
  // Opt-in shadow casters load lazily so a missing module never breaks lighting.
  import('./native-shadow-casters.js').then(m=>{this.poseCasterModule=m;},e=>{this.poseCasterError=e.message;});
  this.local=local;this.api=(window.HaloHost||window.parent);this.entries=new Map();this.rejected=new WeakMap();this.pendingBindings=new Map();this.cache=new Map();this.status={state:'loading',nativeFrameParity:false};this.disposed=false;
  this.subjectInputs=new Map();this.activeSubjects=new Set();this.reasons=new Set();this.minimumBindings=new Map();
  // LocalScene.disabledAtmosphere layout: atmosphere[1].w < 0 disables scattering.
  this.disabledAtmosphere=new Float32Array([0,0,0,0,0,0,0,-1,...new Array(20).fill(0)]);this.frameAtmosphere=new Float32Array(this.disabledAtmosphere);this.customAtmospheres=new Map();
  this.fogEye={value:new T.Vector3()};this.fogEyeValid={value:false};
  // GPU simple dynamic lights shared by every bound material (slice/native-dynamic-lights.js).
  this.simpleLightData={value:new Float32Array(8*20)};this.simpleLightCount={value:0};
  this.coverage=new LightingCoverage();
  this.resourceErrors=new Map();
  // static_prt_* transfer: per render-model tag (prtModel) and per viewer geometry (attachPrt).
  this.prtModels=new Map();this.prtGeometry=new WeakMap();this.prtMaterials=new WeakMap();this.prtEnabled={value:false};
  const base=local.sourceUrl;const read=async(file,binary=false)=>{if(!/^query-[a-zA-Z0-9-]+\.(json|bin|dds)$/.test(file)&&!/^cook-[a-z0-9]+\.bin$/.test(file))throw Error('Unsafe lighting resource');const r=await fetch(new URL(file,base));if(!r.ok)throw Error('Lighting resource unavailable: '+file);return binary?new Uint8Array(await r.arrayBuffer()):r.json();};
  this.readResource=read;
  // Load/prepare phase timings (11-27 native-only double-work audit): status.loadTimings / status.prepareTimings, ms.
  const loadTimings=this.status.loadTimings={startedAt:performance.now()};const lap=(t,k,t0)=>{t[k]=Math.round(performance.now()-t0);return performance.now();};
  this.promise=(async()=>{
   const replayMap=((window.HaloHost||window.parent)?.HALO_REPLAY||window.HALO_REPLAY)?.map;let t0=performance.now();
   // The query buffers come from the host in one shared buffer when it can (sharedQueryBuffers); any file it lacks, and any
   // failure, falls back to the page fetch as before.
   const shared=await this.sharedQueryBuffers(local).catch(e=>{loadTimings.sharedError=String(e?.message||e);return null;});
   t0=lap(loadTimings,'sharedQueryBuffers',t0);loadTimings.shared=shared?{files:shared.size,bytes:shared.bytes,hostReadMs:Math.round(shared.readMs)}:null;
   const readBinary=shared?f=>shared.get(f)??read(f,true):f=>read(f,true);
   this.queries=await this.api.Halo3PlaybackProbes.create(local.scene,f=>read(f),readBinary,{eldoLikeObjectLighting:replayMap?.sceneryLighting?.eldoLikeObjectLighting===true,functions:globalThis.HaloNativeFunctions});
   t0=lap(loadTimings,'probeQueries',t0);
   // Whether this map's lighting data defines an object by tag path: scenes that create subjects for models loaded
   // outside the lighting data (replay-overlays.js lightProjectile) ask before registering one.
   if(globalThis.HaloLightingSubjects){const queries=this.queries;globalThis.HaloLightingSubjects.objectDefined=tag=>queries.objects?.has(tag)===true;}
   this.status.queryResources=this.queries.resourceLoad;
   // Particle tint from lightmap (native-particle-tint.js): the parent object's lighting record, taken as the
   // object probe query at the effect point (projectile type 5: one downward ray, radius clamped to 0.05).
   {const queries=this.queries;setParticleLightingSource(position=>queries.sampleAt(position.map(Math.fround),[0,0,1],0.05,5));}
   // Replay meshes preserve Halo's top-origin UVs, as does preview.modelTexture.
   // Both original DDS rows and decoded normal-map PNGs must use that origin.
   t0=performance.now();this.resources=await loadMaterialResources(local,this.queries.materials,{topOriginUv:true});
   t0=lap(loadTimings,'materialResources',t0);loadTimings.textures=this.resources.textures?.size??null;loadTimings.cubes=this.resources.cubes?.size??null;
   this.lookups=[];for(const name of ['cc0236','dd0236','c78d78']){const meta=local.scene.cookLighting.resources.find(r=>r.name===name),bytes=await read(meta.file,true);const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');if(digest!==meta.sha256||bytes.length!==8192)throw Error('Cook lookup identity mismatch');const texture=new T.DataTexture(new Uint16Array(bytes.buffer),32,32,T.RGBAFormat,T.HalfFloatType);texture.minFilter=texture.magFilter=T.LinearFilter;texture.needsUpdate=true;this.lookups.push(texture);}
   // Native objects fog per vertex like BSP parts (entry_points.fx 463 /
   // 261-266): out = (lit*extinction + inscatter*BLEND_FOG_INSCATTER_SCALE).
   // Same compute_scattering port as the map program, renamed to object uniforms.
   const vs=local.nativeShaderSources.vs;this.atmosphereChunk=vs.split('// BEGIN NATIVE ATMOSPHERE')[1].split('// END NATIVE ATMOSPHERE')[0].replace(/\batmosphere\[/g,'objectAtmosphere[').replace('void nativeScattering(','void objectScattering(');
   const fs=local.nativeShaderSources.fs;this.helpers=fs.split('// BEGIN NATIVE COOK AREA')[1].split('// END NATIVE COOK AREA')[0]+fs.split('// BEGIN NATIVE COOK ANALYTIC')[1].split('// END NATIVE COOK ANALYTIC')[0];
   lap(loadTimings,'lookupsAndShaders',t0);loadTimings.totalMs=Math.round(performance.now()-loadTimings.startedAt);
   this.status.state='ready';if(this.disposed){this.dispose();return;}
   // Object parts drawn only by their authored shader (ground-weapons.js showBound) ask for the bind themselves: a hidden
   // material never reaches the draw that binds the others.
   if(globalThis.HaloLightingSubjects)globalThis.HaloLightingSubjects.bindMaterial=material=>!this.disposed&&this.enabled!==false&&!!material.userData.nativeMaterial&&!!this.bind(material,material.userData.nativeMaterial);
   local.refresh?.();
  })().catch(e=>{this.status={state:'unsupported',reason:e.message,nativeFrameParity:false};local.refresh?.();});
 }
 // 11-27: the host reads the object-lighting query files (the set halo3-playback-probes.js loadQueryBuffers takes: .bin/.dds
 // minus query-object-texture-*) into one WebView2 shared buffer, 16-byte aligned per file, and the page reads views of it.
 // Before, the page fetched each file through the host's UI-thread resource callback (Guardian: 1,239 files, 141.6 MB,
 // 3.8 s). Views are made with the probe module's realm Uint8Array so loadQueryBuffers keeps them without a copy.
 // HaloPrototype.sharedLightingQueries=false keeps the page fetch.
 // The read local-world.js began once the scene file named the files (prefetchLightingQueries), else one now.
 async sharedQueryBuffers(local){const started=queryBufferReads.get(local.scene);queryBufferReads.delete(local.scene);return started??readSharedQueryBuffers(this.api,local.scene);}
 bind(material,source){
  // The opt-in Sentinel foreground candidate owns its compile hook. If object
  // lighting starts between its precompile and the next slice draw, refuse to
  // layer a second source shader on the same material.
  if(material.userData?.sentinelForeground)return null;
  const known=this.entries.get(material);if(known)return known;
  if(!material.isMeshStandardMaterial)return null;
  const revision=this.resourceRevision||0,rejected=this.rejected.get(material);
  if(rejected&&rejected.revision===revision&&rejected.queries===this.queries&&rejected.model===source.model&&rejected.index===source.index&&rejected.name===source.name)return null;
  const binding=this.queries.material(source.model,source.index,source.name);if(!binding)return this.rejectBinding(material,source,revision,this.queries.materialIssue?.(source.model,source.index,source.name)||'No unambiguous map-authored material binding');
  if(this.resourceErrors.has(binding.sourceTag))return this.rejectBinding(material,source,revision,this.resourceErrors.get(binding.sourceTag));
  // Terrain shaders on objects (rmtr, e.g. Sandbox forge blocks stone_box_objects): the host draws them from its own copy of the
  // binding (NativeRenderer ObjectTerrains: blend map + four layers, terrain_fx static_sh); the page loads none of their maps and
  // sends the shader tag id (record word 200). The browser draw keeps the model's fallback map.
  const terrain=binding.sourceGroup.trim()==='rmtr';
  if(terrain&&!Number.isInteger(binding.tagId))return this.rejectBinding(material,source,revision,'Terrain shader tag id unavailable');
  if(!terrain&&!material.userData.playerEmblem&&(binding.textures||[]).some(t=>!slotTextureReady(this.resources,t.name,t.resource.file))){if(!this.pendingBindings.has(binding.sourceTag)){const pending=this.resources.ensure(binding).then(()=>{this.pendingBindings.delete(binding.sourceTag);this.resourceRevision=(this.resourceRevision||0)+1;this.local.refresh?.();}).catch(e=>{this.pendingBindings.delete(binding.sourceTag);this.resourceErrors.set(binding.sourceTag,e.message);this.status.resourceError=e.message;this.local.refresh?.();});this.pendingBindings.set(binding.sourceTag,pending);}return null;}
  const a=new Map(binding.arguments.map(p=>[p.name,p.value])),c=new Map(binding.categories.map(p=>[p.name,p.value])),b=new Map(binding.booleans.map(p=>[p.name,p.value]));
  if(!Number.isFinite(binding.diffuseCoefficient))return this.rejectBinding(material,source,revision,'Authored diffuse coefficient unavailable');
  const value=(name,fallback)=>a.get(name)?.[0]??fallback,vec=(name,fallback)=>a.get(name)?.slice(0,3)??fallback;
  const uniforms={objectProbeEnabled:{value:false},objectSH:{value:new Float32Array(40)},objectDirection:{value:new T.Vector3()},objectIntensity:{value:new T.Vector3()},objectDiffuse:{value:binding.diffuseCoefficient},objectAlbedo:{value:new T.Vector3(...vec('albedo_color',[1,1,1]))},objectAuthoredAlbedo:{value:c.get('albedo')==='default'},objectModel:{value:0},objectMask:{value:c.get('specular_mask')==='specular_mask_from_diffuse'},objectPower:{value:new T.Vector4(value('normal_specular_power',1),value('glancing_specular_power',1),value('fresnel_curve_steepness',1),value('albedo_specular_tint_blend',0))},objectScale:{value:new T.Vector4(value('specular_coefficient',0),value('analytical_specular_contribution',0),value('area_specular_contribution',0),value('analytical_anti_shadow_control',0))},objectNormalTint:{value:new T.Vector3(...vec('normal_specular_tint',[0,0,0]))},objectGlancingTint:{value:new T.Vector3(...vec('glancing_specular_tint',[0,0,0]))},cookFresnel:{value:new T.Vector3(...vec('fresnel_color',[0,0,0]))},cookTint:{value:new T.Vector3(...vec('specular_tint',[0,0,0]))},cookParameters:{value:new T.Vector4(value('specular_coefficient',0),value('albedo_blend',0),value('environment_map_specular_contribution',0),value('roughness',1))},cookTintAlbedo:{value:b.get('albedo_blend_with_specular_tint')===true},noiseAMap:{value:this.lookups[0]},noiseBMap:{value:this.lookups[1]}};
  uniforms.objectOrder3={value:b.get('order3_area_specular')===true};uniforms.objectArea7={value:this.lookups[2]};uniforms.objectGeometryPass={value:false};
  const slots=new Map((binding.textures||[]).map(t=>[t.name,t])),albedo=c.get('albedo'),decal=binding.sourceGroup.trim()==='rmd';
  const available=name=>this.resources.textures.has(slots.get(name)?.resource.file);
  const maskTexture=c.get('specular_mask')==='specular_mask_from_texture'&&available('specular_mask_texture'),materialTexture=b.get('use_material_texture')===true&&available('material_texture');
  uniforms.objectSpecularTextureEnabled={value:true};uniforms.objectMaterialTextureEnabled={value:true};
  // H3EK cook_torrance_fx.hlsl_include:386-453/1535-1698 (cook_torrance_pbr_maps):
  // material_texture is sampled unconditionally (.r specular coefficient, .g
  // roughness) and spec_tint_map is sampled at the raw texcoord through its
  // native bitmap view. Missing either input keeps the branch unsupported.
  const pbrMaps=c.get('material_model')==='cook_torrance_pbr_maps',pbrMaterial=pbrMaps&&available('material_texture');
  const pbrTintSlot=slots.get('spec_tint_map'),pbrTint=pbrMaps&&pbrTintSlot?this.resources.textures.get(pbrTintSlot.resource.file)??null:null,pbrTintView=pbrTint?.userData.nativeTransfer??null;
  const pbrTintReady=!!pbrTint&&(pbrTintView==='linear'||pbrTintView==='srgb');
  uniforms.objectSpecTintMap={value:pbrTintReady?pbrTint:null};uniforms.objectSpecTintTransform={value:new T.Vector4(1,pbrTint?.userData.nativeSource?.flipSampleY?-1:1,0,pbrTint?.userData.nativeSource?.flipSampleY?1:0)};uniforms.objectPbrDiffuseFromTexture={value:b.get('use_material_texture')===true};
  const maskSupported=['no_specular_mask','specular_mask_from_diffuse'].includes(c.get('specular_mask'))||maskTexture;
  for(const [slot,label]of [['specular_mask_texture','Specular'],['material_texture','Material']]){const s=slots.get(slot),texture=slotTexture(this.resources,slot,s?.resource.file)||null;uniforms['object'+label+'Map']={value:texture};const transform=[...(s?.transform||[1,1,0,0])];if(texture?.userData.nativeSource?.flipSampleY){transform[1]=-transform[1];transform[3]=1-transform[3];}uniforms['object'+label+'Transform']={value:new T.Vector4(...transform)};}
  uniforms.objectSingleRoughness={value:value('roughness',1)};uniforms.objectSingleTint={value:new T.Vector3(...vec('specular_tint',[0,0,0]))};
  // Halogram render methods (rmhg; H3EK halogram_fx.hlsl_include): material_type none (no
  // lighting), no bump/alpha test/specular mask/environment map; the entry point adds
  // APPLY_OVERLAYS (overlays_fx: overlay, then edge fade) to the self-illumination before fog.
  // Options without a port here are refused with their name.
  const halogram=binding.sourceGroup.trim()==='rmhg';
  if(halogram){
   // self_illumination: material_type none leaves emission as the only output, so an option with no
   // port below (illumModes, e.g. multilayer_additive) would add black. Refusing it makes
   // Environment.nativeModel keep an unchanged placement in the map pass, which ports it (Guardian ring
   // halogram and dataplates, Descent holo panels, Icebox banners, Snowbound storage glow).
   for(const [category,allowed]of [['self_illumination',['off','simple','3_channel_self_illum','plasma','multilayer_additive','from_diffuse','illum_detail','meter','self_illum_times_diffuse','scope_blur']],['warp',['none','from_texture']],['soft_fade',['off']],['distortion',['off']],['blend_mode',['opaque','additive','alpha_blend','pre_multiplied_alpha']],['overlay',['none','additive','additive_detail','multiply','multiply_and_additive_detail']],['edge_fade',['none','simple']]]){
    const option=c.get(category);if(option!==undefined&&!allowed.includes(option))return this.rejectBinding(material,source,revision,'Unsupported halogram '+category+' '+option);
   }
  }
  // H3EK alpha_test_fx.hlsl_include calc_alpha_test_on_ps ('simple'): alpha = alpha_test_map.a.
  // DX11 colour and albedo passes clip(alpha - 0.5) unless the material model is cook_torrance,
  // two_lobe_phong, default_skin, glass or organism (IS_NOT_ATOC_MATERIAL); shadow_generate
  // always clips (casterAlphaTest). Older prepared scenes export these bindings without the map.
  const alphaTest=c.get('alpha_test')??'none';
  if(alphaTest!=='none'&&alphaTest!=='simple')return this.rejectBinding(material,source,revision,'Unsupported alpha_test '+alphaTest);
  const alphaSlot=slots.get('alpha_test_map'),alphaTexture=alphaTest==='simple'?slotTexture(this.resources,'alpha_test_map',alphaSlot?.resource.file)||null:null;
  if(alphaTest==='simple'&&!alphaTexture)return this.rejectBinding(material,source,revision,'Authored alpha_test_map unavailable; refresh prepared map');
  const alphaTransform=[...(alphaSlot?.transform||[1,1,0,0])];if(alphaTexture?.userData.nativeSource?.flipSampleY){alphaTransform[1]=-alphaTransform[1];alphaTransform[3]=1-alphaTransform[3];}
  uniforms.objectAlphaTestMap={value:alphaTexture};uniforms.objectAlphaTestTransform={value:new T.Vector4(...alphaTransform)};
  uniforms.objectAlphaClip={value:!!alphaTexture&&!['cook_torrance','two_lobe_phong','default_skin','glass','organism'].includes(c.get('material_model'))};
  const extraDetail=['two_detail','detail_blend','three_detail_blend','two_detail_overlay'].includes(albedo);
  const sourceAlbedo=albedo==='constant_color'||available('base_map')&&available('detail_map')&&['default','two_change_color','four_change_color','two_detail','detail_blend','three_detail_blend','two_detail_overlay'].includes(albedo)&&(!albedo.includes('change_color')||available('change_color_map'))&&(!extraDetail||available('detail_map2'))&&(albedo!=='three_detail_blend'||available('detail_map3'))&&(albedo!=='two_detail_overlay'||available('detail_map_overlay'));
  const sourceDecal=decal&&((albedo==='diffuse_only'&&available('base_map'))||(albedo==='change_color'&&available('change_color_map'))||(albedo==='emblem_change_color'&&!!material.userData.playerEmblem))&&(['alpha_blend','pre_multiplied_alpha'].includes(c.get('blend_mode'))||
   // multiply / double_multiply (H3EK decal_fx default_ps: sample_diffuse, then fade_out with fade 1 on a model, blended DST_COLOR x
   // ZERO / SRC_COLOR into the albedo target): the base map is the blend factor, set up with the object shaders' multiply below.
   // Warehouse crates' ware_decal_unscdf_flag, the medical crates' medical_decals. Applied to the lit surface (specular included).
   albedo==='diffuse_only'&&['multiply','double_multiply'].includes(c.get('blend_mode')))&&c.get('tinting')==='none';
  // A render_method decal only modifies the surface beneath it. Drawn through
  // the generic fallback it becomes an opaque quad (e.g. a multiply stain's
  // white field), so an unreproduced decal permutation is not drawn at all.
  if(decal&&!sourceDecal){material.visible=false;return this.rejectBinding(material,source,revision,'Unsupported decal albedo, tint or blend permutation; not drawn');}
  if(!decal&&!terrain&&!sourceAlbedo)return this.rejectBinding(material,source,revision,'Unprepared authored albedo permutation '+albedo);
  uniforms.objectAlbedoMode={value:({constant_color:1,two_detail:2,detail_blend:3,three_detail_blend:4,two_detail_overlay:5})[albedo]??0};
  uniforms.objectAlbedoAlpha={value:a.get('albedo_color')?.[3]??1};uniforms.objectSourceAlbedo={value:sourceAlbedo||(sourceDecal&&!material.userData.playerEmblem)};uniforms.objectChangeCount={value:sourceAlbedo?(albedo==='two_change_color'?2:albedo==='four_change_color'?4:0):0};uniforms.objectDecal={value:sourceDecal};uniforms.objectDecalChange={value:sourceDecal&&albedo==='change_color'};
  for(const [slot,label]of [['base_map','Base'],['detail_map','Detail'],['detail_map2','Detail2'],['detail_map3','Detail3'],['detail_map_overlay','DetailOverlay'],['change_color_map','Change']]){const s=slots.get(slot),texture=this.resources.textures.get(s?.resource.file)||null;uniforms['object'+label+'Map']={value:texture};const transform=[...(s?.transform||[1,1,0,0])];if(texture?.userData.nativeSource?.flipSampleY){transform[1]=-transform[1];transform[3]=1-transform[3];}uniforms['object'+label+'Transform']={value:new T.Vector4(...transform)};uniforms['object'+label+'Gamma']={value:texture?.userData.nativeTransfer?1:s?.resource.gamma??1};}
  // overlays_fx (halograms): overlay mode, maps in their native view, and edge fade. Parameter
  // fallbacks are the H3EK option defaults (overlay_*/edge_fade_simple.render_method_option):
  // overlay_tint white, overlay_intensity 1, edge_fade_center_tint white, edge tint black, power 1.
  uniforms.objectOverlayMode={value:halogram?Math.max(0,['none','additive','additive_detail','multiply','multiply_and_additive_detail'].indexOf(c.get('overlay')??'none')):0};
  for(const [slot,label]of [['overlay_map','Overlay'],['overlay_detail_map','OverlayDetail'],['overlay_multiply_map','OverlayMultiply']]){const s=slots.get(slot),texture=halogram?this.resources.textures.get(s?.resource.file)||null:null;uniforms['object'+label+'Map']={value:texture};const transform=[...(s?.transform||[1,1,0,0])];if(texture?.userData.nativeSource?.flipSampleY){transform[1]=-transform[1];transform[3]=1-transform[3];}uniforms['object'+label+'Transform']={value:new T.Vector4(...transform)};uniforms['object'+label+'Gamma']={value:texture?.userData.nativeTransfer?1:s?.resource.gamma??1};}
  for(const label of ({1:['Overlay'],2:['Overlay','OverlayDetail'],3:['Overlay'],4:['Overlay','OverlayDetail','OverlayMultiply']})[uniforms.objectOverlayMode.value]||[])if(!uniforms['object'+label+'Map'].value)return this.rejectBinding(material,source,revision,'Authored halogram '+label.replace(/([A-Z])/g,' $1').trim().toLowerCase()+' map unavailable; refresh prepared map');
  uniforms.objectOverlayTint={value:new T.Vector3(...vec('overlay_tint',[1,1,1]))};uniforms.objectOverlayIntensity={value:value('overlay_intensity',1)};
  // warp_fx calc_warp_from_texture_ps: texcoord += warp_map.xy * (warp_amount_x, warp_amount_y) before
  // every later sample. warp_from_texture.render_method_option defaults: amounts 1, warp_map
  // color_black_alpha_black (no offset), so a binding without a warp_map warps nothing.
  const warpSlot=halogram&&c.get('warp')==='from_texture'?slots.get('warp_map'):null,warpTexture=warpSlot?slotTexture(this.resources,'warp_map',warpSlot.resource.file)||null:null;
  const warpTransform=[...(warpSlot?.transform||[1,1,0,0])];if(warpTexture?.userData.nativeSource?.flipSampleY){warpTransform[1]=-warpTransform[1];warpTransform[3]=1-warpTransform[3];}
  uniforms.objectWarpMap={value:warpTexture};uniforms.objectWarpTransform={value:new T.Vector4(...warpTransform)};uniforms.objectWarpAmount={value:new T.Vector2(value('warp_amount_x',1),value('warp_amount_y',1))};
  uniforms.objectEdgeFade={value:halogram&&c.get('edge_fade')==='simple'};uniforms.objectEdgeCenterTint={value:new T.Vector3(...vec('edge_fade_center_tint',[1,1,1]))};uniforms.objectEdgeEdgeTint={value:new T.Vector3(...vec('edge_fade_edge_tint',[0,0,0]))};uniforms.objectEdgeFadePower={value:value('edge_fade_power',1)};
  uniforms.objectColors={value:[new T.Vector3(1,1,1),new T.Vector3(1,1,1),new T.Vector3(1,1,1),new T.Vector3(1,1,1)]};
  const illumination=slots.get('self_illum_map'),illumTexture=this.resources.textures.get(illumination?.resource.file);
  // shader.render_method_definition self_illumination pixel functions
  // (H3EK self_illumination_fx.hlsl_include): simple, simple_with_alpha_mask
  // (shares illum_simple), self_illum_times_diffuse, three_channel, from_albedo.
  // Plasma uses the source alpha mask, two noise maps and three authored bands.
  // illum_change_color (option 11): calc_self_illumination_change_color_ps;
  // self_illum_color and primary_change_color are both source extern
  // "change color primary" (illum_change_color / albedo_four_change_color rmop),
  // so it needs the object's recorded primary change color (objectColors[0]).
  const illumModes={simple:1,simple_with_alpha_mask:2,self_illum_times_diffuse:3,'3_channel_self_illum':4,from_diffuse:5},channels=['channel_a','channel_b','channel_c'].map(n=>a.get(n));
  illumModes.illum_change_color=6;
  // illum_detail: calc_self_illumination_detail_ps = self_illum_map * (self_illum_detail_map *
  // DETAIL_MULTIPLIER 4.59479, albedo_fx.hlsl_include) * self_illum_color, rgb *= self_illum_intensity.
  // meter: calc_self_illumination_meter_ps = meter_map.x >= .5 ? (meter_value >= meter_map.w ?
  // meter_color_on : meter_color_off) : 0 (no intensity factor). Both then * ILLUM_SCALE.
  illumModes.illum_detail=7;illumModes.meter=8;illumModes.plasma=9;
  // scope_blur (halogram only): self_illumination_halogram_fx calc_self_illumination_scope_blur_ps;
  // self_illum_heat_color defaults to white (illum_scope_blur.render_method_option).
  if(halogram)illumModes.scope_blur=10;
  // multilayer_additive (halogram only): self_illumination_halogram_fx calc_self_illumination_multilayer_ps, mode 11.
  if(halogram)illumModes.multilayer_additive=11;
  uniforms.objectIllumHeatColor={value:new T.Vector3(...vec('self_illum_heat_color',[1,1,1]))};
  const illumOption=c.get('self_illumination');let illumMode=illumModes[illumOption]??0;
  if(illumMode===4&&channels.some(v=>v?.length!==4))illumMode=0;
  const illumChangeColor=illumMode!==6||sourceAlbedo&&['two_change_color','four_change_color'].includes(albedo);
  if(!illumChangeColor)illumMode=0;
  const plasma=illumMode===9,detailSlot=slots.get(plasma?'noise_map_a':'self_illum_detail_map'),detailTexture=this.resources.textures.get(detailSlot?.resource.file),meterSlot=slots.get('meter_map'),meterTexture=this.resources.textures.get(meterSlot?.resource.file);
  const plasmaMask=slots.get('alpha_mask_map'),noiseB=slots.get('noise_map_b'),noiseBTexture=this.resources.textures.get(noiseB?.resource.file);
  const illumSlot=plasma?plasmaMask:illumMode===8?meterSlot:illumination,illumBound=plasma?this.resources.textures.get(plasmaMask?.resource.file):illumMode===8?meterTexture:illumTexture;
  const emission=illumMode===5||illumMode>0&&!!illumBound&&(illumMode!==7||!!detailTexture)&&(!plasma||!!detailTexture&&!!noiseBTexture);
  const selfIllumReason=!illumOption||illumOption==='off'||emission?null:!illumModes[illumOption]?'Unsupported self_illumination option '+illumOption+'; emission not drawn':!illumChangeColor?'self_illumination illum_change_color: object primary change color unavailable (albedo '+albedo+'); emission not drawn':illumMode===0?'self_illumination '+illumOption+': authored channel colors unavailable; emission not drawn':'self_illumination '+illumOption+': authored '+(illumMode===8?'meter_map':illumMode===7&&illumTexture?'self_illum_detail_map':'self_illum_map')+' unavailable; emission not drawn';
  uniforms.objectIllumMode={value:emission?illumMode:0};uniforms.objectIllumChannels={value:channels.map(v=>new T.Vector4(...(v?.length===4?v:[0,0,0,0])))};
  if(plasma)uniforms.objectIllumChannels.value=['color_medium','color_sharp','color_wide'].map(n=>new T.Vector4(...(a.get(n)||[0,0,0,0])));
  // multilayer (11) has no channel colours: channel 0 carries layer_depth, layer_contrast, layers_of_4, texcoord_aspect_ratio and
  // channel 1.x depth_darken. Fallbacks are the illum_multilayer.render_method_option defaults (layers_of_4 4, the rest 0).
  if(illumMode===11)uniforms.objectIllumChannels.value=[new T.Vector4(value('layer_depth',0),value('layer_contrast',0),value('layers_of_4',4),value('texcoord_aspect_ratio',0)),new T.Vector4(value('depth_darken',0),0,0,0),new T.Vector4()];
  uniforms.objectPlasmaThinness={value:new T.Vector3(value('thinness_medium',0),value('thinness_sharp',0),value('thinness_wide',0))};
  uniforms.objectPlasmaNoiseMap={value:noiseBTexture??null};uniforms.objectPlasmaNoiseTransform={value:new T.Vector4(...(noiseB?.transform||[1,1,0,0]))};uniforms.objectPlasmaNoiseGamma={value:noiseBTexture?.userData.nativeTransfer?1:noiseB?.resource.gamma??1};
  if(noiseBTexture?.userData.nativeSource?.flipSampleY){const v=uniforms.objectPlasmaNoiseTransform.value;v.y=-v.y;v.w=1-v.w;}
  uniforms.objectSimpleEmission={value:illumMode===1};uniforms.objectIllumAlpha={value:a.get('self_illum_color')?.[3]??1};uniforms.objectEmissionCompensation={value:1};material.userData.nativeEmissionCompensation=uniforms.objectEmissionCompensation;
  uniforms.objectEmission={value:emission};uniforms.objectIllumMap={value:illumBound||null};
  const illumTransform=[...(illumSlot?.transform||[1,1,0,0])];if(illumBound?.userData.nativeSource?.flipSampleY){illumTransform[1]=-illumTransform[1];illumTransform[3]=1-illumTransform[3];}
  uniforms.objectIllumTransform={value:new T.Vector4(...illumTransform)};uniforms.objectIllumGamma={value:illumBound?.userData.nativeTransfer?1:illumSlot?.resource.gamma??1};
  // Authored transforms are animated from game ticks below; no accumulated deltas on seeks.
  const detailTransform=[...(detailSlot?.transform||[1,1,0,0])];if(detailTexture?.userData.nativeSource?.flipSampleY){detailTransform[1]=-detailTransform[1];detailTransform[3]=1-detailTransform[3];}
  uniforms.objectIllumDetailMap={value:detailTexture||null};uniforms.objectIllumDetailTransform={value:new T.Vector4(...detailTransform)};uniforms.objectIllumDetailGamma={value:detailTexture?.userData.nativeTransfer?1:detailSlot?.resource.gamma??1};
  uniforms.objectMeterColorOn={value:new T.Vector3(...vec('meter_color_on',[0,0,0]))};uniforms.objectMeterColorOff={value:new T.Vector3(...vec('meter_color_off',[0,0,0]))};uniforms.objectMeterValue={value:value('meter_value',0)};
  uniforms.objectIllumColor={value:new T.Vector3(...vec('self_illum_color',[1,1,1]))};uniforms.objectIllumIntensity={value:value('self_illum_intensity',0)};
  uniforms.objectIllumPrimaryBlend={value:value('primary_change_color_blend',0)};
  for(const [slot,label]of [['bump_map','Bump'],['bump_detail_map','BumpDetail']]){const s=slots.get(slot),texture=slotTexture(this.resources,slot,s?.resource.file)||null;uniforms['object'+label+'Map']={value:texture};const transform=[...(s?.transform||[1,1,0,0])];if(texture?.userData.nativeSource?.flipSampleY){transform[1]=-transform[1];transform[3]=1-transform[3];}uniforms['object'+label+'Transform']={value:new T.Vector4(...transform)};}
  uniforms.objectBumpEnabled={value:available('bump_map')&&['standard','detail'].includes(c.get('bump_mapping'))};uniforms.objectBumpDetail={value:c.get('bump_mapping')==='detail'&&available('bump_detail_map')};uniforms.objectBumpCoefficient={value:value('bump_detail_coefficient',0)};
  uniforms.objectAuthoredBasis={value:!!material.userData.nativeTangentBasis};material.defaultAttributeValues??={};material.defaultAttributeValues.nativeTangent=[0,0,0];material.defaultAttributeValues.nativeBinormal=[0,0,0];
  // Geometry without attached PRT keeps type 0 (nativePrtC.w): the static_sh path.
  uniforms.objectPrtEnabled=this.prtEnabled??={value:false};for(const name of ['nativePrtA','nativePrtB','nativePrtC'])material.defaultAttributeValues[name]=[0,0,0,0];
  const animation=binding.animations?.find(a=>a.name==='self_illum_intensity'),animationFunction=animation?.functions?.[0];
  const shieldAnimation=emission&&animation?.functions.length===1&&animationFunction.type===0&&animationFunction.input==='shield_intensity'&&!animationFunction.range;
  const emissionCurve=shieldAnimation?{Function:{Data:animationFunction.data}}:null;
  // Render-method scalars animated by an object input (one 'value' function with an input
  // name and no range): value = curve(input). The input resolves like 1803463B0: object-type
  // imports supplied by the owning scene (root.userData.nativeObjectImports, e.g. equipment
  // 'age', weapon 'heat'), otherwise the object definition's own exports (regenerator
  // 'active' = one -> constant 1). shield_intensity keeps its dedicated path above.
  // Native time routes also animate plasma colors/noise and other emission maps.
  const timeParameters=emission?[
   ['self_illum_intensity','objectIllumIntensity'],['self_illum_color','objectIllumColor'],['meter_value','objectMeterValue'],
   [illumSlot?.name,'objectIllumTransform',illumSlot,illumBound],[detailSlot?.name,'objectIllumDetailTransform',detailSlot,detailTexture],
   ...(plasma?[['noise_map_b','objectPlasmaNoiseTransform',noiseB,noiseBTexture],['color_medium',0],['color_sharp',1],['color_wide',2],['thinness_medium','objectPlasmaThinness',null,null,0],['thinness_sharp','objectPlasmaThinness',null,null,1],['thinness_wide','objectPlasmaThinness',null,null,2]]:[])
  ].flatMap(([name,uniform,slot,texture,component])=>{
   const animation=binding.animations?.find(v=>v.name===name);if(!animation||animation.functions.some(fn=>fn.input==='shield_intensity'))return [];
   return [{name,uniform,component,source:slot?.transform??a.get(name)??[0,0,0,0],functions:animation.functions,flipY:!!texture?.userData.nativeSource?.flipSampleY}];
  }):[];
  // terrain_fx names its environment category environment_map (none / per_pixel / dynamic).
  const environmentOption=terrain?c.get('environment_map'):c.get('environment_mapping');uniforms.objectTerrain={value:terrain?binding.tagId:-1};
  const perPixelEnvironment=environmentOption==='per_pixel',perPixelCube=perPixelEnvironment?this.resources.textures.get(slots.get('environment_map')?.resource.file)??null:null;
  uniforms.objectEnvironment={value:false};uniforms.objectEnvironmentPerPixel={value:perPixelEnvironment};uniforms.objectCube={value:null};uniforms.objectCube1={value:null};uniforms.objectCubeBlend={value:1};uniforms.objectEnvTint={value:new T.Vector3(...vec('env_tint_color',[0,0,0]))};uniforms.objectEnvRoughness={value:value('env_roughness_scale',1)};uniforms.objectEnvContribution={value:value('environment_map_specular_contribution',0)};
  const blendMode=c.get('blend_mode');
  // render method flags: bit0 "don't fog me", bit1 "use custom setting"
  // (H3EK global_render_method_flags_defintion); blend.fx: additive scales
  // inscatter by 0, multiply/double_multiply output without fog.
  const fogFlags=binding.renderFlags|0,fogIndex=binding.customFogSettingIndex;
  uniforms.objectFogEnabled={value:!(fogFlags&1)&&!['multiply','double_multiply'].includes(blendMode)};uniforms.objectFogInscatterScale={value:blendMode==='additive'?0:1};
  uniforms.objectAtmosphere={value:(fogFlags&2)&&Number.isInteger(fogIndex)&&fogIndex>=0?new Float32Array(this.disabledAtmosphere):this.frameAtmosphere};
  // Fog from the map pass's eye (LocalScene.frameEye): the orbit three.js camera
  // is orthographic and parked 1500 units back, which over-fogs every object.
  uniforms.objectFogEye=this.fogEye;uniforms.objectFogEyeValid=this.fogEyeValid;
  uniforms.objectSimpleLights=this.simpleLightData;uniforms.objectSimpleLightCount=this.simpleLightCount;uniforms.objectNoDynamicLights={value:b.get('no_dynamic_lights')===true};
  const fogCustom=(fogFlags&2)&&Number.isInteger(fogIndex)&&fogIndex>=0?fogIndex:null;
  // Not a shader uniform: the custom setting index for the host's material record (native-view-objects.js word 207).
  uniforms.objectFogCustom={value:fogCustom??-1};
  const atmosphereChunk=this.atmosphereChunk;
  const oldBlend={transparent:material.transparent,depthWrite:material.depthWrite,blending:material.blending,premultipliedAlpha:material.premultipliedAlpha,blendSrc:material.blendSrc,blendDst:material.blendDst,blendEquation:material.blendEquation,blendSrcAlpha:material.blendSrcAlpha,blendDstAlpha:material.blendDstAlpha};
  if(['alpha_blend','pre_multiplied_alpha'].includes(blendMode)){material.transparent=true;material.depthWrite=false;material.blending=T.NormalBlending;material.premultipliedAlpha=blendMode==='pre_multiplied_alpha';}
  // multiply / double_multiply (H3EK blend_fx BLEND_MULTIPLICATIVE 1 / 2, entry_points_fx: out = (albedo + self illumination) x factor,
  // no lighting, fog or exposure; convert_to_render_target_multiplicative): the target times the output, as native-decals.js
  // blends them (DstColor x Zero; double: DstColor x SrcColor). objectMultiply tells the host record (MATERIAL_FLAG.multiplicative).
  else if(blendMode==='multiply'||blendMode==='double_multiply'){material.transparent=true;material.depthWrite=false;material.blending=T.CustomBlending;material.blendEquation=T.AddEquation;material.blendSrc=T.DstColorFactor;material.blendDst=blendMode==='double_multiply'?T.SrcColorFactor:T.ZeroFactor;material.blendSrcAlpha=T.ZeroFactor;material.blendDstAlpha=T.OneFactor;material.premultipliedAlpha=false;}
  uniforms.objectMultiply={value:blendMode==='multiply'||blendMode==='double_multiply'};
  if(blendMode==='additive'){material.transparent=true;material.depthWrite=false;material.blending=T.CustomBlending;material.blendEquation=T.AddEquation;material.blendSrc=T.OneFactor;material.blendDst=T.OneFactor;material.blendSrcAlpha=T.OneFactor;material.blendDstAlpha=T.OneFactor;material.premultipliedAlpha=false;}
  // H3EK material_model_none_fx.hlsl_include calc_material_none_ps: diffuse_radiance=0, specular=0;
  // only self-illumination reaches the target (e.g. plasma_rifle_gauge, additive meter display).
  uniforms.objectMaterialNone={value:c.get('material_model')==='none'||halogram};
  if(c.get('material_model')==='two_lobe_phong'&&maskSupported)uniforms.objectModel.value=1;
  if(c.get('material_model')==='single_lobe_phong'&&maskSupported)uniforms.objectModel.value=3;
  if(c.get('material_model')==='cook_torrance'&&(b.get('use_material_texture')===false||materialTexture)&&maskSupported)uniforms.objectModel.value=2;
  const pbrSupported=pbrMaterial&&pbrTintReady&&maskSupported;
  if(pbrSupported)uniforms.objectModel.value=4;
  let previous,key;const helpers=this.helpers;
  // Optional texture features, given up in this order when the device's fragment
  // texture-unit limit (16 on ANGLE D3D11) cannot hold them all. The world pass calls
  // trimNativeSamplers() when this material's program fails to link; alpha test is
  // never given up, and a material with nothing left to drop is hidden there instead.
  const optional=[halogram&&warpTexture&&'warp',albedo==='two_detail_overlay'&&'detailOverlay',albedo==='three_detail_blend'&&'thirdDetail',extraDetail&&'extraDetail',plasma&&'plasma',halogram&&'halogram'].filter(Boolean);
  // rmhg hardcodes bump_mapping, alpha_test, specular_mask, material_model and environment_mapping
  // to NONE (H3EK halogram_fx.hlsl_include). OBJECT_HALOGRAM_SHADER compiles those paths out, so
  // their samplers do not count against the texture-unit limit; it is never trimmed.
  let trimmed=0;const kept=name=>!optional.slice(0,trimmed).includes(name),objectBlock=globalThis.window?.HaloPrototype?.objectUniformBlock!==false;
  material.userData.trimNativeSamplers=()=>trimmed<optional.length?(material.needsUpdate=true,optional[trimmed++]):null;
  // Native-view diagnostics (11-21, --prototype objectAblate=<bits>): the term dropped from this material's shader at
  // compile time, so the browser's picture can be compared term by term with the host renderer's ablations.
  // Prototype flags are numbers: 1 spec, 2 env, 4 analytic, 8 area, 16 prt.
  const ablate=Number(window.HaloPrototype?.objectAblate)||0;
  const ablated=src=>{if(!ablate)return src;let out=src;if(ablate&1)out=out.replace('+spec+emission;','+emission;');if(ablate&2)out=out.split('if(objectEnvironment)spec+=').join('if(false)spec+=');if(ablate&4)out=out.replace('spec=mask*parameters.r*tint*(analytic*antiShadow','spec=mask*parameters.r*tint*(vec3(0.)*antiShadow');if(ablate&8)out=out.replace('cookArea(n,v,c0,c1,c2,c3,parameters.a,alignment,1.,area,schlick);if(objectOrder3)objectCookQuadratic(n,v,parameters.a,alignment,area,schlick);spec=mask*parameters.r*tint*(analytic','cookArea(n,v,c0,c1,c2,c3,parameters.a,alignment,1.,area,schlick);if(objectOrder3)objectCookQuadratic(n,v,parameters.a,alignment,area,schlick);area=vec3(0.);schlick=vec3(0.);spec=mask*parameters.r*tint*(analytic');if(ablate&16)out=out.replace('vec4 prt=objectPrtEnabled&&objectPrtType>.5?objectPrt:','vec4 prt=false?objectPrt:');return out;};
  const compile=function(shader,renderer){previous.call(this,shader,renderer);Object.assign(shader.uniforms,uniforms);shader.fragmentShader=(plasma&&kept('plasma')?'#define OBJECT_PLASMA\n':'')+(alphaTexture?'#define OBJECT_ALPHA_TEST\n':'')+(halogram&&kept('halogram')?'#define OBJECT_HALOGRAM\n':'')+(halogram?'#define OBJECT_HALOGRAM_SHADER\n':'')+(warpTexture&&kept('warp')?'#define OBJECT_WARP\n':'')+(extraDetail&&kept('extraDetail')?'#define OBJECT_EXTRA_DETAIL\n':'')+(albedo==='three_detail_blend'&&kept('thirdDetail')?'#define OBJECT_THIRD_DETAIL\n':'')+(albedo==='two_detail_overlay'&&kept('detailOverlay')?'#define OBJECT_DETAIL_OVERLAY\n':'')+(maskTexture?'#define OBJECT_SPECULAR_TEXTURE\n':'')+(materialTexture||pbrSupported?'#define OBJECT_MATERIAL_TEXTURE\n':'')+(pbrSupported?'#define OBJECT_PBR_MAPS\n':'')+declarations+helpers+shader.fragmentShader;
   shader.vertexShader='attribute vec3 nativeTangent,nativeBinormal;varying vec3 objectTangent,objectBinormal;varying vec2 objectUv;varying vec3 objectWorldPosition;\nuniform vec4 objectAtmosphere[7];uniform bool objectFogEnabled,objectFogEyeValid;uniform vec3 objectFogEye;varying vec3 objectExtinction,objectInscatter;\n'+atmosphereChunk+'\n'+prtVertex+'\n'+shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\nobjectUv=uv;').replace('#include <project_vertex>',`#include <project_vertex>
 vec4 objectFogPosition=vec4(transformed,1.);
 #ifdef USE_INSTANCING
 objectFogPosition=instanceMatrix*objectFogPosition;
 #endif
 objectFogPosition=modelMatrix*objectFogPosition;objectWorldPosition=objectFogPosition.xyz;objectExtinction=vec3(1.);objectInscatter=vec3(0.);
 if(objectFogEnabled)objectScattering(objectFogEyeValid?objectFogEye:cameraPosition,objectFogPosition.xyz,objectExtinction,objectInscatter);`).replace('#include <skinnormal_vertex>',`#include <skinnormal_vertex>
 vec3 sourceTangent=nativeTangent,sourceBinormal=nativeBinormal;
 #ifdef USE_SKINNING
 mat4 objectSkin=skinWeight.x*boneMatX+skinWeight.y*boneMatY+skinWeight.z*boneMatZ+skinWeight.w*boneMatW;objectSkin=bindMatrixInverse*objectSkin*bindMatrix;
 sourceTangent=(objectSkin*vec4(sourceTangent,0.)).xyz;sourceBinormal=(objectSkin*vec4(sourceBinormal,0.)).xyz;
 #endif
 objectTangent=normalMatrix*sourceTangent;objectBinormal=normalMatrix*sourceBinormal;
 // deform_skinned/deform_rigid local_to_world_transform: object (and instance) times the blended skin.
 mat3 objectLocalToWorld=mat3(modelMatrix);
 #ifdef USE_INSTANCING
 objectLocalToWorld=objectLocalToWorld*mat3(instanceMatrix);
 #endif
 vec3 objectPrtNormal=normalize(objectLocalToWorld*objectNormal);
 #ifdef USE_SKINNING
 objectLocalToWorld=objectLocalToWorld*mat3(objectSkin);
 #endif
 objectPrtTerms(objectLocalToWorld,objectPrtNormal);`);
   shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',albedoShade);
   shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',normalShade);
   // warp_fx: every later objectUv sample in main reads the warped texcoord.
   if(warpTexture)shader.fragmentShader=shader.fragmentShader.replace('void main() {','void main() {\nvec2 objectWarpedUv=objectUv+texture(objectWarpMap,objectUv*objectWarpTransform.xy+objectWarpTransform.zw).xy*objectWarpAmount;\n#define objectUv objectWarpedUv\n');
   shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',ablated(shade)+'\n#include <opaque_fragment>');
   if(objectBlock){const blocked=objectUniformBlockSource(shader.vertexShader,shader.fragmentShader);shader.vertexShader=blocked.vertex;shader.fragmentShader=blocked.fragment;}
  };
  // A material the world pass registered first keeps scene radiance outermost.
  installBeneathSceneRadiance(material,()=>{previous=material.onBeforeCompile;key=material.customProgramCacheKey;
   material.onBeforeCompile=compile;material.customProgramCacheKey=function(){return key.call(this)+'|authored-object-sh-v8:'+Number(maskTexture)+Number(materialTexture)+Number(pbrSupported)+Number(plasma)+Number(!!alphaTexture)+Number(halogram)+Number(!!warpTexture)+':'+albedo+':t'+trimmed+(objectBlock?':ob1':'');};material.needsUpdate=true;});
  const release=()=>{const bound=this.entries.get(material);if(bound)this.customFogEntries?.delete(bound);this.entries.delete(material);material.removeEventListener('dispose',release);};material.addEventListener('dispose',release);
  const pbrReason=!pbrMaps||pbrSupported||!maskSupported?null:!pbrMaterial?'cook_torrance_pbr_maps: authored material_texture unavailable':!pbrTintSlot?'cook_torrance_pbr_maps: spec_tint_map not exported (native samples it; source default shaders\\default_bitmaps\\bitmaps\\gray_50_percent)':!pbrTint?'cook_torrance_pbr_maps: spec_tint_map texture unavailable; refresh prepared map':'cook_torrance_pbr_maps: spec_tint_map native view unknown';
  const specularReason=!maskSupported?'Unsupported specular mask '+c.get('specular_mask')+(c.get('specular_mask')==='specular_mask_from_texture'?'; authored specular_mask_texture unavailable':''):pbrReason?pbrReason:b.get('use_material_texture')===true&&!materialTexture?'Authored material_texture unavailable; refresh prepared map':null;
  const entry={uniforms,fogCustom,previous,key,compile,binding,release,oldBlend,blendMode,alphaTest:!!alphaTexture,sourceAlbedo,sourceDecal,maskTexture,materialTexture,specularReason,selfIllumReason,emissionCurve,timeParameters,staticIllumIntensity:value('self_illum_intensity',0),dynamicEnvironment:environmentOption==='dynamic',perPixelEnvironment,perPixelCube,terrain,materialModel:c.get('material_model')};this.entries.set(material,entry);if(fogCustom!==null)(this.customFogEntries??=new Set()).add(entry);return entry;
 }
 // static_prt_* transfer authored for a render model in this map (extractor ExportPrt).
 // halo3.dll 18028EB94 picks the entry point per mesh from its PRT type (180800E68: none 5
 // static_sh, ambient 6, linear 7, quadratic 8), so a model without PRT is static_sh.
 prtModel(tag){
  let entry=(this.prtModels??=new Map()).get(tag);if(entry)return entry;
  const model=this.queries.models?.get(tag);
  if(!model)entry={state:'missing-input',reason:'Render model absent from the prepared map: '+tag};
  else if(!('prt' in model))entry={state:'missing-input',reason:'Prepared map predates the PRT export; refresh prepared map'};
  else if(!model.prt?.file)entry={state:'none',rows:[],unsupported:model.prt?.unsupported||[]};
  else{
   entry={state:'pending',reason:'Loading authored PRT transfer'};const meta=model.prt;
   entry.promise=this.readResource(meta.file,true).then(async bytes=>{
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    if(digest!==meta.sha256||bytes.length!==meta.bytes)throw Error('PRT transfer identity mismatch: '+meta.file);
    Object.assign(entry,{state:'ready',reason:null,bytes,rows:meta.meshes,unsupported:meta.unsupported||[]});this.local.refresh?.();
   }).catch(error=>{Object.assign(entry,{state:'unsupported',reason:error.message});this.local.refresh?.();});
  }
  this.prtModels.set(tag,entry);return entry;
 }
 // Fill nativePrtA/B/C (vec4 x3; C.w = 1 ambient, 2 linear, 3 quadratic) for a viewer geometry
 // from its source meshes (userData.nativeSourceMeshes). The slot-3 bytes decode with the
 // halo3.dll DX11 input layouts: quadratic 1808AD0A0 (3x R16G16B16A16_SNORM, c0-c2/c3-c5/c6-c8),
 // linear 1808AD100 (R8G8B8A8_UNORM; the PC shader applies 2x-1), ambient 1808AD120 (R32_FLOAT).
 // A source mesh is identified by vertex count plus its first and last model-space positions.
 attachPrt(geometry){
  let state=this.prtGeometry.get(geometry);if(state&&state.state!=='pending')return state;
  const sources=geometry?.userData.nativeSourceMeshes,position=geometry?.getAttribute('position');
  if(geometry?.userData.nativePrtUnsupported){state={state:'unsupported',reason:geometry.userData.nativePrtUnsupported};this.prtGeometry.set(geometry,state);return state;}
  // Unmapped geometry: update() reports it only where the map authors PRT for the material's model.
  if(!Array.isArray(sources)||!sources.length||!position){state={state:'unmapped',applied:0};this.prtGeometry.set(geometry,state);return state;}
  const models=sources.map(s=>this.prtModel(s.tag)),waiting=models.find(m=>m.state==='pending');
  if(waiting){state={state:'pending',reason:waiting.reason};this.prtGeometry.set(geometry,state);return state;}
  const count=position.count,a=new Float32Array(count*4),b=new Float32Array(count*4),c=new Float32Array(count*4),issues=[],p=position.array;let applied=0;
  const near=(at,xyz)=>Array.isArray(xyz)&&xyz.length===3&&xyz.every((v,k)=>Math.abs(p[at*3+k]-v)<=1e-4);
  sources.forEach((source,i)=>{
   const model=models[i];if(model.state!=='ready'&&model.state!=='none'){issues.push({state:model.state,reason:model.reason});return;}
   // A PRT row belongs to this mesh when the vertex count is equal and its first and last
   // vertices are this mesh's. The exported PRT anchors and the world-model positions come from
   // two decodes of the same compressed vertices and can differ by a constant shift of up to a
   // few millimetres (Foundry rustwalldouble 1.6 mm, rustcorner 2.8 mm, stairs 0.3 mm), which the
   // old 0.1 mm test refused, leaving those meshes on static_sh with no specular occlusion. The
   // shift is the same at both ends, so the first-to-last span is compared tightly instead.
   const end=source.offset+source.count-1,span=r=>Array.isArray(r.first)&&Array.isArray(r.last)&&r.first.length===3&&r.last.length===3&&r.first.every((v,k)=>Math.abs(p[source.offset*3+k]-v)<=5e-3)&&r.last.every((v,k)=>Math.abs((p[end*3+k]-p[source.offset*3+k])-(v-r.first[k]))<=2e-4);
   const fits=r=>r.vertexCount===source.count&&(near(source.offset,r.first)&&near(end,r.last)||span(r));
   const row=model.rows.find(r=>r.region===source.region&&r.permutation===source.permutation&&fits(r))??model.rows.find(fits);
   if(!row){if(model.rows.length||model.unsupported.length)issues.push({state:'missing-input',reason:'No authored PRT mesh matches '+source.region+'/'+source.permutation+' ('+source.count+' vertices)'+(model.unsupported.length?'; refused: '+model.unsupported.map(u=>u.reason).join(', '):'')});return;}
   const view=new DataView(model.bytes.buffer,model.bytes.byteOffset+row.offset,row.length),type={ambient:1,linear:2,quadratic:3}[row.type];
   if(!type||row.length!==row.vertexCount*row.stride){issues.push({state:'unsupported',reason:'PRT row '+row.type+' layout invalid'});return;}
   const snorm=at=>Math.max(view.getInt16(at,true)/32767,-1);
   for(let v=0;v<row.vertexCount;v++){
    const o=(source.offset+v)*4,at=v*row.stride;
    if(type===3){a[o]=snorm(at);a[o+1]=snorm(at+2);a[o+2]=snorm(at+4);a[o+3]=snorm(at+8);b[o]=snorm(at+10);b[o+1]=snorm(at+12);b[o+2]=snorm(at+16);b[o+3]=snorm(at+18);c[o]=snorm(at+20);}
    else if(type===2)for(let k=0;k<4;k++)a[o+k]=view.getUint8(at+k)/255;
    else a[o]=view.getFloat32(at,true);
    c[o+3]=type;
   }
   applied++;
  });
  if(applied){geometry.setAttribute('nativePrtA',new T.BufferAttribute(a,4));geometry.setAttribute('nativePrtB',new T.BufferAttribute(b,4));geometry.setAttribute('nativePrtC',new T.BufferAttribute(c,4));}
  state=issues.length?{...issues[0],applied}:{state:applied?'applied':'none',applied};
  this.prtGeometry.set(geometry,state);return state;
 }
 // Per-view GPU simple-light list ({count, data} from NativeDynamicLights) or null for none.
 setSimpleLights(block){const count=block?.count|0;this.simpleLightCount.value=count;if(count)this.simpleLightData.value.set(block.data);}
 rejectBinding(material,source,revision,reason='No unambiguous map-authored material binding'){
  // Only immutable authored failures reach here. Missing texture resources keep
  // their existing pending/retry path; successful lazy loads advance revision.
  this.rejected.set(material,{revision,queries:this.queries,model:source.model,index:source.index,name:source.name,reason});return null;
 }
 async prepare(renderer,scene){
  this.renderer=renderer;
  const pt={startedAt:performance.now()};const lap=(k,t0)=>{pt[k]=Math.round(performance.now()-t0);return performance.now();};let t0=pt.startedAt;
  (this.prepareTimings??=[]).push(pt);if(this.prepareTimings.length>8)this.prepareTimings.shift();this.status.prepareTimings=this.prepareTimings;
  await this.promise;if(this.disposed)throw Error('Object lighting preparation cancelled');t0=lap('awaitLoad',t0);if(this.status.state!=='ready')return;
  nativePeriodicTable();await periodicTableLoad;if(this.disposed)throw Error('Object lighting preparation cancelled');t0=lap('periodicTable',t0);
  const bindAll=()=>scene.traverse(mesh=>{const materials=Array.isArray(mesh.material)?[...new Set((mesh.geometry?.groups||[]).map(group=>mesh.material[group.materialIndex]).filter(Boolean))]:mesh.material?[mesh.material]:[];for(const material of materials){const source=material.userData.nativeMaterial;if(source)this.bind(material,source);}});
  bindAll();t0=lap('bindFirst',t0);pt.pendingBindings=this.pendingBindings.size;await Promise.all(this.pendingBindings.values());if(this.disposed)throw Error('Object lighting preparation cancelled');t0=lap('bindWait',t0);bindAll();t0=lap('bindSecond',t0);pt.entries=this.entries.size;
  // Load PRT transfer before presentation so a first frame never pops from static_sh. Failures stay
  // per geometry (reported by update); the scene still prepares.
  if(window.HaloPrototype?.objectPrt!==false){
   const attachAll=()=>{const waits=new Set();scene.traverse(mesh=>{const g=mesh.geometry;if(!mesh.isMesh||!g?.userData.nativeSourceMeshes)return;try{if(this.attachPrt(g).state==='pending')for(const s of g.userData.nativeSourceMeshes){const p=this.prtModels.get(s.tag)?.promise;if(p)waits.add(p);}}catch{}});return [...waits];};
   await Promise.all(attachAll());if(this.disposed)throw Error('Object lighting preparation cancelled');attachAll();
  }
  t0=lap('prt',t0);
  for(const texture of new Set([...this.resources.textures.values(),...(this.resources.dataTextures?.values()||[]),...this.resources.cubes.values()]))prepareNativeTexture(renderer,texture);
  for(const texture of this.lookups)renderer.initTexture(texture);
  lap('textureUpload',t0);pt.totalMs=Math.round(performance.now()-pt.startedAt);
 }
 suspend(){for(const e of this.entries.values())e.uniforms.objectProbeEnabled.value=false;this.litEntries?.clear();}
  // Call after the map pass has resolved this frame's atmosphere (LocalScene
 // frameAtmosphere / nativeRealSun / nativeCameraLocation) and before actors
 // draw. Custom-setting materials use the map's custom-fog rule
 // (LocalScene.draw material atmosphere selection).
 syncAtmosphere(){
  const local=this.local,frame=local.frameAtmosphere;
  this.frameAtmosphere.set(frame?.length===28?frame:this.disabledAtmosphere);
  const eye=local.frameEye;this.fogEyeValid.value=eye?.length===3&&eye.every(Number.isFinite);if(this.fogEyeValid.value)this.fogEye.value.fromArray(eye);
  // The custom-fog entries only (customFogEntries, kept by bind/release), not the whole entry map.
  for(const entry of this.customFogEntries??[]){
   if(entry.fogCustom===null||entry.fogCustom===undefined)continue;
   const key=entry.fogCustom+':'+(local.nativeCameraLocation?.bsp??-1)+':'+(local.nativeRealSun?.resolved?1:0);let vectors=this.customAtmospheres.get(key);
   if(!vectors){const setting=local.scene?.atmosphere?.settings?.[entry.fogCustom];vectors=frame&&setting&&(!(setting.flags&1)||(setting.flags&2)||local.nativeRealSun?.resolved)?local.constructor.atmosphereBlendConstants([setting],[1],local.nativeRealSun):this.disabledAtmosphere;this.customAtmospheres.set(key,vectors);}
   entry.uniforms.objectAtmosphere.value.set(vectors);
  }
 }
 // LocalScene calls this after producing the actual submission's exposure,
 // including provisional metering and the freshly seeded final submission.
 // Probe history can be unchanged while this per-view upload scale changes.
 syncMinimumLighting(profile,{zoneSetIndex=null}={}){
  if(this.status.state!=='ready'||this.enabled===false)return;
  const table=this.local.scene.atmosphere?.minimumLuminance,seen=new Set(),examples=[],reasons=new Set();
  let applied=0,boosted=0,disabled=0,unresolved=0,materials=0,maxScale=1;
  for(const {entry,cached}of this.minimumBindings.values()){
   if(!cached.probe||!entry.uniforms.objectProbeEnabled.value)continue;
   if(!seen.has(cached)){
    seen.add(cached);
    const input=submittedMinimumLighting(table,{objectType:cached.objectType,zoneSetIndex,exposure:profile?.exposure},this.api.Halo3ActorLighting);
    if(cached.packetProbe!==cached.probe||cached.packetMinimumLighting!==input.minimumLighting){
     cached.packet=this.api.Halo3ActorLighting.packet(cached.probe,{minimumLighting:input.minimumLighting,debugMode:0});
     cached.packetProbe=cached.probe;cached.packetMinimumLighting=input.minimumLighting;
    }
    cached.minimumLighting=input;
    if(input.status==='applied')applied++;else if(input.status==='authored-disabled')disabled++;else{unresolved++;reasons.add(input.reason);}
    if(cached.packet.scale>1)boosted++;maxScale=Math.max(maxScale,cached.packet.scale);
    if(examples.length<8)examples.push({objectType:cached.objectType,...input,scale:cached.packet.scale});
   }
   entry.uniforms.objectSH.value=cached.packet.lighting;materials++;
  }
  this.status.minimumLighting={status:unresolved?'partial':'submitted-view',exposure:profile?.exposure??null,subjects:seen.size,materials,applied,boosted,disabled,unresolved,maxScale,examples,reasons:[...reasons],
   exposureSource:'current submitted native frame profile; 28494d..49a0 / player-window+0x2b8',
   viewBranch:'2b7a63 alternate expression equals current submitted exposure',nativeFrameParity:false,
   history:'viewer exposure checkpoint; original native camera/cinematic update timing unavailable'};
 }
 // The instance state update() reads beyond the scene and the view: readiness, material resources (a resolved load
 // bumps resourceRevision), scene structure, the flags and MCC settings it consults.
 // Host-owned object lighting (docs/native-renderer.md): the host advances the probe caches and writes the per-draw /
 // per-material products from the packet's ROOTS section, so update() is not run. What stays here per tick: the lit
 // entries' probe flag reset (the material records then carry no probe bit), the PRT policy (a shared uniform holder),
 // the game tick for the query resources (decal and scenario probe callers), the status.
 hostUpdate(clock){
  this.lastScene=null;this.minimumBindings.clear();
  if(this.litEntries){for(const e of this.litEntries)e.uniforms.objectProbeEnabled.value=false;this.litEntries.clear();}else this.litEntries=new Set();
  if(this.status.state!=='ready'||this.enabled===false)return false;
  this.prtEnabled??={value:false};this.prtGeometry??=new WeakMap();this.prtMaterials??=new WeakMap();
  const throttleFlags=this.local.scene?.performanceThrottle?.flags,lightingQuality=mccVideoSettings()?.lightingQuality;
  const prtBlocked=Number.isInteger(throttleFlags)&&(throttleFlags&2)?'performance_throttles flag 2 selects static_sh unless untraced view +0x134 holds; PRT not applied':lightingQuality===0?'MCC LightingQuality 0 sets [180A7E060] bit 1 (1800D8675): static_sh; PRT not applied':null;
  this.prtEnabled.value=window.HaloPrototype?.objectPrt!==false&&!prtBlocked;
  this.queries.setGameTick?.(Math.floor(clock)|0);
  this.status.hostOwned=true;this.status.frames=(this.status.frames||0)+1;this.status.pendingMaterials=this.pendingBindings.size;
  return true;
 }
 // Lighting of one subject on demand: the packed constants (40 floats) at its position, or null. With host-owned lighting the
 // page's entries carry no probe, but the lit particles of an effect attached to a weapon still need the weapon's lighting here
 // (native-firing-scene.js / native-attachment-effects.js parentLighting). Same probe cache as update(), kept apart per subject.
 subjectLighting(subject,{clock,seekEpoch=null}={}){
  if(this.status.state!=='ready'||this.enabled===false||!subject)return null;
  const all=this.effectSubjects??=new Map();let held=all.get(subject.id);
  if(!held){if(all.size>=64)all.delete(all.keys().next().value);all.set(subject.id,held={});}
  if(held.clock===clock&&held.seekEpoch===seekEpoch)return held.lighting;
  held.clock=clock;held.seekEpoch=seekEpoch;held.lighting=null;
  try{
   const cached=this.api.Halo3PlaybackProbes.updateReplayCache(held.cached,subject,{clock,importance:1000,seekEpoch},this.queries);
   if(cached.probe!==held.cached?.probe||!held.packet)held.packet=this.api.Halo3ActorLighting.packet(cached.probe,{minimumLighting:-1,debugMode:0});
   held.cached=cached;held.lighting=held.packet.lighting;
  }catch(error){held.cached=null;held.packet=null;held.error=error.message;}
  return held.lighting;
 }
 // The bound material's static lighting facts the host's per-material loop reads (slice/native-view-objects.js MATLIGHT):
 // null for a material without an entry. Animation targets are material-record words (native-view-objects.js
 // materialRecord); plasma targets the host record does not carry are left out and counted.
 hostMaterialLighting(material){
  const e=this.entries.get(material);if(!e)return null;const u=e.uniforms;
  const targets={objectIllumIntensity:[123,1],objectIllumColor:[120,3],objectMeterValue:[151,1],objectIllumTransform:[124,4],objectIllumDetailTransform:[132,4],objectPlasmaNoiseTransform:[44,4]};
  const animations=[];let skipped=0;
  for(const anim of e.timeParameters||[]){
   const target=typeof anim.uniform==='number'?[136+anim.uniform*4,4]:targets[anim.uniform];
   if(!target){skipped++;continue;}
   const source=[0,0,0,0];for(let k=0;k<4&&k<anim.source.length;k++)source[k]=Number(anim.source[k])||0;
   animations.push({name:anim.name,word:target[0],count:target[1],component:anim.component??-1,flipY:!!anim.flipY,source,functions:anim.functions.map(fn=>({type:fn.type,period:fn.period,input:fn.input||'',range:fn.range||'',data:fn.data}))});
  }
  return {changeColors:!!(u.objectChangeCount?.value||u.objectDecalChange?.value),emission:!!u.objectEmission?.value,dynamicEnvironment:!!e.dynamicEnvironment,perPixelEnvironment:!!e.perPixelEnvironment,
   staticIllumIntensity:Number(e.staticIllumIntensity)||0,emissionCurve:e.emissionCurve?.Function?.Data??null,color:[material.color?.r??1,material.color?.g??1,material.color?.b??1],animations,skipped};
 }
 updateKey(){
  const P=window.HaloPrototype??{};
  return [this.status.state,this.enabled!==false,this.resourceRevision||0,this.pendingBindings.size,sceneStructureVersion(),P.objectPrt!==false,P.lightingFrustum!==false,P.lightingSubtreeCache!==false,P.lightingSubjectRegistry!==false,P.lightingUpdateMemo!==false,mccVideoSettings()?.lightingQuality??null,this.local.scene?.performanceThrottle?.flags??null].join('|');
 }
 update(scene,{clock,worldCamera,foregroundPass=null,height,seekEpoch=null,cullLighting=false}={}){
  this.lastScene=scene;this.minimumBindings.clear();this.status.hostOwned=false;
  // Only the entries the previous update lit are reset (litEntries): the entry map holds every material ever bound
  // (instances accumulate over a film), and the others already read false.
  if(this.litEntries){for(const e of this.litEntries)e.uniforms.objectProbeEnabled.value=false;this.litEntries.clear();}else this.litEntries=new Set();
  if(this.status.state!=='ready'||this.enabled===false)return;
  const counts={subjects:0,players:0,objects:0,crates:0,litMaterials:0,vehicleMaterials:0,world:0,instance:0,air:0,unsupported:0,changeColorMaterials:0,decalMaterials:0,additiveMaterials:0,reflectionMaterials:0,authoredBasisMaterials:0,detailNormalMaterials:0,simpleEmissionMaterials:0,prtMaterials:0},reasons=this.reasons,examples=[],active=this.activeSubjects;reasons.clear();active.clear();this.subjectRoots?.clear();
  // 18028EB94 forces static_sh when [180A7E060] bit 1 is set, unless 18018A1F0 or view +0x134
  // (both untraced) hold. Bit 1 comes from performance_throttles flag 2 (entry copied at
  // 180185CB8) or MCC graphics byte 182D3A24A == 0 (1800D8675). HaloPrototype.objectPrt=false opts out.
  this.prtEnabled??={value:false};this.prtGeometry??=new WeakMap();this.prtMaterials??=new WeakMap();
  // 18018A1F0 is the cinematic_start flag (TLS +0xA8 byte +5, set by script function 1801F1D60),
  // never set in multiplayer films; view +0x134 stays untraced.
  const throttleFlags=this.local.scene?.performanceThrottle?.flags,lightingQuality=mccVideoSettings()?.lightingQuality;
  const prtBlocked=Number.isInteger(throttleFlags)&&(throttleFlags&2)?'performance_throttles flag 2 selects static_sh unless untraced view +0x134 holds; PRT not applied':lightingQuality===0?'MCC LightingQuality 0 sets [180A7E060] bit 1 (1800D8675): static_sh; PRT not applied':null;
  this.prtEnabled.value=window.HaloPrototype?.objectPrt!==false&&!prtBlocked;
  const prtModels={};for(const m of this.prtModels?.values()??[])prtModels[m.state]=(prtModels[m.state]||0)+1;
  this.status.prt={enabled:this.prtEnabled.value,blocked:prtBlocked,throttleFlags:throttleFlags??null,lightingQuality:Number.isInteger(lightingQuality)?lightingQuality:null,assumption:Number.isInteger(lightingQuality)?null:'MCC LightingQuality unavailable; taken as non-zero (0 sets [180A7E060] bit 1, selecting static_sh)',models:prtModels};
  this.coverage.begin();
  const tick=Math.floor(clock),gameSeconds=tick/60,memo=window.HaloPrototype?.lightingUpdateMemo!==false,tickKey='t'+tick;
  if(memo&&this.inputMemoTick!==tick){this.inputMemoTick=tick;this.inputMemo=new WeakMap();}
  const inputMemo=memo?this.inputMemo:null;
  let frustum=null;
  if(cullLighting&&window.HaloPrototype?.lightingFrustum!==false){
   // Use the same current-pose conservative skin bounds as rendering, before
   // querying probes or assigning materials. Never use last frame's camera.
   if(scene.matrixWorldAutoUpdate)updateVisibleWorldMatrices(scene,this.lightingUpdated??=new Set());
   worldCamera.updateMatrixWorld();
   frustum=this.lightingFrustum??=new T.Frustum();
   frustum.setFromProjectionMatrix((this.lightingProjection??=new T.Matrix4()).multiplyMatrices(worldCamera.projectionMatrix,worldCamera.matrixWorldInverse));
  }
  // Visible foreground parts use the same projection as their draw pass.
  // World near/FOV culling can otherwise disable a weapon's authored lighting.
  const viewFrusta=new Map();if(frustum)viewFrusta.set(worldCamera,frustum);
  const frustumFor=view=>{
   if(!frustum)return null;
   if(!viewFrusta.has(view)){view.updateMatrixWorld();viewFrusta.set(view,new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse)));}
   return viewFrusta.get(view);
  };
  // One scratch assignment map and collector per synchronous update. Each root
  // is consumed completely before the next root clears it, preserving nested
  // subject visitation/last-writer order and all live group/material reads.
  // Keep this local: a foreign query/binding callback can re-enter update().
  // PRT state per material is this frame's last-visited geometry (prtMaterials, read only while enabled).
  const assignedMaterials=new Map(),prtStates=this.prtMaterials,addMaterial=(material,prt)=>{const source=material?.userData.nativeMaterial;if(source&&material.visible!==false){assignedMaterials.set(material,source);if(prt)prtStates.set(material,prt);}};
  const collectMaterial=mesh=>{
   const view=foregroundPass?.cameraFor(mesh,worldCamera)??worldCamera,viewFrustum=frustumFor(view);
   if(!mesh.material||mesh.layers&&!mesh.layers.test(view.layers))return;
   if(viewFrustum&&mesh.frustumCulled!==false&&(mesh.isMesh||mesh.isLine||mesh.isPoints)&&!viewFrustum.intersectsObject(mesh))return;
   // Fault-isolated: a PRT failure leaves this geometry on static_sh and is reported.
   let prt=null;if(this.prtEnabled.value&&mesh.geometry){try{prt=this.attachPrt(mesh.geometry);}catch(error){prt={state:'unsupported',reason:'PRT transfer: '+error.message};this.prtGeometry.set(mesh.geometry,prt);}}
   if(Array.isArray(mesh.material)){for(const group of mesh.geometry?.groups||[])addMaterial(mesh.material[group.materialIndex],prt);}else addMaterial(mesh.material,prt);
  };
  let culledRoots=0;
  const visitRoot=root=>{
   const subject=root.userData.lightingSubject;if(!subject)return;
   assignedMaterials.clear();
   // Object-function inputs of this root (imports first, then the owner's exports), memoized per tick by owner and imports.
   let rootFnInputs=null;const rootInputs=()=>{if(rootFnInputs)return rootFnInputs;
    const imports=root.userData.nativeObjectImports??new Map(),owner=this.queries.objectsById?.get(root.userData.nativeFunctionTagIndex)??this.queries.objects.get(subject.tag);
    const evaluateInput=name=>imports.has(name)?Math.max(0,Math.min(1,imports.get(name))):evaluateObjectFunction(owner?.data.Functions,name,{imports,gameSeconds,periodicTable:nativePeriodicTable(),curve:functionCurve}).value;
    if(!inputMemo)return rootFnInputs={get:evaluateInput};
    let sig='';for(const [k,v] of imports)sig+=k+'='+v+';';
    const ownerKey=owner&&typeof owner==='object'?owner:noOwner;let byOwner=inputMemo.get(ownerKey);if(!byOwner)inputMemo.set(ownerKey,byOwner=new Map());
    let values=byOwner.get(sig);if(!values)byOwner.set(sig,values=new Map());
    // Outcomes, errors included: a failing input (an export the owner lacks) fails the same way for the whole tick.
    return rootFnInputs={get:name=>{let v=values.get(name);if(v===undefined){try{v={value:evaluateInput(name)};}catch(error){v={error};}values.set(name,v);}if(v.error)throw v.error;return v.value;}};};
   // shield_intensity channel of this root (vitality and tick): evaluated once for all its emission materials.
   let shieldMemo=null;const shieldState=()=>shieldMemo??(shieldMemo={vitality:root.userData.nativeShieldVitality,functions:this.queries.objects.get(subject.tag)?.data.Functions,channel:undefined,error:null});
   if(window.HaloPrototype?.lightingSubtreeCache===false)root.traverseVisible(collectMaterial);
   else{const entries=subtreeMaterialNodes(root,this.subtreeCache??=new WeakMap());for(let i=0;i<entries.length;i++)if(shownUnder(entries[i]))collectMaterial(entries[i].node);}
   if(!assignedMaterials.size){culledRoots++;return;}
   const firstSubject=!active.has(subject.id);active.add(subject.id);if(firstSubject)(this.subjectRoots??=new Map()).set(subject.id,root);
   let cached=this.cache.get(subject.id);
   if(firstSubject){try{
    let inputs=this.subjectInputs.get(subject.id);if(!inputs){inputs=new LightingInputCache();this.subjectInputs.set(subject.id,inputs);}
    const changed=inputs.update(subject);
    if(changed){inputs.geometry=null;inputs.location=null;}
    if(!inputs.geometry)inputs.geometry=this.queries.geometry(subject);
    const geometry=inputs.geometry,eye=worldCamera.position,distance=Math.hypot(geometry.position[0]-eye.x,geometry.position[1]-eye.y,geometry.position[2]-eye.z);
    const importance=worldCamera.isOrthographicCamera?geometry.radius*height*Math.abs(worldCamera.projectionMatrix.elements[5])/2:geometry.radius*height/(2*Math.tan(worldCamera.fov*Math.PI/360)*Math.max(distance,geometry.radius));
    const previous=cached;
    const spatial=this.local.scene.lightingSpatial,reflections=this.local.scene.reflections;
    // An inside location is deterministic for unchanged authored inputs. Outside
    // fallback carries recovered history; let the original routine own it.
    // Resolved before the cache update: 28c2c4 feeds it to 2b6bc8 (cube pick).
    if(changed||inputs.spatial!==spatial||inputs.reflections!==reflections||!inputs.location||inputs.location.outside){
     const mask=spatial.bsps.reduce((m,b)=>m|(1<<b.index),0),location=this.api.Halo3Spatial.locate(spatial,subject.position,mask,previous?.reflectionLocation);
     inputs.location=location;inputs.spatial=spatial;inputs.reflections=reflections;
     inputs.cubeIndex=!location.outside?reflections?.clusters?.find(c=>c.cluster===location.cluster&&(c.bsp===undefined||c.bsp===location.bsp))?.cube:undefined;
    }
    const environmentLocation=inputs.location.outside?null:{bsp:inputs.location.bsp,cluster:inputs.location.cluster};
      cached=reuseUnchangedProbeCache(previous,changed,subject,{clock,importance,seekEpoch})
       ??this.api.Halo3PlaybackProbes.updateReplayCache(cached?.error?null:cached,subject,{clock,importance,seekEpoch,environmentLocation,geometry},this.queries);
    cached.objectType=geometry.type;
    if(cached.probe!==previous?.probe||!previous?.packet){cached.packet=this.api.Halo3ActorLighting.packet(cached.probe,{minimumLighting:-1,debugMode:0});cached.packetMinimumLighting=-1;cached.packetProbe=cached.probe;}
    else{cached.packet=previous.packet;cached.packetMinimumLighting=previous.packetMinimumLighting;cached.packetProbe=previous.packetProbe;}
    cached.reflectionLocation=inputs.location;
    // C-4.3: native pair from cache+0x454 (2b6bc8) with blend +0x460 (the
    // lifecycle phase); 28ad0c/288b42: map_1 = previous, weight 1-blend.
    // 288304: bitmap index -1 (288315, the 2779b0 record default kept while the object has never
    // been inside a cluster with cubemaps) binds the default dynamic cube, as an unpickable index does.
    const env=cached.state?.environment;
    if(env){cached.environmentSelection=env;cached.reflectionBlend=cached.state.phase;const pickable=this.local.scene.reflections?.pickableCubes,fallback=i=>i<0||Array.isArray(pickable)&&!pickable.includes(i)&&(this.local.scene.reflections?.unexportableCubes||[]).some(u=>u.bitmap===i&&/outside scenario cube bitmap/.test(u.reason)),cube=i=>fallback(i)?this.resources.cubes.get('default'):i>=0?this.resources.cubes.get(i):undefined;cached.reflectionCube=cube(env.cube);cached.reflectionCube1=cube(env.previousCube);cached.reflectionSource=[env.cube,env.previousCube].map(i=>fallback(i)?'native-default-dynamic-cube (288304 fallback)':'scenario cube '+i);}
    else{cached.environmentSelection=null;cached.reflectionBlend=1;cached.reflectionCube=this.resources.cubes.get(inputs.cubeIndex);cached.reflectionCube1=undefined;}
   }catch(e){cached={error:e.message};}this.cache.set(subject.id,cached);}
   if(firstSubject){counts.subjects++;counts[subject.kind==='player'?'players':'objects']++;if(subject.tag.includes('crate'))counts.crates++;}if(cached.error)this.coverage.add(subject,null,'object-probe',cached.error,'missing-input');
   const p=cached.probe;if(firstSubject&&p)counts[p.route==='world-surface'?'world':p.route==='instance-surface'?'instance':'air']++;
   if(firstSubject&&p&&examples.length<8)examples.push({id:subject.id,kind:subject.kind,tag:subject.tag,route:p.route,hit:p.sourceHit??null,attempted:p.attempted});
   // v8: geometry chunks share a material array. Apply one subject-root
   // assignment per material, retaining root visitation order (including nested
   // subjects) and the first owner that initializes source emission functions.
   for(const [material,source]of assignedMaterials){
    // These source displays own emissive radiance and do not use object probes.
    if(material.userData.nativeDisplay&&!material.isMeshStandardMaterial)continue;
    const e=this.bind(material,source);if(!e){const binding=this.queries.material(source.model,source.index,source.name),pending=binding&&this.pendingBindings.has(binding.sourceTag),reason=this.rejected.get(material)?.reason??this.status.resourceError??(pending?'Loading authored material resources':'Object shader bridge unavailable for '+material.type);this.coverage.add(subject,source,'material-binding',reason,pending?'pending':'unsupported',binding);continue;}e.uniforms.objectProbeEnabled.value=!!p;if(p)this.litEntries.add(e);
    if(e.uniforms.objectChangeCount.value||e.uniforms.objectDecalChange.value){
     const definition=this.queries.objects?.get(subject.tag)?.data.ChangeColors;
     let changeColors=root.userData.nativeChangeColors;
     if(!changeColors&&root.userData.vehicle){
      let authored=root.userData.authoredChangeColors;
      if(authored?.tag!==subject.tag)authored=root.userData.authoredChangeColors={tag:subject.tag,...authoredChangeColors(definition)};
      changeColors=authored.colors;
      for(const reason of authored.unresolved)this.coverage.add(subject,source,'change-color','Change color '+reason+'; white','missing-input',e.binding);
     }
     // 288b68 externs 15-18 read the cache+0x468 dwords that 28ad0c copies for
     // every object draw. 28b960 writes only slots whose 3466a8 query succeeds
     // (slot < the object's change_colors count) after the 2779b0 memset, so a
     // slot past the definition's count is black (0,0,0), not white (Ghost Town
     // water_barrels reuses the two_change_color pallet shader with none).
     // Recorded player colours (armor.js, MCC writer 18000D05C) still win:
     // three selected palette entries plus palette zero, with a team override
     // on slots 0 and 1. Present colours round-trip the 8-bit packing.
     // A present slot the viewer cannot resolve, or an unknown count, keeps
     // the material colour / white.
     const count=Array.isArray(definition)?definition.length:null,slots=[0,1,2,3].map(i=>changeColors?.[i]??(count!==null&&i>=count?null:i===0?[material.color.r,material.color.g,material.color.b]:[1,1,1]));
     const constants=this.api.Halo3ObjectLighting?.shaderChangeColors?.(slots)??slots.map(c=>c??[0,0,0]);
     for(let i=0;i<4;i++)e.uniforms.objectColors.value[i].fromArray(constants[i]);counts.changeColorMaterials++;}
    if(e.uniforms.objectEmission.value){
     e.uniforms.objectIllumIntensity.value=e.staticIllumIntensity;
     const sh=shieldState(),vitality=sh.vitality,functions=sh.functions,fn=e.emissionCurve&&Number.isFinite(vitality)?shieldFunctionOf(functions):null;
     if(e.emissionCurve&&Number.isFinite(vitality)&&fn){
      // halo3.dll 180346118/1803463B0: the whole authored function graph (shield_static periodic
      // on game time, turned off with shield_depleted, inverted, scaling the vitality curve).
      // Object handler 1803486BC: shield_vitality = object+0xF8 clamped; shield_depleted = 1 only
      // when the current shield is exactly 0 and the (trait-scaled) maximum is positive.
      // Game time = integer game ticks * seconds per tick (time globals +0xC * +8); the film clock is
      // taken as the native game tick (origin not independently traced).
      try{
       if(sh.error)throw sh.error;
       if(sh.channel===undefined){try{const imports=new Map([['shield_vitality',vitality],['shield_depleted',vitality===0?1:0]]);sh.channel=evaluateObjectFunction(functions,'shield_intensity',{imports,gameSeconds,periodicTable:nativePeriodicTable(),curve:functionCurve}).value;}catch(error){sh.error=error;throw error;}}
       e.uniforms.objectIllumIntensity.value=globalThis.HaloNativeFunctions.evaluateTagProperty(e.emissionCurve,[sh.channel]);
      }catch(error){this.coverage.add(subject,source,'armor-light-function',error.message,/periodic table unavailable/.test(error.message)?(periodicTableError?'missing-input':'pending'):'unsupported',e.binding);}
      this.coverage.add(subject,source,'armor-light-inputs','Shield maximum and player shield traits (1801486E4) assumed enabled; game-time origin = film clock 0','assumption',e.binding);
     }else if(e.emissionCurve)this.coverage.add(subject,source,'armor-light-vitality','Recorded armor light vitality unavailable; authored static intensity','missing-input',e.binding);
     for(const anim of e.timeParameters||[]){
      let result=null;
      try{
       const fnInputs=rootInputs();
       // The memo key: the tick and the named input values this animation reads. A key that cannot be built (an input
       // that fails) takes the plain evaluation, which raises the same error in the same order as before.
       let key=null;if(inputMemo&&(anim.keyable??=keyableAnimation(anim))){key=tickKey;for(const fn of anim.functions){if(fn.input)key+='|'+fn.input+'='+fnInputs.get(fn.input);if(fn.range)key+='|'+fn.range+'='+fnInputs.get(fn.range);}}
       if(key!==null&&anim.memoKey===key&&anim.memoResult)result=anim.memoResult.slice();
       else{nativePeriodicTable();result=animatedMaterialParameter(anim.source,anim.functions,{gameSeconds,objectInput:fnInputs.get});if(key!==null){anim.memoKey=key;anim.memoResult=result.slice();}}
      }catch(error){result??=Array.from(anim.source);this.coverage.add(subject,source,'material-animation',anim.name+': '+error.message,'missing-input',e.binding);}
      if(anim.flipY){result[1]=-result[1];result[3]=1-result[3];}
      const u=typeof anim.uniform==='number'?e.uniforms.objectIllumChannels.value[anim.uniform]:e.uniforms[anim.uniform];
      if(typeof anim.uniform==='number')u.fromArray(result);
      else if(anim.component!==undefined)u.value.setComponent(anim.component,result[0]);
      else if(typeof u.value==='number')u.value=result[0];else u.value.fromArray(result);
      if(anim.name==='self_illum_color')e.uniforms.objectIllumAlpha.value=result[3];
     }
    }
    if(e.sourceDecal)counts.decalMaterials++;if(e.blendMode==='additive')counts.additiveMaterials++;
    if(e.uniforms.objectAuthoredBasis.value)counts.authoredBasisMaterials++;if(e.uniforms.objectBumpDetail.value)counts.detailNormalMaterials++;if(e.uniforms.objectEmission.value&&e.uniforms.objectSimpleEmission.value)counts.simpleEmissionMaterials++;
    e.uniforms.objectEnvironment.value=false;
    if(e.perPixelEnvironment&&e.terrain){e.uniforms.objectEnvironment.value=true;counts.reflectionMaterials++;}
    else if(e.perPixelEnvironment){if(e.perPixelCube){e.uniforms.objectCube.value=e.perPixelCube;e.uniforms.objectEnvironment.value=true;counts.reflectionMaterials++;}else this.coverage.add(subject,source,'reflection',e.binding.environmentCubeUnsupported??'Authored per-pixel environment cube unavailable; refresh prepared map','missing-input',e.binding);}
     else if(e.dynamicEnvironment){const blend=cached.reflectionBlend??1,c0=cached.reflectionCube,c1=cached.reflectionCube1,need0=blend>0,need1=blend<1;if((!need0||c0)&&(!need1||c1)&&(c0||c1)){e.uniforms.objectCube.value=c0??c1;e.uniforms.objectCube1.value=c1??c0;e.uniforms.objectCubeBlend.value=blend;e.uniforms.objectEnvironment.value=true;counts.reflectionMaterials++;if(need1)counts.blendedReflectionMaterials=(counts.blendedReflectionMaterials||0)+1;}else {const loc=cached.reflectionLocation,env=cached.environmentSelection;this.coverage.add(subject,source,'reflection',env?'Native cube pair '+env.cube+'/'+env.previousCube+' (blend '+blend+') not exported; extractor exports single-probe clusters only':'No supported cube at BSP '+loc?.bsp+', cluster '+loc?.cluster+(loc?.outside?' (outside BSP)':''),'missing-input',e.binding);}}
    // material_model none is drawn by objectMaterialNone (calc_material_none_ps), not objectModel.
    if(e.materialModel&&e.materialModel!=='diffuse_only'&&e.materialModel!=='none'&&!e.uniforms.objectModel.value&&!e.sourceDecal)this.coverage.add(subject,source,'specular-model',e.specularReason??('Unsupported material model: '+e.materialModel),'unsupported',e.binding);
    if(e.selfIllumReason&&!e.sourceDecal)this.coverage.add(subject,source,'self-illumination',e.selfIllumReason,'unsupported',e.binding);
    if(e.sourceDecal)this.coverage.add(subject,source,'decal-lighting','Forward decal reconstruction; native G-buffer interaction unavailable','assumption',e.binding);
    if((e.detailNormalGap??=e.binding.categories.some(c=>c.name==='bump_mapping'&&c.value==='detail')&&!e.uniforms.objectBumpDetail.value))this.coverage.add(subject,source,'detail-normal','Authored detail normal unavailable; refresh prepared map','missing-input',e.binding);
    const prt=this.prtEnabled.value?prtStates.get(material):null;
    if(prt?.applied)counts.prtMaterials++;
    if(prtBlocked)this.coverage.add(subject,source,'prt-transfer',prtBlocked,'missing-input',e.binding);
    else if(prt?.state==='unmapped'){
     // Only a gap where the map authors PRT for this model (prt null: native static_sh too).
     const authored=this.queries.models?.get(source.model);
     if(authored&&!('prt' in authored))this.coverage.add(subject,source,'prt-transfer','Prepared map predates the PRT export; refresh prepared map','missing-input',e.binding);
     else if(authored?.prt?.file)this.coverage.add(subject,source,'prt-transfer','Viewer geometry has no source-mesh map; static_sh where the map authors static_prt','unsupported',e.binding);
    }
    else if(prt&&prt.state!=='applied'&&prt.state!=='none')this.coverage.add(subject,source,'prt-transfer',prt.reason,['pending','missing-input'].includes(prt.state)?prt.state:'unsupported',e.binding);
    if(p){e.uniforms.objectSH.value=cached.packet.lighting;e.uniforms.objectDirection.value.fromArray(p.direction);e.uniforms.objectIntensity.value.fromArray(p.intensity);this.minimumBindings.set(material,{entry:e,cached});counts.litMaterials++;if((e.vehicleModel??=source.model.includes('\\vehicles\\')))counts.vehicleMaterials++;}}
  };
  // The subject roots in traversal order from the registry (lighting-subject-registry.js) instead of a walk over
  // every visible node; HaloPrototype.lightingSubjectRegistry=false walks, lightingSubjectAudit=true does both and counts
  // any difference in the roots or their order (status.subjectAudit).
  if(window.HaloPrototype?.lightingSubjectRegistry===false)scene.traverseVisible(visitRoot);
  else{const roots=orderedLightingRoots(scene,lightingSubjectRoots,this.rootScratch??=[]);
   if(window.HaloPrototype?.lightingSubjectAudit===true){const walked=[];scene.traverseVisible(r=>{if(r.userData.lightingSubject)walked.push(r);});const same=walked.length===roots.length&&walked.every((r,i)=>r===roots[i]);const a=this.status.subjectAudit??(this.status.subjectAudit={checked:0,mismatches:0,last:null});a.checked++;if(!same){a.mismatches++;a.last={walked:walked.map(r=>(r.name||r.type)+'#'+r.id),registry:roots.map(r=>(r.name||r.type)+'#'+r.id)};}}
   for(let i=0;i<roots.length;i++)visitRoot(roots[i]);}
  for(const id of this.cache.keys())if(!active.has(id)){this.cache.delete(id);this.subjectInputs.delete(id);}
  let queries=0,interpolating=0,specialized=0;for(const c of this.cache.values()){queries+=c.queriesMade||0;if(c.state&&!c.state.converged)interpolating++;if(c.specialized)specialized++;}
   this.status.probeCache={lifecycle:'recovered-28c2c4',clock:'film ticks at60Hz; fresh seek history',importance:'viewer projected radius in pixels',timeControls:'neutral viewer switches',queries,interpolating,specialized};
  this.status.culledRoots=culledRoots;
  try{this.projectedShadowJobs(worldCamera,height,{foregroundPass,scene});}catch(error){this.status.projectedShadows={state:'error',reason:error.message,submitted:0};}
  const coverage=this.coverage.snapshot();counts.unsupported=coverage.materials+coverage.objects;for(const issue of coverage.issues)if(issue.state!=='pending'&&issue.state!=='assumption')reasons.add(issue.reason);
  Object.assign(this.status,{frames:(this.status.frames||0)+1,pendingMaterials:this.pendingBindings.size,...counts,coverage,examples,reasons:[...reasons],materialScope:'Authored albedo, detail blends, recorded change colors, Cook/Phong constants and single-cluster reflection cubes. Native decal G-buffer, multiple-probe blending, generated PNG normal-map mips and material animation remain incomplete.'});
 }
 // C-3: native caster selection (halo3.dll 284638 -> 2A0504 / 2a05f4) for the subjects whose probe
 // caches this pass just advanced (direction = cache+0x250 shadowCurrent). Pure CPU: no GPU
 // submission happens here. Native steps reproduced:
 //  - throttle copy scaled by the user's MCC LightingQuality/ShadowQuality/DetailsQuality
 //    (1800D862C; host HaloMccVideoSettings, HaloPrototype.mccShadowQuality overrides shadows);
 //  - 284638: in the first-person view (director perspective 0: the foreground pass presents the
 //    focus unit's view models) the unit's own shadow is 2A0504 (alpha 1 - camo, size 1.0) unless
 //    throttle flag 4 (ShadowQuality 0); that unit is excluded from the world list and its view
 //    models never cast;
 //  - 2528AC/252734/28B2C0/20B868: slot shadow bit (28b22c), fade bytes: byte 0 == 0 drops the
 //    entry, byte 2 is the receiver intensity (2a05f4 alpha8/255);
 //  - 2a05f4: roots only, size from 2a704c, threshold [8AD07C] feedback against the budget;
 //  - 29dd68: child spheres of the attached objects under the caster root (held weapons).
 // Every input the viewer cannot produce natively is listed in status.unresolved.
 projectedShadowJobs(worldCamera,height,{foregroundPass=null,scene=null}={}){
  const J=this.api?.Halo3ShadowJobs??globalThis.Halo3ShadowJobs,C=this.api?.Halo3ShadowCasters??globalThis.Halo3ShadowCasters;
  if(!J){this.status.projectedShadows={state:'unavailable',reason:'Halo3ShadowJobs module not loaded',submitted:0};return;}
  const entry=J.throttleEntry(this.local.scene),unresolved=new Set();
  if(!entry){const t=this.local.scene?.performanceThrottle;this.status.projectedShadows={state:'unresolved',reason:t?.unresolved??(t?'performance throttle export invalid':'scene predates the performance throttle export'),submitted:0};return;}
  const selection=typeof C?.objectFade==='function'&&typeof J.mccThrottle==='function';
  if(!selection)unresolved.add('Halo3ShadowCasters native selection (28B2C0/2A0504) not loaded: unfaded viewer-visible casters');
  const controls=selection?J.mccThrottle(entry,mccVideoSettings()):J.throttleControls(entry,null);
  for(const u of controls.unresolved||[])unresolved.add(u);
  const special=!!(controls.flags&8);
  const e=worldCamera.matrixWorld.elements,eye=[e[12],e[13],e[14]],forward=[-e[8],-e[9],-e[10]];
  const perspective=!!worldCamera.isPerspectiveCamera,ppu=perspective?height/(2*Math.tan(worldCamera.fov*Math.PI/360)):null;
  if(!perspective)unresolved.add('orthographic viewer camera: 2a704c projected size unavailable');
  // 28B2C0 scales the eye distance by render camera +0x34 = 0.785 x observer horizontal FOV / 70 deg
  // (horizontalFovScale), the same scale the dynamic-light priority uses (viewScaleFromCamera).
  const viewScale=perspective?horizontalFovScale(worldCamera):null;
  // A threshold that is no longer finite would disable projected shadows for the rest of
  // the session; start the feedback again from [8AD07C]'s initial value instead.
  if(!Number.isFinite(this.shadowThreshold))this.shadowThreshold=C?.INITIAL_THRESHOLD??1;
  const threshold=this.shadowThreshold;
  // 284638: first-person view owner and its view models.
  const fpRoots=this.lastForegroundRoots=new Set(foregroundPass?.enabled?foregroundPass.roots:[]);
  // An orthographic view (3D orbit) has no 2a704c size or 28B2C0 view scale: every caster's fade is
  // unresolved and shadowSubmission refuses the frame, so no job built here could be drawn. Advance
  // the threshold as those uncontrolled casters would (count 0) and skip building the jobs.
  if(!perspective){
   this.shadowJobInputs=[];
   if(selection)this.shadowThreshold=C.nextThreshold(threshold,0,controls.budget,{frozen:false,special});
   this.status.projectedShadows={state:'unsupported',reason:'orthographic viewer camera: perspective camera required for c8/main record',submitted:0,controls,threshold:{used:threshold,next:this.shadowThreshold},unresolved:[...unresolved]};
   return;
  }
  (this.camoMemo??=new Map()).clear();
  const fpSubject=[...fpRoots].map(r=>r.userData?.lightingSubject?.id).find(id=>id!=null)??null;
  const fpRule=selection?C.firstPersonShadow({flags:controls.flags,perspective:fpSubject!==null?0:-1,unit:fpSubject,camo:fpSubject!==null?this.subjectCamo(fpSubject,scene,fpRoots):0}):null;
  const examples=[],inputs=this.shadowJobInputs=[],ineligible=[],dropped=[];let defaulted=0;
  const jobInput=(id,root,cached,geometry,alpha,size)=>{
   const direction=cached.state?.currentValid&&cached.state.shadowCurrent?cached.state.shadowCurrent:null;if(!direction)defaulted++;
   const nodes=this.casterHierarchy(root,geometry);
   const bounds=J.casterBounds(0,direction??[0,0,-1],i=>nodes[i]);
   inputs.push({id,root,size,alpha,special,direction,bounds,childSpheres:nodes.length-1});
   if(examples.length<6){const job=J.buildJob({objectId:id,alpha,size,special,direction,bounds});examples.push({subject:id,alpha,directionSource:direction?'cache+0x250':'default (0,0,-1): no valid cache',size:job.size,targetSize:job.targetSize,shader:job.shader.name,filter:job.shader.filter,childSpheres:nodes.length-1,forward:job.box.forward,half:job.box.half,casterViewRows:Array.from(job.casterViewRows)});}
  };
  let firstPerson={state:fpRule?.draw?'pending':'none',reason:fpRule?.reason??(fpSubject===null?'not a first-person view':null)};
  if(fpRule?.draw){
   // 2A0504 runs before 2a05f4 and is not counted against the budget. The caster is the unit's
   // game-state (third-person) model, which the viewer hides in first person.
   const cached=this.cache.get(fpSubject),geometry=this.subjectInputs.get(fpSubject)?.geometry,root=this.thirdPersonRoot(fpSubject,scene,fpRoots);
   if(!cached||cached.error||!geometry)firstPerson={state:'unresolved',reason:'first-person unit lighting cache unavailable'};
   else if(!root)firstPerson={state:'unresolved',reason:'first-person unit third-person model not in the scene'};
   else{jobInput(fpSubject,root,cached,geometry,fpRule.alpha,fpRule.size);inputs[inputs.length-1].firstPerson=true;firstPerson={state:'job',alpha:fpRule.alpha};}
  }
  // count: casters drawn. controlled: those whose fade the threshold actually scales. Native
  // resolves every caster's fade, so its count shrinks as the threshold rises; casters drawn
  // here with an unresolved fade would hold the count up and run the threshold to infinity.
  let count=0,controlled=0;
  for(const [id,cached]of this.cache){
   if(!this.activeSubjects.has(id)||cached.error)continue;const geometry=this.subjectInputs.get(id)?.geometry;if(!geometry)continue;
   if(fpRule?.excluded!=null&&id===fpRule.excluded)continue; // 2a05f4 excluded object
   const root=this.subjectRoots?.get(id);if(root&&fpRoots.has(root))continue; // view models never cast
   const subject=root?.userData.lightingSubject,tag=subject?.tag,object=this.queries?.objects?.get(tag),eligibility=nativeShadowEligibility(this.queries?.objects?.get(tag)?.data,!!(controls.flags&8));
   if(!eligibility.eligible){if(ineligible.length<16)ineligible.push({subject:id,tag,reason:eligibility.reason});continue;}
   const distance=Math.fround((geometry.position[0]-eye[0])*forward[0]+(geometry.position[1]-eye[1])*forward[1]+(geometry.position[2]-eye[2])*forward[2]);
   const diameter=ppu?Math.fround(Math.fround(2*geometry.radius*ppu)/Math.max(Math.abs(distance),Math.fround(.1))):0;
   let alpha=1,thresholdControlled=false;
   if(selection){
    const fade=this.subjectFade(C,{id,cached,geometry,object,subject,eye,viewScale,special,threshold,lodScale:controls.objectFadeModifier,diameter:ppu?diameter:null,root,scene,fpRoots});
    if(fade.unresolved){unresolved.add(fade.unresolved);}
    else{
     if(fade.bytes[0]===0){if(dropped.length<16)dropped.push({subject:id,reason:'LOD fade byte 0 is 0 (beyond disappear distance)'});continue;}
     if(fade.bytes[2]===0){if(dropped.length<16)dropped.push({subject:id,reason:'shadow fade byte 2 is 0'});continue;}
     alpha=Math.fround(fade.bytes[2]/255);thresholdControlled=true;
    }
   }
   if(object?.data?.LightmapShadowMode?.value===3&&object?.data?.Model)unresolved.add('lightmap shadow mode 3 casters route to 29f4e4 (not decoded); drawn through 29e848');
   jobInput(id,root,cached,geometry,alpha,J.selectionSize(diameter,controls.sizeScale));count++;if(thresholdControlled)controlled++;
  }
  // 2a05f4 tail: the threshold that 20B868 multiplies into the shadow fade distance.
  if(selection)this.shadowThreshold=C.nextThreshold(threshold,controlled,controls.budget,{frozen:false,special});
  unresolved.add('visible list: viewer frustum-visible subjects stand in for the portal frusta (2533F8 over 254414/25487C/254E20); shadow-only casters outside the view (2528AC 3x radius test) are not built');
  unresolved.add('seated units are separate casters: film seat links (vehicles.js recordedSeatEdges) do not reach the lighting inputs, so the vehicle root does not include its riders (2a05f4 roots only)');
  unresolved.add('dead-biped age fade (343678 entry bit 2 = unit +0x110 bit 2 set by 36EC80): object +0xA4 / +0x3A0 ticks untraced');
  // Caster raster/clear and the normal-buffer format/clear are native now
  // (Halo3ShadowJobs.CASTER_RASTER / GEOMETRY_PASS); what remains is listed.
  // Ordinary playback submits through beginPlaybackShadows/endPlaybackShadows
  // (AuthoredLightingPlayback drawWorld); HaloPrototype.nativeShadows=false opts out.
  const missing=window.HaloPrototype?.nativeShadows===false?['disabled by HaloPrototype.nativeShadows=false']:[];
  this.status.projectedShadows={state:'constructed',submitted:0,blocked:missing.join('; '),
   nativeContracts:typeof J.frameReadiness==='function'?{casterRaster:'27924c/277f90(3): D24S8 clear 1.0, bias 50331, slope 1.414, CULL_FRONT',geometry:'180278e54: MRT0 surface 18 (no clear), MRT1 surface 20 R10G10B10A2 clear 0x008080ff'}:null,
   controls,threshold:{used:threshold,next:this.shadowThreshold,source:'2a05f4 [8AD07C] feedback (count '+controlled+' of '+count+' drawn, budget '+controls.budget+')'},firstPerson,jobs:inputs.length,defaultDirections:defaulted,examples,
   ineligible,dropped,eligibility:'visible-slot shadow bit (252540 arg6) = throttle flag bit 3 || 28b22c(definition), via 343678 cluster-reference byte +1 bit 1 and 252734; runtime object +6 bit 0 unresolved (assumed clear)',
   unresolved:[...unresolved]};
 }
 // 28B2C0 for one viewer subject. Returns {bytes} or {unresolved: reason}.
 subjectFade(C,{cached,geometry,object,subject,eye,viewScale,special,threshold,lodScale,diameter,root,scene,fpRoots}){
  if(viewScale===null)return{unresolved:'orthographic viewer camera: 28B2C0 render camera +0x34 unavailable'};
  if(!object)return{unresolved:'object definition absent from the prepared scene'};
  if(!('modelLod' in object))return{unresolved:'prepared scene predates the hlmt LOD export (query-object-bindings objects[].modelLod): fade alpha 1'};
  if(!Number.isFinite(lodScale))return{unresolved:'prepared scene predates the throttle object fade modifier (+0x14) export: fade alpha 1'};
  const lod=object.modelLod,model=lod?{disappear:lod.disappearDistance,beginFade:lod.beginFadeDistance,shadowFade:lod.shadowFadeDistance,instanceDisappear:lod.instanceDisappearDistance}:null;
  // 28BAC4: no cache (air fallback without native packet state) skips the cache+0x448 term.
  const scalar1ec=cached.state&&Number.isFinite(cached.probe?.scalar1ec)?cached.probe.scalar1ec:null;
  try{
   return C.objectFade({eyeDistance:C.eyeDistance(geometry.position,eye),viewScale,special,shadowAllowed:true,scalar1ec,objectType:geometry.type,camo:this.subjectCamo(subject?.id,scene,fpRoots,root),
    radius:Math.fround(geometry.radius/(subject?.scale||1)),threshold,model,lodScale,projectedDiameter:diameter});
  }catch(error){return{unresolved:'28B2C0 fade: '+error.message};}
 }
 // Host-owned projected shadows (native-only mode, docs/native-renderer.md "Projected shadows on the host"): the facts of
 // projectedShadowJobs the host cannot derive itself, per lighting root of the packet (rootList order = root ids): shadow
 // eligibility of the definition, its hlmt LOD export, the active-camouflage amount, the 29dd68 caster hierarchy spheres;
 // frame-level: the MCC-scaled throttle controls, the 2A0504 first-person rule, the view scale, the camera forward and the
 // frame atmosphere. The host owns the fade (its lighting cache holds the probe term), the threshold feedback, the caster
 // direction (cache shadowCurrent) and every job.
 hostShadowInputs({worldCamera,scene,rootList,firstPersonRoots}){
  const J=this.api?.Halo3ShadowJobs??globalThis.Halo3ShadowJobs,C=this.api?.Halo3ShadowCasters??globalThis.Halo3ShadowCasters;
  const fail=reason=>{this.status.hostShadows={state:'unavailable',reason};return null;};
  if(!J)return fail('Halo3ShadowJobs not loaded');if(!C)return fail('Halo3ShadowCasters not loaded');if(!this.queries)return fail('queries not ready');if(!worldCamera?.isPerspectiveCamera)return fail('perspective camera required');if(window.HaloPrototype?.nativeShadows===false)return fail('HaloPrototype.nativeShadows=false');
  const entry=J.throttleEntry(this.local.scene);if(!entry)return fail('performance throttle export missing');
  const controls=J.mccThrottle(entry,mccVideoSettings()),special=!!(controls.flags&8);
  (this.camoMemo??=new Map()).clear();
  const fpRoots=new Set(firstPersonRoots??[]),fpSubject=[...fpRoots].map(r=>r.userData?.lightingSubject?.id).find(id=>id!=null)??null;
  const fpRule=C.firstPersonShadow({flags:controls.flags,perspective:fpSubject!==null?0:-1,unit:fpSubject,camo:fpSubject!==null?this.subjectCamo(fpSubject,scene):0});
  const roots=[];let fpRootIndex=-1;
  for(let index=0;index<rootList.length;index++){
   const root=rootList[index],subject=root?.userData?.lightingSubject;if(!subject)continue;
   if(fpRoots.has(root))continue; // view models never cast
   let geometry;try{geometry=this.queries.geometry(subject);}catch{continue;}
   const object=this.queries.objects?.get(subject.tag),eligibility=nativeShadowEligibility(object?.data,special),lod=object?.modelLod;
   if(subject.id===fpSubject&&fpRootIndex<0)fpRootIndex=index;
   roots.push({index,eligible:eligibility.eligible,hasLod:!!lod,lodExport:!!object&&('modelLod' in object),type:geometry.type|0,camo:this.subjectCamo(subject.id,scene),scale:subject.scale||1,
    modelLod:lod?[lod.disappearDistance,lod.beginFadeDistance,lod.shadowFadeDistance,lod.instanceDisappearDistance]:[0,0,0,0],spheres:this.casterHierarchy(root,geometry)});
  }
  const e=worldCamera.matrixWorld.elements;
  this.status.hostShadows={state:'sent',roots:roots.length,fpRootIndex,fpDraw:!!fpRule?.draw,rootList:rootList.length,budget:controls.budget};
  return {controls,special,viewScale:horizontalFovScale(worldCamera),forward:[-e[8],-e[9],-e[10]],fpRootIndex,fpDraw:!!fpRule?.draw,fpExcluded:fpRule?.excluded!=null,fpAlpha:fpRule?.draw?fpRule.alpha:1,atmosphere:this.frameAtmosphere,roots};
 }
 // 29dd68 caster hierarchy: the root object sphere (query bounds) plus one child per attached
 // object below the caster root (held weapons: rig.root children carrying the weapon tag index),
 // each child's sphere = its definition bounding offset/radius in that object's frame.
 casterHierarchy(root,geometry){
  const nodes=[{center:geometry.position,radius:geometry.radius,firstChild:-1,nextSibling:-1}];
  const objects=this.queries?.objectsById;
  if(!root||!objects)return nodes;
  const matrix=this.hierarchyMatrix??=new T.Matrix4(),v=this.hierarchyVector??=new T.Vector3();
  root.traverse(node=>{
   if(node===root||node.visible===false||!Number.isInteger(node.userData?.nativeFunctionTagIndex))return;
   for(let p=node.parent;p&&p!==root;p=p.parent)if(p.visible===false)return;
   const d=objects.get(node.userData.nativeFunctionTagIndex)?.data,radius=d?.BoundingRadius,offset=d?.BoundingOffset;
   if(!Number.isFinite(radius)||radius<=0)return;
   node.updateWorldMatrix(true,false);matrix.copy(node.matrixWorld);
   v.set(offset?.X??offset?.[0]??0,offset?.Y??offset?.[1]??0,offset?.Z??offset?.[2]??0).applyMatrix4(matrix);
   const index=nodes.length;nodes.push({center:[v.x,v.y,v.z],radius,firstChild:-1,nextSibling:-1});
   if(index===1)nodes[0].firstChild=1;else nodes[index-1].nextSibling=index;
  });
  return nodes;
 }
 // shadow_generate alpha test of a bound object material (H3EK alpha_test_fx: always clips at
 // 0.5, whatever the material model): the alpha_test_map's GL texture and sample transform.
 casterAlphaTest(material){
  const e=this.entries?.get(material);if(!e?.alphaTest)return null;
  const texture=e.uniforms.objectAlphaTestMap.value,handle=texture&&this.renderer?.properties?.get(texture)?.__webglTexture;
  if(!handle)return{unavailable:'alpha_test_map not uploaded yet'};
  const t=e.uniforms.objectAlphaTestTransform.value;return{texture:handle,transform:new Float32Array([t.x,t.y,t.z,t.w])};
 }
 // The followed unit's game-state model: the subject's root outside the foreground view models.
 // The viewer hides it in first person; it stays posed and keeps its lighting subject.
 thirdPersonRoot(id,scene,fpRoots){
  if(!scene||id==null)return null;
  for(const child of scene.children){if(fpRoots.has(child))continue;if(child.userData?.lightingSubject?.id===id)return child;}
  return null;
 }
 // Active camouflage (object +0x360) as the viewer presents it: a visible NativeCamoPass shell
 // under any of the subject's models (third person, or the first-person view models while the
 // third-person model is hidden) carries the recorded camo amount in factors.x.
 // The shells come from the per-root material-node lists (subtreeMaterialNodes) instead of a walk; the walk read
 // each node's own visibility only, as here. The shadow pass asks once per subject per update (camoMemo).
 subjectCamo(id,scene){
  if(!scene||id==null)return 0;
  const memo=this.camoMemo;if(memo?.has(id))return memo.get(id);
  let amount=0;
  for(const child of scene.children){
   if(child.userData?.lightingSubject?.id!==id)continue;
   const entries=subtreeMaterialNodes(child,this.subtreeCache??=new WeakMap());
   for(let i=0;i<entries.length;i++){const node=entries[i].node,u=node.material?.uniforms;if(node.visible!==false&&u?.factors?.value?.isVector3&&u.sceneLdr&&Number.isFinite(u.factors.value.x)&&u.factors.value.x>amount)amount=u.factors.value.x;}
  }
  memo?.set(id,amount);
  return amount;
 }
 // C-3 submission (default on; HaloPrototype.nativeShadows=false opts out). Builds this frame's
 // complete 29e848 jobs from projectedShadowJobs' inputs and returns the
 // LocalScene.drawNative `nativeShadows` contract plus beginWorld(frame,post),
 // which the caller runs inside drawWorld before objects/actors draw: it
 // copies the structure depth (receiver exclusion) and fills the late inputs
 // (c3/c4 need the map pass's frame atmosphere, g_exposure the frame profile).
 // Jobs are published only after beginWorld, so a frame never draws partial jobs.
 shadowSubmission({gl,worldCamera,width,height,depthFunction}){
  const J=this.api?.Halo3ShadowJobs??globalThis.Halo3ShadowJobs,Shadows=this.api?.Halo3ProjectedShadows??globalThis.Halo3ProjectedShadows,status=this.status.projectedShadows??={};
  const fail=reason=>{status.submission={state:'unavailable',reason,submitted:0};return null;};
  const PoseCasters=this.poseCasterModule?.ViewerPoseCasters,POSE_PROVENANCE=this.poseCasterModule?.POSE_PROVENANCE;
  if(!J?.completeReceiver||!Shadows)return fail('Halo3ShadowJobs/Halo3ProjectedShadows modules not loaded');
  if(!PoseCasters)return fail('native-shadow-casters.js not loaded'+(this.poseCasterError?': '+this.poseCasterError:''));
  if(status.state!=='constructed'||!Array.isArray(this.shadowJobInputs))return fail('projected shadow jobs not constructed this frame');
  // Encoding = depth ordering of the scene buffer (nearer smaller vs reversed).
  // Ordinary playback draws the map with GL LESS after Three's resetState: same
  // ordering as LEQUAL. Native surface 3 is reversed (GEQUAL).
  const encoding=depthFunction===gl.LEQUAL||depthFunction===gl.LESS?'LEQUAL':depthFunction===gl.GEQUAL||depthFunction===gl.GREATER?'GEQUAL':null;if(!encoding)return fail('scene depth comparison has no nearer/farther ordering');
  if(!worldCamera?.isPerspectiveCamera)return fail('perspective world camera required for c8/main record');
  if(!this.shadowRenderer||this.shadowRendererKey!==encoding||this.shadowRendererGL!==gl){this.disposeShadows();this.shadowRenderer=new Shadows(gl,{textureYDown:false,depthFunction:encoding});this.shadowCasters=new PoseCasters(this.shadowRenderer.casters,{alphaTest:material=>this.casterAlphaTest(material)});this.shadowRendererKey=encoding;this.shadowRendererGL=gl;}
  worldCamera.updateMatrixWorld();
  const W=worldCamera.matrixWorld.elements,P=worldCamera.projectionMatrix.elements,main=J.mainRecordFromGL(W,P),mainViewRows=J.d3dViewRows(J.viewProjection(W,P)),depthLinearization=J.viewDepthLinearization(P);
  const pending=[],dropped=[],excluded=[];
  for(const input of this.shadowJobInputs){
   const root=input.root??this.subjectRoots?.get(input.id);if(!root){dropped.push({subject:input.id,reason:'no rendered root'});continue;}
   // 2A0504 casts the first-person unit's game-state model, which the viewer hides (posed) in
   // first person: plan below its root and refresh its world matrices for this frame.
   if(input.firstPerson)root.updateMatrixWorld(true);
   const plan=this.shadowCasters.plan(root,worldCamera.layers,{hiddenRoot:!!input.firstPerson});
   if(plan.unsupported.length){dropped.push({subject:input.id,reason:plan.unsupported.join('; ')});continue;}
   if(plan.excluded.length)excluded.push({subject:input.id,parts:plan.excluded});
   if(!plan.parts.length){dropped.push({subject:input.id,reason:'no casting parts'});continue;}
   const job=J.buildJob({objectId:input.id,alpha:input.alpha??1,size:input.size,special:input.special,direction:input.direction,bounds:input.bounds,mainViewRows,main,depthLinearization,viewport:[0,0,width,height],screenHeight:height,caster:J.nativeCaster([])});
   if(!job.receiver?.filter){dropped.push({subject:input.id,reason:job.shader.name+' not decoded'});continue;}
   job.actors=[{inputs:this.shadowCasters,track:{plan,viewRows:job.casterViewRows},seconds:0,frame:0}];pending.push(job);
  }
  const jobs=[],renderer=this.shadowRenderer,state={structure:null};
  // Native now: MCC-scaled budget/size (1800D862C), 2A0504 first-person rule, 28B2C0 fade alpha
  // (with the hlmt LOD export), 2a05f4 roots/threshold, 29dd68 child spheres. Remaining:
  const fadeAlpha=this.status.projectedShadows?.unresolved?.find(u=>/fade alpha 1|28B2C0/.test(u));
  const approximate=[...(fadeAlpha?['receiver alpha 1: '+fadeAlpha]:[]),
   'visible list: viewer frustum subjects for the portal frusta; no shadow-only (3x radius) casters; seated riders cast separately',
   '2a704c pixels per unit from the viewer canvas height (native: the MCC window resolution)',
   'caster geometry: '+POSE_PROVENANCE+'; transparent parts never cast (no shadow_generate); alpha-tested parts clip at 0.5 when bound natively (older prepared scenes export them without alpha_test_map: their generic fallback parts are dropped)','main record, c8 and View_Projection: viewer camera in native form (derived)','scene depth encoding '+encoding+' (volume test mapped)','receiver gamma2 flags false (untraced)',
   'object/actor receivers: normals redrawn after the world pass (native 180278e54 precedes it); unbound or blended object materials stay excluded',
   'receivers run after world transparents/effects; native 284638 precedes them (and the first-person lighting pass 1802859AB): needs a world-pass hook between opaque and transparent submission',
   'ordinary playback: albedo/normal pass runs after the map radiance pass against its depth (native order: before)'];
  status.submission={state:'pending-world',pending:pending.length,dropped,excluded,submitted:0,poseProvenance:POSE_PROVENANCE,receivers:window.HaloPrototype?.objectShadowReceivers===false?'structure pixels only (HaloPrototype.objectShadowReceivers=false)':'structure pixels + world-opaque object/actor normals (first-person models excluded, as natively)',approximate};
  return{
   jobs,encoding,pending:pending.length,volumes:pending.map(job=>job.volume.packet),
   renderer:{draw:args=>{this.shadowCasters.beginFrame();try{const result=renderer.draw({...args,structureDepth:state.structure,savedDepthRange:args.resetState?trackedDepthRange(gl):undefined});Object.assign(status.submission,{state:'submitted',submitted:result.jobs,draws:result.draws});status.submitted=result.jobs;return result;}finally{this.shadowCasters.endFrame();}}},
   beginWorld:(frame,post)=>{
    const profile=frame?.profile;if(!Number.isFinite(profile?.exposure))throw Error('Frame exposure required for shadow receivers');
    if(profile.bloom?.hdrScale!==J.RECEIVER_DARK_MULTIPLIER)throw Error('Frame HDR scale differs from native 2^[8ac5c0]');
    state.structure=this.copyStructureDepth(gl,post);jobs.length=0; // a prepared context may render twice (provisional + final)
    for(const job of pending)jobs.push(J.completeReceiver(job,{atmosphere:this.frameAtmosphere,eye:main.frame.position,exposure:profile.exposure}));
    status.submission.state='ready';
   }
  };
 }
 copyStructureDepth(gl,post){
  const source=post.depthTargets?.get('scene');if(!source)throw Error('Native scene depth has not been allocated');
  const read=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.READ_FRAMEBUFFER_BINDING),draw=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.DRAW_FRAMEBUFFER_BINDING),scissor=(globalThis.HaloLocalScene?.glIsEnabled??((g,c)=>g.isEnabled(c)))(gl,gl.SCISSOR_TEST);
  try{const copy=post.sceneDepthTarget('shadowStructure',source.width,source.height);gl.disable(gl.SCISSOR_TEST);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,source.framebuffer);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,copy.framebuffer);gl.blitFramebuffer(0,0,source.width,source.height,0,0,source.width,source.height,gl.DEPTH_BUFFER_BIT|gl.STENCIL_BUFFER_BIT,gl.NEAREST);return copy.texture;}
  finally{gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,draw);if(scissor)gl.enable(gl.SCISSOR_TEST);}
 }
 // C-3 ordinary playback (AuthoredLightingPlayback drawWorld). The map radiance
 // pass has already drawn; objects/actors have not. begin: jobs for this frame,
 // the native albedo/normal pass (180278e54) for the map's opaque parts through
 // LocalScene.drawNativeGeometry, then the structure-depth copy and late
 // receiver inputs. end (after the world pass, where LocalScene.drawNative puts
 // nativeShadows): caster -> volume -> receiver per job. Any failure is reported
 // in status and the frame continues without shadows. Viewer ordering: the
 // geometry pass follows the map radiance pass instead of preceding it, so it
 // depth-tests (nearer-or-equal, same program and transform) against the map's
 // finished depth; depth-writing map effects therefore hide structure normals.
 beginPlaybackShadows({gl,post,frame,mapCamera,bounds,mapOptions,worldCamera,resetState=null}){
  const now=globalThis.performance?.now?.bind(globalThis.performance)??Date.now,start=now();
  if(window.HaloPrototype?.nativeShadows===false){const s=this.status.projectedShadows;if(s)s.submission={state:'disabled',reason:'HaloPrototype.nativeShadows=false',submitted:0};return null;}
  try{
   const ldr=frame?.buffers?.ldr;if(!ldr?.framebuffer||!post)throw Error('Native scene buffers and postprocess required');
   const depthFunction=trackedDepthFunction(gl),contract=this.shadowSubmission({gl,worldCamera,width:ldr.width,height:ldr.height,depthFunction});
   if(!contract)return null;
   const submission=this.status.projectedShadows.submission;
   if(contract.pending===0){submission.state='idle';submission.cpuMs=now()-start;return null;}
   const t1=now(),geometry=this.shadowGeometry(gl,post,mapCamera,bounds,mapOptions,contract.encoding,contract.volumes),t2=now();
   contract.beginWorld(frame,post);const t3=now();
   submission.geometry=this.shadowGeometryStatus;submission.cpuMs=t3-start;submission.cpuStages={jobs:t1-start,geometry:t2-t1,structure:t3-t2,draw:0};
   return{contract,geometry,start,resetState,gl,worldCamera};
  }catch(error){const s=this.status.projectedShadows??={};s.submission={state:'error',stage:'begin',reason:error.message,submitted:0};s.submitted=0;return null;}
 }
 endPlaybackShadows(handle,frame,post){
  const now=globalThis.performance?.now?.bind(globalThis.performance)??Date.now,start=now();
  const submission=this.status.projectedShadows?.submission;
  // Object/actor receivers (default on; HaloPrototype.objectShadowReceivers=false keeps
  // structure-only receivers). A failure is reported and leaves structure-only receivers.
  let objectCoverage=false;
  if(window.HaloPrototype?.objectShadowReceivers!==false&&handle.gl){
   try{const pass=this.drawObjectNormals(handle.gl,post,handle.geometry,handle.worldCamera);objectCoverage=pass.meshes>0;if(submission)submission.objectReceivers=pass;}
   catch(error){if(submission)submission.objectReceivers={state:'error',reason:error.message};}
   finally{handle.resetState?.();}
  }else if(submission)submission.objectReceivers={state:'disabled'};
  try{handle.contract.renderer.draw({post,buffers:frame.buffers,geometry:handle.geometry,jobs:handle.contract.jobs,resetState:handle.resetState,objectCoverage});}
  catch(error){if(submission)Object.assign(submission,{state:'error',stage:'draw',reason:error.message,submitted:0});if(this.status.projectedShadows)this.status.projectedShadows.submitted=0;}
  if(submission){const draw=now()-start;submission.cpuMs=(submission.cpuMs||0)+draw;if(submission.cpuStages)submission.cpuStages.draw=draw;}
 }
 // Receiver normals of world-opaque objects and actors (native 180278e54 draws them into surface
 // 20 before 284638). Every visible mesh whose materials are all bound, opaque native object
 // materials is redrawn with objectGeometryPass (bumped world normal) where it is the visible
 // surface (depth EQUAL against the finished scene depth, no depth writes). The normal alpha is
 // cleared first so alpha 1 marks exactly these pixels. First-person view models are left out:
 // natively their lighting pass (1802859AB) follows the shadow pass and overwrites them.
 drawObjectNormals(gl,post,geometry,worldCamera){
  const renderer=this.renderer,scene=this.lastScene,depth=post.depthTargets?.get('scene'),normal=geometry?.normal;
  if(!renderer||!scene||!worldCamera)throw Error('Object normal pass needs the prepared renderer, scene and camera');
  if(!depth||!normal?.texture)throw Error('Native scene depth and normal target required');
  if(typeof renderer.setRenderTargetFramebuffer!=='function')throw Error('Renderer cannot target a native framebuffer');
  let fb=this.normalPassFramebuffer;
  if(!fb||this.normalPassKey?.normal!==normal.texture||this.normalPassKey?.depth!==depth.texture){
   fb??=this.normalPassFramebuffer=gl.createFramebuffer();
   const previous=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.FRAMEBUFFER_BINDING);
   try{gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,normal.texture,0);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_STENCIL_ATTACHMENT,gl.TEXTURE_2D,depth.texture,0);gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    const status=gl.checkFramebufferStatus(gl.FRAMEBUFFER);if(status!==gl.FRAMEBUFFER_COMPLETE){this.normalPassKey=null;throw Error('Object normal framebuffer incomplete: 0x'+Number(status).toString(16));}}
   finally{gl.bindFramebuffer(gl.FRAMEBUFFER,previous);}
   this.normalPassKey={normal:normal.texture,depth:depth.texture};
  }
  // Clear only the alpha channel (glClearBuffer honours the colour mask).
  const previous=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.FRAMEBUFFER_BINDING);
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.disable(gl.SCISSOR_TEST);gl.colorMask(false,false,false,true);gl.clearBufferfv(gl.COLOR,0,[0,0,0,0]);gl.colorMask(true,true,true,true);gl.bindFramebuffer(gl.FRAMEBUFFER,previous);
  const fpRoots=this.lastForegroundRoots||new Set(),opaque=material=>{const e=this.entries.get(material);return !!e&&material.visible!==false&&!material.transparent&&material.depthWrite!==false&&material.colorWrite!==false&&(!e.blendMode||e.blendMode==='opaque')&&!e.sourceDecal;};
  const hidden=[],kept=[],materials=new Map();
  // R-2: Three draws nothing below a hidden node, so its subtree (bone chains of hidden rigs,
  // pooled effects, first-person roots) is neither kept nor hidden: the same pixels as the full
  // traversal, whose kept meshes below hidden ancestors were never drawn. Single materials are
  // tested without a per-node array. HaloPrototype.objectNormalsVisibleWalk=false restores it.
  const classify=node=>{
   if(!node.isMesh&&!node.isPoints&&!node.isLine&&!node.isSprite)return;
   const material=node.material,array=Array.isArray(material);
   if(node.isMesh&&!node.isInstancedMesh&&(array?material.length>0&&material.every(opaque):opaque(material))){kept.push(node);if(array)for(const m of material)materials.set(m,null);else materials.set(material,null);}
   else{hidden.push(node);node.visible=false;}
  };
  if(window.HaloPrototype?.objectNormalsVisibleWalk!==false){
   const visit=node=>{
    if(node.visible===false)return;
    if(fpRoots.has(node)){hidden.push(node);node.visible=false;return;}
    // Children first: classify can hide this node, which must not prune its subtree here.
    const children=node.children;for(let i=0;i<children.length;i++)visit(children[i]);
    classify(node);
   };
   const children=scene.children;for(let i=0;i<children.length;i++)visit(children[i]);
  }else scene.traverse(node=>{
   if(node===scene||node.visible===false)return;
   if(fpRoots.has(node)){hidden.push(node);node.visible=false;return;}
   classify(node);
  });
  const target=this.normalPassTarget??=new T.WebGLRenderTarget(1,1,{depthBuffer:false,stencilBuffer:false});
  const previousTarget=renderer.getRenderTarget(),autoClear=renderer.autoClear;
  try{
   if(!kept.length)return{state:'empty',meshes:0};
   for(const m of materials.keys()){materials.set(m,{depthFunc:m.depthFunc,depthWrite:m.depthWrite,depthTest:m.depthTest,blending:m.blending});m.depthFunc=T.EqualDepth;m.depthWrite=false;m.depthTest=true;m.blending=T.NoBlending;this.entries.get(m).uniforms.objectGeometryPass.value=true;}
   // Assign the size directly (as NativeWorldPass does): setSize would dispose the target and
   // with it the attached native framebuffer.
   target.width=depth.width;target.height=depth.height;target.viewport.set(0,0,depth.width,depth.height);target.scissor.set(0,0,depth.width,depth.height);
   renderer.setRenderTargetFramebuffer(target,fb);renderer.resetState();renderer.setRenderTarget(target);renderer.autoClear=false;
   // M5 (11-20): the kept opaque meshes draw through the object pass's tables (phase 'normals': the rows carry
   // objectGeometryPass on and the EqualDepth/no-blend state); three draws what the pass leaves.
   if(this.bindlessRender&&window.HaloPrototype?.objectBindlessNormals!==false)this.bindlessRender(scene,worldCamera,{phase:'normals',after:()=>renderer.setRenderTarget(target)});
   else renderer.render(scene,worldCamera);
   return{state:'drawn',meshes:kept.length,materials:materials.size,coverage:'surface 20 alpha (receiver reads rgb only)'};
  }finally{
   for(const [m,s]of materials){if(!s)continue;Object.assign(m,s);this.entries.get(m).uniforms.objectGeometryPass.value=false;}
   for(const node of hidden)node.visible=true;
   renderer.setRenderTarget(previousTarget);renderer.autoClear=autoClear;
  }
 }
 // Native 180278e54 targets: MRT0 surface 18 (RGBA8, sRGB view) never colour-
 // cleared ([846bb724] only written 0), MRT1 surface 20 (R10G10B10A2) cleared to
 // 0x008080ff, scene depth attached. Same surfaces as Halo3Postprocess
 // beginGeometry, whose validation rejects the native null albedo clear.
 // Only receivers read surface 20, and a receiver shades only pixels the
 // z-fail volume stencils, i.e. whose visible point lies inside that job's
 // volume. The pass therefore draws just the opaque parts whose bounds meet
 // some volume's bounds: the normal at every receiver-shaded pixel is the
 // same as with the whole map; elsewhere surface 20 keeps its native clear.
 // Volume bounds: the packed 801310 mesh lies in the [-1,1]^3 cube, decoded
 // by compression scale then the three node rows (caster vertex shader).
 shadowGeometryCull(parts,volumes){
  const local=this.local,boxes=this.shadowVolumeBoxes?.length>=volumes.length*6?this.shadowVolumeBoxes:(this.shadowVolumeBoxes=new Float64Array(Math.max(36,volumes.length*12))),union=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
  volumes.forEach((packet,v)=>{const n=packet.nodeRows,s=packet.compression;for(let i=0;i<3;i++){const c=n[i*4+3]+n[i*4]*s[4]+n[i*4+1]*s[5]+n[i*4+2]*s[6],e=Math.abs(n[i*4]*s[0])+Math.abs(n[i*4+1]*s[1])+Math.abs(n[i*4+2]*s[2]),pad=1e-4*Math.max(1,Math.abs(c)+e);boxes[v*6+i]=c;boxes[v*6+3+i]=e+pad;union[i]=Math.min(union[i],c-e-pad);union[3+i]=Math.max(union[3+i],c+e+pad);}});
  const out=this.shadowGeometryCulled??=[];out.length=0;
  for(const part of parts){
   const b=local.partBounds.get(part),c=b?.center,r=b?.radius;
   if(!c||!r||!c.every(Number.isFinite)||!r.every(Number.isFinite)){out.push(part);continue;} // unknown bounds: keep
   if(c[0]+r[0]<union[0]||c[0]-r[0]>union[3]||c[1]+r[1]<union[1]||c[1]-r[1]>union[4]||c[2]+r[2]<union[2]||c[2]-r[2]>union[5])continue;
   for(let v=0;v<volumes.length;v++){const o=v*6;if(Math.abs(c[0]-boxes[o])<=r[0]+boxes[o+3]&&Math.abs(c[1]-boxes[o+1])<=r[1]+boxes[o+4]&&Math.abs(c[2]-boxes[o+2])<=r[2]+boxes[o+5]){out.push(part);break;}}
  }
  return out;
 }
 shadowGeometry(gl,post,camera,bounds,options,encoding,volumes=null){
  const J=this.api?.Halo3ShadowJobs??globalThis.Halo3ShadowJobs,local=this.local,depth=post.depthTargets?.get('scene');
  if(!depth)throw Error('Native scene depth has not been allocated');
  if(typeof local?.drawNativeGeometry!=='function'||!Array.isArray(local.drawParts)||!local.partBounds)throw Error('LocalScene native geometry pass unavailable');
  const source=local.drawParts;
  if(this.shadowGeometryParts?.source!==source||this.shadowGeometryParts.materials!==local.scene.materials){
   const materials=local.scene.materials,parts=[];let transparent=0,unbounded=0;
   for(const part of source){if(part.sky)continue;if(['blend','pre_multiplied','additive'].includes(materials[part.material]?.alphaMode)){transparent++;continue;}if(!local.partBounds.has(part)){unbounded++;continue;}parts.push(part);}
   this.shadowGeometryParts={source,materials,parts};
   this.shadowGeometryStatus={pass:'180278e54 albedo/normal (map opaque parts meeting a receiver volume)',opaqueParts:parts.length,parts:parts.length,transparentSkipped:transparent,unboundedSkipped:unbounded,order:'after map radiance (viewer); native precedes it',objectNormals:'objects/actors write no albedo-entry normal; receivers exclude their pixels'};
  }
  const drawn=Array.isArray(volumes)?this.shadowGeometryCull(this.shadowGeometryParts.parts,volumes):this.shadowGeometryParts.parts;this.shadowGeometryStatus.parts=drawn.length;
  const self=this,facade={beginGeometry({normalClear}){
   const albedo=post.target('sceneAlbedo',depth.width,depth.height,gl.SRGB8_ALPHA8),normal=post.target('sceneNormal',depth.width,depth.height,gl.RGB10_A2);
   gl.bindFramebuffer(gl.FRAMEBUFFER,albedo.framebuffer);
   const key=self.shadowGeometryAttachments;
   if(key?.albedo!==albedo||key.normal!==normal||key.depth!==depth.texture){
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,gl.TEXTURE_2D,normal.texture,0);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_STENCIL_ATTACHMENT,gl.TEXTURE_2D,depth.texture,0);gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);
    const status=gl.checkFramebufferStatus(gl.FRAMEBUFFER);if(status!==gl.FRAMEBUFFER_COMPLETE){self.shadowGeometryAttachments=null;throw Error('Native albedo/normal MRT incomplete: 0x'+Number(status).toString(16));}
    self.shadowGeometryAttachments={albedo,normal,depth:depth.texture};
   }else gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);
   gl.viewport(0,0,depth.width,depth.height);gl.clearBufferfv(gl.COLOR,1,normalClear);
   return{albedo,normal,depth};
  }};
  const func=trackedDepthFunction(gl),test=(globalThis.HaloLocalScene?.glIsEnabled??((g,c)=>g.isEnabled(c)))(gl,gl.DEPTH_TEST),mask=trackedDepthMask(gl);
  try{
   // 277f90 reversed key 0x1f = GREATER_EQUAL with writes: nearer-or-equal.
   gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.depthFunc(encoding==='GEQUAL'?gl.GEQUAL:gl.LEQUAL);
   return local.drawNativeGeometry(camera,bounds,options,facade,{parts:drawn,albedoClear:J.GEOMETRY_PASS.albedoClear,normalClear:J.GEOMETRY_PASS.normalClear});
  }finally{gl.depthFunc(func);gl.depthMask(mask);if(test)gl.enable(gl.DEPTH_TEST);else gl.disable(gl.DEPTH_TEST);}
 }
 disposeShadows(){this.shadowRenderer?.dispose();this.shadowRenderer=null;this.shadowCasters=null;this.shadowGeometryAttachments=null;
  if(this.normalPassTarget){this.renderer?.setRenderTargetFramebuffer?.(this.normalPassTarget,undefined);this.normalPassTarget.dispose();this.normalPassTarget=null;}
  if(this.normalPassFramebuffer){this.shadowRendererGL?.deleteFramebuffer(this.normalPassFramebuffer);this.normalPassFramebuffer=null;this.normalPassKey=null;}}
 dispose(){this.disposeShadows();this.disposed=true;for(const [m,e]of this.entries){m.removeEventListener('dispose',e.release);m.onBeforeCompile=e.previous;m.customProgramCacheKey=e.key;Object.assign(m,e.oldBlend);m.needsUpdate=true;}this.entries.clear();this.cache.clear();this.subjectInputs.clear();this.minimumBindings.clear();for(const t of this.lookups||[])t.dispose();this.resources?.dispose();}
}
// H3EK albedo_fx. Albedo remains authored even when a spatial probe misses.
const albedoShade=`if(objectSourceAlbedo){
 if(objectAlbedoMode==1){diffuseColor=vec4(objectAlbedo,objectAlbedoAlpha);}else{
 vec4 base=texture(objectBaseMap,objectUv*objectBaseTransform.xy+objectBaseTransform.zw);base.rgb=pow(max(base.rgb,vec3(0.)),vec3(objectBaseGamma));
 diffuseColor=base;
 if(objectDecalChange){vec4 mask=texture(objectChangeMap,objectUv*objectChangeTransform.xy+objectChangeTransform.zw);mask.rgb=pow(max(mask.rgb,vec3(0.)),vec3(objectChangeGamma));diffuseColor=vec4(mix(vec3(1.),objectColors[0],mask.r)*mix(vec3(1.),objectColors[1],mask.g)*mix(vec3(1.),objectColors[2],mask.b),mask.a);}
 if(!objectDecal){vec4 detail=texture(objectDetailMap,objectUv*objectDetailTransform.xy+objectDetailTransform.zw);detail.rgb=pow(max(detail.rgb,vec3(0.)),vec3(objectDetailGamma));diffuseColor*=detail;diffuseColor.rgb*=4.59479;
  if(objectChangeCount>0){vec4 mask=texture(objectChangeMap,objectUv*objectChangeTransform.xy+objectChangeTransform.zw);mask.rgb=pow(max(mask.rgb,vec3(0.)),vec3(objectChangeGamma));diffuseColor.rgb*=mix(vec3(1.),objectColors[0],mask.r)*mix(vec3(1.),objectColors[1],mask.g);if(objectChangeCount==4)diffuseColor.rgb*=mix(vec3(1.),objectColors[2],mask.b)*mix(vec3(1.),objectColors[3],mask.a);}else if(objectAlbedoMode==0){diffuseColor.rgb*=objectAlbedo;diffuseColor.a*=objectAlbedoAlpha;}
  #ifdef OBJECT_EXTRA_DETAIL
  vec4 detail2=texture(objectDetail2Map,objectUv*objectDetail2Transform.xy+objectDetail2Transform.zw);detail2.rgb=pow(max(detail2.rgb,vec3(0.)),vec3(objectDetail2Gamma));
  if(objectAlbedoMode==2){diffuseColor*=detail2;diffuseColor.rgb*=4.59479;}
  if(objectAlbedoMode==3){vec4 blend=mix(detail,detail2,base.a);diffuseColor=vec4(base.rgb*blend.rgb*4.59479,blend.a);}
  #ifdef OBJECT_DETAIL_OVERLAY
  // albedo_fx calc_albedo_two_detail_overlay_ps.
  if(objectAlbedoMode==5){vec4 overlay=texture(objectDetailOverlayMap,objectUv*objectDetailOverlayTransform.xy+objectDetailOverlayTransform.zw);overlay.rgb=pow(max(overlay.rgb,vec3(0.)),vec3(objectDetailOverlayGamma));vec4 blend=mix(detail,detail2,base.a);diffuseColor=vec4(base.rgb*blend.rgb*overlay.rgb*(4.59479*4.59479),blend.a*overlay.a);}
  #endif
  #ifdef OBJECT_THIRD_DETAIL
  if(objectAlbedoMode==4){vec4 detail3=texture(objectDetail3Map,objectUv*objectDetail3Transform.xy+objectDetail3Transform.zw);detail3.rgb=pow(max(detail3.rgb,vec3(0.)),vec3(objectDetail3Gamma));vec4 blend=mix(mix(detail,detail2,clamp(2.*base.a,0.,1.)),detail3,clamp(2.*base.a-1.,0.,1.));diffuseColor=vec4(base.rgb*blend.rgb*4.59479,blend.a);}
  #endif
  #endif
 }
 }
}else{
 if(objectProbeEnabled&&objectAuthoredAlbedo)diffuseColor.rgb=objectAlbedo;
 #include <map_fragment>
}`;
const normalShade=`#ifdef OBJECT_ALPHA_TEST
if(objectAlphaClip&&texture(objectAlphaTestMap,objectUv*objectAlphaTestTransform.xy+objectAlphaTestTransform.zw).a<.5)discard;
#endif
vec3 objectVertexNormal=normal;
#ifndef OBJECT_HALOGRAM_SHADER
if(objectProbeEnabled&&objectBumpEnabled){
 vec2 xy=texture(objectBumpMap,objectUv*objectBumpTransform.xy+objectBumpTransform.zw).rg*2.-1.;vec3 bump=normalize(vec3(xy,sqrt(max(0.,1.-dot(xy,xy)))));
 if(objectBumpDetail){vec2 d=texture(objectBumpDetailMap,objectUv*objectBumpDetailTransform.xy+objectBumpDetailTransform.zw).rg*2.-1.;vec3 detail=normalize(vec3(d,sqrt(max(0.,1.-dot(d,d)))));bump.xy+=detail.xy*objectBumpCoefficient;bump=normalize(bump);}
 // Derivative basis is a viewer reconstruction until source tangents are bound.
 vec3 p0=dFdx(-vViewPosition),p1=dFdy(-vViewPosition);vec2 u0=dFdx(objectUv),u1=dFdy(objectUv);float det=u0.x*u1.y-u0.y*u1.x;vec3 t=p0*u1.y-p1*u0.y,b=p1*u0.x-p0*u1.x;
 if(objectAuthoredBasis&&dot(objectTangent,objectTangent)>1e-12&&dot(objectBinormal,objectBinormal)>1e-12)normal=normalize(mat3(objectTangent,objectBinormal,normal)*bump);
 else if(det*det>1e-12*max(dot(u0,u0)*dot(u1,u1),1e-30)&&dot(t,t)>1e-30&&dot(b,b)>1e-30)normal=normalize(mat3(normalize(t)*sign(det),normalize(b)*sign(det),normal)*bump);
}else
#endif
{\n#include <normal_fragment_maps>\n}`;
// MCC entry_points.fx static_prt_ambient_vs (969-980), static_prt_linear_vs (1021-1048) and
// prt_quadratic (1057-1108), with spherical_harmonics.fx sh_inverse_rotate_0123/45678_monochrome
// and ravi_order_2/3_monochromatic. M is local_to_world_transform (columns = rotate_x/y/z), normal
// the deformed world vertex normal; objectSH is the packed lighting_constant set that 298CC4 uploads
// identically to the vertex (0x2E0000) and pixel (0x2A0000) constant buffers.
const prtVertex=`attribute vec4 nativePrtA,nativePrtB,nativePrtC;uniform vec4 objectSH[10];varying vec4 objectPrt;varying float objectPrtType;
void objectPrtTerms(mat3 M,vec3 vertexNormal){
 objectPrtType=nativePrtC.w;objectPrt=vec4(1.,0.,1.,0.);if(objectPrtType<.5)return;
 vec3 shLinear=objectSH[1].xyz+objectSH[2].xyz+objectSH[3].xyz;vec4 sh3120=vec4(shLinear/3.,dot(objectSH[0].xyz,vec3(1./3.)));
 float prtMono,raviMono,c0;
 if(objectPrtType<1.5){c0=nativePrtA.x;raviMono=(.886227*sh3120.w)/3.1415926535;prtMono=c0*sh3120.w;}
 else{
  vec4 coefficients=objectPrtType<2.5?2.*nativePrtA-1.:nativePrtA;c0=coefficients.x;
  vec3 local=transpose(M)*sh3120.xyz;prtMono=dot(vec4(sh3120.w,local.y,-local.z,local.x),coefficients);
  if(objectPrtType<2.5)raviMono=(.886227*sh3120.w-1.023328*dot(vertexNormal,sh3120.xyz))/3.1415926535;
  else{
   vec4 sh457=(objectSH[4]+objectSH[5]+objectSH[6])/3.,sh8866=(objectSH[7]+objectSH[8]+objectSH[9])/3.;vec3 rx=M[0],ry=M[1],rz=M[2];vec4 r4567;
   r4567.x=-dot(rx*ry.yzx+rx.yzx*ry,sh457.xyz)-dot(rx*ry,sh8866.xyz);
   r4567.y=dot(ry*rz.yzx+ry.yzx*rz,sh457.xyz)+dot(ry*rz,sh8866.xyz);
   r4567.z=dot(rz.yzx*rz*-1.73205080756,sh457.xyz)+dot(vec4(rz*rz,1./3.)*(.5*-1.73205080756),sh8866);
   r4567.w=dot(rx*rz.yzx+rx.yzx*rz,sh457.xyz)+dot(rx*rz,sh8866.xyz);
   float r8=-dot(rx*rx.yzx-ry.yzx*ry,sh457.xyz)-dot(.5*(rx*rx-ry*ry),sh8866.xyz);
   prtMono+=dot(r4567,nativePrtB)+r8*nativePrtC.x;
   raviMono=(.886227*sh3120.w-1.023328*dot(vertexNormal,sh3120.xyz)-.858086*dot(vertexNormal*vertexNormal.yzx,sh457.xyz)-.429043*dot(vec4(vertexNormal*vertexNormal,1./3.),sh8866))/3.1415926535;
  }
 }
 prtMono=max(prtMono,.01);raviMono=max(raviMono,.01);
 // .w: get_constant_analytical_light_dir_vs() = -normalize(lighting constants 1+2+3).
 objectPrt=vec4(prtMono/raviMono,prtMono,c0*3.1415926535/.886227,min(dot(vertexNormal,-normalize(shLinear)),prtMono));
}`;
const declarations=`varying vec2 objectUv;varying vec3 objectTangent,objectBinormal;uniform bool objectAuthoredBasis;uniform bool objectGeometryPass;
#ifdef OBJECT_ALPHA_TEST
uniform sampler2D objectAlphaTestMap;uniform vec4 objectAlphaTestTransform;uniform bool objectAlphaClip;
#endif
#ifdef OBJECT_HALOGRAM
// H3EK overlays_fx.hlsl_include: calc_overlay_*_ps, then calc_edge_fade_simple_ps (APPLY_OVERLAYS).
uniform int objectOverlayMode;uniform sampler2D objectOverlayMap,objectOverlayDetailMap,objectOverlayMultiplyMap;uniform vec4 objectOverlayTransform,objectOverlayDetailTransform,objectOverlayMultiplyTransform;
uniform float objectOverlayGamma,objectOverlayDetailGamma,objectOverlayMultiplyGamma,objectOverlayIntensity,objectEdgeFadePower;uniform vec3 objectOverlayTint,objectEdgeCenterTint,objectEdgeEdgeTint;uniform bool objectEdgeFade;
vec3 objectOverlaySample(sampler2D map,vec2 uv,vec4 xform,float gamma){return pow(max(texture(map,uv*xform.xy+xform.zw).rgb,vec3(0.)),vec3(gamma));}
#ifdef OBJECT_WARP
uniform sampler2D objectWarpMap;uniform vec4 objectWarpTransform;uniform vec2 objectWarpAmount;
#endif
uniform vec3 objectIllumHeatColor;
#define objectScopeTap(uv) pow(max(texture(objectIllumMap,uv).rg,vec2(0.)),vec2(objectIllumGamma))
vec3 objectApplyOverlays(vec3 color,vec2 uv,float viewDotNormal){
 if(objectOverlayMode==1)color+=(objectOverlayTint*objectOverlayIntensity)*objectOverlaySample(objectOverlayMap,uv,objectOverlayTransform,objectOverlayGamma);
 else if(objectOverlayMode==2||objectOverlayMode==4){
  if(objectOverlayMode==4)color*=objectOverlaySample(objectOverlayMultiplyMap,uv,objectOverlayMultiplyTransform,objectOverlayMultiplyGamma);
  color+=objectOverlaySample(objectOverlayMap,uv,objectOverlayTransform,objectOverlayGamma)*objectOverlaySample(objectOverlayDetailMap,uv,objectOverlayDetailTransform,objectOverlayDetailGamma)*4.59479*objectOverlayTint*objectOverlayIntensity;
 }else if(objectOverlayMode==3)color*=objectOverlaySample(objectOverlayMap,uv,objectOverlayTransform,objectOverlayGamma)*objectOverlayTint*objectOverlayIntensity;
 if(objectEdgeFade)color*=mix(objectEdgeEdgeTint,objectEdgeCenterTint,pow(abs(viewDotNormal),objectEdgeFadePower));
 return color;
}
#endif

varying vec4 objectPrt;varying float objectPrtType;uniform bool objectPrtEnabled;
uniform float objectSingleRoughness;uniform vec3 objectSingleTint;
#ifdef OBJECT_SPECULAR_TEXTURE
uniform sampler2D objectSpecularMap;uniform vec4 objectSpecularTransform;uniform bool objectSpecularTextureEnabled;
#endif
#ifdef OBJECT_MATERIAL_TEXTURE
uniform sampler2D objectMaterialMap;uniform vec4 objectMaterialTransform;uniform bool objectMaterialTextureEnabled;
#endif
#ifdef OBJECT_PBR_MAPS
uniform sampler2D objectSpecTintMap;uniform vec4 objectSpecTintTransform;uniform bool objectPbrDiffuseFromTexture;
#endif
uniform bool objectBumpEnabled,objectBumpDetail;uniform sampler2D objectBumpMap,objectBumpDetailMap;uniform vec4 objectBumpTransform,objectBumpDetailTransform;uniform float objectBumpCoefficient;
uniform bool objectSourceAlbedo,objectDecal,objectDecalChange,objectEnvironment,objectEnvironmentPerPixel;uniform int objectChangeCount;
uniform int objectAlbedoMode;
#ifdef OBJECT_EXTRA_DETAIL
uniform sampler2D objectDetail2Map;uniform vec4 objectDetail2Transform;uniform float objectDetail2Gamma;
#endif
#ifdef OBJECT_DETAIL_OVERLAY
uniform sampler2D objectDetailOverlayMap;uniform vec4 objectDetailOverlayTransform;uniform float objectDetailOverlayGamma;
#endif
#ifdef OBJECT_THIRD_DETAIL
uniform sampler2D objectDetail3Map;uniform vec4 objectDetail3Transform;uniform float objectDetail3Gamma;
#endif
uniform sampler2D objectBaseMap,objectDetailMap,objectChangeMap,objectIllumMap;uniform samplerCube objectCube,objectCube1;uniform float objectCubeBlend;
varying vec3 objectExtinction,objectInscatter;uniform float objectFogInscatterScale;uniform bool objectEmission,objectSimpleEmission;uniform int objectIllumMode;uniform vec4 objectIllumChannels[3];uniform vec4 objectIllumTransform;uniform vec3 objectIllumColor;uniform float objectIllumGamma,objectIllumIntensity,objectIllumPrimaryBlend,objectIllumAlpha,objectEmissionCompensation;uniform sampler2D objectIllumDetailMap;uniform vec4 objectIllumDetailTransform;uniform float objectIllumDetailGamma,objectMeterValue;uniform vec3 objectMeterColorOn,objectMeterColorOff;
#ifdef OBJECT_PLASMA
uniform sampler2D objectPlasmaNoiseMap;uniform vec4 objectPlasmaNoiseTransform;uniform float objectPlasmaNoiseGamma;uniform vec3 objectPlasmaThinness;
// H3EK self_illumination_fx.hlsl_include calc_self_illumination_plasma_ps.
vec3 objectPlasmaBands(float noiseA,float noiseB,float alpha){
 float difference=1.-abs(noiseA-noiseB);
 vec3 bands=pow(vec3(difference),objectPlasmaThinness);
 return (objectIllumChannels[0].rgb*objectIllumChannels[0].a*(bands.x-bands.y)+objectIllumChannels[1].rgb*objectIllumChannels[1].a*bands.y+objectIllumChannels[2].rgb*objectIllumChannels[2].a*(bands.z-bands.x))*alpha;
}
#endif
uniform vec4 objectBaseTransform,objectDetailTransform,objectChangeTransform;
uniform float objectAlbedoAlpha;uniform float objectBaseGamma,objectDetailGamma,objectChangeGamma,objectEnvRoughness,objectEnvContribution;
uniform vec3 objectColors[4],objectEnvTint;
#ifndef OBJECT_HALOGRAM_SHADER
// H3EK environment_mapping.fx: per_pixel samples the authored cube at implicit
// LOD with no HDR scale; dynamic blends the probe cube at a roughness LOD.
vec3 objectReflection(vec3 r,float rough){vec3 d=vec3(r.x,-r.y,r.z);if(objectEnvironmentPerPixel){vec4 env=texture(objectCube,d);return env.rgb*env.a*objectEnvTint;}float footprint=max(length(dFdx(d)),length(dFdy(d))),lod=max(rough*objectEnvRoughness*4.,sqrt(footprint)*6.-.6);vec4 env=textureLod(objectCube,d,lod),env1=textureLod(objectCube1,d,lod);return ((env.rgb*env.a*256.)*objectCubeBlend+(env1.rgb*env1.a*256.)*(1.-objectCubeBlend))*objectEnvTint;}
#endif
uniform bool objectProbeEnabled,objectAuthoredAlbedo,objectMask,objectOrder3,objectMaterialNone;uniform sampler2D objectArea7;
uniform vec4 objectSH[10],objectPower,objectScale;uniform vec3 objectDirection,objectIntensity,objectAlbedo,objectNormalTint,objectGlancingTint;uniform float objectDiffuse;uniform int objectModel;uniform sampler2D noiseAMap,noiseBMap;
vec3 objectLinear(vec3 n){return vec3(dot(n,objectSH[1].xyz),dot(n,objectSH[2].xyz),dot(n,objectSH[3].xyz));}
vec3 objectQA(vec3 n){vec3 a=n.xyz*n.yzx;return vec3(dot(a,objectSH[4].xyz),dot(a,objectSH[5].xyz),dot(a,objectSH[6].xyz));}
vec3 objectQB(vec3 n){vec4 b=vec4(n*n,1./3.);return vec3(dot(b,objectSH[7]),dot(b,objectSH[8]),dot(b,objectSH[9]));}
vec3 objectQuadratic(vec3 a,vec3 b){return vec3(dot(a,objectSH[4].xyz)+dot(b,objectSH[7].xyz),dot(a,objectSH[5].xyz)+dot(b,objectSH[8].xyz),dot(a,objectSH[6].xyz)+dot(b,objectSH[9].xyz));}
#ifndef OBJECT_HALOGRAM_SHADER
// H3EK cook_torrance_fx.hlsl_include, sh_glossy_ct_3 quadratic bands.
void objectCookQuadratic(vec3 n,vec3 v,float rough,float alignment,inout vec3 area,inout vec3 schlick){
 vec3 projected=v-dot(v,n)*n,x=length(projected)>0.?normalize(projected):vec3(0.),y=cross(n,x);vec2 uv=vec2(max(dot(v,x),0.)+.5/32.,max(rough,.05));
 vec3 q=-sqrt(3.)*(objectQA(n)+.5*objectQB(n))*alignment;
 vec3 q7=objectQuadratic(x.xyz*n.yzx+x.yzx*n.xyz,x*n)*alignment;
 vec3 q8=-objectQuadratic(x.xyz*x.yzx-y.yzx*y.xyz,.5*(x*x-y*y))*alignment;vec4 cd=texture(objectArea7,uv);
 area+=texture(noiseAMap,uv).w*q+cd.x*q7+cd.y*q8;schlick+=(texture(noiseBMap,uv).w*q+cd.z*q7+cd.w*q8)*.01;
}
#endif
// H3EK spherical_harmonics_fx: calculate_*_specular_new_phong_3.
void objectSinglePhong(vec3 r,vec3 c0,float rough,out vec3 area,out vec3 analytic){
 float r2=rough*rough,linear=-.6*(.5128945834-.1407369526*rough-.002660066620*r2),quadratic=-.5*(.7212524717-.5541015389*rough+.07960539966*r2);
 area=c0*.282095+objectLinear(r)*linear;
 if(objectOrder3)area+=(objectQA(r)+objectQB(r))*quadratic;
 area=max(area,vec3(0.));float cosine=max(dot(objectDirection,r),0.);analytic=vec3(0.);
 if(cosine>0.&&r2>0.){float c2=cosine*cosine;analytic=3.1415926*r2*cosine*c2*exp(-(1.-c2)/(c2*r2))*objectIntensity;}
}
// H3EK simple_lights_fx calculate_simple_light / calc_simple_lights_analytical over the per-view
// GPU light list (five vec4 per light, slice/native-dynamic-lights.js). safe_pow(x,0)=1 (DX11).
uniform vec4 objectSimpleLights[40];uniform int objectSimpleLightCount;uniform bool objectNoDynamicLights;varying vec3 objectWorldPosition;
void objectSimpleLightTerms(vec3 p,vec3 n,vec3 r,float power,out vec3 diffuse,out vec3 specular){
 diffuse=vec3(0.);specular=vec3(0.);
 for(int i=0;i<8;i++){if(i>=objectSimpleLightCount)break;
  vec4 a=objectSimpleLights[i*5],b=objectSimpleLights[i*5+1],c=objectSimpleLights[i*5+2],f=objectSimpleLights[i*5+3];
  vec3 l=a.xyz-p;float d2=dot(l,l);if(d2>=objectSimpleLights[i*5+4].x)continue;l*=inversesqrt(d2);
  vec2 fall=max(vec2(.0001),vec2(1./(a.w+d2),dot(l,b.xyz))*f.xy+f.zw);fall.y=pow(fall.y,c.w)+b.w;
  vec3 radiance=c.xyz*(clamp(fall.x,0.,1.)*clamp(fall.y,0.,1.));
  diffuse+=radiance*max(.05,dot(n,l));specular+=radiance*(power==0.?1.:pow(max(0.,dot(l,r)),power));
 }
 specular*=power;
}
`;
const shade=`// Receiver geometry pass (halo3.dll 180278e54 albedo entry, MRT1 surface 20): bumped world
// normal * 0.5 + 0.5; w = 1 marks object coverage (the receiver reads rgb only).
if(objectGeometryPass){
#ifdef gl_FragColor
gl_FragColor=vec4(inverseTransformDirection(normal,viewMatrix)*.5+.5,1.);
#endif
return;}
if(objectProbeEnabled){
vec3 n=inverseTransformDirection(normal,viewMatrix),v=inverseTransformDirection(normalize(vViewPosition),viewMatrix),r=reflect(-v,n),c0=objectSH[0].rgb;
vec3 c1=vec3(objectSH[1].y,objectSH[2].y,objectSH[3].y),c2=-vec3(objectSH[1].z,objectSH[2].z,objectSH[3].z),c3=vec3(objectSH[1].x,objectSH[2].x,objectSH[3].x);
// prt_ravi_diff (x diffuse occlusion, z specular occlusion, w vertex N.L): static_prt_* from the
// vertex shader, else static_sh_ps (entry_points.fx 615) = (1, 0, 1, dot(vertex normal, dominant light)).
vec4 prt=objectPrtEnabled&&objectPrtType>.5?objectPrt:vec4(1.,0.,1.,dot(inverseTransformDirection(objectVertexNormal,viewMatrix),objectDirection));
// ravi_order_3 is signed; clamp only the completed diffuse/specular/emission/fog
// sum at the native render-target conversion (scene-radiance.js), not here.
vec3 lighting=(.886227*c0-1.023328*objectLinear(n)-.858086*objectQA(n)-.429043*objectQB(n))/3.1415926535,spec=vec3(0.);float mask=objectMask?diffuseColor.a:1.,diffuseMultiplier=objectDiffuse;
#ifdef OBJECT_SPECULAR_TEXTURE
if(objectSpecularTextureEnabled)mask=texture(objectSpecularMap,objectUv*objectSpecularTransform.xy+objectSpecularTransform.zw).a;
#endif
// GPU simple lights (H3EK material models): diffuse_radiance = (simple + SH) * diffuse coefficient;
// GET_MATERIAL_SPECULAR_POWER: two_lobe_phong = blended power; cook_torrance(_pbr_maps) and
// single_lobe_phong = roughness==0 ? 0 : 0.27291*roughness^-2.1973 (shader roughness parameter).
vec3 simpleDiffuse=vec3(0.),simpleSpecular=vec3(0.);
if(objectSimpleLightCount>0&&!objectNoDynamicLights&&!objectMaterialNone){float simplePower=1.;
 if(objectModel==1)simplePower=mix(objectPower.x,objectPower.y,pow(clamp(1.-dot(n,v),0.,1.),objectPower.z));
 else if(objectModel==2||objectModel==4)simplePower=cookParameters.w==0.?0.:.27291*pow(cookParameters.w,-2.1973);
 else if(objectModel==3)simplePower=objectSingleRoughness==0.?0.:.27291*pow(objectSingleRoughness,-2.1973);
 objectSimpleLightTerms(objectWorldPosition,n,r,simplePower,simpleDiffuse,simpleSpecular);}
float antiShadow=1.;if(objectScale.w>0.){vec3 green=vec3(c3.g,c1.g,-c2.g),removed=green+.4886025*objectDirection*objectIntensity.g;float dc=c0.g-.2820948*objectIntensity.g,num=dot(removed,removed)+dc*dc,den=dot(green,green)+c0.g*c0.g;float ambient=num>0.?min(num/max(den,1e-30),1.):0.;antiShadow=pow(1.-ambient,objectScale.w*100.);}
#ifndef OBJECT_HALOGRAM_SHADER
if(objectModel==1){float f=pow(clamp(1.-dot(n,v),0.,1.),objectPower.z),power=mix(objectPower.x,objectPower.y,f);vec3 tint=mix(mix(objectNormalTint,objectGlancingTint,f),diffuseColor.rgb,objectPower.w);float lr=dot(objectDirection,r);vec3 analytic=lr>0.?pow(lr,power)*((power+1.)/6.2832)*tint*objectIntensity:vec3(0.);
// two_lobe_phong.fx 365-399: calculate_area_specular_phong_order_2 unless order3_area_specular;
// specular *= prt.z, envmap_area_specular_only = area * prt.z (then max 0.001, entry_points 244).
vec3 area=(vec3(c0.r*.4231425)-.3805236*objectLinear(r))*tint;if(objectOrder3)area+=(-.4018891*objectQA(r)-.2009446*objectQB(r))*tint;spec=mask*objectScale.x*(max(analytic,vec3(0.))*antiShadow*objectScale.y+max(area*objectScale.z,vec3(0.)))*prt.z;spec+=mask*objectScale.x*simpleSpecular*objectScale.y*prt.z;if(objectEnvironment)spec+=objectReflection(r,max(1.01-power*.005,.01))*max(area*prt.z,vec3(.001))*mask*objectScale.x*objectEnvContribution;}
if(objectModel==2){vec4 parameters=cookParameters;
#ifdef OBJECT_MATERIAL_TEXTURE
if(objectMaterialTextureEnabled){parameters=texture(objectMaterialMap,objectUv*objectMaterialTransform.xy+objectMaterialTransform.zw);diffuseMultiplier=1.-parameters.r;}
#endif
vec3 f0=cookTintAlbedo?cookFresnel:mix(cookFresnel,diffuseColor.rgb,parameters.g),tint=cookTintAlbedo?mix(cookTint,diffuseColor.rgb,parameters.g):cookTint;
// cook_torrance.fx 1056-1171: vertex_n_dot_l = prt.w; specular *= prt.z; env area = sh_glossy*prt.z*tint.
vec3 analytic=cookAnalytic(n,v,objectDirection,objectIntensity,f0,parameters.a,prt.w),area,schlick;float alignment=max(dot(objectDirection,r),0.)*.65+.35;cookArea(n,v,c0,c1,c2,c3,parameters.a,alignment,1.,area,schlick);if(objectOrder3)objectCookQuadratic(n,v,parameters.a,alignment,area,schlick);spec=mask*parameters.r*tint*(analytic*antiShadow*objectScale.y+max(area*f0+(1.-f0)*schlick,vec3(0.))*objectScale.z)*prt.z;spec+=mask*parameters.r*tint*simpleSpecular*f0*objectScale.y*prt.z;if(objectEnvironment)spec+=objectReflection(r,parameters.a)*max((area*f0+(1.-f0)*schlick)*prt.z*tint,vec3(.001))*mask*parameters.r*parameters.b;}
#ifdef OBJECT_PBR_MAPS
// H3EK cook_torrance_fx.hlsl_include calc_material_analytic_specular_cook_torrance_pbr_maps_ps
// (386-453): material_texture.xxyy, then .y=albedo_blend, .z=environment_map_specular_contribution;
// calc_material_cook_torrance_pbr_maps_ps (1535-1698): spec_tint=spec_tint_map(texcoord).xyz,
// diffuse=1-.r only when use_material_texture; environment_mapping_fx dynamic via entry_points 244.
if(objectModel==4){vec2 pbrMaterial=texture(objectMaterialMap,objectUv*objectMaterialTransform.xy+objectMaterialTransform.zw).rg;vec4 parameters=vec4(pbrMaterial.x,cookParameters.y,cookParameters.z,pbrMaterial.y);
vec3 tint=texture(objectSpecTintMap,objectUv*objectSpecTintTransform.xy+objectSpecTintTransform.zw).rgb,f0=mix(cookFresnel,diffuseColor.rgb,parameters.g);if(objectPbrDiffuseFromTexture)diffuseMultiplier=1.-parameters.r;
vec3 analytic=cookAnalytic(n,v,objectDirection,objectIntensity,f0,parameters.a,prt.w),area,schlick;float alignment=max(dot(objectDirection,r),0.)*.65+.35;cookArea(n,v,c0,c1,c2,c3,parameters.a,alignment,1.,area,schlick);if(objectOrder3)objectCookQuadratic(n,v,parameters.a,alignment,area,schlick);vec3 glossy=area*f0+(1.-f0)*schlick;spec=mask*parameters.r*tint*(analytic*antiShadow*objectScale.y+max(glossy,vec3(0.))*objectScale.z)*prt.z;spec+=mask*parameters.r*tint*simpleSpecular*f0*objectScale.y*prt.z;if(objectEnvironment)spec+=objectReflection(r,parameters.a)*max(glossy*prt.z*tint,vec3(.001))*mask*parameters.r*parameters.b;}
#endif
// single_lobe_phong.fx 130-136: PRT reaches only envmap_area_specular_only (area * prt.z).
if(objectModel==3){vec3 area,analytic;objectSinglePhong(r,c0,objectSingleRoughness,area,analytic);spec=mask*objectScale.x*objectSingleTint*(area*objectScale.z+analytic*objectScale.y);spec+=mask*objectScale.x*objectSingleTint*simpleSpecular;if(objectEnvironment)spec+=objectReflection(r,objectSingleRoughness)*max(area*prt.z,vec3(.001))*mask*objectScale.x*objectEnvContribution;}
#endif
vec3 emission=totalEmissiveRadiance;
if(objectEmission){vec4 sampleTexel=texture(objectIllumMap,objectUv*objectIllumTransform.xy+objectIllumTransform.zw);vec3 sampleIllum=pow(max(sampleTexel.rgb,vec3(0.)),vec3(objectIllumGamma));float blend=max(sampleIllum.g*10.-9.,0.);vec3 albedoPart=vec3(blend)+(1.-blend)*diffuseColor.rgb;
 // Replace the old emissive-map result; never add a second copy of source emission.
 vec3 illum=objectIllumMode==1?objectIllumColor*sampleIllum:objectIllumMode==2?objectIllumColor*sampleIllum*(sampleTexel.a*objectIllumAlpha):objectIllumMode==3?albedoPart*mix(objectIllumColor,objectColors[0],objectIllumPrimaryBlend)*sampleIllum:objectIllumMode==4?sampleIllum.r*objectIllumChannels[0].a*objectIllumChannels[0].rgb+sampleIllum.g*objectIllumChannels[1].a*objectIllumChannels[1].rgb+sampleIllum.b*objectIllumChannels[2].a*objectIllumChannels[2].rgb:objectIllumMode==5?diffuseColor.rgb*objectIllumColor:objectIllumMode==6?objectColors[0]*sampleIllum:objectIllumMode==7?objectIllumColor*sampleIllum*(pow(max(texture(objectIllumDetailMap,objectUv*objectIllumDetailTransform.xy+objectIllumDetailTransform.zw).rgb,vec3(0.)),vec3(objectIllumDetailGamma))*4.59479):objectIllumMode==8?(sampleIllum.r>=.5?(objectMeterValue>=sampleTexel.a?objectMeterColorOn:objectMeterColorOff):vec3(0.)):vec3(0.);
 #ifdef OBJECT_PLASMA
 if(objectIllumMode==9){float noiseA=pow(max(texture(objectIllumDetailMap,objectUv*objectIllumDetailTransform.xy+objectIllumDetailTransform.zw).r,0.),objectIllumDetailGamma),noiseB=pow(max(texture(objectPlasmaNoiseMap,objectUv*objectPlasmaNoiseTransform.xy+objectPlasmaNoiseTransform.zw).r,0.),objectPlasmaNoiseGamma);illum=objectPlasmaBands(noiseA,noiseB,sampleTexel.a);}
 #endif
 #ifdef OBJECT_HALOGRAM
 // scope_blur (PC): four taps at +-(0.001736/2, 0.003125/2) about the transformed texcoord,
 // average .rg; r * self_illum_color + (1 - r) * g * self_illum_heat_color.
 if(objectIllumMode==10){vec2 t=objectUv*objectIllumTransform.xy+objectIllumTransform.zw,s=vec2(.000868,.0015625);vec2 average=(objectScopeTap(t+s)+objectScopeTap(t+vec2(-s.x,s.y))+objectScopeTap(t-s)+objectScopeTap(t+vec2(s.x,-s.y)))*.25;illum=average.r*objectIllumColor+(1.-average.r)*average.g*objectIllumHeatColor;}
 #endif
 // multilayer_additive: layers_of_4 x 4 taps of self_illum_map stepped back along the tangent-space view direction
 // (entry_points_fx mul(tangent_frame, view_dir)), each darkened by depth_darken; pow(mean, layer_contrast) x self_illum_color.
 if(objectIllumMode==11){vec3 toEye=normalize(vViewPosition);vec2 viewTangent=vec2(dot(toEye,normalize(objectTangent)),dot(toEye,normalize(objectBinormal)));float count=max(objectIllumChannels[0].z,0.)*4.;
  vec2 t=objectUv*objectIllumTransform.xy+objectIllumTransform.zw,offset=viewTangent*objectIllumTransform.xy*vec2(objectIllumChannels[0].w,1.)*objectIllumChannels[0].x/max(count,1.);vec3 accum=vec3(0.);float weight=1.;
  for(int k=0;k<64;k++){if(float(k)>=count)break;accum+=weight*pow(max(texture(objectIllumMap,t).rgb,vec3(0.)),vec3(objectIllumGamma));t-=offset;weight*=objectIllumChannels[1].x;}
  illum=pow(max(accum/max(count,1.),vec3(0.)),vec3(objectIllumChannels[0].y))*objectIllumColor;}
 emission=illum*(objectIllumMode==8?1.:objectIllumIntensity)*objectEmissionCompensation;}
// from_albedo zeroes albedo after the material's specular terms (entry_points.fx 248-264).
// diffuse_radiance *= prt.x in two_lobe_phong/cook_torrance/diffuse_only; single_lobe_phong omits it.
outgoingLight=(objectEmission&&objectIllumMode==5||objectMaterialNone?vec3(0.):diffuseColor.rgb*(lighting*(objectModel==3?1.:prt.x)+simpleDiffuse)*diffuseMultiplier)+spec+emission;
#ifdef OBJECT_HALOGRAM
outgoingLight=objectApplyOverlays(outgoingLight,objectUv,dot(n,v));
#endif
outgoingLight=outgoingLight*objectExtinction+objectInscatter*objectFogInscatterScale;
}else if(objectMaterialNone)outgoingLight=vec3(0.);`;
// The draw replay regression imports the same chunks injected into live objects.
export {declarations, shade, prtVertex};

