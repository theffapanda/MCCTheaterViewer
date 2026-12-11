// First-person pose evaluation (the hands + weapon clip pose of a player at a tick), shared by the render thread (preview.js:
// the main view's own rigs and the per-tick multi-view tile arms) and the sim worker (slice/actor-pose-host.js: the watched
// lives' poses off the render thread, shipped per tick). Pure film inputs only: the action source (HaloFirstPersonActionSource:
// per-track action timelines, clip metadata, the map's weapon tag -> profile map), the track's inventory, the film's player
// input frames (native-first-person-motion.js), the body motor's airborne state, and the weapon bundles' animation libraries.
// A pose evaluated here on either thread is the same pose: the worker's is applied on the render thread when its tick is the
// one drawn, and HaloPrototype.simWorkerVerify=true compares the two.
import {buildFirstPersonMotion,sampleFirstPersonMotion} from './native-first-person-motion.js';

// Actions keyed by a film event or command edge play one tick after their film tick (preview.js: halo3.dll shows clip frame f
// of slot 1's melee at tick 3039 + 2f for the event tick 3038, film bffc84a3).
const FILM_KEYED_ACTION_SOURCES=new Set(['event','recorded-player-control','recorded-melee-damage']);
export function firstPersonEngineAction(action,rate){
 if(!action||!Number.isFinite(action.age))return action;
 return FILM_KEYED_ACTION_SOURCES.has(action.source)||action.requestSource==='recorded-player-reload-edge'?{...action,age:action.age-1/rate,engineClock:true}:action;
}

