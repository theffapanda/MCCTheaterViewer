// Powered relaxation ragdoll in the native helper (NativeRagdollRelaxation):
// authored motors active, B25580 frame from the `body` marker chain, B251C0
// targets, B25B30 strength, and re-selection, checked against an independent
// JS evaluation of the same rules on the helper's own body and constraint state.
// node desktop/tests/native-ragdoll-relaxation-test.mjs --capture seed.json --helper NativePhysics.dll --engine halo3.dll --world <NativeWorldAssets/hash>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

const arg=n=>{const i=process.argv.indexOf(n);if(i<0)throw Error('Required '+n);return process.argv[i+1];};
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const stage=path.join(root,'.local-smoke/native-ragdoll-relaxation/module');
fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
const archive=createRequire(import.meta.url)('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
let locomotion;
try{
 for(const name of archive.entries.keys())if(/^slice\/[^/]+\.m?js$/.test(name))fs.writeFileSync(path.join(stage,name.slice(6)),archive.read(name));
 let text=archive.read('slice/assets/native-weapon-locomotion.json').toString('utf8');if(text.charCodeAt(0)===0xfeff)text=text.slice(1);locomotion=JSON.parse(text);
}finally{archive.close();}
for(const name of fs.readdirSync(path.join(root,'desktop/web/slice')).filter(n=>/\.m?js$/.test(n)))fs.copyFileSync(path.join(root,'desktop/web/slice',name),path.join(stage,name));
const [{relaxationTables,NATIVE_CORPSE_RAGDOLL_RELAXATION},{NativeBodyEvaluator},T]=await Promise.all([
 import(pathToFileURL(path.join(stage,'native-corpse-replay.js')).href),import(pathToFileURL(path.join(stage,'native-body-evaluator.js')).href),import(pathToFileURL(path.join(stage,'three.module.js')).href)]);
const bundle=JSON.parse(fs.readFileSync(path.join(root,'desktop/web/slice/assets/native-death-animations.json'),'utf8'));
const relax=bundle.relaxationPose;assert.ok(relax,'death bundle carries relaxation_poses');
const evaluator=new NativeBodyEvaluator(locomotion.graph,bundle.resources);
const defaults={nodes:locomotion.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex})),
 poses:locomotion.defaults.map(n=>({p:new T.Vector3(n.Translation.X,n.Translation.Y,n.Translation.Z),q:new T.Quaternion(n.Rotation.X,n.Rotation.Y,n.Rotation.Z,n.Rotation.W),s:n.Scale}))};
const names=defaults.nodes.map(n=>n.name);
// The capture has body states only; the default pose stands in for the gate pose.
const built=relaxationTables({evaluator,defaults,relax,bones:names,gateLocal:name=>defaults.poses[names.indexOf(name)].q,living:null,gateTicks:42,rate:60});
assert.ok(built.relaxation,built.omitted);const tables=built.relaxation;
assert.equal(tables.frames.length,11);assert.equal(tables.phased.length,0);

const d=JSON.parse(fs.readFileSync(arg('--capture'),'utf8')),input=d.followCamera||d;
const opened=input.exchanges.find(e=>e.action==='native-world-open'),ops=input.exchanges.filter(e=>e.action==='native-world-execute').flatMap(e=>e.payload.operations);
const create=ops.find(o=>o.op==='create-authored-model'),describe=ops.find(o=>o.op==='authored-model'),firstStep=ops.find(o=>o.op==='step');
const f=Math.fround;
function helper(){
 const c=spawn('dotnet',[arg('--helper'),'--serve',arg('--engine'),arg('--world')],{stdio:['pipe','pipe','pipe']});
 let stderr='';c.stderr.on('data',b=>stderr+=b);const q=[];
 c.on('exit',code=>{for(const r of q.splice(0))r({ok:false,error:'helper exited '+code+': '+stderr});});
 readline.createInterface({input:c.stdout}).on('line',l=>q.shift()(JSON.parse(l)));let id=0;
 return {kill:()=>c.kill(),ex:r=>new Promise((res,rej)=>{q.push(m=>m.ok===false&&m.error?rej(Error(m.error)):res(m));c.stdin.write(JSON.stringify({...r,id:++id})+'\n');})};
}
// Halo quaternion helpers in the engine's float order (2F12D0, 41DE60).
const mul=(a,b)=>[f(f(f(f(a[0]*b[3])+f(a[3]*b[0]))+f(b[2]*a[1]))-f(b[1]*a[2])),f(f(f(f(a[3]*b[1])+f(a[1]*b[3]))+f(a[2]*b[0]))-f(b[2]*a[0])),
 f(f(f(f(a[3]*b[2])+f(a[2]*b[3]))+f(b[1]*a[0]))-f(a[1]*b[0])),f(f(f(f(a[3]*b[3])-f(a[0]*b[0]))-f(b[1]*a[1]))-f(b[2]*a[2]))];
