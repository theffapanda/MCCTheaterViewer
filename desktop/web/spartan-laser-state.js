// The film omits the charge tracer and HUD fraction. Local analog trigger or
// decoded digital control requests supply partial charges; recorded discharge
// rays supply other players' full charges. Both retain reconstruction provenance.
window.HaloSpartanLaserState={
 inputCharges(frames,tracks,weaponTags,shots,chargingTicks=150){
  if(!frames?.length||!tracks?.length||!weaponTags?.size)return {spans:[],discharges:[]};
  const bySlot=new Map();for(const track of tracks){let rows=bySlot.get(track.slot);if(!rows){rows=[];bySlot.set(track.slot,rows);}rows.push(track);}
  const active=new Map(),spans=[];
  const before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<b[1];
  const close=(slot,clock)=>{const span=active.get(slot);if(!span)return;span.end=Math.min(clock,span.track.end?.[0]??clock);spans.push(span);active.delete(slot);};
  for(const frame of frames){
   for(const input of frame.actions||[]){
    const slot=input.player,track=(bySlot.get(slot)||[]).find(t=>!before(frame.key,t.start)&&(!t.end||before(frame.key,t.end)));
    const inventory=track?.inventory||[];let lo=0,hi=inventory.length;while(lo<hi){const mid=(lo+hi)>>1;if(before(frame.key,inventory[mid].key))hi=mid;else lo=mid+1;}
    const tag=inventory[lo-1]?.weapons?.[inventory[lo-1]?.primary]?.tagIndex;
    // Keyboard/mouse film input can carry the primary-fire request in control
    // bit 21 while all four analog trigger fields remain zero. The control
    // establishes a request only; accepted discharge still needs a ray or
    // the separately labelled authored-time reconstruction below.
    const analogHeld=Number(input.triggers?.[0])>0;
    const digitalHeld=Number.isInteger(input.controls)&&(input.controls&0x200000)!==0;
    const held=(analogHeld||digitalHeld)&&weaponTags.has(tag);
    const prior=active.get(slot);
    if(prior&&(!held||prior.track!==track||prior.weaponTagIndex!==tag||frame.update!==prior.lastUpdate+1||frame.key[0]>prior.lastClock+2))close(slot,frame.key[0]);
    if(!held)continue;
    const span=active.get(slot)||{track,lifetime:track.lifetime,weaponTagIndex:tag,onset:frame.key[0],end:Infinity,sourceBit:input.sourceBit,requestProvenance:analogHeld?'recorded-trigger':'decoded-control-request'};
    span.lastUpdate=frame.update;span.lastClock=frame.key[0];active.set(slot,span);
   }
  }
  for(const [slot,span]of active)close(slot,span.lastClock+1);
  const discharges=[];
  for(const span of spans){
   const discharge=span.onset+chargingTicks;
   if(span.end<discharge)continue;
   const recorded=(shots||[]).some(s=>s.lifetime===span.lifetime&&s.weaponTagIndex===span.weaponTagIndex&&s.barrel===1&&Math.abs(s.clock-discharge)<=20);
   if(!recorded)discharges.push({clock:discharge,order:Infinity,lifetime:span.lifetime,weaponTagIndex:span.weaponTagIndex,barrel:1,approximate:true,inputDerived:true,provenance:span.requestProvenance+'/charged-discharge',sourceBit:span.sourceBit});
   span.discharge=discharge;
  }
  return {spans,discharges};
 },
 inferBatteryDischarges(shots,tracks,weaponTags=null){
  const inferred=[],recordedByWeapon=new Map();
  for(const shot of shots||[]){if(shot.barrel!==1)continue;const key=shot.lifetime+':'+shot.weaponTagIndex;let rows=recordedByWeapon.get(key);if(!rows){rows=[];recordedByWeapon.set(key,rows);}rows.push(shot);}
  for(const track of tracks||[]){let previous=null;
   for(const row of track.inventory||[]){
    const weapon=row.weapons?.[row.primary],before=previous?.weapons?.[previous.primary],prior=previous;previous=row;
    if(!prior||row.primary!==prior.primary||weapon?.tagIndex==null||weapon.tagIndex!==before?.tagIndex||weaponTags&&!weaponTags.has(weapon.tagIndex)||!Number.isFinite(weapon.batteryPercent)||!Number.isFinite(before.batteryPercent)||weapon.batteryPercent>=before.batteryPercent)continue;
    // Callers accept these rows only for Spartan Laser. Its authored charged
    // drain rate is zero, so a battery decrease marks a completed discharge.
    const recorded=(recordedByWeapon.get(track.lifetime+':'+weapon.tagIndex)||[]).some(shot=>shot.clock>=prior.key[0]-1&&shot.clock<=row.key[0]+3);
    if(!recorded)inferred.push({clock:row.key[0],order:row.key[1],lifetime:track.lifetime,weaponTagIndex:weapon.tagIndex,barrel:1,inventoryDerived:true,approximate:true,provenance:'battery-decrement/recorded-aim'});
   }
  }
  return inferred;
 },
 create(shots,tracks,weaponTags=null,playerInputFrames=null){
  const input=this.inputCharges(playerInputFrames,tracks,weaponTags,shots);
  const byWeapon=new Map(),last=new Map();
  for(const shot of [...(shots||[]),...this.inferBatteryDischarges(shots,tracks,weaponTags),...input.discharges].sort((a,b)=>a.clock-b.clock||(a.order??Infinity)-(b.order??Infinity))){
   if(shot.barrel!==1||!Number.isInteger(shot.weaponTagIndex)||!shot.lifetime)continue;
   const key=shot.lifetime+':'+shot.weaponTagIndex,prior=last.get(key);
   // A native five-ray discharge lasts only a few ticks. A second full
   // charge cannot begin within this interval, even across a sparse packet.
   if(prior!==undefined&&shot.clock-prior<=30){last.set(key,shot.clock);continue;}
   last.set(key,shot.clock);
   let rows=byWeapon.get(key);if(!rows){rows=[];byWeapon.set(key,rows);}rows.push({clock:shot.clock,order:shot.order??Infinity});
  }
  return {inputCharges:input.spans,inputDischarges:input.discharges,activeCharges(clock){return input.spans.filter(s=>clock>=s.onset&&clock<Math.min(s.end,s.discharge??Infinity));},sample(lifetime,weaponTagIndex,clock,chargingSeconds=2.5,order=Infinity){
   const inputSpan=input.spans.find(s=>s.lifetime===lifetime&&s.weaponTagIndex===weaponTagIndex&&clock>=s.onset&&clock<(s.discharge==null?s.end:s.discharge+.45*60));
   if(inputSpan){const discharge=inputSpan.discharge;
    if(discharge!=null&&clock>=discharge)return {phase:'discharging',fraction:1,onset:inputSpan.onset,discharge,provenance:inputSpan.requestProvenance+'/charged-discharge'};
    if(clock<inputSpan.end)return {phase:'charging',fraction:Math.max(0,Math.min(1,(clock-inputSpan.onset)/(chargingSeconds*60))),onset:inputSpan.onset,discharge:discharge??null,provenance:inputSpan.requestProvenance};
   }
   const rows=byWeapon.get(lifetime+':'+weaponTagIndex);if(!rows?.length)return null;
   const chargingTicks=chargingSeconds*60,dischargeTicks=.45*60;
   let lo=0,hi=rows.length;while(lo<hi){const mid=(lo+hi)>>1;if(rows[mid].clock<clock-dischargeTicks)lo=mid+1;else hi=mid;}
   const event=rows[lo];if(!event)return null;
   const discharge=event.clock;
   const onset=discharge-chargingTicks;
   if(clock<onset)return null;
   const phase=clock<discharge||clock===discharge&&order<event.order?'charging':'discharging';
   const fraction=phase==='charging'?Math.max(0,Math.min(1,(clock-onset)/chargingTicks)):1;
   return {phase,fraction,onset,discharge,provenance:'recorded-discharge-reconstruction'};
  }};
 }
};
