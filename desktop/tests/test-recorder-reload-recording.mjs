// Recorder magazine 0 busy (recorder-fire-simulation.js ammoAt().reloading, the CHUD "ammo loaded low" input) against
// the native recording of Cyberdyne 6eef7f40. NativeStateRecorder's WEAP list holds each weapon's raw window
// +0x150..+0x260: magazine 0 state +0x230 (int16; magazines are 0x18 apart, 0x180365F7A), the weapon animation state
// +0x17C (int16) and the trigger state bytes +0x218/+0x224. Pairing: PLYR player index = film track slot -> UNIT
// +0x262/+0x263 hand slot = the film inventory row's primary/secondary -> +0x268[slot] weapon datum, whose OBJS
// definition tag must equal that film slot's tag. Checks the measured gate facts chamberGate's comment cites and
// that every finished reload record resolves to idle, as native does. Skips, with a message, when the recording,
// the film (or MCC_DECODED_FILM), the installed map or the scene's weapon-state.json is missing. Heavy: one film
// decode (~12 s, ~0.7 GB heap) and one pass over the recording's chunks (~9 s); run at BelowNormal priority.
//   node desktop/tests/test-recorder-reload-recording.mjs
//   env: MCC_NATIVE_STATE_DIR (recording state dir), MCC_DECODED_FILM (decoded replay JSON), MCC_WEAPON_STATE (weapon-state.json)
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import zlib from 'node:zlib';
import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
import {parseChunk,ChunkCursor,TICK_RECORD} from '../native-state/tools/native-state-stream.mjs';
import {createNativeWeaponMagazineState} from '../web/slice/native-weapon-magazine-state.js';
import {createRecorderFireSimulation} from '../web/slice/recorder-fire-simulation.js';

const require=createRequire(import.meta.url),here=path.dirname(fileURLToPath(import.meta.url));
const FILM=path.join(here,'../tools/fixtures/fidelity-compare/reference-films/6eef7f40ef7d73bc93d3a5111269d37f68fd45ebe3e212474b3c4d679eccb066.mov');
const skip=reason=>{console.log('Recorder reload recording comparison skipped: '+reason);process.exit(0);};
const stateDir=process.env.MCC_NATIVE_STATE_DIR||require('../native-state/tools/native-state-recording.cjs').recordingStateDir('6eef7f40');
let index=null;try{index=JSON.parse(fs.readFileSync(path.join(stateDir,'index.json'),'utf8'));}catch{skip('no complete recording at '+stateDir);}
if(!index.filmSha256?.startsWith('6eef7f40')||!(index.chunks||[]).every(c=>fs.existsSync(path.join(stateDir,c.file+'.dfl'))))skip('recording at '+stateDir+' is not a complete 6eef7f40 stream');
let replay=null;const started=Date.now();
if(process.env.MCC_DECODED_FILM){if(!fs.existsSync(process.env.MCC_DECODED_FILM))skip('MCC_DECODED_FILM not found');replay=JSON.parse(fs.readFileSync(process.env.MCC_DECODED_FILM,'utf8'));}
else{if(!fs.existsSync(FILM))skip('film '+FILM+' missing');
 const {decodeFilm,MAPS,filmMapId}=require('../diagnostics/film-harness.cjs');const map=path.join(MAPS,filmMapId(fs.readFileSync(FILM))+'.map');
 if(!fs.existsSync(map))skip('installed map '+map+' missing');
 const decoded=await decodeFilm(FILM);if(decoded.error)throw Error(decoded.error);replay=decoded.replay;}
assert.equal(replay.film?.sha256?.slice(0,8),'6eef7f40','decoded film');
// The scene's weapon-state.json: MCC_WEAPON_STATE or the cached scene whose header names this map.
function findWeaponState(){
 if(process.env.MCC_WEAPON_STATE)return process.env.MCC_WEAPON_STATE;
 const scenes=path.join(process.env.LOCALAPPDATA||'','MCCTheaterViewer','Beta','LocalScenes');let names=[];try{names=fs.readdirSync(scenes);}catch{}
 for(const name of names){const file=path.join(scenes,name,'weapon-state.json');let head='';
  try{const fd=fs.openSync(file,'r'),b=Buffer.alloc(200);fs.readSync(fd,b,0,200,0);fs.closeSync(fd);head=b.toString('utf8');}catch{continue;}
  if(head.includes('"sourceMapHash":"'+replay.map.sha256+'"'))return file;}
 return null;
}
const wsFile=findWeaponState();if(!wsFile||!fs.existsSync(wsFile))skip('no weapon-state.json for map '+replay.map.sha256);
const weaponState=JSON.parse(fs.readFileSync(wsFile,'utf8').replace(/^﻿/,''));
const decodeMs=Date.now()-started;
const magazine=createNativeWeaponMagazineState(replay,weaponState);
const sim=createRecorderFireSimulation(replay,{weaponState,magazineState:magazine,remoteCharge:true});// as animated-beta.js
assert.equal(sim.reason,null);assert.equal(sim.localSlots.length,1,'one recording player');
const player=sim.localSlots[0];

