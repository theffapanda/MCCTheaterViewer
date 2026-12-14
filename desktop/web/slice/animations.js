import {updateModelWorld} from './model-world-matrices.js';
import * as T from './three.module.js';
import {NativeBodyEvaluator} from './native-body-evaluator.js';
import {nativeManagerRootMotion} from './native-root-motion.js';
import {sampleAmmo} from './ammo.js';
import {availableNativeRoute} from './native-route-availability.js';
import {recordedLifeAnimationSeconds} from './actor-animation-clock.js';
import {groundedGait} from './recorded-motion.js';
import {blendDeathEntry as blendCapturedPose} from './corpse-ragdoll-gate.js';
import {NativeDualBody,dualHands} from './native-dual-wield.js';
import {nativeDirectionalGridRequest} from './native-directional-grid.js';
import {nativeQuaternionMix,nativeOverlayQuaternion} from './native-quaternion-mix.js';
import {nativeLocomotionAt,nativeLocomotionClipSet,nativeLocomotionPose} from './native-locomotion.js';
import {nativePingOverlay} from './native-ping-flinch.js';
// Unit state-change transition time: H3EK 140AACA70 stores 8/30 s (14120E068) in the
// state record (+0x6C) whenever mode/state/class/type change (mask at 140AAD03B..D06B).
// The consumer captures the current node pose and blends linearly from it, starting one
// tick in (same path the death ping uses; see corpse-ragdoll-gate.js).
export const NATIVE_STATE_CHANGE_SECONDS=Math.fround(8/30);
// First-person state change (tag_test 0x140969937.., halo3.dll 0x1802C26CD): the pose blends
// linearly from a snapshot of the outgoing pose (0x140969FF0, slot+0xC4, curve 0) over 8/30 s,
// half that into melee/reload labels and not at all into fire, ready, overheated, misfire and
// reload_exit. The interpolator advances one tick when set, then one per tick.
const FP_BLEND_NONE=new Set(['fire_1','fire_2','ready','overheated','misfire_1','misfire_2','ready_overheated','reload_exit']);
const FP_BLEND_HALF=new Set(['melee','reload_empty','reload_full','reload_enter','melee_1sthit','melee_strike_1','melee_strike_2','melee_strike_3','melee_strike_4']);
const FP_TICK=1/60;
function firstPersonLabel(clip){return String(clip||'').replace(/^first_person /,'').replace(/\.JM.$/,'').replace(/ var\d+$/,'');}
// Measured on halo3.dll's camera through the clips' camera_control track (final camera against the base
// first-person camera, full recording of film 6eef7f40, recording player): with a = ticks since the tick the
// action starts in the engine, the new clip's weight is smoothstep((a + 1) / N) for a >= 1, against a frozen
// snapshot of the pose shown on the start tick (a = 0 still shows the previous state, see preview.js).
//  N = 16 (8/30 s) into put_away: sniper melee -> put-away 10830, weights 0.043, 0.093, 0.156, 0.232, 0.316,
//   0.407, 0.5, 0.593, 0.684, 0.768, 0.844 on 10831..10841; sword lunge -> put-away 8971 the same on 8972..8978.
//  N = 8 into melee and reload: battle rifle melee_strike_1 from 12487, weights 0.156, 0.316, 0.5, 0.684,
//   0.844, 0.957, 1 on 12488..12494; rocket launcher reload_empty from 27534 the same on 27535..27540.
// The earlier linear 0.1 s for melee came from one coarser sample (bffc84a3 slot 1: 0.17, 0.33, 0.51, 0.70,
// 0.88, 0.99), which this curve fits to 0.04.
function nativeFirstPersonBlendSeconds(label){return FP_BLEND_NONE.has(label)?0:FP_BLEND_HALF.has(label)?Math.fround(NATIVE_STATE_CHANGE_SECONDS*.5):NATIVE_STATE_CHANGE_SECONDS;}
// age: seconds since the action's engine start tick (film-keyed actions are shifted to it in preview.js).
export function nativeFirstPersonBlendWeight(label,age){const T=nativeFirstPersonBlendSeconds(label);if(!(T>0))return 1;const x=Math.min(1,Math.max(0,(age+FP_TICK)/T));return x*x*(3-2*x);}
const nativeFirstPersonBlends=()=>globalThis.window?.HaloPrototype?.firstPersonNativeBlends!==false;
const vec=()=>new T.Vector3(),quat=()=>new T.Quaternion();
const smooth=x=>{x=T.MathUtils.clamp(x,0,1);return x*x*(3-2*x);};
// Third-person graph label of a weapon-actions.js action (Spartan routes and slice/elite-body-actions.js).
// A lunging weapon's melee clips (weapon-actions.js lungeWeapons) keep their native labels.
export function bodyActionLabel(action){return action.kind==='reload'?'reload_1':action.kind==='melee'?action.clip.match(/^first_person (melee_(?:dash|lunge(?:_unaimed)?)(?:_airborne)?)\.JMM$/)?.[1]??`melee_strike_${action.clip.match(/strike_(\d+)/)?.[1]||1}`:action.kind==='fire'&&/melee_lunge/.test(action.clip)?'melee_lunge':action.kind==='fire'?'fire_1':action.kind==='grenade'?'throw_grenade':action.kind==='equipment'?'throw_equipment':action.kind;}
// Melee start fallback (halo3.dll 3B497C): when the unit refuses the chosen melee_strike_N (3B4BB6 returns 0) the engine
// retries melee_strike_1 (3B4BF2), then the plain melee action, string id 0xA (3B4C92). Other labels have no retry.
export function bodyActionLabels(action){const label=bodyActionLabel(action);return /^melee_strike_\d+$/.test(label)?[...new Set([label,'melee_strike_1','melee'])]:[label];}
export function actionClipSeconds(action,duration,markers=action.markers){
 const marker=markers?.find(m=>m.type==='primary_keyframe');
 // Melee sets no playback rate: the unit goal (3b4c12) and first-person clip
 // both run at their authored rate from the melee start tick.
 if(action.kind==='grenade'&&action.releaseAge>0&&marker&&action.releaseAge<action.duration){
  // First- and third-person native clips have different release frames.
  // Both hands reach their own native keyframe at the recorded count decrement.
  return action.age<=action.releaseAge?action.age*marker.seconds/action.releaseAge:marker.seconds+(action.age-action.releaseAge)*(duration-marker.seconds)/(action.duration-action.releaseAge);
 }
 return action.poseDuration>0?action.age*duration/action.poseDuration:action.age;
}
// Native-route layer weight. Timing/weight carriers remain reconstruction until accepted native state exists.
// The unit's own (third-person) action, for every weapon and every kind of action. halo3.dll's replacement channel
// (unit +0x1FF4 state, +0x1FFA animation, +0x2008 frame) for all players of Cyberdyne 6eef7f40 ticks 194..1753 and
// Standoff bffc84a3 ticks 3009..4567, joined with the action list:
//  one rule for the length: the clip advances half a frame per tick and the action ends on the tick it shows its
//   last frame. The engine's last frame is this unit clip's frame count - 1 on every natural end: fire 6 -> 5 (45),
//   ready 19 -> 18 (36), reload 51 -> 50 (9), grenade 38 -> 37 (7), melee 31 -> 30, put-away 6 -> 5. A re-triggered
//   action starts again from frame 0 (each shot of a burst, which the list already gives as its own action).
//  where it starts depends only on how the list keys the action (its source):
//   recorder-* (the recording player's simulation): on the list's tick, frame 0 (fire 15, ready 18, put-away 18 of 21);
//   inventory-refill, native-forced-switch: one tick after the list's, frame 0 (3 and 27);
//   every other source (event, inventory-transition, recorded-player-control...): first shown one tick after the
//   list's, already at frame 0.5, so the clip itself is not shifted (fire 38, reload 6, grenade 8, melee 2, ready 3).
// unitActionPhase(action, rate, frames) -> {phase: -1 before it shows, 0 showing, 1 over; shift: ticks the clip
// time is behind the list's}. frames: the unit clip's frame count (0 when unknown: never cut).
const UNIT_FRAME_ZERO_SOURCES=new Set(['inventory-refill','native-forced-switch']);
// Overheat, for every weapon with heat, from the weapon's own heat (native-weapon-heat-state.js, tag-driven). The
// unit plays 'overheating' from the tick after the weapon enters the overheated state, and 'o_h_exit' timed to show
// its last frame on the tick before the weapon recovers. Spartan Laser, Standoff bffc84a3, both shots of one player:
// rounds S..S+8, 'overheating' from S+11, 'o_h_exit' S+98..S+144 (47 ticks for 24 frames), heat back under the
// recovery threshold at S+145 with the tag's overheated loss of 0.4 /s; a weapon put away while hot and drawn again
// played the exit on that same tick (3381 = 3283 + 98). Other heat weapons take the same rule from their own tags
// and clips; none of them overheated in the recordings.
// span: {enter, recover} engine ticks (enter: the weapon's overheated flag is set; recover: it clears).
export function unitHeatAction(span,clock,rate,mapping,clips,profileId){
 if(!span||!mapping||!(clock>span.enter)||!(clock<span.recover))return null;
 const exit=clips?.[mapping.o_h_exit],exitFrames=exit?Math.round(exit.duration*exit.fps):0,exitTicks=exitFrames>0?2*(exitFrames-1)+1:0;
 const exitStart=Number.isFinite(span.recover)&&exitTicks?Math.max(span.enter+1,span.recover-exitTicks):Infinity;
 const leaving=clock>=exitStart,start=leaving?exitStart:span.enter+1,bodyClip=leaving?mapping.o_h_exit:mapping.overheating,clip=clips?.[bodyClip];
 if(!bodyClip||clock<start)return null;
 return {kind:leaving?'overheatExit':'overheat',clip:'',bodyClip,profileId,start:[start,-1],age:(clock-start)/rate,duration:clip?.duration??(span.recover-start)/rate,source:'recorder-weapon-heat',markers:[]};
}
// A barrel round that no list action carries (recorder-fire-simulation.js chargeRoundsFor: the primary barrel of a
// spew-charge trigger while it charges). The unit plays that barrel's fire label (weapon +0x17C 1 / 2 = fire_1 /
// fire_2) from the round's own tick at frame 0, like every other shot; a one-frame clip therefore shows for one
// tick. Spartan Laser, Standoff bffc84a3: unit state fire_1 on 235 of 235 round ticks and on no other tick.
export function unitRoundAction(round,clock,rate,mapping,clips,profileId){
 const bodyClip=round?mapping?.['fire_'+(round.barrel+1)]:null;if(!bodyClip||clock<round.clock)return null;
 return {kind:'fire',clip:'',bodyClip,profileId,start:[round.clock,-1],age:(clock-round.clock)/rate,duration:clips?.[bodyClip]?.duration||1/rate,source:'recorder-charge-round',payload:{barrel:round.barrel},markers:[]};
}
export function unitActionPhase(action,rate=60,frames=0){
 const source=typeof action?.source==='string'?action.source:'',recorder=source.startsWith('recorder'),late=recorder?0:1,shift=!recorder&&UNIT_FRAME_ZERO_SOURCES.has(source)?1:0;
 const ticks=Math.round(action.age*rate*1e4)/1e4;
 return {phase:ticks<late?-1:frames>=1&&(ticks-shift)*.5>frames-1?1:0,shift,late};
}
// Third-person state change, measured on MCC's recorded node poses (Last Resort 4E338FF4, slot 7: battle rifle melee at 16992
// cut by a forced weapon switch at 17001; right hand to spine distance per tick): the outgoing pose is held as a snapshot and
// the new action comes in over 16 ticks (8/30 s) with the same curve as the first-person blend, smoothstep((a + 1) / N):
// measured fractions 0.037 0.083 0.139 0.204 0.278 0.37 0.454 (a = 1..7), 0.63 (9), 0.80 (11), 0.935 (13), 1 (15) against
// 0.043 0.093 0.156 0.232 0.316 0.407 0.5, 0.684, 0.844, 0.957, 1. Into melee, reload and throws the unit takes half that
// (throw measured 0.133 s on Standoff bffc84a3; melee and reload taken from the first-person rule). Fire keeps its short fade.
// The former 0.06 s fade hid a melee that a weapon switch interrupts after a few ticks.
export function bodyActionBlendSeconds(action){return action.kind==='fire'?.06:['melee','reload','grenade','equipment'].includes(action.kind)?Math.fround(NATIVE_STATE_CHANGE_SECONDS*.5):NATIVE_STATE_CHANGE_SECONDS;}
export function bodyActionBlendWeight(action){if(globalThis.HaloPrototype?.nativeBodyActionBlend===false||action.kind==='fire')return action.age<.06?smooth(action.age/.06):1;const x=Math.min(1,Math.max(0,(action.age+FP_TICK)/bodyActionBlendSeconds(action)));return x*x*(3-2*x);}
export function actionLayerWeight(action){return action.kind==='fire'?1:action.blendFrom&&bodyActionBlendWeight(action)<1?1:Math.min(smooth(action.age/.06),action.chained||action.nextId||action.cancelledBy?1:smooth((action.duration-action.age)/.08));}
// Installed grounded goal IDs and names; selection of a goal is external.
const groundedMotionLabels=Object.freeze({21:'move_front',22:'move_back',23:'move_left',24:'move_right'});
const nodeLookups=new WeakMap();
const locomotionEvaluators=new WeakMap();
function nodeLookup(nodes){let lookup=nodeLookups.get(nodes);if(!lookup){lookup=new Map(nodes.map((n,i)=>[n.name,i]));nodeLookups.set(nodes,lookup);}return lookup;}
function clipFrame(c,seconds,loop,skipReference){const first=skipReference?1:0,last=c.frameCount-1,span=last-first+1;let f=seconds*c.fps;return loop?((f%span)+span)%span+first:T.MathUtils.clamp(f+first,first,last);}
// Only immutable keyframe storage is shared. Clip metadata, alias duration,
// evaluators and scratch poses keep their existing ownership.
const sharedClipValues=new Map();let clipReferences=0,referencedClipBytes=0;
function decodedClipValues(encoded){clipReferences++;let values=sharedClipValues.get(encoded);if(!values){const raw=atob(encoded),bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);values=new Float32Array(bytes.buffer);sharedClipValues.set(encoded,values);}referencedClipBytes+=values.byteLength;return values;}
export function animationReuseStats(){return {references:clipReferences,unique:sharedClipValues.size,referencedBytes:referencedClipBytes,uniqueBytes:[...sharedClipValues.values()].reduce((n,v)=>n+v.byteLength,0)};}
export class OriginalAnimations {
 constructor(data,profile){this.profile=profile;this.supplementalLocomotion=data.nativeLocomotion;data={...data,clips:{...data.clips}};for(const [canonical,source]of Object.entries(profile?.animationAliases||{})){if(!data.clips[source])throw Error("Missing profile clip "+source);data.clips[canonical]=data.clips[source];}this.source=data.source;this.metadata=data.metadata;this.clips={};for(const [name,c] of Object.entries(data.clips)){this.clips[name]={...c,duration:(c.frameCount-(name.endsWith('.JMO')?1:0))/c.fps};}
  if(data.nativeGrip){const g=data.nativeGrip;if(g.schema!=='native-weapon-grip/v1'||g.resource.animationType!=='Replacement')throw Error('Native sparse grip required');const evaluator=new NativeBodyEvaluator(g.graph,{[g.animationId]:g.resource}),values=evaluator.sample(g.animationId,0),clip=this.clips[profile?.thirdPersonAnimations?.grip||g.resource.name.replaceAll(':',' ')+'.JMR'];if(!clip||clip.nodes.length!==g.graph.SkeletonNodes.length||clip.nodes.some((n,i)=>n.name!==g.graph.SkeletonNodes[i]?.Name))throw Error('Native grip/profile skeleton mismatch');this.nativeGripComponents=values.map((v,i)=>({i,...v})).filter(v=>((g.graph.RightArmNodes[v.i>>>5]|g.graph.LeftArmNodes[v.i>>>5])>>>(v.i%32))&1).filter(v=>v.q||v.p||v.s!==null);}
  if(data.nativeAmmunition){const a=data.nativeAmmunition;if(a.schema!=='native-weapon-ammunition/v1'||a.resource.animationType!=='Replacement')throw Error('Native ammunition replacement required');this.nativeAmmunition={evaluator:new NativeBodyEvaluator(a.graph,{[a.animationId]:a.resource}),id:a.animationId,frames:a.resource.frames};}
  if(data.nativeBodyActions){const b=data.nativeBodyActions;if(b.schema!=='native-body-actions/v1')throw Error('Native body actions bundle required');this.nativeActionEvaluator=new NativeBodyEvaluator(b.graph,b.resources);this.nativeActionRoutes=b.routes;this.nativeActionGraph=b.graph;this.nativeWeaponClass=b.weaponClass??null;this.nativeActionClipRoutes=Object.fromEntries(Object.values(b.routes).map(r=>[r.name.replaceAll(':',' ')+'.'+(r.animationType==='Overlay'?'JMO':'JMR'),r]));}
 }
 // Playback owns each actor's current pose until its next update. Keep scratch
 // poses isolated per actor; unscoped callers still receive independent values.
 withPoseStorage(owner,evaluate){const stores=this.poseStores??=new WeakMap();let storage=stores.get(owner);if(!storage){storage={poses:new Map(),counts:new Map(),matrices:new WeakMap(),clones:new WeakMap()};stores.set(owner,storage);}const previous=this.poseStorage;storage.counts.clear();this.poseStorage=storage;try{return evaluate();}finally{this.poseStorage=previous;}}
 clonePose(base){
  const storage=this.poseStorage;
  if(!storage)return {...base,poses:base.poses.map(v=>({p:v.p.clone(),q:v.q.clone(),s:v.s}))};
  let slots=storage.clones.get(base.nodes);if(!slots){slots=[];storage.clones.set(base.nodes,slots);}
  const index=storage.counts.get(slots)||0;storage.counts.set(slots,index+1);
  let clone=slots[index];
  if(!clone||clone.poses.length!==base.poses.length){clone={poses:base.poses.map(v=>({p:v.p.clone(),q:v.q.clone(),s:v.s}))};slots[index]=clone;}
  else for(let i=0;i<base.poses.length;i++){const source=base.poses[i],target=clone.poses[i];target.p.copy(source.p);target.q.copy(source.q);target.s=source.s;}
  return Object.assign(clone,base,{poses:clone.poses});
 }
 sample(name,seconds,{loop=false,skipReference=false}={},reuse){const c=this.clips[name];if(!c)throw Error('Missing original clip '+name);if(typeof c.values==='string')c.values=decodedClipValues(c.values);const first=skipReference?1:0,last=c.frameCount-1,span=last-first+1;
  if(!reuse&&this.poseStorage){const storage=this.poseStorage,index=storage.counts.get(name)||0;storage.counts.set(name,index+1);let slots=storage.poses.get(name);if(!slots){slots=[];storage.poses.set(name,slots);}reuse=slots[index]??={};}
  const f=clipFrame(c,seconds,loop,skipReference),a=Math.floor(f),b=a===last&&loop?first:Math.min(a+1,last),alpha=f-a;
  // These are only interpolation scratch; the returned pose owns its vectors.
  const endPosition=this.sampleEndPosition??=vec(),endRotation=this.sampleEndRotation??=quat();
  const poses=reuse?.nodes===c.nodes?reuse.poses:new Array(c.nodes.length);for(let i=0;i<c.nodes.length;i++){const start=(a*c.nodes.length+i)*8,end=(b*c.nodes.length+i)*8,p=poses[i]??={p:vec(),q:quat(),s:1};p.p.fromArray(c.values,start).lerp(endPosition.fromArray(c.values,end),alpha);p.q.fromArray(c.values,start+3).slerp(endRotation.fromArray(c.values,end+3),alpha);p.s=c.values[start+7]*(1-alpha)+c.values[end+7]*alpha;}
  return Object.assign(reuse||{},{name,nodes:c.nodes,poses,frame:f,duration:c.duration});
 }
 mix(a,b,weight){if(weight<=0)return a;const byName=nodeLookup(b.nodes);a.nodes.forEach((n,i)=>{const index=byName.get(n.name),p=index===undefined?null:b.poses[index];if(p){a.poses[i].p.lerp(p.p,weight);a.poses[i].q.slerp(p.q,weight);a.poses[i].s=T.MathUtils.lerp(a.poses[i].s,p.s,weight);}});return a;}
 overlay(base,name,seconds,weight=1,loop=false){const references=this.referencePoses??=new Map();let reference=references.get(name);if(!reference||reference.clip!==this.clips[name]){reference={clip:this.clips[name],pose:this.sample(name,0,{}, {})};references.set(name,reference);}const ref=reference.pose,anim=this.sample(name,seconds,{loop,skipReference:true},reference.animated??={}),lookup=nodeLookup(anim.nodes),translationDelta=vec(),rotationDelta=quat(),weightedRotation=quat();base.nodes.forEach((n,i)=>{const index=lookup.get(n.name);if(index===undefined)return;const r=ref.poses[index],a=anim.poses[index],p=base.poses[i];p.p.addScaledVector(translationDelta.copy(a.p).sub(r.p),weight);const delta=rotationDelta.copy(r.q).invert().multiply(a.q);p.q.multiply(weightedRotation.identity().slerp(delta,weight));p.s*=T.MathUtils.lerp(1,a.s/r.s,weight);});return base;}
 replaceUpperBody(base,name,seconds,weight=1){const anim=this.sample(name,seconds),upper=new Set();for(let i=0;i<base.nodes.length;i++){const n=base.nodes[i];if(/spine|clavicle|upperarm|forearm|hand|finger|thumb|neck|head/.test(n.name)||upper.has(n.parent))upper.add(i);}const masked={nodes:anim.nodes.filter(n=>upper.has(base.nodes.findIndex(b=>b.name===n.name))),poses:anim.poses.filter((_,i)=>upper.has(base.nodes.findIndex(b=>b.name===anim.nodes[i].name)))};return this.mix(base,masked,weight);}
 matrices(pose){if(this.poseStorage){let state=this.poseStorage.matrices.get(pose.nodes);if(!state){const out=pose.nodes.map(()=>new T.Matrix4());state={out,done:new Uint8Array(out.length),map:new Map(pose.nodes.map((n,i)=>[n.name,out[i]])),scale:vec(),local:new T.Matrix4()};this.poseStorage.matrices.set(pose.nodes,state);}state.done.fill(0);const build=i=>{if(state.done[i])return state.out[i];const p=pose.poses[i],parent=pose.nodes[i].parent;if(parent>=0)build(parent);state.local.compose(p.p,p.q,state.scale.setScalar(p.s));if(parent<0)state.out[i].copy(state.local);else state.out[i].copy(state.out[parent]).multiply(state.local);state.done[i]=1;return state.out[i];};for(let i=0;i<pose.nodes.length;i++)build(i);return state.map;}const out=new Array(pose.nodes.length);const build=i=>{if(out[i])return out[i];const p=pose.poses[i],m=new T.Matrix4().compose(p.p,p.q,vec().setScalar(p.s));out[i]=pose.nodes[i].parent<0?m:build(pose.nodes[i].parent).clone().multiply(m);return out[i];};pose.nodes.forEach((_,i)=>build(i));return new Map(pose.nodes.map((n,i)=>[n.name,out[i]]));}
 apply(rigs,pose){const matrices=this.matrices(pose),localMatrix=this.localMatrix??=new T.Matrix4();for(const rig of rigs){for(let i=0;i<rig.bones.length;i++){const b=rig.bones[i],m=matrices.get(b.name);if(!m)throw Error('Animation missing bone '+b.name);const parent=rig.data.bones[i].parent,parentName=parent>=0?rig.data.bones[parent].name:null;const local=parentName?localMatrix.copy(matrices.get(parentName)).invert().multiply(m):m;local.decompose(b.position,b.quaternion,b.scale);}updateModelWorld(rig.root);}return matrices;}
 // Source clips store local bone transforms. When their named parent hierarchy
 // exactly matches a source rig, the global-matrix/inverse/decompose round trip
 // in apply() reconstructs these same locals. Keep apply() for other callers;
 // playback can skip that work without changing the pose or source binding.
 applyDirect(rigs,pose){
  this.directPoseMappings??=new WeakMap();let byRig=this.directPoseMappings.get(pose.nodes);
  if(!byRig){byRig=new WeakMap();this.directPoseMappings.set(pose.nodes,byRig);}
  const plans=rigs.map(rig=>{
   if(byRig.has(rig.data))return byRig.get(rig.data);
   const names=new Map(pose.nodes.map((node,index)=>[node.name,index]));
   const indices=rig.data.bones.map(bone=>names.get(bone.name));
   const compatible=indices.every((index,i)=>{
    if(index===undefined)return false;
    const sourceParent=pose.nodes[index].parent,rigParent=rig.data.bones[i].parent;
    return (sourceParent<0?null:pose.nodes[sourceParent]?.name)===(rigParent<0?null:rig.data.bones[rigParent]?.name);
   });
   const plan=compatible?indices:null;byRig.set(rig.data,plan);return plan;
  });
  if(plans.some(plan=>!plan))return this.apply(rigs,pose);
  for(let r=0;r<rigs.length;r++){
   const rig=rigs[r],indices=plans[r];
   for(let i=0;i<rig.bones.length;i++){const local=pose.poses[indices[i]],bone=rig.bones[i];bone.position.copy(local.p);bone.quaternion.copy(local.q);bone.scale.setScalar(local.s);}
   updateModelWorld(rig.root);
  }
 }
 actionSeconds(action,duration,markers=action.markers){return actionClipSeconds(action,duration,markers);}
 firstPersonActionSeconds(action,duration){
  if(action.continuousFire)return ((action.age%duration)+duration)%duration;
  return this.actionSeconds(action,duration);
 }
 // idleRestart: elapsed counts from the native idle start (data.firstPersonIdleStart), so the idle the action hands back to
 // starts at its frame 0 (halo3.dll 0x1802C2288 sets idle as a new action when one finishes).
 actionPose(action,elapsed,speed=0,idleRestart=false){
  const library=this.libraries?.get(action.profileId)||this,c=library.clips[action.clip];
  let idle=library.sample('first_person idle.JMM',elapsed,{loop:true});
  if(speed>.02)library.overlay(idle,'first_person moving.JMO',elapsed,Math.min(.65,speed/2),true);
  const seconds=library.firstPersonActionSeconds(action,c.duration);
  const target=library.sample(action.clip,seconds,{loop:!!action.continuousFire}),previous=action.blendFrom;
  if(nativeFirstPersonBlends()){
   // Default on; HaloPrototype.firstPersonNativeBlends=false restores the earlier blends.
   const weight=nativeFirstPersonBlendWeight(firstPersonLabel(action.clip),action.age,!!action.engineClock);
   if(weight<1){
    let from;
    if(previous){
     from=library.actionPose(previous,elapsed-action.age,speed);
     if(previous.profileId!==action.profileId){const keep=from.nodes.map((n,i)=>/^(base|[lr]_)/.test(n.name)?i:-1).filter(i=>i>=0);from={nodes:keep.map(i=>from.nodes[i]),poses:keep.map(i=>from.poses[i])};}
    }else{
     from=library.sample('first_person idle.JMM',elapsed-action.age,{loop:true});
     if(speed>.02)library.overlay(from,'first_person moving.JMO',elapsed-action.age,Math.min(.65,speed/2),true);
    }
    library.mix(target,from,1-weight);
   }
   return target;
  }
  if(previous&&action.age<.06){
   // Evaluate the actual outgoing composite at the interruption boundary.
   let from=library.actionPose(previous,elapsed-action.age,speed);
   if(previous.profileId!==action.profileId){const keep=from.nodes.map((n,i)=>/^(base|[lr]_)/.test(n.name)?i:-1).filter(i=>i>=0);from={nodes:keep.map(i=>from.nodes[i]),poses:keep.map(i=>from.poses[i])};}
   library.mix(target,from,1-smooth(action.age/.06));
  }else library.mix(idle,target,['ready','put_away'].includes(action.kind)?1:smooth(action.age/.045));
  let pose=previous&&action.age<.06?target:idle;
  if(!action.chained&&!action.nextId&&!action.cancelledBy&&action.kind!=='put_away'){
   const remaining=(action.end?.[0]-action.start?.[0])/60-action.age;
   if(Number.isFinite(remaining)&&remaining<.08)
    library.mix(pose,library.sample('first_person idle.JMM',idleRestart?0:elapsed,{loop:true}),smooth((.08-remaining)/.08));
  }
  return pose;
 }
 ammunitionPose(pose,loaded){
  if(!this.nativeAmmunition||!Number.isInteger(loaded)||loaded<0)return pose;
  const {evaluator,id,frames}=this.nativeAmmunition,capacity=this.profile?.capacity;
  if(!(capacity>0))return pose;
  // Weapon function 0x361B3F divides loaded rounds by magazine capacity.
  // Parameterized replacement changes only its authored needle components.
  const fraction=Math.min(1,Math.fround(loaded/capacity));
  return evaluator.layer(pose,{id,frame:fraction*(frames-1)});
 }
 // Overlay delta of one native frame (clip frame + 1; frame 0 is the reference) per node.
 overlayFrameDelta(name,frame){
  const c=this.clips[name];if(!c)return null;
  const cache=this.overlayDeltas??=new Map(),key=name+'#'+frame;if(Number.isInteger(frame)&&cache.has(key))return cache.get(key);
  const ref=this.sample(name,0,{},{}),anim=this.sample(name,frame/c.fps,{skipReference:true},{});
  const delta={nodes:anim.nodes,poses:anim.poses.map((a,i)=>{const r=ref.poses[i];return {q:r.q.clone().invert().multiply(a.q),p:a.p.clone().sub(r.p),s:a.s/r.s};})};
  if(Number.isInteger(frame))cache.set(key,delta);return delta;
 }
 // Native overlay application (Installed241E88): the delta is weighted toward identity, then multiplied.
 applyOverlayDelta(base,delta,weight){
  if(!delta||!(weight>0))return base;weight=Math.min(1,weight);
  const lookup=nodeLookup(delta.nodes),q=quat();
  base.nodes.forEach((n,i)=>{const index=lookup.get(n.name);if(index===undefined)return;const d=delta.poses[index],p=base.poses[i];
   nativeOverlayQuaternion(q,p.q,d.q,weight);p.q.copy(q).normalize();p.p.addScaledVector(d.p,weight);p.s*=T.MathUtils.lerp(1,d.s,weight);});
  return base;
 }
 // Blend-screen overlay (model build 0x1409673D0 -> 0x14080D020 -> native screen request): two
 // row samples mixed by the request's second weight, then applied as one overlay.
 screenOverlay(base,name,screen,x,y,weight){
  const c=this.clips[name];if(!c||!screen||!(weight>0))return base;
  const request=nativeDirectionalGridRequest(screen,x,y);
  if(c.frameCount-1!==request.frameCount)throw Error('First-person screen/clip frame layout mismatch: '+name);
  let first=this.overlayFrameDelta(name,request.firstFrame);
  if(request.secondEnabled){const second=this.overlayFrameDelta(name,request.secondFrame);
   // Cached integer-frame deltas are shared; mix into a copy.
   first={nodes:first.nodes,poses:first.poses.map((a,i)=>{const b=second.poses[i];return {q:nativeQuaternionMix(quat(),a.q,b.q,request.secondWeight),p:a.p.clone().lerp(b.p,request.secondWeight),s:T.MathUtils.lerp(a.s,b.s,request.secondWeight)};})};}
  return this.applyOverlayDelta(base,first,weight);
 }
 // Native first-person weapon motion (slice/native-first-person-motion.js), in model-build order:
 // 'moving' (looping), pitch_and_turn screen (turn spring, camera pitch), 'overlays' frames
 // (movement springs; turn/pitch springs only without a screen; kick). Every weight is scaled by
 // the overlay fader. Crossfades of the 'moving' start/stop are applied to the moving term only.
 applyFirstPersonMotion(pose,motion,names=null,snapshot=null){
  const rate=motion.fader,fade=motion.crossfade,progress=fade?Math.min(1,fade.progress):1;
  if(!(rate>1e-4)){if(snapshot&&fade)this.mix(pose,snapshot,1-progress);return pose;}
  const moving=names?.moving??'first_person moving.JMO',screenName=names?.screen??'first_person pitch_and_turn.JMO',framesName=names?.frames??'first_person overlays.JMO';
  if(this.clips[moving]){
   if(motion.movingFrame>=0)this.overlay(pose,moving,motion.movingFrame/this.clips[moving].fps,rate*(!snapshot&&fade?.kind==='moving-start'?progress:1),true);
   else if(!snapshot&&fade?.kind==='moving-stop')this.overlay(pose,moving,fade.frame/this.clips[moving].fps,rate*(1-progress),true);
  }
  const screen=this.profile?.firstPersonMotion?.pitchAndTurnScreen,hasScreen=!!(screen&&this.clips[screenName]);
  if(hasScreen)this.screenOverlay(pose,screenName,screen,motion.turn,motion.pitch,rate);
  const c=this.clips[framesName];
  if(c&&c.frameCount-1>=9){
   const frame=(k,w)=>{if(w>0)this.applyOverlayDelta(pose,this.overlayFrameDelta(framesName,k),rate*w);};
   frame(motion.posX>0?0:1,Math.abs(motion.posX));frame(motion.posY>0?3:2,Math.abs(motion.posY));
   if(!hasScreen){frame(motion.turn>0?4:5,Math.abs(motion.turn));frame(motion.pitchRate>0?7:6,Math.abs(motion.pitchRate));}
   frame(8,motion.kick);
  }
  if(snapshot&&fade)this.mix(pose,snapshot,1-progress);
  return pose;
 }
 firstPerson(track,clock,data,speed,motion=null,endedAction=null,snapshotAt=null){
  const result=this.firstPersonBase(track,clock,data,motion?0:speed,endedAction);
  // The camera turn is the action clip's own camera_control, read before the movement overlay and its crossfade
  // (halo3.dll's camera shows the clip's track unchanged on the ticks the lunge starts moving, bffc84a3 3045-3046).
  {const cc=result.pose?.nodes?.findIndex(n=>n.name==='camera_control')??-1;result.cameraControl=cc>=0&&result.pose.poses[cc]?.q?result.pose.poses[cc].q.clone():null;}
  if(motion){const snapshot=motion.crossfade&&snapshotAt?snapshotAt(motion.crossfade.tick-1):null;result.pose=this.applyFirstPersonMotion(result.pose,motion,null,snapshot);result.motion=motion;result.movingBlend=snapshot?'outgoing-composite-pose':null;}
  if(this.nativeAmmunition){
   const state=data.actorWeapons?.[track.id];
   const loaded=state?(state.id===this.profile?.id?state.loaded:null):data.ammo?sampleAmmo(data.ammo,clock).loaded:null;
   result.pose=this.ammunitionPose(result.pose,loaded);
  }
  return result;
 }
 firstPersonBase(track,clock,data,speed,endedAction=null){
  // Idle phase: native idle is an action of its own, set at frame 0 when the previous first-person action finishes
  // (halo3.dll 0x1802C2288 -> 0x1802C2474, state 0xC) and looped from there; data.firstPersonIdleStart is that tick
  // (FirstPersonPoseEvaluator.idleStart). Without it the idle runs on the film clock.
  const idleStart=Number.isFinite(data.firstPersonIdleStart)?data.firstPersonIdleStart:null;
  const elapsed=(clock-(idleStart??data.start))/60,recordedAction=data.actions?.[track.id];
  if(recordedAction&&this.clips[recordedAction.clip]){
    const pose=this.actionPose(recordedAction,elapsed,speed,idleStart!==null);
    const seconds=this.firstPersonActionSeconds(recordedAction,this.clips[recordedAction.clip].duration);
    return {pose,selected:recordedAction.clip.replace('first_person ','').replace('.JMM',''),frame:clipFrame(this.clips[recordedAction.clip],seconds,!!recordedAction.continuousFire,false),action:recordedAction};
  }
  let pose=this.sample('first_person idle.JMM',elapsed,{loop:true}),selected='idle',frame=pose.frame;
  if(speed>.02)this.overlay(pose,'first_person moving.JMO',elapsed,Math.min(.65,speed/2),true);
  if(data.actions){
   // Back to idle: native crossfade (8/30 s, label idle) from the ended action's last pose.
   if(endedAction&&nativeFirstPersonBlends()&&this.clips[endedAction.clip]&&(this.libraries?.get(endedAction.profileId)||this)===this){
    const since=Math.max(0,(clock-endedAction.end[0])/60),weight=nativeFirstPersonBlendWeight('idle',since);
    if(weight<1){/* The frozen pose is the one shown on the end tick, when the old clip still shows (brute shot fire cut on 7496: camera -0.41 deg = the clip 11 ticks in, not 10). */const last=this.actionPose({...endedAction,age:Math.max(0,(endedAction.end[0]-endedAction.start[0])/60)},elapsed-since,speed);this.mix(pose,last,1-weight);}
   }
   return {pose,selected:'idle',frame:pose.frame,action:null};
  }
  const state=data.actorWeapons?.[track.id],since=state?.since;
  const eligible=e=>(e.clock<clock||e.clock===clock&&(e.order??0)<=(data.order??Infinity))&&(!since||e.clock>since[0]||e.clock===since[0]&&(e.order??0)>=since[1]);
  const events=data.events.filter(e=>e.participants[0]?.datum===track.datum&&eligible(e)&&['weapon_reload','unit_melee_initiate','unit_throw_initiate'].includes(e.name));
  const event=events.at(-1);let action=null;
  if(event){const name=event.name==='weapon_reload'?(event.loadedBefore===0?'first_person reload_empty.JMM':'first_person reload_full.JMM'):event.name==='unit_melee_initiate'?`first_person melee_strike_${1+((event.order??0)%2)}.JMM`:'first_person throw_grenade.JMM',age=(clock-event.clock)/60,c=this.clips[name];if(c&&age<c.duration)action={name,age,weight:Math.min(smooth(age/.06),smooth((c.duration-age)/.1))};}
  const shots=data.shots.filter(s=>s.lifetime===track.lifetime&&eligible(s)),shot=shots.at(-1);
  if(action&&shot&&!shot.inventoryDerived&&event&&(shot.clock>event.clock||shot.clock===event.clock&&(shot.order??0)>(event.order??0)))action=null;
  if(!action&&shot){const age=(clock-shot.clock)/60,name=`first_person fire_1 var${((state?(shot.order??0):shots.length-1)%3)+1}.JMM`,c=this.clips[name];if(c&&age<c.duration)action={name,age,weight:Math.min(smooth(age/.018),smooth((c.duration-age)/.04))};}
  if(!action&&since&&state.equipped){const age=(clock-since[0])/60,name='first_person ready.JMM',c=this.clips[name];if(c&&age>=0&&age<c.duration)action={name,age,weight:Math.min(1,(c.duration-age)/.08)};}
  if(action){const a=this.sample(action.name,action.age);this.mix(pose,a,action.weight);selected=action.name.replace('first_person ','').replace('.JMM','');frame=a.frame;}
  return {pose,selected,frame};
 }
 inspect(name,seconds){
  const c=this.clips[name],age=((seconds%c.duration)+c.duration)%c.duration;
  const base=()=>this.sample('first_person idle.JMM',0);
  const pose=name==='first_person ammunition.JMR'&&this.nativeAmmunition?this.nativeAmmunition.evaluator.layer(base(),{id:this.nativeAmmunition.id,frame:age*c.fps}):name.endsWith('.JMO')?this.overlay(base(),name,age):this.sample(name,age);
  return {pose,selected:name.replace('first_person ','').replace(/\.JM.$/,''),frame:age*c.fps,inspection:true};
 }
 // Evaluate an authored screen slot against a snapshot without changing the
 // presented pose. The film does not identify Halo's active screen coordinates.
 firstPersonScreenCandidate(pose,sourceFrame){
  if(!Number.isInteger(sourceFrame)||sourceFrame<1||sourceFrame>9)throw RangeError('First-person screen source frame must be 1..9');
  const name='first_person pitch_and_turn.JMO',clip=this.clips[name];
  if(!clip)return null;
  if(clip.frameCount!==10||!(clip.fps>0))throw Error('Expected reference plus nine first-person screen frames');
  const candidate={...pose,poses:pose.poses.map(value=>({p:value.p.clone(),q:value.q.clone(),s:value.s}))};
  return this.overlay(candidate,name,(sourceFrame-1)/clip.fps);
 }
 // The action as the unit plays it (unitActionPhase): the action it replaces until it shows, nothing once its unit
 // clip has shown its last frame, and in between the unit clip at half a frame per tick (the first-person time
 // warps, poseDuration and the grenade release remap, do not apply to the unit).
 unitBodyAction(action,rate=60){
  if(!action||!Number.isFinite(action.age)||globalThis.HaloPrototype?.nativeUnitArmTiming===false)return action??null;
  const library=this.libraries?.get(action.profileId)||this,clip=library.clips?.[action.bodyClip||bodyActionLabels(action).map(l=>library.profile?.thirdPersonAnimations?.[l]).find(Boolean)];
  const frames=clip?Math.round(clip.duration*clip.fps):0,{phase,shift}=unitActionPhase(action,rate,frames);
  if(phase<0)return action.blendFrom??null;if(phase>0)return null;
  return frames>1?{...action,age:action.age-shift/rate,duration:(2*(frames-1)+1)/rate,poseDuration:0,releaseAge:0}:shift?{...action,age:action.age-shift/rate}:action;
 }
 bodyActionPose(base,action){
  const library=this.libraries?.get(action?.profileId)||this,mapping=library.profile?.thirdPersonAnimations||{};
  let pose=this.clonePose(base);
  if(library.nativeGripComponents){for(const v of library.nativeGripComponents){const p=pose.poses[v.i];if(v.q)p.q.copy(v.q);if(v.p)p.p.copy(v.p);if(v.s!==null)p.s=v.s;}}
  else if(library.clips[mapping.grip])library.replaceUpperBody(pose,mapping.grip,0);
  if(!action)return pose;
  const labels=bodyActionLabels(action);
  const name=action.bodyClip||labels.map(l=>mapping[l]).find(Boolean),c=library.clips[name];
  const nativeRoute=library.nativeActionClipRoutes?.[name]||labels.map(l=>library.nativeActionRoutes?.[l]).find(Boolean);
  if(!c&&!nativeRoute)return pose;
  // Some installed body actions have a native resource but no exported clip.
  // Their matching first-person clip supplies the playback duration.
  const duration=c?.duration||library.clips[action.clip]?.duration||action.duration;
  const seconds=library.actionSeconds(action,duration,action.bodyMetadata?.markers);
  if(nativeRoute){
   // Resource flags preserve un-authored locomotion components.
   // A plain melee action can be a full-body Base clip: it replaces the whole pose instead of layering.
   if(nativeRoute.animationType==='Base')library.mix(pose,library.nativeActionEvaluator.base(pose,nativeRoute.id,seconds*30),actionLayerWeight(action));
   else pose=library.nativeActionEvaluator.layer(pose,{id:nativeRoute.id,frame:seconds*30,weight:actionLayerWeight(action),objectSpaceParents:true});
   {const blend=action.blendFrom?bodyActionBlendWeight(action):1;if(blend<1)library.mix(pose,library.bodyActionPose(base,action.blendFrom),1-blend);}
   return pose;
  }
  // Native fire overlays already contain the recoil envelope. A generic
  // replacement fade (including the outgoing shot) suppresses short bursts.
  // Add recoil directly over the moving/gripped body without replacing its legs.
  if(action.kind==='fire'&&name.endsWith('.JMO'))return library.overlay(pose,name,seconds,1);
  const weight=action.blendFrom&&bodyActionBlendWeight(action)<1?1:Math.min(smooth(action.age/.06),action.chained||action.nextId||action.cancelledBy?1:smooth((action.duration-action.age)/.08));
  if(name.endsWith('.JMO'))library.overlay(pose,name,seconds,weight);else library.replaceUpperBody(pose,name,seconds,weight);
  {const blend=action.blendFrom?bodyActionBlendWeight(action):1;if(blend<1)library.mix(pose,library.bodyActionPose(base,action.blendFrom),1-blend);}
  return pose;
 }
 setNativeBodyResources(graph,resources){this.nativeBodyEvaluator=new NativeBodyEvaluator(graph,resources);return this;}
 setNativeLocomotionBundle(bundle){
  if(bundle?.schema!=='native-weapon-locomotion/v1')throw Error('Native locomotion bundle required');
  if(this.supplementalLocomotion){const extra=this.supplementalLocomotion;bundle={...bundle,resources:{...bundle.resources,...extra.resources},profiles:[...bundle.profiles.filter(p=>p.id!==extra.profile.id),extra.profile]};}
  let cached=locomotionEvaluators.get(bundle);if(!cached){cached={evaluator:new NativeBodyEvaluator(bundle.graph,bundle.resources),defaults:{nodes:bundle.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex})),poses:bundle.defaults.map(n=>({p:new T.Vector3(n.Translation.X,n.Translation.Y,n.Translation.Z),q:new T.Quaternion(n.Rotation.X,n.Rotation.Y,n.Rotation.Z,n.Rotation.W),s:n.Scale}))}};locomotionEvaluators.set(bundle,cached);}this.nativeBodyEvaluator=cached.evaluator;this.nativeBodyDefaults=cached.defaults;this.nativeGraphSha256=bundle.graphSha256;this.nativeLocomotionProfiles=new Map(bundle.profiles.map(p=>[p.id,p]));return this;
 }
 // Crouch-mode resources (build-crouch-locomotion.cjs) share the locomotion graph's indices.
 setNativeCrouchLocomotion(bundle){
  if(bundle?.schema!=='native-crouch-locomotion/v1')throw Error('Native crouch locomotion bundle required');
  if(!this.nativeBodyEvaluator||bundle.graphSha256!==this.nativeGraphSha256)throw Error('Crouch bundle graph differs from the locomotion graph');
  let cached=locomotionEvaluators.get(bundle);
  if(!cached){cached={evaluator:new NativeBodyEvaluator(this.nativeBodyEvaluator.graph,bundle.resources),profiles:new Map(bundle.profiles.map(p=>[p.id,p]))};locomotionEvaluators.set(bundle,cached);}
  this.nativeCrouch=cached;return this;
 }
 // Dual-class resources (build-dual-locomotion.cjs) share the locomotion graph's indices.
 // Living-hit flinch overlays (native-ping-flinch.js), evaluated against the locomotion graph.
 setNativePingOverlays(bundle){
  if(bundle==null){this.nativePing=null;return this;}
  if(bundle.schema!=='native-ping-overlays/v1')throw Error('Native ping overlay bundle required');
  if(!this.nativeBodyEvaluator||bundle.graphSha256!==this.nativeGraphSha256)throw Error('Ping bundle graph differs from the locomotion graph');
  let cached=locomotionEvaluators.get(bundle);
  if(!cached){cached={bundle,evaluator:new NativeBodyEvaluator(this.nativeBodyEvaluator.graph,bundle.resources)};locomotionEvaluators.set(bundle,cached);}
  this.nativePing=cached;return this;
 }
 // 0x18022FC10 order: the ping is task slot 1 (overlay channel 2), after the action overlays and
 // before the blend screens. Full weight (no channel interpolator).
 nativePingPose(pose,track,clock,data){
  const ping=this.nativePing;if(!ping||globalThis.HaloPrototype?.nativePing===false||!data.events||track.datum==null)return pose;
  const profile=this.nativeLocomotionProfiles?.get(this.profile?.id),set=this.nativeLocomotionClipSet?.();
  if(!profile||!set||!data.nativeLocomotion?.facing)return pose;
  // Body mode at the event tick: the stance in effect then (combat or crouch).
  const stance=data.nativeBodyStance?.[track.id];
  const routeAt=c=>({mode:stance?.fromMode&&Number.isFinite(stance.changeClock)&&c<stance.changeClock?stance.fromMode:(stance?.mode??'combat'),weaponClass:profile.weaponClass,weaponType:profile.weaponType});
  const overlay=nativePingOverlay(ping.bundle,{events:data.events,datum:track.datum,clock,order:data.order??Infinity,rate:data.rate?.value??60,since:track.start,
   routeAt,facingAt:c=>data.nativeLocomotion.facing(track,set,c)?.facing??null});
  if(!overlay)return pose;
  const layered=ping.evaluator.layer(pose,{id:overlay.animationId,frame:overlay.frame,weight:1});
  pose.poses=layered.poses;return pose;
 }
 setNativeDualLocomotion(bundle){
  if(bundle?.schema!=='native-dual-locomotion/v1')throw Error('Native dual locomotion bundle required');
  if(!this.nativeBodyEvaluator||bundle.graphSha256!==this.nativeGraphSha256)throw Error('Dual bundle graph differs from the locomotion graph');
  let cached=locomotionEvaluators.get(bundle);
  if(!cached){cached=new NativeDualBody(bundle,this.nativeBodyEvaluator.graph,this.nativeBodyDefaults);locomotionEvaluators.set(bundle,cached);}
  this.nativeDual=cached;return this;
 }
 // Weapon definition type (+0x3E0) of a profile, as exported with the locomotion profiles.
 nativeWeaponType(profileId){return this.nativeLocomotionProfiles?.get(profileId)?.weaponType??null;}
 // nativeBodyMode lookup: crouch exists for this profile's class when its idle route decoded.
 hasNativeCrouch(profileId){return !!this.nativeCrouch?.profiles.get(profileId)?.routes.idle?.available;}
 crouchRoute(label){const r=this.nativeCrouch?.profiles.get(this.profile?.id)?.routes[label];if(!r?.available)throw Error('Unresolved native crouch route '+this.profile?.id+':'+label);return r.index;}
 // Crouch-mode base locomotion. Clip phase and the velocity blend use the same playback
 // reconstruction as the combat path below (not native channel state).
 crouchBasePose(elapsed,localVelocity,airborne){
  const e=this.nativeCrouch.evaluator,defaults=this.nativeBodyDefaults;
  if(airborne)return e.airborneArc(defaults,this.crouchRoute('airborne_arc'),airborne.phase);
  const frameAt=(id,seconds)=>{const n=e.resources.get(id).frames;return ((seconds*30)%n+n)%n;};
  const idleId=this.crouchRoute('idle');let pose=e.base(defaults,idleId,frameAt(idleId,elapsed));
  const speed=localVelocity.length(),movement=Math.min(1,speed/.9);
  if(movement>.001){
   const forward=localVelocity.x>=0?'front':'back',side=localVelocity.y>=0?'left':'right',sum=Math.abs(localVelocity.x)+Math.abs(localVelocity.y),sideWeight=sum?Math.abs(localVelocity.y)/sum:0;
   const fa=this.crouchRoute('move_'+forward),sa=this.crouchRoute('move_'+side);
   const a=e.base(defaults,fa,frameAt(fa,elapsed)),b=e.base(defaults,sa,frameAt(sa,elapsed));this.mix(a,b,sideWeight);
   for(let i=0;i<a.nodes.length;i++)if(a.nodes[i].parent<0){a.poses[i].p.x=pose.poses[i].p.x;a.poses[i].p.y=pose.poses[i].p.y;}
   this.mix(pose,a,movement);
  }
  return pose;
 }
 setNativeRouteAvailability(routes){
  if(routes!==null&&(!routes||typeof routes!=='object'||Array.isArray(routes)))throw Error('Map-native animation routes required');
  this.mapNativeRoutes=routes;return this;
 }
 nativeLocomotionRoute(profileId,label){
  const route=this.nativeLocomotionProfiles?.get(profileId)?.routes[label];
  if(!route||route.graphIndex!==-1||!route.available)throw Error('Unresolved native locomotion route '+profileId+':'+label);
  return availableNativeRoute(this.mapNativeRoutes,route);
 }
 nativeGroundedMotionRoute(profileId,goal){
  if(!Number.isInteger(goal))throw Error('Native action goal required');
  const label=groundedMotionLabels[goal];if(!label)return null;
  const index=this.nativeLocomotionRoute(profileId,label),route=this.nativeLocomotionProfiles.get(profileId).routes[label];
  if(index===null)return null;
  if(this.nativeBodyEvaluator.graph.Animations[index]?.Name!==route.name||this.nativeBodyEvaluator.resources.get(index)?.name!==route.name)throw Error('Native graph/resource route mismatch '+profileId+':'+label);
  return {goal,label,index,name:route.name};
 }
 nativeBasePose(defaults,id,frame){if(!this.nativeBodyEvaluator)throw Error('Native body resources not configured');return this.nativeBodyEvaluator.base(defaults,id,frame);}
 // Move/walk routes of this profile for native-locomotion.js. Crouch resources share the
 // locomotion graph's indices, so one evaluator's graph gives both modes' average translations.
 nativeLocomotionClipSet(){
  const profile=this.profile?.id;if(!profile||!this.nativeLocomotionProfiles?.has(profile)||!this.nativeBodyEvaluator)return null;
  const sets=this.nativeLocomotionClipSets??=new Map();let set=sets.get(profile);if(set)return set;
  const route=(mode,label)=>{
   if(mode==='crouch'){const r=this.nativeCrouch?.profiles.get(profile)?.routes[label];return r?.available&&this.nativeCrouch.evaluator.resources.has(r.index)?r.index:null;}
   try{return this.nativeLocomotionRoute(profile,label);}catch{return null;}
  };
  set=nativeLocomotionClipSet('spartan:'+profile+':'+this.nativeGraphSha256,mode=>mode==='crouch'?this.nativeCrouch?.evaluator:this.nativeBodyEvaluator,route,{hasCrouch:this.hasNativeCrouch(profile)});
  const entry=this.nativeLocomotionProfiles.get(profile);
  set.family='spartan:'+this.nativeGraphSha256;set.stateKey=entry.weaponClass+':'+entry.weaponType;
  set.base=(mode,id,frame)=>(mode==='crouch'?this.nativeCrouch.evaluator:this.nativeBodyEvaluator).base(this.nativeBodyDefaults,id,frame);
  set.idle=(mode,seconds)=>{if(mode!=='crouch')return this.sample(this.profile?.thirdPersonAnimations?.idle||'combat rifle idle.JMM',seconds,{loop:true});const id=route(mode,'idle'),n=this.nativeCrouch.evaluator.resources.get(id).frames;return set.base(mode,id,((seconds*30)%n+n)%n);};
  sets.set(profile,set);return set;
 }
 // Native base locomotion (native-locomotion.js) for the combat and crouch stances; the crouch idle
 // is the crouch graph's, the combat idle the profile clip (thirdPersonPose).
 nativeLocomotionBase(timeline,state,clock,{idle,ground}){
  const defaults=this.nativeBodyDefaults,base=(mode,id,frame)=>(mode==='crouch'?this.nativeCrouch.evaluator:this.nativeBodyEvaluator).base(defaults,id,frame);
  const pose=nativeLocomotionPose(timeline,state,clock,{base,idle,ground,mix:(a,b,w)=>this.mix(a,b,w),clone:p=>this.clonePose(p),blend:blendCapturedPose,seconds:NATIVE_STATE_CHANGE_SECONDS,cacheOwner:this});
  return {pose,source:'native-locomotion',direction:state.direction,frame:state.frame,weight:state.weight,since:state.since};
 }
 // The combat or crouch locomotion pose of a past tick (the takeoff blend's held pose), or null without a leg state then.
 groundPoseAt(track,clock,data){
  const locomotion=this.nativeLocomotionState(track,clock,data,data.nativeBodyStance?.[track.id]?.mode==='crouch'?'crouch':'combat');if(!locomotion)return null;
  const idle=s=>this.clonePose(s.clipSet?.idle?s.clipSet.idle(s.mode,recordedLifeAnimationSeconds(track,s.clock,data.start)):this.sample(this.profile?.thirdPersonAnimations?.idle||'combat rifle idle.JMM',recordedLifeAnimationSeconds(track,s.clock,data.start),{loop:true}));
  return this.clonePose(this.nativeLocomotionBase(locomotion.timeline,locomotion.state,clock,{idle,ground:idle}).pose);
 }
 nativeLocomotionState(track,clock,data,mode){return nativeLocomotionAt(data.nativeLocomotion,track,this.nativeLocomotionClipSet(),clock,mode);}
 groundedLocomotionPose(elapsed,velocity){
  const speed=Math.hypot(velocity.x,velocity.y),profile=this.nativeLocomotionProfiles?.get(this.profile?.id);
  if(!profile||speed<=.001)return null;
  const gait=groundedGait([velocity.x,velocity.y],label=>{const id=this.nativeLocomotionRoute(this.profile.id,label);return id===null?null:{speed:this.nativeBodyEvaluator.graph.Animations[id].AnimationData.AverageTranslationMagnitude*30};});if(!gait)return null;
  const directional=direction=>{
   const walk=this.nativeLocomotionRoute(this.profile.id,'walk_'+direction.name),run=this.nativeLocomotionRoute(this.profile.id,'move_'+direction.name);
   if(walk===null||run===null)return null;
   const e=this.nativeBodyEvaluator;
   const sample=id=>{const frames=e.resources.get(id).frames;return e.base(this.nativeBodyDefaults,id,((elapsed*30)%frames+frames)%frames);};
   const pose=sample(walk);this.mix(pose,sample(run),direction.runWeight);
   return pose;
  };
  const a=directional(gait.a),b=directional(gait.b);if(!a||!b)return null;
  this.mix(a,b,gait.sideWeight);return {pose:a,weight:gait.weight};
 }
 setNativeRootMotionResolver(resolve){if(typeof resolve!=='function')throw Error('Native root-motion resolver required');this.nativeRootMotionResolver=resolve;return this;}
 nativeRootMotion(manager){return nativeManagerRootMotion(manager,this.nativeRootMotionResolver);}
 nativeBodyLayers(base,layers){
  if(!this.nativeBodyEvaluator)throw Error('Native body resources not configured');
  return this.nativeBodyEvaluator.compose(base,layers);
 }
 thirdPerson(track,clock,data,localVelocity,pitch,airborne=null){
  if(data.nativeBodyHistory&&!data.nativeCharacterChannels?.[track.id])return data.nativeBodyHistory.pose(track,clock,this);
  const pose=this.thirdPersonPose(track,clock,data,localVelocity,pitch,airborne),stance=data.nativeBodyStance?.[track.id];
  if(!stance||stance.fromMode==null||stance.fromMode===stance.mode||!Number.isFinite(stance.changeClock)||data.nativeCharacterChannels?.[track.id])return pose;
  // Linear from the captured pose, one tick in: weight = (age + 1 tick) / (8/30 s).
  const weight=Math.min(1,Math.max(0,Math.fround((clock-stance.changeClock+1)/stance.rate)/NATIVE_STATE_CHANGE_SECONDS));
  if(weight>=1)return pose;
  // A diagnostic/non-replay caller without historical inputs cannot reconstruct
  // the outgoing pose. Never fabricate a snapshot from current velocity/aim.
  return pose;
 }
 thirdPersonPose(track,clock,data,localVelocity,pitch,airborne=null){const elapsed=recordedLifeAnimationSeconds(track,clock,data.start),speed=localVelocity.length(),movement=Math.min(1,speed/.9);let pose=this.sample(this.profile?.thirdPersonAnimations?.idle||'combat rifle idle.JMM',elapsed,{loop:true});
  const native=data.nativeCharacterChannels?.[track.id];
  if(native){
   if(native.provenance!=='accepted-native-channel'||native.lifetime!==track.lifetime||native.clock!==clock||!Number.isInteger(native.animationId)||!Number.isFinite(native.phase))throw Error('Matching accepted native character channel required');
   if(!this.nativeBodyEvaluator||!this.nativeGraphSha256||native.graphSha256!==this.nativeGraphSha256||this.nativeBodyEvaluator.resources.get(native.animationId)?.name!==native.animationName)throw Error('Matching native airborne graph/resources unavailable');
   pose=this.nativeBodyEvaluator.airborneArc(this.nativeBodyDefaults,native.animationId,native.phase);
  }else if(airborne){
   if(airborne.provenance!=='playback-derived-airborne'||!Number.isFinite(airborne.phase))throw Error('Playback airborne state required');
   const id=this.nativeLocomotionRoute(this.profile.id,'airborne_arc');
   if(id!==null)pose=this.nativeBodyEvaluator.airborneArc(this.nativeBodyDefaults,id,airborne.phase);
   // Takeoff (actor-pose.js withTakeoff): blend in from the ground pose held at the last grounded tick.
   const from=id!==null&&airborne.takeoff&&airborne.takeoff.weight<1?this.groundPoseAt(track,airborne.takeoff.from,data):null;
   if(from){for(let i=0;i<pose.nodes.length;i++)if(pose.nodes[i].parent<0){from.poses[i].p.x=pose.poses[i].p.x;from.poses[i].p.y=pose.poses[i].p.y;}pose=blendCapturedPose(from,pose,airborne.takeoff.weight);}
  }
  // Body stance (native-body-mode.js, 1803D02B0): playback supplies the mode chosen from the
  // accepted crouch flag; unit+0x190 is unresolved (stance.unitModeSource). The crouch base
  // replaces the combat base; an edge blends from the pose captured at the edge tick.
  const stance=data.nativeBodyStance?.[track.id];
  if(stance){
   if(stance.lifetime!==track.lifetime||!['combat','crouch'].includes(stance.mode)||!Number.isFinite(stance.rate))throw Error('Matching native body stance required');
   if(!native&&(stance.mode==='crouch'||stance.fromMode==='crouch')&&!this.nativeCrouch)throw Error('Native crouch locomotion not configured');
  }
  // Both hands hold a weapon (native-dual-wield.js): the "dual" class replaces the weapon
  // class for the base and the per-hand arm_offsets/grip channels. Actions are not composed.
  const hands=!native&&this.nativeDual?dualHands(data.actorWeapons?.[track.id]):null;
  if(hands){
   const primaryType=this.nativeWeaponType(hands.primaryId),secondaryType=this.nativeWeaponType(hands.secondaryId);
   if(primaryType&&secondaryType){
    const mode=stance?.mode==='crouch'?'crouch':'combat';
    const locomotion=!airborne?nativeLocomotionAt(data.nativeLocomotion,track,this.nativeDual.clipSet(),clock,mode):null;
    const base=locomotion?this.nativeDual.locomotionBase(locomotion.timeline,locomotion.state,clock,elapsed,{mix:(a,b,w)=>this.mix(a,b,w),clone:p=>this.clonePose(p),blend:blendCapturedPose,seconds:NATIVE_STATE_CHANGE_SECONDS}):this.nativeDual.base(mode,elapsed,localVelocity,airborne);
    const result=this.nativeDual.compose(base,{mode,primaryType,secondaryType,pitch,movement:airborne?0:movement});
    (this.dualPoses??=new Map()).set(track.id,{clock,mode,primaryType,secondaryType,channels:result.channels,source:hands.source,locomotion:locomotion?{direction:locomotion.state.direction,frame:locomotion.state.frame,weight:locomotion.state.weight,since:locomotion.state.since}:null});
    return result.pose;
   }
  }
  const stanceBase=(mode,seconds)=>mode==='crouch'?this.crouchBasePose(seconds,localVelocity,airborne):null;
  const locomotion=!native&&!airborne?this.nativeLocomotionState(track,clock,data,stance?.mode==='crouch'?'crouch':'combat'):null;
  if(locomotion){
   const idles=new Map(),idleAt=s=>{
    if(s.clipSet?.idle)return s.clipSet.idle(s.mode,recordedLifeAnimationSeconds(track,s.clock,data.start));
    if(s.mode!=='crouch'&&s.clock===clock)return pose;
    const key=s.mode+':'+s.clock;let value=idles.get(key);if(value)return value;
    const seconds=recordedLifeAnimationSeconds(track,s.clock,data.start);
    if(s.mode==='crouch'){const e=this.nativeCrouch.evaluator,id=this.crouchRoute('idle'),n=e.resources.get(id).frames;value=e.base(this.nativeBodyDefaults,id,((seconds*30)%n+n)%n);}
    else value=this.sample(this.profile?.thirdPersonAnimations?.idle||'combat rifle idle.JMM',seconds,{loop:true});
    idles.set(key,value);return value;
   };
   const idle=s=>this.clonePose(idleAt(s)),ground=idleAt;
   const result=this.nativeLocomotionBase(locomotion.timeline,locomotion.state,clock,{idle,ground});
   pose=result.pose;
   // Landing: the first leg action after the airborne arc blends linearly from the arc pose of
   // the tick before (preview.js bodyLandingBlend); the film keeps root translation.
   const landing=data.nativeLanding?.[track.id],arcId=landing?this.nativeLocomotionRoute(this.profile.id,'airborne_arc'):null;
   if(landing&&arcId!==null&&Number.isFinite(landing.from?.phase)&&landing.weight<1){
    const arc=this.nativeBodyEvaluator.airborneArc(this.nativeBodyDefaults,arcId,landing.from.phase);
    for(let i=0;i<arc.nodes.length;i++)if(arc.nodes[i].parent<0){arc.poses[i].p.x=pose.poses[i].p.x;arc.poses[i].p.y=pose.poses[i].p.y;}
    pose=blendCapturedPose(arc,pose,landing.weight);
   }(this.locomotionPoses??=new Map()).set(track.id,{clock,source:result.source,direction:result.direction,frame:result.frame,weight:result.weight,since:result.since});
  }
  else if(!native&&stance?.mode==='crouch'){pose=stanceBase('crouch',elapsed);}
  else if(!native&&!airborne&&movement>.001){const forward=localVelocity.x>=0?'front':'back',side=localVelocity.y>=0?'left':'right',sum=Math.abs(localVelocity.x)+Math.abs(localVelocity.y),sideWeight=sum?Math.abs(localVelocity.y)/sum:0;
   const grounded=this.groundedLocomotionPose(elapsed,localVelocity);
   const a=grounded?.pose??this.sample(this.profile?.thirdPersonAnimations?.[`move_${forward}`]||`combat rifle move_${forward}.JMA`,elapsed,{loop:true});
   if(!grounded){const b=this.sample(this.profile?.thirdPersonAnimations?.[`move_${side}`]||`combat rifle move_${side}.JMA`,elapsed,{loop:true});this.mix(a,b,sideWeight);}
   // Film supplies translation: do not add the locomotion clip's root path again.
   for(let i=0;i<a.nodes.length;i++)if(a.nodes[i].parent<0){a.poses[i].p.x=pose.poses[i].p.x;a.poses[i].p.y=pose.poses[i].p.y;}
   this.mix(pose,a,grounded?.weight??movement);
  }
  // These are aim-screen grids, not a time sequence: reference, then
  // down/level/up rows with left/center/right columns. The body faces its native
  // facing (native-facing.js), so the screen's yaw is aim - facing (0 where the
  // body follows the aim).
  const applyAim=()=>{this.nativePingPose(pose,track,clock,data);return this.bodyAimPose(pose,pitch,native||airborne?0:movement,data.nativeAimYaw?.[track.id]??0);};
  const mapping=this.profile?.thirdPersonAnimations;
  if(mapping&&data.actions){
   pose=this.bodyActionPose(pose,this.unitBodyAction(data.actions[track.id],data.rate?.value??60));
   applyAim();return pose;
  }
  const since=data.actorWeapons?.[track.id]?.since||track.start,eligible=e=>(e.clock<clock||e.clock===clock&&(e.order??0)<=(data.order??Infinity))&&(!since||e.clock>since[0]||e.clock===since[0]&&(e.order??0)>=since[1]);
  const reload=data.events.filter(e=>e.name==='weapon_reload'&&e.participants[0]?.datum===track.datum&&eligible(e)).at(-1),shot=data.shots.filter(s=>s.lifetime===track.lifetime&&eligible(s)).at(-1);
  if(this.profile?.thirdPersonWeaponOverlays!==false){
   if(reload&&(clock-reload.clock)/60<this.clips['combat rifle br reload_1.JMR'].duration){const age=(clock-reload.clock)/60,d=this.clips['combat rifle br reload_1.JMR'].duration;this.overlay(pose,'combat rifle br reload_1.JMR',age,Math.min(smooth(age/.06),smooth((d-age)/.1)));}
   else if(shot&&(clock-shot.clock)/60<.2)this.overlay(pose,'combat rifle br fire_1.JMO',(clock-shot.clock)/60);
  }
  applyAim();return pose;
 }
 bodyAimPose(pose,pitch,movement=0,yaw=0){
  // Standard weapon bundles already carry the native aim routes/resources.
  // Only support-weapon profiles declare nativeAim explicitly; requiring that
  // override sent rifles/pistols through the pitch-only legacy fallback and
  // discarded aim - body facing. Use each authored screen's yaw/pitch spacing.
  // "up"/"down" are raised/lowered weapon channels, not the sign of aim.
  // Each screen already contains both DownPitch and UpPitch rows. Switching
  // channels at pitch zero snaps the arms into a different holding pose.
  const routes=this.nativeActionRoutes;
  const stillRoute=routes?.aim_still_up,movingRoute=routes?.aim_move_up;
  const aim=this.profile?.nativeAim??(stillRoute&&movingRoute?{still:stillRoute.id,moving:movingRoute.id}:null);
  if(aim&&this.nativeActionEvaluator){
   const mix=T.MathUtils.clamp(movement,0,1);
   const still=this.nativeActionEvaluator.gridLayer(pose,{id:aim.still,x:yaw,y:pitch});
   if(mix>0)this.mix(still,this.nativeActionEvaluator.gridLayer(pose,{id:aim.moving,x:yaw,y:pitch}),mix);
   pose.poses=still.poses;return pose;
  }
  // Native up/down and moving/still screens are distinct graph entries.
  // Their center column is frame 2 (down), 5 (level), 8 (up), after
  // the exported reference frame. Yaw remains supplied by actor orientation.
  const mapping=this.profile?.thirdPersonAnimations||{};
  const still=mapping.aim_still_up||'combat rifle aim_still_up.JMO';
  const moving=mapping.aim_move_up,frame=pitch>=0?8:2;
  const weight=Math.min(1,Math.abs(pitch)/(Math.PI/2)),mix=T.MathUtils.clamp(movement,0,1);
  if(!weight||!this.clips[still])return pose;
  if(!moving||!this.clips[moving]||!mix)return this.overlay(pose,still,(frame-1)/this.clips[still].fps,weight);
  if(mix===1)return this.overlay(pose,moving,(frame-1)/this.clips[moving].fps,weight);
  const active=this.clonePose(pose);
  this.overlay(active,moving,(frame-1)/this.clips[moving].fps,weight);
  this.overlay(pose,still,(frame-1)/this.clips[still].fps,weight);
  return this.mix(pose,active,mix);
 }
}





