'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const names=['slice/native-crosshair-state.js','slice/targeting.js','replay-audio.js'];
function targetingIntegration(source){
 const start=source.indexOf(' const candidates=actors.filter('),end=source.indexOf(' window.slicePreview.crosshairState=target;',start);
 assert(start>=0&&end>start,'Missing reticle integration boundaries');
 return source.slice(start,end);
}
function verifyReticleRespawnRuntime(archive,manifest,webRoot=path.resolve(__dirname,'../web')){
 const files=new Map(manifest.files.map(f=>[f.name,f]));
 const read=name=>{const f=files.get(name);assert(f,'Missing reticle/respawn asset: '+name);return archive.read(f.archivePath??name);};
 for(const name of names)assert(read(name).equals(fs.readFileSync(path.join(webRoot,name))),'Packaged reticle/respawn source is stale: '+name);
 // preview.js can contain unrelated work in progress. Pin this integration,
 // so a build cannot silently ship the old recorder-only reticle path again.
 const preview=read('slice/preview.js').toString('utf8'),source=fs.readFileSync(path.join(webRoot,'slice/preview.js'),'utf8');
 assert.equal(targetingIntegration(preview),targetingIntegration(source),'Packaged reticle integration is stale');
 assert.match(preview,/import\s*\{[^}]*needsCrosshairReconstruction[^}]*\}\s*from\s*['"]\.\/native-crosshair-state\.js['"]/);
 return {ok:true,exactSourceAssets:names.length,reticleIntegration:true};
}
module.exports={verifyReticleRespawnRuntime,names,targetingIntegration};
if(require.main===module){
 const {openArchive}=require('./asset-archive.cjs'),root=path.resolve(process.argv[2]||path.join(__dirname,'../generated')),archive=openArchive(path.join(root,'assets.zip'));
 try{console.log(JSON.stringify(verifyReticleRespawnRuntime(archive,JSON.parse(fs.readFileSync(path.join(root,'assets-manifest.json'),'utf8')))));}finally{archive.close();}
}
