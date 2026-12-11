// Native biped base locomotion, retail halo3.dll b209d845 (MCC).
//  Direction: the character physics ground program (1801DC8A4..1801DC92C) sets the movement state from
//   the dominant axis of its local throttle: |y| > |x| gives right (y < -0.0001) or left (y > 0.0001),
//   otherwise back (x < -0.0001) or front (x > 0.0001), else none. On an idle request 1803D6580 maps
//   those states to move_right / move_left / move_front / move_back (string ids 0x18 / 0x17 / 0x15 /
//   0x16) in the unit's mode. The film throttle of the previous tick (filmThrottle) gives the native
//   direction (unit +0x1F4) on 97.6% of the 47,410 player ticks 2000..10000 of Cyberdyne 6eef7f40
//   (native-state 0a97601a); the same tick gives 94.7%. The base action follows the movement state
//   one tick later still: at the tick +0x1F4 changes, the new clip fits half a frame before 0, and
//   with frame 0 there the integrated phase leads native by a median 0.45 frames. So the action at
//   tick t takes the command of tick t - 2 (NATIVE_LOCOMOTION_COMMAND_DELAY).
//  One channel: 230A10 (230CE0 -> 22F1D4, table 0x1808AABA0) adds the move action's companion
//   walk_front..walk_right (0x1CC..0x1CF) as additional component 0 of the same channel, with weight
//   and rate from 232D40. A new action starts at frame 0: at 283 Cyberdyne starts and direction
//   changes the fitted start frame of the new clip lies within half a frame of 0, whatever the
//   previous phase was.
//  232878: the companion samples frame * walkFrames / runFrames, clamped to [0, walkFrames - 1]; the
//   frame-event walk (26B294) and root motion (26BBCC) use the same mapping.
//  232D40 (walk-only flag clear): W and R are the walk and run clips' average translation * 30 and s
//   the speed along the run clip's heading; c = min(1.2R, max(s, 0.15W)). c <= W: walk weight 1,
//   rate c/W * runFrames/walkFrames; c <= R: t = (c - W)/(R - W), weight (1 - t)^2, rate
//   1 - (1 - runFrames/walkFrames)(1 - t)^2; otherwise weight 0, rate c/R. Weight is clamped to
//   [0, 1] and rate to [0.25, 1.2]; W <= 0.0001 or R <= W + 0.0001 gives weight 0, rate 1.
//  18039078C -> 26CCDC: MP Spartans take the object-velocity branch (velocity +0x74 in the object's
//   forward/up frame). Weight and rate ease toward their targets by 0.25 per tick (rate floor
//   0.0001). The other biped branch (26CEB4, smoothed throttle at unit +0x200) does not run for them:
//   +0x200 stays zero in native-state, and over 12 long Cyberdyne stretches the velocity form fits the
//   native legs at a median 3.8 deg against 8.4 deg for the throttle form and for the film-clock gait.
//  26B840: the channel frame advances by rate * 30 * dt.
// Reconstruction: the facing frame is the recorded aim yaw (object +0x5C is not in the film), clip
// sets come from historical inventory when supplied by the caller, and the headings are the
// clip axes (installed move/walk headings are within 0.044 deg of them).
// Landing: no land clip plays for MP Spartans. On touchdown 3D0B10 (airborne program) switches to
//  program 0 and enqueues biped_ground_land (0xE) with +0x28 = unit +0x554, the downward speed at
//  impact (native-state 0a97601a: 2.94 at Cyberdyne tick 9226 for slot 1, zero on other ticks);
//  3CCC60 -> 3CF7B8 classifies it (nativeLandingState). While it lasts, 3CE738 -> 3CEAA8 on each
//  grounded tick keeps a soft landing's move request (0x15..0x18) and makes any other request idle; a
//  hard landing requests land_hard (0x21) only while byte 1846BBD54 is clear, else idle. On the 25
//  standing hard landings of Cyberdyne 6eef7f40 (ticks 2000..14000), land_hard from frame 0 (started
//  0-2 ticks after impact) fits the native legs at a per-tick median of 26.6-50.3 deg, while the held
//  pre-landing pose fits at 12.5-19.2 deg (the Heretic captures: base land_hard, no clip, the arc
//  holds; preview.js bodyPoseAirborne). Soft landings set a root dip, unit +0x6B0 (nativeLandingDip;
//  hard landings leave it 0 there), that feeds the ground-fitting root offset (381130, biped +0x464
//  root offset max scale, +0x468 dampening); native-ground-fitting.js ports that pass.
//  1803B753C is not landing: it starts unit action 0x20 (message 0x29 biped_leap_anticipation) and
//  reads the leap anticipation ratio bounds (biped +0x44C/+0x450, 0 for mp_masterchief).
//  The channel restarts at the first leg action after the arc. On the same film, for soft landings
//  into a held move direction with the move starting 1-4 ticks after impact, a linear 16-tick blend
//  from the native pose of the tick before cuts the median leg error of the first 8 ticks from
//  23.7-26.7 deg to 9.0-14.4 deg; preview.js bodyLandingBlend applies it from the held arc pose. The
//  blend length is not pinned (8 to 24 ticks fit those ticks equally).
// Turning in place: native-facing.js decides when turn_left/turn_right play (1803CDAE0, kept by
//  1803D6580 while idle); the provider passes them as the action's direction. A turn is a one-shot
//  base clip at rate 1 with no walk companion.
import {filmThrottle} from './player-timeline.js';
import {nativeTurnYaw} from './native-facing.js';
import {nativeChannelFrameRatio,nativeNormalizedRequestedFrame} from './native-channel-time.js';

