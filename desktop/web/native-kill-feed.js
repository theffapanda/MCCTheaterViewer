// Native bitmap glyphs and advances, shared by both replay views.
(function(root){
 'use strict';
 const D=root.HaloNativeHudData;
 const VISIBLE_ROWS=5; // H3EK 1409A9CC7..1409AA071: five notification slots.
 // H3EK ui\chud\globals.chud_globals_definition skins "msg flash self/friend/enemy/neutral" (linear tag
 // colours; the watched unit's skin: default for Spartans, dervish for Elites). A message starts in its
 // flash colour and blends to the message colour in linear light, shown through the sRGB encode
 // (chud-simple.mjs chudDisplayColor). The 0.5 s blend from activation is measured on native frames
 // (Cyberdyne 6eef7f40: the notice activated at tick 2978 stops changing colour at 3008), not traced.
 const FLASH={default:{self:[0,255,34],friend:[0,255,9],enemy:[255,0,0],neutral:[255,255,255]},
  dervish:{self:[13,191,0],friend:[13,191,0],enemy:[255,0,48],neutral:[255,255,255]}},FLASH_SECONDS=.5,MESSAGE_COLOR=[155,220,255];
 const toLinear=v=>(v/=255)<=.04045?v/12.92:((v+.055)/1.055)**2.4,toDisplay=v=>Math.round(255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055));
 // MCC halo3.dll: the slot update stores flash = 1 - min(1, age / ticks(0.5)) at slot +0x20 (1802D487D..48B2), for every
 // message. The renderer 1802F46AC blends skin colour 0x13 + the post's display context (slot +0x24: self, friend, enemy,
 // neutral; there is no flashless message) toward the message colour by it, and passes flash + 1 as the text's glyph
 // scale (1802F47B5 -> 1802F0E04 -> draw string +0x130): 1802F1CDC sizes every glyph quad by it about the quad's own
 // centre, so a new message's letters start at twice their size and settle in 0.5 s (glyphScale below).
 // Display colour of a flashing message at blend progress s (0..1); null once it shows the message colour.
 function flashColor(flash,s,skin='default'){
  const from=(FLASH[skin]||FLASH.default)[flash];if(!from||!(s<1))return null;s=Math.max(0,s);
  return from.map((c,i)=>toDisplay(c/255*(1-s)+toLinear(MESSAGE_COLOR[i])*s));
 }
 // H3EK 14035D84F..14035D87A truncates the rendered glyph bounds; the
 // notification renderer 1409A9F26..1409AA035 centers that rectangle at
 // (row + .5) * message_height. The anchor is not a font baseline.
 // MCC halo3.dll: the measure pass (18020CE44, flag 0x10) accumulates each drawn glyph's ink rectangle in
 // 18020E5F0 as [x, x + w + 1] x [y, y + h + 1] (the + 1 on the far edges is in authored units), glyphs with no
 // ink (clipped width or height <= 0, 18020E412..E41F) add nothing, and 18020CF0E..CF39 truncates the four edges.
 // The kerning table and each text's layout are built once (11-24 profile: rebuilding the kerning map per message per tick
 // was ~9% of the page's time with the multi-view grid's per-tile feeds). Results are shared: callers only read them.
 let kernTable=null,kernSource=null;const geometryCache=new Map();
 function textGeometry(text,scale=1){
  const cacheKey=text+'\u0000'+scale,cached=geometryCache.get(cacheKey);if(cached&&kernSource===D.kerning)return cached;
  if(kernSource!==D.kerning){kernSource=D.kerning;kernTable=new Map(D.kerning.map(k=>[k.FirstCharacter+':'+k.SecondCharacter,k.Offset]));geometryCache.clear();}
  const result=layoutText(text,scale,kernTable);
  if(geometryCache.size>=512)geometryCache.delete(geometryCache.keys().next().value);
  geometryCache.set(cacheKey,result);return result;
 }
 function layoutText(text,scale,kern){
  const baseline=D.ascent/D.fontScale,quads=[];let pen=0,previous=null,missing=0;
  const bounds=[Infinity,Infinity,-Infinity,-Infinity];
  for(const ch of text){const code=ch.codePointAt(0),g=D.glyphs[code]||D.glyphs[63];if(!D.glyphs[code])missing++;
   if(previous!==null)pen+=(kern.get(previous+':'+code)||0)/D.fontScale;
   const unit=1/(g.fontScale||D.fontScale),x=pen+g.originX*unit,y=baseline-g.originY*unit,w=g.w*unit,h=g.h*unit;
   if(w>0&&h>0){bounds[0]=Math.min(bounds[0],x);bounds[1]=Math.min(bounds[1],y);bounds[2]=Math.max(bounds[2],x+w+1);bounds[3]=Math.max(bounds[3],y+h+1);}
   quads.push({g,x,y,w,h});pen+=g.advance*unit;previous=code;
  }
  return {quads,bounds:bounds.every(Number.isFinite)?bounds.map(Math.trunc):[0,0,0,0],scale,missing};
 }
 // H3EK message slots: post 14095F1D0, activation/update 140961860.
 // Five slots; a post takes the first free slot, else the oldest post.
 // Each update activates the highest-index pending slot and pushes every
 // shown message one row down. Rows slide at 1/(0.25 s), displayed as
 // floor(row)+frac^0.5 and capped at count_delta+4. Row count_delta+2 fades
 // out while sliding; lower rows are hidden. Alpha ramps in over 0.15 s
 // (0.2+0.8*sqrt t; scale 0.2+0.8 t), holds 3.5 s, then fades over 1.5 s.
 // The update is assumed to run once per recorded tick.
 // MCC halo3.dll 1802D4560..1802D4881 is the same routine: 5 slots of 0xE8, slide
 // 1/(tps*0.25) (180846BF0), cap count_delta+4 and fade row count_delta+2 (+0x60 of the
 // CHUD layout, 1802D46C9/46EF), intro t = age/ticks(0.15) (180846B80), scale and alpha
 // 0.2 + 0.8 x (t, powf(t,0.5)) (180846BC8/846E00), hold ticks(3.5) (1808471D8), fade
 // tps*1.5 (180846FA8), dead below 1e-4. MCC also reveals only a pending slot whose text
 // resolves (20CF50 at 1802D45E2).
 // resets: keys [tick, order] at which the HUD's unit changes. The per-user CHUD update 1802CF7F8 first
 // builds its target (1802CC530: +8 = the user's player unit, player +0x28, else -1) and
 // 1802D0674 compares it with the stored +0x68; a change runs 1802CF628 -> 1802D4E88, which
 // clears all five slots (+0xC1 = 0) before the message update 1802D44F4 of that frame. So a
 // death or a respawn of the watched player drops every row posted up to that tick.
 function slots(messages,clock,order,rate,countDelta=D.layout.countDelta??0,resets=[]){
  const posted=messages.filter(m=>root.HaloPlayback.beforeOrAt(m.key,clock,order)).sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
  if(!posted.length)return [];
  const ticks=s=>Math.round(s*rate),step=1/(rate*.25),cap=countDelta+4,lastRow=countDelta+2,introTicks=ticks(.15),holdTicks=ticks(3.5);
  const state=Array.from({length:VISIBLE_ROWS},()=>({visible:false,active:false})),out=new Map();
  const cleared=new Set((resets||[]).filter(k=>k[0]>=posted[0].key[0]&&root.HaloPlayback.beforeOrAt(k,clock,order)).map(k=>k[0]));
  let next=0;
  for(let t=posted[0].key[0];t<=clock;t++){
   for(;next<posted.length&&posted[next].key[0]===t;next++){
    let index=state.findIndex(s=>!s.visible);
    if(index<0)index=state.reduce((best,s,i)=>s.postTime<state[best].postTime?i:best,0);
    state[index]={visible:true,active:false,message:posted[next],postTime:t,target:0,row:0};
   }
   if(cleared.has(t)){for(const s of state)s.visible=false;continue;}
   // The highest-index pending slot (no per-tick arrays: this runs per tick of the window, per feed, per presentation).
   let pending=-1;for(let i=state.length-1;i>=0;i--)if(state[i].visible&&!state[i].active){pending=i;break;}
   if(pending>=0){
    for(const s of state)if(s.visible&&s.active)s.target++;
    state[pending].active=true;state[pending].shownTime=t;
   }
   for(const s of state){
    if(!s.visible||!s.active)continue;
    if(s.target>s.row)s.row=Math.min(cap,Math.min(s.target,s.row+step));
    const whole=Math.floor(s.row),frac=s.row-whole,age=t-s.shownTime;
    let alpha=whole===lastRow?1-frac:whole>lastRow?0:1;
    const intro=Math.min(1,age/introTicks);
    alpha*=.2+.8*Math.sqrt(intro);
    alpha*=1-Math.max(0,Math.min(1,(age-holdTicks)/(1.5*rate)));
    s.display=whole+Math.pow(frac,.5);s.alpha=alpha;s.scale=.2+.8*intro;
    if(alpha<.0001)s.visible=false;
   }
  }
  for(const s of state)if(s.visible&&s.active&&s.alpha>0)out.set(s.message,{...s.message,row:s.display,opacity:s.alpha,scale:s.scale,flashProgress:Math.min(1,(clock-s.shownTime)/(FLASH_SECONDS*rate))});
  return [...out.values()].sort((a,b)=>a.row-b.row);
 }
 // Glyph quad scale of a message at flash blend progress s (0..1): 1 + flash, flash = 1 - s.
 function glyphScale(s){return 1+(1-Math.max(0,Math.min(1,s??1)));}
 function layout(width,height){const x=D.layout.anchorX,y=D.layout.height*D.layout.anchorY,p=root.HaloHudProjection.project(x,y,width,height);return {x,y,screenX:p.x,screenY:p.y};}
 function message(death,clock,order,selected){
  const killer=death.killer&&root.HaloPlayback.beforeOrAt(death.killer.knownAt,clock,order)?death.killer:null;
  if(!killer)return death.name+' died'; // attribution absent: do not invent a guardian/fall event.
  const victimSelf=selected===death.playerId,causeSelf=selected===killer.playerId;
  const key=killer.suicide?'gen_suicide_cause_'+(causeSelf?'player':'team'):'gen_kill_'+(victimSelf?'effect_player':causeSelf?'cause_player':'cause_team');
  return D.strings[key].replace(/#cause_player|#effect_player/g,token=>token==='#cause_player'?killer.name:death.name);
 }
 // Keep the focused player's native death notice visible for the whole
 // respawn interval. The ordinary feed is intentionally time-limited, but a
 // long respawn must not make the killer attribution disappear mid-death.
 function deathNotice(entries,death){
  if(!death?.start)return null;
  // The event's recorded key identifies the death; its display key belongs to
  // the later game-engine dispatch. Use the same association in normal playback
  // and the retained death notice so dispatch delay cannot duplicate a kill.
  return entries.find(entry=>(entry.recordedKey??entry.key)?.[0]===death.start[0]&&/^gen_(kill|suicide)/.test(entry.stringId||'')&&(entry.effectPlayerId===death.playerId||/^gen_suicide/.test(entry.stringId)&&entry.causePlayerId===death.playerId))??null;
 }
 function pinDeath(entries,death,clock,order,selected){
  if(!death)return entries;
  const key=death.start;
  const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a[0]===b[0]&&a[1]===b[1];
  const native=deathNotice(entries,death);
  const retained=entries.filter(entry=>!same(entry.key,key)&&(!native||!same(entry.key,native.key))).slice(0,VISIBLE_ROWS-1);
  // The visible feed is newest first, so the focused death stays on its top row.
  return [native?{...native,opacity:1}:{key:[...key],text:message(death,clock,order,selected),opacity:1},...retained];
 }
 // #local_spawn_time (halo3.dll 18014A7B2..A7F9) prints player +0x1AC with "%d". The setter
 // 1800FB774 stores the timer ticks at +0x1A0 and +0x1AC = clamp(trunc(ticks / tps), 0, 1023)
 // (replicated with dirty 0x800, client apply 1802034E0). The per-tick countdown 180199460
 // posts game-engine event 0:20 when ticks == 3, 2 or 1 x tps and 0:21 when ticks == 1, then
 // decrements; so the timer reaches 0 on the tick of the recorded 0:21 event for that player
 // (event field0c == field10 == player slot), and after the update at tick t the HUD value is
 // trunc((zeroTick - t) / tps).
 const RESPAWN_TICK_EVENT='0:21',SPAWN_TIME_MAX=1023;
 const timerZeroCache=new WeakMap();
 function respawnTimerZero(replay,death){
  if(!replay?.events||!death?.start)return null;
  let byReplay=timerZeroCache.get(death);if(byReplay?.replay===replay)return byReplay.zero;
  const zero=findTimerZero(replay,death);timerZeroCache.set(death,{replay,zero});return zero;
 }
 function findTimerZero(replay,death){
  const slot=replay.players?.find(p=>p.identifier===death.playerId)?.slot;if(!Number.isInteger(slot))return null;
  const end=death.respawn?.[0]??Infinity;
  for(const e of replay.events){
   if(e.name!=='game_engine'||e.clock<death.start[0]||e.clock>end)continue;
   const p=e.payload||{};
   if(`${p.category}:${p.eventId}`===RESPAWN_TICK_EVENT&&p.field0c===slot&&p.field10===slot&&!p['field0c.none'])return e.clock;
  }
  return null;
 }
 function respawn(death,clock,order=Infinity,replay=null){
  // A final death has no recorded respawn; show no respawn notice for it.
  if(!death?.respawn||!root.HaloPlayback.beforeOrAt(death.start,clock,order)||root.HaloPlayback.beforeOrAt(death.respawn,clock,order))return null;
  const zero=respawnTimerZero(replay,death),tick=Math.floor(clock),rate=60;
  // Without the recorded 0:21 event the respawn key stands in for the timer's zero tick.
  const seconds=Math.min(SPAWN_TIME_MAX,Math.max(0,Math.trunc(((zero??death.respawn[0])-tick)/rate)));
  return {playerId:death.playerId,seconds,deathKey:death.start,respawnKey:death.respawn,timerZero:zero,source:zero===null?'approximate-respawn-key':'native-derived',
   text:D.strings.state_respawning_soon.replace('#local_spawn_time',String(seconds))};
 }
 // The other state message the frames show: "Welcome!" (state_recently_started). halo3.dll 1800FF054 (player game-engine
 // status): an engine-specific override first (vtable +0x1C0, -1 = none), then a dead player is out of lives (4), sitting
 // out (3) or respawning soon (2), and a living one is "player recently started" (0x13) while game time - the round start
 // (engine globals +0xE11C, stamped on the round-state change; match-ui.js epoch) < 3 x ticks per second (1800FF177..
 // 1800FF19C), else playing / game over. 1800FD418 posts the status's "state responses" message (multiplayer_globals:
 // state_recently_started, ffa and team alike) and the chud state reader 1801D9FB4 drops the playing (5-7, 26-28) ones.
 // Standoff bffc84a3: shown at ticks 60 and 120, gone at 180. The override's CTF / oddball states are not handled here.
 const RECENTLY_STARTED_SECONDS=3;
 function recentlyStarted(roundStart,alive,clock,order=Infinity,rate=60){
  if(!alive||!Array.isArray(roundStart)||!root.HaloPlayback.beforeOrAt(roundStart,clock,order))return null;
  if(Math.max(0,Math.floor(clock)-roundStart[0])>=RECENTLY_STARTED_SECONDS*rate)return null;
  return {status:0x13,roundStart,source:'native-derived',text:D.strings.state_recently_started};
 }
 // Native message rows blend glyph coverage in linear light (1802F3D80 -> 1802F18E8 into the sRGB
 // display RTV, blend mode 3; see slice/chud-pass.js). This parent-page canvas is composited by the
 // browser in display space, which no layer-side value can undo for an unknown background: native
 // stems carry ~4-10% more light than this canvas (stem model, background 0.3-0). Exact parity needs
 // these glyphs recorded into the in-frame CHUD pass ('glyph' commands, linear tint).
 function attach(host,invalidate){
  const canvas=document.createElement('canvas'),accessible=document.createElement('span');
  canvas.setAttribute('aria-hidden','true');accessible.className='kill-feed-text';host.replaceChildren(canvas,accessible);
  const projection=root.HaloHudProjection.create(canvas);
  const image=new Image();let ready=false,latest=null,tinted=null;
  const flashCanvas=document.createElement('canvas'),flashContext=flashCanvas.getContext('2d');
  image.onload=()=>{tinted=document.createElement('canvas');tinted.width=image.width;tinted.height=image.height;const c=tinted.getContext('2d');c.drawImage(image,0,0);c.globalCompositeOperation='source-in';c.fillStyle='#9bdcff';c.fillRect(0,0,image.width,image.height);tinted.chudTint={source:image,color:'#9bdcff'};ready=true;invalidate();};image.src=D.atlas;
  let drawKey=null,drawnSink=null;
  // Native-only 3D view (native-page-hud.js): the notices are recorded as a CHUD layer ('glyph' quads in the authored space,
  // tinted on the run) that the host draws; the projection canvas under the host's window is left alone.
  const sinkLayer={order:40,primitive:'glyph'};
  // The notices' glyph quads into a canvas context or a page HUD recorder (c), the flashing ones tinted on the run with a sink;
  // shared by the page's feed (update) and the multi-view tiles' (updateTile).
  function painter(c,sink){
   let missing=0;const bounds=[Infinity,Infinity,-Infinity,-Infinity];
   function drawText(text,anchorX,anchorY,scale,center=false,rgb=null,glyph=1){
    const geometry=textGeometry(text,scale),b=geometry.bounds;missing+=geometry.missing;
    // Ordinary messages: left/vertical center. State messages: center/top.
    // H3EK 1409AA2AF..1409AA351 uses the latter origin for respawn notices.
    const originX=center?(b[0]+b[2])*.5:b[0],originY=center?b[1]:(b[1]+b[3])*.5;
    // Each quad keeps its centre and takes the glyph scale (1802F1CDC); the text rectangle above is of the unscaled glyphs.
    const quads=geometry.quads.map(q=>{const w=q.w*scale*glyph,h=q.h*scale*glyph;return {g:q.g,x:anchorX+(q.x+q.w*.5-originX)*scale-w*.5,y:anchorY+(q.y+q.h*.5-originY)*scale-h*.5,w,h};});
    for(const q of quads){bounds[0]=Math.min(bounds[0],q.x);bounds[1]=Math.min(bounds[1],q.y);bounds[2]=Math.max(bounds[2],q.x+q.w);bounds[3]=Math.max(bounds[3],q.y+q.h);}
    if(!rgb||sink){const source=rgb?sink.tintProxy(image,'rgb('+rgb.join(',')+')'):tinted;for(const q of quads)c.drawImage(source,q.g.x,q.g.y,q.g.w,q.g.h,q.x,q.y,q.w,q.h);return;}
    // A flashing message is tinted on its own, at the projection canvas's 2 pixels per authored unit.
    const x0=Math.floor(Math.min(...quads.map(q=>q.x))),y0=Math.floor(Math.min(...quads.map(q=>q.y))),x1=Math.ceil(Math.max(...quads.map(q=>q.x+q.w))),y1=Math.ceil(Math.max(...quads.map(q=>q.y+q.h)));
    if(!(x1>x0&&y1>y0))return;
    flashCanvas.width=(x1-x0)*2;flashCanvas.height=(y1-y0)*2;flashContext.setTransform(2,0,0,2,-x0*2,-y0*2);
    for(const q of quads)flashContext.drawImage(image,q.g.x,q.g.y,q.g.w,q.g.h,q.x,q.y,q.w,q.h);
    flashContext.setTransform(1,0,0,1,0,0);flashContext.globalCompositeOperation='source-in';flashContext.fillStyle='rgb('+rgb.join(',')+')';flashContext.fillRect(0,0,flashCanvas.width,flashCanvas.height);
    c.drawImage(flashCanvas,x0,y0,x1-x0,y1-y0);
   }
   return {drawText,bounds,get missing(){return missing;}};
  }
  function update(entries,stage,animated,countdown=null,skin='default'){
   latest=entries;host.hidden=!entries.length&&!countdown;accessible.textContent=entries.map(e=>e.text).concat(countdown?[countdown.text]:[]).join('\n');
   host.dataset.respawn=countdown?JSON.stringify(countdown):'';
   const top=0; // Same full render viewport in map, First Person and Follow Camera.
   const size=root.HaloElementSize?.(stage)??[stage.clientWidth,stage.clientHeight],width=size[0],height=size[1]-top,dpr=Math.min(devicePixelRatio||1,2),L=layout(width,height);
   // Hidden or unchanged notices need no 19 MB canvas texture upload.
   // Include readiness and viewport so asset loading and resize still redraw.
   const key=JSON.stringify([entries,countdown,width,height,dpr,ready,skin]);
   const pageHud=root.HaloNativePageHud,sink=pageHud?.active()?pageHud:null;
   projection.prepare(width,height,dpr);
   if(host.hidden){drawKey=null;if(sink)sink.begin('kill-feed',sinkLayer);return;}
   if(key===drawKey&&sink===drawnSink)return;drawKey=key;drawnSink=sink;
   host.style.top=top+'px';host.style.height=height+'px';
   const c=sink?sink.begin('kill-feed',sinkLayer):projection.begin(width,height,dpr);
   if(!ready){if(!sink)projection.end();return;}
   const paint=painter(c,sink);
   // H3EK 1409A9FE4..1409AA035: y=(row+.5)*message_height, scale=message_scale*intro.
   entries.forEach((entry,index)=>{c.globalAlpha=entry.opacity;paint.drawText(entry.text,L.x,L.y+((entry.row??index)+.5)*D.layout.lineHeight,D.layout.scale*(entry.scale??1),false,entry.flash?flashColor(entry.flash,entry.flashProgress??1,skin):null,glyphScale(entry.flashProgress));
   });
   if(countdown){c.globalAlpha=countdown.opacity??1;paint.drawText(countdown.text,D.layout.width/2,D.layout.height*D.layout.stateAnchorY,D.layout.stateScale,true);}
   if(!sink)projection.end(paint.bounds.every(Number.isFinite)?paint.bounds:undefined);host.dataset.font=D.font;host.dataset.missingGlyphs=String(paint.missing);host.dataset.anchor=JSON.stringify({x:L.screenX,y:top+L.screenY,projection:"native-chud"});
  }
  // A multi-view tile's feed (app.js updateTileHuds, native tiles): that player's notices as a page HUD layer of the player
  // (native-page-hud.js layer groups), drawn by the host in the player's cell; nothing on the page. Redrawn on change, as update().
  const tileKeys=new Map();
  function updateTile(playerId,entries,countdown=null,skin='default'){
   const pageHud=root.HaloNativePageHud,sink=pageHud?.active()?pageHud:null;if(!sink)return;
   const name='kill-feed:'+playerId,layer={...sinkLayer,player:String(playerId)};
   if(!entries.length&&!countdown){if(tileKeys.delete(playerId))sink.begin(name,layer);return;}
   const key=JSON.stringify([entries,countdown,ready,skin]);if(key===tileKeys.get(playerId))return;tileKeys.set(playerId,key);
   const c=sink.begin(name,layer);if(!ready)return;
   const L=layout(1280,720),paint=painter(c,sink);
   entries.forEach((entry,index)=>{c.globalAlpha=entry.opacity;paint.drawText(entry.text,L.x,L.y+((entry.row??index)+.5)*D.layout.lineHeight,D.layout.scale*(entry.scale??1),false,entry.flash?flashColor(entry.flash,entry.flashProgress??1,skin):null,glyphScale(entry.flashProgress));});
   if(countdown){c.globalAlpha=countdown.opacity??1;paint.drawText(countdown.text,D.layout.width/2,D.layout.height*D.layout.stateAnchorY,D.layout.stateScale,true);}
  }
  return {update,updateTile,get ready(){return ready;}};
 }
 function equipmentPickups(replay,selected,clock,order,rate=60){
  const strings=root.HaloEquipmentPickupMessages?.maps?.[replay.map.sha256];if(!strings)return [];
  // Join the recorded pickup's owner and definition; no proximity inference.
  // Retain the feed's existing eight-second replay presentation window.
  // The item pickup poster 1802D4260 prints the item definition's message (+0x10C) with display context 0: flash "self".
  return (replay.equipment?.events||[]).filter(e=>e.kind==='pickup'&&e.owner?.playerId===selected&&root.HaloPlayback.beforeOrAt(e.key,clock,order)&&clock-e.key[0]<8*rate&&strings[e.tagIndex])
   .map(e=>({key:e.key,text:strings[e.tagIndex].text,opacity:1,flash:'self',source:'recorded-pickup/authored-message',stringId:strings[e.tagIndex].stringId}));
 }
 // Weapon pickups. The film records a unit_pickup simulation event (type 9) for the watched
  // unit with the item definition and a pickup type. Checked against native frames of film
  // bffc84a3 (Standoff): type 0 (a new weapon; Needler at tick 1140) prints the item's authored
  // PickedUpMessage and flashes green on entry; type 1 (ammunition from a weapon already held;
  // Battle Rifle at tick 245) prints nothing. Type 3 (equipment, powerups) is equipmentPickups
  // above; type 2 (grenades) and objective weapons have no PickedUpMessage in the table.
  // The poster 1802D4260 passes display context 0, the skin's "msg flash self".
  // The page's render loop asks for the watched player's pickups every page frame; filtering every film event
  // each time (tens of thousands, megamorphic payload shapes) deoptimized 41 times a second and held the page's
  // thread (2026-11-19 trace). The candidate events (type-0 unit_pickup with an authored message) are listed once
  // per film and message table, in film order, which the decoder emits by (clock, order); a frame then scans the
  // eight-second window only. An event list that is not in clock order is scanned whole, as before.
  const pickupIndex=new WeakMap();
  function pickupCandidates(events,strings){
   let entry=pickupIndex.get(events);
   if(entry&&entry.strings===strings)return entry;
   const list=[];let sorted=true,last=-Infinity;
   for(let i=0;i<events.length;i++){const e=events[i];if(e.name!=='unit_pickup'||e.payload?.pickupType!==0||!strings[e.payload.itemDefinition?.tagIndex])continue;if(e.clock<last)sorted=false;last=e.clock;list.push(e);}
   entry={strings,list,sorted};pickupIndex.set(events,entry);return entry;
  }
  function weaponPickups(replay,selected,clock,order,rate=60){
   const strings=root.HaloEquipmentPickupMessages?.maps?.[replay.map.sha256];if(!strings)return [];
   const atOrBefore=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
   const {list,sorted}=pickupCandidates(replay.events||[],strings),span=8*rate,tracks=replay.tracks||[],out=[];
   // First candidate inside the window (clock-e.clock<span); the scan stops past the clock.
   let i=0;if(sorted){let lo=0,hi=list.length;const floor=clock-span;while(lo<hi){const mid=(lo+hi)>>1;if(list[mid].clock<=floor)lo=mid+1;else hi=mid;}i=lo;}
   for(;i<list.length;i++){
    const e=list[i];if(sorted&&e.clock>clock)break;
    const key=[e.clock,e.order];if(!root.HaloPlayback.beforeOrAt(key,clock,order)||!(clock-e.clock<span))continue;
    const datum=e.participants?.[0]?.datum;
    if(!tracks.some(t=>t.playerId===selected&&t.datum===datum&&atOrBefore(t.start,key)&&(!t.end||!atOrBefore(t.end,key))))continue;
    const s=strings[e.payload.itemDefinition.tagIndex];out.push({key,text:s.text,opacity:1,flash:'self',source:'recorded-unit-pickup/authored-message',stringId:s.stringId});
   }
   return out;
  }
 root.HaloNativeKillFeed={attach,layout,textGeometry,message,deathNotice,pinDeath,respawn,respawnTimerZero,recentlyStarted,equipmentPickups,weaponPickups,slots,flashColor,glyphScale,maxVisible:VISIBLE_ROWS};
})(window);
