// MCC halo3.dll b209d845: scalar motor 0x1800A2FC0..A321D, called by
// device_update 0x18039389B (position) and 0x180393A66 (power).
// Cache 'transition time' fields at device tag +FC..110 are already runtime
// speed/acceleration coefficients; do NOT reciprocate them a second time.
const f=Math.fround,clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export function stepNativeDeviceMotor({position,velocity,target,dt,acceleration,maxSpeed,lower=0,upper=1,wrap=false}){
 for(const x of [position,velocity,target,dt,acceleration,maxSpeed,lower,upper])if(!Number.isFinite(x))throw Error('Finite device motor inputs required');
 if(dt<=0||acceleration<0||maxSpeed<0||upper<=lower)throw Error('Invalid device motor domain');
 let p=f(position),v=f(velocity),goal=f(target),d=f(dt),a=f(acceleration),speed=f(maxSpeed),lo=f(lower),hi=f(upper);
 let delta=f(goal-p);
 if(wrap){const half=f(f(hi-lo)*.5);if(delta>half)delta=f(delta-f(half+half));else if(delta< -half)delta=f(delta+f(half+half));}
 const residual=Math.abs(f(delta-f(v*d))),snap=Math.min(f(d*speed),f(f(d*d)*a));
 if(snap>=residual)return {position:f(clamp(goal,lo,hi)),velocity:0,arrived:true};
 const braking=f(Math.abs(delta)*f(a+a));
 if(braking<f(speed*speed))speed=f(Math.sqrt(braking));
 if(delta<0)speed=f(-speed);
 let accel=f(f(speed-v)/d);if(Math.abs(accel)>a)accel=f(Math.sign(accel)*a);
 // Exact native operation order: new velocity, then (new velocity + a*dt/2)*dt.
 v=f(v+f(accel*d));p=f(p+f(f(f(f(accel*.5)*d)+v)*d));
 if(wrap){const width=f(hi-lo);if(p<lo)p=f(p+width);else if(p>hi)p=f(p-width);}
 return {position:f(clamp(p,lo,hi)),velocity:v,arrived:false};
}

// Creation 0x1803945BA..4651 copies group values into device state. The
// position/power groups created for group index NONE are private per object.
export function nativeDeviceInitialValues(placement,assets){
 if(!placement||!Number.isInteger(placement.deviceFlags))return null;
 const flags=placement.deviceFlags,initial=(index,fallback)=>index<0?fallback:assets?.deviceGroups?.[index]?.initialValue;
 const position=initial(placement.positionGroup,flags&1?1:0),power=initial(placement.powerGroup,flags&2?0:1);
 return {position:Number.isFinite(position)?f(position):null,power:Number.isFinite(power)?f(power):null};
}

// Presentation-only continuation of a machine's position between replicated values.
// device_update moves every machine the same way: the motor 0x18039389B drives
// device +0x170 toward its position group's value (group +4, 0x18039366D), with the
// delay counter (+0x178 vs definition delay, 0x18039375B) and power-blended speed and
// acceleration; there is no machine-type branch on that path, and a shared group
// differs from a private one only in where the group lives. Each member's film rows
// carry the group value (bit 15), which is the target here. Queue-vs-object update
// phase, collision pause and scripted state are not yet recovered, so this must never
// replace an accepted/replicated value. Sparse cached tick samples are independent of
// caller seek direction.
export function createDevicePresentationMotion(device,placement,definition,tickRate=60,assets=null){
 const unsupported=[];
 if(!placement)unsupported.push('device-placement');
 if(definition?.group!=='mach')unsupported.push('non-machine-device');
 if((placement?.deviceFlags??0)&32)unsupported.push('depowered-position-reset');
 const fields=['positionTransitionTime','positionAccelerationTime','depoweredPositionTransitionTime','depoweredPositionAccelerationTime','powerTransitionTime','powerAccelerationTime','delayTime'];
 if(fields.some(k=>!Number.isFinite(definition?.[k])||definition[k]<0))unsupported.push('device-motor-definition');
 const initial=nativeDeviceInitialValues(placement,assets);
 if(!initial||initial.position===null||initial.power===null)unsupported.push('initial-device-state');
 if(tickRate!==60)unsupported.push('simulation-tick-rate');
 if(unsupported.length)return {sample:()=>({value:null,source:'unresolved',unresolved:unsupported})};
 const start=device.start[0],end=device.end?.[0]??Infinity,states=device.states??[],dt=f(1/tickRate),cache=new Map();
 const unresolved=['device-object-update-phase','device-collision-pause','device-scripted-channel-state'];
 let state={tick:start-1,next:0,p:initial.position,v:0,power:initial.power,powerV:0,target:initial.position,powerTarget:initial.power,delayTicks:0};
 const dequant=q=>q<=0?0:q>=16383?1:f(f(q)/16383);
 function advance(s,tick){
  while(s.next<states.length&&states[s.next].key[0]<=tick){const row=states[s.next++],r=row.raw;
   if(r[14]!==undefined){s.p=dequant(r[14]);s.v=0;s.target=s.p;}
   if(r[15]!==undefined){s.target=dequant(r[15]);if(row.create){s.p=s.target;s.v=0;}}
   if(r[16]!==undefined){s.power=dequant(r[16]);s.powerV=0;s.powerTarget=s.power;}
   if(r[17]!==undefined){s.powerTarget=dequant(r[17]);if(row.create){s.power=s.powerTarget;s.powerV=0;}}
  }
  if(s.p!==s.target||s.v!==0){
   const oneMinus=f(1-s.power),speed=f(f(s.power*definition.positionTransitionTime)+f(oneMinus*definition.depoweredPositionTransitionTime)),accel=f(f(s.power*definition.positionAccelerationTime)+f(oneMinus*definition.depoweredPositionAccelerationTime));
   if(f(s.delayTicks*dt)<definition.delayTime&&s.p===0&&s.target>=s.p)s.delayTicks++;
   else{if(Math.abs(s.v)>speed)s.v=f(s.v>0?speed:-speed);const m=stepNativeDeviceMotor({position:s.p,velocity:s.v,target:s.target,dt,acceleration:accel,maxSpeed:speed,wrap:!!(definition.deviceFlags&1)});s.p=m.position;s.v=m.velocity;}
  }else s.delayTicks=0;
  if(s.power!==s.powerTarget||s.powerV!==0){const m=stepNativeDeviceMotor({position:s.power,velocity:s.powerV,target:s.powerTarget,dt,acceleration:definition.powerAccelerationTime,maxSpeed:definition.powerTransitionTime});s.power=m.position;s.powerV=m.velocity;}
  s.tick=tick;
 }
 return {sample(tick){
  const target=Math.floor(tick);if(target<start||target>=end)return {value:null,source:'unresolved',unresolved:['device-not-live']};
  if(target<state.tick){const base=Math.floor((target-start)/600)*600+start;state={...(cache.get(base)??{tick:start-1,next:0,p:initial.position,v:0,power:initial.power,powerV:0,target:initial.position,powerTarget:initial.power,delayTicks:0})};}
  for(let t=state.tick+1;t<=target;t++){advance(state,t);if((t-start)%600===0)cache.set(t,{...state});}
  return {value:state.p,velocity:state.v,power:state.power,key:[target,Infinity],source:'approximate',rule:'0x180393490 -> 0x1800A2FC0',unresolved};
 }};
}
