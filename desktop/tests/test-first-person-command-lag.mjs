// Default-on first-person command T-1 facing and T-1 crouch of the reconstruction (slice/preview.js draw and
// firstPersonEyeHeight; opt-out HaloPrototype.firstPersonCommandLag=false), checked against native.
// Usage: node desktop/tests/test-first-person-command-lag.mjs
//  Part A (always): static wiring of preview.js, plus its facing selection evaluated as written.
//  Part B (recording): MCC_NATIVE_STATE_DIR, default the Cyberdyne 6eef7f40 recording found by film
//   (native-state-recording.cjs; recorded by MCCTheaterCapture/native-state-recorder); skipped when absent. Reads
//   chunks 4, 5, 7 and 14 only, with the dev reader desktop/native-state/tools/native-state-stream.mjs: the native
//   camera facts the lag rests on.
//  Part C (recording + film): MCC_DECODED_FILM = the decoded 6eef7f40 replay JSON (run node with
//   --max-old-space-size=6144) or an extract holding {map, tracks, playerInputFrames}; skipped when unset. The film's
//   command T-1 facing and crouchAt(T-1) against the recorded camera (CAMR) and UNIT crouch.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {NativeStateStream} from '../native-state/tools/native-state-stream.mjs';
import {recordingStateDir} from '../native-state/tools/native-state-recording.cjs';
import {playerTimeline} from '../web/slice/player-timeline.js';
import {resolveBipedCamera,crouchTimeline,crouchAt,eyeHeight} from '../web/slice/first-person-eye.mjs';

const TOOLS=path.dirname(fileURLToPath(import.meta.url)),WEB=path.join(TOOLS,'..','web');
// Runtime data is not in git (it ships in assets.zip): the loose copy when present, else the archive's.
const assetJson=name=>{const loose=path.join(WEB,name);if(fs.existsSync(loose))return JSON.parse(fs.readFileSync(loose,'utf8').replace(/^﻿/,''));
 const archive=createRequire(import.meta.url)('../tools/asset-archive.cjs').openArchive(path.join(WEB,'..','generated','assets.zip'));
 try{return JSON.parse(archive.read(name).toString('utf8').replace(/^﻿/,''));}finally{archive.close();}};
const started=performance.now(),NONE=0xFFFFFFFF;
const deg=r=>r*180/Math.PI,dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],len=a=>Math.hypot(a[0],a[1],a[2]);
const angle=(a,b)=>deg(Math.acos(Math.max(-1,Math.min(1,dot(a,b)/(len(a)*len(b))))));
const quantile=(xs,p)=>{if(!xs.length)return NaN;const s=[...xs].sort((a,b)=>a-b);return s[Math.min(s.length-1,Math.floor(p*(s.length-1)))];};
const stats=xs=>`n ${xs.length} p50 ${quantile(xs,.5).toExponential(2)} p95 ${quantile(xs,.95).toExponential(2)} max ${(xs.length?Math.max(...xs):NaN).toExponential(2)}`;

