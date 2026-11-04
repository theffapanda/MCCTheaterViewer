// Story #29 footsteps: native frame-event timing and map-agnostic footstep effects, offline.
//  1. Rules equal the traced ports: 0x37F74C (native-animation-dispatch.js), the 0x2328B8 interval
//     (native-frame-events.js), the 0x26B294 loop pass (native-channel-update.js) and 0x26AFDC.
//  2. Each map's impact-dispatch.json (MapEffects.ExportImpactDispatch) carries the bipeds'
//     material effects, sweetener size, contact points and graph foot events, plus walk/run effects.
//  3. Real films (harness decode): footstep timeline + effect records per map; sand/snow puffs come
//     from the map's own tags. Records sit 0.01 along the ground normal, direction (0,0,-1), scale 1.
//  4. Audio before/after: the periodic schedule (HaloPrototype.nativeFootstepTiming=false) vs the
//     native crossing on the same packaged scene; ticks move to the native crossing tick.
//  5. No map identity in the new modules.
// Usage: node desktop/tests/test-native-footsteps.cjs [assetDir] [report.json]
//   assetDir holds <map>/impact-dispatch.json + collision-surfaces.bin from MCCSceneExtractor.
//   FOOTSTEP_TEST_ARCHIVE=<assets.zip>: stage only that archive's modules (a candidate build),
//   without the desktop/web working-tree overlay.
'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict'),{pathToFileURL}=require('url');
const h=require('../diagnostics/film-harness.cjs');
const {openArchive}=require('../tools/asset-archive.cjs');
const root=h.ROOT,assetDir=path.resolve(process.argv[2]||path.join(root,'desktop/tools/fixtures/fs29/out'));
const reportFile=path.resolve(process.argv[3]||path.join(root,'.local-smoke/fs29/test-native-footsteps.json'));
const MAPS=['s3d_turf','shrine','snowbound'];

function stage(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'footsteps-'));fs.mkdirSync(path.join(dir,'slice'));
 fs.writeFileSync(path.join(dir,'package.json'),'{"type":"module"}');
 const archive=process.env.FOOTSTEP_TEST_ARCHIVE?path.resolve(process.env.FOOTSTEP_TEST_ARCHIVE):path.join(root,'desktop/generated/assets.zip');
 const a=openArchive(archive);
 try{
  for(const n of a.entries.keys())if(/^slice\/[^/]+\.(js|mjs)$/.test(n)||n==='recorded-footstep-audio.mjs')fs.writeFileSync(path.join(dir,n),a.read(n));
  const web=path.join(root,'desktop/web');
  if(!process.env.FOOTSTEP_TEST_ARCHIVE){
   for(const n of fs.readdirSync(path.join(web,'slice')))if(/\.(js|mjs)$/.test(n))fs.copyFileSync(path.join(web,'slice',n),path.join(dir,'slice',n));
   fs.copyFileSync(path.join(web,'recorded-footstep-audio.mjs'),path.join(dir,'recorded-footstep-audio.mjs'));
  }
  const json=n=>JSON.parse(a.read(n).toString('utf8'));
  const surfaces=hash=>{const b=openArchive(archive);try{return b.read(`audio/footstep-surfaces-${hash}.bin`);}finally{b.close();}};
  const audioScene=hash=>{const b=openArchive(archive);try{return JSON.parse(b.read(`audio/map-${hash}.json`).toString('utf8'));}finally{b.close();}};
  return {dir,animations:json('audio/footstep-animations.json'),weapons:json('animated/map-weapons.json'),profiles:json('animated/weapons.json'),surfaces,audioScene};
 }finally{a.close();}
}
const imp=(dir,n)=>import(pathToFileURL(path.join(dir,n)).href);
const at=(rows,clock)=>{let r=null;for(const x of rows||[]){if(x.key[0]>clock)break;r=x;}return r;};

