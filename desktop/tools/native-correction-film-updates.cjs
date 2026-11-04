'use strict';
// Extracts the replicated-correction inputs for one recorded corpse from a film:
// every explicit object update of the corpse (joined by its exact [clock, order]
// key from the worker's position/orientation/motion/spin rows) and the retained
// ragdoll-reason writes. See "Replicated correction inputs" in
// docs/death-airborne-handoff-trace-2026-10-23.md.
//
// node desktop/tools/native-correction-film-updates.cjs --worker <decoder-worker.js> --film <film.mov>
//   (--datum e9e90076 | --name Bestfrmn) --death-clock 955 --output corrections.json [--map construct.map]
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const {archiveFile,filmMapId,MAPS}=require('../diagnostics/film-harness.cjs');
const arg=name=>{const i=process.argv.indexOf(name);return i<0?null:process.argv[i+1];};
const required=name=>{const value=arg(name);if(!value)throw Error('Required argument: '+name);return value;};
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];

async function decode(workerPath,filmPath,mapArg){
 const source=fs.readFileSync(workerPath,'utf8'),files=new Map(),messages=[];
 const fetch=async url=>{const key=decodeURIComponent(new URL(url).pathname.replace(/^\//,''));let b=files.get(key);if(!b&&key.startsWith('references/')){try{b=archiveFile(key);}catch{}}
  if(!b)return {ok:false,status:404};return {ok:true,status:200,arrayBuffer:async()=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),json:async()=>JSON.parse(b.toString('utf8'))};};
 const self={location:{href:'https://offline.invalid/decoder-worker.js',origin:'https://offline.invalid'},postMessage:m=>messages.push(m)};
 const context=vm.createContext({self,fetch,crypto:crypto.webcrypto,TextEncoder,TextDecoder,URL,console,structuredClone,setTimeout,queueMicrotask});
 vm.runInContext(source+'\n;globalThis.__test={readMap,memoryFiles,knownHashes,Buffer};',context,{filename:workerPath});const w=context.__test;
 const film=fs.readFileSync(filmPath),mapPath=mapArg||path.join(MAPS,filmMapId(film)+'.map'),mapBytes=fs.readFileSync(mapPath),mb=w.Buffer.from(mapBytes);
 w.knownHashes.set(mb,hash(mapBytes));w.memoryFiles.set('source.map',mb);const meta=w.readMap('source.map');w.memoryFiles.clear();
 files.set('film.mov',film);files.set('source.map',mapBytes);files.set('geometry.json',Buffer.from(JSON.stringify({schema:'halo3-viewer-map/v2',sourceMapHash:meta.sha256,scenario:meta.scenario,positionsSpace:'halo-world',sourceToWorldBaked:true,hasGeometry:true,vertexCount:3,triangleCount:1})));
 await self.onmessage({data:{id:1,filmUrl:'https://offline.invalid/film.mov',mapUrl:'https://offline.invalid/source.map',geometryUrl:'https://offline.invalid/geometry.json',filmName:path.basename(filmPath)}});
 const error=messages.find(m=>m.error),done=messages.find(m=>m.done);if(error||!done)throw Error(JSON.stringify(error||messages).slice(0,2000));
 return {replay:done.replay,workerSha256:hash(source),filmSha256:hash(film),mapSha256:meta.sha256,film};
}

// The flmh chunk (FilmMetadata.cs) holds the recording's game options at +0x120:
// +0 game mode, +1 game simulation (H3EK 14036D750 writes globals +0x11), and the
// multiplayer variant at +0x15F8 whose first dword is the engine type (retail
// 101144 / 14B068). The film-start path (H3EK 1402422B2) copies these options and
// replaces only the playback word +0x150, so playback keeps the recorded type.
function filmGameOptions(film){
 for(let offset=0,chunks=0;chunks<64&&offset+12<=film.length;chunks++){
  const tag=film.toString('ascii',offset,offset+4),size=tag==='flmd'?film.readUInt32LE(offset+4):film.readUInt32BE(offset+4);
  if(tag==='flmh'){const o=offset+0x120;
   // Machines/players as H3EK 1403685B0 applies them to players globals:
   // valid mask +0xD70, identifiers +0xD74 (6 bytes each), local exists +0xDDA,
   // local identifier +0xDDB (-> 14034ADA0 writes globals +0x72/+0x76, read by
   // E3538). Players at +0x1F0 stride 0xB8: valid +0, machine identifier +8,
   // UTF-16 name +0x18.
   const id=p=>film.subarray(p,p+6).toString('hex'),players=[];
   for(let i=0;i<16;i++){const p=o+0x1F0+i*0xB8;if(!film.readUInt32LE(p))continue;players.push({index:i,name:film.toString('utf16le',p+0x18,p+0x38).replace(/\0.*$/s,''),machineIdentifier:id(p+8)});}
   return {gameMode:film[o],gameSimulation:film[o+1],gameEngine:film.readUInt32LE(o+0x15F8),machineValidMask:film.readUInt32LE(o+0xD70),
    localMachineExists:film[o+0xDDA]!==0,localMachineIdentifier:id(o+0xDDB),players,
    source:'flmh+0x120 game options (mode +0, simulation +1, variant engine +0x15F8, machines +0xD70..+0xDE0, players +0x1F0)'};}
  if(tag==='_eof'||size<12)break;offset+=size;
 }
 throw Error('Film header game options not found');
}

(async()=>{
 const workerPath=path.resolve(required('--worker')),filmPath=path.resolve(required('--film')),output=path.resolve(required('--output'));
 if(process.argv.includes('--list-deaths')){const {replay}=await decode(path.resolve(required('--worker')),path.resolve(required('--film')),arg('--map'));console.log(JSON.stringify(replay.tracks.filter(t=>t.startReason!=='creation'&&replay.tracks.some(l=>l!==t&&l.datum===t.datum&&l.end&&l.end[0]===t.start[0])).map(t=>[t.name,t.start[0],t.id])));return;}
 if(process.argv.includes('--dump-map-variant')){const {replay}=await decode(path.resolve(required('--worker')),path.resolve(required('--film')),arg('--map'));const mv=replay.mapVariant;const objs=mv?.scene?.objects||[];const all=[...objs,...(mv?.scene?.retainedDefaults||[]),...(mv?.objects||[])];console.log(JSON.stringify({status:mv?.status,sceneObjects:objs.length,retainedDefaults:(mv?.scene?.retainedDefaults||[]).length,variantObjects:(mv?.objects||[]).length,typed:all.map(o=>[o.tagPath??o.tagIndex,o.properties?.type??o.multiplayer?.type??null,o.properties?.sharedStorage??null])}));return;}
 const deathClock=Number(required('--death-clock'));
 const {replay,workerSha256,filmSha256,mapSha256,film}=await decode(workerPath,filmPath,arg('--map'));
 const datum=arg('--datum')??replay.tracks.find(t=>t.name===arg('--name')&&t.start?.[0]===deathClock&&t.startReason!=='creation')?.datum;
 const gate=await import(require('node:url').pathToFileURL(path.join(__dirname,'../web/slice/corpse-ragdoll-gate.js')).href);
 const inputs=gate.corpseCorrectionInputs(replay,datum,deathClock,filmGameOptions(film));if(!inputs)throw Error('Corpse track not found');
 const result={schema:'halo3-native-correction-inputs/v1',source:{worker:{path:workerPath,sha256:workerSha256},film:{path:filmPath,sha256:filmSha256},mapSha256},...inputs,teleporters:gate.corpseTeleporters(replay)};
 fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(result));
 console.log(JSON.stringify({output,name:inputs.name,gameOptions:inputs.gameOptions,reasonWrites:inputs.reasonWrites,updates:inputs.updates.length,first:inputs.updates.slice(0,3)},null,1));
})().catch(error=>{console.error(error);process.exitCode=1;});
