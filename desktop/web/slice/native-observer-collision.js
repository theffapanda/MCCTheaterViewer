// Halo 3 observer camera collision (halo3.dll MCC retail), applied to the dead camera command.
// observer_update 0x18017E608 runs, per user: 0x1801802B4 (focus P = command focus + look shift,
// forward/up, distance), 0x18018081C (camera F = P - forward*distance), then the collision pass
// 0x18017E8B4 on (P, F):
//  - delta = P - F normalized, distance = |P - F|; up = observer +0x150 (command up);
//  - command flag 0x400 (dead camera bts 0x216BCF: origin = ultimate parent's object origin at
//    command +0x88, 0x346B4C -> 0x345004): focus test 0x180180934 - when P is inside solid
//    (collision_test_point 0x1801FCAC0: structure BSP3D leaf lookup 0x18016A4C4 returns a solid
//    leaf, else instanced geometry of the cluster) the line origin -> P is tested and P moves to
//    the hit plus 0.05 (0x180846AA4) along normalize(origin - P) when |origin - P|^2 > 0.0025;
//  - sweep 0x180180F80: C0 = P - delta*distance (0x180180A90 without command flag 0x1000); ray
//    P -> C0 (0x1801814DC: collision_test_line, frac = result t, 1 on miss); four offset rays to
//    C0 -/+ up*s and C0 -/+ (up x delta)*s, s = 0.174*distance (0x180846BA0), i = 0..3 with sign
//    (i&2 ? +1 : -1) and vector (i&1 ? up x delta : up); the nearest strictly closer offset ray is
//    bisected 10 times toward C0 (threshold 0.1, 0x180846B30) and the distance is scaled by
//    frac = (1-w)*best + w*center with w from 0x180181269..0x1801812B4 (ported as is, including
//    the signed lo of a negative offset);
//  - camera = P - delta*distance (0x18018081C).
// Line test flags (0x180181C60 + debug-flag composer H3EK 0x1405DF00F): collision 0x809|1<<20 =
// structure, instanced geometry, front-facing surfaces, bit 20 (object filter 0x1801FC430 only);
// objects 0x2985 = vehicles, scenery, machines, crates, giants. collision_test_vector
// 0x1801FD748 turns front-facing into BSP flag 1; the BSP3D traversal 0x180256424 hits an
// empty -> solid crossing (front face) and any surface between two two-sided leaves (either
// side); invisible (2) and breakable (8) surfaces are only skipped with the ignore flags, which
// the observer does not pass. Here that is the map collision triangles (structure + instanced
// geometry, extractor collision-surfaces.bin, wound to face their plane): a triangle is hit when
// the ray meets its front face, or either face when two-sided (surface flag 1).
// Not modelled (reported by the caller): object collision (no object collision geometry in the
// viewer), water planes (0x180180E14, observer_collision_water_flags 3), the structure feature
// sweep 0x180181348 (sphere of the near-plane corner radius from the origin; feature
// construction 0x1801FE800/0x18024B8B0 not decoded), observer flags 0x10/0x2000.
const f=Math.fround;
const TWO_SIDED=1;
const OBSERVER_OFFSET_SCALE=f(0.174),OBSERVER_BISECT_THRESHOLD=f(0.1),OBSERVER_FOCUS_PULL=f(0.05),OBSERVER_FOCUS_MIN_SQUARED=f(0.0025);

