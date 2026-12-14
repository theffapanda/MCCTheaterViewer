import {EquipmentScene} from './equipment-scene.js';
import {equipmentParticleMaxLife} from './equipment-particles.js';

// Effects placed in the map (scenario effects and the effects attached to scenery, machines and controls: gravity lifts, man cannons,
// sand and steam columns). The scene holds each emitter as a complete particle layer (extractor MapEffects.cs placedLayers), played here
// by the equipment effect renderer: every texture and shader option of the particle, its compiled functions, depth fade, distortion.
//
// They run for the whole film. One endless history would grow with the film and be rebuilt by every seek, so each placement emits in
// windows of WINDOW ticks: window k emits from its start for WINDOW ticks with its own seed and stays until its last particle has
// ended, while window k + 1 goes on emitting. The picture at a tick depends on that tick alone. Windows start at different ticks per
// placement, and the first began before the film, so tick 0 shows a running effect. The engine's particle random state is not in the
// film: particles agree with the game in number, size, colour and motion, not one by one.
export const WINDOW=600;
const STAGGER=37;

// Layers to equipment definitions: one per attached effect. Layers arrive in effect order; a repeated (event, system, emitter) is the
// next attachment of the same effect.
export function placedDefinitions(layers){
 const definitions=[];let current=null;
 for(const p of layers||[]){
  const l=p.layer,part=[l.eventIndex,l.systemIndex,l.emitterIndex].join(':');
  if(!current||current.id!==p.id||current.effectPath!==p.effectPath||current.seen.has(part)){
   current={tagIndex:definitions.length,id:p.id,objectTag:p.objectTag,name:p.effectPath,effectPath:p.effectPath,kind:'placed-effect',placed:true,parts:[],effects:{nativeParticles:[]},seen:new Set()};definitions.push(current);}
  current.seen.add(part);
  // A looping event restarts every cycle: its system age is 0 at each emission (native-attachment-effects.js), and it has no end.
  current.effects.nativeParticles.push({...l,timed:false,delay:0,loopingSystemAge:true,emissionEnd:WINDOW/60});
 }
 for(const d of definitions){d.tail=Math.ceil(60*Math.max(0,...d.effects.nativeParticles.map(equipmentParticleMaxLife)))+1;d.offset=WINDOW+d.tagIndex*STAGGER%WINDOW;d.windows=new Map();}
 return definitions;
}
// The windows of a definition that can show a particle at `clock`, as equipment objects that never move (the layers hold world places).
export function placedWindows(d,clock,out=[]){
 const at=clock+d.offset,last=Math.floor(at/WINDOW),first=Math.max(0,Math.floor((at-d.tail)/WINDOW)-1);
 for(const k of d.windows.keys())if(k<first-1||k>last+1)d.windows.delete(k);
 for(let k=first;k<=last;k++){
  const start=k*WINDOW-d.offset;if(clock>=start+WINDOW+d.tail)continue;
  let o=d.windows.get(k);
  if(!o){const key=[start,d.tagIndex*8191+k];o={lifetime:'placed:'+d.tagIndex+':'+k,start:key,end:[start+WINDOW+d.tail,0],tagIndex:d.tagIndex,positions:[[...key,0,0,0,0,0]],orientations:[],attachments:[]};d.windows.set(k,o);}
  out.push(o);
 }
 return out;
}

// Camera to effect distance for the location LOD, x horizontal field of view / 70 degrees (observer +0x6C). With several views on one
// tick the engine takes the player with the highest LOD (0x180225859).
const DEGREES_70=Math.fround(1.2217304706573486);
export const lodView=(position,projection)=>({position,scale:2*Math.atan(1/projection[0])/DEGREES_70});
export class PlacedEffects{
 // Views of the last grid picture; a grid that has none near this tick (after a seek) shows every effect in full for that picture.
 setViews(views,clock){this.views=views;this.viewsClock=clock;}
 viewsAt(clock,view,grid){return !grid?(view?[view]:null):this.views?.length&&Math.abs(clock-this.viewsClock)<=3?this.views:null;}
 constructor(scene,refresh){this.renderer=new EquipmentScene(scene,refresh);this.renderer.group.name='PlacedEffects';this.renderer.timerPrefix='placed';this.timeline={objects:[],units:[]};}
 sync(local){
  const effects=local?.scene?.effects??null;if(effects===this.source)return;
  if(this.owner)this.owner.placedLayersShown=false;
  this.source=effects;this.owner=local?.effects??null;
  this.definitions=effects?.placedLayers?.length?placedDefinitions(effects.placedLayers):[];
  this.renderer.sync(this.definitions.length?{scene:{equipment:{schema:'mcc-equipment-assets/v1',placed:true,definitions:this.definitions,placements:[]}},sourceUrl:local.sourceUrl}:null);
 }
 // The sampled stand-ins (local-scene.js MapEffects) go on only until the complete layers are ready.
 update(local,clock,order=Infinity,rate=60,views=null){
  if(!this.definitions?.length)return null;
  this.renderer.lodViews=views;
  const objects=this.timeline.objects;objects.length=0;this.owner=local?.effects??this.owner;
  if(window.HaloPrototype?.placedEffectLayers!==false)for(const d of this.definitions)if(!this.owner?.absent(d))placedWindows(d,clock,objects);
  const state=this.renderer.update(this.timeline,clock,order,rate);
  if(this.owner)this.owner.placedLayersShown=state.status==='ready'&&window.HaloPrototype?.placedEffectLayers!==false;
  return {status:state.status,error:state.error,placements:this.definitions.length,visible:state.visible,particles:state.particles,rowSystems:state.rowSystems,diagnostics:state.diagnostics};
 }
 dispose(){if(this.owner)this.owner.placedLayersShown=false;this.renderer.dispose();}
}
