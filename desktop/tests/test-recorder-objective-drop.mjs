// Recorder trigger with an objective item in hand (recorder-fire-simulation.js dropDraw): the flag has no
// barrels, so the press only drops it (E7EFC 0x1800E899D -> 0x1800EAD68). The weapon drawn when the replicated
// drop empties the hand loads +0x17E from its ready animation (0x180362598 -> 0x1802C1CAC mode 1), so a trigger
// still held from the drop fires nothing until that ends. An ordinary switch keeps its old behaviour, and the
// grenade button with the objective is refused (0x1803B1BBE bit 3) instead of starting a throw.
// Usage: node desktop/tests/test-recorder-objective-drop.mjs
import assert from 'node:assert/strict';
import {createRecorderFireSimulation} from '../web/slice/recorder-fire-simulation.js';

const RIFLE=11,FLAG=10,READY_FRAMES=19,READY_TICKS=38,PICKUP=20;
const barrel={flags:0,roundsPerSecond:[10,10],shotsPerFire:[1,1],fireRecoveryTime:.1,softRecoveryFraction:0,magazine:-1,roundsPerShot:1,minimumRoundsLoaded:0,runtimeRateOfFireAcceleration:1,runtimeRateOfFireDeceleration:1,heatGeneratedPerRound:0,ageGeneratedPerRound:0};
const trigger=primaryBarrel=>({flags:0,input:0,behavior:0,primaryBarrel,secondaryBarrel:-1,autofireTime:0,autofireThrow:0,secondaryAction:0,primaryAction:0,chargingTime:0,chargedTime:0,overchargedAction:0,cancelledTriggerThrow:0,spewTime:0,chargedDrainRate:0,lockOnHoldTime:0});
// First-person graph with one 'ready' action (any/any/any), found by the 0x18022E28C action search.
const graph={tagIndex:50,modes:[{label:'any',classes:[{label:'any',types:[{label:'any',overlays:[],actions:[{label:'ready',animation:0,graphIndex:-1}]}]}]}],animations:[{frameCount:READY_FRAMES,frameEvents:[]}]};
const weaponState={schema:'mcc-weapon-state-assets/v1',sourceMapHash:'map',graphs:{50:graph},weapons:{
 // H3EK objects\weapons\multiplayer\flag\flag.weapon: flags 11 (bits 0, 1, 3), one spew trigger, no barrels.
 [FLAG]:{weaponTypeValue:0,firstPerson:[{animations:{tagIndex:50}}],fire:{flags:11,weaponType:0,trackingType:0,ageRateOfFirePenalty:0,magazines:[],triggers:[trigger(-1)],barrels:[]}},
 [RIFLE]:{weaponTypeValue:0,firstPerson:[{animations:{tagIndex:50}}],fire:{flags:0,weaponType:0,trackingType:0,ageRateOfFirePenalty:0,magazines:[],triggers:[trigger(0)],barrels:[barrel]}}}};
const rifle={tagIndex:RIFLE,loaded:0,reserve:0,age:0},flag={tagIndex:FLAG,loaded:0,reserve:0,age:0};
// The rifle fires a burst (ticks 5..8), the flag is picked up into slot 2 at PICKUP, and the trigger is held
// over [press, release). The replicated row at `change` either drops the flag (slot 2 empty) or switches back
// to the rifle while keeping the flag.
function film({press,release,change,keep=false,grenadeAt=null}){
 const inventory=[{key:[0,0],primary:0,secondary:-1,grenades:[2,0,0,0],weapons:{0:rifle}},
  {key:[PICKUP,0],primary:2,secondary:-1,grenades:[2,0,0,0],weapons:{0:rifle,2:flag}},
  {key:[change,0],primary:0,secondary:-1,grenades:[2,0,0,0],weapons:keep?{0:rifle,2:flag}:{0:rifle}}];
 const track={id:'t',lifetime:'life',slot:7,datum:12,start:[0,0],end:[200,0],inventory};
 const down=tick=>tick>=5&&tick<9||tick>=press&&tick<release;
 const frames=Array.from({length:200},(_,tick)=>({key:[tick,0],update:tick+1,actions:[{player:7,triggers:[0,0],grenade:0,
  controls:(down(tick)?2**19:0)+(grenadeAt!==null&&tick>=grenadeAt&&tick<grenadeAt+4?2**29:0)}]}));
 return {map:{sha256:'map'},rate:{value:60},lastClock:199,tracks:[track],shots:[],events:[],playerInputFrames:frames};
}
const run=options=>createRecorderFireSimulation(film(options),{weaponState,localSlots:[7]});
const shotTicks=sim=>sim.shotsFor('t').filter(s=>!s.empty&&s.clock>=PICKUP).map(s=>s.clock);

// Flag juggling as recorded on Standoff (bffc84a3, slot 6): press, replicated drop 4 ticks later, release
// 3 ticks after that. Native fires nothing; before the fix the rifle fired in the drop tick.
const juggle=run({press:30,release:37,change:34});
assert.equal(juggle.reason,null);
assert.ok(juggle.shotsFor('t').some(s=>!s.empty&&s.clock<PICKUP),'the rifle fires before the pickup');
assert.deepEqual(juggle.tracks.get('t').draws,[{tick:34,hand:0,slot:0,weaponTagIndex:RIFLE,droppedSlot:2,droppedTagIndex:FLAG,busyTicks:READY_TICKS}]);
assert.deepEqual(shotTicks(juggle),[],'the press that drops the flag fires nothing');
// Trigger held through the ready: +0x17E counts down in the weapon update before the busy read
// (0x18035FF84 -> 0x180360004), so the first shot is in tick draw + ready - 1.
const held=shotTicks(run({press:30,release:200,change:34}));
assert.equal(held[0],34+READY_TICKS-1,'first shot once the ready animation ends: '+held.slice(0,3));
// An ordinary switch (the flag stays in the inventory) is not a drop: no draw record, firing as before.
const switched=run({press:30,release:200,change:34,keep:true});
assert.deepEqual(switched.tracks.get('t').draws,[]);
assert.equal(shotTicks(switched)[0],34,'a kept-weapon switch keeps the replicated-row timing');
// Grenade button with the flag in hand: bit 3 "prevents grenade throwing" refuses the throw start, so the
// rifle drawn after the drop is held only by its ready animation.
const grenade=run({press:200,release:200,change:34,grenadeAt:30});
assert.deepEqual(grenade.tracks.get('t').throws,[],'no throw with the objective in hand');
console.log('Recorder objective drop:',JSON.stringify({readyTicks:READY_TICKS,juggleShots:shotTicks(juggle).length,heldFirstShot:held[0],switchFirstShot:shotTicks(switched)[0],grenadeThrows:grenade.tracks.get('t').throws.length}));
