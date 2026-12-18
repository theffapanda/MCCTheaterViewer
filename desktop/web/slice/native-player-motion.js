// Player motion rebuilt from the film's own inputs with the engine's routines (halo3.dll b209d845).
// The engine moves every player biped by simulating it; the film's position rows are what the host
// replicated, and for the film owner they sit a median 0.08-0.09 wu away from where the engine
// puts that player (recording 6eef7f40). This module runs the same per-tick chain:
//
//  inputs (film command of tick T-1, verified exact against unit state on 1,560 ticks):
//   aim (unit +0x1AC) = film yaw/pitch;  stick (unit +0x1F4) = film throttle rotated by aim - facing
//  desired facing (unit +0x194): native-facing.js nativeDesiredFacing, grounded = the previous
//   tick's motor program is the ground program (exact on 1,554 of 1,559 ticks)
//  body turn (object +0x5C): ground program, moving: min(0.33 * angle, turning speed * dt);
//   airborne program: turning speed * dt, ending on the target (exact on 981/1,028 and 501/511);
//   "moving" is the facing mode of the base action the previous tick left (ground program 1803CEF3C,
//   action update 1803D6580; the same rule as native-facing.js NativeFacingTimeline): a move action
//   from a non-zero throttle, kept 6 more ticks once the throttle is zero, an airborne action left on
//   the landing tick (kept the same way), land_hard (impact >= 3.8) and idle leave the body alone.
//   Standoff bffc84a3 film owner vs the engine's pivot velocity (input +0x15C - stick intent), 1,467
//   ground ticks: the engine turns on 1,322 throttle ticks and on 46 ticks 1-7 after a release, never 8+;
//   gating on the throttle alone missed those 46 (now 0; one backward start, 3724, is still open).
//   Stationary turn clips (turn_left/turn_right root yaw past the 80 deg threshold) are not modelled
//   here: they need the animation set (native-facing.js does them).
//  pivot (unit +0x580): native-ground-velocity.js nativePivotUpdate, when a pose is supplied
//  requested velocity: nativeGroundMove / nativeAirborneVelocity (bit-exact given the same inputs)
//  jump (halo3.dll, traced 11-28 on the Standoff bffc84a3 owner recording, ticks 4..1563): the unit update
//   18037B6C8 counts the held button (unit +0x4A9: +1 per tick while control bit 1 is set, capped at 127, 0 when
//   it is up) before the motor program runs. The ground program update 1803CFAE0 counts its own ticks (M +0x1E,
//   +1 per ground tick up to 127; 127 from a landing, 0 from a jump) and, with the button down (a LEVEL, not a
//   press edge), jumps when +0x4A9 < ticks(0.30 s) = 18, M +0x1E x seconds per tick > 0.16 and the start check
//   1803CF490 accepts: no hard landing in progress (M +0x20 == 1 refuses). The start sets the velocity along the
//   body up to the biped jump velocity when it is below it (up = +z here), M +0x1E = 0 and +0x4A9 = 18, so a
//   press held into a landing still jumps on the first ground tick if it is under 18 ticks old, and a hold of 18+
//   never jumps. Applied after that tick's physics; enters the airborne program (flags 0xD next tick).
//   Not ported from 1803CF490: the moving-ground relative velocity (180397E4C) and the jump scale
//   1 - unit +0x3A4 x player information +0x38 (+0x3A4 is 0 on every recorded tick).
//  hard landing (1803CF7B8 on the landing, 1803CEAA8 each later ground tick, 1803CEF3C): the landing class and
//   length come from the contact phase's impact speed (unit +0x554 = 218FFC ground state +0x70, written by
//   2199C4 while the airborne-program input bit is set: the largest -normal . cached velocity over contacts
//   whose point lies more than 0.001 below the bottom sphere centre, origin z + radius). While M +0x20 == 1 (hard) the grounded motor update
//   passes the pre-step 1803B9A34 a flag that makes the input builder 1803B92AC use speed scale 0 (input
//   +0x28), and the jump start refuses. 1803CEAA8 ages M +0x22 and clears the state once it reaches the length
//   M +0x23. Recorded: impact 4.35 at 964 -> hard, 4 ticks, scale 0 on 965..968, the held jump refused there.
//  motor program: ground -> airborne after 11 unsupported ticks (0.18 s at 60 Hz) or a jump;
//   airborne -> ground on the tick a ground contact is found
//  input flags: bit 0, bit 2 = the previous tick's program was airborne, bit 3 = the previous tick's
//   contact phase found ground
//
// NOT the engine's code: the physics body. The engine hands the request to a rigid body whose
// contact solve cannot be reproduced from outside. What is used here, measured against the
// engine's own contact list: contacts exist within 0.0328 wu of the pill (radius 0.175), the body
// rests 0.0164 wu off a surface, a request may not approach a contact faster than closes that gap in
// one tick, the tangential part is kept, and the ground is the nearest contact whose normal z is at
// least cos(max slope). Off contacts (flat ground, air) the chain reproduces the engine exactly; at
// contacts (walls, ramp edges, crests) it is an approximation, so an optional anchor pulls the
// position slowly toward the film's rows to keep the difference bounded.
import {nativePlayerGroundIntent,nativePivotLocalVelocity,nativePivotUpdate,nativeGroundMove,nativeAirborneVelocity,NATIVE_MP_SPARTAN_SLOPE,NATIVE_MP_SPARTAN_PIVOT} from './native-ground-velocity.js';
import {nativeDesiredFacing,wrapAngle} from './native-facing.js';
import {nativeLandingState,NATIVE_MP_SPARTAN_LANDING} from './native-locomotion.js';

const f=Math.fround;
// Engine values read from native recordings and the H3EK mp_masterchief biped / globals.
// Speeds: the globals tag's player information block, the table halo3.dll indexes at globals +0x438 (walking,
// run forward / backward / sideways, run acceleration, sneak forward / backward / sideways, sneak acceleration,
// airborne acceleration). Read from the installed maps with
// crouch-locomotion-exporter --player-information: 0.512, 2.25, 2, 2, 9.6, 0.9, 0.65, 0.6, 4.8, 1.05, identical in
// cyberdyne, bunkerworld, construct, guardian, zanzibar, chill, descent, s3d_edge and 005_intro. The crouch
// speeds were 1.125 / 1 / 1 placeholders before; the run values and both accelerations equal what the
// recordings showed.
export const NATIVE_MP_SPARTAN_MOTION=Object.freeze({
 speeds:Object.freeze({forward:2.25,backward:2,sideways:2,acceleration:9.6,crouchForward:.9,crouchBackward:.65,crouchSideways:.6,crouchAcceleration:4.8,airborneAcceleration:1.05,restrictedForward:.512}),
 gravity:f(4.171259880065918),jumpVelocity:f(3.08),radius:.175,heightStanding:.725,heightCrouching:.5,
 cosMaxSlope:f(0.6427876353263855),movingTurningSpeed:f(486.2*Math.PI/180),unsupportedTicks:11,
 contactTolerance:.0328,restGap:.0164,contactRefreshTicks:4,contactEdgeReach:.0095,contactResponseFresh:true,contactPush:Object.freeze({c:2.92,a:.9,land:.015,fast:.03}),slope:NATIVE_MP_SPARTAN_SLOPE,pivot:NATIVE_MP_SPARTAN_PIVOT,landing:NATIVE_MP_SPARTAN_LANDING
});
const PROGRAM_GROUND=0,PROGRAM_AIRBORNE=1;
// Base action for the facing mode (native-facing.js): outside (a life's first tick), idle, move, airborne, land_hard.
const BASE_OUTSIDE=0,BASE_IDLE=1,BASE_MOVE=2,BASE_AIRBORNE=3,BASE_LAND=4,ACTION_HOLD_TICKS=6,LAND_SOFT=1,LAND_HARD=2;
// Jump and landing constants of halo3.dll: the held-button limit ticks(0.30 s) (180846C20) and the ground-tick
// minimum 0.16 s (180846B88) of 1803CFAE0; the 0.001 below the bottom sphere centre an impact contact needs (2199C4,
// 180846968).
const JUMP_HELD_SECONDS=f(.3),JUMP_GROUND_SECONDS=f(.16),IMPACT_BELOW=f(.001),COUNTER_MAX=127;
// 0F3A88 seconds -> ticks (f32 multiply by the rate, add a signed half, truncate).
const secondsToTicks=(seconds,rate)=>{const v=f(f(seconds)*f(rate));return Math.trunc(f(v+f(v<0?-.5:.5)));};
// 2199C4's impact speed: the largest -normal . velocity over the contacts whose point lies more than 0.001 below the
// bottom sphere centre (input position z + definition +0xC radius, 21A3D7..21A483), 0 when none, f32 as the engine
// sums it.
export function nativeLandingImpact(contacts,origin,velocity,radius){
 let impact=0;const z=f(f(f(origin[2])+f(radius))-IMPACT_BELOW);
 for(const c of contacts??[]){if(!c?.point||!(z>f(c.point[2])))continue;const n=c.normal,s=-f(f(f(f(n[1])*f(velocity[1]))+f(f(n[0])*f(velocity[0])))+f(f(n[2])*f(velocity[2])));if(s>impact)impact=s;}
 return impact;
}

