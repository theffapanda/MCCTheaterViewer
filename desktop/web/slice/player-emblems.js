import {recordedAppearance} from './armor.js';
import {MCC_HOST_TARGET_SIZE} from './mcc-emblems.js';

// MCC host path (docs/mcc-player-emblem-trace-2026-10-27.md). halo3.dll
// 180288B68 gives the emblem externs the host's colours with fixed alpha:
// secondary layer on, no foreground or background flip. With a host record
// every sampler of the emblems bitmap binds the host texture (18028827C);
// without one the colours stay 0 and halo3's bitmap keeps the recorded
// foreground/background frames (fields 7/7/3/6/6/6: fg, bg, flags, colours).
export const MCC_EMBLEM_FLAGS=[1,0,0];
const black=[[0,0,0],[0,0,0],[0,0,0]];
// Viewer rule (user, 2026-12-02): an emblem is drawn only when the player's
// MCC record is known. Without one the recorded frames are not the player's
// MCC emblem, so the decal stays hidden.
export const emblemVisible=status=>status==='mcc-host-record';
export function resolveEmblem(track,clock,order,atlas,mcc) {
 return resolveMccEmblemState(track?.playerId,recordedAppearance(track,clock,order)?.fields,atlas,mcc);
}
function resolveMccEmblemState(identifier,fields,atlas,mcc) {
 const entry=mcc?.get(identifier);
 if(entry?.status==='mcc-record')return {status:'mcc-host-record',host:entry,colors:entry.externColors,key:`mcc:${identifier}:${entry.reportModifiedUtc}`};
 const reason=entry?.reason??'mcc-host-data-unavailable';
 if(!atlas)return {status:'emblem-source-unavailable',reason};
 if(!Array.isArray(fields)||fields.length!==6||fields.some(n=>!Number.isInteger(n)||n<0))return {status:'emblem-appearance-unavailable',reason};
 const [foreground,background]=fields;
 if(foreground>=atlas.count||background>=atlas.count)return {status:'emblem-selector-unresolved',reason};
 return {status:'mcc-host-no-record',reason,foreground,background,colors:black,key:`none:${atlas.file}:${foreground}:${background}`};
}

// H3EK player_emblem.fx: green = primary, red = optional secondary, blue =
// background. Inversion changes mask coverage, not texture coordinates.
const emblemDeclarations=`
varying vec2 emblemUv;
uniform sampler2D emblemAtlas;
uniform sampler2D emblemHost;
uniform float emblemHostEnabled;
uniform vec4 emblemGrid;
uniform vec2 emblemIndices;
uniform vec3 emblemColors[3];
uniform vec3 emblemFlags;
vec3 emblemSample(float index){
 if(emblemHostEnabled>.5)return texture2D(emblemHost,clamp(emblemUv,0.,1.)).rgb;
 vec2 cell=vec2(mod(index,emblemGrid.z),floor(index/emblemGrid.z));
 vec2 size=emblemGrid.xy+2.;
 vec2 uv=(cell*size+1.+clamp(emblemUv,0.,1.)*emblemGrid.xy)/(size*emblemGrid.zw);
 return texture2D(emblemAtlas,uv).rgb;
}
`;
export const emblemFragment=`
vec3 emblemFore=emblemSample(emblemIndices.x);
float emblemPrimary=mix(emblemFore.g,1.-emblemFore.g,emblemFlags.y);
float emblemSecondary=mix(emblemFore.r,1.-emblemFore.r,emblemFlags.y)*emblemFlags.x;
vec3 emblemRgb=emblemColors[0]*emblemPrimary*(1.-emblemSecondary)+emblemColors[1]*emblemSecondary;
float emblemAlpha=clamp(emblemPrimary+emblemSecondary,0.,1.);
float emblemBack=emblemSample(emblemIndices.y).b;
emblemBack=mix(emblemBack,1.-emblemBack,emblemFlags.z);
emblemRgb+=emblemColors[2]*emblemBack*(1.-emblemAlpha);
emblemAlpha=clamp(emblemBack+emblemAlpha,0.,1.);
diffuseColor=vec4(emblemRgb/max(emblemAlpha,.001),emblemAlpha);
`;

