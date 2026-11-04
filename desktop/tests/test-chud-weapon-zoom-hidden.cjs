'use strict';
// Weapon chdt widgets that do not draw while the unit is zoomed (desktop/web/slice/hud.js
// CHUD_WEAPON_ZOOM_STATES, chudWeaponZoomVisible, the ammo-area gating and the backpack gate).
// Native rule (halo3.dll b209d845): 1802CC530 builds the per-user words unit zoom state +0x41A
// (unzoomed 1 / zoom lvl 1 2 / zoom lvl 2 4 from zoom level +0x454, 1802CD54C..CD56D) and hidden state
// +0x424 bit 0 "zoomed" (1802CD852..CD884); 1802CE574 needs every nonzero state word to intersect;
// 1802CE814 sets widget flag +5 bit 0 when the widget's or its collection's hidden word (+0x28) meets
// +0x424, and the bitmap/text draws skip it (1802EEBF9, 1802F0CB9). So ui\chud\sniper_rifle ammo_area
// "meter" (zoom 7, hidden "zoomed") loses its ticks while scoped.
// The tag pass re-derives the table from H3EK: weapons.json profile -> .weapon ("magnification levels",
// chdt reference) -> ui\chud\<weapon>.chud_definition state data, for every ammo-area widget hud.js draws,
// and checks that every weapon backpack is hidden at both zoom levels. tool.exe exports are cached
// (an export is reused while newer than its tag file).
//   node desktop/tests/test-chud-weapon-zoom-hidden.cjs [--h3ek dir] [--xml-cache dir]
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),hud=fs.readFileSync(path.join(root,'web/slice/hud.js'),'utf8').replace(/\r\n/g,'\n');

// hud.js pure exports.
const tableStart=hud.indexOf('export const CHUD_WEAPON_ZOOM_STATES='),fnStart=hud.indexOf('export function chudWeaponZoomVisible(');
assert(tableStart>=0&&fnStart>tableStart,'hud.js exports CHUD_WEAPON_ZOOM_STATES and chudWeaponZoomVisible');
const tableSource=hud.slice(tableStart,hud.indexOf('};',tableStart)+2).replace(/^export /,''),fnSource=hud.slice(fnStart,hud.indexOf('\n}\n',fnStart)+2).replace(/^export /,'');
const {CHUD_WEAPON_ZOOM_STATES:table,chudWeaponZoomVisible:visible}=new Function(tableSource+'\n'+fnSource+'\nreturn {CHUD_WEAPON_ZOOM_STATES,chudWeaponZoomVisible};')();
const withTable=t=>new Function('CHUD_WEAPON_ZOOM_STATES',fnSource+'\nreturn chudWeaponZoomVisible;')(t);
// hud.js scope zoom: level = native zoom level + 1 while active.
const none=null,unzoomed={active:false,level:0},level1={active:true,level:1},level2={active:true,level:2};

// The sniper rifle meter: zoom word 7 draws at every level, hidden "zoomed" removes it at both.
const sniper='sniper-rifle/ammo_area/meter';
assert(visible(sniper,none)&&visible(sniper,unzoomed),'sniper ticks draw unzoomed');
assert(!visible(sniper,level1)&&!visible(sniper,level2),'sniper ticks hidden at 5x and 10x');
// Beam rifle meter: unit zoom state "unzoomed" only (no hidden state).
assert(visible('beam-rifle/ammo_area_right/meter',unzoomed)&&!visible('beam-rifle/ammo_area_right/meter',level1)&&!visible('beam-rifle/ammo_area_right/meter',level2),'beam rifle meter: unzoomed only');
// No state data: always drawn.
for(const key of ['battle-rifle/ammo_area/meter','battle-rifle/ammo_area/scematic','sniper-rifle/ammo_area/scematic','sniper-rifle/ammo_area/divider'])assert(visible(key,level1)&&visible(key,level2),key+' has no zoom condition');
// The evaluator: collection entries apply to their widgets; zoom masks pick levels; hidden needs zoom.
const custom=withTable({'w/col':[0,1],'w/a/b':[3,0],'w/a/c':[6,0],'w/a/d':[1,1]});
assert(custom('w/col/x',unzoomed)&&!custom('w/col/x',level1)&&!custom('w/col/x',level2),'collection hidden "zoomed" hides its widgets');
assert(custom('w/a/b',unzoomed)&&custom('w/a/b',level1)&&!custom('w/a/b',level2),'zoom state 3: unzoomed or zoom lvl 1');
assert(!custom('w/a/c',unzoomed)&&custom('w/a/c',level1)&&custom('w/a/c',level2),'zoom state 6: zoomed levels only');
assert(custom('w/a/d',none)&&!custom('w/a/d',level1),'zoom state 1 + hidden');

