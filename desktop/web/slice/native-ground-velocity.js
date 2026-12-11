// Ground-mode velocity primitives of the character physics, halo3.dll sha256 b209d845...efb63
// (H3EK tag_test names the source physics\character_physics_mode_ground.cpp).
// First bricks of the full player-physics port; nothing in playback calls this yet.
//
// halo3.dll ground mode inventory (tag_test counterpart):
//  180217B34  per-tick ground update          (1406640B0)
//  180217FB0  desired velocity and move       (1406647D0)
//  180217E68  velocity change clamp           (140663000)   <- ported here
//  180218BA8  forward/left basis on the ground plane, max slope 5.2359877 rad factor (140663C60)
//  180218FFC  (untraced)
//  18021965C / 18021970C  ground contact scan (140664420)
//  1802199C4  contact clip-plane slide        (140662190)
//  1801DCD90  physics input init, writes input+0x168 = 4.8 (1405BA190)
// All arithmetic is single precision in the order the dll performs it.
const f=Math.fround;
const NATIVE_GROUND_VELOCITY=Object.freeze({
 dllSha256:'b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63',
 normalizeEpsilon:f(0.00009999999747378752),   // 18084692C
 brakeThreshold:f(0.800000011920929),          // 180846E00
 brakeRange:f(4.199999809265137),              // 180847228
 brakeAcceleration:f(20),                      // 180847308
 one:f(1)                                      // 180846EC0
});

// Player ground intent, 1801DD414 (ground input init; called by the biped input builder 1803B92AC
// for physics mode 1, unit +0x4DE). For a player biped (physics definition flag bit 2, and the
// builder's r8b clear) it REPLACES the animation-driven local velocity that 1801DCD90 wrote:
//  throttle = unit +0x1F4 (x forward, y left); length^2 > 1 -> normalised
//  each component with |c| - 0.92 >= 0 snaps to its sign (180846E4C)
//  c = crouch (unit +0x384), 0 when input flag 0x4 is set; w = 1 - c
//  forward speed  = w*G[+4] + c*G[+0x14] when x > 0, else w*G[+8] + c*G[+0x18]
//  sideways speed = w*G[+0xC] + c*G[+0x1C];  acceleration (input +0x168) = w*G[+0x10] + c*G[+0x20]
//  airborne acceleration (input +0x16C) = G[+0x24]
//  the builder's r9b flag: forward speed = G[+0] when x > 0 else 0, sideways 0
//  local velocity (input +0x15C) = (x * forward speed, y * sideways speed, 0)
//  movement forward (input +0xA8) = unit +0x194 (the facing), not the aim
// G = the game globals player block ([181FCF4C8] + 4 * [[180A46968] + 0x438]); the caller supplies it
// from the map's globals tag. Native recordings of MP Spartans show 2.25 / 2.0 / 2.0 and 9.6.
const NATIVE_THROTTLE_SNAP=f(0.9200000166893005);
export function nativePlayerGroundIntent({throttle,crouch=0,ignoreCrouch=false,speeds,restricted=false}){
 if(!Array.isArray(throttle)||throttle.length<2||!throttle.slice(0,2).every(Number.isFinite))throw Error('Unit throttle required');
 const G=speeds;for(const k of ['forward','backward','sideways','acceleration','crouchForward','crouchBackward','crouchSideways','crouchAcceleration','airborneAcceleration'])if(!Number.isFinite(G?.[k]))throw Error('Globals player speed '+k+' required');
 let x=f(throttle[0]),y=f(throttle[1]);
 const m2=f(f(y*y)+f(x*x));
 if(m2>1){const k=f(1/f(Math.sqrt(m2)));y=f(k*y);x=f(k*x);}
 const snap=v=>f(f(Math.abs(v))-NATIVE_THROTTLE_SNAP)>=0?(v===0?0:0>v?-1:1):v;
 x=snap(x);y=snap(y);
 const c=ignoreCrouch?0:f(crouch),w=f(1-c);
 let forwardSpeed=x>0?f(f(w*f(G.forward))+f(c*f(G.crouchForward))):f(f(w*f(G.backward))+f(c*f(G.crouchBackward)));
 let sidewaysSpeed=f(f(w*f(G.sideways))+f(c*f(G.crouchSideways)));
 const acceleration=f(f(w*f(G.acceleration))+f(c*f(G.crouchAcceleration)));
 if(restricted){if(!Number.isFinite(G.restrictedForward))throw Error('Globals restricted forward speed required');forwardSpeed=x>0?f(G.restrictedForward):0;sidewaysSpeed=0;}
 return {throttle:[x,y],local:[f(x*forwardSpeed),f(y*sidewaysSpeed),0],acceleration,airborneAcceleration:f(G.airborneAcceleration)};
}

