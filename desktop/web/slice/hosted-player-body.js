// Player bodies hosted in halo3.dll's own Havok world (native helper ops living-motion-create / living-motion-bake,
// desktop/native-physics/NativeLivingBipeds.cs).
//
// The engine moves a living player by handing its requested velocity to one rigid body (motion type 5,
// rotation locked, the biped definition's pill) and running the ground contact phase (218FFC) on the
// result. NativePlayerMotion computes that request exactly from the film's commands; with this producer
// the response comes from the same Havok world, not from the fitted contact model. Hosted against the
// engine's recorded body (Standoff bffc84a3, film owner, 1,557 ticks) the result equals halo3.dll's
// velocity on 1,305 ticks (p50 2.7e-5 wu/s) and its ground result on 1,552.
//
// Pose order: the engine evaluates the pose of tick t from that tick's own state (velocity, program, facing), and the
// pivot of tick t+1 reads it. A bake asks for poses of ticks it has not produced yet, so the pose system would read the
// film rows there, whose velocity and aim run late: against halo3.dll's own pelvis/foot markers (Standoff bffc84a3,
// film owner) those poses trail by ~2 ticks, and fed the engine's markers the chain equals the engine's local velocity
// (p90 1e-4). So each chunk is baked twice (twoPass, default): a trial (living-motion-trial, in a second session: a
// twin of the life built from the chain state the last real bake returned) gives the chunk's rows, the poses are
// evaluated with those rows in place, the trial rows are dropped and the chunk is baked for real with those poses.
// The trial runs in its own world because a twin beside the life's body meets it, and taking the body out of its world
// resets its contacts. The trial rows differ from the real ones only through the pivot term and the twin's new body,
// so the pose cache keeps poses evaluated from them.
// One native session per film. The whole per-tick chain runs in the helper (living-motion-bake,
// NativeLivingMotion.cs = NativePlayerMotion's hosted chain in C#): this side sends the film commands and
// the pivot pose offsets for a run of ticks and appends the rows it gets back, `chunk` ticks per exchange.
// (A bridge exchange from the 3D frame costs 18-55 ms in the viewer, 11-24, so one exchange per tick could
// not keep up; a 500-tick bake costs about 55 ms in the helper.) One life's body is in the world at a time:
// the helper parks the others, so lives at different film times never meet. Rows are produced up to
// `lead` ticks ahead of the reader's tick; callers read the film rows (or another source) until then.
export const HOSTED_PLAYER_BODY_CAPABILITY='living-biped/v1';
// One pose slice per rendered frame: the next animation frame when the realm is visible (so the bake takes at most
// sliceMs of each frame while a life catches up after a seek), a timer when it is hidden (animation frames stop there).
const defaultYieldFrame=()=>new Promise(resolve=>{
 const visible=typeof requestAnimationFrame==='function'&&typeof document!=='undefined'&&document.visibilityState!=='hidden';
 if(visible)requestAnimationFrame(()=>setTimeout(resolve,0));else setTimeout(resolve,16);
});
// Trial passes per chunk at most. The poses of a chunk depend on its rows (leg rate and walk weight follow the requested
// velocity, the facing and grounding follow the program) and the rows on the poses (pivot term), so one trial from
// film-driven poses is only the first step of a fixed point: on Standoff bffc84a3 (owner, ticks 124..156) the single
// trial's rows ran 0.2 wu/s slower than the rows finally baked and met a wall a tick early. The trial repeats with the
// poses its own rows gave until two successive pose sets agree to HOSTED_POSE_SETTLED wu, or this many times.
const HOSTED_POSE_PASSES=4,HOSTED_POSE_SETTLED=1e-4;
const poseDistance=(a,b)=>{let worst=0;
 for(let i=0;i<a.length;i++){const p=a[i],q=b[i];if(!p!==!q)return Infinity;if(!p)continue;
  for(const name of ['pelvis','leftFoot','rightFoot'])for(let k=0;k<3;k++)worst=Math.max(worst,Math.abs(p[name][k]-q[name][k]));}
 return worst;};
