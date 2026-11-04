// Native film executor, slice 1 (gap story #1): runs Halo's film schedule
// (slice/native-film-scheduler.js -> slice/native-film-state.js) on the decoded film
// with map definitions from weapon-state.json, and reports where native state stops.
// It never publishes: no replay.nativeZoomStates / nativeCharacterChannels are written,
// so playback is unchanged whatever happens here (publishing is slice 2).
//
// Pieces:
//  * runtime: the executor's 41 callbacks. Traced ones are connected; every UNKNOWN or
//    DECODED one is a named stub that throws NativeUnresolved, never a permissive default.
//  * phases: the six scheduler handlers (EF120 -> 366FC -> E444C -> 34067C). Film inputs
//    a traced native op cannot be built from become an explicit `unresolved` op at the
//    exact native position, so the schedule fails closed there.
//  * runNativeFilmExecutor: 'first-failure' (app, stops at the first blocker) or
//    'measure' (tools, records every blocker and continues as if each one passed; the
//    counts are diagnostics only and nothing measured is ever presented).
//  * nativeReloadNotificationOracle: the reload request path E7C68 -> E4D13 -> E816A ->
//    unit control bits 30/31 tested at 34F03E..34F079, compared with the film's recorded
//    weapon_reload events. Natively 34F056/34F079 accept the action through 379C08 and
//    34F09F (1FFB0) emits event 15 {0, primary, secondary} on the accepting machine.
import {createNativeFilmState} from './native-film-state.js';
import {runNativeFilmSchedule} from './native-film-scheduler.js';
import {filterNativePlayerCommand,nativeCommandMatchesUnit,translateNativeReloadCommand} from './native-player-command.js';
import {createNativeObjectUpdateOrder} from './native-object-update-order.js';
import {resolveReloadAnimation,NATIVE_LABELS,recorderReloadRequests,createNativeWeaponMagazineState,animationTicks} from './native-weapon-magazine-state.js';
import {nativeFilmDefinitions} from './native-film-definitions.js';
import {resolveNativeManagerAction} from './native-graph-routes.js';
import {selectNativeAnimationVariant} from './native-animation-variants.js';
import {createNativeGraphUpdateRuntime} from './native-graph-runtime.js';
import {cancelNativeTask} from './native-task-state.js';
import {resetNativeTaskChannel} from './native-channel-time.js';
import {beginNativeGraphTransition,nativeGraphTransitionRatio} from './native-graph-transition.js';
import {revalidateNativeChannel} from './native-channel-revalidate.js';

// 230A10 with the transition searches enabled. Same body as the archive's direct port
// (native-graph-resolve-state.js, 230A10 with request bits 8/9 set), plus:
//  * 230B74..230C0C: an unchanged route on a live primary keeps the current state
//    (2309D4 / 26B03C / 231354, not ported -> named);
//  * bit 8 clear (230CB9): a move action 0x15..0x18 also looks up its companion
//    0x1CC..0x1CF (table 0x1808AABA0) -> named when it applies;
//  * bit 9 clear (230DBF): with a live primary, 22F29C searches the route's Transitions
//    blocks (231D64: type set +0x28/+0x2C) -> named only when that type set has any.
const LOOPING_ACTIONS=new Set([12,21,22,23,24,29,30,63,64,65,66,25,26,27,28,94,95,96,97,31,79,75,77,100,74,108,680,492]);
const liveChannel=c=>!!c.initialized&&c.graphHandle!==-1&&c.graphHandle!==0xffffffff&&c.animationId>=0;
const blankSelection=handle=>({graphHandle:handle,stringId:-1,animationGraphId:-1,animationId:-1,flags:0,selection:0,stateControl:0,phase:0,speed:1,additional:Array.from({length:2},()=>({graphIndex:-1,animationId:-1,weight:0}))});
function routeTransitions(graph,route){
 const t=graph.modes.find(m=>m.id===route.mode)?.classes.find(c=>c.id===route.weaponClass)?.types.find(x=>x.id===route.weaponType);
 return t?.transitions?.length??0;
}
export function resolveNativeGraphStateWithTransitions(definitions,manager,request,{random,named}){
 const graph=definitions.graphs[manager.graphTag];if(!graph)throw new NativeUnresolved('runtime.graphContext.unbound','graph definition');
 const resolved=resolveNativeManagerAction(graph,manager,request);if(!resolved.success)return null;
 const r=resolved.requested,changed=r.mode!==manager.mode||r.weaponClass!==manager.weaponClass||r.weaponType!==manager.weaponType||r.action!==manager.action;
 if(!changed&&liveChannel(manager.primary)&&!(request.flags&16))throw new NativeUnresolved('graph.retained-state','230BD9 2309D4 / 26B03C / 231354 retained state');
 const state={route:r,flags:request.flags&65535,transitionSeconds:Math.fround(8/30),primary:blankSelection(manager.graphHandle),override:blankSelection(manager.graphHandle)};
 if(resolved.pair.animationId<0)return request.flags&4?state:null;
 if(!(request.flags&0x100)&&r.action>=0x15&&r.action<=0x18)named('graph.locomotion-companion','230CE0 22F1D4 companion 0x1CC..0x1CF');
 if(!(request.flags&0x200)&&liveChannel(manager.primary)&&routeTransitions(graph,r))named('graph.transitions','230E16 22F29C transition search');
 Object.assign(state.primary,{stringId:resolved.route.action,animationGraphId:resolved.pair.graphIndex,animationId:resolved.pair.animationId,flags:request.channelFlags&65535,selection:1});
 if(liveChannel(manager.primary)){
  if(request.flags&64)state.primary.phase=Math.fround(1-Math.fround(manager.primary.ratio));
  else if(request.flags&32)state.primary.phase=Math.fround(manager.primary.ratio);
 }
 if(LOOPING_ACTIONS.has(state.primary.stringId))state.primary.flags|=2;
 if(state.primary.flags&16){
  const pair=selectNativeAnimationVariant(definitions,manager.graphTag,{graphIndex:state.primary.animationGraphId,animationId:state.primary.animationId},{useTls:!!(manager.flags&2),random});
  state.primary.animationGraphId=pair.graphIndex;state.primary.animationId=pair.animationId;
 }
 return state;
}

export const NATIVE_FILM_EXECUTOR_SCHEMA='halo3-native-film-executor/v1';
// The build every trace in the executor modules was taken from (also checked by
// slice/native-film-connection.js); the same identity native-film-accessors.js reports.
export const NATIVE_DLL_SHA256='B209D8454B12DC77E54CCD2C9924EC8D44B8619D21CF98E36FFAF601E67EFB63';
const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1];
const invalid=d=>d===-1||d===0xffffffff||d===null||d===undefined;

// halo3.dll 0x180814D10: per unit-action-type {priority (byte 0), flags (byte 2)}, 84 entries,
// read by the task-channel readiness test 38D5DC / 38D3D4 (dumped with .local-smoke/nfx/vt.cjs).
const ACTION_PRIORITY_BYTES='25,9 20,9 20,0 19,8 19,8 19,8 18,9 18,1 17,8 17,8 15,8 12,8 12,8 10,8 10,8 10,8 10,8 8,8 6,9 6,9 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,8 6,0 6,0 6,8 6,8 6,8 6,8 6,8 5,12 5,8 5,8 4,12 4,12 4,8 4,8 3,31 3,29 3,29 3,29 3,29 2,1 2,0 2,0 2,0 2,0 2,0 2,0 2,0 2,0 2,0 2,0 2,0 2,0 2,0 2,0 2,0 2,0 2,0 2,0';
if(ACTION_PRIORITY_BYTES.split(' ').length!==84)throw Error('0x180814D10 has 84 entries');
export const NATIVE_ACTION_PRIORITIES=Object.freeze(ACTION_PRIORITY_BYTES.split(' ').map(p=>{const [priority,flags]=p.split(',').map(Number);return Object.freeze({priority,flags});}));

export class NativeUnresolved extends Error{
 constructor(blocker,detail=null){super(blocker);this.name='NativeUnresolved';this.blocker=blocker;this.detail=detail;}
}

