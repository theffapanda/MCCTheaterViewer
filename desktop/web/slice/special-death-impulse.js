// Ragdoll impulse of a "special" death (biped +0x20E, the replicated special-death-type the film
// carries as damage_aftermath field48). halo3.dll retail b209d845. Pure: callers supply the bodies.
//
// Chain: unit damage aftermath 0x18035433C -> unit death 0x180354F70 -> biped 0x18037F1C8 stores the
// hit node (+0x518), the damage direction (+0x51C) and the tick (+0x514). The dead-state update
// 0x1803D1D28, on the tick it creates the ragdoll and no later than 0.1 s (0x180846B30) after that
// stamp, maps the node to a ragdoll body (0x1801FB720) and, for a nonzero special type, calls
//   type 1 (weapon headshot kills in films): 0x1803D20B8, the routine below;
//   type 2 or 4 (melee, collision): 0x1803D262C, below.
// Both need a ragdoll body for the node (a result of -1 skips them).
//
// 0x1803D262C (types 2 and 4). 0x1803455BC returns the object's velocity v (0x180345480) and, when
// the object rides a moving reference frame (object +0xA8 bit 3; 0x180397E4C -> 0x180397EA8: the
// frame's linear velocity + its angular velocity x the arm to the object's centre), that frame's
// velocity u at the object, with v made relative to it; u = 0 otherwise.
//   L = |dir|, d = dir / L (0x1800212AC; nothing when L < 0.0001)
//   m = L - max(0, v.d);  nothing when m <= 0
//   every ragdoll body's velocity is SET (0x18015F71C) to u + v + d * m
// The film's damage direction is a unit vector, so a body moving slower than 1 wu/s along the hit
// leaves at exactly 1 wu/s along it. The film does not say whether the unit rode a moving frame:
// callers that cannot tell pass none and the result reports it.
// ENGINE MEASUREMENT (2026-12-01, film playback of Guardian FDB647AF, six melee deaths, unit window
// +0x20E / +0x514..+0x524 per tick): the special type reads 2 and the stamp is the death tick, but
// the stored direction +0x51C reads 0,0,0 on every one, so 0x1803D262C exits at its length test and
// adds nothing (a body moving against the hit at 2.15 wu/s left at -0.26, not +1). Callers
// therefore send types 2 and 4 only when asked; what the engine does add is deathDamageAcceleration.
//
// Damage acceleration on a death that ragdolls at once (deathDamageAcceleration below).
// 0x180373BEC: magnitude = object definition +0x14 (acceleration scale, 0x180373B78) x jpt! +0x40,
// needs aftermath flag bit 7, zeroed by bit 8, bipeds need more than 0.3 (0x1808B0A24); the vector is
// the aftermath direction x magnitude. 0x1803774BC limits it so the speed along it stays within
// max(8 [0x1808472A0], magnitude): push = clamp(max(8, |a|) - v.a^, 0, |a|). The biped handler
// 0x1803DF244 halves it for a living biped and tilts it up (+0.45 z, renormalised) when the motor
// state's handler +0x40 (0x1803832E0) returns 0; a dead biped (object +0x110 bit 2) keeps the whole
// vector, and with a non-zero handler result it is "large": applied in full, untilted.
// It then goes to 0x18034134C -> 0x180145420 (no node, no point): every dynamic ragdoll body gets the
// linear vector added (0x18015FAB4) and the spin as an ANGULAR IMPULSE of (body mass x spin vector)
// (0x18015FB18: the vector is multiplied by 1 / [body +0x1DC], the inverse of the body's inverse
// mass, and handed to the motion's apply-angular-impulse virtual +0xB0). The spin vector is
// normalize(-a.y, a.x, 0) x min(0.3 [0x180846C20], |a| x (r x 0.5 + 0.5) x pi/2), r one TLS+0x550
// draw: with |a| >= 0.382 the minimum is 0.3 whatever the draw. Every body receives angular
// momentum mass x 0.3 about the same axis, so the ragdoll as a whole tumbles, its top going with
// the hit, at about 0.3 / (radius of gyration)^2.
// ENGINE MEASUREMENT (2026-12-01, same recordings; first reading corrected the same day):
//  - mass centre of the ten body nodes, along the hit: +0.95, +0.90 (strike_melee, 0.75 x 1.2 = 0.90;
//    two more strike kills +0.63 and +1.44 with the victim's own speed changing by as much per tick),
//    +1.49 (slice_melee, 1.25 x 1.2 = 1.50): ONE application of scale x jpt +0x40.
//  - whole-body spin about z x hit from the first ragdoll tick: 9.1, 6.7, 5-8, 7.1-9.3 rad/s; the
//    point-mass bound 0.3 / k^2 for those poses is 10.0, 10.9, 12.9, 10.6.
//  - the object's own velocity field rises by 1.7-1.8 on those kills: it reads a body above the mass
//    centre, so it holds the tumble too. An earlier note here took that for two applications.
// Weapon kills that wait for their death animation showed no such push (battle rifle; body shots):
// this applies to deaths whose ragdoll exists on the death tick, headshots (special type 1) included.
// MEASURED 2026-12-17 (Assembly recording, three sniper headshots, 0.5 x 1.2 = 0.6): body centre +0.70..+0.79
// along the shot, head +1.4..+2.2, against 0 in the film's corpse row. Battle rifle headshots (0.24) are under
// the biped threshold and get nothing, as in the game.
// The push lands on the playback machine's own velocity for the unit on the death tick, which is the
// film's last living velocity row, not the host's first corpse row (the host's row sometimes holds
// the host's own push and sometimes none).
export const SPECIAL_DEATH_IMPULSE=Object.freeze({windowSeconds:.1,speedScale:2.4,definitionLimit:.7,oppositeSide:.65,
 magnitude:Object.freeze([1.5,1.75]),lift:Object.freeze([.75,.75]),minimumArm:.001});
