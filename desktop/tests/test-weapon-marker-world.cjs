'use strict';
// node desktop/tests/test-weapon-marker-world.cjs : per-frame weapon marker world matrices.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {pathToFileURL}=require('node:url');
(async()=>{
 const stage=fs.mkdtempSync(path.join(os.tmpdir(),'weapon-markers-'));fs.mkdirSync(path.join(stage,'slice'));
 const archive=require('../tools/asset-archive.cjs').openArchive(path.join(__dirname,'../generated/assets.zip'));
 let gun;try{for(const n of ['three.module.js','three.core.js'])fs.writeFileSync(path.join(stage,'slice',n),archive.read('slice/'+n));gun=JSON.parse(archive.read('slice/assets/2937.json'));}finally{archive.close();}
 fs.copyFileSync(path.join(__dirname,'../web/slice/weapon-marker-world.js'),path.join(stage,'slice/weapon-marker-world.js'));
 const T=await import(pathToFileURL(path.join(stage,'slice/three.module.js')).href),{WeaponMarkerWorld}=await import(pathToFileURL(path.join(stage,'slice/weapon-marker-world.js')).href);
 const root=new T.Object3D(),bones=gun.bones.map(()=>new T.Object3D());bones.forEach((b,i)=>(gun.bones[i].parent>=0?bones[gun.bones[i].parent]:root).add(b));
 root.position.set(10,20,30);root.quaternion.setFromAxisAngle(new T.Vector3(0,0,1),Math.PI/2);root.updateMatrixWorld(true);
 const rig={data:gun,bones,root},reg=new WeaponMarkerWorld();
 assert.throws(()=>reg.publish(1,'first',rig),/not begun/);
 reg.begin(100);reg.publish(7,'first',rig);
 const m=reg.weaponMarkerWorld(7,'muzzle_flash','first',100);assert.ok(m);
 const inst=gun.markers.find(x=>x.name==='muzzle_flash').instances[0],expected=bones[inst.bone].localToWorld(new T.Vector3(...inst.position));
 const pos=new T.Vector3().setFromMatrixPosition(m);assert.ok(pos.distanceTo(expected)<1e-6,'position equals markerWorld()');
 for(const n of ['primary_trigger','primary_ejection'])assert.ok(reg.weaponMarkerWorld(7,n,'first'));
 assert.equal(reg.weaponMarkerWorld(7,'muzzle_brake','first'),null,'absent marker -> null');
 assert.equal(reg.weaponMarkerWorld(7,'muzzle_flash','third'),null,'unpublished mode -> null');
 assert.equal(reg.weaponMarkerWorld(7,'muzzle_flash','first',101),null,'stale frame -> null');
 m.identity();assert.ok(!reg.weaponMarkerWorld(7,'muzzle_flash','first').equals(new T.Matrix4()),'callers get copies');
 const leftRoot=new T.Object3D(),leftBones=gun.bones.map(()=>new T.Object3D());leftBones.forEach((b,i)=>(gun.bones[i].parent>=0?leftBones[gun.bones[i].parent]:leftRoot).add(b));leftRoot.position.set(-10,20,30);leftRoot.updateMatrixWorld(true);
 const leftRig={data:gun,bones:leftBones,root:leftRoot},right={weaponTagIndex:10,weaponSlot:0,since:[1,0]},left={weaponTagIndex:10,weaponSlot:1,since:[2,0]};
 reg.begin(100);reg.publish(7,'first',rig,right);reg.publish(7,'first',leftRig,left);
 assert.equal(reg.published().length,2,'same weapon definition in two slots stays distinct');
 assert.equal(reg.weaponRig(7,'first',100,left),leftRig);assert.equal(reg.weaponRig(7,'first',100,right),rig);
 const rightMarker=reg.weaponMarkerWorld(7,'muzzle_flash','first',100,right),leftMarker=reg.weaponMarkerWorld(7,'muzzle_flash','first',100,left);
 assert.notDeepEqual(rightMarker.elements,leftMarker.elements,'marker cache includes weapon slot');
 assert.deepEqual(reg.weaponMarkerWorld(7,'muzzle_flash','first').elements,rightMarker.elements,'legacy consumer stays on primary hand');
 assert.equal(reg.weaponMarkerWorld(7,'muzzle_flash','first',100,{...left,weaponTagIndex:11}),null);
 assert.equal(reg.weaponMarkerWorld(7,'muzzle_flash','first',100,{...left,creationKey:[1,0]}),null,'old effect does not bind replacement left weapon');
 reg.begin(101);assert.equal(reg.weaponMarkerWorld(7,'muzzle_flash','first'),null,'cleared per frame');
 console.log('Weapon marker world checks passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
