'use strict';

// Publish the map-local mulg/matg tables verified against the installed maps.
// Their customization content is shared, while source hashes and tag IDs vary.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const input=path.join(root,'desktop/tools/fixtures/elite-all-maps');
const output=path.join(root,'desktop/web/slice/assets');
const audit=require(path.join(input,'customization-coverage.json'));
const index=require(path.join(output,'armor-customization-index.json'));
const baseline=require(path.join(output,'armor-icebox.json'));
assert.equal(audit.schema,'halo3-mp-customization-audit/v1');
assert.equal(audit.rows.length,27);
assert.equal(index.schema,'halo3-armor-customization-index/v1');
const maps={...index.maps};
for(const row of audit.rows){
 assert.equal(row.status,'same',`Unverified customization table: ${row.scenario}`);
 assert.deepEqual(row.differences,[]);
 const source=require(path.join(input,`${row.scenario}-customization.json`));
 assert.equal(source.sourceMapHash,row.sourceMapHash);
 assert.deepEqual(source.sourceTags,row.sourceTags);
 for(const key of ['teamColors','playerColors','characters'])assert.deepEqual(source[key],baseline[key]);
 if(maps[row.sourceMapHash])continue;
 const name=`armor-mp-${row.scenario}.json`;
 fs.writeFileSync(path.join(output,name),JSON.stringify(source));
 maps[row.sourceMapHash]=name;
}
assert.equal(Object.keys(maps).length,27);
fs.writeFileSync(path.join(output,'armor-customization-index.json'),JSON.stringify({schema:index.schema,maps}));
console.log('Indexed 27 map-local multiplayer customization profiles.');
