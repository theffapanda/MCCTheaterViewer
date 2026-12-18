import * as T from './three.module.js';
import './native-particle-functions.js';
const Native=globalThis.HaloNativeFunctions,mean=b=>((b?.Lower||0)+(b?.Upper||0))/2;
const validVector=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
const chargeIndexes=new WeakMap();
const beamIndexes=new WeakMap(),beamLifetimes=new WeakMap();
function beamIndex(shots,data,weaponTags){
 if(!shots)return null;
 const cached=beamIndexes.get(shots);
 if(cached?.length===shots.length&&cached.data===data&&cached.weaponTags===weaponTags)return cached;
 // The decoded stream is fixed for the film. Carry the burst counter through
 // every recorded shot once so a later seek can start at any short beam window.
 const entries=[...shots].sort((a,b)=>a.clock-b.clock||a.order-b.order),byKey=new Map(),previous=new Map();
 for(const shot of entries){
  const weapon=data?.weapons?.[weaponTags?.[shot.weaponTagIndex]],barrel=weapon?.barrels?.[shot.barrel||0];
  if(!barrel)continue;
  const key=shot.lifetime+':'+shot.weaponTagIndex+':'+(shot.barrel||0),prior=previous.get(key);
  const burstSize=barrel.firing?.ShotsPerFire?.Upper||1,interval=60/(barrel.firing?.RoundsPerSecond?.Lower||60);
  const oneEffectPerBurst=barrel.flags?.Halo3?.includes('Use1FiringEffectPerBurst');
  const chargedDischarge=oneEffectPerBurst&&weapon.triggers?.some(t=>t.Behavior==='SpewCharge'&&t.SecondaryBarrel===shot.barrel);
  const inBurst=prior&&(chargedDischarge?shot.clock-prior.clock<=30:prior.count<burstSize&&shot.clock-prior.clock<=Math.ceil(interval)+1);
  const state={clock:shot.clock,count:inBurst?prior.count+1:1};previous.set(key,state);
  let history=byKey.get(key);if(!history){history=[];byKey.set(key,history);}history.push(state);
 }
 const index={length:shots.length,data,weaponTags,entries,byKey};beamIndexes.set(shots,index);return index;
}
function beamWindowTicks(descriptors){
 if(!descriptors)return 0;
 const cached=beamLifetimes.get(descriptors);if(cached!==undefined)return cached;
 let ticks=0;
 for(const layer of Object.values(descriptors)){
  if(!layer?.route?.length)continue;
  const life=mean(layer.route.at(-1).duration)+layer.route.reduce((n,r)=>n+mean(r.delay),0);
  if(!Number.isFinite(life)){ticks=Infinity;break;}
  ticks=Math.max(ticks,life*60);
 }
 beamLifetimes.set(descriptors,ticks);return ticks;
}
function beamWindow(index,startClock,clock){
 let low=0,high=index.entries.length;
 while(low<high){const mid=(low+high)>>>1;if(index.entries[mid].clock<startClock)low=mid+1;else high=mid;}
 const first=low;high=index.entries.length;
 while(low<high){const mid=(low+high)>>>1;if(index.entries[mid].clock<=clock)low=mid+1;else high=mid;}
 return index.entries.slice(first,low);
}
function beamPrior(index,key,startClock){
 const history=index.byKey.get(key);if(!history)return null;
 let low=0,high=history.length;
 while(low<high){const mid=(low+high)>>>1;if(history[mid].clock<startClock)low=mid+1;else high=mid;}
 return low?history[low-1]:null;
}
function hasRecordedPulse(index,key,pulse){
 const history=index.byKey.get(key);if(!history)return false;
 let low=0,high=history.length;
 while(low<high){const mid=(low+high)>>>1;if(history[mid].clock<pulse-1)low=mid+1;else high=mid;}
 return low<history.length&&history[low].clock<=pulse+1;
}
function chargeDischarges(shots,data,weaponTags){
 if(!shots)return [];
 // Decoded shot streams and weapon definitions are immutable for a film.
 // Index discharge boundaries once; poses and muzzle origins remain live.
 const cached=chargeIndexes.get(shots);
 if(window.HaloPrototype?.beamChargeIndex!==false&&cached?.length===shots.length&&cached.data===data&&cached.weaponTags===weaponTags)return cached.entries;
 const entries=[],seen=new Map();
 for(const shot of shots){
  const weapon=data?.weapons?.[weaponTags?.[shot.weaponTagIndex]],trigger=weapon?.triggers?.find(t=>t.Behavior==='SpewCharge'&&t.SecondaryBarrel===shot.barrel&&t.Charging?.OverchargedAction==='Discharge');
  if(!trigger)continue;
  const key=shot.lifetime+':'+shot.weaponTagIndex,previous=seen.get(key);
  seen.set(key,shot.clock);
  if(previous!==undefined&&shot.clock-previous<=30)continue;
  entries.push({shot,trigger,onset:shot.clock-trigger.Charging.ChargingTime*60});
 }
 chargeIndexes.set(shots,{length:shots.length,data,weaponTags,entries});return entries;
}

