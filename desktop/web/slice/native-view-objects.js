// Native 3D view, phase 3 (docs/native-renderer.md): the object draw list of the presented tick for the host
// renderer (NativeRenderer.cs). The GPU object pass (object-bindless-pass.js build) already walks three's opaque
// render list into ordered draw entries with their geometry place, material holders, model matrix, skeleton and
// the packed lighting constants (objectSH); this module records those entries and writes them, with the geometry
// and material records the host has not seen yet, into the host's shared buffer (WebView2 shared buffer, App.cs
// "renderer-enable" posts it; library.js keeps it) as one binary packet per tick. The host reads the packet on
// "renderer-objects" (App.cs) and draws the objects itself. Nothing here touches GL; the module runs in node for
// the offline test (desktop/tests/test-native-view-objects.mjs).
//
// Packet (little-endian, every section and record 16-byte aligned):
//   header  uint32[8]  magic 'NVO1', version 6, sectionCount, totalBytes, drawCount, boneCount, geometryCount, materialCount
//   table   uint32[4] x 16  {type, offset, bytes, count}
//   GEOMETRY records: uint32[8] {id, vertexCount, indexCount, flags, recordBytes, 0, 0, 0}, then per vertex: position
//     f32x3, normal f32x3, uv f32x2, skinIndex u16x4, skinWeight f32x4, nativeTangent f32x3, nativeBinormal f32x3,
//     nativePrtA/B/C f32x4 (zeros when the geometry lacks a stream; flags 1 uv, 2 skin, 4 tangents, 8 prt), then the
//     index u32; each array padded to 16 B.
//   MATERIAL records: MATERIAL_WORDS x 4 floats (ids and flags as integral floats; layout in materialRecord).
//   DRAW records: DRAW_WORDS x 4 words: int32 head {geometry, material, firstIndex, indexCount, boneBase, boneCount,
//     flags, camera}, model 16, normal matrix 3 x float4 (columns), bind 16, bind inverse 16, objectSH 40, dominant light
//     direction xyz + 0, dominant intensity xyz + 0, ids 4 (lighting root, owner actor, placement id, fixed), native
//     transparent sort point xyz + key bias (render-model-sorting.js; NaN = no native point: the host keeps its stand-in),
//     world cull sphere xyz + radius (cullSphere; radius 0 = never culled: the host culls world-camera rows per view, v7).
//   RETAINED (v8, Stage 3c): DRAW records the host keeps until the next retained section and draws before each packet's own
//     draws: static scenery the page no longer builds every tick (retainFilter). Sent only when the set or a root id changes.
//   BONES: float4x4 per bone (three's skeleton.boneMatrices, column-major), concatenated per skeleton at boneBase.
//   CAMERAS: 32 floats per camera {view (matrixWorldInverse) 16, projection 16}; a draw's head word 7 names its camera
//     (0 the world camera, then the first-person foreground cameras: squished / unsquished projection, same view).
//
// A picture (step 3, 11-21) is the presented draw's whole submission sequence: preview.js arms the capture before
// localWorld.draw and closes it after; the world opaque build (phase '') opens the picture and every later build of
// the sequence appends in submission order (world transparents 'transparent' / 'transparent-wt', the first-person
// foreground 'fp' and 'transparent-fp'), which is the order the host draws them in (no depth clear between them,
// as native: first-person-foreground-pass.js). A second world opaque build while open (the camouflage pass's
// second submission) closes the picture. Tile ('tile-…') and normals-pass builds are never recorded.
export const NVO_MAGIC=0x314F564E,NVO_VERSION=8;
export const SECTION={geometry:1,material:2,draws:3,bones:4,cameras:5,rigs:6,poses:7,posesTrs:8,roots:9,materialLighting:10,blobs:11,strings:12,particles:13,simpleLights:14,shadows:15,effects:16,retained:17,programs:18};
// Section 18 (effects move step 1, 12-11): host-stepped particle layers (particle-rows.js hostParticlePrograms, NlParticlePrograms.cs).
// Layer ids are shared by every capture of the page (the host keeps one table); a definition goes once, again after a reset or when the
// host reports the id missing (objects reply programsMissing). Every number of a definition travels as its float64 bits (hex), so the
// host never re-parses a decimal.
const programLayerIds=new WeakMap(),programsSent=new Set(),PROGRAM_EMITTER_BYTES=176;let nextProgramLayer=1;
const programBits=new Float64Array(1),programWords=new Uint32Array(programBits.buffer);
const programHex=v=>{programBits[0]=v;return programWords[1].toString(16).padStart(8,'0')+programWords[0].toString(16).padStart(8,'0');};
function programLayerId(layer){let id=programLayerIds.get(layer);if(!id){id=nextProgramLayer++;programLayerIds.set(layer,id);}return id;}
// Effect layers are keyed by their definition text: an effect's layer objects can be rebuilt per event (surface responses), and the
// host keeps one record per distinct layer.
const programJsonIds=new Map();function programJsonId(json){let id=programJsonIds.get(json);if(!id){id=nextProgramLayer++;programJsonIds.set(json,id);}return id;}
function programLayerJson(e){
 const tag=p=>p?{data:p.data,input:p.input??0,range:p.range??0,modifier:p.modifier??0,modifierInput:p.modifierInput??0}:null;
 const params={};for(const p of e.movement?.controllers?.find(c=>c.type===0)?.parameters||[])params[p.id]=tag(p.property);
 const o={gpu:{properties:e.gpu.properties,functions:e.gpu.functions,colors:e.gpu.colors},props:Object.fromEntries(Object.entries(e.properties||{}).map(([k,v])=>[k,tag(v)])),params,
  shape:e.shape??0,appearanceFlags:e.appearanceFlags??0,animationFlags:e.animationFlags??0,directionStart:e.directionStart,directionEnd:e.directionEnd,translationStart:e.translationStart,translationEnd:e.translationEnd,
  frames:e.frames||[],bounds:e.spriteBounds?.[0]||[-1,-1,2,2],uvScroll:[e.uvScroll?.[0]||0,e.uvScroll?.[1]||0],delay:e.delay,duration:e.duration,timed:!!e.timed,looping:e.loopingSystemAge===true,
  emissionEnd:Number.isFinite(e.emissionEnd)?e.emissionEnd:null,model:!!e.model,frameBlend:!!e.shaderOptions?.[8],world:e.coordinateSystem===0,nearRange:e.nearRange>0?e.nearRange:0,nearCutoff:e.nearCutoff||0,
  style:e.model?0:e.style??0,scaleA:e.effectInputs?.scaleA,scaleB:e.effectInputs?.scaleB};
 return JSON.stringify(o,(k,v)=>typeof v==='number'?programHex(v):v);
}
export function forgetParticlePrograms(ids){for(const id of ids||[])programsSent.delete(id);}
// Step 2: effect particle birth records (grenade-effects.js hostBirth) the host holds, by uid -> last packet that named them.
const birthsSent=new Map();let programPacket=0;const BIRTH_WORDS=66,EFFECT_SYSTEM_BYTES=592;
export function forgetEffectBirths(uids){for(const uid of uids||[])birthsSent.delete(uid);}
// Host-owned object lighting (docs/native-renderer.md; version 4, 12 section slots). STRINGS (12): {u32 id, u32 bytes, utf8 padded to 4}
// per string. BLOBS (11): {u32 id, u32 kind (1 periodic table, 2 transition table, 3 function curve), u32 bytes, 0, bytes padded to 16}.
// MATLIGHT (10), once per bound material: 8 words {materialId, flags (MATLIGHT_FLAG), f32 staticIllumIntensity, emissionCurveBlob,
// f32 r, g, b, animCount}, then per animation 12 words {nameStr, word, count, component, flipY, fnCount, 0, 0, f32 source[4]} and per
// function 8 words {type, f32 period, inputStr, rangeStr, dataBlob, 0, 0, 0}; the record padded to 16 bytes. ROOTS (9): a 96-byte header
// {u32 count, u32 flags (1 ortho, 2 eldo-like, 4 seek epoch known), i32 seekEpoch, i32 zoneSetIndex, i32 height, f32 exposure, 0, 0,
// f64 clock, eye[3], tanFactor (2 tan(fov/2)), projection[5], 0}, then per root ROOT_BYTES + 16 x imports: 8 words {id, rank,
// subjectStr, tagStr, kind (1 player), flags (ROOT_FLAG), functionTagId, importCount}, f64 position[3] up[3] basis[9] scale motion[3]
// vitality, f32 changeColors[16] (r, g, b, present per slot), identity 8 words {uniqueId, objectType, source, originBsp, modelFlags
// (ROOT_UNREAD unread), lightAirprobe, tagStr, 0}, imports {nameStr, 0, f64 value}. A draw's pad word 116 names its root id (-1 none).
const ROOT_HEADER_BYTES=96,ROOT_BYTES=32+160+64+32,ROOT_FLAG={vehicle:1,motion:2,vitality:4,changeColors:8,identity:16},ROOT_UNREAD=-2147483648;
const MATLIGHT_FLAG={changeColors:1,emission:2,dynamicEnvironment:4,perPixelEnvironment:8},BLOB_KIND={periodic:1,transition:2,curve:3};
const SECTION_SLOTS=20;
// Particle rows (11-23, native-only mode): one record per live particle-rows system (slice/particle-rows.js ParticleRowSystem) of the
// presented tick: a header of PARTICLE_HEADER_FLOATS {count, baseTex, alphaTex, paletteTex, blend, albedo, flags, lightingMode,
// depthFadeRange, colorAdd rgb, baseTransform 4, alphaTransform 4, origin xyz + biasUnits, renderOrder, near, far, 0, lighting SH 40
// at 28} then count rows of PARTICLE_ROW_FLOATS: the 33 row fields (particle-row-layout.js rowFields; the view position fields
// 0-2 are unused, the host computes them per view) and the row's world point xyz at 33. The host draws them as instanced
// quads with the browser's sprite vertex math and particle fragment (native-particle-material.js), after the view's objects,
// systems sorted by renderOrder then far to near as three's transparent sort with the native per-system key.
// Dynamic simple lights (11-23): the presented view's GPU light list (slice/native-dynamic-lights.js packSimpleLights: up to 8 lights x five
// float4) as one record {u32 count, 0, 0, 0} + 160 floats; the host applies the H3EK simple-light terms in its map and object shaders.
export const SIMPLE_LIGHTS_FLOATS=164,SIMPLE_LIGHT_CANDIDATES=32;
// Projected shadow inputs (11-24, host-owned shadows): a 64-word header {count, flags (1 special, 2 fpDraw, 4 fpExcluded, 8 fadeModifier),
// budget, sizeScale, fadeModifier, viewScale, fpRootIndex, fpAlpha, forward xyz, 0..., atmosphere[28] at 16} then per root 12 head words
// {rootIndex, flags (1 eligible, 2 hasLod, 4 lodExport), objectType, camo, scale, lod[4], sphereCount, 0, 0} and sphereCount x 8 words
// {center xyz, radius, firstChild, nextSibling, 0, 0} (the 29dd68 hierarchy, node 0 the root sphere).
export const SHADOW_HEADER_WORDS=64,SHADOW_ROOT_WORDS=12,SHADOW_SPHERE_WORDS=8;
// Effect meshes (11-24, native-effect-meshes.js: contrails, beams, decals) as section 16: per mesh a 32-float header {id, vertexCount,
// hasData, kind, base / palette / alpha texture ids, albedo, flags (EFFECT_FLAG), fadeMode, contract, side, src, dst, srcAlpha, dstAlpha
// (D3D11 blend enums), paletteV, blackPoint, intensity, modulation, tint rgb, renderOrder, distanceFade xy, 0...} then, when hasData,
// vertexCount x 20 floats (EFFECT_VERTEX_FLOATS). The host keeps a mesh's vertices while the mesh is listed (a listed id without data
// reuses them; an id no longer listed is freed) and reports ids it lacks (objects reply effectsMissing: resent).
// The vertex record (EFFECT_VERTEX_FLOATS = 20): position 0-2, colour 3-6, uv 7-8, palette v 9, black point 10, fade 11, decal
// centre 12-14, decal light 15-17, 0 0. Absent attributes take three's defaults (colour 1, fade 1, light 1).
export const EFFECT_VERTEX_FLOATS=20;
function fillEffectVertices(geometry,count,out,at){
 const a=geometry.attributes,p=a.position?.array,c=a.color?.array,uv=a.uv?.array,pal=a.beamPalette?.array,bp=a.beamBlackPoint?.array,fade=a.decalFade?.array,center=a.decalCenter?.array,light=a.decalLight?.array,rk=a.ribbonK?.array;
 for(let i=0;i<count;i++){const o=at+i*EFFECT_VERTEX_FLOATS;
  out[o]=p[i*3];out[o+1]=p[i*3+1];out[o+2]=p[i*3+2];
  if(c){out[o+3]=c[i*4];out[o+4]=c[i*4+1];out[o+5]=c[i*4+2];out[o+6]=c[i*4+3];}else{out[o+3]=out[o+4]=out[o+5]=out[o+6]=1;}
  if(uv){out[o+7]=uv[i*2];out[o+8]=uv[i*2+1];}else out[o+7]=out[o+8]=0;
  out[o+9]=pal?pal[i]:0;out[o+10]=bp?bp[i]:0;out[o+11]=fade?fade[i]:1;
  if(center){out[o+12]=center[i*3];out[o+13]=center[i*3+1];out[o+14]=center[i*3+2];}else out[o+12]=out[o+13]=out[o+14]=0;
  if(light){out[o+15]=light[i*3];out[o+16]=light[i*3+1];out[o+17]=light[i*3+2];}else out[o+15]=out[o+16]=out[o+17]=1;
  if(rk){out[o+18]=rk[i*2];out[o+19]=rk[i*2+1];}else{out[o+18]=0;out[o+19]=0;}}
}
// Bytes after an effect header when its data goes: the vertices (browser-built, or kept for the check) and a contrail record.
function effectDataBytes(e){return (e.vertices||e.geometry?e.count*EFFECT_VERTEX_FLOATS*4:0)+(e.program?e.program.length*8:0);}
function geometryRevision(geometry){let r=0;for(const name in geometry.attributes)r+=geometry.attributes[name].version|0;return r*65536+(geometry.drawRange.count|0);}
export const EFFECT_HEADER_FLOATS=32,EFFECT_FLAG={blackPoint:1,tinting:2,lit:4,premultiplied:8,flipBase:16,flipPalette:32,flipAlpha:64,wrapBase:128,wrapAlpha:256,polygonOffset:512,twoPass:1024,viewRibbon:2048,viewVolume:4096};
export const PARTICLE_HEADER_FLOATS=80,PARTICLE_ROW_FLOATS=36,PARTICLE_FLAG={softDepth:1,blackPoint:2,lighting:4,premultiplied:8,motionBlurAlpha:16,flipBase:32,flipAlpha:64,flipPalette:128,oriented:256,model:512,edgeFade:1024,singleSided:2048,distortion:4096,curved:8192,wrapBase:16384,wrapAlpha:32768,wrapPalette:65536,lasting:131072};
// Rig record (section 6, once per skeleton): 4 words (rigId, boneCount, bytes, 0) then per bone 20 words (parent index, or -1 for a
// root bone: no parent among the bones, or matrixAutoUpdate false, whose world matrix the pose code writes directly;
// 0, 0, 0, inverse bind 16). Pose record (section 7, every packet): 4 words (rigId, boneBase, boneCount, 0), a root matrix
// (16, identity: root bones carry their world matrix), then each bone's local matrix (16). Phase 5 step 1.
export const RIG_HEADER_WORDS=4,RIG_BONE_WORDS=20,POSE_HEADER_WORDS=4;
// TRS pose record (section 8, Phase 5 step 2): 4 words (rigId, boneBase, boneCount, 0), the rig root's parent world matrix (16),
// then (boneCount + 1) x 10 floats: the rig root's TRS and each bone's local TRS (position xyz, quaternion xyzw, scale xyz: the
// sim worker's array, actor-pose-host.js TRANSFORM_STRIDE). Composed as three's Matrix4.compose on the host.
export const TRS_STRIDE=10;
const PICTURE_PHASES=new Set(['','wt','fp','transparent','transparent-wt','transparent-fp']);
// One world camera + a squished/unsquished pair per multi-view tile (per-tick tile arms: up to eleven tiles).
// 12-08: 16 tile players need 33 slots; with 24 the twelfth tile and later lost their cameras (slot 0 = the world camera) and
// drew no arms. The host has no limit (section 5 grows).
export const MAX_CAMERAS=40;
import {billboardStyle} from './particle-row-layout.js';
import {particleCurvature,particleWrap} from './particle-rows.js';
import {resolveSortPart,sortPointWorld} from './render-model-sorting.js';
export const MATERIAL_WORDS=52,DRAW_WORDS=32,HEADER_BYTES=32+20*16;
// probe: set by the host for a draw whose root has a probe (host-owned lighting); the material probe bit is off in that mode.
// hiddenMain: the draw's object sits under a root the main view hides (the owner's own body in first person): the host draws it in
// the tiles only. firstPersonOnly: the first-person rigs (arms, weapons, FP body): the main view only. Word 117 = actor track id.
// camouflaged (256): the rig carries a visible active-camouflage shell (native-camo.js); the host draws the row, then its shell
// (the scene behind it, distorted and faded by the shell's factors: x alpha in draw word 111, y in word 115; z rides y).
// heat (1024): the row belongs to a living player (heatActors): the host's weapon-viewfinder (ZCamera) image marks its pixels as the
// scope's heat mask (weapon-viewfinder.js heatRoots: the browser draws those meshes with heat 1).
// The render_model part of a blended draw: its material's nativeMaterial and the source region/permutation of its first
// vertex (geometry.userData.nativeSourceMeshes vertex ranges).
function sortPartOf(material,geometry,d,place){
 const native=material?.userData?.nativeMaterial;if(!native)return null;
 const src=geometry?.userData?.nativeSourceMeshes,idx=geometry?.index?.array,first=(d.firstIndex-place.firstIndex)/4;
 const v0=idx&&Number.isInteger(first)&&first>=0&&first<idx.length?idx[first]:-1;
 const hit=Array.isArray(src)&&v0>=0?src.find(x=>v0>=x.offset&&v0<x.offset+x.count):null;
 return resolveSortPart(native,hit);
}
export const DRAW_FLAG={skinned:1,frontFaceCW:2,backSide:4,doubleSide:8,transparent:16,probe:32,hiddenMain:64,firstPersonOnly:128,camouflaged:256,shield:512,heat:1024};
// unlit: three's MeshBasicMaterial (no lighting on the fallback path). emissive / alreadyExposed / multiplicative: the
// material's scene radiance contract (scene-radiance.js: 'emissive' output x the alternate exposure, 'already-exposed'
// not exposed, 'multiplicative' a blend factor written to both targets as is). polygonOffset: three's polygonOffset.
export const MATERIAL_FLAG={sourceAlbedo:1,decal:2,decalChange:4,fallbackMap:16,alphaClip:32,probe:64,unlit:128,emissive:256,alreadyExposed:512,multiplicative:1024,polygonOffset:4096};
// Second flag word (record float 163): the shading terms of native-object-lighting.js the host applies.
export const MATERIAL_FLAG2={bump:1,bumpDetail:2,authoredBasis:4,specularTexture:8,materialTexture:16,pbrDiffuseFromTexture:32,environment:64,environmentPerPixel:128,emission:256,simpleEmission:512,materialNone:1024,cookTintAlbedo:2048,order3:4096,mask:8192,prt:16384,noDynamicLights:32768,terrain:65536,hillWall:131072};
const pad16=n=>(n+15)&~15,pad4=n=>(n+3)&~3,utf8Length=s=>new TextEncoder().encode(s).length;
// Geometry record flags (header word 3): 1 uv, 2 skin, 4 tangents, 8 PRT, 16 update. An update record (a geometry the host already
// holds, its streams rewritten on the page) carries only the position, normal and three PRT streams.
export const GEOMETRY_FLAG={uv:1,skin:2,tangents:4,prt:8,update:16};
export function geometryUpdateBytes(vertexCount){return 32+pad16(vertexCount*12)*2+pad16(vertexCount*16)*3;}
// An attribute's own values as one tight array of `components` per vertex. A plain attribute's array is returned as it is; an
// interleaved one (three InterleavedBufferAttribute: data.array holds every attribute at data.stride, this one at .offset) is gathered.
export function attributeStream(attribute,components){
 if(!attribute)return null;
 if(!attribute.isInterleavedBufferAttribute)return attribute.array;
 const source=attribute.data.array,stride=attribute.data.stride,size=Math.min(components,attribute.itemSize),count=attribute.count,out=new source.constructor(count*components);
 for(let i=0,s=attribute.offset;i<count;i++,s+=stride)for(let k=0;k<size;k++)out[i*components+k]=source[s+k];
 return out;
}
// The version of the streams a page-side pose rewrites (three bumps an attribute's version on needsUpdate).
function geometryStreamVersion(geometry){const a=geometry.attributes;return (a.position?.version|0)+(a.normal?.version|0)*4096+(a.nativePrtA?.version|0)*16777216;}
export function geometryRecordBytes(vertexCount,indexCount){return 32+pad16(vertexCount*12)*2+pad16(vertexCount*8)*2+pad16(vertexCount*16)+pad16(vertexCount*12)*2+pad16(vertexCount*16)*3+pad16(indexCount*4);}
// The draw entries of the presented tick's world build (phase '' of the pass): kept as references until write().
// Stage 3c: pictures an object must hold still before its rows are retained; retained materials re-checked per picture by default.
const RETAIN_TICKS=8,RETAIN_VERIFY_PER_PICTURE=64,MATERIAL_QUIET_AFTER=16,MATERIAL_QUIET_PERIOD=4;
function newRetainState(){return {on:false,filtered:false,objects:new Map(),pending:new Map(),watch:new Map(),tickRows:new Map(),rows:new Float32Array(0),ints:null,count:0,materialList:[],cursor:0,revision:0,sentRevision:-1,lastFilter:null,stats:{promoted:0,demoted:0,filtered:0,verified:0,changed:0,resent:0}};}
// A row's object and material can be retained: a plain mesh with fixed streams and a material three draws as authored.
function retainableObject(object,geometry,listMaterial,material,place){
 if(object.isMesh!==true||object.isInstancedMesh||object.isBatchedMesh||object.isSkinnedMesh||object.geometry!==geometry)return false;
 if(listMaterial.isShaderMaterial||material.isShaderMaterial||material.visible===false||place?.dynamic===true||geometry.userData?.nativeViewDynamic===true)return false;
 const a=geometry.attributes;return (a.position?.version|0)===0&&(a.normal?.version|0)===0;
}
export class NativeViewObjects{
 // textureSource(texture) -> {file, srgb} | null: the file the host loads for a three texture (preview.js resolves
 // object-lighting resources by file and loader images by URL). cubeIndex(texture) -> the scene reflection cube index
 // the host already holds for a three cube texture, or -1.
 constructor({textureSource=()=>null,cubeIndex=()=>-1}={}){
  this.textureSource=textureSource;this.cubeIndex=cubeIndex;
  this.geometryIds=new WeakMap();this.materialIds=new WeakMap();this.textureIds=new WeakMap();this.textureRecords=[];
  this.nextGeometry=1;this.nextMaterial=1;this.nextTexture=1;
  this.pendingGeometries=[];this.pendingMaterials=[];this.pendingTextures=[];
  // geometry -> the stream version last queued; ids whose full record has been written (an update record needs one on the host).
  this.geometryVersions=new WeakMap();this.geometriesWritten=new Set();
  // Keyed by material id (a material has one id per space: materialSpace, rig pictures).
  this.materialLastRecords=new Map();this.materialTickStamps=new Float64Array(0);this.materialQuiet=new Uint8Array(0);this.materialVersions=new Float64Array(0);this.materialUniformRefs=[];this.materialExact=false;
  // materialId runs once per material per tick (materialTicks / materialTick) into a scratch record; a changed record is copied when
  // queued (11-22: a record per draw per delta tick, each a new Float32Array, cost 0.44 ms a tick plus its garbage).
  // Multi-view (11-22): actorRoots Map(root object -> track id), firstPersonRoots Set(root), viewHiddenRoots Set(root); set by preview.js per draw.
  this.actorRoots=null;this.firstPersonRoots=null;this.viewHiddenRoots=null;this.heatActors=null;
  // Rig pictures (11-23, host-posed tile arms): placementRoots Map(root object -> rig id) tags each draw under such a root with the
  // rig whose root world places it (word 118; -1 none); materialSpace names a material id space (one per track: a shared rig's
  // materials carry per-player tints and ammo digits); skipPoseRecords leaves the pose records out of a picture packet.
  this.placementRoots=null;this.materialSpace=null;this.materialSpaces=new Map();this.skipPoseRecords=false;
  // writePose(): the explicit lighting roots and TRS records of a pose packet (no draws of its own).
  this.rootEntries=null;this.extraTrsRecords=null;
  this.materialTicks=new Map();this.materialTick=0;this.materialScratch=new Float32Array(MATERIAL_WORDS*4);this.textureIdOf=t=>this.textureId(t);this.cubeIndexOf=t=>this.cubeIndex(t);
  this.draws=new Float32Array(DRAW_WORDS*4*64);this.drawInts=new Int32Array(this.draws.buffer);this.drawCount=0;
  this.bones=new Float32Array(16*64);this.boneCount=0;
  this.cameras=[];this.cameraIndices=new Map();this.open=false;this.sources=[];this.boneBases=new Map();this.cameraObjects=[];this.lastDelta=null;
  // Phase 5 step 1: rig ids per skeleton, the rigs the host holds, the rigs to send with the next packet ({skeleton, id}).
  // Chain rigs (rig pictures): a second id per skeleton whose parent chain is given explicitly (rigParents), for a skeleton of
  // flat proxy bones (the first-person body) posed on the host from the unit rig's TRS chain.
  this.rigIds=new Map();this.rigsSent=new Set();this.pendingRigs=[];this.chainRigIds=new Map();this.rigParents=new Map();
  // Step 2: bone -> {transforms, rootParent} for rigs the sim worker posed this draw (preview.js nativeViewWorkerPoses).
  this.workerPoseOf=null;
  // Step 3: when the host poses worker rigs itself (posesAuthoritative), a delta tick leaves their bones to the TRS records.
  this.hostOwnedPoses=false;
  // Host-owned object lighting: hostLighting (requested: roots and lighting records are written), lighting (the
  // NativeObjectLighting instance: bindings, entries, queries), viewInputs() (preview.js: the view the JS update read).
  this.hostLighting=false;this.lighting=null;this.viewInputs=null;
  this.rootIds=new Map();this.rootList=[];this.rootOfObject=new Map();this.materialsById=new Map();
  this.stringIds=new Map();this.stringList=[];this.stringsPending=[];this.blobIds=new Map();this.blobList=[];this.blobsPending=[];
  this.materialLightingSent=new Set();this.materialLightingPending=[];
  // Particle rows of the presented tick (setParticleSystems), written with the next packet and cleared.
  this.particleSystems=null;
  // The presented view's simple light list ({count, data}), written with every packet while set (count 0 clears the host's).
  this.simpleLights=null;
  // The presented tick's shadow inputs (setShadowInputs), written once and cleared.
  this.shadowInputs=null;
  // The presented tick's effect meshes (setEffectMeshes) and what the host holds: key (geometry or owner key) -> {id, revision}.
  this.effectMeshes=null;this.effectSent=new Map();this.nextEffect=1;
  // Stage 3c (12-11) retained rows: static scenery (unskinned, no actor, opaque, world camera, unchanged RETAIN_TICKS ticks) leaves the
  // page's per-tick build; the host keeps its rows (section 17) and draws them first. retainAllowed: set by preview.js for the presented
  // instance only; HaloPrototype.nativeRetain=false turns it off live (every retained object goes back to the per-tick path).
  this.retainAllowed=false;this.retain=newRetainState();
  this.reset=true;
  // One record per presentation: the first world opaque build after arming (preview.js arms right before the presented
  // world draw), so readiness renders before it and the active-camouflage pass's second submission (native-camo.js
  // drawScene) after it are not the picture.
  this.armed=true;
  this.stats={records:0,builds:0,drawsRecorded:0,skipped:{},geometriesQueued:0,materialsQueued:0,texturesQueued:0,packets:0,bytesWritten:0,deferred:0};
 }
 skip(why){this.stats.skipped[why]=(this.stats.skipped[why]||0)+1;}
 // Called from ObjectBindlessPass.build for every build with its entries (sorted for opaque builds, three's list order for
 // transparent ones), the skeleton -> bone base map of the build, its phase and the camera it was built for.
 // rest: the build's ineligible items (three draws them: {object, geometry, material, group}); uniformsOf(material) gives
 // their program uniforms when compiled, listIndexOf(item) their place in three's list (transparent order).
 record(ordered,boneBase,boneCount,{phase='',transparent=false,camera=null,rest=null,uniformsOf=null,listIndexOf=null,updated=null}={}){
  if(!PICTURE_PHASES.has(phase))return;
  if(phase===''&&!transparent){
   if(!this.armed){this.stats.unarmedBuilds=(this.stats.unarmedBuilds||0)+1;this.open=false;return;}
   this.armed=false;this.open=true;this.stats.records++;this.materialTick++;this.drawCount=0;this.boneCount=0;this.cameras.length=0;this.cameraIndices.clear();this.sources.length=0;this.boneBases.clear();this.cameraObjects.length=0;if(this.debug)this.lastNames=[];
   this.rootIds.clear();this.rootList.length=0;this.rootOfObject.clear();
   const tO=globalThis.window?.HaloPrototype?.drawPhaseTimings===true?performance.now():0;this.retainOpenPicture();if(tO){const K='rec:open';const P=globalThis.__h3OverlayParts??(globalThis.__h3OverlayParts={}),e=P[K]??(P[K]=[0,0,0]);e[0]++;e[1]+=performance.now()-tO;}
  }else if(!this.open){this.stats.closedBuilds=(this.stats.closedBuilds||0)+1;return;}
  this.stats.builds++;this.materialExact=phase.includes('fp');
  const cameraIndex=this.cameraIndex(camera),boneOffset=this.boneCount;
  // Growth counts the leftover items too (rest entries become draws of their own): the first build with many of them overflowed the array.
  const incoming=ordered.length+(rest?.length??0);
  if(this.draws.length<(this.drawCount+incoming)*DRAW_WORDS*4){const grown=new Float32Array(Math.max(this.drawCount+incoming,64)*DRAW_WORDS*4*2);grown.set(this.draws.subarray(0,this.drawCount*DRAW_WORDS*4));this.draws=grown;this.drawInts=new Int32Array(this.draws.buffer);}
  if(this.bones.length<(boneOffset+boneCount)*16){const grown=new Float32Array(Math.max(boneOffset+boneCount,64)*16*2);grown.set(this.bones.subarray(0,boneOffset*16));this.bones=grown;}
  const F=this.draws,I=this.drawInts;let n=this.drawCount;const camoParents=new Map();const churnFrom=n;
  const TP=phase===''&&!transparent&&globalThis.window?.HaloPrototype?.drawPhaseTimings===true,TA=TP?new Float64Array(10):null;let tq=0;const TM=k=>{if(!TP)return;const now=performance.now();TA[k]+=now-tq;tq=now;};
  // Leftover items become entries of their own (restEntry); a transparent build keeps three's list order across both.
  const tE=globalThis.window?.HaloPrototype?.drawPhaseTimings===true&&phase===''&&!transparent?performance.now():0;let entries=ordered;
  if(rest&&rest.length){entries=[...ordered];for(const item of rest){const e=restEntry(item,uniformsOf,listIndexOf);if(e)entries.push(e);else this.skip('rest: unsupported');}
   if(transparent)entries.sort((a,b)=>(a.listIndex??0)-(b.listIndex??0));}
  // Skeletons the build did not table (rest items) get bone bases after the build's bones.
  if(tE){const K='rec:rest';const P=globalThis.__h3OverlayParts??(globalThis.__h3OverlayParts={}),e=P[K]??(P[K]=[0,0,0]);e[0]++;e[1]+=performance.now()-tE;}let extraBase=boneOffset+boneCount;const extraBones=new Map();
  const baseOf=skeleton=>{const b=boneBase.get(skeleton);if(b!==undefined)return boneOffset+b;let e=extraBones.get(skeleton);if(e===undefined){e=extraBase;extraBase+=skeleton.bones.length;extraBones.set(skeleton,e);}return e;};
  for(const d of entries){if(TP)tq=performance.now();
   const geometry=d.item.geometry,place=d.place;
   if(!geometry||!place||place.why){this.skip('no place');continue;}
   // A declared fixed-count dynamic geometry (userData.nativeViewDynamic: the flag cloth) goes as stream updates (geometryId), as
   // restEntry allows; without this test the flag vanished once the bindless pass accepted its mesh (12-08).
   if(place.dynamic===true&&geometry.userData?.nativeViewDynamic!==true){this.skip('dynamic geometry');continue;}
   if(!geometry.attributes?.position||!geometry.index){this.skip('no position/index');continue;}
   let material=d.material;if(!material){this.skip('no material');continue;}
   // A weapon viewfinder shader (weapon-viewfinder.js: the sniper scope's back, lit by the browser's scope capture) stands in
   // for an authored material the host can shade; the capture records that one (11-23 audit: an unlit white quad otherwise).
   if(material.isShaderMaterial&&material.userData?.nativeViewSource)material=material.userData.nativeViewSource;
   // Depth-only and overlay draws (three's colorWrite false, depthTest false: occluders, markers) are not pictures; the
   // native pass draws opaque colour only (11-21: a depth-only floor object showed up natively, not in the browser).
   if(material.colorWrite===false){this.skip('no colour write');continue;}
   if(material.depthTest===false){this.skip('no depth test');continue;}
   if(material.depthFunc===0){this.skip('never depth');continue;}
   // Active camouflage (native-camo.js): a visible shell (ShaderMaterial with sceneLdr + factors) beside the rig's meshes
   // means the browser presents the rig as a distortion of the scene behind it; the native view has no camouflage yet, so
   // the rig is left out rather than drawn solid.
   // Active camouflage (native-camo.js): the row is drawn and the host draws the shell over it (DRAW_FLAG.camouflaged + the
   // shell's factors in words 111 / 115), as the browser draws the rig after its scene snapshot and the shell on top.
   const camo=d.skeleton?camouflaged(d.item.object,camoParents):false;if(camo)this.stats.camouflagedDraws=(this.stats.camouflagedDraws||0)+1;
   // Transparent draws the host cannot shade: custom ShaderMaterials (camouflage shells, shields, halograms) and
   // vertex-coloured effect meshes (no colour stream in the packet).
   const blended=transparent||material.transparent===true;
   // Energy shield shells (native-shields.js, 11-24): their own rows (the body geometry and skeleton) with the shield record
   // (shieldRecord) for the host's shield pass.
   const shield=material.isShaderMaterial===true&&material.userData?.nativeShield===true&&!!material.uniforms;
   if(blended&&material.isShaderMaterial&&!shield){this.skip('shader material');continue;}
   // Blended meshes the host cannot shade as the browser does: a material with a program of its own (an own customProgramCacheKey:
   // the equipment mesh particles' Basic material patched with the native particle fade) or a map with no file behind it (a
   // particle texture built in memory): the host would sample white and draw the model solid (runs 85-88: the Regenerator's
   // shard particles as a green crystal at 3x). Particles reach the host as rows of their own, not as meshes.
   // Two hooks put an own key on materials that are NOT particles: the scene radiance registration of every material the world
   // pass draws (scene-radiance.js: the key under it is read from the binding) and the object lighting's bind (its entries name
   // the material). The rifle's additive ammo digit quads (Basic, nativeDisplay, radiance-registered) went missing in the app
   // (11-23, run 11: no transparent row in the packet at all) while the own-key rule took every registered blended material.
   if(blended&&!shield&&(ownProgram(material,this.lighting)||material.userData?.nativeUniforms||(material.map&&!this.textureSource(material.map)?.file))){this.skip('particle model');continue;}
   if(blended&&material.vertexColors===true){this.skip('vertex colours');continue;}
   if(this.debug)this.lastNames.push('ph:'+(phase||'world')+(transparent?'T':'')+(d.rest?'R':'')+'|cam'+cameraIndex+'|'+debugLine(this,d,geometry,place,material,boneBase));
   if(d.rest)this.stats.restRecorded=(this.stats.restRecorded||0)+1;
   // Host-owned lighting: the draw's material is bound (the JS update used to bind during its walk) and its geometry carries
   // the PRT streams; the material's static lighting facts go once (MATLIGHT); the draw names its lighting root.
   TM(0);if(this.hostLighting&&this.lighting){const L=this.lighting;const src=material.userData?.nativeMaterial;if(src&&!L.entries.has(material)&&typeof L.bind==='function')try{L.bind(material,src);}catch{/* rejected: reported by the lighting status */}
    if(L.prtEnabled?.value&&typeof L.attachPrt==='function')try{L.attachPrt(geometry);}catch{/* PRT failure: reported */}}
   // The lighting entry's uniform holders are the material's authoritative object uniforms: the compile hook merges the same
   // objects into three's program, and a program compiled before the bind (a weapon rig created after readiness) is never
   // recompiled in native-only mode, so its program uniforms stay without them (11-22: the first-person weapon shipped
   // three-map fallback records and was drawn with the stand-in light in both lighting modes).
   // A material with uniforms made for the host (nativeViewUniforms: the hill wall's stand-in, the flag cloth) keeps them however the
   // draw arrived. restEntry passes them; once three has the textures the bindless pass owns the item and its entry carries the browser
   // program's uniforms, none of which the record reads (12-26: the hill wall went out black, so an additive wall drew nothing).
   TM(1);const uniforms=this.lighting?.entries?.get(material)?.uniforms??material.userData?.nativeViewUniforms??d.uniforms??null;
   const geometryId=this.geometryId(geometry),materialId=this.materialId(material,uniforms);
   if(shield)this.stats.shieldDraws=(this.stats.shieldDraws||0)+1;
   if(this.hostLighting&&!shield){this.materialsById.set(materialId,material);if(!this.materialLightingSent.has(materialId)&&!this.materialLightingPending.includes(materialId))this.materialLightingPending.push(materialId);}
   TM(2);const base=n*DRAW_WORDS*4,skeleton=d.skeleton,object=d.item.object;
   const owner=this.ownerOf(object);const flags=(skeleton?DRAW_FLAG.skinned:0)|(d.frontFaceCW?DRAW_FLAG.frontFaceCW:0)|(material.side===1?DRAW_FLAG.backSide:material.side===2?DRAW_FLAG.doubleSide:0)|(blended?DRAW_FLAG.transparent:0)|(camo?DRAW_FLAG.camouflaged:0)|(shield?DRAW_FLAG.shield:0)|owner.flags|(owner.actor!==-1&&this.heatActors?.has(owner.actor)?DRAW_FLAG.heat:0);
   I[base]=geometryId;I[base+1]=materialId;I[base+2]=(d.firstIndex-place.firstIndex)/4;I[base+3]=d.count;
    // One bone block per skeleton per packet when the pose is the same: a skeleton tabled by two builds (the first-person gun's
    // opaque body in the opaque build, its additive ammo digit quads in the transparent build) once got a block from each, and
    // the pose records covered only the last (run 83: the digits a millimetre behind the display face, dropped by the depth
    // test). The first block is reused when the host poses the skeleton (one record poses every row) or when its matrices are
    // the block's; a rig re-posed between captures (several tile players on one shared rig) still gets a block of its own.
    let boneAt=undefined;
    if(skeleton){const prior=this.boneBases.get(skeleton);
     if(prior!==undefined&&boneBase.has(skeleton)&&((this.hostOwnedPoses&&this.workerPoseOf?.(skeleton.bones[0],skeleton))||this.sameBones(prior,skeleton)))boneAt=prior;
     else{boneAt=baseOf(skeleton);this.boneBases.set(skeleton,boneAt);this.rigOf(skeleton);}}
    I[base+4]=skeleton?boneAt:0;I[base+5]=skeleton?skeleton.bones.length:0;I[base+6]=flags;I[base+7]=cameraIndex;
    // Retained for delta ticks (delta()): the draw's source object, lighting uniforms, count and skeleton base.
    TM(3);this.sources[n]={object,skeleton,material,uniforms,count:d.count,geometry};
   const m=object.matrixWorld.elements;for(let k=0;k<16;k++)F[base+8+k]=m[k];
   normalColumns(m,F,base+24);
   if(skeleton){const b=object.bindMatrix.elements,bi=object.bindMatrixInverse.elements;for(let k=0;k<16;k++){F[base+36+k]=b[k];F[base+52+k]=bi[k];}}
   else{F.fill(0,base+36,base+68);for(let k=0;k<4;k++){F[base+36+k*5]=1;F[base+52+k*5]=1;}}
   const u=uniforms,sh=u?.objectSH?.value;if(sh&&sh.length>=40)for(let k=0;k<40;k++)F[base+68+k]=sh[k];else F.fill(0,base+68,base+108);
   // The dominant light (objectDirection / objectIntensity: the actor's lighting packet, per material per tick).
   F.set(v3(u?.objectDirection?.value,[0,0,1]),base+108);F[base+111]=camo?camo[0]:0;F.set(v3(u?.objectIntensity?.value,[0,0,0]),base+112);F[base+115]=camo?camo[1]:0;
   F.fill(0,base+116,base+120);
   TM(4);const placement=this.placementOf(object);I[base+116]=this.hostLighting?this.rootId(object):-1;I[base+117]=owner.actor;I[base+118]=placement.id;I[base+119]=placement.fixed;
   // The native transparent sort point of a blended row (render-model-sorting.js): world xyz + key bias (0.1 x region), kept
   // with the row's source so delta ticks move it; NaN when the draw has no matching render_model part.
   TM(5);F[base+120]=F[base+121]=F[base+122]=F[base+123]=NaN;
   if(blended&&!shield){const part=sortPartOf(material,geometry,d,place);this.sources[n].sortPart=part;
    if(part&&sortPointWorld(object,skeleton,part,F.subarray(base+120,base+123))){F[base+123]=part.bias;this.stats.sortPoints=(this.stats.sortPoints||0)+1;}else this.stats.sortStandIns=(this.stats.sortStandIns||0)+1;}
   // The host culls world-camera rows per view (multi-view tiles see an unculled list): three's own frustum input.
   if(cameraIndex===0)cullSphere(object,geometry,skeleton,F,base+124);else F.fill(0,base+124,base+128);
   // Part 1 (12-11): the world transparent build's static rows are retained too (the Sandbox grid rebuilt ~172 blended map rows a picture,
   // ~1 ms); 'transparent' only: under motion blur ('transparent-wt') the opaque submission hides blended materials and would demote them.
   TM(6);const retainPhase=phase===''&&!transparent||transparent&&phase==='transparent';
   if(retainPhase&&this.retain.on)this.retainNote(object,n,!skeleton&&cameraIndex===0&&(!blended||transparent&&globalThis.window?.HaloPrototype?.nativeRetainTransparent!==false)&&!camo&&!shield&&owner.actor===-1&&owner.flags===0&&placement.id===-1&&!(flags&(DRAW_FLAG.hiddenMain|DRAW_FLAG.firstPersonOnly|DRAW_FLAG.heat))&&retainableObject(object,geometry,d.material,material,place)&&(!this.hostLighting||this.lighting?.entries?.get(material)?.uniforms===uniforms),d.material,material,uniforms);
   TM(7);n++;
  }
  // Diagnostic (HaloPrototype.churnProbe, 12-11 host-object plan): how the world opaque rows change picture to picture, keyed by
  // (object, material, geometry, first index), into globalThis.__h3OverlayParts 'churn:*' (counts per picture).
  if(phase===''&&!transparent&&globalThis.window?.HaloPrototype?.churnProbe===true){
   const prev=this.churnPrev??new Map(),next=new Map(),c={rows:0,kept:0,added:0,matrix:0,light:0,flags:0,materialId:0,skinned:0,skinnedKept:0,objects:0};const objs=new Set();
   for(let k=churnFrom;k<n;k++){const src=this.sources[k];if(!src)continue;const base=k*DRAW_WORDS*4,key=src.object.id+':'+src.material.id+':'+(src.geometry?.id??-1)+':'+I[base+2];c.rows++;objs.add(src.object);if(src.skeleton)c.skinned++;
    const row=F.slice(base,base+128),ints=I.slice(base,base+8);next.set(key,{row,ints});const p=prev.get(key);if(!p){c.added++;continue;}c.kept++;if(src.skeleton)c.skinnedKept++;
    let mt=false,lt=false;for(let q=8;q<24;q++)if(p.row[q]!==row[q]){mt=true;break;}for(let q=68;q<116;q++)if(!(p.row[q]===row[q]||p.row[q]!==p.row[q]&&row[q]!==row[q])){lt=true;break;}
    if(mt)c.matrix++;if(lt)c.light++;if(p.ints[6]!==ints[6])c.flags++;if(p.ints[1]!==ints[1])c.materialId++;}
   c.objects=objs.size;const removed=[...prev.keys()].filter(k=>!next.has(k)).length;this.churnPrev=next;
   const P=globalThis.__h3OverlayParts??(globalThis.__h3OverlayParts={});for(const [k,v] of Object.entries({...c,removed})){const e=P['churn:'+k]??(P['churn:'+k]=[0,0,0]);e[0]++;e[1]+=v;}
  }
  this.stats.drawsRecorded+=n-this.drawCount;this.drawCount=n;if(TP)tq=performance.now();
  let bones=boneOffset;for(const [skeleton,at] of boneBase){const count=skeleton.bones.length;this.bones.set(skeleton.boneMatrices.subarray(0,count*16),(boneOffset+at)*16);bones=Math.max(bones,boneOffset+at+count);}
  if(extraBones.size){let need=extraBase;for(const [skeleton,at] of extraBones)need=Math.max(need,at+skeleton.bones.length);if(this.bones.length<need*16){const grown=new Float32Array(Math.max(need,64)*16*2);grown.set(this.bones.subarray(0,bones*16));this.bones=grown;}
   // A leftover (rest) skeleton is updated here: three updates skeletons only when it draws them, which in native-only mode it never does.
   for(const [skeleton,at] of extraBones){const count=skeleton.bones.length;if(typeof skeleton.update==='function'&&!updated?.has(skeleton)){skeleton.update();updated?.add(skeleton);}this.bones.set(skeleton.boneMatrices.subarray(0,count*16),at*16);bones=Math.max(bones,at+count);}}
  this.boneCount=bones;
  if(TP){TM(8);const P=globalThis.__h3OverlayParts??(globalThis.__h3OverlayParts={});['filter','bind','ids','owner+bones','words','place','cull','retain','bonecopy'].forEach((k,i)=>{const e=P['rec:'+k]??(P['rec:'+k]=[0,0,0]);e[0]++;e[1]+=TA[i];});}
 }
  // The draw's lighting root: the nearest ancestor (the object itself included) carrying userData.lightingSubject, as the JS
 // update assigned materials under each subject root; ids are per picture, in first-use order (ROOTS carries the registry rank).
 // ---- Stage 3c retained rows ----
 // retainFilter(items): called by the world pass (native-world-pass.js submitBindless) on three's opaque list right before the
 // presented build. Validates every retained object (same matrix, geometry, materials, layers, lighting entry and root, visible up to the
 // scene), drops the ones that changed (back to the per-tick path), promotes the staged ones, and takes the retained items out of the list.
 retainFilter(items){
  // Only the build the capture is armed for (the presented picture); readiness renders and the camouflage pass's second submission pass by.
  if(!this.armed)return;
  const R=this.retain;R.on=this.retainAllowed&&globalThis.window?.HaloPrototype?.nativeRetain!==false;
  if(!R.on){if(R.objects.size)this.retainDropAll('off');R.pending.clear();R.watch.clear();R.tickRows.clear();return;}
  const t0=performance.now();let dirty=false;
  // The last picture's candidates (its opaque and transparent world builds) are staged here, before this picture's record reuses the rows.
  this.retainTick();
  for(const [object,O] of R.objects)if(!this.retainValid(O)){R.objects.delete(object);R.stats.demoted++;dirty=true;}
  for(const [object,O] of R.pending){if(this.retainValid(O)){R.objects.set(object,O);R.stats.promoted++;dirty=true;}}
  R.pending.clear();
  if(dirty)this.retainRebuild();
  let w=0,removed=0;
  if(R.objects.size){for(let i=0;i<items.length;i++){const it=items[i],O=R.objects.get(it.object);if(O&&O.materials.has(it.material)){removed++;continue;}items[w++]=it;}items.length=w;}
  R.filtered=true;R.stats.filtered+=removed;R.lastFilter={objects:R.objects.size,rows:R.count,removed,ms:+(performance.now()-t0).toFixed(3)};
 }
 // The world transparent list of the open picture (native-world-pass.js, native-only): the retained objects' blended items leave it.
 retainFilterList(items){
  const R=this.retain;if(!R.on||!this.open||!R.objects.size)return;
  let w=0,removed=0;for(let i=0;i<items.length;i++){const it=items[i],O=R.objects.get(it.object);if(O&&O.materials.has(it.material)){removed++;continue;}items[w++]=it;}items.length=w;
  R.stats.filteredTransparent=(R.stats.filteredTransparent||0)+removed;
 }
 retainValid(O){
  if(O.blended&&globalThis.window?.HaloPrototype?.nativeRetainTransparent===false)return false;
  const o=O.object;if(o.geometry!==O.geometry||o.material!==O.materialRef||o.layers.mask!==O.layers)return false;
  const m=o.matrixWorld.elements,M=O.m;for(let k=0;k<16;k++)if(m[k]!==M[k])return false;
  let root=null,top=o;for(let at=o;at;at=at.parent){if(at.visible===false)return false;if(!root&&at.userData?.lightingSubject)root=at;top=at;}
  if(!top.isScene||root!==O.root)return false;
  const a=O.geometry.attributes;if((a.position?.version|0)!==0||(a.normal?.version|0)!==0)return false;
  for(const r of O.rows){const mt=r.material;if(mt.version!==r.version||mt.visible===false||r.listMaterial.visible===false||r.listMaterial.version!==r.listVersion)return false;
   if(this.hostLighting&&this.lighting?.entries?.get(mt)?.uniforms!==r.uniforms)return false;
   const u=r.uniforms;if(u&&(u.objectSH?.value!==r.sh||u.objectDirection?.value!==r.dir||u.objectIntensity?.value!==r.int))return false;}
  return true;
 }
 // Per picture row (record, world opaque build): candidates grouped by object; an object with any other row is not retained.
 retainNote(object,n,candidate,listMaterial,material,uniforms){
  const T=this.retain.tickRows;let e=T.get(object);if(!e){e={ok:true,rows:[]};T.set(object,e);}
  if(!candidate){e.ok=false;return;}e.rows.push({n,listMaterial,material,uniforms});
 }
 // End of the world opaque build: an object whose rows were all candidates and whose matrix held for RETAIN_TICKS pictures is staged
 // (its rows copied now; promoted by the next retainFilter if still valid, so it is never drawn twice).
 retainTick(){
  const R=this.retain,T=R.tickRows;
  for(const [object,e] of T){
   if(!e.ok||!e.rows.length||R.objects.has(object)){R.watch.delete(object);continue;}
   const m=object.matrixWorld.elements;let w=R.watch.get(object);
   if(!w){R.watch.set(object,{m:Float64Array.from(m),stable:0});continue;}
   let same=true;for(let k=0;k<16;k++)if(w.m[k]!==m[k]){same=false;break;}
   if(!same){w.m.set(m);w.stable=0;continue;}
   if(++w.stable<RETAIN_TICKS)continue;
   R.watch.delete(object);
   let root=null;for(let at=object;at;at=at.parent)if(at.userData?.lightingSubject){root=at;break;}
   const rows=new Float32Array(e.rows.length*DRAW_WORDS*4);e.rows.forEach((r,i)=>rows.set(this.draws.subarray(r.n*DRAW_WORDS*4,(r.n+1)*DRAW_WORDS*4),i*DRAW_WORDS*4));
   const u=r=>r.uniforms;
   R.pending.set(object,{blended:e.rows.some(r=>(this.drawInts[r.n*DRAW_WORDS*4+6]&DRAW_FLAG.transparent)!==0),object,geometry:object.geometry,materialRef:object.material,layers:object.layers.mask,m:Float64Array.from(m),root,rowData:rows,
    materials:new Set(e.rows.map(r=>r.listMaterial)),
    rows:e.rows.map(r=>({listMaterial:r.listMaterial,listVersion:r.listMaterial.version,material:r.material,version:r.material.version,uniforms:r.uniforms,sh:u(r)?.objectSH?.value,dir:u(r)?.objectDirection?.value,int:u(r)?.objectIntensity?.value}))});
  }
  // Watched objects not seen this picture (culled, removed) are forgotten.
  if(R.watch.size>T.size*2+64)for(const object of R.watch.keys())if(!T.has(object))R.watch.delete(object);
  T.clear();
 }
 retainRebuild(){
  const R=this.retain;let count=0;for(const O of R.objects.values())count+=O.rows.length;
  const rows=new Float32Array(count*DRAW_WORDS*4);let at=0;R.materialList=[];
  for(const O of R.objects.values()){rows.set(O.rowData,at*DRAW_WORDS*4);O.rowStart=at;at+=O.rows.length;for(const r of O.rows)R.materialList.push(r);}
  R.rows=rows;R.ints=new Int32Array(rows.buffer);R.count=count;R.revision++;R.cursor=0;
 }
 retainDropAll(why){const R=this.retain;if(R.objects.size){R.stats.demoted+=R.objects.size;R.stats.dropAll=(R.stats.dropAll||0)+1;R.stats.dropWhy=why;}R.objects.clear();R.pending.clear();R.watch.clear();R.tickRows.clear();if(R.count){R.rows=new Float32Array(0);R.ints=null;R.count=0;R.materialList=[];R.revision++;}}
 // Picture open: a picture whose world build was not filtered draws every object itself (no retained rows this picture). Otherwise the
 // retained rows' lighting roots are registered first, in retained order (stable ids while the set holds), and a share of the retained
 // materials is re-checked (materialId: a changed record is queued; HaloPrototype.nativeRetainVerify 'all' checks every one each picture).
 retainOpenPicture(){
  const R=this.retain;if(!R.filtered){if(R.count||R.objects.size)this.retainDropAll('unfiltered picture');R.on=false;return;}
  R.filtered=false;if(!R.count)return;
  const I=R.ints,W=DRAW_WORDS*4;let changed=false;
  for(const O of R.objects.values()){
   let id=-1;if(this.hostLighting&&O.root){id=this.rootIds.get(O.root);if(id===undefined){id=this.rootList.length;this.rootIds.set(O.root,id);this.rootList.push(O.root);}}
   this.rootOfObject.set(O.object,id);
   for(let i=0;i<O.rows.length;i++){const at=(O.rowStart+i)*W+116;if(I[at]!==id){I[at]=id;changed=true;}}
  }
  if(changed){R.revision++;R.stats.rootResends=(R.stats.rootResends||0)+1;}
  const list=R.materialList,mode=globalThis.window?.HaloPrototype?.nativeRetainVerify,k=mode==='all'?list.length:Math.min(list.length,Number.isInteger(mode)&&mode>0?mode:RETAIN_VERIFY_PER_PICTURE);
  const before=this.stats.materialsQueued;
  for(let i=0;i<k;i++){const r=list[R.cursor++%list.length];this.materialId(r.material,r.uniforms);}
  R.stats.verified+=k;R.stats.changed+=this.stats.materialsQueued-before;
 }
 rootId(object){
  let id=this.rootOfObject.get(object);if(id!==undefined)return id;
  let root=null;for(let n=object;n;n=n.parent)if(n.userData?.lightingSubject){root=n;break;}
  if(!root)id=-1;else{id=this.rootIds.get(root);if(id===undefined){id=this.rootList.length;this.rootIds.set(root,id);this.rootList.push(root);}}
  this.rootOfObject.set(object,id);return id;
 }
 stringId(s){let id=this.stringIds.get(s);if(id===undefined){id=this.stringList.length+1;this.stringIds.set(s,id);this.stringList.push(s);this.stringsPending.push(id);}return id;}
 blobId(key,kind,bytes){let id=this.blobIds.get(key);if(id===undefined){id=this.blobList.length+1;this.blobIds.set(key,id);this.blobList.push({id,kind,bytes});this.blobsPending.push(id);}return id;}
 curveBlob(base64){return this.blobId('c:'+base64,BLOB_KIND.curve,(r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(base64)));}
 // The ROOTS / MATLIGHT / BLOBS / STRINGS sections of this packet (host-owned lighting), written at 'at'; returns the new offset.
 writeLightingSections(buffer,at,capacity,sections){
  const {u32,i32,f32,f64,u8}=this.views,L=this.lighting;
  const view=this.viewInputs?.()??null;
  // Lighting records first (they intern strings and blobs), then the tables, then the roots.
  const matRecords=[];
  for(const materialId of this.materialLightingPending.splice(0)){
   const material=this.materialsById.get(materialId),facts=material&&L?.hostMaterialLighting?.(material);
   if(!facts){this.materialLightingPending.push(materialId);continue;}
   const words=[materialId,(facts.changeColors?MATLIGHT_FLAG.changeColors:0)|(facts.emission?MATLIGHT_FLAG.emission:0)|(facts.dynamicEnvironment?MATLIGHT_FLAG.dynamicEnvironment:0)|(facts.perPixelEnvironment?MATLIGHT_FLAG.perPixelEnvironment:0),
    ['f',facts.staticIllumIntensity],facts.emissionCurve?this.curveBlob(facts.emissionCurve):0,['f',facts.color[0]],['f',facts.color[1]],['f',facts.color[2]],facts.animations.length];
   for(const a of facts.animations){words.push(this.stringId(a.name),a.word,a.count,a.component,a.flipY?1:0,a.functions.length,0,0,['f',a.source[0]],['f',a.source[1]],['f',a.source[2]],['f',a.source[3]]);
    for(const fn of a.functions)words.push(fn.type,['f',fn.period],fn.input?this.stringId(fn.input):0,fn.range?this.stringId(fn.range):0,this.curveBlob(fn.data),0,0,0);}
   while(words.length%4)words.push(0);
   matRecords.push({materialId,words});if(facts.skipped)this.stats.lightingAnimationsSkipped=(this.stats.lightingAnimationsSkipped||0)+facts.skipped;
  }
  const roots=[];
  if(view){
   const ordered=view.orderedRoots??[],rank=new Map();ordered.forEach((r,i)=>rank.set(r,i));
   // A pose packet (rig pictures) names its roots explicitly: {root, subject, imports?} per id, the subject the tile player's.
   const list=this.rootEntries??this.rootList;
   for(let id=0;id<list.length;id++){
    const entry=list[id],root=entry?.isObject3D?entry:entry?.root,subject=entry?.isObject3D?root.userData.lightingSubject:entry?.subject??root?.userData?.lightingSubject;if(!root||!subject)continue;
    const source=entry?.isObject3D?root.userData.nativeObjectImports:entry.imports??root.userData.nativeObjectImports;
    const imports=source instanceof Map?[...source].filter(([k,v])=>typeof k==='string'&&Number.isFinite(v)):[];
    const identity=L?.queries?.identities?.get(subject.id)??null;
    roots.push({id,rank:rank.get(root)??0x7fffffff,subject,root,imports,identity,vitality:entry?.isObject3D?undefined:entry.vitality,functionTagIndex:entry?.isObject3D?undefined:entry.functionTagIndex});
   }
  }
  const stringsBytes=this.stringsPending.reduce((n,id)=>n+8+pad4(utf8Length(this.stringList[id-1])),0),blobsBytes=this.blobsPending.reduce((n,id)=>n+16+pad16(this.blobList[id-1].bytes.length),0);
  const matBytes=matRecords.reduce((n,r)=>n+r.words.length*4,0),rootsBytes=view?ROOT_HEADER_BYTES+roots.reduce((n,r)=>n+ROOT_BYTES+16*r.imports.length,0):0;
  if(at+pad16(stringsBytes)+pad16(blobsBytes)+matBytes+rootsBytes>capacity){this.stats.deferred++;this.materialLightingPending.unshift(...matRecords.map(r=>r.materialId));return at;}
  if(this.stringsPending.length){const start=at;for(const id of this.stringsPending){const bytes=new TextEncoder().encode(this.stringList[id-1]);u32[at/4]=id;u32[at/4+1]=bytes.length;u8.set(bytes,at+8);at+=8+pad4(bytes.length);}at=pad16(at);sections.push({type:SECTION.strings,offset:start,bytes:at-start,count:this.stringsPending.length});this.stringsPending=[];}
  if(this.blobsPending.length){const start=at;for(const id of this.blobsPending){const b=this.blobList[id-1];u32.set([id,b.kind,b.bytes.length,0],at/4);u8.set(b.bytes,at+16);at+=16+pad16(b.bytes.length);}sections.push({type:SECTION.blobs,offset:start,bytes:at-start,count:this.blobsPending.length});this.blobsPending=[];}
  if(matRecords.length){const start=at;for(const r of matRecords){for(const w of r.words){if(Array.isArray(w))f32[at/4]=w[1];else i32[at/4]=w;at+=4;}this.materialLightingSent.add(r.materialId);}sections.push({type:SECTION.materialLighting,offset:start,bytes:at-start,count:matRecords.length});}
  if(view){
   const start=at,camera=this.cameraObjects[0]??view.camera;
   u32[at/4]=roots.length;u32[at/4+1]=(camera?.isOrthographicCamera?1:0)|(view.eldoLike?2:0)|(Number.isInteger(view.seekEpoch)?4:0);i32[at/4+2]=Number.isInteger(view.seekEpoch)?view.seekEpoch:0;i32[at/4+3]=Number.isInteger(view.zoneSetIndex)?view.zoneSetIndex:-1;i32[at/4+4]=view.height|0;f32[at/4+5]=Number(view.exposure)||0;u32[at/4+6]=0;u32[at/4+7]=0;
   const d=at/8+4;f64[d]=view.clock;const eye=camera?.position;f64[d+1]=eye?.x??0;f64[d+2]=eye?.y??0;f64[d+3]=eye?.z??0;f64[d+4]=camera?2*Math.tan((camera.fov??90)*Math.PI/360):0;f64[d+5]=camera?.projectionMatrix?.elements?.[5]??0;f64[d+6]=0;
   at+=ROOT_HEADER_BYTES;
   for(const r of roots){
    const s=r.subject,ud=r.root.userData,motion=Array.isArray(s.motion)&&s.motion.length===3&&s.motion.every(Number.isFinite)?s.motion:null,vitality=r.vitality!==undefined?r.vitality:ud.nativeShieldVitality,colors=Array.isArray(ud.nativeChangeColors)?ud.nativeChangeColors:null;
    const flags=(ud.vehicle?ROOT_FLAG.vehicle:0)|(motion?ROOT_FLAG.motion:0)|(Number.isFinite(vitality)?ROOT_FLAG.vitality:0)|(colors?ROOT_FLAG.changeColors:0)|(r.identity?ROOT_FLAG.identity:0);
    i32.set([r.id,r.rank,this.stringId(String(s.id)),this.stringId(String(s.tag)),s.kind==='player'?1:0,flags,Number.isInteger(r.functionTagIndex)?r.functionTagIndex:Number.isInteger(ud.nativeFunctionTagIndex)?ud.nativeFunctionTagIndex:-1,r.imports.length],at/4);at+=32;
    const dd=at/8;for(let k=0;k<3;k++){f64[dd+k]=s.position?.[k]??0;f64[dd+3+k]=s.up?.[k]??0;}for(let i=0;i<3;i++)for(let j=0;j<3;j++)f64[dd+6+i*3+j]=s.basis?.[i]?.[j]??0;f64[dd+15]=Number.isFinite(s.scale)?s.scale:1;for(let k=0;k<3;k++)f64[dd+16+k]=motion?motion[k]:0;f64[dd+19]=Number.isFinite(vitality)?vitality:0;at+=160;
    for(let i=0;i<4;i++){const c=colors?.[i],present=Array.isArray(c)&&c.length>=3&&c.slice(0,3).every(Number.isFinite);f32.set(present?[c[0],c[1],c[2],1]:[0,0,0,0],at/4+i*4);}at+=64;
    const id=r.identity;i32.set(id?[id.uniqueId|0,id.objectType|0,id.source|0,id.originBsp|0,Number.isInteger(id.modelFlags)?id.modelFlags:ROOT_UNREAD,id.lightAirprobe|0,this.stringId(String(id.tag)),0]:[0,0,0,0,ROOT_UNREAD,0,0,0],at/4);at+=32;
    for(const [name,value] of r.imports){u32[at/4]=this.stringId(name);u32[at/4+1]=0;f64[at/8+1]=value;at+=16;}
   }
   sections.push({type:SECTION.roots,offset:start,bytes:at-start,count:roots.length});
  }
  return at;
 }
 // The picture is complete (preview.js, after localWorld.draw): later builds are not part of it.
 close(){this.open=false;}
 // The picture's camera slot of a three camera (its view and projection copied at the build), 0 without a camera.
 cameraIndex(camera){
  if(!camera?.matrixWorldInverse||!camera.projectionMatrix)return 0;
  let index=this.cameraIndices.get(camera);if(index!==undefined)return index;
  if(this.cameras.length>=MAX_CAMERAS){this.skip('camera slots');return 0;}
  index=this.cameras.length;this.cameraIndices.set(camera,index);
  const record=new Float32Array(32);record.set(camera.matrixWorldInverse.elements,0);record.set(camera.projectionMatrix.elements,16);this.cameras.push(record);this.cameraObjects[index]=camera;
  return index;
 }
 // A geometry goes to the host once, and again whenever its vertex streams are rewritten on the page: vehicles are posed on the
 // CPU (vehicle-deformation.js writes the wheel, steering, suspension, turret and seat poses into the instance's position /
 // normal / PRT streams and marks them needsUpdate), and a geometry sent only once left every vehicle in the pose of its first
 // packet under the native view (11-27: wheels that never turn, turrets that never aim). The re-send is an update record
 // (GEOMETRY_FLAG.update: position, normal and PRT streams only); the host keeps the other streams and the index.
 geometryId(geometry){
  let id=this.geometryIds.get(geometry);const version=geometryStreamVersion(geometry);
  if(id){
   if(this.geometryVersions.get(geometry)!==version){this.geometryVersions.set(geometry,version);
    if(this.geometriesWritten.has(id)&&!this.pendingGeometries.some(p=>p.id===id)){this.pendingGeometries.push({id,geometry,update:true});this.stats.geometryUpdatesQueued=(this.stats.geometryUpdatesQueued||0)+1;}}
   return id;
  }
  id=this.nextGeometry++;this.geometryIds.set(geometry,id);this.geometryVersions.set(geometry,version);this.pendingGeometries.push({id,geometry});this.stats.geometriesQueued++;return id;
 }
 textureId(texture){
  if(!texture)return 0;
  let id=this.textureIds.get(texture);if(id!==undefined)return id;
  // A miss is kept only for this version of the texture: a loader texture gets its image (and its file) later and then counts
  // its version up. A miss kept for good left its particle system / effect mesh undrawn and its material untextured (12-08).
  if(this.textureMisses?.has(texture)&&this.textureMisses.get(texture)===texture.version)return 0;
  const source=this.textureSource(texture);
  if(!source?.file){(this.textureMisses??=new WeakMap()).set(texture,texture.version);this.skip('texture without a file');return 0;}
  // An authored environment cube (native-material-resources.js cubeTexture, per_pixel environment_mapping) goes with its
  // source layout so the host can read the raw cube block (faces x mips at offsets) into a TextureCube.
  const cube=texture.userData?.nativeCubeSource;
  id=this.nextTexture++;this.textureIds.set(texture,id);const record={id,file:source.file,srgb:!!source.srgb};(this.textureSrgb??=new Map()).set(id,record.srgb);if(cube)record.cube={view:cube.view,width:cube.width,height:cube.height,mips:cube.mips,subresources:cube.subresources};this.textureRecords.push(record);this.pendingTextures.push(record);this.stats.texturesQueued++;return id;
 }
 // The draw's owner: its actor's track id (word 117) and the view flags (hiddenMain under a view-hidden root, firstPersonOnly under
 // an FP rig root), from the object's parent chain.
 // Multi-view M2 (11-22): a tile player's first-person rigs as a picture of their own, recorded without a world build: the world
 // camera takes slot 0 (no draws), then one 'fp' build per foreground camera (squished, unsquished) from the FP pass's roots'
 // visible meshes as rest items. The host draws the picture into that tile with these cameras (the arms are camera-space).
 // The skeleton's current matrices equal the packet's bone block at `base` (the block an earlier build of this packet copied).
 sameBones(base,skeleton){
  const m=skeleton.boneMatrices,n=skeleton.bones.length*16;if(!m||m.length<n||(base+skeleton.bones.length)*16>this.bones.length)return false;
  const b=this.bones;for(let i=0;i<n;i++)if(b[base*16+i]!==m[i])return false;return true;
 }
 // Open a first-person picture (camera 0 = the world camera placeholder) for captureFirstPerson calls with begin:false:
 // several players' rigs in one packet (per-tick tile arms), each call tagging its draws through actorRoots.
 openPicture(worldCamera){this.lastFpCheck=null;this.armed=true;this.record([],new Map(),0,{phase:'',camera:worldCamera});return this.open;}
 captureFirstPerson(foregroundPass,worldCamera,uniformsOf=null,{begin=true,close=true}={}){
  if(!foregroundPass?.enabled)return 0;
  if(begin&&!this.openPicture(worldCamera))return 0;
  if(!this.open)return 0;
  let total=0;const seen=new Set();
  // Diagnostics (slicePreview.nativeViewObjectsInstance.fpMeshes): every mesh the picture records, with the identity of its skeleton
  // object (run 83: the main view's ammo digit quads rode a second 4-bone skeleton a millimetre behind the gun's).
  const fpMeshes=this.fpMeshes=[],skeletonKeys=new Map();
  for(const unsquished of [false,true]){
   const camera=unsquished?foregroundPass.unsquishedCamera:foregroundPass.camera,rest=[];
   for(const root of foregroundPass.roots){
    if(foregroundPass.unsquishedRoots.has(root)!==unsquished)continue;
    // The first-person body (legs) is gated per mesh by the pass (nativeFirstPersonModelList): not captured for tiles yet.
    // The FP body (the pass's last, unsquished entry) rides along: the partition renders it whole or not at all.
    // The capture skips the world draw that would update world matrices: pose the root's tree here (bones included).
    root.updateMatrixWorld(true);
    root.traverseVisible(o=>{if(seen.has(o)||!o.isMesh||!o.geometry||!o.material)return;seen.add(o);
     if(fpMeshes.length<64){const sk=o.skeleton??null;let key=-1;if(sk){key=skeletonKeys.get(sk);if(key===undefined){key=skeletonKeys.size;skeletonKeys.set(sk,key);}}const b0=sk?.bones?.[0];const names=[];for(let at=o;at&&names.length<6;at=at.parent)names.push(at.name||at.type);
      fpMeshes.push({names,unsquished,geometry:this.geometryId(o.geometry),skeletonKey:key,bones:sk?.bones?.length??0,bone0:b0?.name??null,bone0Pos:b0?[+b0.matrixWorld.elements[12].toFixed(4),+b0.matrixWorld.elements[13].toFixed(4),+b0.matrixWorld.elements[14].toFixed(4)]:null,
       groups:(o.geometry.groups||[]).length,materials:(Array.isArray(o.material)?o.material:[o.material]).map(m=>(m.name||m.type)+(m.visible===false?'(hidden)':'')),bindMode:o.bindMode??null});}
     // A rig's bones may sit outside the root's subtree: bring every bone's world matrix chain up to date (skeleton.update follows in record).
     // root.updateMatrixWorld(true) above refreshed the subtree; only bones outside it (a rig whose bones hang elsewhere) are walked here.
     if(o.isSkinnedMesh&&o.skeleton?.bones){const b0=o.skeleton.bones[0];let under=false;for(let at=b0;at;at=at.parent)if(at===root){under=true;break;}if(!under){o.updateWorldMatrix(true,false);for(const b of o.skeleton.bones)b.updateWorldMatrix(true,false);}
      if(!this.lastFpCheck){const me=o.matrixWorld.elements,b0=o.skeleton.bones[0].matrixWorld.elements,bm=o.bindMatrix.elements,bi=o.bindMatrixInverse.elements;this.lastFpCheck={mesh:o.name||o.parent?.name||'',meshPos:[me[12],me[13],me[14]],bone0Pos:[b0[12],b0[13],b0[14]],bones:o.skeleton.bones.length,bindT:[bm[12],bm[13],bm[14]],bindInvT:[bi[12],bi[13],bi[14]],bindMode:o.bindMode??null,boneParent:o.skeleton.bones[0].parent?.name||'',rootName:root.name||'',geometry:(()=>{const a=o.geometry.attributes,ix=o.geometry.index;return {vertices:a.position?.count??null,indices:ix?.count??null,drawRange:o.geometry.drawRange?{start:o.geometry.drawRange.start,count:o.geometry.drawRange.count}:null,pos0:a.position?Array.from(a.position.array.subarray(0,3)):null,skinIndexType:a.skinIndex?.array?.constructor?.name??null,skinIndex0:a.skinIndex?Array.from(a.skinIndex.array.subarray(0,4)):null,skinWeight0:a.skinWeight?Array.from(a.skinWeight.array.subarray(0,4)):null,index0:ix?Array.from(ix.array.subarray(0,3)):null,groups:o.geometry.groups?.length??0,dynamic:ix?.usage===35048};})()};}}
     // Material visibility gates the draw as three does (the FP body hides its upper meshes through material.visible).
     if(Array.isArray(o.material)){for(const g of o.geometry.groups||[]){const mat=o.material[g.materialIndex];if(mat&&mat.visible!==false)rest.push({object:o,geometry:o.geometry,material:mat,group:g});}}
     else if(o.material.visible!==false)rest.push({object:o,geometry:o.geometry,material:o.material,group:null});});
   }
   if(!rest.length)continue;
   this.record([],new Map(),0,{phase:'fp',camera,rest,uniformsOf});total+=rest.length;
  }
  if(close)this.close();return total;
 }
 ownerOf(object){
  let actor=-1,flags=0;
  if(this.actorRoots||this.firstPersonRoots||this.viewHiddenRoots)for(let at=object;at;at=at.parent){
   if(actor===-1&&this.actorRoots){const id=this.actorRoots.get(at);if(id!==undefined)actor=id;}
   if(this.firstPersonRoots?.has(at))flags|=DRAW_FLAG.firstPersonOnly;
   if(this.viewHiddenRoots?.has(at))flags|=DRAW_FLAG.hiddenMain;
  }
  // A first-person rig under a view-hidden root (the FP arms follow the owner's body) is first-person only, never hidden in the main view.
  if(flags&DRAW_FLAG.firstPersonOnly)flags&=~DRAW_FLAG.hiddenMain;
  return {actor,flags};
 }
 // Rig pictures: the rig whose record poses the draw (the nearest ancestor in placementRoots): {id, fixed}; id -1 for none. A
 // placementRoots value is the rig id (the rig root's world places the row: word 119 = 0) or {id, fixed:true} (the bones carry
 // the world, as the FP body's proxies do; the row only needs the rig's record this tick: word 119 = 1).
 placementOf(object){
  if(!this.placementRoots)return {id:-1,fixed:0};
  for(let at=object;at;at=at.parent){const p=this.placementRoots.get(at);if(p!==undefined)return typeof p==='number'?{id:p,fixed:0}:{id:p.id,fixed:p.fixed?1:0};}
  return {id:-1,fixed:0};
 }
 // A material's record is (re)queued when first seen or when its values changed (change colours, animated emission,
 // environment cubes), compared through a numeric signature.
 materialId(material,u){
  let ids=this.materialIds;if(this.materialSpace!==null){ids=this.materialSpaces.get(this.materialSpace);if(!ids){ids=new WeakMap();this.materialSpaces.set(this.materialSpace,ids);}}
  let id=ids.get(material);const fresh=!id;if(fresh){id=this.nextMaterial++;ids.set(material,id);}
  // Per-id tick stamps and last-sent records in flat typed arrays (12-11: Map lookups and a weighted signature sum per material per
  // tick were ~0.5 ms of the Sandbox grid's 2 ms material pass). The last record is compared word by word (NaN equals NaN), which is
  // also exact where the signature sum could collide and drop a real change.
  const W=MATERIAL_WORDS*4;
  if(this.materialTickStamps.length<=id){const s=new Float64Array(Math.max(256,(id+1)*2));s.fill(-1);s.set(this.materialTickStamps);this.materialTickStamps=s;}
  if(this.materialQuiet.length<this.materialTickStamps.length){const q=new Uint8Array(this.materialTickStamps.length);q.set(this.materialQuiet);this.materialQuiet=q;const v=new Float64Array(this.materialTickStamps.length);v.fill(-1);v.set(this.materialVersions);this.materialVersions=v;}
  if(!fresh&&this.materialTickStamps[id]===this.materialTick)return id;
  this.materialTickStamps[id]=this.materialTick;
  // Part 1 (12-11, quiet materials): a census found ~0-1 material record changes per picture out of 100-330 packed (Sandbox grid: the
  // packing was 0.6 ms a draw). A material whose record held for MATERIAL_QUIET_AFTER full checks in a row is "quiet": it is packed again
  // every MATERIAL_QUIET_PERIOD pictures (spread by id), at once when its version or its uniform holders change, and always in the
  // first-person builds (ammo digits, tints) and in rig pictures (materialSpace). A quiet material's value change can therefore reach
  // the host up to MATERIAL_QUIET_PERIOD - 1 pictures late, the same trade as the retained rows' rotating check (user decision 12-11).
  // HaloPrototype.nativeMaterialQuiet=false packs every material every picture as before.
  if(!fresh&&!this.materialExact&&this.materialSpace===null&&this.materialQuiet[id]>=MATERIAL_QUIET_AFTER&&this.materialVersions[id]===material.version&&this.materialUniformRefs[id]===u&&((this.materialTick+id)%MATERIAL_QUIET_PERIOD)!==0&&globalThis.window?.HaloPrototype?.nativeMaterialQuiet!==false){this.stats.materialQuietSkips=(this.stats.materialQuietSkips||0)+1;return id;}
  this.stats.materialChecks=(this.stats.materialChecks||0)+1;
  const record=materialRecord(id,material,u,this.textureIdOf,this.cubeIndexOf,this.materialScratch);
  let last=this.materialLastRecords.get(id),changed=fresh||!last;
  if(!changed)for(let k=0;k<W;k++){const a=last[k],b=record[k];if(a!==b&&(a===a||b===b)){changed=true;break;}}
  if(changed){if(last)last.set(record);else this.materialLastRecords.set(id,last=record.slice());this.pendingMaterials.push(record.slice());this.stats.materialsQueued++;}
  if(this.materialSpace===null){this.materialQuiet[id]=changed||this.materialVersions[id]!==material.version||this.materialUniformRefs[id]!==u?0:Math.min(255,this.materialQuiet[id]+1);this.materialVersions[id]=material.version;this.materialUniformRefs[id]=u;}
  return id;
 }
 // Rig pictures: the retained rows' materials re-evaluated (per-player tints, ammo digits) in the picture's id space; a changed
 // record is queued for the next packet. rows: [{material, uniforms}] as record() retained them (sources).
 refreshMaterials(space,rows){
  const saved=this.materialSpace;this.materialSpace=space;this.materialTick++;
  try{for(const r of rows)if(r.material)this.materialId(r.material,r.uniforms);}finally{this.materialSpace=saved;}
 }
 // Writes the packet into the shared buffer: pending geometries and materials first (as many as fit; the rest wait
 // for the next packet), then this tick's draws and bones. Returns the descriptor for the host message, or null when
 // there is nothing to send. textures: the texture records queued since the last packet (sent as JSON).
 // Phase 5 step 1: a skeleton's rig id; a rig the host does not hold yet is queued for the next packet.
 rigOf(skeleton){
  let id=this.rigIds.get(skeleton);if(id===undefined){id=this.nextRigId();this.rigIds.set(skeleton,id);}
  if(!this.rigsSent.has(id)&&!this.pendingRigs.some(e=>e.id===id))this.pendingRigs.push({skeleton,id});
  return id;
 }
 nextRigId(){return this.rigIds.size+this.chainRigIds.size+1;}
 // A chain rig of the skeleton: its bones' parents given explicitly (indices among the bones, -1 = the rig root), its inverse
 // binds the skeleton's. Posed on the host from a TRS record (rig root + bone locals) like any rig.
 rigOfChain(skeleton,parents){
  let id=this.chainRigIds.get(skeleton);if(id===undefined){id=this.nextRigId();this.chainRigIds.set(skeleton,id);this.rigParents.set(id,Array.from(parents));}
  if(!this.rigsSent.has(id)&&!this.pendingRigs.some(e=>e.id===id))this.pendingRigs.push({skeleton,id});
  return id;
 }
 // The pose records of the picture's skeletons (every packet): the host evaluates them (evaluatePoses) in place of the bone table.
 poseRecords(){
  const records=[];
  let checkedFirst=false;
   for(const [skeleton,base] of this.boneBases){const id=this.rigIds.get(skeleton);if(id===undefined)continue;
   // Step 2: a rig the worker posed this draw ships the worker's transform array (section 8); otherwise the matrices (section 7).
   const worker=this.workerPoseOf?.(skeleton.bones[0],skeleton)??null;
   if(worker?.transforms?.length===(skeleton.bones.length+1)*TRS_STRIDE){const trs=poseTrsRecord(skeleton,id,base,worker.transforms,worker.rootParent);trs.kind=8;records.push(trs);this.stats.trsRecords=(this.stats.trsRecords||0)+1;
    if(skeleton.boneMatrices){try{const rig=rigRecord(skeleton,id),ev=evaluatePosesTrs(rig,trs);let maxDiff=0,worstBone=-1;for(let i=0;i<ev.length&&i<skeleton.boneMatrices.length;i++){const d=Math.abs(ev[i]-skeleton.boneMatrices[i]);if(d>maxDiff){maxDiff=d;worstBone=i>>4;}}const c=this.stats.trsSelfCheck??(this.stats.trsSelfCheck={rigs:0,maxDiff:0,worst:null});if(!checkedFirst){c.rigs=0;c.maxDiff=0;c.worst=null;}c.rigs++;if(maxDiff>=c.maxDiff){c.maxDiff=maxDiff;c.worst={id,base,worstBone,bones:skeleton.bones.length};}}catch(error){this.stats.trsSelfCheck={error:String(error?.message||error)};}}
    continue;}
   const record=poseRecord(skeleton,id,base);records.push(record);
   // Self-check (first skeleton of the packet): the record's own evaluation against three's boneMatrices, so a mismatch at the host
   // separates stale bone locals (browser side) from the host's arithmetic.
   if(skeleton.boneMatrices){try{const rig=rigRecord(skeleton,id),ev=evaluatePoses(rig,record);let maxDiff=0,worstBone=-1;for(let i=0;i<ev.length&&i<skeleton.boneMatrices.length;i++){const d=Math.abs(ev[i]-skeleton.boneMatrices[i]);if(d>maxDiff){maxDiff=d;worstBone=i>>4;}}const bones=skeleton.bones;const entry={id,base,maxDiff,worstBone,bones:bones.length,autoUpdate:bones.filter(b=>b.matrixAutoUpdate!==false).length,foreignParents:bones.filter(b=>b.parent&&bones.indexOf(b.parent)<0).length,rootType:bones.find(b=>!b.parent||bones.indexOf(b.parent)<0)?.parent?.type??null};const c=this.stats.poseSelfCheck??(this.stats.poseSelfCheck={rigs:0,maxDiff:0,worst:null});if(!checkedFirst){c.rigs=0;c.maxDiff=0;c.worst=null;checkedFirst=true;}c.rigs++;if(maxDiff>=c.maxDiff){c.maxDiff=maxDiff;c.worst=entry;}}catch(error){this.stats.poseSelfCheck={error:String(error?.message||error)};}}
  }
  return records;
 }
 // Delta tick (Phase 4b; preview.js native-only mode): the retained picture refreshed in place from its sources, no scene
 // traversal and no pass build. Per draw: the object's world matrix, normal columns and winding, its lighting uniforms (SH,
 // dominant direction and intensity: the lighting update ran this tick), visibility as a zero index count (the host skips
 // it); every skeleton's bone matrices at its recorded base; every camera from its camera object (the foreground pass
 // configured them this draw). The next write() sends draws, bones and cameras as usual.
 delta(){
  if(this.open||!this.drawCount||!this.sources.length)return null;
  this.materialTick++;
  const F=this.draws,I=this.drawInts;let hidden=0,hiddenMainCount=0;
  for(let n=0;n<this.drawCount;n++){const s=this.sources[n];if(!s)continue;const base=n*DRAW_WORDS*4,object=s.object;
   // hiddenMain by membership (the view-hidden roots are made visible for the capture, so their visible flag says nothing).
   let visible=true,hiddenMain=false,fpOnly=false;for(let at=object;at;at=at.parent){if(this.viewHiddenRoots?.has(at))hiddenMain=true;if(this.firstPersonRoots?.has(at))fpOnly=true;if(at.visible===false){visible=false;break;}}
   if(fpOnly)hiddenMain=false;
   I[base+6]=hiddenMain?(I[base+6]|DRAW_FLAG.hiddenMain):(I[base+6]&~DRAW_FLAG.hiddenMain);if(hiddenMain)hiddenMainCount++;
   I[base+3]=visible?s.count:0;if(!visible){hidden++;continue;}
   const m=object.matrixWorld.elements;for(let k=0;k<16;k++)F[base+8+k]=m[k];normalColumns(m,F,base+24);
   const cw=det3(m)<0;I[base+6]=cw?(I[base+6]|DRAW_FLAG.frontFaceCW):(I[base+6]&~DRAW_FLAG.frontFaceCW);
   const u=s.uniforms,sh=u?.objectSH?.value;if(sh&&sh.length>=40)for(let k=0;k<40;k++)F[base+68+k]=sh[k];
   if(u){F.set(v3(u.objectDirection?.value,[0,0,1]),base+108);F.set(v3(u.objectIntensity?.value,[0,0,0]),base+112);}
   if(s.sortPart&&Number.isFinite(F[base+123])&&!sortPointWorld(object,s.skeleton,s.sortPart,F.subarray(base+120,base+123)))F[base+123]=NaN;
   if(I[base+7]===0)cullSphere(object,s.geometry,s.skeleton,F,base+124);
   // Step 3: the material record is refreshed (same id; a changed record is queued again), so per-tick map transforms (ammo
   // digits), colours and animated parameters reach the host on delta ticks too.
   if(s.material){this.materialExact=I[base+7]!==0;I[base+1]=this.materialId(s.material,u);}
  }
  this.materialExact=false;
  const materialsRequeued=this.pendingMaterials.length;
  let hostPosed=0;
  for(const [skeleton,at] of this.boneBases){const count=skeleton.bones.length;if((at+count)*16>this.bones.length)continue;
   if(this.hostOwnedPoses&&this.workerPoseOf?.(skeleton.bones[0],skeleton)){hostPosed++;continue;}
   if(typeof skeleton.update==='function')skeleton.update();this.bones.set(skeleton.boneMatrices.subarray(0,count*16),at*16);}
  for(let i=0;i<this.cameras.length;i++){const c=this.cameraObjects[i];if(!c?.matrixWorldInverse||!c.projectionMatrix)continue;this.cameras[i].set(c.matrixWorldInverse.elements,0);this.cameras[i].set(c.projectionMatrix.elements,16);}
  this.stats.deltas=(this.stats.deltas||0)+1;this.lastDelta={draws:this.drawCount,hidden,hiddenMain:hiddenMainCount,skeletons:this.boneBases.size,hostPosed,materialsRequeued,cameras:this.cameras.length};return this.lastDelta;
 }
 // base: the packet's byte offset in the shared buffer (a slot of the object region: two presentations can be in flight, each
 // with its own slot; 11-22). limit: the slot's capacity in bytes. The descriptor carries the offset for the host.
 // Streams written through typed-array views must add base (11-22: the skin index and index streams of a geometry sent from
 // slot 1 or the FP region landed at the buffer's start instead: stale indices on the host, invisible or garbage draws).
 // The live particle-rows systems (particle-rows.js liveParticleRowSystems()) for this tick's packet: the systems with rows whose
 // object is visible in the scene (every ancestor visible, as three would draw it), their textures queued like material textures.
 // cameraFor(object): the camera the browser submits that object with (first-person-foreground-pass.js cameraFor: the squished or
 // unsquished foreground camera for first-person roots and their attachments, null for the world camera). A system under a foreground
 // root names that camera's slot in header word 27 (the host draws it in the main view only, under that camera) and loses the soft
 // depth (the browser's foreground pass disables soft particles).
 setParticleSystems(systems,{cameraFor=null}={}){
  const list=this.particleSystems=[],programList=this.programSystems=[],effectList=this.effectSystems=[];let rows=0,programEmitters=0;this.stats.meshParticleRows=0;this.stats.firstPersonParticleSystems=0;this.stats.distortionRows=0;
  if(systems)for(const s of systems){
   if(!s||!s.mesh)continue;const hasRows=s.count>0&&!!s.data?.array&&!!s.world,programs=s.programs?.length?s.programs:null,effect=s.effectProgram?.records?.length?s.effectProgram:null;if(!hasRows&&!programs&&!effect)continue;
   // A program-only system keeps its mesh hidden (no rows for three): its ancestors decide.
   let o=hasRows?s.mesh:s.mesh.parent,visible=false;while(o){if(o.visible===false)break;if(o.isScene){visible=true;break;}o=o.parent;}
   if(!visible)continue;
   const material=s.material,u=material?.userData?.nativeUniforms,source=material?.userData?.nativeParticleSource;
   if(!u||!source){this.skip('particle rows without a native material');continue;}
   const layer=source.layer,options=layer.shaderOptions||[],base=u.nativeBase?.value??null,alpha=u.nativeAlpha?.value??null,palette=u.nativePalette?.value??null;
   const h=new Float32Array(PARTICLE_HEADER_FLOATS);
   h[0]=s.count;h[1]=this.textureId(base);h[2]=this.textureId(alpha);h[3]=this.textureId(palette);
   if(!h[1]){this.skip('particle texture without a file');continue;}
   // Mesh particles (s.oriented): their rows hold the quad's world axes; the host takes the per-pixel lighting normal from those axes, a
   // model's from its vertices, a billboard's from its plane, bent outwards when the particle has curvature (flag curved).
   const oriented=s.oriented===true,model=s.model===true&&!!s.geometry?.index&&!!s.geometry.attributes?.position&&!!s.geometry.attributes?.normal&&!!s.geometry.attributes?.uv;
   if(s.model===true&&!model){this.skip('model particle rows without model geometry');continue;}
   const lit=u.nativeLightingEnabled?.value>.5&&u.nativeLightingSH?.value?.length===40;
   h[4]=layer.blend|0;h[5]=options[0]|0;
   h[6]=(options[5]?PARTICLE_FLAG.softDepth:0)|(options[6]?PARTICLE_FLAG.blackPoint:0)|(lit?PARTICLE_FLAG.lighting:0)|(layer.blend===5?PARTICLE_FLAG.premultiplied:0)|(globalThis.window?.HaloPrototype?.motionBlur!==false?PARTICLE_FLAG.motionBlurAlpha:0)|(base&&base.flipY!==false?PARTICLE_FLAG.flipBase:0)|(alpha&&alpha.flipY!==false?PARTICLE_FLAG.flipAlpha:0)|(palette&&palette.flipY!==false?PARTICLE_FLAG.flipPalette:0)|(oriented?PARTICLE_FLAG.oriented:0)|(model?PARTICLE_FLAG.model|(s.edgeFade?PARTICLE_FLAG.edgeFade:0)|(s.doubleSided===false?PARTICLE_FLAG.singleSided:0):0)|(s.distortion&&(model||!oriented)?PARTICLE_FLAG.distortion:0)|(lit&&(options[3]|0)===1&&!model&&particleCurvature(layer)>0?PARTICLE_FLAG.curved:0)|particleWrap(layer)*PARTICLE_FLAG.wrapBase;
   // A looping effect (a map's steam, a running device) stays in the host's steady picture (NativeRenderer steadyDraw); a shot's or a blast's does not.
   if((s.layer??layer).loopingSystemAge===true||layer.loopingSystemAge===true)h[6]+=PARTICLE_FLAG.lasting;
   h[7]=options[3]|0;
   // Model rows (particle-rows.js ModelRowCollector): the particle model as an object geometry (section 1, queued like a draw's) in word
   // 68 and the layer's near / edge fade vector in 69-72 (the host's ModelVS).
   if(model){h[68]=this.geometryId(s.geometry);for(let i=0;i<4;i++)h[69+i]=num(s.fade?.[i],0);}
   // Sprite rows (not model, not mesh rows): word 69 = the billboard type whose plane the host builds per view from the row's axis
   // (particle-row-layout.js billboardStyle), 71-72 = the edge fade as for models (appearance flag 128: alpha falls as the plane turns
   // edge-on to the eye ray), flag edgeFade.
   else if(!oriented&&Number.isInteger(s.layer?.appearanceFlags)){h[69]=billboardStyle(s.layer);if(s.layer.appearanceFlags&128&&s.layer.edgeRange>0){h[6]+=PARTICLE_FLAG.edgeFade;h[71]=180/(Math.PI*s.layer.edgeRange);h[72]=num(s.layer.edgeCutoff,0)*Math.PI/180;}}
   // Distortion model rows (flag 4096: the bubble shield_sphere shell, a distortion-category particle): words 73-76 = distortion_scale,
   // the sprite corner z / w (spriteBounds[0][2..3], g_sprite.m_corner), whether the base texture is sampled as sRGB (the host re-encodes
   // it to the stored bytes the native warp map reads). The host draws them into its distortion buffer only (DrawDistortion).
   // Sprite distortion rows (impact effects' distortion_ring and the like, native-impact-scene.js spriteDistortion): the same words, plus
   // 77 = the warp map is a signed format stored biased in its PNG, 78 = the shader option (1 distortion, 2 distortion_expensive).
   if((model||!oriented)&&s.distortion){h[73]=num(s.distortion.scale,1);h[74]=num(s.distortion.corner?.[0],2);h[75]=num(s.distortion.corner?.[1],2);h[76]=this.textureSrgb?.get(h[1])?1:0;h[77]=s.distortion.signed?1:0;h[78]=num(s.distortion.option,0);this.stats.distortionRows=(this.stats.distortionRows||0)+s.count;}
   h[8]=num(u.nativeDepthFadeRange?.value,1);const add=u.nativeColorAdd?.value;h[9]=num(add?.x,0);h[10]=num(add?.y,0);h[11]=num(add?.z,0);
   const bt=u.nativeBaseTransform?.value,at=u.nativeAlphaTransform?.value;h[12]=num(bt?.x,1);h[13]=num(bt?.y,1);h[14]=num(bt?.z,0);h[15]=num(bt?.w,0);h[16]=num(at?.x,1);h[17]=num(at?.y,1);h[18]=num(at?.z,0);h[19]=num(at?.w,0);
   h[20]=num(s.origin?.x,0);h[21]=num(s.origin?.y,0);h[22]=num(s.origin?.z,0);h[23]=num(s.biasUnits,0);
   h[24]=num(s.renderOrder??s.mesh.renderOrder,0);const range=u.nativeCameraRange?.value;h[25]=num(range?.x,.025);h[26]=num(range?.y,180);
   if(lit)for(let i=0;i<40;i++)h[28+i]=u.nativeLightingSH.value[i];
   const foreground=cameraFor?.(s.mesh)??null;
   if(foreground){h[27]=this.cameraIndex(foreground);if(!(h[27]>0))continue;h[6]=h[6]&~PARTICLE_FLAG.softDepth;this.stats.firstPersonParticleSystems++;}
   // Word 79: the actor (track id + 1) whose body this system belongs to; a view that hides that actor's body (a tile's
   // hideActors) skips the system. Negative: the main view skips it as well (the main view hides that actor's body). 0 = none.
   if(Number.isInteger(s.hideWithActor)&&s.hideWithActor>=0)h[79]=(s.hideInMain?-1:1)*(s.hideWithActor+1);
   // 1e6 + actor + 1: not skipped; a view in first person on that actor drops the near-camera fade for the system instead
   // (particle_render_hlsl: the fade applies only when !g_render_state.m_first_person; MCC Heretic 5264, the shield burst on the
   // viewed player's own head 0.1 wu from the camera draws at full strength, inside its layers' near cutoff of 0.09-0.10).
   else if(Number.isInteger(s.firstPersonActor)&&s.firstPersonActor>=0)h[79]=1e6+s.firstPersonActor+1;
   // Billboard and oriented rows: the per-row near-camera fade (particle-rows.js near) in row fields 0-1 (unused by the host for these
   // rows); never for a first-person system (g_render_state.m_first_person) or model rows (fields 0-2 = their third column).
   if(programs){programList.push({header:h,programs:programs.slice(),check:hasRows?list.length:-1});programEmitters+=programs.length;}
   if(effect)effectList.push({header:h,effect,check:hasRows?list.length:-1});
   if(!hasRows)continue;
   list.push({header:h,count:s.count,data:s.data.array,world:s.world,near:model?undefined:foreground?null:s.near??null});rows+=s.count;if(oriented)this.stats.meshParticleRows=(this.stats.meshParticleRows||0)+s.count;if(model)this.stats.modelParticleRows=(this.stats.modelParticleRows||0)+s.count;
  }
  this.stats.particleSystems=list.length;this.stats.particleRows=rows;this.stats.programSystems=programList.length;this.stats.effectSystems=effectList.length;this.stats.programEmitters=programEmitters;this.stats.particleOrigins=list.slice(0,16).map(p=>[+p.header[20].toFixed(2),+p.header[21].toFixed(2),+p.header[22].toFixed(2),p.count,p.header[4]]);return list.length;
 }
 setEffectMeshes(list){
  const out=this.effectMeshes=[];let vertices=0,skipped=0;
  if(list)for(const e of list){
   let o=e.root,visible=false;while(o){if(o.visible===false)break;if(o.isScene){visible=true;break;}o=o.parent;}if(!visible)continue;
   const d=e.material?.userData?.nativeEffect;if(!d){skipped++;continue;}
   const g=e.geometry,count=e.vertices||e.program&&!g?e.vertexCount|0:g?Math.min(g.drawRange.count,g.attributes.position?.count??0):0;if(!(count>0))continue;
   // A host-built contrail (native-shot-effects.js CONTRAIL_WORDS record): with a geometry too (check) both go, the counts must agree.
   if(e.program&&g&&count!==(e.vertexCount|0)){skipped++;this.skip('contrail check count');continue;}
   const base=this.textureId(d.base);if(!base){skipped++;this.skip('effect texture without a file');continue;}
   out.push({key:g??e.key,geometry:g,vertices:e.vertices??null,program:e.program??null,count,d,revision:e.revision??geometryRevision(g),base,palette:this.textureId(d.palette)||base,alpha:this.textureId(d.alpha)||base});vertices+=count;
  }
  this.stats.effectMeshes={meshes:out.length,vertices,skipped,held:this.effectSent.size};return out.length;
 }
 // Ids the host reported without vertices (objects reply effectsMissing): their next listing resends the data.
 forgetEffects(ids){const lost=new Set(ids);for(const [key,s] of this.effectSent)if(lost.has(s.id))this.effectSent.delete(key);this.stats.effectsForgotten=(this.stats.effectsForgotten||0)+lost.size;}
 setShadowInputs(block){this.shadowInputs=block&&Array.isArray(block.roots)?block:null;this.stats.shadowInputs=this.shadowInputs?{roots:this.shadowInputs.roots.length,sent:(this.stats.shadowInputs?.sent||0)+1}:{roots:0,sent:this.stats.shadowInputs?.sent||0,none:(this.stats.shadowInputs?.none||0)+1};}
 // 12-08: the block also carries the candidates before selection (native-dynamic-lights.js NativeDynamicLights.candidates, at most
 // SIMPLE_LIGHT_CANDIDATES), the light budget, the main view's first-person track and the view intensity scale: the host selects
 // and packs the lights per view (each multi-view tile has its own eye, field of view and first-person track). Before, every
 // tile drew the main camera's selection.
 setSimpleLights(block){
  if(!(block&&block.data?.length>=160)){this.simpleLights={count:0,data:null,candidates:null};return;}
  const usable=globalThis.window?.HaloPrototype?.viewLights!==false&&Array.isArray(block.candidates)&&Number.isInteger(block.budget)?block.candidates.filter(c=>c?.position?.length===3&&c.forward?.length===3&&c.color?.length===3):null;
  this.simpleLights={count:Math.min(8,block.count|0),data:block.data,candidates:usable&&usable.length<=SIMPLE_LIGHT_CANDIDATES?usable:null,budget:block.budget|0,firstPersonTrackId:block.firstPersonTrackId,scale:Number.isFinite(block.viewIntensityScale)?block.viewIntensityScale:1};
 }
 write(buffer,limit=null,base=0){
  // The buffer comes from another realm (the page's or the parent frame's library.js), so no instanceof: duck-typed.
  if(!buffer||typeof buffer.byteLength!=='number'||typeof buffer.slice!=='function'||buffer.buffer)return null;
  if(!Number.isInteger(base)||base<0||base%16||base>=buffer.byteLength)return null;
  const capacity=Number.isInteger(limit)?Math.min(limit,buffer.byteLength-base):buffer.byteLength-base;if(capacity<HEADER_BYTES+DRAW_WORDS*4*4)return null;
  const u32=new Uint32Array(buffer,base,capacity>>2),f32=new Float32Array(buffer,base,capacity>>2),u8=new Uint8Array(buffer,base,capacity);this.views={u32,f32,u8,i32:new Int32Array(buffer,base,capacity>>2),f64:new Float64Array(buffer,base,capacity>>3)};
  const sections=[];let at=HEADER_BYTES;
  const R=this.retain,sendRetained=R.revision!==R.sentRevision||(this.reset&&R.sentRevision!==-1),retainedBytes=sendRetained?R.count*DRAW_WORDS*16:0;
  const drawBytes=this.drawCount*DRAW_WORDS*16,boneBytes=pad16(this.boneCount*64),cameraBytes=this.cameras.length*128;
  // Phase 5 step 1: rig records (once) and the picture's pose records (every packet). A reset resends the rigs of the picture's
  // skeletons and every chain rig (rig pictures are re-sent by the page after a reset, re-registering their rigs).
  if(this.reset){this.rigsSent.clear();this.pendingRigs=[...this.rigIds].filter(([s])=>this.boneBases.has(s)).map(([skeleton,id])=>({skeleton,id}));for(const [skeleton,id] of this.chainRigIds)this.pendingRigs.push({skeleton,id});}
  const rigRecords=this.pendingRigs.map(e=>rigRecord(e.skeleton,e.id,this.rigParents.get(e.id)??null)),allPoseRecords=this.skipPoseRecords?[]:this.poseRecords(),poseRecordsNow=allPoseRecords.filter(r=>r.kind!==8),trsRecordsNow=[...allPoseRecords.filter(r=>r.kind===8),...(this.extraTrsRecords??[])];
  const rigBytes=rigRecords.reduce((n,r)=>n+r.length*4,0),poseBytes=poseRecordsNow.reduce((n,r)=>n+r.length*4,0),trsBytes=trsRecordsNow.reduce((n,r)=>n+r.length*4,0);
  // Particle rows: reserved like the draws (a tick's rows ride with its draws).
  let particleSystems=this.particleSystems;this.particleSystems=null;let particleBytes=particleSystems?.reduce((n,p)=>n+PARTICLE_HEADER_FLOATS*4+p.count*PARTICLE_ROW_FLOATS*4,0)||0;
  // Over the quarter: the systems that fit stay (list order, a system is kept whole); only the remainder is dropped.
  if(particleBytes>capacity/4){this.skip('particles over capacity');const kept=[];particleBytes=0;for(const p of particleSystems){const n=PARTICLE_HEADER_FLOATS*4+p.count*PARTICLE_ROW_FLOATS*4;if(particleBytes+n>capacity/4)continue;kept.push(p);particleBytes+=n;}particleSystems=kept.length?kept:null;}
  const lightCandidates=this.simpleLights?.candidates??null,lightBytes=this.simpleLights?(SIMPLE_LIGHTS_FLOATS+(lightCandidates?4+lightCandidates.length*20:0))*4:0;
  const shadowInputs=this.shadowInputs;this.shadowInputs=null;const shadowBytes=shadowInputs?(SHADOW_HEADER_WORDS+shadowInputs.roots.reduce((n,r)=>n+SHADOW_ROOT_WORDS+r.spheres.length*SHADOW_SPHERE_WORDS,0))*4:0;
  // Effect meshes: a header each, the vertices of meshes the host does not hold at this revision.
  const effects=this.effectMeshes;this.effectMeshes=null;if(this.reset)this.effectSent.clear();let effectBytes=0;
  if(effects){for(const e of effects){const s=this.effectSent.get(e.key);e.send=!s||s.revision!==e.revision;e.id=s?.id??this.nextEffect++;effectBytes+=EFFECT_HEADER_FLOATS*4+(e.send?effectDataBytes(e):0);}}
  // + room for the lighting sections written last (strings, blobs, material lighting, roots: writeLighting defers ALL of them when
  // they do not fit, and a frame without its roots section has no lit roots). Geometry filled the packet to the byte before (12-08).
  const reserve=retainedBytes+drawBytes+boneBytes+cameraBytes+rigBytes+poseBytes+trsBytes+particleBytes+lightBytes+shadowBytes+effectBytes+Math.min(256<<10,capacity>>4);
  // Geometries.
  let geometries=0;const geometryStart=at;
  while(this.pendingGeometries.length){
   const {id,geometry,update}=this.pendingGeometries[0];const vertexCount=geometry.attributes.position.count,indexCount=geometry.index.count,bytes=update?geometryUpdateBytes(vertexCount):geometryRecordBytes(vertexCount,indexCount);
   // A geometry that can never fit (alone in an empty buffer) is dropped; one that merely does not fit this packet waits.
   if(HEADER_BYTES+bytes>capacity){this.skip('geometry larger than the shared buffer');this.pendingGeometries.shift();continue;}
   if(at+bytes+reserve>capacity){this.stats.deferred++;break;}
   this.pendingGeometries.shift();
   const a=geometry.attributes,skin=!!(a.skinIndex&&a.skinWeight),tangents=!!(a.nativeTangent&&a.nativeBinormal),prt=!!(a.nativePrtA&&a.nativePrtB&&a.nativePrtC);
   u32.set([id,vertexCount,indexCount,(a.uv?1:0)|(skin?2:0)|(tangents?4:0)|(prt?8:0)|(update?GEOMETRY_FLAG.update:0),bytes,0,0,0],at/4);let p=at+32;
   const put=(array,components,Type,bytesPer)=>{const length=vertexCount*components;if(array&&array.length>=length){if(Type===Float32Array)f32.set(array.length===length?array:array.subarray(0,length),p/4);else{const view=new Type(buffer,base+p,length);view.set(array.length===length?array:array.subarray(0,length));}}else{u8.fill(0,p,p+length*bytesPer);}p+=pad16(length*bytesPer);};
   // attributeStream: an interleaved attribute's `.array` is the whole interleaved buffer, not its own values. Equipment parts keep
   // position / normal / uv in one stride-8 buffer (equipment-scene.js), and written as they were their first 3n floats went out as
   // positions: the bubble shield's generator and shell drawn as an exploded mesh (11-27, "spiky ball").
   put(attributeStream(a.position,3),3,Float32Array,4);put(attributeStream(a.normal,3),3,Float32Array,4);
   if(!update){put(attributeStream(a.uv,2),2,Float32Array,4);put(skin?attributeStream(a.skinIndex,4):null,4,Uint16Array,2);put(skin?attributeStream(a.skinWeight,4):null,4,Float32Array,4);
    put(tangents?attributeStream(a.nativeTangent,3):null,3,Float32Array,4);put(tangents?attributeStream(a.nativeBinormal,3):null,3,Float32Array,4);}
   put(prt?attributeStream(a.nativePrtA,4):null,4,Float32Array,4);put(prt?attributeStream(a.nativePrtB,4):null,4,Float32Array,4);put(prt?attributeStream(a.nativePrtC,4):null,4,Float32Array,4);
   if(update)this.stats.geometryUpdates=(this.stats.geometryUpdates||0)+1;else{this.geometriesWritten.add(id);const index=geometry.index.array;const view=new Uint32Array(buffer,base+p,indexCount);if(index instanceof Uint32Array)view.set(index.length===indexCount?index:index.subarray(0,indexCount));else for(let k=0;k<indexCount;k++)view[k]=index[k];p+=pad16(indexCount*4);}
   at+=bytes;geometries++;
  }
  if(geometries)sections.push({type:SECTION.geometry,offset:geometryStart,bytes:at-geometryStart,count:geometries});
  // Materials.
  let materials=0;const materialStart=at;
  while(this.pendingMaterials.length&&at+MATERIAL_WORDS*16+reserve<=capacity){const record=this.pendingMaterials.shift();f32.set(record,at/4);at+=MATERIAL_WORDS*16;materials++;}
  if(materials)sections.push({type:SECTION.material,offset:materialStart,bytes:at-materialStart,count:materials});
  if(this.pendingMaterials.length)this.stats.deferred++;
  // Draws and bones.
  if(sendRetained&&at+retainedBytes<=capacity){if(R.count)f32.set(R.rows.subarray(0,R.count*DRAW_WORDS*4),at/4);sections.push({type:SECTION.retained,offset:at,bytes:retainedBytes,count:R.count});at+=retainedBytes;R.sentRevision=R.revision;R.stats.resent++;}
  else if(sendRetained)this.skip('retained rows over capacity');
  if((this.drawCount||R.count)&&at+drawBytes<=capacity){if(this.drawCount)f32.set(this.draws.subarray(0,this.drawCount*DRAW_WORDS*4),at/4);sections.push({type:SECTION.draws,offset:at,bytes:drawBytes,count:this.drawCount});at+=drawBytes;}
  if(this.boneCount&&at+boneBytes<=capacity){f32.set(this.bones.subarray(0,this.boneCount*16),at/4);sections.push({type:SECTION.bones,offset:at,bytes:boneBytes,count:this.boneCount});at+=boneBytes;}
  if(this.cameras.length&&at+cameraBytes<=capacity){const cameraStart=at;for(const c of this.cameras){f32.set(c,at/4);at+=128;}sections.push({type:SECTION.cameras,offset:cameraStart,bytes:cameraBytes,count:this.cameras.length});}
  if(rigRecords.length&&at+rigBytes<=capacity){const start=at;for(let i=0;i<rigRecords.length;i++){f32.set(rigRecords[i],at/4);at+=rigRecords[i].length*4;this.rigsSent.add(this.pendingRigs[i].id);}this.pendingRigs=[];sections.push({type:SECTION.rigs,offset:start,bytes:rigBytes,count:rigRecords.length});}
  if(poseRecordsNow.length&&at+poseBytes<=capacity){const start=at;for(const r of poseRecordsNow){f32.set(r,at/4);at+=r.length*4;}sections.push({type:SECTION.poses,offset:start,bytes:poseBytes,count:poseRecordsNow.length});}
  if(trsRecordsNow.length&&at+trsBytes<=capacity){const start=at;for(const r of trsRecordsNow){f32.set(r,at/4);at+=r.length*4;}sections.push({type:SECTION.posesTrs,offset:start,bytes:trsBytes,count:trsRecordsNow.length});}
  let particlesWritten=0;
  if(particleBytes&&at+particleBytes<=capacity){const start=at;for(const p of particleSystems){f32.set(p.header,at/4);at+=PARTICLE_HEADER_FLOATS*4;const d=p.data,w=p.world;for(let i=0;i<p.count;i++){const o=at/4;f32.set(d.subarray(i*33,i*33+33),o);if(p.near!==undefined){f32[o]=p.near?p.near[i*2]:0;f32[o+1]=p.near?p.near[i*2+1]:0;}f32[o+33]=w[i*3];f32[o+34]=w[i*3+1];f32[o+35]=w[i*3+2];at+=PARTICLE_ROW_FLOATS*4;}particlesWritten++;}sections.push({type:SECTION.particles,offset:start,bytes:at-start,count:particlesWritten});}
  else if(particleBytes)this.skip('particles over capacity');
  {const P=this.programSystems||[],E=this.effectSystems||[];this.programSystems=null;this.effectSystems=null;if(this.reset){programsSent.clear();birthsSent.clear();}programPacket++;
   if(programPacket%300===0)for(const [uid,seen] of birthsSent)if(programPacket-seen>600)birthsSent.delete(uid);
   if(P.length||E.length){const defs=[],seen=new Set(),births=[],queued=new Set();
    const addDef=(layer,json)=>{const id=programLayerId(layer);if(programsSent.has(id)||seen.has(id))return;seen.add(id);defs.push({id,bytes:new TextEncoder().encode(json())});};
    for(const p of P)for(const e of p.programs)addDef(e.layer,()=>programLayerJson(e.layer));
    for(const p of E){p.id=programJsonId(p.effect.json);if(!programsSent.has(p.id)&&!seen.has(p.id)){seen.add(p.id);defs.push({id:p.id,bytes:new TextEncoder().encode(p.effect.json)});}for(const r of p.effect.records)if(!birthsSent.has(r.uid)&&!queued.has(r.uid)){queued.add(r.uid);births.push(r);}}
    let bytes=8;for(const d of defs)bytes+=8+((d.bytes.length+3)&~3);for(const p of P)bytes+=328+p.programs.length*PROGRAM_EMITTER_BYTES;
    bytes+=8+births.length*(8+BIRTH_WORDS*8);for(const p of E)bytes+=EFFECT_SYSTEM_BYTES+p.effect.records.length*16;bytes=(bytes+15)&~15;
    if(at+bytes<=capacity){const start=at,dv=new DataView(buffer,base+at,bytes);let q=0;dv.setUint32(q,defs.length,true);q+=4;
     for(const d of defs){dv.setUint32(q,d.id,true);dv.setUint32(q+4,d.bytes.length,true);q+=8;u8.set(d.bytes,at+q);q+=(d.bytes.length+3)&~3;programsSent.add(d.id);}
     dv.setUint32(q,P.length,true);q+=4;
     for(const p of P){for(let i=0;i<80;i++)dv.setFloat32(q+i*4,p.header[i],true);q+=320;dv.setUint32(q,p.programs.length,true);dv.setInt32(q+4,p.check,true);q+=8;
      for(const e of p.programs){dv.setUint32(q,programLayerId(e.layer),true);dv.setUint32(q+4,e.seed>>>0,true);dv.setFloat64(q+8,e.age,true);dv.setFloat64(q+16,e.clock,true);dv.setFloat64(q+24,e.start,true);dv.setFloat64(q+32,e.end,true);for(let i=0;i<16;i++)dv.setFloat64(q+40+i*8,e.matrix[i],true);dv.setFloat64(q+168,e.share??1,true);q+=PROGRAM_EMITTER_BYTES;}}
     dv.setUint32(q,births.length,true);q+=4;
     for(const r of births){dv.setUint32(q,r.uid,true);dv.setUint32(q+4,0,true);q+=8;for(let i=0;i<BIRTH_WORDS;i++)dv.setFloat64(q+i*8,r.words[i],true);q+=BIRTH_WORDS*8;}
     dv.setUint32(q,E.length,true);q+=4;
     for(const p of E){const x=p.effect;for(let i=0;i<80;i++)dv.setFloat32(q+i*4,p.header[i],true);dv.setInt32(q+320,p.check,true);dv.setUint32(q+324,p.id,true);dv.setUint32(q+328,x.records.length,true);dv.setUint32(q+332,0,true);
      dv.setFloat64(q+336,x.clock,true);dv.setFloat64(q+344,x.inputs1,true);for(let i=0;i<16;i++)dv.setFloat64(q+352+i*8,x.group[i],true);
      // Local frame (words 480..591): has frame, has basis, origin, basis rows.
      const fr=x.frame||null;dv.setFloat64(q+480,fr?1:0,true);dv.setFloat64(q+488,fr?.basis?1:0,true);for(let i=0;i<3;i++)dv.setFloat64(q+496+i*8,fr?fr.origin[i]:0,true);for(let i=0;i<9;i++)dv.setFloat64(q+520+i*8,fr?.basis?fr.basis[i]:0,true);q+=EFFECT_SYSTEM_BYTES;
      for(let k=0;k<x.records.length;k++){const r=x.records[k];dv.setUint32(q,r.uid,true);dv.setUint32(q+4,0,true);dv.setFloat64(q+8,x.ages[k],true);q+=16;birthsSent.set(r.uid,programPacket);}}
     at+=bytes;sections.push({type:SECTION.programs,offset:start,bytes,count:P.length+E.length});this.stats.programDefinitionsSent=(this.stats.programDefinitionsSent||0)+defs.length;this.stats.effectBirthsSent=(this.stats.effectBirthsSent||0)+births.length;}
    else this.skip('particle programs over capacity');}}
  if(lightBytes&&at+lightBytes<=capacity){const l=this.simpleLights;u32.set([l.count,0,0,0],at/4);if(l.count)f32.set(l.data.subarray(0,l.count*20),at/4+4);
   // Candidates (words 1-3 of the header: count + 1, budget, main first-person track + 2 with 0 unknown and 1 none), then
   // {scale, 0, 0, 0} and 20 floats per candidate: position, radius, colour, flags, parent track (-2 unknown, -1 none), near, far,
   // transition, forward, diffusion, maximum distance, field of view, smoothness, spherical.
   if(lightCandidates){const fp=l.firstPersonTrackId;u32[at/4+1]=lightCandidates.length+1;u32[at/4+2]=l.budget;u32[at/4+3]=fp===undefined?0:fp===null?1:(fp|0)+2;let o=at/4+SIMPLE_LIGHTS_FLOATS;f32[o]=l.scale;f32[o+1]=f32[o+2]=f32[o+3]=0;o+=4;
    for(const c of lightCandidates){const p=c.parentTrackId;f32[o]=c.position[0];f32[o+1]=c.position[1];f32[o+2]=c.position[2];f32[o+3]=num(c.radius,0);f32[o+4]=c.color[0];f32[o+5]=c.color[1];f32[o+6]=c.color[2];f32[o+7]=c.flags|0;f32[o+8]=p===undefined?-2:p===null?-1:p|0;f32[o+9]=c.near|0;f32[o+10]=c.far|0;f32[o+11]=c.transition|0;f32[o+12]=c.forward[0];f32[o+13]=c.forward[1];f32[o+14]=c.forward[2];f32[o+15]=num(c.diffusion,0);f32[o+16]=num(c.maximumDistance,0);f32[o+17]=num(c.fieldOfView,0);f32[o+18]=num(c.smoothness,1);f32[o+19]=num(c.spherical,0);o+=20;}}
   sections.push({type:SECTION.simpleLights,offset:at,bytes:lightBytes,count:l.count});at+=lightBytes;}
  if(shadowBytes&&at+shadowBytes<=capacity){const start=at,S=shadowInputs,c=S.controls,i32=this.views.i32;const h=at/4;u32.fill(0,h,h+SHADOW_HEADER_WORDS);
   i32[h]=S.roots.length;i32[h+1]=(S.special?1:0)|(S.fpDraw?2:0)|(S.fpExcluded?4:0)|(Number.isFinite(c.objectFadeModifier)?8:0);i32[h+2]=c.budget|0;f32[h+3]=c.sizeScale;f32[h+4]=Number.isFinite(c.objectFadeModifier)?c.objectFadeModifier:0;f32[h+5]=S.viewScale;i32[h+6]=S.fpRootIndex;f32[h+7]=S.fpAlpha;f32[h+8]=S.forward[0];f32[h+9]=S.forward[1];f32[h+10]=S.forward[2];
   if(S.atmosphere?.length===28)f32.set(S.atmosphere,h+16);at+=SHADOW_HEADER_WORDS*4;
   for(const r of S.roots){const o=at/4;i32[o]=r.index;i32[o+1]=(r.eligible?1:0)|(r.hasLod?2:0)|(r.lodExport?4:0);i32[o+2]=r.type|0;f32[o+3]=r.camo;f32[o+4]=r.scale;for(let k=0;k<4;k++)f32[o+5+k]=num(r.modelLod[k],0);i32[o+9]=r.spheres.length;i32[o+10]=0;i32[o+11]=0;at+=SHADOW_ROOT_WORDS*4;
    for(const s of r.spheres){const q=at/4;f32[q]=s.center[0];f32[q+1]=s.center[1];f32[q+2]=s.center[2];f32[q+3]=s.radius;i32[q+4]=s.firstChild;i32[q+5]=s.nextSibling;i32[q+6]=0;i32[q+7]=0;at+=SHADOW_SPHERE_WORDS*4;}}
   sections.push({type:SECTION.shadows,offset:start,bytes:at-start,count:S.roots.length});}
  else if(shadowBytes)this.skip('shadow inputs over capacity');
  if(effects){const start=at,live=new Map();let listed=0;
   for(const e of effects){const need=EFFECT_HEADER_FLOATS*4+(e.send?effectDataBytes(e):0);
    if(at+need>capacity){this.skip('effect mesh over capacity');continue;}
    const h=at/4,d=e.d,u=d.uniforms,factor=f=>Number.isInteger(f)&&f>=200&&f<=209?f-199:0,src=factor(d.src),dst=factor(d.dst);f32.fill(0,h,h+EFFECT_HEADER_FLOATS);
    f32[h]=e.id;f32[h+1]=e.count;f32[h+2]=!e.send?0:!e.program?1:e.geometry||e.vertices?3:2;f32[h+29]=e.program?e.program.length:0;f32[h+3]=d.kind;f32[h+4]=e.base;f32[h+5]=e.palette;f32[h+6]=e.alpha;f32[h+7]=d.albedo|0;
    f32[h+8]=(d.blackPoint?EFFECT_FLAG.blackPoint:0)|(d.tinting?EFFECT_FLAG.tinting:0)|(d.lit?EFFECT_FLAG.lit:0)|(d.premultiplied?EFFECT_FLAG.premultiplied:0)|(d.base&&d.base.flipY!==false?EFFECT_FLAG.flipBase:0)|(d.palette&&d.palette.flipY!==false?EFFECT_FLAG.flipPalette:0)|(d.alpha&&d.alpha.flipY!==false?EFFECT_FLAG.flipAlpha:0)|(d.base?.wrapS===1000?EFFECT_FLAG.wrapBase:0)|(d.alpha?.wrapS===1000?EFFECT_FLAG.wrapAlpha:0)|(d.polygonOffset?EFFECT_FLAG.polygonOffset:0)|(d.twoPass?EFFECT_FLAG.twoPass:0)|(d.viewRibbon?EFFECT_FLAG.viewRibbon:0)|(d.viewVolume?EFFECT_FLAG.viewVolume:0);
    f32[h+9]=d.fadeMode|0;f32[h+10]=d.contract|0;f32[h+11]=d.side|0;f32[h+12]=src;f32[h+13]=dst;f32[h+14]=d.srcAlpha==null?src:factor(d.srcAlpha);f32[h+15]=d.dstAlpha==null?dst:factor(d.dstAlpha);
    f32[h+16]=num(u?.paletteV,0);f32[h+17]=num(u?.blackPoint,0);f32[h+18]=num(d.intensity,1);f32[h+19]=num(d.modulation,0);f32[h+20]=num(d.tint?.[0],1);f32[h+21]=num(d.tint?.[1],1);f32[h+22]=num(d.tint?.[2],1);f32[h+23]=num(d.renderOrder,0);f32[h+24]=num(d.distanceFade?.[0],0);f32[h+25]=num(d.distanceFade?.[1],0);f32[h+26]=num(d.edgeFade?.[0],0);f32[h+27]=num(d.edgeFade?.[1],0);f32[h+28]=d.edgeFade?num(d.edgeFade[2],0):0;
    at+=EFFECT_HEADER_FLOATS*4;
    if(e.send){if(e.vertices){f32.set(e.vertices.subarray(0,e.count*EFFECT_VERTEX_FLOATS),at/4);at+=e.count*EFFECT_VERTEX_FLOATS*4;}else if(e.geometry){fillEffectVertices(e.geometry,e.count,f32,at/4);at+=e.count*EFFECT_VERTEX_FLOATS*4;}
     if(e.program){const p=e.program;u8.set(new Uint8Array(p.buffer,p.byteOffset,p.length*8),at);at+=p.length*8;this.stats.contrailRecords=(this.stats.contrailRecords||0)+1;}}
    live.set(e.key,{id:e.id,revision:e.revision});listed++;}
   this.effectSent=live;sections.push({type:SECTION.effects,offset:start,bytes:at-start,count:listed});this.stats.effectsListed=listed;}
  if(this.hostLighting){if(this.reset){this.stringsPending=this.stringList.map((_,i)=>i+1);this.blobsPending=this.blobList.map(b=>b.id);for(const id of this.materialLightingSent)if(!this.materialLightingPending.includes(id))this.materialLightingPending.push(id);this.materialLightingSent.clear();}
   if(this.lighting?.queries){const P=globalThis.HaloNativeFunctions;const periodic=P?.periodicTableBytes?.(),transition=P?.transitionTableBytes?.();if(periodic)this.blobId('periodic',BLOB_KIND.periodic,periodic);if(transition)this.blobId('transition',BLOB_KIND.transition,transition);}
   try{at=this.writeLightingSections(buffer,at,capacity,sections);}catch(error){this.stats.lightingSectionError=String(error?.message||error);}}
  const textures=this.pendingTextures.splice(0);
  if(!sections.length&&!textures.length)return null;
  u32.set([NVO_MAGIC,NVO_VERSION,sections.length,at,this.drawCount,this.boneCount,geometries,materials],0);
  for(let k=0;k<SECTION_SLOTS;k++){const s=sections[k];u32.set(s?[s.type,s.offset,s.bytes,s.count]:[0,0,0,0],8+k*4);}
  const reset=this.reset;this.reset=false;this.stats.packets++;this.stats.bytesWritten+=at;
  return {offset:base,bytes:at,sections,textures,reset,draws:this.drawCount,bones:this.boneCount,cameras:this.cameras.length,particles:particlesWritten,hostLighting:this.hostLighting,roots:this.hostLighting?this.rootList.length:0};
 }
 // Rig pictures (11-23): a pose packet, the per-tick companion of the tracks' pictures the host holds. No draws or bones of its
 // own: the cameras (the world camera, then a squished / unsquished pair per track in `tracks` order), the TRS records (one per
 // posed rig, header word 3 = the track), the lighting roots (explicit entries, ids global for the tick: a track's roots at its
 // picture-local ids offset by the preceding tracks' root counts, as the host offsets the rows' root ids), and whatever
 // geometries, materials and textures are pending. The host composes its drawn first-person frame from the pictures and this.
 writePose(buffer,limit,base,{cameras,records,roots}){
  this.drawCount=0;this.boneCount=0;this.sources.length=0;this.boneBases=new Map();this.cameraObjects.length=0;this.cameraIndices.clear();this.cameras.length=0;
  for(const c of cameras)this.cameraIndex(c);
  this.rootEntries=roots;this.extraTrsRecords=records;this.particleSystems=null;const keptLights=this.simpleLights;this.simpleLights=null;const keptShadows=this.shadowInputs;this.shadowInputs=null;const keptEffects=this.effectMeshes;this.effectMeshes=null;
  try{return this.write(buffer,limit,base);}finally{this.rootEntries=null;this.extraTrsRecords=null;this.simpleLights=keptLights;this.shadowInputs=keptShadows;this.effectMeshes=keptEffects;}
 }
 snapshot(){return {...this.stats,trsSelfCheck:this.stats.trsSelfCheck??null,lastDelta:this.lastDelta??null,retained:{objects:this.retain.objects.size,rows:this.retain.count,revision:this.retain.revision,sent:this.retain.sentRevision,watch:this.retain.watch.size,last:this.retain.lastFilter??null,...this.retain.stats},drawCount:this.drawCount,boneCount:this.boneCount,cameras:this.cameras.length,open:this.open,pendingGeometries:this.pendingGeometries.length,pendingMaterials:this.pendingMaterials.length,textures:this.textureRecords.length};}
}
// Phase 5 step 1. Rig record of a three Skeleton: per bone its parent's index among the skeleton's bones (-1 for a root
// bone, whose parent is the rig root) and its inverse bind matrix. Ints are stored as floats (exact below 2^24).
export function rigRecord(skeleton,id,parents=null){
 const bones=skeleton.bones,n=bones.length,r=new Float32Array(RIG_HEADER_WORDS+n*RIG_BONE_WORDS);
 r[0]=id;r[1]=n;r[2]=r.length*4;r[3]=0;
 for(let i=0;i<n;i++){const at=RIG_HEADER_WORDS+i*RIG_BONE_WORDS;const parent=parents?(Number.isInteger(parents[i])?parents[i]:-1):bones[i].parent&&bones[i].matrixAutoUpdate!==false?bones.indexOf(bones[i].parent):-1;r[at]=parent;r[at+1]=0;r[at+2]=0;r[at+3]=0;const inv=skeleton.boneInverses?.[i]?.elements;if(inv)for(let k=0;k<16;k++)r[at+4+k]=inv[k];else{for(let k=0;k<4;k++)r[at+4+k*5]=1;}}
 return r;
}
// Pose record: an identity root, then per bone its local matrix (three's bone.matrix) or, for a root bone, its world matrix; all
// current after the world-matrix update of the tick.
export function poseRecord(skeleton,id,base){
 const bones=skeleton.bones,n=bones.length,r=new Float32Array(POSE_HEADER_WORDS+16+n*16);
 r[0]=id;r[1]=base;r[2]=n;r[3]=0;
 // A rig can have several root bones with different parents (bones hung from attachment nodes), so the record's root is the
 // identity and a root bone carries its world matrix; a child bone carries its local matrix (three's bone.matrix).
 for(let k=0;k<4;k++)r[4+k*5]=1;
 for(let i=0;i<n;i++){const b=bones[i],rootBone=!b.parent||b.matrixAutoUpdate===false||bones.indexOf(b.parent)<0,m=rootBone?b.matrixWorld?.elements:b.matrix?.elements;const at=20+i*16;if(m)for(let k=0;k<16;k++)r[at+k]=m[k];else for(let k=0;k<4;k++)r[at+k*5]=1;}
 return r;
}
// Step 2: the worker's transform array as a pose record (rig root TRS + bone local TRS, the root's parent world matrix).
// track (rig pictures): the header's 4th word, the track whose picture the record poses (0 for the presentation's picture).
export function poseTrsRecord(skeleton,id,base,transforms,rootParentElements,track=0){
 const n=Number.isInteger(skeleton)?skeleton:skeleton.bones.length,r=new Float32Array(POSE_HEADER_WORDS+16+(n+1)*TRS_STRIDE);
 r[0]=id;r[1]=base;r[2]=n;r[3]=track;
 if(rootParentElements)for(let k=0;k<16;k++)r[4+k]=rootParentElements[k];else for(let k=0;k<4;k++)r[4+k*5]=1;
 r.set(transforms.subarray?transforms.subarray(0,(n+1)*TRS_STRIDE):transforms.slice(0,(n+1)*TRS_STRIDE),20);
 return r;
}
// three's Matrix4.compose (position, quaternion, scale) into a column-major 16-float array.
export function composeTrs(t,k,out=new Float32Array(16)){
 const x=t[k+3],y=t[k+4],z=t[k+5],w=t[k+6],sx=t[k+7],sy=t[k+8],sz=t[k+9];
 const x2=x+x,y2=y+y,z2=z+z,xx=x*x2,xy=x*y2,xz=x*z2,yy=y*y2,yz=y*z2,zz=z*z2,wx=w*x2,wy=w*y2,wz=w*z2;
 out[0]=(1-(yy+zz))*sx;out[1]=(xy+wz)*sx;out[2]=(xz-wy)*sx;out[3]=0;
 out[4]=(xy-wz)*sy;out[5]=(1-(xx+zz))*sy;out[6]=(yz+wx)*sy;out[7]=0;
 out[8]=(xz+wy)*sz;out[9]=(yz-wx)*sz;out[10]=(1-(xx+yy))*sz;out[11]=0;
 out[12]=t[k];out[13]=t[k+1];out[14]=t[k+2];out[15]=1;return out;
}
// The host's evaluation of a TRS record (NativeRenderer.cs section 8): rootWorld = rootParent x compose(root), a root bone =
// rootWorld x compose(bone), a child = world[parent] x compose(bone); then world x inverse bind.
export function evaluatePosesTrs(rig,record){
 const n=rig[1]|0,world=new Array(n),out=new Float32Array(n*16),mul=(a,b)=>{const c=new Float32Array(16);for(let col=0;col<4;col++)for(let row=0;row<4;row++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+row]*b[col*4+k];c[col*4+row]=s;}return c;};
 const rootWorld=mul(record.subarray(4,20),composeTrs(record,20));
 for(let pass=0;pass<2;pass++)for(let i=0;i<n;i++){const parent=rig[RIG_HEADER_WORDS+i*RIG_BONE_WORDS]|0;const p=parent<0?rootWorld:world[parent];if(!p)continue;world[i]=mul(p,composeTrs(record,20+(i+1)*TRS_STRIDE));}
 for(let i=0;i<n;i++){const inv=rig.subarray(RIG_HEADER_WORDS+i*RIG_BONE_WORDS+4,RIG_HEADER_WORDS+i*RIG_BONE_WORDS+20);out.set(mul(world[i]??rootWorld,inv),i*16);}
 return out;
}
// Rig pictures (11-23). The TRS array of a rig as the sim worker ships one (actor-pose-host.js TRANSFORM_STRIDE): the root's
// position, quaternion and scale, then each bone's local terms, (bones + 1) x 10 floats.
export function rigTransforms(root,bones,out=null){
 const n=bones.length,t=out&&out.length>=(n+1)*TRS_STRIDE?out:new Float32Array((n+1)*TRS_STRIDE);
 const put=(o,k)=>{const p=o.position,q=o.quaternion,s=o.scale;t[k]=p.x;t[k+1]=p.y;t[k+2]=p.z;t[k+3]=q.x;t[k+4]=q.y;t[k+5]=q.z;t[k+6]=q.w;t[k+7]=s.x;t[k+8]=s.y;t[k+9]=s.z;};
 put(root,0);for(let i=0;i<n;i++)put(bones[i],(i+1)*TRS_STRIDE);return t;
}
// three's Matrix4.invert for a column-major 16-float array (the host's Invert4); a singular matrix gives the identity.
export function invert4(m,out=new Float32Array(16)){
 const n11=m[0],n21=m[1],n31=m[2],n41=m[3],n12=m[4],n22=m[5],n32=m[6],n42=m[7],n13=m[8],n23=m[9],n33=m[10],n43=m[11],n14=m[12],n24=m[13],n34=m[14],n44=m[15];
 const t11=n23*n34*n42-n24*n33*n42+n24*n32*n43-n22*n34*n43-n23*n32*n44+n22*n33*n44,t12=n14*n33*n42-n13*n34*n42-n14*n32*n43+n12*n34*n43+n13*n32*n44-n12*n33*n44,t13=n13*n24*n42-n14*n23*n42+n14*n22*n43-n12*n24*n43-n13*n22*n44+n12*n23*n44,t14=n14*n23*n32-n13*n24*n32-n14*n22*n33+n12*n24*n33+n13*n22*n34-n12*n23*n34;
 const det=n11*t11+n21*t12+n31*t13+n41*t14;
 if(det===0){out.fill(0);out[0]=out[5]=out[10]=out[15]=1;return out;}
 const d=1/det;
 out[0]=t11*d;out[1]=(n24*n33*n41-n23*n34*n41-n24*n31*n43+n21*n34*n43+n23*n31*n44-n21*n33*n44)*d;out[2]=(n22*n34*n41-n24*n32*n41+n24*n31*n42-n21*n34*n42-n22*n31*n44+n21*n32*n44)*d;out[3]=(n23*n32*n41-n22*n33*n41-n23*n31*n42+n21*n33*n42+n22*n31*n43-n21*n32*n43)*d;
 out[4]=t12*d;out[5]=(n13*n34*n41-n14*n33*n41+n14*n31*n43-n11*n34*n43-n13*n31*n44+n11*n33*n44)*d;out[6]=(n14*n32*n41-n12*n34*n41-n14*n31*n42+n11*n34*n42+n12*n31*n44-n11*n32*n44)*d;out[7]=(n12*n33*n41-n13*n32*n41+n13*n31*n42-n11*n33*n42-n12*n31*n43+n11*n32*n43)*d;
 out[8]=t13*d;out[9]=(n14*n23*n41-n13*n24*n41-n14*n21*n43+n11*n24*n43+n13*n21*n44-n11*n23*n44)*d;out[10]=(n12*n24*n41-n14*n22*n41+n14*n21*n42-n11*n24*n42-n12*n21*n44+n11*n22*n44)*d;out[11]=(n13*n22*n41-n12*n23*n41-n13*n21*n42+n11*n23*n42+n12*n21*n43-n11*n22*n43)*d;
 out[12]=t14*d;out[13]=(n13*n24*n31-n14*n23*n31+n14*n21*n33-n11*n24*n33-n13*n21*n34+n11*n23*n34)*d;out[14]=(n14*n22*n31-n12*n24*n31-n14*n21*n32+n11*n24*n32+n12*n21*n34-n11*n22*n34)*d;out[15]=(n12*n23*n31-n13*n22*n31+n13*n21*n32-n11*n23*n32-n12*n21*n33+n11*n22*n33)*d;
 return out;
}
const mul4=(a,b,c=new Float32Array(16))=>{for(let col=0;col<4;col++)for(let row=0;row<4;row++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+row]*b[col*4+k];c[col*4+row]=s;}return c;};
// The host's composition of its drawn first-person frame (NativeRenderer.cs ComposeRigPictures) in JavaScript for the offline
// check. pictures: Map(track -> {draws (Float32Array, DRAW_WORDS x 4 per row), drawCount, boneCount, rootCount}) as the host
// pinned them (rows captured with the rig roots at the identity); rigs: Map(rig id -> rig record); records: this tick's TRS
// records (header word 3 = track); tracks: the pose packet's track order. Per track k: its rows follow the preceding tracks'
// (bone base + bone offset, camera c > 0 -> c + 2k, root id + root offset); a row placed by a rig (word 118) takes model =
// rootWorld x model, the normal columns of that, bindInverse = bindInverse x rootWorld^-1, where rootWorld = the record's
// parent world x compose(root TRS); a placed row whose rig has no record this tick is left out; the bones come from the
// records' evaluation at the offset bases.
export function composeRigPictures({tracks,pictures,rigs,records}){
 const rows=[],bones=[];let boneCount=0;const offsets=new Map();let boneOffset=0,rootOffset=0;
 tracks.forEach((track,k)=>{const p=pictures.get(track);if(!p)return;offsets.set(track,{k,bone:boneOffset,root:rootOffset});boneOffset+=p.boneCount;rootOffset+=p.rootCount??0;});
 const rootWorlds=new Map();
 for(const r of records){const track=r[3]|0,o=offsets.get(track);if(!o)continue;const id=r[0]|0,rig=rigs.get(id);if(!rig||(rig[1]|0)!==(r[2]|0))continue;
  const rootWorld=mul4(r.subarray(4,20),composeTrs(r,20));rootWorlds.set(track+':'+id,rootWorld);
  const ev=evaluatePosesTrs(rig,r),base=o.bone+(r[1]|0);while(bones.length<(base+(r[2]|0))*16)bones.push(0);for(let i=0;i<ev.length;i++)bones[base*16+i]=ev[i];boneCount=Math.max(boneCount,base+(r[2]|0));}
 const inv=new Float32Array(16),model=new Float32Array(16),bind=new Float32Array(16);
 for(const track of tracks){const p=pictures.get(track),o=offsets.get(track);if(!p||!o)continue;const I=new Int32Array(p.draws.buffer,p.draws.byteOffset,p.draws.length);
  for(let n=0;n<p.drawCount;n++){const at=n*DRAW_WORDS*4,row=new Float32Array(p.draws.subarray(at,at+DRAW_WORDS*4)),ri=new Int32Array(row.buffer);
   const placement=I[at+118];if(placement>=0){const rootWorld=rootWorlds.get(track+':'+placement);if(!rootWorld)continue;
    if(!I[at+119]){mul4(rootWorld,row.subarray(8,24),model);row.set(model,8);normalColumns(model,row,24);
     if(ri[6]&DRAW_FLAG.skinned){invert4(rootWorld,inv);mul4(row.subarray(52,68),inv,bind);row.set(bind,52);}}}
   if(ri[6]&DRAW_FLAG.skinned)ri[4]=I[at+4]+o.bone;if(I[at+7]>0)ri[7]=I[at+7]+2*o.k;if(I[at+116]>=0)ri[116]=I[at+116]+o.root;
   rows.push(row);}}
 const draws=new Float32Array(rows.length*DRAW_WORDS*4);rows.forEach((r,i)=>draws.set(r,i*DRAW_WORDS*4));
 return {draws,drawCount:rows.length,bones:Float32Array.from(bones),boneCount};
}
// The host's evaluation (NativeRenderer.cs EvaluatePoses) in JavaScript for the offline check: world matrices down the parent
// chain (parents precede children in three's bone lists; a parent after its child is resolved by a second pass), then
// boneMatrices = world x inverse bind, column-major as three.
export function evaluatePoses(rig,pose){
 const n=rig[1]|0,world=new Array(n),out=new Float32Array(n*16),mul=(a,b)=>{const c=new Float32Array(16);for(let col=0;col<4;col++)for(let row=0;row<4;row++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+row]*b[col*4+k];c[col*4+row]=s;}return c;};
 const root=pose.subarray(4,20);
 for(let pass=0;pass<2;pass++)for(let i=0;i<n;i++){const parent=rig[RIG_HEADER_WORDS+i*RIG_BONE_WORDS]|0,local=pose.subarray(20+i*16,36+i*16);const p=parent<0?root:world[parent];if(!p)continue;world[i]=mul(p,local);}
 for(let i=0;i<n;i++){const inv=rig.subarray(RIG_HEADER_WORDS+i*RIG_BONE_WORDS+4,RIG_HEADER_WORDS+i*RIG_BONE_WORDS+20);out.set(mul(world[i]??root,inv),i*16);}
 return out;
}
// A leftover item of a build as a draw entry: plain (skinned) meshes with one MeshBasicMaterial or MeshStandardMaterial
// (the two the host shades: unlit fallback, object lighting / lit fallback; particle quads carry SpriteMaterials on meshes
// and face the camera in their shader, so they are not entries), their index range from the group or draw range, dynamic
// when an index or attribute buffer is DynamicDrawUsage (35048). null: not a mesh the host draws.
// A material with a GPU program of its own: an own customProgramCacheKey that is neither the scene radiance registration's
// (whose binding keeps the key it wrapped) nor the object lighting's (its entries name the material). The equipment mesh
// particles' Basic material (equipment-scene.js nativeEquipmentParticle) and the decal / beam materials qualify; the rifle's
// ammo digit display (radiance-registered only) and every lit part do not.
function ownProgram(material,lighting=null){
 if(!Object.hasOwn(material,'customProgramCacheKey'))return false;
 if(lighting?.entries?.has(material))return false;
 const binding=material.userData?.sceneRadianceBinding,proto=Object.getPrototypeOf(material);
 const key=binding&&typeof binding.keyFunction==='function'&&material.customProgramCacheKey===binding.keyFunction?binding.key:material.customProgramCacheKey;
 return typeof key==='function'&&key!==proto?.customProgramCacheKey;
}
export function restEntry(item,uniformsOf=null,listIndexOf=null){
 const {object,geometry,material,group}=item;
 if(!object||!geometry||!material||Array.isArray(material)||!object.isMesh)return null;
 // Energy shield shells (native-shields.js nativeShieldMaterial: a ShaderMaterial the host shades from its own record, shieldRecord)
 // are rest items wherever the pass does not own them (11-27: every tile's first-person shell and the world shells were dropped here
 // as 'rest: unsupported', so no view drew a shield impact).
 const shieldShell=material.isShaderMaterial===true&&material.userData?.nativeShield===true&&!!material.uniforms;
 // A ShaderMaterial with a stand-in the host can shade (userData.nativeViewSource with its own nativeViewUniforms: the hill boundary
 // wall, objective-assets.js hillNativeView); record() swaps the material, the uniforms come from the stand-in.
 const standIn=material.isShaderMaterial===true?material.userData?.nativeViewSource??null:null,standInUniforms=standIn?.userData?.nativeViewUniforms??null;
 if(!(material.isMeshBasicMaterial===true||material.isMeshStandardMaterial===true||shieldShell||standInUniforms)||material.isSpriteMaterial)return null;
 if(object.isInstancedMesh||object.isBatchedMesh||object.isSprite||object.isLine||object.isPoints)return null;
 const skeleton=object.isSkinnedMesh?object.skeleton:null;
 if(object.isSkinnedMesh&&(!skeleton?.bones?.length||!skeleton.boneMatrices||skeleton.boneMatrices.length<skeleton.bones.length*16||!object.bindMatrix||!object.bindMatrixInverse))return null;
 if(!geometry.index||!geometry.attributes?.position)return null;
 // Dynamic-usage geometry is left out (effect meshes whose streams and counts are rewritten every frame), except one that
 // declares a fixed vertex count whose position / normal streams alone change (geometry.userData.nativeViewDynamic: the flag
 // cloth, objective-assets.js): geometryId re-sends those two streams as an update record whenever their version moves.
 const dynamic=geometry.userData?.nativeViewDynamic!==true&&(geometry.index.usage===35048||Object.values(geometry.attributes).some(a=>a?.usage===35048));
 const range=geometry.drawRange||{start:0,count:Infinity},indexCount=geometry.index.count,start=group?group.start:Math.min(range.start||0,indexCount),count=group?Math.min(group.count,indexCount-start):Math.min(indexCount-start,range.count);
 if(!(count>0))return null;
 // material.userData.nativeViewUniforms: object-albedo uniform holders for a material whose own program the host cannot read
 // (a patched MeshBasicMaterial); they take the place of the program's uniforms in materialRecord.
 return {item,material,uniforms:standInUniforms??material.userData?.nativeViewUniforms??uniformsOf?.(material)??null,place:{firstIndex:0,dynamic},firstIndex:start*4,count,skeleton,listIndex:listIndexOf?.(item)??0,frontFaceCW:object.matrixWorld.determinant()<0,rest:true};
}
// Debug line per draw (instance.debug = true from a driver): the object's chain with visibility, material state, the
// draw range, world position and scale, geometry id and counts, the source tag, and the skeleton's bone base.
function debugLine(self,d,geometry,place,material,boneBase){
 const o=d.item.object,m=o.matrixWorld.elements;const chain=[];for(let q=o;q&&chain.length<6;q=q.parent)chain.push((q.name||q.type)+':'+(q.visible?1:0));
 const tag=geometry.userData?.nativeSourceMeshes?.[0]?.tag??'';
 return [chain.join('<'),material.name||material.type,'mv'+(material.visible?1:0),'df'+material.depthFunc,'dw'+(material.depthWrite?1:0),'cw'+(material.colorWrite?1:0),'op'+material.opacity,'tr'+(material.transparent?1:0),'side'+material.side,'n'+d.count,'range'+(geometry.drawRange?.start??0)+'/'+(geometry.drawRange?.count??-1),'layers'+o.layers.mask,+m[12].toFixed(2),+m[13].toFixed(2),+m[14].toFixed(2),'s'+(+Math.hypot(m[0],m[1],m[2]).toFixed(3)),'g'+(self.geometryIds.get(geometry)??0),'v'+geometry.attributes.position.count+'/'+geometry.index.count+'/'+((d.firstIndex-place.firstIndex)/4),'tag:'+tag,'bones:'+(d.skeleton?boneBase.get(d.skeleton)+'/'+d.skeleton.bones.length:'-'),'model'+(d.uniforms?.objectModel?.value??'-'),'env'+(d.uniforms?.objectEnvironment?.value?1:0)+'/'+(d.uniforms?.objectEnvironmentPerPixel?.value?1:0),'cubes'+self.cubeIndex(d.uniforms?.objectCube?.value??null)+','+self.cubeIndex(d.uniforms?.objectCube1?.value??null)+'@'+(d.uniforms?.objectCubeBlend?.value??'-'),'prt'+(d.uniforms?.objectPrtEnabled?.value?1:0)+'/'+(geometry.attributes.nativePrtA?1:0),'bump'+(d.uniforms?.objectBumpEnabled?.value?1:0)+'/'+(geometry.attributes.nativeTangent?1:0),'li'+[d.uniforms?.objectIntensity?.value?.x,d.uniforms?.objectIntensity?.value?.y,d.uniforms?.objectIntensity?.value?.z].map(v=>+(v??0).toFixed(2)).join(','),'ck'+[d.uniforms?.cookParameters?.value?.x,d.uniforms?.cookParameters?.value?.w].map(v=>+(v??0).toFixed(2)).join(','),'sc'+[d.uniforms?.objectScale?.value?.x,d.uniforms?.objectScale?.value?.y,d.uniforms?.objectScale?.value?.z].map(v=>+(v??0).toFixed(2)).join(','),'et'+[d.uniforms?.objectEnvTint?.value?.x,d.uniforms?.objectEnvTint?.value?.y,d.uniforms?.objectEnvTint?.value?.z].map(v=>+(v??0).toFixed(2)).join(',')+'/'+(+(d.uniforms?.cookParameters?.value?.z??0).toFixed(2))+'/'+(+(d.uniforms?.objectEnvRoughness?.value??0).toFixed(2)),'cf'+[d.uniforms?.cookFresnel?.value?.x,d.uniforms?.cookTint?.value?.x].map(v=>+(v??0).toFixed(2)).join(',')+'/'+(d.uniforms?.cookTintAlbedo?.value?1:0)+'/'+(d.uniforms?.objectOrder3?.value?1:0)+'/'+(d.uniforms?.objectMask?.value?1:0),(()=>{const rec=materialRecord(0,material,d.uniforms,t=>self.textureId(t),t=>self.cubeIndex(t));return 'ids'+[1,2,3,52,104,105,106,107,128,130].map(k=>rec[k]).join(',')+'/f2:'+rec[163]+'/mt:'+(d.uniforms?.objectMaterialMap?.value?1:0)+(d.uniforms?.objectMaterialTextureEnabled?.value?'e':'d')+'/sm:'+(d.uniforms?.objectSpecularMap?.value?1:0);})()].join('|');
}
// A rig mesh whose parent also holds a visible camouflage shell (native-camo.js attach: a SkinnedMesh with the shell
// ShaderMaterial, sceneLdr + factors uniforms), cached per parent for the record.
export function camouflaged(object,cache){
 const parent=object?.parent;if(!parent)return false;
 let known=cache.get(parent);if(known!==undefined)return known;
 // The shell's factors (k_ps_active_camo_factor: x alpha, y / z distortion) when a visible shell is beside the mesh, else false.
 known=false;for(const child of parent.children){const u=child.material?.uniforms;if(child.visible!==false&&u&&u.sceneLdr&&u.factors){const f=u.factors.value;known=[Number(f?.x)||0,Number(f?.y)||0,Number(f?.z)||0];break;}}
 cache.set(parent,known);return known;
}
// The inverse-transpose 3x3 of a column-major 4x4 (three's Matrix3.getNormalMatrix), written as three float4 columns.
// A world-camera row's cull sphere (draw words 124-127) for the host's per-view frustum test: three's own input to
// Frustum.intersectsObject (the geometry's bounding sphere under the object's world matrix, radius x the largest axis scale).
// Radius 0 = never culled: skinned rows (their bounds follow the bones), geometry whose streams the page rewrites (vehicle
// deformation, cloth: an attribute version above 0 or nativeViewDynamic), objects three does not cull (frustumCulled false).
export function cullSphere(object,geometry,skeleton,out,at){
 out[at]=out[at+1]=out[at+2]=out[at+3]=0;
 if(skeleton||!geometry||!object.isMesh||object.isInstancedMesh||object.isBatchedMesh||object.isSkinnedMesh||object.frustumCulled===false||geometry.userData?.nativeViewDynamic===true)return;
 const a=geometry.attributes;if(!a?.position||(a.position.version|0)>0||(a.normal?.version|0)>0)return;
 if(geometry.boundingSphere===null&&typeof geometry.computeBoundingSphere==="function")geometry.computeBoundingSphere();
 const b=geometry.boundingSphere;if(!b||!(b.radius>=0)||!Number.isFinite(b.radius))return;
 const e=object.matrixWorld.elements,x=b.center.x,y=b.center.y,z=b.center.z;
 const sx=e[0]*e[0]+e[1]*e[1]+e[2]*e[2],sy=e[4]*e[4]+e[5]*e[5]+e[6]*e[6],sz=e[8]*e[8]+e[9]*e[9]+e[10]*e[10];
 const r=b.radius*Math.sqrt(Math.max(sx,sy,sz));if(!(r>0)||!Number.isFinite(r))return;
 out[at]=e[0]*x+e[4]*y+e[8]*z+e[12];out[at+1]=e[1]*x+e[5]*y+e[9]*z+e[13];out[at+2]=e[2]*x+e[6]*y+e[10]*z+e[14];out[at+3]=r;
}
export function normalColumns(m,out,at){
 const a=m[0],b=m[4],c=m[8],d=m[1],e=m[5],f=m[9],g=m[2],h=m[6],i=m[10];
 const A=e*i-f*h,B=f*g-d*i,C=d*h-e*g,det=a*A+b*B+c*C;
 if(det===0){out.fill(0,at,at+12);out[at]=out[at+5]=out[at+10]=1;return;}
 const r=1/det;
 // inverse (row-major 3x3) then transpose: columns of the normal matrix are rows of the inverse.
 const i00=A*r,i01=(c*h-b*i)*r,i02=(b*f-c*e)*r,i10=B*r,i11=(a*i-c*g)*r,i12=(c*d-a*f)*r,i20=C*r,i21=(b*g-a*h)*r,i22=(a*e-b*d)*r;
 out[at]=i00;out[at+1]=i01;out[at+2]=i02;out[at+3]=0;
 out[at+4]=i10;out[at+5]=i11;out[at+6]=i12;out[at+7]=0;
 out[at+8]=i20;out[at+9]=i21;out[at+10]=i22;out[at+11]=0;
}
// Sign of an affine matrix's determinant from its upper 3x3 (the winding flip three reads from matrixWorld.determinant()).
const det3=e=>e[0]*(e[5]*e[10]-e[9]*e[6])-e[4]*(e[1]*e[10]-e[9]*e[2])+e[8]*(e[1]*e[6]-e[5]*e[2]);
const v3=(v,fallback)=>v&&typeof v==='object'?(v.isColor?[v.r,v.g,v.b]:[v.x??0,v.y??0,v.z??0]):fallback;
const v4=(v,fallback)=>v&&typeof v==='object'?[v.x??1,v.y??1,v.z??0,v.w??0]:fallback;
// In-place forms for materialRecord (v3 / v4 allocated an array per vector, 18 a record, 11-22).
const set3=(r,at,v,a,b,c)=>{if(v&&typeof v==='object'){if(v.isColor){r[at]=v.r;r[at+1]=v.g;r[at+2]=v.b;}else{r[at]=v.x??0;r[at+1]=v.y??0;r[at+2]=v.z??0;}}else{r[at]=a;r[at+1]=b;r[at+2]=c;}};
const set4=(r,at,v,a,b,c,d)=>{if(v&&typeof v==='object'){r[at]=v.x??1;r[at+1]=v.y??1;r[at+2]=v.z??0;r[at+3]=v.w??0;}else{r[at]=a;r[at+1]=b;r[at+2]=c;r[at+3]=d;}};
const num=(v,fallback)=>typeof v==='number'&&Number.isFinite(v)?v:fallback;
const bool=v=>v===true;
// A material's record (MATERIAL_WORDS float4): the inputs of native-object-lighting.js' object shader the host
// applies, by float index:
//   0 id | 1-3 base/detail/change textures | 4 albedo mode | 5 flags (MATERIAL_FLAG) | 6 change count | 7-9 base/detail/change gamma
//   10 diffuse coefficient | 11 albedo alpha | 12-14 albedo colour | 15 side | 16-27 base/detail/change transforms | 28-43 change colours (4 x float4)
//   44-47 three map transform (fallback) | 48-51 three diffuse colour | 52 alpha test texture | 53 three alphaTest | 54 depthFunc | 55 depthWrite
//   56-59 alpha test transform | 60 opacity | 61 material model (1 two-lobe, 2 cook, 3 single-lobe, 4 pbr maps) | 62-63 polygon offset factor, units
//   64-67 specular map transform | 68-71 objectPower | 72-75 objectScale | 76-79 normal tint xyz + single roughness
//   80-83 glancing tint xyz + bump detail coefficient | 84-87 cook parameters | 88-91 cook fresnel xyz + env roughness scale
//   92-95 cook tint xyz + env contribution | 96-99 bump transform | 100-103 bump detail transform | 104-107 bump, bump detail, specular, material textures
//   108-111 env tint xyz + cube blend | 112-115 cube 0 index, cube 1 index, single tint x, single tint y | 116-119 single tint z, illum mode, illum alpha, illum primary blend
//   120-123 illum colour xyz + illum intensity | 124-127 illum transform | 128-131 illum texture, illum gamma, illum detail texture, illum detail gamma
//   132-135 illum detail transform | 136-147 illum channels (3 x float4) | 148-151 meter colour on xyz + meter value | 152-155 meter colour off xyz + 0
//   156-159 material texture transform | 160-163 three blending, blendSrc, blendDst, flags2 (MATERIAL_FLAG2)
//   164-167 blendEquation, premultipliedAlpha, blendSrcAlpha, blendDstAlpha (three constants; -1 = same as the colour factor)
//   halogram overlays_fx / warp_fx (native-object-lighting.js OBJECT_HALOGRAM / OBJECT_WARP, 11-24): 168-171 overlay mode, edge fade,
//   edge fade power, overlay intensity | 172-183 overlay / overlay detail / overlay multiply transforms | 184-187 overlay tint xyz, warp
//   texture | 188-190 overlay / detail / multiply gammas | 192-195 edge centre tint xyz, overlay texture | 196-199 edge tint xyz, overlay
//   detail texture | 200-203 warp transform | 204-206 warp amount xy, overlay multiply texture
// out: a scratch record to fill (zeroed here) instead of a new array; the caller copies it if it keeps it.
// Energy shield shells (native-shields.js nativeShieldMaterial, H3EK shield_impact): the record's own layout for the host's shield
// pass (DRAW_FLAG.shield rows): noise texture ids 1-2, their flipY flags 3 (1 noise1, 2 noise2), extrusion 4, flags 5 (already exposed), texture scale 6, scroll speed 7, time 8,
// damage 9, overshield 10, exposure 11, plasma 1 / 2 at 12 / 16, impact 1 / 2 / ambient at 20 / 24 / 28, overshield 1 / 2 / ambient at
// 32 / 36 / 40 (rgb x a), side 15, depth func / write 54-55, blending 160.
function shieldRecord(id,material,textureId,r){
 const u=material.uniforms,v=name=>u[name]?.value;r[0]=id;r[1]=textureId(v('noise1'));r[2]=textureId(v('noise2'));r[3]=(v('noise1')?.flipY!==false?1:0)|(v('noise2')?.flipY!==false?2:0);r[4]=num(v('extrusion'),0);r[5]=MATERIAL_FLAG.alreadyExposed;
 r[6]=num(v('textureScale'),1);r[7]=num(v('scrollSpeed'),0);r[8]=num(v('time'),0);r[9]=num(v('shieldDamage'),0);r[10]=num(v('overshield'),0);r[11]=num(v('exposure'),1);
 set3(r,12,v('plasma1'),1,1,0);set3(r,16,v('plasma2'),1,1,0);set3(r,20,v('impact1'),0,0,0);set3(r,24,v('impact2'),0,0,0);set3(r,28,v('impactAmbient'),0,0,0);set3(r,32,v('over1'),0,0,0);set3(r,36,v('over2'),0,0,0);set3(r,40,v('overAmbient'),0,0,0);
 r[15]=material.side??0;r[54]=material.depthFunc??3;r[55]=0;r[60]=1;r[160]=num(material.blending,2);return r;
}
export function materialRecord(id,material,u,textureId,cubeIndex=()=>-1,out=null){
 const r=out?out.fill(0):new Float32Array(MATERIAL_WORDS*4);
 if(material.userData?.nativeShield===true&&material.uniforms)return shieldRecord(id,material,textureId,r);
 const source=u?.objectSourceAlbedo?.value===true;
 const probe=u?.objectProbeEnabled?.value===true;
 r[0]=id;
 if(source){
  r[1]=textureId(u.objectBaseMap?.value??null);r[2]=textureId(u.objectDetailMap?.value??null);r[3]=textureId(u.objectChangeMap?.value??null);
  r[4]=u.objectAlbedoMode?.value??0;
  r[5]=MATERIAL_FLAG.sourceAlbedo|(u.objectDecal?.value?MATERIAL_FLAG.decal:0)|(u.objectDecalChange?.value?MATERIAL_FLAG.decalChange:0)|(probe?MATERIAL_FLAG.probe:0);
  r[6]=u.objectChangeCount?.value??0;r[7]=u.objectBaseGamma?.value??1;r[8]=u.objectDetailGamma?.value??1;
  r[9]=u.objectChangeGamma?.value??1;r[10]=u.objectDiffuse?.value??1;r[11]=u.objectAlbedoAlpha?.value??1;
  set3(r,12,u.objectAlbedo?.value,1,1,1);
  set4(r,16,u.objectBaseTransform?.value,1,1,0,0);set4(r,20,u.objectDetailTransform?.value,1,1,0,0);set4(r,24,u.objectChangeTransform?.value,1,1,0,0);
  const colors=u.objectColors?.value;for(let k=0;k<4;k++)set3(r,28+k*4,colors?.[k],1,1,1);
 }else{
  const map=u?.map?.value??material.map??null;
  r[1]=textureId(map);r[5]=(map?MATERIAL_FLAG.fallbackMap:0)|(probe?MATERIAL_FLAG.probe:0);
  r[10]=u?.objectDiffuse?.value??1;r[11]=1;
  let e=null;if(map?.matrix?.elements){if(map.matrixAutoUpdate!==false&&typeof map.updateMatrix==='function')map.updateMatrix();e=map.matrix.elements;}else e=u?.mapTransform?.value?.elements??null;
  r.set(e?[e[0],e[4],e[6],e[7]]:[1,1,0,0],44);
  // Colour: a built-in material's own colour, not its program's `diffuse` uniform. three copies material.color into that uniform
  // only when it renders the material, which native-only mode never does: the rifle's ammo digits (preview.js updateAmmoDisplay sets
  // color = self_illum_color x self_illum_intensity every tick) reached the host as the uniform's white default (11-29, Standoff
  // tick 60: digits dim grey instead of bright cyan). Shader materials have no colour of their own and keep the uniform.
  set3(r,48,material.isShaderMaterial?(u?.diffuse?.value??material.color):(material.color??u?.diffuse?.value),1,1,1);r[51]=1;
 }
 r[9]=r[9]||1;r[15]=material.side??0;r[54]=material.depthFunc??3;r[55]=material.depthWrite===false?0:1;r[60]=material.opacity??1;
 // Blend state (three's WebGLState.setBlending inputs) and polygon offset; the radiance contract and three's unlit material.
 if(material.polygonOffset===true){r[5]|=MATERIAL_FLAG.polygonOffset;r[62]=num(material.polygonOffsetFactor,0);r[63]=num(material.polygonOffsetUnits,0);}
 // objectLitStandIn: a Basic material whose patched browser program stands for a lit shader (the flag cloth); its uniform block
 // carries the lighting inputs, so the host lights it like any object.
 if(material.isMeshBasicMaterial===true&&u?.objectLitStandIn?.value!==true)r[5]|=MATERIAL_FLAG.unlit;
 const contract=material.userData?.sceneRadianceBinding?.exposure??material.userData?.sceneRadiance?.exposure??(material.userData?.nativeDisplay||material.userData?.nativeParticleSource||material.userData?.nativeContrailSource?'emissive':'surface');
 if(contract==='emissive')r[5]|=MATERIAL_FLAG.emissive;else if(contract==='already-exposed')r[5]|=MATERIAL_FLAG.alreadyExposed;else if(contract==='multiplicative')r[5]|=MATERIAL_FLAG.multiplicative;
 // An object shader with blend_mode multiply / double_multiply (native-object-lighting.js objectMultiply): a blend factor, as a multiply decal.
 if(u?.objectMultiply?.value===true)r[5]=(r[5]&~(MATERIAL_FLAG.emissive|MATERIAL_FLAG.alreadyExposed))|MATERIAL_FLAG.multiplicative;
 r[160]=num(material.blending,1);r[161]=num(material.blendSrc,204);r[162]=num(material.blendDst,205);
 r[164]=num(material.blendEquation,100);r[165]=material.premultipliedAlpha===true?1:0;r[166]=num(material.blendSrcAlpha,-1);r[167]=num(material.blendDstAlpha,-1);
 // Alpha test (native-object-lighting.js normalShade: objectAlphaClip discards alpha_test_map.a < .5; three's alphaTest on the
 // albedo alpha): words 52-59.
 const alphaMap=u?.objectAlphaTestMap?.value??null;r[52]=alphaMap?textureId(alphaMap):0;r[53]=material.alphaTest>0&&u?.objectAlbedoAlphaTest?.value!==false?material.alphaTest:0;
 if(u?.objectAlphaClip?.value===true&&r[52])r[5]|=MATERIAL_FLAG.alphaClip;set4(r,56,u?.objectAlphaTestTransform?.value,1,1,0,0);
 // The shading block goes with every object-lighting material (the entry's objectSH uniform): the shader gates the lit terms by
 // the probe flag, which the host sets per draw in host-owned lighting mode (11-22: records built with the bit off lost the block).
 if(!u||!u.objectSH)return r;
 // Shading (the probe-lit path of the browser's shade block): the material model and its inputs.
 r[61]=num(u.objectModel?.value,0);
 set4(r,64,u.objectSpecularTransform?.value,1,1,0,0);set4(r,68,u.objectPower?.value,1,1,1,0);set4(r,72,u.objectScale?.value,0,0,0,0);
 set3(r,76,u.objectNormalTint?.value,0,0,0);r[79]=num(u.objectSingleRoughness?.value,1);
 set3(r,80,u.objectGlancingTint?.value,0,0,0);r[83]=num(u.objectBumpCoefficient?.value,0);
 set4(r,84,u.cookParameters?.value,0,0,0,1);set3(r,88,u.cookFresnel?.value,0,0,0);r[91]=num(u.objectEnvRoughness?.value,1);
 set3(r,92,u.cookTint?.value,0,0,0);r[95]=num(u.objectEnvContribution?.value,0);
 set4(r,96,u.objectBumpTransform?.value,1,1,0,0);set4(r,100,u.objectBumpDetailTransform?.value,1,1,0,0);
 r[104]=textureId(u.objectBumpMap?.value??null);r[105]=textureId(u.objectBumpDetailMap?.value??null);r[106]=textureId(u.objectSpecularMap?.value??null);r[107]=textureId(u.objectMaterialMap?.value??null);
 set3(r,108,u.objectEnvTint?.value,0,0,0);r[111]=num(u.objectCubeBlend?.value,1);
 // per_pixel environment_mapping: word 112 names the material's own cube as an object texture (the host binds it as a cube);
 // otherwise the scene cube pair indices.
 const perPixel=bool(u.objectEnvironmentPerPixel?.value);
 r[112]=perPixel?textureId(u.objectCube?.value??null):cubeIndex(u.objectCube?.value??null);r[113]=perPixel?-1:cubeIndex(u.objectCube1?.value??null);const single=v3(u.objectSingleTint?.value,[0,0,0]);r[114]=single[0];r[115]=single[1];r[116]=single[2];
 r[117]=num(u.objectIllumMode?.value,0);r[118]=num(u.objectIllumAlpha?.value,1);r[119]=num(u.objectIllumPrimaryBlend?.value,0);
 set3(r,120,u.objectIllumColor?.value,1,1,1);r[123]=num(u.objectIllumIntensity?.value,0);
 set4(r,124,u.objectIllumTransform?.value,1,1,0,0);
 r[128]=textureId(u.objectIllumMap?.value??null);r[129]=num(u.objectIllumGamma?.value,1);r[130]=textureId(u.objectIllumDetailMap?.value??null);r[131]=num(u.objectIllumDetailGamma?.value,1);
 set4(r,132,u.objectIllumDetailTransform?.value,1,1,0,0);
 const channels=u.objectIllumChannels?.value;for(let k=0;k<3;k++)set4(r,136+k*4,channels?.[k],0,0,0,0);
 // Words 148-150 carry the meter's on colour, or for a scope_blur material (illum mode 10, the weapon viewfinder's authored
 // halogram) its self_illum_heat_color: the host's mode 10 reads it there (meter emission itself is not on the host).
 set3(r,148,r[117]===10?(u.objectIllumHeatColor?.value??null):u.objectMeterColorOn?.value,r[117]===10?1:0,r[117]===10?1:0,r[117]===10?1:0);r[151]=num(u.objectMeterValue?.value,0);set3(r,152,u.objectMeterColorOff?.value,0,0,0);
 // Plasma (mode 9): the plasma mask rides the illum slot (128), noise A the illum detail slot (130-135), noise B texture / gamma
 // words 152-153, its transform words 44-47 (the three fallback transform, unused by a lit material), the thinness words 148-150.
 if(r[117]===9){set4(r,44,u.objectPlasmaNoiseTransform?.value,1,1,0,0);r[152]=textureId(u.objectPlasmaNoiseMap?.value??null);r[153]=num(u.objectPlasmaNoiseGamma?.value,1);set3(r,148,u.objectPlasmaThinness?.value,0,0,0);}
 set4(r,156,u.objectMaterialTransform?.value,1,1,0,0);
 // A terrain shader's per_pixel cube is the host's own copy (ObjectTerrains), so no page texture id is needed for it.
 const terrain=num(u.objectTerrain?.value,-1)>=0,env=bool(u.objectEnvironment?.value)&&(perPixel?r[112]>0||terrain:r[112]>=0||r[113]>=0);
 // The material texture (cook roughness / coefficient per pixel) is a compile-time option in the browser (OBJECT_MATERIAL_TEXTURE:
 // use_material_texture true and the slot present); the enabled holder is always true, use_material_texture rides objectPbrDiffuseFromTexture.
 r[163]=(bool(u.objectBumpEnabled?.value)&&r[104]?MATERIAL_FLAG2.bump:0)|(bool(u.objectBumpDetail?.value)&&r[105]?MATERIAL_FLAG2.bumpDetail:0)|(bool(u.objectAuthoredBasis?.value)?MATERIAL_FLAG2.authoredBasis:0)
  |(bool(u.objectSpecularTextureEnabled?.value)&&r[106]?MATERIAL_FLAG2.specularTexture:0)|(bool(u.objectMaterialTextureEnabled?.value)&&r[107]&&(bool(u.objectPbrDiffuseFromTexture?.value)||r[61]===4)?MATERIAL_FLAG2.materialTexture:0)|(bool(u.objectPbrDiffuseFromTexture?.value)?MATERIAL_FLAG2.pbrDiffuseFromTexture:0)
  |(env?MATERIAL_FLAG2.environment:0)|(bool(u.objectEnvironmentPerPixel?.value)?MATERIAL_FLAG2.environmentPerPixel:0)|(bool(u.objectEmission?.value)&&r[117]>0?MATERIAL_FLAG2.emission:0)|(bool(u.objectSimpleEmission?.value)?MATERIAL_FLAG2.simpleEmission:0)
  |(bool(u.objectMaterialNone?.value)?MATERIAL_FLAG2.materialNone:0)|(bool(u.cookTintAlbedo?.value)?MATERIAL_FLAG2.cookTintAlbedo:0)|(bool(u.objectOrder3?.value)?MATERIAL_FLAG2.order3:0)|(bool(u.objectMask?.value)?MATERIAL_FLAG2.mask:0)|(bool(u.objectPrtEnabled?.value)?MATERIAL_FLAG2.prt:0)|(bool(u.objectNoDynamicLights?.value)?MATERIAL_FLAG2.noDynamicLights:0)|(terrain?MATERIAL_FLAG2.terrain:0)|(bool(u.objectHillWall?.value)?MATERIAL_FLAG2.hillWall:0);
 // Halogram overlays and warp (H3EK overlays_fx calc_overlay_*_ps + calc_edge_fade_simple_ps, warp_fx calc_warp_from_texture_ps): the
 // browser compiles them in unless its texture-unit trim gave them up; the host has no such limit and always applies them.
 const overlay=num(u.objectOverlayMode?.value,0),edge=bool(u.objectEdgeFade?.value),warp=u.objectWarpMap?.value??null;
 if(overlay>0||edge||warp){
  r[168]=overlay;r[169]=edge?1:0;r[170]=num(u.objectEdgeFadePower?.value,1);r[171]=num(u.objectOverlayIntensity?.value,1);
  set4(r,172,u.objectOverlayTransform?.value,1,1,0,0);set4(r,176,u.objectOverlayDetailTransform?.value,1,1,0,0);set4(r,180,u.objectOverlayMultiplyTransform?.value,1,1,0,0);
  set3(r,184,u.objectOverlayTint?.value,1,1,1);r[187]=warp?textureId(warp):0;
  r[188]=num(u.objectOverlayGamma?.value,1);r[189]=num(u.objectOverlayDetailGamma?.value,1);r[190]=num(u.objectOverlayMultiplyGamma?.value,1);
  set3(r,192,u.objectEdgeCenterTint?.value,1,1,1);r[195]=overlay>0?textureId(u.objectOverlayMap?.value??null):0;
  set3(r,196,u.objectEdgeEdgeTint?.value,0,0,0);r[199]=overlay===2||overlay===4?textureId(u.objectOverlayDetailMap?.value??null):0;
  set4(r,200,u.objectWarpTransform?.value,1,1,0,0);const amount=u.objectWarpAmount?.value;r[204]=num(amount?.x,1);r[205]=num(amount?.y,1);r[206]=overlay===4?textureId(u.objectOverlayMultiplyMap?.value??null):0;
 }
 // Fog (native-object-lighting.js objectFogEnabled / objectFogInscatterScale / objectFogCustom), word 191: 1 enabled, 2 inscatter,
 // 4 custom setting (its index in word 207); the host selects the atmosphere vectors the page sends with the post parameters.
 // Terrain shader on an object (MATERIAL_FLAG2 terrain): its shader tag id in word 200 (the warp transform, unused without a warp map).
 if(terrain)r[200]=u.objectTerrain.value;
 if(u?.objectFogEnabled?.value===true){const custom=u.objectFogCustom?.value??-1;r[191]=1|(num(u.objectFogInscatterScale?.value,1)!==0?2:0)|(custom>=0?4:0);r[207]=custom>=0?custom:0;}
 return r;
}
