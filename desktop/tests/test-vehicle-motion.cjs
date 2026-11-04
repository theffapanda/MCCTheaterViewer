'use strict';
// Native vehicle overlays (desktop/web/vehicle-motion.js) and their film inputs in vehicle-playback.js.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {openArchive}=require('../tools/asset-archive.cjs');
const motion=require('../web/vehicle-motion.js'),playback=require('../web/vehicle-playback.js');
const f=Math.fround,near=(a,b,e=1e-6,m='')=>assert.ok(Math.abs(a-b)<=e,`${m} ${a} vs ${b}`);
const qmul=(a,b)=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
const sameRotation=(a,b,e=1e-5,m='')=>{const d=Math.abs(a.reduce((s,x,i)=>s+x*b[i],0));near(d,1,e,m+' rotation');};

// 0x1800A34F0: largest byte b with b/255 <= value; 0xFF decodes to exactly 1.
assert.equal(motion.quantize(0),0);assert.equal(motion.quantize(1),255);assert.equal(motion.decode(255),1);
for(let b=0;b<256;b++)assert.equal(motion.quantize(motion.decode(b)),b,'byte '+b+' round-trips');
assert.equal(motion.quantize(f(.5)),127);assert.ok(motion.decode(motion.quantize(.3))<=f(.3));
// 0.5 smoothing toward the raw value.
assert.equal(motion.smoothCompression(1,0),127);assert.equal(motion.smoothCompression(0,255),127);
// 0x18023FF04 snapping.
assert.equal(motion.snappedFrame(1.00005,5),1);assert.equal(motion.snappedFrame(1.99995,5),2);assert.equal(motion.snappedFrame(4.5,5),4);near(motion.snappedFrame(1.5,5),1.5);
// Tire wrap 0x1803BC4C4: fmodf, + circumference when negative, 0 for circumference <= 0.001.
near(motion.wrapTire(2.6,1.25),f(f(2.6)%f(1.25)));near(motion.wrapTire(-.25,1.25),1,1e-6);assert.equal(motion.wrapTire(3,0),0);
assert.equal(motion.tirePhase(.5,0),0);near(motion.tirePhase(.625,1.25),.5);

const repo=path.resolve(__dirname,'../..'),asset=JSON.parse(fs.readFileSync(path.join(repo,'desktop/web/slice/assets/vehicle-motion.json'),'utf8'));
assert.equal(asset.schema,'halo3-vehicle-motion/v1');
const standoff='cf446dad65705482e80f190cdb7cfed48d204f863c0c74c4d70e2bce6145809a',map=asset.maps[standoff];
const hog=map.vehicles[783],graph=asset.graphs[hog.graph],jeep=hog.humanJeep;
assert.equal(hog.tagPath,'objects\\vehicles\\warthog\\warthog');assert.equal(hog.physicsType,1);
// Turning control is stored in radians (60 deg, 540 deg/s); the cusp is 1.75 deg.
assert.equal(jeep.maximumLeftTurn.bits,'0x3F860A92');assert.equal(jeep.maximumRightTurn.bits,'0xBF860A92');assert.equal(jeep.turnRate.bits,'0x4116CBE4');
near(jeep.overdampenCuspAngle.value,1.75*Math.PI/180,1e-7);near(jeep.wheelCircumference.value,1.25);
assert.deepEqual(jeep.hooks,{groundSpeed:4,groundSpeedRear:5,steering:6});
assert.deepEqual(hog.suspension.map(s=>[s.label,s.marker]),[['suspension:left:back','left_back_tire'],['suspension:left:front','left_front_tire'],['suspension:right:back','right_back_tire'],['suspension:right:front','right_front_tire']]);
const mongoose=map.vehicles[350];assert.equal(mongoose.humanJeep.hooks.groundSpeedRear,null,'the Mongoose graph has no ground_speed_rear');

