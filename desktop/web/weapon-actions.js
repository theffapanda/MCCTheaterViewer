// Pure, seekable action timeline. Rendering/audio consume this; neither owns time.
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./roster.js'):root.HaloRoster);if(typeof module==='object'&&module.exports)module.exports=api;else root.HaloWeaponActions=api;})(globalThis,function(Roster){
 'use strict';
 const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1],key=e=>[e.clock,e.order??0];
 function at(rows,k){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>1;if(cmp(rows[m].key,k)<=0)lo=m+1;else hi=m;}return rows[lo-1];}
 const weapon=i=>i?.weapons?.[i.primary],identity=i=>i&&weapon(i)?.tagIndex!=null?`${i.primary}:${weapon(i).tagIndex}`:null;
 // Damage effect tag -> profiles of the installed weapons whose melee damage parameters
 // reference it as a damage effect (the *Damage fields of weapon-state.json
 // weapons[tag].melee, read from the loaded map; *Response fields are not damage).
 function meleeDamageRoutes(weaponState,replay,tags){
  const routes={};
  if(weaponState?.schema!=='mcc-weapon-state-assets/v1'||weaponState.sourceMapHash!==replay?.map?.sha256)return routes;
  for(const [tagIndex,definition]of Object.entries(weaponState.weapons||{})){
   const id=tags[tagIndex];if(!id)continue;
   for(const [field,ref]of Object.entries(definition.melee||{})){
    if(!field.endsWith('Damage')||ref?.group!=='jpt!'||!Number.isInteger(ref.tagIndex))continue;
    const ids=routes[ref.tagIndex]??=[];if(!ids.includes(id))ids.push(id);
   }
  }
  return routes;
 }
 function create(replay,registry,metadata,options={}){
  const tags=registry.maps?.[replay.map.sha256]?.tags||{},rate=60,tracks=new Map(),all=[];
  // Native E7EFC/E865C consumes player control bit5 and dispatches action0x3C
  // through 379C44. This proves a request, not acceptance or graph/RNG variant.
  const meleeRequests=[],reloadRequests=[],throwRequests=[],desiredCommands=[],lungeRequests=[],previousInputs=new Map();
  const roster=Roster.forReplay(replay);
  // Playback runs with the recording's game options (flmh +0x120): mode 2, simulation 4 (dist.
  // client). Local players are those on the film's local machine (player +0x14/+0x18 compared by
  // 0x1800E3538); the recorder's commands drive its unit before the server echo arrives.
  // Opt-in (options.nativeRecorderActions): the recorder command/fire and forced-remote-switch
  // reconstruction changed first-person animation and weapon audio and is not yet checked
  // against MCC theater audio/video. Without it, every switch, throw, melee and recorder fire
  // comes from the replicated inventory as in the prior release.
  const gameOptions=options.nativeRecorderActions===true?replay.gameOptions||null:null,localMachine=gameOptions?.localMachineIdentifier;
  const localSlots=new Set(localMachine?(gameOptions.players||[]).filter(p=>p.machineIdentifier===localMachine).map(p=>p.index):[]);
  // Unit action update 0x18034EF97..F00B: in game mode 2 with simulation 4 the weapon switch
  // (action 0x36/0x37) is forced (+4/+5 = 1) for a unit without a player or whose player is not
  // local. The forced start 0x1803B0198 -> 0x1803AF7DC completes the put-away at once
  // (0x1803AF89A -> 0x1803AF992 -> 0x1803AF9C0) and equips (0x1803AFBE8 copies +0x266 -> +0x262).
  const forcedRemoteSwitch=gameOptions?.gameMode===2&&gameOptions?.gameSimulation===4;
  // slice/recorder-fire-simulation.js result (or null): the recorder's barrel-loop fires and the
  // weapons whose shots it resolves.
  const recorderFire=options.nativeRecorderActions===true?options.recorderFire??null:null;
  // Another player's continuous-prediction barrel (plasma rifle, spiker, SMG, sentinel beam, ...): the client fires it
  // itself through the same weapon update and fire call as the recorder's (recorder-fire-simulation.js remoteTracks,
  // shot.remote), so the film has no weapon_fire event for it. Those shots drive the same fire actions as the recorder's
  // below, and a replicated magazine or battery drop of a weapon they fire is the echo of those shots, not a shot.
  const remoteShots=trackId=>recorderFire?.remoteTracks?.get?.(trackId)?.shots||[];
  const remoteFired=new Set((recorderFire?.shots||[]).filter(s=>s.remote&&!s.empty).map(s=>s.trackId+':'+s.weaponTagIndex));
  // Remote shots the film shows did not fire (track:weaponSlot:barrel:tick, the replay-audio.js remote-fire key, which drops
  // their sound): shots dropped below inside a running reload, throw or melee whose magazine weapon spent no replicated round
  // within REMOTE_ROUND_LAG ticks. A remote magazine weapon's replicated loaded count drops with each simulated shot, 3 ticks
  // before to 3 after it (Assembly 4127F544: 303/303 kept spiker/SMG shots; Guardian FDB647AF: 1129/1144 kept AR/needler/
  // spiker/SMG shots). Inside such actions 31 of 34 shots had no drop; the 3 with one sit on the action's first or last tick
  // and keep their sound. A battery weapon's rows carry no per-shot count: no evidence, the sound stays.
  const REMOTE_ROUND_LAG=3,suppressedRemoteShots=new Set();
  const suppressRemoteShot=(a,rows)=>{
   if(a.kind!=='fire'||!a.remoteShot||metadata.profiles[a.profileId]?.ammoMode!=='magazine')return;
   const w=r=>r?.weapons?.[a.slot],t=a.start[0];
   for(let i=1;i<rows.length;i++){const r=rows[i],p=rows[i-1];if(r.key[0]<t-REMOTE_ROUND_LAG)continue;if(r.key[0]>t+REMOTE_ROUND_LAG)break;
    if(tags[w(r)?.tagIndex]===a.profileId&&w(p)?.tagIndex===w(r).tagIndex&&w(r).loaded<w(p).loaded)return;}
   suppressedRemoteShots.add(a.trackId+':'+a.slot+':'+(a.payload?.barrel||0)+':'+t);
  };
  // Tracks by player slot, in film order (the lookup below runs for every input record of the film).
  const slotTracks=new Map();for(const t of replay.tracks){const list=slotTracks.get(t.slot);if(list)list.push(t);else slotTracks.set(t.slot,[t]);}
  for(const frame of replay.playerInputFrames||[]){
   for(const input of frame.actions||[]){
    const prior=previousInputs.get(input.player),pressed=Math.floor(input.controls/32)%2===1;
    const owner=roster.atSlot(input.player,frame.key);
    const track=owner&&slotTracks.get(input.player)?.find(t=>t.playerId===owner.identifier&&cmp(t.start,frame.key)<=0&&(!t.end||cmp(frame.key,t.end)<0));
    previousInputs.set(input.player,{input,frame,owner,track});
    // E7C68 turns actionFlags bit12's rising edge into bit14; E816A
    // routes that edge to the primary-hand reload. A later magazine refill
    // corroborates the request even when reserve replication stays unchanged.
    if(track&&owner&&prior&&prior.owner?.identifier===owner.identifier&&prior.owner.epoch===owner.epoch&&prior.track===track&&prior.frame.update+1===frame.update&&(input.actionFlags&0x1000)&&!(prior.input.actionFlags&0x1000)){
     const inv=at(track.inventory||[],frame.key);
     reloadRequests.push({key:[...frame.key],trackId:track.id,slot:inv?.primary,profileId:tags[weapon(inv)?.tagIndex],sourceBit:input.sourceBit});
    }
    const consecutive=track&&owner&&prior&&prior.owner?.identifier===owner.identifier&&prior.owner.epoch===owner.epoch&&prior.track===track&&prior.frame.update+1===frame.update;
    // Throw grenade: E7EFC 0x1800E8926..E893F requests unit action 0x38 (start 0x1803B1A4C,
    // definition 0x1808B32B8) while command control bit 29 (0x20000000) is set; E7C68 has already
    // removed held bits of mask 0xF0800074 (bit 29 included), so only a rising edge requests.
    // 0x1800E8914 clears the bit first when the hand-0 weapon definition +0x18C has 0x180 set.
    // Only the recorder's (local machine) throws lack unit_throw_initiate events; remote throws
    // arrive as events. Films: Construct slot 2 24/24 edges -> owned grenade projectile +15..+19
    // ticks, 0 initiates; Cyberdyne slot 0 32/33 (the miss has command grenade -1), 0 initiates.
    const throwBit=v=>Math.floor(v/0x20000000)%2===1;
    if(consecutive&&localSlots.has(input.player)&&throwBit(input.controls)&&!throwBit(prior.input.controls))
     throwRequests.push({key:[...frame.key],update:frame.update,sourceBit:input.sourceBit,controlBit:29,nativeActionId:0x38,playerSlot:input.player,trackId:track.id,requestedGrenade:input.grenade});
    // Use equipment: E7EFC 0x1800E8395..E83B7 calls 0x180357814(unit) while command control bit 4 is set (bit 4
    // is in E7C68's held mask 0xF0800074, so only a rising edge requests). That activates the unit's equipment
    // (+0x288) through 0x18038434C, which for a spawner type requests unit action 0x39 with the equipment
    // definition (0x1803845D3); its start 0x1803B2740 plays the throw animation (0x180382D88 type 0x1F) and, on
    // the authority machine, sends unit_throw_initiate (throw type 1) instead of receiving it.
    if(consecutive&&localSlots.has(input.player)&&(input.controls&16)&&!(prior.input.controls&16))
     throwRequests.push({key:[...frame.key],update:frame.update,sourceBit:input.sourceBit,controlBit:4,nativeActionId:0x39,playerSlot:input.player,trackId:track.id,equipment:true});
    // Command desired slots: E8DD8 -> 0x180350ED4 writes unit +0x264..+0x267 (weapon set word,
    // desired hand slots) when the command weapon set equals the unit's (0x180350F39..4A).
    if(track&&prior&&prior.track===track&&Number.isInteger(input.weapon1)&&input.weapon1!==prior.input.weapon1)
     desiredCommands.push({key:[...frame.key],trackId:track.id,slot:input.player,weapon1:input.weapon1,weaponSet:input.weaponSet});
    // Lunge request: control bit 6 (edge-only in E7C68's 0x74 mask) accompanies the fire input of a
    // melee-only weapon; E7EFC 0x1800E8524 turns its edge into melee type 2 or 3 (see lungeWeapons).
    const lungeBit=v=>Math.floor(v/64)%2===1;
    if(consecutive&&localSlots.has(input.player)&&lungeBit(input.controls)&&!lungeBit(prior.input.controls))
     lungeRequests.push({key:[...frame.key],update:frame.update,sourceBit:input.sourceBit,controlBit:6,nativeActionId:0x3c,playerSlot:input.player,trackId:track.id});
    // A button edge requires two consecutive records for the same membership
    // interval and live track. Slot reuse, rejoin and respawn cannot supply a baseline.
    if(!pressed||!prior||!owner||prior.owner?.identifier!==owner.identifier||prior.owner.epoch!==owner.epoch||prior.track!==track||prior.frame.update+1!==frame.update||Math.floor(prior.input.controls/32)%2===1)continue;
    if(!track)continue;
    const inventory=at(recorderFire?.inventoryFor?.(track.id)??track.inventory??[],frame.key),profileId=tags[weapon(inventory)?.tagIndex]||null;
    meleeRequests.push({kind:'melee-request',key:[...frame.key],update:frame.update,sourceBit:input.sourceBit,controlBit:5,nativeActionId:0x3c,playerId:owner.identifier,playerSlot:input.player,trackId:track.id,lifetime:track.lifetime,profileId,slot:inventory?.primary??null,source:'recorded-player-control',animationResolved:false,unresolved:['native action acceptance/start','weapon graph availability and TLS+0x550 variant RNG']});
   }
  }
  const grenadeTags=metadata.grenadeTags?.[replay.map.sha256]||{},grenadeKinds=['frag','plasma','claymore','firebomb'];
  const meleeDamageTags=meleeDamageRoutes(options.weaponState,replay,tags),meleeHits=new Map();
  for(const hit of replay.combat?.damageEvents||[]){
   if(!hit.attacker||!meleeDamageTags[hit.damageTagIndex]||!(hit.body>0||hit.shield>0))continue;
   const list=meleeHits.get(hit.attacker)||[];list.push(hit);meleeHits.set(hit.attacker,list);
  }
  const clipMeta=(id,clip)=>metadata.profiles[id]?.clips[clip];
  // Last tick of a throw's unit action (action 0x38, see the throw requests below): the unit's throw animation plays at
  // half a frame per tick and the action ends after its last frame. Without the unit clip, the first-person end.
  const unitThrowLast=a=>{const p=metadata.profiles[a.profileId],label=a.kind==='equipment'?'throw_equipment':'throw_grenade',body=p?.actionBodyClips?.[a.clip]||p?.thirdPersonAnimations?.[label],m=body?p?.bodyClips?.[body]:null,frames=m?Math.round(m.duration*30):0;return frames>1?a.start[0]+2*(frames-1):null;};
  const throwActive=(a,key)=>{const last=unitThrowLast(a);return last==null?cmp(key,a.end)<0:key[0]<=last;};
  // Per-weapon variants come from validated native metadata; never assume two.
  const configuredClips=(id,kind)=>{const value=metadata.profiles[id]?.actionClips?.[kind];return(Array.isArray(value)?value:value?[value]:[]).filter(n=>clipMeta(id,n));};
  const meleeClips=id=>configuredClips(id,'melee').length?configuredClips(id,'melee'):metadata.profiles[id]?.meleeClips||Object.keys(metadata.profiles[id]?.clips||{}).filter(n=>/^first_person melee_strike_\d+\.JMM$/.test(n)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
  // Fire variants. halo3.dll draws one at random by the graph's cumulative weights (sniper rifle var1 0.6, var2
  // 0.8, var3 1: 60/20/20), and the draw is not the simulation's. The film does carry the simulation's random seed
  // per tick (playerInputFrames[].simulationRandom; every pair of consecutive ticks of 6eef7f40 links through the
  // engine's generator, 88 draws on a quiet tick), but four of the recording player's 30 sniper shots fall where
  // every tick from two before to two after has exactly those 88 draws, and no fixed draw of the shot's tick or its
  // neighbours reproduces the 30 variants (best 24). The first-person draw is local to the viewing machine.
  // So the variant cannot be known per shot; the likeliest one is shown when there is a single likeliest
  // (film 6eef7f40, recording player's 26 sniper shots by their camera_control swing: 19 var1, 4 var2, 3 var3,
  // where the old shot-tick modulus matched 9). Equal odds keep the modulus.
  const variantPools=new Map();
  const likeliestVariants=(id,names)=>{
   const cacheKey=id+'|'+names.join('|');if(variantPools.has(cacheKey))return variantPools.get(cacheKey);
   const ws=options.weaponState,usable=ws?.schema==='mcc-weapon-state-assets/v1'&&ws.sourceMapHash===replay.map.sha256;
   const tag=usable?Object.keys(tags).find(k=>tags[k]===id&&ws.weapons?.[k]):null,animations=tag!=null?ws.graphs?.[ws.weapons[tag].firstPerson?.[0]?.animations?.tagIndex]?.animations:null;
   let pool=names;
   if(Array.isArray(animations)&&names.length>1){
    const odds=names.map(n=>{const a=animations.find(x=>x.name===n.replace(/\.JM.$/,'').replaceAll(' ',':'));if(!a||!(a.weight>0))return null;const before=animations.find(x=>x.nextAnimation===a.index);return a.weight-(before?.weight>0?before.weight:0);});
    if(odds.every(v=>v!=null)){const top=Math.max(...odds),best=names.filter((n,i)=>top-odds[i]<1e-6);if(best.length<names.length)pool=best;}
   }
   variantPools.set(cacheKey,pool);return pool;
  };
  const fireClip=(id,seed)=>{const configured=configuredClips(id,'fire'),names=configured.length?configured:Object.keys(metadata.profiles[id]?.clips||{}).filter(n=>/^first_person fire(?:_1)?(?: var\d+)?\.JMM$/.test(n)).sort(),pool=likeliestVariants(id,names);return pool[Math.abs(seed)%pool.length];};
  const actionClip=(id,kind,seed=0)=>{
   const configured=configuredClips(id,kind),names=configured.length?configured:[kind==='equipment'?'first_person throw_equipment.JMM':'first_person throw_grenade.JMM'].filter(n=>clipMeta(id,n));
   return names[Math.abs(seed)%names.length];
  };
  // Lunging melee-only weapons (energy sword). halo3.dll player control E7EFC 0x1800E83C3..E8738:
  // for a weapon whose definition +0x18C bit 18 (melee only, 0x180363D2C) is set, control bit 6
  // requests melee type 2 when the unit's lock target (0x180356010: unit +0x21C while +0x224 >= 1)
  // is farther than 0.9 m (0.81 at 0x180846E04), otherwise type 3 when bit 22 (allows unaimed
  // lunge) is set, else type 1; an empty weapon (0x1803636CC) melees with type 1 instead. Both
  // inputs need the weapon's ready-for-use flag (+0x171 bit 0) and a clear lunge cooldown (player
  // +0x46 = ticks(1.1) after a started type 2). Remote units arrive as unit_melee_initiate (event 17):
  // payload field00 = type, participant 1 = the lock target. Melee start 0x1803B497C: type 2 ->
  // melee_dash, type 3 -> melee_lunge_unaimed (airborne variants when 0x18038322C reports the unit
  // airborne), type 1 -> a melee_strike_N. The melee update 0x1803B51EC ends a dash when the
  // contact estimate 0x18037C2E8 is <= ticks(0.067) = 4 or negative, or after ticks(2.0) = 120, and
  // restarts it as melee_lunge; damage lands min(5, primary keyframe ticks) into the clip
  // (0x1803B524E). The Gravity Hammer and golf club take the same path (flags 0x444040: bits 18 and
  // 22; film asq_descent_B22D9270: 107 type 3, 18 type 2, 21 type 1 initiates, no weapon_fire). Their
  // first-person graphs have no melee_dash: the first-person state change (0x1802C2474 -> 0x18023120C)
  // returns without touching the channel when the graph lacks the animation, so the view keeps what it
  // showed until the dash restarts as melee_lunge.
  const MELEE_ONLY=1<<18,UNAIMED_LUNGE=1<<22,DASH_TICKS=120,LUNGE_COOLDOWN_TICKS=66,RECORDER_LUNGE_LEAD=2;
  const DASH='first_person melee_dash.JMM',LUNGE='first_person melee_lunge.JMM',UNAIMED='first_person melee_lunge_unaimed.JMM';
  const lungeWeapons=new Map();
  if(options.weaponState?.schema==='mcc-weapon-state-assets/v1'&&options.weaponState.sourceMapHash===replay.map.sha256)
   for(const [tagIndex,definition]of Object.entries(options.weaponState.weapons||{})){
    const id=tags[tagIndex],flags=definition.fire?.flags;
    if(!id||!Number.isInteger(flags)||!(flags&MELEE_ONLY)||lungeWeapons.has(id)||![LUNGE,UNAIMED].every(n=>clipMeta(id,n)))continue;
    lungeWeapons.set(id,{unaimed:!!(flags&UNAIMED_LUNGE),lungeDamage:definition.melee?.LungeMeleeDamage?.tagIndex??null});
   }
  const attackTicks=(id,clip)=>{const k=clipMeta(id,clip)?.markers.find(m=>m.type==='primary_keyframe');return k?Math.min(Math.round(k.seconds*rate),5):null;};
  const claimedLungeHits=new Set();
  const byDatum=new Map();for(const e of replay.events){const datum=e.participants?.[0]?.datum;if(!byDatum.has(datum))byDatum.set(datum,[]);byDatum.get(datum).push(e);}
  for(const track of replay.tracks){
   // The recorder's rows on the engine's hand timeline (recorder-fire-simulation.js inventoryFor).
   const rows=recorderFire?.inventoryFor?.(track.id)??track.inventory??[],events=(byDatum.get(track.datum)||[]).filter(e=>cmp(key(e),track.start)>=0&&(!track.end||cmp(key(e),track.end)<0)),candidates=[],switches=[];
   // Native91694: field00 is cancellation; field01/02 select equipped hands.
   // These inputs do not certify task acceptance. Preserve legacy events that
   // predate raw payload retention, but never reinterpret a native cancel.
   const nativeReload=e=>e.name==='weapon_reload'&&[e.payload?.field00,e.payload?.field01,e.payload?.field02].every(Number.isInteger);
   const reloadTargets=(e,slot)=>{if(!nativeReload(e))return true;const inv=at(rows,key(e));return !!(e.payload.field01&&slot===inv?.primary||e.payload.field02&&slot===inv?.secondary);};
   const reloadCancels=events.filter(e=>nativeReload(e)&&e.payload.field00!==0);
   const capReload=a=>{const cancel=reloadCancels.find(e=>cmp(key(e),a.start)>0&&cmp(key(e),a.end)<0&&reloadTargets(e,a.slot));if(cancel){a.end=key(cancel);a.cancelledBy=`${track.lifetime}:reload-cancel:${key(cancel).join(':')}`;a.cancelKey=key(cancel);}};
   const add=(kind,clip,id,start,source,extra={})=>{const m=clipMeta(id,clip);if(!m)return null;const end=[start[0]+m.duration*rate,-1],a={id:`${track.lifetime}:${kind}:${start.join(':')}:${id}`,kind,clip,profileId:id,trackId:track.id,lifetime:track.lifetime,lifetimeEnd:track.end||null,start:[...start],end,duration:m.duration,markers:m.markers||[],sounds:m.sounds||[],source,...extra};if(track.end&&cmp(track.end,a.end)<0)a.end=[...track.end];if(kind==='reload')capReload(a);if(cmp(a.start,a.end)>=0)return null;candidates.push(a);return a;};
   // Melee types 2/3 of a lunging weapon (lungeWeapons). The melee update checks elapsed == min(5,
   // keyframe ticks) before incrementing it (0x1803B5268..52E9). A strike or unaimed lunge starts in
   // player control, before its first update, so damage lands attack ticks after the start; the dash
   // restarts as melee_lunge inside an update, so its damage lands attack + 1 ticks after the lunge
   // starts, and the 2 s cap restarts it in tick start + 119. Without a contact the dash ends with
   // the lock target's lifetime or at that cap. The airborne choice (0x18038322C) is not in the film,
   // so the grounded clips stand in and say so.
   const lungeHits=(meleeHits.get(track.playerId)||[]).filter(h=>h.ownerSlot===track.slot&&cmp(h.key,track.start)>=0&&(!track.end||cmp(h.key,track.end)<0));
   const addLunge=(id,type,start,source,extra={})=>{
    const lead=extra.recorderLead||0,weapon=lungeWeapons.get(id),unresolved=[...(extra.unresolved||[]),'airborne variant (0x18038322C) not recorded: grounded clip'];
    if(!weapon)return null;
    if(type===3){
     const attack=attackTicks(id,UNAIMED)+lead,hit=lungeHits.find(h=>!claimedLungeHits.has(h)&&h.damageTagIndex===weapon.lungeDamage&&h.key[0]-start[0]===attack);
     if(hit)claimedLungeHits.add(hit);
     return add('melee',UNAIMED,id,start,source,{...extra,meleeType:3,attackTicks:attack,...(hit?{contactKey:[...hit.key]}:{}),unresolved});
    }
    const attack=attackTicks(id,LUNGE),delay=attack+1+lead,hit=lungeHits.find(h=>!claimedLungeHits.has(h)&&h.damageTagIndex===weapon.lungeDamage&&h.key[0]-delay>=start[0]&&h.key[0]-delay-start[0]<DASH_TICKS);
    let lunge=[start[0]+DASH_TICKS-1,-1],lungeStartSource='native-dash-cap-2s';
    if(hit){claimedLungeHits.add(hit);lunge=[hit.key[0]-delay,-1];lungeStartSource='recorded-lunge-damage';}
    else{
     const target=extra.targetDatum&&replay.tracks.find(t=>t.datum===extra.targetDatum&&cmp(t.start,start)<=0&&(!t.end||cmp(start,t.end)<0));
     if(target?.end&&cmp(target.end,lunge)<0){lunge=[...target.end];lungeStartSource='lock-target-lifetime-end';}
     unresolved.push('dash end: contact estimate 0x18037C2E8 not modelled');
    }
    if(cmp(lunge,start)<0)lunge=[...start];
    const common={...extra,meleeType:2,dashStart:[...start],lungeStart:[...lunge],lungeStartSource,unresolved};
    const dash=cmp(lunge,start)>0?add('melee',DASH,id,start,source,common):null;
    if(dash)dash.end=track.end&&cmp(track.end,lunge)<0?[...track.end]:[...lunge];
    return add('melee',LUNGE,id,lunge,source,{...common,attackTicks:delay,...(hit?{contactKey:[...hit.key]}:{})})||dash;
   };
   // A trigger-only heat model is useful diagnostic state, but the pinned MCC
   // Icebox view contradicts its predicted vent pose at 9:50. Only an accepted
   // native heat transition may replace the presented first-person action.
   // Keep modeled transitions in HaloSentinelInputState for source-labelled
   // inspection without presenting them as actual graph decisions.
   const sentinelTimeline=options.sentinelTimeline;
   const heatEvents=sentinelTimeline?.weaponHeatKnown===true?sentinelTimeline.heatTransitions?.filter(e=>
    e.trackId===track.id&&['native-weapon-heat','recorded-weapon-heat'].includes(e.source))||[]:[];
   for(const event of heatEvents){
    const clip=event.kind==='overheat'?'first_person overheating.JMM':'first_person o_h_exit.JMM';
    const action=add(event.kind,clip,'sentinel-gun',event.key,event.source,{slot:at(rows,event.key)?.primary??null,estimatedStart:true,reconstructed:true,heatAtTransition:event.heat,exactParity:false});
    if(action&&event.kind==='overheat'){
     const exit=heatEvents.find(e=>e.kind==='overheatExit'&&cmp(e.key,event.key)>0);
     if(exit&&cmp(exit.key,action.end)>0){action.end=[...exit.key];action.poseDuration=(exit.clock-event.clock)/rate;}
    }
   }
   // Films can retain Sentinel trigger samples without accepted-shot
   // records. Use the authored-rate request predicate for both the firing pose
   // and beam renderer. The unverified heat simulation stays diagnostic. One source
   // clip cycles through a run; its native graph arbitration remains unknown.
   const sentinelFireClip=clipMeta('sentinel-gun','first_person fire_1 var1.JMM')?'first_person fire_1 var1.JMM':fireClip('sentinel-gun',0);
   const sentinelPulseAt=sentinelTimeline?.acceptedFireVerified===true?sentinelTimeline.fireAt:sentinelTimeline?.requestedFireAt;
   if(sentinelPulseAt&&sentinelFireClip){
    const fireDuration=clipMeta('sentinel-gun',sentinelFireClip).duration;
    for(const span of sentinelTimeline.spans.filter(s=>s.trackId===track.id)){
     let first=-1,last=-1;
     const close=()=>{
      if(first<0)return;
      const start=[first,-1],held=at(rows,start),id=tags[weapon(held)?.tagIndex];
      if(id==='sentinel-gun'){
       const action=add('fire',sentinelFireClip,id,start,'recorded-primary-trigger/authored-spew-rate',{
        slot:held.primary,sourceBit:span.sourceBit,estimatedStart:true,reconstructed:true,exactParity:false,
        continuousFire:true,lastModeledShotClock:last,variantSource:'authored-var1/native-rng-unobserved'});
       if(action){const end=[last+fireDuration*rate,-1];action.end=track.end&&cmp(track.end,end)<0?[...track.end]:end;}
      }
      first=last=-1;
     };
     const pulseStep=sentinelTimeline.fireParameters?.get(span.weaponTagIndex)?.pulseStep??2;
     for(let tick=span.start;tick<span.end;tick++){
      if(sentinelPulseAt(span.lifetime,tick)!==true)continue;
      if(first>=0&&tick-last>pulseStep)close();
      if(first<0)first=tick;
      last=tick;
     }
     close();
    }
   }
   let prior=null;
   for(const row of rows){
    if(prior&&identity(prior)!==identity(row)&&identity(prior)&&identity(row)){
     const old=weapon(prior),next=weapon(row),from=tags[old.tagIndex],to=tags[next.tagIndex],replicated=[...row.key];
     const duration=clipMeta(from,'first_person put_away.JMM')?.duration||0;
     const explicit=events.filter(e=>e.name==='weapon_put_away'&&e.payload?.weaponSlot===prior.primary&&cmp(key(e),replicated)<=0&&replicated[0]-e.clock<=rate).at(-1);
     const previousSwitch=switches.at(-1)?.swap||track.start;
     // Film group 17 (unit +0x264 dword: set word, desired slots +0x266/+0x267) is the DESIRED
     // weapon. The unit action update (0x18034EF55..F013) requests switch action 0x36/0x37 in the
     // tick desired != current (+0x262/+0x263); +0x262 is written only by equip 0x1803AFBE8.
     const local=localSlots.has(track.slot);
     // A new object in the held slot (a pickup into the hand) drops the old weapon: no put-away, the new
     // weapon's ready starts on its draw tick (recorder-fire-simulation.js recorderUnitActions: drawn on F + 1;
     // film bffc84a3 1140 -> 1141; native keeps the assault rifle in its idle pose until then).
     if(!explicit&&prior.primary===row.primary&&old.tagIndex!==next.tagIndex){
      const pickup=recorderFire?.tracks?.get?.(track.id)?.switches?.find(s=>s.kind==='pickup'&&s.slot===row.primary&&s.weaponTagIndex===next.tagIndex&&s.draw===replicated[0]);
      add('ready','first_person ready.JMM',to,replicated,pickup?'recorder-fire-simulation pickup':'inventory-pickup',{swap:replicated,slot:row.primary,sourceBit:row.sourceBit,pickup:true});
      switches.push({start:replicated,swap:replicated,from,to,pickup:true});
     }else if(!explicit&&!local&&forcedRemoteSwitch&&track.slot>=0){
      // Forced remote switch: no lowering; current = desired and the ready label/animation
      // (0x1803AF764 / 0x180382D88 in 0x1803AFBE8) start in the replicated tick.
      add('ready','first_person ready.JMM',to,replicated,'native-forced-switch',{swap:replicated,slot:row.primary,sourceBit:row.sourceBit,switchRule:'0x18034EFF7 force -> 0x1803AF992 -> 0x1803AFBE8'});
      switches.push({start:replicated,swap:replicated,from,to,forced:true});
     }else{
      // Local (recorder) switch: not forced. Start 0x1803B0198 -> 0x1803AF7DC begins the unit
      // put-away animation (0x180382D88, type 0x1B, 0.2666667 s blend); equip 0x1803AFBE8 runs
      // from action definition +0x18 (0x1803B0324) when that animation finishes (animation
      // update 0x180399FFC -> 0x180382FA4) or from +0x20 (0x1803B02D0) when the action is stopped
      // (0x180383094). The switch starts in the recorder's command tick, ahead of the echo.
      let swap=replicated,lower=null,timing=null;
      if(!explicit&&local){
       const command=desiredCommands.filter(c=>c.trackId===track.id&&c.weapon1===row.primary&&cmp(c.key,replicated)<=0&&replicated[0]-c.key[0]<=rate&&cmp(c.key,previousSwitch)>=0).at(-1);
       const bodyClip=metadata.profiles[from]?.thirdPersonAnimations?.put_away,bodyMeta=bodyClip?metadata.profiles[from]?.bodyClips?.[bodyClip]:null;
       if(command&&bodyMeta?.duration>0){
        const following=rows.find(r=>cmp(r.key,replicated)>0&&identity(r)!==identity(row));
        swap=[command.key[0]+Math.round(bodyMeta.duration*rate),-1];
        if(following&&cmp(following.key,swap)<0)swap=[...following.key];
        if(cmp(swap,replicated)<0)swap=[...replicated];
        // halo3.dll starts the put-away on the tick after the command (758 -> 759 in film 6eef7f40, every
        // command switch of the recording player); the hand changes round(duration * 60) ticks after the command.
        lower=[command.key[0]+1,-1];
        timing={commandKey:[...command.key],replicatedKey:[...replicated],bodyClip,bodyDuration:bodyMeta.duration,
         unresolved:'unit animation channel end tick (0x180399FFC) approximated by round(duration * 60)'};
        // The fire simulation times the same switch as halo3.dll's weapon objects show it (put-away the tick
        // after the command, hand change 2 * frames - 1 ticks later; recorder-fire-simulation.js
        // recorderUnitActions): use its ticks, so the arms and the shots share one clock.
        const simulated=recorderFire?.tracks?.get?.(track.id)?.switches?.find(s=>s.kind==='switch'&&s.tick===replicated[0]&&s.commandTick===command.key[0]);
        if(simulated){lower=[simulated.start,-1];swap=[simulated.draw,-1];if(following&&cmp(following.key,swap)<0)swap=[...following.key];if(cmp(swap,replicated)<0)swap=[...replicated];
         timing={commandKey:[...command.key],replicatedKey:[...replicated],bodyClip,putAwayTick:simulated.start,drawTick:simulated.draw,source:'recorder-fire-simulation switches'};}
       }
      }
      if(!lower){
       // In a rapid reversal reserve part of the interval for the incoming ready.
       // Clamp the full ordered key, not just its clock, so lowering cannot predate equip.
       const span=swap[0]-previousSwitch[0],earliest=switches.length?previousSwitch[0]+Math.min(span/2,(clipMeta(from,'first_person ready.JMM')?.duration||0)*rate):previousSwitch[0];
       lower=explicit?key(explicit):[Math.max(earliest,swap[0]-duration*rate),-1];
      }
      if(cmp(lower,previousSwitch)<0)lower=[...previousSwitch];
      const source=explicit?'event':timing?'recorder-command/native-put-away':'inventory-transition';
      const a=add('put_away','first_person put_away.JMM',from,lower,source,{swap,slot:prior.primary,sourceBit:explicit?.sourceBit??row.sourceBit,estimatedStart:!explicit&&!timing,...(timing?{nativeSwitch:timing}:{})});// A put-away with a native start (film event or recorded command) plays at its authored rate and holds its last
      // frame until the hand changes (Standoff bffc84a3 owner, command 1034: the BR root moves 1036-1043 and holds
      // 1044-1045, hand change 1046). Only estimated starts are fitted to their window.
      if(a){a.end=swap;if(a.estimatedStart)a.poseDuration=Math.max(0,(swap[0]-lower[0])/rate);}
      add('ready','first_person ready.JMM',to,swap,timing?'recorder-command/native-put-away':'inventory-transition',{swap,slot:row.primary,sourceBit:row.sourceBit,...(timing?{nativeSwitch:timing}:{})});switches.push({start:lower,swap,from,to});
     }
    }
    prior=row;
   }
   const firingBursts=new Map();
   for(const e of events){
    const k=key(e),i=at(rows,k),before=at(rows,[e.clock,(e.order??0)-1]),slot=e.payload?.weaponSlot??(e.payload?.weaponSlotPlusOne!=null?e.payload.weaponSlotPlusOne-1:i?.primary),w=i?.weapons?.[slot],id=tags[e.payload?.weaponDefinition?.tagIndex??w?.tagIndex];
    const extra={slot,sourceBit:e.sourceBit,payload:e.payload||null};
    if(e.name==='weapon_reload'&&(!nativeReload(e)||e.payload.field00===0)&&reloadTargets(e,slot)&&metadata.profiles[id]?.reloadMode!=='shell')add('reload',before?.weapons?.[slot]?.loaded===0?'first_person reload_empty.JMM':'first_person reload_full.JMM',id,k,'event',{...extra,loadedBefore:before?.weapons?.[slot]?.loaded??null});
    else if(e.name==='unit_melee_initiate'&&lungeWeapons.has(id)&&(e.payload?.field00===2||e.payload?.field00===3))
     addLunge(id,e.payload.field00,k,'event',{...extra,targetDatum:e.participants?.[1]?.datum??null});
    else if(e.name==='unit_melee_initiate'){
     const variants=meleeClips(id),variant=((e.order??0)%variants.length+variants.length)%variants.length;
     if(variants.length)add('melee',variants[variant],id,k,'event',{...extra,variantSource:'deterministic-event-order'});
    }
    else if(e.name==='unit_throw_initiate'){const kind=e.payload?.throwType===1?'equipment':'grenade';add(kind,actionClip(id,kind,e.order??0),id,k,'event',extra);}
    else if(e.name==='weapon_fire'){
     const barrel=e.payload?.barrel||0,tag=e.payload?.weaponDefinition?.tagIndex??w?.tagIndex,definition=metadata.firingBursts?.[replay.map.sha256]?.[tag]?.[barrel],burstKey=slot+':'+tag+':'+barrel,prior=firingBursts.get(burstKey);
     const continuation=definition&&prior&&prior.count<definition.shots&&e.clock-prior.clock<=Math.ceil(rate/definition.roundsPerSecond)+1;
     firingBursts.set(burstKey,{clock:e.clock,count:continuation?prior.count+1:1});
     if(!continuation)add('fire',barrel===1&&configuredClips(id,'chargedFire').length?configuredClips(id,'chargedFire')[0]:fireClip(id,e.order??0),id,k,'event',extra);
    }
    else if(e.name==='weapon_empty_click')add('empty','first_person idle.JMM',id,k,'event',{...extra,duration:.12,end:[e.clock+.12*rate,-1]});
   }
   // Recorder fire: slice/recorder-fire-simulation.js re-runs the weapon update (0x18035F828) from
   // the recorded commands; each fired 0x180366858 call is a shot (the film has no weapon_fire
   // event for the recording machine's players). Bursts continue like recorded events above. Other players'
   // continuous-prediction shots (remoteShots) take the same path; their actions carry remoteShot.
   for(const shot of [...(recorderFire?.shotsFor?.(track.id)||[]),...remoteShots(track.id)]){
    if(shot.empty)continue;
    const k=[shot.clock,shot.order],held=at(rows,k),slot=shot.weaponSlot,id=tags[shot.weaponTagIndex];
    if(!id||held?.primary!==slot&&held?.secondary!==slot)continue;
    const barrel=shot.barrel||0,definition=metadata.firingBursts?.[replay.map.sha256]?.[shot.weaponTagIndex]?.[barrel],burstKey=slot+':'+shot.weaponTagIndex+':'+barrel,prior=firingBursts.get(burstKey);
    const continuation=definition&&prior&&prior.count<definition.shots&&shot.clock-prior.clock<=Math.ceil(rate/definition.roundsPerSecond)+1;
    firingBursts.set(burstKey,{clock:shot.clock,count:continuation?prior.count+1:1});
    if(!continuation)add('fire',barrel===1&&configuredClips(id,'chargedFire').length?configuredClips(id,'chargedFire')[0]:fireClip(id,shot.clock),id,k,'recorder-fire-simulation',{slot,sourceBit:null,reconstructed:true,payload:{barrel,rounds:shot.rounds},provenance:recorderFire.provenance,...(shot.remote?{remoteShot:true,shotSource:shot.source}:{})});
   }
   // A switch that follows a held button: the press itself ends the running fire clip (film 6eef7f40, press
   // applied on 7496: the brute shot's fire camera froze at -0.41 deg and eased to 0 over the 16-tick idle
   // blend, eleven ticks before the put-away began).
   for(const s of recorderFire?.tracks?.get?.(track.id)?.switches||[])if(s.heldFrom!=null)for(const a of candidates)if(a.kind==='fire'&&a.start[0]<s.heldFrom&&s.heldFrom<a.end[0])a.end=[s.heldFrom,-1];
   // A switch taken back before the hand changed: halo3.dll still puts the weapon away and draws the same one
   // again (film 6eef7f40: sniper put away on 10830, command back on 10840, its ready on 10841).
   for(const s of recorderFire?.tracks?.get?.(track.id)?.switches||[])if(s.kind==='switch-back'){const id=tags[s.droppedTagIndex];if(!id)continue;
    const a=add('put_away','first_person put_away.JMM',id,[s.start,-1],'recorder-command/native-put-away',{swap:[s.draw,-1],slot:s.from,reconstructed:true,nativeSwitch:{putAwayTick:s.start,drawTick:s.draw,source:'recorder-fire-simulation switch-back'}});if(a){a.end=[s.draw,-1];}
    add('ready','first_person ready.JMM',id,[s.draw,-1],'recorder-command/native-put-away',{swap:[s.draw,-1],slot:s.from,reconstructed:true});}
   // Recorder throws: the authority machine sends unit_throw_initiate (0x1803B200B, event 0x10)
   // instead of receiving it, so the film has no initiate for the recorder. Action 0x38 starts
   // in the request tick when (0x1803B1A4C, unforced): current grenade type +0x292 != -1, its
   // count (0x180359140) > 0, no throw already active (0x180379CFC(unit, 0x38)), action 0x39
   // inactive, 0x1801B04D4 passes and the throw animation (0x180382D88 type 0x1E) starts.
   // +0x292 follows the command's requested type (+0x293, 0x180350F58) only while that type
   // is available (grenade selection 0x18034F0A4..F1A4); otherwise the previous type stays.
   {let current=-1;
    // Recorder equipment throws (action 0x39, requests above). Start 0x1803B2740, unforced: no grenade throw
    // active (0x180379CFC(unit, 0x38), 0x1803B2836) and no equipment throw active (0x1803B296B); the grenade
    // start refuses while 0x39 runs (0x1803B1CAE), so both kinds share one ordered pass. The film does not carry
    // the equipment type, its timer and charges (0x180384078, 0x18038414C) or the weapon and seat gates, but it
    // does carry the outcome: an accepted spawner use keeps the equipment in the hand until the throw releases
    // it (0x18038434C leaves [rbp+58h] clear, so nothing is consumed at the request), then the unit's replicated
    // equipment changes. A request counts when the equipment held at the request leaves the unit after the
    // request tick and no later than the throw animation's last frame; an instant type is consumed in the
    // request tick and a refused request consumes nothing, so neither starts a throw. Measured request ->
    // replicated loss, 9 recorder throws (Construct 93aa65da, Cyberdyne 6eef7f40, Snowbound 4b177c47): 26 ticks
    // uninterrupted (unit clip keyframe 12 = 24 ticks, plus replication); 12..18 when the player's weapon switch
    // 12..15 ticks in interrupts the throw (the commands show both switch presses; the equipment still deploys
    // and the put-away follows from the switch simulation). A throw cut short by death before the release
    // leaves no such row and is not presented.
    const equipmentUnit=(replay.equipment?.units||[]).find(u=>u.datum===track.datum&&(!track.end||cmp(u.start,track.end)<0)&&(!u.end||cmp(track.start,u.end)<0));
    const equipmentUse=request=>{
     const states=equipmentUnit?.states||[],index=states.findLastIndex(s=>cmp(s.key,request.key)<=0),held=states[index];
     if(!held?.heldDatum)return null;
     const lost=states.slice(index+1).find(s=>s.heldDatum!==held.heldDatum);
     return lost&&lost.key[0]>request.key[0]?{held,lost}:null;
    };
    for(const request of throwRequests.filter(r=>r.trackId===track.id)){
     if(request.equipment){
      const use=equipmentUse(request),inv=at(rows,request.key),id=tags[weapon(inv)?.tagIndex];
      if(!use||!id||candidates.some(a=>(a.kind==='grenade'||a.kind==='equipment')&&cmp(a.start,request.key)<=0&&throwActive(a,request.key)))continue;
      const a=add('equipment',actionClip(id,'equipment',request.key[1]),id,request.key,'recorded-player-control',{slot:inv.primary,sourceBit:request.sourceBit,controlBit:4,nativeActionId:0x39,replicatedLossKey:[...use.lost.key],
       payload:{throwType:1,equipmentDefinition:{group:'eqip',tagIndex:use.held.tagIndex}},unresolved:['equipment type, timer and charges (0x18038434C) are read from the replicated outcome, not the definition','weapon definition +0x18C bit 3 / +0x190 bit 1 (0x1803B27F1), unit +0x173 bit 0 and seat gates not in films']});
      // The outcome must fall inside this throw: later than its last frame, the loss belongs to something else.
      if(a&&!throwActive(a,[use.lost.key[0],-1]))candidates.splice(candidates.indexOf(a),1);
      continue;
     }
     const inv=at(rows,request.key),counts=inv?.grenades,id=tags[weapon(inv)?.tagIndex];
     if(!Array.isArray(counts))continue;
     if(Number.isInteger(request.requestedGrenade)&&request.requestedGrenade>=0&&counts[request.requestedGrenade]>0)current=request.requestedGrenade;
     if(current<0||!(counts[current]>0)||!id)continue;
     // "No throw already active": 0x180379CFC looks for action 0x38 in the unit's four action slots (unit +
     // i16(+0x15E), 0x1C each, type at +4). The throw's update 0x1803B2058 keeps the slot in its last phase only
     // while 0x18038CCB0 reports unit animation state 0x22 or 0x72, so the action lasts as long as the unit's
     // throw animation: from its start through the tick its last frame shows (half a frame per tick, start +
     // 2 * (frames - 1)), not the longer first-person clip. Standoff bffc84a3 owner: throw 128 (38 frames, last
     // frame 202), next grenade edge 203 starts on 203 (engine overlay channel frame 0 at 203, projectile 223).
     if(candidates.some(a=>(a.kind==='grenade'||a.kind==='equipment')&&cmp(a.start,request.key)<=0&&throwActive(a,request.key)))continue;
     add('grenade',actionClip(id,'grenade',request.key[1]),id,request.key,'recorded-player-control',{slot:inv.primary,sourceBit:request.sourceBit,controlBit:29,nativeActionId:0x38,
      payload:{throwType:0,grenadeType:current},unresolved:['weapon definition +0x18C bits 0x180 (0x1800E8914) and bit 3 (0x1803B1BBE) not exported','unit +0x173 bit 0, seat and 0x1801B04D4 gates not in films']});
    }}
   // Recorder lunges: the recording machine sends unit_melee_initiate instead of receiving it, so its
   // control bit 6 edges stand in. The film has no lock target (unit +0x21C/+0x224): a recorded
   // lunge-damage contact certifies type 2 (or type 3 when it lands exactly at the unaimed attack
   // tick); an edge without contact is presented as the unaimed lunge and says so. The latest edge
   // before a contact owns it unless this edge's unaimed swing would still refuse that later edge.
   // Acceptance: 0x1803B501C priorities (a running throw or switch refuses; a running melee refuses
   // until its allow_interruption marker) and the 1.1 s lunge cooldown. The ready animation is not a
   // unit action: recorded lunge damage follows edges made during it (asq_constru_38FB9233 13449,
   // 15248). The ready-for-use flag (+0x171 bit 0) is not recorded.
   // Measured against MCC's own first-person hand node on the recorder's Gravity Hammer (Citadel 2E98E608 owner, state
   // stream FPML, 12-07): counted from the control edge R, lunge damage lands at R + 7 with the unaimed clip running from R
   // and no restart (9679 -> 9686), and after a dash the lunge clip restarts 8 ticks before the damage (6625 -> 6617,
   // 8631 -> 8623). Both are the event-keyed counts plus RECORDER_LUNGE_LEAD: the edge precedes what a remote initiate reports.
   if(localSlots.has(track.slot)){
    let cooldownUntil=-Infinity;
    const requests=lungeRequests.filter(r=>r.trackId===track.id);
    for(const [n,request]of requests.entries()){
     const inv=at(rows,request.key),w=weapon(inv),id=tags[w?.tagIndex],lunge=lungeWeapons.get(id);if(!lunge)continue;
     const covering=candidates.filter(a=>cmp(a.start,request.key)<=0&&cmp(request.key,a.end)<0);
     if(covering.some(a=>['grenade','equipment','put_away'].includes(a.kind)))continue;
     if(covering.some(a=>a.kind==='melee'&&(request.key[0]-a.start[0])/rate<(a.markers.find(m=>m.type==='allow_interruption')?.seconds??a.duration)))continue;
     if(request.key[0]<cooldownUntil)continue;
     const delay=attackTicks(id,LUNGE)+1+RECORDER_LUNGE_LEAD,unaimedAttack=attackTicks(id,UNAIMED)+RECORDER_LUNGE_LEAD,next=requests[n+1];
     const hit=lungeHits.find(h=>!claimedLungeHits.has(h)&&h.damageTagIndex===lunge.lungeDamage&&h.key[0]-request.key[0]>=Math.min(delay,unaimedAttack)&&h.key[0]-delay-request.key[0]<DASH_TICKS);
     const later=hit&&next&&next.key[0]<=hit.key[0]-Math.min(delay,unaimedAttack)&&next.key[0]-request.key[0]>=(clipMeta(id,UNAIMED)?.duration??0)*rate;
     const empty=Number.isFinite(w.age)&&w.age>=1,type=empty?1:hit&&!later?(hit.key[0]-request.key[0]===unaimedAttack?3:2):lunge.unaimed?3:1;
     // Type 1 (an empty weapon: E7EFC 0x1800E84ED turns bit 6 into the bit-5 melee) joins the strikes.
     if(type===1){meleeRequests.push({kind:'melee-request',key:[...request.key],update:request.update,sourceBit:request.sourceBit,controlBit:6,nativeActionId:0x3c,playerSlot:request.playerSlot,trackId:track.id,lifetime:track.lifetime,profileId:id,slot:inv.primary,source:'recorded-player-control',animationResolved:false,
      convertedFrom:empty?'control bit 6 on an empty weapon (0x1803636CC)':'control bit 6 without the unaimed lunge flag',unresolved:['native action acceptance/start']});continue;}
     const action=addLunge(id,type,request.key,'recorded-player-control',{slot:inv.primary,sourceBit:request.sourceBit,controlBit:6,reconstructed:true,recorderLead:RECORDER_LUNGE_LEAD,startSource:'recorded-player-control edge (E7C68 -> E7EFC 0x1800E8524 -> 0x180379C44)',
      ...(hit&&!later?{}:{unresolved:['lock target (unit +0x21C/+0x224) not recorded: an edge without contact is presented as the unaimed lunge']})});
     if(action&&type===2)cooldownUntil=request.key[0]+LUNGE_COOLDOWN_TICKS;
    }
   }
   // Local melee requests can be absent even when their damage aftermath is
   // recorded. Anchor only installed weapon-linked melee damage to its owner,
   // equipped weapon and lifetime. Native melee start (H3EK b10950, halo3.dll
   // 3b4ce7) converts the weapon's first-person primary keyframe to ticks, and
   // the action update (b0d990/3b524e) applies damage at min(that tick, 5).
   // The damage tick therefore fixes the start; the graph variant is game RNG.
   for(const hit of meleeHits.get(track.playerId)||[]){
    if(cmp(hit.key,track.start)<0||track.end&&cmp(hit.key,track.end)>=0||hit.ownerSlot!==track.slot)continue;
    const inv=at(rows,hit.key),id=tags[weapon(inv)?.tagIndex];if(!meleeDamageTags[hit.damageTagIndex].includes(id))continue;
    const existing=candidates.find(a=>a.kind==='melee'&&a.profileId===id&&cmp(a.start,hit.key)<=0&&cmp(hit.key,a.end)<0);
    if(existing){existing.contactKeys=(existing.contactKeys||[]).concat([[...hit.key]]);continue;}
    // A damage event certifies contact, not initiation time or graph variant.
    // A weapon-linked hit supports playback recovery; preserve its provenance.
    if(options.allowReconstructedMelee===false)continue;
    const variants=meleeClips(id);if(!variants.length)continue;const clip=variants[Math.abs(hit.key[1])%variants.length],m=clipMeta(id,clip),marker=m?.markers.find(m=>m.type==='primary_keyframe');if(!marker)continue;
    const boundary=switches.filter(s=>cmp(s.swap,hit.key)<=0).at(-1)?.swap||track.start;
    const attackTicks=Math.min(Math.round(marker.seconds*rate),5);
    // Recorder: the melee action 0x3C starts in the command tick of its control bit 5 edge
    // (E7C68 edge mask 0xF0800074 -> E7EFC 0x1800E83C3 -> 0x180379C44). Contact can trail the
    // attack tick (lunge travel, untraced): Construct slot 2 damage lands 5, 8 or 9 ticks after it.
    const request=localSlots.has(track.slot)?meleeRequests.filter(r=>r.trackId===track.id&&!r.consumed&&cmp(r.key,boundary)>=0&&r.key[0]<=hit.key[0]-attackTicks&&hit.key[0]-r.key[0]<=m.duration*rate).at(-1):null;
    if(request)request.consumed=true;
    let start=request?[...request.key]:[hit.key[0]-attackTicks,-1];const clamped=cmp(start,boundary)<0;if(clamped)start=[...boundary];
    add('melee',clip,id,start,'recorded-melee-damage',{slot:inv.primary,sourceBit:hit.sourceBit,estimatedStart:clamped,reconstructed:true,startSource:request?'recorded-player-control edge (E7C68 -> E7EFC 0x1800E83C3 -> 0x180379C44)':'native-melee-attack-tick',attackTicks,contactKey:[...hit.key],contactEventId:`${replay.film?.sha256}:damage_aftermath:${hit.sourceBit}`,damageTagIndex:hit.damageTagIndex,victimPlayerId:hit.victim,victimDatum:hit.datum,variantSource:'deterministic-damage-order',payload:{confirmedDamage:true}});
   }
    // A recorded melee button edge can show a missed hammer strike even when
    // neither initiation nor damage survives the film. Keep its uncertainty
    // explicit, and do not invent a strike during the primary swing lock.
    for(const request of meleeRequests.filter(r=>r.trackId===track.id&&r.profileId==='gravity-hammer')){
     if(candidates.some(a=>a.kind==='melee'&&a.profileId===request.profileId&&Math.abs(a.start[0]-request.key[0])<=rate/4))continue;
     const locked=candidates.some(a=>(a.kind==='fire'||a.kind==='melee'&&a.meleeType>=2)&&/melee_lunge/.test(a.clip)&&a.profileId===request.profileId&&cmp(a.start,request.key)<=0&&request.key[0]-a.start[0]<(a.markers.find(m=>m.type==='allow_interruption')?.seconds??a.duration)*rate);
     if(locked)continue;
     const variants=meleeClips(request.profileId);if(!variants.length)continue;
     const variant=Math.abs(request.sourceBit??request.key[1])%variants.length;
     add('melee',variants[variant],request.profileId,request.key,'recorded-player-control',{slot:request.slot,sourceBit:request.sourceBit,reconstructed:true,animationResolved:false,variantSource:'deterministic-control-edge'});
    }
   // Recorder melee without contact: the edge request still starts action 0x3C (see above).
   // Acceptance 0x1803B501C -> 0x18038D5DC compares the running channel action's priority
   // (table 0x180814D10: melee 0x3C 3, throw 0x38 4, weapon switch 0x36/0x37 5), so a running
   // throw or switch refuses it; a running melee refuses it until its allow_interruption marker
   // (stand-in for the animation flag +0x30 test at 0x18038D6B9). Reloads (0x3D, priority 3,
   // flags 0x1D) are interrupted.
   if(localSlots.has(track.slot))for(const request of meleeRequests.filter(r=>r.trackId===track.id&&!r.consumed&&r.profileId&&r.profileId!=='gravity-hammer')){
    const covering=candidates.filter(a=>cmp(a.start,request.key)<=0&&cmp(request.key,a.end)<0);
    // A drawn weapon's ready does not refuse it: halo3.dll started a rocket launcher melee 29 ticks into its
    // ready (film 6eef7f40, press 28551: the weapon's busy word took the strike's 60 ticks on 28552 and the
    // camera swung 1.49 deg).
    if(covering.some(a=>['grenade','equipment','put_away'].includes(a.kind)))continue;
    // The player's melee cooldown outlasts the strike: halo3.dll holds weapon +0x172 bit 6 (player +0x47/+0x48)
    // from 6 ticks into a melee until the first-person clip's full length has passed (battle rifle 30 frames:
    // ticks 6..59, sniper 35: 6..69, rocket launcher 42: 6..83), whatever weapon is then in hand, and refuses a
    // press inside it (12575, 13 ticks into a sniper melee; 16744, 54 ticks after a battle rifle melee and 21
    // ticks into the next weapon's ready).
    const lastMelee=candidates.filter(a=>a.kind==='melee'&&cmp(a.start,request.key)<=0).at(-1);
    if(lastMelee&&(request.key[0]-lastMelee.start[0])/rate<(clipMeta(lastMelee.profileId,lastMelee.clip)?.duration??lastMelee.duration))continue;
    const variants=meleeClips(request.profileId);if(!variants.length)continue;
    add('melee',variants[Math.abs(request.key[0])%variants.length],request.profileId,request.key,'recorded-player-control',{slot:request.slot,sourceBit:request.sourceBit,reconstructed:true,
     startSource:'recorded-player-control edge (E7C68 -> E7EFC 0x1800E83C3 -> 0x180379C44)',variantSource:'deterministic-control-edge',
     unresolved:['lunge target selection E7EFC 0x1800E85F2..0x1800E8650 not modelled','unit animation channel flags +0x30 (0x18038D6B9)']});
    request.consumed=true;
   }
   // Recover actions carried by inventory replication, including local-player actions.
   prior=null;
   for(const row of rows){
    const w=weapon(row),old=weapon(prior),id=tags[w?.tagIndex];
    // Grenade counts carry local-player releases even when initiate events are
    // absent. Preserve the recorded release key; only the missing windup is estimated.
    if(prior&&row.grenades&&prior.grenades&&id){
     for(let type=0;type<row.grenades.length;type++){
      if(!Number.isFinite(row.grenades[type])||prior.grenades[type]-row.grenades[type]!==1)continue;
      let a=candidates.filter(a=>a.kind==='grenade'&&!a.releaseKey&&a.payload?.grenadeType===type&&cmp(a.start,row.key)<=0&&row.key[0]-a.start[0]<=a.duration*rate).at(-1);
      // A recorder throw's type is predicted from the command's requested grenade; the decrement
      // is the type actually thrown (Cyberdyne 19821: plasma requested at the edge, frag for one
      // tick at +3, frag thrown). Re-type that throw instead of adding a second, estimated one.
      if(!a){a=candidates.filter(a=>a.kind==='grenade'&&!a.releaseKey&&a.source==='recorded-player-control'&&cmp(a.start,row.key)<=0&&row.key[0]-a.start[0]<=a.duration*rate).at(-1);if(a)a.payload={...a.payload,grenadeType:type,requestedGrenadeType:a.payload?.grenadeType??null};}
      if(!a){
       const clip=actionClip(id,'grenade',row.key[1]),m=clipMeta(id,clip),marker=m?.markers.find(m=>m.type==='primary_keyframe');
       if(!marker)continue;
       const boundary=switches.filter(s=>cmp(s.swap,row.key)<=0).at(-1)?.swap||track.start;
       let start=[Math.max(boundary[0],row.key[0]-marker.seconds*rate),-1];if(cmp(start,boundary)<0)start=[...boundary];
       a=add('grenade',clip,id,start,'inventory-grenade-decrement',{slot:row.primary,sourceBit:row.sourceBit,estimatedStart:true,payload:{throwType:0,grenadeType:type}});
      }
      if(a){a.releaseKey=[...row.key];a.releaseAge=(row.key[0]-a.start[0])/rate;}
     }
    }
     const remoteEcho=!!w&&remoteFired.has(track.id+':'+w.tagIndex);
     if(prior&&identity(prior)===identity(row)&&id&&!remoteEcho&&metadata.profiles[id]?.actionClips?.fire&&Number.isFinite(w?.batteryPercent)&&Number.isFinite(old?.batteryPercent)&&w.batteryPercent<old.batteryPercent){
      // Charge weapons with a melee-lunge primary consume battery on impact.
      // When the fire event is absent, align the authored impact keyframe with
      // the recorded charge drop instead of leaving the swing at idle.
      const clip=fireClip(id,row.key[1]),m=clipMeta(id,clip),marker=m?.markers.find(m=>m.type==='primary_keyframe');
      if(m&&marker&&!candidates.some(a=>(a.kind==='fire'||a.kind==='melee'&&a.meleeType>=2)&&a.profileId===id&&Math.abs(a.start[0]-row.key[0])<=m.duration*rate)){
       const boundary=switches.filter(s=>cmp(s.swap,row.key)<=0).at(-1)?.swap||track.start;
       const start=[Math.max(boundary[0],row.key[0]-marker.seconds*rate),-1];
       add('fire',clip,id,start,'battery-decrement',{slot:row.primary,sourceBit:row.sourceBit,estimatedStart:true,reconstructed:true,chargeUsed:old.batteryPercent-w.batteryPercent});
      }
     }
     // Sentinel Beam and Beam Rifle can consume battery without a surviving
     // weapon_fire event. The decrease proves use, while the exact onset and
     // animation variant remain estimated from this inventory interval.
     if(prior&&identity(prior)===identity(row)&&!remoteEcho&&['sentinel-gun','beam-rifle'].includes(id)&&Number.isFinite(w?.batteryPercent)&&Number.isFinite(old?.batteryPercent)&&w.batteryPercent<old.batteryPercent){
      const clip=fireClip(id,row.key[1]),m=clipMeta(id,clip);
      const recorded=events.some(e=>e.name==='weapon_fire'&&(e.payload?.weaponDefinition?.tagIndex??w.tagIndex)===w.tagIndex&&cmp(key(e),prior.key)>=0&&cmp(key(e),row.key)<=0);
      const recent=candidates.some(a=>a.kind==='fire'&&a.profileId===id&&row.key[0]-a.start[0]<m?.duration*rate);
      if(m&&!recorded&&!recent){
       const onset=Math.max(prior.key[0],row.key[0]-m.duration*rate/2),start=[onset,onset===prior.key[0]?prior.key[1]:-1];
       add('fire',clip,id,start,'battery-decrement',{slot:row.primary,sourceBit:row.sourceBit,estimatedStart:true,reconstructed:true,chargeUsed:old.batteryPercent-w.batteryPercent});
      }
     }
     if(prior&&identity(prior)===identity(row)&&id&&metadata.profiles[id]?.ammoMode!=='battery'&&Number.isFinite(w?.loaded)&&Number.isFinite(old?.loaded)){
     // Recorder weapons resolved by the fire simulation, and another player's weapon whose continuous-prediction
     // shots it fired: a decrement is the echo of those shots, not a shot.
     if(w.loaded<old.loaded&&!recorderFire?.resolves?.(track.id,w.tagIndex)&&!remoteEcho&&!candidates.some(a=>a.kind==='fire'&&a.profileId===id&&Math.abs(a.start[0]-row.key[0])<=2))
      add('fire',fireClip(id,row.key[1]),id,row.key,'inventory-decrement',{slot:row.primary,rounds:old.loaded-w.loaded,sourceBit:row.sourceBit});
     const reloadClip=old.loaded===0?'first_person reload_empty.JMM':'first_person reload_full.JMM',reloadMeta=clipMeta(id,reloadClip);
     const request=reloadRequests.filter(r=>r.trackId===track.id&&r.slot===row.primary&&r.profileId===id&&cmp(r.key,row.key)<0&&row.key[0]-r.key[0]<=reloadMeta?.duration*rate&&!rows.some(i=>cmp(i.key,r.key)>=0&&cmp(i.key,row.key)<=0&&identity(i)!==identity(row))).at(-1);
     const conserved=Number.isFinite(old.reserve)&&Number.isFinite(w.reserve)&&old.loaded+old.reserve===w.loaded+w.reserve;
     // The transfer 0x18036606C consumes inventory only when weapon +0x15C bit 1 is set, so an
     // unchanged reserve is a valid refill. A recorded weapon_reload covering this row
     // also corroborates the loaded increase when a concurrent pickup changes reserve;
     // do not require inventory conservation for that recorded reload.
     const reserveUnchanged=Number.isFinite(old.reserve)&&Number.isFinite(w.reserve)&&old.reserve===w.reserve;
     const eventReload=reloadMeta&&candidates.some(a=>a.kind==='reload'&&a.source==='event'&&!a.reloadStage&&a.profileId===id&&a.slot===row.primary&&cmp(a.start,row.key)<=0&&cmp(row.key,a.end)<0&&row.key[0]-a.start[0]<=reloadMeta.duration*rate&&!rows.some(i=>cmp(i.key,a.start)>=0&&cmp(i.key,row.key)<=0&&identity(i)!==identity(row)));
     if(w.loaded>old.loaded&&(conserved||request&&reserveUnchanged||eventReload)){
      const clip=old.loaded===0?'first_person reload_empty.JMM':'first_person reload_full.JMM',m=clipMeta(id,clip),marker=m?.markers.find(m=>m.type==='primary_keyframe');
      if(marker){let a=candidates.filter(a=>a.kind==='reload'&&a.profileId===id&&cmp(a.start,row.key)<=0&&row.key[0]-a.start[0]<=m.duration*rate).at(-1);
       if(!a){const latest=switches.filter(s=>cmp(s.swap,row.key)<=0).at(-1)?.swap||track.start;a=add('reload',clip,id,request?.key||[Math.max(latest[0],row.key[0]-marker.seconds*rate),-1],'inventory-refill',{slot:row.primary,loadedBefore:old.loaded,estimatedStart:true,sourceBit:row.sourceBit,...(request?{requestKey:request.key,requestSourceBit:request.sourceBit,requestSource:'recorded-player-reload-edge'}:{})});}
       if(a){a.refillKey=[...row.key];a.loadedAfter=w.loaded;a.reserveAfter=w.reserve;}
      }
     }
    }
    prior=row;
   }
   // Shell reloads are a sequence of native enter / insert / exit clips.
   // Only recorded ammo transfers produce inserts; never invent a full magazine.
   const shellRequests=events.filter(e=>e.name==='weapon_reload'&&(!nativeReload(e)||e.payload.field00===0)&&reloadTargets(e,at(rows,key(e))?.primary)).map(e=>({...e}));
   for(let index=1;index<rows.length;index++){
    const row=rows[index],old=rows[index-1],w=weapon(row),o=weapon(old),id=tags[w?.tagIndex],p=metadata.profiles[id];
    if(p?.reloadMode!=='shell'||identity(row)!==identity(old)||!(w.loaded>o.loaded))continue;
    const marker=clipMeta(id,p.actionClips.reloadShell)?.markers.find(m=>m.type==='primary_keyframe'),enter=clipMeta(id,p.actionClips.reloadEnter);
    const request=reloadRequests.filter(r=>r.trackId===track.id&&r.slot===row.primary&&r.profileId===id&&cmp(r.key,row.key)<0&&row.key[0]-r.key[0]<=((enter?.duration||0)+(clipMeta(id,p.actionClips.reloadShell)?.duration||0))*rate&&!rows.some(i=>cmp(i.key,r.key)>=0&&cmp(i.key,row.key)<=0&&identity(i)!==identity(row))).at(-1);
    if(w.loaded+w.reserve!==o.loaded+o.reserve&&!(request&&Number.isFinite(w.reserve)&&Number.isFinite(o.reserve)&&w.reserve===o.reserve))continue;
    const clock=Math.max(old.key[0],row.key[0]-((marker?.seconds||0)+(enter?.duration||0))*rate);
    const existing=shellRequests.find(e=>e.clock<=row.key[0]&&e.clock>=clock-rate);
    const evidence=request?{requestKey:request.key,requestSourceBit:request.sourceBit,requestSource:'recorded-player-reload-edge'}:{};
    if(existing){if(request)Object.assign(existing,evidence);}
    else shellRequests.push({clock:request?.key[0]??clock,order:request?.key[1]??(clock===old.key[0]?old.key[1]+1:-1),sourceBit:row.sourceBit,estimatedStart:true,...evidence});
   }
   shellRequests.sort((a,b)=>cmp(key(a),key(b)));
   for(const e of shellRequests){
    const start=key(e),inv=at(rows,start),id=tags[weapon(inv)?.tagIndex],p=metadata.profiles[id];if(p?.reloadMode!=='shell')continue;
    if(candidates.some(a=>a.profileId===id&&a.reloadStage&&cmp(a.start,start)<=0&&cmp(start,a.end)<0))continue;
    const names=p.actionClips,enter=clipMeta(id,names.reloadEnter),shell=clipMeta(id,names.reloadShell),exit=clipMeta(id,names.reloadExit);if(!enter||!shell||!exit)continue;
    const stop=events.find(x=>cmp(key(x),start)>0&&['weapon_fire','unit_melee_initiate','unit_throw_initiate','weapon_put_away'].includes(x.name));
    const swap=rows.find(r=>cmp(r.key,start)>0&&identity(r)!==identity(inv));
    const cancel=reloadCancels.find(x=>cmp(key(x),start)>0&&reloadTargets(x,inv.primary));
    const limits=[stop&&key(stop),cancel&&key(cancel),swap?.key,track.end].filter(Boolean).sort(cmp),limit=limits[0]||[Infinity,0];
    const requestEvidence=e.requestKey?{requestKey:e.requestKey,requestSourceBit:e.requestSourceBit,requestSource:e.requestSource}:{};
    const a=add('reload',names.reloadEnter,id,start,e.estimatedStart?'inventory-refill':'event',{reloadStage:'enter',slot:inv.primary,sourceBit:e.sourceBit,estimatedStart:!!e.estimatedStart,...requestEvidence});if(!a)continue;
    let cursor=[...a.end],old=inv,inserted=false,previousPhase=a;
    for(const row of rows.filter(r=>cmp(r.key,start)>0&&cmp(r.key,limit)<0)){
     const w=weapon(row),o=weapon(old);old=row;if(!(w.loaded>o.loaded&&(w.loaded+w.reserve===o.loaded+o.reserve||e.requestKey&&Number.isFinite(w.reserve)&&Number.isFinite(o.reserve)&&w.reserve===o.reserve)))continue;
     // A replication gap may aggregate shells: keep a single observed transfer.
     const marker=shell.markers.find(m=>m.type==='primary_keyframe'),begin=[Math.max(start[0],row.key[0]-(marker?.seconds||0)*rate),-1];
     // Hold the prior pose through sparse replication gaps instead of returning to idle.
     if(cmp(begin,previousPhase.end)>0)previousPhase.end=[...begin];
     const action=add('reload',names.reloadShell,id,begin,'inventory-refill',{reloadStage:'insert',slot:inv.primary,sourceBit:row.sourceBit,refillKey:[...row.key],loadedAfter:w.loaded,reserveAfter:w.reserve,estimatedStart:true,...requestEvidence});
     if(action){cursor=[...action.end];previousPhase=action;inserted=true;}if(w.loaded>=p.capacity)break;
    }
    if(cmp(cursor,limit)<0)add('reload',names.reloadExit,id,cursor,inserted?'inventory-refill':'event',{reloadStage:'exit',slot:inv.primary,estimatedStart:true});
   }
   // Creation is the ordered handoff to the world body. Count replication can
   // lag or be absent, so it must not set a later release than that creation.
   // Match exact owner, grenade tag, lifetime and a unique nearby action.
   const matchedProjectiles=new Set();
   for(const a of candidates.filter(a=>a.kind==='grenade').sort((a,b)=>cmp(a.start,b.start))){
    const matches=(replay.projectiles||[]).filter(p=>!matchedProjectiles.has(p)&&p.ownerSlot===track.slot&&grenadeTags[p.tagIndex]===grenadeKinds[a.payload?.grenadeType]&&cmp(p.start,a.start)>=0&&cmp(p.start,a.end)<0&&p.start[0]-a.start[0]<=rate/2&&(!a.releaseKey||Math.abs(p.start[0]-a.releaseKey[0])<=3));
    if(matches.length!==1)continue;
    const p=matches[0];matchedProjectiles.add(p);a.inventoryReleaseKey=a.releaseKey||null;a.releaseKey=[...p.start];a.releaseAge=(p.start[0]-a.start[0])/rate;a.releaseSource='projectile-creation';a.projectileDatum=p.datum;a.projectileStart=[...p.start];a.projectileTagIndex=p.tagIndex;
   }
   // An inferred lowering lead-in cannot erase a confirmed release that occurs
   // before the recorded swap. Explicit engine events retain their ordered keys.
   // A recorder switch command does not cancel its own throw either: the grenade is still
   // released, echoed 0-4 ticks after the command (26 throws on the Cyberdyne, Construct and
   // Snowbound reference films), so that lowering also starts after the recorded release.
   for(const a of candidates.filter(a=>a.kind==='put_away'&&(a.estimatedStart||a.nativeSwitch))){
    const releasing=candidates.filter(t=>t.kind==='grenade'&&t.profileId===a.profileId&&t.releaseKey&&(t.projectileDatum||t.source==='recorded-player-control')&&cmp(t.start,a.start)<=0&&cmp(a.start,t.releaseKey)<0&&cmp(t.releaseKey,a.swap)<=0).at(-1);
    if(!releasing)continue;
    if(a.estimatedStart)a.estimatedOriginalStart=[...a.start];a.start=a.swap[0]===releasing.releaseKey[0]?[...a.swap]:[releasing.releaseKey[0],releasing.releaseKey[1]+1];a.poseDuration=Math.max(0,(a.swap[0]-a.start[0])/rate);a.id=`${track.lifetime}:${a.kind}:${a.start.join(':')}:${a.profileId}`;
    const switching=switches.find(s=>cmp(s.swap,a.swap)===0);if(switching)switching.start=[...a.start];
   }
   // A reconstructed lowering lead-in is not an engine interruption. Native
   // melee stays visible until its unlock marker or the actual ordered swap,
   // even when the old inferred lead-in began before the melee request.
   for(const a of candidates.filter(a=>a.kind==='put_away'&&a.estimatedStart)){
    const melee=candidates.filter(m=>m.kind==='melee'&&m.profileId===a.profileId&&cmp(m.start,a.swap)<0&&cmp(a.start,m.end)<0).sort((x,y)=>cmp(x.start,y.start)).at(-1);
    if(!melee)continue;
    const unlock=melee.markers.find(m=>m.type==='allow_interruption'),boundary=[melee.start[0]+(unlock?.seconds??melee.duration)*rate,-1],lower=cmp(boundary,a.swap)<0?boundary:a.swap;
    if(cmp(a.start,lower)>=0)continue;
    a.estimatedOriginalStart=a.estimatedOriginalStart||[...a.start];a.start=[...lower];a.poseDuration=Math.max(0,(a.swap[0]-a.start[0])/rate);a.id=`${track.lifetime}:${a.kind}:${a.start.join(':')}:${a.profileId}`;
    const switching=switches.find(s=>cmp(s.swap,a.swap)===0);if(switching)switching.start=[...a.start];
   }
   for(const a of candidates.filter(a=>a.kind==='reload'))capReload(a);
   candidates.sort((a,b)=>cmp(a.start,b.start)||({put_away:3,ready:2,fire:0}[a.kind]??1)-({put_away:3,ready:2,fire:0}[b.kind]??1));
   const actions=[];
   for(const a of candidates){
    // A lowering interval can collapse to the swap after a melee/throw lock.
    // It owns no time and must not cancel the incoming ready at that same key.
    if(cmp(a.start,a.end)>=0)continue;
     const bodyLabel=a.kind==='melee'?a.clip.match(/^first_person (melee_(?:dash|lunge(?:_unaimed)?)(?:_airborne)?)\.JMM$/)?.[1]??`melee_strike_${a.clip.match(/strike_(\d+)/)?.[1]||1}`:a.kind==='fire'&&/melee_lunge/.test(a.clip)?'melee_lunge':a.kind==='grenade'?'throw_grenade':a.kind==='equipment'?'throw_equipment':a.kind==='reload'?'reload_1':a.kind==='fire'?'fire_1':a.kind;
    a.bodyClip=metadata.profiles[a.profileId]?.actionBodyClips?.[a.clip]||metadata.profiles[a.profileId]?.thirdPersonAnimations?.[bodyLabel];
    a.bodyMetadata=metadata.profiles[a.profileId]?.bodyClips?.[a.bodyClip]||null;
    // An event for a holstered weapon must not replace the equipped weapon's action.
    const held=at(rows,a.start);if(a.kind!=='put_away'&&tags[weapon(held)?.tagIndex]!==a.profileId)continue;
    const prev=actions.at(-1),overlap=prev&&cmp(a.start,prev.end)<0;
    if(overlap){
     // Reload/empty-click requests can accompany a throw in the same queue
     // burst. A confirmed release locks its windup against those requests.
     // The recorder fire simulation replays a held trigger without the unit's throw: its shots inside a
     // confirmed windup spent no replicated rounds (Snowbound 15714 and 28710), so they do not cancel it.
     if(prev.kind==='grenade'&&prev.projectileDatum&&prev.profileId===a.profileId&&(['reload','empty'].includes(a.kind)||a.kind==='fire'&&a.source==='recorder-fire-simulation')&&cmp(a.start,prev.releaseKey)<0){prev.suppressedRequests=(prev.suppressedRequests||0)+1;suppressRemoteShot(a,rows);continue;}
     // For another player the simulation runs the barrels only: no melee, throw, switch or reload state (recorder-fire-
     // simulation.js, remote), so its shots inside such an action are not evidence the weapon fired and do not cut it.
     if(a.kind==='fire'&&a.remoteShot&&prev.kind!=='fire'){prev.suppressedRequests=(prev.suppressedRequests||0)+1;suppressRemoteShot(a,rows);continue;}
     // A repeated initiate before a confirmed world release must not restart
     // the hand windup. A distinct recorded projectile remains a distinct throw.
     if(prev.kind==='grenade'&&a.kind==='grenade'&&prev.profileId===a.profileId&&prev.payload?.grenadeType===a.payload?.grenadeType&&prev.releaseKey&&cmp(a.start,prev.releaseKey)<0&&(!a.projectileDatum||a.projectileDatum===prev.projectileDatum)){
      prev.suppressedRequests=(prev.suppressedRequests||0)+1;continue;
     }
     // Replicated requests can repeat while the native melee clip is locked.
     // Same-clock reload requests otherwise erase the strike before presentation.
     // Real shots, weapon swaps and lifetime boundaries retain their recorded keys.
      if((prev.kind==='melee'||prev.kind==='fire'&&/melee_lunge/.test(prev.clip))&&prev.profileId===a.profileId&&['melee','reload'].includes(a.kind)){
      const interrupt=prev.markers.find(m=>m.type==='allow_interruption');
      if(interrupt&&(a.start[0]-prev.start[0])/rate<interrupt.seconds){prev.suppressedRequests=(prev.suppressedRequests||0)+1;continue;}
     }
     // Repeat reload requests do not restart an already running reload.
     if(a.kind==='reload'&&prev.kind==='reload'&&!a.reloadStage&&!prev.reloadStage&&a.profileId===prev.profileId&&a.slot===prev.slot){prev.refillKey=prev.refillKey||a.refillKey;prev.repeatedRequests=(prev.repeatedRequests||0)+1;continue;}
     // A replication decrement during an action is not an explicit interruption.
     if(a.source==='inventory-decrement'&&['reload','melee','grenade','equipment','put_away'].includes(prev.kind)&&(!prev.refillKey||cmp(a.start,prev.refillKey)<=0))continue;
     prev.cancelledBy=a.id;prev.end=[...a.start];
    }
    if(prev&&cmp(a.start,prev.end)<=0){
     /* The outgoing action's own incoming blend is kept while it was still running at the cut (slice/animations.js bodyActionBlendSeconds: 8/30 s, half into melee, reload and throws), so the snapshot the next action fades from is the pose that was shown. */
     const blendSeconds=x=>x.kind==='fire'?.06:['melee','reload','grenade','equipment'].includes(x.kind)?4/30:8/30;
     const engineStart=x=>x.start[0]+(['event','recorded-player-control','recorded-melee-damage'].includes(x.source)||x.requestSource==='recorded-player-reload-edge'?1:0),age=Math.max(0,(engineStart(a)-engineStart(prev))/rate);/* engine clock: a film-keyed action starts one tick after its key (preview.js firstPersonEngineAction) */
     a.blendFrom={clip:prev.clip,kind:prev.kind,profileId:prev.profileId,age,duration:prev.duration,poseDuration:prev.poseDuration,releaseAge:prev.releaseAge,markers:prev.markers,bodyClip:prev.bodyClip,bodyMetadata:prev.bodyMetadata,blendFrom:age<blendSeconds(prev)?prev.blendFrom:null,chained:true};
     a.previousId=prev.id;prev.nextId=a.id;
    }
    if(cmp(a.start,a.end)<0)actions.push(a);
   }
   tracks.set(track.id,{track,rows,actions,switches});all.push(...actions);
  }
  all.sort((a,b)=>cmp(a.start,b.start)||a.trackId-b.trackId);
  function sample(trackId,clock,order=Infinity){
   const t=tracks.get(trackId);if(!t)return null;const k=[clock,order],i=at(t.rows,k),w=weapon(i),profileId=tags[w?.tagIndex]||null;
   let lo=0,hi=t.actions.length;while(lo<hi){const m=(lo+hi)>>1;if(cmp(t.actions[m].start,k)<=0)lo=m+1;else hi=m;}
   const a=t.actions[lo-1],active=a&&cmp(k,a.end)<0&&a.profileId===profileId?a:null;let phase='idle',canInterrupt=true,age=0;
   if(active){age=(clock-active.start[0])/rate;const marker=active.markers.find(m=>m.type==='primary_keyframe'),interrupt=active.markers.find(m=>m.type==='allow_interruption');canInterrupt=!interrupt||age>=interrupt.seconds;
    phase=active.kind==='reload'?(active.refillKey&&cmp(k,active.refillKey)>=0?'recovery':marker&&age>=marker.seconds?'refill':'reload'):active.kind==='melee'?(marker&&age>=marker.seconds?'recovery':'windup'):active.kind==='grenade'?(active.releaseKey&&cmp(k,active.releaseKey)>=0?'released':'windup'):active.kind;
   }
   const lower=t.switches.find(s=>cmp(s.start,k)<=0&&cmp(k,s.swap)<0),renderProfileId=lower?.from||profileId;
   // Accepted magazine 0 state (C1) for the primary hand while a reload plays;
   // presentation timing is unchanged, the record carries its own provenance.
   const magazine=active?.kind==='reload'&&acceptedState?magazineView(acceptedState.magazineAt(trackId,'primary',clock,magazineOut)):null;
   // Film refill rows win; only when no replicated refill exists for this reload and the
   // accepted record for this same request is native-derived and has transferred
   // (0x18035F174 -> 0x18036606C) does the transfer switch the phase. The transfer flag, not
   // the rounds source: under simulation 4 the live rounds return to the replicated shadow
   // when the 0x180363350 hold ends (0x18036329C), after which they are film-replicated again.
   let ammoTransferred=!!active?.refillKey&&cmp(k,active.refillKey)>=0,ammoTransferredSource=active?.refillKey?'film-replicated':null;
   if(active&&!active.refillKey&&magazine&&magazine.source==='native-derived'&&magazine.transferred===true&&magazine.record&&cmp(magazine.record,active.start)===0){
    ammoTransferred=true;ammoTransferredSource='native-derived';phase='recovery';
   }
   return {profileId,renderProfileId,slot:i?.primary??null,loaded:w?.loaded??null,reserve:w?.reserve??null,action:active?{...active,age,phase,canInterrupt,released:!!active.releaseKey&&cmp(k,active.releaseKey)>=0,ammoTransferred,ammoTransferredSource,magazine}:null};
  }
  let acceptedState=null;const magazineOut={value:{}};
  const magazineView=m=>({state:m.value.state,totalTimer:m.value.totalTimer,transferTimer:m.value.transferTimer,roundsLoaded:m.value.roundsLoaded,transferred:m.value.transferred??null,weaponBusyTimer:m.value.weaponBusyTimer??null,record:m.value.record,weaponTagIndex:m.weaponTagIndex,source:m.source,startSource:m.startSource,startUnresolved:m.startUnresolved??null,roundsLoadedSource:m.roundsLoadedSource,reason:m.reason??null});
  // slice/native-accepted-state.js accessor (or null); loaded after weapon-state.json.
  // Recorder (authority-1) reloads have no weapon_reload event; packet A anchors an accepted record
  // to the recorded transfer row (native-weapon-magazine-state.js recorderReloadRequests). The
  // refill-only presentation then starts at that accepted start instead of the input-edge /
  // keyframe estimate; the original estimate is kept in inferredStart/inferredEnd.
  function anchorRecorderReloads(){
   for(const [trackId,t] of tracks){
    const list=t.actions;
    for(let i=0;i<list.length;i++){
     const a=list[i];if(a.kind!=='reload'||a.source!=='inventory-refill'||a.reloadStage||!a.refillKey)continue;
     if(a.inferredStart){a.start=[...a.inferredStart];a.end=[...a.inferredEnd];a.estimatedStart=a.inferredEstimatedStart;delete a.acceptedStartSource;delete a.acceptedRecord;}
     const r=acceptedState?.reloadRecordAt?.(trackId,'primary',a.refillKey[0]);
     if(!r||!r.local||r.transferTick!==a.refillKey[0]||r.slot!==a.slot||r.source!=='native-derived')continue;
     const start=[...r.key],prev=list[i-1],next=list[i+1];
     if(prev&&cmp(start,prev.start)<=0||next&&cmp(start,next.start)>=0||cmp(start,a.refillKey)>=0)continue;
     if(!a.inferredStart){a.inferredStart=[...a.start];a.inferredEnd=[...a.end];a.inferredEstimatedStart=a.estimatedStart;}
     let end=a.cancelledBy?[...a.inferredEnd]:[start[0]+a.duration*rate,-1];
     if(a.lifetimeEnd&&cmp(a.lifetimeEnd,end)<0)end=[...a.lifetimeEnd];
     if(next&&cmp(next.start,end)<0)end=[...next.start];
     if(cmp(start,end)>=0)continue;
     a.start=start;a.end=end;a.estimatedStart=false;a.acceptedRecord=[...r.key];a.acceptedStartSource=r.sources?.start||'packet A accepted record';
    }
   }
   all.sort((a,b)=>cmp(a.start,b.start)||a.trackId-b.trackId);
  }
  function setAcceptedState(state){acceptedState=state&&typeof state.magazineAt==='function'?state:null;anchorRecorderReloads();}
  if(options.acceptedState)setAcceptedState(options.acceptedState);
  return {all,tracks,sample,rate,meleeRequests,setAcceptedState,suppressedRemoteShots};
 }
 return {create,meleeDamageRoutes,at,compare:cmp};
});
