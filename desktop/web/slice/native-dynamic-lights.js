// Halo 3 GPU "simple" dynamic lights: light definitions with flag bit 0 ("allow shadows and
// gels") clear. Each view uploads at most 8 of them; every forward material pass adds them in
// calc_simple_lights_analytical (H3EK simple_lights_fx). Trace: docs/dynamic-light-trace-2026-10-27.md
// (tag_test addresses unless marked dll). On by default (HaloPrototype.dynamicLights=false turns it
// off); not yet matched to an MCC capture. Built here: weapon attachment lights driven by the weapon
// 'illumination' function; every unbuilt or untraced input is listed in status.unresolved.
import './native-particle-functions.js';
import {weaponSlotForShot,weaponLightingImports} from './shared-firing-inputs.js';
import {evaluateObjectFunction} from './native-object-functions.js';

const SIMPLE_LIGHT_LIMIT=8; // dll 1802A5438: cmp ecx,8 on view +0x1044
const SIMPLE_LIGHT_FLOATS=20; // five float4 per light
const TICK_SECONDS=1/60;
// 1412D72B8 / 1412D72E8 / 1412D7318, indexed by the definition's char enums (+0x80/+0x81/+0x82).
const NEAR_PRIORITY=[5,20,9,8,7,6,5,4,3,2,1,-5],FAR_PRIORITY=[0,10,3,2,1,.5,0,-.5,-1,-2,-3,-10],TRANSITION_EXPONENT=[1,3,1.7,1,.6,.3];
// Render camera +0x34 = observer +0x6C x 0.785: halo3.dll 1802A628C (player view, from 180282EC4) multiplies the
// observer's horizontal fov / 1.2217305 (1801815F4) by [846DF0] as it copies it (native-object-lighting.js
// horizontalFovScale has the trace).
export const FOV_SCALE_REFERENCE=1.2217304706573486,RENDER_CAMERA_FOV_SCALE=Math.fround(0.7850000262260437);
const clamp01=v=>v>0?(v<1?v:1):0,FLAG_CPU_LIGHT=1,FLAG_NEVER_PRIORITY_CULL=0x100;
// Light definition flags tested per view by dll 1803A0148: 4 = first person only, 8 = third person only.
const FLAG_FIRST_PERSON_ONLY=4,FLAG_THIRD_PERSON_ONLY=8;
// dll 1803A0148: a light record is drawn only if a colour channel (+0xCC/+0xD0/+0xD4) exceeds 0.08
// [846B08] and its radius (+0x20) exceeds 0.0001 [84692C].
const VISIBLE_COLOR=Math.fround(.08),VISIBLE_RADIUS=Math.fround(1e-4);

// dll 1803A0148 per-view visibility, before selection. The person flags compare the light's parent
// with the view player's unit (dll 18028CDC0: a weapon parent resolves to its holder; true only for
// the player's own biped). candidate.parentTrackId: a track id, null for a parent that is never a
// player unit, undefined when unknown. firstPersonTrackId: the track this view shows in first person
// (null for none, undefined when the caller does not say). Returns null (visible) or the reason.
export function simpleLightHidden(c,firstPersonTrackId){
 const color=c.color,f=Math.fround; // float32 compares (comiss)
 if(!(f(color[0])>VISIBLE_COLOR||f(color[1])>VISIBLE_COLOR||f(color[2])>VISIBLE_COLOR))return 'colour';
 if(!(f(c.radius)>VISIBLE_RADIUS))return 'radius';
 const flags=c.flags|0;
 if(flags&(FLAG_FIRST_PERSON_ONLY|FLAG_THIRD_PERSON_ONLY)){
  if(c.parentTrackId===undefined)return 'unknown-parent';
  if(firstPersonTrackId===undefined)return 'unknown-view';
  const own=c.parentTrackId!==null&&c.parentTrackId===firstPersonTrackId;
  if((flags&FLAG_FIRST_PERSON_ONLY)&&!own)return 'first-person-only';
  if((flags&FLAG_THIRD_PERSON_ONLY)&&own)return 'third-person-only';
 }
 return null;
}
const compareKey=(a,b)=>a[0]-b[0]||Number(a[1]>b[1])-Number(a[1]<b[1]);

