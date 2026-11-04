// Offline checks for the in-pipeline CHUD pass (web/slice/chud-pass.js), the native screen
// flash pass (damage-response.js screenFlashPass) and the who_am_i score anchor (hud.js).
// GPU behaviour (sRGB target, linear blending, byte-exact round trip) is checked by
// test-chud-pass-gpu.html in a browser.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {CHUD_BLEND_MODES,CHUD_TESSELLATION,decodeBlendWord,chudCellCounts,chudFrame,chudProjectVertex,ChudRecorder,commandVertices,VERTEX_FLOATS,ChudCompositor} from '../web/slice/chud-pass.js';
import {screenFlashPass,screenFlashLayers} from '../web/slice/damage-response.js';
import {scoreMeterPixels} from '../web/slice/score-meter.js';
import {chudDisplayColor} from '../web/slice/chud-simple.mjs';

// 1. Blend table: halo3.dll 180277D38 packed words decode to the states the pass uses.
for(const [mode,entry] of Object.entries(CHUD_BLEND_MODES)){
 const d=decodeBlendWord(entry.packed);
 assert.deepEqual(d.color,entry.color,'colour blend of mode '+mode);
 assert.deepEqual(d.alpha,entry.alpha,'alpha blend of mode '+mode);
 assert.equal(d.writeMask,15,'write mask of mode '+mode);
}
assert.equal(CHUD_BLEND_MODES[3].packed,0x3C98A4C5,'CHUD widgets: mode 3 alpha blend');

// 2. 1409A8350 cell counts: trunc(min(max, max(1, trunc(w + 4) * scale / 20))).
assert.deepEqual(chudCellCounts(136,23,1,1),[7,1]);
assert.deepEqual(chudCellCounts(512,256,.5,.5),[12,6]);
assert.deepEqual(chudCellCounts(2560,1440,1,1),[12,8],'clamped to 12 x 8');
assert.deepEqual(chudCellCounts(8,8,.25,.25),[1,1],'at least one cell');
assert.deepEqual(chudCellCounts(140,27,1,1,{extended:true}),[7,1],'pre-extended quads add no border');
assert.equal(CHUD_TESSELLATION.maxCells,96);

// 3. The VS port equals hud-projection.js (verified against retained MCC GPU vertices).
const root={};vm.runInNewContext(fs.readFileSync(new URL('../web/hud-projection.js',import.meta.url),'utf8'),{window:root});
for(const [W,H] of [[1920,1080],[2560,1440],[5120,1440],[1280,720]]){
 const frame=chudFrame(W,H);
 for(const [x,y] of [[0,0],[640,360],[1280,720],[55,661],[1280,0],[-64,-64],[1344,784]]){
  const [px,py]=chudProjectVertex(x,y,frame),q=root.HaloHudProjection.project(x,y,W,H);
  assert.ok(Math.abs(px-q.x)<1e-9&&Math.abs(py-q.y)<1e-9,`projection ${x},${y} at ${W}x${H}`);
 }
}
// Depth term (VS: dir * (1 + depth * cb0[10].w)) equals hud-projection.js's screen-space form
// k (z - .95) / (k z - .95) about the CHUD centre.
for(const depth of [-300,120,500]){
 const W=1920,H=1080,f=chudFrame(W,H),k=1+depth*.00014681072207167745,cx=f.marginX+f.halfX,cy=f.marginY+f.halfY;
 for(const [x,y] of [[100,360],[640,100],[1200,700]]){
  const q=root.HaloHudProjection.project(x,y,W,H),s=k*(q.nativeDepth-.95)/Math.max(k*q.nativeDepth-.95,1e-5),[px,py]=chudProjectVertex(x,y,f,depth);
  assert.ok(Math.abs(px-(cx+(q.x-cx)*s))<1e-6&&Math.abs(py-(cy+(q.y-cy)*s))<1e-6,`depth ${depth} at ${x},${y}`);
 }
}

// 4. Recorder: Canvas2D subset semantics.
{
 const r=new ChudRecorder(),img={width:64,height:32};
 r.save();r.translate(100,50);r.scale(2,2);r.globalAlpha=.5;r.drawImage(img,10,20);r.restore();
 r.drawImage(img,0,0,32,16);r.drawImage(img,8,8,16,8,200,200,48,24);
 const [a,b,c]=r.commands;
 assert.deepEqual([a.dx,a.dy,a.dw,a.dh,a.sw,a.sh],[10,20,64,32,64,32]);assert.deepEqual(a.matrix,[2,0,0,2,100,50]);assert.equal(a.alpha,.5);
 assert.deepEqual(b.matrix,[1,0,0,1,0,0]);assert.equal(b.alpha,1);assert.deepEqual([b.dw,b.dh],[32,16]);
 assert.deepEqual([c.sx,c.sy,c.sw,c.sh,c.dx,c.dy,c.dw,c.dh],[8,8,16,8,200,200,48,24]);
 assert.equal(a.primitive,'widget');
 r.chudPrimitive='glyph';r.drawImage(img,0,0);assert.equal(r.commands.at(-1).primitive,'glyph');r.chudPrimitive=null;
 r.beginLayer({depth:250});r.drawImage(img,0,0);r.endLayer();r.drawImage(img,0,0);
 assert.equal(r.commands.at(-2).depth,250);assert.equal(r.commands.at(-1).depth,0);
 const s=new ChudRecorder({mode:'screen'});s.drawImage(img,0,0);assert.equal(s.commands[0].primitive,'ui');
 r.globalAlpha=0;const n=r.commands.length;r.drawImage(img,0,0);assert.equal(r.commands.length,n,'zero alpha records nothing');
}

