#!/usr/bin/env node
// Agent C / C-3: projected actor shadow jobs (retail halo3.dll 2a05f4/29e848).
// 1) 2a05f4 alternate route (29f4e4) is reported, not thrown.
// 2) Native shadow-direction cache fields (28c2c4/28ca54/28c9e4).
// 3) Job construction (29dd68/29e0dc/29e678/2a6d7c/277084/29e848) from
//    native-sourced inputs; float32 chain consistency; seek determinism.
// 4) Submission path through Halo3ProjectedShadows.draw on a recording GL.
'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const {openArchive}=require('../tools/asset-archive.cjs');
const web=path.resolve(__dirname,'..','web'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'c-shadows-'));
const archive=openArchive(path.resolve(__dirname,'..','generated','assets.zip'));
const archived={};
try{
 for(const n of ['halo3-shadow-caster-pass.js','halo3-shadow-volume-pass.js','halo3-shadow-receiver-pass.js','halo3-shadow-casters.js','halo3-caster-vertices.js','halo3-shadow-volume.js','halo3-shadow-receiver.js','halo3-shadows.js','halo3-object-lighting.js','halo3-projected-shadows.js','halo3-shadow-jobs.js']){
  const loose=path.join(web,n);
  if(archive.entries.has(n))archived[n]=archive.read(n);
  fs.writeFileSync(path.join(dir,n),fs.existsSync(loose)?fs.readFileSync(loose):archive.read(n));
 }
 fs.mkdirSync(path.join(dir,'archived'));
 for(const n of ['halo3-object-lighting.js','halo3-shadows.js'])fs.writeFileSync(path.join(dir,'archived',n),archived[n]);
}finally{archive.close();}
const f=Math.fround,close=(a,b,e=1e-4,m='')=>assert.ok(Math.abs(a-b)<=e,m+' '+a+' vs '+b);
const Shadows=require(path.join(dir,'halo3-projected-shadows.js'));
const J=require(path.join(dir,'halo3-shadow-jobs.js')),D=require(path.join(dir,'halo3-shadows.js'));
const L=require(path.join(dir,'halo3-object-lighting.js')),Lold=require(path.join(dir,'archived','halo3-object-lighting.js'));

// ---- 1. alternate route (existing contract) ----
{
 const shadows=Object.create(Shadows.prototype);
 const objects=new Map([[1,{objectType:0,mode:3,modelReference:77,parent10:-1,tableFlag2:0,objectFlag4:0,center:[0,0,0],radius:1,scale:1}],[2,{objectType:0,mode:0,modelReference:-1,parent10:-1,tableFlag2:0,objectFlag4:0,center:[0,0,0],radius:1,scale:1}]]);
 const entry=objectId=>({objectId,flags:2,count:1,alpha8:255,alpha9:0,usePrimaryAlpha:true});
 const state={budget:6,excludedObject:-1,flags:0,freezeBudget:true,threshold:1,sizeScale:1,baseSize:1};
 const built=[];
 const result=shadows.draw({post:{snapshotSceneDepth(){throw Error('no gl in test');}},buffers:{ldr:{framebuffer:{},width:4,height:4}},geometry:{normal:{texture:{},width:4,height:4}},
  visibility:{entries:[entry(1)],state,lookup:id=>objects.get(id),project:()=>true},buildJob:c=>{built.push(c.objectId);return null;}});
 assert.deepEqual(result.unsupported,[{objectId:1,route:'29f4e4',modelReference:77}]);
 assert.equal(result.jobs,0);assert.deepEqual(built,[],'alternate caster must not reach the 29e848 job producer');
 assert.throws(()=>shadows.draw({post:{snapshotSceneDepth(){}},buffers:{ldr:{framebuffer:{},width:4,height:4}},geometry:{normal:{texture:{},width:4,height:4}},
  visibility:{entries:[entry(1),entry(2)],state,lookup:id=>objects.get(id),project:()=>true},buildJob:()=>null}),/receiver intensity/);
}