export class FirstPersonPoseEvaluator{
 // getters: replay(), actionSource() -> {actions, actionMetadata, profileTags}, profileTags() (optional override), weaponBundles() -> Map,
 // livingCollision() (identity for the motion cache), playerGroundingIndex(), bodyAirborne(track, tick), prototype() -> HaloPrototype.
 constructor(getters){
  this.get=getters;this.motions=new Map();this.motionKey=null;this.snapshots=new Map();this.snapshotDepth=0;
 }
 prototype(){return this.get.prototype?.()??null;}
 source(){return this.get.actionSource?.()??null;}
 tags(){return this.get.profileTags?.()??this.source()?.profileTags??null;}
 // The track's first-person motion timeline (native weapon-motion fader inputs), rebuilt when any input identity changes: the
 // 'moving' overlay is gated by the motor program (bodyAirborne), so the support world and grounding profiles are inputs too.
 motionFor(track){
  const replay=this.get.replay(),source=this.source(),tags=this.tags();
  const key=[replay,source?.actions,tags,this.get.livingCollision?.()??null,this.get.playerGroundingIndex?.()??null];
  if(!this.motionKey||this.motionKey.some((x,i)=>x!==key[i])){this.motions.clear();this.snapshots.clear();this.motionKey=key;}
  if(this.motions.has(track.id))return this.motions.get(track.id);
  let motion=null;
  try{
   const rows=track.inventory||[],trackActions=source?.actions?.tracks?.get(track.id)?.actions||[],metadata=source?.actionMetadata?.profiles||{},bundles=this.get.weaponBundles();
   let row=-1,act=0;
   const tuningAt=tick=>{
    while(row+1<rows.length&&rows[row+1].key[0]<=tick)row++;
    const inv=rows[row],w=inv&&Number.isInteger(inv.primary)?inv.weapons?.[inv.primary]:null,id=w&&tags?.[w.tagIndex];
    return id?bundles.get(id)?.profile.firstPersonMotion??null:null;
   };
   const actionAt=tick=>{
    while(act<trackActions.length&&trackActions[act].end[0]<=tick)act++;
    let fire=0,active=null;
    for(let k=act;k<trackActions.length&&trackActions[k].start[0]<=tick;k++){const a=trackActions[k];if(tick<a.end[0])active=a;if(a.kind==='fire'&&a.start[0]===tick)fire++;}
    return {playbackFlags:active?metadata[active.profileId]?.clips?.[active.clip]?.playbackFlags??0:0,idle:!active,fire};
   };
   motion=buildFirstPersonMotion({frames:replay.playerInputFrames||[],track,rate:replay.rate.value,tuningAt,actionAt,airborneAt:tick=>!!this.get.bodyAirborne(track,tick)});
  }catch(e){motion={error:e.message};}
  this.motions.set(track.id,motion);return motion;
 }
 // The motion sample at the clock and the state the diagnostics show.
 motionSample(track,clock){
  if(this.prototype()?.firstPersonMotion===false)return {sample:null,state:{status:'disabled'}};
  const motion=this.motionFor(track);
  if(!motion||motion.error)return {sample:null,state:{status:'unavailable',reason:motion?.error??'no motion',trackId:track.id}};
  const sample=sampleFirstPersonMotion(motion,clock);
  return {sample,state:{status:'native',trackId:track.id,...sample,crossfade:sample.crossfade?.kind??null,source:motion.source}};
 }
 // Most recent first-person action of the track if it ended within the native 8/30 s idle crossfade.
 endedAction(track,clock){
  const list=this.source()?.actions?.tracks?.get(track.id)?.actions;if(!list?.length)return null;
  let lo=0,hi=list.length;while(lo<hi){const m=(lo+hi)>>1;if(list[m].start[0]<=clock)lo=m+1;else hi=m;}
  const a=list[lo-1];if(!a||clock<a.end[0])return null;
  return (clock-a.end[0])/(this.get.replay()?.rate?.value??60)<8/30?a:null;
 }
 // Tick the native idle started from (animations.js firstPersonBase): the latest end, at or before the clock, of the
 // track's first-person actions (idle is set at frame 0 when an action finishes), else the life start. Assembly owner
 // 2296-2362 (rec-long): film-clock idle put the beam rifle +1.2 deg pitch off the engine; idle from the ready end 2295
 // predicts that gap tick by tick (+0.24 / +0.75 / +1.18 at 2314 / 2330 / 2350, measured +0.11 / +0.99 / +1.21).
 idleStart(track,clock){
  const list=this.source()?.actions?.tracks?.get(track.id)?.actions,life=track.start[0];if(!list?.length)return life;
  let lo=0,hi=list.length;while(lo<hi){const m=(lo+hi)>>1;if(list[m].start[0]<=clock)lo=m+1;else hi=m;}
  let end=-Infinity;for(let k=lo-1;k>=0&&k>=lo-8;k--){const e=list[k].end[0];if(e<=clock&&e>end)end=e;}
  return Math.max(life,end);
 }
 // The action the engine shows at this clock for the given library (preview.js firstPersonShownAction).
 // Two first-person-only rules, measured on MCC's own first-person hand node (state stream FPML, Citadel 2E98E608 owner,
 // Gravity Hammer lunges 6613 and 8618, 12-07):
 //  - a melee clip plays its _airborne variant when the unit is airborne as the clip starts (0x18038322C; 8618 and both
 //    restarts show melee_lunge_airborne, the grounded request 6613 the grounded clip);
 //  - a weapon whose first-person graph has no melee_dash shows the lunge clip from the request through the dash, then
 //    restarts it when the dash ends (hand frame for frame the lunge clip from 6613 / 8618, restarted at 6617 / 8623).
 // HaloPrototype.firstPersonLungeView=false restores the action list's own clips.
 shownAction(track,clock,action,rate,library){
  if(this.prototype()?.firstPersonLungeView===false)return this.listedAction(track,clock,action,rate,library);
  const dash=this.dashView(track,clock,action,rate,library);
  return this.airborneVariant(track,dash??this.listedAction(track,clock,action,rate,library),library);
 }
 dashView(track,clock,action,rate,library){
  if(!library?.clips||library.clips['first_person melee_dash.JMM'])return null;
  // Through the tick after the restart: the engine still shows the outgoing clip then (8624, 6618).
  let lunge=action?.meleeType===2&&action.age<1.5/rate?action:null;
  if(!lunge){
   const list=this.source()?.actions?.tracks?.get(track.id)?.actions;if(!list?.length)return null;
   let lo=0,hi=list.length;while(lo<hi){const m=(lo+hi)>>1;if(list[m].start[0]<=clock)lo=m+1;else hi=m;}
   lunge=list[lo];
  }
  if(!lunge||lunge.meleeType!==2||lunge.kind!=='melee'||!lunge.dashStart||!(lunge.dashStart[0]<lunge.start[0])||lunge.profileId!==library.profile?.id||!library.clips[lunge.clip])return null;
  // Film-keyed like the lunge itself: shown one tick after its film tick (firstPersonEngineAction).
  const age=(clock-lunge.dashStart[0]-1)/rate;if(age<0||age>=library.clips[lunge.clip].duration)return null;
  return {...lunge,id:lunge.id+':dash-view',start:[...lunge.dashStart],age,engineClock:true,phase:'windup',canInterrupt:false,dashView:true};
 }
 airborneVariant(track,action,library){
  if(!action||action.kind!=='melee'||!library?.clips)return action;
  const m=/^first_person (melee_(?:dash|lunge|lunge_unaimed))\.JMM$/.exec(action.clip||''),clip=m&&`first_person ${m[1]}_airborne.JMM`;
  if(!clip||!library.clips[clip])return action;
  const cache=this.airborneStarts??=new Map(),key=track.id+':'+action.id;
  if(!cache.has(key)){if(cache.size>256)cache.clear();try{cache.set(key,!!this.get.bodyAirborne?.(track,Math.floor(action.start[0])));}catch{return action;}}
  if(!cache.get(key))return action;
  const meta=this.source()?.actionMetadata?.profiles?.[action.profileId]?.clips?.[clip];
  return {...action,clip,...(meta?{duration:meta.duration,markers:meta.markers||[]}:{})};
 }
 listedAction(track,clock,action,rate,library){
  const shown=firstPersonEngineAction(action,rate);
  if(!shown||shown===action&&!(action.age<.5/rate))return shown;
  if(shown.age<.5/rate&&this.prototype()?.firstPersonStartTick!==false){
   // What ran on the last tick before this action existed, carried on to now.
   const last=Math.floor(action.start?.[0]??clock)-1,before=this.source()?.actions?.sample?.(track.id,last,Infinity),prior=firstPersonEngineAction(before?.action,rate);
   // A weapon drawn this tick has no earlier state of its own: halo3.dll draws it at the new clip's first frame (Standoff
   // bffc84a3 owner, BR -> AR hand change 1046: the AR is in the first-person model list at 1046 at the ready clip's
   // lowered start pose, 53 degrees off its rest), not at rest.
   if(prior&&Number.isFinite(prior.age)&&prior.id!==action.id&&before.renderProfileId!==library?.profile?.id&&action.kind==='ready')return {...shown,age:0};
   if(!prior||!Number.isFinite(prior.age)||prior.id===action.id||before.renderProfileId!==library?.profile?.id)return null;
   const next={...prior,age:prior.age+(clock-last)/rate};
   return next.age<.5/rate?null:next;
  }
  return shown.age<0?{...shown,age:0}:shown;
 }
 // A pose evaluated in its own storage and kept (64 entries), for the moving-channel interpolator's outgoing composite.
 snapshot(track,key,library,evaluate){
  const identity=track.id+':'+track.lifetime+':'+key;
  if(this.snapshots.has(identity))return this.snapshots.get(identity);
  if(this.snapshotDepth>=32)return null;
  let result;this.snapshotDepth++;
  try{result=library.withPoseStorage({},()=>{const pose=evaluate();return pose?{...pose,poses:pose.poses.map(v=>({p:v.p.clone(),q:v.q.clone(),s:v.s}))}:null;});}
  finally{this.snapshotDepth--;}
  if(result){if(this.snapshots.size>=64)this.snapshots.delete(this.snapshots.keys().next().value);this.snapshots.set(identity,result);}
  return result;
 }
 // The track's single-weapon pose at any clock from the action source alone (the historical frame for crossfades).
 singleSnapshot(track,clock,library,data){
  const timeline=this.motionFor(track),source=this.source()?.actions;
  if(clock<track.start[0]||!timeline||timeline.error||!source)return null;
  const sampled=source.sample(track.id,clock,Infinity);
  if(sampled?.renderProfileId!==library.profile?.id)return null;
  return this.snapshot(track,'single:'+library.profile.id+':'+clock,library,()=>{
   const historical={...data,firstPersonIdleStart:this.idleStart(track,clock),actions:{...data.actions,[track.id]:sampled.action},actorWeapons:{...data.actorWeapons,[track.id]:{id:sampled.profileId,loaded:sampled.loaded,reserve:sampled.reserve}}};
   return library.firstPerson(track,clock,historical,0,sampleFirstPersonMotion(timeline,clock),this.endedAction(track,clock),tick=>this.singleSnapshot(track,tick,library,data)).pose;
  });
 }
 // The pose of the track's current weapon at the clock, as the main view evaluates its own: the action source's sample, the
 // shown action, the motion sample, the ended action, the speed (0 while airborne), in the owner's pose storage.
 // Returns null when the sample's render profile is not the library's. data: the frame (start, actions, actorWeapons, ammo).
 evaluate({track,clock,library,data,speed,owner}){
  const source=this.source()?.actions,sampled=source?.sample?.(track.id,clock,Infinity);
  if(!sampled||sampled.renderProfileId!==library.profile?.id)return null;
  const rate=this.get.replay()?.rate?.value??60,shown=this.shownAction(track,clock,sampled.action,rate,library);
  const fpData={...data,firstPersonIdleStart:this.idleStart(track,clock),actions:{...data.actions,[track.id]:shown},actorWeapons:{...data.actorWeapons,[track.id]:{id:sampled.profileId,loaded:sampled.loaded,reserve:sampled.reserve}}};
  let state=null,motionState=null;
  library.withPoseStorage(owner,()=>{
   let motion=null;try{const r=this.motionSample(track,clock);motion=r.sample;motionState=r.state;}catch(e){motion=null;motionState={status:'failed',reason:e.message};}
   try{state=library.firstPerson(track,clock,fpData,speed,motion,this.endedAction(track,clock),tick=>this.singleSnapshot(track,tick,library,data));}
   catch(e){if(!motion)throw e;motionState={status:'failed',reason:e.message};state=library.firstPerson(track,clock,fpData,speed);}
  });
  return {state,motionState,sampled};
 }
}

