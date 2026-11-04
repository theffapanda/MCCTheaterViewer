'use strict';
// Copy the packaged extractor's TagTool build into deps/. The exporter must
// decode tags with the same library identity as the shipped extractor.
const fs=require('node:fs'),path=require('node:path');
const {openArchive}=require('../tools/asset-archive.cjs');
const archive=openArchive(path.resolve(__dirname,'../generated/assets.zip'));
const deps=path.join(__dirname,'deps');fs.mkdirSync(deps,{recursive:true});
try{for(const name of ['TagTool.dll','TagTool.dll.config','Newtonsoft.Json.dll','xcompress64.dll','fmod.dll'])fs.writeFileSync(path.join(deps,name),archive.read('extractor/'+name));}
finally{archive.close();}
console.log('Prepared exporter dependencies from extractor/.');
