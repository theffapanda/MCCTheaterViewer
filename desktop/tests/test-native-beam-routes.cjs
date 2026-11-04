'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {openArchive} = require('../tools/asset-archive.cjs');

class Vector3 {
  constructor(x, y, z) { this.x=x; this.y=y; this.z=z; }
  addScaledVector(other, scale) { this.x+=other.x*scale; this.y+=other.y*scale; this.z+=other.z*scale; return this; }
  normalize() { const length=Math.hypot(this.x,this.y,this.z); this.x/=length; this.y/=length; this.z/=length; return this; }
  toArray() { return [this.x,this.y,this.z]; }
}

const source = fs.readFileSync(path.join(__dirname, '../web/slice/recorded-beam-state.js'), 'utf8')
  .replace(/^import .*;\r?\n/gm, '')
  .replace('export function recordedBeamStates', 'function recordedBeamStates');
const context = {
  T: {Vector3},
  HaloNativeFunctions: {evaluateTagProperty: property => property.RuntimeMConstantValue},
  window: {parent: {
    HALO_REPLAY: {tracks: []},
    HaloPlayback: {},
    HaloRenderer: {basis: () => [1,0,0,0,1,0,0,0,1]},
  }},
  module: {exports: {}},
};
vm.runInNewContext(source+'\nmodule.exports=recordedBeamStates;', context, {filename:'recorded-beam-state.js'});
const recordedBeamStates = context.module.exports;
const uvSource = fs.readFileSync(path.join(__dirname, '../web/slice/native-contrail-geometry.js'), 'utf8')
  .replace(/^import .*;\r?\n/gm, '').replace(/export function /g, 'function ');
vm.runInNewContext(uvSource+'\nmodule.exports=contrailUv;', context, {filename:'native-contrail-geometry.js'});
assert.equal(context.module.exports(2, 0, {I:2,J:1}, {I:-5,J:1}, 1)[0], -1, 'authored beam U scrolling');
assert.equal(context.module.exports(2, 0, {X:2,Y:1}, {X:-5,Y:1}, 1)[0], -1, 'existing contrail U scrolling');

const overlaySource = fs.readFileSync(path.join(__dirname, '../web/slice/replay-overlays.js'), 'utf8');
const methodStart = overlaySource.indexOf(' prepareShots(replay,assets');
const methodEnd = overlaySource.indexOf('\n }', methodStart)+3;
assert.ok(methodStart>0 && methodEnd>methodStart);
context.window.parent.HaloPlayback.sampleTrack = () => ({position:[1,2,3],aim:{direction:[1,0,0]}});
vm.runInNewContext('module.exports=({'+overlaySource.slice(methodStart,methodEnd)+'}).prepareShots;', context);
const prepareShots = context.module.exports;

const actionSandbox = {HaloRoster:{forReplay:()=>({atSlot:()=>({identifier:1,epoch:1})})}};
actionSandbox.globalThis=actionSandbox;
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../web/weapon-actions.js'), 'utf8'), actionSandbox);
const actionMetadata=JSON.parse(fs.readFileSync(path.join(__dirname, '../web/animated/action-metadata.json')));

