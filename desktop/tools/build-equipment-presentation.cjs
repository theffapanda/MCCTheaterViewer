'use strict';
// Usage: node desktop/tools/build-equipment-presentation.cjs [MCC_HALO3_MAPS_DIR]
// Exports cached eqip object functions plus emitting/idle node animation for every
// installed scenario map, then writes slice/assets/equipment-presentation-*.json
// and its index. Native basis: halo3.dll equipment type 0x1808B20B0 (init
// 0x1803833A4, update 0x18038366E, function handler 0x180383D38).
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process'),assert=require('node:assert/strict');
const {openArchive}=require('./asset-archive.cjs');
const root=path.resolve(__dirname,'../..'),stage=path.join(root,'.local-smoke/equipment-presentation'),vendor=path.join(stage,'vendor'),out=path.join(stage,'out');
const maps=path.resolve(process.argv[2]||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection/halo3/maps');
const project=path.join(__dirname,'equipment-presentation-exporter'),exe=path.join(project,'bin/Release/net9.0-windows/EquipmentPresentationExporter.exe');
const assets=path.join(root,'desktop/web/slice/assets');

fs.mkdirSync(vendor,{recursive:true});fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out,{recursive:true});
const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
try{for(const [name]of archive.entries)if(name.startsWith('extractor/')&&/\.(dll|config)$/.test(name)&&!name.slice(10).includes('/'))fs.writeFileSync(path.join(vendor,name.slice(10)),archive.read(name));}finally{archive.close();}
execFileSync('dotnet',['build','-c','Release','-p:VendorDir='+vendor],{cwd:project,stdio:'inherit'});

// shared/campaign are resource caches, not scenarios.
const files=fs.readdirSync(maps).filter(n=>n.endsWith('.map')&&!['shared.map','campaign.map'].includes(n)).map(n=>path.join(maps,n));
execFileSync(exe,[out,...files],{stdio:'inherit'});

for(const old of fs.readdirSync(assets))if(/^equipment-presentation-.*\.json$/.test(old))fs.rmSync(path.join(assets,old));
const index={schema:'halo3-equipment-presentation-index/v1',maps:{}};
for(const file of fs.readdirSync(out)){
 const data=JSON.parse(fs.readFileSync(path.join(out,file)));
 assert.equal(data.schema,'halo3-equipment-presentation/v1');assert.equal(file,data.sourceMapHash.slice(0,12)+'.json');
 // Keep only definitions the equipment scene can consume.
 const definitions=Object.fromEntries(Object.entries(data.definitions).filter(([,d])=>d.functions.length||d.animation));
 if(!Object.keys(definitions).length)continue;
 const name='equipment-presentation-'+file;
 fs.writeFileSync(path.join(assets,name),JSON.stringify({...data,definitions}));
 index.maps[data.sourceMapHash]={map:data.map,file:name,warnings:data.warnings.length};
}
fs.writeFileSync(path.join(assets,'equipment-presentation-index.json'),JSON.stringify(index,null,1));
console.log(`Wrote ${Object.keys(index.maps).length} equipment presentation maps.`);
