// Map-local tag IDs vary, while all audited installed multiplayer mp_elite
// render geometry has the same 55-node layout and mesh data. The source body
// and decoded clips are packaged once; this attaches the audited identity of
// the active map. Shader/texture bindings retain their own extraction source.
export function resolveEliteMapSource(mapHash,entry,body,poses){
 if(!entry||entry.sourceMapHash!==mapHash)throw Error('Elite map route identity mismatch');
 if(!Number.isInteger(entry.modelTagId)||!Number.isInteger(entry.graphTagId)||
    !Array.isArray(entry.materialTagIds)||entry.materialTagIds.length!==body.materials?.length||
    entry.materialTagIds.some(id=>!Number.isInteger(id))||
    !entry.clipRoutes||Object.keys(entry.clipRoutes).length!==16)throw Error('Elite map source tag identities unavailable');
 let mappedBody;
 if(!entry.sharedAssetSourceMapHash){
  if(body.sourceMapHash!==mapHash||body.tagIndex!==entry.modelTagId||
     body.materials.some((material,i)=>material.sourceTagId!==entry.materialTagIds[i]))
   throw Error('Elite direct source identity mismatch');
  mappedBody=body;
 }else{
  if(body.sourceMapHash!==entry.sharedAssetSourceMapHash||body.bones?.length!==55||
     body.materials.some((m,i)=>!m.name||!Number.isInteger(entry.materialTagIds[i])))
   throw Error('Elite shared body identity mismatch');
  const materials=body.materials.map((material,i)=>({...material,sourceTagId:entry.materialTagIds[i]}));
  mappedBody={...body,sourceMapHash:mapHash,sourceFile:entry.sourceFile,
   tagIndex:entry.modelTagId,materials,
   nativeModelBasis:{...body.nativeModelBasis,sourceMapHash:mapHash},
   source:{...body.source,modelTagId:entry.modelTagId,sharedGeometrySourceMapHash:body.sourceMapHash}};
 }
 if(poses.sourceMapHash!==(entry.sharedPoseSourceMapHash??mapHash)||poses.skeleton?.length!==mappedBody.bones.length)
  throw Error('Elite pose source identity mismatch');
 const clips={};
 for(const [key,clip] of Object.entries(poses.clips)){
  const route=entry.clipRoutes[key];
  if(!route||!Number.isInteger(route.animationIndex)||!Number.isInteger(route.sourceGraphTagId)||
     !Number.isInteger(route.resourceGroupIndex)||!Number.isInteger(route.resourceGroupMemberIndex)||
     route.sourceGraphTagId!==(key.startsWith('turn')?entry.childGraphTagId:entry.graphTagId))
   throw Error(`Elite ${key} clip route identity mismatch`);
  if(!entry.sharedPoseSourceMapHash&&
     (clip.animationIndex!==route.animationIndex||clip.sourceGraphTagId!==route.sourceGraphTagId||
      clip.resourceGroupIndex!==route.resourceGroupIndex||clip.resourceGroupMemberIndex!==route.resourceGroupMemberIndex))
   throw Error(`Elite ${key} direct clip route mismatch`);
  clips[key]={...clip,animationIndex:route.animationIndex,sourceGraphTagId:route.sourceGraphTagId,
   resourceGroupIndex:route.resourceGroupIndex,resourceGroupMemberIndex:route.resourceGroupMemberIndex};
 }
 const mappedPoses=entry.sharedPoseSourceMapHash?{...poses,sourceMapHash:mapHash,graphTagId:entry.graphTagId,
  clips,sharedPoseSourceMapHash:poses.sourceMapHash}:poses;
 return {body:mappedBody,poses:mappedPoses,
  provenance:entry.sharedPoseSourceMapHash?'installed-map-verified-shared-clip-bytes':'installed-map-extraction'};
}