export class HostedPlayerBodies{
 constructor(native,config,{lead=600,chunk=300,twoPass=true,passes=HOSTED_POSE_PASSES,rewind=null,sliceMs=4,now=()=>performance.now(),yieldFrame=defaultYieldFrame}={}){
  if(typeof native!=='function'||!config?.mapSha256)throw Error('Native bridge and map identity required');
  // The host posts native-world-execute replies as raw JSON text ({__rawJson}, library.js), as the corpse bake reads them.
  const unwrap=async(name,args)=>{const r=await native(name,args);return r&&typeof r==='object'&&r.__rawJson!==undefined?JSON.parse(r.__rawJson):r;};
  Object.assign(this,{native:unwrap,config,lead,chunk,twoPass,passes:Number.isInteger(passes)&&passes>0?passes:HOSTED_POSE_PASSES,rewind,sliceMs,now,yieldFrame});this.posing=false;
  this.session=null;this.trialSession=null;this.trialOpening=null;this.opening=null;this.failed=null;this.active=null;this.tick=0;this.pumping=false;this.disposed=false;
  this.stats={opened:0,ticks:0,exchanges:0,ms:0,poseMs:0,trials:0,creates:0,removes:0,placements:0,swaps:0,refusals:0,lastMs:0};
 }
 get status(){return this.failed?'failed':this.session?'ready':this.opening?'opening':'idle';}
 async open(){
  if(this.session)return this.session;
  this.opening??=(async()=>{
   const opened=await this.native('native-world-open',{...this.config});this.stats.opened++;
   const capability=opened?.identity?.result?.livingBiped;
   if(typeof capability!=='string'||!capability.startsWith(HOSTED_PLAYER_BODY_CAPABILITY)){this.native('native-world-close',{session:opened?.session}).catch(()=>{});throw Error('Native helper without living bodies');}
   if(this.disposed){this.native('native-world-close',{session:opened.session}).catch(()=>{});throw Error('Hosted bodies disposed');}
   this.session=opened.session;this.capability=capability;return this.session;
  })();
  try{return await this.opening;}catch(error){this.failed=error.message;throw error;}
 }
 async execute(operations,session=this.session){
  const started=this.now();
  const r=await this.native('native-world-execute',{session,operations:operations.map((op,i)=>({id:i+1,...op}))});
  this.stats.exchanges++;this.stats.lastMs=this.now()-started;this.stats.ms+=this.stats.lastMs;
  if(r?.session!==session||r.results?.length!==operations.length||r.results.some(x=>!x.ok))throw Error('Native living-body operation failed');
  return r.results.map(x=>x.result);
 }
 // The trial world: a second session of the same map, holding nothing but the trial twin while it runs.
 async trialWorld(){
  if(this.trialSession)return this.trialSession;
  this.trialOpening??=(async()=>{
   const opened=await this.native('native-world-open',{...this.config});this.stats.opened++;
   if(this.disposed||typeof opened?.identity?.result?.livingBiped!=='string'){this.native('native-world-close',{session:opened?.session}).catch(()=>{});throw Error('Trial world unavailable');}
   return this.trialSession=opened.session;
  })();
  return this.trialOpening;
 }
 // entry: {motion (NativePlayerMotion, hosted), serial, bipedTag, last, poseLocal(tick) -> {pelvis, leftFoot,
 // rightFoot} in the body frame or null}. Produces rows up to `lead` ticks past the reader's tick (clamped to the
 // life) in the background; returns at once.
 request(entry,tick){
  if(this.failed||this.disposed||!entry?.motion?.hosted)return false;
  // Pose evaluation inside the pump reaches back here (bodyPoseHistory -> ownerSimEntry); only readers move the target.
  if(this.posing)return true;
  entry.hostedTarget=Math.min(entry.last??Infinity,tick+this.lead);this.wanted=entry;
  if(!this.pumping){this.pumping=true;this.pump().catch(error=>{this.failed=String(error?.message??error);this.onFailure?.(this.failed,this.wanted);}).finally(()=>{this.pumping=false;});}
  return true;
 }
 async pump(){
  await this.open();
  for(;;){
   const entry=this.wanted;if(!entry||this.disposed)return;
   // Refill a whole chunk at a time: the target moves with every frame, and topping it up each frame cost two
   // exchanges per 2-3 ticks in the viewer (11-25: 2,744 exchanges, median 2 ticks). Rows stay >= lead-chunk ahead.
   const m=entry.motion,due=entry.hostedTarget-m.next+1,toEnd=(entry.last??Infinity)-m.next+1;
   if(due<=0||(due<this.chunk&&due<toEnd&&m.next>m.begin+1)){if(this.wanted===entry)return;continue;}
   if(!entry.hostedLifetime){
    const lifetime='life-'+entry.serial;
    const [made]=await this.execute([{op:'living-motion-create',lifetime,bipedTagIndex:entry.bipedTag,begin:m.begin,start:m.hostedStart(),motion:m.hostedConstants()}]);
    entry.hostedLifetime=lifetime;entry.hostedState=made.state;this.stats.creates++;
   }
   const from=m.next,count=Math.min(this.chunk,entry.hostedTarget-from+1),commands=[];
   const command=c=>c?{yaw:c.yaw,throttle:[c.throttle?.[0]??0,c.throttle?.[1]??0],jump:!!c.jump,crouch:c.crouch??0,speedScale:c.speedScale??1,gravityScale:c.gravityScale??1,throwStart:!!c.throwStart}:null;
   // Through from+count-1: a tick reads its own command's throw edge (NativePlayerMotion.prepare).
   for(let t=from-2;t<=from+count-1;t++)commands.push(command(m.inputs(t)));
   // Pose evaluation runs on the render thread (bodyPoseHistory): a 300-tick chunk costs tens of ms, twice with the
   // trial pass, back to back while a life catches up after a seek. Evaluate in slices of sliceMs and give the frame
   // back between them so the work spreads over frames instead of stalling them.
   const evaluate=async()=>{const out=[];let t=from;
    while(t<from+count){const started=this.now();this.posing=true;
     try{do{let q=null;try{q=entry.poseLocal?.(t)??null;}catch{q=null;}out.push(q);t++;}while(t<from+count&&this.now()-started<this.sliceMs);}finally{this.posing=false;}
     this.stats.poseMs+=this.now()-started;this.stats.poseSlices=(this.stats.poseSlices??0)+1;
     if(t<from+count){await this.yieldFrame();if(this.disposed)return null;}}
    return out;};
   let poses=await evaluate();if(!poses)return;if(m.next!==from)continue;
   if(this.twoPass&&entry.poseLocal&&entry.hostedState){
    // Without a trial world (helper refused a second session) the chunk is baked once, as before.
    let session=null;try{session=await this.trialWorld();}catch{this.twoPass=false;this.stats.trialFailure=true;continue;}
    // Each pass: the rows these poses give, then the poses those rows give. What was integrated from the rows of the
    // pass before is forgotten first (rewind), and again once the trial rows are dropped.
    let stale=false;
    for(let pass=0;pass<this.passes;pass++){
     const [trial]=await this.execute([{op:'living-motion-trial',bipedTagIndex:entry.bipedTag,motion:m.hostedConstants(),state:entry.hostedState,from,commandsFrom:from-2,commands,poses}],session);
     if(this.disposed)return;if(!entry.hostedLifetime||m.next!==from){stale=true;break;}
     m.appendBaked(trial);this.stats.trials++;this.rewind?.(entry,from);
     let next=null;try{next=await evaluate();}finally{if(!this.disposed){m.discardBaked(from);this.rewind?.(entry,from);}}
     if(!next)return;
     const moved=poseDistance(poses,next);poses=next;this.stats.poseMoved=moved;
     if(moved<=HOSTED_POSE_SETTLED)break;
    }
    if(stale)continue;
   }
   const [rows]=await this.execute([{op:'living-motion-bake',lifetime:entry.hostedLifetime,from,commandsFrom:from-2,commands,poses}]);
   m.appendBaked(rows);entry.hostedState=rows.state;this.rewind?.(entry,from);
   this.stats.ticks+=rows.count;this.stats.placements+=rows.placements;this.stats.swaps+=rows.swaps;this.stats.refusals+=rows.refusals;
  }
 }
 forget(entry){if(this.wanted===entry)this.wanted=null;if(entry?.hostedLifetime&&this.session&&!this.disposed){const lifetime=entry.hostedLifetime;entry.hostedLifetime=null;this.execute([{op:'living-motion-remove',lifetime}]).catch(()=>{});}}
 dispose(){
  this.disposed=true;this.wanted=null;const close=session=>session&&this.native('native-world-close',{session}).catch(()=>{});
  if(this.session)close(this.session);else this.opening?.then(close,()=>{});
  if(this.trialSession)close(this.trialSession);else this.trialOpening?.then(close,()=>{});
 }
}
