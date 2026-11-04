'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {roots,hudAudioAssetNames}=require('./hud-audio-assets.cjs');
// These files also contain unrelated renderer work. Compare the reviewed HUD
// data/presentation sections without forcing that work into a focused release.
const integrations=[
 ['animated-beta.js','   const frame={pipeline:','   frame.weaponLightingInputs='],
 ['animated-beta.js','   frame.firstPersonFovHorizontal=','   frame.actorCarried='],
 ['slice/preview.js',' const interactionVisible=',' // observer_camera_list_screen:']
];
function integrationSection(source,start,end){
 source=source.replaceAll('\r\n','\n');
 const first=source.indexOf(start),last=source.indexOf(end,first+start.length);
 assert(first>=0&&last>first,'Missing HUD integration boundary: '+start);
 return source.slice(first,last);
}
function verifyHudAudioRuntime(archive,manifest,webRoot=path.resolve(__dirname,'../web')){
 const files=new Map(manifest.files.map(f=>[f.name,f]));
 const read=name=>{const f=files.get(name);assert(f,'Missing packaged HUD/audio asset: '+name);return archive.read(f.archivePath??name);};
 // Some generated data has no loose copy. It must still be present in the
 // package; source-backed files additionally require exact byte identity.
 for(const name of roots)assert(files.has(name),'Missing HUD/audio entry point: '+name);
 const names=hudAudioAssetNames(webRoot);
 for(const name of names)assert(read(name).equals(fs.readFileSync(path.join(webRoot,name))),'Packaged HUD/audio source is stale: '+name+'; run update-web-assets.cjs --hud-audio');
 for(const [name,start,end]of integrations)assert.equal(integrationSection(read(name).toString('utf8'),start,end),integrationSection(fs.readFileSync(path.join(webRoot,name),'utf8'),start,end),'Packaged HUD integration is stale: '+name);
 return {ok:true,sourceAssets:names.length,integrationSections:integrations.length};
}
module.exports={verifyHudAudioRuntime,integrations,integrationSection};
if(require.main===module){
 const {openArchive}=require('./asset-archive.cjs'),root=path.resolve(process.argv[2]||path.join(__dirname,'../generated')),archive=openArchive(path.join(root,'assets.zip'));
 try{console.log(JSON.stringify(verifyHudAudioRuntime(archive,JSON.parse(fs.readFileSync(path.join(root,'assets-manifest.json'),'utf8')))));}finally{archive.close();}
}
