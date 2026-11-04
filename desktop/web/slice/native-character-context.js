// Installed Halo 3 B209D845... 3B9C50 -> 1DDAB0, with object support
// lookups 343538 / 343588. All vectors must already be in the native world
// basis (3453DC resolves any parent transform before this call).
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
export function nativeCharacterSupportContext({objectFlags,supportObjectDatum,parentDatum,physicsMode,physicsDatum,unitDatum,inputDataFlags,bipedPhysicsFlags,airborne,jumpDelay,position,up,aim,throttle,parentMotion}){
 if(![objectFlags,supportObjectDatum,parentDatum,physicsMode,physicsDatum,unitDatum,inputDataFlags,bipedPhysicsFlags].every(Number.isInteger)||typeof airborne!=='boolean'||typeof jumpDelay!=='boolean'||![position,up,aim,throttle].every(vector)||!(parentMotion===null||vector(parentMotion)))throw Error('Complete native character context required');
 const supportObject=(objectFlags&6)?supportObjectDatum:-1;
 let flags=(objectFlags>>>9)&1;
 if(airborne)flags|=2;
 if((inputDataFlags&0x14)===0x14)flags|=4;
 if(jumpDelay)flags|=8;
 if(bipedPhysicsFlags&8)flags|=0x60;
 if(parentDatum!==-1&&parentDatum!==0xffffffff)flags|=0x100;
 if(parentMotion!==null)flags|=0x80;
 return {flags,supportObject,contextField0C:(objectFlags&8)?supportObject:-1,physicsMode,physicsDatum,unitDatum,
  position:position.map(Math.fround),up:up.map(Math.fround),motion:aim.map(Math.fround),throttle:throttle.map(Math.fround),
  // The selector multiplies the aim dot by context+40, which is the
  // forward throttle component, not an independently chosen time scale.
  motionScale:Math.fround(throttle[0]),parentMotion:parentMotion?.map(Math.fround)??[0,0,0]};
}
