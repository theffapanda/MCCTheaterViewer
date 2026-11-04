// Dead-camera killer and fall state from film data (halo3.dll MCC retail). Pure: a function of the
// replay, so seeking is an exact rebuild.
//
// Killer. Every damage_aftermath applied to a unit (event apply 0x180084CA0 -> 0x1803736D4 ->
// 0x180373A96 -> 0x18035433C) reaches the history writer 0x180354C3C (call 0x18035489C) when the
// aftermath attacker player (+0xC) or attacker object (+0x10) is set (0x180354864..874), with
// amount = aftermath +0x40 + +0x44 (0x1803543DD/EC). The event apply copies film field3c (decoded
// body) to +0x40 and field38 (decoded shield) to +0x44 (0x180084DC6..E02), the owner slot field08
// to the player datum +0xC (0x180084D0A..5B) and film reference 1 to the object +0x10
// (0x180084CEA). History: unit +0x3B0, 4 entries of 0x10 (+0 game time, +4 damage, +8 attacker
// object, +0xC attacker player). Every entry whose player (or else object) matches is refreshed and
// accumulates (0x180354CC5..CFE, no break); otherwise the first empty entry (time -1), else the
// oldest entry other than the first maximum is replaced with this amount (0x180354D08..DD4). No
// other writer decays or clears it. Selector 0x180216749..21681F (c_dead_camera init, only when
// game globals +0x10 game mode is 2): first maximum damage; a player entry yields that player's
// unit (+0x28) at camera initialisation (0x1802167EE..803), otherwise the entry's object if it
// still exists (0x180216808..81F, object_try_and_get 0x18034674C). The update 0x180216838 re-aims
// at that object's origin (0x1803451B4: +0x50 when unparented) each tick.
// Player +0x28 after that player's death: the unit death handler (H3EK tag_test 0x1403496F0)
// copies +0x28 to +0x2C and clears +0x28 (0x140342FB0 with NONE); dead-camera creation
// 0x180131E8D..EA2 reads +0x28 and falls back to +0x2C for that reason. A killer player without a
// living unit at camera initialisation therefore yields no killer (no re-aim).
//
// Fall. c_dead_camera::update 0x1802168A0..8F4 latches once (+0x40) when the unit's flag word
// +0x460 bit 4 is set: the camera focus becomes the observer camera position of that moment
// (observer +0x11C, the result of the previous observer update) and the command is focus = latch,
// forward = normalize(node 0 - latch) (fallback 0,0,-1), distance 0 (the director clears the 0xEC
// byte command before each update, 0x18013173A). Only two writers set that bit (H3EK 0x140A9E586:
// unit outside the world; 0x140ACE884: airborne below the kill height), and both then damage the
// unit with the globals falling-damage block DistanceDamage (matg +0x458 element +0x68), so a
// damage_aftermath of that jpt! on the unit marks the latch. A latch on the death tick (the dead
// camera's first update) latches the first-person camera; later latches need the dead camera's own
// previous position and are reported unresolved.
const keyAtOrBefore=(k,c,o)=>k[0]<c||k[0]===c&&k[1]<=o;
const damageIndexes=new WeakMap();
function damageByTarget(replay){
 let index=damageIndexes.get(replay.events||replay);
 if(!index){
  index=new Map();
  for(const e of replay.events||[]){if(e.name!=='damage_aftermath')continue;const d=e.participants?.find(p=>p.index===0)?.datum;if(!d)continue;let l=index.get(d);if(!l)index.set(d,l=[]);l.push(e);}
  damageIndexes.set(replay.events||replay,index);
 }
 return index;
}
// Film header game options (flmh +0x120): byte 0 is the game mode.
const gameModeOf=replay=>replay.gameOptions?.gameMode??null;
function lifetimeStart(replay,track){
 const life=(replay.tracks||[]).filter(t=>t.lifetime===track.lifetime);
 return life.reduce((a,t)=>!a||t.start[0]<a[0]||t.start[0]===a[0]&&t.start[1]<a[1]?t.start:a,null)||track.start;
}

