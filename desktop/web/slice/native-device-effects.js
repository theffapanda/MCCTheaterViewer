// Device open/close/power/delay effect dispatch (halo3.dll MCC retail b209d845).
//
// device_update 0x180393490 (r13 = device definition, rdi = object):
//  * delay: while delay ticks*dt < def+0x178, position == 0 and position <= the
//    position-group value, the counter +0x178 increments; when it becomes 1,
//    0x1803937C1 dispatches def+0x188 (delay effect).
//  * motor: bpl = (velocity before clamp/motor) > 0 (0x180393730..373B); the
//    scalar motor 0x1800A2FC0 runs at 0x18039389B. Then 0x1803938A3..38EC:
//      arrived  -> bpl ? def+0x144 (opened) : def+0x154 (closed)
//      else, if new velocity != 0 and (new * old velocity) <= 0:
//               new > old ? def+0x124 (open/up) : def+0x134 (close/down)
//    The dispatch happens after the motor wrote position +0x170 for this tick.
// Group set 0x180394078 (film apply 0x1800929D8 bit 17 -> 0x180092B5D): the
//  value is clamped to [0,1]; if it differs from the group value and group
//  flags (+2) bits 0..1 are not both set, each device whose power group (+0x160)
//  is that group dispatches value > 0 ? def+0x174 (repowered) : def+0x164
//  (depowered) at 0x1803941A9. Bit 14/16 direct writes (0x180092A50/0x180092AF1)
//  and bit 15 position-group sets dispatch nothing.
// Dispatcher 0x1803948FC(object, tag): NONE -> nothing; 'snd!' ->
//  0x180157734(object, sound, marker NONE, local point 0x180768FC0 = (0,0,0),
//  local forward 0x180768F84 = (1,0,0), scale 1.0): object-attached impulse
//  sound at the object origin. 'effe' -> 0x14D1C8(effect, damage owner obj+0xBC,
//  false, object, scale A = position +0x170, scale B = power +0x164, 1).
//  Any other group is ignored.
//
// Motor edges need per-tick velocity, which the film does not carry. They are
// taken from the same private-door continuation that packet A publishes
// (native-device-motion.js); every such record is 'approximate' and carries
// A's unresolved inputs. The continuation is re-run here only to observe the
// motor's arrival/velocity edges; each tick's position is checked against A's
// published continuation and a mismatch rejects that device's records.
// Every record is a pure function of (film, devices.json), so any seek or
// repeated query sees the same list.
import {stepNativeDeviceMotor,nativeDeviceInitialValues,createDevicePresentationMotion} from './native-device-motion.js';

export const NATIVE_DEVICE_EFFECT_SLOTS=Object.freeze({
 open:{offset:0x124,rule:'0x1803938DA'},close:{offset:0x134,rule:'0x1803938E3'},
 opened:{offset:0x144,rule:'0x1803938AC'},closed:{offset:0x154,rule:'0x1803938B5'},
 depowered:{offset:0x164,rule:'0x18039419E'},repowered:{offset:0x174,rule:'0x180394196'},
 delay:{offset:0x188,rule:'0x1803937C1'}
});
const MOTOR_SLOTS=['open','close','opened','closed','delay'],POWER_SLOTS=['depowered','repowered'];
const BLOCK={mach:'machines',ctrl:'controls',term:'terminals'};
const f=Math.fround;

// 0x1803938A3..0x1803938EA. oldVelocity is the value loaded at 0x180393730.
export function nativeDeviceMotorEffectSlot(oldVelocity,newVelocity,arrived){
 if(arrived)return oldVelocity>0?'opened':'closed';
 const v=f(newVelocity);if(v===0)return null;
 if(f(v*f(oldVelocity))>0)return null;
 return v>f(oldVelocity)?'open':'close';
}
// 0x1803948FC group routing.
export function nativeDeviceEffectDispatch(reference){
 if(!reference||!Number.isInteger(reference.tagIndex)||reference.tagIndex<0)return null;
 if(reference.group==='snd!')return {kind:'sound',rule:'0x1803949B4 -> 0x180157734',marker:null,localPoint:[0,0,0],localForward:[1,0,0],scale:1};
 if(reference.group==='effe')return {kind:'effect',rule:'0x1803949EF -> 0x14D1C8',marker:null};
 return {kind:'ignored',rule:'0x180394988 group is neither effe nor snd!'};
}
// 0x18039408D..0x1803940BF clamp.
const groupValue=v=>{const m=Math.max(f(v),0);return m<1?(f(v)>0?f(v):0):1;};
const dequant=q=>q<=0?0:q>=16383?1:f(f(q)/16383);

