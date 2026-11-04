'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {openArchive}=require('./asset-archive.cjs');
const root=path.resolve(__dirname,'../..'),stage=path.join(root,'.local-smoke/interaction-export'),out=path.join(root,'desktop/web/slice/assets');
if(process.argv.includes('--prepare')){
 const a=openArchive(path.join(root,'desktop/generated/assets.zip')),manifest=JSON.parse(fs.readFileSync(path.join(root,'desktop/generated/assets-manifest.json'))),files=new Map(manifest.files.map(f=>[f.name,f]));
 const read=n=>JSON.parse(a.read(files.get(n)?.archivePath||n));
 try{
  const vendor=path.join(stage,'vendor');fs.mkdirSync(vendor,{recursive:true});
  for(const f of manifest.files.filter(f=>/^extractor\/[^/]+\.(dll|json)$/.test(f.name)))fs.writeFileSync(path.join(vendor,path.basename(f.name)),a.read(f.archivePath||f.name));
  const index=read('slice/assets/native-shot-effects-index.json'),grenades=read('slice/assets/grenades.json'),requests=[];
  for(const [hash,map] of Object.entries(index.maps)){
   const data=read('slice/assets/'+map.file),effects={},projectiles={};
   for(const [p,d]of Object.entries(data.projectiles)){
    if(grenades.maps[hash]?.[d.projectileTagIndex]||p.includes('\\missile_pod\\'))continue;
    const routes={};
    for(const [kind,ref]of Object.entries(d.detonation||{}))if(ref?.group==='effe'){
     effects[String(ref.id)]=ref;routes[kind]=ref.id;
    }
    if(Object.keys(routes).length)projectiles[d.projectileTagIndex]={path:p,routes};
   }
   if(Object.keys(effects).length)requests.push({hash,map:map.name.replace(/^REMOVED_/,''),effects,projectiles});
  }
  fs.writeFileSync(path.join(stage,'detonation-requests.json'),JSON.stringify(requests,null,2));
  console.log('Prepared '+requests.length+' map exports and bundled exporter dependencies.');
 }finally{a.close();}
}else{
 const input=path.join(stage,'detonations'),index={schema:'halo3-projectile-detonations-index/v1',maps:{}};
 for(const folder of fs.readdirSync(input)){
  const src=JSON.parse(fs.readFileSync(path.join(input,folder,'effects.json'))),name='projectile-detonations-'+folder,dir=path.join(out,name);
  assert.equal(src.sourceMapHash,src.request.hash);fs.mkdirSync(dir,{recursive:true});
  const definitions=Object.entries(src.definitions).map(([key,e])=>{
   assert.equal(+key,e.effectTag);
   for(const layer of e.nativeParticles)for(const file of new Set([layer.texture,...(layer.shaderTextures||[]).filter(Boolean).map(t=>t.file)].filter(Boolean))){
    assert(/^effect-\d+-\d+\.png$/.test(file));fs.copyFileSync(path.join(input,folder,file),path.join(dir,file));
   }
   return {tagIndex:e.effectTag,parts:[],effects:{nativeParticles:e.nativeParticles},sourcePath:e.effectPath};
  });
  const data={schema:'halo3-projectile-detonations/v1',sourceMapHash:src.sourceMapHash,projectiles:src.request.projectiles,
   assets:{schema:'mcc-equipment-assets/v1',definitions,placements:[]},warnings:src.warnings};
  fs.writeFileSync(path.join(dir,'effects.json'),JSON.stringify(data));index.maps[src.sourceMapHash]={file:name+'/effects.json',map:src.request.map};
 }
 assert.equal(Object.keys(index.maps).length,JSON.parse(fs.readFileSync(path.join(stage,'detonation-requests.json'))).length);
 fs.writeFileSync(path.join(out,'projectile-detonations-index.json'),JSON.stringify(index,null,2)+'\n');
 console.log('Published '+Object.keys(index.maps).length+' map projectile detonation profiles.');
}
