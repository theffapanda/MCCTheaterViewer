// Particle "tint from lightmap" (prt3 appearance flags bit 3), halo3.dll b209d845.
// Spawn 0x180267C5C sets the initial colour to (1,1,1) with exponent 0 (+0x50..+0x58, +0x4C), then for bit 3
// calls 0x18015596C with the particle location's lighting handle (+0x18): the exponent gains [0] and the
// colour is multiplied by [1..3]. 0x18015596C reads the lighting record 0x18015592C returns (the object
// lighting table entry, stride 0x1FC; the handle's low word indexes it; an invalid handle or entry gives
// the static default record 0x1808AA9A0) at +0x0C/+0x9C/+0x12C, the per-channel SH DC terms:
//   rgb = (1/sqrtf(4*pi)) * dc; m = max(r,g,b), at least 1e-4; w = min(max(logf(m)/logf(2), 0), 1);
//   rgb *= expf(-(w*logf(2)));  returns (w, rgb).
// The GPU state upload 0x180292138 packs (r,g,b,w) as RGBA8 (clamp 0..1, x255, cvtps2dq), and the particle
// shader multiplies by initial_color.rgb * exp2(initial_color.w) (particle_render_hlsl 656).
// Bit 4 (tint from diffuse texture, record +0x1BC) is not handled here.
const f=Math.fround,LN2=f(Math.log(2)),Y00=f(1/f(Math.sqrt(f(12.566370964050293))));
// 0x1808AA9A0 +0x0C, +0x9C, +0x12C (float32 words 0x3FF266BA, 0x4008A5CE, 0x40108B6E).
export const DEFAULT_LIGHTING_DC=Object.freeze([1.8937599658966064,2.135119915008545,2.258510112762451]);
const unorm8=v=>{const x=Math.min(1,Math.max(0,v))*255,r=Math.round(x);return (Math.abs(x-Math.trunc(x)-.5)<1e-7&&r%2?r-1:r)/255;};
export function nativeLightmapTint(dc){
 if(!Array.isArray(dc)||dc.length<3||!dc.slice(0,3).every(Number.isFinite))return null;
 let r=f(Y00*f(dc[0])),g=f(Y00*f(dc[1])),b=f(Y00*f(dc[2]));
 const rg=Math.max(r,g),top=rg>b?rg:b,m=top>f(1e-4)?top:f(1e-4);
 let w=f(f(Math.log(m))/LN2);w=w>0?w:0;w=1>w?w:1;
 const scale=f(Math.exp(-f(w*LN2)));r=f(r*scale);g=f(g*scale);b=f(b*scale);
 return [unorm8(r),unorm8(g),unorm8(b),unorm8(w)];
}
// The lighting record belongs to the effect's parent object (projectile, weapon, ...): its native object
// lighting probe at the effect position stands in for that record. Registered by NativeObjectLighting once
// the map's query resources load; without it the default record applies, as for an invalid handle.
// pack: halo3-actor-lighting.js pack. The 3D view's own document does not load that script (frame.html, its parent, does), so the
// registrant hands it over with the source; looked up as a global here it was missing and every lit particle stayed unlit.
let source=null,pack=null;const cache=new Map();
export function setParticleLightingSource(sample,packLighting=null){source=typeof sample==='function'?sample:null;pack=typeof packLighting==='function'?packLighting:null;cache.clear();}
// The default record 0x1808AA9A0, SH order 2 per channel (+0x0C, +0x9C, +0x12C).
const DEFAULT_RECORD={sh:[
 [1.8937599658966064,-1.44314003,0.195570007,0.515990019,-0.308079988,-0.0417300016,-0.466650009,0.291949987,0.105010003],
 [2.135119915008545,-1.79217005,0.154390007,0.514789999,-0.274089992,0.0704799965,-0.627049983,0.257510006,-0.0181600004],
 [2.258510112762451,-2.07370996,0.0563299991,0.441029996,-0.195079997,0.231140003,-0.764199972,0.188390002,-0.221929997]]};
// The lighting record of an effect at a point: the probe's SH, the default record where none resolves. direction: the outward surface
// normal of an effect without a parent object (halo3-playback-probes.js effectProbe); null for an effect on an object.
function lightingRecord(position,direction=null){
 const key=position.map(v=>Math.round(v*64)).join(',')+(direction?'|'+direction.map(v=>Math.round(v*64)).join(','):'');let record=cache.get(key);
 if(!record){try{const probe=source(position,direction);record=probe?.resolved&&probe.sh?.length===3?{sh:probe.sh}:DEFAULT_RECORD;}catch{record=DEFAULT_RECORD;}
  if(cache.size>4096)cache.clear();cache.set(key,record);}
 return record;
}
const validPoint=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
export function particleLightingDc(position,direction=null){
 if(!source||!validPoint(position))return DEFAULT_LIGHTING_DC;
 const {sh}=lightingRecord(position,direction);return [sh[0][0],sh[1][0],sh[2][0]];
}
// The same record as the packed lighting_constants[10] of the lit particle shaders (shader option 3: per_pixel_ravi_order_3,
// per_vertex_ravi_order_0; halo3.dll 293658 uploads it through 298ff0 at scale 1). null before the map's lighting has loaded.
export function effectLighting(position,direction=null){
 if(!source||!pack||!validPoint(position))return null;
 const record=lightingRecord(position,direction);return record.packed??=pack(record.sh,1);
}
export const litParticleLayer=layer=>(layer?.shaderOptions?.[3]||0)>0;
// GrenadeEffects initial-colour provider: only bit-3 layers are tinted; other layers keep (1,1,1,0).
// One record per particle location (the effect's), so the event position keys it, not each particle's birth point.
const eventTint=new WeakMap();
// The same rule for the numeric layers of the shared evaluator (equipment-particles.js; appearance flags bit 3): the factor of every
// particle colour of one effect, or null for a layer without it. `owner` is the effect's creation record: one location, one record.
export function layerLightmapTint(owner,layer,position,direction=null){
 if(!(layer.appearanceFlags&8))return null;
 const hit=eventTint.get(owner);let tint=hit&&hit.source===source?hit.tint:null;
 if(!tint){tint=nativeLightmapTint(particleLightingDc(position,direction));if(!tint)return null;eventTint.set(owner,{source,tint});}
 const gain=2**tint[3];return [tint[0]*gain,tint[1]*gain,tint[2]*gain];
}
export function particleInitialColor({layer,event,position}){
 if(!layer?.appearanceFlags?.includes('TintFromLightmap'))return [1,1,1,0];
 // A flying projectile's effect has no one position: its lighting record follows the projectile, so each particle takes the one at its birth.
 const fixed=Array.isArray(event?.position),at=fixed?event.position:position;
 if(fixed){const hit=eventTint.get(event);if(hit&&hit.source===source)return hit.tint;const tint=nativeLightmapTint(particleLightingDc(at));eventTint.set(event,{source,tint});return tint;}
 return nativeLightmapTint(particleLightingDc(at));
}
