/* Original map resource layout. Selection and native pose palettes are supplied
 * by the caller; this adapter does not infer actor eligibility or permutations. */
(function(root){'use strict';
function vertexInput(inputs,signature){
 if(!Array.isArray(inputs)||typeof signature?.semantic!=='string'||!Number.isInteger(signature.semanticIndex)||signature.semanticIndex<0)throw Error('Original vertex input signature required');
 const names=[signature.semantic+signature.semanticIndex];if(signature.semanticIndex===0)names.push(signature.semantic);
 const matches=inputs.filter(input=>input.used&&names.includes(input.name));
 if(matches.length!==1)throw Error('Missing or ambiguous native vertex semantic '+signature.semantic+signature.semanticIndex);
 return matches[0];
}
function compression(bounds){
 const fields=['XBounds','YBounds','ZBounds','UBounds','VBounds'];
 if(!bounds||fields.some(k=>!Number.isFinite(bounds[k]?.Min)||!Number.isFinite(bounds[k]?.Length)))throw Error('Native model compression bounds required');
 return new Float32Array([bounds.XBounds.Length,bounds.YBounds.Length,bounds.ZBounds.Length,1,bounds.XBounds.Min,bounds.YBounds.Min,bounds.ZBounds.Min,0,bounds.UBounds.Length,bounds.VBounds.Length,bounds.UBounds.Min,bounds.VBounds.Min]);
}
async function meshDescriptor(model,sectionIndex,partIndex,load,{shading=false}={}){
 const section=model.meshes.find(m=>m.index===sectionIndex),part=section?.parts[partIndex];
 if(!part||![1,2].includes(section.vertexFormat)||section.indexFormat!=='TriangleStrip')throw Error('Supported native section and explicit part required');
 const buffers=[],bufferIdentities=[],attributes=[],files=new Map();
 const channels=[['PositionChannels',0,5123,4,false],['TextureCoordinateChannels',1,5123,2,false],['BlendIndexChannels',5,5121,4,true],['BlendWeightChannels',6,5121,4,false]];
 if(shading)channels.push(['NormalChannels',2,5122,4,false],['TangentChannels',3,5122,4,false],['BinormalChannels',4,5122,4,false]);
 for(const[name,location,type,size,integer]of channels){
  if(section.vertexFormat===1&&location>=5)continue;
  const channel=section.channels[name]?.[0];
  const expectedType=location===0?'UInt16N4':location===1?'UInt16N2':location<5?'Int16N4':location===5?'UByte4':'UByteN4';
  if(!channel||!channel.type.endsWith('['+`Reclaimer.Geometry.Vectors.${expectedType}`+']')||channel.count!==section.vertexCount)throw Error('Unsupported native channel '+name);
  let buffer=files.get(channel.file);
  if(buffer===undefined){const bytes=await load(channel);if(bytes.byteLength!==channel.bytes)throw Error('Native vertex buffer length mismatch');buffer=buffers.length;files.set(channel.file,buffer);buffers.push(bytes);bufferIdentities.push(channel.sha256||null);}
  attributes.push({location,buffer,size,type,integer,normalized:!integer,stride:channel.stride,offset:channel.start+channel.offset});
 }
 const index=section.indices;
 if(index.stride!==2||!Number.isInteger(part.start)||!Number.isInteger(part.count)||part.start<0||part.count<0||part.start+part.count>index.count)throw Error('Unsupported native index range');
 const indices=await load(index),indexOffset=index.start+index.offset+part.start*2;
 if(indices.byteLength!==index.bytes||indexOffset+part.count*2>indices.byteLength)throw Error('Native index buffer length mismatch');
 return{buffers,bufferIdentities,attributes,indices,indexIdentity:index.sha256||null,indexType:5123,topology:5,count:part.count,indexOffset};
}
async function withQuadraticPrt(descriptor,model,sectionIndex,streams,load){
 const section=model.meshes.find(m=>m.index===sectionIndex),mesh=streams?.meshes?.find(m=>m.index===sectionIndex);
 if(streams?.schema!=='halo3-native-model-streams/v1'||streams.model!==model.id||!section||mesh?.prt!=='Quadratic')throw Error('Matching authored quadratic PRT stream required');
 const base=streams.buffers[mesh.vertexBuffers[0]],candidates=mesh.vertexBuffers.map(i=>streams.buffers[i]).filter(b=>b?.format==='QuadraticPrt'),prt=candidates.length===1?candidates[0]:null;
 if(base?.sha256!==section.channels.PositionChannels[0].sha256||prt?.format!=='QuadraticPrt'||prt.stride!==24||prt.count!==section.vertexCount||prt.bytes!==prt.count*24)throw Error('Native PRT resource/geometry mismatch');
 const bytes=await load(prt);if(bytes.byteLength!==prt.bytes)throw Error('Native PRT buffer length mismatch');
 const first=section.vertexFormat===2?7:section.vertexFormat===1?5:-1;if(first<0||descriptor.attributes.some(a=>a.location>=first))throw Error('Unsupported native PRT vertex layout');
 const buffer=descriptor.buffers.length;return {...descriptor,buffers:[...descriptor.buffers,bytes],bufferIdentities:[...(descriptor.bufferIdentities||descriptor.buffers.map(()=>null)),prt.sha256||null],attributes:[...descriptor.attributes,...[0,1,2].map(i=>({location:first+i,buffer,size:4,type:5122,integer:false,normalized:true,stride:24,offset:i*8}))]};
}
// Geometry owns buffer layout only. The frame owner must bind the original
// program, render targets, constants, textures and raster state before draw.
// A context owns immutable GPU storage. Parts retain independent VAOs and ranges.
const contextBuffers=new WeakMap();
function acquireBuffer(gl,target,bytes,identity){
 let targets=contextBuffers.get(gl);if(!targets){targets=new Map();contextBuffers.set(gl,targets);gl.canvas?.addEventListener?.('webglcontextlost',()=>{for(const pool of targets.values())pool.clear();});}
 // WebGL element buffers cannot also serve as vertex buffers, including when
 // an unhashed descriptor supplies the same byte object for both targets.
 let pool=targets.get(target);if(!pool){pool=new Map();targets.set(target,pool);}
 const key=identity?target+':'+identity+':'+bytes.byteLength:bytes;
 let entry=pool.get(key);
 if(entry){entry.refs++;return entry;}
 const buffer=gl.createBuffer();if(!buffer)throw Error('Actor shared buffer allocation failed');
 entry={buffer,refs:1,pool,key};
 try{gl.bindBuffer(target,buffer);gl.bufferData(target,bytes,gl.STATIC_DRAW);pool.set(key,entry);return entry;}catch(error){gl.deleteBuffer(buffer);throw error;}
}
function releaseBuffer(gl,entry){if(--entry.refs===0){gl.deleteBuffer(entry.buffer);if(entry.pool.get(entry.key)===entry)entry.pool.delete(entry.key);}}
class ActorMesh{
 constructor(gl,descriptor){
  const d=descriptor,bytes=value=>value instanceof ArrayBuffer||ArrayBuffer.isView(value);
  if(!d||!Array.isArray(d.buffers)||!d.buffers.every(bytes)||!bytes(d.indices)||d.indexType!==5123||d.topology!==5||!Number.isInteger(d.count)||d.count<0||!Number.isInteger(d.indexOffset)||d.indexOffset<0||d.indexOffset%2||d.indexOffset+d.count*2>d.indices.byteLength)throw Error('Original actor mesh descriptor required');
  const locations=new Set();
  for(const a of d.attributes){if(!Number.isInteger(a.location)||a.location<0||locations.has(a.location)||!Number.isInteger(a.buffer)||!d.buffers[a.buffer]||![5121,5122,5123].includes(a.type)||![2,4].includes(a.size)||!Number.isInteger(a.stride)||a.stride<=0||!Number.isInteger(a.offset)||a.offset<0||a.offset+a.size*(a.type===5121?1:2)>d.buffers[a.buffer].byteLength)throw Error('Invalid original actor attribute layout');locations.add(a.location);}
  this.gl=gl;this.descriptor=d;this.buffers=[];this.vao=null;
  const previousVao=gl.getParameter(gl.VERTEX_ARRAY_BINDING),previousArray=gl.getParameter(gl.ARRAY_BUFFER_BINDING);
  try{
   this.vao=gl.createVertexArray();if(!this.vao)throw Error('Actor vertex array allocation failed');gl.bindVertexArray(this.vao);
   for(const [i,bytes]of d.buffers.entries())this.buffers.push(acquireBuffer(gl,gl.ARRAY_BUFFER,bytes,d.bufferIdentities?.[i]));
   for(const a of d.attributes){gl.bindBuffer(gl.ARRAY_BUFFER,this.buffers[a.buffer].buffer);gl.enableVertexAttribArray(a.location);if(a.integer)gl.vertexAttribIPointer(a.location,a.size,a.type,a.stride,a.offset);else gl.vertexAttribPointer(a.location,a.size,a.type,a.normalized,a.stride,a.offset);}
   const index=acquireBuffer(gl,gl.ELEMENT_ARRAY_BUFFER,d.indices,d.indexIdentity);this.buffers.push(index);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index.buffer);
  }catch(error){this.dispose();throw error;}
  finally{gl.bindVertexArray(previousVao);gl.bindBuffer(gl.ARRAY_BUFFER,previousArray);}
 }
 draw(){if(!this.vao)throw Error('Actor mesh disposed');const gl=this.gl,previous=gl.getParameter(gl.VERTEX_ARRAY_BINDING);try{gl.bindVertexArray(this.vao);gl.drawElements(this.descriptor.topology,this.descriptor.count,this.descriptor.indexType,this.descriptor.indexOffset);}finally{gl.bindVertexArray(previous);}}
 dispose(){for(const entry of this.buffers)releaseBuffer(this.gl,entry);this.buffers=[];if(this.vao)this.gl.deleteVertexArray(this.vao);this.vao=null;}
}
const api={vertexInput,compression,meshDescriptor,withQuadraticPrt,ActorMesh};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3ActorGeometry=api;
})(typeof window!=='undefined'?window:globalThis);
