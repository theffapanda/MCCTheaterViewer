// Viewer policy for films without a recorded MCC camera checkpoint. This is
// not a native reset value or recovered GPU schedule. The native arithmetic remains
// in Halo3Exposure; only the fresh viewer checkpoint and update events live here.
export function seedViewerExposure(api,state,layers,palette,inputs,meterLog){
 const next=structuredClone(state),index=next.writeIndex;
 // Ask the recovered producer for its inherited/palette-bounded target using
 // the real scene measurement. debugLock prevents a temporal exposure step.
 api.updateCamera(next,layers,palette,{...inputs,scriptFlags:0,debugLock:true,meterLog});
 const target=next.history[index];
 next.stops=next.previousStops=target;next.history.fill(target);next.writeIndex=0;
 for(const field of ['bloomPoint','inherentBloom','bloomIntensity','selfIllumPreferred','selfIllumScale']){
  let value=api.selectTag(layers,field).fields[field].strength;
  if(palette&&(palette.flags&8)&&api.selectTag(layers,'exposure')!==layers[0]){
   if(field==='inherentBloom')value=palette.inherent;
   if(field==='bloomIntensity')value=palette.intensity;
  }
  next[field]=Math.fround(value);
 }
 for(const field of ['highlightBloomTint','inherentBloomTint','lightingBloomTint'])next[field]=api.selectTag(layers,field).fields[field].color.map(Math.fround);
 api.updateSelfIllumination(next,layers,inputs);
 // The provisional scene was rendered at the old exposure. None of its meter
 // samples may be consumed as if they came from the seeded camera.
 next.meterResources=[-1,-1,-1];next.readbackCount=0;next.readbackIndex=0;
 return next;
}

// Native state ownership (halo3.dll retail, see .local-smoke/worker-exposure/
// report.md): the per-window exposure camera state (stops, 60-entry history,
// three-slot meter queue, bloom/self-illum state) lives in the game-state
// allocation "render game globals" (287F88: game-state allocator 13F2D8, 0xDA0
// = 4 windows x 0x368, pointer at TLS+0x510). Its only reset is
// initialize_for_new_map 288014. Game state cannot run backward, so after a
// Theater seek the native state at the target tick is reconstructed from a
// restore point, never carried from the tick displayed before the seek.
// The viewer has no native snapshot or the intervening rendered frames, so a
// seek (explicit app seek epoch, or any backward tick) establishes a fresh
// viewer checkpoint at the target: the state there is a function of the target
// alone. Ordinary forward playback inside one epoch keeps adapting per tick.
// Camera cuts and player switches during playback keep the same player window
// (no reset); while the clock is held, see the view-switch rule in sample().
export class ViewerExposureClock {
 constructor(){this.tick=null;this.clock=null;this.viewKey=null;this.cameraKey=null;this.seekEpoch=null;}
 sample(clock,viewKey,cameraKey,seekEpoch=null){
  if(!Number.isFinite(clock))throw Error('Finite viewer replay clock required');
  const tick=Math.trunc(clock),delta=this.tick===null?0:tick-this.tick;
  // Held redraws and continuous pointer/camera input keep the checkpoint;
  // adaptation remains driven by replay ticks, including after resume.
  const epoch=Number.isInteger(seekEpoch)?seekEpoch:null;
  const seek=this.tick!==null&&(delta<0||(epoch!==null&&this.seekEpoch!==null&&epoch!==this.seekEpoch));
  // Native update 285378->2847A8->2877EC->287288 runs on every rendered view
  // with no pause or time-delta gate (fixed per-call fraction from the tick
  // rate), so a held (paused) native view keeps adapting toward the current
  // view's fixed point. A view switch while the replay clock is held therefore
  // takes the seed at the new view: the converged limit of that update (the
  // transient length depends on frame count and is not modelled). While the
  // clock moves, a switch keeps history and adapts per tick as before.
  const held=this.clock===clock,viewSwitch=this.tick!==null&&held&&viewKey!==this.viewKey;
  const fresh=this.tick===null||seek||viewSwitch;
  const advance=this.tick===null||delta!==0||seek||viewSwitch;
  this.tick=tick;this.clock=clock;this.viewKey=viewKey;this.cameraKey=cameraKey;if(epoch!==null)this.seekEpoch=epoch;
  return {fresh,advance,tick};
 }
}

