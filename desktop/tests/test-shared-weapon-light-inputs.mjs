import assert from 'node:assert/strict';
import fs from 'node:fs';
import {recordedFiringInputs,weaponSlotForShot,weaponLightingImports} from '../web/slice/shared-firing-inputs.js';
import {createNativeWeaponHeatState} from '../web/slice/native-weapon-heat-state.js';
import {createRecorderFireSimulation} from '../web/slice/recorder-fire-simulation.js';

const heat={recoveryThreshold:.2,overheatedThreshold:1,lossPerSecond:.12,overheatedLossPerSecond:.2,ageHeatRecoveryPenalty:0,barrels:[{heatGeneratedPerRound:.2}]};
const barrel={flags:0,roundsPerSecond:[10,10],shotsPerFire:[1,1],fireRecoveryTime:.1,softRecoveryFraction:0,magazine:-1,roundsPerShot:1,minimumRoundsLoaded:0,runtimeRateOfFireAcceleration:1,runtimeRateOfFireDeceleration:1,heatGeneratedPerRound:.2,ageGeneratedPerRound:.01};
const trigger={flags:0,input:0,behavior:0,primaryBarrel:0,secondaryBarrel:-1,autofireTime:0,autofireThrow:0,secondaryAction:0,primaryAction:0,chargingTime:0,chargedTime:0,overchargedAction:0,cancelledTriggerThrow:0,spewTime:0,chargedDrainRate:0,lockOnHoldTime:0};
const weaponState={schema:'mcc-weapon-state-assets/v1',sourceMapHash:'map',weapons:{10:{heat,weaponTypeValue:0,fire:{flags:0,weaponType:0,trackingType:0,ageRateOfFirePenalty:0,magazines:[],triggers:[trigger],barrels:[barrel]}}}};
const track={id:'t',lifetime:'life',slot:7,datum:12,start:[0,0],end:[31,0],inventory:[{key:[0,0],primary:0,secondary:1,weapons:{0:{tagIndex:10,loaded:0,reserve:0,age:0},1:{tagIndex:10,loaded:0,reserve:0,age:0}}}]};
const shot={clock:10,order:2,sourceBit:100,lifetime:'life',slot:7,weaponTagIndex:10,barrel:0};
const replay={map:{sha256:'map'},rate:{value:60},lastClock:30,tracks:[track],shots:[shot],events:[{type:14,clock:10,order:2,sourceBit:100,payload:{weaponSlotPlusOne:2}}]};
assert.equal(recordedFiringInputs(replay)[0].weaponSlot,1,'legacy decoded shots retain the event weapon slot');
assert.equal(weaponSlotForShot(shot,track),null,'same-tag dual hands cannot be inferred from tag or player slot');
assert.equal(weaponSlotForShot({...shot,weaponSlot:0},track),0);
const extra=[{...shot,clock:12,weaponSlot:0,recorderFire:true},{...shot,clock:13,weaponSlot:0,empty:true}];
const h=createNativeWeaponHeatState(replay,{weaponState,extraShots:extra});
assert.ok(Math.abs(h.heatAt('life',10,12,1).heat-.196)<1e-6);
assert.ok(Math.abs(h.heatAt('life',10,12,0).heat-.2)<1e-6);
assert.ok(Math.abs(h.heatAt('life',10,13,0).heat-.198)<1e-6,'empty fire does not heat a gun');
assert.equal(h.heatAt('life',10,12).heat,null,'legacy no-slot lookup refuses to merge heat');

