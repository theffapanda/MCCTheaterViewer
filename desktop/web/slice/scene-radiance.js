// Frame exposure and paired outputs shared by ordinary materials and batches.
// Registration does not certify the material's source shader or lighting inputs.
const bindings=new WeakMap();
export function sourceRadiance(material,exposure='emissive'){material.userData.sceneRadiance={exposure};return material;}
export function installSceneRadiance(material,contract=material.userData.sceneRadiance){
 // Three clones userData as JSON, but does not clone onBeforeCompile. A
 // copied registration must never certify a new material's GPU program.
 const known=bindings.get(material);if(known)return known;
 const exposure=contract?.exposure??(material.userData.nativeDisplay||material.userData.nativeParticleSource||material.userData.nativeContrailSource?'emissive':'surface');
 // 'multiplicative': the output is a blend factor on the destination (multiply decals), not
 // radiance. It is neither exposed nor range-scaled, and both targets get the same factor.
 if(!['surface','emissive','already-exposed','multiplicative'].includes(exposure)||material.isRawShaderMaterial||material.glslVersion)throw Error('Unsupported scene radiance contract: '+material.type);
 if(material.isShaderMaterial&&!contract)throw Error('Custom material has no scene radiance contract');
 // before/key are read from the entry: installBeneathSceneRadiance can add a hook underneath.
 const entry={before:material.onBeforeCompile,key:material.customProgramCacheKey};
 const uniforms={nativeWorldEnabled:{value:false},nativeWorldExposure:{value:1},nativeWorldCompensation:{value:1},nativeWorldRange:{value:128}};
 const compile=function(shader,renderer){
  entry.before.call(this,shader,renderer);Object.assign(shader.uniforms,uniforms);
  for(const chunk of ['tonemapping_fragment','colorspace_fragment','dithering_fragment'])shader.fragmentShader=shader.fragmentShader.replace('#include <'+chunk+'>','if(!nativeWorldEnabled){\n#include <'+chunk+'>\n}');
  if(exposure==='surface')shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\nif(nativeWorldEnabled)totalEmissiveRadiance*=nativeWorldCompensation;');
  if(!/void\s+main\s*\(\s*\)/.test(shader.fragmentShader))throw Error('Scene radiance material main missing');
  shader.fragmentShader='uniform bool nativeWorldEnabled;uniform float nativeWorldExposure,nativeWorldCompensation,nativeWorldRange;layout(location=1) out highp vec4 nativeWorldHdr;\n'+shader.fragmentShader.replace(/void\s+main\s*\(\s*\)/,'void nativeWorldMain()')+'\nvoid main(){nativeWorldMain();'+(exposure==='multiplicative'?'nativeWorldHdr=gl_FragColor;}':'if(nativeWorldEnabled){'+(exposure==='emissive'?'gl_FragColor.rgb*=nativeWorldCompensation;':'')+'gl_FragColor.rgb=max(gl_FragColor.rgb*nativeWorldExposure,vec3(0.));nativeWorldHdr=vec4(gl_FragColor.rgb/nativeWorldRange,gl_FragColor.a);}else{nativeWorldHdr=vec4(0.);}}');
 };
 const keyFunction=function(){return entry.key.call(this)+'|scene-radiance-v2:'+exposure;};
 material.onBeforeCompile=compile;material.customProgramCacheKey=keyFunction;material.needsUpdate=true;
 Object.assign(entry,{compile,keyFunction,uniforms,exposure});bindings.set(material,entry);material.userData.sceneRadianceBinding=entry;return entry;
}
// Scene radiance is the outermost hook of a registered material. A hook added
// after registration goes underneath it, so the composed shader and program
// key are those of the same hooks installed before registration. Reversed,
// the same lines in another order are another program: a cold compile and a
// held frame when a body first appears mid-playback (gap #121).
export function installBeneathSceneRadiance(material,install){
 const e=bindings.get(material);
 if(!e||material.onBeforeCompile!==e.compile||globalThis.window?.HaloPrototype?.canonicalMaterialHooks===false)return install();
 material.onBeforeCompile=e.before;material.customProgramCacheKey=e.key;
 try{return install();}
 finally{
  const changed=material.onBeforeCompile!==e.before||material.customProgramCacheKey!==e.key;
  e.before=material.onBeforeCompile;e.key=material.customProgramCacheKey;material.onBeforeCompile=e.compile;material.customProgramCacheKey=e.keyFunction;
  if(changed)material.needsUpdate=true;
 }
}
export function setSceneRadiance(material,profile,enabled=true){
 const e=bindings.get(material);if(!e)return;e.uniforms.nativeWorldEnabled.value=enabled;
 if(enabled){e.uniforms.nativeWorldExposure.value=e.exposure==='already-exposed'?1:profile.exposure;e.uniforms.nativeWorldCompensation.value=profile.alternateExposure;e.uniforms.nativeWorldRange.value=profile.bloom.hdrScale;if(material.userData.nativeEmissionCompensation)material.userData.nativeEmissionCompensation.value=profile.alternateExposure;}
}
export function releaseSceneRadiance(material){
 const e=bindings.get(material);if(!e)return;
 if(material.onBeforeCompile===e.compile){material.onBeforeCompile=e.before;material.customProgramCacheKey=e.key;material.needsUpdate=true;}
 bindings.delete(material);delete material.userData.sceneRadianceBinding;
}
