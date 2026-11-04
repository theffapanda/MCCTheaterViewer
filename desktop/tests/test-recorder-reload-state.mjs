// Recorder magazine 0 busy flag (recorder-fire-simulation.js ammoAt().reloading), the input that clears the
// CHUD weapon flash "ammo loaded low" (halo3.dll 0x1802CD8E8: bit 0 when chdt +0xC threshold >= loaded and
// 0x180366354 reports weapon +0x230 state 1..6). Accepted reload records give the state; without one the
// magazine has stayed idle. After a finish (state 5) the gate 0x180364D4C (trigger state bytes +0x218/+0x224
// idle, weapon state +0x17C <= 2) moves it to 6 for max(chamber ticks, 1) and then 0; the gate is unresolved
// (null) while a trigger is unsimulated or the weapon object graph can hold +0x17C. A possibly accepted reload
// press without a record and per-shot chambering magazines are unresolved too. The comparison against the
// Cyberdyne 6eef7f40 native recording is test-recorder-reload-recording.mjs.
// Usage: node desktop/tests/test-recorder-reload-state.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {createRecorderFireSimulation} from '../web/slice/recorder-fire-simulation.js';

const here=path.dirname(fileURLToPath(import.meta.url));
const barrel={flags:0,roundsPerSecond:[10,10],shotsPerFire:[1,1],fireRecoveryTime:.1,softRecoveryFraction:0,magazine:0,roundsPerShot:1,minimumRoundsLoaded:0,runtimeRateOfFireAcceleration:1,runtimeRateOfFireDeceleration:1,heatGeneratedPerRound:0,ageGeneratedPerRound:0};
const trigger={flags:0,input:0,behavior:0,primaryBarrel:0,secondaryBarrel:-1,autofireTime:0,autofireThrow:0,secondaryAction:0,primaryAction:0,chargingTime:0,chargedTime:0,overchargedAction:0,cancelledTriggerThrow:0,spewTime:0,chargedDrainRate:0,lockOnHoldTime:0};
// Charge trigger (0x180360A06): held -> charging (1) -> charged (2), released -> discharge to idle (0x18036781C).
const charge={...trigger,behavior:3,chargingTime:.1,chargedTime:1};
// Weapon object graphs (weapon-state.json graphs, objectGraph.animationGraph): one any/any/any action per [label, frames].
const graph=(tagIndex,entries)=>({tagIndex,tag:'g'+tagIndex,parentAnimationGraph:null,inheritance:[],
 modes:[{id:210,label:'any',classes:[{id:210,label:'any',types:[{id:210,label:'any',actions:entries.map(([label],i)=>({id:i,label,graphIndex:-1,animation:i})),overlays:[],transitions:[],deathAndDamage:[]}]}]}],
 animations:entries.map(([,frameCount],i)=>({index:i,frameCount}))});
const graphs={20:graph(20,[['idle',1]]),21:graph(21,[['fire_1',5]]),22:graph(22,[['idle',5]])};
const objectGraphs={idle1:{animationGraph:{tagIndex:20}},fire5:{animationGraph:{tagIndex:21}},idle5:{animationGraph:{tagIndex:22}},none:{animationGraph:null},absent:undefined};
const weaponState=(flags=0,{chamberTime=0,objectGraph='idle1',triggers=[trigger]}={})=>{const magazines=[{flags,roundsLoadedMaximum:12,roundsReloaded:12,chamberTime}];
 const w={weaponTypeValue:0,magazines,fire:{flags:0,weaponType:0,trackingType:0,ageRateOfFirePenalty:0,magazines,triggers,barrels:[barrel]}};if(objectGraphs[objectGraph])w.objectGraph=objectGraphs[objectGraph];
 return {schema:'mcc-weapon-state-assets/v1',sourceMapHash:'map',weapons:{10:w},graphs};};
