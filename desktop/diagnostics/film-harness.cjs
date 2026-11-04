'use strict';
// Offline film harness: runs the PACKAGED decoder-worker.js message handler
// (unchanged code path) against a real film + installed map in node. Only the
// transport (fetch/self) is provided here; the geometry document is a stub
// that satisfies the worker's identity check because node has no extracted
// map mesh. Nothing here alters decoded data.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),crypto=require('node:crypto');
const {openArchive}=require('../tools/asset-archive.cjs');
const ROOT=path.resolve(__dirname,'..','..');
const ARCHIVE=path.join(ROOT,'desktop','generated','assets.zip');
const MAPS='C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection/halo3/maps';
const FILMS=path.join(ROOT,'desktop','tools','fixtures','fidelity-compare','reference-films');
// The packaged worker with its idempotent packaging patches (idempotent), mirroring
// how update-web-assets.cjs patches the archive copy.
function workerSource(){
  const {patchWorkerNativeDevices}=require('../tools/worker-native-devices-patch.cjs');
  const {patchWorkerNativeFilm}=require('../tools/worker-native-film-patch.cjs');
  const a=openArchive(ARCHIVE);try{return {source:patchWorkerNativeFilm(patchWorkerNativeDevices(a.read('decoder-worker.js').toString('utf8'))),origin:'assets.zip:decoder-worker.js+worker-native-devices-patch+worker-native-film-patch'};}finally{a.close();}
}
function archiveFile(name){const a=openArchive(ARCHIVE);try{return a.read(name);}finally{a.close();}}
function filmMapId(bytes){return bytes.toString('ascii',0x2ec,0x340).split('\0')[0].split(/[\\/]/).at(-1);}
function listReferenceFilms(){
  if(!fs.existsSync(FILMS))return [];
  return fs.readdirSync(FILMS).filter(n=>n.endsWith('.mov')).map(n=>{const file=path.join(FILMS,n),fd=fs.openSync(file,'r'),b=Buffer.alloc(0x340);fs.readSync(fd,b,0,0x340,0);fs.closeSync(fd);return {file,mapId:filmMapId(b)};});
}
// Loads the worker in an isolated context. extra: code appended to expose
// internals (requireModule etc.) for focused tests.
function loadWorker(){
  const {source,origin}=workerSource();
  const files=new Map();
  const fetch=async url=>{
    const u=new URL(url);const key=decodeURIComponent(u.pathname.replace(/^\//,''));
    if(files.has(key)){const v=files.get(key);const buf=typeof v==='function'?v():v;return {ok:true,status:200,arrayBuffer:async()=>buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength),json:async()=>JSON.parse(Buffer.from(buf).toString('utf8'))};}
    if(key.startsWith('references/')){try{const b=archiveFile(key);return {ok:true,status:200,arrayBuffer:async()=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)};}catch{return {ok:false,status:404};}}
    return {ok:false,status:404};
  };
  const messages=[];
  const self={location:{href:'https://offline.invalid/decoder-worker.js',origin:'https://offline.invalid'},postMessage:m=>messages.push(m)};
  const context=vm.createContext({self,fetch,crypto:crypto.webcrypto,TextEncoder,TextDecoder,URL,console,structuredClone,setTimeout,queueMicrotask});
  vm.runInContext(source+'\n;globalThis.__A={requireModule,frameRecords,decode,decodeQueueItem,readMap,memoryFiles,knownHashes,Buffer};',context,{filename:'decoder-worker.js'});
  return {context,self,files,messages,origin,internals:context.__A};
}
// Decodes a film through the worker's own onmessage handler.
async function decodeFilm(filmFile,{mapFile}={}){
  const w=loadWorker();
  const film=fs.readFileSync(filmFile),mapId=filmMapId(film);
  const mapPath=mapFile||path.join(MAPS,mapId+'.map');
  const mapBytes=fs.readFileSync(mapPath);
  // Read map metadata through the worker's readMap so the stub mesh can name
  // the exact identity the worker will compare against.
  const B=w.internals.Buffer,mb=B.from(mapBytes);
  w.internals.knownHashes.set(mb,crypto.createHash('sha256').update(mapBytes).digest('hex'));
  w.internals.memoryFiles.set('source.map',mb);
  let meta;try{meta=w.internals.readMap('source.map');}finally{w.internals.memoryFiles.clear();}
  w.files.set('film.mov',film);w.files.set('source.map',mapBytes);
  w.files.set('geometry.json',Buffer.from(JSON.stringify({schema:'halo3-viewer-map/v2',sourceMapHash:meta.sha256,scenario:meta.scenario,positionsSpace:'halo-world',sourceToWorldBaked:true,hasGeometry:true,vertexCount:3,triangleCount:1,stub:'test-A harness'})));
  await w.self.onmessage({data:{id:1,filmUrl:'https://offline.invalid/film.mov',mapUrl:'https://offline.invalid/source.map',geometryUrl:'https://offline.invalid/geometry.json',filmName:path.basename(filmFile)}});
  const done=w.messages.find(m=>m.done),error=w.messages.find(m=>m.error);
  return {mapId,meta,replay:done?.replay??null,error:error?.error??null,worker:w,filmSha256:crypto.createHash('sha256').update(film).digest('hex')};
}
module.exports={loadWorker,decodeFilm,listReferenceFilms,filmMapId,archiveFile,ROOT,MAPS,FILMS};
if(require.main===module)(async()=>{
  for(const f of listReferenceFilms()){
    const t=Date.now();const r=await decodeFilm(f.file);
    const rp=r.replay;
    console.log(JSON.stringify({film:path.basename(f.file).slice(0,12),map:f.mapId,ms:Date.now()-t,error:r.error,bsps:r.meta.bsps.length,
      updates:rp?.nativeFilmInputs?.updates.length,records:rp?.nativeFilmInputs?.records.length,unresolved:rp?.nativeFilmInputs?.unresolved.length,keys:rp?Object.keys(rp).length:0}));
  }
})().catch(e=>{console.error(e);process.exit(1);});