// ---- 2. shadow-direction cache (28c2c4) ----
const probe=(dir,k=1)=>({resolved:true,sh:[0,1,2].map(i=>Array.from({length:9},(_,j)=>f(k*(1+i+j*.1)))),direction:dir,intensity:[1,1,1],scalar1ec:f(.5)});
const controls={gameScaleEnabled:false,secondaryScaleEnabled:false,gameScale:1,secondaryScale:1};
function run(frames){
 let s={lastProbeFrame:-1,lastUpdateFrame:-1,currentValid:false,targetValid:false,converged:true,position:[0,0,0],phase:0},sOld={...s};const out=[];
 for(const fr of frames){
  const input={frame:fr.frame,position:fr.position,motion:fr.motion,radius:.5,importance:500,allowStationaryRefresh:false,timeControls:controls};
  const produce=()=>({accepted:true,canInterpolate:true,probe:fr.probe});
  s=L.updateProbeCache(s,input,produce);sOld=Lold.updateProbeCache(sOld,input,produce);
  assert.deepEqual({...s,shadowTarget:undefined,shadowCurrent:undefined},{...sOld,shadowTarget:undefined,shadowCurrent:undefined},'probe lifecycle fields unchanged by shadow tracking');
  out.push(structuredClone(s));
 }
 return out;
}
const frames=[];
for(let i=0;i<40;i++)frames.push({frame:i,position:[i*.2,0,0],motion:[12,0,0],probe:probe(i<10?[.3,.2,.9]:[-.6,.1,.4],1+i*.01)});
const seq=run(frames);
{
 const first=seq[0],target=D.targetDirection(frames[0].probe);
 assert.deepEqual(first.shadowTarget,target,'target = negated normalized probe direction (28c6f5)');
 assert.deepEqual(first.shadowCurrent,D.constrainCachedDirection(target),'initial snap then 28c9e4 constraint');
 assert.ok(seq.every(s=>s.shadowCurrent[2]<=f(-.1)),'constrained z <= -0.1');
 const moved=seq.findIndex(s=>s.shadowTarget&&Math.abs(s.shadowTarget[0]-D.targetDirection(frames[39].probe)[0])<1e-6);
 assert.ok(moved>0,'new target accepted');
 const after=seq.slice(moved);assert.ok(after.some((s,i)=>i>0&&s.shadowCurrent[0]!==after[i-1].shadowCurrent[0]),'current advances toward new target (28ca54)');
 // Seek determinism: replaying from a fresh state reproduces bytes exactly.
 assert.deepEqual(run(frames).map(s=>s.shadowCurrent),seq.map(s=>s.shadowCurrent),'replay from fresh history is deterministic');
}