const localReplay={...replay,shots:[],events:[],playerInputFrames:[{key:[0,0],actions:[{player:7,controls:2**19,triggers:[31,0]}]},{key:[4,0],actions:[{player:7,controls:2**24,triggers:[0,31]}]},{key:[8,0],actions:[{player:7,controls:0,triggers:[0,0]}]}]};
const sim=createRecorderFireSimulation(localReplay,{weaponState,localSlots:[7]});
assert.equal(sim.reason,null);assert.equal(sim.unresolved.size,0);
assert.ok(sim.shots.some(s=>s.weaponSlot===0)&&sim.shots.some(s=>s.weaponSlot===1),'recorded controls fire each hand');
const right=sim.weaponInputsAt('t',0,2,10),left=sim.weaponInputsAt('t',1,2,10);
assert.ok(right.heat>0);assert.equal(left.heat,0,'idle twin does not inherit the other gun heat');
assert.equal(sim.weaponInputsAt('t',0,2,11),null,'replacement tag cannot inherit state');
assert.equal(sim.weaponInputsAt('t',0,31,10),null,'state ends with lifetime');
assert.deepEqual(sim.weaponInputsAt('t',0,2,10),right,'backward sampling does not retain later heat');
const chargeState=structuredClone(weaponState);chargeState.weapons[10].fire.triggers[0]={...trigger,behavior:3,chargingTime:.8};
const remoteReplay={...localReplay,playerInputFrames:[{key:[0,0],actions:[{player:7,controls:2**26,triggers:[0,0]}]}]};
const remote=createRecorderFireSimulation(remoteReplay,{weaponState:chargeState,localSlots:[],remoteCharge:true});
assert.equal(remote.reason,null);assert.equal(remote.shots.length,0,'remote charge never creates duplicate shots');
assert.ok(remote.weaponInputsAt('t',1,12,10).triggers[0].fraction>0,'left-hand remote charge follows its recorded flag');
assert.equal(remote.weaponInputsAt('t',0,12,10).triggers[0].fraction,0);assert.equal(remote.weaponInputsAt('t',1,12,10).heat,null,'remote trigger-only simulation cannot supply fabricated heat');
const imports=weaponLightingImports({heat:.3,age:.1,triggers:[{fraction:.75},{fraction:.25}]});
assert.equal(imports.get('primary_charged'),.75);assert.equal(imports.get('secondary_charged'),.25);assert.equal(weaponLightingImports({heat:null}).has('heat'),false);
assert.equal(imports.get('electrical_power'),1);
// Execute the production preparation method without loading the browser's
// rendering stack. A right-hand event must not suppress a missing left shot.
const overlaySource=fs.readFileSync(new URL('../web/slice/replay-overlays.js',import.meta.url),'utf8');
const method=overlaySource.slice(overlaySource.indexOf(' prepareShots('),overlaySource.indexOf(' // Fire-tick eye'));
const Prepare=Function('recordedFiringInputs','weaponSlotForShot','return class {'+method+'}')(recordedFiringInputs,weaponSlotForShot);
const savedWindow=globalThis.window;
globalThis.window={HaloPrototype:{nativeShotOrigins:false},parent:{HaloPlayback:{sampleTrack:()=>({position:[0,0,0],aim:{direction:[1,0,0]}})}}};
try{
 const initial={...track.inventory[0],weapons:{0:{tagIndex:10,loaded:10},1:{tagIndex:10,loaded:10}}},next={...initial,key:[10,4],weapons:{0:{tagIndex:10,loaded:9},1:{tagIndex:10,loaded:9}}};
 const dualReplay={...replay,shots:[{...shot,weaponSlot:0}],tracks:[{...track,inventory:[initial,next]}]};
 const prepare=new Prepare();prepare.weaponTags={10:'smg'};
 prepare.prepareShots(dualReplay,{weapons:{smg:{weaponTagIndex:10,barrels:[{instantaneous:true,contrails:[{}]}]}}});
 assert.equal(prepare.shotInputs.length,2);assert.equal(prepare.shotInputs.filter(s=>s.inventoryDerived)[0].weaponSlot,1);
}finally{globalThis.window=savedWindow;}
console.log('Shared weapon inputs: decoded slot identity, dual-slot heat, recorder fire, seeks and lifetime gates passed.');
