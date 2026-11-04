import * as T from './three.module.js';
import './native-particle-functions.js';
import {NativeBodyEvaluator} from './native-body-evaluator.js';
import {bindPose,skinOf,skinRange,poseNodeWorlds} from './native-machine-scene.js';
import {evaluateObjectFunction} from './native-object-functions.js';

// Native deployed-equipment presentation (halo3.dll sha256 b209d845...efb63).
// Equipment object type 0x1808B20B0: init +0x60 = 0x1803833A4, function handler
// +0xA8 = 0x180383D38, update 0x18038366E. Data: build-equipment-presentation.cjs
// (cached eqip object functions, node bindings, decoded emitting/idle clips).
const assets=new URL('./assets/',import.meta.url),f=Math.fround;
const clamp01=x=>x>0?(x<1?x:1):0;
const matrix=a=>{if(!Array.isArray(a)||a.length!==16||a.some(x=>!Number.isFinite(x)))throw Error('Invalid equipment transform');return new T.Matrix4().fromArray(a);};

export async function loadEquipmentPresentation(mapHash){
 const index=await fetch(new URL('equipment-presentation-index.json',assets)).then(r=>{if(!r.ok)throw Error('Equipment presentation index unavailable');return r.json();});
 const entry=index.maps?.[mapHash];if(!entry)return null;
 const data=await fetch(new URL(entry.file,assets)).then(r=>{if(!r.ok)throw Error('Equipment presentation unavailable: '+entry.file);return r.json();});
 if(data.schema!=='halo3-equipment-presentation/v1'||data.sourceMapHash!==mapHash)throw Error('Equipment presentation map mismatch');
 return data;
}

// Handler 0x180383D38, 'age' (string id 0x21F): game time minus object +0x170 (the
// game time stored by init 0x1803833A4, i.e. creation), times seconds per tick,
// divided by 5.0 (0x18084723C), clamped to [0,1]; active iff the value is above 0.
export function equipmentAge(ticks,rate){return clamp01(f(f(f(ticks)*f(1/rate))/f(5)));}

// Object export evaluated through 0x1803463B0/0x180346118 with the equipment 'age'
// import. Other object-type imports are not reproduced here and throw.
export function equipmentFunction(functions,exportName,ticks,rate){
 return evaluateObjectFunction(functions,exportName,{imports:new Map([['age',equipmentAge(ticks,rate)]]),gameSeconds:NaN,periodicTable:null,curve:(data,x)=>globalThis.HaloNativeFunctions.evaluateTagProperty({Function:{Data:data}},[x])}).value;
}

// Render-method animated scalar: the shader function evaluated at its object-function input.
export function shaderAnimation(parameters,name){
 const a=parameters?.animations?.find(a=>a.name===name);if(!a)return null;
 if(a.functions.length!==1)throw Error('Equipment shader animation '+name+' composition unsupported');
 const fn=a.functions[0];if(!fn.input||fn.range)throw Error('Equipment shader animation '+name+' input unsupported');
 return {input:fn.input,value:x=>globalThis.HaloNativeFunctions.evaluateTagProperty({Function:{Data:fn.data}},[x])};
}

// Init/update select 'emitting' (0x2A1) while power 0x180384078 is above 0, else 'idle'
// (0xC), in mode/class/type 'current' (0xEC). Power: activation tick +0x174 is the
// creation tick when definition charges (+0x194) are 0, otherwise NONE (power 0);
// power = clamp(1 - elapsed / ticks(duration +0x18C)) when duration > 0.001
// (0x180846968). ticks() = 0x1800F3A88: trunc(ticks per second * s +/- 0.5).
function durationTicks(seconds,rate){const x=f(f(rate)*f(seconds));return Math.trunc(f(x+(x>=0?.5:-.5)));}
export function equipmentRoute(definition,ticks,rate){
 if(definition.charges!==0||!(f(definition.duration)>f(.001)))return {label:'idle',start:0};
 const total=Math.max(1,durationTicks(definition.duration,rate));
 return ticks<total?{label:'emitting',start:0}:{label:'idle',start:total};
}
// Channel advance 0x18026B840: frame += speed (1.0, reset 0x18026AF20) * 30 (0x180847330)
// * seconds per tick. Completion is tested against frameCount-1 (0x18026B446) and the
// overshoot carries into the restarted cycle (0x18026B690, 0x18026B753).
export function equipmentFrame(frames,ticks,rate){
 const span=frames-1;if(span<=0)return 0;
 const frame=f(f(ticks)*f(30/rate));return frame%span;
}

