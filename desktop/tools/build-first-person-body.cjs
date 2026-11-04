'use strict';
// First-person body assets (docs/first-person-body-trace-2026-10-28.md).
// - Per installed map, TagTool (first-person-body-exporter): every globals player
//   representation with its first person body render model (+0x24, halo3.dll 1802C4ADE) and
//   both inputs of the native body gate (1802C113A..1169): body/unit render model node count
//   (+0x30), node list checksum (+0x2C) and the body's "don't draw over camera cosine angle"
//   (+0x60). MP species 0/1 use representation 2/3 (0E5ECC).
// - Body geometry, Reclaimer (armor-mesh-exporter): exported once from the canonical map
//   (Armory, as the third-person armor) and routed onto other maps only when bones, regions,
//   meshes, markers and material names are identical and each material tag id is that map's
//   rm* tag ending in the same name (same audit as build-all-map-spartan-armor.cjs).
// Usage: node desktop/tools/build-first-person-body.cjs [--write]
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {openArchive}=require('./asset-archive.cjs');

const root=path.resolve(__dirname,'../..'),assets=path.join(root,'desktop/web/slice/assets');
const mcc='C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection';
const mapsDir=path.join(mcc,'halo3/maps');
const work=path.join(root,'.local-smoke/first-person-body');fs.mkdirSync(work,{recursive:true});
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const run=(command,args)=>{const r=spawnSync(command,args,{encoding:'utf8',maxBuffer:1<<26});if(r.error)throw r.error;if(r.status!==0)throw Error(`${path.basename(command)} ${args[0]} failed\n${r.stdout}\n${r.stderr}`);return r.stdout;};

const DLL_SHA256='b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63';
assert.equal(sha(fs.readFileSync(path.join(mcc,'halo3/halo3.dll'))),DLL_SHA256,'Installed halo3.dll differs from the traced build');
// MP representation per film species (0E5ECC: player+0x7C species 0 -> 2, 1 -> 3).
const SPECIES={spartan:{species:0,representation:2},elite:{species:1,representation:3}};
const CANONICAL_MAP='armory.map';

// TagTool and Reclaimer come from the packaged extractor, as the other exporters.
const tagToolVendor=path.join(root,'.local-smoke/announcer-audio-vendor'),reclaimerVendor=path.join(root,'.local-smoke/armor-mesh-vendor');
fs.mkdirSync(tagToolVendor,{recursive:true});fs.mkdirSync(reclaimerVendor,{recursive:true});
{const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
 try{
  for(const name of ['TagTool.dll','Newtonsoft.Json.dll','fmod.dll'])if(!fs.existsSync(path.join(tagToolVendor,name)))fs.writeFileSync(path.join(tagToolVendor,name),archive.read('extractor/'+name));
  for(const name of ['Reclaimer.Blam.dll','Reclaimer.Core.dll','System.Drawing.Common.dll','Microsoft.Win32.SystemEvents.dll','System.Private.Windows.Core.dll','System.Private.Windows.GdiPlus.dll'])
   if(!fs.existsSync(path.join(reclaimerVendor,name)))fs.writeFileSync(path.join(reclaimerVendor,name),archive.read('extractor/'+name));
 }finally{archive.close();}}
run('dotnet',['build',path.join(__dirname,'first-person-body-exporter/first-person-body-exporter.csproj'),'-c','Release','-p:VendorDir='+tagToolVendor,'-v','q']);
run('dotnet',['build',path.join(__dirname,'armor-mesh-exporter/armor-mesh-exporter.csproj'),'-c','Release','-p:VendorDir='+reclaimerVendor,'-v','q']);
const gateExe=path.join(__dirname,'first-person-body-exporter/bin/Release/net9.0-windows/first-person-body-exporter.exe');
const meshDll=path.join(__dirname,'armor-mesh-exporter/bin/Release/net9.0-windows/armor-mesh-exporter.dll');

const mapFiles=fs.readdirSync(mapsDir).filter(n=>n.endsWith('.map')).map(n=>path.join(mapsDir,n));
const gatesFile=path.join(work,'representations.json');
run(gateExe,[gatesFile,...mapFiles]);
const gates=JSON.parse(fs.readFileSync(gatesFile,'utf8')).maps;
const survey=JSON.parse(fs.readFileSync(path.join(root,'desktop/tools/fixtures/tag-survey/tags.json'),'utf8'));
const surveyFor=file=>survey.find(m=>m.Map===file);

