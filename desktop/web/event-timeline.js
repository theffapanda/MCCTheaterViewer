// Viewer navigation from recorded scoreboard deltas. K/D are UI labels, not game artwork.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HaloEventTimeline=api;})(globalThis,function(){
 'use strict';
 function compile(replay){
  const events=[];
  for(const player of replay.players){
   const previous={};
   for(const row of replay.combat?.players?.[player.identifier]||[]){
    for(const [kind,column]of [['kill',2],['death',3]]){
     const value=row[column];if(!Number.isFinite(value))continue;
     const delta=value-previous[kind];previous[kind]=value;
     // The first sample is a baseline; resets and absent counters are not events.
     if(!(delta>0)||row[0]<replay.firstClock||row[0]>replay.lastClock)continue;
     events.push({kind,count:delta,clock:row[0],order:row[1],playerId:player.identifier,name:player.gamertag});
    }
   }
  }
  return events.sort((a,b)=>a.clock-b.clock||a.order-b.order);
 }
 function attach(host,replay,onSeek){
  const events=compile(replay);let selected=null;
  function select(id){
   if(selected===id)return;selected=id;host.replaceChildren();
   if(id==null)return;
   const player=replay.players.find(p=>p.identifier===id);
   const label=document.createElement('div');label.className='event-timeline-label';label.textContent=(player?.gamertag||'Selected player')+' · Kills / Deaths';host.append(label);
   for(const kind of ['kill','death']){
    const lane=document.createElement('div');lane.className='event-lane';lane.setAttribute('aria-label',kind==='kill'?'Recorded kills':'Recorded deaths');host.append(lane);
    const ends=[];
    for(const event of events.filter(e=>e.playerId===id&&e.kind===kind)){
     const fraction=(event.clock-replay.firstClock)/Math.max(1,replay.lastClock-replay.firstClock);
     let level=ends.findIndex(end=>(fraction-end)*Math.max(1,host.clientWidth-24)>26);if(level<0)level=ends.length;ends[level]=fraction;
     const button=document.createElement('button');button.type='button';button.className='event-marker '+kind;
     button.style.left=`calc(${fraction*100}% + ${12-24*fraction}px)`;button.style.top=level*24+'px';
     const seconds=(event.clock-replay.firstClock)/60,time=Math.floor(seconds/60)+':'+(seconds%60).toFixed(2).padStart(5,'0');
     button.textContent=(kind==='kill'?'K':'D')+(event.count>1?'×'+event.count:'');
     button.title=button.ariaLabel=`${event.name}: ${event.count} ${kind}${event.count>1?'s':''} at ${time}`;
     button.dataset.clock=event.clock;button.dataset.playerId=id;button.onclick=()=>onSeek(event);lane.append(button);
    }
    lane.style.height=Math.max(1,ends.length)*24+'px';
   }
   if(!events.some(e=>e.playerId===id)){label.textContent+=' · No recorded events';}
  }
  return {select,events};
 }
 return {compile,attach};
});
