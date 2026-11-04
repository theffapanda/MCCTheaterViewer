import { RAGDOLL_BAKE_VERSION,restoreBakedTick } from './ragdoll-bake-core.js';
export class RagdollBakeCache {
 constructor(){this.worker=new Worker(new URL('./ragdoll-bake-worker.js',import.meta.url),{type:'module'});this.generation=0;this.sequence=0;this.pending=new Map();this.cache=new Map();this.status='uninitialized';this.worker.onmessage=({data})=>{const p=this.pending.get(data.id);if(!p||data.generation!==this.generation)return;this.pending.delete(data.id);if(data.type==='error'){this.status='error';this.error=data.error;p.reject(Error(data.error));}else{this.status='ready';p.resolve(data);}};this.worker.onerror=e=>{this.status='error';this.error=e.message;for(const p of this.pending.values())p.reject(Error(e.message));this.pending.clear();};}
 cancel(){this.workerEnvironmentIdentity=undefined;this.generation++;this.worker.postMessage({type:'cancel',generation:this.generation});for(const p of this.pending.values())p.reject(Error('Corpse preparation cancelled'));this.pending.clear();this.status=this.mapIdentity?'ready':'uninitialized';}
 request(data){const id=++this.sequence;return new Promise((resolve,reject)=>{this.pending.set(id,{resolve,reject});this.worker.postMessage({...data,id,generation:this.generation});});}
 async initialize(mapIdentity,map){this.cancel();this.mapIdentity=mapIdentity;this.cache.clear();this.status='preparing';await this.request({type:'init',mapIdentity,map});}
 async prepare(lifeIdentity,environmentIdentity,payload){if(!this.mapIdentity)throw Error('Corpse bake map not initialized');const key=JSON.stringify([RAGDOLL_BAKE_VERSION,this.mapIdentity,lifeIdentity,environmentIdentity]);if(this.cache.has(key))return this.cache.get(key);this.status='preparing';const generation=this.generation,promise=this.request({type:'bake',mapIdentity:this.mapIdentity,contextKey:environmentIdentity,version:RAGDOLL_BAKE_VERSION,payload}).then(result=>{if(generation!==this.generation)throw Error('Stale corpse cache generation');result.contextKey=environmentIdentity;result.lifeIdentity=lifeIdentity;return result;}).catch(e=>{this.cache.delete(key);throw e;});this.cache.set(key,promise);return promise;}
 restore(ragdoll,anchor,result,index){if(result.mapIdentity!==this.mapIdentity||result.version!==RAGDOLL_BAKE_VERSION)throw Error('Stale corpse cache identity');restoreBakedTick(ragdoll,anchor,result,index);}
 dispose(){this.cancel();this.worker.terminate();this.cache.clear();this.status='disposed';}
}

// Independent lives share no mutable solver state. Keep preparation off the
// rendering thread, with spare cores reserved for the app and operating system.
export class RagdollBakePool {
 constructor(count=1){this.clients=Array.from({length:Math.max(1,Math.min(4,count))},()=>new RagdollBakeCache());this.sequence=0;}
 async initialize(identity,map){await Promise.all(this.clients.map(client=>client.initialize(identity,map)));}
 prepare(...args){return this.clients[this.sequence++%this.clients.length].prepare(...args);}
 restore(...args){return this.clients[0].restore(...args);}
 cancel(){for(const client of this.clients)client.cancel();}
 dispose(){for(const client of this.clients)client.dispose();}
}




