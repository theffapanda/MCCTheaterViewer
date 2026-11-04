// Impact effects for projectiles that hit a biped, rebuilt from the recorded
// weapon_fire shot target (native-shot-hits.js). halo3.dll retail b209d845.
// Pure: callers supply posed node matrices, so results are a function of input.
//
// Native chain (projectile collision 0x180387EA8, game simulation byte 4):
//  1. The projectile flies at the recorded point (0x1803695B7) and collides
//     with the target's collision model; result +8 point, +0x2C normal,
//     +0x40 object, +0x46 node, +0x28 surface material (0x18014B324).
//  2. Material (0x18038833F..3883FA): shield vitality obj+0xF8 > 0 selects the
//     model's global shield material, else the surface's global material;
//     0x180357C1C lets kind-7 equipment override it (only invincibility_equipment).
//  3. Response (0x18038B6B8): first material-response row matching the material
//     or a parent; no match is the zero row (impact/detonate). chance 0 keeps the
//     default response; 0 < chance draws the TLS+0x550 seed (0x18038876C).
//  4. Effect type (0x180388850): detonate 15, fizzle 16, overpenetrate 17,
//     attach 18, bounce 19, bounce dud 20, ricochet 20; detonate keeps the own
//     effect, overpenetrate/bounce/dud/ricochet clear it (0x18038887C).
//  5. Effects need -(normal . direction) > 0.25 (0x18038908A, 0x180846BF0).
//     Material effects 0x2463B4 (up to 3), then the projectile's object impact
//     effect (+0x1EC) or impact effect (+0x1DC), all attached to object+node
//     (0x1803893F4). Scale A = response "scale effects by" input, scale B =
//     clamp(shield vitality) when shields are up, else 0 (0x1803883EF, 0x388FD5).
// Playback as simulation mode 4 (distributed client) is inferred: mode 5 would
// apply damage at 0x180388300, which film playback does not.
import {materialEffects} from './native-impact-effects.js';

