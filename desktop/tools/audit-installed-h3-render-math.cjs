'use strict';
// Read-only, version-pinned audit. Offsets must never be applied to another build.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const steam=process.env.HALO_STEAM_COMMON||'C:/Program Files (x86)/Steam/steamapps/common';
const sources={
 h3ek:{file:path.join(steam,'H3EK/halo3_tag_test.exe'),sha256:'59a78f2c96034d7ceb5d710505b2b36813aa141fc81a083e3f952973dbce4602'},
 mcc:{file:path.join(steam,'Halo The Master Chief Collection/halo3/halo3.dll'),sha256:'b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63'},
 icebox:{file:path.join(steam,'Halo The Master Chief Collection/halo3/maps/s3d_turf.map'),sha256:'92d261eba365fab4ecb8e226b86fecb60d76858d6c23a539bc597990fb9ed1a7'}
};
function hash(file){const h=crypto.createHash('sha256'),fd=fs.openSync(file,'r'),b=Buffer.alloc(1024*1024);try{let n;while((n=fs.readSync(fd,b,0,b.length,null)))h.update(b.subarray(0,n));}finally{fs.closeSync(fd);}return h.digest('hex');}
for(const s of Object.values(sources))assert.equal(hash(s.file),s.sha256,'Unsupported binary: '+s.file);
function peFloat(file,rva){const b=fs.readFileSync(file),pe=b.readUInt32LE(0x3c),start=pe+24+b.readUInt16LE(pe+20);for(let i=0;i<b.readUInt16LE(pe+6);i++){const p=start+i*40,va=b.readUInt32LE(p+12),size=b.readUInt32LE(p+16);if(rva>=va&&rva<va+size)return b.readFloatLE(b.readUInt32LE(p+20)+rva-va);}throw Error('RVA outside file');}
const fov={h3ek:peFloat(sources.h3ek.file,0x12330e8),mcc:peFloat(sources.mcc.file,0x846d94)};
assert.equal(fov.h3ek,Math.fround(.6908));assert.equal(fov.mcc,fov.h3ek);
const medalHalf=peFloat(sources.h3ek.file,0x13ce9ac);assert.equal(medalHalf,-.5);
const fd=fs.openSync(sources.icebox.file,'r');
const read=(o,n)=>{assert.ok(o>=0);const b=Buffer.alloc(n);assert.equal(fs.readSync(fd,b,0,n,o),n);return b;};
const block=(b,o,size)=>read(b.readUInt32LE(o+4)*4-0x1bd049000,b.readUInt32LE(o)*size);
let result;
try{
 const rasg=read(312387764,0xa4),motion={taps:rasg.readUInt32LE(136),max:[rasg.readFloatLE(140),rasg.readFloatLE(144)],scale:[rasg.readFloatLE(148),rasg.readFloatLE(152)],falloff:rasg.readFloatLE(156),expectedDt:rasg.readFloatLE(160)};
 assert.equal(motion.taps,6);assert.deepEqual([...motion.max,...motion.scale,motion.falloff,motion.expectedDt],[.03,.05,.05,.15,1.4,.03].map(Math.fround));
 const skins=block(read(300323096,0xf0),0,0x1c8),skin=skins.subarray(0,0x1c8),attr=block(skin,116,100);
 const color=n=>{const p=4+n*4;return [skin[p+2],skin[p+1],skin[p]];};
 const widgets=block(read(288458524,24),0,80),bitmaps=block(widgets.subarray(4*80,5*80),56,84),render=block(bitmaps.subarray(3*84,4*84),44,64);
 const outputs=Array.from({length:6},(_,i)=>render.readInt16LE(40+i*2));assert.deepEqual(outputs,[16,15,0,0,0,0]);
 const hud={messageAnchorY:attr.readFloatLE(60),medalScale:attr.readFloatLE(76),medalWidth:attr.readFloatLE(80),messageScale:attr.readFloatLE(88),messageHeight:attr.readFloatLE(92),outputs,palette:{primary:color(2),secondary:color(1),highlight:[0,0,0]}};
 assert.equal(hud.medalWidth,58);assert.equal(hud.messageHeight,25);
 const layout=JSON.parse(fs.readFileSync(path.join(__dirname,'../web/slice/assets/hud-layout.json')));
 const border=Object.values(layout.mapSpecificHud).map(v=>v.energyBorder).find(v=>v?.sourceWidgetIndex===3);
 assert.deepEqual(border.shaderColors,hud.palette);
 result={sources,fovNumerator:fov,medalOffsetMultiplier:medalHalf,motion,hud,runtimeBlurSupported:false};
}finally{fs.closeSync(fd);}
console.log(JSON.stringify(result,null,2));