// hud.js wiring: every meter path asks the table; the backpack gate is the unit zoom.
for(const [needle,what] of [
 ["const shown=key=>chudWeaponZoomVisible(key,scopeZoom);",'ammo area evaluates the zoom states'],
 ['}else if(shown(ammoKey))this.ammoMeter(ammoKey,ax,ay,loaded??null,bitmap(ammoKey),flash,chudSkin);','ballistic meter (sniper ticks) gated'],
 ['if(shown(ammoKey)){this.placedWidget(ammoKey,ax,ay,.15,1,bitmap(ammoKey));','battery meter gated'],
 ['borderShown=!!border&&!!this.assets.energy_borders&&shown(borderKey);','heat meter border gated'],
 ["const borderShown=shown(groupKey+'/meter_border');",'linear meter border gated'],
 ['if(shown(ammoKey))this.placedWidget(ammoKey,ax,ay,.95,Math.max(0,Math.min(1,(loaded??0)/capacity)),bitmap(ammoKey));','linear meter fill gated'],
 ["weaponMeter.zoomHidden=[ammoKey,groupKey+'/meter_border'].filter(key=>!shown(key));",'hidden meters reported'],
 ['if(!inspection&&!data.vehicleHud&&!zoomed)for(const slot of data.actorCarried','backpack hidden whenever the unit is zoomed'],
 ['const zoomed=scopeZoom?.active===true;','one zoom predicate']])assert(hud.includes(needle),what);

