// CPU intervals only. These marks do not wait for GPU completion or presentation.
// GPU time of a draw (EXT_disjoint_timer_query_webgl2, TIME_ELAPSED): begin/end around the draw, results read on later
// draws without a sync (QUERY_RESULT_AVAILABLE is answered from the command stream). One query may be active at a
// time; a token's ms stays null until its result arrives, and every token of a disjoint period is discarded.
// Tokens are plain objects ({ms, frame, disjoint}): the draw timings that carry them cross to the page by structured
// clone, and a WebGLQuery inside them broke every state post (11-20 gate). The queries live here, in the entries.
export class GpuTimer {
 constructor(gl){this.gl=gl;this.ext=gl?.getExtension?.('EXT_disjoint_timer_query_webgl2')??null;this.supported=!!this.ext;this.pending=[];this.active=null;this.stats={begun:0,resolved:0,disjoint:0,dropped:0};}
 begin(){if(!this.ext)return null;if(this.active)this.end(this.active.token);const gl=this.gl,query=gl.createQuery();if(!query)return null;try{gl.beginQuery(this.ext.TIME_ELAPSED_EXT,query);}catch{gl.deleteQuery(query);return null;}const token={ms:null,frame:this.stats.begun++,disjoint:false};this.active={token,query};return token;}
 end(token){if(!token||this.active?.token!==token)return;try{this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);}catch{}this.pending.push(this.active);this.active=null;}
 // Resolve finished queries (oldest first); an entry is polled only once two more draws were begun after it.
 poll(){if(!this.ext||!this.pending.length)return;const gl=this.gl;if(gl.getParameter(this.ext.GPU_DISJOINT_EXT)){this.stats.disjoint++;for(const e of this.pending){e.token.ms=null;e.token.disjoint=true;gl.deleteQuery(e.query);}this.pending.length=0;return;}
  while(this.pending.length){const e=this.pending[0];if(this.stats.begun-e.token.frame<2)break;let available=false;try{available=gl.getQueryParameter(e.query,gl.QUERY_RESULT_AVAILABLE);}catch{available=true;}if(!available)break;
   try{e.token.ms=gl.getQueryParameter(e.query,gl.QUERY_RESULT)/1e6;this.stats.resolved++;}catch{e.token.ms=null;this.stats.dropped++;}gl.deleteQuery(e.query);this.pending.shift();}
  if(this.pending.length>16){const e=this.pending.shift();gl.deleteQuery(e.query);this.stats.dropped++;}}
}
export class DrawPhaseTimings {
 constructor({clock,frameId,requestId},now=()=>performance.now()){
  this.schema='halo3-draw-phase-timings/v1';
  this.clock=clock;this.frameId=frameId??null;this.requestId=requestId??null;
  this.phases=[];this.nativePhases=[];this.worldPassPhases=[];this.visibleWorldPhases=[];this.particleBatchPhases=[];
  this.now=now;this.last=now();this.startedAt=this.last;this.nativeLast=null;this.worldPassLast=null;this.visibleWorldLast=null;this.particleBatchLast=null;
  // The draw's GPU timer token (GpuTimer.begin), when the renderer has the extension; its ms arrives on a later draw.
  this.gpu=null;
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
   totalMs:Math.max(0,this.last-this.startedAt),gpu:this.gpu,phases:this.phases.map(phase=>({...phase})),nativePhases:this.nativePhases.map(phase=>({...phase})),worldPassPhases:this.worldPassPhases.map(phase=>({...phase})),visibleWorldPhases:this.visibleWorldPhases.map(phase=>({...phase})),particleBatchPhases:this.particleBatchPhases.map(phase=>({...phase}))};
 }
}