function matrix(q){const [x,y,z,w]=q.map(f),n=f(f(f(f(x*x)+f(y*y))+f(z*z))+f(w*w)),s=n>f(.0001)?f(2/n):0;
 const xs=f(x*s),ys=f(y*s),zs=f(z*s),xx=f(x*xs),yy=f(y*ys),zz=f(z*zs),xy=f(x*ys),xz=f(x*zs),yz=f(y*zs),wx=f(w*xs),wy=f(w*ys),wz=f(w*zs);
 return [f(1-f(zz+yy)),f(xy+wz),f(xz-wy),f(xy-wz),f(1-f(zz+xx)),f(yz+wx),f(xz+wy),f(yz-wx),f(1-f(yy+xx))];}
const fq=q=>q.map(f);
function select(transform,chain){const m=matrix(fq(chain)),Z=c=>f(f(f(transform[2]*m[c*3])+f(transform[6]*m[c*3+1]))+f(transform[10]*m[c*3+2]));
 const dots=[-Z(2),Z(2),-Z(0),Z(0),-Z(1),Z(1)];let best=-3.4028234663852886e38,s=0;dots.forEach((v,i)=>{if(v>best){best=v;s=i;}});return s;}

const h=helper();
try{
 const init=await h.ex({op:'initialize',tickRate:60,mapSha256:opened.payload.mapSha256,collisionPolicy:opened.payload.collisionPolicy});
 assert.equal(init.result.ragdollRelaxation,NATIVE_CORPSE_RAGDOLL_RELAXATION);
 const model=(await h.ex({...describe,id:undefined})).result.definition;
 const made=(await h.ex({...create,motorsEnabled:true,id:undefined})).result;
 assert.ok(made.assembly.constraints.every(c=>c.motorsEnabled),'authored motors active (477CD0)');
 const order=model.Nodes.map(n=>names.indexOf(n.Name));assert.ok(order.every(i=>i>=0));
 const remap=rows=>order.map(i=>rows[i]),lifetimes=create.bodies.map(b=>b.lifetime),rootBody=create.bodies.find(b=>b.name==='pelvis');
 const pelvis=made.bodies.find(b=>b.lifetime===rootBody.lifetime).body;
 const started=(await h.ex({op:'ragdoll-relaxation',lifetimes,rootLifetime:rootBody.lifetime,nodeDefaults:remap(tables.nodeDefaults),frames:tables.frames.map(remap),
  selection:tables.selection,creationSelection:tables.creationSelection,phased:[]})).result;
 assert.equal(started.frame,select(pelvis.transform,tables.creationSelection),'creation frame is B25580 of the root body and gate chain');
 assert.equal(started.strength,1,'B25B30 at creation: timer just started');
 // Motor forces at strength 1 are the authored maxima (481300).
 for(const c of started.constraints){
  const edge=model.NodeEdges.find(e=>e.NodeB===c.nodeB),binding=edge.Constraints[0];
  const refs=binding.Type.name==='Ragdoll'?['TwistMotor','ConeMotor','PlaneMotor'].map(k=>binding.RagdollMotors[0][k]):[binding.LimitedHingeMotors[0].Motor];
  assert.deepEqual(c.motorForces,refs.filter(r=>r.Index>=0&&r.Type.value).map(r=>f(model.PositionMotors[r.Index].MaximumForce)),'max force at full strength: node '+c.nodeB);
 }
 // One full step exposes the constraint data to check the B251C0 targets.
 const full=(await h.ex({...firstStep,tick:0,snapshot:undefined,id:undefined})).result;
 assert.equal(full.relaxation.frame,started.frame,'no re-selection before ticks(0.1)');
 for(const c of full.relaxation.constraints){
  const node=tables.frames[full.relaxation.frame][names.indexOf(model.Nodes[c.nodeB].Name)],def=tables.nodeDefaults[names.indexOf(model.Nodes[c.nodeB].Name)];
  const D=matrix(mul([f(def[0]),f(def[1]),f(def[2]),f(-def[3])],fq(node)));
  const snap=full.constraints.find(s=>s.bodyA===c.bodyA&&s.bodyB===c.bodyB);assert.ok(snap.motorsEnabled);
  if(c.target.length===1){assert.ok(Math.abs(c.target[0]-Math.atan2(D[3],D[4]))<2e-6,'hinge target atan2f(D.left.x, D.left.y)');continue;}
  const data=Buffer.from(snap.dataBytes,'base64'),col=k=>[0,1,2].map(i=>data.readFloatLE(0x70+k*16+i*4));
  const a=[[D[0],D[3],D[6]],[D[1],D[4],D[7]],[D[2],D[5],D[8]]];
  for(let k=0;k<3;k++){const b=col(k);for(let lane=0;lane<3;lane++)assert.equal(f(c.target[k*4+lane]),f(f(f(a[0][lane]*b[0])+f(a[1][lane]*b[1]))+f(a[2][lane]*b[2])),'ragdoll target column '+k);}
 }
 // Remaining steps: strength schedule and re-selection rules.
 const strength=[started.strength,full.relaxation.strength],frames=[started.frame,full.relaxation.frame];let last=full.relaxation;
 for(let tick=1;tick<300;tick++){const r=(await h.ex({...firstStep,tick,snapshot:'bake',id:undefined})).result.relaxation;strength.push(r.strength);frames.push(r.frame);last=r;}
 assert.ok(strength.every(s=>s>=0&&s<=1));assert.ok(frames.every(x=>x>=0&&x<=5),'grounded frames only');
 for(let i=1;i<strength.length;i++)if(strength[i]<strength[i-1])assert.ok(Math.abs(strength[i-1]-strength[i]-1/60)<1e-5||strength[i]===0,'strength falls by one tick length at rest');
 const changes=frames.slice(1).map((x,i)=>x!==frames[i]?i+1:null).filter(x=>x!==null);
 for(let i=1;i<changes.length;i++)assert.ok(changes[i]-changes[i-1]>=7,'re-selection waits for the counter to exceed ticks(0.1)');
 // After creation 470CA0 holds the marker chain (spine, spine1) at defaults, so
 // a settled corpse keeps its frame; frame-dependent ancestors would flip-flop.
 assert.ok(tables.selection.every(s=>JSON.stringify(s)===JSON.stringify(tables.selection[0])),'re-selection uses the default marker chain');
 const rest=strength.indexOf(0);assert.ok(rest>0&&frames.slice(rest).every(x=>x===frames.at(-1)),'settled corpse keeps its relaxation frame');
 console.log(`Native ragdoll relaxation: creation frame ${started.frame}, frames ${[...new Set(frames)].join('/')}, ${changes.length} re-selections, final strength ${strength.at(-1).toFixed(3)}, airborne-unresolved checks ${last.airborneUnresolvedChecks}; motors, targets and strength match the traced rules.`);
 if(process.argv.includes('--trace'))console.log('frames '+frames.join('')+'\nstrength '+strength.map(s=>s.toFixed(2)).join(' '));
}finally{h.kill();}
