'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process');
const {openArchive}=require('./asset-archive.cjs');
const root=path.resolve(__dirname,'../..'),web=path.join(root,'desktop/web'),stage=path.join(root,'.local-smoke/interaction-export');
const a=openArchive(path.join(root,'desktop/generated/assets.zip')),files=new Map(JSON.parse(fs.readFileSync(path.join(root,'desktop/generated/assets-manifest.json'))).files.map(x=>[x.name,x]));
const read=n=>JSON.parse(fs.existsSync(path.join(web,n))?fs.readFileSync(path.join(web,n)):a.read(files.get(n)?.archivePath||n));
const write=(n,v)=>{fs.mkdirSync(path.dirname(path.join(web,n)),{recursive:true});fs.writeFileSync(path.join(web,n),JSON.stringify(v)+'\n');};
try{
 const shots=read('slice/assets/native-shot-effects-index.json');
 if(process.argv.includes('--export')){
  for(const entry of Object.values(shots.maps)){
   const name=entry.name.replace(/^REMOVED_/,''),dir=process.env.HALO3_MAPS||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection/halo3/maps';
   const map=[name,'REMOVED_'+name].map(n=>path.join(dir,n+'.map')).find(p=>fs.existsSync(p));assert(map,'Installed map missing: '+name);
   cp.execFileSync('dotnet',[path.join(stage,'bin/missile-pod-exporter.dll'),'--support-animations',map,path.join(stage,'support',name+'.json')],{stdio:'inherit'});
  }
  const map=path.join(process.env.HALO3_MAPS||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection/halo3/maps','cyberdyne.map'),exporter=path.join(stage,'bin/missile-pod-exporter.dll');
  const canonical=JSON.parse(fs.readFileSync(path.join(stage,'support/cyberdyne.json'))).bodies.spartan;
  cp.execFileSync('dotnet',[exporter,map,String(canonical.graphTagId),Object.keys(canonical.resources).join(','),path.join(stage,'turret/poses.json')],{stdio:'inherit'});
  for(const id of [2342,4696,5126])cp.execFileSync('dotnet',[exporter,'--hud',map,String(id),path.join(stage,'hud-'+id+'.json')],{stdio:'inherit'});
  process.exitCode=0;
 }else{
  const coverage=read('references/installed-weapons/coverage.json'),definitions=new Map(coverage.definitions.map(d=>[d.path,d]));
  const index={schema:'halo3-support-animations-index/v1',maps:{}},relations={schema:'halo3-support-weapon-routes/v1',maps:{}};
  for(const [hash,entry]of Object.entries(shots.maps)){
   const name=entry.name.replace(/^REMOVED_/,''),source=JSON.parse(fs.readFileSync(path.join(stage,'support',name+'.json')));assert.equal(source.sourceMapHash,hash);
   if(Object.keys(source.bodies).length){const file='support-animations-'+hash.slice(0,12)+'.json';write('slice/assets/'+file,source);index.maps[hash]={file,map:name};}
   const referenceName=['references/vehicle-weapon-routes/'+name+'.json','references/vehicle-weapon-routes/REMOVED_'+name+'.json'].find(n=>files.has(n));assert(referenceName,'Vehicle source missing: '+name);
   const reference=read(referenceName),vehicles={};assert.equal(reference.sha256,hash);
   for(const v of reference.tags.filter(t=>t.group==='vehi'&&t.data.DetachedWeapon?.group==='weap')){
    const detached=v.data.DetachedWeapon,w=definitions.get(detached.name);assert(w,'Detached weapon definition missing');
    vehicles[v.id]={path:v.name,detachedTag:detached.id,detachedPath:detached.name,weaponType:w.definition.WeaponName,integratedTags:(v.data.Weapons||[]).map(x=>x.Weapon?.id).filter(Number.isInteger)};
   }
   relations.maps[hash]={vehicles};
  }
  write('slice/assets/support-animations-index.json',index);write('animated/support-weapon-routes.json',relations);
  const poses=JSON.parse(fs.readFileSync(path.join(stage,'turret/poses.json'))),native=JSON.parse(fs.readFileSync(path.join(stage,'support/cyberdyne.json'))).bodies.spartan;
  const weapons=read('animated/weapons.json'),metadata=read('animated/action-metadata.json'),mapWeapons=read('animated/map-weapons.json'),world=read('animated/world-weapons.json');
  const pod=weapons.profiles.find(p=>p.id==='missile-pod');assert(pod?.supportCamera);
  const hudLayout=read('slice/assets/hud-layout.json'),vehicleHud=read('slice/assets/vehicle-presentation.json').maps[poses.sourceMapHash];
  const placement=p=>({'anchor type':p.Anchor===1?'TopRight':'Parent','widget origin':p.origin.join(','),'origin offset':p.offset.join(','),'widget scale':p.scale.join(',')});
  const names={'machinegun-turret':'Machine Gun Turret','plasma-cannon':'Plasma Cannon','flamethrower':'Flamethrower'};
  const clips={},nodes=poses.skeleton.map(n=>({name:n.name,parent:n.parentIndex}));
  for(const clip of poses.clips.filter(c=>c.name.startsWith('combat:turret:'))){
   const r=native.resources[clip.animationIndex],name=clip.name.replaceAll(':',' ')+'.'+(r.animationType==='Overlay'?'JMO':r.animationType==='Replacement'?'JMR':'JMA');
   const values=Float32Array.from(clip.poses.flatMap(frame=>frame.flatMap(p=>[...p.t.map(v=>v*.01),...(p.r||[0,0,0,1]),p.s])));
   clips[name]={name,fps:30,frameCount:clip.frameCount,nodes,values:Buffer.from(values.buffer).toString('base64'),native:{sourceMapHash:poses.sourceMapHash,animationIndex:clip.animationIndex,rawSha256:clip.rawSha256}};
  }
  for(const id of Object.keys(names)){
   const source=coverage.definitions.find(w=>w.id===id),d=source.definition,type=d.WeaponName;assert(d.WeaponFlags.NewFlagsMCC.includes('SupportWeapon'));
   const mapping={},routes={};
   for(const [name,c]of Object.entries(clips)){
    const r=native.resources[c.native.animationIndex],parts=r.name.split(':');if(parts.length!==3)continue;mapping[parts[2]]=name;
   }
   for(const [name,c]of Object.entries(clips)){const r=native.resources[c.native.animationIndex],parts=r.name.split(':');if(parts.length===4&&parts[2]===type)mapping[parts[3]]=name;}
   for(const [label,name]of Object.entries(mapping)){const r=native.resources[clips[name].native.animationIndex];if(r.animationType!=='Base')routes[label]={id:r.index,name:r.name,animationType:r.animationType};}
   const grip=clips[mapping.grip].native.animationIndex,capacity=d.Magazines?.[0]?.RoundsLoadedMaximum??100;
   const model=world.maps[poses.sourceMapHash].profiles.find(p=>p.tagPath===source.path);assert(model);
   const actionNames={idle:'first_person idle.JMM',fire:'first_person fire_1.JMM',ready:'first_person ready.JMM'};
   const profile={id,name:names[id],tagPath:source.path,capacity,fireFromInventory:true,presentation:'carried-turret',weaponClass:'turret',weaponType:type,
    assets:{body:pod.assets.body,world:model.file,arms:pod.assets.arms,firstPerson:model.file,animations:id+'-animations.json'},
    animationAliases:Object.fromEntries(Object.entries(actionNames).map(([kind,name])=>[name,mapping[kind==='fire'?'fire_1':kind]])),thirdPersonAnimations:mapping,thirdPersonWeaponOverlays:false,
    nativeAim:{still:clips[mapping.aim_still_up].native.animationIndex,moving:clips[mapping.aim_move_up].native.animationIndex},
    supportCamera:{...pod.supportCamera,pitchRange:[d.SupportThirdPersonCameraRange.Lower,d.SupportThirdPersonCameraRange.Upper]},
    targeting:{range:0,angle:0},status:'beta',source:{mapHash:source.sourceMapHash,tagId:source.sourceTag,tagPath:source.path,flags:d.WeaponFlags.NewFlagsMCC,weaponClass:d.WeaponClass,weaponName:type}};
   const hud=JSON.parse(fs.readFileSync(path.join(stage,'hud-'+d.HudInterface.id+'.json')));assert.equal(hud.sourceTag,d.HudInterface.name);assert.equal(hud.sourceMapHash,poses.sourceMapHash);
   const area=hud.widgets.find(w=>w.name==='ammo_area_right'),reticle=hud.widgets.find(w=>w.name==='crosshair_fullscreen'||w.name==='crosshair').bitmaps[0],group=id+'/ammo_area_right',bitmaps={};
   for(const bitmap of area.bitmaps.filter(b=>['scematic','meter','meter_border'].includes(b.name))){
    const key=group+'/'+bitmap.name;bitmaps[bitmap.name]={...placement(bitmap.placement[0]),bitmap:bitmap.tag+',bitm','sequence index':String(bitmap.sequence)};hudLayout.widgets[key]=bitmaps[bitmap.name];
   }
   const meterInput=area.bitmaps.find(b=>b.name==='meter').render[0].ExternalInput_H3MCC;
   const text=area.texts[0],textName=meterInput===10?'battery_life':'ammo_count';
   hudLayout.weaponHud??={};hudLayout.weaponHud[group]={tag:{id:hud.sourceTagId,name:hud.sourceTag},sourceMapHash:hud.sourceMapHash,placement:placement(area.placement[0]),bitmaps,texts:{[textName]:placement(text.placement[0])},meterInput:meterInput===10?'WeaponHeatFraction':'RoundsLoaded',meterInputCode:meterInput};
   profile.hud={weaponWidget:group+'/scematic',ammoWidget:group+'/meter',ammoTextInput:'loaded',linearAmmoMeter:meterInput===8};
   if(reticle.tag.endsWith('hud_vehicle_reticles')){
    const match=Object.values(vehicleHud.vehicles).flatMap(v=>v.hud?.widgets??[]).find(w=>w.sequence===reticle.sequence);assert(match,'Native support reticle unavailable');
    hudLayout.supportReticles??={};hudLayout.supportReticles[id]={...match,placement:{anchor:'Crosshair',...reticle.placement[0]}};profile.hud.supportReticle=id;
   }else{const key=id+'/crosshair/'+reticle.name;hudLayout.widgets[key]={...placement(reticle.placement[0]),bitmap:reticle.tag+',bitm','sequence index':String(reticle.sequence)};profile.hud.reticleWidget=key;}
   if(!d.Magazines?.length){profile.ammoMode='battery';profile.fireFromInventory=false;}
   const nativeRoutes={};for(const label of ['move_front','move_back','move_left','move_right','walk_front','walk_back','walk_left','walk_right','airborne','airborne_arc','land_soft']){const c=clips[mapping[label]];if(c)nativeRoutes[label]={graphIndex:-1,index:c.native.animationIndex,name:native.resources[c.native.animationIndex].name,available:true};}
   write('slice/assets/'+id+'-animations.json',{schema:'halo3-original-animations/v1',source:{mapSha256:poses.sourceMapHash,graphTag:poses.graphTag,graphTagId:poses.graphTagId},metadata:{centeredWeaponOffset:[0,0,0]},clips,
    nativeGrip:{schema:'native-weapon-grip/v1',graph:native.graph,animationId:grip,resource:native.resources[grip]},nativeBodyActions:{schema:'native-body-actions/v1',graph:native.graph,resources:native.resources,routes},nativeLocomotion:{resources:native.resources,profile:{id,weaponClass:'turret',weaponType:type,routes:nativeRoutes}}});
   weapons.profiles=weapons.profiles.filter(p=>p.id!==id);weapons.profiles.push(profile);
   metadata.profiles[id]={capacity,clips:Object.fromEntries(Object.entries(actionNames).map(([kind,name])=>{const c=clips[mapping[kind==='fire'?'fire_1':kind]];return [name,{duration:c.frameCount/30,frames:c.frameCount,markers:[],sounds:[],sourceAnimation:native.resources[c.native.animationIndex].name}];})),actionClips:{fire:actionNames.fire},meleeClips:[],source:profile.source};
   let mapped=0;for(const [hash,map]of Object.entries(coverage.maps))for(const [tag,p]of Object.entries(map.tags))if(p===source.path){mapWeapons.maps[hash]??={scenario:map.name,tags:{}};mapWeapons.maps[hash].tags[tag]=id;mapped++;}
   console.log(id+': '+mapped+' map routes, '+Object.keys(mapping).length+' body actions');
  }
  write('animated/weapons.json',weapons);write('animated/action-metadata.json',metadata);write('animated/map-weapons.json',mapWeapons);write('slice/assets/hud-layout.json',hudLayout);
  console.log('Published support animation resources for '+Object.keys(index.maps).length+' maps.');
 }
}finally{a.close();}