// ---------------- Part A: preview.js wiring ----------------
{
 const preview=fs.readFileSync(path.join(WEB,'slice/preview.js'),'utf8');
 // Default on: facing from command T-1 and crouch at T-1; HaloPrototype.firstPersonCommandLag=false restores command T.
 assert.match(preview,/const crouchClock=window\.HaloPrototype\?\.firstPersonCommandLag===false\?clock:clock-1,crouch=crouchAt\(timeline,crouchClock\);/);
 assert.match(preview,/const commandLag=window\.HaloPrototype\?\.firstPersonCommandLag===false\?0:1,facingFrame=commandLag\?inputTimeline\?\.frame\(clock-commandLag,data\.order\?\?Infinity\)\?\?null:playerFrame;/);
 assert.match(preview,/const cameraDirection=commandView&&facingFrame\?\.direction\?facingFrame\.direction:focus\.aim;/);
 assert.match(preview,/commandLag,facingTick:facingFrame\?\.tick\?\?null,facingCommandKey:facingFrame\?\.command\?\.key\?\?null\};/,'slicePreview.playerFrame reports the facing command');
 // The eye (crouch T-1) places the first-person camera; the look-down wiring check of test-first-person-look-down.mjs still matches.
 assert.match(preview,/camera\.position\.copy\(p\)\.add\(v\(0,0,firstPersonEyeHeight\(focus\.track,clock\)\)\);applyFirstPersonLookDown\(focus,clock,aim,/);
 // Evaluate the facing selection as written.
 const facing=preview.match(/const commandLag=([^\r\n]+);\r?\n/)[1],evalFacing=new Function('window','inputTimeline','clock','data','playerFrame',`const commandLag=${facing};return {commandLag,facingFrame};`);
 const calls=[],stub={frame:(c,o)=>{calls.push([c,o]);return {tick:Math.floor(c),direction:[1,0,0]};}};
 const lagged=evalFacing({HaloPrototype:{}},stub,2998.25,{order:undefined},{tick:2998});assert.deepEqual([lagged.commandLag,calls[0][0],calls[0][1],lagged.facingFrame.tick],[1,2997.25,Infinity,2997]);
 const optOut=evalFacing({HaloPrototype:{firstPersonCommandLag:false}},stub,2998.25,{},{tick:2998});assert.deepEqual([optOut.commandLag,optOut.facingFrame.tick,calls.length],[0,2998,1],'opt-out uses playerFrame (command T)');
 assert.equal(evalFacing({},null,10,{},{tick:10}).facingFrame,null,'no timeline: replicated aim');
 console.log('Part A (preview.js wiring) passed.');
}

