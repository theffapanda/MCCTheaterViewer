import {updateModelWorld} from './model-world-matrices.js';
import * as T from './three.module.js';

// The model's bind pose faces +X; head-bone axes are not model axes.
// Cache that forward vector in head-local space before aligning the animated
// helmet. Convert the world correction back through the animated neck.
export function alignHelmet(rig,direction){
 const index=rig.data.bones.findIndex(b=>b.name==='head');
 if(index<0)return;
 const target=new T.Vector3(...direction);
 if(!Number.isFinite(target.lengthSq())||target.lengthSq()<1e-12)return;
 if(!rig.helmetForward){
  const bind=new T.Quaternion(),chain=[];
  for(let i=index;i>=0;i=rig.data.bones[i].parent)chain.unshift(rig.data.bones[i]);
  for(const bone of chain)bind.multiply(new T.Quaternion(...bone.rotation));
  rig.helmetForward=new T.Vector3(1,0,0).applyQuaternion(bind.invert()).normalize();
 }
 const head=rig.bones[index],world=head.getWorldQuaternion(new T.Quaternion());
 const forward=rig.helmetForward.clone().applyQuaternion(world).normalize();
 const correction=new T.Quaternion().setFromUnitVectors(forward,target.normalize());
 const parent=head.parent.getWorldQuaternion(new T.Quaternion());
 head.quaternion.copy(parent.invert().multiply(correction.multiply(world)));
 updateModelWorld(rig.root);
}
