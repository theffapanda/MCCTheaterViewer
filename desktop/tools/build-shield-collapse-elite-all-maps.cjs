'use strict';

// Add Elite collapse bindings only after comparing the extracted effect graph,
// emitters, camera modes and decoded texture hashes on every multiplayer map.
const fs=require('node:fs');
const path=require('node:path');
const {openArchive}=require('./asset-archive.cjs');

const auditRoot=path.resolve(process.argv[2]||'');
if(process.argv.length!==3||!fs.existsSync(auditRoot))
  throw Error('Usage: node build-shield-collapse-elite-all-maps.cjs ELITE_EFFECT_AUDIT_DIRECTORY');
const assets=path.resolve(__dirname,'../web/slice/assets');
const shellIndex=JSON.parse(fs.readFileSync(path.join(assets,'shield-index.json'),'utf8'));
const archive=openArchive(path.resolve(__dirname,'../generated/assets.zip'));
const read=name=>JSON.parse(archive.read('slice/assets/'+name));
const collapseIndex=read('shield-collapse-index.json');
const existingIndexPath=path.join(assets,'shield-collapse-index.json');
const existingIndex=fs.existsSync(existingIndexPath)?JSON.parse(fs.readFileSync(existingIndexPath,'utf8')):null;
const iceboxHash='92d261eba365fab4ecb8e226b86fecb60d76858d6c23a539bc597990fb9ed1a7';
const source=JSON.parse(fs.readFileSync(path.join(assets,'shield-collapse-92d261eba365.json'),'utf8'));
const eliteTag='objects\\characters\\elite\\mp_elite\\mp_elite';
const exemplar=JSON.parse(fs.readFileSync(path.join(auditRoot,'s3d_turf.json'),'utf8'));
const normalized=value=>{
 if(Array.isArray(value))return value.map(normalized);
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value)
  .filter(([key])=>!['map','modelTag','effectTag','particleTag','tagIndex'].includes(key))
  .sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,normalized(item)]));
 return value;
};
const baseline=JSON.stringify(normalized(exemplar));
const sourceElite=source.definitions[eliteTag];
if(!sourceElite||sourceElite.tagIndex!==exemplar.effectTag||source.evidence?.elite?.particleTagIndex!==3425)
  throw Error('Icebox Elite source profile does not match native audit');
const [blue]=exemplar.events[0].systems.filter(system=>system?.particle==='fx\\particles\\energy\\electric_arcs_blue');
if(!blue||blue.Style!==0||blue.Camera!==2||blue.animationRate!==3)
  throw Error('Icebox screen-facing electric arcs source changed');
const bitmap=blue.shaders[0].textures;
const atlasHash='306ef481875723f7f458635cdaf58c1e8ba56e587a91c2a2e622a471fc5b6990';
const blueHash='fa5db77417fd02a51f08867e74c591ca7a16b8f9ee3a6112bb53fcfdb16add84';
if(bitmap[0].pngSha256!==atlasHash||bitmap[1].pngSha256!==blueHash||bitmap[2].pngSha256!==atlasHash)
  throw Error('Icebox Elite source bitmaps changed');
const blueFile=sourceElite.layers[0].shaderTextures.find(texture=>texture.name==='palette').file;
if(source.textures[blueFile]!==blueHash)throw Error('Icebox blue palette is unverified');

let written=0;
try {
 for(const [hash,entry]of Object.entries(collapseIndex.maps)){
  const shell=shellIndex.maps[hash];
  if(!shell)throw Error(`Collapse map ${hash} has no map-specific shield material`);
  const stem=shell.file.replace(/^shield-assets-/,'').replace(/\.json$/,'');
  const audit=JSON.parse(fs.readFileSync(path.join(auditRoot,stem+'.json'),'utf8'));
  if(JSON.stringify(normalized(audit))!==baseline)
   throw Error(`Elite collapse source differs on ${stem}`);
  const profile=hash===iceboxHash?source:read(entry.file);
  if(profile.sourceMapHash!==hash||profile.model?.tag!==source.model.tag||
     profile.definition?.tag!==source.definition.tag)
   throw Error(`Spartan collapse basis differs on ${stem}`);
  const baseFile=profile.definition.layers[0].shaderTextures.find(texture=>texture.name==='base_map')?.file;
  if(profile.textures[baseFile]!==atlasHash)throw Error(`Electric arc atlas differs on ${stem}`);
  const elite=structuredClone(sourceElite);
  elite.tag=`map-effect-tag-${audit.effectTag}`;
  elite.tagIndex=audit.effectTag;
  for(const layer of elite.layers){
   layer.sourceEffectTag=audit.effectTag;
   layer.source=`map-particle-tag-${blue.particleTag===3425?audit.events[0].systems.find(s=>s?.particle===blue.particle).particleTag:blue.particleTag}`;
   layer.texture=baseFile;
   for(const texture of layer.shaderTextures)
    if(texture.name==='base_map'||texture.name==='alpha_map')texture.file=baseFile;
  }
  profile.definitions={...(profile.definitions||{}),[eliteTag]:elite};
  profile.textures[blueFile]=blueHash;
  profile.limitations=source.limitations;
  profile.evidence={...(profile.evidence||{}),elite:{modelTagIndex:audit.modelTag,
   shieldDepletedEffectTagIndex:audit.effectTag,
   particleTagIndex:audit.events[0].systems.find(s=>s?.particle===blue.particle).particleTag,
   paletteBitmapTagIndex:audit.events[0].systems.find(s=>s?.particle===blue.particle).shaders[0].textures[1].tagIndex,
   animationRate:3,emitterSharedWithSpartanTagIndex:profile.definition.tagIndex,
   crossMapEffectGraph:'identical-after-local-tag-ids'}};
  fs.writeFileSync(path.join(assets,entry.file),JSON.stringify(profile)+'\n');
  written++;
 }
 if(existingIndex?.schema===collapseIndex.schema){
  for(const [hash,entry]of Object.entries(existingIndex.maps||{}))
   if(!collapseIndex.maps[hash]&&shellIndex.maps[hash]&&fs.existsSync(path.join(assets,entry.file)))
    collapseIndex.maps[hash]=entry;
  if(existingIndex.unavailable)collapseIndex.unavailable=existingIndex.unavailable;
 }
 fs.writeFileSync(existingIndexPath,JSON.stringify(collapseIndex,null,2)+'\n');
} finally {archive.close();}
if(written!==27)throw Error(`Expected 27 multiplayer profiles, wrote ${written}`);
console.log(`Wrote ${written} map-local Spartan and Elite collapse profiles from matching effect audits.`);
