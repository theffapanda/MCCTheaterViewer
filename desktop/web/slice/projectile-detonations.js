import {EquipmentScene} from './equipment-scene.js';
import {applyEventParticleDelays} from './particle-resource-identity.js';

// Event 32 requests a supercombine. Only event 4 accepts a detonation.
export function projectileDetonationRecords(events,profile){
 const result=[],seen=new Set();
 for(const event of events||[]){
  if(event.type!==4)continue;
  const p=event.payload??event.blast,tag=p?.projectileDefinition?.tagIndex,route=profile?.projectiles?.[tag];
  if(!route||!(p.flags&3))continue;
  const variant=p.flags&2?'super':p.flags&16?'air':'ground',effect=route.routes[variant],point=p.position;
  if(!Number.isInteger(effect)||point?.space!=='map'||point.xyz?.length!==3||!point.xyz.every(Number.isFinite))continue;
  const limit=2**point.bitsPerAxis-1;
  if(!Number.isFinite(limit)||point.quantized?.length!==3||point.quantized.some(q=>!Number.isFinite(q)||q<=0||q>=limit))continue;
  const key=[event.clock,event.order??0];if(!key.every(Number.isFinite))continue;
  const id=[...key,event.sourceBit,tag].join(':');if(seen.has(id))continue;seen.add(id);
  result.push({id,key,tagIndex:effect,projectileTagIndex:tag,variant,position:point.xyz,direction:p.normal?.direction??p.direction?.direction});
 }
 return result.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
}

export class ProjectileDetonations {
 constructor(scene,refresh){this.renderer=new EquipmentScene(scene,refresh);}
 async load(mapHash){
  const read=async url=>{const r=await fetch(url);if(!r.ok)throw Error('Projectile detonation assets unavailable: '+url);return r.json();};
  const index=await read(new URL('assets/projectile-detonations-index.json',import.meta.url)),entry=index.maps[mapHash];if(!entry)return;
  const url=new URL('assets/'+entry.file,import.meta.url),profile=await read(url);
  if(profile.schema!=='halo3-projectile-detonations/v1'||profile.sourceMapHash!==mapHash)throw Error('Projectile detonation map mismatch');
  for(const d of profile.assets.definitions||[])applyEventParticleDelays(d.effects?.nativeParticles);
  this.profile=profile;
  await this.renderer.prepareResources({scene:{equipment:profile.assets},sourceUrl:url.href});
 }
 update(events,clock,order=Infinity,reconstructed=[]){
  if(!this.profile)return {projectileDetonationParticles:0,projectileDetonations:0};
  if(this.events!==events||this.eventCount!==events?.length){this.events=events;this.eventCount=events?.length;this.records=projectileDetonationRecords(events,this.profile);}
  const objects=[],records=[...this.records];let reconstructedCount=0;
  for(const impact of reconstructed){
   const effect=this.profile.projectiles[impact.projectileTagIndex]?.routes[impact.variant];
   if(!impact.reconstructed||!Number.isInteger(effect)||impact.position?.length!==3||!impact.position.every(Number.isFinite)||!impact.key?.every(Number.isFinite))continue;
   // The accepted event owns the blast when both paths cover the same impact.
   if(this.records.some(e=>e.projectileTagIndex===impact.projectileTagIndex&&Math.abs(e.key[0]-impact.key[0])<=3&&Math.hypot(...e.position.map((v,i)=>v-impact.position[i]))<.5))continue;
   // A reconstructed contact is the engine's creation tick itself: one after the event clock a recorded blast would carry.
   records.push({id:impact.id,key:[Math.ceil(impact.key[0]-1e-6)-1,impact.key[1]],tagIndex:effect,projectileTagIndex:impact.projectileTagIndex,position:impact.position,direction:impact.normal??impact.direction,reconstructed:true});
  }
  records.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
  for(const e of records){
   // This is an upper bound for residency; native emitter timing controls visibility.
   if(e.key[0]>clock||e.key[0]===clock&&e.key[1]>order)break;
   if(clock-e.key[0]>600)continue;
   if(e.reconstructed)reconstructedCount++;
   const n=Math.hypot(...(e.direction||[])),forward=n>0?e.direction.map(v=>v/n):[1,0,0];
   let left=[-forward[1],forward[0],0],length=Math.hypot(...left);left=length>1e-8?left.map(v=>v/length):[0,1,0];
   const up=[forward[1]*left[2]-forward[2]*left[1],forward[2]*left[0]-forward[0]*left[2],forward[0]*left[1]-forward[1]*left[0]];
   objects.push({lifetime:'projectile-detonation:'+e.id,start:e.key,end:[e.key[0]+600,0],tagIndex:e.tagIndex,positions:[[...e.key,0,...e.position,0,0]],orientations:[{key:e.key,forward,left,up}],attachments:[]});
  }
  this.renderer.timerPrefix='det';if(window.HaloPrototype?.drawPhaseTimings===true){const p=globalThis.__h3OverlayParts??(globalThis.__h3OverlayParts={}),e=p['det:objects']??(p['det:objects']=[0,0,0]);e[0]++;e[1]+=objects.length;}
  const state=this.renderer.update({objects,units:[]},clock,order,60);
  return {projectileDetonationParticles:state.particles||0,projectileDetonations:state.visible||0,reconstructedProjectileDetonations:reconstructedCount,projectileDetonationDiagnostics:state.diagnostics||[],unsupportedProjectileDetonationParts:this.profile.warnings?.length??0};
 }
 dispose(){this.renderer.dispose();}
}
