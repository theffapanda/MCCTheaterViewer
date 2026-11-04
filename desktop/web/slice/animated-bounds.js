import * as T from './three.module.js';

// An envelope for every influencing bone, built from the extracted positions
// and skin weights. A posed vertex is a nonnegative weighted sum of points in
// these envelopes. Transforming their eight corners bounds every such point;
// no assumption about rest-pose extent or animation/vehicle/ragdoll state is
// needed. Unsupported weights/morphs retain uncullable submission.
const envelopes=new WeakMap(),states=new WeakMap(),axes=['x','y','z'];
function sourceEnvelope(geometry){
 const {position,skinIndex,skinWeight}=geometry.attributes;
 let source=envelopes.get(geometry);
 if(source?.supported&&position===source.position&&skinIndex===source.skinIndex&&skinWeight===source.skinWeight&&position.version===source.versions[0]&&skinIndex.version===source.versions[1]&&skinWeight.version===source.versions[2]&&!Object.values(geometry.morphAttributes).some(a=>a.length))return source;
 source={supported:false,reason:'missing-skin-attributes'};
 if(!position?.count||!skinIndex||!skinWeight||skinIndex.itemSize!==4||skinWeight.itemSize!==4||skinIndex.count!==position.count||skinWeight.count!==position.count){envelopes.set(geometry,source);return source;}
 if(Object.values(geometry.morphAttributes).some(a=>a.length)){source.reason='morph-targets';envelopes.set(geometry,source);return source;}
 const byBone=new Map(),point=new T.Vector3();let minSum=Infinity,maxSum=-Infinity;
 for(let i=0;i<position.count;i++){
  point.fromBufferAttribute(position,i);let sum=0;
  if(!Number.isFinite(point.x+point.y+point.z)){source.reason='nonfinite-position';envelopes.set(geometry,source);return source;}
  for(let k=0;k<4;k++){
   const weight=skinWeight.getComponent(i,k),bone=skinIndex.getComponent(i,k);
   if(!Number.isFinite(weight)||weight<0||!Number.isInteger(bone)||bone<0){source.reason='invalid-skin-influence';envelopes.set(geometry,source);return source;}
   sum+=weight;if(!weight)continue;
   let box=byBone.get(bone);if(!box){box=new T.Box3();byBone.set(bone,box);}box.expandByPoint(point);
  }
  minSum=Math.min(minSum,sum);maxSum=Math.max(maxSum,sum);
 }
 source={supported:true,entries:[...byBone].map(([bone,box])=>({bone,box})),minSum,maxSum,position,skinIndex,skinWeight,versions:[position.version,skinIndex.version,skinWeight.version]};
 envelopes.set(geometry,source);return source;
}

export function prepareAnimatedBounds(mesh,{worldExtrusion=0}={}){
 if(!mesh.isSkinnedMesh)return false;
 const source=sourceEnvelope(mesh.geometry);
 const supported=source.supported&&source.entries.every(e=>mesh.skeleton?.bones[e.bone]&&mesh.skeleton.boneInverses[e.bone])&&Number.isFinite(worldExtrusion);
 mesh.userData.animatedBounds={supported,reason:supported?null:source.reason||'missing-bone',method:'source-skin-bone-envelopes'};
 if(!supported){mesh.frustumCulled=false;return false;}
 states.set(mesh,{source,worldExtrusion:Math.abs(worldExtrusion),entries:source.entries.map(e=>({...e,transform:new T.Matrix4(),posed:new T.Box3(),ready:false})),box:new T.Box3(),part:new T.Box3(),transform:new T.Matrix4(),point:new T.Vector3(),inverseWorld:new T.Matrix4()});
 mesh.frustumCulled=true;return true;
}

// Register only known actor vertex programs: ordinary source skinning, camo
// (no position displacement), and the shield's authored world-normal extrusion.
export function prepareActorBounds(root){
 root.traverse(mesh=>{
  if(!mesh.isSkinnedMesh)return;
  const list=Array.isArray(mesh.material)?mesh.material:[mesh.material];
  let extrusion=0;
  for(const material of list)if(material.uniforms?.extrusion)extrusion=Math.max(extrusion,Math.abs(material.uniforms.extrusion.value));
  if(!states.has(mesh))prepareAnimatedBounds(mesh,{worldExtrusion:extrusion});
 });
}

