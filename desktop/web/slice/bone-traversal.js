import * as T from './three.module.js';

// Skeleton bones are the majority of the visible scene nodes (about 60 per biped, 10-20 per
// weapon), yet nothing is drawn at a bone: skinning reads skeleton.bones[i].matrixWorld, which
// the world transform transaction (native-particle-depth.js updateSkinBounds) and every
// explicit root.updateMatrixWorld(true) update whether or not the bone is visible. Three's
// Object3D.traverseVisible and WebGLRenderer.projectObject both stop at visible === false, so a
// hidden bone removes its whole chain from every per-frame scene walk and from each of the
// eight or so renderer.render calls a first-person frame issues, without changing any draw.
//
// The one thing that may hang under a bone is a drawable (the armor gear rig root, preview.js
// mountArmorGear). A bone therefore stays visible exactly while a non-bone object lives in its
// subtree; TraversalBone.add reveals the chain the moment something non-bone is attached, so
// later attachment sites need no cooperation. Removing a child leaves the chain visible, which
// only costs the walk steps it saved.
//
// HaloPrototype.boneTraversal=true keeps every bone visible (the previous behaviour).
function boneTraversalPruned(){return globalThis.window?.HaloPrototype?.boneTraversal!==true;}
function revealBoneChain(bone){for(let at=bone;at&&at.isBone;at=at.parent)at.visible=true;}
export class TraversalBone extends T.Bone {
 add(...objects){
  super.add(...objects);
  if(objects.length===1&&objects[0]?.isBone)return this;
  for(const object of objects)if(object&&!object.isBone){revealBoneChain(this);break;}
  return this;
 }
 // Three's attach() pushes straight into children without calling add().
 attach(object){
  super.attach(object);
  if(object&&!object.isBone)revealBoneChain(this);
  return this;
 }
}
// Hide every bone under root whose subtree holds no non-bone object. Returns the number of bones
// left visible. Idempotent; call after a rig is assembled.
export function pruneBoneTraversal(root){
 if(!boneTraversalPruned())return -1;
 let visibleBones=0;
 const visit=node=>{
  let carries=false;
  for(const child of node.children){if(child.isBone){if(visit(child))carries=true;}else carries=true;}
  if(node.isBone){node.visible=carries;if(carries)visibleBones++;}
  return carries||!node.isBone;
 };
 for(const child of root.children)visit(child);
 return visibleBones;
}