(async()=>{
 const report={maps:{},rules:{},audio:{}};
 const S=stage();
 const F=await imp(S.dir,'slice/native-footsteps.js'),D=await imp(S.dir,'slice/native-animation-dispatch.js');
 const E=await imp(S.dir,'slice/native-frame-events.js'),U=await imp(S.dir,'slice/native-channel-update.js');
 const {recordedMotion}=await imp(S.dir,'slice/recorded-motion.js'),{parseMapCollision}=await imp(S.dir,'slice/native-map-shot-hits.js');
 const {recordedAppearance}=await imp(S.dir,'slice/armor.js');

 // 1a. 0x37F74C: same footstep call as the archived dispatch port for every event type and speed.
 let calls=0;
 for(const type of [0,1,2,3,4,5,8,9,10,11])for(const v of [[0,0,0],[1.49,0,0],[1.5,0,0],[1.06,1.06,.01],[3,0,-1]]){
  let native=null;D.dispatchNativeObjectAnimationEvent({type:0,eventType:type},{datum:1,headerType:0,hasGraph:true,velocity:v},{footstep:c=>{native={movement:c.movement,foot:c.foot};}});
  assert.deepEqual(F.footstepFromFrameEvent(type,v),native,`37F74C type ${type} v ${v}`);calls++;
 }
 // 1b. 0x2328B8 interval: identical crossings to nativeFrameEventRange.
 const asset={frameCount:20,FrameEvents:[{type:2,frame:1},{type:3,frame:11},{type:0,frame:5}]};
 const foot=asset.FrameEvents.map(e=>({type:e.type,frame:e.frame}));let ranges=0;
 for(let a=0;a<20;a+=.5)for(const d of [.5,1,3]){
  const b=Math.min(19.999,a+d),native=E.nativeFrameEventRange(asset,a,b).events.map(e=>e.frame).sort();
  assert.deepEqual(F.crossedFrameEvents(foot,a,b).map(e=>e.frame).sort(),native,`interval ${a}..${b}`);ranges++;
 }
 // 1c. 0x26B294 loop: a looping channel's dispatched frames equal loopedFrameEvents.
 let loops=0;
 for(let frame=0;frame<20;frame+=.5){
  const channel={initialized:1,graphHandle:1,animationGraphId:0,animationId:0,additionalGraphIds:[-1,-1],additionalIds:[-1,-1],additionalWeights:[0,0],flags:3,speed:1,frame,stateFlags:0,stringId:-1};
  const seen=[],a2={...asset,loopFrameIndex:0};
  U.setNativeChannelFrame(channel,frame+.5,{resolveAsset:()=>a2,dispatchEvent:e=>{if(e.eventType!==undefined)seen.push(e.frame);},selectVariant:()=>({graphIndex:0,animationId:0})});
  const to=(frame+.5)%20;
  assert.deepEqual(F.loopedFrameEvents(foot,frame,to).map(e=>e.frame).sort(),seen.sort(),`loop from ${frame}`);loops++;
 }
 // 1d. 0x26AFDC dominant component.
 for(const w of [[1,0,0],[.5,.5,0],[.4,.3,.3],[.2,.8,0],[0,.5,.5],[0,.4,.6],[.34,.33,.33]]){
  const fixed=w.map(x=>Math.round(x*8192)),native=E.nativeDominantEventAnimation(0,[1,2],fixed.slice(1));
  assert.equal(F.dominantComponent(w),native,`26AFDC ${w}`);
 }
 report.rules={footstepCalls:calls,intervals:ranges,loopSteps:loops,dominant:7};

 // 2-3. Per map: extractor footsteps export, film timeline and effect records.
 for(const map of MAPS){
  const dir=path.join(assetDir,map);if(!fs.existsSync(path.join(dir,'impact-dispatch.json')))throw Error('Missing extracted map '+dir);
  const dispatch=JSON.parse(fs.readFileSync(path.join(dir,'impact-dispatch.json'))),fsx=dispatch.footsteps,index=F.footstepIndex(dispatch);
  assert.equal(fsx.schema,'halo3-footstep-dispatch/v1');
  const units=fsx.units.filter(u=>u.materialEffects);assert(units.length>=2,map+': bipeds with material effects');
  for(const u of units){
   assert.deepEqual(u.contactPoints,['left_foot','right_foot'],map+' contact points '+u.path);
   assert(index.foot.get(u.materialEffects.id),map+' unit foot tag in materialEffects');
   for(const label of ['move_front','move_back','move_left','move_right']){
    const a=index.animation(u.tagIndex,'combat:rifle:'+label);
    assert(a&&a.events.some(e=>e.type===2)&&a.events.some(e=>e.type===3),`${map} ${u.path} combat:rifle:${label} foot events`);
   }
  }
  const definitions=new Map(dispatch.definitions.map(d=>[d.tagIndex,d]));
  const buf=fs.readFileSync(path.join(dir,'collision-surfaces.bin')),collision=parseMapCollision(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength),dispatch.mapCollision);
  const ground=new F.FootstepGround(collision);
  const film=h.listReferenceFilms().find(f=>f.mapId===map);assert(film,'reference film for '+map);
  const decoded=await h.decodeFilm(film.file);assert(!decoded.error,decoded.error);const replay=decoded.replay;
  const registry=S.weapons.maps[replay.map.sha256],profiles=new Map(S.profiles.profiles.map(p=>[p.id,p]));
  // Same lookups as native-footstep-scene.js: gait clips from the packaged table by weapon profile.
  const profileId=(track,clock)=>{const inv=at(track.inventory,clock);return registry?.tags?.[inv?.weapons?.[inv.primary]?.tagIndex];};
  const clip=(track,clock,label,kind)=>{
   if(kind==='elite')return 'combat:rifle:'+label;// elite-body-pose.js clip names (bundle not staged: life-elapsed phase)
   const id=profileId(track,clock);
   return S.animations.profiles[id]?.[label]?.name||profiles.get(id)?.thirdPersonAnimations?.[label]||`combat rifle ${label}.JMA`;
  };
  const started=Date.now();
  const timeline=F.createFootstepTimeline(replay,{index,dispatch,ground:p=>ground.sample(p),motion:(t,c)=>recordedMotion(t,c),clip,
   gaitClips:(track,clock,kind)=>kind==='elite'?null:S.animations.profiles[profileId(track,clock)],
   species:(t,c)=>recordedAppearance(t,c)?.model===1?'elite':'spartan'});
  const ms=Date.now()-started,records=F.footstepEffectRecords(timeline);
  assert(timeline.stats.events>0,map+': footstep events');
  for(let i=1;i<timeline.records.length;i++)assert(timeline.records[i-1].key[0]<=timeline.records[i].key[0],'sorted timeline');
  for(const r of records.slice(0,200)){
   const s=r.step;assert.deepEqual(r.direction,[0,0,-1]);assert.equal(r.scaleA,1);assert.equal(r.scaleB,1);
   r.position.forEach((v,i)=>assert(Math.abs(v-(s.groundPosition[i]+s.normal[i]*.01))<1e-9));
   assert(definitions.get(r.effectTag.id)?.nativeParticles?.length>0,map+': effect definition with particles '+r.effectTag.path);
  }
  const byEffect={},byMaterial={},species={};
  for(const r of records)byEffect[r.effectTag.path]=(byEffect[r.effectTag.path]||0)+1;
  for(const s of timeline.records){const n=dispatch.materials[s.material]?.name??String(s.material);byMaterial[n]=(byMaterial[n]||0)+1;species[s.species]=(species[s.species]||0)+1;}
  // Spartan steps come from the native base channel (native-locomotion.js): the event frame lies in
  // [previous frame, frame) of the dominant component on the record's tick (wrapping at the loop).
  const spartan=timeline.records.filter(s=>s.species==='spartan');
  // Profiles without packaged gait clips keep the presented fallback.
  const fallback=spartan.filter(s=>s.phaseSource!=='native-locomotion-channel');
  for(const s of fallback){const track=replay.tracks.find(t=>t.id===s.trackId);assert(!S.animations.profiles[profileId(track,s.key[0])],map+': native channel for a profile with gait clips ('+s.phaseSource+')');}
  assert(spartan.length>fallback.length,map+': Spartan steps on the native channel');
  for(const s of spartan)assert(/:(move|walk)_(front|back|left|right)$/.test(s.animation)&&index.animation(s.unitTag,s.animation)?.events.some(e=>e.frame===s.animationFrame),map+': step on a gait clip foot event');
  const gaitKinds={move:spartan.filter(s=>/:move_/.test(s.animation)).length,walk:spartan.filter(s=>/:walk_/.test(s.animation)).length};
  report.maps[map]={mapHash:replay.map.sha256,film:path.basename(film.file),timelineMs:ms,stats:timeline.stats,effectRecords:records.length,byEffect,byMaterial,species,gaitKinds,
   units:units.map(u=>({tag:u.tagIndex,path:u.path,foot:u.materialEffects.path,sweetenerSize:u.sweetenerSize}))};
  // 4. Audio before/after on the packaged audio scene (Icebox only: the audio library is per map).
  if(map==='s3d_turf'){
   const scene=S.audioScene(replay.map.sha256);
   const A=await imp(S.dir,'recorded-footstep-audio.mjs'),bytes=S.surfaces(replay.map.sha256);
   const surfaces=new A.FootstepSurfaces(new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)));
   globalThis.HaloPrototype={nativeFootstepTiming:false};
   const before=A.createRecordedFootsteps(replay,scene,S.animations,surfaces,registry);
   globalThis.HaloPrototype={};
   const after=A.createRecordedFootsteps(replay,scene,S.animations,surfaces,registry);
   assert.equal(before.stats.timing,'periodic-life-phase');assert.equal(after.stats.timing,'native-frame-event-crossing');assert(!after.stats.nativeTimingError,after.stats.nativeTimingError);
   assert(after.records.length>0,'native-timed audio records');
   const prior=new Map();for(const r of before.records){const k=r.trackId+':'+r.foot;let l=prior.get(k);if(!l)prior.set(k,l=[]);l.push(r.key[0]);}
   const offsets={};let matched=0;
   for(const r of after.records){const l=prior.get(r.trackId+':'+r.foot);if(!l)continue;let best=null;for(const c of l)if(best===null||Math.abs(r.key[0]-c)<Math.abs(r.key[0]-best))best=c;const d=r.key[0]-best;if(Math.abs(d)<=4){offsets[d]=(offsets[d]||0)+1;matched++;}}
   report.audio={before:{records:before.records.length,stats:before.stats},after:{records:after.records.length,stats:after.stats},matched,tickOffsets:offsets,
    sample:{before:before.records.slice(0,4).map(r=>[r.trackId,r.key[0],r.foot,r.animation]),after:after.records.slice(0,4).map(r=>[r.trackId,r.key[0],r.foot,r.animation])}};
  }
 }
 // 6. NativeFootstepScene on the real NativeImpactScene (Snowbound). Frames sync before the clip
 //    profiles load (the order the app runs in); the pass must become ready once they arrive.
 {
  const T=await imp(S.dir,'slice/three.module.js'),{NativeFootstepScene}=await imp(S.dir,'slice/native-footstep-scene.js');
  const dir=path.join(assetDir,'snowbound'),dispatch=JSON.parse(fs.readFileSync(path.join(dir,'impact-dispatch.json')));
  const buf=fs.readFileSync(path.join(dir,'collision-surfaces.bin')),collision=parseMapCollision(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength),dispatch.mapCollision);
  const textures={};for(const d of dispatch.definitions)for(const e of d.nativeParticles){textures[e.texture]=new T.Texture();for(const t of e.shaderTextures||[])if(t)textures[t.file]=new T.Texture();}
  const source={dispatch,textures,mapCollision:{collision},environmentProfile:null,state:{status:'ready'}};
  const film=h.listReferenceFilms().find(f=>f.mapId==='snowbound'),replay=(await h.decodeFilm(film.file)).replay;
  const scene=new NativeFootstepScene(new T.Scene());scene.profilesPromise=new Promise(()=>{});
  scene.sync(source,replay,{collision:null,eliteBundle:null});
  assert.equal(scene.state.status,'loading','pass waits for clip profiles');
  scene.registry=S.weapons;scene.profiles=new Map(S.profiles.profiles.map(p=>[p.id,p]));scene.gaitProfiles=S.animations.profiles;
  scene.sync(source,replay,{collision:null,eliteBundle:null});
  assert.equal(scene.state.status,'ready','pass ready once profiles arrive');
  const first=scene.timeline.records.find(r=>r.nativeParticleLayers>0);assert(first,'scene effect record');
  let peak=0;for(const dt of [0,6,12,18,24])peak=Math.max(peak,scene.update(first.key[0]+dt,Infinity,{markerWorld:()=>null}).particles);
  assert(peak>0,'footstep particles drawn');
  const later=scene.timeline.records.find(r=>r.key[0]>first.key[0]+100);scene.update(later.key[0],Infinity,{markerWorld:()=>[1,2,3]});
  later.position.forEach((v,i)=>assert(Math.abs(v-([1,2,3][i]+later.step.normal[i]*.01))<1e-9,'contact marker position'));
  const previous=globalThis.window;globalThis.window={HaloPrototype:{footstepEffects:false}};
  assert.equal(scene.update(first.key[0]+6).status,'disabled','opt-out');globalThis.window=previous;
  report.scene={map:'snowbound',records:scene.timeline.records.length,peakParticles:peak,contactMarkers:scene.contactPositions.size};
 }
 // Sand and snow puffs come from the maps' own foot tags.
 assert(Object.keys(report.maps.shrine.byEffect).some(p=>/footsteps_sand/.test(p)),'Sandtrap sand puffs');
 assert(Object.keys(report.maps.snowbound.byEffect).some(p=>/footsteps_snow/.test(p)),'Snowbound snow puffs');
 // 5. No map identity in the new modules.
 for(const n of ['slice/native-footsteps.js','slice/native-footstep-scene.js']){
  const text=fs.readFileSync(path.join(root,'desktop/web',n),'utf8');
  assert(!/[a-f0-9]{64}|icebox|s3d_turf|shrine|snowbound/i.test(text),n+' has no map identity');
 }
 fs.mkdirSync(path.dirname(reportFile),{recursive:true});fs.writeFileSync(reportFile,JSON.stringify(report,null,1));
 console.log(JSON.stringify({rules:report.rules,maps:Object.fromEntries(Object.entries(report.maps).map(([k,v])=>[k,{events:v.stats.events,withEffects:v.stats.withEffects,effectRecords:v.effectRecords,ms:v.timelineMs,effects:Object.keys(v.byEffect).map(p=>p.split('\\').slice(-2).join('/'))}])),
  audio:{before:report.audio.before.records,after:report.audio.after.records,matched:report.audio.matched,tickOffsets:report.audio.tickOffsets}},null,1));
 console.log('Native footstep timing and map-agnostic footstep effects pass offline on '+MAPS.join(', ')+'. Report: '+reportFile);
})().catch(e=>{console.error(e);process.exit(1);});
