import { nativeZoomScalarStep, nativeZoomTransitionTime } from './native-weapon-zoom.js';
import { nativeObserverCollision } from './native-observer-collision.js';
const f=Math.fround;
const add=(a,b,s=1)=>a.map((x,i)=>x+b[i]*s);
const authoredFields=['initialDistance','finalDistance','transitionSeconds','trackingDelay','zOffset','maximumElevation'];
export function resolveDeathCameraSettings(index,mapHash){
 if(index?.schema!=='halo3-native-death-camera/v1')return {supported:false,reason:'Unsupported death-camera asset schema'};
 const settings=index.maps?.[mapHash]?.camera;
 if(!settings||!authoredFields.every(k=>Number.isFinite(settings[k])))return {supported:false,reason:'Loaded map has no complete authored death-camera settings'};
 if(['initialDistance','finalDistance','transitionSeconds','trackingDelay','maximumElevation'].some(k=>settings[k]<0))return {supported:false,reason:'Loaded map has invalid authored death-camera settings'};
 return {supported:true,settings:{...settings}};
}

// halo3.dll 216600/216838: initialize facing once, target the current body,
// and request an immediate position channel independently of camera distance.
// Playback supplies recorded root/aim; killer and fall latch come from film damage
// (death-camera-target.js). Do not fabricate a killer target or fall latch.
// Initialisation (216600): yaw = atan2 of the unit forward (+0x60,+0x5C); the
// facing pitch computed at 2166A2 is overwritten at 216736 by the constant
// -0.6283185 (rdata 180847650) whenever a unit exists, so the initial
// elevation never depends on the recorded aim pitch.
const NATIVE_DEATH_CAMERA_INITIAL_ELEVATION=f(-0.6283185);
// Update (216838): target = node 0 world position (345138 -> node matrix +0x28)
// + zOffset. While a killer object is known (+0x3C, chosen in 216749..21681F
// from the unit damage history), yaw/pitch are re-aimed every update from the
// target to the killer's origin (3451B4 -> object +0x50) and the pitch is
// clamped below by -maximumElevation (216A47..216A56); otherwise the
// initialised yaw/pitch are kept unclamped (216A5F).
// Orbit phase: from age >= orbitDelay (globals tag, 2 s on every map) the commanded distance is 2.5 wu, eased by the
// same distance channel on the default transition (tracking delay). MEASURED on MCC recordings, not traced in code
// (desktop/diagnostics/baseline, Assembly 12-06): death 1930 in open space holds 1.8000 through age tick 119, first
// moves on tick 120 and rests at 2.5000 from tick 136; death 4104 beside a wall rests at 2.297, which is this
// collision port's result for a 2.5 request. Focus and direction do not change at the switch. The fall branch
// (distance 0) is not covered by either death and is left as it was.
const NATIVE_DEATH_CAMERA_ORBIT_DISTANCE=f(2.5);
// Orbit start (MEASURED on the same recordings, not traced): the orbit phase begins on the first tick at or after the
// orbit delay on which the corpse has settled. Deaths 1930 / 4104 / 2578 / 5173 start at age ticks 120 / 124 / 126 /
// about 256; on each of them that is the first tick from 120 on where the fastest corpse node moved less than about
// 20 mm in the tick (19 starts it, 21 does not). The caller passes that tick (corpseOrbitStartTick); without one
// the delay alone decides.
export const DEATH_CAMERA_ORBIT_SETTLE_STEP=0.02;
// states: world body positions, stride floats per body (position first), sample 0 at film tick death + gateTicks.
// Returns the age tick, Infinity when the samples end still moving and more are coming (complete=false), null without data.
export function corpseOrbitStartTick({states,bodyCount,samples,stride=7,gateTicks=0,orbitTick,complete=true}){
 if(!states||!(bodyCount>0)||!(samples>0)||!Number.isFinite(orbitTick))return null;
 const limit=DEATH_CAMERA_ORBIT_SETTLE_STEP*DEATH_CAMERA_ORBIT_SETTLE_STEP;
 for(let age=orbitTick;;age++){
  const i=age-gateTicks;if(i<1)continue;
  // Past the last sample the bake stopped at rest (or at the corpse's end): nothing moves any more.
  if(i>=samples)return complete?age:Infinity;
  let worst=0;
  for(let b=0;b<bodyCount;b++){const o=(i*bodyCount+b)*stride,p=o-bodyCount*stride,x=states[o]-states[p],y=states[o+1]-states[p+1],z=states[o+2]-states[p+2];worst=Math.max(worst,x*x+y*y+z*z);}
  if(worst<limit)return age;
 }
}
const deathCameraCommandDistance=(settings,age,orbit)=>age===0?settings.initialDistance:orbit?NATIVE_DEATH_CAMERA_ORBIT_DISTANCE:settings.finalDistance;
function deathCameraCommand(settings,initialFacing,bodyPosition,age,killerPosition=null,orbit=Number.isFinite(settings.orbitDelay)&&age>=settings.orbitDelay){
 const target=[f(bodyPosition[0]),f(bodyPosition[1]),f(f(bodyPosition[2])+f(settings.zOffset))];
 let yaw=f(Math.atan2(initialFacing[1],initialFacing[0])),elevation=NATIVE_DEATH_CAMERA_INITIAL_ELEVATION;
 if(killerPosition){
  const d=[f(f(killerPosition[0])-target[0]),f(f(killerPosition[1])-target[1]),f(f(killerPosition[2])-target[2])];
  yaw=f(Math.atan2(d[1],d[0]));
  elevation=f(Math.max(-settings.maximumElevation,f(Math.atan2(d[2],f(Math.sqrt(f(f(d[0]*d[0])+f(d[1]*d[1]))))))));
 }
 const c=f(Math.cos(elevation));
 return {target,
  forward:[f(f(Math.cos(yaw))*c),f(f(Math.sin(yaw))*c),f(Math.sin(elevation))],
  distance:f(deathCameraCommandDistance(settings,age,orbit)),
  transition:f(Math.max(f(settings.trackingDelay),f(f(settings.transitionSeconds)-f(age)))),
  positionFlags:3,distanceFlags:age===0?3:0};
}

