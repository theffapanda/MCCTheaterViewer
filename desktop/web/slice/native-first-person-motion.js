// Native first-person weapon motion: look sway (pitch_and_turn screen), movement overlays,
// the looping 'moving' overlay and the overlay fader. Trace and evidence:
// docs/first-person-weapon-motion-trace-2026-10-27.md.
//  per-tick update   halo3.dll 0x1802C2D14 / H3EK tag_test 0x14096A4A0
//  model build       tag_test 0x1409673D0 (overlay channels, weights, frame selection)
//  spring            halo3.dll 0x1800A2FC0 / tag_test 0x1402E6810
//  overlay fader     tag_test 0x140824320 (set), 0x140824450 (tick), 0x1408240A0 (value); curve 1
//  pose crossfade    tag_test 0x140969FF0 (slot+0xC4 interpolator, curve 0 = linear)
// Every input is film data: the followed player's action yaw/pitch/throttle per tick
// (player action decoder 0x18004F1E0: yaw 13 bits over [0,2pi], pitch 12 bits over [-pi,pi],
// throttle 5+5 bits over [-1,1] exact-midpoint; copied to unit_control +0x18 -> unit+0x1F4
// unchanged, 0x1800E8E0B/0x180350F08).
import {playerTimeline,filmFacing,filmThrottle} from './player-timeline.js';
export {filmFacing,filmThrottle} from './player-timeline.js';

const f=Math.fround,TWO_PI=f(6.2831854820251465),PI=f(3.1415927410125732);
// Engine defaults used when the weapon tag's value is 0 (halo3.dll 0x180847394/2E8/324/254).
export const FIRST_PERSON_MOTION_DEFAULTS=Object.freeze({movementAcceleration:72,movementVelocity:15,turningAcceleration:27,turningVelocity:6});
// Kick spring (unit slot +0x180): acceleration 9, velocity 6, range [0,1]; fire_1/fire_2 weapon
// events (handler 0x140968EB0 cases 1,2) add 0.05 to its velocity.
const KICK={acceleration:9,velocity:6,impulse:f(.05)};
const MOVING_THRESHOLD=f(.1);                 // |throttle| > 0.1 starts 'moving'
const MOVING_STOP_CROSSFADE=f(.26666668);     // 0x180846C08, only while the weapon state is idle
const MOVING_START_CROSSFADE=f(.13333334);    // 0x180846B6C, divided by ticks-per-second / 30
const FADER_UP=f(.4),FADER_DOWN=f(.2);        // 0x1413CE81C / 0x1413CE7F8
export const FIRST_PERSON_DISABLE_AIM_FLAG=0x10;  // jmad playback flag 'disable weapon aim / 1st person'

// Spring toward target (0x1402E6810): settle when the remaining error fits one step, otherwise
// a time-optimal approach (desired speed sqrt(2A|d|) capped at Vmax, acceleration capped at A).
export function nativeSpringStep(state,target,dt,acceleration,maxVelocity,min,max){
 if(!(dt>0))throw RangeError('Spring step needs a positive tick length');
 let x=f(state.x),v=f(state.v);const A=f(acceleration),V=f(maxVelocity);target=f(target);
 const d=f(target-x);
 if(Math.min(f(V*dt),f(f(dt*dt)*A))>=Math.abs(f(d-f(v*dt)))){state.v=0;state.x=min>target?min:Math.min(max,target);return true;}
 const s=f(Math.abs(d)*f(A+A));let desired=s<f(V*V)?f(Math.sqrt(s)):V;if(d<0)desired=-desired;
 let acc=f(f(desired-v)/dt);if(Math.abs(acc)>A)acc=acc===0?0:Math.sign(acc)*A;
 v=f(v+f(acc*dt));x=f(x+f(f(f(f(acc*f(.5))*dt)+v)*dt));
 state.v=v;state.x=min>x?min:Math.min(max,x);return false;
}