// tag_test 14090E300 = dll 1802A4D38. Inputs are the callback's (14090D8E0 / dll 1802A5438) after its
// defaults: maximum distance <=0 -> 5, field of view <=0 -> 0.5, smoothness <=0 -> 1; spherical 1 for
// sphere lights. Layout per simple_lights_fx: position|size, -forward|spherical, color/size|smooth,
// falloff scale.xy|offset.zw, bounding radius squared.
export function simpleLightBlock(out,o,{position,forward,color,diffusion,maximumDistance,fieldOfView,smoothness,spherical}){
 const d=diffusion,a2=maximumDistance*maximumDistance,inverse=1/Math.max(d,1e-6);
 out[o]=position[0];out[o+1]=position[1];out[o+2]=position[2];out[o+3]=d;
 out[o+4]=-forward[0];out[o+5]=-forward[1];out[o+6]=-forward[2];out[o+7]=spherical;
 out[o+8]=color[0]*inverse;out[o+9]=color[1]*inverse;out[o+10]=color[2]*inverse;out[o+11]=smoothness;
 let scale=0,offset=1;
 if(!(1e-4>fieldOfView)){const c=Math.cos(fieldOfView*.5);scale=Math.pow(1-spherical,1/smoothness)/(1-c);offset=-(scale*c);}
 out[o+12]=(a2+d)*d/a2;out[o+13]=scale;out[o+14]=-(d/a2);out[o+15]=offset;
 out[o+16]=a2;out[o+17]=0;out[o+18]=0;out[o+19]=0;
 return out;
}

// 140ADECD0: projected size s = clamp(radius / (max(distance, 0.1) * 2 * viewScale)), t = s^transition,
// priority = (1-t)*far + t*near, distance fade = clamp((priority - 0.3) / 0.2). The hold-window 0.8
// priority multiplier needs per-window history and is not applied.
export function lightPriority({radius,distance,viewScale,near=0,far=0,transition=0}){
 const s=clamp01(radius/(Math.max(distance,.1)*(2*viewScale))),t=Math.pow(s,TRANSITION_EXPONENT[transition]??1);
 const priority=(1-t)*(FAR_PRIORITY[far]??0)+t*(NEAR_PRIORITY[near]??5);
 return {size:s,priority,distanceFade:clamp01((priority-.3)/.2)};
}

// 1408B6610 with one full-window view: ((W/w) + (H/h)) * 0.5 * render camera +0x34, the field of view
// scale with the camera build's 0.785 (above). The +0x84 branch is untraced.
export function viewScaleFromCamera(camera){
 const vertical=(camera.fov??70)*Math.PI/180,horizontal=2*Math.atan(Math.tan(vertical/2)*(camera.aspect??16/9));
 // OPT-IN (HaloPrototype.renderCameraFovScale=true), as native-object-lighting.js horizontalFovScale.
 const k=(globalThis.window?.HaloPrototype??globalThis.HaloPrototype)?.renderCameraFovScale===true?RENDER_CAMERA_FOV_SCALE:1;
 return Math.max(horizontal/FOV_SCALE_REFERENCE*k,.001);
}

// dll 1803671C0: firing sets a barrel's illumination to 1 when its IlluminationRecoveryTime > 0;
// dll 1803611F0: each tick subtracts tick seconds * IlluminationRecoveryRate, clamped at 0.
export function barrelIllumination(lastFireTick,tick,rate,tickSeconds=TICK_SECONDS){
 if(!Number.isFinite(lastFireTick)||tick<lastFireTick)return 0;
 return Math.max(0,1-(tick-lastFireTick)*tickSeconds*rate);
}