// Legacy viewer occlusion (opt-out HaloPrototype.nativeDeathCamera=false, or no map collision):
// one ray against the render mesh. The native rule is native-observer-collision.js.
function deathCameraCollision(target,forward,distance,rayFraction){
 const hit=rayFraction(target,forward.map(x=>-x*distance));
 return distance*(hit===null?1:Math.max(0,Math.min(1,hit)));
}

// Fall branch 0x2168F4..216992 (latched, see death-camera-target.js): focus = latch, forward =
// node 0 - latch normalized (0x1800A3B34, fallback 0,0,-1 below 1e-4), distance 0 (cleared command).
function deathCameraFallCommand(latch,bodyPosition){
 const d=bodyPosition.map((x,k)=>f(f(x)-f(latch[k]))),l=f(Math.sqrt(f(f(f(d[0]*d[0])+f(d[1]*d[1]))+f(d[2]*d[2]))));
 return {target:latch.map(f),forward:Math.abs(l)<1e-4?[0,0,-1]:d.map(x=>f(x/l)),distance:0};
}

// Observer orientation channel (halo3.dll observer_update 0x18017E608, channel 5 of the table at
// 0x1807962A0 = {3 position, 3 look shift, 2, 1 distance, 1 field of view, 3 orientation}).
// The dead camera command sets channel flags for position only (+0xB8 = 3, snap; +0xBB = 3 for the
// distance on the first update), so the orientation always runs on the default transition
// (+0x94 = max(tracking delay, transition seconds - age); fall branch max(0, ...)).
//  - 0x18017F18C: delta = rotation vector (axis * angle, 0x1800A0B30 shortest arc) of
//    target frame * inverse(current frame); frames from forward/up (0x18011F958), the command up
//    is 0x18009FCB8(forward) = normalize(fy,-fx,0) x forward;
//  - 0x18017F294/F6FC/F95C: the three delta components run the same remaining-time quintic as the
//    scalar channels (native-weapon-zoom.js), carrying velocity and acceleration;
//  - 0x18017FC04: forward and up are rotated about the increment vector by its length
//    (0x18009FB70), then re-squared.
// The state before the first dead update is the first-person camera of the last living tick; its
// velocity is the snap velocity of that update, -(1/dt) * (rotation of the last living tick).
// Checked against engine recordings (Assembly 12-02, death at tick 5174, a 170 degree swing):
// within 0.27 degrees of the engine camera on all 151 ticks (mean 0.04);
// tests/test-death-camera-orientation.mjs replays that series.
const cross3=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot3=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const unit3=a=>{const l=Math.hypot(a[0],a[1],a[2]);return l>0?[a[0]/l,a[1]/l,a[2]/l]:null;};
export function observerUp(forward){
 const t=unit3([forward[1],-forward[0],0])??[1,0,0];
 return cross3(t,forward);
}
export function observerRotationVector(forward,up,targetForward,targetUp){
 const C=[forward,cross3(up,forward),up],T=[targetForward,cross3(targetUp,targetForward),targetUp];
 const R=[[0,0,0],[0,0,0],[0,0,0]];
 for(let k=0;k<3;k++)for(let i=0;i<3;i++)for(let j=0;j<3;j++)R[i][j]+=T[k][i]*C[k][j];
 const axis=[R[2][1]-R[1][2],R[0][2]-R[2][0],R[1][0]-R[0][1]],s=Math.hypot(axis[0],axis[1],axis[2])/2,c=(R[0][0]+R[1][1]+R[2][2]-1)/2;
 if(!(s>1e-9))return [0,0,0];
 const angle=Math.atan2(s,c);return axis.map(x=>x/(2*s)*angle);
}
function rotateAbout(v,increment){
 const angle=Math.hypot(increment[0],increment[1],increment[2]);if(!(angle>0))return v;
 const a=increment.map(x=>x/angle),s=Math.sin(angle),c=Math.cos(angle),d=dot3(a,v),x=cross3(a,v);
 return v.map((q,i)=>a[i]*d*(1-c)+q*c+x[i]*s);
}
// state: {forward, up, velocity[3], acceleration[3]}; one observer update of dt seconds toward targetForward.
export function observerOrientationStep(state,targetForward,remainingSeconds,dt){
 if(!(dt>0))return state;
 const delta=observerRotationVector(state.forward,state.up,targetForward,observerUp(targetForward));
 const increment=[0,0,0],velocity=[0,0,0],acceleration=[0,0,0];
 for(let c=0;c<3;c++){
  const r=nativeZoomScalarStep({currentFov:0,targetFov:delta[c],remainingSeconds,velocity:state.velocity[c],acceleration:state.acceleration[c],deltaSeconds:dt,commandFlags:1,channelFlags:0});
  increment[c]=r.currentFov;velocity[c]=r.velocity;acceleration[c]=r.acceleration;
 }
 const forward=unit3(rotateAbout(state.forward,increment))??state.forward;
 let up=rotateAbout(state.up,increment);const along=dot3(up,forward);
 up=unit3(up.map((x,i)=>x-forward[i]*along))??observerUp(forward);
 return {forward,up,velocity,acceleration};
}
// First-person camera of the last living tick (forward) and of the tick before it (previousForward).
export function observerOrientationStart(forward,previousForward,tickSeconds){
 const f1=unit3(forward);if(!f1)return null;
 const f0=previousForward?unit3(previousForward):null;
 const d=f0?observerRotationVector(f0,observerUp(f0),f1,observerUp(f1)):[0,0,0];
 return {forward:f1,up:observerUp(f1),velocity:d.map(x=>-x/tickSeconds),acceleration:[0,0,0]};
}

