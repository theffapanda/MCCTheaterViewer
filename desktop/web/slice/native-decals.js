import * as T from './three.module.js';
import {nativeSurfaceBasis,nativeSurfaceDirection} from './native-surface-effects.js';
import {effectEventSchedule} from './native-impact-effects.js';
import {sourceRadiance} from './scene-radiance.js';
import {updateEffectGeometry} from './dynamic-effect-geometry.js';
import {markEffectResourcesChanged} from './particle-resource-identity.js';
import {registerEffectOwner,EFFECT_KIND,EFFECT_FADE,EFFECT_CONTRACT,EFFECT_VERTEX_FLOATS} from './native-effect-meshes.js';

// Decals of recorded impact effects and scenario-placed decals (impact-dispatch.json decalSystems
// and scenarioDecals, extractor MapEffects.ExportDecalSystems/ExportScenarioDecals). Native rules:
//  * creation, tag_test decals.cpp: decal system create 0x1405EB160 builds the frame (projection
//    axis F, left = normalize(up hint x F), up = F x left), draws a rotation r*2pi (0x1413CE90C)
//    when system flag 0x1 and one LCG bit (seed & 0x80000000) each for system flags 0x2/0x4 (u/v
//    mirror), then creates EVERY definition of the system in order (0x1405EAD60): radius r =
//    lerp(radius bounds, r) (instance +0x30) and r x runtime bitmap aspect (definition +0x70,
//    instance +0x2C; the aspect is the base map's width:height, so it sizes the texture-width
//    axis), decay time and lifespan from their bounds (+0x28, +0x24), then 0x1405E9E10 picks a
//    random base-map sequence and sprite when definition flag 0x4 is set (else the whole texture).
//    r = (seed>>16) * 1/65535 (0x140FA4A98) after seed = seed*0x19660D + 0x3C6EF35F; an index draw
//    is ((seed>>16)*count)>>16. The position is moved by -0.01 * F (0x1413CE7A4).
//  * scenario decals: cluster activation 0x1405ECF10 creates each cluster's BSP runtime decals
//    through 0x1405EDF70 with the permanent flag: F = -(q*Z), up hint = -(q*X) from the placement
//    quaternion (0x14041DE60). Placements sit ~0.1 m off the surface along q*Z (the collision
//    normal at every Cyberdyne placement).
//  * shading, H3EK shaders\decal_fx.hlsl_include: sample_diffuse (palette_v = 0), sprite and
//    u/v tiles texcoord, tint_and_modulate, fade_out per blend mode and the post-lighting exposure
//    (g_exposure.x, ILLUM_EXPOSURE for additive / add_src_times_srcalpha, none for multiplies).
// Approximations (state.approximations):
//  * the LCG seed: the effect RNG is not in the film, so it comes from the record key like the
//    impact particles (C2 fallback); scenario decals seed from their BSP placement index;
//  * scenario decals: cluster activation is not modelled (every cluster's decals exist), they are
//    not aged, and the clip box is centred where a ray from the placement along F meets the map
//    collision (within 1 m), keeping only 0.07 m in front of that hit (native gathers surfaces
//    with a ray along F; its surface walk is untraced);
//  * fade: the age fade is native (decalFade); the per-system factor 0x1405EC6B0 that multiplies
//    it is untraced and stood in for by a linear fade over the system distance fade range;
//  * surfaces: the native walk (0x1405E7D10 / 0x1405E8180 / 0x1405E8E80 / 0x1405EC8A0, ported in
//    unfoldDecalTriangles) runs over the collision BSP's convex surfaces and their edges; here it
//    runs over the map collision triangles, coplanar triangles standing for one surface, so the
//    order surfaces are reached in can differ. Not applied: the neighbour surface flag mask 0x3B,
//    system flag 0x20 (neighbour of the same collision material), seams between BSPs, and the
//    128-surface cap counts these stand-in surfaces. The facing side comes from the hit triangle
//    because the collision winding is not trusted. Texture u runs along left and the texture top
//    towards -up; Cyberdyne's signs (q*X = world up) then read upright and unmirrored;
//  * pre-lighting multiply / double multiply decals multiply the lit result (native multiplies the
//    albedo buffer, leaving specular and the buffer encoding out of this);
//  * pre-lighting alpha blend / premultiplied decals replace albedo before the lighting pass, so
//    native shows light * decal colour. Here each decal is lit by one constant: the static
//    lightmap SH where its centre meets the map (halo3-playback-probes.js sampleSurface, the
//    object-probe static query) evaluated for the decal normal by the native diffuse SH
//    evaluation 0x26ad1c (Halo3Probes.evaluateDiffuse), then blended after lighting. Per-pixel
//    lightmap variation, the surface material's diffuse coefficient and the specular that native
//    keeps under the decal are not reproduced;
//  * max overlapping, overlapping threshold, restrict-to-single-material, bump and specular.
// Unsupported (skipped, counted in state.unsupported): pre-lighting additive decals,
// change-colour, emblem and vector albedo, unlisted blend modes, object (type 6) impacts and the
// untraced gravity location.
const f=Math.fround,BLEND=['opaque','additive','multiply','alpha_blend','double_multiply','maximum','multiply_add','add_src_times_dstalpha','add_src_times_srcalpha','inv_alpha_blend','pre_multiplied_alpha'];
const APPROXIMATIONS=Object.freeze(['decal-lcg-seed-from-record-key','scenario-decal-seed-from-placement','scenario-cluster-activation-not-modelled','scenario-decals-not-aged','scenario-decal-surface-by-ray','scenario-atlas-small-mips','system-fade-factor-untraced','distance-fade-linear-untraced','decal-surfaces-from-collision-triangles','decal-surface-flags-and-material-not-applied','pre-lighting-multiply-after-lighting','pre-lighting-albedo-lit-by-surface-probe','overlap-limits-not-applied','bump-and-specular-ignored']);
function seedOf(key){let x=2166136261;for(const c of key){x^=c.charCodeAt(0);x=Math.imul(x,16777619);}return x>>>0;}
function decalLcg(seed){let s=seed>>>0;const step=()=>(s=(Math.imul(s,0x19660D)+0x3C6EF35F)>>>0);
 return {real:()=>f(f(step()>>>16)*f(1.5259021893143654e-5)),index:count=>Math.floor(((step()>>>16)*count)/65536),bit:()=>(step()&0x80000000)!==0};}
const lerp=(r,[a,b])=>f(f(f(b-a)*r)+a);
// Native draw order of one decal system creation (see header): system rotation and mirrors,
// then every definition in order, including definitions the viewer cannot draw.
function decalSystemCreation(system,seed){
 const rng=decalLcg(seed),flags=system.flags;
 const rotation=(flags&1)?f(rng.real()*f(6.2831854820251465)):0;
 const mirrorU=(flags&2)?rng.bit():false,mirrorV=(flags&4)?rng.bit():false;
 const definitions=system.decals.map(definition=>{
  const radius=lerp(rng.real(),definition.radius),decay=lerp(rng.real(),definition.decayTime),lifespan=lerp(rng.real(),definition.lifespan);
  let sprite={left:0,top:0,width:1,height:1};
  const sequences=definition.baseMap?.sequences??[];
  if((definition.flags&4)&&sequences.length){const sequence=sequences[rng.index(sequences.length)];if(sequence.sprites.length){const s=sequence.sprites[rng.index(sequence.sprites.length)];sprite={left:s.left,top:s.top,width:f(s.right-s.left),height:f(s.bottom-s.top)};}}
  return {radius,widthRadius:f(radius*definition.bitmapAspect),decay,lifespan,sprite};
 });
 return {rotation,mirrorU,mirrorV,definitions};
}
// Age fade. tag_test 0x1405EC2A0 adds the update time to the instance age (+0x20) and retires
// the decal once age > lifespan (+0x24). With decal_fade on (0x14169F954, default 1) the draw
// fade is clamp((lifespan - age) / decay, 0, 1) (decay +0x28; 0x1405EE77F, 0x1405EF17D), so a
// decal fades out over the last `decay` seconds of its lifespan.
export function decalFade(age,lifespan,decay){if(age<0||age>lifespan)return 0;return decay>0?Math.min(1,Math.max(0,(lifespan-age)/decay)):1;}
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
// Rows q*X, q*Y, q*Z of a quaternion [i, j, k, w] (tag_test 0x14041DE60).
function quaternionRows([x,y,z,w]){const n=x*x+y*y+z*z+w*w,s=n>0?2/n:0;
 return [[1-s*(y*y+z*z),s*(x*y+w*z),s*(x*z-w*y)],[s*(x*y-w*z),1-s*(x*x+z*z),s*(y*z+w*x)],[s*(x*z+w*y),s*(y*z-w*x),1-s*(x*x+y*y)]];}
