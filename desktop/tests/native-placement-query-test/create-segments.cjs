'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const [directFile,captureFile,worldDirectory,outputFile,...options]=process.argv.slice(2);
if(!outputFile)throw Error('Usage: node create-segments.cjs <direct.json> <packaged-seed.json> <world-directory> <output.json> [--expect-clear] [--construct-control]');
if(options.some(x=>!['--expect-clear','--construct-control'].includes(x)))throw Error('Unknown option');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const d=read(directFile),capture=read(captureFile).followCamera;
if(!capture?.passed)throw Error('Successful captured native seed required');
const create=capture.exchanges.filter(e=>e.action==='native-world-execute').flatMap(e=>e.payload.operations).find(r=>r.op==='create-authored-model');
if(!create)throw Error('Captured model creation missing');
const modelFile=path.join(worldDirectory,'authored-physics',create.tagIndex+'-physics-model.json'),model=read(modelFile);
const clock=d.states[0].clock,origin=capture.anchors.find(a=>a.clock===clock-1)?.sample?.position;
if(!origin)throw Error('Pre-gate character origin is missing');
const assembly=d.replies.find(r=>r.result?.assembly).result.assembly.constraints,bodies=d.states[0].bodies;
const binding=new Map(create.bodies.map(b=>[b.lifetime,b]));
function transform(m,p){return [0,1,2].map(i=>m[12+i]+p[0]*m[i]+p[1]*m[i+4]+p[2]*m[i+8]);}
function center(id){const body=bodies.find(b=>b.lifetime===id),c=model.RigidBodies[binding.get(id).bodyIndex].CenterOfMass;return transform(body.body.transform,[c.I,c.J,c.K]);}
const root=create.bodies.find(b=>b.name===d.rootBody.name)?.lifetime;
if(!root)throw Error('Explicit root body mapping required');
const name=id=>binding.get(id).name,seen=new Set([root]),queue=[root];
const segments=[{name:'object-origin-to-'+name(root)+'-COM',from:origin,to:center(root)}],gaps=[];
while(queue.length){const parent=queue.shift();for(const c of assembly){
 const child=c.bodyA===parent?c.bodyB:c.bodyB===parent?c.bodyA:null;if(!child||seen.has(child))continue;
 seen.add(child);queue.push(child);
 const body=bodies.find(b=>b.lifetime===child),offset=c.bodyA===child?12:28,pivot=transform(body.body.transform,c.frames.slice(offset,offset+3));
 segments.push({name:name(parent)+'-COM-to-'+name(child)+'-pivot',from:center(parent),to:pivot},{name:name(child)+'-pivot-to-COM',from:pivot,to:center(child)});
 const a=transform(bodies.find(b=>b.lifetime===c.bodyA).body.transform,c.frames.slice(12,15));
 const b=transform(bodies.find(b=>b.lifetime===c.bodyB).body.transform,c.frames.slice(28,31));
 gaps.push({bodyA:name(c.bodyA),bodyB:name(c.bodyB),distance:Math.hypot(...a.map((x,i)=>x-b[i]))});
}}
if(seen.size!==create.bodies.length||assembly.length!==create.bodies.length-1)throw Error('A connected constraint tree is required');
if(options.includes('--expect-clear'))for(const s of segments)s.expectedHit=false;
if(options.includes('--construct-control')){
 if(d.mapSha256!=='94e85e24d042453d42dcd015c691d29603e12af6eb78ba5aab1d9c2128b6e8bd')throw Error('Construct control requires the measured Construct map');
 segments.push({name:'positive-upper-support',from:[2.25,-2,11],to:[2.25,-2,9],expectedHit:true},{name:'negative-above-map',from:[2.25,-2,50],to:[2.3,-2,50],expectedHit:false});
}
const result={schema:'halo3-native-placement-segments/v1',mapSha256:d.mapSha256,provenance:{clock,rootBody:d.rootBody,origin,sourceArchive:d.sourceArchive,directSha256:hash(directFile),captureSha256:hash(captureFile),physicsModelSha256:hash(modelFile),baselineHelperSha256:d.helperSha256,initialPivotGaps:gaps},segments};
fs.writeFileSync(outputFile,JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({output:path.resolve(outputFile),segments:segments.length,origin}));
