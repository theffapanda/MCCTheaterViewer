import * as T from './three.module.js';
import {registerLightingSubject} from './lighting-subject-registry.js';
import {sourceRadiance} from './scene-radiance.js';
import './native-particle-functions.js';
import {clothDefinition,NativeCloth,NativeClothWind} from './native-cloth.js';
const base=new URL('./assets/objectives/',import.meta.url),loader=new T.TextureLoader();
function unpack(s,Type){const raw=atob(s),bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));return new Type(bytes.buffer);}
async function json(file){const r=await fetch(new URL(file,base));if(!r.ok)throw Error('Objective asset '+file+': '+r.status);return r.json();}
let assets;
async function load(){
 if(!assets)assets=(async()=>{
  const index=await json('index.json'),textures=new Map();
  await globalThis.HaloNativeFunctions.loadPeriodicTable(new URL('../native-periodic-functions.json',base).href);
  await Promise.all(Object.keys(index.files).filter(f=>f.endsWith('.png')).map(async file=>{const tex=await loader.loadAsync(new URL(file,base).href);tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.colorSpace=T.NoColorSpace;textures.set(file,tex);}));
  const models=Object.fromEntries(await Promise.all(Object.entries(index.models).map(async([kind,entry])=>[kind,await json(entry.file)])));
  return {index,textures,models};
 })();
 return assets;
}
// Team/player palettes of the loaded map (mp-palette.json, extractor MultiplayerPaletteAssets.cs:
// mulg universal TeamColors and globals PlayerColors).
function validPalette(palette,mapHash){
 const rgb=list=>Array.isArray(list)&&list.every(c=>Array.isArray(c)&&c.length===3&&c.every(Number.isFinite));
 return palette?.schema==='halo3-mp-palette/v1'&&palette.sourceMapHash===mapHash&&rgb(palette.teamColors)&&rgb(palette.playerColors)?palette:null;
}
function texture(a,file,color=false){const t=a.textures.get(file)?.clone();if(t){t.needsUpdate=true;t.colorSpace=color?T.SRGBColorSpace:T.NoColorSpace;}return t;}
function model(a,kind,lit=false){
 const d=a.models[kind],root=new T.Group();
 // In the 3D scene the item is a world object like a dropped weapon
 // (ground-weapons.js worldModel): the same extracted render model, exporter
 // (D3D) texture coordinates, and the map's own material for that model tag
 // bound by native object lighting. The 2D canvas has no lights and stays unlit.
 const mapped=(file,color,tiling)=>{const t=texture(a,file,color);if(t){t.flipY=false;if(tiling)t.repeat.fromArray(tiling);}return t;};
 const materials=d.materials.map((m,index)=>{
  if(!lit)return new T.MeshBasicMaterial({map:texture(a,m.baseMap?.file||m.texture,true),side:T.DoubleSide});
  const material=new T.MeshStandardMaterial({map:mapped(m.baseMap?.file||m.texture,true,m.baseMap?.tiling),normalMap:mapped(m.normalMap?.file,false,m.normalMap?.tiling),side:T.DoubleSide,roughness:.65,metalness:.35});
  material.userData.nativeMaterial={model:d.tag,index,name:m.name};return material;
 });
 const bones=d.bones.map(b=>new T.Matrix4().compose(new T.Vector3().fromArray(b.position),new T.Quaternion().fromArray(b.rotation),new T.Vector3().fromArray(b.scale)));
 d.bones.forEach((b,i)=>{if(b.parent>=0)bones[i].premultiply(bones[b.parent]);});
 for(const m of d.meshes){
  // Exported vertices are in model bind space. Rest-pose skinning cancels
  // bone transforms against their inverse bind matrices; applying them again
  // would rotate the skull and offset the pole twice.
  const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(unpack(m.positions,Float32Array),3));g.setAttribute('uv',new T.BufferAttribute(unpack(m.uvs,Float32Array),2));g.setIndex(new T.BufferAttribute(unpack(m.indices,Uint32Array),1));
  if(lit){if(m.normals)g.setAttribute('normal',new T.BufferAttribute(unpack(m.normals,Float32Array),3));else g.computeVertexNormals();g.userData.nativeSourceMeshes=[{tag:d.tag,region:m.region,permutation:m.permutation,offset:0,count:g.getAttribute('position').count}];}
  m.groups.forEach(s=>g.addGroup(s.start,s.count,Math.max(0,s.material)));root.add(new T.Mesh(g,materials));
 }
 return root;
}
// The flag's cloth (H3EK objects\weapons\multiplayer\flag\flag.cloth): an 8x8
// grid, 0.035 x 0.065 spacing, pinned to the pole's three flag_attach markers
// and, at its last vertex, to flag_attach01; verlet, 5 iterations, weight 0.5,
// drag 0.01, wind_scale 0.15, wind_flappiness_scale 0.25, longest_rod 2. The
// game simulates it in world space (native-cloth.js) and draws both faces.
// Shader flag_cloth_new (shaders\shader options 3,2,1,1,2,2,0,0,2,0):
//  albedo two_change_color: base * detail * 4.59479 * mix(1,primary,cc.r) *
//   mix(1,secondary,cc.g) (same form as native-object-lighting.js; cc.g is 0
//   in flag_test_cc, so only the primary colour shows);
//  alpha_test simple: alpha_test_map alpha against 0.5;
//  specular_mask from diffuse: flag_test's alpha is a specular mask, never
//   opacity. Lighting (cook_torrance), bump and parallax are not reproduced.
export function flagCloth(a){
 const d=a.models.flag,shader=a.index.shaders.find(s=>s.tag.endsWith('flag_cloth_new')),map=usage=>shader.maps.find(m=>m?.usage===usage)?.file,constant=n=>shader.constants[shader.arguments.indexOf(n)];
 const bones=d.bones.map(b=>new T.Matrix4().compose(new T.Vector3().fromArray(b.position),new T.Quaternion().fromArray(b.rotation),new T.Vector3().fromArray(b.scale)));
 d.bones.forEach((b,i)=>{if(b.parent>=0)bones[i].premultiply(bones[b.parent]);});
 const c=a.index.cloth,local=name=>(d.markers.find(m=>m.name===name)?.instances||[]).map(i=>new T.Vector3().fromArray(i.position).applyMatrix4(bones[i.bone]));
 const definition=a.flagClothDefinition??=clothDefinition({columns:c.columns,rows:c.rows,spacingX:c.spacingX,spacingY:c.spacingY,longestRod:c.longestRod??2});
 const sim=new NativeCloth(definition,{iterations:c.iterations??5,weight:c.weight??.5,drag:c.drag??.01,windScale:c.windScale??.15,flappiness:c.flappiness??.25});
 const g=new T.BufferGeometry(),uv=new Float32Array(definition.count*2);
 // Tag texture coordinates use the D3D origin; these textures load flipped.
 for(let i=0;i<definition.count;i++){uv[i*2]=definition.uvs[i*2];uv[i*2+1]=1-definition.uvs[i*2+1];}
 g.setAttribute('position',new T.BufferAttribute(sim.positions,3).setUsage(T.DynamicDrawUsage));g.setAttribute('normal',new T.BufferAttribute(sim.normals,3).setUsage(T.DynamicDrawUsage));
 g.setAttribute('uv',new T.BufferAttribute(uv,2));g.setIndex(new T.BufferAttribute(definition.indices,1));
 const mat=new T.MeshBasicMaterial({map:texture(a,map('base_map'),true),alphaMap:texture(a,map('alpha_test_map')),alphaTest:.5,side:T.DoubleSide});
 const uniforms={flagDetailMap:{value:texture(a,map('detail_map'),true)},flagChangeMap:{value:texture(a,map('change_color_map'))},flagDetailTransform:{value:new T.Vector4(...constant('detail_map'))},flagPrimary:{value:new T.Color(1,1,1)}};
 mat.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,uniforms);
  shader.fragmentShader='uniform sampler2D flagDetailMap,flagChangeMap;uniform vec4 flagDetailTransform;uniform vec3 flagPrimary;\n'+shader.fragmentShader
   .replace('#include <map_fragment>','#ifdef USE_MAP\n diffuseColor.rgb*=texture2D(map,vMapUv).rgb*texture2D(flagDetailMap,vMapUv*flagDetailTransform.xy+flagDetailTransform.zw).rgb*4.59479*mix(vec3(1.),flagPrimary,texture2D(flagChangeMap,vMapUv).r);\n#endif')
   // flag_test_alpha stores its mask in alpha; RGB is zero.
   .replace('#include <alphamap_fragment>','#ifdef USE_ALPHAMAP\n diffuseColor.a*=texture2D(alphaMap,vAlphaMapUv).a;\n#endif');
 };
 mat.customProgramCacheKey=()=> 'halo3-flag-cloth/v2';
 mat.userData.flagPrimary=uniforms.flagPrimary.value;mat.userData.flagTextures=[uniforms.flagDetailMap.value,uniforms.flagChangeMap.value];
 mat.userData.alphaMask={channel:'alpha',source:map('alpha_test_map'),shaderTag:shader.tag};
 // Native view: the host cannot run this patched program, so the same albedo goes as object-albedo uniforms for its source-albedo
 // path (native-view-objects.js materialRecord; NativeRenderer objectAlbedo: base * detail * 4.59479 * lerp(1, c0, cc.r) *
 // lerp(1, c1, cc.g), c1 white) with the alpha_test_map clip. The host stores these images top-down and the cloth's v is
 // mirrored for three's flipped upload, so every transform mirrors v back: tag v = 1 - v', hence detail v * sy + oy =
 // -sy * v' + (sy + oy). The albedo alpha (flag_test's specular mask) is not an opacity: no alpha test on it.
 {const dt=constant('detail_map'),white=()=>new T.Color(1,1,1),mirror=()=>new T.Vector4(1,-1,0,1);
  mat.userData.nativeViewUniforms={objectSourceAlbedo:{value:true},objectLitStandIn:{value:true},objectBaseMap:{value:mat.map},objectDetailMap:uniforms.flagDetailMap,objectChangeMap:uniforms.flagChangeMap,objectAlbedoMode:{value:0},objectChangeCount:{value:2},objectColors:{value:[uniforms.flagPrimary.value,white(),white(),white()]},objectBaseTransform:{value:mirror()},objectDetailTransform:{value:new T.Vector4(dt[0],-dt[1],dt[2],dt[1]+dt[3])},objectChangeTransform:{value:mirror()},objectAlphaTestMap:{value:mat.alphaMap},objectAlphaClip:{value:true},objectAlphaTestTransform:{value:mirror()},objectAlbedoAlphaTest:{value:false}};
  // Lighting (11-28): flag_cloth_new is two_lobe_phong, specular_mask_from_diffuse, order3_area_specular, with the authored
  // constants below (the same values as the map's binding, query-object-bindings material 6533). The cloth's mesh shares the
  // flag object's lighting subject (update()), so the host lights it from the flag's probe as the engine lights the flag weapon.
  // Not reproduced: bump / bump detail / parallax (the PNG normal encoding is unproven) and the dynamic environment map (no cube here).
  const k=(n,i=0)=>constant(n)?.[i]??0,v3=n=>new T.Vector3(k(n,0),k(n,1),k(n,2)),U=mat.userData.nativeViewUniforms;
  Object.assign(U,{objectSH:{value:new Float32Array(40)},objectDirection:{value:new T.Vector3()},objectIntensity:{value:new T.Vector3()},objectDiffuse:{value:k('diffuse_coefficient')},objectModel:{value:1},objectMask:{value:true},objectOrder3:{value:true},
   objectPower:{value:new T.Vector4(k('normal_specular_power'),k('glancing_specular_power'),k('fresnel_curve_steepness'),k('albedo_specular_tint_blend'))},
   objectScale:{value:new T.Vector4(k('specular_coefficient'),k('analytical_specular_contribution'),k('area_specular_contribution'),k('analytical_anti_shadow_control'))},
   objectNormalTint:{value:v3('normal_specular_tint')},objectGlancingTint:{value:v3('glancing_specular_tint')},objectEnvContribution:{value:k('environment_map_specular_contribution')}});}
 // Simulated vertices are world positions.
 g.userData.nativeViewDynamic=true;
 const mesh=new T.Mesh(g,mat);mesh.userData.flagCloth=true;mesh.matrixAutoUpdate=false;mesh.frustumCulled=false;
 mesh.userData.cloth={sim,primary:local('flag_attach'),secondary:local('flag_attach01')[0]??null,tick:null,origin:null,originTick:null,speed:0};
 return mesh;
}
const clothWind=new NativeClothWind(),clothPoint=new T.Vector3(),poseMatrix=new T.Matrix4(),poseAxes=[new T.Vector3(),new T.Vector3(),new T.Vector3()];
// pole: world matrix of the flag's render model; clock in game ticks.
function updateFlagCloth(mesh,pole,clock,tickRate=60){
 const c=mesh.userData.cloth,tick=Math.floor(clock),world=p=>clothPoint.copy(p).applyMatrix4(pole).toArray();
 const origin=clothPoint.setFromMatrixPosition(pole).toArray();
 // The object's speed, from its own travel between ticks.
 if(c.origin&&tick>c.originTick&&tick-c.originTick<=30)c.speed=Math.hypot(origin[0]-c.origin[0],origin[1]-c.origin[1],origin[2]-c.origin[2])*tickRate/(tick-c.originTick);
 else if(!c.origin||tick<c.originTick||tick-c.originTick>30)c.speed=0;
 if(tick!==c.originTick){c.origin=origin;c.originTick=tick;}
 const frame={origin,markers:c.primary.map(world),secondary:c.secondary?world(c.secondary):null,speed:c.speed};
 if(!c.sim.created||c.tick===null||tick<c.tick||tick-c.tick>30){
  // A new cloth, or a seek. The game creates the cloth with its flag, at rest
  // on the stand, where gravity and wind hang it within about a second; its
  // history before this cursor is not recorded. Settle it at rest at the
  // destination pose (a cloth created on a fast carrier is never integrated
  // and would keep the default grid's twist).
  const rest={...frame,speed:0};
  if(!c.sim.create(rest))return;
  for(let i=CLOTH_SETTLE_TICKS;i>0;i--)c.sim.tick(rest,clothWind.sample(tick-i,1/tickRate),tickRate);
  c.tick=tick;
 }
 for(;c.tick<tick;c.tick++)c.sim.tick(frame,clothWind.sample(c.tick+1,1/tickRate),tickRate);
 mesh.geometry.getAttribute('position').needsUpdate=true;mesh.geometry.getAttribute('normal').needsUpdate=true;
}
const CLOTH_SETTLE_TICKS=90;
// Objective kind of a held weapon profile (animated/weapons.json ids).
export const HELD_OBJECTIVE_KINDS={flag:'flag','assault-bomb':'bomb',ball:'ball'};
function hillGeometry(h){
 // Native implicit strips (H3EK halo3_tag_test):
 // cylinder 1409234F0..1409235C9: 64 vertex pairs, angle=i/63*2pi,
 //   local (sinf,cosf)*radius (sinf=140B38E68, cosf=140B38FE8), u=i/63,
 //   v=0 at the lower ring and 1 at the upper ring (63 quads, clockwise from +left).
 // box 140923BE5..140923D4F: corners (-w/2,-l/2),(-w/2,+l/2),(+w/2,+l/2),
 //   (+w/2,-l/2),(-w/2,-l/2); u starts at 0 and advances by edge/(2(w+l)).
 // Local x is the object forward axis and y its left axis (implicit_transform1..3).
 const c=Math.cos(h.rotation[0]),s=Math.sin(h.rotation[0]),ring=[],p=[],uv=[];
 if(h.shape==='cylinder')for(let i=0;i<64;i++){const a=i/63*2*Math.PI;ring.push([h.radius*Math.sin(a),h.radius*Math.cos(a),i/63]);}
 else{const w=h.width,l=h.length;let u=0;[[-w/2,-l/2],[-w/2,l/2],[w/2,l/2],[w/2,-l/2],[-w/2,-l/2]].forEach(([x,y],i)=>{ring.push([x,y,u]);u+=(i&1?w:l)/(2*(w+l));});}
 const world=ring.map(([x,y,u])=>[h.center[0]+c*x-s*y,h.center[1]+s*x+c*y,u]);
 // Two vertices per ring point, indexed (the native view draws indexed meshes only). implicit_hill.hlsl gives every
 // vertex the world-up normal, not the wall's own: the edge fade depends on it.
 const n=[],index=[];
 for(const q of world)for(const z of [0,1]){p.push(q[0],q[1],h.zRange[z]);uv.push(q[2],z);n.push(0,0,1);}
 for(let i=0;i+1<world.length;i++){const a=i*2,b=a+2;index.push(a,b,b+1,a,b+1,a+1);}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('normal',new T.Float32BufferAttribute(n,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(index);return g;
}
// koth_shield postprocess texture constants, identical in all 27 installed MP
// maps: address byte 0x20 (self_illum_map, warp_map, overlay_detail_map) packs
// U=wrap (low nibble) and V=mirror (high nibble; tag_test 1408C4A34..1408C4A68,
// render_method_bitmap_address_mode_enum 0 wrap/1 clamp/2 mirror/3 black border);
// the detail and lines maps use 0 (wrap/wrap). koth_shield_detail is format 11,
// curve 1 (xRGB): halo3.dll 1802A233C selects table 180801C90[11]=0x5B,
// DXGI B8G8R8A8_UNORM_SRGB, so it is sampled with sRGB decoding. The mask,
// bump and lines bitmaps are curve 3 (linear) and stay UNORM.
// Engine texcoords use the D3D origin (v=0 samples the first stored row).
const HILL_SAMPLERS={self_illum_map:{mirrorV:true},self_illum_detail_map:{srgb:true},warp_map:{mirrorV:true},overlay_map:{},overlay_detail_map:{mirrorV:true}};
function hillTexture(a,shader,usage){
 const sampler=HILL_SAMPLERS[usage];if(!sampler)throw Error('Unverified koth_shield sampler '+usage);
 const t=texture(a,shader.maps.find(m=>m?.usage===usage).file,!!sampler.srgb);
 t.flipY=false;t.wrapS=T.RepeatWrapping;t.wrapT=sampler.mirrorV?T.MirroredRepeatWrapping:T.RepeatWrapping;t.needsUpdate=true;return t;
}
export function hillWorldColor(state,colors){
 // MCC King renderer 0x1801A15B8: empty/contested starts at RGB .5;
 // one team uses mulg TeamColors, and a lone FFA player uses primary armor.
 // These values feed implicit_color directly, without sRGB conversion.
 const neutral=[.5,.5,.5],occupants=state.occupants||[];
 if(!occupants.length)return neutral;
 const teams=new Set(occupants.map(p=>p.team));
 if(state.teamsEnabled===true&&teams.size===1){
  const team=occupants[0].team;
  return Number.isInteger(team)&&team>=0&&team<8?colors?.teamColors?.[team]??neutral:neutral;
 }
 if(state.teamsEnabled===false&&occupants.length===1&&Number.isInteger(state.hillPrimaryColor))return colors?.playerColors?.[state.hillPrimaryColor]??neutral;
 return neutral;
}
// koth_shield animated parameters with time-driven curves, from H3EK
// tags/objects/multi/shaders/koth_shield.shader_halogram (its other animated
// parameters are constant curves equal to the extracted arguments). Translation
// x (type 5): self_illum_detail_map and warp_map slide 0 -> -1 per 12 s,
// overlay_map slide 1 -> 0 per 1 s (op 3 periodic, wave 6 slide, flags 0x24).
// Time input (game seconds / time period) and component routing follow halo3.dll
// render_method_submit (native-particle-functions.js renderMethodAnimation).
const KOTH_SHIELD_ANIMATIONS={
 self_illum_detail_map:{uniform:'detailTransform',functions:[{type:5,period:12,data:'AyQAAAAAAAAAAIC/AAAAAAAAAAClT3o+VVVVPxQAAAAGzc3NAACAPwAAAAAAAAAAAACAPwbNzc0AAIA/AAAAAAAAAAAAAIA/AM3NzQAAgD8AAAAAAAAAAAAAgD/Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3NzQ=='}]},
 warp_map:{uniform:'warpTransform',functions:[{type:5,period:12,data:'AyQAAAAAAAAAAIC/AAAAAAAAAAClT3o+VVVVPxQAAAAGzc3NAACAPwAAAAAAAAAAAACAPwbNzc0AAIA/AAAAAAAAAAAAAIA/AM3NzQAAgD8AAAAAAAAAAAAAgD/Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3NzQ=='}]},
 overlay_map:{uniform:'lineTransform',functions:[{type:5,period:1,data:'AyQAAAAAgD8AAAAAAAAAAAAAAAAAAAAAAAAAABQAAAAGzc3NAACAPwAAAAAAAAAAAACAPwbNzc0AAIA/AAAAAAAAAAAAAIA/AM3NzQAAgD8AAAAAAAAAAAAAgD/Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3NzQ=='}]}};
function kothShieldAnimations(constant){
 const F=globalThis.HaloNativeFunctions;
 return Object.entries(KOTH_SHIELD_ANIMATIONS).map(([name,{uniform,functions}])=>{
  const source=constant(name),decoded=functions.map(fn=>({...fn,bytes:(r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(fn.data))}));
  // Link-time constants are these curves at input 0; reject a different installed shader.
  const start=decoded.reduce((out,fn)=>F.routeRenderMethodAnimation(out,fn.type,F.renderMethodAnimation(fn.bytes,fn.type,fn.period,0)),Array.from(source));
  if(start.some((v,i)=>Math.fround(v)!==Math.fround(source[i])))throw Error('koth_shield animation does not match extracted '+name);
  return {uniform,source,functions:decoded};
 });
}
function animateHillMaterial(material,seconds){
 const F=globalThis.HaloNativeFunctions;
 for(const {uniform,source,functions}of material.userData.nativeAnimations||[]){
  const out=Array.from(source);for(const fn of functions)F.routeRenderMethodAnimation(out,fn.type,F.renderMethodAnimation(fn.bytes,fn.type,fn.period,seconds));
  material.uniforms[uniform].value.set(out[0],out[1],out[2],out[3]);
 }
}
// Native view: the host cannot run the wall's own program, so the same shader (koth_shield: self_illum detail, overlay
// additive_detail, warp from_texture, edge_fade simple) goes as halogram uniforms on a stand-in material
// (native-view-objects.js: nativeViewSource + nativeViewUniforms). The holders are the wall material's own, so the slide
// animation reaches both; objectHillWall adds what only this shader has (mirrored V on three maps, the biased warp map, the
// implicit distance fade). implicit_color multiplies the whole result, so it is folded into the two colours.
function hillNativeView(material){
 const u=material.uniforms,holder=value=>({value});
 const native=new T.MeshStandardMaterial({color:0,transparent:true,depthWrite:false,side:T.DoubleSide,
  blending:T.CustomBlending,blendEquation:T.AddEquation,blendSrc:T.OneFactor,blendDst:T.OneFactor,blendEquationAlpha:T.AddEquation,blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor});
 native.name='koth_shield';
 const illum=new T.Color(),overlay=new T.Color();
 native.userData.nativeViewUniforms={objectHillWall:holder(true),objectProbeEnabled:holder(true),objectSH:holder(new Float32Array(40)),objectMaterialNone:holder(true),objectEmission:holder(true),
  objectIllumMode:holder(7),objectIllumMap:u.mask,objectIllumTransform:u.maskTransform,objectIllumDetailMap:u.detail,objectIllumDetailTransform:u.detailTransform,objectIllumColor:holder(illum),objectIllumIntensity:u.selfIllumIntensity,
  objectOverlayMode:holder(2),objectOverlayMap:u.lines,objectOverlayTransform:u.lineTransform,objectOverlayDetailMap:u.overlayDetail,objectOverlayDetailTransform:u.overlayDetailTransform,objectOverlayTint:holder(overlay),objectOverlayIntensity:u.overlayIntensity,
  objectEdgeFade:holder(true),objectEdgeFadePower:u.edgePower,objectEdgeCenterTint:u.centerTint,objectEdgeEdgeTint:u.edgeTint,
  objectWarpMap:u.warp,objectWarpTransform:u.warpTransform,objectWarpAmount:u.warpAmount};
 material.userData.nativeViewSource=native;
}
function tintHill(material,color){
 material.uniforms.tint.value.setRGB(...color);
 const u=material.userData.nativeViewSource?.userData.nativeViewUniforms;if(!u)return;
 u.objectIllumColor.value.copy(material.uniforms.selfIllumColor.value).multiply(material.uniforms.tint.value);
 u.objectOverlayTint.value.copy(material.uniforms.overlayTint.value).multiply(material.uniforms.tint.value);
}
export function hillMaterial(a){
 const s=a.index.shaders.find(s=>s.tag.endsWith('koth_shield')),constant=n=>s.constants[s.arguments.indexOf(n)],map=n=>hillTexture(a,s,n);
 const vector=n=>({value:new T.Vector4(...constant(n))}),color=n=>({value:new T.Color().setRGB(...constant(n).slice(0,3))});
 // H3EK self_illumination.fx / overlays.fx: retain the authored radiance,
 // including detail amplification and the center/edge RGB multipliers.
 // Additive source RGB is not attenuated a second time by a synthetic alpha.
 const material=sourceRadiance(new T.ShaderMaterial({transparent:true,depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
  blending:T.CustomBlending,blendEquation:T.AddEquation,blendSrc:T.OneFactor,blendDst:T.OneFactor,
  blendEquationAlpha:T.AddEquation,blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor,
  uniforms:{mask:{value:map('self_illum_map')},detail:{value:map('self_illum_detail_map')},warp:{value:map('warp_map')},lines:{value:map('overlay_map')},overlayDetail:{value:map('overlay_detail_map')},
   maskTransform:vector('self_illum_map'),detailTransform:vector('self_illum_detail_map'),warpTransform:vector('warp_map'),lineTransform:vector('overlay_map'),overlayDetailTransform:vector('overlay_detail_map'),
   warpAmount:{value:new T.Vector2(constant('warp_amount_x')[0],constant('warp_amount_y')[0])},
   selfIllumColor:color('self_illum_color'),selfIllumIntensity:{value:constant('self_illum_intensity')[0]},selfIllumCompensation:{value:1},overlayTint:color('overlay_tint'),overlayIntensity:{value:constant('overlay_intensity')[0]},
   edgeTint:color('edge_fade_edge_tint'),centerTint:color('edge_fade_center_tint'),edgePower:{value:constant('edge_fade_power')[0]},tint:{value:new T.Color()}},
  clipping:true,
  vertexShader:`#include <clipping_planes_pars_vertex>
   varying vec2 vUv; varying vec3 vNormal; varying vec3 vEye; varying float vDistanceFade;
   void main(){vUv=uv;vec4 mvPosition=modelViewMatrix*vec4(position,1.);
   // implicit_hill.hlsl supplies world-up, not each boundary wall's normal.
   vNormal=normalize(mat3(viewMatrix)*vec3(0.,0.,1.));vEye=-mvPosition.xyz;
   vDistanceFade=1.-exp(-dot(vEye,vEye)*.1);gl_Position=projectionMatrix*mvPosition;
   #include <clipping_planes_vertex>
   }`,
  fragmentShader:`#include <clipping_planes_pars_fragment>
   uniform sampler2D mask,detail,warp,lines,overlayDetail;
   uniform vec4 maskTransform,detailTransform,warpTransform,lineTransform,overlayDetailTransform;
   uniform vec2 warpAmount;uniform float edgePower,selfIllumIntensity,selfIllumCompensation,overlayIntensity;
   uniform vec3 tint,selfIllumColor,overlayTint,edgeTint,centerTint;varying vec2 vUv;varying vec3 vNormal,vEye;varying float vDistanceFade;
   vec2 transformUv(vec2 uv,vec4 transform){return uv*transform.xy+transform.zw;}
   void main(){
    #include <clipping_planes_fragment>
    vec2 distortion=(texture2D(warp,transformUv(vUv,warpTransform)).rg*2.-1.)*warpAmount;
    vec2 uv=vUv+distortion;
    vec3 emission=texture2D(mask,transformUv(uv,maskTransform)).rgb*texture2D(detail,transformUv(uv,detailTransform)).rgb*4.59479*selfIllumColor*selfIllumIntensity;
    vec3 overlay=texture2D(lines,transformUv(uv,lineTransform)).rgb*texture2D(overlayDetail,transformUv(uv,overlayDetailTransform)).rgb*4.59479*overlayTint*overlayIntensity;
    float facing=pow(clamp(abs(dot(normalize(vNormal),normalize(vEye))),0.,1.),edgePower);
    gl_FragColor=vec4((emission*selfIllumCompensation+overlay)*mix(edgeTint,centerTint,facing)*tint*vDistanceFade,0.);
    #include <colorspace_fragment>
   }` }),'surface');
 // entry_points.fx applies ILLUM_SCALE to self illumination before adding
 // the overlay. Shared scene exposure still applies to both exactly once.
 material.userData.nativeEmissionCompensation=material.uniforms.selfIllumCompensation;
 material.userData.nativeAnimations=kothShieldAnimations(constant);
 hillNativeView(material);
 material.onBeforeCompile=shader=>{
  if(material.userData.sceneRadianceBinding)shader.fragmentShader=shader.fragmentShader.replace('emission*selfIllumCompensation','emission*(nativeWorldEnabled?selfIllumCompensation:1.)');
 };
 return material;
}
export class NativeObjectives {
 constructor(scene,refresh=()=>{},{lit=false}={}){this.lit=lit;this.group=new T.Group();scene.add(this.group);this.items=new Map();this.pool=new Map();this.ready=false;this.palette=null;this.paletteSource=null;this.paletteGeneration=0;this.promise=load().then(a=>{if(this.disposed)return;this.assets=a;if(this.lit)this.prewarm();this.ready=true;refresh();}).catch(e=>{this.error=e.message;console.error(e);});
  this.onPageHide=()=>this.dispose();globalThis.addEventListener?.('pagehide',this.onPageHide,{once:true});
 }
 // A palette already loaded with the prepared scene (parent page, local-visuals.js).
 setPalette(palette){this.palette=palette??null;}
 // Load the palette from a prepared scene ({scene, sourceUrl}; slice preview).
 syncPalette(local){
  if(this.paletteSource===local)return;
  this.paletteSource=local;this.palette=null;
  const entry=local?.scene?.mpPalette,generation=++this.paletteGeneration;
  if(entry?.schema!=='halo3-mp-palette/v1'||entry.url!=='mp-palette.json')return;
  fetch(new URL(entry.url,local.sourceUrl)).then(r=>{if(!r.ok)throw Error('Multiplayer palette unavailable');return r.json();})
   .then(palette=>{if(generation===this.paletteGeneration)this.palette=validPalette(palette,local.scene.sourceMapHash);})
   .catch(error=>{if(generation===this.paletteGeneration)this.paletteError=error.message;});
 }
 createHill(hill){
  // All hills use the same loaded shader/textures; only geometry, tint and time
  // differ. Retain its prepared material through switches and reverse seeks.
  // The new Mesh stays at the original creation point for transparent ID order.
  if(this.hillResource?.assets!==this.assets){
   const previous=this.hillResource;
   this.hillResource={assets:this.assets,material:hillMaterial(this.assets)};
   // A replaced source can still belong to the old live hill. Normal item
   // removal releases it below; an idle retained source can be released now.
   if(previous&&![...this.items.values()].some(object=>object.material===previous.material))disposeObjectiveMaterial(previous.material);
  }
  return new T.Mesh(hillGeometry(hill),this.hillResource.material);
 }
 // held: carrier unit datum -> {kind, matrix}. A carrier whose weapon rig
 // already draws the item (its own pole, bomb or ball) must not get a second
 // copy at the schematic marker position. `matrix` is that rig's world matrix
 // (pole model space) for the flag cloth, or null when nothing more is drawn
 // (first person uses the fp_flag model, which carries its own still cloth).
 update(descriptor,held=null){
  if(this.disposed)return;
  this.group.visible=!!descriptor;if(!descriptor||!this.ready)return;
  const {state,bounds}=descriptor,keys=new Set();
  // Item models and cloths are pooled: a seek that reveals a flag reuses an
  // instance whose materials are already prepared, instead of creating new
  // materials that the scene-material gate must hold the frame for.
  const show=(key,create,pool=null)=>{keys.add(key);if(!this.items.has(key)){const spare=pool?this.pool.get(pool)?.pop():null,obj=spare??create();if(pool)obj.userData.objectivePool=pool;obj.visible=true;this.items.set(key,obj);if(!spare)this.group.add(obj);}return this.items.get(key);};
  if(state.hill){const key='hill:'+JSON.stringify(state.hill),obj=show(key,()=>this.createHill(state.hill));tintHill(obj.material,hillWorldColor(state,this.palette));animateHillMaterial(obj.material,state.seconds||0);}
  // The flag's primary change colour is its team colour (mulg TeamColors).
  const tintFlag=(obj,m)=>{const color=Number.isInteger(m.team)?this.palette?.teamColors?.[m.team]:null;obj.traverse(o=>{if(o.userData.flagCloth)o.material.userData.flagPrimary.setRGB(...(color??[1,1,1]));});};
  // One cloth per flag: a team's flag keeps its cloth through pick-ups and
  // drops (each is a new object in the film), like the game's one flag weapon.
  const clothKeys=new Set(),clothKey=m=>{let key='cloth:flag:'+(Number.isInteger(m.team)?'team'+m.team:m.datum+':'+(m.carrier||''));while(clothKeys.has(key))key+='+';clothKeys.add(key);return key;};
  const tickRate=state.tickRate||60,clothClock=Number.isFinite(state.clock)?state.clock:(state.seconds||0)*tickRate;
  for(const m of state.markers||[]){if(!this.assets.models[m.kind]||m.position.some((v,i)=>v<bounds[i][0]||v>bounds[i][1]))continue;
   const rig=m.status==='carried'?held?.[m.carrierDatum??m.datum]:null;
   if(rig?.kind===m.kind){
    if(m.kind!=='flag'||!rig.matrix)continue;
    const cloth=show(clothKey(m),()=>flagCloth(this.assets),'cloth');
    updateFlagCloth(cloth,rig.matrix,clothClock,tickRate);tintFlag(cloth,m);
    if(this.lit){const e=rig.matrix.elements;registerLightingSubject(cloth).userData.lightingSubject={id:'objective:'+m.kind+':'+m.datum,kind:'object',tag:this.assets.models[m.kind].tag,position:[e[12],e[13],e[14]],basis:[[e[0],e[1],e[2]],[e[4],e[5],e[6]],[e[8],e[9],e[10]]],up:[e[8],e[9],e[10]],scale:1};}
    continue;
   }
   const obj=show(m.kind+':'+m.datum+':'+(m.carrier||''),()=>model(this.assets,m.kind,this.lit),m.kind);const pose=m.model?.position?m.model:m;obj.position.fromArray(pose.position); // m.model: stand-attached or recorded pose (objectives.js)
   const yaw=pose.yaw||0,basis=pose.basis?[pose.basis.forward,pose.basis.left,pose.basis.up]:[[Math.cos(yaw),Math.sin(yaw),0],[-Math.sin(yaw),Math.cos(yaw),0],[0,0,1]];
   obj.quaternion.setFromRotationMatrix(poseMatrix.makeBasis(...basis.map((axis,i)=>poseAxes[i].fromArray(axis))));
   let cloth=null;if(m.kind==='flag'){cloth=show(clothKey(m),()=>flagCloth(this.assets),'cloth');obj.updateMatrix();updateFlagCloth(cloth,obj.matrix,clothClock,tickRate);tintFlag(cloth,m);}
   if(this.lit){const subject={id:'objective:'+m.kind+':'+m.datum,kind:'object',tag:this.assets.models[m.kind].tag,position:[...pose.position],basis:basis.map(axis=>[...axis]),up:[...basis[2]],scale:1};
    registerLightingSubject(obj).userData.lightingSubject=subject;if(cloth)registerLightingSubject(cloth).userData.lightingSubject=subject;}}
  const planes=bounds.flatMap(([low,high],i)=>{const normal=new T.Vector3().setComponent(i,1);return [new T.Plane(normal,-low),new T.Plane(normal.clone().negate(),high)];});
  this.group.traverse(o=>{for(const mat of [].concat(o.material||[])){mat.clippingPlanes=planes;mat.depthTest=!descriptor.xray;}});
  for(const [key,obj]of this.items){obj.visible=keys.has(key);if(obj.visible)continue;this.items.delete(key);
   if(obj.userData.objectivePool)this.park(obj);else{this.group.remove(obj);disposeObjectiveObject(obj,this.hillResource?.material);}}
 }
 park(obj){
  obj.visible=false;obj.userData.lightingSubject=null;const cloth=obj.userData.cloth;if(cloth){cloth.tick=null;cloth.origin=null;cloth.originTick=null;cloth.speed=0;}
  let spares=this.pool.get(obj.userData.objectivePool);if(!spares)this.pool.set(obj.userData.objectivePool,spares=[]);spares.push(obj);
 }
 // Create the instances a film can show before playback's material
 // preparation runs: two flags with their cloths, one bomb, one ball. The six
 // clip planes match what update() assigns, so the same shader variants are
 // prepared.
 prewarm(){
  const planes=[0,1,2].flatMap(i=>{const normal=new T.Vector3().setComponent(i,1);return [new T.Plane(normal,1e9),new T.Plane(normal.clone().negate(),1e9)];});
  for(const [kind,count]of [['flag',2],['bomb',1],['ball',1]]){if(!this.assets.models[kind])continue;
   for(let i=0;i<count;i++)for(const [pool,create]of kind==='flag'?[[kind,()=>model(this.assets,kind,this.lit)],['cloth',()=>flagCloth(this.assets)]]:[[kind,()=>model(this.assets,kind,this.lit)]]){
    const obj=create();obj.userData.objectivePool=pool;obj.traverse(o=>{for(const mat of [].concat(o.material||[]))mat.clippingPlanes=planes;});this.group.add(obj);this.park(obj);
   }}
 }
 dispose(){
  if(this.disposed)return;this.disposed=true;this.ready=false;
  globalThis.removeEventListener?.('pagehide',this.onPageHide);
  for(const spares of this.pool.values())for(const object of spares)disposeObjectiveObject(object,this.hillResource?.material);this.pool.clear();
  for(const object of this.items.values())disposeObjectiveObject(object,this.hillResource?.material);
  this.items.clear();if(this.hillResource)disposeObjectiveMaterial(this.hillResource.material);this.hillResource=null;this.group.removeFromParent();this.group.clear();
 }
}
function disposeObjectiveMaterial(material){
 material.map?.dispose();material.alphaMap?.dispose();material.normalMap?.dispose();for(const flagTexture of material.userData?.flagTextures||[])flagTexture?.dispose();for(const uniform of Object.values(material.uniforms||{}))if(uniform.value?.isTexture)uniform.value.dispose();material.userData?.nativeViewSource?.dispose();material.dispose();
}
function disposeObjectiveObject(object,retainedMaterial){
 object.traverse(node=>{node.geometry?.dispose();for(const material of [].concat(node.material||[]))if(material!==retainedMaterial)disposeObjectiveMaterial(material);});
}
export class ObjectiveCanvas {
 constructor(canvas,context,refresh){this.renderer=new T.WebGLRenderer({canvas,context});this.renderer.autoClear=false;this.renderer.localClippingEnabled=true;this.renderer.outputColorSpace=T.SRGBColorSpace;this.scene=new T.Scene();this.objectives=new NativeObjectives(this.scene,refresh);}
 draw(camera,descriptor){
  this.objectives.update(descriptor);if(!descriptor||!this.objectives.ready)return;
  const width=this.renderer.domElement.clientWidth,height=this.renderer.domElement.clientHeight;
  const c=camera.perspective?new T.PerspectiveCamera((camera.fov||1)*180/Math.PI,width/height,.1,250):new T.OrthographicCamera(-width/2/camera.scale,width/2/camera.scale,height/2/camera.scale,-height/2/camera.scale,-1500,1500);
  const b=globalThis.HaloRenderer.basis(camera),dir=new T.Vector3(b[2],b[5],b[8]),center=new T.Vector3().fromArray(camera.center);c.up.set(b[1],b[4],b[7]);c.position.copy(center).addScaledVector(dir,camera.perspective?(camera.safeDistance||camera.distance):0);c.lookAt(center.clone().sub(dir));c.updateMatrixWorld();
  this.renderer.resetState();this.renderer.setViewport(0,0,this.renderer.domElement.width,this.renderer.domElement.height);this.renderer.render(this.scene,c);this.renderer.resetState();
 }
}