const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],mul=(a,s)=>[a[0]*s,a[1]*s,a[2]*s],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],len=a=>Math.hypot(a[0],a[1],a[2]);
// Closest points of a segment and a triangle in plain numbers (12-17: the array version made ~60 small arrays per candidate
// triangle of every simulated tick). Same arithmetic in the same order, so the results are bit-identical.
// Results: ct* = closest point on the triangle, cs*/cp* = the pair of closestSegments, best* = the kept pair and its distance.
let ct0=0,ct1=0,ct2=0,cs0=0,cs1=0,cs2=0,cp0=0,cp1=0,cp2=0,bs0=0,bs1=0,bs2=0,bt0=0,bt1=0,bt2=0,bestDistance=Infinity;
function closestOnTriangle(p0,p1,p2,a,b,c){
 const a0=a[0],a1=a[1],a2=a[2],b0=b[0],b1=b[1],b2=b[2],c0=c[0],c1=c[1],c2=c[2];
 const ab0=b0-a0,ab1=b1-a1,ab2=b2-a2,ac0=c0-a0,ac1=c1-a1,ac2=c2-a2,ap0=p0-a0,ap1=p1-a1,ap2=p2-a2,d1=ab0*ap0+ab1*ap1+ab2*ap2,d2=ac0*ap0+ac1*ap1+ac2*ap2;if(d1<=0&&d2<=0){ct0=a0;ct1=a1;ct2=a2;return;}
 const bp0=p0-b0,bp1=p1-b1,bp2=p2-b2,d3=ab0*bp0+ab1*bp1+ab2*bp2,d4=ac0*bp0+ac1*bp1+ac2*bp2;if(d3>=0&&d4<=d3){ct0=b0;ct1=b1;ct2=b2;return;}
 const vc=d1*d4-d3*d2;if(vc<=0&&d1>=0&&d3<=0){const s=d1/(d1-d3);ct0=a0+ab0*s;ct1=a1+ab1*s;ct2=a2+ab2*s;return;}
 const cq0=p0-c0,cq1=p1-c1,cq2=p2-c2,d5=ab0*cq0+ab1*cq1+ab2*cq2,d6=ac0*cq0+ac1*cq1+ac2*cq2;if(d6>=0&&d5<=d6){ct0=c0;ct1=c1;ct2=c2;return;}
 const vb=d5*d2-d1*d6;if(vb<=0&&d2>=0&&d6<=0){const s=d2/(d2-d6);ct0=a0+ac0*s;ct1=a1+ac1*s;ct2=a2+ac2*s;return;}
 const va=d3*d6-d5*d4;if(va<=0&&d4-d3>=0&&d5-d6>=0){const s=(d4-d3)/((d4-d3)+(d5-d6));ct0=b0+(c0-b0)*s;ct1=b1+(c1-b1)*s;ct2=b2+(c2-b2)*s;return;}
 const k=1/(va+vb+vc),u=vb*k,w=vc*k;ct0=a0+(ab0*u+ac0*w);ct1=a1+(ab1*u+ac1*w);ct2=a2+(ab2*u+ac2*w);
}
function closestSegments(p1,q1,p2,q2){
 const d10=q1[0]-p1[0],d11=q1[1]-p1[1],d12=q1[2]-p1[2],d20=q2[0]-p2[0],d21=q2[1]-p2[1],d22=q2[2]-p2[2],r0=p1[0]-p2[0],r1=p1[1]-p2[1],r2=p1[2]-p2[2];
 const a=d10*d10+d11*d11+d12*d12,e=d20*d20+d21*d21+d22*d22,g=d20*r0+d21*r1+d22*r2;let s,t;
 if(a<=1e-12&&e<=1e-12){cs0=p1[0];cs1=p1[1];cs2=p1[2];cp0=p2[0];cp1=p2[1];cp2=p2[2];return;}
 if(a<=1e-12){s=0;t=Math.min(1,Math.max(0,g/e));}
 else{const c=d10*r0+d11*r1+d12*r2;if(e<=1e-12){t=0;s=Math.min(1,Math.max(0,-c/a));}
  else{const b=d10*d20+d11*d21+d12*d22,den=a*e-b*b;s=den>1e-12?Math.min(1,Math.max(0,(b*g-c*e)/den)):0;t=(b*s+g)/e;if(t<0){t=0;s=Math.min(1,Math.max(0,-c/a));}else if(t>1){t=1;s=Math.min(1,Math.max(0,(b-c)/a));}}}
 cs0=p1[0]+d10*s;cs1=p1[1]+d11*s;cs2=p1[2]+d12*s;cp0=p2[0]+d20*t;cp1=p2[1]+d21*t;cp2=p2[2]+d22*t;
}
function keepCloser(s0,s1,s2,t0,t1,t2){const d=Math.hypot(s0-t0,s1-t1,s2-t2);if(d<bestDistance){bestDistance=d;bs0=s0;bs1=s1;bs2=s2;bt0=t0;bt1=t1;bt2=t2;}}
// [point on the segment, point on the triangle, distance], or null when the distance is above `limit`.
function closestSegmentTriangle(s0,s1,a,b,c,limit){
 const u0=b[0]-a[0],u1=b[1]-a[1],u2=b[2]-a[2],w0=c[0]-a[0],w1=c[1]-a[1],w2=c[2]-a[2],n0=u1*w2-u2*w1,n1=u2*w0-u0*w2,n2=u0*w1-u1*w0;
 const d0=(s0[0]-a[0])*n0+(s0[1]-a[1])*n1+(s0[2]-a[2])*n2,d1=(s1[0]-a[0])*n0+(s1[1]-a[1])*n1+(s1[2]-a[2])*n2;
 if(d0*d1<0){const k=d0/(d0-d1),x0=s0[0]+(s1[0]-s0[0])*k,x1=s0[1]+(s1[1]-s0[1])*k,x2=s0[2]+(s1[2]-s0[2])*k;closestOnTriangle(x0,x1,x2,a,b,c);if(Math.hypot(ct0-x0,ct1-x1,ct2-x2)<1e-7){const x=[x0,x1,x2];return [x,x,0];}}
 bestDistance=Infinity;
 closestOnTriangle(s0[0],s0[1],s0[2],a,b,c);keepCloser(s0[0],s0[1],s0[2],ct0,ct1,ct2);closestOnTriangle(s1[0],s1[1],s1[2],a,b,c);keepCloser(s1[0],s1[1],s1[2],ct0,ct1,ct2);
 closestSegments(s0,s1,a,b);keepCloser(cs0,cs1,cs2,cp0,cp1,cp2);closestSegments(s0,s1,b,c);keepCloser(cs0,cs1,cs2,cp0,cp1,cp2);closestSegments(s0,s1,c,a);keepCloser(cs0,cs1,cs2,cp0,cp1,cp2);
 return bestDistance>limit?null:[[bs0,bs1,bs2],[bt0,bt1,bt2],bestDistance];
}
// Contacts of an upright pill standing at `feet`. triangles(min, max, visit(a, b, c, twoSided))
// supplies candidate collision triangles (plain [x, y, z] arrays, wound to face their plane).
// Each contact: {normal, gap} with gap = distance from the pill surface to the triangle.
export function nativePillContacts(triangles,feet,radius,height,reach){
 if(typeof triangles!=='function')throw Error('Collision triangle provider required');
 const s0=[feet[0],feet[1],feet[2]+radius],s1=[feet[0],feet[1],feet[2]+Math.max(radius,height-radius)],R=radius+reach,out=[];
 triangles([feet[0]-R,feet[1]-R,feet[2]-reach],[feet[0]+R,feet[1]+R,feet[2]+height+reach],(a,b,c,twoSided=false)=>{
  const hit=closestSegmentTriangle(s0,s1,a,b,c,R);if(!hit)return;
  const fn=cross(sub(b,a),sub(c,a)),fl=len(fn);if(!(fl>0))return;const face=mul(fn,1/fl);
  if(!twoSided&&dot(sub(hit[0],a),face)<-1e-6)return;
  const normal=hit[2]>1e-6?mul(sub(hit[0],hit[1]),1/hit[2]):face;
  out.push({normal,gap:hit[2]-radius,point:hit[1],face:dot(normal,face)>.9999,key:a[0]+','+a[1]+','+a[2]+','+b[0]+','+b[1]+','+b[2]+','+c[0]+','+c[1]+','+c[2]});
 });
 return out;
}
// The contacts the engine's body lists, from the per-triangle closest points. Measured against the contact
// points of halo3.dll's physics probe at the engine's own positions (film 6eef7f40, recording player, the 203
// ticks on which its list was rebuilt): the engine has one contact per surface, with the triangle's face
// normal wherever the pill touches the face, and an edge or corner contact only where no face contact points
// the same way. Taking every triangle's closest point (the earlier rule) gave the engine's set on 84 of the 203
// ticks, with extra tilted edge contacts of neighbouring triangles on 119; face contacts plus an edge contact
// only when nothing kept lies within 50 degrees of it gives the engine's set on 188, with the same normals and
// distances (median difference 0.0000, p90 0.0008 wu).
const CONTACT_EDGE_COS=Math.cos(50*Math.PI/180);
function nativeContactManifold(contacts,tolerance,edgeTolerance=tolerance){
 const near=contacts.filter(c=>c.gap<=tolerance),kept=near.filter(c=>c.face);
 for(const c of near.filter(c=>!c.face&&c.gap<=edgeTolerance).sort((x,y)=>x.gap-y.gap))if(!kept.some(k=>dot(k.normal,c.normal)>CONTACT_EDGE_COS))kept.push(c);
 return kept;
}

