// Native biped footsteps (installed MCC halo3.dll b209d845...).
//
// Timing: the biped update (0x3836C9) runs the animation manager (0x22E044), which advances each
// channel by speed*30*dt (0x26B840) and walks the dominant component's (0x26AFDC) frame events
// over [old, new) (0x2328B8), then a terminal pass and a loop pass from the loop frame (0x26B294;
// ported in native-channel-update.js). Generic frame events go through 0x34B614 to 0x37F74C,
// which handles only left foot (event type 2 -> foot 0), right foot (3 -> foot 1), both-feet
// shuffle (9 -> material-effect type 3) and body impact (10 -> type 7); left/right use walk
// (type 0) unless |object velocity (+0x74)|^2 > 2.25 (0x180847110), then run (type 1).
//
// Spawn 0x37F3D8: needs the biped ground mode (object +0x4DE == 1) and the definition's material
// effects (+0x8C). Position: contact point marker `contactPoints[foot]` (bipd +0x3F0), else the
// object origin. Grounded (object +0xA8 bit 7): ground material +0x544 and plane normal +0x548;
// otherwise a ray from the root node +0.1 along (0,0,-1), length 1, with normal (0,0,1).
// 0x245FF4 -> 0x2463B4 picks sounds (slots 0..2) and effects (3..5) for that type and material:
// entry, material sweetener of the definition's size (obje +0x1A, entry sweetener mode 1), entry
// secondary. 0x181BA4 gates both on a local view within 10 wu (types 0..9). 0x246130 creates each
// effect through 0x14CFCC at position + 0.01*normal with direction (0,0,-1) and the normal;
// 0x14D770 leaves effect scales A/B at their 0x14C2B4 default of 1.
//
// This module is pure. Spartans take the native base channel the viewer presents
// (native-locomotion.js); Elites and profiles without packaged gait clips keep the presented
// fallback (OriginalAnimations.thirdPersonPose, elite-body-pose.js). A native graph driver replaces
// both by calling footstepFromFrameEvent with the events its channel update dispatches.
import {typeEntry} from './native-impact-effects.js';
import {recordedEliteGaitCycles} from './elite-body-pose.js';
import {groundedGait} from './recorded-motion.js';
import {playerTimeline} from './player-timeline.js';
import {NativeLocomotionTimeline,nativeActionDirection,nativeCompanionFrame,nativeAirborneGate} from './native-locomotion.js';
const f=Math.fround;
const FOOTSTEP_EFFECT_OFFSET=.01,FOOTSTEP_DIRECTION=Object.freeze([0,0,-1]),FOOTSTEP_RAY=Object.freeze({rise:.1,length:1});
// 0x37F74C: frame event type -> {movement (material-effect type), foot}. velocity is the object's.
export function footstepFromFrameEvent(eventType,velocity){
 if(!Array.isArray(velocity)||velocity.length!==3||!velocity.every(Number.isFinite))throw Error('Native footstep velocity required');
 const [x,y,z]=velocity.map(f),speed2=f(f(f(x*x)+f(y*y))+f(z*z));
 switch(eventType){
  case 2:return {movement:speed2>f(2.25)?1:0,foot:0};
  case 3:return {movement:speed2>f(2.25)?1:0,foot:1};
  case 9:return {movement:3,foot:2};
  case 10:return {movement:7,foot:2};
  default:return null;
 }
}
// 0x2328B8 interval rule: events with low <= frame < high.
export function crossedFrameEvents(events,fromFrame,toFrame){
 const low=Math.min(f(fromFrame),f(toFrame)),high=Math.max(f(fromFrame),f(toFrame));
 return events.filter(e=>e.frame>=low&&e.frame<high);
}
// 0x26B294 for a looping channel that reached its end: [from, end) then [loopFrame, to).
export function loopedFrameEvents(events,fromFrame,toFrame,loopFrame=0){
 return toFrame>=fromFrame?crossedFrameEvents(events,fromFrame,toFrame):[...crossedFrameEvents(events,fromFrame,3.4028234663852886e38),...crossedFrameEvents(events,loopFrame,toFrame)];
}
// 0x26AFDC: event animation = greatest fixed13 component weight; the primary wins only when its
// remaining weight is greater. weights = [primary, additional0, additional1] in [0,1].
export function dominantComponent(weights){
 const fixed=weights.map(w=>Math.round(Math.max(0,Math.min(1,w))*8192));
 let selected=0,best=0,remaining=8192;
 for(let i=1;i<3;i++)if(fixed[i]>best){selected=i;best=fixed[i];remaining=((remaining-fixed[i])<<16)>>16;}
 return remaining>best?0:selected;
}
// 0x2463B4 for a biped footstep: slots in native order, null where the tag has none.
function footstepMaterialEffects(dispatch,foot,type,material,sweetenerSize){
 const effect=typeEntry(dispatch,foot,type,true,material),m=Number.isInteger(material)&&material>=0?dispatch.materials[material]:null;
 const sweetener=effect?.sweetenerMode===1&&Number.isInteger(sweetenerSize)&&sweetenerSize>=0?m?.sweetenerEffects?.[sweetenerSize]??null:null;
 const ref=r=>r?.group==='effe'?r:null;
 return [['material',effect?.tag],['sweetener',sweetener],['secondary',effect?.secondary]].map(([slot,tag],order)=>({slot:'footstep-'+slot,order,tag:ref(tag)})).filter(e=>e.tag);
}
// 0x246130: effect origin and 0x14CDC0 descriptor vectors.
function footstepPlacement(position,normal){
 return {position:position.map((v,i)=>v+normal[i]*FOOTSTEP_EFFECT_OFFSET),direction:FOOTSTEP_DIRECTION.slice(),normal:normal.slice()};
}
// impact-dispatch.json `footsteps` (MapEffects.ExportImpactDispatch) -> lookups.
export function footstepIndex(dispatch){
 const fs=dispatch?.footsteps;
 if(fs?.schema!=='halo3-footstep-dispatch/v1'||!Array.isArray(fs.units))throw Error('Footstep dispatch unavailable');
 const units=new Map(fs.units.map(u=>[u.tagIndex,u])),graphs=new Map((fs.graphs?.graphs||[]).map(g=>[g.tagIndex,{...g,byName:new Map(g.animations.map(a=>[a.name,a]))}]));
 const unitGraph=new Map((fs.graphs?.units||[]).map(u=>[u.unit,u.animationGraph?.id??null]));
 const foot=new Map((dispatch.materialEffects||[]).map(m=>[m.tagIndex,m]));
 // Inheritance closure, nearest graph first. Absent from every graph = no foot frame events.
 const animation=(unit,name)=>{const seen=new Set(),queue=[unitGraph.get(unit)];
  while(queue.length){const id=queue.shift();if(!Number.isInteger(id)||seen.has(id))continue;seen.add(id);const g=graphs.get(id);if(!g)continue;const a=g.byName.get(name);if(a)return {...a,graphTagIndex:id};for(const r of g.inheritance||[])queue.push(r?.id);}
  return null;};
 return {units,graphs,unitGraph,foot,animation,complete:!!fs.graphs};
}
// Viewer clip names ('combat rifle move_front.JMA') name graph animations ('combat:rifle:move_front').
export const graphAnimationName=clip=>String(clip||'').replace(/\.JM.$/,'').replace(/ /g,':');
const at=(rows,clock,key=r=>r.key)=>{let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(key(rows[m])[0]<=clock)lo=m+1;else hi=m;}return rows[lo-1];};
const LABELS=['move_front','move_back','move_left','move_right'];
// Presented directional blend (thirdPersonPose / applyEliteBasePose): idle base, forward/back and
// left/right clips weighted by |x| and |y|, toward the move clips by min(1, speed/0.9).
function presentedGaitWeights(localVelocity,clips=null){
 const gait=clips&&groundedGait(localVelocity,label=>clips[label]);
 if(gait){const movement=gait.weight;return {movement,forward:(gait.a.runWeight>=.5?'move_':'walk_')+gait.a.name,side:(gait.b.runWeight>=.5?'move_':'walk_')+gait.b.name,weights:[1-movement,movement*(1-gait.sideWeight),movement*gait.sideWeight]};}
 const [x,y]=localVelocity,speed=Math.hypot(x,y),movement=Math.min(1,speed/.9),sum=Math.abs(x)+Math.abs(y),side=sum?Math.abs(y)/sum:0;
 return {movement,forward:x>=0?'move_front':'move_back',side:y>=0?'move_left':'move_right',weights:[1-movement,movement*(1-side),movement*side]};
}
// Fallback presented phase. Spartan: life-elapsed 30 fps loop over the clip's frames
// (animations.js clipFrame). Elite with a bundle: recorded travel cycles (elite-body-pose.js
// clipFrames, two-frame seam) else the same life-elapsed loop.
function presentedClipFrame(kind,clip,{track,clock,bundle,order=Infinity}){
 const n=clip.frameCount,elapsed=(clock-(track.start?.[0]??0))*30/60;
 if(kind==='elite'&&bundle){
  const cycles=recordedEliteGaitCycles(track,bundle,clock,order),frame=cycles===null?elapsed:cycles*(bundle.clips.moveFront?.frameCount??20);
  const period=n-1+2;return {frame:((frame*period/n)%period+period)%period,period,phaseSource:cycles===null?'film-clock/30fps-assumption':'recorded-travel/authored-DxDy-strides'};
 }
 return {frame:(elapsed%n+n)%n,period:n,phaseSource:'life-elapsed/30fps'};
}
// 0x37F3D8 for one dispatched footstep call ({movement, foot}, from footstepFromFrameEvent or the
// native graph's 34B614 dispatch): contact marker, ground and material effects. surface is the
// ground under the origin (FootstepGround.sample).
function footstepStep({index,dispatch,unitTag,call,origin,surface,key,track,id}){
 const unit=index.units.get(unitTag),foot=unit?.materialEffects&&index.foot?.get(unit.materialEffects.id);
 const effects=dispatch&&foot?footstepMaterialEffects(dispatch,foot,call.movement,surface.material,unit.sweetenerSize):[];
 return {id,key,trackId:track.id,lifetime:track.lifetime,unitTag,movement:call.movement,foot:call.foot,contactMarker:unit?.contactPoints?.[call.foot]??null,
  origin,groundPosition:surface.position,normal:surface.normal,material:surface.material,triangle:surface.triangle,effects};
}
export function lifeUnits(replay){
 const units=new Map(),add=(r,kind)=>{if(r.kind===kind&&r.unitLifetime!=null&&Number.isInteger(r.unitTagIndex))units.set(r.unitLifetime,r.unitTagIndex);};
 if(replay.nativeFilmInputs?.mapHash===replay.map?.sha256)for(const r of replay.nativeFilmInputs.records||[])add(r,'unit-create');
 if(replay.deathAudioInputs?.mapHash===replay.map?.sha256)for(const r of replay.deathAudioInputs.records||[])add(r,'create');
 return units;
}
// Footstep events of one film from the presented gait. options:
//  index       footstepIndex(dispatch), or {units, animation(unit,name)} for timing only
//  dispatch    impact dispatch for effects (omit for timing only)
//  ground(p,unitTag) -> {material, normal, position, triangle} | null: 0x37F3D8 surface under the origin
//  motion(track,clock) -> {velocity}
//  airborne(track,clock,position,velocity) -> truthy when the presented pose is airborne
//  clip(track,clock,label,kind) -> viewer clip name for a gait label (null: not presented)
//  species(track,clock) -> 'spartan' | 'elite'; eliteBundle: elite-body-pose bundle (optional)
export function createFootstepTimeline(replay,options){
 const job=footstepTimelineJob(replay,options);for(;;){const step=job.next();if(step.done)return step.value;}
}
// The same build as a generator: yields every SLICE_TICKS ticks so a caller can spread the whole
// film across frames. The returned timeline is the one createFootstepTimeline returns.
const SLICE_TICKS=256;
export function* footstepTimelineJob(replay,{index,ground,motion,airborne=()=>false,sharedAirborneState=false,clip,gaitClips=()=>null,species=()=>'spartan',eliteBundle=null,dispatch}){
 let work=0;
 const records=[],stats={tracks:0,missingUnit:0,noMaterialEffects:0,airborne:0,attached:0,dead:0,noGround:0,events:0,withEffects:0},units=lifeUnits(replay);
 const phaseSources=new Set(),clipsWithoutFootEvents=new Set();
 for(const track of replay.tracks||[]){
  const unitTag=units.get(track.lifetime),unit=index.units.get(unitTag);
  if(!unit){stats.missingUnit++;continue;}
  stats.tracks++;
  const inputs=Array.isArray(replay.playerInputFrames)&&Number.isInteger(track.slot)?playerTimeline(replay.playerInputFrames,track):null;
  // Effects need the definition's material effects; timing alone (dispatch omitted) does not.
  const foot=unit.materialEffects&&index.foot?.get(unit.materialEffects.id);
  if(dispatch&&!foot){stats.noMaterialEffects++;continue;}
  const begin=track.start[0],end=Math.min(track.end?.[0]??replay.lastClock,replay.lastClock);
  const cache=new Map(),events=(kind,label,t)=>{const name=clip(track,t,label,kind);if(!name)return null;const key=kind+'|'+name;
   if(!cache.has(key)){const found=index.animation(unitTag,graphAnimationName(name));if(!found)clipsWithoutFootEvents.add(graphAnimationName(name));cache.set(key,found);}return cache.get(key);};
  // Spartan: the native base channel (native-locomotion.js). Crouched ticks use the profile's combat
  // clips (the packaged table has no crouch gait clips).
  const probe=(p,v,t)=>airborne(track,t,p,v);
  const gate=sharedAirborneState?probe:nativeAirborneGate(probe);
  const locomotion=inputs?new NativeLocomotionTimeline(track.start[0],t=>{
   const aim=at(track.aims||[],t,r=>r),row=at(track.positions||[],t,r=>r);if(!aim||!row||row[7])return null;
   const velocity=motion(track,t).velocity;if(gate(row.slice(3,6),velocity,t))return null;
   const yaw=Math.atan2(aim[4],aim[3]),c=Math.cos(yaw),s=Math.sin(yaw);
   return {mode:inputs.at(t)?.action.controls&1?'crouch':'combat',direction:nativeActionDirection(inputs,t),local:[velocity[0]*c+velocity[1]*s,-velocity[0]*s+velocity[1]*c]};
  },(mode,direction,t)=>{const table=gaitClips(track,t,'spartan'),run=table?.['move_'+direction],walk=table?.['walk_'+direction];
   return run&&walk&&run.speed>0&&walk.speed>0?{run:run.name,walk:walk.name,runFrames:run.frames,walkFrames:walk.frames,runSpeed:run.speed,walkSpeed:walk.speed}:null;},{rate:replay.rate?.value??60}):null;
  for(let t=begin+1;t<=end;t++){
   if(++work>=SLICE_TICKS){work=0;yield;}
   const life=at(track.vitality||[],t);if(life?.health?.value===0){stats.dead++;continue;}
   const attachment=at(track.attachments||[],t);if(attachment?.unitParent?.present||attachment?.attachment?.present){stats.attached++;continue;}
   const aim=at(track.aims||[],t,r=>r);if(!aim)continue;
   const velocity=motion(track,t).velocity,yaw=Math.atan2(aim[4],aim[3]);
   const kind=species(track,t);let animation,before,now,phaseSource;
   const s=kind==='spartan'?locomotion?.at(t):null;
   if(s&&s.key!=='none'&&(!s.direction||s.clips)){
    // 26B294 over [previous frame, frame) of this tick's dominant component (26AFDC); the walk
    // companion's frames through 232878. Idle has no locomotion foot events, and a new action
    // (frame 0) crosses nothing on its first tick. Profiles without gait clips keep the presented path.
    const p=locomotion.at(t-1);
    if(!s.direction||!p||p.since!==s.since||p.key!==s.key||p.clips!==s.clips)continue;
    const walk=dominantComponent([1-s.weight,s.weight,0])===1;
    animation=events(kind,(walk?'walk_':'move_')+s.direction,t);if(!animation)continue;
    const frame=x=>walk?nativeCompanionFrame(s.clips.runFrames,s.clips.walkFrames,x):x;
    before={frame:frame(p.frame)};now={frame:frame(s.frame)};phaseSource='native-locomotion-channel';
   }else{
    const local=[velocity[0]*Math.cos(yaw)+velocity[1]*Math.sin(yaw),-velocity[0]*Math.sin(yaw)+velocity[1]*Math.cos(yaw)];
    const crouched=!!(inputs?.at(t)?.action.controls&1),gait=presentedGaitWeights(local,crouched?null:gaitClips(track,t,kind));if(gait.movement<=.001)continue;
    const chosen=dominantComponent(gait.weights);if(chosen===0)continue;
    const label=chosen===1?gait.forward:gait.side;animation=events(kind,label,t);
    if(!animation)continue;
    now=presentedClipFrame(kind,animation,{track,clock:t,bundle:eliteBundle});before=presentedClipFrame(kind,animation,{track,clock:t-1,bundle:eliteBundle});phaseSource=now.phaseSource;
   }
   const crossed=loopedFrameEvents(animation.events,before.frame,now.frame);if(!crossed.length)continue;
   const row=at(track.positions,t,r=>r);if(!row||row[7]||t-row[0]>15)continue;
   const origin=row.slice(3,6);
   if(airborne(track,t,origin,velocity)){stats.airborne++;continue;}
   const surface=ground(origin,unitTag);if(!surface){stats.noGround++;continue;}
   for(const event of crossed){
    const call=footstepFromFrameEvent(event.type,velocity);if(!call)continue;
    stats.events++;phaseSources.add(phaseSource);
    const step=footstepStep({index,dispatch,unitTag,call,origin,surface,key:[t,0],track,id:`footstep:${track.lifetime}:${t}:${event.type}:${event.frame}`});
    if(step.effects.length)stats.withEffects++;
    records.push({...step,species:kind,eventType:event.type,animation:animation.name,graphTagIndex:animation.graphTagIndex,animationFrame:event.frame,phaseSource,
     evidence:'presented-gait-native-frame-event-crossing'});
   }
  }
 }
 records.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 return {schema:'halo3-footstep-timeline/v1',mapHash:replay.map?.sha256,filmHash:replay.film?.sha256,records,stats:{...stats,phaseSources:[...phaseSources],clipsWithoutFootEvents:[...clipsWithoutFootEvents]},
  unresolved:['local-view-relevance-0x181BA4','biped-ground-mode-+0x4DE','crouch-and-dual-gait-clips']};
}
// Effect creation records (native-impact-scene.js record shape) of a footstep timeline. position:
// the contact point marker when the caller resolved it (step.contactPosition), else the ground
// point under the origin; either way offset 0.01 along the ground normal (0x246130).
export function footstepEffectRecords(timeline){
 const records=[];
 for(const step of timeline.records)for(const effect of step.effects){
  const placed=footstepPlacement(step.contactPosition??step.groundPosition,step.normal);
  records.push({id:step.id+':'+effect.order,key:step.key.slice(),eventType:'footstep',slot:effect.slot,effectTag:effect.tag,materialType:step.material,
   ...placed,positionSpace:'map',scaleA:1,scaleB:1,rngKey:step.id+':'+effect.order,step,approximate:true});
 }
 return records;
}
// 0x37F3D8 ground: the surface a ray from origin + 0.1 along (0,0,-1), length 1, meets first
// (upward faces only). collision: parseMapCollision output.
export class FootstepGround{
 constructor(collision){
  const {positions:p,indices:ix,materials}=collision;this.collision=collision;this.cells=new Map();
  for(let t=0;t<materials.length;t++){
   const a=ix[t*3]*3,b=ix[t*3+1]*3,c=ix[t*3+2]*3,nz=(p[b]-p[a])*(p[c+1]-p[a+1])-(p[b+1]-p[a+1])*(p[c]-p[a]);if(!(nz>0))continue;
   const x0=Math.floor(Math.min(p[a],p[b],p[c])),x1=Math.floor(Math.max(p[a],p[b],p[c])),y0=Math.floor(Math.min(p[a+1],p[b+1],p[c+1])),y1=Math.floor(Math.max(p[a+1],p[b+1],p[c+1]));
   if(x1-x0>64||y1-y0>64){(this.large??=[]).push(t);continue;}
   for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){const k=x+','+y;let list=this.cells.get(k);if(!list)this.cells.set(k,list=[]);list.push(t);}
  }
 }
 sample([x,y,z]){
  const {positions:p,indices:ix,materials}=this.collision,top=z+FOOTSTEP_RAY.rise,bottom=top-FOOTSTEP_RAY.length;let best=null;
  for(const t of [...(this.cells.get(Math.floor(x)+','+Math.floor(y))||[]),...(this.large||[])]){
   const a=ix[t*3]*3,b=ix[t*3+1]*3,c=ix[t*3+2]*3,ux=p[b]-p[a],uy=p[b+1]-p[a+1],uz=p[b+2]-p[a+2],vx=p[c]-p[a],vy=p[c+1]-p[a+1],vz=p[c+2]-p[a+2],det=ux*vy-uy*vx;
   if(!(det>0))continue;
   const s=((x-p[a])*vy-(y-p[a+1])*vx)/det,r=(ux*(y-p[a+1])-uy*(x-p[a]))/det;
   if(s< -1e-6||r< -1e-6||s+r>1.000001)continue;
   const height=p[a+2]+s*uz+r*vz;if(height>top||height<bottom||best&&height<=best.position[2])continue;
   const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,length=Math.hypot(nx,ny,det);
   best={material:materials[t],position:[x,y,height],normal:[nx/length,ny/length,det/length],triangle:t};
  }
  return best;
 }
}
const nativeFootstepProvenance=Object.freeze({dispatch:'0x34B614',frameEvent:'0x37F74C',spawn:'0x37F3D8',materialEffects:'0x245FF4',lookup:'0x2463B4',
 relevance:'0x181BA4',effects:'0x246130',effect:'0x14CFCC',channel:'0x26B294',interval:'0x2328B8',dominant:'0x26AFDC'});
