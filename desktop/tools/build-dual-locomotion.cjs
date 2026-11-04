'use strict';
// Dual-wield third-person body resources (slice/native-dual-wield.js).
// Decodes the "dual" class animations of the multiplayer masterchief graph on the same
// installed map as slice/assets/native-weapon-locomotion.json, verifies graph identity and
// resource format against that bundle, and writes slice/assets/native-dual-locomotion.json.
// Native selection (halo3.dll b209d845):
//  - class "dual" (string 0x1F4) whenever both hand slots hold a weapon: 0x180358640 tests
//    unit+0x262/+0x263; weapon ready 0x1803AFD38 and 0x1803DB96D substitute 0x1F4 for the
//    weapon definition class (+0x3DC); the type stays the weapon definition type (+0x3E0).
//  - grip/arm_offsets setup 0x180382754: dual -> overlay channel 3 (dual, primary type,
//    arm_offsets, 0x400), 4 (dual, second type, arm_offsets, 0x800), 5 (dual, primary type,
//    grip, 0x400), 6 (dual, second type, grip, 0x800); composed in channel order by 0x18022FC10.
// Usage: node desktop/tools/build-dual-locomotion.cjs [MCC_ROOT]
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const {openArchive}=require('./asset-archive.cjs');
const root=path.resolve(__dirname,'../..'),mcc=path.resolve(process.argv[2]||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection');
const work=path.join(root,'.local-smoke/dual-locomotion'),vendor=path.join(root,'.local-smoke/announcer-audio-vendor');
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
const out=path.join(work,'export.json'),escape=s=>s.replace(/[.*+?^${}()|[\]\\:]/g,'\\$&');
// Pass 1 reads the graph tree; pass 2 decodes every animation that the combat/crouch
// "dual" and "any" classes reference (tree entries can point at non-dual names, e.g.
// crouch:dual:smg:grip -> combat:rifle:smg:grip).
console.log(run(exe,[mapFile,'^'+escape(reference.name)+'$',out]).trim());
const tree=JSON.parse(fs.readFileSync(out,'utf8'));
const reached=new Set([reference.name]);
for(const m of tree.modes)if(m.label==='combat'||m.label==='crouch')for(const c of m.classes)if(c.label==='dual'||c.label==='any')
 for(const t of c.types)for(const e of [...t.actions,...t.overlays])if(e.graphIndex===-1&&e.animation>=0)reached.add(tree.animationNames[e.animation]);
for(const n of tree.animationNames)if(/^(combat|crouch):dual:/.test(n))reached.add(n);
console.log(run(exe,[mapFile,'^('+[...reached].map(escape).join('|')+')$',out]).trim());
const exported=JSON.parse(fs.readFileSync(out,'utf8'));
assert.equal(exported.mapSha256,bundle.mapSha256);
// Graph identity: same animation order as the bundle graph (indices are shared).
assert.deepEqual(exported.animationNames,bundle.graph.Animations.map(a=>a.Name),'graph animation table');
// Format identity, as in build-crouch-locomotion.cjs (bundle resources carry the -32707 producer checksum).
{const {nodeListChecksum,...rest}=exported.resources[String(reference.index)],{nodeListChecksum:bundleChecksum,...expected}=reference;
 assert.deepEqual(rest,expected,'decoded resource format');assert.equal(bundleChecksum,-32707);
 assert.equal(nodeListChecksum,bundle.graph.Animations[reference.index].AnimationData.NodeListChecksum);}
const resources={},missing=[];
for(const r of exported.records)if(r.name!==reference.name&&r.status!=='decoded')missing.push(r.name+' ('+r.status+')');
for(const [i,r]of Object.entries(exported.resources))if(r.name!==reference.name)resources[i]=r;
assert.ok(Object.keys(resources).length>0);
const index=new Map(exported.animationNames.map((n,i)=>[n,i]));
const labels=['idle','turn_left','turn_right','move_front','move_back','move_left','move_right','walk_front','walk_back','walk_left','walk_right','airborne','airborne_arc','land_soft','land_hard'];
const modes={};
for(const mode of ['combat','crouch']){
 const routes={};
 for(const label of labels){const name=`${mode}:dual:${label}`,i=index.get(name);routes[label]=i===undefined?{graphIndex:-1,index:null,name,available:false}:{graphIndex:-1,index:i,name,available:!!resources[i]};}
 modes[mode]={routes};
}
// The graph's own mode/class/type tree, restricted to entries the native lookup can reach
// for the dual class (class "dual" or "any"). Playback walks it with the 0x18026F250 order.
assert.ok(Array.isArray(exported.modes)&&exported.modes.length,'graph mode tree');
const modeTree=exported.modes.filter(m=>m.label==='combat'||m.label==='crouch').map(m=>({label:m.label,classes:m.classes.filter(c=>c.label==='dual'||c.label==='any')}));
for(const m of modeTree)for(const c of m.classes)for(const t of c.types)for(const e of [...t.actions,...t.overlays])
 if(e.graphIndex===-1&&e.animation>=0&&!resources[e.animation])missing.push(`${m.label}:${c.label}:${t.label}:${e.label} -> ${exported.animationNames[e.animation]} (not exported)`);
// Screen dimensions for the aim overlays (gridLayer); the locomotion bundle graph does not carry them.
// native-directional-grid.js reads lowercase radians/degrees, as in the body-action graph exports.
assert.ok(Array.isArray(exported.blendScreens)&&exported.blendScreens.length,'graph blend screens');
const angle=a=>({radians:a.Radians,degrees:a.Degrees});
const blendScreens=exported.blendScreens.map(s=>({...s,RightYawPerFrame:angle(s.RightYawPerFrame),LeftYawPerFrame:angle(s.LeftYawPerFrame),DownPitchPerFrame:angle(s.DownPitchPerFrame),UpPitchPerFrame:angle(s.UpPitchPerFrame)}));
const output={schema:'native-dual-locomotion/v1',mapSha256:bundle.mapSha256,graphSha256:bundle.graphSha256,
 source:{bipedTagId:exported.bipedTagId,bipedTag:exported.bipedTag,modelTagId:exported.modelTagId,graphTagId:exported.graphTagId,graphTag:exported.graphTag,
  selection:'halo3.dll 0x180358640 dual predicate; class 0x1F4 at 0x1803AFD38/0x1803DB96D; overlay channels 3..6 at 0x180382754 composed in order by 0x18022FC10'},
 modes,graphModes:modeTree,blendScreens,resources,missing,
 limitations:'Resources and routes only. Base clip phase, the velocity blend and the stance blend reuse the combat/crouch playback reconstruction; per-hand fire/reload overlay tasks (0x18038F470) and the dual ready/put-away transitions are not consumed.'};
const dest=path.join(root,'desktop/web/slice/assets/native-dual-locomotion.json');
fs.writeFileSync(dest,JSON.stringify(output));
const unavailable=Object.entries(modes).flatMap(([m,v])=>Object.entries(v.routes).filter(([,r])=>!r.available).map(([l,r])=>m+':'+l+'('+r.name+')'));
console.log(`Dual locomotion: graph ${exported.graphTagId} ${exported.graphTag}; ${Object.keys(resources).length} resources; unavailable routes ${unavailable.length}; undecoded ${missing.length}`);
if(unavailable.length)console.log(unavailable.join('\n'));
if(missing.length)console.log(missing.join('\n'));
