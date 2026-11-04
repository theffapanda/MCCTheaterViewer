// Ordered film evidence only. Damage aftermath is not a contact manifold,
// an animation-channel selection, or a per-body impulse.
const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];
const contains=(track,key)=>compare(track.start,key)<=0&&(!track.end||compare(key,track.end)<0);
export function recordedDamageReactions(replay,{start=-Infinity,end=Infinity,order=Infinity}={}){
 const result=[];
 for(const event of replay.events||[]){
  if(event.name!=='damage_aftermath'||event.clock<start||compare([event.clock,event.order],[end,order])>0)continue;
  const damage=event.payload?.damage;if(!damage)continue;
  const key=[event.clock,event.order],recipient=event.participants?.find(p=>p.index===0),source=event.participants?.find(p=>p.index===1);
  if(!recipient?.datum)continue;
  const victims=replay.tracks.filter(t=>t.datum===recipient.datum&&contains(t,key));
  if(victims.length!==1)continue; // Never bind by player slot or proximity.
  const victim=victims[0],sources=source?.datum?replay.tracks.filter(t=>t.datum===source.datum&&contains(t,key)):[];
  result.push({id:`${replay.film?.sha256||'film'}:damage_aftermath:${event.sourceBit??`${event.clock}:${event.order}`}`,
   key,sourceBit:event.sourceBit,recipient:{trackId:victim.id,datum:victim.datum,lifetime:victim.lifetime,playerId:victim.playerId},
   source:sources.length===1?{trackId:sources[0].id,datum:sources[0].datum,lifetime:sources[0].lifetime,playerId:sources[0].playerId}:null,
   damageTagIndex:damage.damageTagIndex??event.payload.damageDefinition?.tagIndex,
   body:damage.body,shield:damage.shield,bodyRaw:damage.bodyRaw,shieldRaw:damage.shieldRaw,forceShieldImpact:damage.forceShieldImpact===true,
   evidence:'recorded-damage-aftermath',rawPayload:event.payload});
 }
 return result.sort((a,b)=>compare(a.key,b.key));
}
export function recordedDeathMotion(track,key){
 // Exact death-transition row only; inherited/stale state must not masquerade
 // as a newly recorded corpse velocity. This is root motion, not a body force.
 if(!track||!contains(track,key))return null;
 const row=(track.motion||[]).find(r=>!r.inherited&&compare(r.key,key)===0);
 if(row?.velocity?.length!==3||!row.velocity.every(Number.isFinite))return null;
 return {key:[...row.key],velocity:[...row.velocity],sourceBit:row.sourceBit,datum:track.datum,lifetime:track.lifetime,source:'replicated-root-velocity'};
}
