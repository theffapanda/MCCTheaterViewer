/* Native1fd748 static scene stages: active-BSP bounds -> world leaf traversal
 * -> authored leaf/cluster sequence -> MOPP instance queries. Dynamic objects,
 * seam traversal and post-hit relocation require their native runtime inputs. */
(function(root,factory){const common=typeof module==='object'&&module.exports,api=factory(common?require('./halo3-bsp-collision.js'):root.Halo3BspCollision,common?require('./halo3-instance-query.js'):root.Halo3InstanceQuery);if(common)module.exports=api;else root.Halo3SceneQuery=api;})(typeof globalThis!=='undefined'?globalThis:this,function(collision,instances){
 'use strict';const f=Math.fround,add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b)),mul=(a,b)=>f(f(a)*f(b)),maxFloat=f(3.4028234663852886e38);
 function intersectBounds(bounds,origin,direction,maximum=1){
  let lower=0,upper=f(maximum),hit=true;
  for(let i=0;i<3;i++){
   const d=f(direction[i]),p=f(origin[i]),lo=f(bounds[i][0]),hi=f(bounds[i][1]);
   if(Math.abs(d)<f(.0001)){if(lo>p||p>hi)hit=false;}
   else{const inverse=f(1/d),a=mul(sub(lo,p),inverse),b=mul(sub(hi,p),inverse);lower=Math.max(d>0?a:b,lower);upper=Math.min(d>0?b:a,upper);if(lower>upper)hit=false;}
   if(!hit)break;
  }
  return {hit,lower,upper};
 }
 function create(bsps){
  const entries=bsps.map(({index,definition,resources,surfaceAssets=null})=>{
   if(!Number.isInteger(index)||index<0||index>15||resources.CollisionBsps.length!==1||resources.LargeCollisionBsps.length)throw new Error('Original compact scene BSP binding required');
   const bounds=['X','Y','Z'].map(k=>[definition.Physics.MoppBoundsMin[k],definition.Physics.MoppBoundsMax[k]]);
   return {index,definition,bounds,surfaceAssets,world:collision.decode(resources.CollisionBsps[0]),instances:instances.create(definition,resources)};
  }).sort((a,b)=>a.index-b.index);
  if(new Set(entries.map(e=>e.index)).size!==entries.length)throw new Error('Native BSP indices must be unique');
  function worldStage(ray,{activeMask,queryFlags,worldState}){
   if(!Number.isInteger(activeMask)||activeMask<0||activeMask>0xffff||!Number.isInteger(queryFlags)||queryFlags<0||queryFlags>0xffffffff||typeof worldState!=='function')throw new Error('Native 16-bit active mask, static 32-bit query flags and world runtime state required; dynamic-object flags need the object dispatcher');
   let flags=queryFlags>>>0;if(!(flags&0x1800))flags|=0x1800;const collisionFlags=(flags>>>11)&63,anyHit=!!(flags&0x10000),candidates=[];
   for(const entry of entries)if(activeMask&(1<<entry.index)){const bound=intersectBounds(entry.bounds,ray.origin,ray.direction);if(bound.hit)candidates.push({entry,entryFraction:bound.lower});}
   candidates.sort((a,b)=>a.entryFraction-b.entryFraction);
   for(let i=1;i<candidates.length;i++)if(candidates[i-1].entryFraction===candidates[i].entryFraction)throw new Error('Native qsort tie ordering requires a recovered multi-BSP binding');
   const traversed=[];let hit=null,worldMaximum=1;
   for(const {entry,entryFraction}of candidates){
    if(hit&&anyHit)break;if(worldMaximum<entryFraction)continue;
    const state=worldState(entry.index);if(!state||!Object.hasOwn(state,'breakableState')||!Object.hasOwn(state,'materialMask'))throw new Error('Explicit native world material/breakable state required');
    const result=collision.cast(entry.world,{...ray,flags:collisionFlags,maxFraction:maxFloat,...state});traversed.push({bsp:entry.index,result});
    if(result.hit){if((flags&1)&&(hit?.fraction??1)>result.fraction){const plane=entry.world.planes[result.plane];hit={...result,bsp:entry.index,instance:-1,worldPlane:plane.map(v=>result.flipped?-v:v)};}if(worldMaximum>result.fraction&&result.leaves.length)worldMaximum=result.fraction;}
   }
   return {flags,collisionFlags,anyHit,candidates:candidates.map(c=>({bsp:c.entry.index,entryFraction:c.entryFraction})),traversed,hit,worldMaximum};
  }
  function castStatic(ray,controls){
   const stage=worldStage(ray,controls);if(stage.flags&0x20002)throw new Error('Native outside-world or post-hit relocation route requires additional runtime binding');
   let hit=stage.hit;const clusterQueries=[];
   if(stage.flags&8)for(const candidate of stage.candidates){
    if(hit&&stage.anyHit)break;if(stage.worldMaximum<candidate.entryFraction)continue;
    const entry=entries.find(e=>e.index===candidate.bsp),traversal=stage.traversed.find(t=>t.bsp===candidate.bsp);if(!traversal)continue;
    if(entry.definition.SeamIdentifiers.length)throw new Error('Native seam traversal requires active seam runtime data');
    const seenClusters=new Set(),seenInstances=new Set();
    for(const leaf of traversal.result.leaves){const cluster=entry.definition.Leaves[leaf]?.ClusterNew;if(!Number.isInteger(cluster))throw new Error('Authored leaf-to-cluster entry missing');if(seenClusters.has(cluster))continue;seenClusters.add(cluster);
     const result=entry.instances.castCluster(cluster,{...ray,flags:stage.collisionFlags,maxFraction:hit?.fraction??1},{queryFlags:stage.flags,lightmapRecords:controls.lightmapRecords?.(entry.index)??null,acceptCandidate:index=>{if(seenInstances.has(index))return false;seenInstances.add(index);return true;}});clusterQueries.push({bsp:entry.index,cluster,candidates:result.candidates});
     if(result.hit){hit={...result.hit,bsp:entry.index};if(stage.anyHit)break;}
    }
   }
   return {...stage,hit,clusterQueries,point:ray.origin.map((v,i)=>add(v,mul(ray.direction[i],hit?.fraction??1)))};
  }
  function sampleStaticSurface(ray,controls){
   const query=castStatic(ray,controls);if(!query.hit)return {query,surface:null,material:-1};
   const hit=query.hit,assets=entries.find(e=>e.index===hit.bsp).surfaceAssets;
   if(!assets?.world||!assets?.instances)throw new Error('Original world and instance surface resource bindings required');
   const world=hit.instance===-1;
   const surface=world?assets.world.sampleWorld(hit.surface,query.point,{lightingMode:0}):assets.instances.sample(hit.instance,hit.surface,query.point);
   const material=world?assets.world.worldMaterial(hit.surface):assets.instances.material(hit.instance,hit.surface);
   return {query,surface,material};
  }
  //1fd748 dispatches dynamic objects after both static stages, even when an
  //any-hit static query already succeeded. Native broad-phase service required.
  function castScene(ray,controls){
   if(!Number.isInteger(controls.objectFlags)||controls.objectFlags<0||controls.objectFlags>0xffffffff)throw new Error('Native high query word required');
   if((controls.objectFlags&1)&&!(controls.queryFlags&8))throw new Error('Dynamic-only cluster dispatch requires its native cluster binding');
   const query=castStatic(ray,controls);let hit=query.hit,dynamic=null;
   if(controls.objectFlags&1){
    if(typeof controls.queryObjects!=='function'||!Array.isArray(controls.excluded)||controls.excluded.length!==3||!controls.excluded.every(Number.isInteger))throw new Error('Native dynamic scene producer and exclusions required');
    dynamic=controls.queryObjects({...ray,flags:query.collisionFlags,maxFraction:hit?.fraction??1},{low:query.flags,high:controls.objectFlags,excluded:controls.excluded});
    if(!dynamic||!Object.hasOwn(dynamic,'hit'))throw new Error('Native dynamic scene result required');
    if(dynamic.hit)hit=dynamic.hit;
   }
   return {...query,hit,dynamic,point:ray.origin.map((v,i)=>add(v,mul(ray.direction[i],hit?.fraction??1)))};
  }
  function sampleStaticLighting(ray,controls){
   const query=castStatic(ray,controls);if(!query.hit)return {query,lighting:null};
   const hit=query.hit,assets=entries.find(e=>e.index===hit.bsp).surfaceAssets;
   if(!assets?.world||!assets?.instances)throw new Error('Original world and instance lighting resource bindings required');
   const lighting=hit.instance===-1?assets.world.sampleWorldLighting(hit.surface,query.point,{lightingMode:0,ambient:controls.ambient}):assets.instances.sampleLighting(hit.instance,hit.surface,query.point,{ambient:controls.ambient});
   return {query,lighting};
  }
  return Object.freeze({worldStage,castStatic,castScene,sampleStaticSurface,sampleStaticLighting});
 }
 return Object.freeze({intersectBounds,create});
});
