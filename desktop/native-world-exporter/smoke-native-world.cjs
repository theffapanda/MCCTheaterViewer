'use strict';
// Loads an exported native world into the installed halo3.dll through the
// NativePhysics helper, drops a body onto the largest upward BSP surface and
// checks that the engine reports contact and a resting height on that surface.
// It also confirms the masterchief PHMO is accepted by the authored-model path.
// The probe is a plain capsule, so it runs under the base-havok policy: the
// corpse policy only accepts authored bodies with source leaf materials
// (NativeSession "create"); smoke-native-corpse.mjs covers that path.
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process'),readline=require('node:readline');
const [helper,dll,world]=process.argv.slice(2);
if(!helper||!dll||!world)throw Error('Usage: smoke-native-world.cjs NativePhysics.dll halo3.dll WORLD_DIR');
const manifest=JSON.parse(fs.readFileSync(path.join(world,'manifest.json')));
const collision=JSON.parse(fs.readFileSync(path.join(world,manifest.bsps[0].resource.file))).CollisionBsps[0];
const instances=JSON.parse(fs.readFileSync(path.join(world,manifest.bsps[0].instances.file))).filter(i=>i.BspPhysics?.length);
// A collidable instance whose bounding sphere spans the drop column (for
// example Midship's emitter pads) is a legitimate resting surface; skip it.
const covered=([x,y,z])=>instances.some(i=>{const c=i.WorldBoundingSphereCenter,r=i.BoundingSphereRadiusBounds.Lower;return Number.isFinite(r)&&Math.hypot(c.X-x,c.Y-y)<r&&c.Z+r>z&&c.Z-r<z+1.2;});

// Largest upward-facing surface centroids, from the authored edge ring. An
// instance can cover a BSP floor, so the five largest floors are tried in turn.
const floors=[];
collision.Surfaces.forEach((surface,index)=>{
 const raw=surface.Plane,flip=raw<0,plane=collision.Planes[raw&0x7fff].Value,k=flip?-plane.K:plane.K;
 if(k<.95)return;
 const points=[];let edge=surface.FirstEdge,guard=0;
 do{const e=collision.Edges[edge],left=e.LeftSurface===index;points.push(collision.Vertices[left?e.StartVertex:e.EndVertex].Point);edge=left?e.ForwardEdge:e.ReverseEdge;}while(edge!==surface.FirstEdge&&++guard<64);
 if(points.length<3)return;
 const c=points.reduce((a,p)=>[a[0]+p.X,a[1]+p.Y,a[2]+p.Z],[0,0,0]).map(x=>x/points.length);
 let area=0;for(let i=1;i+1<points.length;i++){const a=points[0],b=points[i],d=points[i+1];area+=Math.abs((b.X-a.X)*(d.Y-a.Y)-(d.X-a.X)*(b.Y-a.Y))/2;}
 floors.push({area,center:c,covered:covered(c)});
});
floors.sort((a,b)=>a.covered-b.covered||b.area-a.area);
if(!floors.length)throw Error('No upward collision surface');

const child=spawn('dotnet',[helper,'--serve',dll,world],{stdio:['pipe','pipe','pipe']});
let stderr='';child.stderr.on('data',d=>stderr+=d);
const lines=readline.createInterface({input:child.stdout});const waiting=[];lines.on('line',l=>waiting.shift()?.(JSON.parse(l)));
let id=0;
const send=op=>new Promise((resolve,reject)=>{waiting.push(r=>r.ok?resolve(r.result):reject(Error(JSON.stringify(r))));child.stdin.write(JSON.stringify({id:id++,...op})+'\n');});
child.on('exit',code=>{while(waiting.length)waiting.shift()({ok:false,code,stderr});});
(async()=>{
 const started=Date.now();
 await send({op:'initialize',tickRate:60,mapSha256:manifest.mapSha256,collisionPolicy:'default'});
 const loadMs=Date.now()-started;
 const catalog=await send({op:'authored-models'}),chief=catalog.find(e=>e.tagName==='objects\\characters\\masterchief\\masterchief');
 if(!chief)throw Error('masterchief PHMO missing from export');
 const described=await send({op:'authored-model',tagIndex:chief.tagIndex});
 let tick=0,ok=false,result;
 for(const [attempt,floor] of floors.slice(0,20).entries()){
  const lifetime='probe'+attempt,drop=[floor.center[0],floor.center[1],floor.center[2]+1];
  await send({op:'create',lifetime,capsuleEnds:[[0,0,.2],[0,0,.5]],radius:.175,position:drop,velocity:[0,0,0],motionType:2,quality:7,mass:100,friction:.5,restitution:0});
  let contacts=0,body;
  for(let i=0;i<180;i++,tick++){const r=await send({op:'step',tick,velocityChanges:[],gameForceGroups:[{entryFlags:8,lifetimes:[lifetime],value:[0,0,Math.fround(-4.17/60)]}]});const row=r.bodies.find(b=>b.lifetime===lifetime);body=row.body;contacts+=row.collision?.contacts?.length||0;}
  await send({op:'remove',lifetime});
  const rest=body.position[2]-floor.center[2];
  result={attempt,coveredFloor:floor.covered,surfaceZ:+floor.center[2].toFixed(3),restAbove:+rest.toFixed(3),contacts};
  // Capsule origin rests 0.025 below the floor; allow float and contact slop.
  if(contacts>0&&Math.abs(rest)<.05){ok=true;break;}
 }
 console.log(JSON.stringify({map:path.basename(world),ok,loadMs,phmoTag:chief.tagIndex,rigidBodies:described.definition.RigidBodies.length,...result}));
 child.stdin.end();process.exitCode=ok?0:1;
})().catch(e=>{console.log(JSON.stringify({map:path.basename(world),ok:false,error:e.message.slice(0,300),stderr:stderr.slice(0,300)}));child.kill();process.exitCode=1;});