export function updateAnimatedBounds(mesh){
 const state=states.get(mesh);if(!state)return false;
 const {source,box,part,transform,point}=state;
 let hasMorphs=false;for(const key in mesh.geometry.morphAttributes)if(mesh.geometry.morphAttributes[key].length){hasMorphs=true;break;}
 // A runtime geometry edit is explicitly unsupported until re-prepared. Never
 // cull against a source envelope made from different positions or influences.
 if(mesh.geometry.attributes.position!==source.position||mesh.geometry.attributes.skinIndex!==source.skinIndex||mesh.geometry.attributes.skinWeight!==source.skinWeight||source.position.version!==source.versions[0]||source.skinIndex.version!==source.versions[1]||source.skinWeight.version!==source.versions[2]||hasMorphs){mesh.frustumCulled=false;mesh.userData.animatedBounds.supported=false;mesh.userData.animatedBounds.reason='skin-geometry-changed';return false;}
 box.makeEmpty();
 for(const entry of state.entries){
  transform.multiplyMatrices(mesh.bindMatrixInverse,mesh.skeleton.bones[entry.bone].matrixWorld).multiply(mesh.skeleton.boneInverses[entry.bone]).multiply(mesh.bindMatrix);
  if(!entry.ready||!entry.transform.equals(transform)){entry.transform.copy(transform);entry.posed.copy(entry.box).applyMatrix4(transform);entry.ready=true;}
  box.union(entry.posed);
 }
 if(box.isEmpty())box.expandByPoint(point.set(0,0,0));
 // The GPU retains homogeneous weight sums. Include their exact interval,
 // rather than silently normalizing the extracted weights. Also encompass
 // Three's CPU skinning translation convention for its raycast consumers.
 for(const axis of axes){
  const lo=box.min[axis],hi=box.max[axis],a=source.minSum,b=source.maxSum;
  box.min[axis]=Math.min(lo*a,lo*b,hi*a,hi*b);box.max[axis]=Math.max(lo*a,lo*b,hi*a,hi*b);
 }
 const inverse=mesh.bindMatrixInverse.elements;
 point.set(inverse[12],inverse[13],inverse[14]);
 part.copy(box);part.min.addScaledVector(point,1-source.minSum);part.max.addScaledVector(point,1-source.minSum);box.union(part);
 part.copy(box);part.min.addScaledVector(point,1-source.maxSum);part.max.addScaledVector(point,1-source.maxSum);box.union(part);
 // Keep the original first-posed sphere center: Three uses it to sort
 // transparent groups. Only enlarge its radius; do not reorder source groups
 // or replace targeting's existing object bounding-box behavior.
 if(mesh.boundingSphere===null)mesh.computeBoundingSphere();
 const sphere=mesh.boundingSphere;let radius2=0;
 for(let i=0;i<8;i++){point.set(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z);radius2=Math.max(radius2,point.distanceToSquared(sphere.center));}
 const magnitude=Math.max(1,Math.abs(box.min.x),Math.abs(box.min.y),Math.abs(box.min.z),Math.abs(box.max.x),Math.abs(box.max.y),Math.abs(box.max.z));
 let padding=magnitude*1e-5;
 if(state.worldExtrusion){
  const determinant=mesh.matrixWorld.determinant();
  if(!Number.isFinite(determinant)||determinant===0){mesh.frustumCulled=false;mesh.userData.animatedBounds.supported=false;mesh.userData.animatedBounds.reason='noninvertible-extruded-transform';return false;}
  // A unit world-normal displacement becomes an ellipsoid in mesh space.
  // The Frobenius norm bounds that displacement even with nonuniform scale.
  const e=state.inverseWorld.copy(mesh.matrixWorld).invert().elements;
  padding+=state.worldExtrusion*Math.hypot(e[0],e[1],e[2],e[4],e[5],e[6],e[8],e[9],e[10]);
 }
 // Three expands local spheres by the largest matrix column length. A shear
 // can exceed that length; the row-sum bound on A^T A covers it conservatively.
 const e=mesh.matrixWorld.elements,a=e[0]*e[0]+e[1]*e[1]+e[2]*e[2],b=e[4]*e[4]+e[5]*e[5]+e[6]*e[6],c=e[8]*e[8]+e[9]*e[9]+e[10]*e[10],ab=Math.abs(e[0]*e[4]+e[1]*e[5]+e[2]*e[6]),ac=Math.abs(e[0]*e[8]+e[1]*e[9]+e[2]*e[10]),bc=Math.abs(e[4]*e[8]+e[5]*e[9]+e[6]*e[10]),column=Math.max(a,b,c);
 if(!Number.isFinite(radius2+padding+column)||column===0){mesh.frustumCulled=false;mesh.userData.animatedBounds.supported=false;mesh.userData.animatedBounds.reason='invalid-posed-transform';return false;}
 padding+=Math.max(Math.abs(e[12]),Math.abs(e[13]),Math.abs(e[14]))*1e-5/Math.sqrt(column);
 sphere.radius=(Math.sqrt(radius2)+padding)*Math.sqrt(Math.max(a+ab+ac,b+ab+bc,c+ac+bc)/column);
 mesh.userData.animatedBounds.supported=true;mesh.userData.animatedBounds.reason=null;
 mesh.frustumCulled=true;return true;
}
