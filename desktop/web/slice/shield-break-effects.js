// Shield depleted effects (12-01). halo3.dll creates the model's shield depleted effect (hlmt new damage info +0x48, exported
// as dispatch.modelShieldEffects by MapEffects.cs) on a unit when its shield empties: engine recording, Assembly
// asq_descent_4127F544 tick 1877, effect 7901 objects\characters\masterchief\fx\shield\shield_collapse on the unit whose
// shield reached 0. These blasts add the effect's lens flare and light through the animation effect route, at the effect's own
// location marker ("body"). Its particle systems and area screen effect stay with ShieldCollapseEffects (excludeParts): the
// animation effect route draws every sprite layer screen facing, and the collapse layer is a Vertical quad (style 4), which
// only grenade-effects.js orients (in app 12-01: the native route drew it as screen-wide bands the engine does not show).
//
// A blast is keyed one tick after the film's emptying vitality row, like the damage camouflage ding (the row is written
// the tick before the engine state shows it).
const PLAYER_MODEL={spartan:'mp_masterchief',elite:'mp_elite'};
const leaf=path=>String(path||'').toLowerCase().split('\\').pop();
const before=(a,b)=>a[0]-b[0]||(a[1]??0)-(b[1]??0);

export function shieldDepletedEffects(dispatch){
 const out={};
 for(const [species,model] of Object.entries(PLAYER_MODEL)){
  const row=(dispatch?.modelShieldEffects||[]).find(m=>leaf(m?.path)===model&&typeof m?.depleted?.path==='string');if(!row)continue;
  const definition=(dispatch.definitions||[]).find(d=>d.tagIndex===row.depleted.id);if(!definition)continue;
  out[species]={effect:row.depleted.path,marker:definition.locations?.[0]||null,excludeParts:['particles','sefc']};
 }
 return out;
}

// timeline: createShieldTimeline(replay); sampleTrack(track,tick,options) -> {position}; species(track,key) -> 'spartan' | 'elite'.
export function shieldBreakBlasts(replay,dispatch,{timeline,sampleTrack,species}){
 const effects=shieldDepletedEffects(dispatch),list=[];if(!Object.keys(effects).length||!timeline?.breaks)return list;
 const families=new Map();for(const track of replay?.tracks||[]){const id=track.lifetime??track.id;if(!families.has(id))families.set(id,[]);families.get(id).push(track);}
 for(const family of families.values())for(const broke of timeline.breaks(family[0])){
  const key=[broke[0]+1,0];
  // The life's track that holds the emptying row: its unit owns the effect. The game creates it even when the same hit kills
  // (engine recording, Assembly tick 3970: effect 7901 on a unit that is no longer a player's unit that tick).
  const track=family.find(t=>before(t.start,broke)<=0&&(!t.end||before(broke,t.end)<0))??family.filter(t=>before(t.start,broke)<=0).at(-1);if(!track)continue;
  const entry=effects[species(track,key)];if(!entry)continue;
  const centre=sampleTrack?.(track,key[0],{order:Infinity,interpolate:true,staleAfter:Infinity})?.position;if(!centre?.every(Number.isFinite))continue;
  list.push({key,lead:1,trackId:track.id,centre:[...centre],effect:entry.effect,marker:entry.marker,frame:'shield-depleted',excludeParts:entry.excludeParts});
 }
 return list.sort((a,b)=>a.key[0]-b.key[0]);
}
