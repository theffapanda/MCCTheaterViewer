// Packaged WebView smoke: real recorded death routes, gate boundaries,
// fractional native-bake playback, finite body states and reverse seeks.
// This checks integration, not MCC pose parity. It uses normal UI playback;
// it never selects a backend or calls preparePhysics/setLiveDeaths directly.
// Reproduce the successful Construct check from the repository root (PowerShell):
// Start-Process desktop/dist/MCCTheaterViewer.Beta.exe -WindowStyle Hidden -Wait -ArgumentList @('--data-dir','.local-smoke/fidelity-continuation/app-data','--focused-smoke-report','.local-smoke/native-corpse-smoke/construct.json','--film','.local-smoke/fidelity-compare/reference-films/93aa65da0012d56b7e753f1d5684e1157ae71865622d8d40535e19b79f963b8a.mov','--follow-smoke-script','desktop/tools/replay-death-fidelity-smoke.js','--startup-diagnostics','.local-smoke/native-corpse-smoke/construct-startup.jsonl')
// Use another local film with at least two supported recorded death routes.
// The host writes JSON and a PNG, then exits. Pass requires followCamera.passed.
(async()=>{
 const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const iframe=()=>document.querySelector('iframe.animated-beta-frame');
 const preview=()=>iframe()?.contentWindow?.slicePreview;
 const clone=value=>value==null?null:JSON.parse(JSON.stringify(value));
 const samples=[],cases=[],checks=[],preparationObservations=[],nativeTrace=[],seekTimings=[];
 const contactResponses=new Map();let compactContacts=0;
 const originalDesktop=window.MCCDesktop;
 if(originalDesktop?.native)window.MCCDesktop={...originalDesktop,native:async(action,payload)=>{
  if(!action.startsWith('native-world-'))return originalDesktop.native(action,payload);
  const row={action,startedAt:performance.now(),operations:payload?.operations?.map(o=>({op:o.op,tick:o.tick,requestBytes:JSON.stringify(o).length}))};nativeTrace.push(row);
  try{const result=await originalDesktop.native(action,payload);row.elapsedMs=performance.now()-row.startedAt;row.completed=true;
   if(action==='native-world-open')row.contactResponse=result.identity?.result?.contactResponse??null;
   for(const reply of result.results||[])for(const body of reply.result?.bodies||[]){if(Number.isInteger(body.contactCount))compactContacts+=body.contactCount;for(const contact of body.collision?.contacts||[]){
    const response=contact.response;if(!response)throw Error('Native persistent corpse contact has no surface response');
    const key=JSON.stringify([response.model,response.selection.A.MaterialIndex,response.selection.B.MaterialIndex,response.packedFriction,response.packedRestitution]);
    const observed=contactResponses.get(key)??{...response,samples:0};observed.samples++;contactResponses.set(key,observed);
   }}
   return result;}
  catch(error){row.elapsedMs=performance.now()-row.startedAt;row.error=String(error);throw error;}
 }};
 const timeline=document.getElementById('timeline'),originalStep=timeline?.step;
 const state=()=>({clock:preview()?.state?.clock??null,parentClock:window.HaloTransport?.clock??null,
  pending:preview()?.pending?.reason??null,ready:!!preview()?.ready,
  preparing:window.HaloPlaybackPreparation?.status??null,fallback:preview()?.animationBeta?.fallbackCorpses??null,
  backend:preview()?.physics?.backend??null,nativeWorldUnavailable:preview()?.physics?.nativeWorldUnavailable??null,
  preparation:clone(window.HaloPlaybackPreparation),work:clone(preview()?.preparationWork),
  visuals:preview()?.state?.visuals?.status??null,error:preview()?.error??preview()?.pending?.error??null});
 function require(value,message){if(!value)throw Error(message);}
 const sceneManifests=new Map();let fullSceneReadiness=null,acceptedSceneUrl=null;
 async function fullSceneReady(){
  const sourceUrl=document.getElementById('local-visuals')?.dataset.sourceUrl??null;
  if(sourceUrl&&!sceneManifests.has(sourceUrl)){
   try{const response=await fetch(sourceUrl);if(!response.ok)throw Error('HTTP '+response.status);const m=await response.json();sceneManifests.set(sourceUrl,{schema:m.schema,sourceMapHash:m.sourceMapHash,nativeLightingQuerySchema:m.nativeLightingQuery?.schema??null});}
   catch(e){sceneManifests.set(sourceUrl,{error:String(e)});}
  }
  const p=preview(),preparation=p?.visualsPreparation,lighting=p?.state?.visuals?.lighting,manifest=sceneManifests.get(sourceUrl)??null;
  const conditions={fullManifest:manifest?.schema==='mcc-local-scene/v1'&&manifest.nativeLightingQuerySchema==='mcc-native-lighting-query/v1'&&manifest.sourceMapHash===window.HALO_REPLAY?.map?.sha256,
   currentSource:!!sourceUrl&&sourceUrl===document.getElementById('local-visuals')?.dataset.sourceUrl&&preparation?.url===sourceUrl&&(!acceptedSceneUrl||sourceUrl===acceptedSceneUrl),
   preparation:['resourcesReady','programsReady','initialReady','currentReady'].every(k=>preparation?.[k]===true),
   presented:!!p?.ready&&p.state?.visuals?.status==='ready'&&!p.pending&&!p.visualsLoading,
   lighting:lighting?.mode==='authored-postprocess'&&lighting.objects?.state==='ready'&&lighting.objects?.pendingMaterials===0&&Number.isFinite(lighting.exposure)&&lighting.exposure>0};
  fullSceneReadiness={sourceUrl,preparation,manifest,conditions,lighting:{mode:lighting?.mode??null,objectsState:lighting?.objects?.state??null,objectsReason:lighting?.objects?.reason??null,pendingMaterials:lighting?.objects?.pendingMaterials??null,exposure:lighting?.exposure??null},failed:Object.keys(conditions).filter(k=>!conditions[k])};
  if(!fullSceneReadiness.failed.length){acceptedSceneUrl??=sourceUrl;return true;}return false;
 }
 async function seek(clock){
  window.__mccScenePreparationEvidence={phase:'preparing',targetClock:clock};
  timeline.value=String(clock);timeline.dispatchEvent(new Event('input',{bubbles:true}));
  const began=performance.now(),until=began+(acceptedSceneUrl?90000:240000);let nextObservation=began;
  while(performance.now()<until){const s=state();if(s.error)throw Error(String(s.error));
   const sceneReady=await fullSceneReady();
   if(performance.now()>=nextObservation){preparationObservations.push({target:clock,elapsed:performance.now()-began,...s,fullSceneReadiness:clone(fullSceneReadiness)});nextObservation=performance.now()+10000;}
   if(sceneReady&&s.ready&&s.clock===clock&&s.parentClock===clock&&!s.pending&&s.visuals==='ready'&&!preview().visualsLoading&&s.fallback===0){seekTimings.push({target:clock,elapsedMs:performance.now()-began,backend:s.backend,preparation:clone(s.work)});return;}
   await sleep(50);
  }
  throw Error('Death frame did not settle: '+JSON.stringify({state:state(),fullSceneReadiness}));
 }
 function snapshot(plan,label){
  const p=preview(),body=p.state.bodies.find(b=>b.trackId===plan.corpseTrackId||window.HALO_REPLAY.tracks.find(t=>t.id===b.trackId)?.datum===plan.datum);
  const gate=p.physics.corpseGates.find(g=>g.trackId===body?.trackId);
  require(body&&gate,'Selected corpse missing at '+label);
  if(body.physics)for(const part of body.physics.parts){
   require([...part.position,...part.rotation].every(Number.isFinite),'Non-finite corpse body at '+label);
   require(Math.abs(Math.hypot(...part.rotation)-1)<1e-4,'Non-unit corpse rotation at '+label);
  }
  const row=clone({label,clock:p.state.clock,gate,body,backend:p.physics.backend,
   counters:{active:p.animationBeta.activeDeaths,posed:p.animationBeta.animatedCorpses,fallback:p.animationBeta.fallbackCorpses},
   pending:p.pending??null});samples.push(row);return row;
 }
 window.__mccFollowCheck=null;
 window.__mccScenePreparationEvidence={phase:'preparing'};
 try{
  const replay=window.HALO_REPLAY;require(replay&&timeline,'Replay or timeline unavailable');
  const [gate,bundle,damage]=await Promise.all([import('./slice/corpse-ragdoll-gate.js'),
   fetch('slice/assets/native-death-animations.json').then(r=>r.json()),fetch('slice/assets/death-ping-damage-effects.json').then(r=>r.json())]);
  const plans=[...gate.planCorpseRagdolls(replay,bundle,damage).values()].filter(p=>p.ragdoll&&p.corpseTrackId!==null&&p.deathKey[0]>replay.firstClock+120);
  const selected=[plans.find(p=>p.recordedPingType===3&&p.gateTicks>=20),
   plans.find(p=>p.recordedPingType===5&&p.gateTicks>0),plans.find(p=>p.ragdollReason===2&&p.gateTicks===0)].filter(Boolean);
  require(selected.length>=2,'Film must contain at least two supported death routes');
  const play=document.getElementById('play');if(play?.textContent.trim()==='Pause')play.click();
  timeline.step='any';
  for(const plan of selected){
   const living=replay.tracks.find(t=>t.datum===plan.datum&&t.slot>=0&&t.end?.[0]===plan.deathKey[0]);
   require(living?.name,'Living death track has no player name');
   const button=[...document.querySelectorAll('#roster button.player')].find(b=>b.querySelector('strong')?.textContent.trim()===living.name);
   require(button,'Participant absent: '+living.name);button.click();
   const beta=document.getElementById('animatedBeta');if(beta?.getAttribute('aria-pressed')!=='true')beta.click();
   const start=plan.deathKey[0],handoff=start+plan.gateTicks;
   const corpseTrack=replay.tracks.find(t=>t.id===plan.corpseTrackId);
   const nextLife=replay.tracks.filter(t=>t.playerId===living.playerId&&t.slot>=0&&t.start?.[0]>start).sort((a,b)=>a.start[0]-b.start[0])[0];
   // Normal actor selection replaces this player's corpse at respawn. Respect
   // its recorded track end as well as the 300-tick simulation window.
   const ends=[corpseTrack?.end?.[0],nextLife?.start?.[0]].filter(end=>Number.isFinite(end)&&end>handoff);
   const lastSupportedClock=Math.min(start+299,...ends.map(end=>end-.25));
   const requestedLateClocks=[60,120,240].map(offset=>handoff+offset);
   const lateClocks=requestedLateClocks.map(clock=>Math.min(clock,lastSupportedClock));
   cases.push({...plan,player:living.name,lastSupportedClock,requestedLateClocks,sampledLateClocks:lateClocks});
   const clocks=[start+.25,...(plan.gateTicks>0?[handoff-.25]:[]),handoff,handoff+.5,handoff+1,handoff+12,handoff+12.5,handoff+13,...lateClocks];
   const seen=[];
   for(const clock of [...new Set(clocks)]){await seek(clock);const row=snapshot(plan,'death-'+start+'@'+clock);seen.push(row);
    require(row.gate.phase===(clock<handoff?'death-clip':'ragdoll'),'Wrong death phase at '+clock);
    require(row.counters.fallback===0,'Unposed fallback corpse at '+clock);
    if(clock>=handoff){
     require(row.backend==='native-authored-reconstruction'&&row.gate.ragdollBackend==='native','Default playback did not use the native corpse at '+clock);
     require(row.body.physics?.parts?.length>0,'Native corpse has no body samples at '+clock);
    }
   }
   const integer=seen.find(s=>s.clock===handoff+12),half=seen.find(s=>s.clock===handoff+12.5),next=seen.find(s=>s.clock===handoff+13);
   const parts=s=>JSON.stringify(s.body.physics?.parts);
   require(integer.body.physics&&half.body.physics&&next.body.physics,'Ragdoll body samples unavailable');
   const adjacentMoved=parts(integer)!==parts(next),fractionalMoved=parts(integer)!==parts(half);
   checks.push({death:start,check:'fractional-presentation',passed:!adjacentMoved||fractionalMoved,adjacentMoved,fractionalMoved,backend:half.backend});
   require(!adjacentMoved||fractionalMoved,'Moving corpse holds the previous integer tick at '+half.clock);
   await seek(handoff+12.5);const reverse=snapshot(plan,'reverse-'+start);
   require(parts(reverse)===parts(half),'Corpse reverse seek is not deterministic');
   checks.push({death:start,check:'reverse-seek',passed:true});
  }
  // Match the baseline's first moving-body failure frame for the host PNG.
  const capture=cases[0],capturePlayer=[...document.querySelectorAll('#roster button.player')].find(b=>b.querySelector('strong')?.textContent.trim()===capture.player);
  capturePlayer.click();await seek(capture.deathKey[0]+capture.gateTicks+13);
  checks.push({check:'full-scene-readiness',passed:await fullSceneReady(),...clone(fullSceneReadiness)});
  require(checks.at(-1).passed,'Final death capture requires the accepted full scene');
  require(nativeTrace.filter(r=>r.action==='native-world-open'&&r.completed).every(r=>r.contactResponse==='h3-surface-material-v1'),'Packaged helper lacks H3 contact response');
  // Compact bake snapshots (step option snapshot:'bake') omit per-contact rows; per-surface
 // selection is then covered by the native contact-response fixture on the same helper bytes,
 // and here every native world must report that capability with contacts actually counted.
 const opens=nativeTrace.filter(r=>r.action==='native-world-open'&&r.completed);
 require(contactResponses.size>0?[...contactResponses.values()].every(r=>r.model==='h3-surface-material-v1'):compactContacts>0&&opens.length>0&&opens.every(r=>r.contactResponse==='h3-surface-material-v1'),'No packaged per-surface corpse contacts observed');
  window.__mccFollowCheck={passed:true,schema:'halo3-death-fidelity-smoke/v1',
   criterion:'Default native corpse backend; recorded death routes and gates; finite body states through late corpse settling; moving fractional samples; deterministic reverse seeks',
   filmSha256:replay.film.sha256,mapSha256:replay.map.sha256,archiveSha256:window.HaloBuildIdentity?.archiveSha256,
   mccPoseParityVerified:false,fullSceneReadiness,cases,checks,samples,preparationObservations,nativeTrace,contactResponses:[...contactResponses.values()],compactContacts,seekTimings,finalState:state()};
 }catch(error){window.__mccFollowCheck={passed:false,schema:'halo3-death-fidelity-smoke/v1',error:String(error),fullSceneReadiness,cases,checks,samples,preparationObservations,nativeTrace,seekTimings,finalState:state()};}
 finally{window.MCCDesktop=originalDesktop;if(timeline)timeline.step=originalStep;window.__mccScenePreparationEvidence={phase:'complete'};}
})();
