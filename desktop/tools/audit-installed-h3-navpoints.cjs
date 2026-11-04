'use strict';
// Read-only, pinned to installed H3EK. Do not reuse these addresses on other builds.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),vm=require('node:vm');
const {openArchive}=require('./asset-archive.cjs');
const root=process.env.HALO_STEAM_COMMON||'C:/Program Files (x86)/Steam/steamapps/common';
const exe=fs.readFileSync(path.join(root,'H3EK/halo3_tag_test.exe'));
const fonts=fs.readFileSync(path.join(root,'H3EK/maps/fonts/font_package_x3.bin'));
const mcc=fs.readFileSync(path.join(root,'Halo The Master Chief Collection/halo3/halo3.dll'));
const host=fs.readFileSync(path.join(root,'Halo The Master Chief Collection/MCC/Binaries/Win64/MCC-Win64-Shipping.exe'));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const exeHash=hash(exe),fontHash=hash(fonts);
assert.equal(exeHash,'59a78f2c96034d7ceb5d710505b2b36813aa141fc81a083e3f952973dbce4602');
assert.equal(fontHash,'adb135299c09cc3033995a9083c025040ce943cf2f629a756d7a1662244d5a1e');
const mccHash=hash(mcc);
assert.equal(mccHash,'b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63');
const hostHash=hash(host);
assert.equal(hostHash,'be70d6dcd1a884f10ceb342a7a2dcb35ee0fa43181b66a1d19c3d830e9834691');
function hostOffset(rva){
 const pe=host.readUInt32LE(0x3c),start=pe+24+host.readUInt16LE(pe+20);
 for(let i=0;i<host.readUInt16LE(pe+6);i++){
  const p=start+i*40,base=host.readUInt32LE(p+12),size=host.readUInt32LE(p+16);
  if(rva>=base&&rva<base+size)return host.readUInt32LE(p+20)+rva-base;
 }
 throw Error('RVA outside MCC host');
}
function hostBytes(rva,hex){assert.equal(host.subarray(hostOffset(rva),hostOffset(rva)+hex.length/2).toString('hex'),hex,'MCC host instruction mismatch at '+rva.toString(16));}
// Follow the actual host interface supplied to halo3.dll, rather than an
// unrelated UI font-size constant: constructor -> vtable -> font callbacks.
hostBytes(0x0c691c,'488d059d8a1b034889056648eb03');
hostBytes(0x1f05e8,'488d15a1abd803ff5010');
assert.equal(host.readBigUInt64LE(hostOffset(0x327f3c0+0x218)),0x1401eb510n);
assert.equal(host.readBigUInt64LE(hostOffset(0x327f3c0+0x1e8)),0x1401eb318n);
hostBytes(0x1eb549,'e8ee699a00'); // shared font metrics
hostBytes(0xb91f94,'e817000000');
hostBytes(0xb92037,'e82c6d3d00'); // character list
hostBytes(0xf6f732,'e819c3fbff'); // FreeType size setup
// FT_Set_Char_Size(face, 0, requestedSize << 6, 96, 96).
hostBytes(0xf2ba6a,'c1e20641b960000000448bc244894c242033d2');
hostBytes(0xf2ba83,'e8a85c5d01');
const fontDpi=host.readUInt32LE(hostOffset(0xf2ba6d)+2);
assert.equal(fontDpi,96);
function mccOffset(rva){
 const pe=mcc.readUInt32LE(0x3c),start=pe+24+mcc.readUInt16LE(pe+20);
 for(let i=0;i<mcc.readUInt16LE(pe+6);i++){
  const p=start+i*40,base=mcc.readUInt32LE(p+12),size=mcc.readUInt32LE(p+16);
  if(rva>=base&&rva<base+size)return mcc.readUInt32LE(p+20)+rva-base;
 }
 throw Error('RVA outside MCC DLL');
}
function mccBytes(rva,hex){assert.equal(mcc.subarray(mccOffset(rva),mccOffset(rva)+hex.length/2).toString('hex'),hex,'MCC instruction mismatch at '+rva.toString(16));}
// Retail MCC's font callback has its own explicit size/family binding.
// 2F435B requests slot 6; 20C873 branches to MOV EBX,18 at 20C892,
// then 20C8BA stores that size in the draw-string object (+124).
// This establishes the font-size request, NOT an 18-pixel ink rectangle.
mccBytes(0x2f435b,'448d4106');
mccBytes(0x20c873,'83f906741a');
mccBytes(0x20c892,'bb12000000eb1a');
mccBytes(0x20c8ba,'899f24010000');
const requestedFontSize=mcc.readUInt32LE(mccOffset(0x20c892)+1);
assert.equal(requestedFontSize,18);
// 20C2AF selects the Conduit string at 7FB3D0 for slot 6.
mccBytes(0x20c2af,'83fb067423');
mccBytes(0x20c2d7,'488d05f2f05e00');
const requestedFontFamily=mcc.toString('ascii',mccOffset(0x7fb3d0),mccOffset(0x7fb3d0)+8).replace(/\0.*$/s,'');
assert.equal(requestedFontFamily,'Conduit');
// Retail pre-cache callback receives that same +124 size and the family.
mccBytes(0x20d4f8,'e867edffff48894424200f28de448b8624010000488d542460488b4c2448');
const pe=exe.readUInt32LE(0x3c),start=pe+24+exe.readUInt16LE(pe+20);
function offset(va){const rva=va-0x140000000;for(let i=0;i<exe.readUInt16LE(pe+6);i++){const p=start+i*40,base=exe.readUInt32LE(p+12),size=exe.readUInt32LE(p+16);if(rva>=base&&rva<base+size)return exe.readUInt32LE(p+20)+rva-base;}throw Error('VA outside executable');}
function bytes(va,hex){assert.equal(exe.subarray(offset(va),offset(va)+hex.length/2).toString('hex'),hex,'Instruction mismatch at '+va.toString(16));}
// CHUD calls the fallback name selector; it passes object sphere center +1C
// and radius +28 to the sphere/cone test, then checks line of sight.
bytes(0x140984129,'e882d9a8ff');
bytes(0x140411d09,'488d481c');
bytes(0x140411d2a,'f30f104828');
bytes(0x140411d2f,'e87c22eeff');
bytes(0x140411deb,'e810c9ffff');
assert.equal(exe.readFloatLE(offset(0x141062028)),Math.fround(3*Math.PI/180));
assert.equal(exe.readFloatLE(offset(0x140f73eb4)),40);
// Distance from world position minus observer, sqrt, then 20 / distance.
bytes(0x140984855,'f30f5c4004');
bytes(0x140984877,'e8c2451b00');
bytes(0x140984891,'f30f5ec8');
assert.equal(exe.readFloatLE(offset(0x1413ce92c)),20);
bytes(0x140984895,'f30f5f8bc0010000');
// Font slot 6, and text origin selected from center X / bottom Y bounds.
bytes(0x1409ab38a,'448d4106');
assert.equal(exe.readFloatLE(offset(0x1413ce824)),.5);
bytes(0x1409ab3f5,'f30f11b55c010000');
bytes(0x1409ab3fd,'f30f11b560010000');
bytes(0x1409ab419,'f3410f59c4');
bytes(0x1409ab438,'f30f5c8d8c010000');
bytes(0x1409ab448,'f30f588d8c010000');
// Slot lookup in font package: +0x308 + slot*4, then +8 + index*12.
bytes(0x14030595d,'418b948008030000');
const fontIndex=fonts.readInt32LE(0x308+6*4),fontOffset=fonts.readInt32LE(8+fontIndex*12);
const fontName=fonts.toString('ascii',fontOffset+4,fontOffset+36).replace(/\0.*$/s,'');
assert.equal(fontName,'en_x3\\conduit-18');
const archive=openArchive(path.join(__dirname,'../generated/assets.zip')),context={window:{}};
try{vm.runInNewContext(archive.read('native-hud-data.js').toString(),context);}finally{archive.close();}
const data=context.window.HaloNativeHudData;
assert.equal(data.font,fontName);assert.equal(data.fontScale,3);
assert.equal(data.provenance.fontSha256.toLowerCase(),fontHash);
// Independently read the installed Icebox multiplayer skin, including its
// source identity. Do not certify bounds merely because our JS uses them.
const mapPath=path.join(root,'Halo The Master Chief Collection/halo3/maps/s3d_turf.map');
const mapFd=fs.openSync(mapPath,'r'),mapHasher=crypto.createHash('sha256'),chunk=Buffer.alloc(1024*1024);
let mapHash,distanceBounds;
try{
 let n;while((n=fs.readSync(mapFd,chunk,0,chunk.length,null)))mapHasher.update(chunk.subarray(0,n));
 mapHash=mapHasher.digest('hex');
 assert.equal(mapHash,'92d261eba365fab4ecb8e226b86fecb60d76858d6c23a539bc597990fb9ed1a7');
 const block=Buffer.alloc(12);assert.equal(fs.readSync(mapFd,block,0,12,300323096),12);
 const skinOffset=block.readUInt32LE(4)*4-0x1bd049000,skin=Buffer.alloc(0x1c8);
 assert.equal(fs.readSync(mapFd,skin,0,skin.length,skinOffset),skin.length);
 assert.equal(skin.readUInt32LE(0),0);
 distanceBounds={minimum:skin.readFloatLE(0x1c0),maximum:skin.readFloatLE(0x1c4)};
 assert.deepEqual(distanceBounds,{minimum:1,maximum:1.75});
}finally{fs.closeSync(mapFd);}
console.log(JSON.stringify({exeHash,fontHash,mccHash,hostHash,fontSlot:6,fontIndex,fontName,
 mccFontRequest:{family:requestedFontFamily,size:requestedFontSize,sizeSourceRva:'0x20c892',familySourceRva:'0x20c2d7',units:'points'},
 mccRasterization:{dpi:fontDpi,emPixels:requestedFontSize*fontDpi/72,hostSizeSetupRva:'0xf2ba50',screenPixels:false},
 mapHash,distanceBounds,distanceNumerator:20,distanceUnits:'world',origin:'glyph-bounds-center-bottom',
 mccAtlasParityVerified:false,nativeImageParity:false},null,2));