// Exposure history replay on a seek (12-04). Continuous playback carries the camera state across ~5 s
// (stops move at most blendSpeed per update, behind a 30-entry delay gate), so a seed at the converged limit
// of the target view was up to 0.8 stops off MCC's continuous run for seconds after every seek (Assembly
// 1956: seed 0.02, continuous MCC 1.0). The native target is autoBrightness + previousStops - meterLog and
// the meter moves with the stops (measured ~0.94 stop per stop), so the per-tick target does not depend on the
// trajectory: recording it during forward playback and replaying the native step (halo3.dll 287288) over the
// recorded ticks reproduces the continuous state at the seek tick. Ticks never played fall back to the seed.
// MCC's own seeks are no reference: they keep whatever the fast-forward rendering left.
const HISTORY_CHUNK=4096,HISTORY_VIEWS=24;
export class ViewerExposureHistory {
 constructor(){this.views=new Map();}
 // The player window, not the exact view: playback keeps history across a death, a lifetime change and the death
 // camera's third-person view (preview.js viewKey [track, lifetime, view, orbit, follow, freecam, death]).
 static key(viewKey,brightness){
  let key=String(viewKey);
  try{const a=JSON.parse(viewKey);if(Array.isArray(a)&&a.length>=7)key=JSON.stringify([a[0],a[3],a[4],a[5]]);}catch{}
  return key+'|'+brightness;
 }
 record(key,tick,target,blendSpeed,delay,tickRate){
  if(!Number.isInteger(tick)||tick<0||![target,blendSpeed,delay].every(Number.isFinite)||!Number.isInteger(tickRate))return;
  let view=this.views.get(key);
  if(!view){if(this.views.size>=HISTORY_VIEWS)this.views.delete(this.views.keys().next().value);view=new Map();this.views.set(key,view);}
  const index=Math.trunc(tick/HISTORY_CHUNK),at=tick%HISTORY_CHUNK;let chunk=view.get(index);
  if(!chunk){chunk={target:new Float32Array(HISTORY_CHUNK).fill(NaN),blendSpeed:new Float32Array(HISTORY_CHUNK),delay:new Float32Array(HISTORY_CHUNK),tickRate:new Int16Array(HISTORY_CHUNK)};view.set(index,chunk);}
  chunk.target[at]=target;chunk.blendSpeed[at]=blendSpeed;chunk.delay[at]=delay;chunk.tickRate[at]=tickRate;
 }
 // The recorded ticks immediately before `tick` (contiguous, oldest first, at most `span`).
 run(key,tick,span=360){
  const view=this.views.get(key),out=[];if(!view||!Number.isInteger(tick))return out;
  for(let t=tick-1;t>=0&&t>=tick-span;t--){
   const chunk=view.get(Math.trunc(t/HISTORY_CHUNK)),at=t%HISTORY_CHUNK;if(!chunk||!Number.isFinite(chunk.target[at]))break;
   out.push({tick:t,target:chunk.target[at],blendSpeed:chunk.blendSpeed[at],delay:chunk.delay[at],tickRate:chunk.tickRate[at]});
  }
  return out.reverse();
 }
 summary(){const out=[];for(const [key,view] of this.views){let n=0,lo=null,hi=null;for(const [index,chunk] of view)for(let i=0;i<HISTORY_CHUNK;i++)if(Number.isFinite(chunk.target[i])){const t=index*HISTORY_CHUNK+i;n++;lo=lo===null?t:Math.min(lo,t);hi=hi===null?t:Math.max(hi,t);}out.push({key,ticks:n,from:lo,to:hi});}return out;}
 clear(){this.views.clear();}
}
// The ticks before a seek that were never played (12-15): their targets come from a few views of those ticks metered in one hidden host
// frame (preview.js meterExposureViews). samples: [{tick, target, blendSpeed, delay, tickRate}], any order, each PAST_STEP ticks apart;
// between two the target runs linearly. Returns the per-tick run from the oldest sample to the tick before `tick`, with the ticks that
// were played (`recorded`, ending at tick - 1) in place of the estimated ones.
export const PAST_STEP=20,PAST_VIEWS=15;
export function estimatedExposureRun(samples,recorded,tick){
 const known=[...samples].sort((a,b)=>a.tick-b.tick),first=recorded[0]?.tick??tick,out=[];if(known.length<2)return recorded;
 for(let i=0;i+1<known.length;i++){const a=known[i],b=known[i+1];
  for(let t=a.tick;t<b.tick&&t<first;t++)out.push({tick:t,target:a.target+(b.target-a.target)*(t-a.tick)/(b.tick-a.tick),blendSpeed:a.blendSpeed,delay:a.delay,tickRate:a.tickRate});}
 return [...out,...recorded];
}
// Replays the native step over a recorded run, then one step at the seek tick with the seed's own target.
// The run's first tick starts converged (the seed rule); everything else is the native arithmetic.
export function replayViewerExposure(api,seeded,run,finalTarget){
 if(!run?.length||!Number.isFinite(finalTarget))return seeded;
 const next=structuredClone(seeded),first=run[0].target;
 next.stops=next.previousStops=first;next.history.fill(first);next.writeIndex=0;
 const step=(target,r)=>api.step(next,{scriptFlags:0,debugLock:false,flags:0,strength:target,autoBrightness:0,minimum:-1e6,maximum:1e6,meterLog:0,blendSpeed:r.blendSpeed,delay:r.delay,tickRate:r.tickRate});
 for(let i=1;i<run.length;i++)step(run[i].target,run[i]);
 step(finalTarget,run[run.length-1]);
 return next;
}