// ---------------- Part B: the native camera (Cyberdyne 6eef7f40 recording) ----------------
const STATE=process.env.MCC_NATIVE_STATE_DIR||recordingStateDir('6eef7f40');
const CHUNKS=[4,5,7,14],idx=k=>path.join(STATE,`chunk-${String(k).padStart(6,'0')}.idx.json`);
const recordingPresent=CHUNKS.every(k=>fs.existsSync(idx(k))&&fs.existsSync(idx(k).replace('.idx.json','.nsc.dfl')));
// CAMR(T) when it is the watched player's own first-person camera at a film slot, else null: frame T drawn at game
// tick T (a merged older frame is not T), PLYR index = film slot (69/69 lives), the unit alive and the first-person
// user (FPUS). The recorder writes CAMR only for a pose ReadNativeCameraPose accepts (MCCTheaterCapture/
// native-state-recorder/NativeCamera.cpp:306-323, NativeStateExport.cpp:569), so the pose needs no further check.
const firstPersonCamr=(r,t,slot)=>r?.camera&&r.frameTicks===t&&r.gameTicks===t&&r.slot===slot&&r.firstPerson?r.camera:null;
let slimByTick=null;
if(!recordingPresent)console.log('Part B skipped: recording absent at',STATE);
else{
 const stream=new NativeStateStream({loadChunk:file=>{const b=zlib.inflateRawSync(fs.readFileSync(path.join(STATE,file+'.dfl')));return new Uint8Array(b.buffer,b.byteOffset,b.byteLength);},cacheChunks:2});
 for(const k of CHUNKS)stream.addChunk(JSON.parse(fs.readFileSync(idx(k),'utf8')));
 // Keep only what the checks need: a full record holds every object's nodes (0.4-1.1 MB per tick).
 const slim=r=>{
  if(!r)return null;
  const watched=r.watchedPlayerDatum>>>0,player=r.players?.find(p=>(p.playerDatum>>>0)===watched)??null,unitDatum=player?player.unitDatum>>>0:null;
  const object=unitDatum===null?null:r.objects?.find(o=>(o.datum>>>0)===unitDatum),unit=unitDatum===null?null:r.units?.find(u=>(u.datum>>>0)===unitDatum);
  return {gameTicks:r.gameTicks,frameTicks:r.frameTicks,camera:r.camera??null,slot:player?.index??null,unitDatum,
   firstPerson:unitDatum!==null&&unitDatum!==NONE&&!!r.firstPersonUser&&(r.firstPersonUser.unitDatum>>>0)===unitDatum,
   origin:object?.position??null,parent:object?object.parentDatum>>>0:null,aim:unit?.aim??null,crouch:unit?.crouch??null};
 };
 slimByTick=new Map();
 const t0=performance.now();
 for(const k of CHUNKS)for(let t=600*k;t<600*k+600;t++)if(stream.has(t))slimByTick.set(t,slim(await stream.readTick(t)));
 const readMs=performance.now()-t0;
 assert.equal(slimByTick.get(2998)?.slot,0,'watched player = PLYR index 0 = film slot 0 (the film owner)');
 assert.ok(firstPersonCamr(slimByTick.get(2998),2998,0),'2998 (a fast turn) has a first-person CAMR');
 // Pairing: CAMR(T).xy = OBJS unit origin(T-1), z adds eye(UNIT crouch T), forward = UNIT aim(T). UNIT aim(T) is the
 // command keyed T-1 and UNIT crouch(T) is crouchAt(T-1) (Part C), hence the lag.
 const CYBERDYNE='ec5a29b9427388e45ec6dbe6bd9239eb13c635342ebaacd991fd2320b06c80c6';
 const bipedCamera=resolveBipedCamera(assetJson('slice/assets/biped-camera.json'),CYBERDYNE);
 assert.ok(bipedCamera.supported&&Math.abs(bipedCamera.standing-.62)<1e-6&&Math.abs(bipedCamera.crouching-.45)<1e-6,'Cyberdyne StandingCameraHeight 0.62, CrouchingCameraHeight 0.45');
 // The loaded chunks are combat-heavy: firing kicks (0.437 deg decaying over about 8 ticks per shot) and the
 // first-person animation camera (8833-8903) cover half their ticks, so a plain p50 is not 0 here (film-wide it is).
 // The pairing is checked on the ticks without a camera effect (CAMR forward = UNIT aim(T) within 1e-4 deg) and
 // without the look-down shift (pitch below -15 deg, 18037CC2C).
 const quiet=[];let firstPerson=0,aimNow=0,aimBefore=0;
 for(const [t,r] of slimByTick){
  const p=slimByTick.get(t-1),c=firstPersonCamr(r,t,0);
  if(!c||!p?.origin||!r.origin||p.unitDatum!==r.unitDatum||r.parent!==NONE||!r.aim||!p.aim)continue;
  firstPerson++;const f=angle(c.forward,r.aim);if(f<1e-4)aimNow++;if(angle(c.forward,p.aim)<1e-4)aimBefore++;
  if(f>=1e-4||r.aim[2]<-Math.sin(15*Math.PI/180))continue;
  quiet.push({xy:Math.hypot(c.position[0]-p.origin[0],c.position[1]-p.origin[1]),xyNow:Math.hypot(c.position[0]-r.origin[0],c.position[1]-r.origin[1]),z:Math.abs(c.position[2]-p.origin[2]-eyeHeight(bipedCamera,r.crouch))});
 }
 const exactLag=quiet.filter(x=>x.xy<1e-5).length,exactNow=quiet.filter(x=>x.xyNow<1e-5).length;
 console.log(` pairing: forward = UNIT aim(T) on ${aimNow}/${firstPerson} first-person ticks, = aim(T-1) on ${aimBefore}; effect-free ticks ${quiet.length}: xy = OBJS(T-1) on ${exactLag}, = OBJS(T) on ${exactNow};`,
  'xy vs OBJS(T-1)',stats(quiet.map(x=>x.xy)),'| z - eye(crouch T)',stats(quiet.map(x=>x.z)));
 assert.ok(aimNow>300&&aimBefore<.2*aimNow,'CAMR forward = UNIT aim(T), not aim(T-1)');
 assert.ok(quiet.length>300&&exactLag>.85*quiet.length&&exactNow<.1*exactLag,'CAMR xy = OBJS unit origin at T-1');
 assert.ok(quantile(quiet.map(x=>x.z),.5)<1e-4,'CAMR z = OBJS z(T-1) + lerp(0.62, 0.45, UNIT crouch T)');
 console.log(`Part B (recording) passed: ${slimByTick.size} ticks read in ${readMs.toFixed(0)} ms.`);
}