// Interpolator value (0x1408240A0) for curve types 0 linear, 1 smoothstep.
function faderValue(fader){
 if(!fader.duration)return 0;const t=fader.duration>1e-4?f(fader.elapsed/fader.duration):0;
 const v=fader.curve===1?f(f(f(t*t)*3)-f(f(f(t*t)+f(t*t))*t)):t;
 return Math.max(0,Math.min(1,v));
}
// set(direction, duration) (0x140824320): restart only on a new direction or duration.
function faderSet(fader,up,duration,dt){
 if(fader.duration&&fader.up===up&&Math.abs(f(duration-fader.duration))<1e-4)return;
 let elapsed=up?0:duration;if(fader.duration)elapsed=f(faderValue(fader)*duration);
 fader.up=up;fader.done=false;fader.elapsed=elapsed;fader.duration=duration;faderTick(fader,dt);
}
// Per-tick advance (0x140824450).
function faderTick(fader,dt){
 if(!fader.duration||fader.done)return;
 if(fader.up){fader.elapsed=f(fader.elapsed+dt);if(fader.elapsed>=f(fader.duration-1e-4)){fader.elapsed=fader.duration;fader.done=true;}}
 else{fader.elapsed=f(fader.elapsed-dt);if(fader.elapsed<=1e-4){fader.elapsed=0;fader.done=true;}}
}

const wrapAngle=d=>{if(d>=PI)d=f(d-TWO_PI);if(-PI>=d)d=f(d+TWO_PI);return d;};

