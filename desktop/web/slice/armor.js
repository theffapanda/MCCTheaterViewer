// Recorded multiplayer team enum. Unknown armor stays neutral, never slot-colored.
const teamColors = [0xf76c74,0x70adff,0x75d995,0xf4da6f,0xc890ed,0xf9a560,0xb58e6f,0xc0c8d3];
// H3EK albedo_fx.hlsl_include: calc_albedo_two_change_color_ps. Used when object
// probes are disabled. Every Elite shader material gets the hook; its inputs are
// shared per shader and filled by EliteSourceAlbedo (elite-source-albedo.js) from
// the loaded map's prepared scene when that map binds the shader as
// two_change_color. Until then, or for other permutations, the Three map draws.
export const eliteShaderPrefix='objects\\characters\\elite\\shaders\\';
const eliteSources=new Map();
export function eliteSourceUniforms(shader,T) {
 let uniforms=eliteSources.get(shader);
 if(!uniforms){
  uniforms={eliteActive:{value:false},eliteBaseMap:{value:null},eliteDetailMap:{value:null},eliteChangeMap:{value:null},
   eliteBaseTransform:{value:new T.Vector4(1,1,0,0)},eliteDetailTransform:{value:new T.Vector4(1,1,0,0)},eliteChangeTransform:{value:new T.Vector4(1,1,0,0)},
   eliteBaseGamma:{value:1},eliteDetailGamma:{value:1},eliteChangeGamma:{value:1}};
  eliteSources.set(shader,uniforms);
 }
 return uniforms;
}
export function resetEliteSources() {
 for(const uniforms of eliteSources.values()){uniforms.eliteActive.value=false;uniforms.eliteBaseMap.value=uniforms.eliteDetailMap.value=uniforms.eliteChangeMap.value=null;}
}
export function installEliteAlbedo(material,source,T) {
 const shader=source?.nativeShader?.path;
 if(typeof source?.name!=='string'||shader!==eliteShaderPrefix+source.name)return false;
 const colors=[new T.Vector3(1,1,1),new T.Vector3(1,1,1)];
 const uniforms={...eliteSourceUniforms(shader,T),eliteColors:{value:colors}};
 const previous=material.onBeforeCompile;
 material.onBeforeCompile=function(shader,renderer){
  previous.call(this,shader,renderer);
  Object.assign(shader.uniforms,uniforms);
  shader.vertexShader='varying vec2 eliteUv;\n'+shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\neliteUv=uv;');
  shader.fragmentShader=`varying vec2 eliteUv;
uniform bool eliteActive;
uniform sampler2D eliteBaseMap,eliteDetailMap,eliteChangeMap;
uniform vec4 eliteBaseTransform,eliteDetailTransform,eliteChangeTransform;
uniform float eliteBaseGamma,eliteDetailGamma,eliteChangeGamma;
uniform vec3 eliteColors[2];\n`+shader.fragmentShader.replace('#include <map_fragment>',`if(eliteActive){
vec4 eliteBase=texture(eliteBaseMap,eliteUv*eliteBaseTransform.xy+eliteBaseTransform.zw);
vec4 eliteDetail=texture(eliteDetailMap,eliteUv*eliteDetailTransform.xy+eliteDetailTransform.zw);
vec4 eliteMask=texture(eliteChangeMap,eliteUv*eliteChangeTransform.xy+eliteChangeTransform.zw);
eliteBase.rgb=pow(max(eliteBase.rgb,vec3(0.)),vec3(eliteBaseGamma));
eliteDetail.rgb=pow(max(eliteDetail.rgb,vec3(0.)),vec3(eliteDetailGamma));
eliteMask.rgb=pow(max(eliteMask.rgb,vec3(0.)),vec3(eliteChangeGamma));
diffuseColor=vec4(eliteBase.rgb*eliteDetail.rgb*4.59479*
  mix(vec3(1.),eliteColors[0],eliteMask.r)*mix(vec3(1.),eliteColors[1],eliteMask.g),
  eliteBase.a*eliteDetail.a);
}else{
#include <map_fragment>
}`);
 };
 material.userData.nativeEliteAlbedo={shader,sourceTagId:source.sourceTagId,colors,uniforms};
 material.needsUpdate=true;
 return true;
}
// teamsEnabled is the recorded variant's team flag (replay.gameVariant). A
// free-for-all unit still carries a team index (one per player), so the index
// alone never selects a team colour. Unknown (null/undefined) keeps the index.
export function armorColor(track,teamsEnabled=null) {
 return teamsEnabled!==false&&Number.isInteger(track?.team) ? teamColors[track.team] ?? 0xc0c8d3 : 0xc0c8d3;
}
export function recordedAppearance(track,clock=Infinity,order=Infinity) {
 const states=track?.appearance;
 if(!Array.isArray(states))return null;
 for(let i=states.length-1;i>=0;i--){
  const state=states[i],key=state.key;
  if(Array.isArray(key)&&(key[0]<clock||key[0]===clock&&key[1]<=order))return state;
 }
 return null;
}
export function resolveRecordedAppearance(track,clock=Infinity,order=Infinity,profile=null,teamsEnabled=null) {
 const appearance=recordedAppearance(track,clock,order);
 if(!appearance)return {appearance:null,status:'appearance-unavailable',colors:null,regions:null};
 if(profile?.schema!=='halo3-armor-customization/v1')return {appearance,status:'source-customization-unavailable',colors:null,regions:null};
 const character=profile.characters?.[appearance.model],offset=appearance.model===0?0:8;
 if(!character||character.regions?.length!==8||appearance.armor?.length!==16||appearance.channels?.length!==3)
  return {appearance,status:'appearance-layout-unresolved',colors:null,regions:null};
 const regions=character.regions.map((region,i)=>({name:region.name,selector:appearance.armor[offset+i],selection:region.permutations?.[appearance.armor[offset+i]]??null}));
 // The recorded selectors are wire values, palette index + 1: the encoder
 // 18003DCB8 writes each signed appearance byte after `inc edx` (DD1B, DD56,
 // DD8F) in six bits, so 0 is "none" (-1). 18000D05C then indexes the palette
 // with the 0-based byte and uses white (180768CF4) when it is negative or
 // past the palette count. Armor selectors are written without the increment.
 const playerColors=appearance.channels.map(wire=>profile.playerColors?profile.playerColors[wire-1]??[1,1,1]:null);
 // halo3.dll b209d845, 18000D05C: resolve the three player palette
 // selectors, then (D1BD..D1F7) replace BOTH primary and secondary for a
 // team. The fourth channel is player palette entry zero (D184..D1B9).
 // The team argument is -1 (D1BD skips the replacement) unless the callers'
 // teams predicate 1800D2B34 holds (game engine flags & 8): E289F, E76B7 and
 // 2028A5 pass player +0xF0 only then. Free-for-all players have distinct
 // team indices and keep their own recorded colours.
 const teamColor=teamsEnabled!==false&&Number.isInteger(track?.team)?profile.teamColors?.[track.team]??null:null;
 const colors=[teamColor??playerColors[0],teamColor??playerColors[1],playerColors[2]];
 const quaternaryColor=profile.playerColors?.[0]??[1,1,1];
 const status=regions.some(region=>!region.selection)?'armor-selector-unresolved':colors.some(color=>!color)?'color-selector-unresolved':'mapped-customization';
 return {appearance,status,colors:colors[0]?colors.map(color=>color??[1,1,1]):null,quaternaryColor,regions,colorPolicy:teamColor?'authored-team-primary-and-secondary':'recorded-player-colors'};
}
export function tintArmor(rig,track,clock=Infinity,order=Infinity,profile=null,teamsEnabled=null) {
 const resolved=resolveRecordedAppearance(track,clock,order,profile,teamsEnabled),appearance=resolved.appearance;
 rig.root.userData.nativeAppearance=appearance;
 rig.root.userData.nativeArmorRegions=resolved.regions;
 rig.root.userData.appearanceCoverage=resolved.status;
 rig.root.userData.nativeColorPolicy=resolved.colorPolicy??null;
 const color=armorColor(track,teamsEnabled);
 const primary=resolved.colors?.[0]??null,colorKey=primary?`${profile.sourceMapHash}:${track?.team??'ffa'}:${resolved.colors.flat().join(',')}:${resolved.quaternaryColor.join(',')}`:color;
 if(rig.armorColor===colorKey)return;
 for(const material of rig.materials){const colors=material.userData.nativeEliteAlbedo?.colors;if(colors){colors[0].fromArray(resolved.colors?.[0]??[1,1,1]);colors[1].fromArray(resolved.colors?.[1]??[1,1,1]);}}
 rig.data.materials.forEach((material,i)=>{
  if(/^(mp_masterchief|efp_mp_arms_metal|mp_elite_armor|mp_elite_arm_armor)$/.test(material.name)){
   if(primary)rig.materials[i].color.setRGB(...primary);else rig.materials[i].color.setHex(color);
  }
 });
 const fallback=rig.materials.find(m=>/^(mp_masterchief|efp_mp_arms_metal|mp_elite_armor|mp_elite_arm_armor)$/.test(m.userData.nativeMaterial?.name||''))?.color;
 rig.root.userData.nativeChangeColors=resolved.colors?[...resolved.colors,resolved.quaternaryColor]:fallback?[[fallback.r,fallback.g,fallback.b],[1,1,1],[1,1,1],[1,1,1]]:null;
 rig.armorColor=colorKey;
}
