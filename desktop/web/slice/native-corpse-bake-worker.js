// Native corpse bake worker (2026-11-20): hosts a NativeCorpseBakeCache off the render thread. Every host bridge
// call (native-world-open / execute / close) is relayed through the client on the render thread, which only
// forwards messages; the bake's own JS (operation batching, body state writes, result assembly: ~1 ms of every
// playback frame while the look-ahead bake runs, 11-20 profile) runs here. Results are plain objects with typed
// arrays and cross back by structured clone: 'published' (the 300-tick prefix) then 'extended' (the full life).
import * as T from './three.module.js';
import {NativeCorpseBakeCache,relaxationFromInputs} from './native-corpse-replay.js';
import {NativeBodyEvaluator} from './native-body-evaluator.js';
let cache=null,nextCall=0;const calls=new Map();
// Host requests leave as JSON text: the client forwards the string, library.js splices id/action in, App.cs parses it.
// The render thread neither clones nor serializes the bake's operations (typed arrays become arrays, as WebView2's own
// serialization made them). A value JSON cannot hold goes as an object, as before.
const requestText=args=>JSON.stringify(args,(k,v)=>ArrayBuffer.isView(v)&&!(v instanceof DataView)?Array.from(v):v);
// An exchange goes as the helper's lines, one operation each (12-13): the host passes the text on without parsing it.
const native=(name,args)=>new Promise((resolve,reject)=>{const id=++nextCall;calls.set(id,{resolve,reject});
 if(name==='native-world-execute'&&typeof args?.session==='string'&&args.operations?.length){let lines=null;try{lines=args.operations.map(requestText);}catch{lines=null;}if(lines?.every(l=>typeof l==='string')){self.postMessage({type:'native',id,name,world:{session:args.session,text:lines.join('\n')}});return;}}
 let text=null;try{text=requestText(args);}catch{text=null;}if(typeof text==='string')self.postMessage({type:'native',id,name,text});else self.postMessage({type:'native',id,name,args});});
// The death set for the relaxation tables (the same assets preview.js loads), built once per worker.
let deathSetPromise=null;
const loadJson=async file=>{const r=await fetch(new URL('./assets/'+file,import.meta.url));if(!r.ok)throw Error(file+' '+r.status);return r.json();};
const deathSet=()=>deathSetPromise??=(async()=>{const locomotion=await loadJson('native-weapon-locomotion.json'),death=await loadJson('native-death-animations.json');
 if(death.schema!=='native-death-animations/v1'||death.mapSha256!==locomotion.mapSha256)throw Error('Native death animations do not match the locomotion graph');
 return {evaluator:new NativeBodyEvaluator(locomotion.graph,death.resources),defaults:{nodes:locomotion.graph.SkeletonNodes.map(n=>({name:n.Name,parent:n.ParentNodeIndex})),poses:locomotion.defaults.map(n=>({p:new T.Vector3(n.Translation.X,n.Translation.Y,n.Translation.Z),q:new T.Quaternion(n.Rotation.X,n.Rotation.Y,n.Rotation.Z,n.Rotation.W),s:n.Scale}))},relax:death.relaxationPose??null};})();
async function expandRelaxation(payload){
 const inputs=payload?.relaxationInputs;if(!inputs)return payload;
 delete payload.relaxationInputs;const r=relaxationFromInputs(await deathSet(),inputs,T);
 if(r.relaxation)payload.relaxation=r.relaxation;else payload.relaxationOmitted=r.omitted;return payload;
}
const plain=result=>{if(!result||typeof result!=='object')return result;const {extension,...rest}=result;return rest;};
self.onmessage=async({data:m})=>{
 try{
  if(m.type==='native-result'){const c=calls.get(m.id);if(!c)return;calls.delete(m.id);if(m.error)c.reject(Object.assign(Error(m.error),{sessionLost:m.sessionLost===true}));else c.resolve(m.raw!==undefined?JSON.parse(m.raw):m.result);return;}
  if(m.type==='init'){cache=new NativeCorpseBakeCache(native,m.config);
   try{await cache.initialize(m.identity);self.postMessage({type:'initialized',id:m.id,ok:true,physicsModelTags:cache.physicsModelTags,physicsModelTag:cache.physicsModelTag??null,status:cache.status,worldStats:cache.worldStats});}
   catch(error){self.postMessage({type:'initialized',id:m.id,ok:false,error:String(error?.message||error)});}
   return;}
  if(!cache)return;
  if(m.type==='prioritize'){cache.prioritize(m.lives);return;}
  if(m.type==='cancel'){cache.cancel();return;}
  if(m.type==='dispose'){cache.dispose();cache=null;return;}
  if(m.type==='prepare'){const id=m.id;
   try{const first=await cache.prepare(m.life,m.context,await expandRelaxation(m.payload));
    self.postMessage({type:'published',id,result:plain(first),worldStats:cache.worldStats,status:cache.status});
    const extension=first?.extension;
    // A life that finished inside its published window resolves the in-thread promise with the full result and
    // no extension: the client then keeps the published object as the final one (same:true), never null.
    if(extension&&typeof extension.then==='function')extension.then(full=>self.postMessage({type:'extended',id,result:full===first?null:plain(full),same:full===first,worldStats:cache.worldStats}),error=>self.postMessage({type:'extended',id,error:String(error?.message||error)}));
    else self.postMessage({type:'extended',id,same:true});}
   catch(error){self.postMessage({type:'published',id,error:String(error?.message||error),worldStats:cache.worldStats,status:cache.status});}
   return;}
 }catch(error){self.postMessage({type:'error',message:String(error?.message||error)});}
};
