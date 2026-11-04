'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {openArchive}=require('../tools/asset-archive.cjs');
const N=require('../web/halo3-player-navpoints.js'),R=require('../web/player-navpoint-renderer.js');
const F=require('../web/player-navpoint-font.js'),P=require('../web/player-navpoint-projection.js');
const archive=openArchive(require('node:path').join(__dirname,'../generated/assets.zip'));
const context={window:{}};
try{
 vm.runInNewContext(archive.read('native-hud-data.js').toString(),context);
 vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../web/native-kill-feed.js'),'utf8'),context);
 vm.runInNewContext(archive.read('roster.js').toString(),context);
 vm.runInNewContext(archive.read('hud-projection.js').toString(),context);
}finally{archive.close();}
const skin={minimumDistanceScale:1,maximumDistanceScale:1.75,colors:Array.from({length:28},(_,i)=>i)};
const replay={roster:[
 {slot:1,identifier:'alice',gamertag:'Alice',serviceTag:'A01',clock:0,order:0},
 {slot:2,identifier:'enemy',gamertag:'Enemy',serviceTag:'E01',clock:0,order:1},
 {slot:1,identifier:'bob',gamertag:'Bob',serviceTag:'B02',clock:100,order:1}
]};
const roster=context.HaloRoster.forReplay(replay);
const entry={slot:1,playerId:'alice',range:15,screen:[.5,.5],onScreen:true,enemy:false,dead:false};
const frame={selectedPlayerId:'viewer',targetPlayerId:'alice',entries:[entry]};
let labels=R.runtimeLabels(frame,roster,[50,Infinity],skin);
assert.equal(labels[0].text,'Alice-A01');
assert.equal(labels[0].scale,Math.fround(20/15),'Native distance is not converted to metres');
assert.equal(R.runtimeLabels(frame,roster,[100,1],skin).length,0,'Reused slot must not label the old actor as Bob');
assert.equal(R.runtimeLabels(frame,roster,[100,0],skin)[0].text,'Alice-A01');
assert.equal(R.runtimeLabels({...frame,targetPlayerId:null},roster,[50,0],skin)[0].text,'A01');
assert.equal(R.runtimeLabels({...frame,entries:[{...entry,enemy:true}]},roster,[50,0],skin)[0].text,'Alice');
assert.equal(R.runtimeLabels({...frame,targetPlayerId:null,entries:[{...entry,enemy:true}]},roster,[50,0],skin).length,0);
assert.equal(R.runtimeLabels({...frame,entries:[{...entry,onScreen:false}]},roster,[50,0],skin).length,0);
assert.equal(R.runtimeLabels({...frame,selectedPlayerId:'alice'},roster,[50,0],skin).length,0);
// Exercise camera aim through target selection and the actual label renderer.
const aim={origin:[0,0,0],forward:[1,0,0]},candidate={id:'alice',center:[15,0,0],radius:.45};
const labelAt=(forward,enemy=false,blocked=()=>false)=>R.runtimeLabels({...frame,
 targetPlayerId:N.selectNameTarget({...aim,forward,candidates:[candidate],blocked})?.id??null,
 entries:[{...entry,enemy}]},roster,[50,0],skin);
