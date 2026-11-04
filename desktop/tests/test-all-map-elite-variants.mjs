import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveEliteMapSource} from '../web/slice/elite-map-source.js';
import {resolveEliteVariantMapSource} from '../web/slice/elite-variant-map-source.js';
import {selectArmorMeshes,prepareEliteArmorBase,buildArmorModelData} from '../web/slice/armor-mesh-selection.js';
import {installEliteAlbedo} from '../web/slice/armor.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const assetDir=path.join(root,'desktop/web/slice/assets');
const read=name=>JSON.parse(fs.readFileSync(path.join(assetDir,name)));
const armorIndex=read('armor-mesh-index.json');
const modelIndex=read('elite-model-index.json');
const profileIndex=read('armor-customization-index.json');
const shared=read('elite-mp-observed-variants.json');
const audit=JSON.parse(fs.readFileSync(path.join(root,'desktop/tools/fixtures/elite-all-maps/variant-material-coverage.json')));
const selectors=[[8,7,7,9,1,1,1,0],[8,8,8,5,1,1,1,0],[7,7,7,7,1,1,1,0]];
assert.equal(Object.keys(armorIndex.eliteMaps).length,27);
assert.equal(Object.keys(armorIndex.eliteRoutes).length,27);
assert.equal(audit.rows.filter(row=>row.status==='same').length,27);
assert.equal(shared.meshes.filter(Boolean).length,20);
assert.deepEqual(shared.supportedSelectors,selectors);
const fakeThree={NoColorSpace:'raw',Vector3:class{constructor(...values){this.values=values;}},
 Vector4:class{constructor(...values){this.values=values;}}};
assert.equal(installEliteAlbedo({userData:{},onBeforeCompile(){}},
 {name:'unverified',sourceTagId:1},fakeThree,()=>{throw Error('Unverified material loaded a texture');}),false);
let selections=0,albedoBindings=0;
for(const [mapHash,route] of Object.entries(armorIndex.eliteRoutes)){
 assert.equal(armorIndex.eliteMaps[mapHash],'elite-mp-observed-variants.json');
 assert.equal(audit.rows.find(row=>row.sourceMapHash===mapHash)?.status,'same');
 const modelRoute=modelIndex.maps[mapHash];
 assert(modelRoute,`No Elite base on ${mapHash}`);
 const {body}=resolveEliteMapSource(mapHash,modelRoute,read(modelRoute.body),read(modelRoute.poses));
 const variant=resolveEliteVariantMapSource(mapHash,route,shared,body);
 const prepared=prepareEliteArmorBase(body,variant);
 const profile=read(profileIndex.maps[mapHash]);
 const materialManifest=JSON.parse(fs.readFileSync(path.join(root,'desktop/tools/fixtures/elite-all-maps/variant-materials5',
  route.sourceFile.slice(0,-4),'materials.json')));
 for(const index of [12,13,14,18,21]){
  const material=variant.materials[index];
  const recorded=materialManifest.materials.find(row=>row.meshMaterialIndex===index);
  assert.equal(material.sourceTagId,recorded.tagId);
  assert.equal(material.nativeShader.sourceMapHash,mapHash);
  for(const slot of material.nativeShader.textureSlots)
   assert.equal(slot.bitmapTagId,recorded.textures.find(texture=>texture.name===slot.name)?.bitmapTagId);
 }
 for(const set of selectors){
  const resolved={appearance:{model:1},regions:profile.characters[1].regions.map((region,i)=>({
   name:region.name,selector:set[i],selection:region.permutations[set[i]]}))};
  const selection=selectArmorMeshes(resolved,variant,profile);
  assert.equal(selection.status,'armor-geometry-selected',`${route.sourceFile}: ${selection.missing}`);
  assert.deepEqual(selection.missing,[]);
  assert(selection.meshIds.every(id=>variant.meshes[id]));
  if(set===selectors[2])assert([18,19].every(id=>selection.meshIds.includes(id)),
   `${route.sourceFile}: Raptor chest/head mesh missing`);
  const model=buildArmorModelData(prepared,variant,selection);
  assert.equal(model.meshes.length,selection.meshIds.length);
  selections++;
 }
 for(const index of [13,18,21]){
  const source=variant.materials[index];
  assert.equal(source.sourceTagId,route.materialTagIds[index]);
  assert.equal(source.nativeShader.sourceMapHash,mapHash);
  // Inputs come from the loaded map's prepared scene (elite-source-albedo.js).
  const material={userData:{},needsUpdate:false,onBeforeCompile(){}};
  assert.equal(installEliteAlbedo(material,source,fakeThree),true,`${route.sourceFile}: ${source.name}`);
  assert.equal(material.userData.nativeEliteAlbedo.shader,source.nativeShader.path);
  assert.equal(material.userData.nativeEliteAlbedo.uniforms.eliteActive.value,false);
  albedoBindings++;
 }
 assert.throws(()=>resolveEliteVariantMapSource('wrong-hash',route,shared,body),/identity mismatch/);
}
console.log(`All-map Elite variants: 27 map routes, ${selections} film selector selections, ${albedoBindings} authored albedo bindings.`);
