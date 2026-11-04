'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{pathToFileURL}=require('node:url');
const {openArchive}=require('../tools/asset-archive.cjs');
const root=path.resolve(__dirname,'../..'),web=path.join(root,'desktop/web'),stage=path.join(root,'.local-smoke/weapon-interaction-tests');
const archive=openArchive(path.join(root,'desktop/generated/assets.zip')),manifest=new Map(JSON.parse(fs.readFileSync(path.join(root,'desktop/generated/assets-manifest.json'))).files.map(x=>[x.name,x]));
const bytes=n=>fs.existsSync(path.join(web,n))?fs.readFileSync(path.join(web,n)):archive.read(manifest.get(n)?.archivePath||n),read=n=>JSON.parse(bytes(n));
(async()=>{
 fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
 const queue=['support-animations.js','projectile-detonations.js','equipment-particles.js','animations.js','support-weapon-camera.js'],seen=new Set();
 while(queue.length){const name=queue.pop();if(seen.has(name))continue;seen.add(name);const source=bytes('slice/'+name).toString();fs.writeFileSync(path.join(stage,name),source);for(const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*)['"](\.\/[^'"]+)['"]/g))queue.push(match[1].slice(2));}
 const T=await import(pathToFileURL(path.join(stage,'three.module.js'))),{SupportAnimations}=await import(pathToFileURL(path.join(stage,'support-animations.js'))),{projectileDetonationRecords,ProjectileDetonations}=await import(pathToFileURL(path.join(stage,'projectile-detonations.js'))),{equipmentParticles}=await import(pathToFileURL(path.join(stage,'equipment-particles.js'))),{OriginalAnimations}=await import(pathToFileURL(path.join(stage,'animations.js'))),{supportWeaponCamera}=await import(pathToFileURL(path.join(stage,'support-weapon-camera.js')));
 const profiles=read('animated/weapons.json').profiles.filter(p=>p.presentation==='carried-turret'),supportIndex=read('slice/assets/support-animations-index.json');
 let poses=0,seats=0;
 for(const [hash,entry]of Object.entries(supportIndex.maps)){
  const data=read('slice/assets/'+entry.file),s=new SupportAnimations(data);assert.equal(s.mapHash,hash);
  for(const [species,b]of s.bodies){
   const bones=b.defaults.nodes.map(()=>new T.Object3D()),rigRoot=new T.Group();b.defaults.nodes.forEach((n,i)=>(n.parent<0?rigRoot:bones[n.parent]).add(bones[i]));
   const actor={rigVariant:species,track:{id:1,lifetime:'unit',start:[0,0]},rig:{root:rigRoot,bones,data:{bones:b.defaults.nodes}}};
   const finite=()=>{for(const bone of bones){assert([...bone.position.toArray(),...bone.quaternion.toArray(),...bone.scale.toArray()].every(Number.isFinite));assert(Math.abs(bone.quaternion.length()-1)<.01);}};
   for(const profile of profiles)for(const velocity of [[0,0,0],[1,0,0],[0,-1,0]])for(const pitch of [-.5,.5]){
    const args={clock:25,velocity:new T.Vector3(...velocity),pitch,since:[10,0],action:{kind:'fire',age:.05}};
    assert(s.applyCarry(actor,profile,args));finite();poses++;
    assert(s.applyCarry(actor,profile,{...args,airborne:{phase:.5}}));finite();poses++;
   }
   for(const type of ['mgt','pgt','mp'])for(const [label,clock,extra]of [['enter',12,{entryKey:[10,0]}],['idle',70,{}],['exit',72,{exitKey:[70,0]}],['exit_and_detach',72,{exitKey:[70,0],exitKind:'detach'}]]){
    const sample={vehicleSeat:{label:'turret_g',weaponType:type,key:[10,0],runKey:[10,0],turretPitch:.3,transform:{scale:1,orientation:{forward:[1,0,0],left:[0,1,0],up:[0,0,1]}},...extra}};
    assert(s.applySeat(actor,sample,clock));assert.equal(actor.seatAnimation.selection,label);finite();seats++;
    if(label==='exit_and_detach'&&Object.values(b.source.resources).some(r=>r.name==='turret_g:any:'+type+':exit_and_detach'))assert(actor.seatAnimation.name.includes(':'+type+':'),entry.map+' '+species+' '+type);
   }
  }
 }
 // Profile timing aliases must remain compatible with the ordinary action pipeline.
 for(const p of profiles.filter(p=>p.id!=='missile-pod')){
  const lib=new OriginalAnimations(read('slice/assets/'+p.assets.animations),p).setNativeLocomotionBundle(read('slice/assets/native-weapon-locomotion.json'));
  assert(lib.clips['first_person ready.JMM']);assert(lib.clips['first_person fire_1.JMM']);
  const camera=supportWeaponCamera(p,[0,0,0],[1,0,0],[0,0,.6]);assert(camera.position.every(Number.isFinite));
 }
 const effectIndex=read('slice/assets/projectile-detonations-index.json');let needleMaps=0,particleCount=0;
 for(const [hash,entry]of Object.entries(effectIndex.maps)){
  const p=read('slice/assets/'+entry.file);assert.equal(p.sourceMapHash,hash);
  const needle=Object.entries(p.projectiles).find(([tag,p])=>p.path.includes('needler_shard'));if(!needle)continue;needleMaps++;
  const [tag,route]=needle,make=flags=>({type:4,clock:10,order:3,sourceBit:100,payload:{flags,projectileDefinition:{tagIndex:+tag},position:{space:'map',xyz:[1,2,3],bitsPerAxis:16,quantized:[10,20,30]},normal:{direction:[0,0,1]}}});
  for(const [flags,variant]of [[1,'ground'],[17,'air'],[2,'super']]){
   const event=make(flags),records=projectileDetonationRecords([event,event,{...event,type:32}],p);assert.equal(records.length,1);assert.equal(records[0].tagIndex,route.routes[variant]);
   const definition=p.assets.definitions.find(d=>d.tagIndex===route.routes[variant]);assert(definition.effects.nativeParticles.length>0);
   let count=0;for(const layer of definition.effects.nativeParticles)for(const time of [.02,.08,.2,.5])for(const part of equipmentParticles(layer,time,123)){
    assert([...part.position,part.size,part.alpha].every(Number.isFinite));if(part.alpha>0)count++;
   }assert(count>0,entry.map+' '+variant+' must emit particles');particleCount+=count;
  }
  assert.equal(projectileDetonationRecords([make(0),{...make(2),payload:{...make(2).payload,position:{space:'object-relative',xyz:[1,2,3]}}}],p).length,0);
  const effect=Object.create(ProjectileDetonations.prototype);effect.profile=p;let timeline;
  effect.renderer={update(t){timeline=t;return {visible:t.objects.length};}};const events=[make(2)];
  effect.update(events,10,2);assert.equal(timeline.objects.length,0);effect.update(events,10,3);assert.equal(timeline.objects.length,1);effect.update(events,9,Infinity);assert.equal(timeline.objects.length,0);
  const impact={id:'local',key:[10,3],projectileTagIndex:+tag,variant:'super',position:[1,2,3],reconstructed:true};
  effect.update(events,11,Infinity,[impact]);assert.equal(timeline.objects.length,1,'Accepted event suppresses duplicate local explosion');
  effect.update([],11,Infinity,[impact]);assert.equal(timeline.objects.length,1,'Previously reconstructed impact can use the exported effect');
  effect.update([],9,Infinity,[impact]);assert.equal(timeline.objects.length,0);
 }
 assert.equal(needleMaps,36);
 const hash='ec5a29b9427388e45ec6dbe6bd9239eb13c635342ebaacd991fd2320b06c80c6',relations=read('animated/support-weapon-routes.json').maps[hash].vehicles;
 const interactionIndex=read('animated/interactions/index.json'),assets=read('animated/interactions/'+interactionIndex.maps[hash].file),vehicles=require('../web/vehicle-playback.js');
 const [tag,relation]=Object.entries(relations).find(([,r])=>r.weaponType==='mgt'),definition=assets.vehicles.find(v=>v.id===+tag);
 const basis={forward:[1,0,0],left:[0,1,0],up:[0,0,1]},datum='000000aa';
 const timeline={schema:'halo3-film-vehicles/v1',mapSha256:hash,vehicles:[{id:'fixture',datum,tagIndex:+tag,start:[0,0],end:null,states:[{key:[0,0],position:{xyz:[1,2,3]},orientation:basis,scale:1,parent:null}]}],transitions:[{kind:'seat-event-request',eventType:13,unitDatum:'000000bb',vehicleDatum:datum,seat:0,key:[100,2]}]};
 timeline.vehicles[0].renderModelTagId=assets.models.find(m=>m.id===definition.model.id).render.id;
 const rider={id:1,lifetime:'fixture-rider',slot:0,datum:'000000bb',start:[0,0],end:null,aims:[[0,0,0,1,0,0]],attachments:[{key:[10,0],unitParent:{present:true,datum,seat:0}},{key:[140,1],unitParent:{present:false}}],inventory:[{key:[0,0],primary:0,weapons:[{tagIndex:1}]},{key:[140,2],primary:0,weapons:[{tagIndex:relation.detachedTag}]}]};
 const presentation={...read('slice/assets/vehicle-presentation.json').maps[hash],supportWeapons:relations};
 const v=vehicles.create(timeline,assets,[rider],presentation),sample=(clock,order=Infinity)=>v.sampleActor(rider,clock,order,{position:[0,0,0]});
 assert.equal(sample(100,1).vehicleSeat.exitKey,null);assert.equal(sample(100,2).vehicleSeat.exitKind,'detach');assert.equal(sample(139).vehicleSeat.weaponType,'mgt');assert.equal(sample(140,1).vehicleSeat,undefined);assert(sample(20).vehicleSeat.entryKey);assert.equal(sample(9).vehicleSeat,undefined);
 const ordinary={...rider,inventory:rider.inventory.slice(0,1)},exit=vehicles.create(timeline,assets,[ordinary],presentation);assert.equal(exit.sampleActor(ordinary,110,Infinity,{}).vehicleSeat.exitKind,'exit','Dismount without transfer must not rip off the turret');
 const wrong={...rider,inventory:[rider.inventory[0],{...rider.inventory[1],weapons:[{tagIndex:99999}]}]},wrongExit=vehicles.create(timeline,assets,[wrong],presentation);assert.equal(wrongExit.sampleActor(wrong,110,Infinity,{}).vehicleSeat.exitKind,'exit');
 const sandbox={};vm.runInNewContext(bytes('state.js').toString(),sandbox);vm.runInNewContext(bytes('projectiles.js').toString(),sandbox);
 const track={datum:'p',start:[0,0],end:[20,0],positions:[[0,0,0,1,2,3,0,0]],orientations:[],transitions:[[5,1,'relative',[.1,0,0],{parentDatum:'u',node:3}]]},replay={projectiles:[track],rate:{value:60}};
 assert.equal(sandbox.HaloProjectiles.sample(replay,6).length,0);const resolved=sandbox.HaloProjectiles.sample(replay,6,Infinity,true,60,()=>[4,5,6]);assert.equal(resolved[0].status,'attached-relative');assert.equal(resolved[0].trail.length,0);assert.equal(sandbox.HaloProjectiles.sample(replay,4).length,1);assert.equal(sandbox.HaloProjectiles.sample(replay,20,Infinity,true,60,()=>[4,5,6]).length,0);
 console.log(JSON.stringify({maps:Object.keys(supportIndex.maps).length,carryPoses:poses,seatTransitions:seats,needleMaps,particleSamples:particleCount,orderedEventsAndReverseSeeking:'passed'}));
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>archive.close());
