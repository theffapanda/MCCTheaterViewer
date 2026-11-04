'use strict';
// Run missile-pod-exporter against the installed Cyberdyne masterchief graph
// first. Reuse the existing native model, projectile and map effect resources.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {openArchive}=require('./asset-archive.cjs');
const root=path.resolve(__dirname,'../..'),web=path.join(root,'desktop/web');
const input=path.resolve(process.argv[2]||path.join(root,'desktop/tools/fixtures/missile-pod'));
const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
const read=name=>JSON.parse(archive.read(name));
const write=(name,value)=>fs.writeFileSync(path.join(web,name),JSON.stringify(value,null,2)+'\n');
try {
 const poses=JSON.parse(fs.readFileSync(path.join(input,'poses.json')));
 const evidence=JSON.parse(fs.readFileSync(path.join(input,'weapon-evidence.json')));
 const hud=JSON.parse(fs.readFileSync(path.join(input,'hud-summary.json')));
 assert.equal(hud.sourceMapHash,evidence.mapHash);
 assert.equal(hud.sourceTag,'ui\\chud\\missile');
 assert.equal(hud.sourceTagId,5164);
 const ammoArea=hud.widgets.find(w=>w.name==='ammo_area'),crosshair=hud.widgets.find(w=>w.name==='crosshair');
 assert(ammoArea&&crosshair);
 const widgetPlacement=p=>({'anchor type':p.Anchor===1?'TopRight':'Parent','widget origin':p.origin.join(','),'origin offset':p.offset.join(','),'widget scale':p.scale.join(',')});
 const hudLayout=JSON.parse(fs.readFileSync(path.join(web,'slice/assets/hud-layout.json')));
 const hudBitmaps={};
 for(const bitmap of ammoArea.bitmaps.filter(b=>b.name==='meter'||b.name==='scematic')){
  const key=`missile-pod/ammo_area/${bitmap.name}`;
  assert.equal(bitmap.placement.length,1);
  assert(hudLayout.sprites[bitmap.tag.split('\\').at(-1)]?.[bitmap.sequence]);
  hudBitmaps[bitmap.name]={...widgetPlacement(bitmap.placement[0]),bitmap:bitmap.tag+',bitm','sequence index':String(bitmap.sequence)};
  hudLayout.widgets[key]=hudBitmaps[bitmap.name];
 }
 const reticle=crosshair.bitmaps.find(b=>b.name==='crosshair');
 assert.equal(reticle.tag,'ui\\chud\\bitmaps\\hud_reticles');
 assert(hudLayout.sprites.hud_reticles[reticle.sequence]);
 hudLayout.widgets['missile-pod/crosshair/crosshair']={...widgetPlacement(reticle.placement[0]),bitmap:reticle.tag+',bitm','sequence index':String(reticle.sequence)};
 const ammoCount=ammoArea.texts.find(t=>t.name==='ammo_count');
 assert.equal(ammoCount.render[0].ExternalInput_H3MCC,8);
 assert.equal(ammoArea.bitmaps.find(b=>b.name==='meter').render[0].ExternalInput_H3MCC,8);
 const ammoGroup={tag:{id:hud.sourceTagId,name:hud.sourceTag},placement:widgetPlacement(ammoArea.placement[0]),bitmaps:hudBitmaps,texts:{ammo_count:{...widgetPlacement(ammoCount.placement[0])}},meterInput:'RoundsLoaded',meterInputCode:8};
 hudLayout.mapSpecificHud??={};hudLayout.mapSpecificHud[evidence.mapHash]??={};
 hudLayout.mapSpecificHud[evidence.mapHash].ammoGroups??={};
 hudLayout.mapSpecificHud[evidence.mapHash].ammoGroups['missile-pod/ammo_area']=ammoGroup;
 hudLayout.weaponHud??={};hudLayout.weaponHud['missile-pod/ammo_area']={...ammoGroup,sourceMapHash:evidence.mapHash};
 write('slice/assets/hud-layout.json',hudLayout);
 const cameraSource=JSON.parse(fs.readFileSync(path.join(input,'camera.json')));
 assert.equal(cameraSource.sourceMapHash,evidence.mapHash);
 const biped=cameraSource.results.find(r=>r.tagPath.endsWith('mp_masterchief\\mp_masterchief')).data;
 const camera=cameraSource.results.find(r=>r.tagPath==='camera\\biped_support_camera');
 assert.equal(biped.UnitCamera.CameraTracks[0].Track.Index,camera.tagId);
 const locomotion=read('slice/assets/native-weapon-locomotion.json');
 locomotion.graph.BlendScreens=JSON.parse(fs.readFileSync(path.join(input,'screens.json')));
 assert.equal(poses.sourceMapHash,locomotion.mapSha256);
 assert.equal(evidence.mapHash,poses.sourceMapHash);
 assert.equal(evidence.weaponClass,'turret');assert.equal(evidence.weaponName,'mp');assert.equal(evidence.capacity,8);
 const resources={},clips={},mapping={},routes={};
 const nodes=poses.skeleton.map(n=>({name:n.name,parent:n.parentIndex}));
 assert.deepEqual(nodes.map(n=>n.name),locomotion.graph.SkeletonNodes.map(n=>n.Name));
 for(const clip of poses.clips){
  const resource=JSON.parse(fs.readFileSync(path.join(input,`resource-${clip.animationIndex}.json`)));
  assert.equal(locomotion.graph.Animations[clip.animationIndex].Name,clip.name);
  resources[clip.animationIndex]=resource;
  const suffix=resource.animationType==='Overlay'?'JMO':resource.animationType==='Replacement'?'JMR':'JMA';
  const name=clip.name.replaceAll(':',' ')+'.'+suffix;
  // Base clips use the installed complete poses. Sparse actions and aim screens
  // are evaluated from their native channel flags in OriginalAnimations.
  const values=Float32Array.from(clip.poses.flatMap(frame=>frame.flatMap(p=>[...p.t.map(v=>v*.01),...(p.r||[0,0,0,1]),p.s])));
  clips[name]={name,fps:30,frameCount:clip.frameCount,nodes,values:Buffer.from(values.buffer).toString('base64'),native:{sourceMapHash:poses.sourceMapHash,animationIndex:clip.animationIndex,rawSha256:clip.rawSha256}};
  const label=clip.name.split(':').at(-1);mapping[label]=name;
  if(resource.animationType!=='Base')routes[label]={id:clip.animationIndex,name:clip.name,animationType:resource.animationType};
 }
 const idle=mapping.idle,fire=mapping.fire_1,ready=mapping.ready;
 const actionNames={idle:'first_person idle.JMM',fire:'first_person fire_1.JMM',ready:'first_person ready.JMM'};
 const actionClips={};
 for(const [kind,source]of Object.entries({idle,fire,ready})){
  const clip=clips[source],resource=resources[clip.native.animationIndex];
  // Canonical action names identify timeline carriers, never a fabricated FP rig.
  actionClips[actionNames[kind]]={duration:resource.frames/30,frames:resource.frames,markers:[],sounds:[],sourceAnimation:resource.name};
 }
 const nativeRoutes={};for(const label of ['move_front','move_back','move_left','move_right','walk_front','walk_back','walk_left','walk_right','airborne','airborne_arc','land_soft']){
  const index=clips[mapping[label]].native.animationIndex;
  nativeRoutes[label]={graphIndex:-1,index,name:resources[index].name,available:true};
 }
 const nativeProfile={id:'missile-pod',weaponClass:'turret',weaponType:'mp',routes:nativeRoutes};
 const bundle={schema:'halo3-original-animations/v1',source:{mapSha256:poses.sourceMapHash,graphTag:poses.graphTag,graphTagId:poses.graphTagId},metadata:{centeredWeaponOffset:[0,0,0]},clips,
  nativeGrip:{schema:'native-weapon-grip/v1',graph:locomotion.graph,animationId:372,resource:resources[372]},
  nativeBodyActions:{schema:'native-body-actions/v1',graph:locomotion.graph,resources,routes},
  nativeLocomotion:{resources,profile:nativeProfile},weaponEvidence:evidence};
 write('slice/assets/missile-pod-animations.json',bundle);
 const weapons=JSON.parse(fs.readFileSync(path.join(web,'animated/weapons.json')));
 const model=read('animated/world-weapons.json').maps[poses.sourceMapHash].profiles.find(p=>p.tagPath===evidence.tagPath);
 assert(model);assert(archive.entries.has('slice/assets/'+model.file));
 const profile={id:'missile-pod',name:'Missile Pod',tagPath:evidence.tagPath,capacity:8,fireFromInventory:true,presentation:'carried-turret',
  assets:{body:'7079.json',world:model.file,arms:'6651.json',firstPerson:model.file,animations:'missile-pod-animations.json'},
  animationAliases:Object.fromEntries(Object.entries({idle,fire,ready}).map(([kind,source])=>[actionNames[kind],source])),
  thirdPersonAnimations:mapping,thirdPersonWeaponOverlays:false,nativeAim:{still:364,moving:363},
  supportCamera:{sourceMapHash:evidence.mapHash,tagId:camera.tagId,tagPath:camera.tagPath,marker:biped.CameraMarker,height:biped.StandingCameraHeight,pitchRange:evidence.cameraRange,points:camera.data.ControlPoints.map(p=>({position:[p.Position.I,p.Position.J,p.Position.K],rotation:[p.Orientation.I,p.Orientation.J,p.Orientation.K,p.Orientation.W]}))},
  targeting:{range:125,angle:0},hud:{weaponWidget:'missile-pod/ammo_area/scematic',ammoWidget:'missile-pod/ammo_area/meter',reticleWidget:'missile-pod/crosshair/crosshair',ammoTextInput:'loaded'},status:'beta',source:evidence};
 weapons.profiles=weapons.profiles.filter(p=>p.id!==profile.id);weapons.profiles.push(profile);write('animated/weapons.json',weapons);
 const metadata=JSON.parse(fs.readFileSync(path.join(web,'animated/action-metadata.json')));
 metadata.profiles[profile.id]={capacity:8,clips:actionClips,actionClips:{fire:actionNames.fire},meleeClips:[],source:evidence};
 write('animated/action-metadata.json',metadata);
 const registry=fs.existsSync(path.join(web,'animated/map-weapons.json'))?JSON.parse(fs.readFileSync(path.join(web,'animated/map-weapons.json'))):read('animated/map-weapons.json');
 const definitions=read('animated/weapon-definitions.json');let maps=0;
 for(const [hash,map]of Object.entries(definitions.maps))for(const [tag,tagPath]of Object.entries(map.tags))if(tagPath===profile.tagPath){
  registry.maps[hash]??={scenario:map.name,tags:{}};registry.maps[hash].tags[tag]=profile.id;maps++;
 }
 write('animated/map-weapons.json',registry);
 console.log(`Missile pod: ${maps} map routes, ${poses.clips.length} installed animations, 8 rounds.`);
} finally {archive.close();}