// The executor's runtime callbacks (docs/native-executor-wiring-scope-2026-10-27.md §2).
// status: traced = connected here; native-fallback = left undefined so the executor uses
// its traced port; adapter = notification without native state; stub = named throw.
export const NATIVE_FILM_CALLBACKS=Object.freeze({
 resolveAnimation:{native:'2C1B58 -> 22E28C',status:'traced'},
 reloadNotification:{native:'34F09F -> 1FFB0 (event 15 emit)',status:'traced'},
 reloadRuntime:{native:'91694 event 15 apply',status:'traced',note:'members connect only after unit +0x110 (header flags) is sourced'},
 applyReloadAnimationTask:{native:'815730 -> 382D88 -> 3B34B4',status:'native-fallback'},
 ammoChanged:{native:'363040',status:'stub'},
 infiniteAmmo:{native:'36AD48',status:'stub'},
 barrelReady:{native:'364D4C barrel +0x218/+0x224',status:'stub'},
 weaponReady:{native:'364D4C weapon +0x17C <= 2',status:'stub'},
 setWeaponState:{native:'36A168',status:'stub'},
 repeatReload:{native:'35F040',status:'stub'},
 weaponAction:{native:'3661E8',status:'stub'},
 weaponEffect:{native:'365EE4 +0x40 / 366270 +0x60',status:'stub'},
 unitReloadBlocked:{native:'3B0768 -> 3B0594',status:'stub'},
 reloadReadinessContext:{native:'38D5DC: 38D2F4, channel +0x30, 814D10',status:'traced'},
 magazineEntered:{native:'-',status:'adapter'},
 reloadStarted:{native:'-',status:'adapter'},
 weaponDirty:{native:'- (replication dirty flag)',status:'adapter'},
 cancelTaskChannels:{native:'38DB6C',status:'stub',note:'leaf traced (native-task-state.js); needs live graph channels'},
 unitActionContext:{native:'34EEF8 gates',status:'traced',note:'tick, game mode (+0x10) and simulation (+0x11) from the film header; isLocalPlayer (E3538) from the film header machines'},
 animationTaskContext:{native:'38F470; manager 22D658 / 26DB70',status:'stub'},
 taskRuntime:{native:'382FA4 / 383094 / 379B30; 815730 / 814E60',status:'traced',note:'category 27 and the reload actions; other categories/actions are named'},
 taskChannel:{native:'38CAA4',status:'traced'},
 requestWeaponSwitch:{native:'action 0x36/0x37: 3B0198 -> 3AF7DC -> 3AFBE8',status:'traced',note:'gates, hold check, empty-hand put-away and equip; readiness, animations and 3910D4 are named steps'},
 requestUnitAction:{native:'379C08',status:'stub'},
 updateUnitGrenades:{native:'34F0A4..34F222',status:'traced',note:'grenade type cycle 35653C; the variant traits 1AFCA8/1B0218 are a named step'},
 beginPlayerGameplayContext:{native:'E7EFC up to E816A',status:'traced',note:'interaction bits 1/2/5/11 are named steps; no-bit commands pass unchanged'},
 finishPlayerGameplayContext:{native:'E7EFC after E81F4',status:'traced',note:'seat, melee/throw and dual-drop are named steps'},
 // Added in slice 2 with the E444C port (not part of the scope doc's 41).
 commandPhaseGates:{native:'E49C1 bit-16 path; players-globals +4/+5',status:'stub'},
 playerInputHistoryStart:{native:'player +4/+38/+40 at creation',status:'stub'},
 editorGate:{native:'111E44 (Forge editor)',status:'traced'},
 playerRepresentation:{native:'E5ECC',status:'traced'},
 weaponUpdate:{native:'35F828',status:'traced',note:'busy word +0x17E and hold +0x17B only; the rest is a named step'},
 magazineReloadStart:{native:'363EC0 -> 365EE4 via native-weapon-magazine-state.js',status:'traced'},
 unitMotorProgram:{native:'382DC1 motor struct program',status:'stub'},
 graphContext:{native:'22D658 / 22D750; 34B614',status:'traced',note:'manager only; the variant RNG seed (B4) and event dispatch are not connected'},
 zoomDispatch:{native:'34F3D0 -> 157974',status:'native-fallback'},
 forcedUnzoomContext:{native:'352978; E5ECC',status:'traced',note:'local-view count (sound, input reset only) is a named step'},
 resetInputZoom:{native:'F786C / F8B04',status:'stub'},
 characterTransitionContext:{native:'3CFAE0 / 3D0B10',status:'stub',note:'leaf traced (native-airborne-transition.js); character ops are slice 4'},
 characterContext:{native:'3B9C50 -> 1DDAB0',status:'stub'},
 updateCharacterContacts:{native:'41D2C0',status:'stub'},
 commitCharacterSupport:{native:'218FFC result',status:'stub'},
 acceptCharacterJump:{native:'3CF490; 5A7584',status:'stub'},
 switchCharacterProgram:{native:'3B358C; 815730',status:'stub'},
 characterVelocity:{native:'15F35C',status:'stub'},
 characterPhysicsResult:{native:'unit +0x554, 381DD8',status:'stub'},
 characterAirborneContext:{native:'3D0288; 38BD38 -> 1FD748',status:'stub'},
 requestCharacterAirborne:{native:'graph manager retention',status:'stub'}
});

// Leaf-port errors that mean "this executor state has no producer yet".
const EXECUTOR_GAPS=[
 [/^Native unit action gates required/,'executor.unit-action-gates','34EEF8: unit +0x110 bit 2, object +0x14 bit 11 and player datum +0x178 have no executor op'],
 [/^Native weapon selection state required/,'executor.unit-weapon-slots','34EF55: equipped +0x262, desired +0x266, last used +0x278 have no executor op'],
 [/^Native player machine ownership required/,'runtime.unitActionContext.isLocalPlayer','E3538 local machine (TLS+0x40 +0x72/+0x76) source struct untraced'],
 [/^Native simulation mode required/,'runtime.unitActionContext.simulation','game globals +0x10/+0x11'],
 [/^Native unit controls required/,'executor.unit-controls','unit +0x188 written through the 34DDE4 control queue (+0x23C/+0x240), untraced'],
 [/^Native player weapon command fields required/,'executor.unit-weapon-set','350ED4 compares the command weapon set with unit +0x260, which has no executor op'],
 [/^Native object lifetime is not live/,'cascade',null],
 [/^Native animation random seed required/,'runtime.graphContext.random','graph variant draw needs the TLS+0x550 / global seed (B4)'],
 [/^Native transition-graph resolver required/,'graph.transition-resolver','state changes outside the 230A10 direct path (request flags without 0x300)']
];

