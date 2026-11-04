import * as T from './three.module.js';
import {loadMaterialResources} from './native-material-resources.js';
import {prepareNativeTexture} from './native-texture-dds.js';
import {eliteShaderPrefix,eliteSourceUniforms,resetEliteSources} from './armor.js';

// Inputs of the object-probe-off Elite albedo route (armor.js installEliteAlbedo),
// read from the loaded map's prepared scene for every Elite shader the installed
// mp_elite model references. A shader draws through the route only when that map
// binds it as two_change_color with base, detail and change-color bitmaps.
const eliteModel='objects\\characters\\elite\\mp_elite\\mp_elite';
const slots=['base_map','detail_map','change_color_map'];

export function planEliteSourceAlbedo(bindings){
 if(!Array.isArray(bindings?.models)||!Array.isArray(bindings?.materials))throw Error('Elite source bindings unavailable');
 const model=bindings.models.find(row=>row.tag===eliteModel);
 if(!model)return {entries:[],skipped:[{shader:eliteModel,reason:'model absent from this map'}]};
 const materials=new Map(bindings.materials.map(row=>[row.tagId,row])),entries=[],skipped=[],seen=new Set();
 for(const ref of model.materials??[]){
  if(ref?.group!=='rmsh'||typeof ref.name!=='string'||!ref.name.startsWith(eliteShaderPrefix)||seen.has(ref.name))continue;
  seen.add(ref.name);
  const skip=reason=>skipped.push({shader:ref.name,reason});
  const source=materials.get(ref.id),binding=source?.binding;
  if(source?.tag!==ref.name||source.unsupported||source.texturePreparation==='outside-runtime-catalog'||
     binding?.schema!=='mcc-material-parameters/v1'||binding.sourceTag!==ref.name||binding.sourceGroup!=='rmsh'){skip('unprepared shader');continue;}
  const albedo=binding.categories?.find(row=>row.name==='albedo')?.value;
  if(albedo!=='two_change_color'){skip('albedo '+albedo);continue;}
  const bySlot=new Map(source.textures?.map(slot=>[slot.name,slot])??[]);
  const textures=slots.map(name=>bySlot.get(name));
  const invalid=slots.find((name,i)=>{
   const slot=textures[i],r=slot?.resource;
   return !r||!/^query-object-texture-\d+\.(dds|png)$/.test(r.file)||Number(r.file.match(/-(\d+)\./)?.[1])!==r.tagId||
    !/^[a-f0-9]{64}$/.test(r.sha256)||!Number.isFinite(r.gamma)||r.gamma<0.5||r.gamma>3||
    !Array.isArray(slot.transform)||slot.transform.length!==4||!slot.transform.every(Number.isFinite);
  });
  if(invalid){skip('missing or invalid '+invalid);continue;}
  entries.push({shader:ref.name,sourceTagId:source.tagId,textures,binding:{...binding,textures}});
 }
 return {entries,skipped};
}

export class EliteSourceAlbedo {
 constructor(renderer){this.renderer=renderer;this.scene=null;this.resources=null;this.generation=0;this.status={state:'disabled'};}
 sync(local){
  if(this.scene===local)return;
  this.dispose();
  if(!local)return;
  this.scene=local;this.status={state:'loading'};const generation=this.generation;
  this.prepare(local,generation).catch(error=>{if(generation===this.generation)this.status={state:'unsupported',reason:error.message};});
 }
 async prepare(local,generation){
  const query=local.scene?.nativeLightingQuery;
  if(query?.schema!=='mcc-native-lighting-query/v1'||!/^query-[a-zA-Z0-9-]+\.json$/.test(query.manifest))throw Error('Elite source query unavailable');
  const read=async file=>{const response=await fetch(new URL(file,local.sourceUrl));if(!response.ok)throw Error('Elite source '+file+' unavailable');return response.json();};
  const manifest=await read(query.manifest);
  if(manifest.mapSha256!==local.scene.sourceMapHash)throw Error('Elite source map identity mismatch');
  const plan=planEliteSourceAlbedo(await read('query-object-bindings.json'));
  const resources=await loadMaterialResources({sourceUrl:local.sourceUrl,gl:local.gl,scene:{reflections:null}},[],{topOriginUv:true});
  try{await Promise.all(plan.entries.map(entry=>resources.ensure(entry.binding)));}
  catch(error){resources.dispose();throw error;}
  if(generation!==this.generation){resources.dispose();return;}
  for(const texture of new Set(resources.textures.values()))prepareNativeTexture(this.renderer,texture);
  // Same view and transform rules as NativeObjectLighting for these slots.
  try{
   for(const entry of plan.entries){
    const uniforms=eliteSourceUniforms(entry.shader,T);
    for(const [i,label]of ['Base','Detail','Change'].entries()){
     const slot=entry.textures[i],texture=resources.textures.get(slot.resource.file);
     if(!texture)throw Error('Missing prepared Elite source '+entry.shader+'/'+slots[i]);
     const transform=[...slot.transform];
     if(texture.userData.nativeSource?.flipSampleY){transform[1]=-transform[1];transform[3]=1-transform[3];}
     uniforms['elite'+label+'Map'].value=texture;uniforms['elite'+label+'Transform'].value.fromArray(transform);
     uniforms['elite'+label+'Gamma'].value=texture.userData.nativeTransfer?1:slot.resource.gamma;
    }
    uniforms.eliteActive.value=true;
   }
  }catch(error){resetEliteSources();resources.dispose();throw error;}
  this.resources=resources;
  this.status={state:'ready',mapSha256:manifest.mapSha256,shaders:plan.entries.map(entry=>entry.shader.slice(eliteShaderPrefix.length)),skipped:plan.skipped};
 }
 dispose(){this.generation++;resetEliteSources();this.resources?.dispose();this.resources=null;this.scene=null;this.status={state:'disabled'};}
}
