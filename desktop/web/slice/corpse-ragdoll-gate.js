// When a dead MP biped becomes a ragdoll. Traced from halo3.dll (dead update
// 3d2a54, gate 3d1d28, budget f1398); see
// docs/halo3-death-ragdoll-engine-trace-2026-10-22.md. Until the gate tick the
// corpse plays its death animation along the recorded corpse path.
//
// A film decoded with corpse spin rows (track.spin) records the ragdoll start:
// replicated angular velocity begins on that tick and only ragdolls have it.
// Without that evidence the gate and budget are predicted from the authored
// clip keyframes and recorded corpse lifetimes.
// predictedHoldTicks: slot release is not traced. Recorded spin lasts a median
// 188 ticks (Construct, 94 corpses; never more than 4 at once), so a predicted
// ragdoll holds its slot for the viewer's 300-tick simulation window.
const RAGDOLL_GATE=Object.freeze({noKeyframeSeconds:.3,animationFps:30,maximumRagdolls:5,naturalRagdollLimit:4,predictedHoldTicks:300});
// Death ping types picked by a5b440 when a hit kills (b20dd0 tables 12E0348/
// 12E0368): 3 soft kill (landing_dead with the s_kill label), 5 airborne_dead,
// 6 plain landing_dead, 7 hard kill (h_kill). Type 7 needs the unit's hard death
// threshold (+0x170) above 0, and mp_masterchief's is 0, so multiplayer kill
// clips are s_kill only. The film's damage_aftermath field44 already carries
// the chosen ping type: do not reconstruct the living motor merely to choose
// between a recorded soft kill and airborne death. Subsequent support-driven
// airborne/landing transitions still need the unrecorded contact state.
const DEATH_PING=Object.freeze({soft:3,airborne:5,plain:6,hard:7,plainAccelerationThreshold:10});
// Forced ragdoll reason (biped +0x20E). A set reason skips the support test and
// the keyframe/0.3 s/airborne wait (gate b2632b) and uses the full budget of 5.
// The melee kill path sets 2 (a59cf5); the damage-aftermath event carries it at
// +0x48 (shipped apply 84f25), decoded as field48. Construct: all 3 melee kills
// (field48 2) ragdoll on the death tick. Collision kills set 4 (6758bf) but no
// film here shows one. Weapon kills carry field48 1 and still wait for their
// keyframes in recorded films (87 of 87), so 1 is not treated as forced.
const FORCED_RAGDOLL=Object.freeze({melee:2});
// The ragdoll switch MCC playback draws is the playback machine's own gate
// (dead update B24180 -> B26100, retail 3D1D28); it never reads replicated
// angular velocity. The film's spin rows are the host's switch. Event +0x48 is
// the "special-death-type" (3 bits, 0..4; H3EK event reader 2983FD/29842B,
// writer 297C29). The client apply stores any nonzero value in biped +0x20E
// (H3EK 298A03, retail 84F2B; bipeds only, header type 0), and the gate treats
// any nonzero +0x20E as forced (B2613B / 3D1D82). On the dedicated host, +0x20E
// is written by melee 2 (A59CF5), collision 4 (6758BF) and only a script
// command for 1 (A9CDF7 <- hs 79BB60), so its weapon kills (field48 1) wait for
// their keyframes while the playback client ragdolls them on the death tick.
// For reason 0 both machines run the natural gate on contact state the
// viewer does not host (support 6C7620, airborne B23DA0); the host's recorded
// start stays the evidence for those. Opt out: HaloPrototype.nativeRagdollSwitch=false.
export const NATIVE_RAGDOLL_SWITCH=Object.freeze({rule:'playback-client gate B26100: nonzero replicated special-death-type forces the ragdoll on the death tick',flag:'nativeRagdollSwitch'});
// Used only without recorded evidence: the soft kill for the hit side.
const DEFAULT_SIDE_CLIP=Object.freeze({front:'s_kill:front:chest:var0',back:'s_kill:back:gut:var0',left:'s_kill:left:gut:var0',right:'s_kill:right:gut:var0'});
const NO_DAMAGE_CLIP='combat:any:landing_dead';
const PLAIN_DEATH_CLIP='combat:any:landing_dead';
const AIRBORNE_DEATH_CLIP='combat:any:airborne_dead';
// Damage parts (NUMBER_OF_DAMAGE_PARTS 11). The host fills the kill ping's region
// (message 7 byte +5, posted at H3EK a5c9b6) from damage data +0x38, which a747d0
// takes from global_damage_nodes_block[hit node].runtime damage part. That part
// is the first strstr match of the node name (or its nearest named parent)
// against table 16EFD30, searched from part 10 down: 0 spine/pelvis, 1 spine1,
// 2 head/neck, 3-4 left arm/hand, 6 left leg, 7-8 right arm/hand, 10 right leg
// (5 and 9 are never reached). The damage-aftermath event carries it at +0x40,
// decoded as field40 = part + 1 (0 = NONE; b0db80 turns NONE into 0).
// 691F40 falls back through 16C7BE0 when the graph has no clip for the part.
const DAMAGE_PART_REGION=Object.freeze(['gut','chest','head']);
const DAMAGE_PART_FALLBACK=Object.freeze([2,0,1,1,3,0,5,1,7,0,9]);
const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];
const LAUNCHED_AIRBORNE_PUSH=.5,byNameClip=(clips,name)=>clips.find(c=>c.name===name)??null;