// ---- 3. job construction ----
{
 // Scene export (extractor DecoratorAssets.RuntimeThrottle); construct.performance_throttles block[0].
 const entry0=J.throttleEntry({performanceThrottle:{schema:'mcc-performance-throttle/v1',source:'scenario',tags:['levels\\multi\\construct\\construct'],flags:0,maxShadowCastingObjects:5,shadowQualityLod:.7,decoratorFadeDistanceScale:1}});
 assert.deepEqual({...entry0},{flags:0,maxShadowCastingObjects:5,shadowQualityLod:f(.7),source:'performance_throttles levels\\multi\\construct\\construct'});
 assert.equal(J.throttleEntry({}),null);assert.equal(J.throttleEntry({performanceThrottle:{schema:'mcc-performance-throttle/v1',source:'built-in',unresolved:'not exported'}}),null);
 assert.deepEqual(J.throttleControls(entry0,1),{budget:5,sizeScale:f(.7),flags:0,quality:1});
 assert.deepEqual(J.throttleControls(entry0,0),{budget:2,sizeScale:f(.35),flags:4,quality:0});
 assert.deepEqual(J.throttleControls(entry0,2),{budget:15,sizeScale:1,flags:0,quality:2});
 assert.equal(J.receiverShader(1,{special:false}).filter,'nine');assert.equal(J.receiverShader(.5,{special:false}).filter,'four');
 assert.equal(J.receiverShader(.18,{special:false}).filter,'single');assert.equal(J.receiverShader(.5,{special:true}).filter,null);
 assert.equal(J.targetSize(.01),16);assert.equal(J.targetSize(.5),256);assert.equal(J.targetSize(2),512);
 const size=J.selectionSize(130.7,f(.7));assert.equal(size,f(f(130*f(.7))/512));

 const direction=seq[39].shadowCurrent;
 const nodes=new Map([[1,{center:[2,3,1],radius:.6,firstChild:2,nextSibling:-1}],[2,{center:[2.5,3,1.4],radius:.3,firstChild:-1,nextSibling:-1}]]);
 const bounds=J.casterBounds(1,direction,id=>nodes.get(id));
 assert.ok(bounds.radial>.6&&bounds.axial>=.6,'child sphere expands bounds (29dd68)');
 const box=J.casterBox(direction,bounds);
 const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
 close(dot(box.forward,box.forward),1,1e-5,'forward unit');close(dot(box.up,box.up),1,1e-5,'up unit');close(dot(box.forward,box.up),0,1e-5,'up orthogonal');
 assert.deepEqual(box.half,[f(box.far*.5),f(bounds.radial),f(bounds.radial)],'half extents (far/2, radial, radial)');
 close(box.far,Math.max(Math.abs(box.forward[0]),Math.abs(box.forward[1]))+3*bounds.axial,1e-5,'far = max(|dx|,|dy|)+3*axial');
 assert.ok(box.validAxes);
 // Null cache: 28b8d4 null -> (0,0,-1).
 assert.deepEqual(J.casterBox(null,bounds).forward,[0,0,-1]);

 const job=J.buildJob({objectId:1,alpha:1,size:.5,direction,bounds});
 const rows=job.casterViewRows,clip=p=>[0,1,2,3].map(i=>rows[i*4]*p[0]+rows[i*4+1]*p[1]+rows[i*4+2]*p[2]+rows[i*4+3]);
 const near=box.position.map((v,i)=>v-box.half[0]*box.forward[i]),far=box.position.map((v,i)=>v+box.half[0]*box.forward[i]);
 close(clip(near)[2],0,1e-5,'near face depth 0');close(clip(far)[2],1,1e-5,'far face depth 1');close(clip(near)[3],1,0,'orthographic w');
 const a=job.projection.frame.a,edge=near.map((v,i)=>v+box.half[1]*a[i]);close(clip(edge)[0]-clip(near)[0],1,1e-5,'half.y maps to clip x 1');
 close(clip(near)[0],-1/job.targetSize,1e-6,'2a6d7c half-pixel x offset -1/H');close(clip(near)[1],1/job.targetSize,1e-6,'half-pixel y offset 1/W');
 assert.deepEqual(J.buildJob({objectId:1,alpha:1,size:.5,direction,bounds}),job,'job construction deterministic');

 // Camera-to-shadow chain consistency (c0..c2) against the caster rows.
 const main={frame:{a:[0,-1,0],b:[0,0,1],c:[1,0,0],position:[-4,3,1.2]},projection:{m00:f(-1.3),m11:f(-1.7),m20:f(.01),m21:f(-.02),m30:0,m31:0}};
 const C=J.cameraToShadow(main,job.projection,job.targetSize),S=job.targetSize/512;
 const W=bounds.center.map((v,i)=>v+.1*i),local=[0,1,2].map(k=>dot([W[0]-main.frame.position[0],W[1]-main.frame.position[1],W[2]-main.frame.position[2]],[main.frame.a,main.frame.b,main.frame.c][k]));
 const z=local[2],s=[-local[0]*main.projection.m00-main.projection.m20*z-main.projection.m30,-local[1]*main.projection.m11-main.projection.m21*z-main.projection.m31,z,1];
 const q=C.map(r=>r[0]*s[0]+r[1]*s[1]+r[2]*s[2]+r[3]*s[3]),cw=clip(W);
 close(q[0],S/2*((cw[0]+1/job.targetSize)+1),1e-4,'c0 = tex x of shadow clip (offset removed)');
 close(q[1],S/2*(1-(cw[1]-1/job.targetSize)),1e-4,'c1 = tex y (flipped)');close(q[2],cw[2],1e-4,'c2 = shadow depth');
 const lighting=J.receiverLighting({rows:C,inscatter:null,viewport:[0,0,640,360],depthLinearization:[-.5,2],shadowDirection:box.forward,size:job.targetSize,mainM11:main.projection.m11,screenHeight:360});
 assert.deepEqual(lighting[9].slice(0,3),box.forward.map(v=>f(-v)),'c9 = -shadow forward (29e848 f009)');
 assert.deepEqual(lighting[7],[f(2/640),f(-2/360),-1,1],'c7 screen xform from viewport');
 close(lighting[8][2],Math.SQRT2/job.targetSize,1e-7,'c8.z sqrt(2)/size');
}

