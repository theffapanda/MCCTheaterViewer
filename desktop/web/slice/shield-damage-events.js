// Visual aftermath is independent of scoreboard accounting/finalization.
// The native apply path 0x84CA0 -> 0x3736D4 accepts every damage definition.
import {damageImpactOffset} from './damage-impact-point.js';
export function shieldDamageEvents(replay){
 const rows=[],seen=new Set();
 const identity=h=>`${h.datum}:${h.key[0]}:${h.key[1]}:${h.sourceBit??''}`;
 const add=h=>{
  if(!h.datum||!Array.isArray(h.key)||h.key.length!==2||!h.key.every(Number.isFinite)||
     !Number.isFinite(h.shield)||h.shield<0||!Number.isFinite(h.body)||h.body<0)return;
  const id=identity(h);if(seen.has(id))return;seen.add(id);rows.push(h);
 };
 for(const event of replay.events||[]){
  if(event.name!=='damage_aftermath')continue;
  const damage=event.payload?.damage,recipient=event.participants?.find(p=>p.index===0);
  if(!damage||!recipient?.datum)continue;
  add({...damage,datum:recipient.datum,key:[event.clock,event.order],sourceBit:event.sourceBit,
   damageTagIndex:damage.damageTagIndex??event.payload.damageDefinition?.tagIndex,
   impactOffset:damageImpactOffset(event),
   provenance:'recorded-damage-aftermath'});
 }
 // Older compact replays may retain only the scoreboard's decoded rows.
 for(const hit of replay.combat?.damageEvents||[])add({...hit,provenance:'recorded-combat-damage'});
 return rows.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
}
