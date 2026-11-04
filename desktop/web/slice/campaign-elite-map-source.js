// Campaign NPC Elite uses objects\characters\elite\elite, a distinct render
// model from multiplayer mp_elite. The 11 installed campaign maps have shared
// decoded body, shader pixels and chosen source clip bytes, but local tag IDs.
const CLIP_KEYS=['idle','moveFront','landingDead','moveBack','moveLeft','moveRight','airborne','airborneArc',
 'landHard','landSoft','walkBack','walkFront','walkLeft','walkRight'];
export function resolveCampaignEliteMapSource(mapHash,entry,body,poses){
 if(!entry||entry.sourceMapHash!==mapHash||entry.sharedAssetSourceMapHash!==body?.sourceMapHash||
    entry.sharedPoseSourceMapHash!==poses?.sourceMapHash)
  throw Error('Campaign Elite map route identity mismatch');
 if(!Number.isInteger(entry.modelTagId)||!Number.isInteger(entry.spHlmtTagId)||
    !Number.isInteger(entry.graphTagId)||!Array.isArray(entry.materialTagIds)||
    entry.materialTagIds.length!==body.materials?.length||
    entry.materialTagIds.some(id=>!Number.isInteger(id))||
    Object.keys(entry.clipRoutes??{}).length!==CLIP_KEYS.length||
    Object.keys(poses.clips??{}).length!==CLIP_KEYS.length)
  throw Error('Campaign Elite map source tag identities unavailable');
 if(body.tag!=='objects\\characters\\elite\\elite'||body.bones?.length!==55||body.meshes?.length!==9||
    poses.skeleton?.length!==55)
  throw Error('Campaign Elite shared source topology mismatch');
 const clips={};
 for(const key of CLIP_KEYS){
  const clip=poses.clips[key],route=entry.clipRoutes[key];
  if(!clip||!route||!Number.isInteger(route.animationIndex)||
     route.sourceGraphTagId!==entry.graphTagId||route.resourceSha256!==clip.resourceSha256)
   throw Error(`Campaign Elite ${key} clip route identity mismatch`);
  clips[key]={...clip,animationIndex:route.animationIndex,sourceGraphTagId:route.sourceGraphTagId};
 }
 const mappedBody={...body,sourceMapHash:mapHash,sourceFile:entry.sourceFile,
  tagIndex:entry.modelTagId,
  materials:body.materials.map((material,i)=>({...material,sourceTagId:entry.materialTagIds[i]})),
  nativeModelBasis:{...body.nativeModelBasis,sourceMapHash:mapHash},
  source:{...body.source,modelTagId:entry.modelTagId,sharedGeometrySourceMapHash:body.sourceMapHash}};
 const mappedPoses={...poses,sourceMapHash:mapHash,graphTagId:entry.graphTagId,
  clips,sharedPoseSourceMapHash:poses.sourceMapHash};
 return {body:mappedBody,poses:mappedPoses,provenance:'installed-campaign-map-verified-shared-source'};
}
