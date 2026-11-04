// Graph manager cross-fade record, manager +0x68 (retail halo3.dll b209d845):
// elapsed f32 +0, duration f32 +4, curve u16 +8, flags u16 +0xA (bit 0 counts up,
// bit 1 done). 22D658 zeroes elapsed/duration/flags; no writer of the curve word exists,
// so unit records keep the object's zero fill (curve 0, linear).
//  * 22DFC0 (via 3456CC, and 22E044 directly): snapshot the object's nodes (+0x134 ->
//    +0x130) and start a fade, unless a running fade has longer left.
//  * 26D514: (re)start keeping the old ratio, then one immediate 26D5D0 step.
//  * 26D5D0: elapsed moves by the tick length (time globals +8).
//  * 347ED2..347EEA: the object update steps the record before the type updates and
//    clears it once done.
//  * 26D668: the blend ratio, curves 1..4 (3x^2-2x^3, 6x^5-15x^4+10x^3, 1-(x-1)^2,
//    1-(1-x)^3), otherwise linear; clamped to [0,1].
const f=Math.fround,EPS=f(1e-4);
const clear=r=>{r.elapsed=0;r.duration=0;r.flags=0;};
export function initializeNativeGraphTransition(){return {elapsed:0,duration:0,curve:0,flags:0};}
export function advanceNativeGraphTransition(r,dt){
 if(r.duration===0||(r.flags&2))return false;
 if(r.flags&1){
  r.elapsed=f(f(dt)+r.elapsed);
  if(r.elapsed>=f(r.duration-EPS)){r.elapsed=r.duration;r.flags|=2;}
 }else{
  r.elapsed=f(r.elapsed-f(dt));
  if(EPS>=r.elapsed){r.elapsed=0;r.flags|=2;}
 }
 return true;
}
export function nativeGraphTransitionRatio(r){
 if(r.duration===0)return 0;
 let x=r.duration>EPS?f(r.elapsed/r.duration):0;
 switch(r.curve){
  case 1:{const x2=f(x*x);x=f(f(x2*3)-f(f(x2+x2)*x));break;}
  case 2:{const a=f(f(x*x)*x);x=f(f(f(f(f(a*x)*6)*x)-f(f(a*15)*x))+f(a*10));break;}
  case 3:{const d=f(x-1);x=f(1-f(d*d));break;}
  case 4:{const d=f(1-x);x=f(1-f(f(d*d)*d));break;}
 }
 const m=x>0?x:0;
 return 1>m?m:1;
}
export function startNativeGraphTransitionRecord(r,up,seconds,dt){
 seconds=f(seconds);const dir=up?1:0;
 if(!(seconds>EPS)){clear(r);return;}
 if(r.duration!==0&&dir===((r.flags&1)?1:0)&&EPS>Math.abs(f(seconds-r.duration)))return;
 const elapsed=r.duration!==0?f(nativeGraphTransitionRatio(r)*seconds):dir?0:seconds;
 r.flags=dir;r.elapsed=elapsed;r.duration=seconds;
 if(!advanceNativeGraphTransition(r,dt))clear(r);
}
// Returns true when the node snapshot was taken and the fade started.
export function beginNativeGraphTransition(r,seconds,nodeCount,dt){
 seconds=f(seconds);
 if(!(nodeCount>0)||!(seconds>0))return false;
 if(r.duration!==0&&!(r.flags&2)){
  const remaining=(r.flags&1)?f(r.duration-r.elapsed):r.elapsed;
  if(!(seconds>=remaining))return false;
 }
 clear(r);
 startNativeGraphTransitionRecord(r,true,seconds,dt);
 return true;
}
export function tickNativeGraphTransition(r,dt){
 const active=advanceNativeGraphTransition(r,dt);
 if(r.flags&2)clear(r);
 return active;
}
