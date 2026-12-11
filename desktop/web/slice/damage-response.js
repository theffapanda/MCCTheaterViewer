// Player damage responses (drdf) for the followed player: screen flash, motion blur
// adjustment, camera impulse and camera shake. Trace: .local-smoke/fidelity-agents/camera-fx/findings.md.
//
// Film damage_aftermath -> client apply (tag_test 140A5C460) -> per user mapped to the victim's
// player (unit +0x178, 1403E9A40/3EA300; in Theater the director maps the viewing user to the
// watched player, 1403E9AC0) -> 1405B8720/1405B8770 (halo3.dll 1801B370C/1801B38B4):
//   drdf = jpt! +0x90 datum, NONE -> matg player information[0] +0xBC;
//   class = first whose type != 1 when shield vitality (object +0xF8) > 0, else first whose type != 0;
//   aftermath +0x30 "scale" (film field2c, 5 bits over [0,2]) scales the screen flash only;
//   aftermath +0x34 "shake scale" (film field30, 5 bits over [0,2]) scales motion blur,
//   rumble, camera impulse and camera shake (args [rsp+E8]/[rsp+F0] of 1405B8770);
//   damage flag bit 3 (film field34.bit3) starts screen flash + directional flash; without it
//   a class with flags bit 0 is skipped entirely, otherwise only the two flashes are skipped.
// Per-user state (player_effect_globals +0x34 + user * 0xA4) counts down one tick per game
// update (1405B8DF0); start flags (+0x8C bits 1/2/4/8) survive until the next update.
// Camera: 1404DE1F0 (halo3.dll 18017DF44) applies 1405B7100 (halo3.dll 1801B403C) when the
// director perspective is <= 2 (first_person 0, following/dead/orbiting 1; flying = 3 is
// excluded), not in a cinematic and not while game time is paused: camera = camera * impulse * shake,
// in the camera frame (x forward, y left, z up).
import {transitionEvaluate,secondsToTicks} from './directional-damage-arrows.js';
import {chudCompositor} from './chud-pass.js';

const DAMAGE_RESPONSE={epsilon:1e-4,frames30:30};
const f32=Math.fround,before=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
// Shield the response class is chosen from: halo3.dll 0x1801B3953 reads unit +0xF8 when the response starts, and the hit's
// own vitality update is already in by then. The film keys that row a few orders AFTER the hit in the same tick, so the
// lookup goes by tick, not by order. Engine recording (Assembly asq_descent_4127F544 owner): the hit keyed 1728 empties the
// shield, unit +0xF8 is 1.0 at tick 1728 and 0.0 at 1729 (events apply at key + 1), and the screen tint is the red
// unshielded class of small_screen_flash; the order-exact lookup picked the teal shielded class.
const shieldAt=(track,key)=>(track?.vitality||[]).filter(s=>s.shield&&s.key[0]<=key[0]).at(-1)?.shield.value;
// maxss x, 0 (NaN -> 0), the clamp every native max-with-zero here uses.
const max0=x=>x>0?x:0;
// Linear-congruential generator of the native random seeds (1405B91E0, 14034E360).
function lcg(state){state.seed=(Math.imul(state.seed>>>0,0x19660D)+0x3C6EF35F)>>>0;return state.seed>>>16;}
const real=state=>lcg(state)*f32(1/65535);

export function decodePlayerEffectTables(json){
 if(json?.schema!=='halo3-player-effect-tables/v1')throw Error('Player effect tables required');
 const bytes=s=>(r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(s));
 const periodic=bytes(json.periodicTable),dirs=bytes(json.randomDirections);
 if(periodic.length!==12*1024||dirs.length!==1026*12)throw Error('Invalid player effect tables');
 return {periodic,directions:new Float32Array(dirs.buffer,dirs.byteOffset,1026*3)};
}
// 1404CB000 (halo3.dll 1801712A8): periodic function value; 0 = one. NaN propagates exactly
// as the float code does (a zero wobble period makes the shake amplitude NaN, i.e. 0 after maxss).
function periodicEvaluate(table,type,input){
 if(!type)return 1;
 const x=f32(input*f32(36.57143)),frac=x%1,whole=x-frac;
 const shifted=f32(whole+(whole>=0?.5:-.5)),index=Number.isFinite(shifted)?Math.trunc(shifted)&0x3FF:0;
 const row=type*1024,v0=table[row+index]/255;let v1=table[row+((index+1)&0x3FF)]/255;
 if(type===6||type===7){if(v0>.75&&.25>v1)v1+=1;const v=(1-frac)*v0+v1*frac;return v>1?v-1:v;}
 return (1-frac)*v0+v1*frac;
}
// 14034E340: one of the 1026 static unit vectors.
function randomDirection(tables,state){const i=((lcg(state)*0x402)>>>16)*3;return [tables.directions[i],tables.directions[i+1],tables.directions[i+2]];}
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const normalize=v=>{const l=Math.hypot(...v);return l>0?v.map(x=>x/l):v;};
// 14041FF20: rotation by +angle about a unit axis; rows forward/left/up are R e_x, R e_y, R e_z.
function rotation(a,s,c){const [x,y,z]=a,t=1-c;
 return [[c+x*x*t,x*y*t+z*s,x*z*t-y*s],[x*y*t-z*s,c+y*y*t,y*z*t+x*s],[x*z*t+y*s,y*z*t-x*s,c+z*z*t]];}

