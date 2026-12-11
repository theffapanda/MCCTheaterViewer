import * as T from './three.module.js';

// Strictly parsed source bytes, not a transcoded approximation. UV orientation
// is handled after the authored transform because compressed blocks cannot flip.
export function readNativeDds(data,meta){
 if(!(data instanceof Uint8Array)||data.length<148)throw Error('Truncated native texture DDS');
 const v=new DataView(data.buffer,data.byteOffset,data.byteLength),u=o=>v.getUint32(o,true);
 const formats={11:87,14:71,15:74,16:77},format=meta.formatValue,width=u(16),height=u(12),count=Math.max(1,u(28));
 if(meta.encoding!=='mcc-source-dds/v1'||meta.origin!=='top-left'||u(0)!==0x20534444||u(4)!==124||u(76)!==32||u(84)!==0x30315844||u(128)!==formats[format]||u(132)!==3||u(136)!==0||u(140)!==1||u(112)!==0||width!==meta.width||height!==meta.height||width<1||height<1||width>16384||height>16384||count!==meta.sourceMipCount+1||count>1+Math.floor(Math.log2(Math.max(width,height)))||data.length!==meta.bytes)throw Error('Native texture DDS metadata mismatch');
 const levels=[];let offset=148;
 for(let mip=0;mip<count;mip++){
  const w=Math.max(1,width>>mip),h=Math.max(1,height>>mip),length=format===11?w*h*4:Math.ceil(w/4)*Math.ceil(h/4)*(format===14?8:16);
  if(offset+length>data.length)throw Error('Truncated native texture mip');
  levels.push({width:w,height:h,data:data.subarray(offset,offset+length)});offset+=length;
 }
 if(offset!==data.length)throw Error('Extra native texture DDS bytes');
 return {width,height,format,levels};
}

// Capability fallback preserves the same source levels, including alpha. It is
// used only when S3TC sampling is unavailable; ordinary desktop uploads stay BCn.
export function decodeNativeLevel(level,format){
 const {width,height,data}=level,out=new Uint8Array(width*height*4);
 if(format===11){for(let p=0;p<out.length;p+=4){out[p]=data[p+2];out[p+1]=data[p+1];out[p+2]=data[p];out[p+3]=data[p+3];}return {...level,data:out};}
 if(![14,15,16].includes(format))throw Error('Unsupported native texture format');
 const blockBytes=format===14?8:16,word=o=>data[o]|data[o+1]<<8;
 const color=w=>{const r=w>>11,g=(w>>5)&63,b=w&31;return [(r<<3)|(r>>2),(g<<2)|(g>>4),(b<<3)|(b>>2),255];};
 for(let by=0,o=0;by<height;by+=4)for(let bx=0;bx<width;bx+=4,o+=blockBytes){
  const c=o+(format===14?0:8),a=word(c),b=word(c+2),p=color(a),q=color(b),palette=[p,q];
  if(a>b||format!==14){palette.push(p.map((v,i)=>i===3?255:Math.round((2*v+q[i])/3)),q.map((v,i)=>i===3?255:Math.round((2*v+p[i])/3)));}
  else palette.push(p.map((v,i)=>i===3?255:Math.floor((v+q[i])/2)),[0,0,0,0]);
  const alpha=[data[o],data[o+1]];
  if(format===16){if(alpha[0]>alpha[1])for(let i=1;i<=6;i++)alpha.push(Math.floor(((7-i)*alpha[0]+i*alpha[1])/7));else {for(let i=1;i<=4;i++)alpha.push(Math.floor(((5-i)*alpha[0]+i*alpha[1])/5));alpha.push(0,255);}}
  for(let y=0;y<4&&by+y<height;y++)for(let x=0;x<4&&bx+x<width;x++){
   const i=y*4+x,rgba=palette[(data[c+4+y]>>(x*2))&3],dest=((by+y)*width+bx+x)*4;out.set(rgba,dest);
   if(format===15)out[dest+3]=((data[o+(i>>1)]>>((i&1)*4))&15)*17;
   if(format===16){const bit=i*3,byte=o+2+(bit>>3),shift=bit&7,index=((data[byte]|((data[byte+1]||0)<<8))>>shift)&7;out[dest+3]=alpha[index];}
  }
 }
 return {...level,data:out};
}

