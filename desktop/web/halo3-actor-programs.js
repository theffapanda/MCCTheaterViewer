/* Original map program lookup. Entry points, vertex type and native custom
 * selection are runtime inputs; this does not select them from preview state. */
(function(root){'use strict';
function create(catalog){
 if(catalog?.schema!=='halo3-native-actor-shader-catalog/v1'||!catalog.mapSha256)throw Error('Original actor shader catalog required');
 function tag(id,group){const t=catalog.programs.find(t=>t.id===id);if(!t||t.group!==group)throw Error('Original shader tag missing');return t;}
 function resolve(t,index){if(!Number.isInteger(index)||index<0||index>=t.data.Shaders.length)throw Error('Native compiled shader index missing');const p=t.data.Shaders[index];if(!p.translated)throw Error('Original actor shader variant is not translated');return {...p.translated,dxbcSha256:p.PCShaderBytecode.sha256,tag:t.id,index,constantTable:p.PCConstantTable};}
 function pixel(tagId,entryPoint,offset){const t=tag(tagId,'pixl'),entry=t.data.EntryPointShaders[entryPoint];if(!Number.isInteger(entryPoint)||entryPoint<0||!entry||!Number.isInteger(offset)||offset<0||offset>=entry.Count)throw Error('Native pixel entry point and offset required');return {...resolve(t,entry.Offset+offset),entryPoint,passOffset:offset};}
 function globalVertex(tagId,vertexType,entryPoint,customCompiled){const t=tag(tagId,'glvs'),entry=t.data.VertexTypes[vertexType]?.EntryPoints[entryPoint];if(!Number.isInteger(vertexType)||!Number.isInteger(entryPoint)||!entry||typeof customCompiled!=='boolean')throw Error('Native vertex type, entry point and custom selection required');if(entry.CategoryDependency.length)throw Error('Native vertex category-dependent selection requires its producer');return resolve(t,customCompiled?entry.CustomCompiledShaderIndex:entry.ShaderIndex);}
 return Object.freeze({pixel,globalVertex});
}
const api={create};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.Halo3ActorPrograms=api;
})(typeof globalThis!=='undefined'?globalThis:this);
