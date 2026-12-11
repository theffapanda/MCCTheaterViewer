import {NativeImpactScene} from './native-impact-scene.js';
import {effectEventSpan} from './native-impact-effects.js';
import {createFootstepTimeline,footstepTimelineJob,footstepIndex,FootstepGround,footstepEffectRecords} from './native-footsteps.js';
import {recordedMotion} from './recorded-motion.js';
import {playbackAirborne} from './playback-airborne.js';
import {recordedAppearance} from './armor.js';

// Biped footstep effects (native-footsteps.js) on the impact pass's dispatch, textures and
// renderer. Default on; HaloPrototype.footstepEffects=false turns the pass off. Any failure
// leaves this pass idle with its reason in state; the other effect passes are unaffected.
const enabled=()=>globalThis.window?.HaloPrototype?.footstepEffects!==false;
// A contact point marker is read from the pose presented within this many ticks of the event.
const LATE_TICKS=2;
// A deferred build (sync option) runs in slices of this many milliseconds between frames.
const SLICE_MS=6;
// The gap between slices. (Idle callbacks are no use: the page sits behind the native view and
// gets almost none.) The caller holds the build (sync option) until the first picture is out.
const SLICE_GAP_MS=4;
const whenIdle=run=>setTimeout(run,SLICE_GAP_MS);
const at=(rows,clock)=>{let found=null;for(const r of rows||[]){if(r.key[0]>clock)break;found=r;}return found;};
const ELITE_KEYS={move_front:'moveFront',move_back:'moveBack',move_left:'moveLeft',move_right:'moveRight'};
export class NativeFootstepScene extends NativeImpactScene{
 screenEffectDetonations=false;
 // Presented clip names: the weapon profile's thirdPersonAnimations (animated/weapons.json, by
 // map-weapons.json tag), as animated-beta.js selects them; Elites use their bundle's clips.
 loadProfiles(){
  if(this.profilesPromise)return this.profilesPromise;
  const base=((globalThis.HaloHost||globalThis.window?.parent)||globalThis.window?.parent)?.document?.baseURI??globalThis.location?.href;
  const get=p=>Promise.resolve().then(()=>fetch(new URL(p,base).href)).then(r=>{if(!r.ok)throw Error('Footstep clip profiles unavailable');return r.json();});
  return this.profilesPromise=Promise.all([get('animated/map-weapons.json'),get('animated/weapons.json'),get('audio/footstep-animations.json')]).then(([registry,weapons,gaits])=>{this.registry=registry;this.profiles=new Map((weapons.profiles||[]).map(p=>[p.id,p]));this.gaitProfiles=gaits.profiles;this.timelineKey=null;},error=>{this.profileError=error.message;});
 }
 // collision: the presented pose's MapCollision (playbackAirborne); eliteBundle: elite-body-pose bundle.
 sync(source,replay,{collision,eliteBundle,airborneState=null,deferred=false,hold=false}={}){
  this.deferred=deferred;this.holdSteps=hold;
  if(!enabled()){if(this.dispatch){this.clear();this.dispatch=null;this.timeline=null;}this.state={status:'disabled',visible:0,particles:0};return;}
  try{
   // The Elite bundle can load after preparation: rebuild the timeline, keep the retained pools.
   if(this.eliteBundle!==eliteBundle){this.eliteBundle=eliteBundle;this.timelineKey=null;}
   if(source?.dispatch!==this.dispatch||this.replay!==replay||this.collision!==collision||this.airborneState!==airborneState){
    this.clear();this.dispatch=null;this.timeline=null;this.timelineKey=null;this.replay=replay;this.collision=collision;this.airborneState=airborneState;this.timelineEvents=[];
    if(source?.dispatch!==this.groundDispatch){this.ground=null;this.groundDispatch=source?.dispatch??null;}
    if(source?.dispatch?.footsteps&&source.mapCollision&&replay)this.useDispatch(source.dispatch,source.textures);
   }
   if(!this.dispatch){this.state={status:source?.dispatch&&!source.dispatch.footsteps?'dispatch-has-no-footsteps':source?.state?.status??'unavailable',visible:0,particles:0};return;}
   this.ground??=new FootstepGround(source.mapCollision.collision);
   void this.loadProfiles();if(!this.profiles){this.state={status:this.profileError?'error':'loading',error:this.profileError??null,visible:0,particles:0};return;}
   // Frames can sync before the profiles arrive; the pass is ready once they have.
   if(this.state.status==='loading')this.state={status:'ready',visible:0,particles:0};
   this.environmentProfile=source.environmentProfile;this.buildTimeline(this.timelineEvents);
  }catch(error){this.fail(error);}
 }
 fail(error){this.hide();this.timeline=null;this.state={status:'error',error:error.message,visible:0,particles:0};}
 clip(track,clock,label,kind){
  // elite-body-pose.js plays the graph's combat:rifle move clips (life-elapsed phase without a bundle).
  if(kind==='elite')return this.eliteBundle?.clips?.[ELITE_KEYS[label]]?.name??`combat:rifle:${label}`;
  const inventory=at(track.inventory,clock),tag=inventory?.weapons?.[inventory.primary]?.tagIndex;
  const id=this.registry?.maps?.[this.replay.map?.sha256]?.tags?.[tag],profile=this.profiles?.get(id);
  // OriginalAnimations.thirdPersonPose falls back to the rifle clip for an unmapped label.
  return this.gaitProfiles[profile?.id]?.[label]?.name||profile?.thirdPersonAnimations?.[label]||`combat rifle ${label}.JMA`;
 }
 // The whole-film step build walks every tick of every life (airborne state, ground under the
 // origin): seconds of work on a long film. Deferred, it runs in slices between frames and the
 // pass draws nothing until the timeline is complete; the records are the synchronous build's.
 buildTimeline(events,replay){
  if(!this.deferred||!this.dispatch)return super.buildTimeline(events,replay);
  if(this.timelineKey?.events===events&&this.timelineKey.dispatch===this.dispatch){this.stepJob=null;return;}
  const job=this.stepJob;
  if(job&&job.dispatch===this.dispatch&&job.replay===this.replay&&job.collision===this.collision&&job.airborneState===this.airborneState&&job.eliteBundle===this.eliteBundle&&job.profiles===this.profiles&&job.events===events){
   if(!job.done)return;
   this.stepJob=null;this.builtSteps=job.steps;
   try{super.buildTimeline(events,replay);}finally{this.builtSteps=null;}
   // Pools for the new records (the load-time preparation ran before they existed).
   this.prepareResources().catch(()=>{});
   return;
  }
  if(this.holdSteps){this.stepJob=null;return;}
  const next=this.stepJob={dispatch:this.dispatch,replay:this.replay,collision:this.collision,airborneState:this.airborneState,eliteBundle:this.eliteBundle,profiles:this.profiles,events,done:false,steps:null,
   run:footstepTimelineJob(this.replay,this.stepOptions()),started:performance.now(),cpu:0};
  const slice=()=>{
   if(this.stepJob!==next)return;
   const begin=performance.now();
   try{for(;;){const step=next.run.next();if(step.done){next.steps=step.value;next.done=true;break;}if(performance.now()-begin>=SLICE_MS)break;}}
   catch(error){this.stepJob=null;this.fail(error);return;}
   next.cpu+=performance.now()-begin;
   if(next.done){
    this.stepBuild={cpuMs:Math.round(next.cpu),wallMs:Math.round(performance.now()-next.started)};
    // Publish now: a paused film draws no frame to pick the finished job up.
    try{if(this.deferred&&!this.holdSteps)this.buildTimeline(next.events);}catch(error){this.fail(error);}
    return;
   }
   whenIdle(slice);
  };
  whenIdle(slice);
 }
 stepOptions(){
  const collision=this.collision;
  return {index:footstepIndex(this.dispatch),dispatch:this.dispatch,ground:p=>this.ground.sample(p),
   motion:(track,clock)=>recordedMotion(track,clock),
   airborne:this.airborneState??(collision?(track,clock,position,velocity)=>!!playbackAirborne(position,velocity,collision):undefined),
   sharedAirborneState:!!this.airborneState,
   clip:(track,clock,label,kind)=>this.clip(track,clock,label,kind),
   gaitClips:(track,clock,kind)=>{if(kind==='elite')return null;const inv=at(track.inventory,clock),id=this.registry.maps[this.replay.map.sha256]?.tags?.[inv?.weapons?.[inv.primary]?.tagIndex];return this.gaitProfiles[id];},
   species:(track,clock)=>recordedAppearance(track,clock)?.model===1?'elite':'spartan',eliteBundle:this.eliteBundle};
 }
 createTimeline(){
  this.steps=this.builtSteps??createFootstepTimeline(this.replay,this.stepOptions());
  const definitions=new Map(this.dispatch.definitions.map(d=>[d.tagIndex,d]));
  const records=footstepEffectRecords(this.steps).map(r=>{const d=definitions.get(r.effectTag.id);return {...r,definitionAvailable:!!d,nativeParticleLayers:d?.nativeParticles?.length??0,retirement:effectEventSpan(d,r.rngKey)};});
  this.contactPositions=new Map();this.stepRecords=new Map();
  for(const r of records){let list=this.stepRecords.get(r.step.id);if(!list)this.stepRecords.set(r.step.id,list=[]);list.push(r);}
  return {records,rejected:[],unresolved:Object.fromEntries(this.steps.unresolved.map(k=>[k,this.steps.records.length]))};
 }
 // 0x37F3D8 places the effect at the contact point marker. Read it once from the presented pose
 // near the event tick; a record first reached later keeps the ground point under the origin.
 resolveContacts(clock,markerWorld){
  if(typeof markerWorld!=='function'||!this.timeline)return;
  const records=this.timeline.records;let lo=0,hi=records.length;
  while(lo<hi){const m=(lo+hi)>>>1;if(records[m].key[0]<clock-LATE_TICKS)lo=m+1;else hi=m;}
  for(let i=lo;i<records.length&&records[i].key[0]<=clock;i++){
   const step=records[i].step;if(this.contactPositions.has(step.id)||!step.contactMarker)continue;
   const p=markerWorld(step.trackId,step.contactMarker);if(!p)continue;
   this.contactPositions.set(step.id,p);step.contactPosition=p.slice();
   for(const r of this.stepRecords.get(step.id))r.position=p.map((v,j)=>v+step.normal[j]*.01);
  }
 }
 update(clock,order=Infinity,context={}){
  if(!enabled())return this.state={status:'disabled',visible:0,particles:0};
  try{
   if(this.state.status==='ready'&&this.timeline)this.resolveContacts(clock,context.markerWorld);
   const state=super.update(clock,order,context);
   return this.state={...state,building:!this.timeline,stepBuild:this.stepBuild??null,footsteps:this.steps?.stats??null,contactMarkers:this.contactPositions?.size??0,source:'presented-gait frame events + impact-dispatch footsteps',parity:false};
  }catch(error){this.fail(error);return this.state;}
 }
}