// 300 ticks; `press` = ticks whose action flags hold bit 12 (reload), `held` = [from, to) with control bit 19 (hand 0
// input 0 down), `rows` = extra inventory rows (weapon 11 in slot 1).
function film({loaded=5,press=[],held=null,rows=[]}={}){
 const weapons={0:{tagIndex:10,loaded,reserve:30,age:0},1:{tagIndex:11,loaded:3,reserve:0,age:0}};
 const track={id:'t',lifetime:'life',slot:7,datum:12,start:[0,0],end:[300,0],inventory:[{key:[0,0],primary:0,secondary:-1,grenades:[0,0,0,0],weapons},...rows.map(([tick,primary])=>({key:[tick,0],primary,secondary:-1,grenades:[0,0,0,0],weapons}))]};
 const frames=Array.from({length:300},(_,tick)=>({key:[tick,0],update:tick+1,actions:[{player:7,controls:held&&tick>=held[0]&&tick<held[1]?2**19:0,actionFlags:press.includes(tick)?0x1000:0,triggers:[0,0],grenade:0}]}));
 return {map:{sha256:'map'},rate:{value:60},lastClock:299,tracks:[track],shots:[],events:[],playerInputFrames:frames};
}
// Stub of the native-weapon-magazine-state.js producer: one primary-hand record (start, finish, optional cancel or
// post-finish reset); stateAt reads null and 'unresolved' past the finish, as the producer does (CHAMBER_GATE).
function magazine(record){
 return {localRequests:{unmatched:[]},
  recordAt:(trackId,hand,tick)=>record&&trackId==='t'&&hand==='primary'&&tick>=record.tick?record:null,
  stateAt:(trackId,hand,tick,out={value:{}})=>{const r=record;out.source='native-derived';let state=null;
   if(r&&tick>=r.tick){if(r.cancel&&tick>=r.cancel.tick)state=0;else if(tick<r.finishTick)state=r.state;else if(tick===r.finishTick)state=r.state===1?5:4;
    else if(r.reset&&tick>=r.reset.tick)state=0;else out.source='unresolved';}
   out.value.state=state;return out;}};
}
const reloading=(sim,tick,slot=0)=>sim.ammoAt('t',slot,tick)?.reloading;
const at=(sim,ticks,slot)=>ticks.map(t=>reloading(sim,t,slot));
const record={tick:100,slot:0,weaponTagIndex:10,finishTick:160,cancel:null,state:1};
const run=(options={},filmOptions={},rec=record,flags=0)=>createRecorderFireSimulation(film(filmOptions),{weaponState:weaponState(flags,options),magazineState:magazine(rec),localSlots:[7]});

let sim=createRecorderFireSimulation(film(),{weaponState:weaponState(),magazineState:magazine(null),localSlots:[7]});
assert.equal(sim.reason,null);
assert.equal(sim.ammoAt('t',0,20).loaded,5);
assert.equal(reloading(sim,20),false,'no reload record: magazine stayed idle (zero fill, 0x18036A394 the only writer)');

