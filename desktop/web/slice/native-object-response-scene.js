import * as T from './three.module.js';
import {NativeImpactScene} from './native-impact-scene.js';
import {nativeSurfaceBasis} from './native-surface-effects.js';
import {effectEventSpan} from './native-impact-effects.js';
import {recordedObjectLifetimes} from './object-screen-effects.js';
import {lightColor} from './native-dynamic-lights.js';
import {objectResponseTable,objectResponseEffectRecords,responseLocation,responseEffectParts,partCreationKey,responsePartFrame,objectResponseSoundRecords} from './object-response-effects.js';

// Particles, lights and sounds of recorded damage_section_response effects
// (object-response-effects.js): crate, scenery, vehicle and equipment explosions and damage
// transitions. The impact loader owns the dispatch and textures; this scene owns only its live
// particles. Unattached effects stay at the creation point; attached effects are re-posed from the
// presented object every frame and end with it. Its area screen effects are object-screen-effects.js's.
// Lights go to NativeDynamicLights (lightCandidates); sounds go to the replay mixer as a schedule
// (effectSoundSchedule -> replay-audio.js setEffectSounds) with the scene's effect-sounds.json.
const SAMPLE_FILE=/^effect-sound-[a-z]+-[0-9a-f]{8}\.wav$/;
export class NativeObjectResponseScene extends NativeImpactScene{
 sync(source,replay,poseAt){
  if(source?.dispatch!==this.dispatch||this.replay!==replay){
   this.clear();this.dispatch=null;this.timeline=null;this.timelineKey=null;this.replay=replay;
   if(source?.dispatch?.objectResponseEffects)this.useDispatch(source.dispatch,source.textures);
  }
  this.poseAt=poseAt;this.loadSounds(source?.local);
  if(!this.dispatch){this.state={status:source?.dispatch?'object-response-table-unavailable':source?.state?.status??'unavailable',visible:0,particles:0};return;}
  this.environmentProfile=source.environmentProfile;this.buildTimeline(replay?.events);
 }
 createTimeline(events){
  const definitions=new Map(this.dispatch.definitions.map(d=>[d.tagIndex,d]));
  const {records,rejected}=objectResponseEffectRecords({events,lifetimes:recordedObjectLifetimes(this.replay),table:objectResponseTable(this.dispatch),definitions,poseAt:this.poseAt});
  for(const record of records){const definition=definitions.get(record.effectTag.id);record.definitionAvailable=!!definition;record.nativeParticleLayers=definition?.nativeParticles?.length??0;record.retirement=effectEventSpan(definition,record.rngKey);}
  // Records whose effect has a lens part (dynamic-lens-flares.js), by creation tick and owner: lets a check find them (state.lensRecords).
  this.lensRecords=records.filter(r=>definitions.get(r.effectTag.id)?.events?.some(e=>e.parts?.some(p=>p.group==='lens'))).map(r=>({clock:r.key[0],effect:r.effectTag.id,datum:r.datum??null,object:r.tagIndex??null}));
  this.lightPlans=new Map();this.soundSchedule=null;
  return {records,rejected,unresolved:{}};
 }
 areaScreenEffects(){return {datums:[],unsupported:[]};}
 // Lens parts of response effects (dynamic-lens-flares.js effectLensSubmissions place, 11-28): the part's location resolved as the
 // particle layers resolve theirs (responseLocation, this frame's poses); e.g. bubble shield fx\detonation 2069 -> lens 2070, the
 // bubbleshield.model damage section response that plays with human_explosion_small when the bubble is destroyed.
 lensPlace(record,definition,part){
  const at=responseLocation(record,definition.locations?.[part.location],this.framePoseAt??this.poseAt,this.updateKey??[record.key[0],record.key[1]]);
  if(at.unsupported)return null;const basis=at.basis||nativeSurfaceBasis(at.direction);if(!basis)return null;
  return [{position:Array.from(at.position),forward:Array.from(basis[0]),firstPerson:false}];
 }
 recordSupported(){return true;}
 resolveLayer(record,definition,layerIndex,e,context){
  const [cameraMode=0,environment=0]=definition.layerRestrictions?.[layerIndex]??[];
  if(cameraMode!==0||environment===2||environment===1&&!(this.environmentProfile?.complete&&this.environmentProfile.allAir))return {restricted:true};
  const at=responseLocation(record,definition.layerLocations[layerIndex],this.framePoseAt??this.poseAt,this.updateKey);
  if(at.unsupported)return {unsupportedLocation:true,reason:at.unsupported};
  const basis=at.basis||nativeSurfaceBasis(at.direction);if(!basis)return {unsupportedLocation:true};
  const [f,l,u]=basis,p=at.position;
  return {matrix:new T.Matrix4().set(f[0],l[0],u[0],p[0],f[1],l[1],u[1],p[1],f[2],l[2],u[2],p[2],0,0,0,1),reason:at.approximate??null};
 }
 update(clock,order=Infinity,context={}){
  // One pose lookup per attached object per frame, however many layers it carries.
  const key=this.updateKey=[clock,order],poseAt=this.poseAt,poses=new Map();
  this.framePoseAt=(datum,at)=>{if(at!==key)return poseAt?.(datum,at)??null;if(!poses.has(datum))poses.set(datum,poseAt?.(datum,at)??null);return poses.get(datum);};
  const state=super.update(clock,order,context);
  return this.state={...state,source:'damage_section_response + impact-dispatch objectResponseEffects',parity:false,lensRecords:this.lensRecords?.length??0,lensRecordClocks:this.lensRecords?.slice(0,12)??[]};
 }
 // Light parts of a record and the last tick any of them can live (definition lifetimes).
 lightPlan(record,lights){
  let plan=this.lightPlans?.get(record.id);if(plan)return plan;
  const definition=this.definitions?.get(record.effectTag.id),parts=definition?responseEffectParts(definition,record.rngKey).filter(p=>p.group==='ligh'):[];
  let end=-Infinity;for(const part of parts){const lifetime=lights.get(part.id)?.data?.DestroyLightAfter;end=Math.max(end,partCreationKey(record,part)[0]+(lifetime>0?Math.floor(lifetime*60):0));}
  plan={parts,end};this.lightPlans?.set(record.id,plan);return plan;
 }
 // Effect-part lights for NativeDynamicLights (tag_test 0x14045C580 'ligh' -> light_new
 // 0x140ADC260): created on the first tick of their event at the part frame. A definition's
 // "destroy light after" L > 0 deletes the light once more than L seconds of ticks have passed
 // (0x140ADF27D, after that tick's color update) and its color and intensity functions read
 // age / L, range 0.5 (0x140ADDCF1). A light without one is never deleted by its effect and is
 // not drawn here. lights: ligh tag index -> {tag, data} (query-object-bindings.json).
 lightCandidates(lights,clock,order=Infinity){
  const candidates=[],unresolved=new Set();let cpu=0;
  if(!this.timeline||!lights?.size)return {candidates,unresolved,cpu};
  const tick=Math.floor(clock),key=this.updateKey?.[0]===clock?this.updateKey:[clock,order],poseAt=this.framePoseAt??this.poseAt;
  for(const record of this.timeline.records){
   if(record.key[0]>tick)break;
   const plan=this.lightPlan(record,lights);if(!plan.parts.length||tick>plan.end)continue;
   for(const part of plan.parts){
    const created=partCreationKey(record,part);if(created[0]>tick||created[0]===tick&&created[1]>order)continue;
    const light=lights.get(part.id),def=light?.data;
    if(!def){unresolved.add(light?.unsupported?'light-definition-unreadable':'light-definition-missing');continue;}
    const lifetime=def.DestroyLightAfter,age=tick-created[0];
    if(!(lifetime>0)){unresolved.add('effect-light-without-lifetime');continue;}
    if(age>lifetime*60)continue;
    if(part.looping){unresolved.add('looping-effect-light-part');continue;}
    if(part.environment||part.camera){unresolved.add('restricted-light-part');continue;}
    if(def.Flags.value&1){cpu++;continue;}
    if(def.Type.value!==0){unresolved.add('frustum-light-bounding-sphere');continue;}
    const evaluated=lightColor(def,age/60/Math.max(lifetime,1e-4),null);if(evaluated.unresolved){unresolved.add(evaluated.unresolved);continue;}
    // An attached light ends with its object (0x140ADF214).
    const at=responsePartFrame(record,part,poseAt,key);if(at.unsupported){if(at.unsupported!=='object-response-owner-unposed')unresolved.add(at.unsupported);continue;}
    if(at.approximate)unresolved.add('effect-light-location:'+at.approximate);
    const maximumDistance=def.MaximumDistance>0?def.MaximumDistance:5;
    candidates.push({source:light.tag,recordId:record.id,flags:def.Flags.value,position:at.position,forward:at.forward,color:evaluated.color,diffusion:def.DistanceDiffusion,maximumDistance,radius:maximumDistance,
     fieldOfView:def.FrustumFieldOfView>0?def.FrustumFieldOfView:.5,smoothness:def.AngularSmoothness>0?def.AngularSmoothness:1,spherical:1,
     near:def.NearPriority?.value??0,far:def.FarPriority?.value??0,transition:def.TransitionDistance?.value??0});
   }
  }
  return {candidates,unresolved,cpu};
 }
 // effect-sounds.json (EffectSoundAssets.cs) beside the impact loader's prepared scene.
 loadSounds(local){
  const entry=local?.scene?.effectSounds,base=local?.sourceUrl;
  const url=entry?.schema==='mcc-effect-sounds/v1'&&entry.url==='effect-sounds.json'&&base?new URL(entry.url,base).href:null;
  if(url===this.soundsUrl)return;
  this.soundsUrl=url;this.sounds=null;this.soundSchedule=null;const token=this.soundsToken=(this.soundsToken||0)+1;
  if(!url){this.soundsState={status:'unavailable',reason:entry?'invalid effect sound manifest':'prepared scene has no effect sounds'};return;}
  this.soundsState={status:'loading'};
  fetch(url).then(r=>{if(!r.ok)throw Error('Effect sounds unavailable');return r.json();}).then(j=>{
   if(token!==this.soundsToken)return;
   if(j.schema!=='mcc-effect-sounds/v1')throw Error('Invalid effect sounds schema');
   const samples={};
   for(const [id,s] of Object.entries(j.samples||{})){if(!SAMPLE_FILE.test(s.url))throw Error('Invalid effect sound sample');const u=new URL(s.url,url);if(u.origin!==location.origin)throw Error('Effect sounds must be local');samples[id]={...s,url:u.href};}
   this.sounds={...j,samples};this.soundSchedule=null;this.soundsState={status:'ready',sounds:Object.keys(j.sounds||{}).length,samples:Object.keys(samples).length,unresolved:j.unresolved?.length??0};
  }).catch(error=>{if(token===this.soundsToken)this.soundsState={status:'error',reason:error.message};});
 }
 // The mixer schedule once the timeline and the sounds are both ready (null before).
 effectSoundSchedule(){
  if(this.soundSchedule)return this.soundSchedule;
  if(!this.sounds||!this.timeline||!this.replay?.film?.sha256)return null;
  const {records,unresolved}=objectResponseSoundRecords({records:this.timeline.records,definitions:this.definitions,sounds:this.sounds,poseAt:this.poseAt});
  const sounds=Object.fromEntries(Object.entries(this.sounds.sounds||{}).map(([k,d])=>['effect-sound:'+k,d]));
  return this.soundSchedule={schema:'halo3-effect-sound-schedule/v1',filmHash:this.replay.film.sha256,mapHash:this.sounds.sourceMapHash,sounds,samples:this.sounds.samples,records,unresolved};
 }
}
