'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {openArchive}=require('../tools/asset-archive.cjs');

const context={window:{}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/spartan-laser-state.js'),'utf8'),context);
const shots=[300,302,304,306,308,309,600,602].map(clock=>({clock,barrel:1,lifetime:'owner',weaponTagIndex:4353}));
const timeline=context.window.HaloSpartanLaserState.create(shots);
const at=clock=>timeline.sample('owner',4353,clock);
assert.equal(at(149),null);
assert.equal(at(150).phase,'charging');
assert.equal(at(225).fraction,.5);
assert.equal(at(300).phase,'discharging');
assert.equal(at(300).fraction,1);
const ordered=context.window.HaloSpartanLaserState.create([{clock:300,order:17,barrel:1,lifetime:'owner',weaponTagIndex:4353}]);
assert.equal(ordered.sample('owner',4353,300,2.5,16).phase,'charging');
assert.equal(ordered.sample('owner',4353,300,2.5,17).phase,'discharging');
assert.equal(at(312).fraction,1,'the charge indicator holds at full rotation during discharge');
assert.equal(at(328),null);
assert.equal(at(450).discharge,600,'five repeated discharge rays do not create extra charge cycles');
assert.equal(timeline.sample('other',4353,225),null);
const localTrack={lifetime:'local',inventory:[
 {key:[0,0],primary:0,weapons:[{tagIndex:4353,batteryPercent:100}]},
 {key:[300,0],primary:0,weapons:[{tagIndex:4353,batteryPercent:80}]},
]};
const localTimeline=context.window.HaloSpartanLaserState.create([], [localTrack]);
assert.equal(localTimeline.sample('local',4353,225).phase,'charging','a local battery drop recovers the missing charge interval');
assert.equal(localTimeline.sample('local',4353,300).phase,'discharging','a local battery drop recovers discharge state');
assert.equal(context.window.HaloSpartanLaserState.inferBatteryDischarges([{clock:299,barrel:1,lifetime:'local',weaponTagIndex:4353}], [localTrack]).length,0,'a recorded discharge prevents duplicate reconstruction');
const inputTrack={slot:3,lifetime:'trigger-local',start:[0,0],inventory:[{key:[0,0],primary:0,weapons:[{tagIndex:4353}]}]};
const inputFrames=Array.from({length:260},(_,clock)=>({key:[clock,0],update:clock,actions:[{player:3,triggers:[clock>=10&&clock<40||clock>=50&&clock<255?31:0,0,0,0]}]}));
const inputTimeline=context.window.HaloSpartanLaserState.create([], [inputTrack],new Set([4353]),inputFrames);
assert.equal(inputTimeline.sample('trigger-local',4353,25).phase,'charging','local trigger starts a charge without a recorded fire event');
assert.equal(inputTimeline.sample('trigger-local',4353,40),null,'releasing early cancels the charge');
assert.equal(inputTimeline.sample('trigger-local',4353,125).fraction,.5,'HUD rotation follows held trigger duration');
assert.equal(inputTimeline.inputDischarges.length,1,'a full held charge recovers one missing local discharge');
assert.equal(inputTimeline.inputDischarges[0].clock,200);
assert.equal(inputTimeline.sample('trigger-local',4353,201).fraction,1,'indicator does not rotate backward during discharge');
assert.equal(inputTimeline.sample('trigger-local',4353,228),null,'continued trigger pressure does not leave the arrow stuck after discharge');
assert.equal(inputTimeline.activeCharges(125).length,1);
assert.equal(inputTimeline.activeCharges(201).length,0);

const archive=openArchive(path.join(__dirname,'../generated/assets.zip'));
try{
 const index=JSON.parse(archive.read('slice/assets/native-shot-effects-index.json'));
 const map=Object.values(index.maps).find(entry=>entry.name==='cyberdyne');
 const effects=JSON.parse(archive.read('slice/assets/'+map.file));
 const laser=Object.values(effects.weapons).find(weapon=>weapon.weaponTagIndex===4353);
 assert.equal(laser.triggers[0].Charging.ChargingTime,2.5);
 assert.equal(laser.triggers[0].SecondaryBarrel,1);
 assert.equal(laser.barrels[0].firingRoutes[0].primary.beamIds.length,2);
 assert.equal(laser.barrels[1].firingRoutes[0].primary.beamIds.length,2);
 const layout=JSON.parse(archive.read('slice/assets/hud-layout.json'));
 assert.ok(layout.sprites.spartan_outerring);
 assert.ok(layout.sprites.spartan_laser_reticule[0]);
 for(const name of ['spartan_outerring','spartan_laser_reticule']){
  const png=archive.read('slice/assets/hud-'+name+'-mask.png');
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 }
 const scopeProfile=JSON.parse(archive.read('slice/assets/scope-hud.json'));
 const scopeSource=archive.read('slice/scope-hud.js').toString('utf8').replace(/^import .*;\r?\n/gm,'').replace(/export (function|class)/g,'$1');
 const scopeContext={module:{exports:{}},HaloNativeFunctions:{evaluateTagProperty:()=>1}};
 vm.runInNewContext(scopeSource+'\nmodule.exports=ScopeHud;',scopeContext,{filename:'scope-hud.js'});
 const scope=new scopeContext.module.exports();scope.profile=scopeProfile;scope.layer={hidden:true};
 const draws=[],clips=[];
 const canvas={save(){},restore(){},translate(){},scale(){},beginPath(){},rect(...r){clips.push(r);},clip(){},drawImage(...args){draws.push(args);}};
 scope.layerProjection={begin:()=>canvas,end(){}};
 scope.images={};scope.tintedImages={};scope.rawImages={};
 for(const id of Object.keys(scopeProfile.assets))for(const group of [scope.images,scope.tintedImages,scope.rawImages])group[id]={width:256,height:256};
 const scopeState=scope.draw(canvas,'spartan-laser',{active:true,supported:true,source:'recorded-playback',level:1,hudElapsedMs:200},{width:1280,height:720,dpr:1},{phase:'charging',fraction:.5},{loaded:100,capacity:100});
 for(const name of ['scope_mask','outer_crosshair','meter_backgrounds','battery_meter','charge_meter','zoom_protratction','number_field'])assert.ok(scopeState.drawn.includes(name),name+' is absent from the scoped laser HUD');
 assert.ok(draws.length>scopeState.drawn.length,'mirrored scope assets did not draw');
 assert.ok(clips.some(r=>r[2]>0&&r[3]>0),'charging scope meter did not receive a visible fill');
}finally{archive.close();}
console.log('Spartan Laser charge timeline, authored reticle assets, and Cyberdyne beam routes passed.');
