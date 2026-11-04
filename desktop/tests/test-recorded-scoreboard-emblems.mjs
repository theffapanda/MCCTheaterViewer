import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {resolveRecordedScoreboardEmblem,recordedEmblemPixel,composeRecordedEmblem} from '../web/slice/recorded-scoreboard-emblems.js';
import {NativeScoreboardScreen} from '../web/slice/native-scoreboard-screen.js';
import '../web/native-scoreboard.js';

const colors=[[1,0,0],[0,1,0],[0,0,1]];
// Expected outputs from the installed player_emblem_screen shader: foreground
// G is primary; R is secondary; background B is coverage. Flags are hide
// secondary / invert foreground masks / invert background mask, in that order.
assert.deepEqual(recordedEmblemPixel(1,0,0,colors,0),[1,0,0,1]);
assert.deepEqual(recordedEmblemPixel(1,1,1,colors,0),[0,1,0,1]);
assert.deepEqual(recordedEmblemPixel(1,1,1,colors,1),[1,0,0,1]);
assert.deepEqual(recordedEmblemPixel(0,0,1,colors,0),[0,0,1,1]);
assert.deepEqual(recordedEmblemPixel(0,1,0,colors,2),[1,0,0,1]);
assert.deepEqual(recordedEmblemPixel(0,0,0,colors,4),[0,0,1,1]);
assert.deepEqual(recordedEmblemPixel(0,0,0,colors,0),[0,0,0,0]);
assert.deepEqual(recordedEmblemPixel(.5,0,0,colors,0,.25),[1,0,0,.25],'fade caps coverage rather than multiplying it');

// Two one-pixel cells with different primary/secondary masks exercise atlas
// selection and clamping. The film bytes must win even if a profile is present.
const atlas={file:'test',count:2,width:1,height:1,columns:2,rows:1,palette:colors,
 pixels:Uint8ClampedArray.from([0,255,0,255,255,0,255,255])};
const fields=[0,1,0,0,1,2],state=resolveRecordedScoreboardEmblem(fields,atlas);
assert.equal(state.status,'recorded-emblem');
const rect={x0:0,y0:0,x1:4,y1:4},ui=composeRecordedEmblem(atlas,state,rect);
for(let i=0;i<ui.pixels.length;i+=4)assert.deepEqual([...ui.pixels.subarray(i,i+4)],[1,0,0,1],'no neighboring atlas cell bleed');
for(const invalid of [null,[],[2,0,0,0,1,2],[0,2,0,0,1,2],[0,0,8,0,1,2],[0,0,0,30,1,2],[0,0,0,NaN,1,2]])
 assert.notEqual(resolveRecordedScoreboardEmblem(invalid,atlas).status,'recorded-emblem');
assert.equal(resolveRecordedScoreboardEmblem(fields,null).status,'emblem-source-unavailable');

const canvas=()=>({style:{},setAttribute(){},getContext(){return {createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData(){}};}});
globalThis.document={createElement:canvas};
const screen=new NativeScoreboardScreen({append(){}});screen.emblemAtlas=atlas;
const a=screen.emblem(fields,rect,1).canvas;
assert.equal(screen.emblem([...fields],rect,1).canvas,a,'unchanged film appearance reuses pixels');
const b=screen.emblem([1,0,1,2,1,0],rect,1).canvas;
assert.notEqual(a,b,'appearance changes invalidate the emblem');
assert.equal(screen.emblem(fields,rect,1).canvas,a,'rewinding restores the recorded emblem');
assert.notEqual(screen.emblem(fields,rect,.5).canvas,a,'fade has its own pixels');
assert.equal(screen.emblem(null,rect,1).canvas,undefined,'missing film fields never substitute a profile');
// MCC slot 72: the host's record for the row's player replaces the film emblem; players
// without a record keep the film's appearance.
const mask=v=>({width:1,height:1,alpha:Float32Array.of(v)});
const host={status:'mcc-record',reportModifiedUtc:'2026-10-29T17:21:00Z',record:{colors:[0xffff0000,0xff00ff00,0xff0000ff]},uiMasks:{primarySmall:mask(1),secondarySmall:mask(0),backgroundSmall:mask(0)}};
screen.setMccEmblems(new Map([['player-a',host]]));
const hosted=screen.emblem(fields,rect,1,'player-a');
assert.equal(hosted.status,'mcc-host-record');
assert.ok(hosted.canvas,'a host record draws the GUI emblem');
assert.equal(screen.emblem(fields,rect,1,'player-a').canvas,hosted.canvas,'an unchanged host record reuses pixels');
assert.equal(screen.emblem(fields,rect,1,'player-b').status,'recorded-emblem','players without a record keep the film emblem');
assert.equal(screen.emblem(null,rect,1,'player-a').status,'mcc-host-record','a host record needs no film fields');
delete globalThis.document;

// Exercise cursor sampling rather than just a fixed icon: the scoreboard
// changes on the ordered appearance event and returns to the old fields on seek.
const stats=[0,0,0,10,10,0,0,0,0,0,0,0,0,1];
const replay={rate:{value:60},players:[{identifier:'player',gamertag:'Player',slot:0}],gameVariant:{teamsEnabled:false,roundCount:1},
 tracks:[{playerId:'player',start:[0,0],team:0,appearance:[{key:[0,0],fields,channels:[0,0,0]},{key:[200,2],fields:[1,0,1,2,1,0],channels:[0,0,0]}]}],
 combat:{schema:'halo3-combat-scoreboard/v1',roundStates:[[0,0,2,0]],playerStats:{player:[stats]},teamStats:{}}};
assert.deepEqual(HaloNativeScoreboard.sample(replay,200,1).rows[0].emblemFields,fields);
assert.deepEqual(HaloNativeScoreboard.sample(replay,200,2).rows[0].emblemFields,[1,0,1,2,1,0]);
assert.deepEqual(HaloNativeScoreboard.sample(replay,100).rows[0].emblemFields,fields);

const assets=new URL('../web/slice/assets/',import.meta.url),index=JSON.parse(fs.readFileSync(new URL('recorded-scoreboard-emblems.json',assets)));
const armor=JSON.parse(fs.readFileSync(new URL('armor-customization-index.json',assets)));
for(const hash of Object.keys(armor.maps))assert(index.maps[hash],`Missing recorded scoreboard emblem source for ${hash}`);
for(const route of Object.values(index.maps))assert(index.profiles[route.profile]);
for(const profile of Object.values(index.profiles)){
 assert.equal(profile.count,80);assert.equal(profile.palette.length,30);
 assert.equal(createHash('sha256').update(fs.readFileSync(new URL(profile.file,assets))).digest('hex'),profile.sha256);
 assert.equal(profile.shaderSha256,'ed0a54f6894eb6f623ecdfcf7fb51b77d3c6489c6b24a265c81437ac5fbaaec2','Changed native shader requires a composition review');
}
// Real Cyberdyne film fields for The FFA Panda, contrasted with the unrelated
// MCC report's foreground 12 / background 581 / colors 23,3,3.
const cyber=Object.values(index.maps).find(r=>r.sourceFile==='cyberdyne.map'),profile=index.profiles[cyber.profile];
const recorded=resolveRecordedScoreboardEmblem([10,23,0,27,10,2],profile);
assert.deepEqual([recorded.foreground,recorded.background,recorded.flags],[10,23,0]);
assert.deepEqual(recorded.colors,[profile.palette[27],profile.palette[10],profile.palette[2]]);
console.log('PASS: film selectors, native shader channels/flags/fade, atlas isolation, cursor ordering/rewind, cache changes and installed MCC asset coverage');
