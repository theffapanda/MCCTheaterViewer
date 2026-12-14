// CHUD draws after the final composite into the display surface, whose render
// target view is R8G8B8A8_UNORM_SRGB (H3EK 1408B3D57, halo3.dll 180275DB3),
// with LDR_gamma2 written false (halo3.dll 1802791FE). The hardware therefore
// sRGB-encodes the linear shader output before it reaches the screen.
export function chudDisplayChannel(linear){
 const v=Math.max(0,Math.min(1,linear));
 return 255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055);
}
export function chudDisplayColor(rgb){return rgb.map(c=>Math.round(chudDisplayChannel(c/255)));}
// chud_simple.hlsl: G blends background A/B, B adds highlight C,
// and A is coverage. Packed RGB is shader data, not the displayed color.
export function chudSimplePixels(pixels,{primary,secondary,highlight,opacity=1}){
 const result=new Uint8ClampedArray(pixels.length);
 // The colour depends on the texel's G and B alone and neighbours mostly repeat them: a repeated pair copies its result.
 let last=-1,from=0;
 for(let i=0;i<pixels.length;i+=4){
  const pair=pixels[i+1]<<8|pixels[i+2];
  if(pair===last){result[i]=result[from];result[i+1]=result[from+1];result[i+2]=result[from+2];}
  else{
   const g=pixels[i+1]/255,b=pixels[i+2]/255;
   for(let c=0;c<3;c++)result[i+c]=chudDisplayChannel((primary[c]*g+secondary[c]*(1-g)+highlight[c]*b)/255);
   if(Number.isInteger(pixels[i+1])&&Number.isInteger(pixels[i+2])){last=pair;from=i;}else last=-1;
  }
  result[i+3]=pixels[i+3]*opacity;
 }
 return result;
}
// chud_meter_shield.hlsl (pc path). Texels with 255*u <= scalar B ("previous") take
// A*(1-g) + B*g at bitmap coverage; the rest take the empty colour D at coverage * scalar D.
// With the flash amount (scalar E) at 0 and previous = regular there is no shield-flash band, so
// the meter is these two images split along u at the meter value; the caller clips them.
export function chudMeterShieldPixels(pixels,{primary,secondary,empty,emptyAlphaScale}){
 const filled=new Uint8ClampedArray(pixels.length),rest=new Uint8ClampedArray(pixels.length),emptyColor=empty.map(c=>chudDisplayChannel(c/255));
 for(let i=0;i<pixels.length;i+=4){
  const g=pixels[i+1]/255;
  for(let c=0;c<3;c++){filled[i+c]=chudDisplayChannel((primary[c]*(1-g)+secondary[c]*g)/255);rest[i+c]=emptyColor[c];}
  filled[i+3]=pixels[i+3];rest[i+3]=pixels[i+3]*emptyAlphaScale;
 }
 return {filled,empty:rest};
}
// chud_meter_shield pc path with the flash amount E (scalar output E, colour output E), empty region (255*u > scalar B):
// colour D*(1-E) + E colour*E at coverage*((1-E)*scalar D + E). H3EK chud_meter_shield.pixel_shader (DXBC): mul r0.xyw,
// cb2[4].xyxz, cb2[7].x; add r2.x, -cb2[7].x, 1; mad r3.xyz, cb2[3], r2.x, r0.xyw; mad r0.x, r2.x, cb2[6].w, cb2[7].x;
// mul r3.w, r0.x, alpha. Colours are linear tag values; the sRGB target encodes them.
export function chudMeterShieldFlashPixels(pixels,{empty,flash,emptyAlphaScale},amount,out=new Uint8ClampedArray(pixels.length)){
 const E=Math.max(0,Math.min(1,amount||0)),color=[0,1,2].map(c=>chudDisplayChannel((empty[c]*(1-E)+flash[c]*E)/255)),alpha=(1-E)*emptyAlphaScale+E;
 for(let i=0;i<pixels.length;i+=4){out[i]=color[0];out[i+1]=color[1];out[i+2]=color[2];out[i+3]=pixels[i+3]*alpha;}
 return out;
}
// chud_meter pc path (hud.js ballisticMeterPixels has the whole rule) for a widget whose meter value (scalar A) is 0 and
// whose empty colours C and D are one colour: every texel with 255*b >= .5 is that colour at its own alpha, and the
// caller applies the common factor scalar D*(1-F) + scalar C*F as opacity. Returns null when a visible texel has b = 0
// (that texel would take the filled branch) or the two colours differ.
export function chudMeterEmptyTint(pixels,from,to){
 if(from.some((c,i)=>c!==to[i]))return null;
 const out=new Uint8ClampedArray(pixels.length),color=from.map(c=>chudDisplayChannel(c/255));
 for(let i=0;i<pixels.length;i+=4){if(pixels[i+3]&&pixels[i+2]<.5)return null;out[i]=color[0];out[i+1]=color[1];out[i+2]=color[2];out[i+3]=pixels[i+3];}
 return out;
}