// One life of the followed player, per tick from track.start to track.end. Inputs:
//  frames            replay.playerInputFrames (key [tick, order], actions[] by player slot)
//  tuningAt(tick)    the held weapon's {movement,turning}{Acceleration,Velocity} (0 = default)
//  actionAt(tick)    {playbackFlags, idle, fire} of the first-person action at that tick
export function buildFirstPersonMotion({frames,track,rate,tuningAt,actionAt}){
 if(!Array.isArray(frames)||!Array.isArray(track?.start)||!Number.isInteger(track.slot))throw Error('Film player input frames and track required');
 if(!(rate>0))throw Error('Film tick rate required');
 const timeline=playerTimeline(frames,track),dt=f(1/rate),start=timeline.start,last=timeline.last;
 const n=Math.max(1,last-start+1);
 const out={start,rate,length:n,posX:new Float32Array(n),posY:new Float32Array(n),turn:new Float32Array(n),pitchRate:new Float32Array(n),
  pitch:new Float32Array(n),kick:new Float32Array(n),fader:new Float32Array(n),movingFrame:new Float32Array(n).fill(-1),
  crossfades:[],source:'film player actions (yaw/pitch/throttle) -> native first-person update 0x1802C2D14'};
 const springs={x:{x:0,v:0},y:{x:0,v:0},turn:{x:0,v:0},pitch:{x:0,v:0},kick:{x:0,v:0}};
 const fader={elapsed:0,duration:0,up:false,done:false,curve:1};
 const ticksPerSecond30=rate/30;
 let prevFacing=null,deltaYaw=0,deltaPitch=0,movingFrame=-1;
 for(const {tick,command} of timeline.ticks()){
  const i=tick-start,action=command?.action??null;
  const tuning=tuningAt(tick)||{},pick=(k)=>tuning[k]>0?tuning[k]:FIRST_PERSON_MOTION_DEFAULTS[k];
  const [tx,ty]=action?filmThrottle(action):[0,0];
  const fp=actionAt(tick)||{};
  for(let k=0;k<(fp.fire||0);k++)springs.kick.v=f(springs.kick.v+KICK.impulse);
  // 1. movement springs toward the current throttle.
  nativeSpringStep(springs.x,tx,dt,pick('movementAcceleration'),pick('movementVelocity'),-1,1);
  nativeSpringStep(springs.y,ty,dt,pick('movementAcceleration'),pick('movementVelocity'),-1,1);
  // 2. turn/pitch springs toward the previous update's facing change per second, clamped to +-1.
  const clamp1=x=>Math.max(-1,Math.min(1,x));
  nativeSpringStep(springs.turn,clamp1(f(deltaYaw/dt)),dt,pick('turningAcceleration'),pick('turningVelocity'),-1,1);
  nativeSpringStep(springs.pitch,clamp1(-f(deltaPitch/dt)),dt,pick('turningAcceleration'),pick('turningVelocity'),-1,1);
  // 3. this update's facing change (wrapped to +-pi); the first update has none.
  const facing=action?filmFacing(action):prevFacing;
  if(facing&&prevFacing){deltaYaw=wrapAngle(f(facing.yaw-prevFacing.yaw));deltaPitch=wrapAngle(f(facing.pitch-prevFacing.pitch));}
  else{deltaYaw=0;deltaPitch=0;}
  if(facing)prevFacing=facing;
  // 4. 'moving' channel: started at frame 0 when |throttle| > 0.1, advanced at rate
  //    clamp(|throttle|, 0.5, 1), stopped when the throttle drops. The character-physics gate
  //    (0x140A62FB0 -> mode table +0x38) is unresolved and not applied.
  const speed=Math.hypot(tx,ty),moving=speed>MOVING_THRESHOLD;
  if(movingFrame>=0){
   if(moving)movingFrame+=Math.max(Math.min(Math.max(speed,.5),1),1e-4)*dt*30;
   if(!moving){if(fp.idle)out.crossfades.push({tick,duration:MOVING_STOP_CROSSFADE,kind:'moving-stop',frame:movingFrame});movingFrame=-1;}
  }else if(moving){movingFrame=0;out.crossfades.push({tick,duration:f(MOVING_START_CROSSFADE/ticksPerSecond30),kind:'moving-start'});}
  // 5. kick spring, then the overlay fader (tick advance, then this tick's target).
  nativeSpringStep(springs.kick,0,dt,KICK.acceleration,KICK.velocity,0,1);
  faderTick(fader,dt);
  const enabled=!((fp.playbackFlags||0)&FIRST_PERSON_DISABLE_AIM_FLAG);
  faderSet(fader,enabled,enabled?FADER_UP:FADER_DOWN,dt);
  out.posX[i]=springs.x.x;out.posY[i]=springs.y.x;out.turn[i]=springs.turn.x;out.pitchRate[i]=springs.pitch.x;
  out.pitch[i]=facing?facing.pitch:0;out.kick[i]=springs.kick.x;out.fader[i]=faderValue(fader);out.movingFrame[i]=movingFrame;
 }
 return out;
}

// Values at a fractional clock: ticks are interpolated like the native first-person node
// interpolation between updates. The moving frame is not interpolated across a (re)start.
export function sampleFirstPersonMotion(motion,clock){
 const x=Math.max(0,Math.min(motion.length-1,clock-motion.start)),i=Math.floor(x),j=Math.min(motion.length-1,i+1),t=x-i;
 const lerp=k=>motion[k][i]+(motion[k][j]-motion[k][i])*t;
 const a=motion.movingFrame[i],b=motion.movingFrame[j];
 const movingFrame=a<0?-1:b<0||b<a?a:a+(b-a)*t;
 let crossfade=null;
 for(let k=motion.crossfades.length-1;k>=0;k--){
  const c=motion.crossfades[k];if(c.tick>motion.start+x)continue;
  const progress=((motion.start+x-c.tick)/motion.rate+1/motion.rate)/c.duration;
  if(progress<1)crossfade={...c,progress:Math.max(0,progress)};
  break;
 }
 return {posX:lerp('posX'),posY:lerp('posY'),turn:lerp('turn'),pitchRate:lerp('pitchRate'),pitch:lerp('pitch'),kick:lerp('kick'),fader:lerp('fader'),movingFrame,crossfade};
}
