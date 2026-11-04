#!/usr/bin/env node
// Workstream C: native projected-shadow caster selection (retail halo3.dll b209d845).
// 1) 20B868 LOD/shadow fade bytes and 28B2C0 terms (cache+0x448, camo, dead-biped aging).
// 2) 2a05f4 threshold [8AD07C] feedback.
// 3) 284638/2A0504 first-person rule and throttle flag 4.
// 4) 1800D862C MCC video-setting scaling of the throttle copy.
// 5) NativeObjectLighting.projectedShadowJobs: first-person job from the hidden third-person
//    model, world exclusion, fade alpha, LOD drop, child spheres, threshold state.
// 6) ViewerPoseCasters.plan on a hidden first-person game-state model.
'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path'),vm=require('vm');
const {openArchive}=require('../tools/asset-archive.cjs');
const web=path.resolve(__dirname,'..','web'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'c-selection-'));
const archive=openArchive(path.resolve(__dirname,'..','generated','assets.zip'));
try{for(const n of ['halo3-shadow-casters.js','halo3-shadows.js','halo3-shadow-volume.js','halo3-shadow-jobs.js']){const loose=path.join(web,n);fs.writeFileSync(path.join(dir,n),fs.existsSync(loose)?fs.readFileSync(loose):archive.read(n));}}
finally{archive.close();}
const C=require(path.join(dir,'halo3-shadow-casters.js')),J=require(path.join(dir,'halo3-shadow-jobs.js'));
const f=Math.fround,m=(a,b)=>f(f(a)*f(b)),s=(a,b)=>f(f(a)-f(b)),d=(a,b)=>f(f(a)/f(b)),ad=(a,b)=>f(f(a)+f(b));
const chief={disappear:80,beginFade:70,shadowFade:10,instanceDisappear:0};

