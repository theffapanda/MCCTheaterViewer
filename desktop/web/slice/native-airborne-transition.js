// Installed Halo 3 B209D845...: program table 815730, callbacks
// 3CFAE0 (grounded), 3D0B10 (airborne), switch/exit/entry 3B358C.
// Physics outputs are inputs here, never inferred from rendered position.
const f=Math.fround;
// 37BD3B..37BD6B, reached after the native unit command processing gates.
// Run once per native unit update, not once per rendered frame.
export function nativeJumpAgeStep(previous,controls){
 if(!Number.isInteger(previous)||previous< -128||previous>127||!Number.isInteger(controls))throw Error('Native signed jump age and unit controls required');
 return controls&2?Math.min(127,previous+1):0;
}
export function nativeConsumedJumpAge(ticksPerSecond){return nativeSecondsToTicks(f(.3),ticksPerSecond);}
export function nativeSecondsToTicks(seconds,ticksPerSecond){
 if(!Number.isFinite(seconds)||!Number.isInteger(ticksPerSecond)||ticksPerSecond<=0||ticksPerSecond>32767)throw Error('Native simulation rate and seconds required');
 // 0F3A88: signed TLS+C8/+4 rate, SSE multiply, signed half, truncate.
 const value=f(f(seconds)*f(ticksPerSecond));
 return Math.trunc(f(value+f(value<0?-.5:.5)));
}
export function nativeUnsupportedCounter(previous,physicsFlags){
 if(!Number.isInteger(previous)||previous<0||previous>127||!Number.isInteger(physicsFlags))throw Error('Native counter and physics flags required');
 // 3CF05D..3CF079: executed by grounded update before transition check.
 return physicsFlags&2?Math.min(127,previous+1):0;
}
export function nativeFallTransition({objectFlags,physicsFlags,physicsMode,unsupportedTicks,airborneReactionScale,ticksPerSecond}){
 if(![objectFlags,physicsFlags,physicsMode,unsupportedTicks].every(Number.isInteger)||!Number.isFinite(airborneReactionScale))throw Error('Explicit native fall-transition inputs required');
 // 3CFA24: installed MCC biped+3B4 = ground physics
 // ScaleAirborneReactionTime; positive values scale constant 846BB0.
 const delay=f(airborneReactionScale)>0?f(f(airborneReactionScale)*f(.18)):f(.18);
 return !(objectFlags&0x200)&&!!(physicsFlags&2)&&unsupportedTicks>=nativeSecondsToTicks(delay,ticksPerSecond)&&physicsMode===1;
}
export function nativeLandingTransition({physicsUpdated,physicsMode,resultFlags}){
 if(typeof physicsUpdated!=='boolean'||!Number.isInteger(physicsMode)||!Number.isInteger(resultFlags))throw Error('Native physics result required');
 // 3D0B7F..3D0BC4: switch to program 0 and enqueue task/action 0xE.
 // Result payload also carries unit+554 and 381DD8 output; caller retains it.
 return physicsUpdated&&physicsMode===1&&!!(resultFlags&2)?{program:0,action:14}:null;
}
// 3CFBA2..3CFC27: called after the grounded physics/landing handler.
// This gate permits a jump attempt; 3CF490 must still accept that attempt.
// In particular, holding jump is not proof of entering the airborne program.
export function nativeJumpAttempt({controls,playerControlled,jumpAge,jumpCounter,ticksPerSecond,simulationDelta}){
 if(![controls,jumpAge,jumpCounter].every(Number.isInteger)||typeof playerControlled!=='boolean'||!Number.isFinite(simulationDelta)||simulationDelta<0||jumpCounter<0||jumpCounter>127)throw Error('Explicit native jump gate inputs required');
 const nextCounter=Math.min(127,jumpCounter+1);
 const acceptedAge=nativeSecondsToTicks(f(.3),ticksPerSecond);
 const attempt=!!(controls&2)&&(!playerControlled||jumpAge<acceptedAge)&&f(f(nextCounter)*f(simulationDelta))>f(.16);
 return {attempt,nextCounter,acceptedAge};
}
