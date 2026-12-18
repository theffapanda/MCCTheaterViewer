import {EquipmentScene} from './equipment-scene.js';
import {applyEventParticleDelays} from './particle-resource-identity.js';

// Reuse the native emitter evaluator/material pipeline with film-timed effect
// instances. Particle RNG, light and decal composition remain reconstruction.
export class MissilePodEffects {
 constructor(scene,refresh){this.renderer=new EquipmentScene(scene,refresh);}
 async load(mapHash){
  const index=await fetch(new URL('assets/missile-pod-effects-index.json',import.meta.url)).then(r=>{if(!r.ok)throw Error('Missile pod effect index unavailable');return r.json();});
  const entry=index.maps[mapHash];if(!entry)return;
  const url=new URL('assets/'+entry.file,import.meta.url),profile=await fetch(url).then(r=>{if(!r.ok)throw Error('Missile pod effects unavailable');return r.json();});
  if(profile.sourceMapHash!==mapHash)throw Error('Missile pod effect map mismatch');
  for(const d of profile.assets.definitions||[])applyEventParticleDelays(d.effects?.nativeParticles);
  this.profile=profile;this.routes=Object.fromEntries(profile.assets.definitions.map(d=>[d.kind,d.tagIndex]));
  await this.renderer.prepareResources({scene:{equipment:profile.assets},sourceUrl:url.href});
 }
 update(detonations,shots,localShots,replay,clock,order){
  if(!this.profile)return {missilePodParticles:0};
  const objects=[],seen=new Set(),profile=this.profile;
  const add=(key,kind,position,direction,id)=>{
   if(!position?.every(Number.isFinite)||key[0]>clock||clock-key[0]>600||!this.routes[kind])return;
   const identity=id+':'+key.join(':');if(seen.has(identity))return;seen.add(identity);
   const length=Math.hypot(...(direction||[])),forward=length>0?direction.map(v=>v/length):[1,0,0];
   let left=[-forward[1],forward[0],0],n=Math.hypot(...left);left=n>1e-8?left.map(v=>v/n):[0,1,0];
   const up=[forward[1]*left[2]-forward[2]*left[1],forward[2]*left[0]-forward[0]*left[2],forward[0]*left[1]-forward[1]*left[0]];
   objects.push({lifetime:identity,start:key,end:[key[0]+600,0],tagIndex:this.routes[kind],positions:[[...key,0,...position,0,0]],orientations:[{key,forward,left,up}],attachments:[]});
  };
  for(const event of detonations||[])if(event.kind===profile.projectile||event.projectileTagIndex===profile.projectileTag)
   // Blast keys are the creation tick (decoder-worker.js: event clock + 1); the layers count from the event clock.
   add([Math.ceil(event.key[0]-1e-6)-1,event.key[1]],event.variant,event.position,event.normal||event.direction,event.id||'detonation');
  const fire=(shot,track)=>{
   if(shot.clock>clock||clock-shot.clock>600)return;
   const sample=(!shot.origin||!shot.direction)&&track?(window.HaloHost||window.parent).HaloPlayback.sampleTrack(track,shot.clock,{order:shot.order??0,interpolate:true,interpolateAim:true,staleAfter:Infinity}):null;
   add([shot.clock,shot.order??0],'fire',shot.origin||sample?.position?.map((v,i)=>v+(i===2?.55:0)),shot.direction||sample?.aim?.direction,'fire:'+shot.lifetime);
  };
  for(const shot of shots||[])if(shot.weaponTagIndex===profile.weaponTag)fire(shot,replay?.tracks.find(t=>t.lifetime===shot.lifetime));
  for(const shot of localShots||[])if(shot.barrel.projectileTagIndex===profile.projectileTag)fire({clock:shot.key[0],order:shot.key[1],origin:shot.origin,direction:shot.direction,lifetime:shot.track.lifetime},shot.track);
  const state=this.renderer.update({objects,units:[]},clock,order,60);
  return {missilePodParticles:state.particles||0,missilePodEffects:state.visible||0,missilePodEffectDiagnostics:state.diagnostics||[]};
 }
 dispose(){this.renderer.dispose();}
}