// Damage-response starts of one victim lifetime (followed track), oldest first.
// facingAt(tick, order) -> player-control facing when this damage event was applied.
export function damageResponseStarts({events,track,responses,rate=60,facingAt=null}){
 const starts=[],unsupported=new Set();
 if(!track?.datum||!responses)return {starts,unsupported:['missing-map-damage-responses']};
 for(const event of events||[]){
  if(event?.name!=='damage_aftermath'||!Number.isFinite(event.clock))continue;
  if(event.participants?.find(p=>p.index===0)?.datum!==track.datum)continue;
  const key=[event.clock,event.order??0];
  if(Array.isArray(track.start)&&!before(track.start,key)||Array.isArray(track.end)&&!before(key,track.end))continue;
  const p=event.payload||{},tag=p.damage?.damageTagIndex??p.damageDefinition?.tagIndex;
  if(!Number.isInteger(tag)||!(String(tag) in responses.effects)){unsupported.add('unknown-damage-effect');continue;}
  const index=responses.effects[tag]??responses.defaultResponse,response=index===null||index===undefined?null:responses.responses[index];
  if(!response){unsupported.add('missing-damage-response');continue;}
  // A life's shield rows start with its first change, keyed just after the hit that caused it, so the first hit of
  // a life has no earlier row: the shield is still what the life started with, full. Skipping those hits left out
  // 14 of the recording player's 255 in film 6eef7f40 (halo3.dll's camera rolled 0.40 deg from the bullet keyed
  // 5693; the viewer showed nothing until the next one).
  const recorded=shieldAt(track,key),shield=Number.isFinite(recorded)?recorded:1;
  const excluded=shield>0?1:0,classIndex=response.classes.findIndex(c=>c.type!==excluded),c=response.classes[classIndex];
  if(!c)continue;
  const flashes=!!p['field34.bit3'];
  if(!flashes&&(c.flags&1))continue;
  // Film field2c/field30: decoder-worker scalar(q,0,2,5) == halo3.dll 1800A35F8 (reader 180084A81..AD3).
  const q=(v)=>Number.isInteger(v)?(v===0?0:v>=31?2:f32(f32(v*2)/31)):null,scale=p.aftermath?.scale??q(p.field2c);
  // A zero field30 is not a zero impulse: the event at tick 2488 of 6eef7f40 (explosion_small, field30 0) kicked
  // halo3.dll's camera by the full 0.7 deg, and the explosion_large event beside it (field30 3) was the one left out.
  // One event measured; the other eleven (field30 9..16) follow the scale.
  // 18308 of the same film (a self-inflicted explosion, field2c 0 and field30 0, no flash flag) left halo3.dll's camera
  // untouched, so a zero field30 is not a fixed 1 either: both events fit the flash scale (field2c) standing in for a
  // zero shake scale, and an event with both at zero and no flash is left out. Two events; not traced in the code.
  // TRACED 11-24 (halo3.dll b209d845), so this stand-in is known to be wrong: reader 0x180084A81..AD3 dequantizes field30
  // exactly (0 -> 0), apply 0x180084DB9..DC1 copies event +0x2C/+0x30 to data +0x30/+0x34, and 0x1803546CB..546F9 passes
  // them to the player-effect start unchanged; the impulse keeps the shake scale at state +0xA0 (0x1801B4934) and the
  // camera multiplies by it (0x1801B43B7) except while start flag +0x8C bit 2 holds (factor 1.0). The 0.7 deg kick at 2488
  // is explosion_small at scale 1.0 from area damage on the distributed client: 0x1803715EC skips the damage when game
  // globals +0x11 == 4 and calls 0x1801B370C for each unit with scale = shake = 1.0, no flash, direction = struck point -
  // blast centre (data +0x3C), behind the jpt team/flag gates (+0x14), a seed chance roll (0x3718BC), radius/cone falloff
  // (+0/+4, +0x28/+0x2C, shake radius +0x68) and obstruction 0x371044. Replace this with that path, then drop the stand-in.
  const rawShake=p.aftermath?.shakeScale??q(p.field30),shakeScale=rawShake===0?scale:rawShake;
  if(shakeScale===0&&!flashes)continue;
  if(scale===null||shakeScale===null){unsupported.add('missing-aftermath-scale');continue;}
  const direction=p['field0a.present']&&Array.isArray(p.field0c?.direction)?p.field0c.direction:[0,0,0];
  starts.push({key,tick:event.clock,response:response.path,classIndex,cls:c,flashes,scale,shakeScale,direction,
   facing:facingAt?.(event.clock,key[1])??null,attackerWeaponPositionRequired:!p['field34.bit2']&&!p['field08.none']});
 }
 starts.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 return {starts,unsupported:[...unsupported]};
}