const RESPONSE_TYPE=[15,16,17,18,19,20,20],CLEARS_OWN_EFFECT=new Set([2,4,5,6]);
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],norm=a=>{const l=Math.hypot(...a);return l>0?a.map(v=>v/l):null;};
// Column-major 4x4 (Three.js elements).
const point=(m,p)=>[m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12],m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13],m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]];
const vector=(m,p)=>[m[0]*p[0]+m[4]*p[1]+m[8]*p[2],m[1]*p[0]+m[5]*p[1]+m[9]*p[2],m[2]*p[0]+m[6]*p[1]+m[10]*p[2]];
function invert(m){
 const [a,b,c,,d,e,f,,g,h,i,,x,y,z]=m,A=e*i-f*h,B=f*g-d*i,C=d*h-e*g,det=a*A+b*B+c*C;if(!(Math.abs(det)>1e-12))return null;const r=1/det;
 const n=[A*r,(c*h-b*i)*r,(b*f-c*e)*r,0,B*r,(a*i-c*g)*r,(c*d-a*f)*r,0,C*r,(b*g-a*h)*r,(a*e-b*d)*r,0,0,0,0,1];
 const t=vector(n,[x,y,z]);n[12]=-t[0];n[13]=-t[1];n[14]=-t[2];return n;
}
// Ray against one convex-polygon surface in node space. Returns t (world units).
function surfaceHit(bsp,s,o,d){
 const raw=s.plane,flip=raw<0,plane=bsp.planes[raw&0x7fff];if(!plane)return null;
 const n=flip?plane.slice(0,3).map(v=>-v):plane.slice(0,3),w=flip?-plane[3]:plane[3],den=dot(n,d);
 // One-sided unless flag bit 0 (two sided); the ray must enter the front face.
 if(!(s.flags&1)&&!(den<0)||Math.abs(den)<1e-12)return null;
 const t=(w-dot(n,o))/den;if(!(t>=0))return null;
 const q=[o[0]+d[0]*t,o[1]+d[1]*t,o[2]+d[2]*t],v=s.polygon.map(k=>bsp.vertices[k]),face=den<0?n:n.map(x=>-x);
 for(let i=0;i<v.length;i++){const a=v[i],b=v[(i+1)%v.length];if(dot(cross(sub(b,a),sub(q,a)),face)<-1e-7)return null;}
 return {t,normal:face};
}
// First collision-model surface along origin->target. nodeWorld(name) returns a
// node's world matrix (column-major) or null when that node is not posed.
export function raycastCharacter(character,nodeWorld,origin,direction,maximum){
 let best=null;const missing=new Set();
 for(const region of character.regions)for(const permutation of region.permutations.slice(0,1))for(const bsp of permutation.bsps){
  const m=nodeWorld(bsp.nodeName);if(!m){missing.add(bsp.nodeName);continue;}const inv=invert(m);if(!inv)continue;
  const o=point(inv,origin),dl=vector(inv,direction);
  for(const s of bsp.surfaces){const hit=surfaceHit(bsp,s,o,dl);if(!hit||hit.t>maximum||best&&hit.t>=best.t)continue;
   // Inverse-transpose of the node matrix takes the plane normal to world space.
   const nw=norm([inv[0]*hit.normal[0]+inv[1]*hit.normal[1]+inv[2]*hit.normal[2],inv[4]*hit.normal[0]+inv[5]*hit.normal[1]+inv[6]*hit.normal[2],inv[8]*hit.normal[0]+inv[9]*hit.normal[1]+inv[10]*hit.normal[2]]);
   best={t:hit.t,position:origin.map((v,i)=>v+direction[i]*hit.t),normal:nw,node:bsp.nodeName,surfaceMaterial:s.material,region:region.name};}
 }
 return {hit:best,missingNodes:[...missing]};
}
// 0x18038B6B8: walk the global material parent chain for a matching row.
export function materialResponse(dispatch,responses,materialIndex){
 const byIndex=new Map();for(const r of responses||[]){const i=dispatch.materials.findIndex(m=>m.name===r.material);if(i>=0&&!byIndex.has(i))byIndex.set(i,r);}
 const seen=new Set();
 for(let m=materialIndex;Number.isInteger(m)&&m>=0&&!seen.has(m);m=dispatch.materials[m]?.parent){seen.add(m);if(byIndex.has(m))return byIndex.get(m);}
 return {material:null,defaultResponse:0,potentialResponse:0,chance:0,scaleEffectsBy:0,angularNoise:0,velocityNoise:0,zeroRow:true};
}
// Resource selection is independent of the posed hit point. Share the exact
// ordered tag list with preparation; no fabricated collision/creation record
// needs to enter the live timeline to retain its shaders and pool materials.
// Map surfaces take the projectile's impact effect, as the recorded map impact path does
// (0x38B2A0: object impact effect only for object impacts).
function objectHitTags(dispatch,projectile,material,response,flags,map=false){
 const tags=[],foot=projectile.materialEffects&&dispatch.materialEffects.find(f=>f.tagIndex===projectile.materialEffects.id);
 if(foot)for(const e of materialEffects(dispatch,foot,RESPONSE_TYPE[response],material))tags.push(e);
 const own=CLEARS_OWN_EFFECT.has(response)&&flags&(1<<18)?null:!map&&projectile.objectImpactEffect?.group==='effe'?projectile.objectImpactEffect:projectile.impactEffect?.group==='effe'?projectile.impactEffect:null;
 if(own)tags.push({slot:own===projectile.objectImpactEffect?'object-impact-effect':'impact-effect',tag:own});
 return tags;
}
export function objectHitResourceVariants({dispatch,character,projectile,projectileAssets}){
 const flags=projectileAssets?.flags;if(!Number.isInteger(flags)||flags&(1<<19))return [];
 const variants=[];
 for(const name of new Set([character.shieldMaterial,...character.globalMaterials])){
  const material=dispatch.materials.findIndex(m=>m.name===name);if(material<0)continue;
  const row=materialResponse(dispatch,projectileAssets.materialResponses,material);
  if(row.chance>0||row.angularNoise>0||row.velocityNoise>0||RESPONSE_TYPE[row.defaultResponse]===undefined)continue;
  variants.push(objectHitTags(dispatch,projectile,material,row.defaultResponse,flags));
 }
 return variants;
}
// Returns {status, records, reason} for one resolved hit.
// hit: {position, normal, direction}; shield: replicated vitality or null.
export function objectHitCreations({dispatch,character,projectile,projectileAssets,hit,shield,key,id}){
 const unresolved=['material-effect-relevance-origins','projectile-origin-estimated'];
 if(!Number.isFinite(shield))return {status:'rejected',reason:'shield-vitality-unknown',records:[]};
 const name=shield>0?character.shieldMaterial:character.globalMaterials[hit.surfaceMaterial];
 const material=dispatch.materials.findIndex(m=>m.name===name);
 if(material<0)return {status:'rejected',reason:'global-material-not-in-map',records:[]};
 const flags=projectileAssets?.flags;if(!Number.isInteger(flags))return {status:'rejected',reason:'projectile-flags-unavailable',records:[]};
 // 0x1803887C1..388816: bit 19 turns unparented biped hits into overpenetrate in
 // multiplayer; the target's parent is not resolved here.
 if(flags&(1<<19))return {status:'rejected',reason:'overpenetrate-biped-rule-unresolved',records:[]};
 const row=materialResponse(dispatch,projectileAssets.materialResponses,material);
 if(row.chance>0)return {status:'rejected',reason:'response-chance-uses-unrecorded-seed',records:[]};
 if(row.angularNoise>0||row.velocityNoise>0)return {status:'rejected',reason:'response-noise-uses-unrecorded-seed',records:[]};
 const response=row.defaultResponse,type=RESPONSE_TYPE[response];
 if(type===undefined)return {status:'rejected',reason:'response-out-of-range',records:[]};
 const incidence=-dot(hit.normal,hit.direction);
 if(!(incidence>.25))return {status:'native',reason:'grazing-incidence',records:[],material,response};
 // Scale A by damage needs the projectile's damage scale at fire (+0x1D4); by
 // angle needs 0x9F73C. Neither is reproduced, so dependent layers are skipped.
 const scaleA=null,scaleB=shield>0?Math.min(1,Math.max(0,shield)):0;unresolved.push(row.scaleEffectsBy===1?'scale-a-by-angle':'scale-a-by-damage');
 const records=[],base={key,eventType:'weapon-fire-object-hit',projectileTagIndex:projectile.tagIndex,position:hit.position.slice(),positionSpace:'map',
  direction:hit.direction.slice(),normal:hit.normal.slice(),scaleA,scaleB,materialType:material,response,node:hit.node};
 const push=(slot,tag)=>records.push({...base,id:`${id}:${records.length}`,slot,effectTag:tag,rngKey:`${id}:${records.length}`});
 for(const e of objectHitTags(dispatch,projectile,material,response,flags))push(e.slot,e.tag);
 return {status:'approximate',records,unresolved,material,response,type};
}
// Map (structure / instanced geometry) hit of an instantaneous shot the film does not record.
// Same projectile collision chain as above with the hit surface's global material and no
// shield (scale B 0). The response chance and noise draw the unrecorded seed: the default
// response is used and reported, never rejected. Only the first surface is resolved; what an
// overpenetrating, bouncing or ricocheting projectile hits next is not reproduced.
// hit: {position, normal, direction, material (global material index)}.
export function mapHitCreations({dispatch,projectile,projectileAssets,hit,key,id}){
 const unresolved=['material-effect-relevance-origins','projectile-origin-estimated','shot-spread-not-applied'];
 const material=hit.material;
 if(!Number.isInteger(material)||!dispatch.materials[material])return {status:'rejected',reason:'global-material-not-in-map',records:[]};
 const flags=projectileAssets?.flags;if(!Number.isInteger(flags))return {status:'rejected',reason:'projectile-flags-unavailable',records:[]};
 const row=materialResponse(dispatch,projectileAssets.materialResponses,material);
 if(row.chance>0)unresolved.push('response-chance-default-used');
 if(row.angularNoise>0||row.velocityNoise>0)unresolved.push('response-noise-not-applied');
 const response=row.defaultResponse,type=RESPONSE_TYPE[response];
 if(type===undefined)return {status:'rejected',reason:'response-out-of-range',records:[]};
 if(response!==0&&response!==1&&response!==3)unresolved.push('projectile-after-response-not-followed');
 const incidence=-dot(hit.normal,hit.direction);
 if(!(incidence>.25))return {status:'native',reason:'grazing-incidence',records:[],material,response};
 unresolved.push(row.scaleEffectsBy===1?'scale-a-by-angle':'scale-a-by-damage');
 const records=[],base={key,eventType:'weapon-fire-map-hit',projectileTagIndex:projectile.tagIndex,position:hit.position.slice(),positionSpace:'map',
  direction:hit.direction.slice(),normal:hit.normal.slice(),scaleA:null,scaleB:0,materialType:material,response,approximate:true,unresolved};
 const push=(slot,tag)=>records.push({...base,id:`${id}:${records.length}`,slot,effectTag:tag,rngKey:`${id}:${records.length}`});
 for(const e of objectHitTags(dispatch,projectile,material,response,flags,true))push(e.slot,e.tag);
 return {status:'approximate',records,unresolved,material,response,type};
}
