// Object pass replay (docs/threading-plan.md, Stage 4 item 3: "one renderer, many views").
//
// Three's render costs ~10 us per material switch because setProgram re-derives and re-uploads
// uniforms, packs the object block and rebinds textures on every draw, and it does so once per
// view. Here a tick's opaque world draws are captured once, from one three render whose GL draw
// calls are suppressed (the "record": three still runs its whole per-draw setup, so every program,
// VAO, texture unit, uniform buffer and uniform value is exactly what three would bind), and each
// view then replays the records with a submitter that binds state directly:
//   - the program and VAO three bound for the draw;
//   - the texture units the program's samplers read, with the textures three had bound there;
//   - the uniform buffers three bound (the NativeObjectBlock of the material);
//   - the material's uniform image: three's own uniform cache (SingleUniform.cache) at the draw,
//     re-sent through three's own typed setters (u.setValue), which diff against and update that
//     same cache, so three's view of the GL uniform state stays exact after a replay;
//   - per view: projectionMatrix, viewMatrix, cameraPosition, isOrthographic, logDepthBufFC per
//     program, modelViewMatrix and normalMatrix per draw (computed as renderObject does), and the
//     scene radiance uniforms from the view's exposure profile;
//   - per draw: three's fixed-function state through renderer.state.setMaterial and the recorded
//     draw call.
// The record is camera-independent: it is taken with a camera whose projection passes every
// object within 1e6 units (frustum culling off, every layer on). A view culls and sorts the
// records exactly as three's projectObject and painterSortStable do (bounding spheres through
// three's Frustum, z from the projected sphere centre), so the parts drawn and their order equal
// the single-view route for that camera. Transparent objects (depth-sorted and rebuilt per view by
// the particle batches) are not recorded; the caller renders them through three after the replay.
//
// Not replayable (the caller falls back to three for the view, counted in stats.fallbacks):
// a structured (struct/array-of-struct) uniform, a BatchedMesh multi-draw, a custom
// object.onBeforeRender or material.onBeforeRender (they may read the camera), a scene light other
// than ambient (view-space light uniforms), lines and points.
//
// Import-free on purpose: three's classes come in through `three` (Frustum, Matrix3, Matrix4,
// Vector3, Vector4, Sphere, PerspectiveCamera, Object3D, Material) so the offline test can drive it with fakes.
export const perViewUniformNames=['projectionMatrix','viewMatrix','cameraPosition','isOrthographic','logDepthBufFC'];
export const perDrawUniformNames=['modelViewMatrix','normalMatrix'];
const perObjectUniformNames=['modelMatrix','bindMatrix','bindMatrixInverse','morphTargetBaseInfluence','morphTargetsTextureSize','center'];
const liveObjectArrayNames=['morphTargetInfluences'];
const radianceUniformNames=['nativeWorldEnabled','nativeWorldExposure','nativeWorldCompensation','nativeWorldRange'];
const SAMPLER_TARGETS=new Map([[0x8b5e,0xde1],[0x8d66,0xde1],[0x8dca,0xde1],[0x8dd2,0xde1],[0x8b62,0xde1],[0x8b5f,0x806f],[0x8dcb,0x806f],[0x8dd3,0x806f],[0x8b60,0x8513],[0x8dcc,0x8513],[0x8dd4,0x8513],[0x8dc5,0x8513],[0x8dc1,0x8c1a],[0x8dcf,0x8c1a],[0x8dd7,0x8c1a],[0x8dc4,0x8c1a]]);
const TARGET_SLOT=new Map([[0xde1,0],[0x806f,1],[0x8513,2],[0x8c1a,3]]);
const DRAW_CALLS=['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced','drawRangeElements'];
const UNIFORM_CALLS=/^uniform(?:[1-4][fiu]i?v?|Matrix[234](?:x[234])?fv)$/;
const UNIFORM_BUFFER=0x8a11,TEXTURE0=0x84c0;
// three r180 WebGLRenderLists opaque comparator (verbatim, on the record's fields).
export function painterSortStable(a,b){
 if(a.groupOrder!==b.groupOrder)return a.groupOrder-b.groupOrder;
 else if(a.renderOrder!==b.renderOrder)return a.renderOrder-b.renderOrder;
 else if(a.materialId!==b.materialId)return a.materialId-b.materialId;
 else if(a.z!==b.z)return a.z-b.z;
 else return a.id-b.id;
}
// The group order three's projectObject carries to an object: the renderOrder of the nearest
// Group ancestor (0 at the scene).
export function groupOrderOf(object){for(let at=object.parent;at;at=at.parent)if(at.isGroup)return at.renderOrder;return 0;}
// A draw of the presented tick's world may replay the record (slice/world-tick.js decided this
// draw keeps the presented world); preview.js publishes the decision on slicePreview.worldTick().
export function tickReuse(){try{return globalThis.window?.slicePreview?.worldTick?.()?.last?.reuse===true;}catch{return false;}}
function copyCache(cache){return cache.length?Array.from(cache):null;}
// The material's NativeObjectBlock (three patch MCC_OBJECT_UNIFORM_BLOCK_V1): three packs it from the material's
// uniform holders at every material refresh and uploads it when a word changed. A reused record would otherwise
// draw with the block as packed at record time, while the view side keeps changing holders (per-object lighting
// after a camera change, exposure). The packing rules are the patch's: floats fround-compared, ints |0, bools 0/1,
// vectors by x..w / r,g,b / array-likes, arrays element by element with the block's stride.
function putWord(word,kind,value,f32,i32){if(kind===0){const x=Math.fround(+value),old=f32[word];if(old===x||(x!==x&&old!==old))return false;f32[word]=x;return true;}const x=kind===2?(value?1:0):value|0;if(i32[word]===x)return false;i32[word]=x;return true;}
function putVector(word,kind,components,v,f32,i32){if(typeof v==='number'||typeof v==='boolean')return putWord(word,kind,v,f32,i32);let changed=false;
 if(typeof v.x==='number'){if(putWord(word,kind,v.x,f32,i32))changed=true;if(putWord(word+1,kind,v.y,f32,i32))changed=true;if(components>2&&putWord(word+2,kind,v.z,f32,i32))changed=true;if(components>3&&putWord(word+3,kind,v.w,f32,i32))changed=true;return changed;}
 if(v.isColor===true){if(putWord(word,kind,v.r,f32,i32))changed=true;if(putWord(word+1,kind,v.g,f32,i32))changed=true;if(putWord(word+2,kind,v.b,f32,i32))changed=true;return changed;}
 for(let c=0;c<components&&c<v.length;c++)if(putWord(word+c,kind,v[c],f32,i32))changed=true;return changed;}
