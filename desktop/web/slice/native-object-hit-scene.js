import * as T from './three.module.js';
import {NativeImpactScene} from './native-impact-scene.js';
import {nativeSurfaceBasis,nativeSurfaceDirection} from './native-surface-effects.js';
import {effectParticlePlan} from './native-impact-effects.js';
import {timedParticleLayer} from './particle-resource-identity.js';
import {equipmentParticleInputs} from './equipment-particles.js';
import {shotHitRecords,shotHitWorldPoint,shotHitDirection} from './native-shot-hits.js';
import {raycastCharacter,objectHitCreations,objectHitResourceVariants} from './native-object-hits.js';

const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1];
// Records are resolved once, from the pose presented when playback first reaches
// the shot; later than this many ticks the pose is no longer the apply tick's.
const LATE_TICKS=2,MAXIMUM_AGE_TICKS=300;
// Biped hits from weapon_fire shot targets (D-2b). The impact loader owns the
// dispatch and textures; this scene owns only its live particles. Effects stay
// attached to the hit node (0x1803893F4 object+node descriptor), so each frame
// re-poses the creation-time node-local hit through the presented node matrix.
export class NativeObjectHitScene extends NativeImpactScene{
 sync(source,replay,collision,shotAssets,weaponTags){
  if(source?.dispatch!==this.dispatch||this.replay!==replay||this.collision!==collision||this.shotAssets!==shotAssets){
   this.clear();this.dispatch=null;this.timeline=null;this.timelineKey=null;this.replay=replay;this.collision=collision;this.shotAssets=shotAssets;this.weaponTags=weaponTags;
   if(source?.dispatch&&collision)this.useDispatch(source.dispatch,source.textures);
  }
  if(!this.dispatch){this.state={status:collision?source?.state?.status??'unavailable':'collision-assets-unavailable',visible:0,particles:0};return;}
  this.environmentProfile=source.environmentProfile;this.buildTimeline(replay?.events);
 }
 createTimeline(events){
  const tracksByDatum=new Map(),shots=new Map((this.replay?.shots||[]).map(s=>[s.sourceBit,s])),candidates=[],rejected=[];
  for(const t of this.replay?.tracks||[]){let list=tracksByDatum.get(t.datum);if(!list)tracksByDatum.set(t.datum,list=[]);list.push(t);}
  const weapons=new Map(Object.values(this.shotAssets?.weapons||{}).map(w=>[w.weaponTagIndex,w]));
  for(const event of events||[])for(const hit of shotHitRecords(event)){
   if(!hit.localPosition||hit.referenceKind!==1){if(hit.localPosition)rejected.push({sourceBit:event.sourceBit,reason:'non-biped-target'});continue;}
   const target=(tracksByDatum.get(hit.targetDatum)||[]).find(t=>cmp(t.start,hit.key)<=0&&(!t.end||cmp(hit.key,t.end)<0));
   const shot=shots.get(event.sourceBit),barrel=weapons.get(hit.weaponTagIndex)?.barrels?.[hit.barrel||0];
   const projectile=this.dispatch.projectiles.find(p=>p.tagIndex===barrel?.projectileTagIndex);
   const projectileAssets=projectile&&this.collision.projectiles.find(p=>p.path===projectile.path);
   const reason=!target?'target-track-not-found':!shot?.origin?'shot-origin-unavailable':!projectile?'projectile-not-in-dispatch':!projectileAssets?'projectile-responses-unavailable':hit.projectileIndex!==0?'multi-projectile-shot':null;
   if(reason){rejected.push({sourceBit:event.sourceBit,reason});continue;}
   candidates.push({hit,target,shot,barrel,projectile,projectileAssets,id:`object-hit:${event.sourceBit}:${hit.projectileIndex}`});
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
  const nodeWorld=name=>context.nodeWorld?.(target.id,name,kind)??null,anchor=nodeWorld(character.nodes[hit.node]);
  if(!anchor)return {reason:'target-node-not-posed'};
  const point=shotHitWorldPoint(hit,anchor),direction=shotHitDirection(shot.origin,point);
  if(!direction)return {reason:'degenerate-shot-direction'};
  const maximum=barrel.maximumRange>0?barrel.maximumRange:1000,{hit:surface,missingNodes}=raycastCharacter(character,nodeWorld,shot.origin,direction,maximum);
  if(missingNodes.length)return {reason:'target-nodes-not-posed'};
  if(!surface)return {reason:'ray-missed-target-collision'};
  const blocked=context.clipRay?.(shot.origin,direction,surface.t);
  if(Number.isFinite(blocked)&&blocked<surface.t-1e-4)return {reason:'map-surface-before-target'};
  const shield=context.shieldVitality?.(target,hit.key)??null;
  const result=objectHitCreations({dispatch:this.dispatch,character,projectile,projectileAssets,hit:{...surface,direction},shield,key:hit.key,id});
  if(!result.records?.length)return {reason:result.reason||'no-effects',result};
  // Keep the hit in its node's space: the effect follows that node (object+node).
  const node=nodeWorld(surface.node),inv=new T.Matrix4().fromArray(node).invert(),late=clock-hit.key[0]>LATE_TICKS;
  const local={trackId:target.id,kind,nodeName:surface.node,position:new T.Vector3(...surface.position).applyMatrix4(inv).toArray(),
   normal:new T.Vector3(...surface.normal).transformDirection(inv).toArray(),direction:new T.Vector3(...direction).transformDirection(inv).toArray()};
  const unresolved=[...result.unresolved,...(late?['pose-sampled-after-creation']:[])];
  return {records:result.records.map(r=>({...r,attachment:local,approximate:true,unresolved}))};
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
   }
  }
  const state=super.update(clock,order,context);
  return this.state={...state,candidates:this.candidates?.length??0,resolved:this.resolutions?.size??0,resolutionReasons:{...(this.reasons||{})},
   source:'weapon_fire shot target + H3EK collision model',parity:false};
 }
}
