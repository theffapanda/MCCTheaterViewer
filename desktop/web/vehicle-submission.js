// Resolve only the render-model regions selected by the native frame owner.
// A vehicle needs its own captured final node pose before any draw is emitted.
(function(root){'use strict';
const common=typeof module!=='undefined'&&module.exports;
const palette=common?require('./halo3-actor-palette.js'):root.Halo3ActorPalette;
const geometry=common?require('./halo3-actor-geometry.js'):root.Halo3ActorGeometry;
function resolveVehicleParts(asset,frame){
 if(asset?.schema!=='halo3-vehicle-asset/v1'||frame?.schema!=='halo3-vehicle-frame/v1'||asset.mapSha256!==frame.mapSha256||asset.definitionId!==frame.assetRef?.definitionId||asset.modelTagId!==frame.assetRef?.modelTagId)return null;
 const model=asset.model,variant=asset.authoredVariants?.find(v=>v.name===frame.selection?.variant),regions=frame.selection?.regions;
 if(model?.id!==asset.modelTagId||!variant||!Array.isArray(model.regions)||!Array.isArray(regions)||regions.length===0)return null;
 const selected=new Map();
 for(const row of regions){
  if(!Number.isInteger(row?.index)||row.index<0||row.index>=model.regions.length||!Number.isInteger(row.permutation)||row.permutation< -1||selected.has(row.index))return null;
  selected.set(row.index,row.permutation);
 }
 const output=[];
 for(let index=0;index<model.regions.length;index++){
  const region=model.regions[index],authored=variant.regions?.find(r=>r.renderModelRegionIndex===index);
  if(!authored){if(selected.has(index)&&selected.get(index)!==-1)return null;continue;}
  if(!selected.has(index))return null;
  const allowed=new Set(authored.permutations?.flatMap(p=>[p.renderModelPermutationIndex,...(p.states??[]).map(s=>s.ModelPermutationIndex)])??[]);
  if(!allowed.has(selected.get(index)))return null;
  if(selected.get(index)===-1)continue;
  const permutation=region.permutations?.[selected.get(index)];
  if(!permutation||!Number.isInteger(permutation.start)||!Number.isInteger(permutation.count)||permutation.start<0||permutation.count<0||permutation.start+permutation.count>model.meshes.length)return null;
  for(let offset=0;offset<permutation.count;offset++){
   const section=model.meshes[permutation.start+offset];
   if(!section||!Array.isArray(section.parts)||section.parts.some(p=>!asset.materials?.some(m=>m.index===p.material)))return null;
   output.push({region:index,permutation:selected.get(index),section:section.index,parts:section.parts.map((p,part)=>({part,material:p.material}))});
  }
 }
 return output;
}
function submitVehicleDraw({asset,frame,submit}){
 const parts=resolveVehicleParts(asset,frame);
 const pose=frame?.finalNodePose;
 if(!parts||!pose||typeof submit!=='function'||!palette||!geometry)return null;
 const transform=frame.transform;
 if(![transform?.position,transform?.orientation].every((v,i)=>Array.isArray(v)&&v.length===(i===0?3:4)&&v.every(Number.isFinite))||!Number.isFinite(transform.scale))return null;
 if(pose.source!=='native-final-node-pose'||pose.mapSha256!==frame.mapSha256||pose.instanceId!==frame.instanceId||pose.captureEpoch!==frame.frame?.captureEpoch||pose.runtimeGeneration!==frame.runtimeGeneration||!(pose.values instanceof Float32Array)||pose.values.length!==asset.model.nodes.length*13||!pose.values.every(Number.isFinite))return null;
 if(asset.model.bounds?.length!==1)return null;
 const jobs=[];
 for(const selected of parts){
  const section=asset.model.meshes.find(m=>m.index===selected.section);
  if(!section)return null;
  const nodeRows=palette.palette(asset.model,pose.values,section),compression=geometry.compression(asset.model.bounds[0]);
  for(const part of selected.parts)jobs.push({schema:'halo3-vehicle-draw-job/v1',instanceId:frame.instanceId,modelTagId:asset.modelTagId,section:selected.section,part:part.part,skinned:section.vertexFormat===2,material:asset.materials.find(m=>m.index===part.material),nodeRows,compression,transform:frame.transform,attachment:frame.attachment??null,frame:frame.frame});
 }
 for(const job of jobs)submit(job);
 return jobs.length;
}
class VehicleMeshResources{
 constructor(gl,loadBuffer){if(!gl||typeof loadBuffer!=='function')throw Error('Native vehicle GL context and resource reader required');this.gl=gl;this.loadBuffer=loadBuffer;this.bytes=new Map();this.meshes=new Map();this.generation=0;}
 async prepare(asset,frame){
  const jobs=[];if(submitVehicleDraw({asset,frame,submit:job=>jobs.push(job)})===null)return null;
  const generation=this.generation;
  const load=record=>{
   const key=asset.mapSha256+':'+record.file;
   if(!this.bytes.has(key))this.bytes.set(key,Promise.resolve().then(()=>this.loadBuffer(record,asset.mapSha256)).catch(error=>{this.bytes.delete(key);throw error;}));
   return this.bytes.get(key);
  };
  const prepared=[];
  for(const job of jobs){
   const key=asset.mapSha256+':'+asset.modelTagId+':'+job.section+':'+job.part;
   if(!this.meshes.has(key)){
    const promise=geometry.meshDescriptor(asset.model,job.section,job.part,load).then(descriptor=>{
     if(this.generation!==generation)return null;
     return new geometry.ActorMesh(this.gl,descriptor);
    }).catch(error=>{this.meshes.delete(key);throw error;});
    this.meshes.set(key,promise);
   }
   const mesh=await this.meshes.get(key);
   if(!mesh||this.generation!==generation)return null;
   prepared.push({...job,mesh});
  }
  return prepared;
 }
 async draw({asset,frame,isCurrent,bind}){
  // bind owns the selected native program, material constants/textures and
  // shared target/raster state. No generic shader is substituted here.
  if(typeof isCurrent!=='function'||typeof bind!=='function'||!isCurrent(frame))return null;
  const jobs=await this.prepare(asset,frame);
  if(!jobs||!isCurrent(frame))return null;
  let drawn=0;
  for(const job of jobs){if(!isCurrent(frame))return null;bind(job);job.mesh.draw();drawn++;}
  return drawn;
 }
 dispose(){this.generation++;for(const promise of this.meshes.values())promise.then(mesh=>mesh?.dispose()).catch(()=>{});this.meshes.clear();this.bytes.clear();}
}
const api={resolveVehicleParts,submitVehicleDraw,VehicleMeshResources};if(common)module.exports=api;else root.Halo3VehicleSubmission=api;
})(typeof window!=='undefined'?window:globalThis);