// Native held weapons of the recording player, per tick: [slot, datum, tag, +0x230, +0x17C, +0x218, +0x224] per hand.
const walkStarted=Date.now(),native=new Map();
for(const entry of index.chunks){
 const chunk=parseChunk(new Uint8Array(zlib.inflateRawSync(fs.readFileSync(path.join(stateDir,entry.file+'.dfl')))));
 const cursor=new ChunkCursor(chunk,{tickTags:new Set(['PLYR','UNIT','WEAP','OBJS']),frameTags:new Set()});
 for(const r of chunk.records){
  if(r.kind!==TICK_RECORD)continue;cursor.advanceTo(r);const L=cursor.tick.lists,dv=e=>new DataView(e.buffer,e.byteOffset,e.byteLength);
  let unit=null;for(const e of L.get('PLYR')?.values()||[]){const v=dv(e);if(v.getUint16(0,true)===player){unit=L.get('UNIT')?.get(v.getUint32(6,true));break;}}
  if(!unit)continue;const u=dv(unit),us=u.getUint16(4,true),uo=o=>8+o-us,hands=[];
  for(const h of [0,1]){const slot=u.getInt8(uo(0x262+h));if(slot<0){hands.push(null);continue;}
   const datum=u.getUint32(uo(0x268)+4*slot,true),w=L.get('WEAP')?.get(datum),ob=L.get('OBJS')?.get(datum);if(!w||!ob){hands.push(null);continue;}
   const v=dv(w),ws=v.getUint16(4,true),wo=o=>8+o-ws;
   hands.push([slot,datum,dv(ob).getUint32(4,true)&0xFFFF,v.getInt16(wo(0x230),true),v.getInt16(wo(0x17C),true),v.getUint8(wo(0x218)),v.getUint8(wo(0x224))]);}
  native.set(r.gameTicks,hands);
 }
}
const walkMs=Date.now()-walkStarted;
const SLOT=0,DATUM=1,TAG=2,STATE=3,ANIM=4,TRIG0=5,TRIG1=6,busy=w=>w[STATE]>=1&&w[STATE]<=6,tps=replay.rate?.value??60;
// 0x18036A394 state 6: +0x232 = 0x1800F3A88(def +0x18 chamber seconds).
const chamberTicks=tag=>{const t=weaponState.weapons[tag]?.magazines?.[0]?.chamberTime,x=Math.fround(Math.fround(tps)*Math.fround(t));return Math.trunc(Math.fround(x+(x>=0?.5:-.5)));};

// 1. Native: every state-5 episode lasts one tick with the gate inputs passing, then 6 for max(chamber ticks, 1), then 0.
// +0x224 (trigger 1) is 0 on every held tick of one-trigger weapons; reload_1 (+0x17C 5/6) never outlasts one tick.
const finishes=[],reloadAnim=[0,0];let trigger1=0,longestReloadAnim=0;
for(const [tick,hands] of native)hands.forEach((w,h)=>{if(!w)return;const p=native.get(tick-1)?.[h],same=p&&p[DATUM]===w[DATUM];
 if((weaponState.weapons[w[TAG]]?.fire?.triggers?.length??0)<2&&w[TRIG1]!==0)trigger1++;
 if(w[ANIM]===5||w[ANIM]===6){reloadAnim[h]=same&&(p[ANIM]===5||p[ANIM]===6)?reloadAnim[h]+1:1;longestReloadAnim=Math.max(longestReloadAnim,reloadAnim[h]);}
 if(w[STATE]===5&&!(same&&p[STATE]===5)){const after=k=>{const x=native.get(tick+k)?.[h];return x&&x[DATUM]===w[DATUM]?x[STATE]:null;},c=Math.max(chamberTicks(w[TAG]),1);
  finishes.push({tick,h,tag:w[TAG],slot:w[SLOT],anim:w[ANIM],triggers:[w[TRIG0],w[TRIG1]],states:Array.from({length:c+2},(_,k)=>after(k)),expect:[5,...Array(c).fill(6),0]});}});
