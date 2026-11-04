import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {recordedLifeAnimationSeconds} from '../web/slice/actor-animation-clock.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const stage=path.join(root,'.local-smoke/recorded-footstep-phase');
fs.mkdirSync(path.join(stage,'slice'),{recursive:true});
fs.writeFileSync(path.join(stage,'package.json'),'{'+'"type":"module"'+'}');
// recordedMotion is stubbed; the gait weights stay the real module's.
const overrides=new Map([
 ['slice/recorded-motion-source.js',fs.readFileSync(path.join(root,'desktop/web/slice/recorded-motion.js'),'utf8')],
 ['slice/recorded-motion.js',"export {groundedGait} from './recorded-motion-source.js';\nexport function recordedMotion(){return {velocity:[1,0,0]};}\n"],
 ['slice/native-character-channels.js','export function createNativeCharacterChannelTimeline(){return {sample(){return null;}};}\n'],
]);
// Follow the real import closure so adding a locomotion dependency cannot leave
// this fixture silently dependent on files left over by an earlier test run.
const {webDependencies}=createRequire(import.meta.url)('../tools/web-dependencies.cjs');
const queue=['recorded-footstep-audio.mjs'],seen=new Set();
while(queue.length){
 const name=queue.pop();if(seen.has(name))continue;seen.add(name);
 const source=overrides.get(name)??fs.readFileSync(path.join(root,'desktop/web',name),'utf8');
 const file=path.join(stage,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,source);
 queue.push(...webDependencies(name,source));
}
const {recordedFootstepClocks,createRecordedFootsteps,FootstepSurfaces}=await import(pathToFileURL(path.join(stage,'recorded-footstep-audio.mjs')).href);
const triangle=new FootstepSurfaces(new Float32Array([0,0,0,1,0,0,0,1,0,26]));
assert.deepEqual(triangle.sample([.25,.25,0]).normal,[0,0,1]);

const clip={name:'combat rifle move_front.JMA',frames:20,fps:30,events:[{frame:1,foot:0}]};
function track(start,id){return {id,lifetime:'life-'+id,start:[start,0],end:[start+91,0],
 positions:Array.from({length:10},(_,i)=>[start+i*10,0,0,0,0,0,0,0]),aims:[[start,0,0,1,0,0]],
 inventory:[{key:[start,0],primary:0,weapons:[{tagIndex:1}]}]};}
const lives=[track(4,1),track(113,2)],scene={footsteps:{mapHash:'map',surfaces:{mapHash:'map'},units:{12:{effects:0,minimumNormal:.5}},effects:{0:{0:[{material:1,sounds:['step']}]}} ,materials:{1:{parent:-1}}}};
const replay={map:{sha256:'map'},film:{sha256:'film'},lastClock:250,tracks:lives,
 nativeFilmInputs:{mapHash:'map',records:lives.map(t=>({kind:'unit-create',unitLifetime:t.lifetime,unitTagIndex:12}))}};
const animations={profiles:{'battle-rifle':{move_front:clip}}},surfaces={sample:()=>({material:1,position:[0,0,0]})},weaponMap={tags:{1:'battle-rifle'}};
// Periodic schedule (opt-out HaloPrototype.nativeFootstepTiming=false): the tick the presented
// frame reaches the event frame.
globalThis.HaloPrototype={nativeFootstepTiming:false};
const result=createRecordedFootsteps(replay,scene,animations,surfaces,weaponMap);
assert.equal(result.stats.timing,'periodic-life-phase');
assert.deepEqual(result.records.map(r=>r.key[0]),[6,46,86,115,155,195]);
// Native (default): the 0x2328B8 [old,new) crossing fires on the following tick.
globalThis.HaloPrototype={};
const native=createRecordedFootsteps(replay,scene,animations,surfaces,weaponMap);
assert.equal(native.stats.timing,'native-frame-event-crossing');
assert.deepEqual(native.records.map(r=>r.key[0]),[7,47,87,116,156,196]);
for(const life of lives){
 const clocks=[...recordedFootstepClocks(life.start[0],life.end[0],clip,1)];
 assert.deepEqual(clocks,result.records.filter(r=>r.trackId===life.id).map(r=>r.key[0]));
 for(const clock of [...clocks].reverse()){
  const frame=(recordedLifeAnimationSeconds(life,clock)*clip.fps)%clip.frames;
  assert.equal(frame,1,'Sound contact must match the presented source gait frame after a seek');
 }
}
console.log('Recorded footstep events align with source gait phase across actor lives and reverse seeks.');