// Firing responses of the followed player's own shots (weapon barrel -> firing effects -> "firing
// damage", slice/assets/native-firing-responses.json built from the tags). Measured on halo3.dll's
// camera (film 6eef7f40, battle rifle, 64 shots): each round restarts the camera impulse of
// globals\damage_responses\trigger_fullauto (0.5 deg, 0.05 wu, 0.5 s, very early); the camera pitches
// up and moves back along the facing, and on the tick of the shot the impulse already has 29 of its 30
// ticks left (pitch offset 0.4371 deg = 0.5 * (29/30)^4), i.e. the shot precedes that tick's
// player-effect update. `advanced` carries that one tick.
// shots: [{key:[tick,order], weaponPath, barrel}], oldest first.
export function firingResponseStarts({shots,track,table,facingAt=null}){
 const starts=[],unsupported=new Set();
 if(!table||table.schema!=='halo3-firing-responses/v1')return {starts,unsupported:['missing-firing-responses']};
 for(const shot of shots||[]){
  const key=shot.key;if(!Array.isArray(key)||!Number.isFinite(key[0]))continue;
  if(Array.isArray(track?.start)&&!before(track.start,key)||Array.isArray(track?.end)&&!before(key,track.end))continue;
  const weapon=typeof shot.weaponPath==='string'?table.weapons[shot.weaponPath.toLowerCase()]:null;
  if(!weapon){if(shot.weaponPath)unsupported.add('weapon-without-firing-response');else unsupported.add('unknown-weapon');continue;}
  const entry=weapon.barrels[shot.barrel??0]?.firingEffects.find(e=>e.firingDamage),response=entry&&table.responses[entry.firingDamage];
  if(!response){unsupported.add('missing-firing-response');continue;}
  const classIndex=Math.max(0,response.classes.findIndex(c=>c.type===2)),c=response.classes[classIndex];if(!c)continue;
  const facing=facingAt?.(key[0],key[1])??null;
  if(!facing){unsupported.add('missing-facing');continue;}
  starts.push({key:[key[0],key[1]??0],tick:key[0],response:entry.firingDamage,classIndex,cls:c,flashes:false,scale:1,shakeScale:1,
   direction:[-facing[0],-facing[1],0],facing,advanced:shot.advanced??1,firing:true,attackerWeaponPositionRequired:false});
 }
 return {starts,unsupported:[...unsupported]};
}
// Camera responses of damage effects that a unit animation's effect event creates (slice/assets/
// native-animation-damage-effects.json; tools/build-animation-damage-effects.cjs). The Gravity Hammer and golf club
// swing is the multiplayer case: combat:hammer:melee_lunge frame 3 creates gravity_hammer_impact at the unit's
// hammer_detonation marker, whose gravity_hammer_rumble part (no damage, shake radius 10) starts
// globalsdamage_responsesexplosion_small on every player near the swing, the swinger included
// (gravity_hammer_explosion, the damaging part, "does not hurt owner").
// halo3.dll b209d845, area damage of an effect part during film playback:
//   0x18036F3CC: candidates are the objects within max(jpt radius max, +0x5C, +0x6C) of the point, plus, when the
//   shake radius (+0x68) is larger, every player's unit whose bounding-sphere centre is within shake radius + its
//   bounding radius (object +0x28).
//   0x1803715EC per candidate: jpt flags bit 0 skips the owner; distance d = max(0, |centre - point| - bounding
//   radius); damage scale = 1 - (d - radius min) / (radius max - radius min) clamped to [0,1], or 1 when the radius
//   bounds are equal; shake = 1 - d / shake radius clamped; the candidate goes on when damage scale, EMP reach or
//   shake is above zero (and, for an AOE core radius above 1e-4, when the obstruction test 0x180371044 passes).
//   On the playback client (game globals +0x11 == 4) no damage is applied: a unit candidate gets the player effect
//   0x1801B370C(unit, jpt, direction = unit position - point, scale 1.0, shake scale 1.0, no flashes), so the
//   response is at full strength anywhere inside the reach.
// Not evaluated here: the marker's posed position (the blast is taken at the swinging unit's position, so the
// swinger's own direction is its facing reversed, as for a shot), the obstruction test (taken as clear) and jpt
// flag bits 3, 12 and 15 (team / object-type gates; parts carrying them are left out and reported).
// blasts: [{key:[tick,order], trackId, centre:[x,y,z], parts:[table rows]}], oldest first.
// positionAt(tick, order) -> the followed unit's position, or null when it has none.
// Optional, for blasts that are not a unit's own (projectile detonations, preview.js detonationDamageBlasts):
//   skip(blast, part, response) -> true leaves the part out (the film already carries this player's damage event for it);
//   obstructed(centre, target, coreRadius, blast) -> the obstruction test 0x180371044 (areaDamageObstructed), run for parts
//   whose AOE core radius is above 1e-4 (blast: for objects present on its tick); targetOffset: the unit's centre of mass
//   relative to positionAt (0x18034523C).
//   A blast with ownerUnknown set cannot apply jpt flag bit 0 (does not hurt owner): the part is applied and reported.
export function animationDamageStarts({blasts,track,responses,facingAt=null,positionAt=null,boundingRadius=.44,skip=null,obstructed=null,targetOffset=null}){
 const starts=[],unsupported=new Set();
 if(!track?.datum||!responses)return {starts,unsupported:['missing-map-damage-responses']};
 const byPath=new Map(Object.values(responses.responses||{}).map(r=>[String(r.path).toLowerCase(),r])),clamp=x=>x>0?(x<1?x:1):0;
 for(const blast of blasts||[]){
  const key=blast.key;if(!Array.isArray(key)||!Number.isFinite(key[0])||!Array.isArray(blast.centre))continue;
  if(Array.isArray(track.start)&&!before(track.start,key)||Array.isArray(track.end)&&!before(key,track.end))continue;
  const own=blast.trackId===track.id,position=own?blast.centre:positionAt?.(key[0],key[1]??0);
  if(!position){unsupported.add('missing-unit-position');continue;}
  const offset=[position[0]-blast.centre[0],position[1]-blast.centre[1],position[2]-blast.centre[2]],distance=Math.hypot(...offset);
  for(const part of blast.parts||[]){
   if(part.flags&0x9008){unsupported.add('untraced-damage-flag-gate');continue;}
   if((part.flags&1)&&own)continue;
   if((part.flags&1)&&blast.ownerUnknown)unsupported.add('detonation-owner-not-identified');
   if(!(distance<=Math.max(part.radius[1],part.aiStunRadius,part.empRadius,part.shakeRadius)+boundingRadius))continue;
   const d=max0(distance-boundingRadius),span=part.radius[1]-part.radius[0];
   const damage=span>0?clamp(1-(d-part.radius[0])/span):1,shake=part.shakeRadius>0?1-clamp(d/part.shakeRadius):damage;
   if(!(damage>0||part.empRadius>d||shake>0))continue;
   if(part.coreRadius>DAMAGE_RESPONSE.epsilon){
    if(!obstructed)unsupported.add('obstruction-test-not-run');
    else if(obstructed(blast.centre,targetOffset?[position[0]+targetOffset[0],position[1]+targetOffset[1],position[2]+targetOffset[2]]:position,part.coreRadius,blast))continue;
   }
   const response=part.response?byPath.get(part.response):responses.responses?.[responses.defaultResponse];
   if(!response){unsupported.add('missing-damage-response');continue;}
   if(skip?.(blast,part,response))continue;
   const recorded=shieldAt(track,key),shield=Number.isFinite(recorded)?recorded:1;
   const excluded=shield>0?1:0,classIndex=response.classes.findIndex(c=>c.type!==excluded),c=response.classes[classIndex];
   if(!c||(c.flags&1))continue;
   const facing=facingAt?.(key[0],key[1]??0)??null;
   if(!facing){unsupported.add('missing-facing');continue;}
   const flat=Math.hypot(offset[0],offset[1]),direction=flat>DAMAGE_RESPONSE.epsilon?[offset[0]/flat,offset[1]/flat,0]:[-facing[0],-facing[1],0];
   const delay=Array.isArray(part.delayTicks)?part.delayTicks[0]:0;
   starts.push({key:[key[0]+delay,key[1]??0],tick:key[0]+delay,response:response.path,classIndex,cls:c,flashes:false,scale:1,shakeScale:1,direction,facing,
    advanced:1,animationDamage:part.damage,attackerTrackId:blast.trackId,attackerWeaponPositionRequired:false});
  }
 }
 starts.sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);
 return {starts,unsupported:[...unsupported]};
}
// Obstruction test of area damage, halo3.dll 0x180371044 (true = the blast does not reach the target), for a biped or
// vehicle target and an AOE core radius above 1e-4. d = target - centre; p = the perpendicular 0x18009F954 picks
// (zeroing d's smallest component), q = d x p, both normalised. Four start points, centre moved by +p, -p, +q, -q times
// the core radius (the move itself is a collision-tested step, 0x1801FD748: it stops at a surface), each tested by a line
// to the target (0x1801FE5D4). The blast is obstructed only when all four lines are blocked. target is the unit's centre
// of mass (0x18034523C). lineTest(p0, p1) -> a hit {point} or null.
// Collision flag set of the two tests: [0x1821B9AD8], written by the static initialiser 0x180005860 = the object line-test
// set [0x1820B9778] (0x180005740: low 0, high 0x2985) with low |= 0x24C09 and high |= 0x11. High word = object type mask,
// bit (type + 1): 0x2985 = vehicles, scenery, machines, crates, giants; the extra 0x10 adds equipment (type 3), so a
// deployed bubble shield's shell blocks the lines (Assembly asq_descent_4127F544, MCC state recording: rockets that burst
// beside the shell from the film owner inside it at 3842, 3910 and 4049 left its shield, velocity and camera untouched while other
// players took the damage). The caller's line test stands in for the engine's (preview.js: map structure plus the
// equipment present on the blast tick).
// Not ported: the walk up a clear line's parent objects (type 3 parents with definition flag +0x196 bit 3 are tested
// again, 0x1803713B3..).
// A move stopped by a surface: the line starts at the move's result point (0x18037131A..0x18037135F pass the 0x1801FD748
// result +8 as the 0x1801FE5D4 start), which lies on that surface. A line that goes on through the surface it starts on
// (the side the move met it: move facing times dot(target - point, normal) > 0) is blocked there, at t 0; the triangle
// test loses that crossing to rounding (t a hair under 0). MEASURED: Assembly 3910 and 4049, rockets beside a deployed
// bubble shield with the owner inside: one of the four moves stops on the shell and its line runs on inward; MCC (state
// recording) gave the owner no camera response at either tick. The on-plane start rule of the BSP3D walk (0x180256424)
// is INFERRED from that, not decoded. stop.normal = the hit triangle's unit front normal, stop.facing = dot(move, normal)
// (observerLineTest); a hit without a normal skips the rule.
export function areaDamageObstructed(lineTest,centre,target,coreRadius){
 const d=[target[0]-centre[0],target[1]-centre[1],target[2]-centre[2]],a=Math.abs(d[0]),b=Math.abs(d[1]),c=Math.abs(d[2]);
 const p=normalize(b>=a&&c>=a?[0,d[2],-d[1]]:c>=b?[-d[2],0,d[0]]:[d[1],-d[0],0]),q=normalize(cross(d,p));
 for(const [axis,sign] of [[p,1],[p,-1],[q,1],[q,-1]]){
  const moved=[0,1,2].map(i=>centre[i]+axis[i]*sign*coreRadius),stop=lineTest(centre,moved),from=stop?.point??moved,n=stop?.normal;
  if(n&&Number.isFinite(stop.facing)&&stop.facing*((target[0]-from[0])*n[0]+(target[1]-from[1])*n[1]+(target[2]-from[2])*n[2])>0)continue;
  if(!lineTest(from,target))return false;
 }
 return true;
}
// Landing shake. halo3.dll 0x1803CF7B8 (biped landing, called with the impact speed, unit +0x554): the landing class of
// native-locomotion.js nativeLandingState picks the globals "falling damage" block's soft landing damage (element +0x34)
// or hard landing damage (+0x44) and starts that damage effect's response on the landing unit with 0x1801B370C(unit,
// jpt, direction = unit forward reversed, scale 1.0, shake scale 1.0, no flashes). H3EK globals.globals: globals\
// collision_damage\landing_soft -> globals\damage_responses\player_softlanding and landing_hard -> player_hardlanding
// (camera shake only: 0.3 s, random translation 0.01 / 0.025 wu). "jumping damage" (0x1803CF490, +0x24) is empty.
// landings: [{key:[tick,order], trackId, type:'soft'|'hard'}], oldest first (recorded-footstep-audio.mjs: the film has
// no contact state, so the tick and the class are the ones the landing sound uses).
const LANDING_RESPONSE={soft:'globals\\damage_responses\\player_softlanding',hard:'globals\\damage_responses\\player_hardlanding'};
export function landingResponseStarts({landings,track,responses,facingAt=null}){
 const starts=[],unsupported=new Set();
 if(!track?.datum||!responses)return {starts,unsupported:['missing-map-damage-responses']};
 const byPath=new Map(Object.values(responses.responses||{}).map(r=>[String(r.path).toLowerCase(),r]));
 for(const landing of landings||[]){
  if(landing.trackId!==track.id)continue;
  const key=landing.key;if(!Array.isArray(key)||!Number.isFinite(key[0]))continue;
  if(Array.isArray(track.start)&&!before(track.start,key)||Array.isArray(track.end)&&!before(key,track.end))continue;
  const response=byPath.get(LANDING_RESPONSE[landing.type]);
  if(!response){unsupported.add('missing-landing-response');continue;}
  const recorded=shieldAt(track,key),shield=Number.isFinite(recorded)?recorded:1;
  const excluded=shield>0?1:0,classIndex=response.classes.findIndex(c=>c.type!==excluded),c=response.classes[classIndex];
  if(!c||(c.flags&1))continue;
  const facing=facingAt?.(key[0],key[1]??0)??null;
  if(!facing){unsupported.add('missing-facing');continue;}
  starts.push({key:[key[0],key[1]??0],tick:key[0],response:response.path,classIndex,cls:c,flashes:false,scale:1,shakeScale:1,direction:[-facing[0],-facing[1],0],facing,
   landing:landing.type,attackerWeaponPositionRequired:false});
 }
 return {starts,unsupported:[...unsupported]};
}
export function mergeResponseStarts(...lists){return lists.flat().sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]);}
// Replays the per-user state machine through tick `now` (inclusive of starts at or before
// [now, order]). Remaining ticks = max(0, N - (t - t0)); start flags hold during tick t0.
// The fold below is sequential over the starts and each step depends only on the state so far and that start, so a later
// (now, order) resumes from the state an earlier one reached (11-28: multi-view tiles sampled every player's whole history
// per presentation, ~46 ms/s). Keyed by the starts array (+ its length and the rate); a key earlier than the cached one
// folds from the start. The state's records are never mutated, only replaced. HaloPrototype.damageResponseResume=false: off.
const replayResume=new WeakMap();
function damageResponseReplay(starts,now,order=Infinity,rate=60){
 const spt=f32(1/rate),secs=t=>f32(t*spt);
 let st={flash:null,blur:null,impulse:null,shake:null},from=0;const remaining=(s,t)=>s?Math.max(0,s.ticks-(t-s.t0)):0;
 const keyed=!!starts&&typeof starts==='object'&&globalThis.window?.HaloPrototype?.damageResponseResume!==false,resume=keyed?replayResume.get(starts):undefined;
 if(resume&&resume.rate===rate&&resume.length===starts.length&&before([resume.now,resume.order],[now,order])){st={...resume.st};from=resume.index;}
 let index=from;
 for(;index<starts.length;index++){
  const s=starts[index];
  if(!before(s.key,[now,order]))break;
  const t=s.tick,c=s.cls;
  if(s.flashes){ // 1405B9410
   const old=st.flash,d=c.screenFlash;
   if(!(old&&old.priority>d.priority&&secs(remaining(old,t))>d.duration)&&!(DAMAGE_RESPONSE.epsilon>d.intensity)){
    const durT=f32(rate*d.duration);st.flash={...d,t0:t,durT,ticks:Math.trunc(durT),intensity:f32(d.intensity*s.scale),start:s};
   }
  }
  { // 1405B8A4B..8AC6: motion blur
   const old=st.blur,d=c.motionBlur;
   if(!(old&&old.priority>d.priority&&secs(remaining(old,t))>d.duration)){
    const durT=f32(rate*d.duration);st.blur={...d,t0:t,durT,ticks:Math.trunc(durT),capScale:f32(d.capScale*s.shakeScale),effectScale:f32(d.effectScale*s.shakeScale),centerFalloffScale:f32(d.centerFalloffScale*s.shakeScale),start:s};
   }
  }
  { // 1405B8F60: camera impulse
   const old=st.impulse,d=c.cameraImpulse,ticks=old?remaining(old,t):0,scale=old?old.scale:0;
   let go=d.duration>ticks||s.shakeScale>scale;
   if(!go&&!(scale>s.shakeScale))go=d.duration>secs(ticks);
   const dir=normalize([s.direction[0],s.direction[1],0]),face=s.facing?normalize([s.facing[0],s.facing[1],0]):null;
   if(go&&face&&Math.abs(Math.hypot(...dir)**2-1)<DAMAGE_RESPONSE.epsilon&&Math.abs(Math.hypot(...face)**2-1)<DAMAGE_RESPONSE.epsilon){
    // 1402F3E90: signed angle facing -> damage direction (positive towards +left).
    let angle=Math.acos(Math.max(-1,Math.min(1,face[0]*dir[0]+face[1]*dir[1])));if(0>dir[1]*face[0]-dir[0]*face[1])angle=-angle;
    let durT=f32(rate*d.duration),n=Math.trunc(durT);
    if(Math.trunc(f32(d.duration*DAMAGE_RESPONSE.frames30))===1){const k=Math.trunc(rate/30);durT=f32(durT/k);n=Math.trunc(n/k);}
    const local=[Math.cos(angle),Math.sin(angle),0];
    // Jitter: magnitude in [min,max], random roll about the local direction. The native seed
    // (halo3.dll 182D6731C) is not in the film; a per-start seed keeps seeks stable.
    const rng={seed:(s.key[0]*65599+s.key[1])>>>0},j=d.jitter[0]+real(rng)*(d.jitter[1]-d.jitter[0]),roll=real(rng)*f32(6.283185);
    const perp=normalize(cross(local,[0,0,1])),r=rotation(local,Math.sin(roll),Math.cos(roll));
    const rolled=[0,1,2].map(i=>perp[0]*r[0][i]+perp[1]*r[1][i]+perp[2]*r[2][i]).map(x=>x*j);
    // The impulse it replaces still shows on the new one's start tick (engine: 0.115..0.315 deg carried through the
    // ticks of six follow-up hits, 6eef7f40 slot 1).
    const t0=t-(s.advanced||0);st.impulse={...d,t0,durT,ticks:n,scale:s.shakeScale,local,jitterVector:rolled,start:s,prior:old&&old.t0!==t0&&remaining(old,t0)>0?{...old,prior:null}:null};
   }
  }
  { // 1405B9360: camera shake
   const old=st.shake,d=c.cameraShake,ticks=old?remaining(old,t):0,scale=old?old.scale:0;
   let go=d.duration>secs(ticks)||s.shakeScale>scale;
   if(!go&&!(scale>s.shakeScale))go=d.duration>secs(ticks);
   if(go)st.shake={...d,t0:t,ticks:secondsToTicks(d.duration,rate),scale:s.shakeScale,start:s};
  }
 }
 if(keyed)replayResume.set(starts,{rate,length:starts.length,now,order,index,st:{...st}});
 return {state:st,remaining};
}

