// Effect meshes for the native view (11-24, docs/native-renderer.md "Effect meshes on the host"): the world-space triangle lists the
// browser draws as MeshBasicMaterial effects (shot contrails, beams, decals) handed to the capture (native-view-objects.js
// setEffectMeshes, packet section 16). Owners register once and append their visible meshes per presented tick; each entry names
// a geometry (retained by the host while it is listed, resent when its attribute versions change) and a material descriptor
// (material.userData.nativeEffect, read every tick: the per-instance uniforms live there).
// Descriptor: {kind (EFFECT_KIND), albedo, base, palette, alpha (three textures), blackPoint, tinting, lit, fadeMode (EFFECT_FADE),
// contract (EFFECT_CONTRACT), premultiplied, side (0 front, 1 back, 2 double), twoPass, polygonOffset, src, dst, srcAlpha, dstAlpha
// (three blend factor constants; alpha null = the colour factors), uniforms (live {paletteV, blackPoint} holder), tint, intensity,
// modulation, distanceFade, renderOrder}.
// solid (4): the vertex colour alone (diagnostic overlays: slice/replay-overlays.js weapon range); base still names a loaded texture.
export const EFFECT_KIND={contrail:1,beam:2,decal:3,solid:4};
export const EFFECT_FADE={none:0,'toward-one':1,'toward-half':2,scale:3,alpha:4,premultiplied:5};
export const EFFECT_CONTRACT={emissive:0,surface:1,multiplicative:2};
// Per-view ribbons (12-08): contrails and beams were built to face the MAIN camera and drawn unchanged in every multi-view tile
// (edge-on in the tiles, edge fade from the main camera). While the host draws the effects (viewEffects.host, set by preview.js)
// an aligned ribbon's vertex carries its centre line point (decalCenter), the ribbon direction (decalLight) and its offset along
// the two view axes (ribbonK); the host builds the axes from each view's eye (descriptor viewRibbon). The edge fade is left out
// of the vertex alpha and done by the host: descriptor edgeFade [cutoff degrees, range degrees, mode 1 camera forward / 2 eye ray].
export const viewEffects={host:false};
const owners=new Set();
export function registerEffectOwner(owner){owners.add(owner);return owner;}
// Every registered owner's visible meshes this tick: [{geometry, material descriptor, vertexCount, root (the scene object whose
// visibility chain decides), vertices? (a prebuilt 20-float array instead of the geometry's attributes), revision?}].
export function liveEffectMeshes(out=[]){out.length=0;for(const owner of owners){try{owner.nativeEffectMeshes?.(out);}catch{/* an owner mid-rebuild */}}return out;}
// The vertex record (20 floats, filled by native-view-objects.js fillEffectVertices, which keeps the layout).
export const EFFECT_VERTEX_FLOATS=20;

// Live projectile paths (12-11): the decoded film paths (tracks.replay, immutable; replay-overlays.js sets replay / replayCount on the
// per-tick array) indexed in 120-tick buckets by the span an owner can draw them in (span(track): [first tick, last tick], null never;
// an unbounded or very long span is listed every tick). The tick's list is the bucket's paths and the every-tick paths in film order,
// then every other path (local paths, rebuilt per tick). Owners keep their own per-path tests, so the visited paths are the ones a
// full walk would draw, in its order. Null: no index (walk all). HaloPrototype.trackIndexOff walks all; trackIndexCheck counts
// excluded paths an owner's test would accept (window.haloTrackIndexCheck, must stay 0).
const TRACK_BUCKET=120,NO_TRACKS=[];
export function liveTracks(owner,tracks,clock,keyA,keyB,span,accepts=null){
 const replay=tracks?.replay;if(window.HaloPrototype?.trackIndexOff===true||!Array.isArray(replay)||tracks.replayCount!==replay.length)return null;
 let ix=owner.liveTrackIndex;
 if(!ix||ix.replay!==replay||ix.length!==replay.length||ix.keyA!==keyA||ix.keyB!==keyB){
  const buckets=new Map(),always=[];
  for(let n=0;n<replay.length;n++){const s=span(replay[n]);if(!s)continue;
   const lo=Math.floor(s[0]/TRACK_BUCKET),hi=Math.floor(s[1]/TRACK_BUCKET);
   if(!Number.isFinite(lo)||!Number.isFinite(hi)||hi-lo>2048){always.push(n);continue;}
   for(let b=lo;b<=hi;b++){let list=buckets.get(b);if(!list)buckets.set(b,list=[]);list.push(n);}}
  ix=owner.liveTrackIndex={replay,length:replay.length,keyA,keyB,buckets,always,list:[]};
 }
 const list=ix.list,bucket=ix.buckets.get(Math.floor(clock/TRACK_BUCKET))||NO_TRACKS,always=ix.always;list.length=0;
 for(let i=0,j=0;i<bucket.length||j<always.length;){const n=j>=always.length||i<bucket.length&&bucket[i]<always[j]?bucket[i++]:always[j++];list.push(replay[n]);}
 if(accepts&&window.HaloPrototype?.trackIndexCheck===true){const listed=new Set(list),c=window.haloTrackIndexCheck??={frames:0,listed:0,missed:0};c.frames++;c.listed+=list.length;for(const t of replay)if(!listed.has(t)&&accepts(t))c.missed++;}
 for(let n=replay.length;n<tracks.length;n++)list.push(tracks[n]);return list;
}
