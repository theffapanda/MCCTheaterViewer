import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const profiles=JSON.parse(read('web/animated/weapons.json')).profiles;
const actions=JSON.parse(read('web/animated/action-metadata.json')).profiles;
for(const id of ['plasma-rifle','plasma-rifle-red']){
 assert.equal(profiles.find(p=>p.id===id).ammoMode,'battery');assert.equal(actions[id].ammoMode,'battery');
}
const layout=JSON.parse(read('web/slice/assets/hud-layout.json'));
assert.ok('energy_meter_left' in layout.sprites);
const png=fs.readFileSync(new URL('../web/slice/assets/hud-energy_meter_left-mask.png',import.meta.url));
assert.equal(png.readUInt32BE(16),148);assert.equal(png.readUInt32BE(20),20);
const source=read('web/slice/hud.js'),context={};
vm.runInNewContext(source.slice(source.indexOf('export class FirstPersonHud')).replace('export class','class')+'\nthis.Hud=FirstPersonHud',context);
const hud=Object.create(context.Hud.prototype);hud.layout=layout;hud.assets={};
assert.equal(hud.placedWidget('missing',0,0),null);
assert.equal(hud.ammoMeter('missing',0,0,10),null);
const key='plasma-rifle-red/ammo_area_left/meter';
assert.equal(hud.placedWidget(key,0,0),null);
assert.match(hud.resourceDiagnostics.get(key),/energy_meter_left/);
hud.assets.energy_meter_left={width:148,height:20};hud.sprite=(...args)=>({args});
assert.ok(hud.placedWidget(key,0,0));
assert.equal(hud.ammoMeter(key,0,0,100),null,'energy meter must not enter ballistic pixel lookup');

// Import the actual cache module and its packaged dependencies staged by the lifetime test.
const stage=new URL('../../.local-smoke/native-corpse-lifetime-bake/module/',import.meta.url);
fs.copyFileSync(new URL('../web/slice/native-corpse-replay.js',import.meta.url),new URL('native-corpse-replay.js',stage));
const {NativeCorpseBakeCache}=await import(pathToFileURL(new URL('native-corpse-replay.js',stage).pathname.replace(/^\/([A-Za-z]:)/,'$1')).href);
const cache=new NativeCorpseBakeCache(()=>{},{}),order=[];
await cache.slot('active-a');await cache.slot('active-b');
const old=cache.slot('old').then(()=>order.push('old'));
const current=cache.slot('current').then(()=>order.push('current'));
const extension=cache.slot('extension',true).then(()=>order.push('extension'));
cache.prioritize(['current']);cache.release();await current;
assert.deepEqual(order,['current']);assert.equal(cache.active,2);
cache.release();await old;cache.release();await extension;cache.release();cache.release();
assert.equal(cache.active,0);assert.deepEqual(order,['current','old','extension']);
await cache.slot('ext-a');await cache.slot('ext-b');
let extensionResumed=false;
const urgent=cache.slot('visible');cache.prioritize(['visible']);
const yielded=cache.yieldExtension('ext-a').then(()=>extensionResumed=true);
await urgent;assert.equal(extensionResumed,false,'a running extension yields its slot to the visible prefix');
cache.release();await yielded;assert.equal(cache.active,2,'the resumed extension owns a bounded slot');
cache.release();cache.release();assert.equal(cache.active,0);
console.log('Citadel regressions: battery semantics, authored left bitmap, missing-widget isolation, demand-before-lookahead-before-extension scheduling passed.');
