import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

// slice/native-material-resources.js cubeTexture: uncompressed X8R8G8B8 / A8R8G8B8
// environment cubes (NativeLightingAssets views B8G8R8X8/B8G8R8A8_UNORM[_SRGB],
// mcc-source-cube/v1) are swizzled B,G,R,A -> RGBA per subresource and uploaded as an
// RGBAFormat CompressedCubeTexture; BC views still need S3TC.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const created=[];
const stubT=`export const RGBAFormat=1023,UnsignedByteType=1009,RGBA_S3TC_DXT1_Format=33777,RGBA_S3TC_DXT3_Format=33778,RGBA_S3TC_DXT5_Format=33779,SRGBColorSpace='srgb',NoColorSpace='',LinearMipmapLinearFilter=1008,LinearFilter=1006,RepeatWrapping=1000;
export class CompressedCubeTexture{constructor(images,format,type){this.images=images;this.format=format;this.type=type;this.userData={};globalThis.__cubes.push(this);}dispose(){}}
export class Texture{constructor(){this.userData={};}dispose(){}}`;
globalThis.__cubes=created;
const url=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const source=fs.readFileSync(path.join(root,'web/slice/native-material-resources.js'),'utf8')
  .replace("import * as T from './three.module.js';",'import * as T from '+JSON.stringify(url(stubT))+';')
  .replace("import {nativeDdsTexture,readNativeDds} from './native-texture-dds.js';",'const nativeDdsTexture=()=>{throw Error("unused");},readNativeDds=nativeDdsTexture;');
const {loadMaterialResources}=await import(url(source));

// Two-level 2x2 cube, faces stored 0,2,1,3,4,5 per mip (NativeLightingAssets layout).
function cube(view){
  const subresources=[],chunks=[];let offset=0;
  for(let mip=0;mip<2;mip++){const size=(2>>mip)**2*4;for(let face=0;face<6;face++){const at=offset+[0,2,1,3,4,5][face]*size;subresources.push({face,mip,offset:at,length:size});}const block=new Uint8Array(6*size);for(let i=0;i<block.length;i++)block[i]=(i*37+mip*11)&255;chunks.push(block);offset+=6*size;}
  const data=Buffer.concat(chunks);
  return {meta:{file:'query-object-cube-7.bin',encoding:'mcc-source-cube/v1',width:2,height:2,mips:2,view,bytes:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex'),subresources},data};
}
async function load(view,extensions=false){
  const {meta,data}=cube(view);created.length=0;
  globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength)});
  const local={gl:{getExtension:()=>extensions?{}:null},sourceUrl:'http://local/scene.json',scene:{}};
  const resources=await loadMaterialResources(local,[]);
  await resources.ensure({textures:[{name:'environment_map',resource:meta}]});
  return {texture:created[0],meta,data};
}
for(const [view,ignoreAlpha,srgb] of [['B8G8R8A8_UNORM',false,false],['B8G8R8A8_UNORM_SRGB',false,true],['B8G8R8X8_UNORM',true,false],['B8G8R8X8_UNORM_SRGB',true,true]]){
  const {texture,meta,data}=await load(view);
  assert.equal(texture.format,1023,view+' uploads as RGBAFormat');assert.equal(texture.type,1009);assert.equal(texture.colorSpace,srgb?'srgb':'',view+' colour space');
  for(const part of meta.subresources){
    const got=texture.images[part.face].mipmaps[part.mip].data,src=data.subarray(part.offset,part.offset+part.length);
    for(let i=0;i<src.length;i+=4)assert.deepEqual([got[i],got[i+1],got[i+2],got[i+3]],[src[i+2],src[i+1],src[i],ignoreAlpha?255:src[i+3]],view+' face '+part.face+' mip '+part.mip);
  }
}
// BC views keep their S3TC requirement; the uncompressed ones do not.
await assert.rejects(load('BC1_UNORM'),/Unsupported authored environment cube/);
await assert.rejects(load('R8G8B8A8_UNORM',true),/Unsupported authored environment cube/);
console.log('Object environment cubes: A8R8G8B8/X8R8G8B8 views swizzle to RGBA (both colour spaces); BC views still require S3TC.');
