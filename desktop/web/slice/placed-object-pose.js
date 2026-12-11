import * as T from './three.module.js';
// The recorded placement rule of GroundWeapons.update (ground-weapons.js), shared with the sim worker's
// support world (actor-pose-host.js) so both realms place a recorded object identically: a quaternion from
// the sample's orientation basis, else from its yaw/pitch/roll (roll about x, pitch about -y, yaw about z),
// else identity; the instance matrix composes it with the position and the uniform scale, as
// Object3D.updateMatrix does for the render thread's instance.
const AXIS_ROLL=new T.Vector3(1,0,0),AXIS_PITCH=new T.Vector3(0,-1,0),AXIS_YAW=new T.Vector3(0,0,1);
export function placedObjectQuaternion(s,out,scratch){
 const m=scratch.matrix??=new T.Matrix4(),v=scratch.vectors??=[new T.Vector3(),new T.Vector3(),new T.Vector3()],q=scratch.quaternion??=new T.Quaternion();
 if(s.orientation){const {forward,left,up}=s.orientation;out.setFromRotationMatrix(m.makeBasis(v[0].fromArray(forward),v[1].fromArray(left),v[2].fromArray(up)));}
 else if(s.rotation){const [yaw,pitch,roll]=s.rotation;out.setFromAxisAngle(AXIS_ROLL,roll).multiply(q.setFromAxisAngle(AXIS_PITCH,pitch)).multiply(q.setFromAxisAngle(AXIS_YAW,yaw));}
 else out.identity();
 return out;
}
export function placedObjectMatrix(s,out,scratch){
 const p=scratch.position??=new T.Vector3(),q=scratch.placedQuaternion??=new T.Quaternion(),sc=scratch.scale??=new T.Vector3();
 p.fromArray(s.position);sc.setScalar(s.scale??1);placedObjectQuaternion(s,q,scratch);
 return out.compose(p,q,sc);
}
