'use strict';
// CHUD message/medal reset on a HUD unit change, and the original-medal icon rule
// (desktop/web/native-kill-feed.js slots, medal-timeline.js hudUnitChanges/shownMedal/sample).
// halo3.dll b209d845: the per-user CHUD update 1802CF7F8 builds its target with 1802CC530 (+8 = the
// user's player unit, player +0x28, else -1); 1802D0674 compares it with the state's +0x68 and on a
// change calls 1802CF628, which clears the five message slots (1802D4E88) and the four medal slots.
// 1802D3F70 adds a medal icon only for CHUD medal-name index < 0x3B under the controller preference
// the reference recorder selects (HostServices.cpp profile[0x1b4] = 1 -> preference 0).
//   node desktop/tests/test-hud-message-reset.cjs [--dll halo3.dll] [--h3ek dir]
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),{execFileSync}=require('node:child_process');
const web=path.resolve(__dirname,'../web');
const context={console};context.window=context;context.globalThis=context;
context.HaloPlayback={beforeOrAt:(key,clock,order=Infinity)=>key[0]<clock||key[0]===clock&&key[1]<=order};
context.HaloNativeHudData={layout:{countDelta:0},strings:{}};
context.HaloMedalData={animation:{scale:[[0,1,1]],rotation:[[0,0]],alpha:[[0,1]]},definitions:{}};
vm.createContext(context);
for(const file of ['medal-timeline.js','native-kill-feed.js'])vm.runInContext(fs.readFileSync(path.join(web,file),'utf8'),context,{filename:file});
const M=context.HaloMedals,K=context.HaloNativeKillFeed;

// HUD unit changes from controlled tracks: first spawn, death (track end), respawn.
const replay={tracks:[
 {playerId:'p',slot:0,datum:'a',start:[4,1],end:[100,7]},
 {playerId:'p',slot:-1,datum:'a',start:[100,7],end:[400,0]},   // the body: not the player's unit
 {playerId:'p',slot:0,datum:'b',start:[400,3],end:[700,2]},
 {playerId:'p',slot:0,datum:'b',start:[700,2],end:[800,1]},    // same unit continues: no change
 {playerId:'p',slot:0,datum:'c',start:[800,1],end:null},       // contiguous new unit: change
 {playerId:'q',slot:0,datum:'z',start:[0,0],end:null}]};
assert.deepEqual(JSON.parse(JSON.stringify(M.hudUnitChanges(replay,'p'))),[[4,1],[100,7],[400,3],[800,1]]);
assert.equal(M.hudUnitChanges(replay,'p'),M.hudUnitChanges(replay,'p'),'memoized per replay and player');
assert.deepEqual(JSON.parse(JSON.stringify(M.hudUnitChanges(replay,null))),[]);

// Message rows: a death clears everything posted up to its tick; later posts show.
const resets=M.hudUnitChanges(replay,'p'),msg=(tick,text)=>({key:[tick,0],text});
const rows=(messages,clock,order=Infinity)=>Array.from(K.slots(messages,clock,order,60,0,resets),r=>r.text);
assert.deepEqual(rows([msg(60,'old')],99),['old'],'shown before the death');
assert.deepEqual(rows([msg(60,'old')],100),[],'the death tick clears it (1802CF628 before the message update)');
assert.deepEqual(rows([msg(60,'old')],100,6),['old'],'not before the track-end key inside the tick');
assert.deepEqual(rows([msg(60,'old'),msg(100,'same tick')],101),[],'a post on the death tick is cleared too');
assert.deepEqual(rows([msg(60,'old'),msg(109,'killed you')],120),['killed you'],'the death notice posted afterwards shows');
assert.deepEqual(rows([msg(350,'while dead')],399),['while dead']);
assert.deepEqual(rows([msg(350,'while dead')],400),[],'respawn (new unit) clears again');
assert.deepEqual(Array.from(K.slots([msg(60,'old')],100,Infinity,60,0),r=>r.text),['old'],'no resets: unchanged behaviour');