// ---- 4. submission through Halo3ProjectedShadows.draw ----
{
 const calls=[],bound={fb:null,program:null},uniforms=new Map();let id=1;
 const enums=new Proxy({},{get:(t,k)=>t[k]??=(0x8000+Object.keys(t).length)});
 const gl=new Proxy({},{get(t,k){
  if(typeof k!=='string')return undefined;
  if(/^[A-Z0-9_]+$/.test(k))return k==='FRAMEBUFFER_COMPLETE'?36053:enums[k];
  if(k==='getParameter')return p=>p===enums.VIEWPORT||p===enums.SCISSOR_BOX?[0,0,8,8]:p===enums.DEPTH_RANGE?[0,1]:p===enums.COLOR_WRITEMASK?[true,true,true,true]:0;
  if(k==='checkFramebufferStatus')return()=>36053;
  if(/^get(Shader|Program)Parameter$/.test(k))return()=>true;
  if(k==='isEnabled')return()=>false;
  if(k==='getUniformLocation')return(p,n)=>n;
  if(k==='bindFramebuffer')return(target,fb)=>{if(target!==enums.READ_FRAMEBUFFER)bound.fb=fb;};
  if(k==='useProgram')return p=>{bound.program=p;};
  if(/^uniform/.test(k))return(n,v)=>uniforms.set(n,Array.isArray(v)||ArrayBuffer.isView(v)?Array.from(v):v);
  if(k==='drawElements'||k==='drawArrays')return(...a)=>calls.push({kind:k,fb:bound.fb,args:a,lighting:uniforms.get('shadowLighting[0]')});
  if(/^create/.test(k))return()=>({id:id++,kind:k});
  return()=>{};
 }});
 const shadows=new Shadows(gl,{textureYDown:false}),ldr={framebuffer:{id:'ldr'},width:8,height:8};
 const mesh=shadows.casters.createMesh({buffers:[new Float32Array(9)],attributes:[{location:0,buffer:0,size:3,type:0,normalized:false,stride:12,offset:0}],indices:new Uint16Array([0,1,2]),indexType:gl.UNSIGNED_SHORT,topology:gl.TRIANGLES,count:3});
 const direction=seq[39].shadowCurrent,bounds=J.casterBounds(1,direction,()=>({center:[2,3,1],radius:.6,firstChild:-1,nextSibling:-1}));
 const mainViewRows=new Float32Array([1,0,0,0, 0,1,0,0, 0,0,.5,.5, 0,0,0,1]);
 const main={frame:{a:[0,-1,0],b:[0,0,1],c:[1,0,0],position:[-4,3,1.2]},projection:{m00:-1.3,m11:-1.7,m20:0,m21:0,m30:0,m31:0}};
 // Native caster raster/clear (27924c + 277f90(3), see halo3-shadow-jobs.js).
 const caster=J.nativeCaster([{mesh,skinned:false,transformEnabled:true,nodeRows:new Float32Array(12),compression:new Float32Array(12)}]);
 const job=J.buildJob({objectId:7,alpha:1,size:.5,direction,bounds,mainViewRows,main,depthLinearization:[-.5,2],viewport:[0,0,8,8],screenHeight:8,inscatter:{scale:[0,0,0],offset:[0,0,0]},exposure:[1,128,1,1],caster});
 assert.deepEqual(job.unresolved,[],'all inputs supplied in this synthetic case');
 assert.ok(J.buildJob({objectId:7,alpha:1,size:.5,direction,bounds}).unresolved.length===2,'missing inscatter/raster are reported, not filled');
 const result=shadows.draw({post:{snapshotSceneDepth:()=>({texture:{id:'depth'}})},buffers:{ldr},geometry:{normal:{texture:{id:'normal'},width:8,height:8}},jobs:[job]});
 assert.deepEqual(result,{jobs:1,draws:1});
 const caster0=calls.find(c=>c.kind==='drawElements'),volumes=calls.filter(c=>c.kind==='drawArrays');
 assert.ok(caster0&&caster0.fb===shadows.target.framebuffer,'caster drawn into the native 512x512 D24S8 target');
 assert.equal(volumes.length,3,'two stencil volume passes + one receiver pass');assert.ok(volumes.every(c=>c.fb===ldr.framebuffer&&c.args[2]===84));
 assert.deepEqual(volumes[2].lighting,Array.from(job.receiver.lighting),'receiver uploads the constructed c0..c9');
 assert.deepEqual(uniforms.get('nativeViewRows'),Array.from(job.volume.packet.viewRows));
}
// ---- 5. ordinary-playback construction in NativeObjectLighting.update ----
{
 const vm=require('vm'),source=fs.readFileSync(path.join(web,'slice','native-object-lighting.js'),'utf8');
 assert.ok(source.includes('this.projectedShadowJobs(worldCamera,height,{foregroundPass,scene})'),'update() constructs shadow jobs every playback frame');
 const N=vm.runInNewContext(source.replace(/^import .*;\r?\n/gm,'').replace(/^export /gm,'')+'\nNativeObjectLighting',{Float32Array,Math,Number,Set,Map,Array,String,Object,T:{},window:{HaloPrototype:{}},globalThis:{}});
 const lighting=Object.create(N.prototype),state=seq[39];
 const camera={isPerspectiveCamera:true,fov:70,matrixWorld:{elements:[1,0,0,0, 0,0,1,0, 0,-1,0,0, -4,3,1.2,1]}};
 Object.assign(lighting,{api:{Halo3ShadowJobs:J},local:{scene:{sourceFile:'construct.map',performanceThrottle:{schema:'mcc-performance-throttle/v1',source:'scenario',tags:['levels\\multi\\construct\\construct'],flags:0,maxShadowCastingObjects:5,shadowQualityLod:.7,decoratorFadeDistanceScale:1}}},status:{},activeSubjects:new Set(['p1','p2']),
  cache:new Map([['p1',{state}],['p2',{state:null,partialPacket:true}]]),subjectInputs:new Map([['p1',{geometry:{position:[2,3,1],radius:.6}}],['p2',{geometry:{position:[3,4,1],radius:.6}}]])});
 lighting.projectedShadowJobs(camera,720);
 const s=lighting.status.projectedShadows;
 assert.equal(s.state,'constructed');assert.equal(s.submitted,0);assert.equal(s.jobs,2);assert.equal(s.defaultDirections,1);
 assert.equal(s.examples[0].directionSource,'cache+0x250');assert.deepEqual(s.examples[1].forward,[0,0,-1],'no valid cache -> 28b8d4 null -> (0,0,-1)');
 assert.deepEqual(s.controls,{budget:5,sizeScale:f(.7),flags:0,quality:null});
 const again=Object.assign(Object.create(N.prototype),lighting,{status:{}});again.projectedShadowJobs(camera,720);
 assert.deepEqual(JSON.parse(JSON.stringify(again.status.projectedShadows)),JSON.parse(JSON.stringify(s)),'same tick/camera reconstructs identical jobs');
 lighting.local.scene.performanceThrottle=undefined;lighting.projectedShadowJobs(camera,720);assert.equal(lighting.status.projectedShadows.state,'unresolved');
}
fs.rmSync(dir,{recursive:true,force:true});
console.log('projected shadow contract passes: alternate route, 28c2c4 shadow direction cache, 29e848 job construction, seek determinism, submission path');
