import {readNativeDds,decodeNativeLevel} from './slice/native-texture-dds.js';

// PROTOTYPE D1. No shader/UV changes: the source top-origin rows match PNG rows.
// layer {array, layer}: a planned class-array layer (LocalScene.planSurfaceLayers) that receives
// the same level bytes as the 2D texture, for the bindless map pass.
// diet(width,height,levels,compressed) -> top levels to leave out (local-scene.js dietSkip, tile frames
// only): the texture is allocated from that source level, the same bytes at the remaining levels.
export function uploadSurfaceDds(gl,bytes,meta,srgb,keep,withUnpack=action=>action(),layer=null,diet=null){
 const parsed=readNativeDds(bytes,meta),ext=gl.getExtension(srgb?'WEBGL_compressed_texture_s3tc_srgb':'WEBGL_compressed_texture_s3tc');
 // Some authored BCn surfaces have non-block-aligned dimensions (Waterfall's
 // monitor_03_earth is 815x815). Immutable compressed allocation rejects that
 // shape on affected drivers. Decode the source blocks and upload those mips.
 const blockAligned=parsed.width%4===0&&parsed.height%4===0;
 const format=parsed.format===11||!ext||!blockAligned?null:(srgb?{14:ext.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT,15:ext.COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT,16:ext.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT}:{14:ext.COMPRESSED_RGBA_S3TC_DXT1_EXT,15:ext.COMPRESSED_RGBA_S3TC_DXT3_EXT,16:ext.COMPRESSED_RGBA_S3TC_DXT5_EXT})[parsed.format];
 const skip=diet?diet(parsed.width,parsed.height,parsed.levels.length,format!=null,parsed.levels):0,base=parsed.levels[skip],levels=parsed.levels.length-skip;
 const t=keep('Texture',gl.createTexture());gl.bindTexture(gl.TEXTURE_2D,t);
 withUnpack(()=>{
  gl.texStorage2D(gl.TEXTURE_2D,levels,format??(srgb?gl.SRGB8_ALPHA8:gl.RGBA8),base.width,base.height);
  for(let i=skip;i<parsed.levels.length;i++){
   const level=parsed.levels[i],data=format!=null?level.data:decodeNativeLevel(level,parsed.format).data,target=i-skip;
   if(format!=null)gl.compressedTexSubImage2D(gl.TEXTURE_2D,target,0,0,level.width,level.height,format,data);
   else gl.texSubImage2D(gl.TEXTURE_2D,target,0,0,level.width,level.height,gl.RGBA,gl.UNSIGNED_BYTE,data);
   if(layer){gl.bindTexture(gl.TEXTURE_2D_ARRAY,layer.array);if(format!=null)gl.compressedTexSubImage3D(gl.TEXTURE_2D_ARRAY,target,0,0,layer.layer,level.width,level.height,1,format,data);else gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,target,0,0,layer.layer,level.width,level.height,1,gl.RGBA,gl.UNSIGNED_BYTE,data);}
  }
  if(layer)gl.bindTexture(gl.TEXTURE_2D_ARRAY,null);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAX_LEVEL,levels-1);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,levels>1?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  for(const key of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,key,gl.REPEAT);
 });
 return t;
}
export async function loadSurfaceDds(scene,url,file,srgb,layer=null){
 if(!window.HaloPrototype?.dds)throw Error('Prototype DDS scene loaded outside DDS mode');
 const meta=scene.scene.surfaceTextures?.[file];
 if(!/^query-surface-texture-\d+\.dds$/.test(file)||meta?.file!==file)throw Error('Invalid surface DDS descriptor');
 const response=await fetch(new URL(file,url));if(!response.ok)throw Error('Missing source surface DDS');
 const bytes=new Uint8Array(await response.arrayBuffer());
 const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
 scene.assertActive();if(digest!==meta.sha256)throw Error('Surface DDS identity mismatch');
 let skipCount=0,skippedBytes=0;
 const diet=scene.textureDiet?(w,h,levels,compressed,list)=>{skipCount=scene.dietSkip(file,w,h,levels,compressed);for(let i=0;i<skipCount;i++)skippedBytes+=list[i].data.byteLength;return skipCount;}:null;
 const t=uploadSurfaceDds(scene.gl,bytes,meta,srgb,(kind,obj)=>scene.keep(kind,obj),action=>scene.withTextureUpload(file,action),layer,diet);
 const stats=scene.surfaceDdsStats??={uploads:0,sourceBytes:0};stats.uploads++;stats.sourceBytes+=bytes.length;
 if(skipCount>0)scene.noteDiet(skipCount,skippedBytes);
 return t;
}
