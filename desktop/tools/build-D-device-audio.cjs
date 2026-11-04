'use strict';
// Adds world-device effect sounds (D-11) to the packaged audio scenes.
// Native (halo3.dll MCC retail b209d845): device_update 0x180393490 and group
// set 0x180394078 dispatch device definition references (+0x124 open, +0x134
// close, +0x144 opened, +0x154 closed, +0x164 depowered, +0x174 repowered,
// +0x188 delay) through 0x1803948FC; a 'snd!' reference plays through
// 0x180157734 as an object impulse sound at the object origin (marker NONE,
// local point (0,0,0), scale 1). Which tick dispatches is decided at runtime by
// slice/native-device-effects.js; this tool only packages the sound
// definitions/samples that those records name.
// Inputs: devices.json exports from the cache maps (DeviceAssets.cs, with the
// `effects` field), one directory per map containing devices.json. Each export
// is matched to an audio scene by sourceMapHash, never by name.
// Sound definitions/samples use the same H3EK tag + installed sfx.fsb path as
// every other library sound (halo3-sound-tags.cjs, build-equipment-audio.cjs).
// Usage: node desktop/tools/build-D-device-audio.cjs --devices <exportRoot> [--out <webDir>] [MCC_ROOT] [H3EK_ROOT]
// --out defaults to a private scratch directory; pass desktop/web to integrate.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {openArchive}=require('./asset-archive.cjs');
const T=require('./halo3-sound-tags.cjs');

