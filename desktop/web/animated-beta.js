// Same-origin, lazy renderer. Main replay remains the only playback clock.
window.HaloAnimatedBeta={
 // Every module attach() imports below. frame-boot.js imports them while the film is read: their 61-file graph arrives in
 // five dependency waves, 1.2-1.6 s through the host, and used to start only once the film was ready (measured 12-14).
 modules:['./slice/native-device-effects.js','./slice/native-film-accessors.js','./slice/native-accepted-state.js','./slice/native-film-executor.js','./slice/death-camera-target.js','./slice/recorder-fire-simulation.js','./slice/native-weapon-heat-state.js','./slice/native-character-channels.js','./slice/playback-zoom.js','./slice/native-weapon-zoom.js','./corpse-ahead.mjs','./slice/shield-state.js','./slice/carried-slots.mjs','./slice/equipment-state.js','./slice/native-graph-entry.mjs','./slice/native-dual-hand-actions.js'],
 attach(replay,map,stage,hooks={}){
  const button=document.getElementById('animatedBeta'),note=document.createElement('div');note.className='animated-beta-note';note.hidden=true;stage.append(note);
  let followCameraProvider=null,orbitCameraProvider=null,submittingFrame=false;
  const scopeReview=document.getElementById('scopeReview');let zoomDefinitions=null,scopeIdentity=null,zoomControls=null;
  // The scope-inspection control follows the focus weapon: reset to the recorded zoom on a new weapon identity,
  // enabled only for a scoped weapon with map zoom data. Shared by compose() and the rehydrated worker packet.
  function syncScopeControl(zoomSupported,levels,zoomIdentity){
   if(!scopeReview)return;
   if(scopeIdentity!==zoomIdentity){scopeReview.value='recorded';scopeIdentity=zoomIdentity;}
   scopeReview.disabled=!zoomSupported;
   scopeReview.querySelector('option[value="level2"]').disabled=!zoomSupported||levels<2;
   scopeReview.title=zoomSupported?'Recorded zoom follows the film. Inspection selects a fixed zoom level.':'Scope inspection requires a scoped weapon and matching map data.';
  }
  // Stage 2 (docs/threading-plan.md): a packet the frame's sim worker composed for a tick
  // (frame-composer-host.js dehydrate) rebuilt over this realm's replay, composer and scene assets: tracks by
  // id (track ids index replay.tracks), the recorder simulation, equipment table, rate, scene assets and
  // device placements from here, the weapon power-history closures rebuilt here. Null when this composer's
  // module readiness differs from the worker's, so the caller composes here instead.
  const composerStats={rehydrated:0,rejected:{},verified:0,mismatches:0,lastMismatch:null};
  const readinessMembers=()=>[registry,profiles,actionMetadata,actions,recorderFireModule,recorderFire,heatStateModule,heatState,nativeAccessorModule,nativeAccessors,acceptedStateModule,acceptedState,shieldModule,shieldTimeline,nativeCharacterModule,carriedModule,equipmentStateModule,graphEntryModule,dualHandModule,zoomModule,zoomDefinitions,zoomControls,playbackZoomModule,deathTargetModule,preparationWindow,hooks.deviceAssets?.(),hooks.weaponStateAssets?.(),error];
  const readiness=()=>readinessMembers().map(v=>v?1:0).join('');
  const trackById=id=>{const t=replay.tracks[id];return t?.id===id?t:replay.tracks.find(x=>x.id===id)??null;};
  function rehydrate(record,overlays={},followSource=null,orbitCamera=null){
   if(!record||record.schema!=='halo3-composed-frame/v1')return null;
   const reject=reason=>{composerStats.rejected[reason]=(composerStats.rejected[reason]??0)+1;return null;};
   if(record.readiness!==readiness())return reject('readiness');
   if(!registry||!profiles)return reject('registry');
   const authoredProfiles=mapProfiles(),profile=profiles?.find(p=>p.id===record.profileId),weaponProfile=record.weaponProfileId!=null?profiles?.find(p=>p.id===record.weaponProfileId):undefined,selectedProfile=authoredProfiles.find(p=>p.id===record.selectedProfileId);
   const track=trackById(record.trackId),bodyTrack=trackById(record.bodyTrackId);
   if(!profile||!selectedProfile||!track||!bodyTrack||record.weaponProfileId!=null&&!weaponProfile)return reject('identity');
   let missingTrack=false;
   let f=window.HaloComposerHost.attachTracks(record.frame,id=>{const t=trackById(id);if(!t)missingTrack=true;return t;},undefined,Array.isArray(record.trackPaths)?record.trackPaths:null);
   if(missingTrack||f.tracks.some(t=>!t))return reject('tracks');
   // The tracks are attached in place (11-22), so f is the worker's record frame itself: this tick's packet is a shallow copy of it
   // without the terms the pose pass writes during a draw (POSE_WRITTEN) and the members set below, so a record applied again
   // (the same tick drawn twice) starts from the worker's composition, as the deep copy of before did.
   f={...f};for(const name of window.HaloComposerHost.POSE_WRITTEN)delete f[name];
   f.recorderFire=recorderFire;f.equipment=replay.equipment??null;f.rate=replay.rate;f.weaponState=hooks.weaponStateAssets?.()??null;f.visuals=hooks.visuals?.()??null;
   f.nativeDevices=nativeAccessors&&record.frame.nativeDevices?{tick:record.frame.nativeDevices.tick,assets:nativeDeviceSource,placements:nativeAccessors.devicePlacements(),states:record.frame.nativeDevices.states}:null;
   const revision=historyToken(recorderFire)+':'+historyToken(equipmentStateModule);
   f.weaponPowerHistory=Object.fromEntries(Object.entries(record.frame.weaponPowerHistory||{}).map(([id,slots])=>{const t=trackById(Number(id));return [id,Object.fromEntries(Object.entries(slots||{}).map(([slot,h])=>{const s=Number(slot),tag=h.weaponTagIndex;return [slot,{weaponTagIndex:tag,since:h.since,revision,ageAt:tick=>weaponAgeAt(t,s,tag,tick),camoAt:tick=>unitCamoAt(t,tick)}];}))];}));
   f.weaponProfile=selectedProfile;
   // Stage 2 step 2: the worker's body poses for this packet, keyed by track id (preview.js pose() applies them).
   f.workerPoses=record.poses??null;
   // The worker's first-person poses of the watched lives at this tick (preview.js nativeTileArmsCapture applies them).
   f.workerFpPoses=record.fpPoses??null;
   // The page's pipeline object changes every render (sequence, clock); compose() copies the current one.
   f.pipeline=window.HaloFramePipeline?{...window.HaloFramePipeline}:null;
   // Overlay members the worker could not send or that are page inputs of the application tick (frame-boot.js completeOverlays).
   const o={...record.frame.overlays,vehicles:overlays.vehicles!==undefined?overlays.vehicles:window.HaloVisibleVehicleTimeline?.sample(record.clock,record.order)??null,detonations:overlays.detonations??replay.detonations??[]};
   o.environment=overlays.environment!==undefined?overlays.environment:window.HaloEnvironment?.sample(replay.environment,record.clock,record.order,replay.mapVariant,!!o.showSpawnPoints);
   // Ground weapons as compose() samples them (the worker's copy was used for its prompts and dropped from the record).
   o.groundWeapons=(window.HaloGroundWeapons?.sample(replay.groundWeapons,record.clock,record.order)||[]).filter(s=>!s.unconfirmed||!!orbitCamera&&!!o.showSpawnPoints);
   if(overlays.dollyPath!==undefined)o.dollyPath=overlays.dollyPath;if(overlays.tracers!==undefined)o.tracers=overlays.tracers;if(overlays.vitals!==undefined)o.vitals=overlays.vitals;
   f.overlays=o;f.orbitOverlay=overlays.orbitOverlay;f.followCamera=followSource;f.orbitCamera=orbitCamera;
   if(record.scope)syncScopeControl(record.scope.zoomSupported,record.scope.levels??0,record.scope.zoomIdentity);
   composerStats.rehydrated++;
   return {frame:f,track,bodyTrack,death:record.death,weaponProfile,profile,selectedProfile,authoredProfiles,selectedState:f.focusSample,scope:record.scope};
  }
  let nativeArmTurn=-1;
 // Tile HUD turns (host-drawn multi-view): per tile player, the scope state its HUD picture was last captured with.
 // A tile's world and arms follow its player's zoom every presentation; its HUD is one tile a presentation, so a zoom change
 // waited a whole round (longer when a turn was dropped) and the tile showed a scope over an unzoomed view and gun.
 const nativeTileHudTurns={rows:new Map(),count:0};
 // The HUD identity of each tile player at the composed tick (set by tileZoom): life (track), dead or alive, weapon in hand.
 // A change jumps the rotation like a scope change (12-08): with 16 tiles a HUD picture was up to a quarter second old, so the
 // old weapon's reticle and ammo stayed over the new weapon, and a dead player's reticle over its death camera.
 const tileHudKeys=new Map();
 const tileScopeLevel=z=>z?.definition&&Number.isInteger(z.level)&&z.level>=0&&z.level<z.definition.levels?z.level:-1;
 const tileScopeElapsed=z=>Number.isFinite(z?.hudElapsedMs)?z.hudElapsedMs:Infinity;
 // The tile that cannot wait for its place in the rotation, longest-waiting first; null = none. A state whose capture keeps
 // failing (4 tries) stops jumping the queue, so the other tiles still get their turns.
 function nextTileHudTurn(ids,zooms,turns,animationMs){
  let best=null,bestTurn=Infinity;
  for(const id of ids){
   const z=zooms.get(id),level=tileScopeLevel(z),elapsed=tileScopeElapsed(z),row=turns.rows.get(id);
   const key=tileHudKeys.get(id)??null,changed=!row||row.level!==level||row.key!==key,midAnimation=!changed&&level>=0&&(row.elapsed<animationMs||elapsed<row.elapsed);
   if(!changed&&!midAnimation)continue;
   if(row&&row.wantLevel===level&&row.wantKey===key&&row.tries>=4)continue;
   const turn=row?.turn??-1;if(turn<bestTurn){bestTurn=turn;best=id;}
  }
  return best;
 }
 function recordTileHudTurn(turns,id,z,sent,clock){
  let row=turns.rows.get(id);if(!row){row={level:null,elapsed:Infinity,wantLevel:null,tries:0,turn:-1,clock:null,triedClock:null,clockTries:0};turns.rows.set(id,row);}
  const level=tileScopeLevel(z);row.turn=++turns.count;
  if(row.triedClock!==clock){row.triedClock=clock;row.clockTries=0;}row.clockTries++;
  const key=tileHudKeys.get(id)??null;
  if(sent){row.level=level;row.key=key;row.elapsed=tileScopeElapsed(z);row.wantLevel=null;row.wantKey=null;row.tries=0;row.clock=clock;}
  else{if(row.wantLevel!==level||row.wantKey!==key){row.wantLevel=level;row.wantKey=key;row.tries=0;}row.tries++;}
 }
 // Paused playback: a tile whose HUD picture is of another tick. Presentations stop once a seek has drawn, and the HUD turns with
 // them (one tile a presentation), so after a seek, or when the grid opened on a paused film, most tiles kept the HUD of the tick
 // they were last captured at: a scope over a view that is not zoomed, old ammo and shield bars (in app 11-27, Shrine 2800: the
 // scope still drawn on a tile whose player had left it). Three failed captures at a tick end the wait for that tile.
 const tileHudStale=(turns,id,clock)=>{const row=turns.rows.get(id);return !row||row.clock!==clock&&!(row.triedClock===clock&&row.clockTries>=3);};
  let acceptedZoom=null,acceptedZoomSource=null,zoomModule=null;
  let nativeAccessors=null,nativeAccessorModule=null,nativeDeviceSource=null,deviceEffectModule=null,deviceEffectSource=null;
  function syncNativeAccessors(){
   const deviceAssets=hooks.deviceAssets?.()??null;
   if(!nativeAccessorModule||nativeAccessors&&nativeDeviceSource===deviceAssets)return;
   const next=nativeAccessorModule.createNativeFilmAccessors(replay,{deviceAssets});
   nativeDeviceSource=deviceAssets;nativeAccessors=next;replay.acceptedState=next.acceptedState();hooks.nativeAccessors=next;
   syncDeviceEffects();
  }
  // D-11: halo3.dll 0x180393490/0x180394078 -> 0x1803948FC records (approximate continuation).
  function syncDeviceEffects(){
   if(!deviceEffectModule||!nativeDeviceSource||deviceEffectSource===nativeDeviceSource)return;
   try{replay.nativeDeviceEffects=deviceEffectModule.createNativeDeviceEffectSchedule(replay,nativeDeviceSource);deviceEffectSource=nativeDeviceSource;window.HaloReplayAudio?.setDeviceEffects?.(replay.nativeDeviceEffects);}
   catch(e){console.error('Native device effects unavailable',e);}
  }
  import('./slice/native-device-effects.js').then(m=>{deviceEffectModule=m;syncDeviceEffects();}).catch(e=>console.error('Native device effects unavailable',e));
  import('./slice/native-film-accessors.js').then(m=>{nativeAccessorModule=m;syncNativeAccessors();hooks.invalidate?.();}).catch(e=>console.error('Native film accessors unavailable',e));
   // Accepted simulation state (contract C1): update order and magazine state for
   // weapon actions; without weapon-state.json magazine state reads 'unresolved'.
   let acceptedStateModule=null,acceptedState=null,acceptedStateAccessors=null,acceptedStateWeapon;
   function syncAcceptedState(){
    if(!acceptedStateModule||!nativeAccessors)return;
    const weaponState=hooks.weaponStateAssets?.()??null;
    if(acceptedState&&acceptedStateAccessors===nativeAccessors&&acceptedStateWeapon===weaponState)return;
    try{acceptedState=acceptedStateModule.createNativeAcceptedState(replay,{accessors:nativeAccessors,weaponState});}catch(e){console.error('Native accepted state unavailable',e);acceptedState=null;}
    acceptedStateAccessors=nativeAccessors;acceptedStateWeapon=weaponState;hooks.nativeAcceptedState=acceptedState;actions?.setAcceptedState?.(acceptedState);
   }
   import('./slice/native-accepted-state.js').then(m=>{acceptedStateModule=m;syncAcceptedState();hooks.invalidate?.();}).catch(e=>console.error('Native accepted state unavailable',e));
   // Native film executor, slice 1 (gap story #1): runs Halo's film schedule with the map's
   // weapon-state.json definitions and records where native state stops in
   // replay.nativeFilmExecutor. It publishes no accepted state, so playback is unchanged.
   // Default on (HaloPrototype.nativeFilmExecutor=false opts out); runs off the frame path.
   const nativeFilmExecutorOn=()=>window.HaloPrototype?.nativeFilmExecutor!==false;
   let filmExecutorModule=null,filmExecutorWeapon;
   function syncFilmExecutor(){
    if(!filmExecutorModule||!nativeFilmExecutorOn())return;
    const weaponState=hooks.weaponStateAssets?.()??null;
    if(filmExecutorWeapon===weaponState)return;filmExecutorWeapon=weaponState;
    setTimeout(()=>{if(filmExecutorWeapon!==weaponState)return;try{replay.nativeFilmExecutor=filmExecutorModule.runNativeFilmExecutor(replay,{weaponState});}catch(e){console.error('Native film executor unavailable',e);replay.nativeFilmExecutor=null;}},0);
   }
   if(nativeFilmExecutorOn())import('./slice/native-film-executor.js').then(m=>{filmExecutorModule=m;syncFilmExecutor();}).catch(e=>console.error('Native film executor unavailable',e));
  // Death-camera killer (halo3.dll MCC retail): the damage-history selector 0x180216749, its
  // trace and the player +0x28 rule live in slice/death-camera-target.js. The update 0x180216838
  // re-aims at the killer object's origin (0x1803451B4: +0x50 when unparented) each tick.
  let deathTargetModule=null,deathKillerSource=null;const deathKillerCache=new Map();
  import('./slice/death-camera-target.js').then(m=>{deathTargetModule=m;deathKillerCache.clear();hooks.invalidate?.();}).catch(e=>console.error('Death-camera target unavailable',e));
  const keyAtOrBefore=(k,c,o)=>k[0]<c||k[0]===c&&k[1]<=o;
  function nativeDeathKiller(track,deathKey){
   if(!deathTargetModule)return {source:'unresolved',reason:'death-camera target module not loaded',lifetime:null,trackId:null};
   if(deathKillerSource!==replay.events){deathKillerSource=replay.events;deathKillerCache.clear();}
   const cacheKey=track.lifetime+':'+deathKey[0]+':'+deathKey[1];
   if(!deathKillerCache.has(cacheKey))deathKillerCache.set(cacheKey,deathTargetModule.nativeDeathKiller(replay,track,deathKey));
   return deathKillerCache.get(cacheKey);
  }
  // Origin of the killer object at the current clock; a dead killer keeps its last recorded origin.
  function deathKillerPosition(lifetime,clock,order,options){
   const life=replay.tracks.filter(t=>t.lifetime===lifetime);
   for(const t of life){const s=window.HaloPlayback.sampleTrack(t,clock,{...options,order});if(s?.position)return s.position;}
   let last=null;
   for(const t of life)for(const p of t.positions)if(!p[7]&&keyAtOrBefore(p,clock,order)&&(!last||p[0]>last[0]||p[0]===last[0]&&p[1]>last[1]))last=p;
   return last?last.slice(3,6):null;
  }
    // Recorder (local machine) fire and predicted magazine state (slice/recorder-fire-simulation.js).
    // The film carries no weapon_fire events for the recording machine's own players; native
    // playback re-runs their weapon update (halo3.dll 0x18035F828) from the recorded commands, and
    // under simulation 4 each local fire/transfer holds the replicated rounds in the shadow for 1 s
    // (0x180363350), so the presented ammo is the local prediction.
    let recorderFireModule=null,recorderFire=null,recorderFireWeapon,recorderFireMagazine,actionMetadata=null;const recorderShotKeys=new Map();
    // Default on (HaloPrototype.nativeRecorderActions=false opts out): the simulation also replaces
    // the recorder's presented ammo, heat and shots, which the film does not carry.
    const nativeRecorderActions=()=>window.HaloPrototype?.nativeRecorderActions!==false;
    function syncRecorderFire(){
     if(!recorderFireModule||!nativeRecorderActions())return;const weaponState=hooks.weaponStateAssets?.()??null,magazine=acceptedState?.magazineState??null;
     if(recorderFire&&recorderFireWeapon===weaponState&&recorderFireMagazine===magazine)return;
     try{recorderFire=recorderFireModule.createRecorderFireSimulation(replay,{weaponState,magazineState:magazine,remoteCharge:true});}catch(e){console.error('Recorder fire simulation unavailable',e);recorderFire=null;}
     recorderFireWeapon=weaponState;recorderFireMagazine=magazine;hooks.recorderFire=recorderFire;window.HaloRecorderFire=recorderFire;recorderShotKeys.clear();
     syncHeatState();syncCamoDings();
     if(registry&&actionMetadata)buildActions();
    }
    // The action timeline reads melee damage routes from the loaded map's weapon-state.json,
    // which arrives with the prepared scene; rebuild once it (or a newer scene) is available.
    let actionsWeapon;
    function buildActions(){
     actionsWeapon=hooks.weaponStateAssets?.()??null;
     actions=window.HaloWeaponActions.create(replay,registry,actionMetadata,{sentinelTimeline,acceptedState,recorderFire,weaponState:actionsWeapon,nativeRecorderActions:nativeRecorderActions()});
     // Per-tick first-person action history for the native weapon-motion fader (slice/native-first-person-motion.js).
     window.HaloFirstPersonActionSource={actions,actionMetadata,profileTags:registry?.maps?.[replay.map.sha256]?.tags??{}};syncCamoDings(); // melee starts ding camouflage (equipment-state.js)
     // Shared authoritative film lookup for historical body inputs. Keep it
     // tied to the action-source identity so a rebuilt timeline invalidates
     // child pose caches. Never resolve an old tick using the current weapon.
     // weapon(): the same held-weapon lookup without the action sample, for callers that read only the weapon (the per-tick
     // clip-set choice of the facing / locomotion timelines, actor-pose.js setAt / nativeLegBaseNow).
     window.HaloBodyAnimationSource={sample:(track,clock,order=Infinity)=>({weapon:at(inventoryTimeline(track).states,clock,order),action:actions.sample(track.id,clock,order)?.action??null}),
      weapon:(track,clock,order=Infinity)=>at(inventoryTimeline(track).states,clock,order)};
    }
    function syncActions(){if(registry&&actionMetadata&&actions&&actionsWeapon!==(hooks.weaponStateAssets?.()??null))buildActions();}
    import('./slice/recorder-fire-simulation.js').then(m=>{recorderFireModule=m;syncRecorderFire();hooks.invalidate?.();}).catch(e=>console.error('Recorder fire simulation unavailable',e));
    // Fired (non-empty) simulated shots of a track, with [clock, order] keys for HaloPlayback.lastIndex.
    function recorderShots(trackId){let v=recorderShotKeys.get(trackId);if(!v){const shots=(recorderFire?.shotsFor(trackId)||[]).filter(s=>!s.empty);v={shots,keys:shots.map(s=>[s.clock,s.order])};recorderShotKeys.set(trackId,v);}return v;}
    // Weapon heat (weapon +0x188) from recorded weapon_fire events and weapon-state.json heat
    // definitions (slice/native-weapon-heat-state.js). Replaces the Icebox-only sentinel model.
    let heatStateModule=null,heatState=null,heatStateWeapon,heatStateRecorder;
    function syncHeatState(){
     if(!heatStateModule)return;const weaponState=hooks.weaponStateAssets?.()??null;
     if(heatState&&heatStateWeapon===weaponState&&heatStateRecorder===recorderFire)return;
     try{heatState=heatStateModule.createNativeWeaponHeatState(replay,{weaponState,extraShots:recorderFire?.shots??null});}catch(e){console.error('Native weapon heat unavailable',e);heatState=null;}
     heatStateWeapon=weaponState;heatStateRecorder=recorderFire;hooks.nativeWeaponHeat=heatState;window.HaloNativeWeaponHeat=heatState;
    }
    import('./slice/native-weapon-heat-state.js').then(m=>{heatStateModule=m;syncHeatState();hooks.invalidate?.();}).catch(e=>console.error('Native weapon heat unavailable',e));
  let nativeCharacterModule=null,nativeCharacterSource=null,nativeCharacterTimeline=null;
  const nativeCharacterReady=import('./slice/native-character-channels.js').then(m=>{nativeCharacterModule=m;deathDescriptorsCache=null;hooks.invalidate?.();}).catch(e=>console.error('Native character channel connection failed',e));
  let playbackZoomModule=null,playbackZoom=null,playbackZoomActions=null;
  // First-person weapon models are the packaged profile models on every map; the scope
  // (ZCamera viewfinder) binding comes from the loaded map's viewfinders.json (preview.js).
  const viewfinderAssets=null,viewfinderAssetsReady=true,viewfinderAssetsStatus='map-scene-binding';
  import('./slice/playback-zoom.js').then(m=>{playbackZoomModule=m;hooks.invalidate?.();}).catch(e=>console.error('Playback zoom connection failed',e));
  import('./slice/native-weapon-zoom.js').then(m=>{zoomModule=m;zoomControls=m.createRecordedZoomControls(replay,window.HaloRoster.forReplay(replay));hooks.invalidate?.();}).catch(e=>{console.error('Native zoom connection failed',e);});
  fetch('slice/assets/native-weapon-zoom.json').then(r=>r.ok?r.json():null).then(d=>{zoomDefinitions=d;hooks.invalidate?.();}).catch(()=>{});
  const scopeChanged=()=>hooks.invalidate?.();scopeReview?.addEventListener('change',scopeChanged);
  window.addEventListener('pagehide',()=>scopeReview?.removeEventListener('change',scopeChanged),{once:true});
  let enabled=false,iframe=null,registry=null,profiles=null,weaponAmmoModes=null,last=null,error=null,loading=false,actions=null,sentinelTimeline=null,shieldTimeline=null,physicsPendingSince=null;
  // Latest recorded player-action grenade index (decoder: a.grenade=get(3)-1) for the player's
  // roster slot at or before the cursor. Index built once per input-frame array.
  const grenadeIndexes=new WeakMap();
  function recordedGrenadeSelection(replay,playerId,clock,order){
   const frames=replay.playerInputFrames,slot=(replay.players||[]).find(p=>p.identifier===playerId)?.slot;
   if(!Array.isArray(frames)||!Number.isInteger(slot))return null;
   let index=grenadeIndexes.get(frames);
   if(!index){index=new Map();for(const f of frames)for(const a of f.actions||[])if(Number.isInteger(a?.grenade)){let l=index.get(a.player);if(!l)index.set(a.player,l=[]);l.push([f.key?.[0]??f.clock,f.key?.[1]??f.order??0,a.grenade]);}grenadeIndexes.set(frames,index);}
   const list=index.get(slot);if(!list)return null;
   let lo=0,hi=list.length;while(lo<hi){const m=(lo+hi)>>1;if(list[m][0]<clock||list[m][0]===clock&&list[m][1]<=order)lo=m+1;else hi=m;}
   return lo?list[lo-1][2]:null;
  }
  let preparationPromise=null,preparingRequest=null,preparedKey=null,preparedFilm=null,preparationError=null,failedDetailPreparation=null,preparationWindow=null,deathDescriptorsCache=null;
  const preparedDeathKeys=new Set();
  // Keep the packet owned by pending physics/exposure work immutable. The next
  // update samples the latest transport time; there is no intermediate queue.
  let activePacket=null,activeKey=null,transportReady=false,retryRequested=false,recordedStatePending=null;
  const handoff=window.HaloFrameHandoff={coalesced:0,submitted:0};
  // Renderer completion is observable in the child. Browser/OS composition is
  // not, so the trace names that boundary explicitly instead of calling it a
  // displayed frame. Enable from diagnostics with HaloFrameTrace.enabled=true.
  const frameTrace=window.HaloFrameTrace={schema:'halo3-frame-trace/v1',identity:{filmSha256:replay.film.sha256,mapSha256:replay.map.sha256,archiveSha256:window.HaloBuildIdentity?.archiveSha256??null},enabled:false,events:[],dropped:0,nextId:1,nextRequestId:1,
   reset(){this.events.length=0;this.dropped=0;},
   record(kind,fields){if(!this.enabled)return;this.events.push({kind,at:performance.now(),archiveSha256:this.identity.archiveSha256,...fields});if(this.events.length>10000){this.events.splice(0,1000);this.dropped+=1000;}}
  };
  const preparationWindowReady=import('./corpse-ahead.mjs').then(module=>preparationWindow=module);
  // Index immutable replay streams once. Query arrays remain frame-owned: the
  // child renderer retains its packet during asynchronous scene preparation.
  const shotWindow=window.HaloFrameWindows.createOrderedWindow(replay.shots),eventWindow=window.HaloFrameWindows.createOrderedWindow(replay.events);
  let laserTimeline=window.HaloSpartanLaserState.create(replay.shots),plasmaPistolTimeline=null;
  const actorIds=new Set();let throwWindow=null,throwSource=null;
  const recordedPlayerIds=new Set(replay.tracks.filter(track=>track.slot>=0).map(track=>track.playerId));
  const nativePoseIdentity={filmSha256:replay.film.sha256,mapSha256:replay.map.sha256};
  let mapProfilesCache=null;
  const preparationStatus=document.getElementById('preparePlaybackStatus');
  function visualSourceFailure(api,cause=null){
   const live=api?.visualsPreparation;
   if(live?.status!=='error'||!live.error)return null;
   // Only a failure attested by the live source route is recoverable here.
   // Body, animation and renderer setup failures retain their original errors.
   const message=typeof cause==='string'?cause:cause?.message;
   return cause===null||message===live.error?live.error:null;
  }
  // Async resource/exposure work leaves the completed framebuffer intact.
  // Keep it visible across seeks, lives and camera switches until the new
  // frame draws. A different camera identity is not a reason to black out.
  function canHoldPresentedView(api){return api?.canRetainFrame===true;}
  function presentReplayFrame(api,frame){
   if(api.error){
    if(visualSourceFailure(api,api.error))api.error=null;
    else throw Error(api.error);
   }
   submittingFrame=true;
   try{api.setReplayFrame(frame);}
   catch(cause){
    const failure=visualSourceFailure(api,cause);if(!failure)throw cause;
    api.pending={clock:frame.clock,reason:'scene-materials',error:failure};
   }
   finally{submittingFrame=false;}
   const failure=visualSourceFailure(api);
   if(failure)api.pending={clock:frame.clock,reason:'scene-materials',error:failure};
   return failure;
  }
  // Detailed-model selection, camera and seek epochs do not change recorded
  // corpse inputs. Source/backend changes still require a fresh attestation.
  const corpsePreparationKey=frame=>preparationWindow.playbackPreparationKey({...frame,playerModels:true});
  const filmPrepared=(api,key)=>!!preparedFilm&&preparedFilm.api===api&&preparedFilm.key===key&&preparedFilm.physicsIdentity===(api.physicsPreparationIdentity?.()??null);
  function filmPreparationPending(api){
   if(hooks.detailedPlayers?.()===false||window.HaloPrototype?.filmWidePreparation!==true)return false;
   // A roster entry can have no recorded unit yet (or none in the whole film).
   // Let replay time reach its first valid state; no target frame is submitted.
   if(recordedStatePending&&!preparingRequest?.filmWide)return false;
   const frame=window.HaloAnimatedInput?.frame;
   return !preparationWindow||!frame||!filmPrepared(api,corpsePreparationKey(frame));
  }
  function automaticPreparation(api,frame,visualsPending){
   if(preparationError)throw Error(preparationError);
   if(!preparationWindow)return true;
   const allowBackground=hooks.backgroundAllowed?.()??!hooks.playing?.();
   const key=corpsePreparationKey(frame);
   // A failed optional bake leaves the world usable. Avoid retrying it every
   // frame; a new source, renderer or physics backend can try again.
   if(failedDetailPreparation){
    if(failedDetailPreparation.api===api&&failedDetailPreparation.key===key&&failedDetailPreparation.identity===(api.physicsPreparationIdentity?.()??null)&&window.HaloPrototype?.filmWidePreparation!==true)return false;
    failedDetailPreparation=null;
   }
   // Retire the old window immediately on a new seek. Keep native immutable
   // jobs/caches: the new demand can join and reprioritize them without rebaking.
   if(preparingRequest?.nonBlocking&&preparingRequest.epoch!==frame.pipeline?.epoch){
    preparingRequest.cancelled=true;preparingRequest.api.cancelPreparation?.({retainNative:true});
    preparationPromise=null;preparingRequest=null;
   }
   /* A corpse on screen outranks a rest-of-film bake. The native job keeps running and stays cached; only this batch stops owning the request. */if(preparingRequest?.restOfFilm&&!preparingRequest.cancelled&&frame.playerModels!==false&&(api.missingPreparedDeaths?.(frame)||[]).length){preparingRequest.cancelled=true;preparingRequest.api.cancelPreparation?.({retainNative:true});preparationPromise=null;preparingRequest=null;}
    if(preparationPromise){
    // Speculative corpse bakes must yield to active playback. A prepared
    // corpse remains cached, while cancelled ahead work can resume when paused.
    if(preparingRequest?.background&&!allowBackground){
     if(!preparingRequest.cancelled){preparingRequest.cancelled=true;api.cancelPreparation?.();}return false;
    }
    // The film batch owns immutable recorded inputs. View, playback and seek
    // changes can replace the current frame without restarting those bakes.
    if(!preparingRequest.cancelled&&(preparingRequest.api!==api||preparingRequest.key!==key||!preparingRequest.filmWide&&!preparingRequest.nonBlocking&&preparingRequest.epoch!==frame.pipeline?.epoch)){
     preparingRequest.cancelled=true;preparingRequest.api.cancelPreparation?.();
    }
    return frame.playerModels!==false&&(preparingRequest.filmWide||!preparingRequest.nonBlocking&&(preparingRequest.cancelled||visualsPending||!!api.pending||(api.missingPreparedDeaths?.(frame)||[]).length>0));
   }
   if(visualsPending||api.pending&&api.pending.reason!=='body-preparation'){
    const failure=visualSourceFailure(api);
    if(failure||key!==preparedKey)window.HaloPlaybackPreparation={status:failure?'error':'preparing',automatic:true,scope:'window',reason:'scene-materials',revision:frame.visuals?.revision??null,...(failure?{error:failure}:{})};
    return true;
   }
   // Simplified playback does not need corpses. Keep any completed film and
   // let an already running batch finish for a later detailed-model switch.
   if(frame.playerModels===false)return false;
   if(key!==preparedKey)preparedDeathKeys.clear();
   const required=api.missingPreparedDeaths?.(frame)||[];
   const fullFilmWanted=window.HaloPrototype?.filmWidePreparation===true;
   if(fullFilmWanted&&filmPrepared(api,key)&&!required.length)return false;
   if(!fullFilmWanted&&key===preparedKey&&!required.length&&!allowBackground&&(window.HaloPrototype?.corpseAhead===false||api.pending))return false;
    // H3EK b2625e / retail 3d1d28 gates each corpse during its own lifetime;
    // startup does not simulate future deaths. Prepare current body detail
    // and bounded ahead bakes without gating presentation.
    const filmWide=fullFilmWanted&&(!filmPrepared(api,key)||required.length>0);
    const speculative=!filmWide&&allowBackground&&window.HaloPrototype?.pipelineBackground===true;
    // Upcoming recorded deaths also bake ahead during playback (nonblocking,
     // never cancelled by playing), so the native corpse is ready at its gate
     // instead of a recorded-position stand-in being shown while it bakes.
     // Paused too: the helper bakes off this thread, and a paused viewer is
     // where a seek to a death (timeline marker) is most likely to come from.
     const ahead=!filmWide&&window.HaloPrototype?.corpseAhead!==false&&key===preparedKey&&!required.length&&!api.pending;
     const playingAhead=ahead&&!allowBackground;
    const windowDescriptors=filmWide?[...required,...deathDescriptors()]:ahead?preparationWindow.selectAheadPreparation(deathDescriptors(),frame,preparedDeathKeys):speculative?preparationWindow.selectPreparationWindow(deathDescriptors(),frame):required;
   const requiredKeys=new Set(required.map(preparationWindow.deathPreparationKey));
   const restOfFilm=ahead&&windowDescriptors.film===true,seenDescriptors=new Set(),descriptors=windowDescriptors.filter(row=>{const id=preparationWindow.deathPreparationKey(row);if(seenDescriptors.has(id))return false;seenDescriptors.add(id);return filmWide||requiredKeys.has(id)||!preparedDeathKeys.has(id);});
   if(!filmWide&&!descriptors.length){
     if(ahead)return false;
    // The renderer's own scene-material and exposure readiness gates already
    // finished before reaching this point. Re-running a full texture upload,
    // shader compile and first-use draw here only delays the usable frame.
    preparedKey=key;
    window.HaloPlaybackPreparation={status:'ready',automatic:true,scope:'window',background:false,total:0,done:0};
    preparationStatus.textContent='Playback ready';
    return false;
   }
    const background=speculative&&key===preparedKey&&!required.length&&!api.pending;
    // Required corpses use the same cooperative preparation as ahead work.
    // A corpse before its ragdoll gate needs no bake; one past it defers only
    // its mesh until the bake lands. The destination frame is already usable.
    const nonBlocking=!filmWide;
    if(filmWide)preparedFilm=null;
    const request=preparingRequest={api,key,epoch:frame.pipeline?.epoch,filmWide,background,nonBlocking,restOfFilm,cancelled:false};
    const preparationRange={clock:frame.clock,start:filmWide?0:Math.max(0,frame.clock-120),end:filmWide?replay.lastClock:Math.min(replay.lastClock,frame.clock+(ahead?preparationWindow.CORPSE_AHEAD_TICKS:120)),ahead,currentDeaths:required.length,requestedDeaths:descriptors.length,totalFilmDeaths:deathDescriptorsCache?.length??null};
    const scope=filmWide?'film':'window';
   preparationStatus.textContent=nonBlocking?'Preparing body detail in background...':'Preparing playback for seeking...';
    window.HaloPlaybackPreparation={status:'preparing',automatic:true,scope,background,seekReady:false,window:preparationRange};
   preparationPromise=prepare(progress=>{
    if(request.cancelled)return;
    preparationStatus.textContent=nonBlocking?`Preparing body detail ${progress.done} / ${progress.total}`:`Preparing recorded bodies ${progress.done} / ${progress.total}`;
     window.HaloPlaybackPreparation={status:'preparing',automatic:true,scope,background,seekReady:false,window:preparationRange,...progress};
    if(filmWide){note.textContent=preparationStatus.textContent;hooks.invalidate?.();}
    if(nonBlocking&&progress.done>(request.completedDeaths??0)){
     request.completedDeaths=progress.done;
     if(api.pending?.reason==='body-preparation'||api.bodiesAwaitingBake){retryRequested=true;hooks.invalidate?.();}
    }
    },{scope,frame,descriptors,prepareScene:false}).then(result=>{
    if(request.cancelled)return;
    if(result.done!==descriptors.length||result.total!==descriptors.length)throw Error('Recorded body preparation did not complete every requested death');
    for(const row of descriptors)preparedDeathKeys.add(preparationWindow.deathPreparationKey(row));
    preparedKey=key;
    if(filmWide)preparedFilm={api,key,physicsIdentity:api.physicsPreparationIdentity?.()??null};
     window.HaloPlaybackPreparation={...result,status:'ready',automatic:true,scope,background,seekReady:filmWide,window:preparationRange};
    preparationStatus.textContent='Playback ready';
   }).catch(e=>{
    if(request.cancelled)return;
    const visualsFailure=visualSourceFailure(api,e);
    if(visualsFailure){
     window.HaloPlaybackPreparation={status:'error',automatic:true,scope:'window',reason:'scene-materials',error:visualsFailure};
     preparationStatus.textContent='MCC visuals unavailable: '+visualsFailure;return;
    }
    /* A failed rest-of-film bake must not switch off body detail for deaths on screen: skip it as look-ahead; it retries when the cursor reaches it. */if(restOfFilm){for(const row of descriptors)preparedDeathKeys.add(preparationWindow.deathPreparationKey(row));window.HaloPlaybackPreparation={status:'ready',automatic:true,scope,background,skippedAhead:e.message};preparationStatus.textContent='Playback ready';return;}
     if(nonBlocking)failedDetailPreparation={api,key,identity:api.physicsPreparationIdentity?.()??null};
    else preparationError='Playback preparation failed: '+e.message;
    window.HaloPlaybackPreparation={status:'error',automatic:true,error:e.message};
    preparationStatus.textContent=nonBlocking?'Body detail unavailable: '+e.message:preparationError;
   }).finally(()=>{if(preparingRequest===request){preparationPromise=null;preparingRequest=null;}
    // A finished rest-of-film bake changes nothing on screen: start the next
    // one directly instead of redrawing the whole frame once per bake (each
    // redraw competed with a POV swap or seek made while paused).
    if(restOfFilm&&!request.cancelled&&!api.bodiesAwaitingBake&&!api.pending&&!preparationPromise){try{const next=window.HaloAnimatedInput?.frame||frame;if(next&&window.HALO_REPLAY===replay&&iframe?.contentWindow?.slicePreview===api)automaticPreparation(api,next,false);}catch{/* The next drawn frame reports it. */}return;}
    retryRequested=true;hooks.invalidate?.();});
   return !nonBlocking;
  }
  let stowAnchors={};
  const ready=Promise.all([...['animated/map-weapons.json','animated/weapons.json','animated/action-metadata.json'].map(p=>fetch(p).then(r=>{if(!r.ok)throw Error('Animation profiles unavailable');return r.json();})),preparationWindowReady,nativeCharacterReady]).then(([r,p,m])=>{
   registry=r;profiles=p.profiles;
   const laserTags=new Set(Object.entries(r.maps?.[replay.map.sha256]?.tags||{}).filter(([,id])=>id.startsWith('spartan-laser')).map(([tag])=>Number(tag)));
   const plasmaPistolTags=Object.entries(r.maps?.[replay.map.sha256]?.tags||{}).filter(([,id])=>id==='plasma-pistol').map(([tag])=>Number(tag));
   const sentinelTags=Object.entries(r.maps?.[replay.map.sha256]?.tags||{}).filter(([,id])=>id==='sentinel-gun').map(([tag])=>Number(tag));
   sentinelTimeline=window.HaloSentinelInputState.create(replay,sentinelTags,undefined,m.sentinelSpew);
   laserTimeline=window.HaloSpartanLaserState.create(replay.shots,replay.tracks,laserTags,replay.playerInputFrames);
   plasmaPistolTimeline=window.HaloPlasmaPistolState.create(replay,plasmaPistolTags);
   const modes=new Map(profiles.map(profile=>[profile.id,profile.ammoMode||'magazine']));
   weaponAmmoModes=Object.fromEntries(Object.entries(r.maps?.[replay.map.sha256]?.tags||{}).map(([tag,id])=>[tag,modes.get(id)||'magazine']));
   stowAnchors=m.stowAnchors?.[replay.map.sha256]||{};actionMetadata=m;buildActions();
  }).catch(e=>error=e.message);
  let shieldModule=null;
  const shieldsReady=import('./slice/shield-state.js').then(m=>{shieldModule=m;shieldTimeline=m.createShieldTimeline(replay);}).catch(e=>error=e.message);
  const at=(rows,clock,order)=>{let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>1,k=rows[m].key;if(k[0]<clock||k[0]===clock&&k[1]<=order)lo=m+1;else hi=m;}return rows[lo-1];};
  const inventoryCache=new WeakMap();
  function mapProfiles(){
   if(mapProfilesCache?.profiles===profiles&&mapProfilesCache.registry===registry&&mapProfilesCache.assets===viewfinderAssets&&mapProfilesCache.status===viewfinderAssetsStatus)return mapProfilesCache.value;
   const tags=Object.entries(registry.maps?.[replay.map.sha256]?.tags||{});
   const value=profiles.map(p=>{
    const tag=tags.find(([,id])=>id===p.id)?.[0],authored=tag&&viewfinderAssets?.weapons?.[tag];
    if(authored?.file)return {...p,assets:{...p.assets,firstPerson:authored.file},viewfinderAssetStatus:authored.status};
    return {...p,viewfinderAssetStatus:tag?(authored?.status||(viewfinderAssetsStatus==='ready'?'map-model-unavailable':viewfinderAssetsStatus)):'no-map-weapon-tag'};
   });
   mapProfilesCache={profiles,registry,assets:viewfinderAssets,status:viewfinderAssetsStatus,value};return value;
  }
  let carriedModule=null,graphEntryModule=null,equipmentStateModule=null;
  import('./slice/carried-slots.mjs').then(m=>{carriedModule=m;hooks.invalidate?.();}).catch(e=>console.error('Carried slot timeline unavailable',e));
  // Recorded unit camouflage (active_camouflage weapon import, weapon handler 18036177C 0x90).
  // Shot dings between replicated coating rows (equipment-state.js camoDingTimeline): the recorder's own shots come
  // from the fire simulation, so rebuild with it.
  function syncCamoDings(){if(equipmentStateModule?.attachCamoDings&&replay?.equipment)equipmentStateModule.attachCamoDings(replay.equipment,equipmentStateModule.camoDingTimeline(replay,recorderFire,typeof actions==='undefined'?null:actions));}
  import('./slice/equipment-state.js').then(m=>{equipmentStateModule=m;syncCamoDings();hooks.invalidate?.();}).catch(e=>console.error('Recorded camouflage unavailable',e));
  import('./slice/native-graph-entry.mjs').then(m=>{graphEntryModule=m;hooks.invalidate?.();}).catch(e=>console.error('Native graph entry lookup unavailable',e));
  // Per-hand dual-wield actions (slice/native-dual-hand-actions.js). Default on;
  // HaloPrototype.nativeDualWield=false keeps both hand slots on their dual idle.
  const nativeDualWield=()=>window.HaloPrototype?.nativeDualWield!==false;
  let dualHandModule=null,dualHandActions=null,dualHandSource=null;
  import('./slice/native-dual-hand-actions.js').then(m=>{dualHandModule=m;dualClipCache.clear();hooks.invalidate?.();}).catch(e=>console.error('Dual hand actions unavailable',e));
  function dualHandWindow(trackId,clock,order){
   if(!nativeDualWield()||!dualHandModule||!actions)return null;
   try{
    if(dualHandSource!==actions){dualHandActions=dualHandModule.createDualHandActions(replay,actions,{tags:registry?.maps?.[replay.map.sha256]?.tags||{}});dualHandSource=actions;}
    return {status:'resolved',hands:dualHandActions.window(trackId,clock,order)};
   }catch(e){console.error('Dual hand actions failed',e);return {status:'failed',reason:e.message};}
  }
  // First-person dual clips per weapon tag from the map's weapon-state.json graphs.
  const dualClipCache=new Map();
  function firstPersonDualClips(tagIndex,representation){
   const assets=hooks.weaponStateAssets?.()??null,key=tagIndex+':'+representation;let entry=dualClipCache.get(key);
   // The lookup reads static map tags; a scene upgrade briefly reloads weapon-state.json,
   // so keep the result already resolved for this map rather than leaving dual mode.
   if(!assets&&entry?.value?.status==='resolved'&&entry.mapSha256===replay.map.sha256)return entry.value;
   if(!graphEntryModule||!assets||!Number.isInteger(tagIndex))return {status:assets?'lookup-loading':'weapon-state-unavailable'};
   if(!entry||entry.assets!==assets){entry={assets,mapSha256:assets.sourceMapHash,value:graphEntryModule.firstPersonDualClips(assets,tagIndex,representation,undefined,dualHandModule?.DUAL_HAND_LABELS??[])};dualClipCache.set(key,entry);}
   return entry.value;
  }
  const carriedCache=new WeakMap();
  // The recorder's own weapon follows the engine's hand timeline (recorder-fire-simulation.js inventoryFor:
  // the film's row shows a switched weapon about 8 ticks before halo3.dll draws it); other players' rows are
  // the film's.
  const handRows=t=>hooks.recorderFire?.inventoryFor?.(t.id)??t.inventory??[];
  // Host-drawn tiles (preview.js nativeTileViewList): the tile player's zoom at this tick, the accepted native state when
  // there is one, else the playback timeline (the main view's rule in compose); null without a track or a zoomable weapon.
  // The main view's gates apply per tile (compose: zoomSupported, nativeViewZoom): a dead player has no zoom (death camera, no
  // first-person pass), and a seated player has no weapon zoom (the view control alone). Without them a tile kept a zoomed
  // field of view through the death camera and in vehicle seats (user 11-24: players shown zoomed when they are not).
  const tileZoom=(playerId,clock,order,actorSamples,deadTracks)=>{
   try{
    const key=[clock,order],cmp=(a,b)=>a[0]-b[0]||a[1]-b[1];
    // The player's controlled life, not the first track in film order: a dead body keeps its track (slot -1) for a while after
    // the respawn, and it comes first. Reading the zoom from it left the tile unzoomed with its gun drawn under the scope the
    // tile's HUD (composed from the living track) showed (in app 11-27, Shrine 2800: 12 of 16 players had a body track alive).
    let track=null;for(const t of replay.tracks)if(t.playerId===playerId&&cmp(key,t.start)>=0&&(!t.end||cmp(key,t.end)<0)&&(!track||(t.slot>=0)!==(track.slot>=0)?t.slot>=0||!track:cmp(t.start,track.start)>0))track=t;
    if(!track){tileHudKeys.set(playerId,null);return null;}
    if(deadTracks?.includes(track.id)){tileHudKeys.set(playerId,track.id+":dead");return null;}
    // The recorded view zoom (the native render gate: a zoomed view draws no first-person pass) rides along as `view`.
    const view=zoomControls?.sample(track,clock,order)??null;
    const inv=at(handRows(track),clock,order),weapon=inv?.weapons?.[inv.primary],definition=zoomDefinitions?.maps?.[replay.map.sha256]?.weapons?.[weapon?.tagIndex];
    tileHudKeys.set(playerId,track.id+":"+(weapon?.tagIndex??-1));
    if(!weapon||!definition||!(definition.levels>0)||actorSamples?.[track.id]?.vehicleSeat)return view?{view}:null;
    const accepted=acceptedZoom?.sample(track,clock,order,weapon.tagIndex);
    if(accepted)return {kind:'native',...accepted,definition,view};
    const playback=playbackZoom?.sample(track,clock,order,definition,weapon.tagIndex);
    return playback?{kind:'playback',...playback,definition,view}:view?{view}:null;
   }catch{return null;}
  };
  function carriedTimeline(t){
   if(!carriedModule)return [];
   const carriedRows=handRows(t);if(carriedCache.get(t)?.rows!==carriedRows)carriedCache.delete(t);
   if(!carriedCache.has(t))carriedCache.set(t,Object.assign(carriedModule.createCarriedTimeline(carriedRows).map(row=>({...row,slots:row.slots.map(slot=>{
    const anchor=stowAnchors[slot.tagIndex],profileId=registry.maps[replay.map.sha256]?.tags[slot.tagIndex]??anchor?.profileId;
    const profile=profiles.find(p=>p.id===profileId),namespace=profile?.hud?.weaponWidget?.split('/')[0];
    return {...slot,...anchor,profileId,backpackWidget:namespace?namespace+'/backpack/scematic':null};
   })})),{rows:carriedRows}));
   return carriedCache.get(t);
  }
  function inventoryTimeline(t){
   const handInventory=handRows(t);if(inventoryCache.get(t)?.rows===handInventory)return inventoryCache.get(t);
   const states=[],shots=[];let previous=null,since=t.start,equipped=false,prior=null,previousSecondary=null,secondarySince=t.start;
   for(const row of handInventory){
    const w=row.weapons?.[row.primary],identity=row.primary+':'+w?.tagIndex,id=registry.maps[replay.map.sha256]?.tags[w?.tagIndex]??null;
    if(identity!==previous){since=row.key;equipped=previous!==null;previous=identity;}
    // Secondary hand slot (unit+0x263): its weapon is the left-hand weapon when dual wielding.
    const second=Number.isInteger(row.secondary)&&row.secondary>=0?row.weapons?.[row.secondary]:null;
    const secondaryIdentity=row.secondary+':'+second?.tagIndex;if(secondaryIdentity!==previousSecondary){secondarySince=row.key;previousSecondary=secondaryIdentity;}
    states.push({key:row.key,id,since,equipped,weaponTagIndex:w?.tagIndex??null,weaponSlot:row.primary??null,loaded:w?.loaded??null,reserve:w?.reserve??null,age:w?.age??null,batteryPercent:w?.batteryPercent??null,variant:w?.variant??null,nativeFlags:w?.flags??null,nativeSet:row.set??null,nativeSecondary:row.secondary??null,
     secondarySince,secondaryWeaponTagIndex:second?.tagIndex??null,secondaryId:second?registry.maps[replay.map.sha256]?.tags[second.tagIndex]??null:null,secondaryLoaded:second?.loaded??null,secondaryReserve:second?.reserve??null,secondaryBatteryPercent:second?.batteryPercent??null,secondaryAge:second?.age??null});
    const old=prior?.weapons?.[prior.primary];
    if(profiles.find(p=>p.id===id)?.fireFromInventory&&row.primary===prior?.primary&&w?.tagIndex===old?.tagIndex&&Number.isFinite(w?.loaded)&&Number.isFinite(old?.loaded)&&w.loaded<old.loaded)shots.push({key:row.key,clock:row.key[0],order:row.key[1],lifetime:t.lifetime,weaponTagIndex:w.tagIndex,inventoryDerived:true,rounds:old.loaded-w.loaded});
    prior=row;
   }
   const result={states,shots,shotKeys:shots.map(s=>s.key),rows:handInventory};inventoryCache.set(t,result);return result;
  }
  // Identity of the sources behind weaponPowerHistory: a consumer's per-tick memo stays valid while it is unchanged.
  const historyTokens=new WeakMap();let historyTokenCount=0;
  const historyToken=o=>{if(!o)return 0;let token=historyTokens.get(o);if(!token)historyTokens.set(o,token=++historyTokenCount);return token;};
  // A held weapon's age at `tick`: the recorder prediction where it resolves, else the replicated row.
  function weaponAgeAt(t,slot,tag,tick){
   const native=recorderFire?.weaponInputsAt?.(t.id,slot,tick,tag);if(Number.isFinite(native?.age))return native.age;
   const s=at(inventoryTimeline(t).states,tick,Infinity);
   if(s?.weaponSlot===slot&&s.weaponTagIndex===tag)return s.age;
   if(s?.nativeSecondary===slot&&s.secondaryWeaponTagIndex===tag)return s.secondaryAge;
   return null;
  }
  // Recorded unit coating amount at `tick` (0 for a live unit without a row yet; null when unknown).
  function unitCamoAt(t,tick){
   if(!equipmentStateModule)return null;
   const recorded=equipmentStateModule.recordedCamoAt(replay.equipment,t,tick,Infinity);if(recorded)return recorded.amount;
   return (replay.equipment?.units||[]).some(u=>u.datum===t.datum&&u.start[0]<=tick&&(!u.end||u.end[0]>tick))?0:null;
  }
  function update(clock,order,selectedState,samplingOptions={},overlays={}){
   syncNativeAccessors();syncAcceptedState();syncHeatState();syncRecorderFire();syncActions();syncFilmExecutor();
   const requestAt=performance.now();
   const requestId=frameTrace.nextRequestId++;
   frameTrace.record('requested',{requestId,clock,order:Number.isFinite(order)?order:null,activeFrameId:activePacket?.frameTraceId??null,activeClock:activePacket?.clock??null});
   const presentation=window.HaloAnimatedPresentation={enabled,requestedClock:clock,presentedClock:null,retained:false,visible:false,pending:null};
   samplingOptions={...samplingOptions,interpolateAim:true};
   last=[clock,order,selectedState,samplingOptions,overlays];stage.classList.toggle('animated-mode',enabled);if(!enabled){if(iframe)iframe.hidden=true;note.hidden=true;return;}
   recordedStatePending=null;
   // Two-phase start (12-14): the 3D view's startup needs the map, the weapon profiles and the scene address, but the first
   // composed frame only late (slice/preview.js, HaloEmbedFrame). It is released here, as soon as the profiles are read,
   // so its HUD and asset loads run next to the first compose. HaloPrototype.embedTwoPhase=false (host: MCC_TWO_PHASE=0)
   // releases it with the first frame as before.
   if(!iframe&&!window.HaloAnimatedInput&&registry&&profiles&&!error&&window.HaloEmbedEarly&&window.HaloPrototype?.embedTwoPhase!==false&&window.HaloEmbedTwoPhase!==false){
    window.HaloAnimatedInput={map,frame:null,visuals:hooks.visuals?.()??null,profile:null,profiles:mapProfiles(),profileTags:registry.maps?.[replay.map.sha256]?.tags??{},prepareCameraResources:hooks.prepareCameraResources};
    window.HaloEmbedStarted=()=>{if(enabled&&last)update(...last);};
    window.HaloEmbedEarly.contentWindow?.embedGo?.();
   }
   const followSource=followCameraProvider?.()??null;
   const followMode=followSource?.freecam?'freecam':followSource?.thirdPerson?'third':followSource?'follow':null;
   const selectedNow=hooks.selectedPlayer?.();
   const nextKey=JSON.stringify([window.HaloFramePipeline?.epoch??0,hooks.selectedPlayer?.(),hooks.detailedPlayers?.(),hooks.firstPersonFovHorizontal?.(),!!hooks.playing?.(),!!orbitCameraProvider,followMode,hooks.visuals?.()?.revision,hooks.visuals?.()?.url,window.HaloPresentation?.revision]);
   if(activeKey!==nextKey){transportReady=false;if(preparingRequest&&!preparingRequest.filmWide&&!preparingRequest.nonBlocking&&!preparingRequest.cancelled){preparingRequest.cancelled=true;iframe?.contentWindow?.slicePreview?.cancelPreparation?.();}}
   const live=iframe?.contentWindow?.slicePreview;
   if(activePacket&&activeKey===nextKey&&clock>=activePacket.clock&&!error&&!live?.error&&(live?.pending||activePacket.playerModels!==false&&preparationPromise&&!preparingRequest?.nonBlocking)){
    // P-8: a nonblocking window preparation (corpse-ahead bake) never gates a
    // frame; retry renderer-side holds as soon as the renderer reports ready.
    let retriedHeld=false;
    // Each completed corpse can refresh the renderer before the rest of an
    // ahead batch finishes. Recheck the held frame's exact body readiness then,
    // without waiting for unrelated deaths in that batch or weakening its gate.
    if(retryRequested&&live?.pending&&(!preparationPromise||preparingRequest?.background||preparingRequest?.nonBlocking&&['scene-materials','scene-exposure','effect-resources','body-preparation'].includes(live.pending.reason))){retryRequested=false;try{presentReplayFrame(live,activePacket);retriedHeld=true;}catch(e){frameTrace.record('submission-error',{clock:activePacket.clock,error:e.message,path:'hold-retry'});error='Animation renderer: '+e.message;window.HaloAnimatedErrorStack=e.stack;iframe.hidden=true;note.textContent=error;return;}}
    const failure=visualSourceFailure(live);
    const preparing=automaticPreparation(live,activePacket,!!activePacket.visuals?.pending||!!failure);
    loading=!!live.pending||preparing;
    const visualsPending=!!activePacket.visuals?.pending||live.pending?.reason==='scene-materials';
    const retain=!failure&&canHoldPresentedView(live,activePacket)&&(
     visualsPending||['body-physics','body-preparation','scene-exposure','effect-resources'].includes(live.pending?.reason));
    if(retain){iframe.hidden=false;iframe.style.visibility='visible';if(visualsPending)note.textContent='Preparing MCC visuals; holding current frame';}
    else if(visualsPending||live.pending)iframe.style.visibility='hidden';
    if(preparing&&preparingRequest?.filmWide&&!visualsPending){note.textContent=preparationStatus.textContent;note.hidden=false;}
    if(!loading&&!failure){transportReady=true;iframe.style.visibility='visible';note.textContent=activePacket.followCamera?.freecam?'Freecam':activePacket.mode==='death'?'Death camera':orbitCameraProvider?'3D orbit - Detailed player models':followCameraProvider?'Follow Camera':'First Person';}
    // Async draw completion continues to use activePacket. Do not replace its
    // frame token, exposure target or corpse preparation with a moving target.
    handoff.coalesced++;Object.assign(handoff,{requestedClock:clock,activeClock:activePacket.clock,presentedClock:live.state?.clock,pending:live.pending?.reason??null});
    frameTrace.record('coalesced',{requestId,clock,activeFrameId:activePacket.frameTraceId??null,activeClock:activePacket.clock,rendererCompleteClock:live.state?.clock??null,pending:live.pending?.reason??null,retained:retain,visible:!iframe.hidden&&iframe.style.visibility!=='hidden'});
    Object.assign(presentation,{presentedClock:live.state?.clock??null,pending:live.pending??null,retained:retain,loading,visible:!iframe.hidden&&iframe.style.visibility!=='hidden',visualsError:failure});
    // A released hold may have presented an older packet. Keep the next draw
    // requested, including a deferred request for the newer coalesced clock.
    if(!loading){hooks.invalidate?.();if(retriedHeld&&live.state?.clock!==clock)requestAnimationFrame(()=>hooks.invalidate?.());}
    return;
   }
   loading=false;
   // One player's frame packet at this clock. tile: another player's first-person view for a
   // multi-view tile (multi-view.js); it touches no control and takes no orbit or follow camera.
   const compose=(playerId,selectedState,tile)=>{
   let reason=error,waitingRecordedState=false;
   const sampledFrame=window.HaloPlayback.createFrame(replay,clock,{...samplingOptions,order});
   let focus=sampledFrame.focus(playerId,selectedState);
   if(!tile&&(orbitCameraProvider||followSource?.freecam)&&!focus?.sample?.position)focus=replay.players.map(p=>sampledFrame.focus(p.identifier)).find(a=>a?.sample?.position);
   selectedState=focus?.sample;
   const death=focus?.mode==='death',track=focus?.track,inv=track?at(handRows(track),clock,order):null,replicatedWeapon=inv?.weapons?.[inv.primary];
   // Recorder: presented rounds are the local prediction (shadow hold 0x180363350), not the echo.
   const predictedAmmo=track&&replicatedWeapon&&recorderFire?.resolves?.(track.id,replicatedWeapon.tagIndex)?recorderFire.ammoAt(track.id,inv.primary,clock):null;
   // Battery: predicted age (per-round age 0x180364C44, charged drain 0x180360690) under the same hold.
   const weapon=predictedAmmo?{...replicatedWeapon,loaded:predictedAmmo.loaded,reserve:predictedAmmo.reserve,...(predictedAmmo.age!=null?{age:predictedAmmo.age,batteryPercent:predictedAmmo.batteryPercent}:{})}:replicatedWeapon;
   // Trigger 0 charge (primary_charged 0x180364FB0) from the recorder's simulated trigger state.
   const nativeCharge=predictedAmmo?recorderFire.triggerAt?.(track.id,inv.primary,clock)??null:null;
   const id=registry?.maps?.[replay.map.sha256]?.tags?.[weapon?.tagIndex],weaponProfile=profiles?.find(p=>p.id===id),profile=weaponProfile||profiles?.[0];
   if(!reason&&!registry)reason='Loading animation profiles...';
   else if(!reason&&replay.inventoryVersion!==1)reason='Reopen this recording to decode inventory for animated playback.';
   // A sparse position stream is not a weapon switch or a death. Keep the last
   // recorded position within this live track; do not flash back to orbit.
   else if(!reason&&(!selectedState?.position||!selectedState?.aim||selectedState.status==='saturated coordinate')){waitingRecordedState=true;reason=!recordedPlayerIds.has(selectedNow)?'Recorded viewpoint unavailable for this player.':orbitCameraProvider||followSource?.freecam?'Detailed player models: waiting for recorded player state.':'Selected player: waiting for recorded position and aim.';}
   else if(!reason&&!profile)reason='Animated player assets unavailable.';
   else if(!reason&&!viewfinderAssetsReady)reason='Loading map-authored weapon assets...';
   if(reason)return {reason,waitingRecordedState};
   const bodyTrack=focus.bodyTrack;
   const actors=[focus];
   for(const p of replay.players)if(p.identifier!==track.playerId){const actor=sampledFrame.focus(p.identifier);if(actor?.sample?.position)actors.push(actor);}
   // Corpses of earlier lives persist until their recorded entity deletion,
   // after the player has respawned (native keeps the dead biped object).
   for(const corpse of sampledFrame.corpses(new Set(actors.map(a=>a.bodyTrack.lifetime))))actors.push(corpse);
   const tracks=[],actorSamples={},deadTracks=[],actorWeapons={},supported=[];
   actorIds.clear();
   for(const actor of actors){const t=actor.bodyTrack;tracks.push(t);actorSamples[t.id]=actor.sample;if(actor.mode==='death')deadTracks.push(t.id);actorWeapons[t.id]=at(inventoryTimeline(t).states,clock,order)||{id:null,since:t.start,equipped:false,loaded:null,reserve:null};if(actorWeapons[t.id].id&&!actorIds.has(t.id))supported.push(t.id);actorIds.add(t.id);
    const predicted=recorderFire?.resolves?.(t.id,actorWeapons[t.id].weaponTagIndex)?recorderFire.ammoAt(t.id,actorWeapons[t.id].weaponSlot,clock):null;if(predicted)actorWeapons[t.id]={...actorWeapons[t.id],loaded:predicted.loaded,reserve:predicted.reserve,ammoSource:predicted.source,reloading:predicted.reloading};}
   const frame={pipeline:window.HaloFramePipeline?{...window.HaloFramePipeline}:null,effectTime:clock/replay.rate.value,weaponSupported:!!weaponProfile,mode:focus.mode,deathKey:focus.deathKey,visuals:hooks.visuals?.()??null,weaponProfile:profile,start:0,end:replay.lastClock,duration:replay.lastClock/60,focusTrack:bodyTrack.id,focusSample:selectedState,samplingOptions,tracks,actorSamples,deadTracks,
    shots:shotWindow.sample(clock,order,180),events:eventWindow.sample(clock,order,180),
    ammo:{capacity:profile.capacity,mode:profile.ammoMode||'magazine',infiniteReserve:['reserve','bottomless'].includes(replay.gameVariant?.baseInfiniteAmmo),samples:[{clock,loaded:profile.ammoMode==='battery'||profile.ammoMode==='none'?weapon?.batteryPercent??null:weaponProfile?weapon?.loaded??null:null,reserve:profile.ammoMode==='battery'?null:weaponProfile?weapon?.reserve??null:null,reloading:weaponProfile?predictedAmmo?.reloading??null:null}]},grenades:inv?.grenades?[{clock,counts:inv.grenades,selected:recordedGrenadeSelection(replay,track.playerId,clock,order)}]:[],clock,order,supported};
   frame.nativeDevices=nativeAccessors?{tick:clock,assets:nativeDeviceSource,placements:nativeAccessors.devicePlacements(),states:nativeAccessors.sampleDevices(clock,order)}:null;
   frame.weaponHeat=weapon?.tagIndex!=null?heatState?.heatAt(track.lifetime,weapon.tagIndex,clock,inv.primary)??null:null;
   frame.weaponLightingInputs={};frame.weaponPowerHistory={};
   for(const actor of actors){const t=actor.bodyTrack,s=actorWeapons[t.id],inputs={},history={};
    // Held weapons are item state 1. Equip 1803AFBE8 starts the turn-on countdown at the
    // native swap (forced remote switch: the replicated tick; recorder: put-away end); the
    // track's first weapon is the empty-handed equip 1803DFBE4, which skips it.
    // Coating state (unit state 27) is zeroed with the unit and replicated only on change or late in a
    // life (Construct 93aa65da: first rows 168..6749 ticks after the unit starts), so a live recorded
    // unit with no row yet is uncamouflaged.
    const live=u=>u.datum===t.datum&&(u.start[0]<clock||u.start[0]===clock&&u.start[1]<=order)&&(!u.end||u.end[0]>clock||u.end[0]===clock&&u.end[1]>order);
    const camo=equipmentStateModule?equipmentStateModule.recordedCamoAt(replay.equipment,t,clock,order)?.amount??((replay.equipment?.units||[]).some(live)?0:null):null;
    for(const [slot,tag,id,since,equipped,age]of [[s?.weaponSlot,s?.weaponTagIndex,s?.id,s?.since,s?.equipped,s?.age],[s?.nativeSecondary,s?.secondaryWeaponTagIndex,s?.secondaryId,s?.secondarySince,true,s?.secondaryAge]]){
     if(!Number.isInteger(slot)||slot<0||!Number.isInteger(tag))continue;
     const native=recorderFire?.weaponInputsAt?.(t.id,slot,clock,tag),heat=native?.heat??heatState?.heatAt(t.lifetime,tag,clock,slot)?.heat??null;
     const swap=since&&(actions?.tracks?.get(t.id)?.switches||[]).find(w=>w.to===id&&(w.swap[0]>since[0]||w.swap[0]===since[0]&&w.swap[1]>=since[1]))?.swap;
     // loaded: the held primary's rounds in the magazine (the inventory row / recorder prediction) for the primary_ammunition import.
     inputs[slot]={...native,heat,loaded:slot===s?.weaponSlot&&Number.isFinite(s?.loaded)?s.loaded:null,weaponTagIndex:tag,weaponSlot:slot,itemState:'held',equipTick:swap?.[0]??since?.[0]??null,instantEquip:!swap&&equipped===false,age:native?.age??age??null,
      ...(Number.isFinite(native?.active_camouflage)||camo===null?{}:{active_camouflage:camo})};
     // Age and coating at any tick of this hold: attachment effect runs (slice/native-attachment-effects.js).
     history[slot]={weaponTagIndex:tag,since:since?.[0]??null,revision:historyToken(recorderFire)+':'+historyToken(equipmentStateModule),ageAt:tick=>weaponAgeAt(t,slot,tag,tick),camoAt:tick=>unitCamoAt(t,tick)};
    }
    frame.weaponLightingInputs[t.id]=inputs;frame.weaponPowerHistory[t.id]=history;
   }
   frame.firstPersonFovHorizontal=hooks.firstPersonFovHorizontal?.();
   frame.vehicleFovHorizontal=hooks.vehicleFovHorizontal?.()??null;
   frame.laserCharge=profile.id.startsWith('spartan-laser')&&weapon?.tagIndex!=null?laserTimeline.sample(track.lifetime,weapon.tagIndex,clock,profile.chargeSeconds||2.5,order):null;
   frame.plasmaPistolCharge=profile.id==='plasma-pistol'&&weapon?.tagIndex!=null?plasmaPistolTimeline?.sample(track.lifetime,weapon.tagIndex,clock,order)??null:null;
   // Recorder: the simulated trigger state replaces the request-span reconstructions.
   frame.nativeTriggerCharge=nativeCharge;
   if(nativeCharge&&profile.id.startsWith('spartan-laser'))frame.laserCharge={phase:nativeCharge.phase,fraction:nativeCharge.fraction,provenance:nativeCharge.source};
   if(nativeCharge&&profile.id==='plasma-pistol')frame.plasmaPistolCharge={phase:nativeCharge.phase,fraction:nativeCharge.fraction,estimatedFraction:nativeCharge.fraction,provenance:nativeCharge.source,acceptedFireKnown:true,graphStateKnown:false};
   frame.followCamera=tile?null:followSource;
   frame.orbitCamera=tile?null:orbitCameraProvider?.()??null;
   const zoomDefinition=zoomDefinitions?.maps?.[replay.map.sha256]?.weapons?.[weapon?.tagIndex];
   const zoomSupported=!death&&!selectedState.vehicleSeat&&!frame.orbitCamera&&!frame.followCamera&&!!weaponProfile&&zoomDefinition?.levels>0;
   frame.nativeViewZoom=!death&&!frame.followCamera?zoomControls?.sample(track,clock,order)??null:null;
   if(zoomModule&&acceptedZoomSource!==replay.nativeZoomStates){
    acceptedZoomSource=replay.nativeZoomStates;acceptedZoom=null;
    try{acceptedZoom=zoomModule.createAcceptedZoomTimeline(replay);}catch(e){console.error('Invalid native zoom states',e);}
   }
   const acceptedScope=zoomSupported?acceptedZoom?.sample(track,clock,order,weapon.tagIndex):null;
   frame.nativeZoom=acceptedScope?{...acceptedScope,definition:zoomDefinition}:null;
   if((!playbackZoom||playbackZoomActions!==actions)&&playbackZoomModule&&zoomControls&&actions){playbackZoom=playbackZoomModule.createPlaybackZoomTimeline(replay,zoomControls,actions);playbackZoomActions=actions;}
   frame.playbackZoom=zoomSupported&&!acceptedScope?playbackZoom?.sample(track,clock,order,zoomDefinition,weapon.tagIndex)??null:null;
   const zoomIdentity=[track.id,track.lifetime,weapon?.tagIndex].join(':');
   if(!tile)syncScopeControl(zoomSupported,zoomDefinition?.levels??0,zoomIdentity);
   const scopeChoice=zoomSupported&&!tile?scopeReview?.value:'recorded';
   if(scopeChoice&&scopeChoice!=='recorded'){
    const level=scopeChoice==='level2'?1:scopeChoice==='level1'?0:-1;
    frame.zoom={active:level>=0,level:level+1,source:'inspection',supported:true};
    frame.nativeZoom={definition:zoomDefinition,level,provenance:'review-control'};
    frame.playbackZoom=null;
    frame.nativeViewZoom={level,provenance:'review-control'};
   }
   frame.scoreboard=window.HaloScoreboard.sample(replay,clock,order);
   // The respawn trigger (halo3.dll 1800FF5FC) is enabled for followed players although
   // player flags +4 bits 0/0x2000 and the theater director check stay untraced:
   // the film-matched native frame Icebox tick 7214 (film clock 7208) shows the Players
   // board open during the death camera (user decision 2026-10-26).
   frame.nativeScoreboard=window.HaloNativeScoreboard.sample(replay,clock,order,
    focus?.track?.playerId?{playerId:focus.track.playerId,dead:focus.mode==='death',deathStart:focus.deathKey??null,cameraMode:frame.orbitCamera?'orbit':frame.followCamera?'follow':focus.mode==='death'?'death':'first',allowUnresolvedRespawnConditions:true}:null);
   // c_camera_list_datasource (tag_test vtable 141285370): name = player +0xD0 (140999AB0),
   // team_color = player +0xF0 / base_color = player +0x79 = appearance color 0 (1409997B0).
   {const p=(replay.players||[]).find(q=>q.identifier===focus?.track?.playerId);
    const look=(focus?.track?.appearance||[]).filter(s=>Array.isArray(s.key)&&(s.key[0]<clock||s.key[0]===clock&&s.key[1]<=order)).at(-1);
    frame.observerNameplate=p?{name:p.gamertag,team:Number.isInteger(focus.track.team)?focus.track.team:-1,colorIndex:Number.isInteger(look?.channels?.[0])?look.channels[0]-1:null,teamsEnabled:replay.gameVariant?.teamsEnabled===true}:null;}
   frame.actorWeapons=actorWeapons;
   {const s=actorWeapons[bodyTrack.id];
    if(Number.isInteger(s?.weaponSlot)&&s.weaponSlot>=0&&Number.isInteger(s?.nativeSecondary)&&s.nativeSecondary>=0){
     const representation=at(bodyTrack.appearance||[],clock,order)?.model===1?1:0;
     // Left-hand CHUD (weapon armed state "left hand"): the secondary weapon's profile HUD and ammo.
     const lp=profiles?.find(p=>p.id===s.secondaryId),battery=lp?.ammoMode==='battery';
     const leftAmmo=lp?{capacity:lp.capacity,mode:lp.ammoMode||'magazine',infiniteReserve:['reserve','bottomless'].includes(replay.gameVariant?.baseInfiniteAmmo),loaded:battery?s.secondaryBatteryPercent:s.secondaryLoaded,reserve:battery?null:s.secondaryReserve}:null;
     frame.firstPersonDual={representation,right:{profileId:s.id,tagIndex:s.weaponTagIndex,...firstPersonDualClips(s.weaponTagIndex,representation)},left:{profileId:s.secondaryId,tagIndex:s.secondaryWeaponTagIndex,hud:lp?.hud??null,name:lp?.name??null,ammo:leftAmmo,...firstPersonDualClips(s.secondaryWeaponTagIndex,representation)},
      handActions:dualHandWindow(bodyTrack.id,clock,order)};
    }else frame.firstPersonDual=null;}
   frame.actorCarried=Object.fromEntries(tracks.map(t=>[t.id,at(carriedTimeline(t),clock,order)||null]));
   frame.playerModels=hooks.detailedPlayers?.()!==false;
   frame.preparationRequired=true;
   frame.beanFun=hooks.beanFun?.()||{};
   frame.nativePoseIdentity=nativePoseIdentity;
   if(nativeCharacterModule&&nativeCharacterSource!==replay.nativeCharacterChannels){nativeCharacterSource=replay.nativeCharacterChannels;nativeCharacterTimeline=nativeCharacterModule.createNativeCharacterChannelTimeline(replay);deathDescriptorsCache=null;}
   frame.nativeCharacterChannels=Object.fromEntries(tracks.map(t=>[t.id,nativeCharacterTimeline?.sample(t,clock,order)??null]));
   frame.equipment=replay.equipment??null;frame.rate=replay.rate;
   frame.coatingInputs=hooks.coatingInputs?.(clock,order,tracks)??null;
   frame.shieldAccumulators=Object.fromEntries(tracks.map(t=>[t.id,shieldTimeline?.sample(t,clock,order)??null]));
   frame.shieldInputs=Object.fromEntries(tracks.map(t=>[t.id,shieldModule?.shieldRenderInput(frame.shieldAccumulators[t.id],t,clock,order,frame.effectTime)??null]));
   // Equipment can extend these inputs by track ID. An audited native upload
   // can replace the reconstruction through the same hook.
   const shieldOverrides=hooks.shieldInputs?.(clock,order,tracks,frame.shieldInputs);
   if(shieldOverrides)for(const [id,input]of Object.entries(shieldOverrides))frame.shieldInputs[id]=input===null?null:{...frame.shieldInputs[id],...input};
   frame.deaths=Object.fromEntries(actors.filter(a=>a.mode==='death').map(a=>{
    const boundary=a.deathKey||a.track.end,before=window.HaloPlayback.sampleTrack(a.track,boundary[0],{...samplingOptions,order:boundary[1]-1});
    const earlier=window.HaloPlayback.sampleTrack(a.track,Math.max(a.track.start[0],boundary[0]-3),samplingOptions);
    const velocity=before?.position&&earlier?.position?before.position.map((p,i)=>(p-earlier.position[i])*20):[0,0,0];
    const equipment=at(inventoryTimeline(a.track).states,boundary[0],boundary[1]-1);
    const killer=nativeDeathKiller(a.track,boundary);
    return [a.bodyTrack.id,{key:boundary,track:a.track,sample:before||a.sample,velocity,weaponId:equipment?.id,action:actions?.sample(a.track.id,boundary[0],boundary[1]-1)?.action??null,nativeCharacterChannel:nativeCharacterTimeline?.sample(a.track,boundary[0],boundary[1]-1)??null,
     killer,killerPosition:killer.lifetime!=null?deathKillerPosition(killer.lifetime,clock,order,samplingOptions):null}];
   }));
   frame.actions=Object.fromEntries(tracks.map(t=>[t.id,actions?.sample(t.id,clock,order)?.action??null]));
   // Ordered hand-to-world bridge for grenade rendering. Projectiles keep their
   // own recorded creation keys; this never shifts a body or trail in time.
   if(actions?.all!==throwSource){throwSource=actions?.all;throwWindow=throwSource?window.HaloFrameWindows.createThrowWindow(throwSource):null;}
   frame.throwReleases=throwWindow?.sample(actorIds,clock,order)||[];
   // Automatic AR fire is absent from decoded weapon_fire events in our samples.
   // A magazine decrement provides an animation pulse, not a decoded bullet path.
   for(const t of tracks){const {shots,shotKeys}=inventoryTimeline(t);for(let i=window.HaloPlayback.lastIndex(shotKeys,clock,order);i>=0&&shots[i].clock>=clock-180;i--)if(!recorderFire?.resolves?.(t.id,shots[i].weaponTagIndex))frame.shots.push(shots[i]);
    // Recorder barrel-loop fires (0x180366858) replace the delayed replicated-decrement pulses.
    if(recorderFire?.tracks?.has(t.id)){const {shots:fired,keys}=recorderShots(t.id);for(let i=window.HaloPlayback.lastIndex(keys,clock,order);i>=0&&fired[i].clock>=clock-180;i--)frame.shots.push(fired[i]);}}
   frame.shots.sort((a,b)=>a.clock-b.clock||a.order-b.order);
   // The recorder's own shots and the map's weapon-state.json give those shots their native
   // projectile origin in the slice (slice/native-projectile-origin.js).
   frame.recorderFire=recorderFire;frame.weaponState=hooks.weaponStateAssets?.()??null;
   frame.events=frame.events.map(e=>{if(e.name!=='weapon_reload')return e;const t=tracks.find(t=>t.datum===e.participants[0]?.datum&&e.clock>=t.start[0]&&e.clock<=(t.end?.[0]??Infinity));const before=t?at(t.inventory||[],e.clock,(e.order??0)-1):null;return {...e,loadedBefore:before?.weapons?.[before.primary]?.loaded??null};});
   const groundWeapons=(window.HaloGroundWeapons?.sample(replay.groundWeapons,clock,order)||[]).filter(s=>!s.unconfirmed||!!frame.orbitCamera&&!!overlays.showSpawnPoints);
   frame.pickupPrompt=window.HaloGroundWeapons?.promptPacket(replay.groundWeapons,replay.pickupPrompts,clock,order,groundWeapons)??null;
   const vehicles=overlays.vehicles!==undefined?overlays.vehicles:window.HaloVisibleVehicleTimeline?.sample(clock,order)??null;
   if(selectedState.vehicleSeat&&!/AllowsWeapons/.test(selectedState.vehicleSeat.flags))frame.weaponSupported=false;
   frame.vehicleHud=selectedState.vehicleSeat&&!/BoardingSeat/.test(selectedState.vehicleSeat.flags)?selectedState.vehicleSeat.hud:null;
   frame.interactionPrompts=window.HaloInteractions?.sample({assets:window.HaloInteractionAssets,replay,track,position:selectedState.position,aim:selectedState.aim?.direction,inventory:inv,ammoModes:weaponAmmoModes,groundWeapons,vehicles,clock,order,alive:!death})??null;
   const {orbitOverlay,...worldOverlays}=overlays;
   frame.orbitOverlay=tile?null:orbitOverlay;
   frame.presentation={cleanFeed:window.HaloPresentation?.cleanFeed===true,playerInfo:window.HaloPresentation?.playerInfo!==false};
   frame.overlays={...worldOverlays,groundWeapons,vehicles,environment:overlays.environment!==undefined?overlays.environment:window.HaloEnvironment?.sample(replay.environment,clock,order,replay.mapVariant,!!overlays.showSpawnPoints)};
   const authoredProfiles=mapProfiles(),selectedProfile=authoredProfiles.find(p=>p.id===profile.id)||profile;
   frame.weaponProfile=selectedProfile;frame.viewfinderAssetStatus=viewfinderAssetsStatus;
   if(tile)frame.tileView=true;
   return {frame,track,bodyTrack,death,weaponProfile,profile,selectedProfile,authoredProfiles,selectedState,scope:{zoomSupported,zoomDefinition,zoomIdentity}};
   };
   // Stage 2 (docs/threading-plan.md): the frame's sim worker may have composed this exact tick already
   // (hooks.precomposed returns its record); it is rebuilt over this realm's replay, else composed here.
   // HaloPrototype.simWorkerVerify (or window.HaloSimVerify) also composes here and compares the two.
   const precomposed=()=>{
    const record=hooks.precomposed?.(clock,order);if(!record)return null;
    const r=rehydrate(record,overlays,followSource,orbitCameraProvider?.()??null);if(!r)return null;
    if(window.HaloPrototype?.simWorkerVerify===true||window.HaloSimVerify===true){
     const sync=compose(hooks.selectedPlayer?.()??selectedState?.track.playerId,selectedState,false);
     const result=sync.reason?{equal:false,diff:{path:'reason',a:sync.reason,b:null},identity:[]}:window.HaloComposerHost.compareFrames(sync.frame,r.frame);
     if(!sync.reason&&(sync.track!==r.track||sync.bodyTrack!==r.bodyTrack||sync.weaponProfile!==r.weaponProfile||sync.profile!==r.profile||sync.selectedProfile!==r.selectedProfile||sync.death!==r.death||sync.selectedState!==r.selectedState&&JSON.stringify(sync.selectedState)!==JSON.stringify(r.selectedState))){result.equal=false;result.identity=[...result.identity,'composed members'];}
     composerStats.verified++;if(!result.equal){composerStats.mismatches++;composerStats.lastMismatch={clock,order:Number.isFinite(order)?order:null,...result};}
    }
    return r;
   };
   const composed=precomposed()??compose(hooks.selectedPlayer?.()??selectedState?.track.playerId,selectedState,false);
   if(!composed.reason)hooks.composed?.(composed);
   if(composed.reason){
    const {reason,waitingRecordedState}=composed;
    if(waitingRecordedState){recordedStatePending={reason:'recorded-state',clock,playerId:selectedNow??null,availability:recordedPlayerIds.has(selectedNow)?'waiting':'unavailable'};transportReady=true;}
    // Keep a valid image through a roster/data gap, including a different
    // player's previous view. Its actual clock/identity remain unchanged and
    // the requested player's missing state is reported separately.
    const hold=waitingRecordedState&&live?.canRetainFrame===true;
    if(iframe){iframe.hidden=!hold;if(hold)iframe.style.visibility='visible';}
    Object.assign(presentation,{presentedClock:hold?live.state.clock:null,retained:hold,visible:hold,pending:recordedStatePending,
     ...(recordedStatePending?{requestedPlayerId:recordedStatePending.playerId,retainedCamera:hold?{...live.state.camera}:null}:{})});
    if(recordedStatePending)frameTrace.record('recorded-state-gap',{clock,playerId:recordedStatePending.playerId,retained:hold,rendererCompleteClock:hold?live.state.clock:null});
    note.textContent=reason+(hold?' Showing previous view.':'');note.hidden=false;return;
   }
   const {frame,track,bodyTrack,death,weaponProfile,profile,selectedProfile,authoredProfiles}=composed;selectedState=composed.selectedState;
   window.HaloAnimatedInput={map,frame,profile:selectedProfile,profiles:authoredProfiles,profileTags:registry.maps?.[replay.map.sha256]?.tags??{},prepareCameraResources:hooks.prepareCameraResources};
   if(!iframe){
    window.HaloEmbedStarted=()=>{if(enabled&&last)update(...last);};
    // The isolated frame opened the embed page while the film was read (frame-boot.js HaloEmbedEarly): it starts now.
    iframe=window.HaloEmbedEarly??null;
    if(iframe)iframe.contentWindow?.embedGo?.();
    else{iframe=document.createElement('iframe');iframe.title='First Person playback';iframe.className='animated-beta-frame';iframe.style.visibility='hidden';iframe.src='slice/embed.html';iframe.hidden=true;stage.append(iframe);}
   }
   // HUD tag coordinates cover the rendered viewport. Toolbar controls overlay
   // it; their height must not add a second vertical offset to the native HUD.
   iframe.style.top='0px';iframe.style.height='100%';iframe.style.pointerEvents=orbitCameraProvider||frame.followCamera?.freecam?'none':'auto';
   const api=iframe.contentWindow?.slicePreview;
   if(api?.error&&!visualSourceFailure(api,api.error)){error='Animation renderer: '+api.error;iframe.hidden=true;note.textContent=error;}
   else if(api?.ready){try{
    frame.frameTraceId=frameTrace.nextId++;
    frame.frameTraceRequestId=requestId;
    frame.frameTraceRequestedAt=requestAt;
    activePacket=frame;activeKey=nextKey;retryRequested=false;handoff.submitted++;
    frameTrace.record('submission-start',{requestId,frameId:frame.frameTraceId,clock:frame.clock,order:Number.isFinite(frame.order)?frame.order:null,requestAt,activeKey:nextKey});
    // Multi-view (multi-view.js): after this frame's own view, one other player's view is drawn into
    // the same canvas and copied to its tile; preview.js drawTile puts the own view back afterwards
    // (the main frame is shown uncopied over the selected tile). Each tile refreshes in turn.
    const multi=window.HaloMultiView?.active?window.HaloMultiView:null;
    // Stage 3: the frame's own view is drawn first and copied to its tile, then the other tiles
    // are drawn as further views of that presented tick (preview.js tileReuse: the posed world and
    // the tick's effect state are shared, each tile adds its camera, rig, HUD and submission).
    // One tile refreshes per presented frame; HaloPrototype.multiViewLive=true draws every stale tile.
    frame.multiView=!!multi;frame.multiViewNative=multi?.nativeViews?.()??null;
    // Host-drawn tiles carry their player's zoom for the cell's field of view and arms (tileZoom).
    if(frame.multiViewNative?.tiles?.length)frame.multiViewNative={...frame.multiViewNative,tiles:frame.multiViewNative.tiles.map(t=>({...t,zoom:tileZoom(t.playerId,frame.clock,Number.isFinite(frame.order)?frame.order:Infinity,frame.actorSamples,frame.deadTracks)}))};
    // Tiles of this tick, longest-waiting first, within a time budget per presented frame
    // (HaloPrototype.multiViewTileBudgetMs, default 10: one ~12-16 ms tile a frame. Measured 11-20 on Cyberdyne with seven
    // tiles: budget 10 = grid 24 fps, tiles 3-5 Hz; budget 36 (three tiles a frame) = grid 7.8 fps with tile sets
    // reaching 356 ms, i.e. worse for every cell (per-view garbage and GPU-process work triple per frame). The lever is
    // the per-view cost, not the schedule. At least one tile per frame so every tile keeps refreshing;
    // HaloPrototype.multiViewLive=true draws every stale tile whatever the cost. The count the
    // budget allows (about 12 ms per tile) tells the renderer whether recording the tick for the tiles pays.
    const live=window.HaloPrototype?.multiViewLive===true,budgetFlag=Number(window.HaloPrototype?.multiViewTileBudgetMs),budgetMs=Number.isFinite(budgetFlag)&&budgetFlag>=0?budgetFlag:10;
    const pendingTiles=multi?.pendingCount?.()??0;
    frame.multiViewTiles=multi?(live?pendingTiles:Math.min(pendingTiles,Math.max(1,Math.round(budgetMs/12)))):0;
    iframe.hidden=false;const visualsFailure=presentReplayFrame(api,frame);
    if(multi){
     if(!api.pending&&!visualsFailure)multi.tileDrawn(track.playerId,api,{clock,dead:!!death,weapon:weaponProfile?.name??null,main:true});
     // The presented picture is put back once after the tiles (one blit), not after each: the loop is one task, so
     // the compositor never sees a tile in the selected cell (preview.js snapshotPresentedSurface / restorePresentedView).
     // Host-drawn tiles (multi-view M2): one other tile player's first-person rigs are captured in turn each tick (compose + the
     // embed's FP capture, no world draw); HaloPrototype.nativeTileArms=false opts out.
     const nativeViews=multi.nativeViews?.();
     // 11-23: the per-tick arms pass (preview.js nativeTileArmsCapture) replaced this rotation; HaloPrototype.nativeTileArmsRotation=true restores it.
     // The rotation still carries the tile HUD (one tile's CHUD a presentation, a HUD-only draw: no FP capture) unless HaloPrototype.nativeTileHud=false.
     const armsRotation=window.HaloPrototype?.nativeTileArmsRotation===true,hudRotation=window.HaloPrototype?.nativeTileHud!==false;
     if(nativeViews?.tiles?.length&&typeof api.drawTile==='function'&&!api.pending&&window.HaloPrototype?.nativeTileArms!==false&&(armsRotation||hudRotation)){
      const ids=nativeViews.tiles.map(t=>t.playerId).filter(id=>id!==track.playerId);
      // The HUD turn (11-26): a tile whose scope state differs from the one its HUD was last captured with, or whose scope
      // animation was still running at that capture, goes first (nextTileHudTurn); the rest keep the rotation. While a HUD packet
      // is still on its way to the host the turn is not taken (the embed would drop it) and the rotation keeps its place.
      const hudState=armsRotation?null:api.nativeTileHudState??null;
      if(ids.length&&!hudState?.busy?.()){
       const zooms=new Map((frame.multiViewNative?.tiles??[]).map(t=>[t.playerId,t.zoom]));
       const urgent=hudState?nextTileHudTurn(ids,zooms,nativeTileHudTurns,hudState.scopeAnimationMs?.()??0):null;
       // Paused: the tiles whose HUD is of another tick go first (tileHudStale), then the rotation as before.
       const pausedStale=urgent==null&&hudState&&!hooks.playing?.()?ids.find(id=>tileHudStale(nativeTileHudTurns,id,clock)):undefined;
       let armId;if(urgent!=null)armId=urgent;else if(pausedStale!==undefined)armId=pausedStale;else{nativeArmTurn=(nativeArmTurn+1)%ids.length;armId=ids[nativeArmTurn];}
       const sentBefore=hudState?.sent?.get(String(armId))??0;
       try{const t0=performance.now();const other=compose(armId,undefined,true);const t1=performance.now();if(!other.reason){submittingFrame=true;try{api.drawTile(other.frame,{fpCapture:true,hudOnly:!armsRotation});}finally{submittingFrame=false;}}
        const st=window.HaloNativeArmStats??={compose:0,draw:0,n:0,urgent:0};st.compose+=t1-t0;st.draw+=performance.now()-t1;st.n++;
        // Diagnostic (11-28): turns taken in the same animation frame as the previous one (document.timeline.currentTime is the
        // frame's time) and the slowest turn, for the steady-cost question "more than one tile HUD turn per frame".
        {const fk=document.timeline?.currentTime??null,ms=performance.now()-t0;if(fk!=null&&fk===st.frameKey)st.sameFrame=(st.sameFrame||0)+1;st.frameKey=fk;if(!(ms<=(st.maxMs||0)))st.maxMs=ms;}if(urgent!=null)st.urgent=(st.urgent||0)+1;}catch(e){window.HaloNativeArmError=e.message;}
       if(hudState)recordTileHudTurn(nativeTileHudTurns,armId,zooms.get(armId),(hudState.sent?.get(String(armId))??0)!==sentBefore,clock);}
      // Paused with a tile HUD still of another tick: ask for the next presentation of this tick (its world is reused) so the turns go on
      // until every tile shows this tick; a packet still on its way to the host (busy) is waited for the same way.
      // At most 240 such requests a tick, so a packet that never returns cannot keep a paused viewer drawing.
      if(hudState&&ids.length&&!hooks.playing?.()&&ids.some(id=>tileHudStale(nativeTileHudTurns,id,clock))){
       if(nativeTileHudTurns.catchUpClock!==clock){nativeTileHudTurns.catchUpClock=clock;nativeTileHudTurns.catchUp=0;}
       if(nativeTileHudTurns.catchUp++<240)requestAnimationFrame(()=>hooks.invalidate?.());}
     }
     const tilesStart=performance.now();let tilesDrawn=false;
     try{for(let drawnTiles=0;typeof api.drawTile==='function'&&!api.pending&&drawnTiles<16;drawnTiles++){
      const tileId=multi.nextTile(track.playerId,clock);if(tileId==null)break;
      try{
       const other=compose(tileId,undefined,true);let drawn=false;
       if(!other.reason){submittingFrame=true;try{drawn=api.drawTile(other.frame,{width:multi.tileWidth||0});}finally{submittingFrame=false;}}
       multi.tileDrawn(tileId,drawn?api:null,{clock,dead:!!other.death,weapon:other.weaponProfile?.name??null,unavailable:!!other.reason});
      }catch(e){multi.tileDrawn(tileId,null,{clock,error:e.message});}
      finally{tilesDrawn=true;}
      if(!live&&performance.now()-tilesStart>=budgetMs)break;
     }}finally{if(tilesDrawn)api.restorePresentedView?.();}
     // Paused: keep presenting until every tile shows this clock.
     if(!hooks.playing?.()&&multi.stale(track.playerId,clock))requestAnimationFrame(()=>hooks.invalidate?.());
    }
    frameTrace.record('submission-return',{requestId,frameId:frame.frameTraceId,clock:frame.clock,pending:api.pending?.reason??null,visualsError:visualsFailure??null});
    if(!api.pending&&(api.state?.clock!==clock||api.state?.camera.trackId!==bodyTrack.id))throw Error('Renderer did not present the current replay frame');
    const physicsPending=['body-physics','body-preparation'].includes(api.pending?.reason),visualsPending=!!frame.visuals?.pending||(api.visualsLoading??api.state?.visuals?.status==='loading');
    if(physicsPending){if(physicsPendingSince===null)physicsPendingSince=performance.now();}else physicsPendingSince=null;
    // Physics, material preparation and exposure readback all return before
    // clearing the completed framebuffer. Keep it visible while the same view
    // catches up, including seeks into another life. Resize/context failures
    // cannot reuse that image; source failures still report their errors.
    const preservesFrame=visualsPending||physicsPending||['scene-materials','scene-exposure','effect-resources'].includes(api.pending?.reason);
    const retain=preservesFrame&&!visualsFailure&&canHoldPresentedView(api,frame);
    // Scene preparation upgrades an already renderable embedded map. It does
    // not make the current replay frame incomplete or require a clock hold.
    const preparing=automaticPreparation(api,frame,visualsPending||!!visualsFailure);
    loading=!!api.pending||preparing;
    if(!loading&&!visualsFailure)transportReady=true;
    Object.assign(handoff,{requestedClock:clock,activeClock:frame.clock,presentedClock:api.state?.clock,pending:api.pending?.reason??null});
    iframe.style.visibility=(visualsPending||api.pending)&&!retain?'hidden':'visible';
    Object.assign(presentation,{presentedClock:api.state?.clock??null,pending:api.pending??null,retained:retain,loading,visualsPending,visualsError:visualsFailure,viewportValid:api.canRetainFrame===true,focusLifetime:bodyTrack.lifetime});
    const showPhysicsStatus=physicsPending&&(!retain||performance.now()-physicsPendingSince>=100);
    let presentationNote=showPhysicsStatus?'Preparing body physics...':frame.orbitCamera?'3D orbit - Detailed player models':frame.followCamera?(frame.followCamera.freecam?'Freecam':frame.followCamera.thirdPerson?'3rd person':'Follow Camera'):death?'Death camera':!weaponProfile?'FOLLOW VIEW / Weapon not animated':selectedState.status==='stale'?profile.name+' First Person - Holding last recorded position':profile.name+' First Person';
    if(selectedState.vehicleSeat&&!showPhysicsStatus&&!frame.orbitCamera&&!frame.followCamera&&!death)presentationNote='Recorded vehicle seat';
    if(preparing){
     presentationNote=api.pending?.reason==='scene-materials'||visualsPending
      ?retain?'Preparing MCC visuals; holding current frame':'Preparing MCC visuals; basic map active'
      :preparationStatus.textContent;
    }
    if(visualsFailure)presentationNote='MCC visuals unavailable: '+visualsFailure;
    if(note.textContent!==presentationNote)note.textContent=presentationNote;
   }catch(e){frameTrace.record('submission-error',{requestId,frameId:frame.frameTraceId??null,clock:frame.clock,error:e.message});error='Animation renderer: '+e.message;window.HaloAnimatedErrorStack=e.stack;iframe.hidden=true;note.textContent=error;}}
   else {loading=true;iframe.hidden=true;iframe.style.visibility='hidden';note.textContent='Loading animated view...';}
   const visuals=iframe.contentWindow?.slicePreview?.state?.visuals;
   if(presentation.visualsPending&&!presentation.retained&&iframe.contentWindow?.slicePreview?.ready&&!iframe.contentWindow.slicePreview.pending)note.textContent='Preparing MCC visuals; basic map active';
   if(!api?.visualsPreparation&&!iframe.hidden&&visuals?.status==='error')note.textContent+=' - MCC visuals unavailable: '+visuals.error;
   presentation.visible=!iframe.hidden&&iframe.style.visibility!=='hidden';
   frameTrace.record('handoff-visible',{requestId,frameId:frame.frameTraceId??null,clock:frame.clock,rendererCompleteClock:api?.state?.clock??null,visible:presentation.visible,retained:presentation.retained,pending:api?.pending?.reason??null});
   note.hidden=false;
  }
  // Read-only adapter for the parent status display. Existing transport guards
  // remain authoritative; this reports their reasons without changing decisions.
  Object.defineProperty(handoff,'status',{get(){
   const api=iframe?.contentWindow?.slicePreview,visualsFailure=visualSourceFailure(api);
   const pending=recordedStatePending??api?.pending;
   const preparingVisuals=!!activePacket?.visuals?.pending||api?.pending?.reason==='scene-materials';
   const filmPending=enabled&&filmPreparationPending(api);
   const blockReason=filmPending?'film-preparation':!preparingVisuals?
    !transportReady?'renderer-startup':error||api?.error?'renderer-error':api?.pending?.reason==='graphics-context'?'graphics-context':
    !recordedStatePending&&api?.pending?.reason==='body-preparation'?'body-preparation':visualsFailure?'visuals-error':null:null;
   const progress=window.HaloPlaybackPreparation;
   const request=preparingRequest;
   return {enabled,blockReason,viewReason:visualsFailure?'visuals-error':error||api?.error?'renderer-error':preparationError?'preparation-error':
    pending?.reason==='recorded-state'&&pending.availability==='unavailable'?'recorded-state-unavailable':pending?.reason??(preparingVisuals?'scene-materials':blockReason),
    error:error??api?.error??visualsFailure??preparationError??null,
    visible:enabled&&!!iframe&&!iframe.hidden&&iframe.style.visibility!=='hidden',
    retained:window.HaloAnimatedPresentation?.retained===true,
    presentedClock:api?.state?.clock??null,frameId:api?.state?.frameTraceId??null,
    preparation:request?{state:request.cancelled?'cancelled':'preparing',scope:request.filmWide?'film':'window',nonBlocking:request.nonBlocking,done:progress?.done,total:progress?.total}:
     preparationError||failedDetailPreparation?{state:'error',error:preparationError??progress?.error}:null};
  }});
  function enable(){if(enabled&&!followCameraProvider&&!orbitCameraProvider)return;orbitCameraProvider=null;followCameraProvider=null;enabled=true;hooks.onEnable?.();button.setAttribute('aria-pressed','true');button.classList.add('active');if(last)update(...last);}
  button.onclick=enable;
  const rendererReady=()=>{if(enabled){retryRequested=true;hooks.invalidate?.();}};
  const rendererPresented=event=>{
    const api=iframe?.contentWindow?.slicePreview,frameId=event.detail?.frameTraceId??api?.state?.frameTraceId??null;
    const completedClock=event.detail?.clock??api?.state?.clock??null;
    const matchingFrame=activePacket?.frameTraceId===frameId?activePacket:null;
    frameTrace.record('renderer-complete',{requestId:event.detail?.requestId??matchingFrame?.frameTraceRequestId??null,frameId,clock:completedClock,activeFrameId:activePacket?.frameTraceId??null,requestedClock:window.HaloAnimatedPresentation?.requestedClock??null,requestToRenderMs:matchingFrame?performance.now()-matchingFrame.frameTraceRequestedAt:null,visible:!!iframe&&!iframe.hidden&&iframe.style.visibility!=='hidden',pending:api?.pending?.reason??null});
    Object.assign(handoff,{rendererCompleteFrameId:frameId,rendererCompleteClock:completedClock});
    if(enabled&&!submittingFrame){hooks.onPresent?.();hooks.invalidate?.();}
  };
  const orbitOverlay=()=>{const api=iframe?.contentWindow?.slicePreview;return api?.canRetainFrame&&api.state?.camera?.mode==='orbit'?api.state.orbitOverlay??null:null;};
  const xrayFrame=()=>{const api=iframe?.contentWindow?.slicePreview;return enabled&&!iframe?.hidden&&iframe?.style.visibility!=='hidden'&&api?.canRetainFrame&&api.state?{mode:api.state.camera.mode,boxes:api.state.xrayBoxes??[]}:null;};
  const navpointViewKey=()=>iframe?.contentWindow?.slicePreview?.state?.navpointViewKey??null;
  const navpointFrame=()=>iframe?.contentWindow?.slicePreview?.state?.playerNavpoints??null;
  const audioListener=()=>{
   const api=iframe?.contentWindow?.slicePreview;
   if(!enabled||iframe?.hidden||iframe?.style.visibility==='hidden'||!api?.canRetainFrame)return null;
   const m=api.state?.frameIdentity?.viewMatrix;if(!m)return null;
   // Invert the rendered rigid view transform, preserving mounted-camera roll.
   return {position:[0,4,8].map(i=>-(m[i]*m[12]+m[i+1]*m[13]+m[i+2]*m[14])),forward:[-m[2],-m[6],-m[10]],up:[m[1],m[5],m[9]]};
  };
  function deathDescriptors(){
   if(deathDescriptorsCache)return deathDescriptorsCache;
   const P=window.HaloPlayback,sampling={interpolate:true,interpolateAim:true,staleAfter:Infinity};
   const descriptors=[],seen=new Set();
   // Navigation death markers omit lives with no subsequent respawn. Prepare
   // from the same control/vitality boundaries that animatedFocus renders,
   // including those final corpses and later corpse-track handoffs.
   const records=[];
   for(const t of replay.tracks.filter(t=>t.slot>=0&&t.playerId)){
    for(const row of t.vitality||[])if(row.health?.value<=0)records.push({playerId:t.playerId,start:row.key});
    if(t.end&&['ownership-change','deletion'].includes(t.endReason))records.push({playerId:t.playerId,start:t.end});
    for(const body of replay.tracks)if(body.slot<0&&body.lifetime===t.lifetime)records.push({playerId:t.playerId,start:body.start});
   }
   for(const record of records){
    // A death can render its owned unit before the next tick hands off to a
    // separate corpse track. Prepare both exact keys, including ordered seeks.
    for(const point of [{clock:record.start[0],order:record.start[1]},{clock:record.start[0],order:Infinity},{clock:record.start[0]+1,order:Infinity}]){
    const actor=P.animatedFocus(replay,record.playerId,point.clock,{...sampling,order:point.order});
    if(actor?.mode!=='death'||!actor.sample?.position)continue;
    const boundary=actor.deathKey||actor.track.end;
    const key=JSON.stringify([actor.bodyTrack.id,actor.bodyTrack.lifetime,boundary]);
    if(seen.has(key))continue;seen.add(key);
    const before=P.sampleTrack(actor.track,boundary[0],{...sampling,order:boundary[1]-1}),earlier=P.sampleTrack(actor.track,Math.max(actor.track.start[0],boundary[0]-3),sampling);
    const velocity=before?.position&&earlier?.position?before.position.map((p,i)=>(p-earlier.position[i])*20):[0,0,0];
    const equipment=at(inventoryTimeline(actor.track).states,boundary[0],boundary[1]-1);
    descriptors.push({preparationClock:point.clock,track:actor.bodyTrack,death:{key:boundary,track:actor.track,sample:before||actor.sample,velocity,weaponId:equipment?.id,action:actions?.sample(actor.track.id,boundary[0],boundary[1]-1)?.action??null,nativeCharacterChannel:nativeCharacterTimeline?.sample(actor.track,boundary[0],boundary[1]-1)??null}});
   }
   }
   return deathDescriptorsCache=descriptors;
  }
  async function prepare(onProgress,{scope='film',frame=null,descriptors=null,prepareScene=true}={}){
   await ready;
   const api=iframe?.contentWindow?.slicePreview;if(!api?.ready||!api.preparePhysics)throw Error('First Person scene is still loading');
   if(api.pending&&api.pending.reason!=='body-preparation')throw Error('Wait for the current body physics to finish');
   const rows=descriptors||(scope==='window'?preparationWindow.selectPreparationWindow(deathDescriptors(),frame||window.HaloAnimatedInput.frame):deathDescriptors());
   return api.preparePhysics(rows,onProgress,{scope,prepareScene});
  }
  window.addEventListener('halo-animated-ready',rendererReady);
  window.addEventListener('halo-animated-presented',rendererPresented);
  window.addEventListener('pagehide',()=>{window.removeEventListener('halo-animated-ready',rendererReady);window.removeEventListener('halo-animated-presented',rendererPresented);},{once:true});
  ready.then(()=>{if(enabled&&last)update(...last);});
  shieldsReady.then(()=>{if(enabled&&last)update(...last);});
  return {get composerReadiness(){return readiness();},get composerStats(){return composerStats;},rehydrate,get dollyView(){const api=iframe?.contentWindow?.slicePreview;return enabled&&!iframe?.hidden&&iframe?.style.visibility!=='hidden'&&api?.canRetainFrame?api.state?.dollyView??null:null;},update,enable,prepare,get orbitOverlay(){return orbitOverlay();},get xrayFrame(){return xrayFrame();},get navpointFrame(){return navpointFrame();},get audioListener(){return audioListener();},get navpointViewKey(){return navpointViewKey();},enableFollow(provider){orbitCameraProvider=null;followCameraProvider=provider;enabled=true;button.setAttribute('aria-pressed','false');button.classList.remove('active');if(last)update(...last);},enableOrbit(provider){orbitCameraProvider=provider;followCameraProvider=null;enabled=true;button.setAttribute('aria-pressed','false');button.classList.remove('active');},get orbiting(){return !!orbitCameraProvider;},get following(){return !!followCameraProvider;},get actions(){return actions;},get profiles(){return profiles;},get enabled(){return enabled;},get fallback(){return enabled&&(!iframe||iframe.hidden||iframe.style.visibility==='hidden');},get loading(){return enabled&&loading;},get error(){return enabled?error:null;},get transportBlocked(){const api=iframe?.contentWindow?.slicePreview;const preparingVisuals=!!activePacket?.visuals?.pending||api?.pending?.reason==='scene-materials';return enabled&&(filmPreparationPending(api)||!preparingVisuals&&(!transportReady||!!error||!!api?.error||api?.pending?.reason==='graphics-context'||!recordedStatePending&&api?.pending?.reason==='body-preparation'||!!visualSourceFailure(api)));},disable(){orbitCameraProvider=null;stage.classList.remove('detailed-orbit');followCameraProvider=null;enabled=false;stage.classList.remove('animated-mode');button.setAttribute('aria-pressed','false');button.classList.remove('active');if(last)update(...last);}};
 }
};

