// Portable operation/order differential. Real-GPU FP16 and final-pixel parity
// remain a separate packaged-scene gate; this test does not model GPU rounding.
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const read=name=>fs.readFileSync(path.join(__dirname,'../web',name),'utf8');
const root={Halo3FinalComposite:{fragment:'composite'}};vm.runInNewContext(read('halo3-postprocess.js'),root);
const Post=root.Halo3Postprocess,plain=value=>JSON.parse(JSON.stringify(value));
// Original complete bloom executor, embedded so the test needs no ignored backup.
function oldBloom(ldr,hdr,parameters){
 const {threshold,floor,highlightScale,inherentScale,lightingScale,hdrScale=128,yDirection=-1}=parameters;if(!Number.isFinite(threshold)||!Number.isFinite(floor)||[highlightScale,inherentScale,lightingScale].some(c=>c?.length!==4||!Array.from(c).every(Number.isFinite)))throw Error('Native bloom parameters and contribution scales required');
 const t=(n,d)=>this.target(n,Math.max(1,Math.floor(ldr.width/d)),Math.max(1,Math.floor(ldr.height/d))),run=(mode,inputs,out,p={})=>this.run(mode,inputs,out,{yDirection,...p});
 const hd=run(0,[hdr],t('halfHdr',2)),ld=run(0,[ldr],t('halfLdr',2));
 const initial=run(1,[hd],t('bloomInitial',8),{scale:[threshold,floor,1,1],hdrScale});
 const high=run(2,[initial,ld],t('bloomHigh',8),{pixelSize:[1/initial.width,1/initial.height],scale:[threshold,floor,1,1]});
 const mid=run(3,[high],t('bloomMid',32)),low=run(3,[mid],t('bloomLow',128));
 const lowH=run(4,[low],t('bloomLowH',128)),lowV=run(5,[lowH],t('bloomLowV',128),{scale:highlightScale});
 const midSum=run(6,[mid,lowV],t('bloomMidSum',32),{scale:inherentScale});
 const midH=run(4,[midSum],t('bloomMidH',32)),midV=run(5,[midH],t('bloomMidV',32));
 const highSum=run(7,[high,midV],t('bloomHighSum',8),{scale:lightingScale});
 const highH=run(4,[highSum],t('bloomHighH',8)),result=run(5,[highH],t('bloom',8));
 return {...result,exposureSource:low};
}
const parameters={threshold:1.274,floor:.041,highlightScale:[.1,.2,.3,1],inherentScale:[.9,.6,.1,1],lightingScale:[.17,.8,.34,1],hdrScale:128,yDirection:-1};
function tracePost(){
 const trace=[],targets=new Map(),post=Object.assign(Object.create(Post.prototype),{gl:{RGBA16F:34842},targets,trace,resources:[],program:{},compositeProgram:{},targetRevision:0});
 post.target=function(name,width,height,internal=this.gl.RGBA16F){let t=targets.get(name);if(!t||t.width!==width||t.height!==height||t.internal!==internal){t={name,width,height,internal,texture:name,framebuffer:name};targets.set(name,t);this.targetRevision++;}return t;};
 post.run=function(pass,inputs,output,args){trace.push(plain({pass,inputs,output,args}));return output;};return post;
}
let comparisons=0;
for(const [width,height] of [[1,1],[3,7],[128,128],[864,505],[1920,1080],[1998,999]])for(const direction of [-1,1])for(const footprint of [false,true]){
 const p={...parameters,yDirection:direction},old=tracePost(),full=tracePost(),meter=tracePost(),ldr={name:'ldr',width,height,texture:'ldr'},hdr={name:'hdr',width,height,texture:'hdr'},weights={texture:'weights',width:64,height:64};
 const before=oldBloom.call(old,ldr,hdr,p),after=full.bloom(ldr,hdr,p),source=meter.bloomExposureSource(ldr,hdr,p);
 const args={sensitivity:.315,yDirection:direction,viewerMinimumFootprint:footprint};
 old.measureExposure(before.exposureSource,weights,args);full.measureExposure(after.exposureSource,weights,args);meter.measureExposure(source,weights,args);
 assert.deepEqual(full.trace,old.trace,'full path preserves every original operation');assert.deepEqual(plain(after),plain(before));
 assert.deepEqual(meter.trace,[...old.trace.slice(0,6),old.trace.at(-1)],'only eight finishing draws removed');
 assert.equal(source,meter.targets.get('bloomLow'));assert.equal(meter.trace.length,7);assert.equal(full.trace.length,15);comparisons++;
}
for(const patch of [{threshold:NaN},{floor:Infinity},{highlightScale:[1]},{inherentScale:null},{lightingScale:[1,2,3,NaN]}])for(const method of ['bloom','bloomExposureSource']){
 const post=tracePost();assert.throws(()=>post[method]({width:64,height:64},{},{...parameters,...patch}),/Native bloom parameters/);assert.equal(post.trace.length,0);
}
// Complete compose must succeed before omitting its first use. All target
// allocations, programs, dimensions, formats and context lifetime are checked.
{
 const post=tracePost(),gl=new Proxy({RGBA16F:34842,SRGB8_ALPHA8:35907,getParameter:()=>null,createSampler:()=>({}),drawArrays(){}},{get:(o,k)=>k in o?o[k]:/^[A-Z_0-9]+$/.test(k)?k:()=>{}});post.gl=gl;post.uniform=()=>null;
 const output={framebuffer:{},width:864,height:505,internal:32856},ldr={texture:'ldr',width:864,height:505},hdr={texture:'hdr',width:864,height:505},p={hueColumns:[[1,0,0,0]],contrast:1,toneCurve:[1,2,3,4],gradingBlend:0};
 assert.equal(post.canPrepareExposureMeterOnly(output),false);const bloom=post.bloom(ldr,hdr,parameters);assert.equal(post.canPrepareExposureMeterOnly(output),false,'bloom alone does not warm composite');
 const draw=gl.drawArrays;gl.drawArrays=()=>{throw Error('compose failed');};assert.throws(()=>post.compose(ldr,bloom,[{},{}],p,output),/compose failed/);assert.equal(post.canPrepareExposureMeterOnly(output),false,'failed composite cannot publish warm proof');gl.drawArrays=draw;
 post.compose(ldr,bloom,[{},{}],p,output);assert.equal(post.canPrepareExposureMeterOnly(output),true);
 const warm=post.fullPostprocessWarmup;
 for(const [field,value]of [['width',865],['height',506],['internal',35907]])assert.equal(post.canPrepareExposureMeterOnly({...output,[field]:value}),false,field);
 post.target('unrelated-target',1,1);assert.equal(post.canPrepareExposureMeterOnly(output),false,'allocation conservatively invalidates warm proof');
 post.compose(ldr,bloom,[{},{}],p,output);assert.equal(post.canPrepareExposureMeterOnly(output),false,'old bloom cannot warm a new target allocation generation');
 post.compose(ldr,post.bloom(ldr,hdr,parameters),[{},{}],p,output);assert.equal(post.canPrepareExposureMeterOnly(output),true);
 for(const field of ['program','compositeProgram']){const prior=post[field];post[field]={};assert.equal(post.canPrepareExposureMeterOnly(output),false,field);post[field]=prior;}
 for(const field of ['disposed','contextInvalidated']){post[field]=true;assert.equal(post.canPrepareExposureMeterOnly(output),false,field);post[field]=false;}
 post.bloomExposureSource(ldr,hdr,parameters);assert.equal(post.completedBloom,null);const oldWarm=post.fullPostprocessWarmup;post.compose(ldr,bloom,[{},{}],p,output);assert.equal(post.fullPostprocessWarmup,oldWarm,'old completed bloom cannot manufacture a new warm proof');
 assert.notEqual(post.fullPostprocessWarmup,warm);
 // Real allocation method advances the revision only after successful changes.
 const allocation=Object.assign(Object.create(Post.prototype),{gl:new Proxy({RGBA16F:34842,FRAMEBUFFER_COMPLETE:'complete',createTexture:()=>({}),createFramebuffer:()=>({}),checkFramebufferStatus:()=>'complete'},{get:(o,k)=>k in o?o[k]:/^[A-Z_0-9]+$/.test(k)?k:()=>{}}),targets:new Map(),validateTarget(){},allocationBindings:()=>({}),restoreAllocation(){}});
 const a=allocation.target('x',2,2);assert.equal(allocation.targetRevision,1);assert.equal(allocation.target('x',2,2),a);assert.equal(allocation.targetRevision,1);allocation.target('x',3,2);assert.equal(allocation.targetRevision,2);
}
// Exact full scene ordering and restored state remain outside the pruned suffix.
const source=read('local-scene.js'),start=source.indexOf('    drawNative(camera,bounds,options,profile,post,grading,output){'),method=source.slice(start,source.indexOf('\n    dispose()',start));
const window={HaloPrototype:{}},scope={window,HaloEffectStageTrace:class{constructor(){this.result={};}capture(){}}};
const {drawNative}=vm.runInNewContext('({'+method+'})',scope);
function nativeTrace({opt=false,warm=true,resourceId=31,visible=false,trace=false,fail=null,handoff=false,meter=true}={}){
 const calls=[],stage=name=>{calls.push(name);if(fail===name)throw Error(name);},gl=new Proxy({getParameter:key=>['VIEWPORT','COLOR_CLEAR_VALUE'].includes(key)?[1,2,3,4]:key,isEnabled:()=>true},{get:(o,k)=>k in o?o[k]:/^[A-Z_0-9]+$/.test(k)?k:(...args)=>calls.push([k,...args])});
 const owner={gl,autoExposureEnabled:true,exposure:2,nativeSceneOutput:false,nativeHdrScale:32,nativeEmissiveExposure:4,diagnosticOutput:3,draw:()=>stage('map'),drawNativeGeometry:()=>stage('geometry'),drawLensFlares(){},authoredWeatherCount:0};
 const output={width:864,height:505,internal:32856,framebuffer:visible?null:'private'},buffers={ldr:{framebuffer:'ldr'},hdr:{framebuffer:'hdr'}},exposureSource={name:'bloomLow'};
 const post={beginScene(){stage('begin');return buffers;},canPrepareExposureMeterOnly:()=>warm,bloom(){stage('full-bloom');return {exposureSource};},bloomExposureSource(){stage('reductions');return exposureSource;},measureExposure(value){assert.equal(value,exposureSource);stage('meter');return {};},enqueueExposureReadback(value,id){stage('enqueue');return id;},compose:()=>stage('compose')};
 const options={viewerExposureMeterOnly:opt,callerResetsState:handoff,effectTime:2,drawWorld:()=>stage('world'),nativeGeometry:{depthClear:1,depthFunction:gl.LEQUAL},actorPasses:{geometry(){},beforeShadows:()=>stage('actors-before'),afterShadows:()=>stage('actors-after')},nativeShadows:{renderer:{draw:()=>stage('shadows')},jobs:[]}};
 window.HaloPrototype.effectStageTrace={enabled:trace};let result,error;try{result=drawNative.call(owner,{nativeViewProjection:[],center:[]},[],options,{exposure:1,alternateExposure:1,bloom:{hdrScale:128},meter:meter?{resourceId}:null},post,[],output);}catch(e){error=e;}
 for(const [key,value]of Object.entries({autoExposureEnabled:true,exposure:2,nativeSceneOutput:false,nativeHdrScale:32,nativeEmissiveExposure:4,diagnosticOutput:3}))assert.equal(owner[key],value,key+' restored');
 assert.equal(calls.some(c=>Array.isArray(c)&&c[0]==='useProgram'),!handoff);return {calls,stages:calls.filter(c=>typeof c==='string'),result,error};
}
const full=nativeTrace(),short=nativeTrace({opt:true});assert.deepEqual(short.stages,full.stages.filter(s=>!['full-bloom','compose'].includes(s)).toSpliced(7,0,'reductions'));
assert.equal(short.result.viewerExposureMeterOnly,true);assert.equal(full.result.viewerExposureMeterOnly,false);
assert.deepEqual(short.calls.filter(c=>Array.isArray(c)),full.calls.filter(c=>Array.isArray(c)),'GL restoration is identical');
for(const config of [{},{opt:true,warm:false},{opt:true,resourceId:32},{opt:true,visible:true},{opt:true,trace:true},{opt:true,meter:false}])assert.equal(nativeTrace(config).result.viewerExposureMeterOnly,false,'ineligible draw stays full');
for(const fail of ['world','shadows','reductions','meter','enqueue'])for(const handoff of [false,true]){const r=nativeTrace({opt:true,fail,handoff});assert.equal(r.error?.message,fail);assert.equal(r.stages.includes('compose'),false);}

