// Auto director: a broadcast-style program over the film for the multi-view grid.
//
// Follow a life: the camera picks a player and stays with them until they die (plus a short death camera), then
// picks the next player by what their current life holds ahead (the film is decoded, so the director looks ahead):
// kills to come, how soon, fights, and whether they just killed the player we were watching (the camera "follows the
// bullet"). The one exception to staying: a life that goes quiet for IDLE_S with action elsewhere.
//
// Instant replays: a big moment by a player the camera was not on (a multi-kill, a sniper double, a sticky, a kill
// from the grave, a spree milestone; scored from the medal timeline, recorded and reconstructed) is queued and shown
// at the next break, after the followed player's death camera: the film jumps back to the moment, shows it from that
// player's view with the last kill in slow motion, then returns to exactly where it left off. Nothing live is missed.
//
// compile() returns the program: segments in viewing order, {kind:'live'|'replay', from, to, playerId, ...}; live
// segments tile the film's time, replays sit between them and point back in time. multi-view.js plays it.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HaloAutoDirector=api;})(globalThis,function(){
 'use strict';
 const C={
  DEATH_CAM_S:2,        // stay on the dead player this long before cutting
  IDLE_S:40,            // a followed life this long without damage or kills may be left for action elsewhere
  LOOKAHEAD_S:30,       // kills this far ahead in a life count fully when picking whom to follow
  CHAIN_S:4,            // multi-kill window (as the medals)
  SHORT_LIFE_S:6,       // a life ending this soon without a kill is a poor pick
  KILLER_BONUS:6,       // prefer the killer of the player just watched
  REPLAY_MIN:6,         // highlight score needed for a replay
  REPLAY_LEAD_S:3.5,    // replay starts this long before the first kill of the moment
  REPLAY_TAIL_S:1.5,    // and ends this long after the last
  SLOW_LEAD_S:1,        // slow motion from this long before the last kill
  SLOW_TAIL_S:.75,      // to this long after it
  SLOW_SPEED:.5,
  REPLAYS_PER_BREAK:2,
  REPLAY_STALE_S:120,   // a queued moment older than this at the break is dropped
 };
 // Highlight weights by medal. Sums over a moment (one player's medals within CHAIN_S of each other).
 const WEIGHT={medal_multikill_2:3,medal_multikill_3:6,medal_multikill_4:9,medal_multikill_5:12,medal_sniper_kill:2.5,medal_headshot_kill:1,
  medal_stickygrenade_kill:3,medal_deadplayer_kill_player:5,medal_player_kill_spreeplayer:2.5,medal_kill_spree_5:1.5,medal_kill_spree_10:5,
  medal_spartanlaser_kill:2,medal_bashbehind_kill:2,medal_sniper_5:4,medal_sniper_10:6,medal_shotgun_5:3,medal_sword_5:3,medal_splatter_5:3,
  medal_vehicle_hijack:3,medal_aircraft_hijack:5,medal_comeback_kill:1,medal_last_strike:2,medal_ctf_flag_captured:5,medal_assault_bomb_planted:5,
  medal_perfection:8,medal_steaktacular:6,medal_triple_double:6,medal_shotgun_kill_sword:3};
 const weightOf=m=>WEIGHT[m]??(/^medal_multikill_\d+/.test(m)?15:/^medal_kill_spree_\d+/.test(m)?8:0);
 const TITLE={medal_multikill_2:'Double kill',medal_multikill_3:'Triple kill',medal_multikill_4:'Overkill',medal_multikill_5:'Killtacular',medal_multikill_6:'Killtrocity',
  medal_multikill_7:'Killimanjaro',medal_multikill_8:'Killtastrophe',medal_multikill_9:'Killpocalypse',medal_multikill_10:'Killionaire',medal_sniper_kill:'Sniper',
  medal_stickygrenade_kill:'Stick',medal_deadplayer_kill_player:'Kill from the grave',medal_player_kill_spreeplayer:'Killjoy',medal_spartanlaser_kill:'Laser',
  medal_bashbehind_kill:'Assassination',medal_vehicle_hijack:'Hijack',medal_aircraft_hijack:'Skyjack',medal_ctf_flag_captured:'Flag capture',medal_assault_bomb_planted:'Bomb planted',
  medal_perfection:'Perfection',medal_steaktacular:'Steaktacular',medal_shotgun_kill_sword:'Sword denied',medal_last_strike:'Last strike'};
 const spreeTitle=m=>{const s=/^medal_(kill|sniper|shotgun|sword|splatter)_?spree_?(\d+)$|^medal_(sniper|shotgun|sword|splatter)_(\d+)$/.exec(m);return s?(s[1]?`${s[2]}-kill spree`:`${s[3][0].toUpperCase()+s[3].slice(1)} spree`):null;};
 function title(medals){
  const names=[...new Set(medals.map(m=>m.medal))].sort((a,b)=>weightOf(b)-weightOf(a));
  const multi=names.find(n=>/^medal_multikill_/.test(n)),parts=[];
  if(multi)parts.push(TITLE[multi]);
  for(const n of names){if(/^medal_multikill_/.test(n)||parts.length>=2)continue;const t=TITLE[n]??spreeTitle(n);if(t&&weightOf(n)>=2)parts.push(t);}
  return parts.join(' + ')||'Highlight';
 }
 function teamAtFn(replay){
  const tracks=new Map();for(const t of replay.tracks||[])if(t.slot>=0&&Array.isArray(t.start))(tracks.get(t.playerId)||tracks.set(t.playerId,[]).get(t.playerId)).push(t);
  return (id,tick)=>{let team=null;for(const t of tracks.get(id)||[])if(t.start[0]<=tick&&Number.isInteger(t.team)&&t.team>=0)team=t.team;return team;};
 }
 // compile(replay, deaths, {players, medals}): players = identifiers that may be shown (default: every recorded
 // player); medals = medal timeline events ({playerId, key, definition:{medal}}), recorded and reconstructed.
 function compile(replay,deaths,{players=null,medals=[]}={}){
  const rate=replay.rate?.value||60,first=replay.firstClock??0,last=replay.lastClock??first,S=s=>s*rate;
  const recorded=[...new Set((replay.tracks||[]).filter(t=>t.slot>=0).map(t=>t.playerId))];
  const ids=(players||recorded).filter(id=>recorded.includes(id));
  const names=new Map((replay.players||[]).map(p=>[p.identifier,p.gamertag||'Player']));
  if(!ids.length||!(last>first))return {segments:[],live:[],highlights:[],rate};
  const shown=new Set(ids),teams=replay.gameVariant?.teamsEnabled!==false,teamAt=teamAtFn(replay);
  // Lives: [born, death) per player; death camera and respawn from HaloPlayback.deaths.
  const lives=new Map(ids.map(id=>[id,[]]));
  const deathsOf=new Map(ids.map(id=>[id,[]]));
  for(const d of deaths||[])if(shown.has(d.playerId)&&Number.isFinite(d.start?.[0]))deathsOf.get(d.playerId).push(d);
  for(const id of ids){
   const starts=(replay.tracks||[]).filter(t=>t.slot>=0&&t.playerId===id&&Array.isArray(t.start)).map(t=>t.start[0]);
   let born=starts.length?Math.min(...starts):Infinity;
   const list=deathsOf.get(id).sort((a,b)=>a.start[0]-b.start[0]);
   for(const d of list){if(d.start[0]>=born)lives.get(id).push({from:born,to:d.start[0],death:d});born=d.respawn?d.respawn[0]:Infinity;}
   if(born<=last)lives.get(id).push({from:born,to:last,death:null});
  }
  const lifeAt=(id,t)=>lives.get(id).find(l=>l.from<=t&&t<l.to)||null;
  // Kills (not suicides or betrayals) and activity (kills, damage dealt and taken) per player.
  const kills=new Map(ids.map(id=>[id,[]])),activity=new Map(ids.map(id=>[id,[]]));
  for(const d of deaths||[]){
   const k=d.killer,t=d.start?.[0];if(!k||k.suicide||k.playerId===d.playerId||!shown.has(k.playerId)||!Number.isFinite(t))continue;
   if(teams){const a=teamAt(k.playerId,t),b=teamAt(d.playerId,t);if(a!=null&&a===b)continue;}
   kills.get(k.playerId).push({tick:t,victim:d.playerId});activity.get(k.playerId).push(t);
  }
  const damage=new Map(ids.map(id=>[id,[]]));
  for(const h of replay.combat?.damageEvents||[]){
   const t=h.key?.[0];if(!Number.isFinite(t))continue;
   if(shown.has(h.attacker)&&h.attacker!==h.victim){activity.get(h.attacker).push(t);damage.get(h.attacker).push(t);}
   if(shown.has(h.victim))activity.get(h.victim).push(t);
  }
  for(const m of [kills,activity,damage])for(const list of m.values())list.sort((a,b)=>(a.tick??a)-(b.tick??b));
  // How good following `id` from t looks: kills ahead in this life (sooner counts more, chains more), fights soon.
  function outlook(id,t,cameFrom){
   const life=lifeAt(id,t);if(!life)return -Infinity;
   let score=0,chain=0,lastKill=-Infinity,count=0;
   for(const k of kills.get(id)){
    if(k.tick<=t-S(C.CHAIN_S)){continue;}
    if(k.tick>life.to)break;
    chain=k.tick-lastKill<=S(C.CHAIN_S)?chain+1:1;lastKill=k.tick;
    if(k.tick<t)continue;count++;
    score+=(4+3*(chain-1))*Math.exp(-(k.tick-t)/S(C.LOOKAHEAD_S));
   }
   for(const d of damage.get(id)){if(d<t)continue;if(d>t+S(15)||d>life.to)break;score+=.15;}
   // A long life to come is a calm place to rest.
   score+=Math.min(2,(life.to-t)/S(60));
   if(!count&&life.to-t<S(C.SHORT_LIFE_S))score-=5;
   if(cameFrom?.killer===id)score+=C.KILLER_BONUS;
   return score;
  }
  function idleCut(id,from,to){
   let prev=from;
   for(const a of activity.get(id)){if(a<from)continue;if(a>to)break;if(a-prev>S(C.IDLE_S))return prev+S(C.IDLE_S);prev=a;}
   return to-prev>S(C.IDLE_S)?prev+S(C.IDLE_S):null;
  }
  // Live program.
  const live=[];let t=first,cameFrom=null,current=null;
  while(t<last){
   let best=null,bestScore=-Infinity;
   for(const id of ids){const s=outlook(id,t,cameFrom)+(id===current?.5:0);if(s>bestScore){bestScore=s;best=id;}}
   if(best==null||bestScore===-Infinity){
    // Nobody alive: hold on the previous view until the next spawn.
    const next=Math.min(...ids.map(id=>lives.get(id).find(l=>l.from>t)?.from??Infinity));
    const until=Number.isFinite(next)?Math.min(last,next):last;
    if(live.length)live.at(-1).to=until;else live.push({kind:'live',from:t,to:until,playerId:ids[0],name:names.get(ids[0]),reason:'Before the first spawn',ended:'end'});
    t=until;continue;
   }
   const life=lifeAt(best,t),deathEnd=life.death?Math.min(last,life.to+S(C.DEATH_CAM_S)):last;
   let end=deathEnd,reason=cameFrom?.killer===best?'Followed the killer':'Most action ahead',idle=false;
   const cut=idleCut(best,t,life.to);
   if(cut!=null&&cut<life.to-S(5)){
    // Leave a quiet life only for someone with action ahead.
    const other=ids.filter(id=>id!==best).map(id=>outlook(id,cut,null)).reduce((a,b)=>Math.max(a,b),-Infinity);
    if(other>3){end=cut;idle=true;}
   }
   const prev=live.at(-1);
   const ended=idle?'idle':life.death?'death':'end';
   if(prev&&prev.playerId===best&&prev.to===t){prev.to=end;prev.ended=ended;if(prev.reason==='Before the first spawn')prev.reason=reason;}
   else if(prev&&prev.reason==='Before the first spawn'){prev.playerId=best;prev.name=names.get(best);prev.reason=reason;prev.to=end;prev.ended=ended;}
   else live.push({kind:'live',from:t,to:end,playerId:best,name:names.get(best),reason,ended});
   current=best;
   cameFrom=idle?null:{victim:best,killer:life.death?.killer&&!life.death.killer.suicide?life.death.killer.playerId:null};
   t=Math.max(end,t+1);
  }
  // Highlights: one player's scored medals within CHAIN_S of each other.
  const byPlayer=new Map();
  for(const e of medals||[]){const m=e.definition?.medal,tick=e.recordedKey?.[0]??e.key?.[0];if(!m||!shown.has(e.playerId)||!Number.isFinite(tick))continue;(byPlayer.get(e.playerId)||byPlayer.set(e.playerId,[]).get(e.playerId)).push({medal:m,tick});}
  const highlights=[];
  for(const [id,list] of byPlayer){
   list.sort((a,b)=>a.tick-b.tick);let group=null;
   const close=()=>{if(!group)return;const score=group.medals.reduce((s,m)=>s+weightOf(m.medal),0);
    if(score>=C.REPLAY_MIN){
     const killTicks=kills.get(id).filter(k=>k.tick>=group.from-S(C.CHAIN_S)&&k.tick<=group.to+S(.5)).map(k=>k.tick);
     const firstKill=killTicks.length?Math.min(...killTicks):group.from,lastKill=killTicks.length?Math.max(...killTicks):group.to;
     highlights.push({playerId:id,name:names.get(id),score,title:title(group.medals),firstKill,lastKill,from:Math.max(first,firstKill-S(C.REPLAY_LEAD_S)),to:Math.min(last,lastKill+S(C.REPLAY_TAIL_S)),
      slowFrom:lastKill-S(C.SLOW_LEAD_S),slowTo:lastKill+S(C.SLOW_TAIL_S)});
    }group=null;};
   for(const m of list){if(group&&m.tick-group.to<=S(C.CHAIN_S)){group.medals.push(m);group.to=m.tick;}else{close();group={from:m.tick,to:m.tick,medals:[m]};}}
   close();
  }
  highlights.sort((a,b)=>a.lastKill-b.lastKill);
  // Seen live: the camera was on that player for the moment's kills.
  const liveAt=tick=>{let lo=0,hi=live.length-1;while(lo<hi){const mid=(lo+hi+1)>>1;if(live[mid].from<=tick)lo=mid;else hi=mid-1;}return live[lo];};
  for(const h of highlights)h.seen=liveAt(h.firstKill)?.playerId===h.playerId&&liveAt(h.lastKill)?.playerId===h.playerId;
  // Breaks: the end of each live segment that closes on a death camera. Queue unseen highlights; show the best few.
  const segments=[];let queue=[],hi=0;
  for(let i=0;i<live.length;i++){
   const seg=live[i];segments.push(seg);
   while(hi<highlights.length&&highlights[hi].to<=seg.to){if(!highlights[hi].seen)queue.push(highlights[hi]);hi++;}
   const died=seg.ended==='death'&&i<live.length-1;
   if(!died||!queue.length)continue;
   queue=queue.filter(h=>seg.to-h.lastKill<=S(C.REPLAY_STALE_S));
   const shownNow=[...queue].sort((a,b)=>b.score-a.score).slice(0,C.REPLAYS_PER_BREAK).sort((a,b)=>a.from-b.from);
   for(const h of shownNow){segments.push({kind:'replay',from:h.from,to:h.to,playerId:h.playerId,name:h.name,title:h.title,score:h.score,slowFrom:h.slowFrom,slowTo:h.slowTo,resume:seg.to});h.replayed=true;}
   queue=[];
  }
  return {segments,live,highlights,rate};
 }
 // The live segment at a film tick (binary search), or null.
 function liveAt(program,tick){
  const live=program?.live||[];if(!live.length)return null;
  let lo=0,hi=live.length-1;if(tick<live[0].from)return live[0];
  while(lo<hi){const mid=(lo+hi+1)>>1;if(live[mid].from<=tick)lo=mid;else hi=mid-1;}
  return live[lo];
 }
 return {compile,liveAt,constants:C};
});