// Charging rounds (recorder-fire-simulation.js). A spew-charge trigger fires its primary barrel while it charges (Spartan
// Laser: one round every 5 ticks, MCC weapon +0x1B1 state 1), and each round's firing effect (fx\firing_tracer) carries a
// 0.04 s beam: the charging beam is a short flash per round, not one beam for the whole charge (Longshore 95A5D8E6: MCC
// shows it on about one frame in five, the rounds at 718, 1648, 4863, 11577 fall between frames without it). The
// recording player's rounds are recorder shots, already in `shots`; the other players' are chargeRoundsFor(). The
// whole-charge synthetic beam below stays only for a lifetime the simulation does not cover.
function chargeSimulated(lifetime,tagIndex,clock){
 const host=window.HaloHost||window.parent,fire=host.HaloRecorderFire,replay=host.HALO_REPLAY;if(!fire||!replay||window.HaloPrototype?.chargeRoundBeams===false)return false;
 const track=replay.tracks.find(t=>t.lifetime===lifetime&&t.start[0]<=clock&&(!t.end||clock<t.end[0]));if(!track)return false;
 return fire.resolves?.(track.id,tagIndex)===true||!!fire.remoteTracks?.has(track.id)&&!fire.unresolved?.has(track.id+':'+tagIndex);
}
// The other players' charging rounds still inside their beam's life, one ray each from the shooter's pose at the round.
function remoteChargeRoundRays(clock,data,weaponTags,descriptors,firstPersonLifetime,firstPersonMuzzle){
 const host=window.HaloHost||window.parent,fire=host.HaloRecorderFire,replay=host.HALO_REPLAY,P=host.HaloPlayback;
 if(!fire?.remoteTracks||!replay||!P||window.HaloPrototype?.chargeRoundBeams===false)return [];
 const rays=[],tracks=fire.trackById??=new Map(replay.tracks.map(t=>[t.id,t]));
 for(const trackId of fire.remoteTracks.keys()){
  const rounds=fire.chargeRoundsFor(trackId);if(!rounds.length)continue;
  // Rounds are in tick order: walk back from the latest at or before this clock while a beam of it can still be alive.
  let lo=0,hi=rounds.length-1,last=-1;while(lo<=hi){const m=lo+hi>>1;if(rounds[m].clock<=clock){last=m;lo=m+1;}else hi=m-1;}
  for(let i=last;i>=0;i--){const round=rounds[i];
   const barrel=data?.weapons?.[weaponTags?.[round.weaponTagIndex]]?.barrels?.[round.barrel];if(!barrel)continue;
   const life=Math.max(0,...(barrel.firingRoutes||[]).flatMap(route=>route.primary?.beamIds||[]).flatMap(id=>(descriptors?.[id]?.route||[]).map(entry=>mean(entry.duration)+mean(entry.delay))));
   if(!(clock-round.clock<life*60))break;
   if(fire.unresolved?.has(trackId+':'+round.weaponTagIndex))continue;
   const track=tracks.get(trackId);if(!track)break;
   const pose=P.sampleTrack(track,round.clock,{interpolate:true,interpolateAim:true,staleAfter:Infinity});
   if(!validVector(pose?.position)||!validVector(pose?.aim?.direction)||pose.status==='saturated coordinate')continue;
   const first=track.lifetime===firstPersonLifetime&&validVector(firstPersonMuzzle);
   rays.push({clock:round.clock,order:-1,lifetime:track.lifetime,weaponTagIndex:round.weaponTagIndex,weaponSlot:round.weaponSlot,barrel:round.barrel,
    origin:first?firstPersonMuzzle:pose.position.map((v,axis)=>v+(axis===2?.55:0)),direction:pose.aim.direction,approximate:true,provenance:'recorder-fire-simulation/remote-charge-round'});
  }
 }
 return rays;
}

