// The installed maps may omit a graph action even when its resource bytes are
// shared with the canonical evaluator. Keep evaluator-local indices, but only
// select actions proven present in the active map's graph.
export function availableNativeRoute(mapRoutes,route){
 if(!mapRoutes)return route.index;
 const mapRoute=mapRoutes[route.name];
 if(!mapRoute)return null;
 if(!Number.isInteger(mapRoute.animationIndex)||!/^([a-f0-9]{64})$/.test(mapRoute.resourceSha256))
  throw Error('Unverified map-native locomotion route '+route.name);
 return route.index;
}