// Engine 3d1d28 waits until the current clip has reached its first primary
// (type 0) and first secondary (type 1) keyframe; a clip with neither waits 0.3 s.
function keyframeGateFrame(clip){
 const first=type=>clip.frameEvents.find(e=>e.type===type)?.frame;
 const frames=[first(0),first(1)].filter(Number.isInteger);
 return frames.length?Math.max(...frames):null;
}
function clipGateTicks(clip,rate){
 const frame=keyframeGateFrame(clip);
 return frame===null?Math.round(RAGDOLL_GATE.noKeyframeSeconds*rate):Math.ceil(frame*rate/RAGDOLL_GATE.animationFps);
}
// airborne_dead (state 0x4F) loops; kill clips and landing_dead hold their last
// sample. Native channel setter 26B294 wraps at frameCount, not frameCount-1,
// so the final sample lasts a full frame before returning to frame zero.
// Both installed Spartan and Elite airborne_dead assets have LoopFrameIndex 0.
export function deathClipFrame(clip,ageTicks,rate){
 const frame=Math.max(0,ageTicks*RAGDOLL_GATE.animationFps/rate);
 return Math.min(clip.frames-1,clip.name.endsWith(':airborne_dead')?frame%clip.frames:frame);
}
// Death ping entry blend. The ping's state request (ab1380 -> aae940 -> aaa020)
// keeps the 0.2667 s state-change time for landing_dead/airborne_dead, and state
// setup (6919c8 -> a4ee50 -> 697320) captures the object's node orientations,
// i.e. the last living pose. The manager interpolator (+0x68) is linear (type 0
// from 690110, 8240a0) and its start (824320) already advances one game tick.
// b20dd0's own 0.1333 s request is refused by 697320 while more time remains.
const DEATH_ENTRY_BLEND_SECONDS=4/15;
export function deathEntryBlendWeight(ageTicks,rate){return Math.min(1,Math.max(0,(ageTicks+1)/rate/DEATH_ENTRY_BLEND_SECONDS));}
// 2eb130: per node, translation and scale lerp from the captured pose toward the
// animated one; rotation is a normalized lerp on the nearer hemisphere (2f1040,
// then 2f0900). Poses are {nodes:[{name}],poses:[{p,q,s}]}; `animated` is
// blended in place.
export function blendDeathEntry(captured,animated,weight){
 if(weight>=1)return animated;
 const byName=new Map(captured.nodes.map((n,i)=>[n.name,i]));
 animated.nodes.forEach((n,i)=>{
  const from=captured.poses[byName.get(n.name)],to=animated.poses[i];if(!from)return;
  const a=from.q,b=to.q,sign=a.x*b.x+a.y*b.y+a.z*b.z+a.w*b.w<0?-weight:weight,keep=1-weight;
  to.q.set(a.x*keep+b.x*sign,a.y*keep+b.y*sign,a.z*keep+b.z*sign,a.w*keep+b.w*sign).normalize();
  to.p.set(from.p.x+(to.p.x-from.p.x)*weight,from.p.y+(to.p.y-from.p.y)*weight,from.p.z+(to.p.z-from.p.z)*weight);
  to.s=from.s+(to.s-from.s)*weight;
 });
 return animated;
}

function parseClip(clip){const m=/^(h_kill|s_kill):(front|back|left|right):(gut|chest|head)/.exec(clip.name);return m?{kind:m[1],side:m[2],region:m[3]}:null;}