// Pivot velocity, ground motor turn 1803CDAE0 at 1803CE381..1803CE5CD (only while unit +0x460 bit 6
// is set). When the body orientation changes in a tick, the engine keeps the pivot point
// p = unit +0x580 (a local offset, smoothed toward a foot-side point by 180380D60) where it was:
//  M_old = the new object matrix with the previous forward (left = up x forward, up rebuilt)
//  local = M_new^-1 * ((M_old p - M_new p) * ticks per second)      -> unit +0x58C / +0x590 (x, y)
// The biped pre-step 1803B9A34 adds it to the ground intent's local velocity (input +0x15C/+0x160)
// and clears +0x58C. Checked against the recorder's physics probe (6eef7f40, 586 ground ticks of
// two players): stick rule + this term = the engine's input local velocity to 2e-5 (median).
// The float operation order here is not yet matched instruction for instruction.
export function nativePivotLocalVelocity({previousForward,forward,up,pivot,ticksPerSecond}){
 if(![previousForward,forward,up,pivot].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)))throw Error('Previous forward, forward, up and pivot required');
 if(!Number.isInteger(ticksPerSecond)||ticksPerSecond<=0)throw Error('Tick rate required');
 const cross=(a,b)=>[f(f(a[1]*b[2])-f(a[2]*b[1])),f(f(a[2]*b[0])-f(a[0]*b[2])),f(f(a[0]*b[1])-f(a[1]*b[0]))];
 const basis=fwd=>{const F=fwd.map(f),left=cross(up.map(f),F);nativeNormalize3(left);const U=cross(F,left);nativeNormalize3(U);return {F,L:left,U};};
 const at=(B,p)=>[0,1,2].map(i=>f(f(f(B.F[i]*p[0])+f(B.L[i]*p[1]))+f(B.U[i]*p[2])));
 const P=pivot.map(f),N=basis(forward),O=basis(previousForward),a=at(O,P),b=at(N,P),rate=f(ticksPerSecond);
 const w=[0,1,2].map(i=>f(f(a[i]-b[i])*rate));
 const dot=v=>f(f(f(v[0]*w[0])+f(v[1]*w[1]))+f(v[2]*w[2]));
 return [dot(N.F),dot(N.L),dot(N.U)];
}

