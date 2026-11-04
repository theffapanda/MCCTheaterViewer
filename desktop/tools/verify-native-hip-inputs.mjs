// Development-only comparison with a captured retail animation manager/motor.
// Does not enable reconstruction or certify ordinary film playback parity.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {filmFacing,filmThrottle} from '../web/slice/player-timeline.js';
const require=createRequire(import.meta.url),{openNativeState}=require('../native-state/tools/native-state-stream.cjs');
const args=process.argv.slice(2),option=name=>{const i=args.indexOf(name);return i<0?null:args[i+1];};
const capture=option('--capture'),filmFile=option('--film'),reportFile=option('--report');
if(!capture||!filmFile||!reportFile)throw Error('Usage: node desktop/tools/verify-native-hip-inputs.mjs --capture state-directory --film decoded-film.json --report report.json [--rows]');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const indexBytes=fs.readFileSync(path.join(capture,'index.json')),index=JSON.parse(indexBytes),filmBytes=fs.readFileSync(filmFile);
if(index.engineSha256!=='b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63')throw Error('Unsupported retail DLL layout');
const stream=openNativeState(capture),film=JSON.parse(filmBytes);
if(!Array.isArray(film.playerInputFrames))throw Error('Decoded playerInputFrames required');
const commands=new Map(film.playerInputFrames.map(f=>[f.key[0],f.actions])),previous=new Map(),rows=[];
const wrap=v=>Math.atan2(Math.sin(v),Math.cos(v)),deg=180/Math.PI,error=(a,b)=>Math.abs(wrap(a-b))*deg;
let missingManagers=0,missingCommands=0;
for(let i=0;i<stream.records;i++){
 const r=stream.readAt(i),array=r.namedArrays.N900;
 if(!array)throw Error('Capture needs N900: 948 animation-manager bytes followed by 240 motor bytes');
 const managers=new Map(array.rows.map(e=>[e.datum,e.raw]));
 for(const u of r.units){
  const slot=u.playerDatum&65535;if(slot>15)continue;
  const m=managers.get(u.datum);if(!m){missingManagers++;continue;}
  if(m.length!==1188||u.raw.length<0x200)throw Error('Unexpected raw capture layout');
  const command=commands.get(r.gameTicks-1)?.find(a=>a.player===slot);if(!command){missingCommands++;continue;}
  const prev=previous.get(u.datum),phase=m.readInt32LE(948),move=m.readInt16LE(948+0xe),[x,y]=filmThrottle(command);
  const yaw=offset=>Math.atan2(u.raw.readFloatLE(offset+4),u.raw.readFloatLE(offset));
  const aim=yaw(0x1a0),desired=yaw(0x194),facing=yaw(0x5c),grid=m.readFloatLE(0x268);
  // Retail 3B8E34 -> 3B85B4; tag test ACFAA0..AD00CE. Previous
  // motor program owns this update; its final program may already have changed.
  // Ground movement picks front/back/left/right with 50/40 degree hysteresis.
  let predicted=aim,selected=-1;const magnitude=Math.hypot(x,y),inputPhase=prev?.phase??phase;
  if(inputPhase===0&&magnitude>1e-4){
   const threshold=Math.cos((prev?.move>=0&&prev.move<=1?50:40)*Math.PI/180),dx=x/magnitude,dy=-y/magnitude;
   selected=Math.abs(dx)>threshold?(dx<0?1:0):(dy<0?3:2);
   predicted=wrap(aim+Math.atan2(y,x)+[0,Math.PI,Math.PI/2,-Math.PI/2][selected]);
  }
  const row={tick:r.gameTicks,slot,datum:u.datum,phase,inputPhase,move,previousMove:prev?.move,selected,x,y,aim,desired,predicted,facing,grid,
   headingErrorDegrees:error(predicted,desired),aimTargetErrorDegrees:error(aim,desired),commandAimErrorDegrees:error(filmFacing(command).yaw,aim),
   previousFacingGridErrorDegrees:prev?error(grid,wrap(aim-prev.facing)):null,
   currentFacingGridErrorDegrees:error(grid,wrap(aim-facing)),
   previousAimGridErrorDegrees:prev?error(grid,wrap(aim-prev.aim)):null};
  rows.push(row);previous.set(u.datum,row);
 }
}
if(!rows.length)throw Error('No comparable player samples');
const stats=(a,key)=>{const v=a.map(r=>r[key]).filter(Number.isFinite).sort((a,b)=>a-b);return {count:v.length,median:v[Math.floor(v.length*.5)],p90:v[Math.floor(v.length*.9)],max:v.at(-1),abovePoint01:v.filter(x=>x>.01).length};};
const report={schema:'mcc-hip-input-comparison/v1',nativePlaybackParity:false,
 scope:'Captured motor/aim plus film-throttle hypothesis; not an ordinary-film reconstruction or a full-MCC visual comparison. All mismatches retained.',
 sources:{capture:path.resolve(capture),indexSha256:hash(indexBytes),engineSha256:index.engineSha256,filmSha256:index.filmSha256,decodedFilmSha256:hash(filmBytes)},
 missingManagers,missingCommands,summary:{heading:stats(rows,'headingErrorDegrees'),groundHeading:stats(rows.filter(r=>r.phase===0),'headingErrorDegrees'),airHeading:stats(rows.filter(r=>r.phase!==0),'headingErrorDegrees'),groundAimAsTarget:stats(rows.filter(r=>r.phase===0),'aimTargetErrorDegrees'),commandAim:stats(rows,'commandAimErrorDegrees'),previousFacingGrid:stats(rows,'previousFacingGridErrorDegrees'),currentFacingGrid:stats(rows,'currentFacingGridErrorDegrees')},
 headingMismatches:rows.filter(r=>r.headingErrorDegrees>.01),gridMismatches:rows.filter(r=>r.previousFacingGridErrorDegrees>.01),
 ...(args.includes('--rows')?{rows}:{})};
fs.writeFileSync(reportFile,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({report:reportFile,nativePlaybackParity:false,summary:report.summary,missingManagers,missingCommands},null,2));
