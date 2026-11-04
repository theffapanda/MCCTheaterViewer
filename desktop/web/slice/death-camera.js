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
export const NATIVE_DEATH_CAMERA_INITIAL_ELEVATION=f(-0.6283185);
// Update (216838): target = node 0 world position (345138 -> node matrix +0x28)
// + zOffset. While a killer object is known (+0x3C, chosen in 216749..21681F
// from the unit damage history), yaw/pitch are re-aimed every update from the
// target to the killer's origin (3451B4 -> object +0x50) and the pitch is
// clamped below by -maximumElevation (216A47..216A56); otherwise the
// initialised yaw/pitch are kept unclamped (216A5F).
export function deathCameraCommand(settings,initialFacing,bodyPosition,age,killerPosition=null){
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
  distance:f(age===0?settings.initialDistance:settings.finalDistance),
  transition:f(Math.max(f(settings.trackingDelay),f(f(settings.transitionSeconds)-f(age)))),
  positionFlags:3,distanceFlags:age===0?3:0};
}

// Legacy viewer occlusion (opt-out HaloPrototype.nativeDeathCamera=false, or no map collision):
// one ray against the render mesh. The native rule is native-observer-collision.js.
export function deathCameraCollision(target,forward,distance,rayFraction){
 const hit=rayFraction(target,forward.map(x=>-x*distance));
 return distance*(hit===null?1:Math.max(0,Math.min(1,hit)));
}

// Fall branch 0x2168F4..216992 (latched, see death-camera-target.js): focus = latch, forward =
// node 0 - latch normalized (0x1800A3B34, fallback 0,0,-1 below 1e-4), distance 0 (cleared command).
export function deathCameraFallCommand(latch,bodyPosition){
 const d=bodyPosition.map((x,k)=>f(f(x)-f(latch[k]))),l=f(Math.sqrt(f(f(f(d[0]*d[0])+f(d[1]*d[1]))+f(d[2]*d[2]))));
 return {target:latch.map(f),forward:Math.abs(l)<1e-4?[0,0,-1]:d.map(x=>f(x/l)),distance:0};
}

export class DeathCamera {
 constructor(settings,rate){
  if(!settings||!authoredFields.every(k=>Number.isFinite(settings[k]))||!Number.isFinite(rate)||!(rate>0))throw Error('Native map death-camera settings required');
  this.settings={...settings};this.rate=rate;
  this.distances=[{currentFov:f(settings.initialDistance),velocity:0,acceleration:0,remainingSeconds:0}];
 }
 distance(age){
  // Evaluate at film ticks from the death boundary. Never integrate wall time:
  // pause, seeking, player switches and body-detail toggles have identical output.
  const tick=Math.floor(age*this.rate),fraction=age*this.rate-tick;
  while(this.distances.length<=tick)this.distances.push(this.step(this.distances.at(-1),this.distances.length/this.rate,1/this.rate));
  const state=this.distances[tick];
  return fraction>0?this.step(state,age,fraction/this.rate).currentFov:state.currentFov;
 }
 step(previous,age,dt){
  const command=deathCameraCommand(this.settings,[1,0,0],[0,0,0],age);
  const remainingSeconds=nativeZoomTransitionTime({previousRemaining:previous.remainingSeconds,requestedSeconds:0,defaultSeconds:command.transition,commandFlags:1,channelFlags:command.distanceFlags});
  // Same native scalar observer instructions, distance channel3/component8.
  // Offline distance vectors verify this shared FOV/scalar implementation.
  return nativeZoomScalarStep({...previous,targetFov:command.distance,remainingSeconds,deltaSeconds:dt,commandFlags:1,channelFlags:command.distanceFlags});
 }
 // collisionWorld (native-observer-collision.js) selects the native observer collision with the
 // unit origin (command +0x88); otherwise rayFraction is the legacy render-mesh ray.
 // fallLatch: {position} once latched (death-camera-target.js nativeDeathFall).
 sample({death,track,bodyPosition,clock,rayFraction,killerPosition=null,collisionWorld=null,origin=null,fallLatch=null}){
  if(!death?.key||!death.sample?.aim?.direction)throw Error('Recorded death boundary and initial facing required');
  const age=Math.max(0,(clock-death.key[0])/this.rate);
  const base={lifetime:track.lifetime,deathKey:[...death.key],age,anchorSource:'recorded-body-root',nativeParity:false};
  if(fallLatch){
   const command=deathCameraFallCommand(fallLatch.position,bodyPosition);
   const collided=collisionWorld?nativeObserverCollision(collisionWorld,{focus:command.target,forward:command.forward,distance:0,origin}):null;
   return {...base,...command,position:collided?collided.position:command.target,requestedDistance:0,
    source:'native-dead-camera-fall-latch',collisionSource:collided?'native-observer-collision':'none',
    collision:collided?{...collided.steps,input:{focus:command.target,forward:command.forward,distance:0,origin}}:null};
  }
  const command=deathCameraCommand(this.settings,death.sample.aim.direction,bodyPosition,age,killerPosition);
  const requestedDistance=this.distance(age);
  if(collisionWorld){
   const collided=nativeObserverCollision(collisionWorld,{focus:command.target,forward:command.forward,distance:requestedDistance,origin});
   return {...base,...command,position:collided.position,distance:collided.distance,requestedDistance,
    source:'native-dead-camera-command/recorded-root',collisionSource:'native-observer-collision',
    // Inputs kept so a run report can be replayed offline (desktop/tools/check-death-camera-run.mjs).
    collision:{...collided.steps,input:{focus:command.target,forward:command.forward,distance:requestedDistance,origin}}};
  }
  const distance=deathCameraCollision(command.target,command.forward,requestedDistance,rayFraction);
  return {...base,...command,position:add(command.target,command.forward,-distance),distance,requestedDistance,
   source:'native-dead-camera-command/recorded-root',collisionSource:'viewer-map-center-ray'};
 }
}