// Pivot point update, 180380D60 (unit +0x580/+0x584, +0x588 = 0; flag unit +0x460 bit 6).
// Active only for an unparented unit (object +0x10 == -1) in ground physics mode (unit +0x4DE == 1)
// whose motor program does not report airborne (18038322C) and whose definition flag (+0x33C bit 3)
// is clear, with both markers left_foot (string id 0x37D) and right_foot (0x37E) found and the
// pelvis (node 0) more than 1e-4 above the object origin along z. Otherwise the pivot is (0, 0, 0).
//  feet frame = object orientation at (node 0 x, node 0 y, object z); L, R = the markers in it
//  d = R.z - L.z;  d > min foot delta -> left;  d < -min foot delta -> right;
//  otherwise left when |R.x| > |L.x|, else right
//  target = the chosen marker in the object frame;  pivot += (target - pivot) * dampening (x, y)
// Biped tag (H3EK mp_masterchief): pivot min foot delta 0.005 (+0x480), pivot offset dampening 0.1
// (+0x48C). The weight at unit +0x578 (pivot-on-foot scale +0x47C, stride length scale +0x484)
// is forced to 1 for player-controlled units and is not computed here.
// 180380D60 runs at the start of the ground fitting 180381130 (call site 381200), so the markers and
// node 0 are those of the pose BEFORE leg IK. Checked with the recorder's pivot probe (6eef7f40,
// owner, 457 active ticks): this update free-runs to the engine's unit +0x580/+0x584 with zero
// error. Fed the recorded post-IK node matrices instead, the foot choice differs on about 5% of ticks.
export const NATIVE_MP_SPARTAN_PIVOT=Object.freeze({minFootDelta:f(0.005),dampening:f(0.1)});
function nativePivotFoot(left,right,minFootDelta=NATIVE_MP_SPARTAN_PIVOT.minFootDelta){
 const d=f(f(right[2])-f(left[2])),T=f(minFootDelta);
 if(d>T)return 'left';
 if(!(d>f(-T)))return 'right';
 return f(Math.abs(f(right[0])))>f(Math.abs(f(left[0])))?'left':'right';
}
// origin, forward, up: the object's; pelvis: node 0 world position; leftFoot/rightFoot: marker world
// positions; pivot: the previous value ([x, y], zero when the pivot was inactive).
export function nativePivotUpdate({pivot,active=true,origin,forward,up,pelvis,leftFoot,rightFoot,tag=NATIVE_MP_SPARTAN_PIVOT}){
 if(!active)return {pivot:[0,0],active:false,foot:null};
 if(![origin,forward,up,pelvis,leftFoot,rightFoot].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)))throw Error('Object frame, pelvis and foot markers required');
 if(!(f(f(pelvis[2])-f(origin[2]))>NATIVE_GROUND_VELOCITY.normalizeEpsilon))return {pivot:[0,0],active:false,foot:null};
 const F=forward.map(f),U=up.map(f),L=[f(f(U[1]*F[2])-f(U[2]*F[1])),f(f(U[2]*F[0])-f(U[0]*F[2])),f(f(U[0]*F[1])-f(U[1]*F[0]))];
 const local=(base,w)=>{const d=[f(f(w[0])-f(base[0])),f(f(w[1])-f(base[1])),f(f(w[2])-f(base[2]))];const dot=v=>f(f(f(d[0]*v[0])+f(d[1]*v[1]))+f(d[2]*v[2]));return [dot(F),dot(L),dot(U)];};
 const feet=[pelvis[0],pelvis[1],origin[2]],foot=nativePivotFoot(local(feet,leftFoot),local(feet,rightFoot),tag.minFootDelta);
 const target=local(origin,foot==='left'?leftFoot:rightFoot),k=f(tag.dampening),p0=f(pivot?.[0]??0),p1=f(pivot?.[1]??0);
 return {pivot:[f(f(f(target[0]-p0)*k)+p0),f(f(f(target[1]-p1)*k)+p1)],active:true,foot};
}

// Desired world velocity on the ground, 180217FB0 at 1802182AE (general branch, input flag bit 6
// clear, ground normal z above 0.001):
//  d.x = L.x*F.x - F.y*L.y;  d.y = L.x*F.y + L.y*F.x;  d.z = L.z - (d.y*N.y + d.x*N.x) / N.z
//  speed = |L|;  d normalised (1800212AC)
//  slope scale from the physics definition (input +8): d.z <= +0x64 -> x +0x58; d.z >= +0x70 -> x +0x5C;
//  d.z > +0x6C -> x (1 + (d.z - +0x6C) * (+0x5C - 1) / (+0x70 - +0x6C))
//  speed x input +0x28;  desired = d * speed
// The change handed to the clamp is desired - current velocity, with acceleration input +0x168.
// What follows the clamp in 180217FB0 (1802187F2 onward) and the contact phase 180218FFC are not
// ported: native velocity trails this by 0 to 3 ticks in steady turns (recording 6eef7f40).
export function nativeGroundDesiredVelocity({local,forward,groundNormal,slope,scale=1}){
 if(![local,forward,groundNormal].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)))throw Error('Local velocity, forward and ground normal required');
 for(const k of ['downhillCutoff','downhillScale','uphillFalloff','uphillCutoff','uphillScale'])if(!Number.isFinite(slope?.[k]))throw Error('Physics definition slope field '+k+' required');
 const L=local.map(f),F=forward.map(f),N=groundNormal.map(f);
 if(!(N[2]>f(0.0010000000474974513)))throw Error('Steep-ground branch 18021855E is not ported');
 let speed=f(Math.sqrt(f(f(f(L[0]*L[0])+f(L[1]*L[1]))+f(L[2]*L[2]))));
 const dx=f(f(L[0]*F[0])-f(F[1]*L[1])),dy=f(f(L[0]*F[1])+f(L[1]*F[0]));
 const d=[dx,dy,f(L[2]-f(f(f(dy*N[1])+f(dx*N[0]))/N[2]))];
 nativeNormalize3(d);
 const z=d[2];
 if(f(slope.downhillCutoff)>=z)speed=f(speed*f(slope.downhillScale));
 else if(z>=f(slope.uphillCutoff))speed=f(speed*f(slope.uphillScale));
 else if(z>f(slope.uphillFalloff))speed=f(speed*f(f(f(f(z-f(slope.uphillFalloff))*f(f(slope.uphillScale)-1))/f(f(slope.uphillCutoff)-f(slope.uphillFalloff)))+1));
 speed=f(speed*f(scale));
 return {direction:d,speed,velocity:[f(d[0]*speed),f(d[1]*speed),f(d[2]*speed)]};
}

