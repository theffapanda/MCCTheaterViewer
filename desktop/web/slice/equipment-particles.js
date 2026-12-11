import './native-particle-functions.js';

// Equipment adapter for the shared native evaluator. Source inputs and compiled
// GPU functions stay intact. Random seeds are deterministic reconstructions;
// the recording does not contain the engine particle RNG state.
const F=globalThis.HaloNativeFunctions,frac=x=>x-Math.floor(x),prepared=new WeakMap();
const lerp=(a,b,t)=>a.map((v,j)=>v+(b[j]-v)*t);
function property(p){return {Function:{Data:p.data},__enums:{InputVariable:p.input,RangeVariable:p.range,OutputModifier:p.modifier,OutputModifierInput:p.modifierInput}};}
export function equipmentLayer(layer){
 let result=prepared.get(layer);if(result)return result;
 const gpu={properties:layer.gpu.properties,functions:layer.gpu.functions.map(v=>({type:v[0],domain:v[1],min:v[2],max:v[3],flags:v[4],excludeMin:v[5],excludeMax:v[6],innards:v.slice(8)})),colors:layer.gpu.colors.map(v=>v.slice(0,3))};
 const properties=Object.fromEntries(Object.entries(layer.properties).map(([k,v])=>[k,property(v)]));
 const physics=layer.movement.controllers.find(c=>c.type===0),parameters=Object.fromEntries((physics?.parameters||[]).map(p=>[p.id,property(p.property)]));
 result={layer,gpu,properties,parameters,acceleration:property(layer.acceleration),births:new Map()};prepared.set(layer,result);return result;
}
function random(seed,n){let x=(seed+Math.imul(n+1,362437))>>>0;x^=x>>>16;x=Math.imul(x,0x45d9f3b);x^=x>>>16;return (x>>>0)/4294967296;}
function inputs(seed,age,systemAge,birth,systemSeed=seed,effectInputs){const a=Array.from({length:27},(_,n)=>random(seed,n));for(const n of [3,8,9,25,26])a[n]=random(systemSeed,n);a[0]=age;a[1]=systemAge;a[10]=birth;a[11]=1;a[12]=0;a[13]=a[14]=a[15]=0;
 // particle_state_list.fx: object A/B outputs occupy input slots 13/14.
 // Impact events supply their native dequantized creation scales. These are
 // property inputs, not an extra multiplication of particle/world geometry.
 for(const [slot,name]of [[13,'scaleA'],[14,'scaleB']])if(effectInputs?.[name]!==undefined){if(!Number.isFinite(effectInputs[name]))throw Error('Finite native effect scale required');a[slot]=effectInputs[name];}
 return a;}
