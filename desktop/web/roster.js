/* Ordered identity lookup. Numeric player slots are reusable addresses, not identities. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HaloRoster=api;})(globalThis,function(){
 'use strict';
 const cache=new WeakMap(),cmp=(a,b)=>a[0]-b[0]||a[1]-b[1];
 function latest(rows,key){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(cmp(rows[m].key,key)<=0)lo=m+1;else hi=m;}return rows[lo-1];}
 function forReplay(replay){
  if(cache.has(replay))return cache.get(replay);
  const slots=new Map(),teams=new Map(),history=replay.roster||[],ordered=history.length>0;
  for(const row of history){
   const rows=slots.get(row.slot)||[],prior=rows.at(-1),key=[row.clock,row.order];
   if(prior&&cmp(prior.key,key)>0)throw Error('Roster history is not ordered');
   const changed=!prior||prior.identifier!==row.identifier||!!prior.leftGame!==!!row.leftGame;
   rows.push({...row,key,epoch:changed?key:prior.epoch});slots.set(row.slot,rows);
  }
  // Compatibility for older static overlays only. Never backfill a future identity
  // when a real ordered roster exists but has not introduced that player yet.
  if(!ordered)for(const p of replay.players||[])slots.set(p.slot,[{...p,key:[-Infinity,-Infinity],epoch:[-Infinity,-Infinity]}]);
  for(const t of [...(replay.tracks||[])].sort((a,b)=>cmp(a.start,b.start))){
   if(t.playerId==null||t.slot<0||t.team==null)continue;
   const rows=teams.get(t.playerId)||[];rows.push({key:t.start,team:t.team});teams.set(t.playerId,rows);
  }
  const views=new Map();
  function atSlot(slot,key){
   const p=latest(slots.get(slot)||[],key);if(!p?.identifier||p.leftGame)return null;
   const team=latest(teams.get(p.identifier)||[],key)?.team??p.team??null;
   // Callers only read the result: keep one object per roster row and team.
   let made=views.get(p);if(!made||made.team!==team)views.set(p,made={...p,name:p.gamertag??p.name,team});
   return made;
  }
  function playersAt(key){return [...slots.keys()].map(slot=>atSlot(slot,key)).filter(Boolean);}
  const result={atSlot,playersAt,byId:(id,key)=>playersAt(key).find(p=>p.identifier===id)||null,ordered};
  cache.set(replay,result);return result;
 }
 return {forReplay};
});