export function nativeDeathKiller(replay,track,deathKey){
 const born=lifetimeStart(replay,track);
 const f=Math.fround,history=[0,1,2,3].map(()=>({time:-1,damage:0,object:null,player:null}));
 let undecoded=0;
 for(const e of damageByTarget(replay).get(track.datum)||[]){
  if(!keyAtOrBefore(born,e.clock,e.order??0))continue;// an earlier object with this datum
  if(e.clock>deathKey[0])break;// the camera initialises after the death tick's updates
  const dm=e.payload?.damage;if(!dm||!Number.isFinite(dm.body)||!Number.isFinite(dm.shield)){undecoded++;continue;}
  const player=Number.isInteger(dm.ownerSlot)&&dm.ownerSlot>=0?dm.ownerSlot:null;
  const object=e.participants?.find(p=>p.index===1)?.datum??null;
  if(player===null&&object===null)continue;
  const amount=f(f(dm.body)+f(dm.shield));
  let matched=false;
  for(const h of history)if(player!==null&&h.player===player||object!==null&&h.object===object){h.time=e.clock;h.damage=f(h.damage+amount);matched=true;}
  if(matched)continue;
  let slot=history.findIndex(h=>h.time===-1);
  if(slot<0){let max=0;for(let i=1;i<4;i++)if(history[i].damage>history[max].damage)max=i;for(let i=0;i<4;i++)if(i!==max&&(slot<0||history[i].time<history[slot].time))slot=i;}
  Object.assign(history[slot],{time:e.clock,damage:amount,object,player});
 }
 let best=0;for(let i=1;i<4;i++)if(history[i].damage>history[best].damage)best=i;
 const h=history[best],base={history:history.map(x=>({...x})),entry:best,undecodedDamageEvents:undecoded,lifetime:null,trackId:null};
 // No health row yet = undamaged (rows start at the first health change); null <= 0 is true in JS.
 const alive=t=>{let health=null;for(const v of t.vitality||[])if(v.health&&keyAtOrBefore(v.key,...deathKey))health=v.health.value;return health===null||health>0;};
 const liveAt=t=>keyAtOrBefore(t.start,...deathKey)&&!(t.end&&keyAtOrBefore(t.end,...deathKey));
 const mode=gameModeOf(replay);
 if(mode===null)return {...base,source:'unresolved',reason:'film game mode not decoded (selector 0x180216749 needs game mode 2)'};
 if(mode!==2)return {...base,source:'native-derived',reason:'selector 0x180216749 runs only in game mode 2 (no killer)'};
 if(undecoded)return {...base,source:'unresolved',reason:'damage_aftermath payload without decoded body/shield'};
 if(h.time===-1)return {...base,source:'native-derived',reason:'empty damage history (no killer)'};
 if(h.player!==null){
  const unit=(replay.tracks||[]).find(t=>t.slot===h.player&&liveAt(t)&&alive(t));
  return unit?{...base,source:'native-derived',lifetime:unit.lifetime,trackId:unit.id,playerSlot:h.player,reason:'player entry -> player +0x28'}
   :{...base,source:'native-derived',playerSlot:h.player,reason:'killer player has no living unit at camera init: player +0x28 is NONE after its death (no killer)'};
 }
 const object=(replay.tracks||[]).find(t=>t.datum===h.object&&liveAt(t));
 return object?{...base,source:'native-derived',lifetime:object.lifetime,trackId:object.id,reason:'object entry'}
  :{...base,source:'unresolved',objectDatum:h.object,reason:'killer object is not a recorded track (its origin is not in the film data)'};
}

// fallDamage: native-death-camera.json maps[hash].fallDamage ({distanceDamageTag}).
export function nativeDeathFall(replay,track,deathKey,fallDamage){
 const tag=fallDamage?.distanceDamageTag;
 if(!Number.isInteger(tag))return {source:'unresolved',latch:null,reason:'map has no globals DistanceDamage tag'};
 const born=lifetimeStart(replay,track);
 for(const e of damageByTarget(replay).get(track.datum)||[]){
  if(!keyAtOrBefore(born,e.clock,e.order??0))continue;
  if(e.payload?.damageDefinition?.tagIndex!==tag)continue;
  const latch=e.clock<=deathKey[0]?'death':'after-death';
  return {source:latch==='death'?'native-derived':'unresolved',latch,key:[e.clock,e.order??0],damageTag:tag,
   reason:latch==='death'?'globals DistanceDamage applied by a unit +0x460 bit 4 writer: latched on the first dead-camera update'
    :'latched after death: needs the dead camera position of the previous update'};
 }
 return {source:'native-derived',latch:null,damageTag:tag,reason:'no globals DistanceDamage on this unit (bit 4 never set)'};
}
