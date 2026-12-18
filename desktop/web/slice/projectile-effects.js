import * as T from './three.module.js';
import { GrenadeEffects } from './grenade-effects.js';
import {timedParticleLayer} from './particle-resource-identity.js';
import {liveTracks} from './native-effect-meshes.js';

// An effect location on a projectile, halo3.dll 0x18014F620: the location's name is looked up as a marker of the object
// (0x180343D74). "root" without such a marker is the object's own frame; "replace" (string id 0x1F6) is the marker the effect is
// attached to (effect +0x10); any other name the model lacks gives no location, so nothing is drawn there. The marker's rotation
// counts: the rocket's and missile's "exhaust" point backwards. Null = no location.
export function projectileLocation(model,name,attachmentMarker,position,basis){
 if(name==='replace')name=attachmentMarker;
 const point=model?.userData.nativeMarkers?.[name],turn=model?.userData.nativeMarkerRotations?.[name];
 if(!point||!turn)return !name||name==='root'||name==='invalid'?{position,...basis}:null;
 const along=v=>[0,1,2].map(i=>basis.forward[i]*v.x+basis.left[i]*v.y+basis.up[i]*v.z),q=new T.Quaternion(...turn),offset=along(new T.Vector3(...point));
 return {position:position.map((p,i)=>p+offset[i]),forward:along(new T.Vector3(1,0,0).applyQuaternion(q)),left:along(new T.Vector3(0,1,0).applyQuaternion(q)),up:along(new T.Vector3(0,0,1).applyQuaternion(q))};
}

// Emit only along recorded projectile tracks. Shot queues do not create bodies.
export class ProjectileEffects extends GrenadeEffects {
 setRegistry(tags,models){this.tags=tags;this.models=models;this.orientationKeys=new WeakMap();}
 keys(track){const rows=track.orientations||[];let entry=this.orientationKeys.get(track);if(!entry||entry.rows!==rows||entry.length!==rows.length){entry={rows,length:rows.length,keys:rows.map(o=>o.key)};this.orientationKeys.set(track,entry);}return entry.keys;}
 // The layer's emitter frame: the recorded orientation turned by the rotation of the marker its location names.
 basis(track,clock,layer=null){const rows=track.orientations||[],index=(window.HaloHost||window.parent).HaloPlayback.lastIndex(this.keys(track),clock,Infinity),orientation=rows[index];if(!orientation)return null;
  const frame=layer&&projectileLocation(this.models?.[this.tags?.[track.tagIndex]],layer.marker,null,[0,0,0],orientation)||orientation;return [frame.forward,frame.left,frame.up];}
 origin(track,clock,layer,order=Infinity){
  const P=(window.HaloHost||window.parent).HaloPlayback,sample=(window.HaloHost||window.parent).HaloProjectiles.positionAt(track,clock,order);
  if(!sample)return null;let position=sample.position.slice();
  const orientation=(track.orientations||[])[P.lastIndex(this.keys(track),clock,order)];
  const marker=this.models?.[this.tags?.[track.tagIndex]]?.userData.nativeMarkers?.[layer.marker];
  if(marker&&orientation){const offset=new T.Vector3(...marker).applyMatrix4(new T.Matrix4().makeBasis(new T.Vector3(...orientation.forward),new T.Vector3(...orientation.left),new T.Vector3(...orientation.up)));position=position.map((v,j)=>v+offset.getComponent(j));}
  return position;
 }
 updateTracks(tracks,clock,order){
  const events=[];
  // Drawn from its start until its end plus the flight's lifetime (+1 tick of slack; no end: every tick).
  const sourceOf=track=>{const source=this.data?.flights?.[this.tags?.[track.tagIndex]];return !source?.layers.length||source.flags?.includes('TravelsInstantaneously')?null:source;};
  const accepts=track=>{const source=sourceOf(track);if(!source)return false;const duration=((track.end?.[0]??clock)-track.start[0])/60;return !(clock<track.start[0]||clock>=track.start[0]+60*(duration+source.lifetime));};
  const live=liveTracks(this,tracks,clock,this.data,this.tags,track=>{const source=sourceOf(track);if(!source)return null;return [track.start[0],track.end?track.end[0]+60*source.lifetime+1:Infinity];},accepts);
  for(let k=0,n=live?live.length:tracks?.length||0;k<n;k++){const track=live?live[k]:tracks[k];
   const source=this.data?.flights?.[this.tags?.[track.tagIndex]];
   if(!source?.layers.length||source.flags?.includes('TravelsInstantaneously'))continue;
   const duration=((track.end?.[0]??clock)-track.start[0])/60;
   const lifetime=duration+source.lifetime;
   if(clock<track.start[0]||clock>=track.start[0]+60*lifetime)continue;
   const age=(clock-track.start[0])/60;
   for(const [index,layer]of source.layers.entries()){
    // Attached effects repeat their authored event loop while the owner exists.
    // Reconstruct only cycles whose particles can still be alive at this clock.
    const period=layer.loopPeriod||0,maximumLife=Math.max(layer.life,...(layer.lifeBounds||[]));
    const first=period?Math.max(0,Math.floor((age-layer.delay-layer.duration-maximumLife)/period)):0;
    const last=period?Math.max(0,Math.floor((Math.min(age,duration)-layer.delay)/period)):0;
    for(let cycle=first;cycle<=last;cycle++){
     const delay=layer.delay+cycle*period;
     if(delay>duration||track.end&&delay>=duration)continue;
     const layers=[timedParticleLayer(layer,delay,layer.duration,Math.max(0,Math.min(layer.duration,duration-delay)))];
     const sampleOrder=t=>t===clock?order:Infinity;
     events.push({id:'flight:'+track.datum+':'+track.start.join(':')+':'+index+':'+cycle,key:track.start,emissionEnd:track.end?duration:undefined,definition:{layers,lifetime},sampleBirthOrigin:(layer,born)=>this.origin(track,born,layer,sampleOrder(born)),sampleOrigin:(layer,born)=>{const t=layer.coordinateSystem==='Local'?Math.min(clock,track.end?.[0]??clock):born;return this.origin(track,t,layer,sampleOrder(t));},sampleSystemOrigin:layer=>{const t=Math.min(clock,track.end?.[0]??clock);return this.origin(track,t,layer,sampleOrder(t));},sampleBasis:(layer,born)=>this.basis(track,layer.coordinateSystem==='Local'?Math.min(clock,track.end?.[0]??clock):born,layer)});
    }
   }
  }
  const result=super.update(events,clock,order,60);
  return {projectileEffects:result.explosions,projectileParticles:result.explosionParticles,unresolvedProjectileLighting:result.unresolvedParticleLighting,unresolvedProjectileEnvironment:result.unresolvedParticleEnvironment};
 }
}