// diet(width,height,levels,compressed) -> top source levels to leave out (local-scene.js dietSkip; multi-view
// tile frames only): the texture starts at that source level, the same bytes at the remaining levels, and
// the kept levels are copied out of the file buffer so the process retains only them.
export function nativeDdsTexture(data,meta,gl,diet=null){
 const parsed=readNativeDds(data,meta),{format}=parsed;
 const compressed=format!==11&&!!gl.getExtension('WEBGL_compressed_texture_s3tc');
 const skip=diet?diet(parsed.width,parsed.height,parsed.levels.length,compressed):0;
 if(!(Number.isInteger(skip)&&skip>=0&&skip<parsed.levels.length))throw Error('Invalid native texture level skip');
 let skippedBytes=0;for(let i=0;i<skip;i++)skippedBytes+=parsed.levels[i].data.byteLength;
 const kept=skip>0?parsed.levels.slice(skip).map(level=>({...level,data:new Uint8Array(level.data)})):parsed.levels,{width,height}=kept[0];
 let texture;
 if(compressed)texture=new T.CompressedTexture(kept,width,height,{14:T.RGBA_S3TC_DXT1_Format,15:T.RGBA_S3TC_DXT3_Format,16:T.RGBA_S3TC_DXT5_Format}[format]);
 else {const levels=kept.map(level=>decodeNativeLevel(level,format));texture=new T.DataTexture(levels[0].data,width,height,T.RGBAFormat);texture.mipmaps=levels;}
 texture.flipY=false;texture.generateMipmaps=false;texture.colorSpace=T.NoColorSpace;
 // Cap partial chains to their authored last level during GPU preparation.
 const complete=kept.at(-1).width===1&&kept.at(-1).height===1;
 texture.minFilter=kept.length>1?T.LinearMipmapLinearFilter:T.LinearFilter;texture.magFilter=T.LinearFilter;
 texture.wrapS=texture.wrapT=T.RepeatWrapping;texture.needsUpdate=true;
 texture.userData.nativeSource={file:meta.file,sha256:meta.sha256,format,levels:kept.length,upload:compressed?'gpu-bcn':'source-rgba',flipSampleY:true,partialMipChain:!complete,skippedLevels:skip,skippedBytes};
 return texture;
}
// A host-drawn scene's object texture (native-material-resources.js hostOwned): the host renderer loads the file itself and
// nothing in this realm reads the pixels, so the texture is described from the extractor's metadata alone. The level sizes,
// format, level count and nativeSource are those nativeDdsTexture derives (readNativeDds requires the DDS header to equal
// this metadata); the levels carry no data. The file is not fetched.
export function nativeDdsHostTexture(meta,gl){
 const format=meta.formatValue,width=meta.width,height=meta.height,count=meta.sourceMipCount+1;
 if(meta.encoding!=='mcc-source-dds/v1'||meta.origin!=='top-left'||![11,14,15,16].includes(format)||!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>16384||height>16384||!Number.isInteger(count)||count<1||count>1+Math.floor(Math.log2(Math.max(width,height))))throw Error('Native texture DDS metadata mismatch');
 const empty=new Uint8Array(0),levels=Array.from({length:count},(_,mip)=>({width:Math.max(1,width>>mip),height:Math.max(1,height>>mip),data:empty}));
 const compressed=format!==11&&!!gl.getExtension('WEBGL_compressed_texture_s3tc');
 let texture;
 if(compressed)texture=new T.CompressedTexture(levels,width,height,{14:T.RGBA_S3TC_DXT1_Format,15:T.RGBA_S3TC_DXT3_Format,16:T.RGBA_S3TC_DXT5_Format}[format]);
 else {texture=new T.DataTexture(null,width,height,T.RGBAFormat);texture.mipmaps=levels;}
 texture.flipY=false;texture.generateMipmaps=false;texture.colorSpace=T.NoColorSpace;
 const complete=levels.at(-1).width===1&&levels.at(-1).height===1;
 texture.minFilter=levels.length>1?T.LinearMipmapLinearFilter:T.LinearFilter;texture.magFilter=T.LinearFilter;
 texture.wrapS=texture.wrapT=T.RepeatWrapping;texture.needsUpdate=true;
 texture.userData.nativeSource={file:meta.file,sha256:meta.sha256,format,levels:levels.length,upload:compressed?'gpu-bcn':'source-rgba',flipSampleY:true,partialMipChain:!complete,skippedLevels:0,skippedBytes:0,described:true};
 return texture;
}
// Bitmap sampler state belongs to the resident GPU allocation. Repeated
// lighting/material preparation must not query the GPU process for each
// already prepared bitmap. A new allocation or source upload needs a new cap.
const preparedMipCaps=new WeakMap();
export function prepareNativeTexture(renderer,texture){
 renderer.initTexture(texture);const levels=texture.userData.nativeSource?.levels??texture.userData.nativeCubeLevels;if(!levels)return;
 const properties=renderer.properties.get(texture),gpu=properties.__webglTexture,sourceVersion=texture.source?.version,version=properties.__version,previous=gpu&&preparedMipCaps.get(gpu);
 // No GL texture to cap: a host-drawn scene's host-owned texture (native-material-resources.js hostOwned) is never uploaded.
 if(!gpu)return;
 if(previous&&previous.levels===levels&&previous.version===version&&previous.sourceVersion===sourceVersion)return;
 const gl=renderer.getContext(),target=texture.isCubeTexture?gl.TEXTURE_CUBE_MAP:gl.TEXTURE_2D,binding=texture.isCubeTexture?gl.TEXTURE_BINDING_CUBE_MAP:gl.TEXTURE_BINDING_2D,bound=gl.getParameter(binding);
 try{gl.bindTexture(target,gpu);gl.texParameteri(target,gl.TEXTURE_MAX_LEVEL,levels-1);if(gpu)preparedMipCaps.set(gpu,{levels,version,sourceVersion});}finally{gl.bindTexture(target,bound);}
}