// A pose record for the wire (the worker's answer): node names and parent indices (applyDirect's compatibility check and the
// matrix build read node.parent), 8 floats per node (p xyz, q xyzw, s), the clip's camera turn.
export const POSE_FLOATS=8;
export function serializePose(state){
 const pose=state?.pose;if(!pose?.nodes?.length||!pose.poses)return null;
 const n=pose.nodes.length,out=new Float32Array(n*POSE_FLOATS);
 for(let i=0;i<n;i++){const v=pose.poses[i],o=i*POSE_FLOATS;if(!v)continue;out[o]=v.p.x;out[o+1]=v.p.y;out[o+2]=v.p.z;out[o+3]=v.q.x;out[o+4]=v.q.y;out[o+5]=v.q.z;out[o+6]=v.q.w;out[o+7]=typeof v.s==='number'?v.s:(v.s?.x??1);}
 const cc=state.cameraControl;
 return {nodes:pose.nodes.map(node=>node.name),parents:pose.nodes.map(node=>Number.isInteger(node.parent)?node.parent:-1),poses:out,cameraControl:cc&&Number.isFinite(cc.w)?[cc.x,cc.y,cc.z,cc.w]:null,selected:state.selected??null};
}
// The pose object applyDirect reads (nodes with names, poses with vector/quaternion terms); T = three. nodesCache keeps one
// nodes array per name list so applyDirect's per-rig mapping cache (keyed by the nodes array) holds.
export function deserializePose(record,T,nodesCache=null){
 if(!record?.nodes?.length||!(record.poses?.length>=record.nodes.length*POSE_FLOATS)||record.parents?.length!==record.nodes.length)return null;
 const key=record.nodes.join('|')+'#'+record.parents.join(',');let nodes=nodesCache?.get(key);
 if(!nodes){nodes=record.nodes.map((name,i)=>({name,parent:record.parents[i]}));nodesCache?.set(key,nodes);}
 const f=record.poses,poses=new Array(nodes.length);
 for(let i=0;i<nodes.length;i++){const o=i*POSE_FLOATS;poses[i]={p:new T.Vector3(f[o],f[o+1],f[o+2]),q:new T.Quaternion(f[o+3],f[o+4],f[o+5],f[o+6]),s:f[o+7]};}
 return {nodes,poses};
}
