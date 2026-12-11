// Weapon IK (halo3.dll MCC retail b209d845): the unit's hands pulled onto the held weapon's markers.
//  Points: 0x180382134 -> 0x180381F28 walks the unit graph's class "weapon ik" blocks in four stages
//   (iterator 0x18022E8C8, block lookup 0x180231B1C): (mode, class), (mode, any), (any, class), (any, any).
//   Every point of every stage is visited; a unit node already solved this pass is skipped (bit mask), and a
//   point whose unit marker or weapon marker is missing (0x180343D74 fails) is skipped. Data:
//   slice/assets/native-weapon-ik.json (desktop/tools/build-weapon-ik.cjs, installed map graph).
//  Solve: 0x1806013EC(node of the unit marker, marker local, weapon marker world, weight):
//   desired node world = weapon marker world * inverse(unit marker local); only the position is blended
//   by the weight (pos = w * desired + (1 - w) * current, skipped when |w - 1| < 1e-4), the rotation is the
//   desired one; two-bone solve 0x1800A3C08 on grandparent / parent / node (nativeLegSolve, the same
//   routine the ground fitting uses); descendants follow (0x180248640). Not called when the weight is 0.
//  Weight: biped mixing board (0x1809672B0) fader 5 "weapon_ik", fixed point / 8192 (0x18022F948).
//   0x180382450: target full (state 3, 0x2000) with curve 2 over 0.1333 s when 0x1803914B4 allows and the
//   unit is not dual wielding (0x180358640); otherwise target 0 (state 1) with curve 3 over 0.0667 s, or at
//   once when the playing animation has playback flag bit 0 (0x1803916D4(unit, 0)). Times are stored in
//   1/256 s (0x18026DD98: 34 and 17). Curves (0x18026DEA4): 2 = u + u^2 (1 - u), 3 = u^2.
//   0x1803914B4: on while the action channel (channel 0) plays nothing or one of ALLOWED_ACTIONS; off for any
//   other action (reload, throws, ready, put away, overheat...); off in BLOCKED_UNIT_STATES; playback flag
//   bit 3 (DisableWeaponIk) of the playing animation turns it off, bit 7 turns it on.
import * as T from './three.module.js';
import {nativeLegSolve} from './native-ground-fitting.js';

const ANY='any';
// String ids 4..10 and the melee family accepted by 0x1803914B4 (0x25A.., 0x46.., 0x2A6, 0x2D7, 0x2EE).
export const ALLOWED_ACTIONS=new Set(['chamber_1','chamber_2','fire_1','fire_2','charged_1','charged_2','melee',
 'melee_lunge','melee_lunge_airborne','melee_lunge_unaimed','melee_lunge_unaimed_airborne','melee_back','melee_left','melee_right',
 'melee_dash','melee_dash_airborne','melee_strike_1','melee_strike_2','melee_strike_3','melee_strike_4','melee_airborne','leap_melee',
 'melee_1sthit','melee_1sthit2idle','melee_2ndhit','melee_2ndhit2idle','melee_3rdhit','melee_off_hand','melee_flurry','melee_tackle']);
// Unit animation state (+0x90) values that turn it off (0x1803914B4 after 0x18039A76C).
export const BLOCKED_UNIT_STATES=new Set(['resurrect_front','resurrect_back','melee_continuous','leap_start','leap_airborne','airborne_dead',
 'landing_dead','exit','flying_front','flying_back','flying_left','flying_right','h_ping','user_animation']);
export const PLAYBACK_DISABLE_WEAPON_IK=1<<3,PLAYBACK_FORCE_WEAPON_IK=1<<7,PLAYBACK_DISABLE_INTERPOLATION_IN=1<<0;
const UP_SECONDS=34/256,DOWN_SECONDS=17/256;