function successfulChargeRays(shots,clock,data,weaponTags,firstPersonLifetime,firstPersonMuzzle){
 const replay=(window.HaloHost||window.parent).HALO_REPLAY,P=(window.HaloHost||window.parent).HaloPlayback;if(!replay||!P)return [];
 const rays=[];
 for(const {shot,trigger,onset} of chargeDischarges(shots,data,weaponTags)){
  if(clock<onset||clock>=shot.clock)continue;
  if(chargeSimulated(shot.lifetime,shot.weaponTagIndex,clock))continue;
  const track=replay.tracks.find(t=>t.lifetime===shot.lifetime&&t.start[0]<=clock&&(!t.end||clock<t.end[0]));if(!track)continue;
  const pose=P.sampleTrack(track,clock,{interpolate:true,interpolateAim:true,staleAfter:Infinity});
  const inv=(track.inventory||[]).filter(i=>i.key[0]<=clock).at(-1);
  if(!validVector(pose?.position)||!validVector(pose.aim?.direction)||inv?.weapons?.[inv.primary]?.tagIndex!==shot.weaponTagIndex)continue;
  const firstPersonOrigin=shot.lifetime===firstPersonLifetime&&validVector(firstPersonMuzzle)?firstPersonMuzzle:null;
  const dischargeTrack=firstPersonOrigin?null:replay.tracks.find(t=>t.lifetime===shot.lifetime&&t.start[0]<=shot.clock&&(!t.end||shot.clock<t.end[0]));
  const discharge=dischargeTrack&&P.sampleTrack(dischargeTrack,shot.clock,{interpolate:true,staleAfter:Infinity});
  if(!firstPersonOrigin&&(!validVector(discharge?.position)||!validVector(shot.origin)))continue;
  // Only successful charges can be inferred from a recorded discharge. Aborted
  // charges and exact native trigger acceptance remain unavailable. Preserve
  // the recorded ray's origin offset for world views. The viewed player's
  // posed muzzle supplies its charge origin when the film omits shot position.
  // keyClock: the charge beam is one beam for the whole charge. Its key once held the presentation clock, so every
  // draw of a 2.5 s charge threw the beam's mesh away and built a new one (12-17).
  rays.push({...shot,clock,keyClock:shot.clock,order:-1,barrel:trigger.PrimaryBarrel,origin:firstPersonOrigin||pose.position.map((v,i)=>v+shot.origin[i]-discharge.position[i]),direction:pose.aim.direction,inferredCharge:true});
 }
 return rays;
}

function inputChargeRays(timeline,clock,existing,firstPersonLifetime,firstPersonMuzzle){
 const replay=(window.HaloHost||window.parent).HALO_REPLAY,P=(window.HaloHost||window.parent).HaloPlayback,rays=[];
 if(!timeline||!replay||!P)return rays;
 const covered=new Set(existing.map(shot=>shot.lifetime+':'+shot.weaponTagIndex));
 for(const span of timeline.activeCharges(clock)){
  if(covered.has(span.lifetime+':'+span.weaponTagIndex)||chargeSimulated(span.lifetime,span.weaponTagIndex,clock))continue;
  const pose=P.sampleTrack(span.track,clock,{interpolate:true,interpolateAim:true,staleAfter:Infinity});
  if(!validVector(pose?.position)||!validVector(pose.aim?.direction)||pose.status==='saturated coordinate')continue;
  const first=span.lifetime===firstPersonLifetime&&validVector(firstPersonMuzzle);
  rays.push({clock,keyClock:span.onset,order:-1,lifetime:span.lifetime,weaponTagIndex:span.weaponTagIndex,barrel:0,
   origin:first?firstPersonMuzzle:pose.position.map((value,axis)=>value+(axis===2?.55:0)),direction:pose.aim.direction,
   approximate:true,inferredCharge:true,provenance:(span.requestProvenance||'recorded-trigger')+'/charge-ray'});
 }
 return rays;
}