// Animation damage direction, as b0db80 computes it from the damage vector and
// the unit's forward (2F3BA0: acos(d.f), negated when (d x f).up < 0). Back
// within 45 deg of the facing, front beyond 123.75 deg, else left (positive) or
// right. The graph orders directions front, left, right, back.
const BACK_LIMIT=0.785398,FRONT_LIMIT=2.15984;
function hitSide(shotDirection,facing){
 const length=Math.hypot(facing[0],facing[1])||1,fx=facing[0]/length,fy=facing[1]/length;
 const d=shotDirection,dot=Math.max(-1,Math.min(1,d[0]*fx+d[1]*fy));
 const angle=Math.acos(dot)*(d[0]*fy-d[1]*fx<0?-1:1);
 if(Math.abs(angle)<BACK_LIMIT)return 'back';
 if(Math.abs(angle)>FRONT_LIMIT)return 'front';
 return angle>0?'left':'right';
}
// a5b440 ping 6: the fatal damage effect's instantaneous acceleration (jpt! +0x40)
// is at least 10. `table` is the packaged death-ping-damage-effects.json.
function plainDeathDamage(table,mapSha256,damageTagIndex){
 const tags=table?.maps?.[mapSha256]?.plainDeathDamageTags;
 return !!tags&&Number.isInteger(damageTagIndex)&&tags.some(t=>t.index===damageTagIndex);
}

function fatalDamage(replay,datum,key){
 let fatal=null;
 for(const e of replay.events||[]){
  if(e.name!=='damage_aftermath'||e.participants?.find(p=>p.index===0)?.datum!==datum)continue;
  const at=[e.clock,e.order];if(compare(at,key)>0||key[0]-e.clock>3)continue;
  if(!fatal||compare(at,[fatal.clock,fatal.order])>=0)fatal=e;
 }
 if(!fatal)return null;
 const p=fatal.payload,direction=p?.field0c?.direction;
 const hitHeight=p?.['field18.present']&&p.field1c?.direction&&Number.isInteger(p.field28)?p.field1c.direction[2]*p.field28*25/4095:null;
 // Shipped apply 180084DB1 reads event+44, 180084DD5 writes reconstructed
 // damage data+4C, then 180084F03 calls the shared response 1803736D4.
 // This is the chosen ping, not a damage threshold or an airborne guess.
 const pingType=Number.isInteger(p?.field44)&&p.field44>=0&&p.field44<=7?p.field44:null;
 return {key:[fatal.clock,fatal.order],direction:Array.isArray(direction)?direction:null,hitHeight,damageTagIndex:p?.damage?.damageTagIndex??p?.damageDefinition?.tagIndex??null,ragdollReason:Number.isInteger(p?.field48)?p.field48:null,pingType,
  damagePart:Number.isInteger(p?.field40)?p.field40-1:null,
  // Hit node (retail aftermath +0x3C word, the node unit death stores at biped +0x518): taken to be
  // the 8-bit field42 minus one, 0 = none, like field40. Evidence: field42 is 16 on every head kill
  // of Guardian FDB647AF and the head is node 15 (the engine stores node 15 for a head hit on a
  // corpse), and the engine's per-body motion on four of those kills fits a head hit (correlation
  // 0.66-0.81) better than node 16, the right upper arm (0.35-0.67).
  hitNode:Number.isInteger(p?.field42)&&p.field42>0?p.field42-1:null,
  // Aftermath flag bits the damage acceleration 0x180373BEC tests: bit 7 enables it, bit 8 zeroes it.
  accelerationFlagged:p?.['field34.bit7']===1&&p?.['field34.bit8']!==1};
}

// 691F40: the clip for the damage part, else the part's fallback chain until it
// comes back to the part it started from.
function damagePartClip(candidates,part){
 const byRegion=new Map(candidates.map(c=>[parseClip(c).region,c]));
 const start=part>=0&&part<DAMAGE_PART_FALLBACK.length?part:0;
 for(let region=start,step=0;step<DAMAGE_PART_FALLBACK.length;step++){
  const clip=byRegion.get(DAMAGE_PART_REGION[region]);
  if(clip)return clip;
  region=DAMAGE_PART_FALLBACK[region];
  if(region===start)break;
 }
 return null;
}

