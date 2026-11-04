'use strict';
// Scenario scenery light-probe route (halo3.dll 3ae77c / 3426dc / 34b994, 28c2c4 type-6 gate):
// resolveSceneryRoute against lightmap SceneryLightProbes, and updateReplayCache routing a
// registered scenario scenery subject through the ordinary cache path with the baked probe.
const assert=require('assert'),fs=require('fs'),path=require('path');
const web=path.join(__dirname,'..','web');
const probes=require(path.join(web,'halo3-playback-probes.js')),{decodeFixedProbe}=require(path.join(web,'halo3-probes.js'));
const {resolveSceneryRoute,updateReplayCache}=probes;
const lightProbe=(k=0)=>({DominantLightDirection:[15086,12839,14178],DominantLightIntensity:[14943+k,14773,13959],SHRed:Array(9).fill(13795),SHGreen:Array(9).fill(13651),SHBlue:Array(9).fill(12830)});
const id=(value,bsp,type,source)=>({UniqueHandle:{Value:value},OriginBspIndex:bsp,ObjectType:{Halo3Retail:{value:type}},Source:{value:source}});
const lightmap={SceneryLightProbes:[{ObjectId:id(0xCA2C0000,-1,6,1),LightProbe:lightProbe(0)},{ObjectId:id(0xD45800E4,0,6,0),LightProbe:lightProbe(1)},{ObjectId:id(0xD45800E5,0,6,1),LightProbe:lightProbe(2)}]};
const entries=[{index:0,lightmap}];
const identity=o=>({uniqueId:0xCA2C0000,originBsp:0,objectType:6,source:1,lightAirprobe:0,modelFlags:0,...o});

// 34b994: origin BSP ignored for source 1 (probe 0 has -1), compared for source 0.
assert.deepStrictEqual((({route,bsp,index})=>({route,bsp,index}))(resolveSceneryRoute(identity(),entries)),{route:'fixed-probe',bsp:0,index:0});
assert.strictEqual(resolveSceneryRoute(identity({uniqueId:0xD45800E4,source:0,originBsp:1}),entries).route,'dynamic');
assert.strictEqual(resolveSceneryRoute(identity({uniqueId:0xD45800E4,source:0,originBsp:0}),entries).index,1);
assert.strictEqual(resolveSceneryRoute(identity({uniqueId:0xD45800E5,source:2}),entries).route,'dynamic');
// 3ae77c routes ahead of the baked probe, and inputs that are not ported, stay unsupported.
for(const o of [{modelFlags:8},{modelFlags:0x20},{modelFlags:null},{lightAirprobe:0x1C8},{lightAirprobe:1533}])assert.strictEqual(resolveSceneryRoute(identity(o),entries).route,'unsupported',JSON.stringify(o));
assert.strictEqual(resolveSceneryRoute(identity({modelFlags:0x10}),entries).route,'fixed-probe');
assert.strictEqual(resolveSceneryRoute(identity(),[...entries,{index:1,lightmap}]).route,'unsupported');
// Machines (type 7) read MachineLightProbes, which this route does not port: dynamic query.
assert.strictEqual(resolveSceneryRoute(identity({objectType:7}),entries).route,'dynamic');

