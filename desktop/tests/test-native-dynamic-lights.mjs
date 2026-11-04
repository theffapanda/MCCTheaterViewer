import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
// GPU simple dynamic lights (slice/native-dynamic-lights.js) against the traced native math:
// docs/dynamic-light-trace-2026-10-27.md. Fixtures are the assault rifle's exported cache data.
const require=createRequire(import.meta.url);
require('../web/slice/native-particle-functions.js');
const url=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const source=fs.readFileSync(new URL('../web/slice/native-dynamic-lights.js',import.meta.url),'utf8').replace("import './native-particle-functions.js';",'').replace(/from '(\.\/[^']+)'/g,(_,path)=>'from '+JSON.stringify(url(fs.readFileSync(new URL('../web/slice/'+path,import.meta.url),'utf8'))));
const L=await import(url(source));
const near=(a,b,eps=1e-5,m='')=>assert.ok(Math.abs(a-b)<=eps,`${m} ${a} != ${b}`);

// H3EK simple_lights_fx calculate_simple_light, ported for checking the packed block.
function radiance(block,o,p){
 const l=[block[o]-p[0],block[o+1]-p[1],block[o+2]-p[2]],d2=l[0]*l[0]+l[1]*l[1]+l[2]*l[2];if(d2>=block[o+16])return 0;
 const inv=1/Math.sqrt(d2||1e-30),dir=l.map(v=>v*inv);
 let fx=1/(block[o+3]+d2),fy=dir[0]*block[o+4]+dir[1]*block[o+5]+dir[2]*block[o+6];
 fx=Math.max(1e-4,fx*block[o+12]+block[o+14]);fy=Math.max(1e-4,fy*block[o+13]+block[o+15]);fy=Math.pow(fy,block[o+11])+block[o+7];
 const sat=v=>Math.min(1,Math.max(0,v));return block[o+8]*sat(fx)*sat(fy);
}

// Builder 14090E300: AR firing light (sphere, maximum 0.5, diffusion 0.1, smoothness 3).
const ar={position:[1,2,3],forward:[1,0,0],color:[2,1,.5],diffusion:.1,maximumDistance:.5,fieldOfView:Math.PI/2,smoothness:3,spherical:1};
const block=L.simpleLightBlock(new Float32Array(20),0,ar);
near(block[3],.1);near(block[4],-1);near(block[7],1);near(block[8],20,1e-4,'color / diffusion');near(block[11],3);
near(block[12],(.25+.1)*.1/.25);near(block[13],0,1e-7,'spherical 1 has no angular term');near(block[14],-.4);near(block[16],.25);
near(radiance(block,0,[1+1e-4,2,3]),20,1e-2,'full radiance at the light');
near(radiance(block,0,[1.4999,2,3]),0,5e-3,'zero at maximum distance');
assert.equal(radiance(block,0,[1.6,2,3]),0,'outside the bounding radius');
// Frustum cone: spherical 0, fov 60, smoothness 1: 1 on the axis, 0 at the cone edge.
const cone=L.simpleLightBlock(new Float32Array(20),0,{...ar,maximumDistance:10,diffusion:1,fieldOfView:Math.PI/3,smoothness:1,spherical:0});
const axis=radiance(cone,0,[3,2,3]),edge=radiance(cone,0,[1+2*Math.cos(Math.PI/6),2+2*Math.sin(Math.PI/6),3]);
near(cone[13]*1+cone[15],1,1e-5,'axis angular term');assert.ok(axis>0&&edge<1e-3*axis,'cone edge is dark');
// Field of view below 1e-4: no angular falloff (scale 0, offset 1).
const beam=L.simpleLightBlock(new Float32Array(20),0,{...ar,fieldOfView:0,spherical:0});near(beam[13],0);near(beam[15],1);

// Priority 140ADECD0: default tables (near 5, far 0, exponent 1), fade = clamp((p-0.3)/0.2).
let p=L.lightPriority({radius:.5,distance:5,viewScale:1});near(p.size,.05);near(p.priority,.25);assert.equal(p.distanceFade,0);
p=L.lightPriority({radius:.5,distance:1,viewScale:1});near(p.priority,1.25);assert.equal(p.distanceFade,1);
p=L.lightPriority({radius:7,distance:.01,viewScale:1});near(p.size,1);near(p.priority,5,1e-6,'distance floors at 0.1');
// Flashlight_3p enums: near _4 (index 5) = 6, far _6 (index 7) = -0.5, transition close (2) = 1.7.
p=L.lightPriority({radius:1,distance:1,viewScale:1,near:5,far:7,transition:2});const t=Math.pow(.5,1.7);near(p.priority,(1-t)*-.5+t*6);
near(L.viewScaleFromCamera({fov:2*Math.atan(Math.tan(70*Math.PI/360)/(16/9))*180/Math.PI,aspect:16/9}),1,1e-6,'70 degrees horizontal = scale 1');

