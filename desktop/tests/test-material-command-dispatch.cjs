'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{performance}=require('node:perf_hooks');
const currentFile=path.join(__dirname,'../web/local-scene.js');
// The legacy executor is embedded so correctness tests also run in a fresh
// checkout. --baseline FILE additionally compares a complete saved source.
const referenceRecorder="      if(!entry||entry.key!==key||entry.program!==program){const gl=this.materialUniformGL(),commands=[],emissionLocation=this.uniform(program,'emissionScale'),record=new Proxy(gl,{get(target,name){const value=target[name];return typeof value==='function'?(...args)=>{if(name==='uniform2f'&&args[0]===emissionLocation)return;if(name==='bindTexture'&&commands[commands.length-1]?.[3]==='activeTexture'){const previous=commands[commands.length-1];previous[0]=null;previous[1]=[previous[1][0],...args];previous[3]='texture';previous[4]=previous[1][0]-gl.TEXTURE0+(args[0]===gl.TEXTURE_CUBE_MAP?32:args[0]===gl.TEXTURE_2D_ARRAY?64:0);return;}const copied=args.map(v=>Array.isArray(v)||ArrayBuffer.isView(v)?Array.from(v):v),uniform=/^uniform[1-4][fi]v?$/.test(name),next=uniform?(copied.length===2&&typeof copied[1]!=='number'?copied[1]:copied.slice(1)):null;if(uniform&&name.endsWith('fv'))copied[1]=new Float32Array(copied[1]);commands.push([value,copied,next,name,copied.length]);}:value;}});this.evaluateSurfaceMaterial(program,material,record);entry={key,program,commands};programs.set(program,entry);}\n";
const legacyExecutor="      // Commands and transitions already own their immutable argument arrays.\n      // Decode arity/texture slots once, then avoid nested iterator unpacking\n      // and spread calls for the common uniform operations on every replay.\n      // Look up live GL methods so instrumentation/context wrappers still run.\n      const gl=this.gl;\n      for(let index=0;index<commands.length;index++){\n        const command=commands[index],args=command[1],next=command[2],name=command[3];\n        if(command[0]===null){const slot=command[4],state=this.materialTextureState;if(state&&state[slot]===args[2])continue;gl.activeTexture(args[0]);gl.bindTexture(args[1],args[2]);if(state)state[slot]=args[2];continue;}\n        if(next){\n          if(args[0]===null)continue;\n          if(!known){const previous=this.materialUniformValues.get(args[0]);let same=previous?.length===next.length;if(same)for(let i=0;i<next.length;i++)if(previous[i]!==next[i]){same=false;break;}if(same)continue;}\n          switch(command[4]){case 2:gl[name](args[0],args[1]);break;case 3:gl[name](args[0],args[1],args[2]);break;case 4:gl[name](args[0],args[1],args[2],args[3]);break;case 5:gl[name](args[0],args[1],args[2],args[3],args[4]);break;default:gl[name](...args);}\n          this.materialUniformValues.set(args[0],next);\n        }else{const fn=command[0];fn(...args);}\n      }\n";
function load(file,legacy=false){let source=fs.readFileSync(file,'utf8');if(legacy){const ra=source.indexOf('      if(!entry||entry.key!==key||entry.program!==program)'),rb=source.indexOf('      const previousEntry=',ra);assert(ra>=0&&rb>ra,'locate command recorder');source=source.slice(0,ra)+referenceRecorder+source.slice(rb);const begin=source.indexOf('      // Commands and transitions already own'),end=source.indexOf('      // Exposure changes each frame;',begin);assert(begin>=0&&end>begin,'locate cached command executor');source=source.slice(0,begin)+legacyExecutor+source.slice(end);}const context={console,performance,atob};context.window=context;vm.runInNewContext(source,context);return context.HaloLocalScene;}
const baselineAt=process.argv.indexOf('--baseline'),Previous=baselineAt>=0?load(process.argv[baselineAt+1]):load(currentFile,true),Current=load(currentFile);
function fixture(Class,record=true){
 const calls=[],uniforms=new Map(),textures=new Map();let active=0x84c0,checksum=0;
 const gl={TEXTURE0:0x84c0,TEXTURE_2D:0xde1,TEXTURE_CUBE_MAP:0x8513,TEXTURE_2D_ARRAY:0x8c1a,
  activeTexture(slot){active=slot;if(record)calls.push(['activeTexture',slot]);else checksum+=slot&15;},
  bindTexture(target,texture){if(record){textures.set(active+':'+target,texture?.id??null);calls.push(['bindTexture',target,texture?.id??null]);}else checksum+=(texture?.value??0);},
  uniformMatrix4fv(location,transpose,value){if(record){uniforms.set(location,Array.from(value));calls.push(['uniformMatrix4fv',location,transpose,Array.from(value)]);}else checksum+=value[0];}
 };
 for(let unit=1;unit<16;unit++)gl['TEXTURE'+unit]=gl.TEXTURE0+unit;
 for(let count=1;count<=4;count++)for(const type of ['f','i'])for(const vector of ['', 'v']){
  const name='uniform'+count+type+vector;
  gl[name]=function(location,...input){if(this!==gl)throw Error('GL receiver changed');if(location===null)return;
   if(!record){checksum+=(vector?input[0][input[1]??0]:input[0])||0;return;}
   const values=vector?Array.from(input[0]).slice(input[1]??0,input[2]===undefined||input[2]===0?undefined:(input[1]??0)+input[2]):input;
   uniforms.set(location,values);calls.push([name,location,...(vector?[values,...input.slice(1)]:values)]);
  };
 }
 const owner=Object.assign(Object.create(Class.prototype),{gl,scene:{sourceMapHash:'fixture'},uniforms:new Map(),nativeMaterialCache:new WeakMap(),textures:new Map(),materialArrays:new Map(),materialTextureState:new Array(96).fill(false),nativeEmissiveExposure:1});
 owner.uniform=(program,name)=>name==='absent'?null:program.id+':'+name;
 owner.evaluateSurfaceMaterial=function(program,material,commandGL){
  const g=commandGL||this.materialUniformGL(),value=material.value;
  this.nativeMaterialCache.set(material,{args:new Map([['self_illum_intensity',[value+1]]])});
  for(let count=1;count<=4;count++)for(const type of ['f','i'])for(const vector of ['', 'v']){
   const name='uniform'+count+type+vector,location=this.uniform(program,name),values=Array.from({length:count},(_,i)=>value+i+(type==='f'?.25:0));
   if(vector)g[name](location,type==='f'?new Float32Array(values):new Int32Array(values));else g[name](location,...values);
   // Null locations are guaranteed WebGL no-ops, but recording boundaries
   // still matter to texture folding even when replay skips the uniform.
   if(vector)g[name](null,values);else g[name](null,...values);
  }
  // WebGL2 array offsets/lengths and unfamiliar arities keep generic dispatch.
  g.uniform4fv(this.uniform(program,'offset'),new Float32Array([0,0,0,0,value,1,2,3]),4);
  g.uniform2iv(this.uniform(program,'offset-length'),new Int32Array([0,0,value,1,2,3,0,0]),2,4);
  g.uniform1f(this.uniform(program,'extra-arguments'),value,1,2,3,4);
  g.uniform1f(this.uniform(program,'shared'),7);g.uniform2fv(this.uniform(program,'absent'),[value,8]);
  for(const [unit,target]of [[0,g.TEXTURE_2D],[2,g.TEXTURE_CUBE_MAP],[6,g.TEXTURE_2D_ARRAY]]){g.activeTexture(g.TEXTURE0+unit);if(material.textureGap)g.uniform1f(null,0);g.bindTexture(target,material.texture);}
  g.uniformMatrix4fv(this.uniform(program,'matrix'),false,new Float32Array([value,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]));
  g.uniform2f(this.uniform(program,'emissionScale'),value+1,this.nativeEmissiveExposure);
 };
 const materials=Array.from({length:12},(_,i)=>({value:i%5,texture:{id:'tex'+(i%3),value:i%3},nativeParameters:{sourceTag:'material'+i,arguments:[],categories:[]}}));
 const programs=[{id:'color'},{id:'geometry'}];
 const snapshot=()=>JSON.stringify({calls,uniforms:[...uniforms].sort(),textures:[...textures].sort(),active,cache:[...(owner.materialUniformValues??[])].map(([key,value])=>[key,Array.from(value)]).sort(),textureCache:owner.materialTextureState.map(v=>v?.id??v)});
 return {owner,gl,materials,programs,calls,snapshot,checksum:()=>checksum};
}
const previous=fixture(Previous),current=fixture(Current);let comparisons=0;
function both(action,label){for(const f of [previous,current])action(f);assert.equal(current.snapshot(),previous.snapshot(),label);comparisons++;previous.calls.length=current.calls.length=0;}
function bind(f,material=0,program=0,key='a'){f.owner.bindNativeMaterial(f.programs[program],f.materials[material],key);}
for(const material of [0,1,0,0,2,1,0,11,4,11])both(f=>bind(f,material),'static transitions preserve every GL operation and final state');
both(f=>{f.owner.nativeEmissiveExposure=2.5;bind(f,1);},'exposure changes stay live');
both(f=>bind(f,1,1),'geometry program owns its uniform state');
both(f=>bind(f,2,1),'geometry transition');
both(f=>bind(f,1,0),'color program restored');
both(f=>{f.materials[0].value=9;bind(f,0,0,'changed-config');},'configuration invalidates recorded values');
both(f=>{f.owner.nativeEnvironmentBindings=new Map([['material3',{}]]);f.materials[3].value=7;bind(f,3);bind(f,0);},'dynamic evaluator resets subsequent static replay');
both(f=>{f.owner.nativeMaterialTransforms=new Map([['material4',{}]]);f.materials[4].texture={id:'new-dynamic',value:4};bind(f,4);bind(f,0);},'animated texture replacement stays live');
both(f=>{f.owner.materialTextureState.fill(false);f.owner.previousMaterialCommands=null;f.owner.materialUniformValues.clear();bind(f,0);},'external state reset replays all required bindings');
both(f=>{const original=f.gl.uniform4f;f.gl.uniform4f=function(...args){f.calls.push(['wrapper']);return original.apply(this,args);};bind(f,1);},'live GL instrumentation is not bypassed by cached methods');
both(f=>{for(let count=1;count<=4;count++)for(const type of ['f','i'])for(const vector of ['', 'v']){const name='uniform'+count+type+vector,original=f.gl[name];f.gl[name]=function(...args){f.calls.push(['live-wrapper',name]);return original.apply(this,args);};}bind(f,2);bind(f,1);},'every opcode and overloaded fallback resolves the live GL method');
both(f=>{const original=f.gl.uniform3fv;Object.defineProperty(f.gl,'uniform3fv',{configurable:true,get(){f.calls.push(['method-getter','uniform3fv']);return original;}});bind(f,2);},'live method getters are observed on every issued uniform call');
both(f=>{f.programs[0]={id:'restored-color-context'};f.owner.previousMaterialCommands=null;f.owner.materialUniformValues.clear();f.owner.materialTextureState.fill(false);bind(f,2);bind(f,1);},'replacement program and locations rebuild command plans');
both(f=>{f.owner.frameAtmosphere=new Float32Array(28).fill(.5);bind(f,2);f.owner.disabledAtmosphere=new Float32Array(28);f.materials[0].nativeParameters.renderFlags=1;bind(f,0);},'per-material atmosphere remains live');
both(f=>{const original=f.gl.uniform3f;f.gl.uniform3f=function(){throw Error('injected GL failure');};assert.throws(()=>bind(f,5),/injected/);f.gl.uniform3f=original;bind(f,5);},'failure and retry preserve partial state semantics');
both(f=>{bind(f,7);const entry=f.owner.materialCommands.get(f.materials[7]).get(f.programs[0]);entry.commands.push([function(){assert.equal(this,undefined);f.calls.push(['fallback-receiver','undefined']);},[],null,'receiver',0]);entry.transitions=undefined;f.owner.previousMaterialCommands=null;bind(f,7);},'generic command fallback preserves the original undefined receiver');
both(f=>{f.materials[8].textureGap=true;bind(f,8);bind(f,8);bind(f,1);bind(f,8);},'null uniforms preserve original texture-folding boundaries and final active unit');
// Render-method animated materials: the old route re-ran the evaluator on every bind;
// the current one records once per frame time. Calls may differ only by skipped
// redundant state, so compare the GL state left after every bind.
{
 const animatedFixture=Class=>{const f=fixture(Class),evaluate=f.owner.evaluateSurfaceMaterial;
  f.owner.nativeMaterialAnimations=m=>m.animated?{dynamic:true,routes:new Map()}:null;
  f.owner.evaluateSurfaceMaterial=function(program,material,commandGL){const value=material.value;if(material.animated)material.value=value+this.nativeMaterialTime;try{evaluate.call(this,program,material,commandGL);}finally{material.value=value;}};
  f.materials[5].animated=true;f.materials[6].animated=true;f.materials[6].texture={id:'animated-texture',value:6};return f;};
 // Reference: the current source with animated materials routed to the live evaluator again.
 const liveRoute='if(this.nativeEnvironmentBindings?.has(sourceTag)||this.nativeMaterialTransforms?.has(sourceTag)){',source=fs.readFileSync(currentFile,'utf8');
 assert.equal(source.split(liveRoute).length,2,'locate live evaluator route');
 const evaluatorContext={console,performance,atob};evaluatorContext.window=evaluatorContext;vm.runInNewContext(source.replace(liveRoute,liveRoute.slice(0,-2)+'||this.nativeMaterialAnimations(material)?.dynamic){'),evaluatorContext);
 const old=animatedFixture(evaluatorContext.HaloLocalScene),next=animatedFixture(Current);
 // The fixture's uniforms/textures maps hold the effective GL state (location -> values, unit:target -> texture).
 // The live route's materialUniformGL drops WebGL2 srcOffset/srcLength and surplus
 // arguments (the real evaluator passes neither), so the fixture's synthetic
 // offset/extra-argument locations are not comparable state here.
 const synthetic=new Set(['color:offset','color:offset-length','color:extra-arguments']);
 const glState=f=>{const s=JSON.parse(f.snapshot());return {uniforms:s.uniforms.filter(([k])=>!synthetic.has(k)),textures:s.textures};};
 let animatedBinds=0,emissions=new Set();
 for(const [time,sequence]of [[1,[5,0,5,6,1,5,6]],[1,[6,5,2]],[2.5,[5,6,0,5]],[2.5,[1,1,6]],[4,[6,0,6,5]]]){
  for(const f of [old,next])f.owner.nativeMaterialTime=time;
  for(const material of sequence){
   for(const f of [old,next]){bind(f,material);f.calls.length=0;}
   assert.deepEqual(glState(next),glState(old),'animated bind at time '+time+' material '+material+': uniform and texture state');
   if(material===5)emissions.add(JSON.stringify(glState(next).uniforms.find(([k])=>k==='color:emissionScale')));
   animatedBinds++;
  }
 }
 assert.equal(emissions.size,3,'animated emission follows each frame time');
 console.log(`Animated material replay: ${animatedBinds} binds over 3 frame times left uniform and texture state equal to per-bind evaluation (animated emission included).`);
}
const operationCounts=f=>{const entry=f.owner.materialCommands.get(f.materials[1]).get(f.programs[0]);return {recordedCommands:entry.commands.length,nullUniformCommands:entry.commands.filter(c=>c[2]&&c[1][0]===null).length,literalUniformCommands:entry.commands.filter(c=>c[5]>0).length};};
const commandCounts={before:operationCounts(previous),after:operationCounts(current)};
assert.ok(commandCounts.before.nullUniformCommands>0);assert.ok(commandCounts.after.nullUniformCommands<=commandCounts.before.nullUniformCommands);
assert.equal(commandCounts.before.recordedCommands-commandCounts.after.recordedCommands,commandCounts.before.nullUniformCommands-commandCounts.after.nullUniformCommands,'any removed entries must be null uniforms');
console.log(`Material command dispatch: ${comparisons} differential cases matched exact GL calls, live wrappers, uniform/texture caches and final state.`);
console.log(JSON.stringify({commandCounts}));

