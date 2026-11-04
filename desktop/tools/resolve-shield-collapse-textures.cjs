'use strict';

// Existing collapse profiles use map-local names for identical bitmap pixels.
// Some of those names were recorded in the manifest but never added to the
// archive. Point them at a physically present archive entry with the same
// verified SHA-256; no image pixels or shader settings change.
const fs=require('node:fs');
const path=require('node:path');
const {openArchive}=require('./asset-archive.cjs');

const assets=path.resolve(__dirname,'../web/slice/assets');
const index=JSON.parse(fs.readFileSync(path.join(assets,'shield-collapse-index.json'),'utf8'));
const manifest=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../generated/assets-manifest.json'),'utf8'));
const archive=openArchive(path.resolve(__dirname,'../generated/assets.zip'));
const byHash=new Map();
for(const item of manifest.files){
 if(!item.name.startsWith('slice/assets/')||!item.name.endsWith('.png')||!archive.entries.has(item.name))continue;
 const name=item.name.slice('slice/assets/'.length);
 if(!byHash.has(item.sha256))byHash.set(item.sha256,name);
}
let changed=0;
try{
 for(const {file} of Object.values(index.maps)){
  const target=path.join(assets,file),profile=JSON.parse(fs.readFileSync(target,'utf8'));
  const canonical=new Map();
  for(const [name,hash] of Object.entries(profile.textures||{})){
   const resolved=archive.entries.has('slice/assets/'+name)?name:byHash.get(hash);
   if(!resolved)throw Error(`${file}: no archived bitmap with SHA-256 ${hash} for ${name}`);
   canonical.set(name,resolved);
  }
  const remapped={};
  for(const [name,hash] of Object.entries(profile.textures||{})){
   const resolved=canonical.get(name);
   if(remapped[resolved]&&remapped[resolved]!==hash)throw Error(`${file}: bitmap alias collision`);
   remapped[resolved]=hash;
  }
  profile.textures=remapped;
  for(const definition of [profile.definition,...Object.values(profile.definitions||{})]){
   for(const layer of definition?.layers||[]){
    if(layer.texture){if(!canonical.has(layer.texture))throw Error(`${file}: missing layer texture ${layer.texture}`);layer.texture=canonical.get(layer.texture);}
    for(const texture of layer.shaderTextures||[]){
     if(!canonical.has(texture.file))throw Error(`${file}: missing shader texture ${texture.file}`);
     texture.file=canonical.get(texture.file);
    }
   }
  }
  const previous=fs.readFileSync(target,'utf8');
  const next=JSON.stringify(profile)+'\n';
  if(previous!==next){fs.writeFileSync(target,next);changed++;}
 }
}finally{archive.close();}
console.log(`Resolved archived bitmap paths in ${changed} shield collapse profiles.`);
