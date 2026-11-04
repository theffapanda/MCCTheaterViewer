// Dual wielding (halo3.dll MCC retail b209d845).
//  Hands: 0x180358640 is dual when unit+0x262 (primary hand slot) and +0x263 (secondary)
//   both hold a weapon. Unit update group 17 writes those bytes; the film keeps them as
//   inventory.primary / inventory.secondary (decoder-worker.js inventoryDelta).
//  Third person: the ready path 0x1803AFD38 / 0x1803DB96D replaces the weapon class
//   (definition +0x3DC) with "dual" (0x1F4); the type stays definition +0x3E0. Grip setup
//   0x180382754 then fills overlay channels 3 (primary type, arm_offsets, 0x400),
//   4 (second type, arm_offsets, 0x800), 5 (primary type, grip, 0x400) and 6 (second type,
//   grip, 0x800). 0x18022FC10 composes base channels, then overlay channels 0..6 in order,
//   then the blend-screen channels (0x180240A60). 0x800 is the secondary hand: per-hand
//   overlay starts 0x18038F470 use 0x81D for hands 1/3 and 0x41D otherwise.
//  Attachment: 0x18035CDE0(weapon, unit, hand) attaches the weapon to the unit marker named
//   by unit definition +0x19C (right_hand, hand 0) or +0x1A0 (left_hand, hand 1) through
//   0x180343FF8. The child marker is unit +0x1A4 (right_hand_mc) if the weapon has it, else
//   weapon definition +0x3D8; every dual-wieldable weapon checked leaves both unset, so the
//   weapon origin sits on the hand marker (the existing right-hand rule).
//  First person: 0x1802C4990 builds one slot per hand (slot i = hand slot +0x262+i) with the
//   weapon's first-person graph and class "dual". 0x1802C4D40 starts slot 0 with channel
//   flags 0x101D and slot 1 with 0x201D (0x2000 gates "left arm only" sounds, 0x1802328B8).
//   0x1802C4FB4 keeps only "left arm member" (node flag 0x20) entries in slot 1's hands
//   remap, so slot 0 poses the shared hands model and slot 1 overwrites the left arm
//   (0x1802C0D20 -> 0x1802C561C). Slot 1's gun is re-parented from its right hand to the
//   left-hand node (flag 0x08) and built by 0x1802320B8: local = inverse(right hand) * gun,
//   T = left hand * mirror(left axis) * local, then the T axis most aligned with the left
//   hand's left axis is negated so T is a rotation again.
import * as T from './three.module.js';
import {NativeBodyEvaluator} from './native-body-evaluator.js';
import {nativeGraphEntry} from './native-graph-entry.mjs';
import {nativeLocomotionClipSet,nativeLocomotionPose} from './native-locomotion.js';

export const DUAL_CLASS='dual';
const ANY='any';

// 0x180358640 on recorded inventory. Returns null unless both hands hold a weapon.
export function dualHands(state){
 if(!state)return null;
 const primary=state.weaponSlot,secondary=state.nativeSecondary;
 if(!Number.isInteger(primary)||primary<0||!Number.isInteger(secondary)||secondary<0)return null;
 if(!Number.isInteger(state.weaponTagIndex)||!Number.isInteger(state.secondaryWeaponTagIndex))return null;
 return {primarySlot:primary,secondarySlot:secondary,primaryTagIndex:state.weaponTagIndex,secondaryTagIndex:state.secondaryWeaponTagIndex,
  primaryId:state.id??null,secondaryId:state.secondaryId??null,source:'recorded-unit-hand-slots'};
}