export function packObjectBlock(block,values){
 const layout=block.layout;if(!layout)return false;let resolved=block.refs?.get(values);
 if(!resolved||resolved.layout!==layout){resolved={layout,refs:layout.members.map(m=>values[m.name])};block.refs?.set(values,resolved);}
 const refs=resolved.refs,members=layout.members,f32=block.f32,i32=block.i32;let changed=false;
 for(let i=0,n=members.length;i<n;i++){const u=refs[i];if(u===undefined||u===null)continue;const v=u.value;if(v===undefined||v===null)continue;const m=members[i];
  if(m.size===1){if(m.components===1?putWord(m.word,m.kind,v,f32,i32):putVector(m.word,m.kind,m.components,v,f32,i32))changed=true;continue;}
  if(typeof v[0]==='number'||typeof v[0]==='boolean'){for(let e=0;e<m.size;e++)for(let c=0;c<m.components;c++){const k=e*m.components+c;if(k>=v.length)break;if(putWord(m.word+e*m.stride+c,m.kind,v[k],f32,i32))changed=true;}}
  else{for(let e=0;e<m.size&&e<v.length;e++)if(v[e]!==undefined&&v[e]!==null&&putVector(m.word+e*m.stride,m.kind,m.components,v[e],f32,i32))changed=true;}}
 return changed;}