// Prepared node animation for one definition: graph evaluator plus, per exported
// part (bindings x segments in exporter order), the node influences of its vertices.
export function prepareEquipmentAnimation(asset,parts){
 if(asset?.schema!=='halo3-machine-bindings/v1')throw Error('Equipment animation binding schema mismatch');
 for(const r of Object.values(asset.routes))if(r.type!=='Base'||r.graphIndex!==-1)throw Error('Equipment animation route unsupported: '+r.name);
 const prepared={evaluator:new NativeBodyEvaluator(asset.graph,asset.resources),pose:bindPose(asset)},bound=[];let next=0;
 for(const binding of asset.bindings){
  if(!['node-local','model-bind','model-bind-skinned'].includes(binding.space))throw Error('Unknown equipment vertex space');
  const skin=binding.space==='model-bind-skinned'?skinOf(binding,binding.vertexCount,asset):null;
  const nodeIds=skin?skin.used:binding.space==='node-local'?Array(binding.vertexCount).fill(binding.nodeIndex):binding.vertexNodes;
  if(!Array.isArray(nodeIds)||!skin&&nodeIds.length!==binding.vertexCount||nodeIds.some(i=>!Number.isInteger(i)||!asset.nodes[i]))throw Error('Invalid equipment vertex nodes');
  const unique=[...new Set(nodeIds)],slots=new Map(unique.map((node,i)=>[node,i]));
  // Binding topology is fixed. Keep one compact vertex-to-node index shared by
  // its segments, rather than a vertex-sized reference array for every frame.
  const plan={binding,skin,unique,nodeSlots:skin?null:Uint32Array.from(nodeIds,node=>slots.get(node)),perm:matrix(binding.permutationTransform)};
  for(const segment of binding.segments){const part=parts[next++];
   if(!part||part.vertexCount!==binding.vertexCount||part.indexCount!==segment.indices)throw Error('Equipment part/binding identity mismatch');
   bound.push(plan);}
 }
 if(next!==parts.length)throw Error('Equipment parts without node bindings');
 return {asset,prepared,bound,cache:new Map()};
}

// Node transforms for a route frame: perm * world[node] * (bind world^-1 unless node-local) * perm^-1,
// matching the exported vertex bake (EquipmentAssets: positions * permutation transform).
function nodeTransforms(animation,label,frame){
 const key=label+':'+frame;let entry=animation.cache.get(key);if(entry)return entry;
 const {asset,prepared}=animation,route=asset.routes[label];if(!route)throw Error('Equipment animation route '+label+' missing');
 const world=poseNodeWorlds(asset,prepared.evaluator.base(prepared.pose,route.index,frame),prepared);
 const bindings=new Map();
 entry=animation.bound.map(b=>{let out=bindings.get(b);if(out)return out;const inverse=b.perm.clone().invert();out={matrices:[],normals:[],skin:b.skin?new Map():null};
  for(const node of b.unique){const m=b.perm.clone().multiply(world[node]);if(b.binding.space!=='node-local')m.multiply(matrix(asset.nodes[node].world).invert());m.multiply(inverse);
   out.matrices.push(m);if(b.skin)out.skin.set(node,m);else out.normals.push(new T.Matrix3().getNormalMatrix(m));}
  bindings.set(b,out);return out;});
 if(animation.cache.size>=256)animation.cache.delete(animation.cache.keys().next().value);
 animation.cache.set(key,entry);return entry;
}
// Pose one instance's per-part interleaved [position, normal, uv] buffers.
export function poseEquipmentParts(animation,label,frame,sources,outputs){
 const transforms=nodeTransforms(animation,label,frame);
 for(let i=0;i<animation.bound.length;i++){const b=animation.bound[i],src=sources[i],dst=outputs[i],t=transforms[i];
  if(b.skin){skinRange({skin:b.skin,original:src,output:dst,count:b.binding.vertexCount},t.skin);for(let k=6;k<dst.length;k+=8){dst[k]=src[k];dst[k+1]=src[k+1];}continue;}
  for(let k=0;k<b.binding.vertexCount;k++){const o=k*8,slot=b.nodeSlots[k],m=t.matrices[slot],n=t.normals[slot];
   // Match Vector3's operation order and store boundaries, including its w
   // divide and sqrt-based normalization. Read this instance's current inputs
   // on every call; a cached node pose does not make vertex buffers immutable.
   const x=src[o],y=src[o+1],z=src[o+2],e=m.elements,w=1/(e[3]*x+e[7]*y+e[11]*z+e[15]);
   const X=(e[0]*x+e[4]*y+e[8]*z+e[12])*w,Y=(e[1]*x+e[5]*y+e[9]*z+e[13])*w,Z=(e[2]*x+e[6]*y+e[10]*z+e[14])*w;
   dst[o]=X;dst[o+1]=Y;dst[o+2]=Z;
   const nx=src[o+3],ny=src[o+4],nz=src[o+5],ne=n.elements,NX=ne[0]*nx+ne[3]*ny+ne[6]*nz,NY=ne[1]*nx+ne[4]*ny+ne[7]*nz,NZ=ne[2]*nx+ne[5]*ny+ne[8]*nz;
   const scale=1/(Math.sqrt(NX*NX+NY*NY+NZ*NZ)||1);
   dst[o+3]=NX*scale;dst[o+4]=NY*scale;dst[o+5]=NZ*scale;dst[o+6]=src[o+6];dst[o+7]=src[o+7];}
 }
}
