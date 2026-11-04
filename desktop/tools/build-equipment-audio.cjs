'use strict';
// Adds deployed-equipment audio to the packaged audio scenes.
// Native (halo3_tag_test.exe, H3EK build, unless marked dll = MCC halo3.dll):
// - object_attachments_create 140A38FF6: lsnd attachments start at object
//   creation (140461DD0); effe attachments without a scale function exist
//   from creation (140A39280). Attached loops play while their primary scale
//   function is active (14046B16A -> 140A42C70; inactive -> state 3).
// - Object creation effect: object_new (140A4647A..140A47333) creates the
//   definition's "creation effect" (object +0x7C) at 140A4713A -> 140455260
//   right after the attachments, at the object origin (140A43550).
// - Scale function lookup 140A42C90: 'one' (0x24C) = 1 active, 'zero'
//   (0x24D) = 0 inactive; then the type-chain builtins 140A80E50 (object
//   140A3DB60, equipment 140A7FB70 = dll 0x180383D38) win over tag functions;
//   then the tag's functions (+0xAC, 0x2C each) via 140A421E0. Builtins
//   report active = value > 0 (140A3E2B9, 140A7FC48).
//   * equipment 'age' (0x21F): clamp(seconds since +0x170 / 5).
//   * equipment 'death' (0x220): needs the proximity-mine block (kind 3,
//     eqip +0x1C8, 0x30 each); 1 - max(0, self destruct (+0x24) - seconds
//     since activation +0x174) / 5, clamped (dll 0x180383DD7..83E13).
//   * Tag function, periodic (type 3, 140A42283): active = import active;
//     'one' is always active. Flag 4 = always active (140A423B2).
// - The scale value reaches a sound only through its function gain bounds and
//   pitch/skip modifiers, so a varying scale is admitted only when all three
//   are flat for every track sound.
// - Track start 1405193B1: with "fade in at start" the 'in' sound starts as a
//   one-shot (1405174E0, mode 0) in the same update as the loop, which fades in
//   from -64 dB, mode 1 (140519AFC, 140319530). Without it the track holds
//   the 'in' handle and starts the loop only after it (1405199C6..199E7);
//   that handoff is untraced, so such tracks stay unsupported. Track gain
//   (+0x8) is stored on every track sound (1405176CE).
// - Object deletion 140A40FC0 frees attached loops (140461ED0); the stop path
//   140519BF7 fades "fade out at stop" tracks, mode 2, over the fade-out.
// - Placement 140A7FEE0 marks charge-less equipment active at creation without
//   equipment_activate, so the deployed object's "activate sound" never plays.
// - damage_section_response: the authoritative path emits the simulation
//   event 1401A86B0 with type 1 when a delayed response starts (delay effect
//   +0x70 at marker +0x74, 140A70EC2..70F1D) and type 0 when the response is
//   applied (140A710B0 -> 140A71152). Playback 140298D60 -> 140A71D70 replays
//   type 1 as the delay effect and type 0 through 140A710B0 with a zeroed
//   damage record: custom response behavior and the delay are decided by the
//   recording, not re-evaluated. 140A710B0 creates the generic transition
//   effect (+0x1C, "skip sounds on generic effect" = flag bit 27) and the
//   specific one (+0x2C).
// - Special effect locations ("up", "forward", ...) share the effect origin
//   (140450960); location 0 of an attachment effect is its marker origin.
// Usage: node desktop/tools/build-equipment-audio.cjs [MCC_ROOT] [H3EK_ROOT]
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {openArchive}=require('./asset-archive.cjs');
const T=require('./halo3-sound-tags.cjs');

