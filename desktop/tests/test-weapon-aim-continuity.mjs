import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';

const root=process.cwd(),packaged=process.argv.includes('--packaged');
const stage=path.join(root,'.local-smoke/weapon-aim-continuity',packaged?'packaged':'source');
fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
const archive=createRequire(import.meta.url)('../tools/asset-archive.cjs').openArchive('desktop/generated/assets.zip');
try{
 const queue=['animations.js'],seen=new Set();
 while(queue.length){
  const name=queue.pop();if(seen.has(name))continue;seen.add(name);
  const file=path.join(root,'desktop/web/slice',name);
  const source=!packaged&&fs.existsSync(file)?fs.readFileSync(file,'utf8'):archive.read('slice/'+name).toString();
  fs.writeFileSync(path.join(stage,name),source);
  for(const match of source.matchAll(/\bfrom\s*['"]\.\/([^'"]+)['"]/g))queue.push(match[1]);
 }
 const {OriginalAnimations}=await import(pathToFileURL(path.join(stage,'animations.js')).href);
 const profiles=JSON.parse(archive.read('animated/weapons.json')).profiles;
 let bodies=0,firstPersons=0;
 const difference=(a,b)=>Math.max(...a.poses.map((p,i)=>p.q.angleTo(b.poses[i].q)));
 for(const profile of profiles){
  const asset='slice/assets/'+profile.assets.animations;
  const library=new OriginalAnimations(JSON.parse(archive.read(asset)),profile);
  const routes=library.nativeActionRoutes;
  if(routes?.aim_still_up&&routes?.aim_move_up&&library.clips[profile.thirdPersonAnimations?.idle]){
   const base=library.bodyActionPose(library.sample(profile.thirdPersonAnimations.idle,0),null);
   for(const movement of [0,.5,1]){
    const aim=pitch=>library.bodyAimPose(library.clonePose(base),pitch,movement,0);
    assert.ok(difference(aim(1e-5),aim(-1e-5))<.01,profile.id+' held pose must be continuous across level aim, movement='+movement);
    // A small downward look uses the downward row of the raised-weapon screen.
    // It must not select the separate weapon-down channel.
    const pitch=-.1,expected=library.nativeActionEvaluator.gridLayer(base,{id:routes.aim_still_up.id,x:0,y:pitch});
    if(movement)library.mix(expected,library.nativeActionEvaluator.gridLayer(base,{id:routes.aim_move_up.id,x:0,y:pitch}),movement);
    assert.ok(difference(aim(pitch),expected)<.002,profile.id+' uses the raised screen for downward pitch');
    bodies++;
   }
  }
  if(profile.firstPersonMotion?.pitchAndTurnScreen&&library.clips['first_person pitch_and_turn.JMO']){
   const base=library.sample('first_person idle.JMM',0);
   const motion={fader:1,movingFrame:-1,posX:0,posY:0,turn:0,pitchRate:0,kick:0};
   const aim=pitch=>library.applyFirstPersonMotion(library.clonePose(base),{...motion,pitch});
   assert.ok(difference(aim(1e-5),aim(-1e-5))<.01,profile.id+' first-person aim stays continuous');firstPersons++;
  }
 }
 assert.ok(bodies>=30&&firstPersons>=10,'Exercise the installed weapon profiles');
 console.log(JSON.stringify({passed:true,packaged,bodyCases:bodies,firstPersonCases:firstPersons}));
}finally{archive.close();}
