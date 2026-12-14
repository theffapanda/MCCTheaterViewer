// The pellets of a projectile with a conical spread (shotgun, mauler). Their barrels fire one projectile per shot; the
// projectile definition's conical spread block (+0x294: yaw count, pitch count, distribution exponent, spread) makes the engine
// run that projectile's whole path yaw x pitch times, once per pellet (halo3.dll 0x180386A5C):
//  - one 16-bit seed per shot. weapon_fire carries it (shot record field1a); without a record the engine draws it itself;
//  - 0x1801097AC: seed = seed * 0x19660D + 0x3C6EF35F, value = (index + (seed >> 16) / 65535) / count;
//  - 0x180109800, per pellet: angle = value(pitch)^exponent * spread, then roll = value(yaw) * 2pi - pi. The perpendicular of the
//    flight direction (0x18009F954) turns by the roll about that direction, the direction turns by the angle about it.
// Pure: a shot's pellets are a function of its direction and seed.
const f=Math.fround,SEED_SCALE=f(0.000015259022),HALF_PI=f(1.5707964),PI=f(3.1415927),TWO_PI=f(6.2831855);
// 0x18009F954. Perpendicular to v, not of unit length.
export function perpendicular([x,y,z]){
 const ax=Math.abs(x),ay=Math.abs(y),az=Math.abs(z);
 return ay>=ax&&az>=ax?[0,z,-y]:az>=ay?[-z,0,x]:[y,-x,0];
}
// 0x18009FB70. The axis is used as given: a perpendicular axis shorter than 1 turns v by slightly less.
export function turnAbout(v,axis,sin,cos){
 const k=(v[0]*axis[0]+v[1]*axis[1]+v[2]*axis[2])*(1-cos);
 return [axis[0]*k+v[0]*cos+(axis[1]*v[2]-axis[2]*v[1])*sin,axis[1]*k+v[1]*cos+(axis[2]*v[0]-axis[0]*v[2])*sin,axis[2]*k+v[2]*cos+(axis[0]*v[1]-axis[1]*v[0])*sin];
}
export const hasConicalSpread=conical=>conical?.yawCount>0&&conical?.pitchCount>0;
// conical: {yawCount, pitchCount, exponent, spread (radians)}; direction: unit vector. Pellets in the engine's order.
export function pelletDirections(conical,direction,seed){
 if(!hasConicalSpread(conical))return [direction.slice()];
 const {yawCount,pitchCount,exponent}=conical,maximum=f(Math.min(HALF_PI,Math.max(0,conical.spread))),out=[];
 let state=seed>>>0;
 const draw=(index,count)=>{state=(Math.imul(state,0x19660D)+0x3C6EF35F)>>>0;const step=f(1/f(count));return f(f(f(f(state>>>16)*SEED_SCALE)*step)+f(f(index)*step));};
 for(let yaw=0;yaw<yawCount;yaw++)for(let pitch=0;pitch<pitchCount;pitch++){
  const angle=f(f(Math.pow(draw(pitch,pitchCount),exponent))*maximum),roll=f(f(draw(yaw,yawCount)*TWO_PI)-PI);
  const axis=turnAbout(perpendicular(direction),direction,Math.sin(roll),Math.cos(roll)),d=turnAbout(direction,axis,Math.sin(angle),Math.cos(angle)),l=Math.hypot(...d);
  out.push(l>0?d.map(x=>x/l):direction.slice());
 }
 return out;
}
// Seeds the film holds: weapon_fire source bit -> seed (the record of projectile 0).
export function recordedPelletSeeds(events){
 const seeds=new Map();
 for(const event of events||[]){
  const p=event?.type===14?event.payload:null;if(!p)continue;
  for(let i=0;i<(p.shotCount|0);i++)if(p[`shot${i}.field00`]===0&&p[`shot${i}.field1aPresent`]&&Number.isInteger(p[`shot${i}.field1a`])){seeds.set(event.sourceBit,p[`shot${i}.field1a`]&0xffff);break;}
 }
 return seeds;
}
// The film has no weapon_fire for the recording player's own rounds, so their seed is unknown: one fixed seed per shot keeps the
// engine's even 3 x 5 pattern and the same picture after every seek.
export function substitutePelletSeed(shot){
 let h=2166136261;for(const c of `${shot.lifetime??shot.trackId??''}:${shot.clock}:${shot.weaponSlot??0}:${shot.barrel||0}`)h=Math.imul(h^c.charCodeAt(0),16777619);
 return (h^h>>>16)&0xffff;
}
// The pellets of a shot: {directions, recorded (the film's own seed)}.
export function shotPellets(conical,shot,direction,seeds){
 const seed=shot.sourceBit!=null?seeds?.get(shot.sourceBit):undefined;
 return {directions:pelletDirections(conical,direction,seed??substitutePelletSeed(shot)),recorded:seed!==undefined};
}
// Whether a pellet meets a standing player before `far`: an upright cylinder of the biped's size at its film position. It only
// decides that the map behind a body gets no mark; the mark on the body itself comes from the posed collision model.
const BODY_RADIUS=.22,BODY_BOTTOM=-.05,BODY_TOP=.75;
export function bodyBlocks(origin,direction,far,feet){
 const ox=origin[0]-feet[0],oy=origin[1]-feet[1],a=direction[0]*direction[0]+direction[1]*direction[1];if(!(a>1e-9))return false;
 const b=ox*direction[0]+oy*direction[1],c=ox*ox+oy*oy-BODY_RADIUS*BODY_RADIUS,q=b*b-a*c;if(q<0)return false;
 const root=Math.sqrt(q);let t0=(-b-root)/a,t1=(-b+root)/a;if(t1<0||t0>far)return false;t0=Math.max(0,t0);t1=Math.min(far,t1);
 const z0=origin[2]+direction[2]*t0-feet[2],z1=origin[2]+direction[2]*t1-feet[2];
 return Math.max(z0,z1)>=BODY_BOTTOM&&Math.min(z0,z1)<=BODY_TOP;
}
