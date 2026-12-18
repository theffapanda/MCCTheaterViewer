import * as T from './three.module.js';
import {updateEffectGeometry} from './dynamic-effect-geometry.js';
import './native-particle-functions.js';
import {contrailBasis,contrailUv} from './native-contrail-geometry.js';
import {EFFECT_KIND,EFFECT_CONTRACT,viewEffects} from './native-effect-meshes.js';
const Native=globalThis.HaloNativeFunctions;

// beam_update/beam.fx implementation reference. The producer owns accepted
// lifecycle, both location transforms, cap, density and camera restrictions.
function nativeBeamGeometry(layer,state){
 const {origin,direction,eye,cappedLength,offset,numProfiles,percentileStep,capPercentage,inputs,gameTime,exposure}=state;
 if(![origin,direction,eye].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))||!Array.isArray(inputs)||inputs.length<12||!inputs.every(Number.isFinite)||![cappedLength,offset,percentileStep,capPercentage,gameTime,exposure].every(Number.isFinite)||!Number.isInteger(numProfiles)||numProfiles<2||numProfiles>128||cappedLength<0)throw Error('Incomplete native beam producer state');
 const d=new T.Vector3(...direction);if(Math.abs(d.length()-1)>1e-5)throw Error('Native beam direction must be normalized');
 const native=layer.native,shape=native.ProfileShape,strips=shape==='AlignedRibbon'?1:shape==='Cross'?2:shape==='Ngon'?native.NumberOfNgonSides:0;
 if(!strips||strips>64)throw Error('Unsupported native beam profile '+shape);
 const positions=[],colors=[],uvs=[],palettes=[],blackPoints=[],profiles=[],centers=[],dirs=[],ks=[],hostView=viewEffects.host===true;
 for(let i=0;i<numProfiles;i++){
  const p=i===numProfiles-1?1:i*percentileStep,vars=inputs.slice();vars[0]=p;vars[1]=p*capPercentage;
  const value=j=>Native.evaluateProperty(layer.gpu,j,vars),center=new T.Vector3(...origin).addScaledVector(d,offset+cappedLength*p),basis=contrailBasis(center,d,new T.Vector3(...eye),shape==='AlignedRibbon'),turns=value(1)*2*Math.PI,c=Math.cos(turns),s=Math.sin(turns),a=basis[0].clone().multiplyScalar(c).addScaledVector(basis[1],s),b=basis[0].clone().multiplyScalar(-s).addScaledVector(basis[1],c);
  const rgb=Native.mapRange(layer.gpu,3,value(3)),alpha=value(4),intensity=value(7);
  // Native state uses ARGB8 truncation. Half/UNorm16 packing remains a
  // capture-validation gap; retain evaluated thickness/rotation in this path.
  const color=[...rgb,Math.min(1,alpha*(state.firstPersonChargeAlpha||1))].map(v=>Math.floor(Native.clamp(v)*255)/255).map((v,j)=>v*intensity*(j<3?exposure:1));
  // A native 7.5 mm charge ribbon collapses below one pixel in the viewed
  // weapon. Keep its authored width nearby and a readable projected width
  // along the outgoing ray; third-person beam dimensions stay authored.
  const minWidth=(state.minViewWidthPerDistance||0)*center.distanceTo(new T.Vector3(...eye));
  profiles.push({p,center,a,b,c,s,width:Math.max(value(2),minWidth),color,palette:value(6),blackPoint:value(5)});
 }
 // One (profile, strip, side) corner; the triangles below use each up to six times (12-17: it was evaluated for every use).
 const eyePoint=new T.Vector3(...eye),originPoint=new T.Vector3(...origin),originFaded=native.AppearanceFlags.includes('OriginFaded'),edgeFaded=!hostView&&native.AppearanceFlags.includes('EdgeFaded');
 function corner(profile,strip,side){
  const cross=shape==='Ngon'?[.5*Math.cos(2*Math.PI*(strip+side)/strips),-.5*Math.sin(2*Math.PI*(strip+side)/strips)]:strip===0?[side-.5,0]:[0,side-.5];
  const position=profile.center.clone().addScaledVector(profile.a,cross[0]*profile.width).addScaledVector(profile.b,cross[1]*profile.width),color=profile.color.slice();
  if(originFaded)color[3]*=Native.clamp((position.distanceTo(originPoint)-native.OriginFadeCutoff)/Math.max(native.OriginFadeRange,1e-5));
  if(edgeFaded){const normal=new T.Vector3().crossVectors(profile.a,profile.b).normalize(),ray=position.clone().sub(eyePoint).normalize(),angle=Math.acos(Math.min(1,Math.abs(ray.dot(normal))))*180/Math.PI;color[3]*=Native.clamp((angle-native.EdgeFadeCutoff)/Math.max(native.EdgeFadeRange,1e-5));}
  const x=cross[0]*profile.width,y=cross[1]*profile.width;
  return {profile,position,color,uv:contrailUv(Math.abs(profile.p*cappedLength),shape==='Ngon'?(strip+side)/strips:side,native.UvTiling,native.UvScrolling,gameTime),kx:x*profile.c-y*profile.s,ky:x*profile.s+y*profile.c};
 }
 function vertex({profile,position,color,uv,kx,ky}){
  positions.push(position.x,position.y,position.z);colors.push(color[0],color[1],color[2],color[3]);uvs.push(uv[0],uv[1]);palettes.push(profile.palette);blackPoints.push(profile.blackPoint);if(hostView){centers.push(profile.center.x,profile.center.y,profile.center.z);dirs.push(d.x,d.y,d.z);ks.push(kx,ky);}
 }
 for(let strip=0;strip<strips;strip++){
  let a0=corner(profiles[0],strip,0),a1=corner(profiles[0],strip,1);
  for(let i=1;i<numProfiles;i++){const b0=corner(profiles[i],strip,0),b1=corner(profiles[i],strip,1);vertex(a0);vertex(a1);vertex(b0);vertex(b0);vertex(a1);vertex(b1);a0=b0;a1=b1;}
 }
 return {positions,colors,uvs,palettes,blackPoints,centers,dirs,ks,hostView,ribbon:shape==='AlignedRibbon',edgeFade:native.AppearanceFlags.includes('EdgeFaded')?[native.EdgeFadeCutoff,Math.max(native.EdgeFadeRange,1e-5),2]:null};
}

