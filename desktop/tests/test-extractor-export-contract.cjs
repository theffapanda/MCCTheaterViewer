#!/usr/bin/env node
// Agent C / L-2: native texture views and per_pixel environment cubes.
// 1. The extractor source records the halo3.dll 1802A233C view for every object
//    bitmap and exports per_pixel environment_map cubes.
// 2. The packaged extractor (assets.zip extractor/) is checked against that
//    source; a stale package is reported, not hidden (pass --require-packaged to fail).
// 3. Optional: validate a scene export directory (argument 1) against the
//    renderer loader contract in slice/native-material-resources.js.
'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert'),crypto=require('crypto'),zlib=require('zlib');
const {openArchive}=require('../tools/asset-archive.cjs');
const root=path.resolve(__dirname,'..'),args=process.argv.slice(2),requirePackaged=args.includes('--require-packaged'),exportDir=args.find(a=>!a.startsWith('--'));
const sourceFile=path.join(root,'extractor-source','NativeLightingAssets.cs'),source=fs.readFileSync(sourceFile,'utf8');
const loader=fs.readFileSync(path.join(root,'web','slice','native-material-resources.js'),'utf8');

// JS mirror of NativeSrgbView (halo3.dll 1802A233C -> 180246670, _SRGB table 180801C90).
function nativeSrgbView(format,curve){
 const requested=curve===1||curve===5||curve===0&&!(format===20||format===22||format>=24&&format<=29||format===33||format===34);
 return requested&&[10,11,14,15,16].includes(format);
}

