import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

// Stage the real renderer module with its published dependencies. A blendFrom
// snapshot intentionally carries no start/end keys; weapon-actions.js omits
// them because that snapshot cannot own the presented action interval.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const stage=path.join(root,'.local-smoke/animation-action-blend/module');
const archive=createRequire(import.meta.url)('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
fs.mkdirSync(stage,{recursive:true});
fs.writeFileSync(path.join(stage,'package.json'),' {"type":"module"}');
const queued=['animations.js'],seen=new Set();
try{
 while(queued.length){
  const name=queued.pop();if(seen.has(name))continue;seen.add(name);
  const sourceFile=path.join(root,'desktop/web/slice',name);
  const source=fs.existsSync(sourceFile)?fs.readFileSync(sourceFile,'utf8'):archive.read('slice/'+name).toString('utf8');
  fs.writeFileSync(path.join(stage,name),source);
  for(const match of source.matchAll(/\bfrom\s*['"](\.\/[^'"]+)['"]/g))queued.push(match[1].slice(2));
 }
}finally{archive.close();}
const {OriginalAnimations}=await import(pathToFileURL(path.join(stage,'animations.js')).href);
const nodes=[{name:'base',parent:-1}],values=new Float32Array(4*8);
for(let i=0;i<4;i++){values[i*8]=i;values[i*8+6]=1;values[i*8+7]=1;}
const encoded=Buffer.from(values.buffer).toString('base64');
const clip=name=>({name,nodes,values:encoded,frameCount:4,fps:30});
const renderer=new OriginalAnimations({source:'synthetic',metadata:{},clips:{
 'first_person idle.JMM':clip('first_person idle.JMM'),
 'first_person fire.JMM':clip('first_person fire.JMM'),
}},{});
const outgoing={clip:'first_person fire.JMM',kind:'fire',profileId:'test',age:.04,duration:4/30,markers:[],chained:true};
const incoming={clip:'first_person fire.JMM',kind:'fire',profileId:'test',age:.02,duration:4/30,markers:[],start:[100,0],end:[108,0],blendFrom:outgoing};
assert.equal(outgoing.end,undefined,'The real outgoing snapshot has no interval keys');
const pose=renderer.actionPose(incoming,.2);
assert.equal(pose.poses.length,1);
assert(Number.isFinite(pose.poses[0].p.x));
console.log('First-person action blending tolerates an outgoing snapshot without start/end keys.');

// Moving-stop must preserve the outgoing action/screen composite, including
// channels that the moving overlay never authored. A moving-term-only fade
// jumps these channels to the incoming idle pose at the transition boundary.
const still=renderer.sample('first_person idle.JMM',0),snapshot=renderer.clonePose(still);
snapshot.poses[0].p.set(7,8,9);snapshot.poses[0].q.set(0,0,1,0);snapshot.poses[0].s=2;
const motion={fader:1,movingFrame:-1,posX:0,posY:0,turn:0,pitch:0,pitchRate:0,kick:0,crossfade:{kind:'moving-stop',tick:100,progress:0}};
const boundary=renderer.applyFirstPersonMotion(renderer.clonePose(still),motion,null,snapshot);
assert.deepEqual(boundary.poses[0].p.toArray(),[7,8,9]);assert.deepEqual(boundary.poses[0].q.toArray(),[0,0,1,0]);assert.equal(boundary.poses[0].s,2);
const finished=renderer.applyFirstPersonMotion(renderer.clonePose(still),{...motion,crossfade:{...motion.crossfade,progress:1}},null,snapshot);
assert.deepEqual(finished.poses[0].p.toArray(),still.poses[0].p.toArray());assert.deepEqual(finished.poses[0].q.toArray(),still.poses[0].q.toArray());assert.equal(finished.poses[0].s,still.poses[0].s);
assert.deepEqual(snapshot.poses[0].p.toArray(),[7,8,9],'later presentation cannot overwrite the captured composite');
console.log('Moving transitions preserve the whole outgoing pose at entry and converge to the incoming pose without mutating the snapshot.');
