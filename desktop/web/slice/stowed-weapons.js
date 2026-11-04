import {updateModelWorld} from './model-world-matrices.js';
import * as T from './three.module.js';
const marker=(rig,name)=>rig.data.markers.find(m=>m.name===name)?.instances[0];
function markerMatrix(rig,m){return rig.bones[m.bone].matrixWorld.clone().multiply(new T.Matrix4().compose(new T.Vector3(...m.position),new T.Quaternion(...m.rotation).normalize(),new T.Vector3(1,1,1)));}
export function attachStowedWeapon(body,weapon,anchor){
 const target=marker(body,anchor),source=marker(weapon,'weapon_stow_anchor');if(!target||!source)return false;
 weapon.reset();updateModelWorld(body.root);updateModelWorld(weapon.root);
 const sourceLocal=weapon.root.matrixWorld.clone().invert().multiply(markerMatrix(weapon,source));
 const local=body.root.matrixWorld.clone().invert().multiply(markerMatrix(body,target)).multiply(sourceLocal.invert());
 local.decompose(weapon.root.position,weapon.root.quaternion,weapon.root.scale);updateModelWorld(weapon.root);weapon.root.visible=true;return true;
}
