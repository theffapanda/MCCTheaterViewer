/* Runtime bridge from exact film pose samples and original map resources.
 * Selected sections/parts must come from the native visibility/variant path. */
(function(root){'use strict';
const common=typeof module!=='undefined'&&module.exports;
const geometry=common?require('./halo3-actor-geometry.js'):root.Halo3ActorGeometry;
const palette=common?require('./halo3-actor-palette.js'):root.Halo3ActorPalette;
class Halo3NativeActorInputs{
 constructor({manifest,modelId,poses,casters,loadBuffer,filmSha256}){
  const model=manifest?.models?.find(m=>m.id===modelId),source=poses?.manifest;
  if(manifest?.schema!=='halo3-native-actor-geometry/v1'||source?.schema!=='native-theater-poses/v1'||!model||manifest.mapHash!==source?.mapSha256||filmSha256!==source?.filmSha256)throw Error('Native actor inputs require matching map and film');
  if(model.bounds.length!==1)throw Error('Explicit native compression-bound selection required');
  if(model.nodes.length!==source.nodeCount||model.nodes.some((n,i)=>n.name!==source.skeleton[i]?.name||n.parent!==source.skeleton[i]?.parent))throw Error('Native actor skeleton mismatch');
  if(typeof casters?.createMesh!=='function'||typeof loadBuffer!=='function')throw Error('Native caster owner and resource loader required');
  this.model=model;this.poses=poses;this.casters=casters;this.loadBuffer=loadBuffer;this.parts=new Map();
 }
 async prepare(selections){
  for(const {section,part}of selections){
   if(!Number.isInteger(section)||!Number.isInteger(part)||part<0)throw Error('Explicit native section/part selection required');
   const key=section+':'+part;if(this.parts.has(key))continue;
   const descriptor=await geometry.meshDescriptor(this.model,section,part,this.loadBuffer);
   this.parts.set(key,this.casters.createMesh(descriptor));
  }
 }
 sample(track,seconds,{selections,viewRows,transformEnabled}){
  if(viewRows?.length!==16||![...viewRows].every(Number.isFinite)||typeof transformEnabled!=='boolean'||!Array.isArray(selections))throw Error('Resolved native caster frame required');
  const sample=this.poses.sample(track,seconds);if(!sample)return null;
  const sectionPalettes=new Map(),draws=[];
  for(const {section,part}of selections){
   const mesh=this.parts.get(section+':'+part),source=this.model.meshes.find(m=>m.index===section);
   if(!mesh||!source)throw Error('Native actor part has not been prepared');
   if(!sectionPalettes.has(section))sectionPalettes.set(section,palette.palette(this.model,sample.values,source));
   draws.push({mesh,skinned:source.vertexFormat===2,transformEnabled,viewRows:new Float32Array(viewRows),nodeRows:sectionPalettes.get(section),compression:geometry.compression(this.model.bounds[0])});
  }
  return{frame:sample.frame,draws};
 }
 // GPU resources belong to the injected caster pass and follow its lifecycle.
}
if(common)module.exports=Halo3NativeActorInputs;root.Halo3NativeActorInputs=Halo3NativeActorInputs;
})(typeof window!=='undefined'?window:globalThis);
