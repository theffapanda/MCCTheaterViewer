// Main-thread preparation may yield only after callers restore presentation
// state. Atomic geometry/driver operations are never interrupted midway.
let taskChannel=null;const taskContinuations=[];
export function waitForPreparationTask(){
 // Message tasks avoid nested timer clamps and allow rendering between slices.
 // Native scheduler.yield prioritizes its continuations; sustained preparation
 // can delay RAF despite short slices. Keep that priority boost out of this path.
 // Real browser workers may use the same task queue between physics batches.
 // Node imports retain the timer fallback rather than holding open MessagePorts.
 const browserWorker=typeof WorkerGlobalScope==='function'&&typeof self!=='undefined'&&self instanceof WorkerGlobalScope;
 if((typeof window==='undefined'&&!browserWorker)||typeof MessageChannel!=='function')return new Promise(resolve=>setTimeout(resolve,0));
 if(!taskChannel){taskChannel=new MessageChannel();taskChannel.port1.onmessage=()=>taskContinuations.shift()?.();}
 return new Promise(resolve=>{
  // Delivery is a future task. A failed post must not leave a queued waiter.
  taskChannel.port2.postMessage(0);taskContinuations.push(resolve);
 });
}
export class PreparationScheduler {
 constructor({budgetMs=7,now=()=>performance.now(),wait=waitForPreparationTask,beforeYield=()=>{},check=()=>{},onYield=()=>{}}={}){
  Object.assign(this,{budgetMs,now,wait,beforeYield,check,onYield});this.started=this.sliceStart=now();this.yields=0;this.maxSliceMs=0;
 }
 checkpoint(stage){
  this.check();const elapsed=this.now()-this.sliceStart;this.maxSliceMs=Math.max(this.maxSliceMs,elapsed);
  if(elapsed<this.budgetMs)return null;
  this.beforeYield();this.maxSliceMs=Math.max(this.maxSliceMs,this.now()-this.sliceStart);this.yields++;this.onYield(this.snapshot(stage));
  return this.wait().then(()=>{this.check();this.sliceStart=this.now();});
 }
 snapshot(stage){return {stage,yields:this.yields,budgetMs:this.budgetMs,maxSliceMs:this.maxSliceMs,elapsedMs:this.now()-this.started};}
}
