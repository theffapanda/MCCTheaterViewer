import * as T from './three.module.js';
import {NativeBodyEvaluator} from './native-body-evaluator.js';
import {bodyActionLabel,bodyActionLabels,bodyActionBlendWeight,actionClipSeconds,actionLayerWeight} from './animations.js';

// Elite third-person actions (throw, melee, reload, fire, ready, put away) on the installed multiplayer
// Elite graph (desktop/tools/build-elite-body-actions.cjs). Routes come from the dervish mode tree; clip
// time, weights and the outgoing blend reuse the Spartan native-route reconstruction (animations.js
// bodyActionPose). The film carries no Elite graph channel.
const smooth=x=>{x=T.MathUtils.clamp(x,0,1);return x*x*(3-2*x);};
function mix(a,b,weight){
 for(let i=0;i<a.poses.length;i++){a.poses[i].p.lerp(b.poses[i].p,weight);a.poses[i].q.slerp(b.poses[i].q,weight);a.poses[i].s=T.MathUtils.lerp(a.poses[i].s,b.poses[i].s,weight);}
 return a;
}
export class EliteBodyActions {
 constructor(bundle){
  if(bundle?.schema!=='native-elite-body-actions/v1'||bundle.species!=='elite')throw Error('Elite body actions bundle required');
  this.bundle=bundle;this.evaluator=new NativeBodyEvaluator(bundle.graph,bundle.resources);
  this.nodes=bundle.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex}));
 }
 matches(rig){const bones=rig?.data?.bones;return bones?.length===this.nodes.length&&bones.every((b,i)=>b.name===this.nodes[i].name&&b.parent===this.nodes[i].parent);}
 // The stance's routes, then combat's (reconstruction: the native lookup stays inside the mode).
 // A melee strike without its own clip follows the engine's retry order (animations.js bodyActionLabels):
 // melee_strike_1, then the plain melee action, which on this graph is a full-body Base clip.
 route(action,mode='combat'){
  const routes=this.bundle.routes[action?.profileId];if(!routes)return null;
  const labels=bodyActionLabels(action);
  for(const m of mode==='combat'?['combat']:[mode,'combat'])for(const l of labels){const id=routes[m]?.[l];if(id!=null)return {id,label:l,mode:m,...this.bundle.clips[id]};}
  return null;
 }
 layered(base,action,mode){
  const route=this.route(action,mode);if(!route)return null;
  const frame=actionClipSeconds(action,route.frames/30,route.markers)*30;
  const weight=actionLayerWeight(action);
  const pose=route.animationType==='Base'?mix(this.evaluator.clone(base),this.evaluator.base(base,route.id,frame),weight):this.evaluator.layer(base,{id:route.id,frame,weight,objectSpaceParents:true});
  const blend=action.blendFrom?bodyActionBlendWeight(action):1;
  if(blend<1)mix(pose,this.layered(base,action.blendFrom,mode)?.pose??base,1-blend);
  return {pose,route,frame};
 }
 // Layers the action over the pose already written to the rig's bones.
 apply(rig,action,{mode='combat'}={}){
  if(!action||!this.matches(rig))return null;
  const base={nodes:this.nodes,poses:rig.bones.map(b=>({p:b.position.clone(),q:b.quaternion.clone(),s:b.scale.x}))};
  const result=this.layered(base,action,mode);
  if(!result)return {status:'elite-action-route-unavailable',label:bodyActionLabel(action),profileId:action.profileId};
  result.pose.poses.forEach((p,i)=>{const bone=rig.bones[i];bone.position.copy(p.p);bone.quaternion.copy(p.q);bone.scale.setScalar(p.s);});
  return {status:'installed-elite-action/reconstructed-timing',clip:result.route.name,label:result.route.label,mode:result.route.mode,frame:result.frame};
 }
}
