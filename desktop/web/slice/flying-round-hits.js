// Where a rebuilt flying round (LocalProjectiles) ends. A barrel with prediction Continuous or Instant is fired and collided by
// every machine itself, so the film holds no impact event for its rounds: 2 films (Assembly) list impact events 5 / 6 only for
// rocket, flak_bolt, flamethrower_stream and the charged plasma bolt (prediction None), none for 1,900 assault rifle, spiker and
// plasma rounds.
//  - On a unit: the host's damage_aftermath names the attacker, the projectile's damage, the victim and the impact point
//    (victim origin + offset, damage-impact-point.js). Measured against MCC's own projectiles (Assembly 15508-15580, plasma):
//    that point lies 0.03-0.17 wu from the round's last position, and the round ends within 3 ticks of the event.
//  - On the map: the round's own path against the map collision (native-map-shot-hits.js).
// Not known from the film: the error cone draw, rounds that meet a unit or object without damaging a player's unit.
// Pure: results are a function of the film, so a seek rebuilds them exactly.
import {damageImpactOffset} from './damage-impact-point.js';

export const ROUND_GRAVITY=4.17;
// How far ahead of the eye a round is created, for its arrival tick only: after its first step MCC's assault rifle bullets stand
// 1.67-1.72 wu from the eye at 1.335 wu per step (Assembly 7349-7367), plasma bolts and spikes 0.25-0.46 wu plus one step. A wall
// 1.68 wu away is hit in the shot's own tick, one 1.80 wu away in the next.
const START_DEPTH=.35;
export const startDepthTicks=barrel=>START_DEPTH/barrel.initialVelocity*60;
// Whole ticks from the firing tick to the tick in which an instantaneous round (projectile flag 5) reaches a surface this far from
// the eye. It is not a ray without travel time: an update in the creation tick covers two ticks' worth (0x180385990: step time x
// tick rate / 30), and the round has two of them there (the barrel's, 0x180386A5C, and the object's own); then one step per tick.
// Measured in MCC: battle rifle rounds are 12.4 wu from the eye in the firing tick and move 3.00 wu per tick after it (180 wu/s;
// Last Resort 16672-17436, Heretic 4526-4590). Shotgun, mauler, laser and sentinel beam cover their whole range in the firing tick.
export function instantRoundTicks(barrel,distance){
 const step=barrel?.initialVelocity/60;if(!(step>0)||!Number.isFinite(step)||!(distance>0))return 0;
 return Math.max(0,Math.ceil((distance-START_DEPTH)/step-4-1e-6));
}
const finite3=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
// Closest the pre-spread path may pass the recorded point, and how far the arrival may lie from the event.
const POINT_TOLERANCE=1.2,TICK_TOLERANCE=8,ORIGIN_MAXIMUM_AGE_TICKS=4;
export const roundCollidesLocally=barrel=>!!barrel&&!barrel.instantaneous&&(barrel.predictionType==='Continuous'||barrel.predictionType==='Instant');

