/* Native airprobe fallback 0x22b8d4 and particle initial color0x15596c.
 * Airprobe sampling is only valid after the native surface route has failed. */
(function(root){'use strict';const f=Math.fround,mul=(a,b)=>f(f(a)*f(b)),add=(a,b)=>f(f(a)+f(b)),sub=(a,b)=>f(f(a)-f(b));
function half(bits){const sign=bits&32768?-1:1,exponent=(bits>>>10)&31,mantissa=bits&1023;return exponent===31?mantissa?NaN:sign*Infinity:sign*(exponent?Math.pow(2,exponent-15)*(1+mantissa/1024):mantissa*Math.pow(2,-24));}
// Authored fixed probe expansion, native3ae65c. Selection of this route is
// supplied by the object/model producer; this is never a nearest-probe query.
function decodeFixedProbe(probe,position){
 const words=[...(probe?.directionHalf||[]),...(probe?.intensityHalf||[]),...(probe?.shHalf||[]).flat()];
 if(probe?.directionHalf?.length!==3||probe?.intensityHalf?.length!==3||probe?.shHalf?.length!==3||probe.shHalf.some(c=>c.length!==9)||!words.every(v=>Number.isInteger(v)&&v>=0&&v<=65535)||position?.length!==3||!position.every(Number.isFinite))throw Error('Native fixed probe half words and position required');
 return {resolved:true,route:'fixed-probe',position:position.map(f),direction:probe.directionHalf.map(half),intensity:probe.intensityHalf.map(half),sh:probe.shHalf.map(c=>c.map(half)),ambient:[0,0,0],surfaceNormal:[0,0,1],scalar1ec:10,flag1f0:0};
}
function airprobeFallback(spatial,point,activeMask){
 if(!Number.isInteger(activeMask)||point.length!==3||!point.every(Number.isFinite))throw Error('Resolved native airprobe query required');
 if(!spatial.lightmaps)return {resolved:false,reason:'Native lightmap probe data unavailable'};
 const selected=[];let farthest=-1,maxDistance=0;
 for(const data of [...spatial.lightmaps].sort((a,b)=>a.bsp-b.bsp)){
  if(!(activeMask&(1<<data.bsp)))continue;
  for(const p of data.airprobes){
   if(!((p.flags&65535)&activeMask))continue;
   const d=point.map((v,i)=>sub(v,p.position[i])),distance=f(Math.sqrt(add(add(mul(d[1],d[1]),mul(d[0],d[0])),mul(d[2],d[2]))));
   if(!(distance<60))continue;
   const candidate={bsp:data.bsp,index:p.index,probe:p.probe,distance};
   if(selected.length<6){if(distance>maxDistance){maxDistance=distance;farthest=selected.length;}selected.push(candidate);}
   else if(distance<maxDistance){selected[farthest]=candidate;maxDistance=0;farthest=-1;selected.forEach((c,i)=>{if(c.distance>maxDistance){maxDistance=c.distance;farthest=i;}});}
  }
 }
 if(!selected.length)return {resolved:false,reason:'No eligible native airprobe'};
 let total=0;const weights=selected.map(c=>{const d=Math.max(c.distance,f(.01)),w=f(1/mul(mul(d,d),d));total=add(total,w);return w;}).map(w=>f(w/total));
 const direction=[0,0,0],intensity=[0,0,0],sh=Array.from({length:3},()=>new Array(9).fill(0));
 selected.forEach((c,i)=>{for(let k=0;k<3;k++){direction[k]=add(direction[k],mul(half(c.probe.directionHalf[k]),weights[i]));intensity[k]=add(intensity[k],mul(half(c.probe.intensityHalf[k]),weights[i]));for(let j=0;j<9;j++)sh[k][j]=add(sh[k][j],mul(half(c.probe.shHalf[k][j]),weights[i]));}});
 const length=f(Math.sqrt(add(add(mul(direction[0],direction[0]),mul(direction[1],direction[1])),mul(direction[2],direction[2]))));
 if(length>=f(.0001)){const scale=f(1/length);for(let i=0;i<3;i++)direction[i]=mul(direction[i],scale);}
 return {resolved:true,route:'airprobe-fallback',position:point.map(f),direction,intensity,sh,selected:selected.map((c,i)=>({bsp:c.bsp,index:c.index,weight:weights[i]}))};
}
// Native particle initializer0x224876 copies the returned ARGB float packet.
// The viewer provider contract uses RGBA, so move the exponent to component3.
// This conversion never resolves a missing surface/object lighting query.
function particleInitialColor(probe){
 if(!probe?.resolved)return {resolved:false,reason:probe?.reason||'Native birth lightprobe unresolved'};
 if(probe.sh?.length!==3||probe.sh.some(c=>!Array.isArray(c)||c.length!==9||!c.every(Number.isFinite)))throw Error('Resolved native SH9 RGB probe required');
 const normalization=f(1/f(Math.sqrt(f(12.566370964050293)))),logTwo=f(Math.log(2));
 const rgb=probe.sh.map(c=>mul(c[0],normalization)),maximum=Math.max(...rgb,f(.0001));
 const exponent=Math.min(1,Math.max(0,f(f(Math.log(maximum))/logTwo))),scale=f(Math.exp(-mul(exponent,logTwo)));
 return {resolved:true,rgba:[...rgb.map(c=>mul(c,scale)),exponent],route:'native-sh-constant-coefficient',sourceRoute:probe.route};
}
// CPU surface decoder0x22a418 differs from the GPU UNORM lighting stream:
// subtract127 with byte wrap, reinterpret signed, then scale by1/127.
// Preserve source bytes; the GPU-decoded lighting.bin cannot replace them.
function decodeSurfaceVertex(bytes){
 if(bytes?.length!==20||!Array.from(bytes).every(v=>Number.isInteger(v)&&v>=0&&v<=255))throw Error('Original native20-byte surface lighting vertex required');
 const signed=v=>((v-127+128)&255)-128,normalize=f(1/127),vectors=[];
 for(let i=0;i<5;i++){const o=i*4,scale=f(Math.pow(2,mul(mul(signed(bytes[o+3]),normalize),31.75)));vectors.push([0,1,2].map(c=>mul(mul(signed(bytes[o+c]),normalize),scale)));}
 return {intensity:vectors[0],coefficients:vectors.slice(1)};
}
// 22a560: interpolate a triangle already selected by the native surface query.
// Preserve the original packed CPU stream and the native operation order.
function interpolateSurface({positions,uvs,normals,lightmapUvs,lighting},u,v){
 const vectors=(a,n)=>a?.length===3&&a.every(c=>c.length===n&&Array.from(c).every(Number.isFinite));
 if(!vectors(positions,3)||!vectors(uvs,2)||!vectors(normals,3)||![u,v].every(Number.isFinite))throw Error('Resolved native surface triangle required');
 if(lightmapUvs!==null&&(!vectors(lightmapUvs,2)||lightmapUvs.some(c=>c.some(x=>!Number.isInteger(x)||x<0||x>65535))))throw Error('Original UNORM16 lightmap UVs required');
 const blend=a=>a[0].map((x,i)=>add(add(mul(sub(a[1][i],x),u),x),mul(sub(a[2][i],x),v)));
 const result={resolved:true,position:blend(positions),uv:blend(uvs),normal:blend(normals),lightmapUv:lightmapUvs===null?[0,0]:blend(lightmapUvs.map(c=>c.map(x=>f(x/65535)))),lighting:null};
 if(lighting!==null){
  if(lighting?.length!==3)throw Error('Three native surface lighting vertices required');
  const decoded=lighting.map(decodeSurfaceVertex);
  if(lighting.some(b=>b[0]===127&&b[1]===127&&b[2]===127&&b[3]===0))return {resolved:false,reason:'Native surface lighting sentinel'};
  result.lighting={intensity:blend(decoded.map(d=>d.intensity)),coefficients:Array.from({length:4},(_,i)=>blend(decoded.map(d=>d.coefficients[i])))};
 }
 return result;
}
// Native22aad8 and26a5b0: dominant direction and real SH9 basis.
function dominantDirection(sh){
 const luminance=i=>add(add(mul(sh[0][i],.21265600621700287),mul(sh[1][i],.7151579856872559)),mul(sh[2][i],.07218559831380844));
 const d=[-luminance(3),-luminance(1),luminance(2)];
 const length=f(Math.sqrt(add(add(mul(d[0],d[0]),mul(d[1],d[1])),mul(d[2],d[2]))));
 return length<f(.0001)?d:d.map(x=>mul(x,f(1/length)));
}
function directionBasis(direction){
 const [x,y,z]=direction.map(f),piInv=f(1/f(Math.sqrt(f(Math.PI)))),root3=f(Math.sqrt(3)),root15=f(Math.sqrt(15)),factor3=mul(root3,piInv),factor15=mul(root15,piInv);
 return [mul(piInv,.5),mul(mul(factor3,y),-.5),mul(mul(factor3,z),.5),mul(mul(factor3,x),-.5),mul(mul(mul(y,x),factor15),.5),mul(mul(mul(factor15,y),z),-.5),mul(mul(mul(f(Math.sqrt(5)),sub(mul(mul(z,z),3),1)),piInv),.25),mul(mul(mul(z,x),factor15),-.5),mul(mul(mul(sub(mul(x,x),mul(y,y)),root15),piInv),.25)];
}
// Native22b3ec extends the four sampled coefficients with the dominant-light
// high bands. The native residual control uses the green channel specifically.
function expandSurfaceLighting(lighting){
 if(!lighting||lighting.intensity?.length!==3||lighting.coefficients?.length!==4||!lighting.coefficients.every(c=>c.length===3&&c.every(Number.isFinite))||!lighting.intensity.every(Number.isFinite))throw Error('Native sampled first-order surface lighting required');
 const sh=Array.from({length:3},(_,c)=>lighting.coefficients.map(v=>f(v[c]))),direction=dominantDirection(sh),basis=directionBasis(direction),intensity=lighting.intensity.map(f);
 for(let c=0;c<3;c++)for(let j=4;j<9;j++)sh[c][j]=mul(intensity[c],basis[j]);
 let residual=0,energy=0;
 for(let j=0;j<9;j++){const delta=sub(mul(intensity[1],basis[j]),sh[1][j]),square=mul(sh[1][j],sh[1][j]);energy=add(energy,add(square,square));residual=add(residual,mul(delta,delta));}
 let scalar1ec=10;if(energy>f(.0001)){const agreement=sub(1,f(residual/energy));scalar1ec=mul(mul(mul(mul(agreement,agreement),agreement),agreement),10);}
 return {resolved:true,sh,direction,intensity,scalar1ec};
}
// Native26ad1c diffuse SH evaluation, with the engine's band factors and
// operation order (not an unweighted SH basis dot product).
function expandFullSh(source){
 if(source?.length!==3||source.some(c=>c.length!==9||!c.every(Number.isFinite)))throw Error('Native full SH9 RGB required');
 const sh=source.map(c=>c.map(f)),direction=dominantDirection(sh),basis=directionBasis(direction);let denominator=mul(basis[0],basis[0]);
 const products=sh.map(c=>mul(basis[0],c[0]));for(let j=1;j<9;j++){for(let c=0;c<3;c++)products[c]=add(products[c],mul(basis[j],sh[c][j]));denominator=add(denominator,mul(basis[j],basis[j]));}
 const intensity=products.map(v=>f(Math.max(v,0)/Math.max(denominator,f(.0001))));let residual=0,energy=0;
 for(let j=0;j<9;j++){const delta=sub(mul(intensity[1],basis[j]),sh[1][j]),square=mul(sh[1][j],sh[1][j]);energy=add(energy,add(square,square));residual=add(residual,mul(delta,delta));}
 let scalar1ec=10;if(energy>f(.0001)){const agreement=sub(1,f(residual/energy));scalar1ec=mul(mul(mul(mul(agreement,agreement),agreement),agreement),10);}
 return {resolved:true,sh,direction,intensity,scalar1ec};
}
function evaluateDiffuse(sh,normal){
 const [x,y,z]=normal.map(f);
 let high=sub(sub(mul(mul(y,x),sh[4]),mul(mul(z,y),sh[5])),mul(mul(z,x),sh[7]));high=mul(high,.2731369137763977);
 const linear=mul(sub(mul(z,sh[2]),add(mul(y,sh[1]),mul(x,sh[3]))),.3257352411746979);
 const base=mul(sh[0],.2820949852466583),zonal=mul(mul(sub(mul(mul(z,3),z),1),sh[6]),.0788479670882225),difference=mul(mul(sub(mul(x,x),mul(y,y)),sh[8]),.13656845688819885);
 return add(add(add(high,add(linear,base)),zonal),difference);
}
// Native22bd70 ambient modification after surface/lightmap SH resolution.
// Runtime strength/debug replacement and material ambient values must be
// supplied; the map name never selects them.
function applySurfaceAmbient(probe,normal,ambient,{strength,replace}){
 if(probe.sh?.length!==3||!probe.sh.every(c=>c.length===9&&c.every(Number.isFinite))||normal?.length!==3||ambient?.length!==3||![...normal,...ambient,strength].every(Number.isFinite)||typeof replace!=='boolean')throw Error('Resolved native surface ambient inputs required');
 const sh=probe.sh.map(c=>c.map(f));
 if(ambient.some(v=>f(v)>0)){
  const illumination=sh.map(c=>Math.max(evaluateDiffuse(c,normal),0)),basis=directionBasis(normal.map(v=>-f(v)));
  for(let c=0;c<3;c++){const factor=mul(mul(mul(ambient[c],strength),illumination[c]),2.9567933082580566);for(let i=0;i<9;i++)sh[c][i]=add(replace?0:sh[c][i],mul(factor,basis[i]));}
 }
 return {...probe,sh};
}
const api={airprobeFallback,particleInitialColor,decodeSurfaceVertex,decodeFixedProbe,interpolateSurface,expandSurfaceLighting,expandFullSh,evaluateDiffuse,applySurfaceAmbient};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Halo3Probes=api;
})(typeof window!=='undefined'?window:globalThis);
