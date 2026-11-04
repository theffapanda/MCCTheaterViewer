// Native 14CDC0 descriptors -> 14FE30 basis, using recorded vectors only.
const f=Math.fround;
export function nativeSurfaceBasis(vector){
 if(!Array.isArray(vector)||vector.length!==3||!vector.every(Number.isFinite))return null;
 const forward=vector.map(f),[x,y,z]=forward,a=forward.map(Math.abs);let up;
 if(a[0]<=a[1]&&a[0]<=a[2])up=[0,z,-y];else if(a[1]<=a[2])up=[-z,0,x];else up=[y,-x,0];
 const length=f(Math.sqrt(f(f(f(up[0]*up[0])+f(up[1]*up[1]))+f(up[2]*up[2]))));if(!(length>0))return null;
 up=up.map(v=>f(v*f(1/length)));
 const left=[f(f(up[1]*z)-f(up[2]*y)),f(f(up[2]*x)-f(up[0]*z)),f(f(up[0]*y)-f(up[1]*x))];
 return [forward,left,up];
}
export function nativeSurfaceDirection(event,location){
 const d=event.direction,n=event.normal;
 if(location==='normal')return n;
 if(location==='forward')return d;
 if(location==='backward')return d?.map(v=>-v);
 // 0x14CDC0 descriptor slots 4/5: string id 0xB7 "gravity" = 0x180768F3C (0,0,-1),
 // 0xBE "up" = 0x180768F9C (0,0,1).
 if(location==='up')return [0,0,1];
 if(location==='gravity')return [0,0,-1];
 if(location==='reflection'&&d&&n){const dot=f(2*f(f(f(d[0]*n[0])+f(d[1]*n[1]))+f(d[2]*n[2]))),vector=d.map((v,i)=>f(f(v)-f(f(n[i])*dot))),length=f(Math.sqrt(f(f(f(vector[0]*vector[0])+f(vector[1]*vector[1]))+f(vector[2]*vector[2]))));return length>.0001?vector.map(v=>f(v*f(1/length))):vector;}
 return null;
}
export function surfaceParticleEvents(events,assets,environmentProfile,sourceEvents,window=null){
 if(assets.surfaces&&assets.surfaces.sourceMapHash!==assets.sourceMapHash)throw Error('Surface route map mismatch');
 const result=[...(events||[])];let unresolved=0,resolved=0;
 for(const event of events||[]){
  if(!(event.flags&4))continue;
  const source=sourceEvents?.get(event.sourceBit),p=source?.payload;
  const matching=source&&source.clock===event.key[0]&&source.order===event.key[1]&&p?.projectileDefinition?.tagIndex===event.projectileTagIndex&&p.flags===event.flags;
  const index=event.materialIndex??(matching?p.materialPlusOne-1:undefined);
  const route=assets.surfaces?.routes[event.projectileTagIndex]?.[index];
  // Wet material substitution is an actual 16B038 query, never a scene guess.
  if(!route||!environmentProfile?.complete||!environmentProfile.allAir){unresolved++;continue;}
  const evidence={...event,normal:event.normal||(matching?p.normal?.direction:null),direction:event.direction||(matching?p.direction?.direction:null)};
  // Many layers share a location descriptor. Validate its exact recorded basis
  // once in this synchronous expansion, without retaining mutable event or
  // authored-definition state between updates.
  const locations=new Map();let supported=true;
  for(const selected of route.effects){
   const definition=assets.surfaces.definitions[selected.tagIndex];if(!definition){supported=false;continue;}
   const layers=definition.layers.filter(layer=>{if(layer.environment==='WaterOnly')return false;let valid=locations.get(layer.location);if(valid===undefined){valid=!!nativeSurfaceBasis(nativeSurfaceDirection(evidence,layer.location));locations.set(layer.location,valid);}if(!valid)supported=false;return valid;});
   if(!layers.length)continue;
   // Keep global route diagnostics above unchanged, but avoid allocating a
   // derived definition/event/closure that the consumer's exact queue-order
   // and lifetime checks would reject. Default callers still receive all rows.
   if(window){const age=(window.clock-event.key[0])/60;if(event.key[0]>window.clock||event.key[0]===window.clock&&event.key[1]>window.order||age<0||age>=definition.lifetime)continue;}
   result.push({...evidence,id:'surface:'+event.sourceBit+':'+event.key.join(':')+':'+selected.slot+':'+selected.tagIndex,surface:true,surfaceMaterialIndex:index,surfaceEffectTagIndex:selected.tagIndex,surfaceEffectSlot:selected.slot,definition:{...definition,layers},sampleBasis:layer=>nativeSurfaceBasis(nativeSurfaceDirection(evidence,layer.location))});
  }
  if(supported)resolved++;else unresolved++;
 }
 return {events:result,resolved,unresolved};
}
