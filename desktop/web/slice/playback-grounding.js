import * as T from './three.module.js';
import {MapCollision} from './map-collision.js';
import {playbackSupport} from './playback-airborne.js';
import {nativeSecondsToTicks} from './native-airborne-transition.js';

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
export const DEFAULT_PLAYER_GROUNDING=Object.freeze({radius:.175,minimumNormalZ:.64278764,airborneReactionScale:0,jumpVelocity:3.08});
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
  this.airborne=copy(Uint8Array,this.airborne);this.unsupported=copy(Uint8Array,this.unsupported);this.ambiguous=copy(Uint8Array,this.ambiguous);
  this.phase=copy(Float32Array,this.phase);this.velocityZ=copy(Float32Array,this.velocityZ);this.capacity=n;
 }
 fill(tick){
  for(let t=this.begin+this.length;t<=tick;t++){
   if(this.length===this.capacity)this.grow(this.capacity*2);
   const i=this.length,x=this.inputs(t),previous=i>0&&!!this.airborne[i-1],profile=x?.profile??DEFAULT_PLAYER_GROUNDING;
   const support=x&&playbackSupport(x.position,x.velocity,this.collision,{...profile,airborne:previous});
   const unsupported=support&&!support.supported?Math.min(127,(i?this.unsupported[i-1]:0)+1):0;
   const scale=profile.airborneReactionScale>0?profile.airborneReactionScale:1;
   const delay=nativeSecondsToTicks(Math.fround(Math.fround(.18)*Math.fround(scale)),this.rate);
   const airborne=!!(support&&!support.supported&&(previous||support.launching||unsupported>=delay));
   this.airborne[i]=Number(airborne);this.unsupported[i]=unsupported;this.ambiguous[i]=Number(!!(support?.contact&&support.descending));
   this.velocityZ[i]=x?.velocity[2]??0;
   this.phase[i]=airborne?Math.max(.03,Math.min(.97,.5-this.velocityZ[i]/(2*(profile.jumpVelocity>0?profile.jumpVelocity:3.08)))):0;
   this.length++;
  }
 }
 at(clock){
  if(!Number.isFinite(clock)||clock<this.begin)return null;
  const tick=Math.floor(clock);this.fill(tick);const i=tick-this.begin;
  return this.airborne[i]?{provenance:'playback-derived-airborne',phase:this.phase[i],velocityZ:this.velocityZ[i],contactAmbiguous:!!this.ambiguous[i]}:null;
 }
}
