/* Viewer estimates from past/current film state only. No game attachment. */
(function(root){
 'use strict';
 const at=(k,c,o)=>k&& (k[0]<c||k[0]===c&&k[1]<=o),finite=p=>p?.length===3&&p.every(Number.isFinite);
 function evaluate(input){
  const {replay,profile,selected,clock,order=Infinity,rate=60}=input;
  const focus=root.HaloPlayback.animatedFocus(replay,selected,clock,{order,rate});
  if(focus?.mode!=='death')return {active:false,points:[],note:selected==null?'Select a player to see estimates while they await respawn.':'The selected player is not awaiting respawn. Estimates appear after a death.'};
  const base=root.HaloSpawnInfluence.evaluate(input),history=[],settings=root.HaloSpawnInfluence.deathSettings(profile);
  if(!base.focus||base.points.some(p=>p.delta===null)||!base.points.length)return {active:true,points:[],note:'Spawn estimate unavailable. '+base.note};
  // Do not inspect the next unit's starting position or require a future respawn.
  for(const t of replay.tracks){
   if(t.slot<0||!at(t.start,clock,order))continue;
   const key=(at(t.end,clock,order)&&['ownership-change','deletion'].includes(t.endReason)?t.end:null);
   if(!key||clock-key[0]>(profile?.deathDuration??0)*rate)continue;
   if(t.playerId!==selected&&(base.ffa||t.team!==base.focus.team))continue;
   const p=(t.positions||[]).filter(p=>!p[7]&&at(p,...key)).at(-1);
   if(p&&settings&&finite(p.slice(3,6)))history.push({position:p.slice(3,6),name:t.name,settings});
  }
  const points=base.points.map(p=>{
   let delta=p.delta;for(const d of history){const height=d.settings.upper+Math.abs(d.settings.lower);delta+=root.HaloSpawnInfluence.weight(p.position,d.position,{...d.settings,lower:-height/2,upper:height/2});}
   return {...p,score:delta};
  }).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
  const ties=points.filter(p=>Math.abs(p.score-points[0].score)<.0001).length;
  return {active:true,points:points.slice(0,3),rankedPoints:input.includeAll?points:undefined,candidateCount:points.length,ties,history:history.length,omitted:base.omitted,selected,name:base.focus.name,note:'Estimate — current player proximity and inferred recent deaths. Natural/random weights, selected-ally bias, zones, hazards and collision checks are missing. Positions may change before respawn.'};
 }
 // Death intervals provide roster timing only. Candidate scores never inspect
 // the next unit's position or any future spawn decision.
 function evaluateAll(input){
  const {replay,clock,order=Infinity,rate=60}=input,deaths=input.deaths||root.HaloPlayback.deaths(replay);
  const players=[],groups=new Map();
  for(const death of deaths){
   // A final death (respawn: null) has no pending spawn to estimate.
   if(!death.respawn||!at(death.start,clock,order)||at(death.respawn,clock,order))continue;
   const result=evaluate({...input,selected:death.playerId,includeAll:true});
   if(!result.active)continue;
   const ranked=result.rankedPoints||[],countdown=Math.max(0,(death.respawn[0]-clock)/rate),top=ranked[0]?.score;
   const likely=ranked.filter(p=>top!==undefined&&Math.abs(p.score-top)<.0001);
   players.push({playerId:death.playerId,name:death.name,countdown,likely:likely.map(p=>p.id),alternativesCount:ranked.length-likely.length,candidateCount:result.candidateCount||0,omitted:result.omitted||0,note:result.note});
   for(const [index,point] of ranked.entries()){
    if(!groups.has(point.id))groups.set(point.id,{id:point.id,position:point.position,sourceFileOffset:point.sourceFileOffset,players:[]});
    groups.get(point.id).players.push({playerId:death.playerId,name:death.name,countdown,tied:likely.length>1,leading:index<likely.length,rank:index+1,score:point.score});
   }
  }
  const points=[...groups.values()].sort((a,b)=>Number(b.players.some(p=>p.leading))-Number(a.players.some(p=>p.leading))||Math.min(...a.players.map(p=>p.countdown))-Math.min(...b.players.map(p=>p.countdown))||a.id.localeCompare(b.id));
  return {active:players.length>0,scope:'all',players,points,note:players.length?'Current-state estimates only. Map eligibility, natural/random weights, hazards, zones and collision checks are incomplete.':'No players are awaiting respawn. Estimates appear after a death.'};
 }
 function attach({replay,map,element,invalidate=()=>{}}){
  const profile=root.HaloSpawnInfluenceData?.maps?.[map.sourceMapHash];let chosen=null,hitPoints=[],lastPanel='';
  function clear(){element.hidden=true;hitPoints=[];lastPanel='';root.HaloSpawnPredictionDebug={active:false,points:[]};}
  function panel(result,input,scope){
   if(scope==='selected'){
    const message=result.points.length?`${result.name}: next spawn estimate. ${result.ties>1?result.ties+' candidates share the highest score.':'Likely spawn + alternatives.'} ${result.note}${result.omitted?' Some player positions are unavailable.':''}`:result.note;
    if(element.textContent!==message)element.textContent=message;
    lastPanel='';return;
   }
   const signature=JSON.stringify([Math.floor(input.clock*10/input.rate),result.players.map(p=>[p.playerId,p.likely,p.alternativesCount,p.omitted]),chosen,result.points.find(p=>p.id===chosen)?.players.map(p=>[p.playerId,p.rank,p.score.toFixed(1)])]);
   if(signature===lastPanel)return;lastPanel=signature;
   const title=document.createElement('strong');title.textContent=`${result.players.length} awaiting respawn · select a point on the map`;
   const note=document.createElement('p');note.textContent=result.note;
   const rows=result.players.map(p=>{const row=document.createElement('div');row.className='spawn-estimate-row';row.textContent=`${p.name} · ${p.countdown.toFixed(1)}s · ${p.likely.length?p.likely.length===1?'1 leading point':`${p.likely.length} tied leading points`:'estimate unavailable'}`;return row;});
   const point=result.points.find(p=>p.id===chosen);
   const detail=document.createElement('p');detail.textContent=point?`Selected point · source offset ${point.sourceFileOffset??'unavailable'} · ${point.players.map(p=>`${p.name}: rank ${p.rank}/${result.players.find(a=>a.playerId===p.playerId)?.candidateCount||'?'}, ${p.score.toFixed(1)} score${p.leading?' (leading)':''}`).join('; ')}`:'Click any candidate point to inspect each pending player’s rank.';
   element.replaceChildren(title,...rows,detail,note);
  }
  function draw(ctx,camera,bounds,w,h,input,scope){
   if(!scope||scope==='off'){clear();return;}
   scope=scope===true?'selected':scope;
   const result=scope==='all'?evaluateAll({replay,profile,...input}):evaluate({replay,profile,...input});
   root.HaloSpawnPredictionDebug={...result,scope,clock:input.clock,mode:camera.mode,drawn:0,labelsDrawn:0};
   element.hidden=false;hitPoints=[];if(!result.active){element.textContent=result.note;lastPanel='';return;}
   if(scope==='all'&&!result.points.some(p=>p.id===chosen))chosen=null;
   panel(result,input,scope);
   ctx.save();ctx.font='600 11px Segoe UI, sans-serif';ctx.textAlign='center';
   const labeledPlayers=new Set();
   // input.marker(id,q,extent,paint,position,sig): the host's Direct3D view takes each ring and label as its own sprite, sharp and kept on
   // its point while the camera turns. Without it they are painted on ctx. paint(c,x,y) draws with the point at (x,y).
   const put=(id,q,extent,paint,position,sig)=>{if(input.marker)input.marker('estimate:'+id,q,extent.map(v=>Math.max(0,Math.ceil(v))),paint,position,sig);else paint(ctx,q.x,q.y);};
   const plate=(c,text,x,y,width,color)=>{c.font='600 11px Segoe UI, sans-serif';c.textAlign='center';c.fillStyle='#111923ed';c.fillRect(x-width/2,y-14,width,19);c.save();c.beginPath();c.rect(x-width/2+4,y-13,width-8,17);c.clip();c.fillStyle=color;c.fillText(text,x,y);c.restore();};
   result.points.forEach((p,i)=>{
    if(p.position.some((v,j)=>v<bounds[j][0]||v>bounds[j][1]))return;
    const projected=root.HaloRenderer.project(p.position,camera,w,h);if(projected.visible===false||!Number.isFinite(projected.x)||!Number.isFinite(projected.y))return;
    const leading=scope==='all'&&p.players.some(a=>a.leading);
    const offscreen=projected.x<30||projected.x>w-30||projected.y<40||projected.y>h-30;
    if(scope==='all'&&offscreen)return;
    const q=offscreen?{x:Math.max(90,Math.min(w-90,projected.x)),y:Math.max(55+i*22,Math.min(h-30-i*22,projected.y))}:projected;
    if(scope==='all'){
     // Keep every candidate selectable, but label each pending player only
     // once, at their first visible leading point, even when many points tie.
     if(leading||p.id===chosen||!input.showSpawnPoints){
      const color=p.id===chosen?'#ffffff':leading?'#ffe58b':'#d8d8ed',line=p.id===chosen?3:leading?2:1,r=p.id===chosen?11:leading?8:3,e=r+line+1;
      put('ring:'+p.id,q,[e,e,e,e],(c,x,y)=>{c.strokeStyle=color;c.lineWidth=line;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.stroke();},p.position,color+line);
     }
     hitPoints.push({x:q.x,y:q.y,spawnId:p.id,prediction:true});
     const players=p.players.filter(a=>a.leading&&!labeledPlayers.has(a.playerId));
     players.forEach((a,row)=>{
      labeledPlayers.add(a.playerId);
      const label=`${a.name} · ${a.countdown.toFixed(1)}s · ${a.tied?'Possible spawn':'Next spawn'} · estimate`;
      const width=Math.min(w-12,ctx.measureText(label).width+12),dx=Math.round(Math.max(width/2+6,Math.min(w-width/2-6,q.x))-q.x),dy=Math.round(Math.max(20,q.y-22-row*20)-q.y);
      put('label:'+a.playerId,q,[width/2-dx+1,15-dy,width/2+dx+1,dy+6],(c,x,y)=>plate(c,label,x+dx,y+dy,width,'#ffe58b'),p.position,label+'|'+dx+','+dy);
      root.HaloSpawnPredictionDebug.labelsDrawn++;
     });
     root.HaloSpawnPredictionDebug.drawn++;
     return;
    }
    const color=i===0?'#ffe58b':'#d8d8ed';
    const label=i===0?(result.ties>1?'Possible next spawn · estimate':'Next spawn · estimate'):'Alternative · estimate';
    {
     // An off-screen point is marked at the edge with a pointer to it, so that marker is not tied to the world point.
     const pointer=offscreen?Math.round(Math.atan2(projected.y-q.y,projected.x-q.x)*50)/50:null,width=Math.min(w-12,ctx.measureText(label).width+12),side=Math.max(width/2+1,30);
     put('point:'+p.id,q,[side,38,side,30],(c,x,y)=>{
      c.strokeStyle=color;c.lineWidth=i===0?3:2;c.setLineDash([5,3]);c.beginPath();c.arc(x,y,i===0?15:11,0,Math.PI*2);c.stroke();c.setLineDash([]);
      if(pointer!==null){c.beginPath();c.moveTo(x,y);c.lineTo(x+26*Math.cos(pointer),y+26*Math.sin(pointer));c.stroke();}
      plate(c,label,x,y-22,width,color);
     },offscreen?null:p.position,label+'|'+color+'|'+pointer);
     root.HaloSpawnPredictionDebug.labelsDrawn++;
    }
    root.HaloSpawnPredictionDebug.drawn++;
   });ctx.restore();root.HaloSpawnPredictionDebug.hits=hitPoints;
  }
  return {draw,clear,hits:()=>hitPoints,select(id){chosen=id;lastPanel='';invalidate();}};
 }
 root.HaloSpawnPrediction={evaluate,evaluateAll,attach};if(typeof module!=='undefined')module.exports=root.HaloSpawnPrediction;
})(globalThis);