export class NativeDualBody {
 constructor(bundle,locomotionGraph,defaults){
  if(bundle?.schema!=='native-dual-locomotion/v1')throw Error('Native dual locomotion bundle required');
  this.bundle=bundle;this.defaults=defaults;this.tree=bundle.graphModes;
  this.evaluator=new NativeBodyEvaluator({...locomotionGraph,BlendScreens:bundle.blendScreens},bundle.resources);
 }
 entry(mode,type,block,label){
  const hit=nativeGraphEntry(this.tree,mode,DUAL_CLASS,type,block,label);
  if(!hit||hit.graphIndex!==-1||!this.evaluator.resources.has(hit.animation))return null;
  return hit;
 }
 route(mode,label){const hit=this.entry(mode,ANY,'actions',label);if(!hit)throw Error('Unresolved native dual route '+mode+':'+label);return hit.animation;}
 // Move/walk routes of the dual class for native-locomotion.js (any weapon type).
 clipSet(){
  if(this.locomotionClips)return this.locomotionClips;
  const set=nativeLocomotionClipSet('dual:'+(this.bundle.graphSha256??''),this.evaluator,(mode,label)=>this.entry(mode,ANY,'actions',label)?.animation??null,{hasCrouch:!!this.entry('crouch',ANY,'actions','idle')});
  set.family='spartan:'+this.bundle.graphSha256;set.stateKey='dual:any';
  set.base=(mode,id,frame)=>this.evaluator.base(this.defaults,id,frame);
  set.idle=(mode,seconds)=>{const id=this.route(mode,'idle'),n=this.evaluator.resources.get(id).frames;return set.base(mode,id,((seconds*30)%n+n)%n);};
  return this.locomotionClips=set;
 }
 // Native base locomotion with the dual class's clips; idle at the life clock as base() does.
 locomotionBase(timeline,state,clock,elapsed,{mix,clone,blend,seconds}){
  const e=this.evaluator,defaults=this.defaults,idles=new Map();
  const idle=s=>{const key=s.mode+':'+s.clock;let pose=idles.get(key);if(!pose){const at=elapsed+(s.clock-clock)/60;if(s.clipSet?.idle)pose=s.clipSet.idle(s.mode,at);else{const id=this.route(s.mode,'idle'),n=e.resources.get(id).frames;pose=e.base(defaults,id,((at*30)%n+n)%n);}idles.set(key,pose);}return pose;};
  return nativeLocomotionPose(timeline,state,clock,{base:(mode,id,frame)=>e.base(defaults,id,frame),idle:s=>clone(idle(s)),ground:idle,mix,clone,blend,seconds,cacheOwner:this});
 }
 // Base clip phase and the idle/move velocity mix follow the crouch reconstruction
 // (animations.js crouchBasePose); only the resources come from the dual class.
 base(mode,elapsed,localVelocity,airborne){
  const e=this.evaluator,defaults=this.defaults;
  if(airborne)return e.airborneArc(defaults,this.route(mode,'airborne_arc'),airborne.phase);
  const frameAt=(id,seconds)=>{const n=e.resources.get(id).frames;return ((seconds*30)%n+n)%n;};
  const idle=this.route(mode,'idle');let pose=e.base(defaults,idle,frameAt(idle,elapsed));
  const speed=localVelocity.length(),movement=Math.min(1,speed/.9);
  if(movement>.001){
   const forward=localVelocity.x>=0?'front':'back',side=localVelocity.y>=0?'left':'right',sum=Math.abs(localVelocity.x)+Math.abs(localVelocity.y),sideWeight=sum?Math.abs(localVelocity.y)/sum:0;
   const fa=this.route(mode,'move_'+forward),sa=this.route(mode,'move_'+side);
   const a=e.base(defaults,fa,frameAt(fa,elapsed)),b=e.base(defaults,sa,frameAt(sa,elapsed));mixPose(a,b,sideWeight);
   for(let i=0;i<a.nodes.length;i++)if(a.nodes[i].parent<0){a.poses[i].p.x=pose.poses[i].p.x;a.poses[i].p.y=pose.poses[i].p.y;}
   mixPose(pose,a,movement);
  }
  return pose;
 }
 // Overlay channels 3..6 in native order, then the aim screens (blend-screen array).
 // Aim uses the *_up still/moving entries as the missile-pod native aim does.
 compose(pose,{mode,primaryType,secondaryType,pitch,movement}){
  const e=this.evaluator,graph=e.graph,used=[];
  const channels=[['arm_offsets',primaryType,graph.RightArmNodes],['arm_offsets',secondaryType,graph.LeftArmNodes],['grip',primaryType,graph.RightArmNodes],['grip',secondaryType,graph.LeftArmNodes]];
  for(const [label,type,mask] of channels){
   const hit=this.entry(mode,type,'overlays',label);
   if(!hit){used.push({label,type,status:'unresolved'});continue;}
   pose=e.layer(pose,{id:hit.animation,frame:0,mask});
   used.push({label,type,status:'applied',animation:e.resources.get(hit.animation).name});
  }
  const still=this.entry(mode,ANY,'overlays','aim_still_up'),moving=this.entry(mode,ANY,'overlays','aim_move_up'),mix=T.MathUtils.clamp(movement,0,1);
  if(still){
   let aimed=e.gridLayer(pose,{id:still.animation,x:0,y:pitch});
   if(mix>0&&moving)mixPose(aimed,e.gridLayer(pose,{id:moving.animation,x:0,y:pitch}),mix);
   pose={...pose,poses:aimed.poses};used.push({label:'aim',status:'applied'});
  }else used.push({label:'aim',status:'unresolved'});
  return {pose,channels:used};
 }
}