// Weapon 'illumination' (string id 0x212, dll 18036177C): max of barrel illumination, trigger
// charge * charged illumination, the charged-trigger term and heat illumination * heat.
// 180361BAB..1CD1: +0x194 only contributes while trigger state == 2. Missing terms
// remain visible in diagnostics, but do not suppress a known firing/heat term.
export function weaponIllumination(weapon,lastFire,tick,input={}){
 const unresolved=[],f=Math.fround;
 let value=0;
 (weapon.Barrels||[]).forEach((barrel,index)=>{if((barrel.IlluminationRecoveryTime??0)>0)value=Math.max(value,barrelIllumination(lastFire(index),tick,barrel.IlluminationRecoveryRate??0));});
 const heat=weapon.HeatIllumination??0;
 if(heat>0){if(Number.isFinite(input.heat))value=Math.max(value,f(f(heat)*f(input.heat)));else unresolved.push('weapon-heat-illumination');}
 (weapon.Triggers||[]).forEach((trigger,index)=>{
  const charging=trigger.Charging;if(!charging)return;
  const coefficient=charging.ChargedIllumination??0,state=input.triggers?.[index];
  if(charging.ChargingTime>0){
   if(!state||!Number.isFinite(state.fraction)||!Number.isInteger(state.state))unresolved.push('weapon-charged-illumination:'+index);
   else value=Math.max(value,f(f(state.fraction)*f(coefficient)));
  }
  // 180361C3C is outside the ChargingTime > 0 branch (180361C18).
  if(state?.state===2){
   if(coefficient===1)value=Math.max(value,1);
   else if(Number.isFinite(input.chargedIntensity))value=Math.max(value,f(f(f(1-coefficient)*f(input.chargedIntensity))+f(coefficient)));
   else unresolved.push('weapon-charged-intensity:'+index);
  }
 });
 return {value:clamp01(value),unresolved};
}

export function attachmentFunction(weapon,name,{imports,gameSeconds,periodicTable}={}){
 if(!name||name==='invalid'||name==='one')return 1;
 if(name==='zero')return 0;
 if(imports?.has(name))return clamp01(imports.get(name));
 return evaluateObjectFunction(weapon.Functions,name,{imports:imports??new Map(),gameSeconds,periodicTable,
  curve:(data,x)=>globalThis.HaloNativeFunctions.evaluateTagProperty({Function:{Data:data}},[x])}).value;
}

// 140ADDB50: color = color_fn * intensity_fn. Unnamed inputs are the light's age in seconds and the
// range input is 0.5. Attachment lights are created with tick -1 and no lifetime flag. Named inputs
// are evaluated against the owning weapon's native import/export graph.
export function lightColor(definition,ageSeconds,objectInput){
 const N=globalThis.HaloNativeFunctions,named=v=>!!v?.text&&v.text!=='invalid';
 const color=definition.Color,intensity=definition.Intensity;
 const input=(p,key,fallback)=>named(p?.[key])?objectInput?.(p[key].text):fallback;
 if((intensity?.OutputModifier?.value??0)!==0||(color?.OutputModifier?.value??0)!==0)return {unresolved:'light-function-output-modifier'};
 // Not capped at 1 s: an attachment light's age is the game time, so flickering lights keep flickering. Measured in MCC:
 // spike rifle, 21 shots, the light's colour follows the uncapped game time.
 const x=Math.max(0,ageSeconds),cb=color.Function.Data.base64,ib=intensity.Function.Data.base64;
 let cx,cr,ix,ir;
 try{cx=input(color,'InputVariable',x);cr=input(color,'RangeVariable',.5);ix=input(intensity,'InputVariable',x);ir=input(intensity,'RangeVariable',.5);}catch{return {unresolved:'light-function-object-input'};}
 if(![cx,cr,ix,ir].every(Number.isFinite))return {unresolved:'light-function-object-input'};
 // Periodic functions (energy sword blade_on intensity) need the native periodic table, which
 // native-object-lighting.js loads asynchronously.
 let rgb,i;
 try{rgb=N.definitionColor(cb,N.definitionCurve(cb,cx,cr));i=N.definitionScalar(ib,N.definitionCurve(ib,ix,ir));}
 catch(error){return {unresolved:/periodic table/i.test(error.message)?'light-function-periodic-table-pending':'light-function-evaluation'};}
 return {color:[rgb[0]*i,rgb[1]*i,rgb[2]*i]};
}