// Preparation, exposure and UI invalidations can redraw the same replay frame.
// Keep that frame's shake as well as its RNG position: evaluating it with dt=0
// would remove the shake and move the camera relative to the foreground rig.
// A seek or a changed victim/effect source starts a new presentation history.
export class DamageResponsePlayback {
 sample(input,epoch=null){
  const {clock,order=Infinity,rate=60,starts,table,tables,rng}=input,previous=this.frame;
  const same=previous&&previous.epoch===epoch&&previous.starts===starts&&previous.table===table&&previous.tables===tables&&previous.rng===rng&&previous.rate===rate;
  if(same&&previous.clock===clock&&previous.order===order)return previous.result;
  const dt=same&&clock>previous.clock?(clock-previous.clock)/rate:0;
  const result={sample:sampleDamageResponse({...input,dt}),dt};
  this.frame={epoch,starts,table,tables,rng,rate,clock,order,result};
  return result;
 }
}

// One rendered frame. clock: fractional replay tick; dt: game seconds advanced since the previous
// rendered frame (player_effect_globals +0x30, written per frame by 140368E48; 0 while paused).
export function sampleDamageResponse({starts,clock,order=Infinity,rate=60,dt=0,table,tables,rng}){
 const now=Math.floor(clock),frac=clock-now,spt=f32(1/rate),{state,remaining}=damageResponseReplay(starts,now,order,rate);
 const live=s=>s&&(remaining(s,now)>0||s.t0===now);
 const out={screenFlash:null,motionBlur:[1,1,1],impulse:null,shake:null,matrix:null};
 if(live(state.flash)){ // 1405B8060
  const s=state.flash,rem=remaining(s,now);
  let i=s.durT>0?transitionEvaluate(table,s.fade,rem/s.durT)*s.intensity:s.intensity;i=Math.min(1,max0(i));
  out.screenFlash={type:s.type,intensity:i,color:s.color,response:s.start.response};
 }
 if(live(state.blur)){ // 1405B7F70
  const s=state.blur,f=s.durT>0?transitionEvaluate(table,s.fade,remaining(s,now)/s.durT):1;
  out.motionBlur=[max0(1+f*s.capScale),max0(1+f*s.effectScale),max0(1+f*s.centerFalloffScale)];
 }
 let m=[[1,0,0],[0,1,0],[0,0,1]],pos=[0,0,0];
 const compose=(r,t)=>{const p2=[0,1,2].map(i=>pos[i]+m[0][i]*t[0]+m[1][i]*t[1]+m[2][i]*t[2]);
  m=r.map(row=>[0,1,2].map(i=>row[0]*m[0][i]+row[1]*m[1][i]+row[2]*m[2][i]));pos=p2;};
 // halo3.dll camera, film 6eef7f40 watching slot 1 (12 damage events, ticks 2488..2845): on the tick of the
 // event the camera is untouched; one tick later the impulse shows with one tick already spent
 // (explosion_small 0.7 deg: 0.686 = 0.7 * sqrt(29/30) at 2489). So the start tick draws nothing.
 const shown=state.impulse&&state.impulse.t0===now?state.impulse.prior:state.impulse;
 if(live(shown)&&shown.t0!==now){ // 1405B7AA4..7C0E
  const s=shown;
  const f=transitionEvaluate(table,s.fade,(remaining(s,now)-frac)/s.durT)*s.scale;
  const axis=cross([0,0,1],s.local),angle=f*s.rotation,push=f*s.pushback;
  compose(rotation(axis,Math.sin(angle),Math.cos(angle)),[0,1,2].map(i=>push*s.local[i]+f*s.jitterVector[i]));
  out.impulse={factor:f,angle,pushback:push,response:s.start.response};
 }
 if(live(state.shake)){ // 1405B7C13..7D27
  const s=state.shake,flag=s.t0===now&&remaining(s,now)===s.ticks,rem=remaining(s,now);
  const a=flag?1:transitionEvaluate(table,s.falloff,1-(s.duration-f32((rem-frac)*spt))/s.duration)*s.scale;
  const wobble=periodicEvaluate(tables.periodic,s.wobbleFunction,(s.duration-f32(rem*spt))/s.wobblePeriod);
  const amp=(1-s.wobbleWeight)*a+wobble*a*s.wobbleWeight,translation=max0(amp*s.randomTranslation),rot=max0(amp*s.randomRotation);
  out.shake={amplitude:amp,translation,rotation:rot,response:s.start.response};
  // 1405B6FD0: only when the frame advanced; random axis rotation, then random translation.
  if(dt>0&&(rot!==0||translation!==0)){
   const r=rot!==0?rotation(randomDirection(tables,rng),Math.sin(rot),Math.cos(rot)):[[1,0,0],[0,1,0],[0,0,1]];
   const t=translation!==0?randomDirection(tables,rng).map(x=>x*translation):[0,0,0];
   compose(r,t);
  }
 }
 if(out.impulse||out.shake)out.matrix={rows:m,position:pos};
 return out;
}
// camera * effect (14041F5E0): basis = {forward,left,up,position} world vectors.
export function applyCameraEffect(basis,matrix){
 const {forward:F,left:L,up:U,position:P}=basis,w=v=>[0,1,2].map(i=>F[i]*v[0]+L[i]*v[1]+U[i]*v[2]);
 return {forward:w(matrix.rows[0]),left:w(matrix.rows[1]),up:w(matrix.rows[2]),position:P.map((x,i)=>x+w(matrix.position)[i])};
}

