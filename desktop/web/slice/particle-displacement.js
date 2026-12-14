import {PARTICLE_WORLD_GRAVITY} from './equipment-particles.js';
const dependencies=new WeakMap();
const scalarDependencies=new WeakMap();
const indexedPhysics=new WeakMap();
function tagDependencies(property){let ids=scalarDependencies.get(property);if(!ids){const bytes=atob((property.Function||property.MappingFunction).Data),e=property.__enums||{},used=new Set();if(bytes.charCodeAt(0)!==1)used.add(e.InputVariable??0);if(bytes.charCodeAt(1)&1)used.add(e.RangeVariable??0);if(e.OutputModifier)used.add(e.OutputModifierInput??0);ids=[...used];ids.dynamic=ids.some(i=>[0,1,10,11,12,15].includes(i));scalarDependencies.set(property,ids);}return ids;}
function physicsParameters(layer){let entry=indexedPhysics.get(layer);const rows=layer.physicsProperties;if(!entry||entry.rows!==rows){entry={rows,properties:[0,1,2].map(id=>rows.find(p=>p.ParameterId===id)?.Property)};indexedPhysics.set(layer,entry);}return entry.properties;}
export function cachedTagScalar(Native,property,inputs,cache){
 if(!cache)return Native.evaluateTagProperty(property,inputs);
 const ids=tagDependencies(property);
 // Cache birth-only functions; age, emitter age, birth time and game time stay
 // with the native evaluator. Random input changes invalidate reused sprites.
 if(ids.dynamic)return Native.evaluateTagProperty(property,inputs);
 const entries=cache.tagScalars??=new WeakMap(),previous=entries.get(property);let same=!!previous;if(same)for(let j=0;j<ids.length;j++)if(!Object.is(previous.inputs[j],inputs[ids[j]]??0)){same=false;break;}if(same)return previous.value;
 const value=Native.evaluateTagProperty(property,inputs);entries.set(property,{inputs:ids.map(i=>inputs[i]??0),value});return value;
}
function inputDependencies(layer){
 let ids=dependencies.get(layer);if(ids)return ids;
 const used=new Set();
 for(const entry of layer.physicsProperties||[]){if(![0,1,2].includes(entry.ParameterId))continue;for(const id of tagDependencies(entry.Property))used.add(id);}
 const p=layer.nativeGpu?.properties[11];
 if(p&&!(p[1]&2097152)){used.add((p[3]>>>17)&31);if(p[1]&31)used.add((p[1]>>>5)&31);if(p[2]&3)used.add((p[2]>>>2)&31);}
 used.delete(0);ids=[...used].sort((a,b)=>a-b);dependencies.set(layer,ids);return ids;
}
// start: native spawn state ({position, velocity}, see native-particle-spawn.js). It replaces
// the reconstructed d*radius / d*speed birth; the update loop below is unchanged.
export function particleDisplacement(Native,layer,d,age,inputs,life,birthVelocity,cache,birthInputs=null,start=null){
 const radius=start?0:inputs&&layer.birthProperties?cachedTagScalar(Native,layer.birthProperties.radius,birthInputs||inputs,cache):layer.radius;
 const speed=start?0:inputs&&layer.birthProperties?cachedTagScalar(Native,layer.birthProperties.velocity,birthInputs||inputs,cache):layer.velocity;
 const signature=[!!inputs,radius,speed,life,...d,...(birthVelocity||[0,0,0]),...(start?[...start.position,...start.velocity]:[]),...(inputs?inputDependencies(layer).map(i=>inputs[i]??0):[])];
 const steps=Math.floor(age*60),remaining=age-steps/60;
 if(age<0||Number.isNaN(age))return start?start.position.slice():d.map(v=>v*radius);
 // Store completed native ticks only. Fractional presentation steps use copies,
 // so refresh rate and reverse seeking cannot alter the simulation prefix.
 if(!cache||cache.layer!==layer||cache.steps>steps||!cache.signature||cache.signature.length!==signature.length||signature.some((v,i)=>!Object.is(v,cache.signature[i]))){
  cache=Object.assign(cache||{},{layer,signature,steps:0,position:start?start.position.slice():d.map(v=>v*radius),velocity:(start?start.velocity:d.map(v=>v*speed)).map((v,j)=>v+(birthVelocity?.[j]||0))});
 }
 function profile(rows,t){const n=Math.min(rows.length-2,Math.floor(t*(rows.length-1))),f=t*(rows.length-1)-n;return rows[n].map((v,i)=>v+(rows[n+1][i]-v)*f);}
 function advance(position,velocity,step,dt){
  if(inputs)inputs[0]=Math.min(1,(step/60+dt)/life);
  let gravity=0,drag=0;
  if(inputs&&layer.physicsProperties){const properties=physicsParameters(layer);gravity=properties[0]?cachedTagScalar(Native,properties[0],inputs,cache):0;drag=properties[1]?cachedTagScalar(Native,properties[1],inputs,cache):0;if(properties[2])cachedTagScalar(Native,properties[2],inputs,cache);}
  else if(layer.movementProfiles){const p=profile(layer.movementProfiles,Math.min(1,(step/60+dt)/life));gravity=p[1];drag=p[2];}
  for(let j=0;j<3;j++)position[j]+=velocity[j]*dt;
  if(inputs&&layer.nativeGpu){const acceleration=Native.mapRange(layer.nativeGpu,11,Native.evaluateProperty(layer.nativeGpu,11,inputs),true,cache.acceleration??=[]);for(let j=0;j<3;j++)velocity[j]+=acceleration[j]*dt;}
  else {const acceleration=layer.accelerationProfiles?profile(layer.accelerationProfiles,Math.min(1,(step/60+dt)/life)):null;for(let j=0;j<3;j++)velocity[j]+=(acceleration?acceleration[j+1]:0)*dt;}
  velocity[2]-=PARTICLE_WORLD_GRAVITY*gravity*dt;
  const damping=1-Math.max(0,Math.min(1,drag*dt));for(let j=0;j<3;j++)velocity[j]*=damping;
 }
 while(cache.steps<steps){advance(cache.position,cache.velocity,cache.steps,1/60);cache.steps++;}
 const position=cache.position.slice(),velocity=cache.velocity.slice();
 if(remaining>0)advance(position,velocity,steps,remaining);
 else if(inputs&&steps>0)inputs[0]=Math.min(1,((steps-1)/60+1/60)/life);
 // Velocity at this presentation time (particle_render reads STATE.m_velocity).
 cache.currentVelocity=velocity;
 return position;
}