// ---- 1. 20B868 / 28B2C0 ----
{
 // Inside the shadow fade distance: shadow 255; disappear fade 1 (d < begin fade 70).
 let r=C.lodFade({distance:6.5,radius:.44,threshold:1,model:chief,lodScale:1});
 assert.deepEqual(r.bytes.slice(0,1).concat(r.bytes.slice(2)),[255,255,255]);
 // Partial: x = 11.7, S = 10, W = 7r = 3.08 -> 1 - 1.7/3.08.
 const W=m(.44,7),expect=s(1,d(s(11.7,10),W));
 r=C.lodFade({distance:11.7,radius:.44,threshold:1,model:chief,lodScale:1});
 assert.equal(r.bytes[2],Math.trunc(m(expect,255)));assert.equal(r.bytes[3],r.bytes[2]);
 // The threshold multiplies the distance only for the shadow fade.
 r=C.lodFade({distance:9,radius:.44,threshold:1.5,model:chief,lodScale:1});
 assert.equal(r.bytes[2],0,'x = 13.5 >= S + W');assert.equal(r.bytes[0],255,'disappear fade uses the plain distance');
 // Below the 0.03 floor -> 0.
 r=C.lodFade({distance:ad(10,m(W,.98)),radius:.44,threshold:1,model:chief,lodScale:1});assert.equal(r.bytes[2],0);
 // Disappear fade between begin fade and disappear, scaled by the object fade modifier.
 r=C.lodFade({distance:75,radius:.44,threshold:1,model:chief,lodScale:1});assert.equal(r.bytes[0],Math.trunc(m(s(1,d(5,10)),255)));
 r=C.lodFade({distance:75,radius:.44,threshold:1,model:chief,lodScale:.5});assert.equal(r.bytes[0],0,'scaled disappear 40 < d');
 r=C.lodFade({distance:75,radius:.44,threshold:1,model:chief,lodScale:5});assert.equal(r.bytes[0],255,'modifier clamps to 3: begin fade 210');
 // No model (definition +0x40 NONE): every byte 0 -> not added to the visible list.
 assert.deepEqual(C.lodFade({distance:1,radius:1,threshold:1,model:null,lodScale:1}).bytes,[0,0,0,null]);
 // Object +4 bit 19.
 assert.deepEqual(C.lodFade({distance:1e6,radius:1,threshold:1,model:chief,lodScale:1,alwaysVisible:true}).bytes,[255,255,255,null]);
 // Projected-size path when the model has no fade distances: clamp((diameter - 30) / 6).
 r=C.lodFade({distance:5,radius:.5,threshold:1,model:{disappear:0,beginFade:0,shadowFade:10,instanceDisappear:0},lodScale:1,projectedDiameter:33});
 assert.equal(r.bytes[0],Math.trunc(m(d(s(33,30),6),255)));
 assert.throws(()=>C.lodFade({distance:5,radius:.5,threshold:1,model:{disappear:0,beginFade:0,shadowFade:10,instanceDisappear:0},lodScale:1}),/projected diameter/);
 // 28B2C0: d = |c - e| * view+0x34; cache+0x448 term (clamp(s,2,8)-2)/6; biped camo twice.
 r=C.objectFade({eyeDistance:5,viewScale:1.3,shadowAllowed:true,objectType:0,radius:.44,threshold:1,model:chief,lodScale:1,scalar1ec:5});
 assert.equal(r.distance,m(5,1.3));assert.equal(r.bytes[2],Math.trunc(m(m(s(5,2),f(1/6)),255)));
 assert.equal(C.objectFade({eyeDistance:5,viewScale:1,shadowAllowed:true,objectType:0,radius:.44,threshold:1,model:chief,lodScale:1,scalar1ec:1}).bytes[2],0,'scalar1ec <= 2 -> 0');
 assert.equal(C.objectFade({eyeDistance:5,viewScale:1,shadowAllowed:true,objectType:0,radius:.44,threshold:1,model:chief,lodScale:1,scalar1ec:null}).bytes[2],255,'no cache (28BAC4 -1): no term');
 const once=Math.trunc(m(s(1,.25),255)),twice=Math.trunc(m(s(1,.25),once));
 assert.equal(C.objectFade({eyeDistance:5,viewScale:1,shadowAllowed:true,objectType:0,radius:.44,threshold:1,model:chief,lodScale:1,camo:.25}).bytes[2],twice,'biped: 28B428 and 350AD0(0x90) terms');
 assert.equal(C.objectFade({eyeDistance:5,viewScale:1,shadowAllowed:true,objectType:1,radius:.44,threshold:1,model:chief,lodScale:1,camo:.25}).bytes[2],once,'vehicle: 350AD0 only');
 assert.equal(C.objectFade({eyeDistance:5,viewScale:1,shadowAllowed:true,objectType:2,radius:.44,threshold:1,model:chief,lodScale:1,camo:.25}).bytes[2],255,'weapon: no camo term');
 assert.equal(C.objectFade({eyeDistance:5,viewScale:1,shadowAllowed:false,objectType:0,radius:.44,threshold:1,model:chief,lodScale:1}).bytes[2],0,'slot without the shadow bit');
 // Dead biped (entry bit 2): distance grows to 3.125x over 20 s; shadow fades 2..3 s after +0x3A0.
 r=C.objectFade({eyeDistance:4,viewScale:1,ageFade:true,ageSeconds:20,settledSeconds:2.5,shadowAllowed:true,objectType:0,radius:.44,threshold:1,model:chief,lodScale:1});
 assert.equal(r.distance,m(4,3.125));assert.equal(r.bytes[2],Math.trunc(m(f(Math.trunc(m(s(1,d(s(12.5,10),W)),255))),s(1,s(2.5,2)))));
 assert.equal(C.objectFade({eyeDistance:4,viewScale:1,ageFade:true,ageSeconds:20,settledSeconds:9,localPlayerUnit:true,shadowAllowed:true,objectType:0,radius:.44,threshold:1,model:chief,lodScale:1}).distance,m(4,3.125));
 assert.throws(()=>C.objectFade({eyeDistance:4,viewScale:1,ageFade:true,shadowAllowed:true,objectType:0,radius:.44,threshold:1,model:chief,lodScale:1}),/\+0xA4/);
 assert.equal(C.eyeDistance([3,4,0],[0,0,0]),5);
}
// ---- 2. 2a05f4 threshold ----
{
 assert.equal(C.INITIAL_THRESHOLD,1);
 assert.equal(C.nextThreshold(1,11,5),f(1.1));assert.equal(C.nextThreshold(1,6,5),f(1.01));
 assert.equal(C.nextThreshold(2,3,5),ad(m(2,.99),f(.009999990463256836)));assert.equal(C.nextThreshold(1,0,5),1,'floor 1.0');
 assert.equal(C.nextThreshold(1.5,4,5),f(1.5),'budget-1 <= count <= budget: unchanged');
 assert.equal(C.nextThreshold(1.5,40,5,{frozen:true}),f(1.5),'cinematic');assert.equal(C.nextThreshold(1.5,40,5,{special:true}),f(1.5),'throttle flag 8');
 assert.equal(C.nextThreshold(1.5,40,0),f(1.5),'budget <= 0 returns before the loop');
 // selectVisible keeps using the same tail.
 const state={budget:1,excludedObject:-1,flags:0,freezeBudget:false,threshold:1,sizeScale:1,baseSize:512};
 const entries=[0,1,2].map(i=>({objectId:i,flags:2,count:1,alpha8:200,alpha9:0,usePrimaryAlpha:true}));
 const lookup=id=>({objectType:0,mode:0,objectFlag6:0,definitionFlags:0,tableFlag2:0,objectFlag4:0,parent10:-1,center:[0,0,0],radius:1,scale:1,modelReference:-1});
 assert.equal(C.selectVisible(entries,state,lookup,()=>true).threshold,f(1.1),'3 casters > 2 * budget');
}
// ---- 3. 284638 / 2A0504 ----
{
 assert.deepEqual(C.firstPersonShadow({flags:0,perspective:0,unit:'u',camo:.25}),{draw:true,excluded:'u',alpha:s(1,.25),size:1});
 const off=C.firstPersonShadow({flags:4,perspective:0,unit:'u'});assert.equal(off.draw,false);assert.equal(off.excluded,'u','flag 4 still excludes the unit (284638 ebx)');
 assert.equal(C.firstPersonShadow({flags:0,perspective:1,unit:'u'}).excluded,null,'third person: no exclusion');
 assert.equal(C.firstPersonShadow({flags:0,perspective:0,unit:'u',camo:3}).alpha,1,'camo outside [0,1] leaves alpha 1');
}
// ---- 4. 1800D862C ----
{
 const entry=J.throttleEntry({performanceThrottle:{schema:'mcc-performance-throttle/v1',flags:8,maxShadowCastingObjects:5,shadowQualityLod:.7,maxGpuDynamicLights:6,gpuLightFadeDistanceScale:1,maxCpuDynamicLights:2,cpuLightFadeDistanceScale:.7,objectFadeModifier:1,tags:['t']}});
 const medium=J.mccThrottle(entry,{available:true,lightingQuality:1,shadowQuality:1,detailsQuality:1});
 assert.deepEqual([medium.budget,medium.sizeScale,medium.flags,medium.maxGpuDynamicLights,medium.objectFadeModifier,medium.unresolved.length],[5,f(.7),8,6,1,0]);
 const low=J.mccThrottle(entry,{available:true,lightingQuality:0,shadowQuality:0,detailsQuality:0});
 assert.deepEqual([low.budget,low.sizeScale,low.flags,low.maxGpuDynamicLights,low.maxCpuDynamicLights,low.gpuLightFadeDistanceScale,low.cpuLightFadeDistanceScale,low.objectFadeModifier],[2,m(.7,.5),8|2|4,3,1,f(.5),m(.7,.5),f(.5)]);
 const high=J.mccThrottle(entry,{available:true,lightingQuality:2,shadowQuality:2,detailsQuality:2});
 assert.deepEqual([high.budget,high.sizeScale,high.maxGpuDynamicLights,high.gpuLightFadeDistanceScale,high.objectFadeModifier],[15,1,18,1,3]);
 const none=J.mccThrottle(entry,{available:false});assert.equal(none.budget,5);assert.equal(none.unresolved.length,3);
 assert.equal(J.mccThrottle(J.throttleEntry({performanceThrottle:{schema:'mcc-performance-throttle/v1',flags:0,maxShadowCastingObjects:5,shadowQualityLod:.7}}),{available:true,lightingQuality:1,shadowQuality:1,detailsQuality:1}).objectFadeModifier,null,'older scene: fade modifier missing');
 assert.deepEqual(Object.keys(J.throttleEntry({performanceThrottle:{schema:'mcc-performance-throttle/v1',flags:0,maxShadowCastingObjects:5,shadowQualityLod:.7,tags:['a']}})),['flags','maxShadowCastingObjects','shadowQualityLod','source']);
}
// ---- 5. NativeObjectLighting.projectedShadowJobs ----
{
 const source=fs.readFileSync(path.join(web,'slice','native-object-lighting.js'),'utf8');
 class Vector3{constructor(x=0,y=0,z=0){this.x=x;this.y=y;this.z=z;}set(x,y,z){this.x=x;this.y=y;this.z=z;return this;}applyMatrix4(mat){const e=mat.elements,x=this.x,y=this.y,z=this.z;this.x=e[0]*x+e[4]*y+e[8]*z+e[12];this.y=e[1]*x+e[5]*y+e[9]*z+e[13];this.z=e[2]*x+e[6]*y+e[10]*z+e[14];return this;}}
 class Matrix4{constructor(){this.elements=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];}copy(o){this.elements=o.elements.slice();return this;}}
 const N=vm.runInNewContext(source.replace(/^import .*;\r?\n/gm,'').replace(/^export /gm,'')+'\nNativeObjectLighting',{Float32Array,Math,Number,Set,Map,Array,String,Object,Error,JSON,T:{Matrix4,Vector3},window:{HaloPrototype:{},HaloMccVideoSettings:{available:true,lightingQuality:1,shadowQuality:1,detailsQuality:1}},globalThis:{}});
 const node=(name,userData={},children=[],visible=true)=>{const n={name,userData,children,visible,parent:null,matrixWorld:{elements:[1,0,0,0,0,1,0,0,0,0,1,0,2,0,0,1]},updateWorldMatrix(){},updateMatrixWorld(){},traverse(fn){fn(this);for(const c of this.children)c.traverse(fn);}};for(const c of children)c.parent=n;return n;};
 const focus={id:'player:1:0',kind:'player',tag:'chief',scale:1},other={id:'player:2:0',kind:'player',tag:'chief',scale:1},far={id:'player:3:0',kind:'player',tag:'chief',scale:1};
 const gun=node('gun',{nativeFunctionTagIndex:77});
 const tpFocus=node('tp-focus',{lightingSubject:focus},[gun],false),fpArms=node('fp-arms',{lightingSubject:focus}),tpOther=node('tp-other',{lightingSubject:other}),tpFar=node('tp-far',{lightingSubject:far});
 const scene={children:[tpFocus,fpArms,tpOther,tpFar]};
 const definition={data:{ObjectType:{Halo3Retail:{value:0}},LightmapShadowMode:{value:0},ObjectFlags:{FlagsMCC:{value:0}},BoundingRadius:.44},modelLod:{disappearDistance:80,beginFadeDistance:70,shadowFadeDistance:10,instanceDisappearDistance:0}};
 const cachedState={currentValid:true,shadowCurrent:[0,0,-1]},cached=scalar1ec=>({state:cachedState,probe:{scalar1ec}});
 const lighting=Object.create(N.prototype);
 Object.assign(lighting,{api:{Halo3ShadowJobs:J,Halo3ShadowCasters:C},local:{scene:{performanceThrottle:{schema:'mcc-performance-throttle/v1',tags:['t'],flags:0,maxShadowCastingObjects:1,shadowQualityLod:.7,objectFadeModifier:1}}},status:{},
  queries:{objects:new Map([['chief',definition]]),objectsById:new Map([[77,{data:{BoundingRadius:.3,BoundingOffset:{X:0,Y:0,Z:0}}}]])},
  activeSubjects:new Set([focus.id,other.id,far.id]),cache:new Map([[focus.id,cached(8)],[other.id,cached(5)],[far.id,cached(8)]]),
  subjectInputs:new Map([[focus.id,{geometry:{position:[0,0,0],radius:.44,type:0}}],[other.id,{geometry:{position:[0,4,0],radius:.44,type:0}}],[far.id,{geometry:{position:[0,200,0],radius:.44,type:0}}]]),
  subjectRoots:new Map([[focus.id,fpArms],[other.id,tpOther],[far.id,tpFar]])});
 const camera={isPerspectiveCamera:true,fov:59.7,aspect:16/9,matrixWorld:{elements:[1,0,0,0, 0,0,1,0, 0,-1,0,0, 0,0,.6,1]}};
 lighting.projectedShadowJobs(camera,720,{foregroundPass:{enabled:true,roots:new Set([fpArms])},scene});
 const st=lighting.status.projectedShadows,inputs=lighting.shadowJobInputs;
 assert.equal(st.state,'constructed');assert.equal(st.firstPerson.state,'job');
 assert.deepEqual(inputs.map(i=>i.id),[focus.id,other.id],'2A0504 first, then the world list; the focus unit is excluded and the far unit is LOD-dropped');
 assert.equal(inputs[0].root,tpFocus,'first-person caster = hidden third-person model');assert.equal(inputs[0].firstPerson,true);assert.equal(inputs[0].size,1);assert.equal(inputs[0].alpha,1);
 assert.equal(inputs[0].childSpheres,1,'held weapon sphere (29dd68)');assert.ok(inputs[0].bounds.radial>.44,'child sphere expands the box');
 const viewScale=N.prototype.constructor&&f(f(2*Math.atan(Math.tan(59.7*Math.PI/360)*(16/9)))/f(1.2217304706573486));
 const fade=C.objectFade({eyeDistance:C.eyeDistance([0,4,0],[0,0,.6]),viewScale,shadowAllowed:true,objectType:0,radius:.44,threshold:1,model:chief,lodScale:1,scalar1ec:5});
 assert.equal(inputs[1].alpha,f(fade.bytes[2]/255),'receiver alpha = fade byte 2 / 255');
 assert.ok(st.dropped.some(x=>x.subject===far.id&&/byte 0/.test(x.reason)));
 assert.equal(lighting.shadowThreshold,1,'one world caster against budget 1: unchanged');
 // Over budget: threshold grows; ShadowQuality 0 removes the first-person job but keeps the exclusion.
 lighting.local.scene.performanceThrottle={...lighting.local.scene.performanceThrottle,maxShadowCastingObjects:0};
 lighting.projectedShadowJobs(camera,720,{foregroundPass:{enabled:true,roots:new Set([fpArms])},scene});
 assert.equal(lighting.shadowThreshold,1,'budget 0: 2a05f4 returns before the tail');
 lighting.local.scene.performanceThrottle={...lighting.local.scene.performanceThrottle,maxShadowCastingObjects:1};
 lighting.activeSubjects.add('player:4:0');lighting.cache.set('player:4:0',cached(8));lighting.subjectInputs.set('player:4:0',{geometry:{position:[1,3,0],radius:.44,type:0}});lighting.subjectRoots.set('player:4:0',node('tp-4',{lightingSubject:{id:'player:4:0',tag:'chief',scale:1}}));
 lighting.activeSubjects.add('player:5:0');lighting.cache.set('player:5:0',cached(8));lighting.subjectInputs.set('player:5:0',{geometry:{position:[-1,3,0],radius:.44,type:0}});lighting.subjectRoots.set('player:5:0',node('tp-5',{lightingSubject:{id:'player:5:0',tag:'chief',scale:1}}));
 lighting.projectedShadowJobs(camera,720,{foregroundPass:{enabled:true,roots:new Set([fpArms])},scene});
 assert.equal(lighting.shadowThreshold,f(1.1),'3 world casters > 2 * budget 1');
 // Third-person view: no first-person job, nothing excluded.
 lighting.shadowThreshold=1;lighting.subjectRoots.set(focus.id,tpFocus);tpFocus.visible=true;
 lighting.projectedShadowJobs(camera,720,{foregroundPass:{enabled:false,roots:new Set()},scene});
 assert.equal(lighting.status.projectedShadows.firstPerson.state,'none');assert.ok(lighting.shadowJobInputs.some(i=>i.id===focus.id&&!i.firstPerson));
 // A prepared scene without the hlmt LOD export keeps alpha 1 and says why.
 delete definition.modelLod;lighting.projectedShadowJobs(camera,720,{foregroundPass:{enabled:false,roots:new Set()},scene});
 assert.ok(lighting.shadowJobInputs.every(i=>i.alpha===1));assert.ok(lighting.status.projectedShadows.unresolved.some(u=>/hlmt LOD export/.test(u)));
 // Orthographic orbit view: no 2a704c size or 28B2C0 view scale, so no job is built; the threshold
 // still follows 2a05f4 with zero controlled casters, as the unresolved fades left it before.
 lighting.local.scene.performanceThrottle={...lighting.local.scene.performanceThrottle,maxShadowCastingObjects:5};lighting.shadowThreshold=1.5;
 const ortho={isOrthographicCamera:true,matrixWorld:{elements:[1,0,0,0, 0,0,1,0, 0,-1,0,0, 0,0,30,1]}};
 lighting.projectedShadowJobs(ortho,720,{foregroundPass:{enabled:false,roots:new Set()},scene});
 const orbit=lighting.status.projectedShadows;
 assert.equal(orbit.state,'unsupported');assert.deepEqual(lighting.shadowJobInputs,[]);
 assert.equal(lighting.shadowThreshold,C.nextThreshold(1.5,0,orbit.controls.budget),'orbit threshold decays as with zero controlled casters');
}
// ---- 6. ViewerPoseCasters.plan(hiddenRoot) ----
{
 const src=fs.readFileSync(path.join(web,'slice','native-shadow-casters.js'),'utf8');
 const P=vm.runInNewContext(src.replace(/^export const /gm,'const ').replace(/^export /gm,'')+'\nViewerPoseCasters',{Float32Array,Uint16Array,Uint32Array,Uint8Array,Math,Number,Object,Array,Error,WeakMap});
 const mesh=name=>({name,isMesh:true,visible:true,layers:null,geometry:{attributes:{position:{array:new Float32Array(9),itemSize:3,count:3}},groups:[],drawRange:{start:0,count:Infinity}},material:{visible:true}});
 const tv=function(fn){if(this.visible===false)return;fn(this);for(const c of this.children||[])tv.call(c,fn);};
 const body=Object.assign(mesh('body'),{traverseVisible:tv}),gunMesh=Object.assign(mesh('gun'),{traverseVisible:tv});
 const root={visible:false,children:[body,gunMesh],traverseVisible:tv};
 const casters=new P({createMesh(){},gl:{}});
 assert.equal(casters.plan(root).parts.length,0,'hidden root: ordinary plan casts nothing');
 assert.deepEqual(casters.plan(root,null,{hiddenRoot:true}).parts.map(p=>p.mesh.name),['body','gun']);
}
console.log('native shadow selection passes: 20B868/28B2C0 fade bytes, 2a05f4 threshold, 284638/2A0504 first-person rule, 1800D862C MCC scaling, job builder (first person, exclusion, fade alpha, LOD drop, child spheres), hidden-root caster plan');
