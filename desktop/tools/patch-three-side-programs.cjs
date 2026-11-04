'use strict';
// Keep both transparent passes. Reuse each side's material program state and
// let the existing setProgram checks validate it against the current draw.
const fields=['currentProgram','uniforms','uniformsList','needsLights','lightsStateVersion','environment','fog','envMap','envMapRotation','outputColorSpace','batching','batchingColor','instancing','instancingColor','instancingMorph','skinning','morphTargets','morphNormals','morphColors','morphTargetsCount','numClippingPlanes','numIntersection','vertexAlphas','vertexTangents','toneMapping'];
// V3: authored transparent standard materials, and (unless HaloPrototype.sideProgramsAll === false)
// every other transparent material that takes the DoubleSide back/front passes (effect particles,
// overlays, camo). Like any single-sided material, their program inputs change only through
// needsUpdate; the forced per-pass re-derivation is a side effect of renderObject's side switch.
// A hook replaced without needsUpdate falls back to the full path (identities are cached).
const helpers=`// MCC_SIDE_PROGRAM_CACHE_V3
const sideProgramFields = ${JSON.stringify(fields)};
function sideProgramMaterial(material) {
 const prototype = globalThis.window?.HaloPrototype;
 if (prototype?.sidePrograms === false || !material.transparent) return false;
 if (material.userData?.nativeMaterial && material.isMeshStandardMaterial === true) return true;
 return prototype?.sideProgramsAll !== false;
}
function restoreSideProgram(material, properties) {
 if (!properties.sideSelectionVersionChanges || material.version === properties.__version || !sideProgramMaterial(material)) return false;
 const cached=properties.sidePrograms?.[material.side];
 if (!cached || cached.sourceVersion !== material.version-properties.sideSelectionVersionChanges || cached.onBeforeCompile !== material.onBeforeCompile || cached.customProgramCacheKey !== material.customProgramCacheKey) return false;
 for (const field of sideProgramFields) properties[field]=cached[field];
 properties.__version=material.version;
 return true;
}
function rememberSideProgram(material, properties) {
 if (!properties.sideSelectionVersionChanges || (material.side !== FrontSide && material.side !== BackSide) || !sideProgramMaterial(material)) return;
 const sides=properties.sidePrograms??=([]),cached=sides[material.side]??=({});
 cached.sourceVersion=material.version-properties.sideSelectionVersionChanges;
 cached.onBeforeCompile=material.onBeforeCompile;cached.customProgramCacheKey=material.customProgramCacheKey;
 for (const field of sideProgramFields) cached[field]=properties[field];
}
// END MCC_SIDE_PROGRAM_CACHE_V3
`;
function patchThreeSidePrograms(input){
 if(input.includes('MCC_SIDE_PROGRAM_CACHE_V3'))return input;
 const newline=input.includes('\r\n')?'\r\n':'\n';let source=input.replace(/\r\n/g,'\n');
 // V1/V2 archives: replace the helper block; the setProgram call sites are unchanged.
 for(const version of ['V1','V2']){
  const start=source.indexOf('// MCC_SIDE_PROGRAM_CACHE_'+version),endMarker='// END MCC_SIDE_PROGRAM_CACHE_'+version,end=source.indexOf(endMarker,start);
  if(start<0)continue;if(end<0)throw Error('Three side-program patch '+version+' block is unterminated');
  return (source.slice(0,start)+helpers+source.slice(end+endMarker.length+1)).replace(/\n/g,newline);
 }
 const replace=(from,to)=>{if(source.split(from).length!==2)throw Error('Three side-program patch anchor changed');source=source.replace(from,to);};
 replace('\t\tfunction setProgram( camera, scene, geometry, material, object ) {',helpers+'\n\t\tfunction setProgram( camera, scene, geometry, material, object ) {');
 replace('\t\t\tconst materialProperties = properties.get( material );\n\t\t\tconst lights = currentRenderState.state.lights;', '\t\t\tconst materialProperties = properties.get( material );\n\t\t\trestoreSideProgram( material, materialProperties );\n\t\t\tconst lights = currentRenderState.state.lights;');
 replace('\t\t\treturn program;\n\n\t\t}\n\n\t\t// If uniforms are marked as clean', '\t\t\trememberSideProgram( material, materialProperties );\n\t\t\treturn program;\n\n\t\t}\n\n\t\t// If uniforms are marked as clean');
 return source.replace(/\n/g,newline);
}
module.exports={patchThreeSidePrograms};