assert.ok(finishes.length>0,'the recording has native finishes');
for(const f of finishes){
 assert.ok(f.anim<=2&&f.triggers[0]===0&&f.triggers[1]===0,'gate inputs on the state-5 tick: '+JSON.stringify(f));
 assert.deepEqual(f.states,f.expect,'native 5 -> 6 -> 0 from the finish: '+JSON.stringify(f));
}
assert.equal(trigger1,0,'+0x224 stays 0 for one-trigger weapons');
assert.ok(longestReloadAnim<=1,'reload_1 weapon state lasted '+longestReloadAnim+' ticks');

// 2. Simulation: per paired tick of the recording player's held weapons, against native busy (+0x230 in 1..6).
const tracks=replay.tracks.filter(t=>t.slot===player&&sim.tracks.has(t.id));
const rowAt=(rows,tick)=>{let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>1;if(rows[m].key[0]<=tick)lo=m+1;else hi=m;}return rows[lo-1]||null;};
const trackAt=tick=>tracks.find(t=>{const s=sim.tracks.get(t.id);return tick>=s.begin&&tick<s.end;});
const paired=(tick,h)=>{const w=native.get(tick)?.[h],track=trackAt(tick);if(!w||!track)return null;const row=rowAt(track.inventory,tick),slot=h===0?row?.primary:row?.secondary;
 if(slot!==w[SLOT]||row.weapons?.[slot]?.tagIndex!==w[TAG])return null;const a=sim.ammoAt(track.id,slot,tick);return a?{w,a,track}:null;};
const count=()=>({ticks:0,agree:0,disagree:0,unresolved:0});const totals={all:count(),afterFirstFinish:count()},finished=new Set();
for(const [tick,hands] of native)hands.forEach((w,h)=>{const p=paired(tick,h);if(!p)return;
 for(const c of finished.has(w[DATUM])?[totals.all,totals.afterFirstFinish]:[totals.all]){c.ticks++;if(p.a.reloading==null)c.unresolved++;else if(p.a.reloading===busy(w))c.agree++;else c.disagree++;}
 if(w[STATE]===5)finished.add(w[DATUM]);});
// Every native finish with a reload record: the record's finish (1..3 ticks after native's: the recorder start is
// anchored to the film's refill row) reads busy (5), busy (6) and then idle, where native is idle.
let matched=0;
for(const f of finishes){const track=trackAt(f.tick);const r=track&&magazine.records.find(r=>r.trackId===track.id&&r.slot===f.slot&&r.weaponTagIndex===f.tag&&r.state===1&&!r.cancel&&r.finishTick>=f.tick&&r.finishTick-f.tick<=3);
 if(!r)continue;matched++;const F=r.finishTick,c=Math.max(chamberTicks(f.tag),1);
 const sims=Array.from({length:c+2},(_,k)=>paired(F+k,f.h)?.a.reloading),want=[true,...Array(c).fill(true),false];
 assert.deepEqual(sims,want,'post-finish states of the record finishing at '+F+' (native '+f.tick+')');
 const n=native.get(F+c+1)?.[f.h];assert.ok(n&&!busy(n),'native idle at '+(F+c+1));}
assert.ok(matched>=Math.ceil(finishes.length/2),'native finishes with records: '+matched+' of '+finishes.length);
// Before the post-finish states the flag stayed unresolved after a weapon's first finish (34% of those ticks agreed).
const share=totals.afterFirstFinish.agree/Math.max(1,totals.afterFirstFinish.ticks);
assert.ok(share>=.6,'agreement after the first finish '+share.toFixed(3));
console.log('Recorder reload recording:',JSON.stringify({decodeMs,walkMs,nativeTicks:native.size,finishes:finishes.length,matched,
 finishTags:[...new Set(finishes.map(f=>f.tag))],totals,afterFirstFinishAgreement:+share.toFixed(3)}));