// updateReplayCache with stub queries: geometry type 6, a registry like create()'s.
function queriesFor(route){
 const calls={sample:0,fixed:0};const position=[1,2,3];
 return {calls,geometry:()=>({position,radius:.6,type:6}),
  sample:()=>{calls.sample++;return {resolved:true,route:'world-surface',sh:[Array(9).fill(.1),Array(9).fill(.1),Array(9).fill(.1)],direction:[0,0,1],intensity:[.1,.1,.1],scalar1ec:10,canInterpolate:true};},
  sceneryRoute:()=>route,
  fixedProbe:()=>{calls.fixed++;return {...decodeFixedProbe({directionHalf:lightProbe().DominantLightDirection,intensityHalf:lightProbe().DominantLightIntensity,shHalf:[lightProbe().SHRed,lightProbe().SHGreen,lightProbe().SHBlue]},position),canInterpolate:false};}};
}
const subject={id:'object:authored:scenery:83',kind:'object',tag:'objects\\levels\\solo\\010_jungle\\dam_fusebox\\dam_fusebox',position:[1,2,3],basis:[[1,0,0],[0,1,0],[0,0,1]],up:[0,0,1],scale:1};
const options={clock:617,importance:.2,seekEpoch:1};
// Unregistered type 6 keeps the earlier specialized direct sample.
let q=queriesFor(null),r=updateReplayCache(null,subject,options,q);
assert.strictEqual(r.specialized,true);assert.strictEqual(r.state,null);assert.strictEqual(q.calls.sample,1);assert.strictEqual(r.sceneryRoute,null);
// Unsupported routes keep it too.
q=queriesFor({route:'unsupported'});r=updateReplayCache(null,subject,options,q);assert.strictEqual(r.specialized,true);assert.strictEqual(q.calls.fixed,0);
// Baked probe: ordinary cache path, producer returns the fixed probe; no dynamic query.
q=queriesFor({route:'fixed-probe',bsp:0,index:0});r=updateReplayCache(null,subject,options,q);
assert.strictEqual(r.specialized,false);assert.ok(r.state,'lifecycle state');assert.strictEqual(q.calls.fixed,1);assert.strictEqual(q.calls.sample,0);
assert.strictEqual(r.probe.route,'fixed-probe');assert.strictEqual(r.probe.scalar1ec,10);assert.strictEqual(r.sceneryRoute,'fixed-probe');
const decoded=decodeFixedProbe({directionHalf:lightProbe().DominantLightDirection,intensityHalf:lightProbe().DominantLightIntensity,shHalf:[lightProbe().SHRed,lightProbe().SHGreen,lightProbe().SHBlue]},[1,2,3]);
assert.deepStrictEqual(r.probe.sh,decoded.sh);
// Later ticks stay on the cache path and keep the baked probe.
const r2=updateReplayCache(r,subject,{...options,clock:618},q);assert.strictEqual(r2.specialized,false);assert.deepStrictEqual(r2.probe.sh,decoded.sh);assert.strictEqual(q.calls.sample,0);
// Unmatched scenario scenery: ordinary cache path with the dynamic query.
q=queriesFor({route:'dynamic'});r=updateReplayCache(null,subject,options,q);assert.strictEqual(r.specialized,false);assert.strictEqual(q.calls.sample,1);assert.strictEqual(q.calls.fixed,0);
// A route that appears after a specialized first draw resets instead of reusing the packet.
q=queriesFor(null);const first=updateReplayCache(null,subject,options,q);q.sceneryRoute=()=>({route:'fixed-probe',bsp:0,index:0});
const again=updateReplayCache(first,subject,{...options,clock:617.5},q);assert.strictEqual(again.reset,true);assert.strictEqual(again.specialized,false);assert.strictEqual(again.probe.route,'fixed-probe');

// Ghost Town (map 11ac7cfa): the first SceneryLightProbe is placement 0's id (+0x38 0xCA2C0000).
const scene=path.join(process.env.LOCALAPPDATA||'','MCCTheaterViewer','Beta','LocalScenes','ff8f085c1bb1a156de6a7ff034faffbb83ebb63ed332453d89340142de8c2451','query-bsp-0-lightmap-definition.json');
if(fs.existsSync(scene)){const lm=JSON.parse(fs.readFileSync(scene,'utf8'));const g=resolveSceneryRoute(identity(),[{index:0,lightmap:lm}]);assert.strictEqual(g.route,'fixed-probe');assert.strictEqual(g.index,0);
 const p=decodeFixedProbe({directionHalf:g.probe.DominantLightDirection,intensityHalf:g.probe.DominantLightIntensity,shHalf:[g.probe.SHRed,g.probe.SHGreen,g.probe.SHBlue]},[0,0,0]);assert.ok(p.sh.flat().every(Number.isFinite));console.log('Ghost Town probe 0 sh0',p.sh.map(c=>c[0].toFixed(4)).join(','));}
else console.log('Ghost Town prepared scene absent; real-probe check skipped');
console.log('scenery light probes ok');
