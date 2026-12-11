// SPDX-License-Identifier: GPL-3.0-or-later
// Map objects held by breakable hinges (devices.json `hinged`, MachineAssets.Hinged): a crate or scenery whose model
// damage info names physics-model constraints. Its damage section's instant response "loosen entire group" frees the
// limited hinges of that constraint group (rigid until then), and the bodies they hold swing under gravity between the
// hinges' authored limits: the Last Resort crane arm that lies flat once its pin is destroyed, awnings that drop.
//
// What is the game's: which hinges a response frees, their axes, pivots and limits, each body's mass, centre of mass and
// inertia tensor, the region state the response sets, and the film event that delivered the response
// (damage_section_response on the object's datum).
// What is not: the motion between release and rest. The game integrates these bodies in Havok; this integrates each
// hinge as a rigid pendulum about its axis (gravity torque of the body's own mass about the pivot, the rigid body's
// angular damping, limits as inelastic stops) and ignores the reaction between linked bodies. The rest pose is the
// hinge limit gravity drives the body to, as in the game for bodies that do not collide with the environment
// (rigid body flag "does not interact with environment", set on these bodies).
import * as T from './three.module.js';

const GRAVITY=4.1712;// world units / s^2 (global physics gravity)
const MAX_TICKS=1800;
const REST_SPEED=1e-4;
const vec=(v,keys)=>new T.Vector3(v[keys[0]],v[keys[1]],v[keys[2]]);
const ijk=v=>vec(v,['I','J','K']),xyz=v=>vec(v,['X','Y','Z']);
const matrix=a=>new T.Matrix4().fromArray(a);
const radians=degrees=>degrees*Math.PI/180;

