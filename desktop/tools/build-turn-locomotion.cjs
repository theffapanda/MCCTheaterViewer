'use strict';
// Standing turn-in-place clips (combat:<class>:turn_left / turn_right) for the third-person body
// (slice/native-facing.js). Decodes them from the multiplayer masterchief graph on the same
// installed map as slice/assets/native-weapon-locomotion.json, verifies graph identity and
// resource format against that bundle, and writes slice/assets/native-turn-locomotion.json (new
// file; the existing bundles are not modified). Crouch turns are already in
// native-crouch-locomotion.json.
// Usage: node desktop/tools/build-turn-locomotion.cjs [MCC_ROOT]
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const {openArchive}=require('./asset-archive.cjs');
const root=path.resolve(__dirname,'../..'),mcc=path.resolve(process.argv[2]||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection');
const work=path.join(root,'.local-smoke/turn-locomotion'),vendor=path.join(root,'.local-smoke/announcer-audio-vendor');
fs.mkdirSync(work,{recursive:true});fs.mkdirSync(vendor,{recursive:true});
const run=(c,a)=>{const r=spawnSync(c,a,{encoding:'utf8',maxBuffer:1<<26});if(r.error)throw r.error;if(r.status!==0)throw Error(`${path.basename(c)} failed\n${r.stdout}\n${r.stderr}`);return r.stdout;};
const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
let bundle;
try{
 for(const n of ['TagTool.dll','Newtonsoft.Json.dll','fmod.dll'])if(!fs.existsSync(path.join(vendor,n)))fs.writeFileSync(path.join(vendor,n),archive.read('extractor/'+n));
 bundle=JSON.parse(archive.read('slice/assets/native-weapon-locomotion.json'));
}finally{archive.close();}
assert.equal(bundle.schema,'native-weapon-locomotion/v1');
const crypto=require('node:crypto'),sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const mapFile=fs.readdirSync(path.join(mcc,'halo3/maps')).filter(n=>n.endsWith('.map')).map(n=>path.join(mcc,'halo3/maps',n)).find(f=>sha(f)===bundle.mapSha256);
assert.ok(mapFile,'installed map matching the locomotion bundle '+bundle.mapSha256);
const project=path.join(__dirname,'crouch-locomotion-exporter/crouch-locomotion-exporter.csproj');
run('dotnet',['build',project,'-c','Release','-p:VendorDir='+vendor,'-v','q']);
const exe=path.join(__dirname,'crouch-locomotion-exporter/bin/Release/net9.0-windows/crouch-locomotion-exporter.exe');
const reference=Object.values(bundle.resources).find(r=>r.name==='combat:rifle:move_front');assert.ok(reference,'bundle reference resource');
const out=path.join(work,'export.json');
console.log(run(exe,[mapFile,'^(combat:[a-z_]+:turn_(left|right)|'+reference.name.replace(/[:]/g,'\\:')+')$',out]).trim());
const exported=JSON.parse(fs.readFileSync(out,'utf8'));
assert.equal(exported.mapSha256,bundle.mapSha256);
// Graph identity: same animation order as the bundle graph (indices are shared).
assert.deepEqual(exported.animationNames,bundle.graph.Animations.map(a=>a.Name),'graph animation table');
// Format identity, as build-crouch-locomotion.cjs: only nodeListChecksum differs from bundle resources.
{const {nodeListChecksum,...rest}=exported.resources[String(reference.index)],{nodeListChecksum:bundleChecksum,...expected}=reference;
 assert.deepEqual(rest,expected,'decoded resource format');assert.equal(bundleChecksum,-32707);
 assert.equal(nodeListChecksum,bundle.graph.Animations[reference.index].AnimationData.NodeListChecksum);}
const resources={};
for(const [i,r]of Object.entries(exported.resources))if(/^combat:[a-z_]+:turn_(left|right)$/.test(r.name))resources[i]=r;
// Each turn's root yaw: the decoded rotations sum to the graph's average pivot yaw * frame count
// (+-pi/2 for most classes). TagTool's angle wrapper reports the stored radians as degrees, so
// YawValue * 180/pi is the stored per-frame yaw; slice/native-facing.js reads it that way.
const turnTotals={};
for(const r of Object.values(resources)){const d=bundle.graph.Animations[r.index].AnimationData,sum=r.movementData.Rotations.reduce((s,x)=>s+x.YawValue,0)*180/Math.PI;
 assert.equal(d.FrameInfoType.name,'DxDyDyaw',r.name);assert.ok(Math.abs(sum-d.AveragePivotYaw*d.FrameCount)<1e-4,r.name+' root yaw');turnTotals[r.name]=+(sum*180/Math.PI).toFixed(2);}
console.log('turn root yaw (deg):',JSON.stringify(turnTotals));
const index=new Map(exported.animationNames.map((n,i)=>[n,i]));
const profiles=bundle.profiles.map(p=>{
 const routes={};
 for(const label of ['turn_left','turn_right']){const name=`combat:${p.weaponClass}:${label}`,i=index.get(name);routes[label]=i===undefined?{graphIndex:-1,index:null,name,available:false}:{graphIndex:-1,index:i,name,available:!!resources[i]};}
 return {id:p.id,weaponClass:p.weaponClass,weaponType:p.weaponType,routes};
});
const output={schema:'native-turn-locomotion/v1',mapSha256:bundle.mapSha256,graphSha256:bundle.graphSha256,
 source:{bipedTagId:exported.bipedTagId,bipedTag:exported.bipedTag,modelTagId:exported.modelTagId,graphTagId:exported.graphTagId,graphTag:exported.graphTag,
  action:'halo3.dll 1803CDAE0 requests turn_left/turn_right (0xF/0x10) on the stationary turning threshold; 1803D6580 keeps it while idle until it ends'},
 profiles,resources,
 limitations:'Standing turn clips and routes only; crouch turns are in native-crouch-locomotion.json. Dual-wield and carry classes are not wired to turns.'};
const dest=path.join(root,'desktop/web/slice/assets/native-turn-locomotion.json');
fs.writeFileSync(dest,JSON.stringify(output));
const unavailable=profiles.flatMap(p=>Object.entries(p.routes).filter(([,r])=>!r.available).map(([l,r])=>p.id+':'+l+'('+r.name+')'));
console.log(`Turn locomotion: graph ${exported.graphTagId} ${exported.graphTag}; ${Object.keys(resources).length} resources; ${profiles.length} profiles; unavailable ${unavailable.length}`);
if(unavailable.length)console.log(unavailable.join('\n'));