function placementOf(assets,d){
 const def=assets.definitions?.[String(d.tagIndex)];if(!def)return {reason:'definition-absent'};
 const block=BLOCK[def.group],entry=block?assets[block]?.[d.creation?.scenarioPlacement]:null;
 if(!entry)return {reason:'no-scenario-placement',definition:def};
 if(entry.tagIndex!==d.tagIndex)return {reason:'placement-tag-mismatch',definition:def};
 return {definition:def,entry,block};
}
function originOf(entry){
 const m=entry.worldMatrix;if(Array.isArray(m)&&m.length===16&&m.every(Number.isFinite))return [m[12],m[13],m[14]];
 return Array.isArray(entry.position)&&entry.position.length===3&&entry.position.every(Number.isFinite)?entry.position.slice():null;
}

// Replays packet A's private-door continuation for one device and reports the
// native motor/power edges per tick. Returns {edges, mismatch}.
function deviceEdges(d,entry,definition,last,tickRate){
 const motion=createDevicePresentationMotion(d,entry,definition,tickRate),probe=motion.sample(d.start[0]);
 if(probe.source!=='approximate')return {unsupported:probe.unresolved??['device-motion-unresolved']};
 const initial=nativeDeviceInitialValues(entry),dt=f(1/tickRate),states=d.states??[],edges=[];
 const s={next:0,p:initial.position,v:0,power:initial.power,powerV:0,target:initial.position,powerTarget:initial.power,delayTicks:0};
 const end=Math.min(d.end?.[0]??Infinity,last+1);
 for(let tick=d.start[0];tick<end;tick++){
  while(s.next<states.length&&states[s.next].key[0]<=tick){const row=states[s.next++],r=row.raw;
   if(r[14]!==undefined){s.p=dequant(r[14]);s.v=0;s.target=s.p;}
   if(r[15]!==undefined){s.target=dequant(r[15]);if(row.create){s.p=s.target;s.v=0;}}
   if(r[16]!==undefined){s.power=dequant(r[16]);s.powerV=0;s.powerTarget=s.power;}
   if(r[17]!==undefined){const v=groupValue(dequant(r[17]));
    if(v!==s.powerTarget)edges.push({tick,order:row.key[1],slot:v>0?'repowered':'depowered',position:s.p,power:s.power,kind:'power'});
    s.powerTarget=dequant(r[17]);if(row.create){s.power=s.powerTarget;s.powerV=0;}}
  }
  if(s.p!==s.target||s.v!==0){
   const oneMinus=f(1-s.power),speed=f(f(s.power*definition.positionTransitionTime)+f(oneMinus*definition.depoweredPositionTransitionTime)),accel=f(f(s.power*definition.positionAccelerationTime)+f(oneMinus*definition.depoweredPositionAccelerationTime));
   if(f(s.delayTicks*dt)<definition.delayTime&&s.p===0&&s.target>=s.p){s.delayTicks++;if(s.delayTicks===1)edges.push({tick,order:Infinity,slot:'delay',position:s.p,power:s.power,kind:'motor'});}
   else{const old=s.v;if(Math.abs(s.v)>speed)s.v=f(s.v>0?speed:-speed);const m=stepNativeDeviceMotor({position:s.p,velocity:s.v,target:s.target,dt,acceleration:accel,maxSpeed:speed,wrap:!!(definition.deviceFlags&1)});s.p=m.position;s.v=m.velocity;
    const slot=nativeDeviceMotorEffectSlot(old,m.velocity,m.arrived);if(slot)edges.push({tick,order:Infinity,slot,position:s.p,power:s.power,kind:'motor'});}
  }else s.delayTicks=0;
  if(s.power!==s.powerTarget||s.powerV!==0){const m=stepNativeDeviceMotor({position:s.power,velocity:s.powerV,target:s.powerTarget,dt,acceleration:definition.powerAccelerationTime,maxSpeed:definition.powerTransitionTime});s.power=m.position;s.powerV=m.velocity;}
  const a=motion.sample(tick);
  if(a.value!==s.p||a.velocity!==s.v)return {unsupported:['presentation-motion-mismatch'],mismatchTick:tick};
 }
 return {edges,unresolved:probe.unresolved??[]};
}