const archive = openArchive(path.join(__dirname, '../generated/assets.zip'));
try {
  const index = JSON.parse(archive.read('slice/assets/native-shot-effects-index.json'));
  let sentinelMaps=0, checked=0;
  for (const {file, name} of Object.values(index.maps)) {
    const data = JSON.parse(archive.read('slice/assets/'+file));
    const descriptors = data.beams || {};
    for (const [suffix, barrel, firstPerson, expected] of [
      ['sentinel_gun\\sentinel_gun', 0, true, 1],
      ['sentinel_gun\\sentinel_gun', 0, false, 2],
      ['spartan_laser\\spartan_laser', 0, true, 1],
      ['spartan_laser\\spartan_laser', 0, false, 1],
      ['autoturret\\autoturret_beam', 0, false, 2],
    ]) {
      const weapon = Object.entries(data.weapons || {}).find(([tag]) => tag.endsWith(suffix))?.[1];
      if (!weapon) continue;
      const shot = {clock:10,order:0,lifetime:'owner',weaponTagIndex:weapon.weaponTagIndex,barrel,origin:[0,0,0],direction:[1,0,0]};
      const states = recordedBeamStates({shots:[shot],clock:11,order:0,camera:{center:[0,0,0],distance:0},descriptors,firstPersonLifetime:firstPerson?'owner':null},data,{[weapon.weaponTagIndex]:Object.keys(data.weapons).find(tag=>data.weapons[tag]===weapon)},(_,__,length)=>length);
      assert.equal(states.length, expected, `${name}: ${suffix} ${firstPerson?'first':'third'} person`);
      for (const record of states) {
        assert.ok(record.state.cappedLength>0, `${name}: positive beam length`);
        assert.ok(record.state.numProfiles>=2, `${name}: beam geometry profiles`);
      }
      checked++;
      if (suffix.startsWith('sentinel_gun') && firstPerson) sentinelMaps++;
    }
  }
  const map = Object.values(index.maps).find(entry=>entry.name==='armory');
  const data = JSON.parse(archive.read('slice/assets/'+map.file));
  const laser=Object.entries(data.weapons).find(([name])=>name.endsWith('spartan_laser\\spartan_laser'));
  assert.ok(laser,'test map has the Spartan Laser beam route');
  const charge=laser[1].triggers.find(trigger=>trigger.Behavior==='SpewCharge'&&trigger.Charging?.OverchargedAction==='Discharge');
  assert.ok(charge,'Spartan Laser has a recorded charge interval');
  const laserTag=laser[1].weaponTagIndex,dischargeClock=300,chargeClock=dischargeClock-Math.ceil(charge.Charging.ChargingTime*30);
  context.window.parent.HALO_REPLAY={tracks:[{lifetime:'laser-owner',start:[0,0],end:null,
    inventory:[{key:[0,0],primary:0,weapons:[{tagIndex:laserTag}]}]}]};
  const originlessDischarge={clock:dischargeClock,order:0,lifetime:'laser-owner',weaponTagIndex:laserTag,
    barrel:charge.SecondaryBarrel,origin:null,direction:[1,0,0]};
  const missingOriginStates=recordedBeamStates({shots:[originlessDischarge],clock:chargeClock,order:Infinity,
    camera:{center:[0,0,0],distance:0},descriptors:data.beams,firstPersonLifetime:null},data,{[laserTag]:laser[0]},(_,__,length)=>length);
  assert.equal(missingOriginStates.length,0,'an originless discharge cannot invent a Spartan Laser charge ray');
  const laserMuzzle=[4,5,6];
  const focusedCharge=recordedBeamStates({shots:[originlessDischarge],clock:chargeClock,order:Infinity,
    camera:{center:[0,0,0],distance:0},descriptors:data.beams,firstPersonLifetime:'laser-owner',firstPersonMuzzle:laserMuzzle},data,{[laserTag]:laser[0]},(_,__,length)=>length);
  assert.equal(focusedCharge.length,1,'the first-person muzzle recovers an originless Spartan Laser charge ray');
  assert.equal(JSON.stringify(focusedCharge[0].state.origin),JSON.stringify(laserMuzzle),'the charge ray begins at the viewed weapon muzzle');
  assert.ok(focusedCharge[0].state.minViewWidthPerDistance>0,'the outgoing first-person charge remains visible at distance');
  assert.ok(focusedCharge[0].state.firstPersonChargeAlpha>1,'the first-person charge has a readable opacity');
  const laserStateContext={window:{}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/spartan-laser-state.js'),'utf8'),laserStateContext);
  context.window.parent.HaloSpartanLaserState=laserStateContext.window.HaloSpartanLaserState;
  const localLaserTrack={id:2,slot:0,lifetime:'local-laser',start:[0,0],inventory:[
    {key:[0,0],primary:0,weapons:[{tagIndex:laserTag,batteryPercent:100}]},
    {key:[dischargeClock,0],primary:0,weapons:[{tagIndex:laserTag,batteryPercent:80}]},
  ]};
  const localLaserReplay={tracks:[localLaserTrack],shots:[]};
  context.window.parent.HALO_REPLAY=localLaserReplay;
  const laserReceiver={weaponTags:{[laserTag]:laser[0]}};
  prepareShots.call(laserReceiver,localLaserReplay,data);
  assert.equal(laserReceiver.shotInputs.length,1,'a local Spartan Laser battery drop recovers its missing discharge ray');
  assert.equal(laserReceiver.shotInputs[0].barrel,charge.SecondaryBarrel);
  const localCharge=recordedBeamStates({shots:laserReceiver.shotInputs,clock:chargeClock,order:Infinity,
    camera:{center:[0,0,0],distance:0},descriptors:data.beams,firstPersonLifetime:'local-laser',firstPersonMuzzle:laserMuzzle},data,laserReceiver.weaponTags,(_,__,length)=>length);
  assert.equal(localCharge.length,1,'the reconstructed local discharge drives the first-person charging beam');
  const digitalSpan={track:localLaserTrack,lifetime:'local-laser',weaponTagIndex:laserTag,requestProvenance:'decoded-control-request'};
  const chargeRayFor=span=>recordedBeamStates({shots:[],clock:chargeClock,order:Infinity,
    camera:{center:[0,0,0],distance:0},descriptors:data.beams,firstPersonLifetime:'local-laser',firstPersonMuzzle:laserMuzzle,
    laserTimeline:{activeCharges:()=>[span]}},data,laserReceiver.weaponTags,(_,__,length)=>length);
  assert.equal(chargeRayFor(digitalSpan)[0]?.provenance,'decoded-control-request/charge-ray','digital charge-ray provenance survives rendering');
  assert.equal(chargeRayFor({...digitalSpan,requestProvenance:'recorded-trigger'})[0]?.provenance,'recorded-trigger/charge-ray','analog charge-ray provenance is preserved');
  context.window.parent.HALO_REPLAY={tracks:[]};
  const sentinel = Object.entries(data.weapons).find(([tag])=>tag.endsWith('sentinel_gun\\sentinel_gun'));
  const tag = sentinel[1].weaponTagIndex;
  const inputTrack={id:7,lifetime:'trigger-owner',start:[0,0],end:null};
  context.window.parent.HALO_REPLAY={tracks:[inputTrack]};
  const sentinelTimeline={spans:[{start:390,end:433,startOrder:6003,lifetime:'trigger-owner',weaponTagIndex:tag,track:inputTrack}]};
  const inputContext={shots:[],clock:400,order:Infinity,camera:{center:[0,0,0],distance:0},descriptors:data.beams,
    firstPersonLifetime:'trigger-owner',firstPersonMuzzle:[4,5,6],sentinelTimeline};
  const triggerStates=recordedBeamStates(inputContext,data,{[tag]:sentinel[0]},(_,__,length)=>length);
  assert.ok(triggerStates.length>=2,'recorded Sentinel trigger span drives authored first-person beam pulses');
  assert.ok(triggerStates.every(state=>state.provenance==='recorded-primary-trigger/authored-spew-rate'),'input beam provenance is explicit');
  assert.ok(triggerStates.every(state=>JSON.stringify(state.state.origin)===JSON.stringify([4,5,6])),'input beam starts at the viewed muzzle');
  assert.equal(recordedBeamStates({...inputContext,clock:440},data,{[tag]:sentinel[0]},(_,__,length)=>length).length,0,'input beam expires after the trigger span and authored lifetime');
  assert.deepEqual(recordedBeamStates(inputContext,data,{[tag]:sentinel[0]},(_,__,length)=>length).map(state=>state.key),triggerStates.map(state=>state.key),'reverse seek returns the same beam pulses');
  const overheatedTimeline={...sentinelTimeline,acceptedFireVerified:true,heatAt:(_,tick)=>({overheated:tick>=394&&tick<400})};
  const at=clock=>recordedBeamStates({...inputContext,clock,sentinelTimeline:overheatedTimeline},data,{[tag]:sentinel[0]},(_,__,length)=>length)
    .map(state=>JSON.parse(state.key.slice('recorded-beam:'.length))[3]);
  assert.ok(at(394).includes(394),'threshold-crossing shot retains its beam');
  assert.ok(!at(396).includes(396),'later pulses are blocked while overheated');
  assert.ok(!at(400).includes(400),'recovery tick does not fire before the next acceptance');
  assert.ok(at(402).includes(402),'beam pulses resume after cooldown');
  const requestedTimeline={...overheatedTimeline,acceptedFireVerified:false,
    requestedFireAt:(_,tick)=>tick>=390&&tick<433&&(tick-390)%2===0};
  const requestedAt=clock=>recordedBeamStates({...inputContext,clock,sentinelTimeline:requestedTimeline},data,{[tag]:sentinel[0]},(_,__,length)=>length)
    .map(state=>JSON.parse(state.key.slice('recorded-beam:'.length))[3]);
  assert.ok(requestedAt(396).includes(396),'unverified heat cannot suppress a recorded trigger request');
  const acceptedTicks=new Set([390,392,394,401,403]);
  const acceptedTimeline={...overheatedTimeline,fireAt:(_,tick)=>acceptedTicks.has(tick)};
  const acceptedAt=clock=>recordedBeamStates({...inputContext,clock,sentinelTimeline:acceptedTimeline},data,{[tag]:sentinel[0]},(_,__,length)=>length)
    .map(state=>JSON.parse(state.key.slice('recorded-beam:'.length))[3]);
  assert.ok(acceptedAt(394).includes(394),'modeled threshold shot emits before overheat gating');
  assert.ok(!acceptedAt(400).includes(400),'modeled recovery tick stays silent');
  assert.ok(acceptedAt(401).includes(401),'modeled cadence reset can resume on an odd tick');
  assert.ok(!acceptedAt(402).includes(402),'modeled non-shot tick has no new beam');
  context.window.parent.HALO_REPLAY={tracks:[]};
  const simultaneous = recordedBeamStates({shots:[
    {clock:10,order:-1,lifetime:'actor-a',weaponTagIndex:tag,barrel:0,origin:[0,0,0],direction:[1,0,0]},
    {clock:10,order:-1,lifetime:'actor-b',weaponTagIndex:tag,barrel:0,origin:[0,2,0],direction:[1,0,0]},
  ],clock:11,order:Infinity,camera:{center:[0,0,0],distance:0},descriptors:data.beams,firstPersonLifetime:null},data,{[tag]:sentinel[0]},(_,__,length)=>length);
  assert.equal(simultaneous.length,4,'both actors retain both authored third-person Sentinel Beam routes');
  assert.equal(new Set(simultaneous.map(state=>state.key)).size,simultaneous.length,'simultaneous actors have distinct beam instance keys');
  assert.equal(new Set(simultaneous.map(state=>state.state.origin[1])).size,2,'the actors keep independent beam origins');
  const inventory = (clock,batteryPercent)=>({key:[clock,0],primary:0,weapons:[{tagIndex:tag,batteryPercent}]});
  const track = {id:1,playerId:1,slot:0,datum:7,lifetime:'owner',start:[0,-1],inventory:[inventory(0,100),inventory(10,99)]};
  const replay = {map:{sha256:'map'},tracks:[track],shots:[],events:[],playerInputFrames:[],combat:{damageEvents:[]}};
  const receiver = {weaponTags:{[tag]:sentinel[0]}};
  prepareShots.call(receiver,replay,data);
  assert.equal(receiver.shotInputs.length,1,'battery drop recovers a missing Sentinel ray');
  assert.equal(receiver.shotInputs[0].provenance,'battery-decrement/recorded-aim');
  const muzzle=[4,5,6];
  const recovered = recordedBeamStates({shots:receiver.shotInputs,clock:11,order:0,camera:{center:[0,0,0],distance:0},descriptors:data.beams,firstPersonLifetime:'owner',firstPersonMuzzle:muzzle},data,receiver.weaponTags,(_,__,length)=>length);
  assert.equal(recovered.length,1,'recovered battery ray reaches the Sentinel beam');
  assert.equal(JSON.stringify(recovered[0].state.origin),JSON.stringify(muzzle),'first-person beam uses the weapon muzzle');
  const originless = recordedBeamStates({shots:[{...receiver.shotInputs[0],origin:null}],clock:11,order:0,camera:{center:[0,0,0],distance:0},descriptors:data.beams,firstPersonLifetime:'owner',firstPersonMuzzle:muzzle},data,receiver.weaponTags,(_,__,length)=>length);
  assert.equal(originless.length,1,'first-person muzzle recovers a ray with no recorded position');
  const timeline = actionSandbox.HaloWeaponActions.create(replay,{maps:{map:{tags:{[tag]:'sentinel-gun'}}}},actionMetadata);
  assert.equal(timeline.sample(1,10).action?.source,'battery-decrement','battery drop animates the held Sentinel Beam');
  const fire = {name:'weapon_fire',clock:9,order:0,participants:[{datum:7}],payload:{weaponDefinition:{tagIndex:tag},barrel:0}};
  replay.shots=[{...receiver.shotInputs[0],clock:9,order:0,inventoryDerived:false}];replay.events=[fire];
  prepareShots.call(receiver,replay,data);
  assert.equal(receiver.shotInputs.length,1,'recorded shot suppresses battery reconstruction');
  assert.equal(actionSandbox.HaloWeaponActions.create(replay,{maps:{map:{tags:{[tag]:'sentinel-gun'}}}},actionMetadata).all.filter(action=>action.kind==='fire').length,1,'recorded fire suppresses animation reconstruction');
  for (const [suffix,profile,expected] of [['beam_rifle\\beam_rifle','beam-rifle',1],['plasma_pistol\\plasma_pistol','plasma-pistol',0]]) {
    const entry=Object.entries(data.weapons).find(([name])=>name.endsWith(suffix));
    const weaponTag=entry[1].weaponTagIndex;
    const rows=[0,10].map((clock,i)=>({key:[clock,0],primary:0,weapons:[{tagIndex:weaponTag,batteryPercent:100-i}]}));
    const film={map:{sha256:'map'},tracks:[{...track,inventory:rows}],shots:[],events:[],playerInputFrames:[],combat:{damageEvents:[]}};
    const target={weaponTags:{[weaponTag]:entry[0]}};
    prepareShots.call(target,film,data);
    assert.equal(target.shotInputs.length,expected,`${profile} battery recovery`);
    const actions=actionSandbox.HaloWeaponActions.create(film,{maps:{map:{tags:{[weaponTag]:profile}}}},actionMetadata);
    assert.equal(actions.all.filter(action=>action.kind==='fire').length,profile==='beam-rifle'?1:0,`${profile} animation recovery`);
  }
  assert.ok(sentinelMaps>20, 'Sentinel Beam coverage across multiplayer and campaign maps');
  console.log(`Beam routes resolved in ${checked} map/weapon/camera cases; Sentinel Beam present on ${sentinelMaps} maps.`);
} finally { archive.close(); }