// Damage acceleration on a living biped simulated on this machine (the film owner).
// Traced (halo3.dll): 0x180373BEC magnitude = biped definition +0x14 x jpt! +0x40, bipeds need more than 0.3;
// 0x1803774BC keeps the speed along the push within max(8, magnitude); the living biped handler 0x1803DF244 halves it
// and tilts it up (normalize(direction) + 0.45 z, renormalised).
// Measured (MCC state stream, Assembly 4127F544 + Citadel 2E98E608, 12-07): on the owner the velocity change on the tick
// after the aftermath is 0.97-1.00 x (0.5 x magnitude) exactly along that tilted direction (28 hits, magnitudes 1.8-3.6,
// ground and air; Citadel damage tag 7519 arrives beside 7518 with aftermath bit 8 set and adds nothing, as traced), that tick's position step already uses it, and it stays (0.95 one tick on, less gravity): a grounded
// owner leaves the ground at once (12 of 12 at magnitude 3.6 / 4.2). Other players show a one-tick change of twice that
// (the host's row plus the local push) and are back on their film rows the tick after (200 hits): nothing is added there.
// `large` (squared push above 1.96, the handler's own test) is what moves a grounded unit to the airborne program here;
// below it the one grounded sample (magnitude 0.6) kept 0.38 of the change a tick on, as the ground move would leave it.
export const LIVING_DAMAGE_PUSH=Object.freeze({threshold:.3,speedLimit:8,living:.5,tilt:.45,large:1.96});
export function nativeLivingDamagePush(velocity,direction,magnitude){
 const C=LIVING_DAMAGE_PUSH;if(!Array.isArray(direction)||!direction.every(Number.isFinite)||!(magnitude>C.threshold))return null;
 const L=Math.hypot(direction[0],direction[1],direction[2]);if(!(L>1e-4))return null;
 const u=[direction[0]/L,direction[1]/L,direction[2]/L],along=velocity[0]*u[0]+velocity[1]*u[1]+velocity[2]*u[2];
 const total=Math.max(Math.min(Math.max(C.speedLimit,magnitude)-along,magnitude),0);if(!(total>0))return null;
 const t=[u[0],u[1],u[2]+C.tilt],k=total*C.living/Math.hypot(t[0],t[1],t[2]);
 return {change:[t[0]*k,t[1]*k,t[2]*k],large:total*total>C.large};
}

// The engine's melee physics mode: the velocity a unit gets while it lunges or dashes at its melee target
// (halo3.dll physics\character_physics_mode_melee.cpp: update 0x180204168 -> 0x1802046BC, target point 0x1802042C4,
// speed for a distance 0x180203DDC, LUNGE_TICK estimate 0x180204600, exit clamp 0x180203F4C).
// All distances inside are world units per LUNGE_TICK; velocities in and out are world units per second.
// Measured against MCC's own unit (Citadel 2E98E608 owner lunges 6614, 8619, 9680, one step at a time from MCC's previous
// state): every LUNGE_TICK of the ramp (4, 8, 12 wu/s), the cruise and the three-LUNGE_TICK slowdown within 0.25 wu/s, and the
// slowdown starts on MCC's LUNGE_TICK with targetRadius 0.1 (0.2 and 0.3 start it a LUNGE_TICK early). targetRadius stands for the
// target-size term of 0x1803805A4 (input +0xD4), which is not traced; the two mode flags (bit 0 'air', bit 1) are not
// traced either and are left clear, which is what the measured lunges fit.
const LUNGE_TICK=1/60,LUNGE_RATE=60;
const lungeLen=v=>Math.hypot(v[0],v[1],v[2]),lungeDot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const lungeRound=x=>Math.trunc(x+(x>=0?.5:-.5));// cvttss2si(x + copysign(0.5))
export const MELEE_LUNGE=Object.freeze({maxSpeed:12,rampTicks:3,nearMargin:.1,airMargin:.15,leadTicks:3,leadLimit:.5,
 targetRadius:.15,retargetDistance:5,retargetRate:18.849556,tickLimit:30,endScale:1.5,endLimit:3.5,exitSlack:.8,exitPull:1.2,exitRise:.3});
// 0x180203DDC: per-LUNGE_TICK speed for a distance; `ticks` is the mode's countdown (+0xC), `air` its flag bit 0.
export function nativeMeleeLungeSpeed(distance,ticks,air){
 const C=MELEE_LUNGE,margin=air?C.airMargin:C.nearMargin,cap=C.maxSpeed*LUNGE_TICK;
 let s=distance*.75*.5;if(ticks>1&&distance>margin)s=Math.max(s,2*(distance-margin)/(ticks-1));
 return cap>Math.max(s,.001)?Math.max(s,.001):cap;
}
// 0x180204600: ticks the lunge needs for a distance.
function lungeEstimate(mode,distance){
 const d=mode.range?Math.min(mode.range,distance):distance,v=nativeMeleeLungeSpeed(d,mode.countdown,mode.air);
 if(v<.001)return 6;
 const ramp=Math.max((v+v)*.5+v*3*.5,0)+v*4*.5;return Math.max((d-ramp)/v+6,1e-4);
}
// 0x1802042C4: the point to lunge at, the direction to it, the distance and LUNGE_TICK estimate.
function lungeAim(mode,own,target,targetVelocity,radius,fallback){
 const C=MELEE_LUNGE;let d=[target[0]-own[0],target[1]-own[1],target[2]-own[2]],L=lungeLen(d),reach;
 if(L>1e-4){const keep=Math.max(0,radius-(mode.flag1&&!mode.air?.1:0))+(mode.air?C.airMargin:C.nearMargin);reach=Math.max(L-keep,1e-4);const k=reach/L;d=[d[0]*k,d[1]*k,d[2]*k];}else reach=1e-4;
 const t=Math.min(C.leadTicks,lungeEstimate(mode,reach))*LUNGE_TICK;let lead=[targetVelocity[0]*t,targetVelocity[1]*t,targetVelocity[2]*t];
 const ll=lungeLen(lead);if(ll>C.leadLimit)lead=lead.map(x=>x*C.leadLimit/ll);
 d=[d[0]+lead[0],d[1]+lead[1],d[2]+lead[2]];let distance=Math.max(lungeLen(d),1e-4),clipped=false;const ticks=lungeEstimate(mode,distance);
 if(mode.range&&distance>mode.range){const k=mode.range/distance;d=d.map(x=>x*k);distance=mode.range;clipped=true;}
 const n=lungeLen(d),direction=n>0?[d[0]/n,d[1]/n,d[2]/n]:fallback.slice();
 return {direction,distance,ticks,clipped};
}
// reference: the velocity the exit clamp holds the unit against (mode +0x1C; its writer is not traced, the unit's own
// velocity when the mode starts is used: MCC keeps a finished lunge's small rest velocity, which a target's would not).
export function nativeMeleeLungeStart({airborne=false,flag1=false,range=0,countdown=0,reference=[0,0,0]}={}){
 return {air:!!airborne,flag1:!!flag1,range,countdown,reference:reference.slice(),lunging:false,decelerating:false,done:false,direction:[0,0,0],approach:0,targetVelocity:[0,0,0],
  distance:0,speed:0,remaining:0,count:0,limit:0,endSpeed:0,decel:0};
}
// One LUNGE_TICK of 0x1802046BC. `velocity` is the unit's own velocity after the previous LUNGE_TICK's move; target null = no target.
// Returns {velocity, finished}; the caller keeps `velocity` as the unit's velocity for this LUNGE_TICK's move.
export function nativeMeleeLungeTick(mode,{position,velocity,targetPosition=null,targetVelocity=[0,0,0],targetRadius=0,forward=[1,0,0]}){
 const C=MELEE_LUNGE;let v=velocity.slice();const limitFor=t=>Math.min(C.tickLimit,lungeRound((mode.air?6:2)+t));
 if(targetPosition){
  const a=lungeAim(mode,position,targetPosition,targetVelocity,targetRadius,forward);
  if(!mode.lunging){
   mode.direction=a.direction;mode.approach=lungeDot(a.direction,targetVelocity);mode.targetVelocity=targetVelocity.slice();mode.distance=a.distance;mode.remaining=0;mode.count=0;
   mode.limit=limitFor(a.ticks);mode.speed=nativeMeleeLungeSpeed(a.distance,mode.countdown,mode.air);v=[0,0,0];mode.lunging=true;
  }else{
   const turn=Math.acos(Math.min(1,Math.max(-1,lungeDot(a.direction,mode.direction))))/LUNGE_TICK;
   if(C.retargetDistance>a.distance&&C.retargetRate>turn){
    const along=Math.max(lungeDot(v,mode.direction),0);v=v.map((x,i)=>x-mode.direction[i]*along+a.direction[i]*along);
    mode.direction=a.direction;mode.targetVelocity=targetVelocity.slice();mode.distance=a.distance;
    if(!mode.decelerating){mode.limit=Math.max(mode.limit,limitFor(a.distance));mode.speed=Math.max(mode.speed,nativeMeleeLungeSpeed(a.distance,mode.countdown,mode.air));}
   }else mode.lunging=false;
  }
 }
 if(mode.lunging){
  const s=mode.speed,step=s/C.rampTicks,u=mode.direction;let p=v.map(x=>x*LUNGE_TICK);
  const stop=Math.max(s*3*.5,0),cur=lungeDot(u,p),closing=-LUNGE_TICK*lungeDot(mode.targetVelocity,u),extra=closing>0||mode.air||mode.flag1?closing*C.endScale:0;
  const coast=Math.max(2.5*cur,0),next=Math.max(2.5*cur+2*step,0);
  if(.001>s){mode.decelerating=mode.done=true;mode.remaining=0;}
  else if(!mode.decelerating&&coast+extra<mode.distance&&mode.limit-mode.count>3){
   if(mode.count<3&&mode.distance>next+extra){
    const add=Math.min(step,s-cur),left=3-mode.count;p=p.map((x,i)=>x+u[i]*add);
    mode.remaining=Math.trunc(lungeRound(Math.ceil((mode.distance-((add+cur+s)*.5*left+stop))/s))+left+2);
   }else mode.remaining=Math.trunc(lungeRound(Math.ceil((mode.distance-stop)/s))+2);
  }else{
   const speed=lungeLen(p),w=speed>0?p.map(x=>x/speed):[0,0,0];
   if(!mode.decelerating){
    const cap=Math.min(C.endLimit,Math.max(mode.approach*C.endScale,0))*LUNGE_TICK;
    mode.endSpeed=Math.min(Math.max(0,-closing*C.endScale),cap);mode.decelerating=true;mode.decel=(speed-mode.endSpeed)/C.rampTicks;if(!(mode.decel>1e-4))mode.done=true;
   }
   mode.remaining=0;
   if(!mode.done){
    if(mode.endSpeed>speed)mode.done=true;
    else if(mode.endSpeed>speed-mode.decel){const cut=speed-mode.endSpeed;p=p.map((x,i)=>x-w[i]*cut);mode.done=true;}
    else{p=p.map((x,i)=>x-w[i]*mode.decel);mode.remaining=lungeRound(Math.ceil(speed/mode.decel-.5));}
   }
  }
  v=p.map(x=>f(x*LUNGE_RATE));
 }
 mode.count++;
 let finished=true;
 if(!(mode.distance>C.retargetDistance)&&mode.lunging&&!mode.done&&mode.remaining>0)finished=mode.count>=mode.limit+6;
 if(finished)v=nativeMeleeLungeExit(v,mode.reference);
 return {velocity:v,finished};
}
// 0x180203F4C: the velocity a finished lunge leaves the unit with, held against the reference velocity (mode +0x1C).
export function nativeMeleeLungeExit(velocity,reference){
 const C=MELEE_LUNGE;let v=velocity.slice();const speed=lungeLen(v),most=lungeLen(reference)+C.exitSlack;
 if(speed>most)v=v.map(x=>x*most/speed);
 const d=[reference[0]-v[0],reference[1]-v[1],reference[2]-v[2]],dl=lungeLen(d);
 if(dl>C.exitPull){const w=d.map(x=>x/dl),pull=Math.min(dl-C.exitPull,-lungeDot(v,w));if(pull>0)v=v.map((x,i)=>x+w[i]*pull);}
 if(v[2]-reference[2]>C.exitRise)v[2]=reference[2]+C.exitRise;
 return v.map(f);
}

