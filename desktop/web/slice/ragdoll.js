import * as T from './three.module.js';
const v=a=>new T.Vector3(...a),q=()=>new T.Quaternion(),dt=1/60;
const frame=(c,s)=>q().setFromRotationMatrix(new T.Matrix4().makeBasis(v(c[s+'forward']),v(c[s+'left']),v(c[s+'up'])));
// Native shapes and constraint frames, with a deterministic projection solver.
// Native parameters feed a reconstructed solver; this does not reproduce Havok.
export class SpartanRagdoll {
 constructor(rig,profile,velocity,contact,recordedTranslation=false){
  this.rig=rig;this.profile=profile;this.contact=contact;this.tick=0;this.recordedTranslation=recordedTranslation;
  this.contactScratch={arm:new T.Vector3(),position:new T.Vector3(),previous:new T.Vector3(),delta:new T.Vector3(),torque:new T.Vector3(),impulse:new T.Vector3(),response:new T.Vector3(),inverseRotation:new T.Quaternion()};
  this.rootRotation=rig.root.quaternion.clone();
  this.pose=rig.bones.map(b=>({position:b.position.clone(),rotation:b.quaternion.clone(),scale:b.scale.clone()}));
  const volume=profile.bodies.reduce((n,b)=>n+b.volume,0);
  this.bodies=profile.bodies.map(def=>{
   const bone=rig.byName[def.name];if(!bone)throw Error('Missing physics bone '+def.name);
   let points=def.points.map(v);const center=v(def.centerOfMass);
   if(def.shape==='pill'&&points.length===2){
    // Cover the capsule shaft as well as its caps. Overlapping spheres avoid
    // the old endpoint-only hole where a rail or triangle cut through a limb.
    const [a,b]=points,count=Math.max(1,Math.ceil(a.distanceTo(b)/Math.max(.005,def.radius*.75)));
    points=Array.from({length:count+1},(_,i)=>a.clone().lerp(b,i/count));
   }
   const rotation=bone.getWorldQuaternion(q()),position=bone.localToWorld(center.clone());
   const mass=profile.mass*def.volume/volume;
   const inertia=new T.Matrix3().set(...def.inertia).invert().multiplyScalar(1/mass);
   return {def,bone,points:points.map(p=>p.sub(center)),center,position,previous:position.clone().addScaledVector(velocity,-dt),rotation,previousRotation:rotation.clone(),inverseMass:1/mass,inertia};
  });
  const byName=new Map(this.bodies.map(b=>[b.def.name,b]));
  this.constraints=profile.constraints.map(c=>({...c,a:byName.get(c.a),b:byName.get(c.b),pa:v(c.aposition),pb:v(c.bposition),qa:frame(c,'a'),qb:frame(c,'b')}));
 }
 reference(){return this.bodies.map(b=>({position:b.position.clone(),rotation:b.rotation.clone()}));}
 center(){const center=new T.Vector3();let mass=0;for(const b of this.bodies){const m=1/b.inverseMass;center.addScaledVector(b.position,m);mass+=m;}return center.divideScalar(mass);}
 retainRecordedTranslation(center){
  if(!center)return;
  // Film object positions own horizontal root motion. Contact/joint projection
  // may change articulation, but must not accumulate a second sliding trajectory.
  const delta=center.sub(this.center());delta.z=0;
  const velocity=new T.Vector3();let mass=0;
  for(const b of this.bodies){const m=1/b.inverseMass;velocity.addScaledVector(b.position.clone().sub(b.previous),m);mass+=m;}
  velocity.divideScalar(mass);velocity.z=0;
  for(const b of this.bodies){b.position.add(delta);b.previous.add(delta).add(velocity);}
 }
 attachRig(rig){this.rig=rig;for(const b of this.bodies)b.bone=rig.byName[b.def.name];}
 captureState(){
  this.endPresentation();
  return {tick:this.tick,bodies:this.bodies.map(b=>({position:b.position.toArray(),previous:b.previous.toArray(),rotation:b.rotation.toArray(),previousRotation:b.previousRotation.toArray()}))};
 }
 restoreState(state){
  this.endPresentation();this.tick=state.tick;
  this.bodies.forEach((b,i)=>{const s=state.bodies[i];b.position.fromArray(s.position);b.previous.fromArray(s.previous);b.rotation.fromArray(s.rotation);b.previousRotation.fromArray(s.previousRotation);});
 }
 endPresentation(){
  if(!this.presentation)return;
  this.bodies.forEach((b,i)=>{const state=this.presentation[i];b.position.copy(state.position);b.previous.copy(state.previous);b.rotation.copy(state.rotation);b.previousRotation.copy(state.previousRotation);});this.presentation=null;
 }
 beginPresentation(delta){
  this.endPresentation();
  const state=this.bodies.map(b=>({position:b.position.clone(),previous:b.previous.clone(),rotation:b.rotation.clone(),previousRotation:b.previousRotation.clone()}));
  this.shift(delta);this.presentation=state;
 }
 shift(delta){
  this.endPresentation();
  if(delta.lengthSq()<1e-24)return;
  const reference=this.reference();
  for(const b of this.bodies){b.position.add(delta);b.previous.add(delta);}
  const center=this.recordedTranslation?this.center():null;
  // Recorded corpse motion is a sweep, not a teleport past map triangles.
  this.solveContacts(reference,false);
  this.retainRecordedTranslation(center);
 }
 rotate(b,delta){const angle=delta.length();if(angle>1e-9)b.rotation.premultiply(q().setFromAxisAngle(delta.multiplyScalar(1/angle),Math.min(angle,.15))).normalize();}
 torque(b,torque){return torque.clone().applyQuaternion(b.rotation.clone().invert()).applyMatrix3(b.inertia).applyQuaternion(b.rotation);}
 joint(c){
  const a=c.a,b=c.b,ra=c.pa.clone().sub(a.center).applyQuaternion(a.rotation),rb=c.pb.clone().sub(b.center).applyQuaternion(b.rotation);
  const error=b.position.clone().add(rb).sub(a.position).sub(ra),length=error.length();
  if(length>1e-8){
   const normal=error.clone().divideScalar(length),ta=ra.clone().cross(normal),tb=rb.clone().cross(normal);
   const weight=a.inverseMass+b.inverseMass+ta.dot(this.torque(a,ta))+tb.dot(this.torque(b,tb));
   const impulse=error.multiplyScalar(.7/weight);
   a.position.addScaledVector(impulse,a.inverseMass);b.position.addScaledVector(impulse,-b.inverseMass);
   this.rotate(a,this.torque(a,ra.cross(impulse)));this.rotate(b,this.torque(b,rb.cross(impulse)).negate());
  }
  const fa=a.rotation.clone().multiply(c.qa),fb=b.rotation.clone().multiply(c.qb),relative=fa.clone().invert().multiply(fb);
  const e=new T.Euler().setFromQuaternion(relative,'XYZ');
  const angles=[e.x,e.y,e.z].map((x,i)=>T.MathUtils.clamp(x,T.MathUtils.degToRad(c.limits[i][0]),T.MathUtils.degToRad(c.limits[i][1])));
  const target=q().setFromEuler(new T.Euler(...angles,'XYZ'));
  const correction=fa.clone().multiply(target).multiply(fb.invert());
  b.rotation.premultiply(q().slerp(correction,.45)).normalize();
  a.rotation.premultiply(q().slerp(correction.clone().invert(),.45)).normalize();
 }
 step(){
  this.endPresentation();
  const center=this.recordedTranslation?this.center():null;
  const reference=this.reference();
  for(const b of this.bodies){
   const previous=b.position.clone(),speed=b.position.clone().sub(b.previous).multiplyScalar(Math.exp(-b.def.linearDamping*dt));
   b.position.add(speed);b.position.z-=this.profile.gravity*dt*dt;b.previous.copy(previous);
   const spin=b.rotation.clone().multiply(b.previousRotation.clone().invert());b.previousRotation.copy(b.rotation);
   b.rotation.premultiply(q().slerp(spin,Math.exp(-b.def.angularDamping*dt))).normalize();
  }
  this.solveContacts(reference,true);
  this.retainRecordedTranslation(center);
  this.tick++;
 }
 solveContacts(reference,joints){
  const scratch=this.contactScratch,respond=(b,torque)=>scratch.response.copy(torque).applyQuaternion(scratch.inverseRotation.copy(b.rotation).invert()).applyMatrix3(b.inertia).applyQuaternion(b.rotation);
  const velocities=this.bodies.map(b=>b.position.clone().sub(b.previous)),contacts=this.bodies.map(()=>[]);
  for(let iteration=0;iteration<6;iteration++){
   let corrected=false;
   if(joints)for(const c of this.constraints)this.joint(c);
   for(let i=0;i<this.bodies.length;i++){const b=this.bodies[i];for(const point of b.points){
    const arm=scratch.arm.copy(point).applyQuaternion(b.rotation),position=scratch.position.copy(b.position).add(arm),previous=scratch.previous.copy(point).applyQuaternion(reference[i].rotation).add(reference[i].position);
    const result=this.contact(position,b.def.radius,previous),hits=Array.isArray(result)?result:result?[result]:[];
    for(const hit of hits){
    // Earlier contacts in a corner may already have translated/rotated this part.
    if(hit.point){arm.copy(point).applyQuaternion(b.rotation);position.copy(b.position).add(arm);hit.depth=b.def.radius-hit.normal.dot(scratch.delta.copy(position).sub(hit.point))+.0005;}
    if(!hit||hit.depth<=0)continue;
    corrected=true;
    if(!contacts[i].some(n=>n.dot(hit.normal)>.999))contacts[i].push(hit.normal.clone());
    const torque=scratch.torque.copy(arm).cross(hit.normal),weight=b.inverseMass+torque.dot(respond(b,torque));
    const impulse=scratch.impulse.copy(hit.normal).multiplyScalar(hit.depth/weight);
    b.position.addScaledVector(impulse,b.inverseMass);this.rotate(b,respond(b,arm.cross(impulse)));
   }}}
   // Presentation has no joints. A pass without correction leaves every body
   // unchanged, so the remaining passes would repeat the same empty queries.
   if(!joints&&!corrected&&globalThis.HaloPrototype?.ragdollContactEarlyExit!==false)break;
  }
  // A projection must not turn the penetration correction into an outgoing
  // velocity (or retain the incoming velocity that immediately tunnels again).
  for(let pass=0;pass<3;pass++)contacts.forEach((normals,i)=>{for(const normal of normals){const velocity=velocities[i],inward=velocity.dot(normal);if(inward<0)velocity.addScaledVector(normal,-inward);}});
  this.bodies.forEach((b,i)=>{b.previous.copy(b.position).sub(velocities[i]);});
 }
 apply(){
  const rig=this.rig;rig.root.quaternion.copy(this.rootRotation);
  rig.bones.forEach((b,i)=>{b.position.copy(this.pose[i].position);b.quaternion.copy(this.pose[i].rotation);b.scale.copy(this.pose[i].scale);});rig.root.updateMatrixWorld(true);
  // Skeleton order is parent-first. Unsimulated fingers, spine and feet retain
  // their death-boundary pose and inherit the simulated parent transforms.
  for(const bone of rig.bones){const b=this.bodies.find(b=>b.bone===bone);if(!b)continue;
   const origin=b.position.clone().sub(b.center.clone().applyQuaternion(b.rotation));
   bone.position.copy(bone.parent.worldToLocal(origin));
   bone.quaternion.copy(bone.parent.getWorldQuaternion(q()).invert().multiply(b.rotation));bone.updateMatrixWorld(true);
  }
  rig.root.updateMatrixWorld(true);
 }
}
