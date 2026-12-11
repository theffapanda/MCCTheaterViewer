import * as T from './three.module.js';
import { GrenadeEffects } from './grenade-effects.js';
import {timedParticleLayer} from './particle-resource-identity.js';

// Emit only along recorded projectile tracks. Shot queues do not create bodies.
export class ProjectileEffects extends GrenadeEffects {
 setRegistry(tags,models){this.tags=tags;this.models=models;this.orientationKeys=new WeakMap();}
 keys(track){const rows=track.orientations||[];let entry=this.orientationKeys.get(track);if(!entry||entry.rows!==rows||entry.length!==rows.length){entry={rows,length:rows.length,keys:rows.map(o=>o.key)};this.orientationKeys.set(track,entry);}return entry.keys;}
 basis(track,clock){const rows=track.orientations||[],index=(window.HaloHost||window.parent).HaloPlayback.lastIndex(this.keys(track),clock,Infinity),orientation=rows[index];return orientation?[orientation.forward,orientation.left,orientation.up]:null;}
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
  for(const track of tracks||[]){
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
     events.push({id:'flight:'+track.datum+':'+track.start.join(':')+':'+index+':'+cycle,key:track.start,emissionEnd:track.end?duration:undefined,definition:{layers,lifetime},sampleBirthOrigin:(layer,born)=>this.origin(track,born,layer,sampleOrder(born)),sampleOrigin:(layer,born)=>{const t=layer.coordinateSystem==='Local'?Math.min(clock,track.end?.[0]??clock):born;return this.origin(track,t,layer,sampleOrder(t));},sampleBasis:(layer,born)=>this.basis(track,layer.coordinateSystem==='Local'?Math.min(clock,track.end?.[0]??clock):born)});
    }
   }
  }
  const result=super.update(events,clock,order,60);
  return {projectileEffects:result.explosions,projectileParticles:result.explosionParticles,unresolvedProjectileLighting:result.unresolvedParticleLighting,unresolvedProjectileEnvironment:result.unresolvedParticleEnvironment};
 }
}
