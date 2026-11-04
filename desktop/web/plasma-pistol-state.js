// Film controls reveal a charge request, while barrel-1 shot records reveal
// accepted discharge. The weapon graph's charge/overcharge pose is not decoded.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HaloPlasmaPistolState=api;})(globalThis,function(){
 'use strict';
 const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];
 function latest(rows,key){let lo=0,hi=rows.length;while(lo<hi){const mid=(lo+hi)>>>1;if(compare(rows[mid].key,key)<=0)lo=mid+1;else hi=mid;}return rows[lo-1];}
 function create(replay,weaponTags,roster=globalThis.HaloRoster?.forReplay(replay),chargingTicks=48){
  if(!roster?.atSlot)throw Error('Ordered roster required for Plasma Pistol request timeline');
  const tags=new Set((weaponTags||[]).map(Number)),bySlot=new Map(),active=new Map(),spans=[];
  for(const track of replay.tracks||[]){const rows=bySlot.get(track.slot)||[];rows.push(track);bySlot.set(track.slot,rows);}
  for(const rows of bySlot.values())rows.sort((a,b)=>compare(a.start,b.start));
  const close=(slot,clock,reason)=>{const span=active.get(slot);if(!span)return;span.end=Math.min(clock,span.track.end?.[0]??clock);span.endReason=span.track.end&&span.track.end[0]<=clock?'track-ended':reason;delete span.lastUpdate;delete span.lastClock;active.delete(slot);if(span.end>span.start)spans.push(span);};
  for(const frame of replay.playerInputFrames||[])for(const input of frame.actions||[]){
   const slot=input.player,owner=roster.atSlot(slot,frame.key),rows=bySlot.get(slot)||[];
   let track=null;for(let i=rows.length-1;i>=0;i--){const candidate=rows[i];if(compare(candidate.start,frame.key)>0)continue;if(candidate.playerId===owner?.identifier&&(!candidate.end||compare(frame.key,candidate.end)<0))track=candidate;break;}
   const inventory=track&&latest(track.inventory||[],frame.key),tag=inventory?.weapons?.[inventory.primary]?.tagIndex;
   const analogHeld=Number(input.triggers?.[0])>0,digitalHeld=Number.isInteger(input.controls)&&(input.controls&0x200000)!==0;
   const held=!!track&&tags.has(tag)&&(analogHeld||digitalHeld),prior=active.get(slot);
   if(prior&&(!held||prior.track!==track||prior.weaponTagIndex!==tag||frame.update!==prior.lastUpdate+1||frame.key[0]!==prior.lastClock+1))
    close(slot,frame.key[0],!track||prior.track!==track?'membership-changed':prior.weaponTagIndex!==tag?'equipment-changed':!held?'request-released':'sample-gap');
   if(!held)continue;
   const span=active.get(slot)||{start:frame.key[0],startOrder:frame.key[1],end:Infinity,track,lifetime:track.lifetime,trackId:track.id,playerSlot:slot,weaponTagIndex:tag,sourceBit:input.sourceBit,requestProvenance:analogHeld?'recorded-analog-request':'decoded-control-request'};
   span.lastUpdate=frame.update;span.lastClock=frame.key[0];active.set(slot,span);
  }
  for(const [slot,span]of active)close(slot,span.lastClock+1,span.track.end&&span.track.end[0]<=span.lastClock+1?'track-ended':'input-ended');
  const shots=(replay.shots||[]).filter(shot=>shot.barrel===1&&tags.has(shot.weaponTagIndex));
  for(const span of spans){
   const shot=shots.find(shot=>shot.lifetime===span.lifetime&&shot.weaponTagIndex===span.weaponTagIndex&&shot.clock>=span.start&&shot.clock>=span.end-2&&shot.clock<=span.end+2);
   span.recordedDischarge=shot?{clock:shot.clock,order:shot.order??0,sourceBit:shot.sourceBit??null,provenance:'recorded-barrel-1-shot'}:null;
   span.outcome=shot?'recorded-discharge':span.endReason==='track-ended'?'track-ended-unobserved':'unconfirmed-no-recorded-discharge';
   span.fullChargeEstimate=span.start+chargingTicks;
  }
  spans.sort((a,b)=>a.start-b.start||a.startOrder-b.startOrder);
  function sample(lifetime,weaponTagIndex,clock,order=Infinity){
   const span=spans.find(row=>row.lifetime===lifetime&&row.weaponTagIndex===weaponTagIndex&&clock>=row.start&&clock<=Math.max(row.end,row.recordedDischarge?.clock??-Infinity));
   if(!span)return null;
   const fire=span.recordedDischarge;
   if(fire&&(clock>fire.clock||clock===fire.clock&&order>=fire.order))return {phase:'recorded-discharge',start:span.start,discharge:fire.clock,sourceBit:fire.sourceBit,provenance:fire.provenance,acceptedFireKnown:true};
   if(clock>=span.end)return null;
   return {phase:'request-held',start:span.start,estimatedFraction:Math.max(0,Math.min(1,(clock-span.start)/chargingTicks)),fullChargeEstimate:span.fullChargeEstimate,sourceBit:span.sourceBit,provenance:span.requestProvenance,acceptedFireKnown:false,graphStateKnown:false};
  }
  return {spans,sample,source:'recorded-input-and-barrel-1-shot',graphStateKnown:false};
 }
 return {create};
});
