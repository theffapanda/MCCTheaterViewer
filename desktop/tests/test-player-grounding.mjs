import fs from 'node:fs';import path from 'node:path';import zlib from 'node:zlib';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';
const root=process.cwd(),packaged=process.argv.includes('--packaged'),stage=path.join(root,'.local-smoke/player-grounding-test'+(packaged?'-packaged':''));
fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'package.json'),'{"type":"module"}');
const archive=createRequire(import.meta.url)('../tools/asset-archive.cjs').openArchive('desktop/generated/assets.zip');
const read=n=>!packaged&&fs.existsSync('desktop/web/'+n)?fs.readFileSync('desktop/web/'+n):archive.read(n);
let profiles,cameras,preview,footsteps;
try{const queue=['playback-grounding.js'],seen=new Set();while(queue.length){const n=queue.pop();if(seen.has(n))continue;seen.add(n);const s=read('slice/'+n).toString();fs.writeFileSync(path.join(stage,n),s);for(const m of s.matchAll(/(?:\bfrom\s*|\bimport\s*)['"]\.\/([^'"]+)['"]/g))queue.push(m[1]);}
 profiles=JSON.parse(read('slice/assets/player-grounding.json'));cameras=JSON.parse(read('slice/assets/biped-camera.json'));preview=read('slice/preview.js').toString();footsteps=read('slice/native-footstep-scene.js').toString();
}finally{archive.close();}
const load=n=>import(pathToFileURL(path.join(stage,n)).href),T=await load('three.module.js'),{PlaybackGroundingTimeline,playerCollisionWorld,playerGroundingProfile}=await load('playback-grounding.js');
function ramp(slope){return playerCollisionWorld({positions:new Float32Array([-100,-100,-100*slope,100,-100,100*slope,100,100,100*slope,-100,100,-100*slope]),indices:new Uint32Array([0,1,2,0,2,3])});}
const flat=ramp(0),script=t=>t<12?{position:[t*.03,0,0],velocity:[1.8,0,0]}:t<21?{position:[t*.03,0,.065],velocity:[1.8,0,0]}:t<35?{position:[t*.03,0,0],velocity:[1.8,0,0]}:t<70?{position:[t*.03,0,.5],velocity:[1.8,0,-.5]}:t<85?{position:[t*.03,0,0],velocity:[1.8,0,0]}:t<100?{position:[t*.03,0,.15],velocity:[1.8,0,2]}:{position:[t*.03,0,0],velocity:[1.8,0,0]};
const make=()=>new PlaybackGroundingTimeline(0,script,flat),timeline=make(),answers=[];
for(let t=0;t<=120;t++)answers[t]=timeline.at(t);
for(let t=0;t<35;t++)assert.equal(answers[t],null,'short floor gap must not interrupt stepping');
assert.equal(answers[44],null,'native 11-tick ordinary fall delay');assert.ok(answers[45],'persistent unsupported motion becomes airborne');
assert.equal(answers[70],null,'supported landing resumes ground locomotion');assert.ok(answers[85],'upward launch bypasses ordinary fall delay');
assert.equal(answers[100],null);
for(const t of [120,0,20,86,45,70,85.5,35,12])assert.deepEqual(make().at(t),timeline.at(t),'cold/backward/fractional seek '+t);
const escaped=timeline.at(90);escaped.phase=-100;assert.notEqual(timeline.at(90).phase,-100,'caller cannot corrupt history');
assert.equal(new PlaybackGroundingTimeline(200,t=>script(t-200),flat).at(200),null,'new life does not inherit airborne state');
// Symmetric, walkable downhill/uphill paths must remain grounded with a large
// vertical component. This catches the old unconditional vz < -1.5 rule.
for(const slope of [-.75,.75]){const ground=ramp(slope),run=new PlaybackGroundingTimeline(0,t=>({position:[t*.04,0,t*.04*slope],velocity:[2.4,0,2.4*slope]}),ground);for(let t=0;t<120;t++)assert.equal(run.at(t),null,'slope '+slope);}
const steep=ramp(2),slide=new PlaybackGroundingTimeline(0,t=>({position:[t*.04,0,t*.08],velocity:[2.4,0,4.8]}),steep);assert.ok(slide.at(30),'non-walkable slope cannot become support');
assert.equal(profiles.schema,'halo3-player-grounding/v1');assert.equal(Object.keys(profiles.maps).length,Object.keys(cameras.maps).length);
let representations=0;for(const [hash,map]of Object.entries(cameras.maps)){assert.equal(profiles.maps[hash]?.scenario,map.scenario);for(const [name,rep]of Object.entries(map.representations)){if(name==='monitor')continue;const p=profiles.maps[hash].representations[name];assert.equal(p?.tagIndex,rep.tagIndex,'map/tag profile '+hash+'/'+name);assert.ok(p.radius>0&&p.minimumNormalZ>0&&p.minimumNormalZ<1&&p.jumpVelocity>0);representations++;}}
for(const hash of Object.keys(profiles.maps))for(const elite of [false,true]){const profile=playerGroundingProfile(profiles,hash,elite),run=new PlaybackGroundingTimeline(0,t=>({position:[t*.04,0,-t*.03],velocity:[2.4,0,-1.8],profile}),ramp(-.75));assert.equal(run.at(90),null,'authored profile downhill '+hash);}
// Integration guards: one decision reaches both species, historical poses,
// locomotion/facing and footsteps. Existing low-level gate remains for callers
// that do not supply a shared history.
assert.ok(!preview.includes('playbackAirborne(')&&!preview.includes('nativeAirborneGate('));
assert.ok(preview.includes('airborne:bodyAirborne(track,t)'));assert.ok(preview.includes('airborneState:bodyAirborne'));
assert.ok(footsteps.includes('sharedAirborneState:!!this.airborneState'));
// Real films, actual authored collision triangles, independently observed DLL
// motor programs. Native hit/contact outputs are not inputs to this test.
const fixture=JSON.parse(zlib.gunzipSync(fs.readFileSync('desktop/tests/fixtures/player-grounding-reference.json.gz')));
assert.equal(fixture.schema,'player-grounding-reference/v1');
const unpack=(s,Type)=>{const b=Buffer.from(s,'base64');return new Type(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));},reference=[];
for(const recording of fixture.recordings){
 const world=playerCollisionWorld({positions:unpack(recording.geometry.positions,Float32Array),indices:unpack(recording.geometry.indices,Uint32Array)}),timelines=new Map();
 const make=track=>new PlaybackGroundingTimeline(track.begin,t=>{const input=track.inputs[t-track.begin];return input?{...input,profile:playerGroundingProfile(profiles,recording.mapHash)}:null;},world,{rate:recording.rate});
 for(const track of recording.tracks)timelines.set(track.id,make(track));
 let oldErrors=0,newErrors=0,oldFalseAirborne=0,newFalseAirborne=0;
 for(const row of recording.samples){const actual=!!timelines.get(row.trackId).at(row.clock);oldErrors+=Number(row.oldAirborne!==row.nativeAirborne);newErrors+=Number(actual!==row.nativeAirborne);oldFalseAirborne+=Number(row.oldAirborne&&!row.nativeAirborne);newFalseAirborne+=Number(actual&&!row.nativeAirborne);
  if(recording.label==='445D'&&(row.trackId===5&&row.clock>=58&&row.clock<=66||row.trackId===1&&row.clock>=620&&row.clock<=628)){assert.equal(row.nativeAirborne,false);assert.equal(actual,false,'captured Edge sliding episode '+row.clock);}
 }
 assert.ok(newErrors<oldErrors,recording.label+' must improve overall DLL agreement');assert.ok(newFalseAirborne<oldFalseAirborne,recording.label+' must reduce false midair poses');
 for(const row of recording.samples.filter((_,i)=>i%211===0).reverse()){const track=recording.tracks.find(t=>t.id===row.trackId);assert.deepEqual(make(track).at(row.clock),timelines.get(row.trackId).at(row.clock),'reference cold seek');}
 reference.push({map:recording.label,samples:recording.samples.length,oldErrors,newErrors,oldFalseAirborne,newFalseAirborne});
}
console.log(`Player grounding: seeks, life boundaries, transient gaps, jumps, landings, slopes and ${Object.keys(profiles.maps).length} maps / ${representations} representations pass. Reference: ${JSON.stringify(reference)}`);