function createRuntime(replay,definitions,weaponState,mode){
 const calls=new Map(),first=new Map();let executor=null,current=null;const notifications=[];
 const go=replay.gameOptions??{};
 // Time globals +8: the tick length the graph and cross-fade steps use.
 const tickSeconds=Math.fround(1/replay.rate.value);
 const unresolved=name=>{throw new NativeUnresolved('runtime.'+name,NATIVE_FILM_CALLBACKS[name]);};
 // An unported step inside a traced function. The app (first-failure) stops there. Measure
 // mode counts it, marks what it would have changed as unknown (graph state, weapon state),
 // and lets the traced unit-state writes that follow in native code proceed.
 const soft=new Map();
 // The one magazine implementation (slice-1 decision), built once per run.
 let validatedMagazine=null;try{validatedMagazine=weaponState?createNativeWeaponMagazineState(replay,weaponState):null;}catch{validatedMagazine=null;}
 const unported=(name,detail,taint=null)=>{
  if(mode!=='measure')throw new NativeUnresolved(name,detail);
  let s=soft.get(name);if(!s)soft.set(name,s={blocker:name,detail,count:0,first:current?[...current.key]:null});s.count++;
  if(taint)taint.unknown=true;
 };
 const OBJECT_TYPE={bipd:0,vehi:1,gint:12};
 const unitType=u=>OBJECT_TYPE[definitions.units[u.unitTagIndex]?.group];
 const slotWeapon=(u,slot)=>slot>=0&&u.inventory[slot]?executor.weapon(u.inventory[slot]):null;
 // 390FF0: 22F50C (= 22EE18 actions lookup) for label 0xC idle on the unit's graph manager,
 // retried with combat 0x8C when asked; 0xEC is the manager's current mode.
 const graphRoute=(u,modeId,weaponClass,weaponType,retry)=>{
  const manager=u.graphManager,graph=manager?.graphTag!=null?definitions.graphs[manager.graphTag]:null;
  if(!graph)throw new NativeUnresolved('runtime.graphContext.unbound','unit graph manager not bound (22D750)');
  if(manager.unknown)throw new NativeUnresolved('graph.state-unknown','graph state after an unported change (3910D4 / transition resolver)');
  const found=m=>resolveNativeManagerAction(graph,manager,{mode:m,weaponClass,weaponType,action:0xc,flags:2}).pair.animationId>=0;
  return found(modeId)||(retry&&modeId!==0x8c&&found(0x8c));
 };
 // 2C1CAC(weapon, 0x26 'ready', 1): the first-person ready animation of the owner's
 // representation (3A6180) under 'dual' when both hands hold a weapon, in ticks (allow-
 // interruption frame if earlier). Same lookup the magazine timers use (2C1B58).
 const readyTicks=(u,w)=>{
  if(!Number.isInteger(u.representationIndex))throw new NativeUnresolved('runtime.resolveAnimation.representation','owner representation index (E5ECC)');
  const r=resolveReloadAnimation(weaponState,w.tagIndex,{representation:[1,3,4].includes(u.representationIndex)?1:0,dual:!!(u.equipped[0]&&u.equipped[1]),label:'ready'});
  return r.animation?animationTicks(r.animation,1,replay.rate.value):0;
 };
 // 3910D4(unit, class, type, isPrimary), primary hand: 23120C(manager, mode 0xEC, class,
 // type, action 0xEC, flags 0x26, channel flags = live primary ? its flags : 0x1D) ->
 // 230A10 -> 231010 apply. The overlay re-validation (22F870 / 22D9B0 -> 383094) and the
 // interpolator kick (392BCC / 3456CC) that follow are named steps.
 const graphWeaponChange=(u,weaponClass,weaponType,isPrimary)=>{
  const manager=u.graphManager;
  if(!manager||manager.graphTag==null)throw new NativeUnresolved('runtime.graphContext.unbound','unit graph manager not bound');
  if(manager.unknown)throw new NativeUnresolved('graph.state-unknown','graph state after an unported change');
  if(u.damageFlags&4)return;// 39113F: a dead unit only reports success
  if(!isPrimary){unported('switch.draw.graph-weapon-secondary','3910D4 secondary-hand class/type (unit +0x40E)',manager);return;}
  const oldClass=manager.weaponClass,oldType=manager.weaponType;
  const request={mode:0xec,weaponClass,weaponType,action:0xec,flags:0x26,channelFlags:liveChannel(manager.primary)?manager.primary.flags&0xffff:0x1d};
  const named=(n,d)=>unported(n,d,manager);
  const state=resolveNativeGraphStateWithTransitions(definitions,manager,request,{random:{},named});
  if(!state||!createNativeGraphUpdateRuntime(definitions,manager,{random:{},transition:s=>startTransition(u,s)}).applyGraphState(state))return;// 39120A
  // 391210: the rest runs only when the class or the type changed.
  if(!((oldClass!==weaponClass&&weaponClass!==0xec)||(oldType!==weaponType&&weaponType!==0xec)))return;
  // 392BCC(1, 0, action, action, 0) = 8/30. 22D9B0 re-validates overlays 0 and 2 on the new
  // route; a failure force-cancels the active task in slot 2 / slot 1 (383094).
  const bound=manager.graphHandle!==0xffffffff&&manager.graphHandle!==-1;
  for(const [overlay,slot] of [[0,2],[2,1]]){
   if(bound&&revalidateNativeChannel(definitions,manager,manager.overlays[overlay],{weaponClass:0xec,weaponType:0xec},named))continue;
   const t=u.tasks[slot];if(t.category!==-1&&t.motorType!==-1&&t.active)cancelNativeTask(t,true,traced.taskRuntime(u));
  }
  // 391356: 3456CC cross-fade unless manager +0x80 bit 4 (no writer found).
  if(!(manager.flags&0x10))startTransition(u,Math.fround(8/30));
  // 391459: kind-0 descriptor +0x20 = 382754, the aim selection components (2303EC 0x28F /
  // 0x1F3). Selections are not part of the published channels (slice 3).
  unported('graph.selections-update','382754 2303EC aim selections after a weapon change');
 };
 // 3456CC(object, seconds) -> 22DFC0: an object with a model and nodes (+0x132 >> 5 = render
 // model nodes) snapshots its pose and starts the manager's cross-fade (+0x68).
 const startTransition=(u,seconds)=>{
  const m=u.graphManager,def=definitions.units[u.unitTagIndex];
  if(!m?.transition)throw new NativeUnresolved('runtime.graphContext.unbound','graph manager cross-fade record');
  if(!def?.model)return false;
  if(!Number.isInteger(def.renderNodeCount))throw new NativeUnresolved('runtime.graphContext.nodes','unit render model node count (+0x132)');
  const started=beginNativeGraphTransition(m.transition,seconds,def.renderNodeCount,tickSeconds);
  // The snapshot is the pose at this tick; the channel contract publishes when it was taken.
  if(started)m.transitionSnapshot=[...current.key];
  return started;
 };
 const defFlags=w=>{const f=w.definition.definitionFlags;if(!Number.isInteger(f))throw new NativeUnresolved('runtime.weapon-definition-flags','weapon def +0x18C');return f;};
 // 35868C(unit, -1, weapon) for an unparented unit: vehicles pass; otherwise the graph route
 // for the weapon's class/type (retry when def +0x18C bit 0 or bit 8), and a unit with a
 // player is refused a weapon whose def +0x18C bit 23 is set.
 const canHold=(u,w)=>{
  if(u.parentDatum!==-1)unported('switch.hold.seat','35868C parent seat checks (+0x24E, seat stride 0xD4)');
  if(unitType(u)===1)return true;
  const f=defFlags(w);
  let ok=graphRoute(u,0xec,w.definition.graphClass,w.definition.graphType,!!(f&1)||!!(f&0x100));
  if(u.playerDatum!==-1&&(f>>>23)&1)ok=false;
  return ok;
 };
 const owner=w=>{if(!w.owner)throw new NativeUnresolved('runtime.resolveAnimation.owner','weapon without owner unit');return executor.unit(w.owner);};
 const traced={
  // 2C1B58: first-person graph of the owner's representation (3A6180 maps 1,3,4 to entry 1),
  // 'dual' when the owner holds two weapons (0x180358640), label from 0x1802C2000.
  resolveAnimation(w,action){
   const u=owner(w);
   if(!Number.isInteger(u.representationIndex))throw new NativeUnresolved('runtime.resolveAnimation.representation','owner representation index (E5ECC) arrives with unit-context');
   const label=NATIVE_LABELS[action];if(!label)throw new NativeUnresolved('runtime.resolveAnimation.action','weapon action '+action);
   const r=resolveReloadAnimation(weaponState,w.tagIndex,{representation:[1,3,4].includes(u.representationIndex)?1:0,dual:!!(u.equipped[0]&&u.equipped[1]),label});
   return r.animation?{frameCount:r.animation.frameCount,events:r.animation.frameEvents}:null;
  },
  reloadNotification(u,primary,secondary){notifications.push({key:current?[...current.key]:null,sequence:current?.sequence??null,trackId:u.trackId,lifetime:u.ref.lifetime,datum:u.ref.datum,primary,secondary});},
  reloadRuntime(){
   // 91694: the unit header test (object type mask 0x1003 = biped 0, vehicle 1, giant 12;
   // unit +0x110 bit 2) runs before any member. +0x110 is executor state (zero fill, kill
   // from the replicated dead flag); the type is the unit tag's group.
   const OBJECT_TYPE={bipd:0,vehi:1,gint:12};
   const resetMagazines=w=>{for(const m of w.magazines)Object.assign(m,{state:0,remainingTicks:-1,transferTicks:-1,transferTotalTicks:-1,completionOffsetTicks:0});};
   return {resolveReference:ref=>{for(const u of executor.liveUnits())if(u.ref.datum===ref)return u.ref;return -1;},
    unitHeader:ref=>{const u=executor.unit(ref),type=OBJECT_TYPE[definitions.units[u.unitTagIndex]?.group];
     if(!Number.isInteger(type))throw new NativeUnresolved('runtime.reloadRuntime.unitHeader.type','unit tag group');
     return {type,flags110:u.damageFlags};},
    // 38DC80: the first live task slot (category, motor type, active byte) with that type.
    findTask:(ref,type)=>executor.unit(ref).tasks.find(t=>t.category!==-1&&t.motorType!==-1&&t.active&&t.type===type)??null,
    cancelTask:(ref,task,force)=>cancelNativeTask(task,force,traced.taskRuntime(executor.unit(ref))),
    // Unit +0x262 / +0x263 -> 356388.
    equippedWeapon:(ref,slot)=>executor.unit(ref).equipped[slot]??-1,
    // 363FCC(w, 0) and 368274: every magazine back to state 0 (no transfer).
    cancelReload:w=>resetMagazines(executor.weapon(w)),
    resetWeapon:w=>resetMagazines(executor.weapon(w)),
    // 362EA0 -> 366354: magazine state 1..6.
    magazineActive:(w,index)=>{const m=executor.weapon(w).magazines[index];return !!m&&m.state>=1&&m.state<=6;},
    // 36A168(w, 0, 1): weapon state 0 plus its first-person action on the weapon's graph.
    setWeaponState:(w,state)=>{executor.weapon(w).state17C=state;unported('weapon.state-animation','36A168 weapon first-person action on the weapon graph');},
    // 379C08 -> action table 0x180814E60: 0x3D / 0x3F start 3B0768 (requestReload).
    requestTask:(ref,type)=>executor.requestReload(ref,type),
    // 1FFB0 / 2005C only send event 15 on the accepting machine (network); no unit state.
    notifyReload:()=>{}};
  },
  // 34EFA0/34EFAB read game globals +0x10 (game mode, film header options byte 0, as the
  // 216749 death-camera gate) and +0x11 (game simulation, options byte 1). The leaf names
  // them simulationType/simulationState. isLocalPlayer is E3538: the players globals'
  // local machine (exists +0x72, identifier +0x76/+0x7A) against player +0x14/+0x18, both
  // filled from the film header machines (H3EK 1403685B0, worker-game-options-patch.cjs).
  unitActionContext(u,o){
   if(!Number.isInteger(go.gameMode)||!Number.isInteger(go.gameSimulation))throw new NativeUnresolved('runtime.unitActionContext.simulation','film header game options');
   const context={tick:o.tick,simulationType:go.gameMode,simulationState:go.gameSimulation};
   if(!invalid(u.playerDatum)){
    const player=(go.players??[]).find(p=>p.index===(u.playerDatum&0xffff));
    if(player&&typeof go.localMachineExists==='boolean')context.isLocalPlayer=go.localMachineExists&&player.machineIdentifier===go.localMachineIdentifier;
   }
   return context;
  },
  magazineEntered(){},reloadStarted(){},weaponDirty(){},
  // The unit's graph manager (object +0x14C, 22D658 init / 22D750 bind from object_new 341AE8).
  // Graph variant draws need the TLS+0x550 / global seed, which is not sourced (B4).
  // 399FFC context: the manager, the tick length (time globals +8), the cross-fade start
  // (3456CC / 22DFC0), the 38CAA4 slot channels and the task handlers. Channel events go
  // to 34B614: sounds (type 1) and dialogue (3) are presentation and are only recorded;
  // effects (2, 14D440 / 14D1C8) can deal damage and are a named step.
  graphContext(u,op){
   const manager=u.graphManager;
   if(!manager)throw new NativeUnresolved('runtime.graphContext.unbound','unit has no graph manager');
   if(op?.kind!=='graph-tick')return {manager,runtime:{random:{},transition:s=>startTransition(u,s)}};
   if(manager.unknown)throw new NativeUnresolved('graph.state-unknown','graph state after an unported change');
   const tasks=traced.taskRuntime(u);
   return {manager,runtime:{random:{},simulationDelta:tickSeconds,
    transition:s=>startTransition(u,s),beginTransition:s=>startTransition(u,s),
    channel:slot=>traced.taskChannel(u,slot),
    dispatchChannelEvent:event=>{
     (manager.events??=[]).push({key:[...current.key],type:event.type,frame:event.frame,tag:event.reference?.Index??null,eventType:event.eventType??null});
     if(event.type===2)unported('graph.event.effect','34B614 animation effect event (14D440 / 14D1C8)');
    },
    categoryEvents:tasks.categoryEvents,actionEvents:tasks.actionEvents,
    categoryFinish:tasks.categoryFinish,actionFinish:tasks.actionFinish,
    resetChannel:channel=>resetNativeTaskChannel(channel),
    secondaryFinished:()=>unported('graph.secondary-finished','392E3C 22F870 / 22DE1C after a slot-1 task',manager),
    updateInterpolator:()=>{throw new NativeUnresolved('graph.interpolator','26DEA4 interpolator update');},
    updateFacial:()=>{throw new NativeUnresolved('graph.facial','26E6B0 facial channel');}}};
  },
  // Task handlers (383094 cancel, 382FA4 finish, 379B30 predicate). Category records come
  // from the motor program table 0x180815730 (+0x80 list, count +0x88; 3B3550 finds by id):
  // category 27 is the same record 0x1808B4C90 for programs 0 and 1, finish +0x38 = 16DB0
  // (returns 1), cancel +0x30 = none. Action records 0x180814E60: predicate +0x08, finish
  // +0x18, cancel +0x20 (reload 0x3D..0x40: 3B079C / none / 3B0844).
  taskRuntime(u){
   const reload=t=>t>=0x3d&&t<=0x40;
   const category=(motor,cat)=>{if(cat===27&&(motor===0||motor===1))return true;throw new NativeUnresolved('runtime.taskRuntime.category','motor '+motor+' category '+cat+' handlers (0x180815730)');};
   return {
    categoryFinish:(motor,cat)=>category(motor,cat)?()=>true:null,
    categoryCancel:(motor,cat)=>{category(motor,cat);return null;},
    // 382F00: category 27 has no event hook (+0x28), nor do the switch and reload actions
    // (+0x10).
    categoryEvents:(motor,cat)=>{category(motor,cat);return null;},
    actionEvents:type=>{if(!reload(type)&&type!==0x36&&type!==0x37)unported('task.action-events','0x180814E60['+type+'] +0x10');},
    actionFinish:type=>{if(!reload(type))unported('task.action-finish','0x180814E60['+type+'] +0x18 finish');},
    // 3B0844: unless motor flag 8, 363FCC(hand weapon, 0); then 2005C (event-15 cancel, network).
    actionCancel:type=>{
     if(!reload(type)){unported('task.action-cancel','0x180814E60['+type+'] +0x20 cancel');return;}
     if(u.motorFlags&8)return;
     const hand=u.equipped[type>0x3e?1:0];
     if(hand)for(const m of executor.weapon(hand).magazines)Object.assign(m,{state:0,remainingTicks:-1,transferTicks:-1,transferTotalTicks:-1,completionOffsetTicks:0});
    },
    // 38CB68 -> 26AF20: the task slot's channel (38CAA4) is reset.
    resetChannel:task=>resetNativeTaskChannel(traced.taskChannel(u,u.tasks.indexOf(task))),
    // The executor answers 0x3D..0x40 itself (nativeReloadActionActive); other actions with
    // a predicate are not ported.
    actionPredicate:type=>{if(reload(type))return null;if(type===0x36||type===0x37)return null;unported('task.action-predicate','0x180814E60['+type+'] +0x08');return null;}
   };
  },
  // 38CAA4: task slots 0..3 drive the primary channel and overlays 2, 0, 1.
  taskChannel(u,slot){
   const m=u.graphManager;
   if(!Number.isInteger(slot)||slot<0||slot>3||!m||m.kind!==0||m.overlays?.length!==3||!m.primary)throw new NativeUnresolved('runtime.taskChannel','task slot channel layout (38CAA4)');
   if(m.unknown)throw new NativeUnresolved('graph.state-unknown','graph state after an unported change');
   return slot===0?m.primary:m.overlays[[2,0,1][slot-1]];
  },
  // 352978 context. localViews only decides the zoom-out sound and the per-view input reset;
  // the unit's zoom state clears either way. Representation and binocular sound are traced.
  forcedUnzoomContext(u){
   unported('zoom.local-views','352978 local-view enumeration (out sound, input reset only)');
   const rep=u.representationIndex;
   return {localViews:0,representationIndex:rep,binocularOutSound:Number.isInteger(rep)?(definitions.globals?.representations?.[rep]?.binocularOut?.id??-1):-1};
  },
  // 382DC1: motor program at the unit's motor struct (+[+0x162]); programs 0 (ground) and 1
  // (airborne) both register category 27. Which one is live is character physics (3B358C).
  unitMotorProgram(){unported('unit.motor-program','382DC1 unit motor program (character physics, 3B358C)');return 0;},
  // 38F470 context: the unit's graph manager, the TLS/global variant seeds (not sourced) and
  // the 38D5DC readiness inputs.
  animationTaskContext(u){
   const manager=u.graphManager;
   if(!manager)throw new NativeUnresolved('runtime.graphContext.unbound','unit graph manager not bound');
   if(manager.unknown)throw new NativeUnresolved('graph.state-unknown','graph state after an unported change');
   return {manager,random:{},runtime:{random:{},transition:s=>startTransition(u,s),
    resolveAdditionalAction:()=>{throw new NativeUnresolved('graph.locomotion-companion','22DE1C paired action');}},
    readiness:()=>{const r=traced.reloadReadinessContext(u);return {weaponsReady:r.weaponsReady,playerControlled:r.playerControlled,channelFlags:r.channelFlags,priorities:r.priorities};}};
  },
  // 3B0673: unit +0x173 bit 0 (+0x170 bit 24). 359210, run every unit tick from 34F8C1,
  // clears bits 24/25 (359282) and sets bit 24 (359541) when the spread of a six-entry
  // vector history (+0x2D4, ring +0x31C, refilled after damage within 30 ticks, +0x320)
  // exceeds a threshold; the vector comes from 35C814 / 35DA58. Not ported (kinematics).
  unitReloadBlocked(){unported('unit.reload-blocked-bit24','359210 unit +0x170 bit 24 from the +0x2D4 vector history');return false;},
  // 2b-3: the executor's magazine acceptance and magazine-0 state are read from the
  // validated producer (native-weapon-magazine-state.js: 365EE4 start, 36A394 timers,
  // 35F174 ticks, interrupts), keyed by the unit's track and hand at this tick.
  magazineReloadStart(u,w,{equippedSlot,magazineIndex}){
   if(magazineIndex!==0)unported('magazine.second-magazine','365EE4 for magazine 1 (validated producer covers magazine 0)');
   const tick=current.key[0],hand=equippedSlot?'secondary':'primary';
   const r=validatedMagazine?.records.find(x=>x.trackId===u.trackId&&x.hand===hand&&x.tick===tick);
   if(!validatedMagazine)throw new NativeUnresolved('runtime.magazine-producer','validated magazine producer unavailable');
   return r?r.state:null;
  },
  // E5ECC: campaign role in game mode 1; the Forge editor (111E44) gives 5; otherwise player
  // +0x7C appearance 0 -> 2 and 1 -> 3.
  playerRepresentation(player,appearance){
   if(go.gameMode===1)unported('representation.campaign','E5F05 campaign role (+0x1D7)');
   if(go.gameEngine===5)unported('command.editor-gate','E5F44 111E44 Forge editor state');
   return appearance===1?3:2;
  },
  // 38D5DC inputs: 38D2F4 (weaponsReady = a held primary and every held weapon with
  // +0x17E <= 0; playerControlled = a unit with a player), channel +0x30 per task slot
  // (38CAA4: 0 primary, 1..3 overlays 2, 0, 1) and the 814D10 priority table.
  reloadReadinessContext(u){
   const manager=u.graphManager;
   if(!manager)throw new NativeUnresolved('runtime.graphContext.unbound','unit graph manager not bound');
   if(manager.unknown)throw new NativeUnresolved('graph.state-unknown','graph state after an unported change (3910D4 / transition resolver)');
   const held=[0,1].map(h=>slotWeapon(u,u.equippedSlots[h]));
   const playerControlled=unitType(u)!==undefined&&u.playerDatum!==-1;
   if(held.some(w=>w&&!Number.isInteger(w.busyTicks17E)))throw new NativeUnresolved('runtime.weapon-busy-word','weapon +0x17E after an unported put-away');
   const weaponsReady=playerControlled&&!!held[0]&&held.every(w=>!w||w.busyTicks17E<=0);
   const channels=[manager.primary,manager.overlays[2],manager.overlays[0],manager.overlays[1]];
   return {weaponsReady,playerControlled,channelFlags:channels.map(c=>(c.flags??0)&0xffff),priorities:NATIVE_ACTION_PRIORITIES};
  },
  // 35F828 weapon update: the busy word +0x17E and the prediction hold +0x17B count down
  // first (35FF84..35FFC6); the rest of the update (state machine +0x17C, barrels,
  // triggers, magazines, heat) is not ported.
  weaponUpdate(w){
   if(Number.isInteger(w.busyTicks17E)&&w.busyTicks17E>0)w.busyTicks17E--;
   if(w.predictionTicks>0)w.predictionTicks--;
   // 2b-3: magazine 0 of a held weapon follows the validated producer at this tick (its
   // 35F174 runs inside this same weapon update, 0x180360038).
   const owner=w.owner?executor.unit(w.owner):null,hand=owner?owner.equipped.findIndex(r=>r&&r.lifetime===w.ref.lifetime):-1;
   if(owner&&hand>=0&&validatedMagazine&&w.magazines[0]){
    const s=validatedMagazine.stateAt(owner.trackId,hand?'secondary':'primary',current.key[0]);
    if(s?.value&&Number.isInteger(s.value.state))w.magazines[0].state=s.value.state;
   }
   unported('weapon-update.rest','35F828 after 35FFC6: state machine +0x17C, barrels, triggers, magazine 35F174, heat');
  },
  // E444C gates whose values playback does not show: the action +0x40 bit-16 path (E49C1 ->
  // 18A1F0) and the players-globals input bytes +4 (E8FE4 default path) / +5 (command reset).
  commandPhaseGates(u,action){
   if(action.actionFlags&0x10000)unported('command.bit16-path','E49C1 action +0x40 bit 16 -> 18A1F0');
   unported('command.players-globals-input','E4B68 / E4C5F players-globals (TLS+0x40) bytes +4 and +5');
  },
  playerInputHistoryStart(player){unported('input.player-input-history','player '+player+' +4/+38/+40 at player creation');},
  // 111E44: game mode 2 and 101144() == 5, the active variant engine (14B068: options
  // +0x15F8 = film header gameEngine), then the player's editor state.
  editorGate(){
   if(go.gameMode!==2||go.gameEngine!==5)return false;
   unported('command.editor-gate','111E44 Forge editor state (FB72C / 1115FC)');return false;
  },
  // E7EFC before E816A: interactions keyed by action flag bits 2, 1, 5 and 11 (EAE1C,
  // EAF24, EAA90, EAC68 / EAD68); each clears its bit only when the interaction happens.
  beginPlayerGameplayContext(u,command){
   for(const bit of [2,1,5,11])if(command.actionFlags&(1<<bit))unported('command.interaction.bit'+bit,'E7EFC interaction for action flag bit '+bit);
  },
  // E7EFC after E81F4, for an unparented unit in multiplayer.
  finishPlayerGameplayContext(u,command){
   if(u.parentDatum!==-1)unported('command.seat','E8203..E8391 seat flags and exit request');
   let c=BigInt(command.controls);
   if(c&0x10n)unported('command.controls-bit4','E83A6 357814');
   if(c&0x60n)unported('command.melee-throw','E83CC..E88AB melee / throw initiation');
   const primary=u.equipped[0]?executor.weapon(u.equipped[0]):null;
   // E8914: a primary weapon with def +0x18C bits 7/8 drops control bit 29.
   if(primary&&(defFlags(primary)&0x180))c&=~(1n<<29n);
   command.controls=Number(c);
   if(c&(1n<<29n))unported('command.throw-request','E893F 379C08 action 0x38');
   // E8972..E899D: a primary weapon with def bit 0 keeps the unit's selection.
   if(primary&&(defFlags(primary)&1)){
    command.weaponSet=u.weaponSet;command.weapon1=u.desiredSlots[0];command.weapon2=u.desiredSlots[1];
    if(c&0x20080000n)unported('command.dual-drop','E899D EAD68');
   }
   // E89AC: the campaign block is skipped in game mode 2; E8CC1.. updates player-side
   // aim-assist statistics (+0x1C0..+0x1D0), not the unit or the command.
  },
  // 34F0A4..34F222, after the weapon actions and before zoom acceptance 34F243.
  updateUnitGrenades(u){
   // 35653C(unit, desired, 0): the first type from desired (or 0), cycling 0..3, whose
   // count +0x294 is above zero, else -1.
   const firstAvailable=desired=>{const start=desired!==-1?desired:0;let t=start;do{if(u.grenadeCounts[t]>0)return t;t=t===3?0:t+1;}while(t!==start);return -1;};
   if(u.requestedGrenade!==u.currentGrenade){
    const t=firstAvailable(u.requestedGrenade);
    // 34F0EE..34F18F plays the switch sound for the player's local views (presentation).
    if(t!==-1&&t!==u.currentGrenade)u.currentGrenade=t;
   }
   // 1AFCA8: game variant trait (game globals +0xFB88 bit 23, else 1B0548 on the player).
   // When it passes, counts below 1 are raised unless 1B0218, and a desired -1 becomes 0.
   unported('grenades.variant-trait','34F1B0 1AFCA8 / 1B0218 game variant grenade traits (game globals +0xFB88 bits 23 and 29)');
  },
  // Switch action 0x36/0x37 start 3B0198 -> put-away 3AF7DC -> draw 3AFBE8.
  requestWeaponSwitch(u,request){
   const hand=request.type===0x37?1:0,other=1-hand;
   if(!request.force){
    if(u.equippedSlots[hand]===u.desiredSlots[hand])return false;
    unported('switch.readiness','3B0236 38D5DC task-channel readiness and unit +0x173 bit 0 (unforced switch)');
   }
   const desired=u.desiredSlots[hand],w=slotWeapon(u,desired);
   if(desired!==-1&&!w)return false;// 356388 -> -1
   if(desired!==-1&&!canHold(u,w))return false;
   // 3AF7DC: an empty hand has nothing to put away. A held weapon is put away by animation,
   // or, forced with cancelChannels, by 38D76C + 3AF9C0 (weapon reset, hand -> -1).
   if(u.equippedSlots[hand]!==-1){
    if(!(request.force&&request.cancelChannels)){unported('switch.put-away.animation','3AF7DC put_away animation task (382D88 category 0x1B)',u.graphManager);return true;}
    const held=slotWeapon(u,u.equippedSlots[hand]);
    // 3AF935: 38D76C(unit, mask, mask) with mask 0xC (4 when a secondary is desired) for the
    // primary hand and 8 for the secondary; it cancels only active overlapping tasks.
    const mask=hand===0?(u.desiredSlots[1]!==-1?4:0xc):8;
    for(const t of u.tasks)if(t.category!==-1&&t.motorType!==-1&&t.active&&(t.channelMask&mask)&&!(t.channelMask&~mask))
     cancelNativeTask(t,true,traced.taskRuntime(u));
    // 3AF9C0: 363FCC(w, 0) and 368274 return every magazine to state 0, +0x172 (trigger flags)
    // = 0; 3626F8's put-away busy word is not ported (a later draw overwrites it).
    if(held){
     for(const m of held.magazines)Object.assign(m,{state:0,remainingTicks:-1,transferTicks:-1,transferTotalTicks:-1,completionOffsetTicks:0});
     held.triggerFlags172=0;held.busyTicks17E=null;
     unported('switch.put-away.weapon','3AFA31 3626F8 put-away busy word, 3AFA60 36B2C0');
    }
    u.equippedSlots[hand]=-1;u.equipped[hand]=null;
   }
   // 3AFBE8 draw.
   const otherWeapon=slotWeapon(u,u.desiredSlots[other]);
   const slotFree=!u.equippedSlots.includes(desired);// 3AFB80
   const drawn=slotFree?w:null;if(!drawn)return true;
   const f=defFlags(drawn),vehicle=unitType(u)===1;
   const retry=(!!(f&1)||!!(f&0x100))&&!vehicle&&u.parentDatum===-1;
   const graphClass=otherWeapon?0x1f4:drawn.definition.graphClass;
   const routed=graphRoute(u,0xec,graphClass,drawn.definition.graphType,retry);
   if(!routed&&!vehicle&&u.seatIndex===-1)return true;// 3AFD56 -> AFF2C
   if(routed)graphWeaponChange(u,graphClass,drawn.definition.graphType,hand===0);
   if(u.equippedSlots[hand]!==-1)return true;// 3AFD8D -> AFF29
   // 3AFDBF / 3AFDD2: equip and stamp the slot's last-used time.
   u.equippedSlots[hand]=desired;u.weaponLastUsed[desired]=current.key[0];u.equipped[hand]=u.inventory[desired];
   // 362598(weapon, skipEffects, skipAnimation) with both false: magazines reset (368274 ->
   // 36A394(w,m,0)), weapon state 9 (36A168), ready effect/sound (presentation) and +0x17E =
   // 2C1CAC(weapon, 0x26 'ready', mode 1).
   for(const m of drawn.magazines)Object.assign(m,{state:0,remainingTicks:-1,transferTicks:-1,transferTotalTicks:-1,completionOffsetTicks:0});
   drawn.state17C=9;
   drawn.busyTicks17E=readyTicks(u,drawn);
   unported('switch.draw.after-equip','3AFDE3 3AF6F4, 3AFE25 3AF764, forced unzoom 352978, +0x218 reset, ready animation 382D88');
   return true;
  }
 };
 const callbacks={};
 for(const [name,info] of Object.entries(NATIVE_FILM_CALLBACKS)){
  if(info.status==='native-fallback')continue;
  const fn=traced[name]??(()=>unresolved(name));
  callbacks[name]=(...args)=>{calls.set(name,(calls.get(name)??0)+1);if(!first.has(name)&&current)first.set(name,[...current.key]);return fn(...args);};
 }
 return {callbacks,notifications,calls,first,soft,bind(e){executor=e;},set current(op){current=op;},get current(){return current;}};
}

