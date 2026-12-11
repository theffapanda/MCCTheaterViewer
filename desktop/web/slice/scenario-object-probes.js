// Object probes for scenario objects that stay in the map pass.
//
// Device machines and controls (doors, shutters, switches) are objects in the
// game. halo3.dll 28c2c4 lights every object draw from the object probe cache
// (halo3-playback-probes.js); none of them has a lightmap route, so the map
// pass has no baked lighting for their vertices (light route 0) and used a
// generic hemisphere-and-sun term there. That term ignores where the object
// stands, so a door in a shaded wall came out as bright as open ground.
//
// This samples the same dynamic object query the crates and scenery use
// (environment.js authoredProbe) once per placement and hands the packets to
// LocalScene.setScenarioObjectProbes, which shades those parts with their
// authored material model on the probe coefficients.
//
// Scope: placements listed in the map's device assets (devices.json machines
// and controls, on any map). The probe is taken at the placement and is not
// re-sampled while a door moves; the game's probe cache history (blend over
// time) is not reproduced for these.
const states=new WeakMap();
const AXES=[[1,0,0],[0,1,0],[0,0,1]];
function basisOf(placement){
 const m=placement.worldMatrix;
 if(Array.isArray(m)&&m.length===16&&m.every(Number.isFinite)){
  const row=i=>{const v=[m[i*4],m[i*4+1],m[i*4+2]],l=Math.hypot(...v)||1;return v.map(x=>x/l);};
  return [row(0),row(1),row(2)];
 }
 // No baked matrix (controls): yaw about +z; pitch and roll only tilt the
 // bounding-sphere offset of the sample point.
 const yaw=Number.isFinite(placement.rotationRadians?.[0])?placement.rotationRadians[0]:0,c=Math.cos(yaw),s=Math.sin(yaw);
 return [[c,s,0],[-s,c,0],AXES[2]];
}
export function updateScenarioObjectProbes(local,lighting,assets){
 if(!local?.setScenarioObjectProbes||!assets||lighting?.status?.state!=='ready'||!lighting.queries)return null;
 let state=states.get(local);
 if(!state||state.lighting!==lighting||state.assets!==assets||state.queries!==lighting.queries){
  const packets=new Map(),unresolved=[];
  for(const [kind,list]of [['machines',assets.machines],['controls',assets.controls]])for(const placement of list??[]){
   if(typeof placement?.tag!=='string'||!Array.isArray(placement.position)||!placement.position.every(Number.isFinite))continue;
   const key=kind+':'+placement.index,basis=basisOf(placement);
   const subject={id:'scenario:'+key,kind:'object',tag:placement.tag,position:[...placement.position],basis,up:[...basis[2]],scale:placement.scale>0?placement.scale:1};
   try{
    const probe=lighting.queries.sample(subject);
    if(!probe||!Array.isArray(probe.direction)&&!ArrayBuffer.isView(probe.direction))throw Error('no probe');
    const packet=lighting.api.Halo3ActorLighting.packet(probe,{minimumLighting:-1,debugMode:0});
    if(![...packet.lighting].every(Number.isFinite))throw Error('nonfinite probe');
    packets.set(key,{...packet,probe});
   }catch(error){unresolved.push({key,reason:error.message});}
  }
  state={lighting,assets,queries:lighting.queries,packets,unresolved,bound:0};states.set(local,state);
  state.bound=local.setScenarioObjectProbes(packets);
 }
 return {placements:state.packets.size,bound:state.bound,unresolved:state.unresolved};
}