const root=path.resolve(__dirname,'../..'),web=path.join(root,'desktop/web');
const mcc=path.resolve(process.argv[2]||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection');
const h3ek=path.resolve(process.argv[3]||'C:/Program Files (x86)/Steam/steamapps/common/H3EK');
const work=path.join(root,'.local-smoke/equipment-audio'),vendor=path.join(root,'.local-smoke/announcer-audio-vendor');
fs.mkdirSync(work,{recursive:true});fs.mkdirSync(vendor,{recursive:true});
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const run=(command,args,options={})=>{const r=spawnSync(command,args,{encoding:'utf8',maxBuffer:1<<26,...options});if(r.error)throw r.error;if(r.status!==0)throw Error(`${path.basename(command)} failed\n${r.stdout}\n${r.stderr}`);return r.stdout;};

const archivePath=path.join(root,'desktop/generated/assets.zip');
// Scenes are shared with other builders: read the current local copy (or the
// packaged one) both now and again right before writing.
function readLocal(p){
 if(fs.existsSync(path.join(web,p)))return fs.readFileSync(path.join(web,p),'utf8');
 const archive=openArchive(archivePath);try{return archive.read(p).toString('utf8');}finally{archive.close();}
}
{
 const archive=openArchive(archivePath);
 try{for(const name of ['TagTool.dll','Newtonsoft.Json.dll','fmod.dll'])if(!fs.existsSync(path.join(vendor,name)))fs.writeFileSync(path.join(vendor,name),archive.read('extractor/'+name));}finally{archive.close();}
}
const index=JSON.parse(readLocal('audio/index.json'));
const scenes=Object.fromEntries(Object.entries(index.maps).map(([hash,entry])=>[hash,JSON.parse(readLocal(entry.url))]));
assert.equal(index.schema,'halo3-replay-audio/v2');

const project=path.join(__dirname,'announcer-audio-exporter/announcer-audio-exporter.csproj');
run('dotnet',['build',project,'-c','Release','-p:VendorDir='+vendor,'-v','q']);
const exe=path.join(__dirname,'announcer-audio-exporter/bin/Release/net9.0-windows/announcer-audio-exporter.exe');
const maps=fs.readdirSync(path.join(mcc,'halo3/maps')).filter(n=>n.endsWith('.map')).map(n=>path.join(mcc,'halo3/maps',n));
const tagIndexPath=path.join(work,'tag-index.json'),functionsPath=path.join(work,'functions.json');
run(exe,['--tag-index',tagIndexPath,'eqip,snd!,lsnd,effe','--',...maps]);
run(exe,['--object-functions',functionsPath,...maps]);
const tagIndex=new Map(JSON.parse(fs.readFileSync(tagIndexPath,'utf8')).maps.map(m=>[m.sha256,m.tags]));
const functions=new Map(JSON.parse(fs.readFileSync(functionsPath,'utf8')).maps.map(m=>[m.sha256,new Map(m.tags.map(t=>[t.index,t.functions]))]));
// Cache animations per map (build-equipment-presentation.cjs), keyed by source map hash.
const presentationDir=path.join(web,'slice/assets'),presentations=new Map();
for(const n of fs.existsSync(presentationDir)?fs.readdirSync(presentationDir):[])if(/^equipment-presentation-[0-9a-f]+\.json$/.test(n)){const p=JSON.parse(fs.readFileSync(path.join(presentationDir,n),'utf8'));presentations.set(p.sourceMapHash,p);}

const bankPath=path.join(mcc,'halo3/fmod/pc/sfx.fsb');
assert.equal(sha(fs.readFileSync(bankPath)),index.bankHashes.sfx,'Installed sfx.fsb differs from the audio library bank');
const bank=T.bankRecords(bankPath+'.info');
const reader=T.createTagReader(h3ek,path.join(work,'xml'));
const classes=T.soundClasses(reader);
const index0=v=>Number(String(v).split(',').at(-1));
const f32=Math.fround,SECONDS_PER_TICK=f32(1/60);

// Equipment builtin 'death' (dll 0x180383D38): first tick n (game ticks since
// activation) with value > 0, in float32 as the engine computes it.
function deathValue(selfDestruct,n){const elapsed=f32(f32(n)*SECONDS_PER_TICK),rest=Math.max(f32(selfDestruct-elapsed),0);return f32(1-f32(rest/5));}
function firstDeathTick(selfDestruct){for(let n=0;n<=Math.ceil(selfDestruct*60)+1;n++)if(deathValue(selfDestruct,n)>0)return n;return null;}
// Proximity-mine self destruct 140A806E4: detonates when elapsed > self destruct time.
function detonationTick(selfDestruct){for(let n=0;n<=Math.ceil(selfDestruct*60)+2;n++)if(f32(f32(n)*SECONDS_PER_TICK)>selfDestruct)return n;return null;}
// Record offset = engine tick - 1: every recorded tripmine self destruct
// (detonationTick(90) = 5400) arrives 5399 ticks after its creation record.
const RECORD_TICK_OFFSET=1;

const OBJECT_BUILTINS={
 alive:'object builtin alive needs the dead flag (+0x110 bit 2), not replicated for equipment',
 body_vitality:'object builtin body_vitality (+0xF4) is not replicated for equipment',
 shield_vitality:'object builtin shield_vitality is not replicated for equipment',
 shield_depleted:'object builtin shield_depleted needs shield vitality (+0xF0/+0xF8), not replicated for equipment',
 phantom_power:'object builtin phantom_power (+0xAE/255) ramps with physics phantom contacts (140483D01..83DC6), not in the film'};

// Gate for an attachment scale function. Returns {startTicks, varying} or a
// string reason; {never:true} for a gate that can never become active.
function scaleGate(eqipFunctions,name,equipment){
 if(!name)return {startTicks:0,varying:false};
 if(name==='one')return {startTicks:0,varying:false};
 if(name==='zero')return {never:true};
 if(name==='age')return {startTicks:0,varying:true,source:'equipment builtin age'};
 if(name==='death'){
  const mine=(equipment.blocks['proximity mine']||[])[0];
  if(!mine)return {never:true};
  const selfDestruct=T.real(mine.fields['self destruct time']),n=firstDeathTick(selfDestruct);
  if(n===null)return {never:true};
  return {startTicks:Math.max(0,n-RECORD_TICK_OFFSET),varying:true,source:`equipment builtin death (self destruct ${selfDestruct} s, engine tick ${n})`,detonationRecordOffset:detonationTick(selfDestruct)-RECORD_TICK_OFFSET};
 }
 if(OBJECT_BUILTINS[name])return OBJECT_BUILTINS[name];
 const f=(eqipFunctions||[]).find(f=>f.ExportName===name);
 if(!f)return `scale function ${name} is not an object function`;
 const data=Buffer.from(f.DefaultFunction||'','hex'),type=data[0];
 if(f.TurnOffWith!=='invalid'||f.ScaleBy!=='invalid'||f.MinimumValue!==0)return `scale function ${name} has unsupported modifiers`;
 // Periodic (type 3): active = import active; 'one' is always active (flag 4 or not).
 if(type===3){
  if(f.ImportName==='one'||(f.Flags&4))return {startTicks:0,varying:true,source:`periodic function ${name} of ${f.ImportName}`};
  return `scale function ${name} is periodic of ${f.ImportName}`;
 }
 if(data.length<12||type!==1)return `scale function ${name} is not a constant`;
 if((f.Flags&~(8|16))!==0)return `scale function ${name} has unsupported modifiers`;
 return data.readFloatLE(4)>0&&data.readFloatLE(8)>0?{startTicks:0,varying:false}:{never:true};
}

// A varying scale must not change any sound of the attachment.
function scaleIndependent(scene,soundIds){
 for(const id of soundIds){
  const d=scene.sounds[id],x=reader.xml(d.name,'sound');
  const [g0,g1]=d.functionGainBoundsDb||[NaN,NaN];if(g0!==g1)return `sound ${d.name} gain depends on scale`;
  if(T.pair(x.fields['pitch modifier']).some(v=>v!==0))return `sound ${d.name} pitch depends on scale`;
  if(T.pair(x.fields['skip fraction modifier']).some(v=>v!==0))return `sound ${d.name} skip fraction depends on scale`;
 }
 return null;
}

// Sound parts of a one-shot effect at location 0, with event-start delays.
// Event timing mirrors MapEffects.ReadEffect (parallel flag 2, skipped flag 1).
function effectSounds(effectPath){
 const e=reader.xml(effectPath,'effect');if(!e)return {unsupported:'missing effect tag '+effectPath};
 if(index0(e.fields['loop start event'])!==-1)return {unsupported:'looping effect '+effectPath};
 const parallel=(Number(e.fields.flags)&2)!==0,sounds=[],unsupported=[];let start=0;
 for(const ev of e.blocks.events||[]){
  const [dl,dh]=T.pair(ev.fields['delay bounds']),[ul,uh]=T.pair(ev.fields['duration bounds']);
  if(parallel)start=0;
  const parts=(ev.blocks.parts||[]).map(p=>({p,ref:T.reference(p.fields.type)})).filter(x=>x.ref&&['snd!','effe'].includes(x.ref.group));
  if(parts.length&&(dl!==dh||ul!==uh||Number(ev.fields['skip fraction'])!==0)){unsupported.push('random event timing '+effectPath);start+=(dl+dh)/2+(ul+uh)/2;continue;}
  start+=dl;
  if((Number(ev.fields.flags)&1)!==0){start+=ul;continue;}
  for(const {p,ref} of parts){
   if(ref.group==='effe'){unsupported.push('nested effect '+ref.path);continue;}
   if(p.fields['create in']!=='any environment'||Number(p.fields.flags)!==0||index0(p.fields.location)!==0){unsupported.push('restricted sound part '+ref.path);continue;}
   sounds.push({path:ref.path,delay:start});
  }
  start+=ul;
 }
 return {sounds,unsupported};
}

function loopDefinition(loopPath){
 const l=reader.xml(loopPath,'sound_looping');if(!l)return {unsupported:'missing looping sound '+loopPath};
 const tracks=[],partial=[];
 if((l.blocks['detail sounds']||[]).length)partial.push('looping sound details not reproduced (placement 1405163A0, global sound seed) '+loopPath);
 for(const t of l.blocks.tracks||[]){
  const flags=Number(t.fields.flags);
  if(flags&~3)return {unsupported:'track flags '+flags+' '+loopPath};
  for(const k of ['alt loop','alt out','alt trans in','alt trans out'])if(T.reference(t.fields[k]))return {unsupported:`track ${k} sound ${loopPath}`};
  const loop=T.reference(t.fields.loop);if(!loop)return {unsupported:'track without loop '+loopPath};
  const intro=T.reference(t.fields.in);
  if(intro&&!(flags&1))return {unsupported:`track in sound without fade in at start (in -> loop handoff untraced) ${loopPath}`};
  if(T.reference(t.fields.out))partial.push('track out sound at stop not reproduced (140519B40 path untraced) '+loopPath);
  tracks.push({path:loop.path,intro:intro?.path??null,gainDb:T.real(t.fields.gain),fadeIn:T.real(t.fields['fade in duration']),fadeOut:T.real(t.fields['fade out duration']),flags:[flags&1?'FadeInAtStart':null,flags&2?'FadeOutAtStop':null].filter(Boolean).join(', ')});
 }
 return {tracks,partial};
}

function renderModel(modelTag){const rm=T.reference(modelTag?.fields['render model']);return rm&&reader.xml(rm.path,'render_model');}
function responseMarkerAtOrigin(modelTag,marker){
 if(!marker)return true;
 const group=(renderModel(modelTag)?.blocks['marker groups']||[]).find(g=>g.fields.name===marker);
 return !!group&&(group.blocks.markers||[]).every(m=>Number(m.fields['node index'])===0&&T.pair(m.fields.translation).every(v=>v===0));
}
// Attachment marker on the root node: offset in object space when node 0 is
// at its identity default pose and no cache animation of the object touches it.
function rootMarkerOffset(modelTag,marker,objectName,presentation){
 const r=renderModel(modelTag);if(!r)return 'missing render model';
 const group=(r.blocks['marker groups']||[]).find(g=>g.fields.name===marker),markers=group?.blocks.markers||[];
 if(markers.length!==1)return `attachment marker ${marker} has ${markers.length} instances`;
 const m=markers[0];if(Number(m.fields['node index'])!==0)return `attachment marker ${marker} is not on node 0`;
 const node=(r.blocks.nodes||[])[0];
 if(!node||T.pair(node.fields['default translation']).some(v=>v!==0)||T.pair(node.fields['default rotation']).some((v,i)=>Math.abs(v)!==(i===3?1:0)))return `attachment marker ${marker}: node 0 default pose is not identity`;
 const def=presentation?.definitions?.[objectName];if(!def)return `attachment marker ${marker}: no cache animation export for ${objectName}`;
 for(const res of Object.values(def.animation?.resources||{}))for(const k of ['staticFlags','animatedFlags'])for(const c of ['rotation','translation','scale'])if(res[k]?.[c]?.[0])return `attachment marker ${marker}: animation ${res.name} moves node 0`;
 if(def.animation&&def.animation.nodes?.[0]?.index!==0)return `attachment marker ${marker}: animation node 0 mismatch`;
 return T.pair(m.fields.translation);
}

const newSamples=new Map(),coverage={maps:0,objects:0,sounds:0,unsupported:{},partial:{},inactive:{}};
const added=new Map();// hash -> {sounds:Set, loops:Set}
for(const [hash,scene] of Object.entries(scenes)){
 const tags=tagIndex.get(hash);if(!tags)continue;coverage.maps++;
 const mine={sounds:new Set(),loops:new Set()};added.set(hash,mine);
 const byName=new Map(tags.map(t=>[t.group+':'+t.name,t.index])),mapFunctions=functions.get(hash),presentation=presentations.get(hash);
 const note=(bucket,name,reason)=>{(coverage[bucket][reason] ||= new Set()).add(name);};
 const unsupported=(name,reason)=>note('unsupported',name,reason);
 function sound(soundPath){
  const id=byName.get('snd!:'+soundPath);if(id===undefined)return null;
  const key=String(id);
  if(scene.sounds[key]){assert.equal(scene.sounds[key].name,soundPath);return key;}
  const r=T.soundDefinition(reader,classes,bank,index.bankHashes.sfx,soundPath);
  if(r.unresolved){unsupported(soundPath,r.unresolved);return null;}
  const definition={...r.definition,variants:r.definition.variants.map(({record,...v})=>{newSamples.set(v.sample,record);return v;})};
  // Fixed authored pitch (random pitch bounds with equal ends), in cents.
  if(r.pitchBounds[0]===r.pitchBounds[1]&&r.pitchBounds[0]!==0)definition.pitchCents=r.pitchBounds[0];
  else if(r.pitchBounds[0]!==r.pitchBounds[1])unsupported(soundPath,'random pitch bounds are not reproduced');
  scene.sounds[key]=definition;mine.sounds.add(key);coverage.sounds++;return key;
 }
 const effectList=(name,effectPath,extra={})=>{const out=[];const e=effectSounds(effectPath);if(typeof e.unsupported==='string'){unsupported(name,e.unsupported);return out;}for(const u of e.unsupported)unsupported(name,u);for(const s of e.sounds){const id=sound(s.path);if(id)out.push({sound:id,delay:s.delay,...extra});}return out;};
 const objects={};
 for(const t of tags.filter(t=>t.group==='eqip'&&/^objects\\equipment\\/.test(t.name))){
  const x=reader.xml(t.name,'equipment');if(!x)continue;
  const o={name:t.name,creation:[],loops:[],loopOptions:{},responses:{},delayResponses:{}},eqipFunctions=mapFunctions?.get(t.index);
  const model=T.reference(x.fields.model),hlmt=model&&reader.xml(model.path,'model');
  // Object creation effect (140A4713A), at the object origin.
  const creationEffect=T.reference(x.fields['creation effect']);
  if(creationEffect)o.creation.push(...effectList(t.name,creationEffect.path,{source:'creation-effect'}));
  for(const a of x.blocks.attachments||[]){
   const ref=T.reference(a.fields.type);if(!ref||!['effe','lsnd'].includes(ref.group))continue;
   const label=t.name+' '+ref.path;
   const gates=[a.fields['primary scale'],a.fields['secondary scale']].map(n=>scaleGate(eqipFunctions,n,x));
   const bad=gates.find(g=>typeof g==='string');if(bad){unsupported(label,bad);continue;}
   if(gates.some(g=>g.never)){note('inactive',label,'scale function is never active');continue;}
   const gate={startTicks:Math.max(...gates.map(g=>g.startTicks)),varying:gates.some(g=>g.varying),source:gates.map(g=>g.source).filter(Boolean).join('; ')||undefined,detonationRecordOffset:gates.find(g=>g.detonationRecordOffset!==undefined)?.detonationRecordOffset};
   let marker=null;
   if(a.fields.marker){const m=rootMarkerOffset(hlmt,a.fields.marker,t.name,presentation);if(typeof m==='string'){unsupported(label,m);continue;}marker=m;}
   if(ref.group==='effe'){
    if(gate.varying||gate.startTicks){unsupported(label,'scaled attachment effect');continue;}
    o.creation.push(...effectList(t.name,ref.path,marker?{marker}:{}));
   }else{
    const id=byName.get('lsnd:'+ref.path),l=loopDefinition(ref.path);
    if(id===undefined)continue;if(l.unsupported){unsupported(t.name,l.unsupported);continue;}
    const tracks=l.tracks.map(k=>({sound:sound(k.path),intro:null,outro:null,alternate:null,gainDb:k.gainDb,fadeIn:k.fadeIn,fadeOut:k.fadeOut,flags:k.flags,introPath:k.intro}));
    if(tracks.some(k=>!k.sound)){unsupported(t.name,'unresolved loop track sound '+ref.path);continue;}
    const intros=tracks.map(k=>k.introPath?sound(k.introPath):null);
    if(tracks.some((k,i)=>k.introPath&&!intros[i])){unsupported(t.name,'unresolved loop in sound '+ref.path);continue;}
    if(gate.varying){const why=scaleIndependent(scene,[...tracks.map(k=>k.sound),...intros.filter(Boolean)]);if(why){unsupported(label,why);continue;}}
    for(const p of l.partial)note('partial',t.name,p);
    const loop={name:ref.path,range:scene.sounds[tracks[0].sound].range.slice(),tracks:tracks.map(({introPath,...k})=>k),details:[]};
    if(scene.loops[id])assert.equal(scene.loops[id].name,ref.path);else{scene.loops[id]=loop;mine.loops.add(String(id));}
    const k=o.loops.push(String(id))-1,options={};
    if(gate.startTicks)options.startTicks=gate.startTicks;
    if(marker)options.marker=marker;
    if(gate.source)options.gate=gate.source;
    if(gate.detonationRecordOffset!==undefined)options.detonationRecordOffset=gate.detonationRecordOffset;
    if(Object.keys(options).length)o.loopOptions[k]=options;
    // 'in' one-shots of fade-in-at-start tracks start with the loop (1405193FF).
    for(const [i,intro] of intros.entries())if(intro)o.creation.push({sound:intro,delay:(gate.startTicks||0)/60,gainDb:tracks[i].gainDb,source:'loop-in:'+ref.path,...(marker?{marker}:{})});
   }
  }
  for(const k of ['activate sound','activate effect','deactivate sound'])if(T.reference(x.fields[k]))unsupported(t.name,'held-equipment '+k+' needs an equipment_activate input (no film event in 25 films)');
  for(const [s,section] of (hlmt?.blocks['new damage info']?.[0]?.blocks['damage sections']||[]).entries())for(const [r,response] of (section.blocks['instant responses']||[]).entries()){
   const f=response.fields,flags=Number(f.flags),generic=T.reference(f['transition effect (generic)']),specific=T.reference(f['transition effect (specific)']),delay=T.reference(f['delay effect']);
   if(T.real(f['skip fraction'])!==0){unsupported(t.name,'damage response skip fraction');continue;}
   if(delay){
    if(!responseMarkerAtOrigin(hlmt,f['delay effect marker name']))unsupported(t.name,'delay effect marker offset '+f['delay effect marker name']);
    else{const list=effectList(t.name,delay.path);if(list.length)o.delayResponses[`${s}:${r}`]=list;}
   }
   const effects=[specific,(flags&(1<<27))?null:generic].filter(Boolean);if(!effects.length)continue;
   if(!(flags&(1<<27))&&(flags&(1<<29))){unsupported(t.name,'generic transition sound depends on damage data');continue;}
   if(!responseMarkerAtOrigin(hlmt,f['effect marker name'])){unsupported(t.name,'transition effect marker offset '+f['effect marker name']);continue;}
   const list=effects.flatMap(e=>effectList(t.name,e.path));
   if(list.length)o.responses[`${s}:${r}`]=list;
  }
  if(!Object.keys(o.loopOptions).length)delete o.loopOptions;
  if(!Object.keys(o.delayResponses).length)delete o.delayResponses;
  if(o.creation.length||o.loops.length||Object.keys(o.responses).length||o.delayResponses){objects[t.index]=o;coverage.objects++;}
 }
 scene.equipmentAudio={schema:'halo3-equipment-audio/v1',mapHash:hash,objects,
  limitations:['Held-equipment activate/deactivate sounds, track in sounds without fade-in-at-start, track out sounds, loop detail sounds, physics/vitality-driven scale functions, nested effects and random event timing are not reproduced.','Root-node attachment markers are offset by the recorded object orientation; object scale records are not applied.']};
}

// Decode new samples from the installed bank with the library encoder settings.
fs.mkdirSync(path.join(web,'audio'),{recursive:true});
const newIndexSamples={};
for(const [id,record] of newSamples){
 if(index.samples[id])continue;
 const wav=path.join(work,`sample-${id}.wav`),ogg=path.join(work,`sample-${id}.ogg`);
 const decoded=JSON.parse(run(exe,['--decode',bankPath,String(record.subsound),wav]).trim().split(/\r?\n/).at(-1));
 assert.equal(decoded.frames*decoded.channels*2,record.pcm16Bytes,'Decoded length differs from the bank record '+record.path);
 run('ffmpeg',['-v','error','-y','-i',wav,'-c:a','libvorbis','-q:a','5',ogg]);
 const bytes=fs.readFileSync(ogg),url=`audio/sample-${id}.ogg`;
 fs.writeFileSync(path.join(web,url),bytes);
 // Loop points are the bank record's PCM frames (as in every library sample).
 newIndexSamples[id]={url,duration:decoded.frames/decoded.sampleRate,channels:decoded.channels,sampleRate:decoded.sampleRate,loopStart:record.loopStart/decoded.sampleRate,loopEnd:record.loopEnd/decoded.sampleRate,sha256:sha(bytes),source:record.path,subsong:record.subsound+1,bank:'sfx.fsb',fsbSoundHash:record.hash};
 fs.rmSync(wav);
}
// Merge into the current files (another builder may have written meanwhile):
// only equipmentAudio and the sound/loop/sample keys this run added change.
for(const [hash,scene] of Object.entries(scenes)){
 if(!scene.equipmentAudio)continue;
 const url=index.maps[hash].url,fresh=JSON.parse(readLocal(url)),mine=added.get(hash);
 for(const k of mine.sounds)if(!fresh.sounds[k])fresh.sounds[k]=scene.sounds[k];
 for(const k of mine.loops)if(!fresh.loops[k])fresh.loops[k]=scene.loops[k];
 fresh.equipmentAudio=scene.equipmentAudio;
 fs.writeFileSync(path.join(web,url),JSON.stringify(fresh));
}
const freshIndex=JSON.parse(readLocal('audio/index.json'));
for(const [id,s] of Object.entries(newIndexSamples))if(!freshIndex.samples[id])freshIndex.samples[id]=s;
fs.writeFileSync(path.join(web,'audio/index.json'),JSON.stringify(freshIndex));
const sorted=bucket=>Object.fromEntries(Object.entries(coverage[bucket]).map(([k,v])=>[k,[...v].sort()]));
const report={maps:coverage.maps,objects:coverage.objects,sounds:coverage.sounds,unsupported:sorted('unsupported'),partial:sorted('partial'),inactive:sorted('inactive')};
fs.writeFileSync(path.join(work,'coverage.json'),JSON.stringify(report,null,1));
console.log(`Equipment audio: ${coverage.maps} maps, ${coverage.objects} equipment objects, ${coverage.sounds} new sound definitions, ${Object.keys(newIndexSamples).length} samples. Coverage: ${path.join(work,'coverage.json')}`);
