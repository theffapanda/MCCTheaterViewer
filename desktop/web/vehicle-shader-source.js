// Exact-map shader source resolver. The caller must supply the captured native
// pass/entry selection; this module never chooses a vehicle shader by name.
(function(root){'use strict';
const common=typeof module!=='undefined'&&module.exports;
const programs=common?require('./halo3-actor-programs.js'):root.Halo3ActorPrograms;
function create({catalog,mapSha256,readProgram}){
 if(catalog?.schema!=='halo3-native-actor-shader-catalog/v1'||catalog.mapSha256!==mapSha256||typeof readProgram!=='function'||!programs)throw Error('Exact-map vehicle shader catalog and program reader required');
 const selector=programs.create(catalog),cache=new Map();
 async function load(selected){
  const original=catalog.programs.find(tag=>tag.id===selected.tag)?.data.Shaders[selected.index];
  if(selected.mapSha256!==mapSha256||!selected.file||selected.dxbcSha256!==original?.PCShaderBytecode?.sha256)throw Error('Selected native shader lacks exact-map translated source');
  const key=mapSha256+':'+selected.file;
  if(!cache.has(key))cache.set(key,Promise.resolve().then(()=>readProgram(selected.file,mapSha256)).then(source=>{
   if(source?.mapSha256!==mapSha256||source.dxbcSha256!==selected.dxbcSha256||source.stage!==selected.stage||typeof source.source!=='string')throw Error('Translated native shader source identity mismatch');
   return source;
  }).catch(error=>{cache.delete(key);throw error;}));
  return {...selected,program:await cache.get(key)};
 }
 return Object.freeze({pixel:(tagId,entryPoint,offset)=>load(selector.pixel(tagId,entryPoint,offset)),globalVertex:(tagId,vertexType,entryPoint,customCompiled)=>load(selector.globalVertex(tagId,vertexType,entryPoint,customCompiled))});
}
const api={create};if(common)module.exports=api;else root.Halo3VehicleShaderSource=api;
})(typeof globalThis!=='undefined'?globalThis:this);
