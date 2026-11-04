// Own recovered camera checkpoints between native submissions. The caller must
// supply engine update events and a checkpoint at discontinuities; film ticks
// alone do not establish either a camera reset or GPU meter scheduling.
export class NativeFrameState {
 constructor(){this.views=new Map();this.clock=null;this.grading=null;this.identity=null;this.failed=false;}
 restore({identity,gradingClock,grading,views}){
  if(typeof identity!=='string'||!identity||typeof gradingClock?.initialized!=='boolean'||!Number.isFinite(gradingClock.lastSeconds)||!Array.isArray(views)||!views.length)throw Error('Explicit native frame checkpoint required');
  if(!grading?.lifecycle||grading.volumes?.length!==2)throw Error('Shared native grading checkpoint required');
  const next=new Map();
  for(const v of views){
   if(typeof v.id!=='string'||!v.id||next.has(v.id)||!v.cameraState||typeof v.gradingHeader!=='string')throw Error('Unique native view checkpoints required');
   next.set(v.id,structuredClone({cameraState:v.cameraState,gradingHeader:v.gradingHeader}));
  }
  this.identity=identity;this.clock=structuredClone(gradingClock);this.grading=structuredClone(grading);this.views=next;this.failed=false;
 }
 submit(identity,viewId,input,render){
  if(this.failed)throw Error('Native frame failed; restore its CPU checkpoint and GPU meter resources before retry');
  const view=this.views.get(viewId);
  if(identity!==this.identity||!view||!this.clock)throw Error('Matching native frame/view checkpoint required');
  if(typeof input?.updateCamera!=='boolean'||typeof render!=='function')throw Error('Explicit native camera update event required');
  for(const key of ['state','gradingCheckpoint','gradingState','gradingClock'])if(key in input)throw Error('Native checkpoint fields belong to frame state');
  // RVA 2877ec compares a per-view header; 2a7b94 mutates global LUT pairs.
  const packet={...input,state:structuredClone(view.cameraState),gradingCheckpoint:structuredClone({...this.grading,header:view.gradingHeader}),gradingClock:structuredClone(this.clock)};
  try{
   const result=render(packet);
   if(!result?.cameraState||!result.gradingState?.lifecycle||result.gradingState.volumes?.length!==2||typeof result.gradingState.header!=='string'||typeof result.gradingClock?.initialized!=='boolean'||!Number.isFinite(result.gradingClock.lastSeconds))throw Error('Native renderer did not return complete checkpoints');
   this.views.set(viewId,structuredClone({cameraState:result.cameraState,gradingHeader:result.gradingState.header}));
   this.grading=structuredClone({lifecycle:result.gradingState.lifecycle,volumes:result.gradingState.volumes});
   this.clock=structuredClone(result.gradingClock);
   return result;
  }catch(error){this.failed=true;throw error;}
 }
 snapshot(){
  if(this.failed||this.identity===null)throw Error('Valid native frame checkpoint unavailable');
  return structuredClone({identity:this.identity,gradingClock:this.clock,grading:this.grading,views:Array.from(this.views,([id,v])=>({id,...v}))});
 }
}
