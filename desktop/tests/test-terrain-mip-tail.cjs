'use strict';
// Terrain array levels past a bitmap's authored mip chain (desktop/web/local-scene.js terrainLevel).
// Native samplers clamp at the last authored mip. The shared array keeps halving, so past the chain a
// layer's region is smaller than that mip: it must be the mip box-averaged to the region. Uploading
// the whole mip overflowed the level (ANGLE "glTexSubImage3D: Offset overflows texture dimensions",
// five times on Cyberdyne) and left the level zero, so distant terrain detail sampled black.
//   node desktop/tests/test-terrain-mip-tail.cjs   (also replays every cached scene on this PC)
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const context={window:{},console};context.globalThis=context;vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(root,'web/local-scene.js'),'utf8'),context,{filename:'local-scene.js'});
const L=context.window.HaloLocalScene;assert.equal(typeof L.terrainLevel,'function');assert.equal(typeof L.averagePixels,'function');

// Every level of one layer: the upload must fit its level, and the region must be the layer's own size.
function replay(image,array,chainLevels,tiled){
  const maximum=Math.floor(Math.log2(Math.max(image[0],image[1]))),sourceMaximum=Math.min(maximum,chainLevels??maximum),levels=[];
  for(let level=0;level<=Math.floor(Math.log2(Math.max(array[0],array[1])));level++){
    const r=L.terrainLevel(image[0],image[1],array[0],array[1],level,sourceMaximum,tiled),uw=r.hardware?r.w:r.rw,uh=r.hardware?r.h:r.rh;
    assert(uw<=r.w&&uh<=r.h,'upload fits level '+level+': '+JSON.stringify(r));
    assert(r.rw<=r.sw&&r.rh<=r.sh,'region never larger than its source mip: '+JSON.stringify(r));
    // The old rule uploaded the whole source mip (sw x sh) unless it tiled evenly.
    const oldHardware=tiled&&r.w%r.sw===0&&r.h%r.sh===0,oldOverflow=!oldHardware&&(r.sw>r.w||r.sh>r.h);
    levels.push({level,averaged:r.rw!==r.sw||r.rh!==r.sh,oldOverflow});
  }
  return levels;
}
// Cyberdyne detail_map_m_1 (texture-11180.png): 1024x1024, 8 authored mips, wrap addressing, in the
// cyberdyne_ground_concrete (2048x1664) and cyberdyne_ground_outer (1024x1024) arrays.
const concrete=replay([1024,1024],[2048,1664],8,true),outer=replay([1024,1024],[1024,1024],8,true);
assert.deepEqual(concrete.filter(l=>l.oldOverflow).map(l=>l.level),[9,10,11]);
assert.deepEqual(outer.filter(l=>l.oldOverflow).map(l=>l.level),[9,10]);
assert.deepEqual(concrete.filter(l=>l.averaged).map(l=>l.level),[9,10,11]);

// Box averages of whole texels.
const grid=(w,h,f)=>Uint8Array.from({length:w*h*4},(_,i)=>f(Math.floor(i/4)%w,Math.floor(i/4/w),i%4));
const four=grid(4,4,(x,y,c)=>c===3?255:(x+4*y)*16);
assert.deepEqual([...L.averagePixels(four,4,4,2,2)].filter((_,i)=>i%4===0),[40,72,168,200]);
assert.deepEqual([...L.averagePixels(four,4,4,1,1)],[120,120,120,255]);
assert.deepEqual([...L.averagePixels(grid(6,1,(x,y,c)=>c===3?255:x*10),6,1,3,1)].filter((_,i)=>i%4===0),[5,25,45]);
assert.deepEqual([...L.averagePixels(four,4,4,4,4)],[...four],'same size is a copy');

// Every terrain layer of every scene prepared on this PC.
const scenes=path.join(process.env.LOCALAPPDATA||'','MCCTheaterViewer','Beta','LocalScenes');
let checked=0,averaged=0,oldOverflows=0;
for(const key of fs.existsSync(scenes)?fs.readdirSync(scenes).filter(k=>/^[a-f0-9]{64}$/.test(k)):[]){
  const file=path.join(scenes,key,'scene.json');if(!fs.existsSync(file))continue;
  const scene=JSON.parse(fs.readFileSync(file,'utf8')),pngSize=url=>{const b=fs.readFileSync(path.join(scenes,key,url)).subarray(0,24);return [b.readUInt32BE(16),b.readUInt32BE(20)];};
  for(const material of scene.materials){
    const terrain=material.terrain;if(!terrain)continue;
    const files=[...new Set(terrain.maps.map(m=>m.resource.url))],sizes=files.map(pngSize),array=[Math.max(...sizes.map(s=>s[0])),Math.max(...sizes.map(s=>s[1]))];
    const tiled=new Set(terrain.maps.filter(m=>m.addressU===0&&m.addressV===0).map(m=>m.resource.url));
    files.forEach((url,i)=>{const chain=terrain.maps.find(m=>m.resource.url===url).resource.mipChain;for(const l of replay(sizes[i],array,chain?.levels.length,tiled.has(url))){checked++;averaged+=l.averaged;oldOverflows+=l.oldOverflow;}});
  }
}
console.log('terrain mip tail: Cyberdyne detail levels 9-11 averaged from the 4x4 mip (the old rule overflowed 5 uploads); '+checked+' cached layer levels fit, '+averaged+' averaged, '+oldOverflows+' would have overflowed.');
