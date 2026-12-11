import * as T from './three.module.js';
import {NativeBodyEvaluator} from './native-body-evaluator.js';
import {deviceAnimationFrame} from './native-device-machines.js';
import {loosenedHinges,hingedSwing,swingAngles,hingedNodeWorlds,hiddenRegionNodes} from './native-hinged-objects.js';

// Rigid map machines keep their original map material/pass membership. Only the
// bound vertex ranges are uploaded; cached source arrays are never modified.
// Native frame rule: halo3.dll 0x180393490 -> 0x18026B250. The replay accessor
// explicitly distinguishes accepted state from approximate group continuation.
const matrix=a=>{if(!Array.isArray(a)||a.length!==16||a.some(x=>!Number.isFinite(x)))throw Error('Invalid machine transform');return new T.Matrix4().fromArray(a);};
const resolved=x=>x&&Number.isFinite(x.value)&&['film-replicated','native-derived'].includes(x.source);
export function bindPose(asset){
 const nodes=asset.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex}));
 const poses=asset.graphToModel.map(i=>{const p=new T.Vector3(),q=new T.Quaternion(),s=new T.Vector3();matrix(asset.nodes[i].local).decompose(p,q,s);if(Math.max(Math.abs(s.x-s.y),Math.abs(s.x-s.z))>1e-5)throw Error('Nonuniform machine node scale');return {p,q,s:s.x};});
 return {nodes,poses};
}
// Weighted machine skins follow the retained H3EK skinned deform
// (hlsl/deform.fx deform_skinned): weights are 1-norm normalized, the four node
// matrices are blended linearly, the point is transformed by the blend and
// normal/tangent/binormal by its upper 3x3, then normalized.
export function skinOf(binding,count,asset){
 const nodes=binding.skinNodes,weights=binding.skinWeights;
 if(!Array.isArray(nodes)||!Array.isArray(weights)||nodes.length!==count*4||weights.length!==count*4)throw Error('Invalid machine skin influences');
 const n=new Int32Array(count*4),w=new Float32Array(count*4),used=new Set();
 for(let v=0;v<count;v++){let sum=0;for(let i=0;i<4;i++){const x=weights[v*4+i];if(!Number.isFinite(x)||x<0)throw Error('Invalid machine skin weight');sum+=x;}
  if(!(sum>0))throw Error('Invalid machine skin weight');
  for(let i=0;i<4;i++){const k=v*4+i,x=weights[k];if(x===0)continue;const node=nodes[k];if(!Number.isInteger(node)||!asset.nodes[node])throw Error('Invalid machine vertex nodes');n[k]=node;w[k]=Math.fround(x/sum);used.add(node);}}
 return {nodes:n,weights:w,used:[...used]};
}
export function skinRange(range,transforms){
  const {nodes,weights}=range.skin,src=range.original,dst=range.output,tan=range.tangents,tout=range.tangentOutput,m=range.skinMatrix??=new Float64Array(16);
  const els=range.skinElements??=new Map();els.clear();for(const [k,t] of transforms)els.set(k,t.elements);
 const vec=(a,o,b,q)=>{const x=a[o],y=a[o+1],z=a[o+2];let X=m[0]*x+m[4]*y+m[8]*z,Y=m[1]*x+m[5]*y+m[9]*z,Z=m[2]*x+m[6]*y+m[10]*z;const l=Math.hypot(X,Y,Z)||1;b[q]=X/l;b[q+1]=Y/l;b[q+2]=Z/l;};
 for(let v=0;v<range.count;v++){
  m.fill(0);for(let i=0;i<4;i++){const k=v*4+i,w=weights[k];if(!w)continue;const e=els.get(nodes[k]);for(let j=0;j<16;j++)m[j]+=e[j]*w;}
  const o=v*8,x=src[o],y=src[o+1],z=src[o+2];
  dst[o]=m[0]*x+m[4]*y+m[8]*z+m[12];dst[o+1]=m[1]*x+m[5]*y+m[9]*z+m[13];dst[o+2]=m[2]*x+m[6]*y+m[10]*z+m[14];
  vec(src,o+3,dst,o+3);
  if(tan){vec(tan,v*6,tout,v*6);vec(tan,v*6+3,tout,v*6+3);}
 }
}
// Same arithmetic order as Vector3.applyMatrix3().normalize().toArray(),
// including zero/nonfinite inputs. Keep doubles until the destination store.
function writeNormal(src,from,dst,to,e){
 const x=src[from],y=src[from+1],z=src[from+2],X=e[0]*x+e[3]*y+e[6]*z,Y=e[1]*x+e[4]*y+e[7]*z,Z=e[2]*x+e[5]*y+e[8]*z;
 const scale=1/(Math.sqrt(X*X+Y*Y+Z*Z)||1);dst[to]=X*scale;dst[to+1]=Y*scale;dst[to+2]=Z*scale;
}
// Overlay channel at weight 1 (halo3.dll 0x23FF04): animation type byte +0x12 == 1
// selects mode 2 when weight > 0.9999 (0x180846EB8), then 0x2419AC combines the
// decoded frame into the running node orientations for nodes in the decoded
// (animated-only: static data is decoded only for type 0 at 0x24045F) masks:
//   q = dest (x) anim  (exact float32 order at 0x241AA6..0x241B95, no normalize)
//   t = dest + anim    (0x241CA8..CD3)      s = dest * anim  (0x241DE3..DEF)
const f32=Math.fround;
// Keyframe codec decode (halo3.dll table 0x18094DCF0, row stride 0x60; codecs 4 and 6
// share single-frame decoder +0x40 = 0x180238418 and interpolating +0x48 = 0x180239B9C).
// Codec 3 (_8byte_quantized_rotation_only: single 0x180236680, interpolating 0x1802373C0)
// stores every frame: int16 x/y/z/w per frame, (qa*s)*(1-t) + (qb*s)*t, then
// * 1/sqrt(((x*x+y*y)+z*z)+w*w) (0x23764E..0x237776). Its exported keys are 0..frames-1,
// so the keyframe arithmetic below (k1-k0 = 1) is the same blend.
// Device tracks carry channel flag 0x40 (0x18022DDC6 / 0x180395748), so 0x23FF04 uses
// the interpolating decoder unless it snaps: integer frame = clamp(trunc(frame))
// (0x24029C); last frame, or fraction < 1e-4 -> none; fraction > 0.9999 -> next frame
// (0x24035C..39B). Key = last key <= integer frame (byte binary search 0x239E5F).
// Rotation: q = (k1-f)*q0 + (f-k0)*q1, then * 1/sqrt(((y*y+x*x)+z*z)+w*w): normalized
// linear blend with no hemisphere test and no slerp (0x239EA6..0x23A00D; single-frame
// 0x238701..0x238855 compares key == frame first). Translation/scale:
// v0 + (v1-v0)*((f-k0)*(1/(k1-k0))) (0x23A672..0x23A707).
function nativeKeyframeSample(evaluator,id,frame){
 const d=evaluator.resources.get(id);if(!d?.components)throw Error('Missing installed machine resource '+id);
 const codec=d.animationData?.Codec;if(codec!==3&&codec!==4&&codec!==6)throw Error('Machine animation codec '+codec+' decode untraced');
 if(codec===3&&!d.components.rotation.every(r=>!r||r.keys.length===d.frames&&r.keys.every((k,i)=>k===i)))throw Error('Machine codec 3 keys are not one per frame');
 const last=d.frames-1;let i=Math.min(last,Math.max(0,Math.trunc(f32(frame)))),frac=0;
 if(i!==last){frac=f32(f32(frame)-i);if(frac<f32(1e-4))frac=0;else if(frac>f32(.9999)){i++;frac=0;}}
 const at=f32(i+frac);
 const span=keys=>{let a=0,b=keys.length;if(b>1)do{const m=(a+b)>>1;if(keys[m]>i)b=m;else a=m;}while(b>a+1);return a;};
 const blend=(keys,k)=>k+1<keys.length&&(frac!==0||keys[k]!==i);
 return d.components.rotation.map((_,n)=>{
  const out={q:null,p:null,s:null},r=d.components.rotation[n];
  if(r&&d.animatedFlags.rotation?.[n]){const k=span(r.keys),q0=r.values[k];let x=f32(q0.X),y=f32(q0.Y),z=f32(q0.Z),w=f32(q0.W);
   if(blend(r.keys,k)){const q1=r.values[k+1],a=f32(r.keys[k+1]-at),b=f32(at-r.keys[k]);x=f32(f32(q1.X*b)+f32(a*q0.X));y=f32(f32(q1.Y*b)+f32(a*q0.Y));z=f32(f32(q1.Z*b)+f32(a*q0.Z));w=f32(f32(q1.W*b)+f32(a*q0.W));}
   const inv=f32(1/f32(Math.sqrt(f32(f32(f32(f32(y*y)+f32(x*x))+f32(z*z))+f32(w*w)))));out.q={x:f32(x*inv),y:f32(y*inv),z:f32(z*inv),w:f32(w*inv)};}
  const lin=(c,scalar)=>{const k=span(c.keys),v0=c.values[k];if(!blend(c.keys,k))return scalar?f32(v0):{x:f32(v0.X),y:f32(v0.Y),z:f32(v0.Z)};
   const v1=c.values[k+1],t=f32(f32(at-c.keys[k])*f32(1/f32(c.keys[k+1]-c.keys[k])));
   return scalar?f32(f32(f32(v1-v0)*t)+v0):{x:f32(f32(f32(v1.X-v0.X)*t)+v0.X),y:f32(f32(f32(v1.Y-v0.Y)*t)+v0.Y),z:f32(f32(f32(v1.Z-v0.Z)*t)+v0.Z)};};
  const t=d.components.translation[n];if(t&&d.animatedFlags.translation?.[n]){const v=lin(t,false);out.p={x:f32(v.x*.01),y:f32(v.y*.01),z:f32(v.z*.01)};}// interchange scale, as NativeBodyEvaluator
  const s=d.components.scale[n];if(s&&d.animatedFlags.scale?.[n])out.s=lin(s,true);
  return out;
 });
}
function nativeOverlayFull(evaluator,input,id,frame){
 const d=evaluator.resources.get(id);if(!d)throw Error('Missing installed machine resource '+id);
 if(d.animationType!=='Overlay')throw Error('Machine overlay route expected');
 const values=nativeKeyframeSample(evaluator,id,frame),out=evaluator.clone(input),A=d.animatedFlags;
 for(let n=0;n<out.poses.length;n++){
  const v=values[n],p=out.poses[n];
  if(A.rotation?.[n]&&v.q){const ax=f32(v.q.x),ay=f32(v.q.y),az=f32(v.q.z),aw=f32(v.q.w),dx=f32(p.q.x),dy=f32(p.q.y),dz=f32(p.q.z),dw=f32(p.q.w);
   p.q.set(f32(f32(f32(f32(ax*dw)+f32(aw*dx))+f32(az*dy))-f32(ay*dz)),f32(f32(f32(f32(ay*dw)+f32(aw*dy))+f32(ax*dz))-f32(az*dx)),
    f32(f32(f32(f32(az*dw)+f32(aw*dz))+f32(dx*ay))-f32(ax*dy)),f32(f32(f32(f32(aw*dw)-f32(ax*dx))-f32(ay*dy))-f32(az*dz)));}
  if(A.translation?.[n]&&v.p)p.p.set(f32(v.p.x+p.p.x),f32(v.p.y+p.p.y),f32(v.p.z+p.p.z));
  if(A.scale?.[n]&&v.s!==null&&v.s!==undefined)p.s=f32(v.s*p.s);
 }
 return out;
}
// Device node builder 0x180393E08: position channel +0x1BC (0x180393EAD), then
// power channel +0x1F0 (0x180393EDF), each 0x26C42C at weight 1.0 onto the same
// orientations. Position frame uses 1-position when reversed; power never does
// (0x180393A07). Graph sub-slots (0x26C4D7 loop, copied by 0x26D338 from the
// track lookup) are not exported and must be empty for this path.
function machineNodeWorlds(asset,position,reversed=false,prepared=null,power=null){
 const routes=Object.keys(asset.routes);if(!routes.length||routes.some(r=>r!=='position'&&r!=='power'))throw Error('Machine animation route unresolved');
 for(const r of routes)if(asset.routes[r].graphIndex!==-1)throw Error('Inherited machine animation route unresolved');
 const evaluator=prepared?.evaluator??new NativeBodyEvaluator(asset.graph,asset.resources);let pose=prepared?.pose??bindPose(asset);const frames={};
 for(const [label,value,rev] of [['position',position,reversed],['power',power,false]]){
  const route=asset.routes[label];if(!route)continue;
  const frame=deviceAnimationFrame(value,route.frames,rev);if(frame===null)throw Error('Machine '+label+' unresolved');frames[label]=frame;
  if(route.type==='Base'){if(label!=='position'||routes.length!==1)throw Error('Machine base-route composition unresolved');pose=evaluator.base(pose,route.index,frame);}
  else pose=nativeOverlayFull(evaluator,pose,route.index,frame);
 }
 return {world:poseNodeWorlds(asset,pose,prepared),frame:frames.position??null};
}
// Render-model node worlds for a graph pose; nodes outside the graph keep their bind local.
export function poseNodeWorlds(asset,pose,prepared=null){
 // P-5: validated static node locals are immutable per prepared asset; reuse them.
 const local=prepared?(prepared.staticLocal??=asset.nodes.map(n=>matrix(n.local))).slice():asset.nodes.map(n=>matrix(n.local));
 for(let g=0;g<pose.poses.length;g++){const p=pose.poses[g];local[asset.graphToModel[g]]=new T.Matrix4().compose(p.p,p.q,new T.Vector3(p.s,p.s,p.s));}
 const world=[],active=new Set();
 function visit(i){if(world[i])return world[i];if(active.has(i)||!local[i])throw Error('Invalid machine hierarchy');active.add(i);const parent=asset.nodes[i].parent;world[i]=parent<0?local[i]:visit(parent).clone().multiply(local[i]);active.delete(i);return world[i];}
 asset.nodes.forEach((_,i)=>visit(i));return world;
}
let hostKeys=0;
const ABSENT_SCALE=new T.Matrix4().makeScale(.001,.001,.001),ABSENT_SHIFT=new T.Matrix4();
export class NativeMachineScene {
 constructor(localScene,assets){
  this.localScene=localScene;this.assets=assets;this.source=localScene.machineGeometrySource();this.rows=[];this.diagnostics=[];this.disposed=false;
  const s=this.source;if(assets?.schema!=='mcc-device-assets/v1'||assets.sourceMapHash!==s.scene.sourceMapHash)throw Error('Matching machine assets required');
  if(!ArrayBuffer.isView(s.vertices)||Object.prototype.toString.call(s.vertices)!=='[object Float32Array]'||!ArrayBuffer.isView(s.indices)||Object.prototype.toString.call(s.indices)!=='[object Uint32Array]'||!s.vertexBuffer)throw Error('Machine source geometry unavailable');
  const claimed=new Set();
  for(const placement of assets.machines??[]){
   const definition=assets.definitions?.[placement.tagIndex],asset=definition?.machineBindings;
   // A model without an animation graph never gets an animation manager:
   // creation 0x180341F93..FC3 leaves the flag clear when model+0x2C is NONE,
   // header block 0x14A is then allocated with size 0 and 0x180347D0B..D17
   // writes obj+0x14C = NONE, so the position track setter returns at
   // 0x180395720 and the node builder skips both channels at 0x180393EA3.
   // The baked default pose is therefore the native pose.
   if(!asset&&definition&&definition.model&&definition.renderModel&&definition.animationGraph===null){this.diagnostics.push({placement:placement.index,reason:'native-static-no-animation-graph',native:true,rule:'0x180341F93 -> 0x180347D0B -> 0x180393EA3'});this.nativeStatic=(this.nativeStatic||0)+1;continue;}
   if(!asset){this.diagnostics.push({placement:placement.index,reason:definition?.machineBindingsError||'machine-bindings-unavailable'});continue;}
   try{
    if(asset.schema!=='halo3-machine-bindings/v1')throw Error('Machine binding schema mismatch');
    if(placement.variant&&placement.variant!=='invalid'&&placement.variant!=='default')throw Error('Named machine variant unresolved');
    const prepared={evaluator:new NativeBodyEvaluator(asset.graph,asset.resources),pose:bindPose(asset)};
    machineNodeWorlds(asset,0,false,prepared,0);// validate routes/resources before changing any geometry
    const ranges=bind(placement,asset,'machines');
    for(const r of ranges)for(let i=r.first;i<r.first+r.count;i++)claimed.add(i);
    this.rows.push({placement,asset,ranges,prepared,last:null});
   }catch(error){this.diagnostics.push({placement:placement.index,reason:error.message});}
  }
  // Scenery and crates held by breakable hinges (slice/native-hinged-objects.js): the same bound vertex ranges, posed
  // by the hinge swing instead of an animation graph.
  for(const placement of assets.hinged?.schema==='halo3-hinged-objects/v1'?assets.hinged.placements??[]:[]){
   const hinged=assets.hinged.definitions?.[placement.tagIndex]?.hinged;
   if(hinged?.schema!=='halo3-hinged-object/v1'||!placement.worldMatrix){this.diagnostics.push({placement:placement.index,block:placement.kind,reason:'hinged-definition-unavailable'});continue;}
   try{
    const asset={nodes:hinged.nodes,bindings:hinged.bindings,routes:{}};
    const ranges=bind(placement,asset,placement.kind);
    for(const r of ranges)for(let i=r.first;i<r.first+r.count;i++)claimed.add(i);
    this.rows.push({placement,asset,ranges,prepared:null,last:null,block:placement.kind,hinged});
   }catch(error){this.diagnostics.push({placement:placement.index,block:placement.kind,reason:error.message});}
  }
  // Declare all successfully validated ranges before any pose can upload.
  // Currently unresolved/dead machines can become live later; their default
  // geometry must never enter the immutable sun-depth image. Ownership stays
  // conservative after dispose(), which restores these same ranges.
  this.source.registerShadowRanges?.(this.rows.flatMap(row=>row.ranges));
  function bind(placement,asset,block){
    const pm=matrix(placement.worldMatrix),ranges=[],pending=new Set();
    for(const binding of asset.bindings){
     const parts=s.scene.parts.filter(p=>p.scenarioPlacement?.kind===block&&p.scenarioPlacement.index===placement.index&&p.scenarioPlacement.tagIndex===placement.tagIndex&&p.scenarioMesh===binding.meshIndex&&p.scenarioPermutation===binding.permutation);
     const segments=binding.segments.filter(x=>x.indices>0);
     if(parts.length!==segments.length||parts.some((p,i)=>p.count!==segments[i].indices))throw Error('Machine segment identity mismatch');
     const first=parts[0]?.scenarioVertexStart,count=binding.vertexCount;
     if(!Number.isInteger(first)||first<0||!Number.isInteger(count)||count<1||first+count>s.vertices.length/8||parts.some(p=>p.scenarioVertexStart!==first||p.scenarioVertexCount!==count))throw Error('Machine vertex range mismatch');
     for(const part of parts){if(!Number.isInteger(part.start)||!Number.isInteger(part.count)||part.start<0||part.start+part.count>s.indices.length)throw Error('Machine index range mismatch');for(let k=part.start;k<part.start+part.count;k++)if(s.indices[k]<first||s.indices[k]>=first+count)throw Error('Machine index outside binding');}
     for(let i=first;i<first+count;i++){if(claimed.has(i)||pending.has(i))throw Error('Overlapping machine bindings');pending.add(i);}
     if(binding.space!=='node-local'&&binding.space!=='model-bind'&&binding.space!=='model-bind-skinned')throw Error('Unknown machine vertex space');
     const skin=binding.space==='model-bind-skinned'?skinOf(binding,count,asset):null;
     const nodeIds=skin?skin.used:binding.space==='node-local'?Array(count).fill(binding.nodeIndex):binding.vertexNodes;
     if(!Array.isArray(nodeIds)||!skin&&nodeIds.length!==count||nodeIds.some(i=>!Number.isInteger(i)||!asset.nodes[i]))throw Error('Invalid machine vertex nodes');
     const bake=pm.clone().multiply(matrix(binding.bakeTransform));if(Math.abs(bake.determinant())<1e-10)throw Error('Singular machine bind transform');
     const original=s.vertices.slice(first*8,(first+count)*8),tangents=s.tangents?.slice(first*6,(first+count)*6)??null;
     ranges.push({first,count,parts,binding,nodeIds,skin,original,output:original.slice(),tangents,tangentOutput:tangents?.slice(),prefix:pm.clone().multiply(matrix(binding.permutationTransform)),inverseBake:bake.invert(),bounds:parts.map(p=>s.partBounds.get(p)),clusters:parts.map(p=>s.partClusters?.get(p)),dirty:false});
    }
    return ranges;
  }
 }
 // The pose of a hinged row under an accessor state (state.hinged: {released, section, response, frame}): null while the
 // hinges hold (the baked pose), else the swing frame's node worlds. The swing of a response is simulated once per row.
 // A scenario machine the film never creates. Device machines are replicated objects: a film that records devices has a
 // creation for every machine of the game (Last Resort: wheel, barricade, gate; Waterfall: both). A placement with none
 // while the film records other devices was not created in that game (High Ground Team Slayer E1128D33: no gate object,
 // no change of its device group, and players walk through the gate's plane), so its baked shape is not there: the range
 // is drawn collapsed to a point, and collision gets the same. Why the engine skips the placement is not traced.
 neverCreated(row,placements){
  if(row.hinged||(row.block??'machines')!=='machines')return false;
  let any=false;for(const p of placements){if(p.source!=='film-replicated')continue;any=true;if(p.placement?.block==='machines'&&p.scenarioPlacement===row.placement.index&&p.tagIndex===row.placement.tagIndex)return false;}
  return any;
 }
 hingedPose(row,state){
  const h=state?.hinged;if(!h?.released)return null;
  const id=h.section+'/'+h.response,known=row.responses??=new Map();let r=known.get(id);
  if(r===undefined){const loosened=loosenedHinges(row.hinged,h.section,h.response);r=loosened?{loosened,swing:hingedSwing(row.hinged,loosened,row.placement.worldMatrix),hidden:hiddenRegionNodes(row.hinged,loosened)}:null;known.set(id,r);}
  if(!r)return null;
  const frame=Math.min(r.swing.frames.length-1,Math.max(0,Number.isFinite(h.frame)?h.frame:0));
  return {key:'h'+id+'/'+frame,frame,frames:r.swing.frames.length,world:()=>hingedNodeWorlds(row.hinged,r.loosened.hinges,swingAngles(r.swing,frame),r.hidden)};
 }
 // Native view: the host draws the map from its own vertex buffers (NativeRenderer.cs UpdateMachines), which the GL uploads
 // below never reach, so every machine stood at its baked default pose there (Last Resort wheel, gates, shutter doors, fans).
 // hostRanges() is the static description of each bound vertex range (sent once per scene): the nodes its vertices follow.
 // hostPoses() is the current pose: per range its node matrices (new vertex = matrix x baked vertex, the same matrices the
 // loop in update() applies), or the index alone for a range at its baked pose. hostRevision counts pose changes.
 hostRanges(){
  const out=[];
  for(const row of this.rows)for(const r of row.ranges){
   const unique=r.uniqueNodes??=[...new Set(r.nodeIds)],slot=new Map(unique.map((n,i)=>[n,i]));
   let nodes=null,weights=null;
   if(r.skin){nodes=Array.from(r.skin.nodes,(n,k)=>r.skin.weights[k]?slot.get(n):0);weights=Array.from(r.skin.weights);}
   else if(unique.length>1)nodes=r.nodeIds.map(n=>slot.get(n));
   out.push({first:r.first,count:r.count,tangents:!!r.tangents,skinned:!!r.skin,nodeCount:unique.length,nodes,weights});
  }
  return {key:this.hostKey??=++hostKeys,vertexCount:this.source.vertices.length/8,ranges:out};
 }
 hostPoses(){
  const poses=[];let i=0;
  for(const row of this.rows)for(const r of row.ranges){
   const pose=[i++];
   if(r.dirty&&r.transforms)for(const node of r.uniqueNodes??=[...new Set(r.nodeIds)]){const e=r.transforms.get(node).elements;for(let k=0;k<16;k++)pose.push(e[k]);}
   poses.push(pose);
  }
  return {key:this.hostKey??=++hostKeys,poses};
 }
 // World positions (xyz per vertex, one array per range) of a machine row under a device state, for collision tests at ticks
 // other than the presented one (slice/machine-collision.js: a rebuilt bullet meets the wheel where it stood when the bullet
 // arrived). The channel choice and the matrices are update()'s; nothing is uploaded and the presented pose is not touched.
 // state null or unresolved = the baked pose, as update() restores it.
 collisionPositions(row,state,record){
  let position=null,power=null,posed=!!state&&state.live!==false&&record?.placement?.status==='matched'&&record.placement.block===(row.block??'machines')&&(state.variantIndex==null||state.variantIndex===-1);
  const swung=posed&&row.hinged?this.hingedPose(row,state):null,absent=!!state?.absent&&!row.hinged;
  if(row.hinged)posed=!!swung;else if(absent)posed=false;
  else if(posed){
   if(!row.asset.routes.position)position=0;
   else if(resolved(state.position))position=state.position.value;
   else if(state.presentationPosition?.source==='approximate'&&Number.isFinite(state.presentationPosition.value))position=state.presentationPosition.value;
   else posed=false;
   if(posed&&row.asset.routes.power){if(resolved(state.power))power=state.power.value;else posed=false;}
  }
  const reversed=!!(row.placement.deviceFlags&8);let key='baked';
  if(swung)key=swung.key;else if(absent)key='absent';
  else if(posed){const pf=row.asset.routes.position?deviceAnimationFrame(position,row.asset.routes.position.frames,reversed):-1,qf=power!==null?deviceAnimationFrame(power,row.asset.routes.power.frames,false):-1;if(pf===null||qf===null)posed=false;else key=pf+'|'+qf;}
  const cache=row.collisionCache??=new Map(),known=cache.get(key);if(known)return known;
  const out=row.ranges.map(r=>new Float32Array(r.count*3));
  const baked=()=>row.ranges.forEach((r,q)=>{const a=out[q],src=r.original;for(let i=0;i<r.count;i++){a[i*3]=src[i*8];a[i*3+1]=src[i*8+1];a[i*3+2]=src[i*8+2];}});
  if(absent)row.ranges.forEach((r,q)=>{const a=out[q],src=r.original;for(let i=0;i<r.count;i++){a[i*3]=src[0];a[i*3+1]=src[1];a[i*3+2]=src[2];}});
  else if(!posed)baked();
  else try{
   const sample=swung?{world:swung.world()}:machineNodeWorlds(row.asset,position,reversed,row.prepared,power);
   row.ranges.forEach((range,q)=>{
    const transforms=new Map();
    for(const node of range.uniqueNodes??=[...new Set(range.nodeIds)]){const m=new T.Matrix4().copy(range.prefix).multiply(sample.world[node]);if(range.binding.space!=='node-local')m.multiply(matrix(row.asset.nodes[node].world).invert());m.multiply(range.inverseBake);transforms.set(node,m);}
    const a=out[q],src=range.original;
    if(range.skin){const scratch={...range,output:new Float32Array(src.length),tangentOutput:range.tangents?new Float32Array(range.tangents.length):undefined,skinMatrix:new Float64Array(16)};skinRange(scratch,transforms);for(let i=0;i<range.count;i++){a[i*3]=scratch.output[i*8];a[i*3+1]=scratch.output[i*8+1];a[i*3+2]=scratch.output[i*8+2];}}
    else for(let i=0;i<range.count;i++){const e=transforms.get(range.nodeIds[i]).elements,o=i*8,x=src[o],y=src[o+1],z=src[o+2],w=1/(e[3]*x+e[7]*y+e[11]*z+e[15]);a[i*3]=(e[0]*x+e[4]*y+e[8]*z+e[12])*w;a[i*3+1]=(e[1]*x+e[5]*y+e[9]*z+e[13])*w;a[i*3+2]=(e[2]*x+e[6]*y+e[10]*z+e[14])*w;}
   });
  }catch{baked();key='baked';}
  if(cache.size>=16)cache.delete(cache.keys().next().value);
  cache.set(key,out);return out;
 }
 // World matrix of every node of a row under a device state: the pose collisionPositions applies to the vertices, for
 // rigid bodies that follow the nodes (the corpse world's machine bodies, machine-collision.js machineBodyTimeline).
 // Returns {key, worlds: Matrix4 per node} (key names the pose; 'baked' = the bind pose), or null for a machine that is
 // not there (never created).
 nodeWorlds(row,state,record){
  let position=null,power=null,posed=!!state&&state.live!==false&&record?.placement?.status==='matched'&&record.placement.block===(row.block??'machines')&&(state.variantIndex==null||state.variantIndex===-1);
  const swung=posed&&row.hinged?this.hingedPose(row,state):null;
  if(state?.absent&&!row.hinged)return null;
  if(row.hinged)posed=!!swung;
  else if(posed){
   if(!row.asset.routes.position)position=0;
   else if(resolved(state.position))position=state.position.value;
   else if(state.presentationPosition?.source==='approximate'&&Number.isFinite(state.presentationPosition.value))position=state.presentationPosition.value;
   else posed=false;
   if(posed&&row.asset.routes.power){if(resolved(state.power))power=state.power.value;else posed=false;}
  }
  const reversed=!!(row.placement.deviceFlags&8);let key='baked',sample=null;
  try{
   if(swung){key=swung.key;sample={world:swung.world()};}
   else if(posed){const pf=row.asset.routes.position?deviceAnimationFrame(position,row.asset.routes.position.frames,reversed):-1,qf=power!==null?deviceAnimationFrame(power,row.asset.routes.power.frames,false):-1;
    if(pf!==null&&qf!==null){key=pf+'|'+qf;sample=machineNodeWorlds(row.asset,position,reversed,row.prepared,power);}}
  }catch{key='baked';sample=null;}
  const pm=matrix(row.placement.worldMatrix);
  return {key,worlds:row.asset.nodes.map((n,i)=>pm.clone().multiply(sample?sample.world[i]:matrix(n.world)))};
 }
 // World positions of a row as update() last presented it (xyz per vertex, one array per range): the posed output of each
 // range, or the baked pose for a row update() restored. Copied once per presented pose.
 presentedPositions(row){
  if(row.last==null)return this.collisionPositions(row,null,null);
  if(row.presented?.key===row.last)return row.presented.positions;
  const positions=row.ranges.map(r=>{const src=r.dirty?r.output:r.original,a=new Float32Array(r.count*3);for(let i=0;i<r.count;i++){a[i*3]=src[i*8];a[i*3+1]=src[i*8+1];a[i*3+2]=src[i*8+2];}return a;});
  row.presented={key:row.last,positions};return positions;
 }
 // Triangle index triples (relative to the range) of each range of a row: the map parts' index runs.
 collisionTriangles(row){
  return row.collisionIndices??=row.ranges.map(r=>{let n=0;for(const p of r.parts)n+=p.count-p.count%3;const t=new Uint32Array(n);let at=0;for(const p of r.parts)for(let k=0;k+2<p.count;k+=3){t[at++]=this.source.indices[p.start+k]-r.first;t[at++]=this.source.indices[p.start+k+1]-r.first;t[at++]=this.source.indices[p.start+k+2]-r.first;}return t;});
 }
 upload(range,restore=false,batch=null){
  this.hostRevision=(this.hostRevision||0)+1;
  const s=this.source,gl=s.gl;if(this.localScene.disposed||!gl||gl.isContextLost?.())return;
  if(batch){
   // One synchronous update owns only ARRAY_BUFFER. Preserve the caller's
   // binding once, retain live GL calls, and restore even after a failed row.
   if(!batch.captured){batch.previous=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.ARRAY_BUFFER_BINDING);batch.gl=gl;batch.captured=true;}
   gl.bindBuffer(gl.ARRAY_BUFFER,s.vertexBuffer);gl.bufferSubData(gl.ARRAY_BUFFER,range.first*32,restore?range.original:range.output);
   if(range.tangents&&s.tangentBuffer){gl.bindBuffer(gl.ARRAY_BUFFER,s.tangentBuffer);gl.bufferSubData(gl.ARRAY_BUFFER,range.first*24,restore?range.tangents:range.tangentOutput);}return;
  }
  const previous=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.ARRAY_BUFFER_BINDING);
  try{gl.bindBuffer(gl.ARRAY_BUFFER,s.vertexBuffer);gl.bufferSubData(gl.ARRAY_BUFFER,range.first*32,restore?range.original:range.output);
   if(range.tangents&&s.tangentBuffer){gl.bindBuffer(gl.ARRAY_BUFFER,s.tangentBuffer);gl.bufferSubData(gl.ARRAY_BUFFER,range.first*24,restore?range.tangents:range.tangentOutput);}
  }finally{gl.bindBuffer(gl.ARRAY_BUFFER,previous);}
 }
 restore(row,batch=null){
  for(const range of row.ranges){if(!range.dirty)continue;this.upload(range,true,batch);range.dirty=false;
   range.parts.forEach((p,i)=>{this.source.partBounds.set(p,range.bounds[i]);if(range.clusters[i]!==undefined)this.source.partClusters?.set(p,range.clusters[i]);});
   this.source.invalidate?.();
  }row.last=null;
 }
 audit(row){
  const s=this.source,gl=s.gl;if(this.localScene.disposed||gl.isContextLost?.()||!gl.getBufferSubData)return {matched:false,reason:'gpu-readback-unavailable'};
  let hash=2166136261,matched=true,vertices=0;const previous=(globalThis.HaloLocalScene?.glGet??((g,p)=>g.getParameter(p)))(gl,gl.ARRAY_BUFFER_BINDING);
  try{for(const r of row.ranges){
   const expected=r.dirty?r.output:r.original,actual=new Float32Array(expected.length);gl.bindBuffer(gl.ARRAY_BUFFER,s.vertexBuffer);gl.getBufferSubData(gl.ARRAY_BUFFER,r.first*32,actual);
   const bytes=new Uint8Array(expected.buffer,expected.byteOffset,expected.byteLength);for(const b of bytes)hash=Math.imul(hash^b,16777619)>>>0;
   for(let i=0;i<actual.length;i++)if(actual[i]!==expected[i])matched=false;vertices+=r.count;
   if(r.tangents&&s.tangentBuffer){const te=r.dirty?r.tangentOutput:r.tangents,ta=new Float32Array(te.length);gl.bindBuffer(gl.ARRAY_BUFFER,s.tangentBuffer);gl.getBufferSubData(gl.ARRAY_BUFFER,r.first*24,ta);for(let i=0;i<ta.length;i++)if(ta[i]!==te[i])matched=false;}
  }}finally{gl.bindBuffer(gl.ARRAY_BUFFER,previous);}
  return {matched,vertices,hash:hash.toString(16).padStart(8,'0')};
 }
 update(nativeDevices){
  const status={ready:!this.disposed,bound:this.rows.length,nativeStatic:this.nativeStatic||0,animated:0,replicated:0,nativeDerived:0,approximate:0,vertices:0,diagnostics:[...this.diagnostics],machines:[]};if(this.disposed)return status;
  const states=nativeDevices?.states??[],placementRows=nativeDevices?.placements??[],placements=new Map(placementRows.map(p=>[p.lifetimeId,p]));
  const uploads={captured:false};try{
  for(const row of this.rows){
   const matching=states.filter(s=>s.live!==false&&s.scenarioPlacement===row.placement.index&&s.tagIndex===row.placement.tagIndex);
   const state=matching.length===1?matching[0]:null,record=state?placements.get(state.lifetimeId):null;
   let reason=null,position=null;
   if(!state){if(!matching.length&&this.neverCreated(row,placementRows))position={value:0,source:'native-derived',absent:true};else reason=matching.length?'ambiguous-machine-lifetime':'machine-not-live';}
   else if(record?.placement?.status!=='matched'||record.placement.block!==(row.block??'machines'))reason='machine-placement-unverified';
   else if(state.variantIndex!=null&&state.variantIndex!==-1)reason='machine-variant-unresolved';
   else if(row.hinged){const swung=this.hingedPose(row,state);if(swung)position={value:swung.frame,source:'native-derived',swung};else{this.restore(row,uploads);status.hinged=(status.hinged||0)+1;continue;}}
   else if(!row.asset.routes.position)position={value:0,source:'native-derived',unused:true};
   else if(resolved(state.position))position=state.position;
   else if(state.presentationPosition?.source==='approximate'&&Number.isFinite(state.presentationPosition.value))position=state.presentationPosition;
   else reason='machine-position-unresolved';
   // Power channel frame comes from accepted power +0x164 only (no continuation is published for it).
   const power=position?.absent?undefined:row.asset.routes.power?(resolved(state?.power)?state.power:null):undefined;
   if(!reason&&power===null)reason='machine-power-unresolved';
   if(reason){this.restore(row,uploads);status.diagnostics.push({placement:row.placement.index,reason});continue;}
   try{
    const reversed=!!(row.placement.deviceFlags&8),pf=row.asset.routes.position?deviceAnimationFrame(position.value,row.asset.routes.position.frames,reversed):-1,qf=power?deviceAnimationFrame(power.value,row.asset.routes.power.frames,false):-1;
    if(pf===null||qf===null)throw Error('Machine channel unresolved');const key=position.absent?'absent':position.swung?position.swung.key:power?pf+'|'+qf:pf;
    if(row.last!==key){
     const sample=position.absent?null:position.swung?{world:position.swung.world()}:machineNodeWorlds(row.asset,position.value,reversed,row.prepared,power?power.value:null);
     for(const range of row.ranges){
      // P-5: the bound node set, bind inverses and scratch matrices are invariant
      // per range; every value is recomputed with the same operations each frame.
      const transforms=range.transforms??=new Map(),normals=range.normals??=new Map(),bindInverses=range.bindInverses??=new Map();
      for(const node of range.uniqueNodes??=[...new Set(range.nodeIds)]){let m=transforms.get(node);if(!m){m=new T.Matrix4();transforms.set(node,m);normals.set(node,new T.Matrix3());}if(position.absent){const o=range.original;m.makeTranslation(o[0],o[1],o[2]).multiply(ABSENT_SCALE).multiply(ABSENT_SHIFT.makeTranslation(-o[0],-o[1],-o[2]));}else{m.copy(range.prefix).multiply(sample.world[node]);if(range.binding.space!=='node-local'){let inverse=bindInverses.get(node);if(!inverse){inverse=matrix(row.asset.nodes[node].world).invert();bindInverses.set(node,inverse);}m.multiply(inverse);}m.multiply(range.inverseBake);}const e=m.elements;for(let k=0;k<16;k++)if(!Number.isFinite(e[k]))throw Error('Invalid posed machine transform');if(Math.abs(m.determinant())<1e-10)throw Error('Invalid posed machine transform');normals.get(node).getNormalMatrix(m);}
      if(range.skin)skinRange(range,transforms);
      // P-9: per-vertex node matrices are the same persistent objects every frame
      // (filled above); resolve them once instead of two Map lookups per vertex.
      else for(let i=0,vm=range.vertexMatrices??=range.nodeIds.map(id=>transforms.get(id)),vn=range.vertexNormals??=range.nodeIds.map(id=>normals.get(id));i<range.count;i++){
       const o=i*8,src=range.original,dst=range.output,e=vm[i].elements,normal=vn[i].elements,x=src[o],y=src[o+1],z=src[o+2],w=1/(e[3]*x+e[7]*y+e[11]*z+e[15]);
       dst[o]=(e[0]*x+e[4]*y+e[8]*z+e[12])*w;dst[o+1]=(e[1]*x+e[5]*y+e[9]*z+e[13])*w;dst[o+2]=(e[2]*x+e[6]*y+e[10]*z+e[14])*w;
       writeNormal(src,o+3,dst,o+3,normal);
       if(range.tangents){writeNormal(range.tangents,i*6,range.tangentOutput,i*6,normal);writeNormal(range.tangents,i*6+3,range.tangentOutput,i*6+3,normal);}
      }
      this.upload(range,false,uploads);range.dirty=true;
      // P-9: Math.min/max are order- and duplicate-insensitive (including -0/+0
      // and NaN), so each part's extent over its unique referenced vertices equals
      // the per-index walk. Indices and part ranges are validated and immutable.
      const offsets=range.partOffsets??=range.parts.map(part=>{const seen=new Set();for(let i=part.start;i<part.start+part.count;i++)seen.add((this.source.indices[i]-range.first)*8);return Uint32Array.from(seen);});
      for(let q=0,out=range.output;q<range.parts.length;q++){const part=range.parts[q],list=offsets[q];let lx=Infinity,ly=Infinity,lz=Infinity,hx=-Infinity,hy=-Infinity,hz=-Infinity;
       for(let k=0;k<list.length;k++){const o=list[k],x=out[o],y=out[o+1],z=out[o+2];lx=Math.min(lx,x);ly=Math.min(ly,y);lz=Math.min(lz,z);hx=Math.max(hx,x);hy=Math.max(hy,y);hz=Math.max(hz,z);}
       this.source.partBounds.set(part,{center:[(lx+hx)/2,(ly+hy)/2,(lz+hz)/2],radius:[(hx-lx)/2,(hy-ly)/2,(hz-lz)/2]});this.source.partClusters?.delete(part);
      }
     }row.last=key;this.source.invalidate?.();
    }
    status.animated++;status.vertices+=row.ranges.reduce((n,r)=>n+r.count,0);status[position.source==='film-replicated'?'replicated':position.source==='native-derived'?'nativeDerived':'approximate']++;
    if(position.swung)status.swung=(status.swung||0)+1;if(position.absent)status.absent=(status.absent||0)+1;
    status.machines.push({placement:row.placement.index,...(row.block?{block:row.block,frames:position.swung?.frames}:{}),frame:position.swung?position.swung.frame:pf,source:position.source,position:position.value,unresolved:position.unresolved??[],...(power?{power:power.value,powerSource:power.source,powerFrame:qf}:{}),...(globalThis.HaloPrototype?.machineGeometryAudit===true?{geometryAudit:this.audit(row)}:{})});
   }catch(error){this.restore(row,uploads);status.diagnostics.push({placement:row.placement.index,reason:error.message});}
  }return status;
  }finally{if(uploads.captured)uploads.gl.bindBuffer(uploads.gl.ARRAY_BUFFER,uploads.previous);}
 }
 dispose(){if(this.disposed)return;for(const row of this.rows)this.restore(row);this.disposed=true;}
}