// The shared firing inputs include recorded, recorder-simulated and recovered
// shots. `slot` is a PLAYER slot; only `weaponSlot` identifies a weapon hand.
export class FireIndex {
 constructor(shots,tracks){
  this.shots=new Map();this.unresolved=new Map();
  const byLife=new Map(),byId=new Map();
  for(const track of tracks||[]){byId.set(track.id,track);let list=byLife.get(track.lifetime);if(!list)byLife.set(track.lifetime,list=[]);list.push(track);}
  const before=compareKey;
  const missing=reason=>this.unresolved.set(reason,(this.unresolved.get(reason)||0)+1);
  for(const shot of shots||[]){
   if(shot.empty||!Number.isFinite(shot.clock))continue;
   const key=[shot.clock,shot.order??Infinity],explicit=byId.get(shot.trackId);
   const owners=(explicit?[explicit]:byLife.get(shot.lifetime)||[]).filter(t=>(shot.lifetime==null||t.lifetime===shot.lifetime)&&before(t.start,key)<=0&&(!t.end||before(key,t.end)<0));
   if(owners.length!==1){missing('firing-owner-lifetime');continue;}
   const track=owners[0],slot=weaponSlotForShot(shot,track);
   if(!Number.isInteger(slot)||slot<0||slot>3){missing('firing-weapon-slot');continue;}
   if(!Number.isInteger(shot.weaponTagIndex)||!Number.isInteger(shot.barrel)||shot.barrel<0){missing('firing-weapon-or-barrel');continue;}
   const id=track.id+'|'+shot.weaponTagIndex+'|'+slot+'|'+shot.barrel;
   let list=this.shots.get(id);if(!list)this.shots.set(id,list=[]);
   // [tick whose picture first shows the light, order, film key]. The recording player's simulated shots carry the engine's own tick;
   // a film event applies one engine tick after its film tick.
   list.push([shot.recorderFire?shot.clock:shot.clock+1,key[1],key]);
  }
  for(const list of this.shots.values())list.sort(before);
 }
 lastFire(trackId,weaponTagIndex,weaponSlot,barrel,tick,order=Infinity,since=null){
  const list=this.shots.get(trackId+'|'+weaponTagIndex+'|'+weaponSlot+'|'+barrel);if(!list)return undefined;
  const before=compareKey;
  let lo=0,hi=list.length;while(lo<hi){const mid=(lo+hi)>>1;if(before(list[mid],[tick,order])<=0)lo=mid+1;else hi=mid;}
  const shot=lo?list[lo-1]:null;return shot&&(!since||before(shot[2],since)>=0)?shot[0]:undefined;
 }
}

// GPU selector 14090DD90 (cpu=0, gpu=1) and callback 14090D8E0, without per-window state. Native:
// never-priority-cull lights call back during the scan and consume budget; the rest are kept
// (top 16, stable) by priority; the threshold is 0, or priority[min(budget, n-1)] + 0.01 when n
// exceeds the budget; lights below it fade out over frames (here: dropped), the others keep or
// regain fade 255 (a new light starts at 255). Callback scale = (min(fade,100)/100 * distance
// fade)^2 * view +0x1318. Lights failing the per-view visibility test (simpleLightHidden, dll
// 1803A0148: colour, radius, distance fade +0xC > 0, person flags) never enter the selection.
export function packSimpleLights(candidates,{budget,viewScale,eye,windowScale=1,firstPersonTrackId},out=new Float32Array(SIMPLE_LIGHT_LIMIT*SIMPLE_LIGHT_FLOATS)){
 const ranked=[],used=[],hidden={},unresolved=new Set();let remaining=budget;
 for(const c of candidates){
  const why=simpleLightHidden(c,firstPersonTrackId);
  if(why==='unknown-parent'||why==='unknown-view')unresolved.add('light-person-flag-'+why+' (drawn)');
  else if(why){hidden[why]=(hidden[why]||0)+1;continue;}
  const p=lightPriority({radius:c.radius,distance:Math.hypot(c.position[0]-eye[0],c.position[1]-eye[1],c.position[2]-eye[2]),viewScale,near:c.near,far:c.far,transition:c.transition});
  if(!(p.distanceFade>0)){hidden.distanceFade=(hidden.distanceFade||0)+1;continue;}
  const entry={...c,...p};
  if(c.flags&FLAG_NEVER_PRIORITY_CULL){used.push(entry);remaining--;}
  else{let i=ranked.length;while(i>0&&ranked[i-1].priority<entry.priority)i--;if(i<16)ranked.splice(i,0,entry);if(ranked.length>16)ranked.pop();}
 }
 if(remaining>0){const threshold=ranked.length>remaining?ranked[Math.min(remaining,ranked.length-1)].priority+.01:0;for(const entry of ranked)if(!(threshold>entry.priority))used.push(entry);}
 let count=0;
 for(const light of used){
  if(count>=SIMPLE_LIGHT_LIMIT)break;
  const f=light.distanceFade,scale=f*windowScale*f;if(!(scale>0))continue;
  simpleLightBlock(out,count*SIMPLE_LIGHT_FLOATS,{...light,color:light.color.map(v=>v*scale)});count++;light.packed=true;
 }
 return {count,data:out,used,hidden,unresolved};
}

