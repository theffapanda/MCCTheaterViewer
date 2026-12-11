/* Native CPU material queries: 2a392c/2a384c/22b054. Authored mip chains
 * and curves are inputs; these samples are not GPU filtered albedo. */
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./halo3-lightmap-sampling.js'):root.Halo3LightmapSampling);if(typeof module==='object'&&module.exports)module.exports=api;else root.Halo3MaterialSampling=api;})(typeof globalThis!=='undefined'?globalThis:this,function(lightmaps){
 'use strict';const f=Math.fround,mul=(a,b)=>f(f(a)*f(b)),add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b)),div=(a,b)=>f(f(a)/f(b));
 function readDds(bytes,metadata){
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u=o=>v.getUint32(o,true);
  const formats={11:87,14:71,16:77},format=metadata.formatValue;
  if(bytes.length<148||u(0)!==0x20534444||u(4)!==124||u(84)!==0x30315844||u(128)!==formats[format]||u(132)!==3||u(136)!==0||u(140)!==1||metadata.type!=='Texture2D')throw new Error('Original supported 2D material DDS required');
  if(u(16)!==metadata.width||u(12)!==metadata.height||Math.max(1,u(28))!==metadata.mipmaps+1)throw new Error('Original material mip metadata mismatch');
  const levels=[];let offset=0;
  for(let i=0;i<=metadata.mipmaps;i++){let width=Math.max(1,metadata.width>>i),height=Math.max(1,metadata.height>>i);if(format!==11){width=(width+3)&~3;height=(height+3)&~3;}const size=width*height*(format===11?4:format===14?.5:1);levels.push({width,height,offset,size});offset+=size;}
  if(offset!==bytes.length-148)throw new Error('Original material mip payload size mismatch');
  if(!Number.isInteger(metadata.curveValue))throw new Error('Native material curve byte required');
  return {...metadata,levels,data:bytes.subarray(148)};
 }
 function bc1(data,o,x,y){
  const word=o=>data[o]|data[o+1]<<8,expand=w=>{const r=(w>>>11)<<3,g=((w>>>5)&63)<<2,b=(w&31)<<3;return [255,r|r>>>5,g|g>>>6,b|b>>>5];},a=word(o),b=word(o+2),p=expand(a),q=expand(b);
  const colors=a>b?[p,q,p.map((v,i)=>Math.floor((2*v+q[i]+1)/3)),q.map((v,i)=>Math.floor((2*v+p[i]+1)/3))]:[p,q,p.map((v,i)=>Math.floor((v+q[i])/2)),[0,0,0,0]];
  const bits=(data[o+4]|data[o+5]<<8|data[o+6]<<16|data[o+7]<<24)>>>0;return colors[(bits>>>((y*4+x)*2))&3];
 }
 function sample(texture,uv,mip=0,clamp=false){
  if(uv?.length!==2||!uv.every(Number.isFinite)||!Number.isInteger(mip))throw new Error('Native finite material UV and integer mip required');
  const level=texture.levels[Math.min(texture.mipmaps,Math.max(0,mip))],address=(value,size)=>{let i=Math.floor(mul(size,value));return clamp?Math.max(0,Math.min(size-1,i)):i-Math.trunc(mul(Math.floor(div(i,size)),size));},x=address(uv[0],level.width),y=address(uv[1],level.height),data=texture.data;
  if(level.offset+level.size>data.length)throw new Error('Original resource does not contain the requested complete mip');
  let color;
  if(texture.formatValue===11){const o=level.offset+(y*level.width+x)*4;color=[data[o+3],data[o+2],data[o+1],data[o]];}
  else{const o=level.offset+(Math.floor(y/4)*(level.width/4)+Math.floor(x/4))*(texture.formatValue===14?8:16);color=texture.formatValue===14?bc1(data,o,x&3,y&3):lightmaps.decodeBc3(data,o,x&3,y&3);}
  color=color.map(v=>div(v,255));
  // halo3.dll 18024767B..180247852: switch on the bitmap curve byte (+0x15). 1 = the four-segment
  // xRGB decode below; 2 = c * |c| (1802476DA); 5 = powf(c, 2.2) (180247697, 18084710C);
  // every other value (0, 3, 4) leaves the channels as sampled.
  if(texture.curveValue===2)for(let i=1;i<4;i++)color[i]=mul(Math.abs(color[i]),color[i]);
  else if(texture.curveValue===5)for(let i=1;i<4;i++)color[i]=f(Math.pow(color[i],f(2.200000047683716)));
  if(texture.curveValue===1)for(let i=1;i<4;i++){const c=color[i];color[i]=Math.max(div(sub(c,0),4.000039100646973),div(sub(c,.12499412149190903),2.0000314712524414),div(sub(c,.25000351667404175),1.0000157356262207),div(sub(c,.49999216198921204),.5000078082084656));}
  return color;
 }
 // 2a392c: an identity transform index (0xFF) skips the overlays entirely; otherwise each overlay
 // replaces a component of the authored transform (2892fc value through 2a3a6e's switch, object -1).
 // Named inputs need a render-method callback and frame index needs the texture route: neither is
 // authored on a queryable texture in the shipped maps, so they stay explicit failures.
 function transformOf(property,t,animation){
  if((t.TextureTransformConstantIndex&255)===255)return [1,1,0,0];
  const base=property.RealConstants[t.TextureTransformConstantIndex].Values,overlay=t.TextureTransformOverlayIndices.Integer,count=overlay>>>10;if(!count)return base;
  if(!animation)throw new Error('Animated native texture query requires runtime overlay values');
  const first=overlay&1023,transform=Array.from(base).slice(0,4);
  for(let i=first;i<first+count;i++){const fn=property.Functions[i];if(!fn||fn.InputName.value!==0||fn.RangeName.value!==0||![2,3,4,5,6].includes(fn.Type.value))throw new Error('Unsupported native texture query overlay');animation.apply(transform,fn);}
  return transform;
 }
 function create({materials,textureManifest,readBinary,animation=null}){
  const loaded=new Map(),records=new Map();for(const t of textureManifest.textures){if(!records.has(t.tagId))records.set(t.tagId,[]);records.get(t.tagId)[t.submap]=t;}
  function query(property,index,uv,mip){
   const qi=property.QueryableProperties[index];if(qi===-1)return null;
   const t=property.TextureConstants[qi];if(!t)throw new Error('Authored material query texture missing');if(!t.Bitmap||t.Bitmap.id===-1)return null;
   const transform=transformOf(property,t,animation);
   const transformed=[add(mul(uv[0],transform[0]),transform[2]),add(mul(uv[1],transform[1]),transform[3])],images=records.get(t.Bitmap.id);
   if(!images?.length)throw new Error('Original query texture resource missing');const record=images[Math.max(0,Math.min(images.length-1,t.BitmapIndex))];if(!record)throw new Error('Original query texture submap missing');
   if(!loaded.has(record.file))loaded.set(record.file,readDds(readBinary(record.file),record));return sample(loaded.get(record.file),transformed,mip,false);
  }
  function ambient(materialIndex,uv){
   if(materialIndex===-1)return [0,0,0];const material=materials[materialIndex];if(!material)throw new Error('Authored surface material missing');if(!material.data)return [0,0,0];
   const property=material.data.ShaderProperties[0],control=query(property,0,uv,3);
   if(control){let sum=0,color=[0,0,0];for(const [index,channel]of [[1,1],[2,2],[3,3],[5,0]])if(control[channel]>0){const value=query(property,index,uv,0);if(value){sum=add(sum,control[channel]);color=color.map((c,i)=>add(c,mul(value[i+1],control[channel])));}}const inverse=div(1,Math.max(sum,f(.0001)));return color.map(c=>mul(c,inverse));}
   let color=(query(property,1,uv,0)||[1,1,1,1]).slice(1);const index=property.QueryableProperties[4];if(index!==-1)color=color.map((c,i)=>mul(c,property.RealConstants[index].Values[i]));return color;
  }
  return Object.freeze({query,ambient});
 }
 return Object.freeze({readDds,sample,create});
});
