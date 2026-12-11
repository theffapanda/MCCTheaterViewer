// Native biped body facing (MP Spartans), retail halo3.dll b209d845 (MCC). The film carries the aim
// and the throttle but not the desired facing (unit +0x194) or the body facing (object +0x5C), so
// both are rebuilt per tick from the life start.
//  Desired facing: equal to the aim unless the previous tick was grounded and the previous tick's
//   film throttle (x, y) has length > 0.0001. Then a move quadrant is selected from the unit
//   throttle (dx, dy) = (x, -y) / length: |dx| > cos(50 deg) after a front/back quadrant, else
//   cos(40 deg), gives front (dx > 0) or back, otherwise right (dy >= 0) or left; the desired facing
//   is the aim turned by the throttle angle atan2(y, x) plus 0 / pi / +pi/2 / -pi/2 (front / back /
//   right / left), so the body squares to the nearest axis of the movement (a diagonal strafe turns
//   the hips by up to 50 deg). Heretic capture-380-dynamic (.local-smoke/mcc-tracer-hips-20261103,
//   heading-check.mjs): on 4,336 player ticks this matches +0x194 at a median 6e-7 deg (9 ticks over
//   0.01 deg, max 8.3 deg at respawn-like command/aim mismatches), where aim alone differs on 1,335
//   of 3,499 grounded ticks (p90 31.6 deg, max 49.4 deg). Cyberdyne 0a97601a's earlier "desired ==
//   aim on every tick" reading is not reproduced by that capture.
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
// Reconstruction: the target is the desired facing above, from the recorded aim yaw and the film
// throttle of the previous tick; the move state is the move action of the locomotion command
// (native-locomotion.js nativeActionDirection); airborne ticks are the playback probe's; dt is one
// tick at the film rate; a life starts facing its aim.
const f=Math.fround;
export const NATIVE_MP_SPARTAN_FACING=Object.freeze({movingTurningSpeed:f(486.2*Math.PI/180),stationaryTurningThreshold:f(80*Math.PI/180)});
const TURN_CLAMP=f(2.094395),MOVING_FRACTION=f(.33),BEHIND=f(-.9),CLAMP_DOT=f(-.6),EPSILON=f(.0001);
const QUADRANT_KEEP=f(Math.cos(50*Math.PI/180)),QUADRANT_ENTER=f(Math.cos(40*Math.PI/180));
const QUADRANT_OFFSET=[0,Math.PI,Math.PI/2,-Math.PI/2];
// Quadrant -> move action (N900 +0x956 0..3 with base action 0x15 front, 0x16 back, 0x18 right, 0x17 left).
const QUADRANT_DIRECTIONS=['front','back','right','left'],QUADRANT_OF={front:0,back:1,right:2,left:3};
// Move quadrant (0 front, 1 back, 2 right, 3 left; -1 none) and desired facing yaw for one tick.
//  throttle: [x, y] film throttle of the previous tick (null: none); previousQuadrant: last tick's.
export function nativeDesiredFacing(aim,throttle,previousGrounded,previousQuadrant=-1){
 if(!previousGrounded||!throttle)return {yaw:aim,quadrant:-1};
 const x=throttle[0],y=throttle[1],length=Math.hypot(x,y);
 if(!(length>EPSILON))return {yaw:aim,quadrant:-1};
 const dx=x/length,dy=-y/length,threshold=previousQuadrant===0||previousQuadrant===1?QUADRANT_KEEP:QUADRANT_ENTER;
 const quadrant=Math.abs(dx)>threshold?(dx<0?1:0):(dy<0?3:2);
 return {yaw:wrapAngle(aim+Math.atan2(y,x)+QUADRANT_OFFSET[quadrant]),quadrant};
}
const NATIVE_FACING_ACTIONS=Object.freeze(['outside','idle','move','airborne','turn_left','turn_right']);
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
//   direction (move action: front/back/left/right or null), mode (combat/crouch), controls,
//   throttle ([x, y] film throttle of the previous tick, or null)};
//   velocityZ (recorded vertical speed, for the landing class), aimSnap (control bit 0x800 rose
//   between the commands of the two previous ticks)};
//  turnClip(mode, side) -> {frames, yaw: per-frame root yaw} or null (no turn in this clip set).
//  landingState(speed) -> {type: none/soft/hard, ticks} (native-locomotion.js nativeLandingState).
// Facing mode: the ground program reads the base action left by the previous tick. Heretic
// capture-380-dynamic / capture-80-images (ticks of the film throttle t-1, base action N900 +0x90):
//  - a move action starts on the first tick whose previous-tick throttle is non-zero (32/32) and,
//    once the throttle is zero, is kept 6 more ticks before idle (30/30 uninterrupted releases);
//    an airborne action left on the landing tick is kept the same way when no landing follows;
//  - landing tick L keeps the airborne action; a hard landing of n ticks (impact >= 3.8) plays
//    land_hard on L+1..L+n-1, which leaves the facing untouched, then idle on L+n (7/7); a soft
//    landing keeps a move request and turns any other request idle;
//  - when film control bit 0x800 is set on the previous tick's command and clear on the one
//    before, the grounded facing is first set to the previous tick's aim, then stepped as usual
//    (6/6 rises with a moving facing, exact to 0.001 deg; the current aim misses by up to 0.7);
//  - the facing step is the previous tick's program's: the takeoff tick still takes the grounded
//    step and the landing tick the airborne step (which ends on the target);
//  - ground program entry stores the front quadrant, so the first grounded throttle after a landing
//    keeps front out to 50 deg.
const BASE_OUTSIDE=0,BASE_IDLE=1,BASE_MOVE=2,BASE_AIRBORNE=3,BASE_LAND=4,BASE_TURN=5,ACTION_HOLD_TICKS=6;
const NATIVE_FACING_BASES=Object.freeze(['outside','idle','move','airborne','land_hard','turn']);
export class NativeFacingTimeline{
 constructor(begin,inputs,turnClip,{rate=60,biped=NATIVE_MP_SPARTAN_FACING,landingState=null}={}){
  if(!Number.isInteger(begin)||typeof inputs!=='function'||typeof turnClip!=='function')throw Error('Native facing inputs required');
  this.begin=begin;this.inputs=inputs;this.turnClip=turnClip;this.landingState=landingState;this.rate=rate;this.dt=f(1/rate);this.frameStep=f(30/rate);
  this.maxStep=f(biped.movingTurningSpeed*this.dt);this.threshold=f(f(Math.cos(biped.stationaryTurningThreshold))+EPSILON);
  this.length=0;this.grow(256);
 }
 grow(n){
  const copy=(Type,old)=>{const a=new Type(n);if(old)a.set(old.subarray(0,this.length));return a;};
  this.facing=copy(Float32Array,this.facing);this.aim=copy(Float32Array,this.aim);this.action=copy(Uint8Array,this.action);this.mode=copy(Uint8Array,this.mode);
  this.direction=copy(Uint8Array,this.direction);this.since=copy(Int32Array,this.since);this.frame=copy(Float32Array,this.frame);
  this.desired=copy(Float32Array,this.desired);this.quadrant=copy(Int8Array,this.quadrant);
  this.base=copy(Uint8Array,this.base);this.baseDirection=copy(Int8Array,this.baseDirection);this.hold=copy(Uint8Array,this.hold);this.velocityZ=copy(Float32Array,this.velocityZ);
  this.landType=copy(Uint8Array,this.landType);this.landTicks=copy(Uint8Array,this.landTicks);this.landAge=copy(Uint8Array,this.landAge);this.capacity=n;
 }
 fill(tick){
  for(let t=this.begin+this.length;t<=tick;t++){
   if(this.length===this.capacity)this.grow(this.capacity*2);
   const i=this.length,input=this.inputs(t),prev=i>0?this.action[i-1]:OUTSIDE,prevTurn=prev===TURN_LEFT||prev===TURN_RIGHT;
   const prevBase=i>0?this.base[i-1]:BASE_OUTSIDE;
   let facing=prev!==OUTSIDE?this.facing[i-1]:NaN,action=OUTSIDE,since=t,frame=0,quadrant=-1,target=NaN;
   let base=BASE_OUTSIDE,baseDirection=-1,hold=0,landType=0,landTicks=0,landAge=0;
   if(input){
    if(!Number.isFinite(facing))facing=f(input.aim);
    // The previous tick's motor program; a life's first tick uses its own.
    const desired=nativeDesiredFacing(input.aim,input.throttle??null,prev===OUTSIDE?!input.airborne:prev!==AIRBORNE,prev===OUTSIDE?-1:this.quadrant[i-1]);
    target=desired.yaw;quadrant=desired.quadrant;
    // Move request: the previous tick's throttle; without a throttle input, the move action.
    const moveRequest=input.throttle!==undefined?!!input.throttle&&Math.hypot(input.throttle[0],input.throttle[1])>EPSILON:!!input.direction;
    // The facing step belongs to the previous tick's motor program: the takeoff tick still takes the
    // grounded step and the landing tick the airborne one.
    const airProgram=prev===OUTSIDE?!!input.airborne:prev===AIRBORNE,landing=prev===AIRBORNE&&!input.airborne;
    let request=null;
    if(airProgram){const d=wrapAngle(target-facing);facing=Math.abs(d)<=this.maxStep?f(target):f(facing+Math.sign(d)*this.maxStep);}
    else{
     if(input.aimSnap)facing=f(i>0&&prev!==OUTSIDE?this.aim[i-1]:input.aim);
     const d=wrapAngle(target-facing);
     if(prevBase===BASE_MOVE||prevBase===BASE_AIRBORNE)facing=f(facing+Math.sign(d)*Math.min(f(Math.abs(d)*MOVING_FRACTION),this.maxStep));
     else if(prevBase!==BASE_LAND){
      const dot=f(Math.cos(d)),threshold=input.controls&8?f(.99):this.threshold;
      let left=d>0;if(dot<BEHIND&&prevTurn)left=prev===TURN_LEFT;
      const soft=i>0&&this.landType[i-1]===1&&this.landAge[i-1]<this.landTicks[i-1];
      if(dot<=threshold&&!soft&&!input.airborne)request=left?TURN_LEFT:TURN_RIGHT;
      if(dot<CLAMP_DOT)facing=f(target-Math.sign(Math.sin(d))*TURN_CLAMP);
     }
    }
    // The takeoff tick keeps the grounded base (N900 +0x90 still move/idle on the first airborne
    // program tick), as the landing tick keeps the airborne one.
    if(input.airborne){action=AIRBORNE;base=BASE_AIRBORNE;if(!airProgram&&prevBase!==BASE_OUTSIDE){base=prevBase;baseDirection=this.baseDirection[i-1];hold=this.hold[i-1];}}
    else{
     // Ground program entry stores the front quadrant (N900 +0x956 = 0 on every landing tick).
     if(landing){
      quadrant=0;
      const s=this.landingState?.(-this.velocityZ[i-1]);
      landType=s?.type==='hard'?2:s?.type==='soft'?1:0;landTicks=landType?Math.min(255,s.ticks):0;
     }else if(i>0&&this.landType[i-1]&&this.landAge[i-1]<this.landTicks[i-1]){landType=this.landType[i-1];landTicks=this.landTicks[i-1];landAge=this.landAge[i-1]+1;}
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
     const hard=landType===2&&!landing;
     if(landing)base=BASE_AIRBORNE;
     else if(hard&&landAge<landTicks)base=BASE_LAND;
     else if(hard)base=BASE_IDLE;
     else if(action===TURN_LEFT||action===TURN_RIGHT)base=BASE_TURN;
     else if(moveRequest){base=BASE_MOVE;baseDirection=quadrant>=0?quadrant:QUADRANT_OF[input.direction]??0;}
     else if(landType!==1&&(prevBase===BASE_MOVE||prevBase===BASE_AIRBORNE)&&this.hold[i-1]<ACTION_HOLD_TICKS){base=prevBase;baseDirection=this.baseDirection[i-1];hold=this.hold[i-1]+1;}
     else base=BASE_IDLE;
    }
    this.aim[i]=input.aim;this.velocityZ[i]=Number.isFinite(input.velocityZ)?input.velocityZ:0;this.mode[i]=input.mode==='crouch'?1:0;this.direction[i]=DIRECTIONS.indexOf(input.direction)+1;
   }
   this.desired[i]=target;this.quadrant[i]=quadrant;this.base[i]=base;this.baseDirection[i]=baseDirection;this.hold[i]=hold;this.landType[i]=landType;this.landTicks[i]=landTicks;this.landAge[i]=landAge;
   this.facing[i]=Number.isFinite(facing)?wrapAngle(facing):NaN;this.action[i]=action;this.since[i]=since;this.frame[i]=frame;this.length++;
  }
 }
 // Stored state of a tick: {tick, facing, aim, desired, quadrant, action, mode, direction, since, frame}, or null.
 // Forget the states from `tick` on (their inputs changed); the next read integrates them again from the state before.
 rewind(tick){const n=tick-this.begin;if(Number.isInteger(n)&&n<this.length)this.length=Math.max(0,n);}
 state(tick){
  if(!Number.isInteger(tick)||tick<this.begin)return null;this.fill(tick);const i=tick-this.begin;
  return {tick,facing:this.facing[i],aim:this.aim[i],desired:this.desired[i],quadrant:this.quadrant[i],base:NATIVE_FACING_BASES[this.base[i]],baseDirection:QUADRANT_DIRECTIONS[this.baseDirection[i]]??null,action:NATIVE_FACING_ACTIONS[this.action[i]],mode:MODES[this.mode[i]],direction:DIRECTIONS[this.direction[i]-1]??null,since:this.since[i],frame:this.frame[i],landing:this.landType[i]>0&&this.landAge[i]<this.landTicks[i]};
 }
 // Facing at a clock: the tick's facing, turned toward the next tick's by the fraction (an object
 // orientation step between two updates; aim offset = aim - facing, + = aim to the left).
 at(clock){
  const tick=Math.floor(clock);if(!Number.isFinite(clock)||tick<this.begin)return null;
  const s=this.state(tick);if(!s||s.action==='outside')return null;
  // The next tick is read only between ticks: a whole-tick caller (the film owner's simulation) must not pull inputs it has not produced yet.
  const fraction=clock-tick,n=fraction>0?this.state(tick+1):null;let facing=s.facing;
  if(fraction>0&&n&&n.action!=='outside')facing=wrapAngle(facing+wrapAngle(n.facing-facing)*fraction);
  return {...s,clock,facing};
 }
}
