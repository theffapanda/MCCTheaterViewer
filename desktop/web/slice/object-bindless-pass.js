// Stage 5 (docs/threading-plan.md "GPU-driven object pass"), milestone 2: the opaque object draws of a view
// submitted as multi-draw groups from retained GPU buffers and tables, with the twin programs of
// object-twin-sources.js.
//
// Inputs are three's own render items (object, geometry, material, group) in three's opaque order; the pass keeps:
//   - mega vertex/index buffers per vertex layout (attribute names, sizes, types), every eligible geometry appended
//     once; one VAO per layout with fixed attribute locations (ATTRIBUTE_LOCATIONS), bound on every twin at link;
//   - one twin per three program (derived from gl.getShaderSource of the program's shaders with the program's
//     active uniform names), its RGBA32F table texture holding material rows (packed from the material's uniform
//     holders by the twin's layout, the same holders three's uniform upload and NativeObjectBlock packer read),
//     lights rows and draw rows;
//   - texture class arrays (one sampler2DArray per size, format, mips and sampler state) that hold a layer copy of
//     every role texture (level 0 copied through a framebuffer, mips regenerated as three generates them);
//   - groups: consecutive draws that share the twin, the layout, the class bound on each role unit, the cube maps
//     and three's material state, submitted as one multiDrawElementsWEBGL over the draw table.
// Not eligible (the caller keeps three's route for them): skinned or instanced objects, geometry groups, geometries
// with interleaved or non-float attributes or no index, compressed or non-2D role textures, programs whose twin
// did not link or needs more texture units than the context has, materials with custom onBeforeRender hooks.
//
// Import-free: `three` (Matrix3, Matrix4, Vector3) and the twin module come in through the constructor so the
// offline test and the in-app gate driver can load this file as text.
export const ATTRIBUTE_LOCATIONS={position:0,normal:1,uv:2,nativeTangent:3,nativeBinormal:4,nativePrtA:5,nativePrtB:6,nativePrtC:7,skinIndex:8,skinWeight:9,color:10,uv1:11,uv2:12,uv3:13,tangent:14,
 // Decal attributes (native-decals.js) alias the tangent/PRT locations: no program declares both sets, and a program
 // binds a location only for the names it declares (16 vertex attributes on this GPU, 15 taken above).
 decalFade:3,decalCenter:4,decalLight:5,decalTile:6,decalFadeRange:7,
 // Beam attributes (native-beam-effects.js) alias the skin locations the same way (beams are never skinned).
 beamPalette:8,beamBlackPoint:9};