const datumOf=hex=>parseInt(hex,16)>>>0;
// Scheduler phase handlers. State held here is film-side bookkeeping (which unit and
// weapon lifetimes exist, which player a unit belongs to); executor state stays inside
// createNativeFilmState.
function createPhases(replay,definitions,runtime){
 const units=new Map(),blocked=new Map(),players=new Map(),playerUnit=new Map(),counts=new Map();
 const count=k=>counts.set(k,(counts.get(k)??0)+1);
 const go=replay.gameOptions??{};
 const localSlots=new Set((go.players??[]).filter(p=>go.localMachineExists&&p.machineIdentifier===go.localMachineIdentifier).map(p=>p.index));
 const unresolved=(blocker,detail,lifetimes=[])=>{for(const l of lifetimes)if(l&&!blocked.has(l))blocked.set(l,blocker);return {kind:'unresolved',blocker,detail};};
 // objects_update 0x18034067C order over the film's unit lifetimes (early movers, then
 // datum index). Weapons are attached children updated after their unit (0x180347F2A).
 const lifetimes=[];
 {const byLife=new Map();
  for(const r of replay.nativeFilmInputs.records){
   if(r.kind==='unit-create'){const l={objectId:r.datum,lifetimeId:r.unitLifetime,kind:'unit',trackId:r.trackId,unitTagIndex:r.unitTagIndex??null,start:r.key,end:null};byLife.set(r.unitLifetime,l);lifetimes.push(l);}
   else if(r.kind==='unit-delete'){const l=byLife.get(r.unitLifetime);if(l)l.end=r.key;}
  }}
 const objectFlagsByTag=new Map(Object.entries(definitions.objectFlags).map(([k,v])=>[+k,v]));
 const order=createNativeObjectUpdateOrder(lifetimes,{objectFlagsByTag,coveredKinds:'units'});
 const unitRef=r=>({datum:datumOf(r.datum),lifetime:r.unitLifetime});
 // Native weapon objects are allocated at playback (347B88); films carry no weapon datum.
 const weaponRef=lifetime=>({datum:0xffffffff,lifetime});
 const phase={
  // 366FC actor controls / prediction staging: films carry no actor or prediction frames.
  beforeQueues(){count('P1 366FC (assumed empty)');return [];},
  applyQueueRecord(r){
   count('record:'+r.kind);
   switch(r.kind){
    case 'unit-create':{
     units.set(r.unitLifetime,{ref:unitRef(r),trackId:r.trackId,unitTagIndex:r.unitTagIndex,inventory:[null,null,null,null]});
     // 399BDC/347CB8: four zeroed task entries per unit. object_new 341AE8 then initialises
     // the graph manager (22D658 at object +0x14C) and binds the model's animation graph
     // (22D750 at 342274, model +0x2C, useTls = 1). 22D6F0 compares the graph skeleton with
     // the render model node count.
     const def=definitions.units[r.unitTagIndex],graph=def?.graph?definitions.graphs[def.graph.id]:null;
     const binding={graphHandle:graph?graph.tagIndex:0xffffffff,renderModelHandle:def?.renderModel?def.renderModel.id:0xffffffff,
      graphNodeCount:graph?.skeletonNodeCount??null,renderNodeCount:def?.renderNodeCount??null,useTls:true};
     // Object type from the tag group (object header +0x96; mask 0x1003 = biped/vehicle/giant).
     const objectType={bipd:0,vehi:1,gint:12}[def?.group];
     return [{kind:'create-unit',ref:unitRef(r),trackId:r.trackId,unitTagIndex:r.unitTagIndex,taskCount:4,objectType},
      {kind:'create-graph',ref:unitRef(r)},{kind:'bind-graph',ref:unitRef(r),binding}];
    }
    case 'unit-delete':{
     units.delete(r.unitLifetime);for(const [slot,u] of playerUnit)if(u===r.unitLifetime)playerUnit.delete(slot);
     return [{kind:'delete-unit',ref:unitRef(r)}];
    }
    case 'unit-controller-input':{
     // 877A4 mask bit 14: the controlling player index (+0xA0 -> +0x32C); 35D4A8 links it.
     // Commands follow the player's linked unit (player +0x28), kept here for P4.
     const u=units.get(r.unitLifetime);if(!u)return [];
     u.playerSlot=r.playerSlot;
     if(r.playerSlot>=0)playerUnit.set(r.playerSlot,r.unitLifetime);
     else for(const [slot,life] of playerUnit)if(life===r.unitLifetime)playerUnit.delete(slot);
     return [{kind:'unit-player-link',ref:u.ref,player:r.playerSlot,simulation:go.gameSimulation}];
    }
    case 'unit-grenade-counts':{const u=units.get(r.unitLifetime);return u?[{kind:'unit-grenade-counts',ref:u.ref,counts:r.counts}]:[];}
    // 55B38: a set dead flag kills the unit (36EC80); a clear one changes nothing.
    case 'unit-dead-flag':{const u=units.get(r.unitLifetime);return u&&r.dead?[{kind:'unit-kill',ref:u.ref}]:[];}
    case 'unit-command-context':return [{kind:'unit-command-context',ref:unitRef(r),commandContextId:r.commandContextId}];
    case 'weapon-definition':{
     const u=units.get(r.unitLifetime),ops=[];if(!u)return [unresolved('input.weapon-definition-owner','weapon record for a unit lifetime the film did not create')];
     if(r.weaponLifetime&&r.allocationRequired){
      // 877A4 groups 18..21 -> 35D00C: placement (341508), object_new (341AE8 -> weapon
      // constructor 35ED7C), slot insert (359E1C). Weapon +0x15C bit 1 (set by 384D3C, a
      // vtable entry), the weapon controls and the +0x180 busy word's constructor value are
      // not traced yet, so they stay null; the datum is allocated at playback.
      ops.push({kind:'create-weapon',ref:weaponRef(r.weaponLifetime),tagIndex:r.tagIndex,objectFlags15c:null,weaponTimer:null,controls:null});
      ops.push({kind:'inventory-bind',ref:u.ref,slot:r.slot,weapon:weaponRef(r.weaponLifetime)});u.inventory[r.slot]=r.weaponLifetime;
     }else if(!r.weaponLifetime&&r.previousLifetime){ops.push({kind:'inventory-bind',ref:u.ref,slot:r.slot,weapon:null});u.inventory[r.slot]=null;}
     return ops;
    }
    case 'unit-selection':{
     // Replicated selection is the weapon set and the DESIRED hands (877A4 bit 17); the
     // equipped hands and weapons change only through the switch task (tasks 0x36/0x37).
     const u=units.get(r.unitLifetime);if(!u)return [];
     return [{kind:'unit-weapon-selection',ref:u.ref,weaponSet:r.selection.set,desiredSlots:[r.selection.primary,r.selection.secondary]}];
    }
    case 'weapon-replicated-state':{
     if(!r.weaponLifetime)return [];
     // 3633BC: replicated rounds reach the live value only while weapon +0x17B is 0. Only
     // local fire/transfer (363350) sets it, so a remote player's weapon applies directly;
     // the recording machine's own fire is not run here.
     const owner=units.get(r.unitLifetime);
     if(owner&&localSlots.has(owner.playerSlot))return [unresolved('input.weapon-prediction-hold','weapon +0x17B after local fire (366858 -> 363350) on the recording machine')];
     return [{kind:'weapon-replicated-ammo',ref:weaponRef(r.weaponLifetime),loaded:r.state.loaded,reserve:r.state.reserve}];
    }
    case 'simulation-event-input':{
     const e=r.event;
     if(e.type===15)return [{kind:'film-reload',ref:null,payload:e.payload,reference:e.references?.[0]?.value??-1}];
     // Damage can set object +0x14 bit 11 (3743F0 copies the hit section's flags into
     // +0x15); until the damage apply is connected, that unit's flag is unknown.
     if(e.type===0){const d=e.references?.[0]?.value;for(const u of units.values())if(u.ref.datum===d&&definitions.units[u.unitTagIndex]?.damageSetsObjectFlag800!==false)u.damaged=true;}
     return [unresolved('input.event.'+e.name,'event apply (vtable +0x60) for type '+e.type+' not connected')];
    }
    // Player configuration apply: appearance into player +0x7C (read by E5ECC).
    case 'player-representation-input':return [{kind:'player-representation',player:r.playerSlot,appearanceModel:r.appearanceModel}];
    // Replicated unit physics feeds character physics (slice 4).
    case 'unit-physics-input':return [];
    default:return [unresolved('input.record.'+r.kind,'film record kind without an executor mapping')];
   }
  },
  afterQueues(){count('P3 D91B8 (assumed empty)');return [];},
  // E444C: one op per film action in the frame's player order (E4947 loop). The executor
  // owns the player -> unit link, the input history and every gate (native-film-state.js).
  applyPlayerCommands({playerInputs}){
   const ops=[];
   for(const a of playerInputs?.actions??[]){players.set(a.player,true);ops.push({kind:'player-command',player:a.player,action:a});}
   return ops;
  },
  updateObjects({update}){
   const ops=[],tick=update.endKey[0];
   for(const list of (o=>[o.earlyMovers,o.others])(order.orderAt(...update.endKey))){
    for(const life of list){const u=units.get(life);if(!u)continue;
     // 347DFC -> 37A6D0, biped chain object 2A10, animation 2BF0, unit 2830, biped 2650:
     // +0x88 forward (2BF0 399FFC graph advance and task channels, then 2830 350950 unit
     // update with the 34ED00 actions), then +0x90 in reverse (2BF0 39A52C: 382E0C category
     // updates (none for category 27), 379B30 action predicates, motor program +0x20).
     ops.push({kind:'graph-tick',ref:u.ref});
     ops.push(u.damaged?unresolved('input.object-flags-after-damage','object +0x14 bit 11 after an unconnected damage apply (3743F0)'):{kind:'unit-action-update',ref:u.ref,tick});
     ops.push({kind:'update-task-actions',ref:u.ref});
     // Carried weapons are attached children, updated right after their unit (347F2A). The
     // child-list order is the attach order, which is not reconstructed; slot order is used
     // (the per-weapon counters ported so far do not depend on it).
     for(const w of u.inventory)if(w)ops.push({kind:'weapon-update',ref:weaponRef(w)});}
   }
   return ops;
  },
  endUpdate(){count('P6 3407D8 (assumed empty)');return [];}
 };
 return {phase,blocked,counts,players,playerUnit,order};
}

