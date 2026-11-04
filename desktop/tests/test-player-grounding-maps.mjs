import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';
// Run test-player-grounding.mjs first to stage the tested source dependency closure.
const stage=path.resolve('.local-smoke/player-grounding-test'),T=await import(pathToFileURL(path.join(stage,'three.module.js'))),{playerCollisionWorld,PlaybackGroundingTimeline,playerGroundingProfile}=await import(pathToFileURL(path.join(stage,'playback-grounding.js')));
if(!process.argv[2])throw Error('Usage: node desktop/tests/test-player-grounding-maps.mjs COLLISION_EXPORT_DIR [REPORT_JSON]');
const root=pathToFileURL(path.resolve(process.argv[2])+path.sep),profiles=JSON.parse(fs.readFileSync('desktop/web/slice/assets/player-grounding.json')),report=[];
for(const hash of fs.readdirSync(root)){
 const dir=new URL(hash+'/',root),meta=JSON.parse(fs.readFileSync(new URL('collision.json',dir))),b=fs.readFileSync(new URL('collision-surfaces.bin',dir)),buffer=b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),v=meta.collision.vertexCount,t=meta.collision.triangleCount;
 const collision={positions:new Float32Array(buffer,0,v*3),indices:new Uint32Array(buffer,v*12,t*3)},world=playerCollisionWorld(collision),profile=playerGroundingProfile(profiles,hash),a=new T.Vector3(),c=new T.Vector3(),d=new T.Vector3(),tri=new T.Triangle(),normal=new T.Vector3();
 const counts={sampled:0,grounded:0,failures:[]};
 for(let i=0;i<t&&counts.sampled<300;i+=Math.max(1,Math.floor(t/1600))){a.fromArray(collision.positions,collision.indices[i*3]*3);c.fromArray(collision.positions,collision.indices[i*3+1]*3);d.fromArray(collision.positions,collision.indices[i*3+2]*3);tri.set(a,c,d);tri.getNormal(normal);if(normal.z<=profile.minimumNormalZ||tri.getArea()<.002)continue;
  const p=tri.getMidpoint(new T.Vector3()).toArray(),timeline=new PlaybackGroundingTimeline(0,()=>({position:p,velocity:[0,0,0],profile}),world);counts.sampled++;if(timeline.at(30)===null)counts.grounded++;else counts.failures.push({triangle:i,position:p,normal:normal.toArray()});
 }
 report.push({hash,scenario:meta.scenario,vertices:v,triangles:t,...counts});console.log(JSON.stringify({scenario:meta.scenario,sampled:counts.sampled,grounded:counts.grounded,failures:counts.failures.length}));
}
if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(report,null,2));
console.log('Sampled '+report.reduce((sum,r)=>sum+r.sampled,0)+' walkable surfaces across '+report.length+' maps.');
if(report.length!==27||report.some(r=>r.sampled<20||r.failures.length))throw Error('All-map static support validation failed');

