// Replays the death-camera samples of an app run report through the native observer collision
// (desktop/web/slice/native-observer-collision.js) on the map's prepared collision surfaces and
// checks the in-app camera positions are reproduced. Inputs are death.collision.input (#14
// diagnostics); older reports without them are checked only where the collision found nothing
// (focus = position + forward*distance). Offline, no app launch.
// Usage: node desktop/tools/check-death-camera-run.mjs <report.json> <map name, e.g. guardian>
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {pathToFileURL,fileURLToPath} from 'node:url';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const C=await import(pathToFileURL(path.join(ROOT,'desktop','web','slice','native-observer-collision.js')).href);
const [reportFile,mapName]=process.argv.slice(2);
if(!reportFile||!mapName){console.error('usage: check-death-camera-run.mjs <report.json> <map>');process.exit(2);}
const maps=process.env.MCC_MAPS||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection/halo3/maps';
const mapHash=crypto.createHash('sha256').update(fs.readFileSync(path.join(maps,mapName+'.map'))).digest('hex');
const scenes=path.join(process.env.LOCALAPPDATA||'','MCCTheaterViewer','Beta','LocalScenes');
const dir=fs.existsSync(scenes)?fs.readdirSync(scenes).map(d=>path.join(scenes,d)).find(d=>{try{return JSON.parse(fs.readFileSync(path.join(d,'complete.json'),'utf8')).mapHash===mapHash&&fs.existsSync(path.join(d,'collision-surfaces.bin'));}catch{return false;}}):null;
if(!dir){console.error('No prepared local scene with collision-surfaces.bin for '+mapName);process.exit(2);}
const meta=JSON.parse(fs.readFileSync(path.join(dir,'impact-dispatch.json'),'utf8')).mapCollision,buf=fs.readFileSync(path.join(dir,'collision-surfaces.bin'));
const ab=buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength);let at=0;const take=(T,n)=>{const a=new T(ab,at,n);at+=n*T.BYTES_PER_ELEMENT;return a;};
const v=meta.vertexCount,t=meta.triangleCount,positions=take(Float32Array,v*3),indices=take(Uint32Array,t*3),materials=take(Int16Array,t),flags=new Uint8Array(ab,at,t),sources=new Uint8Array(ab,at+t,t);
const world=C.createObserverCollisionWorld({positions,indices,materials,flags,sources});
const report=JSON.parse(fs.readFileSync(reportFile,'utf8'));
const samples=[];(function walk(x){if(Array.isArray(x))x.forEach(walk);else if(x&&typeof x==='object'){if(x.death?.position&&x.death?.forward)samples.push(x);else Object.values(x).forEach(walk);}})(report);
const rows=[];let failed=0;
for(const s of samples){
 const d=s.death,row={label:s.label??null,clock:s.clock??null,source:d.source,collisionSource:d.collisionSource,status:d.native?.status??null,fall:d.native?.fall?.latch??null};
 if(d.collisionSource!=='native-observer-collision'){row.result='not native collision';rows.push(row);continue;}
 let input=d.collision?.input,mode='recorded inputs';
 if(!input){
  if(d.collision?.frac!==1||d.collision?.focus?.moved){row.result='skipped: report has no collision inputs and the collision moved the camera';rows.push(row);continue;}
  input={focus:d.position.map((x,k)=>x+d.forward[k]*d.distance),forward:d.forward,distance:d.requestedDistance,origin:null};mode='derived inputs (no hit)';
 }
 const r=C.nativeObserverCollision(world,{focus:input.focus,forward:input.forward,distance:input.distance,origin:input.origin??null});
 const delta=Math.max(...r.position.map((x,k)=>Math.abs(x-d.position[k])));
 Object.assign(row,{mode,distance:+d.distance.toFixed(4),offlineDistance:+r.distance.toFixed(4),requested:+(input.distance??0).toFixed(4),maxDelta:+delta.toExponential(2),result:delta<=1e-3?'reproduced':'MISMATCH'});
 if(delta>1e-3)failed++;rows.push(row);
}
console.log(JSON.stringify({report:path.basename(reportFile),map:mapName,scene:path.basename(dir).slice(0,8),triangles:t,samples:rows},null,1));
if(!rows.length){console.error('No death-camera samples in the report');process.exit(1);}
if(failed){console.error('FAIL: '+failed+' sample(s) not reproduced');process.exit(1);}
console.log('PASS');