export function createNativeDeviceEffectSchedule(replay,deviceAssets,{tickRate=replay?.rate?.value??60}={}){
 const mapHash=replay?.map?.sha256??null,filmHash=replay?.film?.sha256??null,diagnostics=[],records=[];
 const stats={devices:0,withReferences:0,motorDevices:0,records:0,sound:0,effect:0,ignored:0,unsupportedDevices:0};
 const finish=()=>{records.sort((a,b)=>a.tick-b.tick||(a.order===b.order?0:a.order<b.order?-1:1)||(a.id<b.id?-1:a.id>b.id?1:0));stats.records=records.length;
  for(const r of records){Object.freeze(r);}
  const ticks=records.map(r=>r.tick);
  const lower=t=>{let lo=0,hi=ticks.length;while(lo<hi){const m=(lo+hi)>>>1;if(ticks[m]<=t)lo=m+1;else hi=m;}return lo;};
  return Object.freeze({schema:'halo3-native-device-effects/v1',mapHash,filmHash,nativeDllSha256:'b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63',
   records:Object.freeze(records),diagnostics:Object.freeze(diagnostics),stats:Object.freeze(stats),
   // Records with fromTick < tick <= toTick; a backward or equal range is empty.
   between(fromTick,toTick){return toTick>fromTick?records.slice(lower(fromTick),lower(toTick)):[];},
   at(tick){return records.slice(lower(tick-1),lower(tick));}});};
 if(deviceAssets?.schema!=='mcc-device-assets/v1'||deviceAssets.sourceMapHash!==mapHash){diagnostics.push({reason:'matching-device-assets-required'});return finish();}
 if(replay?.nativeDevices?.schema!=='halo3-native-devices/v1'){diagnostics.push({reason:'native-devices-unavailable'});return finish();}
 const last=Number.isFinite(replay.lastClock)?replay.lastClock:Infinity;
 for(const d of replay.nativeDevices.devices??[]){
  stats.devices++;
  const pl=placementOf(deviceAssets,d),def=pl.definition;
  if(!def)continue;
  if(def.effects===undefined){diagnostics.push({lifetimeId:d.id,reason:'device-effect-references-not-exported'});continue;}
  const refs=Object.fromEntries(Object.entries(def.effects??{}).filter(([,v])=>v&&Number.isInteger(v.tagIndex)&&v.tagIndex>=0));
  if(!Object.keys(refs).length)continue;
  stats.withReferences++;
  if(!pl.entry){diagnostics.push({lifetimeId:d.id,reason:pl.reason,slots:Object.keys(refs)});stats.unsupportedDevices++;continue;}
  const origin=originOf(pl.entry),needsMotor=MOTOR_SLOTS.some(k=>refs[k]),needsPower=POWER_SLOTS.some(k=>refs[k]);
  if(!origin){diagnostics.push({lifetimeId:d.id,reason:'device-origin-unavailable'});stats.unsupportedDevices++;continue;}
  // Shared groups: member set/continuation is unresolved (A-4b/A-4d).
  if(needsPower&&pl.entry.powerGroup!==-1){diagnostics.push({lifetimeId:d.id,reason:'shared-power-group-membership-unresolved',slots:POWER_SLOTS.filter(k=>refs[k])});}
  const result=deviceEdges(d,pl.entry,def,last,tickRate);
  if(result.unsupported){
   // Without a supported continuation, power edges alone are still observable
   // only if the motor never matters; keep the device explicit instead.
   diagnostics.push({lifetimeId:d.id,objectId:d.datum,tagIndex:d.tagIndex,reason:'device-effect-motion-unsupported',unresolved:result.unsupported,mismatchTick:result.mismatchTick,slots:Object.keys(refs)});
   stats.unsupportedDevices++;continue;
  }
  if(needsMotor)stats.motorDevices++;
  for(const e of result.edges){
   const ref=refs[e.slot];if(!ref)continue;
   if(e.kind==='power'&&pl.entry.powerGroup!==-1)continue;
   const dispatch=nativeDeviceEffectDispatch(ref);if(!dispatch)continue;
   const unresolved=e.kind==='motor'?[...result.unresolved]:['device-group-flags+2-bits0..1-gate-0x18039410A'];
   const record={id:`device:${d.id}:${e.slot}:${e.tick}${e.kind==='power'?':'+e.order:''}`,tick:e.tick,order:e.order,slot:e.slot,nativeOffset:NATIVE_DEVICE_EFFECT_SLOTS[e.slot].offset,
    effect:{tagIndex:ref.tagIndex,group:ref.group,name:ref.name},dispatch:dispatch.kind,dispatchRule:dispatch.rule,
    lifetimeId:d.id,objectId:d.datum,deviceTagIndex:d.tagIndex,scenarioPlacement:d.creation.scenarioPlacement,
    marker:null,position:origin.slice(),scaleA:e.position,scaleB:e.power,
    source:'approximate',rule:`${e.kind==='motor'?'0x180393490 private-door continuation':'0x1800929D8 bit17 -> 0x180394078'} -> ${NATIVE_DEVICE_EFFECT_SLOTS[e.slot].rule} -> 0x1803948FC`,unresolved};
   if(dispatch.kind==='sound'){record.localPoint=dispatch.localPoint;record.localForward=dispatch.localForward;record.scale=dispatch.scale;}
   if(dispatch.kind==='effect')record.renderUnresolved=['object-attached-effect-location-markers (D-2a object/node attachment)'];
   stats[dispatch.kind]++;records.push(record);
  }
 }
 return finish();
}
