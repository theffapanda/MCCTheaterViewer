// Visible film reconstruction is deliberately separate from native frame packets.
// All geometry, variants, node binds and bitmaps remain exact-map source assets.
(function(root){'use strict';
const le=(a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1],identity={forward:[1,0,0],left:[0,1,0],up:[0,0,1]};
const latest=(rows,key)=>{let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(le(rows[m].key,key))lo=m+1;else hi=m;}return rows[lo-1]??null;};
const rotate=(b,p)=>p.map((_,i)=>b.forward[i]*p[0]+b.left[i]*p[1]+b.up[i]*p[2]);
const basis=q=>{const[x,y,z,w]=q;return {forward:[1-2*(y*y+z*z),2*(x*y+z*w),2*(x*z-y*w)],left:[2*(x*y-z*w),1-2*(x*x+z*z),2*(y*z+x*w)],up:[2*(x*z+y*w),2*(y*z-x*w),1-2*(x*x+y*y)]};};
// Render interpolation uses normalized linear quaternions on the nearer
// hemisphere (H3EK 2eb130 / 2f1040 / 2f0900), never linear basis columns.
function orientationQuaternion(b){
 const m=[b.forward,b.left,b.up],trace=m[0][0]+m[1][1]+m[2][2];let q;
 if(trace>0){const s=Math.sqrt(trace+1)*2;q=[(m[1][2]-m[2][1])/s,(m[2][0]-m[0][2])/s,(m[0][1]-m[1][0])/s,s/4];}
 else{const i=m[0][0]>m[1][1]?(m[0][0]>m[2][2]?0:2):(m[1][1]>m[2][2]?1:2),j=(i+1)%3,k=(i+2)%3,s=Math.sqrt(1+m[i][i]-m[j][j]-m[k][k])*2;
  q=[0,0,0,0];q[i]=s/4;q[j]=(m[i][j]+m[j][i])/s;q[k]=(m[i][k]+m[k][i])/s;q[3]=(m[j][k]-m[k][j])/s;}
 return q;
}
function interpolateOrientation(a,b,t){
 const x=orientationQuaternion(a),y=orientationQuaternion(b),sign=x.reduce((sum,v,i)=>sum+v*y[i],0)<0?-1:1,q=x.map((v,i)=>v+(sign*y[i]-v)*t),length=Math.hypot(...q);
 return basis(q.map(v=>v/length));
}
function compose(a,b){const p=rotate(a.orientation,b.position.map(x=>x*a.scale));return{position:p.map((x,i)=>x+a.position[i]),orientation:Object.fromEntries(['forward','left','up'].map(k=>[k,rotate(a.orientation,b.orientation[k])])),scale:a.scale*b.scale};}
function nodePose(model,index,visited=new Set(),pose=null){
 if(index===255||index<0)return {position:[0,0,0],orientation:identity,scale:1};
 const n=model?.render?.nodes?.[index];if(!n||visited.has(index))return null;visited.add(index);
 const posed=pose?.nodes?.[index];
 const local={position:posed?.translation??n.DefaultTranslation,orientation:basis(posed?.rotation??n.DefaultRotation),scale:posed?.scale??n.DefaultScale};
 const parent=n.ParentNode<0?null:nodePose(model,n.ParentNode,visited,pose);return n.ParentNode<0?local:parent?compose(parent,local):null;
}
const multiplyQ=(a,b)=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
function turretPose(model,transform,direction,limits=null){
 const source=model?.render?.nodes,mount=source?.findIndex(n=>n.Name.key==='gun_mount_base'),gun=source?.findIndex(n=>n.Name.key==='gun');
 if(!(mount>=0&&gun>=0)||!direction?.every(Number.isFinite)||direction.length!==3)return null;
 const length=Math.hypot(...direction);if(length<1e-6)return null;
 const dot=b=>b.reduce((sum,v,i)=>sum+v*direction[i]/length,0),b=transform.orientation;
 const local=[dot(b.forward),dot(b.left),dot(b.up)],yaw=Math.atan2(local[1],local[0]);
 const rawPitch=Math.atan2(local[2],Math.hypot(local[0],local[1]));
 const pitch=limits?.pitch?Math.max(limits.pitch[0],Math.min(limits.pitch[1],rawPitch)):rawPitch;
 const nodes=source.map(n=>({name:n.Name.key,parent:n.ParentNode,translation:[...n.DefaultTranslation],rotation:[...n.DefaultRotation],scale:n.DefaultScale}));
 nodes[mount].rotation=multiplyQ([0,0,Math.sin(yaw/2),Math.cos(yaw/2)],nodes[mount].rotation);
 nodes[gun].rotation=multiplyQ([0,-Math.sin(pitch/2),0,Math.cos(pitch/2)],nodes[gun].rotation);
 return {nodes,yaw,pitch,source:'recorded-gunner-aim/reconstructed-turret-pose',nativeVerified:false};
}
function cameraTrackPose(points,pitch){
 if(!points?.length||!Number.isFinite(pitch))return null;
 const ordered=points.map(p=>({...p,pitch:Math.asin(Math.max(-1,Math.min(1,basis(p.rotation).forward[2])))})).sort((a,b)=>a.pitch-b.pitch);
 const hi=ordered.findIndex(p=>p.pitch>=pitch),b=ordered[hi<0?ordered.length-1:hi],a=ordered[Math.max(0,hi<0?ordered.length-1:hi-1)];
 const t=b.pitch>a.pitch?Math.max(0,Math.min(1,(pitch-a.pitch)/(b.pitch-a.pitch))):0;
 const sign=a.rotation.reduce((s,x,i)=>s+x*b.rotation[i],0)<0?-1:1;
 const rotation=a.rotation.map((x,i)=>x+(b.rotation[i]*sign-x)*t),length=Math.hypot(...rotation);
 return {position:a.position.map((x,i)=>x+(b.position[i]-x)*t),orientation:basis(rotation.map(x=>x/length)),scale:1};
}
// mongoose_blur(_snow).shader alpha reads back_left_tire_velocity, an object
// function the film does not record; drawing it would show blur at rest.
const unrecordedFunctionRegions={'objects\\vehicles\\mongoose\\mongoose':['blur'],'objects\\vehicles\\mongoose\\mongoose_snow':['blur']};
function selection(definition,model,placement,regions){
 const authored=model?.variants||[],name=placement?.variant&&placement.variant!=='invalid'?placement.variant:definition.defaultVariant?.key;
 const variant=authored.find(v=>v.Name.key===name)??authored.find(v=>v.Name.key==='default')??authored[0];
 if(!variant){
  const sections=[];for(const region of model?.render?.regions||[]){
   const perm=region.Permutations?.find(p=>p.Name?.key==='base')??region.Permutations?.find(p=>p.Name?.key==='default')??region.Permutations?.[0];
   if(perm)for(let i=0;i<perm.MeshCount;i++)sections.push(perm.MeshIndex+i);
  }
  return sections.length?{variant:null,sections:[...new Set(sections)],source:'authored-render-regions-reconstructed-selection',nativeAccepted:false}:null;
 }
 const sections=[],unsupported=[];for(const [index,r] of (variant.Regions||[]).entries()){
  const p=r.Permutations?.find(p=>p.Probability>0)??r.Permutations?.[0],region=model.render.regions[r.RenderModelRegionIndex];
  let permutation=p?.RenderModelPermutationIndex;
  // Film region state is indexed by the render model, not variant list order.
  const state=regions?.states[r.RenderModelRegionIndex],names=['Default','MinorDamage','MediumDamage','MajorDamage','Destroyed'];
  if(regions&&regions.count!==model.render.regions.length)unsupported.push('region-count-mismatch');
  else if(state>0&&state<names.length){
   // Sparse authored states inherit the preceding damage level. A bumper
   // with only MediumDamage must not become intact on MajorDamage.
   for(let level=state;level>0;level--){
    const matches=p?.States?.filter(s=>s.State2===names[level])??[];
    if(matches.length===1){permutation=matches[0].ModelPermutationIndex;break;}
    if(matches.length>1){unsupported.push('ambiguous-region-state:'+r.RenderModelRegionIndex+':'+level);break;}
   }
  }else if(state!==undefined&&(!Number.isInteger(state)||state<0||state>=names.length))unsupported.push('invalid-region-state:'+r.RenderModelRegionIndex+':'+state);
  if(permutation===-1)continue;
  const perm=region?.Permutations[permutation];
  if(!perm)continue;for(let i=0;i<perm.MeshCount;i++)sections.push(perm.MeshIndex+i);
 }
 // halo3_tag_test 1406FC8B0..1406FCB86: a region absent from the variant draws
 // one of its own permutations, chosen by RNG when several are candidates.
 // A single-permutation region (the Elephant hull) is therefore always drawn.
 const listed=new Set((variant.Regions||[]).map(r=>r.RenderModelRegionIndex));
 for(const [index,region] of (model.render.regions||[]).entries()){
  if(listed.has(index))continue;
  if(unrecordedFunctionRegions[model.name]?.includes(region.Name?.key)){unsupported.push('unrecorded-shader-function-region:'+index);continue;}
  if(region.Permutations?.length!==1){unsupported.push('unlisted-region-random-permutation:'+index);continue;}
  const perm=region.Permutations[0];for(let i=0;i<perm.MeshCount;i++)sections.push(perm.MeshIndex+i);
 }return{variant:variant.Name.key,sections:[...new Set(sections)],source:regions?'recorded-region-states/authored-permutations':'authored-default-variant',unsupported,nativeAccepted:false};
}
// cameras: this map's slice/assets/vehicle-cameras.json entry (vehicle-camera.js), or null.
// motion: {vehicles, graphs, rate} from slice/assets/vehicle-motion.json (vehicle-motion.js), or null.
function create(timeline,assets,tracks=[],presentation=null,cameras=null,motion=null){
 if(timeline?.schema!=='halo3-film-vehicles/v1'||assets?.schema!=='halo3-playback-interactions/v1'||timeline.mapSha256!==assets.mapSha256)throw Error('Exact-map vehicle playback inputs required');
 const defs=new Map(assets.vehicles.map(d=>[d.id,d])),models=new Map(assets.models.map(m=>[m.id,m]));
 const rows=timeline.vehicles.map(v=>({v,position:v.states.filter(s=>s.position),orientation:v.states.filter(s=>s.orientation),scale:v.states.filter(s=>s.scale!==undefined),parent:v.states.filter(s=>s.parent!==undefined),attachment:v.states.filter(s=>s.attachment),regions:v.states.filter(s=>s.modelRegions),health:v.states.filter(s=>s.vitality?.health),shield:v.states.filter(s=>s.vitality?.shield),velocity:v.states.filter(s=>s.linearVelocity)}));
 const seats=new Map();
 // Recorded unit_exit_vehicle requests (event 13). Native apply 18008993C
 // starts unit action 13 -> control state 0x20, whose in-seat start
 // 1803DF6D8 plays the seat mode's "exit" (0x55) clip; the unit stays parented
 // until the recorded parent-state clear.
 const hex=d=>typeof d==='number'?(d>>>0).toString(16).padStart(8,'0'):typeof d==='string'?d.toLowerCase():null;
 const exitRequests=new Map();
 for(const t of timeline.transitions||[])if(t.kind==='seat-event-request'&&t.eventType===13&&t.unitDatum&&t.vehicleDatum){
  const list=exitRequests.get(hex(t.unitDatum))??[];list.push(t);exitRequests.set(hex(t.unitDatum),list);}
 for(const list of exitRequests.values())list.sort((a,b)=>le(a.key,b.key)?(le(b.key,a.key)?0:-1):1);
 for(const track of tracks){
  if(track.slot<0)continue;
  const aims=(track.aims||[]).map(row=>({key:row.slice(0,2),direction:row.slice(3,6)}));
  for(const [i,row]of (track.attachments||[]).entries()){
   if(!row.unitParent?.present)continue;
   const datum=typeof row.unitParent.datum==='number'?row.unitParent.datum.toString(16).padStart(8,'0'):row.unitParent.datum;
   const start=le(row.key,track.start)?track.start:row.key,ends=[track.attachments[i+1]?.key,track.end].filter(Boolean).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
   if(ends[0]&&le(ends[0],start))continue;
   if(!seats.has(datum))seats.set(datum,[]);
   seats.get(datum).push({start,end:ends[0]??null,seat:row.unitParent.seat,aims,trackId:track.id});
  }
 }
 function aimFor(v,definition,key){
  const spans=(seats.get(v.datum)||[]).filter(s=>le(v.start,s.start)&&le(s.start,key)&&/Gunner/.test(definition.seats[s.seat]?.Flags)&&!/BoardingSeat/.test(definition.seats[s.seat]?.Flags)).sort((a,b)=>a.start[0]-b.start[0]||a.start[1]-b.start[1]);
  const span=spans.at(-1);if(!span)return null;
  const ended=span.end&&le(span.end,key),at=ended?[span.end[0],span.end[1]-1]:key;
  const a=latest(span.aims,at);if(!a)return null;
  let direction=a.direction;
  const next=span.aims[span.aims.indexOf(a)+1];
  if(!ended&&key[1]===Infinity&&next&&next.key[0]>key[0]&&key[0]>a.key[0]&&next.key[0]-a.key[0]<=30&&(!span.end||!le(span.end,next.key))){
   const t=(key[0]-a.key[0])/(next.key[0]-a.key[0]),mix=direction.map((x,i)=>x+(next.direction[i]-x)*t),length=Math.hypot(...mix);
   if(length>1e-6)direction=mix.map(x=>x/length);
  }
  return {direction,key:a.key,trackId:span.trackId,occupied:!ended,holdKey:ended?at:null};
 }
 function orientationAt(r,key,path=new Set()){
  if(path.has(r.v.id))return null;path.add(r.v.id);
  const parent=latest(r.parent,key)?.parent,attachment=latest(r.attachment,key)?.attachment;
  if(parent){
   const owner=rows.find(row=>row.v.datum===parent&&le(row.v.start,key)&&(!row.v.end||!le(row.v.end,key)));
   if(!owner||!attachment?.present||attachment.parent.hex!==parent)return null;
   const world=orientationAt(owner,key,path),model=models.get(defs.get(owner.v.tagIndex)?.model.id),node=nodePose(model,attachment.node);
   const q=root.HaloQuantization??(typeof require==='function'?require('./halo3-quantization.js'):null);
   if(!world||!node||!q)return null;
   return Object.fromEntries(['forward','left','up'].map(k=>[k,rotate(world,rotate(node.orientation,q.orientation(attachment.orientation)[k]))]));
  }
  const recorded=latest(r.orientation,key)?.orientation;if(recorded)return recorded;
  if(r.v.scenarioPlacement){
   const[yaw,pitch,roll]=r.v.scenarioPlacement.rotationRadians,cy=Math.cos(yaw/2),sy=Math.sin(yaw/2),cp=Math.cos(-pitch/2),sp=Math.sin(-pitch/2),cr=Math.cos(roll/2),sr=Math.sin(roll/2);
   return basis([sr*cp*cy-cr*sp*sy,cr*sp*cy+sr*cp*sy,cr*cp*sy-sr*sp*cy,cr*cp*cy+sr*sp*sy]);
  }
  return identity;
 }
 // Following-camera inputs (vehicle-camera.js): root rigid body centre of mass, ultimate parent and
 // its recorded linear velocity (0x180345480 reads the ultimate parent's velocity).
 const cameraModule=()=>root.HaloVehicleCamera??(typeof require==='function'?require('./vehicle-camera.js'):null);
 function centerOfMassOf(instance){
  const body=cameras?.vehicles?.[instance?.tagIndex]?.rootRigidBody,model=models.get(defs.get(instance?.tagIndex)?.model.id),camera=cameraModule();
  if(!body?.centerOfMass||!camera)return null;
  return camera.centerOfMass(body,instance,body.node>=0?nodePose(model,body.node,new Set(),instance.nodePose):null);
 }
 function ultimateParent(instance,instances){
  let v=instance;const seen=new Set();
  while(v?.parentDatum&&!seen.has(v.datum)){seen.add(v.datum);const p=instances.find(x=>x.datum===v.parentDatum);if(!p)break;v=p;}
  return v;
 }
 function velocityOf(datum,key){
  const r=rows.find(r=>r.v.datum===datum&&le(r.v.start,key)&&(!r.v.end||!le(r.v.end,key)));
  return latest(r?.velocity||[],key)?.linearVelocity??null;
 }
 // Native vehicle node animation (vehicle-motion.js header) from the film, per vehicle life: the
 // jeep tire position and steering angle replayed tick by tick from the life start, and each
 // suspension compression replayed over the last SUSPENSION_HISTORY ticks (its 0.5 smoothing leaves
 // older ticks below one byte step) from map-collision rays. The film carries no engine, gear, e-brake
 // or havok contact state: the tire speed is the recorded linear velocity along the vehicle forward
 // axis (front and rear alike), gear 0 is a backward speed, and an empty driver seat steers straight.
 const motionModule=()=>root.HaloVehicleMotion??(typeof require==='function'?require('./vehicle-motion.js'):null);
 const tickSeconds=1/(motion?.rate||60),SUSPENSION_HISTORY=12,REVERSE_SPEED=.05,motionLives=new Map();
 const isDriverSeat=seat=>String(seat?.Flags??'').split(/,\s*/).includes('Driver');
 function motionCollision(){const c=root.HaloVehicleMotionCollision;return c&&(!c.mapSha256||c.mapSha256===assets.mapSha256)&&c.available?.()?c:null;}
 function transformAt(r,t){
  const key=[t,Infinity];if(latest(r.parent,key)?.parent)return null;
  const p=latest(r.position,key)?.position,position=p&&!p.saturated?p.xyz:!p&&r.v.scenarioPlacement?r.v.scenarioPlacement.position:null;
  return position?{position,orientation:orientationAt(r,key),scale:latest(r.scale,key)?.scale??1}:null;
 }
 function driverAim(v,definition,t){
  const key=[t,Infinity],span=(seats.get(v.datum)||[]).find(s=>isDriverSeat(definition.seats[s.seat])&&le(v.start,s.start)&&le(s.start,key)&&(!s.end||!le(s.end,key)));
  return span?latest(span.aims,key)?.direction??null:null;
 }
 function motionLife(r,profile){
  let life=motionLives.get(r.v.id);
  if(!life){life={start:r.v.start[0],next:r.v.start[0],distance:[],steering:[],driven:[],reverse:false,raw:new Map(),collision:null};motionLives.set(r.v.id,life);}
  return life;
 }
 // 0x1803BC1BC/0x1803BC0B0 per tick up to t: tire distance (unwrapped) and steering angle.
 function jeepAt(life,r,definition,profile,t){
  const api=motionModule(),jeep=profile.humanJeep;
  while(life.next<=t){
   const tick=life.next,s=transformAt(r,tick),v=latest(r.velocity,[tick,Infinity])?.linearVelocity;
   const forward=s?.orientation.forward,speed=forward&&v?v[0]*forward[0]+v[1]*forward[1]+v[2]*forward[2]:0;
   life.reverse=speed< -REVERSE_SPEED?true:speed>REVERSE_SPEED?false:life.reverse;
   const aim=s?driverAim(r.v,definition,tick):null;let steering=life.steering.at(-1)??0;
   if(s)steering=api.steeringStep(steering,api.steeringTarget(forward,s.orientation.up,aim??forward,jeep,life.reverse),jeep,tickSeconds);
   life.distance.push((life.distance.at(-1)??0)+speed*tickSeconds);life.steering.push(steering);life.driven.push(!!aim);life.next++;
  }
  const i=t-life.start;return {distance:life.distance[i],steering:life.steering[i],driven:life.driven[i]};
 }
 // 0x1803DA15C raw compression per suspension entry at tick t (cached per life and collision).
 function suspensionRaw(life,r,model,profile,collision,t){
  if(life.collision!==collision){life.collision=collision;life.raw.clear();}
  let raw=life.raw.get(t);if(raw)return raw;
  const api=motionModule(),s=transformAt(r,t);
  raw=profile.suspension.map(e=>{
   const marker=model.render.markers.find(g=>g.Name.key===e.marker)?.Markers?.[0],node=s&&marker&&nodePose(model,marker.NodeIndex);
   if(!node)return 0;
   const up=s.orientation.up,at=compose(s,compose(node,{position:marker.Translation,orientation:basis(marker.Rotation),scale:1})).position;
   const ray=api.suspensionRay(at,up,e),hit=collision.lineTest(ray.from,ray.to);
   return api.suspensionCompression(hit?hit.t:null,hit?false:collision.pointInSolid(ray.from,ray.from.map((x,k)=>x+up[k]*10)),e);
  });
  life.raw.set(t,raw);if(life.raw.size>2048)life.raw.delete(life.raw.keys().next().value);
  return raw;
 }
 // Smoothed compression bytes (vehicle +0x4F4) at tick t from a fixed history window.
 function suspensionAt(life,r,model,profile,collision,t){
  const api=motionModule(),first=Math.max(life.start,t-SUSPENSION_HISTORY);
  let bytes=suspensionRaw(life,r,model,profile,collision,first).map(c=>api.quantize(c));
  for(let tick=first+1;tick<=t;tick++){const raw=suspensionRaw(life,r,model,profile,collision,tick);bytes=bytes.map((b,i)=>api.smoothCompression(raw[i],b));}
  return bytes;
 }
 function motionPose(r,definition,model,result,base,clock,order){
  const api=motionModule(),profile=motion?.vehicles?.[r.v.tagIndex],graph=profile&&motion.graphs?.[profile.graph];
  if(!api||!graph||result.parentDatum)return null;
  const life=motionLife(r,profile),k0=Math.floor(clock),fraction=order===Infinity?clock-k0:0,k1=fraction>0?k0+1:k0;
  if(k0<life.start)return null;
  const lerp=(a,b)=>a+(b-a)*fraction;
  let jeep=null,driven=false;
  if(profile.humanJeep){
   const a=jeepAt(life,r,definition,profile,k0),b=k1===k0?a:jeepAt(life,r,definition,profile,k1),c=profile.humanJeep.wheelCircumference.value;
   const tire=c>0?api.wrapTire(lerp(a.distance,b.distance)%c,c):0;
   jeep={frontTire:tire,rearTire:tire,steering:lerp(a.steering,b.steering)};driven=a.driven;
  }
  const collision=profile.suspension.length&&!(profile.havokVehiclePhysicsFlags&1)?motionCollision():null;
  let suspension=null;
  if(collision){const a=suspensionAt(life,r,model,profile,collision,k0),b=k1===k0?a:suspensionAt(life,r,model,profile,collision,k1);suspension=a.map((x,i)=>lerp(api.decode(x),api.decode(b[i])));}
  const inputs={jeep,suspension},composed=api.compose({graph,vehicle:profile,base,inputs});
  const source=['native-vehicle-overlays',jeep?'jeep-hook':null,suspension?'suspension':null].filter(Boolean).join('/');
  return {nodes:composed.nodes,source,motion:{
   recompose:nodes=>api.compose({graph,vehicle:profile,base:nodes,inputs}).nodes,
   summary:{source,tire:jeep?.frontTire??null,steering:jeep?.steering??null,steeringSource:jeep?driven?'recorded-driver-aim':'empty-driver-seat-straight':null,
    tireSource:jeep?'recorded-linear-velocity-along-forward':null,suspension,suspensionSource:!profile.suspension.length?null:profile.havokVehiclePhysicsFlags&1?'havok-flag-skips-suspension':suspension?'map-collision-rays':'map-collision-unavailable',
    applied:composed.applied.map(o=>o.name+'@'+Math.round(o.frame*1000)/1000),nativeVerified:false}},nativeVerified:false};
 }
 let cached=null;
 function sample(clock,order=Infinity){
  if(cached?.clock===clock&&cached.order===order)return cached;
  const key=[clock,order],active=rows.filter(r=>le(r.v.start,key)&&(!r.v.end||!le(r.v.end,key))),byDatum=new Map(active.map(r=>[r.v.datum,r])),resolved=new Map(),unsupported=[];
  function resolve(r,path=new Set()){
   if(resolved.has(r.v.id))return resolved.get(r.v.id);if(path.has(r.v.id))return null;path.add(r.v.id);
   const v=r.v,definition=defs.get(v.tagIndex),model=models.get(definition?.model?.id),regions=latest(r.regions,key),selected=definition&&model?selection(definition,model,v.scenarioPlacement,regions?.modelRegions):null;
   if(!selected||!assets.assets[v.renderModelTagId]){unsupported.push({id:v.id,reason:'exact-map-model-unavailable'});return null;}
   for(const reason of selected.unsupported||[])unsupported.push({id:v.id,reason});
   const p=latest(r.position,key),o=latest(r.orientation,key),s=latest(r.scale,key),parent=latest(r.parent,key),attachment=latest(r.attachment,key)?.attachment;
   let transform=null,transformSource='recorded-world-transform',scaleSource=s?'recorded':'reconstructed-unit-scale';
   if(parent?.parent){
    const owner=byDatum.get(parent.parent),world=owner&&resolve(owner,path);
    if(world&&attachment?.present&&attachment.parent.hex===parent.parent){
     const ownerModel=models.get(defs.get(owner.v.tagIndex)?.model.id),node=nodePose(ownerModel,attachment.node,new Set(),world.nodePose);
     const q=root.HaloQuantization??(typeof require==='function'?require('./halo3-quantization.js'):null);
     if(node&&q){const local={position:attachment.positionQuantized.map(v=>q.scalar(v,-3,3,16)),orientation:q.orientation(attachment.orientation),scale:s?.scale??1};transform=compose(world,compose(node,local));transformSource='recorded-parent-with-authored-bind-node';}
    }
    if(!transform){unsupported.push({id:v.id,reason:'unresolved-parent-transform'});return null;}
   }else if(p?.position&&!p.position.saturated){
    let position=[...p.position.xyz];
    const next=r.position[r.position.indexOf(p)+1];if(order===Infinity&&clock>p.key[0]&&next&&!next.position.saturated&&next.key[0]>clock&&next.key[0]-p.key[0]<=30&&Math.hypot(...next.position.xyz.map((v,i)=>v-position[i]))<=4&&!r.parent.some(s=>!le(s.key,p.key)&&le(s.key,next.key))){const t=Math.max(0,Math.min(1,(clock-p.key[0])/(next.key[0]-p.key[0])));position=position.map((x,i)=>x+(next.position.xyz[i]-x)*t);}
    let orientation=o?.orientation;
    const nextOrientation=o&&r.orientation[r.orientation.indexOf(o)+1];
    // Only consecutive simulation samples establish a render interval. Sparse
    // film gaps, same-tick packet queries and parent changes retain their rows.
    if(order===Infinity&&o&&clock>o.key[0]&&nextOrientation&&nextOrientation.key[0]>clock&&nextOrientation.key[0]-o.key[0]===1&&!(next&&next.key[0]<=nextOrientation.key[0]&&Math.hypot(...next.position.xyz.map((v,i)=>v-p.position.xyz[i]))>4)&&!r.parent.some(row=>!le(row.key,o.key)&&le(row.key,nextOrientation.key))){
     orientation=interpolateOrientation(o.orientation,nextOrientation.orientation,clock-o.key[0]);
    }
    if(!orientation&&v.scenarioPlacement){const[yaw,pitch,roll]=v.scenarioPlacement.rotationRadians;const cy=Math.cos(yaw/2),sy=Math.sin(yaw/2),cp=Math.cos(-pitch/2),sp=Math.sin(-pitch/2),cr=Math.cos(roll/2),sr=Math.sin(roll/2);orientation=basis([sr*cp*cy-cr*sp*sy,cr*sp*cy+sr*cp*sy,cr*cp*sy-sr*sp*cy,cr*cp*cy+sr*sp*sy]);}
    transform={position,orientation:orientation??identity,scale:s?.scale??1};
   }else if(!p&&v.scenarioPlacement){
    const[yaw,pitch,roll]=v.scenarioPlacement.rotationRadians;const rz=basis([0,0,Math.sin(yaw/2),Math.cos(yaw/2)]),ry=basis([0,-Math.sin(pitch/2),0,Math.cos(pitch/2)]),rx=basis([Math.sin(roll/2),0,0,Math.cos(roll/2)]);
    transform={position:v.scenarioPlacement.position,orientation:compose({position:[0,0,0],orientation:rz,scale:1},compose({position:[0,0,0],orientation:ry,scale:1},{position:[0,0,0],orientation:rx,scale:1})).orientation,scale:s?.scale??(v.scenarioPlacement.scaleRaw||1)};transformSource='authored-scenario-placement';
   }
   if(!transform||!transform.position.every(Number.isFinite)){unsupported.push({id:v.id,reason:'world-position-unavailable'});return null;}
   const health=latest(r.health,key),shield=latest(r.shield,key);
   const result={...transform,id:v.id,datum:v.datum,tagIndex:v.tagIndex,tagPath:v.tagPath,modelTagId:v.renderModelTagId,mapSha256:assets.mapSha256,selection:selected,parentDatum:parent?.parent??null,regionState:regions??null,vitality:{health:health?{...health.vitality.health,key:health.key}:null,shield:shield?{...shield.vitality.shield,key:shield.key}:null},provenance:{transform:transformSource,scale:scaleSource,pose:'authored-bind-pose',material:'authored-bitmaps-reconstructed-material',...(parent?.parent?{attachmentTranslation:'dll-4ea54/763ee0-minus-three-to-three'}:{}),nativeVerified:false}};
   const aim=aimFor(v,definition,key),profile=presentation?.vehicles?.[v.tagIndex];
   // After dismounting, hold the last local turret angle while its vehicle moves.
   const aimTransform=aim?.holdKey?{orientation:orientationAt(r,aim.holdKey)??result.orientation}:result;
   const aimPose=aim?turretPose(model,aimTransform,aim.direction,profile):null;
   if(aimPose){aimPose.aimKey=aim.key;result.provenance.pose=aimPose.source;}
   // The native overlays layer over the aim pose (or the bind pose); built when first read.
   if(motion?.vehicles?.[v.tagIndex]){
    let posed;
    Object.defineProperty(result,'nodePose',{enumerable:true,configurable:true,get(){
     if(posed===undefined){
      const base=aimPose?.nodes??model.render.nodes.map(n=>({name:n.Name.key,parent:n.ParentNode,translation:[...n.DefaultTranslation],rotation:[...n.DefaultRotation],scale:n.DefaultScale}));
      const moved=motionPose(r,definition,model,result,base,clock,order);
      posed=moved?{...(aimPose??{}),...moved,source:aimPose?aimPose.source+'+'+moved.source:moved.source}:aimPose;
      if(moved)result.provenance.pose=posed.source;
     }
     return posed;
    }});
   }else result.nodePose=aimPose;
   resolved.set(v.id,result);return result;
  }
  for(const r of active)resolve(r);
  cached={schema:'halo3-visible-vehicle-frame/v1',mapSha256:assets.mapSha256,clock,order,instances:[...resolved.values()],unsupported,weaponHits:(timeline.weaponHits||[]).filter(e=>le(e.key,key)&&e.key[0]>=clock-60)};return cached;
 }
 function sampleActor(track,clock,order,actor){
  const row=latest(track.attachments||[],[clock,order]),parent=row?.unitParent;
  if(!parent?.present)return actor;
  const datum=typeof parent.datum==='number'?parent.datum.toString(16).padStart(8,'0'):parent.datum,vehicle=sample(clock,order).instances.find(v=>v.datum===datum);
  const definition=defs.get(vehicle?.tagIndex),seat=definition?.seats[parent.seat],model=models.get(definition?.model.id),marker=model?.render.markers.find(g=>g.Name.key===seat?.MarkerName?.key)?.Markers?.[0];
  const node=marker&&nodePose(model,marker.NodeIndex,new Set(),vehicle?.nodePose);
  if(!vehicle||!seat||!marker||!node)return {...actor,position:null,status:'unresolved recorded vehicle seat'};
  const transform=compose(vehicle,compose(node,{position:marker.Translation,orientation:basis(marker.Rotation),scale:1}));
  const cameraMarker=model.render.markers.find(g=>g.Name.key===seat.UnitCamera?.CameraMarkerName?.key)?.Markers?.[0];
  const cameraNode=cameraMarker&&nodePose(model,cameraMarker.NodeIndex,new Set(),vehicle.nodePose);
  let camera=cameraNode?compose(vehicle,compose(cameraNode,{position:cameraMarker.Translation,orientation:basis(cameraMarker.Rotation),scale:1})):null;
  const profile=presentation?.vehicles?.[vehicle.tagIndex],cameraOffset=/ThirdPersonCamera/.test(seat.Flags)?cameraTrackPose(profile?.cameraTrack,vehicle.nodePose?.pitch??0):null;
  if(camera&&cameraOffset){
   const anchor=camera.position;
   // The track is authored around the camera marker in the seat's yaw frame.
   // Its own orientation supplies pitch; applying the gun pitch twice places
   // the camera inside the assembly instead of behind the mounted gunner.
   camera={...compose({position:anchor,orientation:transform.orientation,scale:vehicle.scale},cameraOffset),anchor,thirdPerson:true};
  }
  // Native 18038E598 attaches the unit to the seat marker and starts the seat
  // mode's enter clip in the same step, so the first recorded row of this
  // seated run is the entry. A run that is inherited at a track start, or that
  // begins with the track itself, has no recorded entry.
  const attachments=track.attachments||[];let first=attachments.indexOf(row);
  const sameSeat=r=>r?.unitParent?.present&&hex(r.unitParent.datum)===datum&&r.unitParent.seat===parent.seat;
  while(first>0&&sameSeat(attachments[first-1]))first--;
  const runStart=attachments[first]??row;
  const entryKey=!runStart.inherited&&track.start&&!le(runStart.key,track.start)?runStart.key:null;
  const exit=(exitRequests.get(hex(track.datum))??[]).find(t=>t.vehicleDatum===datum&&t.seat===parent.seat&&le(runStart.key,t.key)&&le(t.key,[clock,order]));
  const support=presentation?.supportWeapons?.[vehicle.tagIndex];
  let after=first;while(after<attachments.length&&sameSeat(attachments[after]))after++;
  const detachKey=attachments[after]?.key??null;
  // A request bit alone cannot certify a tear-off. The accepted parent clear
  // and a new matching DetachedWeapon inventory entry supply that evidence.
  const before=latest(track.inventory||[],runStart.key),hadWeapon=Object.values(before?.weapons||{}).some(w=>w?.tagIndex===support?.detachedTag); // inventory weapons are keyed by slot
  const transfer=support&&/AllowsExitAndDetach/.test(seat.Flags)&&detachKey&&!hadWeapon&&(track.inventory||[]).find(r=>r.key[0]>=detachKey[0]-2&&r.key[0]<=detachKey[0]+2&&r.weapons?.[r.primary]?.tagIndex===support.detachedTag);
  const exitKind=transfer?'detach':'exit';
  // Native following-camera inputs (vehicle-camera.js header): seat unit camera and track, focus
  // (0x1803555EC/0x180355898), command origin (+0x88) and the ultimate parent's velocity.
  const cameraProfile=cameras?.vehicles?.[vehicle.tagIndex],seatCamera=cameraProfile?.seats?.[parent.seat],cameraApi=cameraModule();
  let following=null;
  if(seatCamera&&cameraApi){
   const unitCamera=seatCamera.unitCamera,flags=seatCamera.flags;
   // 0x1802146C0: track = tracks[min(prefer tight, count-1)], else the globals camera track. The
   // prefer-tight inputs (unit +0x172 bit 0, 0x1800F01A0) are not modelled; no packaged seat has two.
   const trackId=unitCamera.tracks.length?unitCamera.tracks[0]:cameras.globals?.defaultTrack??null;
   const top=ultimateParent(vehicle,sample(clock,order).instances);
   let focus=centerOfMassOf(vehicle),focusSource='vehicle-root-rigid-body-centre-of-mass';
   if(!cameraApi.driverFocus(flags)&&unitCamera.marker){
    const m=model.render.markers.find(g=>g.Name.key===unitCamera.marker)?.Markers?.[0],n=m&&nodePose(model,m.NodeIndex,new Set(),vehicle.nodePose);
    if(n){focus=compose(vehicle,compose(n,{position:m.Translation,orientation:basis(m.Rotation),scale:1})).position;focusSource='seat-camera-marker';}
    else focusSource='seat-camera-marker-unresolved';
   }
   following={thirdPerson:cameraApi.seatUsesThirdPerson(flags,{entering:!!exit}),enteringSource:'recorded-exit-request',flags,trackId,
    points:cameras.tracks?.[trackId]?.points??null,camera:unitCamera,focus,focusSource,origin:centerOfMassOf(top),
    velocity:velocityOf(top.datum,[clock,order]),velocityDatum:top.datum,physicsType:cameraProfile.physicsType,alienScoutFlags:cameraProfile.alienScoutFlags,
    vehicleForward:vehicle.orientation.forward,centerOfMassSource:cameraProfile.rootRigidBody?.source??null,transitions:cameras.globals??null,nativeVerified:false};
  }
  return {...actor,position:transform.position,status:'recorded seat/authored marker',vehicleSeat:{vehicleId:vehicle.id,vehicleDatum:datum,definitionId:vehicle.tagIndex,index:parent.seat,label:seat.Label.key,flags:seat.Flags,marker:seat.MarkerName.key,transform,camera,following,hud:presentation?.vehicles?.[vehicle.tagIndex]?.hud??null,turretPitch:vehicle.nodePose?.pitch??null,vitality:vehicle.vitality,key:row.key,runKey:runStart.key,entryKey,exitKey:exit?.key??null,exitKind,detachKey:transfer?detachKey:null,weaponType:support?.weaponType??null,integratedTags:support?.integratedTags??null,sourceBit:row.sourceBit,source:'recorded-unit-parent/authored-seat-marker',nativeVerified:false}};
 }
 // followingVelocity(datum, key): the ultimate parent's recorded linear velocity for the camera
 // acceleration replay; followingCenterOfMass(instance) for diagnostics.
 return{sample,sampleActor,followingVelocity:velocityOf,followingCenterOfMass:centerOfMassOf};
}
const api={create,latest,rotate,basis,compose,nodePose,selection,turretPose,cameraTrackPose,interpolateOrientation};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.HaloVehiclePlayback=api;
})(globalThis);
