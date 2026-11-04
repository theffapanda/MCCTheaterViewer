'use strict';
const assert=require('node:assert/strict');
const {create}=require('../web/sentinel-input-state.js');
const metadata=require('../web/animated/action-metadata.json');
const {openArchive}=require('../tools/asset-archive.cjs');
const mapSha256='92d261eba365fab4ecb8e226b86fecb60d76858d6c23a539bc597990fb9ed1a7';
const roster={atSlot:()=>({identifier:'panda'})};
const track={id:1,slot:0,playerId:'panda',datum:99,lifetime:'panda-life',start:[0,0],end:null,
 inventory:[{key:[0,0],primary:0,weapons:{0:{tagIndex:5054,flags:513}}}]};
const frames=[10,11,12].map((tick,i)=>({key:[tick,i],update:i,actions:[{player:0,triggers:[1],sourceBit:100+i}]}));
const base={map:{sha256:mapSha256},tracks:[track],playerInputFrames:frames,lastClock:100,
 film:{sha256:'fixture'},shots:[],events:[],nativeFilmInputs:{records:[{kind:'unit-controller-input'},{kind:'simulation-event-input'}]}};
const triggerOnly=create(base,[5054],roster,metadata.sentinelSpew),evidence=triggerOnly.heatAt('panda-life',11).evidence;
assert.equal(evidence.weaponTagIndex,5054);
assert.equal(evidence.triggerSpans,1);
assert.equal(evidence.recordedShots,0);
assert.equal(evidence.weaponFireEvents,0);
assert.equal(evidence.batteryWireSamples,0);
assert.equal(evidence.acceptedFireSignal,'trigger-only');
assert.equal(evidence.heatSignal,'unavailable-in-decoded-replay');
assert.equal(evidence.nativeRecordKinds['unit-controller-input'],1);
assert.equal(triggerOnly.requestedFireAt('panda-life',10),true);
assert.equal(triggerOnly.requestedFireAt('panda-life',11),false);
assert.equal(triggerOnly.acceptedFireVerified,false);
assert.equal(triggerOnly.weaponHeatKnown,false);
const supplied={...base,tracks:[{...track,inventory:[...track.inventory,
 {key:[9,0],primary:0,weapons:{0:{tagIndex:5054,channel2:5}}},
 {key:[12,0],primary:0,weapons:{0:{tagIndex:5054,channel2:8}}}]}],
 shots:[{clock:10,lifetime:'panda-life',weaponTagIndex:5054}],
 events:[{clock:10,name:'weapon_fire',participants:[{datum:99}],payload:{weaponDefinition:{tagIndex:5054}}}]};
const partial=create(supplied,[5054],roster,metadata.sentinelSpew).heatAt('panda-life',11).evidence;
assert.equal(partial.recordedShots,1);
assert.equal(partial.weaponFireEvents,1);
assert.equal(partial.batteryWireSamples,2);
assert.equal(partial.batteryWireTransitions,1);
assert.equal(partial.acceptedFireSignal,'partial-recorded-fire');
assert.equal(partial.heatSignal,'unavailable-in-decoded-replay','recorded use does not imply a native heat value');
const archive=openArchive(require('node:path').join(__dirname,'../generated/assets.zip'));
try{
 const index=JSON.parse(archive.read('slice/assets/native-shot-effects-index.json'));
 const registry=JSON.parse(archive.read('animated/map-weapons.json'));
 let checked=0;
 for(const [hash,profiles] of Object.entries(metadata.sentinelSpew))for(const [tag,profile] of Object.entries(profiles)){
  const entry=index.maps[hash];assert(entry,`installed map source for ${hash}`);
  const data=JSON.parse(archive.read('slice/assets/'+entry.file));
  const source=Object.entries(data.weapons||{}).find(([path,weapon])=>
   path.endsWith('sentinel_gun\\sentinel_gun')&&weapon.weaponTagIndex===Number(tag))?.[1];
  assert(source,`source Sentinel weapon ${entry.name}/${tag}`);
  assert.equal(registry.maps[hash].tags[tag],'sentinel-gun',`profile registry ${entry.name}/${tag}`);
  assert.equal(profile.roundsPerSecond,source.barrels[0].firing.RoundsPerSecond.Lower,`authored rate ${entry.name}/${tag}`);
  const testTrack={...track,inventory:[{key:[0,0],primary:0,weapons:{0:{tagIndex:Number(tag)}}}]};
  const timeline=create({...base,map:{sha256:hash},tracks:[testTrack]},[Number(tag)],roster,metadata.sentinelSpew);
  assert.equal(timeline.requestedFireAt('panda-life',10),true,`start pulse ${entry.name}/${tag}`);
  assert.equal(timeline.requestedFireAt('panda-life',11),false,`authored 30 RPS gap ${entry.name}/${tag}`);
  assert.equal(timeline.requestedFireAt('panda-life',12),true,`second pulse ${entry.name}/${tag}`);
  assert.equal(timeline.acceptedFireVerified,false,`accepted fire remains unknown ${entry.name}/${tag}`);
  assert.equal(timeline.weaponHeatKnown,false,`native heat remains unknown ${entry.name}/${tag}`);
  checked++;
 }
 assert.equal(checked,30,'every installed map with a Sentinel Beam has an authored pulse profile');
}finally{archive.close?.();}
const unknown=create({...base,map:{sha256:'uninstalled-map'}},[5054],roster,metadata.sentinelSpew);
assert.equal(unknown.requestedFireAt,null,'unknown map must not inherit Icebox firing rate');
assert.equal(unknown.heatAt('panda-life',11).heat,null,'unknown map must not inherit Icebox heat');
assert.equal(unknown.heatAt('panda-life',11).overheated,null,'unknown map must not inherit Icebox overheat state');
console.log('Sentinel source evidence and 30-map authored Spew profiles passed.');