export const SPECIAL_DEATH_PUSH=Object.freeze({minimumLength:.0001});
export const DEATH_DAMAGE_ACCELERATION=Object.freeze({bipedThreshold:.3,bipedSpeedLimit:8,applications:1,ragdollMinimumSquared:1.96,spinLimit:.3,spinScale:Math.PI/2});
// direction: the fatal aftermath's direction; acceleration: its jpt! +0x40; scale: the struck biped's
// definition +0x14; velocity: the object's velocity before the push; flagged: aftermath flag bit 7
// set and bit 8 clear; draw: the unrecorded TLS+0x550 draw in [0, 1] (only read when it can matter).
// Returns the velocity change for every ragdoll body and the spin vector: each body takes an
// angular impulse of its mass x spin.
export function deathDamageAcceleration({direction,acceleration,scale,velocity,flagged=true,draw=.5}){
 const C=DEATH_DAMAGE_ACCELERATION,none=reason=>({status:'none',reason,change:null});
 if(!Array.isArray(direction)||!direction.every(Number.isFinite)||!Array.isArray(velocity)||!velocity.every(Number.isFinite))return none('direction-or-velocity-unavailable');
 if(!Number.isFinite(acceleration)||!Number.isFinite(scale))return none('damage-acceleration-or-scale-unavailable');
 if(!flagged)return none('aftermath-acceleration-flag-clear');
 const magnitude=f(f(scale)*f(acceleration));
 if(!(magnitude>C.bipedThreshold))return none('below-biped-threshold');
 const length=Math.hypot(...direction);if(!(length>=SPECIAL_DEATH_PUSH.minimumLength))return none('direction-without-length');
 const unit=direction.map(c=>c/length),limit=Math.max(C.bipedSpeedLimit,magnitude);let along=dot(velocity,unit),total=0;
 for(let i=0;i<C.applications;i++){const push=Math.max(Math.min(limit-along,magnitude),0);along+=push;total+=push;}
 // Spin: about z x a, min(0.3, |a| x (draw x 0.5 + 0.5) x pi/2). The draw only matters below |a| = 0.3 / (pi/2) / 0.5.
 const flat=Math.hypot(unit[0],unit[1]),least=magnitude*.5*C.spinScale,seeded=least<C.spinLimit;
 const spinMagnitude=Math.min(C.spinLimit,magnitude*(draw*.5+.5)*C.spinScale);
 const spin=flat>=SPECIAL_DEATH_PUSH.minimumLength?[-unit[1]/flat*spinMagnitude,unit[0]/flat*spinMagnitude,0]:null;
 return {status:'native',reason:null,change:unit.map(c=>c*total),spin,spinMagnitude:spin?spinMagnitude:0,magnitude,total,applications:C.applications,
  unresolved:[...(seeded&&spin?['death-spin-draw-uses-unrecorded-seed']:[]),'motor-state-handler-result-inferred-from-measurement']};
}
// Damage pushes on a body that is already dead (the same 0x180373BEC -> 0x1803774BC -> 0x1803DF244 chain, dead
// branch): one row per damage_aftermath of this unit after its death whose acceleration flag is set. The whole
// vector and the spin reach every dynamic ragdoll body; a push that is not "large" (|a|^2 <= 1.96) is dropped.
// MEASURED 2026-12-17 (Assembly, Citadel, Heretic recordings): grenades, rockets and hammer blasts change the body's
// speed along the hit by the rule's amount on the next tick (2.4 -> 2.2 and 2.3; hammer 3.6 + 4.2 held at 8 -> 8.0-8.3).
// The speed limit needs the body's own velocity, so the physics helper applies it ("damage-push").
export function corpseDamagePushes({events,datum,deathKey,accelerations,scale}){
 const C=DEATH_DAMAGE_ACCELERATION,rows=[];if(!Array.isArray(events)||!accelerations||!Number.isFinite(scale))return rows;
 for(const e of events){
  if(e.name!=='damage_aftermath'||e.clock<deathKey[0]||e.clock===deathKey[0]&&(e.order??0)<=deathKey[1])continue;
  if(e.participants?.find(p=>p.index===0)?.datum!==datum)continue;
  const p=e.payload,a=deathDamageAcceleration({direction:p?.field0c?.direction,acceleration:accelerations[p?.damage?.damageTagIndex??p?.damageDefinition?.tagIndex]??0,
   scale,velocity:[0,0,0],flagged:p?.['field34.bit7']===1&&p?.['field34.bit8']!==1});
  if(!a.change||!(a.magnitude*a.magnitude>C.ragdollMinimumSquared))continue;
  rows.push({clock:e.clock,order:e.order??0,value:a.change,spin:a.spin,limit:Math.max(C.bipedSpeedLimit,a.magnitude)});
 }
 return rows.sort((a,b)=>a.clock-b.clock||a.order-b.order);
}
// Biped definition +0x328 (read from guardian, riverworld and construct .map tags; the routine caps it at 0.7).
export const SPECIAL_DEATH_DEFINITION_LIMIT=Object.freeze({spartan:1.2,elite:2});
const f=Math.fround,sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],len=a=>Math.hypot(a[0],a[1],a[2]);
// 0x1801FB720: bodies in ragdoll order; the first body with a node is taken whatever its node,
// after that a body replaces the choice when its node is <= the hit node and above the choice's.
export function specialDeathBody(bodies,hitNode){
 if(!Number.isInteger(hitNode)||hitNode<0)return -1;
 let best=-1,chosen=-1;
 bodies.forEach((body,index)=>{const node=body.node;if(!Number.isInteger(node)||node<0)return;
  if(best===-1||(node<=hitNode&&node>best)){best=node;chosen=index;}});
 return chosen;
}
// Stand-in for the two unrecorded draws: a fixed hash of the death's identity, mapped to [0, 1].
export function specialDeathDraws(key){
 let h=2166136261;for(const c of String(key)){h^=c.charCodeAt(0);h=Math.imul(h,16777619)>>>0;}
 const next=()=>{h=(Math.imul(h,0x19660D)+0x3C6EF35F)>>>0;return (h>>>16)/65535;};
 return {magnitude:next(),lift:next(),source:'stand-in for the unrecorded TLS+0x550 seed'};
}
// bodies: [{mass, position:[x,y,z] world centre of mass}]; velocity: the object's velocity before
// the impulse; direction: damage direction; draws: {magnitude, lift} each in [0, 1].
// Types 2 and 4 return, per body, the change from the object's velocity (frame-relative when a
// frame velocity is given): the caller's bodies all hold that velocity when the ragdoll is created.
export function specialDeathImpulse({type,bodies,hitBody,direction,velocity,definitionLimit,draws,frameVelocity=null}){
 if(type!==1&&type!==2&&type!==4)return {status:'none',reason:'no-special-death-type',velocities:null};
 if(!Array.isArray(bodies)||!bodies.length||!Number.isInteger(hitBody)||hitBody<0||hitBody>=bodies.length)return {status:'none',reason:'hit-body-unavailable',velocities:null};
 if(!Array.isArray(direction)||!direction.every(Number.isFinite)||!Array.isArray(velocity)||!velocity.every(Number.isFinite))return {status:'none',reason:'direction-or-velocity-unavailable',velocities:null};
 if(type!==1){
  const length=f(Math.sqrt(f(f(f(direction[0]*direction[0])+f(direction[1]*direction[1]))+f(direction[2]*direction[2]))));
  if(!(Math.abs(length)>=SPECIAL_DEATH_PUSH.minimumLength))return {status:'none',reason:'direction-without-length',velocities:null};
  const d=direction.map(c=>f(c*f(1/length))),known=Array.isArray(frameVelocity)&&frameVelocity.every(Number.isFinite);
  const relative=known?velocity.map((c,i)=>f(c-frameVelocity[i])):velocity.map(f);
  let along=f(f(f(relative[0]*d[0])+f(relative[1]*d[1]))+f(relative[2]*d[2]));if(!(along>0))along=0;
  const push=f(length-along);
  if(!(push>0))return {status:'none',reason:'already-moving-with-the-hit',velocities:null,along,length};
  const change=d.map(c=>f(c*push));
  return {status:known?'native':'approximate',reason:null,velocities:bodies.map(()=>change.slice()),push,along,length,direction:d,unresolved:known?[]:['moving-reference-frame-velocity-taken-as-zero']};
 }
 if(!Number.isFinite(definitionLimit)||!(draws?.magnitude>=0&&draws.magnitude<=1&&draws.lift>=0&&draws.lift<=1))return {status:'none',reason:'definition-or-draws-unavailable',velocities:null};
 const C=SPECIAL_DEATH_IMPULSE;
 let magnitude=f(f(draws.magnitude*C.magnitude[1])+C.magnitude[0]),lift=f(f(draws.lift*C.lift[1])+C.lift[0]);
 const speed=len(velocity);let x=speed/C.speedScale;x=1>Math.max(x,0)?(x>0?x:0):1;x*=.5;
 const dl=len(direction);
 if(speed!==0&&dl!==0){const along=dot(direction,velocity)/(dl*speed);if(along<0)x-=along*.5;}
 const factor=x*.5+.5;lift*=factor;magnitude*=factor;
 let total=0;const com=[0,0,0];
 for(const body of bodies){const m=Math.trunc(body.mass);total+=m;for(let i=0;i<3;i++)com[i]+=body.position[i]*m;}
 if(!(total>0))return {status:'none',reason:'ragdoll-mass-unavailable',velocities:null};
 for(let i=0;i<3;i++)com[i]/=total;
 const arm=sub(bodies[hitBody].position,com),armLength=len(arm);
 if(!(armLength>C.minimumArm))return {status:'none',reason:'hit-body-at-centre-of-mass',velocities:null};
 const axis=arm.map(v=>v/armLength),across=dot(direction,axis),tangent=direction.map((v,i)=>v-axis[i]*across),tl=len(tangent);
 if(tl===0)return {status:'none',reason:'direction-along-arm',velocities:null};
 const scale=Math.min(definitionLimit,C.definitionLimit)*magnitude,push=tangent.map(v=>v/tl*scale);
 const projections=bodies.map(body=>dot(sub(body.position,com),axis)),maximum=projections.reduce((a,p)=>p>a?p:a,0);
 if(!(maximum>0))return {status:'none',reason:'no-body-toward-hit',velocities:null};
 const velocities=projections.map((p,i)=>{let w=(p<0?C.oppositeSide:1)*p/maximum;if(i===hitBody)w+=w;return [push[0]*w,push[1]*w,push[2]*w+lift];});
 return {status:'approximate',reason:null,velocities,factor,magnitude,lift,centreOfMass:com,axis,tangent:tangent.map(v=>v/tl),unresolved:['special-death-draws-use-unrecorded-seed']};
}
