// SPDX-License-Identifier: GPL-3.0-or-later
// The surfaces a player stands on when on a device machine or a hinged map object: the object's physics model, not its
// render mesh. Bipeds are carried by Havok rigid bodies, whose shapes are the physics model's (boxes and convex
// polyhedra under lists and mopps, each grown by its convex radius). They differ from the drawn mesh: on the lowered Last
// Resort crane the physics boxes are level at z 6.816..6.828 while the drawn deck slopes 1.4 degrees down, 7-8 cm below the
// feet at the far end (film 4E338FF4: 2400 standing samples sit 0-3 cm above the boxes along the whole span).
//
// Source: the native world export's authored physics models (NativeWorldAssets/<map>/authored-physics, role
// "placed-object-physics-model", one per machine palette entry / hinged object), read through the native physics helper
// (operations authored-models and authored-model) on a world opened for this and closed again.
// Each rigid body's shapes are given in its node's space; a row's shapes follow its node world matrices of the tick
// (NativeMachineScene.nodeWorlds).
// Not covered: spheres, pills and multi spheres (placeholder bodies in the surveyed maps), phantom volumes (not solid),
// the rounding of edges by the convex radius (faces are moved out by the radius, edges stay sharp), and which rigid
// bodies a region permutation selects (bodies of permutation 0 are taken).
import * as T from './three.module.js';
import { accelerateMapRaycast } from './map-raycast.js';
const vec=v=>[v.I,v.J,v.K];
// A box: half extents about a rotation (columns I, J, K) and translation in the body's space.
function boxTriangles(box,out){
 const r=box.ShapeBase?.Radius??box.ConvexBase?.Radius??0,h=vec(box.HalfExtents).map(x=>x+r),i=vec(box.RotationI),j=vec(box.RotationJ),k=vec(box.RotationK),t=vec(box.Translation);
 const corner=(a,b,c)=>[0,1,2].map(n=>t[n]+i[n]*a*h[0]+j[n]*b*h[1]+k[n]*c*h[2]);
 const quad=(p,q,s,u)=>out.push(...p,...q,...s,...p,...s,...u);
 for(const s of [-1,1]){
  quad(corner(s,-1,-1),corner(s,1,-1),corner(s,1,1),corner(s,-1,1));
  quad(corner(-1,s,-1),corner(1,s,-1),corner(1,s,1),corner(-1,s,1));
  quad(corner(-1,-1,s),corner(1,-1,s),corner(1,1,s),corner(-1,1,s));
 }
}
// A convex polyhedron: its vertices (four per four-vector row) and plane equations; each face is the vertices on its plane,
// ordered about the normal, moved out by the convex radius.
function polyhedronTriangles(model,index,out){
 const polys=model.Polyhedra,poly=polys[index];let startV=0,startP=0;
 for(let n=0;n<index;n++){startV+=polys[n].FourVectorsSize;startP+=polys[n].PlaneEquationsSize;}
 const vertices=[];
 for(let n=0;n<poly.FourVectorsSize;n++){const row=model.PolyhedronFourVectors[startV+n];if(!row)return false;
  const x=[...vec(row.FourVectorsX),row.FourVectorsXW],y=[...vec(row.FourVectorsY),row.FourVectorsYW],z=[...vec(row.FourVectorsZ),row.FourVectorsZW];
  for(let c=0;c<4&&vertices.length<poly.NumVertices;c++)vertices.push([x[c],y[c],z[c]]);}
 if(vertices.length<4)return false;
 const radius=poly.ShapeBase?.Radius??0,size=Math.max(...vec(poly.AabbHalfExtents),1e-3),near=Math.max(1e-4,size*2e-3);
 for(let n=0;n<poly.PlaneEquationsSize;n++){const plane=model.PolyhedronPlaneEquations[startP+n]?.PlaneEquation;if(!plane)return false;
  const normal=[plane.I,plane.J,plane.K],d=plane.D,on=vertices.filter(v=>Math.abs(normal[0]*v[0]+normal[1]*v[1]+normal[2]*v[2]+d)<near);if(on.length<3)continue;
  const centre=[0,1,2].map(a=>on.reduce((s,v)=>s+v[a],0)/on.length);
  // Two axes of the plane to order the vertices about the normal.
  const seed=Math.abs(normal[0])<.9?[1,0,0]:[0,1,0],u=[normal[1]*seed[2]-normal[2]*seed[1],normal[2]*seed[0]-normal[0]*seed[2],normal[0]*seed[1]-normal[1]*seed[0]],ul=Math.hypot(...u);if(!(ul>0))continue;
  for(let a=0;a<3;a++)u[a]/=ul;const w=[normal[1]*u[2]-normal[2]*u[1],normal[2]*u[0]-normal[0]*u[2],normal[0]*u[1]-normal[1]*u[0]];
  const angle=v=>Math.atan2((v[0]-centre[0])*w[0]+(v[1]-centre[1])*w[1]+(v[2]-centre[2])*w[2],(v[0]-centre[0])*u[0]+(v[1]-centre[1])*u[1]+(v[2]-centre[2])*u[2]);
  const ring=on.map(v=>({v,a:angle(v)})).sort((p,q)=>p.a-q.a).map(p=>p.v.map((x,a)=>x+normal[a]*radius));
  for(let c=1;c+1<ring.length;c++)out.push(...ring[0],...ring[c],...ring[c+1]);
 }
 return true;
}
// Every solid leaf shape under a rigid body's shape, appended to `out` as triangles (9 numbers each) in the body's space.
function shapeTriangles(model,type,index,out,skipped,depth=0){
 if(depth>8||!Number.isInteger(index)||index<0){skipped.push('invalid shape');return;}
 if(type==='Mopp'){const child=model.Mopps?.[index]?.Child?.Shape;if(!child)return skipped.push('mopp without child');return shapeTriangles(model,child.Type?.name,child.Index,out,skipped,depth+1);}
 if(type==='List'){const list=model.Lists?.[index];if(!list)return skipped.push('list missing');let start=0;for(let n=0;n<index;n++)start+=model.Lists[n].ChildShapesSize;
  for(let n=0;n<list.ChildShapesSize;n++){const child=model.ListShapes?.[start+n]?.Shape;if(!child){skipped.push('list child missing');continue;}shapeTriangles(model,child.Type?.name,child.Index,out,skipped,depth+1);}
  return;}
 if(type==='Box'){const box=model.Boxes?.[index];if(!box)return skipped.push('box missing');if(box.PhantomIndex>=0)return skipped.push('phantom');return boxTriangles(box,out);}
 if(type==='Polyhedron'){const poly=model.Polyhedra?.[index];if(!poly)return skipped.push('polyhedron missing');if(poly.PhantomIndex>=0)return skipped.push('phantom');if(!polyhedronTriangles(model,index,out))skipped.push('polyhedron data incomplete');return;}
 skipped.push(String(type));
}
// definition: an authored physics model. nodeNames: the posed model's node names (row.asset.nodes).
// Returns {shapes: [{node, positions: Float64Array (9 per triangle, node space)}], skipped: [reasons]}.
export function physicsSupportShapes(definition,nodeNames){
 const shapes=[],skipped=[];
 (definition?.RigidBodies||[]).forEach(body=>{
  if((body.Permutation??0)>0){skipped.push('permutation '+body.Permutation);return;}
  const node=nodeNames.indexOf(definition.Nodes?.[body.Node]?.Name);if(node<0){skipped.push('node not in the posed model');return;}
  const out=[];shapeTriangles(definition,body.ShapeType?.name,body.ShapeIndex,out,skipped);
  if(out.length)shapes.push({node,positions:Float64Array.from(out)});
 });
 return {shapes,skipped};
}
// The physics shapes of each machine row: [{row: index in scene.rows, shapes}] for the rows whose object has a model.
// models: [{objects: [object tag indexes], definition}].
export function machinePhysicsRows(scene,models){
 const out=[];
 scene.rows.forEach((row,index)=>{
  const model=models.find(m=>m.objects?.includes(row.placement.tagIndex));if(!model?.definition)return;
  const {shapes}=physicsSupportShapes(model.definition,row.asset.nodes.map(n=>n.name));if(shapes.length)out.push({row:index,shapes});
 });
 return out;
}
// The placed objects' physics models from the native physics helper. native(name, args): the host bridge
// (MCCDesktop.native); config: {filmId, tickRate, mapSha256}. Opens one world, reads, closes it.
export async function fetchPlacedPhysicsModels(native,config){
 const call=async(name,args)=>{const r=await native(name,args);return r&&typeof r==='object'&&r.__rawJson!==undefined?JSON.parse(r.__rawJson):r;};
 const opened=await call('native-world-open',{...config});
 try{
  const execute=async operations=>{const r=await call('native-world-execute',{session:opened.session,operations});if(r?.session!==opened.session||r.results?.length!==operations.length)throw Error('Native physics model read failed');return r.results;};
  const catalog=(await execute([{id:1,op:'authored-models'}]))[0];if(!catalog.ok)throw Error('Native physics model catalog unavailable');
  const rows=catalog.result.filter(row=>row.objects?.length);if(!rows.length)return [];
  const read=await execute(rows.map((row,i)=>({id:i+1,op:'authored-model',tagIndex:row.tagIndex})));
  // source: the export's manifest entry. Since export version placedObjects 2 it carries the scenario's scenery and crate
  // placements of the model's objects and each object's render model nodes (placedPhysicsTriangles below).
  return rows.map((row,i)=>read[i].ok&&read[i].result?.definition?{objects:row.objects,tagIndex:row.tagIndex,definition:read[i].result.definition,placements:read[i].result.source?.placements??null,objectModels:read[i].result.source?.models??null}:null).filter(Boolean);
 }finally{call('native-world-close',{session:opened.session}).catch(()=>{});}
}
// Placed scenery a player can stand on. An object is solid to a biped through its physics model (Havok shapes), which the
// structure collision does not hold: Blackout's core_shelf (a wall shelf, scenery) has a physics polyhedron and no surface
// in the map's collision BSP or instanced geometry, so a player standing on it had nothing under the feet (film A55EB1EE,
// The FFA Panda at ticks 6794-6973, origin 0.5 cm above the polyhedron's top).
// models: fetchPlacedPhysicsModels rows. Each placement stands where the scenario puts it:
//  world = T(position) * Rx(roll) * Ry(-pitch) * Rz(yaw) * node rest: the rule placed-object-pose.js uses for recorded
//  objects (roll about x, pitch about -y, yaw about z) and the one the scene export bakes the drawn objects with. Checked on
//  Blackout against the baked parts: 11 shelves at yaw 0 / 180 / -90 within 1 cm, and the tipped fusion coil (crate 3, yaw
//  -89.3, pitch 62.2, roll -90.1 degrees) within 7 mm, where the 47 other axis orders and signs are 9 mm to 0.4 wu off.
//  A node's rest matrix is the inverse of its authored inverse bind matrix (point -> forward*x + left*y + up*z + position).
// options.kinds: placement blocks taken (default scenery); options.placed(kind, index) -> false leaves a placement out (one
// the game variant does not create or a film object replaced).
// Left out and counted in `skipped`: a scaled placement (the shapes are authored for scale 1), an object without render
// model nodes, shapes physicsSupportShapes skips.
// Returns {positions: Float32Array (9 per triangle, world), placements, skipped: {reason: count}}.
function nodeRestMatrix(node){
 const f=node.inverseForward,l=node.inverseLeft,u=node.inverseUp,p=node.inversePosition;
 // Inverse of the affine map with columns f, l, u and translation p.
 const c0=[l[1]*u[2]-l[2]*u[1],l[2]*u[0]-l[0]*u[2],l[0]*u[1]-l[1]*u[0]],c1=[u[1]*f[2]-u[2]*f[1],u[2]*f[0]-u[0]*f[2],u[0]*f[1]-u[1]*f[0]],c2=[f[1]*l[2]-f[2]*l[1],f[2]*l[0]-f[0]*l[2],f[0]*l[1]-f[1]*l[0]];
 const det=f[0]*c0[0]+f[1]*c0[1]+f[2]*c0[2];if(!(Math.abs(det)>1e-12))return null;
 // Rows of the inverse 3x3 are c0, c1, c2 over the determinant.
 const r=[c0,c1,c2].map(c=>c.map(x=>x/det));
 return {rows:r,translation:r.map(row=>-(row[0]*p[0]+row[1]*p[1]+row[2]*p[2]))};
}
export function placedObjectRotation([yaw,pitch,roll]){
 const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch),cr=Math.cos(roll),sr=Math.sin(roll);
 // Rx(roll) * Ry(-pitch) * Rz(yaw), rows.
 return [[cp*cy,-cp*sy,-sp],[cr*sy-sr*sp*cy,cr*cy+sr*sp*sy,-sr*cp],[sr*sy+cr*sp*cy,sr*cy-cr*sp*sy,cr*cp]];
}
export function placedPhysicsTriangles(models,{kinds=['scenery'],placed=null}={}){
 const out=[],skipped={};let placements=0;const skip=reason=>{skipped[reason]=(skipped[reason]||0)+1;};
 for(const model of models||[]){
  if(!model?.definition||!model.placements?.length)continue;
  const shapesOf=new Map();
  for(const placement of model.placements){
   if(!kinds.includes(placement.kind))continue;
   if(placed&&placed(placement.kind,placement.index)===false){skip('not placed');continue;}
   const scale=placement.scale||1;if(Math.abs(scale-1)>1e-3){skip('scaled placement');continue;}
   const nodes=model.objectModels?.[placement.tagIndex]?.nodes;if(!nodes?.length){skip('no render model nodes');continue;}
   let entry=shapesOf.get(placement.tagIndex);
   if(!entry){const {shapes,skipped:reasons}=physicsSupportShapes(model.definition,nodes.map(n=>n.name));for(const reason of reasons)skip(reason);entry={shapes,rest:nodes.map(nodeRestMatrix)};shapesOf.set(placement.tagIndex,entry);}
   if(!entry.shapes.length)continue;
   const R=placedObjectRotation(placement.rotationRadians),t=placement.position;let any=false;
   for(const shape of entry.shapes){
    const rest=entry.rest[shape.node];if(!rest){skip('node rest matrix');continue;}
    const s=shape.positions;
    for(let i=0;i<s.length;i+=3){
     const x=rest.rows[0][0]*s[i]+rest.rows[0][1]*s[i+1]+rest.rows[0][2]*s[i+2]+rest.translation[0],y=rest.rows[1][0]*s[i]+rest.rows[1][1]*s[i+1]+rest.rows[1][2]*s[i+2]+rest.translation[1],z=rest.rows[2][0]*s[i]+rest.rows[2][1]*s[i+1]+rest.rows[2][2]*s[i+2]+rest.translation[2];
     out.push(R[0][0]*x+R[0][1]*y+R[0][2]*z+t[0],R[1][0]*x+R[1][1]*y+R[1][2]*z+t[1],R[2][0]*x+R[2][1]*y+R[2][2]*z+t[2]);
    }
    any=true;
   }
   if(any)placements++;
  }
 }
 return {positions:Float32Array.from(out),placements,skipped};
}
// The placed support world both realms query (actor-pose.js livingCollision): world triangles (9 numbers each) under the
// hierarchy the map collision uses. key names the set: the render thread and the pose worker compare it.
// query(box, callback(a, b, c, -1)) visits the triangles whose bounds meet a Box3, corners as Vector3 (reused per call).
export function createPlacedSupport(positions,key){
 if(!positions?.length)return null;
 const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(positions,3));
 const corners=positions.length/3,index=new Uint32Array(corners);for(let i=0;i<corners;i++)index[i]=i;geometry.setIndex(new T.BufferAttribute(index,1));
 const tree=accelerateMapRaycast(new T.Mesh(geometry),T);
 return {positions,key:String(key),triangles:corners/3,query:(box,callback)=>tree.queryTriangles(box,(a,b,c)=>callback(a,b,c,-1))};
}