const sceneAt=process.argv.indexOf('--scene');
if(sceneAt>=0){
 const scene=JSON.parse(fs.readFileSync(process.argv[sceneAt+1],'utf8')),old=fixture(Previous),next=fixture(Current);
 for(const f of [old,next]){
  delete f.owner.evaluateSurfaceMaterial;f.owner.scene=scene;f.materials=scene.materials;f.owner.environmentFallback=()=>({id:'neutral-environment'});
  const urls=new Set(['']);for(const material of scene.materials)for(const value of Object.values(material))if(value?.url)urls.add(value.url);
  for(const url of urls)f.owner.textures.set(url,{id:url});
 }
 let draws=0;
 for(const program of [0,1,0])for(const order of [scene.materials.map((_,i)=>i),scene.materials.map((_,i)=>i).reverse()])for(const material of order){
  bind(old,material,program);bind(next,material,program);assert.equal(next.snapshot(),old.snapshot(),'prepared source material '+material+', program '+program);old.calls.length=next.calls.length=0;draws++;
 }
 console.log(`Prepared map differential: ${scene.materials.length} source materials, ${draws} bindings through the real evaluator and cached replay matched.`);
}

if(process.argv.includes('--benchmark')){
 const old=fixture(Previous,false),next=fixture(Current,false),quick=process.argv.includes('--quick'),frames=quick?80:500,rounds=quick?7:15;
 if(sceneAt>=0){const scene=JSON.parse(fs.readFileSync(process.argv[sceneAt+1],'utf8'));for(const f of [old,next]){
  delete f.owner.evaluateSurfaceMaterial;f.owner.scene=scene;f.materials=scene.materials;f.owner.environmentFallback=()=>({id:'neutral-environment'});
  const urls=new Set(['']);for(const material of scene.materials)for(const value of Object.values(material))if(value?.url)urls.add(value.url);
  for(const url of urls)f.owner.textures.set(url,{id:url,value:url.length});
 }}
 function run(f){for(let frame=0;frame<frames;frame++){f.owner.materialTextureState.fill(false);f.owner.nativeEmissiveExposure=1+frame%3/10;for(let i=0;i<48;i++)bind(f,(i*7+frame)%f.materials.length);}}
 run(old);run(next);const times={old:[],next:[]};
 for(let round=0;round<rounds;round++)for(const [name,f]of round%2?[['next',next],['old',old]]:[['old',old],['next',next]]){const start=performance.now();run(f);times[name].push(performance.now()-start);}
 assert.equal(old.checksum(),next.checksum(),'benchmark must submit equal values');
 const stats=values=>{const sorted=[...values].sort((a,b)=>a-b);return {p25:sorted[Math.floor(sorted.length*.25)],median:sorted[Math.floor(sorted.length*.5)],p75:sorted[Math.floor(sorted.length*.75)],min:sorted[0],max:sorted.at(-1)};};
 console.log(JSON.stringify({benchmark:'cached material command dispatch',scope:'Node CPU diagnostic with recording-disabled GL boundary; not browser FPS or GPU time',sourceMaterials:old.materials.length,rounds,framesPerRound:frames,bindsPerFrame:48,oldMs:stats(times.old),newMs:stats(times.next),speedup:stats(times.old).median/stats(times.next).median,checksum:next.checksum(),samples:times}));
}
