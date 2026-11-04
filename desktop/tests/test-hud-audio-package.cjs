'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {openArchive}=require('../tools/asset-archive.cjs');
const {hudAudioAssetNames}=require('../tools/hud-audio-assets.cjs');
const {verifyHudAudioRuntime,integrations}=require('../tools/verify-hud-audio-runtime.cjs');
const base=path.resolve(__dirname,'../generated'),manifest=JSON.parse(fs.readFileSync(path.join(base,'assets-manifest.json'))),archive=openArchive(path.join(base,'assets.zip'));
try{
 const names=hudAudioAssetNames(),result=verifyHudAudioRuntime(archive,manifest);
 assert.equal(result.sourceAssets,names.length);
 for(const name of ['recorded-zoom-audio.mjs','slice/interaction-hud.js','slice/native-hud-text.js','vehicle-weapon-audio.js','weapon-audio.js'])assert(names.includes(name),'Helper omitted from update catalog: '+name);
 const corrupt=name=>({read(stored){const file=manifest.files.find(f=>f.name===name);return stored===(file.archivePath??name)?Buffer.concat([archive.read(stored),Buffer.from('\n/* stale */')]):archive.read(stored);}});
 for(const name of ['ui-look.js','slice/hud.js','recorded-zoom-audio.mjs','slice/assets/hud-layout.json','audio/index.json'])assert.throws(()=>verifyHudAudioRuntime(corrupt(name),manifest),/Packaged HUD\/audio source is stale/,'Stale asset accepted: '+name);
 assert.throws(()=>verifyHudAudioRuntime(archive,{...manifest,files:manifest.files.filter(f=>f.name!=='slice/native-hud-text.js')}),/Missing.*HUD\/audio/);
 // A current HUD module with an old frame producer must also fail packaging.
 for(const [name,start]of integrations){
  const file=manifest.files.find(f=>f.name===name),changed={read(stored){const bytes=archive.read(stored);return stored===(file.archivePath??name)?Buffer.from(bytes.toString('utf8').replace(start,start+'/* stale integration */')):bytes;}};
  assert.throws(()=>verifyHudAudioRuntime(changed,manifest),/Packaged HUD integration is stale/);
 }
 console.log(`HUD/audio packaging: ${names.length} assets and ${integrations.length} integration sections verified; stale/missing regression cases rejected.`);
}finally{archive.close();}
