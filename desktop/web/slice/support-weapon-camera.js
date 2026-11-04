import * as T from './three.module.js';

// Authored support-camera positions orbit the unit camera marker. The track
// already contains pitch; only the player's yaw rotates it into world space.
export function supportWeaponCamera(profile,position,aim,markerPosition,rayFraction){
 const source=profile.supportCamera;if(!source?.points?.length)return null;
 const direction=new T.Vector3(...aim).normalize(),yaw=Math.atan2(direction.y,direction.x);
 const range=source.pitchRange.map(d=>d*Math.PI/180);
 const pitch=T.MathUtils.clamp(Math.asin(T.MathUtils.clamp(direction.z,-1,1)),...range);
 const points=source.points.map(p=>{const rotation=new T.Quaternion(...p.rotation).normalize();return {...p,rotation,pitch:Math.asin(T.MathUtils.clamp(new T.Vector3(1,0,0).applyQuaternion(rotation).z,-1,1))};}).sort((a,b)=>a.pitch-b.pitch);
 const index=points.findIndex(p=>p.pitch>=pitch),b=points[index<0?points.length-1:index],a=points[Math.max(0,index<0?points.length-1:index-1)];
 const t=b.pitch>a.pitch?T.MathUtils.clamp((pitch-a.pitch)/(b.pitch-a.pitch),0,1):0;
 const turn=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),yaw);
 const offset=new T.Vector3(...a.position).lerp(new T.Vector3(...b.position),t).applyQuaternion(turn);
 const rotation=a.rotation.clone().slerp(b.rotation,t).premultiply(turn);
 const anchor=markerPosition?new T.Vector3(...markerPosition):new T.Vector3(...position).add(new T.Vector3(0,0,source.height));
 const length=offset.length(),fraction=length>0?rayFraction?.(anchor.toArray(),offset.toArray()):null;
 if(Number.isFinite(fraction))offset.multiplyScalar(T.MathUtils.clamp(fraction-.04/length,0,1));
 return {position:anchor.clone().add(offset).toArray(),anchor:anchor.toArray(),forward:new T.Vector3(1,0,0).applyQuaternion(rotation).toArray(),up:new T.Vector3(0,0,1).applyQuaternion(rotation).toArray(),pitch,source:source.tagPath};
}