// Shared role pairs for a program over the texture-unit budget (object-twin-sources.js shareRoles): any two roles whose
// textures sit in the same class array can read one unit with two layers, so the pairs are chosen per material from
// its textures' classes (classByRole: role -> class object) and a variant twin is compiled per pair set. Returns
// [role, host] pairs (role samples through host's unit), or null when fewer than 'over' disjoint pairs exist.
// (A fixed map/base pair was tried first: three's map is sRGB and the base role is not, so they never shared a class.)
// A role whose three uniform holder is still empty although the material carries a texture for it (11-21): three
// writes `uniforms.map.value=material.map` (refreshUniformsCommon, every map-type uniform shares its material
// property name) only inside its own draw (setProgram in renderBufferDirect), and a ShaderMaterial's holders ARE its
// uniforms. A material compiled ahead of its first draw (native-decals.js warm-up, compileAsync) therefore has null
// holders until three renders it once; the pass would read them as the empty 1x1 class and, for a multiply decal,
// draw the surface black (Blackout floor stains, user report 11-21). Such an item stays on three's route for the
// frame, which refreshes the holders; the pass takes it on the next build.
// A capture-only twin analysis (objectTwinReport: regular expressions over both stages of a three program, 4-37 ms each, measured
// 12-14 on Assembly: 30 at first-person entry = 199 ms, 20 in 12 s of play = 273 ms, each inside one draw) is a function of the two
// sources and the options alone. Its result (plain data, or the error it threw) is kept by a hash of those, in memory (three frees a
// program with its last material and builds the same one again for the next effect) and in localStorage (twinReportStorage; the next
// start reads it). Each call gets its own objects. HaloPrototype.objectTwinReportCache=false analyses every time;
// objectTwinReportCacheCheck=true analyses as well and counts differences (stats.twinReportCache.mismatches).
const TWIN_REPORTS=new Map();let twinReportStore;
function twinReportHash(vs,fs,options){
 const text=[vs,fs,JSON.stringify(options)];let a=0x811c9dc5,b=0x1b873593,n=0;
 for(const t of text){for(let i=0;i<t.length;i++){const c=t.charCodeAt(i);a=Math.imul(a^c,0x01000193);b=Math.imul(b+c,0x85ebca6b)^(b>>>13);}a=Math.imul(a^0x1f,0x01000193);b=Math.imul(b+0x1f,0x85ebca6b)^(b>>>13);n+=t.length;}
 return (a>>>0).toString(36)+"-"+(b>>>0).toString(36)+"-"+n.toString(36);
}
const twinReportPack=r=>JSON.stringify({w:r.layout.words,m:[...r.layout.members],l:[...r.layout.layers],r:r.layout.roles,p:r.report});
const twinReportUnpack=text=>{const o=JSON.parse(text);if(o.e!=null)throw Error(o.e);return {vertex:null,fragment:null,layout:{words:o.w,members:new Map(o.m),layers:new Map(o.l),roles:o.r},report:o.p};};
// The stored results are kept under a hash of the analysis module's own text (read once, when this module loads), so they last
// across builds that leave object-twin-sources.js alone and are dropped when it changes. Until that text has been read, results
// are kept in memory only and written once the hash is known.
function twinReportStorage(){return twinReportStore??null;}
if(typeof fetch==="function"&&typeof localStorage!=="undefined"&&globalThis.window?.HaloPrototype?.objectTwinReportCache!==false){
 try{fetch(new URL("./object-twin-sources.js",import.meta.url)).then(r=>r.ok?r.text():Promise.reject(Error("twin sources "+r.status))).then(text=>{
  const ls=localStorage,prefix="h3twin:2:"+twinReportHash(text,"",{})+":";const old=[];for(let i=0;i<ls.length;i++){const k=ls.key(i);if(k&&k.startsWith("h3twin:")&&!k.startsWith(prefix))old.push(k);}for(const k of old)ls.removeItem(k);
  const store={get:k=>ls.getItem(prefix+k),set:(k,v)=>{try{ls.setItem(prefix+k,v);}catch{}}};for(const [k,v] of TWIN_REPORTS)store.set(k,v);twinReportStore=store;
 }).catch(()=>{});}catch{}
}
function cachedTwinReport(sources,vs,fs,options,stats){
 const flags=globalThis.window?.HaloPrototype;if(flags?.objectTwinReportCache===false)return sources.objectTwinReport(vs,fs,options);
 const c=stats.twinReportCache??(stats.twinReportCache={memory:0,stored:0,analysed:0,ms:0,mismatches:0}),t0=performance.now(),key=twinReportHash(vs,fs,options),store=twinReportStorage();
 let text=TWIN_REPORTS.get(key),from="memory";if(text==null){text=store?.get(key)??null;from="stored";if(text!=null)TWIN_REPORTS.set(key,text);}
 if(text!=null&&flags?.objectTwinReportCacheCheck===true){let now;try{now=twinReportPack(sources.objectTwinReport(vs,fs,options));}catch(error){now=JSON.stringify({e:String(error?.message||error)});}if(now!==text){c.mismatches++;c.lastMismatch={key,cached:text.slice(0,300),now:now.slice(0,300)};text=now;TWIN_REPORTS.set(key,text);store?.set(key,text);}}
 if(text==null){from="analysed";let result=null;try{result=sources.objectTwinReport(vs,fs,options);text=twinReportPack(result);}catch(error){text=JSON.stringify({e:String(error?.message||error)});}TWIN_REPORTS.set(key,text);store?.set(key,text);}
 c[from]++;try{return twinReportUnpack(text);}finally{c.ms+=performance.now()-t0;}
}
export function holderUnrefreshed(material,role,holder){
 if(holder?.value!=null)return false;
 const own=material?.[role];if(own?.isTexture)return true;
 const shader=material?.uniforms?.[role]?.value;return !!shader?.isTexture;
}
export function sharedRolePairs(classByRole,over){
 const byClass=new Map();for(const [role,cls] of classByRole){let list=byClass.get(cls);if(!list)byClass.set(cls,list=[]);list.push(role);}
 const pairs=[];for(const list of byClass.values()){for(let i=0;i+1<list.length&&pairs.length<over;i+=2)pairs.push([list[i+1],list[i]]);if(pairs.length>=over)break;}
 return pairs.length>=over?pairs:null;
}
// Per-phase build scratch (11-20): the entries, group records, ordered list and maps of a build are reused across
// builds of the same phase (the opaque, transparent, first-person and normals builds of a frame overlap in time only
// pairwise: a phase's results are consumed before that phase builds again). Pooling removed ~0.5 MB of garbage a frame
// (four builds of ~450 entries + ~170 groups), part of the 33 MB/s that drove the 50-400 ms major collections (hitch census).
class BuildScratch{
 constructor(){this.entries=[];this.used=0;this.eligible=[];this.rest=[];this.groupRecords=[];this.groupsUsed=0;this.groups=[];this.ordered=[];this.perTwin=new Map();this.boneBase=new Map();this.twinIndex=new Map();this.drawCounts=new Map();this.drawCursor=new Map();}
 begin(){this.used=0;this.groupsUsed=0;this.eligible.length=0;this.rest.length=0;this.groups.length=0;this.ordered.length=0;this.perTwin.clear();this.boneBase.clear();this.twinIndex.clear();this.drawCounts.clear();this.drawCursor.clear();}
 entry(){let e=this.entries[this.used];if(!e){e={item:null,twin:null,place:null,uniforms:null,material:null,firstIndex:0,count:0,skeleton:null,listIndex:0,key:null,order:0,frontFaceCW:false,classes:null,cubes:null,stateKey:null,sig:null,sigId:0,sortKey:0,drawRow:0,owner:null};this.entries.push(e);}this.used++;return e;}
 group(){let g=this.groupRecords[this.groupsUsed];if(!g){g={sig:null,twin:null,layout:null,classes:null,cubes:null,stateKey:null,material:null,frontFaceCW:false,counts:new Int32Array(64),offsets:new Int32Array(64),n:0,first:0,draws:[],listStart:0,lastIndex:0,owner:null};this.groupRecords.push(g);}this.groupsUsed++;g.n=0;g.draws.length=0;return g;}
 static push(g,count,offset,d){if(g.n===g.counts.length){const c=new Int32Array(g.counts.length*2),o=new Int32Array(g.counts.length*2);c.set(g.counts);o.set(g.offsets);g.counts=c;g.offsets=o;}g.counts[g.n]=count;g.offsets[g.n]=offset;g.n++;g.draws.push(d);g.lastIndex=d.listIndex;}
 twin(twin){let t=this.perTwin.get(twin);if(!t){t=twin.buildScratch??(twin.buildScratch={materials:new Set(),lights:new Map(),draws:[]});t.materials.clear();t.lights.clear();t.draws.length=0;this.perTwin.set(twin,t);}return t;}
}
const perViewUniformNames=['projectionMatrix','viewMatrix','cameraPosition','isOrthographic','logDepthBufFC'];
// objectEmissionCompensation (native-object-lighting.js) is the same per-pass value as nativeWorldCompensation: scene-radiance.js
// writes it into every registered material before each pass, so it is a loose uniform set per group here, never a row member
// (as a row member it went stale whenever rows were shared within a tick: the 11-20 per-tick rows audit named it).
const radianceUniformNames=['nativeWorldEnabled','nativeWorldExposure','nativeWorldCompensation','nativeWorldRange','objectEmissionCompensation'];
const SAMPLER_TYPES=new Set([0x8b5e,0x8b60,0x8dc1,0x8b5f,0x8dc5,0x8dca,0x8dcc,0x8dcf,0x8dd2,0x8dd4,0x8dd7]);
// three texture enums -> GL.
const TEXTURE0=0x84c0,TEXTURE_2D=0xde1,TEXTURE_2D_ARRAY=0x8c1a,TEXTURE_CUBE_MAP=0x8513,RGBA8=0x8058,SRGB8_ALPHA8=0x8c43;
const ROLE_UNITS=12;
const layoutKeyOf=geometry=>{const names=Object.keys(geometry.attributes).sort();return names.map(n=>{const a=geometry.attributes[n];return n+':'+a.itemSize+':'+(a.array?.constructor?.name??'?')+(a.normalized?':n':'');}).join('|');};
// Attribute array types the mega buffers carry as-is (GL type, bytes per component): three's vertexAttribPointer
// semantics (normalized flag from the attribute); integer-typed attributes (gpuType IntType) stay on three.
const ATTRIBUTE_GL={Float32Array:[0x1406,4],Uint16Array:[0x1403,2],Int16Array:[0x1402,2],Uint8Array:[0x1401,1],Int8Array:[0x1400,1],Uint32Array:[0x1405,4],Int32Array:[0x1404,4]};
// The owner root of an object: its nearest ancestor among roots (actor roots). Cached per object and revalidated by the
// object's parent and by the owner still being a root; an object with no owner keeps that answer while its parent holds.
export function ownerRootOf(object,roots,cache=null){
 const c=cache?.get(object);if(c&&c.parent===object.parent&&(c.owner===null||roots.has(c.owner)))return c.owner;
 let owner=null;for(let at=object;at;at=at.parent)if(roots.has(at)){owner=at;break;}
 cache?.set(object,{parent:object.parent,owner});return owner;
}
export function geometryEligibility(geometry){
 if(!geometry?.index)return 'no index';
 if(geometry.morphAttributes&&Object.keys(geometry.morphAttributes).length)return 'morph targets';
 for(const name of Object.keys(geometry.attributes)){const a=geometry.attributes[name];if(a.isInterleavedBufferAttribute)return 'interleaved '+name;if(!ATTRIBUTE_GL[a.array?.constructor?.name])return 'array type '+name;if(a.gpuType===1013)return 'integer '+name;if(ATTRIBUTE_LOCATIONS[name]===undefined)return 'unknown attribute '+name;}
 return null;
}
// Packing a holder value into row words with the twin layout's rules (floats as float32, ints/bools as integral floats).
function putScalar(data,base,v){data[base]=typeof v==='boolean'?(v?1:0):+v;}
function putVector(data,base,components,v){
 if(typeof v==='number'||typeof v==='boolean'){putScalar(data,base,v);return;}
 if(typeof v.x==='number'){data[base]=v.x;data[base+1]=v.y;if(components>2)data[base+2]=v.z;if(components>3)data[base+3]=v.w;return;}
 if(v.isColor===true){data[base]=v.r;data[base+1]=v.g;data[base+2]=v.b;return;}
 for(let c=0;c<components&&c<v.length;c++)putScalar(data,base+c,v[c]);
}
const TYPE_WIDTH={float:1,int:1,bool:1,vec2:2,ivec2:2,bvec2:2,vec3:3,ivec3:3,bvec3:3,vec4:4,ivec4:4,bvec4:4,mat3:3,mat4:4};
// Writes one material row: data at rowBase (words*4 floats). Returns the names whose holder was missing.
// The planned packer: holders resolved once per (layout, uniforms object) into flat entries, as three's block
// packer does (layout.members.map(m => values[m.name])), so a frame's repack is a tight loop over references.
// kind: 0 scalar, 1 vector (x/y/z/w, Color or array-like), 2 mat3, 3 mat4, 4 flat array, 5 vector array, 6 layer.
function materialPlan(layout,uniforms){
 const entries=[],missing=[];
 for(const [name,m] of layout.members){
  const holder=uniforms[name];if(!holder){missing.push(name);continue;}
  const width=TYPE_WIDTH[m.type];
  if(m.type==='mat3')entries.push({holder,kind:2,base:m.word*4,name,size:12});
  else if(m.type==='mat4')entries.push({holder,kind:3,base:m.word*4,name,size:16});
  else if(m.size>1)entries.push({holder,kind:4,base:m.word*4,width,size:m.size,stride:m.stride,name});
  else if(width===1)entries.push({holder,kind:0,base:m.word*4+m.comp,name,size:1});
  else entries.push({holder,kind:1,base:m.word*4+m.comp,width,name,size:width});
 }
 for(const [role,l] of layout.layers)entries.push({holder:uniforms[role]??null,kind:6,base:l.word*4+l.comp,name:role,size:1});
 return {entries,missing};
}
function packPlanned(plan,data,rowBase,layerOf){
 const entries=plan.entries;
 for(let i=0;i<entries.length;i++){
  const e=entries[i],holder=e.holder;
  if(e.kind===6){const t=holder?.value;data[rowBase+e.base]=t?(layerOf(t)??0):0;continue;}
  const v=holder.value;if(v===undefined||v===null)continue;
  const base=rowBase+e.base;
  switch(e.kind){
   case 0:data[base]=typeof v==='boolean'?(v?1:0):+v;break;
   case 1:putVector(data,base,e.width,v);break;
   case 2:{const el=v.elements??v;for(let c=0;c<3;c++)for(let r=0;r<3;r++)data[base+c*4+r]=el[c*3+r];break;}
   case 3:{const el=v.elements??v;for(let c=0;c<4;c++)for(let r=0;r<4;r++)data[base+c*4+r]=el[c*4+r];break;}
   case 4:{const width=e.width;if(typeof v[0]==='number'||typeof v[0]==='boolean'){for(let el=0;el<e.size;el++){const rb=base+el*e.stride*4,kb=el*width;for(let c=0;c<width;c++){const k=kb+c;if(k>=v.length)break;const x=v[k];data[rb+c]=typeof x==='boolean'?(x?1:0):x;}}}else{for(let el=0;el<e.size&&el<v.length;el++)if(v[el]!=null)putVector(data,base+el*e.stride*4,width,v[el]);}break;}
  }
 }
}
export class ObjectBindlessPass{
 constructor(renderer,three,twin){
  this.renderer=renderer;this.gl=renderer.getContext();this.three=three;this.twin=twin;
  this.multi=this.gl.getExtension('WEBGL_multi_draw');this.gl.getExtension('EXT_color_buffer_float');this.gl.getExtension('OES_texture_float_linear');this.s3tc=this.gl.getExtension('WEBGL_compressed_texture_s3tc');this.s3tcSrgb=this.gl.getExtension('WEBGL_compressed_texture_s3tc_srgb');
  // Three's empty texture stands in for a null sampler holder: a 1x1 zero texel; here one layer of an 'empty' class.
  this.emptyClass=null;
  this.maxUnits=this.gl.getParameter(this.gl.MAX_TEXTURE_IMAGE_UNITS);
  this.layouts=new Map();this.geometries=new WeakMap();this.twins=new WeakMap();this.classes=new Map();this.textureLayers=new WeakMap();
  this.copyFbo=null;this.scratch={m3:new three.Matrix3(),m4:new three.Matrix4(),v3:new three.Vector3()};this.debugSteps=false;this.classIds=new Map();this.sort=true;
  this.layerLookup=tex=>this.textureLayers.get(tex)?.layer??null;
  this.auditTickRows=globalThis.window?.HaloPrototype?.objectBindlessTickRowsAudit===true;this.sigIds=new Map();this.sigOrder=null;
  this.stats={geometriesAppended:0,vertexBytes:0,indexBytes:0,twins:0,twinFailures:{},classes:0,layers:0,rowsPacked:0,missingHolders:{},groups:0,draws:0,submitMs:0,buildMs:0,ineligible:{}};
 }
 // ---- geometry: mega buffers per layout -------------------------------------------------------------------
 layoutFor(geometry){
  const key=layoutKeyOf(geometry);let layout=this.layouts.get(key);
  if(layout)return layout;
  const gl=this.gl,names=Object.keys(geometry.attributes).sort();
  layout={key,names,attributes:names.map(n=>{const a=geometry.attributes[n],[type,bytes]=ATTRIBUTE_GL[a.array.constructor.name];return {name:n,itemSize:a.itemSize,normalized:a.normalized===true,type,bytes,buffer:gl.createBuffer(),capacity:0,used:0,location:ATTRIBUTE_LOCATIONS[n]};}),index:{buffer:gl.createBuffer(),capacity:0,used:0},vertexCount:0,vao:gl.createVertexArray()};
  gl.bindVertexArray(layout.vao);
  for(const a of layout.attributes){gl.bindBuffer(gl.ARRAY_BUFFER,a.buffer);gl.enableVertexAttribArray(a.location);gl.vertexAttribPointer(a.location,a.itemSize,a.type,a.normalized,0,0);}
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,layout.index.buffer);gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,null);
  this.layouts.set(key,layout);return layout;
 }
 // Grows a buffer to at least `needed` bytes, keeping its content (copyBufferSubData).
 grow(target,entry,needed){
  const gl=this.gl;if(entry.capacity>=needed)return;
  const capacity=Math.max(needed,entry.capacity*2,1<<20),fresh=gl.createBuffer();
  gl.bindBuffer(gl.COPY_WRITE_BUFFER,fresh);gl.bufferData(gl.COPY_WRITE_BUFFER,capacity,gl.STATIC_DRAW);
  if(entry.used>0){gl.bindBuffer(gl.COPY_READ_BUFFER,entry.buffer);gl.copyBufferSubData(gl.COPY_READ_BUFFER,gl.COPY_WRITE_BUFFER,0,0,entry.used);gl.bindBuffer(gl.COPY_READ_BUFFER,null);}
  gl.bindBuffer(gl.COPY_WRITE_BUFFER,null);gl.deleteBuffer(entry.buffer);entry.buffer=fresh;entry.capacity=capacity;
 }
 // The geometry's place in its layout's mega buffers: {layout, firstIndex (byte offset), count, baseVertex}.
 geometryFor(geometry){
  let place=this.geometries.get(geometry);if(place)return place;
  const why=geometryEligibility(geometry);if(why){this.stats.ineligible[why]=(this.stats.ineligible[why]||0)+1;this.geometries.set(geometry,{why});return {why};}
  const gl=this.gl,layout=this.layoutFor(geometry),position=geometry.attributes.position,vertices=position.count,base=layout.vertexCount;
  // Step-wise error attribution while the path settles (first failing step per append).
  const steps=this.debugSteps?(this.stats.appendSteps??(this.stats.appendSteps={})):null;const check=label=>{if(!steps)return;const e=gl.getError();if(e)steps[label+' '+e]=(steps[label+' '+e]||0)+1;};
  check('entry');
  for(const a of layout.attributes){const attribute=geometry.attributes[a.name],stride=a.itemSize*a.bytes,bytes=vertices*stride;this.grow(gl.ARRAY_BUFFER,a,base*stride+bytes);check('grow '+a.name);gl.bindBuffer(gl.ARRAY_BUFFER,a.buffer);
   const array=attribute.array.length===vertices*a.itemSize?attribute.array:attribute.array.subarray(0,vertices*a.itemSize);gl.bufferSubData(gl.ARRAY_BUFFER,base*stride,array);check('sub '+a.name);a.used=base*stride+bytes;this.stats.vertexBytes+=bytes;}
  // Indices rebased to the mega buffer (UNSIGNED_INT).
  const src=geometry.index.array,count=geometry.index.count,rebased=new Uint32Array(count);for(let i=0;i<count;i++)rebased[i]=src[i]+base;
  // The element buffer must only ever bind to ELEMENT_ARRAY_BUFFER (WebGL types a buffer by its first binding and
  // refuses the copy targets afterwards), so it grows from a CPU copy of the indices, inside the layout's VAO.
  const indexBytes=count*4,index=layout.index,needed=index.used+indexBytes;
  gl.bindVertexArray(layout.vao);for(const a of layout.attributes){gl.bindBuffer(gl.ARRAY_BUFFER,a.buffer);gl.vertexAttribPointer(a.location,a.itemSize,a.type,a.normalized,0,0);}check('pointers');
  if(index.capacity<needed){const capacity=Math.max(needed,index.capacity*2,1<<18);const data=new Uint32Array(capacity/4);if(index.data)data.set(index.data.subarray(0,index.used/4));index.data=data;gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index.buffer);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,capacity,gl.STATIC_DRAW);if(index.used>0)gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER,0,data.subarray(0,index.used/4));index.capacity=capacity;check('grow index');}
  index.data.set(rebased,index.used/4);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index.buffer);gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER,index.used,rebased);check('index sub');gl.bindVertexArray(null);
  place={layout,firstIndex:layout.index.used,count,baseVertex:base,vertices,dynamic:false,versions:null};layout.index.used+=indexBytes;layout.vertexCount+=vertices;this.stats.indexBytes+=indexBytes;this.stats.geometriesAppended++;
  // Dynamic geometry (an attribute or the index with DynamicDrawUsage: decals, shots, beams) is refreshed per build
  // from the attribute versions (refreshPlace).
  if(geometry.index.usage===35048||layout.attributes.some(a=>geometry.attributes[a.name].usage===35048)){place.dynamic=true;place.versions=layout.attributes.map(a=>geometry.attributes[a.name].version);place.versions.push(geometry.index.version);this.stats.dynamicGeometries=(this.stats.dynamicGeometries||0)+1;}
  gl.bindBuffer(gl.ARRAY_BUFFER,null);this.geometries.set(geometry,place);
  if(this.debugSteps){const e=gl.getError();if(e)(this.stats.glErrors??(this.stats.glErrors={}))['append '+layout.key.slice(0,40)+' v'+vertices]=e;}
  return place;
 }
 // A dynamic place against the geometry's current attribute versions: unchanged -> as is; changed with the same
 // vertex and index counts -> the changed attributes (and the rebased index) re-uploaded over the place's bytes;
 // grown -> a fresh place (the old bytes stay unused; effect geometry doubles its capacity rarely).
 refreshPlace(geometry,place){
  const layout=place.layout,attrs=layout.attributes,versions=place.versions;let changed=false;
  for(let i=0;i<attrs.length;i++){const a=geometry.attributes[attrs[i].name];if(!a||a.version!==versions[i]){changed=true;break;}}
  const index=geometry.index;if(!changed&&index&&index.version===versions[attrs.length])return place;
  if(!index||geometry.attributes.position.count!==place.vertices||index.count!==place.count){this.geometries.delete(geometry);this.stats.geometriesReplaced=(this.stats.geometriesReplaced||0)+1;return this.geometryFor(geometry);}
  const gl=this.gl,vertices=place.vertices;
  for(let i=0;i<attrs.length;i++){const a=attrs[i],attribute=geometry.attributes[a.name];if(attribute.version===versions[i])continue;versions[i]=attribute.version;
   const stride=a.itemSize*a.bytes,array=attribute.array.length===vertices*a.itemSize?attribute.array:attribute.array.subarray(0,vertices*a.itemSize);
   gl.bindBuffer(gl.ARRAY_BUFFER,a.buffer);gl.bufferSubData(gl.ARRAY_BUFFER,place.baseVertex*stride,array);this.stats.dynamicBytes=(this.stats.dynamicBytes||0)+array.byteLength;}
  if(index.version!==versions[attrs.length]){versions[attrs.length]=index.version;const src=index.array,count=index.count,base=place.baseVertex,rebased=new Uint32Array(count);for(let i=0;i<count;i++)rebased[i]=src[i]+base;
   layout.index.data.set(rebased,place.firstIndex/4);gl.bindVertexArray(layout.vao);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,layout.index.buffer);gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER,place.firstIndex,rebased);gl.bindVertexArray(null);}
  gl.bindBuffer(gl.ARRAY_BUFFER,null);this.stats.dynamicRefreshes=(this.stats.dynamicRefreshes||0)+1;return place;
 }
 // ---- twins -------------------------------------------------------------------------------------------------
 twinFor(program){
  let entry=this.twins.get(program);if(entry){if(entry.glPending&&this.captureOnly!==true)this.linkTwin(entry);return entry;}
  entry=this.compileTwin(program,[]);this.twins.set(program,entry);return entry;
 }
 // A program over the unit budget (twinFor left a stub with overBudget > 0): the variant twin for this material's
 // role classes (sharedRolePairs), compiled once per pair set. A texture not yet in its class waits a build.
 variantFor(stub,u){
  const classByRole=new Map();
  for(const role of stub.allRoles){const tex=u[role]?.value??null;if(this.layerOf(tex)==null)return stub.pending??(stub.pending={ok:false,why:'shared roles: texture not uploaded',overBudget:0});classByRole.set(role,this.classOf(tex));}
  const pairs=sharedRolePairs(classByRole,stub.overBudget);
  if(!pairs)return stub.noPairs??(stub.noPairs={ok:false,why:'shared roles: no two roles in one class',overBudget:0});
  const key=pairs.map(p=>p.join('>')).join(',');let v=stub.variants.get(key);
  if(!v){v=this.compileTwin(stub.program,pairs);stub.variants.set(key,v);this.stats.sharedRoleTwins=(this.stats.sharedRoleTwins||0)+1;}
  else if(v.glPending&&this.captureOnly!==true)this.linkTwin(v);
  return v;
 }
 compileTwin(program,shared){
  // Diagnostic (HaloPrototype.drawPhaseTimings): compile count and time, read by the seek-freeze recorder.
  const traceT0=globalThis.HaloPrototype?.drawPhaseTimings===true?performance.now():null;
  try{return this.compileTwinInner(program,shared);}finally{if(traceT0!==null){const t=globalThis.__h3TwinCompile??(globalThis.__h3TwinCompile={n:0,ms:0});const ms=performance.now()-traceT0;t.n++;t.ms+=ms;(t.list??(t.list=[])).length<400&&t.list.push([program.name||"?",String(program.cacheKey||"").slice(0,60),+ms.toFixed(1),shared.length]);}}
 }
 compileTwinInner(program,shared){
  const gl=this.gl,entry={program,ok:false,why:null,twin:null,layout:null,roles:[],uniforms:{},samplers:{},table:null,shared:[],overBudget:0,allRoles:[],variants:null};
  try{
   const info=program.getUniforms(),names=[],samplers=[];
   for(const u of info.seq){if(u.seq)throw Error('structured uniform '+u.id);if(SAMPLER_TYPES.has(u.type))samplers.push(u.id);else names.push(u.id);}
   const perView=new Set(perViewUniformNames),radiance=new Set(radianceUniformNames),draw=new Set(this.twin.drawUniformNames),lights=new Set(this.twin.lightsUniformNames);
   const materialUniforms=names.filter(n=>!perView.has(n)&&!radiance.has(n)&&!draw.has(n)&&!lights.has(n));
   const vs=gl.getShaderSource(program.vertexShader),fs=gl.getShaderSource(program.fragmentShader);
   // A capture-only build takes the analysis only (objectTwinReport: layout, roles, shared roles, the same errors; no GLSL
   // written); linkTwin writes the sources if a drawing build later asks for this twin. HaloPrototype.objectTwinReportVerify
   // also derives the full sources here and compares (stats.twinReportChecks / twinReportMismatches).
   const twinOptions={activeSamplers:samplers,materialUniforms,looseUniforms:radianceUniformNames,shareRoles:shared};
   const reportOnly=this.captureOnly===true&&globalThis.window?.HaloPrototype?.objectBindlessLazyLink!==false&&typeof this.twin.objectTwinReport==='function';
   const twin=reportOnly?cachedTwinReport(this.twin,vs,fs,twinOptions,this.stats):this.twin.objectTwinSources(vs,fs,twinOptions);
   if(reportOnly){entry.twinOptions=twinOptions;if(globalThis.window?.HaloPrototype?.objectTwinReportVerify===true)this.checkTwinReport(twin,()=>this.twin.objectTwinSources(vs,fs,twinOptions));}
   // Units per twin: roles with a unit of their own 0..R-1 (a shared role reads its host's unit), the table at R,
   // cubes after. Bones read from the table (object-twin-sources.js getBoneMatrix), no unit of their own.
   const cubeNames=samplers.filter(n=>/Cube/.test(n)),skinned=samplers.includes('boneTexture');
   shared=twin.report.shared;const sharedSet=new Set(shared.map(p=>p[0])),unitRoles=twin.report.roles.filter(r=>!sharedSet.has(r)),R=unitRoles.length;
   const unitTable=R,unitBones=-1,unitCube0=R+1,needed=unitCube0+cubeNames.length;
   // Over the budget (the 14-role + 2-cube environment program = 17 on a 16-unit GPU): a stub; variantFor compiles
   // a twin with shared roles per material (sharedRolePairs).
   if(needed>this.maxUnits){entry.overBudget=needed-this.maxUnits;entry.allRoles=twin.report.roles;entry.variants=new Map();throw Error('needs '+needed+' texture units ('+twin.report.roles.length+' roles, '+cubeNames.length+' cubes'+(skinned?', bones':'')+')');}
   // Role units fixed per twin (role index), cubes after the table: fixed by the layout, not by the GL program.
   unitRoles.forEach((role,i)=>{entry.samplers[role]=i;});for(const [r,h] of shared)entry.samplers[r]=entry.samplers[h];
   cubeNames.forEach((n,i)=>{entry.samplers[n]=unitCube0+i;});
   entry.twin=null;entry.layout=twin.layout;entry.roles=unitRoles;entry.allRoles=twin.report.roles;entry.shared=shared;entry.locations={};entry.attributes=[];entry.sources=twin;entry.ok=true;entry.cubeNames=cubeNames;entry.units={table:unitTable,bones:unitBones,cube0:unitCube0,needed,skinned};
   entry.table={texture:gl.createTexture(),rows:0,width:twin.layout.words,data:null};entry.plans=new WeakMap();entry.sigs=new Map();
   // The GL program is needed only when this pass draws (submit). A capture-only build (native-only view: the host draws
   // from the recorded packet, native-view-objects.js record reads the item, place, material and uniforms, never the
   // program) leaves it unlinked; twinFor / variantFor link it the first time a drawing build asks for this twin.
   // Measured 11-26 (Sandtrap 16-view grid, seek): 13 synchronous twin compiles = 466-1,315 ms in one draw.
   // HaloPrototype.objectBindlessLazyLink=false links at once, as before.
   entry.glPending=true;
   if(this.captureOnly!==true||globalThis.window?.HaloPrototype?.objectBindlessLazyLink===false)this.linkTwin(entry);
   if(entry.ok)this.stats.twins++;
  }catch(error){entry.ok=false;entry.why=String(error?.message||error);if(!entry.overBudget)this.stats.twinFailures[entry.why.slice(0,80)]=(this.stats.twinFailures[entry.why.slice(0,80)]||0)+1;}
  return entry;
 }
 // Compares an objectTwinReport result with the full objectTwinSources one (layout words, members, layers, roles and the
 // report; or the same error). Counts the check and any mismatch (stats.twinReportMismatches, with the last one).
 checkTwinReport(report,derive){
  const sig=r=>JSON.stringify({words:r.layout.words,members:[...r.layout.members],layers:[...r.layout.layers],roles:r.layout.roles,report:r.report});
  let full=null,error=null;try{full=derive();}catch(e){error=String(e?.message||e);}
  this.stats.twinReportChecks=(this.stats.twinReportChecks||0)+1;
  const same=!error&&sig(full)===sig(report);
  if(!same){this.stats.twinReportMismatches=(this.stats.twinReportMismatches||0)+1;this.stats.lastTwinReportMismatch={error,report:sig(report).slice(0,400),full:full?sig(full).slice(0,400):null};}
  return same;
 }
 // Compiles and links the twin's GL program from its sources (compileTwinInner), sets its fixed sampler units and reads the
 // locations and active attributes the draw path uses. A link failure leaves the entry not ok (its items go to rest).
 linkTwin(entry){
  if(!entry.glPending)return entry;entry.glPending=false;
  const traceT0=globalThis.HaloPrototype?.drawPhaseTimings===true?performance.now():null;
  const gl=this.gl,program=entry.program,{table:unitTable,bones:unitBones,cube0:unitCube0}=entry.units;let twin=entry.sources;
  try{
   // A twin a capture-only build analysed (objectTwinReport) gets its sources now, checked against that analysis: the
   // build decided eligibility and order from it, so a difference leaves the twin unusable rather than drawn wrongly.
   if(twin&&twin.vertex==null){
    const vs=gl.getShaderSource(program.vertexShader),fs=gl.getShaderSource(program.fragmentShader);if(vs==null||fs==null)throw Error('program sources unavailable');
    let full=null;if(!this.checkTwinReport(twin,()=>(full=this.twin.objectTwinSources(vs,fs,entry.twinOptions))))throw Error('twin report differs from its sources');
    twin=entry.sources=full;entry.layout=full.layout;
   }
   const compile=(type,src)=>{const sh=gl.createShader(type);gl.shaderSource(sh,src);gl.compileShader(sh);return sh;};
   const v=compile(gl.VERTEX_SHADER,twin.vertex),f=compile(gl.FRAGMENT_SHADER,twin.fragment),p=gl.createProgram();gl.attachShader(p,v);gl.attachShader(p,f);
   for(const [name,location] of Object.entries(ATTRIBUTE_LOCATIONS))gl.bindAttribLocation(p,location,name);
   gl.linkProgram(p);
   if(!gl.getProgramParameter(p,gl.LINK_STATUS)){const log=(gl.getShaderInfoLog(f)||'')+(gl.getShaderInfoLog(v)||'')+(gl.getProgramInfoLog(p)||'');gl.deleteProgram(p);throw Error('link: '+log.slice(0,300));}
   gl.deleteShader(v);gl.deleteShader(f);
   // Uniform locations the pass sets itself; role units fixed per twin (role index), cubes 14/15, table 12.
   const locations={};for(const n of [...perViewUniformNames,...radianceUniformNames,'h3DrawBase','h3Table','toneMappingExposure'])locations[n]=gl.getUniformLocation(p,n);
   gl.useProgram(p);
   entry.roles.forEach((role,i)=>{const l=gl.getUniformLocation(p,role);if(l)gl.uniform1i(l,i);});
   entry.cubeNames.forEach((n,i)=>{const l=gl.getUniformLocation(p,n);if(l)gl.uniform1i(l,unitCube0+i);});
   if(locations.h3Table)gl.uniform1i(locations.h3Table,unitTable);
   const boneLocation=gl.getUniformLocation(p,'boneTexture');if(boneLocation&&unitBones>=0)gl.uniform1i(boneLocation,unitBones);
   entry.twin=p;entry.locations=locations;
   // Active vertex attributes of the twin with their locations, and three's locations for the same names: an
   // attribute a geometry lacks reads the generic vertex value three's program left at its own location.
   const active=gl.getProgramParameter(p,gl.ACTIVE_ATTRIBUTES),threeAttributes=typeof program.getAttributes==='function'?program.getAttributes():{};entry.attributes=[];
   for(let i=0;i<active;i++){const a=gl.getActiveAttrib(p,i);if(!a)continue;const name=a.name.replace(/\[0\]$/,'');const location=gl.getAttribLocation(p,name);if(location<0)continue;entry.attributes.push({name,location,threeLocation:threeAttributes[name]?.location??-1});}
  }catch(error){entry.ok=false;entry.why=String(error?.message||error);this.stats.twinFailures[entry.why.slice(0,80)]=(this.stats.twinFailures[entry.why.slice(0,80)]||0)+1;}
  // Diagnostic (drawPhaseTimings): who asked for the link (11-28: ~39 programs a run still linked from builds that were not
  // capture-only, caller unknown): captureOnly, the tile-draw flag and the first frames of the stack, per link (callersList()).
  finally{if(traceT0!==null){const t=globalThis.__h3TwinLink??(globalThis.__h3TwinLink={n:0,ms:0});t.n++;t.ms+=performance.now()-traceT0;
   const callers=t.callers??(t.callers=new Map()),stack=String(new Error().stack||'').split('\n').slice(2,9).map(l=>l.trim().replace(/^at /,'').replace(/\(?(?:https?|file):\/\/[^)]*\/([^/)]+:\d+):\d+\)?/,'$1')).join(' < ');
   const key=(this.captureOnly===true?'capture ':'draw ')+(globalThis.slicePreview?.tileDrawActive?.()?'tile ':'')+stack;callers.set(key,(callers.get(key)||0)+1);t.callersList=()=>[...callers].sort((x,y)=>y[1]-x[1]);}}
  return entry;
 }
 // ---- texture classes -------------------------------------------------------------------------------------
 // The sized internal format three gives an RGBA texture: by type (UnsignedByte 1009, HalfFloat 1016, Float 1015) and
 // colour space (sRGB only for 8-bit).
 textureInternalFormat(texture){if(texture.type===1016)return 0x881a;if(texture.type===1015)return 0x8814;return texture.colorSpace==='srgb'?SRGB8_ALPHA8:RGBA8;}
 // The GL format three uploads a DXT CompressedTexture with: WEBGL_compressed_texture_s3tc, or its sRGB variants
 // (WEBGL_compressed_texture_s3tc_srgb) when the material gave the texture an sRGB colour space.
 compressedFormat(texture){
  if(texture.colorSpace==='srgb'){const s=this.s3tcSrgb;if(!s)return null;switch(texture.format){case 33776:return s.COMPRESSED_SRGB_S3TC_DXT1_EXT;case 33777:return s.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT;case 33778:return s.COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT;case 33779:return s.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT;default:return null;}}
  const s=this.s3tc;if(!s)return null;switch(texture.format){case 33776:return s.COMPRESSED_RGB_S3TC_DXT1_EXT;case 33777:return s.COMPRESSED_RGBA_S3TC_DXT1_EXT;case 33778:return s.COMPRESSED_RGBA_S3TC_DXT3_EXT;case 33779:return s.COMPRESSED_RGBA_S3TC_DXT5_EXT;default:return null;}
 }
 textureEligibility(texture){
  if(!texture||!texture.isTexture)return 'no texture';
  if(texture.isCubeTexture||texture.isDataArrayTexture||texture.isData3DTexture)return 'not 2D';
  // userData.hostTexture (native-material-resources.js, host-drawn scene): the host renderer loads the file; three holds no GL copy.
  const props=this.renderer.properties.get(texture);if(!props?.__webglTexture&&texture.userData?.hostTexture!==true)return 'not uploaded';
  const image=texture.image;if(!image||!(image.width>0)||!(image.height>0))return 'no image size';
  if(texture.isCompressedTexture){if(this.compressedFormat(texture)===null)return 'compressed format '+texture.format+(texture.colorSpace==='srgb'?' srgb':'');if(!texture.mipmaps?.length||!texture.mipmaps[0]?.data)return 'compressed without level data';return null;}
  if(texture.format!==1023)return 'format '+texture.format;if(texture.type!==1009&&texture.type!==1016&&texture.type!==1015)return 'type '+texture.type;
  return null;
 }
 // The sampler state and level count three's GL texture really has (its JS properties can lag the upload, and a
 // DataTexture with authored mipmaps has levels although generateMipmaps is false): read from the GL object.
 // The GL sampling state of a texture as three wrote it (WebGLTextures.setTextureParameters: wrap and filter maps, the
 // anisotropy rule, never a MAX_LEVEL), from the texture's own parameters: no getTexParameter/getParameter round trips,
 // which are synchronous IPCs into the GPU process and cost ~0.8 ms a frame while it is contended (11-20 profile, games running).
 glTextureState(texture){
  const T=this.three,r=this.renderer,props=r.properties.get(texture);
  const wrap=v=>v===T.RepeatWrapping?0x2901:v===T.MirroredRepeatWrapping?0x8370:0x812F;
  const filter=v=>v===T.NearestFilter?0x2600:v===T.NearestMipmapNearestFilter?0x2700:v===T.NearestMipmapLinearFilter?0x2702:v===T.LinearMipmapNearestFilter?0x2701:v===T.LinearMipmapLinearFilter?0x2703:0x2601;
  const minFilter=filter(texture.minFilter),magFilter=filter(texture.magFilter);
  let anisotropy=1;
  if(r.extensions?.has('EXT_texture_filter_anisotropic')&&magFilter!==0x2600&&(minFilter===0x2702||minFilter===0x2703)&&!(texture.type===T.FloatType&&!r.extensions.has('OES_texture_float_linear'))&&(texture.anisotropy>1||props?.__currentAnisotropy))anisotropy=Math.min(texture.anisotropy,r.capabilities.getMaxAnisotropy());
  const state={minFilter,magFilter,wrapS:wrap(texture.wrapS),wrapT:wrap(texture.wrapT),maxLevel:1000,baseLevel:0,anisotropy};
  const mipFilter=minFilter!==0x2600&&minFilter!==0x2601,full=1+Math.floor(Math.log2(Math.max(texture.image.width,texture.image.height)));
  state.levels=texture.isCompressedTexture?texture.mipmaps.length:mipFilter?full:1;
  return state;
 }
 classKeyOf(texture){
  const s=this.glTextureState(texture);
  if(texture.isCompressedTexture)return ['c',texture.image.width,texture.image.height,this.compressedFormat(texture),s.levels,s.wrapS,s.wrapT,s.minFilter,s.magFilter,s.anisotropy].join('|');
  return [texture.image.width,texture.image.height,this.textureInternalFormat(texture),s.levels,s.wrapS,s.wrapT,s.minFilter,s.magFilter,s.anisotropy].join('|');
 }
 newClass(key,texture){
  const s=this.glTextureState(texture),base={key,width:texture.image.width,height:texture.image.height,wrapS:s.wrapS,wrapT:s.wrapT,minFilter:s.minFilter,magFilter:s.magFilter,anisotropy:s.anisotropy,levels:s.levels,array:null,capacity:0,textures:[],dirty:false,copied:0};
  if(texture.isCompressedTexture)return {...base,compressed:true,internal:this.compressedFormat(texture),mips:s.levels>1};
  return {...base,compressed:false,internal:this.textureInternalFormat(texture),mips:s.levels>1};
 }
 // The layer standing in for a null sampler holder (three's empty texture: one zero texel).
 emptyLayer(){
  if(!this.emptyClass){this.emptyClass={key:'empty',width:1,height:1,compressed:false,internal:RGBA8,mips:false,levels:1,wrapS:0x812f,wrapT:0x812f,minFilter:0x2600,magFilter:0x2600,anisotropy:1,array:null,capacity:0,textures:[null],dirty:true,copied:0,empty:true};this.classes.set('empty',this.emptyClass);this.stats.classes++;}
  return 0;
 }
 // The array class holding this texture (allocated on first use; grows by reallocation and re-copy).
 layerOf(texture){
  if(!texture)return this.emptyLayer();
  // A layer is usable once flushClasses copied it (layer < cls.copied); until then the draw stays on three's route
  // (null here), so copies spread over frames instead of a synchronous readPixels burst (188 ms when a class grew
  // and every layer was recopied, 11-20 profile).
  const known=this.textureLayers.get(texture);if(known){if(known.layer===null)return null;if(known.layer<known.cls.copied)return known.layer;this.stats.layersPending=(this.stats.layersPending||0)+1;return null;}
  // A texture three has not uploaded yet (first sight before its first draw: the emblem atlas, 11-20) is asked again next build; every other reason is final.
  const why=this.textureEligibility(texture);if(why){this.stats.ineligible['texture '+why]=(this.stats.ineligible['texture '+why]||0)+1;if(why!=='not uploaded')this.textureLayers.set(texture,{layer:null,why});return null;}
  const key=this.classKeyOf(texture);let cls=this.classes.get(key);
  if(!cls){cls=this.newClass(key,texture);this.classes.set(key,cls);this.stats.classes++;}
  if(texture.userData?.hostTexture===true&&!cls.host){cls.host=true;this.stats.hostClasses=(this.stats.hostClasses||0)+1;}
  const layer=cls.textures.length;cls.textures.push(texture);cls.dirty=true;this.textureLayers.set(texture,{layer,cls});this.stats.layers++;return null;
 }
 classOf(texture){return texture?this.textureLayers.get(texture)?.cls??null:this.emptyClass;}
 // Allocates class arrays that grew and fills every layer not yet copied: uncompressed level 0 through a
 // framebuffer with mips regenerated, compressed levels re-uploaded from the texture's own level data.
 flushClasses(){
  // No GL queries on the per-frame path: a query (getParameter, getError, getTexParameter, getVertexAttrib) is a
  // synchronous round trip to Chromium's GPU process, milliseconds each; everything below runs only when a class
  // grew or gained layers.
  // A class holding a host texture (layerOf: cls.host) is never allocated or copied: its layers are usable at once, as
  // copied ones are (captureOnly native-only builds sample nothing; a submitted host class would bind no array).
  for(const cls of this.classes.values())if(cls.dirty&&cls.host){cls.dirty=false;this.stats.hostLayers=(this.stats.hostLayers||0)+cls.textures.length-cls.copied;cls.copied=cls.textures.length;}
  let dirty=false;for(const cls of this.classes.values())if(cls.dirty){dirty=true;break;}
  if(!dirty)return;
  // GPU-side copies only, no GL queries (11-20: the readPixels route plus the getParameter/getError round trips
  // ran 188 ms when a class grew and recopied every layer, and milliseconds on every frame with a pending class).
  // Each level copies from three's own texture through the read framebuffer with copyTexSubImage3D: both sides
  // have the same sized format, so the copy is raw, sRGB included. A class that grows moves its landed layers
  // array-to-array the same way (compressed classes re-upload their level data, which stays on the CPU). At most
  // copyLayerBudget layers land per frame; the rest keep their draws on three's route until a later frame.
  const gl=this.gl,props=this.renderer.properties,budget=this.copyLayerBudget??32;let copies=0;
  if(!this.copyFbo)this.copyFbo=gl.createFramebuffer();
  const ext=gl.getExtension('EXT_texture_filter_anisotropic');
  gl.activeTexture(TEXTURE0+15);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,this.copyFbo);
  const levelSize=(cls,level)=>[Math.max(1,cls.width>>level),Math.max(1,cls.height>>level)];
  for(const cls of this.classes.values()){
   if(!cls.dirty)continue;if(copies>=budget)break;cls.dirty=false;
   const needed=cls.textures.length;
   if(cls.capacity<needed){const capacity=Math.max(needed,cls.capacity*2,cls.empty?1:8),fresh=gl.createTexture();gl.bindTexture(TEXTURE_2D_ARRAY,fresh);gl.texStorage3D(TEXTURE_2D_ARRAY,cls.levels,cls.internal,cls.width,cls.height,capacity);
    gl.texParameteri(TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_S,cls.wrapS);gl.texParameteri(TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_T,cls.wrapT);gl.texParameteri(TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,cls.minFilter);gl.texParameteri(TEXTURE_2D_ARRAY,gl.TEXTURE_MAG_FILTER,cls.magFilter);gl.texParameteri(TEXTURE_2D_ARRAY,gl.TEXTURE_MAX_LEVEL,cls.levels-1);if(ext&&cls.anisotropy>1)gl.texParameterf(TEXTURE_2D_ARRAY,ext.TEXTURE_MAX_ANISOTROPY_EXT,cls.anisotropy);
    if(cls.array&&cls.copied>0&&!cls.compressed&&!cls.empty){for(let layer=0;layer<cls.copied;layer++)for(let level=0;level<cls.levels;level++){const [w,h]=levelSize(cls,level);gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,cls.array,level,layer);gl.copyTexSubImage3D(TEXTURE_2D_ARRAY,level,0,0,layer,0,0,w,h);}}
    else cls.copied=0;
    if(cls.array)gl.deleteTexture(cls.array);cls.array=fresh;cls.capacity=capacity;this.stats.classGrowth=(this.stats.classGrowth||0)+1;}
   gl.bindTexture(TEXTURE_2D_ARRAY,cls.array);
   if(cls.empty){gl.texSubImage3D(TEXTURE_2D_ARRAY,0,0,0,0,1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));cls.copied=1;}
   else if(cls.compressed){let layer=cls.copied;for(;layer<needed&&copies<budget;layer++,copies++){const mips=cls.textures[layer].mipmaps;for(let level=0;level<cls.levels&&level<mips.length;level++){const m=mips[level];gl.compressedTexSubImage3D(TEXTURE_2D_ARRAY,level,0,0,layer,m.width,m.height,1,cls.internal,m.data);}}cls.copied=layer;if(layer<needed)cls.dirty=true;}
   else{let layer=cls.copied;for(;layer<needed&&copies<budget;layer++,copies++){const source=props.get(cls.textures[layer]).__webglTexture;for(let level=0;level<cls.levels;level++){const [w,h]=levelSize(cls,level);gl.framebufferTexture2D(gl.READ_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,TEXTURE_2D,source,level);gl.copyTexSubImage3D(TEXTURE_2D_ARRAY,level,0,0,layer,0,0,w,h);}}cls.copied=layer;if(layer<needed)cls.dirty=true;}
  }
  gl.framebufferTexture2D(gl.READ_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,TEXTURE_2D,null,0);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null);gl.bindTexture(TEXTURE_2D_ARRAY,null);
  this.stats.layerCopies=(this.stats.layerCopies||0)+copies;
  if(this.debugSteps){const e=gl.getError();if(e)(this.stats.glErrors??(this.stats.glErrors={}))['classes']=e;}
 }
 // ---- tables ------------------------------------------------------------------------------------------------
 // A twin's RGBA32F table: [material rows (persistent, capacity) | lights rows (capacity) | draw rows (capacity)].
 // Growing reallocates the texture and re-uploads every material row.
 // Table layout (11-20): material rows, then one region per build phase {lights, draws, bones}. The phases of one
 // tick (world opaque '', the transparent-phase opaque list 'wt', 'normals', 'fp', the tile builds) no longer
 // overwrite each other's rows, so a phase's groups stay valid until that phase builds again (tick build reuse: a
 // region's serial counts its builds). A relayout (a region grows, a new phase) keeps the material rows, leaves the
 // regions to their next build and bumps layoutSerial, which retires every cached build.
 ensureTable(twin,phase,materialsNeeded,lightsNeeded,drawsNeeded,boneRowsNeeded=0){
  const gl=this.gl,table=twin.table,words=table.width;
  if(!table.regions){table.regions=new Map();table.layoutSerial=0;}
  const materialCapacity=Math.max(table.materialCapacity||0,Math.max(64,table.materialCount||0,(table.materialCount||0)+materialsNeeded));
  let region=table.regions.get(phase);
  const lightsCapacity=Math.max(region?.lightsCapacity||0,8,lightsNeeded),drawCapacity=Math.max(region?.drawCapacity||0,256,drawsNeeded),boneCapacity=Math.max(region?.boneCapacity||0,boneRowsNeeded);
  const grow=table.data===null||materialCapacity>table.materialCapacity||!region||lightsCapacity>region.lightsCapacity||drawCapacity>region.drawCapacity||boneCapacity>region.boneCapacity;
  if(!grow)return table;
  if(!region){region={phase,lightsCapacity:0,drawCapacity:0,boneCapacity:0,lightsBase:0,drawBase:0,boneBase:0,lightsRow:null,boneRowsUsed:0,serial:0};table.regions.set(phase,region);}
  Object.assign(region,{lightsCapacity,drawCapacity,boneCapacity});
  let rows=materialCapacity;for(const r of table.regions.values()){r.lightsBase=rows;r.drawBase=rows+r.lightsCapacity;r.boneBase=r.drawBase+r.drawCapacity;rows=r.boneBase+r.boneCapacity;}
  const data=new Float32Array(rows*words*4);
  if(table.data&&table.materialCount)data.set(table.data.subarray(0,table.materialCount*words*4));
  if(!table.materialRows){table.materialRows=new Map();table.materialCount=0;}
  Object.assign(table,{data,rows,materialCapacity,scratch:table.scratch??new Float32Array(words*4),dirtyMin:Infinity,dirtyMax:-1});table.layoutSerial++;
  gl.activeTexture(TEXTURE0+15);gl.bindTexture(TEXTURE_2D,table.texture);gl.texImage2D(TEXTURE_2D,0,gl.RGBA32F,words,rows,0,gl.RGBA,gl.FLOAT,data);
  gl.texParameteri(TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texParameteri(TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.bindTexture(TEXTURE_2D,null);
  this.stats.tableAllocations=(this.stats.tableAllocations||0)+1;
  return table;
 }
 classIndex(cls){let id=this.classIds.get(cls);if(id===undefined){id=this.classIds.size;this.classIds.set(cls,id);}return id;}
 // ---- building a frame ------------------------------------------------------------------------------------
 // items: three render items {object, geometry, material, group} in three's opaque order. Returns {eligible, rest, groups}.
 // phase (M5): a render that sets different material state for the same materials (the object normals pass:
 // objectGeometryPass on, EqualDepth, no blending) keeps its own material rows and signatures under its phase
 // key, so the rows of both phases persist instead of repacking on every switch.
 // sort=false keeps three's list order (one group per run of consecutive eligible items); transparent=true admits
 // transparent materials (the caller draws them in three's order, between three's own transparent draws).
 // tickKey (11-20): the presented tick's identity; the world phase's material rows pack once per tick, so the
 // further builds of the same tick (multi-view tiles, which share the tick's lighting) pack only new rows.
 build(items,camera,{phase='',sort=this.sort!==false,transparent=false,tickKey=null,cache=null,owners=null}={}){
  const started=performance.now(),gl=this.gl,renderer=this.renderer,props=renderer.properties,T=this.three;
  this.auditTickRows=globalThis.window?.HaloPrototype?.objectBindlessTickRowsAudit===true;
  // Rest audit (HaloPrototype.objectBindlessRestAudit): what three still draws itself, per phase, by reason, object and material.
  const auditRest=globalThis.window?.HaloPrototype?.objectBindlessRestAudit===true;let lastWhy=null;
  const scratch=(this.buildScratch??=new Map()).get(phase+(transparent?'|t':''))??(()=>{const b=new BuildScratch();this.buildScratch.set(phase+(transparent?'|t':''),b);return b;})();scratch.begin();
  const eligible=scratch.eligible,rest=scratch.rest,why=r=>{this.stats.ineligible[r]=(this.stats.ineligible[r]||0)+1;lastWhy=r;};
  const pushRest=item=>{rest.push(item);if(auditRest){const o=item.object,m=item.material,arr=Array.isArray(m);const k=(lastWhy||'?')+'|'+o.type+(o.isInstancedMesh?'(inst)':'')+(o.isSkinnedMesh?'(skin)':'')+'|'+(o.name||'')+'|'+(arr?'array':m.type)+'|'+(arr?'':(m.name||''))+'|'+(arr?'?':(m.transparent?'T':'O'))+'|p:'+(o.parent?.name||o.parent?.type||'')+'|tex:'+(arr?'':(m.map?.name||m.map?.image?.src?.split?.('/').pop()||(m.map?'map':'')));
   const a=this.stats.restAudit??(this.stats.restAudit={builds:{},keys:{}}),ph=phase||(transparent?'transparent':'');if(rest.length===1)a.builds[ph]=(a.builds[ph]||0)+1;const byPhase=a.keys[ph]??(a.keys[ph]={});byPhase[k]=(byPhase[k]||0)+1;}lastWhy=null;};
  const perTwin=scratch.perTwin;
  const phaseMap=(owner,key,fallback)=>{if(!phase)return fallback;let maps=owner[key];if(!maps)maps=owner[key]=new Map();let m=maps.get(phase);if(!m){m=new Map();maps.set(phase,m);}return m;};
  const rowsOf=table=>phaseMap(table,'phaseRows',table.materialRows),sigsOf=twin=>phaseMap(twin,'phaseSigs',twin.sigs);
  for(let listIndex=0;listIndex<items.length;listIndex++){const item=items[listIndex];
   const {object,geometry,material,group}=item;
   if(object.isInstancedMesh||object.isBatchedMesh||object.isSprite||object.isLine||object.isPoints){why('object type');pushRest(item);continue;}
   // M3: a skinned mesh draws through the shared bone texture (its skeleton's matrices appended per build, the
   // draw row carrying the bone base and the bind matrices); it needs a skinning program and a current skeleton.
   const skeleton=object.isSkinnedMesh?object.skeleton:null;
   if(object.isSkinnedMesh&&(!skeleton?.bones?.length||!skeleton.boneMatrices||skeleton.boneMatrices.length<skeleton.bones.length*16||!object.bindMatrix||!object.bindMatrixInverse)){why('skinned: no skeleton');pushRest(item);continue;}
   if(Array.isArray(material)||(material.transparent===true&&!transparent)){why(Array.isArray(material)?'material array':'transparent');pushRest(item);continue;}
   const mp=props.get(material),program=mp?.currentProgram;if(!program||!mp.uniforms){why('no program');pushRest(item);continue;}
   if(object.onBeforeRender!==T.Object3D.prototype.onBeforeRender||material.onBeforeRender!==T.Material.prototype.onBeforeRender){why('onBeforeRender');pushRest(item);continue;}
   let twin=this.twinFor(program);if(twin.overBudget>0)twin=this.variantFor(twin,mp.uniforms);
   if(!twin.ok){why('twin: '+twin.why.slice(0,60));pushRest(item);continue;}
   if(!!twin.units.skinned!==!!skeleton){why(skeleton?'skinned on an unskinned program':'unskinned on a skinning program');pushRest(item);continue;}
   let place=this.geometryFor(geometry);if(place.dynamic===true)place=this.refreshPlace(geometry,place);if(place.why){lastWhy='geometry: '+place.why;pushRest(item);continue;}
   // Role textures must be class-copyable.
   let bad=null;for(const role of twin.allRoles){const holder=mp.uniforms[role];const tex=holder?.value??null;if(tex==null&&holderUnrefreshed(material,role,holder)){bad='role holder unrefreshed '+role;break;}if(this.layerOf(tex)==null){bad='role texture '+role;break;}}
   // A shared role pair draws only while both textures sit in the same class array (one unit, two layers).
   if(!bad)for(const [r,h] of twin.shared){if(this.classOf(mp.uniforms[r]?.value??null)!==this.classOf(mp.uniforms[h]?.value??null)){bad='shared role class '+r;break;}}
   if(bad){why(bad);pushRest(item);continue;}
   // A geometry group (three draws one range per group, with the group's material) is an index range of the place.
   // Without groups the geometry's draw range bounds the draw (dynamic effect geometry draws the first count indices
   // of its capacity, as three does: drawRange.start..min(start+count, index.count)).
   const range=geometry.drawRange,start=group?group.start:Math.min(range.start||0,place.count),count=group?Math.min(group.count,geometry.index.count-start):Math.min(place.count-start,range.count);
   if(!(count>0)){why('empty group');pushRest(item);continue;}
   const e=scratch.entry();e.item=item;e.twin=twin;e.place=place;e.uniforms=mp.uniforms;e.material=material;e.firstIndex=place.firstIndex+start*4;e.count=count;e.skeleton=skeleton;e.listIndex=listIndex;e.key=transparent?object.id+':'+material.id+':'+(group?group.start:0):null;e.drawRow=0;e.owner=owners?ownerRootOf(object,owners,this.ownerCache??=new WeakMap()):null;eligible.push(e);
   const t=scratch.twin(twin);
   t.materials.add(material);
   const lightsKey=mp.uniforms.objectSimpleLights?.value??null;if(!t.lights.has(lightsKey))t.lights.set(lightsKey,t.lights.size);
   t.draws.push(eligible[eligible.length-1]);
  }
  const walkMs=performance.now()-started;this.flushClasses();const flushMs=performance.now()-started-walkMs;
  // Shared bone texture: every eligible skeleton's matrices, once each, at a bone base the draw row names.
  // three laid skeleton.boneMatrices out as the texture's texels (4 per bone, row-major), so the concatenation is
  // the texture; getBoneMatrix in the twin adds h3BoneBase before its own row/column arithmetic.
  // three computes a skeleton's matrices in objects.update(object) at draw time, after this hook, and never for a
  // draw the pass took: update each skeleton here (bones' matrixWorld are current after scene.updateMatrixWorld;
  // the update is idempotent, so a skeleton three also draws is unaffected).
  const bT=globalThis.window?.HaloPrototype?.drawPhaseTimings===true?performance.now():0;const bmark=(k,from)=>{const p=globalThis.__h3OverlayParts??(globalThis.__h3OverlayParts={}),key='build:'+(phase||'world')+(transparent?'T':'')+':'+k,e=p[key]??(p[key]=[0,0,0]);e[0]++;e[1]+=performance.now()-from;};if(bT)bmark('walk',started);
  const boneBase=scratch.boneBase;let boneCount=0;
  // updatedSkeletons (set by the world pass's submitBindless around its opaque + transparent builds, nothing posing in between): a
  // skeleton the hook's earlier build already updated is not computed again (12-11: the transparent build re-updated ~0.1-0.15 ms of rigs).
  const shared=this.updatedSkeletons??null;
  for(const d of eligible)if(d.skeleton&&!boneBase.has(d.skeleton)){if(!shared?.has(d.skeleton)){d.skeleton.update();shared?.add(d.skeleton);}else this.stats.skeletonUpdatesShared=(this.stats.skeletonUpdatesShared||0)+1;boneBase.set(d.skeleton,boneCount);boneCount+=d.skeleton.bones.length;}
  this.stats.bones=boneCount;this.stats.skeletons=boneBase.size;if(bT)bmark('bones',bT);
  // Group signature per draw (twin, layout, fixed-function state, the class on each role unit, the cube maps).
  // Draws are sorted by signature so a frame is a few multi-draws instead of one per run; the sort is stable, so
  // three's order survives within a signature. Opaque, depth-tested draws give the same picture in any order up to
  // exact depth ties; the gate checks that. this.sort=false keeps three's order (one group per run).
  const tSort=performance.now();
  const twinIndex=scratch.twinIndex;for(const twin of perTwin.keys())twinIndex.set(twin,twinIndex.size);
  // The signature is cached per (twin, material) and revalidated by identity of the role classes, cube maps, the
  // state fields and the winding (a string join per draw per frame was a measurable cost).
  for(let i=0;i<eligible.length;i++){const d=eligible[i];d.order=i;const twin=d.twin,m=d.material,u=d.uniforms;
   d.frontFaceCW=d.item.object.matrixWorld.determinant()<0;
   const sigs=sigsOf(twin);let c=sigs.get(m);let valid=!!c&&c.owner===d.owner&&c.frontFaceCW===d.frontFaceCW&&c.layout===d.place.layout&&c.side===m.side&&c.depthTest===m.depthTest&&c.depthWrite===m.depthWrite&&c.depthFunc===m.depthFunc&&c.colorWrite===m.colorWrite&&c.polygonOffset===m.polygonOffset&&c.blending===m.blending&&c.stencilWrite===m.stencilWrite;
   if(valid){const roles=twin.roles;for(let k=0;k<roles.length;k++)if(c.classes[k]!==this.classOf(u[roles[k]]?.value??null)){valid=false;break;}}
   if(valid){const names=twin.cubeNames;for(let k=0;k<names.length;k++)if(c.cubes[k]!==(u[names[k]]?.value??null)){valid=false;break;}}
   if(!valid){
    const classes=twin.roles.map(role=>this.classOf(u[role]?.value??null)),cubes=twin.cubeNames.map(n=>u[n]?.value??null);
    const stateKey=[m.side,m.depthTest,m.depthWrite,m.depthFunc,m.colorWrite,m.polygonOffset?m.polygonOffsetFactor+','+m.polygonOffsetUnits:'',m.blending,m.premultipliedAlpha,m.alphaToCoverage,m.stencilWrite,d.frontFaceCW?'cw':'ccw'].join('|');
    c={sig:String(twinIndex.get(twin)).padStart(3,'0')+'|'+d.place.layout.key+'|'+stateKey+'|'+classes.map(x=>x?this.classIndex(x):'-').join(',')+'|'+cubes.map(x=>x?x.id:'-').join(',')+'|o:'+(d.owner?d.owner.id:'-'),classes,cubes,stateKey,owner:d.owner,frontFaceCW:d.frontFaceCW,layout:d.place.layout,side:m.side,depthTest:m.depthTest,depthWrite:m.depthWrite,depthFunc:m.depthFunc,colorWrite:m.colorWrite,polygonOffset:m.polygonOffset,blending:m.blending,stencilWrite:m.stencilWrite};
    let id=this.sigIds.get(c.sig);if(id===undefined){id=this.sigIds.size;this.sigIds.set(c.sig,id);this.sigOrder=null;}c.sigId=id;
    sigs.set(m,c);this.stats.sigRebuilds=(this.stats.sigRebuilds||0)+1;
   }
   d.classes=c.classes;d.cubes=c.cubes;d.stateKey=c.stateKey;d.sig=c.sig;d.sigId=c.sigId;
  }
  // Sort by the signature's rank (its string order, ranked once per new signature), then three's order.
  if(!this.sigOrder){const keys=[...this.sigIds.keys()].sort();this.sigOrder=new Int32Array(this.sigIds.size);keys.forEach((k,rank)=>this.sigOrder[this.sigIds.get(k)]=rank);}
  const rank=this.sigOrder;for(const d of eligible)d.sortKey=rank[d.sigId];
  const ordered=scratch.ordered;for(let i=0;i<eligible.length;i++)ordered.push(eligible[i]);if(sort!==false)ordered.sort((a,b)=>a.sortKey-b.sortKey||a.order-b.order);
  this.stats.sortMs=performance.now()-tSort;if(bT)bmark('sort',tSort);
  // Capture-only builds (native-only mode, 12-11 Stage 3): the host draws from the packet, which record() builds from the
  // ordered entries alone; the twin tables (material, lights, bone and draw rows) are never uploaded in this mode, so packing
  // them was pure waste (Sandbox grid profile: ~2 ms of build self time a draw). The rows of a later uploading build are packed
  // fresh (a material row missing from a table is packed on first use). HaloPrototype.nativeCaptureLean=false packs as before.
  if(this.captureOnly===true&&globalThis.window?.HaloPrototype?.nativeCaptureLean!==false){
   camera.updateMatrixWorld();
   const rT=bT?performance.now():0;
   if(this.nativeCapture){try{const order=new Map();for(let i=0;i<items.length;i++)order.set(items[i],i);const properties=this.renderer.properties;
    this.nativeCapture.record(ordered,boneBase,boneCount,{phase,transparent,camera,rest,updated:shared,uniformsOf:m=>properties.get(m)?.uniforms??null,listIndexOf:it=>order.get(it)??0});}catch(error){this.stats.nativeCaptureError=String(error?.message||error);}}
   if(bT)bmark('record',rT);
   this.stats.uploadsSkipped=(this.stats.uploadsSkipped||0)+1;this.stats.leanBuilds=(this.stats.leanBuilds||0)+1;
   this.lastBuild={eligible:eligible.length,rest:rest.length,groups:0,twins:perTwin.size,lean:true,walkMs:+walkMs.toFixed(2),flushMs:+flushMs.toFixed(2),totalMs:+(performance.now()-started).toFixed(2),sortMs:+this.stats.sortMs.toFixed(2)};
   this.stats.buildMs=performance.now()-started;this.stats.draws+=eligible.length;
   return {eligible,rest,groups:scratch.groups};
  }
  // Tables, incremental: material rows persist per twin (packed every build, uploaded when their words changed);
  // the lights rows and the draw rows of this build are rewritten behind them and uploaded as one sub-image.
  camera.updateMatrixWorld();const m3=this.scratch.m3;
  // The GPU normal product assumes a rigid view: count any camera with a scaled world matrix (none expected).
  {const e=camera.matrixWorld.elements,sx=Math.hypot(e[0],e[1],e[2]),sy=Math.hypot(e[4],e[5],e[6]),sz=Math.hypot(e[8],e[9],e[10]);if(Math.abs(sx-1)>1e-5||Math.abs(sy-1)>1e-5||Math.abs(sz-1)>1e-5)this.stats.nonRigidCameraBuilds=(this.stats.nonRigidCameraBuilds||0)+1;}
  const tPack=performance.now();let packMaterialMs=0,packDrawMs=0,uploadMs=0,dirtyRows=0,materialRowsPacked=0;
  const drawCounts=scratch.drawCounts;for(const d of ordered)drawCounts.set(d.twin,(drawCounts.get(d.twin)||0)+1);
  const drawCursor=scratch.drawCursor;
  for(const [twin,t] of perTwin){
   const boneRows=twin.units.skinned&&boneCount?Math.ceil(boneCount*4/twin.table.width):0;
   const table=this.ensureTable(twin,phase,t.materials.size,t.lights.size,drawCounts.get(twin)||0,boneRows),region=table.regions.get(phase),words=table.width,data=table.data,scratch=table.scratch;
   // Material rows.
   const t0=performance.now(),packedThisTick=!!tickKey&&phase===''&&table.packedTick===tickKey;
   for(const material of t.materials){
    const rows=rowsOf(table);let row=rows.get(material);const fresh=row===undefined;if(fresh){row=table.materialCount++;rows.set(material,row);}
    if(!fresh&&packedThisTick){
     // Audit (HaloPrototype.objectBindlessTickRowsAudit): a row this tick already packed is packed again and compared, naming the
     // materials and words that changed within the tick (the stale rows seen on paused redraws with per-tick packing, 11-20).
     if(this.auditTickRows){const mp=props.get(material);let plan=twin.plans.get(mp.uniforms);if(plan){scratch.fill(0);packPlanned(plan,scratch,0,this.layerLookup);const base=row*words*4,diff=[];for(let k=0;k<words*4;k++)if(data[base+k]!==scratch[k]&&!(data[base+k]!==data[base+k]&&scratch[k]!==scratch[k]))diff.push(k);
      const audit=this.stats.tickRowsAudit??(this.stats.tickRowsAudit={checked:0,stale:0,byEntry:{},samples:[]});audit.checked++;if(diff.length){audit.stale++;for(const n of new Set(diff.map(k=>plan.entries.find(e=>e.base<=k&&k<e.base+(e.kind===4?e.size*e.stride*4:e.size??1))?.name??'?')))audit.byEntry[n]=(audit.byEntry[n]||0)+1;if(audit.samples.length<12)audit.samples.push({material:material.name||material.type,id:material.id,phase,words:diff.slice(0,12),entries:[...new Set(diff.map(k=>plan.entries.find(e=>e.base<=k&&k<e.base+(e.kind===4?e.size*e.stride*4:e.size??1))?.name??'?'))].slice(0,8)});}}}
     continue;}
    const mp=props.get(material);let plan=twin.plans.get(mp.uniforms);if(!plan){plan=materialPlan(twin.layout,mp.uniforms);twin.plans.set(mp.uniforms,plan);for(const n of plan.missing)this.stats.missingHolders[n]=(this.stats.missingHolders[n]||0)+1;}
    scratch.fill(0);packPlanned(plan,scratch,0,this.layerLookup);materialRowsPacked++;
    const base=row*words*4;let changed=fresh;if(!changed)for(let k=0;k<words*4;k++)if(data[base+k]!==scratch[k]&&!(data[base+k]!==data[base+k]&&scratch[k]!==scratch[k])){changed=true;break;}
    if(changed){data.set(scratch,base);table.dirtyMin=Math.min(table.dirtyMin,row);table.dirtyMax=Math.max(table.dirtyMax,row);dirtyRows++;}
   }
   if(phase===''&&tickKey)table.packedTick=tickKey;
   packMaterialMs+=performance.now()-t0;
   // Lights rows.
   const lightsBase=region.lightsBase;let li=0;const lightsRow=new Map();
   for(const [lights] of t.lights){const row=lightsBase+li++;lightsRow.set(lights,row);const base=row*words*4;data.fill(0,base,base+words*4);const first=t.draws.find(d=>(d.uniforms.objectSimpleLights?.value??null)===lights);const count=first?.uniforms.objectSimpleLightCount?.value??0;data[base+this.twin.LIGHTS_COUNT_WORD*4]=+count;if(lights)for(let i=0;i<160&&i<lights.length;i++)data[base+this.twin.LIGHTS_DATA*4+i]=lights[i];}
   region.lightsRow=lightsRow;region.serial++;drawCursor.set(twin,region.drawBase);
   // Bone rows (skinned twins): every eligible skeleton's matrices, four texels a bone, from the first bone row.
   region.boneRowsUsed=boneRows;
   if(boneRows){const bd=region.boneBase*words*4;for(const [skeleton,base] of boneBase)data.set(skeleton.boneMatrices.subarray(0,skeleton.bones.length*16),bd+base*16);}
  }
  // Draw rows in sorted order: consecutive within a twin (the sort key starts with the twin).
  const t1=performance.now();
  for(const d of ordered){
   const twin=d.twin,table=twin.table,region=table.regions.get(phase),words=table.width,data=table.data,row=drawCursor.get(twin);drawCursor.set(twin,row+1);d.drawRow=row;
   const base=row*words*4,object=d.item.object;
   data[base+this.twin.DRAW_HEAD*4]=rowsOf(table).get(d.material);data[base+this.twin.DRAW_HEAD*4+1]=d.skeleton?boneBase.get(d.skeleton):0;data[base+this.twin.DRAW_HEAD*4+2]=region.lightsRow.get(d.uniforms.objectSimpleLights?.value??null);data[base+this.twin.DRAW_HEAD*4+3]=d.skeleton?region.boneBase:0;
   if(d.skeleton){const b=object.bindMatrix.elements,bi=object.bindMatrixInverse.elements;for(let k=0;k<16;k++){data[base+this.twin.DRAW_BIND*4+k]=b[k];data[base+this.twin.DRAW_BIND_INVERSE*4+k]=bi[k];}}
   const e=object.matrixWorld.elements;for(let k=0;k<16;k++)data[base+this.twin.DRAW_MODEL*4+k]=e[k];
   // The model's inverse-transpose 3x3 (view-independent); the twin forms the view products from viewMatrix
   // (object-twin-sources.js drawLoads). DRAW_MODEL_VIEW is no longer written.
   m3.getNormalMatrix(object.matrixWorld);const n=m3.elements;for(let c=0;c<3;c++)for(let r=0;r<3;r++)data[base+(this.twin.DRAW_NORMAL+c)*4+r]=n[c*3+r];
   const sh=d.uniforms.objectSH?.value;if(sh)for(let k=0;k<40&&k<sh.length;k++)data[base+this.twin.DRAW_SH*4+k]=sh[k];else data.fill(0,base+this.twin.DRAW_SH*4,base+this.twin.DRAW_SH*4+40);
  }
  packDrawMs=performance.now()-t1;
  // Native 3D view (slice/native-view-objects.js): the presented tick's draws (world opaque, world transparents, the
  // first-person foreground phases), with their skeletons' bone bases, the build's phase and camera, recorded for the
  // host renderer (preview.js attaches nativeCapture when HaloPrototype.nativeView is on; the capture keeps the phases
  // of the presented picture and ignores tile and normals builds).
  if(this.nativeCapture){try{const order=new Map();for(let i=0;i<items.length;i++)order.set(items[i],i);const properties=this.renderer.properties;
   this.nativeCapture.record(ordered,boneBase,boneCount,{phase,transparent,camera,rest,uniformsOf:m=>properties.get(m)?.uniforms??null,listIndexOf:it=>order.get(it)??0});}catch(error){this.stats.nativeCaptureError=String(error?.message||error);}}
  // Uploads: the dirty material span, then lights + draw rows, per twin.
  // Capture-only builds (native-only mode: the host draws from the packet) upload nothing; the material dirty range waits
  // for the next uploading build, draw and bone rows are re-uploaded per build anyway.
  const t2=performance.now();if(this.captureOnly===true)this.stats.uploadsSkipped=(this.stats.uploadsSkipped||0)+1;else{gl.activeTexture(TEXTURE0+15);
  for(const [twin] of perTwin){const table=twin.table,words=table.width,data=table.data;gl.bindTexture(TEXTURE_2D,table.texture);
   if(table.dirtyMax>=table.dirtyMin){const from=table.dirtyMin,count=table.dirtyMax-table.dirtyMin+1;gl.texSubImage2D(TEXTURE_2D,0,0,from,words,count,gl.RGBA,gl.FLOAT,data.subarray(from*words*4,(from+count)*words*4));table.dirtyMin=Infinity;table.dirtyMax=-1;}
   // Lights and draw rows only use their first LIGHTS_WORDS / DRAW_WORDS words: upload that width with the table's
   // row stride (UNPACK_ROW_LENGTH), a third of the bytes.
   const region=table.regions.get(phase),from=region.lightsBase,end=drawCursor.get(twin);const narrow=Math.min(words,Math.max(this.twin.LIGHTS_WORDS,this.twin.DRAW_WORDS));
   if(end>from){gl.pixelStorei(gl.UNPACK_ROW_LENGTH,words);gl.texSubImage2D(TEXTURE_2D,0,0,from,narrow,end-from,gl.RGBA,gl.FLOAT,data.subarray(from*words*4,end*words*4));gl.pixelStorei(gl.UNPACK_ROW_LENGTH,0);}
   if(region.boneRowsUsed)gl.texSubImage2D(TEXTURE_2D,0,0,region.boneBase,words,region.boneRowsUsed,gl.RGBA,gl.FLOAT,data.subarray(region.boneBase*words*4,(region.boneBase+region.boneRowsUsed)*words*4));
   if(this.debugSteps){const err=gl.getError();if(err)(this.stats.glErrors??(this.stats.glErrors={}))['table upload '+words]=err;}}
  gl.bindTexture(TEXTURE_2D,null);}uploadMs=performance.now()-t2;
  Object.assign(this.stats,{packMaterialMs,packDrawMs,uploadMs,dirtyRows,materialRowsPacked});
  // Groups: consecutive draws of the sorted order with the same signature.
  const groups=scratch.groups;let group=null;
  for(const d of ordered){
   // Unsorted (three's order): a group also ends where three's list has an item the pass does not own between
   // two eligible ones, so the caller can draw each run of owned items in its place.
   if(!group||group.sig!==d.sig||(sort===false&&d.listIndex!==group.lastIndex+1)){group=scratch.group();group.sig=d.sig;group.twin=d.twin;group.layout=d.place.layout;group.classes=d.classes;group.cubes=d.cubes;group.stateKey=d.stateKey;group.material=d.material;group.frontFaceCW=d.frontFaceCW;group.owner=d.owner;group.first=d.drawRow;group.listStart=d.listIndex;group.lastIndex=d.listIndex;groups.push(group);}
   BuildScratch.push(group,d.count,d.firstIndex,d);
  }
  this.lastBuild={eligible:eligible.length,rest:rest.length,groups:groups.length,twins:perTwin.size,dirtyRows,walkMs:+walkMs.toFixed(2),flushMs:+flushMs.toFixed(2),totalMs:+(performance.now()-started).toFixed(2),packMaterialMs:+packMaterialMs.toFixed(2),packDrawMs:+packDrawMs.toFixed(2),uploadMs:+uploadMs.toFixed(2),sortMs:+this.stats.sortMs.toFixed(2)};
  this.stats.buildMs=performance.now()-started;this.stats.groups+=groups.length;this.stats.draws+=eligible.length;
  // Tick build cache (cache = the tick key): the groups (copied out of the scratch), the owned (object, material)
  // pairs and the table serials, for the tiles of this tick (reuse).
  if(cache!=null){const copy=groups.map(g=>({sig:g.sig,twin:g.twin,layout:g.layout,classes:g.classes,cubes:g.cubes,stateKey:g.stateKey,material:g.material,frontFaceCW:g.frontFaceCW,first:g.first,n:g.n,counts:g.counts.slice(0,g.n),offsets:g.offsets.slice(0,g.n),owner:g.owner,draws:null,listStart:g.listStart,lastIndex:g.lastIndex}));
   const owned=new Map();for(const d of eligible){const object=d.item.object;let set=owned.get(object);if(!set)owned.set(object,set=new Set());set.add(d.material);}
   const serials=new Map();for(const [twin] of perTwin)serials.set(twin,{layout:twin.table.layoutSerial,region:twin.table.regions.get(phase).serial});
   (this.tickBuilds??=new Map()).set(phase,{tickKey:cache,phase,groups:copy,owned,serials,eligible:eligible.length});this.stats.tickBuildsCached=(this.stats.tickBuildsCached||0)+1;}
  return {eligible,rest,groups};
 }
 // A tile of the presented tick: the cached build of this phase, to be submitted with the tile's camera, minus the
 // groups of the roots this view hides (its own body); owned says which list items it covers (the caller drops them;
 // three draws the rest, and the items the cache lacks (the presented view's hidden body) get a small build of their
 // own phase). null = no valid cache: another tick, a region rebuilt since, or a relayout.
 reuse(phase,{tickKey,hiddenOwners=null}){
  const cached=this.tickBuilds?.get(phase);if(!cached||cached.tickKey!==tickKey)return null;
  for(const [twin,s] of cached.serials){const table=twin.table,region=table.regions?.get(phase);if(!region||table.layoutSerial!==s.layout||region.serial!==s.region){this.stats.tickReuseStale=(this.stats.tickReuseStale||0)+1;return null;}}
  const groups=hiddenOwners&&hiddenOwners.size?cached.groups.filter(g=>!g.owner||!hiddenOwners.has(g.owner)):cached.groups;
  this.stats.tickReuses=(this.stats.tickReuses||0)+1;return {groups,owned:cached.owned,eligible:cached.eligible};
 }
 // The shared bone texture (RGBA32F, 1024 texels wide = 256 bones per row): the frame's skeletons at their bases.
 uploadBones(boneBase,boneCount){
  const gl=this.gl,W=1024,rows=Math.ceil(boneCount*4/W);
  if(!this.bones){const texture=gl.createTexture();gl.activeTexture(TEXTURE0+15);gl.bindTexture(TEXTURE_2D,texture);gl.texParameteri(TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texParameteri(TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);this.bones={texture,width:W,rows:0,data:null};}
  const bones=this.bones;
  if(rows>bones.rows){bones.rows=Math.max(rows,bones.rows*2,4);bones.data=new Float32Array(W*4*bones.rows);gl.activeTexture(TEXTURE0+15);gl.bindTexture(TEXTURE_2D,bones.texture);gl.texImage2D(TEXTURE_2D,0,gl.RGBA32F,W,bones.rows,0,gl.RGBA,gl.FLOAT,null);}
  const data=bones.data;for(const [skeleton,base] of boneBase)data.set(skeleton.boneMatrices.subarray(0,skeleton.bones.length*16),base*16);
  gl.activeTexture(TEXTURE0+15);gl.bindTexture(TEXTURE_2D,bones.texture);gl.texSubImage2D(TEXTURE_2D,0,0,0,W,rows,gl.RGBA,gl.FLOAT,data.subarray(0,W*4*rows));
  this.stats.bones=boneCount;this.stats.skeletons=boneBase.size;
 }
 // ---- submission --------------------------------------------------------------------------------------------
 // Draws the groups for the camera. profile: the view's exposure profile (null: radiance off, as the holders say).
 submit(groups,camera,{profile=null,state=this.renderer.state}={}){
  const started=performance.now(),gl=this.gl,multi=this.multi,props=this.renderer.properties;
  const cameraPosition=this.scratch.v3.setFromMatrixPosition(camera.matrixWorld),orthographic=camera.isOrthographicCamera===true;
  let currentTwin=null,currentLayout=null,boundClasses=new Array(ROLE_UNITS).fill(null),boundCubes=[null,null],currentEmission=NaN,twinSwitches=0,layoutSwitches=0,classBinds=0,drawCalls=0;
  for(const g of groups){
   const twin=g.twin;
   // A cached capture-only build submitted by a drawing view (tile reuse) may hold a twin that was never linked.
   if(twin.glPending){this.linkTwin(twin);this.stats.submitLinks=(this.stats.submitLinks||0)+1;}
   if(!twin.twin)continue;const L=twin.locations;
   if(currentTwin!==twin){gl.useProgram(twin.twin);currentTwin=twin;currentEmission=NaN;twinSwitches++;
    if(L.projectionMatrix)gl.uniformMatrix4fv(L.projectionMatrix,false,camera.projectionMatrix.elements);if(L.viewMatrix)gl.uniformMatrix4fv(L.viewMatrix,false,camera.matrixWorldInverse.elements);if(L.cameraPosition)gl.uniform3f(L.cameraPosition,cameraPosition.x,cameraPosition.y,cameraPosition.z);if(L.isOrthographic)gl.uniform1i(L.isOrthographic,orthographic?1:0);
    if(L.toneMappingExposure)gl.uniform1f(L.toneMappingExposure,this.renderer.toneMappingExposure);
    const binding=g.material.userData?.sceneRadianceBinding,holders=binding?.uniforms;
    const enabled=profile?true:!!holders?.nativeWorldEnabled?.value;
    if(L.nativeWorldEnabled)gl.uniform1i(L.nativeWorldEnabled,enabled?1:0);
    if(L.nativeWorldExposure)gl.uniform1f(L.nativeWorldExposure,profile?(binding?.exposure==='already-exposed'?1:profile.exposure):(holders?.nativeWorldExposure?.value??1));
    if(L.nativeWorldCompensation)gl.uniform1f(L.nativeWorldCompensation,profile?profile.alternateExposure:(holders?.nativeWorldCompensation?.value??1));
    if(L.nativeWorldRange)gl.uniform1f(L.nativeWorldRange,profile?profile.bloom.hdrScale:(holders?.nativeWorldRange?.value??128));
    gl.activeTexture(TEXTURE0+twin.units.table);gl.bindTexture(TEXTURE_2D,twin.table.texture);boundClasses.fill(null);boundCubes=[null,null];
   }
   // The emission compensation of this group's material: the pass profile's, else the value scene-radiance left on the holder.
   if(L.objectEmissionCompensation){const ec=profile?profile.alternateExposure:(g.material.userData?.nativeEmissionCompensation?.value??1);if(ec!==currentEmission){gl.uniform1f(L.objectEmissionCompensation,ec);currentEmission=ec;}}
   if(currentLayout!==g.layout){gl.bindVertexArray(g.layout.vao);currentLayout=g.layout;layoutSwitches++;
    // Attributes the twin reads but the layout lacks read the context's generic vertex value, which three never
    // sets for these names (no defaultAttributeValues on its built-in materials): the initial (0,0,0,1). Set
    // without querying three's locations (a query is a GPU-process round trip; the gate showed no difference).
    for(const a of twin.attributes){if(g.layout.names.includes(a.name))continue;gl.vertexAttrib4f(a.location,0,0,0,1);}}
   for(let i=0;i<g.classes.length;i++){const cls=g.classes[i];if(boundClasses[i]===cls)continue;gl.activeTexture(TEXTURE0+i);gl.bindTexture(TEXTURE_2D_ARRAY,cls.array);boundClasses[i]=cls;classBinds++;}
   for(let i=0;i<g.cubes.length;i++){const tex=g.cubes[i];if(boundCubes[i]===tex)continue;const glTex=tex?props.get(tex)?.__webglTexture??null:null;gl.activeTexture(TEXTURE0+twin.units.cube0+i);gl.bindTexture(TEXTURE_CUBE_MAP,glTex);boundCubes[i]=tex;}
   state.setMaterial(g.material,g.frontFaceCW);
   if(L.h3DrawBase)gl.uniform1i(L.h3DrawBase,g.first);
   if(multi){multi.multiDrawElementsWEBGL(gl.TRIANGLES,g.counts,0,gl.UNSIGNED_INT,g.offsets,0,g.n);drawCalls++;}
   else for(let i=0;i<g.n;i++){gl.uniform1i(L.h3DrawBase,g.first+i);gl.drawElements(gl.TRIANGLES,g.counts[i],gl.UNSIGNED_INT,g.offsets[i]);}
  }
  gl.bindVertexArray(null);
  this.stats.submitMs=performance.now()-started;this.lastSubmit={groups:groups.length,twinSwitches,layoutSwitches,classBinds,drawCalls,ms:+this.stats.submitMs.toFixed(2)};
  return {groups:groups.length,ms:this.stats.submitMs};
 }
 snapshot(){return {...this.stats,layouts:[...this.layouts.values()].map(l=>({key:l.key,vertices:l.vertexCount,indexBytes:l.index.used})),classes:[...this.classes.values()].map(c=>({key:c.key,layers:c.textures.length,copied:c.copied,capacity:c.capacity,dirty:!!c.dirty,compressed:!!c.compressed,pendingNames:c.textures.slice(c.copied,c.copied+3).map(t=>t?.name||t?.image?.src?.slice?.(-40)||t?.uuid?.slice(0,8)||null)})),lastBuild:this.lastBuild??null,lastSubmit:this.lastSubmit??null};}
 dispose(){const gl=this.gl;for(const l of this.layouts.values()){for(const a of l.attributes)gl.deleteBuffer(a.buffer);gl.deleteBuffer(l.index.buffer);gl.deleteVertexArray(l.vao);}for(const c of this.classes.values())if(c.array)gl.deleteTexture(c.array);if(this.copyFbo)gl.deleteFramebuffer(this.copyFbo);this.layouts.clear();this.classes.clear();}
}
