import * as T from './three.module.js';
import {loadMaterialResources,slotTexture} from './native-material-resources.js';
import {prepareNativeTexture} from './native-texture-dds.js';
import {planSentinelForegroundMaterials} from './sentinel-foreground-material-plan.mjs';

// Experimental source-albedo route for the five materials actually displayed
// by the Sentinel first-person gun and Spartan arms. It leaves Three lighting
// in place; authored object probes, Cook specular and emission remain separate.
// The gun's extracted tangent frame is degenerate on some vertices. Arms use
// their authored frame when packaged and bound; the gun keeps a derivative
// frame. Both paths remain diagnostic until native rendered pixels are paired.
const declarations=`varying vec2 sentinelUv;
uniform sampler2D sentinelBase,sentinelDetail,sentinelChange,sentinelBump,sentinelMicro;
uniform vec4 sentinelBaseX,sentinelDetailX,sentinelChangeX,sentinelBumpX,sentinelMicroX;
uniform float sentinelBaseGamma,sentinelDetailGamma,sentinelChangeGamma,sentinelBumpCoefficient;
uniform vec4 sentinelAlbedo;uniform vec3 sentinelColors[2];
`;
const vertexUv='varying vec2 sentinelUv;\n';
const vertexBasis='attribute vec3 nativeTangent,nativeBinormal;varying vec3 sentinelT,sentinelB;\n';
const fragmentBasis='varying vec3 sentinelT,sentinelB;\n';
const sample=(name,uv)=>`texture(sentinel${name},${uv}*sentinel${name}X.xy+sentinel${name}X.zw)`;
const albedo=(change)=>`vec4 sourceBase=${sample('Base','sentinelUv')},sourceDetail=${sample('Detail','sentinelUv')};
sourceBase.rgb=pow(max(sourceBase.rgb,vec3(0.)),vec3(sentinelBaseGamma));
sourceDetail.rgb=pow(max(sourceDetail.rgb,vec3(0.)),vec3(sentinelDetailGamma));
vec3 sourceColor=sourceBase.rgb*sourceDetail.rgb*4.59479;
${change?`vec4 sourceMask=${sample('Change','sentinelUv')};sourceMask.rgb=pow(max(sourceMask.rgb,vec3(0.)),vec3(sentinelChangeGamma));
sourceColor*=mix(vec3(1.),sentinelColors[0],sourceMask.r)*mix(vec3(1.),sentinelColors[1],sourceMask.g);`:'sourceColor*=sentinelAlbedo.rgb;'}
diffuseColor=vec4(sourceColor,sourceBase.a*sourceDetail.a*${change?'1.':'sentinelAlbedo.a'});`;
const normal=`vec2 sourceXY=${sample('Bump','sentinelUv')}.rg*2.-1.;
vec3 sourceBump=normalize(vec3(sourceXY,sqrt(max(0.,1.-dot(sourceXY,sourceXY)))));
vec2 microXY=${sample('Micro','sentinelUv')}.rg*2.-1.;
sourceBump.xy+=microXY*sentinelBumpCoefficient;sourceBump=normalize(sourceBump);
vec3 sourceP0=dFdx(-vViewPosition),sourceP1=dFdy(-vViewPosition);
vec2 sourceU0=dFdx(sentinelUv),sourceU1=dFdy(sentinelUv);
float sourceDet=sourceU0.x*sourceU1.y-sourceU0.y*sourceU1.x;
vec3 sourceT=sourceP0*sourceU1.y-sourceP1*sourceU0.y;
vec3 sourceB=sourceP1*sourceU0.x-sourceP0*sourceU1.x;
if(sourceDet*sourceDet>1e-12*max(dot(sourceU0,sourceU0)*dot(sourceU1,sourceU1),1e-30)
  &&dot(sourceT,sourceT)>1e-30&&dot(sourceB,sourceB)>1e-30)
 normal=normalize(mat3(normalize(sourceT)*sign(sourceDet),normalize(sourceB)*sign(sourceDet),normal)*sourceBump);`;
