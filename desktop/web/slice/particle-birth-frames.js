import * as T from './three.module.js';
// Birth frames of world-space particles of effects attached to a weapon. A particle system in the world coordinate system takes the
// marker's matrix at the instant each particle is created (halo3.dll 0x180267C5C) and the particle never follows the marker again:
// shell casings, muzzle smoke, third-person flashes. The presented marker is recorded while the layer emits; after a seek past a birth
// the marker is rebuilt from the owner's film position and aim at that tick and the marker's place relative to the owner in the
// weapon's presented pose (approximate: `rebuilt`).
const NEAR=2.5/60,SAME=.25/60,MARGIN=2/60,LIMIT=4096;
const m1=new T.Matrix4(),m2=new T.Matrix4();
export class ParticleBirthFrames{
 constructor(){this.records=new Map();this.offsets=new Map();this.rebuilt=0;}
 clear(){this.records.clear();this.offsets.clear();}
 entry(key){let e=this.records.get(key);if(!e){if(this.records.size>=LIMIT)this.records.delete(this.records.keys().next().value);this.records.set(key,e={samples:[],frames:new Map()});}return e;}
 // Emission window of a layer in seconds of effect age.
 static emits(e,age){return age>=e.delay-MARGIN&&age<=e.delay+(Number.isFinite(e.emissionEnd)?e.emissionEnd:e.duration)+MARGIN;}
 // matrices: the presented marker matrices (one per copy) at `age`.
 capture(key,age,matrices){
  const samples=this.entry(key).samples;let at=samples.length;while(at>0&&samples[at-1].age>age)at--;
  if(at>0&&age-samples[at-1].age<SAME||at<samples.length&&samples[at].age-age<SAME)return;
  samples.splice(at,0,{age,matrices:matrices.map(m=>m.elements.slice())});
 }
 count(key){const s=this.records.get(key)?.samples;return s?.length?s[0].matrices.length:0;}
 // Marker matrix elements for a birth at `age` (effect age), or null while it cannot be known. Fixed once used, so a particle never moves
 // its own origin as later samples arrive.
 at(key,age,copy,rebuild){
  const entry=this.entry(key),id=copy+':'+age,known=entry.frames.get(id);if(known)return known;
  let best=null,distance=Infinity;for(const s of entry.samples){const d=Math.abs(s.age-age);if(d<distance){best=s;distance=d;}}
  let frame=best&&distance<=NEAR?best.matrices[copy]??best.matrices[0]:null;
  if(!frame){frame=rebuild?.(age,copy)??null;if(frame)this.rebuilt++;}
  if(frame)entry.frames.set(id,frame);
  return frame;
 }
 // The marker's matrix in its owner's frame, learned from a presented pose.
 learn(id,owner,marker){if(owner&&marker)this.offsets.set(id,m1.fromArray(owner).invert().multiply(marker).elements.slice());}
 place(id,owner){const offset=this.offsets.get(id);return offset&&owner?m1.fromArray(owner).multiply(m2.fromArray(offset)).elements.slice():null;}
}
// A player's frame at a film tick: position, yaw and pitch of the recorded aim.
export function ownerFrame(position,aim){
 if(!position?.every?.(Number.isFinite))return null;const d=aim?.every?.(Number.isFinite)&&Math.hypot(...aim)>0?aim:[1,0,0],l=Math.hypot(...d),x=[d[0]/l,d[1]/l,d[2]/l],h=Math.hypot(x[0],x[1]);
 const y=h>1e-6?[-x[1]/h,x[0]/h,0]:[0,1,0],z=[x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0]];
 return [x[0],x[1],x[2],0,y[0],y[1],y[2],0,z[0],z[1],z[2],0,position[0],position[1],position[2],1];
}
