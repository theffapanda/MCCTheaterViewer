import * as T from './three.module.js';
import {NativeBodyEvaluator} from './native-body-evaluator.js';
import {updateModelWorld} from './model-world-matrices.js';
import {nativeLocomotionAt,nativeLocomotionClipSet,nativeLocomotionPose} from './native-locomotion.js';
import {blendDeathEntry as blendCapturedPose} from './corpse-ragdoll-gate.js';
import {NATIVE_STATE_CHANGE_SECONDS} from './animations.js';

// Source clips and sparse channels are native. Carried-turret movement uses the native base
// locomotion (native-locomotion.js); seat/idle film-clock phase and variant choice remain
// reconstruction, independent of strict playback.
export class SupportAnimations {
 constructor(data){
  if(data.schema!=='halo3-support-animations/v1')throw Error('Invalid support animation source');
  this.mapHash=data.sourceMapHash;this.bodies=new Map();
  for(const [species,source]of Object.entries(data.bodies)){
   const defaults={nodes:source.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex})),poses:source.defaults.map(n=>({p:new T.Vector3(n.Translation.X,n.Translation.Y,n.Translation.Z),q:new T.Quaternion(n.Rotation.X,n.Rotation.Y,n.Rotation.Z,n.Rotation.W),s:n.Scale}))};
   this.bodies.set(species,{source,defaults,evaluator:new NativeBodyEvaluator(source.graph,source.resources)});
  }
 }
 body(actor){
  const b=this.bodies.get(actor.rigVariant==='elite'?'elite':'spartan'),nodes=actor.rig?.data?.bones;
  return b&&nodes?.length===b.defaults.nodes.length&&nodes.every((n,i)=>n.name===b.defaults.nodes[i].name&&n.parent===b.defaults.nodes[i].parent)?b:null;
 }
 select(body,mode,type,label){
  const resources=[...body.evaluator.resources.values()];
  for(const prefix of [...new Set([type?mode+':'+type:null,mode+':any',mode].filter(Boolean))]){
   const name=prefix+':'+label,exact=resources.find(r=>r.name===name);if(exact)return exact;
   const variants=resources.filter(r=>r.name.startsWith(name+':var')).sort((a,b)=>a.name.localeCompare(b.name));if(variants.length)return variants[0];
  }
  return null;
 }
 seatClip(body,type,label){
  // Seat weapon type follows the vehicle's DetachedWeapon reference.
  return this.select(body,'turret_g:any',type,label)??this.select(body,'turret_g',type,label);
 }
 supportStatus(actor,sample){
  if(sample?.vehicleSeat?.label!=='turret_g')return null;
  const b=this.body(actor),idle=b&&this.seatClip(b,sample.vehicleSeat.weaponType,'idle');
  return {supported:!!idle,reason:idle?null:'map-support-seat-skeleton-or-resource-unavailable'};
 }
 write(actor,pose){
  for(let i=0;i<pose.poses.length;i++){const p=pose.poses[i],bone=actor.rig.bones[i];bone.position.copy(p.p);bone.quaternion.copy(p.q);bone.scale.setScalar(p.s);}
 }
 blend(a,b,weight){
  for(let i=0;i<a.poses.length;i++){a.poses[i].p.lerp(b.poses[i].p,weight);a.poses[i].q.slerp(b.poses[i].q,weight);a.poses[i].s=T.MathUtils.lerp(a.poses[i].s,b.poses[i].s,weight);}return a;
 }
 aim(body,pose,clip,pitch){
  if(!clip||!Number.isFinite(pitch))return pose;
  const screen=body.source.graph.BlendScreens?.[body.source.graph.Animations[clip.index]?.AnimationData.BlendScreen];
  return screen?body.evaluator.gridLayer(pose,{id:clip.index,x:0,y:pitch}):pose;
 }
 applySeat(actor,sample,clock,{shots=[],order=Infinity}={}){
  if(!this.supportStatus(actor,sample)?.supported)return false;
  const seat=sample.vehicleSeat,b=this.body(actor),e=b.evaluator,type=seat.weaponType;
  let clip=this.seatClip(b,type,'idle'),label='idle',frame=((clock-(seat.runKey??seat.key)[0])*.5)%clip.frames;
  const detach=seat.exitKind==='detach'&&seat.detachKey&&this.seatClip(b,type,'exit_and_detach');
  const exitKey=seat.exitKey??(detach?[Math.max((seat.runKey??seat.key)[0],seat.detachKey[0]-detach.frames*2),0]:null);
  if(exitKey&&(clock>exitKey[0]||clock===exitKey[0]&&order>=exitKey[1])){
   const requested=seat.exitKind==='detach'?'exit_and_detach':'exit',exit=this.seatClip(b,type,requested);
   if(exit){clip=exit;label=requested;frame=Math.min((clock-exitKey[0])*.5,clip.frames-1);}
  }else if(seat.entryKey){
   const enter=this.seatClip(b,type,'enter'),age=(clock-seat.entryKey[0])*.5;
   if(enter&&age>=0&&age<enter.frames){clip=enter;label='enter';frame=age;}
  }
  let pose=e.base(b.defaults,clip.index,frame);
  if(label==='idle'){
   pose=this.aim(b,pose,this.seatClip(b,type,'aim_still_up'),seat.turretPitch);
   const shot=shots.filter(s=>s.lifetime===actor.track.lifetime&&(s.clock<clock||s.clock===clock&&(s.order??0)<=order)&&s.clock>=(seat.runKey??seat.key)[0]&&(!seat.integratedTags?.length||seat.integratedTags.includes(s.weaponTagIndex))).at(-1);
   const fire=this.seatClip(b,type,'fire_1'),age=shot?(clock-shot.clock)*.5:Infinity;
   if(fire&&age>=0&&age<fire.frames)pose=e.layer(pose,{id:fire.index,frame:age,objectSpaceParents:true});
  }
  this.write(actor,pose);
  const basis=seat.transform.orientation;actor.rig.root.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3(...basis.forward),new T.Vector3(...basis.left),new T.Vector3(...basis.up)));actor.rig.root.scale.setScalar(seat.transform.scale);updateModelWorld(actor.rig.root);
  actor.nativePoseStatus='authored-support-seat-'+label;
  actor.seatAnimation={species:actor.rigVariant,label:seat.label,index:clip.index,name:clip.name,selection:label,frame,phaseSource:label==='exit_and_detach'?(seat.exitKey?'recorded-exit-request/confirmed-detached-weapon-transfer':'confirmed-detached-weapon-transfer/back-timed-authored-duration'):'recorded-seat-state/film-clock-30fps',nativeVerified:false};
  return true;
 }
 // Carried-turret move/walk routes for native-locomotion.js (combat mode, turret class).
 carryClipSet(b,species,type,pick){
  const sets=this.carrySets??=new Map(),key=species+':'+type;let set=sets.get(key);
  if(!set){set=nativeLocomotionClipSet('carry:'+this.mapHash+':'+key,b.evaluator,(mode,label)=>mode==='combat'?pick(label)?.index??null:null);sets.set(key,set);}
  return set;
 }
 applyCarry(actor,profile,{clock,order=Infinity,velocity,pitch,airborne,action,since,shots=[],locomotion=null}){
  if(profile?.presentation!=='carried-turret')return null;
  const b=this.body(actor);if(!b)return null;
  const type=profile.weaponType??profile.source?.weaponName??'mp',pick=label=>this.select(b,'combat:turret',type,label),idle=pick('idle');if(!idle)return null;
  const e=b.evaluator,elapsed=(clock-actor.track.start[0])*.5,phase=c=>((elapsed%c.frames)+c.frames)%c.frames;
  let pose=e.base(b.defaults,idle.index,phase(idle)),clip=idle,frame=phase(idle),phaseSource='recorded-inventory/actions/film-clock-30fps';
  const flight=airborne&&pick('airborne_arc');
  const native=!flight&&locomotion?nativeLocomotionAt(locomotion,actor.track,this.carryClipSet(b,actor.rigVariant==='elite'?'elite':'spartan',type,pick),clock,'combat'):null;
  if(flight){pose=e.airborneArc(b.defaults,flight.index,airborne.phase);clip=flight;frame=airborne.phase*(flight.frames-1);}
  else if(native){
   const ground=pose,clone=p=>({...p,poses:p.poses.map(x=>({p:x.p.clone(),q:x.q.clone(),s:x.s}))});
   pose=nativeLocomotionPose(native.timeline,native.state,clock,{base:(mode,id,f)=>e.base(b.defaults,id,f),idle:()=>clone(ground),ground:()=>ground,mix:(x,y,w)=>this.blend(x,y,w),clone,blend:blendCapturedPose,seconds:NATIVE_STATE_CHANGE_SECONDS});
   const s=native.state;if(s.direction&&s.clips){clip=b.evaluator.resources.get(s.clips.run);frame=s.frame;}
   phaseSource='native-locomotion-channel';
  }
  else if(velocity&&Math.hypot(velocity.x,velocity.y)>.001){
   const x=pick('move_'+(velocity.x>=0?'front':'back')),y=pick('move_'+(velocity.y>=0?'left':'right'));
   if(x&&y){const total=Math.abs(velocity.x)+Math.abs(velocity.y),moving=this.blend(e.base(b.defaults,x.index,phase(x)),e.base(b.defaults,y.index,phase(y)),Math.abs(velocity.y)/total);
    for(let i=0;i<moving.nodes.length;i++)if(moving.nodes[i].parent<0){moving.poses[i].p.x=pose.poses[i].p.x;moving.poses[i].p.y=pose.poses[i].p.y;}
    this.blend(pose,moving,Math.min(1,Math.hypot(velocity.x,velocity.y)/.9));clip=Math.abs(velocity.x)>Math.abs(velocity.y)?x:y;frame=phase(clip);
   }
  }
  const grip=pick('grip');if(grip)pose=e.layer(pose,{id:grip.index,frame:0,mask:b.source.graph.RightArmNodes.map((n,i)=>n|b.source.graph.LeftArmNodes[i])});
  let selected=action&&['fire','ready'].includes(action.kind)?pick(action.kind==='fire'?'fire_1':'ready'):null,age=action?.age;
  if(!selected){const shot=shots.filter(s=>s.lifetime===actor.track.lifetime&&(s.clock<clock||s.clock===clock&&(s.order??0)<=order)&&(!since||s.clock>=since[0])).at(-1),fire=pick('fire_1');
   if(fire&&shot&&(clock-shot.clock)*.5<fire.frames){selected=fire;age=(clock-shot.clock)/60;}
   else if(since&&since[0]>actor.track.start[0]){const ready=pick('ready');if(ready&&(clock-since[0])*.5<ready.frames){selected=ready;age=(clock-since[0])/60;}}
  }
  if(selected&&Number.isFinite(age)&&age>=0&&age*30<selected.frames){pose=e.layer(pose,{id:selected.index,frame:age*30,objectSpaceParents:true});clip=selected;frame=age*30;}
  pose=this.aim(b,pose,pick(!airborne&&velocity?.length()>.1?'aim_move_up':'aim_still_up'),pitch);this.write(actor,pose);
  return {status:'authored-support-carry-reconstructed-phase',clip:clip.name,frame,weaponType:type,phaseSource,nativeVerified:false};
 }
 static async load(mapHash){
  const read=async name=>{const r=await fetch(new URL('assets/'+name,import.meta.url));if(!r.ok)throw Error('Support animation asset missing: '+name);return r.json();};
  const index=await read('support-animations-index.json'),entry=index.maps[mapHash];if(!entry)return null;
  const data=await read(entry.file);if(data.sourceMapHash!==mapHash)throw Error('Support animation map mismatch');return new SupportAnimations(data);
 }
}