// 1. Source contract.
assert(/static bool NativeSrgbView\(int format,int curve\)/.test(source),'NativeSrgbView missing from extractor source');
assert(/curve==1\|\|curve==5\|\|curve==0&&!\(format==20\|\|format==22\|\|format>=24&&format<=29\|\|format==33\|\|format==34\)/.test(source),'requested-sRGB rule differs from 180246670');
assert(/format==10\|\|format==11\|\|format==14\|\|format==15\|\|format==16/.test(source),'_SRGB table coverage differs from 180801C90');
assert.ok((source.match(/\{"view",NativeSrgbView\(/g)||[]).length>=3,'native DDS, PNG fallback and outside-catalog entries must all record the view; metadata helpers may also expose it');
assert(/ExportObjectCube\(materialCache,gestalt,layout,job\.bitmap,job\.id,output\)/.test(source),'per_pixel cube export not called');
assert(/query-object-cube-\{id\}\.bin/.test(source)&&/mcc-source-cube\/v1/.test(source),'cube file/encoding contract missing');
// Loader accepts exactly the names/encodings the extractor writes.
assert(/\/\^query-object-cube-\\d\+\\\.bin\$\//.test(loader),'loader must accept query-object-cube-N.bin');
for(const v of ['BC1_UNORM','BC1_UNORM_SRGB','BC2_UNORM','BC2_UNORM_SRGB','BC3_UNORM','BC3_UNORM_SRGB']){assert(source.includes(`"${v}"`),'extractor view '+v);assert(loader.includes(v+':'),'loader view '+v);}
const localScenes=fs.readFileSync(path.join(root,'LocalScenes.cs'),'utf8');
const safe=new RegExp(localScenes.match(/Regex\.IsMatch\(name, "(.+?)"\);/)[1].replace(/\\\\/g,'\\'));
assert(safe.test('query-object-cube-272.bin')&&safe.test('query-object-texture-9.dds'),'LocalScenes.SafeAsset must serve cube and DDS files');

// 2. Packaged extractor vs source.
function zipEntry(buffer,name){
 const end=buffer.lastIndexOf(Buffer.from([0x50,0x4b,5,6]));let p=buffer.readUInt32LE(end+16);
 for(let i=0;i<buffer.readUInt16LE(end+10);i++){const n=buffer.readUInt16LE(p+28),e=buffer.toString('utf8',p+46,p+46+n),off=buffer.readUInt32LE(p+42),size=buffer.readUInt32LE(p+20),method=buffer.readUInt16LE(p+10);
  if(e===name){const h=off+30+buffer.readUInt16LE(off+26)+buffer.readUInt16LE(off+28),data=buffer.subarray(h,h+size);return method===8?zlib.inflateRawSync(data):data;}
  p+=46+n+buffer.readUInt16LE(p+30)+buffer.readUInt16LE(p+32);}
 return null;
}
const archive=openArchive(path.join(root,'generated','assets.zip'));
const packaged={};
try{
 const zip=archive.read('extractor/source.zip'),src=zipEntry(zip,'NativeLightingAssets.cs');
 const norm=b=>b.toString('utf8').replace(/\r\n/g,'\n');
 packaged.sourceMatches=!!src&&norm(src)===norm(Buffer.from(source));
 for(const dll of ['extractor/MCCSceneExtractor.dll','extractor/MCCSceneExtractor.Fast.dll'])packaged[dll]=archive.read(dll).includes(Buffer.from('query-object-cube-','utf16le'));
}finally{archive.close();}
const stale=!packaged.sourceMatches||!packaged['extractor/MCCSceneExtractor.dll']||!packaged['extractor/MCCSceneExtractor.Fast.dll'];
console.log('packaged extractor:',JSON.stringify(packaged),stale?'STALE (L-2 open: rebuild + package required)':'current');
if(requirePackaged)assert(!stale,'packaged extractor lacks native views/cubes');

// 3. Optional export validation.
if(exportDir){
 const scene=JSON.parse(fs.readFileSync(path.join(exportDir,'scene.json'),'utf8'));
 for(const name of [scene.acoustics?.url,scene.devices?.url,scene.effects?.impactDispatch].filter(Boolean)){
  assert(safe.test(name),'LocalScenes must serve exported metadata '+name);
  assert(fs.existsSync(path.join(exportDir,name)),'exported metadata missing '+name);
 }

 const bindings=JSON.parse(fs.readFileSync(path.join(exportDir,'query-object-bindings.json'),'utf8'));
 const stats={materials:bindings.materials.length,textures:0,srgb:0,linear:0,cubes:0,cubeViews:{},perPixelWithoutCube:0};const seen=new Set();
 for(const m of bindings.materials){
  const textures=m.textures||[];const perPixel=m.binding?.categories?.some(c=>c.name==='environment_mapping'&&c.value==='per_pixel');
  // Materials outside the packaged catalog closure keep no pixels (texturePreparation marker).
  if(perPixel&&!m.texturePreparation&&m.binding&&!textures.some(t=>t.name==='environment_map')&&!m.environmentCubeUnsupported)stats.perPixelWithoutCube++;
  for(const t of textures){const r=t.resource;if(r.unsupported)continue;
   if(t.name==='environment_map'){
    assert.equal(r.encoding,'mcc-source-cube/v1');const srgb=nativeSrgbView(r.formatValue,r.curveValue);
    assert.equal(r.view,{14:'BC1',15:'BC2',16:'BC3'}[r.formatValue]+'_UNORM'+(srgb?'_SRGB':''),'cube view rule '+r.file);
    stats.cubeViews[r.view]=(stats.cubeViews[r.view]||0)+1;stats.cubes++;
    if(seen.has(r.file))continue;seen.add(r.file);
    const data=fs.readFileSync(path.join(exportDir,r.file));assert.equal(data.length,r.bytes);assert.equal(crypto.createHash('sha256').update(data).digest('hex'),r.sha256);
    assert.equal(r.subresources.length,6*r.mips,'one subresource per face and mip');
    const block=r.formatValue===14?8:16;let offset=0;
    for(let mip=0;mip<r.mips;mip++){const size=Math.ceil(Math.max(1,r.width>>mip)/4)*Math.ceil(Math.max(1,r.height>>mip)/4)*block;
     [0,2,1,3,4,5].forEach((stored,face)=>{const s=r.subresources.find(p=>p.face===face&&p.mip===mip);assert(s&&s.length===size&&s.offset===offset+stored*size,'cube layout '+r.file);});offset+=6*size;}
    assert.equal(offset,data.length);continue;
   }
   stats.textures++;assert(r.view==='srgb'||r.view==='linear','texture view missing for '+(r.file||r.tag));
   if(Number.isInteger(r.formatValue))assert.equal(r.view==='srgb',nativeSrgbView(r.formatValue,r.curveValue),'texture view rule '+(r.file||r.tag));
   stats[r.view]++;
  }
 }
 assert(stats.textures>0,'export carries no object textures');
 assert.equal(stats.perPixelWithoutCube,0,'prepared per_pixel materials must carry an environment cube or an explicit unsupported reason');
 console.log('export',exportDir,JSON.stringify(stats));
}
console.log('extractor export contract passes');
