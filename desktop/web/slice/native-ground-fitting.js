import * as T from './three.module.js';
// Biped ground fitting, halo3.dll b209d845 0x180381130 (run per grounded biped after the animation
// pose, before attachments):
//  - ground normal: unit +0x548 (support contact), limited to the biped's maximum slope angle (def
//    +0x380; 0x1800A06C8 rotates it toward up), smoothed into unit +0x56C by
//    normalize(n + (previous - n) * ground normal dampening (def +0x460));
//  - contact point C = origin + (0,0,radius) - n * (radius + 0.0164) (def +0x348 radius,
//    0x18037CF54; 0.0164 at 0x18084AD48), origin height h0 = max(0, origin.z - C.z);
//  - flat (|n.z - 1| < 1e-4): each foot marker target z = max(C.z, foot z - h0), root target
//    (0, 0, -h0);
//  - sloped: the plane through C with normal n; per foot w = clamp((pelvis z - foot z) / span, 0, 1)^2
//    (span = pelvis z - origin z, node 0), a foot below the plane rises to it, one above it moves
//    toward it by w, never above the pelvis. Animations without root movement (frame info none:
//    idle, 0x18026BEF8 tests resource member +0x0E on the active channels) also lean the root
//    downhill by span * root leaning scale (def +0x470), limited to the square of the farthest
//    foot's reach along the lean, and turn the feet to the ground (pitch/roll limited by def
//    +0x478/+0x474, weighted by w); the root z is the mean of the clamped foot deltas' extremes plus
//    the plane height at the origin;
//  - the soft-landing dip (unit +0x6B0, nativeLandingDip) is added to the root z, limited to
//    +-span * root offset max scale (def +0x464);
//  - unit +0x560 root offset = (offset * d + (1 - d) * target) * (1 - crouch) (d = root offset
//    dampening, def +0x468; crouch = unit +0x384), z limited to +-span * max scale. A non-zero
//    offset is added to every node, and both legs are solved back onto their foot targets
//    (0x1806013EC -> two-bone 0x1800A3C08: hip/knee/foot, reach clamped to [|a-b|*1.02, (a+b)*0.98],
//    knee by the law of cosines in the plane of the old knee, the foot takes the target rotation).
// Native-state check (Heretic mcc-tracer-hips-20261103 capture-380-1440, all players): the flat
// recurrence matches unit +0x568 at median 2e-8 over 1,797 standing ticks and all 56 dip ticks to
// 4e-6 (steady -0.0164); the sloped lean matches +0x560/+0x564 to 1e-5 on idle players; the normal
// smoothing matches +0x56C at median 5e-8. The pass has no crouch gate: the offset only freezes when
// 0x180380D60 leaves unit +0x460 bit 0x40 clear (physics gate 0x18038322C; 381 ticks, none moved), and
// in the capture those are airborne ticks, which the grounding timeline already skips. Unresolved:
// +0x548 here is the viewer's support contact on the authored collision, not the native controller
// manifold.
const f=Math.fround;
const NATIVE_GROUND_FIT_SKIN=f(.0164);
// mp_masterchief and mp_elite (H3EK tool export-tag-to-xml): identical ground fitting data.
const NATIVE_MP_GROUND_FIT=Object.freeze({radius:.175,maxSlopeAngle:50*Math.PI/180,normalDampening:.75,rootOffsetMaxScale:.6,rootOffsetDampening:.8,rootLeaningScale:.1,footRollMax:5.00003*Math.PI/180,footPitchMax:40*Math.PI/180});
const clamp=(x,lo,hi)=>x<lo?lo:x>hi?hi:x;
// Raw normal limited to the maximum slope angle, then smoothed (unit +0x56C).
function nativeGroundNormalStep(previous,raw,fit=NATIVE_MP_GROUND_FIT){
 let n=raw;const c=Math.cos(fit.maxSlopeAngle);
 if(n[2]<c){const h=Math.hypot(n[0],n[1]),s=Math.sin(fit.maxSlopeAngle);n=h>1e-9?[n[0]/h*s,n[1]/h*s,c]:[0,0,1];}
 if(!previous)return n;
 const d=fit.normalDampening,x=[0,1,2].map(k=>n[k]+(previous[k]-n[k])*d),l=Math.hypot(...x);
 return l>1e-9?x.map(v=>v/l):[0,0,1];
}
// One tick of the pass. pose: {pelvisDz (pelvis z above the origin), feet: [{d: marker position
// minus origin}, ...] (left, right), movement (an active animation has root movement)}.
// Returns the root target, the foot target z values and whether the legs are solved.
function nativeGroundFitTarget({origin,normal:n,dip=0},pose,fit=NATIVE_MP_GROUND_FIT){
 const r=fit.radius,k=-(NATIVE_GROUND_FIT_SKIN+r),C=[origin[0]+n[0]*k,origin[1]+n[1]*k,origin[2]+r+n[2]*k];
 const h0=Math.max(0,origin[2]-C[2]),span=Math.max(1e-4,pose.pelvisDz),pelvisZ=origin[2]+pose.pelvisDz;
 const M=pose.feet.map(foot=>[origin[0]+foot.d[0],origin[1]+foot.d[1],origin[2]+foot.d[2]]);
 let target,feetZ,solve,weights=[0,0],gradient=null;
 if(Math.abs(n[2]-1)<1e-4){target=[0,0,-h0];feetZ=M.map(m=>Math.max(C[2],m[2]-h0));solve=false;}
 else{
  const gx=-n[0]/n[2],gy=-n[1]/n[2],lean0=(origin[0]-C[0])*gx+(origin[1]-C[1])*gy;gradient=[gx,gy];solve=true;
  feetZ=M.map((m,i)=>{const w=clamp((pelvisZ-m[2])/span,0,1)**2;weights[i]=w;const plane=(m[0]-C[0])*gx+(m[1]-C[1])*gy+C[2],d=plane-m[2];return Math.min(pelvisZ,d>0?plane:m[2]+d*w);});
  if(pose.movement)target=[0,0,-h0];
  else{
   const vl=Math.hypot(n[0],n[1]);let lx=0,ly=0;
   if(vl>1e-9){const s=-(span*fit.rootLeaningScale);lx=s*-n[0]/vl;ly=s*-n[1]/vl;}
   if(!(Math.abs(lx)<1e-4&&Math.abs(ly)<1e-4)){const len=Math.hypot(lx,ly),ux=lx/len,uy=ly/len,reach=Math.max(...M.map(m=>(m[0]-origin[0])*ux+(m[1]-origin[1])*uy));const l=Math.min(len,reach*reach);lx=ux*l;ly=uy*l;}
   const lo=-.5*span,hi=.33*span,deltas=feetZ.map((z,i)=>clamp(z-M[i][2],lo,hi));
   feetZ=M.map((m,i)=>m[2]+deltas[i]);
   const z=clamp((Math.min(0,...deltas)+Math.max(0,...deltas))*.5+lean0,-hi,hi);
   target=[lx,ly,z-h0];
  }
 }
 const limit=span*fit.rootOffsetMaxScale;
 if(Math.abs(dip)>1e-4)target[2]=clamp(target[2]+dip,-limit,limit);
 return {target,feetZ,solve,weights,gradient,limit,contact:C,turnFeet:solve&&!pose.movement};
}
function nativeGroundFitStep(offset,target,{crouch=0,limit},fit=NATIVE_MP_GROUND_FIT){
 const d=fit.rootOffsetDampening,o=offset.map((v,k)=>(v*d+(1-d)*target[k])*(1-crouch));
 o[2]=clamp(o[2],-limit,limit);return o;
}
// Per-life tick history. inputs(tick) -> null (no pass this tick: airborne, outside the life) or
// {origin, rawNormal, crouch, dip}. The offset is rebuilt over the dampening window ending at the
// clock with the presented pose's terms (0.8^24 < 0.5%), so a seek and forward playback agree.
const NATIVE_GROUND_FIT_WINDOW=24;
export class NativeGroundFitTimeline{
 constructor(begin,inputs,fit=NATIVE_MP_GROUND_FIT){this.begin=begin;this.inputs=inputs;this.fit=fit;this.cache=new Map();}
 tick(t){
  if(t<this.begin)return null;if(this.cache.has(t))return this.cache.get(t);
  const x=this.inputs(t)??null;
  if(this.cache.size>4096)this.cache.delete(this.cache.keys().next().value);
  this.cache.set(t,x);return x;
 }
 // Forget the cached inputs from `tick` on (their source changed).
 rewind(tick){for(const t of this.cache.keys())if(t>=tick)this.cache.delete(t);}
 // State at integer tick t: {offset, ran (the pass ran at t), now (that tick's inputs and target)}.
 // Skipped ticks (airborne) keep the normal and offset.
 at(t,pose){
  let offset=null,now=null,normal=null;
  for(let u=Math.max(this.begin,t-NATIVE_GROUND_FIT_WINDOW);u<=t;u++){
   const raw=this.tick(u);if(!raw)continue;
   normal=nativeGroundNormalStep(normal,raw.rawNormal,this.fit);const x={...raw,normal};
   const result=nativeGroundFitTarget(x,pose,this.fit);
   offset=offset?nativeGroundFitStep(offset,result.target,{crouch:x.crouch,limit:result.limit},this.fit):(()=>{const o=result.target.map(v=>v*(1-x.crouch));o[2]=clamp(o[2],-result.limit,result.limit);return o;})();
   if(u===t)now={...x,...result};
  }
  return {offset:offset??[0,0,0],ran:!!now,now};
 }
}
// Two-bone leg solve in world space (0x1800A3C08). thigh/calf/foot are three.js bones (foot's parent
// calf, calf's parent thigh); target: {position: Vector3, quaternion: Quaternion} of the foot node.
const sv=Array.from({length:10},()=>new T.Vector3()),sq=Array.from({length:6},()=>new T.Quaternion());
export function nativeLegSolve(thigh,calf,foot,target){
 const h=thigh.getWorldPosition(sv[0]),k=calf.getWorldPosition(sv[1]),p=foot.getWorldPosition(sv[2]);
 const a=sv[3].subVectors(k,h).length(),b=sv[4].subVectors(p,k).length();if(!(a>1e-4&&b>1e-4))return false;
 const dir=sv[5].subVectors(target.position,h);let d=dir.length();if(!(d>1e-9))return false;dir.divideScalar(d);
 const lo=Math.min(Math.abs(a-b)*1.02,(a+b)*.98),hi=(a+b)*.98;d=clamp(d,lo,hi);
 const kd=sv[6].subVectors(k,h).divideScalar(a),y=sv[7].copy(kd).addScaledVector(dir,-kd.dot(dir));
 if(y.lengthSq()<1e-12)return false;y.normalize();
 const cos=clamp((a*a+d*d-b*b)/(2*a*d),-1,1),sin=Math.sqrt(Math.max(1e-8,1-cos*cos));
 const knee=sv[8].copy(h).addScaledVector(dir,a*cos).addScaledVector(y,a*sin),end=sv[9].copy(h).addScaledVector(dir,d);
 // Thigh: old knee direction onto the new one; calf: its turned foot direction onto the new one.
 const r1=sq[0].setFromUnitVectors(kd,sv[3].subVectors(knee,h).divideScalar(a));
 const oldFoot=sv[4].subVectors(p,k).divideScalar(b).applyQuaternion(r1),r2=sq[1].setFromUnitVectors(oldFoot,sv[6].subVectors(end,knee).normalize());
 const thighWorld=thigh.getWorldQuaternion(sq[2]).premultiply(r1),calfWorld=calf.getWorldQuaternion(sq[3]).premultiply(r1).premultiply(r2);
 const setWorld=(bone,world)=>{const parent=bone.parent?bone.parent.getWorldQuaternion(sq[4]):sq[4].identity();bone.quaternion.copy(parent.invert().multiply(world));bone.updateMatrixWorld(true);};
 setWorld(thigh,thighWorld);setWorld(calf,calfWorld);setWorld(foot,sq[5].copy(target.quaternion));
 return true;
}
// Foot turned toward the ground plane (381130 .. 0x18038185B): delta = marker^-1 * ground frame
// (0x1800A0008: left = n x forward). 0x18011FE5C reads yaw atan2(-L.x, F.x), pitch -asin(U.x) and
// roll atan2(-U.y, U.z), which is R = Rx(roll) Ry(-pitch) Rz(yaw): three.js order XYZ. Yaw is zeroed,
// pitch limited by def +0x478 and roll by +0x474, then the rotation is blended from identity by w
// (0x1800A0CD8: linear with a hemisphere check, normalized by 0x1800A090C) and applied on the right.
const euler=new T.Euler();
export function nativeFootGroundTurn(markerQuaternion,normal,w,fit=NATIVE_MP_GROUND_FIT){
 const n=sv[0].set(...normal),forward=sv[1].set(1,0,0).applyQuaternion(markerQuaternion);
 forward.addScaledVector(n,-forward.dot(n));if(forward.lengthSq()<1e-12)return markerQuaternion.clone();forward.normalize();
 const left=sv[2].crossVectors(n,forward),m=new T.Matrix4().makeBasis(forward,left,n),ground=sq[0].setFromRotationMatrix(m);
 const local=sq[1].copy(markerQuaternion).invert().multiply(ground);
 euler.setFromQuaternion(local,'XYZ');euler.z=0;euler.y=clamp(euler.y,-fit.footPitchMax,fit.footPitchMax);euler.x=clamp(euler.x,-fit.footRollMax,fit.footRollMax);
 const limited=sq[2].setFromEuler(euler),t=clamp(w,0,1),s=limited.w<0?-t:t;
 const weighted=sq[3].set(limited.x*s,limited.y*s,limited.z*s,1-t+limited.w*s).normalize();
 return markerQuaternion.clone().multiply(weighted);
}
