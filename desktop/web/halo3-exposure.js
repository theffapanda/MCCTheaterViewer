/* Native H3 camera exposure transition. Source: installed halo3.dll RVA
 * 0x287288 and strength transition 0x286cc8. This consumes a resolved meter
 * result/history; it does not invent GPU readback timing or camera overrides. */
(function(root){
 'use strict';const f=Math.fround,clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
 function finite(values){if(!values.every(Number.isFinite))throw Error('Finite native exposure inputs required');}
 // Exposure-related writes of native 0x288014/0x287088. Preserve members
 // that these routines do not reset (including prior stops/history index).
 // A seek must not invoke this without evidence of a native reset boundary.
 function resetCamera(view,state){
  const strengthField=(flags,strength,maximumChange,blendSpeed)=>({flags,strength:f(strength),maximumChange:f(maximumChange),blendSpeed:f(blendSpeed)});
  view.fields={...view.fields,exposure:strengthField(7,0,.05,.05),autoExposureSensitivity:{flags:1,value:0},autoExposureAntiBloom:{flags:1,value:1},bloomPoint:strengthField(1,1.5,.1,.15),inherentBloom:strengthField(1,.06,.01,.15),bloomIntensity:strengthField(1,1,.05,.25),selfIllumPreferred:strengthField(1,0,.05,.2),selfIllumScale:strengthField(1,1,.05,.1)};
  view.exposureRange=[-6,6];view.autoBrightnessDelay=f(.5);
  Object.assign(state,{stops:0,history:new Array(60).fill(0),readbackCount:0,readbackIndex:0,autoExposureSensitivity:0,autoExposureAntiBloom:1,bloomPoint:f(1.5),inherentBloom:f(.06),bloomIntensity:1});
  for(const field of ['highlightBloomTint','inherentBloomTint','lightingBloomTint']){view.fields[field]={flags:1,color:[1,1,1]};state[field]=[1,1,1];}
  return {view,state};
 }
 function validateMeterQueue(state){
  if(state.meterResources?.length!==3||!state.meterResources.every(Number.isInteger)||!Number.isInteger(state.readbackIndex)||state.readbackIndex<0||state.readbackIndex>2||!Number.isInteger(state.readbackCount)||state.readbackCount<0||state.readbackCount>3)throw Error('Native three-slot meter queue required');
 }
 function enqueueMeter(state,resource){
  validateMeterQueue(state);if(!Number.isInteger(resource)||resource< -1||resource>2147483647)throw Error('Native meter resource ID required');
  state.meterResources[state.readbackIndex]=resource;state.readbackIndex=(state.readbackIndex+1)%3;state.readbackCount=Math.min(3,state.readbackCount+1);return state;
 }
 function meterRequest(state){validateMeterQueue(state);const id=state.meterResources[state.readbackIndex];return state.readbackCount<3||id===-1?null:id;}
 function step(state,p){
  finite([state.previousStops,state.stops,p.strength,p.autoBrightness,p.minimum,p.maximum,p.blendSpeed,p.delay,p.tickRate,p.meterLog]);
  if(state.history?.length!==60||!Array.from(state.history).every(Number.isFinite)||!Number.isInteger(state.writeIndex)||state.writeIndex<0||state.writeIndex>=60||!Number.isInteger(p.tickRate)||p.tickRate<30||p.tickRate>32767||p.minimum>p.maximum)throw Error('Invalid native exposure history or tick inputs');
  const current=f(state.stops),enabled=(p.scriptFlags&2)===0;
  let target=(p.flags&4)?f(f(p.autoBrightness)+f(state.previousStops)):f(p.strength);
  if(p.flags&4)target=f(target-f(p.meterLog));target=Math.min(f(p.maximum),Math.max(f(p.minimum),target));
  state.previousStops=current;
  if(enabled){state.history[state.writeIndex]=target;state.writeIndex=(state.writeIndex+1)%60;}
  if(enabled&&(p.scriptFlags&1)){state.stops=f(current*.1+target*.9);return state;}
  const count=clamp(Math.trunc(f(f(p.tickRate)*f(p.delay))),1,60);
  let permitted=false;
  if(target>current){let low=Infinity;for(let i=0;i<count;i++)low=Math.min(low,state.history[(state.writeIndex-count+i+60)%60]);permitted=low>current;}
  else if(target<current){let high=-Infinity;for(let i=0;i<count;i++)high=Math.max(high,state.history[(state.writeIndex-count+i+60)%60]);permitted=high<current;}
  if(enabled&&!p.debugLock&&permitted){const speed=clamp(f(f(p.blendSpeed)/Math.trunc(p.tickRate/30)),0,1),amount=Math.min(f(Math.abs(f(current-target))*f(.05)),speed);state.stops=f(f(f(1-amount)*current)+f(amount*target));}
  return state;
 }
 function strength(previous,target,p){
  finite([previous,target,p.blendSpeed,p.maximumChange,p.tickRate]);if(!Number.isInteger(p.tickRate)||p.tickRate<30)throw Error('Native simulation tick rate required');
  previous=f(previous);target=f(target);const amount=clamp(f(f(p.blendSpeed)/Math.trunc(p.tickRate/30)),0,1);
  let value=f((1-amount)*previous+f(amount*target)),limit=f(p.maximumChange);
  if(limit>=0){if(p.flags&2)limit=f(limit*Math.abs(previous));const delta=f(value-previous);if(Math.abs(delta)>limit)value=f(previous+clamp(delta,-limit,limit));}return value;
 }
 // Caller provides the native priority order: view, cluster, scenario, globals.
 // Native render-view setup 0x2847a8..0x2848d1 resolves the cluster's BSP
 // palette before field inheritance. The scenario palette is not this source.
 function resolveLayers(authored,spatial,location,view){
  if(authored?.schema!=='mcc-camera-fx-audit/v1'||spatial?.schema!=='mcc-lighting-spatial/v1'||!view?.fields)throw Error('Native camera effects and view tag required');
  const bsp=spatial.bsps.find(b=>b.index===location.bsp),cluster=bsp?.clusters[location.cluster];
  if(!cluster)throw Error('Resolved native camera BSP/cluster required');
  const paletteEntries=authored.bsps.find(b=>b.tag===bsp.tag)?.palette;
  if(!paletteEntries)throw Error('Native camera BSP palette missing');
  const index=cluster.cameraFx;
  if(!Number.isInteger(index))throw Error('Native camera palette index missing');
  const entry=index===-1||index===255?null:paletteEntries[index];
  if(entry===undefined)throw Error('Native camera palette index out of bounds');
  const resolve=reference=>{if(!reference?.valid)return null;const tag=authored.tags.find(t=>t.id===reference.id);if(!tag)throw Error('Native camera effect tag missing');return tag;};
  const layers=[view,resolve(entry?.reference),resolve(authored.scenarioDefault),resolve(authored.globalDefault)];
  const palette=entry?{flags:entry.Flags,exposure:entry.Exposure,minimum:entry.Min,maximum:entry.Max,inherent:entry.Inherent,intensity:entry.Intensity}:null;
  return {layers,palette};
 }
 // Flags bit zero requests the next available layer, independently per field.
 function selectTag(layers,field){
  if(layers.length!==4||!layers[0]?.fields?.[field])throw Error('Four native camera-effect layers required');
  let chosen=layers[0];for(let i=1;i<4;i++){if(!(chosen.fields[field].flags&1))return chosen;if(layers[i]){if(!layers[i].fields?.[field])throw Error('Camera-effect field missing');chosen=layers[i];}}return chosen;
 }
 // Native camera update RVA 0x2877ec..0x2879df. Palette overrides apply
 // only when the exposure field did not resolve to the per-view tag.
 function updateCamera(state,layers,palette,inputs){
  // 287808..287814 stores the sixth argument at camera +0x284.
  // Render-only submissions must retain this value from the last update.
  finite([inputs.additionalStops]);state.additionalStops=f(inputs.additionalStops);
  const tag=selectTag(layers,'exposure'),e=tag.fields.exposure;
  let flags=e.flags,target=e.strength,autoBrightness=tag.autoBrightness;
  let [minimum,maximum]=tag.exposureRange;
  const overridden=palette&&tag!==layers[0],pf=palette?.flags||0;
  if(overridden){
   if(pf&1){target=palette.exposure;flags&=~4;}
   // Both override paths read native palette +0x18, including auto mode.
   if(pf&2){autoBrightness=palette.exposure;flags|=4;}
   if(pf&4){minimum=palette.minimum;maximum=palette.maximum;}
  }
  step(state,{...inputs,flags,strength:target,autoBrightness,minimum,maximum,blendSpeed:e.blendSpeed,delay:tag.autoBrightnessDelay});
  for(const field of ['autoExposureSensitivity','autoExposureAntiBloom'])state[field]=f(selectTag(layers,field).fields[field].value);
  for(const field of ['bloomPoint','inherentBloom','bloomIntensity']){
   const settings=selectTag(layers,field).fields[field];let target=settings.strength;
   if(overridden&&(pf&8)&&field!=='bloomPoint')target=field==='inherentBloom'?palette.inherent:palette.intensity;
   state[field]=strength(state[field],target,{...settings,tickRate:inputs.tickRate});
  }
  return state;
 }
 function updateSelfIllumination(state,layers,p){
  finite([state.stops,state.selfIllumPreferred,state.selfIllumScale,p.scriptMix,p.scriptStops,p.scriptOffset]);
  for(const field of ['selfIllumPreferred','selfIllumScale']){
   const settings=selectTag(layers,field).fields[field];state[field]=strength(state[field],settings.strength,{...settings,tickRate:p.tickRate});
  }
  const stops=f(f(f(f(1-f(p.scriptMix))*f(state.stops))+f(f(p.scriptMix)*f(p.scriptStops)))+f(p.scriptOffset));
  state.selfIlluminationStops=f(f(f(stops-state.selfIllumPreferred)*state.selfIllumScale)+state.selfIllumPreferred);
  return state;
 }
 // Native render-view factors, RVA 0x2848d6..0x2849e1. All inputs must
 // come from resolved camera/script/display state, never capture constants.
 function frameFactors(p){
  finite([p.stops,p.selfIlluminationStops,p.scriptMix,p.scriptStops,p.scriptOffset,p.scriptGain,p.brightnessStops,p.additionalStops,p.globalGain]);
  const stops=f(f(f(f(1-f(p.scriptMix))*f(p.stops))+f(f(p.scriptMix)*f(p.scriptStops)))+f(p.scriptOffset));
  const alternateExposure=f(Math.pow(2,f(f(p.selfIlluminationStops)-stops)));
  const exposure=f(f(f(Math.pow(2,f(f(stops+f(p.brightnessStops))+f(p.additionalStops))))*f(p.globalGain))/f(1.4938015937805176));
  return {exposure,alternateExposure,selfIlluminationFactor:f(alternateExposure*f(p.scriptGain))};
 }
 // Native 0x287aa9..0x287c67 uses a float32 target product followed by
 // double-precision accumulation, independent of simulation tick rate.
 function updateBloomColors(state,layers){
  for(const field of ['highlightBloomTint','inherentBloomTint','lightingBloomTint']){
   const target=selectTag(layers,field).fields[field].color,previous=state[field];
   if(target?.length!==3||previous?.length!==3)throw Error('Native bloom RGB state required');finite([...target,...previous]);
   state[field]=previous.map((v,i)=>f(f(f(target[i])*f(.05))+f(v)*(1-f(.05))));
  }return state;
 }
 // CPU parameter producers 0x29c207 and 0x29b421. This does not choose a
 // camera state, enable bloom or infer debug/display global settings.
 function bloomParameters(state,p){
  finite([state.stops,state.autoExposureAntiBloom,state.bloomPoint,state.inherentBloom,state.bloomIntensity,p.scriptMix,p.scriptStops,p.scriptOffset,p.brightnessStops,p.additionalStops,p.globalGain,p.scaleOverride]);
  if(typeof p.scaleOverrideEnabled!=='boolean')throw Error('Resolved bloom override flag required');
  const stops=f(f(f(f(1-f(p.scriptMix))*f(state.stops))+f(f(p.scriptMix)*f(p.scriptStops)))+f(p.scriptOffset));
  const ev=f(f(stops+f(p.brightnessStops))+f(p.additionalStops));
  const thresholdScale=f(Math.max(f(Math.pow(2,f(ev*f(state.autoExposureAntiBloom)))),1)*f(f(p.globalGain)/f(1.4938015937805176)));
  const intensity=f(state.bloomIntensity),effective=f(intensity*(p.scaleOverrideEnabled&&p.scaleOverride>=0?f(p.scaleOverride):1));
  const tint=(field,amount)=>{const c=state[field];if(c?.length!==3)throw Error('Native bloom RGB state required');finite(c);return [...c.map(v=>f(f(v)*amount)),1];};
  return {threshold:f(thresholdScale*f(state.bloomPoint)),floor:f(state.inherentBloom),highlightScale:tint('highlightBloomTint',intensity),inherentScale:tint('inherentBloomTint',effective),lightingScale:tint('lightingBloomTint',effective)};
 }
 const api={step,strength,selectTag,resolveLayers,resetCamera,enqueueMeter,meterRequest,updateCamera,updateSelfIllumination,frameFactors,updateBloomColors,bloomParameters};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3Exposure=api;
})(typeof globalThis!=='undefined'?globalThis:this);
