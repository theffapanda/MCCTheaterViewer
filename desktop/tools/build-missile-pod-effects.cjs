'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
if(process.argv[2]==='--prepare'){
 const {openArchive}=require('./asset-archive.cjs'),archive=openArchive(path.resolve(__dirname,'../generated/assets.zip'));
 const stage=path.resolve(__dirname,'../../.local-smoke/missile-pod'),vendor=path.join(stage,'effect-vendor');fs.mkdirSync(vendor,{recursive:true});
 try{
  for(const [name]of archive.entries)if(name.startsWith('extractor/')&&/\.(dll|json)$/.test(name)&&!name.slice(10).includes('/'))fs.writeFileSync(path.join(vendor,name.slice(10)),archive.read(name));
  const index=JSON.parse(archive.read('slice/assets/native-shot-effects-index.json')),requests=[];
  for(const [hash,entry]of Object.entries(index.maps)){
   const data=JSON.parse(archive.read('slice/assets/'+entry.file)),weapon=Object.entries(data.weapons).find(([p])=>p.endsWith('missile_pod\\missile_pod'));if(!weapon)continue;
   const barrel=weapon[1].barrels[0];requests.push({hash,map:entry.name.replace('REMOVED_',''),weaponTag:weapon[1].weaponTagIndex,projectileTag:barrel.projectileTagIndex,projectile:barrel.projectile,effects:{air:barrel.detonation.air,ground:barrel.detonation.ground,fire:barrel.firingRoutes[0].primary.effect}});
  }
  fs.writeFileSync(path.join(stage,'effect-requests.json'),JSON.stringify(requests,null,2));console.log('Prepared '+requests.length+' map requests and the packaged extractor dependencies.');
 }finally{archive.close();}
 process.exit(0);
}
const root=path.resolve(__dirname,'../..'),input=path.resolve(process.argv[2]||path.join(root,'desktop/tools/fixtures/missile-pod/effects')),output=path.join(root,'desktop/web/slice/assets');
const index={schema:'halo3-missile-pod-effects-index/v1',maps:{}};
for(const folder of fs.readdirSync(input)){
 const source=JSON.parse(fs.readFileSync(path.join(input,folder,'effects.json'))),request=source.request;
 assert.equal(folder,source.sourceMapHash.slice(0,12));assert.equal(request.hash,source.sourceMapHash);
 assert(!source.warnings.some(w=>w.includes('Could not load')));
 const name='missile-pod-fx-'+folder,dir=path.join(output,name);fs.mkdirSync(dir,{recursive:true});
 const definitions=Object.entries(source.definitions).map(([kind,effect])=>{
  assert(effect.nativeParticles.length>0,request.map+': empty '+kind);
  for(const layer of effect.nativeParticles){
   for(const file of new Set([layer.texture,...layer.shaderTextures.filter(Boolean).map(t=>t.file)])){
    assert(/^effect-\d+-\d+\.png$/.test(file));fs.copyFileSync(path.join(input,folder,file),path.join(dir,file));
   }
  }
  return {tagIndex:effect.effectTag,kind,parts:[],effects:{nativeParticles:effect.nativeParticles},sourcePath:effect.effectPath};
 });
 const profile={schema:'halo3-missile-pod-effects/v1',sourceMapHash:source.sourceMapHash,weaponTag:request.weaponTag,projectileTag:request.projectileTag,projectile:request.projectile,
  assets:{schema:'mcc-equipment-assets/v1',definitions,placements:[]},warnings:source.warnings};
 fs.writeFileSync(path.join(dir,'effects.json'),JSON.stringify(profile));index.maps[source.sourceMapHash]={file:name+'/effects.json',map:request.map};
}
assert.equal(Object.keys(index.maps).length,28);
fs.writeFileSync(path.join(output,'missile-pod-effects-index.json'),JSON.stringify(index,null,2)+'\n');
console.log('Published missile pod firing and detonation particles on 28 maps.');
