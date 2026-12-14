// Render-thread client of native-corpse-bake-worker.js (2026-11-20). A NativeCorpseBakeCache by type (the preview's
// instanceof checks, config, identity and restore paths hold), whose preparation runs in the worker: prepare()
// forwards the life, context and payload; the worker's host bridge calls come back here and go to the same
// MCCDesktop.native the in-thread cache used. The published result carries an `extension` promise exactly as the
// in-thread cache's does. A payload that cannot be structured-cloned falls back to the in-thread bake.
// HaloPrototype.corpseBakeWorker=false keeps the in-thread cache.
import {NativeCorpseBakeCache} from './native-corpse-replay.js';
export class NativeCorpseBakeWorker extends NativeCorpseBakeCache{
 constructor(native,config){
  super(native,config);
  this.worker=new Worker(new URL('./native-corpse-bake-worker.js',import.meta.url),{type:'module'});
  this.workerRelaxation=true;this.pendingInit=null;this.prepares=new Map();this.sequence=0;this.stats={relayed:0,relayErrors:0,published:0,extended:0,fallbacks:0,workerErrors:[]};
  this.worker.onmessage=({data:m})=>this.receive(m);
  this.worker.onerror=e=>{this.stats.workerErrors.push(String(e?.message||e));};
 }
 receive(m){
  if(!m||typeof m!=='object')return;
  if(m.type==='native'){this.stats.relayed++;
   Promise.resolve().then(()=>this.rawNative(m.name,m.world!==undefined?{__worldText:m.world}:m.text!==undefined?{__rawRequest:m.text}:m.args)).then(result=>this.worker.postMessage(result&&typeof result==='object'&&result.__rawJson!==undefined?{type:'native-result',id:m.id,raw:result.__rawJson}:{type:'native-result',id:m.id,result}),error=>{this.stats.relayErrors++;this.worker.postMessage({type:'native-result',id:m.id,error:String(error?.message||error),sessionLost:error?.sessionLost===true||/session/i.test(String(error?.message||''))});});
   return;}
  if(m.type==='initialized'){const p=this.pendingInit;this.pendingInit=null;if(!p)return;
   if(m.ok){this.physicsModelTags=m.physicsModelTags;this.physicsModelTag=m.physicsModelTag;this.status=m.status;if(m.worldStats)Object.assign(this.worldStats,m.worldStats);p.resolve();}else p.reject(Error(m.error));return;}
  if(m.type==='published'){const p=this.prepares.get(m.id);if(!p)return;if(m.worldStats)Object.assign(this.worldStats,m.worldStats);if(m.status)this.status=m.status;
   if(m.error){this.prepares.delete(m.id);p.reject(Error(m.error));return;}
   this.stats.published++;const result=m.result;p.published=result;result.extension=new Promise((resolve,reject)=>{p.extension={resolve,reject};});result.extension.catch(()=>{});p.resolve(result);return;}
  if(m.type==='extended'){const p=this.prepares.get(m.id);if(!p)return;this.prepares.delete(m.id);if(m.worldStats)Object.assign(this.worldStats,m.worldStats);
   // same: the published object is the final one (the life ended inside its published window); never resolve null.
   if(m.error)p.extension?.reject(Error(m.error));else{this.stats.extended++;p.extension?.resolve(m.same||!m.result?p.published:m.result);}return;}
  if(m.type==='error')this.stats.workerErrors.push(m.message);
 }
 async initialize(identity){
  this.cancel();this.mapIdentity=identity;this.cache.clear();
  await new Promise((resolve,reject)=>{this.pendingInit={resolve,reject};this.worker.postMessage({type:'init',id:++this.sequence,identity,config:this.config});});
 }
 prepare(life,context,payload){
  const key=JSON.stringify([this.mapIdentity,life,context,payload.species??'spartan',payload.horizonTicks??null]);if(this.cache.has(key))return this.cache.get(key);
  let cloned;try{cloned=structuredClone(payload);}catch{this.stats.fallbacks++;if(payload.relaxationInputs){payload={...payload,relaxationOmitted:'relaxation inputs are expanded by the bake worker only'};delete payload.relaxationInputs;}return super.prepare(life,context,payload);}
  const id=++this.sequence;const promise=new Promise((resolve,reject)=>{this.prepares.set(id,{resolve,reject,extension:null});});
  this.worker.postMessage({type:'prepare',id,life,context,payload:cloned});
  const forget=()=>{if(this.cache.get(key)===promise)this.cache.delete(key);};promise.catch(forget);
  this.cache.set(key,promise);return promise;
 }
 prioritize(lives){super.prioritize(lives);this.worker.postMessage({type:'prioritize',lives:[...lives]});}
 cancel(){super.cancel();if(this.worker)this.worker.postMessage({type:'cancel'});for(const p of this.prepares.values()){p.reject(Error('Native corpse preparation cancelled'));p.extension?.reject(Error('Native corpse preparation cancelled'));}this.prepares.clear();}
 dispose(){this.cancel();this.cache.clear();this.status='disposed';if(this.worker){try{this.worker.postMessage({type:'dispose'});}catch{}const w=this.worker;this.worker=null;setTimeout(()=>w.terminate(),2000);}}
}
