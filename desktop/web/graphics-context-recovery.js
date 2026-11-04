/* Page-wide recovery for Three and independently owned native WebGL resources.
 * A restored context invalidates both owners, so recovery rebuilds the page. */
(function(root){
 'use strict';
 const resumeKey='halo.graphics-recovery.resume.v1',budgetKey='halo.graphics-recovery.budget.v1',retryWindowMs=120000;
 const observations=new Map(),lostCanvases=new Set();
 let configuration=null,lost=false,restored=false,reloadIssued=false,disposed=false,waitingNotified=false;
 let lossSnapshot=null;
 let status={state:'idle',reason:null};
 const reasonPrefix='Graphics recovery could not complete. Reopen the replay';
 function report(reason){
  status={state:'blocked',reason};
  try{configuration?.onBlocked?.(reason);}catch(error){root.console?.error?.('Graphics recovery status callback failed',error);}
 }
 function notifyWaiting(){
  if(!configuration||waitingNotified||disposed)return;
  waitingNotified=true;status={state:'waiting',reason:'Graphics context interrupted. Waiting for recovery…'};
  try{configuration.onWaiting?.(status.reason);}catch(error){root.console?.error?.('Graphics recovery waiting callback failed',error);}
 }
 function identityValid(identity){return identity&&typeof identity.filmSha256==='string'&&identity.filmSha256.length>0&&typeof identity.mapSha256==='string'&&identity.mapSha256.length>0;}
 function sameIdentity(a,b){return identityValid(a)&&identityValid(b)&&a.filmSha256===b.filmSha256&&a.mapSha256===b.mapSha256;}
 function validSnapshot(value){
  return value&&typeof value==='object'&&Number.isFinite(value.clock)&&(value.order===null||Number.isFinite(value.order))&&
   (typeof value.selected==='string'||Number.isInteger(value.selected))&&['2d','orbit','first','third'].includes(value.view);
 }
 function storage(){return root.sessionStorage;}
 function captureSnapshot(){
  if(lossSnapshot)return true;
  try{
   const snapshot=configuration.snapshot();
   if(!validSnapshot(snapshot))throw Error('the current replay position is unavailable');
   lossSnapshot=JSON.parse(JSON.stringify(snapshot));
   if(!validSnapshot(lossSnapshot))throw Error('the replay position could not be saved');
   return true;
  }catch(error){report(reasonPrefix+'; '+(error?.message||'the replay position is unavailable')+'.');return false;}
 }
 function recover(){
  if(!configuration||!lost||!restored||reloadIssued||disposed||status.state==='blocked')return;
  if(!identityValid(configuration.identity)){report(reasonPrefix+'; the film and map identity are unavailable.');return;}
  try{
   const now=Date.now(),savedBudget=storage().getItem(budgetKey);
   let budget=null;
   if(savedBudget){try{budget=JSON.parse(savedBudget);}catch{throw Error('the automatic recovery history is unreadable');}}
   if(budget&&(budget.version!==1||!Number.isFinite(budget.at)))throw Error('the automatic recovery history is invalid');
   // A backwards system clock also retains the bound instead of resetting it.
   if(budget&&now-budget.at<retryWindowMs){report(reasonPrefix+'; another graphics interruption occurred within two minutes.');return;}
   const token=JSON.stringify({version:1,url:root.location.href,identity:configuration.identity,at:now,snapshot:lossSnapshot});
   const copy=JSON.parse(token);
   if(!validSnapshot(copy.snapshot))throw Error('the replay position could not be saved');
   storage().setItem(resumeKey,token);
   storage().setItem(budgetKey,JSON.stringify({version:1,at:now}));
   reloadIssued=true;status={state:'reloading',reason:'Restoring replay graphics…'};
   root.location.reload();
  }catch(error){
   // Do not leave a resume token behind when persistence/reload failed.
   try{storage().removeItem(resumeKey);}catch{}
   report(reasonPrefix+'; '+(error?.message||'recovery storage is unavailable')+'.');
  }
 }
 function onLost(event){
  event.preventDefault();
  if(disposed||reloadIssued||status.state==='blocked')return;
  lost=true;restored=false;lostCanvases.add(event.currentTarget);
  if(configuration&&captureSnapshot())notifyWaiting();
 }
 function onRestored(event){
  if(disposed||!lost||reloadIssued||status.state==='blocked')return;
  if(!lostCanvases.delete(event.currentTarget))return;
  restored=lostCanvases.size===0;recover();
 }
 function observe(canvas){
  if(disposed)throw Error('Graphics recovery has been disposed');
  if(!canvas||typeof canvas.addEventListener!=='function'||typeof canvas.removeEventListener!=='function')throw Error('Graphics recovery requires a canvas event target');
  if(!observations.has(canvas)){
   canvas.addEventListener('webglcontextlost',onLost,false);canvas.addEventListener('webglcontextrestored',onRestored,false);observations.set(canvas,true);
  }
  return ()=>{if(observations.delete(canvas)){canvas.removeEventListener('webglcontextlost',onLost,false);canvas.removeEventListener('webglcontextrestored',onRestored,false);}};
 }
 function takeResume(){
  if(!configuration||disposed)return null;
  try{
   const text=storage().getItem(resumeKey);
   if(!text)return null;
   // Consume before parsing or handing state to callers; failed application must
   // never produce an automatic resume loop on the next startup.
   storage().removeItem(resumeKey);
   const token=JSON.parse(text),age=Date.now()-token.at;
   if(token.version!==1||token.url!==root.location.href||!sameIdentity(token.identity,configuration.identity)||
      !Number.isFinite(token.at)||age<0||age>900000||!validSnapshot(token.snapshot))return null;
   return token.snapshot;
  }catch(error){root.console?.error?.('Graphics recovery resume could not be read',error);return null;}
 }
 function configure(options){
  if(disposed)throw Error('Graphics recovery has been disposed');
  if(!options||typeof options.snapshot!=='function')throw Error('Graphics recovery requires a replay snapshot callback');
  configuration={...options,identity:options.identity?{...options.identity}:null};
  if(lost&&status.state!=='blocked'&&captureSnapshot()){notifyWaiting();recover();}
  return api;
 }
 function dispose(){
  if(disposed)return;
  disposed=true;
  for(const canvas of observations.keys()){canvas.removeEventListener('webglcontextlost',onLost,false);canvas.removeEventListener('webglcontextrestored',onRestored,false);}
  observations.clear();lostCanvases.clear();configuration=null;root.removeEventListener?.('pagehide',dispose);status={state:'disposed',reason:null};
 }
 const api={configure,observe,takeResume,dispose,get pending(){return lost&&!disposed;},get status(){return {...status};},retryWindowMs};
 root.addEventListener?.('pagehide',dispose);root.HaloGraphicsRecovery=api;
})(window);
