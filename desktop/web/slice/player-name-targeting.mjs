import * as T from './three.module.js';
import {updateAnimatedBounds} from './animated-bounds.js';

// Only the presented body contributes. Actor roots also own hidden weapon
// inventories, shields and effects, none of which are a player name target.
const box=new T.Box3(),part=new T.Box3(),sphere=new T.Sphere();
const broadBox=new T.Box3(),broadPart=new T.Box3(),broadSphere=new T.Sphere();
// Refresh from this pose, including after an immediate seek/player switch.
// Unsupported skins fall through to the exact query; no previous-frame cache.
function mayIntersect(meshes,query){
 let updated;
 const update=object=>{if(!object)return;updated??=new Set();if(updated.has(object))return;update(object.parent);object.updateWorldMatrix(false,false);updated.add(object);};
 broadBox.makeEmpty();
 for(const mesh of meshes){
  if(!mesh.visible)continue;
  let renderedHierarchy=true;
  if(query.boundsCurrent)for(let parent=mesh.parent;parent;parent=parent.parent)if(!parent.visible){renderedHierarchy=false;break;}
  // The completed world pass has already posed every visible skinned mesh and
  // refreshed its conservative sphere. Name targeting runs before the next
  // pose, so that exact same bound can reject distant actors without repeating
  // the bone walk. Standalone queries and unsupported bounds keep the fresh
  // evaluation path (including immediate seeks).
  if(!(query.boundsCurrent&&renderedHierarchy&&mesh.userData.animatedBounds?.supported===true&&mesh.boundingSphere)){
   update(mesh);for(const bone of mesh.skeleton.bones)update(bone);
   if(mesh.bindMode===T.AttachedBindMode)mesh.bindMatrixInverse.copy(mesh.matrixWorld).invert();
   else if(mesh.bindMode===T.DetachedBindMode)mesh.bindMatrixInverse.copy(mesh.bindMatrix).invert();
   else return true;
   if(!updateAnimatedBounds(mesh))return true;
  }
  const bound=mesh.boundingSphere;
  if(!bound||!Number.isFinite(bound.radius)||bound.radius<0)return true;
  // The local sphere contains all skinned vertices, hence its axis-aligned
  // cube contains the exact local box used below, including transformed corners.
  broadPart.min.copy(bound.center).addScalar(-bound.radius);
  broadPart.max.copy(bound.center).addScalar(bound.radius);
  broadBox.union(broadPart.applyMatrix4(mesh.matrixWorld));
 }
 if(broadBox.isEmpty())return true;
 broadBox.getBoundingSphere(broadSphere);
 if(!Number.isFinite(broadSphere.center.x+broadSphere.center.y+broadSphere.center.z+broadSphere.radius))return true;
 // If exact box E is inside broad box B, its center is within radius R of
 // B's center and its half diagonal is <= R. Radius 2R encloses the entire
 // exact NAME sphere, not just its vertices. Retain padding for float cone math.
 const center=broadSphere.center.toArray(),magnitude=Math.max(1,...center.map(Math.abs),...query.origin.map(Math.abs),broadSphere.radius);
 const radius=2*broadSphere.radius+magnitude*1e-4;
 return query.intersects({center,radius});
}
// Same arithmetic as SkinnedMesh.computeBoundingBox (getVertexPosition +
// applyBoneTransform), with each bone's matrixWorld x boneInverse product formed
// once per call instead of once per vertex influence. The operands do not change
// during the loop, so every vertex, and therefore mesh.boundingBox, is
// bit-identical. Morphs or overridden methods use Three's own path.
const vertex=new T.Vector3(),basePosition=new T.Vector3(),influence=new T.Vector3(),skinIndex=new T.Vector4(),skinWeight=new T.Vector4();
const boneMatrices=[],boneStamps=[];let boneGeneration=0;
// UV/normal seams often repeat a complete skinning input. Prepare only source
// relationships, never a posed result. Weak ownership releases replaced armor.
// A query rechecks every skipped tuple, including unversioned in-place edits.
const nameVertexSources=new WeakMap();
function nameVertexSource(geometry){
 const attributes=[geometry.attributes.position,geometry.attributes.skinIndex,geometry.attributes.skinWeight],B=T.BufferAttribute.prototype;
 if(attributes.some((a,i)=>!a||a.isInterleavedBufferAttribute||a.normalized||a.itemSize<(i?4:3)||
  a.getX!==B.getX||a.getY!==B.getY||a.getZ!==B.getZ||a.getW!==B.getW||
  !ArrayBuffer.isView(a.array)||a.array instanceof DataView||!(a.array.buffer instanceof ArrayBuffer)||typeof a.array[0]==='bigint'))return null;
 const count=attributes[0].count;
 if(!Number.isSafeInteger(count)||count<1||count>0xffffffff||attributes.some(a=>a.count<count||a.array.length<a.itemSize*count))return null;
 return attributes;
}
function currentNameVertexSource(record,position,indices,weights){
 if(!record)return false;
 const a=record.attributes;
 return a[0]===position&&a[1]===indices&&a[2]===weights&&
  record.arrays[0]===position.array&&record.arrays[1]===indices.array&&record.arrays[2]===weights.array&&
  record.versions[0]===position.version&&record.versions[1]===indices.version&&record.versions[2]===weights.version&&
  record.sizes[0]===position.itemSize&&record.sizes[1]===indices.itemSize&&record.sizes[2]===weights.itemSize&&
  record.counts[0]===position.count&&record.counts[1]===indices.count&&record.counts[2]===weights.count&&
  record.lengths[0]===position.array.length&&record.lengths[1]===indices.array.length&&record.lengths[2]===weights.array.length;
}
// Lazy since the engine sphere (12-05): armor changes (including the shared rig re-armored for every multi-view tile)
// only note the meshes; the vertex de-duplication runs when the skinned-box fallback actually needs them.
const awaitingNameBounds=new WeakSet();
export function preparePlayerNameBounds(meshes){for(const mesh of meshes)awaitingNameBounds.add(mesh);}
function prepareAwaitingNameBounds(meshes){
 const due=meshes.filter(mesh=>awaitingNameBounds.has(mesh));
 if(due.length){for(const mesh of due)awaitingNameBounds.delete(mesh);prepareNameBoundsNow(due);}
}
function prepareNameBoundsNow(meshes){
 const stats={vertices:0,uniqueVertices:0};
 for(const mesh of meshes){
  const geometry=mesh.geometry,attributes=geometry&&nameVertexSource(geometry);
  if(!mesh.isSkinnedMesh||!attributes)continue;
  const [position,indices,weights]=attributes;
  let record=nameVertexSources.get(geometry);
  if(!currentNameVertexSource(record,position,indices,weights)){
   const representatives=new Uint32Array(position.count),seen=new Map(),tuple=new Array(11);
   let unique=0;
   for(let i=0;i<position.count;i++){
    let offset=0;
    for(let a=0;a<3;a++)for(let k=0;k<(a?4:3);k++)tuple[offset++]=attributes[a].array[i*attributes[a].itemSize+k];
    // Non-finite inputs retain the original evaluation order and error path.
    const key=tuple.every(Number.isFinite)?tuple.map(value=>Object.is(value,-0)?'-0':String(value)).join(','):null;
    const prior=key===null?undefined:seen.get(key);
    if(prior===undefined){representatives[i]=i;unique++;if(key!==null)seen.set(key,i);}
    else representatives[i]=prior;
   }
   record={attributes,arrays:attributes.map(a=>a.array),versions:attributes.map(a=>a.version),sizes:attributes.map(a=>a.itemSize),
    counts:attributes.map(a=>a.count),lengths:attributes.map(a=>a.array.length),representatives,unique};
   nameVertexSources.set(geometry,record);
  }
  stats.vertices+=position.count;stats.uniqueVertices+=record.unique;
 }
 return stats;
}
function sameNameVertex(P,ps,I,is,W,ws,i,j){
 if(!Object.is(P[i*ps],P[j*ps])||!Object.is(P[i*ps+1],P[j*ps+1])||!Object.is(P[i*ps+2],P[j*ps+2]))return false;
 for(let k=0;k<4;k++)if(!Object.is(I[i*is+k],I[j*is+k])||!Object.is(W[i*ws+k],W[j*ws+k]))return false;
 return true;
}
function computeSkinnedBoundingBox(mesh){
 const geometry=mesh.geometry,position=geometry.attributes.position,indices=geometry.attributes.skinIndex,weights=geometry.attributes.skinWeight,S=T.SkinnedMesh.prototype;
 if(!mesh.isSkinnedMesh||!position||!indices||!weights||geometry.morphAttributes.position&&mesh.morphTargetInfluences||
  mesh.computeBoundingBox!==S.computeBoundingBox||mesh.getVertexPosition!==S.getVertexPosition||mesh.applyBoneTransform!==S.applyBoneTransform||geometry.getAttribute('position')!==position){mesh.computeBoundingBox();return;}
 if(mesh.boundingBox===null)mesh.boundingBox=new T.Box3();
 const box=mesh.boundingBox,bones=mesh.skeleton.bones,inverses=mesh.skeleton.boneInverses,generation=++boneGeneration;
 box.makeEmpty();
 const B=T.BufferAttribute.prototype,plain=a=>!a.isInterleavedBufferAttribute&&!a.normalized&&a.array&&a.itemSize>=(a===position?3:4)&&a.getX===B.getX&&a.getY===B.getY&&a.getZ===B.getZ&&a.getW===B.getW;
 if(plain(position)&&plain(indices)&&plain(weights)){
  // Plain arrays: getX/getY/... are array reads. The expressions below repeat
  // Vector3.applyMatrix4 (including its w divide), addScaledVector and
  // Box3.expandByPoint operation for operation, so results stay bit-identical.
  const P=position.array,ps=position.itemSize,I=indices.array,is=indices.itemSize,W=weights.array,ws=weights.itemSize,b=mesh.bindMatrix.elements,v=mesh.bindMatrixInverse.elements,min=box.min,max=box.max;
  const source=nameVertexSources.get(geometry),representatives=currentNameVertexSource(source,position,indices,weights)?source.representatives:null;
  let minX=min.x,minY=min.y,minZ=min.z,maxX=max.x,maxY=max.y,maxZ=max.z;
  for(let i=0,count=position.count;i<count;i++){
   // The representative was visited earlier in this exact pose. Equal current
   // operands have equal results; repeating min/max cannot change the box.
   if(representatives&&representatives[i]!==i&&sameNameVertex(P,ps,I,is,W,ws,i,representatives[i]))continue;
   const px=P[i*ps],py=P[i*ps+1],pz=P[i*ps+2];
   let w=1/(b[3]*px+b[7]*py+b[11]*pz+b[15]);
   const bx=(b[0]*px+b[4]*py+b[8]*pz+b[12])*w,by=(b[1]*px+b[5]*py+b[9]*pz+b[13])*w,bz=(b[2]*px+b[6]*py+b[10]*pz+b[14])*w;
   let x=0,y=0,z=0;
   for(let k=0;k<4;k++){
    const weight=W[i*ws+k];if(weight===0)continue;
    const bone=I[i*is+k];let matrix=boneMatrices[bone];
    if(!matrix)matrix=boneMatrices[bone]=new T.Matrix4();
    if(boneStamps[bone]!==generation){matrix.multiplyMatrices(bones[bone].matrixWorld,inverses[bone]);boneStamps[bone]=generation;}
    const e=matrix.elements;w=1/(e[3]*bx+e[7]*by+e[11]*bz+e[15]);
    x+=(e[0]*bx+e[4]*by+e[8]*bz+e[12])*w*weight;y+=(e[1]*bx+e[5]*by+e[9]*bz+e[13])*w*weight;z+=(e[2]*bx+e[6]*by+e[10]*bz+e[14])*w*weight;
   }
   w=1/(v[3]*x+v[7]*y+v[11]*z+v[15]);
   const fx=(v[0]*x+v[4]*y+v[8]*z+v[12])*w,fy=(v[1]*x+v[5]*y+v[9]*z+v[13])*w,fz=(v[2]*x+v[6]*y+v[10]*z+v[14])*w;
   minX=Math.min(minX,fx);minY=Math.min(minY,fy);minZ=Math.min(minZ,fz);maxX=Math.max(maxX,fx);maxY=Math.max(maxY,fy);maxZ=Math.max(maxZ,fz);
  }
  min.set(minX,minY,minZ);max.set(maxX,maxY,maxZ);return;
 }
 for(let i=0;i<position.count;i++){
  vertex.fromBufferAttribute(position,i);
  skinIndex.fromBufferAttribute(indices,i);skinWeight.fromBufferAttribute(weights,i);
  basePosition.copy(vertex).applyMatrix4(mesh.bindMatrix);
  vertex.set(0,0,0);
  for(let k=0;k<4;k++){
   const weight=skinWeight.getComponent(k);if(weight===0)continue;
   const bone=skinIndex.getComponent(k);let matrix=boneMatrices[bone];
   if(!matrix)matrix=boneMatrices[bone]=new T.Matrix4();
   if(boneStamps[bone]!==generation){matrix.multiplyMatrices(bones[bone].matrixWorld,inverses[bone]);boneStamps[bone]=generation;}
   vertex.addScaledVector(influence.copy(basePosition).applyMatrix4(matrix),weight);
  }
  vertex.applyMatrix4(mesh.bindMatrixInverse);
  box.expandByPoint(vertex);
 }
}
// cache (optional, 12-05 latency fix): {map: WeakMap, stamp} shared by the main view's and every multi-view tile's label
// builder within one draw (preview.js buildNavpointFrame). The exact box is a property of the posed body alone, not of the
// viewer, so a tile reuses it while the stamp and the body's pose fingerprint (visible meshes, every mesh and bone world
// matrix) are unchanged. The broad phase still runs per viewer. Before this, each tile CPU-skinned every body again
// (Sandtrap All 8: 12.4 ms per draw in computeSkinnedBoundingBox, + 8.5 ms GC).
// Every visible mesh's world matrix and every bone's world matrix (all 16 elements), folded into two position-weighted sums:
// any pose change between two calls in one draw changes them (a collision would need an exact compensating change).
function poseFingerprint(meshes){
 let a=0,b=0,k=1,hidden='';
 const fold=e=>{for(let i=0;i<16;i++){const x=e[i];a+=x*k;b+=x*(k*0.6180339887+1);k++;}};
 for(const mesh of meshes){if(!mesh.visible){hidden+='h'+k+';';k++;continue;}fold(mesh.matrixWorld.elements);for(const bone of mesh.skeleton?.bones||[])fold(bone.matrixWorld.elements);}
 return a+','+b+','+k+hidden;
}
// The engine's name target bound (12-05 trace): the name cone 13b6f8 tests object +0x1C (center) / +0x28 (radius), which
// halo3.dll 349df4 writes every object update:
//   center = node 0 matrix x definition BoundingOffset (120998: position + scale*(forward*x + left*y + up*z));
//   radius = definition BoundingRadius x object scale (+0x8C);
//   then each attached child object, recursively (first child +0x0C, next sibling +0x08), grows the parent's radius to
//   max(r, |child center - center| + child radius), the child's own center/radius from its node 0 and definition.
// A player's attached objects in the viewer: the armor gear object (its node 0) and the held weapons (rig.root descendants carrying a
// weapon tag index, their object root standing in for node 0, as the shadow caster hierarchy reads them). Not modelled: hidden inventory weapons, which the viewer
// does not place. definitions = the lighting queries ({objects by tag, objectsById}); without the biped definition or a
// posed node 0 this falls back to the skinned box below.
const engineV=new T.Vector3(),engineChild=new T.Vector3();
function engineDefinitionSphere(node,definition,out){
 const d=definition?.data,radius=d?.BoundingRadius,o=d?.BoundingOffset;
 if(!node||!Number.isFinite(radius)||radius<0)return -1;
 node.updateWorldMatrix(true,false);
 out.set(o?.X??o?.[0]??0,o?.Y??o?.[1]??0,o?.Z??o?.[2]??0).applyMatrix4(node.matrixWorld);
 return Number.isFinite(out.x+out.y+out.z)?radius:-1; // player and held-object scale is 1
}
function engineNameSphere(actor,definitions){
 const rig=actor.rig,byTag=definitions?.objects,byId=definitions?.objectsById;
 if(!rig?.bones?.length||!byTag)return null;
 let radius=engineDefinitionSphere(rig.bones[0],byTag.get(rig.data?.tag),engineV);
 if(radius<0)return null;
 const center=[engineV.x,engineV.y,engineV.z];
 const grow=(node,definition)=>{const r=engineDefinitionSphere(node,definition,engineChild);if(r>=0)radius=Math.max(radius,Math.hypot(engineChild.x-center[0],engineChild.y-center[1],engineChild.z-center[2])+r);};
 const gear=rig.armorGearRig;
 if(gear?.root?.visible&&gear.root.parent)grow(gear.bones?.[0]??gear.root,byTag.get(gear.data?.tag));
 // Held weapons: actor.gun / actor.leftGun (the other actor.guns entries are hidden). A whole-rig traverse per actor per
 // viewer cost ~0.9 ms per grid draw (Sandtrap 12-05).
 if(byId)for(const held of [actor.gun,actor.leftGun]){
  const node=held?.root;
  if(!node||node.visible===false||!Number.isInteger(node.userData?.nativeFunctionTagIndex))continue;
  let p=node.parent;for(;p&&p!==rig.root;p=p.parent)if(p.visible===false)break;
  if(p===rig.root)grow(node,byId.get(node.userData.nativeFunctionTagIndex));
 }
 return {center,radius};
}
export function playerNameSphere(actor,detailed,query=null,cache=null,definitions=null){
 if(detailed&&!actor.bodyFallback&&definitions){
  const engine=engineNameSphere(actor,definitions);
  if(engine){if(query){query.stats.candidates++;query.stats.engineSpheres=(query.stats.engineSpheres||0)+1;}return engine;}
 }
 const meshes=detailed&&!actor.bodyFallback?actor.rig.bodyMeshes:
  actor.capsule.root.children.filter(node=>node.isSkinnedMesh);
 if(query){query.stats.candidates++;if(!mayIntersect(meshes,query)){query.stats.broadRejected++;return null;}query.stats.exactBounds++;}
 let fingerprint=null;
 if(cache){
  for(const mesh of meshes)if(mesh.visible)mesh.updateWorldMatrix(true,false);
  fingerprint=(detailed&&!actor.bodyFallback?'d':'c')+poseFingerprint(meshes);
  const hit=cache.map.get(actor);
  if(hit&&hit.stamp===cache.stamp&&hit.fingerprint===fingerprint){cache.hits=(cache.hits||0)+1;return hit.sphere?{center:hit.sphere.center.slice(),radius:hit.sphere.radius}:null;}
 }
 prepareAwaitingNameBounds(meshes);
 const sphereOut=exactNameSphere(meshes);
 if(cache)cache.map.set(actor,{stamp:cache.stamp,fingerprint,sphere:sphereOut});
 return sphereOut?{center:sphereOut.center.slice(),radius:sphereOut.radius}:null;
}
function exactNameSphere(meshes){
 box.makeEmpty();
 for(const mesh of meshes){
  if(!mesh.visible)continue;
  mesh.updateWorldMatrix(true,false);
  // Three's cached boxes can describe an earlier pose. Refresh the body box
  // after posing so turning/crouching cannot leave a stale aim target.
  computeSkinnedBoundingBox(mesh);
  part.copy(mesh.boundingBox).applyMatrix4(mesh.matrixWorld);box.union(part);
 }
 if(box.isEmpty())return null;
 box.getBoundingSphere(sphere);
 return {center:sphere.center.toArray(),radius:sphere.radius};
}