const f=Math.fround;
const NATIVE_LOCOMOTION_EASE=f(.25);
export const NATIVE_LOCOMOTION_COMMAND_DELAY=2;
export const NATIVE_LOCOMOTION_DIRECTIONS=Object.freeze(['front','back','left','right']);
const HEADINGS=Object.freeze({front:[1,0],back:[-1,0],left:[0,1],right:[0,-1]});
const EPSILON=f(.0001);

// 1801DC8A4..1801DC92C movement state, as the move-action direction (null: no move action).
export function nativeMoveDirection(x,y){
 if(!Number.isFinite(x)||!Number.isFinite(y))return null;
 if(Math.abs(y)>Math.abs(x))return y< -EPSILON?'right':y>EPSILON?'left':null;
 return x< -EPSILON?'back':x>EPSILON?'front':null;
}
// Direction from a film command (decoder-worker.js action, filmThrottle dequantization).
export function nativeCommandDirection(action){
 if(!Number.isInteger(action?.throttleX)||!Number.isInteger(action?.throttleY))return null;
 const [x,y]=filmThrottle(action);return nativeMoveDirection(x,y);
}
// Move direction of the base action at a tick from a life's film commands (player-timeline.js).
// Unit control (playerTimeline.control) when the source has it: a context-0 command never reaches the unit (E4D13).
export function nativeActionDirection(commands,tick){const t=tick-NATIVE_LOCOMOTION_COMMAND_DELAY;return nativeCommandDirection((commands?.control?commands.control(t):commands?.at(t))?.action);}
// |run heading . local velocity| (232D40 reads the primary's heading, +0x74..+0x7C).
export function nativeHeadingSpeed(direction,local){
 const h=HEADINGS[direction];if(!h)throw Error('Native move direction required');
 return Math.abs(f(f(h[0]*f(local[0]))+f(h[1]*f(local[1]))));
}
// 232D40: target walk (companion) weight and channel rate. clips: {runFrames, walkFrames, runSpeed,
// walkSpeed}, speeds as average translation * 30.
export function nativeLocomotionTarget(clips,speed){
 const W=f(clips.walkSpeed),R=f(clips.runSpeed);
 if(!(W>EPSILON)||!(R>f(W+EPSILON)))return {weight:0,rate:1};
 const c=Math.min(f(R*f(1.2)),Math.max(f(speed),f(W*f(.15)))),ratio=f(clips.runFrames/clips.walkFrames);
 let weight,rate;
 if(c<=W){weight=1;rate=f(f(c/W)*ratio);}
 else if(c<=R){const t=f(f(c-W)/f(R-W)),u=f(f(1-t)*f(1-t));weight=u;rate=f(1-f(f(1-ratio)*u));}
 else {weight=0;rate=f(c/R);}
 return {weight:Math.min(1,Math.max(0,weight)),rate:Math.min(f(1.2),Math.max(.25,rate))};
}
// 232878: companion (walk) frame for a run frame.
export function nativeCompanionFrame(runFrames,walkFrames,frame){
 return Math.min(walkFrames-1,Math.max(0,f(f(walkFrames/runFrames)*f(frame))));
}
// Channel state per tick of one life for one clip set, integrated forward from the life start, so a
// seek and forward playback give the same state at a clock.
//  inputs(tick) -> null (no grounded locomotion: airborne or outside the life), else
//   {mode, direction, local:[x, y]}; clips(mode, direction, tick) -> {runFrames, walkFrames,
//   runSpeed, walkSpeed} or null when the clip set has no such route. A clip change within one
//   action keeps the channel ratio (weapon class change, 22D9B0 -> 26B250).
const NONE=0;
export class NativeLocomotionTimeline{
 constructor(begin,inputs,clips,{rate=60}={}){
  if(!Number.isInteger(begin)||typeof inputs!=='function'||typeof clips!=='function')throw Error('Native locomotion inputs required');
  this.begin=begin;this.inputs=inputs;this.clips=clips;this.step=f(30/rate);this.rate=rate;
  this.keys=['none'];this.keyIds=new Map([['none',NONE]]);this.clipTable=[null];this.clipIds=new Map();
  this.sets=[null];this.setIds=new Map();this.length=0;this.grow(256);
 }
 grow(n){
  const copy=(Type,old)=>{const a=new Type(n);if(old)a.set(old.subarray(0,this.length));return a;};
  this.key=copy(Uint16Array,this.key);this.clip=copy(Uint16Array,this.clip);this.since=copy(Int32Array,this.since);
  this.frame=copy(Float32Array,this.frame);this.fast=copy(Uint8Array,this.fast);this.weight=copy(Float32Array,this.weight);this.speed=copy(Float32Array,this.speed);this.set=copy(Uint16Array,this.set);this.capacity=n;
 }
 keyId(key){let id=this.keyIds.get(key);if(id===undefined){id=this.keys.length;this.keys.push(key);this.keyIds.set(key,id);}return id;}
 clipId(c,set){if(!c)return 0;const k=[set?.id??'',c.runFrames,c.walkFrames,c.runSpeed,c.walkSpeed,c.run??'',c.walk??''].join('|');let id=this.clipIds.get(k);if(id===undefined){id=this.clipTable.length;this.clipTable.push(c);this.clipIds.set(k,id);}return id;}
 // A move action's first tick. The new channel takes the walk weight of the move channel it replaces and rate 1, or
 // weight 1 and rate 0.25 after anything else (airborne, idle, landing), and eases them toward this tick's targets
 // like any other tick (26CCDC). Engine channel fields of the recording player over ticks 194..1753 of Cyberdyne
 // 6eef7f40 (physics probe, base channel rate at +0x14 and companion weight / 0x2000 at +0x28): 39 of 39 starts,
 // e.g. front -> right at 308: rate 0.998 -> 0.813, weight 0.002 -> 0.252; landing at 584: rate 0.441, weight 0.75.
 // After a turn clip the fresh values are assumed (no such start in that recording).
 started(i,clips,input){
  const target=nativeLocomotionTarget(clips,nativeHeadingSpeed(input.direction,input.local)),prior=i>0?this.clipTable[this.clip[i-1]]:null,carry=prior&&!prior.turn;
  // The rate restarts from 1 (as on a clip change inside an action, below), not from the replaced channel's rate. Standoff
  // bffc84a3 owner, engine base channel (unit +0x1EF4): the first two ticks of each start solve to a starting rate of
  // 1.000 at 477 (left -> front, replaced channel 0.936), 1.00 at 617 (0.993) and 620 (0.745); with it every moving
  // tick 8..1000 matches to 0.005. The Cyberdyne starts above carried rates near 1, so they fit both. Inferred from the
  // recordings, not traced. HaloPrototype.nativeMoveStartCarry=true restores the carried rate.
  const w=carry?this.weight[i-1]:1,r=carry?(globalThis.HaloPrototype?.nativeMoveStartCarry===true?this.speed[i-1]:1):f(.25);
  return [f(w+f(f(target.weight-w)*NATIVE_LOCOMOTION_EASE)),Math.max(EPSILON,f(r+f(f(target.rate-r)*NATIVE_LOCOMOTION_EASE)))];
 }
 fill(tick){
  for(let t=this.begin+this.length;t<=tick;t++){
   if(this.length===this.capacity)this.grow(this.capacity*2);
   const i=this.length,input=this.inputs(t),key=this.keyId(input?input.mode+':'+(input.direction??'idle'):'none');
   const selected=input?.clipSet??null;let set=0;
   if(selected){if(!this.setIds.has(selected)){this.setIds.set(selected,this.sets.length);this.sets.push(selected);}set=this.setIds.get(selected);}
   const clips=input?.direction?(selected?selected.clips(input.mode,input.direction,t):this.clips(input.mode,input.direction,t)):null,clip=this.clipId(clips,selected);
   let frame=0,weight=0,speed=1,since=t,fast=0;
   if(i>0&&this.key[i-1]===key){
    since=this.since[i-1];fast=this.fast[i-1];
    const prior=this.clipTable[this.clip[i-1]];
    // A kept turn advances at rate 1 (frame % frames: a repeated turn restarts at 0, as native-facing.js).
    if(clips?.turn&&prior)frame=f(this.frame[i-1]+this.step)%clips.runFrames;
    else if(clips&&prior){
     // 26B840 with the previous tick's rate, then 26CCDC toward this tick's targets.
     const next=f(this.frame[i-1]+f(this.speed[i-1]*this.step));frame=next%prior.runFrames;
     if(prior.run!==clips.run||prior.runFrames!==clips.runFrames)frame=nativeNormalizedRequestedFrame({frameCount:clips.runFrames},nativeChannelFrameRatio({frameCount:prior.runFrames},frame));
     const target=nativeLocomotionTarget(clips,nativeHeadingSpeed(input.direction,input.local));
     weight=f(this.weight[i-1]+f(f(target.weight-this.weight[i-1])*NATIVE_LOCOMOTION_EASE));
     // A clip change inside the action (weapon class change) keeps the phase and the walk weight, but the rate
     // starts again from 1 and eases toward the target from there. Engine base channel of the recording player,
     // Cyberdyne 6eef7f40 ticks 5..305 and 194..1753, all seven such changes while moving: 132 rate 0.841 -> 0.964,
     // 739 0.784 -> 0.910, 768 0.926 -> 1.018, 1531 0.817 -> 0.988, 1599 0.467 -> 0.813, 1264 0.987 -> 0.996, 1633
     // 0.990 -> 0.987; each equals 1 + 0.25 x (target - 1) with the target the neighbouring ticks imply (0.86, 0.64,
     // 1.07, 0.95, 0.25, 0.98, 0.95), and the weight goes on easing from its own value.
     const from=prior.run!==clips.run?f(1):this.speed[i-1];
     speed=Math.max(EPSILON,f(from+f(f(target.rate-from)*NATIVE_LOCOMOTION_EASE)));
    }else if(clips&&!clips.turn)[weight,speed]=this.started(i,clips,input);
   }else if(clips&&!clips.turn)[weight,speed]=this.started(i,clips,input);
   // Class/type changes keep channel phase but start a state-change blend,
   // even when both types resolve to the same run/walk animation indices.
   if(i>0&&(this.sets[this.set[i-1]]?.stateKey??null)!==(selected?.stateKey??null))since=t;
   // A state change the ground program makes while a landing is in progress (motor M +0x20 != -1) blends over half
   // the state-change time: 1803CEF3C loads 0.1333 (0x180846B6C) instead of 0.2667 (0x180846C08) then. Standoff
   // bffc84a3 owner, every unit base-channel blend restart in ticks 4..1563: the 0.133 ones are the restarts inside a
   // landing window (477 600 617 965 1273 1367 1387 1526 1537) and the jump starts; the restarts an overlay change
   // makes inside one (468, 603) stay 0.267. OPT-IN (HaloPrototype.nativeLandingHalfBlend=true): pose closer at 477-490 and 617-630, but the closed loop moves the 964 hard landing and 970 jump one tick early.
   if(since===t)fast=input?.landing&&globalThis.HaloPrototype?.nativeLandingHalfBlend===true?1:0;
   // input.restart: the unit's state-change blend restarted for another reason (a weapon action started or
   // ended, see the caller); the channel keeps its phase and the pose blends from the one before.
   if(i>0&&input?.restart){since=t;fast=0;}
   this.key[i]=key;this.clip[i]=clip;this.set[i]=set;this.since[i]=since;this.fast[i]=fast;this.frame[i]=frame;this.weight[i]=weight;this.speed[i]=speed;this.length++;
  }
 }
 // State at a tick (integer part of the clock); fraction advances the frame within the tick.
 at(clock){
  const tick=Math.floor(clock);if(!Number.isFinite(clock)||tick<this.begin)return null;
  this.fill(tick);const i=tick-this.begin,key=this.keys[this.key[i]],clips=this.clipTable[this.clip[i]];
  const [mode,direction]=key==='none'?[null,null]:key.split(':');
  let frame=this.frame[i];if(clips){frame=f(frame+f(this.speed[i]*this.step*(clock-tick)));frame%=clips.runFrames;}
  return {tick,clock,key,mode,direction:direction==='idle'?null:direction,clips,clipSet:this.sets[this.set[i]],frame,weight:this.weight[i],rate:this.speed[i],since:this.since[i],fast:this.fast[i]===1};
 }
 // Forget the states from `tick` on (their inputs changed: a hosted producer replaced the simulated rows they read);
 // they are integrated again from the state before on the next read. The captured blend poses go with them.
 rewind(tick){const n=tick-this.begin;if(Number.isInteger(n)&&n<this.length){this.length=Math.max(0,n);locomotionCaptures.delete(this);}}
 // The previous action's state at its last tick (the pose a change blends from), or null.
 previous(state){return state&&state.since>this.begin?this.at(state.since-1):null;}
}
// Airborne gate for one timeline's inputs (called in tick order): the playback probe runs on ticks
// with a vertical speed of at least 0.05 wu/s and on every tick after an airborne one, so a jump or
// fall is followed tick by tick until the probe reports support. The landing tick, where the channel
// restarts, is the probe's; a first unsupported tick without vertical speed (stepping off a ledge)
// reads as grounded.
export function nativeAirborneGate(probe){
 let previous=false;
 return (position,velocity,tick)=>{previous=(previous||Math.abs(velocity[2])>=.05)&&!!probe(position,velocity,tick);return previous;};
}
// 3CF7B8 (biped_ground_land): the landing class and length from the impact speed (unit +0x554). The
// biped fields are definition +0x2CC..+0x2DC; NATIVE_MP_SPARTAN_LANDING holds the H3EK
// mp_masterchief.biped values. Below the minimum soft speed, or at speed <= 0, there is no landing.
// Soft: t = (v - minSoft) / (minHard - minSoft). Hard: t = v / (maxHard - minHard); the hard branch
// does not subtract minHard. A divisor <= 0 leaves no landing state (3CF986). t is clamped to [0, 1];
// ticks = 0F3A88(t * max time), capped at 127 (3CF9BB). The forced-hard flag (unit +0x460 bit 1)
// is not an input here.
export const NATIVE_MP_SPARTAN_LANDING=Object.freeze({maxSoftTime:.6,maxHardTime:.1,minSoftSpeed:.5,minHardSpeed:3.8,maxHardSpeed:10});
// 0F3A88 seconds -> ticks: f32 multiply by the tick rate, add a signed half, truncate (the same rounding
// as native-airborne-transition.js nativeSecondsToTicks; kept local so this module stays dependency-light).
const secondsToTicks=(seconds,rate)=>{const v=f(f(seconds)*f(rate));return Math.trunc(f(v+f(v<0?-.5:.5)));};
export function nativeLandingState(speed,biped=NATIVE_MP_SPARTAN_LANDING,ticksPerSecond=60){
 if(!Number.isInteger(ticksPerSecond)||ticksPerSecond<=0)throw Error('Native tick rate required');
 const v=f(speed),minSoft=f(biped.minSoftSpeed),minHard=f(biped.minHardSpeed);
 if(!(v>0)||minSoft>v)return {type:'none',ticks:0,ratio:0};
 const soft=minHard>v,den=soft?f(minHard-minSoft):f(f(biped.maxHardSpeed)-minHard);
 if(!(den>0))return {type:'none',ticks:0,ratio:0};
 const raw=f((soft?f(v-minSoft):v)/den),ratio=raw>0?Math.min(1,raw):0;
 return {type:soft?'soft':'hard',ticks:Math.min(127,secondsToTicks(f(f(soft?biped.maxSoftTime:biped.maxHardTime)*ratio),ticksPerSecond)),ratio};
}
// Landing root dip, unit +0x6B0, n ticks after the landing tick (n = 1..N-1, N = the soft landing's
// ticks): -0.025 * impact speed * (1 - (n/N)^2) * (1 - 0.5^n). Fitted on the 10 soft landings of the
// Heretic native-state captures (mcc-tracer-hips-20261103 capture-380-dynamic / capture-80-images,
// 60 Hz) to 6e-6; hard landings and soft landings of one tick leave it 0, and a new airborne program
// clears it. It feeds the ground-fitting root offset (381130, native-ground-fitting.js), whose leg
// solve keeps the feet planted; callers must not lower the skeleton by it outside that pass.
export function nativeLandingDip(speed,n,biped=NATIVE_MP_SPARTAN_LANDING,ticksPerSecond=60){
 const s=nativeLandingState(speed,biped,ticksPerSecond);
 if(s.type!=='soft'||!Number.isInteger(n)||n<1||n>=s.ticks)return 0;
 return -.025*f(speed)*(1-(n/s.ticks)**2)*(1-.5**n);
}
// Captured-pose blend weight after an action change: smoothstep of elapsed / length (the unit state-change time,
// 8/30 s, starting one tick in; animations.js NATIVE_STATE_CHANGE_SECONDS). The engine's blend timer (unit base
// channel +0x68 elapsed, +0x6C length) with its pre-IK foot markers, film 6eef7f40 ticks 123..128: the feet sit at
// 0.245 and 0.32 of the way from the frozen pose to the running pose at 5/16 and 6/16 (smoothstep 0.232, 0.316;
// linear 0.31, 0.375), and barely move in the first three ticks. The first-person blend is the same curve (exact
// fit on the camera track, animations.js nativeFirstPersonBlendWeight).
export function nativeLocomotionBlend(state,clock,rate,seconds){
 if(state.fast)seconds=f(seconds*.5);
 const x=Math.min(1,Math.max(0,f(f((clock-state.since+1)/rate)/seconds)));return x*x*(3-2*x);
}
// Timeline state of a life in one mode at a clock (provider: the playback's timeline source). A
// stance change's captured pose asks for the old mode at the edge tick: the previous action.
export function nativeLocomotionAt(provider,track,set,clock,mode){
 const timeline=set&&provider?.timeline(track,set);if(!timeline)return null;
 let state=timeline.at(clock);
 if(state&&state.key!=='none'&&state.mode!==mode)state=timeline.previous(state);
 return state&&state.key!=='none'&&state.mode===mode?{timeline,state}:null;
}
// Base pose of a state: the move clip at the channel frame and its walk companion at the same
// normalized phase, weighted by the walk weight, or idle(state) with no move action; root x/y from
// ground(state), since the film supplies translation. After an action change within one mode the
// pose blends from the previous action's pose at its last tick: blend(captured, pose, weight).
// Each timeline and evaluator owns its snapshots. Store at most 64 boundaries;
// an older seek reconstructs deterministically without recursive calls. Never
// retain clone() output: the caller may allocate it from per-frame scratch.
const locomotionCaptures=new WeakMap();
// The outgoing pose of a state-change blend keeps its world direction while the body turns under it. halo3.dll,
// film 6eef7f40 ticks 128..140 (forward run to left strafe, body turning 8.1 deg per tick): the pelvis node's
// world yaw stays within 12 deg for the first 8 ticks of the blend while the body turns 65 deg, then swings to
// the new pose as the blend weight rises. timeline.bodyYaw(tick) -> the body's yaw (rad) when the caller has it;
// the captured pose's roots are turned about up by the body's turn since the capture (pose axes: x forward,
// y left, z up).
const turnRoots=(pose,angle)=>{
 if(!(Math.abs(angle)>1e-9))return pose;
 const s=Math.sin(angle/2),c=Math.cos(angle/2),sa=Math.sin(angle),ca=Math.cos(angle);
 for(let i=0;i<pose.nodes.length;i++){if(pose.nodes[i].parent>=0)continue;const v=pose.poses[i],q=v.q,p=v.p;
  const x=c*q.x-s*q.y,y=c*q.y+s*q.x,z=c*q.z+s*q.w,w=c*q.w-s*q.z;q.x=x;q.y=y;q.z=z;q.w=w;
  const px=p.x*ca-p.y*sa,py=p.x*sa+p.y*ca;p.x=px;p.y=py;}
 return pose;
};
const wrapTurn=a=>{while(a>Math.PI)a-=2*Math.PI;while(a<-Math.PI)a+=2*Math.PI;return a;};
const ownedPose=p=>({...p,poses:p.poses.map(v=>({...v,p:v.p.clone(),q:v.q.clone()}))});
export function nativeLocomotionPose(timeline,state,clock,{base,idle,ground,mix,clone,blend,seconds,cacheOwner=null}){
 const at=s=>{
  if(!s.direction||!s.clips)return idle(s);
  const sample=(id,frame)=>s.clipSet?.base?s.clipSet.base(s.mode,id,frame):base(s.mode,id,frame);
  const pose=sample(s.clips.run,s.frame);
  if(s.weight>0)mix(pose,sample(s.clips.walk,nativeCompanionFrame(s.clips.runFrames,s.clips.walkFrames,s.frame)),s.weight);
  const g=ground(s);for(let i=0;i<pose.nodes.length;i++)if(pose.nodes[i].parent<0){pose.poses[i].p.x=g.poses[i].p.x;pose.poses[i].p.y=g.poses[i].p.y;}
  return pose;
 };
 if(nativeLocomotionBlend(state,clock,timeline.rate,seconds)>=1)return at(state);
 let cache=null;
 if(cacheOwner){let owners=locomotionCaptures.get(timeline);if(!owners){owners=new WeakMap();locomotionCaptures.set(timeline,owners);}
  let entry=owners.get(cacheOwner);if(!entry||entry.seconds!==seconds){entry={seconds,poses:new Map()};owners.set(cacheOwner,entry);}cache=entry.poses;}
 const yawAt=typeof timeline.bodyYaw==='function'?t=>timeline.bodyYaw(Math.floor(t)):null;
 const held=(captured,fromTick,toTime)=>{if(!yawAt)return captured;const a=yawAt(fromTick),b=yawAt(toTime);return Number.isFinite(a)&&Number.isFinite(b)?turnRoots(captured,wrapTurn(a-b)):captured;};
 const pending=[];let current=state,time=clock,pose;
 for(;;){
  const weight=nativeLocomotionBlend(current,time,timeline.rate,seconds),previous=timeline.previous(current);
  if(weight>=1||!previous||previous.key==='none'||previous.mode!==current.mode){pose=at(current);break;}
  const captured=cache?.get(current.since);
  if(captured){pose=blend(held(clone(captured),current.since-1,time),at(current),weight);break;}
  pending.push({state:current,weight,time});time=current.since-1;current=previous;
 }
 while(pending.length){const next=pending.pop();
  if(cache){cache.set(next.state.since,ownedPose(pose));if(cache.size>64)cache.delete(cache.keys().next().value);}
  pose=blend(held(clone(pose),next.state.since-1,next.time),at(next.state),next.weight);
 }
 return pose;
}
// Clip set over native evaluators: evaluator(mode) (or one evaluator), route(mode, label) ->
// animation index or null. Speeds are the graph's average translation * 30.
export function nativeLocomotionClipSet(id,evaluator,route,{hasCrouch=false}={}){
 const of=typeof evaluator==='function'?evaluator:()=>evaluator;
 // turn_left/turn_right routes: {frames, yaw} for native-facing.js, null without a decoded clip.
 const turn=(mode,side)=>{
  const e=of(mode),index=route(mode,'turn_'+side),resource=index==null?null:e?.resources.get(index),yaw=nativeTurnYaw(resource);
  return yaw?{index,frames:resource.frames,yaw}:null;
 };
 return {id,hasCrouch,turn,clips:(mode,direction)=>{
  if(direction==='turn_left'||direction==='turn_right'){const t=turn(mode,direction.slice(5));return t?{turn:true,run:t.index,walk:t.index,runFrames:t.frames,walkFrames:t.frames,runSpeed:0,walkSpeed:0}:null;}
  const e=of(mode),run=route(mode,'move_'+direction),walk=route(mode,'walk_'+direction);
  if(!e||run==null||walk==null||!e.resources.has(run)||!e.resources.has(walk))return null;
  const speed=index=>f(e.graph.Animations[index].AnimationData.AverageTranslationMagnitude*30);
  return {run,walk,runFrames:e.resources.get(run).frames,walkFrames:e.resources.get(walk).frames,runSpeed:speed(run),walkSpeed:speed(walk)};
 }};
}