const authoredNormal=`vec2 sourceXY=${sample('Bump','sentinelUv')}.rg*2.-1.;
vec3 sourceBump=normalize(vec3(sourceXY,sqrt(max(0.,1.-dot(sourceXY,sourceXY)))));
vec2 microXY=${sample('Micro','sentinelUv')}.rg*2.-1.;
sourceBump.xy+=microXY*sentinelBumpCoefficient;sourceBump=normalize(sourceBump);
vec3 sourceFrameT=sentinelT,sourceFrameB=sentinelB;
#if defined(DOUBLE_SIDED) && !defined(FLAT_SHADED)
sourceFrameT*=faceDirection;sourceFrameB*=faceDirection;
#endif
vec3 sourceT=sourceFrameT-normal*dot(sourceFrameT,normal);
vec3 sourceB=sourceFrameB-normal*dot(sourceFrameB,normal);
sourceB-=sourceT*dot(sourceT,sourceB)/max(dot(sourceT,sourceT),1e-20);
if(dot(sourceT,sourceT)>1e-12&&dot(sourceB,sourceB)>1e-12)
 normal=normalize(mat3(normalize(sourceT),normalize(sourceB),normal)*sourceBump);`;

function install(material,plan,resources,authoredBasis=false){
 if(!material?.isMeshStandardMaterial)throw Error('Foreground source requires MeshStandardMaterial: '+plan.name);
 const slots=new Map(plan.textures.map(slot=>[slot.name,slot]));
 const names={Base:'base_map',Detail:'detail_map',Change:'change_color_map',Bump:'bump_map',Micro:'bump_detail_map'};
 const uniforms={sentinelAlbedo:{value:new T.Vector4(...plan.albedoColor)},sentinelBumpCoefficient:{value:plan.bumpDetailCoefficient},
  sentinelColors:{value:[new T.Vector3(1,1,1),new T.Vector3(1,1,1)]}};
 for(const [label,name]of Object.entries(names)){
  const slot=slots.get(name),texture=slotTexture(resources,name,slot?.resource.file);
  if(!slot&&name==='change_color_map')continue;
  if(!texture)throw Error('Missing prepared foreground source '+plan.name+'/'+name);
  const transform=[...slot.transform];
  if(texture.userData.nativeSource?.flipSampleY){transform[1]=-transform[1];transform[3]=1-transform[3];}
  uniforms['sentinel'+label]={value:texture};uniforms['sentinel'+label+'X']={value:new T.Vector4(...transform)};
  if(['Base','Detail','Change'].includes(label))uniforms['sentinel'+label+'Gamma']={value:texture.userData.nativeTransfer?1:slot.resource.gamma};
 }
 const previous=material.onBeforeCompile,key=material.customProgramCacheKey;
 const change=plan.albedo==='two_change_color';
 material.onBeforeCompile=function(shader,renderer){
  previous.call(this,shader,renderer);Object.assign(shader.uniforms,uniforms);
  if(authoredBasis&&!shader.vertexShader.includes('#include <skinnormal_vertex>'))throw Error('Authored foreground skin-normal hook unavailable');
  shader.vertexShader=(authoredBasis?vertexBasis:'')+vertexUv+shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\nsentinelUv=uv;')
   .replace('#include <skinnormal_vertex>','#include <skinnormal_vertex>'+ (authoredBasis?'\nsentinelT=normalMatrix*(mat3(skinMatrix)*nativeTangent);sentinelB=normalMatrix*(mat3(skinMatrix)*nativeBinormal);':''));
  shader.fragmentShader=(authoredBasis?fragmentBasis:'')+declarations+shader.fragmentShader.replace('#include <map_fragment>',albedo(change)).replace('#include <normal_fragment_maps>',authoredBasis?authoredNormal:normal);
 };
 material.customProgramCacheKey=function(){return key.call(this)+'|sentinel-source-albedo-detail-v2:'+Number(change)+':'+Number(authoredBasis);};
 material.userData.sentinelForeground={sourceTagId:plan.sourceTagId,shader:plan.shader,uniforms,
  normalBasis:authoredBasis?'authored-skinned':'derivative',scope:'diagnostic source albedo/detail/change and detail bump; Three lighting'};
 material.needsUpdate=true;
 return ()=>{material.onBeforeCompile=previous;material.customProgramCacheKey=key;delete material.userData.sentinelForeground;material.needsUpdate=true;};
}