// The hinges an instant response frees, parent hinges first. response: damage.DamageSections[s].InstantResponses[r].
export function loosenedHinges(hinged,sectionIndex,responseIndex){
 const response=hinged.damage?.DamageSections?.[sectionIndex]?.InstantResponses?.[responseIndex];
 if(!response||!/^Loosen/.test(String(response.ConstraintDamageType)))return null;
 const group=response.ConstraintGroupName,whole=response.ConstraintDamageType==='LoosenEntireGroup';
 // "Loosen one of group" frees one constraint of the group (the engine draws it by the constraints' probability scales):
 // known only when the group holds one.
 const constraints=(hinged.damage.DamageConstraints||[]).filter(c=>c.Type==='LimitedHinge'&&c.DamageConstraintGroupName===group);
 if(!whole&&constraints.length!==1)return null;
 const hinges=[];
 for(const c of constraints){
  const h=hinged.physics.limitedHinges?.[c.Index];if(!h||h.Name!==c.PhysicsModelConstraintName)return null;
  const renderNode=name=>hinged.nodes.findIndex(n=>n.name===name);
  const a=renderNode(hinged.physics.nodes[h.NodeA]?.Name),b=renderNode(hinged.physics.nodes[h.NodeB]?.Name);if(a<0||b<0)return null;
  // The hinge is authored between bodies A and B in either order; the body that swings is the render child. With the
  // child as body A the frame in the parent is B's and the angle (B about A) changes sign.
  const reversed=hinged.nodes[a].parent===b;if(!reversed&&hinged.nodes[b].parent!==a)return null;
  const moving=reversed?h.NodeA:h.NodeB,body=(hinged.physics.rigidBodies||[]).find(x=>x.Node===moving&&x.MotionType!=='Fixed'&&x.MotionType!=='Keyframed')??(hinged.physics.rigidBodies||[]).find(x=>x.Node===moving);if(!body||!(body.Mass>0))return null;
  if(reversed){hinges.push({name:h.Name,parent:b,node:a,axis:ijk(h.BUp).normalize(),pivot:xyz(h.BPosition),childAxis:ijk(h.AUp).normalize(),
   lower:-radians(h.LimitAngleBounds.Upper),upper:-radians(h.LimitAngleBounds.Lower),mass:body.Mass,damping:body.AngularDampening||0,centre:ijk(body.CenterOfMass),
   inertia:new T.Matrix3().set(body.InertiaTensorX.I,body.InertiaTensorX.J,body.InertiaTensorX.K,body.InertiaTensorY.I,body.InertiaTensorY.J,body.InertiaTensorY.K,body.InertiaTensorZ.I,body.InertiaTensorZ.J,body.InertiaTensorZ.K)});continue;}
  hinges.push({name:h.Name,parent:a,node:b,axis:ijk(h.AUp).normalize(),pivot:xyz(h.APosition),childAxis:ijk(h.BUp).normalize(),
   lower:radians(h.LimitAngleBounds.Lower),upper:radians(h.LimitAngleBounds.Upper),mass:body.Mass,damping:body.AngularDampening||0,centre:ijk(body.CenterOfMass),
   inertia:new T.Matrix3().set(body.InertiaTensorX.I,body.InertiaTensorX.J,body.InertiaTensorX.K,body.InertiaTensorY.I,body.InertiaTensorY.J,body.InertiaTensorY.K,body.InertiaTensorZ.I,body.InertiaTensorZ.J,body.InertiaTensorZ.K)});
 }
 if(!hinges.length)return null;
 // Parents before children (a child hinge's node hangs off a parent hinge's node).
 const depth=h=>{let d=0;for(let n=hinged.nodes[h.node].parent;n>=0;n=hinged.nodes[n].parent)d++;return d;};
 hinges.sort((p,q)=>depth(p)-depth(q));
 return {hinges,region:response.Region&&response.Region!=='invalid'?response.Region:null,newState:response.NewState??null,delay:response.ResponseDelay||0};
}
// Nodes of a region the response puts in a state that has no permutation (model variant state with permutation index
// -1): the region's geometry is not drawn. Only nodes no other region's geometry follows.
export function hiddenRegionNodes(hinged,loosened){
 if(!loosened.region)return null;
 const region=(hinged.variants?.[0]?.Regions||[]).find(r=>r.Name===loosened.region);
 const state=(region?.Permutations?.[0]?.States||[]).find(s=>s.State2===loosened.newState);
 if(!state||state.ModelPermutationIndex!==-1)return null;
 const nodesOf=b=>b.nodeIndex!=null?[b.nodeIndex]:b.vertexNodes?[...new Set(b.vertexNodes)]:b.skinNodes?[...new Set(b.skinNodes)]:[];
 const kept=new Set(hinged.bindings.filter(b=>b.region!==loosened.region).flatMap(nodesOf));
 const hidden=[...new Set(hinged.bindings.filter(b=>b.region===loosened.region).flatMap(nodesOf))].filter(n=>!kept.has(n));
 return hidden.length?hidden:null;
}
// Model-space node worlds with each hinge at its angle (radians, right handed about the hinge axis in the parent node's
// space, zero = the bind pose). hiddenNodes: nodes drawn collapsed to a point (a region state without a permutation).
export function hingedNodeWorlds(hinged,hinges,angles,hiddenNodes=null){
 const local=hinged.nodes.map(n=>matrix(n.local));
 hinges.forEach((h,i)=>{
  const turn=new T.Matrix4().makeTranslation(h.pivot.x,h.pivot.y,h.pivot.z).multiply(new T.Matrix4().makeRotationAxis(h.axis,angles[i])).multiply(new T.Matrix4().makeTranslation(-h.pivot.x,-h.pivot.y,-h.pivot.z));
  local[h.node]=turn.multiply(local[h.node]);
 });
 const world=[];
 const visit=i=>world[i]??=(hinged.nodes[i].parent<0?local[i].clone():visit(hinged.nodes[i].parent).clone().multiply(local[i]));
 hinged.nodes.forEach((_,i)=>visit(i));
 if(hiddenNodes)for(const i of hiddenNodes)world[i]=world[i].clone().multiply(new T.Matrix4().makeScale(.001,.001,.001));
 return world;
}
// The swing as one angle per hinge per tick from release (frame 0 = the bind pose) to rest. worldMatrix: the object's
// placement (gravity is the world's -z). Deterministic; cached by the caller.
// A body balanced on its hinge at a limit (an upright drop bridge: centre of mass over the pivot, gravity holding it
// against the stop by a hair) does not start under gravity alone; the game's release comes with the damage that broke
// the latch. Such a swing is started TIP radians inside the hinge's range, and kept if it then falls.
const TIP=radians(3);
export function hingedSwing(hinged,loosened,worldMatrix,rate=60){
 const still=swingFrom(hinged,loosened,worldMatrix,rate,null);
 if(still.frames.length>6||still.frames.at(-1).some(a=>Math.abs(a)>1e-4))return still;
 const start=loosened.hinges.map(h=>h.upper<=1e-6&&h.lower<-TIP?-TIP:h.lower>=-1e-6&&h.upper>TIP?TIP:0);if(!start.some(a=>a))return still;
 const tipped=swingFrom(hinged,loosened,worldMatrix,rate,start);
 return tipped.frames.at(-1).some((a,i)=>Math.abs(a)>Math.abs(start[i])*3)?tipped:still;
}
function swingFrom(hinged,loosened,worldMatrix,rate,start){
 const {hinges}=loosened,dt=1/rate,placement=matrix(worldMatrix);
 const down=new T.Vector3(0,0,-1).transformDirection(placement.clone().invert());
 const angle=hinges.map((_,i)=>start?.[i]??0),speed=hinges.map(()=>0),frames=[new Float32Array(hinges.length)];
 const position=new T.Vector3(),rotation=new T.Quaternion(),scale=new T.Vector3();
 for(let tick=1;tick<MAX_TICKS;tick++){
  const world=hingedNodeWorlds(hinged,hinges,angle),parentAcceleration=new Map();let moving=false;
  hinges.forEach((h,i)=>{
   const parentWorld=world[h.parent],axis=h.axis.clone().transformDirection(parentWorld),pivot=h.pivot.clone().applyMatrix4(parentWorld);
   world[h.node].decompose(position,rotation,scale);
   const centre=h.centre.clone().applyMatrix4(world[h.node]),arm=centre.sub(pivot);
   const torque=arm.clone().cross(down).dot(axis)*h.mass*GRAVITY;
   const along=arm.dot(axis),radial=Math.max(0,arm.lengthSq()-along*along);
   const bodyAxis=h.childAxis.clone().normalize(),own=bodyAxis.clone().applyMatrix3(h.inertia).dot(bodyAxis)*scale.x*scale.x;
   const inertia=own+h.mass*radial;
   const absolute=inertia>0?torque/inertia:0,relative=absolute-(parentAcceleration.get(h.parent)??0);
   parentAcceleration.set(h.node,absolute);
   speed[i]=(speed[i]+relative*dt)*Math.max(0,1-h.damping*dt);
   let next=angle[i]+speed[i]*dt;
   if(next<=h.lower){next=h.lower;if(speed[i]<0)speed[i]=0;}else if(next>=h.upper){next=h.upper;if(speed[i]>0)speed[i]=0;}
   if(Math.abs(next-angle[i])>1e-7||Math.abs(speed[i])>REST_SPEED)moving=true;
   angle[i]=next;
  });
  frames.push(Float32Array.from(angle));
  if(!moving&&tick>2)break;
 }
 return {frames,rate};
}
// Angles at a (possibly fractional) frame.
export function swingAngles(swing,frame){
 const last=swing.frames.length-1,f=Math.min(last,Math.max(0,frame)),lo=Math.floor(f),hi=Math.min(last,lo+1),t=f-lo;
 return Array.from(swing.frames[lo],(a,i)=>a+(swing.frames[hi][i]-a)*t);
}

