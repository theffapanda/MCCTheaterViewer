'use strict';
// Elite death animations in the native-death-animations/v1 form, plus the graph skeleton,
// per-animation frame counts and default node poses (Elites have no locomotion bundle).
// The Elite model graph is the dervish child graph whose parent holds most clips; the child is
// searched first (crouch-locomotion-exporter shows the same order for turns). Child clips are
// stored after the parent's animations: storage index = parent count + child index, with the
// source graph and index kept on each clip.
// Validation: the same assembler regenerates the packaged masterchief bundle exactly.
// Usage: node desktop/tools/build-elite-death-animations.cjs [MCC_ROOT]
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const {openArchive}=require('./asset-archive.cjs');
const root=path.resolve(__dirname,'../..'),mcc=path.resolve(process.argv[2]||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection');
const work=path.join(root,'.local-smoke/elite-death'),vendor=path.join(root,'.local-smoke/announcer-audio-vendor'),maps=path.join(mcc,'halo3/maps');
fs.mkdirSync(work,{recursive:true});
const run=(c,a)=>{const r=spawnSync(c,a,{encoding:'utf8',maxBuffer:1<<26});if(r.error)throw r.error;if(r.status!==0)throw Error(`${path.basename(c)} failed\n${r.stdout}\n${r.stderr}`);return r.stdout;};
const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
let packaged,index;
try{
 for(const n of ['TagTool.dll','Newtonsoft.Json.dll','fmod.dll'])if(!fs.existsSync(path.join(vendor,n)))fs.writeFileSync(path.join(vendor,n),archive.read('extractor/'+n));
 packaged=JSON.parse(archive.read('slice/assets/native-death-animations.json'));index=JSON.parse(archive.read('slice/assets/elite-model-index.json'));
}finally{archive.close();}
run('dotnet',['build',path.join(__dirname,'crouch-locomotion-exporter/crouch-locomotion-exporter.csproj'),'-c','Release','-p:VendorDir='+vendor,'-v','q']);
const exe=path.join(__dirname,'crouch-locomotion-exporter/bin/Release/net9.0-windows/crouch-locomotion-exporter.exe');
// Death-ping clips (a5b440 / b20dd0): s_kill, h_kill, airborne_dead, landing_dead.
const DEATH=/^((s|h)_kill:|combat:(any:)?(airborne|landing)_dead$)/;
const exportGraph=(file,options,tag)=>{const out=path.join(work,tag+'.json');run(exe,[...options,path.join(maps,file),DEATH.source,out]);return JSON.parse(fs.readFileSync(out,'utf8'));};
const clipOf=(r,storage,graphTagId)=>({index:storage,name:r.name,frames:r.frames,rawSha256:r.sha256,frameEvents:r.frameEvents,...(graphTagId===undefined?{}:{sourceGraphTagId:graphTagId,sourceIndex:r.index})});
// 1. Assembler check on masterchief (single graph): must equal the packaged bundle.
{const mapFile=fs.readdirSync(maps).find(n=>n==='cyberdyne.map');const mc=exportGraph(mapFile,[],'masterchief');
 assert.equal(mc.mapSha256,packaged.mapSha256);assert.equal(mc.graphTagId,packaged.graphTagIndex);
 const clips=mc.records.map(r=>clipOf(r,r.index));
 assert.deepEqual({schema:'native-death-animations/v1',mapSha256:mc.mapSha256,graphTagIndex:mc.graphTagId,graphTagName:mc.graphTag,clips,resources:mc.resources},packaged,'masterchief death bundle regenerated');
 console.log('Regenerated native-death-animations.json exactly ('+clips.length+' clips).');}
// 2. Elite (child first, then parent).
const icebox=Object.values(index.maps).find(m=>m.sourceMapHash==='92d261eba365fab4ecb8e226b86fecb60d76858d6c23a539bc597990fb9ed1a7');
const exportElite=(file,tag)=>({parent:exportGraph(file,['--representation','elite_multiplayer','--parent'],tag+'-parent'),child:exportGraph(file,['--representation','elite_multiplayer'],tag+'-child')});
const {parent,child}=exportElite(icebox.sourceFile,'icebox');
assert.equal(parent.modelGraphTagId,child.graphTagId);assert.deepEqual(parent.skeleton,child.skeleton);
const offset=parent.animationNames.length,clips=[],resources={},seen=new Set();
for(const r of child.records){const i=offset+r.index;clips.push(clipOf(r,i,child.graphTagId));resources[i]={...child.resources[r.index],index:i,sourceIndex:r.index,sourceGraphTagId:child.graphTagId};seen.add(r.name);}
for(const r of parent.records){if(seen.has(r.name))continue;clips.push(clipOf(r,r.index,parent.graphTagId));resources[r.index]={...parent.resources[r.index],sourceIndex:r.index,sourceGraphTagId:parent.graphTagId};}
clips.sort((a,b)=>a.index-b.index);
const animations=[...parent.animationNames.map((n,i)=>({Name:n,AnimationData:{FrameCount:parent.frameCounts[i]},SourceGraphTagId:parent.graphTagId})),
 ...child.animationNames.map((n,i)=>({Name:n,AnimationData:{FrameCount:child.frameCounts[i]},SourceGraphTagId:child.graphTagId}))];
// 3. Every indexed Elite map must carry the same clips.
const audit={};
for(const [hash,entry]of Object.entries(index.maps)){
 if(hash===parent.mapSha256){audit[hash]='source';continue;}
 if(!fs.existsSync(path.join(maps,entry.sourceFile))){audit[hash]='map-not-installed';continue;}
 const other=exportElite(entry.sourceFile,hash.slice(0,12)),names=new Map([...other.parent.records,...other.child.records].map(r=>[r.name,r.sha256]));
 audit[hash]=clips.every(c=>names.get(c.name)===c.rawSha256)?'same':'different';
}
const output={schema:'native-death-animations/v1',species:'elite',mapSha256:parent.mapSha256,graphTagIndex:parent.graphTagId,graphTagName:parent.graphTag,
 childGraphTagIndex:child.graphTagId,childGraphTagName:child.graphTag,childStorageOffset:offset,clips,resources,
 graph:{SkeletonNodes:parent.skeleton,Animations:animations},defaults:parent.defaults,mapAudit:audit,
 clipNames:{noDamage:'combat:landing_dead',plain:'combat:landing_dead',airborne:'combat:airborne_dead'}};
fs.writeFileSync(path.join(root,'desktop/web/slice/assets/elite-death-animations.json'),JSON.stringify(output));
const counts={};for(const v of Object.values(audit))counts[v]=(counts[v]||0)+1;
console.log('Elite death animations: '+clips.map(c=>c.name+'@'+c.index+(c.sourceGraphTagId===child.graphTagId?'(child)':'')).join(' ')+' | maps '+JSON.stringify(counts));
