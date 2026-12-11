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