export class SentinelForegroundMaterials {
 constructor(renderer,camera,liveScene,refresh=()=>{},objectLightingActive=()=>false){this.renderer=renderer;this.camera=camera;this.liveScene=liveScene;this.refresh=refresh;this.objectLightingActive=objectLightingActive;this.scene=null;this.rigs=null;this.resources=null;this.releases=[];this.generation=0;this.status={state:'disabled'};}
 sync(local,rigs,worldPass){
  // NativeObjectLighting may own these same hooks. The two experimental
  // bridges never share a material, regardless of which flag changed first.
  if(globalThis.window?.HaloPrototype?.objectLighting===true||this.objectLightingActive()){
   if(this.scene||this.resources||this.pending)this.dispose();
   this.status={state:'unsupported',reason:'Sentinel foreground source route is mutually exclusive with objectLighting'};
   return;
  }
  if(this.scene===local&&this.rigs?.gun===rigs?.gun&&this.rigs?.arms===rigs?.arms)return;
  this.dispose();
  if(!local||!worldPass||!rigs?.gun||!rigs?.arms||rigs.gun.data?.tag!=='objects\\weapons\\support_low\\sentinel_gun\\fp_sentinel_gun\\fp_sentinel_gun')return;
  this.scene=local;this.rigs=rigs;this.status={state:'loading'};const generation=this.generation;
  this.pending=this.prepare(local,rigs,worldPass,generation).catch(error=>{
   if(generation===this.generation){this.status={state:'unsupported',reason:error.message};this.refresh();}
  });
 }
 async prepare(local,rigs,worldPass,generation){
  const query=local.scene?.nativeLightingQuery;
  if(query?.schema!=='mcc-native-lighting-query/v1'||!/^query-[a-zA-Z0-9-]+\.json$/.test(query.manifest))throw Error('Foreground source query unavailable');
  const read=async file=>{const response=await fetch(new URL(file,local.sourceUrl));if(!response.ok)throw Error('Foreground source '+file+' unavailable');return response.json();};
  const manifest=await read(query.manifest);
  if(manifest.mapSha256!==local.scene.sourceMapHash)throw Error('Foreground source map identity mismatch');
  const bindings=await read('query-object-bindings.json');
  const plan=planSentinelForegroundMaterials(bindings,manifest.mapSha256);
  const byRig={gun:rigs.gun,arms:rigs.arms};
  const destinations=plan.map(item=>{
   const matches=byRig[item.rig].data.materials.map((source,index)=>({source,index})).filter(row=>row.source.name===item.name&&row.source.id>=0);
   if(matches.length!==1||byRig[item.rig].data.tag!==item.model)throw Error('Foreground model/material mismatch: '+item.name);
   const index=matches[0].index,mesh=byRig[item.rig].bodyMeshes.find(mesh=>mesh.geometry.groups.some(group=>group.materialIndex===index));
   if(!mesh)throw Error('Foreground shader has no presented mesh: '+item.name);
   const geometry=mesh.geometry,positions=geometry.getAttribute?.('position'),tangent=geometry.getAttribute?.('nativeTangent'),binormal=geometry.getAttribute?.('nativeBinormal');
   const authoredBasis=!!(item.rig==='arms'&&positions&&tangent&&binormal&&tangent.count===positions.count&&binormal.count===positions.count);
   return {rig:byRig[item.rig],index,mesh,original:byRig[item.rig].materials[index],authoredBasis};
  });
  if(destinations.some(row=>!row.original?.isMeshStandardMaterial))throw Error('Foreground display material incompatible with source route');
  // Object lighting eagerly prepares reflection cubes. This bridge needs only
  // the selected five shader textures and preserves source mip chains.
  const resources=await loadMaterialResources({sourceUrl:local.sourceUrl,gl:local.gl,scene:{reflections:null}},[]);
  try{await Promise.all(plan.map(item=>resources.ensure(item.binding)));}
  catch(error){resources.dispose();throw error;}
  if(generation!==this.generation){resources.dispose();return;}
  if(globalThis.window?.HaloPrototype?.objectLighting===true||this.objectLightingActive()){resources.dispose();throw Error('Foreground source route superseded by objectLighting');}
  const candidates=[];
  try{
   if(typeof this.renderer.compileAsync!=='function')throw Error('Foreground shader precompile unavailable');
   for(const texture of new Set([...resources.textures.values(),...resources.dataTextures.values()]))prepareNativeTexture(this.renderer,texture);
   const scratch=new T.Scene();
   for(const [index,item]of plan.entries()){
    const row=destinations[index],candidate=row.original.clone();
    let release;
    try{release=install(candidate,item,resources,row.authoredBasis);}
    catch(error){candidate.dispose();throw error;}
    candidates.push({row,candidate,release});
    worldPass.register(candidate);
    const mesh=new T.SkinnedMesh(row.mesh.geometry,candidate);mesh.bind(row.rig.skeleton,row.mesh.bindMatrix);scratch.add(mesh);
   }
   await this.renderer.compileAsync(scratch,this.camera,this.liveScene);
   const gl=this.renderer.getContext();
   for(const {candidate}of candidates){
    const program=this.renderer.properties.get(candidate).currentProgram?.program;
    if(!program||gl.getProgramParameter(program,gl.LINK_STATUS)!==true)throw Error('Foreground shader link failed');
   }
   if(generation!==this.generation||globalThis.window?.HaloPrototype?.objectLighting===true||this.objectLightingActive())throw Error('Foreground source preparation cancelled or superseded');
   // The displayed material array is shared by all meshes of each rig. Swap
   // only after every actual skinned shader has linked, so a partial route
   // cannot darken either the gun or the arms.
   for(const {row,candidate,release}of candidates){
    row.rig.materials[row.index]=candidate;
    this.releases.push(()=>{if(row.rig.materials[row.index]===candidate)row.rig.materials[row.index]=row.original;release();candidate.dispose();});
   }
  }catch(error){for(const {release,candidate}of candidates){release();candidate.dispose();}resources.dispose();throw error;}
  this.resources=resources;this.status={state:'linked-diagnostic',mapSha256:manifest.mapSha256,materials:plan.map(item=>item.name),
   normalBasis:destinations.map((row,index)=>({material:plan[index].name,basis:row.authoredBasis?'authored-skinned':'derivative'})),
   scope:'source albedo/detail/change; selected authored arm and derivative gun detail bump; Three lighting',nativeFrameParity:false,coldDrawReady:false};
  this.updateColors();this.refresh();
 }
 updateColors(){
  const colors=this.rigs?.arms?.root.userData.nativeChangeColors;
  const metal=this.rigs?.arms?.materials.find(material=>material.userData.sentinelForeground?.shader.endsWith('\\efp_mp_arms_metal'));
  const uniforms=metal?.userData.sentinelForeground?.uniforms;
  if(!uniforms)return;
  for(let i=0;i<2;i++)uniforms.sentinelColors.value[i].fromArray(colors?.[i]??[1,1,1]);
 }
 dispose(){this.generation++;for(const release of this.releases)release();this.releases=[];this.resources?.dispose();this.resources=null;this.scene=null;this.rigs=null;this.pending=null;this.status={state:'disabled'};}
}