// The same table, read from the installed tags.
const arg=(n,f)=>{const i=process.argv.indexOf(n);return i>=0?process.argv[i+1]:f;};
const h3ek=[arg('--h3ek',process.env.H3EK),'G:/SteamLibrary/steamapps/common/H3EK','C:/Program Files (x86)/Steam/steamapps/common/H3EK'].find(d=>d&&fs.existsSync(path.join(d,'tool.exe')));
if(!h3ek){console.log('CHUD weapon zoom states: evaluator and hud.js gating checked; H3EK not installed, tag check skipped.');return;}
const cache=path.resolve(arg('--xml-cache',path.join(os.tmpdir(),'mcc-h3ek-xml-cache')));fs.mkdirSync(cache,{recursive:true});
function xml(tag){
 const source=path.join(h3ek,'tags',tag),out=path.join(cache,tag.replace(/[\\/.]/g,'_')+'.xml');
 if(!fs.existsSync(out)||fs.statSync(out).mtimeMs<fs.statSync(source).mtimeMs)execFileSync(path.join(h3ek,'tool.exe'),['export-tag-to-xml',source,out],{cwd:h3ek,stdio:'ignore'});
 const rootNode={children:[]},stack=[rootNode];
 for(const t of fs.readFileSync(out,'latin1').matchAll(/<(\/?)(block|element|field)([^>]*?)(\/?)>/g)){
  if(t[1]){stack.pop();continue;}const attrs={};for(const a of t[3].matchAll(/(\w[\w ]*?)="([^"]*)"/g))attrs[a[1].trim()]=a[2];
  const node={tag:t[2],attrs,children:[]};stack.at(-1).children.push(node);if(!t[4])stack.push(node);
 }
 return rootNode;
}
const block=(n,name)=>n?.children.find(c=>c.tag==='block'&&c.attrs.name===name);
const fields=n=>Object.fromEntries((n?.children||[]).filter(c=>c.tag==='field').map(c=>[c.attrs.name,c.attrs.value]));
const words=n=>{const s=block(n,'state data')?.children[0],f=s?fields(s):{};return [Number(f['unit zoom state']||0),Number(f['hidden state']||0)];};
const restrictive=([z,h])=>(z!==0&&z!==7)||(h&1)!==0;
const drawsAt=([z,h],bit)=>(z===0||(z&bit)!==0)&&!(bit!==1&&h&1);
const weapons=JSON.parse(fs.readFileSync(path.join(root,'web/animated/weapons.json'),'utf8')).profiles.filter(p=>p.hud&&p.tagPath);
const expected={},zoomable=[],backpacks=[];
for(const profile of weapons){
 const weapon=xml(profile.tagPath+'.weapon'),wf=fields(weapon),levels=Number(wf['magnification levels']);
 assert(Number.isInteger(levels),profile.id+' magnification levels');
 const refs=[];(function walk(n){for(const c of n.children){if(c.tag==='field'&&/,chdt$/.test(c.attrs.value||''))refs.push(c.attrs.value.slice(0,-5));walk(c);}})(weapon);
 const chdt=[...new Set(refs)];
 assert.equal(chdt.length,1,profile.id+' references one chdt');
 const collections=block(xml(chdt[0]+'.chud_definition'),'widget collections').children;
 const collection=name=>collections.find(c=>fields(c)['artist name']===name);
 const widget=(c,name)=>['bitmap widgets','text widgets'].flatMap(b=>block(c,b)?.children||[]).find(w=>fields(w)['artist name']===name);
 // Every backpack (any weapon can be carried while a zoomable one is zoomed) is hidden at both levels.
 const back=collection('backpack');
 if(back){const parts=['bitmap widgets','text widgets'].flatMap(b=>block(back,b)?.children||[]);
  for(const bit of [2,4])assert(!drawsAt(words(back),bit)||parts.every(w=>!drawsAt(words(w),bit)),profile.id+' backpack draws while zoomed: '+chdt[0]);
  backpacks.push(profile.id);}
 if(levels<=0)continue;
 zoomable.push(profile.id+' ('+levels+')');
 // Ammo-area widgets hud.js draws: schematic, meter, divider, meter_border and the count/battery texts.
 const hudKeys=[profile.hud,profile.hud.leftHand].filter(h=>h?.weaponWidget);
 for(const h of hudKeys){
  const group=h.weaponWidget.split('/').slice(0,-1).join('/'),[prefix,name]=group.split('/'),c=collection(name);
  assert(c,profile.id+' '+chdt[0]+' has collection '+name);
  if(restrictive(words(c)))expected[group]=words(c);
  for(const part of ['scematic','meter','divider','meter_border','ammo_count','battery_life']){
   const w=widget(c,part);if(!w)continue;
   if(restrictive(words(w))){const key=prefix+'/'+name+'/'+part;assert(!expected[key]||expected[key].join()===words(w).join(),key+' consistent across profiles');expected[key]=words(w);}
  }
 }
}
assert.deepEqual(Object.fromEntries(Object.entries(table).sort()),Object.fromEntries(Object.entries(expected).sort()),'CHUD_WEAPON_ZOOM_STATES matches the H3EK weapon chdts');
console.log('CHUD weapon zoom states: hud.js table and gating match H3EK ('+h3ek+'); zoomable: '+zoomable.join(', ')+'; zoom-limited widgets: '+Object.keys(expected).join(', ')+'; backpacks hidden while zoomed: '+backpacks.length+'.');
