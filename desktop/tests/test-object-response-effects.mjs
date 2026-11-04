// Recorded damage_section_response effect particles (slice/object-response-effects.js,
// slice/native-object-response-scene.js) and the map-variant object lifetimes and poses they share
// with object-screen-effects.js, plus the source contracts of the extractor export
// (MapEffects.ExportObjectResponseEffects) and of the environment layer stand-down.
// Usage: node desktop/tests/test-object-response-effects.mjs
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
import {createRequire} from 'node:module';import {fileURLToPath,pathToFileURL} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../..'),web=path.join(root,'desktop/web'),stage=path.join(root,'.local-smoke/object-response-effects-test');
const require=createRequire(import.meta.url),archive=require('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
const bytes=n=>fs.existsSync(path.join(web,n))?fs.readFileSync(path.join(web,n)):archive.read(n);
let packagedExtractor;
try{
 // Working-tree modules with their import closure (the slice runtime is packaged, not all checked in).
 fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
 const queue=['object-response-effects.js','native-object-response-scene.js'],seen=new Set();
 while(queue.length){const name=queue.pop();if(seen.has(name))continue;seen.add(name);const source=bytes('slice/'+name).toString();fs.writeFileSync(path.join(stage,name),source);
  for(const m of source.matchAll(/(?:\bfrom\s*|\bimport\s*)['"](\.\/[^'"]+)['"]/g))queue.push(m[1].slice(2));}
 fs.writeFileSync(path.join(stage,'halo3-quantization.cjs'),bytes('halo3-quantization.js'));
 packagedExtractor=archive.read('extractor/MCCSceneExtractor.dll');
}finally{archive.close();}
const quantization=require(path.join(stage,'halo3-quantization.cjs'));
const O=await import(pathToFileURL(path.join(stage,'object-screen-effects.js')).href);
const R=await import(pathToFileURL(path.join(stage,'object-response-effects.js')).href);
const near=(a,b,e=1e-5,m='')=>{assert.equal(a.length,b.length,m);a.forEach((v,i)=>assert.ok(Math.abs(v-b[i])<=e,`${m} [${i}] ${v} != ${b[i]}`));};

// Construct-shaped fixture: a power core placed by the map variant as an unchanged default
// (scene.retainedDefaults, only in mapVariant.runtime), an edited variant block that is also in
// replay.environment, and a vehicle with an attached transition and an unattached delay effect.
const core={position:[-0.0028787034,-0.00009798774,0.050140657],forward:[0,0,1],up:[1,0,0],node:0};
const part=(group,id,location,extra={})=>({group,id,path:group+id,location,environment:0,camera:0,flags:0,radius:[0,0],offset:[0,0,0],yaw:0,pitch:0,aScales:0,bScales:0,...extra});
const dispatch={definitions:[
 // covenant_explosion_medium as Construct exports it; event 1 has flags bit 0 and creates nothing.
 {tagIndex:2191,path:'fx\\scenery_fx\\explosions\\covenant_explosion_medium\\covenant_explosion_medium',flags:0,loop:-1,events:[{flags:0,delay:[0,0],duration:[1/60,1/60],parts:[part('snd!',341,0),part('jpt!',2192,0),part('ligh',2193,0),part('decs',2194,1,{flags:4})]},{flags:1,delay:[0,0],duration:[0,0],parts:[part('snd!',341,0)]}],locations:['up','gravity'],nativeParticles:[{effectTag:2191,eventIndex:0,delay:0,duration:1/60,systemFlags:0}],layerLocations:['up'],layerRestrictions:[[0,0]]},
 {tagIndex:5404,path:'objects\\gear\\forerunner\\power_core_for\\fx\\trans_destruction',flags:0,loop:-1,events:[],locations:[],nativeParticles:[],layerLocations:[],layerRestrictions:[]},
 {tagIndex:900,path:'sparks',flags:0,loop:-1,events:[{flags:0,delay:[0,0],duration:[.5,.5],parts:[part('snd!',572,0)]}],locations:['fx_spark','replace'],nativeParticles:[{effectTag:900,eventIndex:0,delay:0,duration:.5,systemFlags:0},{effectTag:900,eventIndex:0,delay:0,duration:.5,systemFlags:0}],layerLocations:['fx_spark','replace'],layerRestrictions:[[0,0],[0,0]]},
 {tagIndex:901,path:'fire',flags:0,loop:-1,events:[{flags:0,delay:[0,0],duration:[1,1]}],locations:['replace','gravity','fx_other'],nativeParticles:[0,1,2].map(()=>({effectTag:901,eventIndex:0,delay:0,duration:1,systemFlags:0})),layerLocations:['replace','gravity','fx_other'],layerRestrictions:[[0,0],[0,0],[0,0]]}],
 objectResponseEffects:[
  {tagIndex:5387,path:'objects\\gear\\forerunner\\power_core_for\\power_core_for',group:'bloc',markers:{'':{position:[0,0,0],forward:[1,0,0],up:[0,0,1],node:0},core},
   responses:[{section:1,response:0,flags:0x100080,generic:2191,specific:5404,delay:null,effectMarker:'core',delayMarker:''}]},
  {tagIndex:7000,path:'objects\\vehicles\\test\\test',group:'vehi',markers:{'':{position:[0,0,0],forward:[1,0,0],up:[0,0,1],node:0},root:{position:[0,0,.5],forward:[1,0,0],up:[0,0,1],node:0},fx_spark:{position:[1,0,0],forward:[0,1,0],up:[0,0,1],node:3}},
   responses:[{section:0,response:1,flags:0,generic:900,specific:null,delay:null,effectMarker:'fx_spark',delayMarker:''},{section:0,response:2,flags:0x100000,generic:null,specific:null,delay:901,effectMarker:'',delayMarker:''},
    {section:0,response:3,flags:1<<27,generic:900,specific:null,delay:null,effectMarker:'fx_spark',delayMarker:''}]}]};
const authored=[-2.73,-9.52,6.52],yaw=Math.PI/2;
const replay={
 vehicles:{vehicles:[{datum:'dddd0004',tagIndex:7000,creation:{key:[10,0]},start:[10,0],end:[400,0]}]},
 equipment:{objects:[]},
 environment:{objects:[{id:'aaaa0001@1:0',datum:'aaaa0001',tagIndex:5707,start:[1,0],end:null,poses:[{key:[1,0],position:[0,0,0],orientation:{forward:[1,0,0],left:[0,1,0],up:[0,0,1]}}],attachments:[]}]},
 mapVariant:{scene:{objects:[{variantIndex:234,tagIndex:5707,position:[0,0,0],forward:[1,0,0],left:[0,1,0],up:[0,0,1]}],
   retainedDefaults:[{variantIndex:213,tagIndex:5387,authoredPlacement:{kind:'crates',index:37,tagIndex:5387,position:authored,rotation:[yaw,0,0],scale:0}}]},
  runtime:{objects:[
   {id:'aaaa0001@1:0',datum:'aaaa0001',variantIndex:234,tagIndex:5707,start:[1,0],end:null,positions:[],orientations:[],scales:[],attachments:[]},
   {id:'bbbb0002@0:5',datum:'bbbb0002',variantIndex:213,tagIndex:5387,start:[0,5],end:[245,3367],positions:[],orientations:[],scales:[],attachments:[]},
   {id:'cccc0003@0:6',datum:'cccc0003',variantIndex:213,tagIndex:5387,start:[0,6],end:null,positions:[[100,1,0,1,2,3,0]],orientations:[[100,1,0,1,null,64]],scales:[[100,1,0,0,127]],attachments:[{key:[200,0],sourceBit:0,present:true}]}]}}};
const vehicleTimeline={sample:(clock,order)=>({instances:clock>=10&&clock<400?[{datum:'dddd0004',position:[10,0,0],orientation:{forward:[0,1,0],left:[-1,0,0],up:[0,0,1]},scale:1}]:[]})};

// 1. Lifetimes: unchanged variant defaults join; a variant object already in replay.environment is listed once.
const lifetimes=O.recordedObjectLifetimes(replay),kinds={};for(const l of lifetimes)kinds[l.kind]=(kinds[l.kind]||0)+1;
assert.deepEqual(kinds,{vehicle:1,environment:1,variant:2});
assert.deepEqual(lifetimes.filter(l=>l.kind==='variant').map(l=>l.datum),['bbbb0002','cccc0003']);

// 2. Variant poses: retained default = authored position and yaw/pitch/roll; recorded rows win;
// recorded orientation through halo3-quantization; scale row; attached or saturated hides.
{const p=O.variantPose(replay.mapVariant,'bbbb0002',[100,0],quantization.orientation);near(p.position,authored);near(p.forward,[0,1,0],1e-6,'authored yaw');assert.equal(p.scale,1);}
assert.equal(O.variantPose(replay.mapVariant,'bbbb0002',[245,3367],quantization.orientation),null,'deleted');
{const p=O.variantPose(replay.mapVariant,'cccc0003',[50,0],quantization.orientation);near(p.position,authored,1e-6,'before the first row');}
{const p=O.variantPose(replay.mapVariant,'cccc0003',[150,0],quantization.orientation),q=quantization.orientation({defaultUp:true,upPacked:null,angle:64});
 near(p.position,[1,2,3]);near(p.forward,q.forward,1e-6,'recorded orientation');near(p.up,q.up,1e-6);assert.equal(p.scale,Math.fround(127*10/127));}
assert.equal(O.variantPose(replay.mapVariant,'cccc0003',[250,0],quantization.orientation),null,'attached to a parent');
{const saturated={...replay.mapVariant,runtime:{objects:[{...replay.mapVariant.runtime.objects[2],positions:[[100,1,0,1,2,3,1]],attachments:[]}]}};assert.equal(O.variantPose(saturated,'cccc0003',[150,0],quantization.orientation),null,'saturated');}
// The shared pose source falls back to the map variant after vehicles, equipment and environment.
globalThis.HaloQuantization=quantization;const poseAt=O.recordedObjectPose(replay,vehicleTimeline);
near(poseAt('bbbb0002',[100,0]).position,authored);near(poseAt('dddd0004',[20,0]).position,[10,0,0]);

// 3. Creation records (0x140A72010): transition effects for responseType 0, delay effect for 1;
// scale A = B = 1; bit 20 = world point at the marker (empty name -> "root"), else attached;
// effects without exported particles create no record; dead objects are rejected.
const events=[
 {type:1,clock:237,order:3194,sourceBit:1000,participants:[{datum:'bbbb0002'}],payload:{section:1,response:0,responseType:0}},
 {type:1,clock:300,order:1,sourceBit:1100,participants:[{datum:'bbbb0002'}],payload:{section:1,response:0,responseType:0}},
 {type:1,clock:20,order:2,sourceBit:1200,participants:[{datum:'dddd0004'}],payload:{section:0,response:1,responseType:0}},
 {type:1,clock:30,order:3,sourceBit:1300,participants:[{datum:'dddd0004'}],payload:{section:0,response:2,responseType:1}},
 {type:1,clock:31,order:3,sourceBit:1400,participants:[{datum:'dddd0004'}],payload:{section:0,response:2,responseType:0}},
 {type:4,clock:40,order:1,sourceBit:1500,participants:[],payload:{}}];
const table=R.objectResponseTable(dispatch),definitions=new Map(dispatch.definitions.map(d=>[d.tagIndex,d]));
const {records,rejected}=R.objectResponseEffectRecords({events,lifetimes,table,definitions,poseAt});
assert.deepEqual(rejected.map(r=>r.reason),['response-object-lifetime-unresolved']);
assert.deepEqual(records.map(r=>[r.key.join(':'),r.slot,r.effectTag.id,r.attached,r.positionSpace]),[['20:2','generic',900,true,'object'],['30:3','delay',901,false,'map'],['237:3194','generic',2191,false,'map']]);
for(const r of records){assert.equal(r.scaleA,1);assert.equal(r.scaleB,1);assert.ok(r.rngKey.includes(String(r.sourceBit)));}
const explosion=records[2],corePose=poseAt('bbbb0002',[237,3194]);
near(explosion.position,O.objectPoint(corePose,core.position),1e-6,'core marker world point');
assert.equal(explosion.approximate,false);
// "up" sits at the creation point; "gravity" points down; "replace" is the creation marker's frame.
{const up=R.responseLocation(explosion,'up',poseAt,[260,0]);near(up.position,explosion.position);near(up.direction,[0,0,1]);}
{const delay=records[1],g=R.responseLocation(delay,'gravity',poseAt,[35,0]);near(g.position,[10,0,.5],1e-6,'root marker of the vehicle');near(g.direction,[0,0,-1]);
 const replace=R.responseLocation(delay,'replace',poseAt,[35,0]);near(replace.basis[0],[0,1,0],1e-6,'creation marker forward');near(replace.basis[1],[-1,0,0],1e-6,'left = up x forward');
 assert.equal(R.responseLocation(delay,'fx_other',poseAt,[35,0]).unsupported,'object-response-unattached-location');}
// Attached: re-posed every frame from the object, at its markers; gone with the object.
{const spark=records[0],at=R.responseLocation(spark,'fx_spark',poseAt,[25,0]);near(at.position,[10,1,0],1e-6,'marker on the posed vehicle');near(at.basis[0],[-1,0,0],1e-6);
 near(R.responseLocation(spark,'replace',poseAt,[25,0]).position,[10,1,0],1e-6,'replace = the effect marker');
 assert.equal(R.responseLocation(spark,'fx_spark',poseAt,[500,0]).unsupported,'object-response-owner-unposed');}

// 4. The scene: records with event spans, layer matrices at the resolved point, no screen datums
// of its own (object-screen-effects.js owns them).
globalThis.window??=globalThis;
const T=await import(pathToFileURL(path.join(stage,'three.module.js')).href);
const {NativeObjectResponseScene}=await import(pathToFileURL(path.join(stage,'native-object-response-scene.js')).href);
{const scene=new NativeObjectResponseScene(new T.Scene());scene.dispatch=dispatch;scene.replay=replay;scene.poseAt=poseAt;
 const timeline=scene.createTimeline(events);assert.equal(timeline.records.length,3);assert.ok(timeline.records.every(r=>r.definitionAvailable&&r.retirement&&r.nativeParticleLayers>0));
 scene.updateKey=[240,0];const placed=scene.resolveLayer(timeline.records[2],definitions.get(2191),0,dispatch.definitions[0].nativeParticles[0],{});
 near(new T.Vector3().setFromMatrixPosition(placed.matrix).toArray(),explosion.position,1e-5,'layer origin');near(new T.Vector3().setFromMatrixColumn(placed.matrix,0).toArray(),[0,0,1],1e-6,'"up" basis forward');
 scene.updateKey=[500,0];assert.equal(scene.resolveLayer(timeline.records[0],definitions.get(900),0,{},{}).reason,'object-response-owner-unposed');
 assert.deepEqual(scene.areaScreenEffects(),{datums:[],unsupported:[]});}

// 5. Lights and sounds (tag_test 0x14045C580): 'ligh'/'snd!' parts of the effect's non-skipped
// events, created on the first tick of their event at the part frame. A light lives while
// ticks alive <= destroy-after x 60 and its functions read age / destroy-after (0x140ADF27D,
// 0x140ADDCF1); the generic effect of a response with flags bit 27 has no sounds; attached sounds
// carry a position per tick.
{const D=await import(pathToFileURL(path.join(stage,'native-dynamic-lights.js')).href);
 // Construct's exported definition of the explosion light (query-object-bindings.json, tag 2193).
 const lightDef={tag:'fx\\scenery_fx\\explosions\\covenant_explosion_medium\\covenant_explosion_medium',data:{Flags:{name:'None',value:0},Type:{name:'Sphere',value:0},MaximumDistance:2,DistanceDiffusion:.5,FrustumFieldOfView:1.5707964,AngularSmoothness:1,DestroyLightAfter:1,
  NearPriority:{value:0},FarPriority:{value:0},TransitionDistance:{value:0},
  Color:{InputVariable:{value:0,text:'invalid'},RangeVariable:{value:0,text:'invalid'},OutputModifier:{name:'None',value:0},OutputModifierInput:{value:0,text:'invalid'},Function:{Data:{base64:'ATQBAP9uWAAAAAAAAAAAADim+wAAAAAAAAAAAAAAAAA='}}},
  Intensity:{InputVariable:{value:0,text:'invalid'},RangeVariable:{value:0,text:'invalid'},OutputModifier:{name:'None',value:0},OutputModifierInput:{value:0,text:'invalid'},Function:{Data:{base64:'CDAAAAAAAAAAACBBAAAAAAAAAAAAAAAAAAAAABQAAAABAAAABAAAzf//f38AAIC/AACAPw=='}}}}};
 const lights=new Map([[2193,lightDef]]);
 assert.deepEqual(R.responseEffectParts(definitions.get(2191),explosion.rngKey).map(p=>[p.group,p.id,p.eventIndex,p.locationName,p.unattached]),[['snd!',341,0,'up',false],['ligh',2193,0,'up',false]],'flags bit 0 event creates nothing');
 assert.equal(R.responseEffectParts({...definitions.get(900),events:[{...definitions.get(900).events[0],parts:[part('snd!',1,0,{flags:2}),part('snd!',2,0,{flags:4}),part('snd!',3,0,{flags:1})]}]},'k').map(p=>p.unattached).join(),'true,true,false','flags bits 1 and 2 create unattached');
 const scene=new NativeObjectResponseScene(new T.Scene());scene.dispatch=dispatch;scene.replay={...replay,film:{sha256:'f'.repeat(64)}};scene.poseAt=poseAt;
 const allEvents=[...events,{type:1,clock:50,order:1,sourceBit:1600,participants:[{datum:'dddd0004'}],payload:{section:0,response:3,responseType:0}}];
 scene.timeline=scene.createTimeline(allEvents);scene.definitions=definitions;
 assert.deepEqual(scene.timeline.records.map(r=>[r.key[0],r.slot,r.skipSounds]),[[20,'generic',false],[30,'delay',false],[50,'generic',true],[237,'generic',false]]);
 const lit=tick=>{scene.updateKey=[tick,Infinity];return scene.lightCandidates(lights,tick,Infinity);};
 assert.equal(lit(236).candidates.length,0,'before the explosion');
 const first=lit(237);assert.equal(first.candidates.length,1);assert.equal(first.unresolved.size,0);
 near(first.candidates[0].position,explosion.position,1e-6,'light at the creation point');
 near(first.candidates[0].color,D.lightColor(lightDef.data,0,null).color,1e-12,'age 0');
 near(lit(267).candidates[0].color,D.lightColor(lightDef.data,.5,null).color,1e-12,'input = age / destroy-after');
 assert.equal(lit(297).candidates.length,1,'60 ticks alive');assert.equal(lit(298).candidates.length,0,'deleted after more than 1 s of ticks');
 assert.equal(first.candidates[0].maximumDistance,2);assert.equal(first.candidates[0].diffusion,.5);
 // The light competes in the per-view simple light list beside the weapon lights.
 {const view=new D.NativeDynamicLights().update({queries:{lights,objectsById:new Map()},throttle:{maxGpuDynamicLights:8},mccSettings:{lightingQuality:1},clock:240,order:Infinity,eye:[...explosion.position.slice(0,2),explosion.position[2]+3],viewScale:1,weapons:[],shots:[],tracks:[],effectLights:(l,c,o)=>scene.lightCandidates(l,c,o)});
  assert.equal(view.status.effectLights,1);assert.equal(view.count,1);assert.ok(!view.status.unresolved.includes('effect-part-lights-need-native-light-list'));}
 // Sounds: the explosion's unattached sound at the creation point; the vehicle's attached sound with
 // a position per tick for its longest permutation; the bit-27 generic effect is silent.
 const sounds={schema:'mcc-effect-sounds/v1',sourceMapHash:'a'.repeat(64),sounds:{'341':{name:'cov_damage_large',variants:[{sample:'s-1'},{sample:'s-2'}]},'572':{name:'cov_damage_small',variants:[{sample:'s-3'}]}},
  samples:{'s-1':{url:'https://scene/effect-sound-sfx-00000001.wav',duration:1},'s-2':{url:'https://scene/effect-sound-sfx-00000002.wav',duration:.5},'s-3':{url:'https://scene/effect-sound-sfx-00000003.wav',duration:.25}}};
 const {records:heard,unresolved:silent}=R.objectResponseSoundRecords({records:scene.timeline.records,definitions,sounds,poseAt});
 assert.deepEqual(heard.map(r=>[r.key.join(':'),r.sound,r.responseKey,!!r.positions]),[['20:2','effect-sound:572','0:1',true],['237:3194','effect-sound:341','1:0',false]]);
 assert.deepEqual(silent,{'generic-effect-created-without-sounds':1});
 near(heard[1].position,explosion.position,1e-6,'unattached sound at the creation point');
 const rows=heard[0].positions;assert.equal(rows.length,16,'ticks 20..35 for a 0.25 s permutation');
 for(const r of rows)near(r.position,[10,1,0],1e-6,'fx_spark on the posed vehicle');
 assert.deepEqual(rows[0].key,[20,2]);assert.deepEqual(rows.at(-1).validUntil,[Infinity,Infinity]);
 // The mixer schedule: definitions keyed 'effect-sound:<tag>', the replay's film, the sounds' map.
 scene.sounds=sounds;const schedule=scene.effectSoundSchedule();
 assert.equal(schedule.schema,'halo3-effect-sound-schedule/v1');assert.equal(schedule.filmHash,'f'.repeat(64));assert.equal(schedule.mapHash,'a'.repeat(64));
 assert.deepEqual(Object.keys(schedule.sounds),['effect-sound:341','effect-sound:572']);assert.equal(schedule.records.length,2);assert.equal(scene.effectSoundSchedule(),schedule,'cached per timeline');
 // replay-audio.js compiles the schedule into positioned effect cues; equipment responses the
 // library's equipmentAudio voices are left to it.
 const A=require(path.join(web,'replay-audio.js'));
 const audioReplay={rate:{value:60},tracks:[],events:[],film:{sha256:'f'.repeat(64)},map:{sha256:'a'.repeat(64)},firstClock:0,lastClock:5000,equipment:{objects:[{datum:'dddd0004',tagIndex:7000,start:[10,0],end:[400,0],lifetime:1}]},nativeEffectSounds:schedule};
 const audioScene={schema:'halo3-audio-scene/v1',mapHash:'a'.repeat(64),sounds:{...Object.fromEntries(Object.entries(schedule.sounds).map(([k,d])=>[k,{...d,className:'ProjectileDetonation',gainDb:-13,range:[8,50],maxVoices:8,priority:7}]))},loops:{},weapons:{},projectiles:{},grenades:{},damage:{},announcements:{},emitters:[],regions:[]};
 const audioIndex={schema:'halo3-replay-audio/v2',samples:schedule.samples};
 const compiled=A.compile(audioReplay,audioScene,audioIndex,null,[]),effectCues=compiled.cues.filter(c=>c.evidence==='recorded-damage-section-response/effect-part-sound');
 assert.equal(effectCues.length,2);assert.deepEqual(compiled.stats.effectSounds.cues,2);
 const attachedCue=effectCues.find(c=>c.objectResponseSound);assert.equal(attachedCue.start,20);assert.equal(attachedCue.category,'effects');assert.equal(attachedCue.nativeSourcePositions.length,16);
 const voiced=A.compile(audioReplay,{...audioScene,equipmentAudio:{schema:'halo3-equipment-audio/v1',mapHash:'a'.repeat(64),objects:{7000:{name:'test',creation:[],loops:[],responses:{'0:1':[{sound:'effect-sound:572'}]}}}}},audioIndex,null,[]);
 assert.equal(voiced.stats.effectSounds.equipmentLibrary,1,'library equipment audio keeps its response');
}

// 6. Source contracts: the extractor exports the table and joins its effects to the definitions;
// the environment layer path stands down for the native scene; preview wires the scene.
{const mapEffects=fs.readFileSync(path.join(root,'desktop/extractor-source/MapEffects.cs'),'utf8');
 assert.match(mapEffects,/objectResponseEffects=ExportObjectResponseEffects\(effectTags\)/);
 assert.match(mapEffects,/definitions=definitions\.Values,areaScreenEffects,damageResponses,objectScreenEffects,objectResponseEffects[,}]/);
 assert.match(mapEffects,/List<object> ExportObjectResponseEffects\(SortedSet<int> effectTags\)/);
 const environment=fs.readFileSync(path.join(web,'slice/environment.js'),'utf8');assert.match(environment,/definition\.layers\.length&&!this\.nativeResponseParticles/);
 const preview=fs.readFileSync(path.join(web,'slice/preview.js'),'utf8');assert.match(preview,/nativeFootstepScene,nativeObjectResponseScene\]/);assert.match(preview,/environment\.nativeResponseParticles=!!nativeObjectResponseScene\?\.dispatch/);
 assert.match(preview,/HaloReplayAudio\?\.setEffectSounds\?\.\(responseSounds\)/);assert.match(preview,/effectLights:strictAnimation\?null:\(lights,at,order\)=>nativeObjectResponseScene\?\.lightCandidates\(lights,at,order\)/);
 // Part fields for lights and sounds, and the map's own sounds beside the scene (EffectSoundAssets.cs).
 assert.match(mapEffects,/camera=\(int\)p\.Camera,flags=\(int\)p\.Flags,radius=new\[\]\{p\.RadiusLow,p\.RadiusHigh\},offset=XYZ\(p\.Position\.ToVector3\(\)\),yaw=p\.Yaw,pitch=p\.Pitch,aScales=p\.AScales,bScales=p\.BScales/);
 const sounds=fs.readFileSync(path.join(root,'desktop/extractor-source/EffectSoundAssets.cs'),'utf8');
 assert.match(sounds,/\["gainDb"\]=playback\.GainBase\+c\.GainBounds\.Lower/);assert.match(sounds,/GetFirstPermutationIndex\(pitchRange,cache\.Platform\)/);assert.match(sounds,/new\[\]\{"sfx","english"\}/);
 const program=fs.readFileSync(path.join(root,'desktop/extractor-source/Program.cs'),'utf8');assert.match(program,/effectSounds=EffectSoundAssets\.Export\(input,output,sourceHash,warnings\)/);assert.match(program,/acoustics,effectSounds,devices/);
 assert.match(fs.readFileSync(path.join(root,'desktop/extractor-source/SceneExtractor.csproj'),'utf8'),/<Compile Include="EffectSoundAssets\.cs" \/>/);
 // A packaged extractor without the table leaves this scene idle (older scenes too): reported, not hidden.
 if(!packagedExtractor.includes(Buffer.from('objectResponseEffects')))console.log('note: the packaged extractor (assets.zip extractor/MCCSceneExtractor.dll) predates objectResponseEffects');}
console.log('object response effects: variant lifetimes and poses, creation records, locations, scene placement, lights, sounds and source contracts pass');