// PlayerEmblemTarget (140331568): 128x128, no mip chain; halo3 samples it
// through the emblem decal's own sampler.
function mccHostTexture(T,entry) {
 if(entry.texture)return entry.texture;
 const texture=new T.DataTexture(entry.hostTarget,MCC_HOST_TARGET_SIZE,MCC_HOST_TARGET_SIZE,T.RGBAFormat,T.UnsignedByteType);
 texture.colorSpace=T.NoColorSpace;texture.flipY=false;texture.wrapS=texture.wrapT=T.ClampToEdgeWrapping;
 texture.minFilter=texture.magFilter=T.LinearFilter;texture.generateMipmaps=false;texture.needsUpdate=true;
 return entry.texture=texture;
}

export function installPlayerEmblem(material,source,T,atlas,texture) {
 if(!/^(mc_emblem|elite_emblem)$/.test(source.name))return false;
 material.visible=false;
 if(!atlas||!texture)return false;
 material.map=null;material.normalMap=null;material.color.setRGB(1,1,1);
 material.transparent=true;material.depthWrite=false;material.metalness=0;
 material.blending=T.NormalBlending;material.polygonOffset=true;
 material.polygonOffsetFactor=-1;material.polygonOffsetUnits=-1;
 const uniforms={emblemAtlas:{value:texture},emblemHost:{value:null},emblemHostEnabled:{value:0},emblemGrid:{value:new T.Vector4(atlas.width,atlas.height,atlas.columns,atlas.rows)},
  emblemIndices:{value:new T.Vector2()},emblemColors:{value:[new T.Vector3(),new T.Vector3(),new T.Vector3()]},emblemFlags:{value:new T.Vector3()}};
 const previous=material.onBeforeCompile,key=material.customProgramCacheKey;
 material.onBeforeCompile=function(shader,renderer){
  previous.call(this,shader,renderer);Object.assign(shader.uniforms,uniforms);
  shader.vertexShader='varying vec2 emblemUv;\n'+shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\nemblemUv=uv;');
  // Compose after map_fragment so the native object-lighting hook can still
  // replace that chunk and light this albedo with the actor's map probe.
  shader.fragmentShader=emblemDeclarations+shader.fragmentShader.replace('#include <color_fragment>',emblemFragment);
 };
 material.customProgramCacheKey=function(){return key.call(this)+'|player-emblem-v2';};
 material.userData.playerEmblem={uniforms,T};material.needsUpdate=true;return true;
}

export function updatePlayerEmblem(rig,track,clock,order,atlas,mcc) {
 const state=resolveEmblem(track,clock,order,atlas,mcc);
 rig.root.userData.emblemStatus=state.status;
 rig.root.userData.emblemSource=state.host?{xuid:state.host.xuid,report:state.host.report,record:state.host.record}:{reason:state.reason};
 const key=state.key??state.status;
 if(rig.emblemKey===key)return;
 rig.emblemKey=key;
 for(const material of rig.materials){
  const binding=material.userData.playerEmblem;if(!binding)continue;
  material.visible=emblemVisible(state.status);if(!material.visible)continue;
  const u=binding.uniforms,host=state.status==='mcc-host-record';
  u.emblemHostEnabled.value=host?1:0;u.emblemHost.value=host?mccHostTexture(binding.T,state.host):null;
  if(!host)u.emblemIndices.value.set(state.foreground,state.background);
  state.colors.forEach((color,i)=>u.emblemColors.value[i].fromArray(color));
  u.emblemFlags.value.fromArray(MCC_EMBLEM_FLAGS);
 }
}
