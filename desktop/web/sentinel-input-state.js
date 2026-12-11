// Ordered Sentinel Beam trigger intervals from film input. A trigger request
// does not establish accepted fire or weapon heat; consumers retain that
// provenance when reconstructing effects.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HaloSentinelInputState=api;})(globalThis,function(){
 'use strict';
 const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];
 function latest(rows,key){let lo=0,hi=rows.length;while(lo<hi){const mid=(lo+hi)>>>1;if(compare(rows[mid].key,key)<=0)lo=mid+1;else hi=mid;}return rows[lo-1];}
 function create(replay,weaponTags,roster=globalThis.HaloRoster?.forReplay(replay),authoredSpew={}){
  if(!roster?.atSlot)throw Error('Ordered roster required for Sentinel trigger timeline');
  const tags=new Set((weaponTags||[]).map(Number)),bySlot=new Map(),active=new Map(),spans=[];
  for(const track of replay.tracks||[]){if(!bySlot.has(track.slot))bySlot.set(track.slot,[]);bySlot.get(track.slot).push(track);}
  for(const rows of bySlot.values())rows.sort((a,b)=>compare(a.start,b.start));
  const close=(slot,end)=>{const span=active.get(slot);if(!span)return;span.end=Math.min(end,span.lastPositiveTick+1);delete span.lastPositiveTick;delete span.lastUpdate;active.delete(slot);if(span.end>span.start)spans.push(span);};
  for(const frame of replay.playerInputFrames||[]){
   for(const input of frame.actions||[]){
    const slot=input.player,owner=roster.atSlot(slot,frame.key),rows=bySlot.get(slot)||[];
    let track=null;for(let i=rows.length-1;i>=0;i--){const candidate=rows[i];if(compare(candidate.start,frame.key)>0)continue;if(candidate.playerId===owner?.identifier&&(!candidate.end||compare(frame.key,candidate.end)<0))track=candidate;break;}
    const inventory=track&&latest(track.inventory||[],frame.key),weapon=inventory?.weapons?.[inventory.primary],tag=weapon?.tagIndex;
    const pressed=track&&tags.has(tag)&&Number(input.triggers?.[0])>0;
    const prior=active.get(slot);
    if(prior&&(!pressed||prior.lifetime!==track.lifetime||prior.weaponTagIndex!==tag||frame.key[0]!==prior.lastPositiveTick+1||frame.update!==prior.lastUpdate+1))close(slot,frame.key[0]);
    if(!pressed)continue;
    const span=active.get(slot);
    if(span){span.lastPositiveTick=frame.key[0];span.lastUpdate=frame.update;span.end=frame.key[0]+1;}
    else active.set(slot,{start:frame.key[0],end:frame.key[0]+1,startOrder:frame.key[1],sourceBit:input.sourceBit,source:'recorded-primary-trigger',playerSlot:slot,playerId:track.playerId,trackId:track.id,lifetime:track.lifetime,weaponTagIndex:tag,track,lastPositiveTick:frame.key[0],lastUpdate:frame.update});
   }
  }
  for(const slot of active.keys())close(slot,Infinity);
  spans.sort((a,b)=>a.start-b.start||a.startOrder-b.startOrder||a.trackId-b.trackId);
  const byLifetime=new Map();for(const span of spans){const rows=byLifetime.get(span.lifetime)||[];rows.push(span);byLifetime.set(span.lifetime,rows);}
  // Preserve the evidence boundary alongside the modeled state. An input span
  // proves a request; the film may omit accepted shots, heat and battery wire
  // updates entirely. This summary is inspectable from frame.weaponHeat.
  const nativeRecordKinds={};for(const record of replay.nativeFilmInputs?.records||[])nativeRecordKinds[record.kind]=(nativeRecordKinds[record.kind]||0)+1;
  // Records the 3D frame dropped to fit its heap (frame-services.js dropPhysicsRecords) still count as evidence.
  for(const [kind,count] of Object.entries(replay.nativeFilmInputs?.droppedRecordKinds||{}))nativeRecordKinds[kind]=(nativeRecordKinds[kind]||0)+count;
  const sourceEvidence=new Map();
  for(const [lifetime,rows]of byLifetime){
   const track=rows[0].track,tag=rows[0].weaponTagIndex;
   const weaponRows=(track.inventory||[]).map(row=>row.weapons?.[row.primary]).filter(w=>w?.tagIndex===tag);
   const wireAgeCodes=weaponRows.map(w=>w.channel2).filter(Number.isInteger);
   const recordedShots=(replay.shots||[]).filter(shot=>shot.lifetime===lifetime&&shot.weaponTagIndex===tag).length;
   const fireEvents=(replay.events||[]).filter(event=>event.name==='weapon_fire'&&event.participants?.[0]?.datum===track.datum&&
    event.clock>=track.start[0]&&(!track.end||event.clock<track.end[0])&&
    (event.payload?.weaponDefinition?.tagIndex==null||event.payload.weaponDefinition.tagIndex===tag)).length;
   sourceEvidence.set(lifetime,Object.freeze({weaponTagIndex:tag,triggerSpans:rows.length,recordedShots,weaponFireEvents:fireEvents,
    inventoryRows:weaponRows.length,batteryWireSamples:wireAgeCodes.length,
    batteryWireTransitions:wireAgeCodes.slice(1).filter((code,i)=>code!==wireAgeCodes[i]).length,
    acceptedFireSignal:recordedShots||fireEvents?'partial-recorded-fire':'trigger-only',
    heatSignal:'unavailable-in-decoded-replay',nativeRecordKinds:Object.freeze({...nativeRecordKinds})}));
  }
  function sample(lifetime,clock){const rows=byLifetime.get(lifetime)||[];let lo=0,hi=rows.length;while(lo<hi){const mid=(lo+hi)>>>1;if(rows[mid].start<=clock)lo=mid+1;else hi=mid;}const span=rows[lo-1];return span&&clock<span.end?span:null;}
  // The installed map's Spew barrel supplies the requested pulse cadence.
  // It does not prove that the engine accepted any of those requests.
  const mapRates=authoredSpew?.[replay.map?.sha256]||authoredSpew;
  const fireParameters=new Map();
  for(const tag of tags){
   const source=mapRates?.[tag],roundsPerSecond=source?.roundsPerSecond;
   if(Number.isFinite(roundsPerSecond)&&roundsPerSecond>0&&roundsPerSecond<=60)
    fireParameters.set(tag,Object.freeze({weaponTagIndex:tag,roundsPerSecond,rate:60,pulseStep:Math.max(1,Math.round(60/roundsPerSecond)),source:'installed-map-spew-barrel'}));
  }
  // Weapon heat moved to slice/native-weapon-heat-state.js: tag-driven for every map and
  // weapon, native update/fire rules, recorded weapon_fire events as the fire source. This
  // timeline keeps trigger spans and requested pulses only; heatAt keeps the evidence summary.
  const heatParameters=null,heatRows=new Map(),heatTransitions=[];
  function heatAt(lifetime,clock){const row=heatRows.get(lifetime);if(!row)return sourceEvidence.has(lifetime)?{heat:null,overheated:null,clock:Math.floor(clock),lifetime,source:'see native-weapon-heat-state',exactParity:false,evidence:sourceEvidence.get(lifetime)}:null;const tick=Math.floor(clock),index=tick-row.begin,heat=index<0?0:index>=row.values.length?row.values.at(-1):row.values[index],overheated=index>=0&&index<row.flags.length?!!row.flags[index]:false;
   return {heat,overheated,clock:tick,trackId:row.trackId,lifetime,source:'reconstructed-weapon-heat/installed-icebox-tag',exactParity:false,
    evidence:sourceEvidence.get(lifetime)??null};}
  function fireAt(lifetime,clock){const row=heatRows.get(lifetime);if(!row)return null;const index=Math.floor(clock)-row.begin;return index>=0&&index<row.shots.length?!!row.shots[index]:false;}
  // A positive trigger certifies a request, not an accepted shot. Keep the
  // 30-RPS requested pulse train separate from the unverified heat simulation.
  function requestedFireAt(lifetime,clock){const tick=Math.floor(clock),span=sample(lifetime,tick),profile=fireParameters.get(span?.weaponTagIndex);return profile?!!span&&(tick-span.start)%profile.pulseStep===0:null;}
  return {spans,sample,heatAt,fireAt,requestedFireAt:fireParameters.size?requestedFireAt:null,heatTransitions,heatParameters,fireParameters,sourceEvidence,
   source:'recorded-primary-trigger',acceptedFireVerified:false,weaponHeatKnown:false};
 }
 return {create};
});