function sendCached(gl,u,value){u.setValue(gl,value.length===1?value[0]:value);}
export class ObjectPassReplay{
 constructor(renderer,three){
  this.renderer=renderer;this.gl=renderer.getContext();this.three=three;
  this.shadow={program:null,vao:null,unit:0,textures:new Map(),ubos:new Map()};
  this.installed=false;this.recording=false;this.swallow=true;this.live=false;this.pendingDraw=null;this.unknownVersion=0;
  // partial: a live record holds what the presented view drew; completeRecord adds what it culled or hid.
  this.programs=new WeakMap();this.records=[];this.recorded=false;this.partial=false;this.recordedObjects=new Set();this.unsupported=null;this.recordSequence=0;this.drawSequence=-1;
  this.viewStamp=0;this.recordCamera=null;this.epsilon=1e-6;this.touchedBindings=new Set();this.lastSubmit=null;this.planStats={culled:0,hidden:0,stale:0};this.staleObjects=new Set();
  this.stats={records:0,recordMs:0,recordCalls:0,submits:0,submitMs:0,draws:0,culled:0,hidden:0,stale:0,programSwitches:0,vaoSwitches:0,textureBinds:0,bufferBinds:0,imageSends:0,blockPacks:0,blockUploads:0,genericAttributes:0,fallbacks:{},invalidations:0};
  this.scratch={m3:new three.Matrix3(),v3:new three.Vector3(),v4:new three.Vector4(),frustum:new three.Frustum(),projScreen:new three.Matrix4(),sphere:three.Sphere?new three.Sphere():null,list:[]};
 }
 // Wraps the context once. The shadow follows every caller (three and the map pass alike) so a
 // replay can diff against the true GL binding state; while recording, draw calls are swallowed
 // and uniform calls bump the current program's image version.
 install(){
  if(this.installed)return;this.installed=true;
  const gl=this.gl,self=this,shadow=this.shadow,wrapped=new Set();
  const wrap=(name,before)=>{if(wrapped.has(name))return;const original=gl[name];if(typeof original!=='function')return;wrapped.add(name);gl[name]=function(...args){if(before(args)===true)return undefined;return original.apply(this===undefined||this===globalThis?gl:this,args);};};
  wrap('useProgram',([p])=>{shadow.program=p??null;});
  wrap('bindVertexArray',([v])=>{shadow.vao=v??null;});
  wrap('activeTexture',([u])=>{shadow.unit=u-TEXTURE0;});
  wrap('bindTexture',([target,texture])=>{const slot=TARGET_SLOT.get(target);if(slot!==undefined)shadow.textures.set(shadow.unit*4+slot,texture??null);});
  wrap('deleteTexture',([texture])=>{if(!texture)return;for(const [k,v]of shadow.textures)if(v===texture)shadow.textures.set(k,null);});
  wrap('bindBufferBase',([target,binding,buffer])=>{if(target===UNIFORM_BUFFER){shadow.ubos.set(binding,buffer??null);if(self.recording)self.touchedBindings.add(binding);}});
  wrap('bindBufferRange',([target,binding,buffer])=>{if(target===UNIFORM_BUFFER){shadow.ubos.set(binding,buffer??null);if(self.recording)self.touchedBindings.add(binding);}});
  wrap('deleteBuffer',([buffer])=>{if(!buffer)return;for(const [k,v]of shadow.ubos)if(v===buffer)shadow.ubos.set(k,null);});
  const names=new Set(Object.getOwnPropertyNames(gl));for(let proto=Object.getPrototypeOf(gl);proto&&proto!==Object.prototype;proto=Object.getPrototypeOf(proto))for(const name of Object.getOwnPropertyNames(proto))names.add(name);
  for(const name of names){
   if(!UNIFORM_CALLS.test(name))continue;
   wrap(name,([addr])=>{if(!self.recording)return;const info=shadow.program?self.programs.get(shadow.program):null;if(!info){self.unknownVersion++;return;}if(!info.skip.has(addr))info.version++;});
  }
  // A suppressed record swallows the draw; a live record (the presented view's own render) lets it through.
  for(const name of DRAW_CALLS)wrap(name,args=>{if(!self.recording)return;self.pendingDraw={fn:name,args:Array.from(args)};return self.swallow?true:undefined;});
 }
 // Per GL program: three's uniform objects classified once.
 programInfo(program){
  let info=this.programs.get(program.program);if(info)return info;
  const uniforms=program.getUniforms(),map=uniforms.map,skip=new Set(),samplers=[],image=[],arrays=[],objectUniforms=[],liveArrays=[];let unsupported=null;
  const perView=new Set(perViewUniformNames),perDraw=new Set(perDrawUniformNames),perObject=new Set(perObjectUniformNames),live=new Set(liveObjectArrayNames),radiance=new Set(radianceUniformNames);
  for(const u of uniforms.seq){
   if(u.seq){unsupported??='structured uniform '+u.id;continue;}
   const target=SAMPLER_TARGETS.get(u.type);
   if(target!==undefined){samplers.push({u,target,array:u.size!==undefined});skip.add(u.addr);continue;}
   if(perView.has(u.id)||perDraw.has(u.id)||radiance.has(u.id)){skip.add(u.addr);continue;}
   if(perObject.has(u.id)){objectUniforms.push(u);skip.add(u.addr);continue;}
   if(live.has(u.id)){liveArrays.push(u);skip.add(u.addr);continue;}
   if(u.size!==undefined){arrays.push(u);continue;}
   image.push(u);
  }
  info={program:program.program,map,attributes:typeof program.getAttributes==='function'?program.getAttributes():null,skip,samplers,image,arrays,objectUniforms,liveArrays,unsupported,version:0,snapshotVersion:-1,snapshot:null,viewStamp:-1,lastImage:null,lastRadiance:null};
  this.programs.set(program.program,info);return info;
 }
 // The camera whose frustum passes everything within 1/epsilon of the origin: the planes of
 // diag(e,e,e,1) x view normalise to the view axes with a 1/e offset.
 recordingCamera(camera){
  const rec=this.recordCamera??(this.recordCamera=new this.three.PerspectiveCamera());
  rec.matrixAutoUpdate=false;rec.matrixWorldAutoUpdate=false;
  rec.matrixWorld.copy(camera.matrixWorld);rec.matrixWorldInverse.copy(camera.matrixWorldInverse);
  const e=this.epsilon;rec.projectionMatrix.set(e,0,0,0,0,e,0,0,0,0,e,0,0,0,0,1);rec.projectionMatrixInverse.copy(rec.projectionMatrix).invert();
  rec.layers.mask=0xffffffff;rec.near=camera.near;rec.far=camera.far;rec._reversedDepth=camera.reversedDepth===true;
  return rec;
 }
 // Captures this tick's opaque world draws. render(recordCamera) must run three's render of the
 // scene (with the transparent lists emptied by the caller's list hook). Nothing is drawn.
 record(scene,camera,render){
  this.install();
  const started=performance.now();this.records.length=0;this.recordedObjects.clear();this.unsupported=null;this.touchedBindings.clear();this.recorded=false;this.partial=false;
  for(const child of scene.children)if(child.isLight&&!child.isAmbientLight){this.unsupported='scene light '+child.type;break;}
  const rec=this.recordingCamera(camera);
  this.capture({live:false},()=>render(rec));
  this.recorded=true;this.recordSequence++;
  this.stats.records=this.records.length;this.stats.recordCalls++;this.stats.recordMs=performance.now()-started;
  if(this.unsupported)this.stats.fallbacks[this.unsupported]=(this.stats.fallbacks[this.unsupported]||0)+1;
  return !this.unsupported;
 }
 // The presented view's own render as the tick's record: render() runs three's real render of the scene for the
 // view's camera (draws go through, only its opaque draws are captured). The record is partial afterwards: what the
 // view culled or hid is added by completeRecord before any other view replays it. Costs the view the capture only.
 recordLive(scene,render){
  this.install();
  const started=performance.now();this.records.length=0;this.recordedObjects.clear();this.unsupported=null;this.touchedBindings.clear();this.recorded=false;this.partial=true;
  for(const child of scene.children)if(child.isLight&&!child.isAmbientLight){this.unsupported='scene light '+child.type;break;}
  const result=this.capture({live:true},render);
  this.recorded=true;this.recordSequence++;
  this.stats.liveRecords=(this.stats.liveRecords||0)+1;this.stats.liveRecordMs=performance.now()-started;this.stats.liveRecordDraws=this.records.length;
  if(this.unsupported)this.stats.fallbacks[this.unsupported]=(this.stats.fallbacks[this.unsupported]||0)+1;
  return result;
 }
 // Adds the objects a live record did not see (its view culled or hid them): render(recordCamera) runs three's
 // suppressed render with the caller's list hook keeping only objects outside recordedObjects. Nothing is drawn.
 completeRecord(camera,render){
  if(!this.partial)return !this.unsupported;
  const started=performance.now(),before=this.records.length;
  const rec=this.recordingCamera(camera);
  this.capture({live:false,skipRecorded:true},()=>render(rec));
  this.partial=false;
  this.stats.records=this.records.length;this.stats.completions=(this.stats.completions||0)+1;this.stats.completeMs=performance.now()-started;this.stats.completedDraws=this.records.length-before;
  if(this.unsupported)this.stats.fallbacks[this.unsupported]=(this.stats.fallbacks[this.unsupported]||0)+1;
  return !this.unsupported;
 }
 // Runs render with three's renderBufferDirect hooked: every opaque draw three issues is appended to the records.
 capture({live,skipRecorded=false},render){
  const renderer=this.renderer,records=this.records,recordedObjects=this.recordedObjects;
  const original=renderer.renderBufferDirect,self=this,objectProto=this.three.Object3D?.prototype,materialProto=this.three.Material?.prototype,shadow=this.shadow;
  renderer.renderBufferDirect=function(passCamera,passScene,geometry,material,object,group){
   self.pendingDraw=null;
   original.call(this,passCamera,passScene,geometry,material,object,group);
   const draw=self.pendingDraw;self.pendingDraw=null;if(!draw)return;
   // A live render draws the view's transparents too; the record holds opaque world draws only. A completion
   // pass adds only objects the live record did not see (the caller's list hook usually filters them first).
   if(live&&material.transparent===true)return;
   if(skipRecorded&&recordedObjects.has(object))return;
   const props=renderer.properties.get(material),program=props.currentProgram;if(!program){self.unsupported??='no program for '+material.type;return;}
   const info=self.programInfo(program);
   if(info.unsupported)self.unsupported??=info.unsupported;
   if(objectProto&&object.onBeforeRender!==objectProto.onBeforeRender)self.unsupported??='object onBeforeRender';
   if(materialProto&&material.onBeforeRender!==materialProto.onBeforeRender)self.unsupported??='material onBeforeRender';
   if(object.isLine||object.isPoints)self.unsupported??='line or points object';
   if(info.snapshotVersion!==info.version||!info.snapshot){info.snapshot=self.snapshotImage(info);info.snapshotVersion=info.version;}
   const units=[];for(const s of info.samplers){const cache=s.u.cache,slot=TARGET_SLOT.get(s.target);if(s.array){for(let i=0;i<cache.length;i++){const unit=cache[i];units.push(unit,s.target,shadow.textures.get(unit*4+slot)??null);}}else if(cache.length){const unit=cache[0];units.push(unit,s.target,shadow.textures.get(unit*4+slot)??null);}}
   const ubos=[];for(const binding of self.touchedBindings)ubos.push(binding,shadow.ubos.get(binding)??null);
   const block=props.haloObjectBlock&&props.haloObjectBlock.allocated?props.haloObjectBlock:null;
   const objectValues=[];for(const u of info.objectUniforms){const copy=copyCache(u.cache);if(copy)objectValues.push(u,copy);}
   records.push({object,material,geometry,group,info,program:program.program,vao:shadow.vao,units,ubos,image:info.snapshot,objectValues,uniforms:props.uniforms,block,draw,groupOrder:groupOrderOf(object),renderOrder:object.renderOrder,id:object.id,materialId:material.id,z:0});
   recordedObjects.add(object);
  };
  this.recording=true;this.live=live;this.swallow=!live;
  try{return render();}
  finally{this.recording=false;this.live=false;this.swallow=true;this.pendingDraw=null;renderer.renderBufferDirect=original;}
 }
 snapshotImage(info){const out=[];for(const u of info.image){const copy=copyCache(u.cache);if(copy)out.push(u,copy);}return out;}
 has(){return this.recorded&&!this.partial&&!this.unsupported;}
 invalidate(){this.recorded=false;this.partial=false;this.records.length=0;this.recordedObjects.clear();this.stats.invalidations++;}
 // The records a camera draws, culled and sorted exactly as three's projectObject and opaque sort
 // do. hidden: roots (and their subtrees) this view does not draw (its first-person roots).
 plan(camera,{hidden=null}={}){
  const s=this.scratch,list=s.list;list.length=0;let culled=0,hiddenCount=0,stale=0;const staleObjects=this.staleObjects;staleObjects.clear();
  camera.updateMatrixWorld();
  s.projScreen.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  s.frustum.setFromProjectionMatrix(s.projScreen,this.renderer.coordinateSystem??2000,camera.reversedDepth===true);
  for(const rec of this.records){
   const object=rec.object;
   if((object.layers.mask&camera.layers.mask)===0){culled++;continue;}
   if(hidden){let under=false;for(let at=object;at;at=at.parent)if(hidden.has(at)){under=true;break;}if(under){hiddenCount++;continue;}}
   const current=rec.group?object.material?.[rec.group.materialIndex]:object.material;
   if(current!==rec.material||object.geometry!==rec.geometry){stale++;staleObjects.add(object);continue;}
   if(object.frustumCulled&&!(object.isSprite?s.frustum.intersectsSprite(object):s.frustum.intersectsObject(object))){culled++;continue;}
   // renderVisibleWorld's effect cull: an effect object whose effect sphere misses the view frustum is hidden for the render.
   const effectBound=rec.geometry?.userData?.effectSphere;if(effectBound&&s.sphere&&!s.frustum.intersectsSphere(s.sphere.copy(effectBound).applyMatrix4(object.matrixWorld))){culled++;continue;}
   // z as projectObject computes it: the bounding sphere centre through matrixWorld and projScreen (w kept).
   if(object.boundingSphere!==undefined){if(object.boundingSphere===null)object.computeBoundingSphere();s.v4.copy(object.boundingSphere.center);}
   else{const geometry=rec.geometry;if(geometry.boundingSphere===null)geometry.computeBoundingSphere();s.v4.copy(geometry.boundingSphere.center);}
   s.v4.applyMatrix4(object.matrixWorld).applyMatrix4(s.projScreen);rec.z=s.v4.z;
   list.push(rec);
  }
  list.sort(painterSortStable);
  this.planStats.culled=culled;this.planStats.hidden=hiddenCount;this.planStats.stale=stale;
  return list;
 }
 // The order a view would draw (object id, material id, keys), for the parity check against three's own list.
 order(camera,options={}){return this.plan(camera,options).map(rec=>({id:rec.id,materialId:rec.materialId,groupOrder:rec.groupOrder,renderOrder:rec.renderOrder,z:rec.z}));}
 // Replays the tick for a camera. profile: the view's exposure profile (scene radiance uniforms).
 // Returns false when the tick is not replayable (nothing was drawn).
 // repackBlocks=false: the view shares the tick's object lighting (no uniform holder changed since the record), so the
 // material blocks three uploaded for the presented view are current and the ~281 packs per view are skipped.
 submit(camera,{hidden=null,profile=null,state=this.renderer.state,targetPixelRatio=1,repackBlocks=true}={}){
  if(!this.has())return false;
  const started=performance.now(),gl=this.gl,s=this.scratch,stamp=++this.viewStamp,shadow=this.shadow,stats=this.stats;
  const list=this.plan(camera,{hidden});
  const diag=globalThis.window?.HaloPrototype?.objectPassReplayDiag??null,fullSend=diag==='fullSend',noTex=diag==='noTextureDedupe',noUbo=diag==='noUboDedupe',noVao=diag==='noVaoDedupe';
  const cameraPosition=s.v3.setFromMatrixPosition(camera.matrixWorld),logDepth=this.renderer.capabilities?.logarithmicDepthBuffer?2/(Math.log(camera.far+1)/Math.LN2):null,orthographic=camera.isOrthographicCamera===true;
  let draws=0;
  for(let i=0;i<list.length;i++){
   const rec=list[i],info=rec.info,map=info.map,object=rec.object,material=rec.material;
   if(shadow.program!==rec.program){gl.useProgram(rec.program);stats.programSwitches++;}
   if(info.viewStamp!==stamp){
    info.viewStamp=stamp;info.lastImage=null;info.lastRadiance=null;
    map.projectionMatrix?.setValue(gl,camera.projectionMatrix);map.viewMatrix?.setValue(gl,camera.matrixWorldInverse);map.cameraPosition?.setValue(gl,cameraPosition);
    if(map.isOrthographic&&(material.isMeshPhongMaterial||material.isMeshToonMaterial||material.isMeshLambertMaterial||material.isMeshBasicMaterial||material.isMeshStandardMaterial||material.isShaderMaterial))map.isOrthographic.setValue(gl,orthographic);
    if(logDepth!==null)map.logDepthBufFC?.setValue(gl,logDepth);
   }
   if(noVao||shadow.vao!==rec.vao){gl.bindVertexArray(rec.vao);stats.vaoSwitches++;}
   const units=rec.units;for(let k=0;k<units.length;k+=3){const unit=units[k],target=units[k+1],texture=units[k+2],key=unit*4+TARGET_SLOT.get(target);if(!noTex&&shadow.textures.get(key)===texture)continue;if(noTex||shadow.unit!==unit)gl.activeTexture(TEXTURE0+unit);gl.bindTexture(target,texture);stats.textureBinds++;}
   if(repackBlocks&&rec.block&&info.lastImage!==rec.image){stats.blockPacks++;if(packObjectBlock(rec.block,rec.uniforms)){gl.bindBuffer(UNIFORM_BUFFER,rec.block.buffer);gl.bufferSubData(UNIFORM_BUFFER,0,rec.block.f32);gl.bindBuffer(UNIFORM_BUFFER,null);stats.blockUploads++;}}
   const ubos=rec.ubos;for(let k=0;k<ubos.length;k+=2){const binding=ubos[k],buffer=ubos[k+1];if(!noUbo&&shadow.ubos.get(binding)===buffer)continue;gl.bindBufferBase(UNIFORM_BUFFER,binding,buffer);stats.bufferBinds++;}
   if(fullSend||info.lastImage!==rec.image){const image=rec.image;for(let k=0;k<image.length;k+=2)sendCached(gl,image[k],image[k+1]);info.lastImage=rec.image;stats.imageSends++;
    const holder=rec.uniforms;for(const u of info.arrays){const h=holder?.[u.id];if(h&&h.value!==undefined&&h.value!==null)u.setValue(gl,h.value);}}
   const binding=material.userData?.sceneRadianceBinding;
   if(binding&&profile&&(fullSend||info.lastRadiance!==binding)){info.lastRadiance=binding;map.nativeWorldEnabled?.setValue(gl,true);map.nativeWorldExposure?.setValue(gl,binding.exposure==='already-exposed'?1:profile.exposure);map.nativeWorldCompensation?.setValue(gl,profile.alternateExposure);map.nativeWorldRange?.setValue(gl,profile.bloom.hdrScale);}
   const objectValues=rec.objectValues;for(let k=0;k<objectValues.length;k+=2)sendCached(gl,objectValues[k],objectValues[k+1]);
   for(const u of info.liveArrays){const value=object[u.id];if(value)u.setValue(gl,value);}
   object.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse,object.matrixWorld);object.normalMatrix.getNormalMatrix(object.modelViewMatrix);
   map.modelViewMatrix?.setValue(gl,object.modelViewMatrix);map.normalMatrix?.setValue(gl,object.normalMatrix);
   const attributes=info.attributes,defaults=material.defaultAttributeValues;
   if(attributes&&defaults){const geometryAttributes=rec.geometry.attributes;for(const name in attributes){if(geometryAttributes[name]!==undefined)continue;const value=defaults[name];if(value===undefined)continue;const location=attributes[name].location;switch(value.length){case 2:gl.vertexAttrib2fv(location,value);break;case 3:gl.vertexAttrib3fv(location,value);break;case 4:gl.vertexAttrib4fv(location,value);break;default:gl.vertexAttrib1fv(location,value);}stats.genericAttributes++;}}
   state.setMaterial(material,object.isMesh&&object.matrixWorld.determinant()<0);
   if(object.isMesh&&material.wireframe===true)state.setLineWidth(material.wireframeLinewidth*targetPixelRatio);
   const draw=rec.draw;gl[draw.fn](...draw.args);draws++;if(this.onDraw)this.onDraw(rec);
  }
  stats.submits++;stats.draws+=draws;stats.culled+=this.planStats.culled;stats.hidden+=this.planStats.hidden;stats.stale+=this.planStats.stale;stats.submitMs=performance.now()-started;
  this.lastSubmit={draws,culled:this.planStats.culled,hidden:this.planStats.hidden,stale:this.planStats.stale,records:this.records.length,ms:stats.submitMs};
  // Parity probe: the order replayed; the caller stores three's own opaque order for the same camera in lastThreeOrder.
  this.lastOrder=list.map(rec=>rec.id);
  return true;
 }
 // Replayed order against three's list for the same camera (set by the caller after the view's transparent render).
 // null when the view's world was phased (opaque and transparent submitted apart): three never lists the opaques then.
 parity(){const a=this.lastOrder??null,b=this.lastThreeOrder??null;if(!a||!b)return null;let first=-1;for(let i=0;i<Math.max(a.length,b.length);i++)if(a[i]!==b[i]){first=i;break;}return {equal:first<0,replayed:a.length,three:b.length,firstMismatch:first,replayedAt:first>=0?a[first]??null:null,threeAt:first>=0?b[first]??null:null};}
 // Diagnostics: one row per record (object and material identity, program, units, draw) for an app check.
 describe(){return this.records.map(rec=>({id:rec.id,name:rec.object.name||null,type:rec.object.type,instanced:rec.object.isInstancedMesh===true,skinned:rec.object.isSkinnedMesh===true,material:rec.material.type+(rec.material.name?':'+rec.material.name:''),materialId:rec.materialId,program:rec.info.program?.__id??null,units:rec.units.length/3,nullTextures:(()=>{let n=0;for(let k=2;k<rec.units.length;k+=3)if(!rec.units[k])n++;return n;})(),image:rec.image.length/2,objectValues:rec.objectValues.length/2,ubos:rec.ubos.length/2,draw:rec.draw.fn+':'+rec.draw.args.join(','),groupOrder:rec.groupOrder,renderOrder:rec.renderOrder,prt:!!rec.geometry.attributes?.nativePrtC,attributes:Object.keys(rec.geometry.attributes||{}).length,defaults:rec.material.defaultAttributeValues?Object.keys(rec.material.defaultAttributeValues).join(','):null}));}
 snapshot(){return {installed:this.installed,recorded:this.recorded,unsupported:this.unsupported,records:this.records.length,recordSequence:this.recordSequence,lastSubmit:this.lastSubmit,parity:this.parity(),diag:this.diag??null,recordLists:this.recordLists??null,stats:{...this.stats,fallbacks:{...this.stats.fallbacks}}};}
}
