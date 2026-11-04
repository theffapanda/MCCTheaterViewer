// Native third-person (following) camera of a seated unit, halo3.dll b209d845 (MCC retail).
// Data: slice/assets/vehicle-cameras.json (desktop/tools/vehicle-camera-exporter, tag offsets pinned).
//  - 0x1801326E8 (game and theater directors 0x180211E80/0x180212750): a seated unit uses the following
//    camera (mode 0, c_following_camera vtable 0x1807FB748) when its seat has "third person camera"
//    (flags bit 4), or "third person on enter" (bit 6) while it enters or exits, or when its held
//    weapon tag sets bit 15 at +0x18C. Mode changes blend over the globals camera block's
//    enter (+0x98) / exit (+0x9C) vehicle transition times (0x180216EE8).
//  - c_following_camera::update 0x180213CF4 builds the observer command:
//      0x180355898 unit_get_camera_info: camera object = the vehicle, camera = seat unit camera
//        (seat +0x68); focus 0x1803555EC = vehicle centre of mass (0x180345004, render-interpolated)
//        replaced by the seat camera marker when it is named; a seat with driver AND third person
//        camera (flags & 0x14) keeps the centre of mass.
//      yaw/pitch = player control facing +0x514 (the selected film command in theater); pitch clamped
//        to +-pi/2; t = 0x180214A54 bisection so the track direction's elevation equals the pitch;
//        P = track position at t (0x1802146C0); forward = (cos y cos p, sin y cos p, sin p);
//        focus offset O = ((cos p |P| + P.x), -P.y, (sin p |P| + P.z)) * 1, focus distance |P|;
//        up = 0x18009FCB8(forward); camera acceleration 0x180214B28 adds a rate-limited offset to the
//        focus; alien scout physics (type 3) with flags bit 0 keeps the vehicle heading as yaw.
//      field of view = MCC profile vehicle FOV (profile +0x70, 0x18017EC48).
//  - observer 0x1801802B4 (horizontal-frame path): look point L = focus + h O.x + r O.y + z O.z with
//    h = normalize(forward.xy), r = (h.y, -h.x, 0); 0x18018081C eye = L - forward |P|; then the
//    collision pass 0x18017E8B4 (slice/native-observer-collision.js) with origin = the ultimate
//    parent's centre of mass (command +0x88). Pre-collision the eye is focus + yaw-rotated P.
(function(root){'use strict';
const f=Math.fround;
const SEAT_DRIVER=1<<2,SEAT_THIRD_PERSON_CAMERA=1<<4,SEAT_THIRD_PERSON_ON_ENTER=1<<6;
const HALF_PI=f(1.570796),ROOT_HALF=f(0.7071068),ROOT_SPAN=f(0.2928932),BISECT=f(0.0001);
// 0x1801326E8, seat part. entering: the unit is in the seat's enter/exit (or 0x18039A76C) state.
function seatUsesThirdPerson(flags,{entering=false,weaponThirdPerson=false}={}){
 if(weaponThirdPerson)return true;
 if(flags&SEAT_THIRD_PERSON_ON_ENTER&&entering)return true;
 return !!(flags&SEAT_THIRD_PERSON_CAMERA);
}
// 0x180355898: drivers of third-person seats keep the vehicle centre of mass as focus.
const driverFocus=flags=>(flags&(SEAT_DRIVER|SEAT_THIRD_PERSON_CAMERA))===(SEAT_DRIVER|SEAT_THIRD_PERSON_CAMERA);
// 0x1800A10EC with v = (1,0,0): v' = (2w^2-1)v + 2(q.v)q + 2w(q x v).
function trackDirection(q){
 const [x,y,z,w]=q.map(f),s=f(f(f(w*w)+f(w*w))-1),d=f(x+x);
 return [f(f(x*d)+s),f(f(y*d)+f(f(w+w)*z)),f(f(z*d)-f(f(w+w)*y))];
}
// 0x180214D80: Newton forward-difference cubic through four samples at t0, t0+dt, t0+2dt, t0+3dt.
function cubic(p0,p1,p2,p3,t0,dt,t){
 const d1=f(p1-p0),d2=f(p2-p1),d3=f(p3-p2),e2=f(d2-d1),e3=f(f(d3-d2)-e2);
 let r=f(f(f(t-f(t0+f(dt+dt)))*e3)/f(dt*3));
 r=f(f(f(r+e2)*f(t-f(t0+dt)))/f(dt+dt));
 r=f(f(f(r+d1)*f(t-t0))/dt);
 return f(r+p0);
}
// 0x1802146C0: camera track direction and position at t in [0,1]; fewer than four control points
// give direction (1,0,0) and position 0.
function trackSample(points,t,{position=true}={}){
 const n=points?.length??0;
 if(n<4)return {direction:[1,0,0],position:[0,0,0],fallback:true};
 const inv=f(1/(n-1)),k=Math.trunc(f((n-1)*t));
 let i=k;
 if(k>0)for(;;){if(i+4<=n&&i<=k-1)break;i--;if(i<=0)break;}
 const t0=f(i*inv),window=points.slice(i,i+4),dirs=window.map(p=>trackDirection(p.orientation));
 return {index:i,
  direction:[0,1,2].map(c=>cubic(dirs[0][c],dirs[1][c],dirs[2][c],dirs[3][c],t0,inv,t)),
  position:position?[0,1,2].map(c=>cubic(window[0].position[c],window[1].position[c],window[2].position[c],window[3].position[c],t0,inv,t)):null};
}
// 0x180214A54: bisect t so that the track direction's elevation equals the camera pitch.
function trackParameter(points,pitch){
 let lo=0,hi=1,t;
 do{
  t=f(f(hi+lo)*0.5);
  const d=trackSample(points,t,{position:false}).direction,elevation=f(Math.atan2(d[2],f(Math.sqrt(f(f(d[1]*d[1])+f(d[0]*d[0]))))));
  if(pitch>elevation)lo=t;else hi=t;
 }while(f(hi-lo)>BISECT);
 return t;
}
// 0x18009FCB8: up = L x forward with L = normalize(forward.y, -forward.x, 0) (fallback +x).
function upFromForward(forward){
 let L=[forward[1],f(-forward[0]),0];const l=f(Math.sqrt(f(f(L[0]*L[0])+f(L[1]*L[1]))));
 L=l===0?[1,0,0]:[f(L[0]/l),f(L[1]/l),0];
 return [f(f(L[1]*forward[2])-f(L[2]*forward[1])),f(f(L[2]*forward[0])-f(L[0]*forward[2])),f(f(L[0]*forward[1])-f(L[1]*forward[0]))];
}
const dot=(a,b)=>f(f(f(a[0]*b[0])+f(a[1]*b[1]))+f(a[2]*b[2]));
// 0x180214B28: one camera acceleration update. Frame M = (h, z x h, z) from the horizontal forward
// (0x18011F958); per axis the target |v.K|^power * scale against the velocity sign, clamped to
// +-maximum and weighted between perpendicular and axial by the forward's share of the axis;
// the stored offset moves toward it by at most dt * maximum camera velocity.
function accelerationStep(state,dt,forward,up,velocity,acceleration){
 if(!acceleration)return state.slice();
 let h=[forward[0],forward[1],0],l=f(Math.hypot(h[0],h[1]));
 if(l===0){h=[up[0],up[1],0];l=f(Math.hypot(h[0],h[1]));}
 h=l===0?[1,0,0]:[f(h[0]/l),f(h[1]/l),0];
 const axes=[h,[f(-h[1]),h[0],0],[0,0,1]],local=v=>axes.map(a=>dot(v,a));
 const lf=local(forward),lv=local(velocity),ls=local(state),limit=f(dt*acceleration.maximumVelocity);
 const next=[0,1,2].map(i=>{
  const a=acceleration.axes[i],v=lv[i];
  let x=f(f(Math.pow(Math.abs(f(v*a.k)),a.power))*f((v>0?-1:1)*a.scale));
  x=Math.min(a.maximum,Math.max(-a.maximum,x));
  if(a.axial!==0||a.perpendicular!==0){const w=Math.max(0,f(f(lf[i]-ROOT_HALF)/ROOT_SPAN));x=f(x*f(f(w*f(a.axial-a.perpendicular))+a.perpendicular));}
  const delta=Math.min(limit,Math.max(-limit,f(x-ls[i])));
  return f(ls[i]+delta);
 });
 return [0,1,2].map(c=>f(f(f(axes[0][c]*next[0])+f(axes[1][c]*next[1]))+f(axes[2][c]*next[2])));
}
// c_following_camera command and the observer's horizontal-frame look point (pre-collision).
function followingCamera({points,focus,yaw,pitch,accelerationOffset=null,vehicleForward=null,alienScoutFlags=null,physicsType=null}){
 pitch=f(Math.min(HALF_PI,Math.max(-HALF_PI,f(pitch))));yaw=f(yaw);
 const t=trackParameter(points,pitch),track=trackSample(points,t),P=track.position;
 const cp=f(Math.cos(pitch)),sp=f(Math.sin(pitch));
 if(physicsType===3&&alienScoutFlags&1&&vehicleForward)yaw=f(Math.atan2(vehicleForward[1],vehicleForward[0]));
 const forward=[f(f(Math.cos(yaw))*cp),f(f(Math.sin(yaw))*cp),sp];
 const length=f(Math.sqrt(f(f(f(P[1]*P[1])+f(P[0]*P[0]))+f(P[2]*P[2]))));
 const offset=[f(f(cp*length)+P[0]),f(-P[1]),f(f(sp*length)+P[2])];
 const shifted=accelerationOffset?focus.map((x,i)=>f(f(x)+accelerationOffset[i])):focus.map(f);
 // 0x1801802B4 flat path: h = normalize(forward.xy) (0x1800A4164), r = (h.y, -h.x).
 const hl=f(Math.hypot(forward[0],forward[1])),hx=hl>0?f(forward[0]/hl):forward[0],hy=hl>0?f(forward[1]/hl):forward[1];
 const look=[f(shifted[0]+f(f(offset[0]*hx)+f(offset[1]*hy))),f(shifted[1]+f(f(offset[0]*hy)-f(offset[1]*hx))),f(shifted[2]+offset[2])];
 const eye=look.map((x,i)=>f(x-f(forward[i]*length)));
 return {t,trackIndex:track.index,trackPosition:P,trackDirection:track.direction,focus:shifted,offset,distance:length,forward,up:upFromForward(forward),look,eye,yaw,pitch};
}
// Root rigid body centre of mass in world space (rootRigidBody from the asset). Node -1 bodies sit on
// the object transform; others on their render node (vehicle-playback.js nodePose).
function centerOfMass(rootBody,transform,nodeTransform=null){
 if(!rootBody?.centerOfMass)return null;
 const frame=rootBody.node>=0&&nodeTransform?nodeTransform:{position:[0,0,0],orientation:{forward:[1,0,0],left:[0,1,0],up:[0,0,1]},scale:1};
 const b=frame.orientation,c=rootBody.centerOfMass,s=frame.scale??1;
 const local=[0,1,2].map(i=>frame.position[i]+(b.forward[i]*c[0]+b.left[i]*c[1]+b.up[i]*c[2])*s);
 const o=transform.orientation,ts=transform.scale??1;
 return [0,1,2].map(i=>f(transform.position[i]+(o.forward[i]*local[0]+o.left[i]*local[1]+o.up[i]*local[2])*ts));
}
// 0x18017EC48: MCC profile vehicle FOV (degrees) in radians; 70 degrees without a profile value and
// the 0x180846A24 constant when 0x1801818C0 rejects the value (outside 1..150 degrees or not finite).
const float32=bits=>{const view=new DataView(new ArrayBuffer(4));view.setUint32(0,bits,true);return view.getFloat32(0,true);};
const FOV_DEFAULT=float32(0x3F9C61AA),DEGREE=float32(0x3C8EFA35),FOV_MAXIMUM=float32(0x40278D36),FOV_REJECTED=float32(0x3CAEAE08);
function vehicleFov(degrees){
 if(degrees===undefined||degrees===null||!Number.isFinite(Number(degrees)))return FOV_DEFAULT;
 const value=f(f(degrees)*DEGREE);
 return value>=DEGREE&&value<=FOV_MAXIMUM?value:FOV_REJECTED;
}
const api={seatUsesThirdPerson,driverFocus,trackDirection,trackSample,trackParameter,upFromForward,accelerationStep,followingCamera,centerOfMass,vehicleFov,
 SEAT_DRIVER,SEAT_THIRD_PERSON_CAMERA,SEAT_THIRD_PERSON_ON_ENTER};
if(typeof module!=='undefined'&&module.exports)module.exports=api;root.HaloVehicleCamera=api;
})(globalThis);
