import * as T from './three.module.js';
import {rowFields,rowStride,rowQuadPositions,rowQuadUvs,rowQuadIndex,writeSampleRow,writeSpriteRow,writeRowView} from './particle-row-layout.js';
import {modelParticleAxes} from './equipment-particles.js';
const ZERO_MV=new Float64Array(16);
import {rowMaterialFor,rowLitMaterialFor,releaseRowLitMaterial} from './particle-batches.js';

// Particles as typed-array rows per particle system (HaloPrototype.particleRows, default on since 11-20).
// One scene object per live system (one effect instance x one particle_system block, all of its
// emitters) feeds the batcher's instanced material directly, so three.js sorts and draws one
// object per system instead of a Sprite per particle. The object's place in three's transparent
// sort follows the native rule (docs/threading-plan.md "Native transparent ordering", halo3.dll
// 0x1802A8A24 comparator / tag_test 0x140917530 add): sort layer first, then far to near by the
// system origin's view depth plus 0.05 x sort bias; a system's particles draw in buffer order.
// Default on since 2026-11-20: paused frames pixel-identical to the sprite path in 3D at 5700/5760 (Cyberdyne), three's transparent
// leftovers 305 -> 67 at the combat clock, ~0.8 ms a frame at p50; the rows follow the native per-system ordering rule.
// HaloPrototype.particleRows=false keeps the per-particle sprites.
export const particleRowsEnabled=()=>globalThis.window?.HaloPrototype?.particleRows!==false;
const SORT_BIAS_UNITS=0.05;
// Sort inputs the scene caches do not carry yet (effect particle_system "sort bias", particle
// render_method "sort layer"): desktop/tools/build-particle-sort-bias.cjs reads them from H3EK.
let sortTable=null,sortTableLoad=null;
export function setParticleSortTable(table){sortTable=table?.schema==='halo3-particle-sort-bias/v1'?table:null;sortTableLoad=Promise.resolve(sortTable);return sortTable;}
export function loadParticleSortTable(url='assets/particle-sort-bias.json'){
 return sortTableLoad??=fetch(url).then(r=>r.ok?r.json():null).then(setParticleSortTable).catch(()=>setParticleSortTable(null));
}
const layerOrder={'pre-pass':-0.5,normal:0,'post-pass':0.5};
// Layers that do not name their particle_system block (the projectile-particles assets: one layer per emitter, in tag order, with the
// event index only): each layer's system index from the effect's systems in the table (particle and emitter count, in tag order).
// A position among the event's layers is not the system index: a system with two emitters gives two layers.
// Result: [{effectPath, eventIndex, systemIndex}|null] per layer; null when the table has no such system.
export function particleLayerSystems(layers,pathOf){
 const slots=new Map(),cursor=new Map();
 return layers.map(layer=>{
  const path=pathOf(layer),event=layer.sourceEventIndex??layer.eventIndex,key=path+'|'+event;
  if(!slots.has(key)){const rows=[];for(const [e,s,p,n]of sortTable?.systems?.[path]||[])if(e===event)for(let i=0;i<Math.max(1,n);i++)rows.push([s,sortTable.particleNames[p]]);slots.set(key,rows);cursor.set(key,0);}
  const rows=slots.get(key);let at=cursor.get(key);while(at<rows.length&&rows[at][1]!==layer.source)at++;
  if(at===rows.length)return null;
  cursor.set(key,at+1);return {effectPath:path,eventIndex:event,systemIndex:rows[at][0]};
 });
}
// Effect path of a definition whose layers carry only a map tag index (scene.json equipment): the effects of the table that hold every
// (event, system, particle) of these layers. Several effects can match; they are accepted only when all give these systems the same bias.
let systemPaths=null,systemPathsTable=null;const matchedPaths=new WeakMap();
export function matchedEffectPath(layers,effectTag){
 if(!sortTable?.systems||!layers?.length)return null;
 let byTag=matchedPaths.get(layers);if(!byTag||byTag.table!==sortTable)matchedPaths.set(layers,byTag={table:sortTable,paths:new Map()});
 if(byTag.paths.has(effectTag))return byTag.paths.get(effectTag);
 if(systemPathsTable!==sortTable){systemPaths=new Map();systemPathsTable=sortTable;for(const [path,rows]of Object.entries(sortTable.systems))for(const [e,s,p]of rows){const k=e+':'+s+':'+sortTable.particleNames[p];let set=systemPaths.get(k);if(!set)systemPaths.set(k,set=new Set());set.add(path);}}
 const systems=new Map();for(const l of layers)if(l.effectTag===effectTag)systems.set(l.eventIndex+':'+l.systemIndex,l.source);
 let paths=null;for(const [key,source]of systems){const set=systemPaths.get(key+':'+source);paths=set?(paths?paths.filter(p=>set.has(p)):[...set]):[];if(!paths.length)break;}
 const biases=path=>[...systems.keys()].map(k=>sortTable.effects[path]?.[k]).join();
 const path=paths?.length&&paths.every(p=>biases(p)===biases(paths[0]))?paths[0]:null;
 byTag.paths.set(effectTag,path);return path;
}
export const particleSortTable=()=>sortTable;
// prt3 curvature of a layer; the table's value for layers exported without it. Any value above 0 bends the per-pixel lighting normal the
// same (H3EK particle_render_hlsl surface_basis normalizes tan(curvature) away).
export const particleCurvature=layer=>layer?.curvature??sortTable?.curvature?.[layer?.source]??0;
// Textures of a layer that the particle tag sets to wrap (address mode 0 with the override flag): bits 1 base, 2 alpha, 4 palette. Every
// other particle texture clamps, the option default. A fireball's frames start at u 5.48: clamped, the whole puff shows one edge texel.
export const particleWrap=layer=>{const a=sortTable?.address?.[layer?.source];return a?(a.base_map===0?1:0)|(a.alpha_map===0?2:0)|(a.palette===0?4:0):0;};
// near: the particle_system's [near fade range, near fade cutoff]; the table's values for layers exported without them.
export function particleSortInputs(layer,effectPath){
 let bias=layer.sortBias,sortLayer=layer.sortLayer;
 if(bias===undefined&&effectPath&&sortTable)bias=sortTable.effects?.[effectPath]?.[layer.eventIndex+':'+layer.systemIndex];
 if(sortLayer===undefined&&sortTable)sortLayer=sortTable.particles?.[layer.source];
 const near=layer.nearRange!==undefined?[layer.nearRange,layer.nearCutoff||0]:sortTable?.fades?.[effectPath]?.[layer.eventIndex+':'+layer.systemIndex]??null;
 return {near,biasUnits:(Number.isFinite(bias)?bias:0)*SORT_BIAS_UNITS,renderOrder:layerOrder[sortLayer]??0,resolved:Number.isFinite(bias)&&typeof sortLayer==='string'};
}
// Mesh particles (grenade-effects.js Vertical / ParallelToDirection quads) for the native view (11-24): the browser draws them as
// oriented meshes; the host draws one row object per event x layer whose rows carry the quad's world axes (matrixWorld columns 0
// and 1, the orientation and rotation included) instead of a billboard's scale (PARTICLE_FLAG.oriented). Same fields as a sprite row.
const liveMesh=new Set();
export const liveMeshRowSystems=()=>liveMesh;
export class MeshRowCollector{
 constructor(layer,owner){this.layer=layer;this.mesh=owner;this.capacity=0;this.count=0;this.data={array:null};this.world=null;this.material=null;this.origin=new T.Vector3();this.biasUnits=0;this.renderOrder=0;this.oriented=true;this.near=null;this.nearFade=null;liveMesh.add(this);}
 begin(origin,sort){this.count=0;this.material=null;this.nearFade=sort.near??null;this.origin.fromArray(origin);this.biasUnits=sort.biasUnits;this.sortResolved=sort.resolved;this.renderOrder=sort.renderOrder;}
 push(object,material,cx,cy){
  if(this.count>=this.capacity){const capacity=Math.max(16,2**Math.ceil(Math.log2(this.count+1))),data=new Float32Array(capacity*rowStride),world=new Float64Array(capacity*3);const near=new Float32Array(capacity*2);if(this.data.array){data.set(this.data.array);world.set(this.world);near.set(this.near);}this.data.array=data;this.world=world;this.near=near;this.capacity=capacity;}
  const i=this.count++,out=this.data.array,b=i*rowStride,e=object.matrixWorld.elements,u=material.userData.nativeUniforms;this.material??=material;
  this.near[i*2]=this.nearFade?.[0]>0?1/this.nearFade[0]:0;this.near[i*2+1]=this.nearFade?.[1]||0;
  this.world[i*3]=e[12];this.world[i*3+1]=e[13];this.world[i*3+2]=e[14];
  out[b]=0;out[b+1]=0;out[b+2]=0;out[b+3]=e[0];out[b+4]=e[1];out[b+5]=e[2];out[b+6]=0;out[b+7]=e[4];out[b+8]=e[5];out[b+9]=e[6];out[b+10]=cx;out[b+11]=cy;material.color.toArray(out,b+12);out[b+15]=material.opacity;
  u.nativeFrame.value.toArray(out,b+16);u.nativeFrameNext.value.toArray(out,b+20);u.nativeFrameUvScales.value.toArray(out,b+24);u.nativeMirror.value.toArray(out,b+26);u.nativeScroll.value.toArray(out,b+28);out[b+30]=u.nativePaletteV.value;out[b+31]=u.nativeBlackPoint.value;out[b+32]=u.nativeFrameBlend.value;
 }
 end(){if(!this.count)this.material=null;}
 dispose(){liveMesh.delete(this);this.count=0;this.data.array=null;this.world=null;this.material=null;}
}
// Model particles (equipment-scene.js: particle layers with a model, e.g. the bubble shield's shield_sphere_glow / hex_glow, the power
// drain's glow_sphere) for the native view: the browser draws each particle as a Mesh of the particle model; the host draws one row
// object per lifetime x layer with the model's geometry (header word 68, packet section 1) instanced over the rows. A row carries the
// particle mesh's three matrixWorld columns (fields 3-5, 7-9, 0-2) and world point, then the sprite row's colour / frame / uv fields.
// fade: the layer's equipmentFade vector (near and edge fade, applied per vertex by the host as the browser's vertex stage does).
export class ModelRowCollector{
 constructor(layer,owner,geometry,{fade=[0,0,0,0],edgeFade=false,doubleSided=true,distortion=null}={}){this.layer=layer;this.distortion=distortion;this.mesh=owner;this.geometry=geometry;this.fade=fade;this.edgeFade=edgeFade;this.doubleSided=doubleSided;this.capacity=0;this.count=0;this.data={array:null};this.world=null;this.material=null;this.origin=new T.Vector3();this.biasUnits=0;this.renderOrder=0;this.model=true;liveMesh.add(this);}
 begin(origin,sort){this.count=0;this.material=null;this.origin.fromArray(origin);this.biasUnits=sort.biasUnits;this.sortResolved=sort.resolved;this.renderOrder=sort.renderOrder;}
 push(object,material){
  if(this.count>=this.capacity){const capacity=Math.max(4,2**Math.ceil(Math.log2(this.count+1))),data=new Float32Array(capacity*rowStride),world=new Float64Array(capacity*3);if(this.data.array){data.set(this.data.array);world.set(this.world);}this.data.array=data;this.world=world;this.capacity=capacity;}
  const i=this.count++,out=this.data.array,b=i*rowStride,e=object.matrixWorld.elements,u=material.userData.nativeUniforms;this.material??=material;
  this.world[i*3]=e[12];this.world[i*3+1]=e[13];this.world[i*3+2]=e[14];
  out[b]=e[8];out[b+1]=e[9];out[b+2]=e[10];out[b+3]=e[0];out[b+4]=e[1];out[b+5]=e[2];out[b+6]=0;out[b+7]=e[4];out[b+8]=e[5];out[b+9]=e[6];out[b+10]=0;out[b+11]=0;material.color.toArray(out,b+12);out[b+15]=material.opacity;
  u.nativeFrame.value.toArray(out,b+16);u.nativeFrameNext.value.toArray(out,b+20);u.nativeFrameUvScales.value.toArray(out,b+24);u.nativeMirror.value.toArray(out,b+26);u.nativeScroll.value.toArray(out,b+28);out[b+30]=u.nativePaletteV.value;out[b+31]=u.nativeBlackPoint.value;out[b+32]=u.nativeFrameBlend.value;
 }
 // A finished row of an earlier picture (particle-debris.js: a casing at rest).
 pushRow(row,world){
  if(this.count>=this.capacity){const capacity=Math.max(4,2**Math.ceil(Math.log2(this.count+1))),data=new Float32Array(capacity*rowStride),points=new Float64Array(capacity*3);if(this.data.array){data.set(this.data.array);points.set(this.world);}this.data.array=data;this.world=points;this.capacity=capacity;}
  const i=this.count++;this.data.array.set(row,i*rowStride);this.world[i*3]=world[0];this.world[i*3+1]=world[1];this.world[i*3+2]=world[2];
 }
 end(){if(!this.count)this.material=null;}
 dispose(){liveMesh.delete(this);this.count=0;this.data.array=null;this.world=null;this.material=null;}
}
// World matrix of a particle model: modelParticleAxes (type and tumble axis), the particle's size, aspect along the model's x.
const object4=new T.Matrix4(),axisX=new T.Vector3(),axisY=new T.Vector3(),axisZ=new T.Vector3();
export function poseModelParticle(mesh,e,p,emitter,position){
 const [x,y,z]=modelParticleAxes(e.style,p,emitter),w=p.size*p.aspect,s=p.size;
 object4.makeBasis(axisX.set(x[0]*w,x[1]*w,x[2]*w),axisY.set(y[0]*s,y[1]*s,y[2]*s),axisZ.set(z[0]*s,z[1]*s,z[2]*s)).setPosition(position[0],position[1],position[2]);
 mesh.matrix.copy(object4);mesh.matrixWorld.copy(object4);mesh.matrixWorldNeedsUpdate=false;
}
// Effects move step 1 (12-11): when `on` (native-only main view), equipment-particles layers of a row system are stepped by the host:
// the system keeps {layer, seed, age, clock, start, end, matrix} per emitter in `programs` (native-view-objects.js section 18) and no
// rows. `check`: the browser also evaluates its rows; the host steps the programs and compares, drawing the browser's rows.
export const hostParticlePrograms={on:false,check:false};
// A definition for the host with every number as its float64 bits (hex): the host never re-parses a decimal.
const programBits=new Float64Array(1),programWords=new Uint32Array(programBits.buffer);
export const programHex=v=>{programBits[0]=v;return programWords[1].toString(16).padStart(8,'0')+programWords[0].toString(16).padStart(8,'0');};
export const programJson=o=>JSON.stringify(o,(k,v)=>typeof v==='number'?programHex(v):v);
export const systemKey=layer=>(layer.eventIndex??0)+':'+(layer.systemIndex??0);
const live=new Set();
export const liveParticleRowSystems=()=>live;
export class ParticleRowSystem{
 constructor(layer,textures,{lit=false}={}){
  this.layer=layer;this.textures=textures;this.lit=lit;this.capacity=0;this.count=0;this.data=null;this.world=null;
  const geometry=this.geometry=new T.InstancedBufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(rowQuadPositions,3));geometry.setAttribute('uv',new T.Float32BufferAttribute(rowQuadUvs,2));geometry.setIndex(rowQuadIndex);geometry.instanceCount=0;
  this.material=lit?rowLitMaterialFor(layer,textures):rowMaterialFor(layer,textures);
  const mesh=this.mesh=new T.Mesh(geometry,this.material);mesh.frustumCulled=false;mesh.visible=false;mesh.name=layer.source||'particle-rows';mesh.userData.particleRows=this;
  this.origin=new T.Vector3();this.biasUnits=0;this.sortResolved=false;this.nearFade=null;this.programs=[];live.add(this);
 }
 reserve(count){
  if(count<=this.capacity)return;
  const capacity=Math.max(16,2**Math.ceil(Math.log2(count))),data=new T.InstancedInterleavedBuffer(new Float32Array(capacity*rowStride),rowStride).setUsage(T.DynamicDrawUsage),world=new Float64Array(capacity*3),near=new Float32Array(capacity*2);
  if(this.data){data.array.set(this.data.array);world.set(this.world);near.set(this.near);}
  // A grown system swaps in a larger interleaved buffer. Three frees only the buffers a geometry holds when it is disposed,
  // so each replaced buffer stayed allocated in GL for the session (12-12: ~8,000 buffers / 160 MB after 2 min of Assembly).
  // Disposing first frees the current buffers; three uploads the new ones on next use (dynamic-effect-geometry.js does the same).
  if(this.data)this.geometry.dispose();
  this.near=near;
  let offset=0;for(const [name,size]of Object.entries(rowFields)){this.geometry.setAttribute(name,new T.InterleavedBufferAttribute(data,size,offset));offset+=size;}
  this.data=data;this.world=world;this.capacity=capacity;
 }
 // A system's rows for one presented tick: begin, push every rendered sample in emission order
 // (emitters in layer order), end.
 begin(origin,sort){this.count=0;this.programs.length=0;this.effectProgram=null;this.nearFade=sort.near??null;this.origin.fromArray(origin);this.biasUnits=sort.biasUnits;this.sortResolved=sort.resolved;this.mesh.renderOrder=sort.renderOrder;}
 // near: per row {1 / near range, near cutoff} of the row's particle system (particle_render: alpha *= saturate(near_range x
 // (depth - near_cutoff)), every particle that is not first person); 0 = no fade data. Read by native-view-objects.js.
 push(p,e,clock){if(this.count>=this.capacity)this.reserve(this.count+1);const i=this.count++;writeSampleRow(this.data.array,i*rowStride,this.world,i*3,p,e,clock);this.near[i*2]=e.nearRange>0?1/e.nearRange:0;this.near[i*2+1]=e.nearCutoff||0;}
 // A row from an evaluated sprite (grenade-effects.js keeps its per-particle evaluation on detached Sprite carriers):
 // the batcher's reading of the sprite (writeSpriteRow) with the world point from its matrixWorld; the view fields
 // are filled per camera (fillView), the same arithmetic as the sprite path's modelView translation.
 pushSprite(object,material){if(this.count>=this.capacity)this.reserve(this.count+1);const i=this.count++;const e=object.matrixWorld.elements;this.world[i*3]=e[12];this.world[i*3+1]=e[13];this.world[i*3+2]=e[14];writeSpriteRow(this.data.array,i*rowStride,object,material,ZERO_MV);{const l=material.userData?.nativeParticleSource?.layer,range=l?.nearRange??this.nearFade?.[0];this.near[i*2]=range>0?1/range:0;this.near[i*2+1]=(l?.nearCutoff??this.nearFade?.[1])||0;}}
 setLighting(sh){const u=this.material.userData.nativeUniforms;if(sh){u.nativeLightingSH.value.set(sh);u.nativeLightingEnabled.value=1;}else u.nativeLightingEnabled.value=0;}
 end(){const count=this.count;this.geometry.instanceCount=count;this.mesh.visible=count>0;this.viewCamera=null;this.viewVersion=-1;
  if(count){this.data.clearUpdateRanges();this.data.addUpdateRange(0,count*rowStride);this.data.needsUpdate=true;}}
 // Camera-space positions of the rows (field batchView) for this camera; the rest of the row is
 // camera independent. Same arithmetic as the batcher's per-sprite matrix product.
 fillView(camera){
  if(!this.count)return;const ae=camera.matrixWorldInverse.elements,out=this.data.array,world=this.world;
  for(let i=0;i<this.count;i++)writeRowView(out,i*rowStride,world,i*3,ae);
  this.data.clearUpdateRanges();this.data.addUpdateRange(0,this.count*rowStride);this.data.needsUpdate=true;
 }
 dispose(){live.delete(this);this.mesh.removeFromParent();this.geometry.dispose();if(this.lit)releaseRowLitMaterial(this.layer,this.material);this.data=null;this.world=null;this.count=0;}
}
// A hidden drawable with a row object's exact geometry layout and material, retained under an
// effect-preparation group so the world pass prepares (and certifies) the program before the
// first live system needs it. Lit layers hand their pooled per-system materials back at once.
export function particleRowHolder(layer,textures,{lit=false}={}){
 const system=new ParticleRowSystem(layer,textures,{lit});system.reserve(16);live.delete(system);
 const mesh=system.mesh;mesh.visible=false;mesh.name=(layer.source||'particle-rows')+':holder';mesh.userData.particleRows=null;mesh.userData.particleRowHolder=true;
 if(lit)releaseRowLitMaterial(layer,system.material);
 return {mesh,material:system.material,dispose(){mesh.removeFromParent();system.geometry.dispose();}};
}
// Before a render with `camera`: view positions of every live system.
export function fillParticleRows(camera){let filled=0;for(const system of live){if(!system.count||!system.mesh.visible)continue;system.fillView(camera);filled++;}return filled;}
const sortPoint=new T.Vector4(),forward=new T.Vector3(),projScreen=new T.Matrix4();
// three's transparent sort key for a row object: the clip-space z of the system origin moved along
// the camera forward by the bias (view depth + 0.05 x sort bias), as native sorts the system.
export function particleRowSortDepth(system,camera){
 const m=camera.matrixWorld.elements;forward.set(-m[8],-m[9],-m[10]).normalize();projScreen.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
 const o=system.origin,b=system.biasUnits;sortPoint.set(o.x+forward.x*b,o.y+forward.y*b,o.z+forward.z*b,1).applyMatrix4(projScreen);return sortPoint.z;
}
// On three's transparent list before its sort: replace the row objects' z by the native sort key.
export function adjustParticleRowDepth(items,camera){
 if(!live.size)return 0;let adjusted=0;
 for(let i=0;i<items.length;i++){const item=items[i],system=item.object?.userData?.particleRows;if(!system)continue;item.z=particleRowSortDepth(system,camera);adjusted++;}
 return adjusted;
}
