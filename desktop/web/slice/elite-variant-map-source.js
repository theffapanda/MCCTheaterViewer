// Every installed multiplayer map uses the same audited mp_elite geometry and
// the same decoded pixels for these film-observed armor families. Reattach the
// active map's tag identities before selection or material preparation.
export function resolveEliteVariantMapSource(mapHash,route,source,body){
 if(!route||route.sourceMapHash!==mapHash||route.sharedAssetSourceMapHash!==source?.sourceMapHash||
    source.schema!=='halo3-armor-meshes/v1'||source.characterModel!==1||
    body?.sourceMapHash!==mapHash||body.tag!==source.tag||body.tagIndex!==route.modelTagId||
    source.boneNames?.length!==body.bones?.length||source.boneNames.some((name,i)=>name!==body.bones[i].name)||
    route.materialTagIds?.length!==source.materials?.length||
    body.materials?.length!==source.materials.length||
    body.materials.some((material,i)=>material.name!==source.materials[i].name||material.sourceTagId!==route.materialTagIds[i]))
  throw Error('Elite variant map source identity mismatch');
 if(!route.bitmapTagIds||!source.meshes?.length||!source.regions?.length||
    !source.supportedSelectors?.length||!Array.isArray(route.materialTagIds)||
    route.materialTagIds.some(id=>!Number.isInteger(id)))
  throw Error('Elite variant map route incomplete');
 const materials=source.materials.map((material,i)=>{
  const sourceTagId=route.materialTagIds[i],shader=material.nativeShader;
  if(!shader)return {...material,sourceTagId};
  if(shader.path!==`objects\\characters\\elite\\shaders\\${material.name}`||
     shader.sourceMapHash!==source.sourceMapHash||!Array.isArray(shader.textureSlots))
   throw Error(`Elite variant ${material.name} shader identity mismatch`);
  const textureSlots=shader.textureSlots.map(slot=>{
   const bitmapTagId=route.bitmapTagIds[slot.bitmapTagId];
   if(!Number.isInteger(bitmapTagId))throw Error(`Elite variant ${material.name} bitmap route missing`);
   return {...slot,bitmapTagId};
  });
  return {...material,sourceTagId,nativeShader:{...shader,sourceMapHash:mapHash,textureSlots}};
 });
 return {...source,sourceMapHash:mapHash,sourceFile:route.sourceFile,materials,
  sharedGeometrySourceMapHash:source.sourceMapHash};
}