// Spew weapons can fire without a weapon_fire record or replicated battery
// change. A recorded primary-trigger span certifies input, while the authored
// 30 rounds/second rate supplies only an estimated pulse phase. Reconstruct
// the short-lived beams from nearby pulses at each requested clock so seeking
// or reversing never depends on frames that happened to be rendered earlier.
function inputSpewRays(timeline,clock,order,descriptors,data,weaponTags,recordedShots,firstPersonLifetime,firstPersonMuzzle,index){
 const replay=(window.HaloHost||window.parent).HALO_REPLAY,P=(window.HaloHost||window.parent).HaloPlayback;if(!timeline?.spans?.length||!replay||!P)return [];
 const rays=[];
 for(const span of timeline.spans){
  const weapon=data?.weapons?.[weaponTags?.[span.weaponTagIndex]],trigger=weapon?.triggers?.find(t=>t.Input==='RightTrigger'&&t.Behavior==='Spew'&&t.PrimaryBarrel===0),barrel=weapon?.barrels?.[0];
  if(!trigger||!barrel?.firingRoutes?.some(route=>route.primary?.beamIds?.length))continue;
  const ids=barrel.firingRoutes.flatMap(route=>route.primary?.beamIds||[]),life=Math.max(0,...ids.flatMap(id=>(descriptors[id]?.route||[]).map(entry=>mean(entry.duration)+mean(entry.delay))));
  if(!(life>0))continue;
  const interval=60/(barrel.firing?.RoundsPerSecond?.Lower||60),step=Math.max(1,Math.round(interval));
  // Pulses sit on whole film ticks (12-08): from a fractional presentation clock the modelled pulses moved with every
  // presentation (new beam keys and vertices each time = shimmer).
  const tickNow=Math.floor(clock),firstClock=Math.max(span.start,tickNow-Math.ceil(life*60)-1),lastClock=Math.min(tickNow,span.end-1);
  if(firstClock>lastClock)continue;
  const track=span.track||replay.tracks.find(t=>t.lifetime===span.lifetime&&t.start[0]<=firstClock&&(!t.end||firstClock<t.end[0]));
  if(!track)continue;
  const pulseAt=timeline.acceptedFireVerified===true?timeline.fireAt:timeline.requestedFireAt??timeline.fireAt;
  const modeled=pulseAt?.(span.lifetime,firstClock),stride=modeled==null?step:1;
  const firstPulse=modeled==null?span.start+Math.max(0,Math.ceil((firstClock-span.start)/step))*step:firstClock;
  for(let pulse=firstPulse;pulse<=lastClock;pulse+=stride){
   const predicted=pulseAt?.(span.lifetime,pulse);
   // The film certifies a trigger request, while accepted shots and heat are
   // unknown. Do not silence a requested beam with an unverified heat model.
   if(predicted===false||predicted!==true&&timeline.acceptedFireVerified===true&&
      timeline.heatAt?.(span.lifetime,pulse-1)?.overheated)continue;
   const recorded=index?hasRecordedPulse(index,span.lifetime+':'+span.weaponTagIndex+':0',pulse)
    :recordedShots?.some(shot=>shot.lifetime===span.lifetime&&shot.weaponTagIndex===span.weaponTagIndex&&(shot.barrel||0)===0&&Math.abs(shot.clock-pulse)<=1);
   if(pulse===clock&&order<0||recorded)continue;
   const pose=P.sampleTrack(track,pulse,{interpolate:true,interpolateAim:true,staleAfter:Infinity});
   if(!validVector(pose?.position)||!validVector(pose?.aim?.direction)||pose.status==='saturated coordinate')continue;
   const first=span.lifetime===firstPersonLifetime&&validVector(firstPersonMuzzle);
   rays.push({clock:pulse,order:-1,lifetime:span.lifetime,weaponTagIndex:span.weaponTagIndex,barrel:0,
    origin:first?firstPersonMuzzle:pose.position.map((v,i)=>v+(i===2?.55:0)),direction:pose.aim.direction,
    approximate:true,inputDerived:true,provenance:'recorded-primary-trigger/authored-spew-rate'});
  }
 }
 return rays;
}

