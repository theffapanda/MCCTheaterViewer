'use strict';
// Runtime-only diagnostics. Bypasses intentionally produce incorrect images.
// Timings are nested inclusive wall time, not additive CPU or GPU utilization.
async function installBottleneckProbe(w, mode) {
 const allowed=['cpu-audit','no-map-submit','no-three-submit','no-object-lighting'];
 if(!allowed.includes(mode))throw Error('Unknown bottleneck probe: '+mode);
 const modules=w.__pArchitectureModules;
 const {LocalWorld}=modules['./local-world.js'];
 const {NativeWorldPass}=modules['./native-world-pass.js'];
 const {NativeObjectLighting}=modules['./native-object-lighting.js'];
 const host=w.parent,undo=[],seen=new WeakSet();
 const stats={mode,invalidImage:mode!=='cpu-audit',methods:{},glCalls:{},scene:null};
 const now=()=>w.performance.now();
 function patch(object,key,make){
  const original=object[key],own=Object.hasOwn(object,key);
  if(typeof original!=='function')throw Error('Missing probe target: '+key);
  object[key]=make(original);
  undo.push(()=>{if(own)object[key]=original;else delete object[key];});
 }
 function timed(object,key,label=key){
  const row=stats.methods[label]={calls:0,totalMs:0,maxMs:0};
  patch(object,key,original=>function(...args){const start=now();try{return original.apply(this,args);}finally{const elapsed=now()-start;row.calls++;row.totalMs+=elapsed;row.maxMs=Math.max(row.maxMs,elapsed);}});
 }
 function skip(object,key,label=key){
  const row=stats.methods[label]={calls:0};
  patch(object,key,()=>function(){row.calls++;});
 }
 function renderer(r){
  if(seen.has(r))return;seen.add(r);
  if(mode==='no-three-submit')skip(r,'render','three.render.skipped');
  else if(mode==='cpu-audit'){
   timed(r,'render','three.render');timed(r,'resetState','three.resetState');
  }
 }
 try{
  if(mode==='no-map-submit')skip(host.HaloLocalScene.prototype,'draw','map.draw.skipped');
  if(mode==='no-object-lighting')skip(NativeObjectLighting.prototype,'update','objectLighting.update.skipped');
  if(mode==='cpu-audit'){
   for(const key of ['update','beginPlaybackShadows','endPlaybackShadows','drawObjectNormals','syncAtmosphere','syncMinimumLighting'])timed(NativeObjectLighting.prototype,key,'objectLighting.'+key);
   for(const key of ['draw','isPrepared','snapshotReady'])timed(NativeWorldPass.prototype,key,'worldPass.'+key);
   for(const key of ['draw','drawNative','drawNativeCamera'])timed(host.HaloLocalScene.prototype,key,'localScene.'+key);
   timed(host.Halo3Postprocess.prototype,'pollExposureReadback','post.pollExposureReadback');
   const gl=w.document.querySelector('#stage canvas').getContext('webgl2');
   const names=new Set();for(let p=gl;p;p=Object.getPrototypeOf(p))for(const name of Object.getOwnPropertyNames(p))if(/^(uniform|draw|multiDraw|bind|buffer|tex|useProgram|activeTexture|getParameter|getBufferSubData|readPixels|clientWaitSync|isContextLost)/.test(name)&&typeof gl[name]==='function')names.add(name);
   for(const key of names){stats.glCalls[key]=0;patch(gl,key,original=>function(...args){stats.glCalls[key]++;return original.apply(this,args);});}
   for(const key of ['getBufferSubData','getParameter'])timed(gl,key,'gl.'+key);
   const multi=gl.getExtension('WEBGL_multi_draw');
   if(multi)for(const key of ['multiDrawArraysWEBGL','multiDrawElementsWEBGL','multiDrawArraysInstancedWEBGL','multiDrawElementsInstancedWEBGL']){stats.glCalls[key]=0;patch(multi,key,original=>function(...args){stats.glCalls[key]++;return original.apply(this,args);});}
  }
  patch(LocalWorld.prototype,'draw',original=>function(...args){renderer(this.renderer);return original.apply(this,args);});
  // Snapshot once, before per-pass material hiding; do not add a traversal per frame.
  if(mode==='cpu-audit')patch(NativeObjectLighting.prototype,'update',original=>function(scene,...args){
   if(!stats.scene){
    const row=stats.scene={nodes:0,visibleNodes:0,visibleMeshes:0,visibleBones:0,visibleMaterialSlots:0,visibleGroups:0,uniqueMaterials:0,uniqueSkeletons:0};
    const mats=new Set(),skins=new Set();
    function walk(o,visible){row.nodes++;visible=visible&&o.visible!==false;if(visible){row.visibleNodes++;if(o.isBone)row.visibleBones++;if(o.isMesh){row.visibleMeshes++;row.visibleGroups+=o.geometry?.groups?.length||0;const a=Array.isArray(o.material)?o.material:[o.material];row.visibleMaterialSlots+=a.length;for(const m of a)if(m)mats.add(m);if(o.skeleton)skins.add(o.skeleton);}}for(const child of o.children||[])walk(child,visible);}
    walk(scene,true);row.uniqueMaterials=mats.size;row.uniqueSkeletons=skins.size;
   }
   return original.call(this,scene,...args);
  });
  return {stats,restore(){while(undo.length)undo.pop()();}};
 }catch(error){while(undo.length)undo.pop()();throw error;}
}
module.exports={installBottleneckProbe};
if(require.main===module)(async()=>{
 const assert=require('node:assert/strict');
 class LocalWorld{constructor(renderer){this.renderer=renderer;}draw(){this.renderer.render();return 7;}}
 class NativeWorldPass{draw(){}isPrepared(){return true;}snapshotReady(){return true;}}
 class NativeObjectLighting{update(){return 'lit';}beginPlaybackShadows(){}endPlaybackShadows(){}drawObjectNormals(){}syncAtmosphere(){}syncMinimumLighting(){}}
 class Scene{draw(){return 'map';}drawNative(){}drawNativeCamera(){}}
 class Post{pollExposureReadback(){return 'read';}}
 const gl={getExtension(){return null;},getParameter(){return 12;},getBufferSubData(){}};
 const w={performance, parent:{HaloLocalScene:Scene,Halo3Postprocess:Post},document:{querySelector:()=>({getContext:()=>gl})},__pArchitectureModules:{'./local-world.js':{LocalWorld},'./native-world-pass.js':{NativeWorldPass},'./native-object-lighting.js':{NativeObjectLighting}}};
 let rendered=0;const r={render(){rendered++;},resetState(){}},world=new LocalWorld(r),scene=new Scene(),lighting=new NativeObjectLighting();
 const originals=[LocalWorld.prototype.draw,NativeObjectLighting.prototype.update,Scene.prototype.draw,r.render,gl.getParameter];
 for(const mode of ['cpu-audit','no-map-submit','no-three-submit','no-object-lighting']){
  const p=await installBottleneckProbe(w,mode),before=rendered;
  assert.equal(world.draw(),7);assert.equal(rendered-before,mode==='no-three-submit'?0:1);
  assert.equal(scene.draw(),mode==='no-map-submit'?undefined:'map');
  assert.equal(lighting.update({visible:true,children:[]}),mode==='no-object-lighting'?undefined:'lit');
  assert.equal(gl.getParameter(),12);
  if(mode==='cpu-audit'){assert.equal(p.stats.scene.nodes,1);assert.equal(p.stats.methods['three.render'].calls,1);assert.equal(p.stats.glCalls.getParameter,1);}
  p.restore();p.restore();
  assert.deepEqual([LocalWorld.prototype.draw,NativeObjectLighting.prototype.update,Scene.prototype.draw,r.render,gl.getParameter],originals);
 }
 const saved=Post.prototype.pollExposureReadback;delete Post.prototype.pollExposureReadback;
 await assert.rejects(installBottleneckProbe(w,'cpu-audit'),/Missing probe target/);
 assert.deepEqual([LocalWorld.prototype.draw,NativeObjectLighting.prototype.update,Scene.prototype.draw,r.render,gl.getParameter],originals);
 Post.prototype.pollExposureReadback=saved;
 console.log('Bottleneck probes: bypass targeting, return values, counters, idempotent restoration and partial-install rollback pass.');
})().catch(error=>{console.error(error);process.exitCode=1;});