// Overdampen (0x1803AA230): sign(a)*cusp*(|a|/cusp)^exponent, clamped to +-pi.
const cusp=jeep.overdampenCuspAngle.value,exponent=jeep.overdampenExponent.value;
near(motion.overdampen(cusp,cusp,exponent),cusp,1e-7);near(motion.overdampen(-cusp/4,cusp,exponent),-cusp*Math.pow(.25,1.5),1e-7);
near(motion.overdampen(.5,cusp,exponent),cusp*Math.pow(.5/cusp,exponent),1e-5);
near(motion.overdampen(1,cusp,exponent),Math.PI,1e-6,'large errors saturate at pi');
// Target: desired facing 90 deg left of forward; negated in reverse.
const F=[1,0,0],U=[0,0,1];
near(motion.steeringTarget(F,U,[0,1,0],null),Math.PI/2,1e-6);near(motion.steeringTarget(F,U,[0,-1,0],null),-Math.PI/2,1e-6);
near(motion.steeringTarget(F,U,[1,.001,0],jeep,true),-motion.overdampen(Math.atan2(.001,1),cusp,exponent),1e-7);
// Rate limit 0x180602AE0: 9.424778 rad/s * 1/60 per tick, clamp at +-60 deg, take the target on overshoot.
const dt=1/60;let s=0;
for(let i=0;i<6;i++)s=motion.steeringStep(s,Math.PI,jeep,dt);
near(s,6*f(f(jeep.turnRate.value)*f(dt)),1e-5);
for(let i=0;i<4;i++)s=motion.steeringStep(s,Math.PI,jeep,dt);
assert.equal(s,f(jeep.maximumLeftTurn.value),'clamped at maximum left turn');
near(motion.steeringStep(.1,.15,jeep,dt),.15,1e-7,'overshoot takes the target');
// Suspension compression 0x1803DA15C.
const e=hog.suspension[0];
assert.equal(motion.suspensionCompression(1,false,e),0);near(motion.suspensionCompression(e.fullCompressionGroundDepth/e.fullExtensionGroundDepth,false,e),1,1e-5);
assert.equal(motion.suspensionCompression(null,true,e),1);assert.equal(motion.suspensionCompression(null,false,e),0);
assert.equal(motion.suspensionCompression(.05,false,e),1,'clamped at full compression');
const ray=motion.suspensionRay([1,2,3],[0,0,1],e);assert.deepEqual(ray.from,[1,2,3].map(f));near(ray.to[2],3-e.fullExtensionGroundDepth,1e-6);

// Overlays on the warthog bind pose.
const archive=openArchive(path.join(repo,'desktop/generated/assets.zip'));
let interactions;try{interactions=JSON.parse(archive.read('animated/interactions/'+standoff+'.json'));}finally{archive.close();}
const definition=interactions.vehicles.find(v=>v.id===783),model=interactions.models.find(m=>m.id===definition.model.id);
const bind=model.render.nodes.map(n=>({name:n.Name.key,parent:n.ParentNode,translation:[...n.DefaultTranslation],rotation:[...n.DefaultRotation],scale:n.DefaultScale}));
const index=name=>bind.findIndex(n=>n.name===name);
const posed=(inputs)=>motion.compose({graph,vehicle:hog,base:bind,inputs}).nodes;
// ground_speed keys 0/2/4 = identity, 180 deg, identity: phase 0.25 is frame 1, a 90 deg turn about y.
let nodes=posed({jeep:{frontTire:1.25*.25,rearTire:0,steering:0},suspension:null});
sameRotation(nodes[index('lf_tire')].rotation,qmul(bind[index('lf_tire')].rotation,[0,-Math.SQRT1_2,0,-Math.SQRT1_2]),1e-5,'front tire');
sameRotation(nodes[index('lb_tire')].rotation,bind[index('lb_tire')].rotation,1e-6,'rear tire at phase 0');
assert.deepEqual(nodes[index('hull')],bind[index('hull')],'hull untouched');
// Steering through blend screen 0 (35 deg per frame, one frame each side): +35 deg is the full left frame.
const steering=graph.resources[6],screen=graph.BlendScreens[0];near(screen.LeftYawPerFrame.radians,35*Math.PI/180,1e-6);
nodes=posed({jeep:{frontTire:0,rearTire:0,steering:screen.LeftYawPerFrame.radians},suspension:null});
const knuckle=index('lf_engine'),stored=steering.animationData.Rotations[steering.animatedFlags.rotation.slice(0,knuckle).filter(Boolean).length][2];
sameRotation(nodes[knuckle].rotation,qmul(bind[knuckle].rotation,[stored.X,stored.Y,stored.Z,stored.W]),1e-5,'front knuckle at full left');
nodes=posed({jeep:{frontTire:0,rearTire:0,steering:1},suspension:null});
sameRotation(nodes[knuckle].rotation,qmul(bind[knuckle].rotation,[stored.X,stored.Y,stored.Z,stored.W]),1e-5,'the screen clamps beyond 35 deg');
// Suspension phase 1 is the last (compressed) frame of each 2-frame overlay.
nodes=posed({jeep:null,suspension:[1,0,0,0]});
const arm=index('lb_suspension'),last=graph.resources[0].animationData.Rotations[0][1];
sameRotation(nodes[arm].rotation,qmul(bind[arm].rotation,[last.X,last.Y,last.Z,last.W]),1e-5,'compressed rear-left arm');

