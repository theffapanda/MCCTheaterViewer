// Reference equations, not a viewer fallback. All runtime inputs are required.
// H3EK 2024.01.12.177927.2: VA 1408D5A97-1408D5BF6.
// MCC halo3.dll b209d845...: RVA 28D4CD-28D688.
const f=Math.fround;
const epsilon=f(.0001);
const finite=(v,name)=>{if(!Number.isFinite(v))throw new TypeError('Missing native '+name);return f(v);};
export function nativeBlurConstants({taps,max,scale,falloff,expectedDt},{dt,damageCap,damageEffect,damageFalloff,crosshair}){
 const n=Math.min(20,Math.max(2,Math.trunc(finite(taps,'tap count'))));
 const elapsed=finite(dt,'frame dt'),timing=elapsed>epsilon?f(finite(expectedDt,'expected dt')/elapsed):1;
 const cap=finite(damageCap,'damage cap multiplier'),effect=finite(damageEffect,'damage effect multiplier');
 return {numTaps:n,misc:[n,timing,finite(expectedDt,'expected dt'),f(finite(falloff,'falloff')*finite(damageFalloff,'damage falloff multiplier'))],
  maxAndScale:[f(finite(max?.[0],'max X')*cap),f(finite(max?.[1],'max Y')*cap),f(f(finite(scale?.[0],'scale X')*effect)*timing),f(f(-finite(scale?.[1],'scale Y')*effect)*timing)],
  crosshair:[f(f(2*finite(crosshair?.[0],'crosshair X'))-1),f(1-f(2*finite(crosshair?.[1],'crosshair Y')))]};
}
// H3EK displacement_motion_blur.hlsl, no distortion branch. Coordinates are
// the shader's D3D NDC/UV convention. The sample callback owns native filtering.
// Mask alpha is INHIBITION; it is not ordinary geometry opacity.
export function nativeBlurPixel({screen,previousScreen,uv,constants,sample}){
 const {numTaps,misc,maxAndScale,crosshair}=constants,inv=1/misc[0];
 const falloff=Math.min(1,((screen[0]-crosshair[0])**2+(screen[1]-crosshair[1])**2)*misc[3]);
 const delta=screen.map((x,i)=>Math.max(-maxAndScale[i],Math.min(maxAndScale[i],(x-previousScreen[i])*maxAndScale[i+2]))*inv);
 const center=sample(uv),weight=(1-center[3])*falloff,accum=[0,0,0,0],p=[...uv];
 if(weight>.01)for(let i=0;i<numTaps;i++){p[0]+=delta[0];p[1]+=delta[1];const c=sample([...p]),a=1-c[3];for(let j=0;j<3;j++)accum[j]+=c[j]*a;accum[3]+=a;}
 if(accum[3]>0)for(let j=0;j<3;j++)accum[j]/=accum[3];
 const mix=weight*accum[3]*inv;
 return [...center.slice(0,3).map((c,i)=>c+(accum[i]-c)*mix),0];
}
// H3EK VA 1408B6526-1408B6585 and installed MCC RVA 279C69-279CC6.
// fieldOfViewScale and Cortana scale are engine state, not assumed to be one.
export function nativeFirstPersonFov({verticalFov,fieldOfViewScale,cortanaFovScale}){
 const scale=f(f(.6908)/Math.max(finite(fieldOfViewScale,'field of view scale'),epsilon));
 return f(f(finite(verticalFov,'vertical FOV')*scale)/Math.max(finite(cortanaFovScale,'Cortana FOV scale'),epsilon));
}