// Barrel illumination (dll 1803671C0 / 1803611F0): 20 per second at 60 ticks.
near(L.barrelIllumination(100,100,20),1);near(L.barrelIllumination(100,101,20),1-20/60);near(L.barrelIllumination(100,102,20),1-40/60);
assert.equal(L.barrelIllumination(100,103,20),0);assert.equal(L.barrelIllumination(100,99,20),0);assert.equal(L.barrelIllumination(undefined,99,20),0);
const rifle={HeatIllumination:0,Triggers:[{Charging:{ChargedIllumination:0}}],Barrels:[{IlluminationRecoveryTime:.05,IlluminationRecoveryRate:20}]};
let w=L.weaponIllumination(rifle,()=>100,101);near(w.value,1-20/60);assert.deepEqual(w.unresolved,[]);
w=L.weaponIllumination({...rifle,HeatIllumination:1},()=>100,101);assert.deepEqual(w.unresolved,['weapon-heat-illumination']);
near(w.value,1-20/60,1e-6,'unknown heat does not erase a real barrel pulse');
const plasma={...rifle,HeatIllumination:1,Triggers:[{Charging:{ChargingTime:.8,ChargedIllumination:1}}]};
w=L.weaponIllumination(plasma,()=>undefined,100,{heat:.3,triggers:[{state:1,fraction:.6}]});near(w.value,.6);assert.deepEqual(w.unresolved,[]);
w=L.weaponIllumination(plasma,()=>undefined,100,{heat:.8,triggers:[{state:0,fraction:0}]});near(w.value,.8);
w=L.weaponIllumination(plasma,()=>undefined,100,{heat:.3,triggers:[{state:2,fraction:1}]});near(w.value,1);assert.deepEqual(w.unresolved,[],'charged coefficient 1 needs no unknown +0x194');
const coefficient={...plasma,Triggers:[{Charging:{ChargingTime:.8,ChargedIllumination:.4}}]};
w=L.weaponIllumination(coefficient,()=>undefined,100,{heat:0,triggers:[{state:2,fraction:1}],chargedIntensity:.5});near(w.value,.7);
const instantCharge={...coefficient,Triggers:[{Charging:{ChargingTime:0,ChargedIllumination:.4}}]};
w=L.weaponIllumination(instantCharge,()=>undefined,100,{heat:0,triggers:[{state:2,fraction:0}],chargedIntensity:.5});near(w.value,.7,1e-6,'charged state contributes even with zero charging time');
assert.ok(L.weaponIllumination(coefficient,()=>undefined,100,{heat:0,triggers:[{state:2,fraction:1}]}).unresolved.includes('weapon-charged-intensity:0'));

// Light function 140ADDB50 on the exported AR firing definition: (251,136,56)/255 * 0.5.
const definition={Flags:{value:0},Type:{value:0},MaximumDistance:.5,FrustumFieldOfView:Math.PI/2,DistanceDiffusion:.1,AngularSmoothness:3,PercentSpherical:1,
 Color:{InputVariable:{text:'invalid'},RangeVariable:{text:'invalid'},OutputModifier:{value:0},Function:{Data:{base64:'ATABADiI+wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='}}},
 Intensity:{InputVariable:{text:'invalid'},RangeVariable:{text:'invalid'},OutputModifier:{value:0},Function:{Data:{base64:'ATAAAAAAAD8AAAA/AAAAAAAAAAAAAAAAAAAAAAAAAAA='}}},
 NearPriority:{value:0},FarPriority:{value:0},TransitionDistance:{value:0}};