// The whole ground branch of 180217FB0 (input flag bit 0 set, bit 2 and bit 6 clear, ground normal z
// above 0.001): desired velocity, clamp, then 1802187F2..1802189C7:
//  stick-down (input +0xB8 == 0): m = |v| / 2.2 * max, held to [min, max] with (min, max) =
//   (0.12, 0.234) when flag bit 3 is set, else (0.24, 0.468); x input +0xB4 when that is positive;
//   / (ticks per second / 30, integer); the change gets -m * ground normal
//  flag bit 5: change x and y scaled by 1 - input +0xA4
//  flag bit 4 and the clamp limited the change: change z -= seconds per tick * gravity (input +0x154)
//  out = v + change
// slope = physics definition (input +8): +0x64 -> downhillCutoff, +0x58 downhillScale, +0x6C
// uphillFalloff, +0x70 uphillCutoff, +0x5C uphillScale (MP Spartan: -0.7071, 1.5, 0.7071, 0.7660, 0.5).
// The dll also skips the stick-down while a global tick ([tls +0x130] +0x18) is ahead of the game
// time; that gate is not modelled (never seen closed in the recordings).
export const NATIVE_MP_SPARTAN_SLOPE=Object.freeze({downhillCutoff:f(-0.7071067690849304),downhillScale:f(1.5),uphillFalloff:f(0.7071067690849304),uphillCutoff:f(0.7660444378852844),uphillScale:f(0.5)});
export function nativeGroundMove({current,local,forward,groundNormal,flags,slope=NATIVE_MP_SPARTAN_SLOPE,scale=1,acceleration,gravity,slowdown=0,stickScale=0,stickDown=true,ticksPerSecond,secondsPerTick}){
 if(!Number.isInteger(flags)||!(flags&1)||(flags&4)||(flags&0x40))throw Error('Ground-branch input flags required');
 if(!Number.isInteger(ticksPerSecond)||!(secondsPerTick>0)||![acceleration,gravity].every(Number.isFinite))throw Error('Tick rate, acceleration and gravity required');
 const v=current.map(f),N=groundNormal.map(f),desired=nativeGroundDesiredVelocity({local,forward,groundNormal,slope,scale});
 const c=nativeVelocityChangeClamp({current:v,change:[f(desired.velocity[0]-v[0]),f(desired.velocity[1]-v[1]),f(desired.velocity[2]-v[2])],acceleration,brake:!!(flags&0x800),secondsPerTick});
 let [cx,cy,cz]=c.change;
 if(stickDown){
  const min=flags&8?f(0.11999999731779099):f(0.23999999463558197),max=flags&8?f(0.23399999737739563):f(0.46799999475479126);
  const speed=f(Math.sqrt(f(f(f(v[1]*v[1])+f(v[0]*v[0]))+f(v[2]*v[2]))));
  let m=f(f(speed/f(2.200000047683716))*max);
  m=max>Math.max(m,min)?(m>min?m:min):max;
  if(f(stickScale)>0)m=f(m*f(stickScale));
  const g=-f(f(1/f(Math.trunc(ticksPerSecond/30)))*m);
  cy=f(cy+f(g*N[1]));cx=f(cx+f(g*N[0]));cz=f(cz+f(g*N[2]));
 }
 if(flags&0x20){const k=f(1-f(slowdown));cx=f(cx*k);cy=f(cy*k);}
 if((flags&0x10)&&c.clamped)cz=f(cz-f(f(secondsPerTick)*f(gravity)));
 return {velocity:[f(cx+v[0]),f(cy+v[1]),f(cz+v[2])],desired,clamped:c.clamped,braked:c.braked};
}