// Scenario placement -> [F, left, up] as decal system create builds it from F = -(q*Z), up hint -(q*X).
function scenarioDecalFrame(rotation){
 const [X,,Z]=quaternionRows(rotation),n=Z.map(v=>-v),hint=X.map(v=>-v),l=cross(hint,n),length=Math.hypot(...l);
 if(!(length>0))return null;const left=l.map(v=>v/length);return [n,left,cross(n,left)];
}
// Native finds decal surfaces with a collision ray along F from the position (0x1405EA030 ->
// 0x1405EFB20), so nothing on the projector side of the hit surface is a candidate. Scenario
// decals (F into the surface) clip their box 0.06 m before its centre, which sits 0.01 m in
// front of the hit (approximate).
const SCENARIO_SURFACE_REACH=1,SCENARIO_NEAR_DEPTH=.06;
const scratch=new T.Triangle(),scratchPoint=new T.Vector3(),scratchClosest=new T.Vector3();
function pointTriangleDistance(p,a,b,c){scratch.a.fromArray(a);scratch.b.fromArray(b);scratch.c.fromArray(c);scratchPoint.fromArray(p);return scratch.closestPointToPoint(scratchPoint,scratchClosest).distanceTo(scratchPoint);}
// One surface's projection from its parent's (halo3_tag_test.exe 0x1405E8E80). P = {F, L, U, O}: the projection axis, the
// texture axes and the origin; S = {N, Q, E}: the surface normal (facing the projector), a pivot on the surface and a unit axis
// through it. d = -(F . N): below cos(cull angle) the surface gets no decal (null). Below cos(clamp angle) the projection is
// clamped to that angle: F' = -cos(clamp) N + (F . E) E + sign(F . (N x E)) sqrt(1 - |...|^2) (N x E), and the whole frame,
// origin included, turns about the axis E through Q by the rotation that takes F to F' (0x14041FF20 builds it from the sine
// and cosine, 0x14041F5E0 applies it). Otherwise the parent's projection is kept as it is.
export function clampDecalProjection(P,S,cosCull,cosClamp){
 const d=-dot(P.F,S.N);
 if(cosCull>d)return null;
 if(!(cosClamp>d))return {F:P.F,L:P.L,U:P.U,O:P.O,clamped:false};
 const fe=dot(P.F,S.E),A=[0,1,2].map(i=>-cosClamp*S.N[i]+fe*S.E[i]),W=cross(S.N,S.E),sigma=dot(P.F,W)>=0?1:-1;
 const r=Math.sqrt(1-Math.min(1,Math.max(0,dot(A,A)))),F2=[0,1,2].map(i=>A[i]+sigma*r*W[i]);
 const C=cross(S.E,P.F),D=cross(S.E,F2),cc=dot(C,C);
 if(!(cc>0))return {F:P.F,L:P.L,U:P.U,O:P.O,clamped:false};
 const cos=dot(D,C)/cc,sinMagnitude=Math.sqrt(1-Math.min(1,Math.max(0,cos*cos)));
 const turn=(x,sin)=>{const kx=cross(S.E,x),kd=dot(S.E,x)*(1-cos);return [x[0]*cos+kx[0]*sin+S.E[0]*kd,x[1]*cos+kx[1]*sin+S.E[1]*kd,x[2]*cos+kx[2]*sin+S.E[2]*kd];};
 // Native passes sine = -sign x magnitude; the sign that takes F to F' is the one kept (the matrix convention of 0x14041FF20
 // is not read out separately, the result it must produce is).
 let sin=-sigma*sinMagnitude;const miss=s=>{const t=turn(P.F,s);return Math.hypot(t[0]-F2[0],t[1]-F2[1],t[2]-F2[2]);};
 if(miss(-sin)<miss(sin))sin=-sin;
 const O=turn(sub(P.O,S.Q),sin);
 return {F:turn(P.F,sin),L:turn(P.L,sin),U:turn(P.U,sin),O:[O[0]+S.Q[0],O[1]+S.Q[1],O[2]+S.Q[2]],clamped:true};
}
// Whether a surface edge reaches into the decal square (0x1405E8180, 0x1405E89A2..0x1405E8ACB): a, b = the edge's ends in the
// parent's texture space centred on 0 (the square is |u|, |v| < 0.5). The point of the edge taken is where u = -v when the
// edge's du dv >= 0, else where u = v, held to the edge; the edge counts when max(|u|, |v|) there is below 0.5.
export function decalEdgeReach(a,b){
 const du=b[0]-a[0],dv=b[1]-a[1];let t=0;
 if(dv*dv+du*du>0)t=dv*du>=0?-(a[1]+a[0])/(dv+du):-(a[1]-a[0])/(dv-du);
 t=1>Math.max(t,0)?(t>0?t:0):1;
 return Math.max(Math.abs((1-t)*a[0]+b[0]*t),Math.abs((1-t)*a[1]+b[1]*t));
}
// Decal geometry over the map's collision triangles, as c_decal_system builds it over collision surfaces (0x1405E7D10 ->
// 0x1405E8180): the surface the decal hit takes the creation frame (clamped about F x N through the hit point), then the walk
// crosses every surface edge that reaches into the decal square to the surface on its other side, which takes its parent's
// projection clamped about that edge (pivot = the edge's first vertex), or nothing past the cull angle. Each surface is
// textured by its own projection: u = (p - O) . L / (2 hu) + 0.5, v = (p - O) . U / (2 hv) + 0.5, and clipped to the square.
// axes = [u, v, F] (unit), half = [hu, hv]. The hit triangle (closest to hit) sets which winding faces the projector, because
// the collision winding is not trusted. A surface here is a set of coplanar triangles (native: one convex collision surface),
// reached once; coplanarOnly = system flag 0x10 (a neighbour must have the parent's normal within 0.0001 per component).
// triangles: [[a, b, c], ...], or the flat {data, count} of a map query (9 numbers a triangle). Vertices, edges and planes are
// matched by their quantised values through integer hash tables (12-13: text keys were 70% of a seek's longest frame).
const DECAL_SURFACE_LIMIT=128,DECAL_EDGE_QUANTUM=1e4,DECAL_PLANE_QUANTUM=1e3;
// Interns tuples of whole numbers: id(a, b, c, d) = the tuple's index in order of first use.
class TupleTable{
 constructor(){this.mask=1023;this.slots=new Int32Array(1024);this.keys=new Int32Array(2048);this.size=0;}
 clear(){this.slots.fill(0);this.size=0;}
 slot(a,b,c,d){let h=Math.imul(a,0x9E3779B1)^Math.imul(b,0x85EBCA77)^Math.imul(c,0xC2B2AE3D)^Math.imul(d,0x27D4EB2F);h^=h>>>15;h=Math.imul(h,0x2C1B3C6D);return (h^h>>>13)&this.mask;}
 id(a,b,c,d){
  const K=this.keys;let at=this.slot(a,b,c,d),n;
  while(n=this.slots[at]){const o=(n-1)*4;if(K[o]===a&&K[o+1]===b&&K[o+2]===c&&K[o+3]===d)return n-1;at=at+1&this.mask;}
  const index=this.size++,o=index*4;
  if(o+4>this.keys.length){const grown=new Int32Array(this.keys.length*2);grown.set(this.keys);this.keys=grown;}
  this.keys[o]=a;this.keys[o+1]=b;this.keys[o+2]=c;this.keys[o+3]=d;this.slots[at]=index+1;
  if(this.size*2>this.slots.length){this.slots=new Int32Array(this.slots.length*2);this.mask=this.slots.length-1;
   for(let i=0;i<this.size;i++){const k=i*4;let s=this.slot(this.keys[k],this.keys[k+1],this.keys[k+2],this.keys[k+3]);while(this.slots[s])s=s+1&this.mask;this.slots[s]=i+1;}}
  return index;
 }
}
const decalVertices=new TupleTable(),decalPlanes=new TupleTable(),decalEdges=new TupleTable();
const PREPARE_MS=1,PREPARE_LIMIT=6144;
export function unfoldDecalTriangles(triangles,center,axes,half,cosCull,cosClamp,hit=center,{coplanarOnly=false}={}){
 const [u,v,F]=axes,positions=[],uvs=[],tris=[],flat=triangles.data??null,total=flat?triangles.count:triangles.length;
 let hitIndex=-1,nearest=Infinity;
 for(let index=0;index<total;index++){let a,b,c;
  if(flat){const o=index*9;a=[flat[o],flat[o+1],flat[o+2]];b=[flat[o+3],flat[o+4],flat[o+5]];c=[flat[o+6],flat[o+7],flat[o+8]];}else [a,b,c]=triangles[index];
  const tn=cross(sub(b,a),sub(c,a)),l=Math.hypot(tn[0],tn[1],tn[2]);if(!(l>0))continue;
  tris.push({p:[a,b,c],N:[tn[0]/l,tn[1]/l,tn[2]/l],keys:null,plane:null});
  // Nearest triangle to the hit; one whose box is already farther than the nearest found cannot be it.
  let gap=0;for(let k=0;k<3;k++){const low=Math.min(a[k],b[k],c[k])-hit[k],high=hit[k]-Math.max(a[k],b[k],c[k]),g=low>high?low:high;if(g>gap)gap=g;}
  if(gap>nearest+1e-6)continue;
  const d=pointTriangleDistance(hit,a,b,c);if(d<nearest){nearest=d;hitIndex=tris.length-1;}}
 const result={positions,uvs,hitDistance:nearest,surfaces:0,clamped:0};
 if(hitIndex<0)return result;
 const side=Math.sign(dot(tris[hitIndex].N,F))||1,q=x=>Math.round(x*DECAL_EDGE_QUANTUM)|0,r=x=>Math.round(x*DECAL_PLANE_QUANTUM)|0;
 decalVertices.clear();decalPlanes.clear();decalEdges.clear();
 const planes=[],edges=[],edgeOf=(a,b)=>a<b?decalEdges.id(a,b,0,0):decalEdges.id(b,a,0,0);
 for(let i=0;i<tris.length;i++){const t=tris[i],N=t.N;
  N[0]*=-side;N[1]*=-side;N[2]*=-side;
  const k=t.keys=[0,0,0];for(let e=0;e<3;e++){const p=t.p[e];k[e]=decalVertices.id(q(p[0]),q(p[1]),q(p[2]),0);}
  const id=decalPlanes.id(r(N[0]),r(N[1]),r(N[2]),r(dot(N,t.p[0])));
  const plane=planes[id]??={triangles:[],projection:null};plane.triangles.push(i);t.plane=plane;
  for(let e=0;e<3;e++)(edges[edgeOf(k[e],k[(e+1)%3])]??=[]).push(i);}
 const first=tris[hitIndex];let axis=cross(F,first.N),length=Math.hypot(...axis);
 if(!(length>1e-6)){axis=cross(v,first.N);length=Math.hypot(...axis);}
 if(!(length>0))return result;
 first.plane.projection=clampDecalProjection({F,L:u,U:v,O:center},{N:first.N,Q:hit,E:[axis[0]/length,axis[1]/length,axis[2]/length]},cosCull,cosClamp);
 if(!first.plane.projection)return result;
 const queue=[first.plane];
 for(let at=0;at<queue.length;at++){
  const plane=queue[at],P=plane.projection;if(P.clamped)result.clamped++;
  const local=p=>{const d=sub(p,P.O);return [dot(d,P.L)/(2*half[0]),dot(d,P.U)/(2*half[1])];};
  for(const index of plane.triangles){const t=tris[index];
   for(let e=0;e<3;e++){
    const A=t.p[e],B=t.p[(e+1)%3];if(!(.5>decalEdgeReach(local(A),local(B))))continue;
    const a=t.keys[e],b=t.keys[(e+1)%3];
    for(const other of edges[edgeOf(a,b)]){
     const o=tris[other];if(o.plane===plane||o.plane.projection||queue.length>=DECAL_SURFACE_LIMIT)continue;
     if(coplanarOnly&&[0,1,2].some(k=>!(1e-4>Math.abs(o.N[k]-t.N[k]))))continue;
     const E=sub(B,A),el=Math.hypot(...E);if(!(el>0))continue;
     const next=clampDecalProjection(P,{N:o.N,Q:A,E:[E[0]/el,E[1]/el,E[2]/el]},cosCull,cosClamp);if(!next)continue;
     o.plane.projection=next;queue.push(o.plane);}}}
 }
 result.surfaces=queue.length;
 const clip=(poly,axis,sign,limit)=>{const out=[];for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length],da=sign*a[axis]-limit,db=sign*b[axis]-limit;
  if(da<=0)out.push(a);if((da<=0)!==(db<=0)){const t=da/(da-db);out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t]);}}return out;};
 for(const plane of queue){const P=plane.projection;
  for(const index of plane.triangles){
   let poly=tris[index].p.map(p=>{const d=sub(p,P.O);return [dot(d,P.L),dot(d,P.U),dot(d,P.F)];});
   for(let axis=0;axis<2&&poly.length>=3;axis++){poly=clip(poly,axis,1,half[axis]);if(poly.length>=3)poly=clip(poly,axis,-1,half[axis]);}
   if(poly.length<3)continue;
   for(let i=1;i+1<poly.length;i++)for(const p of [poly[0],poly[i],poly[i+1]]){
    positions.push(P.O[0]+P.L[0]*p[0]+P.U[0]*p[1]+P.F[0]*p[2],P.O[1]+P.L[1]*p[0]+P.U[1]*p[1]+P.F[1]*p[2],P.O[2]+P.L[2]*p[0]+P.U[2]*p[1]+P.F[2]*p[2]);
    uvs.push(p[0]/half[0]*.5+.5,p[1]/half[1]*.5+.5);}
  }}
 return result;
}
// decal_fx blend mode -> blend factors, fade_out rule and exposure contract; null = unsupported.
function decalBlendProfile(mode,pass){
 const name=BLEND[mode];
 // Native multiplies the albedo buffer before lighting: applied to the lit result (approximate).
 if(name==='multiply'&&pass!==2)return {name,contract:'multiplicative',src:T.DstColorFactor,dst:T.ZeroFactor,fade:'toward-one'};
 if(name==='double_multiply'&&pass!==2)return {name,contract:'multiplicative',src:T.DstColorFactor,dst:T.SrcColorFactor,fade:'toward-half'};
 // Albedo-replacing pre-lighting decals, lit by the surface probe (approximate, see header).
 if(pass===0&&name==='alpha_blend')return {name,contract:'surface',src:T.SrcAlphaFactor,dst:T.OneMinusSrcAlphaFactor,fade:'alpha',lit:true};
 if(pass===0&&name==='pre_multiplied_alpha')return {name,contract:'surface',src:T.OneFactor,dst:T.OneMinusSrcAlphaFactor,fade:'premultiplied',lit:true};
 if(pass!==1)return null;
 if(name==='additive')return {name,contract:'emissive',src:T.OneFactor,dst:T.OneFactor,fade:'scale'};
 if(name==='add_src_times_srcalpha')return {name,contract:'emissive',src:T.SrcAlphaFactor,dst:T.OneFactor,fade:'alpha'};
 if(name==='alpha_blend')return {name,contract:'surface',src:T.SrcAlphaFactor,dst:T.OneMinusSrcAlphaFactor,fade:'alpha'};
 if(name==='pre_multiplied_alpha')return {name,contract:'surface',src:T.OneFactor,dst:T.OneMinusSrcAlphaFactor,fade:'premultiplied'};
 return null;
}
// sample_diffuse for diffuse_only, palettized, palettized_plus_alpha, diffuse_plus_alpha.
const ALBEDO_GLSL=['vec4 decalTexel=texture2D(map,vMapUv);',
 'vec4 decalTexel=texture2D(decalPalette,vec2(texture2D(map,vMapUv).x,0.));',
 'vec4 decalTexel=vec4(texture2D(decalPalette,vec2(texture2D(map,vMapUv).x,0.)).rgb,texture2D(decalAlpha,vMapUv).a);',
 'vec4 decalTexel=vec4(texture2D(map,vMapUv).rgb,texture2D(decalAlpha,vMapUv).a);'];
