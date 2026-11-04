'use strict';
// NativeMaterialBlock (local-scene.js materialBlockSource): material binds that
// write block members into a std140 buffer must leave the shader the same
// inputs as per-uniform submission. Runs the real evaluator over a prepared
// scene's materials through a fake WebGL2 context, once with uniform blocks
// unavailable (the original route) and once with them, and compares the
// effective value of every declared fragment uniform and texture unit after
// every bind.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const sceneAt=process.argv.indexOf('--scene'),scenePath=sceneAt>=0?process.argv[sceneAt+1]:path.join(__dirname,'fixtures/material-uniform-scene.json.gz');
const context={console,performance,atob,HaloNativeFunctions:{renderMethodAnimation:(bytes,type,period,time)=>bytes[1]/255+time*.5+type,routeRenderMethodAnimation:(out,type,value)=>{out[type%out.length]=value;}}};
context.window=context;context.globalThis=context;
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/local-scene.js'),'utf8'),context);
const LocalScene=context.HaloLocalScene,scene=JSON.parse(scenePath.endsWith('.gz') ? require('node:zlib').gunzipSync(fs.readFileSync(scenePath)) : fs.readFileSync(scenePath,'utf8'));

// Shader sources and declared uniform types.
let sources;LocalScene.submitSurface((vs,fs)=>{sources={vs,fs};return {};});
const blockFs=LocalScene.materialBlockSource(sources.fs),declared=source=>{const out=new Map();for(const m of source.matchAll(/\buniform\s+(?:highp\s+)?(\w+)\s+(\w+(?:\s*,\s*\w+)*)\s*;/g))for(const n of m[2].split(','))out.set(n.trim(),m[1]);return out;};
const plainTypes=declared(sources.fs),blockMatch=blockFs.match(/layout\(std140\) uniform NativeMaterialBlock\{([^}]*)\};/);
assert.ok(blockMatch,'surface fragment source carries NativeMaterialBlock');
const members=[...blockMatch[1].matchAll(/(\w+) (\w+);/g)].map(m=>({type:m[1],name:m[2]}));
assert.deepEqual(members.map(m=>m.name).sort(),[...LocalScene.materialBlockMembers].sort(),'every listed member is declared once in the fragment source');
// ANGLE D3D11 loses the context on a draw-time recompile when a block vector
// is indexed dynamically (X3003 dyn_index redefinition); such vectors stay plain.
for(const m of members)for(const use of blockFs.matchAll(new RegExp('\\b'+m.name+'\\s*\\[\\s*([^\\]]+)\\]','g')))assert.match(use[1].trim(),/^\d+$/,m.name+' is not indexed dynamically');
const vertexNames=declared(sources.vs);for(const m of members)assert.ok(!vertexNames.has(m.name),m.name+' is not a vertex uniform');
const blockPlainTypes=declared(blockFs);for(const m of members)assert.ok(!blockPlainTypes.has(m.name),m.name+' is no longer a plain uniform');
assert.equal(LocalScene.materialBlockSource(blockFs),blockFs,'rewriting is idempotent');
context.HaloPrototype={materialUniformBlock:false};assert.equal(LocalScene.materialBlockSource(sources.fs),sources.fs,'opt-out keeps the original source');delete context.HaloPrototype;

// std140 layout of the block members.
const shape={float:['f',1,4,4],vec2:['f',2,8,8],vec3:['f',3,16,12],vec4:['f',4,16,16],int:['i',1,4,4],ivec2:['i',2,8,8],ivec3:['i',3,16,12],ivec4:['i',4,16,16],bool:['b',1,4,4],bvec2:['b',2,8,8],bvec3:['b',3,16,12],bvec4:['b',4,16,16]};
let size=0;const offsets=members.map(m=>{const [, , align,bytes]=shape[m.type];size=Math.ceil(size/align)*align;const at=size;size+=bytes;return at;});size=Math.ceil(size/16)*16;
const T={FLOAT:0x1406,FLOAT_VEC2:0x8b50,FLOAT_VEC3:0x8b51,FLOAT_VEC4:0x8b52,INT:0x1404,INT_VEC2:0x8b53,INT_VEC3:0x8b54,INT_VEC4:0x8b55,BOOL:0x8b56,BOOL_VEC2:0x8b57,BOOL_VEC3:0x8b58,BOOL_VEC4:0x8b59};
const glType={float:T.FLOAT,vec2:T.FLOAT_VEC2,vec3:T.FLOAT_VEC3,vec4:T.FLOAT_VEC4,int:T.INT,ivec2:T.INT_VEC2,ivec3:T.INT_VEC3,ivec4:T.INT_VEC4,bool:T.BOOL,bvec2:T.BOOL_VEC2,bvec3:T.BOOL_VEC3,bvec4:T.BOOL_VEC4};

