'use strict';
// Low-ammo flash trigger (desktop/web/slice/hud.js CHUD_LOW_AMMO_LOADED_THRESHOLDS, lowAmmoFlashing).
// Native rule (halo3.dll b209d845): 1802CD8E8 sets weapon flash bit 0 "ammo loaded low" (1802CDC34..CDC49)
// when rounds loaded <= the weapon chdt's "low ammo loaded threshold" (chdt +0xC) and magazine 0 is not busy
// (180366354: weapon +0x230 state 1..6, a reload); reserve is not an input. The chdt is the weapon's
// "chud interface" (weapon +0x414, read at 1802CD97D).
// The tag pass re-derives every threshold from H3EK: weapons.json profile -> .weapon "chud interface" ->
// ui\chud\<weapon>.chud_definition "low ammo loaded threshold". tool.exe exports are cached like
// test-chud-weapon-zoom-hidden.cjs (an export is reused while newer than its tag file).
//   node desktop/tests/test-chud-low-ammo-threshold.cjs [--h3ek dir] [--xml-cache dir]
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),hud=fs.readFileSync(path.join(root,'web/slice/hud.js'),'utf8').replace(/\r\n/g,'\n');

// hud.js pure exports.
const tableStart=hud.indexOf('export const CHUD_LOW_AMMO_LOADED_THRESHOLDS='),fnStart=hud.indexOf('export function lowAmmoFlashing(');
assert(tableStart>=0&&fnStart>tableStart,'hud.js exports CHUD_LOW_AMMO_LOADED_THRESHOLDS and lowAmmoFlashing');
const tableSource=hud.slice(tableStart,hud.indexOf('};',tableStart)+2).replace(/^export /,''),fnSource=hud.slice(fnStart,hud.indexOf('\n}\n',fnStart)+2).replace(/^export /,'');
const {CHUD_LOW_AMMO_LOADED_THRESHOLDS:table,lowAmmoFlashing:flashing}=new Function(tableSource+'\n'+fnSource+'\nreturn {CHUD_LOW_AMMO_LOADED_THRESHOLDS,lowAmmoFlashing};')();

// The rule.
const br=table['battle-rifle'],ammo=(loaded,reloading,mode='magazine')=>({loaded,reserve:72,reloading,mode});
assert.equal(br,8,'battle rifle threshold');
assert(flashing(ammo(8,false),false,br)&&flashing(ammo(0,false),false,br),'at or below the threshold, not reloading: flash');
assert(!flashing(ammo(9,false),false,br),'above the threshold: no flash');
assert(!flashing(ammo(0,true),false,br),'reloading (magazine busy): no flash');
assert(!flashing(ammo(0,null),false,br),'unknown reload state: no flash');
assert(!flashing({loaded:0,reserve:0,reloading:false,mode:'magazine'},false,br)===false,'reserve is not an input');
assert(!flashing(ammo(0,false,'battery'),false,0)&&!flashing(ammo(0,false,'none'),false,0),'battery and no-ammo weapons never flash');
assert(!flashing(ammo(0,false),false,null),'unknown threshold: no flash');
assert(!flashing(ammo(0,false),true,br),'inspection: no flash');
assert(!flashing(ammo(null,false),false,br),'unknown rounds: no flash');

// Wiring: hud.js passes the profile's threshold; ammo.js carries the reload state to the HUD.
assert(hud.includes('const lowThreshold=CHUD_LOW_AMMO_LOADED_THRESHOLDS[data.weaponProfile?.id]??null,active=lowAmmoFlashing(ammo,inspection,lowThreshold)'),'hud.js uses the profile threshold');
const ammoSource=fs.readFileSync(path.join(root,'web/slice/ammo.js'),'utf8');
assert(ammoSource.includes('reloading:s?.reloading??null'),'ammo.js carries the reload state of recorder samples');

// The same table, read from the installed tags.
const arg=(n,f)=>{const i=process.argv.indexOf(n);return i>=0?process.argv[i+1]:f;};
const h3ek=[arg('--h3ek',process.env.H3EK),'G:/SteamLibrary/steamapps/common/H3EK','C:/Program Files (x86)/Steam/steamapps/common/H3EK'].find(d=>d&&fs.existsSync(path.join(d,'tool.exe')));
if(!h3ek){console.log('CHUD low-ammo threshold: rule and wiring checked; H3EK not installed, tag check skipped.');return;}
const cache=path.resolve(arg('--xml-cache',path.join(os.tmpdir(),'mcc-h3ek-xml-cache')));fs.mkdirSync(cache,{recursive:true});
function xmlText(tag){
 const source=path.join(h3ek,'tags',tag),out=path.join(cache,tag.replace(/[\\/.]/g,'_')+'.xml');
 if(!fs.existsSync(out)||fs.statSync(out).mtimeMs<fs.statSync(source).mtimeMs)execFileSync(path.join(h3ek,'tool.exe'),['export-tag-to-xml',source,out],{cwd:h3ek,stdio:'ignore'});
 return fs.readFileSync(out,'latin1');
}
const profiles=JSON.parse(fs.readFileSync(path.join(root,'web/animated/weapons.json'),'utf8')).profiles.filter(p=>p.hud&&p.tagPath);
const derived={};
for(const p of profiles){
 const chdt=/<field name="chud interface" value="([^",]+),chdt"/.exec(xmlText(p.tagPath+'.weapon'));
 assert(chdt,p.id+' references a chdt');
 const value=/<field name="low ammo loaded threshold" value="(-?\d+)"/.exec(xmlText(chdt[1]+'.chud_definition'));
 assert(value,p.id+' '+chdt[1]+' has a low ammo loaded threshold');
 derived[p.id]=Number(value[1]);
}
assert.deepEqual(table,derived,'hud.js thresholds equal the H3EK tags');
console.log('CHUD low-ammo threshold: rule, wiring and '+Object.keys(derived).length+' profile thresholds match H3EK.');
