// Static map acceleration; geometry and triangle winding remain unchanged.
export function accelerateMapRaycast(mesh, T) {
 const positions=mesh.geometry.attributes.position, index=mesh.geometry.index;
 const count=index.count/3, ids=new Uint32Array(count), bounds=new Float32Array(count*6);
 const points=positions.array,corners=index.array;
 for(let t=0;t<count;t++){ids[t]=t;const p=corners[t*3]*3,q=corners[t*3+1]*3,r=corners[t*3+2]*3;for(let axis=0;axis<3;axis++){const x=points[p+axis],y=points[q+axis],z=points[r+axis];bounds[t*6+axis]=Math.min(x,y,z);bounds[t*6+axis+3]=Math.max(x,y,z);}}
 function build(start,end){
  const low=[0,0,0],high=[0,0,0],centerLow=[0,0,0],centerHigh=[0,0,0];
  // One axis at a time in plain numbers: this walk over every triangle at every level is most of a map's index build.
  for(let a=0;a<3;a++){
   let l=Infinity,h=-Infinity,cl=Infinity,ch=-Infinity;
   for(let i=start;i<end;i++){const o=ids[i]*6+a,x=bounds[o],y=bounds[o+3],center=(x+y)/2;if(x<l)l=x;if(y>h)h=y;if(center<cl)cl=center;if(center>ch)ch=center;}
   low[a]=l;high[a]=h;centerLow[a]=cl;centerHigh[a]=ch;
  }
  const node={start,end,box:new T.Box3(new T.Vector3(...low),new T.Vector3(...high))};
  if(end-start<=16)return node;
  // Split centroid bounds, not triangle bounds. A large triangle/outlier used
  // to move the split beyond every centroid, leaving huge unsplit leaves that
  // scanned thousands of triangles for each tiny corpse contact query.
  const extent=centerHigh.map((v,a)=>v-centerLow[a]),axis=extent.indexOf(Math.max(...extent)),split=centerLow[axis]+extent[axis]/2;
  let mid=start;
  for(let i=start;i<end;i++){const t=ids[i];if((bounds[t*6+axis]+bounds[t*6+axis+3])/2<split){ids[i]=ids[mid];ids[mid++]=t;}}
  if(mid===start||mid===end){ids.subarray(start,end).sort((a,b)=>(bounds[a*6+axis]+bounds[a*6+axis+3])-(bounds[b*6+axis]+bounds[b*6+axis+3])||a-b);mid=(start+end)>>>1;}
  node.left=build(start,mid);node.right=build(mid,end);return node;
 }
 const tree=build(0,count),inverse=new T.Matrix4(),ray=new T.Ray(),a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),point=new T.Vector3(),world=new T.Vector3();
 let maskedRangeKey=null,maskedPredicate=null,enabledMask=null;
 // Environment range changes install a new predicate. Evaluate it once per
 // triangle, then share the exact result across collision and raycast queries.
 // Other predicates may depend on live state and retain their original path.
 tree.enabledTriangleMask=function(){
  const key=mesh.userData.environmentRangeKey,predicate=mesh.userData.triangleEnabled;
  if(typeof key!=='string'||typeof predicate!=='function')return null;
  if(key!==maskedRangeKey||predicate!==maskedPredicate||!enabledMask||enabledMask.byteLength!==count){
   enabledMask=new Uint8Array(count);
   for(let t=0;t<count;t++)enabledMask[t]=predicate(t)?1:0;
   maskedRangeKey=key;maskedPredicate=predicate;
  }
  return enabledMask;
 };
 tree.stats={nodes:0,maxLeafTriangles:0,maxDepth:0};
 function summarize(node,depth=0){tree.stats.nodes++;tree.stats.maxDepth=Math.max(tree.stats.maxDepth,depth);if(node.left){summarize(node.left,depth+1);summarize(node.right,depth+1);}else tree.stats.maxLeafTriangles=Math.max(tree.stats.maxLeafTriangles,node.end-node.start);}summarize(tree);
 // Collision broad phase shares the immutable triangle hierarchy with raycasts.
 // Callback vectors are scratch values; callers must copy values they retain.
 function visitTriangles(node,box,callback,idsOnly,mask,predicate){if(!node.box.intersectsBox(box))return;
   if(node.left){visitTriangles(node.left,box,callback,idsOnly,mask,predicate);visitTriangles(node.right,box,callback,idsOnly,mask,predicate);return;}
   for(let i=node.start;i<node.end;i++){const t=ids[i],off=t*3;
    if(bounds[t*6]>box.max.x||bounds[t*6+3]<box.min.x||bounds[t*6+1]>box.max.y||bounds[t*6+4]<box.min.y||bounds[t*6+2]>box.max.z||bounds[t*6+5]<box.min.z)continue;
    if(mask?!mask[t]:predicate&&!predicate(t))continue;
    // Instance collision first gathers triangle IDs and reads each vertex in
    // world space after sorting. Do not decode the same vertices here too.
    if(idsOnly){callback(t);continue;}
    a.fromBufferAttribute(positions,index.array[off]);b.fromBufferAttribute(positions,index.array[off+1]);c.fromBufferAttribute(positions,index.array[off+2]);callback(a,b,c,t);
   }
 }
 tree.queryTriangles=function(box,callback){
  visitTriangles(tree,box,callback,false,tree.enabledTriangleMask(),mesh.userData.triangleEnabled);mesh.userData.environmentTriangles?.(box,callback);
 };
 tree.queryTriangleIds=function(box,callback){visitTriangles(tree,box,callback,true,tree.enabledTriangleMask(),mesh.userData.triangleEnabled);};
 mesh.raycast=function(raycaster,hits){
  inverse.copy(mesh.matrixWorld).invert();ray.copy(raycaster.ray).applyMatrix4(inverse);
  const mask=tree.enabledTriangleMask(),predicate=mesh.userData.triangleEnabled;
  let nearest=raycaster.far,hit=null;
  function visit(node){
   if(!ray.intersectBox(node.box,point))return;
   if(!node.box.containsPoint(ray.origin)&&world.copy(point).applyMatrix4(mesh.matrixWorld).distanceTo(raycaster.ray.origin)>nearest)return;
   if(node.left){visit(node.left);visit(node.right);return;}
   for(let i=node.start;i<node.end;i++){
    const t=ids[i],off=t*3;if(mask?!mask[t]:predicate&&!predicate(t))continue;a.fromBufferAttribute(positions,index.array[off]);b.fromBufferAttribute(positions,index.array[off+1]);c.fromBufferAttribute(positions,index.array[off+2]);
    if(!ray.intersectTriangle(a,b,c,false,point))continue;
    world.copy(point).applyMatrix4(mesh.matrixWorld);const distance=world.distanceTo(raycaster.ray.origin);
    if(distance<raycaster.near||distance>nearest)continue;
    nearest=distance;hit={distance,point:world.clone(),object:mesh,faceIndex:t,face:{normal:new T.Triangle(a,b,c).getNormal(new T.Vector3())}};
   }
  }
  visit(tree);if(hit)hits.push(hit);mesh.userData.environmentRaycast?.(raycaster,hits);
  // Device machines in their presented pose (preview.js; their baked triangles are masked out of this mesh).
  mesh.userData.machineRaycast?.(raycaster,hits);
 };
 return tree;
}
