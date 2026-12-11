'use strict';
// Multi-view: every player's first-person view at once, as tiles over the stage.
//
// Two ways a tile gets its picture:
// - Tile frames (animated-beta-client.js `tiles`, isolated 3D frame on): every other shown player has a
//   frame.html of their own in its own renderer process, positioned over that tile's content box and
//   drawing there at its own pace; the main 3D frame is moved over the selected tile. Nothing is copied.
// - Rotation (the fallback, and for players beyond HaloPrototype.multiViewProcesses): the main frame draws
//   one other player's view per presented frame and this module copies it to that player's 2D tile canvas
//   (nextTile / tileDrawn). Such a tile is drawn with the selected view's exposure state
//   (slice/authored-lighting-playback.js exposureHold).
// Audio follows the selected player only. Labels live in an overlay layer above every frame.
(()=>{
 const state={active:false,filter:'all',focused:false,players:[],tiles:new Map(),sequence:0,mainId:null,options:null,root:null,overlays:null,hint:null,columns:[],external:new Set(),measureRun:0,layoutSeq:0,rectKey:'',auto:{on:false,list:null,key:'',shot:null}};
 const element=(tag,className,text)=>{const e=document.createElement(tag);if(className)e.className=className;if(text!==undefined)e.textContent=text;return e;};
 const visible=()=>state.players.filter(p=>state.filter==='all'||p.team===state.filter);
 const typing=target=>!!target?.closest?.('input,textarea,select,[contenteditable="true"]');
 // The page-side tile-frame manager when tile processes are available (isolated frame on, cap above 0); how
 // many it may run right now is count(), budgeted from free memory once measure() answered.
 // Tile frames (processes) when they have capacity, or the host-drawn tiles of native-only mode (the client keeps the layout).
 const frames=()=>{const t=window.HaloAnimatedBetaClient?.tiles;return t&&((t.capacity?.()??t.count())>0||t.nativeTiles?.()===true)?t:null;};

 function teamOf(replay,playerId){
  let team=null;
  for(const t of replay.tracks||[])if(t.playerId===playerId&&t.slot>=0&&Number.isInteger(t.team)&&t.team>=0)team=t.team;
  return team;
 }
 function build(){
  const {replay,stage,teamNames,teamColors}=state.options;
  const recorded=new Set((replay.tracks||[]).filter(t=>t.slot>=0).map(t=>t.playerId));
  const teams=replay.gameVariant?.teamsEnabled===false?false:true;
  state.players=(replay.players||[]).filter(p=>recorded.has(p.identifier)).map(p=>({id:p.identifier,name:p.gamertag||'Player',team:teams?teamOf(replay,p.identifier):null}));
  // Team order, then roster order: a team's tiles sit together in the "all" grid.
  state.players.sort((a,b)=>(a.team??99)-(b.team??99));
  state.players.forEach((p,i)=>{p.number=i+1;});
  const root=state.root=element('div','multi-view');root.hidden=true;
  const bar=element('div','multi-view-bar'),filters=element('div','multi-view-filters');
  filters.setAttribute('role','group');filters.setAttribute('aria-label','Players shown');
  const chip=(value,label,color)=>{const b=element('button','multi-view-chip');b.type='button';b.dataset.filter=String(value);if(color){const dot=element('span','multi-view-dot');dot.style.background=`rgb(${color})`;b.append(dot);}b.append(label);b.onclick=()=>setFilter(value);filters.append(b);};
  chip('all',`All ${state.players.length}`);
  for(const team of [...new Set(state.players.map(p=>p.team).filter(Number.isInteger))].sort((a,b)=>a-b)){
   const count=state.players.filter(p=>p.team===team).length;
   if(count<state.players.length)chip(team,`${teamNames[team]||'Team '+team} ${count}`,teamColors[team]);
  }
  const hint=state.hint=element('span','multi-view-hint','Click a view or press its number to focus. Esc: grid.');
  // Auto director (auto-director.js): picks the view to follow; any pick of a view by hand turns it off.
  const auto=state.autoButton=element('button','multi-view-chip multi-view-auto','Auto');auto.type='button';auto.title='Follow the action: switch views for kills, multi-kills and fights';auto.onclick=()=>setAuto(!state.auto.on);
  const grid=element('button','multi-view-chip multi-view-grid','Grid');grid.type='button';grid.onclick=()=>{state.focused=false;layout();};
  const close=element('button','multi-view-chip','Close');close.type='button';close.onclick=()=>setActive(false);
  bar.append(filters,hint,auto,grid,close);
  const main=element('div','multi-view-main'),strip=element('div','multi-view-strip');
  root.append(bar,main,strip);state.bar=bar;state.main=main;state.strip=strip;state.gridButton=grid;
  // Labels and status badges sit in a layer above the frames (which cover the tiles' content boxes).
  const overlays=state.overlays=element('div','multi-view-overlays');overlays.hidden=true;overlays.setAttribute('aria-hidden','true');
  for(const p of state.players){
   const tile=element('button','multi-view-tile');tile.type='button';tile.dataset.player=String(p.id);
   const canvas=element('canvas'),overlay=element('div','multi-view-overlay'),label=element('span','multi-view-label'),status=element('span','multi-view-status');
   const number=element('span','multi-view-number',String(p.number)),dot=element('span','multi-view-dot'),name=element('span','multi-view-name',p.name),weapon=element('span','multi-view-weapon');
   const color=Number.isInteger(p.team)?teamColors[p.team]:null;
   if(color){dot.style.background=`rgb(${color})`;tile.style.setProperty('--mv-team',`rgb(${color})`);}else dot.hidden=true;
   label.append(number,dot,name,weapon);tile.append(canvas);overlay.append(label,status);overlay.hidden=true;overlays.append(overlay);
   tile.setAttribute('aria-label',`${p.name}, view ${p.number}`);
   tile.onclick=()=>focus(p.id);
   state.tiles.set(p.id,{player:p,element:tile,canvas,context:canvas.getContext('2d',{alpha:false}),overlay,weapon,status,clock:null,sequence:0,draws:0,failures:0,drawn:false,external:false,frame:null});
  }
  // Instant replay banner (auto director), over the selected view's tile.
  const banner=state.banner=element('div','multi-view-replay');banner.hidden=true;
  const bannerTitle=element('strong','','Instant replay'),bannerText=element('span');banner.append(bannerTitle,bannerText);state.bannerText=bannerText;overlays.append(banner);
  stage.append(root,overlays);
  new ResizeObserver(()=>{if(state.active)layout();}).observe(root);
  // On the window, ahead of the page's hotkeys (presentation.js, document capture): while the grid is shown a number picks
  // that view (2 and 3 are otherwise the 2D / 3D hotkeys). The grid takes no key while something is open above it: the
  // Stats screen or a toolbar menu (a shortcut being rebound there). Esc first ends clean feed or drawing, as elsewhere.
  const covered=()=>document.body.classList.contains('ma-workspace-open')||!!document.querySelector('details.option-one-menu[open]');
  const escapeTaken=()=>document.body.classList.contains('clean-feed')||document.getElementById('markupToggle')?.getAttribute('aria-pressed')==='true';
  window.addEventListener('keydown',event=>{
   if(!state.active||event.defaultPrevented||event.ctrlKey||event.altKey||event.metaKey||typing(event.target)||covered())return;
   let handled=false;
   if(event.key==='Escape'&&state.focused&&!escapeTaken()){state.focused=false;layout();handled=true;}
   else if(/^[1-9]$/.test(event.key)){const p=state.players[Number(event.key)-1];if(p){if(state.filter!=='all'&&p.team!==state.filter)state.filter='all';focus(p.id);handled=true;}}
   if(handled){event.preventDefault();event.stopPropagation();}
  },true);
 }
 // The inspected player (the page's selection, which the kill feed, HUD and audio follow). selected() also falls back to
 // the retained camera target, so a "select only if changed" check against it could leave nobody inspected.
 function inspectedId(){return state.options.inspected?state.options.inspected():state.options.selected();}
 function focus(id){
  setAuto(false,{quiet:true});
  state.focused=true;
  if(inspectedId()!==id)state.options.select(id);
  layout();state.options.invalidate?.();
 }
 function setFilter(value){
  state.filter=value;
  // The selected player's view is the one drawn every frame; keep it among the tiles shown.
  const shown=visible(),selected=state.options.selected();
  if(shown.length&&!shown.some(p=>p.id===selected))state.options.select(shown[0].id);
  layout();state.options.invalidate?.();
 }
 // Largest tiles of the stage's aspect that fit: the selected view over a strip, or an even grid. Then the
 // frames and labels are placed over the tiles' content boxes (stage coordinates: the root fills the stage).
 function layout(){
  if(!state.root||!state.active)return;
  const shown=visible(),selected=state.options.selected(),stage=state.options.stage;
  state.mainId=selected;
  const aspect=stage.clientWidth>0&&stage.clientHeight>0?stage.clientWidth/stage.clientHeight:16/9,gap=6;
  const width=state.root.clientWidth-2*gap,height=state.root.clientHeight-state.bar.offsetHeight-2*gap;
  const focused=state.focused&&shown.length>1&&shown.some(p=>p.id===selected);
  for(const b of state.root.querySelectorAll('[data-filter]'))b.setAttribute('aria-pressed',String(b.dataset.filter===String(state.filter)));
  state.gridButton.hidden=!focused;
  state.autoButton?.setAttribute('aria-pressed',String(state.auto.on));
  const place=(parent,p,w)=>{const t=state.tiles.get(p.id);t.element.style.width=Math.max(40,Math.floor(w))+'px';t.element.style.aspectRatio=String(aspect);t.element.classList.toggle('selected',p.id===selected);t.element.classList.toggle('small',w<220);t.overlay.classList.toggle('small',w<220);t.overlay.classList.toggle('selected',p.id===selected);parent.append(t.element);};
  for(const t of state.tiles.values())t.element.remove();
  for(const c of state.columns)c.remove();state.columns=[];state.main.classList.remove('stacked');
  // A team game with every player shown: two rows, one block per team side by side, lowest team index (red)
  // on the left (4v4: a 2x2 block each, four columns), so each side of the grid is one team.
  const teams=state.filter==='all'?[...new Set(shown.map(p=>p.team).filter(Number.isInteger))].sort((a,b)=>a-b):[];
  if(focused){
   const others=shown.filter(p=>p.id!==selected),stripHeight=Math.min(height*.2,(width-(others.length-1)*gap)/others.length/aspect);
   const mainHeight=height-stripHeight-gap,mainWidth=Math.min(width,mainHeight*aspect);
   place(state.main,shown.find(p=>p.id===selected),mainWidth);
   for(const p of others)place(state.strip,p,stripHeight*aspect);
   state.strip.hidden=false;state.strip.style.height=Math.floor(stripHeight)+'px';
  }else if(teams.length>=2){
   const unteamed=shown.filter(p=>!Number.isInteger(p.team)),rows=2;
   const blocks=[...teams.map(team=>({team,members:shown.filter(p=>p.team===team)})),...(unteamed.length?[{team:null,members:unteamed}]:[])].map(b=>({...b,columns:Math.ceil(b.members.length/rows)}));
   // Blocks side by side (one band of two rows) or stacked (a band per team), whichever gives the larger tiles:
   // 4v4 stays side by side, 8v8 stacks two 2x4 halves (each team laid out like the 8-player grid) instead of 2x8.
   const sideColumns=blocks.reduce((n,b)=>n+b.columns,0),stackColumns=Math.max(...blocks.map(b=>b.columns)),stackRows=rows*blocks.length;
   const fit=(columns,r)=>Math.floor(Math.min((width-(columns-1)*gap)/columns,(height-(r-1)*gap)/r*aspect));
   const side=fit(sideColumns,rows),stack=fit(stackColumns,stackRows),stacked=stack>side,w=stacked?stack:side;
   state.main.classList.toggle('stacked',stacked);
   for(const b of blocks){
    const c=element('div','multi-view-team');c.style.width=(b.columns*w+(b.columns-1)*gap)+'px';
    if(Number.isInteger(b.team)&&state.options.teamColors[b.team])c.style.setProperty('--mv-team',`rgb(${state.options.teamColors[b.team]})`);
    state.main.append(c);state.columns.push(c);for(const p of b.members)place(c,p,w);
   }
   state.strip.hidden=true;
  }else{
   let best={columns:1,width:0};
   for(let columns=1;columns<=shown.length;columns++){
    const rows=Math.ceil(shown.length/columns),w=Math.min((width-(columns-1)*gap)/columns,(height-(rows-1)*gap)/rows*aspect);
    if(w>best.width)best={columns,width:w};
   }
   for(const p of shown)place(state.main,p,best.width);
   state.strip.hidden=true;
  }
  // Content boxes of the shown tiles, in stage coordinates.
  const stageRect=stage.getBoundingClientRect(),rects=new Map();
  for(const p of shown){
   const t=state.tiles.get(p.id),r=t.element.getBoundingClientRect();
   const rect={left:Math.round(r.left-stageRect.left+t.element.clientLeft),top:Math.round(r.top-stageRect.top+t.element.clientTop),width:t.element.clientWidth,height:t.element.clientHeight};
   rects.set(p.id,rect);
   Object.assign(t.overlay.style,{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px'});t.overlay.hidden=false;
  }
  for(const t of state.tiles.values())if(!rects.has(t.player.id))t.overlay.hidden=true;
  {const r=state.auto.replay,rect=r&&rects.get(selected);state.banner.hidden=!rect||nativeOverlayActive();
   if(rect){state.bannerText.textContent=r.name+' · '+r.title;Object.assign(state.banner.style,{left:(rect.left+rect.width/2)+'px',top:(rect.top+12)+'px'});}}
  // Tile frames for the other shown players (as many as the cap allows); the selected view's frame over its tile.
  // The layout's number (host-drawn tiles): the overlay and the tile views of the same layout carry it, and the host shows a new
  // overlay only with views of its layout. The views follow a presentation of the 3D frame (30-200 ms later on a POV change), and an
  // overlay applied at once framed black cells over the old tile pictures in the meantime (11-24 "blacks when clicking between views").
  {const rectKey=JSON.stringify([selected,[...rects]]);if(rectKey!==state.rectKey){state.rectKey=rectKey;state.layoutSeq++;}}
  const f=frames();
  state.external=new Set();
  if(f){
   f.onState=onFrameState;
   const served=f.layout({layout:state.layoutSeq,main:rects.get(selected)??null,tiles:shown.filter(p=>p.id!==selected).map(p=>({playerId:p.id,rect:rects.get(p.id)}))});
   state.external=new Set([...served,...(rects.has(selected)?[selected]:[])]);
  }
  for(const t of state.tiles.values()){t.external=state.external.has(t.player.id);t.element.classList.toggle('external',t.external);}
  // The hint names the tiles that refresh in turn: those without a process of their own (free memory sets the count).
  if(state.hint){
   const rotating=shown.filter(p=>p.id!==selected&&!state.external.has(p.id)).length;
   const shot=state.auto.on?state.auto.shot:null;
   state.hint.textContent=shot?(shot.kind==='replay'?`Instant replay: ${shot.name}, ${shot.title}. Then back to live.`:`Auto: following ${shot.name} (${shot.reason}). Click a view to take over.`):rotating===0?'Click a view or press its number to focus. Esc: grid.':(f?`${rotating} view${rotating===1?'':'s'} refresh in turn (free memory limits live views). `:'Other views refresh in turn. ')+'Click a view or press its number to focus.';
  }
  publishNativeOverlay(shown,rects,selected);
 }
 // A tile frame's state (animated-beta-client.js tileInfo): freshness and label of that player's tile.
 function onFrameState(playerId,info){
  const t=state.tiles.get(playerId);if(!t||!state.active)return;
  t.sequence=++state.sequence;t.frame=info;
  if(info.clock!=null){t.clock=info.clock;t.drawn=true;}
  describe(t,{error:info.error,loading:!info.ready&&!info.error&&info.clock==null,bootText:info.bootText,unavailable:!!info.note&&!info.ready,dead:info.dead,weapon:info.weapon});
 }
 function setActive(on){
  if(!state.root||state.active===on)return;
  state.active=api.active=on;state.root.hidden=!on;state.overlays.hidden=!on;
  state.options.button?.setAttribute('aria-pressed',String(on));state.options.button?.classList.toggle('active',on);
  state.options.stage.classList.toggle('multi-view-active',on);
  if(!on)publishNativeOverlay([],new Map(),null);
  if(on){
   // Opened with nobody inspected (deselected earlier): the gold view is the retained camera target, so make it the
   // selection too; the kill feed, HUD and audio follow the inspected player, not the camera target.
   {const id=state.options.selected();if(id!=null&&inspectedId()==null)state.options.select(id);}
   // Auto stays on across a close: its followed view is the large one again (setAuto), not the even grid.
   state.focused=state.auto.on;for(const t of state.tiles.values()){t.clock=null;t.failures=0;t.frame=null;}
   state.options.enableFirstPerson?.();layout();
   // Tile processes are budgeted from the memory free now (animated-beta-client.js tiles.measure): until the
   // host answers, every other view is drawn in rotation; then the grid lays out again with what it can afford.
   const f=frames();if(f?.measure){const run=++state.measureRun;f.measure().then(()=>{if(state.active&&state.measureRun===run)layout();},()=>{});}
  }else{
   // The director stops with the grid (direct() runs only while it is shown): a replay in progress ends here, which gives
   // the viewer's playback speed back (a close during the slow-motion kill left the film at half speed), and the next open
   // starts from the live program rather than a stale shot or crossing.
   endReplay();state.auto.shot=null;state.auto.prevClock=null;
   // Closing the grid parks the tile processes for a grace period (reopening is instant), then releases them:
   // each holds a decoded replay and a scene of its own.
   const f=window.HaloAnimatedBetaClient?.tiles;if(f?.park)f.park();else{f?.layout(null);f?.release();}
   state.external=new Set();for(const t of state.tiles.values()){t.external=false;t.element.classList.remove('external');}
  }
  state.options.invalidate?.();
 }
 // Host-drawn overlay (native tiles, 11-22): the labels and frames here are DOM above the stage, which the native view window
 // covers. With native tiles they are rendered into small canvases and sent to the host (renderer-overlay) as textured quads at
 // the tiles' stage rects (back-buffer pixels): a frame of four bars (the team colour; gold for the selected view) and the label
 // (number, team dot, name). Sent on layout and selection changes, not per frame; textures are cached by their content.
 const nativeOverlay={textures:new Map(),nextId:1,canvas:null,last:'',retried:false};
 function nativeOverlayActive(){return !!window.HaloAnimatedBetaClient?.tiles?.nativeTiles?.()&&typeof window.MCCDesktop?.native==='function';}
 function overlayTexture(key,draw){
  let t=nativeOverlay.textures.get(key);if(t)return t;
  const c=nativeOverlay.canvas??=document.createElement('canvas'),dpr=Math.min(devicePixelRatio||1,2);
  const size=draw(c,dpr);const data=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
  let bin='';for(let i=0;i<data.length;i+=0x8000)bin+=String.fromCharCode.apply(null,data.subarray(i,Math.min(i+0x8000,data.length)));
  t={id:nativeOverlay.nextId++,w:c.width,h:c.height,cssW:size.w,cssH:size.h,rgba:btoa(bin),sent:false};nativeOverlay.textures.set(key,t);return t;
 }
 function publishNativeOverlay(shown,rects,selected){
  if(!nativeOverlayActive())return;
  const {teamColors}=state.options,dpr=Math.min(devicePixelRatio||1,2),px=v=>Math.round(v*dpr),items=[],textures=[];
  const use=t=>{if(!t.sent){textures.push({id:t.id,version:1,w:t.w,h:t.h,rgba:t.rgba});t.sent=true;}return t.id;};
  for(const p of shown){
   const rect=rects.get(p.id);if(!rect)continue;
   const color=Number.isInteger(p.team)?teamColors[p.team]:null,frameColor=p.id===selected?'#e7bb72':color?`rgb(${color})`:'#ffffff35';
   const solid=use(overlayTexture('solid:'+frameColor,(c,d)=>{c.width=4;c.height=4;const g=c.getContext('2d');g.clearRect(0,0,4,4);g.fillStyle=frameColor;g.fillRect(0,0,4,4);return {w:4,h:4};}));
   const b=p.id===selected?3:2;
   items.push({texture:solid,x:px(rect.left-b),y:px(rect.top-b),w:px(rect.width+2*b),h:px(b)},{texture:solid,x:px(rect.left-b),y:px(rect.top+rect.height),w:px(rect.width+2*b),h:px(b)},
    {texture:solid,x:px(rect.left-b),y:px(rect.top),w:px(b),h:px(rect.height)},{texture:solid,x:px(rect.left+rect.width),y:px(rect.top),w:px(b),h:px(rect.height)});
   const text=`${p.number}  ${p.name}`;
   // The selected view's label is large (bold, a gold edge): the player being watched reads at a glance.
   const big=p.id===selected,k=big?1.75:1;
   const label=overlayTexture('label:'+text+'|'+(color?color.join():'')+'|'+big,(c,d)=>{
    const font=`${big?'600 ':''}${Math.round(13*k*d)}px 'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif`;let g=c.getContext('2d');g.font=font;
    const edge=big?Math.round(4*d):0,tw=Math.ceil(g.measureText(text).width),pad=Math.round(8*k*d),dot=color?Math.round(14*k*d):0;c.width=Math.max(1,tw+pad*2+dot+edge);c.height=Math.round(20*k*d);
    g=c.getContext('2d');g.clearRect(0,0,c.width,c.height);g.fillStyle='#0c1010d8';g.fillRect(0,0,c.width,c.height);let x=pad+edge;
    if(edge){g.fillStyle='#e7bb72';g.fillRect(0,0,edge,c.height);}
    if(color){g.fillStyle=`rgb(${color})`;g.beginPath();g.arc(x+4*k*d,c.height/2,4*k*d,0,Math.PI*2);g.fill();x+=dot;}
    g.font=font;g.fillStyle='#f8f6ef';g.textBaseline='middle';g.fillText(text,x,c.height/2);return {w:c.width/d,h:c.height/d};});
   const lid=use(label);items.push({texture:lid,x:px(rect.left),y:px(rect.top+rect.height-label.cssH),w:label.w,h:label.h});
  }
  // Instant replay banner (auto director): top centre of the selected view.
  {const r=state.auto.replay,rect=r&&rects.get(selected);if(rect){
   const sub=r.name+'  ·  '+r.title;
   const t=overlayTexture('replay:'+sub,(c,d)=>{
    const big=Math.round(20*d),small=Math.round(13*d),pad=Math.round(14*d),fam="'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif";let g=c.getContext('2d');
    g.font='700 '+big+'px '+fam;const w1=g.measureText('INSTANT REPLAY').width;g.font=small+'px '+fam;const w2=g.measureText(sub).width;
    c.width=Math.ceil(Math.max(w1,w2)+pad*2);c.height=Math.round(54*d);g=c.getContext('2d');g.clearRect(0,0,c.width,c.height);
    g.beginPath();g.roundRect(0,0,c.width,c.height,8*d);g.fillStyle='#0c1010e0';g.fill();g.fillStyle='#e7bb72';g.fillRect(0,0,c.width,Math.round(3*d));
    g.textAlign='center';g.textBaseline='middle';g.font='700 '+big+'px '+fam;g.fillStyle='#e7bb72';g.fillText('INSTANT REPLAY',c.width/2,22*d);
    g.font=small+'px '+fam;g.fillStyle='#f8f6ef';g.fillText(sub,c.width/2,41*d);return {w:c.width/d,h:c.height/d};});
   items.push({texture:use(t),x:px(rect.left+rect.width/2-t.cssW/2),y:px(rect.top+12),w:t.w,h:t.h});
  }}
  // The bar (filter chips, hint, Grid, Close) is DOM under the host's window too: drawn at its elements' rects in their styles
  // (multi-view.css), so the grid's controls stay visible; clicks reach the buttons through the host (App.cs native-view-pointer,
  // app.js), which lays out and publishes again. Textures are cached by text, state and size.
  const stageRect=state.options.stage.getBoundingClientRect(),rel=r=>({left:r.left-stageRect.left,top:r.top-stageRect.top,width:r.width,height:r.height});
  const font=(size,d)=>`${Math.round(size*d)}px 'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif`;
  {const r=rel(state.bar.getBoundingClientRect());if(r.width>0&&r.height>0){const bg=use(overlayTexture('solid:#0c1010',(c,d)=>{c.width=4;c.height=4;const g=c.getContext('2d');g.clearRect(0,0,4,4);g.fillStyle='#0c1010';g.fillRect(0,0,4,4);return {w:4,h:4};}));items.push({texture:bg,x:px(r.left),y:px(r.top),w:px(r.width),h:px(r.height)});}}
  for(const b of state.bar.querySelectorAll('.multi-view-chip')){
   if(b.hidden)continue;const r=rel(b.getBoundingClientRect());if(!(r.width>0&&r.height>0))continue;
   const pressed=b.getAttribute('aria-pressed')==='true',dotColor=b.querySelector('.multi-view-dot')?.style.background||'',text=b.textContent.trim();
   const t=overlayTexture('chip:'+text+'|'+pressed+'|'+dotColor+'|'+Math.round(r.width)+'x'+Math.round(r.height),(c,d)=>{
    c.width=Math.max(1,Math.round(r.width*d));c.height=Math.max(1,Math.round(r.height*d));const g=c.getContext('2d');g.clearRect(0,0,c.width,c.height);
    g.beginPath();g.roundRect(.5*d,.5*d,c.width-d,c.height-d,6*d);g.fillStyle=pressed?'#e7bb72':'#111914';g.fill();g.lineWidth=d;g.strokeStyle=pressed?'#e7bb72':'#ffffff35';g.stroke();
    let x=11*d;if(dotColor){g.fillStyle=dotColor;g.beginPath();g.roundRect(x,c.height/2-4.5*d,9*d,9*d,2*d);g.fill();x+=15*d;}
    g.font=font(13,d);g.fillStyle=pressed?'#2a1f08':'#f8f6ef';g.textBaseline='middle';g.fillText(text,x,c.height/2);return {w:r.width,h:r.height};});
   items.push({texture:use(t),x:px(r.left),y:px(r.top),w:t.w,h:t.h});
  }
  if(state.hint?.textContent){const r=rel(state.hint.getBoundingClientRect()),text=state.hint.textContent;if(r.width>0&&r.height>0){
   const t=overlayTexture('hint:'+text+'|'+Math.round(r.width)+'x'+Math.round(r.height),(c,d)=>{c.width=Math.max(1,Math.round(r.width*d));c.height=Math.max(1,Math.round(r.height*d));const g=c.getContext('2d');g.clearRect(0,0,c.width,c.height);g.font=font(12,d);g.fillStyle='#b2beb7';g.textBaseline='middle';g.textAlign='right';g.fillText(text,c.width,c.height/2);return {w:r.width,h:r.height};});
   items.push({texture:use(t),x:px(r.left),y:px(r.top),w:t.w,h:t.h});}}
  const key=JSON.stringify(items);if(key===nativeOverlay.last&&!textures.length)return;nativeOverlay.last=key;
  // With tiles shown the overlay waits on the host for views of this layout; the closing (empty) overlay applies at once.
  window.MCCDesktop.native('renderer-overlay',shown.length?{items,textures,layout:state.layoutSeq}:{items,textures}).then(r=>{
   // A host that lacks a texture (restarted) gets it again, once.
   if(Array.isArray(r?.missing)&&r.missing.length&&!nativeOverlay.retried){nativeOverlay.retried=true;for(const t of nativeOverlay.textures.values())if(r.missing.includes(t.id))t.sent=false;nativeOverlay.last='';publishNativeOverlay(shown,rects,selected);}
   else nativeOverlay.retried=false;
  },()=>{nativeOverlay.last='';});
 }
 // The director's program for the players shown (auto-director.js), rebuilt when the filter or the medal timeline changes
 // (weapon medals arrive with the map's weapon state).
 function directorProgram(){
  const D=window.HaloAutoDirector,{replay,deaths}=state.options;if(!D||!replay)return null;
  const medals=state.options.medals?.()||[],ids=visible().map(p=>p.id),key=ids.join(',')+'|'+medals.length;
  if(state.auto.key!==key||!state.auto.program){
   state.auto.key=key;state.auto.program=D.compile(replay,deaths||[],{players:ids,medals});
   state.auto.program.segments.forEach((s,i)=>{s.index=i;});
  }
  return state.auto.program;
 }
 // Playback speed while a replay's last kill runs in slow motion; the viewer's own speed comes back afterwards.
 function setSpeed(v){if(state.auto.speed==null)state.auto.speed=state.options.speed?.get?.()??1;state.options.speed?.set?.(v);}
 function restoreSpeed(){if(state.auto.speed!=null){state.options.speed?.set?.(state.auto.speed);state.auto.speed=null;}}
 function endReplay(){if(!state.auto.replay)return;state.auto.replay=null;restoreSpeed();}
 function setAuto(on,{quiet=false}={}){
  if(state.auto.on===on)return;
  state.auto.on=on;state.auto.shot=null;state.auto.prevClock=null;endReplay();
  if(on){state.focused=true;direct(state.options.clock?.());}
  if(!quiet)layout();
 }
 function show(seg){
  const changed=seg!==state.auto.shot;state.auto.shot=seg;
  if(inspectedId()!==seg.playerId){state.options.select(seg.playerId);layout();state.options.invalidate?.();}
  else if(changed)layout();
 }
 function startReplay(seg){
  state.auto.replay=seg;state.auto.prevClock=seg.from;
  state.options.seek?.(seg.from);show(seg);
 }
 // Per presented frame (app.js), before the draw: play the program at this tick.
 // Live: the segment holding the clock. Playing across the end of a live segment that closes on a death camera runs
 // that break's replays (a seek back to each), then a seek back to where the film left off. A seek of the viewer's
 // own (outside the replay being shown) drops the replay and follows the live program from there.
 function direct(clock){
  if(!state.active||!state.auto.on||!Number.isFinite(clock))return;
  const D=window.HaloAutoDirector,program=directorProgram();if(!D||!program?.live.length)return;
  const rate=program.rate,prev=state.auto.prevClock;state.auto.prevClock=clock;
  const r=state.auto.replay;
  if(r){
   if(clock<r.from-rate||clock>r.to+1.5*rate){endReplay();layout();}
   else if(clock>=r.to){
    const next=program.segments[r.index+1];
    if(next?.kind==='replay')startReplay(next);
    else{endReplay();state.auto.prevClock=r.resume;state.options.seek?.(r.resume);const seg=D.liveAt(program,r.resume);if(seg)show(seg);layout();}
    return;
   }else{
    if(clock>=r.slowFrom&&clock<r.slowTo)setSpeed(D.constants.SLOW_SPEED);else restoreSpeed();
    show(r);return;
   }
  }
  // Crossing a break by playing (not by seeking): its replays, once per crossing.
  if(prev!=null&&clock>prev&&clock-prev<.5*rate){
   const ended=D.liveAt(program,prev);
   if(ended&&prev<ended.to&&clock>=ended.to){const next=program.segments[ended.index+1];if(next?.kind==='replay'){startReplay(next);return;}}
  }
  const seg=D.liveAt(program,clock);if(seg)show(seg);
 }
 function describe(tile,info){
  const text=info.error?'View failed':info.loading?(info.bootText||'Loading'):info.unavailable?'No recorded view':info.dead?'Dead':'';
  if(tile.status.textContent!==text)tile.status.textContent=text;
  tile.element.classList.toggle('unavailable',!!info.unavailable||!!info.error);
  const weapon=info.weapon&&!info.dead?info.weapon:'';
  if(tile.weapon.textContent!==weapon)tile.weapon.textContent=weapon;
 }
 // Tiles the main frame still draws in rotation: shown, not selected, without a tile frame.
 const rotation=mainId=>{if(mainId!==state.mainId)layout();return visible().filter(p=>p.id!==mainId&&!state.external.has(p.id));};
 const api=window.HaloMultiView={
  active:false,
  attach(options){
   if(state.root)return api;
   state.options=options;build();
   if(options.button)options.button.onclick=()=>setActive(!state.active);
   // Leaving the grid for another view is the page's job (app.js leaveGrid: every path out of first person, and the
   // First Person button itself), not a list of buttons here: hotkeys, Heatmap and Dolly cam change the view without a click.
   return api;
  },
  setActive,
  direct,
  setAuto,
  get autoProgram(){return directorProgram();},
  get autoState(){return {on:state.auto.on,replay:state.auto.replay,shot:state.auto.shot};},
  // The players whose cells the host draws besides the selected one (native tiles): their own kill feed and medals go to the host
  // as page HUD layers of theirs (app.js updateTileHuds, native-page-hud.js).
  tilePlayers(){if(!state.active||!nativeOverlayActive())return [];const selected=state.options.selected();return visible().filter(p=>p.id!==selected).map(p=>p.id);},
  get state(){return {active:state.active,filter:state.filter,focused:state.focused,mainId:state.mainId,tileFrames:frames()?.count()??0,tiles:[...state.tiles.values()].map(t=>({id:t.player.id,name:t.player.name,team:t.player.team,clock:t.clock,sequence:t.sequence,draws:t.draws,failures:t.failures,drawn:t.drawn,shown:t.element.isConnected,external:t.external,frame:t.frame,width:t.canvas.width,height:t.canvas.height}))};},
  // How many tiles the main frame draws in rotation for this selected player (0: it draws its own view only).
  rotationTiles(mainId){return state.active?rotation(mainId).length:0;},
  // The rotation tile to refresh before the selected view is drawn: the one longest without this clock.
  nextTile(mainId,clock){
   if(!state.active)return null;
   let next=null;
   for(const p of rotation(mainId)){
    const t=state.tiles.get(p.id);
    if(t.clock!==clock&&(!next||t.sequence<next.sequence))next=t;
   }
   return next?next.player.id:null;
  },
  // Every rotation tile that does not show this clock, longest-waiting first
  // (the 3D frame draws them after its own view within its tile budget per frame, animated-beta.js).
  pendingTiles(mainId,clock){
   if(!state.active)return [];
   return rotation(mainId).filter(p=>state.tiles.get(p.id).clock!==clock).sort((a,b)=>state.tiles.get(a.id).sequence-state.tiles.get(b.id).sequence).map(p=>p.id);
  },
  // source: the renderer API whose canvases hold this player's picture right now, or null if it was not drawn.
  tileDrawn(id,source,info={}){
   const t=state.tiles.get(id);if(!t||t.external)return;
   t.sequence=++state.sequence;t.draws++;
   if(source){
    const layers=source.surfaceLayers?.()||[],base=layers[0];
    if(base?.width>0&&base.height>0){
     const ratio=Math.min(window.devicePixelRatio||1,2),w=Math.max(1,Math.min(base.width,Math.round(t.element.clientWidth*ratio))),h=Math.max(1,Math.round(w*base.height/base.width));
     if(t.canvas.width!==w||t.canvas.height!==h){t.canvas.width=w;t.canvas.height=h;}
     for(const layer of layers)t.context.drawImage(layer,0,0,w,h);
     t.clock=info.clock;t.failures=0;t.drawn=true;
    }
   }else if(info.unavailable||info.error||++t.failures>30){t.clock=info.clock;t.failures=0;}
   describe(t,info);
  },
  // True while a rotation tile does not show this clock.
  stale(mainId,clock){
   if(!state.active)return false;
   return rotation(mainId).some(p=>state.tiles.get(p.id).clock!==clock);
  }
 };
})();