// ---------------- Part C: the reconstruction's command T-1 facing and crouch against CAMR ----------------
const FILM=process.env.MCC_DECODED_FILM;
if(!slimByTick)console.log('Part C skipped: recording absent.');
else if(!FILM||!fs.existsSync(FILM))console.log('Part C skipped: set MCC_DECODED_FILM to the decoded 6eef7f40 replay (or an extract with map, tracks, playerInputFrames).');
else{
 const film=JSON.parse(fs.readFileSync(FILM,'utf8')),frames=film.playerInputFrames;
 assert.ok(Array.isArray(frames)&&Array.isArray(film.tracks),'film needs tracks and playerInputFrames');
 const slot=slimByTick.get(2998).slot,lives=film.tracks.filter(t=>t.slot===slot);
 const liveAt=t=>lives.find(l=>l.start[0]<=t&&(!l.end||t<l.end[0]))??null;
 const bipedCamera=resolveBipedCamera(assetJson('slice/assets/biped-camera.json'),film.map.sha256);
 assert.ok(bipedCamera.supported,bipedCamera.reason);
 const timelines=new Map(),crouches=new Map(),timeline=l=>{if(!timelines.has(l))timelines.set(l,playerTimeline(frames,l));return timelines.get(l);};
 const crouchOf=l=>{if(!crouches.has(l))crouches.set(l,crouchTimeline(frames,l,bipedCamera,film.rate?.value??60));return crouches.get(l);};
 const lag=[],now=[],fastLag=[],fastNow=[],turn=[],crouchLag=[],crouchNow=[];let lifeStart=0;
 for(const [t,r] of slimByTick){
  const c=firstPersonCamr(r,t,slot),life=liveAt(t);
  if(!c||!life)continue;
  const tl=timeline(life),before=tl.frame(t-1),current=tl.frame(t);
  if(!before?.direction){lifeStart++;continue;} // a life's first tick: preview.js keeps the replicated aim
  const eLag=angle(before.direction,c.forward),eNow=angle(current.direction,c.forward);lag.push(eLag);now.push(eNow);
  if(angle(before.direction,current.direction)>2){fastLag.push(eLag);fastNow.push(eNow);}
  if(t>=2990&&t<=3011)turn.push({t,eLag,eNow});
  const crouch=crouchOf(life);
  if(Number.isFinite(r.crouch)&&(r.crouch>0||crouchAt(crouch,t)>0)){crouchLag.push(Math.abs(crouchAt(crouch,t-1)-r.crouch));crouchNow.push(Math.abs(crouchAt(crouch,t)-r.crouch));}
 }
 console.log(' facing vs CAMR, command T-1 (deg):',stats(lag),'| command T:',stats(now));
 console.log(' fast turns (> 2 deg/tick), command T-1:',stats(fastLag),'| command T:',stats(fastNow),'| life-start ticks skipped',lifeStart);
 console.log(' 2990-3011 command T-1 max',Math.max(...turn.map(x=>x.eLag)).toExponential(2),'deg; command T',turn.map(x=>x.eNow.toFixed(2)).join(' '));
 console.log(' crouch vs UNIT +0x384, crouchAt(T-1):',stats(crouchLag),'| crouchAt(T):',stats(crouchNow));
 assert.equal(turn.length,22,'2990-3011 all first person');
 for(const x of turn)assert.ok(x.eLag<1e-4,`command T-1 vs CAMR at ${x.t}: ${x.eLag} deg`);
 assert.ok(Math.max(...turn.map(x=>x.eNow))>3,'command T is degrees off in the 2998 turn');
 assert.ok(quantile(lag,.95)<.5,'command T-1 p95 '+quantile(lag,.95));assert.ok(quantile(lag,.5)<1e-4&&quantile(now,.5)>.1,'p50 drops from about 0.33 deg to 0');
 assert.ok(quantile(fastLag,.5)<1e-4&&quantile(fastNow,.5)>1,'fast turns');
 if(crouchLag.length){assert.ok(quantile(crouchLag,.95)<1e-4,'crouchAt(T-1) = native crouch(T)');assert.ok(quantile(crouchNow,.5)>quantile(crouchLag,.5));}
 console.log('Part C (film facing and crouch) passed.');
}
console.log(`First-person command lag checks passed in ${((performance.now()-started)/1000).toFixed(1)} s.`);
