// End-to-end NativeCorpseBakeCache.bake with powered relaxation against the real
// helper (a Node stand-in for the desktop bridge's native-world-* actions), then
// NativeCorpsePose presentation of the result. Pose: Spartan defaults dropped at
// the capture's corpse location.
// node desktop/tests/native-corpse-relaxation-bake-test.mjs --capture seed.json --helper NativePhysics.dll --engine halo3.dll --world <NativeWorldAssets/hash>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

const arg=n=>{const i=process.argv.indexOf(n);if(i<0)throw Error('Required '+n);return process.argv[i+1];};
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const stage=path.join(root,'.local-smoke/native-corpse-relaxation-bake/module');
fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
const archive=createRequire(import.meta.url)('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
const json=name=>{let t=archive.read(name).toString('utf8');if(t.charCodeAt(0)===0xfeff)t=t.slice(1);return JSON.parse(t);};
let locomotion,profile;
try{
 for(const name of archive.entries.keys())if(/^slice\/[^/]+\.m?js$/.test(name))fs.writeFileSync(path.join(stage,name.slice(6)),archive.read(name));
 locomotion=json('slice/assets/native-weapon-locomotion.json');profile=json('slice/assets/spartan-physics.json');
}finally{archive.close();}
for(const name of fs.readdirSync(path.join(root,'desktop/web/slice')).filter(n=>/\.m?js$/.test(n)))fs.copyFileSync(path.join(root,'desktop/web/slice',name),path.join(stage,name));
const [{NativeCorpseBakeCache,NativeCorpsePose,relaxationTables},{NativeBodyEvaluator},{createBakeRig,serializeBakeRig},T]=await Promise.all([
 import(pathToFileURL(path.join(stage,'native-corpse-replay.js')).href),import(pathToFileURL(path.join(stage,'native-body-evaluator.js')).href),
 import(pathToFileURL(path.join(stage,'ragdoll-bake-core.js')).href),import(pathToFileURL(path.join(stage,'three.module.js')).href)]);
const bundle=JSON.parse(fs.readFileSync(path.join(root,'desktop/web/slice/assets/native-death-animations.json'),'utf8'));
const defaults={nodes:locomotion.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex})),
 poses:locomotion.defaults.map(n=>({p:new T.Vector3(n.Translation.X,n.Translation.Y,n.Translation.Z),q:new T.Quaternion(n.Rotation.X,n.Rotation.Y,n.Rotation.Z,n.Rotation.W),s:n.Scale}))};
const d=JSON.parse(fs.readFileSync(arg('--capture'),'utf8')),input=d.followCamera||d;
const opened=input.exchanges.find(e=>e.action==='native-world-open').payload,pelvis=input.exchanges.filter(e=>e.action==='native-world-execute').flatMap(e=>e.payload.operations).find(o=>o.op==='create-authored-model').bodies.find(b=>b.name==='pelvis').state.position;

// Bridge stand-in: one helper process per world session.
const sessions=new Map();let nextSession=0;
async function native(action,payload){
 if(action==='native-world-open'){
  const c=spawn('dotnet',[arg('--helper'),'--serve',arg('--engine'),arg('--world')],{stdio:['pipe','pipe','pipe']}),q=[];let id=0,stderr='';c.stderr.on('data',b=>stderr+=b);
  c.on('exit',code=>{for(const r of q.splice(0))r({ok:false,error:'helper exited '+code+': '+stderr});});
  readline.createInterface({input:c.stdout}).on('line',l=>q.shift()(JSON.parse(l)));
  const send=r=>new Promise(res=>{q.push(res);c.stdin.write(JSON.stringify({...r,id:++id})+'\n');});
  const identity=await send({op:'initialize',tickRate:payload.tickRate,mapSha256:payload.mapSha256,collisionPolicy:payload.collisionPolicy});
  const session=++nextSession;sessions.set(session,{c,send});return {session,identity};
 }
 const s=sessions.get(payload.session);
 if(action==='native-world-close'){s?.c.kill();sessions.delete(payload.session);return {closed:true};}
 if(action==='native-world-execute'){const results=[];for(const op of payload.operations){const r=await s.send(op);if(!r.ok)throw Error(r.error??'native op failed');results.push({ok:true,result:r.result});}return {session:payload.session,results};}
 throw Error('Unknown bridge action '+action);
}
const cache=new NativeCorpseBakeCache(native,{mapSha256:opened.mapSha256,tickRate:60});
try{
 await cache.initialize('construct');
 const rig=createBakeRig({root:{position:[pelvis[0],pelvis[1],pelvis[2]-.3943847+.05],rotation:[0,0,0,1],scale:[1,1,1],parentWorld:new T.Matrix4().toArray()},
  bones:defaults.nodes.map((n,i)=>({name:n.name,parent:n.parent,position:defaults.poses[i].p.toArray(),rotation:defaults.poses[i].q.toArray(),scale:Array(3).fill(defaults.poses[i].s)}))});
 const evaluator=new NativeBodyEvaluator(locomotion.graph,bundle.resources);
 const {relaxation}=relaxationTables({evaluator,defaults,relax:bundle.relaxationPose,bones:rig.bones.map(b=>b.name),gateLocal:name=>rig.byName[name].quaternion,living:null,gateTicks:42,rate:60});
 const anchors=new Float64Array(903);for(let i=0;i<301;i++)anchors.set(pelvis,i*3);
 const result=await cache.prepare('relaxation-life','construct',{rig:serializeBakeRig(rig),profile,species:'spartan',nativeVelocity:[0,0,0],anchors,relaxation});
 assert.equal(result.version,'authored-native-corpse-v9');assert.ok(result.relaxation,'bake carries relaxation');
 assert.equal(typeof result.provenance.ragdollRelaxation,'object');
 const {frames,strength,selectedAt}=result.relaxation;
 assert.equal(frames.length,301);assert.ok([...frames].every(f=>f<=5));assert.equal(strength[0],1);
 for(let i=1;i<301;i++)assert.equal(selectedAt[i],frames[i]!==frames[i-1]?i:selectedAt[i-1]);
 // Presentation: unbound leaves come from the relaxation frame, ancestors from defaults.
 const shown=createBakeRig(serializeBakeRig(rig)),pose=new NativeCorpsePose(shown,result);
 for(const tick of [0,60.5,300]){pose.restore(result,tick);pose.apply(new T.Vector3(...pelvis),defaults);
  assert.ok(shown.bones.every(b=>b.matrixWorld.elements.every(Number.isFinite)),'finite presentation at '+tick);
  const spine=shown.byName.spine.quaternion,def=defaults.poses[defaults.nodes.findIndex(n=>n.name==='spine')].q;
  assert.ok(spine.toArray().every((x,k)=>x===def.toArray()[k]),'spine ancestor at its default local');}
 console.log(`Native corpse relaxation bake: v9 with ${result.relaxation.reselections} re-selections, frames ${[...new Set(frames)].join('/')}, final strength ${strength[300].toFixed(3)}; provenance ${JSON.stringify(result.provenance.ragdollRelaxation.airborneSelection)}.`);
}finally{cache.dispose();for(const s of sessions.values())s.c.kill();}
