// Original decoded Halo 3 vehicle base clips for the visible film reconstruction.
// Callers supply a clip frame. This sampler does not infer native channel state,
// timing or a final node pose and must not feed the native vehicle frame gate.
(function(root){'use strict';
const finite=Number.isFinite;
const near=(a,b)=>finite(a)&&finite(b)&&Math.abs(a-b)<1e-5;
const components={translation:['Translations','TranslationKeyFrames'],rotation:['Rotations','RotationKeyFrames'],scale:['Scales','ScaleKeyFrames']};
function normalized(q){const length=Math.hypot(...q);if(!finite(length)||length<1e-8)throw Error('Invalid authored vehicle quaternion');return q.map(v=>v/length);}
function slerp(a,b,t){
 a=normalized(a);b=normalized(b);let dot=a.reduce((sum,v,i)=>sum+v*b[i],0);
 if(dot<0){b=b.map(v=>-v);dot=-dot;}
 if(dot>.9995)return normalized(a.map((v,i)=>v+(b[i]-v)*t));
 const theta=Math.acos(Math.max(-1,Math.min(1,dot))),sin=Math.sin(theta);
 return normalized(a.map((v,i)=>v*Math.sin((1-t)*theta)/sin+b[i]*Math.sin(t*theta)/sin));
}
// A node's row among the static / animated channels = the set flags before it. Counted once per flags array (11-28: per
// node per sample this was O(nodes) each, the bulk of seatClip's cost); the decoded clip arrays are not modified.
const flagRows=new WeakMap();
function flagRow(flags,node){let rows=flagRows.get(flags);if(!rows){rows=new Int32Array(flags.length);let n=0;for(let i=0;i<flags.length;i++){rows[i]=n;if(flags[i])n++;}flagRows.set(flags,rows);}return rows[node];}
function sourceComponents(data,kind,node){
 const [field,keyField]=components[kind],staticFlags=data.staticFlags?.[kind],animatedFlags=data.animatedFlags?.[kind];
 if(!Array.isArray(staticFlags)||!Array.isArray(animatedFlags)||staticFlags.length!==data.nodes||animatedFlags.length!==data.nodes)throw Error('Invalid vehicle clip flags');
 if(staticFlags[node]&&animatedFlags[node])throw Error('Conflicting vehicle clip flags');
 if(staticFlags[node]){const index=flagRow(staticFlags,node);return {keys:[0],values:data.staticData?.[field]?.[index]};}
 if(animatedFlags[node]){const index=flagRow(animatedFlags,node);return {keys:data.animationData?.[keyField]?.[index],values:data.animationData?.[field]?.[index]};}
 return null;
}
function sampleComponent(data,kind,node,frame){
 const channel=sourceComponents(data,kind,node);if(!channel)return null;
 if(!Array.isArray(channel.keys)||!Array.isArray(channel.values)||!channel.values.length||channel.keys.length!==channel.values.length)throw Error('Invalid decoded vehicle clip channel');
 let a=0;while(a+1<channel.keys.length&&channel.keys[a+1]<=frame)a++;
 const b=Math.min(a+1,channel.keys.length-1),span=channel.keys[b]-channel.keys[a],t=a===b||span<=0?0:Math.max(0,Math.min(1,(frame-channel.keys[a])/span));
 const vector=value=>kind==='rotation'?[value.X,value.Y,value.Z,value.W]:kind==='translation'?[value.X*.01,value.Y*.01,value.Z*.01]:value;
 const first=vector(channel.values[a]),second=vector(channel.values[b]);
 if(kind==='rotation')return slerp(first,second,t);
 if(kind==='translation')return first.map((v,i)=>v+(second[i]-v)*t);
 return first+(second-first)*t;
}
function modelNodes(model){return model?.render?.nodes??model?.nodes??null;}
// The bind check per (model nodes, default nodes) pair: both are loaded data that nothing modifies.
const bindChecks=new WeakMap();
function exactModelBind(nodes,defaults){
 if(!Array.isArray(nodes)||!Array.isArray(defaults))return exactModelBindCheck(nodes,defaults);
 let byDefaults=bindChecks.get(nodes);if(!byDefaults){byDefaults=new WeakMap();bindChecks.set(nodes,byDefaults);}
 let ok=byDefaults.get(defaults);if(ok===undefined){ok=exactModelBindCheck(nodes,defaults);byDefaults.set(defaults,ok);}return ok;
}
function exactModelBindCheck(nodes,defaults){
 return Array.isArray(nodes)&&nodes.length===defaults.length&&nodes.every((node,i)=>{
  const base=defaults[i],rawName=node.Name??node.name,name=typeof rawName==='string'?rawName:rawName?.key,parent=node.ParentNode??node.parent;
  const p=node.DefaultTranslation??node.defaultTranslation??node.translation;
  const q=node.DefaultRotation??node.defaultRotation??node.rotation;
  const s=node.DefaultScale??node.defaultScale??node.scale;
  return name===base.Name&&parent===base.ParentNode&&Array.isArray(p)&&Array.isArray(q)&&p.length===3&&q.length===4&&
   p.every((v,k)=>near(v,[base.Translation.X,base.Translation.Y,base.Translation.Z][k]))&&
   q.every((v,k)=>near(v,[base.Rotation.X,base.Rotation.Y,base.Rotation.Z,base.Rotation.W][k]))&&near(s,base.Scale);
 });
}
function create(catalog){
 if(catalog?.schema!=='halo3-vehicle-opening-clips/v1'||!/^[a-f0-9]{64}$/.test(catalog.mapSha256)||!Array.isArray(catalog.entries))throw Error('Exact-map vehicle opening clip catalog required');
 const bindings=new Map();
 for(const entry of catalog.entries){
  if(!Array.isArray(entry.defaultNodes)||!Array.isArray(entry.clips))throw Error('Invalid vehicle clip graph');
  for(const binding of entry.bindings){if(bindings.has(binding.definitionId))throw Error('Duplicate vehicle animation binding');bindings.set(binding.definitionId,{entry,binding});}
 }
 function sample({definitionId,renderModelTagId,model,action,frame}){
  const route=bindings.get(definitionId);if(!route||route.binding.renderModelTagId!==renderModelTagId)return null;
  if(!exactModelBind(modelNodes(model),route.entry.defaultNodes))return null;
  if(action!=='opening'&&action!=='closing')return null;
  const clip=route.entry.clips.find(c=>c.name.endsWith(':'+action));if(!clip)return null;
  if(!finite(frame)||frame<0||frame>clip.frames-1)return null;
  const data=clip.data,defaults=route.entry.defaultNodes;
  if(data?.schema!=='installed-animation-decoded/v1'||data.animationType!=='Base'||data.nodes!==defaults.length||data.frames!==clip.frames||data.index!==clip.index||data.name!==clip.name)throw Error('Vehicle decoded clip does not match source record');
  const nodes=defaults.map((base,index)=>{
   const p=sampleComponent(data,'translation',index,frame),q=sampleComponent(data,'rotation',index,frame),s=sampleComponent(data,'scale',index,frame);
   const translation=p??[base.Translation.X,base.Translation.Y,base.Translation.Z];
   const rotation=q??[base.Rotation.X,base.Rotation.Y,base.Rotation.Z,base.Rotation.W];
   const scale=s??base.Scale;
   if(!translation.every(finite)||!rotation.every(finite)||!finite(scale))throw Error('Nonfinite vehicle clip node');
   return {name:base.Name,parent:base.ParentNode,translation,rotation,scale,animated:{translation:!!p,rotation:!!q,scale:s!==null}};
  });
  return {schema:'halo3-visible-vehicle-clip-pose/v1',mapSha256:catalog.mapSha256,definitionId,renderModelTagId,graphId:route.entry.graphId,clip:clip.name,frame,frameCount:clip.frames,nodes,
   provenance:{source:'extracted-decoded-jmad',graphFile:route.entry.graphFile,graphSha256:route.entry.graphSha256,resourceFile:clip.sourceFile,resourceSha256:clip.resourceSha256,bind:'exact-map-render-model-default-nodes',timing:'caller-supplied-reconstruction',nativeVerified:false}};
 }
 // The clip's frame count where sample(..., frame 0) gives a pose, else null (seat clips need only the lengths of both clips).
 function frameCount({definitionId,renderModelTagId,model,action}){
  const route=bindings.get(definitionId);if(!route||route.binding.renderModelTagId!==renderModelTagId)return null;
  if(!exactModelBind(modelNodes(model),route.entry.defaultNodes))return null;
  if(action!=='opening'&&action!=='closing')return null;
  const clip=route.entry.clips.find(c=>c.name.endsWith(':'+action));if(!clip)return null;
  if(!finite(0)||0>clip.frames-1)return null;
  const data=clip.data,defaults=route.entry.defaultNodes;
  if(data?.schema!=='installed-animation-decoded/v1'||data.animationType!=='Base'||data.nodes!==defaults.length||data.frames!==clip.frames||data.index!==clip.index||data.name!==clip.name)throw Error('Vehicle decoded clip does not match source record');
  return clip.frames;
 }
 return {mapSha256:catalog.mapSha256,sample,frameCount,entryFor:definitionId=>bindings.get(definitionId)?.entry??null,bindings:[...bindings.keys()]};
}
const api={create,exactModelBind};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.HaloVehicleAnimations=api;
})(globalThis);
