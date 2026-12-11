// Reconstruct the pose held before a state change, never an old timestamp with
// present-day inputs. Retail 22ED18 consumes original/current node arrays.
// The caller owns historical inputs and pose composition; this class owns its
// snapshots. An interrupted transition captures the already blended result.
// Historical composition must use the same presentation sampling as the actor
// root. Holding replicated aim here makes the torso jump at each aim packet
// while its root and helmet turn smoothly. Ordered replay remains outside this
// history path; snapshots always represent a complete presented tick.
export function historicalBodySample(playback,track,clock,rate,samplingOptions={}){
 return playback.sampleTrack(track,clock,{interpolateAim:true,...samplingOptions,rate,order:Infinity});
}
export class BodyPoseHistory {
 constructor({stateAt,evaluate,copy,blend,rate=60,seconds=Math.fround(8/30),limit=64}){
  Object.assign(this,{stateAt,evaluate,copy,blend,rate,seconds,limit});this.captures=new Map();
 }
 // Forget the poses captured at edges from `clock` on (the inputs they were evaluated from changed).
 rewind(clock){for(const edge of this.captures.keys())if(edge>=clock)this.captures.delete(edge);}
 at(clock){
  const pending=[];let state=this.stateAt(clock),time=clock,pose;
  if(!state)return null;
  for(;;){
   const edge=state.changeClock,transition=state.fromMode!=null&&state.fromMode!==state.mode&&Number.isFinite(edge);
   const weight=transition?Math.min(1,Math.max(0,Math.fround(Math.fround((time-edge+1)/this.rate)/this.seconds))):1;
   if(weight>=1){pose=this.evaluate(time,state);break;}
   const captured=this.captures.get(edge);
   if(captured){pose=this.blend(this.copy(captured),this.evaluate(time,state),weight);break;}
   const previous=this.stateAt(edge-1);
   if(!previous){pose=this.evaluate(time,state);break;}
   pending.push({time,state,weight,edge});time=edge-1;state=previous;
  }
  while(pending.length){const next=pending.pop();
   if(!pose)return null;
   const captured=this.copy(pose);this.captures.set(next.edge,captured);
   if(this.captures.size>this.limit)this.captures.delete(this.captures.keys().next().value);
   pose=this.blend(this.copy(captured),this.evaluate(next.time,next.state),next.weight);
  }
  return pose;
 }
}