// The machine rows as plain data for another realm (the sim worker has no map vertex buffer): per range its baked
// vertices, node assignment and triangle indices. importMachineCollision rebuilds, over the same device assets, an
// object that answers collisionPositions / collisionTriangles exactly as the scene does (the same code and inputs).
export function exportMachineCollision(scene){
 return {schema:'machine-collision-rows/v1',rows:scene.rows.map(row=>{const triangles=scene.collisionTriangles(row);return {placement:row.placement.index,tagIndex:row.placement.tagIndex,block:row.block??null,
  ranges:row.ranges.map((r,q)=>({count:r.count,space:r.binding.space,nodeIds:r.skin?null:r.binding.space==='node-local'?r.nodeIds[0]:Int32Array.from(r.nodeIds),skin:r.skin?{nodes:r.skin.nodes,weights:r.skin.weights,used:r.skin.used}:null,original:r.original,prefix:r.prefix.toArray(),inverseBake:r.inverseBake.toArray(),triangles:triangles[q]}))};})};
}
export function importMachineCollision(data,assets){
 if(data?.schema!=='machine-collision-rows/v1'||assets?.schema!=='mcc-device-assets/v1')throw Error('Machine collision rows and device assets required');
 const rows=data.rows.map(d=>{
  const ranges=d.ranges.map(r=>({count:r.count,binding:{space:r.space},nodeIds:r.skin?r.skin.used:typeof r.nodeIds==='number'?Array(r.count).fill(r.nodeIds):Array.from(r.nodeIds),skin:r.skin,original:r.original,tangents:null,prefix:new T.Matrix4().fromArray(r.prefix),inverseBake:new T.Matrix4().fromArray(r.inverseBake)}));
  if(d.block){
   const placement=(assets.hinged?.placements??[]).find(p=>p.kind===d.block&&p.index===d.placement&&p.tagIndex===d.tagIndex),hinged=assets.hinged?.definitions?.[d.tagIndex]?.hinged;
   if(!placement||hinged?.schema!=='halo3-hinged-object/v1')throw Error('Hinged placement '+d.block+' '+d.placement+' unavailable');
   return {placement,asset:{nodes:hinged.nodes,bindings:hinged.bindings,routes:{}},ranges,prepared:null,block:d.block,hinged,collisionIndices:d.ranges.map(r=>r.triangles)};
  }
  const placement=(assets.machines??[]).find(p=>p.index===d.placement&&p.tagIndex===d.tagIndex),asset=assets.definitions?.[d.tagIndex]?.machineBindings;
  if(!placement||asset?.schema!=='halo3-machine-bindings/v1')throw Error('Machine placement '+d.placement+' unavailable');
  const prepared={evaluator:new NativeBodyEvaluator(asset.graph,asset.resources),pose:bindPose(asset)};
  return {placement,asset,ranges,prepared,collisionIndices:d.ranges.map(r=>r.triangles)};
 });
 return {rows,disposed:false,neverCreated:NativeMachineScene.prototype.neverCreated,collisionPositions:NativeMachineScene.prototype.collisionPositions,hingedPose:NativeMachineScene.prototype.hingedPose,nodeWorlds:NativeMachineScene.prototype.nodeWorlds,collisionTriangles:row=>row.collisionIndices};
}