// Emission stops at layer.emissionEnd seconds after the layer's delay (an effect stopped before its
// event ended); `duration` still normalises system age.
const emissionWindow=layer=>Number.isFinite(layer.emissionEnd)?Math.max(0,Math.min(layer.emissionEnd,layer.timed?layer.duration:Infinity)):Infinity;
const birthsKey=(layer,seed,duration)=>{const end=Math.min(duration,emissionWindow(layer));return seed+':'+duration+(end<duration?':'+end:'');};
function evaluate(p,a){return F.evaluateTagProperty(p,a);}
function birthState(p,index,born,duration,seed,systemSeed){
 const layer=p.layer,a=inputs(seed,0,duration>0?born/duration:0,layer.delay+born,systemSeed,layer.effectInputs),life=evaluate(p.properties.life,a);
 if(!(life>0&&Number.isFinite(life)))return null;
 const speed=evaluate(p.properties.velocity,a),radius=evaluate(p.properties.radius,a),angle=evaluate(p.properties.angle,a);
 const z=layer.shape===2?2*random(seed,28)-1:Math.cos(angle*random(seed,28)),az=random(seed,29)*Math.PI*2,r=Math.sqrt(Math.max(0,1-z*z));
 // Globe is omnidirectional; sprayer uses the native +X emission axis.
 let d=[z,r*Math.cos(az),r*Math.sin(az)];
 const direction=lerp(layer.directionStart,layer.directionEnd,evaluate(p.properties.direction,a)),[yaw,pitch]=direction;
 const cp=Math.cos(pitch),sp=Math.sin(pitch),cy=Math.cos(yaw),sy=Math.sin(yaw),x=d[0]*cp-d[2]*sp;
 d=[x*cy-d[1]*sy,x*sy+d[1]*cy,d[0]*sp+d[2]*cp];
 const origin=lerp(layer.translationStart,layer.translationEnd,evaluate(p.properties.translation,a));
 const position=origin.map((v,j)=>v+d[j]*radius),velocity=d.map(v=>v*speed);
 return {index,born,life,seed,systemSeed,position,velocity,rotation:layer.appearanceFlags&4?random(seed,30):0,rotationRate:evaluate(p.properties.rotationRate,a),frameRate:evaluate(p.properties.animationRate,a)};
}
function physicsUsesSystemAge(p){
 if(p.systemAgePhysics!==undefined)return p.systemAgePhysics;
 const gpu=p.gpu.properties[11];let used=!!gpu&&!(gpu[1]&2097152)&&((gpu[3]>>>17&31)===1||!!(gpu[1]&31)&&(gpu[1]>>>5&31)===1||!!(gpu[2]&3)&&(gpu[2]>>>2&31)===1);
 for(const id of [0,1]){const property=p.parameters[id];if(!property)continue;const e=property.__enums,b=atob(property.Function.Data);if(b.charCodeAt(0)!==1&&e.InputVariable===1||b.charCodeAt(1)&1&&e.RangeVariable===1||e.OutputModifier&&e.OutputModifierInput===1)used=true;}
 return p.systemAgePhysics=used;
}
// The system age at `t` seconds of layer time: equipmentParticles' rule (timed: t / duration, untimed: t / max(duration, t)).
function systemAgeAt(layer,t){const d=layer.timed?layer.duration:Math.max(layer.duration,t);return d>0?Math.min(1,t/d):0;}
function stateAt(p,birth,seconds,systemAge,transform){
 const steps=Math.floor(seconds*60+1e-8),remaining=Math.max(0,seconds-steps/60),signature=transform?.signature?.(birth.born),cacheable=!transform||!!signature;
 // Each simulated tick uses the system age of ITS frame, as native does (H3EK particle_update_hlsl update_particle_state: one
 // update per frame from the stored state, with that frame's inputs; the system age is input 1, _state_system_age). The prefix
 // therefore does not depend on the presented system age, so it stays valid as the system ages. Before (11-28), every tick
 // used the presented system age, which made the cache miss on every frame for layers whose physics reads system age:
 // Sandtrap first person, measured in app: 7,890 of 22,113 evaluations re-integrated from birth in 8 s (~74k ticks/s).
 let cache=birth.prefix;
 const same=cacheable&&cache&&cache.steps<=steps&&(!signature?!cache.signature:cache.signature?.length===signature.length&&signature.every((v,i)=>Object.is(v,cache.signature[i])));
 if(!same){cache={steps:0,signature:signature?Array.from(signature):null,position:transform?transform.point(birth.position,birth.born):birth.position.slice(),velocity:transform?transform.vector(birth.velocity,birth.born):birth.velocity.slice()};if(cacheable)birth.prefix=cache;}
 // Random inputs are birth-stable. Only age/system age change during evaluation.
 const a=birth.inputs??=inputs(birth.seed,0,systemAge,p.layer.delay+birth.born,birth.systemSeed,p.layer.effectInputs);
 const ageDependent=physicsUsesSystemAge(p);
 function advance(position,velocity,tick,dt){
  a[0]=Math.min(1,(tick/60+dt)/birth.life);if(ageDependent)a[1]=systemAgeAt(p.layer,birth.born+tick/60+dt);
  let acceleration=F.mapRange(p.gpu,11,F.evaluateProperty(p.gpu,11,a),true);if(transform)acceleration=transform.vector(acceleration,birth.born);
  // Literal H3 particle_update order: position, self acceleration, gravity,
  // then saturating linear air friction. Local systems retain local gravity.
  for(let j=0;j<3;j++){position[j]+=velocity[j]*dt;velocity[j]+=acceleration[j]*dt;}
  const gravity=p.parameters[0]?evaluate(p.parameters[0],a):0,friction=p.parameters[1]?evaluate(p.parameters[1],a):0;
  velocity[2]-=gravity*dt;const damping=1-F.clamp(friction*dt);for(let j=0;j<3;j++)velocity[j]*=damping;
 }
 while(cache.steps<steps){advance(cache.position,cache.velocity,cache.steps,1/60);cache.steps++;}
 // Fractional presentation steps never contaminate completed simulation ticks.
 const position=cache.position.slice(),velocity=cache.velocity.slice();if(remaining)advance(position,velocity,steps,remaining);
 a[0]=seconds/birth.life;a[1]=systemAge;const values=Array.from({length:13},(_,i)=>F.evaluateProperty(p.gpu,i,a));
 const tint=F.mapRange(p.gpu,0,values[0]),color=F.mapRange(p.gpu,3,values[3]),intensity=values[4];
 const frame=frac(values[8])+frac(birth.frameRate*seconds),count=p.layer.frames.length,variant=(p.layer.animationFlags&1?count-1:count)*frame;
 const frameIndex=count===1?0:Math.floor(((variant%count)+count)%count);
 // particle_render vertex stage: a particle whose state alpha (m_color.w) is 0 gets a NaN position and is
 // not drawn, whatever its blend mode (H3EK particle_render_hlsl line 468); a non-model particle is
 // dropped the same way when intensity-affects-alpha takes it to 0 (line 723). Carrier particles
 // (alpha 0, white default bitmap, additive) exist only for their attachments.
 const stateAlpha=Math.round(F.clamp(values[1]*values[5])*255)/255;
 return {id:birth.index,position,velocity,life:birth.life,age:seconds,size:values[2]*values[6],aspect:values[10],color:tint.map((v,j)=>Math.round(F.clamp(v*color[j])*255)/255*intensity),alpha:stateAlpha*(p.layer.appearanceFlags&64?intensity:1),unrendered:stateAlpha===0||!p.layer.model&&!!(p.layer.appearanceFlags&64)&&intensity===0,blackPoint:values[9],palette:values[12],rotation:(frac(values[7])+birth.rotation+birth.rotationRate*seconds)*Math.PI*2,frameIndex,frameBlend:variant-Math.floor(variant),mirrorU:!!(p.layer.appearanceFlags&1)&&random(birth.seed,31)<.5,mirrorV:!!(p.layer.appearanceFlags&2)&&random(birth.seed,32)<.5};
}
function untimedParticleBirths(p,seed,duration){
 const layer=p.layer,key=seed+':untimed',loop=layer.loopingSystemAge===true;let births=p.births.get(key);
 try{
  if(!births){const a=inputs(seed,0,0,0,seed,layer.effectInputs),count=Math.round(evaluate(p.properties.count,a));births=[];
   for(let i=0;i<count;i++){const b=birthState(p,i,0,duration,seed+Math.imul(i+1,69069),seed);if(b)births.push(b);}
   births.emission={a,carry:0,index:count,tick:0,active:p.properties.maxCount?births.slice():null};
   births.end=0;births.maxLife=0;for(const b of births){births.end=Math.max(births.end,b.born+b.life);births.maxLife=Math.max(births.maxLife,b.life);}
  }
  const state=births.emission,a=state.a;
  // Every property used by this path is independent of normalized system age.
  // Increasing duration therefore adds ticks without changing any prior birth,
  // RNG index, emission carry or max-count decision. Retain those births and
  // their exact integration prefixes; reverse seeks use the same history.
  for(let tick=state.tick+1;tick<=Math.ceil(duration*60);tick++){const born=tick/60;if(born>duration+1e-7)break;
   a[1]=loop?0:born/duration;a[10]=born;
   state.carry+=Math.max(0,evaluate(p.properties.rate,a))/60;
   while(state.carry>=1-1e-8){state.carry-=1;const maximum=p.properties.maxCount?Math.floor(evaluate(p.properties.maxCount,a)):0;
    if(maximum>0){let live=0;for(const b of state.active)if(born-b.born<b.life)state.active[live++]=b;state.active.length=live;if(live>=maximum)continue;}
    const b=birthState(p,state.index,born,loop?Infinity:duration,seed+Math.imul(state.index+1,69069),seed);state.index++;
    if(b){births.push(b);state.active?.push(b);births.end=Math.max(births.end,b.born+b.life);if(b.life>births.maxLife)births.maxLife=b.life;}
    if(state.index>65536)throw Error('Native equipment particle count exceeds supported resource budget');
   }
   state.tick=tick;
  }
  // Bound retained instances just like the duration-keyed fallback. Eviction
  // only recomputes a history; it never removes an accepted particle.
  p.births.delete(key);p.births.set(key,births);if(p.births.size>32)p.births.delete(p.births.keys().next().value);
  return births;
 }catch(error){
  // A failed append may have advanced carry or max-count state. Do not publish
  // that partial history, including when extending a previously cached list.
  p.births.delete(key);throw error;
 }
}
function particleBirths(p,seed,duration){
 // A looping event restarts every cycle, so its system age (input 1) is 0 at every emission (layer.loopingSystemAge,
 // native-attachment-effects.js): no property varies with the layer's age and the incremental history is exact.
 if(!p.layer.timed&&Number.isFinite(duration)&&duration>=0&&(p.layer.loopingSystemAge===true||!equipmentParticleInputs(p.layer).includes(1)))return untimedParticleBirths(p,seed,Math.min(duration,emissionWindow(p.layer)));
 const layer=p.layer,emitEnd=Math.min(duration,emissionWindow(layer)),key=birthsKey(layer,seed,duration);let births=p.births.get(key);
 if(!births){const a=inputs(seed,0,0,0,seed,layer.effectInputs),count=Math.round(evaluate(p.properties.count,a));births=[];for(let i=0;i<count;i++){const b=birthState(p,i,0,duration,seed+Math.imul(i+1,69069),seed);if(b)births.push(b);}
  // Integrate the native emission-rate function on fixed 60 Hz ticks. Births
  // cannot drift with browser frame timing or reverse seeking.
  let carry=0,index=count;
  // Limit max-count scans to particles still alive at the current emission
  // tick. The full birth list remains intact for seeking and presentation.
  const active=p.properties.maxCount?births.slice():null;
  for(let tick=1;tick<=Math.ceil(emitEnd*60);tick++){const born=tick/60;if(born>emitEnd+1e-7)break;
   // Random channels are seeded once for the system. Only the two time inputs
   // change at each authored 60 Hz emission tick; rebuilding all 27 channels
   // for both rate and max-count evaluation repeated thousands of RNG steps.
   a[1]=born/duration;a[10]=born;
   carry+=Math.max(0,evaluate(p.properties.rate,a))/60;
   while(carry>=1-1e-8){carry-=1;const maximum=p.properties.maxCount?Math.floor(evaluate(p.properties.maxCount,a)):0;
    if(maximum>0){let live=0;for(const b of active)if(born-b.born<b.life)active[live++]=b;active.length=live;if(live>=maximum)continue;}
    const b=birthState(p,index,born,duration,seed+Math.imul(index+1,69069),seed);index++;if(b){births.push(b);active?.push(b);}if(index>65536)throw Error('Native equipment particle count exceeds supported resource budget');}
  }// v9: Equipment particle LRU increased from 8→32 to reduce recomputation overhead
 births.end=0;for(const b of births)births.end=Math.max(births.end,b.born+b.life);
 p.births.set(key,births);if(p.births.size>32)p.births.delete(p.births.keys().next().value);
 }else{
  // Concurrent instances of one exported layer must retain independent prefixes.
  // Bounded LRU eviction only recomputes a birth list; it never drops particles.
  p.births.delete(key);p.births.set(key,births);
 }
 return births;
}
// Exact for this evaluator/seed, including rate-emitted particles after the last
// initial burst. Avoid a guessed duration cutoff on long recordings and seeking.
export function equipmentParticleEndAge(layer,seed){
 // A stopped looping layer: emission ended at emissionEnd; its last particles live out.
 if(!layer.timed)return layer.loopingSystemAge===true&&Number.isFinite(layer.emissionEnd)?(b=>layer.delay+Math.min(b.end,layer.emissionEnd+b.maxLife))(particleBirths(equipmentLayer(layer),seed,layer.emissionEnd)):Infinity;
 return layer.delay+particleBirths(equipmentLayer(layer),seed,layer.duration).end;
}
// Resource planning uses the same deterministic births as playback, without
// advancing positions or changing any particle's integration prefix. A death
// at a birth's instant frees its slot before that new particle becomes live.
export function equipmentParticleCapacity(layer,seed){
 if(!layer.timed)return null;
 const existing=prepared.get(layer),p=existing||equipmentLayer(layer);
 try{
  // Full-film resource planning must not retain the birth/integration state of
  // every future record. Read an existing list, or compute a temporary one.
  const births=existing?.births.get(birthsKey(layer,seed,layer.duration))||particleBirths({...p,births:new Map()},seed,layer.duration),events=[];
  for(const birth of births){events.push([birth.born,1],[birth.born+birth.life,-1]);}
  events.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  let live=0,peak=0;for(const [,change]of events){live+=change;peak=Math.max(peak,live);}
  return {peak,end:layer.delay+births.end};
 }finally{if(!existing)prepared.delete(layer);}
}
export function equipmentParticles(layer,age,seed,transform){
 const p=equipmentLayer(layer),elapsed=age-layer.delay;if(elapsed<0)return [];
 const duration=layer.timed?layer.duration:Math.max(layer.duration,elapsed),births=particleBirths(p,seed,duration);
 if(elapsed>=births.end)return [];
 const systemAge=layer.loopingSystemAge===true?0:duration>0?Math.min(1,elapsed/duration):0;
 // An incremental history is in birth order: only its tail younger than the longest life can be alive, so a long-running
 // emitter (an attachment burning for a whole life) costs the same on its last frame as on its first.
 if(births.emission&&births.maxLife>=0){
  const from=elapsed-births.maxLife,out=[];let lo=0,hi=births.length;while(lo<hi){const mid=(lo+hi)>>1;if(births[mid].born<from)lo=mid+1;else hi=mid;}
  // The history can reach past this layer's emission end (a run found stopped after a seek ahead): those births are not its.
  const last=Math.min(elapsed,emissionWindow(layer)+1e-7);
  for(let i=lo;i<births.length;i++){const b=births[i];if(b.born>last)break;if(elapsed-b.born<b.life)out.push(stateAt(p,b,elapsed-b.born,systemAge,transform));}
  return out;
 }
 return births.filter(b=>elapsed>=b.born&&elapsed-b.born<b.life).map(b=>stateAt(p,b,elapsed-b.born,systemAge,transform));
}
// Inputs actually read by the implemented CPU and compiled GPU property paths.
// Consumers with missing creation scales must skip dependent layers explicitly,
// rather than treating unknown barrel heat/amplitude as a native zero.
export function equipmentParticleInputs(layer){
 const p=equipmentLayer(layer);if(p.inputSlots)return p.inputSlots;
 const used=new Set();
 for(const value of [...Object.values(layer.properties),...Object.values(p.parameters).map(v=>({data:v.Function.Data,input:v.__enums.InputVariable,range:v.__enums.RangeVariable,modifier:v.__enums.OutputModifier,modifierInput:v.__enums.OutputModifierInput}))]){
  const b=atob(value.data);if(b.charCodeAt(0)!==1)used.add(value.input);if(b.charCodeAt(1)&1)used.add(value.range);if(value.modifier)used.add(value.modifierInput);
 }
 for(const value of layer.gpu.properties)if(!(value[1]&2097152)){used.add(value[3]>>>17&31);if(value[1]&31)used.add(value[1]>>>5&31);if(value[2]&3)used.add(value[2]>>>2&31);}
 return p.inputSlots=[...used].filter(Number.isInteger);
}