function classify(error,op,blocked){
 if(error instanceof NativeUnresolved)return {blocker:error.blocker,detail:typeof error.detail==='string'?error.detail:error.detail?.native??null};
 const message=String(error?.message??error);
 for(const [re,blocker,detail] of EXECUTOR_GAPS)if(re.test(message)){
  if(blocker!=='cascade')return {blocker,detail};
  const root=[op?.ref?.lifetime,op?.weapon?.lifetime].map(l=>l&&blocked.get(l)).find(Boolean);
  return {blocker:'cascade:'+(root??'unknown-lifetime'),detail:message};
 }
 return {blocker:'executor:'+message,detail:null};
}

// mode 'first-failure': stop at the first blocker (the app). mode 'measure': record every
// blocker with counts and continue (tools). Neither publishes accepted state.
export function runNativeFilmExecutor(replay,{weaponState=null,mode='first-failure'}={}){
 const t0=globalThis.performance?.now?.()??Date.now();
 const out={schema:NATIVE_FILM_EXECUTOR_SCHEMA,filmSha256:replay?.film?.sha256??null,mapSha256:replay?.map?.sha256??null,nativeDllSha256:NATIVE_DLL_SHA256,mode,published:false,status:null,reason:null};
 const finish=()=>{out.ms=Math.round((globalThis.performance?.now?.()??Date.now())-t0);return out;};
 const inputs=replay?.nativeFilmInputs;
 if(inputs?.schema!=='halo3-native-film-inputs/v1'||!inputs.updates?.length){out.status='inputs-unavailable';out.reason='film has no native film inputs';return finish();}
 if(inputs.unresolved?.length){out.status='inputs-unavailable';out.reason=inputs.unresolved.length+' unresolved native film inputs';return finish();}
 let definitions;
 try{definitions=nativeFilmDefinitions(weaponState,replay.map.sha256);}catch(e){out.status='definitions-unavailable';out.reason=e.message;return finish();}
 out.definitions=definitions.coverage;
 const runtime=createRuntime(replay,definitions,weaponState,mode);
 const executor=createNativeFilmState({mapSha256:replay.map.sha256,nativeDllSha256:NATIVE_DLL_SHA256,tickRate:replay.rate.value,definitions,runtime:runtime.callbacks});
 // The executor keeps units private; the runtime only needs lookup by ref and datum.
 const live=new Map();
 runtime.bind({unit:ref=>executor.unit(ref),weapon:ref=>executor.weapon(ref),requestReload:(ref,type)=>executor.requestReload(ref,type),liveUnits:()=>[...live.values()].map(ref=>executor.unit(ref))});
 const {phase,blocked,counts,players}=createPhases(replay,definitions,runtime);
 const blockers=new Map();let firstFailure=null,applied=0,failed=0;const opKinds=new Map();
 const fail=(where,op,error)=>{
  const c=classify(error,op,blocked);failed++;
  let b=blockers.get(c.blocker);if(!b)blockers.set(c.blocker,b={blocker:c.blocker,detail:c.detail,count:0,first:op?.key?[...op.key]:null,firstOp:op?.kind??where,ops:{}});
  b.count++;b.ops[op?.kind??where]=(b.ops[op?.kind??where]??0)+1;
  if(!firstFailure)firstFailure={blocker:c.blocker,detail:c.detail,message:String(error?.message??error),key:op?.key?[...op.key]:null,sequence:op?.sequence??null,op:op?.kind??where};
  if(mode!=='measure')throw error;
 };
 const wrapped={
  apply(op){
   opKinds.set(op.kind,(opKinds.get(op.kind)??0)+1);runtime.current=op;
   try{
    if(op.kind==='unresolved')throw new NativeUnresolved(op.blocker,op.detail);
    executor.apply(op);applied++;
    if(op.kind==='create-unit')live.set(op.ref.lifetime,op.ref);else if(op.kind==='delete-unit')live.delete(op.ref.lifetime);
   }catch(e){fail('apply',op,e);}
  },
  result:()=>executor.result()
 };
 const phases={};
 for(const [name,fn] of Object.entries(phase))phases[name]=(...args)=>{try{return fn(...args);}catch(e){fail('phase.'+name,{kind:'phase.'+name,key:args[1]?.update?.key??args[0]?.update?.key??args[0]?.key},e);return [];}};
 try{runNativeFilmSchedule(replay,wrapped,phases);out.status=failed?'measured-blocked':'complete';}
 catch(e){out.status='blocked';if(!firstFailure)firstFailure={blocker:'scheduler',message:String(e?.message??e),key:null,op:null};}
 out.firstFailure=firstFailure;out.operations={applied,failed,byKind:Object.fromEntries(opKinds)};
 out.blockers=[...blockers.values()].sort((a,b)=>b.count-a.count);
 // Measure mode only: unported steps passed through inside traced functions.
 out.softBlockers=[...runtime.soft.values()].sort((a,b)=>b.count-a.count);
 out.callbacks=Object.fromEntries(Object.entries(NATIVE_FILM_CALLBACKS).map(([name,info])=>[name,{...info,calls:runtime.calls.get(name)??0,first:runtime.first.get(name)??null}]));
 out.phaseCounts=Object.fromEntries(counts);out.players=players.size;
 out.reloadNotifications=runtime.notifications;
 return finish();
}

