// Weapon ammo-area CHUD checks (desktop/web/slice/hud.js): the ballistic meter through chud_meter, the
// low-ammo flash (ui\chud\animations\flash_test) and the ammo_area "divider" ("|" between count and
// schematic), against native Cyberdyne 6eef7f40 frames (game ticks 2970-2998) and, when H3EK is
// installed, the authored tags (ui\chud\battle_rifle, assault_rifle, sniper_rifle.chud_definition).
//   node desktop/tests/test-chud-ammo-meter.mjs [--h3ek dir]
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {execFileSync} from 'node:child_process';import {fileURLToPath,pathToFileURL} from 'node:url';import {createRequire} from 'node:module';
const here=path.dirname(fileURLToPath(import.meta.url)),slice=path.join(here,'..','web','slice');
const {chudDisplayChannel,chudSimplePixels}=await import(pathToFileURL(path.join(slice,'chud-simple.mjs')).href);
const {chadTime,chadChannel,ChudWidgetTimer}=await import(pathToFileURL(path.join(slice,'motion-sensor.mjs')).href);
const hud=fs.readFileSync(path.join(slice,'hud.js'),'utf8').replace(/\r\n/g,'\n');
// hud.js imports browser modules: evaluate only its pure exports.
const take=name=>{const start=hud.indexOf('export '+name);assert(start>=0,'hud.js exports '+name);const single=hud.slice(start,hud.indexOf('\n',start));
 if(/^export const /.test(single)||single.trimEnd().endsWith('}'))return single.replace(/^export /,'');const end=hud.indexOf('\n}\n',start);return hud.slice(start,end+2).replace(/^export /,'');};
const source=['const BALLISTIC_METER_RENDER','function ballisticMeterPixels','const LOW_AMMO_FLASH','function lowAmmoFlashing','function lowAmmoFlashAmount'].map(take).join('\n');
const m=new Function('chudDisplayChannel','chadTime','chadChannel',source+'\nreturn {BALLISTIC_METER_RENDER,ballisticMeterPixels,LOW_AMMO_FLASH,lowAmmoFlashing,lowAmmoFlashAmount};')(chudDisplayChannel,chadTime,chadChannel);
const skin={name:'spartan',primaryBackground:[3,28,56],highlight:[93,169,255],flash:[240,37,37]};
const near=(a,b,e=1e-6)=>Math.abs(a-b)<=e;

// chud_meter pc path, one round loaded: texels with round index b <= 1 fill (255*b - loaded < .5), b = 2 is empty.
const atlas={width:3,height:1,data:new Uint8ClampedArray([255,0,0,255, 255,0,1,255, 128,0,2,255])};
const display=rgb=>rgb.map(c=>chudDisplayChannel(c/255));
let px=m.ballisticMeterPixels(atlas,{left:0,top:0,width:3,height:1},1,0,skin);
assert.deepEqual([...px.slice(0,4)],[...display(skin.highlight).map(Math.round),255],'filled round: colour output B (highlight) at alpha x scalar C (1)');
assert.deepEqual([...px.slice(8,11)],display(skin.primaryBackground).map(Math.round),'empty round: colour output C (primary background)');
assert(near(px[11],Math.round(128*.1)),'empty round: alpha x scalar D (.1)');
px=m.ballisticMeterPixels(atlas,{left:0,top:0,width:3,height:1},1,1,skin);
assert.deepEqual([...px.slice(8,12)],[...display(skin.flash).map(Math.round),128],'flash 1: empty round takes colour output D (flash) at alpha x scalar C');
px=m.ballisticMeterPixels(atlas,{left:0,top:0,width:3,height:1},null,0,skin);
assert(px[3]===26&&px[7]===26,'unknown rounds: every round empty');

// flash_test: linear keyframes, loop seesaw over 2 x 800 ms.
const F=m.lowAmmoFlashAmount;
for(const [ms,v] of [[0,0],[400,0],[450,.5],[500,1],[550,1],[600,1],[700,.5],[800,0],[900,.5],[1000,1],[1100,1],[1150,.5],[1200,0],[1600,0]])assert(near(F(ms),v,1e-5),'flash_test at '+ms+' ms = '+v+' (got '+F(ms)+')');
const timer=new ChudWidgetTimer();timer.step(1,0,m.LOW_AMMO_FLASH.periodMs);for(let i=0;i<100;i++)timer.step(1,16.667,m.LOW_AMMO_FLASH.periodMs);
assert(timer.ms<1600,'widget timer wraps over the seesaw cycle');
// Native frames 2970-2992 (native-filmcursor2990-0.5s.mp4, tick-core red minus background): a 6-frame
// rise, a ~6-frame hold and a fall of ~13/frame over 12 frames, i.e. 100 / 100 / 200 ms segments.
const rise=[24.3,51.5,78.2,106.8,134.2,154.1],fall=[152.5,142.3,130.1,118.3,105.5,92.4,78.8];
assert(rise.every((v,i)=>i===0||v>rise[i-1])&&fall.every((v,i)=>i===0||v<fall[i-1]),'native rise/fall are monotonic');
assert(near((rise.at(-1)-rise[0])/(rise.length-1),27,3)&&near((fall[0]-fall.at(-1))/(fall.length-1),12.3,2),'native slopes: rise ~2x the fall per frame (100 vs 200 ms segments)');

