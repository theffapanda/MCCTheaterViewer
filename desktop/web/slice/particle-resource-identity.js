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

// When the particles of a game effect's event are first drawn, measured on the engine (12-15; halo3.dll 0x1802258F8 spawns a
// burst with dt 0, so every particle is born with age 0):
//  - the effect is created on the tick after its film event (event clock + 1), and an event of the effect whose delay ends
//    within a tick fires in that tick: floor(delay);
//  - a particle with a collision controller is stepped by the CPU in the same tick: it is one tick old when first drawn;
//  - every other particle is held one frame by the update shader ("a hack to allow one frame of no updating after spawn",
//    H3EK particle_update_hlsl): it is drawn with age 0 first.
export const particleCollides=layer=>!!layer.movement?.controllers?.some(c=>c.type===1);
// Layer delay in seconds for an effect keyed by its film event's clock. A colliding layer's births count from one tick
// earlier; equipmentParticles draws no such particle younger than one tick.
export function eventParticleDelay(layer,delay){return (Math.floor(delay*60+1e-6)+(particleCollides(layer)?0:1))/60;}
// Same, applied once to the layers of a loaded effect profile. base: ticks already added to the event key by its owner.
const eventTimed=new WeakSet();
export function applyEventParticleDelays(layers,base=0){for(const layer of layers||[]){if(eventTimed.has(layer)||!Number.isFinite(layer.delay))continue;eventTimed.add(layer);layer.delay=eventParticleDelay(layer,layer.delay)-base/60;}}

// Cheap invalidation for preparation owners; shader readiness remains owned by
// their renderer/world context. Changes only at source-holder lifecycle edges.
let resourceRevision=0;
export const effectResourceRevision=()=>resourceRevision;
export function markEffectResourcesChanged(){resourceRevision++;}
