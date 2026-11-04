'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {pathToFileURL}=require('node:url');
const {openArchive}=require('../tools/asset-archive.cjs');
const root=path.resolve(__dirname,'../..'),web=path.join(root,'desktop/web'),stage=path.join(root,'.local-smoke/missile-pod/test-modules');
async function main(){
 const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
 const read=name=>JSON.parse(archive.read(name));
 try{
  const profiles=JSON.parse(fs.readFileSync(path.join(web,'animated/weapons.json')));
  const profile=profiles.profiles.find(p=>p.id==='missile-pod');
  const hud=JSON.parse(fs.readFileSync(path.join(web,'slice/assets/hud-layout.json'))),nativeHud=JSON.parse(fs.readFileSync(path.join(root,'desktop/tools/fixtures/missile-pod/hud-summary.json')));
  const nativeArea=nativeHud.widgets.find(w=>w.name==='ammo_area'),group=hud.mapSpecificHud[nativeHud.sourceMapHash].ammoGroups['missile-pod/ammo_area'];
  assert.equal(profile.hud.ammoTextInput,'loaded');assert.equal(profile.hud.textAmmo,undefined);
  assert.equal(group.tag.id,5164);assert.equal(group.meterInputCode,8);
  assert.equal(hud.weaponHud['missile-pod/ammo_area'].sourceMapHash,nativeHud.sourceMapHash);
  assert.equal(group.bitmaps.meter['sequence index'],String(nativeArea.bitmaps.find(b=>b.name==='meter').sequence));
  assert.equal(group.bitmaps.scematic['sequence index'],String(nativeArea.bitmaps.find(b=>b.name==='scematic').sequence));
  assert.equal(group.texts.ammo_count['origin offset'],nativeArea.texts.find(t=>t.name==='ammo_count').placement[0].offset.join(','));
  const registry=JSON.parse(fs.readFileSync(path.join(web,'animated/map-weapons.json')));
  const metadata=JSON.parse(fs.readFileSync(path.join(web,'animated/action-metadata.json')));
  assert.equal(profile.capacity,8);assert.equal(profile.presentation,'carried-turret');
  const definitions=read('animated/weapon-definitions.json');let maps=0;
  for(const [hash,map]of Object.entries(definitions.maps))for(const [tag,name]of Object.entries(map.tags)){
   if(name===profile.tagPath){assert.equal(registry.maps[hash].tags[tag],profile.id);maps++;}
   if(name.endsWith('missile_pod_integrated'))assert.notEqual(registry.maps[hash]?.tags[tag],profile.id,'Mounted pod keeps its vehicle route');
  }
  assert.equal(maps,28);
  const hash=profile.source.mapHash,tag=profile.source.tagId,assets=read('slice/assets/native-shot-effects-'+hash.slice(0,12)+'.json');
  const barrel=assets.weapons[profile.tagPath].barrels[0];assert.equal(barrel.initialVelocity,10);assert.equal(barrel.finalVelocity,15);assert.ok(barrel.contrails.length);
  const grenades=read('slice/assets/grenades.json'),mesh=read('slice/assets/'+grenades.projectileAssets[barrel.projectile]);
  assert.match(mesh.tag,/missile_pod/,'Missile mesh is the native pod missile');
  assert.ok(read('slice/assets/projectile-particles-'+hash.slice(0,12)+'.json').flights[barrel.projectile].layers.length);
  assert.ok(read('audio/map-'+hash+'.json').weapons[tag].barrels[0].fire.length);
  const row=(clock,loaded,tagIndex=tag,order=0)=>({key:[clock,order],primary:0,weapons:[{tagIndex,loaded,reserve:0}]});
  const track={id:1,playerId:1,slot:0,datum:7,lifetime:'life',start:[0,-1],inventory:[row(0,8),row(10,7)]};
  const replay={map:{sha256:hash},tracks:[track],events:[],shots:[],projectiles:[],playerInputFrames:[],combat:{damageEvents:[]}};
  const sandbox={HaloRoster:{forReplay:()=>({atSlot:()=>({identifier:1,epoch:1})})}};sandbox.globalThis=sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(web,'weapon-actions.js'),'utf8'),sandbox);
  const timeline=sandbox.HaloWeaponActions.create(replay,registry,metadata),action=timeline.sample(1,10).action;
  assert.equal(action.kind,'fire');assert.equal(action.profileId,'missile-pod');assert.equal(action.source,'inventory-decrement');
  const event={name:'weapon_fire',clock:10,order:0,participants:[{datum:7}],payload:{weaponDefinition:{tagIndex:tag},weaponSlot:0}};
  assert.equal(sandbox.HaloWeaponActions.create({...replay,events:[event]},registry,metadata).all.filter(a=>a.kind==='fire').length,1);
  assert.equal(timeline.sample(1,9).action,null,'Reverse seek cannot retain the future shot');
  assert.equal(sandbox.HaloWeaponActions.create({...replay,tracks:[{...track,inventory:[row(0,8),row(10,7,999)]}]},registry,metadata).all.filter(a=>a.kind==='fire').length,0);
  fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
  const queue=['support-weapon-camera.js','animations.js','local-projectiles.js','missile-pod-effects.js','equipment-particles.js','elite-body-pose.js'],seen=new Set();
  while(queue.length){const name=queue.pop();if(seen.has(name))continue;seen.add(name);const local=path.join(web,'slice',name),source=fs.existsSync(local)?fs.readFileSync(local,'utf8'):archive.read('slice/'+name).toString('utf8');fs.writeFileSync(path.join(stage,name),source);for(const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*)['"](\.\/[^'"]+)['"]/g))queue.push(match[1].slice(2));}
  const {OriginalAnimations}=await import(pathToFileURL(path.join(stage,'animations.js')));
  const T=await import(pathToFileURL(path.join(stage,'three.module.js')));
  const gunModel=read('slice/assets/'+profile.assets.world),gunMesh=gunModel.meshes[0];
  const bytes=Buffer.from(gunMesh.positions,'base64'),vertices=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);
  const joints=Buffer.from(gunMesh.joints,'base64'),bones=gunModel.bones.map(b=>new T.Object3D());
  gunModel.bones.forEach((b,i)=>{bones[i].position.fromArray(b.position);bones[i].quaternion.fromArray(b.rotation);bones[i].scale.fromArray(b.scale);if(b.parent>=0)bones[b.parent].add(bones[i]);});bones[0].updateMatrixWorld(true);
  const muzzleMarker=gunModel.markers.find(m=>m.name==='primary_trigger').instances[0],muzzle=new T.Vector3(...muzzleMarker.position).applyMatrix4(bones[muzzleMarker.bone].matrixWorld);
  let bindSpaceDistance=Infinity,doubleTransformedDistance=Infinity;
  for(let i=0;i<gunMesh.vertexCount;i++){
   const vertex=new T.Vector3(...vertices.slice(i*3,i*3+3));
   bindSpaceDistance=Math.min(bindSpaceDistance,vertex.distanceTo(muzzle));
   doubleTransformedDistance=Math.min(doubleTransformedDistance,vertex.applyMatrix4(bones[joints[i*4]].matrixWorld).distanceTo(muzzle));
  }
  assert.ok(bindSpaceDistance<.03&&doubleTransformedDistance>.1,'Missile mesh already matches the native muzzle marker in bind space');
  const {supportWeaponCamera}=await import(pathToFileURL(path.join(stage,'support-weapon-camera.js')));
  const close=(a,b,label)=>assert.ok(new T.Vector3(...a).distanceTo(new T.Vector3(...b))<1e-5,label);
  const head=[4,5,6],view=supportWeaponCamera(profile,[4,5,5.38],[1,0,0],head);
  close(view.position,[4-.6922389,5-.175,6-.051302675],'Level camera uses authored right-shoulder offset');
  const turned=supportWeaponCamera(profile,[4,5,5.38],[0,1,0],head);
  close(turned.position,[4+.175,5-.6922389,6-.051302675],'Track rotates around the unit marker with yaw');
  const blocked=supportWeaponCamera(profile,[4,5,5.38],[1,0,0],head,()=>.5);
  assert.ok(new T.Vector3(...blocked.position).distanceTo(new T.Vector3(...head))<new T.Vector3(...view.position).distanceTo(new T.Vector3(...head))*.5);
  for(const pitch of [-Math.PI/2,-.5,0,.5,Math.PI/2]){
   const view=supportWeaponCamera(profile,[0,0,0],[Math.cos(pitch),0,Math.sin(pitch)],head);
   assert.ok([...view.position,...view.forward,...view.up].every(Number.isFinite));
   assert.ok(Math.abs(new T.Vector3(...view.forward).dot(new T.Vector3(...view.up)))<1e-5);
   assert.ok(view.pitch>=-Math.PI/4&&view.pitch<=65*Math.PI/180);
  }
  const bundle=JSON.parse(fs.readFileSync(path.join(web,'slice/assets/missile-pod-animations.json')));
  const library=new OriginalAnimations(bundle,profile).setNativeLocomotionBundle(read('slice/assets/native-weapon-locomotion.json'));
  library.libraries=new Map([[profile.id,library]]);
  const validate=pose=>{assert.equal(pose.poses.length,51);for(const p of pose.poses){assert.ok([...p.p.toArray(),...p.q.toArray(),p.s].every(Number.isFinite));assert.ok(Math.abs(p.q.length()-1)<.01);}};
  for(const velocity of [[0,0,0],[.8,0,0],[0,.8,0],[-.8,0,0],[0,-.8,0]])for(const pitch of [-.7,0,.7]){
   validate(library.thirdPerson(track,13,{start:0,actions:{1:{...action,age:.05}},actorWeapons:{}},new T.Vector3(...velocity),pitch));
   validate(library.thirdPerson(track,13,{start:0,actions:{},actorWeapons:{}},new T.Vector3(...velocity),pitch,{provenance:'playback-derived-airborne',phase:.5}));
  }
  const base=library.sample(profile.thirdPersonAnimations.idle,0),fired=library.bodyActionPose(base,{...action,age:.1});
  assert.ok(fired.poses.some((p,i)=>p.q.angleTo(base.poses[i].q)>.01),'Fire/grip route changes the body pose');
  const turretSource=JSON.parse(fs.readFileSync(path.join(web,'slice/assets/elite-icebox-turret-poses.json')));
  const turretIndex=JSON.parse(fs.readFileSync(path.join(web,'slice/assets/elite-turret-index.json')));
  for(const file of ['elite-icebox-turret-poses.json','elite-turret-index.json'])
   assert(archive.read('slice/assets/'+file).equals(fs.readFileSync(path.join(web,'slice/assets',file))),file+' is packaged');
  const eliteIndex=JSON.parse(fs.readFileSync(path.join(web,'slice/assets/elite-model-index.json')));
  assert(Object.keys(eliteIndex.maps).every(hash=>turretIndex.maps[hash]),'Every multiplayer Elite map has audited turret clips');
  assert.equal(Object.keys(turretIndex.maps).length,28,'Campaign Voi and all multiplayer Elite maps have audited turret clips');
  const shrine=Object.entries(eliteIndex.maps).find(([,entry])=>entry.sourceFile==='shrine.map');
  const [shrineHash]=shrine,eliteBody=JSON.parse(fs.readFileSync(path.join(web,'slice/assets/elite-icebox-base.json')));
  const eliteSource=JSON.parse(fs.readFileSync(path.join(web,'slice/assets/elite-icebox-poses.json')));
  const {prepareEliteBodyPose,prepareEliteTurretPose,applyEliteAnimatedPose}=await import(pathToFileURL(path.join(stage,'elite-body-pose.js')));
  const mappedBody={...eliteBody,sourceMapHash:shrineHash},mappedPoses={...eliteSource,sourceMapHash:shrineHash};
  const riflePose=prepareEliteBodyPose(mappedBody,mappedPoses);
  const turretPose=prepareEliteTurretPose(mappedBody,turretSource,{...turretIndex.maps[shrineHash],sourceMapHash:shrineHash},riflePose);
  const eliteRoot=new T.Group(),eliteBones=mappedBody.bones.map(()=>new T.Bone());
  mappedBody.bones.forEach((b,i)=>(b.parent<0?eliteRoot:eliteBones[b.parent]).add(eliteBones[i]));
  const eliteRig={root:eliteRoot,bones:eliteBones,data:mappedBody};
  const eliteState=applyEliteAnimatedPose(eliteRig,turretPose,{clock:0,localVelocity:[0,0,0]});
  assert.equal(eliteState.clip,'combat:turret:mp:idle:var1','Elite selects the installed missile-pod carry clip');
  eliteRoot.updateMatrixWorld(true);
  const eliteHand=mappedBody.markers.find(m=>m.name==='right_hand_elite').instances[0];
  const handWorld=new T.Vector3(...eliteHand.position).applyMatrix4(eliteBones[eliteHand.bone].matrixWorld);
  const gunRoot=new T.Group(),gunBones=gunModel.bones.map(()=>new T.Bone());
  gunModel.bones.forEach((b,i)=>{gunBones[i].position.fromArray(b.position);gunBones[i].quaternion.fromArray(b.rotation);gunBones[i].scale.fromArray(b.scale);(b.parent<0?gunRoot:gunBones[b.parent]).add(gunBones[i]);});
  eliteRoot.add(gunRoot);
  gunRoot.position.copy(eliteRoot.worldToLocal(handWorld.clone()));
  gunRoot.quaternion.copy(eliteRoot.getWorldQuaternion(new T.Quaternion()).invert()
   .multiply(eliteBones[eliteHand.bone].getWorldQuaternion(new T.Quaternion()))
   .multiply(new T.Quaternion(...eliteHand.rotation)));
  eliteRoot.updateMatrixWorld(true);
  const gunMarker=name=>{const m=gunModel.markers.find(row=>row.name===name).instances[0];return new T.Vector3(...m.position).applyMatrix4(gunBones[m.bone].matrixWorld);};
  const eliteGrip=gunMarker('right_hand'),eliteMuzzle=gunMarker('primary_trigger');
  const eliteAxis=eliteMuzzle.clone().sub(eliteGrip),eliteHorizontal=Math.hypot(eliteAxis.x,eliteAxis.y);
  assert.ok(eliteHorizontal>.1&&Math.abs(eliteAxis.z)<eliteHorizontal*.5,
   'Elite native turret carry places missile pod horizontally');
  assert.ok(eliteGrip.distanceTo(handWorld)<.25,'Elite pod grip remains at authored hand marker');
  const {LocalProjectiles}=await import(pathToFileURL(path.join(stage,'local-projectiles.js')));
  const sample=()=>({position:[0,0,0],aim:{direction:[1,0,0]}}),collision=(a,b)=>b[0]>=2?{position:[2,0,.62],normal:[-1,0,0]}:null;
  const local=new LocalProjectiles(replay,assets,sample,collision);
  assert.equal(local.shots.length,1);assert.equal(local.at(9).tracks.length,0);assert.equal(local.at(10,-1).tracks.length,0);
  const result=local.at(10);assert.equal(result.tracks.length,1);assert.equal(result.tracks[0].steeringKnown,false);assert.ok(result.impacts.length);
  assert.deepEqual(local.at(10),result,'Reverse/forward seek is deterministic');
  const shot={clock:10,order:0,lifetime:'life',weaponTagIndex:tag,barrel:0,origin:[0,0,.62],direction:[1,0,0]};
  assert.equal(new LocalProjectiles({...replay,shots:[shot]},assets,sample,collision).shots.length,1,'Shot and ammo decrease deduplicate');
  const recorded={ownerSlot:0,tagIndex:barrel.projectileTagIndex,start:[10,0]};
  assert.equal(new LocalProjectiles({...replay,shots:[shot],projectiles:[recorded]},assets,sample,collision).shots.length,0,'Recorded guided path supersedes reconstruction');
  const {equipmentParticles}=await import(pathToFileURL(path.join(stage,'equipment-particles.js')));
  const effectIndex=JSON.parse(fs.readFileSync(path.join(web,'slice/assets/missile-pod-effects-index.json')));
  assert.equal(Object.keys(effectIndex.maps).length,28);
  let emitted=0;
  for(const [mapHash,entry]of Object.entries(effectIndex.maps)){
   const file=path.join(web,'slice/assets',entry.file),effect=JSON.parse(fs.readFileSync(file));assert.equal(effect.sourceMapHash,mapHash);
   for(const definition of effect.assets.definitions){assert.ok(definition.effects.nativeParticles.length);
    let count=0;
    for(const layer of definition.effects.nativeParticles){
     for(const texture of [layer.texture,...layer.shaderTextures.filter(Boolean).map(t=>t.file)])assert.ok(fs.existsSync(path.join(path.dirname(file),texture)));
     if(layer.shaderOptions?.[2]===2)continue;
     const particles=equipmentParticles(layer,.08,123);count+=particles.length;
     for(const p of particles)assert.ok([...p.position,...p.color,p.size,p.alpha].every(Number.isFinite));
    }
    assert.ok(count>0,entry.map+': '+definition.kind+' emits visible particles');emitted+=count;
   }
  }
  const {MissilePodEffects}=await import(pathToFileURL(path.join(stage,'missile-pod-effects.js')));
  const effects=Object.create(MissilePodEffects.prototype);effects.profile={weaponTag:tag,projectileTag:barrel.projectileTagIndex,projectile:barrel.projectile};effects.routes={fire:1,ground:2,air:3};
  let emittedTimeline;effects.renderer={update:t=>{emittedTimeline=t;return {particles:1,visible:t.objects.length};}};
  effects.update([{key:[10,2],kind:barrel.projectile,variant:'ground',position:[1,2,3],normal:[0,0,1]}],[shot],[],replay,11,Infinity);
  assert.equal(emittedTimeline.objects.length,2);assert.deepEqual(emittedTimeline.objects[0].start,[10,2]);
  effects.update([],[],[],replay,9,Infinity);assert.equal(emittedTimeline.objects.length,0,'Strict/empty frame clears effect instances');
  console.log(`${emitted} finite native particle samples across all 28 firing/air/ground profiles.`);
  console.log(`Missile pod passed: ${maps} map routes, native pose/grip/aim/fire/airborne, event/ammo timing, audio, missile assets, collision and seek/deduplication.`);
 }finally{archive.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