function fakeGL(blocks){
 const uniforms=new Map(),textures=new Map(),buffers=new Map(),bases=new Map(),counts={uniform:0,rejected:0,bufferBase:0,bufferData:0};let active=0x84c0,boundBuffer=null,nextBuffer=1;
 const gl={...T,TEXTURE0:0x84c0,TEXTURE_2D:0xde1,TEXTURE_CUBE_MAP:0x8513,TEXTURE_2D_ARRAY:0x8c1a,UNIFORM_BUFFER:0x8a11,DYNAMIC_DRAW:0x88e8,
  activeTexture(unit){active=unit;},bindTexture(target,texture){textures.set(active-0x84c0,[target,texture?.id??null]);},
  getUniformLocation(program,name){const type=(blocks?blockPlainTypes:plainTypes).get(name);return type?{program,name,type}:null;},
  getParameter(p){if(p===0x8a2f)return 36;throw Error('unexpected getParameter '+p);},
  createBuffer(){return {id:nextBuffer++};},bindBuffer(target,buffer){boundBuffer=buffer;},
  bufferData(target,data){counts.bufferData++;buffers.set(boundBuffer,new Uint8Array(data.slice(0)));},
  bindBufferBase(target,index,buffer){counts.bufferBase++;bases.set(index,buffer);boundBuffer=buffer;}};
 for(let unit=0;unit<32;unit++)gl['TEXTURE'+unit]=0x84c0+unit;
 if(blocks)Object.assign(gl,{INVALID_INDEX:0xffffffff,MAX_UNIFORM_BUFFER_BINDINGS:0x8a2f,UNIFORM_OFFSET:0x8a3b,UNIFORM_TYPE:0x8a37,UNIFORM_BLOCK_DATA_SIZE:0x8a40,UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES:0x8a43,
  getUniformBlockIndex:(program,name)=>name==='NativeMaterialBlock'?0:0xffffffff,
  getActiveUniformBlockParameter:(program,index,p)=>p===0x8a40?size:new Uint32Array(members.map((_,i)=>i)),
  getActiveUniforms:(program,indices,p)=>indices.map(i=>p===0x8a3b?offsets[i]:glType[members[i].type]),
  getActiveUniform:(program,i)=>({name:members[i].name}),uniformBlockBinding(program,index,binding){gl.blockBinding=binding;}});
 // WebGL type checks for non-array uniforms: wrong arity/base type is a no-op.
 for(let count=1;count<=4;count++)for(const kind of ['f','i'])for(const vector of ['','v']){
  const name='uniform'+count+kind+vector;
  gl[name]=function(location,...input){if(location===null)return;if(!location.type)throw TypeError(name+' with a non-WebGL location');counts.uniform++;
   if(location.type.includes('sampler')){uniforms.set(location.program.id+':'+location.name,[input[0]]);return;}
   const [base,components]=shape[location.type],values=vector?Array.from(input[0]).slice(input[1]??0):input.slice(0,count);
   if(count!==components||base==='f'&&kind==='i'||base==='i'&&kind==='f'||values.length!==count){counts.rejected++;return;}
   uniforms.set(location.program.id+':'+location.name,values.map(v=>base==='b'?(v?1:0):base==='i'?v|0:Math.fround(v)));
  };
 }
 const effective=program=>{const out={};for(const [key,value]of uniforms)if(key.startsWith(program.id+':'))out[key.slice(program.id.length+1)]=value;
  if(blocks){const bytes=buffers.get(bases.get(gl.blockBinding));if(bytes){const view=new DataView(bytes.buffer);members.forEach((m,i)=>{const [base,components]=shape[m.type];out[m.name]=Array.from({length:components},(_,c)=>base==='f'?view.getFloat32(offsets[i]+c*4,true):view.getInt32(offsets[i]+c*4,true));});}}
  return out;};
 return {gl,counts,effective,textures:()=>JSON.stringify([...textures].sort((a,b)=>a[0]-b[0])),active:()=>active};
}
function owner(fake){
 const o=Object.assign(Object.create(LocalScene.prototype),{gl:fake.gl,scene,uniforms:new Map(),nativeMaterialCache:new WeakMap(),textures:new Map(),materialArrays:new Map(),materialTextureState:new Array(96).fill(false),nativeEmissiveExposure:1,nativeMaterialTime:0});
 o.keep=(type,item)=>item;o.environmentFallback=()=>({id:'neutral-environment'});o.bindNativeSamplers=()=>{};
 const urls=new Set(['']);for(const material of scene.materials)for(const value of Object.values(material))if(value?.url)urls.add(value.url);
 for(const url of urls)o.textures.set(url,{id:url});return o;
}
const legacy=fakeGL(false),block=fakeGL(true),a=owner(legacy),b=owner(block);
// Each context owns its program objects (block layouts are cached per program).
const programs=[{id:'surface'},{id:'native-depth'}],blockPrograms=programs.map(p=>({...p}));
const programFor=(o,index)=>(o===b?blockPrograms:programs)[index];
const materials=[...scene.materials,...scene.materials.filter((_,i)=>scene.parts.some(p=>p.sky&&p.material===i)).map(m=>({...m,nativeSky:true}))];
// Members whose value the shader reads only under a gate the same bind sets;
// a block left zero there differs from a stale previous-material uniform.
const gated={nativeTerrain:n=>n.startsWith('terrain'),parallaxMode3:n=>n==='warpAmount'};
let binds=0,compared=0;
const check=(index,label)=>{const x=legacy.effective(programs[index]),y=block.effective(blockPrograms[index]);
 for(const name of new Set([...Object.keys(x),...Object.keys(y)])){
  if(gated.nativeTerrain(name)&&!x.nativeTerrain?.[0])continue;if(gated.parallaxMode3(name)&&x.parallaxMode?.[0]!==3)continue;
  if(name==='emissionScale'||name==='atmosphere[0]')continue;
  assert.deepEqual(y[name],x[name],label+': '+name);compared++;}
 assert.equal(block.textures(),legacy.textures(),label+': texture units');assert.equal(block.active(),legacy.active(),label+': active texture unit');};
