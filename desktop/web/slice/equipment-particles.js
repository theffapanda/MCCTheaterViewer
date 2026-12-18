import './native-particle-functions.js';

// Equipment adapter for the shared native evaluator. Source inputs and compiled
// GPU functions stay intact. Random seeds are deterministic reconstructions;
// the recording does not contain the engine particle RNG state.
const F=globalThis.HaloNativeFunctions,frac=x=>x-Math.floor(x),prepared=new WeakMap();
// World gravity (wu/s^2). A particle's "gravity" parameter is a multiplier of it on both engine paths: the CPU step 0x1802707CC
// (velocity.z -= world gravity x parameter x dt) and the GPU update constants 0x180292950; halo3.dll writes 40857AF5h at 0x1801E4348.
export const PARTICLE_WORLD_GRAVITY=4.171259880065918;
// Particle input 12 "game time": (game tick mod tick rate) x seconds per tick (0x180221C33). Set by the scene for the presented tick.
let gameTime=0;
// Collision steps left this presented picture. A seek can ask for seconds of motion of hundreds of particles at once: those that do not
// fit stay out of the picture (`pending`) and go on from where they stopped in the next one.
const collisionBudget={left:Infinity,pending:0};
export const PARTICLE_COLLISION_STEPS=1500;
export function beginParticlePicture(tick,rate=60){setParticleGameTick(tick,rate);const pending=collisionBudget.pending;collisionBudget.left=PARTICLE_COLLISION_STEPS;collisionBudget.pending=0;return pending;}
export const pendingParticleCollisions=()=>collisionBudget.pending;
export function particleGameTime(tick,rate=60){const t=Math.floor(tick);return Number.isFinite(t)?((t%rate)+rate)%rate/rate:0;}
export function setParticleGameTick(tick,rate=60){gameTime=particleGameTime(tick,rate);}
const lerp=(a,b,t)=>a.map((v,j)=>v+(b[j]-v)*t);
function property(p){return {Function:{Data:p.data},__enums:{InputVariable:p.input,RangeVariable:p.range,OutputModifier:p.modifier,OutputModifierInput:p.modifierInput}};}
export function equipmentLayer(layer){
 let result=prepared.get(layer);if(result)return result;
 const gpu={properties:layer.gpu.properties,functions:layer.gpu.functions.map(v=>({type:v[0],domain:v[1],min:v[2],max:v[3],flags:v[4],excludeMin:v[5],excludeMax:v[6],innards:v.slice(8)})),colors:layer.gpu.colors.map(v=>v.slice(0,3))};
 const properties=Object.fromEntries(Object.entries(layer.properties).map(([k,v])=>[k,property(v)]));
 const controller=type=>{const c=layer.movement.controllers.find(c=>c.type===type);return c?Object.fromEntries((c.parameters||[]).map(p=>[p.id,property(p.property)])):null;};
 const parameters=controller(0)??{},collider=controller(1);
 result={layer,gpu,properties,parameters,collider,acceleration:property(layer.acceleration),births:new Map()};prepared.set(layer,result);return result;
}
function random(seed,n){let x=(seed+Math.imul(n+1,362437))>>>0;x^=x>>>16;x=Math.imul(x,0x45d9f3b);x^=x>>>16;return (x>>>0)/4294967296;}
function inputs(seed,age,systemAge,birth,systemSeed=seed,effectInputs){const a=new Array(27);for(let n=0;n<27;n++)a[n]=random(n===3||n===8||n===9||n===25||n===26?systemSeed:seed,n);a[0]=age;a[1]=systemAge;a[10]=birth;a[11]=1;a[12]=0;a[13]=a[14]=a[15]=0;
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
// One particle's emitter-space offset (per unit of radius) and direction by emission shape, x = forward (halo3.dll 0x180267C5C, the rules of
// native-particle-spawn.js nativeEmitterSpawn): the angle is in degrees; 0 sprayer (from the point, a cone), 1 disc (sideways), 2 globe,
// 3 implode (inward), 4 tube (the full angle, no spread), 5 halo (a cone from a sphere), 9 line. Shapes 6-8 (impact contour / area,
// debris) need geometry the viewer lacks: a cone, offset along itself. NlParticlePrograms.cs EmitterSpawn is the same arithmetic.
const DEGREES=Math.PI/180;
function emitterSpawn(shape,degrees,seed){
 const u=random(seed,28),turn=random(seed,29)*Math.PI*2,c=Math.cos(turn),s=Math.sin(turn),globe=(a,b)=>{const z=2*a-1,r=Math.sqrt(Math.max(0,1-z*z)),t=b*Math.PI*2;return [z,r*Math.cos(t),r*Math.sin(t)];};
 if(shape===1)return {offset:[0,c,s],direction:[0,c,s]};
 if(shape===2||shape===3){const d=globe(u,random(seed,29));return {offset:d,direction:shape===3?d.map(v=>-v):d};}
 const angle=degrees*DEGREES*(shape===4?1:u),sine=Math.sin(angle),direction=[Math.cos(angle),sine*c,sine*s];
 return {offset:shape===0?[0,0,0]:shape===4?[0,c,s]:shape===5?globe(random(seed,33),random(seed,34)):shape===9?[0,2*random(seed,33)-1,0]:direction,direction};
}
// Tumble axis of a model particle (0x180267C5C, 0x1802686AE..0x18026884E): for particles with appearance flag 15): emitter byte 6 = constant (+X), cone (a random tilt up to
// the axis angle), disc (around X) or globe; byte 7 names the reference axis (x, y, z) the result is rotated onto.
const axisAngle=(p,a)=>{const v=p.properties.axisAngle?evaluate(p.properties.axisAngle,a):0;return Number.isFinite(v)?v:0;};
export function particleAxis(mode,reference,angle,seed){
 const r1=random(seed,33),r2=random(seed,34),phi=r1*Math.PI*2;let axis;
 if(mode===1){const tilt=r2*angle*DEGREES;axis=[Math.cos(tilt),Math.sin(phi)*Math.sin(tilt),Math.cos(phi)*Math.sin(tilt)];}
 else if(mode===2)axis=[0,Math.sin(phi),Math.cos(phi)];
 else if(mode===3){const z=2*r2-1,r=Math.sqrt(Math.max(0,1-z*z));axis=[z,r*Math.cos(phi),r*Math.sin(phi)];}
 else axis=[1,0,0];
 return reference===1?[axis[2],axis[0],axis[1]]:reference===2?[axis[1],axis[2],axis[0]]:axis;
}
function birthState(p,index,born,duration,seed,systemSeed){
 const layer=p.layer,a=inputs(seed,0,duration>0?born/duration:0,layer.delay+born,systemSeed,layer.effectInputs),life=evaluate(p.properties.life,a);
 if(!(life>0&&Number.isFinite(life)))return null;
 const speed=evaluate(p.properties.velocity,a),radius=evaluate(p.properties.radius,a),angle=evaluate(p.properties.angle,a);
 const spawn=emitterSpawn(layer.shape,angle,seed);
 const direction=lerp(layer.directionStart,layer.directionEnd,evaluate(p.properties.direction,a)),[yaw,pitch]=direction;
 const cp=Math.cos(pitch),sp=Math.sin(pitch),cy=Math.cos(yaw),sy=Math.sin(yaw);
 const turned=v=>{const x=v[0]*cp-v[2]*sp;return [x*cy-v[1]*sy,x*sy+v[1]*cy,v[0]*sp+v[2]*cp];},d=turned(spawn.direction),offset=turned(spawn.offset);
 const origin=lerp(layer.translationStart,layer.translationEnd,evaluate(p.properties.translation,a));
 const position=origin.map((v,j)=>v+offset[j]*radius),velocity=d.map(v=>v*speed);
 return {index,born,life,seed,systemSeed,position,velocity,direction:d,still:speed===0,rotation:layer.appearanceFlags&4?random(seed,30):0,rotationRate:evaluate(p.properties.rotationRate,a),axis:layer.model&&layer.appearanceFlags&0x8000?particleAxis(layer.axisMode??0,layer.axisReference??0,axisAngle(p,a),seed):null,frameRate:evaluate(p.properties.animationRate,a)};
}
const constantZero=p=>{const b=atob(p.Function.Data);return b.charCodeAt(0)===1&&!(b.charCodeAt(1)&1)&&!p.__enums.OutputModifier&&evaluate(p,ZERO_INPUTS)===0;},ZERO_INPUTS=new Array(27).fill(0);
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
 const ageDependent=physicsUsesSystemAge(p);a[12]=gameTime;
 // Rotational friction and collisions change the spin, so the angle is stepped with the position (otherwise rate x age is exact).
 const collide=p.collider&&transform?.segment?transform.segment:null,stepSpin=!!collide||!!p.parameters[2]&&!constantZero(p.parameters[2]);
 if(stepSpin&&cache.spinRate===undefined){cache.spin=0;cache.spinRate=birth.rotationRate;}
 // The engine's CPU particle step (0x1802689E8), used by every emitter with a collision controller: the movement controllers in order
 // (physics 0x1802707CC: gravity, then per-tick friction; collision 0x180270AF8), self acceleration, rest test, position, angle.
 // Contact: the velocity keeps (1 - friction) of its tangent and returns elasticity of its normal part, the spin loses the same
 // friction, the point moves 0.005 wu off the surface; a particle on ground (normal z > 0.8) slower than 0.25 wu/s stops for good.
 function advanceColliding(state,tick,dt){
  if(state.rest)return;const {position,velocity}=state;
  a[0]=Math.min(1,(tick/60+dt)/birth.life);if(ageDependent)a[1]=systemAgeAt(p.layer,birth.born+tick/60+dt);
  const gravity=p.parameters[0]?evaluate(p.parameters[0],a):0,friction=p.parameters[1]?evaluate(p.parameters[1],a):0,spinFriction=p.parameters[2]?evaluate(p.parameters[2],a):0;
  velocity[2]-=PARTICLE_WORLD_GRAVITY*gravity*dt;const damping=1-F.clamp(friction*dt);for(let j=0;j<3;j++)velocity[j]*=damping;state.spinRate*=1-F.clamp(spinFriction*dt);
  let grounded=false;const to=position.map((x,j)=>x+velocity[j]*dt),hit=collide(position,to);
  if(hit){
   let n=hit.normal,along=velocity[0]*n[0]+velocity[1]*n[1]+velocity[2]*n[2];if(along>0){n=n.map(x=>-x);along=-along;}
   const loss=1-(p.collider[0]?evaluate(p.collider[0],a):0),bounce=p.collider[1]?evaluate(p.collider[1],a):0;
   for(let j=0;j<3;j++){const normal=n[j]*along;velocity[j]=(velocity[j]-normal)*loss-normal*bounce;position[j]=hit.position[j]+n[j]*.005;}
   state.spinRate*=loss;state.collided=true;grounded=n[2]>.8;
   if(p.layer.particleFlags&2)state.dead=true;
  }
  // Self acceleration is added to the stored velocity as it is (H3EK particle_update_hlsl; the CPU step 0x180268C8A): a world-space
  // particle accelerates along the world axes, whatever way its emitter faces.
  const acceleration=F.mapRange(p.gpu,11,F.evaluateProperty(p.gpu,11,a),true);
  for(let j=0;j<3;j++)velocity[j]+=acceleration[j]*dt;
  if(grounded&&velocity[0]**2+velocity[1]**2+velocity[2]**2<=.0625){state.rest=true;state.restTick=tick;if(p.layer.particleFlags&1)state.dead=true;return;}
  for(let j=0;j<3;j++)position[j]+=velocity[j]*dt;state.spin+=state.spinRate*dt;
 }
 function advance(position,velocity,tick,dt){
  a[0]=Math.min(1,(tick/60+dt)/birth.life);if(ageDependent)a[1]=systemAgeAt(p.layer,birth.born+tick/60+dt);
  // Self acceleration is added to the stored velocity as it is (H3EK particle_update_hlsl; the CPU step 0x180268C8A): a world-space
  // particle accelerates along the world axes, whatever way its emitter faces.
  const acceleration=F.mapRange(p.gpu,11,F.evaluateProperty(p.gpu,11,a),true);
  // Literal H3 particle_update order: position, self acceleration, gravity,
  // then saturating linear air friction. Local systems retain local gravity.
  for(let j=0;j<3;j++){position[j]+=velocity[j]*dt;velocity[j]+=acceleration[j]*dt;}
  const gravity=p.parameters[0]?evaluate(p.parameters[0],a):0,friction=p.parameters[1]?evaluate(p.parameters[1],a):0;
  velocity[2]-=PARTICLE_WORLD_GRAVITY*gravity*dt;const damping=1-F.clamp(friction*dt);for(let j=0;j<3;j++)velocity[j]*=damping;
  if(stepSpin&&position===cache.position){cache.spin+=cache.spinRate*dt;cache.spinRate*=1-F.clamp(evaluate(p.parameters[2],a)*dt);}
 }
 let pending=false;
 if(collide){while(cache.steps<steps&&!cache.rest&&!cache.dead){if(collisionBudget.left<=0){pending=true;collisionBudget.pending++;break;}collisionBudget.left--;advanceColliding(cache,cache.steps,1/60);cache.steps++;}if(!pending)cache.steps=Math.max(cache.steps,steps);}
 else while(cache.steps<steps){advance(cache.position,cache.velocity,cache.steps,1/60);cache.steps++;}
 // Fractional presentation steps never contaminate completed simulation ticks.
 const position=cache.position.slice(),velocity=cache.velocity.slice();
 // Between ticks a colliding particle moves in a straight line: the next whole tick runs its collision test.
 if(remaining){if(collide){if(!cache.rest)for(let j=0;j<3;j++)position[j]+=velocity[j]*remaining;}else advance(position,velocity,steps,remaining);}
 const turned=stepSpin?cache.spin+(cache.rest?0:cache.spinRate*remaining):birth.rotationRate*seconds;
 a[0]=seconds/birth.life;a[1]=systemAge;const values=Array.from({length:13},(_,i)=>F.evaluateProperty(p.gpu,i,a));
 const tint=F.mapRange(p.gpu,0,values[0]),color=F.mapRange(p.gpu,3,values[3]),intensity=values[4];
 const frame=frac(values[8])+frac(birth.frameRate*seconds),count=p.layer.frames.length,variant=(p.layer.animationFlags&1?count-1:count)*frame;
 const frameIndex=count===1?0:Math.floor(((variant%count)+count)%count);
 // particle_render vertex stage: a particle whose state alpha (m_color.w) is 0 gets a NaN position and is
 // not drawn, whatever its blend mode (H3EK particle_render_hlsl line 468); a non-model particle is
 // dropped the same way when intensity-affects-alpha takes it to 0 (line 723). Carrier particles
 // (alpha 0, white default bitmap, additive) exist only for their attachments.
 const stateAlpha=Math.round(F.clamp(values[1]*values[5])*255)/255;
 // The billboard axis of a velocity-aligned particle: its velocity; an initial speed of 0 spawns at 0.001 along the emission
 // direction (halo3.dll 0x180267C5C), so it keeps that direction.
 const style=p.layer.style;let axis=null;
 // Type 6 (local vertical): the emitter's up axis.
 if(!p.layer.model&&style===6)axis=transform?transform.vector([0,0,1],birth.born):[0,0,1];
 else if(p.layer.model?style===9:style===2||style===3){axis=velocity;if(birth.still){const d=transform?transform.vector(birth.direction,birth.born):birth.direction;axis=velocity.map((v,j)=>v+.001*d[j]);}}
 return {id:birth.index,position,velocity,axis,life:birth.life,age:seconds,size:values[2]*values[6],aspect:values[10],color:tint.map((v,j)=>Math.round(F.clamp(v*color[j])*255)/255*intensity),alpha:stateAlpha*(p.layer.appearanceFlags&64?intensity:1),pending,unrendered:pending||cache.dead===true||stateAlpha===0||!p.layer.model&&!!(p.layer.appearanceFlags&64)&&intensity===0,blackPoint:values[9],palette:values[12],rotation:(frac(values[7])+birth.rotation+turned)*Math.PI*2,tumbleAxis:birth.axis,resting:cache.rest===true,frameIndex,frameBlend:variant-Math.floor(variant),mirrorU:!!(p.layer.appearanceFlags&1)&&random(birth.seed,31)<.5,mirrorV:!!(p.layer.appearanceFlags&2)&&random(birth.seed,32)<.5};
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
  p.births.delete(key);p.births.set(key,births);if(p.births.size>(p.collider?256:32))p.births.delete(p.births.keys().next().value);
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
 p.births.set(key,births);if(p.births.size>(p.collider?256:32))p.births.delete(p.births.keys().next().value);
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
// Longest life a particle of the layer can have: the life function at the ends and the middle of its inputs.
export function equipmentParticleMaxLife(layer){
 const p=equipmentLayer(layer);let longest=0;
 for(const v of [0,.25,.5,.75,1]){const a=new Array(27).fill(v),life=evaluate(p.properties.life,a);if(Number.isFinite(life))longest=Math.max(longest,life);}
 return longest;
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
// True when a timed layer has no particle at this age: before its delay, or at / after its last particle's end (the two early
// returns of equipmentParticles, from the same cached birth list). Untimed layers answer false (their history grows with age).
export function equipmentParticlesEmpty(layer,age,seed){
 if(!layer.timed)return false;const p=equipmentLayer(layer),elapsed=age-layer.delay;if(elapsed<0)return true;
 return elapsed>=particleBirths(p,seed,layer.duration).end;
}
// Location LOD (particle input 11; halo3.dll 0x180225738 / 0x180225298): 0 nearer than the LOD in distance and past the LOD out
// distance, feathered at both ends, 1 between. distance: camera to the effect x horizontal field of view / 70 degrees.
// layer.lod: {in, feather in, 1 / feather in, out, feather out, 1 / feather out}; null = the system's "lod always 1.0" flag.
export function particleLocationLod(layer,distance){
 const l=layer.lod;if(!l||!Number.isFinite(distance))return 1;
 if(distance<=l[0]||distance>=l[3])return 0;
 return distance<l[0]+l[1]?(distance-l[0])*l[2]:distance>l[3]-l[4]?(l[3]-distance)*l[5]:1;
}
// The engine emits rate x LOD. A history emitted at the full rate is thinned to that share instead, so a picture depends on its tick and
// camera alone: an even, nested subset (a lower LOD only removes particles). Other uses of input 11 keep 1.
const lodScalesRate=layer=>layer.properties.rate.modifier===2&&layer.properties.rate.modifierInput===11;
export const emittedShare=(layer,lod)=>lodScalesRate(layer)?lod:1;
// The CPU steps a colliding particle in the tick it is born: it is never drawn younger than one tick (particle-resource-identity.js).
export const COLLIDING_FIRST_AGE=1/60-1e-7;
const kept=(birth,share)=>share>=1||frac(birth.index*.6180339887498949)<share;
export function equipmentParticles(layer,age,seed,transform,share=1){
 if(share<=0)return [];
 const p=equipmentLayer(layer),elapsed=age-layer.delay;if(elapsed<0)return [];
 const duration=layer.timed?layer.duration:Math.max(layer.duration,elapsed),births=particleBirths(p,seed,duration);
 if(elapsed>=births.end)return [];
 const systemAge=layer.loopingSystemAge===true?0:duration>0?Math.min(1,elapsed/duration):0,youngest=p.collider?COLLIDING_FIRST_AGE:0;
 // An incremental history is in birth order: only its tail younger than the longest life can be alive, so a long-running
 // emitter (an attachment burning for a whole life) costs the same on its last frame as on its first.
 if(births.emission&&births.maxLife>=0){
  const from=elapsed-births.maxLife,out=[];let lo=0,hi=births.length;while(lo<hi){const mid=(lo+hi)>>1;if(births[mid].born<from)lo=mid+1;else hi=mid;}
  // The history can reach past this layer's emission end (a run found stopped after a seek ahead): those births are not its.
  const last=Math.min(elapsed,emissionWindow(layer)+1e-7);
  for(let i=lo;i<births.length;i++){const b=births[i];if(b.born>last)break;if(elapsed-b.born>=youngest&&elapsed-b.born<b.life&&kept(b,share))out.push(stateAt(p,b,elapsed-b.born,systemAge,transform));}
  return out;
 }
 return births.filter(b=>elapsed>=b.born&&elapsed-b.born>=youngest&&elapsed-b.born<b.life&&kept(b,share)).map(b=>stateAt(p,b,elapsed-b.born,systemAge,transform));
}
// The births of a timed layer, and one birth's state, for callers that keep their own history (particle-debris.js).
export function equipmentParticleBirths(layer,seed){const births=particleBirths(equipmentLayer(layer),seed,layer.duration);return births;}
export function equipmentParticleState(layer,birth,seconds,elapsed,transform){return stateAt(equipmentLayer(layer),birth,seconds,layer.duration>0?Math.min(1,elapsed/layer.duration):0,transform);}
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
// Axes of a particle model in the world (H3EK particle_render_hlsl vertex stage): the billboard basis of the particle's type (7 local =
// the emitter's axes, 8 world = the world axes, 9 = along the velocity), turned by the particle's angle about its tumble axis
// (rotation_from_axis_and_angle x billboard basis). Returns the model's x, y and z axes; emitter: column-major matrix elements.
export function modelParticleAxes(style,sample,emitter){
 let b0=[1,0,0],b1=[0,1,0],b2=[0,0,1];
 if(style===9){const v=sample.axis??sample.velocity,l=Math.hypot(v[0],v[1],v[2]);
  if(l>1e-9){b0=[v[0]/l,v[1]/l,v[2]/l];const perp=Math.abs(b0[0])<.99?[1,0,0]:[0,0,1];b1=cross(perp,b0);const m=Math.hypot(...b1);b1=b1.map(x=>x/m);b2=cross(b0,b1);}}
 else if(style!==8&&emitter){const axis=i=>{const x=emitter[i],y=emitter[i+1],z=emitter[i+2],l=Math.hypot(x,y,z)||1;return [x/l,y/l,z/l];};b0=axis(0);b1=axis(4);b2=axis(8);}
 const [x,y,z]=sample.tumbleAxis??[0,0,1],c=Math.cos(sample.rotation),s=Math.sin(sample.rotation),t=1-c;
 const o=[[c+t*x*x,t*x*y+s*z,t*x*z-s*y],[t*x*y-s*z,c+t*y*y,t*y*z+s*x],[t*x*z+s*y,t*y*z-s*x,c+t*z*z]];
 return o.map(r=>[0,1,2].map(i=>r[0]*b0[i]+r[1]*b1[i]+r[2]*b2[i]));
}
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
