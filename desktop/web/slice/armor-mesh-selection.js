// Source customization selections name render-model regions and permutations.
// Keep the mapping data driven: the selector bytes are indices into mulg, not
// mesh IDs or a stable cosmetic ordering across MCC builds.
export function selectArmorMeshes(resolved, source, profile, gear=null) {
 if(!source||!profile||source.schema!=='halo3-armor-meshes/v1'||source.sourceMapHash!==profile.sourceMapHash)
  return {status:'armor-mesh-source-unavailable',meshIds:[],key:null,missing:[]};
 const model=source.characterModel??0;
 if(resolved?.appearance?.model!==model)
  return {status:resolved?.appearance?(model===0?'non-spartan-rig-unsupported':'armor-rig-model-mismatch'):'appearance-unavailable',meshIds:[],key:null,missing:[]};
 if(!resolved.regions?.length||resolved.regions.some(r=>!r.selection))
  return {status:'armor-selector-unresolved',meshIds:[],key:null,missing:[]};
 const selected=new Map(),selectedGear=new Map(),missing=[];
 for(const region of resolved.regions)for(const variant of region.selection.variants??[]){
  const renderRegion=source.regions.find(r=>r.name===variant.region);
  const permutation=renderRegion?.permutations.find(p=>p.name===variant.permutation);
  if(permutation){selected.set(variant.region,permutation);continue;}
  const gearRegion=gear?.sourceMapHash===source.sourceMapHash?gear.regions.find(r=>r.name===variant.region):null;
  const gearPermutation=gearRegion?.permutations.find(p=>p.name===variant.permutation);
  if(gearPermutation)selectedGear.set(variant.region,gearPermutation);
  else missing.push(`${variant.region}/${variant.permutation}`);
 }
 // A body render region with no customization choice uses its authored base.
 // This also preserves shared chest/helmet pieces when a selection is empty.
 for(const region of source.regions){
  if(selected.has(region.name))continue;
  const fallback=region.permutations.find(p=>p.name==='base')??region.permutations.find(p=>p.name==='empty');
  if(fallback)selected.set(region.name,fallback);
 }
 const meshIds=[...new Set([...selected.values()].flatMap(p=>p.meshIds))];
 const gearMeshIds=[...new Set([...selectedGear.values()].flatMap(p=>p.meshIds))];
 let gearMarker=null;
 if(gearMeshIds.length){
  const chestRegion=source.regions.findIndex(r=>r.name==='chest');
  const chestPermutation=source.regions[chestRegion]?.permutations.indexOf(selected.get('chest'))??-1;
  gearMarker=source.markers?.find(m=>m.name==='backpack')?.instances.find(m=>m.regionIndex===chestRegion&&m.permutationIndex===chestPermutation)??null;
  if(!gearMarker)missing.push('backpack-marker');
 }
 const key=(model===0?'':`model${model}|`)+resolved.regions.map(r=>`${r.name}:${r.selector}`).join('|');
 return {status:missing.length?'armor-geometry-partial':'armor-geometry-selected',meshIds,gearMeshIds,gearMarker,key,missing,selected};
}

export function baseArmorMeshes(base, source) {
 const selected=new Map();
 const meshIds=base.meshes.map(mesh=>{
  const region=source.regions.find(r=>r.name===mesh.region);
  const permutation=region?.permutations.find(p=>p.name===mesh.permutation);
  if(permutation)selected.set(mesh.region,permutation);
  if(permutation?.meshIds.length!==1)throw Error(`Base armor mesh ${mesh.region}/${mesh.permutation} is missing`);
  return permutation.meshIds[0];
 });
 return {status:'base-armor-fallback',meshIds,gearMeshIds:[],gearMarker:null,key:'base',missing:[],selected};
}

export function baseEliteArmorMeshes(base, source) {
 if(base?.schema!=='halo3-elite-base/v1'||source?.characterModel!==1||base.tag!==source.tag||base.sourceMapHash!==source.sourceMapHash)
  throw Error('Elite base/source identity mismatch');
 const meshIds=base.source?.selectedPermutations?.flatMap(row=>{
  const permutation=source.regions.find(region=>region.name===row.region)?.permutations.find(p=>p.name===row.permutation);
  if(!permutation||permutation.meshIds.length!==row.meshIds.length||permutation.meshIds.some((id,i)=>id!==row.meshIds[i]))
   throw Error(`Elite base permutation ${row.region}/${row.permutation} differs from source`);
  return permutation.meshIds;
 })??[];
 if(meshIds.length!==base.meshes.length||meshIds.some(id=>!source.meshes[id]))throw Error('Elite base meshes differ from source');
 return {status:'base-armor-fallback',meshIds,gearMeshIds:[],gearMarker:null,key:'elite-base',missing:[]};
}

export function prepareEliteArmorBase(base, source) {
 if(base?.schema!=='halo3-elite-base/v1'||source?.characterModel!==1||base.tag!==source.tag||base.sourceMapHash!==source.sourceMapHash||
    base.bones.length!==source.boneNames?.length||base.bones.some((bone,i)=>bone.name!==source.boneNames[i])||
    base.materials.length!==source.materials?.length)
  throw Error('Elite armor source identity mismatch');
 const materials=base.materials.map((material,i)=>{
  const candidate=source.materials[i];
  if(material.name!==candidate.name||material.sourceTagId!==candidate.sourceTagId)throw Error(`Elite armor material ${i} differs from source`);
  return candidate.preload?{...material,...candidate}:material;
 });
 return {...base,materials};
}

export function buildArmorModelData(base,source,selection) {
 if(!selection?.meshIds?.length)throw Error('No selected armor meshes');
 if(base.tag!==source.tag||base.bones.length!==source.boneNames.length||base.bones.some((b,i)=>b.name!==source.boneNames[i]))
  throw Error('Armor mesh skeleton or tag mismatch');
 const sourceMaterials=new Map(base.materials.map(m=>[m.name,m]));
 const meshes=selection.meshIds.map(id=>source.meshes[id]);
 if(meshes.some(m=>!m))throw Error('Selected armor mesh is missing');
 const materials=source.materials.map(m=>({...sourceMaterials.get(m.name),name:m.name,sourceTagId:m.sourceTagId}));
 return {...base,sourceMapHash:source.sourceMapHash,armorGeometry:true,materials,meshes,
  nativeModelBasis:{sourceMapHash:source.sourceMapHash,sourceSha256:null,meshes:meshes.map(m=>({tangents:m.tangents,binormals:m.binormals}))}};
}

export function buildArmorGearData(gear,selection) {
 if(!gear||gear.schema!=='halo3-armor-meshes/v1'||gear.bones.length!==1||!selection?.gearMeshIds?.length)
  throw Error('Unsupported armor gear model');
 const meshes=selection.gearMeshIds.map(id=>gear.meshes[id]);
 if(meshes.some(m=>!m))throw Error('Selected armor gear mesh is missing');
 return {tag:gear.tag,bones:gear.bones,markers:gear.markers,materials:gear.materials,meshes,armorGeometry:true,
  nativeModelBasis:{sourceMapHash:gear.sourceMapHash,sourceSha256:null,meshes:meshes.map(m=>({tangents:m.tangents,binormals:m.binormals}))}};
}
