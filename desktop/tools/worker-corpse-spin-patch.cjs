'use strict';
// Keep replicated biped angular velocity as track.spin rows. A corpse's first
// spin row is recorded evidence of ragdoll activation (halo3.dll 3d1d28 gate).
// Its precise phase relative to creation and the physics step is a separate
// handoff question; see docs/death-airborne-handoff-trace-2026-10-23.md.
function patchWorkerCorpseSpin(input){
 const eol=input.includes('\r\n')?'\r\n':'\n';
 let source=input.replaceAll('\r\n','\n');
 const replaceOnce=(needle,replacement)=>{
  if(source.includes(replacement))return;
  if(!source.includes(needle)||source.indexOf(needle)!==source.lastIndexOf(needle))throw Error('Corpse spin worker adapter changed');
  source=source.replace(needle,replacement);
 };
 replaceOnce("if(d.entityType===15&&d.objectState?.linearVelocity)c.motion={velocity:d.objectState.linearVelocity.decoded.xyz,sourceBit};",
  "if(d.entityType===15&&d.objectState?.linearVelocity)c.motion={velocity:d.objectState.linearVelocity.decoded.xyz,sourceBit};"+
  "if(d.entityType===15&&d.objectState?.angularVelocity)c.spin={angularVelocity:d.objectState.angularVelocity.zero?[0,0,0]:d.objectState.angularVelocity.decoded.xyz,sourceBit};");
 replaceOnce("if(c.motion?.velocity?.every(Number.isFinite)){u.motion={key:key(r,order),...c.motion};u.track.motion.push(u.motion);}",
  "if(c.motion?.velocity?.every(Number.isFinite)){u.motion={key:key(r,order),...c.motion};u.track.motion.push(u.motion);}"+
  "if(c.spin?.angularVelocity?.every(Number.isFinite))(u.track.spin??=[]).push({key:key(r,order),...c.spin});");
 // Object orientation is separate from unit aim. H3's replication correction
 // consumes the complete forward/up frame; projecting aim onto yaw discards
 // the roll and pitch that arrive with the first ragdoll angular velocity.
 replaceOnce("if([16,17,18,20].includes(d.entityType)&&d.objectState?.orientation)c.orientation=d.objectState.orientation.decoded;",
  "if([15,16,17,18,20].includes(d.entityType)&&d.objectState?.orientation)c.orientation=d.objectState.orientation.decoded;");
 replaceOnce("if(!c.motion&&decoded?.objectState?.linearVelocity)c.motion={velocity:decoded.objectState.linearVelocity.decoded.xyz,sourceBit:c.sourceBit};",
  "if(!c.motion&&decoded?.objectState?.linearVelocity)c.motion={velocity:decoded.objectState.linearVelocity.decoded.xyz,sourceBit:c.sourceBit};"+
  "if(!c.spin&&decoded?.objectState?.angularVelocity)c.spin={angularVelocity:decoded.objectState.angularVelocity.zero?[0,0,0]:decoded.objectState.angularVelocity.decoded.xyz,sourceBit:c.sourceBit};"+
  "if(!c.orientation&&decoded?.objectState?.orientation)c.orientation=decoded.objectState.orientation.decoded;");
 const motionAndSpin="if(c.motion?.velocity?.every(Number.isFinite)){u.motion={key:key(r,order),...c.motion};u.track.motion.push(u.motion);}if(c.spin?.angularVelocity?.every(Number.isFinite))(u.track.spin??=[]).push({key:key(r,order),...c.spin});";
 // Position, velocity and spin already preserve their exact ordered keys. Keep
 // only the missing orientation, so later native state application can join
 // explicit fields by that key without duplicating every movement sample.
 replaceOnce(motionAndSpin,motionAndSpin+
  "if(c.orientation)(u.track.objectOrientations??=[]).push({key:key(r,order),update:r.update,sourceBit:c.sourceBit,...c.orientation});");
 return source.replaceAll('\n',eol);
}
module.exports={patchWorkerCorpseSpin};
