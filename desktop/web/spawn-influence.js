/* Analytical annotations over authored placements; not a native spawn evaluator. */
(function(root){
 'use strict';
 const at=(a,c,o)=>a[0]<c||a[0]===c&&a[1]<=o;
 const team=t=>Number.isInteger(t)&&t>=0&&t<8;
 const finite=p=>p?.length===3&&p.every(Number.isFinite);
 const valid=s=>s&&['fullRadius','falloffRadius','lower','upper','weight'].every(k=>Number.isFinite(s[k]))&&s.fullRadius>=0&&s.falloffRadius>=s.fullRadius&&s.lower<=s.upper;
 function weight(point,origin,s){
  if(!finite(point)||!finite(origin)||!valid(s))return 0;
  const z=point[2]-origin[2],d=Math.hypot(point[0]-origin[0],point[1]-origin[1]);
  if(z<s.lower||z>s.upper||d>s.falloffRadius)return 0;
  if(d<=s.fullRadius)return s.weight;
  return s.weight*(s.falloffRadius-d)/(s.falloffRadius-s.fullRadius);
 }
 // Wireframe annotation from extracted cylindrical bounds, not a game effect.
 function cylinderSegments(origin,s,zBounds=[-Infinity,Infinity]){
  if(!finite(origin)||!valid(s))return [];
  const lo=Math.max(origin[2]+s.lower,zBounds[0]),hi=Math.min(origin[2]+s.upper,zBounds[1]);
  if(lo>hi||s.falloffRadius<=0)return [];
  const segments=[],r=s.falloffRadius,n=48;
  const point=(j,z)=>[origin[0]+r*Math.cos(j*2*Math.PI/n),origin[1]+r*Math.sin(j*2*Math.PI/n),z];
  for(let j=0;j<n;j++)for(const z of [lo,hi])segments.push([point(j,z),point(j+1,z)]);
  for(let j=0;j<n;j+=12)segments.push([point(j,lo),point(j,hi)]);
  return segments;
 }
 function projectSegment(a,b,project,perspective){
  if(perspective){
   const da=project(a).depth,db=project(b).depth;let lo=0,hi=1;
   if(!Number.isFinite(da)||!Number.isFinite(db))return null;
   if(da===db){if(da<.1||da>250)return null;}
   else {const x=(.1-da)/(db-da),y=(250-da)/(db-da);lo=Math.max(0,Math.min(x,y));hi=Math.min(1,Math.max(x,y));if(lo>hi)return null;}
   const lerp=t=>a.map((v,i)=>v+(b[i]-v)*t);[a,b]=[lerp(lo),lerp(hi)];
  }
  const pair=[project(a),project(b)];return pair.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y))?pair:null;
 }
 const KINDS=['allyBias','enemyBias','enemyForbid','death'],COLORS={allyBias:'#91dba0',enemyBias:'#e2b477',enemyForbid:'#ff7886',death:'#c3a2e3'};
 // The host's zone rows (NativeRenderer.cs SetInfluence): x, y, bottom, top, full radius, falloff radius, kind, 0; heights clipped to the floor slice.
 const ZONE_LIMIT=96;
 function zoneRows(zones,zBounds=[-Infinity,Infinity]){
  const rows=[];
  for(const z of zones){
   if(!finite(z.position)||!valid(z.settings)||z.settings.falloffRadius<=0||rows.length>=ZONE_LIMIT*8)continue;
   const lo=Math.max(z.position[2]+z.settings.lower,zBounds[0]),hi=Math.min(z.position[2]+z.settings.upper,zBounds[1]);if(lo>hi)continue;
   rows.push(z.position[0],z.position[1],lo,hi,z.settings.fullRadius,z.settings.falloffRadius,KINDS.indexOf(z.kind),0);
  }
  return rows;
 }
 function placements(replay,profile,focus){
  const v=replay.mapVariant,scene=v?.scene,hash=replay.map?.sha256;
  if(v&&(v.status!=='decoded'||!scene||scene.mapHash!==hash))return {points:[],note:'Spawn variant unresolved; no default placements substituted.'};
  const fallback=!v||scene.status==='no-overrides';
  if(!fallback&&!['resolved-descriptor','resolved'].includes(scene.status))return {points:[],note:'Spawn variant scene is unsupported.'};
  const rows=fallback?profile.defaults:[...(scene.objects||[]),...(scene.retainedDefaults||[])].filter(p=>p.editorOnly&&/\\respawn_point$/.test(p.tagPath||''));
  const engineBit={1:1,2:2,3:4,4:8,6:128,7:16,8:32,9:64,10:256}[replay.gameVariant?.engineType];
  const points=[];
  for(const p of rows){
   const position=p.position||p.authoredPlacement?.position,prop=p.properties;
   if(!finite(position))continue;
   if(replay.gameVariant?.teamsEnabled===true&&team(focus?.team)&&team(prop?.team)&&prop.team!==focus.team)continue;
   if(engineBit&&Number.isInteger(prop?.engineFlags)&&prop.engineFlags>0&&!(prop.engineFlags&engineBit))continue;
   points.push({id:p.id||'variant:'+p.variantIndex,position,properties:prop||null,tagPath:p.tagPath,sourceFileOffset:p.sourceFileOffset});
  }
  return {points,note:fallback?(v?'Hash-matched scenario defaults (empty variant).':'Scenario defaults: film variant unavailable.'):'Film variant placements; explicit team/mode filters applied.'};
 }
 // One dead-teammate setting for overlay and prediction. recentDeath carries only
 // the scenario override and is null without one; predictionDeath carries that
 // override, else the multiplayer_globals default.
 const deathSettings=profile=>profile?.predictionDeath??null;
 function evaluate({replay,profile,selected,clock,order=Infinity,snapshot,deaths=[],maxGap=.25,rate=60}){
  const empty={clock,order,points:[],influencers:[],deaths:[],omitted:0,selected};
  if(!profile||profile.source?.sha256!==replay.map?.sha256||profile.issues?.length||!['enemyForbid','enemyBias','allyBias'].every(k=>valid(profile.players?.[k])))return {...empty,note:'Influence settings unavailable for this map hash.'};
  const own=replay.tracks.filter(t=>t.playerId===selected&&t.slot>=0&&at(t.start,clock,order)).sort((a,b)=>a.start[0]-b.start[0]||a.start[1]-b.start[1]).at(-1);
  const ffa=replay.gameVariant?.teamsEnabled===false,focus=own&&{id:selected,name:own.name,team:own.team};
  const candidates=placements(replay,profile,focus),result={...empty,...candidates,focus,ffa};
  if(!focus||!ffa&&!team(focus.team))return {...result,points:result.points.map(p=>({...p,delta:null,terms:[]})),note:'Selected player relationship unknown. '+result.note};
  const groups=new Map();
  for(const s of snapshot?.controlled||[]){const id=s.track.playerId;if(!groups.has(id))groups.set(id,[]);groups.get(id).push(s);}
  for(const [id,states]of groups){
   if(id===selected)continue;
   const s=states[0],t=s.track;
   if(states.length!==1||!finite(s.position)||s.status==='stale'||s.status==='discontinuity'||s.age>maxGap||!ffa&&!team(t.team)){result.omitted++;continue;}
   const ally=!ffa&&t.team===focus.team;
   for(const kind of ally?['allyBias']:['enemyForbid','enemyBias'])result.influencers.push({id,name:t.name,position:s.position,kind,settings:profile.players[kind]});
  }
  result.points=result.points.map(p=>{const terms=result.influencers.map(i=>({name:i.name,kind:i.kind,delta:weight(p.position,i.position,i.settings)})).filter(t=>t.delta!==0);return {...p,terms,delta:terms.reduce((n,t)=>n+t.delta,0)};});
  const death=deathSettings(profile);
  if(!ffa&&valid(death)&&Number.isFinite(profile.deathDuration)&&profile.deathDuration>0)result.deaths=deaths.filter(d=>d.track?.team===focus.team&&finite(d.position)&&at(d.start,clock,order)&&clock-d.start[0]<profile.deathDuration*rate).map(d=>({position:d.position,name:d.name,settings:death}));
  return result;
 }
 function attach({replay,map,element,invalidate}){
  const profile=root.HaloSpawnInfluenceData?.maps?.[map.sourceMapHash];let visible=false,chosen=null,lastPanel='',hitPoints=[],hostZones=[];
  const status=document.createElement('p'),legend=document.createElement('p'),select=document.createElement('select'),score=document.createElement('strong'),terms=document.createElement('div'),note=document.createElement('p');
  status.className=note.className='hint';legend.className='spawn-influence-legend';legend.textContent='Green: ally · Amber: enemy · Red: exclusion · Dashed purple: recent death extent';
  select.id='spawnInfluencePoint';select.setAttribute('aria-label','Inspect spawn influence');score.id='spawnInfluenceScore';terms.id='spawnInfluenceTerms';note.textContent='Partial proximity estimate, not a spawn prediction. Linear radial falloff is assumed. Zones, natural weight, hazards, objectives, random bias and obstruction tests are not included. Zones ignore walls; a stronger tint means stronger influence, the outline is the outer limit, and floor slices clip their height. Death outlines add no score; decay and queue behavior are unverified.';
  const title=document.createElement('h2');title.textContent='Spawn influence';element.append(title,status,legend,select,score,terms,note);
  select.onchange=()=>{chosen=select.value;lastPanel='';invalidate();};
  function setVisible(on){visible=on;element.hidden=!on;if(!on){hitPoints=[];hostZones=[];root.HaloSpawnInfluenceDebug={visible:false};}}
  // input.host: the host's Direct3D view draws the zones in the world (zones()); input.marker(id,q,radius,paint,position,sig): it takes the
  // points as its own sprites. Without them everything is drawn on ctx.
  function draw(ctx,camera,bounds,w,h,input){
   if(!visible)return;
   const result=evaluate({replay,profile,...input}),project=p=>root.HaloRenderer.project(p,camera,w,h),inBounds=p=>p.position.every((v,i)=>v>=bounds[i][0]&&v<=bounds[i][1]);
   const points=result.points.filter(inBounds);
   if(!points.some(p=>p.id===chosen))chosen=points[0]?.id||null;
   ctx.save();let segmentsDrawn=0;
   const zones=[...result.influencers,...result.deaths.map(d=>({...d,kind:'death'}))];hostZones=input.host?zoneRows(zones,bounds[2]):[];
   if(!input.host)for(const i of zones){
    if(i.position[2]+i.settings.upper<bounds[2][0]||i.position[2]+i.settings.lower>bounds[2][1])continue;
    const q=project(i.position),radius=i.settings.falloffRadius*camera.scale;if(radius<=0)continue;
    ctx.strokeStyle=COLORS[i.kind];ctx.lineWidth=1.2;ctx.setLineDash(i.kind==='death'?[5,5]:i.kind==='enemyBias'?[3,5]:[]);
    ctx.beginPath();
    if(camera.mode==='3d'){
     for(const [a,b] of cylinderSegments(i.position,i.settings,bounds[2])){const pair=projectSegment(a,b,project,camera.perspective);if(!pair)continue;ctx.moveTo(pair[0].x,pair[0].y);ctx.lineTo(pair[1].x,pair[1].y);segmentsDrawn++;}
    }else{
     // Strength across the zone: even inside the full radius, then falling to nothing at the outer one.
     const fill=ctx.createRadialGradient(q.x,q.y,0,q.x,q.y,radius);fill.addColorStop(0,COLORS[i.kind]+'38');fill.addColorStop(Math.min(1,i.settings.fullRadius/i.settings.falloffRadius),COLORS[i.kind]+'38');
     if(i.settings.fullRadius<i.settings.falloffRadius)fill.addColorStop(1,COLORS[i.kind]+'00');
     ctx.arc(q.x,q.y,radius,0,Math.PI*2);ctx.fillStyle=fill;ctx.fill();
    }
    ctx.stroke();
   }
   ctx.setLineDash([]);hitPoints=[];const labels=[];
   for(const p of points){const q=project(p.position);if(q.visible===false||q.x<0||q.y<0||q.x>w||q.y>h)continue;
    const active=p.id===chosen,tint=p.delta===null||Math.abs(p.delta)<.01?'#bdc6d0':p.delta<0?'#ff8491':'#a3e49a';
    const label=active||!labels.some(l=>Math.hypot(q.x-l.x,q.y-l.y)<30)?String(result.points.indexOf(p)+1):'';if(label)labels.push(q);
    const paint=(c,x,y)=>{
     c.beginPath();c.arc(x,y,active?7:4,0,Math.PI*2);c.lineWidth=active?4.5:3;c.strokeStyle='#0b151ecc';c.stroke();c.fillStyle=tint;c.fill();
     if(active){c.strokeStyle='#fff';c.lineWidth=1.5;c.stroke();}
     if(label){c.font='600 10px Segoe UI, sans-serif';c.lineJoin='round';c.lineWidth=3;c.strokeStyle='#0b151ecc';c.strokeText(label,x+10,y+4);c.fillStyle=tint;c.fillText(label,x+10,y+4);}
    };
    if(input.marker)input.marker('spawn:'+p.id,q,[12,12,label?34:12,12],paint,p.position,tint+'|'+active+'|'+label);else paint(ctx,q.x,q.y);
    hitPoints.push({x:q.x,y:q.y,spawnId:p.id});
   }
   ctx.restore();const point=points.find(p=>p.id===chosen),signature=JSON.stringify([points.map(p=>[p.id,p.delta]),chosen,result.note,result.focus?.name,result.omitted]);
   if(signature!==lastPanel){
    lastPanel=signature;status.textContent=`${result.focus?.name||'Select a player'} · ${points.length} visible respawns · ${result.omitted} uncertain players omitted. ${result.note}`;
    select.replaceChildren(...points.map(p=>{const o=document.createElement('option');o.value=p.id;o.textContent=`Point ${result.points.indexOf(p)+1} · ${p.delta===null?'unknown':(p.delta>0?'+':'')+p.delta.toFixed(1)} Δ`;return o;}));select.value=chosen||'';select.disabled=!points.length;
    score.textContent=point?.delta==null?'No score':`${point.delta>0?'+':''}${point.delta.toFixed(1)} proximity Δ`;
    terms.replaceChildren();for(const t of point?.terms||[]){const row=document.createElement('div');row.textContent=`${t.name} · ${{allyBias:'ally',enemyBias:'enemy',enemyForbid:'exclusion'}[t.kind]}: ${t.delta>0?'+':''}${t.delta.toFixed(1)}`;terms.append(row);}
    if(point&&!point.terms.length)terms.textContent=point.delta===null?'Player relationships unavailable.':'No included player influence reaches this point.';
    if(point){const source=document.createElement('p');source.className='hint';source.textContent=`XYZ ${point.position.map(v=>v.toFixed(2)).join(', ')} · source offset ${point.sourceFileOffset??'unavailable'}. Placement eligibility remains unverified.`;terms.append(source);}
   }
   root.HaloSpawnInfluenceDebug={visible:true,mode:camera.mode,segmentsDrawn,mapHash:map.sourceMapHash,clock:input.clock,order:Number.isFinite(input.order)?input.order:'end-of-clock',selected:input.selected,points:points.length,totalPoints:result.points.length,chosen,delta:point?.delta??null,terms:point?.terms||[],influencers:result.influencers.length,deathExtents:result.deaths.length,omitted:result.omitted,note:result.note,hits:hitPoints};
  }
  return {setVisible,draw,zones:()=>visible?hostZones:[],hits:()=>hitPoints,select(id){chosen=id;lastPanel='';invalidate();}};
 }
 root.HaloSpawnInfluence={weight,zoneRows,cylinderSegments,projectSegment,placements,deathSettings,evaluate,attach};if(typeof module!=='undefined'&&module.exports)module.exports=root.HaloSpawnInfluence;
})(globalThis);
