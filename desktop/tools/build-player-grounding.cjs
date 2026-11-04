'use strict';
// Read-only installed-map export. Does not modify map files or invoke TagTest.
// Usage: node desktop/tools/build-player-grounding.cjs <MCC root>
const fs=require('fs'),path=require('path'),crypto=require('crypto'),{spawnSync}=require('child_process');
const root=path.resolve(__dirname,'../..'),mcc=path.resolve(process.argv[2]||'G:/SteamLibrary/steamapps/common/Halo The Master Chief Collection');
const hash=crypto.createHash('sha256').update(fs.readFileSync(path.join(mcc,'halo3/halo3.dll'))).digest('hex');
if(hash!=='b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63')throw Error('Unsupported Halo 3 DLL');
const vendor=path.join(root,'.local-smoke/announcer-audio-vendor');fs.mkdirSync(vendor,{recursive:true});
const archive=require('./asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
try{for(const n of ['TagTool.dll','Newtonsoft.Json.dll','fmod.dll'])if(!fs.existsSync(path.join(vendor,n)))fs.writeFileSync(path.join(vendor,n),archive.read('extractor/'+n));}finally{archive.close();}
const run=(exe,args)=>{const r=spawnSync(exe,args,{stdio:'inherit',windowsHide:true});if(r.error)throw r.error;if(r.status)throw Error(exe+' exited '+r.status);};
run('dotnet',['build',path.join(__dirname,'player-grounding-exporter/player-grounding-exporter.csproj'),'-c','Release','-p:VendorDir='+vendor,'-v','q']);
const index=JSON.parse(fs.readFileSync(path.join(root,'desktop/web/slice/assets/biped-camera.json'))),allowed=new Set(Object.values(index.maps).map(m=>m.scenario.split('\\').at(-1)));
const maps=fs.readdirSync(path.join(mcc,'halo3/maps')).filter(n=>allowed.has(n.replace(/\.map$/,''))).sort().map(n=>path.join(mcc,'halo3/maps',n));
if(maps.length!==Object.keys(index.maps).length)throw Error('Installed multiplayer map coverage differs');
const output=path.join(root,'desktop/web/slice/assets/player-grounding.json');
const collisionAt=process.argv.indexOf('--collision-out');
if(collisionAt>=0&&!process.argv[collisionAt+1])throw Error('--collision-out needs a directory');
run('dotnet',[path.join(__dirname,'player-grounding-exporter/bin/Release/net9.0-windows/player-grounding-exporter.dll'),output,...(collisionAt<0?[]:['--collision-out',path.resolve(process.argv[collisionAt+1])]),...maps]);
const result=JSON.parse(fs.readFileSync(output));for(const hash of Object.keys(index.maps))if(!result.maps[hash])throw Error('Missing grounding map '+hash);
console.log('Player grounding profiles: '+Object.keys(result.maps).length+' maps');
