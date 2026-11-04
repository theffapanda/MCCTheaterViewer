// Elite body actions and walk/run gait (build-elite-body-actions.cjs -> slice/elite-body-actions.js and
// slice/elite-body-pose.js) on the packaged Icebox Elite rig.
// Usage: node desktop/tests/test-elite-body-actions.mjs
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
import {createRequire} from 'node:module';import {fileURLToPath,pathToFileURL} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../..'),web=path.join(root,'desktop/web'),stage=path.join(root,'.local-smoke/elite-body-actions-test');
const require=createRequire(import.meta.url),archive=require('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
const bytes=n=>fs.existsSync(path.join(web,n))?fs.readFileSync(path.join(web,n)):archive.read(n),json=n=>JSON.parse(bytes(n));
let bundle,model,poses,crouch;
try{
 // Working-tree modules with their import closure (the slice runtime is packaged, not all checked in).
 fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
 const queue=['elite-body-actions.js','elite-body-pose.js'],seen=new Set();
 while(queue.length){const name=queue.pop();if(seen.has(name))continue;seen.add(name);const source=bytes('slice/'+name).toString();fs.writeFileSync(path.join(stage,name),source);
  for(const m of source.matchAll(/(?:\bfrom\s*|\bimport\s*)['"](\.\/[^'"]+)['"]/g))queue.push(m[1].slice(2));}
 bundle=json('slice/assets/elite-body-actions.json');model=json('slice/assets/elite-icebox-base.json');poses=json('slice/assets/elite-icebox-poses.json');crouch=json('slice/assets/elite-crouch-poses.json');
}finally{archive.close();}
const T=await import(pathToFileURL(path.join(stage,'three.module.js')).href);
const {EliteBodyActions}=await import(pathToFileURL(path.join(stage,'elite-body-actions.js')).href);
const elite=await import(pathToFileURL(path.join(stage,'elite-body-pose.js')).href);

// Bundle: audited on every indexed Elite map; only upper-body layers are routed.
assert.equal(bundle.schema,'native-elite-body-actions/v1');
const audit=Object.values(bundle.mapAudit);assert.equal(audit.length,27);assert.ok(audit.every(v=>v==='same'||v==='source'),'every Elite map resolves the same routes');
for(const [id,r]of Object.entries(bundle.routes))for(const mode of ['combat','crouch'])for(const [label,clip]of Object.entries(r[mode]||{})){
 assert.ok(bundle.resources[clip]&&bundle.clips[clip],`${id} ${mode} ${label}`);assert.ok(['Overlay','Replacement'].includes(bundle.clips[clip].animationType),`${id} ${label} layer type`);}
for(const id of ['battle-rifle','assault-rifle','magnum','sniper-rifle','shotgun','needler','plasma-pistol','plasma-rifle','smg','rocket-launcher','energy-blade','gravity-hammer','brute-shot','covenant-carbine','beam-rifle'])
 for(const mode of ['combat','crouch'])assert.ok(bundle.routes[id][mode]?.throw_grenade!=null,`${id} ${mode} throw`);

const rig=()=>({data:{sourceMapHash:model.sourceMapHash,bones:model.bones},bones:model.bones.map(b=>Object.assign(new T.Object3D(),{name:b.name}))});
const capture=r=>r.bones.map(b=>[...b.position.toArray(),...b.quaternion.toArray(),b.scale.x]);
const finite=r=>capture(r).every(v=>v.every(Number.isFinite));
const prepared=()=>elite.prepareEliteCrouchPose(model,elite.prepareEliteBodyPose(model,poses),crouch);

// Throw: arms follow the dervish Replacement clip, legs keep the locomotion pose, and the release
// reaches the Elite clip's own primary keyframe (frame 8).
const actions=new EliteBodyActions(bundle),r=rig(),moving={clock:600,lifeStart:0,localVelocity:[1.2,.4,0]};
assert.ok(actions.matches(r));
elite.applyEliteAnimatedPose(r,prepared(),moving);const before=capture(r);
const grenade={kind:'grenade',clip:'first_person throw_grenade.JMM',profileId:'battle-rifle',age:.25,duration:1.367,releaseAge:.25,markers:[{type:'primary_keyframe',frame:12,seconds:.4}]};
const state=actions.apply(r,grenade);
assert.equal(state.clip,'combat:rifle:throw_grenade');assert.ok(Math.abs(state.frame-8)<1e-9,'release at the Elite keyframe');assert.ok(finite(r));
const after=capture(r),moved=i=>after[i].some((v,k)=>Math.abs(v-before[i][k])>1e-4),names=model.bones.map(b=>b.name);
assert.ok(names.some((n,i)=>/clavicle|upperarm|forearm|hand/.test(n)&&moved(i)),'arms follow the throw');
const legs=names.map((n,i)=>/thigh|calf|foot|toe/.test(n)?i:-1).filter(i=>i>=0);assert.ok(legs.length>=6);
assert.ok(legs.every(i=>!moved(i)),'legs keep the locomotion pose: '+legs.filter(moved).map(i=>names[i]).join(','));
// Fade-in starts at the locomotion pose; an action without a route leaves the pose alone.
const fresh=rig();elite.applyEliteAnimatedPose(fresh,prepared(),moving);const untouched=capture(fresh);
actions.apply(fresh,{...grenade,age:0});assert.deepEqual(capture(fresh),untouched);
assert.equal(actions.apply(fresh,{...grenade,profileId:'flag'}).status,'elite-action-route-unavailable');

// Routes: stance first, then combat; a missing second strike plays the first.
const strike2=id=>({kind:'melee',clip:'first_person melee_strike_2.JMM',profileId:id});
assert.deepEqual([actions.route(strike2('sniper-rifle'),'combat').label,actions.route(strike2('sniper-rifle'),'crouch').label],['melee_strike_1','melee_strike_2']);
assert.deepEqual((({mode,label})=>[mode,label])(actions.route(strike2('magnum'),'crouch')),['crouch','melee_strike_1']);
assert.equal(actions.route({kind:'melee',clip:'first_person melee_strike_1.JMM',profileId:'smg'},'combat'),null,'SMG combat melee is a full-body Base clip');
assert.equal(actions.route({kind:'reload',clip:'first_person reload_full.JMM',profileId:'assault-rifle'},'crouch').mode,'crouch');

// Gait: walk clips below the run speed, run clips at it; crouch uses the crouch walk.
const plain=prepared(),gaited=prepared();
assert.deepEqual(elite.attachEliteGait(gaited,bundle.gait),{combat:8,crouch:8});
const at=(b,v,stance)=>{const rr=rig(),s=elite.applyEliteAnimatedPose(rr,b,{clock:600,lifeStart:0,localVelocity:v,stance});assert.ok(finite(rr));return s;};
assert.equal(at(plain,[.3,0,0]).status,'source-elite-directional-gait-reconstructed-phase','no gait keeps the run-only reconstruction');
const slow=at(gaited,[.3,0,0]),fast=at(gaited,[2.2,0,0]),strafe=at(gaited,[0,-.25,0]);
assert.equal(slow.status,'source-elite-walk-run-gait-reconstructed-phase');assert.equal(slow.clip,'combat:rifle:walk_front');assert.ok(slow.blend>.7&&slow.blend<.8,'walk weight is speed / walk speed');
assert.equal(fast.clip,'combat:rifle:move_front');assert.equal(strafe.clip,'combat:rifle:walk_right');
assert.equal(at(gaited,[.1,0,0],{mode:'crouch',fromMode:null,changeClock:null,rate:60}).clip,'crouch:rifle:walk_front');
// Distance-driven phase uses the walk stride below the walk speed (3 m in 10 s at 0.3 m/s).
const positions=[],aims=[[0,0,0,1,0,0]];for(let t=0;t<=600;t+=6)positions.push([t,0,0,.3*t/60,0,0,0,0]);
const track={positions,aims},walkCycles=elite.recordedEliteGaitCycles(track,gaited,600),runCycles=elite.recordedEliteGaitCycles(track,plain,600);
assert.ok(Math.abs(walkCycles-3/gaited.clips.walkFront.gait.strideMeters)<1e-6&&Math.abs(runCycles-3/plain.clips.moveFront.sourceStrideMeters)<1e-6,`cycles ${walkCycles} / ${runCycles}`);
console.log('Elite body actions and gait passed:',JSON.stringify({clips:Object.keys(bundle.clips).length,throw:state,walk:slow.clip,cycles:{walk:+walkCycles.toFixed(3),run:+runCycles.toFixed(3)}}));
