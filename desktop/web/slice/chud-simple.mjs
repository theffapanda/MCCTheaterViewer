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
 for(let i=0;i<pixels.length;i+=4){
  const g=pixels[i+1]/255,b=pixels[i+2]/255;
  for(let c=0;c<3;c++)result[i+c]=chudDisplayChannel((primary[c]*g+secondary[c]*(1-g)+highlight[c]*b)/255);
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
