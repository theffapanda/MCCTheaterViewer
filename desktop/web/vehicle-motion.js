// Native Halo 3 vehicle node animation for the visible film reconstruction (retail halo3.dll
// b209d845, MCC). desktop/tools/vehicle-motion-exporter + build-vehicle-motion-assets.cjs write the
// tag inputs to slice/assets/vehicle-motion.json; vehicle-playback.js supplies the film inputs.
//  0x18036BF80 vehicle animation update, in this order:
//   1. physics-type hook 0x18039AF94. Type 1 (human jeep) 0x1803BC6CC: ground_speed (0x83) at phase
//      tire position (jeep state +0x2C) / wheel circumference (jeep +0x38; phase 0 unless > 0),
//      ground_speed_rear (0x274) with the rear position (+0x30), steering (0x7E) at the steering angle
//      (+0x34). Types 3 (alien scout, 0x1803BEFA0), 4 (alien fighter, 0x1803C05E4) and 8 (chopper,
//      0x1803C5288) are ported below; types 2 and 7 (0x1803BD778, 0x1803C3958) are not, and 0, 5, 6, 9 have none.
//   2. each graph vehicle suspension entry i (graph +0x68, 0x28 bytes): phase = byte vehicle
//      +0x4F4[i] / 255, 0xFF = 1.
//   3. acc_front_back/acc_left_right/acc_up_down (0x51..0x53) at vehicle +0x2C8[i]*0.5+0.5 (not ported).
//  0x18036BF14 applies each with weight 1: animation blend screen (+0xC) set -> 0x18026C5F0, screen
//   request 0x180240A60 at (value, 0); otherwise 0x18026CAC8 at frame clamp((frames-1)*phase).
//  0x18023FF04 samples the frame (snap within 1e-4, no interpolation on the last frame). Codecs 3, 4, 6
//   and 8 (_blend_screen_codec, rotation sampler 0x18023EE3C) blend rotation components linearly and
//   divide by the length, without a hemisphere flip. The layer 0x180241E88 at weight 1 multiplies the
//   rotation (base * delta, not normalized), adds the translation and multiplies the scale.
// Human jeep simulation per tick (0x1803BC1BC, dt = the tick length):
//  - tire position += speed*dt, fmodf by the circumference, + circumference when negative; the rear
//    position holds while the e-brake (state +0x3A <- unit control flags bit 11) is set. speed = gear
//    ratio * engine speed (0x1803E0848 * state +0x4) from the havok engine model 0x1803E0A6C/0x1803E0CC8.
//  - steering 0x1803BC0B0 -> 0x1803AA230: a = atan2(D.(U x F), D.F) for the desired facing D (vehicle
//    +0x194, the driver's aim) and object forward/up F, U (+0x5C/+0x68), clamped to [-pi, pi];
//    overdampened to sign(a)*cusp*(|a|/cusp)^exponent (steering control, jeep +0x0) and clamped again;
//    negated in gear 0 (reverse). 0x180602AE0 steps the angle toward it by turn rate*dt, clamps it to
//    [maximum right, maximum left] (turning control, jeep +0x8) and takes the target when the step
//    reaches or passes it.
// Suspension per tick (0x1803DA15C; the simulated path 0x1803DACD4 passes smoothing on): P = marker +
//  U*mass point offset, ray P -> P - U*full extension depth. Hit at fraction t: c = 1 - (t*ext - comp) /
//  (ext - comp) clamped to [0, 1] (0 when |ext - comp| <= 1e-4); no hit: collision_test_point(P) ? 1 : 0.
//  Then c = 0.5*c + 0.5*previous, stored by 0x1800A34F0 as the largest byte b with b/255 <= c.
(function(root){'use strict';
const f=Math.fround,EPSILON=f(.0001),PI=f(Math.PI);
const LINEAR_ROTATION_CODECS=Object.freeze(new Set([3,4,6,8]));
const finite=Number.isFinite;
// 0x18023FF04 (180240358..39B): last frame exact; fraction < 1e-4 -> frame i, > 0.9999 -> i+1.
function snappedFrame(frame,frames){
 const i=Math.trunc(f(frame));if(i>=frames-1)return frames-1;
 const fraction=f(f(frame)-i);if(fraction<EPSILON)return i;if(fraction>f(.9999))return i+1;return f(frame);
}
const channels=new WeakMap();
function components(resource){
 let c=channels.get(resource);if(c)return c;
 c={};
 for(const [kind,field,keys]of [['rotation','Rotations','RotationKeyFrames'],['translation','Translations','TranslationKeyFrames'],['scale','Scales','ScaleKeyFrames']]){
  let si=0,ai=0;c[kind]=Array.from({length:resource.nodes},(_,n)=>{
   if(resource.staticFlags[kind]?.[n])return {keys:[0],values:[resource.staticData[field][si++]]};
   if(resource.animatedFlags[kind]?.[n]){const i=ai++;return {keys:resource.animationData[keys][i],values:resource.animationData[field][i]};}
   return null;
  });
 }
 if(c.rotation.some(Boolean)&&!LINEAR_ROTATION_CODECS.has(resource.animationData?.Codec)&&resource.animatedFlags.rotation.some(Boolean))throw Error('Untraced vehicle overlay rotation codec '+resource.animationData?.Codec);
 channels.set(resource,c);return c;
}
// One native frame of an installed overlay resource: per node {q, p, s} (null when not stored).
function sample(resource,frame){
 if(resource?.schema!=='installed-animation-decoded/v1')throw Error('Installed vehicle overlay resource required');
 if(!finite(frame))throw Error('Invalid vehicle overlay frame');
 frame=snappedFrame(Math.max(0,Math.min(resource.frames-1,frame)),resource.frames);
 const c=components(resource);
 const value=(channel,kind)=>{
  if(!channel)return null;let a=0;while(a+1<channel.keys.length&&channel.keys[a+1]<=frame)a++;
  const b=Math.min(a+1,channel.keys.length-1),u=a===b?0:f(Math.max(0,Math.min(1,f(f(frame-channel.keys[a])/f(channel.keys[b]-channel.keys[a])))));
  const A=channel.values[a],B=channel.values[b],v=f(1-u);
  if(kind==='rotation'){
   const q=[f(f(f(A.X)*v)+f(f(B.X)*u)),f(f(f(A.Y)*v)+f(f(B.Y)*u)),f(f(f(A.Z)*v)+f(f(B.Z)*u)),f(f(f(A.W)*v)+f(f(B.W)*u))];
   const length=f(Math.sqrt(f(f(f(f(q[0]*q[0])+f(q[1]*q[1]))+f(q[2]*q[2]))+f(q[3]*q[3]))));
   if(!(length>0))throw Error('Degenerate vehicle overlay rotation');const inverse=f(1/length);return q.map(x=>f(x*inverse));
  }
  // Only codec translations are interchange-scaled (x0.01); the poses they move stay in engine units.
  if(kind==='translation')return [A.X,A.Y,A.Z].map((x,k)=>{const y=[B.X,B.Y,B.Z][k];return f(f(f(f(x)*f(.01))*v)+f(f(f(y)*f(.01))*u));});
  return f(f(f(A)*v)+f(f(B)*u));
 };
 return c.rotation.map((_,n)=>({q:value(c.rotation[n],'rotation'),p:value(c.translation[n],'translation'),s:value(c.scale[n],'scale')}));
}
// 0x180240A60 -> 0x18023FF04 resolved blend-screen request (slice/native-directional-grid.js).
function gridRequest(screen,x,y){
 if(!finite(x)||!finite(y))throw Error('Finite native screen inputs required');
 const angle=k=>{const v=screen[k]?.radians;if(!finite(v)||v<0)throw Error('Native screen angle required: '+k);return f(v);};
 const count=k=>{const v=screen[k];if(!Number.isInteger(v)||v<0||v>32767)throw Error('Native screen count required: '+k);return v;};
 const right=count('RightFrameCount'),left=count('LeftFrameCount'),down=count('DownPitchFrameCount'),up=count('UpPitchFrameCount'),width=right+left+1;
 x=f(x);y=f(y);const yaw=angle(x<0?'RightYawPerFrame':'LeftYawPerFrame'),pitch=angle(y<0?'DownPitchPerFrame':'UpPitchPerFrame');
 const u=f(Math.max(-right,Math.min(left,yaw<EPSILON?0:f(x/yaw)))+right),v=f(Math.max(-down,Math.min(up,pitch<EPSILON?0:f(y/pitch)))+down);
 const lower=Math.max(0,Math.min(down+up,Math.floor(v))),upper=Math.max(0,Math.min(down+up,Math.ceil(v))),fraction=f(v-lower);
 let firstFrame=f(f(width*lower)+u),secondFrame=f(f(width*upper)+u),secondWeight=fraction,secondEnabled=true;
 if(fraction<=EPSILON){secondFrame=0;secondWeight=0;secondEnabled=false;}
 else if(f(upper-v)<=EPSILON){firstFrame=secondFrame;secondFrame=0;secondWeight=0;secondEnabled=false;}
 return {firstFrame,secondFrame,secondWeight,secondEnabled,width,frameCount:width*(down+up+1)};
}
// 0x180241008: hemisphere-correct linear mix, then normalized (slice/native-quaternion-mix.js).
function quaternionMix(a,b,weight){
 let dot=f(f(b[1]*a[1])+f(b[0]*a[0]));dot=f(dot+f(b[2]*a[2]));dot=f(dot+f(b[3]*a[3]));
 const w=f(weight),q=a.map((n,i)=>dot<0?f(n-f(f(b[i]+n)*w)):f(f(f(b[i]-n)*w)+n));
 let norm=f(f(q[1]*q[1])+f(q[0]*q[0]));norm=f(norm+f(q[2]*q[2]));norm=f(norm+f(q[3]*q[3]));
 if(!(norm>0))throw Error('Degenerate native quaternion mix');const inverse=f(f(1)/f(Math.sqrt(norm)));return q.map(n=>f(n*inverse));
}
// 0x180241E88 at weight 1: rotation base * delta (unnormalized), translation + delta, scale * delta.
function applyLayer(pose,values){
 for(let n=0;n<pose.length;n++){
  const v=values[n],p=pose[n];if(!v)continue;
  if(v.q){const [x,y,z,w]=p.rotation.map(f),[bx,by,bz,bw]=v.q;
   p.rotation=[f(f(f(f(x*bw)+f(bx*w))+f(y*bz))-f(z*by)),f(f(f(f(w*by)+f(y*bw))+f(bx*z))-f(x*bz)),f(f(f(f(z*bw)+f(bz*w))+f(x*by))-f(bx*y)),f(f(f(f(w*bw)-f(bx*x))-f(y*by))-f(z*bz))];}
  if(v.p)p.translation=p.translation.map((x,k)=>f(f(x)+v.p[k]));
  if(v.s!==null)p.scale=f(f(p.scale)*v.s);
 }
 return pose;
}
// 0x18036BF14: one vehicle overlay at weight 1 with second value 0.
function applyOverlay(graph,pose,index,value){
 const entry=graph.Animations[index],resource=graph.resources[index];
 if(!entry?.AnimationData||!resource)throw Error('Vehicle overlay '+index+' missing');
 const screenIndex=entry.AnimationData.BlendScreen;
 if(Number.isInteger(screenIndex)&&screenIndex>=0&&screenIndex!==255){
  const screen=graph.BlendScreens[screenIndex];if(!screen)throw Error('Vehicle overlay blend screen missing');
  const request=gridRequest(screen,value,0);if(request.frameCount!==resource.frames)throw Error('Vehicle screen/resource frame layout mismatch');
  const values=sample(resource,request.firstFrame);
  if(request.secondEnabled){const other=sample(resource,request.secondFrame);for(let n=0;n<values.length;n++){const a=values[n],b=other[n];
   if(a.q)a.q=quaternionMix(a.q,b.q,request.secondWeight);if(a.p)a.p=a.p.map((x,k)=>f(f(f(b.p[k]-x)*request.secondWeight)+x));if(a.s!==null)a.s=f(f(f(b.s-a.s)*request.secondWeight)+a.s);}}
  applyLayer(pose,values);
  return {index,name:entry.Name,value,frame:request.firstFrame,screen:screen.Label};
 }
 // 0x18026CAC8: frame = clamp((frame count - 1) * phase, 0, frame count - 1).
 const last=f(entry.AnimationData.FrameCount-1),frame=Math.min(last,Math.max(0,f(last*f(value))));
 applyLayer(pose,sample(resource,frame));
 return {index,name:entry.Name,value,frame};
}
// 0x1803AA230 overdampen (cusp > 0): sign(a)*cusp*(|a|/cusp)^exponent, then clamped to [-pi, pi].
function overdampen(angle,cusp,exponent){
 const a=f(Math.max(-PI,Math.min(PI,f(angle))));
 const sign=a>=0?f(1):f(-1),scaled=f(Math.pow(f(Math.abs(f(a/f(cusp)))),f(exponent)));
 return f(Math.max(-PI,Math.min(PI,f(scaled*f(f(cusp)*sign)))));
}
// 0x1803AA230 target: desired facing in the vehicle frame (left = U x F), overdampened, negated in reverse.
function steeringTarget(forward,up,desired,steering,reverse=false){
 const [Fx,Fy,Fz]=forward.map(f),[Ux,Uy,Uz]=up.map(f),[Dx,Dy,Dz]=desired.map(f);
 const lx=f(f(Uy*Fz)-f(Uz*Fy)),ly=f(f(Fx*Uz)-f(Ux*Fz)),lz=f(f(Ux*Fy)-f(Fx*Uy));
 // 0x1803AA34F..3E8 sums y, x then z; forward x, y then z.
 const left=f(f(f(ly*Dy)+f(lx*Dx))+f(lz*Dz)),ahead=f(f(f(Dx*Fx)+f(Dy*Fy))+f(Dz*Fz));
 let target=f(Math.atan2(left,ahead));
 if(steering)target=overdampen(target,steering.overdampenCuspAngle.value,steering.overdampenExponent.value);
 return reverse?f(-target):target;
}
// 0x180602AE0: rate-limited step toward the target, clamped to the turning control.
function steeringStep(state,target,turning,dt){
 state=f(state);target=f(target);const delta=f(target-state);if(delta===0)return state;
 const direction=delta>0?1:-1;let next=f(state+f(f(direction*f(turning.turnRate.value))*f(dt)));
 const right=f(turning.maximumRightTurn.value),left=f(turning.maximumLeftTurn.value);
 if(right>next)next=right;else if(next>left)next=left;
 const remaining=f(target-next),after=remaining>0?1:remaining<0?-1:0;
 return after===direction?next:target;
}
// 0x1803BDC57..CC3 alien scout: the steering angle moves toward the overdampened target with no turn
// rate: the step is limited to the maximum angle (2*pi when unset) and scaled by max(1 - interpolation
// scale, 0.1), capped at 1. The vehicle's opening/closing action (0x1803BDCE6) fades the result.
function scoutSteeringStep(state,target,scout){
 const one=f(1);let scale=Math.max(f(one-f(scout.interpolationScale.value)),f(.1));if(!(one>scale))scale=one;
 let limit=f(scout.maximumAngle.value);if(0>f(limit-EPSILON))limit=f(2*Math.PI);
 const delta=Math.min(limit,Math.max(f(target-state),f(-limit)));
 return f(f(delta*scale)+f(state));
}
// 0x1803C5033..3C507B chopper: wheel speed approaches the drive speed at wheel acceleration * dt.
function wheelSpeedStep(speed,desired,acceleration,dt){
 speed=f(speed);desired=f(desired);const delta=f(desired-speed),step=f(f(dt)*f(acceleration));
 if(delta>step)return f(step+speed);if(f(-step)>delta)return f(speed-step);return desired;
}
// 0x1803BC4C4..53B: fmodf by the circumference, + circumference when negative; 0 unless > 0.001.
function wrapTire(position,circumference){
 const c=f(circumference);if(!(c>f(.001)))return 0;
 let p=f(f(position)%c);if(0>p)p=f(p+c);return p;
}
function tirePhase(position,circumference){const c=f(circumference);return c>0?f(f(position)/c):0;}
// 0x1800A34F0 over [0, 1]: largest byte b with b/255 <= value (0xFF decodes to exactly 1).
function decode(byte){return byte===255?1:f(f(byte)/f(255));}
function quantize(value){
 value=f(value);let b=Math.trunc(f(value*f(255)))&255;
 while(b!==0&&decode(b)>value)b=(b+255)&255;
 return b;
}
// 0x1803DA15C ray: P = marker + U*mass point offset, P -> P - U*full extension depth.
function suspensionRay(marker,up,entry){
 const offset=f(entry.massPointOffset),extension=f(entry.fullExtensionGroundDepth);
 const from=marker.map((x,k)=>f(f(f(up[k])*offset)+f(x)));
 return {from,to:from.map((x,k)=>f(x+f(f(up[k])*f(-extension))))};
}
// hit: line fraction t in [0, 1] or null; inSolid: collision_test_point(P) for a miss.
function suspensionCompression(hit,inSolid,entry){
 const extension=f(entry.fullExtensionGroundDepth),compression=f(entry.fullCompressionGroundDepth),span=f(extension-compression);
 if(hit===null||hit===undefined)return inSolid?1:0;
 if(!(f(Math.abs(f(span-0)))>=EPSILON))return 0;
 const c=f(1-f(f(f(f(hit)*extension)-compression)/span));
 return Math.max(0,Math.min(1,c));
}
function smoothCompression(raw,previousByte){return quantize(f(f(f(raw)*f(.5))+f(f(decode(previousByte))*f(.5))));}
// Node pose of one vehicle: base (skeleton order) with the native overlays in native order.
// inputs: {jeep:{frontTire, rearTire, steering}|null, suspension:[phase|null per entry]}.
function compose({graph,vehicle,base,inputs}){
 if(base.length!==graph.SkeletonNodes.length||base.some((n,i)=>n.name!==graph.SkeletonNodes[i].Name||n.parent!==graph.SkeletonNodes[i].ParentNodeIndex))throw Error('Vehicle pose/skeleton mismatch');
 const pose=base.map(n=>({name:n.name,parent:n.parent,translation:[...n.translation],rotation:[...n.rotation],scale:n.scale})),applied=[];
 const jeep=vehicle.humanJeep;
 if(jeep&&inputs.jeep){
  const c=jeep.wheelCircumference.value,h=jeep.hooks;
  if(h.groundSpeed!==null)applied.push(applyOverlay(graph,pose,h.groundSpeed,tirePhase(inputs.jeep.frontTire,c)));
  if(h.groundSpeedRear!==null)applied.push(applyOverlay(graph,pose,h.groundSpeedRear,tirePhase(inputs.jeep.rearTire,c)));
  if(h.steering!==null)applied.push(applyOverlay(graph,pose,h.steering,inputs.jeep.steering));
 }
 // 0x1803C5288: ground_speed at wheel position / circumference (0 unless > 0), then steering.
 if(vehicle.chopper&&inputs.chopper){
  const h=vehicle.chopper.hooks;
  if(h.groundSpeed!==null)applied.push(applyOverlay(graph,pose,h.groundSpeed,tirePhase(inputs.chopper.tire,vehicle.chopper.wheelCircumference.value)));
  if(h.steering!==null)applied.push(applyOverlay(graph,pose,h.steering,inputs.chopper.steering));
 }
 // 0x1803BEFA0 and 0x1803C05E4: steering only.
 const steeringOnly=vehicle.alienScout??vehicle.alienFighter;
 if(steeringOnly&&Number.isFinite(inputs.steering))applied.push(applyOverlay(graph,pose,steeringOnly.hooks.steering,inputs.steering));
 for(const [k,s]of vehicle.suspension.entries()){const phase=inputs.suspension?.[k];if(phase!==null&&phase!==undefined)applied.push(applyOverlay(graph,pose,s.animation,phase));}
 return {nodes:pose,applied};
}
const api={LINEAR_ROTATION_CODECS,snappedFrame,sample,gridRequest,quaternionMix,applyLayer,applyOverlay,overdampen,steeringTarget,steeringStep,scoutSteeringStep,wheelSpeedStep,wrapTire,tirePhase,decode,quantize,suspensionRay,suspensionCompression,smoothCompression,compose};
if(typeof module!=='undefined'&&module.exports)module.exports=api;root.HaloVehicleMotion=api;
})(globalThis);