// Clip choice for an MP Spartan: ping 6 plays plain landing_dead; otherwise ping 3
// plays the s_kill clip for the hit direction and damage part. s_kill has two
// front regions (gut, chest) and one gut clip for each other side. Films without
// field40 fall back to the front region whose keyframe gate matches the
// recorded ragdoll start.
// `names` (an Elite bundle's clipNames) replaces the masterchief landing_dead name; a bundle
// with names has no masterchief side-default table, and NONE resolves as part 0 (b0db80).
function chooseDeathClip(clips,{side=null,damagePart=null,recordedGate=null,plain=false,rate=60,names=null,pingType=null}={}){
 const byName=new Map(clips.map(c=>[c.name,c]));
 // H3EK b20dd0: state table 12E0368[5] = airborne_dead (4F), damage
 // label table 12E0348[5] = NONE. It starts at the death ping, regardless of
 // hit side, part, acceleration tag or the later replicated ragdoll tick.
 if(pingType===DEATH_PING.airborne)return {clip:byName.get(names?.airborne??AIRBORNE_DEATH_CLIP),source:'recorded-death-ping-5/engine-airborne-dead'};
 if(pingType===DEATH_PING.plain)return {clip:byName.get(names?.plain??PLAIN_DEATH_CLIP),source:'recorded-death-ping-6/plain-landing-dead'};
 // The replicated type is authoritative when available. The old acceleration
 // lookup is only a compatibility fallback for films without a death ping.
 if(pingType===DEATH_PING.soft)plain=false;
 if(plain)return {clip:byName.get(names?.plain??PLAIN_DEATH_CLIP),source:'engine-death-ping-6/plain-landing-dead'};
 if(!side)return {clip:byName.get(names?.noDamage??NO_DAMAGE_CLIP),source:'no-fatal-damage/engine-landing-dead'};
 const candidates=clips.filter(c=>{const info=parseClip(c);return info?.kind==='s_kill'&&info.side===side;});
 const partClip=Number.isInteger(damagePart)?damagePartClip(candidates,damagePart):null;
 if(partClip)return {clip:partClip,source:'engine-death-ping-3/damage-part-region'};
 if(recordedGate===null||!candidates.length)return names?{clip:damagePartClip(candidates,0),source:'engine-death-ping-3/damage-part-none'}:{clip:byName.get(DEFAULT_SIDE_CLIP[side]),source:'engine-death-ping-3/soft-kill-for-hit-side'};
 // A recorded start can be earlier than the keyframes (airborne or forced
 // ragdoll) but never later than one tick after them without another cause.
 const score=c=>{const gate=clipGateTicks(c,rate);return Math.abs(gate-recordedGate)+(gate<recordedGate-1?1000:0);};
 const best=candidates.map(c=>({c,s:score(c)})).sort((a,b)=>a.s-b.s)[0].c;
 const gate=clipGateTicks(best,rate);
 return {clip:best,source:'engine-death-ping-3/'+(Math.abs(gate-recordedGate)<=1?'recorded-ragdoll-start/keyframe-matched-region':gate>recordedGate?'recorded-ragdoll-start/early-airborne-or-forced':'recorded-ragdoll-start/later-than-keyframes')};
}

function hasRecordedCorpseSpin(replay){return (replay.tracks||[]).some(t=>Array.isArray(t.spin));}
// First replicated angular velocity of this object after its death boundary,
// before its corpse track ends.
function recordedRagdollStart(replay,datum,key){
 let first=null;
 for(const t of replay.tracks||[]){
  if(t.datum!==datum||!Array.isArray(t.spin))continue;
  for(const row of t.spin){if(compare(row.key,key)<0||t.end&&compare(row.key,t.end)>=0)continue;if(!first||compare(row.key,first)<0)first=row.key;}
 }
 return first;
}

function corpseDeaths(replay){
 // A corpse is the same object continuing on a new track after the player's
 // ownership ends (endReason ownership-change on the living track).
 const deaths=[];
 for(const living of replay.tracks||[]){
  if(living.endReason!=='ownership-change'||living.slot<0||!living.end)continue;
  const corpse=(replay.tracks||[]).find(t=>t!==living&&t.datum===living.datum&&compare(t.start,living.end)===0)??null;
  deaths.push({living,corpse,datum:living.datum,key:[...living.end]});
 }
 return deaths.sort((a,b)=>compare(a.key,b.key));
}

