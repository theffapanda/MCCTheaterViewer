import * as T from './three.module.js';
import {NativeImpactScene} from './native-impact-scene.js';
import {nativeSurfaceBasis,nativeSurfaceDirection} from './native-surface-effects.js';
import {effectParticlePlan} from './native-impact-effects.js';
import {timedParticleLayer} from './particle-resource-identity.js';
import {equipmentParticleInputs} from './equipment-particles.js';
import {shotHitRecords,shotHitWorldPoint,shotHitDirection} from './native-shot-hits.js';
import {damageImpactOffset} from './damage-impact-point.js';
import {hasConicalSpread,recordedPelletSeeds,shotPellets} from './shot-spread.js';
import {raycastCharacter,recordedCharacterSurface,objectHitCreations,objectHitResourceVariants} from './native-object-hits.js';

const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1];
// Records are resolved once, from the pose presented when playback first reaches
// the shot; later than this many ticks the pose is no longer the apply tick's.
const LATE_TICKS=2,MAXIMUM_AGE_TICKS=300,DAMAGE_ARRIVAL_TICKS=2;
// The host's damage events of a pellet shot lie within this many ticks of it.
const PELLET_DAMAGE_TICKS=3;
// A victim origin row older than this is not used to place the damage event's impact point.
const RECORDED_ORIGIN_MAXIMUM_AGE_TICKS=4;
// Biped hits from weapon_fire shot targets (D-2b). The impact loader owns the
// dispatch and textures; this scene owns only its live particles. Effects stay
// attached to the hit node (0x1803893F4 object+node descriptor), so each frame
// re-poses the creation-time node-local hit through the presented node matrix.
export class NativeObjectHitScene extends NativeImpactScene{
 // recorderShots: replay-overlays.js recorderShots (the recording player's own rounds: the film has
 // no weapon_fire for them). Those with a native firing ray and a unitHit become candidates too.
 // flyingRounds: LocalProjectiles (unitRounds: rebuilt flying rounds whose damage the film shows on a unit).
 sync(source,replay,collision,shotAssets,weaponTags,recorderShots=null,flyingRounds=null){
  const unitHits=flyingRounds?.unitHits??null;
  if(source?.dispatch!==this.dispatch||this.replay!==replay||this.collision!==collision||this.shotAssets!==shotAssets||(this.recorderShots??null)!==recorderShots||(this.unitHits??null)!==unitHits){
   this.clear();this.dispatch=null;this.timeline=null;this.timelineKey=null;this.replay=replay;this.collision=collision;this.shotAssets=shotAssets;this.weaponTags=weaponTags;this.recorderShots=recorderShots;this.unitHits=unitHits;this.flyingRounds=flyingRounds;
   if(source?.dispatch&&collision)this.useDispatch(source.dispatch,source.textures);
  }
  if(!this.dispatch){this.state={status:collision?source?.state?.status??'unavailable':'collision-assets-unavailable',visible:0,particles:0};return;}
  this.environmentProfile=source.environmentProfile;this.buildTimeline(replay?.events);
 }
 createTimeline(events){
  const tracksByDatum=new Map(),shots=new Map((this.replay?.shots||[]).map(s=>[s.sourceBit,s])),candidates=[],rejected=[];
  for(const t of this.replay?.tracks||[]){let list=tracksByDatum.get(t.datum);if(!list)tracksByDatum.set(t.datum,list=[]);list.push(t);}
  const weapons=new Map(Object.values(this.shotAssets?.weapons||{}).map(w=>[w.weaponTagIndex,w]));
  // Damage the film shows reaching each unit: victim datum -> ticks of its damage_aftermath events (see resolve's map test).
  const damageTicks=new Map();for(const event of events||[]){if(event.name!=='damage_aftermath')continue;const victim=event.participants?.find(p=>p.index===0)?.datum;if(!victim)continue;let set=damageTicks.get(victim);if(!set)damageTicks.set(victim,set=new Set());set.add(event.clock);}
  const damageArrived=(datum,tick)=>{const set=damageTicks.get(datum);if(!set)return false;for(let t=tick;t<=tick+DAMAGE_ARRIVAL_TICKS;t++)if(set.has(t))return true;return false;};
  for(const event of events||[])for(const hit of shotHitRecords(event)){
   if(!hit.localPosition||hit.referenceKind!==1){if(hit.localPosition)rejected.push({sourceBit:event.sourceBit,reason:'non-biped-target'});continue;}
   const target=(tracksByDatum.get(hit.targetDatum)||[]).find(t=>cmp(t.start,hit.key)<=0&&(!t.end||cmp(hit.key,t.end)<0));
   const shot=shots.get(event.sourceBit),barrel=weapons.get(hit.weaponTagIndex)?.barrels?.[hit.barrel||0];
   const projectile=this.dispatch.projectiles.find(p=>p.tagIndex===barrel?.projectileTagIndex);
   const projectileAssets=projectile&&this.collision.projectiles.find(p=>p.path===projectile.path);
   const reason=!target?'target-track-not-found':!shot?.origin?'shot-origin-unavailable':!projectile?'projectile-not-in-dispatch':!projectileAssets?'projectile-responses-unavailable':null;
   // Every recorded projectile index (0..3) is aimed at its own record from the barrel's one
   // origin (0x1803695B7..369648 matches record +0 against the projectile index), so shotgun
   // pellets with a record resolve like single rounds; unrecorded pellets (index > 3, or no
   // target) take the unreproduced error-cone draw and stay out.
   if(reason){rejected.push({sourceBit:event.sourceBit,reason});continue;}
   if(hasConicalSpread(projectile.conicalSpread))continue; // its pellets below
   candidates.push({hit,target,shot,barrel,projectile,projectileAssets,damageArrived:damageArrived(target.datum,hit.key[0]),id:`object-hit:${event.sourceBit}:${hit.projectileIndex}`});
  }
  // The recording player's rounds. The playback machine fires them itself along the unit's aim
  // (projectile collision 0x180387EA8 against whatever stands there); a round whose damage the
  // film shows reaching a unit (unitHit: damage_aftermath by this attacker with the projectile's
  // damage) is cast at that unit's collision model. Single instantaneous rounds only: the error
  // cone draw (0x180109648) is not reproduced, so the cast uses the pre-spread aim.
  const bySourceBit=new Map();for(const event of events||[])if(event.name==='damage_aftermath')bySourceBit.set(event.sourceBit,event);
  for(const shot of this.recorderShots||[]){
   if(!shot?.unitHit?.victim||!shot.nativeRay)continue;
   const key=[shot.clock,shot.order??0],barrel=weapons.get(shot.weaponTagIndex)?.barrels?.[shot.barrel||0];
   const projectile=this.dispatch.projectiles.find(p=>p.tagIndex===barrel?.projectileTagIndex);
   const projectileAssets=projectile&&this.collision.projectiles.find(p=>p.path===projectile.path);
   // The unit alive on the shot's tick (its track may end later in the same tick when the round kills).
   const target=(tracksByDatum.get(shot.unitHit.victim)||[]).filter(t=>t.start[0]<=shot.clock&&(!t.end||t.end[0]>=shot.clock)).sort((a,b)=>cmp(a.start,b.start))[0];
   if(hasConicalSpread(projectile?.conicalSpread))continue; // its pellets below
   const direction=Array.isArray(shot.direction)&&shot.direction.every(Number.isFinite)?shot.direction:null,length=direction?Math.hypot(...direction):0;
   const reason=!barrel?.instantaneous||(barrel.projectilesPerShot??1)!==1?'recorder-round-not-single-instantaneous':!target?'target-track-not-found':!Array.isArray(shot.origin)||!(length>0)?'shot-origin-unavailable':!projectile?'projectile-not-in-dispatch':!projectileAssets?'projectile-responses-unavailable':null;
   if(reason){rejected.push({sourceBit:null,reason});continue;}
   // The host's damage_aftermath for this round carries its own impact point: an offset from the victim's
   // origin (reader 0x84A37, apply 0x84E17; 25/4095 wu steps), used when the aim cast misses the viewer's pose.
   const event=bySourceBit.get(shot.unitHit.sourceBit),offset=event?damageImpactOffset(event)?.offset:null;
   let origin=null;if(offset)for(const row of target.positions||[]){if(row[0]>event.clock||row[0]===event.clock&&row[1]>event.order)break;origin=row;}
   const impact=origin&&event.clock-origin[0]<=RECORDED_ORIGIN_MAXIMUM_AGE_TICKS?{point:[origin[3]+offset[0],origin[4]+offset[1],origin[5]+offset[2]],key:[event.clock,event.order]}:null;
   candidates.push({hit:{key,projectileIndex:0,node:null,localPosition:null,weaponTagIndex:shot.weaponTagIndex},target,shot,barrel,projectile,projectileAssets,recorder:true,aim:direction.map(v=>v/length),impact,
    id:`object-hit:recorder:${shot.lifetime}:${shot.clock}:${shot.weaponSlot}:${shot.barrel||0}`});
  }
  // Pellets (shotgun, mauler): every pellet of a shot is cast at each unit that shooter damaged at that time.
  const conicalShots=[...(this.replay?.shots||[]),...(this.recorderShots||[]).filter(s=>s?.nativeRay)].filter(shot=>{
   const barrel=weapons.get(shot.weaponTagIndex)?.barrels?.[shot.barrel||0];return barrel?.instantaneous&&hasConicalSpread(this.dispatch.projectiles.find(p=>p.tagIndex===barrel.projectileTagIndex)?.conicalSpread);});
  if(conicalShots.length){
   const seeds=recordedPelletSeeds(events),byShooter=new Map(),trackById=new Map((this.replay?.tracks||[]).map(t=>[t.id,t])),shooterOf=new Map((events||[]).filter(e=>e.type===14).map(e=>[e.sourceBit,e.participants?.[0]?.datum]));
   for(const event of events||[])if(event.name==='damage_aftermath'){const shooter=event.participants?.[1]?.datum;if(!shooter)continue;let list=byShooter.get(shooter);if(!list)byShooter.set(shooter,list=[]);list.push(event);}
   for(const shot of conicalShots){
    const barrel=weapons.get(shot.weaponTagIndex).barrels[shot.barrel||0],projectile=this.dispatch.projectiles.find(p=>p.tagIndex===barrel.projectileTagIndex);
    const projectileAssets=this.collision.projectiles.find(p=>p.path===projectile.path),shooter=shot.sourceBit!=null?shooterOf.get(shot.sourceBit):trackById.get(shot.trackId)?.datum;
    const direction=Array.isArray(shot.direction)&&shot.direction.every(Number.isFinite)?shot.direction:null,length=direction?Math.hypot(...direction):0;
    const victims=new Set((byShooter.get(shooter)||[]).filter(e=>e.clock>=shot.clock&&e.clock<=shot.clock+PELLET_DAMAGE_TICKS).map(e=>e.participants?.[0]?.datum).filter(Boolean));if(!victims.size)continue;
    const reason=!projectileAssets?'projectile-responses-unavailable':!Array.isArray(shot.origin)||!(length>0)?'shot-origin-unavailable':null;
    if(reason){rejected.push({sourceBit:shot.sourceBit??null,reason});continue;}
    const key=[shot.clock,shot.order??0],{directions}=shotPellets(projectile.conicalSpread,shot,direction.map(v=>v/length),seeds);
    for(const victim of victims){
     const target=(tracksByDatum.get(victim)||[]).filter(t=>t.start[0]<=shot.clock&&(!t.end||t.end[0]>=shot.clock)).sort((a,b)=>cmp(a.start,b.start))[0];
     if(!target){rejected.push({sourceBit:shot.sourceBit??null,reason:'target-track-not-found'});continue;}
     for(const [pellet,aim]of directions.entries())candidates.push({hit:{key,projectileIndex:0,node:null,localPosition:null,weaponTagIndex:shot.weaponTagIndex},target,shot,barrel,projectile,projectileAssets,recorder:true,damageArrived:true,aim,
      id:`object-hit:${shot.sourceBit??`recorder:${shot.lifetime}:${shot.clock}:${shot.weaponSlot}:${shot.barrel||0}`}:p${pellet}:${victim}`});
    }
   }
  }
  for(const round of this.flyingRounds?.unitRounds?.()||[]){
   const projectile=this.dispatch.projectiles.find(p=>p.tagIndex===round.barrel.projectileTagIndex),projectileAssets=projectile&&this.collision.projectiles.find(p=>p.path===projectile.path);
   if(!projectile||!projectileAssets){rejected.push({sourceBit:round.event.sourceBit,reason:!projectile?'projectile-not-in-dispatch':'projectile-responses-unavailable'});continue;}
   candidates.push({hit:{key:round.key,projectileIndex:0,node:null,localPosition:null,weaponTagIndex:round.weaponTagIndex},target:round.track,shot:{origin:round.origin,direction:round.direction},barrel:round.barrel,projectile,projectileAssets,
    recorder:true,flying:true,damageArrived:true,aim:round.direction,impact:{point:round.point,key:[round.event.clock,round.event.order]},id:'object-round:'+round.id});
  }
  candidates.sort((a,b)=>cmp(a.hit.key,b.hit.key));
  this.candidates=candidates;this.resolutions=new Map();this.preparedEntries=null;
  return {records:[],rejected,unresolved:{}};
 }
 // Resolve only possible tag/resource variants before playback. Hit geometry,
 // shield state and node attachment remain resolved from the presented pose.
 // Variant slot order gives the same RNG key as a later accepted creation.
 *preparationEntries(){
  if(this.preparedEntries){yield* this.preparedEntries;return;}
   const entries=[],variants=new Map();
   for(const candidate of this.candidates||[]){
    const seen=new Set();
    let bySource=variants.get(candidate.projectile);if(!bySource)variants.set(candidate.projectile,bySource=new Map());
    let possible=bySource.get(candidate.projectileAssets);
    if(!possible){possible=this.collision.characters.flatMap(character=>objectHitResourceVariants({dispatch:this.dispatch,character,projectile:candidate.projectile,projectileAssets:candidate.projectileAssets}));bySource.set(candidate.projectileAssets,possible);}
    for(const tags of possible){
     for(const [slot,effect]of tags.entries()){
      const key=effect.tag.id+':'+slot;if(seen.has(key))continue;seen.add(key);
      const definition=this.definitions.get(effect.tag.id);if(!definition)continue;
      const record={id:candidate.id+':'+slot,rngKey:candidate.id+':'+slot,key:candidate.hit.key,effectTag:effect.tag,scaleA:null,scaleB:null};
      const plan=effectParticlePlan(definition,record);
      const entry=[record,{...plan,layers:plan.layers.map(p=>Object.assign(timedParticleLayer(p.layer,p.delay,p.duration,p.duration),{effectInputs:p.effectInputs}))}];
      entries.push(entry);yield entry;
     }
    }
   }
   this.preparedEntries=entries;
 }
 // Inserts a resolved hit's effect records and particle plans.
 addRecords(records){
  for(const record of records){
   const definition=this.definitions.get(record.effectTag.id);if(!definition)continue;
   const plan=effectParticlePlan(definition,record);
   this.particlePlans.set(record.id,{...plan,layers:plan.layers.map(p=>Object.assign(timedParticleLayer(p.layer,p.delay,p.duration,p.duration),{effectInputs:p.effectInputs}))});
   this.recordById.set(record.id,record);
   let i=this.timeline.records.length;while(i>0&&cmp(this.timeline.records[i-1].key,record.key)>0)i--;this.timeline.records.splice(i,0,record);
  }
 }
 resolve(candidate,clock,context){
  const {hit,target,shot,barrel,projectile,projectileAssets,id}=candidate,kind=context.characterKind?.(target.id,hit.key);
  const character=this.collision.characters.find(c=>c.kind===kind);
  if(!character)return {reason:kind?'character-collision-unavailable':'target-rig-unavailable'};
  const nodeWorld=name=>context.nodeWorld?.(target.id,name,kind)??null,maximum=barrel.maximumRange>0?barrel.maximumRange:1000;
  let surface=null,direction=null,impactSource=null;
  if(candidate.recorder){
   // No recorded point: the round flies along the aim and meets the posed collision model.
   direction=candidate.aim;let cast=raycastCharacter(character,nodeWorld,shot.origin,direction,maximum);
   if(cast.missingNodes.length)return {reason:'target-nodes-not-posed'};
   if(!cast.hit&&candidate.impact){
    // The aim passes the viewer's pose of the body: aim at the impact point the host recorded instead.
    const toward=shotHitDirection(shot.origin,candidate.impact.point);
    if(toward){const second=raycastCharacter(character,nodeWorld,shot.origin,toward,maximum);if(second.hit){cast=second;direction=toward;impactSource='damage-aftermath-impact-point';}}
   }
   if(!cast.hit&&candidate.flying){
    // The recorded point stands beside the viewer's pose of the body: aim at the body node nearest to it.
    let node=null,near=Infinity;for(const name of character.nodes){const m=nodeWorld(name);if(!m)continue;const p=[m[12],m[13],m[14]],d=Math.hypot(...p.map((x,i)=>x-candidate.impact.point[i]));if(d<near){near=d;node=p;}}
    const toward=node&&shotHitDirection(shot.origin,node);
    if(toward){const third=raycastCharacter(character,nodeWorld,shot.origin,toward,maximum);if(third.hit){cast=third;direction=toward;impactSource='nearest-node-to-damage-aftermath-point';}}
   }
   if(!cast.hit)return {reason:'recorder-aim-missed-target-collision'};
   surface=cast.hit;
  }else{
   const nodeName=character.nodes[hit.node],anchor=nodeWorld(nodeName);
   if(!anchor)return {reason:'target-node-not-posed'};
   const point=shotHitWorldPoint(hit,anchor);direction=shotHitDirection(shot.origin,point);
   if(!direction)return {reason:'degenerate-shot-direction'};
   // The recorded point on its own node's surface; a point on no surface falls back to the cast.
   surface=globalThis.HaloPrototype?.recordedHitSurface===false?null:recordedCharacterSurface(character,nodeWorld,nodeName,hit.localPosition,shot.origin).hit;
   if(!surface){
    const cast=raycastCharacter(character,nodeWorld,shot.origin,direction,maximum);
    if(cast.missingNodes.length)return {reason:'target-nodes-not-posed'};
    if(!cast.hit)return {reason:'ray-missed-target-collision'};
    surface=cast.hit;
   }
  }
  // The map test stands in for the round meeting cover first. The viewer's origin of another player's round is that player's film
  // position + 0.55 (decoder), not the engine's barrel origin, so beside cover the test refused rounds MCC lands (Heretic 5235-5267:
  // 5 of 5 hits on a player hugging a pillar, each with MCC's impact effect on the unit and its shield drop). A round whose damage
  // the film shows on the target at that time did arrive; the test is left for rounds with no such damage.
  const blocked=candidate.damageArrived?null:context.clipRay?.(shot.origin,direction,surface.t);
  if(Number.isFinite(blocked)&&blocked<surface.t-1e-4)return {reason:'map-surface-before-target',detail:{origin:shot.origin.slice(),direction:[...direction],surfaceT:surface.t,blocked,point:surface.position.slice(),node:surface.node}};
  const shield=context.shieldVitality?.(target,hit.key)??null;
  const result=objectHitCreations({dispatch:this.dispatch,character,projectile,projectileAssets,hit:{...surface,direction},shield,key:hit.key,id,speed:barrel.initialVelocity??null,spreadNotApplied:!!candidate.recorder});
  if(!result.records?.length)return {reason:result.reason||'no-effects',result,detail:{origin:shot.origin.slice(),positionClock:shot.positionClock??null,direction:[...direction],normal:[...surface.normal],point:[...surface.position],node:surface.node,recordedNode:candidate.recorder?null:character.nodes[hit.node],local:hit.localPosition??null,cosine:-(surface.normal[0]*direction[0]+surface.normal[1]*direction[1]+surface.normal[2]*direction[2])}};
  // Keep the hit in its node's space: the effect follows that node (object+node).
  const node=nodeWorld(surface.node),inv=new T.Matrix4().fromArray(node).invert(),late=clock-hit.key[0]>LATE_TICKS;
  const local={trackId:target.id,kind,nodeName:surface.node,position:new T.Vector3(...surface.position).applyMatrix4(inv).toArray(),
   normal:new T.Vector3(...surface.normal).transformDirection(inv).toArray(),direction:new T.Vector3(...direction).transformDirection(inv).toArray()};
  const unresolved=[...result.unresolved,...(late?['pose-sampled-after-creation']:[]),...(impactSource?[impactSource]:[])];
  return {records:result.records.map(r=>({...r,lead:candidate.flying||shot.recorderFire?1:0,attachment:local,approximate:true,unresolved}))};
 }
 recordSupported(){return true;}
 resolveLayer(record,definition,layerIndex,e,context){
  const [cameraMode=0,environment=0]=definition.layerRestrictions?.[layerIndex]??[];
  if(cameraMode!==0||environment===2||environment===1&&!(this.environmentProfile?.complete&&this.environmentProfile.allAir))return {restricted:true};
  // Scale A (inputs 13/14) is not reproduced; skip layers that read it.
  if(record.scaleA===null&&equipmentParticleInputs(e).some(slot=>slot===13))return {restricted:true,reason:'object-hit-layer-needs-scale-a'};
  const a=record.attachment,node=context.nodeWorld?.(a.trackId,a.nodeName,a.kind),m=node?new T.Matrix4().fromArray(node):null;
  const posed=m?{...record,position:new T.Vector3(...a.position).applyMatrix4(m).toArray(),normal:new T.Vector3(...a.normal).transformDirection(m).toArray(),direction:new T.Vector3(...a.direction).transformDirection(m).toArray()}:record;
  const basis=nativeSurfaceBasis(nativeSurfaceDirection(posed,definition.layerLocations[layerIndex]));
  if(!basis)return {unsupportedLocation:true};
  const [f,l,u]=basis;
  return {matrix:new T.Matrix4().set(f[0],l[0],u[0],posed.position[0],f[1],l[1],u[1],posed.position[1],f[2],l[2],u[2],posed.position[2],0,0,0,1),reason:m?null:'object-hit-node-not-posed-held-creation-pose'};
 }
 update(clock,order=Infinity,context={}){
  if(this.state.status==='ready'&&this.timeline&&this.candidates){
   const reasons=this.reasons??={};
   for(const c of this.candidates){
    if(cmp(c.hit.key,[clock,order])>0)break;
    if(this.resolutions.has(c.id)||clock-c.hit.key[0]>MAXIMUM_AGE_TICKS)continue;
    const r=this.resolve(c,clock,context);
    // Unposed targets may become posed on a later frame; anything else is final.
    if(r.reason==='target-node-not-posed'||r.reason==='target-nodes-not-posed'||r.reason==='target-rig-unavailable')continue;
    this.resolutions.set(c.id,r);if(r.reason)reasons[r.reason]=(reasons[r.reason]||0)+1;else this.addRecords(r.records);
    // The last resolutions, for diagnostics (which hit was refused and why).
    (this.recentResolutions??=[]).push({id:c.id,key:c.hit.key,target:c.target.id,recorder:!!c.recorder,reason:r.reason??null,detail:r.detail??null,records:r.records?.length??0,node:r.records?.[0]?.attachment?.nodeName??null});if(this.recentResolutions.length>12)this.recentResolutions.shift();
   }
  }
  const state=super.update(clock,order,context);
  return this.state={...state,candidates:this.candidates?.length??0,resolved:this.resolutions?.size??0,resolutionReasons:{...(this.reasons||{})},recentResolutions:this.recentResolutions??[],
   source:'weapon_fire shot target + H3EK collision model',parity:false};
 }
}
