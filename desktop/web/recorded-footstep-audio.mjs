import {recordedMotion} from './slice/recorded-motion.js';
import {createNativeCharacterChannelTimeline} from './slice/native-character-channels.js';
import {createFootstepTimeline,graphAnimationName,lifeUnits} from './slice/native-footsteps.js';
import {nativeLandingState,NATIVE_MP_SPARTAN_LANDING} from './slice/native-locomotion.js';
const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1];
// Default on: footstep ticks are the native frame-event crossings (0x26B294 / 0x2328B8 / 0x37F74C)
// of the clip the viewer presents. HaloPrototype.nativeFootstepTiming=false restores the earlier
// periodic schedule; so does any failure of the native timing pass (stats.nativeTimingError).
const nativeTiming=()=>globalThis.HaloPrototype?.nativeFootstepTiming!==false;
function at(rows,clock,key=r=>r.key){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(key(rows[m])[0]<=clock)lo=m+1;else hi=m;}return [rows[lo-1],rows[lo]];}
// The presented fallback gait restarts at track.start[0] for each actor life.
// Source foot markers must use that same phase, including after a respawn.
export function* recordedFootstepClocks(lifeStart,lifeEnd,clip,eventFrame){
 const period=clip.frames*60/clip.fps,first=lifeStart+eventFrame*60/clip.fps;
 if(!(period>0)||!Number.isFinite(first))throw Error('Invalid source footstep phase');
 for(let clock=first;clock<lifeEnd;clock+=period)yield clock;
}
export class FootstepSurfaces{
 constructor(values){
  if(values.length%10)throw Error('Invalid footstep collision buffer');this.values=values;this.cells=new Map();
  for(let i=0;i<values.length;i+=10){const xs=[values[i],values[i+3],values[i+6]],ys=[values[i+1],values[i+4],values[i+7]];
   for(let x=Math.floor(Math.min(...xs));x<=Math.floor(Math.max(...xs));x++)for(let y=Math.floor(Math.min(...ys));y<=Math.floor(Math.max(...ys));y++){const k=x+','+y;if(!this.cells.has(k))this.cells.set(k,[]);this.cells.get(k).push(i);}
  }
 }
 sample(position,minimumNormal=.5){
  const [x,y,z]=position,v=this.values;let best=null;
  for(const i of this.cells.get(Math.floor(x)+','+Math.floor(y))||[]){
   const ax=v[i],ay=v[i+1],az=v[i+2],ux=v[i+3]-ax,uy=v[i+4]-ay,uz=v[i+5]-az,vx=v[i+6]-ax,vy=v[i+7]-ay,vz=v[i+8]-az,det=ux*vy-uy*vx;
   if(det<=0)continue;const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz;
   if(det/Math.hypot(nx,ny,det)<minimumNormal)continue;
   const b=((x-ax)*vy-(y-ay)*vx)/det,c=(ux*(y-ay)-uy*(x-ax))/det;
   if(b< -1e-6||c< -1e-6||b+c>1.000001)continue;
   const height=az+b*uz+c*vz,distance=Math.abs(z-height);
   // Explicit presentation tolerance for quantized recorded feet positions.
   // No nearby floor means no step, including jumps above this narrow band.
   if(distance>.06||best&&distance>=best.distance)continue;
   const length=Math.hypot(nx,ny,det);
   best={material:v[i+9],position:[x,y,height],normal:[nx/length,ny/length,det/length],distance,triangle:i/10};
  }
  return best;
 }
}
function materialRow(rows,materials,material){
 const visited=new Set();
 if(!rows)return null;
 while(Number.isInteger(material)&&material>=0&&materials[material]&&!visited.has(material)){
  visited.add(material);const row=rows.find(r=>r.material===material);if(row)return row;
  material=materials[material].parent;
 }
 return null;
}
function resolveFootstep(bindings,unitTag,movement,material){
 return materialRow(bindings.effects[bindings.units[unitTag]?.effects]?.[movement],bindings.materials,material);
}
// Jump (0x3CF490, material effects type 4) and landing (0x3CEAA8, type 5, or 8 for a hard landing;
// class from 0x3CF7B8 = nativeLandingState) sounds, on both feet. The film has no contact state, so
// a jump or landing is a change of recorded support against the footstep collision surfaces:
// a jump leaves it rising faster than 1.5 (the launch test of playback-airborne.js), a landing
// returns after a flight of at least MIN_FLIGHT_TICKS and uses the recorded fall speed before contact.
const MIN_FLIGHT_TICKS=6,JUMP_SPEED=1.5;
export function appendJumpsAndLandings(replay,scene,surfaces,result){
 const impact=scene.impactAudio,bindings=scene.footsteps;
 if(impact?.schema!=='halo3-impact-audio/v1'||impact.mapHash!==replay.map.sha256)return result;
 const units=lifeUnits(replay),stats={jumps:0,landings:0,hardLandings:0,silentMaterial:0,missingUnit:0};
 const authoredUnits=Object.values(impact.units).filter(u=>u.effects!=null),fallback=authoredUnits.length===1?authoredUnits[0]:null;
 const push=(kind,track,unitTag,rows,key,contact)=>{
  const row=materialRow(rows,bindings.materials,contact.material);
  if(!row?.sounds.length){stats.silentMaterial++;return false;}
  result.records.push({id:`${kind}:${track.lifetime}:${key[0]}`,key,trackId:track.id,unitTag,movement:kind,foot:2,material:contact.material,selectedMaterial:row.material,position:contact.position,sounds:row.sounds,evidence:'recorded-playback-authored-jump-landing-reconstruction'});
  return true;
 };
 for(const track of replay.tracks){
  const known=units.get(track.lifetime),unit=impact.units[known]??fallback;
  if(!unit){stats.missingUnit++;continue;}
  const rows=impact.effects[unit.effects];if(!rows)continue;
  const minimumNormal=(bindings.units[known]??Object.values(bindings.units).find(u=>u.effects===unit.effects))?.minimumNormal??.5;
  const landing={...NATIVE_MP_SPARTAN_LANDING,minSoftSpeed:unit.minimumSoftLanding,minHardSpeed:unit.minimumHardLanding};
  let grounded=null,lastContact=null,airborneFrom=null,previousClock=null;
  for(const row of track.positions||[]){
   const clock=row[0],position=row.slice(3,6),attachment=at(track.attachments||[],clock)[0];
   if(row[7]||!position.every(Number.isFinite)||attachment?.unitParent?.present||attachment?.attachment?.present||at(track.vitality||[],clock)[0]?.health?.value===0){grounded=null;lastContact=null;airborneFrom=null;previousClock=clock;continue;}
   const contact=surfaces.sample(position,minimumNormal),now=!!contact;
   if(grounded===true&&!now){
    airborneFrom=clock;
    if(recordedMotion(track,clock).velocity[2]>JUMP_SPEED&&lastContact&&push('jump',track,known,rows.jump,row.slice(0,2),lastContact))stats.jumps++;
   }else if(grounded===false&&now&&airborneFrom!==null&&clock-airborneFrom>=MIN_FLIGHT_TICKS){
    const speed=Math.max(0,-recordedMotion(track,previousClock??clock).velocity[2]),state=nativeLandingState(speed,landing);
    if(state.type!=='none'&&push('land',track,known,state.type==='hard'?rows.landHard:rows.land,row.slice(0,2),contact)){stats.landings++;if(state.type==='hard')stats.hardLandings++;}
   }
   if(now){airborneFrom=null;lastContact=contact;}else if(airborneFrom===null&&grounded===null)airborneFrom=clock;
   grounded=now;previousClock=clock;
  }
 }
 result.records.sort((a,b)=>cmp(a.key,b.key));result.stats.jumpsAndLandings=stats;
 return result;
}
export function createRecordedFootsteps(replay,scene,animations,surfaces,weaponMap){
 const bindings=scene.footsteps;
 if(bindings?.mapHash!==replay.map.sha256||bindings.surfaces?.mapHash!==replay.map.sha256)throw Error('Footstep map identity mismatch');
 const steps=()=>{
  if(!nativeTiming())return createPeriodicFootsteps(replay,scene,animations,surfaces,weaponMap);
  try{return createNativeTimedFootsteps(replay,scene,animations,surfaces,weaponMap);}
  catch(error){const result=createPeriodicFootsteps(replay,scene,animations,surfaces,weaponMap);result.stats.nativeTimingError=error.message;return result;}
 };
 return appendJumpsAndLandings(replay,scene,surfaces,steps());
}
// Presented clip frame events from the packaged clip table (each profile clip's LeftFoot/RightFoot
// frames from the installed graph; foot 0 = event type 2, foot 1 = type 3).
function packagedClipEvents(animations){
 const clips=new Map();
 for(const profile of Object.values(animations.profiles||{}))for(const clip of Object.values(profile)){
  const name=graphAnimationName(clip.name);
  if(!clips.has(name))clips.set(name,{name,frameCount:clip.frames,events:clip.events.map(e=>({type:e.foot===0?2:3,frame:e.frame}))});
 }
 return clips;
}
function createNativeTimedFootsteps(replay,scene,animations,surfaces,weaponMap){
 const records=[],stats={missingUnit:0,missingSurface:0,silentMaterial:0,timing:'native-frame-event-crossing'},bindings=scene.footsteps;
 const clips=packagedClipEvents(animations),channels=createNativeCharacterChannelTimeline(replay);
 const units=new Map(Object.keys(bindings.units).map(tag=>[Number(tag),{tagIndex:Number(tag),contactPoints:null}]));
 const timeline=createFootstepTimeline(replay,{index:{units,animation:(unit,name)=>clips.get(name)??null},
  ground:(position,unitTag)=>surfaces.sample(position,bindings.units[unitTag].minimumNormal),
  motion:(track,clock)=>recordedMotion(track,clock),airborne:(track,clock)=>!!channels.sample(track,clock),
  gaitClips:(track,clock)=>{const inventory=at(track.inventory||[],clock)[0],id=weaponMap.tags?.[inventory?.weapons?.[inventory.primary]?.tagIndex];return animations.profiles[id];},
  // Packaged clips are the Spartan profiles' (as the periodic schedule used for every unit).
  clip:(track,clock,label)=>{const inventory=at(track.inventory||[],clock)[0],id=weaponMap.tags?.[inventory?.weapons?.[inventory.primary]?.tagIndex];return animations.profiles[id]?.[label]?.name??null;}});
 stats.missingUnit=timeline.stats.missingUnit;stats.missingSurface=timeline.stats.noGround;stats.events=timeline.stats.events;
 for(const step of timeline.records){
  const row=step.movement<2?resolveFootstep(bindings,step.unitTag,step.movement,step.material):null;
  if(!row?.sounds.length){stats.silentMaterial++;continue;}
  records.push({id:`footstep:${step.lifetime}:${step.key[0]}:${step.foot}`,key:step.key.slice(),trackId:step.trackId,unitTag:step.unitTag,movement:step.movement,foot:step.foot,material:step.material,selectedMaterial:row.material,
   position:step.groundPosition,sounds:row.sounds,animation:step.animation,animationFrame:step.animationFrame,evidence:'recorded-playback-authored-footstep-reconstruction',timing:step.evidence});
 }
 return {schema:'halo3-recorded-footsteps/v1',mapHash:replay.map.sha256,filmHash:replay.film?.sha256,records:records.sort((a,b)=>cmp(a.key,b.key)),stats};
}
function createPeriodicFootsteps(replay,scene,animations,surfaces,weaponMap){
 const records=[],stats={missingUnit:0,missingSurface:0,silentMaterial:0,timing:'periodic-life-phase'},bindings=scene.footsteps;
 const inputs=replay.nativeFilmInputs,units=new Map();
 if(inputs?.mapHash===replay.map.sha256)for(const r of inputs.records||[])if(r.kind==='unit-create')units.set(r.unitLifetime,r.unitTagIndex);
 if(replay.deathAudioInputs?.mapHash===replay.map.sha256)for(const r of replay.deathAudioInputs.records||[])if(r.kind==='create')units.set(r.unitLifetime,r.unitTagIndex);
 const channels=createNativeCharacterChannelTimeline(replay);
 for(const track of replay.tracks){
  const unitTag=units.get(track.lifetime),unit=bindings.units[unitTag];if(!unit){stats.missingUnit++;continue;}
  const begin=track.start[0],end=Math.min(track.end?.[0]??replay.lastClock,replay.lastClock),candidate=new Map();
  const profileIds=new Set((track.inventory||[]).map(r=>weaponMap.tags?.[r.weapons?.[r.primary]?.tagIndex]).filter(Boolean));
  for(const id of profileIds)for(const [label,clip]of Object.entries(animations.profiles[id]||{}))for(const event of clip.events){
   for(const clock of recordedFootstepClocks(begin,end,clip,event.frame)){const list=candidate.get(clock)||[];list.push({id,label,clip,event});candidate.set(clock,list);}
  }
  for(const [clock,options]of [...candidate].sort((a,b)=>a[0]-b[0])){
   if(channels.sample(track,clock)||at(track.vitality||[],clock)[0]?.health?.value===0)continue;
   const attachment=at(track.attachments||[],clock)[0];if(attachment?.unitParent?.present||attachment?.attachment?.present)continue;
   const inventory=at(track.inventory||[],clock)[0],id=weaponMap.tags?.[inventory?.weapons?.[inventory.primary]?.tagIndex];
   const velocity=recordedMotion(track,clock).velocity,aim=at(track.aims||[],clock,r=>r)[0];
   if(!aim||Math.hypot(velocity[0],velocity[1])<.05)continue;
   const yaw=Math.atan2(aim[4],aim[3]),x=velocity[0]*Math.cos(yaw)+velocity[1]*Math.sin(yaw),y=-velocity[0]*Math.sin(yaw)+velocity[1]*Math.cos(yaw);
   // Same directional blend as OriginalAnimations.thirdPerson; only the
   // dominant clip emits events, so blended left/right clips cannot double up.
   const label=Math.abs(y)>Math.abs(x)?(y>=0?'move_left':'move_right'):(x>=0?'move_front':'move_back'),option=options.find(o=>o.id===id&&o.label===label);
   if(!option)continue;
   const [a,b]=at(track.positions,clock,r=>r);if(!a||a[7])continue;
   let position=a.slice(3,6);
   if(b&&b[0]>a[0]&&b[0]-a[0]<=15&&!b[7]&&Math.hypot(...b.slice(3,6).map((v,i)=>v-position[i]))<=4){const t=(clock-a[0])/(b[0]-a[0]);position=position.map((v,i)=>v+(b[i+3]-v)*t);}
   else if(clock-a[0]>15)continue;
   const contact=surfaces.sample(position,unit.minimumNormal);if(!contact){stats.missingSurface++;continue;}
   const movement=Math.fround(velocity.reduce((s,v)=>s+v*v,0))>2.25?1:0,row=resolveFootstep(bindings,unitTag,movement,contact.material);
   if(!row?.sounds.length){stats.silentMaterial++;continue;}
   records.push({id:`footstep:${track.lifetime}:${clock}:${option.event.foot}`,key:[clock,0],trackId:track.id,unitTag,movement,foot:option.event.foot,material:contact.material,selectedMaterial:row.material,position:contact.position,sounds:row.sounds,animation:option.clip.name,animationFrame:option.event.frame,evidence:'recorded-playback-authored-footstep-reconstruction'});
  }
 }
 return {schema:'halo3-recorded-footsteps/v1',mapHash:replay.map.sha256,filmHash:replay.film?.sha256,records:records.sort((a,b)=>cmp(a.key,b.key)),stats};
}
export async function loadRecordedFootsteps(replay,scene,fetcher){
 const get=async url=>{const r=await fetcher(url);if(!r.ok)throw Error('Footstep asset unavailable: '+url);return r;};
 const [animationResponse,weaponResponse,surfaceResponse]=await Promise.all([get('audio/footstep-animations.json'),get('animated/map-weapons.json'),get(scene.footsteps.surfaces.url)]);
 const bytes=await surfaceResponse.arrayBuffer();
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 if(digest!==scene.footsteps.surfaces.sha256)throw Error('Footstep surface hash mismatch');
 return createRecordedFootsteps(replay,scene,await animationResponse.json(),new FootstepSurfaces(new Float32Array(bytes)),(await weaponResponse.json()).maps[replay.map.sha256]||{});
}