// Film side. A scenario crate that is not in the map variant has no creation record, but it takes its object index at map
// load in placement order with the crates that have one, so its datum follows from its neighbours: with the nearest lower
// and higher recorded crate placements pA < p < pB at datums A and B, and B.index - A.index = pB - pA (no gap in the
// allocation), index = A.index + (p - pA), and the salt advances with it. Returns the 8 hex datum or null.
const CRATE_ENTITY=17;
// gameStart: the film clock at which the game of interest begins (0, or a replay.gameRestarts entry: a restarted game creates
// its map objects again, with new datums, in the same placement order).
export function scenarioCrateDatum(replay,placementIndex,gameStart=0){
 const rows=(replay.mapVariant?.runtime?.objects||[]).filter(o=>o.entityType===CRATE_ENTITY&&o.start?.[0]===gameStart&&Number.isInteger(o.creation?.scenarioPlacement)&&o.creation.scenarioPlacement>=0&&/^[0-9a-f]{8}$/.test(o.datum||''));
 const exact=rows.find(o=>o.creation.scenarioPlacement===placementIndex);if(exact)return exact.datum;
 let below=null,above=null;
 for(const o of rows){const p=o.creation.scenarioPlacement;if(p<placementIndex&&(!below||p>below.creation.scenarioPlacement))below=o;if(p>placementIndex&&(!above||p<above.creation.scenarioPlacement))above=o;}
 // The first or last scenario crate has one recorded neighbour. With that neighbour the adjacent placement and the
 // index beside it held by no recorded object of the film's start, the index is this crate's.
 if(!below||!above){
  const near=below||above;if(!near||Math.abs(near.creation.scenarioPlacement-placementIndex)!==1)return null;
  const step=placementIndex-near.creation.scenarioPlacement,salt=parseInt(near.datum.slice(0,4),16)+step,index=parseInt(near.datum.slice(4),16)+step;
  const taken=d=>typeof d?.datum==='string'&&d.start?.[0]===gameStart&&parseInt(d.datum.slice(4),16)===index;
  if((replay.mapVariant?.runtime?.objects||[]).some(taken)||(replay.nativeDevices?.devices||[]).some(taken)||(replay.tracks||[]).some(taken))return null;
  return salt.toString(16).padStart(4,'0')+index.toString(16).padStart(4,'0');
 }
 const part=o=>({salt:parseInt(o.datum.slice(0,4),16),index:parseInt(o.datum.slice(4),16)}),a=part(below),b=part(above),span=above.creation.scenarioPlacement-below.creation.scenarioPlacement;
 if(b.index-a.index!==span||b.salt-a.salt!==span)return null;
 const step=placementIndex-below.creation.scenarioPlacement;
 return (a.salt+step).toString(16).padStart(4,'0')+(a.index+step).toString(16).padStart(4,'0');
}
// The first recorded response that frees hinges of this object: {tick, order, section, response, loosened} or null.
// gameStart / gameEnd: the film clock span of one game (a film with a mid-film restart holds several, replay.gameRestarts).
export function hingedRelease(replay,placement,hinged,gameStart=0,gameEnd=Infinity){
 if(placement.kind!=='crates')return null;// scenery is not a film object: no damage events reach it
 const datum=scenarioCrateDatum(replay,placement.index,gameStart);if(!datum)return null;
 for(const event of replay.events||[]){
  if(event.type!==1||event.participants?.[0]?.datum!==datum||event.clock<gameStart||event.clock>=gameEnd)continue;
  const loosened=loosenedHinges(hinged,event.payload?.section,event.payload?.response);
  if(loosened)return {tick:event.clock,order:event.order??0,section:event.payload.section,response:event.payload.response,datum,loosened};
 }
 return null;
}
// Every hinged placement of the map with its film release and swing, for the accessors and the machine scene.
// frames: the swing length the machine scene's position channel maps over (position 0..1 -> frame 0..frames-1).
export function hingedObjects(replay,deviceAssets){
 const out=[],source=deviceAssets?.hinged;if(source?.schema!=='halo3-hinged-objects/v1')return out;
 for(const placement of source.placements||[]){
  const hinged=source.definitions?.[placement.tagIndex]?.hinged;if(hinged?.schema!=='halo3-hinged-object/v1'||!placement.worldMatrix)continue;
  let release=null,swing=null,error=null;
  // One release per game: `release` / `swing` are the first game's (the whole film when it has no restart); `games` lists every
  // game's span with its own release, for a film whose game restarts (the map objects are whole again from the restart).
  const starts=[0,...(Array.isArray(replay?.gameRestarts)?replay.gameRestarts.filter(Number.isFinite):[])],games=[];
  try{
   for(let g=0;g<starts.length;g++){const start=starts[g],end=starts[g+1]??Infinity,r=replay?hingedRelease(replay,placement,hinged,start,end):null;games.push({start,end,release:r,swing:r?hingedSwing(hinged,r.loosened,placement.worldMatrix,replay.rate?.value??60):null});}
   release=games[0]?.release??null;swing=games[0]?.swing??null;
  }catch(e){error=e.message;release=null;swing=null;games.length=0;}
  out.push({id:'hinged:'+placement.kind+':'+placement.index,placement,hinged,release,swing,games,error});
 }
 return out;
}
// The every-response view a scene needs before any film is known: the longest swing among the object's loosening
// responses (so one position channel length serves whichever response the film delivers).
export function hingedResponses(hinged,worldMatrix,rate=60){
 const out=[];
 (hinged.damage?.DamageSections||[]).forEach((section,s)=>(section.InstantResponses||[]).forEach((_,r)=>{const loosened=loosenedHinges(hinged,s,r);if(loosened)out.push({section:s,response:r,loosened,swing:hingedSwing(hinged,loosened,worldMatrix,rate)});}));
 return out;
}
