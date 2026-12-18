import * as T from './three.module.js';
import {equipmentParticleBirths,equipmentParticleState,COLLIDING_FIRST_AGE} from './equipment-particles.js';
import {nativeEquipmentParticle,equipmentModelFade} from './equipment-scene.js';
import {ModelRowCollector,poseModelParticle} from './particle-rows.js';
import {rowStride} from './particle-row-layout.js';
import {layerLightmapTint} from './native-particle-tint.js';
// Shell casings: the particle-model layers of firing effects that live in world space and collide with the map. They outlive their
// effect by up to ten seconds, so they are not presented per effect record: every casing of one effect layer shares one row system of the
// native view, only those in their lifetime are looked at, and one that has come to rest keeps its finished row.
export const debrisLayer=e=>!!e.model&&e.coordinateSystem===0&&!!e.movement?.controllers?.some(c=>c.type===1);
const matrix=new T.Matrix4(),basisMatrix=new T.Matrix4(),normal3=new T.Matrix3(),point=new T.Vector3();
export class ParticleDebris{
 constructor({group,textures,geometry}){this.group=group;this.textures=textures;this.geometry=geometry;this.entries=[];this.systems=new Map();this.longest=0;this.stats={live:0,drawn:0,resting:0,pending:0};}
 // entries: {record, layerIndex, layer, seed, definition}
 setEntries(entries){for(const e of entries)e.start=e.record.key[0]/60+e.layer.delay;entries.sort((a,b)=>a.start-b.start);this.entries=entries;this.longest=0;
  for(const e of entries){e.states=new Map();this.longest=Math.max(this.longest,e.life??=this.layerSpan(e.layer));}}
 // Upper bound of a layer's span, per layer source: emission window and the longest life.
 layerSpan(layer){const key=layer.gpu;this.spans??=new Map();let span=this.spans.get(key);if(span===undefined)this.spans.set(key,span=(Number.isFinite(layer.duration)?layer.duration:0)+12);return span;}
 system(entry,firstPerson){
  const key=entry.record.effectTag.id+'|'+entry.layerIndex+'|'+firstPerson;let s=this.systems.get(key);
  if(!s){const e=entry.layer,mesh=nativeEquipmentParticle(e,this.textures(),this.geometry(e)),owner=new T.Group();mesh.matrixAutoUpdate=false;owner.name='casings:'+e.source;owner.userData.nativeFirstPersonParticle=owner.userData.nativeFirstPerson=firstPerson;this.group.add(owner);
   mesh.material.userData.nativeParticleSource.layer=e;
   const rows=new ModelRowCollector(e,owner,this.geometry(e),{fade:equipmentModelFade(e),edgeFade:!!(e.appearanceFlags&128),doubleSided:!!(e.appearanceFlags&512)});
   this.systems.set(key,s={mesh,owner,rows,begun:false});}
  if(!s.begun){s.rows.begin([0,0,0],{biasUnits:0,resolved:true,renderOrder:-1});s.begun=true;} // opaque: before the transparent systems
  return s;
 }
 // place(entry) -> {restricted}|{firstPerson, frames:(bornAge,copy)=>elements|null, copies}; segment(a,b) -> {position,normal}|null
 update(clock,order,{place,segment}){
  const now=clock/60,stats=this.stats={live:0,drawn:0,resting:0,pending:0};
  let lo=0,hi=this.entries.length;while(lo<hi){const mid=(lo+hi)>>1;if(this.entries[mid].start<now-this.longest)lo=mid+1;else hi=mid;}
  let end=lo;while(end<this.entries.length&&this.entries[end].start<=now)end++;
  // Newest first: after a seek the limited collision work goes to the casings still in the air.
  for(let i=end-1;i>=lo;i--){const entry=this.entries[i],record=entry.record;
   if(record.key[0]===Math.floor(clock)&&record.key[1]>order)continue;
   const e=entry.layer,elapsed=now-entry.start;if(entry.error||elapsed<0)continue;
   let births;try{births=entry.births??=equipmentParticleBirths(e,entry.seed);}catch(error){entry.error=error;continue;}
   if(elapsed>=births.end)continue;
   const placed=place(entry);if(!placed||placed.restricted)continue;
   const mode=placed.firstPerson?'first':'third';let state=entry.states.get(mode);if(!state)entry.states.set(mode,state=new Map());
   for(const birth of births){const seconds=elapsed-birth.born;if(seconds<COLLIDING_FIRST_AGE||seconds>=birth.life)continue;
    for(let copy=0;copy<placed.copies;copy++){
     stats.live++;const id=birth.index+':'+copy;let one=state.get(id);
     // "Tint from lightmap": the lighting at the casing's birth; it changes once, when the map's lighting has loaded.
     const tint=one?layerLightmapTint(one,e,[one.m[12],one.m[13],one.m[14]]):null;if(one?.row&&tint&&tint.some((v,i)=>v!==one.tint?.[i]))one.row=null;
     if(one?.row&&seconds>=one.from){stats.drawn++;stats.resting++;this.system(entry,placed.firstPerson).rows.pushRow(one.row,one.world);continue;}
     const marker=placed.frames(e.delay+birth.born,copy);if(!marker){stats.pending++;continue;}
     if(!one){matrix.fromArray(marker).multiply(basisMatrix.fromArray(e.basis));const m=matrix.elements.slice();one={birth:{...birth,prefix:undefined,inputs:undefined},m,transform:{signature:()=>m,segment,
       point:v=>point.set(v[0],v[1],v[2]).applyMatrix4(matrix.fromArray(m)).toArray(),vector:v=>point.set(v[0],v[1],v[2]).applyMatrix3(normal3.setFromMatrix4(matrix.fromArray(m))).toArray()}};state.set(id,one);}
     one.transform.segment=segment;
     const p=equipmentParticleState(e,one.birth,seconds,elapsed,one.transform);
     if(p.pending){stats.pending++;continue;}
     if(p.unrendered||!p.position.every(Number.isFinite))continue;
     one.tint=tint??layerLightmapTint(one,e,[one.m[12],one.m[13],one.m[14]]);if(one.tint)p.color=p.color.map((v,i)=>v*one.tint[i]);
     const s=this.system(entry,placed.firstPerson);this.pose(s.mesh,e,p,one.m,clock);s.rows.push(s.mesh,s.mesh.material);stats.drawn++;
     if(p.resting){const rows=s.rows,at=rows.count-1;one.from=seconds;one.row=rows.data.array.slice(at*rowStride,(at+1)*rowStride);one.world=[p.position[0],p.position[1],p.position[2]];}
    }}
  }
  for(const s of this.systems.values()){if(!s.begun)s.rows.count=0;s.begun=false;s.rows.end();}
  return stats;
 }
 pose(mesh,e,p,emitter,clock){poseModelParticle(mesh,e,p,emitter,p.position);
  const frame=e.frames[p.frameIndex]||[0,0,1,1],u=mesh.material.userData.nativeUniforms;u.nativeFrame.value.fromArray(frame);u.nativeFrameNext.value.fromArray(e.frames[(p.frameIndex+1)%e.frames.length]||frame);u.nativeFrameBlend.value=e.shaderOptions?.[8]&&!(e.animationFlags&4)?p.frameBlend:0;
  u.nativeMirror.value.set(p.mirrorU?1:0,p.mirrorV?1:0);u.nativePaletteV.value=p.palette;u.nativeBlackPoint.value=p.blackPoint;u.nativeScroll.value.set((e.uvScroll?.[0]||0)*clock/60,(e.uvScroll?.[1]||0)*clock/60);
  mesh.material.color.setRGB(...p.color);mesh.material.opacity=Math.max(0,Math.min(1,p.alpha));}
 hide(){for(const s of this.systems.values()){s.rows.count=0;s.rows.end();}}
 clear(){for(const s of this.systems.values()){s.rows.dispose();s.owner.removeFromParent();s.mesh.material.userData.nativeUniforms?.nativeBase&&s.mesh.material.map?.dispose?.();s.mesh.material.dispose();}this.systems.clear();this.entries=[];this.spans=null;}
}
