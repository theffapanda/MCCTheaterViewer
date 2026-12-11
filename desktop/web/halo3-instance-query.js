/* Native260b20/260cb8 cluster MOPP -> original instance collision resources.
 * The scene dispatcher supplies clusters and candidate acceptance state.
 * This does not infer active BSPs, cluster membership or lighting records. */
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./halo3-mopp-ray.js'):root.Halo3MoppRay,typeof module==='object'&&module.exports?require('./halo3-bsp-collision.js'):root.Halo3BspCollision);if(typeof module==='object'&&module.exports)module.exports=api;else root.Halo3InstanceQuery=api;})(typeof globalThis!=='undefined'?globalThis:this,function(mopp,collision){
 'use strict';const f=Math.fround;
 function create(definition,resources){
  const decoded=new Map(),decodedRender=new Map();
  function instance(index){
   const p=definition.InstancedGeometryInstances[index];if(!p)throw new RangeError('Native MOPP instance key has no authored placement');
   const geometry=resources.InstancedGeometry[p.DefinitionIndex];if(!geometry)throw new RangeError('Native instance collision definition missing');
   if(!decoded.has(p.DefinitionIndex))decoded.set(p.DefinitionIndex,collision.decode(geometry.CollisionInfo));
   if(geometry.RenderBsp?.length&&!decodedRender.has(p.DefinitionIndex))decodedRender.set(p.DefinitionIndex,collision.decode(geometry.RenderBsp[0]));
   const t=[p.Scale];for(let r=1;r<=4;r++)for(let c=1;c<=3;c++)t.push(p.Matrix[`m${r}${c}`]);
   return {bsp:decoded.get(p.DefinitionIndex),descriptor:{index,flags:p.Flags.value,transform:t,center:['X','Y','Z'].map(k=>p.WorldBoundingSphereCenter[k]),radius:p.BoundingSphereRadiusBounds.Lower,renderBsp:decodedRender.get(p.DefinitionIndex)??null}};
  }
  function castCluster(clusterIndex,ray,{queryFlags,acceptCandidate,lightmapRecords=null}){
   if(typeof acceptCandidate!=='function')throw new Error('Native scene candidate acceptance state required');
   const cluster=definition.Clusters[clusterIndex];if(!cluster)throw new RangeError('Native cluster missing');
   const codes=cluster.InstancedGeometryPhysics.MoppCodes;
   if(!codes.length)return {hit:null,candidates:[]};
   if(codes.length!==1)throw new Error('Native multi-code cluster shape binding unresolved');
   let hit=null,maximum=f(ray.maxFraction??1);
   const end=ray.origin.map((v,i)=>f(f(v)+f(ray.direction[i])));
   const candidates=mopp.enumerate(codes[0],ray.origin,end,{maxFraction:maximum,visit(index,fraction){
    if(!acceptCandidate(index))return fraction;
    const resolved=instance(index),next=collision.instanceCandidate(resolved.bsp,resolved.descriptor,{...ray,maxFraction:maximum},{queryFlags,lightmapRecords});
    if(next){hit=next;maximum=next.fraction;return queryFlags&0x10000?0:Math.min(fraction,maximum);}
    return fraction;
   }});
   return {hit,candidates};
  }
  return Object.freeze({castCluster});
 }
 return Object.freeze({create});
});