// Plans every corpse in the film. Keyed `${datum}:${deathClock}`. `damageEffects`
// is the packaged death-ping-damage-effects.json (ping 6 damage tags per map).
// undleFor(livingTrack) (optional) selects the species bundle per corpse; the ragdoll
// budget stays shared across species (f1398 counts every ragdoll).
export function planCorpseRagdolls(replay,defaultBundle,damageEffects=null,{bundleFor=null,nativeSwitch=true}={}){
 const rate=replay.rate?.value??60,evidence=hasRecordedCorpseSpin(replay),plans=new Map(),active=[];
 for(const death of corpseDeaths(replay)){
  const bundle=bundleFor?bundleFor(death.living):defaultBundle;if(!bundle)continue;const names=bundle.clipNames??null;
  const damage=fatalDamage(replay,death.datum,death.key);
  const aim=(death.living.aims||[]).filter(a=>compare(a,death.key)<=0).at(-1);
  const side=damage?.direction&&aim?hitSide(damage.direction,[aim[3],aim[4]]):null,high=damage?.hitHeight===null||damage?.hitHeight===undefined?null:damage.hitHeight>.5;
  const plain=!!damage&&plainDeathDamage(damageEffects,replay.map?.sha256,damage.damageTagIndex);
  const corpseEnd=death.corpse?.end?death.corpse.end[0]:Infinity;
  const reason=Number.isInteger(damage?.ragdollReason)?damage.ragdollReason:0;
  const clientForced=nativeSwitch&&reason!==0,forced=clientForced||reason===FORCED_RAGDOLL.melee;
  const pingType=damage?.pingType??null,recordedPing=[DEATH_PING.soft,DEATH_PING.airborne,DEATH_PING.plain].includes(pingType);
  const start=evidence?recordedRagdollStart(replay,death.datum,death.key):null;
  let {clip,source}=chooseDeathClip(bundle.clips,{side,damagePart:damage?.damagePart,plain,pingType,recordedGate:start?start[0]-death.key[0]:null,rate,names});
  // A species bundle can lack a requested route. Do not dereference a missing
  // clip or silently substitute a masterchief clip into a different skeleton.
  if(!clip)continue;
  // A soft-kill death whose own push lifts the biped off its support shows airborne_dead from the death tick, not the
  // s_kill clip. MEASURED 2026-12-07 against the MCC state recordings (baseline/mcc assembly + citadel): all 12 animated
  // ping-3 deaths with an upward push (first corpse velocity z minus last living z from +0.9 to +6.9 wu/s) keep the pelvis
  // on the object origin with the legs tucked, settled after ~16 ticks (the 0.2667 s state change); grounded ping-3
  // deaths (push z <= 0) stagger. The threshold between 0 and 0.9 is not covered by a recorded death. The engine's
  // support test itself (6C7620 / B23DA0) is not hosted; the film's velocity rows are the evidence. The ragdoll
  // correction predicate keeps the recorded ping (unchanged). Opt out: HaloPrototype.launchedAirborneDeath=false.
  let launchedAirborne=false;
  if(pingType===DEATH_PING.soft&&!forced&&globalThis.HaloPrototype?.launchedAirborneDeath!==false){
   const last=(death.living.motion||[]).filter(m=>!m.inherited&&compare(m.key,death.key)<=0).at(-1)?.velocity,first=(death.corpse?.motion||[]).find(m=>!m.inherited&&compare(m.key,death.key)>=0)?.velocity;
   const airborne=byNameClip(bundle.clips,names?.airborne??AIRBORNE_DEATH_CLIP);
   if(airborne&&first&&first[2]-(last?.[2]??0)>LAUNCHED_AIRBORNE_PUSH){clip=airborne;source='measured-launched-airborne-dead/'+source;launchedAirborne=true;}
  }
  if(recordedPing&&pingType===DEATH_PING.soft)source='recorded-death-ping-3/'+source;
  if(pingType!==null&&!recordedPing)source=`unresolved-recorded-ping-${pingType}/fallback/`+source;
  let gateTicks,ragdoll;
  const switchSource=clientForced?'native-client-forced-special-death-type-'+reason:null;
  // Playback-client forced switch: the first dead update after the death
  // boundary. With film evidence the budget count (+FB84) is not simulated.
  if(clientForced&&evidence){
   ragdoll=death.key[0]<corpseEnd;gateTicks=0;source+='/'+switchSource;
  }else if(evidence){
   ragdoll=!!start;gateTicks=start?start[0]-death.key[0]:clipGateTicks(clip,rate);
   if(forced)source+='/forced-melee-ragdoll';
   if(!start)source+='/no-recorded-ragdoll';
  }else{
   gateTicks=forced?0:clipGateTicks(clip,rate);
   if(forced)source+='/'+(switchSource??'forced-melee-ragdoll');
   // Budget f1398: natural deaths need fewer than 4 active of at most 5; a
   // forced ragdoll may use all 5.
   const clock=death.key[0]+gateTicks;
   ragdoll=clock<corpseEnd&&active.filter(r=>r.start<=clock&&clock<r.end).length<(forced?RAGDOLL_GATE.maximumRagdolls:RAGDOLL_GATE.naturalRagdollLimit);
   if(ragdoll)active.push({start:clock,end:Math.min(corpseEnd,clock+RAGDOLL_GATE.predictedHoldTicks)});
   source+=ragdoll?'/predicted-gate':'/predicted-no-ragdoll';
  }
  plans.set(`${death.datum}:${death.key[0]}`,Object.freeze({datum:death.datum,deathKey:death.key,corpseTrackId:death.corpse?.id??null,gateTicks,ragdoll,
   ragdollSwitch:switchSource??(evidence?'host-recorded-start':'authored-keyframes'),hostRagdollStartTicks:start?start[0]-death.key[0]:null,
   clip:{index:clip.index,name:clip.name,frames:clip.frames},species:bundle.species??'spartan',side,high,
   deathPing:recordedPing?pingType:plain?DEATH_PING.plain:side?DEATH_PING.soft:null,recordedPingType:pingType,deathPingSource:recordedPing?'film-replicated':'reconstructed-fallback',
   launchedAirborne,continuation:pingType===DEATH_PING.airborne?'unresolved-native-airborne-landing-channel':'reconstructed-death-channel',
   damageTagIndex:damage?.damageTagIndex??null,ragdollReason:damage?.ragdollReason??null,damagePart:damage?.damagePart??null,damageDirection:damage?.direction??null,damageHitNode:damage?.hitNode??null,damageAccelerationFlagged:damage?.accelerationFlagged??null,source,evidence:evidence?'recorded-corpse-spin':'authored-keyframes'}));
 }
 return plans;
}
// Replicated object-state corrections of a ragdolled corpse (retail 55B38 ->
// selector 57A24 -> dispatcher 57EA0; docs/death-airborne-handoff-trace-
// 2026-10-23.md "Replicated correction inputs"). `inputs` is the
// native-correction-film-updates.cjs shape: film game options, the corpse's
// nonzero +0x20E writes and its explicit updates keyed [clock, order].
// Proven inputs: simulation type from the film header (playback keeps the
// recorded options, H3EK 1402422B2); special player 111D90 needs engine 5
// (Forge) via 101144; multiplayer flag bit 11 (34B5E4) needs a multiplayer
// properties block, allocated only when the object definition has one
// (H3EK A46CE4 sizes +0x14E from definition +0xE0; mp_masterchief/mp_elite: 0);
// a nonzero retained reason makes predicate 58804 true (no writer clears it).
// Authority 1E364 is 1 only for the recording machine's own player unit
// (ED1CC), derived from the film machine table (correctionAuthority); an
// unresolved identity is refused, never defaulted. Updates at or before the
// gate tick reach the pre-ragdoll character body and are outside the bake.
// Inputs for replicatedCorrectionPlan from a decoded replay. Every explicit
// update of the corpse lifetime is joined from its position, object
// orientation, motion and spin rows by the exact [clock, order] key (inherited
// rows are not updates). `gameOptions` = {gameMode, gameSimulation, gameEngine}
// from the film header (flmh +0x120: +0, +1, variant +0x15F8).
export function corpseCorrectionInputs(replay,datum,deathClock,gameOptions){
 const corpse=(replay.tracks||[]).find(t=>t.datum===datum&&t.start?.[0]===deathClock);if(!corpse)return null;
 if(!Array.isArray(corpse.objectOrientations))throw Error('Corpse corrections need replicated object orientations');
 if(!gameOptions||!Number.isInteger(gameOptions.gameSimulation))throw Error('Corpse corrections need the film game options');
 const living=(replay.tracks||[]).find(t=>t!==corpse&&t.datum===datum&&t.end&&compare(t.end,corpse.start)===0)??null;
 const updates=new Map(),row=key=>{const id=key[0]+':'+key[1];if(!updates.has(id))updates.set(id,{key:[key[0],key[1]]});return updates.get(id);};
 // Position rows: [clock, order, update, x, y, z, sourceBit, saturated].
 for(const p of corpse.positions||[]){const u=row([p[0],p[1]]);u.update=p[2];u.position=[p[3],p[4],p[5]];u.positionSourceBit=p[6];if(p[7])u.positionSaturated=true;}
 for(const o of corpse.objectOrientations){const u=row(o.key);u.forward=[...o.forward];u.up=[...o.up];u.orientationSourceBit=o.sourceBit;u.update??=o.update;}
 for(const m of corpse.motion||[]){if(m.inherited)continue;const u=row(m.key);u.velocity=[...m.velocity];u.velocitySourceBit=m.sourceBit;}
 for(const s of corpse.spin||[]){if(s.inherited)continue;const u=row(s.key);u.angularVelocity=[...s.angularVelocity];u.spinSourceBit=s.sourceBit;}
 // Biped +0x20E writers (retail 84F2B event +0x48 when nonzero, 1F3E9C, 21FBFC,
 // 35C35F); none clears it, so the retained value is the last nonzero write.
 const reasonWrites=(replay.events||[]).filter(e=>e.name==='damage_aftermath'&&e.participants?.find(p=>p.index===0)?.datum===datum&&Number.isInteger(e.payload?.field48)&&e.payload.field48!==0)
  .map(e=>({key:[e.clock,e.order],value:e.payload.field48})).filter(w=>!living||compare(w.key,living.start)>=0).sort((a,b)=>compare(a.key,b.key));
 return {datum,name:corpse.name,deathClock,corpseTrack:{id:corpse.id,start:corpse.start,end:corpse.end},livingTrackStart:living?.start??null,gameOptions,reasonWrites,updates:[...updates.values()].sort((a,b)=>compare(a.key,b.key))};
}
// Authority from the film's own machine table: 1E364 -> 1E3B4 (unit player)
// -> ED1CC compares that player's machine identifier with the players-globals
// local machine (E3538 +0x72/+0x76), which H3EK 1403685B0 loads from the game
// options' local machine (+0xDDA/+0xDDB). Playback worlds (types 2, 5, 6) skip
// the network override 14019A970 (-> 14019AEA4). Returns null when the header
// fields are absent.
export function correctionAuthority(gameOptions,playerName){
 if(!gameOptions||typeof gameOptions.localMachineExists!=='boolean'||!Array.isArray(gameOptions.players))return null;
 const player=gameOptions.players.find(p=>p.name===playerName);if(!player)return null;
 return gameOptions.localMachineExists&&player.machineIdentifier===gameOptions.localMachineIdentifier?1:0;
}
// Teleporter entries for 13FBB4 (authority-1 corrections) from the film's
// decoded map variant: multiplayer object types 9 (two-way), 10 (sender) and 11
// (receiver). The channel compared at properties +5 is taken from the decoded
// sharedStorage field; that mapping is unproven, so replicatedCorrectionPlan
// refuses a nonempty list and only the empty list is consumed. Returns null
// when the map variant is not decoded. Construct reference film: 260 variant
// objects, types 0/1 only, so the list is proven empty.
export function corpseTeleporters(replay){
 const variant=replay?.mapVariant;if(variant?.status!=='decoded'||!Array.isArray(variant.objects))return null;
 return variant.objects.filter(o=>[9,10,11].includes(o?.properties?.type)).map(o=>{
  if(!Array.isArray(o.position)||!Number.isInteger(o.properties.sharedStorage))throw Error('Teleporter placement lacks position/channel');
  return {position:[...o.position],type:o.properties.type,channel:o.properties.sharedStorage,variantIndex:o.variantIndex??null};
 });
}
// corpse: the object is a dead unit. MEASURED on the MCC recording of Assembly 4127F544 (baseline, 12-06): from the first
// dead tick unit +0x178 (player) and +0x2A0 are NONE, so 1E3B4 finds no player and authority 1E364 is 0 even for the
// recording machine's own corpse (its ragdoll was hard-set at 0.47 wu error, impossible under authority 1's 3.0).
// airborneDead: the unit's animation state is airborne_dead / landing_dead (string ids 0x4F / 0x50, 38CBF4), which
// makes predicate 58804 true without a retained reason; the ragdoll keeps that state (measured: airborne death 5173
// stays 0.46-0.5 wu from the film rows without a hard set, above the 0.2 threshold of a false predicate). With a
// false predicate the soft threshold is 0.2 and mode 3 runs soft correction 58B50 (hosted in the helper).
// 58804 also tests object +0x110 bit 2 with the type callback (815730[type] +0x38); bit 2 is set on the dead unit
// (0xC) and the callback is not resolved statically: its result is taken from the same measurement (not true).
export function replicatedCorrectionPlan(inputs,{startClock,samples=301,authority,objectType=0,parented=false,corpse=false,airborneDead=null}={}){
 // Authority comes from the film's machine table or an explicit caller proof;
 // an unresolved identity is never assumed to be 0.
 const derived=correctionAuthority(inputs?.gameOptions,inputs?.name);
 if(corpse)authority=0;else if(authority===undefined||authority===null)authority=derived;
 if(authority===null)throw Error('Correction authority unresolved: film header machine identities unavailable for '+(inputs?.name??'corpse'));
 const options=inputs?.gameOptions;
 if(!corpse&&derived!==null&&derived!==authority)throw Error('Correction authority '+authority+' contradicts the film machine table ('+derived+')');
 const authoritySource=corpse?'dead unit has no player (unit +0x178 / +0x2A0 NONE, measured on MCC): 1E3B4 false, authority 0':derived===null?'explicit caller proof (no film machine table)':'film header local machine '+options.localMachineIdentifier+' vs player machine (1403685B0 -> 14034ADA0; ED1CC)';
 if(!options||options.gameSimulation!==4)throw Error('Replicated corrections hosted only for playback simulation type 4 (type 5 needs capsule overlap 1457B8)');
 if(options.gameEngine===5)throw Error('Forge special-player test 1116B0 is not hosted');
 if(![0,1,2].includes(authority))throw Error('Explicit correction authority required');
 // Authority 1 below the hard threshold keeps the update only for a teleport
 // pair (13FBB4 over the game-engine object list): the caller must supply that
 // list (types 9/10/11 with channel and position), even when empty.
 const teleporters=Array.isArray(inputs?.teleporters)?inputs.teleporters:null;
 if(authority===1&&!teleporters)throw Error('Authority 1 corrections need the game-engine teleporter list (13FBB4)');
 if(authority===1&&teleporters.length)throw Error('Authority 1 teleporter channel unproven: map variant sharedStorage is not traced to object properties +5 (13FBB4); '+teleporters.length+' teleporter(s) present');
 const writes=[...(inputs.reasonWrites||[])].sort((a,b)=>compare(a.key,b.key));
 const reasonAt=key=>{let value=0;for(const w of writes)if(compare(w.key,key)<=0)value=w.value;return value;};
 const byClock=new Map(),skipped=[];
 for(const u of inputs.updates||[]){
  const clock=u.key[0];if(clock<=startClock||clock>startClock+samples-1)continue;
  const reason=reasonAt(u.key);
  if(!reason&&typeof airborneDead!=='boolean'){skipped.push({key:u.key,reason:'retained ragdoll reason zero: predicate 58804 needs the unit animation state (airborne_dead / landing_dead)'});continue;}
  const predicate=!!reason||airborneDead;
  const orientation=Array.isArray(u.forward)&&Array.isArray(u.up);
  const update={position:u.position??null,forward:orientation?u.forward:null,up:orientation?u.up:null,velocity:u.velocity??null,angularVelocity:u.angularVelocity??null};
  if(!update.position&&!orientation&&!update.velocity&&!update.angularVelocity)continue; // 55B7F: flags & 0x36
  const selector={simulationType:4,authority,parented,objectType,predicate,reasonNonzero:!!reason,specialPlayer:false,specialPlayerLocal:false,multiplayerFlag11:!!corpse,timestampElapsedSeconds:null,
   // Unit +408 writer untraced: the helper refuses when the 2.5x scale would change an authority 1/2 mode.
   timestampKnown:authority===0,...(authority===1?{teleporters}:{})};
  if(!byClock.has(clock))byClock.set(clock,[]);byClock.get(clock).push({key:u.key,reason,selector,update});
 }
 for(const list of byClock.values())list.sort((a,b)=>compare(a.key,b.key));
 return {updatesAt:clock=>byClock.get(clock)??[],count:[...byClock.values()].reduce((n,l)=>n+l.length,0),skipped,lastClock:byClock.size?Math.max(...byClock.keys()):null,
  provenance:{rule:'57A24/57EA0 retail selector and dispatcher; mode 1/2 hard setter 58890 and mode 3 soft correction 58B50 hosted natively',simulationType:4,authority,authoritySource,
   specialPlayer:'false: game engine '+options.gameEngine+' is not Forge (101144 == 5)',multiplayerFlag11:corpse?'true for a corpse, MEASURED not traced: MCC let the 4104 Assembly corpse drift to 0.495 wu from its film row and snapped on the next update (57B89 branch: hard 1.0, soft 0.5; without it the soft threshold would be 0.2)':'false: biped definition has no multiplayer object block',predicate:'per update: true with a retained nonzero +20E'+(typeof airborneDead==='boolean'?', otherwise '+airborneDead+' (animation state airborne_dead / landing_dead: '+airborneDead+')':''),
   timestamp:authority===0?'irrelevant for authority 0 (scales only the 57B65 threshold)':'unknown: unit +408 writer untraced; the helper refuses when the 2.5x scale would change the mode',
   teleporters:authority===1?'proven empty: decoded map variant has no type 9/10/11 objects (13FBB4 never keeps a below-threshold update)':'not consulted for authority '+authority}};
}
// Halo real_matrix4x3 (scale, forward, left, up, position) from a column-major
// 4x4 with uniform scale.
export function haloMatrixFromColumns(e){
 const s=Math.hypot(e[0],e[1],e[2]);
 return [s,e[0]/s,e[1]/s,e[2]/s,e[4]/s,e[5]/s,e[6]/s,e[8]/s,e[9]/s,e[10]/s,e[12],e[13],e[14]];
}
// Plan for a death boundary not matched to a recorded corpse handoff.
export function fallbackCorpsePlan(bundle,death,rate=60){
 const clip=bundle.clips.find(c=>c.name===(bundle.clipNames?.noDamage??NO_DAMAGE_CLIP));
 return Object.freeze({datum:death.track?.datum??null,deathKey:death.key,corpseTrackId:null,gateTicks:clipGateTicks(clip,rate),ragdoll:true,
  clip:{index:clip.index,name:clip.name,frames:clip.frames},species:bundle.species??'spartan',side:null,high:null,damageTagIndex:null,source:'unmatched-death/engine-landing-dead',evidence:'authored-keyframes'});
}
