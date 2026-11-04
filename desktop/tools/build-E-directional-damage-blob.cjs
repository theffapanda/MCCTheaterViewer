'use strict';
// Builds the directional damage blob/apply inputs that the arrow table does not carry
// (docs/halo3-directional-damage-flash-trace-2026-10-22.md, packet E 2026-10-23).
// - Flash colour (drdf class +0x4C, real ARGB) per damage response class. Read from the H3EK
//   source tags with tool.exe export-tag-to-xml; every other directional flash field of the
//   same class (duration, size, inner, outer) must equal the value TagTool read from each
//   installed MCC map (slice/assets/directional-damage.json), otherwise the colour is withheld.
// - Apply pass microtexture (H3EK 1409A9B13 / halo3.dll 1802F2E18): chud globals skin element
//   +0xE8 "microtexture reference", else root +0x78 "dir. dmg. microtexture"; uv scale root +0x7C
//   "dir. dmg. micro scale". Bitmaps exported with tool.exe export-bitmap-tga, channels intact.
// Usage: node desktop/tools/build-E-directional-damage-blob.cjs [H3EK_ROOT]
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');

const root=path.resolve(__dirname,'../..'),assets=path.join(root,'desktop/web/slice/assets');
const h3ek=path.resolve(process.argv[2]||'C:/Program Files (x86)/Steam/steamapps/common/H3EK');
const work=path.join(root,'.local-smoke/directional-damage-blob');fs.mkdirSync(work,{recursive:true});
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const tool=(args)=>{const r=spawnSync(path.join(h3ek,'tool.exe'),args,{cwd:h3ek,encoding:'utf8',maxBuffer:1<<26});if(r.error)throw r.error;return r;};
const exportXml=(tagPath,name)=>{const out=path.join(work,name+'.xml');if(fs.existsSync(out))fs.rmSync(out);const r=tool(['export-tag-to-xml',path.join(h3ek,'tags',tagPath),out]);return fs.existsSync(out)?fs.readFileSync(out,'utf8'):null;};
const field=(line)=>{const m=/<field name="([^"]+)" value="([^"]*)"/.exec(line);return m?{name:m[1],value:m[2]}:null;};

// --- flash colours ---
const table=JSON.parse(fs.readFileSync(path.join(assets,'directional-damage.json'),'utf8'));
assert.equal(table.schema,'halo3-directional-damage/v1');
const byName=new Map();
for(const [hash,map] of Object.entries(table.maps))for(const r of Object.values(map.responses)){
 if(!byName.has(r.name))byName.set(r.name,[]);byName.get(r.name).push({hash,classes:r.classes});
}
function directionalFlashes(xml){
 const lines=xml.split(/\r?\n/),classes=[];
 for(let i=0;i<lines.length;i++){
  if(!/^ {8}<element index="\d+"/.test(lines[i]))continue;
  const cls={};classes.push(cls);
  for(let j=i+1;j<lines.length&&!/^ {8}<\/element>/.test(lines[j]);j++){
   if(!/name="directional flash" value=" " type="struct"/.test(lines[j]))continue;
   for(let k=j+1;k<lines.length&&/^ {16}<field/.test(lines[k]);k++){const f=field(lines[k]);if(f)cls[f.name]=f.value;}
   break;
  }
 }
 return classes;
}
const responses={},withheld={};
for(const [name,copies] of byName){
 const xml=exportXml(name+'.damage_response_definition',name.replace(/[\\/]/g,'_'));
 if(!xml){withheld[name]='h3ek-tag-missing';continue;}
 const flashes=directionalFlashes(xml),colors=[];let mismatch=null;
 for(const copy of copies){
  if(copy.classes.length!==flashes.length){mismatch=`class-count ${copy.hash.slice(0,8)}`;break;}
  copy.classes.forEach((c,i)=>{
   const f=flashes[i],[,,duration,,size,inner,outer]=c;
   for(const [key,value] of [['duration',duration],['size',size],['inner scale',inner],['outer scale',outer]])
    if(Math.abs(Number(f[key])-value)>1e-6)mismatch=`${key} class ${i} map ${copy.hash.slice(0,8)}`;
  });
  if(mismatch)break;
 }
 if(mismatch){withheld[name]='h3ek-differs-from-mcc-map: '+mismatch;continue;}
 for(const f of flashes){const argb=f['flash color'].split(',').map(Number);assert.equal(argb.length,4);colors.push(argb);}
 responses[name]=colors;
}

// --- microtextures (chud globals) ---
const globals=exportXml('ui\\chud\\globals.chud_globals_definition','chud_globals');
assert.ok(globals,'chud globals export failed');
const glines=globals.split(/\r?\n/),skins=[];let rootMicro=null,microScale=null;
for(let i=0;i<glines.length;i++){
 const e=/^ {8}<element index="(\d+)" name="([^"]+)">/.exec(glines[i]);
 if(e&&skins.length===Number(e[1])&&i<glines.findIndex(l=>/^ {4}<block name="shaders"/.test(l)))skins.push({index:Number(e[1]),name:e[2],microtexture:null});
 const f=field(glines[i]);if(!f)continue;
 if(/^ {12}<field/.test(glines[i])&&f.name==='microtexture reference'&&skins.length)skins.at(-1).microtexture=f.value.split(',')[0];
 if(/^ {4}<field/.test(glines[i])&&f.name==='dir. dmg. microtexture')rootMicro=f.value.split(',')[0];
 if(/^ {4}<field/.test(glines[i])&&f.name==='dir. dmg. micro scale')microScale=Number(f.value);
}
assert.ok(Number.isFinite(microScale)&&microScale>0,'micro scale missing');
const pngFrom=(tgaFile)=>{
 const tga=fs.readFileSync(tgaFile);assert.equal(tga[2],2,'Expected an uncompressed true-color TGA');assert.equal(tga[16],32,'Expected 32-bit TGA');
 const width=tga.readUInt16LE(12),height=tga.readUInt16LE(14),topDown=(tga[17]&0x20)!==0,pixels=18+tga[0],raw=Buffer.alloc((width*4+1)*height);
 for(let y=0;y<height;y++){const sy=topDown?y:height-1-y;for(let x=0;x<width;x++){const s=pixels+(sy*width+x)*4,d=y*(width*4+1)+1+x*4;raw[d]=tga[s+2];raw[d+1]=tga[s+1];raw[d+2]=tga[s];raw[d+3]=tga[s+3];}}
 const chunk=(type,data)=>{const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const body=Buffer.concat([Buffer.from(type,'ascii'),data]);const crc=Buffer.alloc(4);crc.writeUInt32BE(zlib.crc32(body)>>>0);return Buffer.concat([len,body,crc]);};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=6;
 return {width,height,png:Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))])};
};
const bitmaps={};
for(const tag of new Set([rootMicro,...skins.map(s=>s.microtexture)].filter(Boolean))){
 const base=tag.split('\\').at(-1),prefix=path.join(work,base+'_');
 tool(['export-bitmap-tga',tag,prefix]);
 const tgaFile=prefix+base+'_00_00.tga';assert.ok(fs.existsSync(tgaFile),'bitmap export failed: '+tag);
 const {width,height,png}=pngFrom(tgaFile),file='hud-'+base+'-native.png';
 fs.writeFileSync(path.join(assets,file),png);
 const xml=exportXml(tag+'.bitmap',base+'_bitmap'),format=/name="format" value="([^"]+)"/.exec(xml||'')?.[1]??null;
 bitmaps[tag]={file,width,height,sha256:sha(png),h3ekFormat:format};
}
const output={schema:'halo3-directional-damage-blob/v1',
 source:{responses:'H3EK export-tag-to-xml drdf classes[].directional flash.flash color, cross-checked against directional-damage.json',
  chudGlobals:'ui\\chud\\globals skins[].microtexture reference (+0xE8), dir. dmg. microtexture (+0x78), dir. dmg. micro scale (+0x7C)'},
 colorFields:['a','r','g','b'],responses,withheld,
 microtexture:{scale:microScale,root:rootMicro,skins:skins.map(({index,name,microtexture})=>({index,name,microtexture})),bitmaps}};
fs.writeFileSync(path.join(assets,'directional-damage-blob.json'),JSON.stringify(output,null,1));
console.log(`Directional damage blob: ${Object.keys(responses).length} responses with colour, ${Object.keys(withheld).length} withheld, micro scale ${microScale}, ${Object.keys(bitmaps).length} microtextures`);
