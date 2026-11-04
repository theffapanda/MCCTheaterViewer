import assert from 'node:assert/strict';
import {createShieldTimeline,shieldRenderInput} from '../web/slice/shield-state.js';

// Pinned Icebox: shuba28's Sentinel Beam hit and zero-vitality update are
// separate ordered events on tick 459. Film/map hashes and exact keys are
// recorded in .local-smoke/shield-film-trace/README.md.
const track={id:3,datum:'ea92011f',lifetime:'ea92011f@10:320',start:[10,320],end:[475,7205],
 vitality:[{key:[457,6937],shield:{value:0.031496062874794006}},
  {key:[459,6967],shield:{value:0}}]};
const hit={datum:track.datum,key:[459,6962],shield:0.0476190485060215,body:0.062745101749897,
 forceShieldImpact:true,sourceBit:2333296};
const replay={rate:{value:60,verified:true},tracks:[track],events:[],combat:{damageEvents:[hit]}};
const timeline=createShieldTimeline(replay);
const at=(clock,order=Infinity)=>{
 const state=timeline.sample(track,clock,order);
 return shieldRenderInput(state,track,clock,order,clock/60);
};
assert.equal(at(459,6961).shieldDamage,0);
assert.equal(at(459,6962).shieldDamage,1,'recorded forced hit raises native-derived impact accumulator');
assert.equal(at(459,6966).breaking,false);
const breakFrame=at(459,6967);
assert.equal(breakFrame.breakImpactFrame,true,'the shell survives the ordered vitality break');
assert.equal(breakFrame.shieldDamage,1,'break frame shows the forced full impact');
assert.equal(at(460).shieldDamage,0,'depleted shield clears the impact on the next tick');
assert.equal(at(460).breakImpactFrame,false);
assert.deepEqual(at(459,6967),breakFrame,'reverse seek reconstructs the same break');

// A zero-SP body hit without the native forced-impact flag must never gain a
// break shell solely because the vitality crossed zero.
const plain={...replay,combat:{damageEvents:[{...hit,shield:0,body:0.3,forceShieldImpact:false}]}};
const plainTimeline=createShieldTimeline(plain);
const plainState=plainTimeline.sample(track,459,6967);
assert.equal(shieldRenderInput(plainState,track,459,6967,459/60).shieldDamage,0);
console.log('Recorded shield break pulse, next-tick clearing, and zero-SP guard passed.');