assert.equal(labelAt([1,0,0])[0].text,'Alice-A01');
assert.equal(labelAt([0,1,0])[0].text,'A01','Looking away retains only the ally tag');
assert.equal(labelAt([1,0,0],true)[0].text,'Alice');
assert.equal(labelAt([0,1,0],true).length,0,'Enemy names disappear when looking away');
assert.equal(labelAt([1,0,0],false,()=>true)[0].text,'A01','Occluded allies retain their tags');
assert.equal(labelAt([1,0,0],true,()=>true).length,0,'Occluded enemies do not reveal names');
const atAngle=degrees=>[Math.cos(degrees*Math.PI/180),Math.sin(degrees*Math.PI/180),0];
assert.equal(labelAt(atAngle(4))[0].text,'Alice-A01','Body sphere overlaps the near-aim cone');
assert.equal(labelAt(atAngle(8))[0].text,'A01','Off-aim body is outside the cone');
assert.equal(N.selectNameTarget({...aim,candidates:[{...candidate,center:[-15,0,0]}]}),null);
assert.equal(N.selectNameTarget({...aim,candidates:[{...candidate,center:[41,0,0]}]}),null);
assert.equal(N.selectNameTarget({...aim,candidates:[{...candidate,dead:true}]}),null);
assert.equal(N.selectNameTarget({...aim,candidates:[candidate,{...candidate,id:'closer',center:[10,0,0]}]}).id,'closer');
assert.equal(N.selectNameTarget({...aim,candidates:[candidate,{...candidate,id:'closer',center:[10,0,0]}],blocked:center=>center[0]===10}).id,'alice');
for(const [distance,expected] of [[0,1.75],[10,1.75],[20,1],[40,1]])assert.equal(N.distanceScale(distance,skin),expected);
const D=F;
assert.equal(D.font,'MCC/ConduitITC-Light');
assert.equal(D.pointSize*D.dpi/72,24);
assert.equal(D.provenance.fontSha256,'59939819d1a9133171e8683a598965f84893a4f193e215a150b1821074855601');
assert.equal(D.glyphs[82].advance/D.fontScale,12,'Use MCC R advance, not the H3EK 31/3');
assert.equal(D.glyphs[88].advance/D.fontScale,11);
assert.equal(D.glyphs[82].h/D.fontScale,15,'Visible letter height excludes blank GDI line padding');
assert.equal(D.glyphs[81].h/D.fontScale,18,'Q descender is preserved');
const geometry=R.textGeometry('Alice-A01',D),b=geometry.bounds;
const quads=R.runtimeTextQuads(geometry,640,360,1);
assert.equal(quads.length,9);
const g=D.glyphs[65];
assert.equal(geometry.quads[0].x,g.originX/D.fontScale,'Glyph bearing is added, not subtracted');
assert.equal(quads[0].w,g.w/D.fontScale,'No 75% font shrink');
assert.equal(quads[0].x,640+g.originX/D.fontScale-(b[0]+b[2])/2);
assert.equal(quads[0].y,360+geometry.quads[0].y-b[3],'Bottom of glyph bounds is the anchor');
const doubled=R.runtimeTextQuads(geometry,640,360,2);
assert.equal(doubled[0].x-640,2*(quads[0].x-640));
assert.equal(doubled[0].y-360,2*(quads[0].y-360));
assert.equal(R.textGeometry('   ',D).quads.length,0);
assert.ok(R.textGeometry('A A',D).quads[1].x>R.textGeometry('AA',D).quads[1].x,'Spaces advance without drawing');
assert.equal(R.textGeometry('\u{1f600}',D).missing,1,'Unsupported names use a reported fallback');
const hud=context.window.HaloHudProjection,letter=R.textGeometry('R',D);
const extent=(qs,axis)=>Math.max(...qs.flatMap(q=>q.points.map(p=>p[axis])))-Math.min(...qs.flatMap(q=>q.points.map(p=>p[axis])));
for(const [w,h] of [[1280,720],[1920,1080],[2560,1080],[1024,768]]){
 const projection=P.create(w,h,hud);
 for(const [x,y] of [[.5,.5],[.05,.1],[.95,.9],[0,0],[1,1]]){
  const virtual=projection.unproject(x*w,y*h);assert.ok(virtual,'Inverse converges at viewport edges');
  const screen=projection.project(virtual.x,virtual.y);assert.ok(Math.hypot(screen.x-x*w,screen.y-y*h)<.01,'Head anchor survives the projection round trip');
 }
 const center=projection.quads(letter,w*.5,h*.5,1),edge=projection.quads(letter,w*.08,h*.5,1);
 assert.ok(extent(edge,'y')>extent(center,'y')*1.03,'Edge tags use their own projection rather than the center scale');
 assert.ok(center.every(q=>q.points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y))));
}
const wide=P.create(2560,1080,hud),normal=P.create(1920,1080,hud);
assert.ok(Math.abs(extent(wide.quads(letter,1280,540,1),'x')-extent(normal.quads(letter,960,540,1),'x'))<.03,'Ultrawide keeps physical glyph width at the same height');
const plain=P.create(1280,720,{project:(x,y)=>({x,y})});
assert.equal(extent(plain.quads(letter,640,360,N.distanceScale(10,skin)),'y'),26.25);
assert.equal(extent(plain.quads(letter,640,360,N.distanceScale(20,skin)),'y'),15);
console.log('Player navpoints: MCC font metrics, projected glyphs, aspect ratios, distance bounds, targeting and slot reuse passed.');
