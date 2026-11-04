import * as T from './three.module.js';
import { RAGDOLL_BAKE_VERSION,createBakeCollision,createBakeSimulation,configureBakeEnvironment,writeBakeState } from './ragdoll-bake-core.js';
import {waitForPreparationTask} from './preparation-scheduler.js';
let collision,mapIdentity,environmentIdentity,generation=0,queue=Promise.resolve();
self.onmessage=({data})=>{
 if(data.type==='cancel'){generation=data.generation;return;}
 const accepted=data.generation;queue=queue.then(async()=>{
  if(accepted!==generation)return;
  try{
   if(data.type==='init'){collision=createBakeCollision(data.map);mapIdentity=data.mapIdentity;environmentIdentity=undefined;self.postMessage({type:'ready',id:data.id,generation:accepted,version:RAGDOLL_BAKE_VERSION});return;}
   if(data.type!=='bake')return;
   if(!collision||mapIdentity!==data.mapIdentity)throw Error('Corpse worker map identity mismatch');
   if(data.version!==RAGDOLL_BAKE_VERSION)throw Error('Corpse worker version mismatch');
   const p=data.payload,anchors=new Float64Array(p.anchors);
   if(anchors.length!==903||!anchors.every(Number.isFinite))throw Error('Corpse bake requires 301 ordered finite anchors');
   if(typeof data.contextKey!=='string')throw Error('Corpse collision context identity required');
   const frames=p.environmentFrames;
   if(frames&&(!frames.length||frames[0].tick!==0||frames.some((f,i)=>!Number.isInteger(f.tick)||f.tick<0||f.tick>300||i>0&&f.tick<=frames[i-1].tick)))throw Error('Ordered corpse environment frames required');
   if(frames){configureBakeEnvironment(collision,frames[0]);environmentIdentity=undefined;}
   else{configureBakeEnvironment(collision,p);environmentIdentity=data.contextKey;}
   const ragdoll=createBakeSimulation(p,collision,false),samples=301,bodyCount=ragdoll.bodies.length,states=new Float64Array(samples*bodyCount*14),startTick=ragdoll.tick;
   writeBakeState(ragdoll,states,0);const anchor=new T.Vector3().fromArray(anchors,0),next=new T.Vector3();
   let frameIndex=0;
   for(let i=1;i<samples;i++){if(frames&&frames[frameIndex+1]?.tick===i)configureBakeEnvironment(collision,frames[++frameIndex]);next.fromArray(anchors,i*3);ragdoll.shift(next.clone().sub(anchor));anchor.copy(next);ragdoll.step();writeBakeState(ragdoll,states,i);if(i%8===0){await waitForPreparationTask();if(accepted!==generation)return;}}
   if(accepted!==generation)return;self.postMessage({type:'result',id:data.id,generation:accepted,version:RAGDOLL_BAKE_VERSION,mapIdentity,startTick,samples,bodyCount,states,anchors},[states.buffer,anchors.buffer]);
  }catch(e){self.postMessage({type:'error',id:data.id,generation:accepted,error:e.message});}
 });
};