// 5. Vertices: 2-texel border, uv rect, single-cell glyphs, clip coordinates.
{
 const r=new ChudRecorder(),img={width:100,height:50};
 r.drawImage(img,10,10,40,20,300,200,80,40); // scale 2: extension = 4 virtual units, uv = 2 texels
 const v=commandVertices(r.commands[0]),cells=v.length/VERTEX_FLOATS/6;
 assert.deepEqual(chudCellCounts(40,20,2,2),[4,2]);assert.equal(cells,8);
 assert.deepEqual(v.slice(0,4),[296,196,8/100,8/50],'first vertex: extended corner and uv');
 const xs=[],us=[];for(let i=0;i<v.length;i+=VERTEX_FLOATS){xs.push(v[i]);us.push(v[i+2]);}
 assert.equal(Math.max(...xs),384);assert.equal(Math.max(...us),52/100);
 r.chudPrimitive='glyph';r.drawImage(img,0,0,10,10,0,0,10,10);
 const g=commandVertices(r.commands[1]);assert.equal(g.length/VERTEX_FLOATS,6);assert.deepEqual(g.slice(0,4),[0,0,0,0]);
 // Meter fill: the clip rect maps to [0,1] in its own frame.
 const m=new ChudRecorder();m.translate(640,0);m.beginPath();m.rect(-50,0,50,10);m.clip();m.chudPrimitive='glyph';m.drawImage(img,0,0,100,10,-50,0,100,10);
 const mv=commandVertices(m.commands[0]);
 assert.deepEqual([mv[4],mv[5]],[0,0]);assert.deepEqual([mv[VERTEX_FLOATS+4],mv[VERTEX_FLOATS+5]],[2,0],'right edge is outside the clip');
 // Mirrored copies (negative scale) keep positive cell counts.
 const k=new ChudRecorder();k.translate(1280,0);k.scale(-1,1);k.drawImage(img,0,0,40,20,0,0,40,20);
 assert.equal(commandVertices(k.commands[0]).length/VERTEX_FLOATS/6,2);
}

// 6. Screen flash: MCC 1801B34BC type -> blend mode, colour x intensity, byte truncation.
{
 const flash=(type,intensity,color=[.8,.5,.25,1])=>screenFlashPass({type,intensity,color});
 const byte=v=>Math.trunc(Math.min(1,Math.max(0,v))*255)/255;
 assert.deepEqual(flash(0,.5),{drawn:true,reason:null,blendMode:1,color:[.25,.125,.5,.4].map(byte),type:0,response:undefined});
 assert.equal(flash(1,.5).blendMode,2);assert.deepEqual(flash(1,.5).color,[.75,.625,1,.9].map(byte));
 assert.equal(flash(2,.5).blendMode,3);assert.deepEqual(flash(2,.5).color,[.5,.25,1,.4].map(byte));
 assert.equal(flash(3,.5).blendMode,4,'double multiply is drawn (mode 4)');assert.deepEqual(flash(3,.5).color,flash(1,.5).color);
 assert.equal(flash(4,.5).blendMode,6);
 assert.equal(flash(5,.5).blendMode,7);assert.equal(flash(5,.5).color[3],byte(.8*.25));
 assert.equal(flash(6,.25).blendMode,10);assert.equal(flash(6,.25).color[3],byte(.8*.75));
 assert.equal(flash(0,0).drawn,false,'alpha byte 0 draws nothing');
 assert.equal(flash(7,1).drawn,false);
 for(const mode of [1,2,3,4,6,7,10])assert.ok(CHUD_BLEND_MODES[mode],'flash mode '+mode+' is in the blend table');
 // Without the pass, the CSS layers are unchanged (pass inactive in Node: no hook seen).
 const css=screenFlashLayers({type:0,intensity:.5,color:[1,1,1,1]});assert.equal(css.layers.length,1);assert.equal(css.layers[0].blend,'plus-lighter');
}

// 7. Compositor bookkeeping: inactive until the hook runs; no-op without visible layers.
{
 const c=new ChudCompositor();assert.equal(c.active({}),false);
 const s=c.compose(null);assert.equal(s.drawn,false);assert.equal(c.hookSeen,true);assert.equal(c.active({}),true);
 assert.equal(c.active({HaloPrototype:{chudPass:false}}),false,'HaloPrototype.chudPass=false opts out');
 c.setLayer('x',{visible:true,kind:'quads',recorder:{commands:[{}]}});
 const failed=c.compose({getContext:()=>({})});assert.equal(failed.drawn,false);assert.match(c.failed,/WebGL2/);assert.equal(c.active({}),false,'a failure disables the pass');
}