// ---- Event-15 oracle -------------------------------------------------------------
// Runs the traced request chain on every player command and compares the resulting
// reload control bits with the film's weapon_reload rows (field00 == 0). Between the
// chain and the event natively sit: the 34DDE4 control queue (+0x23C/+0x240, untraced),
// the 379C08 acceptance and its magazine/task gates, so the oracle reports offsets and
// unmatched rows instead of assuming them. Hypotheses it rests on are listed in the result.
export const ORACLE_WINDOW_TICKS=120;
export function nativeReloadNotificationOracle(replay,{weaponState=null,window=ORACLE_WINDOW_TICKS}={}){
 const inputs=replay.nativeFilmInputs,frames=new Map((replay.playerInputFrames??[]).map(f=>[f.update,f]));
 const go=replay.gameOptions??{},local=go.localMachineExists?go.localMachineIdentifier:null;
 const localSlots=new Set((go.players??[]).filter(p=>local&&p.machineIdentifier===local).map(p=>p.index));
 const units=new Map(),playerUnit=new Map(),players=new Map(),triggers=[];
 let cursor=0,remoteActionFlagFrames=0,remoteActions=0;const records=inputs.records;
 for(const update of inputs.updates){
  while(cursor<records.length&&cmp(records[cursor].key,update.endKey)<=0){
   const r=records[cursor++];
   if(r.kind==='unit-create')units.set(r.unitLifetime,{lifetime:r.unitLifetime,datum:r.datum,trackId:r.trackId,commandContextId:0,inventory:[null,null,null,null],hands:[-1,-1],playerSlot:null});
   else if(r.kind==='unit-delete'){units.delete(r.unitLifetime);for(const [s,l] of playerUnit)if(l===r.unitLifetime)playerUnit.delete(s);}
   else{const u=units.get(r.unitLifetime);if(!u)continue;
    if(r.kind==='unit-controller-input'){u.playerSlot=r.playerSlot;playerUnit.set(r.playerSlot,r.unitLifetime);}
    else if(r.kind==='unit-command-context')u.commandContextId=r.commandContextId;
    else if(r.kind==='weapon-definition'){if(r.weaponLifetime)u.inventory[r.slot]=r.weaponLifetime;else if(r.previousLifetime)u.inventory[r.slot]=null;}
    else if(r.kind==='unit-selection')u.hands=[r.selection.primary,r.selection.secondary];}
  }
  if(!(update.flags&1))continue;
  for(const a of frames.get(update.update)?.actions??[]){
   if(!localSlots.has(a.player)){remoteActions++;if(a.actionFlags)remoteActionFlagFrames++;}
   let p=players.get(a.player);if(!p)players.set(a.player,p={controls:0,actionFlags:0,flags:0});
   const command=filterNativePlayerCommand(p,a);
   const u=units.get(playerUnit.get(a.player));if(!u)continue;
   const held=hand=>u.hands[hand]>=0?u.inventory[u.hands[hand]]:null;
   translateNativeReloadCommand(command,held);
   if(!nativeCommandMatchesUnit(command,u.commandContextId))continue;
   const c=BigInt(command.controls);
   const primary=!!(c&0x40000000n),secondary=!!(c&0x80000000n);
   if(primary||secondary)triggers.push({key:[...update.endKey],tick:update.endKey[0],player:a.player,lifetime:u.lifetime,datum:u.datum,trackId:u.trackId,primary,secondary,local:localSlots.has(a.player)});
  }
 }
 // Recorded event 15 start rows (field00 == 0) by unit datum.
 const recorded=(replay.events??[]).filter(e=>e.name==='weapon_reload'&&e.payload?.field00===0).map(e=>({key:[e.clock,e.order],tick:e.clock,datum:e.participants?.[0]?.datum,slot:e.participants?.[0]?.slot??null,primary:e.payload.field01===1,secondary:e.payload.field02===1}));
 const cancels=(replay.events??[]).filter(e=>e.name==='weapon_reload'&&e.payload?.field00!==0).length;
 const byDatum=new Map();for(const t of triggers){if(!byDatum.has(t.datum))byDatum.set(t.datum,[]);byDatum.get(t.datum).push(t);}
 const used=new Set(),matches=[],unmatchedRecorded=[];
 for(const e of recorded){
  const list=byDatum.get(e.datum)??[];let best=null;
  for(const t of list){if(used.has(t))continue;if(t.tick>e.tick)break;if(e.tick-t.tick>window)continue;if((e.primary&&!t.primary)||(e.secondary&&!t.secondary))continue;best=t;}
  if(best){used.add(best);matches.push({event:e.key,trigger:best.key,offset:e.tick-best.tick,player:best.player,local:best.local});}
  else unmatchedRecorded.push({event:e.key,datum:e.datum,slot:e.slot});
 }
 const histogram=(rows,key)=>{const h={};for(const r of rows)h[r[key]]=(h[r[key]]??0)+1;return h;};
 const perPlayer={};
 for(const m of matches){const s=perPlayer[m.player]??={matched:0,offsets:{}};s.matched++;s.offsets[m.offset]=(s.offsets[m.offset]??0)+1;}
 // The recording machine's own units emit event 15 locally and the film keeps no row for
 // them; native-weapon-magazine-state.js anchors those reloads on the unit's slot state.
 const anchors=weaponState?recorderReloadRequests(replay,weaponState,replay.rate?.value??60).requests:[];
 const localTriggers=triggers.filter(t=>t.local),anchoredTriggers=new Set();
 const localMatches=anchors.map(r=>{const d=r.participants[0].datum,list=localTriggers.filter(t=>t.datum===d&&t.tick<=r.clock&&r.clock-t.tick<=window);const t=list.at(-1);if(t)anchoredTriggers.add(t);return t?{start:r.clock,trigger:t.key,offset:r.clock-t.tick}:{start:r.clock,trigger:null};});
 // Recorder triggers with no anchored reload: which 365EE4 / 362EA0 refusal the film's own
 // slot state shows (magazine full, no shared reserve, a reload already busy). The slot
 // rows are the recorder's replicated state at or before the trigger (1 s hold under sim 4).
 // Staged (def +0x3E6 == 1) weapons are never anchored by recorderReloadRequests, so their
 // triggers are counted apart from the unexplained ones.
 const refusals={full:0,noReserve:0,busy:0,multiStage:0,unexplained:0},examples=[];
 const magazine=weaponState?createNativeWeaponMagazineState(replay,weaponState):null;
 for(const t of localTriggers){
  if(anchoredTriggers.has(t))continue;
  const track=(replay.tracks??[]).find(k=>k.lifetime===t.lifetime);
  if(magazine?.records.some(r=>r.trackId===track?.id&&t.tick>=r.tick&&t.tick<=(r.finishTick??r.tick))){refusals.busy++;continue;}
  const row=(track?.inventory??[]).filter(r=>cmp(r.key,t.key)<=0).at(-1),w=row?.weapons?.[row?.primary];
  const capacity=w?weaponState?.weapons?.[w.tagIndex]?.magazines?.[0]?.roundsLoadedMaximum:null;
  let reserve=w?.reserve??null;if(w)for(const [s,o] of Object.entries(row.weapons))if(+s!==+row.primary&&o?.tagIndex===w.tagIndex)reserve+=o.reserve;
  if(Number.isInteger(capacity)&&w.loaded>=capacity)refusals.full++;
  else if(reserve===0)refusals.noReserve++;
  else if(weaponState?.weapons?.[w?.tagIndex]?.weaponTypeValue===1)refusals.multiStage++;
  else{refusals.unexplained++;if(examples.length<8)examples.push({trigger:t.key,trackId:track?.id??null,weaponTag:w?.tagIndex??null,loaded:w?.loaded??null,reserve,capacity:capacity??null,multiStage:w?weaponState?.weapons?.[w.tagIndex]?.weaponTypeValue===1:null});}
 }
 return {schema:'halo3-native-reload-oracle/v1',filmSha256:replay.film?.sha256??null,window,
  recorded:recorded.length,recordedCancels:cancels,triggers:triggers.length,localTriggers:localTriggers.length,
  matched:matches.length,unmatchedRecorded,remoteTriggersWithoutEvent:triggers.filter(t=>!t.local&&!used.has(t)).length,
  remoteActions,remoteActionFlagFrames,
  offsets:histogram(matches,'offset'),perPlayer,
  local:{anchors:anchors.length,matched:localMatches.filter(m=>m.trigger).length,offsets:histogram(localMatches.filter(m=>m.trigger),'offset'),unanchoredTriggers:localTriggers.length-anchoredTriggers.size,refusals,examples},
  hypotheses:['player input history (player +4/+38/+40) starts at zero','E444C guards and the untraced parts of E7EFC (interaction, seat, melee) leave the reload bits unchanged','the unit command context starts at 0 until a unit-command-context record','a hand holds a weapon when its replicated selection names a bound inventory slot']};
}
