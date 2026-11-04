// Recorder grenade throws keep the weapon busy (recorder-fire-simulation.js recorderThrowBusy): a trigger
// held through the throw fires up to the request tick, then not again until the authored throw (38 frames)
// ends. Usage: node desktop/tests/test-recorder-throw-busy.mjs
import assert from 'node:assert/strict';
import {createRecorderFireSimulation} from '../web/slice/recorder-fire-simulation.js';

const barrel={flags:0,roundsPerSecond:[10,10],shotsPerFire:[1,1],fireRecoveryTime:.1,softRecoveryFraction:0,magazine:-1,roundsPerShot:1,minimumRoundsLoaded:0,runtimeRateOfFireAcceleration:1,runtimeRateOfFireDeceleration:1,heatGeneratedPerRound:0,ageGeneratedPerRound:0};
const trigger={flags:0,input:0,behavior:0,primaryBarrel:0,secondaryBarrel:-1,autofireTime:0,autofireThrow:0,secondaryAction:0,primaryAction:0,chargingTime:0,chargedTime:0,overchargedAction:0,cancelledTriggerThrow:0,spewTime:0,chargedDrainRate:0,lockOnHoldTime:0};
const weaponState={schema:'mcc-weapon-state-assets/v1',sourceMapHash:'map',weapons:{10:{weaponTypeValue:0,fire:{flags:0,weaponType:0,trackingType:0,ageRateOfFirePenalty:0,magazines:[],triggers:[trigger],barrels:[barrel]}}}};
// Fire held for 200 ticks; the throw button is held from tick 30 for 8 ticks.
function film(grenades){
 const track={id:'t',lifetime:'life',slot:7,datum:12,start:[0,0],end:[200,0],inventory:[{key:[0,0],primary:0,secondary:-1,grenades,weapons:{0:{tagIndex:10,loaded:0,reserve:0,age:0}}}]};
 const frames=Array.from({length:200},(_,tick)=>({key:[tick,0],update:tick+1,actions:[{player:7,controls:2**19+(tick>=30&&tick<38?2**29:0),triggers:[31,0],grenade:0}]}));
 return {map:{sha256:'map'},rate:{value:60},lastClock:199,tracks:[track],shots:[],events:[],playerInputFrames:frames};
}
const shotTicks=sim=>sim.shotsFor('t').filter(s=>!s.empty).map(s=>s.clock);
const thrown=createRecorderFireSimulation(film([2,0,0,0]),{weaponState,localSlots:[7]});
assert.equal(thrown.reason,null);
assert.deepEqual(thrown.tracks.get('t').throws,[{tick:30,busyUntil:106,grenadeType:0}]);
const shots=shotTicks(thrown);
assert.ok(shots.some(t=>t<30),'the held trigger fires before the throw');
assert.deepEqual(shots.filter(t=>t>30&&t<=106),[],'no shots while the throw uses the weapon channel');
assert.ok(shots.some(t=>t>106&&t<=115),'the held trigger fires again once the throw ends: '+shots.filter(t=>t>106).slice(0,3));
// Without a grenade the request is refused and the weapon keeps firing.
const refused=createRecorderFireSimulation(film([0,0,0,0]),{weaponState,localSlots:[7]});
assert.deepEqual(refused.tracks.get('t').throws,[]);
assert.ok(shotTicks(refused).some(t=>t>30&&t<=106),'a refused throw does not hold the weapon');
console.log('Recorder throw busy:',JSON.stringify({beforeThrow:shots.filter(t=>t<=30).length,resumedAt:shots.find(t=>t>106),refusedDuringThrow:shotTicks(refused).filter(t=>t>30&&t<=106).length}));
