// Device machines (Last Resort wheel and gates, shutter doors, fans) as obstacles for rebuilt shots.
// The viewer's shot collision meshes hold the map as it was baked: a machine either stands in them at its default
// pose or is absent, so a rebuilt bullet flew through a turning wheel blade (or stopped in the air where a blade is
// baked). This tests a segment against the machine's own triangles in the pose of a given film tick:
//  - the pose is NativeMachineScene's (collisionPositions: the device state of that tick through the same channel
//    rule and node matrices as the presented machine), the state is the film accessor's deviceState;
//  - the triangles are the machine's render mesh (the map parts bound to it), two sided. The engine tests the
//    model's collision geometry (model +collision model, per node BSPs), which the scene export does not carry:
//    the surface a shot meets can differ from the game's by the gap between the two meshes, and the hit has no
//    collision material (callers that need one drop the impact instead of drawing it past the machine).
// bakedDistance() is the same test against the default pose, for callers whose map mesh includes it.
import { NativeMachineScene } from './native-machine-scene.js';
const EPSILON=1e-9;
function rayTriangles(positions,triangles,o,d,far,best){
 for(let t=0;t<triangles.length;t+=3){
  const a=triangles[t]*3,b=triangles[t+1]*3,c=triangles[t+2]*3;
  const ax=positions[a],ay=positions[a+1],az=positions[a+2],e1x=positions[b]-ax,e1y=positions[b+1]-ay,e1z=positions[b+2]-az,e2x=positions[c]-ax,e2y=positions[c+1]-ay,e2z=positions[c+2]-az;
  const px=d[1]*e2z-d[2]*e2y,py=d[2]*e2x-d[0]*e2z,pz=d[0]*e2y-d[1]*e2x,det=e1x*px+e1y*py+e1z*pz;if(det>-EPSILON&&det<EPSILON)continue;
  const inv=1/det,tx=o[0]-ax,ty=o[1]-ay,tz=o[2]-az,u=(tx*px+ty*py+tz*pz)*inv;if(u<0||u>1)continue;
  const qx=ty*e1z-tz*e1y,qy=tz*e1x-tx*e1z,qz=tx*e1y-ty*e1x,v=(d[0]*qx+d[1]*qy+d[2]*qz)*inv;if(v<0||u+v>1)continue;
  const distance=(e2x*qx+e2y*qy+e2z*qz)*inv;if(distance<0||distance>far||best&&distance>=best.distance)continue;
  let nx=e1y*e2z-e1z*e2y,ny=e1z*e2x-e1x*e2z,nz=e1x*e2y-e1y*e2x;const l=Math.hypot(nx,ny,nz);if(!(l>0))continue;
  const side=nx*d[0]+ny*d[1]+nz*d[2]>0?-1/l:1/l;
  best={distance,normal:[nx*side,ny*side,nz*side]};
 }
 return best;
}
function boundsOf(positions){
 const b=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
 for(let i=0;i<positions.length;i+=3)for(let k=0;k<3;k++){const x=positions[i+k];if(x<b[k])b[k]=x;if(x>b[k+3])b[k+3]=x;}
 return b;
}
// Slab test of the segment o + d * [0, far] against an axis aligned box.
function segmentMeetsBox(b,o,d,far){
 let near=0,end=far;
 for(let k=0;k<3;k++){
  if(Math.abs(d[k])<1e-12){if(o[k]<b[k]||o[k]>b[k+3])return false;continue;}
  let t0=(b[k]-o[k])/d[k],t1=(b[k+3]-o[k])/d[k];if(t0>t1){const s=t0;t0=t1;t1=s;}
  if(t0>near)near=t0;if(t1<end)end=t1;if(near>end)return false;
 }
 return true;
}
export class MachineCollision{
 // machineScene: NativeMachineScene. stateAt(row, tick) -> {state, record} | null (the row's device state at that tick).
 constructor(machineScene,stateAt){this.scene=machineScene;this.stateAt=stateAt;this.bounds=new WeakMap();this.stats={tests:0,hits:0,bakedHits:0};}
 test(a,b,positionsOf){
  const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2],far=Math.hypot(dx,dy,dz);if(!(far>0))return null;
  const d=[dx/far,dy/far,dz/far];let best=null;
  for(const row of this.scene.rows){
   const positions=positionsOf(row);if(!positions)continue;const triangles=this.scene.collisionTriangles(row);
   for(let q=0;q<positions.length;q++){
    let box=this.bounds.get(positions[q]);if(!box){box=boundsOf(positions[q]);this.bounds.set(positions[q],box);}
    if(!segmentMeetsBox(box,a,d,best?best.distance:far))continue;
    best=rayTriangles(positions[q],triangles[q],a,d,far,best);
   }
  }
  return best?{distance:best.distance,normal:best.normal,position:[a[0]+d[0]*best.distance,a[1]+d[1]*best.distance,a[2]+d[2]*best.distance]}:null;
 }
 // First machine surface on the segment a -> b with every machine in its pose of `tick`.
 // The box a row can occupy: its vertices over the position channel's whole range (17 samples at full power and the baked
 // pose), grown by a tenth of its size. A segment outside it needs neither the tick's device state nor its pose.
 reach(row){
  if(row.collisionReach)return row.collisionReach;
  const box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity],record={placement:{status:'matched',block:row.block??'machines'}};
  const add=positions=>{for(const p of positions){const b=boundsOf(p);for(let k=0;k<3;k++){if(b[k]<box[k])box[k]=b[k];if(b[k+3]>box[k+3])box[k+3]=b[k+3];}}};
  add(this.scene.collisionPositions(row,null,null));
  // A hinged row: every loosening response of its damage sections, sampled along its swing.
  if(row.hinged)(row.hinged.damage?.DamageSections||[]).forEach((section,s)=>(section.InstantResponses||[]).forEach((_,r)=>{
   const state=frame=>({live:true,variantIndex:-1,hinged:{released:true,section:s,response:r,frame}}),frames=this.scene.hingedPose(row,state(0))?.frames;if(!frames)return;
   for(let i=0;i<=16;i++)add(this.scene.collisionPositions(row,state(Math.round((frames-1)*i/16)),record));
  }));
  else for(let i=0;i<=16;i++)add(this.scene.collisionPositions(row,{live:true,variantIndex:-1,position:{value:i/16,source:'native-derived'},power:{value:1,source:'native-derived'}},record));
  row.collisionCache?.clear();
  for(let k=0;k<3;k++){const grow=(box[k+3]-box[k])*.1+.05;box[k]-=grow;box[k+3]+=grow;}
  return row.collisionReach=box;
 }
 // Triangles of every machine, in its pose of `tick`, whose bounds meet the box lo..hi: visit(a, b, c) with [x, y, z]
 // arrays. The support surfaces of a player standing on a device machine (native-player-motion.js contacts).
 // Physics-model shapes per row (machine-physics-shapes.js machinePhysicsRows: [{row, shapes}]): what a player stands on.
 // A row that has them answers box() with them instead of its render triangles.
 setPhysics(rows){
  this.physics=new Map();
  for(const p of rows||[]){const row=this.scene.rows[p.row];if(row&&p.shapes?.length)this.physics.set(row,{index:p.row,shapes:p.shapes,posed:new Map()});}
  this.physicsRows=this.physics.size;return this;
 }
 exportPhysics(){return this.physics?.size?[...this.physics.values()].map(p=>({row:p.index,shapes:p.shapes})):null;}
 // The row's physics triangles in its pose of a device state: [{positions (9 per triangle, world), bounds}], or null for a
 // row without physics shapes. A machine that is not there has none; a node the pose hides (scaled away) has none.
 physicsPosed(row,at){
  const set=this.physics?.get(row);if(!set||typeof this.scene.nodeWorlds!=='function')return null;
  const pose=this.scene.nodeWorlds(row,at?.state??null,at?.record??null);if(!pose)return [];
  const known=set.posed.get(pose.key);if(known)return known;
  const out=[];
  for(const shape of set.shapes){
   const e=pose.worlds[shape.node]?.elements;if(!e||!(Math.hypot(e[0],e[1],e[2])>.5))continue;
   const s=shape.positions,p=new Float64Array(s.length);
   for(let i=0;i<s.length;i+=3){const x=s[i],y=s[i+1],z=s[i+2];p[i]=e[0]*x+e[4]*y+e[8]*z+e[12];p[i+1]=e[1]*x+e[5]*y+e[9]*z+e[13];p[i+2]=e[2]*x+e[6]*y+e[10]*z+e[14];}
   out.push({positions:p,bounds:boundsOf(p)});
  }
  if(set.posed.size>=64)set.posed.delete(set.posed.keys().next().value);
  set.posed.set(pose.key,out);return out;
 }
 box(lo,hi,tick,visit){
  if(this.scene.disposed||!Number.isFinite(tick))return;
  for(const row of this.scene.rows){
   const reach=this.reach(row);if(lo[0]>reach[3]||hi[0]<reach[0]||lo[1]>reach[4]||hi[1]<reach[1]||lo[2]>reach[5]||hi[2]<reach[2])continue;
   const at=this.stateAt(row,tick),physics=this.physicsPosed(row,at);
   if(physics){
    for(const {positions:p,bounds} of physics){
     if(lo[0]>bounds[3]||hi[0]<bounds[0]||lo[1]>bounds[4]||hi[1]<bounds[1]||lo[2]>bounds[5]||hi[2]<bounds[2])continue;
     for(let t=0;t<p.length;t+=9){
      if(Math.max(p[t],p[t+3],p[t+6])<lo[0]||Math.min(p[t],p[t+3],p[t+6])>hi[0]||Math.max(p[t+1],p[t+4],p[t+7])<lo[1]||Math.min(p[t+1],p[t+4],p[t+7])>hi[1]||Math.max(p[t+2],p[t+5],p[t+8])<lo[2]||Math.min(p[t+2],p[t+5],p[t+8])>hi[2])continue;
      visit([p[t],p[t+1],p[t+2]],[p[t+3],p[t+4],p[t+5]],[p[t+6],p[t+7],p[t+8]]);}
    }
    continue;
   }
   const positions=this.scene.collisionPositions(row,at?.state??null,at?.record??null),triangles=this.scene.collisionTriangles(row);
   for(let q=0;q<positions.length;q++){
    const p=positions[q],ix=triangles[q];let bounds=this.bounds.get(p);if(!bounds){bounds=boundsOf(p);this.bounds.set(p,bounds);}
    if(lo[0]>bounds[3]||hi[0]<bounds[0]||lo[1]>bounds[4]||hi[1]<bounds[1]||lo[2]>bounds[5]||hi[2]<bounds[2])continue;
    for(let t=0;t<ix.length;t+=3){const a=ix[t]*3,b=ix[t+1]*3,c=ix[t+2]*3;
     if(Math.max(p[a],p[b],p[c])<lo[0]||Math.min(p[a],p[b],p[c])>hi[0]||Math.max(p[a+1],p[b+1],p[c+1])<lo[1]||Math.min(p[a+1],p[b+1],p[c+1])>hi[1]||Math.max(p[a+2],p[b+2],p[c+2])<lo[2]||Math.min(p[a+2],p[b+2],p[c+2])>hi[2])continue;
     visit([p[a],p[a+1],p[a+2]],[p[b],p[b+1],p[b+2]],[p[c],p[c+1],p[c+2]]);}
   }
  }
 }
 segment(a,b,tick){
  if(this.scene.disposed)return null;this.stats.tests++;
  const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2],far=Math.hypot(dx,dy,dz);if(!(far>0))return null;const d=[dx/far,dy/far,dz/far];
  const hit=this.test(a,b,row=>{if(!segmentMeetsBox(this.reach(row),a,d,far))return null;const s=this.stateAt(row,tick);return this.scene.collisionPositions(row,s?.state??null,s?.record??null);});
  if(hit)this.stats.hits++;return hit;
 }
 // First machine surface on a -> b with every machine as it is presented now (NativeMachineScene.update's last pose): the
 // camera's and the other current-frame map rays' view of the machines, which the map mesh no longer holds (machineBakedMask).
 presented(a,b){
  if(this.scene.disposed||!this.scene.presentedPositions)return null;
  const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2],far=Math.hypot(dx,dy,dz);if(!(far>0))return null;const d=[dx/far,dy/far,dz/far];
  return this.test(a,b,row=>segmentMeetsBox(this.reach(row),a,d,far)?this.scene.presentedPositions(row):null);
 }
 // Distance along a -> b to the first machine surface in the baked default pose, or null.
 bakedDistance(a,b){
  if(this.scene.disposed)return null;
  const hit=this.test(a,b,row=>this.scene.collisionPositions(row,null,null));if(hit)this.stats.bakedHits++;return hit?hit.distance:null;
 }
}
// The collision map mesh (HALO_MAP: camera rays, shot rays, the software corpse bake) holds every machine at its baked pose,
// which is not where the machine is once it moves (the released Last Resort crane kept an invisible upright arm, and a
// camera passed through the lowered one), nor there at all for a machine the film never creates. The baked triangles of
// every machine row are taken out of that mesh (the mesh's triangles that coincide with a row's baked triangles: same three
// corners to 2 mm; the two meshes are separate exports, so they are matched by position, not by index), and rays get the
// row's presented pose instead (MachineCollision.presented, map-raycast.js machineRaycast hook).
// positions: xyz per vertex of the map mesh, index: its triangle list, matrixWorld: 16 column-major elements or null.
// Returns {key, disabled: Uint8Array per map triangle, rows, triangles, wanted} or null when there is no machine row.
export function machineBakedMask(scene,positions,index,matrixWorld=null){
 const rows=scene.rows;if(!rows.length)return null;
 const q=v=>Math.round(v*500),corner=(x,y,z)=>q(x)+','+q(y)+','+q(z),tri=(a,b,c)=>[a,b,c].sort().join('|'),wanted=new Set(),boxes=[];
 for(const row of rows){const ps=scene.collisionPositions(row,null,null),ts=scene.collisionTriangles(row);
  ps.forEach((p,r)=>{const ix=ts[r];if(!ix.length)return;const b=boundsOf(p);for(let k=0;k<3;k++){b[k]-=.01;b[k+3]+=.01;}boxes.push(b);
   for(let t=0;t<ix.length;t+=3){const a=ix[t]*3,b=ix[t+1]*3,c=ix[t+2]*3;wanted.add(tri(corner(p[a],p[a+1],p[a+2]),corner(p[b],p[b+1],p[b+2]),corner(p[c],p[c+1],p[c+2])));}});}
 const e=matrixWorld&&!(matrixWorld[0]===1&&matrixWorld[5]===1&&matrixWorld[10]===1&&matrixWorld[12]===0&&matrixWorld[13]===0&&matrixWorld[14]===0&&matrixWorld[1]===0&&matrixWorld[2]===0&&matrixWorld[4]===0&&matrixWorld[6]===0&&matrixWorld[8]===0&&matrixWorld[9]===0)?matrixWorld:null;
 const w=[0,0,0],world=i=>{const x=positions[i*3],y=positions[i*3+1],z=positions[i*3+2];if(e){w[0]=e[0]*x+e[4]*y+e[8]*z+e[12];w[1]=e[1]*x+e[5]*y+e[9]*z+e[13];w[2]=e[2]*x+e[6]*y+e[10]*z+e[14];}else{w[0]=x;w[1]=y;w[2]=z;}return w;};
 const at=i=>{const p=world(i);return corner(p[0],p[1],p[2]);};
 // Only a triangle whose first corner lies in a row's baked box can match: the string keys are built for those alone.
 const near=i=>{const p=world(i);for(const b of boxes)if(p[0]>=b[0]&&p[0]<=b[3]&&p[1]>=b[1]&&p[1]<=b[4]&&p[2]>=b[2]&&p[2]<=b[5])return true;return false;};
 const count=index.length/3,disabled=new Uint8Array(count);let triangles=0;
 for(let t=0;t<count;t++)if(near(index[t*3])&&wanted.has(tri(at(index[t*3]),at(index[t*3+1]),at(index[t*3+2])))){disabled[t]=1;triangles++;}
 return {key:rows.map(row=>(row.block??'machines')[0]+row.placement.index).join(',')+'/'+triangles,disabled,rows:rows.length,triangles,wanted:wanted.size};
}
// Machines and hinged objects as bodies of the corpse world (native-corpse-replay.js): for every row whose reach meets the
// box lo..hi, its node world matrices at the film ticks startTick .. startTick+samples-1, as runs (a frame is stored where
// the pose changes). A row the film never creates, or whose placement is scaled (a rigid body cannot be), is left out.
// Returns [{id, object: object tag index, nodes: names, frames: [{sample, worlds: Float64Array(16 x nodes)}]}].
// pause(): optional, called every 128 ticks; a promise it returns is awaited (the page keeps drawing).
export async function machineBodyTimeline(collision,lo,hi,startTick,samples,pause=null){
 const out=[],scene=collision.scene;if(scene.disposed||typeof scene.nodeWorlds!=='function')return out;
 const cache=collision.nodeWorldCache??=new Map();
 for(const row of scene.rows){
  const reach=collision.reach(row);if(lo[0]>reach[3]||hi[0]<reach[0]||lo[1]>reach[4]||hi[1]<reach[1]||lo[2]>reach[5]||hi[2]<reach[2])continue;
  const m=row.placement.worldMatrix;if(!m||[0,4,8].some(c=>Math.abs(Math.hypot(m[c],m[c+1],m[c+2])-1)>1e-3))continue;
  let known=cache.get(row);if(!known){known=new Map();cache.set(row,known);}
  const frames=[];let last=null,absent=false;
  for(let i=0;i<samples;i++){
   if(pause&&(i&127)===127){const wait=pause();if(wait)await wait;}
   const at=collision.stateAt(row,startTick+i),pose=scene.nodeWorlds(row,at?.state??null,at?.record??null);
   if(!pose){absent=true;break;}
   if(pose.key===last)continue;last=pose.key;
   let worlds=known.get(pose.key);
   if(!worlds){worlds=new Float64Array(16*pose.worlds.length);pose.worlds.forEach((w,n)=>worlds.set(w.elements,n*16));if(known.size>=8192)known.delete(known.keys().next().value);known.set(pose.key,worlds);}
   frames.push({sample:i,worlds});
  }
  if(absent||!frames.length)continue;
  out.push({id:(row.block??'machines')+':'+row.placement.index,object:row.placement.tagIndex,nodes:row.asset.nodes.map(n=>n.name),frames});
 }
 return out;
}
// stateAt for a film: the accessor's device of the row's scenario placement that is live at the tick.
export function machineStateSource(accessors){
 let placements=null;const absent=new Map();
 return (row,tick)=>{
  placements??=accessors.devicePlacements();
  const t=Math.floor(tick);
  for(const p of placements){
   if(p.scenarioPlacement!==row.placement.index||p.tagIndex!==row.placement.tagIndex||p.placement?.block!==(row.block??'machines'))continue;
   const state=accessors.deviceState(p.lifetimeId,t);if(state&&state.live!==false)return {state,record:p};
  }
  // A machine the film never creates is not there (native-machine-scene.js neverCreated).
  let never=absent.get(row);if(never===undefined){never=NativeMachineScene.prototype.neverCreated.call(null,row,placements);absent.set(row,never);}
  return never?{state:{live:true,absent:true},record:null}:null;
 };
}
