'use strict';
const assert=require('node:assert/strict');
const {compilePowerSites,compilePowerAcquisitions,stateAt,groundIdleAt}=require('../web/analysis-overlays.js');
const GroundWeapons=require('../web/ground-weapons.js');

const replay={firstClock:0,lastClock:600,
  mapVariant:{scene:{objects:[{sourceFileOffset:44,tagIndex:10,tagPath:'objects\\multi\\powerups\\powerup_red\\powerup_red',properties:{spawnTime:5}}]}},
  groundWeapons:{objects:[
    {tagIndex:7,tagPath:'objects\\weapons\\support_high\\rocket_launcher\\rocket_launcher',scenarioPlacement:2,start:[60,1],end:[120,1],poses:[{position:[1,2,3],source:'scenario-creation-fallback'},{key:[60,1],position:[1.1,2,3],source:'recorded-object',positionSourceBit:1}]},
    {tagIndex:7,tagPath:'objects\\weapons\\support_high\\rocket_launcher\\rocket_launcher',scenarioPlacement:2,start:[300,1],end:null,poses:[{position:[1,2,3],source:'scenario-creation-fallback'},{key:[300,1],position:[1.1,2,3],source:'recorded-object',positionSourceBit:2}]},
    {tagIndex:8,tagPath:'objects\\weapons\\rifle\\sniper_rifle\\sniper_rifle',scenarioPlacement:4,start:[80,1],poses:[{position:[4,5,6],source:'scenario-creation-fallback'},{key:[80,1],position:[4,5,6.1],source:'recorded-object',positionSourceBit:3}],attachments:[{key:[180,1],parent:'1234'}]},
    {tagIndex:7,tagPath:'objects\\weapons\\support_high\\rocket_launcher\\rocket_launcher',scenarioPlacement:2,start:[200,1],poses:[{position:[1,2,3],source:'scenario-creation-fallback'},{key:[200,1],position:[9,9,9],source:'recorded-object',positionSourceBit:4}]}
  ]},
  equipment:{objects:[
    {tagIndex:10,scenarioPlacement:65535,variantPlacement:{position:[7,8,9],sourceFileOffset:44},start:[90,1],end:[150,1]},
    {tagIndex:11,scenarioPlacement:65535,variantPlacement:{position:[10,11,12]},start:[100,1],end:null},
    {tagIndex:10,scenarioPlacement:65535,variantPlacement:{position:[7,8,9]},start:[300,1],end:null,positions:[[300,1,0,20,20,20,99,0]]}
  ]}
};
const items=[{id:10,name:'objects\\multi\\powerups\\powerup_red\\powerup_red'},
  {id:11,name:'objects\\multi\\powerups\\powerup_blue\\powerup_blue'}];
