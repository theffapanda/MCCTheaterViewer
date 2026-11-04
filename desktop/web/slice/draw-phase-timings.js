// CPU intervals only. These marks do not wait for GPU completion or presentation.
export class DrawPhaseTimings {
 constructor({clock,frameId,requestId},now=()=>performance.now()){
  this.schema='halo3-draw-phase-timings/v1';
  this.clock=clock;this.frameId=frameId??null;this.requestId=requestId??null;
  this.phases=[];this.nativePhases=[];this.worldPassPhases=[];this.visibleWorldPhases=[];this.particleBatchPhases=[];
  this.now=now;this.last=now();this.startedAt=this.last;this.nativeLast=null;this.worldPassLast=null;this.visibleWorldLast=null;this.particleBatchLast=null;
 }
 mark(name){
  const at=this.now();this.phases.push({name,elapsedMs:Math.max(0,at-this.last)});this.last=at;
 }
 beginNative(){this.nativeLast=this.now();}
 nativeMark(name){
  if(this.nativeLast===null)return;
  const at=this.now();this.nativePhases.push({name,elapsedMs:Math.max(0,at-this.nativeLast)});this.nativeLast=at;
 }
 beginWorldPass(){this.worldPassLast=this.now();}
 worldPassMark(name,details=null){
  if(this.worldPassLast===null)return;
  const at=this.now();this.worldPassPhases.push({name,elapsedMs:Math.max(0,at-this.worldPassLast),...(details?{details}:{})});this.worldPassLast=at;
 }
 beginVisibleWorld(){this.visibleWorldLast=this.now();}
 visibleWorldMark(name,details=null){
  if(this.visibleWorldLast===null)return;
  const at=this.now();this.visibleWorldPhases.push({name,elapsedMs:Math.max(0,at-this.visibleWorldLast),...(details?{details}:{})});this.visibleWorldLast=at;
 }
 beginParticleBatch(){this.particleBatchLast=this.now();}
 particleBatchMark(name,details=null){
  if(this.particleBatchLast===null)return;
  const at=this.now();this.particleBatchPhases.push({name,elapsedMs:Math.max(0,at-this.particleBatchLast),...(details?{details}:{})});this.particleBatchLast=at;
 }
 finish(){
  return {schema:this.schema,clock:this.clock,frameId:this.frameId,requestId:this.requestId,
   totalMs:Math.max(0,this.last-this.startedAt),phases:this.phases.map(phase=>({...phase})),nativePhases:this.nativePhases.map(phase=>({...phase})),worldPassPhases:this.worldPassPhases.map(phase=>({...phase})),visibleWorldPhases:this.visibleWorldPhases.map(phase=>({...phase})),particleBatchPhases:this.particleBatchPhases.map(phase=>({...phase}))};
 }
}
