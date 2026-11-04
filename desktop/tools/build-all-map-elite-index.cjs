'use strict';

// The local audit exports the mp_elite render model from each installed map and
// compares every bone, mesh, region, permutation and marker to the pinned
// Icebox source. Store only map-local identities here; the common geometry and
// decoded 55-node pose bytes are packaged once.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const audit=JSON.parse(fs.readFileSync(path.join(root,'desktop/tools/fixtures/elite-all-maps/coverage.json')));
const clipAudit=JSON.parse(fs.readFileSync(path.join(root,'desktop/tools/fixtures/elite-all-maps/clip-coverage.json')));
const assetDir=path.join(root,'desktop/web/slice/assets');
const existing=require(path.join(assetDir,'elite-model-index.json'));
const canonicalHash='92d261eba365fab4ecb8e226b86fecb60d76858d6c23a539bc597990fb9ed1a7';
const cyberdyneHash='ec5a29b9427388e45ec6dbe6bd9239eb13c635342ebaacd991fd2320b06c80c6';
const canonical=require(path.join(assetDir,'elite-icebox-base.json'));
const canonicalPose=require(path.join(assetDir,'elite-icebox-poses.json'));
assert.equal(audit.schema,'halo3-mp-elite-map-audit/v1');
assert.equal(clipAudit.schema,'halo3-mp-elite-clip-audit/v1');
assert.equal(canonical.sourceMapHash,canonicalHash);
assert.equal(canonicalPose.sourceMapHash,canonicalHash);
assert.equal(audit.rows.length,27);
const maps={};
for(const row of audit.rows){
 assert.equal(row.geometryShared,true,`Unverified Elite model: ${row.scenario}`);
 assert.deepEqual(row.mismatches,[]);
 assert.match(row.sourceMapHash,/^[a-f0-9]{64}$/);
 assert(Number.isInteger(row.modelTagId)&&Number.isInteger(row.graphTagId)&&Number.isInteger(row.childGraphTagId));
 assert.equal(row.materialTagIds.length,canonical.materials.length);
 assert(row.materialTagIds.every(Number.isInteger));
 const clipRow=clipAudit.rows.find(clip=>clip.sourceMapHash===row.sourceMapHash);
 assert.equal(clipRow?.status,'same',`Unverified source Elite clips: ${row.scenario}`);
 assert.deepEqual(Object.keys(clipRow.clipRoutes).sort(),Object.keys(canonicalPose.clips).sort());
 for(const [key,route] of Object.entries(clipRow.clipRoutes)){
  assert(Number.isInteger(route.animationIndex)&&Number.isInteger(route.sourceGraphTagId)&&
   Number.isInteger(route.resourceGroupIndex)&&Number.isInteger(route.resourceGroupMemberIndex));
  assert.equal(route.sourceGraphTagId,key.startsWith('turn')?row.childGraphTagId:row.graphTagId);
 }
 const direct=row.sourceMapHash===canonicalHash||row.sourceMapHash===cyberdyneHash;
 const previous=existing.maps[row.sourceMapHash];
 if(direct)assert(previous?.body&&previous?.poses,`Missing prior source route: ${row.scenario}`);
 maps[row.sourceMapHash]={sourceMapHash:row.sourceMapHash,body:direct?previous.body:'elite-icebox-base.json',
  poses:'elite-icebox-poses.json',
  ...(direct?{}:{sharedAssetSourceMapHash:canonicalHash}),
  ...(row.sourceMapHash===canonicalHash?{}:{sharedPoseSourceMapHash:canonicalHash}),
  sourceFile:`${row.scenario}.map`,modelTagId:row.modelTagId,graphTagId:row.graphTagId,childGraphTagId:row.childGraphTagId,
  materialTagIds:row.materialTagIds,clipRoutes:clipRow.clipRoutes};
}
fs.writeFileSync(path.join(assetDir,'elite-model-index.json'),JSON.stringify({schema:'halo3-elite-model-index/v2',maps}));
console.log(`Indexed ${Object.keys(maps).length} source-verified multiplayer Elite maps.`);