const c=L.lightColor(definition,1);near(c.color[0],251/255*.5,1e-6);near(c.color[1],136/255*.5,1e-6);near(c.color[2],56/255*.5,1e-6);
assert.equal(L.lightColor({...definition,Intensity:{...definition.Intensity,InputVariable:{text:'heat'}}},1).unresolved,'light-function-object-input');
assert.deepEqual(L.lightColor({...definition,Intensity:{...definition.Intensity,InputVariable:{text:'heat'}}},1,()=>.5).color,c.color);
const chargeGraph={Functions:[{Flags:{value:0},ImportName:{value:541,text:'primary_charged'},ExportName:{value:5753,text:'charging_lens_flare'},TurnOffWith:{value:0,text:'invalid'},MinimumValue:0,DefaultFunction:{Data:{base64:'CDQAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAAAAACwAAAACAAAABAAAzSlcTz4AAAAAAAAAAAcAAAD//39/1B0UP3hoQj+r6cG+pegmPQ=='}},ScaleBy:{value:0,text:'invalid'}}]};
const chargeImports=new Map([['primary_charged',.7]]);
assert.ok(L.attachmentFunction(chargeGraph,'charging_lens_flare',{imports:chargeImports})>0,'laser uses its authored function graph');
assert.equal(L.attachmentFunction(chargeGraph,'primary_charged',{imports:chargeImports}),.7);
assert.equal(L.attachmentFunction({},'invalid'),1,'unnamed scale defaults to one');

// Shared firing inputs: recorder/recovered rows participate without event14;
// player slot 7 never substitutes for weapon slot, life and frame order hold.
const tracks=[{id:'t1',lifetime:'life1',datum:7,start:[0,0],end:[110,0]}],shots=[90,100].map(clock=>({clock,order:1,lifetime:'life1',slot:7,weaponTagIndex:3820,weaponSlot:0,barrel:0}));
const fires=new L.FireIndex(shots,tracks);assert.equal(fires.lastFire('t1',3820,0,0,95),90);assert.equal(fires.lastFire('t1',3820,0,0,101),100);assert.equal(fires.lastFire('t1',3820,0,0,80),undefined);
assert.equal(fires.lastFire('t1',3820,0,0,100,0),90,'future order is not applied');
assert.equal(fires.lastFire('t1',3820,0,0,101,Infinity,[100,2]),undefined,'new held identity does not inherit old pulse');
const twinShots=[...shots,{...shots[1],clock:101,weaponSlot:1,recorderFire:true},{...shots[1],clock:102,weaponSlot:1,empty:true},{...shots[1],clock:104,weaponSlot:1,barrel:1,inventoryDerived:true},{...shots[1],clock:110,order:0,weaponSlot:1}];
const twinIndex=new L.FireIndex(twinShots,tracks);
assert.equal(twinIndex.lastFire('t1',3820,1,0,103),101,'recorder-only shot lights the second weapon, empty fire does not');
assert.equal(twinIndex.lastFire('t1',3820,0,0,103),100,'same tag does not merge hands');
assert.equal(twinIndex.lastFire('t1',3820,1,1,105),104,'recovered shot retains barrel');
assert.equal(twinIndex.lastFire('t1',3820,1,0,111),101,'fire at ended life excluded');
assert.equal(new L.FireIndex([{...shots[0],weaponSlot:null}],tracks).lastFire('t1',3820,7,0,100),undefined,'player slot is never weapon slot');
const inventory=[{key:[0,0],primary:0,secondary:1,weapons:{0:{tagIndex:3820},1:{tagIndex:3820}}}];
assert.equal(new L.FireIndex([{...shots[0],weaponSlot:null}],[{...tracks[0],inventory}]).shots.size,0,'ambiguous same-definition hands refused');
assert.equal(new L.FireIndex([{...shots[0],weaponSlot:null,order:undefined}],[{...tracks[0],inventory:[{...inventory[0],secondary:-1}]}]).lastFire('t1',3820,0,0,90),90,'unique legacy slot and unknown order resolve');

// Selector 14090DD90: budget 6 with seven equal priorities -> threshold = p + 0.01 drops every tie.
const light=(x,flags=0)=>({source:'l'+x,flags,position:[x,0,0],forward:[1,0,0],color:[1,1,1],diffusion:.1,maximumDistance:.5,radius:.5,fieldOfView:Math.PI/2,smoothness:3,spherical:1,near:0,far:0,transition:0});
const eye=[0,0,0],ring=Array.from({length:7},(_,i)=>({...light(0),position:[Math.cos(i),Math.sin(i),0]}));
assert.equal(L.packSimpleLights(ring,{budget:6,viewScale:1,eye}).count,0,'ties at the over-budget threshold fade out');
assert.equal(L.packSimpleLights(ring.slice(0,6),{budget:6,viewScale:1,eye}).count,6,'within budget');
// Never-priority-cull lights pass first and consume budget; the list stops at 8.
const many=Array.from({length:10},(_,i)=>light(.5+i*.01,0x100));assert.equal(L.packSimpleLights(many,{budget:20,viewScale:1,eye}).count,8);
// Distance fade 0 contributes nothing and is not uploaded.
assert.equal(L.packSimpleLights([light(5)],{budget:6,viewScale:1,eye}).count,0);
// Packed color carries distance fade squared (1 here).
const one=L.packSimpleLights([light(.8)],{budget:6,viewScale:1,eye});assert.equal(one.count,1);near(one.data[8],10,1e-4);