const sites=compilePowerSites(replay,items);
assert.equal(sites.length,4,'only placed power items become spawn sites');
const rockets=sites.find(s=>s.kind==='rockets');
assert.equal(rockets.appearances.length,2,'same authored slot groups successive appearances');
assert(!rockets.appearances.some(row=>row.start[0]===200),'offsite object retaining the spawn slot is not a respawn');
assert.deepEqual(stateAt(rockets,100),{state:'available'});
assert.deepEqual(stateAt(rockets,150),{state:'countdown',seconds:2.5,nextClock:300});
assert.deepEqual(groundIdleAt(rockets,100),{seconds:1,pickup:false,complete:true},'known ground lifetime is visible while the weapon is still on the map');
assert.deepEqual(groundIdleAt(rockets,150),{seconds:1,pickup:false,complete:true},'idle duration remains available after departure');
const respawnSite={appearances:[{start:[0,1],departure:[10,3]},{start:[20,4],departure:null}]};
assert.deepEqual(stateAt(respawnSite,10,2),{state:'available'},'weapon stays present until its recorded departure order');
assert.deepEqual(stateAt(respawnSite,10,3),{state:'countdown',seconds:10/60,nextClock:20},'countdown starts at recorded departure');
assert.deepEqual(stateAt(rockets,400),{state:'available'});
assert.equal(stateAt(sites.find(s=>s.kind==='sniper'),200).state,'unobserved','pickup without another observed spawn has no timer');
assert.equal(sites.find(s=>s.kind==='overshield').position[0],7);
assert.equal(sites.find(s=>s.kind==='camo').position[0],10);
assert.deepEqual(stateAt(sites.find(s=>s.kind==='overshield'),180),{state:'unobserved'},'no countdown without another appearance at the spawn');
assert.equal(sites.find(s=>s.kind==='overshield').appearances.length,1,'offsite equipment is not a powerup respawn');
const manifest={map:{sha256:'map',objectTagIndices:[7,8],worldWeapons:{definitions:{7:{tagPath:'objects\\weapons\\support_high\\rocket_launcher\\rocket_launcher'},8:{tagPath:'objects\\weapons\\rifle\\sniper_rifle\\sniper_rifle'}},placements:[{index:2,tagIndex:7,position:[1,2,3],rotation:[0,0,0],scale:1,sourceFileOffset:20},{index:4,tagIndex:8,position:[4,5,6],rotation:[0,0,0],scale:1,sourceFileOffset:40}]}},mapVariant:{scene:{objects:[],retainedDefaults:[],removeDefaults:[]}}};
const authored=GroundWeapons.create(manifest).finish();
assert.equal(authored.placements.length,2,'unobserved authored weapons stay available as unconfirmed render markers');
assert.equal(GroundWeapons.sample(authored,0).length,2);
assert.equal(GroundWeapons.promptPacket(authored,null,0).objects.length,0,'unconfirmed placements cannot become pickup prompts');
const authoredSites=compilePowerSites({...replay,groundWeapons:authored},items);
assert.equal(authoredSites.filter(s=>s.authored&&!s.appearances.length).length,2);
assert.deepEqual(stateAt(authoredSites.find(s=>s.kind==='rockets'),0),{state:'unconfirmed'});
const observed=GroundWeapons.create(manifest);
observed.consume({entity:{type:21,datum:'00010001'},type:2,creation:{objectTagOrdinal:0,scenarioPlacement:2,field4Present:false}},null,[60,1]);
assert.equal(observed.finish().placements.length,1,'recorded weapon suppresses its static authored marker');
const retainedManifest={...manifest,mapVariant:{scene:{objects:[],retainedDefaults:[{
  kind:'weapons',variantIndex:2,tagIndex:7,sourceFileOffset:8000,
  authoredPlacement:{index:2,position:[1,2,3],rotation:[0,0,0]}
}],removeDefaults:[]}}};
const retained=GroundWeapons.create(retainedManifest);
retained.consume({entity:{type:21,datum:'00010002'},type:2,creation:{objectTagOrdinal:0,scenarioPlacement:2,field4Present:false}},null,[60,1]);
retained.consume({entity:{type:21,datum:'00010002'},type:4},null,[120,2]);
const retainedData=retained.finish();
assert.equal(retainedData.placements.filter(p=>p.tagIndex===7).length,0,'observed slot suppresses retained map-variant marker');
assert.equal(GroundWeapons.sample(retainedData,100).filter(p=>p.tagIndex===7).length,1,'recorded weapon appears before pickup');
assert.equal(GroundWeapons.sample(retainedData,121).filter(p=>p.tagIndex===7).length,0,'recorded weapon disappears after pickup');
const inventoryReplay={...replay,players:[{identifier:1,gamertag:'Player A'}],tracks:[{
  playerId:1,inventory:[
    {key:[0,0],weapons:{primary:{tagIndex:2}}},
    {key:[120,1],weapons:{primary:{tagIndex:7}}}
  ]
}]};
const acquisitions=compilePowerAcquisitions(inventoryReplay,[{id:7,name:'objects\\weapons\\support_high\\rocket_launcher\\rocket_launcher'}]);
assert.equal(acquisitions.length,1,'inventory transitions provide evidence when a ground lifetime is absent');
assert.equal(acquisitions[0].start[0],120);
const pickupSites=compilePowerSites(inventoryReplay,[{id:7,name:'objects\\weapons\\support_high\\rocket_launcher\\rocket_launcher'}]);
assert.deepEqual(groundIdleAt(pickupSites.find(s=>s.kind==='rockets'),150),{seconds:1,pickup:true,complete:true},'matching inventory transition confirms a pickup at ground departure');
const scenarioOnly={...replay,groundWeapons:{objects:[
  {tagIndex:7,tagPath:'objects\\weapons\\support_high\\rocket_launcher\\rocket_launcher',scenarioPlacement:2,start:[0,1],end:[120,1],
    poses:[{key:[0,1],position:[1,2,3],source:'scenario-creation-fallback'},{key:[0,1],position:[1,2,3],source:'recorded-object'}]}
]}};
const initialRockets=compilePowerSites(scenarioOnly,items).find(s=>s.kind==='rockets');
assert.equal(initialRockets.appearances.length,1,'scenario-bound weapon with no explicit position updates appears at the authored start spawn');
assert.equal(initialRockets.appearances[0].source,'scenario-bound-creation');
assert.equal(stateAt(initialRockets,0).state,'available');
console.log('Analysis overlay spawn evidence checks passed.');
