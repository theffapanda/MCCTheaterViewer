import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DamageResponsePlayback,sampleDamageResponse,decodePlayerEffectTables} from '../web/slice/damage-response.js';
import {LocalProjectiles} from '../web/slice/local-projectiles.js';
import {playerTimeline} from '../web/slice/player-timeline.js';

const tables=decodePlayerEffectTables(JSON.parse(fs.readFileSync(new URL('../web/slice/assets/player-effect-tables.json',import.meta.url))));
const starts=[{key:[10,1],tick:10,response:'fixture',scale:1,shakeScale:1,flashes:false,direction:[1,0,0],facing:null,cls:{
 motionBlur:{duration:0,priority:0,fade:0,capScale:0,effectScale:0,centerFalloffScale:0},
 cameraImpulse:{duration:0,jitter:[0,0]},
 cameraShake:{duration:1,falloff:0,wobbleFunction:0,wobblePeriod:1,wobbleWeight:0,randomTranslation:.05,randomRotation:.03},
}}];
const input={starts,clock:10,order:Infinity,rate:60,table:null,tables,rng:{seed:1234}},playback=new DamageResponsePlayback();
assert.equal(playback.sample(input,1).dt,0);
input.clock=10.5;
const advanced=playback.sample(input,1),seed=input.rng.seed;
assert.equal(advanced.dt,.5/60);
assert.notDeepEqual(advanced.sample.matrix,sampleDamageResponse({...input,dt:0}).matrix,'regression reproduced: zero-dt redraw used to remove shake');
for(let i=0;i<20;i++)assert.equal(playback.sample(input,1),advanced,'redraw retains exactly the presented camera response');
assert.equal(input.rng.seed,seed,'redraw consumes no random draws');
input.clock=11;assert.equal(playback.sample(input,1).dt,.5/60);assert.notEqual(input.rng.seed,seed,'advancing playback generates the next shake');
input.clock=500;assert.equal(playback.sample(input,2).dt,0,'forward seek resets frame time');
input.clock=10.5;assert.equal(playback.sample(input,2).dt,0,'reverse seek resets frame time');
const replaced=playback.sample({...input,starts:[...starts]},2);assert.equal(replaced.dt,0,'new victim/effect source resets history');
assert.notEqual(playback.sample({...input,order:0},2),replaced,'event order is part of frame identity');

const plasma='objects\\weapons\\pistol\\plasma_pistol\\bolt',brute='objects\\weapons\\support_high\\brute_shot\\grenade';
const barrel=(projectile,tag,flags='')=>({projectile,projectileTagIndex:tag,initialVelocity:6,finalVelocity:6,maximumRange:2,airGravityScale:0,instantaneous:false,flags:{Halo3:flags}});
const assets={weapons:{plasma:{weaponTagIndex:10,barrels:[barrel(plasma,100),barrel(plasma+'-charged',101,'TracksFiredProjectile')]},brute:{weaponTagIndex:20,barrels:[barrel(brute,200)]}},projectiles:{}};
const track={id:3,lifetime:30,slot:0,start:[0,0],end:[200,0],inventory:[
 {key:[1,0],primary:0,weapons:[{tagIndex:20,loaded:6}]},
 {key:[30,0],primary:0,weapons:[{tagIndex:20,loaded:5}]},
]};
const replay={tracks:[track],shots:[],projectiles:[]},original=JSON.stringify(replay);
const local=new LocalProjectiles(replay,assets,()=>null,()=>null,new Set([100,101]));
assert.equal(local.shots.length,1,'inventory fallback remains available without accepted recorder shots');
const shot=(clock,tag=10,barrel=0)=>({clock,order:2,lifetime:30,weaponTagIndex:tag,barrel,origin:[1,2,3],direction:[1,0,0]});
const shots=[shot(10),shot(12,20),shot(14,10,1),{...shot(15),empty:true}];
local.setShotInputs(shots,{resolves:(id,tag)=>id===3&&tag===20});
assert.equal(local.shots.length,2,'shared plasma/brute shots render; tracked charged shots and empty fires do not fabricate tracks');
assert.deepEqual(local.shots.map(s=>s.key[0]),[10,12],'delayed ammo echo cannot create a duplicate');
assert.equal(local.at(9).tracks.length,0,'no future projectiles');
assert.equal(local.at(10,1).tracks.length,0,'fire order is respected');
const at=local.at(10,2);assert.equal(at.tracks.length,1,'accepted ray works even without a sampled biped pose');
assert.deepEqual(at.tracks[0].positions[0].slice(3,6),[1,2,3]);
assert.deepEqual(at.tracks[0].positions[1].slice(3,6),[1.1,2,3]);
assert.equal(local.at(10,2).tracks[0],at.tracks[0],'unchanged timeline reuses trajectories');
local.setShotInputs([{...shots[0],origin:[5,6,7]}]);
assert.equal(local.cache.size,0,'new fire inputs invalidate old paths');
assert.deepEqual(local.at(10).tracks[0].positions[0].slice(3,6),[5,6,7]);
local.setShotInputs([{...shot(10),weaponSlot:0,recorderFire:true},{...shot(10),weaponSlot:1,recorderFire:true,origin:[2,2,3]}]);
const dual=local.at(10).tracks;
assert.equal(dual.length,2);assert.notEqual(dual[0].datum,dual[1].datum,'simultaneous dual-hand shots own distinct projectile instances');
assert.match(dual[0].provenance,/recorder-fire-simulation/);
replay.projectiles=[{ownerSlot:0,tagIndex:100,start:[10,1]}];
local.setShotInputs([shots[0]]);assert.equal(local.shots.filter(s=>s.barrel.projectileTagIndex===100).length,0,'recorded projectile takes precedence');
replay.projectiles=[];assert.equal(JSON.stringify(replay),original,'decoded replay remains unchanged');
const commanded={...replay,shots:[{...shot(10),direction:null}],playerInputFrames:[
 {key:[10,1],actions:[{player:0,yaw:2048,pitch:2048}]},
 {key:[10,3],actions:[{player:0,yaw:4096,pitch:2048}]}
]};
const commandPaths=new LocalProjectiles(commanded,assets,()=>({position:[0,0,0],aim:{direction:[1,0,0]}}),()=>null,new Set([100]));
const forward=commandPaths.at(10).tracks[0].orientations[0].forward;
const expected=playerTimeline(commanded.playerInputFrames,track).frame(10,2).direction;
assert.ok(forward.every((v,i)=>Math.abs(v-expected[i])<1e-12),'missing ray uses the firing command, not a later turn or replicated aim');
commandPaths.setShotInputs([shot(10)]);
assert.deepEqual(commandPaths.at(10).tracks[0].orientations[0].forward,[1,0,0],'recorded shot ray still overrides control facing');
console.log('Playback continuation: repeat-frame camera stability, seek isolation, shared projectile timeline, delayed-echo deduplication and recorded-track precedence passed.');
