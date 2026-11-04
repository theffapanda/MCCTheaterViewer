import {acceptNativeZoomRequest,nativeForcedUnzoom,nativeAcceptedZoomDispatch} from './native-weapon-zoom.js';
import {initializeNativeTasks,installNativeTask,cancelNativeTask,finishNativeTask,updateNativeTaskActions,nativeTaskChannelsReady} from './native-task-state.js';
import {initializeNativeMagazine,nativeMagazineEnter,nativeMagazineTransfer,tickNativeMagazine,endNativeReload,chamberNativeMagazine,nativeWeaponAnimationTicks,nativeMagazineReserve,chargeNativeMagazineReserve,nativeReloadTaskRoute,nativeReloadStart} from './native-magazine-state.js';
import {applyNativeFilmReload} from './native-film-reload.js';
import {applyNativeReplicatedAmmo,nativeReloadActionActive} from './native-magazine-state.js';
import {advanceNativeTaskGraph} from './native-task-channels.js';
import {startNativeAnimationTask,dispatchNativeCategory27} from './native-task-start.js';
import {resolveNativeManagerOverlay} from './native-graph-routes.js';
import {startNativeOverlay} from './native-overlay-start.js';
import {nativeCommandMatchesUnit,applyNativePlayerWeaponCommand,translateNativeReloadCommand,filterNativePlayerCommand} from './native-player-command.js';
import {createNativeGraphUpdateRuntime} from './native-graph-runtime.js';
import {initializeNativeGraphManager} from './native-graph-initialize.js';
import {updateNativeUnitWeaponActions} from './native-unit-actions.js';
import {NativeCharacterState} from './native-character-state.js';
import {initializeNativeGraphTransition,tickNativeGraphTransition} from './native-graph-transition.js';
const f32=Math.fround;

