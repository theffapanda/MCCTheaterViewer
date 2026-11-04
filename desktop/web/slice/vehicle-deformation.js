import * as T from './three.module.js';

// Extracted world geometry is already in model bind space. Keep the source
// positions intact, then apply posed-node world * inverse(bind-node world).
const unpack=(value,Type)=>new Type(Uint8Array.from(atob(value),c=>c.charCodeAt(0)).buffer);
const vec=a=>new T.Vector3(...a);
function worldMatrices(nodes){
 const result=new Array(nodes.length),visiting=new Set();
 function world(i){
  if(result[i])return result[i];if(visiting.has(i))throw Error('Vehicle skeleton cycle');visiting.add(i);
  const node=nodes[i],local=new T.Matrix4().compose(vec(node.translation),new T.Quaternion(...node.rotation).normalize(),new T.Vector3(node.scale,node.scale,node.scale));
  const parent=node.parent;
  result[i]=parent<0?local:world(parent).clone().multiply(local);
  visiting.delete(i);return result[i];
 }
 for(let i=0;i<nodes.length;i++)world(i);
 return result;
}
function sourceBindNodes(entry){return entry.bindNodes??entry.defaultNodes.map(n=>({name:n.Name,parent:n.ParentNode,translation:[n.Translation.X,n.Translation.Y,n.Translation.Z],rotation:[n.Rotation.X,n.Rotation.Y,n.Rotation.Z,n.Rotation.W],scale:n.Scale}));}
export function createVehicleDeformer(instance,model,selectedMeshes,entry){
 const bindNodes=sourceBindNodes(entry);
 if(!Array.isArray(model?.bones)||model.bones.length!==bindNodes.length||model.bones.some((bone,i)=>bone.name!==bindNodes[i].name||bone.parent!==bindNodes[i].parent))return null;
 if(instance.children.length!==selectedMeshes.length)return null;
 const inverseBind=worldMatrices(bindNodes).map(matrix=>matrix.clone().invert());
 const prepared=[];
 for(let i=0;i<selectedMeshes.length;i++){
  const source=selectedMeshes[i],object=instance.children[i],geometry=object.geometry;
  if(!object.isMesh||geometry.getAttribute('position')?.count!==source.vertexCount||!source.joints||!source.weights)return null;
  const positions=unpack(source.positions,Float32Array),normals=source.normals?unpack(source.normals,Float32Array):null;
  const joints=unpack(source.joints,Uint16Array),weights=unpack(source.weights,Float32Array);
  if(positions.length!==source.vertexCount*3||normals&&normals.length!==positions.length||joints.length!==source.vertexCount*4||weights.length!==source.vertexCount*4)return null;
  for(let j=0;j<joints.length;j++)if(weights[j]&&joints[j]>=bindNodes.length)return null;
  prepared.push({object,geometry,positions,normals,joints,weights});
 }
 const meshes=[];
 for(const item of prepared){
  // worldModel templates share geometry. Only the animated instance owns these
  // mutable position/normal streams; siblings and rest templates stay untouched.
  const privateGeometry=item.geometry.clone();item.object.geometry=privateGeometry;
  // PRT (native-object-lighting.js prtVertex) evaluates the transfer in each vertex's frame M,
  // the deform_skinned node transform; these streams are posed on the CPU, so the shader only sees
  // the object matrix. Ambient transfer (type 1) does not depend on M. Linear transfer (type 2)
  // reads M only through its band-1 vector, which apply() turns by the vertex's skin rotation, so
  // dot(transpose(M_object*R)*sh, v) = dot(transpose(M_object)*sh, R*v) holds exactly. Quadratic
  // transfer (type 3) is dropped to static_sh when posed (see syncPrt). The geometry userData is
  // shared with the template (BufferGeometry.copy), so nothing is recorded there.
  item.object.userData.vehicleAnimationGeometry=true;
  meshes.push({...item,geometry:privateGeometry});
 }
 // PRT attached by the object lighting (possibly after this deformer was created): keep the
 // bind-frame coefficients, turn linear band-1 vectors by the skin rotation, drop quadratic.
 const prtPending=mesh=>{const a=mesh.geometry.getAttribute('nativePrtA');return a?mesh.prt?.attribute!==a:!!mesh.prt?.attribute;};
 function syncPrt(mesh,skin){
  const a=mesh.geometry.getAttribute('nativePrtA'),c=mesh.geometry.getAttribute('nativePrtC');
  if(!a||!c){mesh.prt=mesh.prt?.dropped?mesh.prt:null;return;}
  if(mesh.prt?.attribute!==a){
   let linear=false,quadratic=false;
   for(let v=3;v<c.array.length;v+=4){if(c.array[v]===2)linear=true;else if(c.array[v]===3)quadratic=true;}
   if(quadratic){for(const name of ['nativePrtA','nativePrtB','nativePrtC'])mesh.geometry.deleteAttribute(name);mesh.prt={attribute:null,dropped:'quadratic PRT needs the per-vertex node frame; static_sh'};return;}
   mesh.prt={attribute:a,pristine:linear?a.array.slice():null,types:c.array};
  }
  const {pristine:s,types}=mesh.prt;if(!s)return;
  const d=a.array,{joints,weights}=mesh;
  for(let vertex=0;vertex<types.length/4;vertex++){
   const o=vertex*4;if(types[o+3]!==2)continue;
   // shader: prtMono = c0*w + dot(local, (c3, c1, -c2)) with c = 2a - 1.
   const bx=2*s[o+3]-1,by=2*s[o+1]-1,bz=-(2*s[o+2]-1);let x=0,y=0,z=0,total=0;
   for(let k=0;k<4;k++){const weight=weights[o+k];if(weight<=0)continue;const e=skin[joints[o+k]];total+=weight;
    x+=weight*(e[0]*bx+e[4]*by+e[8]*bz);y+=weight*(e[1]*bx+e[5]*by+e[9]*bz);z+=weight*(e[2]*bx+e[6]*by+e[10]*bz);}
   const inverse=1/total;d[o+3]=(x*inverse+1)/2;d[o+1]=(y*inverse+1)/2;d[o+2]=(1-z*inverse)/2;
  }
  a.needsUpdate=true;
 }
 // A stationary turret commonly receives a newly allocated, identical pose.
 // Compare scalar values, not the pose identity: callers may also mutate nodes.
 let previousPose=null,previousSkin=null;
 function apply(pose){
  if(pose?.nodes?.length!==bindNodes.length||pose.nodes.some((n,i)=>n.name!==bindNodes[i].name||n.parent!==bindNodes[i].parent))return false;
  let unchanged=previousPose!==null,offset=0;
  for(const node of pose.nodes){
   for(const value of node.translation)if(previousPose?.[offset++]!==value)unchanged=false;
   for(const value of node.rotation)if(previousPose?.[offset++]!==value)unchanged=false;
   if(previousPose?.[offset++]!==node.scale)unchanged=false;
  }
  if(unchanged&&globalThis.window?.HaloPrototype?.vehiclePoseReuse!==false){
   for(const mesh of meshes)if(prtPending(mesh))syncPrt(mesh,previousSkin);
   return true;
  }
  const posed=worldMatrices(pose.nodes),skin=posed.map((matrix,i)=>matrix.clone().multiply(inverseBind[i]).elements),normal=posed.map((matrix,i)=>new T.Matrix3().getNormalMatrix(matrix.clone().multiply(inverseBind[i])).elements);
  previousSkin=skin;
  for(const mesh of meshes){
   const out=mesh.geometry.getAttribute('position'),outNormal=mesh.normals?mesh.geometry.getAttribute('normal'):null;
   const dst=out.array,dn=outNormal?.array,{positions:src,normals:sn,joints,weights}=mesh;
   for(let vertex=0;vertex<src.length/3;vertex++){
    const v=vertex*3,w=vertex*4,x=src[v],y=src[v+1],z=src[v+2],nx=sn?.[v]??0,ny=sn?.[v+1]??0,nz=sn?.[v+2]??0;
    let px=0,py=0,pz=0,tx=0,ty=0,tz=0,total=0;
    for(let k=0;k<4;k++){
     const weight=weights[w+k];if(weight<=0)continue;const index=joints[w+k],e=skin[index],n=normal[index];total+=weight;
     px+=weight*(e[0]*x+e[4]*y+e[8]*z+e[12]);py+=weight*(e[1]*x+e[5]*y+e[9]*z+e[13]);pz+=weight*(e[2]*x+e[6]*y+e[10]*z+e[14]);
     if(dn){tx+=weight*(n[0]*nx+n[3]*ny+n[6]*nz);ty+=weight*(n[1]*nx+n[4]*ny+n[7]*nz);tz+=weight*(n[2]*nx+n[5]*ny+n[8]*nz);}
    }
    if(total<=0)throw Error('Vehicle vertex has no authored skin weight');
    const inverse=1/total;dst[v]=px*inverse;dst[v+1]=py*inverse;dst[v+2]=pz*inverse;
    if(dn){const length=Math.hypot(tx,ty,tz)||1;dn[v]=tx/length;dn[v+1]=ty/length;dn[v+2]=tz/length;}
   }
   out.needsUpdate=true;if(outNormal)outNormal.needsUpdate=true;
   mesh.geometry.computeBoundingSphere();mesh.geometry.computeBoundingBox();
   syncPrt(mesh,skin);
  }
  previousPose??=new Float64Array(bindNodes.length*8);offset=0;
  for(const node of pose.nodes){for(const value of node.translation)previousPose[offset++]=value;for(const value of node.rotation)previousPose[offset++]=value;previousPose[offset++]=node.scale;}
  return true;
 }
 function restore(){previousPose=null;previousSkin=null;for(const mesh of meshes){if(mesh.prt?.pristine&&mesh.geometry.getAttribute('nativePrtA')===mesh.prt.attribute){mesh.prt.attribute.array.set(mesh.prt.pristine);mesh.prt.attribute.needsUpdate=true;}mesh.geometry.getAttribute('position').array.set(mesh.positions);mesh.geometry.getAttribute('position').needsUpdate=true;if(mesh.normals){mesh.geometry.getAttribute('normal').array.set(mesh.normals);mesh.geometry.getAttribute('normal').needsUpdate=true;}mesh.geometry.computeBoundingSphere();mesh.geometry.computeBoundingBox();}}
 return {apply,restore,dispose(){for(const mesh of meshes){mesh.geometry.dispose();mesh.object.userData.vehicleAnimationGeometry=false;}}};
}
