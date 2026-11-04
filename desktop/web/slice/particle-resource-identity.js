// Timing overrides are presentation instances of one authored shader resource.
// Keep their enumerable source fields/provenance intact; never merge unrelated
// layers merely because their textures or shader keys happen to match.
const authoredLayers=new WeakMap();
export const particleResourceLayer=layer=>authoredLayers.get(layer)||layer;
export function timedParticleLayer(layer,delay,sourceDuration,duration){
 const instance={...layer,delay,sourceDuration,duration};
 authoredLayers.set(instance,particleResourceLayer(layer));
 return instance;
}

// Cheap invalidation for preparation owners; shader readiness remains owned by
// their renderer/world context. Changes only at source-holder lifecycle edges.
let resourceRevision=0;
export const effectResourceRevision=()=>resourceRevision;
export function markEffectResourcesChanged(){resourceRevision++;}
