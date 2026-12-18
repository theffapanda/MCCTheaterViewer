(function(){
 window.HaloLocalVisuals={async attach(renderer,map,refresh){
  const native=window.MCCDesktop.native,bar=document.getElementById('optionOneSceneRow')||document.querySelector('.stage-toolbar')||document.querySelector('header');
  const sceneNote=document.getElementById('optionOneSceneNote')||bar;
  const sceneExtras=document.getElementById('optionOneSceneExtras')||bar;
  const button=document.createElement('button'),note=document.createElement('span');button.id='local-visuals';button.textContent='Preparing MCC assets';button.title='Prepare original textures and lighting from your installed game.';button.setAttribute('aria-pressed','true');button.disabled=true;
  note.id='local-visuals-status';note.setAttribute('role','status');note.style.cssText='font-size:11px;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#a9bacb';bar.append(button);sceneNote.append(note);
  const label=document.createElement('label'),exposure=document.createElement('input');label.hidden=true;label.style.cssText='display:none;font-size:11px;align-items:center;gap:5px';label.append('Brightness ');exposure.type='range';exposure.min='.25';exposure.max='4';exposure.step='.05';// 1 = native: halo3.dll's brightness term is 0 stops (MCC captures / recorder). v3 key so the
  // old v2 values (0.6-0.65, saved to hide a since-disproved gap) no longer apply; double-click or Native resets.
  const BRIGHTNESS_KEY='mcc-visuals-brightness-v3';localStorage.removeItem('mcc-visuals-brightness-v2');
  exposure.value=localStorage.getItem(BRIGHTNESS_KEY)||'1';if(!Number.isFinite(+exposure.value)||+exposure.value<=0)exposure.value='1';exposure.id='visuals-exposure';exposure.setAttribute('aria-label','Scene brightness');exposure.title='Scene brightness (1 = native MCC). Double-click to reset.';exposure.style.width='85px';
  const nativeReset=document.createElement('button');nativeReset.type='button';nativeReset.id='visuals-exposure-native';nativeReset.textContent='Native';nativeReset.title='Reset brightness to native MCC (1.0)';nativeReset.style.cssText='font-size:10px;padding:0 5px';
  label.append(exposure,nativeReset);sceneExtras.append(label);
  const applyBrightness=()=>{const v=exposure.value;if(+v===1)localStorage.removeItem(BRIGHTNESS_KEY);else localStorage.setItem(BRIGHTNESS_KEY,v);nativeReset.disabled=+v===1;if(renderer.localSceneSource)renderer.localSceneSource.exposure=+v;if(renderer.localScene)renderer.localScene.exposure=+v;refresh();};
  const resetBrightness=event=>{event?.preventDefault();exposure.value='1';applyBrightness();};
  nativeReset.disabled=+exposure.value===1;exposure.oninput=applyBrightness;exposure.ondblclick=resetBrightness;nativeReset.onclick=resetBrightness;
  const lightingStatus=document.createElement('details'),lightingSummary=document.createElement('summary'),lightingList=document.createElement('ul');lightingStatus.id='lighting-coverage';lightingStatus.style.cssText='font-size:11px;color:#ffd887;position:relative';lightingSummary.setAttribute('aria-label','Lighting source coverage');lightingList.style.cssText='position:absolute;right:0;top:100%;z-index:30;width:min(550px,80vw);max-height:50vh;overflow:auto;background:#14202b;border:1px solid #536271;padding:12px 12px 12px 26px;white-space:normal';lightingStatus.append(lightingSummary,lightingList);if(document.getElementById('animatedBeta'))sceneExtras.append(lightingStatus);
  let coverageIdentity=null;
  // The 3D frame's renderer API: the mirror when the frame runs in its own process (animated-beta-client.js), else the same-origin child.
  const frameApi=()=>window.HaloAnimatedFrameApi?.()??document.querySelector('.animated-beta-frame')?.contentWindow?.slicePreview;
  const lightingTimer=setInterval(()=>{const state=frameApi()?.state?.visuals?.lighting,objects=state?.objects,c=objects?.coverage,issues=c?.issues??[],fail=state?.mode==='unsupported'||objects?.state==='unsupported',pending=objects?.state==='loading'||c?.pendingMaterials>0;
   // 'assumption' rows (assumed inputs, known approximations) are listed but never raise the label.
   const warnings=issues.filter(i=>i.state!=='pending'&&i.state!=='assumption'),assumed=issues.filter(i=>i.state==='assumption'),message=fail?'Lighting unavailable':state?.unsupported||c?.materials||c?.objects||(!c&&objects?.unsupported)?'Some source lighting unsupported'+(c?' ('+c.materials+' materials, '+c.objects+' objects)':''):pending?'Loading object lighting...':'';
   lightingStatus.hidden=!message;lightingSummary.textContent=message;
   const row=i=>(i.material?i.model+' / '+i.material:i.model)+' / '+i.feature+': '+i.reason+' ('+i.instances+' instance'+(i.instances===1?'':'s')+')';
   const rows=warnings.map(row);rows.push(...assumed.map(i=>'Assumed: '+row(i)));if(state?.unsupported)rows.unshift(state.unsupported);if(objects?.reason)rows.unshift(objects.reason);if(!c)rows.push(...(objects?.reasons??[]));if(pending)rows.push('Authored material resources are still loading.');
   const identity=JSON.stringify(rows);if(identity!==coverageIdentity){coverageIdentity=identity;lightingStatus.title=rows.join('\n');lightingList.replaceChildren(...rows.map(text=>{const li=document.createElement('li');li.textContent=text;return li;}));}
  },500);
  let stopped=false,generation=0,sourceRevision=0,timer,source=null,parentLoad=null,parentAbort=null,acousticsAbort=null;
  // The badge over the map view (analysis-overlays.css) says what a first preparation is doing: it takes most of a minute, and
  // the detailed view cannot appear before it ends. A scene that is only being checked or loaded keeps the ordinary badge.
  const stage=document.getElementById('stage');let preparingSince=null,updatedReady=false;
  const mapNote=(state,message)=>{if(!stage)return;
   if(state==='error'){preparingSince=null;delete stage.dataset.mapStep;stage.dataset.mapNote=/could not be prepared/.test(message)?message:'Map visuals could not be prepared: '+message;stage.classList.add('map-preparing');return;}
   if(state!=='preparing'||!message||message.startsWith('Checking installed')){preparingSince=null;delete stage.dataset.mapNote;delete stage.dataset.mapStep;stage.classList.remove('map-preparing');return;}
   preparingSince??=performance.now();const s=Math.floor((performance.now()-preparingSince)/1000);
   const step=message.replace(/[.\u2026]+$/,'')+' \u00b7 '+Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
   // The opening panel (map-trivia.js) shows the step; the badge says it when the panel is not up (2D view).
   stage.dataset.mapStep=step;stage.dataset.mapNote='First time on this map \u00b7 '+step;stage.classList.add('map-preparing');
  };
  const say=text=>{if(note.textContent===text)return;note.textContent=text;note.title=text;refresh();};
  // Native view (12-12, frame retirement stage A): the host draws the 3D view, so the page's own textured map copy loads only
  // when a page-drawn view asks for it (app.js: 2D / heatmap switchView, free camera or an unavailable 3D view via
  // showingFallback). Before, this check also read true at startup, before the stage got 'animated-mode', so every launch
  // loaded the whole map a second time into the page's GL context and kept it. Opt-out HaloPrototype.nativePageMapOnDemand=false.
  const nativeOnDemand=()=>window.HaloPrototype?.nativeView===true&&window.HaloPrototype?.nativeViewMirror!==true&&window.HaloPrototype?.nativePageMapOnDemand!==false;
  const pageView=()=>!document.getElementById('animatedBeta')||!document.getElementById('stage')?.classList.contains('animated-mode');
  const parentNeeded=()=>!nativeOnDemand()&&pageView();
  const texturesReady=()=>{mapNote('ready');if(updatedReady)return;const c=source.scene.lighting.coverage,full=!!source.scene.nativeLightingQuery,pct=((c.atlas+c.perVertex+(c.singleProbe||0)+(c.sky||0))/source.scene.vertexCount*100).toFixed(1);button.textContent='MCC assets';say(full?'MCC textures - baked lighting '+pct+'%':'Baked lighting preview '+pct+'%; completing map details...');const stats=document.getElementById('stats');if(stats)stats.textContent=(map.title||map.name)+' · '+source.scene.triangleCount.toLocaleString()+' triangles · '+(full?'MCC details':'MCC lighting preview');};
  renderer.ensureLocalScene=()=>{
   const reference=renderer.localSceneSource;if(!reference||stopped)return Promise.resolve();
   if(reference.error)return Promise.reject(Error(reference.error));
   if(renderer.localScene?.sourceUrl===reference.url)return Promise.resolve(renderer.localScene);
   if(parentLoad)return parentLoad;
   // Who asked for the page's map copy (diagnostic: window.HaloPageMapLoads, last 4).
   (window.HaloPageMapLoads??=[]).push({at:performance.now(),stage:document.getElementById('stage')?.className??null,stack:String(new Error().stack).split('\n').slice(2,7).map(l=>l.trim()).join(' | ')});if(window.HaloPageMapLoads.length>4)window.HaloPageMapLoads.shift();
   const token=sourceRevision;parentAbort=new AbortController();renderer.localSceneLoading=true;say('Preparing map view shaders and textures...');
   parentLoad=window.HaloLocalScene.load(renderer,reference.url,map.sourceMapHash,{signal:parentAbort.signal}).then(scene=>{
    if(stopped||token!==sourceRevision){scene.dispose();return;}
    renderer.localScene?.dispose();renderer.localScene=scene;button.dataset.activeUrl=scene.sourceUrl;
    scene.refresh=refresh;scene.exposure=reference.exposure;refresh();if(pageView())texturesReady();return scene;
   }).catch(error=>{if(!stopped&&token===sourceRevision&&error.name!=='AbortError'){reference.error=error.message;failed(error.message);}throw error;}).finally(()=>{
    if(token===sourceRevision){renderer.localSceneLoading=false;parentLoad=null;parentAbort=null;refresh();}
   });
   return parentLoad;
  };
  // Detailed playback consumes the validated source directly in its own GL
  // context. The parent context allocates programs/textures only when used.
  const readinessTimer=setInterval(()=>{if(stopped||!source)return;
   if(parentNeeded()){renderer.ensureLocalScene().catch(()=>{});return;}
   const api=frameApi(),visuals=api?.visualsPreparation,reference=renderer.localSceneSource;
   if(api?.error&&visuals?.status!=='error'){failed(api.error);return;}
   if(visuals?.url!==reference?.url||visuals?.revision!==reference?.revision)return;
   if(visuals?.status==='error'){failed(visuals.error||'MCC scene preparation failed');return;}
   if(visuals?.resourcesReady&&visuals.programsReady&&visuals.initialReady&&visuals.currentReady&&!api.pending&&!api.visualsLoading)texturesReady();
  },250);
  addEventListener('pagehide',()=>{stopped=true;generation++;parentAbort?.abort();acousticsAbort?.abort();clearTimeout(timer);clearInterval(lightingTimer);clearInterval(readinessTimer);});
  const failed=message=>{mapNote('error',message);button.textContent='Retry MCC assets';button.disabled=false;say(message);};
  async function poll(token){if(stopped||token!==generation)return;
   try{const status=await native('scene-state',{map:map.name});if(stopped||token!==generation)return;say(status.message);mapNote(status.state,status.message);
    if(status.state==='ready'){
     const url=new URL(status.url,location.href).href;
     if(renderer.localSceneSource?.url!==url){
      say('Reading prepared map assets...');const loaded=await window.HaloLocalScene.loadSource(url,map.sourceMapHash);if(stopped||token!==generation)return;
      sourceRevision++;parentAbort?.abort();parentLoad=null;parentAbort=null;source=loaded;
      renderer.localSceneSource={url,revision:sourceRevision,sourceMapHash:map.sourceMapHash,exposure:+exposure.value};button.dataset.sourceUrl=url;label.hidden=false;label.style.display='inline-flex';say('Preparing detailed shaders and textures...');refresh();
      // Audio only needs the validated scene manifest. Load it here even when detailed
      // playback skips the parent GL renderer entirely, and reject superseded exports.
      acousticsAbort?.abort();acousticsAbort=new AbortController();
      const reference=renderer.localSceneSource,isCurrent=()=>!stopped&&token===generation&&renderer.localSceneSource===reference;
      // The map browser page does not load replay audio. A failed acoustics load must
      // not reach the poll's catch, which would stop it before a scene upgrade arrives.
      reference.acoustics=window.HaloReplayAudio?{state:'loading'}:{state:'unavailable',reason:'replay-audio-not-loaded'};
      if(window.HaloReplayAudio)Promise.resolve().then(()=>window.HaloReplayAudio.loadAcoustics(loaded.scene,url,map.sourceMapHash,{signal:acousticsAbort.signal,isCurrent}))
       .then(state=>{if(isCurrent())reference.acoustics=state;})
       .catch(error=>{if(isCurrent())reference.acoustics={state:'error',reason:error.message};});
      // Device identities/groups are metadata too; do not depend on parent GL allocation.
      reference.devices={state:'unavailable',reason:'scene-has-no-devices'};
      if(loaded.scene.devices){
       reference.devices={state:'loading'};
       const signal=acousticsAbort.signal;
       (async()=>{
        const entry=loaded.scene.devices;
        if(entry.schema!=='mcc-device-assets/v1'||entry.url!=='devices.json')throw Error('Device manifest invalid');
        const response=await fetch(new URL(entry.url,url).href,{signal});
        if(!response.ok)throw Error('Device assets unavailable');
        const assets=await response.json();
        if(signal.aborted||!isCurrent())return;
        if(assets.schema!=='mcc-device-assets/v1'||assets.sourceMapHash!==map.sourceMapHash)throw Error('Device asset identity mismatch');
        reference.deviceAssets=assets;reference.devices={state:'ready',definitions:Object.keys(assets.definitions||{}).length};refresh();
       })().catch(error=>{if(!signal.aborted&&isCurrent()){reference.devices={state:'error',reason:error.message};refresh();}});
      }
      // Weapon magazine/reload graph data (WeaponStateAssets.cs), map-validated.
      reference.weaponState={state:'unavailable',reason:'scene-has-no-weapon-state'};
      if(loaded.scene.weaponState){
       reference.weaponState={state:'loading'};
       const signal=acousticsAbort.signal;
       (async()=>{
        const entry=loaded.scene.weaponState;
        if(entry.schema!=='mcc-weapon-state-assets/v1'||entry.url!=='weapon-state.json')throw Error('Weapon state manifest invalid');
        const response=await fetch(new URL(entry.url,url).href,{signal});
        if(!response.ok)throw Error('Weapon state assets unavailable');
        const assets=await response.json();
        if(signal.aborted||!isCurrent())return;
        if(assets.schema!=='mcc-weapon-state-assets/v1'||assets.sourceMapHash!==map.sourceMapHash)throw Error('Weapon state asset identity mismatch');
        reference.weaponStateAssets=assets;reference.weaponState={state:'ready',weapons:Object.keys(assets.weapons||{}).length};refresh();
       })().catch(error=>{if(!signal.aborted&&isCurrent()){reference.weaponState={state:'error',reason:error.message};refresh();}});
      }
      // Team/player palettes of the installed map (MultiplayerPaletteAssets.cs), map-validated.
      reference.mpPalette=null;
      if(loaded.scene.mpPalette){
       const signal=acousticsAbort.signal,entry=loaded.scene.mpPalette;
       (async()=>{
        if(entry.schema!=='halo3-mp-palette/v1'||entry.url!=='mp-palette.json')throw Error('Multiplayer palette manifest invalid');
        const response=await fetch(new URL(entry.url,url).href,{signal});
        if(!response.ok)throw Error('Multiplayer palette unavailable');
        const palette=await response.json();
        if(signal.aborted||!isCurrent())return;
        if(palette.schema!=='halo3-mp-palette/v1'||palette.sourceMapHash!==map.sourceMapHash)throw Error('Multiplayer palette identity mismatch');
        reference.mpPalette=palette;refresh();
       })().catch(error=>{if(!signal.aborted&&isCurrent())console.warn('Multiplayer palette unavailable',error);});
      }
      // Vehicle opening/closing clips of the installed map (VehicleAnimationAssets.cs), map-validated.
      reference.vehicleAnimationState={state:'unavailable',reason:window.HaloVehicleAnimations?'scene-has-no-vehicle-animations':'vehicle-animations-not-loaded'};
      if(loaded.scene.vehicleAnimations&&window.HaloVehicleAnimations){
       reference.vehicleAnimationState={state:'loading'};
       const signal=acousticsAbort.signal;
       (async()=>{
        const entry=loaded.scene.vehicleAnimations;
        if(entry.schema!=='halo3-vehicle-opening-clips/v1'||entry.url!=='vehicle-animations.json')throw Error('Vehicle animation manifest invalid');
        const response=await fetch(new URL(entry.url,url).href,{signal});
        if(!response.ok)throw Error('Vehicle animation assets unavailable');
        const assets=await response.json();
        if(signal.aborted||!isCurrent())return;
        if(assets.schema!=='halo3-vehicle-opening-clips/v1'||assets.mapSha256!==map.sourceMapHash)throw Error('Vehicle animation asset identity mismatch');
        reference.vehicleAnimations=window.HaloVehicleAnimations.create(assets);reference.vehicleAnimationState={state:'ready',bindings:reference.vehicleAnimations.bindings.length};refresh();
       })().catch(error=>{if(!signal.aborted&&isCurrent()){reference.vehicleAnimationState={state:'error',reason:error.message};refresh();}});
      }
      if(parentNeeded())renderer.ensureLocalScene().catch(()=>{});
     }
     if(status.upgrading)timer=setTimeout(()=>poll(token),700);
     // A newer preparation of this map differs from the one on screen. It is never swapped in during a view (that reloads the 3D
     // view); opening the film again uses it.
     else if(status.updated){updatedReady=true;button.textContent='Load updated map';button.title='Reopen this film with the updated map visuals.';button.disabled=false;button.onclick=()=>location.reload();}
     return;}
    if(status.state==='error'){failed(status.message);return;}
   }catch(error){if(!stopped&&token===generation)failed(error.message);return;}
   timer=setTimeout(()=>poll(token),700);
  }
  async function enable(){const token=++generation;sourceRevision++;clearTimeout(timer);parentAbort?.abort();acousticsAbort?.abort();parentLoad=null;parentAbort=null;source=null;renderer.localScene?.dispose();renderer.localScene=null;renderer.localSceneLoading=false;renderer.localSceneSource=null;delete button.dataset.sourceUrl;delete button.dataset.activeUrl;button.disabled=true;button.textContent='Preparing MCC assets';say('Preparing from your game files...');try{await native('scene-prepare',{map:map.name});if(!stopped&&token===generation)poll(token);}catch(error){if(!stopped&&token===generation)failed(error.message);}}
  button.onclick=enable;await enable();
 }};
})();
