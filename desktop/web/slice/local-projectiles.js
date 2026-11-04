// Missing local-player replication: inventory proves the shot, not its path.
// Keep reconstructed tracks separate from the immutable decoded recording.
import {playerTimeline} from './player-timeline.js';
export class LocalProjectiles {
 // lightVolumeTags: projectile tags whose only visual may be an attached light
 // volume. Barrels without TracksFiredProjectile (e.g. plasma bolts) leave no
 // projectile object in the film, so the recorded shot supplies the path.
 constructor(replay,assets,sample,collision,lightVolumeTags=new Set()){
  this.replay=replay;this.assets=assets;this.lightVolumeTags=lightVolumeTags;this.sample=sample;this.collision=collision;this.cache=new Map();
  this.setShotInputs(replay.shots||[]);
 }
 // Use the same accepted/reconstructed fire timeline as muzzle effects. It can
 // arrive after scene creation; discard paths computed from the older inputs.
 setShotInputs(shots,recorderFire=null){
  if(this.shotInputs===shots&&this.recorderFire===recorderFire)return;
  this.shotInputs=shots;this.recorderFire=recorderFire;this.cache.clear();this.shots=[];
  const {replay,assets,lightVolumeTags}=this;
  const weapons=new Map(Object.values(assets.weapons||{}).map(w=>[w.weaponTagIndex,w]));
  const missile=barrel=>barrel?.projectile?.includes('\\missile_pod\\');
  const bruteShot=barrel=>barrel?.projectile?.includes('\\brute_shot\\');
  // Tracked barrels replicate their projectile object (and may steer); only
  // untracked straight-flight barrels are rebuilt from the recorded shot.
  const lightVolume=barrel=>barrel&&!barrel.instantaneous&&lightVolumeTags.has(barrel.projectileTagIndex)&&!/TracksFiredProjectile/.test(barrel.flags?.Halo3||'')&&!/Steering|CanTrack/.test(assets.projectiles?.[barrel.projectile]?.flags||'');
  const hasProjectile=(track,barrel,key,from=key)=> (replay.projectiles||[]).some(p=>p.ownerSlot===track.slot&&p.tagIndex===barrel.projectileTagIndex&&p.start[0]>=from[0]-3&&p.start[0]<=key[0]+3&&p.start[0]>=track.start[0]&&(!track.end||p.start[0]<=track.end[0]));
  for(const shot of shots){
   const barrel=weapons.get(shot.weaponTagIndex)?.barrels?.[shot.barrel||0];if(shot.empty||!missile(barrel)&&!bruteShot(barrel)&&!lightVolume(barrel))continue;
   const track=replay.tracks.find(t=>t.lifetime===shot.lifetime),key=[shot.clock,shot.order??0];
   if(track&&!hasProjectile(track,barrel,key))this.shots.push({key,track,barrel,origin:shot.origin,direction:shot.direction,
    identity:[...key,shot.weaponTagIndex,shot.weaponSlot??'',shot.barrel??0,shot.sourceBit??'',this.shots.length].join(':'),
    provenance:(shot.recorderFire?'recorder-fire-simulation':'recorded-shot')+(missile(barrel)?'/unguided-reconstruction':'/tag-ballistic-reconstruction')});
  }
  for(const track of replay.tracks){let previous;
   for(const row of track.inventory||[]){const w=row.weapons?.[row.primary],old=previous?.weapons?.[previous.primary],barrel=weapons.get(w?.tagIndex)?.barrels?.[0];
    if((bruteShot(barrel)||missile(barrel))&&row.primary===previous?.primary&&w.tagIndex===old?.tagIndex&&old.loaded-w.loaded===1&&recorderFire?.resolves?.(track.id,w.tagIndex)!==true){
     const recorded=shots.some(s=>s.lifetime===track.lifetime&&s.weaponTagIndex===w.tagIndex&&Math.abs(s.clock-row.key[0])<=3)||(replay.projectiles||[]).some(p=>p.ownerSlot===track.slot&&p.tagIndex===barrel.projectileTagIndex&&Math.abs(p.start[0]-row.key[0])<=3);
     if(!recorded&&!hasProjectile(track,barrel,row.key,previous.key)&&!this.shots.some(s=>s.track===track&&s.barrel===barrel&&s.key[0]>=previous.key[0]&&s.key[0]<=row.key[0]+3))this.shots.push({key:row.key,track,barrel,provenance:missile(barrel)?'inventory-decrement/unguided-reconstruction':'inventory-decrement/map-collision'});
    }previous=row;
   }
  }
 }
 build(shot){
  const {key,track,barrel:b}=shot,s=this.sample(track,key[0],key[1]),finite3=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
  const commandDirection=Array.isArray(this.replay.playerInputFrames)&&Number.isInteger(track.slot)?playerTimeline(this.replay.playerInputFrames,track).frame(key[0],key[1]).direction:null;
  // Recorded shot rays already include aiming adjustments. A missing ray uses
  // the shooter's command at fire order, as does the first-person camera.
  const recordedDirection=finite3(shot.direction)?shot.direction:commandDirection??s?.aim?.direction;
  const origin=finite3(shot.origin)?shot.origin:finite3(s?.position)?s.position.map((x,i)=>x+(i===2?.62:0)):null;
  if(!origin||!finite3(recordedDirection)||!(b.initialVelocity>0)||!Number.isFinite(b.initialVelocity))return null;
  const length=Math.hypot(...recordedDirection);if(!(length>0)||!Number.isFinite(length))return null;
  const direction=recordedDirection.map(x=>x/length),positions=[],orientations=[],start=[...key],datum='local:'+track.lifetime+':'+(shot.identity??key.join(':')),result={datum,start,tagIndex:b.projectileTagIndex,positions,orientations,transitions:[],reconstructed:true,provenance:shot.provenance,steeringKnown:false};
  // Film unit positions are the body origin; the normal standing eye is .62 wu.
  let p=[...origin],velocity=direction.map(x=>x*b.initialVelocity),distance=0,impact=null;
  const maximum=b.maximumRange>0?b.maximumRange:100;
  for(let step=0;step<=600;step++){
   const clock=key[0]+step,forward=velocity.map(x=>x/Math.hypot(...velocity)),side=[-forward[1],forward[0],0],sl=Math.hypot(...side),left=sl>1e-8?side.map(x=>x/sl):[0,1,0],up=[forward[1]*left[2]-forward[2]*left[1],forward[2]*left[0]-forward[0]*left[2],forward[0]*left[1]-forward[1]*left[0]];
   positions.push([clock,key[1],0,...p,0,0]);orientations.push({key:[clock,key[1]],forward,left,up});
   if(distance>=maximum||step===600){result.end=[clock,key[1]];impact={key:result.end,position:p,direction:forward,normal:[0,0,1],variant:'air'};break;}
   const next=p.map((x,i)=>x+velocity[i]/60),hit=this.collision(p,next),segment=Math.hypot(...next.map((x,i)=>x-p[i]));
   if(hit){const fraction=Math.min(1,Math.hypot(...hit.position.map((x,i)=>x-p[i]))/segment),endClock=clock+fraction;result.end=[endClock,key[1]];positions.push([endClock,key[1],0,...hit.position,0,0]);impact={key:result.end,position:hit.position,direction:forward,normal:hit.normal,variant:'ground'};break;}
   distance+=segment;p=next;
   const lo=b.accelerationRange?.Lower||0,hi=b.accelerationRange?.Upper||0,t=hi>lo?Math.max(0,Math.min(1,(distance-lo)/(hi-lo))):0,speed=b.initialVelocity+(b.finalVelocity-b.initialVelocity)*t;
   velocity=forward.map(x=>x*speed);velocity[2]-=4.17*(b.airGravityScale||0)/60;
  }
  return {track:result,impact:impact&&{...impact,id:datum+':impact',kind:b.projectile,projectileTagIndex:b.projectileTagIndex,reconstructed:true}};
 }
 at(clock,order=Infinity){
  const tracks=[],impacts=[];
  for(const shot of this.shots){if(shot.key[0]>clock||shot.key[0]===clock&&shot.key[1]>order||clock-shot.key[0]>900)continue;
   let item=this.cache.get(shot);if(item===undefined){item=this.build(shot);this.cache.set(shot,item);}if(!item)continue;tracks.push(item.track);if(item.impact)impacts.push(item.impact);
  }return {tracks,impacts};
 }
}
