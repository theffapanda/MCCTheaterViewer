'use strict';
// Recover the missing authored bitmap, not a mirrored approximation of the right meter.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),assets=path.join(root,'desktop/web/slice/assets');
const work=path.join(root,'desktop/staging/citadel-fixes/hud-export');fs.mkdirSync(work,{recursive:true});
const ek='C:/Program Files (x86)/Steam/steamapps/common/H3EK';
const tool=args=>execFileSync(path.join(ek,'tool.exe'),args,{cwd:ek,stdio:'pipe'});
const chunk=(type,data)=>{const size=Buffer.alloc(4),body=Buffer.concat([Buffer.from(type),data]),crc=Buffer.alloc(4);size.writeUInt32BE(data.length);crc.writeUInt32BE(zlib.crc32(body)>>>0);return Buffer.concat([size,body,crc]);};
function png(w,h,rgba){const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=6;const rows=Buffer.alloc((w*4+1)*h);for(let y=0;y<h;y++)rgba.copy(rows,y*(w*4+1)+1,y*w*4,(y+1)*w*4);return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);}
const name='energy_meter_left',tag='ui\\chud\\bitmaps\\'+name,prefix=path.join(work,name+'_');
tool(['export-bitmap-tga',tag,prefix]);
const tga=fs.readFileSync(prefix+name+'_00_00.tga');if(tga[2]!==2||tga[16]!==32)throw Error('Expected native 32-bit uncompressed TGA');
const width=tga.readUInt16LE(12),height=tga.readUInt16LE(14),rgba=Buffer.alloc(width*height*4);
for(let y=0;y<height;y++)for(let x=0;x<width;x++){const sy=tga[17]&32?y:height-1-y,s=18+tga[0]+(sy*width+x)*4,d=(y*width+x)*4;
 // Existing HUD mask assets store the native alpha mask in RGB. The loader tints it once.
 rgba[d]=rgba[d+1]=rgba[d+2]=tga[s+3];rgba[d+3]=255;}
fs.writeFileSync(path.join(assets,'hud-'+name+'-mask.png'),png(width,height,rgba));
const layoutFile=path.join(assets,'hud-layout.json');let layoutText=fs.readFileSync(layoutFile,'utf8');const layout=JSON.parse(layoutText);
if(!(name in layout.sprites)){layoutText=layoutText.replace(/"sprites": \{/, '"sprites": {\n    "energy_meter_left": [],');fs.writeFileSync(layoutFile,layoutText);}
for(const file of ['animated/weapons.json','animated/action-metadata.json']){
 const target=path.join(root,'desktop/web',file);let data=JSON.parse(fs.readFileSync(target,'utf8'));
 for(const id of ['plasma-rifle','plasma-rifle-red']){
  const profile=Array.isArray(data.profiles)?data.profiles.find(p=>p.id===id):data.profiles[id];
  if(!profile)throw Error('Missing plasma rifle metadata');
  profile.ammoMode='battery';if('fireFromInventory' in profile)profile.fireFromInventory=false;
 }
 // These registries are generated JSON with stable two-space formatting.
 fs.writeFileSync(target,JSON.stringify(data,null,2)+'\n');
 console.log(file,'plasma rifles use recorded battery, not loaded magazine rounds');
}
console.log(JSON.stringify({bitmap:tag,width,height}));