// Static bounding volume hierarchy over the map collision triangles. Pure (node and browser).
export function createObserverCollisionWorld(collision){
 const {positions,indices,flags,sources}=collision,count=indices.length/3;
 if(!(count>0)||!positions||!flags||!sources)throw Error('Map collision triangles required');
 const tri=new Float32Array(count*12),bounds=new Float32Array(count*6),ids=new Uint32Array(count);
 for(let t=0;t<count;t++){
  const a=indices[t*3]*3,b=indices[t*3+1]*3,c=indices[t*3+2]*3,o=t*12;
  for(let k=0;k<3;k++){tri[o+k]=positions[a+k];tri[o+3+k]=positions[b+k]-positions[a+k];tri[o+6+k]=positions[c+k]-positions[a+k];
   bounds[t*6+k]=Math.min(positions[a+k],positions[b+k],positions[c+k]);bounds[t*6+3+k]=Math.max(positions[a+k],positions[b+k],positions[c+k]);}
  const n=[tri[o+4]*tri[o+8]-tri[o+5]*tri[o+7],tri[o+5]*tri[o+6]-tri[o+3]*tri[o+8],tri[o+3]*tri[o+7]-tri[o+4]*tri[o+6]],l=Math.hypot(...n);
  for(let k=0;k<3;k++)tri[o+9+k]=l>0?n[k]/l:0;
  ids[t]=t;
 }
 const nodes=[];
 function build(start,end){
  const box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity],cl=[Infinity,Infinity,Infinity],ch=[-Infinity,-Infinity,-Infinity];
  for(let i=start;i<end;i++){const t=ids[i];for(let a=0;a<3;a++){box[a]=Math.min(box[a],bounds[t*6+a]);box[a+3]=Math.max(box[a+3],bounds[t*6+3+a]);const m=(bounds[t*6+a]+bounds[t*6+3+a])/2;cl[a]=Math.min(cl[a],m);ch[a]=Math.max(ch[a],m);}}
  const node={box,start,end,left:null,right:null};nodes.push(node);
  if(end-start<=8)return node;
  const extent=[0,1,2].map(a=>ch[a]-cl[a]),axis=extent.indexOf(Math.max(...extent)),split=cl[axis]+extent[axis]/2;
  let mid=start;
  for(let i=start;i<end;i++){const t=ids[i];if((bounds[t*6+axis]+bounds[t*6+3+axis])/2<split){ids[i]=ids[mid];ids[mid++]=t;}}
  if(mid===start||mid===end)mid=(start+end)>>>1;
  node.left=build(start,mid);node.right=build(mid,end);return node;
 }
 const root=build(0,count);
 // Nearest t in [0, 1] along p0 -> p1 of a triangle accepted by accept(triangle, facing), where
 // facing = dot(p1 - p0, front normal) (< 0: the ray meets the front face).
 function segment(p0,p1,accept){
  const d=[p1[0]-p0[0],p1[1]-p0[1],p1[2]-p0[2]],inv=d.map(x=>1/x);
  let best=null,bestT=1;
  const stack=[root];
  while(stack.length){
   const node=stack.pop(),b=node.box;
   let t0=0,t1=bestT;
   for(let a=0;a<3&&t0<=t1;a++){
    if(d[a]===0){if(p0[a]<b[a]||p0[a]>b[a+3])t0=2;continue;}
    let u=(b[a]-p0[a])*inv[a],w=(b[a+3]-p0[a])*inv[a];if(u>w){const s=u;u=w;w=s;}
    if(u>t0)t0=u;if(w<t1)t1=w;
   }
   if(t0>t1)continue;
   if(node.left){stack.push(node.left,node.right);continue;}
   for(let i=node.start;i<node.end;i++){
    const t=ids[i],o=t*12;
    const e1x=tri[o+3],e1y=tri[o+4],e1z=tri[o+5],e2x=tri[o+6],e2y=tri[o+7],e2z=tri[o+8];
    const px=d[1]*e2z-d[2]*e2y,py=d[2]*e2x-d[0]*e2z,pz=d[0]*e2y-d[1]*e2x,det=e1x*px+e1y*py+e1z*pz;
    if(det===0)continue;
    const sx=p0[0]-tri[o],sy=p0[1]-tri[o+1],sz=p0[2]-tri[o+2],id=1/det,u=(sx*px+sy*py+sz*pz)*id;
    if(u<0||u>1)continue;
    const qx=sy*e1z-sz*e1y,qy=sz*e1x-sx*e1z,qz=sx*e1y-sy*e1x,v=(d[0]*qx+d[1]*qy+d[2]*qz)*id;
    if(v<0||u+v>1)continue;
    const tt=(e2x*qx+e2y*qy+e2z*qz)*id;
    if(tt<0||tt>bestT||best&&tt===bestT)continue;
    const facing=d[0]*tri[o+9]+d[1]*tri[o+10]+d[2]*tri[o+11];
    if(!accept(t,facing))continue;
    bestT=tt;best={t:tt,triangle:t,facing};
   }
  }
  return best;
 }
 // Unit front normal of a triangle (zero for a degenerate one).
 const normalOf=t=>t>=0&&t<count?[tri[t*12+9],tri[t*12+10],tri[t*12+11]]:null;
 return {triangleCount:count,nodeCount:nodes.length,flags,sources,segment,normalOf,localBounds:root.box};
}

