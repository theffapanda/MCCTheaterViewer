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
  return rows.map((row,i)=>read[i].ok&&read[i].result?.definition?{objects:row.objects,tagIndex:row.tagIndex,definition:read[i].result.definition}:null).filter(Boolean);
 }finally{call('native-world-close',{session:opened.session}).catch(()=>{});}
}