// Recorded firing rays drive the extracted beam routes on every map. This is
// explicitly reconstructed state: films do not contain the engine's beam pool,
// randomized producer values, or both accepted native location transforms.
export function recordedBeamStates({shots,clock,order,camera,descriptors,firstPersonLifetime,firstPersonMuzzle,laserTimeline,sentinelTimeline},data,weaponTags,clipRay){
 const result=[],previous=new Map();
 const basis=(window.HaloHost||window.parent).HaloRenderer.basis(camera),eye=new T.Vector3(...(camera.center||[0,0,0])).addScaledVector(new T.Vector3(basis[2],basis[5],basis[8]),camera.safeDistance??camera.distance??0).toArray();
 const recovered=successfulChargeRays(shots,clock,data,weaponTags,firstPersonLifetime,firstPersonMuzzle);
 const index=window.HaloPrototype?.beamWindowIndex===false?null:beamIndex(shots,data,weaponTags);
 const synthetic=[...recovered,...inputChargeRays(laserTimeline,clock,recovered,firstPersonLifetime,firstPersonMuzzle),
  ...remoteChargeRoundRays(clock,data,weaponTags,descriptors,firstPersonLifetime,firstPersonMuzzle),
  ...inputSpewRays(sentinelTimeline,clock,order,descriptors,data,weaponTags,shots,firstPersonLifetime,firstPersonMuzzle,index)];
 // Include the earliest synthetic pulse even if its visible beam has expired:
 // it may change the burst counter of a later recorded ray in this window.
 let startClock=clock-beamWindowTicks(descriptors);
 for(const shot of synthetic)startClock=Math.min(startClock,shot.clock);
 const sourceShots=[...(index?beamWindow(index,startClock,clock):shots||[]),...synthetic].sort((a,b)=>a.clock-b.clock||a.order-b.order);
 for(const shot of sourceShots){
  if(shot.clock>clock||shot.clock===clock&&shot.order>order)break;
  const weapon=data?.weapons?.[weaponTags?.[shot.weaponTagIndex]],barrel=weapon?.barrels[shot.barrel||0];if(!barrel)continue;
  const key=shot.lifetime+':'+shot.weaponTagIndex+':'+(shot.barrel||0);
  if(index&&!previous.has(key)){const prior=beamPrior(index,key,startClock);if(prior)previous.set(key,prior);}
  const prior=previous.get(key);
  const burstSize=barrel.firing?.ShotsPerFire?.Upper||1,interval=60/(barrel.firing?.RoundsPerSecond?.Lower||60);
  const oneEffectPerBurst=barrel.flags?.Halo3?.includes('Use1FiringEffectPerBurst');
  const chargedDischarge=oneEffectPerBurst&&weapon.triggers?.some(t=>t.Behavior==='SpewCharge'&&t.SecondaryBarrel===shot.barrel);
  const inBurst=prior&&(chargedDischarge?shot.clock-prior.clock<=30:prior.count<burstSize&&shot.clock-prior.clock<=Math.ceil(interval)+1);
  previous.set(key,{clock:shot.clock,count:inBurst?prior.count+1:1});
  if(inBurst&&oneEffectPerBurst)continue;
  const first=firstPersonLifetime===shot.lifetime,beamOrigin=first&&firstPersonMuzzle||shot.origin;
  if(!beamOrigin||!shot.direction)continue;
  for(const route of barrel.firingRoutes||[])for(const id of route.primary?.beamIds||[]){
   const layer=descriptors[id];if(!layer)continue;
   const source=layer.route.at(-1),mode=source.part.CameraMode;
   if(mode==='FirstPersonOnly'&&!first||mode==='ThirdPersonOnly'&&first)continue;
   // Restrict the fallback to dependencies supported by recorded time/rays.
   if(layer.native.RuntimeMUsedStates&~15)continue;
   const delay=layer.route.reduce((n,r)=>n+mean(r.delay),0),duration=mean(source.duration),age=(clock-shot.clock)/60-delay;
   if(age<0||duration<=0||age>=duration)continue;
   const inputs=Array(12).fill(0);inputs[2]=clock/60%1;inputs[3]=age/duration;
   const value=p=>Native.evaluateTagProperty(p,inputs),length=value(layer.native.Length),offset=value(layer.native.Offset),density=value(layer.native.ProfileDensity);
   const direction=new T.Vector3(...shot.direction).normalize(),origin=new T.Vector3(...beamOrigin),cappedLength=Math.max(0,Math.min(length,clipRay?clipRay(origin,direction,length):length));
   const numProfiles=Math.max(2,Math.min(128,layer.native.RuntimeMMaxProfileCount||128,Math.ceil(cappedLength*density)+1));
   const visibleCharge=first&&shot.inferredCharge&&weapon.triggers?.some(t=>t.Behavior==='SpewCharge'&&t.PrimaryBarrel===shot.barrel);
   // Inferred charge rays share order -1 across actors. Include the firing
   // lifetime so simultaneous beams keep independent renderer instances.
   result.push({key:'recorded-beam:'+JSON.stringify([shot.lifetime,shot.weaponTagIndex,shot.barrel||0,shot.keyClock??shot.clock,shot.order,id]),layerId:id,provenance:shot.provenance||'recorded-ray-reconstruction',state:{origin:origin.toArray(),direction:direction.toArray(),eye,cappedLength,offset,numProfiles,percentileStep:1/(numProfiles-1),capPercentage:length?cappedLength/length:0,inputs,gameTime:clock/60,exposure:1,minViewWidthPerDistance:visibleCharge?0.006:0,firstPersonChargeAlpha:visibleCharge?2:1}});
  }
 }
 return result;
}
