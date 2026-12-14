/* Native category-1 game-engine notifications. The recording player's medals are only ever the recorded
   ones; the other players' (absent from the film) are reconstructed from kills, see reconstruct() below. */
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
 function soundCues(timeline){return timeline.events.filter(e=>e.definition.sound).map(e=>({id:e.id,key:e.key,clock:e.key[0]+e.definition.soundDelay*RATE,dispatchClock:e.key[0],event:e.payload,order:e.key[1],audiencePlayerId:e.playerId,soundPath:e.definition.sound,category:'announcer',source:e.reconstructed?'reconstructed-medal':'recorded-medal-event',sourceBit:e.sourceBit}));}
 // ---------------------------------------------------------------------------------------------
 // Reconstructed medals (2026-12-02, user decision). A film holds medal events only for the player
 // who recorded it (the host sends an award to the players it concerns), so every other player's
 // view had none. These are INFERRED from the film's kills and damage events, for the other players
 // only; the recorder's medals stay the recorded ones. Each event carries reconstructed:true and has no
 // payload; its announcer sound is the medal's own, heard from that player's view (soundCues). HaloPrototype.reconstructedMedals=false: off.
 // Rules and their measured fit (91 films, recorders' recorded medals as truth; held-out films with
 // damage names: 344 of 365 reproduced, 5 extra): docs/reconstructed-medals.md.
 //  - kills: HaloPlayback.deaths (killer, not a suicide, not a betrayal in a team game).
 //  - multikill n: a kill within 4 s of the previous one; the chain ends with the killer's death.
 //  - kill spree: every 5th kill since the killer's last death (to 30).
 //  - killjoy: the victim had 5 or more kills since their last death.
 //  - kill from the grave: the killer has no unit and died at least GRAVE_SECONDS before.
 //  - fatal damage = the killer's last body-damaging damage_aftermath on the victim at the death;
 //    its field34.bit6 marks a headshot / a hit from behind. With the map's damage names
 //    (weapon-state.json jpt! names): sniper or beam rifle + bit6 -> sniper kill; laser -> laser kill;
 //    melee -> beat down, + bit6 -> assassination (the hammer's and the sword's own melee award their
 //    beat-down event as well); 5 / 10 kills in a row with a sniper, shotgun or sword -> that spree.
 //  - sticky: a projectile attached to the victim within STICK_SECONDS before and a fatal damage
 //    that is no weapon's (grenades are not in weapon-state.json).
 // Not reconstructed: objective, vehicle, perfection, bulltrue and incineration medals.
 const MULTIKILL_SECONDS=4,STICK_SECONDS=2.5,GRAVE_SECONDS=.5,DEATH_SLACK_TICKS=2,MEDAL_MATCH_TICKS=12;
 function damageNames(weaponState){
  const names=new Map();if(!weaponState?.weapons)return names;
  const walk=o=>{if(!o||typeof o!=='object')return;if(o.group==='jpt!'&&typeof o.name==='string'&&Number.isInteger(o.tagIndex)){names.set(o.tagIndex,o.name);return;}for(const k in o)walk(o[k]);};
  walk(weaponState.weapons);return names;
 }
 function damageClass(name){
  if(!name)return null;const leaf=name.split('\\').pop();
  if(/melee/.test(leaf))return 'melee';
  if(/sniper_rifle|beam_rifle/.test(name))return 'sniper';
  if(/spartan_laser/.test(name))return 'laser';
  if(/shotgun/.test(name))return 'shotgun';
  if(/energy_blade|sword/.test(name))return 'sword';
  return 'other';
 }
 // The recording player's slot: the cause of most recorded medal events (null: the film has none).
 function recorderSlot(replay){
  const n=new Map();let best=null;
  for(const e of replay.events||[]){const p=e.payload;if(e.name==='game_engine'&&p?.category===1&&p['field10.none']===0&&Number.isInteger(p.field10))n.set(p.field10,(n.get(p.field10)||0)+1);}
  for(const [slot,count] of n)if(best===null||count>n.get(best))best=slot;
  return best;
 }
 // deaths: HaloPlayback.deaths(replay). weaponState: the map's weapon-state.json or null (then no weapon
 // medals). includeRecorder: also the recorder's (tests compare those with the recorded ones).
 function reconstruct(replay,deaths,weaponState=null,{includeRecorder=false}={}){
  const rate=replay.rate?.value||RATE,roster=root.HaloRoster.forReplay(replay),names=damageNames(weaponState),named=names.size>0;
  const windowTicks=Math.round(MULTIKILL_SECONDS*rate),stickTicks=Math.round(STICK_SECONDS*rate),graveTicks=Math.round(GRAVE_SECONDS*rate),delay=Math.trunc(Math.fround(rate*Math.fround(.15)));
  const slotOf=new Map((replay.players||[]).map(p=>[p.identifier,p.slot])),idOf=new Map((replay.players||[]).map(p=>[p.slot,p.identifier]));
  const tracksOf=new Map();for(const t of replay.tracks||[])if(t.slot>=0&&Array.isArray(t.start))(tracksOf.get(t.slot)||tracksOf.set(t.slot,[]).get(t.slot)).push(t);
  const teamAt=(slot,tick)=>{let team=null;for(const t of tracksOf.get(slot)||[])if(t.start[0]<=tick&&t.team!=null)team=t.team;return team;};
  const aliveAt=(slot,tick)=>(tracksOf.get(slot)||[]).some(t=>t.start[0]<=tick&&(!Array.isArray(t.end)||t.end[0]>=tick));
  // Damage and attachment events by victim slot.
  const damageOn=new Map(),stuckOn=new Map();
  for(const e of replay.events||[]){
   if(e.name==='damage_aftermath'){const v=e.participants?.[0]?.slot,p=e.payload;if(!Number.isInteger(v)||!p)continue;
    (damageOn.get(v)||damageOn.set(v,[]).get(v)).push({clock:e.clock,attacker:e.participants?.[1]?.slot??null,tag:p.damageDefinition?.tagIndex??null,body:p.damage?.body??0,special:p['field34.bit6']===1});}
   else if(e.name==='projectile_attached'&&e.payload?.attachedToObject===1){const v=e.participants?.[1]?.slot;if(Number.isInteger(v)&&v>=0)(stuckOn.get(v)||stuckOn.set(v,[]).get(v)).push(e.clock);}
  }
  const teams=replay.gameVariant?.teamsEnabled===true;
  const killsBy=new Map(),deathsOf=new Map();
  for(const d of deaths||[]){
   const victim=slotOf.get(d.playerId),tick=d.start?.[0];if(!Number.isInteger(victim)||!Number.isFinite(tick))continue;
   (deathsOf.get(victim)||deathsOf.set(victim,[]).get(victim)).push(tick);
   const killer=d.killer?slotOf.get(d.killer.playerId):null;if(!Number.isInteger(killer)||d.killer.suicide||killer===victim)continue;
   if(teams){const a=teamAt(killer,tick),b=teamAt(victim,tick);if(a!=null&&a===b)continue;}
   const near=(damageOn.get(victim)||[]).filter(x=>Math.abs(x.clock-tick)<=DEATH_SLACK_TICKS),own=near.filter(x=>x.attacker===killer);
   const fatal=own.filter(x=>x.body>0).pop()??own.pop()??null,name=fatal?names.get(fatal.tag)??null:null;
   // A dead killer's damage has no attacker unit (slot -1).
   const stuck=(stuckOn.get(victim)||[]).some(c=>c<=tick&&tick-c<=stickTicks)&&near.some(x=>(x.attacker===killer||x.attacker===-1)&&!names.has(x.tag));
   (killsBy.get(killer)||killsBy.set(killer,[]).get(killer)).push({clock:tick,order:d.start[1],victim,leaf:name?name.split('\\').pop():null,cls:named&&fatal?damageClass(name):null,special:!!fatal?.special,stuck:named&&stuck});
  }
  for(const list of killsBy.values())list.sort((a,b)=>a.clock-b.clock||a.order-b.order);
  for(const list of deathsOf.values())list.sort((a,b)=>a-b);
  const spreeOf=(slot,tick)=>{const died=(deathsOf.get(slot)||[]).filter(t=>t<tick).pop()??-Infinity;return (killsBy.get(slot)||[]).filter(k=>k.clock>died&&k.clock<=tick).length;};
  const byMedal=new Map();for(const [id,definition] of Object.entries(D.definitions)){if(!shownMedal({definition}))continue;const k=definition.medal;if(!byMedal.has(k))byMedal.set(k,{eventId:+id,definition});}
  const own=(eventId,medal)=>D.definitions[eventId]?.medal===medal&&shownMedal({definition:D.definitions[eventId]})?{eventId,definition:D.definitions[eventId]}:byMedal.get(medal);
  const recorder=recorderSlot(replay),events=[];
  for(const [slot,kills] of killsBy){
   if(slot===recorder&&!includeRecorder)continue;
   const playerId=idOf.get(slot),died=deathsOf.get(slot)||[];if(playerId==null)continue;
   let chain=0,last=-Infinity,spree=0,di=0,run={cls:null,n:0},serial=0;
   const award=(k,entry)=>{
    if(!entry)return;const key=[k.clock+delay,2e15+serial++],recordedKey=[k.clock,k.order];
    const cause=roster.atSlot(slot,recordedKey),effect=roster.atSlot(k.victim,recordedKey);
    const text=(entry.definition.text||'').replace(/#cause_player|#effect_player/g,token=>token==='#cause_player'?cause?.name||'':effect?.name||token);
    events.push({text:/#[a-z_]+/.test(text)?null:text,id:'medal:reconstructed:'+slot+':'+k.clock+':'+k.order+':'+entry.definition.medal+':'+serial,key,recordedKey,payload:null,queue:null,playerId,slot,eventId:entry.eventId,sourceBit:null,definition:entry.definition,reconstructed:true});
   };
   for(const k of kills){
    while(di<died.length&&died[di]<k.clock){spree=0;run={cls:null,n:0};chain=0;last=-Infinity;di++;}
    if(di&&!aliveAt(slot,k.clock)&&k.clock-died[di-1]>=graveTicks)award(k,byMedal.get('medal_deadplayer_kill_player'));
    if(k.stuck)award(k,byMedal.get('medal_stickygrenade_kill'));
    chain=k.clock-last<=windowTicks?chain+1:1;last=k.clock;
    if(chain>=2&&chain<=10)award(k,byMedal.get('medal_multikill_'+chain));
    spree++;if(spree%5===0&&spree<=30)award(k,byMedal.get('medal_kill_spree_'+spree));
    if(spreeOf(k.victim,k.clock)>=5)award(k,byMedal.get('medal_player_kill_spreeplayer'));
    if(!k.cls){run={cls:null,n:0};continue;}
    if(k.cls==='melee'){
     const weaponMelee=k.leaf==='crush_melee'?own(64,'medal_bash_kill'):k.leaf==='dash_melee'?own(69,'medal_bash_kill'):null;
     if(k.special)award(k,byMedal.get('medal_bashbehind_kill'));
     if(weaponMelee)award(k,weaponMelee);else if(!k.special)award(k,byMedal.get('medal_bash_kill'));
    }
    if(k.cls==='sniper'&&k.special)award(k,byMedal.get('medal_sniper_kill'));
    if(k.cls==='laser')award(k,byMedal.get('medal_spartanlaser_kill'));
    if(run.cls===k.cls)run.n++;else run={cls:k.cls,n:1};
    if((k.cls==='sniper'||k.cls==='shotgun'||k.cls==='sword')&&(run.n===5||run.n===10))award(k,byMedal.get('medal_'+k.cls+'_'+run.n));
   }
  }
  events.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
  return {events,recorder,named};
 }
 // Puts the reconstruction into a compiled timeline: timeline.recorded keeps the film's own events and
 // timeline.events becomes a NEW array of both (the per-list caches above key on the array). A
 // reconstructed medal that the film recorded for that player (same medal within MEDAL_MATCH_TICKS:
 // a killjoy on the recorder names the other player as its cause) is left out. Call again when the
 // map's weapon-state.json arrives.
 function applyReconstruction(timeline,replay,deaths,weaponState=null){
  timeline.recorded??=timeline.events;
  if(root.HaloPrototype?.reconstructedMedals===false){timeline.events=timeline.recorded;timeline.reconstruction={enabled:false};return timeline;}
  const r=reconstruct(replay,deaths,weaponState);
  const added=r.events.filter(e=>!timeline.recorded.some(o=>o.playerId===e.playerId&&o.definition.medal===e.definition.medal&&Math.abs(o.key[0]-e.key[0])<=MEDAL_MATCH_TICKS));
  timeline.events=timeline.recorded.concat(added).sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
  timeline.reconstruction={enabled:true,recorder:r.recorder,named:r.named,count:added.length};
  return timeline;
 }
 root.HaloMedals={compile,dispatchSchedule,nativeEventCompare,sample,nativeSlots,soundCues,interpolate,hudUnitChanges,shownMedal,reconstruct,applyReconstruction,recorderSlot,originalMedalLimit:ORIGINAL_MEDAL_LIMIT,tickRate:RATE,native:NATIVE};
})(typeof window==='undefined'?globalThis:window);