// IK points of a (mode, class) in native visiting order; graph = native-weapon-ik.json graphs.spartan / .elite.
export function weaponIkPoints(graph,mode,cls){
 const out=[];if(!graph?.modes||!cls)return out;
 for(const [m,c] of [[mode,cls],[mode,ANY],[ANY,cls],[ANY,ANY]]){
  const block=graph.modes.find(x=>x.label===m)?.classes?.find(x=>x.label===c);
  if(block)for(const p of block.weaponIk)out.push(p);
 }
 return out;
}
// 0x1803914B4 for the viewer's inputs: label of the action channel (null = nothing playing), the unit state,
// the playing animation's playback flags.
export function weaponIkAllowed({actionLabel=null,unitState=null,playbackFlags=0}={}){
 let on=actionLabel==null||ALLOWED_ACTIONS.has(actionLabel);
 if(unitState&&BLOCKED_UNIT_STATES.has(unitState))on=false;
 if(playbackFlags&PLAYBACK_DISABLE_WEAPON_IK)on=false;
 if(playbackFlags&PLAYBACK_FORCE_WEAPON_IK)on=true;
 return on;
}
const curve=(type,u)=>type===2?u+u*u*(1-u):type===3?u*u:u;
// Fader 5 of one unit. update(seconds, on, snapOff) returns the weight at `seconds` (film time). A seek (time going
// back or jumping more than a second) settles on the target at once: the fader's history is not replayed.
export class WeaponIkFader{
 constructor(){this.at=null;this.target=0;this.start=0;this.t0=0;this.duration=0;this.type=0;}
 valueAt(seconds){if(!(this.duration>0))return this.target;const u=Math.min(1,Math.max(0,(seconds-this.t0)/this.duration));return this.start+(this.target-this.start)*curve(this.type,u);}
 update(seconds,on,snapOff=false){
  const target=on?1:0;
  if(this.at===null||seconds<this.at||seconds-this.at>1){this.at=seconds;this.target=target;this.duration=0;return target;}
  if(target!==this.target){
   const from=this.valueAt(seconds);this.start=from;this.t0=seconds;this.target=target;
   if(on){this.duration=UP_SECONDS;this.type=2;}else if(snapOff){this.duration=0;}else{this.duration=DOWN_SECONDS;this.type=3;}
  }
  this.at=seconds;return this.valueAt(seconds);
 }
}

const markerOf=(object,name)=>object?.data?.markers?.find(m=>m.name===name)?.instances?.[0]??null;
const mm=Array.from({length:4},()=>new T.Matrix4()),vv=Array.from({length:4},()=>new T.Vector3()),qq=new T.Quaternion(),one=new T.Vector3(1,1,1);
const local=(out,m)=>out.compose(vv[0].fromArray(m.position),qq.fromArray(m.rotation),one);
// Solves the points on a posed rig (three.js world matrices current) against the placed weapon. Returns the
// unit bone indices it moved.
export function applyWeaponIk(rig,weapon,points,weight){
 const moved=[];if(!(weight>0)||!points?.length||!rig?.bones||!weapon?.bones)return moved;
 const done=new Set();
 for(const point of points){
  const um=markerOf(rig,point.marker),wm=markerOf(weapon,point.attachToMarker);if(!um||!wm)continue;
  if(done.has(um.bone))continue;
  const end=rig.bones[um.bone],parent=end?.parent,grand=parent?.parent;
  if(!end||!parent?.isBone||!grand?.isBone)continue;
  const weaponBone=weapon.bones[wm.bone];if(!weaponBone)continue;
  // desired = weapon marker world * inverse(unit marker local)
  const target=mm[0].multiplyMatrices(weaponBone.matrixWorld,local(mm[1],wm));
  const desired=mm[2].multiplyMatrices(target,local(mm[3],um).invert());
  const position=new T.Vector3(),quaternion=new T.Quaternion(),scale=vv[1];desired.decompose(position,quaternion,scale);
  if(Math.abs(weight-1)>=1e-4)position.lerpVectors(end.getWorldPosition(vv[2]),position,weight);
  done.add(um.bone);
  if(nativeLegSolve(grand,parent,end,{position,quaternion}))moved.push(um.bone);
 }
 return moved;
}
