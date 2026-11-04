// Opt-in, read-only marker telemetry for one pinned Shrine Elite Mongoose film.
// The visible vehicle currently uses authored default nodes; this never
// derives steering angle from controls or changes a render/rig transform.
const FILM='9c50a60b30cd5871c3379d3b6f2a22fda7889e94acd59f5ee3e335ee1b9d4c1c';
const MAP='06a5828014dfc222e4e82cb2ec1eb3723164d3d681c040f62910f291e4686c14';
export const SHRINE_MONGOOSE_GRIP_TICKS=Object.freeze([4791,4792,4800,5173,5174,5212]);
const tickSet=new Set(SHRINE_MONGOOSE_GRIP_TICKS);
const finite3=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite);
const finite4=a=>Array.isArray(a)&&a.length===4&&a.every(Number.isFinite);
const hexDatum=value=>typeof value==='number'&&Number.isInteger(value)?(value>>>0).toString(16).padStart(8,'0'):
  typeof value==='string'?value.toLowerCase():null;
const rotate=(basis,p)=>p.map((_,i)=>basis.forward[i]*p[0]+basis.left[i]*p[1]+basis.up[i]*p[2]);
const basis=q=>{const[x,y,z,w]=q;return{
  forward:[1-2*(y*y+z*z),2*(x*y+z*w),2*(x*z-y*w)],
  left:[2*(x*y-z*w),1-2*(x*x+z*z),2*(y*z+x*w)],
  up:[2*(x*z+y*w),2*(y*z-x*w),1-2*(x*x+y*y)]};};
const compose=(a,b)=>({position:rotate(a.orientation,b.position.map(x=>x*a.scale)).map((x,i)=>x+a.position[i]),
  orientation:Object.fromEntries(['forward','left','up'].map(k=>[k,rotate(a.orientation,b.orientation[k])])),scale:a.scale*b.scale});
const identity={position:[0,0,0],orientation:{forward:[1,0,0],left:[0,1,0],up:[0,0,1]},scale:1};
function nodePose(model,index,seen=new Set()){
  if(!Number.isInteger(index)||index<0||seen.has(index))return null;
  const node=model.render?.nodes?.[index];if(!node||!finite3(node.DefaultTranslation)||!finite4(node.DefaultRotation)||!Number.isFinite(node.DefaultScale))return null;
  seen.add(index);
  const local={position:node.DefaultTranslation,orientation:basis(node.DefaultRotation),scale:node.DefaultScale};
  if(node.ParentNode<0)return local;
  const parent=nodePose(model,node.ParentNode,seen);return parent?compose(parent,local):null;
}
export function authoredMarkerWorld(vehicle,model,name){
  const group=model?.render?.markers?.find(m=>m.Name?.key===name);
  if(group?.Markers?.length!==1)return null;
  const marker=group.Markers[0],node=nodePose(model,marker.NodeIndex);
  if(!node||!finite3(marker.Translation)||!finite4(marker.Rotation)||!finite3(vehicle?.position)||
    !vehicle.orientation||!['forward','left','up'].every(k=>finite3(vehicle.orientation[k]))||!Number.isFinite(vehicle.scale))return null;
  return {nodeIndex:marker.NodeIndex,pose:compose(vehicle,compose(node,
    {position:marker.Translation,orientation:basis(marker.Rotation),scale:1}))};
}
const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
export function sampleShrineMongooseGrip({filmSha256,mapSha256,clock,order,track,seat,vehicleFrame,interactions,
  riderMarkers,visibleVehicleState,vehicleClip=null,riderPoseStatus=null}){
  if(filmSha256?.toLowerCase()!==FILM||mapSha256?.toLowerCase()!==MAP||!tickSet.has(clock)||
    interactions?.schema!=='halo3-playback-interactions/v1'||interactions.mapSha256!==MAP||
    vehicleFrame?.mapSha256!==MAP||vehicleFrame.clock!==clock||vehicleFrame.order!==order||
    track?.id!==38||hexDatum(track.datum)!=='ea8800c7'||seat?.definitionId!==1303||
    seat.index!==0||seat.label!=='mongoose_d'||seat.marker!=='driver'||seat.key?.[0]!==4791||
    seat.vehicleDatum!=='e9880015'||!seat.vehicleId||seat.source!=='recorded-unit-parent/authored-seat-marker'||
    seat.nativeVerified!==false||riderPoseStatus!=='authored-elite-seat-idle-reconstructed-phase'||vehicleClip||
    !finite3(riderMarkers?.left)||!finite3(riderMarkers?.right))return null;
  const vehicle=vehicleFrame.instances?.find(v=>v.id===seat.vehicleId&&v.datum==='e9880015'&&v.tagIndex===1303&&v.modelTagId===1305);
  if(!vehicle||visibleVehicleState!==vehicle||vehicle.mapSha256!==MAP||vehicle.provenance?.pose!=='authored-bind-pose')return null;
  const definition=interactions.vehicles?.find(v=>v.id===1303),model=interactions.models?.find(m=>m.id===definition?.model?.id);
  if(model?.id!==1304||model.render?.id!==1305)return null;
  const anchor=authoredMarkerWorld(vehicle,model,'driver');
  if(!anchor||anchor.nodeIndex!==0||!finite3(seat.transform?.position)||
    distance(anchor.pose.position,seat.transform.position)>1e-4||
    !seat.transform.orientation||!['forward','left','up'].every(k=>finite3(seat.transform.orientation[k])&&
      distance(anchor.pose.orientation[k],seat.transform.orientation[k])<=1e-4)||
    !Number.isFinite(seat.transform.scale)||Math.abs(anchor.pose.scale-seat.transform.scale)>1e-4)return null;
  const hands={};
  for(const side of ['left','right']){
    const target=authoredMarkerWorld(vehicle,model,side+'_hand');
    if(!target||target.nodeIndex!==3)return null;
    hands[side]={riderWorld:[...riderMarkers[side]],targetWorld:target.pose.position,
      distanceMeters:distance(riderMarkers[side],target.pose.position),targetNodeIndex:target.nodeIndex,
      targetNode:'steering',targetPoseSource:'authored-bind-pose'};
  }
  return {schema:'halo3-shrine-mongoose-grip-diagnostic/v1',status:'authored-bind-marker-gap',
    identity:{filmSha256:FILM,mapSha256:MAP,clock,order:order??null,trackId:38,riderDatum:'ea8800c7',
      vehicleDatum:'e9880015',vehicleId:seat.vehicleId,definitionId:1303,renderModelTagId:1305,seatStartTick:4791},
    seat:{nodeIndex:0,marker:'driver',world:anchor.pose.position,source:seat.source??null},
    steeringPoseSource:'authored-bind-pose',nativeFinalNodePoseAvailable:false,
    riderPoseStatus,hands};
}
