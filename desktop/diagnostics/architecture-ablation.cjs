'use strict';
// Serialized into the test page; never packaged with the application.
async function installArchitectureAblation(w, mode) {
 const allowed=['audit','no-readiness','no-world','no-world-or-readiness','no-gpu-draw'];
 if(!allowed.includes(mode))throw Error('Unknown architecture ablation: '+mode);
 const undo=[],stats={mode,invalidImage:mode!=='audit',readinessBypassed:0,worldBypassed:0,gpuDrawsBypassed:0,traversals:0,nodeVisits:0};
 const patch=(object,key,replacement)=>{const own=Object.hasOwn(object,key),original=object[key];if(typeof original!=='function')throw Error('Missing ablation method: '+key);object[key]=replacement(original);undo.push(()=>{if(own)object[key]=original;else delete object[key];});};
 // Import in the iframe realm so these are the classes used by the live scene.
 const load=async name=>{const module=w.__pArchitectureModules?.[name];if(!module)throw Error('Architecture debugger modules not installed: '+name);return module;};
 try{
  if(mode==='audit'){
   const T=await load('./three.module.js');let depth=0;
   patch(T.Object3D.prototype,'traverseVisible',original=>function(visitor){stats.nodeVisits++;if(!depth)stats.traversals++;depth++;try{return original.call(this,visitor);}finally{depth--;}});
  }
  if(mode==='no-readiness'||mode==='no-world-or-readiness'){
   const {NativeWorldPass}=await load('./native-world-pass.js');
   patch(NativeWorldPass.prototype,'isPrepared',()=>function(){stats.readinessBypassed++;return true;});
   patch(NativeWorldPass.prototype,'snapshotReady',()=>function(){return true;});
  }
  if(mode==='no-world'||mode==='no-world-or-readiness'){
   const {LocalWorld}=await load('./local-world.js');
   patch(LocalWorld.prototype,'draw',()=>function(){stats.worldBypassed++;return true;});
  }
  if(mode==='no-gpu-draw'){
   const gl=w.document.querySelector('#stage canvas')?.getContext('webgl2');if(!gl)throw Error('No live WebGL2 context');
   for(const key of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced','drawRangeElements'])patch(gl,key,()=>function(){stats.gpuDrawsBypassed++;});
   const multi=gl.getExtension('WEBGL_multi_draw');
   if(multi)for(const key of ['multiDrawArraysWEBGL','multiDrawElementsWEBGL','multiDrawArraysInstancedWEBGL','multiDrawElementsInstancedWEBGL'])patch(multi,key,()=>function(){stats.gpuDrawsBypassed++;});
  }
  return {stats,restore(){while(undo.length)undo.pop()();}};
 }catch(error){while(undo.length)undo.pop()();throw error;}
}
module.exports={installArchitectureAblation};
if(require.main===module)(async()=>{
 const assert=require('node:assert/strict');
 class Object3D{traverseVisible(visitor){if(this.visible===false)return;visitor(this);for(const child of this.children||[])child.traverseVisible(visitor);}}
 class NativeWorldPass{isPrepared(){return false;}snapshotReady(){return false;}}
 class LocalWorld{draw(){return 'drawn';}}
 const gl={},multi={};let draws=0;
 for(const key of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced','drawRangeElements'])gl[key]=()=>draws++;
 for(const key of ['multiDrawArraysWEBGL','multiDrawElementsWEBGL','multiDrawArraysInstancedWEBGL','multiDrawElementsInstancedWEBGL'])multi[key]=()=>draws++;
 gl.getExtension=()=>multi;
 const modules={'three.module.js':{Object3D},'native-world-pass.js':{NativeWorldPass},'local-world.js':{LocalWorld}};
 const w={__pArchitectureModules:new Proxy({}, {get:(_,name)=>modules[name.split('/').pop()]}),document:{querySelector:()=>({getContext:()=>gl})}};
 const root=new Object3D();root.children=[new Object3D(),new Object3D()];
 for(const mode of ['retained-walk','retained-uniforms','submission-transaction'])await assert.rejects(installArchitectureAblation(w,mode),/Unknown architecture ablation/);
 const probe=await installArchitectureAblation(w,'audit');let visits=0;root.traverseVisible(()=>visits++);assert.equal(visits,3);assert.equal(probe.stats.nodeVisits,3);assert.equal(probe.stats.traversals,1);probe.restore();
 const pass=new NativeWorldPass(),world=new LocalWorld();
 for(const mode of ['no-readiness','no-world','no-world-or-readiness','no-gpu-draw']){
  const x=await installArchitectureAblation(w,mode);
  assert.equal(x.stats.invalidImage,true);
  assert.equal(pass.isPrepared(),mode.includes('readiness'));
  assert.equal(world.draw(),mode.startsWith('no-world')?true:'drawn');
  const before=draws;gl.drawElements();multi.multiDrawElementsWEBGL();assert.equal(draws-before,mode==='no-gpu-draw'?0:2);
  x.restore();assert.equal(pass.isPrepared(),false);assert.equal(world.draw(),'drawn');
 }
 const original=pass.isPrepared;delete modules['local-world.js'];
 await assert.rejects(installArchitectureAblation(w,'no-world-or-readiness'));assert.equal(pass.isPrepared,original);
 console.log('Architecture probes: counters, bypasses, multi-draw interception, restoration and partial-install rollback pass.');
})().catch(error=>{console.error(error);process.exitCode=1;});
