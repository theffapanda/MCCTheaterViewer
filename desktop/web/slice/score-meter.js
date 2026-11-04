// CPU transcription of chud_meter_single_color, using the extracted RGBA atlas.
// Source: tools/audio/vendor/tagtool-bin/halo_online_shaders/chud_meter_single_color.hlsl.
// Authored scalar bindings: desktop/review/scoreboard.xml, friendly/enemy_score.
// Native HDR exposure and GPU sampling are not reproduced by this canvas path.
// Output passes through the display RTV's sRGB encode (see chud-simple.mjs).
import {chudDisplayChannel} from './chud-simple.mjs';
export function scoreMeterPixels(source,sprite,rgb,amount,max,render){
 const {width,height}=sprite,pixels=new Uint8ClampedArray(width*height*4);
 const empty=Number(render['custom scalar B']),gradientWidth=Number(render['custom scalar C']);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const src=((y+sprite.y)*source.width+x+sprite.x)*4,dst=(y*width+x)*4;
  const tint=source.data[src+1]/255*2,mask=source.data[src+2]/255;
  const value=max*(x+.5)/width;
  const gradient=value>amount?0:Math.pow(Math.max(0,(value-(amount-gradientWidth*max))/(gradientWidth*max))*mask,16);
  for(let k=0;k<3;k++)pixels[dst+k]=chudDisplayChannel(rgb[k]/255*(rgb[k]/255*(1-Math.min(1,tint))+Math.min(1,tint)+Math.max(0,tint-1))+gradient);
  pixels[dst+3]=source.data[src+3]*(value>amount?1+(empty-1)*mask:1);
 }
 return pixels;
}