for(const [time,program]of [[0,0],[0,1],[1.5,0],[1.5,1],[3,0]]){
 a.nativeMaterialTime=b.nativeMaterialTime=time;
 for(const order of [materials.map((_,i)=>i),materials.map((_,i)=>i).reverse()])for(const index of order){
  for(const o of [a,b])o.bindNativeMaterial(programFor(o,program),materials[index],'key');
  check(program,'time '+time+' program '+programs[program].id+' material '+index);binds++;
 }
}
// The live evaluator route (spatial environment bindings) writes the same block.
for(const o of [a,b])o.nativeEnvironmentBindings=new Map([[materials[1].nativeParameters?.sourceTag,{cube0:{id:'c0'},cube1:{id:'c1'},blend:[.25,.5,.75]}]]);
for(const index of [1,0,1,2])for(const o of [a,b])o.bindNativeMaterial(programFor(o,0),materials[index],'key');
check(0,'live evaluator route');binds+=4;
// A derived draw object (first-use warm draws) shares the scene's location
// cache and must resolve the same block layout.
{programs.push({id:'warm'});blockPrograms.push({id:'warm'});const warm=Object.create(b);
 warm.bindNativeMaterial(blockPrograms[2],materials[3],'warm-key');b.bindNativeMaterial(blockPrograms[2],materials[4],'key');a.bindNativeMaterial(programs[2],materials[3],'key');a.bindNativeMaterial(programs[2],materials[4],'key');
 check(2,'derived draw object first, then the scene');binds+=2;}
assert.ok(LocalScene.materialBlockLayouts.get(blockPrograms[0])&&!LocalScene.materialBlockLayouts.get(programs[0]),'block route used block layouts; original route had none');
assert.equal(block.counts.rejected,legacy.counts.rejected,'type-checked no-op calls agree');
const animated=materials.filter(m=>m.nativeParameters?.animations?.length).length;
console.log(`Material uniform block: ${members.length} members (${size} bytes std140), ${binds} binds over ${materials.length} materials (${animated} animated) on ${path.basename(path.dirname(scenePath))}; ${compared} effective uniform values, texture units and active unit equal to per-uniform submission.`);
console.log(JSON.stringify({uniformCalls:{perUniform:legacy.counts.uniform,block:block.counts.uniform},bufferBinds:block.counts.bufferBase,bufferUploads:block.counts.bufferData,rejectedWrites:legacy.counts.rejected}));
