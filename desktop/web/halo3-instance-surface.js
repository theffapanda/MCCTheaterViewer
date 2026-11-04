/* Native228cd0 instance surface branch. The scene collision dispatcher must
 * supply the authored instance and collision surface; no nearest selection. */
(function(root,factory){const common=typeof module==='object'&&module.exports;const api=factory(common?require('./halo3-surface-query.js'):root.Halo3SurfaceQuery,common?require('./halo3-bsp-collision.js'):root.Halo3BspCollision,common?require('./halo3-probes.js'):root.Halo3Probes,common?require('./halo3-lightmap-sampling.js'):root.Halo3LightmapSampling);if(common)module.exports=api;else root.Halo3InstanceSurface=api;})(typeof globalThis!=='undefined'?globalThis:this,function(query,collision,probes,sampling){
 'use strict';
 function create({definition,collisionResources,lightmap,renderBuffers,readBinary,lightmapTextures=null,materialSampling=null}){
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
  function select(instance,surface,point){
   const bound=binding(instance);
   // 228cd0/229120: an authored empty surface mapping is a failed sample,
   // not a resource error. Let the object query try its remaining rays/probes.
   // Icebox's collision-only snow instances intentionally have no mappings.
   if(bound.geometry.SurfacePlanes.length===0)return null;
   const range=bound.geometry.SurfacePlanes[surface];if(!range)throw new Error('Authored instance collision surface mapping required');
   const localPoint=collision.inverseRay(bound.transform,{origin:point,direction:[0,0,0]}).origin;
   return query.selectMappedTriangle(localPoint,bound.geometry.Planes.slice(range.FirstSurfaceToTriangleMappingIndex,range.FirstSurfaceToTriangleMappingIndex+range.SurfaceToTriangleMappingCount),m=>triangle(bound,m));
  }
  function material(instance,surface){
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