// The impact point of a damage_aftermath on its victim's track, or null.
export function damageEventPoint(event,track){
 const offset=damageImpactOffset(event)?.offset;if(!offset)return null;
 let row=null;for(const r of track?.positions||[]){if(r[0]>event.clock||r[0]===event.clock&&r[1]>event.order)break;row=r;}
 return row&&event.clock-row[0]<=ORIGIN_MAXIMUM_AGE_TICKS?[row[3]+offset[0],row[4]+offset[1],row[5]+offset[2]]:null;
}
// rounds: LocalProjectiles entries {key, track, barrel, input}; pathOf(round) -> {origin, direction} | null.
// vehicles (optional): the film's vehicle lives; a round whose damage reached one ends there too, its hit.track is null.
// Returns Map(round -> {victim (datum), track, point, event}).
export function matchRoundUnitHits({rounds,events,tracks,damageOf,pathOf,vehicles=null}){
 const vehicleRows=new Map();
 // A vehicle life in the shape of a track: rows [clock, order, , x, y, z].
 const vehicleAt=(datum,clock)=>{const v=(vehicles||[]).find(v=>v.datum===datum&&v.start[0]<=clock&&(!v.end||v.end[0]>=clock));if(!v)return null;
  let life=vehicleRows.get(v);if(!life)vehicleRows.set(v,life={vehicle:true,positions:(v.states||[]).filter(s=>s.position&&!s.position.saturated).map(s=>[s.key[0],s.key[1],0,...s.position.xyz])});return life;};
 const hits=new Map(),byShooter=new Map(),byDatum=new Map();
 for(const t of tracks||[]){let l=byDatum.get(t.datum);if(!l)byDatum.set(t.datum,l=[]);l.push(t);}
 for(const round of rounds||[]){const damage=damageOf(round);if(!Number.isInteger(damage))continue;
  const key=round.track?.datum+':'+damage;let l=byShooter.get(key);if(!l)byShooter.set(key,l=[]);l.push(round);}
 for(const l of byShooter.values())l.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 for(const event of events||[]){
  if(event.name!=='damage_aftermath')continue;
  const list=byShooter.get(event.participants?.[1]?.datum+':'+event.payload?.damageDefinition?.tagIndex);if(!list)continue;
  const victim=event.participants?.[0]?.datum,target=(byDatum.get(victim)||[]).find(t=>t.start[0]<=event.clock&&(!t.end||t.end[0]>=event.clock))??vehicleAt(victim,event.clock);
  const point=target&&damageEventPoint(event,target);if(!point)continue;
  let best=null,score=Infinity;
  for(const round of list){
   if(round.key[0]>event.clock+TICK_TOLERANCE)break;if(hits.has(round))continue;
   const b=round.barrel;if((event.clock-round.key[0]-TICK_TOLERANCE)/60*Math.min(b.initialVelocity,b.finalVelocity||b.initialVelocity)>(b.maximumRange>0?b.maximumRange:100))continue;
   const path=pathOf(round);if(!path)continue;
   const d=point.map((x,i)=>x-path.origin[i]),along=d[0]*path.direction[0]+d[1]*path.direction[1]+d[2]*path.direction[2];if(along<0)continue;
   const seconds=along/b.initialVelocity,drop=.5*ROUND_GRAVITY*(b.airGravityScale||0)*seconds*seconds;
   const off=Math.hypot(...d.map((x,i)=>x-path.direction[i]*along+(i===2?drop:0))),late=Math.abs(round.key[0]+seconds*60-event.clock);
   if(off>POINT_TOLERANCE||late>TICK_TOLERANCE)continue;
   const s=off+late*.1;if(s<score){score=s;best=round;}
  }
  if(best)hits.set(best,{victim,track:target.vehicle?null:target,point,event});
 }
 return hits;
}
// Direction that takes a round from origin to the point: straight, raised by the fall over the flight.
export function directionToPoint(origin,point,barrel){
 const d=point.map((x,i)=>x-origin[i]),distance=Math.hypot(...d);if(!(distance>1e-6))return null;
 const seconds=distance/barrel.initialVelocity;d[2]+=.5*ROUND_GRAVITY*(barrel.airGravityScale||0)*seconds*seconds;
 const l=Math.hypot(...d);return {direction:d.map(x=>x/l),distance};
}
// First map surface on the round's free path. surfaceAt(origin, unit direction, maximum) -> {distance, position, ...} | null.
// The fall over 6 ticks bends a segment by less than 0.01 wu at every gravity scale used, so one ray per 6 ticks is enough.
export function roundMapImpact({origin,direction,barrel,inherited=0,surfaceAt}){
 const b=barrel,maximum=b.maximumRange>0?b.maximumRange:100,lo=b.accelerationRange?.Lower||0,hi=b.accelerationRange?.Upper||0;
 const straight=!(b.airGravityScale>0),span=straight?600:6;
 let p=origin.slice(),velocity=direction.map(x=>x*(b.initialVelocity+inherited)),tagSpeed=b.initialVelocity,distance=0,tagDistance=0;
 for(let step=0;step<600&&distance<maximum;){
  const from=p.slice(),lengths=[];let at=0;
  for(let i=0;i<span&&distance<maximum&&step<600;i++,step++){
   const speed=Math.hypot(...velocity),length=speed/60;p=p.map((x,k)=>x+velocity[k]/60);lengths.push(length);distance+=length;tagDistance+=tagSpeed/60;
   const t=hi>lo?Math.max(0,Math.min(1,(tagDistance-lo)/(hi-lo))):0;tagSpeed=b.initialVelocity+((b.finalVelocity||b.initialVelocity)-b.initialVelocity)*t;
   velocity=velocity.map(x=>x/speed*(tagSpeed+inherited));velocity[2]-=ROUND_GRAVITY*(b.airGravityScale||0)/60;
  }
  const d=p.map((x,i)=>x-from[i]),l=Math.hypot(...d);if(!(l>0))return null;const unit=d.map(x=>x/l),hit=surfaceAt(from,unit,l);
  if(hit){let left=hit.distance,ticks=step-lengths.length;for(const length of lengths){if(left<=length){ticks+=length>0?left/length:0;break;}left-=length;ticks++;}
   return {hit,direction:unit,ticks:Math.max(0,ticks-startDepthTicks(b)),speed:Math.hypot(...velocity)};}
 }
 return null;
}