export class NativeBeamEffects {
 constructor(scene){this.group=new T.Group();scene.add(this.group);this.instances=new Map();this.materials=new Map();}
 setAssets(data,textures){
  if(this.data===data&&this.textures===textures)return;
  this.clear();this.data=data;this.textures=textures;
  this.warmup=new T.Group();this.warmup.visible=false;this.group.add(this.warmup);
  for(const layer of Object.values(data?.beams||{})){
   if(![0,1,2].includes(layer.shaderOptions[0])||layer.shaderOptions[3]!==0)continue;
   const geometry=new T.BufferGeometry();
   for(const [name,size]of [['position',3],['color',4],['uv',2],['beamPalette',1],['beamBlackPoint',1]])geometry.setAttribute(name,new T.Float32BufferAttribute(new Float32Array(size*3),size));
   this.warmup.add(new T.Mesh(geometry,this.materialFor(layer)));
  }
 }
 clear(){for(const [key,item]of this.instances)this.remove(key,item);for(const mesh of this.warmup?.children||[])mesh.geometry.dispose();this.warmup?.removeFromParent();this.warmup=null;for(const material of this.materials.values())material.dispose();this.materials.clear();}
 setStateProvider(provider){this.provider=provider;}
 remove(key,item){item.geometry.dispose();this.group.remove(item.mesh);this.instances.delete(key);}
 materialFor(layer){
  if(this.materials.has(layer))return this.materials.get(layer);
  const albedo=layer.shaderOptions[0],firstPersonOnly=layer.route?.at(-1)?.part?.CameraMode==='FirstPersonOnly',material=new T.MeshBasicMaterial({map:this.textures[layer.texture],vertexColors:true,transparent:true,depthTest:true,depthWrite:false,toneMapped:false,side:firstPersonOnly||layer.native.AppearanceFlags.includes('DoubleSided')?T.DoubleSide:T.FrontSide,blending:T.CustomBlending,blendSrc:[1,5].includes(layer.blend)?T.OneFactor:T.SrcAlphaFactor,blendDst:[3,5].includes(layer.blend)?T.OneMinusSrcAlphaFactor:T.OneFactor});
    const bindings=layer.shaderTextures;
    material.onBeforeCompile=shader=>{Object.assign(shader.uniforms,{nativeBeamPalette:{value:this.textures[bindings[1]?.file]||this.textures[layer.texture]},nativeBeamAlpha:{value:this.textures[bindings[2]?.file]||this.textures[layer.texture]}});
     shader.vertexShader='attribute float beamPalette,beamBlackPoint;varying float vBeamPalette,vBeamBlackPoint;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvBeamPalette=beamPalette;vBeamBlackPoint=beamBlackPoint;');
     shader.fragmentShader='uniform sampler2D nativeBeamPalette,nativeBeamAlpha;varying float vBeamPalette,vBeamBlackPoint;\n'+shader.fragmentShader;
     shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`vec4 nativeTexel=texture2D(map,vMapUv);
${albedo===1||albedo===2?'nativeTexel=texture2D(nativeBeamPalette,vec2(nativeTexel.r,vBeamPalette));':''}
${albedo===2?'nativeTexel.a=texture2D(nativeBeamAlpha,vMapUv).a;':''}
${layer.shaderOptions[2]?'float bp=min(.99999,max(0.,vBeamBlackPoint)),mp=(bp+1.)*.5;nativeTexel.a=mp*clamp((nativeTexel.a-bp)/(mp-bp),0.,1.)+clamp(nativeTexel.a-mp,0.,1.);':''}
diffuseColor*=nativeTexel;`);
    };material.customProgramCacheKey=()=>`native-beam-${albedo}-${layer.shaderOptions[2]}`;
  // The host's reading (native-effect-meshes.js): colour x V_ILLUM_EXPOSURE as particles (beam_fx line 241), palette v
  // and black point per vertex, three's two-pass double-sided transparent when DoubleSide.
  material.userData.nativeEffect={kind:EFFECT_KIND.beam,albedo,base:this.textures[layer.texture],palette:this.textures[bindings[1]?.file]||this.textures[layer.texture],alpha:this.textures[bindings[2]?.file]||this.textures[layer.texture],blackPoint:!!layer.shaderOptions[2],premultiplied:false,side:material.side,twoPass:material.side===T.DoubleSide,src:material.blendSrc,dst:material.blendDst,srcAlpha:null,dstAlpha:null,contract:EFFECT_CONTRACT.emissive,fadeMode:0};
  this.materials.set(layer,material);return material;
 }
 update(context){
  const active=new Set(),states=this.provider?.({...context,descriptors:this.data?.beams||{}})||[];let unresolved=0;
  for(const record of states){const layer=this.data?.beams?.[record.layerId];if(!layer){unresolved++;continue;}
   const albedo=layer.shaderOptions[0];if(![0,1,2].includes(albedo)||layer.shaderOptions[3]!==0){unresolved++;continue;}
   let vertices;try{vertices=nativeBeamGeometry(layer,record.state);}catch{unresolved++;continue;}
   const key=record.key;if(typeof key!=='string'||active.has(key)){unresolved++;continue;}active.add(key);let item=this.instances.get(key);
   if(item&&item.layer!==layer){this.remove(key,item);item=null;}
   if(!item){
    const geometry=new T.BufferGeometry(),material=this.materialFor(layer);
    const mesh=new T.Mesh(geometry,material);mesh.frustumCulled=false;item={layer,geometry,material,mesh};this.instances.set(key,item);this.group.add(mesh);
   }
   const effect=item.material.userData.nativeEffect;if(effect){effect.viewRibbon=vertices.hostView&&vertices.ribbon;effect.edgeFade=vertices.hostView?vertices.edgeFade:null;}updateEffectGeometry(item.geometry,[['position',vertices.positions,3],['color',vertices.colors,4],['uv',vertices.uvs,2],['beamPalette',vertices.palettes,1],['beamBlackPoint',vertices.blackPoints,1],...(vertices.hostView?[['decalCenter',vertices.centers,3],['decalLight',vertices.dirs,3],['ribbonK',vertices.ks,2]]:[])]);
  }
  for(const [key,item]of this.instances)if(!active.has(key))this.remove(key,item);
  return {nativeBeams:this.reconstructed?0:active.size,reconstructedBeams:this.reconstructed?active.size:0,unresolvedNativeBeamStates:unresolved,nativeBeamStateProviderResolved:!!this.provider&&!this.reconstructed};
 }
}
