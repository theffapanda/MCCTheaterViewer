/* Native CPU lightmap sampling, not GPU filtered texture sampling.
 * Original linear BC3 arrays, mip0, clamp addressing:246c70/246f04/26f57c.
 * Native BC3 color interpolation rounds with +1 before division by3. */
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./halo3-probes.js'):root.Halo3Probes);if(typeof module==='object'&&module.exports)module.exports=api;else root.Halo3LightmapSampling=api;})(typeof globalThis!=='undefined'?globalThis:this,function(probes){
 'use strict';const f=Math.fround,add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b)),mul=(a,b)=>f(f(a)*f(b));
 function readDds(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.byteLength<148)throw new Error('Original DX10 BC3 array required');
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u=o=>v.getUint32(o,true);
  if(u(0)!==0x20534444||u(4)!==124||u(84)!==0x30315844||u(128)!==77||u(132)!==3||u(136)!==0||u(28)>1)throw new Error('Only original linear BC3 mip0 arrays are bound');
  const width=u(16),height=u(12),layers=u(140),layerBytes=Math.ceil(width/4)*Math.ceil(height/4)*16;
  if(!width||!height||!layers||148+layers*layerBytes!==bytes.byteLength)throw new Error('Native BC3 array dimensions mismatch');
  return Object.freeze({width,height,layers,layerBytes,data:bytes.subarray(148)});
 }
 function decodeBc3(data,offset,x,y){
  const word=o=>data[o]|data[o+1]<<8,expand=w=>{const b=(w&31)<<3,g=((w>>>5)&63)<<2,r=(w>>>11)<<3;return [r|r>>>5,g|g>>>6,b|b>>>5];};
  const a=expand(word(offset+8)),b=expand(word(offset+10)),pixel=y*4+x;
  const colors=[a,b,a.map((v,i)=>Math.floor((2*v+b[i]+1)/3)),b.map((v,i)=>Math.floor((2*v+a[i]+1)/3))];
  const colorBits=(data[offset+12]|data[offset+13]<<8|data[offset+14]<<16|data[offset+15]<<24)>>>0,color=colors[(colorBits>>>(pixel*2))&3];
  const a0=data[offset],a1=data[offset+1],alpha=[a0,a1];
  if(a0>a1)for(let i=1;i<=6;i++)alpha.push(Math.floor(((7-i)*a0+i*a1)/7));
  else{for(let i=1;i<=4;i++)alpha.push(Math.floor(((5-i)*a0+i*a1)/5));alpha.push(0,255);}
  const half=y<2?offset+2:offset+5,alphaBits=data[half]|data[half+1]<<8|data[half+2]<<16,ai=(alphaBits>>>(((y&1)*4+x)*3))&7;
  return [alpha[ai],...color];
 }
 function sampleArray(texture,uv,layer){
  if(!Number.isInteger(layer)||layer<0||layer>=texture.layers||uv?.length!==2||!uv.every(Number.isFinite))throw new Error('Native lightmap array layer and UV required');
  const x=Math.min(texture.width-1,Math.max(0,Math.floor(mul(texture.width,uv[0])))),y=Math.min(texture.height-1,Math.max(0,Math.floor(mul(texture.height,uv[1]))));
  const offset=layer*texture.layerBytes+(Math.floor(y/4)*Math.ceil(texture.width/4)+Math.floor(x/4))*16;
  return decodeBc3(texture.data,offset,x&3,y&3).map(v=>f(v/255));
 }
 //22ab88: paired DXT5 layers reconstruct RGB first-order coefficients and
 //dominant intensity. Their alpha channels multiply; they are not opacity.
 function sampleProbe({coefficients,intensity,scales},uv){
  if(coefficients.layers!==8||intensity.layers!==2||scales?.length<5)throw new Error('Native paired lightmap arrays and five authored scales required');
  const pair=(texture,layer,scale)=>{
   const a=sampleArray(texture,uv,layer),b=sampleArray(texture,uv,layer+1),factor=mul(mul(b[0],a[0]),scale);
   return [1,2,3].map(i=>{const sum=sub(add(b[i],a[i]),.5);return mul(sub(add(sum,sum),1),factor);});
  };
  const lighting={coefficients:[0,1,2,3].map(i=>pair(coefficients,i*2,scales[i])),intensity:pair(intensity,0,scales[4])};
  return {...probes.expandSurfaceLighting(lighting),lighting};
 }
 return Object.freeze({readDds,decodeBc3,sampleArray,sampleProbe});
});