// Actual asynchronous viewer orchestration: opt-in is local to the provisional,
// restores on success/error, keeps resource31, and the seed consumes real readback.
async function checkOrchestration(){
 class Clock{sample(){return {fresh:true,advance:true,tick:100};}}
 const window={HaloPrototype:{}},seeds=[],Class=vm.runInNewContext(read('slice/authored-lighting-playback.js').replace(/^import .*;\r?\n/gm,'').replace('export class AuthoredLightingPlayback','class AuthoredLightingPlayback')+'\nAuthoredLightingPlayback',{window,performance,AbortController,ViewerExposureClock:Clock,seedViewerExposure:(api,state,layers,palette,inputs,value)=>{seeds.push(value);return state;}});
 for(const opt of [undefined,false,true])for(const warm of [false,true])for(const fail of [false,true])for(const present of [false,true]){
  window.HaloPrototype.provisionalMeterOnly=opt;const prior={sentinel:true},order=[],options=present?{viewerExposureMeterOnly:prior}:{},context={data:{sourceMapHash:'m'},input:{inputs:{}},output:{width:864,height:505,internal:32856},mapOptions:options,spatial:{},location:{},view:{}};
  context.frames={views:new Map([['viewer',{cameraState:{}}]]),submit(hash,view,input,render){assert.equal(input.resourceId,31);order.push('submit');return render();},snapshot:()=>({views:[{cameraState:{}}]}),restore:()=>order.push('restore')};
  context.render=(native,output)=>{assert.equal(output.framebuffer,'private');assert.equal(options.viewerExposureMeterOnly,opt!==false&&warm);if(fail)throw Error('render failure');return {viewerExposureMeterOnly:options.viewerExposureMeterOnly};};
  const playback=Object.assign(Object.create(Class.prototype),{status:{},exposureClock:{},exposureTarget:()=>({key:'target'}),observeExposureTarget:()=>({key:'target'}),frameContext:()=>context,local:{prepareNativeSurfaceFirstUse:async()=>order.push('prepare')},renderer:{getContext:()=>({getParameter:()=>[]}),resetState:()=>order.push('reset')},api:{Halo3Exposure:{frameFactors:()=>({}),bloomParameters:()=>({}),resolveLayers:()=>({layers:[],palette:null})}},post:{target:()=>({framebuffer:'private'}),canPrepareExposureMeterOnly:()=>warm,exposureReadbackToken:()=>31,waitExposureReadback:async()=>({value:-1.625})},refresh:()=>order.push('refresh')});
  assert.equal(playback.ensureExposurePrepared({},2,{}, {clock:100,beforeProvisional:()=>()=>order.push('cleanup')}),false);
  if(fail)await assert.rejects(playback.exposurePreparation.promise,/render failure/);else{await playback.exposurePreparation.promise;assert.equal(playback.exposurePreparation.timings.meterOnly,opt!==false&&warm);assert.equal(seeds.at(-1),-1.625);}
  assert.equal(Object.hasOwn(options,'viewerExposureMeterOnly'),present,'flag ownership restored');assert.equal(options.viewerExposureMeterOnly,present?prior:undefined,'provisional flag cannot leak into visible render');assert.equal(order.indexOf('prepare')<order.indexOf('submit'),true);
 }
}
checkOrchestration().then(()=>console.log(`Provisional meter-only: ${comparisons} exact operation comparisons, warm/cold invalidation, complete scene ordering, private-output guards, failure restoration and async seed lifecycle passed.`)).catch(error=>{console.error(error);process.exitCode=1;});
