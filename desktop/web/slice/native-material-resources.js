import * as T from './three.module.js';
import {nativeDdsTexture,readNativeDds} from './native-texture-dds.js';

// Construct capture 85d6d4f6... event 1346 binds these original bitmap
// payloads as BC1/BC3_SRGB. Match bytes, never infer a GPU view from the
// exporter gamma: Reclaimer reports both xRGB and Unknown as 1.95.
const capturedSrgb=new Set([
 // Construct actor-forward self_illum_map, ResourceId::36328, BC1_SRGB.
 '48d0bd36f99f3139280a7743c8d1b2eada4597f7e54b42b469f1a7c3a5f37627',
 '4dbf10106d86c3fd4d271a734e09d1b75cd103a9784b6a0e53323c15970dd9bb',
 'e42274d390075304ac44d4c5e201fd494169147de1f7140927145232f5989473',
 '9b6ec006274f19a4e0d2719eef061dc9621d3393ae36964ff2b705dba95f0210',
 '55b53bf821e33dfc5ad49288d6fc1b58b0416c8c43aa88bd94049b2a85f43a4f',
 '63e6eb1229c14f07f584844af8a6ae8f4f033f9cdb8a4d6aef22b1de2fe966ce',
 '56ff29d2855431a4a888d5f4c11bf5c845361928f0c7d7b9eac17c4bbebd8c95',
]);
// The extractor records the view halo3.dll 1802A233C creates for each bitmap
// (curve byte + format, see NativeLightingAssets.NativeSrgbView). The captured
// set then checks that rule; scenes prepared before it still use the set alone.
export async function capturedTextureTransfer(data,meta){
 let captured;
 if(meta.encoding!=='mcc-source-dds/v1')captured=capturedSrgb.has(meta.sha256);
 else {const base=readNativeDds(data,meta).levels[0].data;captured=capturedSrgb.has(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',base)),v=>v.toString(16).padStart(2,'0')).join(''));}
 if(meta.view==='srgb'||meta.view==='linear'){if(captured&&meta.view!=='srgb')throw Error('Captured sRGB view contradicts the traced view for '+meta.file);return meta.view;}
 return captured?'srgb':null;
}
// Color slots sample through the bitmap's native view. Every other slot is
// scalar or vector data and keeps a raw view until its native view is traced.
const colorSlots=new Set(['base_map','detail_map','detail_map2','detail_map3','detail_map_overlay','change_color_map','self_illum_map']);
export function slotTexture(resources,name,file){return colorSlots.has(name)||name==='environment_map'?resources.textures.get(file):resources.dataTextures?.get(file)??resources.textures.get(file);}
export function slotTextureReady(resources,name,file){return colorSlots.has(name)||name==='environment_map'?resources.textures.has(file):resources.textures.has(file)&&(!resources.dataTextures||resources.dataTextures.has(file));}

// Source bitmap identities and authored transforms remain map-local. DDS source
// blocks upload only when a bound material requests them; legacy PNGs retain
// their existing conversion path and generated-mip limitation.
export async function loadMaterialResources(local,materials,{topOriginUv=false}={}){
 const textures=new Map(),dataTextures=new Map(),cubes=new Map(),owned=[];let disposed=false;
 async function bytes(meta,pattern){
  if(!pattern.test(meta.file))throw Error('Unsafe material resource');
  const response=await fetch(new URL(meta.file,local.sourceUrl));if(!response.ok)throw Error('Missing material resource '+meta.file);
  const data=new Uint8Array(await response.arrayBuffer()),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('');
  if(digest!==meta.sha256)throw Error('Material resource identity mismatch: '+meta.file);return data;
 }
 const pending=new Map();
 // per_pixel environment_map: original MCC cube blocks with the view halo3.dll
 // 1802A233C selects from the bitmap curve (recorded by the extractor).
 function cubeTexture(data,meta){
  // X8R8G8B8 / A8R8G8B8 cubes are B,G,R,A bytes (views B8G8R8X8/B8G8R8A8_UNORM[_SRGB]);
  // swizzled to RGBA and uploaded through three's uncompressed CompressedCubeTexture
  // route (RGBAFormat). X8 views carry no alpha (255).
  const uncompressed={B8G8R8A8_UNORM:false,B8G8R8A8_UNORM_SRGB:false,B8G8R8X8_UNORM:true,B8G8R8X8_UNORM_SRGB:true}[meta.view];
  const format=uncompressed!==undefined?T.RGBAFormat:{BC1_UNORM:T.RGBA_S3TC_DXT1_Format,BC1_UNORM_SRGB:T.RGBA_S3TC_DXT1_Format,BC2_UNORM:T.RGBA_S3TC_DXT3_Format,BC2_UNORM_SRGB:T.RGBA_S3TC_DXT3_Format,BC3_UNORM:T.RGBA_S3TC_DXT5_Format,BC3_UNORM_SRGB:T.RGBA_S3TC_DXT5_Format}[meta.view],srgb=meta.view?.endsWith('_SRGB');
  if(meta.encoding!=='mcc-source-cube/v1'||format===undefined||data.length!==meta.bytes||uncompressed===undefined&&(!local.gl.getExtension('WEBGL_compressed_texture_s3tc')||srgb&&!local.gl.getExtension('WEBGL_compressed_texture_s3tc_srgb')))throw Error('Unsupported authored environment cube '+meta.file);
  const faces=Array.from({length:6},(_,face)=>({width:meta.width,height:meta.height,mipmaps:meta.subresources.filter(p=>p.face===face).sort((a,b)=>a.mip-b.mip).map(p=>{const width=Math.max(1,meta.width>>p.mip),height=Math.max(1,meta.height>>p.mip);if(p.offset+p.length>data.length||uncompressed!==undefined&&p.length!==width*height*4)throw Error('Invalid cube mip range');let bytes=data.subarray(p.offset,p.offset+p.length);
   if(uncompressed!==undefined){const rgba=new Uint8Array(bytes.length);for(let i=0;i<rgba.length;i+=4){rgba[i]=bytes[i+2];rgba[i+1]=bytes[i+1];rgba[i+2]=bytes[i];rgba[i+3]=uncompressed?255:bytes[i+3];}bytes=rgba;}
   return {data:bytes,width,height};})}));
  if(faces.some(f=>f.mipmaps.length!==meta.mips))throw Error('Incomplete authored environment cube '+meta.file);
  const texture=new T.CompressedCubeTexture(faces,format,T.UnsignedByteType);texture.colorSpace=srgb?T.SRGBColorSpace:T.NoColorSpace;texture.minFilter=meta.mips>1?T.LinearMipmapLinearFilter:T.LinearFilter;texture.magFilter=T.LinearFilter;texture.generateMipmaps=false;texture.userData.nativeCubeLevels=meta.mips;texture.needsUpdate=true;return texture;
 }
 async function ensure(binding){
  await Promise.all((binding.textures||[]).map(async slot=>{const meta=slot.resource;if(!pending.has(meta.file))pending.set(meta.file,(async()=>{
   if(slot.name==='environment_map'){const texture=cubeTexture(await bytes(meta,/^query-object-cube-\d+\.bin$/),meta);if(disposed){texture.dispose();return;}textures.set(meta.file,texture);owned.push(texture);return;}
   const data=await bytes(meta,/^query-object-texture-\d+\.(png|dds)$/);let texture;
   if(meta.encoding==='mcc-source-dds/v1'){texture=nativeDdsTexture(data,meta,local.gl);if(topOriginUv)texture.userData.nativeSource.flipSampleY=false;}
   else {if(!meta.file.endsWith('.png'))throw Error('Unsupported material resource encoding');const bitmap=await createImageBitmap(new Blob([data],{type:'image/png'}),{imageOrientation:topOriginUv?'none':'flipY',premultiplyAlpha:'none',colorSpaceConversion:'none'});texture=new T.Texture(bitmap);texture.flipY=false;texture.colorSpace=T.NoColorSpace;texture.wrapS=texture.wrapT=T.RepeatWrapping;texture.needsUpdate=true;}
   const transfer=await capturedTextureTransfer(data,meta);
   if(transfer==='srgb')texture.colorSpace=T.SRGBColorSpace;
   texture.userData.nativeTransfer=transfer;
   if(disposed){texture.image?.close?.();texture.dispose();return;}textures.set(meta.file,texture);owned.push(texture);
  })());await pending.get(meta.file);
   // Data slots (material texture, specular mask, bump) hold scalars or vectors.
   // Retain a separate raw view when the same payload has an sRGB color view.
   if(!colorSlots.has(slot.name)&&slot.name!=='environment_map'&&!dataTextures.has(meta.file)){const texture=textures.get(meta.file);if(texture){const dataView=texture.colorSpace===T.NoColorSpace?texture:texture.clone();if(dataView!==texture){dataView.colorSpace=T.NoColorSpace;dataView.needsUpdate=true;owned.push(dataView);}dataTextures.set(meta.file,dataView);}}
  }));
 }
 try{
  if(local.gl.getExtension('WEBGL_compressed_texture_s3tc_srgb'))for(const meta of [...(local.scene.reflections?.cubes||[]),...(local.scene.reflections?.defaultDynamicCube?.file?[{...local.scene.reflections.defaultDynamicCube,index:'default'}]:[])]){
   const data=await bytes(meta,/^reflection-cube-(\d+|default)\.bin$/);if(data.length!==meta.bytes||meta.format!=='BC3_SRGB')throw Error('Unsupported authored reflection format');
   const faces=Array.from({length:6},(_,face)=>({width:meta.width,height:meta.height,mipmaps:meta.subresources.filter(p=>p.face===face).sort((a,b)=>a.mip-b.mip).map(p=>{if(p.offset+p.length>data.length)throw Error('Invalid cube mip range');return {data:data.subarray(p.offset,p.offset+p.length),width:Math.max(1,meta.width>>p.mip),height:Math.max(1,meta.height>>p.mip)};})}));
   const texture=new T.CompressedCubeTexture(faces,T.RGBA_S3TC_DXT5_Format);texture.colorSpace=T.SRGBColorSpace;texture.minFilter=T.LinearMipmapLinearFilter;texture.magFilter=T.LinearFilter;texture.userData.nativeCubeLevels=faces[0].mipmaps.length;texture.needsUpdate=true;cubes.set(meta.index,texture);owned.push(texture);
  }
 }catch(e){for(const t of owned){t.image?.close?.();t.dispose();}throw e;}
 return {textures,dataTextures,cubes,ensure,dispose(){disposed=true;for(const t of owned){t.image?.close?.();t.dispose();}}};
}