// End to end: one third-person rifle that fired this tick.
const T=new Float32Array(16);T[0]=1;T[5]=1;T[10]=1;T[15]=1;T[12]=.8;
const queries={lights:new Map([[3849,{tagId:3849,tag:'objects\\weapons\\rifle\\assault_rifle\\fx\\firing',data:definition}],[3850,{tagId:3850,tag:'objects\\weapons\\rifle\\assault_rifle\\flashlight_ar',data:{...definition,Flags:{value:2},Type:{value:1}}}]]),
 objectsById:new Map([[3820,{tagId:3820,group:'weap',data:{...rifle,Attachments:[{Type:{id:3849,group:'ligh'},Marker:{text:'primary_trigger'},ChangeColor:{value:0},PrimaryScale:{text:'illumination'}},{Type:{id:3850,group:'ligh'},Marker:{text:'flashlight'},ChangeColor:{value:0},PrimaryScale:{text:'flashlight_intensity'}}]}}]])};
const lights=new L.NativeDynamicLights();
const frame={queries,throttle:{maxGpuDynamicLights:6},clock:100.4,eye,viewScale:1,shots,tracks,weapons:[{trackId:'t1',mode:'third',identity:{weaponTagIndex:3820,weaponSlot:0}}],markerWorld:(id,marker,mode)=>id==='t1'&&marker==='primary_trigger'&&mode==='third'?{elements:T}:null};
lights.update(frame);assert.equal(lights.status.state,'ready');assert.equal(lights.count,1);near(lights.data[0],.8);near(lights.data[8],251/255*.5/.1,1e-4);
assert.ok(lights.status.unresolved.includes('attachment-scale:flashlight_intensity'),'unresolved scale names are reported');
lights.update({...frame,clock:103});assert.equal(lights.count,0,'flash gone after three ticks');
const leftMatrix=Float32Array.from(T);leftMatrix[12]=-.8;
const twoWeapons=[...frame.weapons,{trackId:'t1',mode:'third',identity:{weaponTagIndex:3820,weaponSlot:1}}];
const paired={...frame,shots:twinShots,clock:101,weapons:twoWeapons,markerWorld:(id,marker,mode,identity)=>marker==='primary_trigger'?{elements:identity.weaponSlot===1?leftMatrix:T}:null};
lights.update(paired);assert.equal(lights.count,2);assert.deepEqual(lights.status.lights.map(x=>x.weaponSlot),[0,1]);
near(lights.data[0],.8);near(lights.data[20],-.8);assert.ok(lights.data[28]>lights.data[8],'independent pulse ages');
lights.update({...paired,clock:90});assert.equal(lights.count,1,'backward seek restores the right-hand pulse only');
lights.update({...paired,clock:100,order:0});assert.equal(lights.count,0,'seek before firing order clears future light');
lights.update({...frame,weapons:[{...frame.weapons[0],mode:'first'},...frame.weapons]});assert.equal(lights.count,1,'one world light when both camera rigs are registered');assert.ok(!lights.status.unresolved.includes('first-person-owner-marker-substitute'));
const chargedQueries={...queries,objectsById:new Map([[3820,{group:'weap',data:{...plasma,Functions:chargeGraph.Functions,Attachments:[{Type:{id:3849,group:'ligh'},Marker:{text:'primary_trigger'},PrimaryScale:{text:'charging_lens_flare'}}]}}]])};
lights.update({...paired,clock:105,queries:chargedQueries,weaponInputs:{t1:{0:{weaponTagIndex:3820,heat:0,triggers:[{state:0,fraction:0}]},1:{weaponTagIndex:3820,heat:.1,triggers:[{state:1,fraction:.7}]}}}});
assert.equal(lights.count,1,'charged named function lights only its own hand');assert.equal(lights.status.lights[0].weaponSlot,1);
lights.update({...frame,throttle:{}});assert.equal(lights.status.state,'unresolved');
lights.update({...frame,queries:{objectsById:queries.objectsById,lights:new Map()}});assert.equal(lights.status.state,'unavailable');
console.log('Native dynamic lights: builder, priority, illumination, light function, fire index, selector and frame update passed.');