// The map world plus placed objects, each object tested in its own model space: instances = [{world (a world over the object's
// local triangles, createObserverCollisionWorld), inverse (its world-to-local matrix, column-major 16), box (world AABB, 6)}].
// A placed object moving costs a new instance list (matrices), not a new hierarchy: the map's hierarchy is built once and each
// model's once per geometry (11-24: rebuilding the merged hierarchy on every moved object was 17-20% of the 3D frame's time in
// the multi-view grid, once per dead tile player's death camera per presentation).
// Equivalence with the merged world: an affine map keeps the segment parameter t, and the facing sign in model space equals
// the world facing of the merged world's triangle (mirrored transforms reverse the merged winding: (Ma)x(Mb) = det(M) M^-T (a x b)).
// Every object triangle reports as index base.triangleCount, whose flags entry is 0 (one-sided) and source objectSource.
const layeredFlags=new WeakMap();
export function createLayeredObserverWorld(base,instances,objectSource){
 const count=base.triangleCount;
 let shared=layeredFlags.get(base);
 if(!shared||shared.objectSource!==objectSource){
  const flags=new base.flags.constructor(count+1),sources=new base.sources.constructor(count+1);flags.set(base.flags);sources.set(base.sources);flags[count]=0;sources[count]=objectSource;
  shared={flags,sources,objectSource};layeredFlags.set(base,shared);
 }
 const l0=[0,0,0],l1=[0,0,0];
 const toLocal=(m,p,out)=>{out[0]=m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12];out[1]=m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13];out[2]=m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14];return out;};
 function segment(p0,p1,accept){
  let best=base.segment(p0,p1,accept),bestT=best?best.t:1;
  const objectAccept=(t,facing)=>accept(count,facing);
  for(const o of instances){
   const b=o.box;let t0=0,t1=bestT,miss=false;
   for(let a=0;a<3;a++){const d=p1[a]-p0[a];if(d===0){if(p0[a]<b[a]||p0[a]>b[a+3]){miss=true;break;}continue;}
    let u=(b[a]-p0[a])/d,w=(b[a+3]-p0[a])/d;if(u>w){const s=u;u=w;w=s;}if(u>t0)t0=u;if(w<t1)t1=w;if(t0>t1){miss=true;break;}}
   if(miss)continue;
   const hit=o.world.segment(toLocal(o.inverse,p0,l0),toLocal(o.inverse,p1,l1),objectAccept);
   if(hit&&(hit.t<bestT||!best&&hit.t<=bestT)){best={t:hit.t,triangle:count,facing:hit.facing};bestT=hit.t;}
  }
  return best;
 }
 return {triangleCount:count+instances.reduce((n,o)=>n+o.world.triangleCount,0),nodeCount:base.nodeCount,flags:shared.flags,sources:shared.sources,segment,instances:instances.length};
}

// collision_test_line with the observer flags: front faces, or either face of two-sided surfaces;
// invisible and breakable surfaces are hit.
const observerAccept=world=>(t,facing)=>facing<0||!!(world.flags[t]&TWO_SIDED)&&facing!==0;
export function observerLineTest(world,p0,p1){
 const hit=world.segment(p0,p1,observerAccept(world));
 return hit?{...hit,point:p0.map((x,k)=>x+(p1[k]-x)*hit.t)}:null;
}
// collision_test_point: BSP3D solid leaf (structure) or inside instanced geometry. Derived on the
// triangle form: the leaf containing P is solid when the nearest one-sided surface along a ray
// from P is met from behind (a BSP3D solid/empty boundary is always such a surface; two-sided
// surfaces only occur inside empty leaves). The ray runs toward the line-test origin, so a point
// with no surface between it and the origin is never moved (the native line would miss too).
export function observerPointInSolid(world,point,toward){
 const hit=world.segment(point,toward,(t,facing)=>facing!==0&&!(world.flags[t]&TWO_SIDED));
 return hit?hit.facing>0:false;
}

// 0x18009FCB8: up = L x forward, L = normalize(forward.y, -forward.x, 0) (fallback +x).
function observerUpFromForward(forward){
 let L=[forward[1],f(-forward[0]),0];const l=f(Math.sqrt(f(f(L[0]*L[0])+f(L[1]*L[1]))));
 L=l===0?[1,0,0]:[f(L[0]/l),f(L[1]/l),0];
 return [f(f(L[1]*forward[2])-f(L[2]*forward[1])),f(f(L[2]*forward[0])-f(L[0]*forward[2])),f(f(L[0]*forward[1])-f(L[1]*forward[0]))];
}

