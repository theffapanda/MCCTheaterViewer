// Native biped body facing (MP Spartans), retail halo3.dll b209d845 (MCC). The film carries the aim
// (unit +0x194, the desired facing, equals the aim +0x1AC on every native-state tick of Cyberdyne
// 0a97601a) but not the body facing (object +0x5C), so it is rebuilt per tick from the life start.
//  Ground program 1803CEF3C (1803CF01A..05A) sorts the current base action into a facing mode: idle
//   (0xC), turn_left/turn_right (0xF/0x10) -> stationary; move_front..move_right (0x15..0x18),
//   airborne (0x1F), airborne_dead (0x4F), airborne_arc (0x3EE) -> moving; anything else -> untouched.
//  Ground facing 1803CDAE0 (z up; target = the desired facing with z dropped):
//   moving: turn toward the target by min(0.33 * angle, moving turning speed * dt) (0.33 at
//    180846C3C; bipd +0x2BC, 486.2 deg/s for mp_masterchief);
//   stationary: when dot(facing, target) <= cos(stationary turning threshold) + 0.0001 (bipd +0x31C,
//    80 deg; 0.99 while unit control bit 3 is set, never on 21,481 Cyberdyne player samples), request
//    turn_left/turn_right toward the target; below dot -0.9 a playing turn keeps its side. A player
//    whose facing is beyond dot -0.6 from the target is set to the target turned 120 deg back toward
//    the facing (2.094395 at 1808470FC).
//  Airborne program facing 1803CFDC0: turn toward the target by turning speed * dt, ending on it.
//  Action update 1803D6580: an idle request with a move state becomes move_*; a turn request skips
//   that mapping; with an idle request a playing turn is kept until its clip ends (+0x32 bit 1). The
//   turn clip's root yaw turns the body (1803ADCE8 rotates object +0x5C about up by the root-motion
//   yaw, per-frame yaw * rate * 30 * dt).
// Reconstruction: the target is the recorded aim yaw; the move state is the move action of the
// locomotion command (native-locomotion.js nativeActionDirection); airborne ticks are the playback
// probe's; dt is one tick at the film rate; a life starts facing its aim.
const f=Math.fround;
export const NATIVE_MP_SPARTAN_FACING=Object.freeze({movingTurningSpeed:f(486.2*Math.PI/180),stationaryTurningThreshold:f(80*Math.PI/180)});
const TURN_CLAMP=f(2.094395),MOVING_FRACTION=f(.33),BEHIND=f(-.9),CLAMP_DOT=f(-.6),EPSILON=f(.0001);
export const NATIVE_FACING_ACTIONS=Object.freeze(['outside','idle','move','airborne','turn_left','turn_right']);
const OUTSIDE=0,IDLE=1,MOVE=2,AIRBORNE=3,TURN_LEFT=4,TURN_RIGHT=5;
const DIRECTIONS=['front','back','left','right'],MODES=['combat','crouch'];
export function wrapAngle(a){a=(a+Math.PI)%(2*Math.PI);if(a<0)a+=2*Math.PI;return a-Math.PI;}
// Per-frame root yaw of a turn resource (DxDyDyaw). TagTool reports the stored radians through its
// degree wrapper, so YawValue * 180/pi is the stored yaw (it sums to the graph's average pivot yaw
// times the frame count: +-pi/2, build-turn-locomotion.cjs).
export function nativeTurnYaw(resource){
 const rows=resource?.movementData?.Rotations;if(!Array.isArray(rows)||rows.length!==resource.frames)return null;
 return rows.map(r=>f(r.YawValue*180/Math.PI));
}
// Facing per tick of one life, integrated forward from its start, so a seek and forward playback
// give the same facing at a clock.
//  inputs(tick) -> null (outside the life or not presented), else {aim (yaw, rad), airborne,
//   direction (move action: front/back/left/right or null), mode (combat/crouch), controls};
//  turnClip(mode, side) -> {frames, yaw: per-frame root yaw} or null (no turn in this clip set).
export class NativeFacingTimeline{
 constructor(begin,inputs,turnClip,{rate=60,biped=NATIVE_MP_SPARTAN_FACING}={}){
  if(!Number.isInteger(begin)||typeof inputs!=='function'||typeof turnClip!=='function')throw Error('Native facing inputs required');
  this.begin=begin;this.inputs=inputs;this.turnClip=turnClip;this.rate=rate;this.dt=f(1/rate);this.frameStep=f(30/rate);
  this.maxStep=f(biped.movingTurningSpeed*this.dt);this.threshold=f(f(Math.cos(biped.stationaryTurningThreshold))+EPSILON);
  this.length=0;this.grow(256);
 }
 grow(n){
  const copy=(Type,old)=>{const a=new Type(n);if(old)a.set(old.subarray(0,this.length));return a;};
  this.facing=copy(Float32Array,this.facing);this.aim=copy(Float32Array,this.aim);this.action=copy(Uint8Array,this.action);this.mode=copy(Uint8Array,this.mode);
  this.direction=copy(Uint8Array,this.direction);this.since=copy(Int32Array,this.since);this.frame=copy(Float32Array,this.frame);this.capacity=n;
 }
 fill(tick){
  for(let t=this.begin+this.length;t<=tick;t++){
   if(this.length===this.capacity)this.grow(this.capacity*2);
   const i=this.length,input=this.inputs(t),prev=i>0?this.action[i-1]:OUTSIDE,prevTurn=prev===TURN_LEFT||prev===TURN_RIGHT;
   let facing=prev!==OUTSIDE?this.facing[i-1]:NaN,action=OUTSIDE,since=t,frame=0;
   if(input){
    if(!Number.isFinite(facing))facing=f(input.aim);
    const d=wrapAngle(input.aim-facing);
    if(input.airborne){facing=Math.abs(d)<=this.maxStep?f(input.aim):f(facing+Math.sign(d)*this.maxStep);action=AIRBORNE;}
    else{
     let request=null;
     if(prev===MOVE||prev===AIRBORNE)facing=f(facing+Math.sign(d)*Math.min(f(Math.abs(d)*MOVING_FRACTION),this.maxStep));
     else{
      const dot=f(Math.cos(d)),threshold=input.controls&8?f(.99):this.threshold;
      let left=d>0;if(dot<BEHIND&&prevTurn)left=prev===TURN_LEFT;
      if(dot<=threshold)request=left?TURN_LEFT:TURN_RIGHT;
      if(dot<CLAMP_DOT)facing=f(input.aim-Math.sign(Math.sin(d))*TURN_CLAMP);
     }
     const mode=input.mode==='crouch'?'crouch':'combat',clipOf=a=>this.turnClip(mode,a===TURN_LEFT?'left':'right',t);
     const playing=prevTurn&&this.mode[i-1]===MODES.indexOf(mode)&&f(this.frame[i-1]+this.frameStep)<(clipOf(prev)?.frames??0);
     action=request??(input.direction?MOVE:playing?prev:IDLE);
     if(action===TURN_LEFT||action===TURN_RIGHT){
      const clip=clipOf(action);
      if(!clip)action=input.direction?MOVE:IDLE;
      else{
       if(action===prev&&playing){since=this.since[i-1];frame=f(this.frame[i-1]+this.frameStep);}
       facing=f(facing+f(f(clip.yaw[Math.min(clip.frames-1,Math.trunc(frame))]*30)*this.dt));
      }
     }
    }
    this.aim[i]=input.aim;this.mode[i]=input.mode==='crouch'?1:0;this.direction[i]=DIRECTIONS.indexOf(input.direction)+1;
   }
   this.facing[i]=Number.isFinite(facing)?wrapAngle(facing):NaN;this.action[i]=action;this.since[i]=since;this.frame[i]=frame;this.length++;
  }
 }
 // Stored state of a tick: {tick, facing, aim, action, mode, direction, since, frame}, or null.
 state(tick){
  if(!Number.isInteger(tick)||tick<this.begin)return null;this.fill(tick);const i=tick-this.begin;
  return {tick,facing:this.facing[i],aim:this.aim[i],action:NATIVE_FACING_ACTIONS[this.action[i]],mode:MODES[this.mode[i]],direction:DIRECTIONS[this.direction[i]-1]??null,since:this.since[i],frame:this.frame[i]};
 }
 // Facing at a clock: the tick's facing, turned toward the next tick's by the fraction (an object
 // orientation step between two updates; aim offset = aim - facing, + = aim to the left).
 at(clock){
  const tick=Math.floor(clock);if(!Number.isFinite(clock)||tick<this.begin)return null;
  const s=this.state(tick);if(!s||s.action==='outside')return null;
  const n=this.state(tick+1),fraction=clock-tick;let facing=s.facing;
  if(fraction>0&&n&&n.action!=='outside')facing=wrapAngle(facing+wrapAngle(n.facing-facing)*fraction);
  return {...s,clock,facing};
 }
}