// fade_out: alpha is faded for every src-alpha mode; premultiplied multiplies by the faded alpha, then fade again.
const FADE_GLSL={'toward-one':'diffuseColor.rgb=mix(vec3(1.),diffuseColor.rgb,vDecalFade);','toward-half':'diffuseColor.rgb=mix(vec3(.5),diffuseColor.rgb,vDecalFade);',
 scale:'diffuseColor.rgb*=vDecalFade;',alpha:'diffuseColor.a*=vDecalFade;',premultiplied:'diffuseColor.a*=vDecalFade;diffuseColor.rgb*=diffuseColor.a;diffuseColor.rgb*=vDecalFade;'};
function decalMaterial(system,definition,profile,textures){
 const albedo=definition.options[0],tinting=definition.options[5]??0;
 const uniforms={decalAlpha:{value:textures.alpha??null},decalPalette:{value:textures.palette??null},decalTint:{value:new T.Vector3(...(tinting&&definition.tintColor?definition.tintColor.slice(0,3):[1,1,1]))},
  decalIntensity:{value:tinting?definition.intensity??1:1},decalModulation:{value:tinting===3?1:tinting===2?definition.modulationFactor??0:0},decalDistanceFade:{value:new T.Vector2(...system.distanceFadeRange)}};
 const material=new T.MeshBasicMaterial({map:textures.base,transparent:true,depthWrite:false,depthTest:true,side:T.DoubleSide,forceSinglePass:true,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-4,toneMapped:false,
  blending:T.CustomBlending,blendEquation:T.AddEquation,blendSrc:profile.src,blendDst:profile.dst,blendEquationAlpha:T.AddEquation,blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor});
 material.name='native-decal:'+system.path+':'+definition.name;
 material.onBeforeCompile=shader=>{Object.assign(shader.uniforms,uniforms);
  shader.vertexShader='attribute float decalFade;attribute vec3 decalCenter,decalLight;uniform vec2 decalDistanceFade;varying float vDecalFade;varying vec3 vDecalLight;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n'+
   'float decalDistance=distance((modelMatrix*vec4(decalCenter,1.)).xyz,cameraPosition);\nvDecalFade=decalFade*(decalDistanceFade.y>decalDistanceFade.x?1.-clamp((decalDistance-decalDistanceFade.x)/(decalDistanceFade.y-decalDistanceFade.x),0.,1.):1.);vDecalLight=decalLight;');
  shader.fragmentShader=(albedo===1||albedo===2?'uniform sampler2D decalPalette;\n':'')+(albedo===2||albedo===3?'uniform sampler2D decalAlpha;\n':'')+'uniform vec3 decalTint;uniform float decalIntensity,decalModulation;varying float vDecalFade;varying vec3 vDecalLight;\n'+
   shader.fragmentShader.replace('#include <map_fragment>',ALBEDO_GLSL[albedo]+'\ndiffuseColor*=decalTexel;\n'+
    (tinting?'{float Y=0.57735026*length(diffuseColor.rgb);diffuseColor.rgb*=mix(decalTint,vec3(1.),decalModulation*Y)*decalIntensity;}\n':'')+
    // Pre-lighting albedo: the lighting pass multiplies it by the surface's diffuse light.
    (profile.lit?'diffuseColor.rgb*=vDecalLight;\n':'')+FADE_GLSL[profile.fade]);};
 material.customProgramCacheKey=()=>'native-decal-v2:'+albedo+':'+profile.fade+':'+(tinting?1:0)+':'+(profile.lit?1:0);
 material.userData.nativeDecal={system:system.tagIndex,definition:definition.name,blend:profile.name};
 // The host's reading (native-effect-meshes.js): decal_fx albedo / tint / lit / fade_out, the profile's contract and factors,
 // alpha kept (ZERO / ONE), polygon offset -1 / -4, drawn before the transparents (renderOrder -1).
 material.userData.nativeEffect={kind:EFFECT_KIND.decal,albedo,base:textures.base,palette:textures.palette??null,alpha:textures.alpha??null,blackPoint:false,tinting:!!tinting,lit:!!profile.lit,fadeMode:EFFECT_FADE[profile.fade]??0,contract:EFFECT_CONTRACT[profile.contract]??0,premultiplied:false,side:2,twoPass:false,polygonOffset:true,src:profile.src,dst:profile.dst,srcAlpha:T.ZeroFactor,dstAlpha:T.OneFactor,tint:uniforms.decalTint.value.toArray(),intensity:uniforms.decalIntensity.value,modulation:uniforms.decalModulation.value,distanceFade:[...system.distanceFadeRange].slice(0,2),renderOrder:-1};
 return sourceRadiance(material,profile.contract);
}
const ATTRIBUTES=[['position',3],['uv',2],['decalFade',1],['decalCenter',3],['decalLight',3]];
// Scenario decals draw from a few atlas pages instead of one draw per material (draw count, not
// a native rule). Definitions with albedo 0, no tinting and no tiling that share blend profile
// and texture view are packed into 2048-wide pages: texels copied unchanged, 16 px gutters filled
// from the tile's own edge region, tile origins on 64 px so mip levels 0-6 equal the tile's own
// (smaller levels mix gutter texels). The tile rectangle and the system's distance fade range
// become vertex attributes and the shader clamps half a texel inside the tile, as the tile's
// clamp-to-edge sampler did at level 0.
const ATLAS_SIZE=2048,ATLAS_GUTTER=16,ATLAS_ALIGN=64,ATLAS_ATTRIBUTES=[...ATTRIBUTES,['decalTile',4],['decalFadeRange',2]];
const geometryDecals=new WeakMap();
// Created decals are immutable. While the ordered set is unchanged, only age fade
// changes: retain the clipped surface, UVs, lighting and bounds on CPU and GPU.
export function updateDecalGeometry(geometry,list,atlas=false){
 const previous=geometryDecals.get(geometry);
 if(previous&&previous.atlas===atlas&&previous.decals.length===list.length&&list.every(([d],i)=>d===previous.decals[i])){
  const attribute=geometry.getAttribute('decalFade');let at=0;
  for(const [d,fade]of list){const end=at+d.positions.length/3;attribute.array.fill(fade,at,end);at=end;}
  attribute.clearUpdateRanges();attribute.addUpdateRange(0,at);attribute.needsUpdate=true;
  return;
 }
 const attributes=atlas?ATLAS_ATTRIBUTES:ATTRIBUTES;let count=0;for(const [d]of list)count+=d.positions.length/3;
 const out=attributes.map(([,size])=>new Float32Array(count*size));let at=0;
 for(const [d,fade]of list){const n=d.positions.length/3;out[0].set(d.positions,at*3);out[1].set(d.uvs,at*2);out[2].fill(fade,at,at+n);
  for(let k=0;k<n;k++){out[3].set(d.center,(at+k)*3);out[4].set(d.light,(at+k)*3);if(atlas){out[5].set(d.atlas.tile,(at+k)*4);out[6].set(d.atlas.fadeRange,(at+k)*2);}}at+=n;}
 updateEffectGeometry(geometry,attributes.map(([name,size],j)=>[name,out[j],size]));
 geometryDecals.set(geometry,{atlas,decals:list.map(([d])=>d)});
}
function decalAtlasMaterial(key,profile,texture){
 const uniforms={decalAtlasHalfTexel:{value:new T.Vector2(.5/texture.image.width,.5/texture.image.height)}};
 const material=new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,depthTest:true,side:T.DoubleSide,forceSinglePass:true,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-4,toneMapped:false,
  blending:T.CustomBlending,blendEquation:T.AddEquation,blendSrc:profile.src,blendDst:profile.dst,blendEquationAlpha:T.AddEquation,blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor});
 material.name='native-decal-atlas:'+key;
 material.onBeforeCompile=shader=>{Object.assign(shader.uniforms,uniforms);
  shader.vertexShader='attribute float decalFade;attribute vec3 decalCenter,decalLight;attribute vec4 decalTile;attribute vec2 decalFadeRange;varying float vDecalFade;varying vec3 vDecalLight;varying vec4 vDecalTile;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n'+
   'float decalDistance=distance((modelMatrix*vec4(decalCenter,1.)).xyz,cameraPosition);\nvDecalFade=decalFade*(decalFadeRange.y>decalFadeRange.x?1.-clamp((decalDistance-decalFadeRange.x)/(decalFadeRange.y-decalFadeRange.x),0.,1.):1.);vDecalLight=decalLight;vDecalTile=decalTile;');
  shader.fragmentShader='uniform vec2 decalAtlasHalfTexel;varying float vDecalFade;varying vec3 vDecalLight;varying vec4 vDecalTile;\n'+shader.fragmentShader.replace('#include <map_fragment>',
   'vec4 decalTexel=texture2D(map,clamp(vDecalTile.xy+clamp(vMapUv,0.,1.)*vDecalTile.zw,vDecalTile.xy+decalAtlasHalfTexel,vDecalTile.xy+vDecalTile.zw-decalAtlasHalfTexel));\ndiffuseColor*=decalTexel;\n'+
   (profile.lit?'diffuseColor.rgb*=vDecalLight;\n':'')+FADE_GLSL[profile.fade]);};
 material.customProgramCacheKey=()=>'native-decal-atlas-v1:'+profile.fade+':'+(profile.lit?1:0);
 material.userData.nativeDecal={atlas:key,blend:profile.name};
 return sourceRadiance(material,profile.contract);
}
// Atlas pages for the scenario's decal definitions -> {pages:[{key,texture,profile}], tiles: Map
// definition batch key -> {batch, tile:[u0,v0,du,dv], fadeRange}}.
function buildDecalAtlases(renderer,dispatch,loaded,unsupported){
 const used=new Set((dispatch.scenarioDecals?.placements??[]).map(p=>p.system)),groups=new Map(),pages=[],tiles=new Map();
 if(!renderer?.copyTextureToTexture||!used.size)return {pages,tiles};
 for(const system of dispatch.decalSystems){if(!used.has(system.tagIndex))continue;
  system.decals.forEach((d,index)=>{
   if(unsupported(d)||d.options[0]!==0||(d.options[5]??0)!==0||(d.uTiles??1)!==1||(d.vTiles??1)!==1)return;
   const texture=loaded.get(d.baseMap.file),image=texture?.image;
   if(!(image?.width>0&&image?.height>0)||image.width+2*ATLAS_GUTTER>ATLAS_SIZE||image.height+2*ATLAS_GUTTER>ATLAS_SIZE)return;
   const profile=decalBlendProfile(d.options[1],d.options[2]),key=profile.name+'/'+d.options[2]+'/'+texture.colorSpace;
   let g=groups.get(key);if(!g)groups.set(key,g={key,profile,colorSpace:texture.colorSpace,files:new Map(),definitions:[]});
   g.files.set(d.baseMap.file,image);g.definitions.push([system.tagIndex+':'+index,d.baseMap.file,system.distanceFadeRange]);
  });}
 const align=(v,a)=>Math.ceil(v/a)*a,gl=renderer.getContext?.();
 // Three's own uploads of these textures use no colour space conversion (same primaries).
 if(gl)gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
 for(const g of groups.values()){
  // Shelf packing, tallest first; tile origins on ATLAS_ALIGN with ATLAS_GUTTER around each.
  const shelves=[],placed=new Map();let page=null;
  for(const [file,image] of [...g.files].sort((a,b)=>b[1].height-a[1].height||b[1].width-a[1].width)){
   let x=page?align(page.x+ATLAS_GUTTER,ATLAS_ALIGN):0;
   if(page&&x+image.width+ATLAS_GUTTER>ATLAS_SIZE){page.y=page.bottom;page.x=0;x=align(ATLAS_GUTTER,ATLAS_ALIGN);}
   let y=page?align(page.y+ATLAS_GUTTER,ATLAS_ALIGN):0;
   if(!page||y+image.height+ATLAS_GUTTER>ATLAS_SIZE){page={index:shelves.length,x:0,y:0,bottom:0,items:[]};shelves.push(page);x=y=align(ATLAS_GUTTER,ATLAS_ALIGN);}
   const item={image,x,y};page.items.push(item);placed.set(file,[page,item]);page.x=x+image.width+ATLAS_GUTTER;page.bottom=Math.max(page.bottom,y+image.height+ATLAS_GUTTER);
  }
  for(const page of shelves){
   const width=ATLAS_SIZE,height=align(page.bottom,8),texture=new T.DataTexture(new Uint8Array(width*height*4),width,height,T.RGBAFormat,T.UnsignedByteType);
   texture.colorSpace=g.colorSpace;texture.flipY=false;texture.premultiplyAlpha=false;texture.unpackAlignment=4;texture.wrapS=texture.wrapT=T.ClampToEdgeWrapping;
   texture.magFilter=T.LinearFilter;texture.minFilter=T.LinearMipmapLinearFilter;texture.generateMipmaps=true;texture.needsUpdate=true;
   renderer.initTexture(texture);texture.generateMipmaps=false;
   const position=new T.Vector2(),g8=ATLAS_GUTTER,copies=[[-g8,-g8],[0,-g8],[g8,-g8],[-g8,0],[g8,0],[-g8,g8],[0,g8],[g8,g8],[0,0]];
   page.items.forEach((item,i)=>copies.forEach(([dx,dy],k)=>{
    // Each copy is a fresh texture of the decoded image, so the texels go through texSubImage2D unchanged.
    const source=new T.Texture(item.image);source.flipY=false;source.premultiplyAlpha=false;
    texture.generateMipmaps=i===page.items.length-1&&k===copies.length-1;
    renderer.copyTextureToTexture(source,texture,null,position.set(item.x+dx,item.y+dy));source.dispose();
   }));
   texture.generateMipmaps=true;
   const key='atlas:'+g.key+':'+page.index;pages.push({key,texture,profile:g.profile});page.key=key;page.width=width;page.height=height;
  }
  for(const [definition,file,fadeRange] of g.definitions){const [page,item]=placed.get(file);
   tiles.set(definition,{batch:page.key,tile:[item.x/page.width,item.y/page.height,item.image.width/page.width,item.image.height/page.height],fadeRange:fadeRange.slice(0,2)});}
 }
 return {pages,tiles};
}
// surfaceLight(position, normal) -> [r, g, b] diffuse light at that surface point, 'miss' when
// the static query finds no lit surface there, or null while the map lighting query is loading.
export class NativeDecals{
 constructor(scene,trianglesNear,surfaceLight=null,renderer=null){this.group=new T.Group();this.group.name='NativeDecals';scene.add(this.group);this.trianglesNear=trianglesNear;this.surfaceLight=surfaceLight;this.renderer=renderer;this.decals=new Map();this.batches=new Map();this.atlasBatches=new Map();this.atlasTiles=new Map();this.textures=[];this.state={status:'unavailable',visible:0};this.unsupported=new Map();this.partsByDefinition=new Map();registerEffectOwner(this);}
 // Native view (native-effect-meshes.js): the visible decal meshes. Atlas pages (in-memory textures the host cannot load) are
 // regrouped per definition and drawn with the definition's own material: clamp-to-edge sampling of the tile's own texture at
 // uv in [0, 1] is the atlas shader's clamped tile read.
 nativeEffectMeshes(out){
  if(!this.group.visible||!this.ready)return;
  for(const b of this.batches.values()){if(b.mesh.visible)out.push({geometry:b.mesh.geometry,material:b.mesh.material,root:b.mesh});if(b.fixed.visible)out.push({geometry:b.fixed.geometry,material:b.fixed.material,root:b.fixed});}
  const s=this.scenario;if(!s||!this.atlasBatches.size)return;
  if(this.hostAtlas?.revision!==s.revision){const groups=new Map();
   for(const [key] of this.atlasBatches)for(const [d] of s.byBatch.get(key)??[]){let g=groups.get(d.batch);if(!g)groups.set(d.batch,g={atlas:key,decals:[]});g.decals.push(d);}
   const entries=[];for(const [batch,g] of groups){const material=this.batches.get(batch)?.mesh.material;if(!material)continue;let n=0;for(const d of g.decals)n+=d.positions.length/3;
    const v=new Float32Array(n*EFFECT_VERTEX_FLOATS);let i=0;for(const d of g.decals){const m=d.positions.length/3;for(let k=0;k<m;k++,i++){const o=i*EFFECT_VERTEX_FLOATS;v[o]=d.positions[k*3];v[o+1]=d.positions[k*3+1];v[o+2]=d.positions[k*3+2];v[o+3]=v[o+4]=v[o+5]=v[o+6]=1;v[o+7]=d.uvs[k*2];v[o+8]=d.uvs[k*2+1];v[o+11]=1;v[o+12]=d.center[0];v[o+13]=d.center[1];v[o+14]=d.center[2];v[o+15]=d.light[0];v[o+16]=d.light[1];v[o+17]=d.light[2];}}
    entries.push({key:'decal-atlas:'+batch,atlas:g.atlas,material,vertices:v,vertexCount:n,revision:s.revision});}
   this.hostAtlas={revision:s.revision,entries};}
  for(const e of this.hostAtlas.entries){const fixed=this.atlasBatches.get(e.atlas)?.fixed;if(fixed?.visible)out.push({key:e.key,material:e.material,vertices:e.vertices,vertexCount:e.vertexCount,revision:e.revision,root:fixed});}
 }
 // Shared per (system, decal definition): a new material is a new world shader readiness key,
 // so every one is created and held for effect preparation as soon as the textures load.
 async loadResources(dispatch,baseUrl){
  const wraps=new Map(),need=(file,repeat)=>{if(file)wraps.set(file,wraps.get(file)||repeat);};
  for(const s of dispatch.decalSystems)for(const d of s.decals){const tiled=(d.uTiles??1)!==1||(d.vTiles??1)!==1;need(d.baseMap?.file,tiled);need(d.alphaMap?.file,tiled);need(d.palette?.file,false);}
  const views=new Map();for(const s of dispatch.decalSystems)for(const d of s.decals)for(const t of [d.baseMap,d.alphaMap,d.palette])if(t?.file)views.set(t.file,t.view);
  const loader=new T.TextureLoader(),loaded=new Map(),resources=[];
  try{
   await Promise.all([...wraps].map(async([file,repeat])=>{if(!/^effect-\d+-\d+\.png$/.test(file))throw Error('Invalid decal texture');const u=new URL(file,baseUrl);if(u.origin!==location.origin)throw Error('Decal textures must be local');
    const texture=await loader.loadAsync(u.href);resources.push(texture);texture.flipY=false;texture.wrapS=texture.wrapT=repeat?T.RepeatWrapping:T.ClampToEdgeWrapping;texture.colorSpace=views.get(file)==='srgb'?T.SRGBColorSpace:T.NoColorSpace;loaded.set(file,texture);}));
  }catch(error){for(const r of resources)r.dispose();throw error;}
  return {loaded,resources};
 }
 bind(impactScene){
  const dispatch=impactScene?.dispatch,baseUrl=impactScene?.url;
  if(dispatch===this.dispatch)return this.ready;
  this.clear();this.dispatch=dispatch;
  if(!dispatch?.decalSystems?.length||!baseUrl){this.state={status:dispatch?'no-decal-systems':'unavailable',visible:0};return false;}
  this.systems=new Map(dispatch.decalSystems.map(s=>[s.tagIndex,s]));this.definitions=new Map([...(dispatch.decalEffects||[]),...dispatch.definitions].map(d=>[d.tagIndex,d]));
  this.maxLifeTicks=60*Math.max(0,...dispatch.decalSystems.flatMap(s=>s.decals.map(d=>d.lifespan[1]+d.decayTime[1])));
  this.state={status:'loading',visible:0};
  this.loadResources(dispatch,baseUrl).then(({loaded,resources})=>{
   if(this.dispatch!==dispatch){for(const r of resources)r.dispose();return;}
   this.textures=resources;this.warmup=new T.Group();this.warmup.name='retained-decal-materials';this.warmup.visible=false;this.warmup.userData.nativeEffectPreparation=true;this.group.add(this.warmup);
   for(const system of dispatch.decalSystems)system.decals.forEach((definition,index)=>{
    if(this.definitionUnsupported(definition))return;
    const textures={base:loaded.get(definition.baseMap.file),alpha:loaded.get(definition.alphaMap?.file),palette:loaded.get(definition.palette?.file)};
    const material=decalMaterial(system,definition,decalBlendProfile(definition.options[1],definition.options[2]),textures),geometry=new T.BufferGeometry();
    updateEffectGeometry(geometry,ATTRIBUTES.map(([name,size])=>[name,new Float32Array(size*3),size]));
    this.warmup.add(new T.Mesh(geometry,material));
    const mesh=new T.Mesh(new T.BufferGeometry(),material);mesh.name=material.name;mesh.frustumCulled=false;mesh.renderOrder=-1;mesh.visible=false;this.group.add(mesh);// before transparents, as the native decal passes
    // Scenario decals never change after creation: their own mesh (same material) is built once.
    const fixed=new T.Mesh(new T.BufferGeometry(),material);fixed.name=material.name+':scenario';fixed.frustumCulled=false;fixed.renderOrder=-1;fixed.visible=false;this.group.add(fixed);
    this.batches.set(system.tagIndex+':'+index,{mesh,fixed,signature:''});
   });
   try{
    const {pages,tiles}=buildDecalAtlases(this.renderer,dispatch,loaded,d=>this.definitionUnsupported(d));this.atlasTiles=tiles;
    for(const page of pages){
     this.textures.push(page.texture);const material=decalAtlasMaterial(page.key,page.profile,page.texture),geometry=new T.BufferGeometry();
     updateEffectGeometry(geometry,ATLAS_ATTRIBUTES.map(([name,size])=>[name,new Float32Array(size*3),size]));this.warmup.add(new T.Mesh(geometry,material));
     const fixed=new T.Mesh(new T.BufferGeometry(),material);fixed.name=material.name;fixed.frustumCulled=false;fixed.renderOrder=-1;fixed.visible=false;this.group.add(fixed);
     this.atlasBatches.set(page.key,{fixed});
    }
   }catch(error){this.atlasTiles=new Map();this.atlasError=String(error?.message??error);}
   this.scenario={placements:dispatch.scenarioDecals?.placements??[],decals:[],revision:0,pending:0,complete:false,byBatch:new Map(),batchRevision:-1};
   markEffectResourcesChanged();this.ready=true;this.state={status:'ready',visible:0};impactScene.refresh?.();
  }).catch(error=>{if(this.dispatch===dispatch)this.state={status:'error',error:error.message,visible:0};});
  return false;
 }
 definitionUnsupported(d){
  if(![0,1,2,3].includes(d.options?.[0]))return 'decal-albedo-'+(d.options?.[0]??'unknown');
  if(!decalBlendProfile(d.options?.[1],d.options?.[2]))return 'decal-blend-'+(BLEND[d.options?.[1]]??d.options?.[1])+'-pass-'+d.options?.[2];
  if(!d.baseMap?.file||(d.options[0]===1||d.options[0]===2)&&!d.palette?.file||(d.options[0]===2||d.options[0]===3)&&!d.alphaMap?.file)return 'decal-texture-not-exported';
  return null;
 }
 decalParts(definition){let parts=this.partsByDefinition.get(definition);
  if(!parts){parts=[];definition.events.forEach((event,eventIndex)=>event.parts.forEach((part,partIndex)=>{if(part.group==='decs')parts.push({part,eventIndex,partIndex});}));this.partsByDefinition.set(definition,parts);}
  return parts;}
 hide(){this.group.visible=false;return {...this.state,visible:0,hidden:true};}
 // Decals alive at clock: the scenario's permanent decals plus every recorded impact effect's
 // decal parts. Creation is cached per record part and depends only on the record, so a seek in
 // either direction is exact rebuild.
 update(impactScene,clock,order=Infinity){
  this.group.visible=true;
  if(!this.bind(impactScene)){for(const b of this.batches.values())b.mesh.visible=b.fixed.visible=false;for(const b of this.atlasBatches.values())b.fixed.visible=false;return {...this.state,visible:0};}
  const scenario=this.updateScenario(impactScene),live=new Map();let visible=0,pendingLighting=scenario.pending;
  // Recorded impacts and map shot hits (impactScene.timeline), plus the decal-only detonation
  // creations (impactScene.decalRecords); both sorted by queue key.
  const collect=records=>{
   const earliest=clock-this.maxLifeTicks;let lo=0,hi=records.length;
   while(lo<hi){const mid=(lo+hi)>>1;if(records[mid].key[0]<earliest)lo=mid+1;else hi=mid;}
   for(let i=lo;i<records.length;i++){const record=records[i];if(record.key[0]>clock||record.key[0]===clock&&record.key[1]>order)break;
    const definition=this.definitions.get(record.effectTag?.id);if(!definition)continue;
    const parts=this.decalParts(definition);if(!parts.length)continue;
    let schedule=null;
    for(const {part,eventIndex,partIndex} of parts){
     const key=record.id+':'+eventIndex+':'+partIndex;let decals=this.decals.get(key);
     // undefined from createImpact = the map lighting query is still loading: retry next frame.
     if(decals===undefined){schedule??=effectEventSchedule(definition,record.rngKey);decals=this.createImpact(record,definition,part,schedule.events[eventIndex]?.start??0,key);if(decals===undefined){pendingLighting++;continue;}this.decals.set(key,decals);}
     for(const decal of decals){
      const fade=decalFade((clock-decal.born)/60,decal.lifespan,decal.decay);if(fade<=0)continue;
      let list=live.get(decal.batch);if(!list)live.set(decal.batch,list=[]);list.push([decal,fade]);visible++;
     }
    }
   }
  };
  if(impactScene.timeline)collect(impactScene.timeline.records);
  if(impactScene.decalRecords?.length)collect(impactScene.decalRecords);
  if(!pendingLighting)this.prepareAhead(impactScene,clock);
  const fill=updateDecalGeometry;
  const rebuildFixed=this.fixedRevision!==scenario.revision;this.fixedRevision=scenario.revision;
  for(const [batchKey,batch] of this.atlasBatches){
   const fixed=scenario.byBatch.get(batchKey);
   if(fixed){visible+=fixed.length;if(rebuildFixed)fill(batch.fixed.geometry,fixed,true);}
   batch.fixed.visible=!!fixed;
  }
  for(const [batchKey,batch] of this.batches){
   const fixed=scenario.byBatch.get(batchKey);
   if(fixed){visible+=fixed.length;if(rebuildFixed)fill(batch.fixed.geometry,fixed);}
   batch.fixed.visible=!!fixed;
   const dynamic=live.get(batchKey);if(!dynamic){batch.mesh.visible=false;continue;}
   const signature=dynamic.map(([d,fade])=>d.key+'@'+fade.toFixed(4)).join('|');batch.mesh.visible=true;
   if(signature===batch.signature)continue;batch.signature=signature;fill(batch.mesh.geometry,dynamic);
  }
  if(this.decals.size>8192){const keep=new Set([...live.values()].flatMap(list=>list.map(([d])=>d.base)));for(const key of this.decals.keys()){if(this.decals.size<=6144)break;if(!keep.has(key))this.decals.delete(key);}}
  return this.state={status:'ready',visible,cached:this.decals.size,pendingLighting,lit:this.litCount??0,
   scenario:{placements:scenario.placements.length,decals:scenario.count??0,complete:scenario.complete,draws:scenario.byBatch.size,atlasPages:this.atlasBatches.size,...(scenario.unavailable?{unavailable:scenario.unavailable}:{}),...(this.atlasError?{atlasError:this.atlasError}:{})},
   unsupported:Object.fromEntries(this.unsupported),approximations:APPROXIMATIONS,source:'tag_test decals.cpp 0x1405EB160/0x1405EAD60/0x1405E9E10, scenario 0x1405ECF10/0x1405EDF70; decal_fx.hlsl_include'};
 }
 // Builds the film's other decals a little at a time (PREPARE_MS a picture, nearest after clock first, then from the start), so
 // a jump finds its decals built instead of creating up to maxLifeTicks of them in one picture. Nothing drawn depends on it.
 prepareAhead(impactScene,clock){
  const lists=[impactScene.timeline?.records,impactScene.decalRecords].filter(r=>r?.length);let a=this.ahead;
  if(!a||a.lists.length!==lists.length||a.lists.some((r,i)=>r!==lists[i]||a.counts[i]!==r.length))a=this.ahead={lists,counts:lists.map(r=>r.length),list:0,at:-1,done:0};
  if(a.list>=lists.length||this.decals.size>=PREPARE_LIMIT)return;
  const until=performance.now()+PREPARE_MS;
  do{
   const records=a.lists[a.list];
   if(a.at<0){let lo=0,hi=records.length;while(lo<hi){const mid=(lo+hi)>>1;if(records[mid].key[0]<clock)lo=mid+1;else hi=mid;}a.at=lo;a.done=0;}
   const record=records[a.at%records.length],definition=this.definitions.get(record.effectTag?.id),parts=definition?this.decalParts(definition):null;
   if(parts?.length){let schedule=null;
    for(const {part,eventIndex,partIndex} of parts){const key=record.id+':'+eventIndex+':'+partIndex;if(this.decals.has(key))continue;
     schedule??=effectEventSchedule(definition,record.rngKey);const decals=this.createImpact(record,definition,part,schedule.events[eventIndex]?.start??0,key);if(decals===undefined)return;this.decals.set(key,decals);}}
   a.at++;if(++a.done>=records.length){a.list++;a.at=-1;}
  }while(a.list<a.lists.length&&this.decals.size<PREPARE_LIMIT&&performance.now()<until);
 }
 // Scenario decals are created once, after the map collision and (for pre-lighting decals) the
 // map lighting query are available; byBatch holds them per material batch at full age fade.
 updateScenario(impactScene){
  const s=this.scenario;if(!s||s.complete)return s??{placements:[],pending:0,byBatch:new Map()};
  s.pending=0;const collision=impactScene.mapCollision;
  if(!collision){if(impactScene.mapCollisionError||!this.dispatch.mapCollision){s.complete=true;s.unavailable='map-collision-unavailable';}return s;}
  for(let i=0;i<s.placements.length;i++){
   if(s.decals[i]!==undefined)continue;
   const p=s.placements[i],system=this.systems.get(p.system);
   if(!system?.decals.length){s.decals[i]=this.skip('scenario-decal-system-not-exported');continue;}
   const frame=scenarioDecalFrame(p.rotation);if(!frame){s.decals[i]=this.skip('scenario-decal-frame-degenerate');continue;}
   const hit=collision.raycastNearest(p.position,frame[0],SCENARIO_SURFACE_REACH);
   if(!hit){s.decals[i]=this.skip('scenario-decal-no-surface');continue;}
   const surface=p.position.map((x,k)=>f(x+frame[0][k]*hit.distance)),key='scenario:'+p.bsp+':'+p.index;
   const decals=this.createSystem(system,frame,surface,frame[0].map(v=>-v),key,key,0,SCENARIO_NEAR_DEPTH);
   if(decals===undefined){s.pending++;continue;}
   for(const d of decals){const atlas=this.atlasTiles.get(d.batch);if(atlas)d.atlas=atlas;}
   s.decals[i]=decals;s.revision++;
  }
  s.complete=s.pending===0;
  if(s.batchRevision!==s.revision){s.batchRevision=s.revision;s.byBatch=new Map();s.count=0;
   for(const list of s.decals)if(list)for(const d of list){const key=d.atlas?.batch??d.batch;let b=s.byBatch.get(key);if(!b)s.byBatch.set(key,b=[]);b.push([d,1]);s.count++;}}
  return s;
 }
 skip(reason){this.unsupported.set(reason,(this.unsupported.get(reason)||0)+1);return [];}
 createImpact(record,definition,part,startSeconds,key){
  if(record.positionSpace!=='map')return this.skip('decal-object-impact');
  const system=this.systems.get(part.id);if(!system?.decals.length)return this.skip('decal-system-not-exported');
  const location=definition.locations?.[part.location],vector=nativeSurfaceDirection(record,location),basis=vector&&nativeSurfaceBasis(vector);
  if(!basis)return this.skip('decal-location-'+(location??'unknown')+'-unresolved');
  const length=Math.hypot(...basis[0]),nrm=basis[0].map(x=>x/length);
  // The lighting pass lights the surface by its own normal, not the decal projection axis
  // (bullet decals project along the round's travel direction, location 'forward').
  const n=record.normal,nl=Array.isArray(n)&&n.length===3&&n.every(Number.isFinite)?Math.hypot(...n):0;
  return this.createSystem(system,[nrm,basis[1],basis[2]],record.position,nl>0?n.map(x=>x/nl):nrm,record.rngKey+':decal:'+key,key,record.key[0]+startSeconds*60);
 }
 // One decal per drawable definition of a system created at surface (a map point) with frame
 // [F, left, up]. Pre-lighting decals are lit at surface by lightNormal. undefined = the map
 // lighting query is still loading.
 createSystem(system,frame,surface,lightNormal,seedKey,key,born,near=null){
  let light=null,lightSkip=null;
  if(system.decals.some(d=>!this.definitionUnsupported(d)&&decalBlendProfile(d.options[1],d.options[2]).lit)){
   const sampled=this.surfaceLight?this.surfaceLight(surface,lightNormal):'unavailable';
   if(sampled===null)return undefined;
   if(sampled==='unavailable')lightSkip='decal-surface-lighting-unavailable';
   else if(sampled==='miss'||!Array.isArray(sampled)||!sampled.every(Number.isFinite))lightSkip='decal-surface-lighting-miss';
   else{light=sampled;this.litCount=(this.litCount??0)+1;}
  }
  const draw=decalSystemCreation(system,seedOf(seedKey));
  const [nrm,left,up]=frame,c=Math.cos(draw.rotation),s=Math.sin(draw.rotation);
  const u=[0,1,2].map(i=>c*left[i]+s*up[i]),v=[0,1,2].map(i=>-s*left[i]+c*up[i]);
  const center=surface.map((x,i)=>f(x-f(.01*nrm[i]))),out=[];
  system.decals.forEach((d,index)=>{
   const reason=this.definitionUnsupported(d);if(reason){this.skip(reason);return;}
   const batch=system.tagIndex+':'+index;if(!this.batches.has(batch)){this.skip('decal-material-missing');return;}
   const lit=decalBlendProfile(d.options[1],d.options[2]).lit;if(lit&&!light){this.skip(lightSkip);return;}
   const dd=draw.definitions[index],half=[dd.widthRadius,dd.radius,Math.max(dd.widthRadius,dd.radius)];
   const triangles=this.trianglesNear(center,Math.hypot(...half));
   // The definition's cull and clamp angles are degrees; native turns each into a cosine (0x1405E8051..0x1405E809D).
   const {positions,uvs}=unfoldDecalTriangles(triangles,center,[u,v,nrm],half,Math.cos(d.cullAngle*Math.PI/180),Math.cos((d.clampAngle??180)*Math.PI/180),surface,{coplanarOnly:!!(system.flags&0x10)});
   if(!positions.length){this.skip('decal-no-surface');return;}
   const sp=dd.sprite,tu=d.uTiles??1,tv=d.vTiles??1;
   for(let i=0;i<uvs.length;i+=2){let x=uvs[i],y=uvs[i+1];if(draw.mirrorU)x=1-x;if(draw.mirrorV)y=1-y;uvs[i]=(sp.left+x*sp.width)*tu;uvs[i+1]=(sp.top+y*sp.height)*tv;}
   out.push({key:key+':'+index,base:key,batch,positions:Float32Array.from(positions),uvs:Float32Array.from(uvs),center,light:lit?light:[1,1,1],born,lifespan:dd.lifespan,decay:dd.decay});
  });
  return out;
 }
 clear(){
  for(const b of this.batches.values()){b.mesh.removeFromParent();b.mesh.geometry.dispose();b.fixed.removeFromParent();b.fixed.geometry.dispose();b.mesh.material.dispose();}this.batches.clear();this.fixedRevision=undefined;
  for(const b of this.atlasBatches.values()){b.fixed.removeFromParent();b.fixed.geometry.dispose();b.fixed.material.dispose();}this.atlasBatches.clear();this.atlasTiles=new Map();this.atlasError=null;
  if(this.warmup){for(const m of this.warmup.children)m.geometry.dispose();this.warmup.removeFromParent();this.warmup=null;markEffectResourcesChanged();}
  for(const t of this.textures)t.dispose();this.textures=[];this.decals.clear();this.unsupported.clear();this.partsByDefinition.clear();this.litCount=0;this.scenario=null;this.dispatch=null;this.ready=false;this.hostAtlas=null;
 }
 dispose(){this.clear();this.group.removeFromParent();this.state={status:'disposed',visible:0};}
}
