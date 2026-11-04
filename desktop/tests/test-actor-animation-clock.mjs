import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {recordedLifeAnimationSeconds} from '../web/slice/actor-animation-clock.js';

const first={start:[4,320]},respawn={start:[604,9200]};
assert.equal(recordedLifeAnimationSeconds(first,64,0),1);
assert.equal(recordedLifeAnimationSeconds(respawn,664,0),1,
 'The same time within two recorded lives must select the same fallback clip phase');
assert.equal(recordedLifeAnimationSeconds(respawn,634,0),.5);
assert.equal(recordedLifeAnimationSeconds(respawn,664,0),1,
 'Reverse seeks must recover the recorded-life phase');
assert.equal(recordedLifeAnimationSeconds({},90,30),1,
 'Untracked inspection must retain the replay start fallback');
assert.throws(()=>recordedLifeAnimationSeconds(respawn,NaN,0),/film clock/);
assert.throws(()=>recordedLifeAnimationSeconds({},90,NaN),/film start/);

// The repository keeps large runtime dependencies inside the published asset
// archive. Stage only the imports needed to exercise the real thirdPerson and
// sample methods with a small, deliberately phase-distinct synthetic clip.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const stage=path.join(root,'.local-smoke/actor-animation-clock/module');
const require=createRequire(import.meta.url);
const archive=require('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
fs.mkdirSync(stage,{recursive:true});
fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
const queued=['animations.js'],seen=new Set();
try{
 while(queued.length){
  const name=queued.pop();if(seen.has(name))continue;seen.add(name);
  const sourceFile=path.join(root,'desktop/web/slice',name);
  const source=fs.existsSync(sourceFile)?fs.readFileSync(sourceFile,'utf8'):
   archive.read('slice/'+name).toString('utf8');
  fs.writeFileSync(path.join(stage,name),source);
  for(const match of source.matchAll(/\bfrom\s*['"](\.\/[^'"]+)['"]/g))queued.push(match[1].slice(2));
 }
}finally{archive.close();}
const {OriginalAnimations}=await import(pathToFileURL(path.join(stage,'animations.js')).href);
const frames=4,nodes=[{name:'pelvis',parent:-1}],values=new Float32Array(frames*8);
for(let frame=0;frame<frames;frame++){
 values[frame*8]=frame;values[frame*8+6]=1;values[frame*8+7]=1;
}
const clip={name:'combat rifle idle.JMM',nodes,values:Buffer.from(values.buffer).toString('base64'),frameCount:frames,fps:30};
const library=new OriginalAnimations({source:'synthetic',metadata:{},clips:{'combat rifle idle.JMM':clip}},
 {thirdPersonWeaponOverlays:false});
const replay={start:0,events:[],shots:[]};
const still={x:0,y:0,length:()=>0};
const rootX=(track,clock)=>library.thirdPerson(track,clock,replay,still,0).poses[0].p.x;
assert.equal(rootX(first,64),2,'First life must sample source frame 2 at age one second');
assert.equal(rootX(respawn,604),0,'Respawn must restart source frame 0');
assert.equal(rootX(respawn,664),2,'Respawn age one second must match the first life pose');
assert(Math.abs(rootX(respawn,666)-3)<1e-9,'Forward playback must advance the source pose');
assert.equal(rootX(respawn,664),2,'Reverse seeking must restore the same source pose');
assert.equal(rootX(respawn,604),0,'Seeking back across the respawn must restore its start pose');
console.log('Actor source clip fallback phase and pose follow the recorded life across respawns and reverse seeks.');
