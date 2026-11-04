// Recorder throw followed by a weapon switch (weapon-actions.js). The recorder's switch command can
// precede the echoed release of its own grenade (26 throws on the Cyberdyne, Construct and Snowbound
// reference films, released 0-4 ticks after the command). The throw must reach that release before
// the lowering starts, and a recorder throw takes the type of the grenade count that actually drops.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {openArchive}=require('../tools/asset-archive.cjs'),archive=openArchive(path.join(__dirname,'../generated/assets.zip'));
try{
 const metadata=JSON.parse(archive.read('animated/action-metadata.json'));
 const registry={maps:{map:{tags:{10:'battle-rifle',11:'magnum'}}}};
 const c=vm.createContext({HaloRoster:{forReplay:()=>({atSlot:slot=>slot===0?{identifier:'p0',epoch:0}:null})}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../web/weapon-actions.js'),'utf8'),c);
 const {create,compare}=c.HaloWeaponActions;
 // Throw edge at 200, switch command at 212, release echo at 215, desired weapon echo at 224.
 function film({counts,requested,released}){
  const weapons={0:{tagIndex:10,loaded:36,reserve:72},1:{tagIndex:11,loaded:8,reserve:16}};
  const row=(key,primary,grenades)=>({key,primary,secondary:-1,weapons,grenades});
  const track={id:1,slot:0,playerId:'p0',datum:'d0',lifetime:'life',start:[100,0],end:[400,0],
   inventory:[row([100,0],0,counts),row([215,10],0,released),row([224,10],1,released)]};
  const frames=[];
  for(let clock=150;clock<260;clock++)frames.push({key:[clock,1],update:clock+21,actions:[{player:0,controls:clock>=200&&clock<208?0x20000000:0,
   actionFlags:0,grenade:requested,weapon1:clock>=212?1:0,weaponSet:0,sourceBit:clock}]});
  return {map:{sha256:'map'},gameOptions:{gameMode:2,gameSimulation:4,localMachineIdentifier:'m0',players:[{index:0,machineIdentifier:'m0'}]},
   tracks:[track],events:[],playerInputFrames:frames,projectiles:[]};
 }
 function check(name,options,thrownType){
  const timeline=create(film(options),registry,metadata,{nativeRecorderActions:true});
  const throws=timeline.all.filter(a=>a.kind==='grenade'),lower=timeline.all.find(a=>a.kind==='put_away'),ready=timeline.all.find(a=>a.kind==='ready');
  assert.equal(throws.length,1,name+': one throw per recorder edge');
  const grenade=throws[0];
  assert.equal(grenade.source,'recorded-player-control');assert.deepEqual([...grenade.start],[200,1]);
  assert.deepEqual([...grenade.releaseKey],[215,10],name+': release comes from the grenade count drop');
  assert.equal(grenade.payload.grenadeType,thrownType,name+': throw takes the type that was thrown');
  assert(lower?.nativeSwitch,name+': the lowering comes from the recorder switch command');
  assert.deepEqual([...lower.nativeSwitch.commandKey],[212,1]);
  assert(compare(grenade.end,grenade.releaseKey)>0,name+': the switch must not cut the throw before its release');
  assert.deepEqual([...lower.start],[215,11],name+': lowering starts after the release');
  assert.deepEqual([...ready.start],[...lower.end],name+': incoming ready starts at the swap');
  assert.equal(timeline.sample(1,214).action.kind,'grenade');
  assert.equal(timeline.sample(1,215,10).action.released,true);
  assert.equal(timeline.sample(1,216).action.kind,'put_away');
  return grenade;
 }
 check('requested type thrown',{counts:[2,0,0,0],requested:0,released:[1,0,0,0]},0);
 // Cyberdyne 19821: plasma requested at the edge, frag thrown.
 const retyped=check('other type thrown',{counts:[1,1,0,0],requested:1,released:[0,1,0,0]},0);
 assert.equal(retyped.payload.requestedGrenadeType,1);
 // Snowbound 15708: the fire simulation keeps shooting a held trigger through a windup whose grenade the
 // film confirms (projectile at the release); those shots must not cancel the throw.
 {
  const replay=film({counts:[2,0,0,0],requested:0,released:[1,0,0,0]});
  replay.projectiles=[{datum:'g0',ownerSlot:0,tagIndex:20,start:[215,12]}];
  const shots=[203,209].map(clock=>({clock,order:1e9,weaponSlot:0,weaponTagIndex:10,barrel:0,rounds:1}));
  const recorderFire={shotsFor:id=>id===1?shots:[],resolves:()=>true,provenance:'test'};
  const timeline=create(replay,registry,{...metadata,grenadeTags:{...metadata.grenadeTags,map:{20:'frag'}}},{nativeRecorderActions:true,recorderFire});
  const grenade=timeline.all.find(a=>a.kind==='grenade');
  assert.equal(grenade.releaseSource,'projectile-creation');assert.deepEqual([...grenade.releaseKey],[215,12]);
  assert(compare(grenade.end,grenade.releaseKey)>0,'simulated shots must not cut the windup');assert.equal(grenade.suppressedRequests,2);
  assert(!timeline.all.some(a=>a.kind==='fire'&&a.start[0]>=200&&a.start[0]<215),'no fire action inside the windup');
 }
 console.log('Recorder throws reach their release before a following switch command lowers the weapon.');
}finally{archive.close();}
