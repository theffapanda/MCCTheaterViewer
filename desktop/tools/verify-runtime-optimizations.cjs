'use strict';
// Production builds must contain the reviewed CPU optimizations, not just a
// self-consistent old ZIP. Experimental archives remain independently buildable.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const names=['native-world-pass.js','native-object-lighting.js','prototype-character-resources.js','native-particle-functions.js','native-particle-material.js','first-person-foreground-pass.js','equipment-scene.js','grenade-effects.js','native-decals.js','armor.js','native-locomotion.js','native-channel-time.js','animations.js','native-dual-wield.js'].map(name=>'slice/'+name);
function verifyRuntimeOptimizations(archive,manifest,webRoot=path.resolve(__dirname,'../web')){
 const files=new Map(manifest.files.map(file=>[file.name,file]));
 const read=name=>{const file=files.get(name);assert(file,'Missing runtime optimization asset: '+name);return archive.read(file.archivePath??name);};
 for(const name of names)assert(read(name).equals(fs.readFileSync(path.join(webRoot,name))),'Packaged runtime source is stale: '+name+'; run update-web-assets.cjs for the reviewed sources before building.');
 // preview.js also contains unrelated work in progress. Verify the five
 // integration sites without requiring those other edits to be packaged.
 const preview=read('slice/preview.js').toString('utf8');
 for(const [palette,count]of [['materials',1],['rig.materials',3],['gear.materials',1]]){
  assert.equal(preview.split('prototypeGeometry.createSkinnedMesh(g,'+palette+')').length-1,count,'Missing compact-palette integration for '+palette);
  assert(!preview.includes('new T.SkinnedMesh(g,'+palette+')'),'Unoptimized mesh construction for '+palette);
 }
 return {ok:true,exactSourceAssets:names.length,previewIntegrationSites:5};
}
module.exports={verifyRuntimeOptimizations,names};
if(require.main===module){
 const {openArchive}=require('./asset-archive.cjs'),root=path.resolve(process.argv[2]||path.join(__dirname,'../generated')),archive=openArchive(path.join(root,'assets.zip'));
 try{console.log(JSON.stringify(verifyRuntimeOptimizations(archive,JSON.parse(fs.readFileSync(path.join(root,'assets-manifest.json'),'utf8')))));}finally{archive.close();}
}
