// Every installed multiplayer map carries byte-identical mp_masterchief body and
// gear geometry, markers, regions and material names (audit:
// desktop/tools/build-all-map-spartan-armor.cjs, re-exported from each .map).
// Only tag identities are map local, so the shared export is reattached to the
// active map's model and material tag ids before selection. Any identity
// mismatch throws; maps without an audited route keep their existing status.
export function resolveSpartanArmorMapSource(mapHash,route,source,part){
 const entry=route?.[part];
 if(!route||route.sourceMapHash!==mapHash||route.sharedGeometrySourceMapHash!==source?.sourceMapHash||
    source.schema!=='halo3-armor-meshes/v1'||(source.characterModel??0)!==0||!entry||entry.tag!==source.tag||
    !Number.isInteger(entry.tagIndex)||!Array.isArray(entry.materialTagIds)||entry.materialTagIds.length!==source.materials?.length||
    entry.materialTagIds.some(id=>!Number.isInteger(id))||entry.materialNames?.length!==source.materials.length||
    entry.materialNames.some((name,i)=>name!==source.materials[i].name))
  throw Error('Spartan armor map source identity mismatch: '+part);
 return {...source,sourceMapHash:mapHash,sourceFile:route.sourceFile,tagIndex:entry.tagIndex,
  materials:source.materials.map((material,i)=>({...material,sourceTagId:entry.materialTagIds[i]})),
  sharedGeometrySourceMapHash:source.sourceMapHash};
}
