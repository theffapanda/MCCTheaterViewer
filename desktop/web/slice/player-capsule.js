import * as T from './three.module.js';
import { armorColor } from './armor.js';
// Deliberately simplified presentation, not an extracted native player model.
// One rigid bone keeps existing shield/camo and grenade attachment paths alive.
const geometry=new T.CapsuleGeometry(.13,.58,3,6);geometry.rotateX(Math.PI/2);
const count=geometry.attributes.position.count,indices=new Uint16Array(count*4),weights=new Float32Array(count*4);
for(let i=0;i<count;i++)weights[i*4]=1;
geometry.setAttribute('skinIndex',new T.BufferAttribute(indices,4));geometry.setAttribute('skinWeight',new T.BufferAttribute(weights,4));
export function createPlayerCapsule(){
 const root=new T.Group(),bone=new T.Bone();root.add(bone);
 const decorations={};
 let deadState=false,funOptions={};
 function refreshFace(){const visible=new Set(globalThis.HaloBeanFunVisible?.(funOptions,deadState)||[]);for(const [name,group]of Object.entries(decorations))group.visible=visible.has(name);}
 // Each part is one indexed mesh per colour with a plain material colour: the native view's object packet has no vertex colour
 // stream and takes indexed geometry only (native-view-objects.js restEntry), so non-indexed vertex-coloured parts never drew there.
 for(const [name,vertices]of Object.entries(globalThis.HaloBeanFun||{})){
  const byColor=new Map();for(let i=0;i<vertices.length;i+=6){const key=vertices.slice(i+3,i+6).join(',');let p=byColor.get(key);if(!p)byColor.set(key,p=[]);p.push(vertices[i],vertices[i+1],vertices[i+2]*(.84/.725)-.42);}
  // Player-tinted parts (the ghost sheet) and the santa hat are large enough to need lighting.
  const tinted=globalThis.HaloBeanFunTint?.[name],lit=tinted||globalThis.HaloBeanFunLit?.[name],group=new T.Group();group.visible=false;
  for(const [key,positions]of byColor){
   const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setIndex(Array.from({length:positions.length/3},(_,i)=>i));if(lit)g.computeVertexNormals();
   const m=lit?new T.MeshStandardMaterial({roughness:.85,side:T.DoubleSide}):new T.MeshBasicMaterial({side:T.DoubleSide});if(!tinted)m.color.setRGB(...key.split(',').map(Number),T.LinearSRGBColorSpace);
   group.add(new T.Mesh(g,m));
  }
  bone.add(group);decorations[name]=group;
 }
 function tintDecorations(hex){for(const [name,group]of Object.entries(decorations)){const tint=globalThis.HaloBeanFunTint?.[name];if(tint)for(const mesh of group.children)mesh.material.color.setRGB(...[16,8,0].map(shift=>1-(1-(hex>>shift&255)/255)*tint),T.SRGBColorSpace);}}
 const material=new T.MeshStandardMaterial({color:0xc0c8d3,roughness:.85}),mesh=new T.SkinnedMesh(geometry,material);root.add(mesh);
 const skeleton=new T.Skeleton([bone]);root.updateMatrixWorld(true);skeleton.calculateInverses();mesh.bind(skeleton,new T.Matrix4());mesh.frustumCulled=false;root.visible=false;
 return {root,bones:[bone],skeleton,materials:[material],setBeanFun(options){funOptions=options;refreshFace();},data:{markers:[{name:'left_hand',instances:[{bone:0,position:[.13,.13,.08],rotation:[0,0,0,1]}]}]},
 update(track,sample,dead){deadState=!!dead;refreshFace();root.position.fromArray(sample.position);const aim=sample.aim?.direction||[1,0,0];root.rotation.set(0,0,Math.atan2(aim[1],aim[0]));bone.position.set(0,0,dead?.13:.42);bone.rotation.set(0,dead?Math.PI/2:0,0);material.color.setHex(armorColor(track));tintDecorations(armorColor(track));root.visible=true;root.updateMatrixWorld(true);},
 dispose(){for(const group of Object.values(decorations))for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose();}material.dispose();skeleton.dispose();root.removeFromParent();}};
}
