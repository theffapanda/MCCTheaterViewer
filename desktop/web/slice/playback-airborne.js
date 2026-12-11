import * as T from './three.module.js';

// Presentation inference from the recorded position and extracted map geometry.
// This is deliberately separate from accepted native character channels.
// No temporal latch: seeking backwards, pausing at the apex and changing lives
// must produce the same pose as forward playback at that clock.
export function playbackSupport(position,velocity,collision,{radius=.175,minimumNormalZ=.5,airborne=false}={}){
 if(!position?.every(Number.isFinite)||!velocity?.every(Number.isFinite))return null;
 const foot=new T.Vector3(...position).add(new T.Vector3(0,0,radius));
 // Include the capsule footprint so a foot over a stair/ledge remains supported.
 // The extra .06 covers quantized replay positions and shallow step transitions.
 const contacts=collision.contacts(foot,radius+.06).filter(c=>c.normal.z>minimumNormalZ),supported=contacts.length>0;
 // At takeoff the quantized feet can still touch the floor for one update.
 // An upward launch off a level surface must not retain the running cycle.
 // Sloping support remains grounded when walking uphill.
 const normalSpeeds=contacts.map(c=>c.normal.x*velocity[0]+c.normal.y*velocity[1]+c.normal.z*velocity[2]);
 const launching=velocity[2]>1.5&&normalSpeeds.every(s=>s>1.5);
 // The collision probe includes the capsule footprint and a quantization
 // margin. It may therefore report floor support before a recorded descent
 // actually stops. Preserve the airborne pose while vertical speed is still
 // large; the first near-zero vertical sample can select a landing pose.
 // While grounded, downhill velocity tangential to a walkable surface is
 // support, not a fall. Once airborne, keep the conservative landing margin
 // until the recorded descent slows; an expanded sphere can touch too early.
 const descending=velocity[2]<-1.5&&(airborne||normalSpeeds.every(s=>s< -1.5));
 return {supported:supported&&!launching&&!descending,contact:supported,launching,descending};
}
// Foot contact: a walkable surface within `clearance` of the foot sphere (centre = position +
// radius up). 0.033 is fitted to the native motor's unsupported counter (MOTR raw byte 29) on the
// Edge 445D / Guardian / Cyberdyne native-state recordings: tested at the previous tick's native
// position it reproduces native support on all but 3 of ~11,000 grounded-program ticks (Edge 3,
// Guardian 0, Cyberdyne 0). Native rests at ~0.015 (foot skin); the old 0.06 margin accepted
// ledge crests native already treats as unsupported.
export const PLAYER_SUPPORT_CLEARANCE=.033;
export function playbackFootContact(position,collision,{radius=.175,minimumNormalZ=.5,clearance=PLAYER_SUPPORT_CLEARANCE}={}){
 if(!position?.every(Number.isFinite))return false;
 // MapCollision reports a contact for distance < radius - skin (skin 0.0005).
 const foot=new T.Vector3(position[0],position[1],position[2]+radius);
 return collision.contacts(foot,radius+clearance+.0005).some(c=>c.normal.z>minimumNormalZ);
}
export function playbackAirborne(position,velocity,collision,options={}){
 const support=playbackSupport(position,velocity,collision,options);
 if(!support||support.supported)return null;
 const phase=T.MathUtils.clamp(.5-velocity[2]/(2*3.08),.03,.97);
 return {provenance:'playback-derived-airborne',phase,velocityZ:velocity[2],contactAmbiguous:support.contact&&support.descending};
}