// Film inputs through vehicle-playback.js: a warthog driving +x at 6 wu/s for 2 s over flat ground.
const identity={forward:[1,0,0],left:[0,1,0],up:[0,0,1]},height=0,states=[];
for(let t=0;t<=120;t++)states.push({key:[t,0],position:{xyz:[6*t/60,0,height],saturated:false},orientation:identity,linearVelocity:[6,0,0],scale:1});
const timeline={schema:'halo3-film-vehicles/v1',mapSha256:standoff,vehicles:[{id:'hog@0',datum:'0000abcd',tagIndex:783,renderModelTagId:model.render.id,start:[0,0],end:null,states}]};
const aims=[];for(let t=0;t<=120;t++)aims.push([t,0,t,...(t<60?[1,0,0]:[0,1,0]),0]);
const tracks=[{id:1,slot:0,datum:'00001111',start:[0,0],end:null,aims,attachments:[{key:[0,0],unitParent:{present:true,datum:0xabcd,seat:0}}]}];
let rays=0;
globalThis.HaloVehicleMotionCollision={available:()=>true,lineTest:(a,b)=>{rays++;if(a[2]<0===b[2]<0)return null;return {t:a[2]/(a[2]-b[2])};},pointInSolid:p=>p[2]<0};
try{
 const api=playback.create(timeline,interactions,tracks,null,null,{vehicles:map.vehicles,graphs:asset.graphs,rate:60});
 const at=(clock,order=Infinity)=>api.sample(clock,order).instances[0];
 const v60=at(60);
 assert.equal(rays,0,'nodePose is built only when read');
 const pose=v60.nodePose,summary=pose.motion.summary;
 assert.ok(rays>0);assert.equal(v60.provenance.pose,'native-vehicle-overlays/jeep-hook/suspension');
 // 61 ticks of 0.1 wu along forward: 6.1 wu, wrapped by 1.25.
 near(summary.tire,f(6.1%1.25),2e-4,'tire position');assert.equal(summary.steeringSource,'recorded-driver-aim');
 near(at(59).nodePose.motion.summary.steering,0,1e-7,'aim ahead keeps the wheels straight');
 near(at(67).nodePose.motion.summary.steering,f(jeep.maximumLeftTurn.value),1e-6,'a 90 deg left aim reaches full lock within seven ticks');
 // The tire marker hangs 0.23 below the hull node (0.42 above the origin): with the origin on the
 // ground the ray meets it 0.19 down, about 2/3 compressed - the arms' bind pose (+30 to -15 deg).
 const hull=playback.nodePose(model,0),markerZ=height+hull.position[2]-.23,t=markerZ/e.fullExtensionGroundDepth,raw=motion.suspensionCompression(f(t),false,e);
 near(raw,2/3,.02,'rest compression');
 near(summary.suspension[0],motion.decode(motion.quantize(raw)),1/255+1e-6,'steady compression from the map ray');
 assert.ok(summary.suspension.every(x=>Math.abs(x-raw)<=1/255+1e-6),'all four wheels rest at the same compression');
 const rest=pose.nodes[index('lb_suspension')].rotation,arm0=bind[index('lb_suspension')].rotation;
 sameRotation(rest,arm0,2e-3,'resting arm near its bind angle');
 // A fractional clock blends the two ticks' inputs.
 const half=at(60.5).nodePose.motion.summary;near(half.tire,f((6.1+.05)%1.25),2e-4);
 // Recompose over another base keeps the same overlays.
 const again=pose.motion.recompose(bind);assert.deepEqual(again,pose.nodes);
 // Without map collision the suspension overlays are skipped; the jeep hook still runs.
 globalThis.HaloVehicleMotionCollision=null;
 const bare=playback.create(timeline,interactions,tracks,null,null,{vehicles:map.vehicles,graphs:asset.graphs,rate:60}).sample(60).instances[0].nodePose;
 assert.equal(bare.motion.summary.suspensionSource,'map-collision-unavailable');assert.equal(bare.source,'native-vehicle-overlays/jeep-hook');
 // No motion asset: the bind pose stays (no nodePose).
 assert.equal(playback.create(timeline,interactions,tracks,null,null,null).sample(60).instances[0].nodePose,null);
}finally{delete globalThis.HaloVehicleMotionCollision;}
console.log('Vehicle motion: native overlay sampling, jeep tire/steering replay and suspension rays passed.');
