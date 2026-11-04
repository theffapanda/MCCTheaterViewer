'use strict';
// Native first-person weapon motion (docs/first-person-weapon-motion-trace-2026-10-27.md).
// Usage: node desktop/tests/test-first-person-motion.cjs [decoded-replay.json]
// With a decoded replay: builds every track's motion, checks the film yaw/pitch convention against
// the recorded aim, and reports build time and value ranges.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');

(async()=>{
 const M=await import(pathToFileURL(path.join(__dirname,'../web/slice/native-first-person-motion.js')).href);
 const {playerTimeline}=await import(pathToFileURL(path.join(__dirname,'../web/slice/player-timeline.js')).href);
 const {damageResponseStarts}=await import(pathToFileURL(path.join(__dirname,'../web/slice/damage-response.js')).href);
 // A damage event between two commands must use the facing at that event,
 // including when all three records share the same simulation tick.
 const hitTrack={id:7,datum:7,slot:2,start:[0,0],end:[10,0],vitality:[{key:[0,0],shield:{value:1}}]};
 const hitTimeline=playerTimeline([
  {key:[4,3],actions:[{player:2,yaw:0,pitch:2048}]},
  {key:[4,9],actions:[{player:2,yaw:2048,pitch:2048}]}
 ],hitTrack);
 const hitStarts=damageResponseStarts({track:hitTrack,
  events:[{name:'damage_aftermath',clock:4,order:5,participants:[{index:0,datum:7}],payload:{damage:{damageTagIndex:1},field2c:31,field30:31}}],
  responses:{effects:{1:0},responses:[{path:'test',classes:[{type:0,flags:0}]}]},
  facingAt:(clock,order)=>hitTimeline.frame(clock,order).direction});
 assert.equal(hitStarts.starts.length,1);
 assert.deepEqual(hitStarts.starts[0].facing,hitTimeline.frame(4,5).direction);
 assert.notDeepEqual(hitStarts.starts[0].facing,hitTimeline.frame(4).direction,'damage must not borrow a later command');
 const turnTimeline=playerTimeline([{key:[1,0],actions:[{player:2,yaw:8180,pitch:2048}]},{key:[2,0],actions:[{player:2,yaw:12,pitch:2048}]}],hitTrack);
 const a=turnTimeline.frame(1),b=turnTimeline.frame(2),half=turnTimeline.frame(1.5);
 const angle=d=>Math.atan2(d[1],d[0]);
 assert.ok(Math.abs(angle(half.direction)-(angle(a.direction)+angle(b.direction))/2)<1e-6,'render facing crosses yaw wrap on the short arc');
 assert.deepEqual(turnTimeline.frame(1.5,99).direction,a.direction,'ordered samples do not borrow the next tick');
 const dt=1/60;
 // Spring 0x1402E6810: settles when the error fits one step; otherwise approaches with a capped
 // acceleration and never overshoots the clamp.
 let s={x:0,v:0};assert.equal(M.nativeSpringStep(s,0,dt,72,15,-1,1),true);assert.deepEqual(s,{x:0,v:0});
 s={x:0,v:0};const xs=[];for(let i=0;i<60;i++){M.nativeSpringStep(s,1,dt,72,15,-1,1);xs.push(s.x);}
 // a = 72 (clamped), v = 72/60, x = (0.5*a*dt + v)*dt = 0.03 (native integrates with the new velocity).
 assert.ok(Math.abs(xs[0]-.03)<1e-6,'first step limited by acceleration 72');
 assert.ok(xs.every((x,i)=>i===0||x>=xs[i-1]-1e-7),'monotonic approach');
 assert.equal(xs.at(-1),1,'reaches the target');
 assert.ok(xs.findIndex(x=>x===1)<20,'movement spring converges within a third of a second');
 s={x:0,v:0};for(let i=0;i<600;i++)M.nativeSpringStep(s,5,dt,72,15,-1,1);assert.equal(s.x,1,'clamped to max');

 // Synthetic life: standing still 30 ticks, then turning left at 2 rad/s with forward throttle.
 const yawQ=a=>Math.round(((a%(2*Math.PI))+2*Math.PI)%(2*Math.PI)/(2*Math.PI)*8191);
 const track={id:1,slot:0,start:[0,0],end:[240,0]};
 const frames=[];for(let t=0;t<240;t++){const turning=t>=30,yaw=turning?(t-30)*2/60:0;
  frames.push({key:[t,1],actions:[{player:0,yaw:yawQ(yaw),pitch:2048,throttleX:turning?31:15,throttleY:15}]});}
 const quiet=()=>({playbackFlags:0,idle:true,fire:0});
 const m=M.buildFirstPersonMotion({frames,track,rate:60,tuningAt:()=>null,actionAt:quiet});
 assert.equal(m.length,240);
 assert.equal(m.turn[29],0,'no turn before the yaw changes');
 assert.ok(m.turn[200]>.99,'2 rad/s saturates the clamped turn target (1 rad/s)');
 assert.ok(m.posX[200]>.99&&Math.abs(m.posY[200])<.07,'forward throttle drives posX');
 assert.equal(m.movingFrame[29],-1,'not moving before throttle');
 assert.equal(m.movingFrame[30],0,'moving starts at frame 0');
 assert.ok(Math.abs(m.movingFrame[31]-.5)<1e-6,'rate 1 at 60 ticks/s advances half a 30 fps frame per tick');
 assert.equal(m.crossfades[0].kind,'moving-start');assert.ok(Math.abs(m.crossfades[0].duration-.13333334/2)<1e-6);
 // Fader: smoothstep up over 0.4 s from the first update.
 assert.ok(m.fader[0]>0&&m.fader[0]<.05);assert.equal(m.fader[30],1);
 // Wrapped yaw: crossing 2pi -> 0 is a small turn, not a full spin.
 const wrapFrames=[];for(let t=0;t<120;t++)wrapFrames.push({key:[t,1],actions:[{player:0,yaw:yawQ(2*Math.PI-.5+t*.01),pitch:2048,throttleX:15,throttleY:15}]});
 const w=M.buildFirstPersonMotion({frames:wrapFrames,track:{id:2,slot:0,start:[0,0],end:[120,0]},rate:60,tuningAt:()=>null,actionAt:quiet});
 // 13-bit yaw quantization (2pi/8191 per step) adds small target jitter, as it does natively.
 assert.ok(w.turn.every(v=>v>=-1e-6&&v<=.63),'turning 0.6 rad/s through the wrap stays a 0.6 rad/s turn');
 // Fader goes down over 0.2 s while a flagged action plays, then back up.
 const flagged=t=>t>=60&&t<90?{playbackFlags:0x10,idle:false,fire:0}:quiet();
 const fm=M.buildFirstPersonMotion({frames,track,rate:60,tuningAt:()=>null,actionAt:flagged});
 assert.equal(fm.fader[59],1);assert.equal(fm.fader[60+12],0,'down within 0.2 s');assert.equal(fm.fader[90+24],1,'up again within 0.4 s');
 // Moving stop crossfade only while idle.
 const stopFrames=frames.map(f=>f.key[0]>=150?{...f,actions:[{...f.actions[0],throttleX:15}]}:f);
 const sm=M.buildFirstPersonMotion({frames:stopFrames,track,rate:60,tuningAt:()=>null,actionAt:quiet});
 assert.equal(sm.movingFrame[150],-1);assert.equal(sm.crossfades.at(-1).kind,'moving-stop');assert.ok(Math.abs(sm.crossfades.at(-1).duration-.26666668)<1e-6);
 const sample=M.sampleFirstPersonMotion(sm,150.5);assert.equal(sample.crossfade.kind,'moving-stop');assert.ok(sample.crossfade.progress>0&&sample.crossfade.progress<.2);
 // Heavy weapons override all four spring constants with 20 (weapon tag fields).
 const heavy=M.buildFirstPersonMotion({frames,track,rate:60,tuningAt:()=>({movementAcceleration:20,movementVelocity:20,turningAcceleration:20,turningVelocity:20}),actionAt:quiet});
 assert.ok(heavy.posX[40]<m.posX[40],'lower acceleration approaches more slowly');

 const replayPath=process.argv[2];
 // One command clock shared across systems, including switching players,
 // same-tick spawn boundaries, sparse updates and backwards seeks.
 const commands=[
  {key:[10,1],actions:[{player:0,yaw:100,pitch:2048,controls:1,throttleX:31,throttleY:15}]},
  {key:[10,3],actions:[{player:1,yaw:200,pitch:2048,controls:0,throttleX:15,throttleY:15}]},
  {key:[11,1],actions:[{player:0,yaw:300,pitch:2048,controls:0,throttleX:15,throttleY:15}]},
  {key:[11,3],actions:[{player:0,yaw:400,pitch:2048,controls:1,throttleX:31,throttleY:15}]},
  {key:[15,2],actions:[{player:0,yaw:500,pitch:2048,controls:0,throttleX:15,throttleY:15}]},
 ];
 const spawned={id:80,slot:0,start:[10,2],end:[15,1]},tl=playerTimeline(commands,spawned);
 assert.equal(tl.at(10),null,'command before spawn in the same tick cannot enter this life');
 assert.equal(tl.at(11,0),null,'cannot consume a later event order');
 assert.equal(tl.at(11,1).action.yaw,300);assert.equal(tl.at(11,2).action.yaw,300);
 assert.equal(tl.at(11.9).action.yaw,400,'fractional clocks hold the current command without reading next tick');
 assert.equal(tl.at(14).action.yaw,400,'sparse commands persist');assert.equal(tl.at(15,1),null,'ended lives cannot consume respawn commands');
 assert.equal(tl.at(11,1).action.yaw,300,'reverse seeks have no mutable command cursor');
 const other=playerTimeline(commands,{id:81,slot:1,start:[10,0],end:[15,0]});
 assert.equal(other.at(14).action.yaw,200,'another player owns its own facing');
 const respawn=playerTimeline(commands,{id:82,slot:0,start:[15,1],end:[20,0]});
 assert.equal(respawn.at(15,1),null);assert.equal(respawn.at(15,2).action.yaw,500);
 assert.equal(playerTimeline(commands,spawned),tl,'all consumers reuse the same life timeline');
 assert.deepEqual([...tl.ticks()].map(r=>r.command?.action.yaw??null),[null,400,400,400,400]);
 const boundary=M.buildFirstPersonMotion({frames:commands,track:spawned,rate:60,tuningAt:()=>null,actionAt:quiet});
 assert.equal(boundary.posX[0],0,'weapon sway excludes pre-spawn throttle just like the camera');
 if(replayPath){
  const replay=JSON.parse(fs.readFileSync(replayPath,'utf8'));
  let checked=0;const diffs=[],pitchDiffs=[],t0=process.hrtime.bigint();
  for(const tr of replay.tracks){
   const motion=M.buildFirstPersonMotion({frames:replay.playerInputFrames,track:tr,rate:replay.rate.value,tuningAt:()=>null,actionAt:quiet});
   const turnMax=Math.max(...motion.turn.map(Math.abs)),moving=motion.movingFrame.filter(v=>v>=0).length/motion.length;
   if(tr.id<6)console.log(`track ${tr.id} slot ${tr.slot} ${tr.name}: ${motion.length} ticks, |turn| max ${turnMax.toFixed(2)}, moving ${(moving*100).toFixed(0)}%, crossfades ${motion.crossfades.length}`);
   // Film action facing vs the replicated aim (columns clock, order, update, x, y, z) of the same
   // update. The replicated aim lags the command, so the median difference is the check.
   const aims=new Map((tr.aims||[]).map(r=>[r[2],r]));
   for(const frame of replay.playerInputFrames){
    if(frame.key[0]<tr.start[0]||tr.end&&frame.key[0]>=tr.end[0])continue;
    const a=frame.actions?.find(x=>x.player===tr.slot),aim=aims.get(frame.update);
    if(!a||!aim)continue;const f=M.filmFacing(a),yaw=Math.atan2(aim[4],aim[3]),pitch=Math.asin(Math.max(-1,Math.min(1,aim[5])));
    diffs.push(Math.abs(((yaw-f.yaw+3*Math.PI)%(2*Math.PI))-Math.PI));pitchDiffs.push(Math.abs(pitch-f.pitch));checked++;
   }
  }
  const ms=Number(process.hrtime.bigint()-t0)/1e6;
  const median=v=>v.sort((a,b)=>a-b)[v.length>>1];
  console.log(`built ${replay.tracks.length} tracks in ${ms.toFixed(0)} ms (includes facing checks); facing samples ${checked}, median yaw diff ${median(diffs).toFixed(4)} rad, median pitch diff ${median(pitchDiffs).toFixed(4)} rad`);
  assert.ok(median(diffs)<.02&&median(pitchDiffs)<.02,'film action facing uses the replicated aim convention');
 }
 console.log('First-person motion checks passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