function mixPose(a,b,weight){
 if(weight<=0)return a;
 for(let i=0;i<a.poses.length;i++){const p=a.poses[i],q=b.poses[i];p.p.lerp(q.p,weight);p.q.slerp(q.q,weight);p.s=T.MathUtils.lerp(p.s,q.s,weight);}
 return a;
}

// First-person hands: slot 0 poses every node, slot 1 overwrites the left-arm members.
// All first-person graph nodes flagged 0x20 are the l_* nodes (H3EK fp graphs).
export function mergeFirstPersonHands(right,left){
 const byName=new Map(left.nodes.map((n,i)=>[n.name,i]));
 const out={...right,poses:right.poses.map(p=>({p:p.p.clone(),q:p.q.clone(),s:p.s}))};
 right.nodes.forEach((n,i)=>{if(!n.name.startsWith('l_'))return;const j=byName.get(n.name);if(j===undefined)return;const s=left.poses[j];out.poses[i].p.copy(s.p);out.poses[i].q.copy(s.q);out.poses[i].s=s.s;});
 return out;
}

// 0x1802320B8 for the slot-1 gun. Matrices are object-space Maps (OriginalAnimations.matrices).
export function mirroredLeftGun(handMatrices,slotMatrices,{gun='gun',fromHand='r_hand',toHand='l_hand'}={}){
 const from=slotMatrices.get(fromHand),source=slotMatrices.get(gun),target=handMatrices.get(toHand);
 if(!from||!source||!target)return null;
 const local=from.clone().invert().multiply(source);
 const mirror=new T.Matrix4().makeScale(1,-1,1);
 const result=target.clone().multiply(mirror).multiply(local);
 // Axis of the result most aligned with the left hand's left (second) axis is negated.
 const hand=new T.Vector3().setFromMatrixColumn(target,1).normalize();
 const dots=[0,1,2].map(i=>{const a=new T.Vector3().setFromMatrixColumn(result,i);return a.dot(hand)**2;});
 const axis=dots[0]>=dots[1]&&dots[0]>=dots[2]?0:dots[1]>=dots[2]?1:2;
 result.multiply(new T.Matrix4().makeScale(axis===0?-1:1,axis===1?-1:1,axis===2?-1:1));
 // Children keep their slot-1 transform relative to the gun.
 const rebase=result.clone().multiply(source.clone().invert());
 return {gun:result,rebase,axis};
}