// Airborne branch of the same move, 180217FB0 at 180218197 (input flag bit 2; the ground mode stays
// active while the player is off the ground):
//  wanted.x = (F.x*L.x - F.y*L.y) * scale - v.x;  wanted.y = (L.y*F.x + F.y*L.x) * scale - v.y
//  wanted.z = min(-v.z, 0) when input flag bit 11 is set, else 0
//  change = clamp(v, wanted, airborne acceleration input +0x16C, brake = flag bit 11)
//  out = v + change;  out.z -= seconds per tick * input +0x154 (gravity)
// The ground intent supplies L with crouch ignored (flag 0x4) and the globals airborne acceleration.
export function nativeAirborneVelocity({current,local,forward,scale=1,airborneAcceleration,gravity,brake=false,secondsPerTick}){
 if(![current,local,forward].every(v=>Array.isArray(v)&&v.length>=2&&v.every(Number.isFinite))||current.length!==3)throw Error('Current velocity, local velocity and forward required');
 if(![airborneAcceleration,gravity].every(Number.isFinite)||!(secondsPerTick>0))throw Error('Airborne acceleration, gravity and tick length required');
 const v=current.map(f),S=f(scale),Fx=f(forward[0]),Fy=f(forward[1]),Lx=f(local[0]),Ly=f(local[1]);
 const wanted=[f(f(f(f(Fx*Lx)-f(Fy*Ly))*S)-v[0]),f(f(f(f(Ly*Fx)+f(Fy*Lx))*S)-v[1]),brake?Math.min(f(-v[2]),0):0];
 const c=nativeVelocityChangeClamp({current:v,change:wanted,acceleration:airborneAcceleration,brake,secondsPerTick});
 return {velocity:[f(v[0]+c.change[0]),f(c.change[1]+v[1]),f(f(c.change[2]+v[2])-f(f(secondsPerTick)*f(gravity)))],clamped:c.clamped,braked:c.braked};
}

// 1800212AC: normalise in place. Returns the length; a length within 1e-4 of zero leaves the
// vector untouched and returns 0.
export function nativeNormalize3(v){
 const x=f(v[0]),y=f(v[1]),z=f(v[2]);
 const m=f(Math.sqrt(f(f(f(x*x)+f(y*y))+f(z*z))));
 if(NATIVE_GROUND_VELOCITY.normalizeEpsilon>f(Math.abs(m)))return 0;
 const k=f(NATIVE_GROUND_VELOCITY.one/m);
 v[0]=f(x*k);v[1]=f(y*k);v[2]=f(z*k);
 return m;
}

// 180217E68(current velocity, wanted change, out, acceleration, brake, &braked).
//  max = seconds per tick * acceleration
//  brake set, the change opposes the current velocity (dot < 0) and its length exceeds 0.8:
//   k = min((length - 0.8) / 4.2, 1); max += k * k * 20 * seconds per tick; braked = true
//  length > max: out = direction * max, returns true; otherwise out = the change, returns false.
// secondsPerTick is the game time value at TLS +0xC8 -> +8 (1/60 in MCC; native recordings GTIM).
export function nativeVelocityChangeClamp({current,change,acceleration,brake=false,secondsPerTick}){
 if(![current,change].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)))throw Error('Current velocity and wanted change required');
 if(!Number.isFinite(acceleration)||!(secondsPerTick>0))throw Error('Acceleration and tick length required');
 const C=NATIVE_GROUND_VELOCITY,dt=f(secondsPerTick),direction=[f(change[0]),f(change[1]),f(change[2])];
 const length=f(nativeNormalize3(direction));
 let max=f(dt*f(acceleration)),braked=false;
 if(brake){
  // dot in the dll's order: y*cy + x*cx, then + z*cz.
  const dot=f(f(f(direction[1]*f(current[1]))+f(direction[0]*f(current[0])))+f(direction[2]*f(current[2])));
  if(0>dot&&length>C.brakeThreshold){
   let k=f(f(length-C.brakeThreshold)/C.brakeRange);if(!(C.one>k))k=C.one;
   braked=true;max=f(max+f(f(f(k*k)*C.brakeAcceleration)*dt));
  }
 }
 if(length>max)return {change:[f(direction[0]*max),f(direction[1]*max),f(direction[2]*max)],clamped:true,braked,max,length};
 return {change:[f(change[0]),f(change[1]),f(change[2])],clamped:false,braked,max,length};
}