// 8. who_am_i: anchor 29 = friendly row by default; HaloPrototype.whoAmILeadingRow keeps the leader row.
{
 const source=fs.readFileSync(new URL('../web/slice/hud.js',import.meta.url),'utf8');
 const method=source.slice(source.indexOf(' drawScores(board,track){'),source.indexOf(' // spartan.chud_definition gun_game_info'));
 const layout=JSON.parse(fs.readFileSync(new URL('../web/slice/assets/native-scoreboard.json',import.meta.url),'utf8').replace(/^﻿/,''));
 const fakeDocument={createElement:()=>({getContext:()=>({createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData(){},drawImage(){},fillRect(){}})})};
 const run=prototype=>{
  const win={HaloPrototype:prototype};
  const drawScores=new Function('scoreMeterPixels','chudDisplayColor','document','window','return function'+method.trim().slice('drawScores'.length))(scoreMeterPixels,chudDisplayColor,fakeDocument,win);
  const draws=[],arrow={width:22,height:38};
  const self={scorePixels:{width:256,height:256,data:new Uint8ClampedArray(256*256*4)},scoreLayout:layout,scoreCache:new Map(),scoreArrow:arrow,scoreHighlight:'rgb(0,0,0)',
   possessionSprites:null,nativeText:{measure:s=>String(s).length*9.5,placed(){}},ctx:{save(){},restore(){},drawImage(src,...a){draws.push({src,a});},set fillStyle(v){}}};
  const board={available:true,teams:[{team:0,score:5},{team:1,score:9}],players:[],scoreLimit:50,engineType:2,gameMode:null};
  drawScores.call(self,board,{team:0,playerId:1});
  const marker=layout.widgets.posession_markers.bitmaps.find(b=>b.fields['artist name']==='who_am_i').placement;
  const [dx,dy]=marker['origin offset'].split(',').map(Number),[ox,oy]=marker['widget origin'].split(',').map(Number),scale=+marker['widget scale'].split(',')[0];
  const call=draws.find(d=>d.src===arrow);
  return {state:self.whoAmIState,x:call.a[0],y:call.a[1],expect:bottom=>bottom+dy-(oy+1)*arrow.height*scale/2,expectX:1280+dx-Math.trunc(9.5)-(ox+1)*arrow.width*scale/2};
 };
 // Own team 0 trails 5-9: it sits on the bottom row (720), the leader on 720-26.
 const native=run(undefined);
 assert.equal(native.state.placement,'friendly-row (anchor 29)');assert.equal(native.state.row,1);
 assert.equal(native.y,native.expect(720));assert.equal(native.x,native.expectX,'x = 1280 - truncated widest score');
 const leading=run({whoAmILeadingRow:true});
 assert.equal(leading.state.row,0);assert.equal(leading.y,leading.expect(720-layout.spacing));
}
// 9. CHUD input 7 (user +0x2824): held pre-damage shield, 1802D07A2..1802D08B5.
{
 const source=fs.readFileSync(new URL('../web/slice/hud.js',import.meta.url),'utf8');
 const body=source.slice(source.indexOf('export function shieldRecentHoldAt'),source.indexOf('export function shieldRecentMeterAlpha'));
 const shieldRecentHoldAt=new Function(body.replace('export function','function')+'\nreturn shieldRecentHoldAt;')();
 const v=(t,s)=>({key:[t,0],shield:{value:s}});
 const track={vitality:[v(0,1),v(100,.6),v(110,.3),v(200,1),v(300,.5),v(350,.4),v(400,.9),v(450,.8)]};
 const at=t=>shieldRecentHoldAt(track,t,Infinity,60);
 assert.equal(at(99).previous,1);assert.equal(at(99).holding,false);
 assert.deepEqual([at(100).previous,at(100).current,at(100).holdStartTick,at(100).holdTicks],[1,.6,100,30],'a hit holds the pre-damage level');
 assert.equal(at(110).previous,1,'a second hit inside the hold keeps the level and the clock');
 assert.equal(at(129).previous,1);assert.equal(at(130).previous,.3,'released 0.5 s after the hold started');
 assert.equal(at(200).previous,1,'regeneration follows the shield');
 assert.equal(at(300).holdStartTick,300,'after a regeneration (C = -1) the hold starts on the hit tick');assert.equal(at(329).previous,1);assert.equal(at(330).previous,.5);
 // After a released hold with no regeneration (C = 0) the clock is the previous update (T = now each tick).
 assert.equal(at(350).holdStartTick,349);assert.equal(at(378).previous,.5);assert.equal(at(379).previous,.4);
 // A regeneration in between sets C = -1 again: the next hold starts on its hit tick.
 assert.equal(at(450).holdStartTick,450);assert.equal(at(479).previous,.9);assert.equal(at(480).previous,.8);
 assert.equal(shieldRecentHoldAt({vitality:[]},10,Infinity,60),null);
}
console.log('chud pass: ok');
