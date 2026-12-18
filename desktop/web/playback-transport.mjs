// V7 prototype. One affine clock shared by audio scheduling and presentation.
// Rendering never accumulates elapsed time. Discontinuities replace the anchor.
export class PlaybackTransport {
  constructor(){this.anchor=null;this.last=null;this.audio=null;}
  reset(){this.anchor=null;this.last=null;this.audio=null;}
  // AudioContext.currentTime advances one device buffer at a time (measured 12-14 at 48 kHz: lumps of 8 and 10.7 ms).
  // Read once per display frame it stands still for a frame or two and then jumps, and the film clock did the same:
  // the page saw no new clock on half of its frames and the picture's film time was off by up to 10 ms.
  // The context's time is therefore taken as the monotonic time plus an offset. The offset is the mean of
  // (currentTime - monotonic time) over the last second, approached by at most 0.1 % of the elapsed time, so the
  // film clock is continuous and still follows the audio device's clock. A jump of more than 0.1 s (the context was
  // suspended, another device) starts again and replaces the anchor (serial).
  // globalThis.HaloPrototype.smoothAudioClock=false reads currentTime as before.
  audioSeconds(source,now){
    const wall=now/1000,d=source.currentTime-wall;let a=this.audio;
    if(!a||a.source!==source||Math.abs(d-a.offset)>.1||wall<a.at)a=this.audio={source,offset:d,target:d,sum:0,count:0,since:wall,at:wall,serial:(a?.serial??0)+1};
    a.sum+=d;a.count++;
    if(wall-a.since>=1){a.target=a.sum/a.count;a.sum=0;a.count=0;a.since=wall;}
    const limit=(wall-a.at)*.001;a.offset+=Math.max(-limit,Math.min(limit,a.target-a.offset));a.at=wall;
    return wall+a.offset;
  }
  sample({clock,now,playing,blocked,speed,rate,epoch,audioContext}){
    const source=audioContext?.state==='running'?audioContext:null;
    const smooth=!!source&&globalThis.HaloPrototype?.smoothAudioClock!==false;
    const seconds=source?(smooth?this.audioSeconds(source,now):source.currentTime):now/1000;
    const serial=smooth?this.audio.serial:0;
    const running=playing&&!blocked&&speed>0;
    const a=this.anchor;
    if(!a||a.source!==source||a.serial!==serial||a.running!==running||a.speed!==speed||a.rate!==rate||a.epoch!==epoch){
      this.anchor={source,serial,seconds,clock,running,speed,rate,epoch};
    }
    const base=this.anchor;
    const value=running?base.clock+Math.max(0,seconds-base.seconds)*rate*speed:clock;
    // A held transport follows explicit caller edits, never an old audio anchor.
    if(!running){base.clock=clock;base.seconds=seconds;}
    this.last={clock:value,source:source?'audio':'monotonic',seconds,smooth,running,epoch};
    return value;
  }
}
