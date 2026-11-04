'use strict';
// Builds the directional damage arrow inputs (docs/halo3-directional-damage-flash-trace-2026-10-22.md).
// - Per installed map: jpt! -> drdf (else the globals default response) and each class's
//   directional flash duration, fade function and start gates (TagTool, exporter below).
// - The transition function table read by halo3.dll 1801713CC (H3EK 4CB1A0): 8 x 1024 bytes
//   at 1808A0E70, identical to H3EK 1415FF500.
// - ui\chud\bitmaps\chud_directional_arrow (hud globals "damage arrow reference"), exported by
//   H3EK tool.exe with its channels intact: chud_simple reads G, B and A.
// Usage: node desktop/tools/build-directional-damage.cjs [MCC_ROOT] [H3EK_ROOT]
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {openArchive}=require('./asset-archive.cjs');

const root=path.resolve(__dirname,'../..'),assets=path.join(root,'desktop/web/slice/assets');
const mcc=path.resolve(process.argv[2]||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection');
const h3ek=path.resolve(process.argv[3]||'C:/Program Files (x86)/Steam/steamapps/common/H3EK');
const work=path.join(root,'.local-smoke/directional-damage'),vendor=path.join(root,'.local-smoke/announcer-audio-vendor');
fs.mkdirSync(work,{recursive:true});fs.mkdirSync(vendor,{recursive:true});
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const run=(command,args,options={})=>{const r=spawnSync(command,args,{encoding:'utf8',maxBuffer:1<<26,...options});if(r.error)throw r.error;if(r.status!==0)throw Error(`${path.basename(command)} failed\n${r.stdout}\n${r.stderr}`);return r.stdout;};

const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
try{for(const name of ['TagTool.dll','Newtonsoft.Json.dll','fmod.dll'])if(!fs.existsSync(path.join(vendor,name)))fs.writeFileSync(path.join(vendor,name),archive.read('extractor/'+name));}finally{archive.close();}

// Transition table from the shipped dll.
const DLL_SHA256='b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63',TABLE_VA=0x1808A0E70;
const dll=fs.readFileSync(path.join(mcc,'halo3/halo3.dll'));
assert.equal(sha(dll),DLL_SHA256,'Installed halo3.dll differs from the traced build');
function fileOffset(b,va){
 const pe=b.readUInt32LE(0x3c),opt=pe+24,base=Number(b.readBigUInt64LE(opt+24)),count=b.readUInt16LE(pe+6),first=opt+b.readUInt16LE(pe+20);
 for(let i=0;i<count;i++){const p=first+40*i,rva=b.readUInt32LE(p+12),raw=b.readUInt32LE(p+16),ptr=b.readUInt32LE(p+20);if(va-base>=rva&&va-base<rva+raw)return ptr+va-base-rva;}
 throw Error('VA outside the image');
}
const tableOffset=fileOffset(dll,TABLE_VA),table=dll.subarray(tableOffset,tableOffset+8192);
assert.ok(table.subarray(0,1024).every((v,i)=>Math.abs(v-Math.round(i/1023*255))<=1),'Transition row 0 is not linear');

// Arrow bitmap, decoded from tool.exe's uncompressed 32-bit TGA into PNG.
run(path.join(h3ek,'tool.exe'),['export-bitmap-tga','ui\\chud\\bitmaps\\chud_directional_arrow',path.join(work,'arrow_')],{cwd:h3ek});
const tga=fs.readFileSync(path.join(work,'arrow_chud_directional_arrow_00_00.tga'));
assert.equal(tga[2],2,'Expected an uncompressed true-color TGA');assert.equal(tga[16],32,'Expected 32-bit TGA');
const width=tga.readUInt16LE(12),height=tga.readUInt16LE(14),topDown=(tga[17]&0x20)!==0,pixels=18+tga[0];
const raw=Buffer.alloc((width*4+1)*height);
for(let y=0;y<height;y++){const sy=topDown?y:height-1-y;raw[y*(width*4+1)]=0;for(let x=0;x<width;x++){const s=pixels+(sy*width+x)*4,d=y*(width*4+1)+1+x*4;raw[d]=tga[s+2];raw[d+1]=tga[s+1];raw[d+2]=tga[s];raw[d+3]=tga[s+3];}}
const chunk=(type,data)=>{const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const body=Buffer.concat([Buffer.from(type,'ascii'),data]);const crc=Buffer.alloc(4);crc.writeUInt32BE(zlib.crc32(body)>>>0);return Buffer.concat([len,body,crc]);};
const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=6;
const png=Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))]);
const bitmapFile='hud-directional_arrow-native.png';fs.writeFileSync(path.join(assets,bitmapFile),png);

// Damage responses per installed map.
const project=path.join(__dirname,'directional-damage-exporter/directional-damage-exporter.csproj');
run('dotnet',['build',project,'-c','Release','-p:VendorDir='+vendor,'-v','q']);
const exe=path.join(__dirname,'directional-damage-exporter/bin/Release/net9.0-windows/directional-damage-exporter.exe');
const mapFiles=fs.readdirSync(path.join(mcc,'halo3/maps')).filter(n=>n.endsWith('.map')).map(n=>path.join(mcc,'halo3/maps',n));
const exported=path.join(work,'responses.json');
run(exe,[exported,...mapFiles]);
const maps={};
for(const [hash,m] of Object.entries(JSON.parse(fs.readFileSync(exported,'utf8')).maps)){
 // Only responses whose classes can start a directional flash are useful, but every
 // jpt! keeps its link so an absent response is distinguishable from an unknown tag.
 maps[hash]={scenario:m.scenario,defaultResponse:m.defaultResponse,
  effects:Object.fromEntries(Object.entries(m.damageEffects).map(([i,e])=>[i,e.response])),
  responses:Object.fromEntries(Object.entries(m.damageResponses).map(([i,r])=>[i,{name:r.name,classes:r.classes.map(c=>[c.type,c.flags,c.duration,c.fadeFunction,c.size,c.innerScale,c.outerScale])}]))};
}
const output={schema:'halo3-directional-damage/v1',
 source:{dllSha256:DLL_SHA256,transitionTableVa:'0x'+TABLE_VA.toString(16),responses:'TagTool DamageEffect.DamageResponse / Globals.PlayerInformation.DefaultDamageResponse / DamageResponseDefinition.Classes[].DirectionalFlash'},
 classFields:['type','flags','duration','fadeFunction','size','innerScale','outerScale'],
 transitionTable:table.toString('base64'),
 arrow:{file:bitmapFile,width,height,sha256:sha(png)},
 maps};
fs.writeFileSync(path.join(assets,'directional-damage.json'),JSON.stringify(output));
console.log(`Directional damage: ${Object.keys(maps).length} maps, arrow ${width}x${height}, table @${tableOffset}`);
