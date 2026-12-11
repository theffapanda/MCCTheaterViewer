// One posed world per tick (docs/threading-plan.md, Stage 4 item 1).
//
// A draw has a world side and a view side. The world side (actor poses and corpse physics, the
// tick's effect timelines, machines, scenario probes, uncullled object lighting) depends on the
// replay tick and on what is loaded; it never depends on the camera or on which player is
// followed. The view side (camera, first-person rig, HUD, targeting, exposure, submission) is
// what differs between two views of one tick: a multi-view tile, the main view after a paused
// camera move, a focus change at the same clock.
//
// worldTickKey names every world-side input of a frame packet. WorldTickState remembers the last
// complete presentation and answers whether a draw may keep that world and run its view side only.
// A presentation is complete when nothing world-side was still being prepared (no corpse bake
// outstanding). Anything asynchronous that changes the loaded world (scene, effect resources,
// actor set) calls invalidate(), which retires the presentation whatever its key.
//
// Import-free on purpose: preview.js imports it and the offline test loads it directly.
export function worldTickKey(frame,context={}){
 if(!frame)return null;
 // The posed actor set is the packet's track list (id + lifetime); the packet order is not world
 // state (assignReplayActors keeps a lifetime on its rig across reorders).
 const tracks=Array.isArray(frame.tracks)?frame.tracks.map(t=>(t?.id??'')+'/'+(t?.lifetime??'')).sort().join(','):'';
 const environment=context.environment??null;
 return JSON.stringify([
  frame.clock,Number.isFinite(frame.order)?frame.order:'end',frame.pipeline?.epoch??null,
  context.detailed!==false,context.strict===true,context.inspection===true,
  frame.animationFidelityMode??null,frame.playerModels!==false,!!frame.preparationRequired,
  frame.visuals?.url??null,frame.visuals?.revision??null,
  frame.nativePoseIdentity?.filmSha256??null,frame.nativePoseIdentity?.mapSha256??null,
  tracks,
  // World-side inputs that arrive asynchronously but are read by the pose block: the overlay
  // environment (placed objects' collision) and the recorder simulation / weapon state.
  environment?[environment.ready===true,environment.models===true,environment.collisionRevision??null,environment.rangeKey??null]:null,
  frame.recorderFire?1:0,frame.weaponState?1:0,
 ]);
}
function tickOf(frame){return [frame?.clock??null,Number.isFinite(frame?.order)?frame.order:'end',frame?.pipeline?.epoch??null];}
function sameTick(a,b){return a[0]===b[0]&&a[1]===b[1]&&a[2]===b[2];}
export class WorldTickState{
 constructor(){
  this.presented=null;this.revision=0;this.last=null;
  this.stats={decisions:0,reused:0,reusedTiles:0,reusedMain:0,presentations:0,incompletePresentations:0,misses:{},invalidations:{}};
 }
 // Something asynchronous changed the loaded world (scene generation, effect resources, actor
 // assignment, materials): no draw may keep the last presentation's world.
 invalidate(reason='changed'){this.revision++;this.stats.invalidations[reason]=(this.stats.invalidations[reason]||0)+1;this.last=null;}
 // tile: a multi-view tile draw; pending: the previous draw of this frame returned before presenting
 // (its world side must complete); enabled: the tick-reuse flags.
 decide(frame,context={},{tile=false,pending=false,enabled=true}={}){
  const presented=this.presented;let reason=null,key=null;
  if(!enabled)reason='disabled';
  else if(!frame)reason='no-frame';
  else if(!presented)reason='no-presentation';
  else if(pending)reason='pending';
  else if(!presented.complete)reason='incomplete';
  else if(presented.revision!==this.revision)reason='invalidated';
  else if(presented.scene!==(context.scene??null))reason='scene';
  else if(!sameTick(presented.tick,tickOf(frame)))reason='tick';
  else{key=worldTickKey(frame,context);if(presented.key!==key)reason='inputs';}
  const reuse=reason===null;
  this.stats.decisions++;
  if(reuse){this.stats.reused++;if(tile)this.stats.reusedTiles++;else this.stats.reusedMain++;}
  else this.stats.misses[reason]=(this.stats.misses[reason]||0)+1;
  this.last={reuse,reason,tile};
  return this.last;
 }
 // Record the presentation a full draw just made. complete=false (a corpse bake is still
 // outstanding at this tick) keeps the next draw on the full path.
 present(frame,context={},{complete=true}={}){
  this.presented={key:worldTickKey(frame,context),tick:tickOf(frame),scene:context.scene??null,revision:this.revision,complete,clock:frame?.clock??null};
  this.stats.presentations++;if(!complete)this.stats.incompletePresentations++;
  return this.presented;
 }
 snapshot(){
  const p=this.presented;
  return {revision:this.revision,presented:p?{clock:p.clock,tick:[...p.tick],complete:p.complete,revision:p.revision}:null,last:this.last?{...this.last}:null,
   stats:{...this.stats,misses:{...this.stats.misses},invalidations:{...this.stats.invalidations}}};
 }
}
