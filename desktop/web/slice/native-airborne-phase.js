// Installed halo3.dll B209D845... RVA 3D0552..3D05BF.
// Caller supplies native target and remaining prediction time selected by
// 3D0288. This primitive does not replace native collision prediction.
const f = Math.fround;
// 1B8A7C/1B8B70/1E4320 write 0x40857AF5; script setter1E439C
// multiplies its explicit argument by the identical847220 float constant.
export const nativeDefaultGravity=f(4.17125940322876);
export function nativeScriptGravity(scale){
  if(!Number.isFinite(scale))throw Error('Missing native script gravity scale');
  return f(f(scale)*nativeDefaultGravity);
}
export function nativeAirbornePhaseInit(velocityZ) {
  if (!Number.isFinite(velocityZ)) throw Error('Missing native airborne velocityZ');
  return f(velocityZ)>f(.0001)
    ? {phase:0,target:0,remaining:0,predictionCounter:0}
    : {phase:f(.25),target:f(.5),remaining:f(.5),predictionCounter:0};
}
// 3D0497..3D0552. Run only after the native graph/action eligibility checks.
export function nativeAirborneMotorStep(state, {velocityZ, gravity, simulationDelta, predictLanding}) {
  if (!Number.isFinite(velocityZ)||!Number.isFinite(gravity)) throw Error('Missing native airborne physics input');
  let {phase,target,remaining,predictionCounter}=state;
  if (!Number.isInteger(predictionCounter)) throw Error('Missing native airborne prediction counter');
  velocityZ=f(velocityZ); gravity=f(gravity);
  if (Math.abs(gravity)<f(.0001)) {target=f(.5);remaining=1;predictionCounter=0;}
  else if (velocityZ>f(.0001)) {target=f(.5);remaining=Math.max(0,f(velocityZ/gravity));}
  // Native compares epsilon > velocity here, not velocity < -epsilon.
  else if (velocityZ < f(.0001)) {
    if (!(predictionCounter&3)) {
      if (typeof predictLanding!=='function') throw Error('Missing native collision prediction adapter');
      target=1;
      const prediction=predictLanding(1);
      if (prediction!==null&&!Number.isFinite(prediction)) throw Error('Invalid native prediction result');
      remaining=prediction===null?100:f(prediction);
    }
    predictionCounter=(predictionCounter+1)|0;
  } else {target=f(.5);remaining=0;predictionCounter=0;}
  return {...nativeAirbornePhaseStep({phase,target,remaining},simulationDelta),predictionCounter};
}

// 38BD38. traceSegment must implement the native 1FD748 query/filter contract;
// return the actual hit position or null. This function supplies its exact
// ballistic segments, rather than inventing a floor/contact approximation.
export function nativeAirbornePredictLanding({position,velocity,gravity,horizon=1,traceSegment}) {
  if (typeof traceSegment!=='function') throw Error('Missing native collision trace adapter');
  if (![...position,...velocity,gravity,horizon].every(Number.isFinite)) throw Error('Missing native ballistic inputs');
  if (horizon<=0) return null;
  const step=f(f(horizon)*f(.25));
  const drop=f(f(f(gravity)*f(.5))*step);
  const dropSquared=f(drop*step);
  let p=position.map(f),d=velocity.map(x=>f(f(x)*step)),elapsed=0;
  for(let i=0;i<4;i++) {
    d[2]=f(d[2]-dropSquared);
    const length=f(Math.sqrt(f(f(f(d[1]*d[1])+f(d[0]*d[0]))+f(d[2]*d[2]))));
    if (Math.abs(length)>=f(.0001)) {
      const hit=traceSegment({start:[...p],displacement:[...d]});
      if (hit) {
        const q=hit.map((x,j)=>f(f(x)-p[j]));
        const distance=f(Math.sqrt(f(f(f(q[1]*q[1])+f(q[0]*q[0]))+f(q[2]*q[2]))));
        return f(elapsed+f(f(distance/length)*step));
      }
      elapsed=f(elapsed+step);
      p=p.map((x,j)=>f(x+f(d[j]*f(.99))));
    }
  }
  return null;
}
export function nativeAirbornePhaseStep({phase, target, remaining}, simulationDelta) {
  for (const [name,value] of Object.entries({phase,target,remaining,simulationDelta}))
    if (!Number.isFinite(value)) throw Error('Missing native airborne ' + name);
  phase=f(phase); target=f(target); remaining=f(remaining); simulationDelta=f(simulationDelta);
  if (simulationDelta < 0) throw Error('Native simulation delta must be nonnegative');
  let fraction=f(1);
  if (Math.abs(remaining) >= f(0.0001)) {
    fraction=Math.min(f(1),Math.max(f(0),f(simulationDelta/remaining)));
    remaining=Math.max(f(0),f(remaining-simulationDelta));
  }
  return {phase:f(phase+f(fraction*f(target-phase))), target, remaining};
}
export const nativeAirbornePhaseProvenance=Object.freeze({
  dllSha256:'B209D8454B12DC77E54CCD2C9924EC8D44B8619D21CF98E36FFAF601E67EFB63',
  rva:'0x3D0552..0x3D05BF', simulationDelta:'native TLS +0xC8 -> +8; fixed native simulation tick',
  unresolvedInputs:['TLS +0x130 scalar','native 0x38BD38 prediction result','motor program entry/exit and goal selection']
});