const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];
// Ordered native operations, not render frames. Source adapters must retain the
// actual apply/update order. Unrecovered runtime calls deliberately have no
// permissive fallback. Object references include a lifetime even with salted IDs.
export function createNativeFilmState({mapSha256,nativeDllSha256,tickRate,definitions,runtime}){
 if(definitions.mapSha256!==mapSha256||!Number.isInteger(tickRate)||tickRate<=0)throw Error('Matching native map and simulation rate required');
 const units=new Map(),weapons=new Map(),seen=new Set(),states=[],transitions=[],characterChannels=[];let last=null,current=null,serial=0,operationEvent=0;
 // Player +0x28 (the player's unit) by player index; written only by player_set_unit E3748.
 const playerUnits=new Map(),playerInputs=new Map(),playerAppearance=new Map();
 // 3565E8: unit +0x170 bits 0 and 1 = alive && (flag || controller). player_set_unit calls it
 // with flag 1 for the linked unit (E3855) and 0 for the detached one (E37EC).
 const setControllable=(u,flag)=>{const on=!(u.damageFlags&4)&&(flag||u.playerDatum!==-1);u.controlFlags170=on?(u.controlFlags170|3):(u.controlFlags170&~3);};
 // E4254: the action sanity check before any command use.
 const validAction=a=>(a.context===0||a.context===1)&&(a.context===1?Number.isInteger(a.contextId)&&a.contextId>=0&&a.contextId<16:true)&&Number.isSafeInteger(a.controls)&&a.controls>=0&&a.controls<2**34;
 const zoomCheckpoints=[],lastZoomCheckpoints=new Map();
 const identity=ref=>{if(!ref||!Number.isInteger(ref.datum)||typeof ref.lifetime!=='string'||!ref.lifetime)throw Error('Generation and lifetime qualified object reference required');return `${ref.datum}:${ref.lifetime}`;};
 const requireObject=(map,ref)=>{const value=map.get(identity(ref));if(!value)throw Error('Native object lifetime is not live');return value;};
 const weapon=ref=>requireObject(weapons,ref),unit=ref=>requireObject(units,ref);
 const ownerInventory=w=>w.owner?unit(w.owner).inventory.map(r=>r?weapon(r):null):[null,null,null,null];
 const reserve=(w,index)=>nativeMagazineReserve(w,index,ownerInventory(w));
 const emitZoom=(u,from,reason,nativeContext=null)=>{
  const held=u.equipped[0]?weapon(u.equipped[0]):null;
  const row={id:`${identity(u.ref)}:${current.key.join(':')}:${current.sequence}:${operationEvent++}:zoom`,key:[...current.key],sequence:current.sequence,trackId:u.trackId,unitLifetime:u.ref.lifetime,weaponTag:held?.tagIndex??null,weaponLifetime:held?.ref.lifetime??null,fromLevel:from,toLevel:u.acceptedZoom,level:u.acceptedZoom,accepted:true,provenance:'accepted-native-state',reason};
  states.push(row);
  // Native sound gates are separate from committing state. A dispatch resolver
  // must prove the actual native call; an accepted change alone emits no audio.
  const dispatch=reason==='forced-unzoom'?nativeContext.dispatch:runtime.zoomDispatch?runtime.zoomDispatch(u,held,row,nativeContext):nativeAcceptedZoomDispatch({fromLevel:from,toLevel:u.acceptedZoom,weapon:held?{levels:held.definition.zoom.levels,inSound:held.definition.zoom.inSound?.id??-1,outSound:held.definition.zoom.outSound?.id??-1}:null,representationIndex:u.playerDatum===-1||u.playerDatum===0xffffffff?0:u.representationIndex,globals:definitions.globals});
  if(dispatch)transitions.push({...row,nativeDispatch:dispatch});
 };
 const enter=(w,index,state)=>{
  const m=w.magazines[index],action=state===1?(m.loaded?8:7):state===2?9:state===3?(m.loaded?11:10):null;
  const animation=action===null?null:runtime.resolveAnimation(w,action);
  const timing=action===null?null:Object.fromEntries([['totalTicks',0],['transferTicks',3],['endTicks',1]].map(([name,query])=>[name,nativeWeaponAnimationTicks({animation,query,tickRate})]));
  const next=nativeMagazineEnter({state,loaded:m.loaded,timing,chamberSeconds:w.definition.magazines[index].chamberSeconds,tickRate});
  Object.assign(m,next);runtime.magazineEntered(w,index,next);
 };
 const magazineRuntime=(w,index)=>{
  const m=w.magazines[index],d=w.definition.magazines[index];
  return {
   enter:s=>enter(w,index,s),ammoChanged:()=>runtime.ammoChanged(w,index),
   reserve:()=>reserve(w,index),infiniteAmmo:()=>runtime.infiniteAmmo(w),
   barrelReady:(barrel,flag)=>runtime.barrelReady(w,barrel,flag),
   repeatReload:continuation=>runtime.repeatReload(w,index,continuation,api),
   endReload:interrupted=>endNativeReload(m,interrupted,{action:a=>runtime.weaponAction(w,a),enter:s=>enter(w,index,s)}),
   chamber:()=>chamberNativeMagazine(m,index,{chamberEffect:d.chamberEffect?.id??-1},{weaponReady:()=>runtime.weaponReady(w),effect:(...args)=>runtime.weaponEffect(w,...args),setWeaponState:(...args)=>runtime.setWeaponState(w,...args),enter:s=>enter(w,index,s)}),
   transfer:()=>{
    const next=nativeMagazineTransfer({...m,...d,reserve:reserve(w,index),infiniteAmmo:runtime.infiniteAmmo(w),magazineFlags:d.flags,objectFlags15c:w.objectFlags15c,weaponTimer:w.weaponTimer});
    m.loaded=next.loaded;m.transferTicks=next.transferTicks;m.transferTotalTicks=next.transferTotalTicks;w.weaponTimer=next.weaponTimer;
    if(next.reserveCharge!==null)chargeNativeMagazineReserve(w,index,next.reserveCharge,ownerInventory(w),runtime.infiniteAmmo(w),{notify:other=>runtime.ammoChanged(other,index),dirty:other=>runtime.weaponDirty(other)});
    runtime.ammoChanged(w,index);
   }
  };
 };
 const api={
  unit,weapon,enterMagazine:(ref,index,state)=>enter(weapon(ref),index,state),
  startAnimationTask(ref,request){
   const u=unit(ref),context=runtime.animationTaskContext(u,request),graph=definitions.graphs?.[context.manager.graphTag];
   if(!graph)throw Error('Resolved native task graph required');
   return startNativeAnimationTask(u,context.manager,request,{
    ...createNativeGraphUpdateRuntime(definitions,context.manager,context.runtime),
    startOverlay:context.runtime.startOverlay??((channel,request)=>startNativeOverlay(definitions,context.manager,channel,request,{random:context.random,resolveAdditionalAction:context.runtime.resolveAdditionalAction})),
    channelsReady:(type,channelMask)=>nativeTaskChannelsReady({...context.readiness(),tasks:u.tasks,type,channelMask}),
    // 0x180358640: the unit holds a weapon in both hands.
    dualWielding:()=>!!(u.equipped[0]&&u.equipped[1]),
    overlayExists:route=>resolveNativeManagerOverlay(graph,context.manager,route).animationId>=0,
    installTask:task=>installNativeTask(u.tasks,{...task,motorType:u.motorType},{cancel:(entry,force)=>cancelNativeTask(entry,force,runtime.taskRuntime(u))})
   });
  },
  requestReload(ref,type){
   // 3B0768 ->3B0594 ->363EC0 ->365EE4. Magazine acceptance precedes
   // forced unzoom and animation-task installation; the latter can fail.
   const u=unit(ref),{equippedSlot,magazineIndex}=nativeReloadTaskRoute(type),mask=equippedSlot?8:4;
   u.motorFlags&=~8;
   if(!nativeTaskChannelsReady({...runtime.reloadReadinessContext(u),tasks:u.tasks,type,channelMask:mask})||runtime.unitReloadBlocked(u))return false;
   const w=u.equipped[equippedSlot]?weapon(u.equipped[equippedSlot]):null,m=w?.magazines[magazineIndex];if(!m)return false;
   // 363EC0 -> 365EE4 magazine start. When the runtime supplies the validated magazine
   // producer (native-weapon-magazine-state.js, the one magazine implementation), its
   // accepted start decides; otherwise the leaf port does.
   const next=runtime.magazineReloadStart?runtime.magazineReloadStart(u,w,{equippedSlot,magazineIndex,type}):
    nativeReloadStart({...m,reloadMode:w.definition.reloadMode,weaponReady:runtime.weaponReady(w),reserve:reserve(w,magazineIndex),infiniteAmmo:runtime.infiniteAmmo(w),capacity:w.definition.magazines[magazineIndex].capacity});
   if(next===null)return false;
   enter(w,magazineIndex,next);runtime.reloadStarted(w,magazineIndex);
   const primary=u.equipped[0]?weapon(u.equipped[0]):null;
   api.forceUnzoom(ref,{preserveWeaponZoom:false,nativeContext:runtime.forcedUnzoomContext(u,primary,false)});
   if(m.state===2)runtime.cancelTaskChannels(u,mask,mask);
   else{
    u.motorFlags|=8;
    const request={flags:1,category:27,type,action:(equippedSlot?0x1e2:2)+(magazineIndex?1:0),channel:equippedSlot?3:0,transitionSeconds:Math.fround(8/30)};
    // 382D88 reads the motor program from the unit's motor struct (+[+0x162]).
    if(runtime.unitMotorProgram)u.motorType=runtime.unitMotorProgram(u);
    if(runtime.applyReloadAnimationTask)runtime.applyReloadAnimationTask(u,request,api);
    else dispatchNativeCategory27(u.motorType,request,start=>api.startAnimationTask(ref,start));
    u.motorFlags&=~8;
   }
   return true;
  },
  forceUnzoom(ref,{preserveWeaponZoom,nativeContext}){
   if(!nativeContext)throw Error('Native local-view and representation context required');
   const u=unit(ref),from=u.acceptedZoom,held=u.equipped[0]?weapon(u.equipped[0]):null;
   const resolved=nativeForcedUnzoom({...nativeContext,preserveWeaponZoom,oldLevel:from,weapon:held?{levels:held.definition.zoom?.levels,outSound:held.definition.zoom?.outSound?.id??-1,magazineStates:held.magazines.map(m=>m.state)}:null});
   if(!resolved.clearsState)return;
   u.acceptedZoom=-1;u.requestedZoom=-1;u.zoomCycle=0;
   if(resolved.resetInputViews)runtime.resetInputZoom(u,nativeContext);
   if(from!==-1)emitZoom(u,from,'forced-unzoom',{...nativeContext,dispatch:resolved.dispatch});
  },
  commitZoom(ref){
   const u=unit(ref),from=u.acceptedZoom;
   const tasks=u.tasks.map(t=>({datum:t.category,type:t.type,targetDatum:t.motorType,active:t.active}));
   const equippedMagazineStates=u.equipped.map(r=>r?weapon(r).magazines.map(m=>m.state):[]);
   u.acceptedZoom=acceptNativeZoomRequest(u.requestedZoom,{...u,tasks,equippedMagazineStates});
   if(from!==u.acceptedZoom){if(u.acceptedZoom===-1)u.zoomCycle=0;emitZoom(u,from,'accepted-level-change');}
  },
  apply(operation){
   if(!Array.isArray(operation.key)||operation.key.length!==2||!operation.key.every(Number.isFinite)||!Number.isInteger(operation.sequence))throw Error('Ordered native operation required');
   if(last&&(compare(operation.key,last.key)<0||compare(operation.key,last.key)===0&&operation.sequence<=last.sequence))throw Error('Native operations must be strictly ordered');
   current=operation;operationEvent=0;last={key:[...operation.key],sequence:operation.sequence};serial++;
   const o=operation;
   switch(o.kind){
    case 'character-checkpoint':{
     const u=unit(o.ref);u.character=new NativeCharacterState(o.state);break;
    }
    case 'character-update':{
     const u=unit(o.ref),s=u.character;if(!s)throw Error('Native character checkpoint unavailable');
     const c=runtime.characterContext(u,o);
     s.updateCounters(o.tick,c);
     s.setBodyVelocity(c.bodyVelocity);s.cacheBodyMotion(o.tick);
     // World callbacks update the persistent native records in their original
     // order. They are not a proximity query over the rendered mesh.
     runtime.updateCharacterContacts(u,s.contacts,c);
     const physics=s.support(o.tick,c.support);
     runtime.commitCharacterSupport(u,physics,c);
     const transition=runtime.characterTransitionContext(u,c);
     const decision=s.decide(o.tick,transition,{acceptJump:()=>runtime.acceptCharacterJump(u,s,c)});
     if(decision.nextProgram!==null&&runtime.switchCharacterProgram(u,decision,c))s.enterProgram(decision.nextProgram,runtime.characterVelocity(u,c)[2]);
     runtime.characterPhysicsResult(u,{physics,decision},c);break;
    }
    case 'character-airborne-update':{
     const u=unit(o.ref);if(!u.character)throw Error('Native character checkpoint unavailable');
     const c=runtime.characterAirborneContext(u,o),phase=u.character.advanceAirborne(c);
     // Request acceptance/retention belongs to the graph manager. Program 1
     // alone must not overwrite a retained primary channel.
     runtime.requestCharacterAirborne(u,phase,c);break;
    }
    case 'character-channel-publish':{
     const u=unit(o.ref),context=runtime.graphContext(u,o),manager=context.manager;
     const connected=createNativeGraphUpdateRuntime(definitions,manager,context.runtime),channel=manager.primary;
     const identity={trackId:u.trackId,lifetime:u.ref.lifetime,key:[...o.key],sequence:o.sequence,provenance:'accepted-native-channel'};
     if(!channel?.initialized||channel.animationId<0){characterChannels.push({...identity,active:false});break;}
     const asset=connected.resolveChannelAsset(channel);
     if(!asset?.name?.endsWith(':airborne_arc')){characterChannels.push({...identity,active:false});break;}
     const graphSha256=definitions.graphs[asset.graphTag]?.sha256;
     if(typeof graphSha256!=='string'||!/^[a-f0-9]{64}$/i.test(graphSha256))throw Error('Native character graph content hash required');
     if(!Number.isFinite(channel.ratio))throw Error('Accepted native airborne channel phase required');
     characterChannels.push({...identity,active:true,animationId:asset.index??channel.animationId,animationName:asset.name,graphSha256,phase:channel.ratio});break;
    }
    case 'create-unit':{
     const id=identity(o.ref);if(seen.has(id))throw Error('Duplicate native unit creation');seen.add(id);
     if(o.unitTagIndex!==undefined&&!Number.isInteger(o.unitTagIndex))throw Error('Native unit definition required');
     // 347B88 zero-fills the object block (memset 0 at 347C16); unit construction 34CDEC
     // then writes weapon set +0x260/+0x264 = 0, hands +0x262/+0x263 and desired hands
     // +0x266/+0x267 = -1, player datum +0x178 = -1, control queue +0x23C = 0, command
     // context +0x20C = 0 (34CFC6..34D098) and mode +0x190 = 0x8C combat (34D26E).
     // Unit +0x110, object +0x14, controls +0x188 and last-used +0x278 keep the zero fill.
     units.set(id,{ref:{...o.ref},trackId:o.trackId,unitTagIndex:o.unitTagIndex??null,playerDatum:-1,parentDatum:-1,seatIndex:-1,seatFlags:null,commandContextId:0,acceptedZoom:-1,requestedZoom:-1,zoomCycle:0,motorType:-1,motorFlags:0,tasks:initializeNativeTasks(o.taskCount),inventory:[null,null,null,null],equipped:[null,null],
      objectType:Number.isInteger(o.objectType)?o.objectType:undefined,damageFlags:0,objectFlags:0,controlFlags170:0,controls:0,controlQueueTicks:0,weaponSet:0,equippedSlots:[-1,-1],desiredSlots:[-1,-1],weaponLastUsed:[0,0,0,0],requestedGrenade:-1,currentGrenade:-1,grenadeCounts:[0,0,0,0],mode:0x8c,controlPlayer:-1});break;
    }
    case 'unit-kill':{
     // 55B38 (mask bit 0, state +0x4F) -> 3771A8 -> 36EC80 sets unit +0x110 bit 2; 3771F9
     // skips a unit that is already dead.
     // The death then reaches 35433C (via 3736D4), whose 3550C2 detaches a linked player:
     // E60A4 -> player_set_unit E3748(player, -1). Branch conditions inside 35433C before
     // 3550C2 are not decoded.
     const u=unit(o.ref);if(u.damageFlags&4)break;
     u.damageFlags|=4;
     if(u.playerDatum!==-1){playerUnits.delete(u.playerDatum);u.playerDatum=-1;}
     setControllable(u,false);
     break;
    }
    case 'unit-weapon-selection':{
     // 877A4 mask bit 17: state +0xC0 -> unit +0x264 (set word, desired hands +0x266/+0x267)
     // and +0x260 (set word), 0x180087932..38. Equipped hands are the switch task's.
     const u=unit(o.ref);
     if(!Number.isInteger(o.weaponSet)||!Array.isArray(o.desiredSlots)||o.desiredSlots.length!==2||!o.desiredSlots.every(v=>Number.isInteger(v)&&v>=-1&&v<4))throw Error('Native replicated weapon selection required');
     u.weaponSet=o.weaponSet;u.desiredSlots=[...o.desiredSlots];break;
    }
    case 'player-representation':{
     // Player +0x7C appearance (player configuration apply); E5ECC reads it for the unit.
     if(!Number.isInteger(o.player)||!Number.isInteger(o.appearanceModel))throw Error('Native player appearance required');
     playerAppearance.set(o.player,o.appearanceModel);
     for(const u of units.values())if(u.playerDatum===o.player)u.representationIndex=runtime.playerRepresentation(o.player,o.appearanceModel);
     break;
    }
    case 'weapon-update':{
     // 35F828, the weapon's own update, run after its owner (attached children 347F2A).
     const w=weapon(o.ref);runtime.weaponUpdate(w,api);break;
    }
    case 'unit-grenade-counts':{
     // 877A4 mask bit 26: four bytes into unit +0x294 (0x180087A84..9C).
     const u=unit(o.ref);if(!Array.isArray(o.counts)||o.counts.length!==4||!o.counts.every(Number.isInteger))throw Error('Native replicated grenade counts required');
     u.grenadeCounts=[...o.counts];break;
    }
    case 'unit-player-link':{
     // 877A4 mask bit 14 writes the controlling player (+0x32C, E5E28 of state +0xA0), then
     // 35D4A8 (game simulation 4 only, 35D4DE): a different +0x178 is detached (E60A4) and a
     // live player without a unit (+0x28 == -1) is linked by player_set_unit E3748.
     const u=unit(o.ref);if(!Number.isInteger(o.player))throw Error('Native controlling player required');
     u.controlPlayer=o.player;
     if(o.simulation!==4||u.playerDatum===u.controlPlayer)break;
     if(u.playerDatum!==-1){playerUnits.delete(u.playerDatum);u.playerDatum=-1;setControllable(u,false);}
     if(u.controlPlayer!==-1&&!playerUnits.has(u.controlPlayer)){
      u.playerDatum=u.controlPlayer;playerUnits.set(u.controlPlayer,identity(u.ref));setControllable(u,true);
      if(playerAppearance.has(u.playerDatum))u.representationIndex=runtime.playerRepresentation(u.playerDatum,playerAppearance.get(u.playerDatum));
     }
     break;
    }
    case 'player-command':{
     // E444C per-player body E4947..E4D53, in native order. The film supplies the action;
     // every gate here is executor state or a traced constant.
     const lifetime=playerUnits.get(o.player);if(!lifetime)break;// player +0x28 == -1
     const u=units.get(lifetime);if(!u||!validAction(o.action))break;// E4254
     if(!(u.controlFlags170&1))break;// E49B3 unit +0x170 bit 0
     runtime.commandPhaseGates(u,o.action,api);// E49C1 bit-16 path, players-globals +4/+5
     let p=playerInputs.get(o.player);
     if(!p){p={controls:0,actionFlags:0,flags:0};playerInputs.set(o.player,p);runtime.playerInputHistoryStart(o.player);}
     const command=filterNativePlayerCommand(p,o.action);// E7C68; 1B0960 only records history
     if(!runtime.editorGate(u,command)){// 111E44 (Forge only)
      runtime.beginPlayerGameplayContext(u,command,api);
      translateNativeReloadCommand(command,hand=>u.equipped[hand]);
      runtime.finishPlayerGameplayContext(u,command,api);
     }
     if(nativeCommandMatchesUnit(command,u.commandContextId))applyNativePlayerWeaponCommand(u,command);// E4D13 -> E8DD8
     break;
    }
    case 'create-weapon':{
     const id=identity(o.ref),definition=definitions.weapons[o.tagIndex];if(seen.has(id)||!definition)throw Error('Duplicate weapon creation or absent native definition');
     // Weapon-wide fields are supplied after the inherited item constructor and
     // 36A168; magazine initialization is independently recovered from35EE44.
     // A field the constructor trace has not sourced is null: only the magazine
     // transfer/tick reads them, and the leaf ports reject null there (fail closed).
     if(![o.objectFlags15c,o.weaponTimer,o.controls].every(v=>v===null||Number.isInteger(v)))throw Error('Native item/weapon constructor fields required');
     // +0x17B (0x180363350 prediction hold) is set only by local fire/transfer; zero fill.
     // +0x17E (ready/put-away busy word, read by 38D2F4) keeps the zero fill until a draw.
     seen.add(id);weapons.set(id,{ref:{...o.ref},owner:null,tagIndex:o.tagIndex,definition,objectFlags15c:o.objectFlags15c,weaponTimer:o.weaponTimer,controls:o.controls,predictionTicks:0,busyTicks17E:0,state17C:null,magazines:definition.magazines.map(initializeNativeMagazine)});break;
    }
    case 'delete-unit':unit(o.ref);for(const w of weapons.values())if(w.owner&&identity(w.owner)===identity(o.ref))w.owner=null;units.delete(identity(o.ref));break;
    case 'delete-weapon':{
     weapon(o.ref);for(const u of units.values())for(const field of ['equipped','inventory'])u[field]=u[field].map(r=>r&&identity(r)===identity(o.ref)?null:r);weapons.delete(identity(o.ref));break;
    }
    case 'unit-context':{
     const u=unit(o.ref);if(![o.playerDatum,o.parentDatum,o.seatIndex,o.motorType].every(Number.isInteger)||o.seatFlags!==null&&!Number.isInteger(o.seatFlags))throw Error('Native ownership/seat/motor fields required');
     Object.assign(u,{playerDatum:o.playerDatum,parentDatum:o.parentDatum,seatIndex:o.seatIndex,seatFlags:o.seatFlags,motorType:o.motorType});
     for(const name of ['objectType','animationFlags','primaryWeaponClass','secondaryWeaponType','representationIndex'])if(o[name]!==undefined){if(!Number.isInteger(o[name]))throw Error(`Native ${name} required`);u[name]=o[name];}break;
    }
    case 'equip':{
     const u=unit(o.ref);if(![0,1].includes(o.slot))throw Error('Native equipped hand required');if(o.weapon)weapon(o.weapon);u.equipped[o.slot]=o.weapon?{...o.weapon}:null;break;
    }
    case 'inventory-bind':{
     const u=unit(o.ref);if(!Number.isInteger(o.slot)||o.slot<0||o.slot>=4)throw Error('Native inventory slot required');
     const next=o.weapon?weapon(o.weapon):null,old=u.inventory[o.slot]?weapon(u.inventory[o.slot]):null;
     if(next?.owner&&identity(next.owner)!==identity(o.ref))throw Error('Native old-owner detach must precede pickup');
     if(next&&u.inventory.some((r,i)=>i!==o.slot&&r&&identity(r)===identity(o.weapon)))throw Error('Native weapon is already bound to another slot');
     if(old)old.owner=null;if(next)next.owner={...o.ref};u.inventory[o.slot]=o.weapon?{...o.weapon}:null;break;
    }
    case 'zoom-request':{
     if(!Number.isInteger(o.level)||o.level< -128||o.level>127)throw Error('Native signed-byte request required');unit(o.ref).requestedZoom=o.level;break;
    }
    case 'unit-command-context':{
     if(!Number.isInteger(o.commandContextId)||o.commandContextId<0||o.commandContextId>=16)throw Error('Native replicated command context required');
     unit(o.ref).commandContextId=o.commandContextId;break;
    }
    case 'zoom-command':{
     // Projection of E4D13..E8DD8 ->350ED4 after the runtime has executed
     // preceding phase guards/context handlers. This never commits acceptance.
     const u=unit(o.ref);
     if(!Number.isInteger(o.command?.zoom)||o.command.zoom< -32768||o.command.zoom>32767)throw Error('Native signed16 zoom command required');
     if(nativeCommandMatchesUnit(o.command,u.commandContextId))u.requestedZoom=(o.command.zoom<<24)>>24;
     break;
    }
    case 'unit-weapon-command':{
     const u=unit(o.ref);
     if(nativeCommandMatchesUnit(o.command,u.commandContextId))applyNativePlayerWeaponCommand(u,o.command);
     break;
    }
    case 'player-gameplay-command':{
     // The command phase has already run its ownership/editor gates and input
     // filter. Retain the film's raw input while native context mutates a copy.
     const u=unit(o.ref),command=structuredClone(o.command);
     runtime.beginPlayerGameplayContext(u,command,api);
     translateNativeReloadCommand(command,hand=>u.equipped[hand]);
     runtime.finishPlayerGameplayContext(u,command,api);
     if(nativeCommandMatchesUnit(command,u.commandContextId))applyNativePlayerWeaponCommand(u,command);
     break;
    }
    case 'zoom-commit':{
     api.commitZoom(o.ref);break;
    }
    case 'unit-action-update':{
     const u=unit(o.ref),context={definitionFlags:definitions.units?.[u.unitTagIndex]?.unitFlags,...runtime.unitActionContext(u,o)};
     if(updateNativeUnitWeaponActions(u,context,{
      requestSwitch:request=>runtime.requestWeaponSwitch(u,request,api),
      requestAction:type=>type===61||type===63?api.requestReload(o.ref,type):runtime.requestUnitAction(u,type,api),
      reloadNotification:(primary,secondary)=>runtime.reloadNotification(u,primary,secondary)
     })){
      runtime.updateUnitGrenades(u,api);
      api.commitZoom(o.ref);
     }
     break;
    }
    case 'install-task':{const u=unit(o.ref);installNativeTask(u.tasks,{...o.task,motorType:u.motorType},{cancel:(task,force)=>cancelNativeTask(task,force,runtime.taskRuntime(u))});break;}
    case 'start-animation-task':api.startAnimationTask(o.ref,o.request);break;
    case 'create-graph':{
     const u=unit(o.ref);if(u.graphManager)throw Error('Duplicate native graph construction');
     u.graphManager=initializeNativeGraphManager(u.ref.datum);
     // 22D658 +0x68: the manager's cross-fade record (native-graph-transition.js).
     u.graphManager.transition=initializeNativeGraphTransition();break;
    }
    case 'bind-graph':case 'apply-graph-state':{
     const u=unit(o.ref),context=runtime.graphContext(u,o);
     const connected=createNativeGraphUpdateRuntime(definitions,context.manager,{...context.runtime,random:context.random??context.runtime.random});
     if(o.kind==='bind-graph')connected.bindGraph(o.binding);else connected.applyGraphState(o.state);break;
    }
    case 'graph-tick':{
     // 347DFC: the object update steps the cross-fade (347ED2) before the type updates;
     // the unit's +0x88 slot 399FFC then advances the graph and its task channels.
     const u=unit(o.ref),context=runtime.graphContext(u,o);
     if(context.manager.transition&&context.manager.graphHandle!==0xffffffff&&context.manager.graphHandle!==-1)tickNativeGraphTransition(context.manager.transition,f32(1/tickRate));
     advanceNativeTaskGraph(u,context.manager,createNativeGraphUpdateRuntime(definitions,context.manager,{...context.runtime,random:context.random??context.runtime.random}));break;
    }
    case 'finish-task':{
     const u=unit(o.ref);
     if(!Number.isInteger(o.slot)||o.slot<0||o.slot>=4)throw Error('Native task completion slot required');
     // The graph driver supplies the current channel after synchronous event
     // callbacks. Never infer completion from a render clip's elapsed time.
     finishNativeTask(u.tasks[o.slot],runtime.taskChannel(u,o.slot),runtime.taskRuntime(u));break;
    }
    case 'update-task-actions':{
     const u=unit(o.ref),taskRuntime=runtime.taskRuntime(u);
     updateNativeTaskActions(u.tasks,{actionPredicate:type=>type>=0x3d&&type<=0x40?()=>nativeReloadActionActive(type,u.equipped.map(r=>r?weapon(r).magazines.map(m=>m.state):[])):taskRuntime.actionPredicate(type)});break;
    }
    case 'film-reload':applyNativeFilmReload(o,runtime.reloadRuntime(api,o));break;
    case 'reload-task':api.requestReload(o.ref,o.taskType);break;
    case 'weapon-replicated-ammo':{
     const w=weapon(o.ref),m=w.magazines[0],d=w.definition.magazines[0];
     if(m)applyNativeReplicatedAmmo(m,{...o,capacity:d.capacity,reserveMaximum:d.reserveMaximum,predictionTicks:o.predictionTicks??w.predictionTicks});break;
    }
    case 'magazine-tick':{
     const w=weapon(o.ref);if(!w.magazines[o.index])throw Error('Native magazine index required');tickNativeMagazine(w.magazines[o.index],w.definition.magazines[o.index],{controls:w.controls,tickRate},magazineRuntime(w,o.index));break;
    }
    default:throw Error(`Unrecovered native operation: ${o.kind}`);
   }
   // Record state independently of sound dispatch and level-change events.
   // Binding/deletion checkpoints prevent a held level leaking across weapons.
   const live=new Set();
   for(const u of units.values()){
    const id=identity(u.ref),held=u.equipped[0]?weapon(u.equipped[0]):null;
    const value={trackId:u.trackId,unitLifetime:u.ref.lifetime,weaponLifetime:held?.ref.lifetime??null,weaponTag:held?.tagIndex??null,level:u.acceptedZoom,live:true};
    live.add(id);
    if(JSON.stringify(lastZoomCheckpoints.get(id))!==JSON.stringify(value)){
     zoomCheckpoints.push({...value,key:[...o.key],sequence:o.sequence,accepted:true,provenance:'accepted-native-state'});
     lastZoomCheckpoints.set(id,value);
    }
   }
   for(const [id,value] of lastZoomCheckpoints)if(!live.has(id)){
    zoomCheckpoints.push({...value,live:false,key:[...o.key],sequence:o.sequence,accepted:true,provenance:'accepted-native-state'});
    lastZoomCheckpoints.delete(id);
   }
  },
  result:()=>({mapSha256,nativeDllSha256,operations:serial,states:structuredClone(states),characterChannels:structuredClone(characterChannels),zoomCheckpoints:structuredClone(zoomCheckpoints),nativeZoomTransitions:{schema:'halo3-native-zoom-transitions/v1',mapHash:mapSha256,nativeDllSha256,records:structuredClone(transitions)}})
 };
 return api;
}
