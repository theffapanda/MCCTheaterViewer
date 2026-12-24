// Missing local-player replication: inventory proves the shot, not its path.
// Keep reconstructed tracks separate from the immutable decoded recording.
import {playerTimeline} from './player-timeline.js';
import {roundCollidesLocally,matchRoundUnitHits,directionToPoint,startDepthTicks,ROUND_GRAVITY} from './flying-round-hits.js';
export class LocalProjectiles {
 // lightVolumeTags: projectile tags whose only visual may be an attached light
 // volume. Barrels without TracksFiredProjectile (e.g. plasma bolts) leave no
 // projectile object in the film, so the recorded shot supplies the path.
 constructor(replay,assets,sample,collision,lightVolumeTags=new Set()){
  this.replay=replay;this.assets=assets;this.lightVolumeTags=lightVolumeTags;this.sample=sample;this.collision=collision;this.cache=new Map();globalThis.__h3LocalProjectiles=this;
  this.setShotInputs(replay.shots||[]);
 }
 // Use the same accepted/reconstructed fire timeline as muzzle effects. It can
 // arrive after scene creation; discard paths computed from the older inputs.
 setShotInputs(shots,recorderFire=null,weaponState=null){
  if(this.shotInputs===shots&&this.recorderFire===recorderFire&&this.weaponState===weaponState)return;
  this.shotInputs=shots;this.recorderFire=recorderFire;this.weaponState=weaponState;this.cache.clear();this.shots=[];this.warmCursor=null;this.warmLeft=0;this.warmed=0;
  const {replay,assets,lightVolumeTags}=this;
  const weapons=new Map(Object.values(assets.weapons||{}).map(w=>[w.weaponTagIndex,w]));
  const missile=barrel=>barrel?.projectile?.includes('\\missile_pod\\');
  const bruteShot=barrel=>barrel?.projectile?.includes('\\brute_shot\\');
  // A shot is rebuilt only when the film holds no projectile object for it (hasProjectile). A barrel with
  // TracksFiredProjectile and prediction None (charged plasma bolt) replicates its object, so a missing one is
  // never fabricated. With prediction Continuous (needler) every client fires it itself and no object reaches
  // the film (Guardian FDB647AF: 37 needler shots, 0 needler_shard objects); its steering toward the firing
  // target (projectile guided angular velocity, aim-assist target) is not exported, so it rebuilds unguided
  // along the shot ray.
  // The rebuilt body is drawn through its light volume or its contrail (native-shot-effects draws a flying
  // projectile's contrail along its track only). Assault rifle, machinegun and chaingun turret bullets
  // (Continuous, no TracksFiredProjectile, no light volume) carry only a contrail, so without this none of
  // their bullets was drawn (Citadel EE486537: recorder 46 AR rounds, 0 assault_rifle_bullet objects).
  const tracked=barrel=>/TracksFiredProjectile/.test(barrel?.flags?.Halo3||'');
  const drawn=barrel=>lightVolumeTags.has(barrel.projectileTagIndex)||barrel.contrails?.length>0;
  const lightVolume=barrel=>barrel&&!barrel.instantaneous&&drawn(barrel)&&(!tracked(barrel)||barrel.predictionType==='Continuous')&&!/Steering|CanTrack/.test(assets.projectiles?.[barrel.projectile]?.flags||'');
  const hasProjectile=(track,barrel,key,from=key)=> (replay.projectiles||[]).some(p=>p.ownerSlot===track.slot&&p.tagIndex===barrel.projectileTagIndex&&p.start[0]>=from[0]-3&&p.start[0]<=key[0]+3&&p.start[0]>=track.start[0]&&(!track.end||p.start[0]<=track.end[0]));
  for(const shot of shots){
   const barrel=weapons.get(shot.weaponTagIndex)?.barrels?.[shot.barrel||0];if(shot.empty||!missile(barrel)&&!bruteShot(barrel)&&!lightVolume(barrel))continue;
   const track=replay.tracks.find(t=>t.lifetime===shot.lifetime),key=[shot.clock,shot.order??0];
   if(track&&!hasProjectile(track,barrel,key))this.shots.push({key,track,barrel,origin:shot.origin,direction:shot.direction,input:shot,
    identity:[...key,shot.weaponTagIndex,shot.weaponSlot??'',shot.barrel??0,shot.sourceBit??'',this.shots.length].join(':'),
    provenance:(shot.recorderFire?'recorder-fire-simulation':'recorded-shot')+(missile(barrel)||tracked(barrel)?'/unguided-reconstruction':'/tag-ballistic-reconstruction')});
  }
  for(const track of replay.tracks){let previous;
   for(const row of track.inventory||[]){const w=row.weapons?.[row.primary],old=previous?.weapons?.[previous.primary],barrel=weapons.get(w?.tagIndex)?.barrels?.[0];
    if((bruteShot(barrel)||missile(barrel))&&row.primary===previous?.primary&&w.tagIndex===old?.tagIndex&&old.loaded-w.loaded===1&&recorderFire?.resolves?.(track.id,w.tagIndex)!==true){
     const recorded=shots.some(s=>s.lifetime===track.lifetime&&s.weaponTagIndex===w.tagIndex&&Math.abs(s.clock-row.key[0])<=3)||(replay.projectiles||[]).some(p=>p.ownerSlot===track.slot&&p.tagIndex===barrel.projectileTagIndex&&Math.abs(p.start[0]-row.key[0])<=3);
     if(!recorded&&!hasProjectile(track,barrel,row.key,previous.key)&&!this.shots.some(s=>s.track===track&&s.barrel===barrel&&s.key[0]>=previous.key[0]&&s.key[0]<=row.key[0]+3))this.shots.push({key:row.key,track,barrel,provenance:missile(barrel)?'inventory-decrement/unguided-reconstruction':'inventory-decrement/map-collision'});
    }previous=row;
   }
  }
  // Rounds the film has no impact for (flying-round-hits.js). Missile pod and brute shot rounds end through their detonations.
  // HaloPrototype.flyingRoundHits=false flies every round to the map as before and creates no effects for them.
  this.flights=globalThis.window?.HaloPrototype?.flyingRoundHits===false?[]:this.shots.filter(s=>roundCollidesLocally(s.barrel)&&!missile(s.barrel)&&!bruteShot(s.barrel));
  this.unitHits=matchRoundUnitHits({rounds:this.flights,events:replay.events,tracks:replay.tracks,vehicles:replay.vehicles?.vehicles,pathOf:shot=>this.path(shot),
   // A round without impact damage does its damage when it detonates on what it hit (the Brute Chopper's).
   damageOf:shot=>{const damage=weaponState?.weapons?.[shot.input?.weaponTagIndex]?.projectileDamage?.[shot.input?.barrel||0];return damage?.impactDamage?.tagIndex??damage?.detonationDamage?.tagIndex;}});
 }
 // Start and unit direction of a shot's path from the film alone: the shot's own ray, else the shooter's sampled eye and command.
 path(shot){
  if(shot.path!==undefined)return shot.path;
  const {key,track}=shot,finite3=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite),s=finite3(shot.origin)&&finite3(shot.direction)?null:this.sample(track,key[0],key[1]);
  const command=finite3(shot.direction)?null:Array.isArray(this.replay.playerInputFrames)&&Number.isInteger(track.slot)?playerTimeline(this.replay.playerInputFrames,track).frame(key[0],key[1])?.direction:null;
  const direction=finite3(shot.direction)?shot.direction:command??s?.aim?.direction,origin=finite3(shot.origin)?shot.origin:finite3(s?.position)?s.position.map((x,i)=>x+(i===2?.62:0)):null;
  const length=finite3(direction)?Math.hypot(...direction):0;
  return shot.path=origin&&length>0&&shot.barrel.initialVelocity>0?{origin,direction:direction.map(x=>x/length)}:null;
 }
 // The rounds that reach no unit, for the map impact records (native-map-shot-hits.js), and those that do, for the unit hit scene.
 mapRounds(){
  const rounds=[];
  for(const shot of this.flights||[]){if(this.unitHits.has(shot))continue;const path=this.path(shot);if(path)rounds.push({...path,key:shot.key,barrel:shot.barrel,id:shot.identity,lead:shot.input?.recorderFire?1:0,sourceBit:shot.input?.sourceBit??null});}
  return rounds;
 }
 unitRounds(){
  const rounds=[];
  for(const [shot,hit]of this.unitHits||[]){if(!hit.track)continue;const path=this.path(shot),toward=path&&directionToPoint(path.origin,hit.point,shot.barrel);if(!toward)continue;
   const ticks=toward.distance/shot.barrel.initialVelocity*60-startDepthTicks(shot.barrel);
   rounds.push({...hit,origin:path.origin,direction:toward.direction,key:[Math.max(shot.key[0],Math.ceil(shot.key[0]+ticks-(shot.input?.recorderFire?1:0))),shot.key[1]],barrel:shot.barrel,weaponTagIndex:shot.input?.weaponTagIndex??null,id:shot.identity});}
  return rounds;
 }
 // nativeStart: the projectile's native creation point (native-projectile-origin.js: the eye line
 // at the barrel marker's depth plus the first person offset, 0x1803524B0). A shot's own origin
 // is that line at depth 0, the eye itself.
 // shooterVelocity: the part of the shooter's velocity along the shot adds to the projectile's speed and stays (never below the
 // tag speed); the tag's deceleration runs on the tag speed alone. MCC recordings 12-12, about 100 spikes, plasma bolts, brute
 // shot grenades and assault rifle bullets of six players: speed - tag speed = max(0, velocity . direction) within 0.05 wu/s
 // for most.
 build(shot,nativeStart=null,shooterVelocity=null){
  const {key,track,barrel:b}=shot,s=this.sample(track,key[0],key[1]),finite3=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
  if(finite3(nativeStart))shot={...shot,source:shot,origin:nativeStart};
  const commandDirection=Array.isArray(this.replay.playerInputFrames)&&Number.isInteger(track.slot)?playerTimeline(this.replay.playerInputFrames,track).frame(key[0],key[1]).direction:null;
  // Recorded shot rays already include aiming adjustments. A missing ray uses
  // the shooter's command at fire order, as does the first-person camera.
  const recordedDirection=finite3(shot.direction)?shot.direction:commandDirection??s?.aim?.direction;
  const origin=finite3(shot.origin)?shot.origin:finite3(s?.position)?s.position.map((x,i)=>x+(i===2?.62:0)):null;
  if(!origin||!finite3(recordedDirection)||!(b.initialVelocity>0)||!Number.isFinite(b.initialVelocity))return null;
  const length=Math.hypot(...recordedDirection);if(!(length>0)||!Number.isFinite(length))return null;
  // A round whose damage reached a unit flies to the recorded impact point (its spread is the unrecorded part of the ray) and ends there.
  const unit=this.unitHits?.get(shot.source??shot)??null,toward=unit?directionToPoint(origin,unit.point,b):null;
  const direction=toward?.direction??recordedDirection.map(x=>x/length),positions=[],orientations=[],start=[...key],datum='local:'+track.lifetime+':'+(shot.identity??key.join(':')),inherited=finite3(shooterVelocity)?Math.max(0,shooterVelocity.reduce((sum,x,i)=>sum+x*direction[i],0)):0,result={datum,start,inheritedSpeed:inherited,tagIndex:b.projectileTagIndex,positions,orientations,transitions:[],reconstructed:true,provenance:shot.provenance,steeringKnown:false};
  // MCC creates the projectile in the shot's tick S, moves it one step in that same tick and shows it there: in the picture of tick S
  // (the one with the flash) a simulated shot's bullet is already one step out (recordings 12-12). Its path runs one tick ahead: the
  // barrel at S - 1, never drawn (the track starts at S), kept as the trail's first point.
  const lead=shot.input?.recorderFire?1:0;
  // Film unit positions are the body origin; the normal standing eye is .62 wu.
  let p=[...origin],velocity=direction.map(x=>x*(b.initialVelocity+inherited)),distance=0,tagSpeed=b.initialVelocity,tagDistance=0,impact=null;
  const maximum=b.maximumRange>0?b.maximumRange:100;
  // Without gravity the path is one straight line: a single ray over the farthest reach the
  // steps below can test (maximum plus one step) finds the same first hit as one ray per tick
  // (assault rifle bullets fire 9 per second per shooter; each ray walks the whole map mesh).
  const straight=!(b.airGravityScale>0);let lineHit=null,lineDistance=Infinity;
  if(straight&&!toward){const reach=maximum+2*(Math.max(b.initialVelocity,b.finalVelocity||0)+inherited)/60;
   lineHit=this.collision(p,p.map((x,i)=>x+direction[i]*reach));if(lineHit)lineDistance=Math.hypot(...lineHit.position.map((x,i)=>x-p[i]));}
  for(let step=0;step<=600;step++){
   const clock=key[0]+step-lead,forward=velocity.map(x=>x/Math.hypot(...velocity)),side=[-forward[1],forward[0],0],sl=Math.hypot(...side),left=sl>1e-8?side.map(x=>x/sl):[0,1,0],up=[forward[1]*left[2]-forward[2]*left[1],forward[2]*left[0]-forward[0]*left[2],forward[0]*left[1]-forward[1]*left[0]];
   positions.push([clock,key[1],0,...p,0,0]);orientations.push({key:[clock,key[1]],forward,left,up});
   if(distance>=maximum||step===600){result.end=[Math.max(key[0],clock),key[1]];impact={key:result.end,position:p,direction:forward,normal:[0,0,1],variant:'air'};break;}
   const next=p.map((x,i)=>x+velocity[i]/60),segment=Math.hypot(...next.map((x,i)=>x-p[i]));
   if(toward&&distance+segment>=toward.distance){const endClock=Math.max(key[0],clock+Math.max(0,Math.min(1,(toward.distance-distance)/segment)));result.end=[endClock,key[1]];positions.push([endClock,key[1],0,...unit.point,0,0]);impact={key:result.end,position:unit.point,direction:forward,normal:forward.map(x=>-x),variant:'unit'};break;}
   let hit=toward?null:straight?(distance+segment>=lineDistance?lineHit:null):this.collision(p,next);
   // Device machines (machines: slice/machine-collision.js) in the pose of the tick this step flies through: a turning wheel
   // blade stops the bullet where the blade is when the bullet arrives. The nearer of it and the map surface ends the path.
   const machine=this.machines&&!toward?this.machines(p,next,key[0]+step):null;if(machine&&(!hit||machine.distance<Math.hypot(...hit.position.map((x,i)=>x-p[i]))))hit=machine;
   if(hit){const fraction=Math.min(1,Math.hypot(...hit.position.map((x,i)=>x-p[i]))/segment),endClock=Math.max(key[0],clock+fraction);result.end=[endClock,key[1]];positions.push([endClock,key[1],0,...hit.position,0,0]);impact={key:result.end,position:hit.position,direction:forward,normal:hit.normal,variant:'ground'};break;}
   distance+=segment;tagDistance+=tagSpeed/60;p=next;
   const lo=b.accelerationRange?.Lower||0,hi=b.accelerationRange?.Upper||0,t=hi>lo?Math.max(0,Math.min(1,(tagDistance-lo)/(hi-lo))):0;tagSpeed=b.initialVelocity+(b.finalVelocity-b.initialVelocity)*t;
   velocity=forward.map(x=>x*(tagSpeed+inherited));velocity[2]-=ROUND_GRAVITY*(b.airGravityScale||0)/60;
  }
  return {track:result,impact:impact&&{...impact,id:datum+':impact',kind:b.projectile,projectileTagIndex:b.projectileTagIndex,reconstructed:true}};
 }
 at(clock,order=Infinity){this.beginPass?.();try{return this.pass(clock,order);}finally{this.endPass?.();}}
 pass(clock,order){
  const tracks=[],impacts=[],stats=this.lastAt={starts:0,startMs:0,builds:0,buildMs:0,pending:0};
  for(const shot of this.shots){if(shot.key[0]>clock||shot.key[0]===clock&&shot.key[1]>order||clock-shot.key[0]>900)continue;
   // A shot with a native firing ray starts at the barrel depth (nativeStart, set by the slice).
   // The depth needs a presented weapon; until one exists the path starts at the ray's depth 0
   // and is rebuilt once when the depth arrives.
   let item=this.cache.get(shot);
   if(item===undefined||item.pendingStart){
    const native=shot.input?.nativeRay&&this.nativeStart,t0=performance.now(),start=native?this.nativeStart(shot.input,item?.stage===1)??null:null,t1=performance.now(),stage=!start?0:start.final===false?1:2;
    // Built again only when the start gets better: no depth (0), depth on the film row (1), depth on the simulated player (2).
    if(native){stats.starts++;stats.startMs+=t1-t0;}
    if(item===undefined||stage>(item.stage??0)){item={...this.build(shot,start?.origin??null,start?.velocity??shot.input?.shooterVelocity??null),stage,pendingStart:!!native&&stage<2};this.cache.set(shot,item);stats.builds++;stats.buildMs+=performance.now()-t1;}
    if(item.pendingStart)stats.pending++;
   }
   if(!item.track)continue;tracks.push(item.track);if(item.impact)impacts.push(item.impact);
  }if(stats.startMs+stats.buildMs>(this.worstAt?.ms??2)){this.worstAt={ms:stats.startMs+stats.buildMs,clock,...stats};(this.slowAts??=[]).push(this.worstAt);if(this.slowAts.length>40)this.slowAts.shift();this.worstAt=null;}
  this.warm(clock);return {tracks,impacts};
 }
 // A seek to a part of the film not played yet built the path of every shot of the 900 ticks before it in one draw (each a ray through
 // the map mesh: 10.8 ms of a 45 ms draw, 12-14). The paths of shots that do not wait for a presented weapon are fixed by the film, so
 // they are built ahead a few at a time, starting at the clock and going round the film once. HaloPrototype.projectileWarmMs: the
 // time per draw (default 0.4, 0 = off).
 warm(clock){
  const budget=globalThis.window?.HaloPrototype?.projectileWarmMs??.4,shots=this.shots,n=shots.length;if(!(budget>0)||!n)return;
  if(this.warmCursor==null||this.warmCursor>=n){let i=0;while(i<n&&shots[i].key[0]<=clock)i++;this.warmCursor=i%n;this.warmLeft=n;}
  if(this.warmLeft<=0)return;
  const from=performance.now();
  while(this.warmLeft>0){
   const shot=shots[this.warmCursor];this.warmCursor=(this.warmCursor+1)%n;this.warmLeft--;
   if(this.cache.get(shot)!==undefined||shot.input?.nativeRay&&this.nativeStart)continue;
   // A shot that cannot be built is left to the draw that needs it, which reports it as before.
   try{this.cache.set(shot,{...this.build(shot,null,shot.input?.shooterVelocity??null),stage:0,pendingStart:false});this.warmed++;}catch{this.warmLeft=0;return;}
   if(performance.now()-from>=budget)break;
  }
 }
}
