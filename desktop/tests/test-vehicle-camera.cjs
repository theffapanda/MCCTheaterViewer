'use strict';
// Native following camera (desktop/web/vehicle-camera.js) against halo3.dll constants, the packaged
// vehicle camera asset, and vehicle-playback.js seat inputs on the installed Sandtrap tags.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {openArchive}=require('../tools/asset-archive.cjs');
const camera=require('../web/vehicle-camera.js');
globalThis.HaloVehicleCamera=camera;
const playback=require('../web/vehicle-playback.js');
const bits=x=>{const b=new DataView(new ArrayBuffer(4));b.setFloat32(0,x,true);return b.getUint32(0,true);};
const close=(a,b,e,m)=>a.forEach((x,i)=>assert.ok(Math.abs(x-b[i])<=e,`${m}: [${a}] vs [${b}]`));
const cameras=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../web/slice/assets/vehicle-cameras.json'),'utf8'));
assert.equal(cameras.schema,'halo3-vehicle-cameras/v1');
const hash='06a5828014dfc222e4e82cb2ec1eb3723164d3d681c040f62910f291e4686c14',map=cameras.maps[hash];
assert.ok(map,'Sandtrap camera profile');
// Globals camera block (matg +0x3F8): enter/exit vehicle transition seconds and the default track.
assert.equal(Math.fround(map.globals.enterVehicleTransitionTime),Math.fround(0.55));assert.equal(Math.fround(map.globals.exitVehicleTransitionTime),Math.fround(0.5));
assert.equal(map.tracks[map.globals.defaultTrack].name,'globals\\default_unit_camera_track');

// 0x18017EC48 field of view: profile degrees, 70 degrees without one, 0x180846A24 when rejected.
assert.equal(bits(camera.vehicleFov(null)),0x3F9C61AA);
assert.equal(bits(camera.vehicleFov(200)),0x3CAEAE08);
assert.equal(camera.vehicleFov(95),Math.fround(95*Math.fround(0.01745329238474369)));
assert.equal(bits(camera.vehicleFov(150)),bits(Math.fround(150*Math.fround(0.01745329238474369))));
// 0x1801326E8 seat rule.
assert.equal(camera.seatUsesThirdPerson(0x14),true);
assert.equal(camera.seatUsesThirdPerson(0x40),false);
assert.equal(camera.seatUsesThirdPerson(0x40,{entering:true}),true);
assert.equal(camera.driverFocus(0x14),true);assert.equal(camera.driverFocus(0x10),false);
// 0x1800A10EC forward of the authored track ends (look straight down / straight up).
const s=Math.SQRT1_2;
close(camera.trackDirection([0,-s,0,-s]),[0,0,-1],1e-6,'down');
close(camera.trackDirection([0,s,0,-s]),[0,0,1],1e-6,'up');
// 0x180214D80 interpolates the four samples exactly at their knots; 0x1802146C0 windows.
const points=Array.from({length:13},(_,i)=>({position:[i*i,i,-i],orientation:[0,0,0,1]}));
for(const k of [3,4,5,6,7,8,9]){const t=Math.fround(k/12),r=camera.trackSample(points,t).position;close(r,[k*k,k,-k],2e-4,'knot '+k);}
assert.equal(camera.trackSample(points,0).index,0);assert.equal(camera.trackSample(points,1).index,9);assert.equal(camera.trackSample(points,0.5).index,5);
assert.equal(camera.trackSample(points.slice(0,3),0.5).fallback,true);

