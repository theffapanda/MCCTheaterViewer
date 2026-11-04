import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

// Runs the viewer's own NativeCorpseBakeCache against the installed halo3.dll
// for each exported map: a Spartan in its authored rest pose is dropped onto a
// floor and baked for the full 301 ticks. Checks finite output, engine contacts
// and a settled body resting on that floor. Not an MCC trajectory comparison.
const [helper,dll,...worlds]=process.argv.slice(2);
if(!helper||!dll||!worlds.length)throw Error('Usage: smoke-native-corpse.mjs NativePhysics.dll halo3.dll WORLD_DIR...');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const stage=path.join(root,'.local-smoke/native-corpse-smoke/module');
fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
const archive=createRequire(import.meta.url)('../tools/asset-archive.cjs').openArchive(path.join(root,'desktop/generated/assets.zip'));
const json=name=>JSON.parse(archive.read(name).toString('utf8').replace(/^﻿/,''));
let profile,defaults;
try{
 for(const name of archive.entries.keys())if(/^slice\/[^/]+\.m?js$/.test(name))fs.writeFileSync(path.join(stage,name.slice(6)),archive.read(name));
 profile=json('slice/assets/spartan-physics.json');defaults=json('slice/assets/native-weapon-locomotion.json').defaults;
}finally{archive.close();}
for(const name of fs.readdirSync(path.join(root,'desktop/web/slice')).filter(n=>/\.m?js$/.test(n)))fs.copyFileSync(path.join(root,'desktop/web/slice',name),path.join(stage,name));
const {NativeCorpseBakeCache}=await import(pathToFileURL(path.join(stage,'native-corpse-replay.js')).href);

function floorOf(world){
 const manifest=JSON.parse(fs.readFileSync(path.join(world,'manifest.json')));
 const c=JSON.parse(fs.readFileSync(path.join(world,manifest.bsps[0].resource.file))).CollisionBsps[0];
 const instances=JSON.parse(fs.readFileSync(path.join(world,manifest.bsps[0].instances.file))).filter(i=>i.BspPhysics?.length);
 const covered=([x,y,z])=>instances.some(i=>{const s=i.WorldBoundingSphereCenter,r=i.BoundingSphereRadiusBounds.Lower;return Number.isFinite(r)&&Math.hypot(s.X-x,s.Y-y)<r+1&&s.Z+r>z&&s.Z-r<z+2.5;});
 const floors=[];
 c.Surfaces.forEach((surface,index)=>{
  const raw=surface.Plane,p=c.Planes[raw&0x7fff].Value,k=raw<0?-p.K:p.K;if(k<.98)return;
  const pts=[];let e=surface.FirstEdge,g=0;
  do{const E=c.Edges[e],l=E.LeftSurface===index;pts.push(c.Vertices[l?E.StartVertex:E.EndVertex].Point);e=l?E.ForwardEdge:E.ReverseEdge;}while(e!==surface.FirstEdge&&++g<64);
  if(pts.length<3)return;
  const center=pts.reduce((a,q)=>[a[0]+q.X,a[1]+q.Y,a[2]+q.Z],[0,0,0]).map(v=>v/pts.length);
  let area=0;for(let i=1;i+1<pts.length;i++){const a=pts[0],b=pts[i],d=pts[i+1];area+=Math.abs((b.X-a.X)*(d.Y-a.Y)-(d.X-a.X)*(b.Y-a.Y))/2;}
  if(area>2)floors.push({area,center,covered:covered(center)});
 });
 // Open, level, large floors first. A body near an edge can legitimately
 // slide off, so a few candidates are tried and the attempt is reported.
 floors.sort((a,b)=>a.covered-b.covered||b.area-a.area);
 return {manifest,floors:floors.slice(0,4)};
}
function helperSession(world){
 const child=spawn('dotnet',[helper,'--serve',dll,world],{stdio:['pipe','pipe','pipe']});
 let stderr='';child.stderr.on('data',d=>stderr+=d);
 const waiting=[];readline.createInterface({input:child.stdout}).on('line',l=>waiting.shift()?.(JSON.parse(l)));
 child.on('exit',()=>{while(waiting.length)waiting.shift()({ok:false,error:stderr});});
 const send=op=>new Promise(resolve=>{waiting.push(resolve);child.stdin.write(JSON.stringify(op)+'\n');});
 return {send,close:()=>{child.stdin.end();child.kill();}};
}
// Same host contract the desktop bridge gives the page.
function nativeHost(world){
 let session=null,name=null;
 return async(action,payload)=>{
  if(action==='native-world-open'){session?.close();session=helperSession(world);name='s'+Math.random();
   const r=await session.send({id:0,op:'initialize',tickRate:payload.tickRate,mapSha256:payload.mapSha256,collisionPolicy:payload.collisionPolicy});
   if(!r.ok)throw Error('initialize failed '+JSON.stringify(r).slice(0,300));return {session:name,identity:r};}
  if(action==='native-world-execute'){assert.equal(payload.session,name);const results=[];for(const op of payload.operations)results.push(await session.send(op));return {session:name,results};}
  if(action==='native-world-close'){session?.close();session=null;return {closed:true};}
  throw Error('unknown '+action);
 };
}
const restRig=position=>({root:{position,rotation:[0,0,0,1],scale:[1,1,1],parentWorld:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]},
 bones:defaults.map(n=>({name:n.Name,parent:n.ParentNode,position:[n.Translation.X,n.Translation.Y,n.Translation.Z],rotation:[n.Rotation.X,n.Rotation.Y,n.Rotation.Z,n.Rotation.W],scale:[n.Scale,n.Scale,n.Scale]}))});

let failures=0;
for(const world of worlds){
 const {manifest,floors}=floorOf(world),map=path.basename(world);
 let row={map,ok:false,error:'no level floor'};
 try{
  const bake=new NativeCorpseBakeCache(nativeHost(world),{filmId:'smoke',tickRate:60,mapSha256:manifest.mapSha256});
  await bake.initialize('smoke-identity');
  for(const [attempt,floor] of floors.entries()){
   const started=Date.now(),drop=[floor.center[0],floor.center[1],floor.center[2]+.05];
   const anchors=Array.from({length:301},()=>[drop[0],drop[1],floor.center[2]]).flat();
   const result=await bake.prepare('life'+attempt,{context:'smoke'},{rig:restRig(drop),profile,nativeVelocity:[0,0,0],anchors});
   const finite=result.states.every(Number.isFinite);
   const z=t=>result.centers[t*3+2]-floor.center[2];
   const drift=Math.hypot(...[0,1,2].map(i=>result.centers[300*3+i]-result.centers[270*3+i]));
   const ok=finite&&result.nativeContacts>0&&z(300)>-.05&&z(300)<.6&&drift<.05;
   row={map,ok,attempt,coveredFloor:floor.covered,phmoTag:result.provenance.phmoTagIndex,bakeMs:Date.now()-started,startHeight:+z(0).toFixed(3),restHeight:+z(300).toFixed(3),lastHalfSecondDrift:+drift.toFixed(4),nativeContacts:result.nativeContacts};
   if(ok)break;
  }
 }catch(error){row={map,ok:false,error:error.message.slice(0,300)};}
 if(!row.ok)failures++;
 console.log(JSON.stringify(row));
}
console.log(failures?`${failures} map(s) failed`:'All native corpse bakes settled on their floors.');
process.exitCode=failures?1:0;
