/* Authored world collision surface -> raw render triangle bindings.
 * readBinary must return the original exported bytes, not rebuilt geometry. */
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./halo3-surface-query.js'):root.Halo3SurfaceQuery,typeof module==='object'&&module.exports?require('./halo3-probes.js'):root.Halo3Probes,typeof module==='object'&&module.exports?require('./halo3-lightmap-sampling.js'):root.Halo3LightmapSampling);if(typeof module==='object'&&module.exports)module.exports=api;else root.Halo3SurfaceAssets=api;})(typeof globalThis!=='undefined'?globalThis:this,function(query,probes,sampling){
 'use strict';
 function create({definition,surfaceMappings,lightmap,renderBuffers,readBinary,lightmapTextures=null,materialSampling=null}){
  const loaded=new Map();
  function bytes(record){if(!loaded.has(record.file)){const v=readBinary(record.file);if(!(v instanceof Uint8Array)||v.byteLength!==record.bytes)throw new Error('Original render buffer bytes required');loaded.set(record.file,v);}return loaded.get(record.file);}
  function worldTriangle(mapping){
   const cluster=definition.Clusters[mapping.ClusterIndex];if(!cluster)throw new RangeError('Authored surface cluster missing');
   const mesh=lightmap.Geometry.Meshes[cluster.MeshIndex];if(!mesh)throw new RangeError('Authored cluster render mesh missing');
   const vi=mesh.VertexBufferIndices[0];if(vi===-1)return null;
   const vertex=renderBuffers.vertices[vi],index=renderBuffers.indices[mesh.IndexBufferIndices[0]];
   if(!vertex||!index||vertex.stride!==44||vertex.format.name!=='World')throw new Error('Native world float44 buffer binding required');
   const v=bytes(vertex.data),b=bytes(index.data);if(b.byteLength%2||b.byteOffset%2)throw new Error('Native uint16 index buffer alignment required');
   return query.readTriangle(new DataView(v.buffer,v.byteOffset,v.byteLength),new Uint16Array(b.buffer,b.byteOffset,b.byteLength/2),mapping.TriangleIndex,{format:'float44'});
  }
  function selectWorld(surface,point){
   const range=surfaceMappings.SurfacePlanes[surface];if(!range)throw new RangeError('Authored collision surface missing');
   const first=range.FirstSurfaceToTriangleMappingIndex,count=range.SurfaceToTriangleMappingCount;
   if(first<0||count<0||first+count>surfaceMappings.Planes.length)throw new RangeError('Authored surface mapping range invalid');
   return query.selectMappedTriangle(point,surfaceMappings.Planes.slice(first,first+count),worldTriangle);
  }
  function sampleWorld(surface,point,{lightingMode}){
   if(lightingMode!==0)throw new Error('Native world lighting mode not yet bound');
   const selected=selectWorld(surface,point);if(!selected)return null;
   const cluster=selected.mapping.ClusterIndex,mesh=lightmap.Geometry.Meshes[definition.Clusters[cluster].MeshIndex],uvIndex=mesh.VertexBufferIndices[1];
   let lightmapUvs=null;
   if(uvIndex!==-1){
    const buffer=renderBuffers.vertices[uvIndex];if(!buffer||buffer.stride!==4||buffer.format.name!=='StaticPerPixel')throw new Error('Original native lightmap UV stream required');
    const data=bytes(buffer.data),view=new DataView(data.buffer,data.byteOffset,data.byteLength);
    lightmapUvs=selected.triangle.indices.map(index=>[view.getUint16(index*4,true),view.getUint16(index*4+2,true)]);
   }
   const sample=probes.interpolateSurface({...selected.triangle,lightmapUvs,lighting:null},selected.u,selected.v);
   return {...sample,selected,cluster,route:lightmapUvs===null?'none':'lightmap',lightmapImageIndex:lightmap.ClusterStaticPerVertexLightingBuffers[cluster].LightmapBitmapsImageIndex};
  }
  //2286c0 resolves the first authored mapping/part containing the index.
  //It runs independently of which triangle later wins the point query.
  function worldMaterial(surface){
   const range=surfaceMappings.SurfacePlanes[surface];if(!range)throw new RangeError('Authored collision surface missing');
   for(let i=0;i<range.SurfaceToTriangleMappingCount;i++){
    const mapping=surfaceMappings.Planes[range.FirstSurfaceToTriangleMappingIndex+i],mesh=lightmap.Geometry.Meshes[definition.Clusters[mapping.ClusterIndex].MeshIndex];
    for(const part of mesh.Parts)if(mapping.TriangleIndex>=part.FirstIndex.Value&&mapping.TriangleIndex<part.FirstIndex.Value+part.IndexCount.Value&&part.MaterialIndex!==-1)return part.MaterialIndex;
   }
   return -1;
  }
  function sampleWorldProbe(surface,point,controls){
   const sample=sampleWorld(surface,point,controls);if(!sample)return null;
   const selectedTextures=lightmapTextures?.images?.get(sample.lightmapImageIndex)??(sample.lightmapImageIndex===0?lightmapTextures:null);if(sample.route!=='lightmap'||!selectedTextures)throw new Error('Native selected lightmap image resources required');
   const probe=sampling.sampleProbe({...selectedTextures,scales:lightmap.CoefficientsMapScale.map(s=>s.Scale)},sample.lightmapUv);
   if(probe.sh.some(channel=>!(channel[0]>0)))return {resolved:false,status:3,surface:sample};
   return {...probe,resolved:true,status:0,surface:sample};
  }
  function sampleWorldLighting(surface,point,controls){
   if(!materialSampling||!controls?.ambient)throw new Error('Original material resources and native ambient runtime controls required');
   const probe=sampleWorldProbe(surface,point,controls);if(!probe||!probe.resolved)return probe;
   const material=worldMaterial(surface),ambient=materialSampling.ambient(material,probe.surface.uv);
   return {...probes.applySurfaceAmbient(probe,probe.surface.normal,ambient,controls.ambient),material,ambient};
  }
  return Object.freeze({worldTriangle,selectWorld,sampleWorld,sampleWorldProbe,sampleWorldLighting,worldMaterial});
 }
 return Object.freeze({create});
});
