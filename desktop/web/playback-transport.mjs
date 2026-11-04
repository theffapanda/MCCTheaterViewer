// V7 prototype. One affine clock shared by audio scheduling and presentation.
// Rendering never accumulates elapsed time. Discontinuities replace the anchor.
export class PlaybackTransport {
  constructor(){this.anchor=null;this.last=null;}
  reset(){this.anchor=null;this.last=null;}
  sample({clock,now,playing,blocked,speed,rate,epoch,audioContext}){
    const source=audioContext?.state==='running'?audioContext:null;
    const seconds=source?source.currentTime:now/1000;
    const running=playing&&!blocked&&speed>0;
    const a=this.anchor;
    if(!a||a.source!==source||a.running!==running||a.speed!==speed||a.rate!==rate||a.epoch!==epoch){
      this.anchor={source,seconds,clock,running,speed,rate,epoch};
    }
    const base=this.anchor;
    const value=running?base.clock+Math.max(0,seconds-base.seconds)*rate*speed:clock;
    // A held transport follows explicit caller edits, never an old audio anchor.
    if(!running){base.clock=clock;base.seconds=seconds;}
    this.last={clock:value,source:source?'audio':'monotonic',seconds,running,epoch};
    return value;
  }
}