// Trigger: rounds loaded <= the chdt's low ammo loaded threshold (BR 8) and no reload in progress
// (1802CD8E8; test-chud-low-ammo-threshold.cjs covers the rule and every weapon's threshold).
const br=8; // ui\chud\battle_rifle "low ammo loaded threshold"; hud.js CHUD_LOW_AMMO_LOADED_THRESHOLDS is checked against H3EK there.
assert(m.lowAmmoFlashing({loaded:0,reserve:72,reloading:false},false,br),'empty magazine flashes');
assert(!m.lowAmmoFlashing({loaded:0,reserve:72,reloading:true},false,br),'reload in progress clears the flash (native tick 2992)');
assert(!m.lowAmmoFlashing({loaded:0,reserve:72},false,br),'unknown reload state: no flash');
assert(m.lowAmmoFlashing({loaded:8,reserve:72,reloading:false},false,br)&&!m.lowAmmoFlashing({loaded:9,reserve:72,reloading:false},false,br),'BR flashes from 8 rounds loaded');
assert(!m.lowAmmoFlashing({loaded:0,reserve:72,reloading:false},true,br),'inspection: no flash');
assert(!m.lowAmmoFlashing({loaded:0,reserve:72,reloading:false,mode:'battery'},false,br),'battery meters: no ballistic flash');

// hud.js wiring.
assert(hud.includes("const dividerKey=groupKey+'/divider',divider=bitmap(dividerKey)||this.layout.widgets[dividerKey];"),'divider widget drawn per ammo area');
assert(hud.includes('this.ammoMeter(ammoKey,ax,ay,loaded??null,bitmap(ammoKey),flash,chudSkin)'),'meter gets the flash amount and skin');
assert(hud.includes('weaponMeter=ammoArea(config,ammo,true,lowAmmoFlash.amount)??weaponMeter;'),'primary ammo area flashes');

// Divider bitmap (multiplayer-intro.json "divider": ui\chud\bitmaps\divider) through chud_simple A = highlight.
// Runtime data is not in git (it ships in assets.zip): the loose copy when present, else the archive's.
const introFile=path.join(slice,'assets','multiplayer-intro.json');
const intro=fs.existsSync(introFile)?JSON.parse(fs.readFileSync(introFile,'utf8')):(()=>{
 const archive=createRequire(import.meta.url)('../tools/asset-archive.cjs').openArchive(path.join(here,'..','generated','assets.zip'));
 try{return JSON.parse(archive.read('slice/assets/multiplayer-intro.json').toString('utf8').replace(/^﻿/,''));}finally{archive.close();}})();
assert.equal(intro.bitmaps.divider?.tag,'ui\\chud\\bitmaps\\divider');assert.equal(intro.bitmaps.divider.width,2);assert.equal(intro.bitmaps.divider.height,24);
const texel=chudSimplePixels(new Uint8ClampedArray([255,255,255,128]),{primary:skin.highlight,secondary:[0,0,0],highlight:[0,0,0]});
assert.deepEqual([...texel],[...display(skin.highlight).map(Math.round),128],'divider texel: highlight at half coverage');
const layout=JSON.parse(fs.readFileSync(path.join(slice,'assets','hud-layout.json'),'utf8'));
for(const w of ['battle-rifle','assault-rifle','sniper-rifle']){const d=layout.widgets[w+'/ammo_area/divider'];assert(d&&d['widget origin']==='-1,-1'&&d['origin offset']==='-126,7'&&d.bitmap==='ui\\chud\\bitmaps\\divider,bitm','layout '+w+' divider placement');}

