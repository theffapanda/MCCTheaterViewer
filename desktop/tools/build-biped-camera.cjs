'use strict';
// Builds the first-person eye inputs (docs/halo3-first-person-camera-trace-2026-10-23.md).
// - Per installed map: every player representation's third-person biped and its camera
//   fields (standing/crouching camera height, crouch transition time, look-down fields),
//   read with TagTool from the MCC cache (exporter below).
// - The crouch control bit and the transition-function table come from halo3.dll; the dll
//   hash is pinned so a game update cannot silently reuse these offsets.
// Usage: node desktop/tools/build-biped-camera.cjs [MCC_ROOT]
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {openArchive}=require('./asset-archive.cjs');

const root=path.resolve(__dirname,'../..'),assets=path.join(root,'desktop/web/slice/assets');
const mcc=path.resolve(process.argv[2]||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection');
const work=path.join(root,'.local-smoke/biped-camera'),vendor=path.join(root,'.local-smoke/announcer-audio-vendor');
fs.mkdirSync(work,{recursive:true});fs.mkdirSync(vendor,{recursive:true});
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const run=(command,args,options={})=>{const r=spawnSync(command,args,{encoding:'utf8',maxBuffer:1<<26,...options});if(r.error)throw r.error;if(r.status!==0)throw Error(`${path.basename(command)} failed\n${r.stdout}\n${r.stderr}`);return r.stdout;};

const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
try{for(const name of ['TagTool.dll','Newtonsoft.Json.dll','fmod.dll'])if(!fs.existsSync(path.join(vendor,name)))fs.writeFileSync(path.join(vendor,name),archive.read('extractor/'+name));}finally{archive.close();}

const DLL_SHA256='b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63';
assert.equal(sha(fs.readFileSync(path.join(mcc,'halo3/halo3.dll'))),DLL_SHA256,'Installed halo3.dll differs from the traced build');

const project=path.join(__dirname,'biped-camera-exporter/biped-camera-exporter.csproj');
run('dotnet',['build',project,'-c','Release','-p:VendorDir='+vendor,'-v','q']);
const exe=path.join(__dirname,'biped-camera-exporter/bin/Release/net9.0-windows/biped-camera-exporter.exe');
const mapFiles=fs.readdirSync(path.join(mcc,'halo3/maps')).filter(n=>n.endsWith('.map')).map(n=>path.join(mcc,'halo3/maps',n));
const exported=path.join(work,'bipeds.json');
run(exe,[exported,...mapFiles]);

const FIELDS=['StandingCameraHeight','CrouchingCameraHeight','CrouchTransitionTime','CameraInterpolationStart','CameraInterpolationEnd','CameraForwardMovementScale','CameraSideMovementScale','CameraVerticalMovementScale','CameraExclusionDistance','CameraFieldOfView'];
const maps={};
for(const [hash,m] of Object.entries(JSON.parse(fs.readFileSync(exported,'utf8')).maps)){
 const representations={};
 for(const r of m.representations){
  if(r.thirdPersonUnit===null)continue;
  const biped=m.bipeds[r.thirdPersonUnit];assert.ok(biped,`${m.scenario}: representation ${r.name} biped ${r.thirdPersonUnit} missing`);
  representations[r.name]={tagIndex:r.thirdPersonUnit,name:biped.name,fields:FIELDS.map(f=>{const v=biped.fields[f];assert.ok(Number.isFinite(v),`${biped.name} ${f}`);return v;})};
 }
 maps[hash]={scenario:m.scenario,representations};
}
const output={schema:'halo3-biped-camera/v1',
 source:{dllSha256:DLL_SHA256,fields:'TagTool Biped fields of Globals.PlayerRepresentation[].ThirdPersonUnit; angles in radians'},
 fields:FIELDS,maps};
fs.writeFileSync(path.join(assets,'biped-camera.json'),JSON.stringify(output));
// Dead sphere shapes of each player representation's biped (TagTool Biped.DeadSphereShapes).
{const raw=JSON.parse(fs.readFileSync(exported,'utf8')).maps,dead={};
 for(const [hash,m]of Object.entries(raw)){const reps={};for(const r of m.representations){if(r.thirdPersonUnit===null)continue;const b=m.bipeds[r.thirdPersonUnit];reps[r.name]={tagIndex:r.thirdPersonUnit,name:b.name,spheres:b.deadSpheres.map(s=>JSON.parse(s))};}dead[hash]={scenario:m.scenario,representations:reps};}
 fs.writeFileSync(path.join(assets,'biped-dead-spheres.json'),JSON.stringify({schema:'halo3-biped-dead-spheres/v1',source:{dllSha256:DLL_SHA256,fields:'TagTool Biped.DeadSphereShapes of Globals.PlayerRepresentation[].ThirdPersonUnit'},maps:dead}));
 const shapes=new Set(Object.values(dead).flatMap(m=>Object.entries(m.representations).map(([n,r])=>n+' '+r.spheres.length+' '+JSON.stringify(r.spheres.map(s=>[s.Radius??s.radius,s.Translation??s.translation])).slice(0,200))));
 console.log('Dead spheres:\n'+[...shapes].sort().join('\n'));}
const distinct=new Set(Object.values(maps).flatMap(m=>Object.entries(m.representations).map(([n,r])=>n+' '+r.fields.slice(0,3).join('/'))));
console.log(`Biped camera: ${Object.keys(maps).length} maps\n`+[...distinct].sort().join('\n'));
