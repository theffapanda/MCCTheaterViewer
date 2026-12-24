/* Authored, map-bound notices. Installed DLL 11b3b4/11b480 audience selection.
   Continuous objective progress and native queue lifetimes remain unsupported. */
(function(root){
 'use strict';
 const field=(p,name,max)=>p[name+'.none']===0&&Number.isInteger(p[name])&&p[name]>=0&&p[name]<max?p[name]:null;
 function compile(replay,data=root.HaloNotificationData){
  const binding=data?.maps?.[replay.map.sha256],roster=root.HaloRoster.forReplay(replay),events=[],unsupported=[];
  if(!binding)return {events,unsupported:[{reason:'Authored notification bindings unavailable for map',mapHash:replay.map.sha256}]};
  // Text is posted by the same response handler (MCC 18011B0EC -> 18011B6E8) that the native
  // game-engine event queue dispatches: 0.15 s (2 s for joined/rejoined/pre-game over) after
  // receipt, and a re-sent identifier still waiting in its slot is dropped (HaloMedals.dispatchSchedule).
  const schedule=root.HaloMedals?.dispatchSchedule?.(replay.events,replay.rate?.value||60)??null;
  for(const e of replay.events||[]){
   const p=e.payload;if(e.name!=='game_engine'||!p||p.category===1)continue; // Medal channel remains separate.
   const queued=schedule?schedule.get(e):null;
   if(schedule&&!queued){unsupported.push({key:[e.clock,e.order],sourceBit:e.sourceBit,category:p.category,eventId:p.eventId,reason:'Native queue slot still valid (dropped)'});continue;}
   const recordedKey=[e.clock,e.order],key=queued?.key??recordedKey,rows=binding.rows.filter(r=>r.category===p.category&&r.eventId===p.eventId);
   if(!rows.length){unsupported.push({key:recordedKey,sourceBit:e.sourceBit,category:p.category,eventId:p.eventId,reason:'No authored event rows'});continue;}
   const slots={target:field(p,'field0c',16),cause:field(p,'field10',16),effect:field(p,'field18',16)},teams={cause:field(p,'field14',9),effect:field(p,'field1c',9)};
   const players=roster.playersAt(recordedKey),cause=slots.cause===null?null:roster.atSlot(slots.cause,recordedKey),effect=slots.effect===null?null:roster.atSlot(slots.effect,recordedKey);
   events.push({key,recordedKey,queueDelayTicks:queued?.delay??null,sourceBit:e.sourceBit,category:p.category,eventId:p.eventId,payload:p,rows,slots,teams,players,cause,effect,binding});
  }
  events.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);return {events,unsupported};
 }
 const FLASH_CONTEXT=['self','friend','enemy','neutral'];
 function notice(e,selected){
  const viewer=selected==null?null:e.players.find(p=>p.identifier===selected);
  if(selected!=null&&!viewer)return null;
  if(e.slots.target!==null&&(!viewer||viewer.slot!==e.slots.target))return null;
  // Native searches cause-player, effect-player, cause-team, effect-team, all.
  const matches={0:!!viewer&&viewer.slot===e.slots.cause,2:!!viewer&&viewer.slot===e.slots.effect,
   1:!!viewer&&viewer.team!=null&&viewer.team===e.teams.cause,3:!!viewer&&viewer.team!=null&&viewer.team===e.teams.effect,4:true};
  const present={0:true,1:e.slots.cause!==null,2:e.teams.cause!==null,3:e.slots.effect!==null,4:e.teams.effect!==null};
  const exclusions={0:false,1:matches[0],2:matches[1],3:matches[2],4:matches[3]};
  let row;
  for(const audience of [0,2,1,3,4]){if(!matches[audience])continue;row=e.rows.find(r=>r.audience===audience&&present[r.required]&&!exclusions[r.excluded]);if(row)break;}
  if(!row?.text)return null;
  const tokens={'#cause_player':e.cause?.name,'#effect_player':e.effect?.name,'#cause_team':e.binding.teams[e.teams.cause],'#effect_team':e.binding.teams[e.teams.effect]};
  let unresolved=false;const text=row.text.replace(/#[a-z_]+/g,token=>{const value=tokens[token];if(value==null){unresolved=true;return token;}return value;});
  if(unresolved)return null;
  // Message flash (skin "msg flash self/friend/enemy/neutral", native-kill-feed.js): the response row's authored
  // display context (+0xC: 0 self, 1 friendly, 2 enemy, 3 neutral), which the response handler passes to the
  // message post as its flash type (MCC 18011B84D: movsx r8d, word [row+0xC] -> 1802D3F2C). Native frames of
  // Cyberdyne 6eef7f40 agree: "You killed" / "killed you" self, "Red Team took the lead!" (all audience) and an
  // enemy killing a teammate (effect team audience) enemy. A row without the field falls back to the relation.
  const causeTeam=e.teams.cause??e.cause?.team??null;
  const flash=FLASH_CONTEXT[row.context]??(!viewer?'neutral':viewer.slot===e.slots.cause||viewer.slot===e.slots.effect?'self':causeTeam!=null&&viewer.team!=null?(causeTeam===viewer.team?'friend':'enemy'):'neutral');
  return {key:e.key,recordedKey:e.recordedKey,text,opacity:1,flash,source:'recorded-event/authored-notification',stringId:row.stringId,sourceBit:e.sourceBit,
   category:e.category,eventId:e.eventId,audience:row.audience,priority:row.priority||0,subPriority:row.subPriority||0,
   causePlayerId:e.cause?.identifier??null,effectPlayerId:e.effect?.identifier??null,provenance:e.binding.provenance};
 }
 // compile() sorts events by key, so the notices on screen are one run: those at or before
 // (clock, order) and younger than eight seconds. Find it by binary search instead of scanning
 // the whole film every frame; a list that is not sorted keeps the full scan.
 const sortedLists=new WeakMap();
 function sortedByKey(events){
  let known=sortedLists.get(events);
  if(known?.length!==events.length){
   let sorted=true;for(let i=1;sorted&&i<events.length;i++){const a=events[i-1].key,b=events[i].key;sorted=a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];}
   known={length:events.length,sorted};sortedLists.set(events,known);
  }
  return known.sorted;
 }
 function sample(timeline,selected,clock,order=Infinity,rate=60){
  const events=timeline.events,current=e=>e.key[0]<clock||e.key[0]===clock&&e.key[1]<=order,recent=e=>clock-e.key[0]<8*rate;
  if(!sortedByKey(events))return events.filter(current).filter(recent).map(e=>notice(e,selected)).filter(Boolean);
  let end=0,high=events.length;while(end<high){const middle=(end+high)>>>1;if(current(events[middle]))end=middle+1;else high=middle;}
  let start=end;while(start>0&&recent(events[start-1]))start--;
  return events.slice(start,end).map(e=>notice(e,selected)).filter(Boolean);
 }
 root.HaloNotifications={compile,notice,sample};
})(globalThis);
