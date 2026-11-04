import * as T from './three.module.js';
import {nativeQuaternionMix,nativeOverlayQuaternion} from './native-quaternion-mix.js';
import {nativeDirectionalGridRequest} from './native-directional-grid.js';
import {nativeTransitionFraction,nativeTransitionQuaternionMix} from './native-transition.js';
import {nativeNormalizedRequestedFrame} from './native-channel-time.js';

// Installed raw codec components have no interchange reference frame. Native
// graph indices and skeleton order are local to the supplied graph, never H3EK IDs.
// Codec rotation sampling, retail halo3.dll b209d845. The codec descriptor table
// at 18094DCF0 (stride 0x60: name, ids, functions) names codec 3
// _8byte_quantized_rotation_only_codec, whose sampler 1802373C0 decodes the
// int16 components, takes qa*(1-t) + qb*t, then normalizes (18023764E..7776).
// It does not change hemisphere. The same table names codec 4
// byte_keyframe_lightly_quantized and 6 reverse_byte_keyframe_lightly_quantized;
// both use rotation sampler 180239B9C: per component qa*(kb-t) + qb*(t-ka), then
// divided by its length (180239EA6..A00D). No slerp and no hemisphere flip.
// Codecs 5/7 (word keyframe; same slot holds 18023CB24) and others are not traced here and keep
// the previous slerp path, recorded in untracedRotationCodecs.
export const NATIVE_LINEAR_ROTATION_CODECS=Object.freeze(new Set([3,4,6]));
// Frame snapping in the shared sampler 18023FF04 (180240358..39B), reached from
// the object channel path 18015D280 when interpolation is enabled: on the last
// frame no interpolation; fraction < 1e-4 uses frame i, > 0.9999 uses i+1
// (f32 constants 18084692C / 180846EB8). The channel's interpolate flag source
// (18015D293: caller argument or channel byte +0xC bit 6) is not traced.
export function nativeSnappedFrame(frame,frames){
 const f=Math.fround,i=Math.trunc(f(frame));
 if(i>=frames-1)return frames-1;
 const fraction=f(f(frame)-i);
 if(fraction<f(.0001))return i;
 if(fraction>f(.9999))return i+1;
 return frame;
}
export class NativeBodyEvaluator {
 constructor(graph,resources){
  this.graph=graph;this.resources=new Map();this.untracedRotationCodecs=new Set();
  for(const d of Object.values(resources)){
   if(d.nodes!==graph.SkeletonNodes.length||graph.Animations[d.index]?.Name!==d.name)throw Error('Native graph/resource mismatch: '+d.name);
   const components={};
   for(const [kind,field,keys]of [['rotation','Rotations','RotationKeyFrames'],['translation','Translations','TranslationKeyFrames'],['scale','Scales','ScaleKeyFrames']]){
    let si=0,ai=0;components[kind]=graph.SkeletonNodes.map((_,n)=>{
     if(d.staticFlags[kind]?.[n])return {keys:[0],values:d.staticData[field][si++]};
     if(d.animatedFlags[kind]?.[n]){const i=ai++;return {keys:d.animationData[keys][i],values:d.animationData[field][i]};}
     return null;
    });
   }
   this.resources.set(d.index,{...d,components});
  }
 }
 clone(pose){return {...pose,poses:pose.poses.map(p=>({p:p.p.clone(),q:p.q.clone(),s:p.s}))};}
 transition(input,original,{elapsed,total,curve,mask=null}){
  if(input.nodes.length!==original.nodes.length||input.nodes.some((n,i)=>n.name!==original.nodes[i].name))throw Error('Native transition skeleton mismatch');
  const weight=nativeTransitionFraction(elapsed,total,curve),out=this.clone(input);if(Math.fround(total)===0||Math.abs(Math.fround(weight-1))<Math.fround(.0001))return out;
  const f=Math.fround,lerp=(a,b)=>f(f(f(f(b)-f(a))*weight)+f(a));
  for(let n=0;n<out.nodes.length;n++){if(mask&&!((mask[n>>>5]>>>(n%32))&1))continue;const a=original.poses[n],b=input.poses[n],p=out.poses[n];nativeTransitionQuaternionMix(p.q,a.q,b.q,weight);p.p.set(lerp(a.p.x,b.p.x),lerp(a.p.y,b.p.y),lerp(a.p.z,b.p.z));p.s=lerp(a.s,b.s);}
  return out;
 }
 // The accepted airborne channel supplies its phase; elapsed clip time and
 // motor-program membership do not determine this cursor (retained arcs can
 // outlive program 1). This evaluates the primary base only, before native
 // additional channels, transitions and adjustments.
 airborneArc(input,id,phase){
  const resource=this.resources.get(id);
  if(!resource?.name.endsWith(':airborne_arc')||resource.animationType!=='Base')throw Error('Resolved native airborne_arc base required');
  const asset=this.graph.Animations[id];
  if(asset.AnimationData.FrameCount!==resource.frames)throw Error('Native airborne graph/resource frame count mismatch');
  return this.base(input,id,nativeNormalizedRequestedFrame(asset,phase));
 }
 base(input,id,frame){
  const d=this.resources.get(id);if(!d||d.animationType!=='Base')throw Error('Installed native base resource required');
  if(input.nodes.length!==this.graph.SkeletonNodes.length||input.nodes.some((n,i)=>n.name!==this.graph.SkeletonNodes[i].Name))throw Error('Native base/default skeleton mismatch');
  const out=this.clone(input),values=this.sample(id,frame);
  for(let i=0;i<values.length;i++){const value=values[i],pose=out.poses[i];if(value.q)pose.q.copy(value.q);if(value.p)pose.p.copy(value.p);if(value.s!==null)pose.s=value.s;}
  return {...out,nativeAnimationId:id,frame};
 }
 sample(id,frame){
  const d=this.resources.get(id);if(!d)throw Error('Missing installed native resource '+id);
  if(!Number.isFinite(frame))throw Error('Invalid native frame');frame=nativeSnappedFrame(T.MathUtils.clamp(frame,0,d.frames-1),d.frames);
  const codec=d.animationData?.Codec,linearRotation=NATIVE_LINEAR_ROTATION_CODECS.has(codec);
  const value=(c,kind)=>{
   if(!c)return null;let a=0;while(a+1<c.keys.length&&c.keys[a+1]<=frame)a++;
   const b=Math.min(a+1,c.keys.length-1),w=a===b?0:T.MathUtils.clamp((frame-c.keys[a])/(c.keys[b]-c.keys[a]),0,1);
   if(kind==='rotation'){
    if(linearRotation||a===b){const A=c.values[a],B=c.values[b];return new T.Quaternion(A.X*(1-w)+B.X*w,A.Y*(1-w)+B.Y*w,A.Z*(1-w)+B.Z*w,A.W*(1-w)+B.W*w).normalize();}
    this.untracedRotationCodecs.add(codec);
    const q=v=>new T.Quaternion(v.X,v.Y,v.Z,v.W).normalize();return q(c.values[a]).slerp(q(c.values[b]),w);}
   // Only codec translations are interchange-scaled. Input/default poses stay
   // in engine units; never scale the complete pose or model defaults.
   if(kind==='translation'){const p=v=>new T.Vector3(v.X,v.Y,v.Z).multiplyScalar(.01);return p(c.values[a]).lerp(p(c.values[b]),w);}
   return T.MathUtils.lerp(c.values[a],c.values[b],w);
  };
  return this.graph.SkeletonNodes.map((_,n)=>({q:value(d.components.rotation[n],'rotation'),p:value(d.components.translation[n],'translation'),s:value(d.components.scale[n],'scale')}));
 }
 gridLayer(input,{id,x,y,weight=1,mask=null,rotationsOnly=false}){
  const d=this.resources.get(id),screen=this.graph.BlendScreens?.[this.graph.Animations[id]?.AnimationData.BlendScreen];if(!d||!screen)throw Error('Resolved native blend screen required');
  const request=nativeDirectionalGridRequest(screen,x,y);if(d.frames!==request.frameCount)throw Error('Native screen/resource frame layout mismatch');
  return this.layer(input,{id,frame:request.firstFrame,secondFrame:request.secondEnabled?request.secondFrame:null,secondWeight:request.secondWeight,weight,mask,rotationsOnly});
 }
 layer(input,{id,frame=0,secondFrame=null,secondWeight=0,weight=1,mask=null,objectSpaceParents=false,rotationsOnly=false}){
  if(!Number.isFinite(weight)||weight<0||weight>1)throw Error('Invalid resolved native layer weight');
  const d=this.resources.get(id);if(!d)throw Error('Missing installed native resource '+id);
  if(d.animationType!=='Overlay'&&d.animationType!=='Replacement')throw Error('Native layer type not supported: '+d.animationType);
  if(input.nodes.length!==this.graph.SkeletonNodes.length||input.nodes.some((n,i)=>n.name!==this.graph.SkeletonNodes[i].Name))throw Error('Native pose skeleton order mismatch');
  const out=this.clone(input);if(!weight)return out;const values=this.sample(id,frame),overlay=d.animationType==='Overlay';
  if(secondFrame!==null){if(!Number.isFinite(secondWeight)||secondWeight<0||secondWeight>1)throw Error('Resolved native second-sample weight required');const other=this.sample(id,secondFrame);for(let n=0;n<values.length;n++){const a=values[n],b=other[n];if(a.q)nativeQuaternionMix(a.q,a.q,b.q,secondWeight);if(a.p)a.p.lerp(b.p,secondWeight);if(a.s!==null)a.s=T.MathUtils.lerp(a.s,b.s,secondWeight);}}
  const parents=new Map();
  if(objectSpaceParents){
   // The reference is an object-space orientation, so it is compared with the
   // input node's object-space rotation (its local rotations chained from the
   // root). Using only the local rotation is correct for pelvis alone: spine
   // and clavicle parents then miss the pelvis/spine chain (144.8/123.3 deg
   // against the exported JMR clips, which agree exactly with this form).
   const objectRotation=n=>{const q=new T.Quaternion();for(let i=n;i>=0;i=this.graph.SkeletonNodes[i].ParentNodeIndex)q.premultiply(input.poses[i].q.clone().normalize());return q;};
   for(const osp of this.graph.Animations[id].AnimationData.ObjectSpaceParentNodes||[]){
    if(osp.Flags.value&~1)throw Error('Unverified object-space parent component flags');
    if(!(osp.Flags.value&1))continue;
    const reference=new T.Quaternion(osp.RotationX,osp.RotationY,osp.RotationZ,osp.RotationW).normalize();
    parents.set(osp.NodeIndex,objectRotation(osp.NodeIndex).invert().multiply(reference));
   }
  }
  for(let n=0;n<out.nodes.length;n++){
   if(mask&&!((mask[Math.floor(n/32)]>>>(n%32))&1))continue;
   const v=values[n],p=out.poses[n],before=input.poses[n];
   if(v.q){
    const factor=parents.get(this.graph.SkeletonNodes[n].ParentNodeIndex);
    // Conversion uses the input parent, not the already-layered output parent.
    if(factor)p.q.copy(before.q).slerp(factor.clone().multiply(v.q).normalize(),weight);
    else if(overlay){if(weight===1)nativeOverlayQuaternion(p.q,before.q,v.q,1);else p.q.multiply(new T.Quaternion().slerp(v.q,weight)).normalize();}
    else nativeQuaternionMix(p.q,before.q,v.q,weight);
   }
   if(!rotationsOnly){
    if(v.p){if(overlay)p.p.addScaledVector(v.p,weight);else p.p.lerp(v.p,weight);}
    if(v.s!==null){if(overlay)p.s*=T.MathUtils.lerp(1,v.s,weight);else p.s=T.MathUtils.lerp(p.s,v.s,weight);}
   }
  }
  return out;
 }
 compose(input,{grips=[],actions=[],damage=[],reapplyRightGrip=true,rotationsOnly=false}){
  let pose=this.clone(input);
  for(const g of grips){
   if(g.partition!=='right'&&g.partition!=='left')throw Error('Explicit native grip partition required');
   pose=this.layer(pose,{...g,mask:g.partition==='right'?this.graph.RightArmNodes:this.graph.LeftArmNodes,rotationsOnly});
  }
  for(const a of actions)pose=this.layer(pose,{...a,objectSpaceParents:true,rotationsOnly});
  for(const d of damage)pose=this.layer(pose,{...d,rotationsOnly});
  if(reapplyRightGrip)for(const g of grips.filter(g=>g.partition==='right'))pose=this.layer(pose,{...g,mask:this.graph.RightArmNodes,rotationsOnly});
  return pose;
 }
}