// Medal icons: original Halo 3 medals only (CHUD medal-name index < 0x3B).
assert.equal(M.originalMedalLimit,0x3b);
const medal=(clock,spriteIndex,id)=>({id,key:[clock,0],playerId:'p',definition:spriteIndex===undefined?{}:{spriteIndex}});
assert.equal(M.shownMedal(medal(1,58)),true);assert.equal(M.shownMedal(medal(1,59)),false,'headshot');
assert.equal(M.shownMedal(medal(1,60)),false,'assist');assert.equal(M.shownMedal(medal(1,undefined)),true,'no index: not filtered');
let timeline={events:[medal(200,41,'sniper'),medal(200,59,'headshot')]};
assert.deepEqual(Array.from(M.sample(timeline,'p',201),m=>m.id),['sniper'],'the headshot icon takes no slot');
assert.equal(M.sample(timeline,'p',230)[0].position,0,'and pushes no slide');
// Medal slots reset with the HUD unit (1802CF628 clears +0x1F8C + k*0x24).
timeline={events:[medal(90,2,'double')],unitChanges:id=>M.hudUnitChanges(replay,id)};
assert.equal(M.sample(timeline,'p',99).length,1);
assert.equal(M.sample(timeline,'p',100).length,0,'cleared at the death');
assert.equal(M.sample(timeline,'p',100,6).length,1,'before the death key');
timeline={events:[medal(110,2,'after')],unitChanges:id=>M.hudUnitChanges(replay,id)};
assert.equal(M.sample(timeline,'p',150).length,1,'a medal awarded while dead stays until respawn');
assert.equal(M.sample(timeline,'p',400).length,0);

// The rules in the installed halo3.dll (b209d845), when present.
const arg=(n,f)=>{const i=process.argv.indexOf(n);return i>=0?process.argv[i+1]:f;};
const dll=[arg('--dll'),'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection/halo3/halo3.dll'].find(f=>f&&fs.existsSync(f));
const notes=[];
if(dll){
 const b=fs.readFileSync(dll),pe=b.readUInt32LE(0x3c),count=b.readUInt16LE(pe+6),opt=b.readUInt16LE(pe+20),base=Number(b.readBigUInt64LE(pe+24+24));
 const sections=Array.from({length:count},(_,i)=>{const o=pe+24+opt+i*40;return {va:b.readUInt32LE(o+12),size:b.readUInt32LE(o+8),raw:b.readUInt32LE(o+20)};});
 const at=(va,n)=>{const r=va-base,s=sections.find(x=>r>=x.va&&r<x.va+x.size);return s?b.subarray(s.raw+r-s.va,s.raw+r-s.va+n).toString('hex'):null;};
 const expect={0x1802D4019:'837c24403b',0x1802D3FF0:'8a990c020000',0x1802D06E9:'394668',0x1802D0750:'e8d3eeffff',0x1802CC646:'44894608',
  0x1802CF743:'488dbb8c1f0000',0x1802CF75B:'e828570000',0x1802D4E9D:'c60000',0x1802F7FC5:'41b602'};
 const found=Object.fromEntries(Object.keys(expect).map(va=>[va,at(Number(va),expect[va].length/2)]));
 if(Object.entries(expect).every(([va,hex])=>found[va]===hex))notes.push('halo3.dll byte checks match ('+Object.keys(expect).length+' sites)');
 else notes.push('halo3.dll differs from b209d845 at '+Object.keys(expect).filter(va=>found[va]!==expect[va]).map(v=>Number(v).toString(16)).join(', ')+'; byte checks skipped');
}else notes.push('halo3.dll not installed; byte checks skipped');
// medal_headshot_kill is CHUD medal name 59 (first match), so it is past the original 59.
const h3ek=[arg('--h3ek',process.env.H3EK),'G:/SteamLibrary/steamapps/common/H3EK'].find(d=>d&&fs.existsSync(path.join(d,'tool.exe')));
if(h3ek){
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'hud-message-reset-')),out=path.join(work,'globals.xml');
 try{
  execFileSync(path.join(h3ek,'tool.exe'),['export-tag-to-xml',path.join(h3ek,'tags','ui\\chud\\globals.chud_globals_definition'),out],{cwd:h3ek,stdio:'ignore'});
  const xml=fs.readFileSync(out,'latin1'),start=xml.indexOf('<block name="medal names"'),names=[...xml.slice(start,xml.indexOf('</block>',start)).matchAll(/name="medal name" value="([^"]*)"/g)].map(m=>m[1]);
  assert.equal(names.indexOf('medal_headshot_kill'),59);assert.equal(names.indexOf('medal_generic_assist'),60);assert.equal(names.indexOf('medal_sniper_kill'),41);
  notes.push('H3EK medal names: headshot 59, assist 60');
 }finally{fs.rmSync(work,{recursive:true,force:true});}
}else notes.push('H3EK not installed; medal-name order check skipped');
console.log('test-hud-message-reset: PASS (unit-change reset of rows and medals, original-medal icons); '+notes.join('; '));
