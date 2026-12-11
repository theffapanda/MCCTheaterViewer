/* Native228cd0 instance surface branch. The scene collision dispatcher must
 * supply the authored instance and collision surface; no nearest selection. */
(function(root,factory){const common=typeof module==='object'&&module.exports;const api=factory(common?require('./halo3-surface-query.js'):root.Halo3SurfaceQuery,common?require('./halo3-bsp-collision.js'):root.Halo3BspCollision,common?require('./halo3-probes.js'):root.Halo3Probes,common?require('./halo3-lightmap-sampling.js'):root.Halo3LightmapSampling);if(common)module.exports=api;else root.Halo3InstanceSurface=api;})(typeof globalThis!=='undefined'?globalThis:this,function(query,collision,probes,sampling){
 'use strict';
 const f=Math.fround,add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b)),mul=(a,b)=>f(f(a)*f(b));
 // 229c30: within 0.1 of the triangle plane and inside all three edges.
 function nearTriangle(p,a,b,c){
  const q=[0,1,2].map(i=>sub(p[i],a[i])),v=[0,1,2].map(i=>sub(b[i],a[i])),w=[0,1,2].map(i=>sub(c[i],a[i])),n=[sub(mul(w[2],v[1]),mul(w[1],v[2])),sub(mul(w[0],v[2]),mul(w[2],v[0])),sub(mul(w[1],v[0]),mul(v[1],w[0]))];
  const length=f(Math.sqrt(add(add(mul(n[0],n[0]),mul(n[1],n[1])),mul(n[2],n[2]))));if(!(f(.0001)>Math.abs(length))){const inverse=f(1/length);for(let i=0;i<3;i++)n[i]=mul(n[i],inverse);}
  const distance=Math.abs(add(add(mul(q[1],n[1]),mul(q[0],n[0])),mul(q[2],n[2])));if(distance>f(.1))return null;
  const first=add(add(mul(sub(mul(v[0],n[2]),mul(v[2],n[0])),q[1]),mul(sub(mul(v[2],n[1]),mul(v[1],n[2])),q[0])),mul(sub(mul(v[1],n[0]),mul(v[0],n[1])),q[2]));if(0>first)return null;
  const second=add(add(mul(sub(mul(w[1],n[2]),mul(w[2],n[1])),q[0]),mul(sub(mul(w[2],n[0]),mul(w[0],n[2])),q[1])),mul(sub(mul(w[0],n[1]),mul(w[1],n[0])),q[2]));if(0>second)return null;
  const e=[0,1,2].map(i=>sub(c[i],b[i])),r=[0,1,2].map(i=>sub(p[i],b[i]));
  const third=add(add(mul(sub(mul(e[0],n[2]),mul(e[2],n[0])),r[1]),mul(sub(mul(e[2],n[1]),mul(e[1],n[2])),r[0])),mul(sub(mul(e[1],n[0]),mul(e[0],n[1])),r[2]));if(0>third)return null;
  return distance;
 }
 function create({definition,collisionResources,lightmap,renderBuffers,readBinary,lightmapTextures=null,materialSampling=null,eldoLikeObjectLighting=false}){
  const loaded=new Map();
  function bytes(record){if(!loaded.has(record.file)){const data=readBinary(record.file);if(!(data instanceof Uint8Array)||data.length!==record.bytes)throw new Error('Original instance render bytes required');loaded.set(record.file,data);}return loaded.get(record.file);}
  function binding(instance){
   const placement=definition.InstancedGeometryInstances[instance],geometry=collisionResources.InstancedGeometry[placement?.DefinitionIndex];if(!placement||!geometry)throw new Error('Authored instance placement/definition required');
   const mesh=lightmap.Geometry.Meshes[geometry.MeshIndex],compression=lightmap.Geometry.Compression[geometry.CompressionIndex];if(!mesh||!compression)throw new Error('Authored instance render mesh/compression required');
   const transform=[placement.Scale];for(let r=1;r<=4;r++)for(let c=1;c<=3;c++)transform.push(placement.Matrix[`m${r}${c}`]);
   return {placement,geometry,mesh,transform,bounds:['X','Y','Z','U','V'].map(k=>[compression[k].Lower,compression[k].Upper])};
  }
  function triangle(bound,mapping){
   const vertex=renderBuffers.vertices[bound.mesh.VertexBufferIndices[0]],index=renderBuffers.indices[bound.mesh.IndexBufferIndices[0]];
   if(!vertex||!index||vertex.stride!==36||vertex.format.name!=='Rigid')throw new Error('Original instance rigid36 buffers required');
   const v=bytes(vertex.data),i=bytes(index.data);return query.readTriangle(new DataView(v.buffer,v.byteOffset,v.byteLength),new Uint16Array(i.buffer,i.byteOffset,i.byteLength/2),mapping.TriangleIndex,{format:'packed36',bounds:bound.bounds});
  }
  // 2292d6..2293e8, scenario +2 bit 7 ("use eldo-like objects lighting sampling"): the collision
  // surface mapping is unused. Walk the mesh parts' render triangles (22a198: 0.1 axis rejection,
  // every local vertex normal z >= 0.7, 229c30, 229f50). Distance is not compared between
  // triangles: the last accepted triangle stands unless one lies within 0.001 of the point.
  function selectRenderTriangle(bound,point){
   const vi=bound.mesh.VertexBufferIndices[0],ii=bound.mesh.IndexBufferIndices[0];if(!(vi>=0&&vi<65535&&ii>=0&&ii<65535))return null;
   const vertex=renderBuffers.vertices[vi],index=renderBuffers.indices[ii];if(!vertex||!index||vertex.stride!==36||vertex.format.name!=='Rigid')throw new Error('Original instance rigid36 buffers required');
   const vb=bytes(vertex.data),ib=bytes(index.data),view=new DataView(vb.buffer,vb.byteOffset,vb.byteLength),indices=new Uint16Array(ib.buffer,ib.byteOffset,ib.byteLength/2),tolerance=f(.1),normalScale=f(1/32767),minimumZ=f(.7);
   const decoded=[[0,0,0],[0,0,0],[0,0,0]],vertexAt=[0,0,0];let chosen=-1,u=0,v=0;
   search:for(const part of bound.mesh.Parts){
    const first=part.FirstIndex.Value,end=first+part.IndexCount.Value;
    candidate:for(let t=first;t<end;t+=3){
     if(t+2>=indices.length)throw new Error('Native render triangle outside resource');
     for(let k=0;k<3;k++){vertexAt[k]=indices[t+k]*36;if(vertexAt[k]+36>view.byteLength)throw new Error('Native triangle vertex outside resource');}
     for(let axis=0;axis<3;axis++){
      const lower=bound.bounds[axis][0],span=sub(bound.bounds[axis][1],lower),p=f(point[axis]);let above=true,below=true;
      for(let k=0;k<3;k++){const value=add(mul(span,f(view.getUint16(vertexAt[k]+axis*2,true)/65535)),lower);decoded[k][axis]=value;if(!(p>add(value,tolerance)))above=false;if(!(sub(value,tolerance)>p))below=false;}
      if(above||below)continue candidate;
     }
     for(let k=0;k<3;k++)if(minimumZ>Math.max(-1,mul(view.getInt16(vertexAt[k]+16,true),normalScale)))continue candidate;
     const distance=nearTriangle(point,decoded[0],decoded[1],decoded[2]);if(distance===null)continue;
     const weights=query.triangleWeights(point,decoded);if(weights.u===0&&weights.v===0)continue;
     chosen=t;u=weights.u;v=weights.v;if(f(.001)>distance)break search;
    }
   }
   return chosen===-1?null:{triangle:triangle(bound,{TriangleIndex:chosen+2}),u,v};
  }
  function select(instance,surface,point){
   const bound=binding(instance);
   if(eldoLikeObjectLighting)return selectRenderTriangle(bound,collision.inverseRay(bound.transform,{origin:point,direction:[0,0,0]}).origin);
   // 228cd0/229120: an authored empty surface mapping is a failed sample,
   // not a resource error. Let the object query try its remaining rays/probes.
   // Icebox's collision-only snow instances intentionally have no mappings.
   if(bound.geometry.SurfacePlanes.length===0)return null;
   const range=bound.geometry.SurfacePlanes[surface];if(!range)throw new Error('Authored instance collision surface mapping required');
   const localPoint=collision.inverseRay(bound.transform,{origin:point,direction:[0,0,0]}).origin;
   return query.selectMappedTriangle(localPoint,bound.geometry.Planes.slice(range.FirstSurfaceToTriangleMappingIndex,range.FirstSurfaceToTriangleMappingIndex+range.SurfaceToTriangleMappingCount),m=>triangle(bound,m));
  }
  function material(instance,surface){
   // 2286c0 returns no material for an instance when the scenario flag is set.
   if(eldoLikeObjectLighting)return -1;
   const {geometry,mesh}=binding(instance),range=geometry.SurfacePlanes[surface];if(!range)throw new Error('Authored instance material mapping required');
   for(let i=0;i<range.SurfaceToTriangleMappingCount;i++){const mapping=geometry.Planes[range.FirstSurfaceToTriangleMappingIndex+i];for(const part of mesh.Parts)if(mapping.TriangleIndex>=part.FirstIndex.Value&&mapping.TriangleIndex<part.FirstIndex.Value+part.IndexCount.Value&&part.MaterialIndex!==-1)return part.MaterialIndex;}return -1;
  }
  function sample(instance,surface,point){
   const bound=binding(instance),record=lightmap.InstancedGeometry[instance];if(!record)throw new Error('Original instance lightmap record required');
   const selected=select(instance,surface,point);if(!selected)return null;
   let lightmapUvs=null,lighting=null,fixedSh=null,route='none';const policy=bound.placement.LightmappingPolicy.value;
   if(policy===0||policy===3){
    const entry=lightmap.Geometry.InstancedGeometryPerPixelLighting[bound.placement.LightmapTexcoordBlockIndex];if(!entry||entry.VertexBufferIndex===-1)return null;
    const buffer=renderBuffers.vertices[entry.VertexBufferIndex];if(!buffer||buffer.stride!==4||buffer.format.name!=='StaticPerPixel')throw new Error('Original instance lightmap UV stream required');
    const data=bytes(buffer.data),v=new DataView(data.buffer,data.byteOffset,data.byteLength);lightmapUvs=selected.triangle.indices.map(i=>[v.getUint16(i*4,true),v.getUint16(i*4+2,true)]);route='lightmap';
   }else if(policy===1){
    if(record.StaticPerVertexLightingIndex===-1)return null;const index=lightmap.StaticPerVertexLightingBuffers[record.StaticPerVertexLightingIndex]?.VertexBufferIndex,buffer=renderBuffers.vertices[index];
    if(!buffer||buffer.stride!==20||buffer.format.name!=='StaticPerVertex')throw new Error('Original instance CPU lighting stream required');const data=bytes(buffer.data);lighting=selected.triangle.indices.map(i=>data.subarray(i*20,i*20+20));route='per-vertex';
   }else if(policy===2){
    if(record.InstancedGeometryLightProbesIndex===-1)return null;const p=lightmap.InstancedGeometryLightProbes[record.InstancedGeometryLightProbesIndex]?.LightProbe;if(!p)throw new Error('Original instance fixed SH probe required');
    fixedSh=probes.decodeFixedProbe({directionHalf:p.DominantLightDirection,intensityHalf:p.DominantLightIntensity,shHalf:[p.SHRed,p.SHGreen,p.SHBlue]},point).sh;route='fixed-sh';
   }else return null;
   const result=probes.interpolateSurface({...selected.triangle,lightmapUvs,lighting},selected.u,selected.v);if(!result.resolved)return null;
   return {...result,selected,instance,route,fixedSh,lightmapImageIndex:record.LightmapBitmapsImageIndex};
  }
  function sampleProbe(instance,surface,point){
   const selected=sample(instance,surface,point);if(!selected)return null;
   let probe;
   if(selected.route==='per-vertex')probe=probes.expandSurfaceLighting(selected.lighting);
   else if(selected.route==='fixed-sh')probe=probes.expandFullSh(selected.fixedSh);
   else if(selected.route==='lightmap'){
    const selectedTextures=lightmapTextures?.images?.get(selected.lightmapImageIndex)??(selected.lightmapImageIndex===0?lightmapTextures:null);if(!selectedTextures)throw new Error('Original selected instance lightmap arrays required');
    probe=sampling.sampleProbe({...selectedTextures,scales:lightmap.CoefficientsMapScale.map(s=>s.Scale)},selected.lightmapUv);
    if(probe.sh.some(c=>!(c[0]>0)))return {resolved:false,status:3,surface:selected};
   }else throw new Error('Native instance lighting route unresolved');
   return {...probe,status:0,surface:selected};
  }
  function sampleLighting(instance,surface,point,controls){
   if(!materialSampling||!controls?.ambient)throw new Error('Original instance material resources and ambient controls required');
   const probe=sampleProbe(instance,surface,point);if(!probe||!probe.resolved)return probe;
   const materialIndex=material(instance,surface),ambient=materialSampling.ambient(materialIndex,probe.surface.uv);
   return {...probes.applySurfaceAmbient(probe,probe.surface.normal,ambient,controls.ambient),material:materialIndex,ambient};
  }
  return Object.freeze({binding,triangle,select,material,sample,sampleProbe,sampleLighting});
 }
 return Object.freeze({create});
});
