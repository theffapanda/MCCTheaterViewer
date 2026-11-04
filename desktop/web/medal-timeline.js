/* Native category-1 game-engine notifications; no medals inferred from kill counts. */
(function(root){
 'use strict';const D=root.HaloMedalData,RATE=60;
 const before=(key,clock,order)=>key[0]<clock||key[0]===clock&&key[1]<=order;
 // Game-engine event queue (MCC halo3.dll b209d845). A received event (simulation event
 // decode 180094736 -> 18011B184 with queued=1) is stored in slot = its 6-bit identifier
 // (+8, film field08) of a 64 x 0x34 table (+0x14CB8): dropped when that slot is still valid,
 // else time = game time, flags = valid | (long ? 4 : 0); long = category 0 and event
 // 12 (player joined), 25 (rejoined) or 58 (pre-game over), mask 0x400000002001000.
 // The game-engine update 1800FD8C0..FD9C8 dispatches (18011B0EC: text, sound, medal)
 // every valid unplayed slot with now - time >= trunc(tps * 0.15f) (9 at 60 Hz) or
 // trunc(2 * tps) for long ones, in qsort order of 18011B268, then marks it played.
 // Assumption (untraced order): within a tick the film's events are received before the
 // engine update, so an identifier arriving on its predecessor's dispatch tick is dropped.
 const LONG_GENERAL=new Set([12,25,58]);
 function nativeEventCompare(a,b,shortTicks){
  const dt=a.time-b.time,did=a.identifier-b.identifier;
  return Math.abs(dt)>=shortTicks?did:Math.abs(did)>32?dt:did;
 }
 function dispatchSchedule(events,rate=RATE){
  const shortTicks=Math.trunc(Math.fround(rate*Math.fround(.15))),longTicks=Math.trunc(Math.fround(rate*2));
  const queued=(events||[]).filter(e=>e?.name==='game_engine').map(e=>({event:e,key:[e.clock,e.order]})).sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
  const busy=new Map(),out=new Map(),dropped=[];
  for(const q of queued){
   const p=q.event.payload||{},identifier=Number.isInteger(p.field08)?p.field08&63:null;
   if(identifier===null){out.set(q.event,{key:q.key,delay:0,identifier:null,unresolved:'identifier'});continue;}
   if(busy.has(identifier)&&busy.get(identifier)>=q.key[0]){dropped.push({event:q.event,identifier,reason:'slot-valid'});continue;}
   const long=p.category===0&&LONG_GENERAL.has(p.eventId),delay=long?longTicks:shortTicks;
   busy.set(identifier,q.key[0]+delay);
   out.set(q.event,{time:q.key[0],identifier,long,delay,dispatch:q.key[0]+delay});
  }
  // Same-tick batches keep the native comparator order; rank is the dispatch order.
  const batches=new Map();for(const v of out.values())if(v.dispatch!=null)(batches.get(v.dispatch)||batches.set(v.dispatch,[]).get(v.dispatch)).push(v);
  for(const [tick,list]of batches){list.sort((a,b)=>nativeEventCompare(a,b,shortTicks));list.forEach((v,i)=>{v.rank=i;v.key=[tick,1e15+i];});}
  for(const v of out.values())if(!v.key)v.key=[v.time,0];
  return {get:e=>out.get(e)??null,dropped,shortTicks,longTicks};
 }
 function compile(replay){
  const events=[],unsupported=[],seen=new Set(),roster=root.HaloRoster.forReplay(replay),schedule=dispatchSchedule(replay.events,replay.rate?.value||RATE);
  for(const e of replay.events||[]){const p=e.payload;if(e.name!=='game_engine'||p?.category!==1)continue;
   const dispatched=schedule.get(e);if(!dispatched){unsupported.push({key:[e.clock,e.order],eventId:p.eventId,sourceBit:e.sourceBit,reason:'Native queue slot still valid (dropped)'});continue;}
   const definition=D.definitions[p.eventId];if(!definition){unsupported.push({key:[e.clock,e.order],eventId:p.eventId,sourceBit:e.sourceBit,reason:'No validated medal sprite/definition'});continue;}
   // Native event input +0x10 is cause-player; +0x18 is effect-player.
   // Cyberdyne multikill sequence is independently checked against credited kills.
   const recordedKey=[e.clock,e.order],key=dispatched.key,player=p['field10.none']===0&&Number.isInteger(p.field10)?roster.atSlot(p.field10,recordedKey):null;
   if(!player){unsupported.push({key:[e.clock,e.order],eventId:p.eventId,reason:'Recipient absent'});continue;}
   const id='medal:'+e.clock+':'+e.order+':'+(e.sourceBit??'');if(seen.has(id))continue;seen.add(id);
   const effect=p['field18.none']===0?roster.atSlot(p.field18,recordedKey):null;
   const text=(definition.text||'').replace(/#cause_player|#effect_player/g,token=>token==='#cause_player'?player.name||'':effect?.name||token);
   events.push({text: /#[a-z_]+/.test(text)?null:text,id,key,recordedKey,payload:p,queue:{identifier:dispatched.identifier,delayTicks:dispatched.delay,long:!!dispatched.long,unresolved:dispatched.unresolved??null},playerId:player.identifier,slot:player.slot,eventId:p.eventId,sourceBit:e.sourceBit,definition});
  }
  events.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);return {events,unsupported,unitChanges:id=>hudUnitChanges(replay,id)};
 }
 // Keys at which a player's HUD unit changes: the CHUD target 1802CC530 +8 is the player's unit
 // (player +0x28) or -1 without one, i.e. a controlled track (slot >= 0) starting or ending.
 // 1802D0674 resets the user's CHUD state on such a change (1802CF628: byte +0 active = 0 for the
 // four medal slots at +0x1F8C + k*0x24, and 1802D4E88 clears the five message slots).
 const unitChangeCache=new WeakMap();
 function hudUnitChanges(replay,playerId){
  if(!replay||playerId==null)return [];
  let byPlayer=unitChangeCache.get(replay);if(!byPlayer)unitChangeCache.set(replay,byPlayer=new Map());
  if(byPlayer.has(playerId))return byPlayer.get(playerId);
  const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1];
  const lives=(replay.tracks||[]).filter(t=>t.playerId===playerId&&t.slot>=0&&Array.isArray(t.start)).sort((a,b)=>cmp(a.start,b.start));
  const out=[];let unit=null,end=null; // null: no unit (-1), as before the first spawn
  for(const t of lives){
   if(end&&cmp(end,t.start)<0&&unit!==null){out.push([...end]);unit=null;}
   const datum=t.datum??t;if(datum!==unit){out.push([...t.start]);unit=datum;}
   end=Array.isArray(t.end)?t.end:null;
  }
  if(end&&unit!==null)out.push([...end]);
  byPlayer.set(playerId,out);return out;
 }
 // 1802D3F70 adds a medal only per controller preference +0x204 (bl): 2 none; 1 all; 0 only a
 // medal whose CHUD globals "medal names" index (18032E17C: first match in hud_globals[skin])
 // is < 0x3B (1802D4019), i.e. Halo 3's original 59. The MCC host option byte +0x1B4 maps
 // 0/2 -> 2, 1 -> 0, 3 -> 1 (1802F7FA6..F7FDA); the reference recorder selects 1, original
 // (MCCTheaterCapture/native-state-recorder/HostServices.cpp InitializeProfile). definition.spriteIndex is that
 // first index (all 59 definitions match H3EK ui\chud\globals.chud_globals_definition), so
 // headshot (59), assist (60) and needler (61) medals award text and sound but no icon.
 // A definition without an index (synthetic data) is not filtered.
 const ORIGINAL_MEDAL_LIMIT=0x3B;
 const shownMedal=e=>!Number.isInteger(e.definition?.spriteIndex)||e.definition.spriteIndex<ORIGINAL_MEDAL_LIMIT;
 function interpolate(keys,ms){let a=keys[0];for(const b of keys.slice(1)){if(ms<b[0]){const f=Math.max(0,(ms-a[0])/(b[0]-a[0]));return a.slice(1).map((v,i)=>v+(b[i+1]-v)*f);}a=b;}return a.slice(1);}
 // Native medal slots (H3EK halo3_tag_test; user chud state +0x1F8C, 4 slots of 0x24):
 // - add 14095F365..F38C: slot = first inactive else smallest add tick (140961080);
 //   +0 active, +0x10 shown = 0, +4 medal, +8 add tick, +0x14 target = +0x18 position = 0.
 // - per-tick update 140961570: reveal the highest-index pending slot (active, not shown):
 //   every shown slot's target += 1, the slot becomes shown with +0x0C = now. Then for shown
 //   slots: position moves toward target by 1/(tps*0.25) (13CE800), capped at 5 (MP: 4 + 1,
 //   1409616AD..16C2); eased = floor + powf(frac, 0.5) (+0x1C); slot alpha = 1, 1 - frac at
 //   floor 4, 0 beyond (+0x20); lifetime t = (now - shown - ticks(3.5 s)) / ticks(1.5 s)
 //   (141168440, 13CE898), clamped, alpha *= 1 - t; the slot dies below 1e-4 (1409617F8).
 // - draw 1409AA3A1..AA922: x = (eased + 0.5) * medal width, alpha *= medal_animation alpha
 //   at (now - shown) * 1000 / tps ms (1409AA891..AA8DC).
 // MCC halo3.dll 1802D4918 is the same update: 4 slots of 0x24, reveal = last pending slot,
 // step 1/(tps*0.25) (180846BF0), cap 3 + (game mode != 1) + 1, powf(frac, 0.5), hold
 // ticks(3.5) (1808471D8 via 1800F3A88), fade tps*1.5 (180846FA8), dead below 1e-4.
 // The add/update order inside one tick is not traced: an event reveals on its own tick.
 const NATIVE={slots:4,slideSeconds:.25,maxPosition:5,fadePosition:4,holdSeconds:3.5,fadeSeconds:1.5,epsilon:1e-4};
 const secondsToTicks=s=>{const v=s*RATE;return Math.trunc(v+(v>=0?.5:-.5));};
 const STEP=1/(RATE*NATIVE.slideSeconds),HOLD=secondsToTicks(NATIVE.holdSeconds),FADE=NATIVE.fadeSeconds*RATE;
 const emptySlots=()=>Array.from({length:NATIVE.slots},()=>({active:false,shown:false,event:null,added:0,shownAt:0,target:0,position:0,eased:0,alpha:0}));
 // One tick: add this tick's events that precede (clock, order), reveal, slide and fade.
 // A HUD unit change (reset) clears every slot after the adds, before the update.
 // Returns the index of the first event not added.
 function slotTick(slots,events,i,tick,clock,order,reset=false){
  for(;i<events.length&&events[i].key[0]===tick&&before(events[i].key,clock,order);i++){
   let s=slots.findIndex(x=>!x.active);
   if(s<0){s=0;for(let k=1;k<slots.length;k++)if(slots[k].added<slots[s].added)s=k;}
   Object.assign(slots[s],{active:true,shown:false,event:events[i],added:tick,target:0,position:0});
  }
  if(reset){for(const x of slots)x.active=false;return i;}
  let reveal=-1;slots.forEach((x,k)=>{if(x.active&&!x.shown)reveal=k;});
  if(reveal>=0){for(const x of slots)if(x.active&&x.shown)x.target+=1;Object.assign(slots[reveal],{shown:true,shownAt:tick});}
  for(const x of slots){
   if(!x.active||!x.shown)continue;
   if(x.target>x.position)x.position=Math.min(NATIVE.maxPosition,Math.min(x.target,x.position+STEP));
   const floor=Math.floor(x.position),frac=x.position-floor;x.eased=floor+Math.pow(frac,.5);
   const positionAlpha=floor===NATIVE.fadePosition?1-frac:floor>NATIVE.fadePosition?0:1;
   let t=(tick-x.shownAt-HOLD)/FADE;t=Math.min(1,Math.max(0,t));
   x.alpha=(1-t)*positionAlpha;if(NATIVE.epsilon>x.alpha)x.active=false;
  }
  return i;
 }
 // Reset ticks of a key list: every tick before clock, and clock's own tick up to (clock, order).
 const resetTest=(resets,clock,order)=>{const ticks=new Set();for(const k of resets||[])if(before(k,clock,order))ticks.add(k[0]);return tick=>ticks.has(tick);};
 // Every tick from the first preceding event through clock, jumping over idle gaps.
 function replaySlots(events,clock,order,resets=[]){
  const slots=emptySlots(),pending=events.filter(e=>before(e.key,clock,order)),reset=resetTest(resets,clock,order);let i=0,tick=pending.length?pending[0].key[0]:clock;
  while(tick<=clock){
   i=slotTick(slots,pending,i,tick,clock,order,reset(tick));
   const idle=!slots.some(x=>x.active);
   tick=idle&&i<pending.length?Math.max(tick+1,pending[i].key[0]):idle?clock+1:tick+1;
  }
  return slots;
 }
 const sortedByKey=events=>{for(let i=1;i<events.length;i++){const a=events[i-1].key,b=events[i].key;if(!(a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1]))return false;}return true;};
 // Replaying from a player's first medal every frame grows with film time. For a key-sorted list
 // (compile() order) the slots after every tick before clock do not depend on order, so they are
 // kept per list and advanced as playback moves forward; only the clock's own tick is applied to
 // a copy. A seek before the kept state starts again from the first event; unsorted lists replay.
 const slotRuns=new WeakMap(),NO_RESETS=Object.freeze([]);
 function nativeSlots(events,clock,order=Infinity,resets=NO_RESETS){
  let run=slotRuns.get(events);
  if(!run||run.length!==events.length||run.resets!==resets){run={length:events.length,resets,sorted:sortedByKey(events),slots:null};slotRuns.set(events,run);}
  if(!run.sorted)return replaySlots(events,clock,order,resets);
  if(!run.slots||run.last>=clock)Object.assign(run,{slots:emptySlots(),i:0,tick:events.length?events[0].key[0]:Infinity,last:-Infinity});
  // Ticks before clock take every reset of their tick; an idle jump skips only slot-less ticks.
  const reset=resetTest(resets,clock,order);
  while(run.tick<clock){
   const tick=run.tick;run.i=slotTick(run.slots,events,run.i,tick,clock,order,reset(tick));run.last=tick;
   const idle=!run.slots.some(x=>x.active);
   run.tick=idle?run.i<events.length?Math.max(tick+1,events[run.i].key[0]):Infinity:tick+1;
  }
  const slots=run.slots.map(x=>({...x}));
  if(run.tick===clock)slotTick(slots,events,run.i,clock,clock,order,reset(clock));
  return slots;
 }
 // Each player's medals in timeline order, filtered once per compiled list.
 const playerLists=new WeakMap();
 function playerEvents(timeline,playerId){
  let lists=playerLists.get(timeline.events);
  if(!lists||lists.length!==timeline.events.length){lists={length:timeline.events.length,players:new Map()};playerLists.set(timeline.events,lists);}
  let events=lists.players.get(playerId);
  if(!events){events=timeline.events.filter(e=>e.playerId===playerId&&shownMedal(e));lists.players.set(playerId,events);}
  return events;
 }
 function sample(timeline,playerId,clock,order=Infinity){
  const events=playerEvents(timeline,playerId),resets=timeline.unitChanges?.(playerId)??NO_RESETS;
  return nativeSlots(events,Math.floor(clock),order,resets).filter(x=>x.active&&x.shown).sort((a,b)=>a.eased-b.eased).map(x=>{
   const ticks=Math.floor(clock)-x.shownAt,ms=ticks*1000/RATE;
   return {...x.event,ageTicks:ticks,position:x.eased,scale:interpolate(D.animation.scale,ms),rotation:interpolate(D.animation.rotation,ms)[0],alpha:interpolate(D.animation.alpha,ms)[0]*x.alpha};
  });
 }
 // Audio manager can schedule these by replay key using existing map sound assets.
 // Sampling this list never itself triggers sound on pause, seek or selection.
 function soundCues(timeline){return timeline.events.filter(e=>e.definition.sound).map(e=>({id:e.id,key:e.key,clock:e.key[0]+e.definition.soundDelay*RATE,dispatchClock:e.key[0],event:e.payload,order:e.key[1],audiencePlayerId:e.playerId,soundPath:e.definition.sound,category:'announcer',source:'recorded-medal-event',sourceBit:e.sourceBit}));}
 root.HaloMedals={compile,dispatchSchedule,nativeEventCompare,sample,nativeSlots,soundCues,interpolate,hudUnitChanges,shownMedal,originalMedalLimit:ORIGINAL_MEDAL_LIMIT,tickRate:RATE,native:NATIVE};
})(typeof window==='undefined'?globalThis:window);
