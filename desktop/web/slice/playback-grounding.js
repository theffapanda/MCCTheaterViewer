import * as T from './three.module.js';
import {MapCollision} from './map-collision.js';
import {playbackSupport,playbackFootContact} from './playback-airborne.js';
import {nativeSecondsToTicks} from './native-airborne-transition.js';
import {nativeAirbornePhaseInit,nativeAirborneMotorStep,nativeAirbornePredictLanding,nativeDefaultGravity} from './native-airborne-phase.js';
const scratchStart=new T.Vector3(),scratchEnd=new T.Vector3();

// Film-only presentation reconstruction, not an accepted native physics adapter.
// Native support consumes a controller manifold. Here authored BSP/instance
// collision surfaces replace the render mesh, but dynamic support is unresolved.
export function playerCollisionWorld(collision){
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.BufferAttribute(collision.positions,3));
 geometry.setIndex(new T.BufferAttribute(collision.indices,1));
 // Player support must include invisible collision surfaces. Do not reuse the
 // projectile ray predicate installed on NativeImpactScene's collision mesh.
 return new MapCollision(new T.Mesh(geometry));
}
// These values were independently exported for all 38 installed map identities
// (27 multiplayer, 11 campaign) and all non-monitor player representations.
const DEFAULT_PLAYER_GROUNDING=Object.freeze({radius:.175,minimumNormalZ:.64278764,airborneReactionScale:0,jumpVelocity:3.08});
export function playerGroundingProfile(index,mapHash,elite=false){
 const reps=index?.maps?.[mapHash]?.representations;
 return (elite?(reps?.elite_multiplayer??reps?.dervish??reps?.elite_coop4):(reps?.chief_multiplayer??reps?.masterchief))??DEFAULT_PLAYER_GROUNDING;
}
// One deterministic tick history shared by body pose, facing, locomotion and
// footsteps. Rebuild forward from life start on a cold seek; never integrate
// using render dt. MCC 3CFA24 and TagTest AFE298..AFE2F2 both delay ordinary falls
// by 0.18 * positive reaction scale (otherwise 0.18), rounded to simulation ticks.
// That timing is reused with inferred support, not fabricated native flags.
export class PlaybackGroundingTimeline{
 constructor(begin,inputs,collision,{rate=60}={}){
  if(!Number.isInteger(begin)||typeof inputs!=='function'||!collision||!Number.isInteger(rate)||rate<=0)throw Error('Player grounding timeline inputs required');
  this.begin=begin;this.inputs=inputs;this.collision=collision;this.rate=rate;this.length=0;this.grow(256);
 }
 grow(n){const copy=(Type,old)=>{const v=new Type(n);if(old)v.set(old.subarray(0,this.length));return v;};
  this.airborne=copy(Uint8Array,this.airborne);this.unsupported=copy(Uint8Array,this.unsupported);this.ambiguous=copy(Uint8Array,this.ambiguous);this.launching=copy(Uint8Array,this.launching);
  this.hasPosition=copy(Uint8Array,this.hasPosition);{const old=this.position;this.position=new Float64Array(3*n);if(old)this.position.set(old.subarray(0,3*this.length));}
  this.phase=copy(Float32Array,this.phase);this.velocityZ=copy(Float32Array,this.velocityZ);
  this.motorPhase=copy(Float32Array,this.motorPhase);this.motorTarget=copy(Float32Array,this.motorTarget);this.motorRemaining=copy(Float32Array,this.motorRemaining);this.motorCounter=copy(Int32Array,this.motorCounter);this.capacity=n;
 }
 fill(tick){
  for(let t=this.begin+this.length;t<=tick;t++){
   if(this.length===this.capacity)this.grow(this.capacity*2);
   const i=this.length,x=this.inputs(t),previous=i>0&&!!this.airborne[i-1],profile=x?.profile??DEFAULT_PLAYER_GROUNDING;
   const scale=profile.airborneReactionScale>0?profile.airborneReactionScale:1;
   const delay=nativeSecondsToTicks(Math.fround(Math.fround(.18)*Math.fround(scale)),this.rate);
   // Native motor program against each player's own film samples (Edge/Guardian/Cyberdyne
   // native-state; MOTR program and its unsupported counter, raw byte 29):
   //  - grounded program: support is tested before the move, at the previous tick's position, with
   //    the 0.033 foot clearance (playbackFootContact); 11 unsupported ticks switch to airborne;
   //  - a jump switches to airborne one tick after the launch sample (vertical speed above 1.5 and
   //    up by more than 1.5 from the previous sample; the jump runs in the grounded program and the
   //    switch follows it);
   //  - airborne program: it lands on the tick whose post-move position has foot contact that the
   //    next sample keeps, unless still rising at launch speed (a fall that brushes a ledge edge
   //    for one sample stays airborne, Edge tracks 5 and 7).
   // A player whose replicated samples run late or early keeps that offset (the pose stays on
   // the drawn position).
   const options={radius:profile.radius,minimumNormalZ:profile.minimumNormalZ};
   // Each support query names the film tick of the position it tests: surfaces that move with the film (device machines:
   // the Last Resort wheel, the lowered crane) are met in their pose of that tick (MapCollision.atTick).
   const on=(tick,fn)=>typeof this.collision.atTick==='function'?this.collision.atTick(tick,fn):fn();
   const launchSample=!!x&&i>0&&this.hasPosition[i-1]&&x.velocity[2]>1.5&&x.velocity[2]-this.velocityZ[i-1]>1.5;
   // A re-jump (launching 2) leaves from a landing tick; the film velocity of the next sample can
   // still hold the landing value while the position already rises (Edge 445D track 4, 365-367).
   const rejumped=!!x&&i>0&&this.launching[i-1]===2;
   const launched=!!x&&i>0&&(this.launching[i-1]===1&&x.velocity[2]>1.5||rejumped);
   let airborne=false,unsupported=0,rejump=false;
   // A caller that knows the motor program (the film owner's simulation, native-player-motion.js) supplies it.
   if(x&&typeof x.airborne==='boolean')airborne=x.airborne;
   else if(x&&previous){
    let landed=x.velocity[2]<=1.5&&on(t,()=>playbackFootContact(x.position,this.collision,options));
    // The next sample must keep the contact (a fall brushing a ledge edge stays airborne), unless it
    // rises off it: that is a new jump from this landing, which lands this tick.
    if(landed){const n=this.inputs(t+1);if(n?.position&&!on(t+1,()=>playbackFootContact(n.position,this.collision,{radius:(n.profile??profile).radius,minimumNormalZ:(n.profile??profile).minimumNormalZ}))){if(n.position[2]>x.position[2])rejump=true;else landed=false;}}
    airborne=!landed;
   }else if(x){
    const before=i>0&&this.hasPosition[i-1]?[this.position[3*i-3],this.position[3*i-2],this.position[3*i-1]]:x.position;
    unsupported=on(i>0&&this.hasPosition[i-1]?t-1:t,()=>playbackFootContact(before,this.collision,options))?0:Math.min(127,(i?this.unsupported[i-1]:0)+1);
    airborne=launched||unsupported>=delay;
   }
   if(x){this.position[3*i]=x.position[0];this.position[3*i+1]=x.position[1];this.position[3*i+2]=x.position[2];}
   this.hasPosition[i]=Number(!!x);
   this.launching[i]=rejump?2:Number(launchSample);
   // The support probe feeds only contactAmbiguous, which at() reports on airborne ticks alone: a grounded tick skips it
   // (one collision query of two per grounded tick; 11-28 Sandtrap cold seek: ~28% of the fill).
   const support=airborne&&x?on(t,()=>playbackSupport(x.position,x.velocity,this.collision,{...profile,airborne:previous})):null;
   this.airborne[i]=Number(airborne);this.unsupported[i]=unsupported;this.ambiguous[i]=Number(!!(support?.contact&&support.descending));
   // Its airborne entry takes the authored jump velocity (native MOTR input 3.08 on that tick).
   this.velocityZ[i]=x?(rejumped?Math.max(x.velocity[2],profile.jumpVelocity):x.velocity[2]):0;
   // Airborne arc phase: the native motor phase (3D0497..3D05BF; init 3CFC60 on program entry) with
   // the 38BD38 landing prediction traced against the support collision, film position/velocity and
   // default gravity. A tick shows the state stepped through the previous tick (native-state MOTR
   // +12 on Edge 445D: the entry tick holds the init phase); fitted with native inputs, exact.
   if(airborne){
    const state=i>0&&this.airborne[i-1]?{phase:this.motorPhase[i-1],target:this.motorTarget[i-1],remaining:this.motorRemaining[i-1],predictionCounter:this.motorCounter[i-1]}:{...nativeAirbornePhaseInit(this.velocityZ[i]),predictionCounter:0};
    this.phase[i]=state.phase;
    const gravity=nativeDefaultGravity,stepped=nativeAirborneMotorStep(state,{velocityZ:this.velocityZ[i],gravity,simulationDelta:1/this.rate,
     predictLanding:horizon=>on(t,()=>nativeAirbornePredictLanding({position:x.position,velocity:x.velocity,gravity,horizon,traceSegment:s=>this.trace(s)}))});
    this.motorPhase[i]=stepped.phase;this.motorTarget[i]=stepped.target;this.motorRemaining[i]=stepped.remaining;this.motorCounter[i]=stepped.predictionCounter;
   }else this.phase[i]=0;
   this.length++;
  }
 }
 // Segment trace for the landing prediction: the earliest hit of a swept point on the collision.
 trace({start,displacement}){
  scratchStart.set(start[0],start[1],start[2]);scratchEnd.set(start[0]+displacement[0],start[1]+displacement[1],start[2]+displacement[2]);
  let time=Infinity;for(const c of this.collision.contacts(scratchEnd,.001,scratchStart))if(c.time<time)time=c.time;
  return Number.isFinite(time)?start.map((v,j)=>v+displacement[j]*time):null;
 }
 // The last landing at or before tick within `span` ticks: the first grounded tick and the downward
 // speed of the airborne tick before it (the landing class input, unit +0x554).
 // Forget the states from `tick` on (their inputs changed); the next read fills them again from the state before.
 rewind(tick){const n=tick-this.begin;if(Number.isInteger(n)&&n<this.length)this.length=Math.max(0,n);}
 landing(tick,span=64){
  if(!Number.isFinite(tick)||tick<this.begin)return null;
  tick=Math.floor(tick);this.fill(tick);
  for(let t=tick;t>this.begin&&t>tick-span;t--){const i=t-this.begin;if(!this.airborne[i]&&this.airborne[i-1])return {tick:t,speed:Math.max(0,-this.velocityZ[i-1])};if(this.airborne[i])return null;}
  return null;
 }
 at(clock){
  if(!Number.isFinite(clock)||clock<this.begin)return null;
  const tick=Math.floor(clock);this.fill(tick);const i=tick-this.begin;
  return this.airborne[i]?{provenance:'playback-derived-airborne',phase:this.phase[i],velocityZ:this.velocityZ[i],contactAmbiguous:!!this.ambiguous[i]}:null;
 }
}
