// Film actor lifetimes start at a recorded replay tick. The native animation
// graph phase is absent, so fallback source clips use elapsed time within that
// life rather than the unrelated replay-wide start tick.
export function recordedLifeAnimationSeconds(track,clock,replayStart=0){
 if(!Number.isFinite(clock))throw Error('Actor film clock required');
 const start=Number.isFinite(track?.start?.[0])?track.start[0]:replayStart;
 if(!Number.isFinite(start))throw Error('Actor film start required');
 return (clock-start)/60;
}
