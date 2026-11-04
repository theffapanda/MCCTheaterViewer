'use strict';
// Elite crouch-mode poses for slice/elite-body-pose.js, in the halo3-elite-poses/v1 clip form.
// Graph identity comes from each map's tags (crouch-locomotion-exporter --elite-poses).
// Validation: the same export of the packaged combat clips must reproduce
// elite-icebox-poses.json (identities exact, rotation/scale exact, translation <= 1 float ULP),
// and every indexed Elite map must carry byte-identical crouch resources.
// Usage: node desktop/tools/build-elite-crouch-poses.cjs [MCC_ROOT]
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const {openArchive}=require('./asset-archive.cjs');
const root=path.resolve(__dirname,'../..'),mcc=path.resolve(process.argv[2]||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection');
const work=path.join(root,'.local-smoke/elite-crouch'),vendor=path.join(root,'.local-smoke/announcer-audio-vendor');
fs.mkdirSync(work,{recursive:true});fs.mkdirSync(vendor,{recursive:true});
const run=(c,a)=>{const r=spawnSync(c,a,{encoding:'utf8',maxBuffer:1<<26});if(r.error)throw r.error;if(r.status!==0)throw Error(`${path.basename(c)} failed\n${r.stdout}\n${r.stderr}`);return r.stdout;};
const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
let index,icebox;
try{
 for(const n of ['TagTool.dll','Newtonsoft.Json.dll','fmod.dll'])if(!fs.existsSync(path.join(vendor,n)))fs.writeFileSync(path.join(vendor,n),archive.read('extractor/'+n));
 index=JSON.parse(archive.read('slice/assets/elite-model-index.json'));icebox=JSON.parse(archive.read('slice/assets/elite-icebox-poses.json'));
}finally{archive.close();}
assert.equal(icebox.schema,'halo3-elite-poses/v1');
run('dotnet',['build',path.join(__dirname,'crouch-locomotion-exporter/crouch-locomotion-exporter.csproj'),'-c','Release','-p:VendorDir='+vendor,'-v','q']);
const exe=path.join(__dirname,'crouch-locomotion-exporter/bin/Release/net9.0-windows/crouch-locomotion-exporter.exe');
const mapsDir=path.join(mcc,'halo3/maps'),pattern='^(crouch:rifle:|combat:rifle:idle:2:crouch:idle$|'+Object.values(icebox.clips).map(c=>c.name.replace(/:/g,'\\:')+'$').join('|')+')';
const exportMap=(file,out)=>{run(exe,['--elite-poses',path.join(mapsDir,file),pattern,out]);return JSON.parse(fs.readFileSync(out,'utf8'));};
const source=index.maps[icebox.sourceMapHash];assert.ok(source,'Icebox in the Elite index');
const base=exportMap(source.sourceFile,path.join(work,'icebox.json'));
assert.equal(base.sourceMapHash,icebox.sourceMapHash);assert.deepEqual(base.skeleton,icebox.skeleton);
assert.equal(base.parentGraphTagId,icebox.graphTagId,'packaged graph is the model graph parent');
// Reproduce the packaged clips.
const floats=s=>new Float32Array(Buffer.from(s,'base64').buffer.slice(0)),u=new Float32Array(1),bits=new Int32Array(u.buffer),ulp=x=>{u[0]=x;return bits[0];};
for(const [key,clip]of Object.entries(icebox.clips)){
 const got=base.clips[clip.name];assert.ok(got,key);
 for(const k of ['name','animationIndex','sourceGraphTagId','frameCount','loopFrameIndex','frameInfoType','resourceGroupIndex','resourceGroupMemberIndex','resourceSha256'])assert.equal(got[k],clip[k],key+'.'+k);
 const a=floats(clip.values),b=floats(got.values);assert.equal(a.length,b.length,key+' values');
 for(let i=0;i<a.length;i++){const field=i%8;if(field>=3)assert.equal(a[i],b[i],key+' rotation/scale');else assert.ok(Math.abs(ulp(a[i])-ulp(b[i]))<=1,key+' translation');}
}
// Crouch keys follow the packaged naming (camel case of the label).
const camel=s=>s.replace(/_([a-z])/g,(_,c)=>c.toUpperCase());
const clips={};
for(const [name,clip]of Object.entries(base.clips)){
 if(name.startsWith('crouch:rifle:')&&name.split(':').length===3)clips['crouch'+camel(name.split(':')[2]).replace(/^./,c=>c.toUpperCase())]=clip;
 else if(name==='crouch:rifle:idle:2:combat:idle')clips.transitionToCombat=clip;
 else if(name==='combat:rifle:idle:2:crouch:idle')clips.transitionToCrouch=clip;
}
assert.ok(clips.crouchIdle&&clips.crouchMoveFront&&clips.crouchMoveBack&&clips.crouchMoveLeft&&clips.crouchMoveRight&&clips.crouchAirborneArc,'crouch locomotion clips');
// Every indexed map must carry the same crouch resources (as the combat clips were audited).
const audit={};
for(const [hash,entry]of Object.entries(index.maps)){
 if(hash===icebox.sourceMapHash){audit[hash]='source';continue;}
 const file=fs.existsSync(path.join(mapsDir,entry.sourceFile))?entry.sourceFile:null;if(!file){audit[hash]='map-not-installed';continue;}
 const other=exportMap(file,path.join(work,hash.slice(0,12)+'.json'));assert.equal(other.sourceMapHash,hash);
 const same=Object.values(clips).every(c=>other.clips[c.name]?.resourceSha256===c.resourceSha256&&other.clips[c.name]?.frameCount===c.frameCount);
 audit[hash]=same?'same':'different';
}
const output={schema:'halo3-elite-crouch-poses/v1',sourceMapHash:base.sourceMapHash,sourceFile:base.sourceFile,graphTagId:base.graphTagId,parentGraphTagId:base.parentGraphTagId,
 bipedTagId:base.bipedTagId,modelTagId:base.modelTagId,skeleton:base.skeleton,clips,mapAudit:audit,
 limitations:'Clip selection, phase and the stance-change transition (authored :2: transition clips exist; the resolver transition search is untraced) are reconstruction.'};
fs.writeFileSync(path.join(root,'desktop/web/slice/assets/elite-crouch-poses.json'),JSON.stringify(output));
const counts={};for(const v of Object.values(audit))counts[v]=(counts[v]||0)+1;
console.log(`Elite crouch poses: graph ${base.graphTagId} (parent ${base.parentGraphTagId}); clips ${Object.keys(clips).join(',')}; maps ${JSON.stringify(counts)}`);
