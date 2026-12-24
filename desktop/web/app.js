(async function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const setText = (element, value) => { if (element.textContent !== value) element.textContent = value; };
  let statusMonitor=null,statusElement=null,statusInput={},readPlaybackStatus=null,statusWarning=false;
  function publishPlaybackStatus() {
    // An observer failure must never stop playback or its render loop.
    try {
      if(!statusMonitor)return;
      if(readPlaybackStatus)statusInput={...statusInput,...readPlaybackStatus()};
      const snapshot=statusMonitor.update({...statusInput,observedAt:performance.now()});
      if(statusElement){setText(statusElement,snapshot.status.message);statusElement.title=snapshot.status.message;statusElement.dataset.state=snapshot.status.code;}
    } catch(error) { if(!statusWarning){statusWarning=true;console.warn('Playback status unavailable',error);} }
  }
  const fail = message => { window.HaloMapTrivia?.stop(); statusInput.error=message;publishPlaybackStatus();$('loading').classList.remove('hidden'); $('loading').firstElementChild.textContent = 'Unable to open replay'; $('loading').lastElementChild.textContent = message; };
  try {
    const {createPlaybackStatus}=await import('./playback-status.mjs');
    statusMonitor=createPlaybackStatus();
    Object.defineProperty(window,'HaloPlaybackStatus',{value:statusMonitor.api,configurable:true});
    statusElement=document.createElement('span');statusElement.id='playbackStatus';statusElement.setAttribute('role','status');statusElement.setAttribute('aria-atomic','true');
    $('timeline').closest('.scrubber').append(statusElement);
    publishPlaybackStatus();
    window.addEventListener('pagehide',()=>{readPlaybackStatus=null;statusInput.lifecycle='disposed';publishPlaybackStatus();},{once:true});
    const {PlaybackTransport}=await import('./playback-transport.mjs');
    const {createPlaybackCommands}=await import('./playback-commands.mjs');
    const {DEFAULT_HORIZONTAL_FOV_DEGREES}=await import('./slice/first-person-fov.mjs');
    const {playerTimeline}=await import('./slice/player-timeline.js');
    const transport=new PlaybackTransport();
    // Isolated 3D frame (docs/threading-plan.md Stage 1; animated-beta-client.js): behind a flag the
    // 3D frame and its composer run in their own renderer process. Start it now so its film decode
    // runs beside this page's.
    const isolatedFrame=window.HaloAnimatedBetaClient?.isolated()===true;
    if(isolatedFrame){const filmId=new URLSearchParams(location.search).get('film');if(filmId)window.HaloAnimatedBetaClient.preload({filmId,stage:$('stage')});}
    await window.HaloLibrary.load();
    const replay = window.HALO_REPLAY, map = window.HALO_MAP;
    if (!replay || !map) throw Error('Playback assets are missing. Run node tools/build-playback.cjs from the project folder, then reopen this page.');
    // Film time stays at 60 ticks/s; presentation follows display refresh.
    replay.rate.value = 60;
    if (replay.schema !== 'halo3-diagnostic-playback/v1' || map.schema !== 'halo3-viewer-map/v2' || map.positionsSpace !== 'halo-world' || !map.sourceToWorldBaked) throw Error('The map needs its verified axis conversion. Run node tools/build-playback.cjs and reload.');
    if (replay.map.sha256 !== map.sourceMapHash || replay.map.scenario !== map.scenario) throw Error('Map and replay identities do not match.');
    const P = window.HaloPlayback, R = window.HaloRenderer;
    const firstPersonFov=$('firstPersonFov'),firstPersonFovValue=$('firstPersonFovValue');
    // Native FOV = the MCC Halo 3 profile FOV (GameUserSettings.ini FOVSetting[2], read by the host;
    // halo3.dll 18017EB88). A slider value is a viewer override and is stored only once moved.
    const mccFirstPersonFov=Number(window.HaloMccVideoSettings?.fieldOfView);
    const nativeDefaultFirstPersonFov=mccFirstPersonFov>=1&&mccFirstPersonFov<=150?mccFirstPersonFov:DEFAULT_HORIZONTAL_FOV_DEGREES;
    let savedFirstPersonFov=NaN;try{savedFirstPersonFov=Number(localStorage.getItem('halo3FirstPersonFovOverrideDegrees')??NaN);}catch{}
    let firstPersonFovHorizontal=savedFirstPersonFov>=50&&savedFirstPersonFov<=120?savedFirstPersonFov:nativeDefaultFirstPersonFov;
    firstPersonFov.value=String(firstPersonFovHorizontal);
    const showFirstPersonFov=()=>{firstPersonFovValue.textContent=firstPersonFovHorizontal.toFixed(2)+'°';};
    showFirstPersonFov();
    // 3D render scale (slice/preview.js worldRenderScale): world canvas only, stored across restarts.
    const renderScaleInput=$('renderScale');
    if(renderScaleInput){
     try{const saved=localStorage.getItem('mcc-render-scale');if(saved&&[...renderScaleInput.options].some(o=>o.value===saved))renderScaleInput.value=saved;}catch{}
     renderScaleInput.onchange=()=>{try{localStorage.setItem('mcc-render-scale',renderScaleInput.value);}catch{}if(window.HaloAnimatedFrameResize)window.HaloAnimatedFrameResize();else document.querySelector('iframe.animated-beta-frame')?.contentWindow?.dispatchEvent(new Event('resize'));};
    }
    // View preferences survive restarts. Camera modes and Follow Player stay per-session.
    const viewPreferencesKey='mcc-view-preferences-v1';
    let viewPreferences={};
    try{viewPreferences=JSON.parse(localStorage.getItem(viewPreferencesKey)||'{}')||{};}catch{}
    const savedPreference=(id,fallback)=>typeof viewPreferences[id]==='boolean'?viewPreferences[id]:fallback;
    const savePreference=(id,value)=>{viewPreferences[id]=value;try{localStorage.setItem(viewPreferencesKey,JSON.stringify(viewPreferences));}catch{}};
    for(const id of ['showSpawnPoints','xrayMode','showKD','showRockets','showSniper','showOvershield','showCamo','detailedPlayers','googlyEyes','witchHat','santaHat','squigglyArms','ghost','spider','xray','showHill']){
      $(id).checked=savedPreference(id,$(id).checked);
      $(id).addEventListener('change',()=>savePreference(id,$(id).checked));
    }
    window.HaloInteractionAssets=await window.HaloInteractions.load(replay.map.sha256);
    const vehiclePresentationResponse=await fetch('slice/assets/vehicle-presentation.json');
    if(!vehiclePresentationResponse.ok)throw Error('Vehicle presentation assets unavailable');
    const vehiclePresentation=await vehiclePresentationResponse.json();
    if(vehiclePresentation.schema!=='halo3-vehicle-presentation/v1')throw Error('Invalid vehicle presentation assets');
    window.HaloVehiclePresentation=vehiclePresentation.maps[replay.map.sha256]??null;
    const supportResponse=await fetch('animated/support-weapon-routes.json');
    if(!supportResponse.ok)throw Error('Support weapon routes unavailable');
    const supportRoutes=await supportResponse.json();
    if(supportRoutes.schema!=='halo3-support-weapon-routes/v1')throw Error('Invalid support weapon routes');
    window.HaloVehiclePresentation={...window.HaloVehiclePresentation,supportWeapons:supportRoutes.maps[replay.map.sha256]?.vehicles??{}};
    // Native following-camera tag data (vehicle-camera.js); a missing map keeps the seated eye camera.
    const vehicleCamerasResponse=await fetch('slice/assets/vehicle-cameras.json');
    if(!vehicleCamerasResponse.ok)throw Error('Vehicle camera assets unavailable');
    const vehicleCameras=await vehicleCamerasResponse.json();
    if(vehicleCameras.schema!=='halo3-vehicle-cameras/v1')throw Error('Invalid vehicle camera assets');
    window.HaloVehicleCameras=vehicleCameras.maps[replay.map.sha256]??null;
    // Native vehicle overlays (vehicle-motion.js): wheels, steering, suspension; a missing map keeps the bind pose.
    const vehicleMotionResponse=await fetch('slice/assets/vehicle-motion.json');
    if(!vehicleMotionResponse.ok)throw Error('Vehicle motion assets unavailable');
    const vehicleMotion=await vehicleMotionResponse.json();
    if(vehicleMotion.schema!=='halo3-vehicle-motion/v1')throw Error('Invalid vehicle motion assets');
    const vehicleMotionMap=vehicleMotion.maps[replay.map.sha256];
    window.HaloVehicleMotionAssets=vehicleMotionMap?{vehicles:vehicleMotionMap.vehicles,graphs:vehicleMotion.graphs,rate:replay.rate?.value??60}:null;
    window.HaloVisibleVehicleTimeline=replay.vehicles&&window.HaloInteractionAssets?window.HaloVehiclePlayback.create(replay.vehicles,window.HaloInteractionAssets,replay.tracks,window.HaloVehiclePresentation,window.HaloVehicleCameras,window.HaloVehicleMotionAssets):null;
    P.retainTeams(replay);
    const objectiveData = window.HaloObjectives.forReplay(replay);
    let objectiveState = null;
    const renderer = new R.Renderer($('geometry'), map);
    // Vehicle opening/closing clips come from the installed map's prepared scene
    // (vehicle-animations.json, loaded by local-visuals.js), for every map.
    Object.defineProperty(window,'HaloVisibleVehicleAnimations',{configurable:true,get:()=>renderer.localSceneSource?.vehicleAnimations??null});
    window.HaloGraphicsRecovery?.observe(renderer.canvas);
    const prepareStatus=document.createElement('span');
    // Retain the legacy preparation text for embedded-view consumers. The
    // unified observer owns the timeline's visible/live status announcement.
    prepareStatus.id='preparePlaybackStatus';prepareStatus.hidden=true;
    $('timeline').closest('.scrubber').append(prepareStatus);
    let lastPlaybackInteraction=performance.now();
    let dolly = null;
    const markPlaybackInteraction=()=>{lastPlaybackInteraction=performance.now();};
    const animatedBeta=(isolatedFrame?window.HaloAnimatedBetaClient:window.HaloAnimatedBeta).attach(replay,map,$('stage'),{
      prepareCameraResources:()=>renderer.prepareCameraBvh(),
      deviceAssets:()=>renderer.localSceneSource?.deviceAssets??null,
      weaponStateAssets:()=>renderer.localSceneSource?.weaponStateAssets??null,
      visuals:()=>renderer.localSceneSource?{url:renderer.localSceneSource.url,revision:renderer.localSceneSource.revision,exposure:renderer.localSceneSource.exposure}:renderer.localScene?{url:renderer.localScene.sourceUrl,exposure:renderer.localScene.exposure}:$('local-visuals')?.getAttribute('aria-pressed')==='true'?{pending:true}:null,
      selectedPlayer:()=>cameraPlayerId(),
      playing:()=>playing,
      backgroundAllowed:()=>!playing&&performance.now()-lastPlaybackInteraction>1500,
      detailedPlayers:()=>$('detailedPlayers').checked,
      firstPersonFovHorizontal:()=>firstPersonFovHorizontal,
      // MCC VehicleFOVSetting[2] (profile +0x70, read by the following camera 0x18017EC48).
      vehicleFovHorizontal:()=>window.HaloMccVideoSettings?.vehicleFieldOfView??null,
      beanFun:()=>Object.fromEntries(['googlyEyes','witchHat','santaHat','squigglyArms','ghost','spider'].map(id=>[id,$(id).checked])),
      invalidate:()=>{dirty=true;},
      onPresent:()=>{drawOrbitOverlay();drawXrayOverlay();dolly?.draw();},
      onEnable(){
        stopFollowCamera();stopFreeCamera();$('follow').checked=false;leaveHeatmap();switchView('3d',true);
        // Film headers precede the first replicated player sample. Enabling at
        // the beginning should open that player's first frame, not an empty view.
        if(clock<=replay.firstClock){
          const t=replay.tracks.find(t=>t.playerId===cameraPlayerId()&&t.slot>=0&&t.positions.some(p=>!p[7])&&t.aims.length);
          if(t)playbackController.alignViewStart(Math.max(t.start[0],t.positions.find(p=>!p[7])[0],t.aims[0][0]));
        }
        dirty=true;
      }
    });
    const sceneLoading=()=>animatedBeta.loading||(!animatedBeta.enabled&&renderer.localSceneLoading===true);
    const overlay = $('overlay'), ctx = overlay.getContext('2d');
    const xrayCanvas=document.createElement('canvas'),xrayCtx=xrayCanvas.getContext('2d');
    xrayCanvas.id='xrayOverlay';xrayCanvas.hidden=true;xrayCanvas.setAttribute('aria-hidden','true');
    xrayCanvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;z-index:4;pointer-events:none';
    // Element sizes for the per-frame draws, without a forced layout (hud-projection.js).
    const sizeOf = window.HaloElementSize;
    const widthOf = el => sizeOf(el)[0], heightOf = el => sizeOf(el)[1];
    const colors = [[117, 204, 237], [241, 160, 120], [191, 224, 129], [208, 166, 245], [248, 207, 118], [245, 142, 170], [135, 215, 188], [163, 180, 246]];
    const teamNames = ['Red', 'Blue', 'Green', 'Yellow', 'Purple', 'Orange', 'Brown', 'Grey'];
    const teamColors = [[247,108,116],[112,173,255],[117,217,149],[244,218,111],[200,144,237],[249,165,96],[181,142,111],[192,200,211]];
    const teamName = t => Number.isInteger(t.team) && teamNames[t.team] ? teamNames[t.team] : 'Unknown / no team';
    const color = t => t.slot < 0 ? [116, 127, 140] : $('colorMode').value === 'team' && Number.isInteger(t.team) && teamColors[t.team] ? teamColors[t.team] : colors[t.slot % colors.length];
    const cssColor = (t, alpha = 1) => `rgba(${color(t).join(',')},${alpha})`;
    const recordKeys = replay.records.map(r => [r[0], r[2]]), eventKeys = replay.events.map(e => [e.clock, e.order]);
    const deathRecords = P.deaths(replay);
    let selected = replay.players.find(p => p.slot === 2)?.identifier || replay.players[0].identifier;
    // Inspection may be empty; player cameras still require a stable playback target.
    let cameraTarget=selected;
    const cameraPlayerId=()=>selected??cameraTarget;
    // Multi-view (multi-view.js): first-person tiles of every player; the selected player's is live.
    window.HaloMultiView?.attach({replay,stage:$('stage'),button:$('multiView'),teamNames,teamColors,selected:cameraPlayerId,inspected:()=>selected,select:id=>selectPlayer(id,true),invalidate:()=>{dirty=true;},deaths:deathRecords,clock:()=>clock,
      // Auto director: the medal timeline (recorded + reconstructed) scores replays; replays seek and slow the playback speed.
      medals:()=>medalHud?.timeline?.events||[],seek:at=>seek(at,{preservePlaying:true}),
      speed:{get:()=>Number($('speed').value)||1,set:v=>{$('speed').value=String(v);}},
      enableFirstPerson:()=>animatedBeta.enable()});
    // The grid is a first-person view: every way out of first person closes it (switchView, the following and free cameras,
    // whoever calls them: buttons, hotkeys, Heatmap, Dolly cam), and so does the First Person button (the single view).
    function leaveGrid(){window.HaloMultiView?.setActive(false);}
    // The heatmap is drawn over 2D by the page and over 3D orbit by the host renderer, under the live players (syncNativeHeat); without
    // the native view the page's own map draws the orbit one. The player cameras (first person and its grid, follow, Freecam) have no
    // heatmap: entering one ends it, as turning it on leaves them.
    function nativeHeatOrbit(){return heatView&&camera.mode==='3d'&&!followCamera&&!freeCamera&&window.HaloPrototype?.nativeView===true&&window.HaloPrototype?.nativeViewMirror!==true&&typeof window.MCCDesktop?.native==='function';}
    // The 2D heatmap may hide the player markers; 3D orbit always shows the players over the heat.
    function heatHidesPlayers(){return heatView&&camera.mode==='2d'&&!$('heatMarkers').checked;}
    // Orbit colours leave out the team colours (blue, red) the players on top wear; .heat-players #heatLegend shows the same ones.
    const heatOrbitRamp=[14,122,88,36,176,84,150,214,56,246,226,84,255,252,232];
    let nativeHeatSent;
    function syncNativeHeat(){
      if(window.HaloPrototype?.nativeView!==true||typeof window.MCCDesktop?.native!=='function')return;
      const volume=nativeHeatOrbit()&&!presentation.cleanFeed&&heatResult?.seconds>0?heatmap.volume:null;
      if(volume===nativeHeatSent)return;nativeHeatSent=volume;
      let message={clear:true};
      if(volume){
        const bytes=volume.pixels;let text='';for(let i=0;i<bytes.length;i+=32768)text+=String.fromCharCode.apply(null,bytes.subarray(i,i+32768));
        message={size:volume.size,origin:volume.origin,extent:volume.size.map((n,i)=>n*volume.cell[i]),ramp:heatOrbitRamp,data:btoa(text)};
      }
      window.MCCDesktop.native('renderer-heat',message).then(()=>{window.nativeViewHeat={shown:!!volume};},e=>{window.nativeViewHeat={error:String(e?.message||e)};});
    }
    // Spawn influence zones over the 3D orbit view (NativeRenderer.cs DrawInfluence): the newest set only, one message in flight.
    let influenceSent='[]',influenceBusy=false,influenceNext=null;
    function syncNativeInfluence(zones){
      if(window.HaloPrototype?.nativeView!==true||typeof window.MCCDesktop?.native!=='function')return;
      const text=JSON.stringify(zones);if(text===influenceSent)return;
      if(influenceBusy){influenceNext=zones;return;}
      influenceBusy=true;influenceNext=null;influenceSent=text;
      window.MCCDesktop.native('renderer-influence',{zones}).then(()=>{window.nativeViewInfluence={zones:zones.length/8};},e=>{window.nativeViewInfluence={error:String(e?.message||e)};})
        .then(()=>{influenceBusy=false;const next=influenceNext;influenceNext=null;if(next)syncNativeInfluence(next);});
    }
    function leaveHeatmap(){if(!heatView)return;heatView=false;lastHeatAt=0;}
    $('animatedBeta').addEventListener('click',leaveGrid);
    const presentation=window.HaloPresentation;
    const playerInfoVisible=()=>presentation.playerInfo;
    const rate = 60;
    let clock = replay.firstClock, order = Infinity, playing = false, lastTime = 0, dirty = true, lastPanelTime = 0;
    firstPersonFov.oninput=()=>{if(!firstPersonFov.validity.valid||firstPersonFov.value==='')return;firstPersonFovHorizontal=Number(firstPersonFov.value);showFirstPersonFov();try{localStorage.setItem('halo3FirstPersonFovOverrideDegrees',firstPersonFov.value);}catch{}dirty=true;};
    let graphicsPaused = false;
    let parentPresentedClock=null,parentPresentationVisible=false,detailedViewShown=false;
    const playbackDiagnostics = window.HaloPlaybackDiagnostics = { frames: 0, renders: 0, negativeDeltas: 0, loadingHoldMs: 0, maxRenderMs: 0, lastError: null };
    let snapshot = null, hits = [], drag = null, fitted = true, followCamera = false, freeCamera = false, savedXray = null;
    const spawnInfluence=window.HaloSpawnInfluence.attach({replay,map,element:$('spawnInfluencePanel'),invalidate:()=>{dirty=true;}});
    const spawnPrediction=window.HaloSpawnPrediction.attach({replay,map,element:$('spawnPredictionPanel'),invalidate:()=>{dirty=true;}});
    const audioControls=document.createElement('div');audioControls.className='audio-controls';$('play').closest('footer').append(audioControls);
    const audioButton=document.createElement('button'),audioStatus=document.createElement('span');
    audioButton.id='replayAudio';audioButton.textContent='Audio: Off';audioButton.setAttribute('aria-pressed','false');
    audioButton.title='Enable synchronized map ambience and replay sounds. Click again to mute.';
    audioStatus.setAttribute('role','status');audioStatus.style.fontSize='11px';
    audioControls.append(audioButton,audioStatus);
    const weaponAudio=new window.HaloReplayAudio.Mixer(replay,{onStatus:message=>{audioStatus.textContent=message;}});
    const volumeLabel=document.createElement('label'),volume=document.createElement('input'),volumeValue=document.createElement('output');
    volume.type='range';volume.id='audioVolume';volume.min='0';volume.max='100';volume.step='1';volume.value=localStorage.getItem('replayAudioVolume')||'50';volume.setAttribute('aria-label','Replay audio volume');volume.style.width='100px';
    volumeLabel.append(document.createTextNode('Volume '),volume,volumeValue);volumeLabel.style.whiteSpace='nowrap';audioControls.append(volumeLabel);
    volume.oninput=()=>{weaponAudio.setVolume(Number(volume.value)/100);volumeValue.textContent=volume.value+'%';localStorage.setItem('replayAudioVolume',volume.value);};volume.oninput();
    const audioSettings=document.createElement('details'),audioSummary=document.createElement('summary');audioSummary.textContent='Audio mix';audioSettings.append(audioSummary);audioSettings.style.position='relative';
    const audioPanel=document.createElement('div');audioPanel.style.cssText='position:absolute;bottom:28px;right:0;min-width:230px;background:#122031;padding:12px;border:1px solid #456;z-index:20';audioSettings.append(audioPanel);
    for(const [name,label]of Object.entries({weapons:'Weapons',effects:'Impacts / explosions',footsteps:'Footsteps',environment:'Map environment',announcer:'Announcer'})){const row=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.checked=savedPreference('audio:'+name,true);input.onchange=()=>{weaponAudio.setCategory(name,input.checked?1:0);savePreference('audio:'+name,input.checked);};if(!input.checked)weaponAudio.setCategory(name,0);row.append(input,document.createTextNode(' '+label));row.style.display='block';audioPanel.append(row);}
    const audioPerspective=document.createElement('select');audioPerspective.id='audioPerspective';audioPerspective.setAttribute('aria-label','Audio listening perspective');for(const [value,label]of [['player','Listen as selected player'],['camera','Listen from camera']]){const o=document.createElement('option');o.value=value;o.textContent=label;audioPerspective.append(o);}audioPanel.append(audioPerspective);
    {const savedPerspective=localStorage.getItem('replayAudioPerspective');if(savedPerspective==='player'||savedPerspective==='camera')audioPerspective.value=savedPerspective;}
    audioPerspective.addEventListener('change',()=>{try{localStorage.setItem('replayAudioPerspective',audioPerspective.value);}catch{}});
    audioControls.append(audioSettings);
    // The open panel rises past the timeline's top edge: lift the footer over the resize handle and the stage overlays (the native view is cut by the holes report).
    audioSettings.addEventListener('toggle',()=>{audioControls.closest('footer').style.zIndex=audioSettings.open?'200':'';});
    const audioEvidence=document.createElement('small');audioEvidence.id='audioEvidence';audioEvidence.style.display='block';audioPanel.append(audioEvidence);
    window.HaloReplayAudioDebug=weaponAudio;
    // The on/off choice is remembered: audio left on in the last run comes back on at the next launch (restoreAudio below).
    let audioRestorePending=null;
    const setAudioOn=async on=>{
      if(audioRestorePending){audioRestorePending();audioRestorePending=null;}
      audioButton.disabled=true;
      try{if(!on){if(weaponAudio.enabled)weaponAudio.disable();}else if(!weaponAudio.enabled){weaponAudio.setTimeline(animatedBeta.actions,medalHud.timeline);await weaponAudio.enable();syncAudio();}}
      catch(error){audioStatus.textContent=error.message;}
      finally{audioButton.disabled=false;audioButton.setAttribute('aria-pressed',String(weaponAudio.enabled));audioButton.textContent=weaponAudio.enabled?'Mute audio':'Audio: Off';}
    };
    audioButton.onclick=()=>{const on=!weaponAudio.enabled;savePreference('audio:on',on);return setAudioOn(on);};
    const restoreAudio=()=>{
      if(!savedPreference('audio:on',false)||weaponAudio.enabled)return;
      // An AudioContext cannot start before the page has had a click or key press; until then wait for the first one.
      if(navigator.userActivation?.hasBeenActive!==false){void setAudioOn(true);return;}
      audioStatus.textContent='Audio turns on at your first click';
      const start=event=>{if(event.target===audioButton)return;void setAudioOn(true);};
      const events=['pointerdown','keydown'];for(const type of events)window.addEventListener(type,start,{capture:true});
      audioRestorePending=()=>{for(const type of events)window.removeEventListener(type,start,{capture:true});};
    };
    window.addEventListener('pagehide',()=>weaponAudio.disable());
    window.HaloLocalVisuals?.attach(renderer, map, () => { dirty = true; });
    let followSmooth = null, lastCameraTick = 0, cameraSmoothing = false;
    const camera = { mode: '3d', center: [0, 0, 0], scale: 10, azimuth: -.45, elevation: .65 };
    // Sequence of the orbit camera last streamed to the native view (streamOrbitCamera); later page loads start higher.
    let orbitStreamSeq = Date.now() * 1000;
    let heatView = false, heatSettings = null, heatResult = null, lastHeatAt = 0;
    let showProjectiles = savedPreference('viewProjectiles', true);
    let showTracers = savedPreference('viewTracers', false);
    let showVitals = savedPreference('viewVitals', false), showBlasts = savedPreference('viewBlasts', false), showRanges = savedPreference('viewRanges', false);
    const combatOverlay = window.HaloCombatOverlays;
    $('viewVitals').disabled = replay.vitalityVersion !== 1;
    $('viewBlasts').disabled = replay.blastVersion !== 1 || !replay.blastSupported;
    if ($('viewVitals').disabled) $('viewVitals').title = 'Reopen this film to decode health and shield values';
    if ($('viewBlasts').disabled) $('viewBlasts').title = replay.blastVersion !== 1 ? 'Reopen this film to decode grenade effects' : 'Blast ranges are unavailable for this map revision';
    $('viewVitals').onclick = () => {
      showVitals = !showVitals;
      $('viewVitals').classList.toggle('active', showVitals);
      $('viewVitals').setAttribute('aria-pressed', String(showVitals));
      $('vitalityHud').hidden = !showVitals;
      savePreference('viewVitals', showVitals);
      dirty = true;
    };
    $('viewBlasts').onclick = () => {
      showBlasts = !showBlasts;
      $('viewBlasts').classList.toggle('active', showBlasts);
      $('viewBlasts').setAttribute('aria-pressed', String(showBlasts)); savePreference('viewBlasts', showBlasts); dirty = true;
    };
    // Weapon range overlay (slice/shot-range-overlay.js): drawn by the 3D frame from its shot inputs.
    $('viewRanges').disabled = replay.tracerVersion !== 1;
    if ($('viewRanges').disabled) $('viewRanges').title = 'Reopen this film to decode weapon-fire events';
    $('viewRanges').onclick = () => {
      showRanges = !showRanges;
      $('viewRanges').classList.toggle('active', showRanges);
      $('viewRanges').setAttribute('aria-pressed', String(showRanges)); savePreference('viewRanges', showRanges); dirty = true;
    };
    $('viewTracers').disabled = replay.tracerVersion !== 1;
    if (replay.tracerVersion !== 1) $('viewTracers').title = 'Reopen this film to decode weapon-fire events';
    $('viewTracers').onclick = () => {
      showTracers = !showTracers;
      $('viewTracers').classList.toggle('active', showTracers);
      $('viewTracers').setAttribute('aria-pressed', String(showTracers)); savePreference('viewTracers', showTracers); dirty = true;
    };
    $('viewProjectiles').disabled = ![1,2].includes(replay.projectileVersion);
    if ($('viewProjectiles').disabled) $('viewProjectiles').title = 'Reopen this film to decode projectile tracks';
    $('viewProjectiles').onclick = () => {
      showProjectiles = !showProjectiles;
      $('viewProjectiles').classList.toggle('active', showProjectiles);
      $('viewProjectiles').setAttribute('aria-pressed', String(showProjectiles)); savePreference('viewProjectiles', showProjectiles); dirty = true;
    };
    // A saved overlay stays off for films that lack its decoded data.
    showTracers &&= !$('viewTracers').disabled; showVitals &&= !$('viewVitals').disabled; showBlasts &&= !$('viewBlasts').disabled; showRanges &&= !$('viewRanges').disabled;
    $('vitalityHud').hidden = !showVitals;
    for(const id of ['viewProjectiles','viewTracers','viewVitals','viewBlasts','viewRanges']) {
      const active={viewProjectiles:showProjectiles,viewTracers:showTracers,viewVitals:showVitals,viewBlasts:showBlasts,viewRanges:showRanges}[id];$(id).classList.toggle('active',active);$(id).setAttribute('aria-pressed',String(active));
    }
    // Native 3D view: the page's own HUD overlays (kill feed, medals) reach the host as CHUD layers (native-page-hud.js).
    if(window.HaloPrototype?.nativeView===true)import('./native-page-hud.js').then(()=>{dirty=true;}).catch(e=>{window.nativePageHudError=String(e?.message||e);});
    const nativeKillFeed=window.HaloNativeKillFeed.attach($('killFeed'),()=>{dirty=true;});
    let killFeedEmpty = false;
    const matchTimeline=window.HaloMatchUi.compile(replay);
    const playerNavpoints=new window.HaloPlayerNavpointRenderer.Renderer($('stage'),()=>{dirty=true;});
    playerNavpoints.canvas.style.zIndex='4';
    // The names/arrows toggle is an orbit-view declutter. First-person and
    // follow views keep the native call signs the engine draws there.
    let navpointView='map';
    const syncNavpointVisibility=()=>{playerNavpoints.canvas.hidden=selected==null||!playerInfoVisible()||navpointView==='map'&&!$('playerLabels').checked;};
    syncNavpointVisibility();
    $('playerLabels').addEventListener('input',()=>{
      syncNavpointVisibility();
      dirty=true;
    });
    $('stage').append(xrayCanvas);
    const navpointRoster=window.HaloRoster.forReplay(replay);
    const navpointSkin=window.HaloPlayerNavpointData?.maps?.[replay.map.sha256.toLowerCase()]?.skins?.find(s=>s.type===0);
    let navpointCanvasEmpty=false;
    // atClock/atOrder: the frame the labels belong to. The isolated 3D frame presents a tick behind
    // the transport, so its navpoints are drawn for the presented frame rather than the transport clock.
    function updatePlayerNavpoints(view,viewKey,frame,atClock=clock,atOrder=order) {
      if(view!==navpointView){navpointView=view;syncNavpointVisibility();}
      // Team-relative HUD markers require an inspected player, not the camera's
      // retained playback target. Discard its packet when selection is empty.
      if(selected==null)frame=null;
      const runtimeFrame=frame&&viewKey&&frame.clock===atClock&&frame.order===atOrder&&frame.selectedPlayerId===selected&&frame.view===view;
      const hasLabels=runtimeFrame&&window.HaloPlayerNavpointRenderer.runtimeLabels(frame,navpointRoster,[atClock,atOrder],navpointSkin).length>0;
      // A missing native packet or runtime label has no canvas pixels to
      // redraw. Clear once when the last visible label disappears.
      if(!runtimeFrame&&!hasLabels&&navpointCanvasEmpty)return;
      playerNavpoints.update(replay,atClock,atOrder,selected,view,navpointRoster,viewKey,frame);
      navpointCanvasEmpty=playerNavpoints.diagnostics.submitted===0;
    }
    window.HaloPlayerNavpointDiagnostics=()=>playerNavpoints.diagnostics;
    // Multi-view tiles the host draws (native-only mode, multi-view.js tilePlayers): each other shown player's own labels (their
    // teammates' call signs, objective navpoints), from the tile's label packet (preview.js nativeTileViewList, the tile's camera),
    // as a page HUD layer of that player drawn by the host in the player's cell (player-navpoint-renderer.js drawTile). 12-03.
    const tileNavpointPlayers=new Set();
    function updateTileNavpoints(frames){
      const tiles=window.HaloMultiView?.tilePlayers?.()??[];
      for(const id of [...tileNavpointPlayers])if(!tiles.includes(id)){playerNavpoints.clearTile(id);tileNavpointPlayers.delete(id);}
      for(const id of tiles){const f=frames?.[String(id)]??null;tileNavpointPlayers.add(id);playerNavpoints.drawTile(id,replay,f,navpointRoster,f?[f.clock,f.order]:null,f?.size);}
    }
    window.HaloTileNavpointDiagnostics=()=>playerNavpoints.tileDiagnostics();
    const medalHud=window.HaloMedalHud.attach($('stage'),replay,()=>{dirty=true;});
    let medalHudEmpty = false;
    // The film holds medal events for its recording player only; the other players' medals are reconstructed from kills
    // (medal-timeline.js reconstruct). Applied now for the name-free medals and again when the map's weapon-state.json
    // (damage names: the weapon medals) arrives or changes.
    let medalWeaponState;
    function syncReconstructedMedals() {
      const weaponState = renderer.localSceneSource?.weaponStateAssets ?? null;
      if (weaponState === medalWeaponState) return;
      medalWeaponState = weaponState;
      try { window.HaloMedals.applyReconstruction(medalHud.timeline, replay, deathRecords, weaponState); } catch (error) { window.reconstructedMedalsError = String(error?.message || error); }
      dirty = true;
    }
    syncReconstructedMedals();
    function updateKillFeed(entries, countdown) {
      // A hidden, empty HUD has no pixels or text to advance. Its next visible
      // notice still draws immediately, and the last notice clears once.
      // Message flash colours follow the watched unit's CHUD skin: default (Spartan) or dervish (Elite).
      const species=(window.HaloAnimatedFrameApi?.()??document.querySelector('.animated-beta-frame')?.contentWindow?.slicePreview)?.state?.hud?.unitHud?.species;
      if (entries.length || countdown || !killFeedEmpty) nativeKillFeed.update(entries,$('stage'),animatedBeta.enabled,countdown,species==='elite'?'dervish':'default');
      killFeedEmpty=!entries.length&&!countdown;
    }
    function updateMedalHud(medals) {
      if (medals.length || !medalHudEmpty) medalHud.update(selected,clock,order,animatedBeta.enabled);
      medalHudEmpty=!medals.length;
    }
    const notificationTimeline=window.HaloNotifications.compile(replay);
    window.HaloNotificationDebug=notificationTimeline;
    // Multi-view tiles the host draws (native-only mode, multi-view.js tilePlayers): each other shown player's own notices and
    // medals, as the selected player gets them above, recorded as page HUD layers of that player (native-page-hud.js layer
    // groups) and drawn by the host in that player's cell. A player leaving the grid empties their layers once.
    const tileHudPlayers=new Set();
    // baseFeed: this tick's P.killFeed (viewer-independent), computed once by the caller; each tile copies it for its own texts.
    // Flash type of a feed row (native-kill-feed.js flashColor): every native message has one (the post's display context).
    // Medal text is the watched player's own flavor event (cause-player rows: context 0, self). A reconstructed death
    // notice takes the context of the row it stands in for: self for the viewer's own kill or death, friendly for a
    // teammate's kill (gen_kill_cause_team, context 1), enemy for a teammate's death (gen_kill_effect_team and
    // gen_suicide_cause_team, context 2); neutral where no native row exists (no viewer, or neither team is the viewer's).
    function teamAt(playerId,key){let team=null;for(const t of replay.tracks)if(t.playerId===playerId&&P.beforeOrAt(t.start,key[0],key[1])&&Number.isInteger(t.team))team=t.team;return team;}
    function deathFlash(death,viewer){
      if(viewer==null)return 'neutral';
      if(death.playerId===viewer||death.killer?.playerId===viewer)return 'self';
      const team=teamAt(viewer,death.start);if(team==null)return 'neutral';
      const victim=Number.isInteger(death.track?.team)?death.track.team:teamAt(death.playerId,death.start),killer=death.killer?teamAt(death.killer.playerId,death.start):null;
      return death.killer&&!death.killer.suicide&&killer===team&&victim!==team?'friend':victim===team?'enemy':'neutral';
    }
    function tileFeed(viewer,recent,baseFeed){
      const feed=baseFeed.map((item,i)=>({...item,text:window.HaloNativeKillFeed.message(recent[i],clock,order,viewer)}));
      const medalMessages=medalHud.timeline.events.filter(m=>m.text&&m.playerId===viewer&&P.beforeOrAt(m.key,clock,order)&&clock-m.key[0]<8*rate).map(m=>({key:m.key,text:m.text,opacity:1,flash:'self'}));
      const pickupMessages=window.HaloNativeKillFeed.equipmentPickups(replay,viewer,clock,order,rate).concat(window.HaloNativeKillFeed.weaponPickups(replay,viewer,clock,order,rate));
      const notices=window.HaloNotifications.sample(notificationTimeline,viewer,clock,order,rate);
      const deathMessages=feed.map((item,i)=>({...item,key:recent[i].start,flash:deathFlash(recent[i],viewer)})).filter((item,i)=>!window.HaloNativeKillFeed.deathNotice(notices,recent[i]));
      const hudResets=window.HaloMedals?.hudUnitChanges?.(replay,viewer)??[];
      const messages=window.HaloNativeKillFeed.slots(deathMessages.concat(medalMessages,pickupMessages,notices),clock,order,rate,undefined,hudResets);
      const death=activeDeath(viewer);
      return {messages,respawn:death?window.HaloNativeKillFeed.respawn(death,clock,order,replay):stateRecentlyStarted(true)};
    }
    // "Welcome!" state message (native-kill-feed.js recentlyStarted) for a living watched player: the round start is the
    // match-state timeline's epoch (match-ui.js: the round-state change that stamps engine globals +0xE11C).
    function stateRecentlyStarted(focused,at=clock,atOrder=order){
      if(!focused)return null;
      const state=window.HaloMatchUi.stateAt(matchTimeline,at,atOrder);
      return window.HaloNativeKillFeed.recentlyStarted(state?.epoch??null,true,at,atOrder,rate);
    }
    function updateTileHuds(recent,feedOf){
      const tiles=window.HaloMultiView?.tilePlayers?.()??[],baseFeed=tiles.length?feedOf():[];
      for(const id of [...tileHudPlayers])if(!tiles.includes(id)){nativeKillFeed.updateTile?.(id,[],null);medalHud.updateTile?.(id,null,order);tileHudPlayers.delete(id);}
      for(const id of tiles){tileHudPlayers.add(id);const f=tileFeed(id,recent,baseFeed);nativeKillFeed.updateTile?.(id,f.messages,f.respawn);medalHud.updateTile?.(id,clock,order);}
    }
    window.HaloMedalDebug=medalHud;
    const players = new Map(), selectedPlayer = () => replay.players.find(p => p.identifier === selected);
    const bounds = replay.viewBounds.map((a, i) => [a[0] - (i === 2 ? 8 : 10), a[1] + (i === 2 ? 8 : 10)]);
    const heatmap = new window.HaloHeatmap(replay, bounds);
    const options = () => ({ order, rate, interpolate: $('interpolate').checked, maxGap: Number($('maxGap').value), seconds: $('trailLength').value === 'all' ? Infinity : Number($('trailLength').value) });
    const isSelected = s => s.track.playerId === selected && s.track.slot >= 0;
    const selectedState = () => snapshot?.controlled.find(isSelected);
    const cameraState = () => snapshot?.controlled.find(s=>s.track.playerId===cameraPlayerId()&&s.track.slot>=0);
    const followAimAngles = s => {
      const d = s?.aim?.direction;
      if (!d || s.status === 'stale') return null;
      const length = Math.hypot(...d) || 1, direction = d.map(v => v / length);
      const pitch = Math.asin(Math.max(-1, Math.min(1, direction[2])));
      return { direction, azimuth: Math.atan2(direction[0], direction[1]), elevation: -pitch };
    };
    const angleDelta = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
    // A final death has no recorded respawn (respawn: null) and stays active.
    const activeDeath = id => deathRecords.find(d => d.playerId === id && P.beforeOrAt(d.start, clock, order) && (!d.respawn || !P.beforeOrAt(d.respawn, clock, order)));
    const countdown = (d,atClock=clock) => d.respawn ? `${Math.max(0, (d.respawn[0] - atClock) / rate).toFixed(1)}s to respawn` : 'No respawn recorded';
    const format = (v, digits = 2) => Number.isFinite(v) ? v.toFixed(digits) : '—';
    const timeText = c => { const seconds = Math.max(0, (c - replay.firstClock) / rate); return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(3).padStart(6, '0')}`; };
    $('duration').textContent = timeText(replay.lastClock);
    function textElement(tag, text, className) { const e = document.createElement(tag); e.textContent = text; if (className) e.className = className; return e; }
    const objectiveRows = new Map();
    let scoreboardState = null;
    let renderedTeamScores = [];
    function setScoreboardVisible(visible) {
      $('objectiveHud').hidden = !visible;
      $('stage').classList.toggle('has-objectives', visible);
      $('viewScoreboard').classList.toggle('active', visible);
      $('viewScoreboard').setAttribute('aria-pressed', String(visible));
    }
    {
      setScoreboardVisible(savedPreference('viewScoreboard', false));
      $('viewScoreboard').onclick = () => { const visible = $('objectiveHud').hidden; setScoreboardVisible(visible); savePreference('viewScoreboard', visible); };
      $('hillToggle').hidden = !objectiveData || objectiveData.mode !== undefined && ![1, 2, 3, 4].includes(objectiveData.mode);
      for (const p of replay.players) {
        const row = textElement('tr', '', 'scoreboard-player-row');
        const team = replay.teamSummary.find(t => t.playerId === p.identifier)?.teams?.[0];
        if (teamColors[team]) row.style.color = `rgb(${teamColors[team]})`;
        const name = textElement('th', p.gamertag); name.scope = 'row'; name.title = p.gamertag;
        const choose=textElement('button',p.gamertag);choose.type='button';choose.title='Jump to '+p.gamertag;choose.onclick=()=>selectPlayer(p.identifier);name.replaceChildren(choose);
        const cells = ['score', 'kills', 'deaths', 'killDeathRatio', 'shotsFired', 'damageDone', 'damageTaken', 'damageRatio'].map(() => textElement('td', '—'));
        row.append(name, ...cells); $('objectiveRoster').append(row); objectiveRows.set(p.identifier, { row, cells });
      }
      $('showHill').onchange = () => { dirty = true; };
    }
    function updateObjectives() {
      objectiveState = window.HaloObjectives.sample(objectiveData, clock, order, replay, options());
      scoreboardState = window.HaloScoreboard.sample(replay, clock, order);
      const board = scoreboardState;
      setText($('scoreboardMode'), board.mode + (board.ended ? ' · Final' : ' · Current replay time'));
      const damageUnits=$('damageUnits'),damagePolicy=board.damagePolicy || 'No recorded combat data in this cache.';
      if(damageUnits.title!==damagePolicy)damageUnits.title=damagePolicy;
      setText($('scoreboardStatus'), (board.available ? 'Kills/deaths: recorded counters. Damage: quantized film amounts; not MCC damage points. ' : 'Combat data unavailable. Reopen the film in the desktop app to decode it. ') + 'Shots fired is a lower bound from recorded fire events (≥); some local shots are missing.');
      for (const p of board.players) {
        const entry = objectiveRows.get(p.identifier);
        const values = [
          ...[p.score, p.kills, p.deaths].map(v => v === null ? '—' : String(v)),
          window.HaloScoreboard.formatRatio(p.kills, p.deaths),
          p.shotsFired === null ? '—' : '≥' + p.shotsFired,
          ...[p.damageDone, p.damageTaken].map(v => v === null ? '—' : '≈' + v.toFixed(1)),
          window.HaloScoreboard.formatRatio(p.damageDone, p.damageTaken),
        ];
        values.forEach((v, i) => setText(entry.cells[i], v));
        const isSelected=p.identifier===selected,inHill=!!objectiveState?.mask&&!!(objectiveState.mask&(1<<p.slot));
        if(entry.row.classList.contains('selected')!==isSelected)entry.row.classList.toggle('selected',isSelected);
        if(entry.row.classList.contains('in-hill')!==inHill)entry.row.classList.toggle('in-hill',inHill);
      }
      const teamScores=$('teamScores');
      if(board.teams.length!==renderedTeamScores.length||board.teams.some((t,i)=>t.team!==renderedTeamScores[i].team||!Object.is(t.score,renderedTeamScores[i].score))){
        const teams=board.teams.map(t=>{
          const e=textElement('div','');
          e.style.color=`rgb(${teamColors[t.team]||[192,200,211]})`;
          e.append(textElement('span',teamNames[t.team]||`Team ${t.team}`),textElement('strong',String(t.score)));return e;
        });
        teamScores.replaceChildren(...teams);
        renderedTeamScores=board.teams.map(t=>({team:t.team,score:t.score}));
      }
      const noTeams=!board.teams.length;
      if(teamScores.hidden!==noTeams)teamScores.hidden=noTeams;
      const secondsLeft = objectiveState?.gameSecondsRemaining ?? board.gameSecondsRemaining;
      setText($('gameTimer'), secondsLeft === null ? '—' : secondsLeft < 0 ? 'No limit' : `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`);
      setText($('gameTimerLabel'), board.ended ? 'TIME LEFT AT FINISH' : 'GAME TIME LEFT');
      for (const id of ['hillPhase', 'hillTimer', 'hillStatus', 'hillOccupants', 'objectivePlayer', 'objectivePoints']) $(id).hidden = !objectiveState;
      if (!objectiveState) return;
      const s = objectiveState, player = selectedPlayer();
      if (objectiveData.mode !== undefined && objectiveData.mode !== 4) {
        for (const id of ['hillPhase', 'hillTimer', 'hillOccupants', 'objectivePlayer', 'objectivePoints']) $(id).hidden = true;
        $('hillStatus').hidden = ![1, 2, 3].includes(objectiveData.mode);
        const notice=window.HaloNotifications.sample(notificationTimeline,(animatedBeta.enabled||followCamera)?selected:null,clock,order,rate).filter(n=>[3,4,10].includes(n.category)).at(-1);
        // Assault slots: replicated G+F81E/F80C/F7E8 (game-mode-state.js cites halo3.dll).
        const modeData=objectiveData.mode===2?window.HaloGameModeState?.forReplay(replay):null;
        const bombs=modeData?window.HaloGameModeState.assaultSlots(replay,modeData,clock,order,rate):[];
        const bombText=bombs.map(b=>`${b.slot===8?'Neutral':teamNames[b.slot]||`Team ${b.slot}`} bomb ${b.armed?`armed · fuse ${b.fuseSeconds??'—'}/${b.fuseLimitSeconds??'—'} s`:b.armingFraction===null?'arming':`arming ${Math.floor(b.armingFraction*100)}%`}`).join(' · ');
        $('hillStatus').textContent = [notice?.text,bombText,s.status].filter(Boolean).join(' · ');
        $('hillStatus').title = objectiveData.mode===2?(modeData?'Recorded Assault notices, bomb positions and replicated arming/fuse state (no local Assault film verifies this).':'Recorded Assault notices and bomb positions. Replicated arming/fuse state is unavailable for this film.'):'';
        return;
      }
      const gameSeconds = s.gameSecondsRemaining;
      $('gameTimer').textContent = gameSeconds === null ? '—' : gameSeconds < 0 ? 'No limit' : `${Math.floor(gameSeconds / 60)}:${String(gameSeconds % 60).padStart(2, '0')}`;
      $('gameTimerLabel').textContent = s.ended ? 'TIME LEFT AT FINISH' : 'GAME TIME LEFT';
      $('hillPhase').textContent = s.ended ? 'FINAL SCORE' : `Hill ${s.hill?.hill ?? '—'} / ${objectiveData.hills.length}`;
      const seconds = Math.max(0, Math.ceil((s.hillTicksRemaining ?? ((s.phase?.moveClock ?? clock) - clock)) / rate));
      $('hillTimer').textContent = s.ended ? '' : `Moves in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
      $('hillPhase').title = objectiveData.inference || '';
      $('hillStatus').textContent = s.status; $('hillStatus').style.color = `rgb(${s.color})`;
      $('hillOccupants').textContent = s.occupants.map(p => p.name).join(' · ') || (s.ended ? 'Recorded round totals' : s.mask === null ? 'No occupancy update yet' : 'No players in the hill');
      $('objectivePlayer').textContent = player?.gamertag ?? 'Selected player';
      $('objectivePoints').textContent = `${s.playerScoresById[player?.identifier] ?? 0} pts`;
    }
    const playbackController=createPlaybackCommands({
      // Keep existing render readers intact; commands are the sole writers of
      // these three values after their declaration.
      state:{get clock(){return clock;},set clock(value){clock=value;},
        get order(){return order;},set order(value){order=value;},
        get playing(){return playing;},set playing(value){playing=value;}},
      firstClock:replay.firstClock,lastClock:replay.lastClock,records:replay.records,
      recordIndex:(atClock,atOrder)=>P.lastIndex(recordKeys,atClock,atOrder),startClock,
      transport,audio:weaponAudio,dolly:()=>dolly,
      effects:{
        playLabel:value=>{$('play').textContent=value?'Pause':'Play';},
        resetFrameTime:()=>{lastTime=performance.now();},
        invalidate:()=>{dirty=true;},
        beginSeek(){
          markPlaybackInteraction();playerNavpoints.resetRuntime('seek');navpointCanvasEmpty=false;
          if(window.HaloPrototype?.pipelineReadiness||window.HaloPrototype?.pipelineQueries||window.HaloPrototype?.pipelineBackground){
            const p=window.HaloFramePipeline??={epoch:0,sequence:0};p.epoch++;p.reason='seek';
          }
        },
        endSeek({clock,order,preservePlaying}){
          followSmooth=null;lastCameraTick=0;lastTime=performance.now();dirty=true;lastPanelTime=0;
          if(window.HaloFrameTrace?.enabled)window.HaloFrameTrace.record('seek',{clock,order:Number.isFinite(order)?order:null,preservePlaying});
        }
      }
    });
    const {pause,seek,play,toggle:togglePlay,previous,next,start}=playbackController.commands;
    Object.defineProperty(window,'HaloPlaybackCommands',{value:playbackController.commands,configurable:true});
    function startClock() {
      return Math.min(...replay.tracks.filter(t => t.slot >= 0 && t.positions.length).map(t => t.positions[0][0]));
    }
    function fit() {
      camera.center = replay.viewBounds.map(a => (a[0] + a[1]) / 2);
      const w = $('stage').clientWidth, h = $('stage').clientHeight;
      const extent = replay.viewBounds.map(a => a[1] - a[0]);
      camera.scale = Math.max(1, Math.min(Math.max(60, w - 100) / (extent[0] + 8), Math.max(60, h - 160) / (extent[1] + 8)));
      if (camera.mode === '3d') camera.scale = Math.max(1, Math.min(Math.max(60, w - 100), Math.max(60, h - 160)) / (Math.max(...extent) + 8));
      $('follow').checked = false; fitted = true; dirty = true;
    }
    function focus() {
      const s = selectedState();
      if (s?.position && s.status !== 'stale') { camera.center = [...s.position]; camera.scale = Math.min($('stage').clientWidth, $('stage').clientHeight) / 15; fitted = false; dirty = true; }
    }
    // fromGrid: the pick comes from the multi-view grid (a tile, its number key, the auto director). The grid's tiles are the
    // picture, not an information overlay, so they still pick in clean feed; any other pick is the viewer's own and takes
    // over from the auto director, which would otherwise select its shot again on the next frame.
    function selectPlayer(id,fromGrid=false) {
      if(presentation.cleanFeed&&!fromGrid)return;
      if(!fromGrid&&window.HaloMultiView?.active&&window.HaloMultiView.autoState?.on)window.HaloMultiView.setAuto(false);
      markPlaybackInteraction();
      selected = id; lastPanelTime = 0; lastHeatAt = 0; dirty = true;
      syncNavpointVisibility();
      if(id!=null)cameraTarget=id;
      document.body.classList.toggle('no-player-selected',id==null);
      $('deselectPlayer').disabled=id==null;
      followSmooth = null; lastCameraTick = 0;
      snapshot = P.stateAt(replay, clock, options());
      if(!followCamera&&!freeCamera&&(!animatedBeta.enabled||animatedBeta.orbiting)) {
        // Changing the inspected player should recenter the orbit without
        // discarding scroll-wheel zoom chosen by the viewer.
        const orbitScale=animatedBeta.orbiting?camera.scale:null;
        focus();
        if(orbitScale!==null)camera.scale=orbitScale;
        const death=activeDeath(id);
        if((!selectedState()?.position||selectedState().status==='stale')&&death?.position){camera.center=[...death.position];fitted=false;}
      }
      eventTimeline.select(id);
    }
    function deselectPlayer() {
      if(presentation.cleanFeed)return;
      // Overview tracking stops without recentering. Explicit player cameras
      // retain their target, independently of the inspection panel.
      $('follow').checked=false;
      selectPlayer(null);
      updatePanels();
    }
    function stopFollowCamera() {
      if (!followCamera) return;
      if(animatedBeta.following)animatedBeta.disable();
      followCamera = false; camera.thirdPerson = false; $('thirdPersonCamera').setAttribute('aria-pressed', 'false'); camera.perspective = false; $('followCamera').setAttribute('aria-pressed', 'false');
      $('xray').disabled = false;
      for (const id of ['floorMode', 'sliceHeight', 'sliceWidth']) $(id).disabled = false;
      if (savedXray !== null) $('xray').checked = savedXray;
      savedXray = null;
      updateViewControls();
    }
    function stopFreeCamera() {
      if (!freeCamera) return;
      freeCamera = false;
      dolly?.setFree(false);
      $('freeCamera').setAttribute('aria-pressed', 'false');
      $('stage').classList.remove('free-camera');
      if (animatedBeta.following) animatedBeta.disable();
      camera.perspective = false;
      updateViewControls();
    }
    function updateViewControls() {
      const mode = camera.mode;
      $('showSpawnInfluence').disabled=followCamera||(animatedBeta.enabled&&!animatedBeta.orbiting);
      spawnInfluence.setVisible(!$('showSpawnInfluence').disabled&&$('showSpawnInfluence').checked);
      if(followCamera||(animatedBeta.enabled&&!animatedBeta.orbiting))spawnPrediction.clear();
      for (const m of ['2d', '3d']) { const active = (!animatedBeta.enabled || animatedBeta.orbiting) && mode === m; $('view' + m).classList.toggle('active', active); $('view' + m).setAttribute('aria-pressed', String(active)); }
      $('viewHeatmap').classList.toggle('active', heatView); $('viewHeatmap').setAttribute('aria-pressed', String(heatView));
      $('heatControls').hidden = $('heatLegend').hidden = !heatView;
      $('stage').classList.toggle('heat-view', heatView); $('stage').classList.toggle('heat-players', nativeHeatOrbit());
      $('overlay').setAttribute('aria-label', heatView ? 'Time-weighted player presence heatmap' : 'Player positions, facing and trails');
      $('viewCaption').textContent = (map.hasGeometry === false ? 'TRACKS ONLY · ' : '') + (mode === '2d' ? 'TOP-DOWN / X–Y' : freeCamera ? 'FREECAM / Z UP' : 'ORBIT / Z UP') + (heatView ? ' · PRESENCE HEATMAP' : '');
      $('mapHelp').textContent = mode === '2d' ? 'WASD or drag to pan · Scroll to zoom · Click a player to select' : freeCamera ? 'WASD move · Q/E or PgDn/PgUp down/up · Shift faster · Drag to look · Scroll forward/back' : 'WASD move · Q/E or PgDn/PgUp down/up · Shift faster · Drag to orbit · Scroll to zoom';
      if(mode==='2d'||heatView&&!nativeHeatOrbit())renderer.ensureLocalScene?.().catch(()=>{});
    }
    function switchView(mode,firstPerson=false) {
      markPlaybackInteraction();
      if(!firstPerson){leaveGrid();animatedBeta.disable();}
      stopFollowCamera();
      stopFreeCamera();
      camera.mode = mode; lastHeatAt = 0;
      updateViewControls();
      if (fitted) fit(); dirty = true;
    }
    for (const p of replay.players) {
      const b = document.createElement('button'); b.className = 'player'; b.style.setProperty('--player', `rgb(${colors[p.slot % colors.length]})`);
      b.append(textElement('span', '', 'dot'));
      const label = document.createElement('span'), status = textElement('small', '');
      const detail = textElement('span', 'Awaiting unit', 'player-detail'), respawn = textElement('span', '', 'player-respawn');
      respawn.hidden = true; status.append(detail, respawn);
      label.append(textElement('strong', p.gamertag), status);
      // New-look roster extras (ui-modern.css): recorded K/D and shield/health rails.
      const rails = textElement('span', '', 'm-only m-rails'); rails.append(textElement('i', '', 'm-shield'), textElement('i', '', 'm-health')); label.append(rails);
      b.append(label, textElement('span', '—', 'm-only m-kd')); b.onclick = () => selectPlayer(p.identifier); $('roster').append(b); players.set(p.identifier, b);
    }
    const modernLook = () => document.documentElement.classList.contains('ui-modern');
    const rosterTeamHeads = new Map();
    $('playerCount').textContent = `${replay.players.length} recorded`;
    const mapLabel = window.Halo3MapNames.display(map.name);
    $('mapName').firstChild.textContent = mapLabel + ' ';
    document.title = `${mapLabel} · MCCTheaterViewer`;
    $('mapStats').textContent = `${map.hasGeometry === false ? 'Coordinate grid — no map mesh' : map.triangleCount.toLocaleString() + ' triangles'} · ${replay.counts.explicitPositions.toLocaleString()} position samples`;
    if (map.hasGeometry === false) { $('replayNotice').textContent = `No verified geometry for ${mapLabel}. Showing recorded world-coordinate tracks; the grid is not the map layout. Film time uses 60 ticks/s; rendering follows display refresh.`; $('viewCaption').textContent = 'TRACKS ONLY · TOP-DOWN / X–Y'; }
    const recordedTeams = [...new Set(replay.tracks.map(t => t.team).filter(t => Number.isInteger(t) && t >= 0 && t < 8))].sort();
    for (const team of recordedTeams) { const label = textElement('span', teamNames[team]); label.style.color = `rgb(${teamColors[team]})`; $('teamLegend').append(label); }
    for (const team of recordedTeams) {
      const head = textElement('div', '', 'm-only m-team-head'), score = textElement('strong', '—');
      head.style.setProperty('--m-order', String(team * 2)); head.style.color = `rgb(${teamColors[team]})`;
      head.append(textElement('span', teamNames[team] + ' team'), score); $('roster').append(head); rosterTeamHeads.set(team, score);
    }
    for (const team of recordedTeams) { const option = textElement('option', teamNames[team] + ' team'); option.value = String(team); $('heatScope').append(option); }
    if (!recordedTeams.length) $('teamLegend').textContent = 'No supported recorded team values';
    $('timeline').min = replay.firstClock; $('timeline').max = replay.lastClock;
    const eventTimeline=window.HaloEventTimeline.attach($('eventTimeline'),replay,event=>{
      // Show the lead-in to the action without interrupting the current transport.
      seek(event.clock - rate * 0.5, {preservePlaying:true});selectPlayer(event.playerId);
    });
    eventTimeline.select(selected);
    // Team colours follow the roster's recorded-team mode; FFA uses the slot palette.
    const matchAnalysis=window.HaloMatchAnalysis.attach($('matchAnalysis'),replay,{
      deaths:deathRecords,medals:window.HaloMedals?.compile(replay).events||[],mapName:mapLabel,
      color:(team,slot)=>Number.isInteger(team)&&teamColors[team]&&(slot===null||$('colorMode').value==='team')?teamColors[team]:colors[(slot??0)%colors.length],
      teamName:team=>teamNames[team]?teamNames[team]+' team':'Team '+team,
      onSeek:(c,atOrder=Infinity)=>seek(c,{order:atOrder,preservePlaying:true}),onSelect:id=>selectPlayer(id),onWatch:play});
    const setMatchAnalysisVisible=visible=>{if(visible)pause();matchAnalysis.setVisible(visible);$('viewMatchAnalysis').classList.toggle('active',visible);$('viewMatchAnalysis').setAttribute('aria-pressed',String(visible));if(visible){matchAnalysis.update({clock,order,selected});$('matchAnalysis').focus();}else $('viewMatchAnalysis').focus();};
    $('viewMatchAnalysis').onclick=()=>setMatchAnalysisVisible(!matchAnalysis.visible);
    matchAnalysis.close.onclick=()=>setMatchAnalysisVisible(false);
    // Stats covers the stage. A toolbar button for anything shown on the stage leaves Stats for that thing: Stats closes
    // first, and a button that is already on (the grid, Freecam, Drawing, the scoreboard still up underneath) only shows what
    // it names; it does not also switch it off. Capture: ahead of the buttons' own handlers.
    const stageTabs=new Set(['view2d','view3d','animatedBeta','thirdPersonCamera','freeCamera','dollyCamera','multiView','cleanFeed','markupToggle','viewScoreboard','viewHeatmap']);
    document.querySelector('.option-one-toolbar').addEventListener('click',event=>{
      const tab=event.target.closest?.('button');
      if(!tab||!stageTabs.has(tab.id)||!matchAnalysis.visible)return;
      setMatchAnalysisVisible(false);
      if(tab.getAttribute('aria-pressed')==='true'&&tab.id!=='animatedBeta'){event.preventDefault();event.stopImmediatePropagation();}
      tab.focus();
    },true);
    // The view hotkeys reach switchView without a click.
    const leaveStats=()=>{if(matchAnalysis.visible)setMatchAnalysisVisible(false);};
    $('showKD').onchange=()=>{$('eventTimeline').hidden=!$('showKD').checked;};
    if(!$('showKD').checked)$('eventTimeline').hidden=true;
    const powerAnalysis=window.HaloAnalysisOverlays.attachPower({
      replay,items:window.HaloInteractionAssets?.items||[],host:$('powerTimeline'),
      filters:{rockets:$('showRockets'),sniper:$('showSniper'),overshield:$('showOvershield'),camo:$('showCamo')},
      onSeek:at=>seek(at,{preservePlaying:true}),invalidate:()=>{dirty=true;}
    });
    const weaponRespawns=window.HaloAnalysisOverlays.attachPowerRespawns({sites:powerAnalysis.sites,host:$('weaponRespawnRows'),rate});
    $('weaponRespawnPanel').hidden=!weaponRespawns.count;
    const screenAnnotations=window.HaloAnalysisOverlays.attachAnnotations({
      replay,canvas:$('markupCanvas'),host:$('annotationTimeline'),
      controls:{toggle:$('markupToggle'),tools:$('markupTools'),measure:$('markupMeasure'),color:$('markupColor'),size:$('markupSize'),duration:$('markupDuration'),
        undo:$('markupUndo'),clear:$('markupClear'),export:$('markupExport'),import:$('markupImport'),file:$('markupImportFile'),status:$('markupStatus'),show:$('showAnnotations')},
      getClock:()=>clock,pause,seek:at=>seek(at,{preservePlaying:true}),invalidate:()=>{dirty=true;},pick:pickWorldPoint
    });
    // Measure lines (Drawing > Measure): the world point under a stage pixel = the first map surface on the page camera's ray
    // through it, the inverse of HaloRenderer.project for the camera drawOverlay projects with. Only the views that camera
    // drives (2D, 3D orbit and their fallbacks); first person and the following camera have their own camera in the 3D frame.
    function pickWorldPoint(clientX,clientY){
      if(animatedBeta.enabled&&!animatedBeta.orbiting&&!animatedBeta.fallback)return null;
      const r=overlay.getBoundingClientRect();if(!(r.width>0&&r.height>0))return null;
      const m=R.basis(camera),X=[m[0],m[3],m[6]],Y=[m[1],m[4],m[7]],Z=[m[2],m[5],m[8]];
      const sx=clientX-r.left-r.width/2,sy=r.height/2-(clientY-r.top);
      let origin,direction,far;
      if(camera.perspective){
        const distance=camera.safeDistance??camera.distance,focal=r.height/(2*Math.tan(camera.fov/2));
        const d=X.map((v,i)=>(v*sx+Y[i]*sy)/focal-Z[i]),length=Math.hypot(...d);
        origin=camera.center.map((v,i)=>v+Z[i]*distance);direction=d.map(v=>v/length);far=1000;
      }else{
        // Orthographic rays are parallel; the 2D map starts at the top of the shown height slice so a hidden upper floor is not picked.
        const reach=3000;origin=camera.center.map((v,i)=>v+(X[i]*sx+Y[i]*sy)/camera.scale+Z[i]*reach);direction=Z.map(v=>-v);far=reach*2;
        if(camera.mode==='2d'){const top=sliceBounds()[2][1]+.06;far-=origin[2]-top;origin[2]=top;}
      }
      const hit=map.hasGeometry===false?far:renderer.cameraObstructionDistance(origin,direction,far);
      if(hit<far)return origin.map((v,i)=>v+direction[i]*hit);
      // No surface on the ray (a map without geometry, open sky): the level plane at the bottom of the play space (2D) or through the view centre.
      if(Math.abs(direction[2])<1e-4)return null;
      const t=((camera.mode==='2d'?replay.viewBounds[2][0]:camera.center[2])-origin[2])/direction[2];
      return t>0&&t<far?origin.map((v,i)=>v+direction[i]*t):null;
    }
    $('sliceHeight').min = Math.floor(bounds[2][0]); $('sliceHeight').max = Math.ceil(bounds[2][1]);
    $('sliceHeight').value = (replay.viewBounds[2][0] + replay.viewBounds[2][1]) / 2;
    function sliceBounds() {
      const result = bounds.map(a => [...a]), mode = $('floorMode').value;
      if (mode !== 'all' && !followCamera) {
        const s = selectedState(), center = mode === 'follow' && s?.position ? s.position[2] : Number($('sliceHeight').value);
        const half = Number($('sliceWidth').value) / 2;
        result[2] = [center - half, center + half];
        $('sliceValue').textContent = format(center, 1);
      } else $('sliceValue').textContent = format(Number($('sliceHeight').value), 1);
      return result;
    }
    function drawLine(points, stroke, width, dashed = false, target = ctx, viewCamera = camera) {
      if (!points.length) return;
      target.beginPath(); points.forEach((p, i) => { const q = R.project(p, viewCamera, widthOf(overlay), heightOf(overlay)); if (i) target.lineTo(q.x, q.y); else target.moveTo(q.x, q.y); });
      target.strokeStyle = stroke; target.lineWidth = width; target.setLineDash(dashed ? [4, 4] : []); target.stroke(); target.setLineDash([]);
    }
    const historyCanvas = document.createElement('canvas'), historyCtx = historyCanvas.getContext('2d');
    let historyKey = '';
    function drawHistory(w, h, dpr, displayBounds, camera, clock, order, target = ctx) {
      const opt = {...options(),order}, key = JSON.stringify([w, h, dpr, camera, selected, playing ? Math.floor(clock / (rate / 10)) : clock, Number.isFinite(order) ? order : null, rate, opt.seconds, opt.maxGap, $('sampleDots').checked, $('bodies').checked, $('colorMode').value, displayBounds]);
      if (key !== historyKey) {
        if (historyCanvas.width !== overlay.width || historyCanvas.height !== overlay.height) { historyCanvas.width = overlay.width; historyCanvas.height = overlay.height; }
        historyCtx.setTransform(dpr, 0, 0, dpr, 0, 0); historyCtx.clearRect(0, 0, w, h);
        if (!followCamera && opt.seconds > 0) for (const track of replay.tracks) {
          if (track.slot < 0 && !$('bodies').checked || track.start[0] > clock || track.end && track.end[0] < clock - opt.seconds * rate) continue;
          const chosen = track.playerId === selected && track.slot >= 0;
          for (const run of P.trail(track, clock, opt)) {
            drawLine(run.map(p => p.slice(3, 6)), cssColor(track, chosen ? .5 : .25), chosen ? 1.8 : 1, false, historyCtx, camera);
            if ($('sampleDots').checked) {
              const pixels = new Set(); // Avoid repainting coincident pixels; preserve every source sample.
              for (const p of run) {
                const q = R.project(p.slice(3, 6), camera, w, h);
                if (q.x < 0 || q.x > w || q.y < 0 || q.y > h) continue;
                const px = Math.round(q.x), py = Math.round(q.y), pixel = py * Math.ceil(w) + px;
                if (pixels.has(pixel)) continue; pixels.add(pixel);
                const onLayer = p[5] >= displayBounds[2][0] && p[5] <= displayBounds[2][1];
                historyCtx.fillStyle = cssColor(track, onLayer ? chosen ? .9 : .65 : .18); historyCtx.fillRect(px - 1, py - 1, 2, 2);
              }
            }
          }
        }
        historyKey = key; historyCanvas.chudVersion = (historyCanvas.chudVersion | 0) + 1;
      }
      target.drawImage(historyCanvas, 0, 0, historyCanvas.width, historyCanvas.height, 0, 0, w, h);
    }
    function updateHeatmap(displayBounds) {
      const now = performance.now();
      // Rolling windows refresh at most four times per second. Panning and zoom
      // reproject a cached image in world space instead of recomputing density.
      if (!playing || !lastHeatAt || now - lastHeatAt >= 250 || !heatSettings) {
        const window = $('heatWindow').value, scope = $('heatScope').value;
        const end = window === 'all' ? replay.lastClock : clock;
        const start = window === 'all' || window === 'elapsed' ? replay.firstClock : Math.max(replay.firstClock, end - Number(window) * rate);
        heatSettings = { start, end, rate, maxGap: Number($('maxGap').value), playerId: scope === 'selected' ? (selected??undefined) : null,
          team: scope !== 'all' && scope !== 'selected' ? Number(scope) : null,
          zMin: followCamera || $('floorMode').value === 'all' ? null : displayBounds[2][0], zMax: followCamera || $('floorMode').value === 'all' ? null : displayBounds[2][1], radius: Number($('heatRadius').value), spatial: camera.mode === '3d' };
        heatResult = heatmap.compute(heatSettings); lastHeatAt = now;
        const who = scope === 'selected' ? selectedPlayer()?.gamertag || 'No player selected' : $('heatScope').selectedOptions[0].textContent;
        const layers = heatSettings.zMin === null ? (heatSettings.spatial ? 'Separate recorded heights' : 'All floors combined') : 'Current height slice';
        const peak = heatSettings.spatial ? `${heatResult.peakSecondsPerCubicUnit.toFixed(1)} s/world-unit³` : `${heatResult.peakSecondsPerSquareUnit.toFixed(1)} s/world-unit²`;
        $('heatSummary').textContent = `${who} · ${timeText(start)}–${timeText(end)} · ${layers}`;
        $('heatCoverage').textContent = heatResult.seconds > 0
          ? `${heatResult.seconds.toFixed(1)} covered player-seconds · ${heatResult.players} players. Colors scale to this view's peak (${peak}). Film time uses 60 ticks/s; rendering follows display refresh.`
          : 'No supported movement intervals in this selection. Try a wider time window or height slice.';
        if (heatResult.outsideSeconds > 0) $('heatCoverage').textContent += ` ${heatResult.outsideSeconds.toFixed(1)} player-seconds outside map framing excluded.`;
      }
    }
    // Native 3D view (HaloPrototype.nativeView): the host places its Direct3D child window over the stage.
    // The host draws only the 3D frame's views (orbit, follow, first person). Views the page draws itself on its own map
    // renderer (2D tactical, free camera, 3D heatmap: animatedBeta disabled) must not sit under the host window, so the
    // page reports an empty rect then (App.cs PlaceNativeView hides the window) and the real rect again on return.
    let nativeStageKey = '', nativeViewCovers = true;
    function setNativeViewCovers(covers) { if (covers === nativeViewCovers) return; nativeViewCovers = covers; reportNativeViewStage(); }
    function reportNativeViewStage() {
      if (window.HaloPrototype?.nativeView !== true || typeof window.MCCDesktop?.native !== 'function') return;
      // The loading / error panel lives in the stage: the host window must not cover it (an open or recovery failure was hidden under the 3D picture).
      const covers = nativeViewCovers && $('loading').classList.contains('hidden');
      const r = covers ? $('stage').getBoundingClientRect() : {left: 0, top: 0, width: 0, height: 0}, key = [r.left, r.top, r.width, r.height].map(v => Math.round(v)).join(',');
      if (key === nativeStageKey) return; nativeStageKey = key;
      const rect = {x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height)};
      window.MCCDesktop.native('renderer-stage', rect).then(() => { window.nativeViewStage = {rect, ok: true}; }, e => { nativeStageKey = ''; window.nativeViewStage = {rect, error: String(e?.message || e)}; });
      reportNativeViewHoles();
    }
    // Page overlays that must show over the native view (toolbar menus dropping over the stage, the markup tools): their
    // rectangles, relative to the stage in CSS px, become holes in the host window's region (NativeView.SetPageHoles).
    // Reported whenever a <details> toggles, the page is clicked or keyed, or the stage moves; only changes are sent.
    const nativeViewOverlaySelectors = ['details.option-one-menu[open] > :not(summary)', '#markupTools:not([hidden])', '#objectiveHud:not([hidden])', '#matchAnalysis:not([hidden])', '#heatLegend:not([hidden])', '.audio-controls details[open] > div'];
    let nativeHolesKey = '', nativeHolesQueued = false;
    function reportNativeViewHoles() {
      if (window.HaloPrototype?.nativeView !== true || typeof window.MCCDesktop?.native !== 'function') return;
      const stage = $('stage').getBoundingClientRect(), rects = [];
      for (const el of document.querySelectorAll(nativeViewOverlaySelectors.join(','))) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        const left = Math.max(r.left, stage.left), top = Math.max(r.top, stage.top), right = Math.min(r.right, stage.right), bottom = Math.min(r.bottom, stage.bottom);
        if (right - left <= 0 || bottom - top <= 0) continue;
        rects.push({x: Math.floor(left - stage.left), y: Math.floor(top - stage.top), width: Math.ceil(right - left) + 1, height: Math.ceil(bottom - top) + 1});
      }
      const key = JSON.stringify(rects);
      if (key === nativeHolesKey) return; nativeHolesKey = key;
      window.MCCDesktop.native('renderer-holes', {rects}).then(() => { window.nativeViewHoles = {rects, ok: true}; }, e => { nativeHolesKey = ''; window.nativeViewHoles = {rects, error: String(e?.message || e)}; });
    }
    function queueNativeViewHoles() { if (nativeHolesQueued) return; nativeHolesQueued = true; requestAnimationFrame(() => { nativeHolesQueued = false; reportNativeViewHoles(); }); }
    for (const type of ['toggle', 'click', 'keydown', 'focusin', 'scroll']) document.addEventListener(type, queueNativeViewHoles, true);
    // The scoreboard and the Stats screen open without a page event (saved preference, host script) and change size as
    // their rows fill or the scoreboard expands: their box changes re-report the holes.
    if (typeof ResizeObserver === 'function') { const overlayBoxes = new ResizeObserver(queueNativeViewHoles); for (const id of ['objectiveHud', 'matchAnalysis', 'heatLegend']) overlayBoxes.observe($(id)); }
    // Wheel input over the native view: Chromium drops a WM_MOUSEWHEEL whose cursor sits over a foreign window, so the host
    // sends the wheel through the bridge (NativeView WndProc -> 'native-view-wheel', CSS px relative to the stage) and the
    // page dispatches it as a wheel event on the element under that point (the orbit overlay in the 3D views).
    window.addEventListener('mcc-native-event', e => {
      const d = e.detail; if (d?.event !== 'native-view-wheel') return;
      const stage = $('stage').getBoundingClientRect(), clientX = stage.left + d.x, clientY = stage.top + d.y;
      let target = document.elementFromPoint(clientX, clientY);
      if (!target || target.tagName === 'IFRAME' || !$('stage').contains(target)) target = overlay;
      target.dispatchEvent(new WheelEvent('wheel', {clientX, clientY, screenX: clientX, screenY: clientY, deltaX: d.deltaX || 0, deltaY: d.deltaY || 0, deltaMode: 0, ctrlKey: !!d.ctrlKey, shiftKey: !!d.shiftKey, bubbles: true, cancelable: true}));
    });
    function drawXrayOverlay() {
      const frame=$('xrayMode').checked&&playerInfoVisible()?animatedBeta.xrayFrame:null;
      const visible=!!frame,pageHidden=visible&&hostCoversStage();
      xrayCanvas.hidden=!visible||pageHidden;
      // Native-only 3D view: the host's Direct3D window covers this canvas, so the boxes also go as sprites into a 'screen'
      // page HUD layer the host draws over its picture (as the orbit markers below), each anchored to its player's world
      // midpoint so the host keeps it on the player between the frame's paced state posts. An empty layer clears the host's copy.
      const sink=overlayMarkerSink(),[stageWidth,stageHeight]=sizeOf($('stage'));
      const recorder=sink?sink.begin('xray-boxes',xrayLayer):null;
      if(recorder)sink.layer('xray-boxes').screenSize=[stageWidth,stageHeight];
      if(!visible)return;
      const dpr=Math.min(devicePixelRatio||1,2);
      if(recorder)for(const box of frame.boxes){
        const [left,top,right,bottom]=box.rect,color=box.enemy?'#ff777d':'#6ed9ff';
        const x=left*stageWidth-2,y=top*stageHeight-2,w=Math.max(4,(right-left)*stageWidth+4),h=Math.max(4,(bottom-top)*stageHeight+4),pad=8;
        const anchor=box.center&&box.at?[...box.center,box.at[0]*stageWidth,box.at[1]*stageHeight]:null;
        mirrorOverlayMarker(recorder,'xray:'+box.trackId,[x-pad,y-pad,x+w+pad,y+h+pad],stageWidth,stageHeight,dpr,g=>{
          g.strokeStyle=color;g.lineWidth=2;g.shadowColor=color;g.shadowBlur=6;g.strokeRect(x,y,w,h);
        },anchor,`${x},${y},${w},${h},${color}`);
      }
      // The host's window covers the page canvas: its boxes are the sprites above, the canvas would be painted unseen.
      if(pageHidden&&recorder)return;
      const [width,height]=sizeOf(xrayCanvas);
      if(xrayCanvas.width!==Math.round(width*dpr)||xrayCanvas.height!==Math.round(height*dpr)){
        xrayCanvas.width=Math.round(width*dpr);xrayCanvas.height=Math.round(height*dpr);
      }
      xrayCtx.setTransform(dpr,0,0,dpr,0,0);xrayCtx.clearRect(0,0,width,height);
      for(const box of frame.boxes){
        const [left,top,right,bottom]=box.rect;
        const x=left*width-2,y=top*height-2,w=Math.max(4,(right-left)*width+4),h=Math.max(4,(bottom-top)*height+4);
        const color=box.enemy?'#ff777d':'#6ed9ff';
        xrayCtx.strokeStyle=color;xrayCtx.lineWidth=2;xrayCtx.shadowColor=color;xrayCtx.shadowBlur=6;
        xrayCtx.strokeRect(x,y,w,h);
      }
      xrayCtx.shadowBlur=0;
    }
    function drawOrbitOverlay() {
      // The parent renders the fallback map and its annotations together.
      // A child readiness callback must not erase that visible map's overlay.
      if(!animatedBeta.orbiting||animatedBeta.fallback)return;
      const presented=animatedBeta.orbitOverlay;
      if(presented){overlayPageHidden=hostCoversStage();try{drawOverlay(presented.units,presented.displayBounds,presented);}finally{overlayPageHidden=false;}}
      else clearMapOverlay();
    }
    let mapOverlayEmpty = false, overlayPageHidden = false;
    function clearMapOverlay() {
      if (mapOverlayEmpty) return;
      ctx.setTransform(1,0,0,1,0,0);
      ctx.clearRect(0,0,overlay.width,overlay.height);
      hits=[];
      beginOverlayMarkers(widthOf(overlay), heightOf(overlay));
      mapOverlayEmpty = true;
    }
    function drawOverlay(units, displayBounds, view = {camera,clock,order,objectiveState,influenceSnapshot:snapshot}) {
      mapOverlayEmpty = false;
      // Every world-space annotation and its click target use the camera and
      // samples that produced the visible image, including retained frames.
      const {camera,clock,order,objectiveState}=view;
      const showPlayerLabels=playerInfoVisible()&&$('playerLabels').checked;
      const [w, h] = sizeOf(overlay), dpr = Math.min(devicePixelRatio || 1, 2);
      if (overlay.width !== Math.round(w * dpr) || overlay.height !== Math.round(h * dpr)) { overlay.width = Math.round(w * dpr); overlay.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h); hits = [];
      const markerRecorder = beginOverlayMarkers(w, h);
      // Host-covered orbit view: player and death markers reach the screen only as host sprites; their page canvas copy
      // (under the host window) is skipped. Click targets (hits) are still collected.
      const pageMarkers = !(overlayPageHidden && markerRecorder);
      // Host-covered: the map annotations below paint the (unseen) page canvas through a recording context; overlayUnderlay.end
      // sends the painted region to the host as one sprite under the markers.
      const underlay = pageMarkers ? null : overlayUnderlay.begin(ctx), uc = underlay ?? ctx;
      if(presentation.cleanFeed){
        // Tactical dots are the scene's players, not information overlays.
        if(camera.mode==='2d')for(const s of units){
          if(!s.position||s.track.slot<0)continue;
          const q=R.project(s.position,camera,w,h);
          const onLayer=s.position[2]>=displayBounds[2][0]&&s.position[2]<=displayBounds[2][1];
          ctx.fillStyle=cssColor(s.track,onLayer?1:.28);ctx.beginPath();ctx.arc(q.x,q.y,5,0,Math.PI*2);ctx.fill();
        }
        return;
      }
      if (map.hasGeometry === false) {
        const step = Math.max(1, 5 * 2 ** Math.floor(Math.log2(35 / Math.max(1, camera.scale) / 5))), z = replay.viewBounds[2][0];
        for (let x = Math.ceil(bounds[0][0] / step) * step; x <= bounds[0][1]; x += step) drawLine([[x, bounds[1][0], z], [x, bounds[1][1], z]], '#253645', .7, false, uc, camera);
        for (let y = Math.ceil(bounds[1][0] / step) * step; y <= bounds[1][1]; y += step) drawLine([[bounds[0][0], y, z], [bounds[0][1], y, z]], '#253645', .7, false, uc, camera);
      }
      if (heatView && camera.mode === '2d') heatmap.draw(ctx, camera, w, h);
      if (!heatView) drawHistory(w, h, dpr, displayBounds, camera, clock, order, uc);
      const pointMarker=pageMarkers?null:(key,q,extent,paint,position,sig)=>mirrorPointMarker(markerRecorder,key,q,extent,w,h,dpr,paint,position,sig);
      if(playerInfoVisible())spawnInfluence.draw(uc,camera,displayBounds,w,h,{host:!pageMarkers&&camera.mode==='3d',marker:pointMarker,selected,clock,order,snapshot:view.influenceSnapshot,deaths:deathRecords,maxGap:Number($('maxGap').value),rate});
      if(playerInfoVisible())hits.push(...spawnInfluence.hits());
      if(playerInfoVisible())spawnPrediction.draw(uc,camera,displayBounds,w,h,{marker:pointMarker,selected,clock,order,snapshot:view.influenceSnapshot,deaths:deathRecords,maxGap:Number($('maxGap').value),rate,showSpawnPoints:$('showSpawnPoints').checked},!followCamera&&(!animatedBeta.enabled||animatedBeta.orbiting)?$('respawnEstimates').value:'off');
      if(playerInfoVisible())hits.push(...spawnPrediction.hits());
      powerAnalysis.drawMap(uc,camera,displayBounds,w,h,R.project,clock);
      if ($('showHill').checked) for (const m of objectiveState?.markers || []) {
        if (m.position.some((v, i) => v < displayBounds[i][0] || v > displayBounds[i][1])) continue;
        const q = R.project(m.position, camera, w, h);
        if (camera.perspective && !q.visible || !$('xray').checked && camera.mode === '3d' && !renderer.cameraCanSee(camera, m.position)) continue;
        const label = m.label + (m.carrier&&playerInfoVisible() ? ` · ${m.carrier}` : '') + (m.stale || m.status === 'last recorded' ? ' · last recorded' : '');
        ctx.save(); ctx.font = '600 11px Segoe UI, sans-serif'; const width = ctx.measureText(label).width + 10; ctx.restore();
        const paintObjective = c => {
          c.save(); c.font = '600 11px Segoe UI, sans-serif'; c.textAlign = 'center';
          c.fillStyle = '#0b151ed9'; c.fillRect(q.x-width/2,q.y-29,width,17);
          c.fillStyle = `rgb(${m.color})`; c.fillText(label,q.x,q.y-17); c.restore();
        };
        // Host-covered orbit: a world-anchored sprite (stays on the objective while the host turns its camera), as the unit markers.
        if (pageMarkers) paintObjective(ctx);
        if (markerRecorder) mirrorOverlayMarker(markerRecorder, 'objective:' + markerRecorder.commands.length, [q.x - width / 2 - 1, q.y - 30, q.x + width / 2 + 1, q.y - 11], w, h, dpr, paintObjective, [...m.position, q.x, q.y], `${q.x},${q.y},${width},${m.color},${label}`);
      }
      if ($('showHill').checked && objectiveState?.hill) {
        const hill = objectiveState.hill, z = Math.min(hill.zRange[1], displayBounds[2][1]);
        if (z >= Math.max(hill.zRange[0], displayBounds[2][0])) {
          const point = [hill.center[0], hill.center[1], z], q = R.project(point, camera, w, h);
          if ((!camera.perspective || q.visible) && (!followCamera || renderer.cameraCanSee(camera, point)) && q.x > 35 && q.x < w - 35 && q.y > 15 && q.y < h - 15) {
            const label = `HILL ${hill.hill}`, tint = `rgb(${objectiveState.color})`;
            const paintHill = c => {
              c.save(); c.font = '600 10px Segoe UI, sans-serif'; c.textAlign = 'center';
              c.fillStyle = '#0b151ed9'; c.fillRect(q.x - 27, q.y - 9, 54, 17);
              c.fillStyle = tint; c.fillText(label, q.x, q.y + 3); c.restore();
            };
            if (pageMarkers) paintHill(ctx);
            if (markerRecorder) mirrorOverlayMarker(markerRecorder, 'hill:' + markerRecorder.commands.length, [q.x - 28, q.y - 10, q.x + 28, q.y + 9], w, h, dpr, paintHill, [...point, q.x, q.y], `${q.x},${q.y},${tint},${label}`);
          }
        }
      }
      const projected = [];
      for (const s of units) {
        if (!s.position) continue;
        if (followCamera && !renderer.cameraCanSee(camera, [s.position[0], s.position[1], s.position[2] + .65])) continue;
        const isBody = s.track.slot < 0, chosen = isSelected(s), onLayer = s.position[2] >= displayBounds[2][0] && s.position[2] <= displayBounds[2][1];
        const alpha = (onLayer ? 1 : .28) * (isBody ? .5 : 1) * (s.status === 'stale' ? .45 : 1);
        // Normal depth mode leaves geometry occlusion to WebGL. Text/trails are tactical overlays.
        const q = R.project(s.position, camera, w, h);
        if (camera.perspective && !q.visible) continue;
        if (q.x < -30 || q.x > w + 30 || q.y < -30 || q.y > h + 30) continue;
        projected.push({ s, q, alpha, chosen, isBody });
      }
      for (const d of deathRecords) {
        if (heatHidesPlayers()) break;
        if (!P.beforeOrAt(d.start, clock, order) || d.respawn && P.beforeOrAt(d.respawn, clock, order)) continue;
        if (followCamera && !renderer.cameraCanSee(camera, [d.position[0], d.position[1], d.position[2] + .6])) continue;
        const q = R.project(d.position, camera, w, h);
        if (camera.perspective && !q.visible) continue;
        if (q.x < -30 || q.x > w + 30 || q.y < -30 || q.y > h + 30) continue;
        const t = replay.tracks.find(track => track.playerId === d.playerId && track.slot >= 0) || { slot: -1 };
        const tint = cssColor(t);
        let deathText = null;
        if (showPlayerLabels) {
          deathText = [`${d.name} · ${countdown(d,clock)}`, P.killerLabel(d, clock, order)];
          ctx.font = '600 11px Segoe UI, sans-serif'; const w0 = ctx.measureText(deathText[0]).width;
          ctx.font = '11px Segoe UI, sans-serif'; deathText.width = Math.max(w0, ctx.measureText(deathText[1]).width);
        }
        const paintDeath = c => {
          c.strokeStyle = tint; c.lineWidth = 3; c.beginPath(); c.moveTo(q.x - 7, q.y - 7); c.lineTo(q.x + 7, q.y + 7); c.moveTo(q.x + 7, q.y - 7); c.lineTo(q.x - 7, q.y + 7); c.stroke();
          if (deathText) {
            c.font = '600 11px Segoe UI, sans-serif'; c.fillStyle = tint; c.fillText(deathText[0], q.x + 11, q.y - 9);
            c.font = '11px Segoe UI, sans-serif'; c.fillText(deathText[1], q.x + 11, q.y + 6);
          }
        };
        if (pageMarkers) paintDeath(ctx);
        if (markerRecorder) mirrorOverlayMarker(markerRecorder, 'death:' + markerRecorder.commands.length, [q.x - 10, q.y - (deathText ? 22 : 10), q.x + (deathText ? 14 + deathText.width : 10), q.y + (deathText ? 11 : 10)], w, h, dpr, paintDeath, [...d.position, q.x, q.y], `${q.x},${q.y},${tint},${deathText ? deathText.join('|') : ''}`);
      }
      projected.sort((a, b) => a.q.depth - b.q.depth);
      for (const { s, q, alpha, chosen, isBody } of projected) {
        const uncertain = !['recorded', 'interpolated'].includes(s.status);
        const marker = camera.mode === '2d' || $('xray').checked || s.status === 'stale';
        // One marker's drawing, on the overlay canvas and (native-only view) its host sprite; box = its extent in stage px.
        const box = [q.x - 12, q.y - 12, q.x + 12, q.y + 12], grow = (x0, y0, x1, y1) => { box[0] = Math.min(box[0], x0); box[1] = Math.min(box[1], y0); box[2] = Math.max(box[2], x1); box[3] = Math.max(box[3], y1); };
        let arrow = null, label = null, vitals = null;
        if (showPlayerLabels && s.aim && s.status !== 'stale' && marker) {
          const dir = s.aim.direction, tip = s.position.map((v, i) => v + dir[i] * Math.max(.8, 18 / camera.scale));
          const a = R.project(tip, camera, w, h);
          arrow = {tip, a, ang: Math.atan2(a.y - q.y, a.x - q.x)}; grow(a.x - 8, a.y - 8, a.x + 8, a.y + 8);
        }
        if (!isBody) {
          hits.push({ x: q.x, y: q.y, id: s.track.playerId });
          ctx.font = `${chosen ? '600 ' : ''}11px Segoe UI, sans-serif`;
          const text = `${s.track.name}  z ${format(s.position[2], 1)}`;
          const tw = ctx.measureText(text).width;
          const x = Math.max(4, Math.min(w - tw - 10, q.x + 13)), y = Math.max(16, q.y - 8);
          if (showPlayerLabels) { label = {text, tw, x, y}; grow(x - 5, y - 13, x + tw + 5, y + 6); }
          if (playerInfoVisible() && showVitals && (camera.mode === '2d' || $('xray').checked || renderer.cameraCanSee(camera, [s.position[0], s.position[1], s.position[2] + .65]))) {
            vitals = {value: combatOverlay.vitality(s.track, clock, order), x: Math.min(w - 94, x), y: y + 9}; grow(vitals.x - 4, vitals.y - 4, vitals.x + 91, vitals.y + 30);
          }
        }
        const paintUnit = c => {
          if (marker) {
            c.strokeStyle = cssColor(s.track, alpha); c.fillStyle = cssColor(s.track, alpha); c.lineWidth = chosen ? 2.5 : 1.5;
            c.beginPath(); c.arc(q.x, q.y, isBody ? 3 : 5, 0, Math.PI * 2); if (!uncertain) c.fill(); c.stroke();
          }
          if (chosen) { c.strokeStyle = `rgba(235,243,218,${alpha})`; c.lineWidth = 1; c.beginPath(); c.arc(q.x, q.y, 10, 0, Math.PI * 2); c.stroke(); }
          if (arrow) {
            const {a, ang} = arrow;
            drawLine([s.position, arrow.tip], cssColor(s.track, alpha), chosen ? 2 : 1.4, false, c, camera);
            c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(a.x - Math.cos(ang - .5) * 5, a.y - Math.sin(ang - .5) * 5); c.lineTo(a.x - Math.cos(ang + .5) * 5, a.y - Math.sin(ang + .5) * 5); c.closePath(); c.fillStyle = cssColor(s.track, alpha); c.fill();
          }
          if (label) {
            c.font = `${chosen ? '600 ' : ''}11px Segoe UI, sans-serif`;
            c.fillStyle = `rgba(9,16,24,${alpha * .86})`; c.fillRect(label.x - 4, label.y - 12, label.tw + 8, 17);
            c.fillStyle = cssColor(s.track, Math.max(.35, alpha)); c.fillText(label.text, label.x, label.y);
          }
          if (vitals) combatOverlay.bars(c, vitals.value, vitals.x, vitals.y, 86, alpha);
        };
        if (pageMarkers) paintUnit(ctx);
        if (markerRecorder && (marker || chosen || label || vitals)) mirrorOverlayMarker(markerRecorder, 'unit:' + markerRecorder.commands.length, box, w, h, dpr, paintUnit, [...s.position, q.x, q.y],
          `${q.x},${q.y},${marker},${uncertain},${chosen},${isBody},${cssColor(s.track, alpha)},${cssColor(s.track, Math.max(.35, alpha))},${alpha}|${arrow ? arrow.a.x + ',' + arrow.a.y : ''}|${label ? label.text + ',' + label.x + ',' + label.y : ''}|${vitals ? vitals.value?.health + ',' + vitals.value?.shield + ',' + vitals.x + ',' + vitals.y : ''}`);
      }
      screenAnnotations.drawWorld(uc,camera,w,h,R.project,clock);
      // Axis orientation is projected from the same basis as the scene.
      const anchor = [w - 55, h - 60], o = R.project(camera.center, camera, w, h);
      for (const [i, name, tint] of [[0, 'X', '#ea9b91'], [1, 'Y', '#badd82'], [2, 'Z', '#8bc5ee']]) {
        if (i === 2 && camera.mode === '2d') continue;
        const p = [...camera.center]; p[i] += 25 / camera.scale; const q = R.project(p, camera, w, h);
        uc.strokeStyle = tint; uc.beginPath(); uc.moveTo(...anchor); uc.lineTo(anchor[0] + q.x - o.x, anchor[1] + q.y - o.y); uc.stroke(); uc.fillStyle = tint; uc.font = '10px monospace'; uc.fillText(name, anchor[0] + q.x - o.x + 3, anchor[1] + q.y - o.y);
      }
      if (underlay) overlayUnderlay.end(markerRecorder, overlay, dpr);
      $('visibleCount').textContent = heatHidesPlayers() ? 'Current markers hidden' : `${projected.filter(p => !p.isBody).length} player markers`;
    }
    // Native-only 3D view (native-page-hud.js): the host's Direct3D window covers this overlay canvas in orbit, so the
    // player markers (names, facing arrows, death markers, vitals) are also drawn as small sprites, one per marker, into a
    // 'screen' page HUD layer the host draws over its picture. Same drawing code and pixels as the canvas; the canvas keeps
    // its own copy for the views the host does not cover (2D, free camera, heatmap: host window hidden, layer unseen).
    const overlayMarkerLayer = {order: 38, mode: 'screen'}, xrayLayer = {order: 37, mode: 'screen'}, overlayMarkerSprites = new Map(), overlayMarkerStats = window.overlayMarkerStats = {painted: 0, reused: 0};
    const overlayMarkerSink = () => { const hud = globalThis.HaloNativePageHud; return hud?.active?.() ? hud : null; };
    // The host's Direct3D window is placed over the stage (native-only view, real rect reported, no loading panel): page
    // canvases under it are unseen.
    const hostCoversStage = () => !!overlayMarkerSink() && nativeViewCovers && $('loading').classList.contains('hidden') && window.nativeViewStage?.ok === true && window.nativeViewStage.rect?.width > 0 && window.nativeViewStage.rect.height > 0;
    function beginOverlayMarkers(w, h) {
      const sink = overlayMarkerSink(); if (!sink) return null;
      const r = sink.begin('orbit-markers', overlayMarkerLayer); sink.layer('orbit-markers').screenSize = [w, h]; return r;
    }
    // box: [x0, y0, x1, y1] in stage CSS px; paint(c) draws the marker in stage coordinates. Sprites are pooled by key.
    // anchor: [x, y, z, qx, qy] = the marker's world point and where it projected (stage px): the host moves the sprite with its own
    // camera each frame (native-view-hud.js anchors), so names stay on their players while the orbit turns between page packets.
    // sig: a string of everything paint draws (positions, text, colors); a sprite whose sig and placement are unchanged keeps
    // its pixels and version, so the host transport does not read it back and re-upload it (native-view-hud.js sent versions).
    function mirrorOverlayMarker(recorder, key, box, w, h, dpr, paint, anchor = null, sig = null) {
      const x0 = Math.max(0, Math.floor(box[0])), y0 = Math.max(0, Math.floor(box[1])), x1 = Math.min(w, Math.ceil(box[2])), y1 = Math.min(h, Math.ceil(box[3]));
      if (!(x1 > x0 && y1 > y0)) return;
      let sprite = overlayMarkerSprites.get(key); if (!sprite) { sprite = document.createElement('canvas'); sprite.getContext('2d', {willReadFrequently: true}); overlayMarkerSprites.set(key, sprite); }
      const cw = Math.ceil((x1 - x0) * dpr), ch = Math.ceil((y1 - y0) * dpr), full = sig === null ? null : x0 + ',' + y0 + ',' + cw + ',' + ch + ',' + dpr + '|' + sig;
      if (full === null || sprite.chudSig !== full) {
        if (sprite.width !== cw || sprite.height !== ch) { sprite.width = cw; sprite.height = ch; }
        const g = sprite.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cw, ch); g.setTransform(dpr, 0, 0, dpr, -x0 * dpr, -y0 * dpr);
        g.save(); paint(g); g.restore();
        sprite.chudVersion = (sprite.chudVersion | 0) + 1; sprite.chudSig = full;
        overlayMarkerStats.painted++;
      } else overlayMarkerStats.reused++;
      const at = recorder.commands.length; recorder.drawImage(sprite, 0, 0, cw, ch, x0, y0, cw / dpr, ch / dpr);
      if (anchor && anchor.every(Number.isFinite)) for (let i = at; i < recorder.commands.length; i++) recorder.commands[i].anchor = anchor;
    }
    // A small marker drawn around its own origin, so turning the camera moves its sprite without painting it again (dozens of spawn points).
    // extent: [left, top, right, bottom] CSS px from the point q; paint(c, x, y) draws it with the point at (x, y). position null: fixed on screen.
    function mirrorPointMarker(recorder, key, q, extent, w, h, dpr, paint, position, sig) {
      if (q.x + extent[2] < 0 || q.y + extent[3] < 0 || q.x - extent[0] > w || q.y - extent[1] > h) return;
      let sprite = overlayMarkerSprites.get(key); if (!sprite) { sprite = document.createElement('canvas'); sprite.getContext('2d', {willReadFrequently: true}); overlayMarkerSprites.set(key, sprite); }
      const cw = Math.ceil((extent[0] + extent[2]) * dpr), ch = Math.ceil((extent[1] + extent[3]) * dpr), full = cw + ',' + ch + ',' + dpr + '|' + sig;
      if (sprite.chudSig !== full) {
        sprite.width = cw; sprite.height = ch; const g = sprite.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); paint(g, extent[0], extent[1]);
        sprite.chudVersion = (sprite.chudVersion | 0) + 1; sprite.chudSig = full; overlayMarkerStats.painted++;
      } else overlayMarkerStats.reused++;
      const at = recorder.commands.length; recorder.drawImage(sprite, 0, 0, cw, ch, Math.round((q.x - extent[0]) * dpr) / dpr, Math.round((q.y - extent[1]) * dpr) / dpr, cw / dpr, ch / dpr);
      if (position) for (let i = at; i < recorder.commands.length; i++) recorder.commands[i].anchor = [...position, q.x, q.y];
    }
    // Host-covered orbit view: the map annotations (history trails, spawn influence and prediction, power analysis, objective
    // and hill labels, the axis gizmo) are the only things left on the page canvas there (markers go as their own sprites). They
    // draw through begin()'s context, which forwards every call to the canvas and records the call list (method, rounded
    // arguments, style values, source image versions) and the device-pixel tiles it paints. end() packs those tiles of the canvas into
    // one sprite under the markers ('orbit-markers' layer, unanchored), re-read and re-sent only when the recorded drawing changed.
    // Tiles, because a few annotations far apart (the axis gizmo is in a corner) span a stage-size box: only a drawing whose tiles
    // exceed UNDERLAY_BYTES of RGBA goes as its whole box scaled down to fit, which blurs it (the page HUD region is 4 MiB).
    const overlayUnderlay = (() => {
      const UNDERLAY_BYTES = 3 << 20, TILE = 128, readOnly = new Set(['measureText', 'getTransform', 'getLineDash', 'isPointInPath', 'isPointInStroke', 'getImageData', 'createLinearGradient', 'createRadialGradient', 'createConicGradient', 'createPattern', 'createImageData', 'getContextAttributes']);
      const moves = new Set(['setTransform', 'transform', 'translate', 'scale', 'rotate', 'resetTransform', 'save', 'restore']);
      const imageIds = new WeakMap(); let nextId = 1, target = null, proxy = null, calls = [], box = null, matrix = null, lastKey = null, sprite = null, tiles = new Set(), pen = null, first = null, path = null;
      const stats = window.overlayUnderlayStats = {painted: 0, reused: 0, empty: 0, bytes: 0, tiles: 0, scaled: 0};
      const token = v => {
        if (typeof v === 'number') return Math.round(v * 10) / 10;
        if (v === null || typeof v !== 'object' && typeof v !== 'function') return String(v);
        if (Array.isArray(v)) return '[' + v.map(token).join(',') + ']';
        // Images by identity and version (a source without chudVersion is new every call); gradients / patterns are never reused.
        let id = imageIds.get(v); if (!id) { id = nextId++; imageIds.set(v, id); }
        return 'o' + id + ':' + (v.chudVersion ?? nextId++);
      };
      const point = (x, y, pad) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const m = matrix ??= target.getTransform(), X = m.a * x + m.c * y + m.e, Y = m.b * x + m.d * y + m.f, r = Math.hypot(m.a, m.b) * pad;
        box ??= [Infinity, Infinity, -Infinity, -Infinity]; box[0] = Math.min(box[0], X - r); box[1] = Math.min(box[1], Y - r); box[2] = Math.max(box[2], X + r); box[3] = Math.max(box[3], Y + r);
        path = path ? [Math.min(path[0], X - r), Math.min(path[1], Y - r), Math.max(path[2], X + r), Math.max(path[3], Y + r)] : [X - r, Y - r, X + r, Y + r];
        return [X, Y, r];
      };
      // The tiles under a device-pixel box (corners of a rectangle, arc or text), and those along a line.
      const cover = (x0, y0, x1, y1) => {
        const a = Math.max(0, Math.floor(x0 / TILE)), b = Math.max(0, Math.floor(y0 / TILE)), c = Math.min(63, Math.floor(x1 / TILE)), d = Math.min(63, Math.floor(y1 / TILE));
        for (let j = b; j <= d; j++) for (let i = a; i <= c; i++) tiles.add(j * 64 + i);
      };
      const between = (p, q) => { if (p && q) { const r = Math.max(p[2], q[2]); cover(Math.min(p[0], q[0]) - r, Math.min(p[1], q[1]) - r, Math.max(p[0], q[0]) + r, Math.max(p[1], q[1]) + r); } };
      const along = (p, q) => {
        if (!p || !q) return;
        const n = Math.min(256, Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 32))), at = t => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, q[2]];
        for (let i = 0; i < n; i++) between(at(i / n), at((i + 1) / n));
      };
      function paints(name, a) {
        const pad = (Number(target.lineWidth) || 1) / 2 + (Number(target.shadowBlur) || 0) + 2;
        switch (name) {
          case 'beginPath': pen = first = path = null; break;
          case 'fill': if (path) cover(...path); break;
          case 'closePath': along(pen, first); pen = first; break;
          case 'moveTo': pen = first = point(a[0], a[1], pad) ?? null; break;
          case 'lineTo': { const p = point(a[0], a[1], pad) ?? null; along(pen, p); pen = p; first ??= p; break; }
          case 'arc': case 'ellipse': { const ry = name === 'ellipse' ? a[3] : a[2], p = point(a[0] - a[2], a[1] - ry, pad), q = point(a[0] + a[2], a[1] + ry, pad); between(p, q); if (pen) between(pen, q); pen = q ?? null; first ??= pen; break; }
          case 'arcTo': case 'quadraticCurveTo': case 'bezierCurveTo': { for (let i = 0; i + 1 < (name === 'arcTo' ? 4 : a.length); i += 2) { const p = point(a[i], a[i + 1], pad + (name === 'arcTo' ? a[4] || 0 : 0)); between(pen, p); if (p) pen = p; } first ??= pen; break; }
          case 'rect': case 'fillRect': case 'strokeRect': case 'roundRect': between(point(a[0], a[1], pad), point(a[0] + a[2], a[1] + a[3], pad)); break;
          case 'fillText': case 'strokeText': {
            // Alignment and baseline vary: the box covers the text on either side of x and a line above / below y.
            const width = target.measureText(String(a[0])).width, size = parseFloat(/(\d+(?:\.\d+)?)px/.exec(target.font)?.[1]) || 12;
            between(point(a[1] - width, a[2] - size * 1.5, pad), point(a[1] + width, a[2] + size * .6, pad)); break;
          }
          case 'drawImage': {
            const d = a.length >= 9 ? a.slice(5, 9) : a.length >= 5 ? a.slice(1, 5) : [a[1], a[2], a[0]?.width ?? 0, a[0]?.height ?? 0];
            between(point(d[0], d[1], 0), point(d[0] + d[2], d[1] + d[3], 0)); break;
          }
        }
      }
      function begin(context) {
        target = context; calls = []; box = null; matrix = null; tiles.clear(); pen = first = path = null;
        proxy ??= new Proxy({}, {
          get(_, p) {
            const v = target[p]; if (typeof v !== 'function') return v;
            return (...a) => {
              if (!readOnly.has(p)) { calls.push(p + '(' + a.map(token).join(',') + ')'); paints(p, a); }
              const r = v.apply(target, a); if (moves.has(p)) matrix = null; return r;
            };
          },
          set(_, p, v) { target[p] = v; calls.push(p + '=' + token(v)); return true; }
        });
        return proxy;
      }
      // recorder: the 'orbit-markers' page HUD recorder; canvas: the page overlay canvas (device px); dpr: its scale.
      function end(recorder, canvas, dpr) {
        const b = box; box = null; target = null;
        const x0 = b ? Math.max(0, Math.floor(b[0])) : 0, y0 = b ? Math.max(0, Math.floor(b[1])) : 0, x1 = b ? Math.min(canvas.width, Math.ceil(b[2])) : 0, y1 = b ? Math.min(canvas.height, Math.ceil(b[3])) : 0;
        if (!(x1 > x0 && y1 > y0)) { stats.empty++; lastKey = null; return; }
        const used = [...tiles].filter(t => (t % 64) * TILE < x1 && ((t % 64) + 1) * TILE > x0 && (t >> 6) * TILE < y1 && ((t >> 6) + 1) * TILE > y0).sort((a, b) => a - b);
        stats.tiles = used.length;
        if (used.length && used.length * TILE * TILE * 4 <= UNDERLAY_BYTES) {
          // Full resolution: the painted tiles side by side in one sprite, each drawn back where it was.
          const across = Math.ceil(Math.sqrt(used.length)), sw = across * TILE, sh = Math.ceil(used.length / across) * TILE, key = 'tiles,' + canvas.width + ',' + canvas.height + ',' + used.join(',') + '|' + calls.join(';');
          if (key !== lastKey || !sprite) {
            sprite ??= document.createElement('canvas');
            if (sprite.width !== sw || sprite.height !== sh) { sprite.width = sw; sprite.height = sh; }
            const g = sprite.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, sw, sh);
            used.forEach((t, i) => { const x = (t % 64) * TILE, y = (t >> 6) * TILE, cw = Math.min(TILE, canvas.width - x), ch = Math.min(TILE, canvas.height - y); g.drawImage(canvas, x, y, cw, ch, (i % across) * TILE, Math.floor(i / across) * TILE, cw, ch); });
            sprite.chudVersion = (sprite.chudVersion | 0) + 1; lastKey = key; stats.painted++; stats.bytes = sw * sh * 4;
          } else stats.reused++;
          const at = recorder.commands.length;
          used.forEach((t, i) => { const x = (t % 64) * TILE, y = (t >> 6) * TILE, cw = Math.min(TILE, canvas.width - x), ch = Math.min(TILE, canvas.height - y); recorder.drawImage(sprite, (i % across) * TILE, Math.floor(i / across) * TILE, cw, ch, x / dpr, y / dpr, cw / dpr, ch / dpr); });
          recorder.commands.unshift(...recorder.commands.splice(at));
          return;
        }
        stats.scaled++;
        const bw = x1 - x0, bh = y1 - y0, s = Math.min(1, Math.sqrt(UNDERLAY_BYTES / (bw * bh * 4))), sw = Math.max(1, Math.round(bw * s)), sh = Math.max(1, Math.round(bh * s));
        const key = x0 + ',' + y0 + ',' + bw + ',' + bh + ',' + sw + ',' + sh + '|' + calls.join(';');
        if (key !== lastKey || !sprite) {
          sprite ??= document.createElement('canvas');
          if (sprite.width !== sw || sprite.height !== sh) { sprite.width = sw; sprite.height = sh; }
          const g = sprite.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, sw, sh); g.drawImage(canvas, x0, y0, bw, bh, 0, 0, sw, sh);
          sprite.chudVersion = (sprite.chudVersion | 0) + 1; lastKey = key; stats.painted++; stats.bytes = sw * sh * 4;
        } else stats.reused++;
        // Under the markers: the new command moves to the front of the layer.
        const at = recorder.commands.length; recorder.drawImage(sprite, 0, 0, sw, sh, x0 / dpr, y0 / dpr, bw / dpr, bh / dpr);
        recorder.commands.unshift(...recorder.commands.splice(at));
      }
      return {begin, end};
    })();
    function updatePanels() {
      weaponRespawns.update(clock,order);
      if(matchAnalysis.visible)matchAnalysis.update({clock,order,selected});
      const modern = modernLook(), boardRows = modern ? new Map((scoreboardState?.players || []).map(row => [row.identifier, row])) : null;
      const railWidth = value => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) * 100 : 0) + '%';
      if (modern) for (const [team, score] of rosterTeamHeads) setText(score, String(scoreboardState?.teams.find(t => t.team === team)?.score ?? '—'));
      for (const p of replay.players) {
        const b = players.get(p.identifier), active = snapshot.controlled.filter(s => s.track.playerId === p.identifier), s = active[0];
        const lastTrack = s?.track || replay.tracks.filter(t => t.playerId === p.identifier && t.slot >= 0 && P.beforeOrAt(t.start, clock, order)).at(-1);
        const team = lastTrack ? teamName(lastTrack) : 'Team unknown';
        b.style.setProperty('--player', `rgb(${color(lastTrack || {slot:p.slot})})`);
        b.classList.toggle('selected', selected === p.identifier); b.classList.toggle('unavailable', !s?.position); b.setAttribute('aria-pressed', String(selected === p.identifier));
        const death = activeDeath(p.identifier);
        const detail = death ? P.killerLabel(death, clock, order) : team + ' · ' + (active.length > 1 ? 'Multiple controlled units — unresolved' : s?.position ? `z ${format(s.position[2], 1)} · ${s.status}` : s?.status || 'No controlled unit');
        const respawn = !death ? '' : death.respawn ? ` · Respawn in ${Math.max(0, (death.respawn[0] - clock) / rate).toFixed(1)}s` : ' · No respawn recorded';
        setText(b.querySelector('.player-detail'), detail);
        setText(b.querySelector('.player-respawn'), respawn);
        b.querySelector('.player-respawn').hidden = !death;
        b.querySelector('small').title = detail + respawn;
        b.classList.toggle('dead', !!death);
        if (modern) {
          const row = boardRows.get(p.identifier), vitals = s ? combatOverlay.vitality(s.track, clock, order) : null;
          setText(b.querySelector('.m-kd'), row && row.kills !== null ? `${row.kills} / ${row.deaths ?? '—'}` : '—');
          b.style.setProperty('--m-shield', railWidth(vitals?.shield)); b.style.setProperty('--m-health', railWidth(vitals?.health));
          b.style.setProperty('--m-order', String(Number.isInteger(lastTrack?.team) && rosterTeamHeads.has(lastTrack.team) ? lastTrack.team * 2 + 1 : 99));
        }
      }
      if (modern) {
        const row = boardRows.get(selected), number = v => v === null || v === undefined ? '—' : String(v);
        setText($('mKills'), number(row?.kills)); setText($('mDeaths'), number(row?.deaths));
        setText($('mKd'), window.HaloScoreboard.formatRatio(row?.kills, row?.deaths));
        setText($('mDamageRatio'), window.HaloScoreboard.formatRatio(row?.damageDone, row?.damageTaken));
        const damage = v => Number.isFinite(v) ? '≈' + v.toFixed(1) : '—';
        setText($('mDamageDone'), damage(row?.damageDone)); setText($('mDamageTaken'), damage(row?.damageTaken));
      }
      const p = selectedPlayer(), s = selectedState();
      $('selectedName').textContent = selected==null?'No player selected':s?.track.name || p?.gamertag || 'Unknown player';
      $('vitalityHud').hidden = !showVitals;
      const vitals = combatOverlay.vitality(s?.track, clock, order);
      $('vitalityText').textContent = vitals ? combatOverlay.label(vitals) : 'No active player unit';
      for (const [id, value] of [['healthFill', vitals?.health], ['shieldFill', vitals?.shield]]) {
        $(id).style.width = (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) * 100 : 0) + '%';
      }
      $('shieldFill').classList.toggle('overshield', combatOverlay.displayShield(vitals?.shield) > 1);
      const death = activeDeath(selected);
      $('selectedStatus').textContent = death ? `No controlled unit · ${countdown(death)}` : s?.status || 'No controlled unit';
      $('selectedKiller').hidden = !death;
      $('selectedKiller').textContent = death ? P.killerLabel(death, clock, order) : '';
      $('selectedStatus').classList.toggle('uncertain', !s || !['recorded', 'interpolated'].includes(s.status));
      const recordIndex = P.lastIndex(recordKeys, clock, order), record = replay.records[recordIndex];
      const fields = [
        ['Recorded team', s ? teamName(s.track) : '—'], ['Team evidence', s?.track.teamSource ? `Spawn update ${s.track.teamSource.update}` : '—'],
        ['Player slot', s?.track.slot ?? p?.slot], ['Unit datum', s?.track.datum || '—'], ['Record update', record?.[1] ?? '—'],
        ['X', format(s?.position?.[0], 3)], ['Y', format(s?.position?.[1], 3)], ['Z', format(s?.position?.[2], 3)],
        ['Last position clock', s?.sample?.[0] ?? '—'], ['Sample age', s?.sample ? `${format(s.age, 3)} s` : '—'],
        ['Position source bit', s?.sample?.[6] ?? '—'], ['Next sample clock', s?.nextSample?.[0] ?? '—'],
        ['Aim state age', s?.aim ? `${format(s.aim.age, 3)} s` : 'Unknown'], ['Segment began', s?.track.startReason || '—'],
      ];
      if(s?.vehicleSeat)fields.push(['Vehicle datum',s.vehicleSeat.vehicleDatum],['Recorded seat',`${s.vehicleSeat.index} / ${s.vehicleSeat.label}`],['Seat source bit',s.vehicleSeat.sourceBit],['Seat rendering','Authored marker and pose; native runtime pose unverified']);
      $('details').replaceChildren(...fields.flatMap(([label, value]) => [textElement('dt', label), textElement('dd', String(value))]));
      const eventIndex = P.lastIndex(eventKeys, clock, order), events = [];
      for (let i = eventIndex; i >= 0 && events.length < 8; i--) {
        const e = replay.events[i]; if (clock - e.clock > rate * 6) break;
        if (!$('allEvents').checked && !e.participants.some(ref => ref.slot === p?.slot)) continue;
        const item = textElement('div', '', 'event'), button = textElement('button', timeText(e.clock));
        button.onclick = () => seek(e.clock, {order:e.order}); button.title = `Seek to update ${e.update}, queue order ${e.order}`;
        const vehicleHit=replay.vehicles?.weaponHits?.find(h=>h.key[0]===e.clock&&h.key[1]===e.order);
        item.append(button, document.createTextNode(vehicleHit?'Vehicle weapon hit / '+vehicleHit.weaponPath.split('\\').at(-1):e.name.replaceAll('_', ' ')));
        item.append(textElement('small', e.participants.filter(ref => ref.datum).map(ref => `ref ${ref.index}: ${ref.name || ref.datum}`).join(' · ') || 'No unit references'));
        events.push(item);
      }
      $('events').replaceChildren(...(events.length ? events : [textElement('div', 'No matching replicated events in the last 6 seconds. This does not establish inactivity.', 'event-empty')]));
      $('clock').textContent = `Clock ${format(clock, 2)} · update ${record?.[1] ?? '—'}`;
    }
    function sampleParentSnapshot(force = false) {
      // The embedded first-person view samples its own actors. Parent world
      // samples are needed only for tactical/follow views, vitality markers,
      // and the slower inspector panel refresh.
      if (!force && animatedBeta.enabled && !animatedBeta.orbiting && !animatedBeta.following &&
          !followCamera && !freeCamera && !$('follow').checked && !heatView && !showVitals) return false;
      snapshot = P.stateAt(replay, clock, options());
      return true;
    }
    function render(now) {
      if (graphicsPaused || window.HaloGraphicsRecovery?.pending) return;
      // Consume this request before drawing so synchronous readiness callbacks
      // can request the next frame without having their invalidation erased.
      dirty = false;
      const hasFrameSnapshot = sampleParentSnapshot();
      renderer.environmentState=window.HaloEnvironment?.sample(replay.environment,clock,order,replay.mapVariant,$('showSpawnPoints').checked&&!presentation.cleanFeed);
      window.HaloVisibleVehicleFrame=window.HaloVisibleVehicleTimeline?.sample(clock,order)??null;
      updateObjectives();
      const s = hasFrameSnapshot ? cameraState() : null;
      const followAnchor = (followCamera || $('follow').checked) ? P.followAnchor(replay,cameraPlayerId(),clock,options(),snapshot) : null;
      const feed = P.killFeed(deathRecords, clock, { order, rate });
      const recent=deathRecords.filter(d=>P.beforeOrAt(d.start,clock,order)&&clock-d.start[0]<8*rate).slice(-4);
      feed.forEach((item,i)=>{item.text=window.HaloNativeKillFeed.message(recent[i],clock,order,(animatedBeta.enabled||followCamera)?selected:null);});
      syncReconstructedMedals();
      const medals=window.HaloMedals.sample(medalHud.timeline,selected,clock,order);
      // Medal text is a feed message with the native message lifetime, not the medal sprite's.
      const medalMessages=medalHud.timeline.events.filter(m=>m.text&&m.playerId===selected&&P.beforeOrAt(m.key,clock,order)&&clock-m.key[0]<8*rate).map(m=>({key:m.key,text:m.text,opacity:1,flash:'self'}));
      const pickupMessages=window.HaloNativeKillFeed.equipmentPickups(replay,selected,clock,order,rate).concat(window.HaloNativeKillFeed.weaponPickups(replay,selected,clock,order,rate));
      const notices=window.HaloNotifications.sample(notificationTimeline,(animatedBeta.enabled||followCamera)?selected:null,clock,order,rate);
      // A resolved native kill notice takes precedence over the reconstructed
      // death notice for the same victim/tick. Other deaths remain diagnostic.
      // A reconstructed notice flashes as the native row it stands in for (deathFlash).
      const feedViewer=(animatedBeta.enabled||followCamera)?selected:null;
      const deathMessages=feed.map((item,i)=>({...item,key:recent[i].start,flash:deathFlash(recent[i],feedViewer)})).filter((item,i)=>!window.HaloNativeKillFeed.deathNotice(notices,recent[i]));
      // Native CHUD message slots: newest at the anchor, older rows slide below and expire.
      // The watched player's death and respawn change the HUD unit, which clears every row
      // (1802D0674 -> 1802CF628; HaloMedals.hudUnitChanges).
      const hudResets=feedViewer!=null?window.HaloMedals?.hudUnitChanges?.(replay,feedViewer)??[]:[];
      const messages=window.HaloNativeKillFeed.slots(deathMessages.concat(medalMessages,pickupMessages,notices),clock,order,rate,undefined,hudResets);
      const focusedDeath=(followCamera||animatedBeta.enabled)?activeDeath(selected):null;
      // The state message: the respawn countdown while dead, "Welcome!" for the first 3 s of the round while alive.
      const respawnHud=focusedDeath?window.HaloNativeKillFeed.respawn(focusedDeath,clock,order,replay):stateRecentlyStarted(followCamera||animatedBeta.enabled,clock,order);
      // While the respawn-time scoreboard is up the engine draws no CHUD messages: no countdown, no feed rows (engine
      // recording, Assembly asq_descent ticks 2130-2215: board only; 2115 still shows "Respawn in 1" and the feed).
      // The board opens on the first tick with respawn seconds <= 1 (native-scoreboard.js respawnState, same inputs) and its
      // widgets fade in over ui fade_in_250 (alpha 0 until 125 ms, 1 at 250 ms); the messages fade out against it.
      let boardAlpha=0;
      if(focusedDeath&&animatedBeta.enabled&&!followCamera&&respawnHud?.timerZero!=null&&Math.floor(clock)>3*rate){const ms=(clock-(respawnHud.timerZero-2*rate+1))*1000/rate;boardAlpha=ms>=250?1:ms>125?(ms-125)/125:0;}
      const messageAlpha=1-boardAlpha;
      updateKillFeed(boardAlpha>=1?[]:boardAlpha>0?messages.map(m=>({...m,opacity:(m.opacity??1)*messageAlpha})):messages,boardAlpha>=1?null:boardAlpha>0&&respawnHud?{...respawnHud,opacity:messageAlpha}:respawnHud);
      updateMedalHud(medals);
      updateTileHuds(recent,()=>P.killFeed(deathRecords, clock, { order, rate }));
      if (followCamera && followAnchor?.position) {
        const aimAngles = followAimAngles(followAnchor);
        const nowSeconds = now / 1000, dt = lastCameraTick ? Math.min(.1, Math.max(0, nowSeconds - lastCameraTick)) : .1;
        lastCameraTick = nowSeconds;
        const ease = 1 - Math.exp(-dt / .11);
        if (!followSmooth || followSmooth.track !== followAnchor.track) {
          followSmooth = { track: followAnchor.track, azimuth: aimAngles?.azimuth ?? camera.azimuth, elevation: aimAngles?.elevation ?? camera.elevation };
        } else {
          if (aimAngles) {
            followSmooth.azimuth += angleDelta(followSmooth.azimuth, aimAngles.azimuth) * ease;
            followSmooth.elevation += (aimAngles.elevation - followSmooth.elevation) * ease;
          }
        }
        const aimError = aimAngles ? Math.max(Math.abs(angleDelta(followSmooth.azimuth, aimAngles.azimuth)), Math.abs(followSmooth.elevation - aimAngles.elevation)) : 0;
        cameraSmoothing = aimError > .001;
        camera.azimuth = followSmooth.azimuth + (camera.followYawOffset || 0);
        camera.elevation = Math.max(-1.45, Math.min(1.45, followSmooth.elevation + (camera.followPitchOffset || 0)));
        // Playback already interpolates valid movement. A second positional low-pass
        // lags below rising floors and flies through geometry after seeks/respawns.
        const eye = [followAnchor.position[0], followAnchor.position[1], followAnchor.position[2] + .68], m = R.basis(camera);
        const forward = [-m[2], -m[5], -m[8]];
        camera.center = camera.thirdPerson ? eye : eye.map((v, i) => v + forward[i] * camera.distance);
        camera.safeDistance = camera.thirdPerson ? renderer.safeCameraDistance(camera, .15) : camera.distance;
      } else {
        cameraSmoothing = false;
        followSmooth = null; lastCameraTick = 0;
        if ($('follow').checked && followAnchor?.position) camera.center = [...followAnchor.position];
      }
      window.HaloFollowDebug={clock,selected,enabled:followCamera||$('follow').checked,mode:followCamera?'camera':$('follow').checked?'map':'off',trackId:followAnchor?.track.id??null,lifetime:followAnchor?.track.lifetime??null,status:followAnchor?.status??null,position:followAnchor?.position??null,center:[...camera.center]};
      const displayBounds = hasFrameSnapshot ? sliceBounds() : replay.viewBounds;
      const units = !hasFrameSnapshot ? [] : heatHidesPlayers()&&!presentation.cleanFeed ? [] : heatView&&camera.mode==='2d'&&!presentation.cleanFeed ? snapshot.controlled : $('bodies').checked ? snapshot.units : snapshot.controlled;
      const drawUnits = followCamera && !camera.thirdPerson ? units.filter(unit => unit.track.playerId!==cameraPlayerId()) : units;
      if (heatView) updateHeatmap(displayBounds);
      syncNativeHeat();
      // Follow uses full level geometry with normal frustum/depth occlusion.
      // Tactical height slices and the replay crop apply only to overview views.
      // World overlays for the 3D frame (replay-overlay-sampling.js, shared with the isolated frame).
      const worldOverlays=window.HaloReplayOverlaySampling.sample({replay,clock,order,rate,interpolate:$('interpolate').checked,samplingOptions:options(),
        showSpawnPoints:$('showSpawnPoints').checked,showProjectiles,showTracers,showBlasts,showRanges,showVitals,showHill:$('showHill').checked,cleanFeed:presentation.cleanFeed,playerInfo:playerInfoVisible(),
        objectiveState,environmentState:renderer.environmentState,vehicles:window.HaloVisibleVehicleFrame,obstruction:renderer,controlled:snapshot?.controlled??null});
      const {projectiles,tracers,blasts}=worldOverlays;
      const detailedOrbit=camera.mode==='3d'&&!followCamera&&!freeCamera&&(!heatView||presentation.cleanFeed||nativeHeatOrbit())&&(!animatedBeta.enabled||animatedBeta.orbiting);
      if(detailedOrbit)animatedBeta.enableOrbit(()=>({...camera,cameraSeq:orbitStreamSeq}));else if(animatedBeta.orbiting)animatedBeta.disable();
      $('stage').classList.toggle('detailed-orbit',detailedOrbit);
      animatedBeta.update(clock,order,s,options(), {
        dollyPath: dolly?.visible === true&&!presentation.cleanFeed,
        orbitOverlay:detailedOrbit?{units:drawUnits,displayBounds,objectiveState,influenceSnapshot:{controlled:snapshot.controlled}}:null,
        ...worldOverlays
      });
       // The child retains its completed image through asynchronous seek work.
       // Only explicit orbit/follow views expose the parent map as a fallback.
       const showingFallback=!animatedBeta.enabled||animatedBeta.fallback&&(animatedBeta.orbiting||animatedBeta.following);
       setNativeViewCovers(animatedBeta.enabled);
       // A temporary child hold must not upload a second map in the parent GL
       // context. A selected parent view or unavailable child still needs it;
       // an attested source failure can leave the child's loading flag set.
       // Native view (12-12): the host draws the orbit view, so an orbit/follow fallback while the detailed view loads keeps the
       // plain grid map; the page's textured map copy loads only for a page-drawn view (3D view off: free camera, heatmap) or a
       // failed detailed view. Before, every launch loaded it here at startup (animated-fallback with loading false) and kept it.
       // Opt-out HaloPrototype.nativePageMapOnDemand=false (local-visuals.js uses the same switch).
       const nativePageMapOnDemand=window.HaloPrototype?.nativeView===true&&window.HaloPrototype?.nativeViewMirror!==true&&window.HaloPrototype?.nativePageMapOnDemand!==false;
       if(showingFallback&&(!animatedBeta.enabled||(!nativePageMapOnDemand&&!animatedBeta.loading)||window.HaloAnimatedPresentation?.visualsError))renderer.ensureLocalScene?.().catch(()=>{});
       // Until the detailed 3D view first appears, the grid map (renderer.js map mesh) stays drawn and usable: orbit, zoom,
       // select and play on it while the detailed view loads. A badge says the detailed view is on its way; no full-stage cover
       // (11-24: the cover turned the grid black for the whole detailed load).
       if(animatedBeta.enabled&&window.HaloAnimatedPresentation?.visible)detailedViewShown=true;
       // One loading label: while the badge shows, the bottom status note is hidden (analysis-overlays.css). A failure
       // drops the badge so the note can say what went wrong.
       const detailedLoadPending=animatedBeta.enabled&&showingFallback&&!detailedViewShown&&!animatedBeta.error&&!window.HaloAnimatedPresentation?.visualsError;
       $('stage').classList.toggle('detailed-view-loading',detailedLoadPending);
       $('stage').classList.toggle('detailed-view-failed',animatedBeta.enabled&&!!animatedBeta.error);
       $('stage').classList.toggle('animated-fallback',animatedBeta.fallback&&(animatedBeta.orbiting||animatedBeta.following));
      const navpointPresentation=window.HaloAnimatedPresentation;
      // The isolated frame's presented clock trails the transport by a tick; its labels follow the presented frame.
      const navpointsPresented=navpointPresentation?.visible&&(isolatedFrame||navpointPresentation.presentedClock===clock);
      const navpointFrame=navpointsPresented?animatedBeta.navpointFrame:null;
      updatePlayerNavpoints(animatedBeta.following?'follow':animatedBeta.enabled&&!animatedBeta.orbiting?'first':'map',
        navpointsPresented?animatedBeta.navpointViewKey:null,navpointFrame,
        isolatedFrame&&navpointFrame?navpointFrame.clock:clock,isolatedFrame&&navpointFrame?navpointFrame.order:order);
      updateTileNavpoints(navpointsPresented?animatedBeta.tileNavpointFrames:null);
      $('combatOverlayStatus').hidden = !showBlasts && !showVitals;
      setText($('combatOverlayStatus'), [showBlasts ? `${blasts.length} frag/plasma blast ranges · walls can block damage` : '', showVitals ? 'H: health · S: shields · ≈ recorded % · — unknown' : ''].filter(Boolean).join(' | '));
      $('tracerCount').hidden = !showTracers;
      setText($('tracerCount'), `${tracers.length} approximate shot tracers`);
      $('projectileCount').hidden = !showProjectiles;
      setText($('projectileCount'), `● ${projectiles.length} projectiles`);
       if(showingFallback)renderer.draw(camera, displayBounds, drawUnits, { deadTracks: ['googlyEyes','ghost','spider'].some(id=>$(id).checked) ? replay.players.map(p=>window.HaloPlayback.animatedFocus(replay,p.identifier,clock,{order})).filter(a=>a?.mode==='death').map(a=>a.bodyTrack.id) : [], beanFun: Object.fromEntries(["googlyEyes","witchHat","santaHat","squigglyArms","ghost","spider"].map(id=>[id,$(id).checked])), effectTime: clock/rate, environment: window.HaloEnvironment?.sample(replay.environment,clock,order,replay.mapVariant,$('showSpawnPoints').checked&&!presentation.cleanFeed), groundWeapons: window.HaloGroundWeapons?.sample(replay.groundWeapons,clock,order)||[], projectiles: projectiles.concat(tracers, camera.mode === '3d' ? combatOverlay.rings(blasts) : []), clipGeometry: !followCamera, xray: $('xray').checked&&!presentation.cleanFeed, heightRange: replay.viewBounds[2], color, objective: $('showHill').checked&&!presentation.cleanFeed ? objectiveState : null, heatVolume: heatView&&!presentation.cleanFeed && camera.mode === '3d' ? heatmap.volume : null });
       parentPresentationVisible=showingFallback;
       if(parentPresentationVisible)parentPresentedClock=clock;
       if(showingFallback)drawOverlay(drawUnits, displayBounds);else if(animatedBeta.orbiting&&!showingFallback)drawOrbitOverlay();else clearMapOverlay();
      syncNativeInfluence(animatedBeta.orbiting&&!showingFallback&&playerInfoVisible()&&!presentation.cleanFeed?spawnInfluence.zones():[]);
      drawXrayOverlay();
      if (camera.mode === '2d' && showProjectiles) window.HaloProjectiles.draw2d(ctx, projectiles, camera, widthOf(overlay), heightOf(overlay), displayBounds);
      if (camera.mode === '2d' && showBlasts) combatOverlay.draw2d(ctx, blasts, camera, widthOf(overlay), heightOf(overlay), displayBounds);
      if (camera.mode === '2d' && showTracers) window.HaloTracers.draw2d(ctx, tracers, camera, widthOf(overlay), heightOf(overlay), displayBounds);
      $('timeline').value = clock; setText($('time'), timeText(clock));
      screenAnnotations.draw(clock);
      window.HaloNativePageHud?.present(...sizeOf($('stage')));
      dolly?.refresh();
       if (now - lastPanelTime > 100 || !playing) { if (!hasFrameSnapshot) sampleParentSnapshot(true); updatePanels(); lastPanelTime = now; }
    }
    // The first detailed load does not hold the film: the grid map is the picture until the detailed view first appears, and the
    // detailed view joins at the clock it is handed then. Later holds (seeks, POV changes) keep the detailed view in step as before.
    function transportBlocked(){
      if(animatedBeta.enabled&&!detailedViewShown&&animatedBeta.fallback&&(animatedBeta.orbiting||animatedBeta.following))return false;
      return animatedBeta.enabled?animatedBeta.transportBlocked:renderer.localSceneLoading===true;
    }
    readPlaybackStatus=()=>{
      const detail=window.HaloFrameHandoff?.status,enabled=animatedBeta.enabled;
      const source=renderer.localSceneSource,recovery=window.HaloGraphicsRecovery;
      const detailedVisible=enabled&&detail?.visible;
      const parentVisible=parentPresentationVisible&&(!enabled||animatedBeta.fallback&&(animatedBeta.orbiting||animatedBeta.following));
      return {playing,blocked:transportBlocked(),blockReason:enabled?detail?.blockReason:renderer.localSceneLoading?'parent-scene':null,
        hidden:document.hidden,speed:Math.max(0,Number($('speed').value)||0),atEnd:clock>=replay.lastClock,
        clock,order,clockSource:transport.last?.source,filmSha256:replay.film.sha256,mapSha256:replay.map.sha256,
        seekEpoch:window.HaloFramePipeline?.epoch,sourceRevision:source?.revision,sourceUrl:source?.url,
        graphicsPending:recovery?.pending,graphicsPaused,recovery:recovery?.status,
        viewReason:enabled?detail?.viewReason:renderer.localSceneLoading?'parent-scene':null,viewError:enabled?detail?.error:source?.error,
        presentation:{visible:!!detailedVisible||!!parentVisible,mode:detailedVisible?'detailed':enabled?'fallback':'map',
          retained:!!detailedVisible&&detail.retained,clock:detailedVisible?detail.presentedClock:parentPresentedClock,frameId:detailedVisible?detail.frameId:null},
        preparation:enabled?detail?.preparation:renderer.localSceneLoading?{state:'preparing',reason:'parent-scene',nonBlocking:false}:null};
    };
    function advanceTransport(){
      const speed=Math.max(0,Number($('speed').value)||0);
      const sampledAt=performance.now();
      const value=transport.sample({clock,now:sampledAt,playing:playing&&!document.hidden&&!graphicsPaused,blocked:transportBlocked(),speed,rate,epoch:window.HaloFramePipeline?.epoch??0,audioContext:weaponAudio.enabled?weaponAudio.context:null});
      playbackController.advance(value);
      dolly?.sync();
      // at / ticksPerMs: when this clock was sampled (epoch ms) and how fast it runs, for the 3D frame, which applies it a
      // little later and works out the film time of that moment itself (frame-boot.js liveClock). 0 while the clock is held.
      // Reaching the last tick pauses inside advance(), which resets the transport: transport.last is null then.
      window.HaloTransport={...transport.last,clock,blocked:transportBlocked(),at:performance.timeOrigin+sampledAt,ticksPerMs:transport.last?.running&&clock===value?rate*speed/1000:0};
      if(window.HaloFrameTrace?.enabled)window.HaloFrameTrace.record('transport',{clock,playing,blocked:window.HaloTransport.blocked,speed,dirty});
    }
    function syncAudio(){
      // The enable handler installs the current timeline and calls syncAudio.
      // A muted mixer has no live state to advance, so skip actor sampling.
      if(!weaponAudio.enabled)return;
      weaponAudio.setTimeline(animatedBeta.actions,medalHud.timeline);
      // Audio's listener must be sampled at transport time, not from the last
      // rendered UI snapshot (which may still be preparing a material).
      // A retained visual camera target is not an audio POV after deselection.
      const listenPlayer=selected!=null&&audioPerspective.value==='player',
        state=listenPlayer?replay.tracks.filter(t=>t.slot>=0&&t.playerId===selected).map(t=>P.sampleTrack(t,clock,{rate,...options(),order})).find(Boolean):null;
      let listener=animatedBeta.audioListener;
      if(listenPlayer&&state?.position)listener={position:state.position.map((v,i)=>v+(i===2?.62:0)),forward:playerTimeline(replay.playerInputFrames,state.track).frame(clock,order).direction||state.aim?.direction||[0,1,0],up:[0,0,1]};
      else if(!listener){const m=R.basis(camera),distance=camera.perspective?(camera.safeDistance??camera.distance):Math.max(4,heightOf(overlay)/(camera.scale||10)/2);listener={position:camera.center.map((v,i)=>v+[m[2],m[5],m[8]][i]*distance),forward:[-m[2],-m[5],-m[8]],up:[m[1],m[4],m[7]]};}
      weaponAudio.update({clock,order,contextSeconds:transport.last?.smooth?transport.last.seconds:undefined,playing:playing&&!document.hidden,holding:transportBlocked(),speed:Number($('speed').value),rate,focusTrack:state?.track.id,focusPlayerId:listenPlayer?selected:null,listener,personal:listenPlayer});
      if(audioSettings.open&&weaponAudio.enabled)audioEvidence.textContent=`${weaponAudio.sources.size} active sounds · ${weaponAudio.cues.length.toLocaleString()} timed cues · ${Math.round((weaponAudio.stats.decodedBytes||0)/1048576)} MB prepared`;
    }
    // The display loop already advances transport and schedules audio with a
    // 100 ms lookahead. Keep this timer only as a fallback when rAF stalls.
    let lastAnimationFrameAt=performance.now();
    const audioPump=setInterval(()=>{if(!playing||!weaponAudio.enabled||graphicsPaused||window.HaloGraphicsRecovery?.pending||performance.now()-lastAnimationFrameAt<50)return;try{advanceTransport();syncAudio();}catch(e){pause();playbackDiagnostics.lastError=e.stack||e.message;fail(e.message);}},25);
    window.addEventListener('pagehide',()=>clearInterval(audioPump),{once:true});
    document.addEventListener('visibilitychange',()=>{transport.reset();lastTime=performance.now();weaponAudio.discontinuity();syncAudio();});
    restoreAudio();
    function frame(now) {
      lastAnimationFrameAt=performance.now();
      if(window.HaloFrameTrace?.enabled)window.HaloFrameTrace.record('parent-raf',{clock,playing,dirty});
      if (graphicsPaused || window.HaloGraphicsRecovery?.pending) { publishPlaybackStatus();lastTime=now; requestAnimationFrame(frame); return; }
      try {
        // rAF timestamps are sampled before callbacks. A seek/play event may set
        // lastTime later in the same browser frame; that must never rewind time.
        const elapsed = Math.max(0, now - lastTime);
        playbackDiagnostics.frames++;
        if(now < lastTime)playbackDiagnostics.negativeDeltas++;
        if(playing && transportBlocked())playbackDiagnostics.loadingHoldMs+=elapsed;
        advanceTransport();
        // Multi-view auto director: switch to this tick's shot before the draw (multi-view.js direct).
        window.HaloMultiView?.direct?.(clock);
        // Schedule audio before the expensive synchronous draw. The 25 ms
        // pump also services asynchronous render waits between display frames.
        syncAudio();
        lastTime = Math.max(lastTime, now);
        // Present on the browser refresh cadence. The film tick rate controls
        // timeline sampling, not display refresh; a 60 Hz gate causes uneven
        // frame spacing on displays such as 144 Hz.
        if (dirty) {
          if(window.HaloFrameTrace?.enabled)window.HaloFrameTrace.record('parent-render-start',{clock});
          const renderStart=performance.now();if(window.HaloPrototype?.pipelineReadiness||window.HaloPrototype?.pipelineQueries||window.HaloPrototype?.pipelineBackground){const p=window.HaloFramePipeline??={epoch:0,sequence:0,reason:'initial'};p.sequence++;p.previousClock=p.clock;p.clock=clock;p.continuous=p.lastEpoch===p.epoch&&p.clock>=p.previousClock;p.lastEpoch=p.epoch;}render(now);
          playbackDiagnostics.renders++;
          playbackDiagnostics.renderMs=performance.now()-renderStart;
          playbackDiagnostics.maxRenderMs=Math.max(playbackDiagnostics.maxRenderMs,playbackDiagnostics.renderMs);
          if(window.HaloFrameTrace?.enabled)window.HaloFrameTrace.record('parent-render-end',{clock,durationMs:playbackDiagnostics.renderMs});
        }
        Object.assign(playbackDiagnostics,{clock,playing,loading:sceneLoading(),order:Number.isFinite(order)?order:null});
        if (followCamera && cameraSmoothing) dirty = true;
      } catch (e) { pause(); dirty = false; playbackDiagnostics.lastError=e.stack||e.message;fail(e.message); }
      finally { publishPlaybackStatus();requestAnimationFrame(frame); }
    }
    $('view2d').onclick = () => switchView('2d'); $('view3d').onclick = () => switchView('3d');
    $('viewHeatmap').onclick = () => { heatView = !heatView; if(heatView&&animatedBeta.enabled&&!animatedBeta.orbiting)switchView('3d'); lastHeatAt = 0; updateViewControls(); dirty = true; };
    $('play').onclick = togglePlay; $('start').onclick = start; $('previous').onclick = previous; $('next').onclick = next;
    $('timeline').oninput = e => seek(Number(e.target.value),{preservePlaying:true});
    function toggleFollowCamera(thirdPerson = false) {
      leaveGrid();
      stopFreeCamera();
      if (followCamera && !!camera.thirdPerson !== thirdPerson) stopFollowCamera();
      else if (followCamera) { stopFollowCamera(); dirty = true; return; }
      if (camera.mode !== '3d') switchView('3d');
      leaveHeatmap();
      {
        animatedBeta.disable();
        followCamera = true;
        camera.thirdPerson = thirdPerson;
        $('followCamera').setAttribute('aria-pressed', String(!thirdPerson));
        $('thirdPersonCamera').setAttribute('aria-pressed', String(thirdPerson));
      }
      if (followCamera) {
        $('follow').checked = false;
        camera.perspective = true; camera.fov = 75 * Math.PI / 180; camera.distance = thirdPerson ? 1.2 : 8;
        camera.followYawOffset = 0; camera.followPitchOffset = 0;
        followSmooth = null; cameraSmoothing = false; lastCameraTick = 0;
        savedXray = $('xray').checked; $('xray').checked = false; $('xray').disabled = true;
        for (const id of ['floorMode', 'sliceHeight', 'sliceWidth']) $(id).disabled = true;
        fitted = false;
        animatedBeta.enableFollow(()=>({...camera,center:[...camera.center]}));
        updateViewControls();
      }
      dirty = true;
    };
    $('followCamera').onclick = () => toggleFollowCamera(false);
    $('thirdPersonCamera').onclick = () => toggleFollowCamera(true);
    function toggleFreeCamera() {
      if (freeCamera) { stopFreeCamera(); dirty = true; return; }
      leaveGrid();
      // Keep the current viewpoint when leaving orbit or a player camera.
      const m=R.basis(camera);
      const distance=camera.perspective?(camera.safeDistance??camera.distance):Math.max(4,overlay.clientHeight/(camera.scale||10)/2);
      let eye=camera.center.map((value,i)=>value+[m[2],m[5],m[8]][i]*distance);
      if(animatedBeta.enabled&&!animatedBeta.orbiting&&!animatedBeta.following){
        const state=cameraState(),aim=state?.aim?.direction;
        if(state?.position&&aim){
          eye=[state.position[0],state.position[1],state.position[2]+.68];
          camera.azimuth=Math.atan2(aim[0],aim[1]);
          camera.elevation=-Math.asin(Math.max(-1,Math.min(1,aim[2])));
        }
      }
      stopFollowCamera();
      if(camera.mode!=='3d')switchView('3d');
      leaveHeatmap();
      animatedBeta.disable();
      freeCamera=true;
      const freeBasis=R.basis(camera);
      camera.center=eye.map((value,i)=>value-[freeBasis[2],freeBasis[5],freeBasis[8]][i]*.1);
      camera.perspective=true;camera.fov=75*Math.PI/180;camera.distance=.1;camera.safeDistance=.1;
      camera.thirdPerson=false;
      $('follow').checked=false;
      $('freeCamera').setAttribute('aria-pressed','true');
      $('stage').classList.add('free-camera');
      fitted=false;
      animatedBeta.enableFollow(()=>({...camera,center:[...camera.center],freecam:true}));
      dolly?.setFree(true);
      updateViewControls();dirty=true;
    }
    $('freeCamera').onclick=toggleFreeCamera;
    dolly = window.HaloDollyCamera.attach({replay,camera,stage:$('stage'),inspector:document.querySelector('.inspector'),button:$('dollyCamera'),
      getClock:()=>clock,isPlaying:()=>playing,seek,pause,play,
      ensureFree:()=>{if(!freeCamera)toggleFreeCamera();},invalidate:()=>{dirty=true;},
      presentedView:()=>animatedBeta.dollyView,isDetailed:()=>animatedBeta.enabled&&!animatedBeta.fallback});
    window.HaloDollyDebug=dolly;
    for (const id of ['showSpawnInfluence', 'showSpawnPoints', 'respawnEstimates', 'detailedPlayers', 'googlyEyes', 'witchHat', 'santaHat', 'squigglyArms', 'ghost', 'spider', 'interpolate', 'sampleDots', 'bodies', 'maxGap', 'trailLength', 'floorMode', 'sliceHeight', 'sliceWidth', 'follow', 'xray', 'xrayMode', 'allEvents', 'colorMode', 'heatWindow', 'heatScope', 'heatRadius', 'heatMarkers']) $(id).oninput = () => {
      if(id==='showSpawnInfluence')updateViewControls();
      if (id === 'follow' && $('follow').checked) {
        if(followCamera)stopFollowCamera();
        if(freeCamera)stopFreeCamera();
      }
      dirty = true; lastPanelTime = 0; lastHeatAt = 0;
    };
    $('rate').value = rate;
    $('rate').onchange = e => { e.target.value = rate; };
    $('exportFrame').onclick = () => {
      render(performance.now());
      const document = { schema: 'halo3-viewer-frame-evidence/v1', film: replay.film, map: replay.map, meshHash: map.meshSha256, meshSourceToWorld: map.sourceToWorld, meshPositionsSpace: map.positionsSpace, clock, order: Number.isFinite(order) ? order : 'end-of-clock',
        playbackRate: rate, selectedPlayer: selectedPlayer(), settings: { ...options(), order: Number.isFinite(order) ? order : 'end-of-clock' }, camera,
        heatmap: heatView ? { metric: 'supported-player-presence-seconds', settings: heatSettings, coverage: heatResult } : null,
        scoreboard: scoreboardState,
        vitality: showVitals ? snapshot.controlled.map(s => ({ trackId: s.track.id, ...combatOverlay.vitality(s.track, clock, order) })) : null,
        blastRanges: showBlasts ? combatOverlay.blasts(replay, clock, order, rate) : null,
        objective: objectiveState ? { ...objectiveState, boundaryVisible: $('showHill').checked, inference: objectiveData.inference, filmHash: objectiveData.filmHash, mapHash: objectiveData.mapHash } : null,
        units: snapshot.units.map(s => ({ datum: s.track.datum, lifetime: s.track.lifetime, slot: s.track.slot, playerId: s.track.playerId, name: s.track.name, status: s.status,
          team: s.track.team, teamSource: s.track.teamSource, position: s.position, sample: s.sample, nextSample: s.nextSample, aim: s.aim, segmentStart: s.track.start, segmentEnd: s.track.end })), columns: replay.columns, limitations: replay.warnings };
      const url = URL.createObjectURL(new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' }));
      const link = window.document.createElement('a'); link.href = url; link.download = `${map.name}-clock-${clock.toFixed(2)}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    function zoomFollowCamera(deltaY) {
      // Dolly along the assigned aim axis; render still resolves wall clearance.
      if (camera.thirdPerson) camera.distance = Math.max(.35, Math.min(12, camera.distance * Math.exp(deltaY * .001)));
      else camera.fov = Math.max(35, Math.min(100, camera.fov * 180 / Math.PI * Math.exp(deltaY * .001))) * Math.PI / 180;
    }
    // Preparing a replacement for an intact view must not cancel its drag.
    // Initial exposure and newly visible source materials can wait asynchronously;
    // the pointer must remain free to choose the next view while a frame is retained.
    const mapInputReady=()=>$('loading').classList.contains('hidden')&&!graphicsPaused&&!window.HaloGraphicsRecovery?.pending;
    const cancelMapDrag=e=>{drag=null;if(overlay.hasPointerCapture(e.pointerId))overlay.releasePointerCapture(e.pointerId);};
    const nativeFollowInput=e=>{if(!mapInputReady()||!followCamera)return;const input=e.detail;if(input.deltaY!==undefined)zoomFollowCamera(input.deltaY);else {camera.followYawOffset=(camera.followYawOffset||0)-input.dx*.007;camera.followPitchOffset=(camera.followPitchOffset||0)+input.dy*.007;}fitted=false;dirty=true;};
    window.addEventListener('halo-follow-camera-input',nativeFollowInput);window.addEventListener('pagehide',()=>window.removeEventListener('halo-follow-camera-input',nativeFollowInput),{once:true});
    // Orbit input goes straight to the native view. The host draws its retained picture every vsync, but its camera used to
    // arrive only with a frame presentation (page draw -> packet -> 3D frame draw with every body posed -> capture -> bridge),
    // so a drag turned at the presentation rate. The page now sends the orbit camera itself ('renderer-camera', matrices from
    // HaloRenderer.orbitMatrices = the frame's applyOrbitCamera) with a sequence number; every packet carries the sequence its
    // camera was read at (enableOrbit provider), and the host keeps the streamed camera over a presentation of an older one.
    // One message in flight, the newest waiting. HaloPrototype.orbitCameraStream=false turns it off.
    let orbitStreamBusy=false,orbitStreamNext=null;
    function streamOrbitCamera(){
      if(window.HaloPrototype?.nativeView!==true||window.HaloPrototype?.orbitCameraStream===false||typeof window.MCCDesktop?.native!=='function')return;
      if(!animatedBeta.orbiting||camera.mode!=='3d'||followCamera||freeCamera)return;
      const [width,height]=sizeOf($('stage'));if(!(width>0&&height>0))return;
      const message={...R.orbitMatrices(camera,width,height),seq:++orbitStreamSeq};
      if(orbitStreamBusy){orbitStreamNext=message;return;}
      const send=m=>{orbitStreamBusy=true;window.MCCDesktop.native('renderer-camera',m).then(r=>{window.nativeOrbitStream=r;},e=>{window.nativeOrbitStream={error:String(e?.message||e)};})
        .finally(()=>{orbitStreamBusy=false;const next=orbitStreamNext;orbitStreamNext=null;if(next)send(next);});};
      send(message);
    }
    overlay.onwheel = e => {
      e.preventDefault();
      markPlaybackInteraction();
      if(!mapInputReady())return;
      if (followCamera) zoomFollowCamera(e.deltaY);
      else if(freeCamera){
        dolly?.manual();
        const m=R.basis(camera),step=Math.max(-8,Math.min(8,-e.deltaY*.015));
        camera.center=camera.center.map((value,i)=>value-[m[2],m[5],m[8]][i]*step);
      }
      else camera.scale = Math.max(1, Math.min(250, camera.scale * Math.exp(-e.deltaY * .001)));
      fitted = false; dirty = true; streamOrbitCamera();
    };
    overlay.onpointerdown = e => { markPlaybackInteraction();if (e.button !== 0||!mapInputReady())return; if(freeCamera)dolly?.manual(); drag = { x: e.clientX, y: e.clientY, center: [...camera.center], azimuth: camera.azimuth, elevation: camera.elevation, shift: e.shiftKey, moved: false }; overlay.setPointerCapture(e.pointerId); };
    overlay.onpointermove = e => {
      if(!mapInputReady()){cancelMapDrag(e);return;}
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > 3) drag.moved = true;
      if (!drag.moved) return;
      if(freeCamera)dolly?.manual();
      if (camera.mode === '3d' && !drag.shift) {
        const oldBasis=freeCamera?R.basis(camera):null;
        const eye=oldBasis?camera.center.map((value,i)=>value+[oldBasis[2],oldBasis[5],oldBasis[8]][i]*camera.distance):null;
        // Freecam turns toward the pointer; orbit drags the scene around its pivot.
        camera.azimuth = drag.azimuth + (freeCamera ? dx : -dx) * .007; camera.elevation = Math.max(followCamera||freeCamera ? -1.45 : .08, Math.min(1.5, drag.elevation + dy * .007));
        if(eye){const newBasis=R.basis(camera);camera.center=eye.map((value,i)=>value-[newBasis[2],newBasis[5],newBasis[8]][i]*camera.distance);}
        if (followCamera) {
          camera.followYawOffset = (camera.followYawOffset || 0) - dx * .007;
          camera.followPitchOffset = (camera.followPitchOffset || 0) + dy * .007;
        }
      }
      else {
        const m = R.basis(camera);
        camera.center = drag.center.map((v, i) => v - dx / camera.scale * m[i * 3] + dy / camera.scale * m[i * 3 + 1]);
        $('follow').checked = false;
        if (followCamera) stopFollowCamera();
      }
      fitted = false; dirty = true; streamOrbitCamera();
    };
    overlay.onpointerup = e => {
      if(!mapInputReady()){cancelMapDrag(e);return;}
      if (drag && !drag.moved && !presentation.cleanFeed) {
        const rect = overlay.getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top;
        const hit = hits.map(h => ({ ...h, distance: Math.hypot(h.x - x, h.y - y) })).filter(h=>h.distance<(h.spawnId?16:22)).sort((a, b) => a.distance - b.distance || Number(!!b.prediction)-Number(!!a.prediction))[0];
        if (hit) { if(hit.prediction)spawnPrediction.select(hit.spawnId);else if(hit.spawnId)spawnInfluence.select(hit.spawnId);else selectPlayer(hit.id); }
        else if(!followCamera&&!freeCamera&&(!animatedBeta.enabled||animatedBeta.orbiting))deselectPlayer();
      }
      drag = null;
    };
    overlay.onpointercancel = () => drag = null;
    window.HaloCameraKeys({ azimuth: () => camera.mode === '2d' ? 0 : camera.azimuth, move: delta => {
      if(!mapInputReady())return;
      if(freeCamera)dolly?.manual();
      if (followCamera) stopFollowCamera();
      $('follow').checked = false;
      camera.center = camera.center.map((value, axis) => value + delta[axis]);
      fitted = false; dirty = true; streamOrbitCamera();
    }});
    $('deselectPlayer').onclick=deselectPlayer;
    presentation.configure({deselect:deselectPlayer,play:togglePlay,previous,next,tactical:()=>{leaveStats();switchView('2d');},orbit:()=>{leaveStats();switchView('3d');},fit,
      // Clean feed by its hotkey (the button is a stage tab above): Stats would stay over the clean picture.
      changed:()=>{if(presentation.cleanFeed&&matchAnalysis.visible){matchAnalysis.setVisible(false);$('viewMatchAnalysis').classList.remove('active');$('viewMatchAnalysis').setAttribute('aria-pressed','false');}fitted=false;dirty=true;syncNavpointVisibility();}});
    new ResizeObserver(() => { if (fitted) fit(); dirty = true; reportNativeViewStage(); }).observe($('stage'));
    window.addEventListener('resize', reportNativeViewStage); new MutationObserver(reportNativeViewStage).observe($('loading'), {attributes: true, attributeFilter: ['class']}); reportNativeViewStage();
    document.addEventListener('visibilitychange', () => { if (document.hidden) { pause(); dirty = true; } lastTime = performance.now();publishPlaybackStatus(); });
    // Open at the earliest clock with a recorded first sample for every known player.
    playbackController.initializePosition(Math.max(...replay.players.map(p => Math.min(...replay.tracks.filter(t => t.slot >= 0 && t.playerId === p.identifier && t.positions.length).map(t => t.positions[0][0])))));
    window.HaloGraphicsRecovery?.configure({
      identity:{filmSha256:replay.film.sha256,mapSha256:replay.map.sha256},
      snapshot:()=>({clock,order:Number.isFinite(order)?order:null,selected:cameraPlayerId(),inspectedPlayer:selected,cleanFeed:presentation.cleanFeed,playing,
        view:camera.mode==='2d'?'2d':freeCamera?'freecam':animatedBeta.following?(camera.thirdPerson?'third':'follow'):animatedBeta.enabled&&!animatedBeta.orbiting?'first':'orbit',
        camera:{...camera,center:[...camera.center]}}),
      onWaiting:()=>{graphicsPaused=true;pause();publishPlaybackStatus();},
      onBlocked:message=>{graphicsPaused=true;pause();fail(message);}
    });
    const resume=window.HaloGraphicsRecovery?.takeResume();
    switchView('3d');
    if(resume){
      if(replay.players.some(p=>p.identifier===resume.selected))selectPlayer(resume.selected);
      if(resume.inspectedPlayer===null)selectPlayer(null);
      if(resume.view==='2d')switchView('2d');
      else if(resume.view==='first')animatedBeta.enable();
      else if(resume.view==='third'||resume.view==='follow')toggleFollowCamera(resume.view==='third');
      else if(resume.view==='freecam')toggleFreeCamera();
      if(resume.camera){
        for(const [key,value]of Object.entries(resume.camera)){
          if(key==='center'&&Array.isArray(value)&&value.length===3&&value.every(Number.isFinite))camera.center=[...value];
          else if(typeof value==='number'&&Number.isFinite(value))camera[key]=value;
          else if(typeof value==='boolean')camera[key]=value;
        }
        fitted=false;
      }
      playbackController.restore(resume);
      if(resume.cleanFeed)presentation.setCleanFeed(true);
    }
    statusInput.lifecycle='ready';publishPlaybackStatus();
    if(!graphicsPaused)$('loading').classList.add('hidden');requestAnimationFrame(frame);
  } catch (e) { fail(e.message); }
})();