const geometryKeys=['bones','boneNames','regions','meshes','markers'];
const exportBody=(file,tag)=>{
 const out=path.join(work,`${path.basename(file,'.map')}-${tag.split('\\').at(-3)}.json`);
 run('dotnet',[meshDll,file,tag,out]);
 const data=JSON.parse(fs.readFileSync(out,'utf8'));fs.unlinkSync(out);return data;
};
const canonicalFile=path.join(mapsDir,CANONICAL_MAP),canonicalHash=sha(fs.readFileSync(canonicalFile));
const canonical={};
for(const [species,{representation}] of Object.entries(SPECIES)){
 const body=gates[canonicalHash].representations[representation].firstPersonBody;
 assert.ok(body,`${CANONICAL_MAP}: representation ${representation} has no first person body`);
 const data=exportBody(canonicalFile,body.name);
 assert.equal(data.tagIndex,body.tagIndex);
 const geometry=geometryKeys.map(k=>JSON.stringify(data[k]));
 canonical[species]={data,geometry,materialNames:JSON.stringify(data.materials.map(m=>m.name)),
  file:`first-person-body-${species}.json`,geometrySha256:sha(geometry.join('\n'))};
}

const maps={},rows=[];
for(const file of mapFiles){
 const hash=sha(fs.readFileSync(file)),entry=gates[hash];
 // The 0E5ECC species -> representation mapping above is the multiplayer branch; campaign
 // scenarios take the game-mode-1 branch and are not theater film maps.
 if(!entry||entry.scenario.startsWith('levels\\solo\\'))continue;
 const species={};
 for(const [name,{species:code,representation}] of Object.entries(SPECIES)){
  const r=entry.representations[representation];
  const body=r?.firstPersonBody,unit=r?.thirdPersonUnit?.render;
  if(!body||!unit){species[name]={status:'no-first-person-body',representation};continue;}
  const gate={bodyNodes:body.nodeCount,bodyChecksum:body.nodeListChecksum,unitNodes:unit.nodeCount,unitChecksum:unit.nodeListChecksum,dontDrawOverCameraCosine:body.dontDrawOverCameraCosineAngle};
  const c=canonical[name];
  const data=hash===canonicalHash?c.data:exportBody(file,body.name);
  const mismatches=geometryKeys.filter((k,i)=>JSON.stringify(data[k])!==c.geometry[i]);
  if(JSON.stringify(data.materials.map(m=>m.name))!==c.materialNames)mismatches.push('materialNames');
  if(data.tag!==body.name||data.tagIndex!==body.tagIndex)mismatches.push('bodyTagIdentity');
  const tags=surveyFor(path.basename(file))?.Tags??[];
  const materialTagIds=data.materials.map(m=>{const t=tags.find(t=>t.Id===m.sourceTagId);return t&&t.Name.endsWith(m.name)&&t.Group.startsWith('rm')?t.Id:null;});
  if(materialTagIds.some(id=>id===null))mismatches.push('materialTagIdentity');
  species[name]={status:mismatches.length?'geometry-differs':'canonical-geometry',representation,speciesCode:code,
   representationName:r.name,tag:body.name,tagIndex:body.tagIndex,unit:r.thirdPersonUnit.unit,unitRenderModel:unit.name,gate,
   ...(mismatches.length?{mismatches}:{file:c.file,geometrySha256:c.geometrySha256,materialTagIds})};
 }
 maps[hash]={scenario:entry.scenario,file:path.basename(file),species};
 rows.push(`${path.basename(file)} `+Object.entries(species).map(([n,s])=>`${n}:${s.status}${s.mismatches?'('+s.mismatches+')':''}`).join(' '));
}
console.log(rows.join('\n'));
const index={schema:'halo3-first-person-body-index/v1',
 source:{dllSha256:DLL_SHA256,canonicalMapHash:canonicalHash,
  representation:'globals player representation[species MP 0->2, 1->3 (0E5ECC)] +0x24 first person body',
  gate:'render model +0x30 node count and +0x2C node list checksum equal the unit render model; +0x60 cosine 0 disables the camera test (1802C113A..1169)'},
 canonical:Object.fromEntries(Object.entries(canonical).map(([n,c])=>[n,{file:c.file,tag:c.data.tag,sourceMapHash:canonicalHash,geometrySha256:c.geometrySha256}])),
 maps};
fs.writeFileSync(path.join(work,'first-person-body-index.json'),JSON.stringify(index,null,1));
console.log(`${Object.keys(maps).length} maps; canonical ${canonicalHash.slice(0,8)}`);
if(process.argv.includes('--write')){
 for(const c of Object.values(canonical))fs.writeFileSync(path.join(assets,c.file),JSON.stringify(c.data));
 fs.writeFileSync(path.join(assets,'first-person-body-index.json'),JSON.stringify(index));
 console.log('Wrote',Object.values(canonical).map(c=>c.file).join(', '),'and first-person-body-index.json');
}