// Collision pass for a camera command (focus P, unit forward, distance, optional origin).
// Returns the collided camera position and every native step for diagnostics.
export function nativeObserverCollision(world,{focus,forward,distance,origin=null,up=observerUpFromForward(forward)}){
 const steps={};
 // 0x18018081C then 0x18017E8B4: F = P - forward*distance, delta = normalize(P - F).
 const F=focus.map((x,k)=>f(f(x)-f(f(forward[k])*f(distance))));
 let P=focus.map(f);
 const raw=P.map((x,k)=>f(x-F[k])),length=f(Math.sqrt(f(f(f(raw[0]*raw[0])+f(raw[1]*raw[1]))+f(raw[2]*raw[2]))));
 const delta=length>0?raw.map(x=>f(x/length)):forward.map(f);
 let dist=length;
 // 0x180180934: focus test.
 if(origin){
  const inSolid=observerPointInSolid(world,P,origin);
  steps.focus={inSolid,moved:false};
  if(inSolid){
   const hit=observerLineTest(world,origin,P);
   if(hit){
    const v=origin.map((x,k)=>f(x-P[k]));P=hit.point.map(f);
    const square=f(f(f(v[0]*v[0])+f(v[1]*v[1]))+f(v[2]*v[2]));
    if(square>OBSERVER_FOCUS_MIN_SQUARED){const l=f(Math.sqrt(square));if(l!==0)P=P.map((x,k)=>f(x+f(f(v[k]/l)*OBSERVER_FOCUS_PULL)));}
    steps.focus={inSolid,moved:true,triangle:hit.triangle,focus:P.slice()};
   }
  }
 }
 // 0x180180F80: sweep.
 const back=f(dist*-1),C0=P.map((x,k)=>f(x+f(delta[k]*back)));
 const ray=target=>observerLineTest(world,P,target);
 const centerHit=dist>0?ray(C0):null,center=centerHit?f(centerHit.t):1;
 const s=f(dist*OBSERVER_OFFSET_SCALE);
 const offsets=[up.map(x=>f(x*s)),[f(f(up[1]*delta[2])-f(up[2]*delta[1])),f(f(delta[0]*up[2])-f(up[0]*delta[2])),f(f(up[0]*delta[1])-f(delta[0]*up[1]))].map(x=>f(x*s))];
 const target=(v,scale)=>C0.map((x,k)=>f(f(scale*v[k])+x));
 let best=center,bestVector=null,bestSign=center;const offsetFracs=[];
 for(let i=0;i<4;i++){
  const sign=i&2?1:-1,v=offsets[i&1],hit=dist>0?ray(target(v,sign)):null;
  offsetFracs.push(hit?f(hit.t):null);
  if(hit&&best>f(hit.t)){best=f(hit.t);bestVector=v;bestSign=sign;}
 }
 let frac=center,bisection=null;
 if(bestVector){
  let lo=0,hi=bestSign,loFrac=center,hiFrac=best;
  for(let i=0;i<10;i++){
   const mid=f(f(hi+lo)*0.5),hit=ray(target(bestVector,mid)),value=hit?f(hit.t):null;
   if(hit&&f(Math.abs(f(value-hiFrac)))<OBSERVER_BISECT_THRESHOLD){hi=mid;hiFrac=value;}
   else{lo=mid;loFrac=hit?value:1;}
  }
  const loser=!(hiFrac>loFrac);let w;
  if((loser?(hi>=0?1:0):lo)===0)w=-(loser?hi:lo);else w=loser?hi:lo;
  frac=f(f(f(1-w)*best)+f(w*center));
  bisection={lo,hi,loFrac,hiFrac,weight:w};
 }
 dist=f(frac*dist);
 const position=P.map((x,k)=>f(x-f(delta[k]*dist)));
 return {position,distance:dist,requestedDistance:length,focus:P,forward:delta,up,
  steps:{...steps,center:{frac:center,triangle:centerHit?.triangle??null},offsets:offsetFracs,best:bestVector?best:null,bisection,frac}};
}
