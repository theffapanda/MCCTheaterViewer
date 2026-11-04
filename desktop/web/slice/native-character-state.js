import {NativeContactRecords,nativeContactRecordSize} from './native-contact-records.js';
import {nativeCharacterSupportContext} from './native-character-context.js';
import {nativeStaticCharacterSupportResult} from './native-character-support.js';
import {nativeAirborneMotorDecision,nativeAirborneMotorEntry} from './native-airborne-motor.js';
import {nativeAirborneMotorStep} from './native-airborne-phase.js';
import {nativeJumpAgeStep,nativeUnsupportedCounter} from './native-airborne-transition.js';

const f=Math.fround;
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
// Character-side state for the recovered native static/unrotated path.
// Collision callbacks retain their original order and identities. The physics
// world owns body integration and contact generation; render positions do not.
export class NativeCharacterState {
 constructor({motor,jumpAge,bodyVelocity,motionType,contacts=new NativeContactRecords()}){
  if(![0,1].includes(motor?.program)||!Number.isInteger(jumpAge)||jumpAge< -128||jumpAge>127||!vector(bodyVelocity)||!Number.isInteger(motionType)||!(contacts instanceof NativeContactRecords))throw Error('Native character checkpoint required');
  this.motor=structuredClone(motor);this.jumpAge=jumpAge;this.bodyVelocity=bodyVelocity.map(f);this.motionType=motionType;
  this.contacts=contacts;this.cachedBodyMotion=null;this.cacheTick=null;this.supportTick=null;this.decisionTick=null;this.counterTick=null;
 }
 // 15F35C ->15D8F0. Capture BEFORE the force/velocity-change operations.
 cacheBodyMotion(tick){
  if(!Number.isInteger(tick)||(this.cacheTick!==null&&tick<=this.cacheTick))throw Error('Native body cache must advance once per simulation tick');
  this.cachedBodyMotion=this.motionType===7?[0,0,0]:[...this.bodyVelocity];this.cacheTick=tick;
  return [...this.cachedBodyMotion];
 }
 setBodyVelocity(velocity){if(!vector(velocity))throw Error('Native body velocity required');this.bodyVelocity=velocity.map(f);}
 // 15FAB4's addss operations. This changes live body motion, never the cache.
 // The native world supplies the actual delta, including gravity/impulses.
 addBodyVelocity(delta){
  if(!vector(delta))throw Error('Native velocity change required');
  if(this.motionType===7)return; // 15F71C fixed-body early return.
  this.bodyVelocity=this.bodyVelocity.map((v,i)=>f(v+f(delta[i])));
 }
 updateCounters(tick,{controls,physicsFlags}){
  if(!Number.isInteger(tick)||(this.counterTick!==null&&tick<=this.counterTick))throw Error('Native counters must advance once per simulation tick');
  this.jumpAge=nativeJumpAgeStep(this.jumpAge,controls);
  if(this.motor.program===0)this.motor.unsupportedTicks=nativeUnsupportedCounter(this.motor.unsupportedTicks,physicsFlags);
  this.counterTick=tick;
 }
 contactRecords(){
  const v=this.contacts.view;
  return [...this.contacts.indices()].map(index=>{
   const p=index*nativeContactRecordSize,normal=[0,4,8].map(o=>v.getFloat32(p+0x24+o,true));
   return {normal,transformedNormal:[...normal],distance:v.getFloat32(p+0x30,true),body:v.getInt32(p+0x10,true),object:v.getInt32(p+0x14,true),flags:v.getUint8(p+0x40)};
  });
 }
 support(tick,input){
  if(tick!==this.cacheTick||this.supportTick===tick)throw Error('Native support requires this tick’s unused body cache');
  const context=nativeCharacterSupportContext(input);
  const result=nativeStaticCharacterSupportResult({...input,...context,bodyMotion:this.cachedBodyMotion,contacts:this.contactRecords()});
  this.supportTick=tick;this.physicsResult=result;return structuredClone(result);
 }
 decide(tick,input,runtime){
  if(this.supportTick!==tick||this.decisionTick===tick)throw Error('Native decision requires this tick’s unused physics result');
  const result=nativeAirborneMotorDecision(this.motor,{...input,jumpAge:this.jumpAge,resultFlags:this.physicsResult.resultFlags},runtime);
  this.motor=result.state;if(result.jumpAge!==undefined)this.jumpAge=result.jumpAge;
  this.decisionTick=tick;
  // The native switch must accept the requested program before enterProgram.
  return structuredClone(result);
 }
 enterProgram(program,velocityZ){this.motor=nativeAirborneMotorEntry(this.motor,program,velocityZ);}
 advanceAirborne(input){
  if(this.motor.program!==1||!this.motor.airborne)throw Error('Native airborne program required');
  this.motor.airborne=nativeAirborneMotorStep(this.motor.airborne,input);return {...this.motor.airborne};
 }
}
