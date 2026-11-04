// Append the installed Spiker dual clips. Export with crouch-locomotion-exporter
// --graph objects\characters\masterchief\fp\weapons\rifle\fp_spike_rifle\fp_spike_rifle MAP '^first_person:' OUTPUT.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {openArchive} from './asset-archive.cjs';
const input=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
assert.equal(input.graphTag,'objects\\characters\\masterchief\\fp\\weapons\\rifle\\fp_spike_rifle\\fp_spike_rifle');
const archive=openArchive(new URL('../generated/assets.zip',import.meta.url));
const urls=new Map(),url=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
function moduleUrl(name){
 if(urls.has(name))return urls.get(name);
 const file=new URL('../web/slice/'+name,import.meta.url);
 let s=name==='three.module.js'?archive.read('slice/three.core.js').toString():fs.existsSync(file)?fs.readFileSync(file,'utf8'):archive.read('slice/'+name).toString();
 s=s.replace(/from\s*(['"])(\.\/[^'"]+)\1/g,(_,q,p)=>'from '+JSON.stringify(moduleUrl(p.slice(2))));
 const result=url(s);urls.set(name,result);return result;
}
try{
 const T=await import(moduleUrl('three.module.js')),{NativeBodyEvaluator}=await import(moduleUrl('native-body-evaluator.js'));
 const graph={SkeletonNodes:input.skeleton,Animations:input.animationNames.map(Name=>({Name,AnimationData:{}}))};
 const evaluator=new NativeBodyEvaluator(graph,input.resources),nodes=input.skeleton.map(n=>({name:n.Name,parent:n.ParentNodeIndex}));
 assert.deepEqual(input.defaults.map(n=>n.Name),nodes.map(n=>n.name));
 const defaults={nodes,poses:input.defaults.map(n=>({p:new T.Vector3(n.Translation.X,n.Translation.Y,n.Translation.Z),q:new T.Quaternion(n.Rotation.X,n.Rotation.Y,n.Rotation.Z,n.Rotation.W),s:n.Scale}))};
 // camera_control is virtual and absent from both render-model defaults.
 // Every native base authors it; use its decoded idle pose as the nonzero
 // interchange overlay reference so scale ratios cannot become 0 / 0.
 const idle=input.records.find(r=>r.name==='first_person:dual:idle:var1');
 const idleValues=evaluator.sample(idle.index,0);
 for(let i=0;i<nodes.length;i++)if(!defaults.poses[i].s){
  assert.equal(nodes[i].name,'camera_control');assert(!nodes.some(n=>n.parent===i));
  const v=idleValues[i];assert(v.p&&v.q&&v.s>0);
  defaults.poses[i]={p:v.p.clone(),q:v.q.clone(),s:v.s};
 }
 const bundle=JSON.parse(archive.read('slice/assets/spike-rifle-animations.json'));
 assert.deepEqual(bundle.clips['first_person idle.JMM'].nodes.map(({name,parent})=>({name,parent})),nodes,'installed and existing Spiker skeleton');
 const added=[];
 for(const record of input.records.filter(r=>r.name.startsWith('first_person:dual:'))){
  assert.equal(record.status,'decoded');const overlay=record.animationType==='Overlay';
  assert(overlay||record.animationType==='Base');
  const name=record.name.replaceAll(':',' ')+(overlay?'.JMO':'.JMM'),frames=[];
  const append=pose=>{for(const p of pose.poses)frames.push(...p.p.toArray(),...p.q.toArray(),p.s);};
  if(overlay)append(defaults); // interchange overlay reference, then native delta frames
  for(let i=0;i<record.frames;i++)append(overlay?evaluator.layer(defaults,{id:record.index,frame:i}):evaluator.base(defaults,record.index,i));
  const values=Float32Array.from(frames);assert(values.every(Number.isFinite));
  bundle.clips[name]={name,fps:30,frameCount:record.frames+(overlay?1:0),nodes,values:Buffer.from(values.buffer).toString('base64'),native:{mapSha256:input.mapSha256,graphTagId:input.graphTagId,animationIndex:record.index,rawSha256:record.sha256}};
  added.push(name);
 }
 assert.equal(added.length,20);
 const {OriginalAnimations}=await import(moduleUrl('animations.js'));
 const playback=new OriginalAnimations({clips:Object.fromEntries(added.map(n=>[n,bundle.clips[n]]))},{});
 let checked=0,maxPositionError=0;
 for(const name of added){
  const clip=bundle.clips[name],id=clip.native.animationIndex,overlay=name.endsWith('.JMO'),resource=input.resources[id];
  for(let frame=0;frame<resource.frames;frame++){
   const expected=overlay?evaluator.layer(defaults,{id,frame}):evaluator.base(defaults,id,frame);
   const actual=overlay?playback.overlay(evaluator.clone(defaults),name,frame/30):playback.sample(name,frame/30);
   for(let i=0;i<nodes.length;i++){
    const a=actual.poses[i],e=expected.poses[i],distance=a.p.distanceTo(e.p);maxPositionError=Math.max(maxPositionError,distance);
    assert(distance<2e-6,name+' translation '+frame+'/'+i);
    assert(Math.abs(Math.abs(a.q.clone().normalize().dot(e.q.clone().normalize()))-1)<2e-6,name+' rotation '+frame+'/'+i+' '+JSON.stringify([a.q.toArray(),e.q.toArray()]));
    assert(Math.abs(a.s-e.s)<2e-6,name+' scale '+frame+'/'+i);checked++;
   }
  }
 }
 bundle.dualProvenance={mapSha256:input.mapSha256,graphTag:input.graphTag,graphTagId:input.graphTagId,source:'installed MCC resource codecs and composite model defaults; virtual camera_control overlay reference from decoded dual idle',clips:added};
 fs.writeFileSync(new URL('../web/slice/assets/spike-rifle-animations.json',import.meta.url),JSON.stringify(bundle)+'\n');
 console.log(JSON.stringify({added:added.length,mapSha256:input.mapSha256,graphTagId:input.graphTagId,checked,maxPositionError}));
}finally{archive.close();}