// player_effect_render 1405B8450 -> 1408D74F0 with blend mode 1408A1990(ebx): the flash colour
// (8-bit truncated, 1405C93E0) is drawn only when its alpha byte > 0. The display RTV is sRGB, so
// colours are encoded for CSS; CSS blends in sRGB (the native blend is linear): approximate.
const enc=v=>v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055;
const byte=v=>Math.trunc(Math.min(1,max0(v))*255)/255;
// MCC player_effect_render 1801B34BC: flash type -> blend mode (halo3.dll 180277D38 table, see
// chud-pass.js) and vertex colour (a, r, g, b) x intensity I, packed by truncation (x 255.0 at
// 180847428) into one D3DCOLOR; drawn as a full-screen quad only when the alpha byte > 0.
// Types 1 and 3 lerp the colour toward 1 by (1 - I); type 5 scales alpha by I twice; type 6
// keeps the colour and uses (1 - I) x alpha.
export function screenFlashPass(flash){
 if(!flash)return {drawn:false,reason:'no-active-screen-flash'};
 const [a,r,g,b]=flash.color,I=flash.intensity,lerp=v=>v*I+1-I;let blendMode,c;
 switch(flash.type){
  case 0:blendMode=1;c=[r*I,g*I,b*I,a*I];break;
  case 1:blendMode=2;c=[lerp(r),lerp(g),lerp(b),lerp(a)];break;
  case 2:blendMode=3;c=[r,g,b,a*I];break;
  case 3:blendMode=4;c=[lerp(r),lerp(g),lerp(b),lerp(a)];break;
  case 4:blendMode=6;c=[r*I,g*I,b*I,a*I];break;
  case 5:blendMode=7;c=[r*I,g*I,b*I,a*I*I];break;
  case 6:blendMode=10;c=[r,g,b,(1-I)*a];break;
  default:return {drawn:false,reason:'screen-flash-type-'+flash.type+'-unsupported'};
 }
 const color=c.map(byte);
 if(!(color[3]>0))return {drawn:false,reason:'zero-alpha-byte',blendMode};
 return {drawn:true,reason:null,blendMode,color,type:flash.type,response:flash.response};
}
// With the CHUD pass active the flash is a compositor layer drawn after the CHUD and the UI
// screen; the CSS layers then stay empty.
const flashLayer={name:'screen-flash',order:90,kind:'flash',visible:false,blendMode:null,color:null};
export function screenFlashLayers(flash){
 const compositor=chudCompositor();compositor.setLayer('screen-flash',flashLayer);
 if(compositor.active()){
  const pass=screenFlashPass(flash);
  Object.assign(flashLayer,{visible:pass.drawn,blendMode:pass.blendMode??null,color:pass.color??null});
  return {layers:[],reason:pass.reason,chudPass:pass};
 }
 flashLayer.visible=false;
 if(!flash)return {layers:[],reason:'no-active-screen-flash'};
 const [a,r,g,b]=flash.color,I=flash.intensity,rgb=[r,g,b];let src,alpha,blend,extra=null;
 switch(flash.type){
  case 0:src=rgb.map(x=>x*I);alpha=a*I;blend='plus-lighter';break;             // add: ONE/ONE
  case 1:src=rgb.map(x=>x*I+1-I);alpha=a*I+1-I;blend='multiply';break;         // multiply: DEST_COLOR/ZERO
  case 2:src=rgb;alpha=a*I;blend='normal';break;                               // alpha blend
  case 4:src=rgb.map(x=>x*I);alpha=a*I;blend='lighten';break;                  // max: ONE/ONE MAX
  case 5:src=rgb.map(x=>x*I);alpha=a*I*I;blend='plus-lighter';extra=1-byte(alpha);break; // multiply add: ONE/INV_SRC_ALPHA
  case 6:src=rgb;alpha=(1-I)*a;blend='normal';break;                           // inv alpha blend: INV_SRC_ALPHA/SRC_ALPHA
  default:return {layers:[],reason:'screen-flash-type-'+flash.type+'-unsupported'}; // 3 double multiply: 2*src*dst
 }
 if(!(byte(alpha)>0))return {layers:[],reason:'zero-alpha-byte'};
 const css=v=>Math.round(enc(byte(v))*255),color=`rgb(${src.map(css).join(' ')})`;
 const layers=[];
 if(extra!==null)layers.push({background:`rgb(${[extra,extra,extra].map(css).join(' ')})`,opacity:1,blend:'multiply'});
 layers.push({background:color,opacity:blend==='normal'?(flash.type===6?1-byte(alpha):byte(alpha)):1,blend});
 return {layers,reason:null};
}