// Post-finish: 5 at the finish F, the gate passes at F+1 (triggers idle, one-frame object graph) -> 6, chamber time 0 -> 0 at F+2.
sim=run();
assert.deepEqual(at(sim,[99,100,159,160,161,162,200]),[false,true,true,true,true,false,false],'record: busy through 5 (F) and 6 (F+1), idle from F+2');
// Chamber time def +0x18 = 0.05 s: 0x1800F3A88 -> 3 ticks of state 6 (F+1..F+3), idle at F+4.
sim=run({chamberTime:.05});
assert.deepEqual(at(sim,[161,163,164]),[true,true,false],'state 6 lasts the chamber ticks');
// Object graphs that cannot hold +0x17C past one animation step: fire_1 only (sniper rifle), or no graph at all.
for(const objectGraph of ['fire5','none'])assert.deepEqual(at(run({objectGraph}),[161,162]),[true,false],'gate passes with object graph '+objectGraph);
// A multi-frame non-fire animation (smg dual idle) or a missing objectGraph export leaves +0x17C, so the gate, unknown.
for(const objectGraph of ['idle5','absent'])assert.deepEqual(at(run({objectGraph}),[160,161,162,250]),[true,null,null,null],'unknown +0x17C with object graph '+objectGraph);
// A trigger the simulation does not run (input 1 untraced) leaves +0x218 unknown.
assert.deepEqual(at(run({triggers:[{...trigger,input:1}]}),[160,161,200]),[true,null,null],'unsimulated trigger: unknown gate');
// Charge trigger held over the finish: +0x218 charging/charged fails the gate, so 5 holds; released at 180 (discharge to
// idle in the 180 trigger loop) -> the 181 magazine update passes -> 6, then 0 at 182.
sim=run({triggers:[charge]},{held:[150,180]});
assert.equal(sim.weaponInputsAt('t',0,170,10).triggers[0].state,2,'charged at 170');assert.equal(sim.weaponInputsAt('t',0,180,10).triggers[0].state,0,'idle after the release');
assert.deepEqual(at(sim,[161,175,180,181,182]),[true,true,true,true,false],'trigger not idle: state 5 until the gate passes');
// Switch-away after the finish (0x1803AF9C0 -> 0x180363FCC resets every magazine): idle when back in hand, even after an unknown gate.
sim=run({objectGraph:'idle5'},{rows:[[170,1],[190,0]]});
assert.deepEqual(at(sim,[165,175,190,250]),[null,null,false,false],'switch-away reset after the finish');
// Post-finish reset by an interrupt (stateAt 0) and a stage 2/3 record (finish state 4, continuation 0x18035F040 not modelled).
assert.deepEqual(at(run({objectGraph:'idle5'},{},{...record,reset:{tick:165}}),[164,165]),[null,false],'reset after the finish');
assert.deepEqual(at(run({},{},{...record,state:2}),[160,161,200]),[true,null,null],'stage 2/3 finish (state 4): unresolved');

sim=run({},{},{...record,cancel:{tick:130}});
assert.deepEqual(at(sim,[129,130,200]),[true,false,false],'cancelled record (0x180363FCC): idle from the cancel');

sim=run({},{press:[50]});
assert.deepEqual(at(sim,[49,50,99,100,159]),[false,null,null,true,true],'reload press without a record (loaded < maximum, inventory > 0): unresolved until the next accepted start');

sim=run({},{press:[150]},{...record,cancel:{tick:130}});
assert.deepEqual(at(sim,[140,150,200]),[false,null,null],'press after a cancelled record: unresolved');

sim=createRecorderFireSimulation(film({loaded:12,press:[50]}),{weaponState:weaponState(),magazineState:magazine(null),localSlots:[7]});
assert.equal(reloading(sim,80),false,'press with a full magazine: 0x180365EE4 refuses (loaded >= def +0xA)');

sim=run({},{},{...record,slot:1});
assert.equal(reloading(sim,120),false,'a record of another weapon slot does not apply');

sim=createRecorderFireSimulation(film(),{weaponState:weaponState(2),magazineState:magazine(null),localSlots:[7]});
assert.equal(reloading(sim,20),null,'magazine flags bit 1 (fire 0x180366CCB -> state 5 per shot): unresolved');

sim=createRecorderFireSimulation(film(),{weaponState:weaponState(),magazineState:null,localSlots:[7]});
assert.equal(reloading(sim,20),null,'no magazine producer: unresolved');

// animated-beta.js carries the flag into the frame ammo sample (FirstPersonHud.draw) and the actor weapons.
const beta=fs.readFileSync(path.join(here,'..','web','animated-beta.js'),'utf8');
assert(beta.includes('reloading:weaponProfile?predictedAmmo?.reloading??null:null}]}'),'frame.ammo sample carries reloading');
assert(beta.includes('ammoSource:predicted.source,reloading:predicted.reloading}'),'actor weapons carry reloading');
console.log('Recorder reload state: idle without records, record and post-finish states (gate, chamber time, object graphs, triggers, switch reset), cancels, unmatched presses, chambering magazines and wiring checked.');
