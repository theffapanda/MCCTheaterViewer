// Installed halo3.dll: 3639E4 magnification; 352ED0 camera FOV; 363974 duration.
// This module consumes accepted zoom levels, never infers them from firing/aim.
const f=Math.fround;
const zoomDll='B209D8454B12DC77E54CCD2C9924EC8D44B8619D21CF98E36FFAF601E67EFB63';
//E5ECC. Multiplayer appearance0/1 uses representation2/3. Campaign role and
//editor tests precede that mapping and must come from native player context.
export function nativePlayerRepresentation({appearanceModel,campaignPlayer,gameType,campaignRole,editorPlayer}){
 if(!Number.isInteger(appearanceModel)||typeof campaignPlayer!=='boolean'||!Number.isInteger(gameType))throw Error('Native player representation context required');
 if(campaignPlayer&&gameType===1){if(!Number.isInteger(campaignRole))throw Error('Native campaign role required');return campaignRole===0?0:campaignRole===1?1:4;}
 if(typeof editorPlayer!=='boolean')throw Error('Native editor player context required');
 return editorPlayer?5:appearanceModel===1?3:2;
}
//34F243..34F3D0. Normal accepted-state changes dispatch through157974,
// unlike forced352978 which enumerates local views and checks reload state.
export function nativeAcceptedZoomDispatch({fromLevel,toLevel,weapon,representationIndex,globals}){
 if(![fromLevel,toLevel].every(Number.isInteger))throw Error('Native accepted zoom transition required');
 if(fromLevel===toLevel)return null;
 let route,levels,soundTag;
 if(weapon&&weapon.levels>0){route='weapon';levels=weapon.levels;soundTag=toLevel===-1?weapon.outSound:weapon.inSound;}
 else{
  if(!Number.isInteger(representationIndex)||!Array.isArray(globals?.representations)||!Array.isArray(globals?.playerInformation))throw Error('Native binocular representation required');
  if(representationIndex<0||representationIndex>=globals.representations.length)return null;
  const representation=globals.representations[representationIndex];route='binocular';
  levels=globals.playerInformation[0]?.binocularLevels;
  soundTag=(toLevel===-1?representation.binocularOut:representation.binocularIn)?.id??-1;
 }
 if(!Number.isInteger(soundTag)||!Number.isInteger(levels))throw Error('Native zoom sound definition required');
 if(soundTag===-1||soundTag===0xffffffff)return null;
 const functionValue=toLevel!==-1&&levels>1?f(f(toLevel)/f(levels-1)):1;
 return {site:'34F3D0',route,soundTag,functionValue,...(route==='binocular'?{representationIndex,levels}:{})};
}
// Only executor checkpoints can supply camera/CHUD state. Raw view controls
// remain an independent render gate. Binary sampling also works after seeks.
export function createAcceptedZoomTimeline(replay){
 const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1],key=k=>Array.isArray(k)&&k.length===2&&k.every(Number.isFinite);
 const rows=new Map(),carrier=replay.nativeZoomStates,empty={sample:()=>null};
 if(carrier?.schema!=='halo3-native-zoom-states/v1'||carrier.mapHash!==replay.map.sha256||!replay.film?.sha256||carrier.filmHash!==replay.film.sha256||carrier.nativeDllSha256!==zoomDll)return empty;
 if(!key(carrier.start)||!key(carrier.end)||cmp(carrier.start,carrier.end)>0||!Array.isArray(carrier.records))throw Error('Native zoom coverage required');
 let previous=null;
 for(const row of carrier.records){
  if(row.accepted!==true||row.provenance!=='accepted-native-state'||!key(row.key)||!Number.isInteger(row.sequence)||!Number.isInteger(row.level)||row.level< -128||row.level>127||typeof row.live!=='boolean'||typeof row.unitLifetime!=='string'||!row.unitLifetime||row.weaponTag!==null&&(!Number.isInteger(row.weaponTag)||typeof row.weaponLifetime!=='string'||!row.weaponLifetime)||cmp(row.key,carrier.start)<0||cmp(row.key,carrier.end)>0||previous&&(cmp(row.key,previous.key)<0||cmp(row.key,previous.key)===0&&row.sequence<previous.sequence))throw Error('Invalid native zoom checkpoint');
  const list=rows.get(row.trackId)||[];list.push({...row,key:[...row.key]});rows.set(row.trackId,list);previous=row;
 }
 for(const list of rows.values()){
  let prior=null;
  for(const row of list){
   const sameWeapon=prior&&row.live&&prior.live&&row.unitLifetime===prior.unitLifetime&&row.weaponTag===prior.weaponTag&&row.weaponLifetime===prior.weaponLifetime;
   row.fromLevel=sameWeapon?prior.level: -1;
   row.levelKey=sameWeapon&&row.level===prior.level?[...prior.levelKey]:[...row.key];
   if(sameWeapon&&row.level===prior.level)row.fromLevel=prior.fromLevel;
   prior=row;
  }
 }
 return {sample(track,clock,order=Infinity,weaponTag){
  const k=[clock,order];if(!track||cmp(k,carrier.start)<0||clock>carrier.end[0]||clock===carrier.end[0]&&order!==Infinity&&order>carrier.end[1]||cmp(k,track.start)<0||track.end&&cmp(k,track.end)>=0)return null;
  const list=rows.get(track.id)||[];let lo=0,hi=list.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(cmp(list[mid].key,k)<=0)lo=mid+1;else hi=mid;}
  const row=list[lo-1];if(!row?.live||row.weaponTag!==weaponTag)return null;
  return {...row,key:[...row.key],levelKey:[...row.levelKey],hudElapsedMs:Math.max(0,(clock-row.levelKey[0])*1000/replay.rate.value)};
 }};
}
// 352978. Resolve against the magazine state AFTER reload acceptance. Local
// views and representation are native runtime inputs, not inferred from events.
export function nativeForcedUnzoom({weapon,preserveWeaponZoom,oldLevel,localViews,representationIndex,binocularOutSound}){
 if(typeof preserveWeaponZoom!=='boolean'||!Number.isInteger(oldLevel)||!Number.isInteger(localViews)||localViews<0)throw Error('Native forced-unzoom inputs required');
 const weaponRoute=weapon!==null&&nativeWeaponNextZoomLevel({levels:weapon.levels,magazineStates:weapon.magazineStates,currentLevel:-1})!==-1;
 if(preserveWeaponZoom&&weaponRoute)return {clearsState:false,resetInputViews:false,dispatch:null};
 let dispatch=null;
 if(oldLevel!==-1&&localViews>0){
  const route=weaponRoute?'weapon':'binocular',soundTag=weaponRoute?weapon.outSound:binocularOutSound;
  if(!Number.isInteger(soundTag)||route==='binocular'&&!Number.isInteger(representationIndex))throw Error('Resolved native sound/representation required');
  if(soundTag!==-1)dispatch={site:'352B97',route,soundTag,functionValue:1,...(route==='binocular'?{representationIndex}:{})};
 }
 return {clearsState:true,resetInputViews:localViews>0,dispatch};
}
// 3638A8. An active magazine preserves the input level; callers querying -1
// therefore see no weapon zoom route during reload, even on scoped weapons.
export function nativeWeaponNextZoomLevel({levels,magazineStates,currentLevel}){
 if(!Number.isInteger(levels)||!Number.isInteger(currentLevel)||!Array.isArray(magazineStates)||magazineStates.some(s=>!Number.isInteger(s)))throw Error('Native zoom cycle inputs required');
 const current=(currentLevel<<16)>>16,count=(levels<<16)>>16;
 if(magazineStates.some(s=>s>=1&&s<=6))return current;
 if(current>=0&&current<count-1)return (current+1<<16)>>16;
 return current===count-1?-1:0;
}
// 352BEC binocular branch. A single level uses the UPPER bound, unlike the
// weapon geometric branch. Do not clamp or invent a weapon scope definition.
export function nativeBinocularMagnification({levels,range},level){
 if(!Number.isInteger(levels)||!Number.isInteger(level)||!Array.isArray(range)||range.length!==2||!range.every(Number.isFinite))throw Error('Authored native binocular definition required');
 const current=(level<<16)>>16;if(current===-1)return 1;
 const fraction=levels===1?1:f(current/(levels-1)),low=f(range[0]),high=f(range[1]);
 return f(f(f(high-low)*fraction)+low);
}
// F786C copies the recorded control's signed16 +4A to per-view +53A;
// F8B04 reads it. Render passes2835D4/2839AC return early unless it is -1.
// This is distinct from accepted unit+298, which drives camera FOV and CHUD.
export function nativeZoomSuppressesFirstPersonPass(viewLevel){
 if(!Number.isInteger(viewLevel)||viewLevel< -32768||viewLevel>32767)throw Error('Native signed16 view zoom required');
 return viewLevel!==-1;
}
// Recorded view controls are independently useful for the native render gate.
// They MUST NOT be promoted to accepted unit zoom for FOV, HUD or audio.
export function createRecordedZoomControls(replay,roster){
 const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1],rows=new Map();
 if(roster?.ordered&&replay.playerInputVersion===1)for(const frame of replay.playerInputFrames||[]){
  for(const input of frame.actions||[]){
   if(!Number.isInteger(input.zoom)||input.zoom< -1||input.zoom>2)continue;
   const owner=roster.atSlot(input.player,frame.key);if(!owner)continue;
   const matches=replay.tracks.filter(t=>t.slot===input.player&&t.playerId===owner.identifier&&cmp(t.start,frame.key)<=0&&(!t.end||cmp(frame.key,t.end)<0));
   if(matches.length!==1)continue;const track=matches[0],list=rows.get(track.id)||[];
   const previous=list.at(-1),row={key:[...frame.key],level:input.zoom,previousLevel:previous?.level??-1,previousKey:previous?[...previous.key]:null,trackId:track.id,lifetime:track.lifetime,playerId:owner.identifier,playerSlot:input.player,epoch:[...owner.epoch],sourceBit:input.sourceBit,update:frame.update,provenance:'recorded-view-control'};
   row.levelKey=[...(list.at(-1)?.level===row.level&&cmp(list.at(-1).epoch,row.epoch)===0?list.at(-1).levelKey:row.key)];
   if(list.length&&cmp(list.at(-1).key,row.key)>0)throw Error('Recorded view controls are not ordered');
   list.push(row);rows.set(track.id,list);
  }
 }
 return {sample(track,clock,order=Infinity){
  const key=[clock,order];if(!track||cmp(key,track.start)<0||track.end&&cmp(key,track.end)>=0)return null;
  const owner=roster?.atSlot(track.slot,key),list=rows.get(track.id)||[];let lo=0,hi=list.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(cmp(list[mid].key,key)<=0)lo=mid+1;else hi=mid;}
   const row=list[lo-1];return row&&owner?.identifier===row.playerId&&row.lifetime===track.lifetime&&cmp(owner.epoch,row.epoch)===0?{...row,key:[...row.key],levelKey:[...row.levelKey],epoch:[...row.epoch]}:null;
 }};
}
// 17EE88 selects the new remaining time before copying the observer command.
export function nativeZoomTransitionTime({previousRemaining,requestedSeconds,defaultSeconds,commandFlags,channelFlags}){
 if(![previousRemaining,requestedSeconds,defaultSeconds].every(x=>Number.isFinite(x)&&x>=0)||![commandFlags,channelFlags].every(Number.isInteger))throw Error('Native observer command required');
 const previous=f(previousRemaining),requested=f(requestedSeconds),fallback=f(defaultSeconds);
 if(!(commandFlags&1))return previous;
 if(channelFlags&1)return !(channelFlags&2)&&previous>requested?Math.min(2,previous):requested;
 return previous>fallback&&!(commandFlags&8)?Math.min(2,previous):fallback;
}
// Scalar FOV branch only. The complete observer also couples channels when a
// limiter trips; callers must resolve those shared-channel cancellations first.
export function nativeZoomScalarStep({currentFov,targetFov,remainingSeconds,velocity,acceleration,deltaSeconds,commandFlags,channelFlags}){
 if(![currentFov,targetFov,remainingSeconds,velocity,acceleration,deltaSeconds].every(Number.isFinite)||remainingSeconds<0||deltaSeconds<0||![commandFlags,channelFlags].every(Number.isInteger)||!(commandFlags&1))throw Error('Active native FOV observer checkpoint required');
 let current=f(currentFov),remaining=f(remainingSeconds),v=f(velocity),a=f(acceleration);const target=f(targetFov),dt=f(deltaSeconds);
 if(dt===0||commandFlags&0x80)return {currentFov:current,velocity:v,acceleration:a,remainingSeconds:remaining};
 const delta=f(target-current);let t=f(remaining-dt),coefficients;
 if(t>0){
  coefficients=nativeZoomObserverCoefficients({remainingSeconds:remaining,delta,velocity:v,acceleration:a});
  const [a5,a4,a3,a2]=coefficients,t2=f(t*t),t3=f(t2*t);
  a=f(f(f(f(f(20*a5)*t3)+f(f(12*a4)*t2))+f(f(6*a3)*t))+f(a2+a2));
  if(a>100000||a< -100000){remaining=0;t=f(-dt);}
 }else a=0;
 if(t>0){
  const [a5,a4,a3,a2,a1,a0]=coefficients,t2=f(t*t),t3=f(t2*t),t4=f(t3*t),t5=f(t4*t);
  v=f(f(f(f(f(f(5*a5)*t4)+f(f(4*a4)*t3))+f(f(3*a3)*t2))+f(f(a2+a2)*t))+a1);
  const increment=f(f(f(f(f(f(t5*a5)+f(t4*a4))+f(t3*a3))+f(t2*a2))+f(t*a1))+a0);
  current=f(current+increment);
 }else{
  v=(channelFlags&2)||(commandFlags&8)?0:f(-f(f(1/dt)*delta));
  current=target;
 }
 return {currentFov:current,velocity:v,acceleration:a,remainingSeconds:Math.max(0,f(remaining-dt))};
}
// Observer 17F294, scalar FOV channel4/component9. Coefficients operate on
// remaining time, carrying current velocity/acceleration across interruptions.
export function nativeZoomObserverCoefficients({remainingSeconds,delta,velocity,acceleration}){
 if(![remainingSeconds,delta,velocity,acceleration].every(Number.isFinite)||remainingSeconds<=0)throw Error('Native observer checkpoint required');
 const t=f(remainingSeconds),d=f(delta),v=f(velocity),a=f(acceleration);
 const i=f(1/t),i2=f(i*i),i3=f(i2*i),i4=f(i3*i),i5=f(i4*i);
 const a5=f(f(f(i3*.5)*a)-f(f(f(i4*3)*v)+f(f(i5*6)*d)));
 const a4=f(f(f(f(i3*7)*v)+f(f(i4*15)*d))-f(i2*a));
 const a3=f(f(f(i*.5)*a)-f(f(f(i2*4)*v)+f(f(i3*10)*d)));
 return [a5,a4,a3,0,0,d];
}
const zoomBlockingTasks=new Set([0x2b,0x3c,0x38,0x39,0x36,0x37,0x3d,0x3e,0x3f,0x40]);
// 3527D0 + 379CFC + 356AE0/366354. Requires a native state snapshot;
// event labels or absent film fields are not substitutes for these inputs.
export function nativeZoomEligibility({playerDatum,parentDatum,seatIndex,seatFlags,tasks,equippedMagazineStates}){
 if(![playerDatum,parentDatum,seatIndex].every(Number.isInteger))throw Error('Native unit ownership/seat snapshot required');
 if(playerDatum===-1||playerDatum===0xffffffff)return false;
 if(parentDatum!==-1&&parentDatum!==0xffffffff&&seatIndex!==-1){
  if(!Number.isInteger(seatFlags))throw Error('Native seat flags required');
  if(!(seatFlags&8))return false;
 }else{
  if(!Array.isArray(tasks)||tasks.length!==4||tasks.some(t=>![t.datum,t.type,t.targetDatum,t.active].every(Number.isInteger)))throw Error('Four native object task slots required');
  if(tasks.some(t=>t.datum!==-1&&t.datum!==0xffffffff&&t.targetDatum!==-1&&t.targetDatum!==0xffffffff&&t.active!==0&&zoomBlockingTasks.has(t.type)))return false;
 }
 if(!Array.isArray(equippedMagazineStates)||equippedMagazineStates.length!==2||equippedMagazineStates.some(a=>!Array.isArray(a)||a.some(s=>!Number.isInteger(s))))throw Error('Both native equipped magazine state lists required');
 return !equippedMagazineStates.some(a=>a.some(s=>s>=1&&s<=6));
}
export function acceptNativeZoomRequest(requestedLevel,snapshot){
 if(!Number.isInteger(requestedLevel)||requestedLevel<-128||requestedLevel>127)throw Error('Native signed-byte zoom request required');
 return requestedLevel===-1?-1:nativeZoomEligibility(snapshot)?requestedLevel:-1;
}
export function nativeZoomMagnification(definition,level){
 if(!definition||!Number.isInteger(definition.levels)||!Array.isArray(definition.range)||!definition.range.every(Number.isFinite)||!Number.isInteger(level))throw Error('Missing native zoom definition or accepted level');
 if(level<0||level>=definition.levels)return 1;
 const low=definition.range[0]>0?f(definition.range[0]):1,high=definition.range[1]>0?f(definition.range[1]):1;
 const fraction=definition.levels>1?f(level/(definition.levels-1)):0;
 return f(f(Math.pow(f(high/low),fraction))*low);
}
export function nativeZoomFov(baseFovRadians,magnification){
 if(!Number.isFinite(baseFovRadians)||!Number.isFinite(magnification)||magnification<=0)throw Error('Invalid native camera inputs');
 const base=f(baseFovRadians),m=f(magnification),candidate=f(base/m);
 // Native strict limits; this divides the angle, not tan(fov/2).
 return m!==1&&candidate>f(0.03141592815518379)&&candidate<f(3.1101768016815186)?candidate:base;
}
export function nativeZoomDuration(definition){
 const value=definition?.zoomTimeSeconds;
 return Number.isFinite(value)&&value>0?f(value):f(0.18000000715255737);
}
export function nativeZoomCameraFov({definition,level,fromLevel,hudElapsedMs,baseFovRadians}){
 const targetFovRadians=nativeZoomFov(baseFovRadians,nativeZoomMagnification(definition,level));
 const startLevel=Number.isInteger(fromLevel)?fromLevel:level;
 const startFovRadians=nativeZoomFov(baseFovRadians,nativeZoomMagnification(definition,startLevel));
 const durationSeconds=nativeZoomDuration(definition),elapsed=Number.isFinite(hudElapsedMs)?Math.max(0,hudElapsedMs/1000):durationSeconds;
 const transitionProgress=Math.max(0,Math.min(1,elapsed/durationSeconds));
 return {fromLevel:startLevel,targetFovRadians,cameraFovRadians:startFovRadians+(targetFovRadians-startFovRadians)*transitionProgress,transitionProgress,durationSeconds};
}
export function nextNativeZoomLevel(level,levels,blocked=false){
 if(!Number.isInteger(level)||!Number.isInteger(levels)||levels<0)throw Error('Invalid native zoom cycle');
 if(blocked)return level;
 if(level>=0&&level<levels-1)return level+1;
 return level===levels-1?-1:0;
}
// Distinct provenance is required so review controls cannot masquerade as film.
export function resolveNativeZoom({definition,level,fromLevel,hudElapsedMs,baseFovRadians,provenance}){
 if(provenance!=='accepted-native-state'&&provenance!=='review-control')throw Error('Zoom state provenance required');
 const magnification=nativeZoomMagnification(definition,level);
 const camera=nativeZoomCameraFov({definition,level,fromLevel,hudElapsedMs,baseFovRadians});
 return {level,magnification,...camera,weaponZoom:level>=0&&level<definition.levels,provenance};
}
