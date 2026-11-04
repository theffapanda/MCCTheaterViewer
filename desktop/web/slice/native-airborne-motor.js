import {nativeJumpAttempt,nativeFallTransition,nativeLandingTransition} from './native-airborne-transition.js';
import {nativeAirbornePhaseInit} from './native-airborne-phase.js';

// B209D845... 3CF490. +20 is the motor's admission field, NOT its
// program at +0. Parent/seat admission invokes 5A7584 and must be supplied
// by that implementation; an unknown result must never become acceptance.
export function nativeJumpAdmission({motorField20,physicsMode,parentDatum},parentAdmission){
 if(![motorField20,physicsMode,parentDatum].every(Number.isInteger))throw Error('Native jump admission context required');
 if(motorField20===1||physicsMode===6)return false;
 if(parentDatum===-1||parentDatum===0xffffffff)return true;
 if(typeof parentAdmission!=='function')throw Error('Native parent jump admission required');
 const accepted=parentAdmission();
 if(typeof accepted!=='boolean')throw Error('Native parent jump admission result required');
 return accepted;
}

// Transition callback only, AFTER native physics (3CFAE0 / 3D0B10).
// Counter updates before physics belong to grounded update 3CEF3C; jump-age
// processing belongs to unit update 37B6C8. Keeping this boundary explicit
// avoids advancing either counter twice or using the new contact one tick early.
export function nativeAirborneMotorDecision(state,input,{acceptJump}={}){
 if(![0,1].includes(state.program))throw Error('Grounded or airborne native program required');
 if(state.program===1){
  const landing=nativeLandingTransition(input);
  return {state:{...state},nextProgram:landing?.program??null,action:landing?.action??null,reason:landing?'landing':null};
 }
 const gate=nativeJumpAttempt({...input,jumpCounter:state.jumpCounter});
 const next={...state,jumpCounter:gate.nextCounter};
 if(gate.attempt){
  if(typeof acceptJump!=='function')throw Error('Native jump acceptance required');
  const accepted=acceptJump();
  if(typeof accepted!=='boolean')throw Error('Native jump acceptance result required');
  if(accepted)return {state:{...next,jumpCounter:0},jumpAge:gate.acceptedAge,nextProgram:1,action:null,reason:'jump'};
 }
 const falling=nativeFallTransition({...input,unsupportedTicks:state.unsupportedTicks});
 return {state:next,nextProgram:falling?1:null,action:null,reason:falling?'fall':null};
}

// Apply only when 3B358C actually switches programs. The phase slots overlap
// grounded storage: never carry an airborne phase across a grounded entry.
export function nativeAirborneMotorEntry(state,program,velocityZ){
 if(program===0)return {...state,program:0,unsupportedTicks:0,jumpCounter:127,motorField20:-1,airborne:null}; // 3CD690
 if(program===1)return {...state,program:1,airborne:nativeAirbornePhaseInit(velocityZ)}; // 3CFC60
 throw Error('Grounded or airborne native entry required');
}
