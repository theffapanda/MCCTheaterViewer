import * as T from './three.module.js';
// Santa hats for the detailed Spartans (the "Silly graphics" toggles). Viewer decoration, not an extracted model.
// The hat is skinned to the body's own skeleton with every vertex on the head bone, so whatever poses the armor (clips, the sim
// worker, ragdolls, the native view's host-posed rigs) poses the hat, and hiding a body hides its hat. Two indexed meshes with a
// plain material colour each: the native view's object packet takes no vertex colours (native-view-objects.js restEntry).
let materials=null;const geometries=new Map();
function hatMaterials(){
 if(!materials){const lit=color=>{const m=new T.MeshStandardMaterial({roughness:.95,metalness:0});m.color.setRGB(...color,T.LinearSRGBColorSpace);return m;};
  materials={red:lit(globalThis.HaloSantaHat.colors.red),white:lit(globalThis.HaloSantaHat.colors.white)};}
 return materials;
}
// The band fitted to the helmet the player wears, in the model's bind pose (+X forward, Z up, feet at 0; every Spartan helmet
// spans about z .60-.71, crests higher). Percentiles leave antennas and fins outside the hat instead of widening it.
export function santaHatFit(meshes,head){
 const xs=[],ys=[],zs=[];
 for(const mesh of meshes){const {position,skinIndex,skinWeight}=mesh.geometry.attributes;
  for(let i=0;i<position.count;i++){const z=position.getZ(i);if(z<.66)continue;let w=0;for(let k=0;k<4;k++)if(skinIndex.getComponent(i,k)===head)w+=skinWeight.getComponent(i,k);if(w<=.5)continue;
   zs.push(z);if(z<=.69){xs.push(position.getX(i));ys.push(Math.abs(position.getY(i)));}}}
 const at=(list,f)=>list[Math.min(list.length-1,Math.floor(list.length*f))],clamp=T.MathUtils.clamp;
 for(const list of [xs,ys,zs])list.sort((a,b)=>a-b);
 if(xs.length<20)return {x:.012,z:.674,a:.062,b:.052,crown:.072,tilt:.14};
 const back=at(xs,.02),front=at(xs,.98);
 return {x:clamp((front+back)/2,0,.025),z:.674,a:clamp((front-back)/2*1.05,.056,.074),b:clamp(at(ys,.98)*1.05,.047,.062),crown:clamp(at(zs,.97)-.674+.038,.068,.11),tilt:.14};
}
function hatGeometry(fit,head){
 const key=head+'|'+Object.values(fit).map(v=>v.toFixed(3)).join('|');let set=geometries.get(key);if(set)return set;
 const shape=globalThis.HaloSantaHat.shape(fit);set={};
 for(const name of ['red','white']){
  const {positions,indices}=shape[name],count=positions.length/3,g=new T.BufferGeometry(),joints=new Uint16Array(count*4),weights=new Float32Array(count*4);
  for(let i=0;i<count;i++){joints[i*4]=head;weights[i*4]=1;}
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setAttribute('skinIndex',new T.BufferAttribute(joints,4));g.setAttribute('skinWeight',new T.BufferAttribute(weights,4));
  g.setIndex(indices);g.computeVertexNormals();set[name]=g;
 }
 geometries.set(key,set);return set;
}
// Once per posed body, after its armor is resolved. A rig without the toggle ever on carries nothing.
export function updateSantaHat(rig,on){
 let hat=rig.santaHat;
 if(!on){if(hat)for(const mesh of hat.meshes)mesh.visible=false;return;}
 if(!globalThis.HaloSantaHat)return;
 const selection=rig.armorSelectionKey??'body';
 if(!hat||hat.selection!==selection){
  const head=rig.data.bones.findIndex(b=>b.name==='head');if(head<0)return;
  const set=hatGeometry(santaHatFit(rig.bodyMeshes,head),head),M=hatMaterials();
  if(!hat)hat=rig.santaHat={meshes:['red','white'].map(name=>{const mesh=new T.SkinnedMesh(set[name],M[name]);mesh.name='santa-hat-'+name;mesh.frustumCulled=false;rig.root.add(mesh);mesh.bind(rig.skeleton,new T.Matrix4());return mesh;})};
  else{hat.meshes[0].geometry=set.red;hat.meshes[1].geometry=set.white;}
  hat.selection=selection;
  // Active camouflage takes the hat along: its shells copy the rig's meshes (native-camo.js attach).
  rig.armorCamo?.refresh();
 }
 for(const mesh of hat.meshes)mesh.visible=true;
}
