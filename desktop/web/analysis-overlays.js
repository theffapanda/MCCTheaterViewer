// Replay evidence for power-item navigation and film-bound screen annotations.
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.HaloAnalysisOverlays=api;
})(globalThis,function(){
  'use strict';
  const kinds={rockets:{label:'Rockets',short:'R',color:'#f8ad67'},sniper:{label:'Sniper',short:'S',color:'#86d8ff'},overshield:{label:'Overshield',short:'O',color:'#f68488'},camo:{label:'Active Camo',short:'C',color:'#a99aff'}};
  const category=path=>{
    const name=String(path||'').toLowerCase().split(/[\\/]/).at(-1);
    if(name==='rocket_launcher')return 'rockets';
    if(name==='sniper_rifle')return 'sniper';
    if(name==='powerup_red')return 'overshield';
    if(name==='powerup_blue')return 'camo';
    return null;
  };
  const validPosition=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
  const validKey=k=>Array.isArray(k)&&Number.isFinite(k[0])&&Number.isFinite(k[1]);
  const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];
  const positionKey=p=>p.map(v=>Math.round(v*20)/20).join(',');
  const distance=(a,b)=>Math.hypot(...a.map((value,index)=>value-b[index]));
  const spawnRadius=1;
  function compilePowerSites(replay,items=[]){
    const names=new Map(items.map(item=>[item.id,item.name||item.tagPath]));
    const acquisitions=compilePowerAcquisitions(replay,items);
    const authored=[...(replay.mapVariant?.scene?.objects||[]),...(replay.mapVariant?.scene?.retainedDefaults||[])];
    for(const object of authored)if(!names.has(object.tagIndex))names.set(object.tagIndex,object.tagPath);
    const groups=new Map();
    const keyFor=(kind,tagIndex,placement,position)=>kind+':'+tagIndex+':'+(placement===null?'at:'+positionKey(position):'slot:'+placement);
    function ensureSite(kind,tagIndex,placement,position){
      if(!kind||!validPosition(position))return null;
      const key=keyFor(kind,tagIndex,placement,position);
      if(!groups.has(key))groups.set(key,{key,kind,position:[...position],appearances:[],authored:true});
      return groups.get(key);
    }
    function siteFor(kind,tagIndex,placement,position){
      if(Number.isInteger(placement)){
        const site=groups.get(keyFor(kind,tagIndex,placement,position||[0,0,0]));
        if(site)return site;
        if(validPosition(position))return ensureSite(kind,tagIndex,placement,position);
      }
      if(validPosition(position))return [...groups.values()].find(site=>site.kind===kind&&site.key.startsWith(kind+':'+tagIndex+':')&&distance(site.position,position)<.05)||ensureSite(kind,tagIndex,null,position);
      return null;
    }
    function add(site,object,source,type){
      if(!site||!validKey(object.start))return;
      const clock=object.start[0];
      if(clock<replay.firstClock||clock>replay.lastClock)return;
      const departures=[object.end,...(object.attachments||[]).filter(a=>a.parent||a.present===true).map(a=>a.key)].filter(validKey).sort(compare);
      const departure=departures[0]||null;
      const pickup=!!departure&&(type==='weapon'
        ? acquisitions.some(row=>row.tagIndex===object.tagIndex&&Math.abs(row.start[0]-departure[0])<=2)
        : (replay.equipment?.events||[]).some(event=>event.kind==='pickup'&&event.tagIndex===object.tagIndex&&Math.abs(event.key?.[0]-departure[0])<=2));
      site.appearances.push({start:[...object.start],departure,source,pickup});
    }
    for(const placement of authored){
      const kind=category(placement.tagPath),position=placement.position||placement.authoredPlacement?.position;
      const slot=placement.scenarioPlacement?.index??placement.authoredPlacement?.index;
      ensureSite(kind,placement.tagIndex,Number.isInteger(slot)?slot:null,position);
    }
    for(const placement of replay.groundWeapons?.placements||[]){
      const kind=category(placement.tagPath);
      ensureSite(kind,placement.tagIndex,Number.isInteger(placement.scenarioPlacement)?placement.scenarioPlacement:null,placement.position);
    }
    for(const object of replay.groundWeapons?.objects||[]){
      const kind=category(object.tagPath),fallback=(object.poses||[]).find(p=>(p.source==='scenario-creation-fallback'||p.source==='film-map-variant')&&validPosition(p.position));
      const placement=Number.isInteger(object.scenarioPlacement)&&object.scenarioPlacement>=0?object.scenarioPlacement:null;
      const site=siteFor(kind,object.tagIndex,placement,fallback?.position);
      // The scenario slot may survive on a dropped weapon. Only its first
      // recorded world position can confirm an appearance at the spawn site.
      const pose=(object.poses||[]).find(p=>p.source==='recorded-object'&&Number.isFinite(p.positionSourceBit)&&validKey(p.key)&&p.key[0]>=object.start[0]&&p.key[0]-object.start[0]<=15&&!p.saturated&&validPosition(p.position));
      if(!site)continue;
      if(pose){
        if(distance(pose.position,site.position)>spawnRadius)continue;
        if((object.attachments||[]).some(a=>validKey(a.key)&&compare(a.key,pose.key)<=0&&(a.parent||a.present===true)))continue;
        add(site,object,'recorded-position-at-spawn','weapon');
      }else{
        // Some initial scenario weapons never receive a position field. Their
        // authored creation is usable only when no explicit position overrides it.
        if(!fallback||distance(fallback.position,site.position)>spawnRadius)continue;
        if((object.poses||[]).some(p=>Number.isFinite(p.positionSourceBit)))continue;
        if((object.attachments||[]).some(a=>validKey(a.key)&&a.key[0]-object.start[0]<=1&&(a.parent||a.present===true)))continue;
        add(site,object,'scenario-bound-creation','weapon');
      }
    }
    for(const object of replay.equipment?.objects||[]){
      const kind=category(names.get(object.tagIndex));
      const placement=Number.isInteger(object.scenarioPlacement)&&object.scenarioPlacement>=0&&object.scenarioPlacement<4096?object.scenarioPlacement:null;
      const site=siteFor(kind,object.tagIndex,placement,object.variantPlacement?.position);
      if(!site)continue;
      const recorded=(object.positions||[]).find(p=>p[0]>=object.start[0]&&p[0]-object.start[0]<=15&&!p[7]&&validPosition(p.slice(3,6)));
      if((object.positions||[]).length&&(!recorded||distance(recorded.slice(3,6),site.position)>spawnRadius))continue;
      if((object.attachments||[]).some(a=>validKey(a.key)&&a.key[0]-object.start[0]<=1&&(a.parent||a.present===true)))continue;
      const heldImmediately=(replay.equipment?.units||[]).some(unit=>(unit.states||[]).some(state=>state.heldDatum===object.datum&&validKey(state.key)&&state.key[0]-object.start[0]<=1&&state.key[0]>=object.start[0]));
      if(heldImmediately)continue;
      add(site,object,recorded?'recorded-position-at-spawn':'scenario-bound-creation','equipment');
    }
    return [...groups.values()].map(site=>({...site,appearances:site.appearances.sort((a,b)=>compare(a.start,b.start))}));
  }
  function compilePowerAcquisitions(replay,items=[]){
    const names=new Map(items.map(item=>[item.id,item.name||item.tagPath]));
    for(const object of replay.groundWeapons?.objects||[])names.set(object.tagIndex,object.tagPath);
    for(const object of replay.groundWeapons?.placements||[])names.set(object.tagIndex,object.tagPath);
    const players=new Map((replay.players||[]).map(p=>[p.identifier,p.gamertag]));
    const found=new Map();
    for(const track of replay.tracks||[]){
      let previous=null;
      for(const row of track.inventory||[]){
        const current=new Set(Object.values(row.weapons||{}).map(w=>w?.tagIndex).filter(Number.isInteger));
        if(previous&&validKey(row.key)&&row.key[0]>=replay.firstClock&&row.key[0]<=replay.lastClock){
          for(const tagIndex of current){const kind=category(names.get(tagIndex));if(!kind||previous.has(tagIndex))continue;
            const key=track.playerId+':'+tagIndex+':'+row.key.join(':');
            found.set(key,{kind,tagIndex,start:row.key,player:players.get(track.playerId)||'Player'});
          }
        }
        previous=current;
      }
    }
    return [...found.values()].sort((a,b)=>compare(a.start,b.start));
  }
  function stateAt(site,clock,order=Infinity,rate=60){
    const rows=site.appearances;
    if(!rows.length&&site.authored)return {state:'unconfirmed'};
    let previous=null,next=null;
    const key=[clock,order];
    for(const row of rows){if(compare(row.start,key)<=0)previous=row;else {next=row;break;}}
    if(previous&&(!previous.departure||compare(key,previous.departure)<0))return {state:'available'};
    if(next&&previous)return {state:'countdown',seconds:Math.max(0,(next.start[0]-clock)/rate),nextClock:next.start[0]};
    return {state:previous?'unobserved':'before-first-observation'};
  }
  function groundIdleAt(site,clock,order=Infinity,rate=60){
    const cursor=[clock,order];
    const appearance=site.appearances.filter(row=>compare(row.start,cursor)<=0).at(-1);
    if(!appearance)return null;
    const end=appearance.departure;
    return {seconds:Math.max(0,((end?end[0]:clock)-appearance.start[0])/rate),pickup:!!appearance.pickup,complete:!!end};
  }
  const countdownText=seconds=>{
    const tenths=Math.max(0,Math.ceil(seconds*10));
    return Math.floor(tenths/600)+':'+((tenths%600)/10).toFixed(1).padStart(4,'0');
  };
  const durationText=seconds=>{
    const tenths=Math.max(0,Math.round(seconds*10));
    return Math.floor(tenths/600)+':'+((tenths%600)/10).toFixed(1).padStart(4,'0');
  };
  function attachPowerRespawns({sites,host,rate=60}){
    const kindOrder=Object.keys(kinds);
    const powerSites=sites.filter(site=>kindOrder.includes(site.kind))
      .sort((a,b)=>kindOrder.indexOf(a.kind)-kindOrder.indexOf(b.kind)||a.key.localeCompare(b.key));
    const totals=new Map(),seen=new Map(),rows=[];
    for(const site of powerSites)totals.set(site.kind,(totals.get(site.kind)||0)+1);
    for(const site of powerSites){
      const index=(seen.get(site.kind)||0)+1;seen.set(site.kind,index);
      const name=kinds[site.kind].label+(totals.get(site.kind)>1?' '+index:'');
      const row=document.createElement('div');row.className='weapon-respawn-row';
      row.title=name+' spawn site at '+site.position.map(value=>value.toFixed(2)).join(', ');
      const label=document.createElement('span');label.className='weapon-respawn-name';label.textContent=name;
      const timer=document.createElement('strong');timer.className='weapon-respawn-time';
      const detail=document.createElement('span');detail.className='weapon-respawn-detail';
      const idle=document.createElement('div');idle.className='weapon-respawn-idle';
      const idleLabel=document.createElement('span'),idleTime=document.createElement('strong');
      idle.append(idleLabel,idleTime);
      row.append(label,timer,detail,idle);host.append(row);rows.push({site,row,timer,detail,idleLabel,idleTime});
    }
    function update(clock,order=Infinity){
      for(const {site,row,timer,detail,idleLabel,idleTime} of rows){
        const state=stateAt(site,clock,order,rate);
        const idle=groundIdleAt(site,clock,order,rate);
        const cursor=[clock,order],current=site.appearances.filter(appearance=>compare(appearance.start,cursor)<=0).at(-1);
        const next=site.appearances.find(appearance=>compare(appearance.start,cursor)>0);
        if(state.state==='available'){
          row.dataset.state='available';timer.textContent='ON MAP';
          detail.textContent=current?.source==='scenario-bound-creation'?'Scenario-bound object active':'Recorded item at spawn';
        }else if(state.state==='countdown'){
          row.dataset.state='countdown';timer.textContent=countdownText(state.seconds);
          detail.textContent=next?.source==='scenario-bound-creation'?'Until next scenario-bound spawn':'Until next recorded spawn';
        }else{
          row.dataset.state='unknown';timer.textContent='—';
          detail.textContent=state.state==='before-first-observation'?'Not yet observed':state.state==='unconfirmed'?'No spawn appearance recorded':'No later spawn recorded';
        }
        idleLabel.textContent=idle?(idle.complete?(idle.pickup?'Ground idle until pickup':'Ground idle until departure'):'Ground idle so far'):'Ground idle';
        idleTime.textContent=idle?durationText(idle.seconds):'—';
      }
    }
    return {count:powerSites.length,update};
  }
  const time=(clock,first)=>{const s=Math.max(0,(clock-first)/60);return Math.floor(s/60)+':'+(s%60).toFixed(1).padStart(4,'0');};
  const markerLeft=(clock,replay)=>{const f=Math.max(0,Math.min(1,(clock-replay.firstClock)/Math.max(1,replay.lastClock-replay.firstClock)));return `calc(${f*100}% + ${12-24*f}px)`;};
  function attachPower({replay,items,host,filters,onSeek,invalidate}){
    const sites=compilePowerSites(replay,items),acquisitions=compilePowerAcquisitions(replay,items),enabled=()=>Object.fromEntries(Object.keys(kinds).map(kind=>[kind,filters[kind].checked]));
    function rebuild(){
      host.replaceChildren();
      const visible=enabled();
      host.hidden=!Object.values(visible).some(Boolean);
      if(host.hidden){invalidate();return;}
      let count=0,inventoryCount=0,authoredCount=0;
      for(const [kind,info] of Object.entries(kinds)){
        if(!visible[kind])continue;
        const appearances=sites.filter(s=>s.kind===kind).flatMap(site=>site.appearances.map(row=>({site,row})));
        const inferred=acquisitions.filter(row=>row.kind===kind),unconfirmed=sites.filter(s=>s.kind===kind&&!s.appearances.length);
        if(!appearances.length&&!inferred.length&&!unconfirmed.length)continue;
        count+=appearances.length;
        inventoryCount+=inferred.length;authoredCount+=unconfirmed.length;
        const lane=document.createElement('div');lane.className='power-lane';lane.setAttribute('aria-label',info.label+' observed appearances');
        const label=document.createElement('span');label.className='power-lane-label';label.textContent=info.label;lane.append(label);
        const occupied=[];
        for(const {site,row} of appearances){
          const fraction=(row.start[0]-replay.firstClock)/Math.max(1,replay.lastClock-replay.firstClock);
          let level=occupied.findIndex(end=>Math.abs(fraction-end)*Math.max(1,host.clientWidth-100)>24);
          if(level<0)level=occupied.length;occupied[level]=fraction;
          const button=document.createElement('button');button.type='button';button.className='power-marker';button.textContent='✓';button.style.left=markerLeft(row.start[0],replay);button.style.top=level*23+'px';button.style.setProperty('--marker-color',info.color);
          button.title=button.ariaLabel=info.label+' observed at '+time(row.start[0],replay.firstClock)+'; jump to appearance';
          button.onclick=()=>onSeek(row.start[0]);lane.append(button);
        }
        for(const row of inferred){
          const fraction=(row.start[0]-replay.firstClock)/Math.max(1,replay.lastClock-replay.firstClock);
          let level=occupied.findIndex(end=>Math.abs(fraction-end)*Math.max(1,host.clientWidth-100)>24);
          if(level<0)level=occupied.length;occupied[level]=fraction;
          const button=document.createElement('button');button.type='button';button.className='power-marker inventory';button.textContent='I';button.style.left=markerLeft(row.start[0],replay);button.style.top=level*23+'px';button.style.setProperty('--marker-color',info.color);
          button.title=button.ariaLabel=info.label+' first seen in '+row.player+' inventory at '+time(row.start[0],replay.firstClock)+'; ground pickup unconfirmed';
          button.onclick=()=>onSeek(row.start[0]);lane.append(button);
        }
        for(const site of unconfirmed){
          const fraction=0;let level=occupied.findIndex(end=>Math.abs(fraction-end)*Math.max(1,host.clientWidth-100)>24);
          if(level<0)level=occupied.length;occupied[level]=fraction;
          const button=document.createElement('button');button.type='button';button.className='power-marker authored';button.textContent='?';button.style.left=markerLeft(replay.firstClock,replay);button.style.top=level*23+'px';button.style.setProperty('--marker-color',info.color);
          button.title=button.ariaLabel=info.label+' authored map placement; presence and pickup time unconfirmed';
          button.onclick=()=>onSeek(replay.firstClock);lane.append(button);
        }
        lane.style.minHeight=Math.max(1,occupied.length)*23+'px';host.append(lane);
      }
      const note=document.createElement('small');
      note.textContent=count?'✓ spawn at authored location · I inventory evidence · ? authored placement, live state unknown':inventoryCount||authoredCount?'I inventory evidence · ? authored placement; no spawn appearance observed':'No selected power-item evidence or authored placements in this film.';
      host.append(note);
      invalidate();
    }
    Object.values(filters).forEach(input=>input.addEventListener('change',rebuild));
    rebuild();
    function drawMap(ctx,camera,bounds,width,height,project,clock){
      const visible=enabled();
      const present=sites.filter(site=>visible[site.kind]&&site.position.every((v,i)=>v>=bounds[i][0]&&v<=bounds[i][1]));
      for(const site of present){
        const q=project(site.position,camera,width,height);
        if(camera.perspective&&!q.visible||q.x<18||q.x>width-18||q.y<18||q.y>height-18)continue;
        const info=kinds[site.kind],state=stateAt(site,clock);
        if(state.state==='before-first-observation')continue;
        const caption=info.short+(state.state==='countdown'?' '+Math.ceil(state.seconds)+'s':state.state==='available'?' ✓':' ?');
        ctx.save();ctx.font='600 11px Segoe UI, sans-serif';ctx.textAlign='center';ctx.lineWidth=1.5;
        const tw=ctx.measureText(caption).width+10;
        ctx.fillStyle='#101824ed';ctx.strokeStyle=info.color;ctx.fillRect(q.x-tw/2,q.y-13,tw,20);ctx.strokeRect(q.x-tw/2,q.y-13,tw,20);
        ctx.fillStyle=info.color;ctx.fillText(caption,q.x,q.y+1);ctx.restore();
      }
    }
    return {sites,rebuild,drawMap,enabled};
  }
  function attachAnnotations({replay,canvas,host,controls,getClock,pause,seek,invalidate,pick=null}){
    const filmHash=replay.film.sha256,storageKey='halo-annotations:v1:'+filmHash;
    const context=canvas.getContext('2d');
    let strokes=[];let current=null;let drawing=false;let painted=false;let measuring=false;
    // Measure lines: a drawing with `world` = its two end points in world units. The map overlay paints it (drawWorld) through
    // the view's camera, so the line stays on the map while the view moves; `points` keeps the two screen ends it was drawn at.
    const validWorld=w=>w===undefined||Array.isArray(w)&&w.length===2&&w.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite));
    const measureText=([a,b])=>{const dz=b[2]-a[2],flat=Math.hypot(b[0]-a[0],b[1]-a[1]),length=Math.hypot(flat,dz);return length.toFixed(2)+' WU'+(Math.abs(dz)>=.05?' · flat '+flat.toFixed(2)+' · height '+(dz>0?'+':'')+dz.toFixed(2):'');};
    const status=message=>{controls.status.textContent=message;};
    try{const saved=JSON.parse(localStorage.getItem(storageKey)||'null');if(saved?.schema==='halo3-screen-annotations/v1'&&saved.filmSha256===filmHash&&Array.isArray(saved.strokes))strokes=saved.strokes.filter(validStroke).slice(0,500);}catch{}
    function validStroke(s){return s&&Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.end>s.start&&s.start>=replay.firstClock&&s.start<=replay.lastClock&&s.end<=replay.lastClock+1800&&/^#[0-9a-f]{6}$/i.test(s.color)&&Number.isFinite(s.width)&&s.width>=1&&s.width<=24&&Array.isArray(s.points)&&s.points.length>0&&s.points.length<=2000&&s.points.every(p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&v>=0&&v<=1))&&validWorld(s.world);}
    const packet=()=>({schema:'halo3-screen-annotations/v1',filmSha256:filmHash,mapSha256:replay.map.sha256,strokes});
    function save(){try{localStorage.setItem(storageKey,JSON.stringify(packet()));status(strokes.length+' drawing'+(strokes.length===1?'':'s')+' saved for this film');}catch{status('Storage full; export drawings to keep them.');}}
    function timeline(){
      host.replaceChildren();host.hidden=!controls.show.checked||!strokes.length;
      if(host.hidden)return;
      const lane=document.createElement('div');lane.className='annotation-lane';lane.setAttribute('aria-label','Timed drawings');
      const label=document.createElement('span');label.className='power-lane-label';label.textContent='Drawings';lane.append(label);
      for(const s of strokes){const marker=document.createElement('button');marker.type='button';marker.className='annotation-marker';marker.style.left=markerLeft(s.start,replay);marker.style.background=s.color;marker.title=marker.ariaLabel=(s.world?'Measure '+measureText(s.world):'Drawing')+' at '+time(s.start,replay.firstClock)+'; jump to drawing';marker.onclick=()=>seek(s.start);lane.append(marker);}
      host.append(lane);
    }
    const point=e=>{const r=canvas.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))];};
    function draw(clock=getClock()){
      if(!painted&&(!controls.show.checked||!strokes.length&&!current))return;
      const visible=s=>clock>=s.start&&clock<=s.end;
      const hasVisible=controls.show.checked&&(strokes.some(visible)||!!current&&visible(current));
      if(!hasVisible&&!painted)return;
      const width=canvas.clientWidth,height=canvas.clientHeight,dpr=Math.min(devicePixelRatio||1,2);
      if(canvas.width!==Math.round(width*dpr)||canvas.height!==Math.round(height*dpr)){canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);}
      context.setTransform(dpr,0,0,dpr,0,0);context.clearRect(0,0,width,height);
      painted=false;
      if(!hasVisible)return;
      function paint(s){
        if(!visible(s)||s.world)return;
        context.save();context.strokeStyle=s.color;context.fillStyle=s.color;context.lineWidth=s.width;context.lineCap='round';context.lineJoin='round';context.globalAlpha=Math.min(1,(s.end-clock)/30);
        context.beginPath();s.points.forEach((p,i)=>{if(i)context.lineTo(p[0]*width,p[1]*height);else context.moveTo(p[0]*width,p[1]*height);});
        if(s.points.length===1){const p=s.points[0];context.arc(p[0]*width,p[1]*height,s.width/2,0,Math.PI*2);context.fill();}else context.stroke();context.restore();
      }
      for(const s of strokes)paint(s);
      if(current)paint(current);
      painted=true;
    }
    // Painted by the map overlay with the camera of the picture it draws over (app.js drawOverlay; project = HaloRenderer.project).
    function drawWorld(c,camera,width,height,project,clock=getClock()){
      if(!controls.show.checked)return;
      for(const s of current?.world?[...strokes,current]:strokes){
        if(!s.world||clock<s.start||clock>s.end)continue;
        let [a,b]=s.world,qa=project(a,camera,width,height),qb=project(b,camera,width,height);
        if(camera.perspective){
          // An end behind the eye is cut at the near plane, or the line streaks across the screen.
          const near=Math.max(.1,camera.near||.1);if(qa.depth<near&&qb.depth<near)continue;
          if(qa.depth<near||qb.depth<near){const t=(near-qa.depth)/(qb.depth-qa.depth),p=a.map((v,i)=>v+(b[i]-v)*t);if(qa.depth<near)qa=project(p,camera,width,height);else qb=project(p,camera,width,height);}
        }
        c.save();c.globalAlpha=Math.max(0,Math.min(1,(s.end-clock)/30));c.strokeStyle=s.color;c.fillStyle=s.color;c.lineWidth=Math.max(1.5,s.width/2);c.lineCap='round';
        c.beginPath();c.moveTo(qa.x,qa.y);c.lineTo(qb.x,qb.y);c.stroke();
        for(const q of [qa,qb]){c.beginPath();c.arc(q.x,q.y,Math.max(3,s.width/2+1),0,Math.PI*2);c.fill();}
        const text=measureText(s.world),x=(qa.x+qb.x)/2,y=(qa.y+qb.y)/2-10;
        c.font='600 12px Segoe UI, sans-serif';c.textAlign='center';const box=c.measureText(text).width+10;
        c.fillStyle='#0b151e';c.fillRect(x-box/2,y-13,box,18);c.fillStyle=s.color;c.fillText(text,x,y);c.restore();
      }
    }
    const drawHint=()=>measuring?'Drag on the map to measure in world units (2D and 3D map views).':'Drag on the view to draw. Each stroke starts at the current time.';
    function setMeasuring(value){measuring=!!value&&!!pick;if(controls.measure){controls.measure.setAttribute('aria-pressed',String(measuring));controls.measure.classList.toggle('active',measuring);}if(drawing)status(drawHint());}
    if(controls.measure)controls.measure.onclick=()=>setMeasuring(!measuring);
    function setDrawing(value){drawing=value;canvas.classList.toggle('drawing',value);controls.toggle.setAttribute('aria-pressed',String(value));controls.toggle.classList.toggle('active',value);controls.tools.hidden=!value;if(value){pause();controls.show.checked=true;timeline();draw();}status(value?drawHint():'');}
    controls.toggle.onclick=()=>setDrawing(!drawing);
    controls.show.onchange=()=>{timeline();draw();};
    canvas.onpointerdown=e=>{
      if(!drawing||e.button!==0)return;
      e.preventDefault();pause();canvas.setPointerCapture(e.pointerId);
      const start=getClock();
      if(measuring){
        const at=pick(e.clientX,e.clientY);
        if(!at){canvas.releasePointerCapture(e.pointerId);status('Nothing to measure there. Use the 2D or 3D map view and start on the map.');return;}
        current={start,end:Math.min(replay.lastClock+1800,start+Number(controls.duration.value)*60),color:controls.color.value,width:Number(controls.size.value),points:[point(e),point(e)],world:[at,at]};invalidate();return;
      }
      current={start,end:Math.min(replay.lastClock+1800,start+Number(controls.duration.value)*60),color:controls.color.value,width:Number(controls.size.value),points:[point(e)]};draw(start);
    };
    canvas.onpointermove=e=>{if(!current||!canvas.hasPointerCapture(e.pointerId))return;if(current.world){const at=pick(e.clientX,e.clientY);if(at){current.world=[current.world[0],at];current.points[1]=point(e);status(measureText(current.world));invalidate();}return;}const p=point(e),last=current.points.at(-1);if(Math.hypot((p[0]-last[0])*canvas.clientWidth,(p[1]-last[1])*canvas.clientHeight)<2)return;if(current.points.length<2000)current.points.push(p);draw();};
    const finish=e=>{if(!current)return;if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);if(current.world&&Math.hypot(...current.world[1].map((v,i)=>v-current.world[0][i]))<.01){current=null;status('Drag from one point to another to measure.');invalidate();return;}strokes.push(current);strokes=strokes.slice(-500);current=null;save();timeline();draw();invalidate();};
    canvas.onpointerup=finish;canvas.onpointercancel=finish;
    controls.undo.onclick=()=>{if(current){current=null;draw();invalidate();return;}strokes.pop();save();timeline();draw();invalidate();};
    // Two clicks instead of confirm(): the browser's dialog opens under the native 3D window; the tools panel shows through it.
    const clearLabel=controls.clear.textContent;let clearArmed=0;
    const disarmClear=()=>{clearTimeout(clearArmed);clearArmed=0;controls.clear.textContent=clearLabel;controls.clear.classList.remove('confirming');};
    controls.clear.onclick=()=>{
      if(!strokes.length){status('No drawings to clear.');return;}
      if(!clearArmed){controls.clear.textContent='Click again to clear';controls.clear.classList.add('confirming');status('Clears all '+strokes.length+' drawing'+(strokes.length===1?'':'s')+' for this film.');clearArmed=setTimeout(()=>{disarmClear();status('');},4000);return;}
      disarmClear();strokes=[];current=null;save();timeline();draw();invalidate();
    };
    controls.clear.onblur=()=>{if(clearArmed){disarmClear();status('');}};
    controls.export.onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(packet(),null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='theater-annotations-'+filmHash.slice(0,12)+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
    controls.import.onclick=()=>controls.file.click();
    controls.file.onchange=async()=>{const file=controls.file.files?.[0];controls.file.value='';if(!file)return;try{if(file.size>2000000)throw Error('Annotation file is too large');const data=JSON.parse(await file.text());if(data.schema!=='halo3-screen-annotations/v1'||data.filmSha256!==filmHash||data.mapSha256!==replay.map.sha256||!Array.isArray(data.strokes)||data.strokes.length>500||!data.strokes.every(validStroke))throw Error('This file does not match the film or contains invalid drawings');strokes=data.strokes;save();timeline();draw();invalidate();}catch(error){status(error.message);}};
    document.addEventListener('keydown',e=>{if(!drawing)return;if(e.key==='Escape'){setDrawing(false);e.preventDefault();}else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){controls.undo.click();e.preventDefault();}});
    timeline();draw();
    return {draw,drawWorld,get strokes(){return strokes;},setDrawing,setMeasuring,get measuring(){return measuring;}};
  }
  return {compilePowerSites,compilePowerAcquisitions,stateAt,groundIdleAt,attachPowerRespawns,attachPower,attachAnnotations,kinds};
});