export class DeathCamera {
 constructor(settings,rate){
  if(!settings||!authoredFields.every(k=>Number.isFinite(settings[k]))||!Number.isFinite(rate)||!(rate>0))throw Error('Native map death-camera settings required');
  this.settings={...settings};this.rate=rate;
  this.distanceRuns=new Map();
  this.orientations=new Map();
 }
 // Age tick on which the orbit phase starts: the orbit delay, or later when the caller knows the corpse settles later.
 orbitTick(orbitStartTick=null){
  const base=Number.isFinite(this.settings.orbitDelay)?Math.round(this.settings.orbitDelay*this.rate):Infinity;
  return orbitStartTick===null||orbitStartTick===undefined||Number.isNaN(orbitStartTick)?base:Math.max(base,orbitStartTick);
 }
 // Observer orientation at film ticks from the death boundary (states[i] = after the update at tick i).
 // The target of a tick is the command of that tick; a tick first reached out of order (seek, skipped
 // ticks) takes its command from targetAt(i) when the caller has the inputs of that tick.
 // minimumTransition: tracking delay (0 in the fall branch).
 // orbitTick: age tick on which the orbit phase starts (Infinity in the fall branch). MEASURED on the same MCC recordings as the orbit distance,
 // not traced: once the orbit delay has passed the camera stops re-aiming at the killer. Death 4104 (killer moving):
 // the engine direction decelerates and is constant from about 16 ticks after the switch, while a camera that
 // keeps tracking drifts on (4.4 degrees off at age 186, 6.4 on death 2578 at age 272). Modelled as the distance is:
 // the command is held at its value on the first orbit tick and one tracking-delay transition counts down to it.
 orientation({death,track,age,targetForward,targetAt=null,facing=null,previousFacing=null,minimumTransition,orbitTick=Infinity}){
  const key=track.id+'|'+death.key[0]+'|'+death.key[1];let entry=this.orientations.get(key);
  if(!entry){
   const start=observerOrientationStart(facing??death.sample.aim.direction,previousFacing,1/this.rate);if(!start)return null;
   if(this.orientations.size>=32)this.orientations.delete(this.orientations.keys().next().value);
   this.orientations.set(key,entry={start,states:[],orbitTarget:null});
  }
  const transition=this.settings.transitionSeconds,delay=this.settings.trackingDelay;
  // A start that moved (the corpse bake arrived or was extended) keeps the states before both starts.
  if(entry.orbitTick!==orbitTick){if(entry.orbitTick!==undefined){entry.states.length=Math.min(entry.states.length,entry.orbitTick,orbitTick);entry.orbitTarget=null;}entry.orbitTick=orbitTick;}
  // Time left on the transition before the update of tick i (plus a part of a tick).
  const remaining=i=>i>=orbitTick?Math.max(0,delay-(i-orbitTick+1)/this.rate):Math.max(minimumTransition,transition-i/this.rate);
  const tick=Math.floor(age*this.rate),fraction=age*this.rate-tick,states=entry.states;
  const commandAt=(i,live)=>{
   const command=live?targetForward:(targetAt?.(i)??targetForward);
   if(i<orbitTick)return command;
   if(!entry.orbitTarget)entry.orbitTarget=(i===orbitTick?command:targetAt?.(orbitTick)??command).slice();
   return entry.orbitTarget;
  };
  while(states.length<=tick){
   const i=states.length;
   states.push(observerOrientationStep(i?states[i-1]:entry.start,commandAt(i,i===tick),remaining(i),1/this.rate));
  }
  return fraction>0?observerOrientationStep(states[tick],commandAt(tick+1,true),remaining(tick+1),fraction/this.rate):states[tick];
 }
 distance(age,orbitStartTick=null){
  // Evaluate at film ticks from the death boundary. Never integrate wall time:
  // pause, seeking, player switches and body-detail toggles have identical output.
  const tick=Math.floor(age*this.rate),fraction=age*this.rate-tick;
  const orbitTick=this.orbitTick(orbitStartTick);let run=this.distanceRuns.get(orbitTick);
  if(!run){if(this.distanceRuns.size>=16)this.distanceRuns.delete(this.distanceRuns.keys().next().value);
   this.distanceRuns.set(orbitTick,run=[{currentFov:f(this.settings.initialDistance),velocity:0,acceleration:0,remainingSeconds:0}]);}
  while(run.length<=tick)run.push(this.step(run.at(-1),run.length/this.rate,1/this.rate,orbitTick));
  const state=run[tick];
  return fraction>0?this.step(state,age,fraction/this.rate,orbitTick).currentFov:state.currentFov;
 }
 step(previous,age,dt,orbitTick=this.orbitTick()){
  const index=Math.ceil(age*this.rate-1e-6),command=deathCameraCommand(this.settings,[1,0,0],[0,0,0],age,null,index>=orbitTick);
  // Orbit phase timing (measured, same recordings as NATIVE_DEATH_CAMERA_ORBIT_DISTANCE): the 1.8 -> 2.5 change is one
  // transition of the tracking delay that is loaded on the update before the delay expires and then counts down
  // (the engine distance follows the quintic over 17 ticks from age tick 120 and is exactly 2.5 on tick 136). The
  // default transition, re-armed on every update, would trail it instead (2.49 at tick 140).
  const remainingSeconds=index>=orbitTick?previous.remainingSeconds:index===orbitTick-1?f(this.settings.trackingDelay)
   :nativeZoomTransitionTime({previousRemaining:previous.remainingSeconds,requestedSeconds:0,defaultSeconds:command.transition,commandFlags:1,channelFlags:command.distanceFlags});
  // Same native scalar observer instructions, distance channel3/component8.
  // Offline distance vectors verify this shared FOV/scalar implementation.
  return nativeZoomScalarStep({...previous,targetFov:command.distance,remainingSeconds,deltaSeconds:dt,commandFlags:1,channelFlags:command.distanceFlags});
 }
 // collisionWorld (native-observer-collision.js) selects the native observer collision with the
 // unit origin (command +0x88); otherwise rayFraction is the legacy render-mesh ray.
 // fallLatch: {position} once latched (death-camera-target.js nativeDeathFall).
 // history(tick index from the death) -> {bodyPosition, killerPosition} of that film tick, or null;
 // facing / previousFacing: the first-person camera forward of the last living tick (default death.sample's aim)
 // and of the tick before it (both feed the observer orientation).
 sample({death,track,bodyPosition,clock,rayFraction,killerPosition=null,collisionWorld=null,origin=null,fallLatch=null,history=null,facing=null,previousFacing=null,orientationChannel=true,orbitStartTick=null}){
  if(!death?.key||!death.sample?.aim?.direction)throw Error('Recorded death boundary and initial facing required');
  const age=Math.max(0,(clock-death.key[0])/this.rate);
  const base={lifetime:track.lifetime,deathKey:[...death.key],age,anchorSource:'recorded-body-root',nativeParity:false};
  if(fallLatch){
   const command=deathCameraFallCommand(fallLatch.position,bodyPosition);
   const eased=!orientationChannel?null:this.orientation({death,track,age,targetForward:command.forward,facing,previousFacing,minimumTransition:0,
    targetAt:history?i=>{const h=history(i);return h?.bodyPosition?deathCameraFallCommand(fallLatch.position,h.bodyPosition).forward:null;}:null});
   if(eased){command.commandForward=command.forward;command.forward=eased.forward.map(f);command.up=eased.up.map(f);}
   const collided=collisionWorld?nativeObserverCollision(collisionWorld,{focus:command.target,forward:command.forward,distance:0,origin}):null;
   return {...base,...command,position:collided?collided.position:command.target,requestedDistance:0,
    source:'native-dead-camera-fall-latch',collisionSource:collided?'native-observer-collision':'none',
    collision:collided?{...collided.steps,input:{focus:command.target,forward:command.forward,distance:0,origin}}:null};
  }
  const orbitTick=this.orbitTick(orbitStartTick);
  const command=deathCameraCommand(this.settings,death.sample.aim.direction,bodyPosition,age,killerPosition,Math.ceil(age*this.rate-1e-6)>=orbitTick);
  const eased=!orientationChannel?null:this.orientation({death,track,age,targetForward:command.forward,facing,previousFacing,minimumTransition:this.settings.trackingDelay,orbitTick,
   targetAt:history?i=>{const h=history(i);return h?.bodyPosition?deathCameraCommand(this.settings,death.sample.aim.direction,h.bodyPosition,i/this.rate,h.killerPosition??null).forward:null;}:null});
  if(eased){command.commandForward=command.forward;command.forward=eased.forward.map(f);command.up=eased.up.map(f);}
  const requestedDistance=this.distance(age,orbitStartTick);
  if(collisionWorld){
   const collided=nativeObserverCollision(collisionWorld,{focus:command.target,forward:command.forward,distance:requestedDistance,origin});
   return {...base,...command,position:collided.position,distance:collided.distance,requestedDistance,orbitTick,
    source:'native-dead-camera-command/recorded-root',collisionSource:'native-observer-collision',
    // Inputs kept so a run report can be replayed offline (desktop/tools/check-death-camera-run.mjs).
    collision:{...collided.steps,input:{focus:command.target,forward:command.forward,distance:requestedDistance,origin}}};
  }
  const distance=deathCameraCollision(command.target,command.forward,requestedDistance,rayFraction);
  return {...base,...command,position:add(command.target,command.forward,-distance),distance,requestedDistance,
   source:'native-dead-camera-command/recorded-root',collisionSource:'viewer-map-center-ray'};
 }
}