const root=path.resolve(__dirname,'../..'),web=path.join(root,'desktop/web');
const args=process.argv.slice(2),flag=n=>{const i=args.indexOf(n);if(i<0)return null;const v=args[i+1];args.splice(i,2);return v;};
const devicesRoot=flag('--devices'),out=path.resolve(flag('--out')||path.join(root,'.local-smoke/fidelity-continuation/d-audio'));
if(!devicesRoot)throw Error('--devices <exportRoot> required');
const mcc=path.resolve(args[0]||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection');
const h3ek=path.resolve(args[1]||'C:/Program Files (x86)/Steam/steamapps/common/H3EK');
const work=path.join(root,'.local-smoke/device-audio'),vendor=path.join(root,'.local-smoke/announcer-audio-vendor');
fs.mkdirSync(work,{recursive:true});fs.mkdirSync(vendor,{recursive:true});
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const run=(command,a,options={})=>{const r=spawnSync(command,a,{encoding:'utf8',maxBuffer:1<<26,...options});if(r.error)throw r.error;if(r.status!==0)throw Error(`${path.basename(command)} failed\n${r.stdout}\n${r.stderr}`);return r.stdout;};

const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
let index,scenes;
try{
 for(const name of ['TagTool.dll','Newtonsoft.Json.dll','fmod.dll'])if(!fs.existsSync(path.join(vendor,name)))fs.writeFileSync(path.join(vendor,name),archive.read('extractor/'+name));
 // Start from the output directory when it already holds a patch, then desktop/web, then the archive.
 const local=p=>[out,web].map(d=>path.join(d,p)).find(f=>fs.existsSync(f));
 const read=p=>{const f=local(p);return f?fs.readFileSync(f,'utf8'):archive.read(p).toString('utf8');};
 index=JSON.parse(read('audio/index.json'));
 scenes=Object.fromEntries(Object.entries(index.maps).map(([hash,entry])=>[hash,JSON.parse(read(entry.url))]));
}finally{archive.close();}
assert.equal(index.schema,'halo3-replay-audio/v2');

const project=path.join(__dirname,'announcer-audio-exporter/announcer-audio-exporter.csproj');
run('dotnet',['build',project,'-c','Release','-p:VendorDir='+vendor,'-v','q']);
const exe=path.join(__dirname,'announcer-audio-exporter/bin/Release/net9.0-windows/announcer-audio-exporter.exe');
const bankPath=path.join(mcc,'halo3/fmod/pc/sfx.fsb');
assert.equal(sha(fs.readFileSync(bankPath)),index.bankHashes.sfx,'Installed sfx.fsb differs from the audio library bank');
const bank=T.bankRecords(bankPath+'.info');
const reader=T.createTagReader(h3ek,path.join(work,'xml'));
const classes=T.soundClasses(reader);

const deviceExports=new Map();
for(const dir of fs.readdirSync(devicesRoot)){const p=path.join(devicesRoot,dir,'devices.json');if(!fs.existsSync(p))continue;const d=JSON.parse(fs.readFileSync(p,'utf8'));
 if(d.schema!=='mcc-device-assets/v1')continue;deviceExports.set(d.sourceMapHash,d);}

const newSamples=new Map(),changed=new Set(),coverage={maps:0,devices:0,references:0,sounds:0,unsupported:{}};
for(const [hash,scene] of Object.entries(scenes)){
 const assets=deviceExports.get(hash);if(!assets)continue;coverage.maps++;
 const unsupported=(name,reason)=>{(coverage.unsupported[reason] ||= new Set()).add(name);};
 const placed=new Set([...(assets.machines||[]),...(assets.controls||[]),...(assets.terminals||[])].map(p=>String(p.tagIndex)));
 const devices={};
 for(const [key,def] of Object.entries(assets.definitions||{})){
  if(!placed.has(key))continue;
  if(def.effects===undefined){unsupported(def.tag,'devices.json lacks effect references');continue;}
  const slots={};
  for(const [slot,ref] of Object.entries(def.effects||{})){
   if(!ref)continue;coverage.references++;
   if(ref.group!=='snd!'){unsupported(def.tag+' '+slot,ref.group==='effe'?'effect reference (rendered through the effect path, not audio)':'group ignored by 0x1803948FC');continue;}
   const id=String(ref.tagIndex);
   if(scene.sounds[id]){assert.equal(scene.sounds[id].name,ref.name,'Audio scene tag index identity '+id);slots[slot]=id;continue;}
   const r=T.soundDefinition(reader,classes,bank,index.bankHashes.sfx,ref.name);
   if(r.unresolved){unsupported(ref.name,r.unresolved);continue;}
   const definition={...r.definition,variants:r.definition.variants.map(({record,...v})=>{newSamples.set(v.sample,record);return v;})};
   if(r.pitchBounds[0]===r.pitchBounds[1]&&r.pitchBounds[0]!==0)definition.pitchCents=r.pitchBounds[0];
   else if(r.pitchBounds[0]!==r.pitchBounds[1])unsupported(ref.name,'random pitch bounds are not reproduced');
   scene.sounds[id]=definition;coverage.sounds++;slots[slot]=id;
  }
  if(Object.keys(slots).length){devices[key]={name:def.tag,slots};coverage.devices++;}
 }
 scene.deviceAudio={schema:'halo3-device-audio/v1',mapHash:hash,devices,
  limitations:['Dispatch ticks come from slice/native-device-effects.js (approximate private-door continuation). Effect references are not audio.']};
 changed.add(hash);
}

fs.mkdirSync(path.join(out,'audio'),{recursive:true});
for(const [id,record] of newSamples){
 if(index.samples[id])continue;
 const wav=path.join(work,`sample-${id}.wav`),ogg=path.join(work,`sample-${id}.ogg`);
 const decoded=JSON.parse(run(exe,['--decode',bankPath,String(record.subsound),wav]).trim().split(/\r?\n/).at(-1));
 assert.equal(decoded.frames*decoded.channels*2,record.pcm16Bytes,'Decoded length differs from the bank record '+record.path);
 run('ffmpeg',['-v','error','-y','-i',wav,'-c:a','libvorbis','-q:a','5',ogg]);
 const bytes=fs.readFileSync(ogg),url=`audio/sample-${id}.ogg`;
 fs.writeFileSync(path.join(out,url),bytes);
 index.samples[id]={url,duration:decoded.frames/decoded.sampleRate,channels:decoded.channels,sampleRate:decoded.sampleRate,loopStart:record.loopStart/decoded.sampleRate,loopEnd:record.loopEnd/decoded.sampleRate,sha256:sha(bytes),source:record.path,subsong:record.subsound+1,bank:'sfx.fsb',fsbSoundHash:record.hash};
 fs.rmSync(wav);
}
for(const hash of changed)fs.writeFileSync(path.join(out,index.maps[hash].url),JSON.stringify(scenes[hash]));
fs.writeFileSync(path.join(out,'audio/index.json'),JSON.stringify(index));
const report={...coverage,unsupported:Object.fromEntries(Object.entries(coverage.unsupported).map(([k,v])=>[k,[...v].sort()]))};
fs.writeFileSync(path.join(work,'coverage.json'),JSON.stringify(report,null,1));
console.log(`Device audio: ${coverage.maps} maps, ${coverage.devices} device definitions, ${coverage.references} references, ${coverage.sounds} new sound definitions, ${newSamples.size} samples -> ${out}. Coverage: ${path.join(work,'coverage.json')}`);
