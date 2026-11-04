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
