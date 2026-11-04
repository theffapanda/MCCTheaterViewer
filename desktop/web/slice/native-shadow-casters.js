// C-3 caster packets from the viewer's own posed actor meshes (lead decision
// 2026-10-23): pose provenance "viewer-pose (approximate)". The geometry and
// pose are exactly what the viewer renders this frame; only the raster state
// (halo3.dll 27924c/277f90(3), Halo3ShadowJobs.CASTER_RASTER) is native.
// Draws use the captured native caster vertex shader (25454 skinned / 25428
// rigid) with identity compression and node rows built from the same matrices
// Three.js skins with: world * bindMatrixInverse * boneMatrix_i * bindMatrix.
// Parts without a native shadow_generate equivalent here are excluded and
// listed (transparent/blended, alpha-tested); casters whose geometry cannot be
// represented (morphed, instanced, interleaved, > 70 nodes / 210 node rows)
// are reported unsupported so the caller drops the whole job.
export const POSE_PROVENANCE='viewer-pose (approximate)';
const NODE_LIMIT=70,IDENTITY_COMPRESSION=new Float32Array([1,1,1,0,0,0,0,0,1,1,0,0]);
function mul4(a,b,out){for(let c=0;c<4;c++)for(let r=0;r<4;r++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+r]*b[c*4+k];out[c*4+r]=s;}return out;}
// Three column-major 4x4 -> three native vec4 rows (dot(float4(p,1),row)).
function rows(m,out,offset){for(let r=0;r<3;r++){out[offset+r*4]=m[r];out[offset+r*4+1]=m[4+r];out[offset+r*4+2]=m[8+r];out[offset+r*4+3]=m[12+r];}}
function sameMatrix(a,b){for(let i=0;i<16;i++)if(!Object.is(a[i],b[i]))return false;return true;}
function casterMaterial(material){
 if(!material||material.visible===false)return 'invisible';
 if(material.transparent||material.depthWrite===false||material.colorWrite===false)return 'transparent/blended material (no shadow_generate entry)';
 if(material.alphaTest>0)return 'alpha-tested material (native shadow_generate clips; viewer caster is depth-only)';
 return null;
}
export class ViewerPoseCasters{
 // alphaTest(material): for a natively alpha-tested object material, {texture: WebGLTexture,
 // transform: [sx,sy,ox,oy]} of its alpha_test_map (shadow_generate clips alpha < 0.5, H3EK
 // alpha_test_fx), {unavailable: reason} while it cannot be sampled, otherwise null.
 constructor(casters,{alphaTest=null}={}){if(!casters||typeof casters.createMesh!=='function')throw Error('Native caster pass required');this.casters=casters;this.alphaTest=typeof alphaTest==='function'?alphaTest:null;this.gpu=new WeakMap();this.poses=new WeakMap();this.skeletonPoses=new WeakMap();this.poseEpoch=0;this.framePoseEpoch=null;this.scratch=new Float32Array(16);this.scratch2=new Float32Array(16);this.scratch3=new Float32Array(16);this.scratch4=new Float32Array(16);}
 // Only a synchronous shadow submission owns this scope. Every redraw, view
 // switch and seek refreshes its skeletons; callers outside it never reuse a pose.
 beginFrame(){this.framePoseEpoch=++this.poseEpoch;}
 endFrame(){this.framePoseEpoch=null;}
 // Static eligibility of every visible mesh under root: parts to draw,
 // excluded parts (listed), and unsupported reasons (caller drops the job).
 // hiddenRoot: the root itself may be hidden (the first-person unit's game-state model, which
 // halo3.dll 2A0504 still casts); its descendants keep their own visibility.
 plan(root,layers=null,{hiddenRoot=false}={}){
  const parts=[],unsupported=[],excluded=[];
  const visit=visitor=>hiddenRoot&&root.visible===false?(visitor(root),root.children.forEach(child=>child.traverseVisible(visitor))):root.traverseVisible(visitor);
  visit(mesh=>{
   if(!mesh.isMesh||(layers&&mesh.layers&&!mesh.layers.test(layers)))return;
   const g=mesh.geometry,label=(mesh.name||mesh.type)+': ';
   if(mesh.isInstancedMesh||mesh.isBatchedMesh){unsupported.push(label+'instanced');return;}
   if(g?.morphAttributes&&Object.keys(g.morphAttributes).length){unsupported.push(label+'morph targets');return;}
   const position=g?.attributes?.position;
   if(!position||position.isInterleavedBufferAttribute||!(position.array instanceof Float32Array)||position.itemSize!==3){unsupported.push(label+'position layout');return;}
   const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
   const groups=Array.isArray(mesh.material)?(g.groups||[]).map(gr=>({start:gr.start,count:gr.count,material:mesh.material[gr.materialIndex]})):[{start:g.drawRange?.start??0,count:g.drawRange?.count??Infinity,material:mesh.material}];
   const drawn=[];
   for(const gr of groups){
    const reason=casterMaterial(gr.material),native=reason===null||reason.startsWith('alpha-tested')?this.alphaTest?.(gr.material)??null:null;
    if(native?.unavailable){excluded.push(label+native.unavailable);continue;}
    if(native){const uv=g.attributes.uv;if(!uv||uv.isInterleavedBufferAttribute||uv.itemSize!==2||!(uv.array instanceof Float32Array)){excluded.push(label+'alpha-tested part without a float UV attribute');continue;}drawn.push({...gr,alphaTest:native});continue;}
    if(reason===null)drawn.push(gr);else if(reason!=='invisible')excluded.push(label+reason);
   }
   if(!drawn.length||materials.length===0)return;
   if(mesh.isSkinnedMesh){
    const s=mesh.skeleton,si=g.attributes.skinIndex,sw=g.attributes.skinWeight;
    if(!s||s.bones.length>NODE_LIMIT){unsupported.push(label+'skeleton exceeds 70 native nodes');return;}
    if(!si||!sw||si.itemSize!==4||sw.itemSize!==4||si.isInterleavedBufferAttribute||sw.isInterleavedBufferAttribute){unsupported.push(label+'skin attribute layout');return;}
   }
   parts.push({mesh,groups:drawn});
  });
  return{parts,unsupported,excluded};
 }
 upload(part){
  const gl=this.casters.gl,mesh=part.mesh,g=mesh.geometry,a=g.attributes,skinned=!!mesh.isSkinnedMesh;
  // Alpha-tested groups also need the texcoord stream (location 1, nativeTexcoord in the native VS).
  const uv=part.groups.some(gr=>gr.alphaTest);
  const key=[a.position.version,skinned?a.skinIndex.version:0,skinned?a.skinWeight.version:0,g.index?.version??-1,uv?a.uv.version:-1,part.groups.map(x=>x.start+':'+x.count).join(',')].join('|');
  let entry=this.gpu.get(g);if(entry&&entry.key===key&&entry.skinned===skinned)return entry;
  if(entry)this.release(entry);
  const count=a.position.count,buffers=[a.position.array],attributes=[{location:0,buffer:0,size:3,type:gl.FLOAT,normalized:false,stride:0,offset:0}];
  if(skinned){
   let indices=a.skinIndex.array;
   // Exact integer node indices; a float array is converted losslessly.
   if(indices instanceof Float32Array)indices=Uint16Array.from(indices);
   const indexType=indices instanceof Uint8Array?gl.UNSIGNED_BYTE:indices instanceof Uint16Array?gl.UNSIGNED_SHORT:gl.UNSIGNED_INT;
   const weights=a.skinWeight.array,weightType=weights instanceof Float32Array?gl.FLOAT:weights instanceof Uint8Array?gl.UNSIGNED_BYTE:gl.UNSIGNED_SHORT;
   buffers.push(indices,weights);
   attributes.push({location:5,buffer:1,size:4,type:indexType,integer:true,stride:0,offset:0},{location:6,buffer:2,size:4,type:weightType,normalized:weightType!==gl.FLOAT,stride:0,offset:0});
  }
  if(uv){buffers.push(a.uv.array);attributes.push({location:1,buffer:buffers.length-1,size:2,type:gl.FLOAT,normalized:false,stride:0,offset:0});}
  let index=g.index?.array??null;
  if(!index){index=new Uint32Array(count);for(let i=0;i<count;i++)index[i]=i;}else if(index instanceof Uint8Array)index=Uint16Array.from(index);
  const indexType=index instanceof Uint16Array?gl.UNSIGNED_SHORT:gl.UNSIGNED_INT,bytes=index.BYTES_PER_ELEMENT;
  const meshes=[];
  part.groups.forEach((gr,i)=>{
   const start=Math.max(0,gr.start),end=Math.min(index.length,gr.start+gr.count);if(end<=start)return;
   if(i===0||!meshes.length)meshes.push(this.casters.createMesh({buffers,attributes,indices:index,indexType,topology:gl.TRIANGLES,count:end-start,indexOffset:start*bytes}));
   else{const shared={...meshes[0],count:end-start,indexOffset:start*bytes,shared:true};this.casters.meshes.add(shared);meshes.push(shared);}
   meshes[meshes.length-1].groupIndex=i;
  });
  entry={key,skinned,meshes};this.gpu.set(g,entry);return entry;
 }
 release(entry){const gl=this.casters.gl;for(const m of entry.meshes){this.casters.meshes.delete(m);if(!m.shared){gl.deleteVertexArray(m.vao);for(const b of m.owned)gl.deleteBuffer(b);}}entry.meshes=[];}
 // Actors sharing geometry still have independent skeletons. Armor meshes can
 // share node rows within one submission only when their complete transforms
 // match; different bind matrices keep separate rows. All jobs are sampled
 // before drawing, so the retained arrays must not be overwritten within it.
 nodeRows(part,entry){
  const mesh=part.mesh,size=(entry.skinned?210:3)*4;
  if(!entry.skinned){let out=this.poses.get(mesh);if(out?.length!==size){out=new Float32Array(size);this.poses.set(mesh,out);}rows(mesh.matrixWorld.elements,out,0);return out;}
  const s=mesh.skeleton;let frame=null;
  if(this.framePoseEpoch!==null){
   frame=this.skeletonPoses.get(s);if(!frame){frame={epoch:null,count:0,variants:[]};this.skeletonPoses.set(s,frame);}
   if(frame.epoch!==this.framePoseEpoch){s.update();frame.epoch=this.framePoseEpoch;frame.count=0;}
  }else s.update(); // culled meshes skip Three's per-render update
  const left=mul4(mesh.matrixWorld.elements,mesh.bindMatrixInverse.elements,this.scratch),bone=this.scratch2,full=this.scratch3,tmp=this.scratch4;
  let out;
  if(frame){
   for(let i=0;i<frame.count;i++){const cached=frame.variants[i];if(sameMatrix(cached.left,left)&&sameMatrix(cached.bind,mesh.bindMatrix.elements))return cached.rows;}
   // Bound retained storage even for unusual rigs with many bind transforms.
   // Further variants use the existing per-mesh storage without evicting rows
   // already referenced by another job in this submission.
   if(frame.count<16){const cached=frame.variants[frame.count++]??={left:new Float32Array(16),bind:new Array(16),rows:new Float32Array(size)};cached.left.set(left);for(let i=0;i<16;i++)cached.bind[i]=mesh.bindMatrix.elements[i];out=cached.rows;}
  }
  if(!out){out=this.poses.get(mesh);if(out?.length!==size){out=new Float32Array(size);this.poses.set(mesh,out);}}
  for(let i=0;i<s.bones.length;i++){
   for(let k=0;k<16;k++)bone[k]=s.boneMatrices[i*16+k];
   mul4(left,mul4(bone,mesh.bindMatrix.elements,tmp),full);rows(full,out,i*12);
  }
  return out;
 }
 // Halo3ProjectedShadows actor contract: inputs.sample(track, seconds, frame)
 // with inputs.casters === renderer.casters. track = {plan, viewRows}.
 sample(track){
  const draws=[];
  for(const part of track.plan.parts){
   if(!part.mesh.visible)continue;
   const entry=this.upload(part),nodeRows=this.nodeRows(part,entry);
   // The frame scope samples all jobs before submitting them and retains each
   // pose/view/compression array unchanged until the synchronous draw returns.
   // Unscoped callers keep the caster pass's generic mutable-packet behavior.
   for(const mesh of entry.meshes)draws.push({mesh,skinned:entry.skinned,transformEnabled:true,nodeRows,compression:IDENTITY_COMPRESSION,viewRows:track.viewRows,provenance:POSE_PROVENANCE,viewerPoseStableInputs:this.framePoseEpoch!==null,alphaTest:part.groups[mesh.groupIndex]?.alphaTest??null});
  }
  return{draws};
 }
}