// 1800D862C (1800D8632..1800D870E): the MCC LightingQuality byte (video settings +0x0A, host
// HaloMccVideoSettings.lightingQuality) scales the copied throttle light counts: 0 -> 0.5
// [846D00], 2 -> 3.0 [847180], otherwise 1.0; count = trunc(clamp(n * scale, 0, 1000 [847498])).
export function mccLightBudget(count,settings){
 if(!Number.isInteger(count))return {budget:null,quality:null};
 const q=settings&&settings.available!==false&&Number.isInteger(settings.lightingQuality)?settings.lightingQuality:null;
 const scale=q===0?Math.fround(.5):q===2?3:1,v=Math.fround(Math.fround(count)*scale),c=v>0?v:0;
 return {budget:Math.trunc(1000>c?c:1000),quality:q};
}
// Native light-list input seam (schema 'mcc-native-light-list/v1'). A producer that already
// holds the engine's light state for this frame (the native state stream, or an
// effect system that ran the native light update) supplies frame.nativeLights = {schema, lights}
// with one record per live light: {source, definitionTagId (ligh), position, forward, color}
// (color after color_fn * intensity_fn * scale, 140ADDB50) plus, when known, the shape and
// priority fields the definition otherwise provides (maximumDistance, radius, diffusion,
// fieldOfView, smoothness, spherical, near, far, transition, flags). Records replace the
// reconstructed weapon lights; CPU-path lights (flag bit 0) are counted, not packed.
export const NATIVE_LIGHT_LIST_SCHEMA='mcc-native-light-list/v1';
export function nativeLightCandidates(list,lights){
 const candidates=[],issues=new Set();let cpu=0;
 for(const record of list?.lights||[]){
  const def=Number.isInteger(record.definitionTagId)?lights?.get(record.definitionTagId)?.data:null;
  const flags=Number.isInteger(record.flags)?record.flags:def?.Flags?.value;
  if(!Number.isInteger(flags)){issues.add('native-light-flags-missing');continue;}
  if(flags&FLAG_CPU_LIGHT){cpu++;continue;}
  const v3=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
  if(!v3(record.position)||!v3(record.forward)||!v3(record.color)){issues.add('native-light-transform-or-color-missing');continue;}
  const pick=(key,fallback)=>Number.isFinite(record[key])?record[key]:fallback;
  const type=Number.isInteger(record.type)?record.type:def?.Type?.value;
  const maximumDistance=pick('maximumDistance',def?.MaximumDistance>0?def.MaximumDistance:5);
  const radius=pick('radius',type===0?maximumDistance:null);
  if(!Number.isFinite(radius)){issues.add('frustum-light-bounding-sphere');continue;}
  const diffusion=pick('diffusion',def?.DistanceDiffusion);
  if(!Number.isFinite(diffusion)){issues.add('native-light-definition-missing');continue;}
  candidates.push({source:record.source??'native-light-list',flags,parentTrackId:record.parentTrackId,position:record.position,forward:record.forward,color:record.color,diffusion,maximumDistance,radius,
   fieldOfView:pick('fieldOfView',def?.FrustumFieldOfView>0?def.FrustumFieldOfView:.5),smoothness:pick('smoothness',def?.AngularSmoothness>0?def.AngularSmoothness:1),spherical:pick('spherical',1),
   near:pick('near',def?.NearPriority?.value??0),far:pick('far',def?.FarPriority?.value??0),transition:pick('transition',def?.TransitionDistance?.value??0)});
 }
 return {candidates,issues,cpu};
}
export class NativeDynamicLights {
 constructor(){this.data=new Float32Array(SIMPLE_LIGHT_LIMIT*SIMPLE_LIGHT_FLOATS);this.unscaled=new Float32Array(SIMPLE_LIGHT_LIMIT*3);this.count=0;this.viewIntensityScale=1;this.status={state:'idle'};this.fireIndex=null;}
 keepUnscaled(){for(let i=0;i<this.count;i++)for(let k=0;k<3;k++)this.unscaled[i*3+k]=this.data[i*SIMPLE_LIGHT_FLOATS+8+k];this.viewIntensityScale=1;}
 // view +0x1F48 (dll 1802847A8, 28494D..284944) = 2^(self-illum stops - stops) x script gain, the frame's
 // profile.selfIlluminationFactor (halo3-exposure.js frameFactors). The main view passes it to the light
 // selection (285378 -> 2A4EEC, [rsp+30h]) and the callback multiplies every light's colour by it. Applied
 // to the packed colours once the frame's exposure is resolved (LocalScene.drawNative), before any draw.
 applyViewScale(scale){
  if(!Number.isFinite(scale)||scale<0)throw Error('Native view light intensity scale required');
  const s=Math.fround(scale);
  for(let i=0;i<this.count;i++)for(let k=0;k<3;k++)this.data[i*SIMPLE_LIGHT_FLOATS+8+k]=Math.fround(this.unscaled[i*3+k]*s);
  this.viewIntensityScale=s;if(this.status)this.status.viewIntensityScale=s;
  return this;
 }
 // frame: {queries, throttle, clock, eye, viewScale, firstPersonTrackId (track shown in first person, null for none), weapons:[{trackId, mode, identity}], markerWorld(trackId, marker, mode),
 //  shots (shared firing inputs), tracks, weaponInputs (track -> slot -> native state),
 //  effectLights (optional (lights, clock, order) -> {candidates, unresolved, cpu}: built effect-part lights),
 //  nativeLights (optional native light list, NATIVE_LIGHT_LIST_SCHEMA), mccSettings (optional; default host HaloMccVideoSettings)}
 update(frame){
  // Remaining native inputs. Object attachment lights of vehicles/equipment/bipeds/scenery/crates
  // need render-model marker transforms and engine object functions (driver_seat_power,
  // headlights, boost_light, teleporter_active, blade_activate, warning_light, alive,
  // integrated_light_power) that neither the film nor the prepared scene carries; they and the
  // effect-part lights not built by frame.effectLights arrive through frame.nativeLights.
  // The per-view visibility test (dll 1803A0148) runs in packSimpleLights; byte +0x40 of the light record (0xFF hides
  // lights without flags 0x84) is not known here. view +0x1F48 is applied later by applyViewScale (the frame's exposure).
  const unresolved=new Set(['window-fade-hold-state','render-camera-fov-scale-multiplier','light-cluster-visibility-list','light-record-byte-0x40-gate']);
  const firstPersonTrackId=frame.firstPersonTrackId;this.candidates=null;
  const lights=frame.queries?.lights,objects=frame.queries?.objectsById,native=frame.nativeLights?.schema===NATIVE_LIGHT_LIST_SCHEMA?frame.nativeLights:null;
  if(!native)for(const u of ['object-attachment-lights-need-native-light-list (vehicle/equipment/biped/scenery/crate markers and object functions)',frame.effectLights?'effect-part-lights-of-impact-firing-and-equipment-effects-not-built':'effect-part-lights-need-native-light-list','cpu-light-pass'])unresolved.add(u);
  if(!lights?.size||!objects){this.count=0;this.status={state:'unavailable',reason:lights?'scene object index unavailable':'prepared scene predates light export',unresolved:[...unresolved]};return this;}
  const tick=Math.floor(frame.clock),settings=frame.mccSettings??globalThis.window?.HaloMccVideoSettings??((globalThis.HaloHost||globalThis.window?.parent)||globalThis.window?.parent)?.HaloMccVideoSettings??null;
  const lightBudget=mccLightBudget(frame.throttle?.maxGpuDynamicLights,settings),budget=lightBudget.budget;
  if(budget===null){unresolved.add('throttle-light-budget-not-exported');this.count=0;this.status={state:'unresolved',unresolved:[...unresolved]};return this;}
  if(lightBudget.quality===null)unresolved.add('mcc-lighting-quality-unavailable (light budget unscaled)');
  if(native){
   const built=nativeLightCandidates(native,lights);for(const u of built.issues)unresolved.add(u);
   if(built.cpu)unresolved.add('cpu-light-pass ('+built.cpu+' CPU-path light'+(built.cpu>1?'s':'')+' not drawn)');
   this.candidates=built.candidates;this.budget=budget;this.firstPersonTrackId=firstPersonTrackId;
   const packed=packSimpleLights(built.candidates,{budget,viewScale:frame.viewScale,eye:frame.eye,firstPersonTrackId},this.data);
   for(const u of packed.unresolved)unresolved.add(u);
   this.count=packed.count;this.keepUnscaled();
   this.status={state:'ready',source:'native-light-list',candidates:built.candidates.length,hidden:packed.hidden,count:packed.count,budget,lightingQuality:lightBudget.quality,viewIntensityScale:null,lights:packed.used.map(l=>({source:l.source,priority:l.priority,distanceFade:l.distanceFade,packed:!!l.packed})),unresolved:[...unresolved]};
   return this;
  }
  if(!this.fireIndex||this.shots!==frame.shots||this.shotCount!==frame.shots?.length||this.tracks!==frame.tracks){this.shots=frame.shots;this.shotCount=frame.shots?.length;this.tracks=frame.tracks;this.fireIndex=new FireIndex(frame.shots,frame.tracks);}
  for(const reason of this.fireIndex.unresolved.keys())unresolved.add(reason);
  const candidates=[],sources=new Map();
  // First-person effects retain their view-model markers; physical attachment
  // lights use the corresponding world weapon once per slot (180ADDB50).
  for(const weapon of frame.weapons||[]){const key=weapon.trackId+'|'+weapon.identity?.weaponSlot;if(!sources.has(key)||weapon.mode==='third')sources.set(key,weapon);}
  for(const weapon of sources.values()){
   const definition=objects.get(weapon.identity?.weaponTagIndex);
   if(definition?.group!=='weap'){unresolved.add('weapon-definition-not-in-scene');continue;}
   // The light is on in the same picture as the muzzle flash and the ammo count (full, 2/3, 1/3 at 0.05 s recovery). Measured in MCC on
   // the spike rifle, brute shot, assault rifle and battle rifle. The first round of a burst only looks unlit on the first-person gun:
   // the light sits on the hidden third-person weapon and the gun has not kicked into it yet.
   const lastFire=barrel=>this.fireIndex.lastFire(weapon.trackId,weapon.identity.weaponTagIndex,weapon.identity.weaponSlot,barrel,tick,Infinity,weapon.identity.since);
   const state=frame.weaponInputs?.[weapon.trackId]?.[weapon.identity.weaponSlot],input=state?.weaponTagIndex===weapon.identity.weaponTagIndex?state:{};
   const imports=weaponLightingImports(input,{definition:definition.data,tick}),illumination=weaponIllumination(definition.data,lastFire,tick,input);
   imports.set('illumination',illumination.value);
   const objectInput=name=>attachmentFunction(definition.data,name,{imports,gameSeconds:tick*TICK_SECONDS,periodicTable:frame.periodicTable});
   for(const attachment of definition.data.Attachments||[]){
    if(attachment.Type?.group!=='ligh')continue;
    const light=lights.get(attachment.Type.id),def=light?.data;
    if(!def){unresolved.add(light?.unsupported?'light-definition-unreadable':'light-definition-missing');continue;}
    if(def.Flags.value&FLAG_CPU_LIGHT)continue;
    if((attachment.ChangeColor?.value??0)!==0){unresolved.add('attachment-change-color');continue;}
    const scaleName=attachment.PrimaryScale?.text;let scale;
    if(scaleName==='illumination')illumination.unresolved.forEach(u=>unresolved.add(u));
    try{scale=objectInput(scaleName);}catch{unresolved.add('attachment-scale:'+scaleName);continue;}
    if(!(scale>0))continue;
    const evaluated=lightColor(def,tick*TICK_SECONDS,objectInput);if(evaluated.unresolved){unresolved.add(evaluated.unresolved);continue;}
    if(def.Type.value!==0){unresolved.add('frustum-light-bounding-sphere');continue;}
    // Native lights sit on the game-state (third person) weapon. The followed first-person owner has
    // no presented third-person gun; its first-person marker stands in and is flagged.
    let mode=weapon.mode;if(mode==='first'){unresolved.add('first-person-owner-marker-substitute');}
    const matrix=frame.markerWorld(weapon.trackId,attachment.Marker?.text,mode,weapon.identity);if(!matrix){unresolved.add('light-marker-unavailable');continue;}
    const e=matrix.elements,maximumDistance=def.MaximumDistance>0?def.MaximumDistance:5;
    candidates.push({source:light.tag,trackId:weapon.trackId,parentTrackId:weapon.trackId,weaponSlot:weapon.identity.weaponSlot,weaponTagIndex:weapon.identity.weaponTagIndex,flags:def.Flags.value,position:[e[12],e[13],e[14]],forward:[e[0],e[1],e[2]],
     color:evaluated.color.map(v=>v*scale),diffusion:def.DistanceDiffusion,maximumDistance,radius:maximumDistance,
     fieldOfView:def.FrustumFieldOfView>0?def.FrustumFieldOfView:.5,smoothness:def.AngularSmoothness>0?def.AngularSmoothness:1,spherical:1,
     near:def.NearPriority?.value??0,far:def.FarPriority?.value??0,transition:def.TransitionDistance?.value??0});
   }
  }
  // Effect-part lights (e.g. native-object-response-scene.js) compete in the same list.
  let effectLights=0;
  if(frame.effectLights){
   const effect=frame.effectLights(lights,frame.clock,frame.order??Infinity);
   for(const u of effect?.unresolved||[])unresolved.add(u);
   if(effect?.cpu)unresolved.add('cpu-light-pass ('+effect.cpu+' effect CPU-path light'+(effect.cpu>1?'s':'')+' not drawn)');
   for(const c of effect?.candidates||[]){candidates.push(c);effectLights++;}
  }
  // The candidates before the per-view selection: the host selects per view from them (native-view-objects.js setSimpleLights).
  this.candidates=candidates;this.budget=budget;this.firstPersonTrackId=firstPersonTrackId;
  const packed=packSimpleLights(candidates,{budget,viewScale:frame.viewScale,eye:frame.eye,firstPersonTrackId},this.data);
  for(const u of packed.unresolved)unresolved.add(u);
  this.count=packed.count;this.keepUnscaled();
  this.status={state:'ready',source:'reconstructed-weapon-lights',firingInputs:frame.shots?.length??0,candidates:candidates.length,hidden:packed.hidden,effectLights,count:packed.count,budget,viewIntensityScale:null,lightingQuality:lightBudget.quality,lights:packed.used.map(l=>({source:l.source,trackId:l.trackId,weaponSlot:l.weaponSlot,weaponTagIndex:l.weaponTagIndex,recordId:l.recordId,priority:l.priority,distanceFade:l.distanceFade,packed:!!l.packed})),unresolved:[...unresolved]};
  return this;
 }
}
