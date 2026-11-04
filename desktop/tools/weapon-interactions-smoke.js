(async()=>{
 const sleep=ms=>new Promise(r=>setTimeout(r,ms)),child=()=>document.querySelector('iframe.animated-beta-frame')?.contentWindow;
 const samples=[];let frameError=null,evidence=null;window.__mccScenePreparationEvidence={phase:'preparing'};
 try{
  const button=[...document.querySelectorAll('#roster button.player')].find(b=>b.querySelector('strong')?.textContent==='Jflare02')??document.querySelector('#roster button.player');if(!button)throw Error('No recorded player');button.click();
  if(document.getElementById('play').textContent.trim()==='Pause')document.getElementById('play').click();
  document.getElementById('theaterModeToggle').click();
  const timeline=document.getElementById('timeline'),seek=clock=>{timeline.value=String(clock);timeline.dispatchEvent(new Event('input',{bubbles:true}));};seek(300);
  const end=performance.now()+240000;
  while(performance.now()<end){const api=child()?.slicePreview;if(api?.error)throw Error(api.error);if(api?.ready&&!api.pending&&api.state?.visuals?.status==='ready'&&api.state.clock===300)break;await sleep(100);}
  const api=child()?.slicePreview;if(!api?.ready)throw Error('Renderer did not become ready');
  const raw=window.HALO_REPLAY,registry=await fetch('slice/assets/grenades.json').then(r=>r.json()),needle=Object.entries(registry.projectileMaps[raw.map.sha256]).find(([,p])=>p.includes('needler_shard'));if(!needle)throw Error('Needler route absent');
  evidence={recordedNeedles:raw.projectiles.filter(p=>p.tagIndex===+needle[0]).length,recordedNeedlerEffects:raw.events.filter(e=>e.type===4&&e.payload?.projectileDefinition?.tagIndex===+needle[0]).length,recordedAttachments:raw.projectiles.filter(p=>p.tagIndex===+needle[0]).flatMap(p=>p.transitions.filter(t=>t[2]==='relative')).length};
  const original=api.setReplayFrame;let profileId='machinegun-turret',variant='super',fixtureKey=null;
  api.setReplayFrame=frame=>{
   const profile=window.HaloAnimatedInput.profiles.find(p=>p.id===profileId);if(!profile)throw Error('Support profile not loaded: '+profileId);
   const id=frame.focusTrack,position=frame.focusSample.position.map((v,i)=>v+frame.focusSample.aim.direction[i]*3+(i===2?.5:0)),direction=frame.focusSample.aim.direction;
   const missile={datum:'interaction-smoke-needle',tagIndex:+needle[0],start:[frame.clock-2,0],end:[frame.clock+20,0],positions:[[frame.clock-2,0,0,...position,0,0]],orientations:[{key:[frame.clock-2,0],forward:direction,left:[-direction[1],direction[0],0],up:[0,0,1]}],transitions:[]};
   const key=[frame.clock,profileId,variant].join(':');if(fixtureKey!==key){fixtureKey=key;
    raw.projectiles=raw.projectiles.filter(p=>p.datum!=='interaction-smoke-needle').concat(missile);
    raw.events=raw.events.filter(e=>e.sourceBit!==-20261028).concat({type:4,clock:frame.clock-5,order:0,sourceBit:-20261028,payload:{flags:variant==='super'?2:1,projectileDefinition:{tagIndex:+needle[0]},position:{space:'map',xyz:position,bitsPerAxis:16,quantized:[100,100,100]},normal:{direction:[0,0,1]}}});
   }
   const projected=window.HaloProjectiles.sample({projectiles:[missile],rate:{value:60}},frame.clock,Infinity);
   try{original({...frame,animationFidelityMode:'reconstructed',overlays:{...frame.overlays,theaterProjectiles:[...(frame.overlays.theaterProjectiles||[]),...projected]},weaponProfile:profile,weaponSupported:true,playerModels:true,followCamera:null,orbitCamera:null,actions:{...frame.actions,[id]:{id:'support-smoke',kind:'fire',profileId,clip:'first_person fire_1.JMM',age:.1,duration:1,markers:[],sounds:[]}},actorWeapons:{...frame.actorWeapons,[id]:{...frame.actorWeapons[id],id:profileId}}});}catch(error){frameError=String(error.stack??error);throw error;}
  };
  for(const [id,clock,kind]of [['machinegun-turret',301,'super'],['plasma-cannon',302,'ground'],['flamethrower',303,'super']]){
   profileId=id;variant=kind;seek(clock);const deadline=performance.now()+45000;
   while(performance.now()<deadline){if(frameError||api.error)throw Error(frameError||api.error);if(!api.pending&&api.state?.clock===clock&&api.animationBeta?.activeProfile===id)break;await sleep(100);}
   const s=api.state; samples.push({id,clock:s?.clock,camera:s?.camera,weaponVisible:s?.weaponVisible,overlays:s?.overlays,active:api.animationBeta?.activeProfile,error:api.error??null});
   if(s?.clock!==clock||s.camera?.mode!=='third'||s.weaponVisible!==false||api.animationBeta?.activeProfile!==id||!(s.overlays?.projectileDetonationParticles>0)||!(s.overlays?.texturedProjectiles>0))throw Error('Support/Needler render assertion failed for '+id);
  }
  window.__mccFollowCheck={passed:true,fixture:'Synthetic support/Needler events on recorded Cyberdyne geometry; render coverage, not native capture parity',evidence,samples};
 }catch(e){window.__mccFollowCheck={passed:false,error:String(e),evidence,samples,pending:child()?.slicePreview?.pending,preparation:child()?.slicePreview?.effectPreparation,frameError,childError:child()?.slicePreview?.error??null,startup:child()?.slicePreview?.startupStage};}
 finally{window.__mccScenePreparationEvidence={phase:'complete'};}
})();
