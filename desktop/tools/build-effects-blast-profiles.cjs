'use strict';
// Spike (claymore) and firebomb detonation-damage radii for the blast-range overlay,
// read from the installed MCC map files and bound to each map's SHA-256.
// Same source as the packaged frag/plasma profiles (references/combat-map-profiles.json):
// projectile tag +0x158 "detonation damage" (jpt!) -> damage_effect radius bounds at +0/+4.
// The firebomb projectile has no detonation damage (its burn damage is a jpt! part in the
// child projectiles' looping effects), so it gets no single blast radius; it is recorded
// as such instead of inventing one.
// node desktop/tools/build-effects-blast-profiles.cjs [maps-dir]
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const {openArchive}=require('./asset-archive.cjs');
const mapsDir=process.argv[2]||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection/halo3/maps';
const output=path.join(__dirname,'effects-blast-profiles.json');
const archive=openArchive(path.join(__dirname,'../generated/assets.zip'));
let worker;try{worker=archive.read('decoder-worker.js').toString('utf8');}finally{archive.close();}
const context={self:{},TextEncoder,TextDecoder,atob,console};
vm.runInNewContext(worker+'\n;globalThis.__test={requireModule,BrowserBuffer,readMap,memoryFiles,knownHashes};',context,{timeout:60000});
const {requireModule,BrowserBuffer,readMap,memoryFiles,knownHashes}=context.__test;
const packaged=requireModule('references/combat-map-profiles.json');
const KINDS={
 claymore:{name:'objects\\weapons\\grenade\\claymore_grenade\\claymore_grenade',damage:'\\claymore_grenade_explosion'},
 firebomb:{name:'objects\\weapons\\grenade\\firebomb_grenade\\projectiles\\firebomb_grenade',damage:null},
};
function tagTable(b,layout){
 const u=p=>b.readUInt32LE(p),i=p=>b.readInt32LE(p),w=p=>Number(b.readBigUInt64LE(p));
 const magic=w(736)-((u(layout.offsetTable+32)+u(layout.offsetTable+8))>>>0),tt=w(layout.indexOffset+24)-magic,ct=w(layout.indexOffset+8)-magic;
 const nb=(u(36)+u(layout.offsetTable))>>>0,ni=(u(44)+u(layout.offsetTable))>>>0;
 return Array.from({length:layout.tagCount},(_,index)=>{const c=b.readInt16LE(tt+8*index),n=i(ni+4*index);
  return {index,group:c<0?null:Buffer.from(b.subarray(ct+16*c,ct+16*c+4)).reverse().toString('ascii'),name:n<0?null:b.toString('utf8',nb+n,b.indexOf(0,nb+n)),offset:i(tt+8*index+4)*4-magic};});
}
const result={version:1,source:'installed map: proj+0x158 detonation damage (jpt!) radius bounds +0/+4, as tools/build-combat-profiles.cjs',maps:{}};
for(const file of fs.readdirSync(mapsDir).filter(n=>n.endsWith('.map')).sort()){
 const raw=fs.readFileSync(path.join(mapsDir,file)),hash=crypto.createHash('sha256').update(raw).digest('hex');
 if(!packaged.maps[hash])continue;
 const bytes=BrowserBuffer.from(raw);knownHashes.set(bytes,hash);memoryFiles.set('source.map',bytes);
 let layout;try{layout=readMap('source.map');}finally{memoryFiles.clear();}
 const tags=tagTable(raw,layout),grenades={},noDetonationDamage={};
 for(const [kind,spec]of Object.entries(KINDS)){
  const p=tags.find(t=>t.group==='proj'&&t.name===spec.name);if(!p)continue;
  const ref=p.offset+0x158;
  if(raw.toString('ascii',ref,ref+4)!=='!tpj'&&raw.readInt32LE(ref)!==-1)throw Error('Unsupported projectile layout: '+spec.name);
  const index=raw.readUInt32LE(ref+12)&65535,damage=raw.readUInt32LE(ref+12)===0xffffffff?null:tags[index];
  if(!spec.damage){
   if(damage)throw Error('Expected no detonation damage on '+spec.name+' in '+file+', found '+damage.name);
   noDetonationDamage[p.index]={kind,name:spec.name,detonationDamage:null};continue;
  }
  if(damage?.group!=='jpt!'||!damage.name.endsWith(spec.damage))throw Error('Unexpected detonation damage: '+spec.name+' in '+file);
  const inner=raw.readFloatLE(damage.offset),outer=raw.readFloatLE(damage.offset+4);
  if(!Number.isFinite(inner)||!Number.isFinite(outer)||inner<0||outer<inner||outer>20)throw Error('Invalid damage radius '+file);
  grenades[p.index]={kind,name:spec.name,damageTagIndex:damage.index,damageName:damage.name,innerRadius:inner,radius:outer,sourceOffset:damage.offset};
 }
 result.maps[hash]={scenario:packaged.maps[hash].scenario,file,grenades,noDetonationDamage};
 console.log(file+': '+Object.values(grenades).map(g=>g.kind+' r='+g.radius).join(', ')+(Object.keys(noDetonationDamage).length?' | firebomb: no detonation damage':''));
}
const missing=Object.keys(packaged.maps).filter(h=>!result.maps[h]);
if(missing.length)console.log('Packaged profile maps not installed here: '+missing.join(', '));
fs.writeFileSync(output,JSON.stringify(result,null,1)+'\n');
console.log('Wrote '+output+' ('+Object.keys(result.maps).length+' maps)');