// One life. inputs(tick) ->{yaw, throttle: [x, y], jump: boolean, crouch: 0..1, speedScale?, gravityScale?} for the film
// command stored at that tick (the engine applies command T-1 on tick T), or null.
// Options: triangles (see nativePillContacts), pose(tick, {origin, forward, up}) -> {pelvis,
// leftFoot, rightFoot} world positions of the pre-IK pose or null, anchor(tick) -> film row position
// or null, anchorRate (fraction of the difference removed per tick, 0 disables), start {position,
// velocity, yaw}.
const MOTION_ROWS=[['positions',3],['velocities',3],['facings',1],['bodies',1],['programs',1],['groundeds',1],['impacts',1],['landings',3],['requests',3],['teleports',1]];
export class NativePlayerMotion{
 constructor(begin,inputs,{triangles,pose=null,anchor=null,anchorRate=0,anchorLag=0,anchorDeadband=0,anchorVerticalDeadband=null,start,rate=60,biped=NATIVE_MP_SPARTAN_MOTION,trace=null,hosted=false,pushes=null,melee=null,teleport=null}={}){
  // teleport(tick) -> null, or {position, forward} when a teleporter sends this unit on that tick (sendTeleport).
  this.teleport=typeof teleport==='function'?teleport:null;
  // melee(tick) -> null, or {begin, target: {position, velocity} | null} while the unit is in the engine's melee physics
  // mode on that tick (a lunge at its melee target, nativeMeleeLungeTick); begin marks the mode's first tick.
  this.melee=typeof melee==='function'?melee:null;
  // pushes(tick) -> [{direction, magnitude}] for the damage aftermaths on this unit at that tick, or null.
  this.pushes=typeof pushes==='function'?pushes:null;
  // hosted: the physics body is halo3.dll's own Havok body in the native helper (living-step); a producer drives
  // prepare(tick) / complete(prepared, result) and fill() never steps here.
  this.hosted=!!hosted;
  this.trace=trace;// test hook: trace(tick, {local, request, velocity, pivot}) after each step
  this.anchorLag=anchorLag;this.anchorDeadband=anchorDeadband;this.anchorVerticalDeadband=anchorVerticalDeadband;
  if(!Number.isInteger(begin)||typeof inputs!=='function'||typeof triangles!=='function')throw Error('Life start, film inputs and collision required');
  if(!Array.isArray(start?.position)||!Number.isFinite(start?.yaw))throw Error('Start position and yaw required');
  // Collision queries carry the tick being stepped (4th argument), so a provider can pose moving surfaces (device
  // machines) for that tick. The surface is taken where it stands at the end of the tick; it carries no velocity
  // (the engine's moving-ground relative velocity, 180397E4C, is not ported), so a rider follows a rising surface
  // through the contact response and trails it by the per-tick rise.
  this.contactTick=begin;const source=triangles;triangles=(lo,hi,visit)=>source(lo,hi,visit,this.contactTick);
  Object.assign(this,{begin,inputs,triangles,pose,anchor,anchorRate,rate,biped,dt:f(1/rate),length:0});
  this.maxStep=f(biped.movingTurningSpeed*this.dt);
  this.state={position:[...start.position],velocity:[...(start.velocity??[0,0,0])],facing:start.yaw,body:start.yaw,quadrant:-1,program:start.airborne?PROGRAM_AIRBORNE:PROGRAM_GROUND,unsupported:0,
   grounded:!!start.grounded,normal:[0,0,1],pivot:{pivot:[0,0],active:false},stick:[0,0],crouched:false,crouch:0,
   base:BASE_OUTSIDE,hold:0,landType:0,landTicks:0,landAge:0,
   // unit +0x4A9 (held jump ticks) and ground program M +0x1E (ground ticks); both read 0 / 127 at the recorded spawn.
   jumpHeld:start.jumpHeld??0,groundTicks:start.groundTicks??COUNTER_MAX};
  this.jumpHeldTicks=secondsToTicks(JUMP_HELD_SECONDS,rate);
  this.grow(256);this.detect(this.state,0);this.store(this.state);
 }
 grow(n){const copy=(Type,old,width)=>{const a=new Type(n*width);if(old)a.set(old.subarray(0,this.length*width));return a;};
  this.positions=copy(Float64Array,this.positions,3);this.velocities=copy(Float32Array,this.velocities,3);this.facings=copy(Float32Array,this.facings,1);this.bodies=copy(Float32Array,this.bodies,1);
  this.programs=copy(Uint8Array,this.programs,1);this.groundeds=copy(Uint8Array,this.groundeds,1);this.impacts=copy(Float32Array,this.impacts,1);this.landings=copy(Uint8Array,this.landings,3);this.requests=copy(Float32Array,this.requests,3);this.teleports=copy(Uint8Array,this.teleports,1);this.capacity=n;this.snapshots??=[];}
 store(s){if(this.length===this.capacity)this.grow(this.capacity*2);const i=this.length++;this.positions.set(s.position,3*i);this.velocities.set(s.velocity,3*i);this.facings[i]=s.facing;this.bodies[i]=s.body;this.programs[i]=s.program;this.groundeds[i]=Number(s.grounded);this.impacts[i]=s.impact??0;this.landings[3*i]=s.landType;this.landings[3*i+1]=s.landTicks;this.landings[3*i+2]=s.landAge;this.requests.set(s.request??s.velocity,3*i);this.teleports[i]=s.teleported?1:0;s.teleported=false;}
 height(crouch){const b=this.biped;return b.heightStanding+(b.heightCrouching-b.heightStanding)*crouch;}
 // Contact phase: the nearest walkable contact within the tolerance is the ground.
 detect(s,crouch){
  const b=this.biped,contacts=this.cached(nativeContactManifold(nativePillContacts(this.triangles,s.position,b.radius,this.height(crouch),b.contactTolerance+.05),b.contactTolerance,b.restGap+(b.contactEdgeReach??b.contactTolerance)));
  let ground=null;for(const c of contacts)if(c.gap<=b.contactTolerance&&c.normal[2]>=b.cosMaxSlope&&(!ground||c.gap<ground.gap))ground=c;
  s.grounded=!!ground;if(ground)s.normal=ground.normal;return contacts;
 }
 // Optional contact list memory (biped.contactRefreshTicks > 1): a surface keeps the normal of its last refresh,
 // its gap is always current, new surfaces are added and lost ones dropped at once. The engine's list behaves
 // this way with a period of 4 ticks (216 of 339 list changes in the probe were 4 ticks apart).
 cached(fresh){
  this.fresh=fresh;const period=this.biped.contactRefreshTicks??1;if(!(period>1))return this.contacts=fresh;
  const cache=this.contactCache??=new Map(),seen=new Set();let added=false;
  const id=c=>c.key+(c.face?'|f':'|e');
  for(const c of fresh){const k=id(c);seen.add(k);const old=cache.get(k);if(old)old.gap=c.gap;else{cache.set(k,{...c});added=true;}}
  for(const key of [...cache.keys()])if(!seen.has(key))cache.delete(key);
  this.contactAge=added?0:(this.contactAge??0)+1;
  if(this.contactAge>=period){for(const c of fresh)cache.get(id(c)).normal=c.normal;this.contactAge=0;}
  return this.contacts=[...cache.values()];
 }
 step(tick){this.complete(this.prepare(tick),null);}
 // The next tick to step and the request it hands the physics body (hosted mode: one living-step body row).
 get next(){return this.begin+this.length;}
 prepare(tick){
  if(tick!==this.next)throw Error('Consecutive motion tick required');this.contactTick=tick;
  const s=this.state,b=this.biped,dt=this.dt,command=this.inputs(tick-1),before=this.inputs(tick-2);
  // Damage pushes of the previous tick's aftermaths enter before this tick's move (nativeLivingDamagePush).
  let pushed=null;const unpushed=s.velocity;
  if(this.pushes&&!this.hosted)for(const p of this.pushes(tick-1)||[]){
   const r=nativeLivingDamagePush(s.velocity,p.direction,p.magnitude);if(!r)continue;pushed=pushed?pushed.map((x,i)=>x+r.change[i]):r.change.slice();
   s.velocity=[f(s.velocity[0]+r.change[0]),f(s.velocity[1]+r.change[1]),f(s.velocity[2]+r.change[2])];
   if(r.large&&s.program!==PROGRAM_AIRBORNE){s.program=PROGRAM_AIRBORNE;s.unsupported=0;}
  }
  const aim=command?command.yaw:s.facing,film=command?.throttle??[0,0],crouch=command?.crouch??0,wasAir=s.program===PROGRAM_AIRBORNE,wasGrounded=s.grounded;
  // Desired facing and body turn.
  const desired=nativeDesiredFacing(aim,film,!wasAir,s.quadrant);s.quadrant=desired.quadrant;s.facing=desired.yaw;
  const previousBody=s.body,turn=wrapAngle(s.facing-s.body),moveRequest=Math.hypot(film[0],film[1])>1e-4,entryVelocityZ=s.velocity[2];
  if(wasAir)s.body=Math.abs(turn)<=this.maxStep?s.facing:wrapAngle(s.body+Math.sign(turn)*this.maxStep);
  else if(s.base===BASE_MOVE||s.base===BASE_AIRBORNE)s.body=wrapAngle(s.body+Math.sign(turn)*Math.min(Math.abs(turn)*.33,this.maxStep));
  // Throw start (unit action 0x38, 1803B1A4C, on this tick's control bit 29 edge): the body is brought to within half a
  // turn step (turning speed * dt / 2) of the aim, the nearest such yaw, with no pivot term for the jump. Standoff
  // bffc84a3 owner, both throws in 4..1563: engine object forward at 129 / 204 = aim -+ 0.14143 (rule 0.141426) from
  // 1.597 / 0.506. The writer in halo3.dll is not located (not 0x180379D80 / 0x1803B9090 / the throw start's callees).
  const turned=s.body;
  if(this.inputs(tick)?.throwStart){const h=f(this.maxStep*.5),d=wrapAngle(s.body-aim);if(Math.abs(d)>h)s.body=wrapAngle(aim+Math.sign(d)*h);}
  // Stick in the facing frame.
  const m=Math.hypot(film[0],film[1]),unit=m>1?[film[0]/m,film[1]/m]:film,d=wrapAngle(aim-s.facing),cd=Math.cos(d),sd=Math.sin(d);
  s.stick=[f(unit[0]*cd-unit[1]*sd),f(unit[0]*sd+unit[1]*cd)];
  const flags=1|(wasAir?4:0)|(wasGrounded?8:0),forward=[f(Math.cos(s.facing)),f(Math.sin(s.facing)),0];
  const intent=nativePlayerGroundIntent({throttle:s.stick,crouch,ignoreCrouch:wasAir,speeds:b.speeds});
  // Pivot: the value left by the previous tick's pose drives this tick's term.
  let local=intent.local;
  if(!wasAir&&s.pivot.active){
   const pv=nativePivotLocalVelocity({previousForward:[Math.cos(previousBody),Math.sin(previousBody),0],forward:[Math.cos(turned),Math.sin(turned),0],up:[0,0,1],pivot:[s.pivot.pivot[0],s.pivot.pivot[1],0],ticksPerSecond:this.rate});
   local=[f(local[0]+pv[0]),f(local[1]+pv[1]),0];
  }
  // Player movement traits (slice/player-traits.js): the builder 1803B92AC hands the move the speed multiplier as
  // input +0x28 (ground desired speed and airborne wanted velocity) and globals gravity x the gravity multiplier as
  // input +0x154. A CTF flag carrier on Standoff bffc84a3 moves at 0.75: without it the unaided chain drifted 4.7 wu
  // from the engine over 1,557 ticks, with it 0.54.
  // A hard landing still in progress (M +0x20 == 1 when the grounded motor update calls the pre-step) zeroes the
  // scale before the traits are read (1803CEF3C sete r9b -> 1803B92AC xmm6 = 0, skipping 1803B9114).
  const landingLock=!wasAir&&s.landType===LAND_HARD&&(s.landAge<s.landTicks||s.landAge===0);
  const scale=landingLock?0:Math.fround(command?.speedScale??1),gravity=Math.fround(b.gravity*(command?.gravityScale??1));
  // Melee physics mode (0x1801DC6F0 mode > 5): the lunge's own velocity replaces the ground / airborne request.
  let lunge=null;
  if(this.melee&&!this.hosted){const m=this.melee(tick);
   // A damage push landing during the mode shows in MCC's velocity on that tick, on top of the lunge's own
   // velocity (Citadel 2E98E608 tick 9688, the target's own melee: the finished lunge's zero plus the push), and
   // the unit moves freely after it (7659 too), where the lunge's velocity used to replace the push: the push is
   // added to that tick's lunge velocity and ends the lunge. Measured on those two, not traced in halo3.dll.
   if(!m){s.melee=null;s.meleeEnded=false;}
   else if(m.begin)s.meleeEnded=false;
   if(m&&!s.meleeEnded){if(m.begin||!s.melee)s.melee=nativeMeleeLungeStart({reference:s.velocity});
    // The lunge reads the velocity without this tick's push (the push is added after it, once).
    lunge=nativeMeleeLungeTick(s.melee,{position:s.position,velocity:pushed?unpushed:s.velocity,targetPosition:m.target?.position??null,targetVelocity:m.target?.velocity??[0,0,0],targetRadius:MELEE_LUNGE.targetRadius,forward}).velocity;
    if(pushed&&!m.begin){lunge=lunge.map((x,i)=>f(x+pushed[i]));s.meleeEnded=true;s.melee=null;}}}
  const request=lunge?lunge:wasAir
   ?nativeAirborneVelocity({current:s.velocity,local,forward,scale,airborneAcceleration:intent.airborneAcceleration,gravity,secondsPerTick:dt}).velocity
   :nativeGroundMove({current:s.velocity,local,forward,groundNormal:s.normal,flags,slope:b.slope,scale,acceleration:intent.acceleration,gravity,ticksPerSecond:this.rate,secondsPerTick:dt}).velocity;
  // Pill: the game body swaps to the crouching pill when crouch rises above 0 and back to the standing pill when it
  // falls below 1 (recorded body+0x20 / COM +0x198, Standoff bffc84a3 ticks 3514 and 3540). Which crouch value
  // (this command's or the unit's ramped amount) times the swap is not traced; the command's is used.
  const previousCrouch=s.crouch;s.crouch=crouch;
  if(crouch>previousCrouch&&crouch>0)s.crouched=true;else if(crouch<previousCrouch&&crouch<1)s.crouched=false;
  // The body row: the request, the pill, and a placement whenever this side moved the body outside physics (the
  // first tick, the air tuck, an anchor).
  // Contact-phase input flags. The engine sets CNTC input +0x18 bit 1 while the program at the start of the tick is
  // airborne (jump tick 3020 clear, 3021 set); with it 2199C4 also writes the impact speed (unit +0x554) and keeps
  // only contacts on the input +0x60 ground object (none: -1, see NativeGroundProbe). Sent as the engine does, the
  // Standoff bffc84a3 owner free run lands both hard landings with the engine's impact (964: 4.3498, 1076: 4.1670
  // from 940). Bit 3 is 1803CFAE0's first argument to the
  // contact phase: the ground program running while M +0x1E x seconds per tick < 0.16 (before this tick's count).
  // A jump leaves the ground program and a landing sets 127, so it never shows for a player (never set in the
  // recording); it is sent as the engine would compute it.
  const host=this.hostPosition,placed=!host||Math.hypot(host[0]-s.position[0],host[1]-s.position[1],host[2]-s.position[2])>1e-6;
  const recentGroundJump=!wasAir&&JUMP_GROUND_SECONDS>f(s.groundTicks*dt);
  // Air tuck (crouch change in the air): BAE08 applies it as a velocity change (0x1803BAA8C height x crouch delta,
  // get/set linear velocity 180345480 / 1803411A4), so the hosted body takes it as velocity within the step, where
  // the step's contacts answer it, and the velocity row drops it again afterwards (recorded: the extra -0.01875 wu
  // per tick moves the position, not the velocity rows, 954..963). Placing the body instead dropped its contacts:
  // the 964 landing read impact 3.3251 against the engine's 4.3498 and the run lost 0.9 wu by 1200.
  const tuck=this.hosted&&wasAir?(crouch-(before?.crouch??crouch))*(b.heightStanding-b.heightCrouching):0;
  const stepVelocity=request.map(f);if(tuck)stepVelocity[2]=f(stepVelocity[2]+tuck*this.rate);
  const body={velocity:stepVelocity,position:placed?[...s.position]:null,crouched:s.crouched,airborneProgram:wasAir,recentGroundJump};
  return {tick,command,before,crouch,wasAir,wasGrounded,local,request,intent,flags,body,moveRequest,entryVelocityZ,landingLock,tuck};
 }
 // hosted: the living-step result for this body ({position, velocity, ground}), or null for the fitted body here.
 complete(p,hosted){
  if(p.tick!==this.next)throw Error('Consecutive motion tick required');
  const s=this.state,b=this.biped,dt=this.dt,{tick,command,before,crouch,wasAir,wasGrounded,local,request,intent,flags,moveRequest,entryVelocityZ}=p;
  if(hosted){
   if(!Array.isArray(hosted.position)||!Array.isArray(hosted.velocity))throw Error('Hosted body result required');
   const v=[...hosted.velocity];this.hostPosition=[...hosted.position];
   this.groundJump(s,command,wasAir,v);
   s.velocity=v.map(f);s.position=[...hosted.position];
   if(p.tuck)s.velocity[2]=f(s.velocity[2]-p.tuck*this.rate);
   // A teleport moves the body outside physics: the next tick's request places it (prepare: hostPosition differs).
   this.sendTeleport(s,tick);
   // Contact phase: halo3.dll 218FFC on the hosted body (supported = output bit 1, ground plane = ground state
   // +0x64). A refused evaluation (climbable or object contacts) falls back to the pill contacts here.
   const g=hosted.ground;
   if(g?.evaluated){s.grounded=!!g.supported;if(g.supported&&Array.isArray(g.groundPlane))s.normal=[...g.groundPlane];this.contacts=this.fresh=null;}
   else this.detect(s,crouch);
   // Impact speed: the helper's own contact list when it reports it (living-step ground.impactSpeed), else the pill
   // contacts here.
   const impact=!wasAir?0:Number.isFinite(g?.impactSpeed)?g.impactSpeed:nativeLandingImpact(this.impactContacts(s,crouch),s.position,request,b.radius);
   this.finish(tick,s,b,{local,request,intent,flags,wasAir,wasGrounded,moveRequest,entryVelocityZ,impact,contacts:null});
   return;
  }
  // Body: a contact limits how fast the request may close on it.
  let v=[...request];const speed=len(v);
  // Only contacts that exist at the start of the tick take part (a surface first reached during the
  // tick is entered and met on the next one, as the engine's -0.01 wall penetrations show).
  // The response uses each surface's normal at the start of the tick (biped.contactResponseFresh); the 4-tick list
  // memory only decides what the ground is. Sliding off a rounded edge at 1011..1021 of 6eef7f40, the engine's
  // velocity change (velocity - request) points along (-0.812, 0.584), (-0.833, 0.553), (-0.849, 0.528), (-0.865,
  // 0.502): turning every tick, while its listed normal stays (-0.814, 0.581) for the four. With the listed normal
  // the free run lost 0.13 wu there; with the current one 0.02.
  const contacts=(b.contactResponseFresh?this.fresh:null)??this.contacts??nativeContactManifold(nativePillContacts(this.triangles,s.position,b.radius,this.height(crouch),b.contactTolerance),b.contactTolerance);
  // Un-crouching in the air moves the pill down by the crouch change times 0.225 wu within the tick (see the position
  // shift below). Against a surface it already touches, that motion closes on the surface as well and the engine
  // answers it with velocity: film 6eef7f40 tick 1022, crouch 0.75 -> 0.667 while sliding off a rounded edge, normal
  // (-0.943, 0, 0.332): the velocity along the normal went from -0.050 to +0.294 and stayed (the airborne request
  // starts from the current velocity). Here the shift's closing speed, 1.125 wu/s * normal z = 0.374, is added to
  // what the contact requires; one engine observation, about 0.08 wu/s above it.
  const touched=this.touched??new Set();this.touched=new Set(contacts.map(c=>c.key));
  const tuck=wasAir?(crouch-(before?.crouch??crouch))*(b.heightStanding-b.heightCrouching):0;
  for(let pass=0;pass<4;pass++)for(const c of contacts){
   const vn=dot(v,c.normal);if(c.gap>b.contactTolerance)continue;const closing=tuck<0?-tuck/dt*c.normal[2]:0;
   // Outside the rest distance the body may close the remaining distance within the tick; the tangential part is
   // kept to 5e-7 (999 single-surface engine ticks, 6eef7f40).
   // Inside it (biped.contactPush) the engine pushes the body out at a speed set by the depth and by the speed
   // it already had along the normal: v(t) = 2c * depth - a * v(t-1), c = 2.92 /s, a = 0.9. After the landing at
   // tick 1229 of 6eef7f40 (depth 0.0264) the engine's height velocity alternates 0.070, -0.004, 0.062, -0.003 ...
   // and this reproduces 1240..1261 to 0.0003 wu/s; the settled rate is 2c / (1 + a) = 3.07 x depth per second
   // (Foundry 6CCBCE29 on crates: 2.9..3.0). On the tick a surface is first met, or after an approach faster than
   // `fast`, the engine's speed was 2c * depth + 0.012..0.023 (four landings); `land` is the middle of those.
   // Measured and NOT applied: outside the rest distance the engine lets the body approach at only c x distance
   // on the tick after its contact list is rebuilt (1199: 0.766 -> 0.027 at 0.0092; 12 more at 2.90..2.96) and
   // leaves the request alone on the ticks between; applying that here needs the engine's contact distances,
   // which differ from this pill's on edges (1005: 0.0053 against 0.0105 here).
   const d=c.gap-b.restGap,push=b.contactPush;let limit;
   if(d>0)limit=-d/dt;
   else if(push){const vp=dot(s.velocity,c.normal);limit=2*push.c*-d+(!touched.has(c.key)||vp<-push.fast?push.land:-push.a*vp);}
   else limit=Math.min(d<-.012?.07:.005,-d/dt);
   limit+=closing>0?closing:0;if(vn<limit)v=add(v,mul(c.normal,limit-vn));
  }
  // Jump: applied after the physics of the tick that accepts it.
  // The jump tick's own step still uses the velocity from before the impulse (engine, film 6eef7f40 tick 946:
  // velocity z 3.08 on that tick, the position not yet moved by it).
  const moved=[...v];
  this.groundJump(s,command,wasAir,v);
  s.velocity=v.map(f);s.position=[s.position[0]+moved[0]*dt,s.position[1]+moved[1]*dt,s.position[2]+moved[2]*dt];
  // Crouching in the air tucks the feet up: the origin rises by the change in crouch times the difference
  // between the standing and crouching heights (0.225 wu), 0.01875 wu per tick over the 12 ticks of a full
  // crouch (engine ticks 979-990: twelve steps of exactly that beyond velocity / 60).
  if(wasAir){const earlier=before?.crouch??crouch;if(crouch!==earlier)s.position[2]+=(crouch-earlier)*(b.heightStanding-b.heightCrouching);}
  this.sendTeleport(s,tick);
  // Anchor: the film row of this tick is compared with where this simulation was anchorLag ticks ago
  // (the rows are the host's view of the player, which trails the player's own simulation), and a
  // fraction of that difference is removed from the current position.
  if(this.anchor&&this.anchorRate>0){
   const a=this.anchor(tick),lag=Math.min(this.anchorLag|0,this.length-1),i=this.length-lag;
   const then=lag>0?[this.positions[3*i],this.positions[3*i+1],this.positions[3*i+2]]:s.position;
   // The compared position is lag ticks old; the pulls applied on the ticks since then have already moved the
   // simulation toward the rows, so they come off the difference. Without that the same error is removed again on
   // every tick of the lag: a delayed loop that diverges once rate > 2 sin(pi / (2 (2 lag - 1))) (lag 4: 0.445;
   // Guardian 27D905F2 owner, lag 4 at rate 0.6, left the map by 1.06x per tick). Lag 0 and 1 have no such ticks.
   const ring=this.anchorApplied??(this.anchorApplied=[]),size=Math.max(1,this.anchorLag|0),since=[0,0,0];
   for(let t=tick-lag+1;t<tick;t++){const r=ring[((t%size)+size)%size];if(r&&r[0]===t)for(let k=0;k<3;k++)since[k]+=r[k+1];}
   const unpulled=[s.position[0],s.position[1],s.position[2]];
   // Inside the deadband the simulation is left alone: the film's rows are themselves a median 0.07 wu from
   // the engine's player, so pulling toward them all the time costs more than it saves.
   if(a&&(lag===0||i>=0)){const d=[a[0]-then[0]-since[0],a[1]-then[1]-since[1],a[2]-then[2]-since[2]];
    if(this.anchorVerticalDeadband==null){const m=Math.hypot(d[0],d[1],d[2]),w=m>this.anchorDeadband?(1-this.anchorDeadband/m)*this.anchorRate:0;if(w>0)for(let k=0;k<3;k++)s.position[k]+=d[k]*w;}
    else{
     // Height on its own: the rows' height is poor around jumps (after a landing they hang above the floor for up
     // to 40 ticks), so it only pulls once the simulation is further from it than anchorVerticalDeadband.
     const m=Math.hypot(d[0],d[1]),w=m>this.anchorDeadband?(1-this.anchorDeadband/m)*this.anchorRate:0;if(w>0){s.position[0]+=d[0]*w;s.position[1]+=d[1]*w;}
     const z=Math.abs(d[2]),wz=z>this.anchorVerticalDeadband?(1-this.anchorVerticalDeadband/z)*this.anchorRate:0;if(wz>0)s.position[2]+=d[2]*wz;
    }}
   ring[((tick%size)+size)%size]=[tick,s.position[0]-unpulled[0],s.position[1]-unpulled[1],s.position[2]-unpulled[2]];
  }
  // Contact phase and motor program.
  this.detect(s,crouch);
  const impact=wasAir?nativeLandingImpact(this.impactContacts(s,crouch,this.fresh),s.position,request,b.radius):0;
  this.finish(tick,s,b,{local,request,intent,flags,wasAir,wasGrounded,moveRequest,entryVelocityZ,impact,contacts});
 }
 // Teleporter send (halo3.dll 13FE3C -> 1408D0), after this tick's physics, as the game engine update runs: the unit is
 // set at the arrival point (340F38), its velocity keeps its speed but takes the receiver's forward (|v| x forward,
 // 345480 / 3411A4), and the player's facing becomes the receiver's forward flattened to the ground plane, (1, 0, 0)
 // when that has no length (140A46 -> E396C). The arrival point is the film row (1406A8's placement is not ported).
 // Checked on Sandbox 0A388466: all 51 arrivals' first aim rows are that facing (vertical receivers -> yaw 0).
 sendTeleport(s,tick){
  const t=this.teleport?.(tick);if(!t||!Array.isArray(t.position)||!Array.isArray(t.forward))return false;
  const v=s.velocity,speed=Math.sqrt(v[0]*v[0]+v[1]*v[1]+v[2]*v[2]),fw=t.forward;
  s.velocity=[f(fw[0]*speed),f(fw[1]*speed),f(fw[2]*speed)];s.position=[...t.position];
  const h=Math.hypot(fw[0],fw[1]);s.facing=s.body=h>0?Math.atan2(fw[1],fw[0]):0;
  // The contact list memory belongs to the surfaces left behind.
  this.contactCache=null;this.contactAge=0;this.touched=null;
  s.teleported=true;return true;
 }
 // 18037B6C8's held count, then on a ground-program tick 1803CFAE0 / 1803CF490 (see the header). v: the velocity
 // after this tick's physics, raised along +z to the jump velocity when the jump starts.
 groundJump(s,command,wasAir,v){
  const down=!!command?.jump;s.jumpHeld=down?Math.min(COUNTER_MAX,s.jumpHeld+1):0;
  if(wasAir)return false;
  s.groundTicks=Math.min(COUNTER_MAX,s.groundTicks+1);
  if(!down||s.jumpHeld>=this.jumpHeldTicks||!(f(s.groundTicks*this.dt)>JUMP_GROUND_SECONDS))return false;
  // 1803CF490 refuses while M +0x20 is still 1 after 1803CEAA8 aged it this tick.
  if(s.landType===LAND_HARD&&s.landAge+1<s.landTicks)return false;
  const J=this.biped.jumpVelocity,vz=f(v[2]);if(J>vz)v[2]=f(vz+f(J-vz));
  s.jumpHeld=this.jumpHeldTicks;s.groundTicks=0;s.program=PROGRAM_AIRBORNE;return true;
 }
 // The contacts the impact reads: those the pill touches within the contact tolerance after the step.
 impactContacts(s,crouch,fresh=null){
  const b=this.biped;return (fresh??nativePillContacts(this.triangles,s.position,b.radius,this.height(crouch),b.contactTolerance)).filter(c=>c.gap<=b.contactTolerance);
 }
 finish(tick,s,b,{local,request,intent,flags,wasAir,wasGrounded,moveRequest,entryVelocityZ,impact,contacts}){
  // 1803D0B10 lands on support alone; the fitted pill also asks for a falling velocity (its support is a
  // contact gap, met while still rising off a ledge).
  if(wasAir){if(s.program===PROGRAM_AIRBORNE&&s.grounded&&(this.hosted||s.velocity[2]<=0)){s.program=PROGRAM_GROUND;s.unsupported=0;s.quadrant=0;s.groundTicks=COUNTER_MAX;}}
  else if(s.program===PROGRAM_GROUND){s.unsupported=wasGrounded?0:Math.min(127,s.unsupported+1);if(s.unsupported>=b.unsupportedTicks)s.program=PROGRAM_AIRBORNE;}
  // The landing class reads the contact phase's impact speed (unit +0x554), not the vertical entry velocity:
  // 554 = -normal . request on 9 of the 10 recorded landings (to 1e-5; 964 = a steeper contact than the ground).
  this.baseAction(s,wasAir,moveRequest,impact);
  s.impact=wasAir&&s.program===PROGRAM_GROUND?impact:0;s.request=[...request];
  // Pivot for the next tick, from this tick's pose.
  const active=s.program===PROGRAM_GROUND&&!!this.pose;
  if(active){
   // While the pose is evaluated, this tick's position, velocity and program are final and readable through stateAt.
   const frame={origin:s.position,forward:[Math.cos(s.body),Math.sin(s.body),0],up:[0,0,1]};let pose=null;this.live=tick;try{pose=this.pose(tick,frame);}finally{this.live=null;}
   s.pivot=pose?nativePivotUpdate({pivot:s.pivot.active?s.pivot.pivot:[0,0],origin:frame.origin,forward:frame.forward,up:frame.up,pelvis:pose.pelvis,leftFoot:pose.leftFoot,rightFoot:pose.rightFoot,tag:b.pivot}):{pivot:[0,0],active:false};
  }else s.pivot={pivot:[0,0],active:false};
  this.trace?.(tick,{local,request,velocity:s.velocity,pivot:s.pivot,intent:intent.local,flags,contacts,normal:s.normal,grounded:s.grounded,crouched:s.crouched,impact,landType:s.landType,landTicks:s.landTicks,landAge:s.landAge,jumpHeld:s.jumpHeld,program:s.program});
  this.store(s);
 }
 // Hosted bake (helper op living-motion-bake, desktop/native-physics/NativeLivingMotion.cs = this chain in C#):
 // the life's start for living-motion-create, then the baked rows appended in order.
 hostedStart(){if(this.length!==1)throw Error('Hosted start only before the first tick');const s=this.state;return {position:[...s.position],velocity:[...s.velocity],yaw:s.facing,airborne:s.program===PROGRAM_AIRBORNE,grounded:!!s.grounded,normal:[...s.normal]};}
 // The motion constants the helper chain needs (the same values this chain uses).
 // The base action this tick leaves for the next tick's facing mode (native-facing.js NativeFacingTimeline.fill,
 // without the turn clips): the takeoff tick keeps the grounded base, the landing tick leaves airborne, a hard
 // landing of n ticks leaves land_hard on L+1..L+n-1 and idle on L+n, a soft landing ends the hold.
 baseAction(s,wasAir,moveRequest,impact){
  const prev=s.base,air=s.program===PROGRAM_AIRBORNE,landing=wasAir&&!air;
  let base=BASE_IDLE,hold=0,landType=0,landTicks=0,landAge=0;
  if(air){base=BASE_AIRBORNE;if(!wasAir&&prev!==BASE_OUTSIDE){base=prev;hold=s.hold;}}
  else{
   if(landing){const l=nativeLandingState(impact,this.biped.landing,this.rate);landType=l.type==='hard'?LAND_HARD:l.type==='soft'?LAND_SOFT:0;landTicks=landType?l.ticks:0;}
   else if(s.landType&&s.landAge<s.landTicks){landType=s.landType;landTicks=s.landTicks;landAge=s.landAge+1;}
   const hard=landType===LAND_HARD&&!landing;
   if(landing)base=BASE_AIRBORNE;
   else if(hard)base=landAge<landTicks?BASE_LAND:BASE_IDLE;
   else if(moveRequest)base=BASE_MOVE;
   else if(landType!==LAND_SOFT&&(prev===BASE_MOVE||prev===BASE_AIRBORNE)&&s.hold<ACTION_HOLD_TICKS){base=prev;hold=s.hold+1;}
  }
  Object.assign(s,{base,hold,landType,landTicks,landAge});
 }
 hostedConstants(){const b=this.biped;return {landing:b.landing,speeds:b.speeds,gravity:b.gravity,jumpVelocity:b.jumpVelocity,heightStanding:b.heightStanding,heightCrouching:b.heightCrouching,movingTurningSpeed:b.movingTurningSpeed,unsupportedTicks:b.unsupportedTicks,slope:b.slope,pivot:b.pivot,rate:this.rate};}
 // Drop the baked rows from tick `from` on (a hosted producer's trial rows); the state returns to the row before.
 discardBaked(from){
  if(!this.hosted)throw Error('Only hosted rows can be discarded');
  const n=from-this.begin;if(!Number.isInteger(n)||n<1||n>this.length)throw Error('Discard inside the baked rows required');
  this.length=n;const i=n-1,s=this.state;
  s.position=[this.positions[3*i],this.positions[3*i+1],this.positions[3*i+2]];s.velocity=[this.velocities[3*i],this.velocities[3*i+1],this.velocities[3*i+2]];
  s.facing=this.facings[i];s.body=this.bodies[i];s.program=this.programs[i];s.grounded=!!this.groundeds[i];
  s.impact=this.impacts[i];s.landType=this.landings[3*i];s.landTicks=this.landings[3*i+1];s.landAge=this.landings[3*i+2];s.request=[this.requests[3*i],this.requests[3*i+1],this.requests[3*i+2]];
 }
 appendBaked(r){
  if(!r||r.from!==this.next||!(r.count>0))throw Error('Baked rows must continue the life');
  const s=this.state;
  for(let i=0;i<r.count;i++){s.position=[r.positions[3*i],r.positions[3*i+1],r.positions[3*i+2]];s.velocity=[r.velocities[3*i],r.velocities[3*i+1],r.velocities[3*i+2]];
   s.facing=r.facings[i];s.body=r.bodies[i];s.program=r.programs[i];s.grounded=!!r.groundeds[i];
   s.impact=r.impacts?.[i]??0;s.landType=r.landings?.[3*i]??0;s.landTicks=r.landings?.[3*i+1]??0;s.landAge=r.landings?.[3*i+2]??0;
   s.request=r.requests?[r.requests[3*i],r.requests[3*i+1],r.requests[3*i+2]]:null;this.store(s);}
 }
 fill(tick){if(this.hosted)return;for(let t=this.begin+this.length;t<=tick;t++)this.step(t);}
 // The simulated rows from index `from` on (typed copies, transferable): what another realm's ShippedPlayerMotion
 // mirror appends. The sim worker simulates the lives the render thread watches and ships each tick's new rows.
 rows(from=0){
  const n=this.length,count=Math.max(0,n-from);
  return {from,count,positions:this.positions.slice(3*from,3*n),velocities:this.velocities.slice(3*from,3*n),facings:this.facings.slice(from,n),bodies:this.bodies.slice(from,n),programs:this.programs.slice(from,n),groundeds:this.groundeds.slice(from,n),impacts:this.impacts.slice(from,n),landings:this.landings.slice(3*from,3*n),requests:this.requests.slice(3*from,3*n),teleports:this.teleports.slice(from,n)};
 }
 // Everything the next step reads besides the rows (plain data, structured-clone safe), for adopt() in another realm. The
 // contact lists share their contact objects; cloned together they still do.
 resumeState(){return {begin:this.begin,length:this.length,state:this.state,fresh:this.fresh,contacts:this.contacts,contactCache:this.contactCache,contactAge:this.contactAge,touched:this.touched,anchorApplied:this.anchorApplied,contactTick:this.contactTick};}
 // Take over a simulation of this same life run in another realm (source: its ShippedPlayerMotion rows; resume: its
 // resumeState at exactly those rows): the next step continues as if every tick had been stepped here.
 adopt(source,resume){
  if(this.hosted||this.live!=null||!resume?.state||resume.begin!==this.begin||source?.begin!==this.begin||resume.length!==source.length||!(resume.length>this.length))return false;
  const n=resume.length;if(n>this.capacity){let c=Math.max(256,this.capacity);while(c<n)c*=2;this.grow(c);}
  for(const [k,width] of MOTION_ROWS)this[k].set(source[k].subarray(0,n*width));
  for(const k of ['state','fresh','contacts','contactCache','contactAge','touched','anchorApplied','contactTick'])this[k]=resume[k];
  this.length=n;return true;
 }
 landing(tick){return motionLanding(this,tick);}
 // Position, velocity and motor program of a simulated tick (or of the tick being stepped, during its pose call), else null.
 stateAt(tick){
  const i=tick-this.begin;if(!Number.isInteger(tick)||i<0)return null;
  if(i<this.length)return {position:[this.positions[3*i],this.positions[3*i+1],this.positions[3*i+2]],velocity:[this.velocities[3*i],this.velocities[3*i+1],this.velocities[3*i+2]],request:[this.requests[3*i],this.requests[3*i+1],this.requests[3*i+2]],airborne:this.programs[i]===PROGRAM_AIRBORNE};
  if(i===this.length&&this.live===tick){const s=this.state;return {position:[...s.position],velocity:[...s.velocity],request:[...(s.request??s.velocity)],airborne:s.program===PROGRAM_AIRBORNE};}
  return null;
 }
 // State at a clock (positions are interpolated between ticks), or null before the life starts.
 at(clock){
  if(!Number.isFinite(clock)||clock<this.begin)return null;
  const tick=Math.floor(clock),fraction=clock-tick;this.fill(fraction>0?tick+1:tick);
  const i=tick-this.begin;if(i+(fraction>0?1:0)>=this.length)return null;// hosted: not produced yet
  const j=Math.min(this.length-1,i+1),w=this.teleports[j]?0:fraction,p=k=>this.positions[3*i+k]+(this.positions[3*j+k]-this.positions[3*i+k])*w;
  return {tick,position:[p(0),p(1),p(2)],velocity:[this.velocities[3*i],this.velocities[3*i+1],this.velocities[3*i+2]],facing:this.facings[i],body:this.bodies[i],airborne:this.programs[i]===PROGRAM_AIRBORNE,grounded:!!this.groundeds[i]};
 }
}
// The last landing at or before a simulated tick, for status readers: its tick, the contact phase's impact speed
// (unit +0x554) the class read, the class (1803CF7B8: hard/soft/none) and length, and where this tick stands in it.
// A hard landing of n ticks holds speed scale 0 on L+1..L+n (Standoff bffc84a3: 964, 4.3498, hard, 4 -> 965..968).
function motionLanding(m,tick){
 const last=Math.min(tick-m.begin,m.length-1);
 for(let i=last;i>0;i--){if(m.programs[i]===PROGRAM_AIRBORNE||m.programs[i-1]!==PROGRAM_AIRBORNE)continue;
  const type=m.landings[3*i],ticks=m.landings[3*i+1],age=m.begin+last-(m.begin+i);
  return {tick:m.begin+i,impact:m.impacts[i],type:type===LAND_HARD?'hard':type===LAND_SOFT?'soft':'none',ticks,age,standStill:type===LAND_HARD&&age>=1&&age<=ticks};}
 return null;
}
// A read-only mirror of a NativePlayerMotion simulated in another realm (the sim worker): the rows arrive
// in order through rows() shipments and at(clock) answers exactly as the source's at(clock) does for every
// clock the rows cover, with no stepping here. Beyond the last row at() is null (the source is still
// catching up); a shipment that does not continue the mirror is refused (returns false) so the host asks
// for a resend from its own length.
export class ShippedPlayerMotion{
 constructor(begin){if(!Number.isInteger(begin))throw Error('Life start required');this.begin=begin;this.length=0;this.capacity=0;this.positions=new Float64Array(0);this.velocities=new Float32Array(0);this.facings=new Float32Array(0);this.bodies=new Float32Array(0);this.programs=new Uint8Array(0);this.groundeds=new Uint8Array(0);this.impacts=new Float32Array(0);this.landings=new Uint8Array(0);this.requests=new Float32Array(0);this.teleports=new Uint8Array(0);}
 grow(n){const copy=(Type,old,width)=>{const a=new Type(n*width);a.set(old.subarray(0,this.length*width));return a;};
  this.positions=copy(Float64Array,this.positions,3);this.velocities=copy(Float32Array,this.velocities,3);this.facings=copy(Float32Array,this.facings,1);this.bodies=copy(Float32Array,this.bodies,1);
  this.programs=copy(Uint8Array,this.programs,1);this.groundeds=copy(Uint8Array,this.groundeds,1);this.impacts=copy(Float32Array,this.impacts,1);this.landings=copy(Uint8Array,this.landings,3);this.requests=copy(Float32Array,this.requests,3);this.teleports=copy(Uint8Array,this.teleports,1);this.capacity=n;}
 append(rows){
  if(!rows||rows.from!==this.length)return false;const count=rows.count|0;if(count<=0)return true;
  const need=this.length+count;if(need>this.capacity){let n=Math.max(256,this.capacity);while(n<need)n*=2;this.grow(n);}
  const at=this.length;this.positions.set(rows.positions.subarray(0,3*count),3*at);this.velocities.set(rows.velocities.subarray(0,3*count),3*at);this.facings.set(rows.facings.subarray(0,count),at);this.bodies.set(rows.bodies.subarray(0,count),at);this.programs.set(rows.programs.subarray(0,count),at);this.groundeds.set(rows.groundeds.subarray(0,count),at);
  if(rows.impacts)this.impacts.set(rows.impacts.subarray(0,count),at);if(rows.landings)this.landings.set(rows.landings.subarray(0,3*count),3*at);if(rows.requests)this.requests.set(rows.requests.subarray(0,3*count),3*at);else this.requests.set(rows.velocities.subarray(0,3*count),3*at);if(rows.teleports)this.teleports.set(rows.teleports.subarray(0,count),at);
  this.length=need;return true;
 }
 get last(){return this.begin+this.length-1;}
 landing(tick){return motionLanding(this,tick);}
 stateAt(tick){
  const i=tick-this.begin;if(!Number.isInteger(tick)||i<0||i>=this.length)return null;
  return {position:[this.positions[3*i],this.positions[3*i+1],this.positions[3*i+2]],velocity:[this.velocities[3*i],this.velocities[3*i+1],this.velocities[3*i+2]],request:[this.requests[3*i],this.requests[3*i+1],this.requests[3*i+2]],airborne:this.programs[i]===PROGRAM_AIRBORNE};
 }
 // Exactly NativePlayerMotion.at over the rows held; null before the life or past the rows (a fractional clock
 // needs the next tick's row too, as the source's fill(tick + 1) provides it).
 at(clock){
  if(!Number.isFinite(clock)||clock<this.begin)return null;
  const tick=Math.floor(clock),fraction=clock-tick,i=tick-this.begin;if(i+(fraction>0?1:0)>=this.length)return null;
  const j=Math.min(this.length-1,i+1),w=this.teleports[j]?0:fraction,p=k=>this.positions[3*i+k]+(this.positions[3*j+k]-this.positions[3*i+k])*w;
  return {tick,position:[p(0),p(1),p(2)],velocity:[this.velocities[3*i],this.velocities[3*i+1],this.velocities[3*i+2]],facing:this.facings[i],body:this.bodies[i],airborne:this.programs[i]===PROGRAM_AIRBORNE,grounded:!!this.groundeds[i]};
 }
}