// Authored tags.
const arg=(n,f)=>{const i=process.argv.indexOf(n);return i>=0?process.argv[i+1]:f;};
const h3ek=[arg('--h3ek',process.env.H3EK),'G:/SteamLibrary/steamapps/common/H3EK','C:/Program Files (x86)/Steam/steamapps/common/H3EK'].find(d=>d&&fs.existsSync(path.join(d,'tool.exe')));
if(!h3ek){console.log('CHUD ammo meter: formulas and wiring checked; H3EK not installed, tag check skipped.');process.exit(0);}
const work=fs.mkdtempSync(path.join(os.tmpdir(),'chud-ammo-'));
function parse(tag){
 const out=path.join(work,path.basename(tag)+'.xml');execFileSync(path.join(h3ek,'tool.exe'),['export-tag-to-xml',path.join(h3ek,'tags',tag),out],{cwd:h3ek,stdio:'ignore'});
 const root={children:[]},stack=[root];
 for(const t of fs.readFileSync(out,'latin1').matchAll(/<(\/?)(block|element|field)([^>]*?)(\/?)>/g)){
  if(t[1]){stack.pop();continue;}const attrs={};for(const a of t[3].matchAll(/(\w[\w ]*?)="([^"]*)"/g))attrs[a[1].trim()]=a[2];
  const node={tag:t[2],attrs,children:[]};stack.at(-1).children.push(node);if(!t[4])stack.push(node);
 }
 return root;
}
const block=(n,name)=>n.children.find(c=>c.tag==='block'&&c.attrs.name===name),el=(b,name)=>b?.children.find(c=>c.attrs.name===name);
const fields=n=>Object.fromEntries(n.children.filter(c=>c.tag==='field').map(c=>[c.attrs.name,c.attrs.value]));
const stateWords=w=>{const s=block(w,'state data')?.children[0];return s?Object.entries(fields(s)).filter(([,v])=>v!=='0'):[];};
const animation=(w,slot)=>{const a=block(w,'animation data')?.children[0];if(!a)return null;const c=a.children,i=c.findIndex(f=>f.attrs.name===slot);return c[i+3]?.attrs.value;};
for(const weapon of ['battle_rifle','assault_rifle','sniper_rifle']){
 const tag=parse('ui\\chud\\'+weapon+'.chud_definition'),ammo=el(block(tag,'widget collections'),'ammo_area');assert(ammo,weapon+' ammo_area');
 const meter=el(block(ammo,'bitmap widgets'),'meter'),divider=el(block(ammo,'bitmap widgets'),'divider');
 const r=fields(block(meter,'render data').children[0]);
 assert.deepEqual([r['shader type'],r['external input A'],r['custom color A'],r['custom scalar A'],r['custom scalar B']],['meter','weapon ammo loaded','0','1','0.1'],weapon+' meter shader inputs');
 assert.deepEqual(['A','B','C','D'].map(k=>r['color output '+k]),['custom color A','highlight','primary background','flash'],weapon+' meter colour outputs');
 assert.deepEqual(['A','B','C','D'].map(k=>r['scalar output '+k]),['external input A','flash animation','custom scalar A','custom scalar B'],weapon+' meter scalar outputs');
 // The sniper rifle's meter also carries hidden state "zoomed": hud.js hides it while zoomed (CHUD_WEAPON_ZOOM_STATES, test-chud-weapon-zoom-hidden.cjs).
 assert.deepEqual(stateWords(meter).filter(([k])=>k!=='unit zoom state'&&k!=='hidden state'),[['weapon flash','1']],weapon+' meter flashes on "ammo loaded low" only');
 assert.equal(animation(meter,'flashing'),'ui\\chud\\animations\\flash_test,chad',weapon+' meter flashing animation');
 assert.equal(fields(meter).bitmap,'ui\\chud\\bitmaps\\ballistic_meters,bitm',weapon+' meter bitmap');
 const d=fields(divider),dr=fields(block(divider,'render data').children[0]),dp=fields(block(divider,'placement data').children[0]);
 assert.equal(d.bitmap,'ui\\chud\\bitmaps\\divider,bitm',weapon+' divider bitmap');
 assert.deepEqual([dr['shader type'],dr['color output A'],dr['color output B'],dr['color output C'],dr['custom color A']],['simple','highlight','custom color A','custom color A','0'],weapon+' divider chud_simple outputs');
 assert.deepEqual(stateWords(divider),[],weapon+' divider has no state condition');
 assert.deepEqual([dp['anchor type'],dp['widget origin'],dp['origin offset'],dp['widget scale']],['parent','-1,-1','-126,7','0,0'],weapon+' divider placement');
}
const chad=parse('ui\\chud\\animations\\flash_test.chud_animation_definition'),cf=fields(chad);
assert.equal(cf.flags,'4','flash_test flags: loop seesaw');
const flash=block(chad,'flash').children[0],keys=block(flash,'keyframes').children.map(k=>{const f=fields(k);return [Number(f['time offset']),Number(f['scalar value'])];});
assert.deepEqual(keys,m.LOW_AMMO_FLASH.flash.keyframes.map(k=>[k.timeOffset,k.value]),'flash_test keyframes');
assert.equal(fields(flash).data,'function_definition_data,','flash_test default function empty (linear)');
for(const channel of ['position','rotation','scale','color','alpha'])assert.equal(block(chad,channel).children.length,0,'flash_test has no '+channel+' channel');
fs.rmSync(work,{recursive:true,force:true});
console.log('CHUD ammo meter: chud_meter colours, flash_test seesaw, low-ammo trigger and divider match hud.js and H3EK ('+h3ek+').');
