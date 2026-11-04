'use strict';
// Elite third-person body actions and walk/run gait for slice/elite-body-actions.js and
// slice/elite-body-pose.js, from the installed multiplayer Elite graph (the dervish child of elite).
// Routes follow the native any-fallback lookup (slice/native-graph-entry.mjs) in the child graph's
// mode tree, overlay block first: there the dervish graph adds upper-body Replacement throws, melee
// strikes and ready clips, while the actions block keeps the campaign Elite's full-body Base clips.
// Labels resolved only to a Base clip are listed in `unsupported` and are not composed.
// Gait: authored strides (DxDy root movement, as elite-icebox-poses.json computes for move clips) and
// foot events of the combat and crouch rifle walk/move clips, keyed to the pose sources' resources.
// Validation: every indexed Elite map must carry byte-identical resources for the routed and gait clips
// (the audit takes each map's hash from elite-model-index.json instead of hashing the map again).
// Usage: node desktop/tools/build-elite-body-actions.cjs [MCC_ROOT] [--reuse-exports]
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process'),{pathToFileURL}=require('node:url');
const {openArchive}=require('./asset-archive.cjs');
const root=path.resolve(__dirname,'../..'),args=process.argv.slice(2),reuse=args.includes('--reuse-exports');
const mcc=path.resolve(args.find(a=>!a.startsWith('--'))||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection');
const web=path.join(root,'desktop/web'),work=path.join(root,'.local-smoke/elite-actions'),bin=path.join(work,'bin'),maps=path.join(mcc,'halo3/maps');
const vendor=path.join(root,'.local-smoke/interaction-export/vendor');
fs.mkdirSync(work,{recursive:true});
const run=(c,a)=>{const r=spawnSync(c,a,{encoding:'utf8',maxBuffer:1<<26});if(r.error)throw r.error;if(r.status!==0)throw Error(`${path.basename(c)} failed\n${r.stdout}\n${r.stderr}`);return r.stdout;};
const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
const read=n=>JSON.parse(fs.existsSync(path.join(web,n))?fs.readFileSync(path.join(web,n)):archive.read(n));
let index,poses,crouch,locomotion;
try{index=read('slice/assets/elite-model-index.json');poses=read('slice/assets/elite-icebox-poses.json');crouch=read('slice/assets/elite-crouch-poses.json');locomotion=read('slice/assets/native-weapon-locomotion.json');}
finally{archive.close();}
assert.equal(poses.schema,'halo3-elite-poses/v1');assert.equal(crouch.schema,'halo3-elite-crouch-poses/v1');
run('dotnet',['build',path.join(__dirname,'missile-pod-exporter/missile-pod-exporter.csproj'),'-c','Release','-p:VendorDir='+vendor,'-o',bin,'-v','q','-nologo']);
// Lunging melee-only weapons (energy sword) also start melee_dash, melee_lunge_unaimed and their
// airborne variants (halo3.dll melee start 0x1803B497C; weapon-actions.js lungeWeapons).
const PATTERN='^(combat|crouch):[^:]+(:[^:]+)?:(throw_grenade|throw_equipment|melee|melee_strike_\\d+|melee_dash(?:_airborne)?|melee_lunge(?:_unaimed)?(?:_airborne)?|reload_\\d+|fire_\\d+|ready|put_away)(:var\\d+)?$|^(combat|crouch):rifle:(walk|move)_(front|back|left|right)$';
const exportMap=(file,out,extra=[])=>{if(!(reuse&&fs.existsSync(out)))run('dotnet',[path.join(bin,'missile-pod-exporter.dll'),'--elite-actions',path.join(maps,file),PATTERN,out,...extra]);return JSON.parse(fs.readFileSync(out,'utf8'));};
(async()=>{
 const {nativeGraphEntry}=await import(pathToFileURL(path.join(web,'slice/native-graph-entry.mjs')).href);
 const source=index.maps[poses.sourceMapHash];assert.ok(source,'Elite pose source in the Elite index');
 const x=exportMap(source.sourceFile,path.join(work,'source.json'));
 assert.equal(x.schema,'halo3-elite-actions-export/v1');assert.equal(x.sourceMapHash,poses.sourceMapHash);assert.equal(x.sourceMapHashVerified,true);
 const nodes=g=>g.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex}));
 assert.deepEqual(nodes(x.child),nodes(x.parent),'child/parent skeleton');assert.deepEqual(nodes(x.child),poses.skeleton,'actions/pose skeleton');
 assert.deepEqual(x.child.graph.RightArmNodes,x.parent.graph.RightArmNodes);assert.deepEqual(x.child.graph.LeftArmNodes,x.parent.graph.LeftArmNodes);
 assert.equal(x.parent.graphTagId,poses.graphTagId,'pose source graph is the model graph parent');assert.equal(x.child.inheritance?.[0],x.parent.graphTagId,'child graph index 0 is the parent');
 // Storage follows elite-death-animations.json: parent indices, then child at parent count + index.
 const offset=x.parent.animationCount,roles={'-1':'child',0:'parent'},storage=(role,i)=>role==='child'?offset+i:i;
 const entry=(role,i)=>x[role].graph.Animations[i];
 const snake=s=>s.replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase();
 const markers=(role,i)=>(entry(role,i).AnimationData.FrameEvents||[]).map(e=>({type:snake(e.Type.name),frame:e.Frame,seconds:e.Frame/30})).filter(m=>!/_foot$/.test(m.type)).sort((a,b)=>a.frame-b.frame);
 // Records and mode trees exist in both the full export and the per-map audit export.
 const resolve=(exp,mode,cls,type,label)=>{
  let base=null;
  for(const block of ['overlays','actions']){
   const hit=nativeGraphEntry(exp.child.modes,mode,cls,type,block,label);if(!hit)continue;
   const role=roles[hit.graphIndex];if(!role)return {unsupported:`inherited graph ${hit.graphIndex}`};
   const record=exp[role].records.find(q=>q.index===hit.animation);
   assert.ok(record?.status==='decoded',`${mode}/${cls}/${type}/${label} -> ${role} ${hit.animation} was not exported; extend PATTERN`);
   if(record.animationType==='Base'){base??=record.name;continue;}
   return {role,index:hit.animation,name:record.name,sha256:record.sha256};
  }
  return base?{unsupported:'full-body Base action '+base}:null;
 };
 const LABELS=['throw_grenade','throw_equipment','melee_strike_1','melee_strike_2','melee','melee_lunge','melee_dash','melee_dash_airborne','melee_lunge_airborne','melee_lunge_unaimed','melee_lunge_unaimed_airborne','reload_1','fire_1','ready','put_away'];
 // Every route by name and resource hash; the audit requires the same table on each map.
 const signature=exp=>JSON.stringify(locomotion.profiles.flatMap(p=>['combat','crouch'].flatMap(mode=>LABELS.map(label=>{
  const hit=resolve(exp,mode,p.weaponClass,p.weaponType,label);return [p.id,mode,label,hit?.unsupported??hit?.name??null,hit?.sha256??null];}))));
 const clips={},resources={},animations=Array(offset+x.child.animationCount).fill(null),routes={},unsupported={};
 for(const p of locomotion.profiles){
  routes[p.id]={weaponClass:p.weaponClass,weaponType:p.weaponType};
  for(const mode of ['combat','crouch']){
   const table={};
   for(const label of LABELS){
    const hit=resolve(x,mode,p.weaponClass,p.weaponType,label);if(!hit)continue;
    if(hit.unsupported){(unsupported[p.id]??={})[mode+':'+label]=hit.unsupported;continue;}
    const id=storage(hit.role,hit.index),r=x[hit.role].resources[hit.index];table[label]=id;
    if(!clips[id]){
     clips[id]={name:r.name,animationType:r.animationType,frames:r.frames,markers:markers(hit.role,hit.index),sourceGraphTagId:x[hit.role].graphTagId,sourceIndex:hit.index};
     resources[id]={...r,index:id,sourceIndex:hit.index,sourceGraphTagId:x[hit.role].graphTagId};animations[id]=entry(hit.role,hit.index);
    }
   }
   if(Object.keys(table).length)routes[p.id][mode]=table;
  }
 }
 // Gait clips: identity against the pose sources, authored stride from root movement, foot events.
 const gait={combat:{},crouch:{}},gaitSources=[];
 for(const [mode,clipSet,prefix] of [['combat',poses.clips,''],['crouch',crouch.clips,'crouch']]){
  for(const kind of ['walk','move'])for(const direction of ['Front','Back','Left','Right']){
   const key=kind+direction,clip=clipSet[prefix?prefix+kind[0].toUpperCase()+kind.slice(1)+direction:key];
   const name=`${mode}:rifle:${kind}_${direction.toLowerCase()}`;assert.equal(clip?.name,name,'pose source clip '+name);
   const role=clip.sourceGraphTagId===x.child.graphTagId?'child':clip.sourceGraphTagId===x.parent.graphTagId?'parent':null;assert.ok(role,'gait clip graph '+name);
   const r=x[role].resources[clip.animationIndex],record=x[role].records.find(q=>q.index===clip.animationIndex);
   assert.equal(r?.name,name);assert.equal(record.sha256,clip.resourceSha256,'gait resource identity '+name);assert.equal(r.frames,clip.frameCount);
   const stride=(r.movementData?.Translations||[]).reduce((s,t)=>s+Math.hypot(t.X,t.Y),0)*.01;assert.ok(stride>0,'DxDy stride '+name);
   if(clip.sourceStrideMeters!=null)assert.ok(Math.abs(stride-clip.sourceStrideMeters)<1e-6,'stride reproduces the packaged value for '+name);
   const events=entry(role,clip.animationIndex).AnimationData.FrameEvents||[],foot=t=>events.find(e=>e.Type.name===t)?.Frame??null;
   gait[mode][key]={name,frames:r.frames,strideMeters:stride,speed:stride*30/r.frames,leftFoot:foot('LeftFoot'),rightFoot:foot('RightFoot'),resourceSha256:record.sha256};
   gaitSources.push({role,index:clip.animationIndex,name,sha256:record.sha256});
  }
 }
 // Every indexed Elite map must resolve the same routes and carry the same gait resources. Graph
 // indices may differ between maps (the parent graph's length varies); names and contents may not.
 const routeSignature=signature(x),audit={};
 for(const [hash,mapEntry]of Object.entries(index.maps)){
  if(hash===x.sourceMapHash){audit[hash]='source';continue;}
  if(!fs.existsSync(path.join(maps,mapEntry.sourceFile))){audit[hash]='map-not-installed';continue;}
  const other=exportMap(mapEntry.sourceFile,path.join(work,hash.slice(0,12)+'.json'),['--records-only','--expect-sha256',hash]);
  assert.equal(other.schema,'halo3-elite-actions-audit/v1');
  audit[hash]=signature(other)===routeSignature&&gaitSources.every(c=>other[c.role].records.some(q=>q.name===c.name&&q.sha256===c.sha256))?'same':'different';
 }
 const output={schema:'native-elite-body-actions/v1',species:'elite',sourceMapHash:x.sourceMapHash,sourceFile:x.sourceFile,bipedTagId:x.bipedTagId,modelTagId:x.modelTagId,
  graphTagIndex:x.parent.graphTagId,graphTagName:x.parent.graphTag,childGraphTagIndex:x.child.graphTagId,childGraphTagName:x.child.graphTag,childStorageOffset:offset,
  graph:{SkeletonNodes:x.child.graph.SkeletonNodes,Animations:animations,RightArmNodes:x.child.graph.RightArmNodes,LeftArmNodes:x.child.graph.LeftArmNodes},
  defaults:x.defaults,resources,clips,routes,unsupported,gait,mapAudit:audit,
  limitations:'Routes are the native any-fallback lookup in the dervish mode tree, overlay block first; full-body Base actions are not composed. Timing, weights and blends reuse the Spartan reconstruction (animations.js bodyActionPose): the film carries no Elite graph channel.'};
 fs.writeFileSync(path.join(web,'slice/assets/elite-body-actions.json'),JSON.stringify(output));
 const counts={};for(const v of Object.values(audit))counts[v]=(counts[v]||0)+1;
 const missing=locomotion.profiles.filter(p=>!routes[p.id].combat?.throw_grenade).map(p=>p.id);
 console.log(`Elite body actions: ${Object.keys(clips).length} clips for ${locomotion.profiles.length} weapon profiles; no throw_grenade route: ${missing.join(',')||'none'}`);
 console.log('Unsupported (Base-only) labels: '+JSON.stringify(Object.fromEntries(Object.entries(unsupported).map(([id,v])=>[id,Object.keys(v)]))));
 console.log('Gait speeds: '+['combat','crouch'].map(m=>m+' '+Object.entries(gait[m]).map(([k,g])=>k+'='+g.speed.toFixed(3)).join(' ')).join(' | '));
 console.log('Maps: '+JSON.stringify(counts));
})().catch(e=>{console.error(e.stack||String(e));process.exitCode=1;});
