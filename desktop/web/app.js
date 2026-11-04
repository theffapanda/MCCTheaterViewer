(async function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const setText = (element, value) => { if (element.textContent !== value) element.textContent = value; };
  const fail = message => { $('loading').classList.remove('hidden'); $('loading').firstElementChild.textContent = 'Unable to open replay'; $('loading').lastElementChild.textContent = message; };
  try {
    const {PlaybackTransport}=await import('./playback-transport.mjs');
    const {DEFAULT_HORIZONTAL_FOV_DEGREES}=await import('./slice/first-person-fov.mjs');
    const {playerTimeline}=await import('./slice/player-timeline.js');
    const transport=new PlaybackTransport();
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
     renderScaleInput.onchange=()=>{try{localStorage.setItem('mcc-render-scale',renderScaleInput.value);}catch{}document.querySelector('iframe.animated-beta-frame')?.contentWindow?.dispatchEvent(new Event('resize'));};
    }
    // View preferences survive restarts. Camera modes and Follow Player stay per-session.
    const viewPreferencesKey='mcc-view-preferences-v1';
    let viewPreferences={};
    try{viewPreferences=JSON.parse(localStorage.getItem(viewPreferencesKey)||'{}')||{};}catch{}
    const savedPreference=(id,fallback)=>typeof viewPreferences[id]==='boolean'?viewPreferences[id]:fallback;
    const savePreference=(id,value)=>{viewPreferences[id]=value;try{localStorage.setItem(viewPreferencesKey,JSON.stringify(viewPreferences));}catch{}};
    for(const id of ['showSpawnPoints','xrayMode','showKD','showRockets','showSniper','showOvershield','showCamo','detailedPlayers','googlyEyes','witchHat','squigglyArms','ghost','spider','xray','showHill']){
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
    const vehicleCatalog=replay.vehicles&&location.protocol!=='file:'?await window.HaloVehicleInstances.load({
      mapSha256:replay.map.sha256,vehicleTimeline:replay.vehicles,
      readBytes:async name=>{const response=await fetch('/'+name);if(!response.ok)throw Error('Unable to read vehicle asset '+name);return new Uint8Array(await response.arrayBuffer());}
    }):null;
    // A native capture provider may supply exact-frame state. Film fields alone
    // never supply runtime generation, accepted selection or final node pose.
    const nativeVehicleFrameAt=(clock,order)=>{
      const capture=window.HaloNativeVehicleFrames?.sample?.({filmSha256:replay.film.sha256,mapSha256:replay.map.sha256,clock,order})??null;
      return capture?.filmSha256===replay.film.sha256&&capture.frame?.mapSha256===replay.map.sha256&&capture.frame.clock===clock&&capture.frame.order===order?capture:null;
    };
    P.retainTeams(replay);
    const objectiveData = window.HaloObjectives.forReplay(replay);
    let objectiveState = null;
    const renderer = new R.Renderer($('geometry'), map);
    // Vehicle opening/closing clips come from the installed map's prepared scene
    // (vehicle-animations.json, loaded by local-visuals.js), for every map.
    Object.defineProperty(window,'HaloVisibleVehicleAnimations',{configurable:true,get:()=>renderer.localSceneSource?.vehicleAnimations??null});
    window.HaloGraphicsRecovery?.observe(renderer.canvas);
    const prepareStatus=document.createElement('span');
    prepareStatus.id='preparePlaybackStatus';prepareStatus.setAttribute('role','status');
    $('timeline').closest('.scrubber').append(prepareStatus);
    let lastPlaybackInteraction=performance.now();
    let dolly = null;
    const markPlaybackInteraction=()=>{lastPlaybackInteraction=performance.now();};
    const animatedBeta=window.HaloAnimatedBeta.attach(replay,map,$('stage'),{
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
      beanFun:()=>Object.fromEntries(['googlyEyes','witchHat','squigglyArms','ghost','spider'].map(id=>[id,$(id).checked])),
      invalidate:()=>{dirty=true;},
      onPresent:()=>{drawOrbitOverlay();drawXrayOverlay();dolly?.draw();},
      onEnable(){
        stopFollowCamera();stopFreeCamera();$('follow').checked=false;switchView('3d',true);
        // Film headers precede the first replicated player sample. Enabling at
        // the beginning should open that player's first frame, not an empty view.
        if(clock<=replay.firstClock){
          const t=replay.tracks.find(t=>t.playerId===cameraPlayerId()&&t.slot>=0&&t.positions.some(p=>!p[7])&&t.aims.length);
          if(t){clock=Math.max(t.start[0],t.positions.find(p=>!p[7])[0],t.aims[0][0]);order=Infinity;}
        }
        dirty=true;
      }
    });
    const sceneLoading=()=>animatedBeta.loading||(!animatedBeta.enabled&&renderer.localSceneLoading===true);
    const overlay = $('overlay'), ctx = overlay.getContext('2d');
    const xrayCanvas=document.createElement('canvas'),xrayCtx=xrayCanvas.getContext('2d');
    xrayCanvas.id='xrayOverlay';xrayCanvas.hidden=true;xrayCanvas.setAttribute('aria-hidden','true');
    xrayCanvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;z-index:4;pointer-events:none';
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
    const presentation=window.HaloPresentation;
    const playerInfoVisible=()=>presentation.playerInfo;
    const rate = 60;
    let clock = replay.firstClock, order = Infinity, playing = false, lastTime = 0, dirty = true, lastPanelTime = 0;
    firstPersonFov.oninput=()=>{if(!firstPersonFov.validity.valid||firstPersonFov.value==='')return;firstPersonFovHorizontal=Number(firstPersonFov.value);showFirstPersonFov();try{localStorage.setItem('halo3FirstPersonFovOverrideDegrees',firstPersonFov.value);}catch{}dirty=true;};
    let graphicsPaused = false;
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
    const audioNote=document.createElement('small');audioNote.textContent='Map-authored ambience, actions, shield warnings, footsteps and occupied vehicle engine idle. Vehicle weapon sounds require a recorded firing event; ground sounds require a recorded material contact. Engine RPM, wheel contact, moving surfaces and native mix timing remain unsupported.';audioNote.style.display='block';audioPanel.append(audioNote);audioControls.append(audioSettings);
    const audioEvidence=document.createElement('small');audioEvidence.id='audioEvidence';audioEvidence.style.display='block';audioPanel.append(audioEvidence);
    window.HaloReplayAudioDebug=weaponAudio;
    audioButton.onclick=async()=>{
      audioButton.disabled=true;
      try{if(weaponAudio.enabled)weaponAudio.disable();else {weaponAudio.setTimeline(animatedBeta.actions);await weaponAudio.enable();syncAudio();}}
      catch(error){audioStatus.textContent=error.message;}
      finally{audioButton.disabled=false;audioButton.setAttribute('aria-pressed',String(weaponAudio.enabled));audioButton.textContent=weaponAudio.enabled?'Mute audio':'Audio: Off';}
    };
    window.addEventListener('pagehide',()=>weaponAudio.disable());
    window.HaloLocalVisuals?.attach(renderer, map, () => { dirty = true; });
    let followSmooth = null, lastCameraTick = 0, cameraSmoothing = false;
    const camera = { mode: '3d', center: [0, 0, 0], scale: 10, azimuth: -.45, elevation: .65 };
    let heatView = false, heatSettings = null, heatResult = null, lastHeatAt = 0;
    let showProjectiles = savedPreference('viewProjectiles', true);
    let showTracers = savedPreference('viewTracers', false);
    let showVitals = savedPreference('viewVitals', false), showBlasts = savedPreference('viewBlasts', false);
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
    showTracers &&= !$('viewTracers').disabled; showVitals &&= !$('viewVitals').disabled; showBlasts &&= !$('viewBlasts').disabled;
    $('vitalityHud').hidden = !showVitals;
    for(const id of ['viewProjectiles','viewTracers','viewVitals','viewBlasts']) {
      const active={viewProjectiles:showProjectiles,viewTracers:showTracers,viewVitals:showVitals,viewBlasts:showBlasts}[id];$(id).classList.toggle('active',active);$(id).setAttribute('aria-pressed',String(active));
    }
    const nativeKillFeed=window.HaloNativeKillFeed.attach($('killFeed'),()=>{dirty=true;});
    let killFeedEmpty = false;
    const matchTimeline=window.HaloMatchUi.compile(replay);
    const matchIntro=window.HaloMatchUi.attach($('matchIntro'),()=>{dirty=true;});
    window.HaloMatchUiDebug={timeline:matchTimeline};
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
    function updatePlayerNavpoints(view,viewKey,frame) {
      if(view!==navpointView){navpointView=view;syncNavpointVisibility();}
      // Team-relative HUD markers require an inspected player, not the camera's
      // retained playback target. Discard its packet when selection is empty.
      if(selected==null)frame=null;
      const runtimeFrame=frame&&viewKey&&frame.clock===clock&&frame.order===order&&frame.selectedPlayerId===selected&&frame.view===view;
      const hasLabels=runtimeFrame&&window.HaloPlayerNavpointRenderer.runtimeLabels(frame,navpointRoster,[clock,order],navpointSkin).length>0;
      // A missing native packet or runtime label has no canvas pixels to
      // redraw. Clear once when the last visible label disappears.
      if(!replay.nativePlayerNavpoints&&!runtimeFrame&&!hasLabels&&navpointCanvasEmpty)return;
      playerNavpoints.update(replay,clock,order,selected,view,navpointRoster,viewKey,frame);
      navpointCanvasEmpty=playerNavpoints.diagnostics.submitted===0;
    }
    window.HaloPlayerNavpointDiagnostics=()=>playerNavpoints.diagnostics;
    const medalHud=window.HaloMedalHud.attach($('stage'),replay,()=>{dirty=true;});
    let medalHudEmpty = false;
    function updateKillFeed(entries, countdown) {
      // A hidden, empty HUD has no pixels or text to advance. Its next visible
      // notice still draws immediately, and the last notice clears once.
      // Message flash colours follow the watched unit's CHUD skin: default (Spartan) or dervish (Elite).
      const species=document.querySelector('.animated-beta-frame')?.contentWindow?.slicePreview?.state?.hud?.unitHud?.species;
      if (entries.length || countdown || !killFeedEmpty) nativeKillFeed.update(entries,$('stage'),animatedBeta.enabled,countdown,species==='elite'?'dervish':'default');
      killFeedEmpty=!entries.length&&!countdown;
    }
    function updateMedalHud(medals) {
      if (medals.length || !medalHudEmpty) medalHud.update(selected,clock,order,animatedBeta.enabled);
      medalHudEmpty=!medals.length;
    }
    const notificationTimeline=window.HaloNotifications.compile(replay);
    window.HaloNotificationDebug=notificationTimeline;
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
    function pause() { transport.reset(); playing = false; weaponAudio.stop(); $('play').textContent = 'Play'; }
    function seek(c, o = Infinity, preservePlaying = false) { if(!Number.isFinite(c))return;dolly?.beforeSeek();markPlaybackInteraction();playerNavpoints.resetRuntime('seek');navpointCanvasEmpty=false;if(window.HaloPrototype?.pipelineReadiness||window.HaloPrototype?.pipelineQueries||window.HaloPrototype?.pipelineBackground){const p=window.HaloFramePipeline??={epoch:0,sequence:0};p.epoch++;p.reason='seek';}if(!preservePlaying)pause();weaponAudio.discontinuity();transport.reset();clock = Math.max(replay.firstClock, Math.min(replay.lastClock, c)); order = o; dolly?.onSeek(); followSmooth = null; lastCameraTick = 0; lastTime=performance.now();dirty = true; lastPanelTime = 0; if(window.HaloFrameTrace?.enabled)window.HaloFrameTrace.record('seek',{clock,order:Number.isFinite(order)?order:null,preservePlaying}); }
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
    function selectPlayer(id) {
      if(presentation.cleanFeed)return;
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
      $('stage').classList.toggle('heat-view', heatView);
      $('overlay').setAttribute('aria-label', heatView ? 'Time-weighted player presence heatmap' : 'Player positions, facing and trails');
      $('viewCaption').textContent = (map.hasGeometry === false ? 'TRACKS ONLY · ' : '') + (mode === '2d' ? 'TOP-DOWN / X–Y' : freeCamera ? 'FREECAM / Z UP' : 'ORBIT / Z UP') + (heatView ? ' · PRESENCE HEATMAP' : '');
      $('mapHelp').textContent = mode === '2d' ? 'WASD or drag to pan · Scroll to zoom · Click a player to select' : freeCamera ? 'WASD move · Q/E or PgDn/PgUp down/up · Shift faster · Drag to look · Scroll forward/back' : 'WASD move · Q/E or PgDn/PgUp down/up · Shift faster · Drag to orbit · Scroll to zoom';
      if(mode==='2d'||heatView)renderer.ensureLocalScene?.().catch(()=>{});
    }
    function switchView(mode,firstPerson=false) {
      markPlaybackInteraction();
      if(!firstPerson)animatedBeta.disable();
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
      seek(event.clock - rate * 0.5, Infinity, true);selectPlayer(event.playerId);
    });
    eventTimeline.select(selected);
    // Team colours follow the roster's recorded-team mode; FFA uses the slot palette.
    const matchAnalysis=window.HaloMatchAnalysis.attach($('matchAnalysis'),replay,{
      deaths:deathRecords,medals:window.HaloMedals?.compile(replay).events||[],mapName:mapLabel,
      color:(team,slot)=>Number.isInteger(team)&&teamColors[team]&&(slot===null||$('colorMode').value==='team')?teamColors[team]:colors[(slot??0)%colors.length],
      teamName:team=>teamNames[team]?teamNames[team]+' team':'Team '+team,
      onSeek:(c,atOrder=Infinity)=>seek(c,atOrder,true),onSelect:id=>selectPlayer(id),onWatch:()=>{if(!playing)$('play').click();}});
    const setMatchAnalysisVisible=visible=>{if(visible)pause();matchAnalysis.setVisible(visible);$('viewMatchAnalysis').classList.toggle('active',visible);$('viewMatchAnalysis').setAttribute('aria-pressed',String(visible));if(visible){matchAnalysis.update({clock,order,selected});$('matchAnalysis').focus();}else $('viewMatchAnalysis').focus();};
    $('viewMatchAnalysis').onclick=()=>setMatchAnalysisVisible(!matchAnalysis.visible);
    matchAnalysis.close.onclick=()=>setMatchAnalysisVisible(false);
    $('showKD').onchange=()=>{$('eventTimeline').hidden=!$('showKD').checked;};
    if(!$('showKD').checked)$('eventTimeline').hidden=true;
    const powerAnalysis=window.HaloAnalysisOverlays.attachPower({
      replay,items:window.HaloInteractionAssets?.items||[],host:$('powerTimeline'),
      filters:{rockets:$('showRockets'),sniper:$('showSniper'),overshield:$('showOvershield'),camo:$('showCamo')},
      onSeek:at=>seek(at,Infinity,true),invalidate:()=>{dirty=true;}
    });
    const weaponRespawns=window.HaloAnalysisOverlays.attachPowerRespawns({sites:powerAnalysis.sites,host:$('weaponRespawnRows'),rate});
    $('weaponRespawnPanel').hidden=!weaponRespawns.count;
    const screenAnnotations=window.HaloAnalysisOverlays.attachAnnotations({
      replay,canvas:$('markupCanvas'),host:$('annotationTimeline'),
      controls:{toggle:$('markupToggle'),tools:$('markupTools'),color:$('markupColor'),size:$('markupSize'),duration:$('markupDuration'),
        undo:$('markupUndo'),clear:$('markupClear'),export:$('markupExport'),import:$('markupImport'),file:$('markupImportFile'),status:$('markupStatus'),show:$('showAnnotations')},
      getClock:()=>clock,pause,seek:at=>seek(at,Infinity,true),invalidate:()=>{dirty=true;}
    });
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
      target.beginPath(); points.forEach((p, i) => { const q = R.project(p, viewCamera, overlay.clientWidth, overlay.clientHeight); if (i) target.lineTo(q.x, q.y); else target.moveTo(q.x, q.y); });
      target.strokeStyle = stroke; target.lineWidth = width; target.setLineDash(dashed ? [4, 4] : []); target.stroke(); target.setLineDash([]);
    }
    const historyCanvas = document.createElement('canvas'), historyCtx = historyCanvas.getContext('2d');
    let historyKey = '';
    function drawHistory(w, h, dpr, displayBounds, camera, clock, order) {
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
        historyKey = key;
      }
      ctx.drawImage(historyCanvas, 0, 0, historyCanvas.width, historyCanvas.height, 0, 0, w, h);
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
    function drawXrayOverlay() {
      const frame=$('xrayMode').checked&&playerInfoVisible()?animatedBeta.xrayFrame:null;
      const visible=!!frame;
      xrayCanvas.hidden=!visible;
      if(!visible)return;
      const width=xrayCanvas.clientWidth,height=xrayCanvas.clientHeight,dpr=Math.min(devicePixelRatio||1,2);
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
      if(presented)drawOverlay(presented.units,presented.displayBounds,presented);
      else clearMapOverlay();
    }
    let mapOverlayEmpty = false;
    function clearMapOverlay() {
      if (mapOverlayEmpty) return;
      ctx.setTransform(1,0,0,1,0,0);
      ctx.clearRect(0,0,overlay.width,overlay.height);
      hits=[];
      mapOverlayEmpty = true;
    }
    function drawOverlay(units, displayBounds, view = {camera,clock,order,objectiveState,influenceSnapshot:snapshot}) {
      mapOverlayEmpty = false;
      // Every world-space annotation and its click target use the camera and
      // samples that produced the visible image, including retained frames.
      const {camera,clock,order,objectiveState}=view;
      const showPlayerLabels=playerInfoVisible()&&$('playerLabels').checked;
      const w = overlay.clientWidth, h = overlay.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
      if (overlay.width !== Math.round(w * dpr) || overlay.height !== Math.round(h * dpr)) { overlay.width = Math.round(w * dpr); overlay.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h); hits = [];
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
        for (let x = Math.ceil(bounds[0][0] / step) * step; x <= bounds[0][1]; x += step) drawLine([[x, bounds[1][0], z], [x, bounds[1][1], z]], '#253645', .7, false, ctx, camera);
        for (let y = Math.ceil(bounds[1][0] / step) * step; y <= bounds[1][1]; y += step) drawLine([[bounds[0][0], y, z], [bounds[0][1], y, z]], '#253645', .7, false, ctx, camera);
      }
      if (heatView && camera.mode === '2d') heatmap.draw(ctx, camera, w, h);
      if (!heatView) drawHistory(w, h, dpr, displayBounds, camera, clock, order);
      if(playerInfoVisible())spawnInfluence.draw(ctx,camera,displayBounds,w,h,{selected,clock,order,snapshot:view.influenceSnapshot,deaths:deathRecords,maxGap:Number($('maxGap').value),rate});
      if(playerInfoVisible())hits.push(...spawnInfluence.hits());
      if(playerInfoVisible())spawnPrediction.draw(ctx,camera,displayBounds,w,h,{selected,clock,order,snapshot:view.influenceSnapshot,deaths:deathRecords,maxGap:Number($('maxGap').value),rate,showSpawnPoints:$('showSpawnPoints').checked},!followCamera&&(!animatedBeta.enabled||animatedBeta.orbiting)?$('respawnEstimates').value:'off');
      if(playerInfoVisible())hits.push(...spawnPrediction.hits());
      powerAnalysis.drawMap(ctx,camera,displayBounds,w,h,R.project,clock);
      if ($('showHill').checked) for (const m of objectiveState?.markers || []) {
        if (m.position.some((v, i) => v < displayBounds[i][0] || v > displayBounds[i][1])) continue;
        const q = R.project(m.position, camera, w, h);
        if (camera.perspective && !q.visible || !$('xray').checked && camera.mode === '3d' && !renderer.cameraCanSee(camera, m.position)) continue;
        ctx.save(); ctx.strokeStyle = ctx.fillStyle = `rgb(${m.color})`; ctx.lineWidth = 2;
        const label = m.label + (m.carrier&&playerInfoVisible() ? ` · ${m.carrier}` : '') + (m.stale || m.status === 'last recorded' ? ' · last recorded' : '');
        ctx.font = '600 11px Segoe UI, sans-serif'; ctx.textAlign = 'center';
        const width = ctx.measureText(label).width + 10;
        ctx.fillStyle = '#0b151ed9'; ctx.fillRect(q.x-width/2,q.y-29,width,17);
        ctx.fillStyle = `rgb(${m.color})`; ctx.fillText(label,q.x,q.y-17); ctx.restore();
      }
      if ($('showHill').checked && objectiveState?.hill) {
        const hill = objectiveState.hill, z = Math.min(hill.zRange[1], displayBounds[2][1]);
        if (z >= Math.max(hill.zRange[0], displayBounds[2][0])) {
          const point = [hill.center[0], hill.center[1], z], q = R.project(point, camera, w, h);
          if ((!camera.perspective || q.visible) && (!followCamera || renderer.cameraCanSee(camera, point)) && q.x > 35 && q.x < w - 35 && q.y > 15 && q.y < h - 15) {
            const label = `HILL ${hill.hill}`;
            ctx.font = '600 10px Segoe UI, sans-serif'; ctx.textAlign = 'center';
            ctx.fillStyle = '#0b151ed9'; ctx.fillRect(q.x - 27, q.y - 9, 54, 17);
            ctx.fillStyle = `rgb(${objectiveState.color})`; ctx.fillText(label, q.x, q.y + 3); ctx.textAlign = 'left';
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
        if (heatView && !$('heatMarkers').checked) break;
        if (!P.beforeOrAt(d.start, clock, order) || d.respawn && P.beforeOrAt(d.respawn, clock, order)) continue;
        if (followCamera && !renderer.cameraCanSee(camera, [d.position[0], d.position[1], d.position[2] + .6])) continue;
        const q = R.project(d.position, camera, w, h);
        if (camera.perspective && !q.visible) continue;
        if (q.x < -30 || q.x > w + 30 || q.y < -30 || q.y > h + 30) continue;
        const t = replay.tracks.find(track => track.playerId === d.playerId && track.slot >= 0) || { slot: -1 };
        const tint = cssColor(t);
        ctx.strokeStyle = tint; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(q.x - 7, q.y - 7); ctx.lineTo(q.x + 7, q.y + 7); ctx.moveTo(q.x + 7, q.y - 7); ctx.lineTo(q.x - 7, q.y + 7); ctx.stroke();
        if (showPlayerLabels) {
          ctx.font = '600 11px Segoe UI, sans-serif'; ctx.fillStyle = tint; ctx.fillText(`${d.name} · ${countdown(d,clock)}`, q.x + 11, q.y - 9);
          ctx.font = '11px Segoe UI, sans-serif'; ctx.fillText(P.killerLabel(d, clock, order), q.x + 11, q.y + 6);
        }
      }
      projected.sort((a, b) => a.q.depth - b.q.depth);
      for (const { s, q, alpha, chosen, isBody } of projected) {
        const uncertain = !['recorded', 'interpolated'].includes(s.status);
        const marker = camera.mode === '2d' || $('xray').checked || s.status === 'stale';
        if (marker) {
          ctx.strokeStyle = cssColor(s.track, alpha); ctx.fillStyle = cssColor(s.track, alpha); ctx.lineWidth = chosen ? 2.5 : 1.5;
          ctx.beginPath(); ctx.arc(q.x, q.y, isBody ? 3 : 5, 0, Math.PI * 2); if (!uncertain) ctx.fill(); ctx.stroke();
        }
        if (chosen) { ctx.strokeStyle = `rgba(235,243,218,${alpha})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(q.x, q.y, 10, 0, Math.PI * 2); ctx.stroke(); }
        if (showPlayerLabels && s.aim && s.status !== 'stale' && marker) {
          const dir = s.aim.direction, tip = s.position.map((v, i) => v + dir[i] * Math.max(.8, 18 / camera.scale));
          drawLine([s.position, tip], cssColor(s.track, alpha), chosen ? 2 : 1.4, false, ctx, camera);
          const a = R.project(tip, camera, w, h), ang = Math.atan2(a.y - q.y, a.x - q.x);
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(a.x - Math.cos(ang - .5) * 5, a.y - Math.sin(ang - .5) * 5); ctx.lineTo(a.x - Math.cos(ang + .5) * 5, a.y - Math.sin(ang + .5) * 5); ctx.closePath(); ctx.fillStyle = cssColor(s.track, alpha); ctx.fill();
        }
        if (!isBody) {
          hits.push({ x: q.x, y: q.y, id: s.track.playerId });
          ctx.font = `${chosen ? '600 ' : ''}11px Segoe UI, sans-serif`;
          const label = `${s.track.name}  z ${format(s.position[2], 1)}`;
          const tw = ctx.measureText(label).width;
          const x = Math.max(4, Math.min(w - tw - 10, q.x + 13)), y = Math.max(16, q.y - 8);
          if (showPlayerLabels) {
            ctx.fillStyle = `rgba(9,16,24,${alpha * .86})`; ctx.fillRect(x - 4, y - 12, tw + 8, 17);
            ctx.fillStyle = cssColor(s.track, Math.max(.35, alpha)); ctx.fillText(label, x, y);
          }
          if (playerInfoVisible() && showVitals && (camera.mode === '2d' || $('xray').checked || renderer.cameraCanSee(camera, [s.position[0], s.position[1], s.position[2] + .65]))) {
            combatOverlay.bars(ctx, combatOverlay.vitality(s.track, clock, order), Math.min(w - 94, x), y + 9, 86, alpha);
          }
        }
      }
      // Axis orientation is projected from the same basis as the scene.
      const anchor = [w - 55, h - 60], o = R.project(camera.center, camera, w, h);
      for (const [i, name, tint] of [[0, 'X', '#ea9b91'], [1, 'Y', '#badd82'], [2, 'Z', '#8bc5ee']]) {
        if (i === 2 && camera.mode === '2d') continue;
        const p = [...camera.center]; p[i] += 25 / camera.scale; const q = R.project(p, camera, w, h);
        ctx.strokeStyle = tint; ctx.beginPath(); ctx.moveTo(...anchor); ctx.lineTo(anchor[0] + q.x - o.x, anchor[1] + q.y - o.y); ctx.stroke(); ctx.fillStyle = tint; ctx.font = '10px monospace'; ctx.fillText(name, anchor[0] + q.x - o.x + 3, anchor[1] + q.y - o.y);
      }
      $('visibleCount').textContent = heatView && !$('heatMarkers').checked ? 'Current markers hidden' : `${projected.filter(p => !p.isBody).length} player markers`;
    }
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
        button.onclick = () => seek(e.clock, e.order); button.title = `Seek to update ${e.update}, queue order ${e.order}`;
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
      renderer.vehicleInstanceSeam=vehicleCatalog?.sample(clock,order,nativeVehicleFrameAt(clock,order))??null;
      window.HaloVisibleVehicleFrame=window.HaloVisibleVehicleTimeline?.sample(clock,order)??null;
      updateObjectives();
      const s = hasFrameSnapshot ? cameraState() : null;
      const followAnchor = (followCamera || $('follow').checked) ? P.followAnchor(replay,cameraPlayerId(),clock,options(),snapshot) : null;
      const feed = P.killFeed(deathRecords, clock, { order, rate });
      const recent=deathRecords.filter(d=>P.beforeOrAt(d.start,clock,order)&&clock-d.start[0]<8*rate).slice(-4);
      feed.forEach((item,i)=>{item.text=window.HaloNativeKillFeed.message(recent[i],clock,order,(animatedBeta.enabled||followCamera)?selected:null);});
      const medals=window.HaloMedals.sample(medalHud.timeline,selected,clock,order);
      // Medal text is a feed message with the native message lifetime, not the medal sprite's.
      const medalMessages=medalHud.timeline.events.filter(m=>m.text&&m.playerId===selected&&P.beforeOrAt(m.key,clock,order)&&clock-m.key[0]<8*rate).map(m=>({key:m.key,text:m.text,opacity:1}));
      const pickupMessages=window.HaloNativeKillFeed.equipmentPickups(replay,selected,clock,order,rate);
      const notices=window.HaloNotifications.sample(notificationTimeline,(animatedBeta.enabled||followCamera)?selected:null,clock,order,rate);
      // A resolved native kill notice takes precedence over the reconstructed
      // death notice for the same victim/tick. Other deaths remain diagnostic.
      // A reconstructed notice of the watched player's own kill or death flashes "self", as native ones do.
      const feedViewer=(animatedBeta.enabled||followCamera)?selected:null;
      const deathMessages=feed.map((item,i)=>({...item,key:recent[i].start,flash:feedViewer!=null&&(recent[i].playerId===feedViewer||recent[i].killer?.playerId===feedViewer)?'self':null})).filter((item,i)=>!window.HaloNativeKillFeed.deathNotice(notices,recent[i]));
      // Native CHUD message slots: newest at the anchor, older rows slide below and expire.
      // The watched player's death and respawn change the HUD unit, which clears every row
      // (1802D0674 -> 1802CF628; HaloMedals.hudUnitChanges).
      const hudResets=feedViewer!=null?window.HaloMedals?.hudUnitChanges?.(replay,feedViewer)??[]:[];
      const messages=window.HaloNativeKillFeed.slots(deathMessages.concat(medalMessages,pickupMessages,notices),clock,order,rate,undefined,hudResets);
      const focusedDeath=(followCamera||animatedBeta.enabled)?activeDeath(selected):null;
      const respawnHud=focusedDeath?window.HaloNativeKillFeed.respawn(focusedDeath,clock,order,replay):null;
      updateKillFeed(messages,respawnHud);
      const introSelection=window.HaloMatchUi.select(replay,matchTimeline,selectedPlayer(),clock,order,rate);
      window.HaloMatchUiDebug.selection=introSelection;
      matchIntro.update(introSelection,$('stage'));
      updateMedalHud(medals);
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
      const units = !hasFrameSnapshot ? [] : heatView&&!presentation.cleanFeed ? ($('heatMarkers').checked ? snapshot.controlled : []) : $('bodies').checked ? snapshot.units : snapshot.controlled;
      const drawUnits = followCamera && !camera.thirdPerson ? units.filter(unit => unit.track.playerId!==cameraPlayerId()) : units;
      if (heatView) updateHeatmap(displayBounds);
      // Follow uses full level geometry with normal frustum/depth occlusion.
      // Tactical height slices and the replay crop apply only to overview views.
      const theaterProjectiles = window.HaloProjectiles.sample(replay, clock, order, $('interpolate').checked, rate);
      const projectiles = showProjectiles ? theaterProjectiles : [];
      const tracers = showTracers&&!presentation.cleanFeed ? window.HaloTracers.sample(replay, clock, order, renderer, rate) : [];
      const blasts = showBlasts&&!presentation.cleanFeed ? combatOverlay.blasts(replay, clock, order, rate) : [];
      const detailedOrbit=camera.mode==='3d'&&!followCamera&&!freeCamera&&(!heatView||presentation.cleanFeed)&&(!animatedBeta.enabled||animatedBeta.orbiting);
      if(detailedOrbit)animatedBeta.enableOrbit(()=>({...camera}));else if(animatedBeta.orbiting)animatedBeta.disable();
      $('stage').classList.toggle('detailed-orbit',detailedOrbit);
      animatedBeta.update(clock,order,s,options(), {
        dollyPath: dolly?.visible === true&&!presentation.cleanFeed,
        orbitOverlay:detailedOrbit?{units:drawUnits,displayBounds,objectiveState,influenceSnapshot:{controlled:snapshot.controlled}}:null,
        environment: renderer.environmentState, vehicles: window.HaloVisibleVehicleFrame,
        projectiles, theaterProjectiles, detonations: replay.detonations||[], tracers, blasts, rings: combatOverlay.rings(blasts),
        objective: $('showHill').checked&&!presentation.cleanFeed ? window.HaloObjectives.mesh(objectiveState, replay.viewBounds) : null,
        vitals: showVitals&&playerInfoVisible() ? snapshot.controlled.map(unit => ({trackId:unit.track.id,position:unit.position,value:combatOverlay.vitality(unit.track,clock,order)})) : [],
        showVitals:showVitals&&playerInfoVisible(), showProjectiles, showTracers:showTracers&&!presentation.cleanFeed, showBlasts:showBlasts&&!presentation.cleanFeed, showSpawnPoints: $('showSpawnPoints').checked&&!presentation.cleanFeed
      });
       // The child retains its completed image through asynchronous seek work.
       // Only explicit orbit/follow views expose the parent map as a fallback.
       const showingFallback=!animatedBeta.enabled||animatedBeta.fallback&&(animatedBeta.orbiting||animatedBeta.following);
       // A temporary child hold must not upload a second map in the parent GL
       // context. A selected parent view or unavailable child still needs it;
       // an attested source failure can leave the child's loading flag set.
       if(showingFallback&&(!animatedBeta.enabled||!animatedBeta.loading||window.HaloAnimatedPresentation?.visualsError))renderer.ensureLocalScene?.().catch(()=>{});
       const authoredFallbackPending=animatedBeta.enabled&&showingFallback&&!!renderer.localSceneSource&&!renderer.localScene;
       $('stage').classList.toggle('authored-fallback-pending',authoredFallbackPending);
       $('stage').classList.toggle('animated-fallback',animatedBeta.fallback&&(animatedBeta.orbiting||animatedBeta.following));
      const navpointPresentation=window.HaloAnimatedPresentation;
      updatePlayerNavpoints(animatedBeta.following?'follow':animatedBeta.enabled&&!animatedBeta.orbiting?'first':'map',
        navpointPresentation?.visible&&navpointPresentation.presentedClock===clock?animatedBeta.navpointViewKey:null,
        navpointPresentation?.visible&&navpointPresentation.presentedClock===clock?animatedBeta.navpointFrame:null);
      $('combatOverlayStatus').hidden = !showBlasts && !showVitals;
      setText($('combatOverlayStatus'), [showBlasts ? `${blasts.length} frag/plasma blast ranges · walls can block damage` : '', showVitals ? 'H: health · S: shields · ≈ recorded % · — unknown' : ''].filter(Boolean).join(' | '));
      $('tracerCount').hidden = !showTracers;
      setText($('tracerCount'), `${tracers.length} approximate shot tracers`);
      $('projectileCount').hidden = !showProjectiles;
      setText($('projectileCount'), `● ${projectiles.length} projectiles`);
       if(showingFallback&&!authoredFallbackPending)renderer.draw(camera, displayBounds, drawUnits, { deadTracks: ['googlyEyes','ghost','spider'].some(id=>$(id).checked) ? replay.players.map(p=>window.HaloPlayback.animatedFocus(replay,p.identifier,clock,{order})).filter(a=>a?.mode==='death').map(a=>a.bodyTrack.id) : [], beanFun: Object.fromEntries(["googlyEyes","witchHat","squigglyArms","ghost","spider"].map(id=>[id,$(id).checked])), effectTime: clock/rate, environment: window.HaloEnvironment?.sample(replay.environment,clock,order,replay.mapVariant,$('showSpawnPoints').checked&&!presentation.cleanFeed), groundWeapons: window.HaloGroundWeapons?.sample(replay.groundWeapons,clock,order)||[], projectiles: projectiles.concat(tracers, camera.mode === '3d' ? combatOverlay.rings(blasts) : []), clipGeometry: !followCamera, xray: $('xray').checked&&!presentation.cleanFeed, heightRange: replay.viewBounds[2], color, objective: $('showHill').checked&&!presentation.cleanFeed ? objectiveState : null, heatVolume: heatView&&!presentation.cleanFeed && camera.mode === '3d' ? heatmap.volume : null });
       if(showingFallback&&!authoredFallbackPending)drawOverlay(drawUnits, displayBounds);else if(animatedBeta.orbiting&&!showingFallback)drawOrbitOverlay();else clearMapOverlay();
      drawXrayOverlay();
      if (camera.mode === '2d' && showProjectiles) window.HaloProjectiles.draw2d(ctx, projectiles, camera, overlay.clientWidth, overlay.clientHeight, displayBounds);
      if (camera.mode === '2d' && showBlasts) combatOverlay.draw2d(ctx, blasts, camera, overlay.clientWidth, overlay.clientHeight, displayBounds);
      if (camera.mode === '2d' && showTracers) window.HaloTracers.draw2d(ctx, tracers, camera, overlay.clientWidth, overlay.clientHeight, displayBounds);
      $('timeline').value = clock; setText($('time'), timeText(clock));
      screenAnnotations.draw(clock);
      dolly?.refresh();
       if (now - lastPanelTime > 100 || !playing) { if (!hasFrameSnapshot) sampleParentSnapshot(true); updatePanels(); lastPanelTime = now; }
    }
    function transportBlocked(){return animatedBeta.enabled?animatedBeta.transportBlocked:renderer.localSceneLoading===true;}
    function advanceTransport(){
      const speed=Math.max(0,Number($('speed').value)||0);
      const value=transport.sample({clock,now:performance.now(),playing:playing&&!document.hidden&&!graphicsPaused,blocked:transportBlocked(),speed,rate,epoch:window.HaloFramePipeline?.epoch??0,audioContext:weaponAudio.enabled?weaponAudio.context:null});
      if(playing&&value!==clock){clock=Math.max(replay.firstClock,Math.min(replay.lastClock,value));order=Infinity;dirty=true;if(clock>=replay.lastClock)pause();}
      dolly?.sync();
      window.HaloTransport={...transport.last,clock,blocked:transportBlocked()};
      if(window.HaloFrameTrace?.enabled)window.HaloFrameTrace.record('transport',{clock,playing,blocked:window.HaloTransport.blocked,speed,dirty});
    }
    function syncAudio(){
      // The enable handler installs the current timeline and calls syncAudio.
      // A muted mixer has no live state to advance, so skip actor sampling.
      if(!weaponAudio.enabled)return;
      weaponAudio.setTimeline(animatedBeta.actions);
      // Audio's listener must be sampled at transport time, not from the last
      // rendered UI snapshot (which may still be preparing a material).
      // A retained visual camera target is not an audio POV after deselection.
      const listenPlayer=selected!=null&&audioPerspective.value==='player',
        state=listenPlayer?replay.tracks.filter(t=>t.slot>=0&&t.playerId===selected).map(t=>P.sampleTrack(t,clock,{rate,...options(),order})).find(Boolean):null;
      let listener=animatedBeta.audioListener;
      if(listenPlayer&&state?.position)listener={position:state.position.map((v,i)=>v+(i===2?.62:0)),forward:playerTimeline(replay.playerInputFrames,state.track).frame(clock,order).direction||state.aim?.direction||[0,1,0],up:[0,0,1]};
      else if(!listener){const m=R.basis(camera),distance=camera.perspective?(camera.safeDistance??camera.distance):Math.max(4,overlay.clientHeight/(camera.scale||10)/2);listener={position:camera.center.map((v,i)=>v+[m[2],m[5],m[8]][i]*distance),forward:[-m[2],-m[5],-m[8]],up:[m[1],m[4],m[7]]};}
      weaponAudio.update({clock,order,playing:playing&&!document.hidden,holding:transportBlocked(),speed:Number($('speed').value),rate,focusTrack:state?.track.id,focusPlayerId:listenPlayer?selected:null,listener,personal:listenPlayer});
      if(audioSettings.open&&weaponAudio.enabled)audioEvidence.textContent=`${weaponAudio.sources.size} active sounds · ${weaponAudio.cues.length.toLocaleString()} timed cues · ${Math.round((weaponAudio.stats.decodedBytes||0)/1048576)} MB prepared`;
    }
    // The display loop already advances transport and schedules audio with a
    // 100 ms lookahead. Keep this timer only as a fallback when rAF stalls.
    let lastAnimationFrameAt=performance.now();
    const audioPump=setInterval(()=>{if(!playing||!weaponAudio.enabled||graphicsPaused||window.HaloGraphicsRecovery?.pending||performance.now()-lastAnimationFrameAt<50)return;try{advanceTransport();syncAudio();}catch(e){pause();playbackDiagnostics.lastError=e.stack||e.message;fail(e.message);}},25);
    window.addEventListener('pagehide',()=>clearInterval(audioPump),{once:true});
    document.addEventListener('visibilitychange',()=>{transport.reset();lastTime=performance.now();weaponAudio.discontinuity();syncAudio();});
    function frame(now) {
      lastAnimationFrameAt=performance.now();
      if(window.HaloFrameTrace?.enabled)window.HaloFrameTrace.record('parent-raf',{clock,playing,dirty});
      if (graphicsPaused || window.HaloGraphicsRecovery?.pending) { lastTime=now; requestAnimationFrame(frame); return; }
      try {
        // rAF timestamps are sampled before callbacks. A seek/play event may set
        // lastTime later in the same browser frame; that must never rewind time.
        const elapsed = Math.max(0, now - lastTime);
        playbackDiagnostics.frames++;
        if(now < lastTime)playbackDiagnostics.negativeDeltas++;
        if(playing && transportBlocked())playbackDiagnostics.loadingHoldMs+=elapsed;
        advanceTransport();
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
      finally { requestAnimationFrame(frame); }
    }
    function togglePlay() {
      if (playing) pause();
      else { transport.reset(); if (clock >= replay.lastClock) clock = startClock(); playing = true; order = Infinity; lastTime = performance.now(); $('play').textContent = 'Pause'; dolly?.onPlay(); }
      dirty = true;
    }
    function step(delta) {
      const i = P.lastIndex(recordKeys, clock, order), index = Math.max(0, Math.min(replay.records.length - 1, i + delta));
      const r = replay.records[index]; seek(r[0], r[2]);
    }
    $('view2d').onclick = () => switchView('2d'); $('view3d').onclick = () => switchView('3d');
    $('viewHeatmap').onclick = () => { heatView = !heatView; if(heatView&&animatedBeta.enabled)switchView('3d'); lastHeatAt = 0; updateViewControls(); dirty = true; };
    $('play').onclick = togglePlay; $('start').onclick = () => seek(startClock()); $('previous').onclick = () => step(-1); $('next').onclick = () => step(1);
    $('timeline').oninput = e => seek(Number(e.target.value),Infinity,true);
    function toggleFollowCamera(thirdPerson = false) {
      stopFreeCamera();
      if (followCamera && !!camera.thirdPerson !== thirdPerson) stopFollowCamera();
      else if (followCamera) { stopFollowCamera(); dirty = true; return; }
      if (camera.mode !== '3d') switchView('3d');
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
      getClock:()=>clock,isPlaying:()=>playing,seek,pause,play:()=>{if(!playing)togglePlay();},
      ensureFree:()=>{if(!freeCamera)toggleFreeCamera();},invalidate:()=>{dirty=true;},
      presentedView:()=>animatedBeta.dollyView,isDetailed:()=>animatedBeta.enabled&&!animatedBeta.fallback});
    window.HaloDollyDebug=dolly;
    for (const id of ['showSpawnInfluence', 'showSpawnPoints', 'respawnEstimates', 'detailedPlayers', 'googlyEyes', 'witchHat', 'squigglyArms', 'ghost', 'spider', 'interpolate', 'sampleDots', 'bodies', 'maxGap', 'trailLength', 'floorMode', 'sliceHeight', 'sliceWidth', 'follow', 'xray', 'xrayMode', 'allEvents', 'colorMode', 'heatWindow', 'heatScope', 'heatRadius', 'heatMarkers']) $(id).oninput = () => {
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
      fitted = false; dirty = true;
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
      fitted = false; dirty = true;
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
      fitted = false; dirty = true;
    }});
    $('deselectPlayer').onclick=deselectPlayer;
    presentation.configure({deselect:deselectPlayer,play:togglePlay,previous:()=>step(-1),next:()=>step(1),tactical:()=>switchView('2d'),orbit:()=>switchView('3d'),fit,
      changed:()=>{fitted=false;dirty=true;syncNavpointVisibility();}});
    new ResizeObserver(() => { if (fitted) fit(); dirty = true; }).observe($('stage'));
    document.addEventListener('visibilitychange', () => { if (document.hidden) { pause(); dirty = true; } lastTime = performance.now(); });
    // Open at the earliest clock with a recorded first sample for every known player.
    clock = Math.max(...replay.players.map(p => Math.min(...replay.tracks.filter(t => t.slot >= 0 && t.playerId === p.identifier && t.positions.length).map(t => t.positions[0][0]))));
    if (!Number.isFinite(clock)) clock = startClock();
    window.HaloGraphicsRecovery?.configure({
      identity:{filmSha256:replay.film.sha256,mapSha256:replay.map.sha256},
      snapshot:()=>({clock,order:Number.isFinite(order)?order:null,selected:cameraPlayerId(),inspectedPlayer:selected,cleanFeed:presentation.cleanFeed,playing,
        view:camera.mode==='2d'?'2d':freeCamera?'freecam':animatedBeta.following?(camera.thirdPerson?'third':'follow'):animatedBeta.enabled&&!animatedBeta.orbiting?'first':'orbit',
        camera:{...camera,center:[...camera.center]}}),
      onWaiting:()=>{graphicsPaused=true;pause();prepareStatus.textContent='Graphics device reset; restoring playback…';},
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
      seek(resume.clock,resume.order===null?Infinity:resume.order);
      playing=resume.playing===true;lastTime=performance.now();$('play').textContent=playing?'Pause':'Play';
      if(resume.cleanFeed)presentation.setCleanFeed(true);
    }
    if(!graphicsPaused)$('loading').classList.add('hidden');requestAnimationFrame(frame);
  } catch (e) { fail(e.message); }
})();