const hog=map.vehicles[1529],driver=hog.seats[0],track=map.tracks[driver.unitCamera.tracks[0]];
assert.equal(track.name,'camera\\warthog_d_camera');
assert.equal(hog.rootRigidBody.source,'tag-rigid-body');assert.equal(hog.rootRigidBody.node,0);
// 0x180214A54: the bisection lands where the track direction's elevation equals the pitch.
let previous=-Infinity;
for(const pitch of [-0.78,-0.4,0,0.4,0.78]){
 const t=camera.trackParameter(track.points,Math.fround(pitch)),d=camera.trackSample(track.points,t).direction;
 assert.ok(Math.abs(Math.atan2(d[2],Math.hypot(d[0],d[1]))-pitch)<2e-3,'elevation matches pitch '+pitch);
 assert.ok(t>previous,'t increases with pitch');previous=t;
}
// Pre-collision eye = focus + yaw-rotated track position (observer 0x1801802B4 + 0x18018081C).
for(const [yaw,pitch] of [[0,0],[1.1,-0.3],[-2.5,0.6]]){
 const c=camera.followingCamera({points:track.points,focus:[10,20,5],yaw,pitch});
 const P=c.trackPosition,cy=Math.cos(yaw),sy=Math.sin(yaw);
 close(c.eye,[10+cy*P[0]-sy*P[1],20+sy*P[0]+cy*P[1],5+P[2]],2e-4,'eye');
 close(c.forward,[Math.cos(yaw)*Math.cos(pitch),Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch)],1e-6,'forward');
 if(pitch===0)assert.ok(P[0]<-1&&P[2]>0.3,'level camera sits behind and above the focus');
}
// 0x180214B28: driving forward at 20 wu/s settles at -maximum along the heading (axial weight 1),
// approached at no more than dt * maximum camera velocity per update.
const accel=driver.unitCamera.acceleration[0];let state=[0,0,0];
const first=camera.accelerationStep(state,1/60,[1,0,0],[0,0,1],[20,0,0],accel);
close(first,[-accel.maximumVelocity/60,0,0],1e-6,'rate limit');
for(let i=0;i<120;i++)state=camera.accelerationStep(state,1/60,[1,0,0],[0,0,1],[20,0,0],accel);
close(state,[-accel.axes[0].maximum,0,0],1e-6,'settled offset');
for(let i=0;i<120;i++)state=camera.accelerationStep(state,1/60,[0,1,0],[0,0,1],[0,0,0],accel);
close(state,[0,0,0],1e-6,'returns at rest');

// vehicle-playback.js seat inputs on the installed Sandtrap definitions.
const archive=openArchive(path.resolve(__dirname,'../generated/assets.zip'));
try{
 const manifest=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../generated/assets-manifest.json'),'utf8'));
 const stored=new Map(manifest.files.map(f=>[f.name,f.archivePath??f.name]));
 const assets=JSON.parse(archive.read(stored.get('animated/interactions/'+hash+'.json')));
 const identity={forward:[1,0,0],left:[0,1,0],up:[0,0,1]},turn=playback.basis([0,0,Math.sin(Math.PI/4),Math.cos(Math.PI/4)]);
 const hogModel=assets.models.find(m=>m.id===assets.vehicles.find(v=>v.id===1529).model.id);
 const life=(datum,tagIndex,states)=>({id:datum+'@0',datum,tagIndex,renderModelTagId:assets.models.find(m=>m.id===assets.vehicles.find(v=>v.id===tagIndex).model.id).render.id,start:[0,0],end:null,states});
 const warthog=life('000000aa',1529,[{key:[0,0],position:{xyz:[5,6,7]},orientation:turn,scale:1,parent:null,linearVelocity:[0,12,0]}]);
 const timeline={schema:'halo3-film-vehicles/v1',mapSha256:hash,vehicles:[warthog]};
 const seatTrack=(seat,datum='000000aa')=>({id:seat+1,slot:seat,start:[0,0],end:null,datum:'0000010'+seat,attachments:[{key:[0,0],sourceBit:1,unitParent:{present:true,datum,seat}}],aims:[[0,0,0,1,0,0]]});
 const p=playback.create(timeline,assets,[seatTrack(0),seatTrack(1)],null,map);
 const drive=p.sampleActor(seatTrack(0),10,Infinity,{aim:{direction:[1,0,0]}}).vehicleSeat.following;
 assert.equal(drive.thirdPerson,true);assert.equal(drive.focusSource,'vehicle-root-rigid-body-centre-of-mass');
 assert.equal(drive.trackId,1929);assert.equal(drive.points.length,13);assert.deepEqual(drive.velocity,[0,12,0]);
 // Root body on node 0: centre of mass through the render model's node 0 bind transform.
 const node0=playback.nodePose(hogModel,0),local=playback.compose(node0,{position:hog.rootRigidBody.centerOfMass,orientation:identity,scale:1}).position;
 close(drive.focus,playback.compose({position:[5,6,7],orientation:turn,scale:1},{position:local,orientation:identity,scale:1}).position,1e-5,'driver focus');
 close(drive.origin,drive.focus,1e-6,'origin is the same centre of mass');
 const ride=p.sampleActor(seatTrack(1),10,Infinity,{aim:{direction:[1,0,0]}}).vehicleSeat.following;
 assert.equal(ride.focusSource,'seat-camera-marker');assert.equal(ride.trackId,map.vehicles[1529].seats[1].unitCamera.tracks[0]);
 const marker=hogModel.render.markers.find(g=>g.Name.key==='camera_rider').Markers[0];
 assert.ok(Math.hypot(...ride.focus.map((x,i)=>x-drive.focus[i]))>0.1,'passenger focus is the camera_rider marker, not the centre of mass');
 assert.ok(marker,'camera_rider marker exists');
}finally{archive.close();}
console.log('vehicle camera: native math, Sandtrap profile and seat inputs ok');
