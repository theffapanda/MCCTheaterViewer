import * as T from './three.module.js';
import { accelerateMapRaycast } from './map-raycast.js';
const tolerance=1e-7,skin=.0005;
// The sweep is synchronous; scratch vectors never escape the contact result.
const sweepScratch=Array.from({length:12},()=>new T.Vector3());
function firstRoot(a,b,c){
 if(a<1e-20)return null;
 const discriminant=b*b-4*a*c;if(discriminant<0)return null;
 const t=(-b-Math.sqrt(Math.max(0,discriminant)))/(2*a);
 return t>=-tolerance&&t<=1+tolerance?T.MathUtils.clamp(t,0,1):null;
}
// Two-sided continuous sphere/triangle contact: face, edge cylinders and vertices.
// Test the entire motion, rather than short rays around the destination. This
// keeps thin triangles and elevated floors collidable at arbitrary film speeds.
function sweepSphereTriangle(start,end,radius,triangle,staticNormal=null){
 const motion=sweepScratch[0].copy(end).sub(start),normal=staticNormal||triangle.getNormal(sweepScratch[1]);
 if(normal.lengthSq()<.5)return null;
 // A sphere that stays farther than its radius from the triangle plane on
 // one side cannot reach its face, edges, or vertices. This conservative
 // rejection avoids closest-point and quadratic edge work for most broad-
 // phase candidates without changing any reachable contact.
 const signed=normal.dot(sweepScratch[5].copy(start).sub(triangle.a)),planeEnd=normal.dot(sweepScratch[5].copy(end).sub(triangle.a)),outside=radius+skin;
 if(globalThis.HaloPrototype?.spherePlaneReject!==false&&(signed>outside&&planeEnd>outside||signed< -outside&&planeEnd< -outside))return null;
 const closest=triangle.closestPointToPoint(start,sweepScratch[2]),separation=sweepScratch[3].copy(start).sub(closest),distance=separation.length();
 let best=null;
 const offer=(time,point,n)=>{if(n.lengthSq()<1e-15)return;if(!best||time<best.time-tolerance)best={time,point:point.clone(),normal:n.clone().normalize()};};
 if(distance<radius-skin){
  if(distance>tolerance)offer(0,closest,separation);
  else {const side=normal.dot(motion)>0?-1:1;offer(0,closest,sweepScratch[4].copy(normal).multiplyScalar(side));}
 }
 const speed=normal.dot(motion);
 if(Math.abs(speed)>1e-15)for(const side of [-1,1]){
  // Only entering this side can create a contact; never catch an outgoing face.
  if(speed*side>=0)continue;
  const time=(side*radius-signed)/speed;
  if(time<0||time>1)continue;
  const point=sweepScratch[6].copy(start).addScaledVector(motion,time).addScaledVector(normal,-side*radius);
  if(triangle.containsPoint(point))offer(time,point,sweepScratch[4].copy(normal).multiplyScalar(side));
 }
 const vertices=[triangle.a,triangle.b,triangle.c];
 for(let i=0;i<3;i++){
  const a=vertices[i],b=vertices[(i+1)%3],edge=sweepScratch[7].copy(b).sub(a),length=edge.lengthSq();
  if(length<1e-20)continue;
  const offset=sweepScratch[8].copy(start).sub(a),offsetProjection=offset.dot(edge)/length,motionProjection=motion.dot(edge)/length;
  const perpendicular=sweepScratch[9].copy(offset).addScaledVector(edge,-offsetProjection),velocity=sweepScratch[10].copy(motion).addScaledVector(edge,-motionProjection);
  const time=firstRoot(velocity.lengthSq(),2*perpendicular.dot(velocity),perpendicular.lengthSq()-radius*radius);
  if(time!==null){const fraction=offsetProjection+time*motionProjection;if(fraction>=0&&fraction<=1){const point=sweepScratch[6].copy(a).addScaledVector(edge,fraction);offer(time,point,sweepScratch[11].copy(start).addScaledVector(motion,time).sub(point));}}
  const relative=sweepScratch[8].copy(start).sub(a),vertexTime=firstRoot(motion.lengthSq(),2*relative.dot(motion),relative.lengthSq()-radius*radius);
  if(vertexTime!==null)offer(vertexTime,a,sweepScratch[11].copy(start).addScaledVector(motion,vertexTime).sub(a));
 }
 // Stationary/current penetration is needed after joint projection and rotation.
 const finalPoint=triangle.closestPointToPoint(end,sweepScratch[2]),finalDelta=sweepScratch[3].copy(end).sub(finalPoint),finalDistance=finalDelta.length();
 if(!best&&finalDistance<radius-skin){
  const side=normal.dot(sweepScratch[5].copy(start).sub(triangle.a))>=0?1:-1;
  const n=finalDistance>tolerance?sweepScratch[4].copy(finalDelta).normalize():sweepScratch[4].copy(normal).multiplyScalar(side);
  // Preserve the approach side when motion has already crossed the face.
  if(n.dot(normal)*side<0)n.negate();offer(1,finalPoint,n);
 }
 if(!best)return null;
 const depth=radius-best.normal.dot(sweepScratch[5].copy(end).sub(best.point));
 return depth>skin?{...best,depth:depth+skin}:null;
}
export class MapCollision {
 constructor(mesh,tree){this.mesh=mesh;this.tree=tree||accelerateMapRaycast(mesh,T);this.stats={queries:0,triangles:0};this.worldTriangles=new Map();this.queryBox=new T.Box3();this.duplicateDelta=new T.Vector3();}
 contacts(end,radius,start=end){
  this.stats.queries++;
  const mesh=this.mesh;mesh.updateMatrixWorld();
  const position=mesh.geometry.attributes.position,index=mesh.geometry.index;
  if(!this.worldMatrix||!this.worldMatrix.equals(mesh.matrixWorld)||this.positionAttribute!==position||this.indexAttribute!==index||this.positionVersion!==position.version||this.indexVersion!==index.version){this.worldMatrix=mesh.matrixWorld.clone();this.inverse=this.worldMatrix.clone().invert();this.worldTriangles.clear();this.positionAttribute=position;this.indexAttribute=index;this.positionVersion=position.version;this.indexVersion=index.version;}
  const box=this.queryBox.makeEmpty().expandByPoint(start).expandByPoint(end).expandByScalar(radius+skin).applyMatrix4(this.inverse);
  const hits=[];
  this.tree.queryTriangles(box,(a,b,c,index)=>{
   this.stats.triangles++;
   let triangle=index>=0?this.worldTriangles.get(index):null;
   if(!triangle){triangle=new T.Triangle(a.clone().applyMatrix4(mesh.matrixWorld),b.clone().applyMatrix4(mesh.matrixWorld),c.clone().applyMatrix4(mesh.matrixWorld));if(index>=0){triangle.contactNormal=triangle.getNormal(new T.Vector3());if(this.worldTriangles.size>=8192)this.worldTriangles.delete(this.worldTriangles.keys().next().value);this.worldTriangles.set(index,triangle);}}
   const hit=sweepSphereTriangle(start,end,radius,triangle,triangle.contactNormal);if(!hit)return;
   const duplicate=hits.find(h=>h.normal.dot(hit.normal)>.99999&&Math.abs(h.normal.dot(this.duplicateDelta.copy(h.point).sub(hit.point)))<skin);
   if(duplicate){if(hit.time<duplicate.time)duplicate.time=hit.time;return;}hits.push({...hit,faceIndex:index});
  });
  return hits.sort((a,b)=>a.time-b.time||a.faceIndex-b.faceIndex);
 }
 contact(end,radius,start=end){return this.contacts(end,radius,start)[0]||null;}
 // Run fn with this.tick = the film tick its queries are for. A world whose environment hook supplies surfaces that move
 // with the film (device machines, actor-pose.js livingCollision) reads it; outside such a call it is null.
 atTick(tick,fn){const before=this.tick??null;this.tick=tick;try{return fn();}finally{this.tick=before;}}
 resolveSphere(start,end,radius){
  let position=start.clone(),target=end.clone();const normals=[];
  for(let iteration=0;iteration<8;iteration++){
   const hit=this.contact(target,radius,position);if(!hit)return {position:target,normals};
   const motion=target.clone().sub(position);position.addScaledVector(motion,hit.time);
   const overlap=radius-hit.normal.dot(position.clone().sub(hit.point));if(overlap>0)position.addScaledVector(hit.normal,overlap+skin);
   const remaining=target.clone().sub(position),inward=remaining.dot(hit.normal);if(inward<0)remaining.addScaledVector(hit.normal,-inward);
   target=position.clone().add(remaining);normals.push(hit.normal);
  }
  return {position,normals};
 }
}
