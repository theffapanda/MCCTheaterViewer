// The 11 installed campaign maps use this separate Chief mode. Its decoded
// geometry, shader bindings and bitmap pixels match, but their tag IDs differ.
export function resolveCampaignChiefMapSource(mapHash,entry,body){
 if(!entry||entry.sourceMapHash!==mapHash||entry.sharedAssetSourceMapHash!==body?.sourceMapHash||
    entry.body!=='chief-campaign-base.json')throw Error('Campaign Chief map route identity mismatch');
 if(body.schema!=='halo3-campaign-chief/v1'||body.tag!=='objects\\characters\\masterchief\\masterchief'||
    body.bones?.length!==51||body.meshes?.length!==6||body.materials?.length!==6||
    !body.markers?.some(marker=>marker.name==='right_hand'))
  throw Error('Campaign Chief shared body topology mismatch');
 if(!Number.isInteger(entry.modelTagId)||!Number.isInteger(entry.graphTagId)||
    !Array.isArray(entry.materialTagIds)||entry.materialTagIds.length!==body.materials.length||
    !Array.isArray(entry.materialBitmapTagIds)||entry.materialBitmapTagIds.length!==body.materials.length||
    entry.materialTagIds.some(id=>!Number.isInteger(id))||
    !entry.animationRoutes||Object.keys(entry.animationRoutes).length<20)
  throw Error('Campaign Chief map source tag identities unavailable');
 for(const route of Object.values(entry.animationRoutes))
  if(!Number.isInteger(route.animationIndex)||!/^([a-f0-9]{64})$/.test(route.resourceSha256))
   throw Error('Campaign Chief animation route identity unavailable');
 const materials=body.materials.map((material,i)=>{
  const slots=material.nativeShader?.textureSlots??[];
  const ids=entry.materialBitmapTagIds[i];
  if(!Array.isArray(ids)||ids.length!==slots.length||ids.some(id=>!Number.isInteger(id)))
   throw Error(`Campaign Chief material ${i} bitmap route identity unavailable`);
  return {...material,sourceTagId:entry.materialTagIds[i],
   nativeShader:{...material.nativeShader,sourceMapHash:mapHash,
    textureSlots:slots.map((slot,j)=>({...slot,bitmapTagId:ids[j]}))}};
 });
 return {body:{...body,sourceMapHash:mapHash,sourceFile:entry.sourceFile,tagIndex:entry.modelTagId,
  materials,nativeModelBasis:{...body.nativeModelBasis,sourceMapHash:mapHash},
  source:{...body.source,modelTagId:entry.modelTagId,sharedGeometrySourceMapHash:body.sourceMapHash}},
  animationRoutes:entry.animationRoutes,graphTagId:entry.graphTagId,
  provenance:'installed-campaign-map-verified-shared-source'};
}
