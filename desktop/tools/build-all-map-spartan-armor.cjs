'use strict';
// Agent C: audit mp_masterchief body + gear geometry on every installed map and
// publish map-local tag routes onto the shared Armory export (same method as
// build-all-map-elite-variants.cjs / .local-smoke/elite-all-maps/verify-all.cjs).
// A map is routed only when bones, bone names, regions, meshes, markers and the
// material payload (all but the map-local tag id) equal the Armory export, and
// every material tag id resolves to an rm* tag whose name ends with the material.
// Usage: node desktop/tools/build-all-map-spartan-armor.cjs [--write]
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),assets=path.join(root,'desktop/web/slice/assets');
const mapsDir='C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection/halo3/maps';
const dll=path.join(__dirname,'armor-mesh-exporter/bin/Release/net9.0-windows/armor-mesh-exporter.dll');
const survey=require(path.join(root,'desktop/tools/fixtures/tag-survey/tags.json'));
const work=path.join(root,'.local-smoke/C-spartan-all-maps');fs.mkdirSync(work,{recursive:true});
const indexFile=path.join(assets,'armor-mesh-index.json'),index=JSON.parse(fs.readFileSync(indexFile,'utf8'));
assert.equal(index.schema,'halo3-armor-mesh-index/v1');
const canonicalHash=Object.keys(index.maps).find(h=>index.maps[h]==='armor-armory-meshes.json');
assert.equal(index.gearMaps[canonicalHash],'armor-armory-gear.json');
const parts={body:['objects\\characters\\masterchief\\mp_masterchief\\mp_masterchief','armor-armory-meshes.json'],gear:['objects\\characters\\masterchief\\mp_masterchief\\gear\\gear','armor-armory-gear.json']};
const geometryKeys=['bones','boneNames','regions','meshes','markers'];
const strip=materials=>JSON.stringify(materials.map(({sourceTagId,...rest})=>rest));
const canon={};
for(const [part,[tag,file]] of Object.entries(parts)){
 const c=JSON.parse(fs.readFileSync(path.join(assets,file),'utf8'));assert.equal(c.sourceMapHash,canonicalHash);assert.equal(c.tag,tag);
 const geometry=geometryKeys.map(k=>JSON.stringify(c[k]));
 canon[part]={geometry,materials:strip(c.materials),names:c.materials.map(m=>m.name),sha256:crypto.createHash('sha256').update(geometry.join('\n')).digest('hex')};
}
const rows=[],routes={};
for(const map of survey){
 const scenario=map.Map.slice(0,-4),row={scenario,parts:{}};
 for(const [part,[tag]] of Object.entries(parts)){
  const model=map.Tags?.find(t=>t.Group==='mode'&&t.Name===tag);if(!model){row.parts[part]={status:'absent'};continue;}
  const temp=path.join(work,`${scenario}-${part}.json`);
  const run=spawnSync('dotnet',[dll,path.join(mapsDir,map.Map),tag,temp],{encoding:'utf8'});
  if(run.status!==0){row.parts[part]={status:'export-failed',error:(run.stderr||run.stdout).slice(-300)};continue;}
  const s=JSON.parse(fs.readFileSync(temp,'utf8'));fs.unlinkSync(temp);
  const mismatches=geometryKeys.filter((k,i)=>JSON.stringify(s[k])!==canon[part].geometry[i]);
  if(strip(s.materials)!==canon[part].materials)mismatches.push('materialPayload');
  const materialTagIds=s.materials.map(m=>{const t=map.Tags.find(t=>t.Id===m.sourceTagId);return t&&t.Name.endsWith(m.name)&&t.Group.startsWith('rm')?t.Id:null;});
  if(materialTagIds.some(id=>id===null))mismatches.push('materialTagIdentity');
  if(s.tagIndex!==model.Id||s.tag!==tag)mismatches.push('modelTagIdentity');
  row.sourceMapHash=s.sourceMapHash;row.sourceFile=map.Map;
  row.parts[part]={status:mismatches.length?'differs':'same',tag,tagIndex:s.tagIndex,materialTagIds,materialNames:s.materials.map(m=>m.name),geometrySha256:canon[part].sha256,mismatches};
 }
 if(Object.values(row.parts).every(p=>p.status==='absent'))continue;
 rows.push(row);console.log(scenario,Object.entries(row.parts).map(([k,p])=>k+':'+p.status+(p.mismatches?.length?'('+p.mismatches+')':'')).join(' '));
 if(row.sourceMapHash!==canonicalHash&&Object.values(row.parts).every(p=>p.status==='same')){
  const {body,gear}=row.parts,clean=p=>({tag:p.tag,tagIndex:p.tagIndex,materialTagIds:p.materialTagIds,materialNames:p.materialNames,geometrySha256:p.geometrySha256});
  routes[row.sourceMapHash]={sourceMapHash:row.sourceMapHash,sourceFile:row.sourceFile,sharedGeometrySourceMapHash:canonicalHash,body:clean(body),gear:clean(gear)};
 }
}
fs.writeFileSync(path.join(work,'spartan-coverage.json'),JSON.stringify({schema:'halo3-mp-spartan-map-audit/v1',canonicalHash,rows},null,1));
console.log(`Audited ${rows.length} maps; ${Object.keys(routes).length} routed onto ${canonicalHash.slice(0,8)}.`);
if(process.argv.includes('--write')){
 fs.writeFileSync(indexFile,JSON.stringify({...index,spartanRoutes:routes}));
 console.log('Wrote spartanRoutes into',indexFile);
}
